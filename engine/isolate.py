"""Small inference-only implementation for the Open-Unmix UMX-HQ bass weights.
Model by Stöter and Liutkus, https://doi.org/10.5281/zenodo.3370489
See Open-Unmix-LICENSE.txt. No hub, cache, or online calls.
"""
import hashlib
import io
from pathlib import Path

WEIGHTS = Path(__file__).with_name('bass-8d85a5bd.pth')
SHA256 = '8d85a5bd3f996a8867fca0e8442e077e5a3f5ec747a6112742452a8f347b39c8'
MAX_BYTES = 40 * 1024 * 1024


def verified_weights(path):
    """Verify the exact bytes that will be passed to the Torch loader."""
    if path.is_file() and not path.is_symlink() and path.stat().st_size <= MAX_BYTES:
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() == SHA256:
            return io.BytesIO(data)
    raise ValueError('Missing or invalid Open-Unmix bass weights. Run setup/install_base.py and rebuild.')


def separate(stereo, progress=lambda _: None):
    """Mask a stereo 44.1 kHz mix in overlapping, context-padded windows."""
    import torch
    with torch.inference_mode():
        return _separate(stereo, progress)


def _separate(stereo, progress):
    import numpy as np
    import torch
    from torch.nn import functional as F
    torch.set_num_threads(4)
    with verified_weights(WEIGHTS) as weights:
        state = torch.load(weights, weights_only=True, map_location='cpu')
    rnn = torch.nn.LSTM(512, 256, num_layers=3, bidirectional=True)
    rnn.load_state_dict({k[5:]: v for k,v in state.items() if k.startswith('lstm.')})
    rnn.eval()

    def layer(x, num):
        group = 'bn' + str(num) + '.'
        x = F.linear(x, state[f'fc{num}.weight'])
        return F.batch_norm(x, *(state[group+n] for n in
                            ('running_mean', 'running_var', 'weight', 'bias')))

    hop, size = 1024, 4096
    context, step, batch = 48*hop, 512*hop, 8
    total = len(stereo)
    out = np.empty(total, 'f')
    window = state['stft.window']
    for pos in range(0, total, batch * step):
        take = min(batch * step, total - pos)
        count = (take + step - 1) // step
        left = max(0, pos - context)
        right = min(total, pos + count*step + context)
        data = np.pad(stereo[left:right], ((left-pos+context, pos+count*step+context-right),(0,0)))
        pieces = torch.from_numpy(data).unfold(0, step+2*context, step).contiguous()
        spec = torch.stft(pieces.flatten(0,1), size, hop, window=window, return_complex=True)
        frames = spec.size(-1)
        spec = spec.view(count, 2, -1, frames).permute(3,0,1,2)
        x = (spec[...,:len(state['input_mean'])].abs() + state['input_mean']) * state['input_scale']
        h = layer(x.reshape(frames*count,-1), 1).tanh().view(frames,count,-1)
        z = torch.cat([h, rnn(h)[0]], -1).flatten(0,1)
        y = layer(layer(z,2).relu(),3).view_as(spec.real)
        mask = (y * state['output_scale'] + state['output_mean']).clamp_(0,1)
        filtered = (spec*mask).mean(2).permute(1,2,0)
        audio = torch.istft(filtered, size, hop, window=window)
        out[pos:pos+take] = audio[:,context:-context].reshape(-1).numpy()[:take]
        progress((pos+take) / total)
    return out
