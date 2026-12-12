#!/usr/bin/env python3
"""Install the public UMX-HQ bass checkpoint from the authors' Zenodo record."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.isolate import MAX_BYTES, WEIGHTS, verified_weights

SOURCE = 'https://zenodo.org/records/3370489/files/' + WEIGHTS.name


def run_setup(command, **options):
    """Keep shell credentials out of compilers and third-party installers."""
    env = {k: os.environ[k] for k in ('HOME', 'TMPDIR', 'LANG', 'LC_ALL') if k in os.environ}
    env.update(PATH=os.defpath, PYTHONNOUSERSITE='1')
    return subprocess.run(command, env=env, stdin=subprocess.DEVNULL, **options)


def install():
    if WEIGHTS.is_file():
        try:
            verified_weights(WEIGHTS).close()
            return
        except ValueError:
            print('Replacing a damaged checkpoint after verification.')
    print('Downloading Open-Unmix UMX-HQ bass weights from Zenodo…', flush=True)
    with tempfile.TemporaryDirectory(dir=WEIGHTS.parent) as tmp:
        staged = Path(tmp) / 'download'
        subprocess.run(['/usr/bin/curl', '--disable', '--fail', '--location',
                        '--proto', '=https', '--proto-redir', '=https', '--retry', '2',
                        '--connect-timeout', '30', '--max-time', '600',
                        '--max-filesize', str(MAX_BYTES), '--output', str(staged), SOURCE],
                       check=True, env={'PATH': os.defpath})
        verified_weights(staged).close()
        staged.replace(WEIGHTS)


if __name__ == '__main__':
    install()
    print('Open-Unmix bass weights verified.')
