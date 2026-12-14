'use strict';

// Compare proposed note starts in the editor's sixteenth-note coordinates.
// Earlier durations end at the next retained onset. Chords and meter never move.
function compareNotes(before,after){
  const at=new Set([...before,...after].map(n=>n.at));
  return [...at].sort((a,b)=>a-b).map(t=>({
    at:t,a:before.find(n=>n.at===t),b:after.find(n=>n.at===t)
  })).filter(d=>d.a?.midi!==d.b?.midi||d.a?.len!==d.b?.len)
}
function mergeNotes(original,diffs,beats){
  const notes=new Map(original.map(n=>[n.at,{...n}]));
  for(const d of diffs){
    if(d.b)notes.set(d.at,{...d.b});
    else notes.delete(d.at)
  }
  const result=[...notes.values()].sort((a,b)=>a.at-b.at);
  result.forEach((n,i)=>n.len=Math.min(n.len,(result[i+1]?.at??beats*4)-n.at));
  return result
}

function createStudio(){
  const local={
    separator:{umx:'Open-Unmix HQ',direct:'Already isolated'},
    noteModel:{bassline:'Bassline'},
    beatModel:{classic:'Bassline timing'},
    chordModel:{classic:'Bassline chords'}
  };
  const names={separator:'Bass isolation',noteModel:'Bass notes',beatModel:'Beat tracking',chordModel:'Chords'};
  const base={separator:'umx',noteModel:'bassline',beatModel:'classic',chordModel:'classic'};
  let pack={},pending,session;
  const has=(k,id)=>Object.hasOwn(local[k],id)||!!pack[k]?.[id]?.available;
  const label=(k,id)=>Object.hasOwn(local[k],id)?local[k][id]:
    k==='noteModel'&&id==='mirelo'?'Mirelo 2.0 · online':pack[k]?.[id]?.label;
  const summary=options=>options?[label('separator',options.separator),options.crossCheck?.length?
    (options.noteModel==='expert'?'Expert':'Cross-check')+' · '+options.crossCheck.length+' models':label('noteModel',options.noteModel)].filter(Boolean).join(' · '):'';
  const soloSelect=$('#soloEngine');
  function soloModel(){
    return has('separator',journal.solo)&&journal.solo!=='direct'?journal.solo:'umx'
  }
  function soloOptions(){
    soloSelect.hidden=!doc||host.limited||!playable()||!!doc.direct;
    if(soloSelect.hidden)return;
    const active=soloModel();
    soloSelect.innerHTML=['umx',...Object.keys(pack.separator||{})].map(k=>
      `<option value="${esc(k)}" ${active===k?'selected':''} ${has('separator',k)?'':'disabled'}>${esc(label('separator',k))}${has('separator',k)?'':' · unavailable'}</option>`).join('');
    btn('source').title='Solo bass with '+label('separator',active);
    soloSelect.title='Isolation model · '+label('separator',active)
  }
  soloSelect.onchange=()=>{
    journal.solo=soloSelect.value;soloOptions();soloSelect.blur();
    send('source',{bass:true,separator:soloModel()})
  };
  const span=(a,b)=>a===b?'Bar '+(a+1):'Bars '+(a+1)+'–'+(b+1);
  function range(){
    const {enabled,first,last}=practice.range;
    return enabled?[first,last]:[bar,bar]
  }
  function presets(){
    const best=(k,...ids)=>ids.find(id=>has(k,id))||base[k];
    const studio={...base,separator:best('separator','demucs','umx_refined'),
      noteModel:best('noteModel','filobass','basicpitch')};
    const maximum={
      separator:best('separator','ensemble','roformer','demucs','umx_refined'),
      noteModel:best('noteModel','consensus','muscriptor','filobass','basicpitch'),
      beatModel:best('beatModel','beatthis'),chordModel:best('chordModel','chordmini')
    };
    return {Quick:base,Studio:studio,Maximum:maximum,Expert:{noteModel:'expert'}}
  }
  function options(action,dropped){
    if(!host.limited)send('engines');
    stopPreview();
    if(playing)send('pause');
    const compare=action==='compare', importing=action==='import';
    const [first,last]=range(),intro=compare?'Compare bass notes':importing?'New song':'Transcribe again';
    const description=compare?'Keep your timing, chords and cues. Review the differences before changing the score.':
      importing?'Choose a recording to create a new bass and chord chart.':'Create a separate chart and keep this version in My charts.';
    const saved=importing?{}:{...doc.engines,...journal.models};
    if(!importing&&doc.direct)saved.separator='direct';
    else if(!importing&&solo&&!host.limited)saved.separator=soloModel();
    const groups=Object.keys(base).slice(0,compare?2:4);
    const number=(name,title,max,value,min=1)=>`<label>${title}<input type="number" name="${name}" min="${min}" max="${max}" value="${value}" required></label>`;
    const division=importing?8:doc.division||8;
    const grid=`<label>Note grid<select name="division">${opt(8,'Eighth notes',division)}${opt(16,'Sixteenths',division)}</select></label>`;
    const limit=doc?.bars.length??0;
    pop(`<form id="engines" class="${importing?'new-song':''}"><h2>${intro}</h2><p>${description}</p>
      ${importing?`<button type="button" class="song-drop" id="newAudio">${icon('wave')}<strong>Drop audio here or choose a file</strong>
        <small>MP3, WAV, M4A, AIFF, FLAC and more</small></button>`:''}
      ${compare?`<div class="row">${number('first','From bar',limit,first+1)}${number('last','To bar',limit,last+1)}${grid}</div>`:''}
      ${host.limited?`<p class="offline-info">Quick draft runs in this file. For more models, open the Mac app or <strong>Bassline Browser.command</strong>.</p>
        <label class="check"><input type="checkbox" name="direct" ${!importing&&doc.direct?'checked':''}>This is an isolated bass part</label>`:
        `<div class="seg" id="presets"></div><div id="models"></div><p id="presetHelp"></p>
        <div id="mirelo" class="row" hidden><span class="grow"></span>
          <button type="button" class="outline" id="mireloSetup"></button></div>
        <div id="klangio" class="row" hidden><span class="grow"></span>
          <button type="button" class="outline" id="klangioSetup"></button></div>`}
      ${compare?'':`<div class="row field"><label>Key<select name="key"><option value="">Auto</option>${keys.map(k=>opt(k,k,importing?'':doc.key)).join('')}</select></label>
        <label>Meter<select name="beats">${meterOptions(importing?4:doc.beats)}</select></label>${grid}</div>
        <details id="timing-options" ${importing?'':'open'}><summary>Timing and breaks</summary>
          <div class="row"><label>Tempo (BPM)<input name="bpm" type="number" step="any" min="10" max="500" placeholder="Auto" value="${importing?'':doc.bpm}"></label>
          <label>First beat (s)<input name="offset" type="number" step="any" min="0" max="${importing?86400:duration-.01}" placeholder="Auto" value="${importing?'':doc.offset}"></label></div>
          <label class="check"><input type="checkbox" name="detectBreaks" checked>Detect short breaks in 4/4</label>
        </details>`}
      ${host.limited?'':'<details id="packs"><summary>Model availability</summary><div></div><button type="button" class="outline" id="recheck">Refresh status</button></details>'}
      <footer>${compare&&!host.limited?'<button type="button" id="adviser">AI review…</button><span class="grow"></span>':''}
        <button type="button" data-do="close">Cancel</button><button class="primary">${compare?'Compare notes':importing?'Choose audio…':'Create chart'}</button>
      </footer></form>`);
    const form=$('#engines'),fields=form.elements;
    if(importing){
      const zone=$('#newAudio');
      form.attachDrop=name=>{
        form.dataset.drop='ready';
        zone.querySelector('strong').textContent=String(name);
        zone.querySelector('small').textContent='Drop another recording here to replace it';
        zone.disabled=true;
        form.querySelector('.primary').textContent='Create chart'
      };
      if(dropped)form.attachDrop(dropped);
      zone.onclick=()=>form.requestSubmit();
    }
    if(!host.limited){
      let chosen={...base,...saved},manual=false;
      if(compare&&!saved.noteModel)chosen.noteModel=presets().Studio.noteModel;
      function render(){
        const profiles=presets();
        if(importing&&!manual&&has('noteModel','tsumugi'))chosen={...profiles.Studio,noteModel:'tsumugi'};
        const matches=p=>p.noteModel==='expert'?chosen.noteModel==='expert':groups.every(k=>p[k]===chosen[k]);
        const profile=Object.keys(profiles).find(p=>matches(profiles[p]));
        $('#presets').innerHTML=Object.entries(profiles).map(([name,p])=>
          `<button type="button" data-profile="${name}" class="${name===profile?'active':''}" aria-pressed="${name===profile}">${name}</button>`).join('');
        $('#models').innerHTML=groups.map(k=>{
          const ids=[...Object.keys(local[k]),...Object.keys(pack[k]||{})];
          if(k==='separator')ids.push(ids.splice(ids.indexOf('direct'),1)[0]);
          const select=ids.map(id=>`<option value="${esc(id)}" ${id===chosen[k]?'selected':''} ${has(k,id)?'':'disabled'}>${esc(label(k,id))}${has(k,id)?'':' · unavailable'}</option>`).join('');
          return `<label>${names[k]}<select name="${k}">${select}</select></label>`
        }).join('');
        const missing=groups.some(k=>!has(k,chosen[k]));
        form.querySelector('.primary').disabled=missing;
        if(importing)$('#newAudio').disabled=missing||!!form.dataset.drop;
        const direct=chosen.separator==='direct';
        const input=direct?'Use a bass-only file. Separation is skipped.':
          'Bass notes use the isolated '+label('separator',chosen.separator)+' track.';
        const expert=chosen.noteModel==='expert';
        const detail=expert?' Expert checks pitches and attacks with '+(pack.noteModel?.expert?.models||[]).map(id=>label('noteModel',id)).join(', ')+'. Runs locally and takes longer.':
          chosen.noteModel==='consensus'?' Gold and red dots flag disagreements between note models.':
          compare?' Your bar lines stay in place.':direct?'':' Timing and chords use the full mix.';
        const cloud=pack.noteModel?.mirelo,online=chosen.noteModel==='mirelo';
        $('#presetHelp').textContent=missing?(expert&&!has('noteModel','expert')?
          'Run setup/Install Expert Models.command to install Tsumugi Bass v2 and CREPE Notes. Then refresh model availability.':
          'A saved model is unavailable. Choose an installed model or preset.'):input+detail;
        $('#mirelo').hidden=!cloud||(!online&&cloud.available);
        if(cloud){
          const target=direct?'original audio':'isolated bass';
          $('#mirelo span').textContent=cloud.available?
            `Mirelo receives ${compare?'only the selected bars of ':''}the ${target}. You approve the upload and credit estimate separately.`:
            'Use Mirelo Audio-to-MIDI 2.0 online with your own credits.';
          $('#mireloSetup').textContent=cloud.available?'Mirelo account…':'Connect Mirelo…'
        }
        const api=pack.noteModel?.klangio;
        const chosenAPI=chosen.noteModel==='klangio';
        $('#klangio').hidden=!api||(!chosenAPI&&api.available);
        if(api){
          $('#klangio span').textContent=api.available?
            'Klangio receives '+(compare?'the selected bars of ':'')+(direct?'the original audio':'the isolated bass')+
              '. Over 5 seconds to 15 minutes. A new upload can incur API charges.':
            'Use Klangio Bass online with a separate API plan.';
          $('#klangioSetup').textContent=api.available?'Klangio account…':'Connect Klangio…'
        }
        const unavailable=groups.flatMap(k=>Object.values(pack[k]||{})).filter(x=>!x.available);
        $('#packs div').innerHTML=unavailable.map(x=>`<p><strong>${esc(x.label)}</strong> · ${esc(x.reason)}</p>`).join('')||'<p>All listed models are available.</p>';
        $('#packs summary').textContent='Model availability'+(unavailable.length?' · '+unavailable.length+' unavailable':'')
      }
      form.refreshModels=render;
      $('#recheck').onclick=()=>send('engines');
      $('#klangioSetup').onclick=()=>send('klangioSetup');
      $('#mireloSetup').onclick=()=>send('mireloSetup');
      $('#presets').onclick=e=>{
        const profile=e.target.closest('button')?.dataset.profile;
        if(!profile)return;
        manual=true;
        chosen=profile==='Expert'?{...chosen,noteModel:'expert'}:{...presets()[profile]};
        if(compare)fields.last.setCustomValidity('');
        if(!importing&&doc.direct)chosen.separator='direct';
        if(profile!=='Expert'&&!compare&&chosen.beatModel!=='classic'){fields.bpm.value='';fields.offset.value=''}
        render()
      };
      $('#models').onchange=e=>{
        manual=true;chosen[e.target.name]=e.target.value;
        if(compare)fields.last.setCustomValidity('');
        if(e.target.name==='beatModel'&&e.target.value!=='classic'){fields.bpm.value='';fields.offset.value=''}
        render()
      };
      render()
    }
    function bounds(){
      if(!form.reportValidity())return;
      const a=+fields.first.value-1,b=+fields.last.value-1;
      if(b<a||b-a>=64||doc.bars[b].start>=duration){
        fields.last.setCustomValidity('Choose 1 to 64 consecutive bars inside the recording.');
        fields.last.reportValidity();return
      }
      return [a,b]
    }
    if(compare){
      form.oninput=()=>fields.last.setCustomValidity('');
      if($('#adviser'))$('#adviser').onclick=()=>{const r=bounds();if(r)review(...r)}
    }
    form.onsubmit=e=>{
      e.preventDefault();e.stopPropagation();
      const v=Object.fromEntries(new FormData(form));
      const models=host.limited?{}:Object.fromEntries(groups.map(k=>[k,v[k]]));
      const opts={...models,division:+v.division,direct:host.limited?!!v.direct:models.separator==='direct'};
      if(compare){
        const r=bounds();if(!r)return;
        const [a,b]=r;
        const seconds=Math.min(duration,doc.bars[b].end)-doc.bars[a].start;
        if(models.noteModel==='klangio'&&(seconds<=5||seconds>900)){
          fields.last.setCustomValidity('Klangio needs more than 5 seconds and at most 15 minutes. Adjust the bar range.');
          fields.last.reportValidity();return
        }
        opts.passage=doc.bars.slice(a,b+1).map(m=>[m.start,m.end,m.beats]);
        pending={a,b,opts,models,original:doc};
      }else Object.assign(opts,{...(v.key?{key:v.key}:{}),beats:+v.beats,detectBreaks:!!v.detectBreaks,
        bpm:+v.bpm||null,offset:v.offset===''?null:+v.offset});
      const droppedFile=!!form.dataset.drop;
      delete form.dataset.drop;
      modal.close();
      send(droppedFile?'transcribeDrop':importing?'import':'analyze',{options:opts})
    }
  }

  function review(a,b){
    const from=doc.bars[a].start,to=Math.min(duration,doc.bars[b].end);
    const valid=b-a<8&&to-from<=30;
    pop(`<h2>AI review · ${span(a,b)}</h2>
      <p>GPT-6.3 Astra can suggest corrections for this passage. You decide what to edit.</p>
      <p>${!pack.review?'Cloud review is off. Quit the Mac app and open <strong>setup/Bassline AI Review.command</strong> to enable it for one session with your OpenAI API key.':
        !valid?'Select up to 8 bars and 30 seconds.':
        `Sending shares <strong>${(to-from).toFixed(1)} seconds of the original recording</strong>, notes, chords, tempo and key with OpenAI. API charges apply. Only send audio you’re allowed to share.`}</p>
      <footer><button data-do="compare">Back</button><button data-do="close">Cancel</button>
      <button id="reviewSend" class="primary" ${valid&&pack.review?'':'disabled'}>Send excerpt</button></footer>`);
    $('#reviewSend').onclick=()=>{
      if(!valid||!pack.review)return;
      const bars=doc.bars.slice(a,b+1).map((m,i)=>[i+a+1,m.beats,m.notes.map(n=>[n.at,n.midi,n.len]),m.chords.map(c=>[c.at,c.name])]);
      modal.close();
      send('analyze',{options:{review:{consent:true,start:from,end:to,bars,key:doc.key,bpm:doc.bpm}}})
    }
  }
  function advice(v){
    busy=false;
    pop(`<h2>Suggestions from GPT-6.3 Astra</h2>${v.advice.map(x=>`<p><strong>Bar ${esc(x.bar)} · ${esc(x.suggestion)}</strong><br>${esc(x.reason)}</p>`).join('')||'<p>No changes suggested.</p>'}
      <p>Listen back before editing. Your score hasn’t changed.</p><footer><button data-do="close" class="primary">Done</button></footer>`)
  }

  function candidate(out){
    busy=false;
    const job=pending;pending=null;
    if(!job||doc!==job.original||out.bars?.length!==job.b-job.a+1)
      return receive('error','The original chart has changed. Try comparing again.');
    const {a,b,opts,models}=job;
    if(out.engines?.crossCheck)models.crossCheck=out.engines.crossCheck;
    if(models.noteModel==='mirelo'&&out.engines?.mireloRelease)models.mireloRelease=out.engines.mireloRelease;
    const bars=doc.bars.slice(a,b+1);
    let alternative;
    try{
      alternative=cleanup({bars:out.bars.map((m,i)=>({...bars[i],notes:m.notes})),bpm:doc.bpm,key:doc.key}).bars
    }catch{return receive('error','The alternative part could not be read.')}
    const diffs=bars.map((m,i)=>compareNotes(m.notes,alternative[i].notes));
    const picked=new Set(),total=diffs.flat().length;
    let i=0;
    session={time:stamp,solo,sourceChanged:false,awaiting:null,heard:false};
    const columns=(side,name)=>`<div class="take"><div class="row"><strong>${side} · ${esc(name)}</strong>
      <button class="outline small" data-hear="${side}">${icon('play')} Hear ${side}</button></div><div id="take${side}"></div></div>`;
    pop(`<section id="takes"><div class="row"><h2>Compare · ${span(a,b)}</h2>
      <div id="takeNav" class="small"><button id="prevTake" title="Previous bar">${icon('prev')}</button>
      <select aria-label="Bar to review" id="takeBar">${bars.map((m,j)=>opt(j,'Bar '+(a+j+1)+(diffs[j].length?' · '+diffs[j].length+(diffs[j].length===1?' change':' changes'):''),0)).join('')}</select>
      <button id="nextTake" title="Next bar">${icon('next')}</button></div></div>
      <div class="takeGrid">${columns('A','Your chart')}${columns('B',summary(models)||'Quick draft')}</div>
      <div class="listen"><button data-listen="mix">${icon('play')} Recording</button>
        ${opts.direct?'':`<button data-listen="bass">${icon('wave')} ${esc(label('separator',models.separator)||'Bass focus')}</button>`}
        <span class="grow"></span><span>${+$('#speed').value}× · audio repeats this bar</span></div>
      <div class="row changesHead"><strong id="diffHeading"></strong><button class="small" id="selectBar"></button></div>
      <div id="diffs"></div><p>Choose edits from B. A held note ends at the next kept note. Chords and timing stay in place.</p>
      <footer><button data-do="close">Keep A</button><span class="grow"></span>
      <button id="takeAll" class="outline" ${total?'':'disabled'}>Replace ${a===b?'bar '+(a+1):'bars '+(a+1)+'–'+(b+1)}</button>
      <button id="takeSelected" class="primary" disabled>Apply selected</button></footer></section>`);
    const note=(n,m,at)=>n?pitchName(n.midi)+' · '+durationName(n.len):
      m.notes.some(x=>x.at<at&&x.at+x.len>at)?'Held note':'Rest';
    function selections(){
      const n=picked.size;
      $('#takeSelected').disabled=!n;
      $('#takeSelected').textContent=n?'Apply '+n+' edit'+(n>1?'s':''):'Apply selected';
      $('#selectBar').hidden=!diffs[i].length;
      $('#selectBar').textContent=diffs[i].every(d=>picked.has(d))?'Clear bar':'Select bar';
      $$('#diffs input').forEach((el,j)=>el.checked=picked.has(diffs[i][j]));
      for(const el of $$('#takeB .note'))el.classList.toggle('picked',diffs[i].some(d=>picked.has(d)&&d.at===+el.dataset.at))
    }
    function render(){
      halt();
      $('#takeBar').value=i;$('#prevTake').disabled=i===0;$('#nextTake').disabled=i===bars.length-1;
      for(const side of ['A','B']){
        const m=side==='A'?bars[i]:alternative[i],target=$('#take'+side);
        target.innerHTML=drawSystem([{...m,cue:'',section:''}],{start:a+i,key:doc.key,mode:'bass',width:550});
        for(const n of target.querySelectorAll('.note')){
          const d=diffs[i].find(x=>x.at===+n.dataset.at);
          if(!d)continue;
          n.classList.add('different');
          n.onclick=()=>{picked.has(d)?picked.delete(d):picked.add(d);selections()}
        }
        $('[data-hear="'+side+'"]').disabled=!m.notes.length
      }
      $('#diffHeading').textContent=diffs[i].length?'Changes in bar '+(a+i+1):'Same notes in this bar';
      $('#diffs').innerHTML=diffs[i].map((d,j)=>`<label>
        <input type="checkbox" value="${j}"><span>${beatName(d.at)}</span><span>${esc(note(d.a,bars[i],d.at))}</span><span>→</span>
        <b>${esc(note(d.b,alternative[i],d.at))}</b></label>`).join('');
      selections()
    }
    function halt(){
      stopPreview();
      if(session?.heard){send('pause');session.awaiting=null}
      $$('#takes .active').forEach(el=>el.classList.remove('active'))
    }
    $('#prevTake').onclick=()=>{i--;render()};
    $('#nextTake').onclick=()=>{i++;render()};
    $('#takeBar').onchange=e=>{i=+e.target.value;render()};
    $('#selectBar').onclick=()=>{
      const remove=diffs[i].every(d=>picked.has(d));
      for(const d of diffs[i])remove?picked.delete(d):picked.add(d);
      selections()
    };
    $('#diffs').onchange=e=>{
      const d=diffs[i][+e.target.value];
      e.target.checked?picked.add(d):picked.delete(d);selections()
    };
    for(const button of $$('#takes [data-hear],#takes [data-listen]'))button.onclick=()=>{
      const stop=button.classList.contains('active');
      halt();if(stop)return;
      button.classList.add('active');
      if(button.dataset.hear){
        previewBar(button.dataset.hear==='A'?bars[i]:alternative[i],()=>button.classList.remove('active'));
        return
      }
      const m=bars[i],bass=button.dataset.listen==='bass';
      session.heard=session.sourceChanged=true;
      session.awaiting={bass,start:m.start,end:Math.min(duration,m.end)};
      send('source',{bass,separator:models.separator||'umx'})
    };
    function apply(all){
      reset();modal.close();
      change(()=>{
        for(let j=0;j<bars.length;j++){
          const list=all?diffs[j]:diffs[j].filter(d=>picked.has(d));
          if(all&&models.crossCheck?.length)bars[j].notes=alternative[j].notes;
          else if(list.length)bars[j].notes=mergeNotes(bars[j].notes,list,bars[j].beats)
        }
        bar=a+i;tick=bars[i].notes[0]?.at||0;revealSubdivisions();journal.clearPosition()
      },true);
      if(!host.limited)journal.choose(models);
      focusBar(bar);notify('Updated bass notes · ⌘Z to undo')
    }
    $('#takeSelected').onclick=()=>apply(false);
    $('#takeAll').onclick=()=>apply(true);
    render()
  }
  function source(bass){
    const ready=session?.awaiting;
    if(!ready||ready.bass!==bass)return;
    session.awaiting=null;
    send('loop',{range:[ready.start,ready.end]});send('play',{time:ready.start})
  }
  function reset(){
    if(!session)return;
    const old=session;session=null;
    stopPreview();
    if(old.heard){
      send('pause');
      const {first,last,enabled}=practice.range;
      send('loop',{range:enabled?[doc.bars[first].start,Math.min(doc.bars[last].end,duration)]:[]});
      if(old.sourceChanged)send('source',{bass:old.solo,separator:soloModel()});
      send('seek',{time:old.time})
    }
  }
  modal.addEventListener('close',()=>{
    if(modal.open)return;
    const form=$('#engines');
    if(form?.dataset.drop){delete form.dataset.drop;send('discardDrop')}
    reset()
  });
  return {options,candidate,advice,summary,reset,source,soloOptions,soloModel,
    catalogue(v){pack=v;soloOptions();if(doc)details();$('#engines')?.refreshModels?.()},
    cancel(){pending=null;reset()}
  }
}
