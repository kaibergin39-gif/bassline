// Run node tests/browser.cjs. Optional BASSLINE_URL, NODE_PATH and CHROMIUM_EXECUTABLE_PATH.
// Uses a new, temporary browser context and the real browser app, without a WK bridge.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '..');
const demoWav = path.join(root, 'examples/Practice Groove.wav');
const url = process.env.BASSLINE_URL || pathToFileURL(path.join(root,'web/index.html')).href;

function executablePath() {
  if (process.env.CHROMIUM_EXECUTABLE_PATH) return process.env.CHROMIUM_EXECUTABLE_PATH;
  if (fs.existsSync(chromium.executablePath())) return undefined;
  const dir = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(dir)) return undefined;
  return fs.readdirSync(dir).filter(name => name.startsWith('chromium_headless_shell-'))
    .sort().reverse().map(name => path.join(dir,name,'chrome-mac/headless_shell'))
    .find(file => fs.existsSync(file));
}

// Render the browser's real Web Audio graph to memory. Deliberately make a
// full-scale loop cut, scrub twice inside a single fade, and pause mid-note.
async function checkPlaybackEdges(browser) {
  const page=await browser.newPage();
  await page.addScriptTag({path:path.join(root,'web/playback.js')});
  const {jump,peak,tail,at,near}=await page.evaluate(async()=>{
    const sr=48000;
    let device;
    window.AudioContext=class extends OfflineAudioContext {
      constructor(){super(1,sr*.7,sr);device=this}
      // The test drives rendering and resumes each suspended block explicitly.
      resume(){return Promise.resolve()}
    };
    const player=createBrowserPlayback((event,msg)=>{if(event==='error')throw Error(msg)});
    const input=new AudioBuffer({numberOfChannels:1,length:sr,sampleRate:sr});
    const data=input.getChannelData(0);
    for(let i=0;i<sr*.2;i++) data[i]=1-2*i/(sr*.2-1);
    await player.load({},input);
    player.loop([0,.2]);
    player.play();
    const changes=[[171,()=>player.seek(.14)],[172,()=>player.seek(.03)],[221,()=>player.pause()]];
    const pauses=changes.map(([block])=>device.suspend(block*128/sr));
    const output=device.startRendering();
    for(let i=0;i<changes.length;i++){
      await pauses[i];
      changes[i][1]();
      await OfflineAudioContext.prototype.resume.call(device);
    }
    const pcm=(await output).getChannelData(0);
    let jump=0,peak=0,tail=0,at=0;
    for(let i=0;i<pcm.length;i++){
      const step=Math.abs(pcm[i]-(pcm[i-1]||0));
      if(step>jump){jump=step;at=i}
      peak=Math.max(peak,Math.abs(pcm[i]));
      if(i>=sr*.6)tail=Math.max(tail,Math.abs(pcm[i]));
    }
    return {jump,peak,tail,at,near:Array.from(pcm.slice(at-4,at+5))};
  });
  await page.close();
  assert.ok(jump<.02 && peak>.7 && peak<=.801 && tail===0, JSON.stringify({jump,peak,tail,at,near}));
  console.log('Offline browser loop, scrub and release passed', {jump,peak,tail});
}

async function practice(page) {
  if (await page.isVisible('#link')) {
    const {protocol,hostname} = new URL(page.url());
    const local = protocol === 'file:' || ['localhost','127.0.0.1','[::1]'].includes(hostname);
    if (!local || !fs.existsSync(demoWav)) {
      console.warn('Skipping playback. Run python3 setup/generate_demo.py and test a local URL for demo playback.');
      return;
    }
    const chooser = page.waitForEvent('filechooser');
    await page.click('#link');
    await (await chooser).setFiles(demoWav);
  }
  await page.waitForSelector('#playLoop:enabled');
  await page.click('#paper [data-bar="28"] .loop-lane');
  assert.equal(await page.inputValue('#loopStart'),'29');
  assert.equal(await page.inputValue('#loopEnd'),'29');
  assert.equal(await page.getAttribute('#loop','aria-pressed'),'true');
  await page.click('#playLoop');
  // Watch the engraved playhead cross the last third of this 2/4 bar, wrap,
  // then move forward again. No synthetic time events or fixed playback sleeps.
  for (const [low,high] of [[.67,1],[0,.32],[.4,.95]]) {
    await page.waitForFunction(([low,high]) => {
      const head = document.querySelector('#paper [data-bar="28"] #head');
      if (!head) return false;
      const {from,to} = head.parentNode.dataset;
      const fraction = (head.transform.baseVal.getItem(0).matrix.e - from) / (to - from);
      return fraction >= low && fraction <= high;
    },[low,high]);
  }
  await page.click('#playLoop');
  await page.waitForSelector('#play[data-icon="play"]');
  assert.equal(await page.locator('#head').count(),0);
  await page.click('#loop');
  console.log('Recording playback, loop wrap and pause passed');
}

async function run(page,entry) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(10000);
  const ready = () => page.waitForFunction(() => document.querySelectorAll('#paper [data-bar]').length === 40);
  const selectNote = async () => {
    const note = page.locator('#paper [data-bar="0"] g.note[data-at="0"]');
    await note.scrollIntoViewIfNeeded();
    const [x,y] = await note.evaluate(el => {
      const p = new DOMPoint(+el.dataset.x,+el.dataset.y).matrixTransform(el.getScreenCTM());
      return [p.x,p.y];
    });
    await page.mouse.click(x,y);
    assert.equal(await page.textContent('#barName'),'Bar 1');
  };
  await page.goto(entry);
  await page.uncheck('#dashboard .launch input');
  await page.click('#dashboard [data-action=example]');
  await ready();
  if(entry.endsWith('/Bassline.html'))assert.ok(await page.isEnabled('#playLoop'),'Bundled audio missing');
  await practice(page);
  const linked=await page.isEnabled('#playLoop');
  await selectNote();
  assert.equal(await page.inputValue('#pitch'),'37');
  await page.click('[data-do="raise"]');
  assert.equal(await page.inputValue('#pitch'),'38');
  const pending = page.waitForEvent('download');
  await page.click('[data-do="save"]');
  const file = await pending;
  assert.match(file.suggestedFilename(),/\.basschart$/i);
  const saved = JSON.parse(fs.readFileSync(await file.path(),'utf8'));
  assert.equal(saved.bars[0].notes[0].midi,38);
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Saved in this browser');
  await page.reload();
  await ready();
  assert.equal(await page.isEnabled('#playLoop'),linked,'Recording restored along with the chart');
  await selectNote();
  assert.equal(await page.inputValue('#pitch'),'38','Edited pitch should persist after reloading');
  assert.deepEqual(errors,[]);
  console.log('Browser chart loading, editing, download and persistence passed');
}

(async () => {
  const browser = await chromium.launch({executablePath:executablePath(),headless:true,args:['--mute-audio']});
  try {
    await checkPlaybackEdges(browser);
    const entries=[url],standalone=path.join(root,'Bassline.html');
    if(!process.env.BASSLINE_URL&&fs.existsSync(standalone))entries.push(pathToFileURL(standalone).href);
    for(const entry of entries){
      const page=await browser.newPage({viewport:{width:1680,height:1040},acceptDownloads:true});
      await run(page,entry);
      await page.close();
    }
  }
  finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode = 1;});
