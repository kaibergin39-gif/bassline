#!/bin/zsh
set -eu
cd "$(dirname "$0")/.."
print 'Bassline will check and resume the HTDemucs and BS-RoFormer SW downloads.'
print 'Only model files and their software are downloaded. Your music stays on this Mac.'
exec "$PWD/.venv/bin/python3" -B -u setup/install_separators.py
