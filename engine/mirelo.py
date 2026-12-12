"""Mirelo Audio-to-MIDI 2.0. Only the approved mono bass signal enters here."""
from contextlib import closing
from http.client import HTTPSConnection, HTTPException
import hmac
import io
import json
import os
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import urlencode, urlsplit
import uuid
import wave

import numpy as np


_API = 'api.mirelo.ai'
_ROUTE = '/v2/audio-to-midi/v2'
_RATE = 44100
_SYNC_LIMIT = 720
_SIZE_ERROR = 'The bass WAV exceeds the Mirelo upload limit. Compare a shorter passage.'
_RESPONSE_ERROR = 'Mirelo returned an unexpected response.'
_LOST = 'Connection lost. Mirelo may still charge for this job. Check usage before trying again.'


class MireloError(ValueError):
    """Only local, display-safe messages may cross the worker boundary."""


def _api(key, path, data=None, operation=None):
    # The API key goes only to this fixed HTTPS origin. http.client never follows
    # redirects. In particular, never attach the key to a returned job_url.
    headers = {'Authorization': 'Bearer ' + key, 'Accept': 'application/json'}
    body = None
    if data is not None:
        body = json.dumps(data).encode()
        headers['Content-Type'] = 'application/json'
    if operation:
        headers['Idempotency-Key'] = operation
    # Keep both the bytes and idempotency key identical on ambiguous creates.
    for attempt in range(3):
        delay = 2 ** attempt
        try:
            with closing(HTTPSConnection(_API, timeout=600 if path.endswith('/sync') else 60)) as conn:
                conn.request('POST' if body else 'GET', path, body, headers)
                with conn.getresponse() as response:
                    status = response.status
                    if 200 <= status < 300:
                        result = json.loads(response.read(16 * 1024**2))
                        if not isinstance(result, dict):
                            raise MireloError(_RESPONSE_ERROR)
                        return result
                    retry = response.getheader('Retry-After')
                    if status in (401, 403):
                        raise MireloError('Mirelo rejected the API key. Check your key in Bassline.')
                    if status == 402:
                        raise MireloError('Mirelo cannot cover this transcription. Check your credits.')
                    if status in (413, 422):
                        raise MireloError(_SIZE_ERROR)
                    if status == 409 and path.endswith('/sync'):
                        raise MireloError('Mirelo already received this request. Check usage before trying again.')
                    pending = status == 404 and body is None and '/jobs/' in path
                    if not pending and status not in (429, 500, 502, 503, 504) and not (status == 409 and retry):
                        raise MireloError('Mirelo refused the request (HTTP %d).' % status)
                    if retry:
                        if not re.fullmatch(r'[0-9]{1,2}', retry) or int(retry) > 60:
                            raise MireloError('Mirelo is busy. Please try again later.')
                        delay = max(1, int(retry))
        except (OSError, HTTPException, json.JSONDecodeError):
            pass
        if attempt < 2:
            time.sleep(delay)
    if '/jobs' in path or path.endswith('/sync'):
        raise MireloError(_LOST)
    raise MireloError('Cannot reach Mirelo. Check your connection and try again.')


def _upload(ticket, audio):
    """Echo the ticket's signed form fields before the final WAV file part."""
    url = urlsplit(ticket['upload_url'])
    if (url.scheme != 'https' or url.username is not None or url.port not in (443, None)
            or not re.fullmatch(r'(?:[\w.-]+\.)?s3(?:[.-][\w.-]+)?\.amazonaws\.com'
                                r'|(?:[\w.-]+\.)?mirelo\.ai', url.hostname or '')):
        raise MireloError('Mirelo returned an unrecognized upload address.')
    if not ticket['fields'] or type(ticket['max_bytes']) is not int:
        raise MireloError(_RESPONSE_ERROR)
    if len(audio) * 2 + 44 > ticket['max_bytes']:
        raise MireloError(_SIZE_ERROR)
    boundary = uuid.uuid4().hex
    fields = []
    for name, value in ticket['fields'].items():
        if (not re.fullmatch(r'[\w.-]+', name) or name == 'file'
                or not isinstance(value, str)):
            raise MireloError(_RESPONSE_ERROR)
        fields.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n')
    fields.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="bass.wav"'
                  '\r\nContent-Type: audio/wav\r\n\r\n')
    # Reconstruct the cache's PCM exactly, without embedding a filename or tags.
    stream = io.BytesIO()
    with wave.open(stream, 'wb') as wav:
        wav.setparams((1, 2, _RATE, len(audio), 'NONE', 'not compressed'))
        chunk = _RATE * 10
        for i in range(0, len(audio), chunk):
            pcm = np.clip(np.rint(audio[i:i+chunk] * 32768), -32768, 32767)
            wav.writeframesraw(pcm.astype('<i2').tobytes())
    body = (''.join(fields).encode(), stream.getbuffer(), f'\r\n--{boundary}--\r\n'.encode())
    headers = {'Content-Type': 'multipart/form-data; boundary=' + boundary,
               'Content-Length': str(sum(map(len, body)))}
    path = (url.path or '/') + ('?' + url.query if url.query else '')
    with closing(HTTPSConnection(url.hostname, timeout=120)) as conn:
        conn.request('POST', path, body, headers)
        with conn.getresponse() as response:
            if not 200 <= response.status < 300:
                raise MireloError('Mirelo could not store the WAV. No job started.')


def _quote(key, asset, duration_ms):
    query = urlencode(dict(duration_ms=duration_ms, asset_id=asset))
    data = _api(key, _ROUTE + '/preflight?' + query)
    credits, capacity = data['credits'], data['credits_available']
    if (type(credits) is not int or credits < 0 or type(data['rerun']) is not bool
            or data['billing_mode'] not in ('metered', 'unmetered')
            or (capacity is not None and type(capacity) is not int)):
        raise MireloError(_RESPONSE_ERROR)
    if data['provisioning_state'] not in (None, 'ready') or data['recovery_action']:
        raise MireloError('Check your Mirelo billing status. No transcription started.')
    if data['billing_mode'] == 'metered' and (
            type(data['credits_required']) is not int or data['credits_required'] != credits):
        raise MireloError(_RESPONSE_ERROR)
    if data['billing_mode'] == 'metered' and (
            capacity is None or capacity < credits or data['credit_shortfall']):
        raise MireloError('This passage needs %d Mirelo credits. Try fewer bars.' % credits)
    return {k: data[k] for k in ('credits', 'credits_available', 'rerun', 'billing_mode')}


def _poll_path(job, url):
    """Keep the original job route but never forward credentials off origin."""
    location = urlsplit(url)
    if (location.scheme in ('', 'https') and location.netloc in ('', _API)
            and not location.query and not location.fragment
            and re.fullmatch(r'/v2/audio-to-midi/v[\d.]+/jobs/' + re.escape(job), location.path)):
        return location.path
    return _ROUTE + '/jobs/' + job


def _save(path, record):
    if path is None:
        return
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as t:
        json.dump(record,t,allow_nan=False)
    os.replace(t.name,path)


def _read(path):
    if path is None:
        return
    try:
        if 0 <= time.time()-path.stat().st_mtime < 23*3600:
            return json.loads(path.read_text())
        path.unlink()
    except FileNotFoundError:
        return
    except (OSError,ValueError):
        raise MireloError('Cannot read the previous Mirelo run. Check usage before trying again.') from None


def _job(key, asset, progress, seconds, path):
    data = dict(audio=dict(type='asset', asset_id=asset), instruments=['electric_bass'],
                timing='performance', starts_at='audio')
    if seconds <= _SYNC_LIMIT:
        # A normal song returns its final notes in one response. Retrying uses
        # the same operation ID, never a fallback paid submission.
        return _api(key, _ROUTE + '/sync', data, operation=str(uuid.uuid4()))
    created = _api(key, _ROUTE + '/jobs', data, operation=str(uuid.uuid4()))
    job = str(uuid.UUID(created['job_id']))
    url = _poll_path(job,created.get('job_url',''))
    _save(path,dict(job=job,url=url))
    return _poll(key, job, url, progress, path)


def _poll(key, job, url, progress, receipt):
    job = str(uuid.UUID(job))
    route = _poll_path(job,url)
    deadline = time.monotonic() + 1800
    fraction = .25
    while time.monotonic() < deadline:
        time.sleep(2)
        try:
            item = _api(key, route)
        except MireloError:
            if receipt is None:
                raise
            raise MireloError('Mirelo result unavailable. Try the same audio again within 23 hours to '
                              'resume the saved job without a new charge. Job ID ' + job) from None
        if item['job_id'] != job:
            raise MireloError(_RESPONSE_ERROR)
        if item['status'] == 'succeeded':
            return item['result']  # Ignore provisional notes, URLs and request echoes.
        if item['status'] == 'errored':
            if receipt is not None:
                receipt.unlink(missing_ok=True)
            raise MireloError('Mirelo could not transcribe this bass track.')
        if item['status'] != 'processing':
            raise MireloError(_RESPONSE_ERROR)
        fraction = max(fraction, min(.96, .25 + item['progress_percent'] * .007))
        progress(fraction, 'Transcribing electric bass with Mirelo')
    raise MireloError(_LOST)


def _events(rows, seconds):
    events = []
    for index, row in enumerate(rows):
        name = row['instrument']
        if name not in ('electric_bass', 'acoustic_bass', 'contrabass') and not re.fullmatch(
                r'program_3[2-9]', name):
            continue
        pitch, start, end = row['pitch'], row['start'], row['end']
        if not (0 <= pitch <= 127 and 0 <= start < min(end, seconds)):
            continue
        events.extend((dict(type='start', index=index, instrument='electric_bass',
                            pitch=round(pitch), start_time=start),
                       dict(type='end', start_event_index=index, end_time=min(end, seconds))))
    if not events:
        raise MireloError('Mirelo found no usable electric bass notes. The chart is unchanged.')
    return events


def _finish(result,seconds,key,progress,path):
    events = _events(result['notes'],seconds)
    release = result.get('model')
    if not isinstance(release,str) or key in release or not re.fullmatch(r'[\w .+-]{1,80}',release):
        release = None
    # Keep only time, pitch and release for refitting another grid. Never store
    # credentials, audio, signed links or the raw service response.
    if path is not None:
        try:
            _save(path,dict(events=events,release=release))
        except OSError:
            pass  # Preserve the paid result even if the cache cannot be written.
    progress(1.,'Fitting the Mirelo notes to the chart')
    return events,release


def transcribe(audio, key, progress, confirm, *, cache=None):
    """After upload consent, ask for a second approval before the billable call."""
    if not isinstance(key, str) or not re.fullmatch(r'[!-~]{1,2048}', key):
        raise MireloError('Set up your Mirelo API key in Bassline.')
    if audio.ndim != 1 or not len(audio) or not np.isfinite(audio).all() or not audio.any():
        raise MireloError('Choose an audible mono bass track for Mirelo.')
    if len(audio) > 1800 * _RATE or len(audio) * 2 + 44 > 100 * 1024**2:
        raise MireloError(_SIZE_ERROR)
    seconds = len(audio) / _RATE
    path = None
    if cache is not None:
        fingerprint = hmac.digest(key.encode(),memoryview(np.ascontiguousarray(audio)), 'sha256').hex()
        path = Path(cache)/(fingerprint+'.json')
        previous = _read(path)
        if previous is not None:
            if 'events' in previous:
                progress(1.,'Using saved Mirelo notes · No new charge')
                return previous['events'],previous.get('release')
            progress(.25,'Resuming the saved Mirelo transcription')
            result = _poll(key,previous['job'],previous['url'],progress,path)
            return _finish(result,seconds,key,progress,path)
    try:
        progress(.02, 'Uploading the bass track to Mirelo')
        ticket = _api(key, '/v3/assets', {'content_type': 'audio/wav'})
        asset = str(uuid.UUID(ticket['id']))
        _upload(ticket, audio)
        progress(.15, 'Checking the Mirelo credit cost')
        quote = _quote(key, asset, max(1, round(1000 * seconds)))
    except MireloError:
        raise
    except Exception:
        # Never forward a signed ticket, HTTP error body or transport traceback.
        raise MireloError('Mirelo upload or credit check failed. No job started.') from None
    if confirm(quote) is not True:
        raise MireloError('Mirelo transcription declined. No credits spent.')
    try:
        progress(.25, 'Starting Mirelo Audio-to-MIDI')
        result = _job(key, asset, progress, seconds, path)
        return _finish(result,seconds,key,progress,path)
    except MireloError:
        raise
    except Exception:
        raise MireloError(_RESPONSE_ERROR + ' Check usage before trying again.') from None
