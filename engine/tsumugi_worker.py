"""Offline Tsumugi Bass v2 worker. Input is a mono 44.1 kHz PCM16 stem."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import wave
import zipfile


REVISION = "f97690a37ee22d6bad0074bd0723cf6587758002"
SOURCE_SHA = "a48414246df6dbb40dac4f969f6b1e0eb48d63c749343da712c25b5969d33ef3"
WEIGHTS_SHA = "807eedb409c77a710357d57c9e47d17821c4518db3b09c78d8dabd205a2b604a"
WEIGHTS_SIZE = 57169753
SAMPLE_RATE = 22050


@contextmanager
def verified(path, expected):
    """Keep the same handle for verification and subsequent reading."""
    with path.open("rb") as stream:
        digest = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
        if digest.hexdigest() != expected:
            raise ValueError(f"{path.name} failed verification. Reinstall Tsumugi Bass v2.")
        stream.seek(0)
        yield stream


@contextmanager
def source_package(archive):
    """Load verified inference sources without installing upstream training or cloud tools."""
    package = f"tsumugi-{REVISION}/instrument_agnostic_amt/"
    with tempfile.TemporaryDirectory(prefix="bassline-tsumugi-") as directory:
        with verified(archive, SOURCE_SHA) as stream, zipfile.ZipFile(stream) as source:
            for name in source.namelist():
                if not name.startswith(package) or not name.endswith((".py", ".json")):
                    continue
                relative = name[len(package):]
                if relative in ("__init__.py", "runtime.py") or relative.startswith(
                        ("amt/modeling/", "amt/inference/", "amt/__init__.py", "taxonomy/")):
                    source.extract(name, directory)
        sys.path.insert(0, str(Path(directory) / f"tsumugi-{REVISION}"))
        try:
            yield
        finally:
            sys.path.pop(0)


def load_stem(path):
    import numpy as np
    import scipy.signal
    import torch

    with wave.open(str(path), "rb") as audio:
        if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 44100):
            raise ValueError("Tsumugi expects 44.1 kHz mono PCM16.")
        samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2")
    if not len(samples):
        raise ValueError("The isolated stem is empty.")
    # Anti-alias before downsampling to this checkpoint's 22.05 kHz training rate.
    mono = scipy.signal.resample_poly(samples.astype(np.float32) / 32768, 1, 2)
    return torch.from_numpy(mono).reshape(1, -1)


def events(notes, frames):
    result = []
    for note in notes:
        start, end = max(0, int(note.start_sample)), min(frames, int(note.end_sample))
        if 21 <= note.pitch <= 64 and start < end:
            result.append(dict(pitch=int(note.pitch), start=start / SAMPLE_RATE, end=end / SAMPLE_RATE))
    return sorted(result, key=lambda row: (row["start"], row["pitch"]))


def transcribe(waveform, weights):
    import torch
    from instrument_agnostic_amt.amt.inference.instruments import resolve_stem_instrument_class_ids
    from instrument_agnostic_amt.amt.inference.types import InferenceSettings
    from instrument_agnostic_amt.amt.inference.windowed import decode_notes
    from instrument_agnostic_amt.amt.modeling import checkpoints
    from instrument_agnostic_amt.amt.modeling.model import AudioSemiCRFTransformer

    with verified(weights, WEIGHTS_SHA) as stream:
        checkpoint = torch.load(stream, weights_only=True, map_location="cpu")
    config = checkpoints.coerce_model_config(checkpoints.extract_model_config(checkpoint),
                                             for_inference=True)
    model = AudioSemiCRFTransformer(config).eval()
    report = checkpoints.load_compatible_weights(model, checkpoint, prefer_ema=True)
    if config.sample_rate != SAMPLE_RATE or report.missing_keys or report.shape_mismatches:
        raise ValueError("The Tsumugi checkpoint and inference software do not match.")
    del checkpoint
    settings = InferenceSettings(
        window_ms=8000, stride_ms=4000, track_batch_size=88, window_batch_size=1,
        merge_gap_ms=None, merge_onset_ms=50, silence_gate_rms_dbfs=-72,
        note_bias=0, disable_tqdm=True,
        allowed_instrument_ids=resolve_stem_instrument_class_ids("bass"))

    def report_progress(_, offset):
        print(f"progress {max(0, offset) / waveform.shape[-1]:.5f}", flush=True)

    def decode(device):
        with torch.inference_mode():
            return decode_notes(model.to(device), config, waveform, instrument_filter_id=None,
                                device=device, amp_enabled=False, amp_dtype=torch.float16,
                                settings=settings, velocity=100, on_window_consumed=report_progress)[0]

    if torch.backends.mps.is_available():
        try:
            return decode(torch.device("mps"))
        except RuntimeError:
            print("Tsumugi could not use Metal. Retrying on CPU.", file=sys.stderr)
    return decode(torch.device("cpu"))


def main(source, output):
    root = Path(os.environ.get("BASSLINE_ROOT", Path(__file__).resolve().parents[1]))
    runtime = root / ".runtime" / "notes" / "tsumugi"
    weights = root / ".models" / "notes" / "tsumugi-bass-v2.pth"
    # This process has no credential dependencies or automatic model downloads.
    with source_package(runtime / "tsumugi-source.zip"):
        waveform = load_stem(source)
        notes = transcribe(waveform, weights)
    output.write_text(json.dumps(events(notes, waveform.shape[-1])), encoding="utf-8")
    print("progress 1", flush=True)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
