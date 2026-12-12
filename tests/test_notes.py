"""Neural note decoding and timing. No model downloads in the test suite."""
import json
import os
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch
import wave

import numpy as np

from engine import notes


def _events(*items):
    result = []
    for i, (name, pitch, start, end) in enumerate(items):
        result.extend([dict(type='start', index=i, instrument=name, pitch=pitch, start_time=start),
                       dict(type='end', start_event_index=i, end_time=end)])
    return result


class NoteModelTests(unittest.TestCase):
    def test_grid_short_bar_replucks_sustains_and_rests(self):
        bars = [dict(start=0, end=2, beats=4, chords=['Am'], section='Verse'),
                dict(start=2, end=2.8, beats=2, cue='break')]
        original = [dict(b) for b in bars]
        events = _events(('Electric Bass', 33, 0, .50),
                         ('Electric Bass', 33, .50, 1.0),
                         ('Electric Bass', 35, 1.26, 2.2),
                         ('Electric Bass', 43, 2.4, 2.8),
                         ('Bass Drum', 36, 1., 1.25),
                         ('Bassoon', 40, 2.2, 2.4),
                         ('Electric Guitar', 46, 1., 1.25))
        frames = notes._events_to_frames(events, 2.8)
        notes._quantize(np.full(44100*3, .5, 'f'), bars, 8, frames, 'muscriptor')
        self.assertEqual([[(n['at'], n['len'], n['midi']) for n in b['notes']] for b in bars],
                         [[(0,4,33), (4,4,33), (10,6,35)], [(0,2,35), (4,4,43)]])
        for before, after in zip(original, bars):
            self.assertEqual(before, {k:v for k,v in after.items() if k != 'notes'})
        json.dumps(bars, allow_nan=False)

    def test_off_grid_and_overlapping_pitches(self):
        bars = [dict(start=1, end=2.5, beats=3)]
        events = _events(('synth_bass', 40, 1.01, 1.45), ('bass', 36, 1.04, 1.25),
                         ('acoustic bass', 28, 1.51, 2.49))
        frames = notes._events_to_frames(events, 3.)
        for division in (4,8,16):
            notes._quantize(np.full(44100*3, .5, 'f'), bars, division, frames, 'filobass')
            end = 0
            self.assertGreaterEqual(len(bars[0]['notes']), 2)
            for n in bars[0]['notes']:
                self.assertGreaterEqual(n['at'], end)
                self.assertEqual(n['at'] % (16//division), 0)
                end = n['at'] + n['len']
                self.assertLessEqual(end, 12)

    def test_silence_rejects_spurious_frames(self):
        events = _events(('bass', 42, .0, 1.9))
        frames = notes._events_to_frames(events, 2.)
        for name in ('filobass', 'basicpitch', 'muscriptor'):
            bars = [dict(start=0, end=2., beats=4)]
            notes._quantize(np.zeros(88200, 'f'), bars, 8, frames, name)
            self.assertEqual(bars[0]['notes'], [])

    def test_unavailable_never_substitutes_a_different_model(self):
        bars = [dict(start=0, end=2., beats=4, notes=['untouched'])]
        with patch.object(notes, 'catalog', return_value={'filobass':dict(available=False, reason='Missing')}):
            for name in ('bogus','filobass'):
                with self.assertRaises(ValueError):
                    notes.transcribe(np.zeros(88200, 'f'), bars, 8, name, lambda *_:None)
        self.assertEqual(bars[0]['notes'], ['untouched'])

    def test_muscriptor_receives_exact_solo_samples(self):
        pcm = np.resize(np.array([-32768, -2001, 0, 1, 32767], '<i2'), 88200)
        bass = pcm.astype('f') / 32768
        bars = [dict(start=0, end=2., beats=4)]
        def capture(command, **kwargs):
            with wave.open(command[2]) as clip:
                self.assertEqual((clip.getframerate(),clip.getnchannels()),(44100,1))
                self.assertEqual(clip.readframes(11025), bytes(11025*2))
                self.assertEqual(clip.readframes(len(pcm)), pcm.tobytes())
                self.assertEqual(clip.readframes(22050), bytes(22050*2))
            output = Path(command[command.index('--output') + 1])
            output.write_text(json.dumps(_events(('electric_bass', 42, .25, 2.24))))
            return subprocess.CompletedProcess(command, 0)
        with patch.object(notes, 'catalog', return_value={'muscriptor':dict(available=True, label='test')}), \
                patch.object(notes.subprocess, 'run', side_effect=capture) as runner:
            notes.transcribe(bass, bars, 8, 'muscriptor', lambda *_:None)
        runner.assert_called_once()
        self.assertEqual(bars[0]['notes'], [dict(at=0, len=16, midi=42)])

    @unittest.skipUnless(os.environ.get('BASSLINE_TEST_NOTES'), 'optional local inference smoke test')
    def test_local_note_models(self):
        t = np.arange(44100) / 44100
        def pluck(p):
            theta = t * 2 * np.pi * 440 * 2**((p-69)/12)
            tone = np.sin(theta) + .55*np.sin(2*theta) + .23*np.sin(3*theta)
            return tone * np.minimum(1, t*120) * np.exp(-2*t) * .4
        clip = np.concatenate([pluck(p) for p in (33, 38, 40, 35)]).astype('f')
        for model in os.environ['BASSLINE_TEST_NOTES'].split(','):
            with self.subTest(model=model):
                bars = [dict(start=i*2, end=i*2+2, beats=4) for i in range(2)]
                updates = []
                notes.transcribe(clip, bars, 8, model, lambda x, _:updates.append(x))
                pitches = [n['midi'] for bar in bars for n in bar['notes']]
                self.assertGreaterEqual(len(set(pitches).intersection((33, 38, 40, 35))), 3, pitches)
                self.assertEqual(updates, sorted(updates))
                self.assertEqual((updates[0], updates[-1]), (0,1))
