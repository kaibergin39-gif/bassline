"""Read the integer PCM produced by macOS for imports and short excerpts."""
import os
from pathlib import Path
import struct
import subprocess
import tempfile

# KSDATAFORMAT_SUBTYPE_PCM in RIFF byte order. 0xfffe by itself does not
# imply integer samples. Float and compressed streams can use that tag too.
_PCM_GUID = bytes.fromhex('0100000000001000800000aa00389b71')
_INVALID = 'The converted audio is incomplete or has an invalid WAV header.'
_UNSUPPORTED = 'The converted recording is not in the expected 16-bit PCM format.'


def _check_format(fmt, size, rate, channels):
    if len(fmt) < 16:
        raise ValueError(_INVALID)
    tag, count, hz, byte_rate, align, bits = struct.unpack_from('<HHIIHH', fmt)
    if tag == 0xfffe:  # WAVE_FORMAT_EXTENSIBLE, including stereo AAC on macOS
        if len(fmt) < 40:
            raise ValueError(_INVALID)
        extra, valid = struct.unpack_from('<HH', fmt, 16)
        if extra < 22 or 18 + extra > size:
            raise ValueError(_INVALID)
        if valid != 16 or fmt[24:40] != _PCM_GUID:
            raise ValueError(_UNSUPPORTED)
    elif tag != 1:
        raise ValueError(_UNSUPPORTED)
    if (count, hz, byte_rate, align, bits) != (channels, rate, rate*channels*2, channels*2, 16):
        raise ValueError(_UNSUPPORTED)


def read_pcm16(path, rate, channels, first=0, last=None):
    """Read [first, last) frames. Skip RIFF padding and metadata without loading them."""
    if channels < 1 or rate < 1 or first < 0:
        raise ValueError('Invalid audio range.')
    block = 2 * channels
    with open(path, 'rb') as stream:
        header = stream.read(12)
        if len(header) != 12 or header[:4] != b'RIFF' or header[8:] != b'WAVE':
            raise ValueError(_INVALID)
        limit = 8 + struct.unpack_from('<I', header, 4)[0]
        if limit > os.fstat(stream.fileno()).st_size:
            raise ValueError(_INVALID)
        found_format = False
        while stream.tell() + 8 <= limit:
            chunk = stream.read(8)
            if len(chunk) != 8:
                raise ValueError(_INVALID)
            kind, size = struct.unpack('<4sI', chunk)
            start = stream.tell()
            next_chunk = start + size + (size & 1)
            if next_chunk > limit:
                raise ValueError(_INVALID)
            if kind == b'fmt ':
                if found_format:
                    raise ValueError(_INVALID)
                _check_format(stream.read(min(size, 40)), size, rate, channels)
                found_format = True
            elif kind == b'data':
                if not found_format or size % block:
                    raise ValueError(_INVALID)
                frames = size // block
                stop = frames if last is None else min(last, frames)
                if first >= stop:
                    return b''
                stream.seek(start + first*block)
                length = (stop - first)*block
                samples = stream.read(length)
                if len(samples) != length:
                    raise ValueError(_INVALID)
                return samples
            stream.seek(next_chunk)
    raise ValueError(_INVALID)


def convert_pcm16(source, rate, channels, first=0, last=None):
    """Convert into a private temporary file, leaving the original untouched."""
    with tempfile.TemporaryDirectory(prefix='bassline-') as tmp:
        target = Path(tmp) / 'decoded.wav'
        try:
            subprocess.run(['/usr/bin/afconvert', '-f', 'WAVE', '-d', f'LEI16@{rate}',
                            '-c', str(channels), str(source), str(target)],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, subprocess.CalledProcessError):
            raise ValueError('macOS could not decode this recording. Check that the file is downloaded and playable.') from None
        return read_pcm16(target, rate, channels, first, last)
