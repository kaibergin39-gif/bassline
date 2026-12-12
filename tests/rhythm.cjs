// Run with node tests/rhythm.cjs.
'use strict';
const assert = require('node:assert/strict');
global.window = global;
require('../web/rhythm.js');
const {move, resize, maxLen} = global.barEdit;

function bar(pairs, beats=4) {
  const notes = pairs.map(([at, len], id) => Object.freeze({
    at, len, id, midi: 28 + id % 4, review: id % 2 === 0, extra: {id}
  }));
  return Object.freeze({beats, notes: Object.freeze(notes), chords: [{at: 0, name: 'F#m'}]});
}
const ids = result => result.notes.map(n => n.id);
const times = result => result.notes.map(n => [n.at, n.len]);
const full = bar(Array.from({length: 8}, (_, i) => [2*i, 2]));
const later = move(full, 0, 4);
assert.deepEqual(ids(later), [1,2,0,3,4,5,6,7]);
assert.equal(later.index, 2);
assert.deepEqual(times(later), times(full));
assert.deepEqual(ids(move(full, 2, 0)), [2,0,1,3,4,5,6,7]);
assert.deepEqual(move(full, 2, 3).notes, full.notes); // tie between 2 and 4
assert.equal(move(full, 0, 99).index, 7);
assert.equal(move(full, 7, -4).index, 0);

// A free destination does not pull notes over intervening rests.
const sparse = bar([[1,2],[6,2],[11,1],[14,2]]);
assert.deepEqual(move(sparse, 2, 11).notes, sparse.notes);
assert.deepEqual(times(move(sparse, 0, 8)), [[6,2],[8,2],[11,1],[14,2]]);
assert.deepEqual(times(move(sparse, 0, 6)), [[4,2],[6,2],[11,1],[14,2]]);
assert.deepEqual(times(move(sparse, 3, 6)), [[1,2],[6,2],[8,2],[11,1]]);
// Moving onto a longer neighbor may need a different insertion slot.
const uneven = bar([[0,2],[2,4],[6,2]], 2);
assert.deepEqual(ids(move(uneven, 0, 2)), [1,0,2]);
assert.deepEqual(times(move(uneven, 0, 2)), [[0,4],[4,2],[6,2]]);
assert.deepEqual(times(move(uneven, 2, 1)), [[0,2],[2,2],[4,4]]);
assert.deepEqual(times(move(bar([[4,3]]), 0, 20)), [[13,3]]);

assert.equal(maxLen(full, 0), 9);
assert.equal(maxLen(full, 7), 2);
assert.deepEqual(times(resize(full, 0, 4)), [[0,4],[4,1],[5,1],[6,2],[8,2],[10,2],[12,2],[14,2]]);
assert.deepEqual(times(resize(sparse, 1, 1)), [[1,2],[6,1],[11,1],[14,2]]);
assert.deepEqual(times(resize(sparse, 1, 7)), [[1,2],[6,7],[13,1],[14,2]]);
assert.deepEqual(times(resize(sparse, 1, 20)), [[1,2],[6,8],[14,1],[15,1]]);
assert.deepEqual(times(resize(uneven, 1, -3)), [[0,2],[2,1],[6,2]]);

// Seeded fuzzing. Enumerate legal starts independently of the editor.
let seed = 0x1771;
function random(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor(seed / 2**32 * n);
}
function invariant(before, edited, result) {
  assert.equal(result.notes.length, before.notes.length);
  assert.equal(result.notes[result.index].id, edited);
  assert.deepEqual(ids(result).filter(i => i !== edited), ids(before).filter(i => i !== edited));
  let end = 0;
  for (const n of result.notes) {
    const old = before.notes[n.id];
    assert.notEqual(n, old);
    assert.deepEqual(n, {...old, at:n.at, len:n.len});
    assert.ok(Number.isInteger(n.at) && n.at >= end);
    assert.ok(Number.isInteger(n.len) && n.len > 0);
    end = n.at + n.len;
  }
  assert.ok(end <= before.beats * 4);
}

for (let run = 0; run < 4000; run++) {
  const beats = 1 + random(12), ticks = 4 * beats, pairs = [];
  let at = random(3);
  while (at < ticks) {
    const length = 1 + random(Math.min(ticks-at, 6));
    pairs.push([at, length]);
    at += length + random(4);
  }
  const b = bar(pairs, beats), index = random(pairs.length), note = b.notes[index];
  const raw = random(ticks + 8) - 4;
  const target = Math.min(ticks - note.len, Math.max(0, raw));
  const result = move(b, index, raw);
  invariant(b, index, result);
  for (const n of result.notes) assert.equal(n.len, b.notes[n.id].len);
  const rest = b.notes.filter(n => n.id !== index);
  let nearest = ticks;
  for (let t = 0; t <= ticks - note.len; t++) {
    // Pack the largest possible prefix to the left of the proposed start.
    let left = t, right = ticks - t - note.len, after = false;
    for (const n of rest) {
      if (!after && left >= n.len) left -= n.len;
      else { after = true; right -= n.len; }
    }
    if (right >= 0) nearest = Math.min(nearest, Math.abs(t-target));
  }
  assert.equal(Math.abs(result.notes[result.index].at - target), nearest);
  if (rest.every(n => n.at >= target + note.len || n.at + n.len <= target)) {
    assert.deepEqual(result.notes.filter(n => n.id !== index), rest);
  }

  const resized = resize(b, index, raw);
  invariant(b, index, resized);
  const max = ticks - note.at - (b.notes.length - index - 1);
  assert.equal(maxLen(b, index), max);
  const length = Math.max(1, Math.min(raw, max));
  assert.deepEqual(resized.notes[index], {...note, len:length});
  assert.deepEqual(resized.notes.slice(0, index), b.notes.slice(0, index));
  let excess = b.notes.slice(index+1).reduce((end, n) => end + n.len, note.at + length) - ticks;
  for (let i = index + 1; i < b.notes.length; i++) {
    const old = b.notes[i], n = resized.notes[i], prev = resized.notes[i-1];
    assert.equal(n.at, Math.max(old.at, prev.at + prev.len));
    assert.ok(n.len <= old.len);
    excess -= old.len - n.len;
  }
  assert.equal(Math.max(0, excess), 0);
  const oldSum = b.notes.slice(index+1).reduce((sum, n) => sum+n.len, 0);
  const newSum = resized.notes.slice(index+1).reduce((sum, n) => sum+n.len, 0);
  assert.equal(newSum, Math.min(oldSum, ticks - note.at - length));
}
console.log('Rhythm checks passed, including 4,000 randomized bars');
