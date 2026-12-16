'use strict';

// The same score editor also runs in a regular browser. A file URL never
// contacts a server. The optional Mac launcher enables the full local engine.
function createBrowserBridge(emit){
  const token=location.hostname==='127.0.0.1'&&location.protocol==='http:'&&
    document.querySelector('meta[name=bassline-session]')?.content;
  const player=createBrowserPlayback(emit);
  const uid=()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16)).join('-');
  let db,id,recording,recordingId,task,pendingAudio,revision=0;
  let droppedAudio,showStart=true,closing=false,persisted=false;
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
  const committed=tx=>new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error||Error('Couldn’t save changes in this browser.'))
  });
  async function preferences(values,owner){
    if(!db)return;
    const tx=db.transaction(owner?['charts','state']:['state'],'readwrite');
    const state=tx.objectStore('state');
    if(owner){
      // Another tab may have deleted the chart while this one was open.
      const item=tx.objectStore('charts').getKey(owner);
      item.onsuccess=()=>{if(item.result===undefined)tx.abort()}
    }
    for(const [key,value] of Object.entries(values)){
      if(value===undefined)state.delete(key);
      else state.put(value,key)
    }
    // A guarded transaction waits for the lookup before committing.
    if(!owner)tx.commit?.();
    await committed(tx)
  }
  // A second transcription can reuse the same audio. Check references inside
  // the write transaction, after removing or relinking the chart. The cursor
  // reads one chart at a time and never loads the recording itself.
  function releaseRecording(tx,key,onRemoved){
    if(typeof key!=='string'||!key)return;
    const rows=tx.objectStore('charts').openCursor();
    rows.onsuccess=()=>{
      const cursor=rows.result;
      if(cursor){
        if(cursor.value?.recordingId!==key)cursor.continue();
        return
      }
      const audio=tx.objectStore('audio'),found=audio.getKey(key);
      found.onsuccess=()=>{
        if(found.result===key){audio.delete(key);onRemoved?.()}
      }
    }
  }
  async function saveChart(chart,close=false){
    if(!id||closing&&!close)return;
    if(!db){
      if(close)throw Error('Storage is unavailable. Use Save as to keep your changes.');
      emit('saved',status());return
    }
    const saving=id,version=++revision;
    try{
      const tx=db.transaction(['charts','audio','state'],'readwrite');
      const charts=tx.objectStore('charts'),state=tx.objectStore('state');
      if(persisted){
        // A tab with an old copy must never recreate a chart deleted elsewhere.
        const relink=!!pendingAudio,key=recordingId;
        const previous=relink?charts.get(id):charts.getKey(id);
        previous.onsuccess=()=>{
          if(previous.result===undefined){tx.abort();return}
          if(relink&&previous.result.recordingId!==key)releaseRecording(tx,previous.result.recordingId)
        }
      }
      charts.put({id,chart,recordingId,time:Date.now()/1000},id);
      state.put(id,'last');state.put(close,'songClosed');state.delete('openStart');
      if(pendingAudio)tx.objectStore('audio').put(pendingAudio,recordingId);
      if(!persisted)tx.commit?.();
      await committed(tx);
      if(saving===id)persisted=true;
      if(saving===id&&revision===version){pendingAudio=null;if(!close)emit('saved',status())}
    }catch{
      if(close)throw Error('Couldn’t save this chart. It is still open. Use Save as to keep a copy.');
      if(saving===id&&revision===version)emit('saved','Couldn’t save · Use Save as')
    }
  }
  async function closeSong(chart){
    if(!id||closing)return;
    if(task)throw Error('Wait for the current operation to finish before closing the song.');
    closing=true;
    try{
      if(chart===null)await preferences({songClosed:true});
      else if(chart?.bars?.length)await saveChart(chart,true);
      else throw Error('Couldn’t save this chart. Use Save as to keep a copy.');
      // Only release the old recording and edit history after a durable save.
      await releaseSong();
      emit('songClosed')
    }finally{closing=false}
  }
  async function releaseSong(){
    id=recording=recordingId=pendingAudio=droppedAudio=null;
    persisted=false;stems.clear();await player.load(null)
  }
  async function deleteChart({id:key,title,time}){
    if(!db)throw Error('Chart storage is unavailable in this browser.');
    if(task||closing)throw Error('Wait for the current operation to finish before deleting a chart.');
    if(typeof key!=='string'||!key||typeof title!=='string')throw Error('Choose a saved chart to delete.');
    closing=true;
    let removedAudio=false,stale=false;
    try{
      const tx=db.transaction(['charts','audio','state'],'readwrite');
      const charts=tx.objectStore('charts'),state=tx.objectStore('state');
      const last=state.get('last'),request=charts.get(key);
      request.onsuccess=()=>{
        const item=request.result,row=item&&summary(item);
        const modified=row?.time<1e11?row.time*1000:row?.time;
        if(!row||row.id!==key||(row.title.trim()||'Untitled')!==title||
           (time>0&&(!Number.isFinite(modified)||Math.abs(modified-time)>.01))){
          stale=true;tx.abort();return
        }
        charts.delete(key);state.delete('favourite.'+key);
        if(last.result===key){
          state.delete('last');state.delete('songClosed');state.put(true,'openStart')
        }
        releaseRecording(tx,item.recordingId,()=>{removedAudio=true})
      };
      await committed(tx)
    }catch{
      throw Error(stale?'This chart changed or was already deleted. Reopen My charts to check it.':
        'Couldn’t delete the chart. Your library has not been changed.')
    }finally{closing=false}
    if(key===id)await releaseSong();
    emit('chartDeleted',{id:key,removedAudio})
  }
  function summary({id,time,chart}){
    const bars=chart?.bars;
    if(!Array.isArray(bars)||!bars.length||bars.length>5000)return;
    const state=chart.practice||{};
    const index=(n,d=0)=>Number.isInteger(n)?Math.min(bars.length-1,Math.max(0,n)):d;
    const bar=index(state.bar),first=index(state.first,bar),last=Math.max(first,index(state.last,first));
    const enabled=!!state.enabled,previewStart=enabled?first:bar;
    const text=(s,n)=>typeof s==='string'?s.slice(0,n):'';
    const preview=bars.slice(previewStart,previewStart+28).map(b=>{
      const beats=Number.isInteger(b?.beats)&&b.beats>=1&&b.beats<=8?b.beats:4;
      function events(key){
        const row=Array.isArray(b?.[key])?b[key].slice(0,128):[],slots=[];
        for(const e of row){
          if(!Number.isInteger(e?.at)||e.at<0||e.at>=beats*4||slots[e.at])continue;
          if(key==='notes'){
            if(Number.isInteger(e.midi)&&e.midi>=12&&e.midi<=84&&Number.isInteger(e.len)&&e.len>0)
              slots[e.at]={at:e.at,midi:e.midi,len:Math.min(e.len,beats*4-e.at)}
          }else if(text(e.name,32))slots[e.at]={at:e.at,name:text(e.name,32)}
        }
        return slots.filter(Boolean)
      }
      return {beats,notes:events('notes'),chords:events('chords'),section:text(b?.section,128)}
    });
    let section='';
    for(let i=previewStart;i>=0&&!section;i--)section=text(bars[i]?.section,128);
    const engines={};
    for(const k of ['separator','noteModel','beatModel','chordModel'])
      if(chart.engines?.[k])engines[k]=text(chart.engines[k],48);
    if(Array.isArray(chart.engines?.crossCheck))engines.crossCheck=chart.engines.crossCheck.slice(0,8).map(n=>text(n,48));
    return {id,time,title:text(chart.title,120)||'Untitled',artist:text(chart.artist,100),
      key:text(chart.key,8),bpm:chart.bpm,beats:chart.beats,count:bars.length,auto:!!chart.automatic,
      status:text(state.status,32),bar,first,last,enabled,speed:state.speed||1,engines,previewStart,preview,section}
  }
  async function library(){
    if(!db){emit('library',[]);return}
    // Avoid reading all full scores into memory simultaneously. Audio stays
    // in its own object store until a particular chart is opened.
    const tx=db.transaction(['state','charts']),list=[];
    const keys=tx.objectStore('state').getAllKeys();
    const rows=tx.objectStore('charts').openCursor();
    rows.onsuccess=()=>{
      const cursor=rows.result;
      if(!cursor)return;
      const item=summary(cursor.value);
      if(item)list.push(item);
      cursor.continue()
    };
    await committed(tx);
    const favs=new Set(keys.result);
    for(const entry of list)entry.favourite=favs.has('favourite.'+entry.id);
    emit('library',list)
  }
  function download(chart){
    chart={...chart};
    delete chart.audioPath;
    downloadFile(fileName(chart.title)+'.basschart',new Blob([JSON.stringify(chart)],{type:'application/json'}))
  }
  function downloadFile(name,blob){
    const link=document.createElement('a');
    link.download=name;
    link.href=URL.createObjectURL(blob);
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  async function loadChart(chart,file,options={}){
    // Validate before replacing the current recording or clearing edit history.
    if(!chart?.bars?.length||chart.bars.length>5000)throw Error('Choose a valid Bassline chart.');
    cleanup(chart);
    const decoded=file&&(options.decoded||await player.decode(file));
    const audioCopy=db&&file&&!options.recordingId?await snapshotFile(file):null;
    if(closing)return;
    const duration=await player.load(file,decoded);
    id=options.id||uid();persisted=!!options.id;stems.clear();droppedAudio=null;
    if(options.stem)stems.set(chart.engines?.separator||'umx',options.stem);
    recording=file;
    recordingId=file?(options.recordingId||uid()):null;
    pendingAudio=audioCopy;
    if(file&&!chart.peaks?.length)chart.peaks=player.peaks();
    // The start window takes initial keyboard focus as soon as the chart arrives.
    if(options.startup)document.body.inert=false;
    emit('chart',{chart,id,duration,example:!!options.example,save:!!options.save,
      startup:!!options.startup,showStart,closed:!!options.closed});
    if(!options.save&&!options.startup){
      const last=options.example?null:id;
      await preferences({last,songClosed:false,openStart:undefined},last)
    }
  }
  async function restore(key,startup={}){
    const item=await read('charts',key);
    if(!item)throw Error('This chart is no longer available.');
    const audio=item.recordingId?await read('audio',item.recordingId):null;
    const file=audio?.bytes instanceof ArrayBuffer?new File([audio.bytes],audio.name,{type:audio.type}):audio;
    await loadChart(item.chart,file,{id:key,recordingId:item.recordingId,...startup})
  }
  async function example(startup={}){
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
      await loadChart(chart,file,{example:true,...startup})
    }catch{
      await loadChart(chart,null,{example:true,...startup})
    }
  }
  async function ready(){
    engines();
    document.body.inert=true;
    $('#status').textContent='Opening chart…';
    const startup={startup:true};
    try{
      try{
        const open=indexedDB.open('app.bassline.editor',1);
        open.onupgradeneeded=()=>['charts','audio','state'].forEach(s=>open.result.createObjectStore(s));
        db=await result(open);
        const [key,pref,closed,openStart]=await Promise.all(['last','showStart','songClosed','openStart'].map(k=>read('state',k)));
        showStart=pref!==false;startup.closed=!!closed||!!openStart;
        if(key){await restore(key,startup);return}
      }catch{ /* Private browsing may disable storage or clear a recording. */ }
      await example(startup)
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
    const file=e.dataTransfer?.files[0];
    if(!file||busy||closing)return;
    if(/\.basschart$/i.test(file.name)){choose(file,'open').catch(fail);return}
    droppedAudio=file;
    emit('droppedAudio',file.name)
  });
  document.addEventListener('keydown',e=>{
    if(!(e.ctrlKey||e.metaKey)||modal.open)return;
    const key=e.key.toLowerCase();
    if(key==='z'&&e.target.matches('input,textarea'))return;
    if(!doc&&key!=='o')return;
    const cmd={s:'save',o:e.shiftKey?'open':'import',e:'pdf',z:e.shiftKey?'redo':'undo'}[key];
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
    if(m.cmd==='deleteChart')return deleteChart(m);
    if(closing&&m.cmd!=='library')return;
    if(m.id!=null&&m.id!==id&&['autosave','practice','closeSong'].includes(m.cmd)){
      if(m.cmd==='closeSong')throw Error('The open song changed. Check the current chart before closing.');
      return
    }
    switch(m.cmd){
      case 'ready':return ready();
      case 'engines':return engines();
      case 'example':return example();
      case 'open':case 'import':case 'link':return pick(m.cmd,m.options);
      case 'analyze':return analyze(recording,m.options);
      case 'cancel':task=null;emit('cancelled');break;
      case 'library':return library();
      case 'startupPreference':
        showStart=!!m.enabled;return preferences({showStart});
      case 'songResumed':if(id)return preferences({songClosed:false,openStart:undefined},persisted?id:null);break;
      case 'favourite':return preferences({['favourite.'+m.id]:m.value?true:undefined},m.id);
      case 'closeSong':return closeSong(m.chart);
      case 'discardDrop':droppedAudio=null;break;
      case 'transcribeDrop':{
        const file=droppedAudio;droppedAudio=null;
        if(file)return analyze(file,m.options);
        break
      }
      case 'load':return restore(m.id);
      case 'save':return download(m.chart);
      case 'savePNG':{
        const name=fileName(m.title)+'.png';
        try{downloadFile(name,m.png);emit('pngSaved',{name})}
        catch{emit('pngSaved',{error:'Couldn’t download the PNG. Check your browser’s download settings.'})}
        break
      }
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
