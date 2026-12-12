#!/usr/bin/env python3
"""Install or resume the private MLX engine pack. Run from a Terminal on the Mac."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import fcntl
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'engine'))
os.environ['BASSLINE_ROOT'] = str(ROOT)
from separators import FILES, MODELS, PYTHON, REVISION, VENV, VERSION, digest, validation_path
if __package__:
    from .install_base import run_setup
else:
    from install_base import run_setup

BASE = 'https://huggingface.co/ssmall256/mlx-audio-separator/resolve/' + REVISION + '/models/'
BLOCK = 8 * 1024 * 1024
METAL = 'mlx_metal-0.32.5-py3-none-macosx_26_0_arm64.whl'
METAL_BASE = 'https://files.pythonhosted.org/packages/e7/a3/d8420d6f61fb704fd14be453eb1993baa01310155783c128739db3d7acd7/'


def install_runtime():
    if not PYTHON.is_file():
        if not (3, 10) <= sys.version_info[:2] <= (3, 13):
            sys.exit('Run setup/install_separators.py with the project Python 3.12 environment.')
        run_setup([sys.executable, '-I', '-m', 'venv', str(VENV)], check=True)
    packages = ['mlx-audio-separator==' + VERSION]
    if int(platform.mac_ver()[0].split('.')[0]) >= 26 and not any(
            VENV.glob('lib/python*/site-packages/mlx_metal-*.dist-info/RECORD')):
        # This wheel is ~80 MB. Preserve interrupted transfers just like the models.
        wheels = VENV.parent / 'wheels'
        install_file(METAL, 80318564, 'b63657c86bcdce634536717b2415464da7b944ef09134cb96e90b3dc8ad043eb',
                     folder=wheels, base=METAL_BASE)
        packages.append(str(wheels / METAL))
    run_setup([str(PYTHON), '-I', '-m', 'pip', '--isolated', 'install', '--disable-pip-version-check',
               '--timeout=90', '--only-binary=:all:', *packages], check=True)
    run_setup([str(PYTHON), '-I', '-c', 'import mlx.core, mlx_audio_separator'], check=True)


def check_model(key):
    import numpy as np
    from separators import _run_mlx
    print('Testing', key, 'on a generated low A', flush=True)
    audio = (.18 * np.sin(np.arange(88200) * (2*np.pi*55/44100))).astype('f')
    bass = _run_mlx(np.stack([audio, audio], axis=1), key, lambda *_: None)
    if np.max(np.abs(bass)) < 1e-6:
        raise RuntimeError(key + ' produced a silent result. Model left disabled.')
    validation_path(key).write_text('Verified with synthetic audio.\n')
    print(key, 'passed the offline audio test', flush=True)


def fetch(url, chunk, begin, end):
    """Retry only missing bytes. Limit each response even for a broken range server."""
    failures = 0
    step = 512 * 1024 if url.startswith(METAL_BASE) else 2 * 1024 * 1024
    while failures < 8:
        offset = begin + (chunk.stat().st_size if chunk.exists() else 0)
        if offset == end:
            return
        if offset > end:
            raise ValueError(f'Unexpected partial file size for {chunk}.')
        # Short HTTP ranges also prevent signed redirects expiring on slow links.
        until = min(end, offset + step)
        # Refuse symlinks in pre-existing partial downloads.
        with open(chunk, 'ab', opener=_no_follow) as out:
            result = subprocess.run(['/usr/bin/curl', '--disable', '--fail', '--location', '--silent', '--show-error',
                                     '--proto', '=https', '--proto-redir', '=https', '--connect-timeout', '30',
                                     '--speed-limit', '1024', '--speed-time', '90',
                                     '--range', f'{offset}-{until-1}', '--max-filesize', str(until-offset), url],
                                    stdout=out, env={'PATH': os.defpath})
        if result.returncode == 0 and chunk.stat().st_size == until - begin:
            failures = 0
            continue
        if chunk.stat().st_size > until - begin:
            with open(chunk, 'rb+', opener=_no_follow) as out:
                out.truncate(offset - begin)
        if result.returncode in (18, 28, 92) and chunk.stat().st_size>offset-begin:
            # Keep partial bytes when a slow HTTP response closes early.
            failures = 0
            continue
        time.sleep(min(60,2**failures))
        failures += 1
    raise RuntimeError(f'Download interrupted for {chunk.name}. Rerun to resume.')


def _no_follow(path, flags):
    return os.open(path, flags | os.O_NOFOLLOW, 0o600)


def install_file(name, size, expected, folder=MODELS, base=BASE):
    target = folder/name
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.is_symlink() and target.is_file() and target.stat().st_size == size and digest(target) == expected:
        print(name, 'verified')
        return
    print('Fetching', name, flush=True)
    partial = Path(str(target) + '.part')
    prefix = partial.stat().st_size if partial.exists() else 0
    if prefix > size:
        raise ValueError(f'Unexpected size for {partial}.')
    chunks = [(Path(f'{target}.range-{start}'), start, min(size, start+BLOCK))
              for start in range(prefix, size, BLOCK)]
    done = prefix
    with ThreadPoolExecutor(max_workers=4 if folder == MODELS else 2) as pool:
        futures = {pool.submit(fetch, base+name, path, a, b): b-a for path, a, b in chunks}
        for future in as_completed(futures):
            if future.exception():
                for pending in futures:
                    pending.cancel()
            future.result()
            done += futures[future]
            print(f'{name} {done/size:.0%}', flush=True)
    # An interrupted assembly can simply restart, with all ranges still intact.
    parts = ([partial] if prefix else []) + [chunk[0] for chunk in chunks]
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        assembled = Path(tmp) / 'assembled'
        with assembled.open('wb') as out:
            for path in parts:
                with open(path, 'rb', opener=_no_follow) as data:
                    shutil.copyfileobj(data, out)
        for path in parts:
            path.unlink()
        if assembled.stat().st_size != size or digest(assembled) != expected:
            raise RuntimeError(f'{name} failed its SHA-256 integrity check. Rerun to retry.')
        assembled.replace(target)
    print(name, 'verified', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', choices=list(FILES), help='Only install one of the model packs.')
    parser.add_argument('--weights-only', action='store_true', help='Skip Python setup.')
    args = parser.parse_args()
    if platform.system() != 'Darwin' or platform.machine() != 'arm64':
        sys.exit('This MLX pack requires Apple Silicon.')
    MODELS.mkdir(parents=True, exist_ok=True)
    with (MODELS/'.install.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit('A Bassline model download is already running.')
        with ThreadPoolExecutor(max_workers=1) as pool:
            runtime = None if args.weights_only else pool.submit(install_runtime)
            for key in [args.model] if args.model else FILES:
                if key == 'roformer':
                    print('BS-RoFormer SW weights have an unspecified license. Keep them local.')
                for info in FILES[key]:
                    install_file(*info)
                if runtime:
                    runtime.result()
                    check_model(key)
    print('Complete. Reopen Bassline to refresh the model list.')


if __name__ == '__main__':
    main()
