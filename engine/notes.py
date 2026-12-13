"""Local note models. All detections are fitted to the chart's existing beats."""
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import subprocess
import tempfile
import wave

ROOT = Path(os.environ.get('BASSLINE_ROOT', Path(__file__).resolve().parents[1]))
MODELS = ROOT / '.models' / 'notes'
RUNTIME = ROOT / '.runtime' / 'notes'
FILO = MODELS / 'filobass.pth'
FILO_SHA = 'cbc792a1b6b6002a73ee0a433c0fe5e097ee728034fe2ea70b24bd06b5026e84'
BASIC = MODELS / 'nmp.mlpackage'
BASIC_BIN = RUNTIME / 'basicpitch'
MUSCRIPTOR = MODELS / 'muscriptor-medium' / 'model.safetensors'
LARGE = MODELS / 'muscriptor-large' / 'model.safetensors'
LARGE_BYTES = 5465642136
MUSCRIPTOR_BIN = RUNTIME / 'muscriptor' / 'bin' / 'muscriptor'


def worker_env():
    """Local note workers need neither account credentials nor web access."""
    env = {k: os.environ[k] for k in ('HOME', 'TMPDIR', 'LANG', 'LC_ALL') if k in os.environ}
    env.update(PATH=os.defpath, BASSLINE_ROOT=str(ROOT), HF_HUB_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1',
               HF_HUB_DISABLE_IMPLICIT_TOKEN='1', PYTHONNOUSERSITE='1')
    return env


def catalog():
    """Only stat local files. Opening the preferences must not load PyTorch."""
    def item(label, ready, hint):
        return dict(label=label, available=bool(ready), reason='' if ready else hint)

    def has_size(path, size):
        try:
            return path.stat().st_size == size
        except OSError:
            return False

    return {
        'filobass': item('FiloBass + Bassline', has_size(FILO, 98882013) and importlib.util.find_spec('torch'),
                         'Run setup/install_notes.py filobass with Python 3 and PyTorch.'),
        'basicpitch': item('Basic Pitch + Bassline', os.access(BASIC_BIN, os.X_OK)
                           and (BASIC / 'Manifest.json').is_file(),
                           'Run setup/install_notes.py basicpitch with Python 3 on Mac.'),
        'tsumugi': item('Tsumugi Bass v2', os.access(RUNTIME/'tsumugi/bin/python', os.X_OK)
                         and (RUNTIME/'tsumugi/bass-v2.ready').is_file()
                         and (RUNTIME/'tsumugi/tsumugi-source.zip').is_file()
                         and has_size(MODELS/'tsumugi-bass-v2.pth', 57169753),
                         'Run setup/Install Expert Models.command on Apple Silicon.'),
        'crepe': item('CREPE Notes', os.access(RUNTIME/'crepe/bin/python', os.X_OK)
                       and (RUNTIME/'crepe/ready-v1').is_file(),
                       'Run setup/Install Expert Models.command on Apple Silicon.'),
        'muscriptor_large': item('MuScriptor Large', os.access(MUSCRIPTOR_BIN, os.X_OK)
                                  and has_size(LARGE, LARGE_BYTES),
                                  'Review the model terms, then run setup/Install MuScriptor Large.command.'),
        'muscriptor': item('MuScriptor Medium', os.access(MUSCRIPTOR_BIN, os.X_OK) and MUSCRIPTOR.is_file(),
                           'Requires the MuScriptor non-commercial licence and a local Medium checkpoint.'),
    }


def _basic_frames(audio, progress):
    """Run at two octaves so the low strings have harmonics in the model's best range."""
    import numpy as np
    # Spotify Basic Pitch ICASSP 2022 uses 43,844 samples at 22,050 Hz,
    # 172 frames, starting at piano A0 (MIDI 21). Trim 15 frames each side.
    def decode(values, octave):
        blocks = values.reshape(-1, 2, 172, 88)
        pitches = 2 + octave * 12
        usable = blocks[:, :, 15:-15, pitches:pitches+38].transpose(1, 0, 2, 3)
        samples = (np.arange(len(blocks))[:, None] * (43844 - 30*256)
                   + 256 * np.arange(142))
        times = samples.ravel() / 22050 * (1 + octave)
        return times, *usable.reshape(2, -1, 38)

    passes = []
    with tempfile.TemporaryDirectory(prefix='bassline-pitch-') as tmp:
        source, target = Path(tmp) / 'input', Path(tmp) / 'frames'
        for octave in (0, 1):
            step = 2 << octave
            audio[:len(audio)//step*step].reshape(-1, step).mean(axis=-1, dtype='f').tofile(source)
            with subprocess.Popen([str(BASIC_BIN), str(BASIC), str(source), str(target)],
                                  env=worker_env(), stdin=subprocess.DEVNULL,
                                  stdout=subprocess.PIPE, text=True) as worker:
                for line in worker.stdout:
                    if line.startswith('progress '):
                        fraction = min(1., float(line.split()[1]))
                        progress((octave + fraction) / 2, 'Reading bass notes with Basic Pitch')
                if worker.wait():
                    raise RuntimeError('Core ML could not run Basic Pitch. Reinstall the Basic Pitch pack.')
            passes.append(decode(np.fromfile(target, 'f'), octave))

    (times, p, a), (slow, p2, a2) = passes
    idx = np.searchsorted(slow, times).clip(1, len(slow)-1)
    idx -= (times - slow[idx-1] < slow[idx] - times)
    return times, .52*p + .48*p2[idx], .52*a + .48*a2[idx]


def _filo_frames(audio, progress):
    if __package__:
        from .notes_filo import frames
    else:
        from notes_filo import frames
    with FILO.open('rb') as file:
        sha = hashlib.sha256()
        for block in iter(lambda: file.read(1024*1024), b''):
            sha.update(block)
        if sha.hexdigest() != FILO_SHA:
            raise ValueError('The FiloBass checkpoint is incomplete or damaged. Reinstall the model.')
        file.seek(0)
        return frames(audio, file, progress)


def _events_to_frames(events, duration, *, lead=0., low=23, high=60):
    """Extract bass instruments from a time-aligned event stream."""
    import numpy as np
    times = np.arange(0, duration, .01)
    frames = np.zeros((len(times), high-low+1), dtype='f')
    attacks = np.zeros_like(frames)
    active = {}
    for item in events:
        if item['type'] == 'start':
            instrument = item['instrument'].lower().replace('_', ' ')
            if ('bass' in instrument and not any(x in instrument for x in
                    ('bassoon', 'bass drum', 'bass clarinet', 'bass sax', 'bass trombone'))
                    and low <= item['pitch'] <= high):
                active[item['index']] = item
        elif item['type'] == 'end':
            start = active.pop(item['start_event_index'], None)
            if start is None:
                continue
            left, right = np.searchsorted(times, (start['start_time'] - lead, item['end_time'] - lead))
            if left < right:
                col = start['pitch'] - low
                frames[left:right, col] = 1
                attacks[left, col] = 1
    return times, frames, attacks


def _external_frames(audio, progress, model):
    """Run one private, offline pack on the same mono samples as Solo bass."""
    import numpy as np
    if model not in ('tsumugi', 'crepe'):
        raise ValueError('Unknown note model.')
    label = catalog()[model]['label']
    with tempfile.TemporaryDirectory(prefix='bassline-notes-') as tmp:
        source, target = Path(tmp)/'bass.wav', Path(tmp)/'notes.json'
        with wave.open(str(source), 'wb') as wav:
            wav.setparams((1,2,44100,len(audio),'NONE','not compressed'))
            wav.writeframes(np.clip(np.rint(audio*32768), -32768, 32767).astype('<i2').tobytes())
        command = [str(RUNTIME/model/'bin/python'), '-I', '-B', '-u',
                   str(Path(__file__).with_name(model+'_worker.py')), str(source), str(target)]
        message = 'Transcribing isolated bass with '+label
        progress(0, message)
        with subprocess.Popen(command, env=worker_env(), stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True) as worker:
            for line in worker.stdout:
                if line.startswith('progress '):
                    try:
                        fraction=float(line.split()[1])
                    except (ValueError, IndexError):
                        continue
                    if 0 <= fraction <= 1:
                        progress(fraction, message)
            if worker.wait() or not target.is_file():
                raise ValueError(label+' could not run. Reinstall the model or try a shorter passage.')
        if target.stat().st_size>32*1024*1024:
            raise ValueError('Note results are too large. Try a shorter passage.')
        return _timed_frames(json.loads(target.read_text()),len(audio)/44100)


def _timed_frames(records, duration):
    """Translate sounding MIDI events, preserving repeated attacks and silence."""
    if not isinstance(records,list) or len(records)>max(1000, duration*100):
        raise ValueError('Invalid note list.')
    events=[]
    for i,rec in enumerate(records):
        if not isinstance(rec,dict):
            raise ValueError('Invalid note event.')
        pitch,start,end=(rec.get(key) for key in ('pitch','start','end'))
        if (type(pitch) is not int or not 0<=pitch<=127 or
                not all(type(v) in (float,int) and math.isfinite(v) for v in (start,end)) or end<=start):
            raise ValueError('Invalid note timing or pitch.')
        if end<=0 or start>=duration or not 16<=pitch<=64:
            continue
        events.extend([dict(type='start',instrument='bass',index=i,start_time=max(0.,start),pitch=pitch),
                       dict(type='end',start_event_index=i,end_time=min(end,duration))])
    return _events_to_frames(events,duration,low=16,high=64)


def _muscriptor_frames(audio, progress, *, large=False):
    import numpy as np
    with tempfile.TemporaryDirectory(prefix='bassline-score-') as tmp:
        source, target = Path(tmp) / 'clip.wav', Path(tmp) / 'events.json'
        # A note already sounding at the cut can lose its attack or release.
        # Give exposed edges silence, then map events back to the original grid.
        lead = 11025 if np.max(np.abs(audio[:2205]), initial=0.) > .001 else 0
        tail = 22050 if np.max(np.abs(audio[-2205:]), initial=0.) > .001 else 0
        with wave.open(str(source), 'wb') as wav:
            wav.setparams((1, 2, 44100, lead + len(audio) + tail, 'NONE', 'not compressed'))
            # Reverse the signed PCM conversion exactly for cached stems.
            pcm = np.clip(np.rint(audio * 32768), -32768, 32767).astype('<i2')
            wav.writeframesraw(bytes(2 * lead))
            wav.writeframesraw(pcm.tobytes())
            wav.writeframes(bytes(2 * tail))
        size = 'Large' if large else 'Medium'
        progress(.1, 'Transcribing the isolated bass track with MuScriptor '+size)
        command = [str(MUSCRIPTOR_BIN), 'transcribe', str(source), '--model', str(LARGE if large else MUSCRIPTOR),
                   '--format', 'json', '--output', str(target)]
        result = subprocess.run(command, env=worker_env(), stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL)
        if result.returncode or not target.exists():
            raise RuntimeError(f'MuScriptor could not run. Check the local {size} model and runtime.')
        return _events_to_frames(json.loads(target.read_text()), len(audio) / 44100, lead=lead / 44100)


def _hybrid(audio, cells, times, frames, attacks, *, filo):
    """Combine the model's pitch class with partials and articulation in the bass.

    Both networks sometimes lock onto the second harmonic of electric bass.
    A positive joint score preserves agreement. In a conflict, the fundamental,
    partials and candidate octave provide the deciding evidence. FiloBass
    attacks remain reliable on notes with weak sustained frame predictions.
    """
    import numpy as np
    if __package__:
        from . import bass
    else:
        import bass
    stem = audio[:len(audio)//10*10].reshape(-1, 10).mean(axis=-1)
    starts = np.array([c[2] for c in cells])
    widths = np.array([c[3] for c in cells])
    width = np.median(widths)
    scores, energy, salience, _ = bass._features(stem, starts, width, 4410)
    level = max(.0001, np.percentile(energy, 90))
    sounding = np.zeros_like(scores)
    hit = np.zeros_like(scores)
    for i, (t, w) in enumerate(zip(starts, widths)):
        left, right = np.searchsorted(times, (t + .10*w, t + .86*w))
        if left < right:
            sounding[i] = frames[left:right].mean(axis=0)
        radius = min(.085, .42*w)
        lo, hi = np.searchsorted(times, (t-radius, t+radius))
        hit[i] = attacks[lo:hi].max(axis=0, initial=0.)

    raw = sounding + (.68 if filo else .24) * hit
    related = np.zeros_like(raw)
    related[:, 12:] = raw[:, :-12]
    related[:, :-12] = np.maximum(related[:, :-12], raw[:, 12:])
    neural = np.maximum(raw, .78 * related)
    joint = scores + .45 * neural
    if filo:
        weak = salience < level*.15
        joint[weak] = raw[weak]
    pitch = joint.argmax(axis=1)
    k = np.arange(len(cells))
    support = neural[k, pitch]
    if filo:
        # FiloBass can miss soft sine-like tones completely. Retain the
        # spectral estimate on strongly voiced cells, marked for review.
        voiced = (salience > level*.35) & ((support > .075) | (energy > .36*level))
        voiced |= weak & (raw[k, pitch] > .50)
    else:
        voiced = (salience > level*.30) & (support > .19)
    active = voiced & (energy > level*.22) & (starts < len(audio)/44100 - .02)
    notes = np.where(active, pitch + 23, 0)
    review = (joint[k, pitch] - np.partition(joint, -2, axis=1)[:, -2] < .08)
    review |= (support < .32) | (energy < level*.37)
    if filo:
        review |= raw.argmax(axis=1) != pitch
    rise, reset = bass._attacks(stem, 4410, starts, width, notes)
    bass._octaves(notes, scores, review, reset)
    onset = ((rise > .48) | ((reset > .3) & (rise > .24)) | (reset > .53)
             | ((hit[k, pitch] > .60) & (rise > .19)))
    if filo:
        onset |= hit[k, pitch] > .30
    onset[1:] &= (energy[1:] > .65*energy[:-1]) | (rise[1:] > .65)
    for i, (_, at, _, _) in enumerate(cells):
        if notes[i]:
            yield i, int(notes[i]), onset[i], review[i]
        elif at and notes[i-1] and energy[i] > max(.03 * level, .50 * energy[i-1]):
            # Keep a gradually fading pluck while its partials remain stable.
            if scores[i, notes[i-1] - 23] > .94:
                notes[i] = notes[i-1]
                yield i, int(notes[i]), False, False


def _event_ticks(audio, cells, times, frames, attacks, low=23):
    import numpy as np
    # External activity gate avoids hallucinations in silent bars and stem bleed.
    rms = []
    for _, _, t, w in cells:
        samples = audio[max(0, round(t*44100)):max(0, round((t+w)*44100))]
        rms.append(float(np.sqrt(np.mean(samples**2))) if len(samples) else 0)
    level = max(.0001, np.percentile(rms, 90))
    for i, ((_, _, t, w), energy) in enumerate(zip(cells, rms)):
        if energy < max(.00003, level * .075):
            continue
        left, right = np.searchsorted(times, (t + .10*w, t + .86*w))
        if left >= right:
            continue
        sounding = frames[left:right].mean(axis=0)
        # Repeated pitches need a new attack close to the grid point.
        radius = min(.085, .42*w)
        lo, hi = np.searchsorted(times, (t - radius, t + radius))
        attack = attacks[lo:hi].max(axis=0, initial=0.)
        rank = sounding + .28*attack
        best = int(rank.argmax())
        strength, hit = float(sounding[best]), float(attack[best])
        if strength < .32 and not (hit > .64 and strength > .11):
            continue
        margin = rank[best] - np.partition(rank, -2)[-2]
        review = strength < .6 or margin < .10 or energy < .30*level
        yield i, low + best, hit >= .30, review


def _quantize(audio, bars, division, detections, model):
    """Choose one sounding note per cell. Beat times can vary across the song."""
    tick = 16 // division
    cells = []
    for bar in bars:
        count = bar['beats'] * 4 // tick
        width = (bar['end'] - bar['start']) / count
        bar['notes'] = []
        cells.extend((bar, i*tick, bar['start'] + i*width, width) for i in range(count))

    if model in ('muscriptor', 'muscriptor_large', 'mirelo', 'klangio', 'tsumugi', 'crepe'):
        low = 23 if model in ('muscriptor', 'muscriptor_large') else 16
        ticks = _event_ticks(audio, cells, *detections, low=low)
    else:
        ticks = _hybrid(audio, cells, *detections, filo=model == 'filobass')
    for i, pitch, onset, review in ticks:
        bar, at, _, _ = cells[i]
        row = bar['notes']
        if (not onset and row and row[-1]['midi'] == pitch
                and row[-1]['at'] + row[-1]['len'] == at):
            row[-1]['len'] += tick
            continue
        note = dict(at=at, len=tick, midi=pitch)
        if review:
            note['review'] = True
        row.append(note)


def transcribe(bass, bars, division, model, progress):
    """Write notes from the 44.1 kHz mono bass stem. Pitches are sounding MIDI."""
    if not bars:
        return
    if division not in (4, 8, 16):
        raise ValueError('Choose a quarter, eighth or sixteenth note grid.')
    option = catalog().get(model)
    if option is None:
        raise ValueError('Unknown note model.')
    if not option['available']:
        raise ValueError(option['reason'])
    progress(0, 'Loading ' + option['label'])
    detect = dict(basicpitch=_basic_frames, filobass=_filo_frames, muscriptor=_muscriptor_frames)
    def report(x, text):
        progress(.96*x, text)
    if model in ('tsumugi', 'crepe'):
        result = _external_frames(bass, report, model)
    elif model == 'muscriptor_large':
        result = _muscriptor_frames(bass, report, large=True)
    else:
        result = detect[model](bass, report)
    _quantize(bass, bars, division, result, model)
    progress(1., 'Fitted notes to the bar lines')
