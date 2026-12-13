#!/bin/zsh
set -eu
cd "$(dirname "$0")/.."
print 'Bassline  ·  MuScriptor Large'
print 'Sign in and review the non-commercial terms at'
print 'https://huggingface.co/MuScriptor/muscriptor-large'
print 'After accepting, download model.safetensors (5.47 GB) from Files.'
print 'Your selected file will be copied into Bassline. Your recordings stay on this Mac.'
weights="${1:-}"
if [[ -z "$weights" ]]; then
    weights="$(/usr/bin/osascript <<'APPLESCRIPT'
try
    set modelFile to choose file with prompt "Choose MuScriptor Large’s model.safetensors (5.47 GB)" default location (path to downloads folder)
    return POSIX path of modelFile
on error number -128
    return ""
end try
APPLESCRIPT
)"
    [[ -n "$weights" ]] || exit 0
fi

exec "$PWD/.venv/bin/python3" -B -u setup/install_notes.py muscriptor_large --weights "$weights"
