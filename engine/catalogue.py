"""Model discovery, shared by the standalone Mac worker and local server."""
import importlib
import json
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
# A build records the private location of model packs, never a secret or a song.
pointer = HERE / 'model-root.txt'
os.environ['BASSLINE_ROOT'] = str(Path(pointer.read_text().strip()) if pointer.is_file() else HERE.parent)
DEFAULTS = dict(separator='umx', noteModel='bassline', beatModel='classic', chordModel='classic')
GROUPS = {
    'separator': ('separators', ('umx_refined','demucs', 'roformer', 'ensemble')),
    'noteModel': ('notes', ('filobass', 'basicpitch', 'muscriptor')),
    'beatModel': ('structure', ('beatthis',)),
    'chordModel': ('structure', ('chordmini',))
}


def available_review():
    return os.environ.get('BASSLINE_ENABLE_REVIEW') == '1'


def catalogue():
    result = {'review': available_review()}
    packs = {}
    for group, (module, ids) in GROUPS.items():
        if module not in packs:
            try:
                packs[module] = importlib.import_module(module).catalog()
            except (ImportError, OSError, ValueError):
                packs[module] = {}
        result[group] = {key: packs[module][key] for key in ids if key in packs[module]}
    trackers = result['noteModel']
    # Only the Mac host can provide the two native consent prompts and a
    # Keychain credential. Browser and standalone clients stay local.
    mirelo = os.environ.get('BASSLINE_MIRELO')
    if mirelo in ('ready', 'missing'):
        trackers['mirelo'] = dict(label='Mirelo Audio-to-MIDI 2.0 · online',
                                  available=mirelo == 'ready',
                                  reason='' if mirelo == 'ready' else 'Connect your API key in Bassline → Mirelo Account.')
    if trackers.get('basicpitch',{}).get('available'):
        models = ['bassline', 'basicpitch']
        if trackers.get('filobass',{}).get('available'):
            models.append('filobass')
        trackers['consensus'] = dict(label='Cross-check · %d models'%len(models),
                                      available=True,reason='',models=models)
    return result


def selection(options):
    picked = {k: options.get(k, v) for k,v in DEFAULTS.items()}
    if options.get('direct') or picked['separator'] == 'direct':
        picked['separator'] = 'direct'
    installed = None
    for group, key in picked.items():
        if key == DEFAULTS[group] or (group == 'separator' and key == 'direct'):
            continue
        if installed is None:
            installed = catalogue()
        info = installed[group].get(key)
        if not info or not info.get('available'):
            raise ValueError((info or {}).get('reason') or 'The selected model is unavailable. Choose a different model.')
    return picked


if __name__ == '__main__':
    print(json.dumps(catalogue()))
