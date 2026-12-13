"""CREPE Notes worker checks. No network, downloads or song recordings."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import crepe_worker as worker

ROOT = Path(__file__).resolve().parents[1]
PYTHON = ROOT / '.runtime' / 'notes' / 'crepe' / 'bin' / 'python'


def event(pitch, start, end):
    return dict(pitch=pitch, start=start, end=end)


class CrepeTests(unittest.TestCase):
    def test_overlap_preserves_a_hold_and_next_attack(self):
        actual = []
        worker._join(actual, [event(28, 58, 61), event(32, 61, 62)], 0, 0, 60)
        worker._join(actual, [event(28, .4, 1.5), event(28, 1.5, 2.2)], 59, 60, 120)
        self.assertEqual(actual, [event(28, 58, 60.5), event(28, 60.5, 61.2)])

    def test_reattack_exactly_on_join_stays_separate(self):
        actual = [event(40, 59, 60)]
        worker._join(actual, [event(40, 0, 1), event(40, 1, 1.5)], 59, 60, 120)
        self.assertEqual(actual, [event(40, 59, 60), event(40, 60, 60.5)])

    def test_silence_and_invalid_audio_do_not_load_model(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(worker, '_segment') as model:
            path = Path(tmp) / 'clip.wav'
            for rate in (44100, 48000):
                with wave.open(str(path), 'wb') as stream:
                    stream.setparams((1, 2, rate, 0, 'NONE', 'not compressed'))
                    stream.writeframes(bytes(8192))
                if rate == 44100:
                    self.assertEqual(worker.transcribe(path), [])
                else:
                    with self.assertRaisesRegex(ValueError, 'mono'):
                        worker.transcribe(path)
            model.assert_not_called()

    @unittest.skipUnless('crepe' in os.environ.get('BASSLINE_TEST_NOTES', '').split(','),
                         'optional local CREPE Notes inference')
    def test_local_riff_with_low_b_and_repeated_a(self):
        from importlib.util import module_from_spec, spec_from_file_location
        spec = spec_from_file_location('setup_crepe', ROOT / 'setup' / 'install_crepe.py')
        installer = module_from_spec(spec)
        spec.loader.exec_module(installer)
        env = {k: os.environ[k] for k in ('HOME', 'PATH', 'LANG', 'TMPDIR') if k in os.environ}
        with tempfile.TemporaryDirectory() as tmp:
            src, dst = Path(tmp) / 'clip.wav', Path(tmp) / 'events.json'
            installer.make_riff(src)
            subprocess.run([PYTHON, '-I', worker.__file__, src, dst], cwd=tmp, env=env,
                           check=True, timeout=300)
            events = json.loads(dst.read_text())
            self.assertEqual([e['pitch'] for e in events], [23, 28, 33, 33, 38, 40, 35, 28])
            for i, e in enumerate(events):
                self.assertAlmostEqual(e['start'], i/2, delta=.07)
                self.assertTrue(e['start'] < e['end'] <= 4)
            self.assertEqual(set(Path(tmp).iterdir()), {src, dst})


if __name__ == '__main__':
    unittest.main()
