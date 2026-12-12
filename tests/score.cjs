// Run with node tests/score.cjs. The renderer is otherwise independent of Node.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
global.window = global;
require('../web/score.js');

const icons = [16,8,4,2,1,'dot','rest'].map(noteIcon);
assert.equal(new Set(icons).size,icons.length);
for (const icon of icons) {
  assert.match(icon,/^<svg [^>]+viewBox="0 0 24 24"[^>]+fill="currentColor"/);
  assert.doesNotMatch(icon,/NaN|undefined|Infinity/);
}

const example = JSON.parse(fs.readFileSync(path.join(__dirname, '../examples/Practice Groove.basschart')));
const count = (svg, attr) => svg.split(' '+attr+'="').length-1;
const data = tag => Object.fromEntries(Array.from(tag.matchAll(/data-(\w+)="([^"]*)"/g), ([,key,value]) => [key,value]));
function check(bars, options={}) {
  const svg = drawSystem(bars, options);
  assert.match(svg, /^<svg [^>]+viewBox="0 0 1080 145"/);
  assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
  assert.equal(count(svg,'data-bar'), bars.length);
  assert.equal(count(svg,'data-note'), options.mode === 'chords' ? 0 : bars.flatMap(b => b.notes).length);
  assert.equal(count(svg,'data-chord'), options.mode === 'bass' ? 0 : bars.flatMap(b => b.chords).length);
  assert.equal(svg.split('<g ').length,svg.split('</g>').length);
  const [header,...measures] = svg.split(/(?=<g data-bar=")/);
  const {mid,space} = data(header);
  assert.ok(+mid > 0 && +space > 0);
  measures.forEach((measure,i) => {
    const meta = data(measure.split('>',1)[0]), grid = meta.grid.split(',').map(Number);
    assert.equal(grid.length,bars[i].beats * 4 + 1);
    assert.equal(grid[0],+meta.from);
    assert.equal(grid.at(-1),+meta.to);
    assert.ok(grid.every((x,j) => j === 0 || x > grid[j-1]));
    for (const [tag] of measure.matchAll(/<g class="note"[^>]*>/g)) {
      const {note,step,at,x,y} = data(tag);
      const source = bars[i].notes[note];
      assert.equal(+at,source.at);
      assert.equal(+step,staffPitch.step(source.midi,options.key));
      assert.equal(+x,grid[source.at]);
      assert.ok(Math.abs(+y - (+mid - step*space/2)) <= .00501);
    }
  });
  return svg;
}

// Written staff position follows the letter and octave, including spellings
// that cross a MIDI octave boundary. Chromatic notes can share a position.
for (const [key,midi,step,name] of [
  ['C',38,0,'D2'], ['C',28,-6,'E1'], ['C♭',35,-1,'C♭2'], ['C#',36,-2,'B♯1'],
  ['F♯',41,1,'E♯2'], ['E',41,2,'F2'], ['E',42,2,'F♯2'], ['F',34,-2,'B♭1'],
  ['Ebm',40,1,'E2'], ['Am',37,-1,'C♯2'], ['Dm',37,0,'D♭2']
]) {
  assert.equal(staffPitch.step(midi,key),step);
  assert.equal(staffPitch.name(midi,key),name);
}
assert.equal(staffPitch.midi(2,'E'),42);
assert.equal(staffPitch.midi(2,'C'),41);
const keys = 'Cb Gb Db Ab Eb Bb F C G D A E B F# C# Abm Ebm Bbm Fm Cm Gm Dm Am Em Bm F#m C#m G#m D#m A#m';
for (const key of keys.split(' ')) {
  for (let step=-20;step<=24;step++) {
    assert.equal(staffPitch.step(staffPitch.midi(step,key),key),step);
  }
}

for (const mode of ['both','bass','chords']) {
  for (let start=0; start<example.bars.length; start+=4) {
    const bars = example.bars.slice(start,start+4);
    check(bars, {mode, start, key:example.key, prevBeats:example.bars[start-1]?.beats,
                 last:start+4 >= example.bars.length});
  }
}

const bar = notes => ({beats:4,section:'',cue:'',notes,chords:[]});
// Quarter notes have one glyph for the head, preceded by an optional
// accidental. Check the actual engraved paths, including after an edit.
const quarters = (...pitches) => bar(pitches.map((midi,i) => ({midi,at:i*4,len:4})));
function accidentals(bars,key) {
  return Array.from(check(bars,{key}).matchAll(/<g class="note"[^>]*>(.*?)<\/g>/g), ([,body]) => {
    const glyphs = Array.from(body.matchAll(/<path transform="[^"]+" d="([^"]+)"/g), m => m[1]);
    return glyphs.length === 2 ? glyphs[0] : null;
  });
}
const [sharp] = accidentals([quarters(42)],'C');
const [natural] = accidentals([quarters(41)],'E');
assert.ok(sharp && natural && sharp !== natural);
const edited = [quarters(41,41,53,42),quarters(42)];
assert.deepEqual(accidentals(edited,'E'),[natural,null,natural,sharp,null]);
edited[0].notes[0].midi = 42;
assert.deepEqual(accidentals(edited,'E'),[null,natural,natural,sharp,null]);
edited[0].notes[3].midi = 41;
assert.deepEqual(accidentals(edited,'E'),[null,natural,natural,null,null]);
// The written E2 of a four-string bass is one ledger line below the staff.
let svg = check([bar([{midi:28, at:0, len:16}])]);
assert.match(svg, /class="note"[^]*?translate\([\d.]+ 123\.75\)/);
assert.equal(count(check([bar([])]),'data-tick'),1);
// Every tied subdivision of an irregular sustain must select the same note.
for (let at=0; at<16; at++) {
  for (let len=1; len<=16-at; len++) {
    check([bar([{midi:38, at, len}])], {key:'C#m'});
  }
}
const run = Array.from({length:16},(_,i) => ({at:i, len:1, midi:23+i*2}));
check([bar(run), bar(run), bar(run), bar(run)], {start:104, key:'Gb'});
svg = check([{...bar([]), section:'<test>', cue:'B & C', chords:[{name:'<exploit>',at:0}]}]);
assert.doesNotMatch(svg, /<test>|<exploit>/);
assert.match(svg,/B &amp; C/);
console.log('Score checks passed');
