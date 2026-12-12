"""Deterministic tests on generated 44.1 kHz stems. No audio files or model required."""
import unittest

import numpy as np

from engine.bass import transcribe


RATE = 44100
STRINGS = (28, 33, 38, 43, 48, 30, 35, 40)


def pluck(midi, seconds, harmonics):
    t = np.arange(round(RATE * seconds)) / RATE
    if not midi:
        return np.zeros_like(t)
    angle = 2 * np.pi * 440 * 2 ** ((midi-69)/12) * t
    wave = sum(amp * np.sin(h * angle) for h, amp in enumerate(harmonics, 1))
    envelope = np.minimum(np.minimum((seconds-t)*48, 1), t*155) * np.exp(-1.5*t)
    return wave * envelope * .195


class BassTests(unittest.TestCase):
    def check_pattern(self, pattern, bpm, division, harmonics, beats=4):
        # Input durations count grid steps. Chart offsets/durations count sixteenths.
        tick = 16 // division
        expected, sounds, elapsed = [], [], 0
        for midi, steps in pattern:
            if midi:
                expected.append((elapsed, steps*tick, midi))
            sounds.append(pluck(midi, steps * 240 / (bpm * division), harmonics))
            elapsed += steps * tick
        bars = [dict(beats=beats, start=i*60*beats/bpm, end=(i+1)*60*beats/bpm)
                for i in range(elapsed // (beats*4))]
        transcribe(np.concatenate(sounds).astype('f'), bars, division)
        actual = [(i*beats*4 + n['at'], n['len'], n['midi'])
                  for i, bar in enumerate(bars) for n in bar['notes']]
        self.assertEqual(actual, expected)

    def test_pitch_octaves_repeated_plucks_and_fades(self):
        patterns = {
            'chromatic': [(p, 1) for p in range(25, 57)],
            'octaves': [(p+d, 1) for p in range(27, 43) for d in (0, 12)],
            'repeated': [(p, d) for p in STRINGS for d in (2, 1, 1, 2, 2)],
            'fades': [(p, 8) for p in STRINGS],
        }
        for bpm, division in ((95, 8), (148, 8), (180, 8), (110, 16)):
            for name, pattern in patterns.items():
                for harmonics in ((1, .76, .53, .2, .3, .04), (1,), (.4, 1, .28, .1, .2)):
                    with self.subTest(bpm=bpm, grid=division, part=name, wave=harmonics):
                        self.check_pattern(pattern, bpm, division, harmonics)

    def test_rests_and_meters(self):
        for division in (4, 8, 16):
            for beats in range(2, 7):
                with self.subTest(beats=beats, grid=division):
                    steps = 10 * beats * division // 4
                    pattern = [(23+i%38 if i%4 else 0, 1) for i in range(steps)]
                    self.check_pattern(pattern, 120, division, (1, .76, .53, .2, .3, .04), beats)
                    self.check_pattern([(0, steps)], 120, division, (1,), beats)

    def test_vibrato_and_detuning_do_not_split_sustains(self):
        t = np.arange(2*RATE) / RATE
        for depth in (0, .08, .15, .25):
            for detune in (0, .15, -.35):
                with self.subTest(depth=depth, detune=detune):
                    sounds = []
                    for midi in (28, 33, 38, 43, 48, 53):
                        freq = 440 * 2 ** ((midi+detune-69)/12)
                        vibrato = 2 ** (depth/12 * np.sin(2*np.pi*4*t))
                        a = 2*np.pi * np.cumsum(freq*vibrato) / RATE
                        sounds.append(.23 * (np.sin(a) + .8*np.sin(2*a)
                                             + .4*np.sin(3*a) + .2*np.sin(4*a)))
                    bars = [dict(beats=4, start=i*2, end=i*2+2) for i in range(len(sounds))]
                    transcribe(np.concatenate(sounds).astype('f'), bars)
                    for bar in bars:
                        self.assertEqual([(n['at'], n['len']) for n in bar['notes']], [(0, 16)])


if __name__ == '__main__':
    unittest.main()
