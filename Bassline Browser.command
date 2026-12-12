#!/bin/zsh
set -eu
cd "$(dirname "$0")"
unset MIRELO_API_KEY OPENAI_API_KEY BASSLINE_ENABLE_REVIEW BASSLINE_MIRELO
exec .venv/bin/python3 -I -B browser/server.py "$@"
