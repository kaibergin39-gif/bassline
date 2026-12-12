// Monophonic editing in sixteenth-note ticks. Input is a valid, sorted bar.
(() => {
  'use strict';

  const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
  const copy = bar => bar.notes.map(note => ({...note}));
  const total = notes => notes.reduce((sum, note) => sum + note.len, 0);

  function move(bar, index, targetAt) {
    const notes = copy(bar);
    const [dragged] = notes.splice(index, 1);
    const last = 4 * bar.beats - dragged.len;
    const target = clamp(Math.round(targetAt), 0, last);
    const forward = target > dragged.at;
    const free = last - total(notes);

    // Crossing an onset puts its note on the other side of the dragged
    // note. In particular, dragging onto an onset rotates a packed run.
    const occupied = notes.some(n => n.at === target);
    const desired = notes.filter(n => n.at < target || (forward && n.at === target)).length;

    // In insertion slot i the earliest legal start is the sum of all
    // preceding lengths. The latest puts all the bar's rests before us.
    // These intervals cover every placement that preserves all durations.
    let prefix = 0, slot = 0, at = 0, distance = Infinity, rank = Infinity;
    for (let i = 0; i <= notes.length; i++) {
      const start = clamp(target, prefix, prefix + free);
      const delta = Math.abs(start - target);
      const tie = !occupied && i === index && start === dragged.at ? -1 : Math.abs(i - desired);
      if (delta < distance || (delta === distance && tie < rank)) {
        slot = i;
        at = start;
        distance = delta;
        rank = tie;
      }
      if (i < notes.length) prefix += notes[i].len;
    }

    dragged.at = at;
    notes.splice(slot, 0, dragged);
    // Work outwards, stopping at the first sufficient rest on each side.
    for (let i = slot - 1; i >= 0; i--) {
      const latest = notes[i + 1].at - notes[i].len;
      if (notes[i].at <= latest) break;
      notes[i].at = latest;
    }
    pushRight(notes, slot);
    return {notes, index: slot};
  }

  function pushRight(notes, index) {
    for (let i = index + 1; i < notes.length; i++) {
      const earliest = notes[i - 1].at + notes[i - 1].len;
      if (notes[i].at >= earliest) break;
      notes[i].at = earliest;
    }
  }

  function maxLen(bar, index) {
    const following = bar.notes.length - index - 1;
    return 4 * bar.beats - bar.notes[index].at - following;
  }

  function resize(bar, index, desiredLen) {
    const notes = copy(bar);
    const edited = notes[index];
    edited.len = clamp(Math.round(desiredLen), 1, maxLen(bar, index));

    // Use every available rest after this onset before reducing any
    // duration. Charge unavoidable reductions to the closest notes first
    // so distant attacks stay in place whenever possible.
    let excess = edited.at + total(notes.slice(index)) - 4 * bar.beats;
    for (let i = index + 1; excess > 0 && i < notes.length; i++) {
      const reduction = Math.min(excess, notes[i].len - 1);
      notes[i].len -= reduction;
      excess -= reduction;
    }
    pushRight(notes, index);
    return {notes, index};
  }

  window.barEdit = {move, resize, maxLen};
})();
