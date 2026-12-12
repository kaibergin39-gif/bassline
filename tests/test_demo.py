"""Public sample media is always synthesized and safe to repackage offline."""
import base64
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import wave

from browser import package


class DemoTests(unittest.TestCase):
    def test_chart_and_audio_match(self):
        data, script, audio = package.demo()
        chart = json.loads(data)
        self.assertEqual('Practice Groove.wav', chart['audioPath'])
        self.assertNotIn('audioPath', script)
        self.assertEqual(script, (package.web/'example.js').read_text())
        self.assertEqual(chart, json.loads((package.root/'examples'/'Practice Groove.basschart').read_text()))
        last = 0
        for bar in chart['bars']:
            self.assertEqual(bar['start'], last)
            self.assertEqual(bar['end']-last, bar['beats']*60/chart['bpm'])
            last = bar['end']
            tick = 0
            for note in bar['notes']:
                self.assertGreaterEqual(note['at'], tick)
                tick = note['at']+note['len']
                self.assertLessEqual(tick, bar['beats']*4)
        with wave.open(io.BytesIO(audio), 'rb') as wav:
            self.assertEqual(wav.getframerate(), 44100)
            self.assertEqual(wav.getnframes(), last*44100)

    def test_packager_ignores_local_recordings_and_edited_charts(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            examples = root/'examples'
            examples.mkdir()
            audio = examples/'Practice Groove.wav'
            audio.write_bytes(b'local audio')
            (examples/'Practice Groove.basschart').write_text(json.dumps({
                'title':'local song', 'audioPath':str(audio),
            }))
            with patch.object(package, 'root', root), \
                    patch.object(package, 'demo', return_value=('', '/* demo */', b'test audio')), \
                    patch('builtins.print'):
                package.build()
            html = (root/'Bassline.html').read_text()
            self.assertIn('/* demo */', html)
            self.assertIn(base64.b64encode(b'test audio').decode(), html)
            self.assertNotIn('local song', html)
            self.assertNotIn(base64.b64encode(b'local audio').decode(), html)
            self.assertNotIn(str(root), html)
            self.assertEqual(audio.read_bytes(), b'local audio')
