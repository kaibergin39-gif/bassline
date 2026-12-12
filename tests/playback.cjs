// Run with node tests/playback.cjs. Fake the device clock, never open a speaker.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sr = 48000;
let clock, node, last;
class PCM {
  constructor(channels,length) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sr;
    this.duration = length/sr;
    this.data = Array.from({length:channels},()=>new Float32Array(length));
  }
  getChannelData(c) { return this.data[c]; }
  copyFromChannel(dest,c,start) { dest.set(this.data[c].subarray(start,start+dest.length)); }
}
class Param {
  events=[];
  setValueAtTime(value, t){this.events.push(['set',value,t]);}
  linearRampToValueAtTime(value,t){this.events.push(['ramp',value,t]);}
  cancelScheduledValues(t){this.events=this.events.filter(e=>e[2]<t);}
}
class Link {
  connect(dest){this.dest=dest;}
  disconnect(){this.disconnected=true;}
}
class Device {
  constructor() { clock=this;this.currentTime=0;this.state='suspended';this.destination={}; }
  createBuffer(channels,length) { return new PCM(channels,length); }
  createBiquadFilter(){ return Object.assign(new Link(),{Q:{},frequency:{}}); }
  createGain(){ return Object.assign(new Link(),{gain:new Param()}); }
  async decodeAudioData(data) { return data; }
  async resume() { this.state='running'; }
  createBufferSource() {
    return node = Object.assign(new Link(),{playbackRate:{},loopStart:0,
      start(when,t){this.at=when;this.offset=t;},stop(t){this.stopAt=t;}});
  }
}
let timer;
const sandbox={window:{AudioContext:Device}, setInterval(fn){timer=fn;}, clearInterval(){timer=null;}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/playback.js'),'utf8'),sandbox);
const player = sandbox.createBrowserPlayback((event,data)=>{
  assert.equal(event,'time');
  last=data;
});
const file = pcm => ({arrayBuffer:async()=>pcm});
const close = (a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<tol,`${a} vs ${b}`);

(async()=>{
  const mix = new PCM(2,sr*3), solo = new PCM(1,sr*3-480);
  for (let i=0;i<mix.length;i++) {
    mix.data[0][i]=Math.sin(i*2*Math.PI*110/sr);
    mix.data[1][i]=-mix.data[0][i];
  }
  const decoded = await player.decode(file(mix));
  assert.equal(player.originalBuffer(),null);
  close(await player.load({arrayBuffer(){throw Error('decoded twice');}},decoded),3);
  assert.equal(player.originalBuffer(),mix);
  const peaks=player.peaks();
  assert.equal(peaks.length,1550);
  assert.ok(peaks.every(v=>v>0 && v<=1));
  assert.equal(last.playing,false);
  player.loop([.5,1.5]);
  close(last.time,.5);
  player.seek(.625);
  player.play();
  assert.equal(clock.state,'running');
  assert.equal(node.loop,true);
  assert.notEqual(node.buffer,mix);
  close(node.loopStart,0); close(node.loopEnd,1); close(node.offset,.125);
  assert.deepEqual(node.dest.gain.events,[['set',0,0],['ramp',.8,.004]]);
  assert.equal(node.dest.dest,clock.destination);
  const old=node;
  clock.currentTime+=35.4; timer();
  close(last.time,1.025); // UI did not run for 35 complete passes
  player.loop([.5,1.5]);
  assert.equal(node,old);
  assert.equal(await player.decode(file(solo)),solo);
  assert.equal(player.originalBuffer(),mix);
  assert.equal(node,old);
  await player.setSolo('lowpass');
  close(last.time,1.025);
  assert.notEqual(node,old);
  assert.equal(node.buffer,old.buffer);
  close(old.stopAt,clock.currentTime+.004);
  assert.ok(!old.disconnected);
  old.onended();
  assert.ok(old.disconnected && old.dest.disconnected);
  assert.ok(last.playing && timer);
  assert.equal(node.dest.type,'lowpass');
  assert.equal(node.dest.dest.dest,clock.destination);
  assert.equal(node.dest.frequency.value,180);
  const filtered=node;
  await player.setSolo(null);
  assert.equal(node.dest.dest,clock.destination);
  assert.equal(node.buffer,old.buffer);
  filtered.onended();
  assert.ok(filtered.dest.disconnected);
  close(last.time,1.025);
  player.rate(.5);
  close(last.time,1.025);
  close(node.buffer.duration,2);
  close(node.offset,1.05);
  // Half speed doubles the period but keeps the 110 Hz pitch and stereo phase.
  const [a,b]=node.buffer.data;
  close(a[0],0);close(a.at(-1),0);
  let cycles=0;
  for(let i=1;i<a.length;i++) {
    if (a[i-1]<0 && a[i]>=0) cycles++;
    assert.equal(a[i]+b[i],0);
  }
  close(cycles,220,3);
  clock.currentTime+=2.5;timer();
  close(last.time,1.275);
  player.pause();
  assert.equal(last.playing,false);
  await player.setSolo(file(solo));
  assert.equal(player.peaks(),peaks);
  close(last.time,1.275);
  player.loop([2.75,3]);
  player.play();
  close(node.buffer.duration,.5);
  assert.equal(node.buffer.numberOfChannels,1);
  clock.currentTime+=1.2;timer();
  close(last.time,2.85);
  await player.setSolo(null);
  assert.ok(last.playing);
  close(last.time,2.85);
  assert.equal(node.buffer.numberOfChannels,2);
  player.loop([]);
  assert.equal(node.loop,false);
  close(last.time,2.85);
  player.rate(1);
  close(node.offset,2.85);
  clock.currentTime+=.15;
  node.onended();
  close(last.time,3);
  assert.equal(last.playing,false);
  player.play(last.time);
  close(node.offset,0);
  player.loop([1.111113,1.861114]);
  close(node.loopStart,0);
  close(node.loopEnd,(Math.round(1.861114*sr)-Math.round(1.111113*sr))/sr);
  player.seek(2.5);
  close(last.time,1.111113);
  const delayed=player.setSolo(file(solo));
  await player.load(null);
  assert.equal(player.originalBuffer(),null);
  assert.equal(player.peaks().length,0);
  await delayed;
  assert.equal(last.playing,false);
  assert.equal(timer,null);
  close(last.time,0);

  // Deliberately cut a steady signal at full-scale opposite polarities.
  const cut = new PCM(1,sr);
  for(let i=0;i<sr;i++) cut.data[0][i]=Math.cos(2*Math.PI*55*i/sr);
  await player.load(file(cut));
  player.loop([0,.5]);
  player.play();
  const loop=node.buffer.data[0];
  assert.equal(loop.length,sr/2);
  close(loop[0],0);close(loop.at(-1),0);
  close(loop[96],.5*cut.data[0][96],1e-6);
  close(loop[192],cut.data[0][192]);
  close(cut.data[0][0],1);
  assert.ok(cut.data[0][sr/2-1]<-.99);
  clock.currentTime+=.002;
  const interrupted=node;
  player.seek(.15);
  const release=interrupted.dest.gain.events;
  close(release.at(-2)[1],.4); // midway through the preceding attack
  assert.equal(release.at(-1)[0],'ramp');
  close(release.at(-1)[1],0);
  close(release.at(-1)[2],clock.currentTime+.004);
  close(interrupted.stopAt,release.at(-1)[2]);
  assert.equal(node.buffer,interrupted.buffer);
  player.loop(null);
  player.seek(.998);
  const end=node.dest.gain.events;
  close(end[1][1],.2); // a 2 ms fragment shares its time between both fades
  close(end.at(-1)[1],0);
  close(end.at(-1)[2],clock.currentTime+.002);
  player.pause();
  console.log('Browser PCM playback checks passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
