"""Offline regression tests for the separator selector and signal alignment."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from engine import separators as sep


class SeparatorTests(unittest.TestCase):
    def test_demucs_manifest_preserves_identity(self):
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/'hub'
            target=Path(tmp)/'runtime'
            source.mkdir()
            target.mkdir()
            manifest={'source_artifacts':[{'signature':'955717e8','checksum':'8726e21a'}],
                      'per_model_classes':['HTDemucsMLX'],'safetensors_sha256':'test-value'}
            config='htdemucs_config.json'
            (source/config).write_text(json.dumps(manifest))
            (source/'htdemucs.safetensors').write_bytes(b'test')
            sep._demucs_cache(source,target)
            self.assertEqual(json.loads((source/config).read_text()),manifest)
            self.assertEqual(json.loads((target/config).read_text()),
                             {'torch_signatures':['955717e8'],'per_model_class':['HTDemucs'],
                              'safetensors_sha256':'test-value'})
            self.assertTrue((target/'htdemucs.safetensors').samefile(source/'htdemucs.safetensors'))

    def test_partial_download_is_unavailable(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(sep, 'MODELS', Path(tmp)):
            name, size, _ = sep.FILES['demucs'][-1]
            target = Path(tmp)/name
            target.parent.mkdir()
            with Path(str(target) + '.part').open('wb') as out:
                out.truncate(size//2)
            models = sep.catalog()
            self.assertTrue(models['umx_refined']['available'])
            self.assertIn('49%', models['demucs']['reason'])
            self.assertFalse(models['demucs']['available'])
            self.assertFalse(models['ensemble']['available'])
            with self.assertRaises(ValueError):
                sep.separate(None, 'demucs')
            with self.assertRaises(ValueError):
                sep.separate(None, '../file')

    def test_ola_keeps_edges_and_subsample_alignment(self):
        rng = np.random.default_rng(42)
        for size in (1, 200, 201, 202, 2000, 2623):
            stereo = rng.normal(size=(size,2)).astype('f')
            reports = []
            got = sep._overlap_add(stereo, 400, lambda x: x.mean(axis=0), reports.append)
            np.testing.assert_allclose(got, stereo.mean(axis=1), atol=1e-6)
            self.assertEqual(reports, sorted(reports))
            self.assertEqual(reports[-1], 1)

    def test_refined_is_aligned_finite_and_nonempty(self):
        t = np.arange(2*44100 + 137) / 44100
        music = (.2*np.sin(t * 55 * 2*np.pi) + .1*np.sin(t * 110 * 2*np.pi)).astype('f')
        reports = []
        bass = sep.separate(np.stack([music, music], axis=1), 'umx_refined',
                            lambda value, _: reports.append(value))
        self.assertEqual(bass.dtype, np.float32)
        self.assertEqual(bass.shape, music.shape)
        self.assertTrue(np.all(np.isfinite(bass)))
        self.assertGreater(np.std(bass), .001)
        self.assertGreater(np.corrcoef(music, bass)[0,1], .75)
        self.assertEqual(reports, sorted(reports))
        self.assertEqual(reports[-1], 1)

    def test_damaged_weights_rejected_before_launch(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(sep, 'MODELS', Path(tmp)):
            (Path(tmp)/'model').write_bytes(b'wrong')
            manifest = [('model', 5, hashlib.sha256(b'right').hexdigest())]
            with patch.dict(sep.FILES, demucs=manifest):
                with self.assertRaisesRegex(ValueError, 'verification'):
                    sep._run_mlx(None, 'demucs', lambda *args: None)


if __name__ == '__main__':
    unittest.main()
