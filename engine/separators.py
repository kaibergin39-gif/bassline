"""Offline and optional Apple Silicon bass separation engines.

Install optional MLX models using setup/install_separators.py. Inference never
downloads files. The MLX subprocess gets a private PCM copy, no song metadata.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(os.environ.get('BASSLINE_ROOT', Path(__file__).resolve().parents[1]))
MODELS = ROOT / '.models' / 'separation' / 'models'
VENV = ROOT / '.runtime' / 'separation' / 'venv'
PYTHON = VENV / 'bin' / 'python'
VERSION = '0.1.20'
REVISION = '679ec88c16a262170d617b02ee7f25da6dd137eb'
FILES = {
    'demucs': (
        ('htdemucs/LICENSE', 1117, '15086279d32c0f00c577c0f52ff428daf98b8a1fec0264da1c717c88ad464f51'),
        ('htdemucs/htdemucs_config.json', 4215, '23657b19db14771aecf366ceedbf846c1386836c10043c97f4569acf05526b78'),
        ('htdemucs/htdemucs.safetensors', 168005865, '339d267a7a6983a11eedbdc00413c602a65e9b9103f695fb5c2b2a481cd9d297')),
    'roformer': (
        ('bs-roformer-sw/config.json', 4282, '386a86c2061536d2dca349943f1027f3ac5472ccb22b0e18bd528519b90f8931'),
        ('bs-roformer-sw/model.safetensors', 698841589, 'f95907cd5bfdbc783c1cb32f6aafc49b8b6a598477a9d4a48b4f9191c5167707'))
}
LABELS = {'demucs': 'HTDemucs', 'roformer': 'BS-RoFormer SW',
          'ensemble': 'RoFormer + Demucs', 'umx_refined': 'Open-Unmix HQ · Refined'}


def digest(path):
    checksum = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            checksum.update(chunk)
    return checksum.hexdigest()


def _size(path):
    try:
        return path.stat().st_size
    except OSError:
        return 0


def validation_path(key):
    return VENV.parent / f'{key}-{REVISION[:8]}-{VERSION}.ok'


def _installing():
    try:
        import fcntl
        with (MODELS/'.install.lock').open() as lock:
            fcntl.flock(lock, fcntl.LOCK_SH | fcntl.LOCK_NB)
    except BlockingIOError:
        return True
    except (OSError, ImportError):
        pass
    return False


def catalog():
    """Only check file metadata and the installer lock. Never load a model here."""
    active = _installing()
    runtime = PYTHON.is_file() and any(
        VENV.glob('lib/python*/site-packages/mlx_audio_separator-' + VERSION + '.dist-info/RECORD'))
    models = {}
    for key, files in FILES.items():
        missing = [MODELS / f for f, size, _ in files if _size(MODELS / f) != size]
        reason = ''
        if missing:
            weights = MODELS / files[-1][0]
            done = _size(Path(str(weights) + '.part'))
            done += sum(_size(p) for p in weights.parent.glob(weights.name + '.range-*'))
            status = f'{min(99, done * 100 // files[-1][1])}% downloaded. ' if done else ''
            if active:
                reason = status + ('Installing in the background.' if done else 'Waiting for installation.')
            else:
                reason = status + 'Run setup/install_separators.py to install or resume.'
        elif active and not validation_path(key).is_file():
            reason = 'Installing and verifying the local engine.'
        elif not runtime:
            reason = 'Install the MLX runtime with setup/install_separators.py.'
        elif not validation_path(key).is_file():
            reason = 'Run setup/install_separators.py to verify this model.'
        models[key] = dict(label=LABELS[key], available=not reason, reason=reason)
    both = all(item['available'] for item in models.values())
    models['ensemble'] = dict(label=LABELS['ensemble'], available=both,
                              reason='' if both else 'Requires both HTDemucs and BS-RoFormer SW.')
    models['umx_refined'] = dict(label=LABELS['umx_refined'], available=True, reason='')
    return models


def _refined(stereo, progress):
    """Average two UMX estimates with different time context and channel order.

    A regularized Wiener mask suppresses residual backing instruments. Blend the
    estimate back in so that quiet bass and transients retain their harmonics.
    """
    import numpy as np
    import torch
    from torch.nn.functional import avg_pool2d
    if __package__:
        from .isolate import separate as umx
    else:
        from isolate import separate as umx
    first = umx(stereo, lambda x: progress(.43*x, 'Separating the bass · pass 1 of 2'))
    # Half a UMX analysis block plus half a spectrogram hop changes both
    # recurrent boundaries and spectral frames, while keeping sample alignment.
    offset = 256*1024 + 512
    shifted = np.pad(stereo[:, ::-1], ((offset, 0), (0, 0)))
    second = umx(shifted, lambda x: progress(.43 + .43*x, 'Separating the bass · pass 2 of 2'))
    bass = torch.from_numpy((first + second[offset:]) * .5)
    mixture = torch.from_numpy(stereo.mean(axis=1))
    window = torch.hann_window(4096)
    result = np.empty(len(bass), 'f')
    step, context = 44100*30 // 1024 * 1024, 8192
    for start in range(0, len(bass), step):
        end = min(start + step, len(bass))
        left, right = max(0, start - context), min(len(bass), end + context)
        mix, estimate = torch.stft(torch.stack([mixture[left:right], bass[left:right]]),
                                    4096, 1024, window=window, return_complex=True)
        signal, noise = avg_pool2d(torch.stack([estimate, mix-estimate]).abs().square(),
                                   3, 1, 1, count_include_pad=False)
        cleaned = mix * (signal / (signal + noise + 1e-10))
        audio = torch.istft(.65*estimate + .35*cleaned, 4096, 1024,
                            window=window, length=right-left)
        result[start:end] = audio[start-left:end-left].numpy()
        progress(.86 + .14*end/len(bass), 'Reducing instrument bleed')
    return result


def _overlap_add(stereo, length, predict, progress):
    """50% overlapping windows, bounded memory and no shift at either end."""
    import numpy as np
    result = np.zeros(len(stereo), 'f')
    hop = length // 2
    weight = np.hanning(length+1)[:-1].astype('f')
    for start in range(-hop, len(stereo), hop):
        a, b = max(0, start), min(start+length, len(stereo))
        span = slice(a-start, b-start)
        block = np.zeros((2, length), 'f')
        block[:, span] = stereo[a:b].T
        result[a:b] += predict(block)[span] * weight[span]
        progress((start+hop)/(len(stereo) + hop))
    progress(1)
    return result


def _demucs_cache(folder, target):
    """Translate the pinned MLX Hub manifest to the package's local cache schema.

    The loader still checks registry signatures, parameter names, shapes and
    the tensor digest. The original, hash-pinned manifest remains untouched.
    """
    name = 'htdemucs_config.json'
    config = json.loads((folder/name).read_text())
    config['torch_signatures'] = [item['signature'] for item in config.pop('source_artifacts')]
    config['per_model_class'] = [item.removesuffix('MLX') for item in config.pop('per_model_classes')]
    (target/name).write_text(json.dumps(config))
    (target/'htdemucs.safetensors').symlink_to(folder/'htdemucs.safetensors')


def _mlx(stereo, model, progress):
    import mlx.core as mx
    import numpy as np
    if model == 'demucs':
        from mlx_audio_separator.demucs_mlx.mlx_convert import load_mlx_model
        from mlx_audio_separator.demucs_mlx.apply_mlx import apply_model
        with tempfile.TemporaryDirectory(prefix='bassline-demucs-') as tmp:
            _demucs_cache(MODELS/'htdemucs', Path(tmp))
            net = load_mlx_model('htdemucs', tmp, auto_convert=False)
        index = net.sources.index('bass')
        length = 343980  # The 7.8 s training window at 44.1 kHz.

        def predict(block):
            stems = apply_model(net, mx.array(block[None]), split=False, shifts=0, compile=False)
            return np.asarray(stems[0, index].mean(axis=0))
    elif model == 'roformer':
        from mlx_audio_separator.separator.models.roformer.loader import (
            convert_torch_to_mlx_weights, create_bs_roformer_mlx)
        folder = MODELS / 'bs-roformer-sw'
        config = json.loads((folder/'config.json').read_text())
        # This specific SW safetensors release uses the source parameter names
        # (e.g. band_split.to_features.0.0.gamma). Map them before strict loading
        # so a change of package or weights cannot leave random layers active.
        raw = mx.load(str(folder/'model.safetensors'))
        weights = convert_torch_to_mlx_weights(raw)
        del raw
        net = create_bs_roformer_mlx(config)
        net.load_weights(list(weights.items()), strict=True)
        del weights
        net.set_target_stem(config['training']['instruments'].index('bass'))
        net.eval()
        length = config['audio']['chunk_size']

        def predict(block):
            return np.asarray(net(mx.array(block[None]))[0].mean(axis=0))
    else:
        raise ValueError('Unknown MLX model.')
    return _overlap_add(stereo, length, predict, progress)


def _run_mlx(stereo, key, progress):
    import numpy as np
    label = LABELS[key]
    progress(0, 'Loading ' + label)
    for name, _, expected in FILES[key]:
        if digest(MODELS / name) != expected:
            raise ValueError(label + ' failed verification. Run setup/install_separators.py.')
    with tempfile.TemporaryDirectory(prefix='bassline-stem-') as tmp:
        np.save(Path(tmp)/'mix.npy', stereo, allow_pickle=False)
        command = [str(PYTHON), '-I', '-B', '-u', str(Path(__file__).resolve()), key]
        env = {k: os.environ[k] for k in ('HOME', 'TMPDIR', 'LANG', 'LC_ALL') if k in os.environ}
        env.update(PATH=os.defpath, BASSLINE_ROOT=str(ROOT), HF_HUB_OFFLINE='1',
                   HF_HUB_DISABLE_TELEMETRY='1', HF_HUB_DISABLE_IMPLICIT_TOKEN='1')
        with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              text=True, cwd=tmp, env=env) as worker:
            try:
                for line in worker.stdout:
                    if line.startswith('progress='):
                        progress(float(line.split('=')[1]), 'Separating with ' + label)
            except BaseException:
                worker.terminate()
                raise
            if worker.wait():
                raise RuntimeError(f'{label} failed. Check the MLX installation or select Open-Unmix.')
        result = np.load(Path(tmp)/'bass.npy', allow_pickle=False)
        if result.shape != (len(stereo),) or not np.isfinite(result).all():
            raise ValueError(label + ' returned an invalid signal.')
        return result


def separate(stereo, model, progress=lambda value, label: None):
    """Return one sample-aligned mono 44.1 kHz float32 bass waveform."""
    info = catalog().get(model)
    if not info:
        raise ValueError('Unknown separation engine.')
    if not info['available']:
        raise ValueError(info['reason'])
    if model == 'umx_refined':
        return _refined(stereo, progress)
    if model == 'ensemble':
        # Sequential workers release GPU memory before loading the next model.
        a = _run_mlx(stereo, 'demucs', lambda v, s: progress(.33*v, s))
        b = _run_mlx(stereo, 'roformer', lambda v, s: progress(.33 + .67*v, s))
        return .5 * (a + b)
    return _run_mlx(stereo, model, progress)


if __name__ == '__main__':
    import numpy as np
    source = np.load('mix.npy', allow_pickle=False)
    bass = _mlx(source, sys.argv[1], lambda fraction: print('progress=', fraction, flush=True))
    np.save('bass.npy', bass, allow_pickle=False)
