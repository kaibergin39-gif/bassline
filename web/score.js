// Self-contained bass engraving. Input pitches are sounding MIDI, durations are sixteenths.
(() => {
  'use strict';
  const W = 1080, H = 145;
  const round = n => Math.round(n * 100) / 100;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(x, lo));
  const esc = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const line = (x1,y1,x2,y2,width) => `<path d="M${round(x1)} ${round(y1)}L${round(x2)} ${round(y2)}" stroke="currentColor" stroke-width="${round(width)}"/>`;
  const target = (x,y,w,h,cls='') => `<rect class="${cls}" x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" fill="transparent"/>`;
  const font = '-apple-system, BlinkMacSystemFont, Helvetica Neue, Arial, sans-serif';
  const printFont = 'Times New Roman';
  let ctx;
  function widthOf(text, size, weight, italic=false, family=italic ? 'Georgia, serif' : font) {
    if (!ctx && typeof document !== 'undefined') ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return size * String(text).length * .58;
    ctx.font = `${italic ? 'italic' : 'normal'} ${weight} ${size}px ${family}`;
    return ctx.measureText(text).width;
  }
  function label(text, x, y, cls, size, weight, width, italic=false, family=italic ? 'Georgia, serif' : font) {
    if (!text || width < 3) return '';
    const style = italic ? 'italic' : 'normal';
    const measure = t => widthOf(t,size,weight,italic,family);
    let str = String(text), natural = measure(str);
    if (natural > width * 1.32 && cls !== 'chord') {
      let count = Math.floor(str.length * width / natural);
      while (count > 1 && measure(str.slice(0, count) + '…') > width) count--;
      str = str.slice(0, count).trimEnd() + '…';
      natural = measure(str);
    }
    const fit = natural > width ? ` transform="translate(${round(x)} 0) scale(${width/natural} 1)"` : ` x="${round(x)}"`;
    return `<text class="${cls}"${fit} y="${y}" font-family="${family}" font-style="${style}" font-size="${size}" font-weight="${weight}">${esc(str)}</text>`;
  }

  // The key signature supplies the default alteration for every letter.
  // Choose diatonic spellings before chromatic ones. A natural cancels
  // a previous alteration only in the same octave of this measure.
  const majors = 'Cb Gb Db Ab Eb Bb F C G D A E B F# C#'.split(' ');
  const minors = 'Abm Ebm Bbm Fm Cm Gm Dm Am Em Bm F#m C#m G#m D#m A#m'.split(' ');
  const naturals = [0,2,4,5,7,9,11];  // C..B
  const middle = 2 * 7 + 1; // Sounding D2 (MIDI 38) is written D3, the middle bass-clef line.
  function signature(key) {
    const k = String(key).replaceAll('♯','#').replaceAll('♭','b');
    const index = Math.max(majors.indexOf(k), minors.indexOf(k));
    const fifths = index < 0 ? 0 : index - 7;
    const alterations = new Array(7).fill(0);
    const order = fifths > 0 ? [3,0,4,1,5,2,6] : [6,2,5,1,4,0,3];
    for (const letter of order.slice(0, Math.abs(fifths))) alterations[letter] = Math.sign(fifths);
    return {fifths, alterations};
  }
  function spell(midi, key) {
    let best;
    for (let letter=0; letter<7; letter++) {
      const semitones = midi - naturals[letter];
      const octave = Math.round(semitones / 12) - 1;
      const alt = semitones - 12 * (octave + 1);
      if (Math.abs(alt) > 1) continue;
      const delta = alt - key.alterations[letter];
      const cost = Math.abs(delta) * 4 + Math.abs(alt) + (key.fifths < 0 ? delta : -delta) * .1;
      if (!best || cost < best.cost) best = {cost, alt, letter, octave, step:octave * 7 + letter - middle};
    }
    return best;
  }

  // A staff position implies the key's default pitch. Chromatic alternatives
  // can share that position, so keep the original MIDI for horizontal edits.
  window.staffPitch = {
    step(midi, keyName) {
      return spell(midi, signature(keyName)).step;
    },
    midi(step, keyName) {
      const position = middle + Number(step);
      const octave = Math.floor(position / 7);
      const letter = position - 7 * octave;
      return 12 * (octave + 1) + naturals[letter] + signature(keyName).alterations[letter];
    },
    name(midi, keyName) {
      const {letter, alt, octave} = spell(midi, signature(keyName));
      return 'CDEFGAB'[letter] + ['♭','','♯'][alt+1] + octave;
    }
  };

  window.noteIcon = function noteIcon(ticks) {
    const path = (name,x,y,s) => `<path transform="translate(${x} ${y}) scale(${s} ${-s})" d="${glyphs[name]}"/>`;
    let ink;
    if (ticks === 'dot') ink = '<circle cx="12" cy="12" r="2.4"/>';
    else if (ticks === 'rest') ink = path('restQuarter',9,12.9,.026);
    else if (+ticks === 16) ink = path('noteheadWhole',7.9,12,.022);
    else {
      const flagged = +ticks === 2 || +ticks === 1;
      const x = flagged ? 12 : 14.8;
      ink = path(+ticks === 8 ? 'noteheadHalf' : 'noteheadBlack',x-6.2,18.5,.021);
      ink += line(x,17.8,x,2.7,1.25);
      if (flagged) ink += path(+ticks === 2 ? 'flag8thUp' : 'flag16thUp',x-.62,2.7,.021);
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${ink}</svg>`;
  };

  // Split gaps and sustains on musically useful boundaries. A split
  // sustain keeps its source index, and is tied rather than reattacked.
  function rhythm(bar, key) {
    const items = [], end = bar.beats * 4, local = new Map();
    function span(at, stop, index) {
      const rest = index === undefined;
      const pitch = rest ? null : spell(bar.notes[index].midi, key);
      let tied = false;
      while (at < stop) {
        const choices = rest ? [16,8,4,2,1] : [16,12,8,6,4,3,2,1];
        const len = choices.find(n => {
          if (at + n > stop) return false;
          if (rest) return at % n === 0;
          if (n >= 6) return at % 4 === 0;
          if (n === 4) return at % 4 === 0 || (at % 2 === 0 && at % 8 === 2);
          if (n === 3) return at % 4 <= 1;
          return at % n === 0;
        });
        const item = {at, len, rest, index, step:0, tied, dotted:[3,6,12].includes(len)};
        if (pitch) {
          const {step, alt, letter} = pitch;
          item.step = step;
          if ((local.get(step) ?? key.alterations[letter]) !== alt) {
            item.acc = ['Flat','Natural','Sharp'][alt + 1];
          }
          local.set(step, alt);
          item.flags = len === 1 ? 2 : len < 4 ? 1 : 0;
          item.dir = step >= 0 ? 1 : -1; // +1 down, -1 up
        }
        items.push(item);
        at += len;
        tied = true;
      }
    }
    if (!bar.notes.length) return [{at:0, len:end, rest:true, full:true, step:0}];
    let cursor = 0;
    bar.notes.forEach(({at,len},index) => {
      if (at >= end || len < 1) return;
      span(cursor, at);
      const stop = Math.min(end, at + len);
      span(Math.max(cursor, at), stop, index);
      cursor = Math.max(cursor, stop);
    });
    span(cursor, end);
    return items;
  }
  function beamGroups(items, beats) {
    const groups = [];
    for (let i=0; i<items.length;) {
      const first = items[i];
      if (!first.flags) { i++; continue; }
      // Four regular eighths can share a beam. Subdivisions retain the beat.
      const four = first.at % 8 === 0 && beats % 2 === 0 && i + 4 <= items.length &&
        items.slice(i, i + 4).every(n => n.flags && n.len === 2);
      const stop = four ? first.at + 8 : first.at + 4 - first.at % 4;
      const group = [];
      while (items[i]?.flags && items[i].at < stop) group.push(items[i++]);
      if (group.length < 2) continue;
      const steps = group.map(n => n.step);
      const dir = Math.max(...steps) + Math.min(...steps) >= 0 ? 1 : -1;
      group.forEach(n => { n.dir = dir; n.beamed = true; });
      groups.push(group);
    }
    return groups;
  }
  // Solve stem heights in half-spaces before sizing the system so even
  // wide octave patterns stay clear of both the chord labels and page edge.
  function setTips(group) {
    const first = group[0], last = group[group.length - 1], {dir} = first;
    const repeated = group.length === 4 && first.step === group[2].step && last.step === group[1].step;
    const slope = repeated ? 0 : clamp((last.step - first.step)*.25, -1.25, 1.25) / (last.x - first.x);
    const offset = n => slope * (n.x - first.x);
    const base = Math.max(...group.map(n =>
      (offset(n) - n.step) * dir + (n.flags === 2 ? 7 : 6.15))) * -dir;
    group.forEach(n => n.tipStep = base + offset(n));
  }
  function beams(group, u) {
    const first = group[0], last = group[group.length - 1], {dir} = first;
    const slope = (last.tip - first.tip) / (last.stemX - first.stemX);
    const y = x => first.tip + (x - first.stemX) * slope;
    function strip(x1,x2,level) {
      const edge = x => round(y(x) - dir * level * u * .78);
      const h = round(-dir * u * .5);
      return `<path d="M${round(x1)} ${edge(x1)}L${round(x2)} ${edge(x2)}v${h}L${round(x1)} ${round(edge(x1)+h)}Z"/>`;
    }
    let out = strip(first.stemX-.6, last.stemX+.6, 0);
    group.forEach((n, i) => {
      if (n.flags !== 2) return;
      const prev = group[i-1], next = group[i+1];
      if (next?.flags === 2) out += strip(n.stemX-.6, next.stemX+.6, 1);
      else if (prev?.flags !== 2) {
        const hook = !next || (prev && n.at % 2) ? -1 : 1;
        out += strip(n.stemX - hook*.6, n.stemX + hook*u, 1);
      }
    });
    return out;
  }

  // Reserve space for clef, meter and accidentals before dividing the
  // remaining area by duration. Dense measures borrow room from sparse ones.
  function layout(bars, options, key, chordOnly) {
    const printing = Array.isArray(options.printBars);
    let prev = options.prevBeats;
    const plans = bars.map((bar,i) => {
      const id = options.start + i, meter = id === 0 || (i===0 && options.showMeter) || (prev && prev !== bar.beats);
      prev = bar.beats;
      const style = printing && options.printBars[i];
      const begin = !!style?.repeatStart;
      const end = style?.repeatEnd ? 'repeat-end' : style?.double ? 'double-bar' :
        options.last && i === bars.length-1 ? 'final-bar' : '';
      // Start repeats follow the clef, key and meter at the beginning of a
      // system. Inside a system they share the preceding barline.
      const signature = (i === 0 && !chordOnly ? 41 + 10*Math.abs(key.fifths) : 0) + (meter ? 27 : 0);
      const prefix = signature + (begin ? (i ? 17 : 23) : 0);
      const suffix = !printing ? 0 : end === 'repeat-end' ? 18 : end ? 7 : 0;
      const items = chordOnly ? [] : rhythm(bar, key);
      const groups = beamGroups(items, bar.beats);
      const needs = items.map((n,j) => 15 + (items[j+1]?.acc ? 12 : 0) +
        (n.flags && !n.beamed && n.dir < 0 ? 11 : 0) + (n.dotted ? 5 : 0));
      const demand = needs.reduce((a,b) => a+b, 0);
      const scale = Number.isFinite(style?.width) ? clamp(style.width,50,200)/100 : 1;
      const weight = Math.max(bar.beats * 45, demand) * scale;
      const first = items[0];
      let indent = chordOnly ? 20 : first.acc ? 26 : 16;
      if ((!printing || options.numbers !== false) && !chordOnly &&
          (first.step >= 3 || (first.acc && first.step >= 0))) {
        const number = String(id + 1).length * 7;
        indent += printing ? Math.max(0, number-prefix) : prefix ? 0 : number;
      }
      // Width controls redistribute the flexible music area only. Symbols
      // at either end stay readable even when a short bar is narrowed.
      const fixed = prefix + (printing ? indent + suffix + 7 : 0);
      return {id, bar, begin, end, signature, prefix, suffix, indent, fixed, meter, items, groups, weight, needs, demand};
    });
    // Excerpts keep each printed bar's flexible space. A fresh clef, key
    // and meter can then fit without squeezing the selected notes.
    const space = options.musicSpace ?? ((options.width||W) - 2 - plans.reduce((sum,p) => sum + p.fixed, 0));
    const unit = space / plans.reduce((sum,p) => sum + p.weight, 0);
    let left = 1;
    for (const p of plans) {
      p.left = left;
      p.right = left += p.fixed + p.weight * unit;
      p.from = p.left + p.prefix + p.indent;
      p.to = p.right - 7 - p.suffix;
      const available = p.to - p.from, ticks = p.bar.beats * 4;
      // Retain a linear time grid unless neighboring symbols would collide.
      const {needs,demand:total} = p;
      p.squeeze = Math.min(1, available / total);
      const extra = needs.map((w,i) => Math.max(0, available*p.items[i].len/ticks - w));
      const free = extra.reduce((a,b) => a+b,0);
      let x = p.from;
      p.items.forEach((n,i) => {
        n.x = n.full ? (p.left + p.prefix + p.right - p.suffix) / 2 : x;
        if (!n.rest) n.tipStep = n.len === 16 ? n.step : n.dir * Math.min(0,n.step*n.dir-7.1);
        x += needs[i] * p.squeeze + (free ? Math.max(0, available-total)*extra[i]/free : 0);
      });
      p.groups.forEach(setTips);
      p.tickX = at => {
        const i = p.items.findIndex(n => !n.full && n.at + n.len > at);
        if (i < 0) return p.from + available * at / ticks;
        const n = p.items[i], next = p.items[i+1]?.x ?? p.to;
        return n.x + (next-n.x) * (at-n.at)/n.len;
      };
    }
    return plans;
  }

  window.drawSystem = function drawSystem(bars, options={}) {
    const {mode='both', start=0, last=false} = options;
    const printing = Array.isArray(options.printBars);
    if (printing) options = {...options, interactive:false};
    const chordOnly = mode === 'chords', key = signature(options.key);
    const chordSize = printing ? clamp(Number.isFinite(options.chordSize) ? options.chordSize : 22,14,32)
                               : chordOnly ? 25 : 21;
    const plans = layout(bars, {...options, start}, key, chordOnly);
    const notes = plans.flatMap(p => p.items).filter(n => !n.rest);
    const hasChords = mode !== 'bass' && bars.some(b => b.chords?.length);
    const high = Math.max(8,...notes.map(n => Math.max(n.tipStep,n.step + (n.acc ? 3.7 : 1.3))));
    const low = Math.min(-4,...notes.map(n => Math.min(n.tipStep,n.step - (n.acc ? 3.5 : 1.3))));
    const ceiling = hasChords ? (printing ? 47 + chordSize*.20 : 49) : 25;
    const u = Math.min(10.25, 2 * (142 - ceiling) / (high - low));
    const mid = clamp(93, ceiling + high*u/2, 142 + low*u/2);
    const top = mid - u*2, bottom = mid + u*2;
    // Keep these unrounded so the page editor can resize two neighboring
    // bars while preserving their combined flexible space.
    const compact=chordOnly && options.compact;
    const musicTop=compact ? top-22 : !hasChords ? Math.min(top-20,mid-high*u/2-5) : 10;
    const musicBottom=compact ? bottom+6 : H;
    options.onBounds?.(plans.map(({left,right,weight,fixed}) => ({left,right,top,bottom,weight,fixed,musicTop,musicBottom})));
    const Y = step => mid - step * u / 2;
    const glyph = (name,x,y,sx=1) => `<path transform="translate(${round(x)} ${round(y)}) scale(${u/250*sx} ${-u/250})" d="${glyphs[name]}"/>`;

    function header(p,i) {
      let svg = '';
      if (!i && !chordOnly) {
        svg += glyph('fClef', 6, Y(2));
        const steps = key.fifths < 0 ? [-2,1,-3,0,-4,-1,-5] : [2,-1,3,0,-3,1,-2];
        const kind = key.fifths < 0 ? 'accidentalFlat' : 'accidentalSharp';
        for (let j=0; j<Math.abs(key.fifths); j++) svg += glyph(kind, 39+10*j, Y(steps[j]));
      }
      if (p.meter) {
        const x = p.left + (i ? p.prefix : p.signature) - 21;
        if (glyphs['timeSig'+p.bar.beats]) svg += glyph('timeSig'+p.bar.beats,x,Y(2));
        else svg += label(p.bar.beats,x,round(mid-2),'meter',18,700,18,false,printing ? printFont : font);
        svg += glyph('timeSig4',x,Y(-2));
      }
      if (printing) {
        if (options.numbers !== false) svg += label(String(p.id+1),p.left+3,round(top-6),'measure-number',13,400,35,true,printFont);
        return svg;
      }
      const {section,cue} = p.bar;
      const next = plans.slice(i+1).find(q => q.bar.section || q.bar.cue);
      const room = (next?.left || W) - p.left - 13;
      const sectionWidth = section ? Math.min(room * (cue ? .54 : 1), widthOf(section,18,700)+3) : 0;
      svg += label(section, p.left+5,18,'section',18,700,sectionWidth);
      svg += label(cue,p.left+5+sectionWidth+(section?8:0),18,'cue',16,400,room-sectionWidth-8,true);
      if (!options.interactive) svg += label(String(p.id+1),p.left+3,round(top-6),'measure-number',13,500,35,true);
      return svg;
    }
    // Keep the entire strip draggable, even above very dense notation.
    function loopLane(p) {
      const x = round(p.left), w = round(p.right-p.left);
      return `<g class="loop-lane" transform="translate(${x} -30)">
        <title>Click to loop bar ${p.id+1} or drag across bars</title>
        <rect class="lane-bg" width="${w}" height="26"/>
        <text x="${w/2}" y="18" class="measure-number" text-anchor="middle" font-family="${font}" font-size="15" font-weight="600">${p.id+1}</text>
        <g class="loop-grip" data-edge="start"><rect width="22" height="26"/><path d="M9 8v10m4-10v10"/></g>
        <g class="loop-grip" transform="translate(${w-22} 0)" data-edge="end"><rect width="22" height="26"/><path d="M9 8v10m4-10v10"/></g>
      </g>`;
    }
    function chords(p) {
      if (mode === 'bass') return '';
      return (p.bar.chords || []).map(({at,name},i,arr) => {
        const x = p.tickX(at) - 6, y = compact ? mid+chordSize*.32 : chordOnly && !printing ? 53 : 44;
        const next = arr[i+1];
        const beatEnd=compact && at+4<p.bar.beats*4 ? p.tickX(at+4)-6 : p.right-4;
        const width = Math.min(beatEnd,next ? p.tickX(next.at)-11 : p.right-4) - x;
        // The Mac Times New Roman face lacks a flat glyph. Avoid fallback
        // fonts and keep the chord names searchable in the PDF.
        const text = printing ? String(name).replaceAll('♯','#').replaceAll('♭','b') :
          String(name).replaceAll('#','♯').replace(/([A-G])b/g,'$1♭');
        return `<g data-chord="${i}" data-at="${Number(at)}">` +
          target(x-3,y-21,Math.max(3,Math.min(width+3,text.length*15+10)),26) +
          label(text,x,y,'chord',chordSize,printing ? 700 : 600,width,false,printing ? printFont : font) + '</g>';
      }).join('');
    }
    function rest(n,sx) {
      const dur = n.full ? 16 : n.len;
      const kind = {1:'16th',2:'8th',4:'Quarter',8:'Half',16:'Whole'}[dur];
      const y = dur === 16 ? Y(2) : mid;
      const width = {1:1.37,2:1.10,4:.94,8:1.3,16:1.3}[dur] * u * sx;
      return `<g class="rest" data-tick="${n.at}" data-at="${n.at}" data-x="${round(n.x)}">` +
        target(n.x-10,mid-22,20,44) + glyph('rest'+kind,n.x-width/2,y,sx) + '</g>';
    }
    function note(n,prev,sx) {
      const {x,y,step,len,dir,stemX,tip} = n;
      const w = u * sx;
      let svg = target(x-10,y-12,20,24,'note-hit');
      for (let j=6; j<=Math.abs(step); j+=2) {
        const ly = Y(j * Math.sign(step));
        svg += line(x-w,ly,x+w,ly,u*.155);
      }
      if (n.acc) {
        const offset = {Natural:1.66,Sharp:1.94,Flat:1.79}[n.acc];
        svg += glyph('accidental'+n.acc,x-offset*w,y,sx);
      }
      const head = len === 16 ? 'Whole' : len >= 8 ? 'Half' : 'Black';
      svg += glyph('notehead'+head, x - w * (len === 16 ? .746 : .65), y, sx);
      if (len !== 16) {
        svg += line(stemX,y+dir*u*.16,stemX,tip,u*.13);
        if (n.flags && !n.beamed) {
          const flag = 'flag' + (n.flags === 2 ? '16th' : '8th') + (dir === 1 ? 'Down' : 'Up');
          svg += glyph(flag,stemX-u*.065,tip,sx);
        }
      }
      if (n.dotted) {
        const gap = n.flags && !n.beamed && dir < 0 ? 1.88 : 1.14;
        svg += `<circle cx="${round(x+w*gap)}" cy="${round(y-(step%2 ? 0 : u*.5))}" r="${round(u*.18)}"/>`;
      }
      if (n.tied) {
        const a = round(prev.x+w*.6), b = round(x-w*.6), m = round((a+b)/2);
        const edge = round(y-dir*u*.57), height = clamp((b-a)*.32,u*.5,u*1.25);
        svg += `<path d="M${a} ${edge}Q${m} ${round(edge-dir*height)} ${b} ${edge}Q${m} ${round(edge-dir*(height-2.7))} ${a} ${edge}Z"/>`;
      }
      return svg;
    }
    function music(p) {
      if (chordOnly) {
        let slashes = '';
        const sx = printing ? Math.min(1,(p.to-p.from)/p.bar.beats/20) : 1;
        for (let i=0; i<p.bar.beats; i++) {
          if(compact && p.bar.chords?.some(c=>c.at===4*i))continue;
          const x = p.tickX(i*4);
          slashes += `<g data-tick="${i*4}">` + target(x-12,top,24,4*u) +
            `<path d="M${round(x-9*sx)} ${round(mid+12)}l${round(12*sx)} -24h${round(6*sx)}l${round(-12*sx)} 24Z"/></g>`;
        }
        return slashes;
      }
      const {items, groups, squeeze} = p;
      for (const n of items) {
        if (n.rest) continue;
        n.y = Y(n.step);
        n.stemX = n.x - n.dir * u * (.65 * squeeze - .065);
        n.tip = Y(n.tipStep);
      }
      let svg = groups.map(group => beams(group, u)).join('');
      items.forEach((n,i) => {
        if (n.rest) { svg += rest(n,squeeze); return; }
        if (!n.tied) {
          const item=p.bar.notes[n.index];
          const rank=options.interactive&&['high','review','uncertain'].includes(item.confidence)?item.confidence:null;
          const review=(!printing&&item.review?' data-review="true"':'')+(rank?' data-confidence="'+rank+'"':'');
          svg += `<g class="note" data-note="${n.index}" data-at="${n.at}" data-x="${round(n.x)}" data-y="${round(n.y)}" data-step="${n.step}"${review}>`;
        }
        svg += note(n,items[i-1],squeeze);
        if (!items[i+1]?.tied) svg += '</g>';
      });
      return svg;
    }

    function printBarlines(p,i) {
      const stroke = (x,heavy=false) => line(x,top,x,bottom,u*(heavy ? .48 : .14));
      const repeat = (x,dir,shared=false) =>
        `<g class="${dir===1 ? 'repeat-start' : 'repeat-end'}">` +
        (shared ? '' : stroke(x,true)) + stroke(x+dir*u*.59) +
        [1,-1].map(step => `<circle cx="${round(x+dir*u*1.17)}" cy="${round(Y(step))}" r="${round(.19*u)}"/>`).join('') +
        '</g>';
      let out = '';
      if (p.begin) {
        const x = i ? p.left : p.left+p.signature+6;
        out += repeat(x,1,plans[i-1]?.end==='repeat-end');
      }
      const edge = i === plans.length-1 ? p.right-u*.24 : p.right;
      if (p.end === 'repeat-end') return out + repeat(edge,-1);
      if (plans[i+1]?.begin) return out;
      if (p.end === 'final-bar') return out + `<g class="final-bar">${stroke(edge-u*.59)}${stroke(edge,true)}</g>`;
      if (p.end === 'double-bar') return out + `<g class="double-bar">${stroke(p.right-u*.45)}${stroke(p.right)}</g>`;
      return out + stroke(p.right);
    }

    const view = options.interactive ? `0 -30 ${W} 190` : `0 0 ${options.width||W} ${H}`;
    let svg = options.fragment?'':`<svg xmlns="http://www.w3.org/2000/svg" class="score-system" data-space="${u}" data-mid="${mid}" viewBox="${view}" width="100%" fill="currentColor"${printing ? ' color="black"' : ''}>`;
    plans.forEach((p,i) => {
      const grid = Array.from({length:p.bar.beats * 4 + 1}, (_,t) => round(p.tickX(t)));
      svg += `<g data-bar="${p.id}" data-from="${round(p.from)}" data-to="${round(p.to)}" data-grid="${grid.join(',')}">`;
      svg += printing ? target(p.left,musicTop,p.right-p.left,musicBottom-musicTop,'bar-bg') :
        target(p.left,0,p.right-p.left,H,'bar-bg');
      if (options.interactive) svg += loopLane(p);
      if (!chordOnly) {
        svg += '<g class="staff" pointer-events="none">';
        for (let j=-4;j<=4;j+=2) svg += line(p.left,Y(j),p.right,Y(j),1.08);
        svg += '</g>';
      } else if (i===0 && !(p.begin && !p.signature)) svg += line(p.left,top,p.left,bottom,1.35);
      if (printing) svg += printBarlines(p,i);
      else {
        const final = last && i === plans.length-1;
        const x = final ? p.right-7 : p.right;
        svg += line(x,top,x,bottom,1.4);
        if (final) svg += line(x+5,top,x+5,bottom,4);
      }
      svg += header(p,i) + chords(p) + music(p) + '</g>';
    });
    return options.fragment?svg:svg+'</svg>';
  };

  // Vector glyph subset from the Leland typeface by Martin Keary and Simon Smith.
  // Copyright © 2025 MuseScore BVBA. SIL OFL 1.1, see music-glyphs-OFL.txt.
  const glyphs =
{
  "accidentalDoubleFlat" : "M132 40C132 -39 91 -81 33 -127L36 68C38 77 53 106 93 106C129 106 132 72 132 51ZM300 40C300 -39 259 -81 201 -127L204 68C206 77 221 106 261 106C297 106 300 72 300 51ZM288 155C238 155 209 125 204 119L208 439C208 447 202 453 194 453L182 453C174 453 168 447 168 439L171 138C158 148 142 155 120 155C70 155 41 124 36 118L40 439C40 447 34 453 26 453L14 453C6 453 0 447 0 439L5 -162C5 -170 11 -176 19 -176C21 -176 25 -174 27 -173C85 -144 136 -102 172 -48L173 -162C173 -170 179 -176 187 -176C189 -176 193 -174 195 -173C281 -130 371 -48 371 55C371 107 347 155 288 155Z",
  "accidentalDoubleSharp" : "M261 51C269 51 275 57 275 65L275 124C275 132 269 138 261 138L202 138C194 138 188 132 188 124L188 71L139 21L136 21L86 71L86 124C86 132 81 138 73 138L14 138C6 138 0 132 0 124L0 65C0 57 6 51 14 51L67 51L116 2L116 -1L67 -51L14 -51C6 -51 0 -56 0 -64L0 -123C0 -131 6 -137 14 -137L73 -137C81 -137 86 -131 86 -123L86 -70L136 -22L139 -22L188 -70L188 -123C188 -131 194 -137 202 -137L261 -137C269 -137 275 -131 275 -123L275 -64C275 -56 269 -51 261 -51L208 -51L158 -1L158 1L208 51Z",
  "accidentalFlat" : "M132 40C132 -39 91 -81 33 -127L36 68C38 77 53 106 93 106C129 106 132 72 132 51ZM120 155C70 155 41 124 36 118L40 439C40 447 34 453 26 453L14 453C6 453 0 447 0 439L5 -162C5 -170 11 -176 19 -176C21 -176 25 -175 27 -174C113 -131 203 -49 203 54C203 106 179 155 120 155Z",
  "accidentalNatural" : "M28 -97L28 67L144 100L144 -65ZM166 183C164 185 161 186 158 186C157 186 155 185 154 185L28 150L28 325L0 325L0 -170C0 -178 6 -183 14 -183L18 -183L144 -148L144 -323L171 -323L171 172C171 176 169 181 166 183Z",
  "accidentalSharp" : "M78 74L167 92L167 -73L78 -92ZM233 105C239 106 244 113 244 119L244 178C244 186 238 192 230 192L228 192L195 185L195 334L167 334L167 179L78 161L78 302L50 302L50 155L11 147C5 146 0 139 0 133L0 75C0 67 6 61 14 61L17 61L50 68L50 -97L11 -105C5 -106 0 -113 0 -119L0 -177C0 -185 6 -191 14 -191L17 -191L50 -184L50 -333L78 -333L78 -178L167 -160L167 -301L195 -301L195 -154L233 -147C239 -146 244 -139 244 -133L244 -74C244 -66 238 -60 230 -60L228 -60L195 -67L195 98Z",
  "fClef" : "M568 124C568 96 590 74 616 74C642 74 664 96 664 124C664 152 642 175 616 175C590 175 568 152 568 124ZM254 251C178 251 117 207 116 207C57 164 19 98 19 25C19 -48 61 -102 135 -102C199 -102 249 -59 249 7C249 64 199 111 143 111C131 111 120 109 111 106C101 102 84 92 76 85C83 129 113 173 152 194C177 208 209 214 244 214C346 214 396 132 396 -36C396 -166 313 -353 215 -441C111 -536 13 -581 12 -581C12 -581 0 -588 0 -600C0 -602 1 -603 1 -605C4 -615 13 -617 19 -617C20 -617 23 -616 24 -616C25 -616 139 -569 230 -498C370 -397 528 -219 528 -35C528 139 434 251 254 251ZM568 -123C568 -151 590 -174 616 -174C642 -174 664 -151 664 -123C664 -95 642 -72 616 -72C590 -72 568 -95 568 -123Z",
  "flag8thDown" : "M0 1C0 -6 6 -12 13 -12C18 -12 24 -8 25 -4C25 -3 34 32 35 35C36 39 45 77 81 136C120 201 180 248 230 318C279 388 309 454 309 542C309 633 288 709 235 806C232 813 226 817 220 817C218 817 216 817 215 816C210 814 208 810 208 804C208 801 209 796 211 792C251 699 267 646 267 574C267 491 238 448 220 417C155 306 50 252 8 238C1 235 0 230 0 227Z",
  "flag8thUp" : "M0 -227C0 -230 1 -235 8 -238C51 -252 137 -306 202 -417C220 -448 249 -491 249 -574C249 -646 230 -720 204 -792C202 -798 200 -803 201 -807C201 -813 205 -817 211 -817C218 -817 223 -813 227 -806C272 -726 289 -633 289 -542C284 -413 210 -318 210 -318C213 -318 118 -195 91 -153C54 -96 37 -39 35 -35C34 -32 25 4 25 4C24 8 19 12 13 12C6 12 0 6 0 -1Z",
  "flag16thDown" : "M37 240C38 245 39 249 39 252C46 277 54 314 113 359C171 404 240 460 267 508C263 354 183 279 37 240ZM0 -10C0 -18 7 -26 15 -26C23 -26 28 -18 30 -10C45 93 76 123 116 161C169 212 309 289 309 474C309 507 306 544 300 581C304 594 306 612 306 638C306 717 260 772 227 798C223 801 217 803 211 803C207 803 194 800 194 795C194 792 200 788 204 784C239 747 265 713 265 646C265 633 264 620 260 608L259 605C238 521 92 432 15 415C8 412 0 390 0 388Z",
  "flag16thUp" : "M209 -473C182 -438 152 -406 103 -357C64 -318 46 -284 39 -258C38 -253 37 -246 36 -238C87 -238 152 -307 188 -354C227 -405 236 -445 236 -483C236 -493 235 -503 234 -513C226 -497 217 -484 209 -473ZM0 -381C0 -384 8 -388 15 -391C41 -400 119 -450 179 -539C213 -590 221 -626 221 -660C221 -666 221 -671 220 -677C220 -701 213 -752 198 -792C197 -797 194 -803 194 -808C194 -812 196 -816 201 -819C203 -820 204 -820 206 -820C213 -820 217 -812 221 -806C239 -778 265 -724 265 -668C265 -639 263 -615 260 -594C270 -557 279 -520 279 -471C279 -419 265 -372 231 -327C184 -265 133 -213 95 -158C57 -103 29 0 29 0C27 7 26 12 15 12C3 12 0 7 0 0Z",
  "noteheadBlack" : "M0 -42C0 -85 31 -133 112 -133C216 -133 325 -48 325 40C325 99 275 132 213 132C116 132 0 50 0 -42Z",
  "noteheadHalf" : "M75 -86C42 -86 35 -59 35 -50C35 -1 203 85 250 85C274 85 290 71 290 49C290 -1 121 -86 75 -86ZM213 132C116 132 0 51 0 -42C0 -85 31 -133 112 -133C216 -133 325 -48 325 40C325 99 275 132 213 132Z",
  "noteheadWhole" : "M195 -102C167 -102 148 -94 135 -69C122 -44 104 20 103 47C101 74 111 90 135 98C147 102 163 104 178 104C206 104 224 98 238 71C252 44 270 -20 270 -45C270 -94 236 -102 195 -102ZM187 136C49 136 0 66 0 1C0 -64 49 -134 187 -134C325 -134 373 -64 373 1C373 66 325 136 187 136Z",
  "rest8th" : "M267 203C266 203 264 204 263 204C257 204 252 201 250 196C246 190 215 131 170 98C157 88 141 81 125 78C136 91 143 107 143 126C143 165 111 197 72 197C32 197 0 165 0 126C0 72 53 47 100 47C153 47 188 72 222 109L108 -247L135 -255L275 186C276 187 276 189 276 191C276 196 273 200 267 203Z",
  "rest16th" : "M343 186C344 188 344 189 344 191C344 196 341 201 335 203C333 204 331 204 330 204C324 204 320 201 317 196C293 148 253 94 198 80C210 94 215 110 215 128C215 167 180 197 141 197C101 195 72 162 72 123C74 67 128 48 175 48C225 50 264 75 294 114L249 -45C235 -92 178 -157 127 -170C138 -156 144 -139 144 -122C144 -82 110 -53 71 -53C31 -53 1 -87 1 -127C1 -157 22 -182 48 -191C67 -199 84 -201 104 -201C154 -199 193 -174 223 -135L121 -500L148 -507Z",
  "restHalf" : "M0 10C0 -4 0 -4 14 -4L311 -4C325 -4 325 -4 325 10L325 118C325 132 325 132 311 132L14 132C0 132 0 132 0 118Z",
  "restQuarter" : "M230 -166C229 -165 227 -163 224 -159L109 -17C108 -16 107 -13 107 -11C107 -8 108 -4 109 -2L211 152C212 154 213 157 213 159L213 168C213 171 212 174 210 176L48 395C48 395 44 401 38 401C35 401 33 400 30 398C26 395 25 391 25 388C25 382 28 377 28 377L104 273C106 270 107 266 107 261C107 257 106 252 104 249L3 95C2 93 1 89 1 87L1 78C1 75 2 72 4 70L116 -69C112 -68 103 -66 91 -66C40 -66 0 -108 0 -159C0 -173 3 -187 11 -198C32 -230 107 -325 107 -325C107 -325 112 -331 119 -331C121 -331 123 -331 125 -329C130 -325 132 -321 132 -317C132 -313 130 -310 129 -308C126 -303 94 -245 94 -245C94 -245 87 -231 87 -213C87 -181 111 -155 143 -155C156 -155 167 -159 175 -164L214 -189C214 -189 218 -191 222 -191C226 -191 229 -190 232 -186C234 -182 235 -180 235 -177C235 -174 234 -172 232 -169Z",
  "restWhole" : "M14 5C6 5 0 -1 0 -9L0 -117C0 -125 6 -131 14 -131L311 -131C319 -131 325 -125 325 -117L325 -9C325 -1 319 5 311 5Z",
  "timeSig0" : "M202 255C96 255 15 145 15 0C15 -145 96 -254 202 -254C308 -254 389 -145 389 0C389 145 308 255 202 255ZM261 -139C261 -175 245 -214 202 -214C159 -214 143 -175 143 -139L143 139C143 175 159 214 202 214C245 214 261 175 261 139Z",
  "timeSig1" : "M249 -197L249 233C249 240 244 245 237 245L138 245C136 245 134 244 132 243L128 239L16 45C15 43 15 41 15 39C15 35 18 31 21 29L40 18C42 17 44 16 46 16C50 16 54 19 56 22L127 144L127 -197L51 -197C44 -197 39 -202 39 -209L39 -231C39 -238 44 -243 51 -243L325 -243C332 -243 336 -238 336 -231L336 -209C336 -202 332 -197 325 -197Z",
  "timeSig2" : "M342 -39C334 -61 314 -133 265 -133C200 -133 186 -93 132 -93C124 -93 116 -94 106 -96C106 -96 131 -58 237 -25C343 8 370 60 370 120C370 162 351 245 200 245C49 245 21 154 21 108C21 67 55 34 96 34C137 34 170 67 170 108C170 136 150 167 124 177C121 178 117 183 117 188C117 194 122 201 140 206C145 208 159 211 174 211C231 211 242 176 242 125C242 8 103 -17 45 -104C45 -104 15 -146 15 -193C15 -240 39 -243 51 -243C67 -243 84 -230 84 -212C84 -208 83 -204 81 -199C75 -185 73 -174 73 -166C73 -163 73 -160 74 -157C75 -151 83 -141 107 -141C136 -141 147 -175 165 -201C183 -227 211 -243 243 -243C275 -243 318 -220 336 -183C354 -146 377 -71 377 -44C377 -31 369 -25 360 -25C353 -25 346 -29 342 -39Z",
  "timeSig3" : "M272 16C352 47 357 99 357 117L357 122C357 131 354 244 182 244C10 244 15 122 15 122L16 122L15 120C15 84 44 56 80 56C116 56 144 84 144 120C144 149 122 177 94 183L97 186C111 196 130 201 149 201C191 201 236 176 236 122C236 59 189 50 177 48C165 46 109 42 97 42C85 42 84 28 84 28L84 8C84 8 86 -3 97 -4C114 -5 137 -5 169 -10C213 -16 236 -46 236 -116C236 -183 191 -201 149 -201C121 -201 95 -193 84 -185C117 -183 144 -154 144 -121C144 -85 116 -56 80 -56C44 -56 15 -85 15 -121C15 -203 90 -244 164 -244C260 -244 364 -211 364 -102C364 -29 314 2 270 16Z",
  "timeSig4" : "M208 -127L208 -201L125 -201C118 -201 111 -207 111 -215L111 -234C111 -242 118 -248 125 -248L428 -248C436 -248 442 -242 442 -234L442 -215C442 -207 436 -201 428 -201L338 -201L338 -127L428 -127C436 -127 442 -120 442 -112L442 -93C442 -86 436 -79 428 -79L338 -79L338 80C338 86 335 91 331 93L319 99C317 100 316 100 314 100C310 100 306 100 303 97L212 14C209 11 208 7 208 3L208 -79L92 -79C92 -79 204 41 322 199C326 204 327 209 327 213C327 218 325 222 324 223L302 245C299 247 296 249 292 249C286 249 151 249 143 249C136 249 131 243 130 237C130 237 125 163 99 82C73 1 43 -49 17 -86C17 -86 14 -91 14 -97C14 -99 14 -101 15 -103C18 -110 25 -121 25 -121C25 -121 27 -127 36 -127Z",
  "timeSig5" : "M27 218C27 218 32 170 32 118L32 105C31 49 27 -17 27 -17C27 -22 27 -32 34 -33C43 -35 64 -40 69 -41C71 -41 72 -41 74 -41C78 -41 82 -40 84 -34C89 -21 100 31 163 31C234 31 247 -30 247 -78C247 -128 231 -200 165 -203L157 -203C134 -203 121 -200 115 -196C112 -195 110 -192 110 -190C110 -187 111 -185 114 -183C123 -177 154 -166 154 -117C154 -68 120 -49 81 -49C42 -49 15 -85 15 -119C15 -207 98 -244 175 -244C277 -244 362 -183 362 -76C362 30 288 86 188 86C155 86 120 78 91 58C90 57 88 57 87 57C83 57 80 60 80 64L80 127C80 133 85 138 91 138L92 138C107 137 140 133 175 133C247 133 301 148 329 222C330 225 331 229 331 232C331 240 326 246 313 246C309 246 305 245 299 244C250 232 212 228 175 228C139 228 104 232 61 238C61 238 56 239 49 239C34 239 27 234 27 218Z",
  "timeSig6" : "M210 -202C177 -202 150 -157 150 -101C150 -45 177 1 210 1C243 1 271 -45 271 -101C271 -157 243 -202 210 -202ZM247 48C186 48 164 30 150 15C147 36 145 52 145 68C145 125 165 199 235 199C260 199 275 191 285 180C264 171 247 144 247 121C247 85 275 57 311 57C347 57 376 85 376 121L376 124C376 133 374 148 370 156C357 192 315 245 215 245C125 245 60 159 40 113C30 89 15 40 15 -16C15 -77 32 -146 91 -198C149 -242 186 -244 221 -244C256 -244 387 -203 387 -87C387 11 310 48 247 48Z",
  "timeSig7" : "M162 -123C140 -156 111 -196 111 -233C111 -244 114 -250 125 -250C141 -250 151 -246 183 -244C186 -244 190 -243 193 -243C222 -243 249 -250 256 -250C265 -250 282 -239 281 -230C281 -229 281 -228 281 -227C281 -225 275 -194 275 -157C275 -136 277 -112 283 -90C295 -43 327 42 349 105C360 136 366 191 366 214C366 223 366 227 365 237C364 247 360 251 354 251L336 251C331 251 324 247 324 237C324 227 322 158 282 158C240 158 228 244 163 244C101 244 63 181 60 175L60 223C60 229 55 234 49 234L26 234C20 234 15 229 15 223L15 38C15 32 20 27 26 27L49 27C55 27 60 32 60 38L60 70C60 93 75 124 110 124C145 124 148 86 228 86C248 86 285 89 295 99C287 83 185 -90 162 -123Z",
  "timeSig8" : "M268 45C200 67 125 100 125 145C125 184 161 200 204 200C266 200 308 171 308 125C308 77 286 54 268 45ZM204 -192C140 -192 85 -157 85 -101C85 -34 137 -18 137 -18C205 -41 302 -75 302 -130C302 -157 267 -192 204 -192ZM324 18C357 43 380 75 380 115C380 187 301 246 204 246C107 246 28 187 28 115C28 75 38 39 85 9C40 -17 15 -54 15 -102C15 -183 100 -248 204 -248C308 -248 393 -183 393 -102C393 -54 376 -9 324 18Z",
  "timeSig9" : "M192 204C225 204 252 158 252 102C252 46 225 1 192 1C159 1 131 46 131 102C131 158 159 204 192 204ZM155 -47C216 -47 238 -29 252 -14C255 -35 257 -51 257 -67C257 -124 237 -198 167 -198C142 -198 127 -190 117 -179C138 -170 155 -143 155 -120C155 -84 127 -56 91 -56C55 -56 26 -84 26 -120L26 -123C26 -132 28 -147 32 -155C45 -191 87 -244 187 -244C277 -244 342 -158 362 -112C372 -88 387 -39 387 17C387 78 370 147 311 199C253 243 216 245 181 245C146 245 15 204 15 88C15 -10 92 -47 155 -47Z"
};
})();
