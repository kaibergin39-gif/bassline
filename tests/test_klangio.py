"""Klangio contract, consent, recovery and MIDI tests. No network or Keychain."""
from contextlib import redirect_stdout
from email import policy
from email.parser import BytesParser
import io
import json
import os
from pathlib import Path
import struct
import sys
import tempfile
import traceback
import unittest
from unittest.mock import MagicMock, Mock, patch
import wave

import numpy as np

from engine import klangio


_KEY = 'fake-value-for-tests'
_JOB = '72c765cd-c002-4dd7-b232-9d374a79a08d'
_ACCEPTED = dict(job_id=_JOB, gen_midi=True, status_endpoint_url='https://invalid.example/')
_COMPLETE = dict(status='COMPLETED')


def _midi(*tracks):
    preamble = struct.pack('>4sIHHH', b'MThd', 6, int(len(tracks) > 1), len(tracks), 480)
    return preamble + b''.join(struct.pack('>4sI', b'MTrk', len(t) + 4)
                                + t + b'\x00\xff\x2f\x00' for t in tracks)


# Two adjacent low Es at 120 BPM. One note-off uses running status.
_NOTES = b'\x00\x90\x1c\x60\x83\x60\x1c\x00\x00\x90\x1c\x50\x83\x60\x80\x1c\x00'


class KlangioTests(unittest.TestCase):
    def setUp(self):
        pcm = np.arange(44100 * 6, dtype='<i2')
        self.bass = pcm.astype('f') / 32768
        self.bars = [dict(start=i * 2, end=i * 2 + 2, beats=4) for i in range(3)]
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.requests = []
        self.responses = [_ACCEPTED, dict(status='IN_QUEUE'), dict(status='IN_PROGRESS'),
                          _COMPLETE, _midi(_NOTES)]
        self.progress = Mock()
        self.output = io.StringIO()
        for mock in (patch.object(klangio, 'HTTPSConnection', self.connect),
                     patch.object(klangio.time, 'sleep'),
                     patch.dict(os.environ, BASSLINE_KLANGIO='ready',
                                BASSLINE_KLANGIO_CACHE=self.folder.name)):
            mock.start()
            self.addCleanup(mock.stop)

    def connect(self, host, timeout):
        conn = MagicMock()

        def capture(method, path, body, headers):
            self.requests.append((host, method, path, b''.join(body or ()), headers))
        conn.request.side_effect = capture
        reply = self.responses.pop(0)
        if isinstance(reply, Exception):
            conn.getresponse.side_effect = reply
        else:
            response = conn.getresponse.return_value.__enter__.return_value
            status, data = reply if isinstance(reply, tuple) else (200, reply)
            response.status = status
            response.read.return_value = data if isinstance(data, bytes) else json.dumps(data).encode()
        return conn

    def run_job(self, line=_KEY + '\n'):
        with patch.object(klangio.sys, 'stdin', io.StringIO(line)), redirect_stdout(self.output):
            klangio.write_notes(self.bass, self.bars, 8, self.progress)

    def test_api_contract_and_quantization(self):
        self.run_job()
        self.assertEqual(json.loads(self.output.getvalue()), {'klangioUpload': {'seconds': 6}})
        self.assertEqual([(n['at'], n['len'], n['midi']) for n in self.bars[0]['notes']],
                         [(0, 4, 28), (4, 4, 28)])
        self.assertEqual([r[2] for r in self.requests],
                         ['/transcription?model=bass'] + ['/job/' + _JOB + '/status'] * 3 +
                         ['/job/' + _JOB + '/midi'])
        for host, _, path, data, headers in self.requests:
            self.assertEqual(host, 'api.klang.io')
            self.assertEqual(headers['kl-api-key'], _KEY)
            self.assertNotIn(_KEY, path)
            self.assertNotIn(_KEY.encode(), data)
        _, method, _, data, headers = self.requests[0]
        self.assertEqual(method, 'POST')
        self.assertEqual(len(data), int(headers['Content-Length']))
        prefix = ('Content-Type: ' + headers['Content-Type'] + '\r\n\r\n').encode()
        parts = list(BytesParser(policy=policy.default).parsebytes(prefix + data).iter_parts())
        self.assertEqual([p.get_param('name', header='content-disposition') for p in parts],
                         ['outputs', 'file'])
        self.assertEqual(parts[0].get_payload(), 'midi')
        self.assertEqual(parts[1].get_filename(), 'bass.wav')
        with wave.open(io.BytesIO(parts[1].get_payload(decode=True))) as wav:
            self.assertEqual((wav.getnchannels(), wav.getframerate(), wav.getsampwidth()), (1, 44100, 2))
            self.assertEqual(wav.readframes(wav.getnframes()),
                             (self.bass * 32768).astype('<i2').tobytes())
        steps = [c.args[0] for c in self.progress.call_args_list]
        self.assertEqual(steps, sorted(steps))
        self.assertEqual(steps[-1], 1.)
        self.assertNotIn(_KEY, str(self.progress.call_args_list))

    def test_invalid_key_cancel_and_unavailable_host(self):
        for reply in ('', 'invalid\r\n', 'x' * 2049 + '\n', 'missing newline', 'two words\n'):
            with self.assertRaisesRegex(klangio.KlangioError, 'cancelled'):
                self.run_job(reply)
        with patch.dict(os.environ, BASSLINE_KLANGIO='missing'):
            with self.assertRaisesRegex(klangio.KlangioError, 'Mac app'):
                self.run_job()
        self.assertEqual(self.requests, [])

    def test_compare_sends_only_selected_bars_and_browser_cannot_request(self):
        from browser import server
        engine = str(Path(klangio.__file__).resolve().parent)
        with patch.object(sys, 'path', [engine, *sys.path]):
            import catalogue
            import transcribe
        options = dict(noteModel='klangio')
        with self.assertRaises(ValueError):
            server.options(json.dumps(options))
        trackers = catalogue.catalogue()['noteModel']
        for choice in ('expert', 'consensus'):
            self.assertNotIn('klangio', trackers.get(choice, {}).get('models', []))
        self.assertEqual(catalogue.selection(options)['noteModel'], 'klangio')
        stem = np.pad(self.bass, (44100, 44100), constant_values=.75)
        grid = [[1, 3, 4], [3, 5, 4], [5, 7, 4]]
        with patch.dict(sys.modules, klangio=klangio), redirect_stdout(self.output), \
                patch.object(sys, 'stdin', io.StringIO(_KEY + '\n')):
            result = transcribe.compare(stem, grid, 8, options)
            with self.assertRaisesRegex(ValueError, 'consecutive'):
                transcribe.compare(stem, [grid[0], grid[2]], 8, options)
        self.assertEqual([[b['start'], b['end'], b['beats']] for b in result['bars']], grid)
        self.assertNotIn(_KEY, json.dumps(result) + self.output.getvalue())
        self.assertEqual(sum(r[1] == 'POST' for r in self.requests), 1)
        data, headers = self.requests[0][-2:]
        prefix = ('Content-Type: ' + headers['Content-Type'] + '\r\n\r\n').encode()
        parts = list(BytesParser(policy=policy.default).parsebytes(prefix + data).iter_parts())
        with wave.open(io.BytesIO(parts[1].get_payload(decode=True))) as wav:
            self.assertEqual(wav.readframes(wav.getnframes()),
                             (self.bass * 32768).astype('<i2').tobytes())

    def test_validate_duration_and_audio_before_prompt(self):
        for audio in (self.bass[:44100 * 5], np.zeros_like(self.bass), self.bass[:, None],
                      np.broadcast_to(np.float32(0.1), (44100 * 901,))):
            self.bass = audio
            with self.assertRaises(klangio.KlangioError):
                self.run_job()
        self.assertFalse(self.output.getvalue())
        self.assertEqual(self.requests, [])

    def test_upload_does_not_redirect_or_retry_or_expose_error(self):
        for reply in ((302, {'message': _KEY}), (503, {}), OSError(_KEY), (401, {}),
                      dict(job_id='https://invalid.example/' + _KEY, gen_midi=True)):
            self.responses = [reply]
            self.requests.clear()
            try:
                self.run_job()
            except klangio.KlangioError:
                self.assertNotIn(_KEY, traceback.format_exc())
            else:
                self.fail('expected a safe error')
            self.assertEqual(len(self.requests), 1)

    def test_repeat_after_interruption_only_fetches_existing_job(self):
        self.responses = [_ACCEPTED] + [OSError('lost connection')] * 3
        with self.assertRaisesRegex(klangio.KlangioError, 'retrieve'):
            self.run_job()
        cache = next(Path(self.folder.name).glob('*.json'))
        self.assertEqual(set(json.loads(cache.read_text())), {'job', 'saved'})
        self.assertNotIn(_KEY, cache.read_text())
        self.assertFalse(cache.stat().st_mode & 0o077)
        self.responses = [_COMPLETE, _midi(_NOTES)]
        self.run_job()
        self.assertEqual(sum(r[1] == 'POST' for r in self.requests), 1)
        self.assertEqual(len(self.output.getvalue().splitlines()), 2)

    def test_failed_job_does_not_resubmit(self):
        for status in ('FAILED', 'TIMED_OUT', 'CANCELLED'):
            self.responses = [_ACCEPTED, dict(status=status, error=_KEY)]
            with self.assertRaisesRegex(klangio.KlangioError, 'did not complete') as error:
                self.run_job()
            self.assertNotIn(_KEY, str(error.exception))
            self.assertEqual(list(Path(self.folder.name).iterdir()), [])
        self.assertEqual(sum(r[1] == 'POST' for r in self.requests), 3)

    def test_midi_tempo_map_across_tracks_and_excluded_drums(self):
        # 60 BPM after the first beat, stored in the separate tempo track.
        tempo = b'\x83\x60\xff\x51\x03\x0f\x42\x40'
        drum = b'\x00\x99\x24\x50\x83\x60\x89\x24\x00'
        events = klangio._events(_midi(tempo, _NOTES, drum), 6)
        self.assertEqual([e['end_time'] for e in events if e['type'] == 'end'], [.5, 1.5])
        self.assertEqual([e['pitch'] for e in events if e['type'] == 'start'], [28, 28])

    def test_bad_midi_fails_closed(self):
        for raw in (b'', _midi(), _midi(_NOTES)[:-2], _midi(b'\x00\x32'),
                    _midi(b'\x80' * 5), _midi(b'\x00\xff\x51\x01\x00')):
            with self.assertRaises(klangio.KlangioError):
                klangio._events(raw, 6)
