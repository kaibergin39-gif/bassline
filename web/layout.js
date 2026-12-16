'use strict';

function createLayoutEditor(){
  const root=$('#layoutEditor');
  const act=(name,label,attrs='')=>`<button data-action="${name}" ${attrs}>${label}</button>`;
  const tool=(name,img,title)=>act(name,icon(img),`aria-label="${title}" title="${title}"`);
  const number=(field,label,value,min,max,unit)=>`<label class="pl-value">${label}<span><input type="number" aria-label="${label}" data-field="${field}" value="${value}" min="${min}" max="${max}">${unit}</span></label>`;
  function selectField(field,label,value,items,none='None'){
    return `<label class="pl-value">${label}<select data-field="${field}">${items.map(item=>Array.isArray(item)?opt(item[0],item[1],value):opt(item,item||none,value)).join('')}</select></label>`
  }
  root.innerHTML=`<div class="pl-tools">
    <div class="pl-identity"><h1 id="layoutSong"></h1><div id="layoutDetails" class="details"></div></div><span class="grow"></span>
    ${tool('undo','undo','Undo (⌘Z)')}${tool('redo','redo','Redo (⇧⌘Z)')}
    <span class="divider"></span>
    ${act('section','<b>¶</b> Section','title="Add or edit a section heading"')}
    ${act('note','<i>T</i> Add text','title="Add a note above the selected bar"')}
    <span class="grow"></span>
    ${tool('prevPage','prev','Previous page')}<span id="layoutPage"></span>${tool('nextPage','next','Next page')}
    <span class="divider"></span>
    <select id="layoutZoom" aria-label="Page zoom">
      <option value="auto">Auto size</option><option value="page">Fit page</option><option value="width">Fit width</option>
      <option value="75">75%</option><option value="100">100%</option><option value="125">125%</option><option value="150">150%</option>
    </select>
  </div>
  <div id="layoutCanvas" tabindex="0" aria-label="A4 print preview"><div id="layoutPages"></div></div>
  <aside class="pl-panel">
    <div class="pl-selection"><h2 id="layoutRange"></h2><span id="layoutCount"></span><span class="grow"></span>
      ${tool('prevBar','prev','Previous bar')}${tool('nextBar','next','Next bar')}</div>
    <div class="pl-tabs seg">${act('barsTab','Bars')}${act('textTab','Text')}${act('pageTab','Page')}</div>
    <div id="layoutOptions"></div>
    <div class="pl-export">
      <button id="exportSelection" data-action="exportSelection" class="outline" title="Save only the selected printed bars, with chords and text">
        ${icon('download')}<span>Save selection as PNG</span>
      </button>
    </div>
  </aside>`;
  const canvas=$('#layoutCanvas'),pages=$('#layoutPages'),panel=$('#layoutOptions');
  let first=0,last=0,anchor=0,tab='bars',key='',page=0,view,clip,gesture,editField;
  // Keep the selected attack independent of the selected printed measure.
  // A rest stays selected after Delete so another keypress cannot clear the bar.
  let target=null;
  const active=()=>!root.hidden;
  const editing=()=>active()&&!modal.open&&!document.body.classList.contains('on-dashboard');
  const button=n=>root.querySelector('[data-action="'+n+'"]');
  const model=()=>doc.printLayout||printScore.blank(doc);
  const entry=()=>model().entries[first];
  const music=e=>printScore.barFor(doc,e);
  const plainNote=({at,midi,len})=>({at,midi,len});
  const noteInRange=(i,at)=>{
    if(target?.kind!=='notes')return !target||target.kind==='chord';
    const forward=first===last?target.anchor<=target.at:anchor===first;
    const [lo,hi]=forward?[target.anchor,target.at]:[target.at,target.anchor];
    return (i!==first||at>=lo)&&(i!==last||at<=hi)
  };
  const textInfo=()=>printScore.textFor(doc,model(),key);
  const barKeys=()=>[first+':section',first+':cue',...(entry().notes||[]).map((_,i)=>first+':n'+i)];
  const range=()=>first===last?'Bar '+(first+1):'Bars '+(first+1)+'–'+(last+1);
  const exportButton=$('#exportSelection');
  function exportLabel(){
    exportButton.querySelector('span').textContent=exportButton.disabled?'Preparing PNG…':'Save '+range().toLowerCase()+' as PNG'
  }
  function pngSaved({name,error}){
    exportButton.disabled=false;exportLabel();
    if(error)notify(error);
    else if(name)notify((nativeApp?'Saved ':'Downloaded ')+name)
  }
  async function exportSelection(){
    if(!editing()||exportButton.disabled||!view)return;
    exportButton.disabled=true;exportLabel();
    try{
      const layout=model();
      const name=printScore.textFor(doc,layout,'title').text.trim()||doc.title;
      const title=name.replace(/\s+/g,' ').slice(0,80)+' — '+range();
      const png=await selectionPNG(doc,layout,mode,view,first,last);
      send('savePNG',{title,png})
    }catch(error){pngSaved({error:error.message})}
  }

  // Only the source index connects a printed measure to the recording. A
  // copied measure may occur in multiple places. A blank measure has no time.
  const loopButton=$('#loopSelection'),loopHint=$('#loopHint span');
  let sources=[],bySource=new Map(),loopFrom=-1,loopTo=-1,loopMessage='',linkedDuration;
  let heads=[],headSource=-1;
  function loopTarget(){
    if(!playable())return {reason:'Link a recording to loop bars.'};
    if(key)return {reason:'Select bars on the page to loop them.'};
    const a=sources[first],b=sources[last];
    for(let i=first;i<=last;i++){
      if(sources[i]==null)return {reason:'Inserted blank bars have no audio.'};
      if(sources[i]!==a+i-first)return {reason:'Select consecutive bars from the recording.'}
    }
    if(doc.bars[b].start>=duration||doc.bars[a].end<=0)return {reason:'Selection is outside the recording.'};
    return {a,b}
  }
  function describeLoop(){
    const {a,b,reason}=loopTarget();
    linkedDuration=duration;
    loopButton.disabled=!!reason;
    if(reason)loopButton.title=loopMessage=reason;
    else {
      const label=a===b?'recording bar '+(a+1):'recording bars '+(a+1)+'–'+(b+1);
      loopButton.title='Loop '+label;
      loopMessage=a!==first?'Selection maps to '+label+'.':'Drag across bars, then choose Loop selection.'
    }
    loopHint.textContent=loopMessage
  }
  function loopSelection(){
    if(!editing())return;
    const {a,b,reason}=loopTarget();
    if(reason){notify(reason);return}
    practice.set(a,b)
  }
  function clearHeads(){
    for(const {el,path} of heads){el.classList.remove('playing');path.remove()}
    heads=[];headSource=-1
  }
  function transport(){
    if(!active()||!view||!doc)return;
    if(linkedDuration!==duration)describeLoop();
    // practice.display() resets this hint when a loop field or speed changes.
    if(loopHint.textContent!==loopMessage)loopHint.textContent=loopMessage;
    const r=practice.range,a=r.enabled?r.first:-1,b=r.enabled?r.last:-1;
    if(a!==loopFrom||b!==loopTo){
      loopFrom=a;loopTo=b;
      bars.forEach((el,i)=>el.classList.toggle('in-loop',a>=0&&sources[i]!==null&&sources[i]>=a&&sources[i]<=b))
    }
    const index=whichBar(stamp),measure=doc.bars[index];
    const source=playable()&&stamp>=measure.start&&stamp<measure.end?index:-1;
    if(source!==headSource){
      clearHeads();headSource=source;
      for(const el of bySource.get(source)||[]){
        const bg=el.querySelector('.bar-bg'),y=+bg.getAttribute('y'),h=+bg.getAttribute('height');
        el.classList.add('playing');
        el.insertAdjacentHTML('beforeend','<path class="pl-playhead" pointer-events="none" stroke="#c58a16" stroke-width="2.6" d="M0 '+y+'v'+h+'"/>');
        heads.push({el,path:el.lastElementChild,grid:el.dataset.grid.split(',').map(Number)})
      }
    }
    // The engraved sixteenth-note spacing can differ across printed copies.
    // Move only the cursor paths on a clock tick. Never scroll during editing.
    for(const {path,grid} of heads){
      const pos=(stamp-measure.start)/(measure.end-measure.start)*(grid.length-1);
      const j=Math.min(grid.length-2,Math.floor(pos));
      path.setAttribute('transform','translate('+(grid[j]+(grid[j+1]-grid[j])*(pos-j))+',0)')
    }
  }
  function paintSelection(){
    describeLoop();
    for(const cls of ['pl-selected','pl-note-selected','pl-rest-selected','pl-chord-selected']){
      pages.querySelectorAll('.'+cls).forEach(n=>n.classList.remove(cls))
    }
    if(key)pages.querySelector('[data-text="'+key+'"]')?.classList.add('pl-selected');
    if(!key||!view.texts.has(key)){
      for(let i=first;i<=last;i++){
        const el=bars[i];
        if(!el)continue;
        el.classList.add('pl-selected');
        if(target?.kind==='notes'){
          for(const node of el.querySelectorAll('.note')){
            if(noteInRange(i,+node.dataset.at))node.classList.add('pl-note-selected')
          }
        }else if(target?.kind==='chord'){
          el.querySelector('[data-chord][data-at="'+target.at+'"]')?.classList.add('pl-chord-selected')
        }else if(target?.kind==='rest'){
          const rest=[...el.querySelectorAll('.rest')].reverse().find(r=>+r.dataset.at<=target.at);
          rest?.classList.add('pl-rest-selected')
        }
      }
    }
    $('#layoutRange').textContent=range();
    exportLabel();
    $('#layoutCount').textContent='of '+view.bars.length;
    button('prevBar').disabled=first===0;
    button('nextBar').disabled=last===view.bars.length-1;
    button('undo').disabled=!undos.at(-1)?.printEdit;
    button('redo').disabled=!redos.at(-1)?.printEdit
  }
  let bars=[];
  function render(){
    const layout=model(),next=printScore.render(doc,layout,mode,true);
    clearHeads();
    // Keep unchanged pages and the scroll container alive during edits.
    next.sheets.forEach((s,i)=>{
      if(s===view?.sheets[i])return;
      if(pages.children[i])pages.children[i].outerHTML=s;
      else pages.insertAdjacentHTML('beforeend',s)
    });
    while(pages.children.length>next.sheets.length)pages.lastElementChild.remove();
    view=next;bars=[...pages.querySelectorAll('[data-bar]')];
    sources=layout.entries.map(e=>e.source);bySource.clear();
    sources.forEach((source,i)=>{
      if(source===null)return;
      if(!bySource.has(source))bySource.set(source,[]);
      bySource.get(source).push(bars[i])
    });
    loopFrom=loopTo=null;
    paintSelection();transport();updatePage()
  }
  function updatePage(){
    if(!active()||!view)return;
    const edge=canvas.getBoundingClientRect().top+canvas.clientHeight*.38;
    page=0;
    for(const node of pages.children){
      if(node.getBoundingClientRect().top>edge)break;
      page=+node.dataset.page
    }
    $('#layoutPage').textContent=`${page+1} / ${view.sheets.length}`;
    button('prevPage').disabled=page===0;
    button('nextPage').disabled=page===view.sheets.length-1
  }
  function reveal(){
    const el=key&&pages.querySelector('[data-text="'+key+'"]')||bars[first];
    if(!el)return;
    const box=el.getBoundingClientRect(),area=canvas.getBoundingClientRect();
    if(box.top<area.top+12||box.bottom>area.bottom-12||box.left<area.left||box.right>area.right)
      el.scrollIntoView({block:'center',inline:'nearest'})
  }
  function zoom(){
    if(!active())return;
    const v=$('#layoutZoom').value,room=canvas.clientWidth-48;
    const width=v==='auto'?Math.min(room,828):v==='page'?Math.min(room,(canvas.clientHeight-44)*1200/1697):
      v==='width'?room:210/25.4*96*(+v/100);
    pages.style.width=Math.max(160,width)+'px';updatePage()
  }
  function choose(i,extend=false,point=null){
    const val=clamp(i,0,view.bars.length-1);
    if(!extend)anchor=val;
    if(point?.kind==='notes'&&(!extend||target?.kind==='notes')){
      target={...point,anchor:extend?target.anchor:point.at}
    }else target=extend?null:point;
    first=Math.min(anchor,val);last=Math.max(anchor,val);key='';tab='bars';
    paintSelection();options()
  }
  function chooseText(id,focus=false){
    key=id;tab='text';target=null;
    if(key.includes(':'))anchor=last=first=+key.split(':')[0];
    options();paintSelection();
    if(focus){$('#layoutText').focus();$('#layoutText').select();reveal()}
  }
  function selectedNotes(l){
    const hits=[];
    for(let i=first;i<=last;i++){
      for(const note of music(l.entries[i]).notes)if(noteInRange(i,note.at))hits.push(note)
    }
    return hits
  }
  function musicPanel(l){
    const e=l.entries[first],b=music(e);
    const selected=selectedNotes(l),single=first===last;
    const picking=target?.kind==='notes';
    const summary=picking&&selected.length===1?pitchName(selected[0].midi)+' · '+beatName(selected[0].at):
      target?.kind==='rest'?'Rest · '+beatName(target.at):selected.length+' note'+(selected.length===1?'':'s');
    const label=picking?(selected.length===1?'Delete note':'Delete notes'):'Clear notes';
    const reset=(layer,visible)=>act('reset'+layer,'Restore',
      'class="small mini" title="Use the original practice '+layer.toLowerCase()+'" '+(visible?'':'hidden'));
    let html='';
    if(mode!=='chords'){
      const overridden=l.entries.slice(first,last+1).some(row=>row.bass&&row.source!==null);
      html+=`<section class="group">
        <div class="row"><h3>Bass notes</h3>${reset('Notes',overridden)}</div>
        <div class="row actions"><span class="muted">${esc(summary)}</span>
          ${act('clearNotes',icon('trash')+label,'class="outline" title="Replace selected bass notes with rests (Delete)" '+(selected.length?'':'disabled'))}
        </div></section>`
    }
    if(single&&mode!=='bass'){
      // Include existing subdivisions so an offbeat chord keeps its original start.
      const times=[...new Set([...numList(b.beats).map(n=>4*n),...b.chords.map(c=>c.at)])].sort((a,b)=>a-b);
      const fields=times.map(at=>{
        const beat=beatName(at).slice(5),name=b.chords.find(c=>c.at===at)?.name;
        return `<label>${esc(beat)}<input data-print-tick="${at}" aria-label="Chord on beat ${esc(beat)}" maxlength="64" spellcheck="false" placeholder="–" value="${esc(name)}"></label>`
      }).join('');
      html+=`<section class="group">
        <div class="row"><h3>Chords</h3>${reset('Chords',e.chords&&e.source!==null)}<span class="muted small">By beat</span></div>
        <div class="chordBox" style="grid-template-columns:repeat(${Math.min(times.length,4)},1fr)">${fields}</div>
      </section>`
    }
    return html
  }
  function clearNotes(){
    if(mode==='chords'||tab!=='bars'||!selectedNotes(model()).length)return;
    const rest=target?.kind==='notes'&&first===last?Math.min(target.anchor,target.at):0;
    edit(l=>{
      for(let i=first;i<=last;i++){
        const e=l.entries[i],notes=music(e).notes;
        const kept=notes.filter(n=>!noteInRange(i,n.at));
        if(kept.length!==notes.length)e.bass=kept.map(plainNote)
      }
      target=first===last?{kind:'rest',at:rest}:{kind:'cleared'}
    })
  }
  function setChord(el){
    const at=+el.dataset.printTick,name=el.value.trim();
    edit(l=>{
      const e=l.entries[first];
      e.chords=music(e).chords.filter(c=>c.at!==at).map(({at,name})=>({at,name}));
      if(name)e.chords.push({at,name});
      e.chords.sort((a,b)=>a.at-b.at)
    },el);
    button('resetChords').hidden=entry().source===null
  }
  function options(){
    for(const t of ['bars','text','page'])button(t+'Tab').setAttribute('aria-pressed',String(tab===t));
    const l=model(),e=l.entries[first],end=l.entries[last];
    const toggle=(name,label,value)=>act(name,label,'class="outline" aria-pressed="'+!!value+'"');
    const flow=selectField('perRow','Bars per line',l.perRow,numList(8,1));
    const gap=number('gap','Line spacing',l.gap,0,20,'mm');
    if(tab==='bars'){
      const single=first===last,plural=single?'bar':'bars';
      const origin=single&&e.source==null?'Inserted bar':single&&first!==e.source?'Practice bar '+(e.source+1):'';
      panel.innerHTML=`${musicPanel(l)}
        <section class="group">
        <div class="row"><h3>Bar details</h3><span class="muted small">${origin}</span></div>
        <div class="row actions">
          ${act('copy',icon('copy')+' Copy '+plural,'class="outline" title="Copy selected bars (⌘C)"')}
          ${act('paste',icon('paste')+' Paste '+(clip?.length>1?'bars':'bar'),'class="outline" title="Replace the music from this bar (⌘V)" '+(clip?'':'disabled'))}
        </div>
        <div class="row actions">
          ${act('insert','Insert bar','title="Add an empty bar after the selection"')}
          ${act('deleteBar','Delete '+plural,'title="Remove the selected bars from the print layout" '+(last-first+1===l.entries.length?'disabled':''))}
        </div>
        ${clip?'<div class="row actions">'+act('insertCopies',icon('paste')+' Insert '+(clip.length===1?'copy':'copies')+' after','class="outline" title="Insert copied bars after the selection (⇧⌘V)"')+'</div>':''}
        <p>Shift-click to select a range. Edits here affect the printed chart only.</p></section>
        <section><h3>Repeats & endings</h3>
        <div class="pl-row">
          ${toggle('repeatStart','<b>𝄆</b> Start',e.repeatStart)}
          ${toggle('repeatEnd','End <b>𝄇</b>',end.repeatEnd)}
          ${toggle('double','<b>‖</b> Double',end.double)}
        </div>
        ${selectField('ending','Ending',e.ending||'',printScore.endings.map(n=>[n,n?n+'.':'None']))}
        ${selectField('sign','Sign at start',e.sign||'',printScore.signs)}
        ${selectField('jump','Jump at end',end.jump||'',printScore.jumps)}
        </section>
        <section><h3>Spacing</h3>
        ${flow}
        ${number('width','Bar width',e.width||100,50,200,'%')}
        <input type="range" min="50" max="200" value="${e.width||100}" aria-label="Relative bar width" data-slider="width">
        ${selectField('break','Break after',end.break||'',[['','Automatic'],['line','New line'],['page','New page']])}
        <p>Drag a barline to resize two neighbouring bars. Width is relative to the other bars on the line.</p></section>`
    }else if(tab==='page'){
      panel.innerHTML=`<section><h3>Page setup</h3><div class="pl-paper">A4 portrait <span>210 × 297 mm</span></div>
        ${selectField('mode','Show',mode,[['both','Bass + chords'],['bass','Bass'],['chords','Chords']])}
        ${flow}${gap}
        <input type="range" min="0" max="20" value="${l.gap}" aria-label="Space between lines" data-slider="gap">
        ${number('chordSize','Chord size',l.chordSize,7,16,'pt')}
        <label class="pl-check"><input type="checkbox" data-field="numbers" ${l.numbers?'checked':''}> Show bar numbers</label></section>
        <section><h3>Page heading</h3>
        <div class="pl-row">${act('title','Edit title','class="outline"') }${act('subtitle','Edit details','class="outline"')}</div>
        <p>Click text to style it. Drag to move it. Double-click empty paper to add a note.</p></section>
        <section><h3>Arrangement</h3>
        <p>${l.entries.length} printed bars · ${doc.bars.length} practice bars</p>
        ${act('reset','Reset print layout','class="outline"')}
        <p>Restores the original order, labels and spacing. You can undo this change.</p></section>`
    }else{
      const k=key.split(':')[1]||key,t=textInfo();
      const names={title:'Title',subtitle:'Song details',section:'Section',cue:'Cue'};
      const list=['title','subtitle',...barKeys()].map(id=>{
        const f=id.split(':')[1]||id;
        return [id,names[f]||'Note '+(+f.slice(1)+1)]
      });
      panel.innerHTML=`<section>${selectField('textKey','Edit',key,list)}
        <textarea id="layoutText" spellcheck="false" aria-label="Printed text" placeholder="Type your text" rows="3" maxlength="240">${esc(t.text)}</textarea>
        ${k==='section'?'<div class="pl-row presets">'+['Intro','Verse','Chorus','Bridge','Outro'].map(w=>act('preset',w)).join('')+'</div>':''}
        <div class="pl-type">Times New Roman</div>
        <div class="pl-row pl-font">${number('size','Size',t.size,6,48,'pt')}
        ${toggle('bold','<b>B</b>',t.bold)}${toggle('italic','<i>I</i>',t.italic)}${toggle('underline','<u>U</u>',t.underline)}</div>
        <p>Drag the text on the page, or nudge it with the arrow keys. Hold Shift for larger steps.</p>
        <div class="pl-row">${act('auto','Auto position','class="outline" '+(t.x==null?'disabled':''))}
        ${act('removeText','Remove text','class="outline"')}</div>
        </section>
        <section><h3>At bar ${first+1}</h3>
        <div class="pl-row">${act('label','Section','class="outline"')}${act('cue','Cue','class="outline"')}${act('add','Add text','class="outline"')}</div></section>`;
      for(const effect of ['bold','italic','underline']){
        const b=button(effect);b.title=effect[0].toUpperCase()+effect.slice(1);b.setAttribute('aria-label',b.title)
      }
    }
  }

  // A text field or slider creates a single undo step for the entire gesture.
  function edit(fn,field=null){
    const prev=snapshot();
    doc.printLayout??=printScore.blank(doc);
    fn(doc.printLayout);
    if(prev.json!==JSON.stringify(doc)){
      if(!field||field!==editField){
        undos.push({...prev,printEdit:true});if(undos.length>60)undos.shift()
      }
      editField=field;redos=[];save()
    }
    render();
    if(!field)options()
  }
  function selection(){return {first,last,anchor,key,tab,target}}
  function restore(prev){
    editField=null;
    if(prev)({first,last,anchor,key,tab,target}=prev);
    else target=null;
    const entries=model().entries;
    first=Math.min(first,entries.length-1);last=Math.min(last,entries.length-1);
    anchor=clamp(anchor,first,last);
    if(key.includes(':')&&!barKeys().includes(key)){key='';tab='bars'}
    render();options()
  }
  function removeText(){
    if(!key)return;
    const target=key,field=target.split(':')[1];
    key='';tab='bars';
    edit(l=>{
      if(field?.startsWith('n'))l.entries[first].notes.splice(+field.slice(1),1);
      else printScore.updateText(l,target,{text:''})
    })
  }
  function run(action,el){
    const l=model();
    switch(action){
      case 'exportSelection':exportSelection();return;
      case 'undo':case 'redo':
        document.activeElement?.blur();command(action);return;
      case 'prevBar':case 'nextBar':choose(action==='prevBar'?first-1:last+1);reveal();return;
      case 'prevPage':case 'nextPage':{
        const id=clamp(page+(action==='prevPage'?-1:1),0,view.sheets.length-1);
        canvas.scrollTop+=pages.children[id].getBoundingClientRect().top-canvas.getBoundingClientRect().top-20;
        choose(view.bars.findIndex(b=>b.page===id));return
      }
      case 'textTab':chooseText(key||first+':section');return;
      case 'pageTab':case 'barsTab':tab=action==='pageTab'?'page':'bars';key='';target=null;panel.scrollTop=0;options();paintSelection();return;
      case 'clearNotes':clearNotes();return;
      case 'resetNotes':case 'resetChords':
        edit(l=>{
          target=null;
          for(let i=first;i<=last;i++){
            const e=l.entries[i];
            if(e.source!==null)delete e[action==='resetNotes'?'bass':'chords']
          }
        });return;
      case 'copy':
        clip=copy(l.entries.slice(first,last+1));
        options();
        notify(clip.length===1?'Bar copied':'Copied '+clip.length+' bars');return;
      case 'paste':{
        if(!clip)return;
        const from=first;
        if(from+clip.length>l.entries.length){notify('Not enough bars left. Choose Insert copies after.');return}
        if(clip.some((e,i)=>music(e).beats!==music(l.entries[from+i]).beats)){
          notify('Choose bars with matching meters or insert copies instead.');return
        }
        // Paste only the music, keeping the destination headings, signs and spacing.
        edit(l=>{
          anchor=first;last=from+clip.length-1;key='';tab='bars';target=null;
          clip.forEach((row,i)=>{
            const b=music(row),dest=l.entries[from+i];
            dest.bass=b.notes.map(plainNote);dest.chords=copy(b.chords)
          })
        });reveal();return
      }
      case 'insert':case 'insertCopies':{
        if(action==='insertCopies'&&!clip)return;
        const pasted=action==='insert'?[{source:null,beats:music(l.entries[last]).beats}]:copy(clip);
        if(l.entries.length+pasted.length>printScore.limit){notify('This arrangement has reached its bar limit.');return}
        edit(l=>{
          first=anchor=last+1;last=first+pasted.length-1;key='';tab='bars';target=null;
          // Keep the copied labels with their new bars instead of placing
          // two text objects at the same absolute page coordinates.
          for(const e of pasted)for(const t of [e.section,e.cue,...(e.notes||[])]){
            if(t){delete t.x;delete t.y;delete t.page;delete t.free}
          }
          l.entries.splice(first,0,...pasted)
        });reveal();return
      }
      case 'deleteBar':{
        const count=last-first+1;
        if(count===l.entries.length){notify('Keep at least one bar in your layout.');return}
        edit(l=>{
          target=null;
          l.entries.splice(first,count);
          anchor=last=first=Math.min(first,l.entries.length-1)
        });reveal();return
      }
      case 'reset':
        edit(()=>{first=last=anchor=0;key='';target=null;delete doc.printLayout});canvas.scrollTop=0;return;
      case 'repeatStart':edit(l=>{const e=l.entries[first];e.repeatStart=!e.repeatStart});return;
      case 'repeatEnd':case 'double':edit(l=>{
        const e=l.entries[last];e[action]=!e[action];
        if(e[action])delete e[action==='double'?'repeatEnd':'double']
      });return;
      case 'section':case 'label':case 'cue':{
        const id=first+':'+(action==='cue'?'cue':'section');
        if(!printScore.textFor(doc,l,id).text){
          edit(l=>printScore.updateText(l,id,{text:action==='cue'?'Cue':'Verse'}))
        }
        chooseText(id,true);return
      }
      case 'note':case 'add':{
        const n=entry().notes?.length||0;
        if(n>=12){notify('Choose another bar to add more text.');return}
        edit(l=>{(l.entries[first].notes??=[]).push({text:'Note'})});
        chooseText(first+':n'+n,true);return
      }
      case 'title':case 'subtitle':chooseText(action,true);return;
      case 'bold':case 'italic':case 'underline':{
        const value=!textInfo()[action];
        edit(l=>printScore.updateText(l,key,{[action]:value}));return
      }
      case 'preset':edit(l=>printScore.updateText(l,key,{text:el.textContent}));return;
      case 'auto':edit(l=>printScore.updateText(l,key,{x:undefined,y:undefined,page:undefined,free:undefined}));reveal();return;
      case 'removeText':removeText();return
    }
  }
  function setField(f,v,control=null){
    if(f==='mode'){edit(l=>{l.mode=v;mode=v});draw();return}
    if(f==='textKey'){chooseText(v,true);return}
    edit(l=>{
      switch(f){
        case 'perRow':case 'gap':case 'numbers':case 'chordSize':l[f]=v;break;
        case 'sign':l.entries[first][f]=v;break;
        case 'jump':case 'break':l.entries[last][f]=v;break;
        case 'size':printScore.updateText(l,key,{size:v});break;
        case 'width':case 'ending':
          for(let i=first;i<=last;i++)l.entries[i][f]=v;
          break
      }
    },control);
    if(!control&&['perRow','break','ending','sign','jump'].includes(f))reveal()
  }
  root.addEventListener('click',e=>{
    const el=e.target.closest('[data-action]');
    if(el){e.stopPropagation();run(el.dataset.action,el)}
  });
  panel.addEventListener('focusin',e=>{
    if(e.target.dataset.printTick==null)return;
    target={kind:'chord',at:+e.target.dataset.printTick};
    // Keep the active input, its selection and its native text undo history.
    const notes=button('clearNotes')?.closest('section');
    if(notes){
      const box=document.createElement('div');
      box.innerHTML=musicPanel(model());notes.replaceWith(box.firstElementChild)
    }
    paintSelection()
  });
  panel.addEventListener('input',e=>{
    const el=e.target;
    if(el.dataset.printTick!=null){
      setChord(el)
    }else if(el.id==='layoutText'){
      edit(l=>printScore.updateText(l,key,{text:el.value}),el)
    }else if(el.dataset.slider){
      const f=el.dataset.slider;
      panel.querySelector('[data-field="'+f+'"]').value=el.value;
      setField(f,+el.value,el)
    }
  });
  panel.addEventListener('change',e=>{
    const el=e.target,f=el.dataset.field;
    if(!f){if(el.dataset.slider)editField=null;return}
    if(el.type==='number'){
      const v=clamp(Math.round(el.valueAsNumber),+el.min,+el.max);
      if(!Number.isFinite(v)){options();return}
      el.value=v;
      const slider=panel.querySelector('[data-slider="'+f+'"]');
      if(slider)slider.value=v;
      setField(f,v,el)
    }else setField(f,el.type==='checkbox'?el.checked:f==='perRow'?+el.value:el.value)
  });
  panel.addEventListener('focusout',()=>{editField=null});
  $('#layoutZoom').onchange=()=>{zoom();reveal()};
  canvas.addEventListener('scroll',updatePage);
  new ResizeObserver(zoom).observe(canvas);

  function startMove(e){
    if(e.button!==0||gesture)return;
    const hit=e.target.closest('[data-text],[data-edge-bar],[data-bar]');
    if(!hit)return;
    e.preventDefault();canvas.focus({preventScroll:true});
    const {text,edgeBar,bar}=hit.dataset;
    const sheet=hit.closest('.sheet'),box=sheet.getBoundingClientRect();
    const g={id:e.pointerId,x:e.clientX,y:e.clientY,scale:1200/box.width,hit,sheet};
    if(text){
      chooseText(text);
      g.item=view.texts.get(text);
      if(e.detail>1){chooseText(text,true);return}
    }else if(edgeBar!=null){
      g.edge=+edgeBar;
      choose(g.edge);
      hit.classList.add('pl-drag')
    }else{
      const note=e.target.closest('.note'),chord=e.target.closest('[data-chord]');
      const rest=e.target.closest('.rest'),slash=mode==='chords'&&e.target.closest('[data-tick]');
      const point=note?{kind:'notes',at:+note.dataset.at}:
        chord||slash?{kind:'chord',at:+(chord?.dataset.at??slash.dataset.tick)}:
        rest?{kind:'rest',at:+rest.dataset.at}:null;
      choose(+bar,e.shiftKey,point);
      if(point)panel.scrollTop=0;
      if(target?.kind==='chord')g.chord=target.at;
      if(target?.kind==='notes')g.note=true
    }
    gesture=g;pages.setPointerCapture(e.pointerId)
  }
  function move(e){
    const g=gesture;
    if(!g||e.pointerId!==g.id)return;
    const dx=(e.clientX-g.x)*g.scale,dy=(e.clientY-g.y)*g.scale;
    if(!g.moved&&Math.hypot(dx,dy)<4)return;
    g.moved=true;
    if(g.item){
      const {item}=g;
      const node=document.elementFromPoint(e.clientX,e.clientY)?.closest('.sheet')||g.hit.closest('.sheet');
      const origin=g.sheet.getBoundingClientRect(),to=node.getBoundingClientRect();
      const p=printScore.position(item,item.x+dx+(origin.left-to.left)*g.scale,item.y+dy+(origin.top-to.top)*g.scale,
        +node.dataset.page,view.sheets.length);
      g.pos=p;
      if(g.hit.parentNode!==node)node.appendChild(g.hit);
      g.hit.setAttribute('transform','translate('+p.x+' '+p.y+')')
    }else if(g.edge!=null){
      g.width=printScore.resize(view.bars[g.edge],dx);
      g.hit.setAttribute('transform','translate('+g.width.dx+' 0)')
    }else{
      const hit=document.elementFromPoint(e.clientX,e.clientY);
      const bar=hit?.closest('#layoutPages [data-bar]');
      if(!bar)return;
      if(g.note){
        const note=hit.closest('.note');
        if(note)choose(+bar.dataset.bar,true,{kind:'notes',at:+note.dataset.at})
      }else if(+bar.dataset.bar!==anchor||first!==last)choose(+bar.dataset.bar,true)
    }
  }
  function endMove(e,cancel=false){
    const g=gesture;
    if(!g||e&&e.pointerId!==g.id)return;
    gesture=null;
    if(pages.hasPointerCapture(g.id))pages.releasePointerCapture(g.id);
    if(g.edge!=null){g.hit.removeAttribute('transform');g.hit.classList.remove('pl-drag')}
    if(g.item){
      g.hit.setAttribute('transform','translate('+g.item.x+' '+g.item.y+')');
      if(g.hit.parentNode!==g.sheet)g.sheet.appendChild(g.hit)
    }
    if(cancel)return;
    if(g.chord!=null&&!g.moved){
      const field=panel.querySelector('[data-print-tick="'+g.chord+'"]');
      if(field){field.focus();field.select()}
    }
    if(g.pos)place(g.item,g.pos);
    if(g.width)edit(l=>{
      l.entries[g.edge].width=g.width.first;
      l.entries[g.edge+1].width=g.width.second
    })
  }
  function place(item,{x,y,page}){
    edit(l=>printScore.updateText(l,item.key,{x,y,page:page-item.base}))
  }
  pages.addEventListener('pointerdown',startMove);
  pages.addEventListener('pointermove',move);
  pages.addEventListener('pointerup',e=>endMove(e));
  for(const name of ['pointercancel','lostpointercapture'])pages.addEventListener(name,e=>endMove(e,true));
  window.addEventListener('blur',()=>endMove(null,true));
  pages.addEventListener('dblclick',e=>{
    const hit=e.target.closest('[data-text]');
    if(hit){chooseText(hit.dataset.text,true);return}
    const sheet=e.target.closest('.sheet');
    if(!sheet||e.target.closest('[data-bar],[data-edge-bar]'))return;
    const rect=sheet.getBoundingClientRect(),scale=1200/rect.width;
    const x=Math.round((e.clientX-rect.left)*scale),y=Math.round((e.clientY-rect.top)*scale)-12;
    const page=+sheet.dataset.page;
    let distance=Infinity,id=-1;
    view.bars.forEach((b,i)=>{
      if(b.page!==page)return;
      const d=Math.hypot(b.x-x,b.y-y);
      if(d<distance){distance=d;id=i}
    });
    if(id===-1)return;
    const n=model().entries[id].notes?.length||0;
    if(n>=12){notify('Choose another bar to add more text.');return}
    edit(l=>{(l.entries[id].notes??=[]).push({text:'Note',free:true,x,y,page:0})});
    chooseText(id+':n'+n,true)
  });

  function canCopy(){
    return editing()&&!key&&!document.activeElement.matches('input,textarea,select')
  }
  for(const name of ['beforecopy','beforepaste','copy','paste']){
    document.addEventListener(name,e=>{
      if(!canCopy())return;
      e.preventDefault();
      if(name==='copy'||name==='paste')run(name)
    })
  }
  document.addEventListener('keydown',e=>{
    if(!editing())return;
    const k=e.key,cmd=e.metaKey||e.ctrlKey;
    if(e.target.matches('input,textarea,select')){
      if(cmd&&key&&e.target.id==='layoutText'&&['b','i','u'].includes(k.toLowerCase())){
        e.preventDefault();run({b:'bold',i:'italic',u:'underline'}[k.toLowerCase()]);return
      }
      if(k==='Escape'||(k==='Enter'&&!e.target.matches('textarea'))){e.preventDefault();e.target.blur()}
      return
    }
    if(gesture){if(k==='Escape')endMove(null,true);e.preventDefault();return}
    if(cmd){
      const name={c:'copy',v:'paste',b:'bold',i:'italic',u:'underline'}[k.toLowerCase()];
      if(!name||Boolean(key)===['copy','paste'].includes(name))return;
      e.preventDefault();run(name==='paste'&&e.shiftKey?'insertCopies':name);return
    }
    if(k==='Escape'){if(key)choose(first);else close();return}
    if(k==='Backspace'||k==='Delete'){
      e.preventDefault();
      if(!e.repeat){
        if(key)removeText();
        else if(target?.kind!=='chord')clearNotes()
      }
      return
    }
    if(!k.startsWith('Arrow')||e.target.id==='wave')return;
    e.preventDefault();
    const distance=e.shiftKey?12:2;
    const dx=k==='ArrowLeft'?-1:k==='ArrowRight'?1:0,dy=k==='ArrowUp'?-1:k==='ArrowDown'?1:0;
    if(key){
      const item=view.texts.get(key);
      if(item)place(item,printScore.position(item,item.x+dx*distance,item.y+dy*distance,item.page,view.sheets.length))
    }else choose((anchor===first?last:first)+dx+dy*model().perRow,e.shiftKey);
    reveal()
  });
  function open(sourceBar){
    if(active()||!doc)return;
    stopPreview();
    const at=Number.isInteger(sourceBar)?model().entries.findIndex(e=>e.source===sourceBar):0;
    first=last=anchor=Math.max(0,at);page=0;clip=target=null;key='';tab='bars';panel.scrollTop=0;
    $('#layoutSong').textContent=doc.title;
    $('#layoutDetails').textContent=[doc.artist,doc.key,doc.bpm+' BPM',doc.beats+'/4',doc.bars.length+' bars'].filter(Boolean).join(' · ');
    btn('layout').setAttribute('aria-pressed','true');btn('practice').setAttribute('aria-pressed','false');
    root.hidden=false;document.body.classList.add('in-layout');
    canvas.scrollTop=canvas.scrollLeft=0;
    zoom();render();options();practice.display();canvas.focus({preventScroll:true});
    if(first)reveal()
  }
  function close(){
    if(!active())return;
    document.activeElement?.blur();endMove(null,true);root.hidden=true;document.body.classList.remove('in-layout');
    btn('layout').setAttribute('aria-pressed','false');btn('practice').setAttribute('aria-pressed','true');
    clearHeads();sources=[];bySource.clear();
    pages.replaceChildren();panel.replaceChildren();view=clip=editField=null;bars=[];
    btn('layout').focus({preventScroll:true});drawWave();practice.display();focusBar(playing?whichBar(stamp):bar)
  }
  return {open,close,restore,selection,transport,loopSelection,pngSaved,get active(){return active()}}
}
