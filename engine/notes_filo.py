"""CPU inference for Xavier Riley's MIT FiloBass weights.

Architecture follows the Kong et al. high-resolution piano transcription CRNN
as adapted for bass in https://github.com/xavriley/hf_midi_transcription .
No hub client, network, pickle imports or MIDI round trip in the worker.
"""
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


class _Acoustic(nn.Module):
    def __init__(self):
        super().__init__()
        channels = (1, 48, 64, 96, 128)
        for i, (src, dest) in enumerate(zip(channels, channels[1:]), 1):
            block = nn.Module()
            for n, count in ((1, src), (2, dest)):
                block.add_module(f'conv{n}', nn.Conv2d(count, dest, 3, padding=1, bias=False))
                # The training implementation passed 0.01 as positional epsilon.
                block.add_module(f'bn{n}', nn.BatchNorm2d(dest, eps=.01))
            self.add_module(f'conv_block{i}', block)
        self.fc5 = nn.Linear(1792, 768, bias=False)
        self.bn5 = nn.BatchNorm1d(768)
        self.gru = nn.GRU(768, 256, 2, batch_first=True, bidirectional=True)
        self.fc = nn.Linear(512, 88)

    def forward(self, spec):
        x = spec
        for i in range(1, 5):
            layer = getattr(self, f'conv_block{i}')
            x = F.relu_(layer.bn1(layer.conv1(x)))
            x = F.relu_(layer.bn2(layer.conv2(x)))
            x = F.avg_pool2d(x, (1, 2))
        x = self.fc5(x.transpose(1, 2).flatten(2))
        x = F.relu_(self.bn5(x.transpose(1, 2))).transpose(1, 2)
        return self.fc(self.gru(x)[0]).sigmoid()


class _FiloBass(nn.Module):
    def __init__(self, path):
        super().__init__()
        # This SHA-256 verified checkpoint also includes a NumPy int64 array
        # of sampler indices. Scope the legacy NumPy names to this load only.
        try:
            from numpy._core.multiarray import _reconstruct
        except ImportError:
            from numpy.core.multiarray import _reconstruct
        allow = [(_reconstruct, 'numpy.core.multiarray._reconstruct'), np.ndarray,
                 np.dtype, type(np.dtype('int64'))]
        with torch.serialization.safe_globals(allow):
            state = torch.load(path, map_location='cpu', weights_only=True)['model']
        # The checkpoint's FFT kernels equal a Hann-windowed DFT. Use rFFT for
        # speed but preserve the exact learned frontend's mel filter matrix.
        state.pop('spectrogram_extractor.stft.conv_real.weight')
        state.pop('spectrogram_extractor.stft.conv_imag.weight')
        self.mel = state.pop('logmel_extractor.melW')
        self.bn0 = nn.BatchNorm2d(229, eps=.01)
        for name in ('frame', 'reg_onset', 'reg_offset', 'velocity'):
            self.add_module(name + '_model', _Acoustic())
        for name, count in (('reg_onset', 2), ('frame', 3)):
            gru = nn.GRU(88 * count, 256, batch_first=True, bidirectional=True)
            self.add_module(name + '_gru', gru)
            self.add_module(name + '_fc', nn.Linear(512, 88))
        self.load_state_dict(state)

    def forward(self, audio):
        spec = torch.stft(audio, 2048, 160, window=torch.hann_window(2048), return_complex=True)
        power = spec.abs().square().transpose(1, 2) @ self.mel
        mel = 10 * torch.log10(power.clamp_min(1e-10))
        x = self.bn0(mel.transpose(1, 2).unsqueeze(-1)).transpose(1, 3)
        onset = self.reg_onset_model(x)
        velocity = self.velocity_model(x)
        attack = torch.cat((onset, onset.sqrt() * velocity), dim=2)
        attack = self.reg_onset_fc(self.reg_onset_gru(attack)[0]).sigmoid()
        frame = torch.cat((self.frame_model(x), attack, self.reg_offset_model(x)), dim=2)
        return self.frame_fc(self.frame_gru(frame)[0]).sigmoid(), attack


@torch.inference_mode()
def frames(bass, path, progress):
    torch.set_num_threads(min(torch.get_num_threads(), 4))
    model = _FiloBass(path).eval()
    # Decimate after applying a short low-pass FIR. 16 kHz audio, 100 fps.
    taps = np.arange(-32, 33)
    kernel = np.hamming(len(taps)) * np.sinc(0.33 * taps)
    y = np.convolve(bass, (kernel / kernel.sum()).astype('f'), mode='same')
    total = (len(y) + 440) // 441
    # Interpolate in chunks to keep memory independent of long recordings.
    audio = torch.zeros(total * 160 + 32000)
    for frame in range(0, total, 1000):
        steps = min(total - frame, 1000)
        part = y[frame * 441:(frame+steps) * 441 + 1]
        pos = np.arange(steps * 160) * (441 / 160)
        samples = np.interp(pos, np.arange(len(part)), part, right=0.).astype('f')
        left = 16000 + frame * 160
        audio[left:left + len(samples)] = torch.from_numpy(samples)
    output = []
    # Overlap by two seconds, discard a second of context at each side.
    for start in range(0, total, 800):
        end = min(start + 800, total)
        window = audio[None, start * 160 : end * 160 + 32000]
        prob, onset = model(window)
        output.append(torch.stack([prob, onset])[:, 0, 100:100+end-start, 2:40].numpy())
        progress(end / total, 'Reading bass notes with FiloBass')
    return np.arange(total) / 100, *np.concatenate(output, axis=1)
