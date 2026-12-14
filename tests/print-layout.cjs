// Exercise the offline editor with its own example in a fresh browser profile.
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
    const sheets=editor.locator('#layoutPages .sheet');
    const select=(index,extend=false)=>sheets.locator(`[data-bar="${index}"]`).click({modifiers:extend?['Shift']:[]});
    const action=name=>editor.locator(`[data-action="${name}"]`).click();
    const field=name=>editor.locator(`[data-field="${name}"]`);
    const open=async()=>{
      await page.waitForSelector('#paper .note');
      await page.click('[data-do=layout]');
      await sheets.first().waitFor();
    };
    const sources=()=>page.evaluate(()=>doc.printLayout.entries.map(e=>e.source));
    const original=()=>page.evaluate(()=>doc.bars);
    await page.goto(pathToFileURL(path.resolve(__dirname,'..','Bassline.html')).href);
    await page.uncheck('#dashboard .launch input');
    await page.click('#dashboard [data-action=example]');
    await page.waitForSelector('#paper .note');
    const before=await original();
    const order=before.map((_,i)=>i);
    await open();
    assert.equal(await sheets.locator('[data-bar]').count(),order.length);

    // Resize a neighbouring pair and check that all other boundaries stay put.
    const edge=i=>sheets.locator('[data-edge-bar="'+i+'"]');
    const beforeEdge=await edge(0).boundingBox(),otherEdge=await edge(1).boundingBox();
    const sx=beforeEdge.x+beforeEdge.width/2,sy=beforeEdge.y+beforeEdge.height/2;
    await page.mouse.move(sx,sy);await page.mouse.down();
    await page.mouse.move(sx+25,sy,{steps:5});await page.mouse.up();
    assert.ok(Math.abs((await edge(0).boundingBox()).x-beforeEdge.x-25)<2);
    assert.ok(Math.abs((await edge(1).boundingBox()).x-otherEdge.x)<2);
    await action('undo');
    assert.ok(Math.abs((await edge(0).boundingBox()).x-beforeEdge.x)<1);
    // Force a page break, place a text object in the margin and undo it.
    await select(3);
    await field('break').selectOption('page');
    assert.equal(await sheets.first().locator('[data-bar]').count(),4);
    const pageBounds=await sheets.first().boundingBox();
    await page.mouse.dblclick(pageBounds.x+25,pageBounds.y+30);
    await editor.locator('#layoutText').fill('Pencil cue');
    await editor.locator('#layoutText').blur();
    assert.equal(await sheets.getByText('Pencil cue').count(),1);
    await action('undo');await action('undo');await action('undo');
    assert.equal(await sheets.getByText('Pencil cue').count(),0);
    assert.equal(await sheets.locator('[data-bar]').count(),order.length);

    // Pasting after the fourth bar inserts a second copy of the first two.
    await select(0);await select(1,true);await action('copy');
    await select(3);await action('insertCopies');
    const expanded=[...order.slice(0,4),0,1,...order.slice(4)];
    assert.deepEqual(await sources(),expanded);
    await select(4);await select(5,true);await action('deleteBar');
    assert.deepEqual(await sources(),order);
    await action('undo');assert.deepEqual(await sources(),expanded);
    await action('redo');assert.deepEqual(await sources(),order);
    await action('undo');assert.deepEqual(await sources(),expanded);

    await field('perRow').selectOption('3');
    assert.equal(await sheets.locator('.score-system').first().locator('[data-bar]').count(),3);
    await select(0);await action('repeatStart');
    await select(2);await action('repeatEnd');
    await field('ending').selectOption('1');
    await select(3);await field('sign').selectOption('Coda');
    await select(1);
    const barWidth=async()=>(await sheets.locator('[data-bar="1"]').boundingBox()).width;
    const oldWidth=await barWidth();
    await field('width').fill('150');await field('width').blur();
    assert.ok(await barWidth()>oldWidth,'Greater relative width must move the barline');
    const entries=await page.evaluate(()=>doc.printLayout.entries);
    assert.ok(entries[0].repeatStart&&entries[2].repeatEnd);
    assert.equal(String(entries[2].ending),'1');
    assert.equal(entries[3].sign,'Coda');
    assert.equal(entries[1].width,150);

    await select(0);await action('section');
    await editor.locator('#layoutText').fill('Verse A');
    await editor.locator('#layoutText').blur();
    await select(1);await action('note');
    const label='Hold <G> & stop';
    await editor.locator('#layoutText').fill(label);
    await editor.locator('#layoutText').blur();
    const note=editor.locator('#layoutPages').getByText(label,{exact:true});
    const style=()=>note.evaluate(el=>{
      const {fontWeight,fontStyle,fontFamily}=getComputedStyle(el);
      return {fontWeight,fontStyle,fontFamily};
    });
    const base=await style();
    assert.match(base.fontFamily,/Times New Roman/);
    await action('bold');await action('italic');
    const formatted=await style();
    assert.notEqual(formatted.fontWeight,base.fontWeight);
    assert.notEqual(formatted.fontStyle,base.fontStyle);
    await note.scrollIntoViewIfNeeded();
    const position=()=>note.evaluate(el=>{
      const box=el.getBoundingClientRect(),paper=el.closest('.sheet').getBoundingClientRect();
      return [box.x-paper.x,box.y-paper.y];
    });
    const start=await position();
    const box=await note.boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height/2;
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+42,y+32,{steps:8});await page.mouse.up();
    const end=await position();
    assert.ok(end[0]>start[0]+30&&end[1]>start[1]+20,'Printed note follows the pointer');
    const output=await page.evaluate(()=>printLayout());
    assert.equal(output.pages,await sheets.count());
    assert.match(output.html,/Times New Roman/);
    assert.match(output.html,/Verse A/);
    assert.match(output.html,/Hold &lt;G&gt; &amp; stop/);
    assert.doesNotMatch(output.html,/<G>|NaN|Infinity|loop-lane|data-confidence=/);
    assert.match(output.html,/repeat-start/);
    assert.match(output.html,/repeat-end/);
    const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true});
    const raw=pdf.toString('latin1');
    const pages=raw.match(/\/Type\s*\/Page\b/g);
    assert.equal(pages?.length,output.pages,'Browser print should reproduce the preview page count');
    const size=raw.match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
    assert.ok(size&&Math.abs(+size[1]-595.28)<1&&Math.abs(+size[2]-841.89)<1,'A4 portrait');
    await page.click('[data-do=practice]');
    assert.deepEqual(await original(),before,'Printing and arrangement must leave practice bars intact');
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='Saved in this browser');
    await page.reload();await open();
    assert.deepEqual(await sources(),expanded);
    assert.deepEqual(await original(),before);
    assert.deepEqual(await style(),formatted);
    const restored=await position();
    assert.ok(restored.every((n,i)=>Math.abs(n-end[i])<1),'Text placement survives reload');
    assert.deepEqual(errors,[]);
    console.log('Print ranges, repeats, endings, spacing, draggable text, PDF pagination and persistence passed');
  } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
