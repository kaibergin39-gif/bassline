'use strict';

// The score clock is in sixteenth notes. Recording offsets, tempo drift and
// the waveform speed control never enter the MIDI part. Each stored note
// may engrave as multiple tied heads, but still has just one attack.
function notationPart(bars,first,last,bpm,bass,click,loop){
  const notes=[],beats=[];
  let ticks=0;
  for(let i=first;i<=last;i++){
    const b=bars[i];
    beats.push(ticks);
    if(bass)for(const n of b.notes)notes.push([ticks+n.at,n.len,n.midi]);
    ticks+=4*b.beats
  }
  return {notes,beats,ticks,bpm,bass,click,loop,offset:0}
}

function createNotationPractice(){
  const panel=$('#notation'),play=$('#playNotation'),click=$('#metronome'),
        tempo=$('#notationTempo'),reset=$('#resetTempo'),position=$('#notationPosition');
  let engine,run,serial=0,bpm,lit;
  function display(){
    const bass=!!run?.part.bass,metronome=!!run?.part.click;
    panel.classList.toggle('running',!!run);
    play.innerHTML=bass?icon('stop')+' Stop notation':icon('play')+' Play notation';
    play.title=bass?'Stop notation (Space)':'Play the written bass from the selected bar or loop (Shift + Space)';
    click.setAttribute('aria-pressed',String(metronome));
    click.title=metronome?'Turn off the metronome (M)':bass?'Add a click to the notation (M)':'Start a click on its own or add it during notation playback (M)';
    if(run?.single && btn('preview'))btn('preview').innerHTML=icon('stop')+' Stop';
    if(!run)position.textContent=''
  }
  function setTempo(value){
    bpm=value;tempo.value=String(value);
    reset.hidden=value===doc.bpm;
    reset.title='Return to the written tempo of '+doc.bpm+' BPM'
  }
  function clear(){
    if(!run)return;
    const single=run.single;
    run=null;lit?.classList.remove('sounding');lit=null;
    if(single&&btn('preview'))btn('preview').innerHTML=icon('play')+' Hear bar';
    display();scoreCursor(false)
  }
  function stop(){
    if(!run)return;
    clear();
    if(nativeApp)send('notationStop');else engine.stop()
  }
  function update(id,t){
    if(!run||id!==run.id||!Number.isFinite(t))return;
    const {part,first}=run;
    const starts=part.beats;
    run.tick=clamp(t,0,part.ticks-.000001);
    let a=0,b=starts.length;
    while(b-a>1){
      const m=(a+b)>>1;
      if(starts[m]<=run.tick)a=m;else b=m
    }
    const i=first+a,local=run.tick-starts[a],measure=doc.bars[i];
    const beat=1+Math.floor(local/4);
    const where='Bar '+(i+1)+' · Beat '+beat;
    if(position.textContent!==where)position.textContent=where;
    if(!part.bass)return;
    scoreCursor(true,i,local/(4*measure.beats));
    const note=measure.notes.find(n=>n.at<=local&&local<n.at+n.len);
    if(!note||!lit?.isConnected||lit.dataset.at!==String(note.at)||lit.parentElement!==playhead?.el){
      lit?.classList.remove('sounding');
      lit=note&&playhead?.el.querySelector('.note[data-at="'+note.at+'"]');
      lit?.classList.add('sounding')
    }
  }
  function finish(id,failed=false){
    if(run?.id!==id)return;
    clear();
    if(failed)notify('Couldn’t play the notation. Check the audio output and try again.')
  }
  function start(part,first,single){
    const id=++serial;
    run={id,part,first,single,tick:part.offset};display();update(id,part.offset);
    if(nativeApp)send('notationPlay',{id,part});
    else {
      try{
        engine??=createNotationAudio();
        engine.play(part,t=>update(id,t),()=>finish(id),()=>finish(id,true))
      }catch{finish(id,true)}
    }
  }
  function begin(bass,single=false){
    if(!doc||busy||layoutEditor.active||dashboard.active||modal.open)return;
    if(bass&&run?.part.bass){stop();return}
    const withClick=!!run?.part.click||!bass;
    const range=practice.range,loop=!single&&range.enabled;
    const first=loop?range.first:bar;
    const last=loop?range.last:single||!bass?bar:doc.bars.length-1;
    const part=notationPart(doc.bars,first,last,bpm,bass,withClick,loop||!bass);
    stopPreview();reviewLoop=null;scoreCursor(false);
    if(playing)send('pause');
    start(part,first,single)
  }
  function toggleClick(){
    if(!run){begin(false);return}
    if(!run.part.bass){stop();return}
    const enabled=!run.part.click;
    run.part.click=enabled;
    if(nativeApp)send('notationClick',{enabled});else engine.setClick(enabled);
    display()
  }
  function changeTempo(value){
    if(!Number.isFinite(value)||value<10||value>500){
      tempo.value=String(bpm);notify('Choose a tempo between 10 and 500 BPM.');return
    }
    if(value===bpm)return;
    setTempo(value);
    if(run){
      const {part,first,single,tick}=run;
      stop();start({...part,bpm,offset:tick},first,single)
    }
  }
  tempo.onchange=()=>changeTempo(tempo.valueAsNumber);
  tempo.onkeydown=e=>{
    if(e.key==='Escape')tempo.value=String(bpm);
    if(e.key==='Escape'||e.key==='Enter'){e.preventDefault();tempo.blur()}
  };
  reset.onclick=()=>changeTempo(doc.bpm);
  window.addEventListener('pagehide',stop);
  window.addEventListener('beforeprint',stop);
  return {
    reset(){stop();setTempo(doc.bpm);display()},
    play:()=>begin(true),bar:()=>begin(true,true),toggleClick,stop,
    receive({id,tick,failed}){if(tick==null)finish(id,failed);else update(id,tick)},
    get active(){return !!run}
  }
}
