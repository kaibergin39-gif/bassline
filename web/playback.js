'use strict';

// Local-file transport. The audio device repeats PCM frames, even if the
// browser throttles the UI clock in a background tab.
function createBrowserPlayback(emit) {
  let context, original, active, soloFile, soloAudio, source, timer, prepared, waveform;
  let generation = 0, speed = 1, duration = 0, cursor = 0, range = null, focus = false;
  const fade = .004, level = .8;
  const from = () => range ? range[0] : 0;
  const to = () => range ? range[1] : duration;
  function position(t) {
    if (!Number.isFinite(t)) return from();
    if (range && (t < from() || t >= to())) return from();
    return Math.max(0, Math.min(t, duration));
  }
  function time() {
    if (!source) return cursor;
    // The old voice can continue playing while the next loop or speed renders.
    const {started,scale,loop} = source;
    const elapsed = Math.max(0, context.currentTime - started) * scale;
    if (!loop) return Math.min(duration, cursor + elapsed);
    return loop[0] + ((cursor - loop[0] + elapsed) % (loop[1] - loop[0]));
  }
  function report() { emit('time', {playing:!!source, time:time()}); }
  function stop() {
    if (!source) return;
    cursor = time();
    clearInterval(timer);
    const {node,gain,started,finish,ramp} = source;
    source = null;
    const now = context.currentTime;
    if (now >= finish-ramp) return; // A shorter release is already scheduled.
    // Hold the actual level even when scrubbing interrupts the attack.
    const volume = gain.gain;
    const held = level*Math.min(1,Math.max(0,(now-started)/fade));
    volume.cancelScheduledValues(now);
    // Explicitly anchor this ramp at the release time. Otherwise the Web
    // Audio engine can interpolate all the way from the last attack event.
    volume.setValueAtTime(held,now);
    const end = Math.min(now+fade,finish);
    volume.linearRampToValueAtTime(0,end);
    node.stop(end);
  }

  // At practice speeds use waveform-similarity overlap-add. Each grain plays
  // at natural pitch. Match adjacent waveforms near the desired beat time,
  // then crossfade across a hop. Share the offsets between stereo channels.
  function stretch(first, last) {
    const sr = active.sampleRate;
    const frames = Math.round((last - first) / speed);
    const out = context.createBuffer(active.numberOfChannels, frames, sr);
    const input = [], output = [];
    for (let c=0; c<active.numberOfChannels; c++) {
      input.push(active.getChannelData(c));
      output.push(out.getChannelData(c));
    }
    const hop = Math.round(.026 * sr), radius = Math.round(.013 * sr);
    const ramp = Float32Array.from({length:hop}, (_,i) => .5 - .5*Math.cos(Math.PI*i/hop));
    const a = input[0], b = output[0];
    for (let j=0; j<frames; j+=hop) {
      const size = Math.min(2*hop, frames-j);
      const ideal = Math.min(first + Math.round(j*speed), last-size);
      let offset = ideal;
      if (j && j+size === frames) offset = last-size;
      else if (j) {
        let best = -Infinity;
        let targetEnergy = 0;
        for (let k=0; k<hop; k+=16) targetEnergy += b[j+k]*b[j+k];
        // A sparse scan locates the strongest match. Refine to a single frame.
        for (const step of [8,1]) {
          const radiusHere = step === 8 ? radius : 7;
          const lo = Math.max(first, offset-radiusHere), hi = Math.min(last-size, offset+radiusHere);
          for (let origin=lo; origin<=hi; origin+=step) {
            let dot=0, energy=targetEnergy;
            for (let k=0; k<hop; k+=16) {
              const x=a[origin+k], y=b[j+k];
              dot += x*y;
              energy += x*x;
            }
            const score = 2*dot/(energy+1e-10) - .035*Math.abs(origin-ideal)/radius;
            if (score > best) { best=score; offset=origin; }
          }
        }
      }
      for (let c=0; c<input.length; c++) {
        const src=input[c], dest=output[c];
        const overlap = j ? Math.min(hop,size) : 0;
        for (let k=0; k<overlap; k++) dest[j+k] += ramp[k]*(src[offset+k]-dest[j+k]);
        dest.set(src.subarray(offset+overlap,offset+size),j+overlap);
      }
      if (j+size === frames) break;
    }
    return out;
  }

  function prepare() {
    const sr = active.sampleRate;
    const first = Math.round(from()*sr), last = Math.round(to()*sr);
    const span = (last-first)/sr;
    // Very short fragments have too few frames for overlap-add.
    const stretched = speed !== 1 && span >= .08;
    const rate = stretched ? 1 : speed;
    let buffer = stretched ? stretch(first,last) : active;
    if (range) {
      // Fade only the selected PCM, keeping the original mix untouched. The
      // device repeats the exact number of frames even in a background tab.
      if (!stretched) buffer = context.createBuffer(active.numberOfChannels,last-first,sr);
      const count = Math.min(Math.floor(buffer.length/2), Math.round(fade*sr*rate));
      for (let c=0; c<buffer.numberOfChannels; c++) {
        const samples = buffer.getChannelData(c);
        if (!stretched) active.copyFromChannel(samples,c,first);
        for (let i=0; i<count; i++) {
          const weight = .5-.5*Math.cos(Math.PI*i/count);
          samples[i] *= weight;
          samples[samples.length-1-i] *= weight;
        }
      }
    }
    // Map the rounded PCM interval back to the exact chart interval.
    return {buffer,rate,scale:(to()-from())*rate/buffer.duration};
  }
  function start(rewind=false) {
    if (!active) return;
    try {
      // Resume synchronously in the play gesture, before doing any processing.
      const resuming = context.state === 'running' ? null : context.resume();
      prepared ??= prepare();
      const {buffer,rate,scale} = prepared;
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.loop = !!range;
      node.loopEnd = buffer.duration;
      node.playbackRate.value = rate;
      const gain = context.createGain();
      const filter = focus ? context.createBiquadFilter() : null;
      if (filter) {
        filter.type = 'lowpass';
        filter.frequency.value = 180;
        filter.Q.value = -3;
        node.connect(filter);
      }
      (filter || node).connect(gain);
      gain.connect(context.destination);
      // Finish preparing the next source before fading out its predecessor.
      stop();
      if (rewind || cursor >= to()) cursor = from();
      const offset = (cursor-from())*rate/scale;
      const started = context.currentTime;
      const remaining = range ? Infinity : (buffer.duration-offset)/rate;
      const finish = started+remaining, ramp = Math.min(fade,remaining/2);
      const peak = level*(ramp/fade); // Keep the crossfade bounded even at EOF.
      gain.gain.setValueAtTime(0,started);
      gain.gain.linearRampToValueAtTime(peak,started+ramp);
      if (!range) {
        gain.gain.setValueAtTime(peak,finish-ramp);
        gain.gain.linearRampToValueAtTime(0,finish);
      }
      node.onended = () => {
        node.disconnect();
        filter?.disconnect();
        gain.disconnect();
        if (source?.node !== node) return;
        source = null;
        clearInterval(timer);
        cursor = duration;
        report();
      };
      node.start(started,offset);
      source = {node,gain,started,finish,ramp,scale,loop:range};
      timer = setInterval(report,33);
      resuming?.catch(() => {
        if (source?.node !== node) return;
        stop();
        report();
        emit('error','Playback is blocked. Allow audio and press Play again.');
      });
    } catch (error) {
      stop();
      emit('error','Could not play this recording. ' + error.message);
    }
  }
  function change(update, rewind=false) {
    update();
    prepared = null;
    if (source) start(rewind);
    else if (rewind) cursor = from();
    report();
  }
  function ensureContext() {
    context ??= new (window.AudioContext || window.webkitAudioContext)();
  }
  async function decode(file) {
    ensureContext();
    return context.decodeAudioData(await file.arrayBuffer());
  }
  function peaks() {
    if (!original) return [];
    if (waveform) return waveform;
    const count = Math.min(1550,original.length);
    const levels = new Float64Array(count);
    for (let c=0; c<original.numberOfChannels; c++) {
      const samples = original.getChannelData(c);
      for (let i=0,lo=0; i<count; i++) {
        const hi = Math.floor((i+1)*samples.length/count);
        let energy=0, peak=0;
        for (let k=lo; k<hi; k++) {
          const value=samples[k];
          energy += value*value;
          if (value > peak) peak = value;
          else if (-value > peak) peak = -value;
        }
        levels[i] += .8*Math.sqrt(energy/(hi-lo)) + .2*peak;
        lo=hi;
      }
    }
    const scale = levels.slice().sort()[Math.floor(count*.995)] || Math.max(...levels) || 1;
    waveform = Array.from(levels,v=>Math.round(1000*Math.sqrt(Math.min(1,v/scale)))/1000);
    return waveform;
  }
  return {
    decode,
    originalBuffer() { return original || null; },
    peaks,
    async load(file, decodedBuffer=null) {
      const ticket = ++generation;
      stop();
      active = original = prepared = soloAudio = soloFile = range = waveform = null;
      focus = false;
      speed = 1;
      duration = cursor = 0;
      report();
      if (!file) return 0;
      ensureContext();
      const audio = decodedBuffer || await decode(file);
      if (ticket !== generation) return 0;
      active = original = audio;
      duration = audio.duration;
      return duration;
    },
    async setSolo(file) {
      if (!original) return;
      const ticket = ++generation;
      const lowpass = file === 'lowpass';
      if (file && !lowpass && file !== soloFile) {
        let audio = await decode(file);
        if (ticket !== generation) return;
        // Encoder padding can vary by a few frames. Keep the mix timeline
        // and the precise loop period even on a shorter stem at EOF.
        if (audio.length !== original.length) {
          const aligned = context.createBuffer(audio.numberOfChannels,original.length,original.sampleRate);
          for (let c=0; c<audio.numberOfChannels; c++) {
            aligned.getChannelData(c).set(audio.getChannelData(c).subarray(0,original.length));
          }
          audio = aligned;
        }
        soloAudio = audio;
        soloFile = file;
      }
      const next = file && !lowpass ? soloAudio : original;
      if (next !== active) change(() => { active = next; focus = lowpass; });
      else if (focus !== lowpass) {
        // Crossfade the filter without re-stretching the mix.
        focus = lowpass;
        if (source) start();
        report();
      }
    },
    loop(pair) {
      if (!active) return;
      const a = Math.max(0,pair?.[0]), b = Math.min(duration,pair?.[1]);
      const sr = active.sampleRate;
      const next = pair?.length === 2 && Math.round(a*sr) < Math.round(b*sr) ? [a,b] : null;
      if (next?.[0] === range?.[0] && next?.[1] === range?.[1]) return;
      change(() => { range = next; }, !!next);
    },
    seek(t) {
      const playing = !!source;
      stop();
      cursor = position(t);
      if (playing && cursor < to()) start();
      report();
    },
    play(t) {
      stop();
      if (t !== undefined) cursor = position(t);
      start();
      report();
    },
    pause() { stop(); report(); },
    rate(value) {
      if (Number.isFinite(value) && value >= .25 && value <= 4 && value !== speed) {
        change(() => { speed = value; });
      }
    }
  };
}
