#!/usr/bin/env python3
"""Install optional note packs privately for both the Mac app and browser server.

  .venv/bin/python3 setup/install_notes.py basicpitch
  .venv/bin/python3 setup/install_notes.py filobass
  .venv/bin/python3 setup/install_notes.py muscriptor --weights /path/to/model.safetensors

For MuScriptor, first review the CC BY-NC 4.0 licence, sign in, and download
model.safetensors from https://huggingface.co/MuScriptor/muscriptor-medium .
No audio or account details are used here. No global packages are installed.
"""
import argparse
from array import array
import fcntl
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import wave
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ['BASSLINE_ROOT'] = str(ROOT)
from engine import notes
if __package__:
    from .install_base import run_setup
else:
    from install_base import run_setup

# Hugging Face MuScriptor/muscriptor-medium, f32236969308476e01fd3aae67357de5feb05a2d.
MEDIUM_BYTES = 1228144472
MEDIUM_SHA256 = 'ac80adbdf85d87231735fd948af7013441c0afced316c4e9067fd5d8a7fb97ec'
MUSCRIPTOR_VERSION = '0.4.0'


def _checksum(path):
    digest = hashlib.sha256()
    with path.open('rb') as file:
        for chunk in iter(lambda: file.read(1 << 20), b''):
            digest.update(chunk)
    return digest.hexdigest()


def filobass():
    target = notes.FILO
    if target.is_file() and _checksum(target) == notes.FILO_SHA:
        return
    if __package__:
        from .install_separators import install_file
    else:
        from install_separators import install_file
    base = ('https://huggingface.co/xavriley/midi-transcription-models/resolve/'
            'b7bec65a2b860aca72856b0feef58b5df407b777/')
    with (target.parent / '.filobass.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit('The FiloBass installation is already running.')
        name = 'filobass_20000_iterations.pth'
        install_file(name, 98882013, notes.FILO_SHA, folder=target.parent, base=base)
        (target.parent / name).replace(target)


def basicpitch():
    """Extract the Core ML version of Spotify Basic Pitch, retain notices."""
    with tempfile.TemporaryDirectory(dir=notes.RUNTIME) as tmp:
        tmp = Path(tmp)
        run_setup([sys.executable, '-I', '-m', 'pip', '--isolated', 'download', '--only-binary=:all:', '--no-deps',
                   '--dest', str(tmp), 'basic-pitch==0.4.0'], check=True)
        wheel = next(tmp.glob('*.whl'))
        if _checksum(wheel) != '738adb503aae7fdfc7d1e1511aa0ce35052315f260a19531ef4c356708425db0':
            raise SystemExit('Unexpected Basic Pitch wheel checksum. Installation stopped.')
        swift = Path(__file__).with_suffix('.swift')
        binary = tmp / 'basicpitch'
        run_setup(['/usr/bin/swiftc', '-O', '-module-cache-path', str(tmp/'cache'),
                   str(swift), '-o', str(binary)], check=True)
        with ZipFile(wheel) as archive:
            for name in archive.namelist():
                if name.startswith('basic_pitch/saved_models/icassp_2022/nmp.mlpackage/'):
                    if '..' in Path(name).parts:
                        raise ValueError('Unsafe Basic Pitch wheel path.')
                    if not name.endswith('/'):
                        dest = tmp / name
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        dest.write_bytes(archive.read(name))
                elif name.endswith(('.dist-info/LICENSE', '.dist-info/NOTICE')):
                    dest = notes.MODELS / ('basic-pitch-' + Path(name).name)
                    dest.write_bytes(archive.read(name))
        shutil.copytree(tmp / 'basic_pitch/saved_models/icassp_2022/nmp.mlpackage',
                        notes.BASIC, dirs_exist_ok=True)
        binary.replace(notes.BASIC_BIN)


def _muscriptor_runtime():
    env = notes.RUNTIME / 'muscriptor'
    python = env / 'bin' / 'python'
    if not python.is_file():
        if sys.version_info < (3, 10):
            raise SystemExit('Run this optional MuScriptor setup with Python 3.10 or later.')
        run_setup([sys.executable, '-I', '-m', 'venv', str(env)], check=True)
    check = ('from importlib.metadata import version; '
             f'raise SystemExit(version("muscriptor") != "{MUSCRIPTOR_VERSION}")')
    if (os.access(notes.MUSCRIPTOR_BIN, os.X_OK)
            and run_setup([python, '-I', '-c', check], stderr=subprocess.DEVNULL).returncode == 0):
        return
    print('Installing the MuScriptor software in Bassline’s private environment…')
    run_setup([python, '-I', '-m', 'pip', '--isolated', 'install', '--only-binary=:all:',
               'muscriptor==' + MUSCRIPTOR_VERSION], check=True)


def _test_medium(checkpoint):
    """Run the same offline CLI as Bassline on two generated bass tones."""
    clip = checkpoint.parent / 'test.wav'
    events = checkpoint.parent / 'events.json'
    with wave.open(str(clip), 'wb') as wav:
        wav.setparams((1, 2, 44100, 88200, 'NONE', 'not compressed'))
        for hz in (55, 73.416):
            wav.writeframes(array('h', (int(14000 * math.sin(math.tau * hz * i / 44100))
                                        for i in range(44100))))
    subprocess.run([notes.MUSCRIPTOR_BIN, 'transcribe', clip, '--model', checkpoint,
                    '--format', 'json', '--output', events], env=notes.worker_env(), check=True)
    if not events.is_file() or not isinstance(json.loads(events.read_text()), list):
        raise SystemExit('MuScriptor did not return a note list. The model was not activated.')


def muscriptor(source):
    if not source or not source.is_file() or source.suffix != '.safetensors':
        raise SystemExit('Choose model.safetensors from the MuScriptor Medium Files tab.')
    if source.stat().st_size != MEDIUM_BYTES:
        raise SystemExit('This file does not match MuScriptor Medium (1.23 GB). '
                         'Check the model size and wait for the download to finish.')
    target = notes.MUSCRIPTOR
    target.parent.mkdir(parents=True, exist_ok=True)
    # The package infers the architecture from the path. Generic Downloads/model.safetensors
    # defaults to Large. Stage inside muscriptor-medium before trying to load the file.
    with tempfile.TemporaryDirectory(dir=target.parent, prefix='.setup-') as tmp:
        staged = Path(tmp) / target.name
        print('Checking your download against the published MuScriptor Medium checksum…')
        shutil.copyfile(source, staged)
        if _checksum(staged) != MEDIUM_SHA256:
            raise SystemExit('The file does not match the verified Medium release. '
                             'Check the download before trying again.')
        _muscriptor_runtime()
        print('Testing local transcription with two generated tones. This can take a minute…')
        _test_medium(staged)
        staged.replace(target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('model', choices=('basicpitch', 'filobass', 'muscriptor'))
    parser.add_argument('--weights', type=Path)
    args = parser.parse_args()
    notes.MODELS.mkdir(parents=True, exist_ok=True)
    notes.RUNTIME.mkdir(parents=True, exist_ok=True)
    if args.model == 'basicpitch':
        basicpitch()
    elif args.model == 'filobass':
        filobass()
    else:
        muscriptor(args.weights)
    info = notes.catalog()[args.model]
    if not info['available']:
        raise SystemExit(info['reason'])
    print(info['label'] + ' is installed. In Bassline, open Transcribe again → '
          'Model availability → Refresh status.')
    if args.model == 'muscriptor':
        print('Select MuScriptor Medium under Bass notes.')
