'use strict';

// The start window and the chart browser share one list. The host owns the
// saved charts and preferences. Only a short score excerpt is rendered here.
function createDashboard({open,close,choose,importSong,pref,favourite,askDelete}){
  const root=document.getElementById('dashboard');
  const find=s=>root.querySelector(s);
  const mark=document.querySelector('header img')?.outerHTML||'';
  const paths={
    search:'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-2 6 6 6',
    open:'M3 19V5h7l2 3h8v3M3 19l4-8h15l-4 8H3Z',
    arrow:'M4 12h16m-7-7 7 7-7 7',
    recent:'M3 10a9 9 0 1 1 1 7M3 4v6h6m3-4v6l4 2',
    file:'M5 2h10l4 4v16H5z M14 2v5h5 M10 15a1.6 1.6 0 1 0 1 1.5V11l4-1',
    library:'M4 4h3v16H4zm6 0h3v16h-3zm6 2 3-1 3 14-3 1Z',
    star:'m12 2.4 3 6.25 6.8 1-4.9 4.8 1.15 6.7L12 18l-6.05 3.15 1.15-6.7-4.9-4.8 6.8-1z',
    note:'M9 17V6l11-3v12M9 10l11-3 M9 17a3.5 2.5 0 1 1-7 1 3.5 2.5 0 1 1 7-1m11-2a3.5 2.5 0 1 1-7 1 3.5 2.5 0 1 1 7-1',
    check:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6'
  };
  const glyph=k=>paths[k]?`<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`:icon(k);
  const action=(key,body,cls='',attrs='')=>`<button type="button" class="${cls}" data-action="${key}" ${attrs}>${body}</button>`;
  const statuses=['Learning','Practising','Ready to play'];
  const filters=['All charts','Recent','Favourites',...statuses];
  const text=(s,n=120)=>typeof s==='string'?s.trim().slice(0,n):'';
  const bounded=(n,min,max,otherwise=min)=>Number.isInteger(n)?clamp(n,min,max):otherwise;
  const join=items=>items.filter(Boolean).join(' <span>·</span> ');
  const status=row=>`<span class="tag"><i class="s${row.status}"></i>${statuses[row.status]}</span>`;
  const name=row=>`<span class="song-name"><strong>${esc(row.title)}</strong><small>${esc(row.artist||[row.key,row.bpm&&row.bpm+' BPM'].filter(Boolean).join(' · ')||'Bass chart')}</small></span>`;
  const search=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const when=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'});
  let rows=[],view='',currentId=null,lastClosed=null,selected=null,showStart=true,ready=false;
  let filter=0,query='',sort='recent',visible=[];
  function dateLabel(time){
    if(!time)return '';
    const d=new Date(time),today=new Date();
    if(isNaN(d.getTime()))return '';
    if(d.toDateString()===today.toDateString())return 'Today';
    const yesterday=new Date(today);
    yesterday.setDate(today.getDate()-1);
    if(d.toDateString()===yesterday.toDateString())return 'Yesterday';
    return d.getFullYear()===today.getFullYear()?when.format(d):d.toLocaleDateString()
  }
  function entry(r){
    const count=bounded(r.count,1,5000),bar=bounded(r.bar,0,count-1);
    const first=r.enabled?bounded(r.first,0,count-1,bar):bar;
    const time=Number.isFinite(r.time)?r.time*(r.time<1e11?1000:1):0;
    const title=text(r.title)||'Untitled',artist=text(r.artist,100);
    return {
      id:r.id,title,artist,time,date:dateLabel(time),query:search(title+' '+artist),
      status:Math.max(0,statuses.indexOf(r.status)),favourite:r.favourite===true,
      key:text(r.key,8),bpm:Number.isFinite(r.bpm)?Math.round(r.bpm*10)/10:null,
      count,first,last:r.enabled?bounded(r.last,first,count-1):first,loop:!!r.enabled,engines:r.engines,
      section:text(r.section,80),speed:Number.isFinite(r.speed)&&r.speed>0&&r.speed<=2?r.speed:1,
      offset:bounded(r.previewStart,0,count-1),preview:Array.isArray(r.preview)?r.preview.slice(0,28):[]
    }
  }
  function describe(row){
    const range=row.first===row.last?'Bar '+(row.first+1):'Bars '+(row.first+1)+'–'+(row.last+1);
    return join([esc(row.section),range,row.speed+'×'])
  }
  function preview(row,full=false){
    try{
      // Validate the excerpt independently of the open document. A missing
      // or damaged preview must not prevent a different chart from opening.
      const from=full?0:clamp(row.first-row.offset,0,Math.max(0,row.preview.length-4));
      const bars=row.preview.slice(from,full?28:from+4).map((b,i)=>({
        beats:b.beats,start:i,end:i+1,section:full?text(b.section):'',
        notes:b.notes.slice(0,32).map(n=>({at:n.at,len:n.len,midi:n.midi})),
        chords:(b.chords||[]).slice(0,32).map(c=>({at:c.at,name:text(c.name,40)}))
      }));
      if(!bars.length)return '';
      const sample=cleanup({bars,key:row.key,bpm:row.bpm||120,title:row.title,artist:row.artist});
      if(!full)return drawSystem(sample.bars,{key:sample.key,mode:'both',start:row.offset+from,width:978});
      const layout=printScore.blank(sample);
      // The excerpt can start mid-song, so avoid misleading page bar numbers.
      layout.numbers=!row.offset;
      return printScore.render(sample,layout,'both').sheets[0]
    }catch{return ''}
  }
  function example(){
    try{
      const data=browserExample(),index=Math.max(0,data.bars.findIndex(b=>b.notes?.length>=4));
      return entry({...data,count:data.bars.length,bar:index,previewStart:index,preview:data.bars.slice(index,index+4)})
    }catch{return null}
  }
  function resumeCard(row,demo=false){
    const score=row?preview(row):'';
    const reopened=!demo&&lastClosed===row.id;
    const title=demo?'Explore Bassline':reopened?'Last opened':'Continue';
    const label=demo?'Try example':reopened?'Reopen':'Resume';
    return `<div class="dash-row cap"><h2>${title}</h2>${reopened?'<span class="saved">'+glyph('check')+'Saved in My charts</span>':''}</div>
      <div class="resume">
        <h3 title="${esc(row?.title)}">${esc(row?.title||'Bassline')}</h3>
        <div class="by">${row?join([esc(row.artist),esc(row.key),row.bpm&&row.bpm+' BPM']):''}</div>
        <div class="excerpt" aria-hidden="true">${score||glyph('wave')}</div>
        <div class="dash-row">${glyph(row?.loop?'loop':'note')}<span class="desc">${demo?'Built-in example':describe(row)}</span><div class="grow"></div>
        ${action(demo?'example':'resume',label+glyph('arrow'),'primary')}</div>
      </div>`
  }
  const featured=()=>rows.find(r=>r.id===(currentId??lastClosed))||rows[0];
  function recents(){
    const area=find('.recent');
    if(!ready){area.innerHTML='<p role="status">Loading charts…</p>';return}
    const row=featured(),others=rows.filter(r=>r!==row).slice(0,4);
    area.innerHTML=(row?resumeCard(row):resumeCard(example(),true))+
      `<div class="dash-row recent-title"><h2>Recent charts</h2><div class="grow"></div>${rows.length?action('library','View all '+glyph('next'),'plain'):''}</div>
      ${others.length?others.map(r=>action('load',`<span class="docicon">${glyph('file')}</span>${name(r)}
      <span class="grow"></span><span class="date">${esc(r.date)}</span>${glyph('next')}`,'recent-song',`data-index="${r.index}"`)).join(''):
        `<div class="empty-note">${glyph('library')}<p>${row?'More charts will appear here as you add songs.':'Choose New song or drop a recording here. Your charts and practice progress will be saved on this device.'}</p></div>`}`
  }
  function home(){
    root.innerHTML=`<div class="start-bg"><div class="start-window">
      <div class="start-actions">
        <div class="brand-big">${mark}<h1>Bassline</h1></div>
        ${action('new',glyph('add')+'New song','primary')}
        ${action('open',glyph('open')+'Open chart…','outline')}
        ${action('library',glyph('library')+'My charts','outline')}
        <div class="grow"></div>
        ${action('new',glyph('wave')+'<span>Drop audio here</span><small>MP3, WAV, M4A, AIFF</small>','drop')}
        <label class="launch"><input type="checkbox" ${showStart?'checked':''}>Show at startup</label>
      </div><div class="recent"></div></div></div>`;
    recents()
  }
  function matches(r,i){
    if(i===1)return r.index<5;
    if(i===2)return r.favourite;
    return i===0||r.status===i-3
  }
  function sidebar(){
    find('.sidebar').innerHTML='<h1>My charts</h1>'+filters.map((name,i)=>{
      const symbol=i<3?glyph(['library','recent','star'][i]):`<i class="s${i-3}"></i>`;
      return (i===3?'<h4>Practice status</h4>':'')+action('filter',
        symbol+name+`<span class="grow"></span><small>${rows.filter(r=>matches(r,i)).length}</small>`,
        '',`data-filter="${i}" aria-pressed="${i===filter}"`)
    }).join('')+'<div class="grow"></div>'+action('example',glyph('note')+'Try example','plain')
  }
  function detail(){
    const area=find('.detail'),row=rows[selected];
    area.scrollTop=0;
    if(!row){area.replaceChildren();return}
    const sheet=preview(row,true),models=studio.summary(row.engines);
    const edited=row.time&&row.date?new Date(row.time).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'';
    area.innerHTML=`${sheet?`<div class="thumb" aria-hidden="true">${sheet}</div>`:''}
      <h2>${esc(row.title)}</h2><div class="by">${esc(row.artist)}</div>
      <div class="detailData">${status(row)}<div>${glyph('note')}${join([row.count+(row.count===1?' bar':' bars'),esc(row.key),row.bpm&&row.bpm+' BPM'])}</div>
      <div>${glyph(row.loop?'loop':'recent')}<span class="resume-info">${describe(row)}</span></div></div>
      ${action('load','Open chart '+glyph('arrow'),'primary')}
      ${action('print',glyph('layout')+'Open in Print layout','outline')}
      ${action('delete',glyph('trash')+'Delete chart…','delete-chart')}
      <div class="provenance">${models?'<p>'+esc(models)+'</p>':''}${edited?'<p>Edited '+esc(edited)+'</p>':''}</div>`
  }
  function results(){
    const list=find('.rows'),q=search(query.trim());
    visible=rows.filter(r=>matches(r,filter)&&r.query.includes(q));
    if(sort==='title')visible.sort((a,b)=>a.title.localeCompare(b.title));
    if(!visible.includes(rows[selected]))selected=visible[0]?.index??null;
    list.innerHTML=visible.map(r=>{
      const active=r.index===selected;
      const title=r.favourite?'Remove from favourites':'Add to favourites';
      return `<div class="songgrid librow" data-index="${r.index}" data-selected="${active}">
        ${action('star',glyph('star'),'star',`title="${title}" aria-label="${title} · ${esc(r.title)}" aria-pressed="${r.favourite}"`)}
        ${action('select',name(r),'nameBtn',`aria-pressed="${active}" title="${esc(r.title)}"`)}
        <span>${esc(r.key||'–')}</span><span>${r.bpm||'–'}</span>${status(r)}<span class="date">${esc(r.date)}</span></div>`
    }).join('') || `<div class="empty" role="status">${glyph(rows.length?'search':'library')}
      <h3>${!ready?'Loading charts…':rows.length?'No matching charts':'Your first chart starts here'}</h3>
      ${!ready?'':rows.length?action('clear','Show all charts','outline'):action('new',glyph('add')+'New song','primary')}</div>`;
    detail()
  }
  function removed(id){
    if(lastClosed===id)lastClosed=null;
    if(currentId===id){
      currentId=null;
      const back=find('.libtop [data-action=back]');
      if(back){
        back.dataset.action='home';
        back.innerHTML=glyph('prev')+'Start window'
      }
    }
    const position=visible.findIndex(r=>r.id===id);
    if(rows[selected]?.id===id)selected=(visible[position+1]||visible[position-1])?.index??null;
    rows=rows.filter(r=>r.id!==id);
    const next=rows.find(r=>r.index===selected);
    rows.forEach((r,i)=>r.index=i);
    selected=next?.index??null;
    if(view==='library'){
      sidebar();results();
      find('input[type=search]').focus({preventScroll:true});
      find('.librow[data-selected=true]')?.scrollIntoView({block:'nearest'})
    }else if(view==='home')recents()
  }
  function library(){
    root.innerHTML=`<div class="lib">
      <div class="libtop dash-row">${action('home',mark+'Bassline','wordmark','title="Start window"')}
        <b class="divider"></b>${action(currentId!=null?'back':'home',glyph('prev')+(currentId!=null?'Back to song':'Start window'))}
        <div class="grow"></div>${action('open',glyph('open')+'Open chart…','outline') }${action('new',glyph('add')+'New song','primary')}</div>
      <div class="libbody"><div class="sidebar"></div>
        <div class="liblist">
          <div class="searchrow dash-row"><label>${glyph('search')}<input type="search" aria-label="Search charts" placeholder="Search title or artist"></label>
          <select aria-label="Sort charts"><option value="recent">Last edited</option><option value="title">Song title</option></select></div>
          <div class="labels songgrid"><span></span><span>Song &amp; artist</span><span>Key</span><span>BPM</span><span>Practice status</span><span>Last edited</span></div>
          <div class="rows"></div>
        </div><div class="detail"></div>
      </div></div>`;
    find('select').value=sort;
    sidebar();results()
  }
  function select(index,keyboard=false){
    if(!rows[index])return;
    const previous=find('.librow[data-selected=true]');
    if(previous){
      previous.dataset.selected='false';
      previous.querySelector('.nameBtn').setAttribute('aria-pressed','false')
    }
    const row=find(`.librow[data-index="${index}"]`);
    row.dataset.selected='true';
    const button=row.querySelector('.nameBtn');
    button.setAttribute('aria-pressed','true');
    if(keyboard)button.focus({preventScroll:true});
    row.scrollIntoView({block:'nearest'});
    selected=index;
    detail()
  }
  function filterBy(index){
    filter=index;query='';
    find('input[type=search]').value='';
    sidebar();results();find('.rows').scrollTop=0
  }
  function toggle(r){
    if(!r)return;
    const top=find('.rows').scrollTop;
    const restore=document.activeElement?.classList.contains('star');
    r.favourite=!r.favourite;
    sidebar();results();
    find('.rows').scrollTop=top;
    if(restore)(find(`.librow[data-index="${r.index}"] .star`)||find('.star')||find('input[type=search]')).focus({preventScroll:true});
    favourite(r.id,r.favourite)
  }
  root.addEventListener('click',event=>{
    const button=event.target.closest('button');
    const item=event.target.closest('[data-index]');
    const index=item?Number(item.dataset.index):selected;
    const row=rows[index];
    if(!button&&item){select(index);return}
    if(!button&&event.target.closest('.resume')){open(featured()?.id??null,false);return}
    switch(button?.dataset.action){
      case 'back':close();break;
      case 'home':show('home');break;
      case 'library':show('library');break;
      case 'new':importSong();break;
      case 'open':choose();break;
      case 'example':open(null,false);break;
      case 'resume':if(featured())open(featured().id,false);break;
      case 'load':case 'print':if(row)open(row.id,button.dataset.action==='print');break;
      case 'select':select(index);break;
      case 'star':toggle(row);break;
      case 'delete':if(row)askDelete(row);break;
      case 'filter':
        filterBy(+button.dataset.filter);find('.sidebar [aria-pressed=true]').focus({preventScroll:true});break;
      case 'clear':filterBy(0);find('input[type=search]').focus();break;
    }
  });
  root.addEventListener('dblclick',e=>{
    const item=e.target.closest('.librow');
    if(item&&!e.target.closest('.star'))open(rows[+item.dataset.index].id,false)
  });
  root.addEventListener('input',e=>{
    if(e.target.type==='search'){query=e.target.value;results();find('.rows').scrollTop=0}
  });
  root.addEventListener('change',e=>{
    if(e.target.type==='checkbox'){showStart=e.target.checked;pref(showStart)}
    if(e.target.tagName==='SELECT'){sort=e.target.value;results();find('.rows').scrollTop=0}
  });
  root.addEventListener('keydown',e=>{
    if(e.metaKey||e.altKey||e.ctrlKey||e.isComposing)return;
    if(!view||e.target.matches('select,input[type=checkbox]'))return;
    const keyboard=e.target===root||e.target.matches('.nameBtn,input[type=search]');
    if(e.key==='Enter'&&keyboard){
      e.preventDefault();
      if(e.repeat)return;
      if(view==='home'&&ready)open(featured()?.id??null,false);
      else if(view==='library'&&rows[selected])open(rows[selected].id,false)
    }
    if(view==='library'&&keyboard&&visible.length&&['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();
      const position=visible.indexOf(rows[selected]);
      const next=clamp(position+(e.key==='ArrowDown'?1:-1),0,visible.length-1);
      select(visible[next].index,true)
    }
  });
  function show(next){
    view=next==='library'?'library':'home';
    root.hidden=false;
    document.body.classList.add('on-dashboard');
    if(view==='library'){
      filter=0;query='';selected=featured()?.index??null;library();
      find('input[type=search]').focus({preventScroll:true})
    }else{
      home();root.tabIndex=-1;root.focus({preventScroll:true})
    }
  }
  function hide(){
    view='';root.hidden=true;
    document.body.classList.remove('on-dashboard');
    root.replaceChildren();
    rows=[];visible=[];ready=false
  }
  function update(data){
    const previous=rows[selected]?.id;
    rows=(Array.isArray(data)?data:[]).filter(r=>r?.id!=null).map(entry).sort((a,b)=>b.time-a.time);
    rows.forEach((row,i)=>row.index=i);
    ready=true;
    selected=rows.find(r=>r.id===previous)?.index??featured()?.index??null;
    if(view==='library'){sidebar();results()}
    else if(view==='home')recents()
  }
  return {
    show,hide,update,removed,
    current(id,enabled){currentId=id??null;lastClosed=null;if(typeof enabled==='boolean')showStart=enabled},
    closed(){lastClosed=currentId;currentId=null},
    get view(){return view},get active(){return !!view}
  }
}
