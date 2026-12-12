"""Conservative rehearsal marks inferred from an already quantized chart."""


def _groove(phrase):
    """Average attack pattern, sounding fraction and octave motion."""
    rhythm = [0.] * 8
    length = octaves = 0.
    for bar in phrase:
        notes = bar['notes']
        ticks = 4 * bar['beats']
        for note in notes:
            rhythm[min(7, int(note['at'] * 8 / ticks))] += 1
            length += note['len'] / ticks
        octaves += sum(abs(a['midi'] - b['midi']) == 12
                       for a, b in zip(notes, notes[1:])) / max(1, len(notes) - 1)
    n = len(phrase)
    return [v / n for v in rhythm], length / n, octaves / n


def _contrast(left, right):
    a, sustain_a, octaves_a = _groove(left)
    b, sustain_b, octaves_b = _groove(right)
    density = abs(sum(a) - sum(b)) / 8
    rhythm = sum(abs(x - y) for x, y in zip(a, b)) / 8
    return (.85 * density + .35 * rhythm + .4 * abs(sustain_a - sustain_b)
            + .45 * abs(octaves_a - octaves_b))


def _similarity(left, right):
    if len(left) != len(right):
        return 0.
    return sum(bool(a) and a == b for a, b in zip(left, right)) / len(left)


def _change(chords, i, size):
    """A new progression is more credible if at least one side repeats."""
    left, right = chords[i-size:i], chords[i:i+size]
    if min(sum(map(bool, left)), sum(map(bool, right))) < .75 * size:
        return 0.
    before = chords[max(0, i-2*size):i-size]
    after = chords[i+size:i+2*size]
    repeated = max(_similarity(left, before), _similarity(right, after))
    changed = sum(bool(a and b) and a != b for a, b in zip(left, right)) / size
    return changed * repeated


def label_sections(bars):
    """Add unique rehearsal letters at clear phrase boundaries in place."""
    if len(bars) < 12:
        return
    chords = [b['chords'][0]['name'] if b['chords'] else '' for b in bars]
    first = next((i for i, b in enumerate(bars)
                  if chords[i] or sum(n['len'] for n in b['notes']) >= 4), None)
    if first is None or len(bars) - first < 8:
        return
    if first < 2:
        first = 0
    candidates = []
    anchor = first
    for i in range(first + 4, len(bars) - 3):
        restart = (bars[i-1]['beats'] != bars[i]['beats']
                   and bars[i]['beats'] == bars[i+1]['beats'])
        if restart:
            anchor = i
        groove = _contrast(bars[i-4:i], bars[i:i+4])
        harmony = _change(chords, i, 4)
        if i >= first + 8 and i + 8 <= len(bars):
            harmony = max(harmony, _change(chords, i, 8))
        # Prefer changes on phrase boundaries. A clear meter change can
        # reset the grouping after a short stop or an extra bar.
        aligned = (i - anchor) % 4 == 0
        score = groove + .88 * harmony
        if score >= (.65 if aligned else .93):
            candidates.append((score + .2 * aligned + .3 * restart, i))

    starts = [first]
    for _, i in sorted(candidates, reverse=True):
        if all(abs(i - j) >= 6 for j in starts):
            starts.append(i)
        if len(starts) == 12:
            break
    if first and not bars[0].get('section'):
        bars[0]['section'] = 'Intro'
    if first or len(starts) > 1:
        for index, i in enumerate(sorted(starts)):
            if not bars[i].get('section'):
                bars[i]['section'] = chr(ord('A') + index)
