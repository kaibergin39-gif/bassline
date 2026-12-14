// Exercise print edits on a local example in a fresh browser profile.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,headless:true,args:['--mute-audio']});
  try {
    const page=await browser.newPage({viewport:{width:1360,height:880}});
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const editor=page.locator('#layoutEditor');
    const printed=editor.locator('#layoutPages [data-bar]');
    const measure=i=>editor.locator('#layoutPages [data-bar="'+i+'"]');
    const action=name=>editor.locator('[data-action="'+name+'"]').click();
    const chord=t=>editor.locator('#layoutOptions input[data-print-tick="'+t+'"]');
    const selectBar=i=>measure(i).locator('.bar-bg').click({position:{x:12,y:4},force:true});
    const selectNote=async (t,i=0,extend=false)=>{
      // The notehead can cover its transparent hit rectangle. Click its centre.
      const hit=measure(i).locator('.note[data-at="'+t+'"] .note-hit').first();
      await hit.scrollIntoViewIfNeeded();
      const b=await hit.boundingBox();
      if(extend)await page.keyboard.down('Shift');
      try{await page.mouse.click(b.x+b.width/2,b.y+b.height/2)}
      finally{if(extend)await page.keyboard.up('Shift')}
    };
    const open=async()=>{
      await page.waitForSelector('#paper .note');
      await page.click('[data-do=layout]');
      await printed.first().waitFor();
    };
    const music=i=>page.evaluate(index=>{
      const layout=doc.printLayout||printScore.blank(doc);
      const {notes,chords,beats}=printScore.barFor(doc,layout.entries[index]);
      return {notes,chords,beats};
    },i);
    const practice=()=>page.evaluate(()=>doc.bars);
    await page.goto(pathToFileURL(path.resolve(__dirname,'..','Bassline.html')).href);
    await page.uncheck('#dashboard .launch input');
    await page.click('#dashboard [data-action=example]');
    await page.waitForSelector('#paper .note');
    await page.evaluate(()=>{
      delete doc.printLayout;
      Object.assign(doc.bars[0],{beats:4,section:'Intro',cue:'',
        notes:[{at:0,len:4,midi:33},{at:4,len:4,midi:36},{at:8,len:4,midi:38}],
        chords:[{at:0,name:'Am7'},{at:10,name:'D7'}]});
      Object.assign(doc.bars[1],{beats:4,notes:[{at:0,len:8,midi:31}],chords:[{at:0,name:'G'}]});
      mode='both';draw();
    });
    const before=await practice(),count=before.length;
    await open();
    const original=await music(0);
    const removed={...original,notes:[original.notes[0],original.notes[2]]};
    for(const key of ['Backspace','Delete']){
      await selectNote(4);await page.keyboard.press(key);
      assert.equal(await printed.count(),count,'Deleting a note must leave all bars in place');
      assert.deepEqual(await music(0),removed,'Only the selected note should disappear');
      assert.equal(await measure(0).locator('.rest[data-tick="4"]').count(),1);
      await action('undo');assert.deepEqual(await music(0),original);
    }
    await action('redo');assert.deepEqual(await music(0),removed);
    await page.keyboard.press('Backspace');
    assert.deepEqual(await music(0),removed,'Another Delete on a rest should do nothing');
    await action('undo');
    const second=await music(1);
    // Shift-click backwards across a barline and clear only the highlighted run.
    await selectNote(0,1);await selectNote(4,0,true);
    assert.equal(await editor.locator('.pl-note-selected').count(),3);
    await page.keyboard.press('Delete');
    assert.deepEqual(await music(0),{...original,notes:[original.notes[0]]});
    assert.deepEqual(await music(1),{...second,notes:[]});
    assert.equal(await printed.count(),count);
    await action('undo');
    assert.deepEqual(await music(1),second);
    await selectBar(0);await page.keyboard.press('Backspace');
    assert.deepEqual(await music(0),{...original,notes:[]});
    await action('resetNotes');assert.deepEqual(await music(0),original);
    await selectNote(4);await action('clearNotes');assert.deepEqual(await music(0),removed);

    await selectBar(0);await action('clearNotes');
    assert.equal(await printed.count(),count);
    assert.deepEqual(await music(0),{...original,notes:[]});
    assert.equal(await measure(0).locator('.rest').count(),1);
    await action('undo');assert.deepEqual(await music(0),removed);

    // Typing inside an active chord field must never trigger score deletion.
    await measure(0).locator('[data-chord][data-at="0"] .chord').click();
    assert.ok(await chord(0).evaluate(el=>el===document.activeElement));
    await chord(0).press('ArrowRight');await chord(0).press('Backspace');
    assert.equal(await chord(0).inputValue(),'Am');
    const name='F<&>';
    await chord(0).fill(name);await chord(0).blur();
    await measure(0).locator('[data-chord][data-at="10"] .chord').click();
    assert.ok(await chord(10).evaluate(el=>el===document.activeElement));
    await chord(10).fill('Em7');await chord(10).blur();
    const edited={...removed,chords:[{at:0,name},{at:10,name:'Em7'}]};
    assert.deepEqual(await music(0),edited);
    await action('resetChords');assert.deepEqual(await music(0),removed);
    await action('undo');assert.deepEqual(await music(0),edited);
    assert.equal(await printed.count(),count);
    assert.equal(await measure(0).locator('[data-chord][data-at="0"] .chord').textContent(),name);

    // Paste replaces the target's music, whereas insertion grows the arrangement.
    await selectBar(0);await action('copy');await selectBar(1);await action('paste');
    assert.equal(await printed.count(),count);
    assert.deepEqual(await music(1),edited);
    await selectBar(1);await action('insert');
    assert.equal(await printed.count(),count+1);
    assert.deepEqual(await music(2),{beats:4,notes:[],chords:[]});
    await action('undo');assert.equal(await page.textContent('#layoutRange'),'Bar 2');
    await action('redo');assert.equal(await page.textContent('#layoutRange'),'Bar 3');
    await selectBar(2);await action('deleteBar');
    assert.equal(await printed.count(),count);
    await selectBar(0);await action('copy');await selectBar(1);await action('insertCopies');
    assert.equal(await printed.count(),count+1);
    assert.deepEqual(await music(2),edited);
    await selectBar(2);await action('clearNotes');
    assert.deepEqual(await music(0),edited,'An edit to a copy must stay on that copy');
    assert.deepEqual(await music(2),{...edited,notes:[]});
    assert.deepEqual(await practice(),before);

    const exported=()=>page.evaluate(()=>{
      const {html}=printLayout();
      const page=new DOMParser().parseFromString(html,'text/html');
      const first=page.querySelector('[data-bar="0"]');
      return {escaped:html.includes('F&lt;&amp;&gt;'),
        chords:Array.from(first.querySelectorAll('.chord'),n=>n.textContent),
        starts:Array.from(first.querySelectorAll('.note'),n=>Number(n.dataset.at))};
    });
    const expected={escaped:true,chords:[name,'Em7'],starts:[0,8]};
    assert.deepEqual(await exported(),expected);
    await page.click('[data-do=practice]');
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='Saved in this browser');
    await page.reload();await open();
    assert.equal(await printed.count(),count+1);
    assert.deepEqual(await music(0),edited);
    assert.deepEqual(await music(1),edited);
    assert.deepEqual(await music(2),{...edited,notes:[]});
    assert.deepEqual(await exported(),expected);
    assert.deepEqual(await practice(),before,'Print edits must preserve practice bars');
    assert.deepEqual(errors,[]);
    console.log('Print note deletion, chord edits, bar actions, PDF content and reload passed');
  } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
