'use strict';

// The score is redrawn during a gesture. Capture the pointer on its permanent
// container and keep a frozen copy of the original engraved grid until release.
function installStaffEditing(paper, callbacks) {
  const tip=document.getElementById('staffTip');
  let session=null;
  const gridOf=group=>group.dataset.grid.split(',').map(Number);

  function decorate(group,note,active=false){
    paper.querySelector('.note-span')?.remove();
    if(!note || !group.querySelector('.note'))return;
    const grid=gridOf(group),x=grid[note.at],end=grid[note.at+note.len];
    const y=147;
    let guides='';
    if(active){
      for(let t=0;t<grid.length;t+=callbacks.stride()){
        const h=t%4===0?9:4;
        guides+=`<path d="M${grid[t]} ${y-h}v${h}" stroke="#937851" stroke-width="1"/>`;
      }
    }
    group.insertAdjacentHTML('beforeend',`<g class="note-span" pointer-events="none">
      ${guides}<path d="M${x} ${y-4}v4H${end}" stroke="currentColor" fill="none" stroke-width="3" stroke-linecap="round"/>
      <g class="length-handle" pointer-events="all">
        <title>Drag to change note duration</title>
        <circle cx="${end}" cy="${y}" r="11" fill="transparent"/>
        <circle cx="${end}" cy="${y}" r="5.6" stroke="white" stroke-width="1.7" fill="currentColor"/>
      </g>
    </g>`)
  }

  function begin(e){
    if(session || e.button!==0 || !e.isPrimary || callbacks.disabled())return;
    const target=e.target.closest('.note,.length-handle');
    if(!target)return;
    const group=target.closest('[data-bar]'),system=group.ownerSVGElement;
    const resize=target.classList.contains('length-handle');
    const head=resize?group.querySelector('.note.is-selected'):target;
    if(!head)return;
    const bar=+group.dataset.bar,index=+head.dataset.note;
    const source=callbacks.bar(bar),note=source.notes[index];
    const scale=system.getScreenCTM().a;
    const anchor=note.at+(resize?note.len:0);
    const grid=gridOf(group);
    e.preventDefault();
    document.activeElement?.blur();
    session={
      id:e.pointerId,x:e.clientX,y:e.clientY,bar,index,source,note,resize,
      anchor,grid,scale,halfSpace:+system.dataset.space*scale/2,
      fromStep:+head.dataset.step,stride:anchor%2?1:callbacks.stride(),
      previous:callbacks.selection(),active:false
    };
    paper.setPointerCapture(e.pointerId)
  }

  function nearestTick(grid,x,stride,nearest){
    for(let i=0;i<grid.length;i+=stride)
      if(Math.abs(x-grid[i])<Math.abs(x-grid[nearest]))nearest=i;
    return nearest
  }

  function insert(e){
    if(session||callbacks.disabled()||e.target.closest('.note,.note-span,[data-chord],text'))return;
    const group=e.target.closest('[data-bar]');
    if(!group)return;
    const system=group.ownerSVGElement;
    const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(system.getScreenCTM().inverse());
    const grid=gridOf(group),stride=callbacks.stride();
    const step=Math.round((+system.dataset.mid-point.y)*2/system.dataset.space);
    if(point.x<grid[0]-8||Math.abs(step)>8)return;
    const at=Math.min(grid.length-1-stride,nearestTick(grid,point.x,stride,0));
    callbacks.insert(+group.dataset.bar,at,step)
  }

  function update(e){
    const g=session;
    if(!g||e.pointerId!==g.id)return;
    let dx=e.clientX-g.x,dy=g.y-e.clientY;
    if(!g.active){
      if(Math.hypot(dx,dy)<Math.min(3.2,g.halfSpace*.92))return;
      g.active=true;
      g.axis=Math.abs(dx)>Math.abs(dy)?'time':'pitch';
      paper.classList.add(g.resize?'resizing':'moving');
      callbacks.select(g.bar,g.note.at)
    }
    if(e.shiftKey && !g.resize){
      if(g.axis==='time')dy=0;else dx=0
    }
    // A little vertical hand movement during a long horizontal drag
    // should not turn into a pitch edit.
    const steps=Math.abs(dy)<(Math.abs(dx)>8?Math.max(4,g.halfSpace*.9):2)?0:Math.round(dy/g.halfSpace);
    const at=nearestTick(g.grid,g.grid[g.anchor]+dx/g.scale,g.stride,g.anchor);
    const midi=g.resize||!steps ? g.note.midi :
      callbacks.pitch(g.note.midi,g.fromStep,steps,e.altKey);
    if(g.lastAt===at&&g.lastMidi===midi)return;
    g.lastAt=at;g.lastMidi=midi;
    const result=g.resize?barEdit.resize(g.source,g.index,Math.max(g.stride,at-g.note.at)):
                          barEdit.move(g.source,g.index,at);
    const edited=result.notes[result.index];
    edited.midi=midi;
    if(edited.midi!==g.note.midi||edited.at!==g.note.at||edited.len!==g.note.len)delete edited.review;
    g.result=result;
    const group=callbacks.preview(g.bar,result);
    const selected=group.querySelector('.note.is-selected');
    const box=selected.querySelector('.note-hit').getBoundingClientRect();
    tip.textContent=callbacks.label(edited);
    tip.hidden=false;
    const left=Math.max(6,Math.min(innerWidth-tip.offsetWidth-6,box.x+box.width/2-tip.offsetWidth/2));
    const top=Math.max(6,Math.min(box.top-41,group.ownerSVGElement.getBoundingClientRect().top-tip.offsetHeight-3));
    tip.style.transform=`translate(${Math.round(left)}px,${Math.round(top)}px)`
  }
  function finish(e,cancel=false){
    const g=session;
    if(!g || (e?.pointerId!=null&&e.pointerId!==g.id))return;
    if(!cancel)update(e);
    session=null;
    if(paper.hasPointerCapture(g.id))paper.releasePointerCapture(g.id);
    tip.hidden=true;
    paper.classList.remove('moving','resizing');
    if(!g.active){
      if(!cancel&&!g.resize)callbacks.click(g.bar,g.note.at);
      return
    }
    if(cancel){callbacks.restore(g.previous);return}
    callbacks.commit(g.result,g.note)
  }
  const cancel=()=>finish(null,true);
  paper.addEventListener('dblclick',insert);
  paper.addEventListener('pointerdown',begin);
  paper.addEventListener('pointermove',update);
  paper.addEventListener('pointerup',e=>finish(e));
  paper.addEventListener('pointercancel',e=>finish(e,true));
  paper.addEventListener('lostpointercapture',e=>finish(e,true));
  window.addEventListener('blur',cancel);
  window.addEventListener('resize',cancel);
  paper.parentElement.addEventListener('scroll',()=>{if(session?.active)cancel()});
  document.addEventListener('keydown',e=>{
    if(!session)return;
    if(e.key==='Escape')cancel();
    if(e.key!=='Alt'&&e.key!=='Shift'){e.preventDefault();e.stopImmediatePropagation()}
  },true);
  return {decorate,cancel,get active(){return !!session}}
}
