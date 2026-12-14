// Exercise the standalone app, using only generated audio and a new browser profile.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

function riff(){
  const rate=16000,samples=rate*6,bytes=samples*2,wav=Buffer.alloc(44+bytes);
  wav.write('RIFF');wav.writeUInt32LE(36+bytes,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24);wav.writeUInt32LE(2*rate,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
  wav.write('data',36);wav.writeUInt32LE(bytes,40);
  for(let i=0;i<samples;i++){
    const t=i/rate,frequency=[55,82,73,55][Math.floor(t*2)%4];
    wav.writeInt16LE(Math.round(18000*Math.exp(-5*(t%.5))*Math.sin(2*Math.PI*frequency*t)),44+i*2)
  }
  return {name:'Loop study.wav',mimeType:'audio/wav',buffer:wav}
}

// Check actual stored audio, favourites and resume pointers after each operation.
async function inventory(){
  const [{name}]=await indexedDB.databases();
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open(name);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error)
  });
  const tx=db.transaction(['charts','audio','state']);
  const charts=tx.objectStore('charts').getAll(),audio=tx.objectStore('audio').getAllKeys();
  const state=tx.objectStore('state'),keys=state.getAllKeys(),last=state.get('last'),closed=state.get('songClosed');
  await new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error)
  });
  db.close();
  return {charts:charts.result.map(c=>[c.id,c.recordingId]),audio:audio.result,
    favourites:keys.result.filter(k=>k.startsWith('favourite.')).map(k=>k.slice('favourite.'.length)),
    last:last.result??null,closed:!!closed.result}
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--mute-audio']});
  try {
    const context=await browser.newContext({viewport:{width:1360,height:855}});
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    const action=name=>page.locator('[data-do="'+name+'"]').first().click();
    const rows=page.locator('#dashboard .librow');
    const row=title=>rows.filter({hasText:title});
    const modal=page.locator('#modal[open]');
    const confirm=modal.locator('[data-do=confirmDelete]');
    const cancel=modal.locator('[data-do=close]');
    const stored=()=>page.evaluate(inventory);
    const session=()=>page.evaluate(()=>[currentId,doc?.title,duration,practice.range,undos.length]);
    const ask=async title=>{
      await row(title).locator('.nameBtn').click();
      await page.click('#dashboard .detail [data-action=delete]');
      await confirm.waitFor();
      assert((await modal.textContent()).includes(title));
      assert(!await confirm.evaluate(el=>el===document.activeElement),'Delete must not be the default action')
    };
    const remove=async title=>{
      await ask(title);
      await confirm.click();
      await modal.waitFor({state:'hidden'});
      await row(title).waitFor({state:'detached'});
      assert(await page.isVisible('#dashboard .lib'))
    };

    // Transcribe the same recording twice. Editing the second title also creates undo history.
    await page.goto(pathToFileURL(path.resolve(__dirname,'../Bassline.html')).href);
    await page.click('#dashboard .start-actions [data-action=new]');
    const picker=page.waitForEvent('filechooser');
    await page.click('#engines .primary');
    await (await picker).setFiles(riff());
    await page.waitForFunction(()=>doc?.title==='Loop study'&&playable()&&!busy&&!dashboard.active);
    const original=await page.evaluate(()=>currentId);
    await action('analyze');
    await page.click('#engines .primary');
    await page.waitForFunction(id=>currentId!==id&&playable()&&!busy,original);
    const title='Rehearsal & <br> mix';
    await action('settings');
    await page.fill('#settings [name=title]',title);
    await page.click('#settings .primary');
    await page.evaluate(()=>practice.set(0,1));
    const snapshot=await session(),[active]=snapshot;
    assert(snapshot.at(-1)>0);
    await action('library');
    for(const name of ['Loop study',title])await row(name).locator('.star').click();
    const before=await stored();
    assert.equal(before.charts.length,2);
    assert.equal(before.last,active);
    assert.equal(before.audio.length,1);
    assert(before.charts.every(([,id])=>id===before.audio[0]));
    assert.deepEqual(before.favourites,[original,active].sort());

    await ask('Loop study');
    await page.keyboard.press('Escape');
    await modal.waitFor({state:'hidden'});
    await ask(title);
    await cancel.click();
    assert.deepEqual(await stored(),before);
    assert.deepEqual(await session(),snapshot);

    await remove('Loop study');
    const remaining={charts:[[active,before.audio[0]]],audio:before.audio,favourites:[active],last:active,closed:false};
    assert.deepEqual(await stored(),remaining);
    assert.deepEqual(await session(),snapshot);
    await page.click('#dashboard .detail [data-action=load]');
    await action('playLoop');
    await page.waitForFunction(()=>playing);
    await action('playLoop');
    await page.waitForFunction(()=>!playing);
    await action('library');

    // Abort only after IndexedDB has executed the audio deletion. Every store must roll back.
    await ask(title);
    await page.evaluate(()=>{
      const remove=IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete=function(key){
        const request=remove.call(this,key);
        if(this.name==='audio'){
          IDBObjectStore.prototype.delete=remove;
          request.addEventListener('success',()=>this.transaction.abort())
        }
        return request
      }
    });
    await confirm.click();
    await confirm.waitFor({state:'detached'});
    await cancel.click();
    assert.deepEqual(await stored(),remaining);
    assert.deepEqual(await session(),snapshot);

    // A copy open in another tab cannot bring a deleted chart back through autosave.
    const stale=await context.newPage();
    stale.setDefaultTimeout(10000);
    stale.on('pageerror',err=>errors.push(err.message));
    await stale.goto(page.url());
    await stale.click('#dashboard [data-action=resume]');
    await stale.waitForFunction(id=>currentId===id&&playable()&&!dashboard.active,active);
    await remove(title);
    assert(await page.evaluate(()=>!doc&&!playing&&!currentId&&!duration&&!undos.length));
    const empty={charts:[],audio:[],favourites:[],last:null,closed:false};
    assert.deepEqual(await stored(),empty);
    assert.equal(await rows.count(),0);
    await stale.evaluate(()=>save());
    await stale.waitForFunction(()=>document.querySelector('#status').textContent.includes('Save as'));
    await stale.close();
    assert.deepEqual(await stored(),empty);
    await page.reload();
    await page.waitForSelector('#dashboard .resume [data-action=example]');
    assert.equal(await page.locator('#dashboard [data-action=resume]').count(),0);
    assert.deepEqual(await stored(),empty);
    assert.deepEqual(errors,[]);
    console.log('Chart deletion, confirmation, cancellation, shared audio, rollback, stale tabs and empty library reload passed.')
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
