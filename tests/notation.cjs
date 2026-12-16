// Check the score-to-MIDI plan and the boundaries between the two transports.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--mute-audio']});
  try{
    const page=await browser.newPage({viewport:{width:1360,height:850}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4000);
    await page.addInitScript(()=>{
      window.messages=[];
      window.webkit={messageHandlers:{app:{postMessage:m=>messages.push(structuredClone(m))}}};
    });
    await page.goto(pathToFileURL(path.resolve(__dirname,'../web/index.html')).href);
    const load=duration=>page.evaluate(duration=>receive('chart',{
      duration,chart:{title:'Meter changes',key:'C',bpm:121.943,beats:4,division:16,bars:[
        {start:.237,end:3,beats:4,notes:[{at:2,len:7,midi:28},{at:9,len:1,midi:28},{at:12,len:3,midi:31}]},
        {start:3,end:3.64,beats:2,notes:[]},
        {start:3.64,end:5.25,beats:3,notes:[{at:4,len:8,midi:39}]}
      ]}
    }),duration);
    const last=()=>page.evaluate(()=>messages.filter(m=>m.cmd==='notationPlay').at(-1));
    const reset=()=>page.evaluate(()=>{messages.length=0});
    const commands=()=>page.evaluate(()=>messages.map(m=>m.cmd));
    const clock=(id,tick)=>page.evaluate(data=>receive('notation',data),{id,tick});
    const active=()=>page.evaluate(()=>notation.active);
    const isPlaying=()=>page.evaluate(()=>!!$('#head'));
    await load(6);
    await page.selectOption('#speed','.5');
    await reset();
    await page.click('#playNotation');
    const one=await last();
    assert.deepEqual(one.part,{
      notes:[[2,7,28],[9,1,28],[12,3,31],[28,8,39]],beats:[0,16,24],
      bpm:121.943,ticks:36,loop:false,offset:0,bass:true,click:false
    });
    await clock(one.id,5);
    assert.equal(await page.locator('#paper .sounding').getAttribute('data-at'),'2');
    await clock(one.id,18);
    assert.equal(await page.locator('#paper .sounding').count(),0);
    assert.equal(await page.locator('#paper .playing').getAttribute('data-bar'),'1');
    await page.click('#metronome');
    assert.deepEqual(await commands(),['notationPlay','notationClick']);
    await page.fill('#notationTempo','75');
    await page.press('#notationTempo','Enter');
    const two=await last();
    assert.equal(two.part.bpm,75);
    assert.equal(two.part.offset,18);
    assert.equal(two.part.click,true);
    assert.equal(await page.inputValue('#speed'),'.5');
    await clock(one.id);
    assert.ok(await active(),'a late callback must not end the replacement');
    await clock(two.id);
    assert.ok(!await active()&&!await isPlaying());
    assert.equal(await page.evaluate(()=>doc.bpm),121.943);
    await page.click('#resetTempo');
    assert.equal(await page.inputValue('#notationTempo'),'121.943');
    await page.evaluate(()=>{select(1);messages.length=0});
    await page.keyboard.press('m');
    const metro=await last();
    assert.equal(metro.part.ticks,8);
    assert.ok(metro.part.loop&&metro.part.click&&!metro.part.bass);
    assert.deepEqual(metro.part.notes,[]);
    await page.click('#playNotation');
    assert.ok((await last()).part.click);
    assert.equal((await last()).part.ticks,20);
    assert.deepEqual(await commands(),['notationPlay','notationStop','notationPlay']);
    await page.click('[data-do=layout]');
    assert.ok(!await active()&&!await isPlaying());
    assert.equal(await page.locator('#notation').isVisible(),false);
    await reset();
    await page.keyboard.press('m');
    await page.press('#loopStart','Shift+Space');
    await page.evaluate(()=>{command('metronome');command('playNotation')});
    assert.deepEqual(await commands(),[]);
    await page.click('[data-do=practice]');
    await page.press('#loopStart','Shift+Space');
    assert.ok(await active());
    assert.ok(!(await commands()).includes('play'));
    await page.evaluate(()=>window.dispatchEvent(new Event('beforeprint')));
    assert.ok(!await active());
    await page.click('[data-do=settings]');
    await page.fill('#settings input[name=bpm]','100');
    await page.click('#settings .primary');
    assert.equal(await page.inputValue('#notationTempo'),'100');
    await page.click('[data-do=undo]');
    assert.equal(await page.inputValue('#notationTempo'),'121.943');
    await page.evaluate(()=>{receive('time',{time:4.15,playing:true});messages.length=0});
    await page.click('#playNotation');
    assert.deepEqual(await commands(),['pause','notationPlay']);
    await page.evaluate(()=>receive('time',{time:4.15,playing:false}));
    await page.click('#play');
    assert.deepEqual((await commands()).slice(-2),['notationStop','play']);
    assert.equal(await page.evaluate(()=>messages.at(-1).time),4.15);
    await load(0);
    assert.ok(await page.isDisabled('#play'));
    assert.ok(await page.isEnabled('#playNotation'));
    await page.evaluate(()=>practice.set(0,1));
    await reset();
    await page.keyboard.press('Shift+Space');
    assert.equal((await last()).part.ticks,24);
    assert.equal((await last()).part.loop,true);
    assert.deepEqual(await commands(),['notationPlay']);
    await page.keyboard.press('Space');
    assert.ok(!await active());
    await page.evaluate(()=>{select(0,2,false);command('rest')});
    await page.click('#playNotation');
    assert.equal((await last()).part.notes[0][0],9);
    await page.click('[data-do=undo]');
    assert.ok(!await active());
    await page.click('#playNotation');
    assert.equal((await last()).part.notes[0][0],2);
    await page.click('#metronome');
    await page.fill('#notationTempo','100');
    await page.press('#notationTempo','Enter');
    for(const width of [1480,1360,1231,1120,1101,1050,991,980]){
      await page.setViewportSize({width,height:700});
      assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth&&$('#notation').getBoundingClientRect().right<=innerWidth),'layout at '+width);
    }
    await page.click('[data-do=home]');
    assert.ok(!await active());
    assert.deepEqual(errors,[]);
    console.log('Passed score MIDI, beat tracking, tempo, edit/undo, metronome, recording isolation, unlinked looping, widths and Print exclusion.');
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
