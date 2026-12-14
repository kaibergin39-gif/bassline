// Run node tests/studio.cjs after installing the base model and packaging the HTML.
// Uses a new, temporary browser context and the real browser app, without a WK bridge.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '..');

function executablePath() {
  if (process.env.CHROMIUM_EXECUTABLE_PATH) return process.env.CHROMIUM_EXECUTABLE_PATH;
  if (fs.existsSync(chromium.executablePath())) return undefined;
  const dir = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(dir)) return undefined;
  return fs.readdirSync(dir).filter(name => name.startsWith('chromium_headless_shell-'))
    .sort().reverse().map(name => path.join(dir,name,'chrome-mac/headless_shell'))
    .find(file => fs.existsSync(file));
}

const {spawn}=require('node:child_process');
const {once}=require('node:events');
async function exercise(page,entry,limited){
  const errors=[];
  page.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
  page.on('request',req=>assert.ok(/^(file:|data:|blob:|http:\/\/127\.0\.0\.1:)/.test(req.url())));
  const click=key=>page.click('[data-do="'+key+'"]');
  const ready=()=>page.waitForSelector('body:not([inert]):has(#paper .note) #playLoop:enabled');
  const capture=async name=>{
    if(process.env.STUDIO_SNAPSHOTS&&!limited)
      await page.locator('#modal').screenshot({path:path.join(root,'tmp',name+'.png')})
  };
  let noteModel='bassline';
  page.setDefaultTimeout(60000);
  await page.goto(entry);
  await page.uncheck('#dashboard .launch input');
  await page.click('#dashboard [data-action=example]');
  await ready();
  if(!limited){
    await click('import');
    await page.waitForSelector('[name=separator] option[value=umx_refined]:enabled',{state:'attached'});
    if(await page.locator('[name=noteModel] option[value=basicpitch]:enabled').count())noteModel='basicpitch';
    assert.equal(await page.locator('[name=noteModel] option[value=mirelo]').count(),0);
    assert.equal(await page.locator('option[value=klangio]').count(),0);
    for(const m of ['tsumugi','crepe','expert','muscriptor_large']){
      assert.equal(await page.locator('[name=noteModel] option[value='+m+']').count(),1)
    }
    await page.click('[data-profile=Expert]');
    assert.equal(await page.inputValue('[name=noteModel]'),'expert');
    assert.match(await page.textContent('#presetHelp'),/Tsumugi Bass v2/);
    await capture('engines');
    await page.click('[data-profile=Maximum]');
    if(noteModel==='basicpitch')assert.equal(await page.inputValue('[name=noteModel]'),'consensus');
    for (const profile of ['Studio','Maximum']) {
      await page.click('[data-profile='+profile+']');
      const label=await page.textContent('[name=separator] option:checked');
      assert.ok((await page.textContent('#presetHelp')).includes('isolated '+label+' track'));
      if(await page.locator('[name=noteModel] option[value=muscriptor]:enabled').count()){
        await page.selectOption('[name=noteModel]','muscriptor');
        assert.ok((await page.textContent('#presetHelp')).includes('isolated '+label+' track'));
      }
    }
    await page.selectOption('[name=separator]','direct');
    assert.match(await page.textContent('#presetHelp'),/Separation is skipped/);
    await page.click('[data-profile=Quick]');
    assert.equal(await page.inputValue('[name=noteModel]'),'bassline');
    await page.click('#engines [data-do=close]');
  }
  await page.fill('#loopEnd','4');await page.press('#loopEnd','Enter');
  await page.selectOption('#speed','.75');
  await click('journal');
  await page.selectOption('#journal [name=status]','Practising');
  await page.fill('#journal textarea','Check the octave on the & of beat two.');
  await page.fill('#journal input[name=name]','Intro');
  await page.click('#bookmark');
  await capture('journal');
  await page.click('#journal .primary');
  await page.waitForSelector('#modal:not([open])',{state:'attached'});
  await page.reload();await ready();
  assert.equal(await page.inputValue('#loopStart'),'1');assert.equal(await page.inputValue('#loopEnd'),'4');
  assert.equal(await page.inputValue('#speed'),'.75');
  assert.equal(await page.getAttribute('#loop','aria-pressed'),'true');
  await click('loop');
  await page.selectOption('#speed','1');
  await click('journal');
  assert.equal(await page.inputValue('#journal [name=status]'),'Practising');
  assert.match(await page.inputValue('#journal textarea'),/octave/);
  await page.click('#bookmarks [data-loop="0"]');
  assert.equal(await page.inputValue('#speed'),'.75');
  assert.equal(await page.getAttribute('#loop','aria-pressed'),'true');
  await click('raise');
  const original=await page.evaluate(()=>JSON.stringify(doc.bars));
  await click('compare');
  if(!limited){
    await page.click('#adviser');
    assert.ok(await page.isDisabled('#reviewSend'));
    await page.click('#modal [data-do=compare]');
    await page.selectOption('#models [name=noteModel]',noteModel);
    await page.selectOption('#models [name=separator]','umx_refined');
    await capture('selection');
  }
  assert.equal(await page.inputValue('#engines [name=first]'),'1');
  assert.equal(await page.inputValue('#engines [name=last]'),'4');
  await page.click('#engines .primary');
  await page.waitForSelector('#takes, #modal[open] h2:not(#stage):only-of-type + p + footer');
  if(!await page.locator('#takes').count())throw Error(await page.textContent('#modal'));
  await page.waitForSelector('#takeA .note');
  await page.click('[data-hear=A]');await page.click('[data-hear=B]');
  await page.click('[data-listen=bass]');
  await page.waitForFunction(()=>playing&&solo);
  await page.click('[data-listen=mix]');
  await page.waitForFunction(()=>playing&&!solo);
  await page.click('[data-listen=mix]');
  await page.click('#diffs label:first-child');
  await capture('compare');
  await page.click('#takeSelected');
  const updated=await page.evaluate(()=>JSON.stringify(doc.bars));
  assert.notEqual(updated,original);
  assert.deepEqual(JSON.parse(updated).filter((_,i)=>i!==0),JSON.parse(original).filter((_,i)=>i!==0));
  await click('undo');
  assert.equal(await page.evaluate(()=>JSON.stringify(doc.bars)),original);
  assert.equal(await page.inputValue('#loopEnd'),'4');
  assert.equal(await page.inputValue('#speed'),'.75');
  assert.equal(await page.getAttribute('#loop','aria-pressed'),'true');
  await click('compare');
  if(!limited)assert.equal(await page.inputValue('[name=noteModel]'),noteModel);
  await page.click('#engines .primary');
  await page.waitForSelector('#takes');
  await page.click('#takeAll');
  await click('undo');
  assert.equal(await page.evaluate(()=>JSON.stringify(doc.bars)),original);
  if(!limited){
    await page.selectOption('#soloEngine','umx_refined');
    await page.waitForFunction(()=>solo);
    if(process.env.BASSLINE_TEST_NOTES?.split(',').includes('muscriptor')){
      await click('compare');
      await page.selectOption('[name=noteModel]','muscriptor');
      const request=page.waitForRequest(r=>r.url().endsWith('/api/analyze'));
      await page.click('#engines .primary');
      const headers=(await request).headers();
      assert.equal(headers['x-bassline-name'],'bass.wav','Re-use the isolated recording for comparison');
      assert.ok(JSON.parse(headers['x-bassline-options']).direct);
      await page.waitForSelector('#takeB .note',{timeout:60000});
      await page.click('#takes [data-do=close]');
      assert.equal(await page.evaluate(()=>JSON.stringify(doc.bars)),original);
    }
    await page.selectOption('#soloEngine','umx');
    await page.waitForFunction(()=>solo&&!busy);
    for(const action of ['analyze','compare']){
      await click(action);
      assert.equal(await page.inputValue('[name=separator]'),'umx','Follow the active solo track');
      await page.click('#engines [data-do=close]');
    }
    await page.selectOption('#soloEngine','umx_refined');
    await page.waitForFunction(()=>solo&&!busy);
    await click('source');
    await page.waitForFunction(()=>!solo);
    await click('analyze');
    assert.equal(await page.inputValue('#engines [name=key]'),'E');
    await page.click('#engines [data-profile=Quick]');
    await page.click('#engines .primary');
    await page.waitForFunction(()=>doc.engines?.noteModel==='bassline'&&!busy);
    assert.equal(await page.evaluate(()=>doc.key),'E');
    await click('library');
    await page.waitForSelector('#dashboard .librow:nth-child(2)');
    assert.match(await page.textContent('#dashboard .rows'),/Practising/);
    await page.locator('#dashboard .librow').filter({hasText:'Practising'}).first().locator('.nameBtn').click();
    await page.click('#dashboard .detail [data-action=load]');
    await page.waitForSelector('#modal:not([open])',{state:'attached'});
    await page.waitForFunction(()=>practice.enabled);
    assert.equal(await page.inputValue('#soloEngine'),'umx_refined');
    assert.equal(await page.evaluate(()=>JSON.stringify(doc.bars)),original)
  }
  assert.deepEqual(errors,[]);
  console.log((limited?'Standalone':'Local engine')+' · practice log, restored speed and range, A/B listening, one edit, whole loop and undo passed');
}
(async()=>{
  const server=spawn(path.join(root,'.venv/bin/python3'),['-B','browser/server.py','--no-open','--port','0'],
    {cwd:root,env:{...process.env,BASSLINE_ENABLE_REVIEW:'0',OPENAI_API_KEY:'',MIRELO_API_KEY:''}});
  server.stderr.on('data',d=>console.error(String(d)));
  let browser,page;
  try {
    const origin=String((await once(server.stdout,'data'))[0]).match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
    browser=await chromium.launch({executablePath:executablePath(),headless:true,args:['--mute-audio']});
    for(const entry of [origin,pathToFileURL(path.join(root,'Bassline.html')).href]){
      page=await browser.newPage({viewport:{width:1360,height:880}});
      await exercise(page,entry,entry.startsWith('file:'));
      await page.close()
    }
  } catch(e) {
    if(page&&!page.isClosed())console.error((await page.textContent('#modal')).slice(0,800));
    throw e
  } finally {server.kill();await browser?.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
