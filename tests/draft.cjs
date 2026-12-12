// Run node tests/draft.cjs. The same analysis runs on a browser AudioBuffer.
'use strict';
const assert=require('node:assert/strict');
require('../web/draft.js');

function audio(bpm, isolated=false) {
  const sampleRate=22050, offset=.32, beat=60/bpm;
  const data=new Float32Array(Math.round((offset+32*beat)*sampleRate));
  const chords=[[48,52,55],[55,59,62],[57,60,64],[53,57,60]];
  for(let i=0;i<32;i++) {
    const triad=chords[(i>>2)%4], start=Math.round((offset+i*beat)*sampleRate);
    for(let k=0;k<Math.floor(beat*sampleRate);k++) {
      const t=k/sampleRate;
      if(!isolated) data[start+k]=.32*Math.sin(2*Math.PI*62*t)*Math.exp(-34*t);
      const pitches=isolated?[triad[0]-12]:[triad[0]-12,...triad];
      for(const p of pitches) {
        const a=t*2*Math.PI*440*2**((p-69)/12);
        data[start+k]+=.13*(Math.sin(a)+(isolated ? .6*Math.sin(2*a) : 0))*Math.exp(-1.6*t);
      }
    }
  }
  return {sampleRate,numberOfChannels:1,duration:data.length/sampleRate,getChannelData:()=>data};
}

(async()=>{
  for(const bpm of [95,120,164]) {
    const progress=[];
    const d=await draftChart(audio(bpm),{},f=>progress.push(f));
    assert.deepEqual(d.bars.map(b=>b.notes[0]?.midi),[36,43,45,41,36,43,45,41]);
    for(const bar of d.bars) {
      let end=0;
      for(const note of bar.notes) {
        assert.ok(note.at>=end && note.len>0);
        end=note.at+note.len;
        assert.ok(end<=4*bar.beats);
      }
    }
    assert.ok(Math.abs(d.bpm-bpm)<.3);
    assert.ok(Math.abs(d.offset-.32)<.03);
    assert.equal(d.key,'C');
    assert.deepEqual(d.bars.map(b=>b.chords[0]?.name),['C','G','Am','F','C','G','Am','F']);
    assert.ok(progress.every((v,i)=>!i||v>=progress[i-1]));
    assert.equal(progress.at(-1),1);
  }
  const d=await draftChart(audio(123,true),{direct:true,bpm:123,offset:.32,beats:4,division:16});
  assert.equal(d.division,16);
  assert.equal(d.offset,.32);
  assert.deepEqual(d.bars.map(b=>b.notes[0]?.midi),[36,43,45,41,36,43,45,41]);
  assert.ok(d.bars.every(b=>!b.chords.length));
  await assert.rejects(draftChart(audio(120),{},fraction=>{if(fraction>.1) throw Error('Cancelled');}),/Cancelled/);
  await assert.rejects(draftChart(audio(120),{offset:999}),/first beat/);
  const silence=audio(120);
  silence.getChannelData(0).fill(0);
  await assert.rejects(draftChart(silence),/audible music/);
  console.log('Offline draft checks passed');
})().catch(err=>{console.error(err);process.exitCode=1;});
