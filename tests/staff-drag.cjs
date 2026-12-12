// Run with node tests/staff-drag.cjs. For a separate Playwright install set
// NODE_PATH and, if needed, CHROMIUM_EXECUTABLE_PATH to the headless shell.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '..');
const original = JSON.parse(fs.readFileSync(path.join(root, 'examples/Practice Groove.basschart'), 'utf8'));

function executablePath() {
  if (process.env.CHROMIUM_EXECUTABLE_PATH) return process.env.CHROMIUM_EXECUTABLE_PATH;
  if (fs.existsSync(chromium.executablePath())) return undefined;
  const dir = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(dir)) return undefined;
  return fs.readdirSync(dir).filter(name => name.startsWith('chromium_headless_shell-'))
    .sort().reverse().map(name => path.join(dir,name,'chrome-mac/headless_shell'))
    .find(file => fs.existsSync(file));
}

async function run(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(4000);
  await page.addInitScript(() => {
    window.saves = [];
    window.logErrors = [];
    window.webkit = {messageHandlers:{app:{postMessage(message) {
      // Snapshot at send time, as the real WK message bridge does.
      if (message.cmd === 'autosave') window.saves.push(structuredClone(message.chart));
      if (message.cmd === 'log') window.logErrors.push(message.text);
    }}}};
  });
  await page.goto(pathToFileURL(path.join(root, 'web/index.html')).href);
  const load = () => page.evaluate(chart => {
    window.saves.length = 0;
    window.receive('chart', {chart, duration:chart.bars.at(-1).end, example:true});
  }, original);
  const button = name => page.locator('[data-do="' + name + '"]');
  const count = () => page.evaluate(() => window.saves.length);
  const saved = () => page.evaluate(() => window.saves.at(-1));
  const measure = index => page.locator('#paper [data-bar="' + index + '"]');
  const note = (index, at) => measure(index).locator('g.note[data-at="' + at + '"]');
  const selected = async (index, at, midi, len) => {
    assert.equal(await note(index,at).evaluate(el => el.classList.contains('is-selected')), true,
      'Selection follows the edited note at bar ' + (index+1) + ', tick ' + at);
    assert.equal(await page.inputValue('#pitch'), String(midi), 'Sounding pitch');
    assert.equal(await page.inputValue('#length'), String(len), 'Note duration');
  };
  async function geometry(index, at) {
    const n = note(index, at);
    await n.scrollIntoViewIfNeeded();
    return n.evaluate(el => {
      const svg = el.closest('.score-system');
      const matrix = svg.getScreenCTM();
      const position = (x,y) => new DOMPoint(+x,+y).matrixTransform(matrix);
      const {x,y} = position(el.dataset.x,el.dataset.y);
      const grid = el.closest('[data-bar]').dataset.grid.split(',').map(t => position(t,0).x);
      return {x,y,grid,step:+svg.dataset.space * matrix.d / 2};
    });
  }
  async function click(index, at) {
    const {x,y} = await geometry(index,at);
    await page.mouse.click(x,y);
  }
  // An intermediate live preview must neither save nor consume undo history.
  async function drag(index, at, {to=at, steps=0, alt=false, cancel=false,
                                  beyond=0, end, tip}={}) {
    const start = await geometry(index,at);
    let {x,y} = start;
    let dx = start.grid[to] - start.grid[at] + beyond;
    if (end != null) {
      const handle = page.locator('#paper .length-handle').first();
      await handle.waitFor({state:'visible'});
      const bounds = await handle.boundingBox();
      x = bounds.x + bounds.width/2;
      y = bounds.y + bounds.height/2;
      dx = start.grid[end] - start.grid[at + Number(await page.inputValue('#length'))];
    }
    const before = await count();
    await page.mouse.move(x,y);
    if (alt) await page.keyboard.down('Alt');
    await page.mouse.down();
    await page.mouse.move(x + dx, y - steps * start.step, {steps:12});
    if (tip) {
      const label = page.locator('#staffTip');
      await label.waitFor({state:'visible'});
      assert.equal((await label.textContent()).trim(), tip, 'Live drag readout');
    }
    assert.equal(await count(), before, 'Autosave must wait for release');
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    if (alt) await page.keyboard.up('Alt');
    assert.equal(await count(), before + (cancel ? 0 : 1), 'One save per committed gesture');
    assert.equal(await page.locator('#staffTip').isVisible(), false, 'Readout dismissed');
  }
  async function verifyBar(index, expected) {
    const chart = await saved();
    assert.deepEqual(chart.bars[index].notes.map(n => [n.at,n.len,n.midi]), expected);
    // Compare every other bar, chord and timing boundary in one pass.
    chart.bars[index].notes = original.bars[index].notes;
    assert.deepEqual(chart.bars, original.bars, 'Edits should stay inside the original bar');
  }

  const full = 0, sparse = 9;
  await load();
  await click(full,2);
  await selected(full,2,44,2);
  assert.equal(await count(), 0, 'Simple click selects without saving');
  await drag(full,2,{steps:-3,to:6,cancel:true});
  await selected(full,2,44,2);
  assert.equal(await button('undo').isDisabled(), true, 'Escape leaves no undo entry');

  await drag(full,0,{steps:1,tip:'D♯2 · Beat 1 · 8th'});
  await selected(full,0,39,2);
  const edited = await saved();
  assert.equal(edited.bars[full].notes[0].midi,39);
  await button('undo').click();
  assert.deepEqual((await saved()).bars,original.bars);
  assert.equal(await button('undo').isDisabled(),true,'Only one undo entry for all 12 pointer moves');
  await button('redo').click();
  assert.deepEqual((await saved()).bars,edited.bars);
  assert.equal(await count(),3,'One autosave each for edit, undo and redo');

  await load();
  await drag(full,0,{steps:1,alt:true,tip:'D2 · Beat 1 · 8th'});
  await selected(full,0,38,2);

  await load();
  await drag(full,0,{to:6,tip:'C♯2 · Beat 2 & · 8th'});
  await selected(full,6,37,2);
  await verifyBar(full,[44,47,44,37,49,47,40,44].map((p,i) => [2*i,2,p]));

  await load();
  await drag(sparse,4,{to:10});
  await selected(sparse,10,35,2);
  await verifyBar(sparse,[[0,4,35],[10,2,35],[14,2,32]]);
  await drag(sparse,10,{to:16,beyond:42});
  await selected(sparse,14,35,2);
  await verifyBar(sparse,[[0,4,35],[12,2,32],[14,2,35]]);

  await load();
  await click(full,0);
  await drag(full,0,{end:4,tip:'C♯2 · Beat 1 · Quarter'});
  await selected(full,0,37,4);
  const resized = [[0,4,37],[4,1,44],[5,1,47],[6,2,44],[8,2,49],[10,2,47],[12,2,40],[14,2,44]];
  await verifyBar(full,resized);
  await button('undo').click();
  await page.selectOption('#length','4');
  await verifyBar(full,resized);
  assert.equal(await count(),3,'Inspector resize and drag share single-edit semantics');

  // Enter a B-flat on the middle space of the lower part of a 2/4 bar.
  const short=28;
  const copy=structuredClone(original);
  copy.key='F';
  await page.evaluate(chart=>receive('chart',{chart,duration:chart.bars.at(-1).end,example:true}),copy);
  await measure(short).scrollIntoViewIfNeeded();
  const point=await measure(short).evaluate(g=>{
    const svg=g.ownerSVGElement;
    const p=new DOMPoint(+g.dataset.grid.split(',')[2],+svg.dataset.mid+(+svg.dataset.space))
      .matrixTransform(svg.getScreenCTM());
    return {x:p.x,y:p.y};
  });
  await page.mouse.dblclick(point.x,point.y);
  await selected(short,2,34,2);
  await page.locator('[data-length="4"]').click();
  await selected(short,2,34,4);
  await page.locator('[data-length="dot"]').click();
  await selected(short,2,34,6);
  assert.equal(await page.locator('[data-length="8"]').isDisabled(),true);
  await drag(short,2,{to:0,beyond:-120});
  await selected(short,0,34,6);
  await page.keyboard.press('ArrowUp');
  await selected(short,0,36,6);
  await page.keyboard.press('Alt+ArrowDown');
  await selected(short,0,35,6);
  await page.keyboard.press('Alt+ArrowRight');
  await selected(short,2,35,6);
  const changed=await saved();
  assert.deepEqual(changed.bars[short+1],original.bars[short+1]);
  await page.locator('[data-length="rest"]').click();
  assert.deepEqual((await saved()).bars[short].notes,[]);
  await button('undo').click();
  await selected(short,2,35,6);

  await load();
  await button('zoomIn').click();
  await button('zoomIn').click();
  assert.equal(await page.textContent('#scale'),'120%');
  await drag(full,0,{steps:3,tip:'F♯2 · Beat 1 · 8th'});
  await selected(full,0,42,2);
  assert.deepEqual([...errors,...await page.evaluate(() => window.logErrors)],[]);
}

(async () => {
  const browser = await chromium.launch({executablePath:executablePath(),headless:true,args:['--mute-audio']});
  try {
    await run(await browser.newPage({viewport:{width:1680,height:1040}}));
    console.log('Staff gestures passed, including snapping, reordering, resizing, cancellation, history and zoom');
  } finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode = 1;});
