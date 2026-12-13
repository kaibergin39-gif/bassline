#!/usr/bin/env python3
"""Install and test Tsumugi Bass v2 with Python 3.12 on Apple Silicon."""
from array import array
import fcntl
import json
import math
import os
from pathlib import Path
import platform
import subprocess
import sys
import tempfile
import wave

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from engine import tsumugi_worker as worker

RUNTIME = ROOT / ".runtime" / "notes" / "tsumugi"
PYTHON = RUNTIME / "bin" / "python"
WEIGHTS = ROOT / ".models" / "notes" / "tsumugi-bass-v2.pth"
SOURCE = RUNTIME / "tsumugi-source.zip"
MODEL_REVISION = "c6ee8a22626cd7185031ee71ce7cea27ec862781"
ENV = {key: os.environ[key] for key in ("HOME", "LANG", "TMPDIR") if key in os.environ}
ENV.update(PATH="/usr/bin:/bin:/usr/sbin:/sbin", BASSLINE_ROOT=str(ROOT),
           HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")


def fetch(path, url, size, digest):
    if path.is_file() and path.stat().st_size == size:
        try:
            with worker.verified(path, digest):
                return
        except ValueError:
            pass
    print(f"Downloading {path.name}…", flush=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        pending = Path(tmp) / path.name
        subprocess.run(["/usr/bin/curl", "--disable", "--proto", "=https", "--fail",
                        "--location", "--show-error", "--retry", "2", "--max-time", "600",
                        "--max-filesize", str(size), "--output", str(pending), url],
                       env=ENV, check=True)
        with worker.verified(pending, digest):
            pending.replace(path)


def test_clip(path):
    """Generate an A–D–E–B bass line with harmonics and plucked attacks."""
    with wave.open(str(path), "wb") as clip:
        clip.setparams((1, 2, 44100, 4 * 44100, "NONE", "not compressed"))
        for pitch in (33, 38, 40, 35):
            omega = math.tau * 440 * 2 ** ((pitch - 69) / 12)
            samples = array("h")
            for i in range(44100):
                t = i / 44100
                phase = omega * t
                tone = math.sin(phase) + .55 * math.sin(2 * phase) + .23 * math.sin(3 * phase)
                samples.append(round(13107 * tone * min(1, t * 120) * math.exp(-2 * t)))
            clip.writeframes(samples.tobytes())


def install():
    if sys.version_info[:2] != (3, 12) or sys.platform != "darwin" or platform.machine() != "arm64":
        raise SystemExit("Install this pack using Python 3.12 on an Apple Silicon Mac with macOS 14+.")
    RUNTIME.mkdir(parents=True, exist_ok=True)
    WEIGHTS.parent.mkdir(parents=True, exist_ok=True)
    with (RUNTIME / ".install.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Another Tsumugi installation is in progress.")
        ready = RUNTIME / "bass-v2.ready"
        ready.unlink(missing_ok=True)
        fetch(SOURCE, f"https://codeload.github.com/anime-song/tsumugi/zip/{worker.REVISION}",
              1061700, worker.SOURCE_SHA)
        fetch(WEIGHTS, "https://huggingface.co/anime-song/instrument_agnostic_amt/resolve/"
              f"{MODEL_REVISION}/best_model_bass_v2.pth", worker.WEIGHTS_SIZE, worker.WEIGHTS_SHA)
        if not (RUNTIME / "pyvenv.cfg").is_file() or not PYTHON.is_file():
            subprocess.run([sys.executable, "-I", "-m", "venv", str(RUNTIME)], env=ENV, check=True)
        requirements = ROOT / "setup" / "tsumugi-requirements.txt"
        subprocess.run([str(PYTHON), "-I", "-m", "pip", "--isolated", "install",
                        "--disable-pip-version-check", "--require-virtualenv", "--require-hashes",
                        "--only-binary=:all:", "-r", str(requirements)], env=ENV, check=True)
        print("Checking Tsumugi with a four-note generated bass line…", flush=True)
        with tempfile.TemporaryDirectory(dir=RUNTIME) as tmp:
            source, output = Path(tmp) / "clip.wav", Path(tmp) / "events.json"
            test_clip(source)
            subprocess.run([str(PYTHON), "-I", "-B", worker.__file__, str(source), str(output)],
                           env=ENV, check=True, timeout=300)
            notes = json.loads(output.read_text())
            if not isinstance(notes, list) or sum(
                    any(note["pitch"] == pitch and 0 <= note["start"] < note["end"] <= 4
                        and abs(note["start"] - beat) <= .1 for note in notes)
                    for beat, pitch in enumerate((33, 38, 40, 35))) < 3:
                raise SystemExit("Tsumugi did not recognize the generated bass line.")
        ready.write_text(worker.REVISION + "\n", encoding="ascii")
        print("Tsumugi Bass v2 is ready. Refresh model availability in Bassline.")


if __name__ == "__main__":
    install()
