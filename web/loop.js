'use strict';

// A practice range belongs to the open recording, independent of the selected
// note and chart history. Bars are inclusive, recording time is [start, end).
function installPracticeLoop(){
  const start=$('#loopStart'),end=$('#loopEnd'),toggle=$('#loop'),wave=$('#loopWave');
  let first=0,last=0,enabled=false,sent=null,gesture=null,frame=0;
  const times=(a=first,b=last)=>[
    clamp(doc.bars[a].start,0,duration),clamp(doc.bars[b].end,0,duration)
  ];
  const contains=t=>!enabled||(t>=sent[0]&&t<sent[1]);
  function playback(){
    const button=$('#playLoop'),pause=enabled&&playing;
    const name=pause?'pause':'play';
    if(button.dataset.icon===name)return;
    button.dataset.icon=name;
    button.innerHTML=icon(name)+(pause?' Pause loop':' Play loop');
    button.title=pause?'Pause the loop':'Play from the first bar of the loop'
  }
  function mark(root=paper,a=first,b=last,on=enabled){
    for(const el of root.querySelectorAll('[data-bar]')){
      const i=+el.dataset.bar;
      el.classList.toggle('in-loop',on&&i>=a&&i<=b);
      el.classList.toggle('loop-first',on&&i===a);
      el.classList.toggle('loop-last',on&&i===b)
    }
  }
  function display(a=first,b=last,on=enabled){
    const [from,to]=times(a,b);
    const length=b-a+1;
    start.value=a+1;end.value=b+1;
    start.max=end.max=doc.bars.length;
    start.disabled=end.disabled=toggle.disabled=!playable()&&layoutEditor.active;
    $('#playLoop').disabled=!playable();
    toggle.setAttribute('aria-pressed',String(on));
    $('#loopState').textContent=on?'On':'Off';
    $('#compareRange').textContent=on&&a!==b?'bars '+(a+1)+'–'+(b+1):'bar '+((on?a:bar)+1);
    $('#practice').classList.toggle('active',on);
    $('#loopHint span').textContent=on?'Drag the grips to resize':'Drag bar numbers to loop';
    playback();
    $('#loopInfo').textContent=!playable()?(layoutEditor.active?'Link audio to practice':'Notation only'):to<=from?'Outside recording':
      `${length} ${length===1?'bar':'bars'} · ${((to-from)/+$('#speed').value).toFixed(1)} s`;
    wave.hidden=!on||to<=from;
    if(!wave.hidden){
      wave.style.left=(100*from/duration)+'%';
      wave.style.width=(100*(to-from)/duration)+'%'
    }
    mark(paper,a,b,on);
    if(layoutEditor.active)layoutEditor.transport()
  }
  function sync(){
    first=Math.min(first,doc.bars.length-1);
    last=Math.min(last,doc.bars.length-1);
    const [from,to]=times();
    if(enabled&&playable()&&to<=from){
      enabled=false;
      notify('These bars are outside the recording. Check the bar timing.')
    }
    const next=enabled&&playable()?[from,to]:[];
    if(!sent||sent[0]!==next[0]||sent[1]!==next[1]){
      sent=next;
      if(enabled&&playable())stamp=from;
      send('loop',{range:next})
    }
    display()
  }
  function reset(a=bar,b=a,on=false){
    cancel();
    first=a;last=b;enabled=on;sent=null;sync()
  }
  function followSelection(){
    if(!enabled&&(first!==bar||last!==bar)){
      first=last=bar;display()
    }
  }
  function off(){notation.stop();enabled=false;sync();journal.remember()}
  function set(a,b){
    if(!playable()&&layoutEditor.active)return;
    stopPreview();
    first=Math.min(a,b);last=Math.max(a,b);enabled=true;
    sync();
    if(!enabled)return;
    if(bar!==first)select(first,0,false);
    else focusBar(first);
    journal.clearPosition();journal.remember();transport()
  }
  function play(){
    if(!playable())return;
    if(enabled&&playing){send('pause');return}
    if(!enabled)set(first,last);
    if(!enabled)return;
    stopPreview();
    stamp=sent[0];focusBar(first);
    send('play',{time:stamp});transport()
  }

  for(const field of [start,end]){
    field.addEventListener('focus',()=>field.select());
    field.addEventListener('keydown',e=>{
      if(e.key==='Escape')field.value=(field===start?first:last)+1;
    });
    field.addEventListener('change',()=>{
      if(!Number.isFinite(field.valueAsNumber)){display();return}
      const i=clamp(Math.round(field.valueAsNumber)-1,0,doc.bars.length-1);
      // The boundary being typed wins if the two boundaries cross.
      if(field===start)set(i,Math.max(i,last));
      else set(Math.min(first,i),i)
    })
  }

  // Pointer capture keeps a sweep continuous across system breaks. Find the
  // row and its actual engraved bar edges, including narrow partial measures.
  function hit(x,y){
    let lo=0,hi=paper.children.length-1;
    while(lo<hi){
      const mid=(lo+hi)>>1;
      if(paper.children[mid].getBoundingClientRect().bottom<y)lo=mid+1;
      else hi=mid
    }
    const row=paper.children[lo];
    for(const el of row.children){
      if(el.querySelector('.lane-bg').getBoundingClientRect().right>x)return +el.dataset.bar
    }
    return +row.lastElementChild.dataset.bar
  }
  function preview(){
    const g=gesture;
    const i=hit(g.x,g.y);
    if(i===g.at)return;
    g.at=i;
    g.a=Math.min(i,g.anchor);g.b=Math.max(i,g.anchor);
    display(g.a,g.b,true)
  }
  function scroll(){
    frame=0;
    const g=gesture;
    if(!g?.active)return;
    const box=scrollBox.getBoundingClientRect();
    const speed=(v,l,r)=>clamp((Math.min(0,v-l-14)+Math.max(0,v-r+14))*.45,-16,16);
    const dx=speed(g.x,box.left,box.right),dy=speed(g.y,box.top,box.bottom);
    if(!dx&&!dy)return;
    const x=scrollBox.scrollLeft,y=scrollBox.scrollTop;
    scrollBox.scrollBy(dx,dy);
    if(x!==scrollBox.scrollLeft||y!==scrollBox.scrollTop){
      preview();frame=requestAnimationFrame(scroll)
    }
  }
  function move(e){
    const g=gesture;
    if(!g||g.id!==e.pointerId)return;
    if(!g.active){
      if(Math.hypot(g.x-e.clientX,g.y-e.clientY)<5)return;
      g.active=true;
      paper.setPointerCapture(g.id);
      paper.classList.add('sweeping')
    }
    g.x=e.clientX;g.y=e.clientY;
    preview();
    if(!frame)frame=requestAnimationFrame(scroll)
  }
  function finish(e,cancelled=false){
    const g=gesture;
    if(!g||(e&&e.pointerId!==g.id))return;
    if(!cancelled)move(e);
    gesture=null;
    cancelAnimationFrame(frame);frame=0;
    if(!g.active)return;
    if(paper.hasPointerCapture(g.id))paper.releasePointerCapture(g.id);
    paper.classList.remove('sweeping');
    if(cancelled)display();
    else set(g.a,g.b)
  }
  const cancel=()=>finish(null,true);
  paper.addEventListener('pointerdown',e=>{
    if(!doc||busy||modal.open||gesture||e.button!==0||!e.isPrimary)return;
    const el=e.target.closest('[data-bar]');
    if(!el||e.target.closest('.note,.note-span,[data-chord],.cue,.section'))return;
    const i=+el.dataset.bar,edge=e.target.closest('[data-edge]')?.dataset.edge;
    const lane=!!e.target.closest('.loop-lane');
    const anchor=edge==='start'?last:edge==='end'?first:i;
    gesture={id:e.pointerId,x:e.clientX,y:e.clientY,anchor,active:lane};
    if(lane){
      e.preventDefault();document.activeElement?.blur();
      paper.setPointerCapture(e.pointerId);
      paper.classList.add('sweeping');preview()
    }
  });
  window.addEventListener('pointermove',move);
  window.addEventListener('pointerup',e=>finish(e));
  window.addEventListener('pointercancel',e=>finish(e,true));
  paper.addEventListener('lostpointercapture',e=>finish(e,true));
  window.addEventListener('resize',cancel);
  window.addEventListener('blur',cancel);
  document.addEventListener('keydown',e=>{
    if(!gesture)return;
    if(e.key==='Escape')cancel();
    e.preventDefault();e.stopImmediatePropagation()
  },true);
  return {reset,sync,mark,display,followSelection,cancel,off,contains,play,playback,set,
    get range(){return {first,last,enabled}},
    toggle(){if(!playable()&&layoutEditor.active)return;if(enabled)off();else set(first,last)},
    get active(){return !!gesture},
    get enabled(){return enabled},
    get start(){return enabled?sent[0]:0}
  }
}
