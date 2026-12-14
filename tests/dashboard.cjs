// Exercise a real standalone chart, its recording and IndexedDB in a clean profile.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--mute-audio']});
  try {
    const page=await browser.newPage({viewport:{width:1360,height:855}});
    page.setDefaultTimeout(7500);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    const action=name=>page.locator('[data-do="'+name+'"]').first().click();
    const dash=name=>page.locator('#dashboard [data-action="'+name+'"]').first();
    const waitForSong=()=>page.waitForFunction(()=>!!doc&&playable()&&!dashboard.active);
    const state=()=>page.evaluate(()=>[currentId,practice.range,$('#speed').value,playing]);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../Bassline.html')).href);
    await dash('example').waitFor();
    assert(await page.isChecked('#dashboard .launch input'));
    await dash('new').click();
    await page.waitForSelector('#engines #newAudio');
    await page.keyboard.press('Escape');
    await dash('example').click();
    await waitForSong();

    await page.evaluate(()=>practice.set(2,5));
    await page.selectOption('#speed','.75');
    const [id]=await state(),range={first:2,last:5,enabled:true};
    assert(id);
    await action('playLoop');
    await page.waitForFunction(()=>playing);
    await action('layout');
    // A vertical SVG stroke has a zero-width bounding box.
    await page.waitForFunction(()=>{
      const head=document.querySelector('#layoutPages .playing .pl-playhead');
      return head?.getBoundingClientRect().height>0&&getComputedStyle(head).visibility==='visible'
    });
    assert.deepEqual(await state(),[id,range,'.75',true]);
    assert.equal(await page.evaluate(()=>layoutEditor.selection().first),2);
    await page.evaluate(()=>scrub(doc.bars[5].end-.24,false));
    await page.waitForFunction(()=>playing&&stamp>=doc.bars[2].start&&stamp<doc.bars[2].end);
    await action('practice');
    assert.deepEqual(await state(),[id,range,'.75',true]);
    await action('playLoop');
    await page.waitForFunction(()=>!playing);
    const paused=await page.evaluate(()=>stamp);

    await action('home');
    await dash('resume').waitFor();
    assert(await page.locator('#dashboard .resume .excerpt .note, #dashboard .resume .excerpt [data-bar]').count());
    await dash('library').click();
    await page.click('#dashboard .librow .star');
    await page.click('#dashboard [data-filter="2"]');
    assert.equal(await page.locator('#dashboard .librow').count(),1);
    const search=page.locator('#dashboard [type="search"]');
    await search.fill('Nonexistent title');
    assert.equal(await page.locator('#dashboard .librow').count(),0);
    await search.fill('');
    await dash('print').click();
    await page.waitForSelector('#layoutPages .sheet');
    await action('closeSong');
    await dash('resume').waitFor();
    assert.equal((await dash('resume').innerText()).trim(),'Reopen');
    assert(await page.evaluate(()=>doc===null&&!playing&&duration===0));
    await dash('new').click();
    await page.waitForSelector('#engines #newAudio');
    await page.keyboard.press('Escape');

    await page.reload();
    await dash('resume').waitFor();
    assert.equal((await dash('resume').innerText()).trim(),'Reopen');
    await dash('resume').click();
    await waitForSong();
    assert.deepEqual(await state(),[id,range,'.75',false]);
    assert(Math.abs(await page.evaluate(()=>stamp)-paused)<.08,'Saved position restored');
    await action('library');
    await page.waitForSelector('#dashboard .star[aria-pressed=true]');
    await search.press('Enter');
    await waitForSong();
    await action('home');
    await dash('resume').waitFor();
    await page.uncheck('#dashboard .launch input');
    await page.reload();
    await waitForSong();
    assert.deepEqual(await state(),[id,range,'.75',false]);

    // Simulate storage failure only in this test's temporary profile.
    await page.evaluate(()=>{
      const transaction=IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction=function(stores,mode,...args){
        if(mode==='readwrite')throw Error('Storage full');
        return transaction.call(this,stores,mode,...args)
      }
    });
    await action('closeSong');
    await page.waitForSelector('dialog[open] [data-do="close"]');
    assert(await page.evaluate(()=>!!doc&&!document.body.inert&&!dashboard.active));
    assert.deepEqual(await state(),[id,range,'.75',false]);
    assert.deepEqual(errors,[]);
    console.log('Start, playback, loop wrap, favourites, filtering, close, resume and write failure passed.');
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
