// Exercise the real browser download. All source measures are generated here.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

async function pixels(page,download){
  assert.match(download.suggestedFilename(),/\.png$/i);
  const chunks=[];
  for await(const chunk of await download.createReadStream())chunks.push(chunk);
  const bytes=Buffer.concat(chunks);
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  const image=await page.evaluate(async encoded=>{
    const data=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    const bitmap=await createImageBitmap(new Blob([data],{type:'image/png'}));
    const {width,height}=bitmap;
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(bitmap,0,0);bitmap.close();
    const rgba=ctx.getImageData(0,0,width,height).data;
    let left=width,right=0,top=height,bottom=0,ink=0,hash=0;
    for(let i=0;i<rgba.length;i+=4){
      const shade=rgba[i];
      if(rgba[i+3]!==255||shade!==rgba[i+1]||shade!==rgba[i+2]){
        throw Error('Expected white paper and grayscale ink without editor highlights');
      }
      if(shade>245)continue;
      const x=(i/4)%width,y=Math.floor(i/(4*width));
      left=Math.min(x,left);right=Math.max(x,right);
      top=Math.min(y,top);bottom=Math.max(y,bottom);
      if(shade<96)ink++;
      hash=Math.imul(hash^i^shade,16777619);
    }
    return {width,height,ink,hash,margins:[left,width-1-right,top,height-1-bottom]};
  },bytes.toString('base64'));
  assert.ok(image.ink>100,'The PNG contains printed music');
  assert.ok(image.margins.every(m=>m>1),'All four edges need whitespace');
  assert.ok(image.margins.every(m=>m<Math.max(image.width,image.height)/4),'No blank page-sized gutters');
  return image;
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--mute-audio']});
  try{
    const page=await browser.newPage({viewport:{width:1360,height:880},acceptDownloads:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../web/index.html')).href);
    await page.waitForFunction(()=>!document.body.inert&&doc?.bars?.length);
    const button=page.locator('#exportSelection');
    const choose=(i,extend=false)=>page.locator('#layoutPages [data-bar="'+i+'"] .bar-bg')
      .click({position:{x:12,y:4},force:true,modifiers:extend?['Shift']:[]});
    const state=()=>page.evaluate(()=>JSON.stringify({doc,undos,redos,mode,selection:layoutEditor.selection()}));
    async function capture(first,last=first){
      const selection=await page.evaluate(()=>layoutEditor.selection());
      assert.deepEqual([selection.first,selection.last],[first,last]);
      const before=await state();
      const [download]=await Promise.all([page.waitForEvent('download'),button.click()]);
      const result=await pixels(page,download);
      assert.equal(await state(),before,'Export leaves the music, selection and undo history intact');
      return result;
    }
    async function load(extra){
      await page.evaluate(extra=>{
        const bars=Array.from({length:12},(_,i)=>({
          beats:4,start:i*2,end:i*2+2,
          notes:[{at:0,len:5,midi:33},{at:8,len:4,midi:38},{at:13,len:3,midi:41}],
          chords:[{at:0,name:'Am7'},{at:8,name:'D7'}]
        }));
        const chart={title:'Generated practice bars',beats:4,bpm:120,key:'F',bars};
        chart.printLayout=printScore.blank(chart);
        const entries=chart.printLayout.entries;
        entries[7].break='page';
        Object.assign(entries[1],extra);
        window.receive('chart',{chart,duration:0,test:true});
      },extra);
      assert.ok(!await button.isVisible(),'Selection export belongs to Print layout');
      await page.click('[data-do=layout]');
      await choose(1);
    }
    await load({});
    const single=await capture(1);
    assert.ok(single.width>single.height,'One ordinary measure should be a strip');
    await page.selectOption('#layoutZoom','75');
    assert.deepEqual(await capture(1),single,'The output is independent of preview zoom');
    await choose(2);await choose(1,true);
    const pair=await capture(1,2);
    assert.ok(pair.width>single.width,'A second bar extends the staff');
    await choose(2);await choose(8,true);
    const across=await capture(2,8);
    assert.ok(across.ink>pair.ink*2,'A passage crossing a page includes the later systems');
    const directions={section:{text:'Bridge & ending',bold:true},cue:{text:'Lightly'},
      notes:[{text:'Look up\nfor the cue',italic:true}]};
    await load(directions);
    const annotated=await capture(1);
    assert.ok(annotated.height>single.height&&annotated.ink>single.ink,'Selected directions and text fit');
    await choose(2);await choose(8,true);
    assert.deepEqual(await capture(2,8),across,'Labels outside the selected bars are excluded');
    await load({notes:[{text:'Wait for the cue',size:18,bold:true,underline:true,
      free:true,x:235,y:45,page:0}]});
    const moved=await capture(1);
    assert.ok(moved.width>single.width&&moved.height>single.height&&moved.ink>single.ink,
      'A label dragged above and to the left of the selected measure extends the crop');
    await load({width:155});
    assert.ok((await capture(1)).width>single.width,'Bar width follows the print arrangement');
    await load({chords:[{at:0,name:'Bbmaj7/F'}]});
    assert.notEqual((await capture(1)).hash,single.hash,'Print-only chord edits reach the PNG');
    await load({...directions,repeatStart:true,ending:'1'});
    const marked=await capture(1);
    assert.ok(marked.height>annotated.height,'The first ending has room above the music');
    const show=async value=>{
      await page.click('#layoutEditor [data-action=pageTab]');
      await page.selectOption('#layoutEditor [data-field=mode]',value);
      await choose(1);
      return capture(1);
    };
    const bass=await show('bass'),chords=await show('chords');
    assert.notEqual(bass.hash,marked.hash,'Removing the chords changes the image');
    assert.notEqual(chords.hash,bass.hash,'Chords-only mode replaces the staff');
    assert.deepEqual(errors,[]);
    console.log('Selected PNG bars, margins, annotations, print modes, zoom, page breaks and undo history passed');
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
