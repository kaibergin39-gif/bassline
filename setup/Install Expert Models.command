#!/bin/zsh
set -eu
cd "$(dirname "$0")/.."
umask 077
print 'Bassline  ·  Expert models'
print 'Installing Tsumugi Bass v2 and CREPE Notes locally for Apple Silicon.'
print 'Allow about 2 GB of disk space. No audio or credentials are uploaded.'
for python in "$PWD/.venv/bin/python3" "$PWD/.runtime/notes/muscriptor/bin/python" \
    "$PWD/.runtime/notes/tsumugi/bin/python" python3.12 /opt/homebrew/bin/python3.12 python3; do
    if "$python" -I -c 'import sys; sys.exit(sys.version_info[:2] != (3,12))' 2>/dev/null; then
        "$python" -I -B -u setup/install_tsumugi.py
        "$python" -I -B -u setup/install_crepe.py
        print 'In Bassline, open Transcribe again → Model availability → Refresh status. Choose Expert.'
        exit 0
    fi
done
print -u2 'Install Python 3.12 for Apple Silicon, then try again.'
exit 1
