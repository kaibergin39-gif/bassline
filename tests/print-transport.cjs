// Simulate the native clock against generated bars. No real files or audio.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1360,height:880}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.messages=[];
      window.webkit={messageHandlers:{app:{postMessage(m){messages.push(structuredClone(m))}}}};
    });
    await page.goto(pathToFileURL(path.resolve(__dirname,'../web/index.html')).href);
    const load=duration=>page.evaluate(duration=>receive('chart',{
      duration,chart:{title:'Loop check',key:'C',bpm:120,beats:4,
        bars:Array.from({length:48},(_,i)=>({start:i*2,end:i*2+2,beats:4,
          notes:[{at:0,len:4,midi:33},{at:4,len:12,midi:40}],chords:[{at:0,name:'Am'}]}))}
    }),duration);
    const clock=time=>page.evaluate(time=>receive('time',{time,playing:true}),time);
    const range=()=>page.evaluate(()=>messages.filter(m=>m.cmd==='loop').at(-1).range);
    const select=async(i,extend=false)=>page.locator('#layoutPages [data-bar="'+i+'"] .bar-bg')
      .click({position:{x:12,y:4},force:true,modifiers:extend?['Shift']:[]});
    const action=name=>page.locator('#layoutEditor [data-action="'+name+'"]').click();
    const loop=page.locator('#loopSelection');
    const marked=cls=>page.locator('#layoutPages [data-bar].'+cls)
      .evaluateAll(items=>items.map(el=>Number(el.dataset.bar)));
    await load(96);
    await page.evaluate(()=>practice.set(0,1));
    await page.selectOption('#speed','.75');
    await clock(.5);
    await page.click('[data-do=layout]');
    assert.ok(await page.isVisible('.transport')&&await page.isVisible('#practice'));
    assert.equal(await page.getAttribute('[data-do=layout]','aria-pressed'),'true');
    assert.equal(await page.inputValue('#speed'),'.75');
    assert.deepEqual(await range(),[0,4]);
    assert.deepEqual(await marked('in-loop'),[0,1]);
    assert.deepEqual(await marked('playing'),[0]);
    assert.ok(await page.evaluate(()=>!messages.some(m=>m.cmd==='pause')));
    await select(0);await select(1,true);await action('copy');
    await select(3);await action('insertCopies');
    assert.deepEqual(await range(),[0,4],'Changing the page must leave the recording alone');
    assert.deepEqual(await marked('in-loop'),[0,1,4,5]);
    assert.deepEqual(await marked('playing'),[0,4]);
    assert.match(await loop.getAttribute('title'),/recording bars 1–2/);
    await page.selectOption('#speed','.85');
    assert.match(await page.textContent('#loopHint span'),/recording bars 1–2/);
    await select(5);await loop.click();
    assert.deepEqual(await range(),[2,4],'A copied bar loops its original recording');
    await clock(2.5);
    assert.deepEqual(await marked('playing'),[1,5]);
    // At beat two, each cursor lands exactly on its own engraved beat.
    const distances=await page.locator('#layoutPages .pl-playhead').evaluateAll(heads=>heads.map(p=>
      Math.abs(p.transform.baseVal.getItem(0).matrix.e-Number(p.parentNode.dataset.grid.split(',')[4]))));
    assert.ok(distances.length===2&&distances.every(d=>d<.01));
    await select(3);await select(4,true);
    assert.ok(await loop.isDisabled(),'A backwards jump in printed order is not one audio loop');
    await select(5);await action('insert');
    assert.ok(await loop.isDisabled(),'Blank measures have no audio');
    await action('undo');
    await select(2);await action('paste');await loop.click();
    assert.deepEqual(await range(),[4,8],'Paste retains the destination timing');
    await clock(4.5);
    // Editing another page must remain possible while the loop plays.
    const before=await page.locator('#layoutCanvas').evaluate(el=>{el.scrollTop=500;return el.scrollTop});
    assert.ok(before>0);
    await page.evaluate(()=>{for(let i=0;i<60;i++)receive('time',{time:4+i/30,playing:true})});
    assert.equal(await page.locator('#layoutCanvas').evaluate(el=>el.scrollTop),before);
    assert.doesNotMatch(await page.evaluate(()=>printLayout().html),/pl-playhead|in-loop|playing|pl-selected/);
    await page.click('[data-do=practice]');
    assert.ok(await page.evaluate(()=>playing&&!messages.some(m=>m.cmd==='pause')));
    assert.equal(await page.getAttribute('[data-do=practice]','aria-pressed'),'true');
    assert.deepEqual(await range(),[4,8]);
    await load(0);await page.click('[data-do=layout]');
    assert.ok(await loop.isDisabled(),'Unlinked charts retain print editing without audio');
    assert.deepEqual(errors,[]);
    console.log('Print playback, loop mapping, copy, paste, blank bars and clean export passed');
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
