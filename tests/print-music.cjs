// Run with node tests/print-music.cjs. Use real engraving with fixed text metrics.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
global.window=global;
global.document={createElement:()=>({getContext:()=>({measureText:s=>({width:s.length*10})})})};
global.clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
global.esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
require('../web/score.js');
const engine=fs.readFileSync(path.join(__dirname,'../web/print.js'),'utf8');
const {blank,clean,barFor,sourceEdit,render,printLayout}=
  vm.runInThisContext(engine+'\n;({...printScore,printLayout})');
const chart={title:'Practice',key:'A',beats:4,bpm:120,bars:[
  {beats:4,section:'Intro',cue:'Soft',notes:[{at:0,midi:33,len:8},{at:8,midi:40,len:8}],chords:[{at:0,name:'A'}]},
  {beats:4,section:'Verse',cue:'',notes:[{at:2,midi:30,len:14}],chords:[]}
]};
const practice=JSON.stringify(chart.bars);
const l=chart.printLayout=blank(chart);
l.entries=[
  {source:0,bass:[],chords:[],section:{text:'Break'},notes:[{text:'Rest here'}]},
  {source:null,beats:3,cue:{text:'Watch'}},
  {source:0,bass:[{at:8,midi:40,len:8}],chords:[{at:6,name:'Bb7/G'}]},
  {source:1}
];
l.perRow=1;
clean(chart);
const entries=chart.printLayout.entries;
assert.equal(entries.length,4);
assert.deepEqual(barFor(chart,entries[0]),{beats:4,notes:[],chords:[],section:'Break',cue:'Soft'});
assert.deepEqual(barFor(chart,entries[1]),{beats:3,notes:[],chords:[],section:'',cue:'Watch'});
assert.deepEqual(barFor(chart,entries[2]).notes,[{at:8,midi:40,len:8}]);
assert.deepEqual(barFor(chart,entries[2]).chords,[{at:6,name:'Bb7/G'}]);
assert.deepEqual(barFor(chart,entries[3]),chart.bars[1]);
assert.equal(JSON.stringify(chart.bars),practice);
for(const mode of ['both','bass','chords']){
  const preview=render(chart,chart.printLayout,mode,true);
  const score=preview.sheets.join('');
  global.doc=chart;global.mode=mode;
  const pdf=printLayout();
  assert.equal(pdf.pages,preview.sheets.length);
  for(const s of render(chart,chart.printLayout,mode).sheets)assert.ok(pdf.html.includes(s));
  assert.match(score,/Rest here/);
  assert.match(score,/Watch/);
  assert.doesNotMatch(score,/NaN|undefined|Infinity/);
  assert.equal((score.match(/class="note"/g)||[]).length,mode==='chords'?0:2);
  assert.equal(score.includes('Bb7/G'),mode!=='bass');
  if(mode!=='bass')assert.match(score,/data-chord="0" data-at="6"/);
  // Two linked bars and the standalone 3/4 bar have different grid lengths.
  assert.deepEqual([...score.matchAll(/data-grid="([^"]+)"/g)].map(g=>g[1].split(',').length),[17,13,17,17]);
}
assert.equal(JSON.stringify(chart.bars),practice);
const saved=JSON.parse(JSON.stringify(chart));
clean(saved);
assert.deepEqual(saved,chart);
const detached={source:null,beats:4};
const order={entries:[detached,{source:0},{source:0},{source:1}]};
sourceEdit(order,0,true);
assert.deepEqual(order.entries.map(e=>e.source),[null,0,1,1,2]);
sourceEdit(order,1,false);
assert.deepEqual(order.entries.map(e=>e.source),[null,0,1]);
assert.equal(detached.source,null);

// Imported print data must stay bounded, sorted and inert, including after
// a later meter reduction in the practice editor.
const malformed={bars:chart.bars,printLayout:{version:1,entries:[
  null,{source:10},{source:null,beats:0},{source:null,beats:9},{source:null,beats:'4'},
  {source:0,bass:[null,{at:0,midi:28,len:80},{at:0,midi:40,len:1},{at:4,midi:35,len:5},
    {at:12,midi:42,len:16},{at:13,midi:-10,len:1},{at:'11',midi:38,len:1},{at:16,midi:32,len:1}],
   chords:[null,{at:15,name:'Z'.repeat(100)},{at:16,name:'B'},{at:2,name:' <x> & '},
     {at:2,name:'B'},{at:4,name:'   '},{at:3,name:42}]}
]}};
clean(malformed);
assert.equal(malformed.printLayout.entries.length,1);
const [e]=malformed.printLayout.entries;
assert.deepEqual(e.bass,[{at:0,midi:28,len:4},{at:4,midi:35,len:5},{at:12,midi:42,len:4}]);
assert.deepEqual(e.chords,[{at:2,name:'<x> &'},{at:15,name:'Z'.repeat(64)}]);
const safe=render(chart,malformed.printLayout,'both').sheets[0];
assert.match(safe,/&lt;x&gt; &amp;/);
assert.doesNotMatch(safe,/<x>/);
const short=barFor({bars:[{...chart.bars[0],beats:2}]},e);
assert.deepEqual(short.notes,[{at:0,midi:28,len:4},{at:4,midi:35,len:4}]);
assert.deepEqual(short.chords,[{at:2,name:'<x> &'}]);
console.log('Print-only notes, chords, inserted measures, linked timing and reload checks passed');
