"""Mirelo contract tests with synthetic PCM and a scripted HTTPS transport."""
from email import policy
from email.parser import BytesParser
import io
import json
from pathlib import Path
import tempfile
import traceback
import unittest
from unittest.mock import MagicMock, Mock, patch
from urllib.parse import parse_qs, urlsplit
import wave

import numpy as np

from engine import mirelo


KEY = 'fake-private-value'
ASSET = '037ab4ed-e69e-422a-ae02-19ff6a18400b'
JOB = '2a561d13-00ef-426f-8ddd-b86f8e689f29'
ROUTE = '/v2/audio-to-midi/v2'
STORAGE = 'bucket.s3.eu-central-1.amazonaws.com'
TICKET = dict(id=ASSET, upload_url='https://' + STORAGE + '/bucket', max_bytes=1024**2,
              fields={'key': 'abc', 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'Policy': 'a+b/='})
QUOTE = dict(credits=20, credits_available=120, credits_required=20, rerun=False,
             billing_mode='metered', recovery_action=None, provisioning_state='ready',
             credit_shortfall=0, estimated_ms=2000, recovery_url=None)
ACCEPTED = dict(job_id=JOB, job_url='https://invalid.example/ignored')
NOTE = dict(instrument='electric_bass', pitch=38, start=.15, end=.6, velocity=65)


def success(*notes):
    return dict(job_id=JOB, status='succeeded',
                result=dict(notes=list(notes), model='audio-to-midi-2.0',
                            midi_url='https://invalid.example/unused.mid'))


class MireloTests(unittest.TestCase):
    def setUp(self):
        pcm = np.arange(44100 * 2, dtype='<i2')
        self.audio = pcm.astype('f') / 32768
        self.responses = [TICKET, (204, {}), QUOTE, ACCEPTED, success(NOTE)]
        self.requests = []
        self.confirm = Mock(return_value=True)
        self.progress = Mock()
        transport = patch.object(mirelo, 'HTTPSConnection', self.connect)
        clock = patch.object(mirelo.time, 'sleep')
        route = patch.object(mirelo, '_SYNC_LIMIT', 0)
        route.start()
        self.addCleanup(route.stop)
        transport.start()
        self.sleep = clock.start()
        self.addCleanup(transport.stop)
        self.addCleanup(clock.stop)

    def connect(self, host, timeout):
        self.assertGreater(timeout, 0)
        conn = MagicMock()

        def capture(method, path, body, headers):
            if isinstance(body, tuple):
                body = b''.join(body)
            self.requests.append((host, method, path, body, headers))
        conn.request.side_effect = capture
        reply = self.responses.pop(0)
        if isinstance(reply, Exception):
            conn.getresponse.side_effect = reply
        else:
            response = conn.getresponse.return_value.__enter__.return_value
            status, data = reply if isinstance(reply, tuple) else (200, reply)
            response.status = status
            response.getheader.return_value = '4' if status == 409 else None
            response.read.return_value = json.dumps(data).encode()
        return conn

    def transcribe(self):
        return mirelo.transcribe(self.audio, KEY, self.progress, self.confirm)

    def test_normal_song_receives_notes_directly_and_reuses_result(self):
        self.responses[3:] = [success(NOTE)['result']]
        with tempfile.TemporaryDirectory() as folder,patch.object(mirelo,'_SYNC_LIMIT',720):
            expected=mirelo.transcribe(self.audio,KEY,self.progress,self.confirm,cache=folder)
            self.assertEqual(self.requests[-1][2],ROUTE + '/sync')
            self.assertIn('Idempotency-Key',self.requests[-1][4])
            again=mirelo.transcribe(self.audio,KEY,self.progress,self.confirm,cache=folder)
            self.assertEqual(expected,again)
            self.assertEqual(len(self.requests),4)
            self.confirm.assert_called_once()
            cached=next(Path(folder).glob('*.json')).read_text()
            self.assertNotIn(KEY,cached)
            self.assertNotIn('url',cached)

    def test_long_job_uses_returned_path_and_resumes_after_404(self):
        route='/v2/audio-to-midi/v1.0/jobs/'+JOB
        self.responses[3:]=[dict(ACCEPTED,job_url=route)]+[(404,{})]*3+[success(NOTE)]
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(mirelo.MireloError,JOB):
                mirelo.transcribe(self.audio,KEY,self.progress,self.confirm,cache=folder)
            events,_=mirelo.transcribe(self.audio,KEY,self.progress,self.confirm,cache=folder)
            self.assertEqual(events[0]['pitch'],38)
            self.assertEqual([r[2] for r in self.requests[4:]],[route]*4)
            self.confirm.assert_called_once()

    def test_404_is_retried_without_rebilling(self):
        self.responses.insert(-1,(404,{}))
        self.transcribe()
        self.assertEqual([r[2] for r in self.requests].count(ROUTE+'/jobs'),1)
        self.assertEqual([r[2] for r in self.requests].count(ROUTE+'/jobs/'+JOB),2)

    def test_exact_pcm_opaque_fields_and_final_performance_notes(self):
        self.responses[4:] = [
            dict(job_id=JOB, status='processing', progress_percent=55, notes=[dict(NOTE, pitch=33)]),
            success(NOTE, dict(NOTE, instrument='drums'), dict(NOTE, instrument='program_33',
                    start=.6, end=2.1, pitch=62, velocity=None))]
        events, model = self.transcribe()
        self.assertEqual(model, 'audio-to-midi-2.0')
        self.assertEqual([e.get('pitch') for e in events], [38, None, 62, None])
        self.assertEqual(events[0]['start_time'], .15)
        self.assertEqual(events[-1]['end_time'], 2.)
        self.assertEqual(events[2]['index'], events[-1]['start_event_index'])
        ticks = [call.args[0] for call in self.progress.call_args_list]
        self.assertEqual(ticks, sorted(ticks))
        self.assertEqual(ticks[-1], 1)
        self.assertEqual([r[2].split('?')[0] for r in self.requests],
                         ['/v3/assets', '/bucket', ROUTE + '/preflight', ROUTE + '/jobs',
                          ROUTE + '/jobs/' + JOB, ROUTE + '/jobs/' + JOB])
        self.assertEqual(json.loads(self.requests[0][3]), {'content_type': 'audio/wav'})
        for host, method, path, body, headers in self.requests:
            if host == STORAGE:
                self.assertNotIn('Authorization', headers)
            else:
                self.assertEqual(host, 'api.mirelo.ai')
                self.assertEqual(headers['Authorization'], 'Bearer ' + KEY)
            self.assertNotIn(KEY.encode(), body or b'')
        host, method, _, body, headers = self.requests[1]
        self.assertEqual((host, method), (STORAGE, 'POST'))
        self.assertEqual(int(headers['Content-Length']), len(body))
        prefix = ('Content-Type: ' + headers['Content-Type'] + '\r\n\r\n').encode()
        parts = list(BytesParser(policy=policy.default).parsebytes(prefix + body).iter_parts())
        self.assertEqual({p.get_param('name', header='content-disposition'): p.get_payload()
                          for p in parts[:-1]}, TICKET['fields'])
        self.assertEqual(parts[-1].get_filename(), 'bass.wav')
        with wave.open(io.BytesIO(parts[-1].get_payload(decode=True))) as wav:
            self.assertEqual(wav.getparams()[:4], (1, 2, 44100, len(self.audio)))
            self.assertEqual(wav.readframes(len(self.audio)), np.arange(len(self.audio), dtype='<i2').tobytes())
        self.assertEqual(parse_qs(urlsplit(self.requests[2][2]).query),
                         dict(duration_ms=['2000'], asset_id=[ASSET]))
        self.confirm.assert_called_once_with(dict(credits=20, credits_available=120,
                                                  rerun=False, billing_mode='metered'))
        self.assertEqual(json.loads(self.requests[3][3]), dict(audio=dict(type='asset', asset_id=ASSET),
                         timing='performance', starts_at='audio', instruments=['electric_bass']))

    def test_no_billable_request_without_positive_confirmation(self):
        for decision in (False, None, 'true', 1):
            with self.subTest(decision=decision):
                self.responses = [TICKET, (204, {}), dict(QUOTE, rerun=True)]
                self.confirm.return_value = decision
                with self.assertRaisesRegex(mirelo.MireloError, 'declined'):
                    self.transcribe()
                self.assertTrue(self.confirm.call_args.args[0]['rerun'])
        self.assertFalse(any('/jobs' in r[2] for r in self.requests))

    def test_invalid_or_unaffordable_quote_never_offers_purchase(self):
        for changes in (dict(credits=True), dict(credits='20'), dict(credits_available=3),
                        dict(credits_required=21),
                        dict(provisioning_state='pending'), dict(recovery_action='view_plans')):
            with self.subTest(changes=changes):
                self.responses = [TICKET, (204, {}), dict(QUOTE, **changes)]
                with self.assertRaises(mirelo.MireloError):
                    self.transcribe()
        self.confirm.assert_not_called()
        self.assertFalse(any('/jobs' in r[2] for r in self.requests))

    def test_ambiguous_create_reuses_same_body_and_operation(self):
        self.responses[3:3] = [TimeoutError(KEY), (409, {})]
        self.transcribe()
        self.assertTrue(self.requests[3][4]['Idempotency-Key'])
        self.assertEqual(self.requests[3], self.requests[4])
        self.assertEqual(self.requests[4], self.requests[5])
        self.sleep.assert_any_call(4)
        self.confirm.assert_called_once()

    def test_bad_ticket_redirects_and_errors_stay_private(self):
        cases = [
            [(401, dict(message=KEY))], [(302, dict(location=KEY))],
            [dict(TICKET, upload_url='http://' + STORAGE)],
            [dict(TICKET, upload_url='https://' + STORAGE + '.evil.example')],
            [dict(TICKET, max_bytes=128)], [TICKET, (307, dict(location=KEY))],
            [TICKET, (204, {}), (402, dict(error=KEY))],
            [TICKET, (204, {}), QUOTE, ACCEPTED, dict(job_id=JOB, status='errored', error=dict(message=KEY))],
            [TICKET, (204, {}), QUOTE, ACCEPTED, dict(success(NOTE), job_id=ASSET)],
            [TimeoutError(KEY)] * 3, [ValueError(KEY)],
        ]
        for case in cases:
            with self.subTest(length=len(case)):
                self.responses = case.copy()
                self.requests.clear()
                try:
                    self.transcribe()
                except mirelo.MireloError:
                    self.assertNotIn(KEY, traceback.format_exc())
                else:
                    self.fail('unexpected success')
                self.assertEqual(len(self.requests), len(case))

    def test_empty_results_and_invalid_input(self):
        for notes in ([], [dict(NOTE, instrument='drums')]):
            self.responses = [TICKET, (204, {}), QUOTE, ACCEPTED, success(*notes)]
            with self.assertRaisesRegex(mirelo.MireloError, 'no usable'):
                self.transcribe()
        self.requests.clear()
        for bad in (np.zeros(20), np.ones((20, 2)), np.array([np.nan])):
            with self.assertRaises(mirelo.MireloError):
                mirelo.transcribe(bad, KEY, self.progress, self.confirm)
        with self.assertRaises(mirelo.MireloError):
            mirelo.transcribe(self.audio, KEY + '\n', self.progress, self.confirm)
        self.assertFalse(self.requests)

    def test_unmetered_accepts_null_capacity_and_missing_release(self):
        self.responses[2] = dict(QUOTE, credits_available=None, billing_mode='unmetered',
                                 credits_required=0)
        self.responses[-1]['result']['model'] = None
        _, release = self.transcribe()
        self.assertIsNone(release)
        self.assertIsNone(self.confirm.call_args.args[0]['credits_available'])
