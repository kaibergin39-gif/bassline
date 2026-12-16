"""Loopback-only bridge between the browser editor and the local audio worker."""
import argparse
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
ENGINE = ROOT / 'engine' / 'transcribe.py'
EXAMPLE = ROOT / 'examples' / 'Practice Groove.wav'
MAX_UPLOAD = 512 * 1024**2
MAX_JOBS = 4
ASSETS = {name: 'application/javascript' for name in
          ('app.js', 'dashboard.js', 'print.js', 'selection.js', 'layout.js', 'studio.js', 'practice.js', 'loop.js', 'rhythm.js', 'score.js', 'staff.js',
           'browser.js', 'playback.js', 'notation-audio.js', 'notation.js', 'example.js', 'draft.js')}
ASSETS.update({'style.css': 'text/css', 'dashboard.css': 'text/css', 'mark.png': 'image/png',
               'music-glyphs-OFL.txt': 'text/plain'})
EXTENSIONS = {'.mp3', '.mp4', '.m4a', '.wav', '.aiff', '.aif', '.aac', '.caf', '.flac'}
HOST, PORT = '127.0.0.1', 39732
JOB_PATH = re.compile(r'/api/jobs/([a-f0-9]{32})(/stem)?')


def page(token):
    html = (WEB / 'index.html').read_text(encoding='utf-8')
    html = html.replace("connect-src 'none'", "connect-src 'self'; media-src 'self' blob: data:")
    meta = f'<meta name="bassline-session" content="{token}">'
    return html.replace('<head>', '<head>' + meta, 1).encode()


def worker_env():
    # The browser never has access to a user's cloud credentials.
    return {'PATH':os.defpath, **{k:os.environ[k] for k in ('HOME','TMPDIR','LANG','LC_ALL') if k in os.environ}}


def options(raw):
    if len(raw)>16000:
        raise ValueError
    obj = json.loads(raw)
    if not isinstance(obj, dict):
        raise ValueError
    for key, value in obj.items():
        if key in ('stemOnly', 'direct', 'detectBreaks'):
            valid = isinstance(value, bool)
        elif key == 'beats':
            valid = type(value) is int and 1 <= value <= 8
        elif key == 'division':
            valid = type(value) is int and value in (8, 16)
        elif key == 'key':
            valid = isinstance(value,str) and bool(re.fullmatch(r'[A-G][#b]?m?',value))
        elif key == 'separator':
            valid = value in ('umx', 'umx_refined', 'demucs', 'roformer', 'ensemble', 'direct')
        elif key == 'noteModel':
            valid = value in ('bassline','basicpitch','filobass','tsumugi','crepe','muscriptor','muscriptor_large','consensus','expert')
        elif key == 'beatModel':
            valid = value in ('classic','beatthis')
        elif key == 'chordModel':
            valid = value in ('classic','chordmini')
        elif key == 'passage':
            valid = (isinstance(value,list) and 1<=len(value)<=64 and all(
                isinstance(row,list) and len(row)==3 and all(type(n) in (float,int) for n in row)
                and 0<=row[0]<row[1]<=86400 and type(row[2]) is int and 1<=row[2]<=8
                for row in value))
        elif key in ('bpm', 'offset'):
            lo, hi = (10, 500) if key == 'bpm' else (0, 86400)
            valid = value is None or (type(value) in (float, int) and lo <= value <= hi)
        else:
            valid = False
        if not valid:
            raise ValueError
    return obj


class Job:
    """One private workspace and process group, including the audio decoder."""
    def __init__(self, source, settings):
        self.folder = source.parent
        self.stem = self.folder / 'bass.wav'
        self.chart = self.folder / 'chart.json'
        self.status = {'progress': 0, 'label': 'Reading the recording'}
        self.cancelled = threading.Event()
        env=dict(worker_env(), TMPDIR=str(self.folder))
        with (self.folder / 'errors').open('wb') as errors:
            self.worker = subprocess.Popen(
                [sys.executable, '-E', '-s', '-B', '-u', str(ENGINE), str(source),
                 str(self.chart), str(self.stem), json.dumps(settings)],
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=errors,
                start_new_session=True, env=env)
        self.reader = threading.Thread(target=self.collect, args=(source, settings), daemon=True)
        self.reader.start()

    def collect(self, source, settings):
        with self.worker.stdout as stream:
            for line in stream:
                try:
                    data = json.loads(line)
                    self.status = {'progress': data['progress'], 'label': data['label']}
                except (ValueError, KeyError, TypeError):
                    continue
        result = self.worker.wait()
        if self.cancelled.is_set():
            return
        try:
            if result:
                diagnostic = (self.folder / 'errors').read_text(errors='replace')
                # Never forward a traceback, local path or decoder command.
                reasons = [line[12:] for line in diagnostic.splitlines()
                           if line.startswith('ValueError: ') and '/' not in line]
                message = reasons[-1] if reasons else 'Could not analyze this audio file. Try another recording.'
                if 'ModuleNotFoundError:' in diagnostic:
                    message = 'Install the Python dependencies in the project virtual environment.'
                self.status = {'error': message}
            elif settings.get('stemOnly'):
                self.status = {'done': True}
            else:
                chart = json.loads(self.chart.read_bytes())
                chart.pop('audioPath', None)
                self.status = {'done': True, 'chart': chart}
        except (OSError, ValueError):
            self.status = {'error': 'Could not read the analysis result.'}
        finally:
            for path in (source, self.chart, self.folder / 'errors'):
                path.unlink(missing_ok=True)

    def remove(self):
        self.cancelled.set()
        if self.worker.poll() is None:
            try:
                os.killpg(self.worker.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        self.reader.join()
        shutil.rmtree(self.folder, ignore_errors=True)


class Server(ThreadingHTTPServer):
    def __init__(self, port=PORT):
        super().__init__((HOST, port), Handler)
        self.host = f'{HOST}:{self.server_port}'
        self.origin = 'http://' + self.host
        self.token = secrets.token_urlsafe(32)
        self.work = tempfile.TemporaryDirectory(prefix='bassline-browser-')
        self.jobs = {}
        self.uploads = threading.BoundedSemaphore(MAX_JOBS)
        self.lock = threading.Lock()
        self.closed = False

    def server_close(self):
        super().server_close()
        if not hasattr(self, 'lock'):
            return
        with self.lock:
            self.closed = True
            jobs = list(self.jobs.values())
            self.jobs.clear()
        for job in jobs:
            job.remove()
        self.work.cleanup()


class Handler(BaseHTTPRequestHandler):
    timeout = 30

    def log_message(self, *_):
        pass

    def headers_for(self, status, mime, size):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(size))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'")
        self.send_header('Referrer-Policy', 'no-referrer')
        self.end_headers()

    def reply(self, body, status=200):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.headers_for(status, 'application/json', len(data))
        self.wfile.write(data)

    def file(self, path, mime):
        try:
            if path.resolve(strict=True) != path or not path.is_file():
                raise FileNotFoundError
            handle = path.open('rb')
        except OSError:
            return self.reply({'error': 'File unavailable.'}, 404)
        with handle:
            self.headers_for(200, mime, os.fstat(handle.fileno()).st_size)
            shutil.copyfileobj(handle, self.wfile, 128 * 1024)

    def authorized(self, private):
        headers = self.headers
        if headers.get_all('Host') != [self.server.host]:
            return False
        if headers.get('Sec-Fetch-Site', 'none') not in ('same-origin', 'none'):
            return False
        if 'Origin' in headers or self.command != 'GET':
            if headers.get_all('Origin') != [self.server.origin]:
                return False
        if private:
            tokens = headers.get_all('X-Bassline-Session', [])
            return len(tokens)==1 and tokens[0].isascii() and secrets.compare_digest(tokens[0], self.server.token)
        return True

    def dispatch(self):
        path = self.path.partition('?')[0]
        if not self.authorized(path.startswith('/api/') or self.command != 'GET'):
            return self.reply({'error': 'Reload Bassline to reconnect to this session.'}, 403)
        if self.command == 'POST' and path == '/api/analyze':
            if not self.server.uploads.acquire(blocking=False):
                return self.reply({'error':'Too many uploads. Try again shortly.'},429)
            try:
                return self.analyze()
            finally:
                self.server.uploads.release()
        if self.command == 'GET':
            if path in ('/', '/index.html'):
                body = page(self.server.token)
                self.headers_for(200, 'text/html; charset=utf-8', len(body))
                return self.wfile.write(body)
            if path.startswith('/') and path[1:] in ASSETS:
                return self.file(WEB / path[1:], ASSETS[path[1:]])
            if path == '/api/example.wav':
                return self.file(EXAMPLE, 'audio/wav')
            if path == '/api/engines':
                try:
                    return self.reply(json.loads(subprocess.check_output(
                        [sys.executable,'-E','-s','-B',str(ENGINE.with_name('catalogue.py'))],
                        timeout=15,env=worker_env(),stdin=subprocess.DEVNULL)))
                except (OSError,ValueError,subprocess.SubprocessError):
                    return self.reply({'review':False})
        match = JOB_PATH.fullmatch(path)
        if match:
            key, stem = match.groups()
            with self.server.lock:
                job = self.server.jobs.get(key)
                if job and self.command == 'DELETE' and not stem:
                    self.server.jobs.pop(key)
            if job and self.command == 'GET':
                if stem:
                    return self.file(job.stem, 'audio/wav')
                return self.reply(job.status)
            if job and self.command == 'DELETE' and not stem:
                job.remove()
                return self.reply({'done': True})
        self.reply({'error': 'Not found.'}, 404)

    def analyze(self):
        try:
            lengths=self.headers.get_all('Content-Length', [])
            if len(lengths)!=1 or not re.fullmatch('[0-9]+',lengths[0]) or 'Transfer-Encoding' in self.headers:
                raise ValueError
            length=int(lengths[0])
            if length <= 0:
                raise ValueError
            if length > MAX_UPLOAD:
                return self.reply({'error':'Choose a recording up to 512 MiB.'},413)
            settings = options(self.headers.get('X-Bassline-Options', '{}'))
            # A filename determines only an allow-listed suffix, never a path.
            ext = Path(unquote(self.headers.get('X-Bassline-Name', ''))).suffix.lower()
            if ext not in EXTENSIONS:
                raise ValueError
        except (ValueError, RecursionError):
            return self.reply({'error': 'Choose a supported recording and valid analysis settings.'}, 400)
        key = secrets.token_hex(16)
        folder = Path(self.server.work.name).resolve() / key
        source = folder / ('recording' + ext)
        try:
            folder.mkdir(mode=0o700)
            with source.open('xb') as handle:
                while length:
                    data = self.rfile.read(min(length, 256 * 1024))
                    if not data:
                        raise ConnectionError
                    handle.write(data)
                    length -= len(data)
            with self.server.lock:
                if self.server.closed:
                    raise ConnectionError
                if len(self.server.jobs)>=MAX_JOBS:
                    shutil.rmtree(folder,ignore_errors=True)
                    return self.reply({'error':'Too many active jobs. Close a finished job or restart the launcher.'},429)
                self.server.jobs[key] = Job(source, settings)
        except OSError:
            shutil.rmtree(folder, ignore_errors=True)
            return self.reply({'error': 'Could not start the local analysis worker.'}, 500)
        self.reply({'id': key}, 202)

    def serve(self):
        try:
            self.dispatch()
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    do_GET = do_POST = do_DELETE = serve


def existing(port):
    """Refuse to open an unrelated service if the fixed port is occupied."""
    connection = http.client.HTTPConnection(HOST, port, timeout=1)
    try:
        connection.request('GET', '/')
        response = connection.getresponse()
        html = response.read(1024 * 1024)
        match = re.search(rb'<meta name="bassline-session" content="([\w-]{43})">', html)
        return response.status == 200 and match and html == page(match[1].decode())
    except (OSError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--no-open', action='store_true', help='Do not open a browser tab')
    parser.add_argument('--port', type=int, default=PORT)
    args = parser.parse_args()
    try:
        server = Server(args.port)
    except OSError as error:
        if not existing(args.port):
            raise SystemExit(f'Could not start Bassline on port {args.port}. {error}') from error
        server = None
    url = (server.origin if server else f'http://{HOST}:{args.port}') + '/'
    print('Bassline is running at ' + url, flush=True)
    if not args.no_open:
        subprocess.Popen(['/usr/bin/open', url])
    if not server:
        return
    print('Keep this window open while using Bassline. Press Control-C to stop.', flush=True)
    stop = threading.Event()
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, lambda *_: stop.set())
    with server:
        server.timeout = .25
        while not stop.is_set():
            server.handle_request()


if __name__ == '__main__':
    main()
