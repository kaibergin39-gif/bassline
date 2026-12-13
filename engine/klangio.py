"""Klangio's bass-guitar API, called only after native permission.

Contract: https://api-docs.klang.io/docs/jobs/transcription-requests
Select only unquantized MIDI. The chart editor owns the timing grid.
"""
from bisect import bisect_right
from contextlib import closing
import hmac
from http.client import HTTPSConnection, HTTPException
import io
import json
import os
from pathlib import Path
import re
import struct
import sys
import tempfile
import time
import uuid
import wave

import numpy as np


_RATE = 44100
_API = 'api.klang.io'
_ROUTE = '/transcription?model=bass'
_RECOVERY = 'Check Klangio API usage before trying again.'
_MIDI_ERROR = 'Klangio returned an unreadable MIDI file. ' + _RECOVERY


class KlangioError(ValueError):
    """Only locally defined messages are safe for the editor."""


def _request(key, path, *, body=None, boundary=None):
    """Send credentials only to the API host. Never retry a billable POST."""
    midi = path.endswith('/midi')
    limit = 2 * 1024**2 if midi else 64 * 1024
    headers = {'kl-api-key': key, 'Accept': '*/*' if midi else 'application/json'}
    upload = body is not None
    if upload:
        headers['Content-Type'] = 'multipart/form-data; boundary=' + boundary
        headers['Content-Length'] = str(sum(len(block) for block in body))
    for attempt in range(1 if upload else 3):
        if attempt:
            time.sleep(2 ** attempt)
        try:
            with closing(HTTPSConnection(_API, timeout=180 if upload else 30)) as conn:
                # http.client never follows redirects. Only use the UUID in
                # Klangio's reply, never its status_endpoint_url.
                conn.request('POST' if upload else 'GET', path, body, headers)
                with conn.getresponse() as response:
                    status = response.status
                    if status in (401, 403):
                        raise KlangioError('Klangio denied access. Check your API key and plan.')
                    if status == 402:
                        raise KlangioError('Check your remaining quota in the Klangio API dashboard.')
                    if status in (413, 422):
                        raise KlangioError('Klangio declined the request. Try a shorter passage or check your plan.')
                    if status in (404, 429, 500, 502, 503, 504):
                        continue
                    if status != 200:
                        raise KlangioError('Klangio refused the request. ' + _RECOVERY)
                    result = response.read(limit + 1)
                    if len(result) > limit:
                        raise KlangioError('Klangio returned too much data. ' + _RECOVERY)
                    if midi:
                        return result
                    obj = json.loads(result)
                    if not isinstance(obj, dict):
                        raise KlangioError('Klangio returned an invalid response. ' + _RECOVERY)
                    return obj
        except (OSError, HTTPException, json.JSONDecodeError, UnicodeError):
            continue
    if upload:
        raise KlangioError('Couldn’t confirm the Klangio upload. A charge may still apply. ' + _RECOVERY)
    raise KlangioError('Couldn’t retrieve the Klangio job. ' + _RECOVERY)


def _submit(key, pcm):
    # Stream three chunks with explicit length so the original filename,
    # metadata, project and recording path cannot enter the request.
    boundary = uuid.uuid4().hex
    header = (f'--{boundary}\r\nContent-Disposition: form-data; name="outputs"\r\n\r\nmidi\r\n'
              f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="bass.wav"'
              '\r\nContent-Type: audio/wav\r\n\r\n').encode()
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as wav:
        wav.setparams((1, 2, _RATE, len(pcm) // 2, 'NONE', 'not compressed'))
        wav.writeframes(pcm)
    parts = (header, buf.getbuffer(), f'\r\n--{boundary}--\r\n'.encode())
    response = _request(key, _ROUTE, body=parts, boundary=boundary)
    if response.get('gen_midi') is not True:
        raise KlangioError('This Klangio job has no MIDI output. Check your API plan.')
    return str(uuid.UUID(response['job_id']))


def _remember(path, job):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as handle:
        temporary = Path(handle.name)
        try:
            json.dump({'job': job, 'saved': time.time()}, handle, allow_nan=False)
            handle.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def _previous(path):
    # Official job availability is 14 days. Use a shorter local window.
    if path is None or not path.exists():
        return None
    try:
        with path.open('rb') as handle:
            record = json.loads(handle.read(1024))
        if 0 <= time.time() - record['saved'] < 13 * 86400:
            return str(uuid.UUID(record['job']))
        path.unlink(missing_ok=True)
    except (ValueError, KeyError, TypeError, AttributeError, OSError):
        raise KlangioError('The saved Klangio job reference is unreadable. ' + _RECOVERY) from None
    return None


def _result(key, job, path, progress):
    route = '/job/' + job
    until = time.monotonic() + 900
    while time.monotonic() < until:
        reply = _request(key, route + '/status')
        status = reply.get('status')
        if status == 'COMPLETED':
            progress(.92, 'Downloading the Klangio bass notes')
            return _request(key, route + '/midi')
        if status in ('FAILED', 'TIMED_OUT', 'CANCELLED'):
            if path is not None:
                path.unlink(missing_ok=True)
            raise KlangioError('Klangio did not complete this job. ' + _RECOVERY)
        if status not in ('IN_QUEUE', 'IN_PROGRESS'):
            raise KlangioError('Unexpected Klangio job status. ' + _RECOVERY)
        if status == 'IN_PROGRESS':
            progress(.6, 'Klangio is transcribing the bass')
        time.sleep(3)
    raise KlangioError('Klangio may still be working. Retry with the same audio to resume the job.')


def _read(stream, n):
    block = stream.read(n)
    if len(block) != n:
        raise KlangioError(_MIDI_ERROR)
    return block


def _variable(stream):
    value = 0
    for _ in range(4):
        digit = _read(stream, 1)[0]
        value = (value << 7) | (digit & 0x7f)
        if digit < 0x80:
            return value
    raise KlangioError(_MIDI_ERROR)


def _track(block, tempos, notes):
    """Read SMF notes and tempo changes, including MIDI running status."""
    data = io.BytesIO(block)
    tick, running = 0, None
    active = {}
    while data.tell() < len(block):
        tick += _variable(data)
        status = _read(data, 1)[0]
        if status < 0x80:
            if running is None:
                raise KlangioError(_MIDI_ERROR)
            data.seek(-1, io.SEEK_CUR)
            status = running
        if status in (0xff, 0xf0, 0xf7):
            running = None
            kind = _read(data, 1)[0] if status == 0xff else None
            payload = _read(data, _variable(data))
            if kind == 0x2f:
                break
            if kind == 0x51:
                if len(payload) != 3 or not any(payload) or len(tempos) > 16384:
                    raise KlangioError(_MIDI_ERROR)
                tempos[tick] = int.from_bytes(payload, 'big')
            continue
        if status >= 0xf0:
            raise KlangioError(_MIDI_ERROR)
        running = status
        kind, channel = status >> 4, status & 15
        args = _read(data, 1 if kind in (12, 13) else 2)
        if max(args) > 127:
            raise KlangioError(_MIDI_ERROR)
        if kind not in (8, 9) or channel == 9 or not 16 <= args[0] <= 64:
            continue
        note = (channel, args[0])
        start = active.pop(note, None)
        if start is not None and tick > start:
            if len(notes) >= 30000:
                raise KlangioError(_MIDI_ERROR)
            notes.append((start, tick, args[0]))
        if kind == 9 and args[1]:
            active[note] = tick


def _events(raw, duration):
    """Resolve the global tempo map before converting type 0 or 1 to seconds."""
    data = io.BytesIO(raw)
    if _read(data, 8) != b'MThd\x00\x00\x00\x06':
        raise KlangioError(_MIDI_ERROR)
    kind, count, ppq = struct.unpack('>HHH', _read(data, 6))
    if kind not in (0, 1) or not 1 <= count <= 64 or not 0 < ppq < 32768:
        raise KlangioError(_MIDI_ERROR)
    tempos, notes = {0: 500000}, []
    for _ in range(count):
        if _read(data, 4) != b'MTrk':
            raise KlangioError(_MIDI_ERROR)
        length = int.from_bytes(_read(data, 4), 'big')
        if length > len(raw):
            raise KlangioError(_MIDI_ERROR)
        _track(_read(data, length), tempos, notes)
    changes = sorted(tempos)
    offsets = [0.]
    for a, b in zip(changes, changes[1:]):
        offsets.append(offsets[-1] + (b - a) * tempos[a] / (ppq * 1e6))

    def seconds(tick):
        i = bisect_right(changes, tick) - 1
        return offsets[i] + (tick - changes[i]) * tempos[changes[i]] / (ppq * 1e6)

    events = []
    for start, end, pitch in sorted(notes):
        left, right = seconds(start), min(duration, seconds(end))
        if left < right:
            ix = len(events)
            events.append(dict(type='start', index=ix, instrument='electric_bass',
                               pitch=pitch, start_time=left))
            events.append(dict(type='end', start_event_index=ix, end_time=right))
    if not events:
        raise KlangioError('Klangio returned no playable bass notes. Your chart is unchanged.')
    return events


def _transcribe(bass, key, progress, cache):
    pcm = np.clip(np.rint(bass * 32768), -32768, 32767).astype('<i2').tobytes()
    path = None
    if cache:
        fingerprint = hmac.digest(key.encode(), pcm, 'sha256').hex()
        path = Path(cache) / (fingerprint + '.json')
    job = _previous(path)
    if job is None:
        progress(.05, 'Sending the approved audio to Klangio')
        job = _submit(key, pcm)
        if path is not None:
            try:
                _remember(path, job)
            except OSError:
                progress(.15, 'Couldn’t save the Klangio job reference. Check usage before retrying.')
    else:
        progress(.05, 'Resuming the matching Klangio job')
    del pcm
    progress(.25, 'Waiting for Klangio')
    result = _result(key, job, path, progress)
    return _events(result, len(bass) / _RATE)


def write_notes(bass, bars, division, progress):
    """Single native approval releases a key for a new job or a matching GET."""
    if __package__:
        from . import notes
    else:
        import notes
    if os.environ.get('BASSLINE_KLANGIO') != 'ready' or division not in (4, 8, 16):
        raise KlangioError('Set up Klangio in the Mac app and choose a note grid.')
    if bass.ndim != 1 or not 5 * _RATE < len(bass) <= 900 * _RATE:
        raise KlangioError('For Klangio, choose more than 5 seconds and at most 15 minutes of audio.')
    if not np.isfinite(bass).all() or np.max(np.abs(bass)) < .00003:
        raise KlangioError('Choose a passage with audible bass before using Klangio.')
    duration = len(bass) / _RATE
    print(json.dumps({'klangioUpload': {'seconds': duration}}), flush=True)
    reply = sys.stdin.readline(2050)
    if not re.fullmatch(r'[!-~]{1,2048}\n', reply):
        raise KlangioError('Klangio request cancelled. No audio sent.')
    try:
        events = _transcribe(bass, reply[:-1], progress, os.environ.get('BASSLINE_KLANGIO_CACHE'))
    except KlangioError:
        raise
    except Exception:
        # Never pass through provider errors, transport details or the key.
        raise KlangioError('Couldn’t complete the Klangio request. ' + _RECOVERY) from None
    finally:
        del reply
    progress(1., 'Fitting the Klangio notes to the chart')
    frames = notes._events_to_frames(events, duration, low=16, high=64)
    notes._quantize(bass, bars, division, frames, 'klangio')
    if not any(b['notes'] for b in bars):
        raise KlangioError('No Klangio notes fit this grid. Your chart is unchanged.')
