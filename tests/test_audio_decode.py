"""Generated Core Audio WAV fixtures for importing songs and selecting excerpts."""
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import UUID

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine'))
import adviser
from audio_decode import read_pcm16
import transcribe


def chunk(name, body):
    return name + struct.pack('<I', len(body)) + body + (b'\0' if len(body) % 2 else b'')


def format_chunk(rate=44100, channels=2, extended=True, subtype=1):
    width = channels * 2
    fields = struct.pack('<HHIIHH', 0xfffe if extended else 1, channels, rate,
                         rate * width, width, 16)
    if extended:
        guid = UUID(f'{subtype:08x}-0000-0010-8000-00aa00389b71').bytes_le
        fields += struct.pack('<HHI', 22, 16, 3 if channels == 2 else 4) + guid
    return fields


def wav(fmt, pcm):
    # Odd chunks have a pad byte. Apple's FLLR can move data far past byte 44.
    body = (b'WAVE' + chunk(b'JUNK', b'abc') + chunk(b'fmt ', fmt)
            + chunk(b'FLLR', bytes(4000)) + chunk(b'data', pcm) + chunk(b'LIST', b'INFO'))
    return chunk(b'RIFF', body)


class AudioDecodeTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.path = Path(work.name) / 'decoded.wav'

    def test_integer_pcm_and_extensible_match_without_modifying_input(self):
        pcm = struct.pack('<8h', -32768, 32767, 45, -900, 0, 3, 5, 9)
        for extended in (False, True):
            with self.subTest(extended=extended):
                original = wav(format_chunk(extended=extended), pcm)
                self.path.write_bytes(original)
                self.assertEqual(read_pcm16(self.path, 44100, 2), pcm)
                self.assertEqual(read_pcm16(self.path, 44100, 2, first=1, last=3), pcm[4:12])
                self.assertEqual(self.path.read_bytes(), original)

    def test_mono_bounds_are_in_frames(self):
        pcm = struct.pack('<5h', 55, 66, 77, 88, 99)
        self.path.write_bytes(wav(format_chunk(16000, 1), pcm))
        self.assertEqual(read_pcm16(self.path, 16000, 1, 2, 4), pcm[4:8])
        self.assertEqual(read_pcm16(self.path, 16000, 1, 3, 99), pcm[6:])
        self.assertEqual(read_pcm16(self.path, 16000, 1, 7, 99), b'')

    def test_rejects_malformed_or_unsupported_format(self):
        fmt = format_chunk()
        for label, bad in {
            'short base': fmt[:14],
            'short extension': fmt[:-1],
            'bad extension size': fmt[:16] + struct.pack('<H', 2) + fmt[18:],
            'bad block alignment': fmt[:12] + struct.pack('<H', 2) + fmt[14:],
            'float subtype': format_chunk(subtype=3),
            'wrong GUID suffix': fmt[:-1] + b'\x00',
            'wrong rate': format_chunk(rate=48000),
            'wrong channel count': format_chunk(channels=1),
        }.items():
            with self.subTest(label=label), self.assertRaises(ValueError):
                self.path.write_bytes(wav(bad, bytes(24)))
                read_pcm16(self.path, 44100, 2)

    def test_rejects_truncation_and_partial_frames(self):
        valid = wav(format_chunk(), bytes(32))
        for bad in (valid[:7], valid[:-20], wav(format_chunk(), bytes(7))):
            with self.subTest(length=len(bad)), self.assertRaises(ValueError):
                self.path.write_bytes(bad)
                read_pcm16(self.path, 44100, 2)

    def test_import_preserves_channel_order_and_normalization(self):
        stereo = np.tile(np.array([[-32768, 32767], [37, -88]], dtype='<i2'), (44100, 1))
        def convert(command, **kwargs):
            self.assertEqual(command[0], '/usr/bin/afconvert')
            Path(command[-1]).write_bytes(wav(format_chunk(), stereo.tobytes()))
        with patch('subprocess.run', side_effect=convert):
            decoded = transcribe.decode(self.path.with_suffix('.m4a'))
        np.testing.assert_array_equal(decoded, stereo.astype('f') / 32768)

    def test_review_reads_only_the_requested_mono_samples(self):
        mono = np.arange(16000, dtype='<i2')
        def convert(command, **kwargs):
            self.assertEqual(command[0], '/usr/bin/afconvert')
            Path(command[-1]).write_bytes(wav(format_chunk(16000, 1), mono.tobytes()))
        with patch('subprocess.run', side_effect=convert):
            pcm = adviser.excerpt(self.path.with_suffix('.m4a'), .125, .375)
        self.assertEqual(pcm, mono[2000:6000].tobytes())
