# Local checks

After [building Bassline](../README.md), run these from the project folder. Use generated audio for test reports. The automatic checks use mock cloud responses and require no API keys.

```sh
.venv/bin/python3 -B -m unittest discover -s tests
./Bassline.app/Contents/MacOS/Bassline --verify
CHECK_IMPORT="$PWD/examples/Practice Groove.wav" CHECK_OPTIONS='{"bpm":120,"offset":0}' ./Bassline.app/Contents/MacOS/Bassline --verify
```

The native check uses a separate test library in `tmp/check` and saves a screenshot and PDF. Some optional model checks are skipped when the models are absent.

## Native integration checks

```sh
set -e
mkdir -p tmp/swift-cache
for test in SECURITY_TESTS:NativeSecurity STUDIO_TESTS:Studio STAFF_TESTS:StaffGestures LOOP_TESTS:Playback; do
    name="${test#*:}"
    swiftc -D "${test%:*}" -module-cache-path "$PWD/tmp/swift-cache" native/main.swift native/LoopAudio.swift native/MireloAccount.swift native/MireloJob.swift "tests/$name.swift" -o "tmp/check-$name"
    "./tmp/check-$name" --verify
done
```

## Browser checks

Use Node.js with Playwright and its Chromium browser available for these tests. Regenerate the standalone editor after web changes.

```sh
set -e
.venv/bin/python3 browser/package.py
for suite in score rhythm draft playback browser studio staff-drag loop; do
    node "tests/$suite.cjs"
done
```
