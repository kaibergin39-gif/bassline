'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const nativeApp=window.webkit?.messageHandlers?.app;
let host=nativeApp;
const send=(cmd,info={})=>host.postMessage({cmd,...info});
window.addEventListener('error',e=>send('log',{text:e.message+' @ '+e.lineno}));
const icons={
  library:'M4 4h3v16H4zm6 0h3v16h-3zm6 2 3-1 3 14-3 1Z',
  notes:'M9 17V6l11-3v12M9 10l11-3 M9 17a3.5 2.5 0 1 1-7 1 3.5 2.5 0 1 1 7-1m11-2a3.5 2.5 0 1 1-7 1 3.5 2.5 0 1 1 7-1',
  cross:'M6 6l12 12M6 18 18 6',
  layout:'M5 2h10l4 4v16H5z M14 2v5h5 M8 11h8 M8 14h8 M8 17h5',
  folder:'M2 6q0-2 2-2h6l3 3h7q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z M2 10h20',
  save:'M4 3h12l5 5v13H3V3z M8 3v6h8V3 M7 21v-8h10v8',
  print:'M6 9V3h12v6M6 17H3V9h18v8h-3 M6 14h12v7H6z M17 11.5h1',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9a3 3 0 1 1 5 2c-2 1.5-2 2-2 3 M12 17.5h.01',
  download:'M12 2v13m-5-5 5 5 5-5 M3 15v5h18v-5',
  add:'M12 4v16 M4 12h16',minus:'M4 12h16',
  stop:'M5 5h14v14H5Z',
  metronome:'M9 3h6l5 18H4L9 3Z M7 16h10 M12 16l7-12 M15 8l3 2',
  play:'M6 3.8q0-1.6 1.6-.7l13 8q1.5.9 0 1.8l-13 8q-1.6.9-1.6-.7Z',
  pause:'M5 4h5v16H5z M14 4h5v16h-5z',
  back:'M4 4h2v16H4z M20 4 8 12l12 8z',
  loop:'M17 2l4 4-4 4 M21 6H8a5 5 0 0 0-5 5 M7 22l-4-4 4-4 M3 18h13a5 5 0 0 0 5-5',
  wave:'M2 10v4m4-8v12m4-16v20m4-15v10m4-13v16m4-10v4',
  undo:'M9 5 3 11l6 6 M3 11h11a7 7 0 0 1 7 7',
  redo:'M15 5l6 6-6 6 M21 11H10a7 7 0 0 0-7 7',
  prev:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7',
  pencil:'m4 15 13-13 5 5L9 20l-7 2Z M14 5l5 5',
  tune:'M3 6h6m4 0h8M3 12h12m4 0h2M3 18h3m4 0h11 M9 4h4v4H9z M15 10h4v4h-4z M6 16h4v4H6z',
  copy:'M8 8h13v13H8z M4 16H3V3h13v1',paste:'M8 5H4v16h16V5h-4 M8 3h8v4H8z M8 12h8m-8 4h6',
  tick:'M4 12l5 5L20 6',trash:'M3 6h18 M6 6l1 15h10l1-15 M9 5V3h6v2 M10 10v7m4-7v7'
};
function icon(k){
  const solid=['play','pause','back','stop'].includes(k);
  return `<svg class="ico" viewBox="0 0 24 24" fill="${solid?'currentColor':'none'}" stroke="${solid?'none':'currentColor'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[k]}"/></svg>`;
}
$$('[data-icon]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon)));
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
const copy=x=>JSON.parse(JSON.stringify(x));
const time=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const fmt=n=>Number(n.toFixed(3));
const opt=(v,label,sel)=>`<option value="${esc(v)}" ${sel==v?'selected':''}>${esc(label)}</option>`;
const numList=(n,start=0)=>Array.from({length:n},(_,i)=>i+start);
const pitchName=m=>staffPitch.name(m,doc.key);
const lengths={1:'16th',2:'8th',3:'Dotted 8th',4:'Quarter',6:'Dotted quarter',8:'Half',12:'Dotted half',16:'Whole'};
const durationName=len=>lengths[len]||len+'/16';
const beatName=t=>'Beat '+(1+Math.floor(t/4))+['',' e',' &',' a'][t%4];
let snapToKey=true;
const keys='Cb Gb Db Ab Eb Bb F C G D A E B F# C# Abm Ebm Bbm Fm Cm Gm Dm Am Em Bm F#m C#m G#m D#m A#m'.split(' ');
const modal=$('#modal'), paper=$('#paper'), scrollBox=$('#scroll');
let doc, mode='both', zoom=100, bar=0, tick=0, fine=false, stamp=0, duration=0;
let reviewLoop=null;
let playing=false, solo=false, busy=false, demo=false, testing=false;
let undos=[], redos=[], clipboard, flash, lastBar=-1, positions=[], drag=false;
const current=()=>doc.bars[bar];
const selected=()=>current().notes.find(n=>n.at===tick);
const barEl=i=>paper.querySelector(`[data-bar="${i}"]`);
const btn=cmd=>$(`[data-do="${cmd}"]`);
const playable=()=>duration>0;
const practice=installPracticeLoop();
const journal=practiceJournal();
const studio=createStudio();
const layoutEditor=createLayoutEditor();
const notation=createNotationPractice();
let currentId=null,printAfterLoad=null,closing=false,closedAtLaunch=false,deleting=null;
const dashboard=createDashboard({
  open:openSaved,close:returnToEditor,askDelete,choose:()=>command('open'),importSong:()=>command('import'),
  pref:enabled=>send('startupPreference',{enabled}),
  favourite:(id,value)=>send('favourite',{id,value})
});
function notify(text){
  clearTimeout(flash);$('#toast').textContent=text;$('#toast').hidden=false;
  flash=setTimeout(()=>$('#toast').hidden=true,3200)
}
function pop(content){
  notation.stop();
  modal.removeAttribute('aria-labelledby');modal.removeAttribute('aria-describedby');
  modal.innerHTML=content;
  if(modal.querySelector('#deleteChart')){
    modal.setAttribute('aria-labelledby','deleteTitle');
    modal.setAttribute('aria-describedby','deleteDetails deleteWhat deleteKeep')
  }
  if(!modal.open)modal.showModal()
}
function cleanup(d){
  if(!Array.isArray(d.bars)||!d.bars.length||d.bars.length>5000||!Number.isFinite(d.bpm)||d.bpm<10||d.bpm>500)throw Error('Missing tempo or bars');
  d.title=String(d.title||'Untitled').slice(0,120);d.artist=String(d.artist||'').slice(0,100);
  if(!keys.includes(d.key))d.key='C';
  for(const b of d.bars){
    if(!Number.isInteger(b.beats)||b.beats<1||b.beats>8||!Number.isFinite(b.start)||!Number.isFinite(b.end)||b.start<0||b.end>86400||b.end<=b.start)throw Error('Invalid bar timing');
    const ticks=b.beats*4;
    b.notes=(b.notes||[]).filter(n=>Number.isInteger(n.at)&&n.at>=0&&n.at<ticks&&Number.isInteger(n.midi)&&n.midi>=12&&n.midi<=84&&Number.isInteger(n.len)&&n.len>0).sort((a,b)=>a.at-b.at);
    b.notes=b.notes.filter((n,i,a)=>i===0||n.at!==a[i-1].at);
    b.notes.forEach((n,i,a)=>n.len=Math.min(n.len,(a[i+1]?.at??ticks)-n.at));
    b.chords=(b.chords||[]).filter(c=>Number.isInteger(c.at)&&c.at>=0&&c.at<ticks&&typeof c.name==='string'&&c.name).sort((a,b)=>a.at-b.at).slice(0,ticks);
    b.section=String(b.section||'');b.cue=String(b.cue||'');
  }
  if(!Number.isInteger(d.beats)||d.beats<1||d.beats>8)d.beats=d.bars[0].beats;
  if(![8,16].includes(d.division))d.division=8;
  if(!Array.isArray(d.peaks)||d.peaks.length>50000||!d.peaks.every(Number.isFinite))d.peaks=[];
  d.offset=d.bars[0].start;
  printScore.clean(d);
  return d;
}
function start(data){
  let incoming;
  try{incoming=cleanup(data.chart)}catch(e){return receive('error','Invalid chart. '+e.message)}
  dashboard.hide();
  document.body.classList.remove('booting');
  layoutEditor.close();
  reviewLoop=null;
  drag=false;
  editor.cancel();practice.cancel();studio.reset();stopPreview();
  busy=false;modal.close();
  doc=incoming;currentId=data.id??null;
  notation.reset();
  closedAtLaunch=!!(data.startup&&data.closed);
  dashboard.current(currentId,data.showStart);
  if(closedAtLaunch)dashboard.closed();
  const wantPrint=printAfterLoad!==null&&printAfterLoad===currentId;
  printAfterLoad=null;closing=false;
  demo=data.example;testing=data.test;duration=data.duration;
  fine=doc.division===16;
  undos=[];redos=[];mode=doc.printLayout?.mode||'both';playing=solo=false;lastBar=-1;
  $('#speed').value='1';$('#source').classList.remove('active');
  $('#total').textContent=time(duration);$('#status').textContent=demo?'Example chart':nativeApp?'Saved on this Mac':'Saved in this browser';
  const first=doc.bars.findIndex(b=>b.notes.length>=4);
  bar=demo&&first>=0?first:0;
  const resumed=journal.restore();
  tick=current().notes[0]?.at||0;
  stamp=demo||resumed?Math.min(duration,current().start):0;
  if(resumed&&journal.resumeTime!=null)stamp=journal.resumeTime;
  revealSubdivisions();draw();scrollBox.scrollTop=0;focusBar(bar,true);
  send('seek',{time:stamp});transport();drawWave();
  studio.soloOptions();
  if(doc.timingNotice)notify(doc.timingNotice);
  if(data.save)save();
  if(data.startup&&(data.showStart!==false||closedAtLaunch))showDashboard('home');
  else if(wantPrint)openLayout();
  if(testing)send('test');
}
function save(){
  if(testing)return;
  $('#status').textContent='Saving…';demo=false;
  send('autosave',{id:currentId,chart:journal.chart()})
}
function snapshot(){return {json:JSON.stringify(doc),bar,tick,mode,printSelection:layoutEditor.active?layoutEditor.selection():null}}
function changed(prev,full=false){
  if(!full&&current()?.notes.some(n=>n.votes)){
    const old=JSON.parse(prev.json).bars[bar]?.notes||[];
    for(const n of current().notes){
      if(n.votes&&!old.some(o=>o.at===n.at&&o.midi===n.midi&&o.len===n.len))confirmed(n)
    }
  }
  if(prev.json===JSON.stringify(doc))return;
  undos.push(prev);if(undos.length>60)undos.shift();redos=[];
  save();if(full)draw();else {drawRow(bar);refresh()}
}
function change(fn,full=false){const prev=snapshot();fn();changed(prev,full)}
function history(back){
  if(/INPUT|TEXTAREA/.test(document.activeElement.tagName)){
    document.execCommand(back?'undo':'redo');return;
  }
  const from=back?undos:redos, to=back?redos:undos;
  if(!from.length||layoutEditor.active&&!from.at(-1).printEdit)return;
  const prev=from.pop();to.push({...snapshot(),printEdit:prev.printEdit});
  if(prev.printEdit){
    const old=JSON.parse(prev.json).printLayout;
    if(old)doc.printLayout=old;else delete doc.printLayout;
    if(prev.mode!==mode){mode=prev.mode;draw()}
    save();
    if(layoutEditor.active)layoutEditor.restore(prev.printSelection);
    else {refresh();notify('Print layout '+(back?'restored':'updated'))}
    return
  }
  const priorTempo=doc.bpm;
  doc=JSON.parse(prev.json);bar=prev.bar;tick=prev.tick;journal.clearPosition();revealSubdivisions();
  if(doc.bpm!==priorTempo)notation.reset();
  practice.sync();save();draw();focusBar(bar)
}
function system(i,preview=null,interactive=false){
  const row=doc.bars.slice(i,i+4);
  if(preview)row[bar-i]=preview;
  return drawSystem(row,{interactive,start:i,key:doc.key,prevBeats:doc.bars[i-1]?.beats,last:i+4>=doc.bars.length,mode})
}
function details(){
  $('#title').textContent=doc.title;
  $('#details').innerHTML=[doc.artist,doc.key,doc.bpm+' BPM',doc.beats+'/4',doc.bars.length+' bars',doc.browserDraft?'Quick draft':studio.summary(doc.engines)].filter(Boolean).map(s=>`<span>${esc(s)}</span>`).join('');
}
function draw(){
  details();
  $$('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode));
  paper.innerHTML=numList(Math.ceil(doc.bars.length/4)).map(i=>system(i*4,null,true)).join('');
  practice.mark();
  refresh()
}
function drawRow(i,preview=null){
  const start=Math.floor(i/4)*4;
  paper.children[start/4].outerHTML=system(start,preview,true);
  practice.mark(paper.children[start/4])
}
function refresh(){
  positions=doc.bars.flatMap((b,i)=>b.notes.filter(n=>n.review).map(n=>[i,n.at]));
  $('#review').hidden=!positions.length;
  $('#review').textContent='Review · '+positions.length;
  btn('undo').disabled=!undos.length;btn('redo').disabled=!redos.length;
  $('#jump').innerHTML=doc.bars.map((b,i)=>b.section||!i?opt(i,(i+1)+'   '+(b.section||'Start')):'').join('');
  markReview();highlight();inspector();transport()
}
function confirmed(n){
  delete n.review;delete n.confidence;delete n.votes;delete n.durations
}
function voteReview(note){
  if(!note || !Array.isArray(note.votes) || !['high','review','uncertain'].includes(note.confidence))return '';
  const readings=note.votes.slice(0,5).filter(p=>p===null||(Number.isInteger(p)&&p>=16&&p<=64));
  if(!readings.length)return '';
  const votes=new Map();
  for(const p of readings)votes.set(p,(votes.get(p)||0)+1);
  const durations=Array.isArray(note.durations)?note.durations.slice(0,5).filter(l=>Number.isInteger(l)&&l>=1&&l<=32):[];
  const distinct=[...new Set(durations)];
  const title={high:'High',review:distinct.length>1?'Review length':'Review',uncertain:'Uncertain'}[note.confidence];
  const choices=distinct.map(l=>`<button data-duration-vote="${l}" ${l===note.len||l>barEdit.maxLen(current(),current().notes.indexOf(note))?'disabled':''}>${esc(durationName(l))} · ${durations.filter(v=>v===l).length}</button>`).join('');
  const options=[...votes].sort((a,b)=>b[1]-a[1]).map(([p,count])=>
    `<button data-vote="${p??'none'}" ${p===note.midi?'disabled':''} title="${p===null?'Remove this note start':'Use this pitch'}">${p===null?'No attack':esc(pitchName(p))} · ${count}</button>`).join('');
  return `<section class="vote-review" data-rank="${note.confidence}"><strong>${title} · ${votes.get(note.midi)||0} of ${readings.length} on pitch</strong>
    <div>${options}<button data-do="reviewLoop" class="loop-review" ${playable()?'':'disabled'}>Loop bar</button></div>${choices?'<div>'+choices+'</div>':''}</section>`
}
function markReview(){
  for(const n of paper.querySelectorAll('[data-review=true],[data-confidence]')){
    if(!n.querySelector('.uncertain'))n.insertAdjacentHTML('beforeend',`<circle class="uncertain" cx="${n.dataset.x}" cy="${+n.dataset.y>129?155:138}" r="3.1"/>`)
  }
}
function highlight(at=tick,b=current(),active=false){
  paper.querySelectorAll('.is-selected').forEach(e=>e.classList.remove('is-selected'));
  const el=barEl(bar);el.classList.add('is-selected');
  el.querySelector(`.note[data-at="${at}"],.rest[data-tick="${at}"]`)?.classList.add('is-selected');
  editor.decorate(el,b.notes.find(n=>n.at===at),active);
  let i=bar;while(i>0&&!doc.bars[i].section)i--;
  $('#jump').value=i
}
function focusBar(i,top=false){
  if(layoutEditor.active||dashboard.active)return;
  const el=barEl(i)?.ownerSVGElement;if(!el)return;
  const r=el.getBoundingClientRect(),box=scrollBox.getBoundingClientRect();
  if(top||r.bottom>box.bottom-8||r.top<box.top+2){
    scrollBox.scrollTop+=r.top-box.top-(top?24:Math.max(14,(box.height-r.height)*.32));
  }
  const b=barEl(i).getBoundingClientRect();
  if(b.left<box.left||b.right>box.right)scrollBox.scrollLeft+=b.left-box.left-30;
}
function select(i,at=0,seek=true,top=false){
  journal.clearPosition();
  bar=clamp(i,0,doc.bars.length-1);tick=clamp(at,0,current().beats*4-1);
  revealSubdivisions();
  highlight();inspector();focusBar(bar,top);practice.followSelection();
  if(seek&&playable()&&practice.contains(current().start))scrub(current().start,false);
  if(seek)journal.position(bar)
}
function inspector(){
  stopPreview();
  showInspector(current(),tick)
}
function showInspector(b,tick){
  const note=b.notes.find(n=>n.at===tick),cells=b.beats*4,stride=(fine||tick%2)?1:2;

  $('#barName').textContent='Bar '+(bar+1);$('#count').textContent='of '+doc.bars.length;
  btn('prev').disabled=!bar;btn('next').disabled=bar===doc.bars.length-1;
  const labels=['','e','&','a'];
  const grid=numList(cells/stride).map(i=>{
    const t=i*stride,n=b.notes.find(n=>n.at===t),held=b.notes.some(n=>n.at<t&&n.at+n.len>t);
    const beat=t%4?labels[t%4]:String(1+t/4);
    return `<div class="beat">${beat}</div><button data-pos="${t}" class="${t===tick?'chosen ':''}${n?'down ':''}${n?.review?'doubt':''}" title="Beat ${(t/4)+1}">${n?pitchName(n.midi):held?'—':'·'}</button>`
  });
  const col=stride===1?(b.beats%2===0?8:4):Math.min(8,cells/stride);
  const maxLen=note?barEdit.maxLen(b,b.notes.indexOf(note)):cells-tick-b.notes.filter(n=>n.at>tick).length;
  const dotted=[3,6,12].includes(note?.len);
  const base=dotted?note.len*2/3:note?.len;
  const keyName=doc.key.replace(/m$/,'').replaceAll('#','♯').replaceAll('b','♭')+(doc.key.endsWith('m')?' minor':' major');
  const palette=[16,8,4,2,1,'dot','rest'].map(value=>{
    const dot=value==='dot',rest=value==='rest';
    const title=dot?'Toggle dotted duration':rest?'Make rest (Delete)':durationName(value)+' note';
    const active=dot?dotted:rest?!note:base===value;
    const target=dot?(dotted?base:base*1.5):value;
    const unavailable=rest?!note:target>maxLen||(dot&&![2,4,8].includes(base));
    return `<button data-length="${value}" title="${title}" aria-label="${title}" aria-pressed="${active}" ${unavailable?'disabled':''}>${noteIcon(value)}</button>`
  }).join('');
  const chords=numList(b.beats).map(i=>`<label>${i+1}<input maxlength="14" placeholder="–" data-beat="${i}" aria-label="Chord on beat ${i+1}" spellcheck="false" value="${esc(b.chords.find(c=>c.at===i*4)?.name)}"></label>`).join('');
  $('#inspector').innerHTML=`
  <div class="group" ${mode==='chords'?'hidden':''}>
    <div class="row"><h3>Bass notes</h3><button data-do="preview" title="Play the written bass notes" class="small mini" ${b.notes.length?'':'disabled'}>${icon('play')} Hear bar</button></div>
    <div class="row snap-controls">
      <button data-do="snap" class="small" aria-pressed="${snapToKey}" title="Snap pitch to the key signature. Hold Option while dragging for semitones.">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M4 4h5v9a3 3 0 0 0 6 0V4h5v9a8 8 0 0 1-16 0zM4 8h5m6 0h5"/></svg>
        ${snapToKey?'Snap to '+esc(keyName):'Chromatic'}
      </button>
      <button data-do="fine" title="Change the horizontal snap grid" class="small">${stride===1?'1/16':'1/8'} grid ⇄</button>
    </div>
    <div class="grid" style="grid-template-columns:repeat(${col},1fr)">${grid.map((x,i)=>'<div class="slot">'+x+'</div>').join('')}</div>
    <div class="palette" role="group" aria-label="Note values">${palette}</div>
    <div class="row">
      <label>Pitch<span class="stepper">
        <button data-do="lower" title="Down a semitone">−</button>
        <select id="pitch" aria-label="Sounding pitch">${opt('', 'Rest',note?'x':'')}${numList(49,16).map(m=>opt(m,pitchName(m),note?.midi)).join('')}</select>
        <button data-do="raise" title="Up a semitone">+</button>
      </span></label>
      <label>Duration<select id="length" ${note?'':'disabled'}>${numList(maxLen,1).map(l=>opt(l,durationName(l),note?.len??Math.min(stride,maxLen))).join('')}</select></label>
    </div>
    <div class="row actions">${note?`<button data-do="octDown" class="outline" title="Down an octave">−8va</button><button data-do="octUp" class="outline" title="Up an octave">+8va</button>`:'<button data-do="addNote" class="primary">Add note</button>'}
    ${note?.review?`<button data-do="accept" class="confirm">${icon('tick')} Confirm</button>`:note?`<button data-do="rest" class="outline">Make rest</button>`:''}
    </div>
    ${voteReview(note)}
    <div class="drag-help">Drag a note to move it. Drag the <i></i> below it to change its length. Double-click a rest or empty staff to add a note.</div>
  </div>
  <div class="group" ${mode==='bass'?'hidden':''}>
    <div class="row"><h3>Chords</h3><span class="muted small">By beat</span></div>
    <div class="chordBox" style="grid-template-columns:repeat(${Math.min(b.beats,4)},1fr)">${chords}</div>
  </div>
  <div class="group">
    <div class="row"><h3>Bar details</h3><button data-do="timing" class="small mini" title="Adjust the start of this bar">${time(b.start)} · Edit timing</button></div>
    <div class="row"><label>Section<input id="section" placeholder="Verse, chorus…" value="${esc(b.section)}" maxlength="32"></label>
    <label class="small">Meter<select id="barMeter">${numList(8,1).map(m=>opt(m,m+'/4',b.beats)).join('')}</select></label></div>
    <label class="field">Cue<input id="cue" placeholder="Lyric or playing cue" value="${esc(b.cue)}" maxlength="70"></label>
    <div class="row actions"><button data-do="copy" class="outline">${icon('copy')} Copy bar</button><button data-do="paste" class="outline" ${clipboard?'':'disabled'}>${icon('paste')} Paste</button></div>
    <div class="row actions"><button data-do="insert">Insert bar</button><button data-do="remove" ${doc.bars.length===1?'disabled':''}>Delete bar</button></div>
  </div>`;
}

function revealSubdivisions(){
  if(tick%2||current().notes.some(n=>n.at%2||n.len%2))fine=true;
}
function setLength(len){
  const n=selected(),b=current();
  if(!n||len===n.len)return;
  change(()=>{
    b.notes=barEdit.resize(b,b.notes.indexOf(n),len).notes;
    confirmed(selected());
    revealSubdivisions()
  })
}
function defaultPitch(){
  const prior=[...current().notes].reverse().find(x=>x.at<tick);
  if(prior&&!snapToKey)return prior.midi;
  return staffPitch.midi(prior?staffPitch.step(prior.midi,doc.key):-3,doc.key)
}
function chooseValue(value){
  const n=selected();
  if(value==='rest')return setPitch(null);
  if(value==='dot'){
    if(n)setLength([3,6,12].includes(n.len)?n.len*2/3:n.len*1.5);
    return
  }
  if(n)setLength(+value);
  else setPitch(defaultPitch(),+value);
}
function steppedPitch(midi,step,delta,alt){
  if(alt||!snapToKey)return clamp(midi+delta,16,64);
  let target=step+delta;
  const lower=staffPitch.step(16,doc.key),upper=staffPitch.step(64,doc.key);
  target=clamp(target,lower,upper);
  if(staffPitch.midi(target,doc.key)<16)target++;
  if(staffPitch.midi(target,doc.key)>64)target--;
  return staffPitch.midi(target,doc.key)
}
function applyStaffEdit(result,old){
  const n=result.notes[result.index];
  if(n.at!==old.at||n.midi!==old.midi||n.len!==old.len)confirmed(n);
  const prev=snapshot();
  current().notes=result.notes;
  tick=n.at;revealSubdivisions();
  if(prev.json!==JSON.stringify(doc))changed(prev);
  else {drawRow(bar);refresh()}
  practice.followSelection();
  if(playable()&&!playing&&!practice.enabled)scrub(current().start,false);
  if(!playing&&n.midi!==old.midi&&!testing)auditionPitch(n.midi)
}
const editor=installStaffEditing(paper,{
  disabled:()=>!doc||busy||modal.open||mode==='chords'||practice.active,
  stride:()=>fine?1:2,
  bar:i=>doc.bars[i],
  selection:()=>({bar,tick,fine}),
  pitch:steppedPitch,
  label:n=>[pitchName(n.midi),beatName(n.at),durationName(n.len)].join(' · '),
  click:select,
  insert(i,at,step){
    select(i,at,false);
    if(current().notes.some(n=>n.at<=at&&n.at+n.len>at))return;
    const midi=staffPitch.midi(step,snapToKey?doc.key:'C');
    setPitch(midi);
    if(!playing&&!testing)auditionPitch(midi)
  },
  select(i,at){
    stopPreview();bar=i;tick=at
  },
  preview(i,result){
    // Leave the actual document untouched until the pointer is released.
    const b={...current(),notes:result.notes},at=b.notes[result.index].at;
    drawRow(i,b);
    highlight(at,b,true);showInspector(b,at);
    return barEl(i)
  },
  restore(prior){
    const row=bar;
    ({bar,tick,fine}=prior);
    drawRow(row);refresh()
  },
  commit:applyStaffEdit
});
function auditionPitch(midi){
  // A short, quiet note on release avoids overlapping plucks while dragging.
  if(!window.AudioContext)return;
  audioContext??=new AudioContext();
  audioContext.resume();
  const ctx=audioContext,t=ctx.currentTime;
  const osc=ctx.createOscillator(),amp=ctx.createGain();
  osc.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(5),Float32Array.from([0,1,.75,.32,.16])));
  osc.frequency.value=440*2**((midi-69)/12);
  amp.gain.setValueAtTime(0,t);
  amp.gain.linearRampToValueAtTime(.2,t+.006);
  amp.gain.exponentialRampToValueAtTime(.001,t+.32);
  osc.connect(amp);amp.connect(ctx.destination);
  osc.start(t);osc.stop(t+.34)
}


function setPitch(value,length){
  const n=selected(),b=current();
  if(value==null && !n)return;
  change(()=>{
    if(value==null)b.notes=b.notes.filter(x=>x!==n);
    else if(n){n.midi=clamp(value,16,64);confirmed(n)}
    else{
      for(const x of b.notes)if(x.at<tick&&x.at+x.len>tick)x.len=tick-x.at;
      b.notes.push({at:tick,midi:clamp(value,16,64),len:1});
      b.notes.sort((a,b)=>a.at-b.at);
      const idx=b.notes.findIndex(x=>x.at===tick);
      const gap=(b.notes[idx+1]?.at??b.beats*4)-tick;
      b.notes=barEdit.resize(b,idx,length??Math.min(fine?1:2,gap)).notes;
      revealSubdivisions()
    }
  })
}
function reflow(from){
  let t=from?doc.bars[from-1].end:doc.offset;
  for(const b of doc.bars.slice(from)){const span=b.end-b.start;b.start=t;b.end=t+=span}
  practice.sync()
}
function adjustMeter(beats){
  change(()=>{
    const b=current();b.beats=beats;b.end=b.start+beats*60/doc.bpm;
    b.notes=b.notes.filter(n=>n.at<beats*4);b.chords=b.chords.filter(c=>c.at<beats*4);
    b.notes.forEach(n=>n.len=Math.min(n.len,beats*4-n.at));tick=Math.min(tick,beats*4-1);
    reflow(bar+1)
  },true)
}
function moveBar(op){
  change(()=>{
    if(op==='insert'){
      const b=current(), start=b.end;
      doc.bars.splice(++bar,0,{start,end:start+b.beats*60/doc.bpm,beats:b.beats,notes:[],chords:[],section:'',cue:''})
      printScore.sourceEdit(doc.printLayout,bar,true)
    }else if(doc.bars.length>1){
      doc.bars.splice(bar,1);printScore.sourceEdit(doc.printLayout,bar,false);
      bar=Math.min(bar,doc.bars.length-1)
    }
    tick=0;reflow(bar)
  },true);select(bar)
}
function commitField(el){
  const b=current(),prev=snapshot();
  if(el.dataset.beat!=null){
    const t=+el.dataset.beat*4;
    b.chords=b.chords.filter(c=>c.at!==t);
    if(el.value.trim())b.chords.push({at:t,name:el.value.trim()});
    b.chords.sort((a,b)=>a.at-b.at)
  }else if(['section','cue'].includes(el.id)){b[el.id]=el.value.trim()}
  else return;
  if(prev.json!==JSON.stringify(doc)){
    if(!el.hasAttribute('data-recorded')){
      undos.push(prev);if(undos.length>60)undos.shift();redos=[];
      el.setAttribute('data-recorded','');
      el.addEventListener('blur',()=>el.removeAttribute('data-recorded'),{once:true})
    }
    save();
    drawRow(bar);highlight();markReview();btn('undo').disabled=false;btn('redo').disabled=true;
    if(el.id==='section') {
      $('#jump').innerHTML=doc.bars.map((b,i)=>b.section||!i?opt(i,(i+1)+'   '+(b.section||'Start')):'').join('');highlight()
    }
  }
}
$('#inspector').addEventListener('input',e=>{
  if(e.target.tagName==='INPUT')commitField(e.target)
});
$('#inspector').addEventListener('change',e=>{
  const el=e.target;
  if(el.id==='pitch')setPitch(el.value?+el.value:null);
  else if(el.id==='length')setLength(+el.value);
  else if(el.id==='barMeter')adjustMeter(+el.value);
  else commitField(el)
});
paper.addEventListener('click',e=>{
  if(e.target.closest('.loop-lane'))return;
  const el=e.target.closest('[data-bar]');if(!el)return;
  const n=e.target.closest('[data-at],[data-tick]');
  const t=Number(n?.dataset.at??n?.dataset.tick??0);
  select(Number(el.dataset.bar),t);
  if(e.target.closest('[data-chord]')||mode==='chords')$(`[data-beat="${Math.floor(t/4)}"]`)?.select();
  else if(e.target.closest('.cue'))$('#cue').select();
  else if(e.target.closest('.section'))$('#section').select()
});
$('#jump').onchange=e=>{select(+e.target.value,0,true,true);e.target.blur()};
$('#speed').onchange=e=>{send('rate',{value:+e.target.value});e.target.blur();practice.display();journal.remember()};
function whichBar(t){
  let lo=0,hi=doc.bars.length;
  while(lo+1<hi){const mid=(lo+hi)>>1;if(doc.bars[mid].start<=t)lo=mid;else hi=mid}
  return lo
}
function scrub(t,follow=true){
  notation.stop();
  if(!practice.contains(t))practice.off();
  stamp=clamp(t,0,duration);send('seek',{time:stamp});
  if(follow){select(whichBar(stamp),0,false);if(!drag)journal.position(bar)}
  transport()
}
const waveTrack=$('#wave'),waveCanvas=$('#wave canvas'),waveCursor=$('#cursor');
const playButton=$('#play'),elapsed=$('#elapsed');
let waveform,playhead,transportLinked,transportDirect;

// Keep the waveform on the canvas between ticks. ResizeObserver handles layout
// changes. A seek or loop wrap only recolours the columns crossed by the cursor.
function buildWave(peaks,w,h,scale){
  waveCanvas.width=Math.round(w*scale);waveCanvas.height=Math.round(h*scale);
  const ctx=waveCanvas.getContext('2d'),count=Math.ceil(w/3),n=peaks?.length||0;
  const columns=[];
  ctx.fillStyle='#898c82';
  for(let i=0;i<count;i++){
    const from=Math.floor(i*n/count),to=Math.ceil((i+1)*n/count);
    let sum=0;
    for(let j=from;j<to;j++)sum+=peaks[j]**4;
    const level=to>from?Math.min(1,1.35*sum/(to-from)):.055;
    const height=Math.max(2,Math.round(level*h*.92));
    const rect=[Math.round(i*3*scale),Math.round((h-height)*scale/2),Math.round(2*scale),Math.round(height*scale)];
    columns.push(rect);ctx.fillRect(...rect)
  }
  return {peaks,w,h,scale,ctx,columns,cut:0}
}
function drawWave(checkSize=true){
  if(!doc)return;
  const scale=window.devicePixelRatio||1;
  const rebuild=!waveform||waveform.peaks!==doc.peaks||waveform.scale!==scale;
  if(checkSize||rebuild){
    const w=waveCanvas.clientWidth,h=waveCanvas.clientHeight;
    if(rebuild||waveform.w!==w||waveform.h!==h)waveform=buildWave(doc.peaks,w,h,scale)
  }
  const {ctx,columns,cut,w}=waveform,t=clamp(stamp/Math.max(duration,1),0,1);
  const next=Math.ceil(t*columns.length);
  if(cut!==next){
    ctx.fillStyle=next>cut?'#f3c555':'#898c82';
    for(let i=Math.min(cut,next);i<Math.max(cut,next);i++)ctx.fillRect(...columns[i]);
    waveform.cut=next
  }
  waveCursor.style.transform='translateX('+(t*w)+'px)';
  const second=Math.round(stamp);
  if(waveform.second!==second){waveTrack.setAttribute('aria-valuenow',second);waveform.second=second}
  if(waveform.duration!==duration){waveTrack.setAttribute('aria-valuemax',duration);waveform.duration=duration}
}
function transport(){
  if(!doc)return;
  const label=time(stamp),symbol=playing?'pause':'play';
  if(elapsed.textContent!==label)elapsed.textContent=label;
  if(playButton.dataset.icon!==symbol){
    playButton.dataset.icon=symbol;playButton.innerHTML=icon(symbol);
    playButton.setAttribute('aria-label',playing?'Pause':'Play');
    practice.playback()
  }
  if(transportLinked!==playable()||transportDirect!==!!doc.direct){
    transportLinked=playable();transportDirect=!!doc.direct;
    for(const item of ['play','rewind','analyze','compare','source'])btn(item).disabled=!transportLinked;
    btn('source').hidden=transportDirect||!transportLinked;btn('link').hidden=transportLinked
  }
  if(!notation.active){
    const i=whichBar(stamp),b=doc.bars[i];
    scoreCursor(playing,i,clamp((stamp-b.start)/(b.end-b.start),0,1))
  }
  if(layoutEditor.active)layoutEditor.transport();
  drawWave(false)
}
function scoreCursor(active,i=-1,frac=0){
  // Edits can replace an entire SVG row while the same bar is playing.
  if(playhead&&(!active||i!==lastBar||!playhead.node.isConnected)){
    playhead.el.classList.remove('playing');playhead.node.remove();playhead=null
  }
  if(active&&!playhead){
    const el=barEl(i);
    if(el){
      el.classList.add('playing');
      el.insertAdjacentHTML('beforeend','<path id="head" d="M0 50v86" stroke="#dc9727" stroke-width="2.4" pointer-events="none"/>');
      playhead={el,node:el.lastElementChild,grid:el.dataset.grid.split(',').map(Number)}
    }
    if(i!==lastBar&&!editor.active&&!practice.active&&!layoutEditor.active)focusBar(i);
  }
  lastBar=i;
  if(playhead){
    const {node,grid}=playhead;
    const pos=frac*(grid.length-1);
    const j=Math.min(grid.length-2,Math.floor(pos));
    node.setAttribute('transform','translate('+(grid[j]+(grid[j+1]-grid[j])*(pos-j))+',0)')
  }
}
// Preview the position visually. Committing only once avoids dozens of
// overlapping audio restarts and score rebuilds per waveform gesture.
function previewWave(e){
  if(drag?.id!==e.pointerId)return;
  stamp=clamp((e.clientX-drag.left)/drag.width,0,1)*duration;
  elapsed.textContent=time(stamp);drawWave(false)
}
waveTrack.onpointerdown=e=>{
  if(!playable()||drag||e.button!==0)return;
  notation.stop();
  const {left,width}=waveTrack.getBoundingClientRect();
  drag={id:e.pointerId,left,width,prior:stamp};
  waveTrack.setPointerCapture(e.pointerId);previewWave(e)
};
waveTrack.onpointermove=previewWave;
waveTrack.onpointerup=e=>{
  if(drag?.id!==e.pointerId)return;
  previewWave(e);drag=false;scrub(stamp)
};
waveTrack.onlostpointercapture=waveTrack.onpointercancel=e=>{
  if(drag?.id!==e.pointerId)return;
  stamp=drag.prior;drag=false;transport()
};
new ResizeObserver(drawWave).observe(waveTrack);
// Comparison dialogs can audition alternate notes without changing the open part.
let audioContext, previewNodes=[], previewBus, previewTimer;
function stopPreview(){
  notation.stop();
  clearTimeout(previewTimer);
  if(previewBus){
    const now=audioContext.currentTime,end=now+.006;
    previewBus.gain.setValueAtTime(1,now);
    previewBus.gain.linearRampToValueAtTime(0,end);
    for(const node of previewNodes)node.stop(end);
    previewNodes=[];previewBus=null
  }
  if(btn('preview'))btn('preview').innerHTML=icon('play')+' Hear bar'
}
function previewBar(b=current(),onDone=()=>{}){
  if(previewNodes.length){stopPreview();return}
  if(playing)send('pause');
  if(!b.notes.length){notify('This bar contains only rests');return}
  audioContext??=new AudioContext();
  audioContext.resume();
  const ctx=audioContext, start=ctx.currentTime+.035;
  previewBus=ctx.createGain();previewBus.connect(ctx.destination);
  const unit=Math.min(b.end-b.start, 90*b.beats/doc.bpm)/(b.beats*4*+$('#speed').value);
  const wave=ctx.createPeriodicWave(new Float32Array(7),Float32Array.from([0,1,.78,.34,.21,.08,.04]));
  for(const n of b.notes){
    const t=start+unit*n.at, d=unit*n.len;
    const oscillator=ctx.createOscillator(),amp=ctx.createGain();
    oscillator.setPeriodicWave(wave);
    oscillator.frequency.value=440*2**((n.midi-69)/12);
    amp.gain.setValueAtTime(0,t);
    amp.gain.linearRampToValueAtTime(.32,t+.006);
    amp.gain.exponentialRampToValueAtTime(.13,t+d*.8);
    amp.gain.linearRampToValueAtTime(0,t+d);
    oscillator.connect(amp);amp.connect(previewBus);
    oscillator.start(t);oscillator.stop(t+d+.016);previewNodes.push(oscillator)
  }
  btn('preview').innerHTML=icon('pause')+' Stop';
  previewTimer=setTimeout(()=>{stopPreview();onDone()},1000*unit*b.beats*4+75)
}

// The dashboard sits above the live editor. Browsing or resuming the same
// song never rebuilds the document, clears undo, or discards print edits.
function showDashboard(view){
  document.activeElement?.blur();stopPreview();
  if(playing)send('pause');
  dashboard.show(view);send('library')
}
function returnToEditor(){
  if(!doc){dashboard.show('home');return}
  dashboard.hide();
  if(closedAtLaunch){
    closedAtLaunch=false;
    dashboard.current(currentId);
    send('songResumed')
  }
  drawWave();transport();
  if(layoutEditor.active)$('#layoutCanvas').focus({preventScroll:true});
  else btn('practice').focus({preventScroll:true})
}
function openLayout(){
  if(!doc||layoutEditor.active)return;
  const r=practice.range;
  const first=playing?whichBar(stamp):r.enabled?r.first:undefined;
  layoutEditor.open(first)
}
function openSaved(id,print){
  if(busy||closing)return;
  if(doc&&(id===null?demo:id===currentId)){
    returnToEditor();
    if(print)openLayout();
    else if(layoutEditor.active)layoutEditor.close();
    return
  }
  printAfterLoad=print?id:null;
  if(id===null)send('example');
  else send('load',{id})
}
function closeSong(){
  if(!doc||closing)return;
  stopPreview();
  if(playing)send('pause');
  closing=true;
  // Freeze input until the host commits its final write. A failed save
  // leaves the song, undo stack and selection available for recovery.
  document.body.inert=true;
  send('closeSong',{id:currentId,chart:demo?null:journal.chart()})
}
function clearEditor(){
  document.body.inert=false;
  closing=closedAtLaunch=playing=false;
  layoutEditor.close();studio.reset();stopPreview();
  currentId=printAfterLoad=doc=playhead=waveform=null;
  undos=[];redos=[];clipboard=null;duration=stamp=0;
  paper.replaceChildren();$('#inspector').replaceChildren();
}
function songClosed(){
  clearEditor();dashboard.closed();showDashboard('home')
}
function askDelete({id,title,artist,bpm,count,time}){
  if(modal.open||closing||busy||deleting||dashboard.view!=='library')return;
  const edited=time?'Edited '+new Date(time).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'';
  const details=[artist,count+(count===1?' bar':' bars'),bpm&&bpm+' BPM',edited].filter(Boolean).join(' · ');
  $('#toast').hidden=true;
  const action=nativeApp?'Move to Trash':'Delete chart';
  const what=nativeApp?
    'The chart, print layout and practice log will move to the Trash. Bassline will remove cached bass tracks used only by this chart.':
    'This permanently deletes the chart, print layout and practice log from this browser. The saved audio copy is removed if no other chart uses it.';
  pop(`<section id="deleteChart">
    <div class="delete-heading">${icon('trash')}<h2 id="deleteTitle">Delete this chart?</h2></div>
    <div class="delete-details" id="deleteDetails"><strong>${esc(title)}</strong><small>${esc(details)}</small></div>
    <p id="deleteWhat">${id===currentId&&!closedAtLaunch?'This will close the open chart. ':''}${what}</p>
    <p id="deleteKeep">Your original recording and exported files stay untouched.</p>
    <footer><button type="button" class="outline" data-do="close" autofocus>Cancel</button>
    <button type="button" data-do="confirmDelete">${action}</button></footer></section>`);
  // Bind the immutable row shown in the dialog, even if a save refreshes the list.
  const confirm=$('#deleteChart [data-do=confirmDelete]');
  confirm.onclick=e=>{
    e.stopPropagation();
    if(deleting||!modal.open||!modal.contains(confirm)||dashboard.view!=='library')return;
    deleting=id;
    for(const button of modal.querySelectorAll('button'))button.disabled=true;
    confirm.textContent=nativeApp?'Moving…':'Deleting…';
    send('deleteChart',{id,title,time})
  }
}
function chartDeleted({id,cleanupIncomplete}){
  if(!deleting||deleting!==id)return;
  deleting=null;
  modal.close();
  if(id===currentId)clearEditor();
  dashboard.removed(id);send('library');
  notify(cleanupIncomplete?'Chart moved to Trash. Some cached bass tracks could not be removed.':
    nativeApp?'Chart moved to Trash':'Chart deleted')
}
const meterOptions=b=>numList(7,2).map(i=>opt(i,i+'/4',b)).join('');
function settings(){
  pop(`<form id="settings"><h2>Song details</h2>
  <label class="field">Title<input name="title" value="${esc(doc.title)}" maxlength="100" required></label>
  <label class="field">Artist<input name="artist" value="${esc(doc.artist)}" maxlength="80"></label>
  <div class="row field"><label>Key signature<select name="key">${keys.map(k=>opt(k,k,doc.key)).join('')}</select></label>
  <label>Tempo (BPM)<input name="bpm" type="number" step="any" min="10" max="500" value="${doc.bpm}" required></label>
  <label>First beat (s)<input name="offset" type="number" min="0" step="any" value="${doc.offset}" required></label></div>
  <p>Changing the tempo or first beat moves the chart against the recording. The key signature changes spelling and leaves pitches intact.</p>
  <button type="button" class="outline" data-do="link">Relink recording…</button>
  <footer><button type="button" data-do="close">Cancel</button><button class="primary">Apply changes</button></footer></form>`)
}
function timing(){
  const b=current(),min=bar?doc.bars[bar-1].start+.01:0;
  pop(`<form id="timing"><h2>Timing for bar ${bar+1}</h2><div class="row field">
  <label>Start in seconds<input name="start" type="number" min="${min}" max="${b.end-.01}" step="any" value="${fmt(b.start)}" required></label>
  <button type="button" data-do="now" class="outline small" style="align-self:end">Use playhead</button></div>
  <p>Move this bar line to the downbeat. The bars before and after it keep their other boundaries.</p>
  <footer><button type="button" data-do="close">Cancel</button><button class="primary">Set start</button></footer></form>`)
}
modal.onsubmit=e=>{
  e.preventDefault();const f=e.target,v=Object.fromEntries(new FormData(f));
  if(f.id==='settings'){
    change(()=>{
      doc.title=v.title.trim()||'Untitled';doc.artist=v.artist.trim();doc.key=v.key;
      const ratio=doc.bpm/+v.bpm;
      doc.bars.forEach(b=>{for(const t of ['start','end'])b[t]=+v.offset+(b[t]-doc.offset)*ratio});
      doc.offset=+v.offset;doc.bpm=+v.bpm;if(ratio!==1)notation.reset();practice.sync()
    },true)
  }else if(f.id==='timing'){
    change(()=>{current().start=+v.start;if(bar)doc.bars[bar-1].end=+v.start;else doc.offset=+v.start;practice.sync()})

  }
  modal.close()
};
modal.oncancel=e=>{if(deleting){e.preventDefault();return}if(busy){e.preventDefault();send('cancel')}};
function help(){
  pop(`<h2>Using Bassline</h2>
  ${nativeApp?'':'<p>Browser charts are separate from the Mac app. Use <strong>Save as</strong> and <strong>My charts → Open chart</strong> to move a chart. Choose <strong>Link recording</strong> to reconnect its audio. For a PDF, choose Save as PDF in the print dialog.</p>'}
  ${host.limited?'<p>Opening the HTML file uses a quick estimate from the mix. Bass focus filters out high frequencies. For full bass separation, use the Mac app or double-click <strong>Bassline Browser.command</strong> in the project folder.</p>':''}
  <p>Choose <strong>New song</strong> or drop a recording on the window. Click <strong>Bassline</strong> to return to Start. <strong>Close song</strong> saves your work in <strong>My charts</strong> and clears the editor.</p>
  <p>Use <strong>Compare</strong> to try a different bass reading of a bar or loop. Listen to both parts and select individual changes. <strong>Transcribe again</strong> makes a separate chart. The <strong>Practice log</strong> stores named loops, notes and progress with your chart.</p>
  <p>In <strong>Practice</strong>, <strong>Play notation</strong> (Shift + Space) plays the written bass from the selected bar, or repeats the active loop. <strong>Metronome</strong> (M) adds a click, or repeats the selected meter on its own. Beat one is accented. The BPM field changes only these Practice sounds. Press Space to stop them.</p>
  <p>Click a bar to cue the recording. Press <kbd>Space</kbd> to play or pause. Use <strong>${host.limited?'Bass focus':'Solo bass'}</strong> and the speed menu to check tricky parts.</p>
  <p><strong>Loop bars</strong> by dragging across the numbered strips above the music, or type the first and last bar. Click one number for a single bar. Drag either gold grip to adjust the range. <strong>Play loop</strong> starts at the first bar. Press <kbd>L</kbd> to toggle looping. Seeking outside the loop on the waveform turns it off.</p>
  <p><strong>Drag a note</strong> up or down by scale steps, or sideways to move it within the bar. Hold <kbd>Option</kbd> for semitones or <kbd>Shift</kbd> to lock the drag to one direction. Press <kbd>Esc</kbd> to cancel. Double-click empty staff space to add a note.</p>
  <p>Drag the gold handle below a selected note to change its duration, or pick a note value. Longer notes use rests first, then move or shorten later notes. The bar keeps its meter. Choose the dot for a dotted note or the rest symbol to remove a note.</p>
  <p><kbd>↑</kbd> <kbd>↓</kbd> follow the snap setting. Hold Option for semitones or Shift for octaves. <kbd>←</kbd> <kbd>→</kbd> move by bar. Hold Option to move the note one grid step. Press Delete to make a rest. Labels show sounding pitch. The staff is written one octave higher.</p>
  <p>Cross-check and Expert use green for agreement, gold for review and red for uncertainty. Select a note to choose a reading or loop the bar. Other models use gold dots for review. <strong>Review</strong> steps through them. Edit a chord above the staff or add one by beat. Change the song details using the pencil by the title.</p>
  <p>Click <strong>Bassline</strong> to return to the start window. <strong>New song</strong> opens import settings. <strong>My charts</strong> searches by title or artist. <strong>Close song</strong> keeps the saved chart. Clear <strong>Show at startup</strong> to resume directly.</p>
  <p>Recording playback, speed and loops carry over to <strong>Print layout</strong>. Select consecutive linked bars and choose <strong>Loop selection</strong> to hear that passage. The From and To fields always refer to the original recording. Inserted blank measures have no audio.</p>
  <p><strong>Print layout</strong> opens an A4 score. Shift-click or drag across bars to select a passage. Click a note and press Delete to make a rest. Select a chord to edit it by beat. Paste replaces the music in bars with a matching meter. Insert copies adds the passage after your selection. Delete bar removes a printed measure. Practice bars and loops stay intact. Drag a barline for more room. Choose <strong>Section</strong> or <strong>Add text</strong>, then drag the text into place. Repeats and navigation signs are printed instructions for the player.</p>
  <p>In <strong>Print layout</strong>, drag across bars or Shift-click the last bar. Choose <strong>Save bars as PNG</strong> below the editing controls to save just those measures and their text in one image.</p>
  <p>Save as creates an editable chart linked to the original audio. Export PDF and Print use the selected view and hide review marks.</p>
  <footer><button data-do="close" class="primary">Done</button></footer>`)
}

function command(cmd){
  if(editor.active)editor.cancel();
  if(practice.active)practice.cancel();
  if(deleting||closing||busy&&cmd!=='cancel')return;
  if((dashboard.active||!doc)&&!['home','library','example','import','open','close','cancel','help'].includes(cmd))return;
  if(['save','pdf','print','open','import','library','home','closeSong','practice','layout'].includes(cmd))document.activeElement?.blur();
  const n=doc&&selected();
  switch(cmd){
    case 'import':studio.options(cmd);break;
    case 'home':case 'library':modal.close();showDashboard(cmd);break;
    case 'closeSong':closeSong();break;
    case 'open':case 'example':case 'link':
      stopPreview();modal.close();send(cmd);break;
    case 'practice':layoutEditor.close();break;
    case 'layout':openLayout();break;
    case 'loopSelection':layoutEditor.loopSelection();break;
    case 'save':stopPreview();send('save',{title:doc.title,chart:journal.chart()});break;
    case 'pdf':case 'print':stopPreview();send(cmd,nativeApp?printLayout():{});break;
    case 'cancel':send(cmd);break;
    case 'close':modal.close();break;
    case 'settings':settings();break;
    case 'help':help();break;
    case 'timing':timing();break;
    case 'now':modal.querySelector('[name=start]').value=fmt(stamp);break;
    case 'compare':case 'analyze':studio.options(cmd);break;
    case 'journal':journal.show();break;
    case 'zoomIn':case 'zoomOut':
      zoom=clamp(zoom+(cmd==='zoomIn'?10:-10),70,180);paper.style.width=zoom+'%';
      $('#scale').textContent=zoom+'%';focusBar(bar);break;
    case 'review':{
      const p=positions.find(([i,t])=>i>bar||(i===bar&&t>tick))||positions[0];
      if(p){if(mode==='chords'){mode='both';draw()}select(...p)}
      break
    }
    case 'accept':if(n)change(()=>confirmed(n));break;
    case 'reviewLoop':
      if(playable()){
        practice.set(bar,bar);
        if(!solo&&!doc.direct&&!host.limited){
          reviewLoop=bar;send('source',{bass:true,separator:studio.soloModel()})
        }else if(practice.enabled)send('play',{time:current().start})
      }
      break;
    case 'prev':select(bar-1);break;
    case 'next':select(bar+1);break;
    case 'undo':case 'redo':history(cmd==='undo');break;
    case 'snap':snapToKey=!snapToKey;inspector();break;
    case 'fine':fine=!fine;if(!fine)tick-=tick%2;highlight();inspector();break;
    case 'addNote':setPitch(defaultPitch());break;
    case 'raise':case 'lower':case 'octUp':case 'octDown':
      setPitch((n?.midi??33)+({raise:1,lower:-1,octUp:12,octDown:-12})[cmd]);break;
    case 'rest':setPitch(null);break;
    case 'insert':case 'remove':moveBar(cmd);break;
    case 'copy':clipboard=copy(current());inspector();notify('Bar copied');break;
    case 'paste':
      if(clipboard&&current().beats===clipboard.beats){
        change(()=>{const c=copy(clipboard);current().notes=c.notes;current().chords=c.chords;tick=0})
      }else notify('Choose a bar with the same meter');
      break;
    case 'preview':notation.bar();break;
    case 'playNotation':notation.play();break;
    case 'metronome':notation.toggleClick();break;
    case 'play':
      stopPreview();
      if(!layoutEditor.active&&!playing&&playable())focusBar(whichBar(practice.contains(stamp)?stamp:practice.start));
      if(playable())send(playing?'pause':'play',playing?{}:{time:practice.contains(stamp)?stamp:practice.start});
      break;
    case 'source':notation.stop();send('source',{bass:!solo,separator:studio.soloModel()});break;
    case 'loop':practice.toggle();break;
    case 'playLoop':practice.play();break;
    case 'rewind':scrub(practice.start);break;
  }
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b)return;
  if(b.dataset.durationVote!==undefined){
    const value=Number(b.dataset.durationVote);
    if(selected()?.durations?.includes(value))setLength(value)
  }
  else if(b.dataset.vote!==undefined){
    const value=b.dataset.vote==='none'?null:Number(b.dataset.vote);
    if(selected()?.votes?.includes(value))setPitch(value)
  }
  else if(b.dataset.length)chooseValue(b.dataset.length);
  else if(b.dataset.do)command(b.dataset.do);
  else if(b.dataset.mode){
    mode=b.dataset.mode;
    if(doc.printLayout?.mode&&doc.printLayout.mode!==mode){doc.printLayout.mode=mode;save()}
    draw();focusBar(bar)
  }
  else if(b.dataset.pos!=null)select(bar,+b.dataset.pos,false)
});
document.addEventListener('keydown',e=>{
  if(modal.open||closing||e.defaultPrevented||e.metaKey||e.ctrlKey||editor.active)return;
  if(dashboard.active){
    if(e.key==='Escape'){
      if(e.target.matches('input[type=search]')&&e.target.value)return;
      if(dashboard.view==='library'&&(!doc||closedAtLaunch))dashboard.show('home');
      else if(doc&&!closedAtLaunch)returnToEditor()
    }
    return
  }
  if(!doc)return;
  if(e.key===' '&&!e.altKey&&e.target.matches('#notationTempo,#loopStart,#loopEnd')){
    e.preventDefault();
    if(e.repeat)return;
    const wasPlaying=notation.active;
    e.target.blur();
    if(e.shiftKey){if(!layoutEditor.active)command('playNotation')}
    else if(wasPlaying)notation.stop();
    else if(e.target.id==='notationTempo')command('playNotation');
    else command('play');
    return
  }
  if(layoutEditor.active){
    if(e.target.matches('input,select,textarea')||e.altKey)return;
    if(e.target.id==='wave'&&['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();scrub(stamp+(e.key==='ArrowRight'?5:-5));return
    }
    if(e.shiftKey&&e.key===' '){e.preventDefault();return}
    const cmd={' ':'play',l:'loop',L:'loop','?':'help'}[e.key];
    if(cmd){e.preventDefault();if(!e.repeat)command(cmd)}
    return
  }
  if(e.target.matches('input,select,textarea')){
    if(e.key==='Enter'||e.key==='Escape')e.target.blur();return
  }
  if(!e.altKey&&(e.key===' '||e.key.toLowerCase()==='m'||(notation.active&&e.key==='Escape'))){
    e.preventDefault();
    if(e.repeat)return;
    if(e.key.toLowerCase()==='m')command('metronome');
    else if(e.key===' '&&e.shiftKey)command('playNotation');
    else if(notation.active)notation.stop();
    else if(e.target.id==='metronome')command('metronome');
    else if(e.target.id==='playNotation')command('playNotation');
    else command('play');
    return
  }
  const n=selected();
  if(mode!=='chords'&&n&&['ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault();
    const dir=e.key==='ArrowUp'?1:-1;
    const midi=e.shiftKey?clamp(n.midi+12*dir,16,64):steppedPitch(n.midi,staffPitch.step(n.midi,doc.key),dir,e.altKey);
    setPitch(midi);
    if(!playing&&!testing&&!e.repeat)auditionPitch(midi);
    return
  }
  if(e.altKey){
    if(mode!=='chords'&&n&&['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();
      const b=current(),delta=(e.key==='ArrowLeft'?-1:1)*(fine?1:2);
      applyStaffEdit(barEdit.move(b,b.notes.indexOf(n),tick+delta),n)
    }
    return
  }
  const action={ArrowLeft:'prev',ArrowRight:'next',Backspace:'rest',Delete:'rest',l:'loop',L:'loop','?':'help'}[e.key];
  if(action){
    e.preventDefault();
    if(mode==='chords'&&action==='rest')return;
    if(e.target.id==='wave'&&['prev','next'].includes(action))scrub(stamp+(action==='next'?5:-5));
    else command(action)
  }
});
function receive(event,v){
  switch(event){
    case 'chart':start(v);break;
    case 'notation':notation.receive(v);break;
    case 'pngSaved':layoutEditor.pngSaved(v);break;
    case 'engines':studio.catalogue(v);break;
    case 'candidate':studio.candidate(v);break;
    case 'advice':studio.advice(v);break;
    case 'time':{
      if(drag||!doc)return;
      const paused=playing&&!v.playing;
      playing=v.playing;stamp=v.time;
      if(paused&&!modal.open&&!busy&&!closing)journal.position(whichBar(stamp));
      transport();break
    }
    case 'source':solo=v;$('#source').classList.toggle('active',solo);studio.source(v);
      if(v&&reviewLoop===bar&&practice.enabled)send('play',{time:current().start});
      reviewLoop=null;break;
    case 'loopFailed':practice.off();break;
    case 'linked':
      notation.stop();duration=v.duration;stamp=0;playing=solo=false;
      $('#total').textContent=time(duration);$('#source').classList.remove('active');
      doc.audioPath=v.path;doc.peaks=v.peaks||[];practice.reset();save();transport();studio.soloOptions();notify('Recording linked');break;
    case 'saved':
      $('#status').textContent=nativeApp?'Saved on this Mac':v;
      if(dashboard.active)send('library');
      break;
    case 'toast':notify(v);break;
    case 'library':if(dashboard.active)dashboard.update(v);break;
    case 'songClosed':songClosed();break;
    case 'chartDeleted':chartDeleted(v);break;
    case 'droppedAudio':
      if(busy||closing||deleting||modal.open&&$('#deleteChart')){send('discardDrop');break}
      if(modal.open&&$('#engines')?.attachDrop)$('#engines').attachDrop(v);
      else studio.options('import',v);
      break;
    case 'busy':case 'reviewBusy':
      busy=true;pop(`<h2 id="stage">${event==='reviewBusy'?'Requesting advice':'Reading the recording'}</h2><p>${esc(v)}</p>
      <progress value="1" max="100"></progress><p id="workerStatus">${event==='reviewBusy'?'Reviewing the selected excerpt with OpenAI':'Processing locally on this Mac'}</p>
      <footer><button data-do="cancel" class="outline">Cancel</button></footer>`);break;
    case 'klangioStage':
      if(busy&&$('#workerStatus')){
        $('#workerStatus').textContent='Klangio Bass · Stopping here won’t cancel an online job or a charge.';
        $('button[data-do="cancel"]').textContent='Stop waiting'
      }
      break;
    case 'mireloStage':
      if(busy&&$('#workerStatus')){
        $('#workerStatus').textContent=v==='upload'?'Connecting to Mirelo · No credits spent yet':
          'Mirelo Audio-to-MIDI 2.0 · Stopping here won’t cancel the online job or its credit charge.';
        if(v==='submitted')$('button[data-do="cancel"]').textContent='Stop waiting'
      }
      break;
    case 'progress':
      if(busy){$('#stage').textContent=v.label;$('progress').value=v.progress*100}
      break;
    case 'cancelled':studio.cancel();busy=false;modal.close();break;
    case 'error':
      if(deleting){deleting=null;send('library')}
      printAfterLoad=null;
      if(closing){document.body.inert=false;closing=false}
      if(!doc){document.body.classList.remove('booting');if(!dashboard.active)showDashboard('home')}
      reviewLoop=null;studio.cancel();busy=false;pop(`<h2>Couldn’t complete that step</h2><p>${esc(v)}</p><footer><button data-do="close" class="primary">Close</button></footer>`);
      break;
    case 'command':
      if(!modal.open||(['undo','redo'].includes(v)&&document.activeElement.matches('input,textarea')))command(v);break;
  }
}
window.receive=receive;
document.addEventListener('dragover',e=>{
  if(e.dataTransfer?.types.includes('Files')){
    e.preventDefault();document.body.classList.add('file-hover')
  }
});
for(const event of ['drop','dragend','dragleave'])document.addEventListener(event,e=>{
  if(event!=='dragleave'||!e.relatedTarget)document.body.classList.remove('file-hover')
});
window.verifyApp=()=>{
  const assert=(cond,msg)=>{if(!cond)throw Error(msg)};
  const original=JSON.stringify(doc),origin=bar;
  assert(paper.querySelectorAll('[data-bar]').length===doc.bars.length,'Bar count');
  const i=doc.bars.findIndex(b=>b.notes.length);
  if(i>=0){
    const t=doc.bars[i].notes[0].at;
    select(i,t,false);
    const m=selected().midi;
    command('raise');assert(selected().midi===m+1,'Pitch');
    command('undo');assert(selected().midi===m,'Undo');
    command('redo');assert(selected().midi===m+1,'Redo');
    command('rest');assert(!selected(),'Delete');command('undo');command('undo');
  }
  select(0,0,false);command('insert');assert(bar===1,'Insert');command('undo');
  const field=$('[data-beat="0"]');field.value='C♯m7';commitField(field);
  assert(current().chords[0].name==='C♯m7','Chord');command('undo');
  assert(JSON.stringify(doc)===original,'Restored original');
  mode='chords';draw();assert(!paper.querySelector('.note'),'Chords only');
  mode='bass';draw();assert(!paper.querySelector('.chord'),'Bass only');
  mode='both';draw();select(origin,0,false,true);
  if(testing){
    const originalPrint=JSON.stringify(doc.printLayout);
    command('layout');
    assert(layoutEditor.active&&$('#layoutPages .sheet'),'Print preview');
    const before=$$('#layoutPages [data-bar]').length;
    $('#layoutEditor [data-action=repeatStart]').click();
    assert(JSON.stringify(doc.printLayout)!==originalPrint,'Print mark');
    command('undo');
    assert(JSON.stringify(doc.printLayout)===originalPrint,'Undo mark');
    if(before<printScore.limit){
      $('#layoutEditor [data-action=copy]').click();
      $('#layoutEditor [data-action=insertCopies]').click();
      assert($$('#layoutPages [data-bar]').length===before+1,'Paste print bar');
      command('undo')
    }
    // Print opens at the loop start when a practice range is active.
    const selectedBar='#layoutPages [data-bar="'+layoutEditor.selection().first+'"]';
    const slot=$('#layoutOptions [data-print-tick="0"]');
    if(slot){
      const name=slot.value==='Dm7'?'G7':'Dm7';
      slot.value=name;slot.dispatchEvent(new Event('input',{bubbles:true}));
      assert($(selectedBar+' [data-at="0"] .chord')?.textContent===name,'Printed chord');
      command('undo')
    }
    const barCount=$$('#layoutPages [data-bar]').length;
    const clear=$('#layoutOptions [data-action=clearNotes]');
    if(clear&&!clear.disabled){
      clear.click();
      assert(!$(selectedBar+' .note')&&$$('#layoutPages [data-bar]').length===barCount,'Clear printed notes');
      command('undo')
    }
    assert(JSON.stringify(doc)===original,'Restored arrangement');
    layoutEditor.close()
  }
  if(window.testMode){mode=window.testMode;draw()}
  return 'pitch, rests, history, chord editing, bar insertion, view modes and print layout passed';
};
host??=createBrowserBridge(receive);
send('ready');
