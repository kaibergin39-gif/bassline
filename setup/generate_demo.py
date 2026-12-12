#!/usr/bin/env python3
"""Build a short original practice track, matched notation and browser example.

The score and audio share one timeline. No media or project files are inputs.
Run from the checkout with python3 setup/generate_demo.py.
"""
from array import array
from functools import lru_cache
import io
import json
from math import exp, pi, sin
from pathlib import Path
import random
import sys
import tempfile
import wave

ROOT = Path(__file__).resolve().parents[1]
TITLE = 'Practice Groove'
RATE = 44100
BPM = 120
TICK = 60 / BPM / 4
ROOTS = {'E': 28, 'F#m': 30, 'G#m': 32, 'A': 33, 'B': 35, 'C#m': 37}
SECTIONS = (
    ('Intro',     'C#m A E B'),
    ('Verse',     'E A F#m B'),
    ('',          'G#m B A E'),
    ('Chorus',    'A B C#m E'),
    ('',          'A B E B'),
    ('Half time', 'C#m G#m A B'),
    ('Build',     'F#m A B B'),
    ('Break',     'B C#m A B'),
    ('Chorus',    'A B C#m E'),
    ('Outro',     'A B C#m E'),
)


def bass_line(i, chord):
    root = ROOTS[chord]
    octave, fifth = root + 12, root + 7
    third = root + (3 if chord.endswith('m') else 4)
    if i == 0:
        return [(2*j, 2, p) for j, p in enumerate([37, 44, 47, 44, 49, 47, 40, 44])]
    if i == 28:
        return []
    if i == 39:
        return [(0, 16, root)]
    if i == 9:
        return [(0, 4, root), (4, 2, root), (14, 2, 32)]
    if 20 <= i < 24:
        return [(0, 6, root), (8, 6, third), (14, 2, fifth)]
    if 12 <= i < 20 or 32 <= i < 36:
        return [(0, 4, root), (4, 2, fifth), (6, 2, octave), (8, 4, third),
                (12, 2, fifth), (14, 2, root)]
    if i % 4 == 3:
        return [(0, 4, root), (6, 2, root), (8, 2, third), (10, 2, fifth),
                (12, 2, octave), (14, 2, fifth)]
    return [(0, 4, root), (4, 2, third), (8, 4, fifth), (12, 2, octave)]


def score():
    bars = []
    tick = 0
    for section, progression in SECTIONS:
        for j, chord in enumerate(progression.split()):
            i = len(bars)
            beats = 2 if i == 28 else 4
            notes = [dict(at=at, len=length, midi=midi)
                     for at, length, midi in bass_line(i, chord)]
            bars.append(dict(start=tick*TICK, end=(tick+beats*4)*TICK, beats=beats,
                             chords=[dict(at=0, name=chord)], notes=notes,
                             section=section if j == 0 else '',
                             cue={19:'Half time', 28:'Drums only', 39:'Let ring'}.get(i, '')))
            tick += beats * 4
    return dict(title=TITLE, artist='Bassline', key='E', bpm=BPM, beats=4, division=8,
                offset=0, audioPath=TITLE+'.wav', bars=bars)


@lru_cache(maxsize=128)
def tone(midi, ticks, bass=True):
    """Plucked bass or short, softly voiced chords."""
    count = round(RATE*ticks*TICK)
    freq = 440 * 2**((midi-69)/12)
    out = array('f')
    for n in range(count):
        t = n/RATE
        phase = 2*pi*freq*t
        env = min(1, t/.006, (count-1-n)/(.027*RATE))
        if bass:
            signal = .36*sin(phase) + exp(-4*t)*(.12*sin(2*phase)+.055*sin(3*phase))
            out.append(signal*env*exp(-1.6*t))
        else:
            out.append(.055*(sin(phase)+.24*sin(2*phase))*env*exp(-5*t))
    return out


def render(chart):
    count = round(RATE*chart['bars'][-1]['end'])
    mix = array('f', [0]) * count
    noise = random.Random(42)
    kick = [.23*exp(-16*t)*sin(2*pi*(48*t - .95*exp(-42*t)))
            for t in (n/RATE for n in range(RATE//4))]
    snare = [.17*exp(-26*n/RATE)*noise.uniform(-1, 1) for n in range(RATE//5)]
    hat = [.062*exp(-62*n/RATE)*noise.uniform(-1, 1) for n in range(RATE//10)]

    def add(at, sound):
        start = round((bar['start']+at*TICK)*RATE)
        for n, value in enumerate(sound, start):
            mix[n] += value

    for i, bar in enumerate(chart['bars']):
        chord = bar['chords'][0]['name']
        root = ROOTS[chord] + 24
        for note in bar['notes']:
            add(note['at'], tone(note['midi'], note['len']))
        if i != 28:
            for at in ([0] if i == 39 else [2, 10]):
                for midi in (root, root+(3 if chord.endswith('m') else 4), root+7):
                    add(at, tone(midi, 12 if i == 39 else 4, False))
        if i == 39:
            continue
        for at in range(0, bar['beats']*4, 2):
            add(at, hat)
            if at in (0, 8) and i != 28:
                add(at, kick)
            if at in ((0, 2, 4, 6) if i == 28 else (8,) if 20 <= i < 24 else (4, 12)):
                add(at, snare)

    pcm = array('h', (int(30000*x) for x in mix))
    chart['peaks'] = [round(max(map(abs, pcm[i:i+2205]))/25000, 2)
                      for i in range(0, count, 2205)]
    if sys.byteorder != 'little':
        pcm.byteswap()
    buffer = io.BytesIO()
    with wave.open(buffer, 'wb') as audio:
        audio.setparams((1, 2, RATE, count, 'NONE', 'not compressed'))
        audio.writeframes(pcm.tobytes())
    return buffer.getvalue()


def demo():
    chart = score()
    wav = render(chart)
    data = json.dumps(chart, separators=(',', ':'))
    del chart['audioPath']
    script = ('// Generated with setup/generate_demo.py\nfunction browserExample(){return '
              + json.dumps(chart, separators=(',', ':')) + '}\n')
    return data, script, wav


def write_generated(path, data):
    # Replace the output directory entry rather than writing through a symlink.
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        out.write(data)
    Path(out.name).replace(path)


if __name__ == '__main__':
    data, script, wav = demo()
    folder = ROOT/'examples'
    folder.mkdir(exist_ok=True)
    write_generated(folder/(TITLE+'.wav'), wav)
    write_generated(folder/(TITLE+'.basschart'), (data+'\n').encode())
    write_generated(ROOT/'web'/'example.js', script.encode())
    print('Generated Practice Groove, a 40-bar demo, in examples/ and web/example.js.')
