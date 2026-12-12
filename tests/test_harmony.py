"""Small deterministic signal tests. Run with python3 -m unittest discover -s tests."""
import json
import unittest

import numpy as np

from engine.harmony import analyze


RATE = 22050
START = .322
PROGRESSION = [(48, 52, 55), (55, 59, 62), (57, 60, 64), (53, 57, 60)]
NAMES = ['C', 'G', 'Am', 'F']


def song(bpm=120, beats=4, split=False, stop=0, drums_only=False, bars=8):
    """Triads with a kick pulse and an optional central stop."""
    beat = 60 / bpm
    result = np.zeros(int((START + (bars * beats + stop) * beat) * RATE), dtype='f')
    rng = np.random.default_rng(42)
    for i in range(bars * beats):
        at = i if i < (bars // 2) * beats else i + stop
        start = int((START + at * beat) * RATE)
        block = result[start:start + int(beat * RATE)]
        t = np.arange(len(block)) / RATE
        tick = .45 if i % beats == 0 else .30
        noise = .5 * rng.standard_normal(len(t))
        block += tick * (noise + np.sin(2 * np.pi * 60 * t)) * np.exp(-30 * t)
        if not drums_only:
            span = beats // 2 if split else beats
            chord = PROGRESSION[(i // span) % len(PROGRESSION)]
            for midi in (*chord, chord[0] - 12):
                hz = 440 * 2 ** ((midi - 69) / 12)
                block += .14 * np.sin(2 * np.pi * hz * t) * np.exp(-t)
    return result


class HarmonyTests(unittest.TestCase):
    def test_grid_and_triads(self):
        for bpm in (70, 111.5, 120, 160, 185):
            with self.subTest(bpm=bpm):
                chart = analyze(song(bpm), RATE)
                json.dumps(chart, allow_nan=False)
                self.assertAlmostEqual(chart['bpm'], bpm, delta=.2)
                self.assertAlmostEqual(chart['offset'], START, delta=.02)
                self.assertEqual(chart['key'], 'C')
                self.assertEqual([b['chords'] for b in chart['bars']],
                                 [[dict(at=0, name=n)] for n in NAMES * 2])

    def test_half_bar_changes(self):
        chart = analyze(song(split=True), RATE)
        first = chart['bars'][0]['chords']
        self.assertEqual(first, [dict(at=0, name='C'), dict(at=8, name='G')])

    def test_meter_override(self):
        chart = analyze(song(beats=3), RATE, bpm=120, beats=3, offset=START)
        self.assertEqual(chart['bpm'], 120)
        self.assertEqual(chart['offset'], START)
        self.assertEqual([b['beats'] for b in chart['bars']], [3] * 8)

    def test_short_stop_and_full_bar_rest(self):
        y = song(stop=2, bars=12)
        chart = analyze(y, RATE, bpm=120, offset=START)
        self.assertEqual([b['beats'] for b in chart['bars']], [4] * 6 + [2] + [4] * 6)
        steady = analyze(y, RATE, bpm=120, offset=START, detect_breaks=False)
        self.assertTrue(all(b['beats'] == 4 for b in steady['bars']))
        full = analyze(song(stop=4, bars=12), RATE, bpm=120, offset=START)
        self.assertEqual([b['beats'] for b in full['bars']], [4] * 13)

    def test_no_chords_on_drums(self):
        chart = analyze(song(drums_only=True), RATE)
        self.assertFalse(any(b['chords'] for b in chart['bars']))


if __name__ == '__main__':
    unittest.main()
