'use strict';

// The same score editor also runs in a regular browser. A file URL never
// contacts a server. The optional Mac launcher enables the full local engine.
function createBrowserBridge(emit){
  const token=location.hostname==='127.0.0.1'&&location.protocol==='http:'&&
    document.querySelector('meta[name=bassline-session]')?.content;
  const player=createBrowserPlayback(emit);
  const uid=()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16)).join('-');
  let db,id,recording,recordingId,task,pendingAudio,revision=0;
  const stems=new Map();
  const status=()=>db?'Saved in this browser':'This tab only · Use Save as';
  const fileName=s=>s.replace(/[\\/:*?"<>|]/g,'-').trim()||'Bassline';
  const fail=error=>emit('error',error.message||String(error));
  const result=r=>new Promise((resolve,reject)=>{
    r.onsuccess=()=>resolve(r.result);
    r.onerror=()=>reject(r.error)
  });
  const read=(table,key)=>result(db.transaction(table).objectStore(table).get(key));
  // WebKit can leave IndexedDB transactions pending for File values on
  // local pages. Store a byte snapshot, independent of the file picker.
  const snapshotFile=async file=>({name:file.name,type:file.type,bytes:await file.arrayBuffer()});
  function remember(key){
    if(db)db.transaction('state','readwrite').objectStore('state').put(key,'last')
  }
  async function saveChart(chart){
    if(!db){emit('saved',status());return}
    const saving=id,version=++revision;
    try{
      const tx=db.transaction(['charts','audio','state'],'readwrite');
      tx.objectStore('charts').put({id,chart,recordingId,time:Date.now()/1000},id);
      tx.objectStore('state').put(id,'last');
      if(pendingAudio)tx.objectStore('audio').put(pendingAudio,recordingId);
      await new Promise((ok,bad)=>{tx.oncomplete=ok;tx.onabort=()=>bad(tx.error)});
      if(saving===id&&revision===version){pendingAudio=null;emit('saved',status())}
    }catch{
      if(saving===id&&revision===version)emit('saved','Couldn’t save · Use Save as');
    }
  }
  function download(chart){
    chart={...chart};
    delete chart.audioPath;
    const link=document.createElement('a');
    link.download=fileName(chart.title)+'.basschart';
    link.href=URL.createObjectURL(new Blob([JSON.stringify(chart)],{type:'application/json'}));
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  async function loadChart(chart,file,options={}){
    // Validate before replacing the current recording or clearing edit history.
    if(!chart?.bars?.length||chart.bars.length>5000)throw Error('Choose a valid Bassline chart.');
    cleanup(chart);
    const decoded=file&&(options.decoded||await player.decode(file));
    const audioCopy=db&&file&&!options.recordingId?await snapshotFile(file):null;
    const duration=await player.load(file,decoded);
    id=options.id||uid();stems.clear();
    if(options.stem)stems.set(chart.engines?.separator||'umx',options.stem);
    recording=file;
    recordingId=file?(options.recordingId||uid()):null;
    pendingAudio=audioCopy;
    if(file&&!chart.peaks?.length)chart.peaks=player.peaks();
    emit('chart',{chart,duration,example:!!options.example,save:!!options.save});
    if(!options.save)remember(options.example?null:id)
  }
  async function restore(key){
    const item=await read('charts',key);
    if(!item)throw Error('This chart is no longer available.');
    const audio=item.recordingId?await read('audio',item.recordingId):null;
    const file=audio?.bytes instanceof ArrayBuffer?new File([audio.bytes],audio.name,{type:audio.type}):audio;
    await loadChart(item.chart,file,item)
  }
  async function example(){
    const chart=browserExample();
    let file;
    try{
      if(token){
        const res=await api('/api/example.wav');
        file=new File([await res.blob()],'Practice Groove.wav',{type:'audio/wav'})
      }else if(location.protocol==='file:'&&window.basslineExampleAudio){
        const binary=atob(window.basslineExampleAudio),data=new Uint8Array(binary.length);
        for(let i=0;i<binary.length;i++)data[i]=binary.charCodeAt(i);
        file=new File([data],'Practice Groove.wav',{type:'audio/wav'})
      }
      await loadChart(chart,file,{example:true})
    }catch{
      await loadChart(chart,null,{example:true})
    }
  }
  async function ready(){
    engines();
    document.body.inert=true;
    $('#status').textContent='Opening chart…';
    try{
      try{
        const open=indexedDB.open('app.bassline.editor',1);
        open.onupgradeneeded=()=>['charts','audio','state'].forEach(s=>open.result.createObjectStore(s));
        db=await result(open);
        const key=await read('state','last');
        if(key){await restore(key);return}
      }catch{ /* Private browsing may disable storage or clear a recording. */ }
      await example()
    }finally{document.body.inert=false}
  }
  async function engines(){
    if(token)try{emit('engines',await (await api('/api/engines')).json())}catch{}
  }

  async function api(url,options={}){
    const res=await fetch(url,{...options,mode:'same-origin',redirect:'error',
      headers:{'X-Bassline-Session':token,...options.headers}});
    if(!res.ok)throw Error((await res.json()).error||'Could not reach the local engine.');
    return res
  }
  // Release the temporary worker, including when a job was superseded.
  async function analyzeLocally(file,options,job){
    const response=await api('/api/analyze',{method:'POST',body:file,headers:{
      'X-Bassline-Name':encodeURIComponent(file.name),'X-Bassline-Options':JSON.stringify(options).replace(/[^\x00-\x7f]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
    }});
    const url='/api/jobs/'+(await response.json()).id;
    try{
      while(task===job){
        const info=await (await api(url)).json();
        if(info.error)throw Error(info.error);
        if(info.done){
          const audio=options.direct||options.review?null:await (await api(url+'/stem')).blob();
          return {chart:info.chart,stem:audio}
        }
        if(task===job)emit('progress',info);
        await new Promise(r=>setTimeout(r,220))
      }
    }finally{await api(url,{method:'DELETE'}).catch(()=>{})}
  }
  async function analyze(file,options={}){
    if(!file||task)return;
    const job=task={};
    const progress=(progress,label)=>{
      if(task!==job)throw Error('Cancelled');
      emit('progress',{progress,label})
    };
    if(!options.stemOnly)player.pause();
    // The settings form closes after its submit event.
    await Promise.resolve();
    emit(options.review?'reviewBusy':'busy',file.name);
    try{
      const decoded=file===recording?player.originalBuffer():await player.decode(file);
      if(task!==job)return;
      let output;
      const model=options.separator||'umx';
      // The exact track used by Solo bass is already isolated. Full charts
      // still need the original recording for timing and chord detection.
      if(token&&options.passage&&!options.direct&&stems.has(model)){
        output=await analyzeLocally(new File([stems.get(model)],'bass.wav'),{...options,direct:true},job);
        if(output)output.chart.engines.separator=model
      }else if(token)output=await analyzeLocally(file,options,job);
      else output={chart:await draftChart(decoded,options,progress)};
      if(task!==job)return;
      if(options.review){emit('advice',output.chart);return}
      if(options.passage){
        if(output.stem)stems.set(model,output.stem);
        emit('candidate',output.chart);return
      }
      if(options.stemOnly){
        stems.set(model,output.stem);
        await player.setSolo(output.stem);
        emit('source',true);emit('cancelled');return
      }
      const chart=output.chart;
      chart.title=file.name.replace(/\.[^.]+$/,'').replace(/^\s*\d{1,3}[ ._-]+/,'')||'Untitled';
      chart.artist||='';chart.audioPath=file.name;
      if(!token)chart.browserDraft=true;
      await loadChart(chart,file,{decoded,stem:output.stem,save:true,
        recordingId:file===recording&&!pendingAudio?recordingId:null});
      if(!token)emit('toast','Quick draft from the mix. Check notes and chords against the recording.')
    }catch(e){if(task===job)throw e}
    finally{if(task===job)task=null}
  }
  async function choose(file,action,options){
    if(!file||busy)return;
    if(action==='open'||/\.basschart$/i.test(file.name)){
      if(file.size>16*1024*1024)throw Error('Choose a chart smaller than 16 MiB.');
      const chart=JSON.parse(await file.text());
      delete chart.audioPath;
      await loadChart(chart,null,{save:true});emit('toast','Choose Link recording to play along.');
    }else if(action==='link'){
      const decoded=await player.decode(file);
      pendingAudio=db?await snapshotFile(file):null;
      const duration=await player.load(file,decoded);
      recording=file;recordingId=uid();stems.clear();
      player.rate(+$('#speed').value);
      emit('linked',{duration,path:file.name,peaks:player.peaks()})
    }else await analyze(file,options)
  }
  function pick(action,options){
    const input=document.createElement('input');
    input.hidden=true;
    input.type='file';input.accept=action==='open'?'.basschart,.json':'audio/*,.wav,.mp3,.flac,.m4a,.aif,.aiff';
    input.onchange=()=>{choose(input.files[0],action,options).catch(fail);input.remove()};
    input.oncancel=()=>input.remove();
    document.body.append(input);
    input.click()
  }
  document.addEventListener('dragover',e=>e.preventDefault());
  document.addEventListener('drop',e=>{
    e.preventDefault();
    choose(e.dataTransfer?.files[0],'import').catch(fail)
  });
  document.addEventListener('keydown',e=>{
    if(!(e.ctrlKey||e.metaKey)||modal.open||!doc)return;
    const key=e.key.toLowerCase();
    if(key==='z'&&e.target.matches('input,textarea'))return;
    const cmd={s:'save',o:'import',e:'pdf',z:e.shiftKey?'redo':'undo'}[key];
    if(cmd){e.preventDefault();command(cmd)}
  });
  if(!token){
    $('#source').innerHTML=icon('wave')+' Bass focus';
    $('#source').title='Emphasize the low end of the recording';
    btn('import').title='Create a quick transcription from the mix (⌘O)';
    btn('analyze').title='Make a new quick draft from the recording'
  }
  btn('pdf').title='Choose Save as PDF in the print dialog';
  installBrowserPrinting();
  async function handle(m){
    switch(m.cmd){
      case 'ready':return ready();
      case 'engines':return engines();
      case 'example':return example();
      case 'open':case 'import':case 'link':return pick(m.cmd,m.options);
      case 'analyze':return analyze(recording,m.options);
      case 'cancel':task=null;emit('cancelled');break;
      case 'library':{
        const list=db?await result(db.transaction('charts').objectStore('charts').getAll()):[];
        emit('library',list.map(({id,time,chart})=>({id,time,title:chart.title,status:chart.practice?.status,
          bar:chart.practice?.bar,engines:chart.engines})));break
      }
      case 'load':return restore(m.id);
      case 'save':return download(m.chart);
      case 'practice':case 'autosave':return saveChart(m.chart);
      case 'print':case 'pdf':player.pause();window.print();break;
      case 'play':player.play(m.time);break;
      case 'pause':player.pause();break;
      case 'seek':player.seek(m.time);break;
      case 'loop':player.loop(m.range);break;
      case 'rate':player.rate(m.value);break;
      case 'source':{
        const separator=m.separator||'umx',stem=stems.get(separator);
        if(m.bass&&token&&!stem)return analyze(recording,{stemOnly:true,separator});
        await player.setSolo(m.bass?(token?stem:'lowpass'):null);
        emit('source',m.bass);break
      }
      case 'log':console.error(m.text);break
    }
  }
  return {limited:!token,postMessage:m=>handle(m).catch(fail)}
}

// Reuse the native page layout, keeping the score's print styles isolated
// from the interactive editor and its loop strip.
function installBrowserPrinting(){
  const pages=document.createElement('div');pages.id='printPages';document.body.append(pages);
  const root=pages.attachShadow({mode:'closed'});
  addEventListener('beforeprint',()=>{
    if(!doc)return;
    const {html,title}=printLayout();
    document.title=title;
    root.innerHTML=html+`<style>
      :host{color:black;font-family:"Times New Roman"}
      section{width:210mm;height:296.9mm;break-inside:avoid}
      section+section{break-before:page}
    </style>`
  });
  addEventListener('afterprint',()=>{document.title='Bassline';root.replaceChildren()})
}
