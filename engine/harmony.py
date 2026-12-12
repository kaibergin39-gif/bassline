"""Beat tracking and chord transcription for steady-tempo practice tracks."""
import numpy as np


def _onsets(y, sr):
    """Spectral flux at 100 Hz, balanced across bass and percussion bands."""
    n = 2 ** int(round(np.log2(sr * .042)))
    hop = max(1, round(sr / 100))
    win = np.hanning(n).astype('f')
    frames = np.lib.stride_tricks.sliding_window_view(
        np.pad(y, n // 2), n)[::hop]
    edges = [0] + [round(f * n / sr) for f in (140, 540, 2500)] + [n // 2 + 1]
    result = []
    prev = np.zeros(n // 2 + 1, 'f')
    for start in range(0, len(frames), 512):
        mag = np.abs(np.fft.rfft(frames[start:start + 512] * win))
        spec = np.log1p(mag * (3000 / n))
        flux = np.maximum(0, np.diff(spec, axis=0, prepend=prev[None]))
        result.append([flux[:, a:b].mean(axis=1) for a, b in zip(edges, edges[1:])])
        prev = spec[-1]
    values = np.hstack(result)
    values /= 1e-8 + np.mean(values ** 2, axis=1, keepdims=True) ** .5
    return values, sr / hop


def _tempo(onsets, rate):
    """Score beat candidates from periodicity and harmonics in spectral flux."""
    n = len(onsets[0])
    length = max(32768, 2 ** int(np.ceil(np.log2(n * 8))))
    z = onsets - onsets.mean(axis=1, keepdims=True)
    spec = np.abs(np.fft.rfft(z, n=length, axis=1))
    periodic = np.fft.irfft(np.sum(spec ** 2, axis=0))
    periodic /= max(1e-8, periodic[0])
    strength = np.sum(spec, axis=0)
    strength /= 1e-8 + strength.max()
    grid = np.arange(53, 211, .025)
    lags = np.arange(len(periodic))
    frequencies = np.arange(len(strength)) * rate * 60 / length

    def ac(k):
        return np.interp(k * rate * 60 / grid, lags, periodic)

    def energy(k):
        return np.interp(grid * k, frequencies, strength)

    likelihood = (.60 * ac(1) + .25 * ac(2) + .15 * ac(4) +
                  .48 * energy(1) + .27 * energy(2) + .14 * energy(.5) + .11 * energy(4))
    prior = np.exp(-.5 * (np.log2(grid / 112) / 1.45) ** 2)
    bpm = grid[np.argmax((likelihood + .08) * prior)]
    # The autocorrelation grid is quantized to ~10 ms. Refine the chosen
    # period against the spectrum to avoid accumulating that error.
    peak = .5 * energy(1) + .3 * energy(2) + .1 * energy(.5) + .1 * energy(4)
    nearby = np.abs(grid - bpm) < min(1.5, 85 * rate / n)
    refined = grid[nearby][np.argmax(peak[nearby])]
    if peak[nearby].max() > .1:
        bpm = refined
    if abs(bpm - round(bpm)) < min(.32, .16 * rate * 60 / n):
        bpm = round(bpm)
    return float(round(bpm, 3))


def _pitch_features(y, sr):
    """Interpolated spectral peaks, chroma and low-register evidence."""
    width = int(sr * .275)
    n = 2 ** int(np.ceil(np.log2(width * 1.4)))
    win = np.hanning(width).astype('f')
    hop = int(sr * .05)
    frames = np.lib.stride_tricks.sliding_window_view(
        np.pad(y, width // 2), width)[::hop]
    rows = []
    lo, hi = round(31 * n / sr), round(1500 * n / sr)
    side = round(13 * n / sr)
    for start in range(0, len(frames), 128):
        spec = np.abs(np.fft.rfft(frames[start:start + 128] * win, n))[:, :hi + side + 1] + 1e-9
        s = spec[:, lo:hi]
        t, p = np.nonzero((s > spec[:, lo-1:hi-1]) & (s >= spec[:, lo+1:hi+1]) &
                          (s > s.max(axis=1, keepdims=True) * .06))
        p += lo
        mag = spec[t, p]
        a, b, c = np.log([spec[t, p-1], mag, spec[t, p+1]])
        hz = (p + .5 * (a-c) / (a - 2*b + c - 1e-7)) * sr / n
        pitch = 69 + 12 * np.log2(hz / 440)
        side_energy = (spec[t, p-side] + spec[t, p+side]) * .5
        salience = mag * np.maximum(0., 1 - 1.7 * side_energy / mag) ** 2
        rows.append((t+start, pitch, salience))
    t, pitch, level = map(np.concatenate, zip(*rows))
    tune = np.angle(np.sum(level * np.exp(2j * np.pi * pitch))) / (2 * np.pi)
    pitch -= tune
    nearest = np.round(pitch)
    level *= np.exp(-.5 * ((pitch - nearest) / .215) ** 2)
    level /= width
    chroma = np.zeros((len(frames), 12))
    bass = np.zeros_like(chroma)
    where = (t, nearest.astype(int) % 12)
    np.add.at(chroma, where, level ** .82 * np.clip((pitch - 38) / 17, .1, 1))
    np.add.at(bass, where, level * np.clip((56 - pitch) / 6, 0, 1))
    # Preserve sustained tones and suppress irregular, short-lived peaks.
    for features in (chroma, bass):
        x = np.pad(features, ((1, 1), (0, 0)), 'edge')
        features[:] = np.minimum(x[1:-1], np.maximum(x[:-2], x[2:]))
    return np.arange(len(frames)) * hop / sr, chroma, bass


def _averages(times, features, boundaries):
    idx = np.searchsorted(times, boundaries)
    sums = np.vstack((np.zeros((1, features.shape[1])), features.cumsum(axis=0)))
    return np.diff(sums[idx], axis=0) / np.maximum(1, np.diff(idx))[:, None]


def _unit(values, floor=1e-8):
    return values / np.maximum(floor, np.linalg.norm(values, axis=-1, keepdims=True))


def _downbeat(flux, rate, beat, beats, ts, chroma):
    """Fold onsets over the pulse, then rank possible bar phases."""
    onset = flux.mean(axis=0)
    times = np.arange(len(onset)) / rate
    bins = 96
    phase = np.round(times * bins / beat).astype(int) % bins
    histogram = np.bincount(phase, weights=onset, minlength=bins)
    kernel = np.exp(-.5 * (np.arange(-12, 13) * beat / bins / .016)**2)
    smooth = np.convolve(np.tile(histogram, 3), kernel, 'same')[bins:2*bins]
    first = np.argmax(onset > .22 * onset.max()) / rate
    pulse = beat * (np.argmax(smooth) / bins)
    pulse += round((first - pulse) / beat) * beat
    bounds = np.arange(pulse, times[-1], beat)
    if len(bounds) >= beats * 3:
        # Harmony changes concentrate on downbeats even when snare hits
        # on beats two and four are the loudest events in the mix.
        harmonic = _unit(_averages(ts, chroma, bounds))
        novelty = 1 - (harmonic * np.roll(harmonic, 1, axis=0)).sum(axis=1)
        n = len(novelty) // beats
        score = novelty[:n * beats].reshape(n, beats).mean(axis=0)
        if abs(first - pulse) < beat * .17:
            score[0] += .11
        pulse += int(np.argmax(score)) * beat
    return max(0., round(float(pulse), 4))


def _measure_grid(y, sr, offset, beat, beats, detect_breaks, flux, rate, ts, features):
    duration = len(y) / sr
    count = max(1, int(np.ceil((duration - offset) / beat - .15)))
    bounds = offset + np.arange(count + 1) * beat
    onset = flux.mean(axis=0)
    indices = ((bounds - beat * .13) * rate).astype(int).clip(0, len(onset))
    attacks = np.array([onset[a:b].max(initial=0.) for a, b in zip(indices, indices[1:])])
    middle = np.median(attacks)
    # A sustained final chord or a long MP3 tail should not add empty systems.
    active = np.where(attacks > max(.47 * middle, .14 * attacks.max()))[0]
    if active.size and count > 2 * beats:
        count = min(count, int(active[-1] + 1))

    breaks = set()
    if detect_breaks and beats == 4 and count >= 40:
        # Only shorten a bar if a stop precedes a restart whose next four
        # bars strongly match a previous passage at the new phase.
        harmony = _unit(_averages(ts, features, bounds))
        levels = np.array([np.sqrt(np.mean(y[max(0, int((t+.1*beat)*sr)):
                                           max(0, int((t+.8*beat)*sr))]**2))
                           for t in bounds[:count-1]])
        quiet = .26 * np.median(levels)
        for i in range(18, count-16, 2):
            if (i - 2*len(breaks)) % 4 != 2 or levels[i-2:i].max() > quiet:
                continue
            if levels[i] < 2 * quiet or attacks[i] < .6 * middle:
                continue
            excerpt = harmony[i:i+16]
            match = np.array([(excerpt * harmony[k:k+16]).sum()/16 for k in range(i-15)])
            if match[::4].max() > max(.79, match[2::4].max(initial=0.) + .11):
                breaks.add(i - 2)

    bars, i = [], 0
    while i < count:
        length = 2 if i in breaks else beats
        bars.append(dict(start=round(float(offset + i * beat), 6),
                         end=round(float(offset + (i + length) * beat), 6),
                         beats=length, chords=[]))
        i += length
    return bars


_SHARP = 'C C# D D# E F F# G G# A A# B'.split()
_FLAT = 'C Db D Eb E F Gb G Ab A Bb B'.split()


def _key(chroma, active, candidates):
    # Major and minor key profiles weighted toward triad notes and away
    # from semitone clashes, with a cadence bonus for the final chord.
    major = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
    minor = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
    templates = np.array([np.roll(p, i) for p in (major, minor) for i in range(12)])
    if not active.any():
        return 0
    avg = _unit(chroma[active]).mean(axis=0)
    profile = _unit(avg - avg.mean())
    match = np.sum(_unit(templates - templates.mean(axis=1, keepdims=True)) * profile, axis=1)
    scale = np.array([np.roll([1., 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1], r) for r in range(12)])
    in_key = np.sum(_unit(scale - 7/12) * profile, axis=1)
    match += .52 * np.concatenate((in_key, np.roll(in_key,-3)))
    match[:12] += .035
    match += .11 * np.tile(_unit(chroma[active][0]), 2)
    match += .09 * np.tile(_unit(chroma[active][-1]), 2)
    # Match likely triads to scale degrees, giving extra weight to
    # tonic interpretations that start or finish the progression.
    labels = candidates[active].argmax(axis=1)
    support = np.bincount(labels, minlength=24) / len(labels)
    for root in range(12):
        idx = [(root+d) % 12 for d in (0,5,7)] + [12+(root+d)%12 for d in (2,4,9)]
        fit = support[idx].sum()
        match[root] += .64*fit
        match[12+(root+9)%12] += .64*fit
    match[labels[0]] += .14
    match[labels[-1]] += .12
    return int(np.argmax(match))


def _repetitions(fine, scores):
    """Borrow evidence from rhythmically similar repetitions of a phrase.

    Compare short chroma sequences around the target. An exposed guitar
    voicing can disambiguate a later return masked by the singer, and a
    bass entrance can supply the missing root of an earlier chord.
    """
    fine = _unit(fine - fine.mean(axis=1, keepdims=True))
    reliability = np.clip(scores.max(axis=1)-1, .2, 1.6) ** 2.5
    support = np.zeros_like(scores)
    weight = np.zeros(len(scores))
    window = 1 - np.abs(np.arange(-5, 6)) / 10
    # Look up to ~128 bars away. Work one lag at a time for bounded memory.
    for lag in range(2, min(len(scores)-5, 257)):
        sim = (fine[:-lag] * fine[lag:]).sum(axis=1)
        pad = np.pad(sim, 5)
        match = np.convolve(pad, window, 'valid')
        match /= np.convolve(np.pad(np.ones_like(sim), 5), window, 'valid')
        affinity = np.clip((match-.33)/.25, 0, 1.2) ** 2
        # Favor phrase-level returns every four bars in common time.
        if lag % 8:
            affinity /= 8
        early, late = slice(None, -lag), slice(lag, None)
        for a, b in ((early, late), (late, early)):
            w = affinity * reliability[b]
            weight[a] += w
            support[a] += scores[b] * w[:, None]
    share = np.clip(1.38 - .5*scores.max(axis=1), .08, .72)
    mix = share * np.minimum(1, weight / .16)
    return scores * (1-mix[:,None]) + support * (mix/np.maximum(weight,1e-8))[:,None]


def _chords(bars, ts, chroma, bass, y, sr):
    """Decode 24 triads with a larger change cost inside each bar."""
    times = []
    items = []
    for i, bar in enumerate(bars):
        times.append(bar['start'])
        items.append((i, 0))
        if bar['beats'] >= 4 and bar['beats'] % 2 == 0:
            times.append(.5 * (bar['start'] + bar['end']))
            items.append((i, bar['beats'] * 2))
    bounds = np.array(times + [bars[-1]['end']])
    subbounds = np.interp(np.arange(len(items) * 4 + 1) / 4, np.arange(len(bounds)), bounds)
    fine = _averages(ts, chroma, subbounds).reshape(len(items),-1)
    x = _averages(ts, chroma, bounds)
    low = _averages(ts, bass, bounds)
    strength = x.sum(axis=1) + low.sum(axis=1)
    # Require tonal peaks above each window's broadband level. A drum-only
    # track may have plenty of energy and still contain no harmonic cues.
    cuts = np.clip(np.round(bounds * sr).astype(int), 0, len(y))
    rms = np.array([np.sqrt(np.mean(y[a:b]**2)) if b > a else 0
                    for a, b in zip(cuts, cuts[1:])])
    active = strength > np.maximum(.060 * rms ** .82, max(1e-6, np.median(strength)*.265))
    if np.median(np.linalg.norm(_unit(x+low) - 1/np.sqrt(12), axis=1)) < .47:
        active[:] = False
    low = _unit(low, max(1e-7, np.median(strength) * .09))
    x = _unit(x)
    major = [1., -.24, .12, -.23, .72, .01, -.14, .86, 0, .08, .08, .04]
    minor = [1., -.24, .12, .72, -.23, .01, -.14, .86, 0, .08, .14, .01]
    templates = np.array([np.roll(p, i) for p in (major, minor) for i in range(12)])
    tones = np.einsum('ij,kj->ik', x, templates)
    scores = tones + .89 * np.tile(low, (1, 2))
    key = _key(x, active, scores)
    relative = (key + 3 * (key // 12)) % 12
    flats = relative in (1, 3, 5, 8, 10)
    names = _FLAT if flats else _SHARP
    chords = names + [name + 'm' for name in names]
    scores[:, [(relative+i)%12 for i in [0,5,7]]] += .115
    scores[:, [12 + (relative+i)%12 for i in [2,4,9]]] += .115
    scores[~active] = 0.
    scores = _repetitions(fine, scores)
    # Give a mid-bar change full weight only for a clear bass root or
    # a well-defined triad. This keeps passing tones out of the chart.
    for k, (_, at) in enumerate(items):
        if at:
            clarity = (low[k].max() - .60) * 2.5
            if tones[k].max() > 1.45 and tones[k-1].max() > 1.45:
                clarity = 1
            scores[k] *= .25 + .75 * np.clip(clarity, 0, 1)
            active[k-1] |= active[k] and scores[k-1].max() > .6
    back = []
    # Favor a familiar dominant-to-tonic cadence on ambiguous changes.
    motion = np.zeros((24, 24))
    dominant = (key + 7) % 12
    motion[dominant, key] = .105
    motion[12+(relative+2)%12, (relative+7)%12] = .075
    best = scores[0]
    changes = 1 - np.eye(24)
    for k in range(1, len(items)):
        cost = .40 if items[k][1] else .045
        transitions = best[:, None] - cost * changes
        if not items[k][1] and active[k] and active[k-1]:
            transitions += motion
        back.append(transitions.argmax(axis=0))
        best = scores[k] + transitions.max(axis=0)
    trail = [int(best.argmax())]
    for step in reversed(back):
        trail.append(int(step[trail[-1]]))
    for k, ((i, at), label) in enumerate(zip(items, reversed(trail))):
        if not active[k]:
            continue
        queue = bars[i]['chords']
        if not queue or queue[-1]['name'] != chords[label]:
            queue.append(dict(at=at, name=chords[label]))
    return chords[key]


def analyze(samples, sr, bpm=None, offset=None, beats=4, detect_breaks=True, side=None):
    """Estimate a steady grid, key and major/minor chords from mono PCM.

    Optional side is (left - right)/2. Beat counts use quarter-note units,
    and each chord's 'at' is measured in sixteenth notes from the bar start.
    """
    y = np.asarray(samples, dtype=np.float32)
    if y.ndim != 1 or len(y) == 0 or sr < 8000:
        raise ValueError("Choose a mono signal sampled at 8 kHz or higher.")
    beats = int(beats)
    if beats < 1:
        raise ValueError("Time signature must have at least one beat")
    flux, rate = _onsets(y, sr)
    bpm = _tempo(flux, rate) if bpm is None else float(bpm)
    if not 10 <= bpm <= 500:
        raise ValueError("Tempo must be between 10 and 500 BPM")
    beat = 60. / bpm
    ts, chroma, bass = _pitch_features(y, sr)
    if side is not None and np.shape(side) != y.shape:
        raise ValueError('The side and mono signals must have matching lengths.')
    if side is not None and np.max(np.abs(side)) > 1e-5:
        _, stereo, _ = _pitch_features(np.asarray(side, dtype=np.float32), sr)
        # Side information can reveal panned guitars hidden by lead vocals.
        ratio = np.sum(chroma) / (np.sum(stereo) + 1e-8)
        chroma += stereo * min(2., .37 * ratio)
    offset = _downbeat(flux, rate, beat, beats, ts, chroma) if offset is None else float(offset)
    if not 0 <= offset < len(y) / sr:
        raise ValueError('The first beat must be inside the recording.')
    bars = _measure_grid(y, sr, offset, beat, beats, detect_breaks, flux, rate, ts, chroma)
    key = _chords(bars, ts, chroma, bass, y, sr)
    return dict(bpm=bpm, offset=offset, key=key, bars=bars)
