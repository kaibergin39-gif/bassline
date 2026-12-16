'use strict';
// Test the generated PCM and scheduling on a simulated audio device.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const sr=48000;
let ctx,timer;
class Device{
  constructor(){
    ctx=this;this.sampleRate=sr;this.state='suspended';
    this.currentTime=0;this.nodes=[];this.destination={};
  }
  async resume(){this.state='running'}
  createGain(){
    return {gain:{setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){},
      setTargetAtTime(v,t){this.last=[v,t]}},connect(){}};
  }
  createBuffer(channels,size,rate){
    assert.equal(channels,1);assert.equal(rate,sr);
    const data=new Float32Array(size);
    return {getChannelData(){return data}};
  }
  createBufferSource(){
    const node={connect(bus){this.bus=bus},disconnect(){},
      start(at,offset){this.at=at;this.offset=offset;this.samples=this.buffer.getChannelData(0)},
      stop(t){this.end=t}};
    this.nodes.push(node);return node;
  }
}
const sandbox={window:{AudioContext:Device},
  setInterval(fn){timer=fn;return fn},clearInterval(fn){if(fn===timer)timer=null}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/notation-audio.js'),'utf8'),sandbox);
const audio=sandbox.createNotationAudio();
let tick,finished=0,updates=0;
const play=options=>audio.play({
  bpm:120,ticks:28,loop:true,offset:0,bass:true,click:true,beats:[0,12],
  notes:[[0,8,45],[8,1,45],[12,16,33]],...options
},pos=>{tick=pos;updates++},()=>finished++,assert.fail);
const close=(a,b,tol=1e-7)=>assert.ok(Math.abs(a-b)<tol,`${a} vs ${b}`);
const peak=(a,start,end)=>a.subarray(Math.round(sr*start),Math.round(sr*end))
  .reduce((max,x)=>Math.max(max,Math.abs(x)),0);

play();
assert.equal(ctx.state,'running');
const [click,bass]=ctx.nodes;
assert.ok(click.loop&&bass.loop);
assert.equal(click.at,bass.at);
assert.equal(bass.samples.length,3.5*sr);
assert.equal(click.samples.length,bass.samples.length);
const loud=peak(click.samples,0,.05),soft=peak(click.samples,.5,.55);
assert.ok(loud>soft&&soft>.08);
close(peak(click.samples,1.5,1.55),loud); // 3/4 into 4/4
close(peak(click.samples,2,2.05),soft);
assert.equal(peak(click.samples,.05,.5),0);
assert.equal(peak(bass.samples,1.125,1.5),0); // exact rest
assert.ok(peak(bass.samples,1,1.01)>.1);
for(const i of [0,sr-1,sr,1.125*sr-1,1.5*sr,bass.samples.length-1]){
  assert.equal(Math.abs(bass.samples[i]),0);
}
const cycles=(start,hz)=>{
  let crossings=0;
  for(let i=sr*start;i<sr*(start+.5);i++){
    const a=bass.samples;
    if(a[i]<0&&a[i+1]>=0)crossings++;
  }
  close(crossings,hz/2,1.1);
};
cycles(.4,110);cycles(2,55);
assert.ok(peak(bass.samples,0,3.5)+loud<1);
ctx.currentTime=bass.at+3.5*32+.625;timer();
close(tick,5);assert.equal(ctx.nodes.length,2);
audio.setClick(false);
assert.deepEqual(click.bus.gain.last,[0,ctx.currentTime]);
audio.setClick(true);
assert.deepEqual(click.bus.gain.last,[1,ctx.currentTime]);
const old=timer;
play({loop:false,offset:4.5,bass:false});
close(tick,4.5);close(bass.end,ctx.currentTime+.005);
assert.equal(finished,0);
const count=updates;
old();assert.equal(count,updates);
assert.equal(ctx.nodes.length,3);
const solo=ctx.nodes.at(-1);
assert.equal(solo.samples.length,23.5*sr/8);
ctx.currentTime=solo.at+23.5/8;timer();
assert.equal(finished,1);assert.equal(timer,null);

// A 32-second loop crosses the block boundary during a sustained note.
play({ticks:256,notes:[[36,8,43]],click:false});
const first=ctx.nodes.at(-1);
assert.equal(first.loop,false);
ctx.currentTime=first.at+3.5;timer();
const second=ctx.nodes.at(-1);
close(second.at,first.at+5);
assert.ok(peak(second.samples,0,.01)>.05);
close(first.samples.at(-1),second.samples[0],.025);
assert.equal(peak(second.samples,.5,5),0);
ctx.currentTime=first.at+31;timer();
close(tick,248);
close(ctx.nodes.at(-1).at,first.at+32);
audio.stop();audio.stop();
assert.equal(timer,null);assert.equal(finished,1);
console.log('Notation audio passed • MIDI pitch, timing, rests, metronome, looping and stop');
