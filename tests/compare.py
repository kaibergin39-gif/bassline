"""Compare a fresh transcription with the generated practice score, using only chart data.

Run python3 tests/compare.py path/to/generated.basschart [--verbose].
The generator plays the same pitches and beats as the reference chart.
Counts measure agreement on this synthetic example only.
"""
import argparse
from bisect import bisect_left, bisect_right
import json
from pathlib import Path


REFERENCE = Path(__file__).resolve().parents[1] / 'examples' / 'Practice Groove.basschart'
TOLERANCE = .090


def events(path):
    chart = json.loads(path.read_text(encoding='utf-8'))
    result = []
    for number, bar in enumerate(chart['bars'], 1):
        tick = (bar['end'] - bar['start']) / (bar['beats'] * 4)
        for note in bar['notes']:
            time = bar['start'] + note['at'] * tick
            result.append((time, note['midi'], number, note['at']))
    return sorted(result)


def compare(reference, detected, verbose=False):
    """Match each reference onset to the nearest unused onset, independent of pitch."""
    times = [n[0] for n in detected]
    used = set()
    exact = classes = 0
    for time, pitch, bar, tick in reference:
        lo = bisect_left(times, time - TOLERANCE)
        hi = bisect_right(times, time + TOLERANCE)
        match = min((i for i in range(lo, hi) if i not in used),
                    key=lambda i: abs(times[i] - time), default=None)
        if match is None:
            if verbose:
                print(f'Missing at bar {bar}, tick {tick}, MIDI {pitch}')
            continue
        used.add(match)
        other = detected[match][1]
        exact += pitch == other
        classes += pitch % 12 == other % 12
        if verbose and pitch != other:
            print(f'Pitch at bar {bar}, tick {tick}, MIDI {pitch} vs {other}')
    if verbose:
        for i, (_, pitch, bar, tick) in enumerate(detected):
            if i not in used:
                print(f'Extra at generated bar {bar}, tick {tick}, MIDI {pitch}')
    total = len(reference)
    print(f'{total} reference notes, {len(detected)} detected')
    print(f'{len(used)}/{total} onsets within {TOLERANCE*1000:.0f} ms')
    print(f'{classes}/{total} aligned with matching pitch class')
    print(f'{exact}/{total} aligned with exact MIDI pitch')
    print(f'{total-len(used)} missing, {len(detected)-len(used)} extra')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Measure agreement with the example bass chart.')
    parser.add_argument('generated', type=Path, help='Generated .basschart file')
    parser.add_argument('-v', '--verbose', action='store_true', help='List differences by bar and tick')
    args = parser.parse_args()
    try:
        compare(events(REFERENCE), events(args.generated), args.verbose)
    except (OSError, ValueError, KeyError, TypeError, ZeroDivisionError) as error:
        parser.error(f'Cannot compare charts ({error})')
