#!/bin/zsh
set -eu
cd "$(dirname "$0")"
umask 077
python="$PWD/.venv/bin/python3"
[[ -x "$python" ]] || { print 'Create the Python environment first. See README.md.'; exit 1; }
"$python" -I -B setup/generate_demo.py
"$python" -I -B setup/install_base.py
# File Provider folders may add FinderInfo while a bundle is being signed.
# Sign in a fresh staging directory, then copy the finished app to the project.
stage="$(mktemp -d "${TMPDIR:-/private/tmp}/bassline-build.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
app="$stage/Bassline.app/Contents"
mkdir -p "$app/MacOS" "$app/Resources" tmp/swift-cache
swiftc -O -module-cache-path "$PWD/tmp/swift-cache" native/main.swift native/ChartLibrary.swift native/LoopAudio.swift native/NotationPlayer.swift native/MireloAccount.swift native/MireloJob.swift native/KlangioAccount.swift native/KlangioJob.swift -o "$app/MacOS/Bassline"
cp native/Info.plist "$app/"
cp native/Bassline.icns "$app/Resources/"
mkdir -p "$app/Resources"/{engine,web,examples}
cp engine/{adviser,audio_decode,bass,catalogue,harmony,isolate,mirelo,klangio,crepe_worker,tsumugi_worker,notes,notes_filo,sections,separators,structure,transcribe}.py \
    engine/Open-Unmix-LICENSE.txt engine/bass-8d85a5bd.pth "$app/Resources/engine/"
cp web/{app,browser,dashboard,draft,example,loop,playback,notation,notation-audio,practice,print,selection,layout,rhythm,score,staff,studio}.js \
    web/{index.html,mark.png,music-glyphs-OFL.txt,style.css,dashboard.css} "$app/Resources/web/"
cp "examples/Practice Groove.basschart" "examples/Practice Groove.wav" "$app/Resources/examples/"
printf '%s\n' "$PWD" > "$app/Resources/engine/model-root.txt"
codesign --force --sign - "$stage/Bassline.app"
codesign --verify --strict "$stage/Bassline.app"
ditto --noextattr "$stage/Bassline.app" Bassline.app
codesign --verify Bassline.app
