"""Verify the offline Tsumugi adapter and, when installed, run real inference."""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from engine import tsumugi_worker as worker
from setup import install_tsumugi as installer


class TsumugiTests(unittest.TestCase):
    def setUp(self):
        area = tempfile.TemporaryDirectory()
        self.addCleanup(area.cleanup)
        self.folder = Path(area.name)

    def test_bad_checkpoint_is_never_passed_to_loader(self):
        path = self.folder / "model.pth"
        path.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "failed verification"):
            with worker.verified(path, worker.WEIGHTS_SHA):
                self.fail("unverified file")
        with worker.verified(path, hashlib.sha256(b"changed").hexdigest()) as stream:
            self.assertEqual(stream.read(), b"changed")

    def test_reject_modified_source_before_import(self):
        path = self.folder / "code.zip"
        path.write_bytes(b"not the archive")
        with self.assertRaisesRegex(ValueError, "failed verification"):
            with worker.source_package(path):
                self.fail("unverified package")

    def test_rejected_download_keeps_previous_file(self):
        path = self.folder / "archive.zip"
        path.write_bytes(b"old")

        def fake_curl(command, env, check):
            self.assertTrue(check)
            self.assertIn("=https", command)
            self.assertNotIn("HF_TOKEN", env)
            self.assertNotIn("OPENAI_API_KEY", env)
            Path(command[command.index("--output") + 1]).write_bytes(b"bad")

        with patch.object(installer.subprocess, "run", side_effect=fake_curl):
            with self.assertRaisesRegex(ValueError, "failed verification"):
                installer.fetch(path, "https://example.invalid", 3, worker.SOURCE_SHA)
        self.assertEqual(path.read_bytes(), b"old")
        self.assertEqual(list(self.folder.iterdir()), [path])

    def test_sample_times_low_b_replucks_and_bounds(self):
        def note(pitch, start, end):
            return SimpleNamespace(pitch=pitch, start_sample=start, end_sample=end)

        result = worker.events([note(23, 11025, 44100), note(23, -10, 11025),
                                note(104, 0, 100), note(35, 100, 100)], 22050)
        self.assertEqual(result, [dict(pitch=23, start=0, end=.5),
                                  dict(pitch=23, start=.5, end=1)])

    @unittest.skipUnless((installer.RUNTIME / "bass-v2.ready").is_file(), "Optional Tsumugi pack")
    def test_generated_riff(self):
        source, target = self.folder / "riff.wav", self.folder / "notes.json"
        installer.test_clip(source)
        subprocess.run([installer.PYTHON, "-I", "-B", worker.__file__, source, target],
                       env=installer.ENV, check=True, timeout=300, capture_output=True)
        events = json.loads(target.read_text())
        self.assertEqual([event["pitch"] for event in events], [33, 38, 40, 35])
        for beat, event in enumerate(events):
            self.assertAlmostEqual(event["start"], beat, delta=.05)
            self.assertAlmostEqual(event["end"], beat + 1, delta=.1)
