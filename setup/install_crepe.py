#!/usr/bin/env python3
"""Install optional CREPE Notes in its own local Python 3.12 environment.

Run python3.12 setup/install_crepe.py on an Apple Silicon Mac. The pinned
wheel set includes torchcrepe with Tiny weights. PyPI supplies the CREPE
Notes library in the separate runtime. Its GPL-3.0 license and
authors are installed in the wheel's dist-info/licenses directory. The
upstream madmom splitter has no compatible binary and is deliberately
disabled. The bass worker handles repeated attacks itself.
"""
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
RUNTIME = ROOT / '.runtime' / 'notes' / 'crepe'
LOCK = ROOT / 'setup' / 'crepe-mac-arm64.txt'
PYTHON = RUNTIME / 'bin' / 'python'
WORKER = ROOT / 'engine' / 'crepe_worker.py'
MARKER = RUNTIME / 'ready-v1'


def make_riff(path, pitches=(23, 28, 33, 33, 38, 40, 35, 28)):
    """Synthetic bass plucks spanning the low B and E strings and a reattack."""
    pcm = array('h')
    for note in pitches:
        omega = math.tau * 440 * 2**((note - 69) / 12)
        for sample in range(22050):
            t = sample / 44100
            phase = omega * t
            tone = math.sin(phase) + .6*math.sin(2*phase) + .23*math.sin(3*phase)
            pcm.append(int(15000 * tone * min(1., t*120) * math.exp(-5*t)))
    with wave.open(str(path), 'wb') as stream:
        stream.setparams((1, 2, 44100, 0, 'NONE', 'not compressed'))
        stream.writeframes(pcm.tobytes())


def verify(env):
    with tempfile.TemporaryDirectory(prefix='bassline-crepe-check-') as tmp:
        source, target = Path(tmp) / 'riff.wav', Path(tmp) / 'notes.json'
        make_riff(source)
        subprocess.run([PYTHON, '-I', WORKER, source, target], env=env,
                       cwd=tmp, check=True, timeout=300)
        notes = json.loads(target.read_text())
        if not {23, 28, 33, 38}.issubset({n['pitch'] for n in notes}):
            raise SystemExit('The CREPE Notes smoke test failed. The pack was not activated.')


def install():
    if (sys.platform != 'darwin' or platform.machine() != 'arm64' or
            sys.version_info[:2] != (3, 12)):
        raise SystemExit('The CREPE Notes pack requires Python 3.12 on Apple Silicon, macOS 14 or newer.')
    env = {k: os.environ[k] for k in ('HOME', 'PATH', 'LANG', 'TMPDIR') if k in os.environ}
    env['PIP_CONFIG_FILE'] = os.devnull
    RUNTIME.parent.mkdir(parents=True, exist_ok=True)
    with (RUNTIME.parent / '.crepe.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit('The CREPE Notes installation is already running.')
        if not PYTHON.is_file():
            subprocess.run([sys.executable, '-I', '-m', 'venv', RUNTIME], check=True, env=env)
        MARKER.unlink(missing_ok=True)
        subprocess.run([PYTHON, '-I', '-m', 'pip', '--isolated', '--disable-pip-version-check',
                        'install', '--force-reinstall', '--no-deps', '--only-binary=:all:', '--require-hashes',
                        '-r', LOCK], check=True, env=env)
        print('Checking CREPE Notes on a generated bass riff…', flush=True)
        verify(env)
        MARKER.write_text('CREPE Notes 0.2.0, torchcrepe 0.0.24\n')
        print('CREPE Notes is ready. Refresh model availability in Bassline.')


if __name__ == '__main__':
    install()
