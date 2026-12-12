"""Optional local beat and harmony models. Never downloads during transcription."""
import hashlib
import io
import os
from pathlib import Path
import sys

_ROOT = Path(os.environ.get("BASSLINE_ROOT", Path(__file__).resolve().parents[1]))
_LIB = _ROOT / ".runtime" / "structure"
_MODELS = _ROOT / ".models" / "structure"
_BEATS = _MODELS / "small0.ckpt"
_CHORDS = _MODELS / "btc_model_best.pth"
BEAT_SHA = "6074be2c4d490c5f6101fcc374a1ec72ae93456e23bb6019783b849f5dc7d47b"
BTC_SHA = "e0a12ca6d881f81e01dfb459b4836ec7dac8d8f87b0170a412b5807256b3a1fc"
BTC_SOURCES = {
    "src/models/btc_model.py": "734d5618966f394b541ff5907d8fbfb12eb58159f0049700ac1094d1d1cc2d78",
    "src/models/common/config.py": "d14dfb6330f1c1a0cc159bd6c0ed5b2de4b77f04137d08088e0d25b793b3db4e",
    "src/models/common/temporal_smoothing.py": "9706db254b809109ff88de2561dc1a6c1c01bacdaa5a9c013f5848029b8c253f",
    "src/models/common/transformer_modules.py": "1aa87e18e4463a2f3b8b0e0ffcac49f68dea54c8e64304a1e690605d01a66ada",
    "LICENSE": "685a58dfd4258f5f5e00652d93694456865381c0312d80a3b20e7d0b71bcb3ef",
}


def catalog():
    """Probe only local files so opening the selector doesn't load Torch."""
    def item(name, file, size, modules):
        ready = file.is_file() and file.stat().st_size == size and all(
            (_LIB / part).is_file() for part in modules)
        return dict(label=name, available=ready,
                    reason="" if ready else "Run setup/install_structure.py in the Bassline folder.")
    return {
        "beatthis": item("Beat This! · Small", _BEATS, 8451101,
                         ("beat_this/inference.py", "torchaudio/__init__.py",
                          "rotary_embedding_torch/__init__.py", "einops/__init__.py", "soxr/__init__.py")),
        "chordmini": item("ChordMini · BTC", _CHORDS, 35942692,
                          ("src/models/btc_model.py", "src/models/common/transformer_modules.py",
                           "src/models/common/config.py", "src/models/common/temporal_smoothing.py"))
    }


def _verified(path, checksum):
    if path.is_file() and not path.is_symlink() and path.stat().st_size <= 40 * 1024 * 1024:
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() == checksum:
            return data
    raise ValueError(f"{path.name} failed verification. Run setup/install_structure.py.")


def _detect_beats(mono):
    _verified(_BEATS, BEAT_SHA)
    from beat_this.inference import Audio2Beats
    return Audio2Beats(checkpoint_path=str(_BEATS), device="cpu")(mono, 22050)


def _pulse_map(times, accents, meter, duration, first_sound, bpm=None, offset=None):
    """Fill missed clicks, reject duplicates and locate the first likely downbeat."""
    import numpy as np
    times = np.asarray(times)
    if len(times) < max(4, meter):
        return None
    step = np.median(np.diff(times)) if bpm is None else 60 / bpm
    if not .12 <= step <= 6:
        return None
    accepted, ticks = [times[0]], [0]
    for t in times[1:]:
        gap = (t - accepted[-1]) / step
        if gap < .54:
            continue
        ticks.append(ticks[-1] + max(1, round(float(gap))))
        accepted.append(t)
    if len(ticks) < 4:
        return None
    ticks, accepted = np.array(ticks), np.array(accepted)
    if bpm is None:
        step, _ = np.polyfit(ticks, accepted, 1)
        # A quantized recording can still have early or late detected clicks.
        # Snap to integer tempo only if almost every beat stays aligned.
        if ticks[-1] >= 16:
            rounded_step = 60 / round(60 / step)
            residual = accepted - ticks * rounded_step
            if np.ptp(np.percentile(residual, [4, 96])) < .052:
                step = rounded_step
    if not .12 <= step <= 6:
        return None

    # Vote on the opening phase, keeping later meter changes out of that vote.
    accent_ticks = np.interp(np.asarray(accents), accepted, ticks, left=-1, right=-1)
    early = accent_ticks[(accent_ticks >= 0) & (accent_ticks < meter * 10)]
    phase = int(np.bincount(np.rint(early).astype(int) % meter).argmax()) if len(early) else 0
    start = accepted[0] + phase * step
    if offset is None:
        while start - meter * step >= max(-.025, first_sound - .3 * step):
            start -= meter * step
            phase -= meter
    else:
        phase = round(float((offset - accepted[0]) / step))

    # Interpolate time at every pulse, leaving room to finish the last bar.
    indices = np.arange(phase, max(phase, ticks[-1]) + int(duration / step) + meter + 2)
    drift = np.interp(indices, ticks, accepted - ticks * step)
    stable = np.ptp(np.percentile(accepted - ticks * step, [3, 97])) < .072
    if offset is not None:
        start = float(offset)
    elif stable:
        start = np.median(accepted - ticks * step) + phase * step
    else:
        start = np.median(drift[:4]) + phase * step
    start = max(0., float(start))
    if start >= duration:
        return None
    if bpm is not None or stable:
        grid = None
    else:
        smooth = np.convolve(np.pad(drift, 2, mode="edge"), [1,2,3,2,1], "valid") / 9
        grid = start + (indices - phase) * step + smooth - smooth[0]
    return dict(bpm=float(bpm) if bpm is not None else round(float(60 / step), 4),
                offset=round(start, 6), grid=grid)


def _log_cqt(y):
    """144 quarter-tone bins from C1. Centered Hann kernels with unit L1 norm.

    Multi-rate convolution keeps the longest bass kernels small. Retain the
    original sample-rate length for sqrt(length) amplitude scaling.
    """
    import numpy as np
    hop = 2048
    output = np.empty((1 + len(y) // hop, 144), dtype="f")
    signal = np.asarray(y, dtype="f")
    filt = np.sinc(.5 * np.arange(-16, 17)) * np.hanning(33)
    filt = (filt / filt.sum()).astype("f")
    ratio = 2 ** (1 / 24)
    quality = (ratio**2 + 1) / (ratio**2 - 1)
    for octave in reversed(range(6)):
        factor = 2 ** (5 - octave)
        if factor != 1:
            signal = np.convolve(signal, filt, mode="same")[::2]
        bins = np.arange(octave * 24, (octave + 1) * 24)
        hz = 440 * 2 ** ((24 + bins / 2 - 69) / 12)
        lengths = quality * 22050 / hz
        half = int(np.ceil(lengths[0] / factor / 2))
        t = factor * np.arange(-half, half + 1)
        window = .5 + .5 * np.cos(2 * np.pi * np.clip(t / lengths[:, None], -.5, .5))
        window *= (np.sqrt(lengths) / window.sum(axis=1))[:, None]
        kernel = (window * np.exp(-2j * np.pi * hz[:, None] * t / 22050)).astype("complex64")
        padded = np.pad(signal, (half, half + 1))
        frames = np.lib.stride_tricks.sliding_window_view(padded, len(t))[::hop // factor]
        for i in range(0, len(output), 512):
            block = frames[i:min(i+512,len(output))].astype("complex64")
            output[i:i+512, bins] = np.abs(np.einsum("nt,kt->nk", block, kernel))
    return np.log(output + 1e-6)


def _predict_chords(mono):
    import numpy as np
    import torch
    for part, checksum in BTC_SOURCES.items():
        _verified(_LIB / part, checksum)
    from src.models.btc_model import BTC_model
    checkpoint = torch.load(io.BytesIO(_verified(_CHORDS, BTC_SHA)), map_location="cpu", weights_only=True)
    net = BTC_model({})
    net.load_state_dict(checkpoint["model_state_dict"])
    net.eval()
    stats = checkpoint["normalization"]
    features = (_log_cqt(mono) - float(stats["mean"])) / max(1e-6, float(stats["std"]))
    # Overlap windows to avoid chord discontinuities at ten-second boundaries.
    n = len(features)
    padded = np.pad(features, ((0, 108), (0, 0)))
    votes = np.zeros((n, 170), dtype="f")
    weights = .2 + np.hanning(108)[:, None]
    with torch.inference_mode():
        for i in range(0, n, 54 * 8):
            starts = list(range(i, min(i + 54 * 8, n), 54))
            batch = torch.from_numpy(np.stack([padded[t:t+108] for t in starts])).float()
            logits = net(batch)
            if isinstance(logits, tuple):
                logits = logits[0]
            probs = torch.softmax(logits, dim=-1).numpy()
            for t, probability in zip(starts, probs):
                votes[t:t+108] += (probability * weights)[:n-t]
    return votes / np.maximum(1e-8, votes.sum(axis=1, keepdims=True))


def _place_chords(doc, probabilities):
    """Collapse frame predictions into playable, beat-aligned chord symbols."""
    import numpy as np
    suffixes = ("m", "", "dim", "aug", "m6", "6", "m7", "mMaj7", "maj7", "7",
                "dim7", "m7b5", "sus2", "sus4")
    flats = doc["key"] in ("F", "Bb", "Eb", "Ab", "Db", "Dm", "Gm", "Cm", "Fm", "Bbm")
    names = ("C Db D Eb E F Gb G Ab A Bb B" if flats else "C C# D D# E F F# G G# A A# B").split()
    times = np.arange(len(probabilities)) * 2048 / 22050
    # Keep the low-register evidence from the independent triad tracker.
    # E.g. D in the upper voices over a B bass is strong evidence for Bm7.
    spans, families = [], {}
    for bar in doc["bars"]:
        limits = np.linspace(bar["start"], bar["end"], bar["beats"] + 1)
        frames = np.searchsorted(times, limits)
        changes = {c["at"]: c["name"] for c in bar.get("chords", [])}
        anchor = ""
        bar["chords"] = []
        beats = []
        for beat, (a, b) in enumerate(zip(frames, frames[1:])):
            anchor = changes.get(4 * beat, anchor)
            p = probabilities[a:b].mean(axis=0) if b > a else np.zeros(170)
            roots = p[:168].reshape(12, 14).sum(axis=1)
            root = int(roots.argmax())
            # Without a classic estimate, a strong model vote can still
            # supply a chord. Avoid labeling quiet gaps on weak evidence.
            if anchor:
                root = names.index(anchor.rstrip("m"))
            elif roots[root] < max(.60, p[168:].sum()):
                root = None
            beats.append((anchor, root, p))
        # One quality per continuous chord instead of a new symbol whenever
        # a passing note briefly favors a different extension.
        i = 0
        while i < len(beats):
            anchor, root, _ = beats[i]
            j = i + 1
            while j < len(beats) and beats[j][:2] == (anchor, root):
                j += 1
            if root is not None:
                p = np.mean([item[2][:168] for item in beats[i:j]], axis=0).reshape(12, 14)
                spans.append((bar, i*4, anchor, root, p))
                if anchor:
                    families.setdefault(anchor, []).append(p)
            i = j

    # Phrase repetitions lend a little support to ambiguous voicings.
    priors = {k: np.mean(group, axis=0) for k, group in families.items()}
    for bar, at, anchor, root, p in spans:
        if anchor:
            p = .70*p + .30*priors[anchor]
        quality = p[root].copy()
        if anchor:
            minor = anchor.endswith("m")
            quality[0 if minor else 1] += .11
            if minor:
                quality[6] += .88 * p[(root+3)%12, 1]  # upper major triad
            else:
                quality[8] += .88 * p[(root+4)%12, 0]  # upper minor triad
                quality[5] += .88 * p[(root+9)%12, 0]  # relative minor
        name = names[root] + suffixes[int(quality.argmax())]
        queue = bar["chords"]
        if not queue or name != queue[-1]["name"]:
            queue.append(dict(at=at, name=name))


def analyze(stereo, options, progress):
    """Transcribe a 44.1 kHz stereo mix. All processing is offline."""
    import numpy as np
    if __package__:
        from . import harmony
    else:
        import harmony
    beat = options.get("beatModel", "classic")
    chords = options.get("chordModel", "classic")
    if beat not in ("classic", "beatthis") or chords not in ("classic", "chordmini"):
        raise ValueError("Choose a supported timing and chord detector.")
    available = catalog()
    for model in (beat, chords):
        if model != "classic" and not available[model]["available"]:
            raise ValueError(available[model]["label"] + " is unavailable. " + available[model]["reason"])
    if str(_LIB) not in sys.path and (beat != "classic" or chords != "classic"):
        sys.path.insert(0, str(_LIB))
    down = stereo[:len(stereo)//2*2].reshape(-1, 2, 2).mean(axis=1)
    mono = down.mean(axis=1)
    side = (down[:, 0] - down[:, 1]) * .5
    meter = int(options.get("beats", 4))
    bpm, offset = options.get("bpm"), options.get("offset")
    if not 1 <= meter <= 32:
        raise ValueError("Choose a supported number of beats per bar.")
    if bpm is not None and not 10 <= bpm <= 500:
        raise ValueError("Tempo must be between 10 and 500 BPM")
    if offset is not None and not 0 <= offset < len(mono) / 22050:
        raise ValueError("The first beat must be inside the recording.")
    grid, notice = None, None
    if beat == "beatthis" and (bpm is None or offset is None):
        progress(.03, "Tracking downbeats with Beat This!")
        pulses, accents = _detect_beats(mono)
        first = np.argmax(np.abs(mono) > np.max(np.abs(mono)) * .05) / 22050
        pulse = _pulse_map(pulses, accents, meter, len(mono)/22050, first, bpm, offset)
        if pulse:
            bpm, offset, grid = pulse["bpm"], pulse["offset"], pulse["grid"]
        else:
            notice = "Too few beats for Beat This! Used steady timing."
            progress(.33, notice)
    progress(.38, "Finding the key and bar lines")
    # Analyze a beat-aligned copy when the performance drifts, then put the
    # original recording's true timestamps back on the chart.
    if grid is not None:
        # Map a regular pulse to its measured time without allocating a
        # float64 array of sample positions for the entire recording.
        original = np.r_[0., grid * 22050]
        regular = np.r_[0., (offset + np.arange(len(grid))*60/bpm)*22050]
        size = int(np.ceil(np.interp(len(mono), original, regular)))
        mono_grid, side_grid = np.empty(size, "f"), np.empty(size, "f")
        for i in range(0, size, 65536):
            samples = np.interp(np.arange(i, min(size, i + 65536)), regular, original)
            lo = samples.astype(int).clip(0, len(mono) - 1)
            hi = np.minimum(lo + 1, len(mono) - 1)
            for dest, src in ((mono_grid, mono), (side_grid, side)):
                dest[i:i+65536] = src[lo] + (src[hi] - src[lo]) * (samples - lo)
    else:
        mono_grid, side_grid = mono, side
    doc = harmony.analyze(mono_grid, 22050, bpm=bpm, offset=offset, beats=meter,
                          detect_breaks=options.get("detectBreaks", True), side=side_grid)
    if grid is not None:
        i = 0
        for bar in doc["bars"]:
            bar["start"] = round(float(grid[i]), 6)
            i += bar["beats"]
            bar["end"] = round(float(grid[i]), 6)
    if notice:
        doc["timingNotice"] = notice
    if chords == "chordmini":
        progress(.6, "Identifying chord changes with ChordMini")
        _place_chords(doc, _predict_chords(mono))
    progress(1., "Finished the chord chart")
    return doc
