#!/bin/zsh -f
unsetopt XTRACE
set -eu
cd "$(dirname "$0")/.."
app="$PWD/Bassline.app/Contents/MacOS/Bassline"
[[ -x "$app" ]] || { print 'Build Bassline first using ./build.sh'; exit 1; }
/usr/bin/codesign --verify "$PWD/Bassline.app"
if /usr/bin/pgrep -f '/Bassline\.app/Contents/MacOS/Bassline( |$)' >/dev/null; then
  print 'Quit Bassline first, then reopen this launcher to enable review for one session.'
  exit 1
fi
print 'Optional OpenAI audio review for this Bassline session only.'
print 'Use Compare, then AI review and Send excerpt to share up to 30 seconds of music with OpenAI. API charges apply.'
print 'Press Return without a key to quit. Your key will be hidden and will not be saved to a file.'
unset MIRELO_API_KEY OPENAI_API_KEY review_secret
IFS= read -rs 'review_secret?OpenAI API key: '
print
[[ -n "$review_secret" ]] || exit 0
builtin printf '%s\n' "$review_secret" | BASSLINE_ENABLE_REVIEW=1 "$app"
