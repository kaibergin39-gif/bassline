"""Offline CREPE Notes worker. Run with the isolated setup/install_crepe.py runtime."""
import contextlib
from functools import lru_cache
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import wave

INPUT_RATE = 44100
RATE = 8000
HOP = RATE // 100
LEAD = 0.20
TINY_HASH = 'd4993eea36ed1a0ad9ac549c740dae5265b049ce72004f00c2f59e01c0be8432'


@lru_cache(maxsize=1)
def _verify_weight():
    import torchcrepe
    path = Path(torchcrepe.__file__).parent / 'assets' / 'tiny.pth'
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != TINY_HASH:
            raise ValueError('The CREPE Notes model is damaged. Reinstall the pack.')


def _track(samples):
    import numpy as np
    import torch
    import torchcrepe
    from scipy.ndimage import median_filter

    # Play 8 kHz samples at 16 kHz. This places even open B0 above the
    # tracker's 50 Hz default floor. One 80-sample hop is 10 ms in song time.
    count = 1 + len(samples) // HOP
    batch = 128
    torch.set_num_threads(min(4, torch.get_num_threads()))
    _verify_weight()

    def infer(device):
        # A fixed shape avoids recompiling Metal kernels for every clip length.
        padding = ((-count) % batch) * HOP if device == 'mps' else 0
        audio = torch.from_numpy(np.pad(samples, (0, padding))).unsqueeze(0)
        with torch.inference_mode():
            return torchcrepe.predict(
                audio, 16000, hop_length=HOP, fmin=55., fmax=570.,
                model='tiny', decoder=torchcrepe.decode.argmax,
                return_periodicity=True, batch_size=batch, device=device)

    np.random.seed(0)  # torchcrepe adds random sub-bin dither
    try:
        pitch, conf = infer('mps' if torch.backends.mps.is_available() else 'cpu')
    except (RuntimeError, NotImplementedError):
        if not torch.backends.mps.is_available():
            raise
        np.random.seed(0)
        pitch, conf = infer('cpu')
    freq = median_filter(pitch[0, :count].numpy() * .5, 3)
    conf = median_filter(conf[0, :count].numpy(), 3)
    frames = np.pad(samples, (HOP//2, HOP//2))[:len(freq) * HOP]
    level = np.sqrt(np.mean(frames.reshape(-1, HOP)**2, axis=1))
    conf[level < max(.0001, .007 * level.max())] = 0
    freq[conf < .21] = 0
    return freq, conf


def _attacks(samples):
    """Find strong envelope rises inside a held pitch, including repeated plucks."""
    import numpy as np
    from scipy.signal import find_peaks
    from scipy.ndimage import uniform_filter1d

    rms = np.sqrt(uniform_filter1d(samples.astype('d')**2, 3*HOP)[::HOP].clip(min=0))
    floor = max(.0001, rms.max() * .03)
    rise = (rms[4:] - rms[:-4]) / (rms[:-4] + floor)
    peaks, _ = find_peaks(rise, distance=7, height=1.1, prominence=.8)
    return (peaks + 2) * .01


def _segment(samples, duration, directory):
    import numpy as np
    from scipy.io import wavfile
    import pretty_midi
    from crepe_notes.crepe_notes import process

    samples = np.pad(samples, (round(LEAD*RATE), RATE//2))
    freq, conf = _track(samples)
    if not np.any(freq):
        return []
    # The upstream segmenter needs a following transition to close a region.
    # Supply two boundaries inside the silent pad. Neither can enter the chart.
    freq[-25:-15] = 110
    conf[-25:-15] = .95
    # Never point the library at a user's folder. It auto-reads neighboring
    # analysis caches and writes MIDI next to its input when use_cwd is false.
    clip = directory / 'clip.wav'
    wavfile.write(clip, RATE, samples)
    with contextlib.redirect_stdout(io.StringIO()), np.errstate(divide='ignore'):
        midi = process(freq, conf, clip, use_cwd=False, disable_splitting=True,
                       min_duration=.04, min_velocity=4)
    attacks = _attacks(samples)
    events = []
    for instrument in pretty_midi.PrettyMIDI(midi).instruments:
        for note in instrument.notes:
            if not 23 <= note.pitch <= 60:
                continue
            start = max(0., note.start - LEAD)
            end = min(duration, note.end - LEAD)
            if end - start < .035:
                continue
            cuts = [start]
            for at in attacks[(attacks > start + LEAD + .07) & (attacks < end + LEAD - .06)]:
                cuts.append(float(at - LEAD))
            for a, b in zip(cuts, cuts[1:] + [end]):
                if b - a >= .035:
                    events.append(dict(pitch=note.pitch, start=round(a, 5), end=round(b, 5)))
    return events


def _join(result, events, origin, lo, hi):
    """Keep only the central window. Join notes crossing the overlap once."""
    for event in events:
        start = event['start'] + origin
        end = event['end'] + origin
        if end <= lo or start >= hi:
            continue
        if (result and start < lo and result[-1]['pitch'] == event['pitch']
                and result[-1]['end'] == lo):
            result[-1]['end'] = min(hi, end)
        else:
            result.append(dict(pitch=event['pitch'], start=max(lo, start), end=min(hi, end)))


def transcribe(source):
    import numpy as np

    result = []
    with wave.open(str(source), 'rb') as wav, tempfile.TemporaryDirectory(prefix='bassline-crepe-') as tmp:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (INPUT_RATE, 1, 2):
            raise ValueError('CREPE Notes requires a mono 44.1 kHz PCM16 bass stem.')
        # Bound both neural inference and amplitude analysis on long recordings.
        # Overlap windows to keep real attacks intact at internal joins.
        size = wav.getnframes()
        width = 60 * INPUT_RATE
        for offset in range(0, size, width):
            left = max(0, offset - INPUT_RATE)
            right = min(size, offset + width + INPUT_RATE)
            wav.setpos(left)
            pcm = wav.readframes(right - left)
            if len(pcm) != 2 * (right - left):
                raise ValueError('Incomplete CREPE Notes input.')
            audio = np.frombuffer(pcm, '<i2').astype('f') / 32768
            if len(audio) < .035*INPUT_RATE or np.max(np.abs(audio)) < .0001:
                continue
            from scipy.signal import resample_poly
            samples = resample_poly(audio, 80, 441)
            events = _segment(samples, len(audio)/INPUT_RATE, Path(tmp))
            _join(result, events, left/INPUT_RATE, offset/INPUT_RATE, min(size, offset+width)/INPUT_RATE)
    return [event for event in result if event['end'] - event['start'] >= .035]


if __name__ == '__main__':
    os.environ['MPLBACKEND'] = 'Agg'
    os.environ['MPL_IGNORE_SYSTEM_FONTS'] = '1'
    os.environ['MPLCONFIGDIR'] = str(Path(sys.prefix) / 'mpl-cache')
    os.environ['TORCH_FORCE_WEIGHTS_ONLY_LOAD'] = '1'
    source, target = map(Path, sys.argv[1:])
    target.write_text(json.dumps(transcribe(source), allow_nan=False), encoding='utf-8')
