"""Beat-synchronous monophonic bass tracking. Pitch is always sounding MIDI."""
import numpy as np


_LOW = 23  # Low B on a five-string bass.


def _features(stem, starts, width, sr):
    """Estimate pitch candidate scores, signal energy and pitch confidence."""
    size = int(min(.24, width * .91) * sr)
    nfft = 4096
    frame = np.hanning(size).astype('f')
    freq = 440 * 2 ** ((np.arange(_LOW, 61) - 69) / 12)
    # Allow mild detuning and sharp attacks. Interpolating the FFT avoids
    # collisions between close pitches on the lowest strings.
    tuning = 2 ** (np.array([-.20, 0, .20]) / 12)
    bins = (freq[:, None, None] * tuning[None, :, None]
            * np.arange(1, 9) * nfft / sr)
    idx = bins.round().astype(int)
    delta = (bins - idx).astype('f')
    weight = np.array([1, .76, .62, .48, .36, .29, .26, .23])
    results = []
    for i in range(0, len(starts), 256):
        loc = starts[i:i+256]
        centers = ((loc + width * .5) * sr).round().astype(int)
        times = centers[:, None] + np.arange(size) - size // 2
        y = stem[times.clip(0, len(stem)-1)]
        spec = np.abs(np.fft.rfft(frame * y, nfft)) * (4 / size)
        mid = spec[:, idx]
        left, right = spec[:, idx-1], spec[:, idx+1]
        partial = mid + .5 * delta * (right-left + delta * (right+left-2*mid))
        score = (partial * weight).sum(axis=-1)
        # A missing fundamental is common, but a subharmonic supported by
        # only one strong peak is a poor explanation.
        top = spec[:, 24:280].max(axis=1)[:, None, None] + 1e-8
        score -= np.maximum(.15*top - partial[..., 0], 0) * 1.15
        score = score.max(axis=-1)
        mx = score.max(axis=1)
        confidence = (mx - np.partition(score, -2, axis=1)[:, -2]) / (mx + 1e-9)
        energy = np.mean(y**2, axis=-1)**.5
        results.append(np.column_stack([energy, mx, confidence, score / (mx[:, None]+1e-9)]))
    data = np.concatenate(results)
    return data[:, 3:], data[:, 0], data[:, 1], data[:, 2]


def _attacks(stem, sr, times, width, notes):
    """Amplitude rises and harmonic phase resets reveal replucked notes."""
    hop = int(sr * .005)
    y = stem[:len(stem)//hop*hop].reshape(-1, hop)
    env = np.mean(y*y, axis=-1)
    env = np.sqrt(np.convolve(env, np.ones(5)/5, mode='same'))
    centers = np.round(times * sr / hop).astype(int)[:, None]
    radius = max(3, round(min(.06, width*.28) * sr / hop))
    before = env[(centers + np.arange(-radius, 2)).clip(0, len(env)-1)].min(axis=1)
    after = env[(centers + np.arange(1, radius+2)).clip(0, len(env)-1)].max(axis=1)
    rise = (after - before) / (after + 1e-5)

    # Seven short windows straddling a possible attack. Measure only notes
    # of the same pitch, since a pitch change already indicates a new note.
    indexes = np.flatnonzero((notes[1:] > 0) & (notes[1:] == notes[:-1])) + 1
    resets = np.zeros(len(notes))
    n = int(min(width*.36, .075) * sr)
    window = np.hanning(n)
    offsets = np.linspace(-.31, .31, 7)
    rel = np.round(offsets[:, None] * width * sr).astype(int) + np.arange(n) - n//2
    for i in range(0, len(indexes), 128):
        k = indexes[i:i+128]
        freq = 440 * 2 ** ((notes[k]-69) / 12)
        loc = np.round(times[k, None, None] * sr).astype(int) + rel
        frames = stem[loc.clip(0, len(stem)-1)] * window
        phase = np.exp(-2j * np.pi / sr * freq[:, None, None] * rel)
        amps = np.stack([(frames * phase**h).sum(axis=-1) for h in range(1, 5)], axis=-1)
        norms = np.linalg.norm(amps, axis=2)
        # The outer windows estimate normal phase drift from tuning or vibrato.
        # Compare three hops apart after accounting for this drift.
        spin = amps[:, 1] * amps[:, 0].conj() + amps[:, -1] * amps[:, -2].conj()
        expected = (spin / (np.abs(spin) + 1e-12)) ** 3
        diff = np.linalg.norm(amps[:, 3:] - amps[:, :-3] * expected[:, None], axis=2)
        resets[k] = (diff / (norms[:, 3:] + norms[:, :-3] + 1e-6)).mean(axis=1)
    return rise, resets


def _octaves(notes, scores, unclear, resets):
    """Resolve ambiguous pairs inside an established octave pattern."""
    raw = notes.copy()
    pairs = (raw[1:] - raw[:-1] == 12) & (raw[:-1] > 0)
    for i in range(0, len(notes)-1, 2):
        a, b = raw[i:i+2]
        if b-a == 12 or not raw[max(i-4, 0):i+6].all():
            continue
        if a == b and resets[i+1] < .08:
            continue  # Smooth sustain, no articulation.
        if pairs[max(0, i-16):i+18:2].sum() < 3:
            continue
        # Either the low fundamental or the high offbeat may be obscured.
        # Require spectral support for both pitches, and flag any change.
        rank = scores[i, :-12] * scores[i+1, 12:]
        best = rank.argmax()
        if rank[best] < .58:
            continue
        notes[i:i+2] = best + _LOW, best + _LOW + 12
        unclear[i:i+2] |= raw[i:i+2] != notes[i:i+2]


def transcribe(bass, bars, division=8):
    """Write editable note events to bars from a 44.1 kHz mono bass stem."""
    if not bars:
        return
    sr = 4410
    stem = bass[:len(bass)//10*10].reshape(-1, 10).mean(axis=-1)
    tick = 16 // division
    counts = [b['beats'] * 4 // tick for b in bars]
    starts = np.concatenate([np.linspace(b['start'], b['end'], n, endpoint=False)
                             for b, n in zip(bars, counts)])
    width = np.median(np.diff(starts)) if len(starts)>1 else bars[0]['end'] - bars[0]['start']
    scores, energy, salience, confidence = _features(stem, starts, width, sr)
    level = max(.0001, np.percentile(energy, 90))
    present = ((energy > level*.245) & (salience > level*.38)
               & (starts < len(bass)/44100 - .02))
    # Suppress weak residual partials of a loud note at the edge of a rest.
    present[1:-1] &= ~((salience[1:-1] < salience[:-2]*.35)
                       & (salience[1:-1] < level*.55) & ~present[2:])
    notes = scores.argmax(axis=1) + _LOW
    notes[~present] = 0
    unclear = confidence < .065
    rise, reset = _attacks(stem, sr, starts, width, notes)
    _octaves(notes, scores, unclear, reset)
    onset = (rise > .45) | ((reset > .28) & (rise > .22)) | (reset > .51)
    onset[1:] &= (energy[1:] > .65*energy[:-1]) | (rise[1:] > .65)

    offset = 0
    for bar, count in zip(bars, counts):
        row = []
        for j in range(count):
            k = j + offset
            p = int(notes[k])
            at = j * tick
            active = row and row[-1]['at'] + row[-1]['len'] == at
            if not p:
                # A fading note may be quieter than a fresh pluck.
                if (active and energy[k] > max(level*.03, energy[k-1]*.50)
                        and scores[k, row[-1]['midi']-_LOW] > .94):
                    row[-1]['len'] += tick
                continue
            if active and not onset[k]:
                delta = abs(row[-1]['midi'] - p)
                if delta == 0 or (delta == 1 and unclear[k] and rise[k] < .24):
                    row[-1]['len'] += tick
                    continue
            item = {'at': at, 'len': tick, 'midi': p}
            if unclear[k] or energy[k] < level*.37:
                item['review'] = True
            row.append(item)
        offset += count
        bar['notes'] = row
