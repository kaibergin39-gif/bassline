// Use only the bundled offline demo. Inject known votes to exercise the editor
// independently of the optional model downloads and verify exactly one undo.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,headless:true,args:['--mute-audio']});
  try {
    const page=await browser.newPage({viewport:{width:1360,height:880}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(pathToFileURL(path.resolve(__dirname,'..','Bassline.html')).href);
    await page.uncheck('#dashboard .launch input');
    await page.click('#dashboard [data-action=example]');
    await page.waitForSelector('#paper .note');
    await page.evaluate(()=>{
      practice.off();
      doc.bars[0].notes=[
        {midi:28,at:0,len:3,review:true,confidence:'uncertain',votes:[28,28,40,null,40],durations:[3,4]},
        {midi:33,at:4,len:4,confidence:'high',votes:[33,33,33,33,33]}];
      draw();select(0,0,false);
    });
    assert.equal(await page.locator('#paper [data-bar="0"] .uncertain').count(),2);
    assert.match(await page.textContent('.vote-review'),/Uncertain.*2 of 5/);
    await page.click('[data-duration-vote="4"]');
    assert.equal(await page.evaluate(()=>selected().len),4);
    assert.equal(await page.locator('.vote-review').count(),0);
    await page.click('[data-do=undo]');
    await page.click('[data-vote="40"]');
    assert.equal(await page.evaluate(()=>selected().midi),40);
    await page.click('[data-do=undo]');
    assert.equal(await page.evaluate(()=>selected().midi),28);
    await page.click('[data-do=reviewLoop]');
    await page.waitForFunction(()=>playing&&practice.enabled&&practice.range.first===0&&practice.range.last===0);
    await page.click('#playLoop');
    await page.waitForFunction(()=>!playing);
    await page.click('[data-vote=none]');
    assert.equal(await page.evaluate(()=>current().notes.length),1);
    await page.click('[data-do=undo]');
    assert.equal(await page.evaluate(()=>current().notes.length),2);
    await page.click('[data-do=accept]');
    assert.equal(await page.evaluate(()=>selected().confidence),undefined);
    assert.deepEqual(errors,[]);
    console.log('Agreement marks, changing duration and pitch, review loop, removing attacks, confirm and undo passed');
  } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
