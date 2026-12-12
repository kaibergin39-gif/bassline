"""Model-independent checks with optional smoke tests for installed packs."""
import json
import unittest
from unittest.mock import patch

import numpy as np

from engine import harmony, structure


def song():
    t = np.arange(44100 * 8) / 44100
    tone = sum(np.sin(2 * np.pi * f * t) for f in (130.813, 164.814, 195.998))
    tone *= .15 * np.exp(-2 * (t % .5))
    return np.column_stack((tone, tone)).astype("f")


def progress(fraction, label):
    assert 0 <= fraction <= 1 and label


class StructureTests(unittest.TestCase):
    def test_classic_is_unchanged(self):
        audio = song()
        mono = audio.reshape(-1, 4).mean(axis=-1)
        expected = harmony.analyze(mono, 22050, bpm=120, offset=0)
        doc = structure.analyze(audio, dict(bpm=120, offset=0), progress)
        self.assertEqual(expected, doc)

    def test_pulse_map_and_missing_click(self):
        pulses = .31 + np.arange(80) * .5
        result = structure._pulse_map(np.delete(pulses, [6, 12, 72]), pulses[::4], 4, 41, .31)
        self.assertEqual(result["bpm"], 120)
        self.assertEqual(result["offset"], .31)
        self.assertIsNone(result["grid"])
        self.assertIsNone(structure._pulse_map([.5], [], 4, 10, .5))

    def test_tracker_frame_quantization_and_unstable_tail(self):
        clicks = .21 + np.arange(240) * 60/137
        detected = np.round(clicks * 50) / 50
        detected[-4:] -= [.02, .04, .09, .11]
        result = structure._pulse_map(detected, detected[::4], 4, 106, .20)
        self.assertEqual(result["bpm"], 137)
        self.assertAlmostEqual(result["offset"], .21, delta=.01)
        self.assertIsNone(result["grid"])

    def test_drifting_performance_keeps_its_original_timestamps(self):
        pulses = .25 + np.arange(15)*.47 + np.arange(15)**2*.004
        with patch.object(structure, "catalog", return_value={"beatthis":{"available": True}}), \
             patch.object(structure, "_detect_beats", return_value=(pulses, pulses[::4])):
            doc = structure.analyze(song(), dict(beatModel="beatthis", offset=.25), progress)
            bars = doc["bars"]
            self.assertGreaterEqual(len(bars), 3)
            self.assertEqual(doc["offset"], .25)
            self.assertAlmostEqual(bars[2]["start"], pulses[8], delta=.04)
            self.assertGreater(bars[2]["end"] - bars[2]["start"], bars[0]["end"] - bars[0]["start"])
            for left, right in zip(bars, bars[1:]):
                self.assertEqual(left["end"], right["start"])
            self.assertTrue(all(b["end"] > b["start"] for b in bars))
            self.assertEqual(json.loads(json.dumps(doc, allow_nan=False)), doc)
            fixed = structure.analyze(song(), dict(beatModel="beatthis", bpm=125, offset=.2), progress)
            self.assertEqual(fixed["bpm"], 125)
            self.assertEqual(fixed["offset"], .2)

    def test_cqt_pitch_and_shape(self):
        t = np.arange(22050 * 2) / 22050
        for midi in (24, 28, 40, 57, 69, 84):
            y = .4 * np.sin(2*np.pi*t*440*2**((midi-69)/12))
            x = structure._log_cqt(y)
            self.assertEqual(x.shape, (1+len(t)//2048, 144))
            self.assertEqual(x[len(x)//2].argmax(), 2*(midi-24))
            self.assertTrue(np.all(np.isfinite(x)))

    def test_extended_chords_and_quiet_sections(self):
        chart = dict(key="F", bars=[dict(start=0, end=2, beats=4), dict(start=2, end=3, beats=2)])
        probs = np.zeros((34, 170))
        times = np.arange(34) * 2048 / 22050
        probs[times < 1, 10*14 + 8] = 1
        probs[(times >= 1) & (times < 2), 7*14 + 6] = 1
        probs[times >= 2, 169] = 1
        structure._place_chords(chart, probs)
        self.assertEqual(chart["bars"][0]["chords"], [dict(at=0, name="Bbmaj7"), dict(at=8, name="Gm7")])
        self.assertEqual(chart["bars"][1]["chords"], [])

    def test_upper_triad_over_an_independent_bass_root(self):
        chart = dict(key="F", bars=[dict(start=0, end=2, beats=4,
                                         chords=[dict(at=0, name="Dm")])])
        p = np.zeros((22, 170))
        p[:, 5*14 + 1] = .8  # F major in the upper voices
        p[:, 2*14] = .2
        structure._place_chords(chart, p)
        self.assertEqual(chart["bars"][0]["chords"], [dict(at=0, name="Dm7")])

    def test_unknown_or_missing_engine(self):
        with self.assertRaisesRegex(ValueError, "supported"):
            structure.analyze(song(), dict(beatModel="missing"), progress)
        missing = dict(available=False, label="Model", reason="Install this pack")
        with patch.object(structure, "catalog", return_value={"chordmini": missing}):
            with self.assertRaisesRegex(ValueError, "Install this pack"):
                structure.analyze(song(), dict(chordModel="chordmini"), progress)

    def test_local_engines_when_installed(self):
        catalog = structure.catalog()
        installed = {key: model for key, model in (("chordModel","chordmini"), ("beatModel","beatthis"))
                     if catalog[model]["available"]}
        if not installed:
            self.skipTest("Install an optional timing or chord model for inference tests")
        doc = structure.analyze(song(), installed, progress)
        self.assertTrue(doc["bars"])
        json.dumps(doc, allow_nan=False)
        if "chordModel" in installed:
            self.assertTrue(any(b["chords"] for b in doc["bars"]))


if __name__ == "__main__":
    unittest.main()
