"""Loopback integration tests use only a generated three-second waveform."""
import http.client
import io
import json
import math
import os
from pathlib import Path
import re
import struct
import threading
import time
import unittest
from unittest.mock import patch
import wave

from browser import server


def tone():
    out = io.BytesIO()
    with wave.open(out, 'wb') as audio:
        audio.setparams((2, 2, 44100, 0, 'NONE', ''))
        block = b''.join(struct.pack('<h', int(12000 * math.sin(t * math.tau * 82 / 44100))) * 2
                         for t in range(44100))
        audio.writeframes(block * 3)
    return out.getvalue()


class BrowserServerTests(unittest.TestCase):
    def setUp(self):
        try:
            self.server = server.Server(0)
        except PermissionError:
            self.skipTest('Loopback sockets unavailable in this sandbox.')
        self.thread = threading.Thread(target=self.server.serve_forever, args=(.02,))
        self.thread.start()
        self.headers = {'X-Bassline-Session': self.server.token, 'Origin': self.server.origin}
        self.work = Path(self.server.work.name)

    def tearDown(self):
        self.server.shutdown()
        self.thread.join()
        self.server.server_close()
        self.assertFalse(self.work.exists())

    def request(self, method, path, status=200, body=None, headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        try:
            conn.request(method, path, body=body, headers=self.headers if headers is None else headers)
            reply = conn.getresponse()
            data = reply.read()
            self.assertEqual(reply.status, status, data[:100])
            self.assertNotIn('Access-Control-Allow-Origin', reply.headers)
            return json.loads(data) if reply.getheader('Content-Type') == 'application/json' else data
        finally:
            conn.close()

    def upload(self, settings, body=None):
        headers = dict(self.headers, **{'X-Bassline-Name': 'Song%20name.wav',
                                        'X-Bassline-Options': json.dumps(settings)})
        response = self.request('POST', '/api/analyze', 202, body or tone(), headers)
        return '/api/jobs/' + response['id']

    def wait(self, url):
        for _ in range(400):
            state = self.request('GET', url)
            if 'error' in state or state.get('done'):
                return state
            self.assertIn('progress', state)
            self.assertIn('label', state)
            time.sleep(.1)
        self.fail('Worker timed out')

    def test_static_and_private_routes(self):
        self.assertTrue(server.existing(self.server.server_port))
        body = self.request('GET', '/', headers={}).decode()
        self.assertEqual(re.search('name="bassline-session" content="([^"]+)"', body)[1],
                         self.server.token)
        self.assertIn("connect-src 'self'", body)
        self.assertIn('Bassline', self.request('GET', '/app.js', headers={}).decode())
        for path in ['/server.py', '/../engine/transcribe.py', '/%2e%2e/example.wav',
                     '/api/jobs/../../../README.md', '/index.html/../README.md']:
            self.request('GET', path, 404)
        for headers in [{}, {'Host': 'example.org'}, {'Origin': 'https://example.org'},
                        {'Sec-Fetch-Site': 'cross-site'}, {'X-Bassline-Session': 'wrong'}]:
            self.request('GET', '/api/example.wav', 403, headers=headers)
        self.request('GET', '/', 403, headers={'Host': 'attacker.invalid'})
        self.request('POST', '/api/analyze', 403, b'x', {'X-Bassline-Session':self.server.token})
        for opts in ({'source': '/tmp/not-allowed'}, {'division': 0}, {'beats': '4'}):
            headers = dict(self.headers, **{'X-Bassline-Name': 't.wav', 'X-Bassline-Options': json.dumps(opts)})
            self.request('POST', '/api/analyze', 400, b'x', headers)
        self.assertFalse(self.server.jobs)
        dummy = self.work.resolve() / 'test.mp3'
        with patch.object(server, 'EXAMPLE', dummy):
            self.request('GET', '/api/example.wav', 404)
            dummy.write_bytes(b'local sample')
            self.assertEqual(self.request('GET', '/api/example.wav'), b'local sample')

    def test_analysis_and_delete(self):
        url = self.upload({'direct': True, 'bpm': 120, 'offset': 0})
        self.request('GET', url, 403, headers={})
        self.request('DELETE', url, 403, headers={})
        result = self.wait(url)
        self.assertTrue(result.get('done'), result)
        self.assertNotIn('audioPath', result['chart'])
        self.assertTrue(result['chart']['bars'])
        self.request('GET', url + '/stem', 404)
        self.request('DELETE', url)
        self.request('GET', url, 404)
        self.assertFalse(list(self.work.iterdir()))

    def test_browser_is_local_even_when_launcher_environment_has_keys(self):
        private={'OPENAI_API_KEY':'unit-test-value','MIRELO_API_KEY':'unit-test-value',
                 'BASSLINE_ENABLE_REVIEW':'1','BASSLINE_MIRELO':'ready','PYTHONPATH':'test-only'}
        with patch.dict(os.environ,private):
            self.assertFalse(set(private).intersection(server.worker_env()))
            models=self.request('GET','/api/engines')
            self.assertFalse(models['review'])
            self.assertNotIn('mirelo',models['noteModel'])
            for opts in ({'noteModel':'mirelo'},{'review':{'consent':True,'bars':[[1,4,[],[]]]}}):
                with self.assertRaises(ValueError):
                    server.options(json.dumps(opts))

    def test_oversized_upload_never_starts_an_analysis(self):
        with patch.object(server,'MAX_UPLOAD',2):
            self.request('POST','/api/analyze',413,b'123')
        self.assertFalse(self.server.jobs)

    def test_stem_and_cancellation(self):
        cancelled = self.upload({'stemOnly': True})
        self.request('DELETE', cancelled)
        self.assertFalse(list(self.work.iterdir()))
        url = self.upload({'stemOnly': True})
        self.assertEqual(self.wait(url), {'done': True})
        self.request('GET', url + '/stem', 403, headers={})
        stem = self.request('GET', url + '/stem')
        with wave.open(io.BytesIO(stem)) as audio:
            self.assertEqual(audio.getnframes(), 44100 * 3)
        # Leave the result for teardown to verify cleanup on server shutdown.

    def test_bad_audio(self):
        result = self.wait(self.upload({}, b'not valid audio'))
        self.assertIn('error', result)
        self.assertNotIn('/', result['error'])


if __name__ == '__main__':
    unittest.main()
