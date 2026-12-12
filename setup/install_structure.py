#!/usr/bin/env python3
"""Install optional Bassline beat and chord engines locally on the Mac.

Run .venv/bin/python3 setup/install_structure.py [beatthis|chordmini|both].
Requires the same NumPy and PyTorch installation as Bassline's UMX engine.
"""
from pathlib import Path
from importlib.metadata import distributions
import argparse
import hashlib
import os
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))
from structure import BEAT_SHA, BTC_SHA, BTC_SOURCES
if __package__:
    from .install_base import run_setup
else:
    from install_base import run_setup

LIB = ROOT / ".runtime" / "structure"
MODELS = ROOT / ".models" / "structure"
BTC = "https://raw.githubusercontent.com/ptnghia-j/ChordMini/aa6e3a8d7b017f082fd2aaff9329d5c26af49c03/"
BEAT = "https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/small0.ckpt"


def fetch(url, dest, digest):
    def valid(path):
        return path.is_file() and not path.is_symlink() and hashlib.sha256(path.read_bytes()).hexdigest() == digest
    if valid(dest):
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        path = Path(temp) / "download"
        print("Downloading", dest.name, flush=True)
        subprocess.run(["/usr/bin/curl", "--disable", "--fail", "--location", "--proto", "=https",
                        "--proto-redir", "=https", "--max-filesize", str(40 * 1024 * 1024),
                        "--connect-timeout", "30", "--max-time", "600", "--retry", "2",
                        "--output", str(path), url], check=True, env={"PATH": os.defpath})
        if not valid(path):
            raise RuntimeError(f"Checksum mismatch for {dest.name}. Installation stopped.")
        path.replace(dest)


def beat_this():
    import torch
    # Match the installed torch binary. Do not modify the user's Python.
    version = torch.__version__.split("+")[0]
    desired = {"beat-this":"1.1.0", "torchaudio":version, "einops":"0.8.1",
               "rotary-embedding-torch":"0.8.9", "soxr":"0.5.0.post1"}
    local = {d.metadata["Name"].lower().replace("_","-"):d.version
             for d in distributions(path=[str(LIB)])}
    missing = [f"{name}=={v}" for name, v in desired.items() if local.get(name) != v]
    if missing:
        run_setup([sys.executable, "-I", "-m", "pip", "--isolated", "install", "--target", str(LIB),
                   "--no-deps", "--no-cache-dir", "--upgrade", "--only-binary=:all:",
                   *missing], check=True)
    from beat_this.inference import Audio2Beats
    fetch(BEAT, MODELS / "small0.ckpt", BEAT_SHA)
    Audio2Beats(checkpoint_path=str(MODELS / "small0.ckpt"), device="cpu")


def chordmini():
    import torch
    for part, digest in BTC_SOURCES.items():
        fetch(BTC + part, LIB / part, digest)
    checkpoint = MODELS / "btc_model_best.pth"
    fetch(BTC + "checkpoints/" + checkpoint.name, checkpoint, BTC_SHA)
    from src.models.btc_model import BTC_model
    model = BTC_model({})
    model.load_state_dict(torch.load(str(checkpoint), map_location="cpu", weights_only=True)["model_state_dict"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("engine", choices=["beatthis", "chordmini", "both"], nargs="?", default="both")
    args = parser.parse_args()
    sys.path.insert(0, str(LIB))
    if args.engine in ("both", "beatthis"):
        beat_this()
    if args.engine in ("both", "chordmini"):
        chordmini()
    print("Installation verified. Reopen Bassline to refresh the model selector.")
