"""Bundle the editor and an original synthesized practice track into one HTML file."""
import base64
import hashlib
from pathlib import Path
import re
import sys

root = Path(__file__).resolve().parents[1]
web = root / 'web'
sys.path.insert(0, str(root / 'setup'))
from generate_demo import demo, write_generated


def encoded(data):
    return base64.b64encode(data).decode('ascii')


def build():
    # Build both example assets in memory. Never follow a saved chart's path
    # or include a user's replacement recording in the distributable HTML.
    _, example, wav = demo()
    html = (web / 'index.html').read_text()
    pattern = r'<script defer src="([\w-]+\.js)"></script>'
    names = re.findall(pattern, html)
    html = re.sub(pattern + r'\n?', '', html)
    for sheet in ('style.css', 'dashboard.css'):
        html = html.replace(f'<link rel="stylesheet" href="{sheet}">',
                            '<style>' + (web / sheet).read_text() + '</style>')
    html = html.replace('src="mark.png"', 'src="data:image/png;base64,' + encoded((web/'mark.png').read_bytes()) + '"')
    # Inline scripts execute in order after the body. Permit only these exact
    # bytes, including the generated WAV, without network access.
    scripts = [example if name == 'example.js' else (web / name).read_text() for name in names]
    scripts.insert(0, "window.basslineExampleAudio='" + encoded(wav) + "';")
    scripts = [re.sub(r'</script', r'<\\/script', s, flags=re.I) for s in scripts]
    hashes = ' '.join("'sha256-" + encoded(hashlib.sha256(s.encode()).digest()) + "'"
                      for s in scripts)
    html = html.replace("default-src 'self';", "default-src 'none'; script-src " + hashes + ";")
    license_text = (web / 'music-glyphs-OFL.txt').read_text().replace('--', '–')
    content = '<!--\n' + license_text + '\n-->\n' + '\n'.join('<script>' + s + '</script>' for s in scripts)
    html = html.replace('</body>',content+'\n</body>')
    out = root / 'Bassline.html'
    write_generated(out, html.encode('utf-8'))
    print(out.name, out.stat().st_size, 'bytes including Practice Groove.')


if __name__ == '__main__':
    build()
