"""MuScriptor setup should only publish a verified, working local model."""
import hashlib
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import wave

from setup import install_notes as installer


class MediumInstallerTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        root = Path(work.name)
        self.source = root / 'Downloads' / 'model.safetensors'
        self.source.parent.mkdir()
        self.source.write_bytes(b'new')
        self.target = root / 'muscriptor-medium' / 'model.safetensors'
        self.target.parent.mkdir()
        self.target.write_bytes(b'old')
        for change in (
            patch.object(installer.notes, 'MUSCRIPTOR', self.target),
            patch.object(installer, 'MEDIUM_BYTES', 3),
            patch.object(installer, 'MEDIUM_SHA256', hashlib.sha256(b'new').hexdigest()),
            patch.object(installer, '_muscriptor_runtime'),
        ):
            change.start()
            self.addCleanup(change.stop)

    def test_hash_mismatch_never_runs_model(self):
        self.source.write_bytes(b'bad')
        with patch.object(installer, '_test_medium') as test, self.assertRaises(SystemExit):
            installer.muscriptor(self.source)
        test.assert_not_called()
        self.assertEqual(self.target.read_bytes(), b'old')
        self.assertEqual(list(self.target.parent.iterdir()), [self.target])

    def test_failed_transcription_preserves_previous_model(self):
        with patch.object(installer.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'muscriptor')):
            with self.assertRaises(subprocess.CalledProcessError):
                installer.muscriptor(self.source)
        self.assertEqual(self.target.read_bytes(), b'old')
        self.assertEqual(list(self.target.parent.iterdir()), [self.target])

    def test_verify_in_medium_folder_before_publishing(self):
        def fake_cli(command, *, env, check):
            self.assertTrue(check)
            self.assertEqual(env['HF_HUB_OFFLINE'], '1')
            self.assertNotIn('HF_TOKEN', env)
            staged = command[command.index('--model') + 1]
            self.assertEqual(staged.parent.parent, self.target.parent)
            self.assertEqual(staged.read_bytes(), b'new')
            self.assertEqual(self.target.read_bytes(), b'old')
            with wave.open(str(command[2])) as audio:
                self.assertEqual(audio.getnframes(), 88200)
            command[command.index('--output') + 1].write_text('[]')

        with patch.object(installer.subprocess, 'run', side_effect=fake_cli):
            installer.muscriptor(self.source)
        self.assertEqual(self.target.read_bytes(), b'new')
        self.assertEqual(self.source.read_bytes(), b'new')
        self.assertEqual(list(self.target.parent.iterdir()), [self.target])
