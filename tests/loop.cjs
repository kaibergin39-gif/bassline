// Run with node tests/loop.cjs. Set NODE_PATH and CHROMIUM_EXECUTABLE_PATH
// to use a separate Playwright install and Chromium headless shell.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '..');
const chart = JSON.parse(fs.readFileSync(path.join(root, 'examples/Practice Groove.basschart'), 'utf8'));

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
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.addInitScript(() => {
    window.messages = [];
    window.webkit = {messageHandlers:{app:{postMessage(m) { window.messages.push(structuredClone(m)); }}}};
  });
  await page.goto(pathToFileURL(path.join(root,'web/index.html')).href);
  const load = (song, example) => page.evaluate(data => window.receive('chart',data),
    {chart:song, duration:song.bars.at(-1).end, example});
  const last = cmd => page.evaluate(c => window.messages.filter(m => m.cmd === c).at(-1), cmd);
  const bar = n => page.locator('#paper [data-bar="' + (n-1) + '"]');
  async function check(first, end, on=true) {
    const where = 'bars ' + first + '–' + end + (on ? ' on' : ' off');
    assert.equal(await page.getAttribute('#loop','aria-pressed'),String(on),where);
    assert.equal(await page.inputValue('#loopStart'),String(first),where);
    assert.equal(await page.inputValue('#loopEnd'),String(end),where);
    assert.equal(await page.isVisible('#loopWave'),on,where);
    const marked = await page.locator('#paper [data-bar].in-loop')
      .evaluateAll(els => els.map(el => Number(el.dataset.bar)+1));
    assert.deepEqual(marked,on ? Array.from({length:end-first+1},(_,i) => first+i) : [],where);
    const range = on ? [chart.bars[first-1].start, chart.bars[end-1].end] : [];
    assert.deepEqual((await last('loop'))?.range ?? [],range,'Native range for ' + where);
  }
  async function lane(from, to=from, cancel=false, edge) {
    const hit = n => bar(n).locator('.loop-lane');
    await hit(from).evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
    const handle = edge ? hit(from).locator('[data-edge="'+edge+'"]') : hit(from);
    const a = await handle.boundingBox(), b = await hit(to).boundingBox();
    await page.mouse.move(a.x+a.width/2,a.y+a.height/2);
    await page.mouse.down();
    if (to !== from) await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:18});
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  }
  async function clickNote(n) {
    const note = bar(n).locator('g.note').first();
    await note.scrollIntoViewIfNeeded();
    const [x,y] = await note.evaluate(el => {
      const p = new DOMPoint(+el.dataset.x,+el.dataset.y).matrixTransform(el.getScreenCTM());
      return [p.x,p.y];
    });
    await page.mouse.click(x,y);
  }

  await load(chart,true);
  await check(1,1,false);
  await page.fill('#loopEnd','30');
  await page.press('#loopEnd','Enter');
  await check(1,30);
  await page.fill('#loopStart','28');
  await page.press('#loopStart','Tab');
  await check(28,30); // Bar 29 is 2/4. Use actual timestamps, not beats per bar.
  await page.click('#play');
  assert.equal((await last('play')).time,chart.bars[27].start);
  await page.click('#loop');
  await check(28,30,false);
  await page.keyboard.press('l');
  await check(28,30);
  await clickNote(30);
  await check(28,30);
  await page.keyboard.press('l');
  await check(28,30,false);
  await clickNote(1);
  await check(1,1,false);

  await lane(28,30); // Across a system boundary.
  await check(28,30);
  await lane(31,27,true);
  await check(28,30);
  await lane(29);
  await check(29,29);
  await lane(30,28);
  await check(28,30);
  await lane(28,26,false,'start');
  await check(26,30);
  await lane(30,29,false,'end');
  await check(26,29);
  await page.selectOption('#speed','.5');
  await page.click('#playLoop');
  assert.equal((await last('play')).time,chart.bars[25].start);
  const at=chart.bars[28].start+.1;
  await page.evaluate(time=>receive('time',{playing:true,time}),at);
  assert.equal(await bar(29).locator('#head').count(),1);
  const ticks=await page.evaluate(at=>{
    const canvas=document.querySelector('#wave canvas'),ctx=canvas.getContext('2d');
    const start=canvas.toDataURL(),fill=ctx.fillRect,old=document.querySelector('#head');
    let columns=0;
    ctx.fillRect=function(...args){columns++;fill.apply(this,args)};
    for(let i=1;i<=16;i++)receive('time',{playing:true,time:at+.03*i});
    const moved=old.getAttribute('transform');
    drawRow(28); // An edit can replace the current row between two time events.
    receive('time',{playing:true,time:at});
    delete ctx.fillRect;
    const head=document.querySelector('[data-bar="28"] #head');
    return {columns,restored:start===canvas.toDataURL(),
      followed:head!==old&&head?.getAttribute('transform')!==moved&&head?.isConnected};
  },at);
  assert.ok(ticks.columns<10,'Repeated time events should only repaint newly crossed waveform columns');
  assert.ok(ticks.restored&&ticks.followed,'Looping back restores the waveform and tracks the replacement row');
  assert.equal((await page.textContent('#playLoop')).trim(),'Pause loop');
  await page.click('#playLoop');
  assert.ok(await last('pause'));
  await page.evaluate(time=>receive('time',{playing:false,time}),at);
  await page.keyboard.press('Space');
  assert.equal((await last('play')).time,at,'Resume within last bar');
  await page.click('[data-do="rewind"]');
  assert.equal((await last('seek')).time,chart.bars[25].start);
  await check(26,29);
  await page.click('[data-mode="chords"]');
  await lane(37,40);
  await check(37,40);
  await lane(40);
  await check(40,40);
  await page.click('#play');
  assert.equal((await last('play')).time,chart.bars.at(-1).start);

  await load({...chart,title:'Second song',bars:chart.bars.slice(0,8)},false);
  await check(1,1,false);
  await page.click('#loop');
  await check(1,1);
  assert.equal(await last('autosave'),undefined,'Practice actions must not modify charts');

  await page.setViewportSize({width:980,height:642});
  await load(chart,true);
  await lane(5,8);
  await check(5,8);
  const overflow=await page.evaluate(()=>document.body.scrollWidth>innerWidth);
  assert.equal(overflow,false,'Loop controls fit in the minimum window');
  if(process.env.LOOP_SCREEN)await page.screenshot({path:process.env.LOOP_SCREEN});
  await clickNote(6);
  const count=async()=>page.evaluate(()=>messages.filter(m=>m.cmd==='loop').length);
  const before=await count();
  await page.keyboard.press('ArrowUp');
  await check(5,8);
  await page.click('[data-do="undo"]');
  await check(5,8);
  assert.equal(await count(),before,'Edits should not restart a loop');
  await page.selectOption('#barMeter','3');
  assert.ok(Math.abs((await last('loop')).range[1]-chart.bars[7].end+60/chart.bpm)<.001,
    'Meter edits retime the recording loop');
  await page.click('[data-do="undo"]');
  await check(5,8);
  await page.click('#wave',{position:{x:4,y:18}});
  await check(1,1,false);
  const wave=await page.locator('#wave').boundingBox();
  const seeks=()=>page.evaluate(()=>messages.filter(m=>m.cmd==='seek').length);
  const beforeDrag=await seeks();
  await page.mouse.move(wave.x+8,wave.y+18);
  await page.mouse.down();
  await page.mouse.move(wave.x+wave.width*.6,wave.y+18,{steps:24});
  assert.equal(await seeks(),beforeDrag,'Waveform drag should only preview');
  await page.mouse.up();
  assert.equal(await seeks(),beforeDrag+1,'One seek per completed gesture');
  assert.ok(Math.abs((await last('seek')).time/chart.bars.at(-1).end-.6)<.005);
  await page.evaluate(data=>receive('chart',{chart:data,duration:0}),chart);
  assert.equal(await page.isEnabled('#loop'),true,'Written bars can loop without an audio file');
  assert.equal(await page.isDisabled('#playLoop'),true,'Recording playback still requires a file');
  await page.click('#loop');
  await page.click('#playNotation');
  assert.equal((await last('notationPlay')).part.loop,true);
  assert.equal(await page.isVisible('#loopWave'),false);
  await page.click('#playNotation');
  await page.click('[data-do=layout]');
  assert.equal(await page.isDisabled('#loop'),true,'Print controls are for recordings only');
  assert.equal(await last('log'),undefined);
  assert.deepEqual(errors,[]);
}

(async () => {
  const browser = await chromium.launch({executablePath:executablePath(),headless:true,args:['--mute-audio']});
  try {
    await run(await browser.newPage({viewport:{width:1680,height:1040}}));
    console.log('Practice loop gestures, fields, playback boundaries and reset passed');
  } finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode = 1;});
