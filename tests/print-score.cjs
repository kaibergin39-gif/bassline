// Run with node tests/print-score.cjs. No browser or user chart required.
'use strict';
const assert = require('node:assert/strict');
global.window = global;
require('../web/score.js');

const bar = {
  beats:4, section:'My section', cue:'My cue',
  chords:[{at:0,name:'B♭'}, {at:8,name:'C♯m7'}],
  notes:[28,31,34,38,43,41,38,31].map((midi,i) =>
    ({midi,at:i*2,len:2,review:true,confidence:'uncertain'}))
};
const row = [bar,bar,bar,bar];
const count = (svg,cls) => svg.split('class="'+cls+'"').length-1;
function system(printBars,options={},bars=row) {
  let bounds;
  const svg = drawSystem(bars,{printBars,last:true,interactive:true,...options,onBounds:b=>bounds=b});
  assert.match(svg,/viewBox="0 0 1080 145"[^>]+ color="black"/);
  assert.doesNotMatch(svg,/NaN|undefined|Infinity|My section|My cue|data-review|data-confidence|loop-lane/);
  for (const [_,face] of svg.matchAll(/font-family="([^"]*)"/g)) assert.equal(face,'Times New Roman');
  assert.equal(bounds.length,bars.length);
  assert.equal(bounds[0].left,1);
  assert.ok(Math.abs(bounds.at(-1).right-1079)<1e-8);
  const grid = [...svg.matchAll(/data-grid="([^"]*)"/g)].map(m=>m[1].split(',').map(Number));
  let scale;
  bounds.forEach(({left,right,top,bottom,fixed,weight},i)=>{
    if (i) assert.equal(left,bounds[i-1].right);
    assert.ok(0<top && top<bottom && bottom<145);
    assert.ok(weight>0 && fixed>0 && fixed<right-left);
    scale ??= (right-left-fixed)/weight;
    assert.ok(Math.abs((right-left-fixed)/weight-scale)<1e-8);
    assert.ok(grid[i][0]>left && grid[i].at(-1)<right);
    assert.ok(grid[i].every((x,j)=>!j || x>grid[i][j-1]));
  });
  return {svg,bounds,grid};
}

const marks = [{repeatStart:true,repeatEnd:true},{repeatStart:true},{double:true},{}];
for (const mode of ['bass','chords','both']) {
  const {svg,bounds,grid} = system(marks,{mode,key:'F',chordSize:30});
  assert.equal(count(svg,'measure-number'),4);
  assert.equal(count(svg,'repeat-start'),2);
  assert.equal(count(svg,'repeat-end'),1);
  assert.equal(count(svg,'double-bar'),1);
  assert.equal(count(svg,'final-bar'),1);
  assert.equal(count(svg,'note'),mode==='chords'?0:32);
  assert.equal(count(svg,'chord'),mode==='bass'?0:8);
  if (mode!=='bass') {
    assert.match(svg,/class="chord"[^>]+font-size="30"[^>]*>Bb</);
    assert.match(svg,/>C#m7</);
  }
  // Opposing repeat signs share the heavy line with dots on either side.
  const groups = [...svg.matchAll(/<g class="repeat-(?:start|end)">(.*?)<\/g>/g)];
  const edges = groups.map(([,group])=>{
    const dots = [...group.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)"/g)];
    assert.equal(dots.length,2);
    assert.equal(dots[0][1],dots[1][1]);
    const {top,bottom} = bounds[0];
    assert.ok(Math.abs(+dots[0][2]-(top+(bottom-top)*3/8))<.01);
    assert.ok(Math.abs(+dots[1][2]-(top+(bottom-top)*5/8))<.01);
    return +dots[0][1];
  });
  assert.equal(groups.map(([,s])=>s).join('').match(/<path /g).length,5);
  assert.ok(edges[0]<grid[0][0]);
  assert.ok(grid[0].at(-1)<edges[1] && edges[1]<bounds[0].right);
  assert.ok(bounds[1].left<edges[2] && edges[2]<grid[1][0]);
}
const finalRepeat = system([{repeatEnd:true}],{numbers:false},[bar]).svg;
assert.equal(count(finalRepeat,'repeat-end'),1);
assert.doesNotMatch(finalRepeat,/measure-number|final-bar/);

// Dragging a divider exchanges flexible space between neighbors only.
const base = system([]).bounds;
const moved = system([{}, {width:125}, {width:75}]).bounds;
assert.ok(moved[1].right>base[1].right);
assert.equal(moved[0].right,base[0].right);
assert.equal(moved[2].right,base[2].right);
assert.equal(moved[1].weight/base[1].weight,1.25);
assert.equal(moved[2].weight/base[2].weight,.75);
assert.deepEqual(system([{width:-2},{width:600}]).bounds,system([{width:50},{width:200}]).bounds);

// A crowded system with changing meters must retain positive spacing.
const dense = Array.from({length:8},(_,i)=>({
  ...bar, beats:7+i%2,
  notes:Array.from({length:(7+i%2)*4},(_,at)=>({midi:45+at%10,at,len:1}))
}));
system(dense.map((_,i)=>({width:i%2?50:200,repeatStart:true,repeatEnd:true})),
       {start:1002,key:'C#',prevBeats:4},dense);
const hostile = {...bar,chords:[{name:'<script> &',at:0}]};
const escaped = system([{width:'"><img>'}],{chordSize:'"><img>'},[hostile]).svg;
assert.doesNotMatch(escaped,/<script>|<img>/);
assert.match(escaped,/&lt;script&gt; &amp;/);

// Print-only settings must leave interactive editing intact.
const editor = drawSystem(row,{interactive:true});
assert.match(editor,/loop-lane/);
assert.match(editor,/My section/);
assert.match(editor,/data-confidence="uncertain"/);
assert.doesNotMatch(editor,/Times New Roman|repeat-start/);
console.log('Print engraving checks passed');
