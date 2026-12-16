'use strict';

// Local browser voice for the score's MIDI events. Both tracks share one
// sample clock. Neither needs a linked recording or an external sound bank.
function createNotationAudio(){
  let context, current;
  const period=4096, body=new Float32Array(period), pluck=new Float32Array(period);
  for(let i=0;i<period;i++){
    const phase=2*Math.PI*i/period;
    body[i]=.27*Math.sin(phase)+.15*Math.sin(phase*2)+.052*Math.sin(phase*3);
    // The upper partials from the finger release decay faster than the string.
    for(let n=2;n<=12;n++){
      pluck[i]+=.45*Math.sin(n*.66)*Math.sin(n*1.14)*Math.sin(n*phase)/n;
    }
  }
  function bass(out,start,end,pitch,sr){
    const step=period*440*2**((pitch-69)/12)/sr;
    const first=Math.max(0,start),last=Math.min(end,out.length);
    const dim=Math.exp(-.59/sr),damp=Math.exp(-14/sr);
    let level=dim**(first-start),bright=damp**(first-start);
    for(let i=first;i<last;i++){
      const age=i-start,index=Math.floor(age*step)&(period-1);
      const envelope=Math.min(1,age/(sr*.002),(end-1-i)/(sr*.006));
      out[i]=envelope*(level*body[index]+bright*pluck[index]);
      level*=dim;bright*=damp;
    }
  }
  function click(out,start,accent,sr){
    const step=2*Math.PI*(accent?1480:990)/sr;
    const last=Math.min(out.length,start+Math.round(.044*sr));
    for(let i=Math.max(start,0);i<last;i++){
      const age=i-start,t=age/sr;
      out[i]=(accent ? .29 : .21)*Math.min(1,t/.0008)*Math.exp(-150*t)*
        (Math.sin(step*age)+.27*Math.sin(1.59*step*age));
    }
  }
  function stop(){
    const run=current;
    if(!run)return;
    current=null;
    clearInterval(run.timer);
    if(run.start===undefined)return; // A device error interrupted the first render.
    const now=context.currentTime,end=now+.005;
    const gain=run.master.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(Math.min(1,Math.max(0,(now-run.start)/.003)),now);
    gain.linearRampToValueAtTime(0,end);
    for(const node of run.nodes)node.stop(end);
  }
  function setClick(enabled){
    if(!current)return;
    const gain=current.pulse.gain,now=context.currentTime;
    gain.setTargetAtTime(enabled?1:0,now,.001);
  }
  function play(data,update,finished,failed){
    stop();
    const run={nodes:new Set()};
    function error(e){
      if(current===run)stop();
      failed(e);
    }
    try{
      context??=new (window.AudioContext||window.webkitAudioContext)();
      const ctx=context,sr=ctx.sampleRate;
      const {bpm,ticks,notes,loop,offset=0}=data;
      const perTick=sr*15/bpm,total=Math.round(ticks*perTick);
      if(!Number.isFinite(total)||total<=0||!Number.isFinite(offset))throw Error('Invalid notation timing');
      const accents=new Set(data.beats);
      const initial=Math.max(0,Math.min(total-1,Math.round(offset*perTick)));
      const repeat=loop&&total<=sr*20;
      const resuming=ctx.state==='running'?null:ctx.resume();
      run.master=ctx.createGain();
      run.pulse=ctx.createGain();
      run.pulse.gain.value=data.click?1:0;
      run.pulse.connect(run.master);run.master.connect(ctx.destination);
      current=run;
      if(resuming)resuming.catch(e=>{if(current===run)error(e)});

      // Short loops repeat entirely on the audio device. Stream longer scores
      // in bounded blocks, preserving the phase of a sustain across a cut.
      let next=repeat?0:initial;
      function queue(){
        const from=next%total;
        const size=repeat?total:Math.min(total-from,5*sr);
        const pulse=ctx.createBuffer(1,size,sr);
        const out=pulse.getChannelData(0);
        const firstBeat=Math.max(0,Math.floor(from/perTick/4)*4);
        for(let at=firstBeat;at<ticks&&at*perTick<from+size;at+=4){
          click(out,Math.round(at*perTick)-from,accents.has(at),sr);
        }
        let tone;
        if(data.bass){
          tone=ctx.createBuffer(1,size,sr);
          const samples=tone.getChannelData(0);
          for(const [at,len,midi] of notes){
            const start=Math.round(at*perTick)-from;
            if(start>=size)break;
            const end=Math.round((at+len)*perTick)-from;
            if(end>0)bass(samples,start,end,midi,sr);
          }
        }
        if(run.start===undefined){
          run.start=ctx.currentTime+.025;
          run.master.gain.setValueAtTime(0,run.start);
          run.master.gain.linearRampToValueAtTime(1,run.start+.003);
        }
        const when=run.start+(repeat?0:(next-initial)/sr);
        function voice(buffer,bus){
          const node=ctx.createBufferSource();
          node.buffer=buffer;node.loop=repeat;node.connect(bus);
          node.onended=()=>{run.nodes.delete(node);node.disconnect()};
          node.start(when,repeat?initial/sr:0);
          run.nodes.add(node);
        }
        voice(pulse,run.pulse);
        if(tone)voice(tone,run.master);
        next+=size;
      }
      queue();
      function report(){
        if(current!==run)return;
        const frame=initial+Math.max(0,ctx.currentTime-run.start)*sr;
        if(!loop&&frame>=total){
          stop();finished();return;
        }
        if(!repeat){
          // Skip missed blocks after a prolonged browser suspension.
          if(next<frame)next=Math.ceil(frame+.025*sr);
          try{
            while(next<frame+2*sr&&(loop||next<total))queue();
          }catch(e){error(e);return}
        }
        update((frame%total)*ticks/total);
      }
      run.timer=setInterval(report,1000/30);
      report();
    }catch(e){error(e)}
  }
  return {play,stop,setClick};
}
