'use strict';

// Playback state lives outside score history. Save it alongside the score so
// a screen refresh, an export and an undo all preserve the practice session.
function practiceJournal(){
  const stages=['Learning','Practising','Ready to play'];
  let memo, pausedAt, resumeTime;
  const speed=()=>+$('#speed').value;
  const speedValue=n=>[...$('#speed').options].find(o=>+o.value===n)?.value||'1';
  const index=n=>Number.isInteger(n)?clamp(n,0,doc.bars.length-1):0;
  function label(){
    $('#practiceLabel').textContent='Practice log'+(memo.loops.length?' · '+memo.loops.length:'')
  }
  function restore(){
    const saved=doc.practice||{};
    delete doc.practice;
    memo={
      status:stages.includes(saved.status)?saved.status:stages[0],
      solo:typeof saved.solo==='string'?saved.solo:null,
      notes:String(saved.notes||'').slice(0,3000),
      loops:(Array.isArray(saved.loops)?saved.loops:[]).filter(l=>l&&typeof l.name==='string').map(l=>({
        name:l.name.slice(0,65),first:index(l.first),last:index(l.last),speed:+speedValue(l.speed)
      })).slice(0,100),
      models:saved.models&&typeof saved.models==='object'?saved.models:{}
    };
    pausedAt=null;
    if(Number.isInteger(saved.bar))bar=index(saved.bar);
    $('#speed').value=speedValue(saved.speed);
    send('rate',{value:speed()});
    const first=index(saved.first??bar),last=Math.max(first,index(saved.last??bar));
    if(playable()&&saved.enabled&&(bar<first||bar>last))bar=first;
    practice.reset(first,last,!!saved.enabled&&playable());
    const t=saved.position;
    resumeTime=Number.isFinite(t)&&t>=doc.bars[bar].start&&t<doc.bars[bar].end&&t<duration?t:null;
    label();
    return Number.isInteger(saved.bar)
  }
  function chart(){
    const at=index(playing?whichBar(stamp):pausedAt??bar),measure=doc.bars[at];
    const position=stamp>=measure.start&&stamp<measure.end?stamp:undefined;
    return {...doc,practice:{...memo,bar:at,position,speed:speed(),...practice.range}}
  }
  function remember(){
    if(testing||!doc)return;
    demo=false;
    send('practice',{id:currentId,chart:chart()})
  }
  function position(n){
    pausedAt=n;
    if(!demo&&!busy&&!modal.open)remember()
  }
  function show(){
    let loops=copy(memo.loops);
    const {first,last}=practice.range;
    const span=(a,b)=>a===b?'Bar '+(a+1):'Bars '+(a+1)+'–'+(b+1);
    pop(`<form id="journal"><h2>Practice log</h2>
      <div class="row"><label>Progress<select name="status">${stages.map(s=>opt(s,s,memo.status)).join('')}</select></label>
      <label>Resume at<input readonly value="Bar ${(pausedAt??bar)+1} · ${speed()}×"></label></div>
      <label class="field">Notes<textarea name="notes" rows="3" maxlength="3000" placeholder="What needs another pass?">${esc(memo.notes)}</textarea></label>
      <div class="log-section"><h3>Saved loops</h3><div id="bookmarks"></div></div>
      <div class="row"><label>${span(first,last)} · ${speed()}×<input name="name" maxlength="65" placeholder="Name this loop"></label>
      <button type="button" class="outline small" id="bookmark" ${playable()?'':'disabled'}>Save loop</button></div>
      <footer><button type="button" data-do="close">Close</button><button class="primary">Save changes</button></footer></form>`);
    const form=$('#journal'),field=form.elements.name;
    function put(){
      memo.notes=form.elements.notes.value;
      memo.status=form.elements.status.value;
      memo.loops=copy(loops);
      label();remember()
    }
    function list(){
      $('#bookmarks').innerHTML=loops.map((l,i)=>`<div><button type="button" data-loop="${i}" ${playable()?'':'disabled'}>
        ${icon('loop')}<b>${esc(l.name)}</b><span>${span(l.first,l.last)} · ${l.speed}×</span></button>
        <button type="button" data-remove="${i}" title="Remove saved loop" aria-label="Remove ${esc(l.name)}">×</button></div>`).join('')||
        '<p>Set a loop on the score, then save it here with its practice speed.</p>'
    }
    function add(){
      if(loops.length>=100){field.setCustomValidity('Remove a loop before adding another.');field.reportValidity();return false}
      const name=field.value.trim()||doc.bars[first].section||span(first,last);
      loops.unshift({name,first,last,speed:speed()});field.value='';list();return true
    }
    list();
    $('#bookmark').onclick=()=>{if(add()){put();$('#bookmarks').scrollTop=0}};
    $('#bookmarks').onclick=e=>{
      const b=e.target.closest('button');
      if(!b)return;
      if(b.dataset.remove!=null){loops.splice(+b.dataset.remove,1);field.setCustomValidity('');list();return}
      const l=loops[+b.dataset.loop];
      put();modal.close();
      $('#speed').value=speedValue(l.speed);send('rate',{value:speed()});
      practice.set(index(l.first),index(l.last));notify(l.name+' · '+l.speed+'×')
    };
    form.onsubmit=e=>{
      e.preventDefault();e.stopPropagation();
      if(playable()&&field.value.trim()&&!add())return;
      put();modal.close();notify('Practice log saved')
    }
  }
  return {restore,chart,remember,position,show,
    get resumeTime(){return resumeTime},
    get solo(){return memo?.solo||doc?.engines?.separator||'umx'},
    set solo(model){memo.solo=model;remember()},
    get models(){return memo.models},
    choose(models){memo.models={...memo.models,...models};remember()},
    clearPosition(){pausedAt=null}
  }
}
