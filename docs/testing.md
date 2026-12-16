# Local checks

After [building Bassline](../README.md), run these from the project folder. The app checks use generated audio and mock cloud responses. They require no API keys.

```sh
.venv/bin/python3 -B -m unittest discover -s tests
./Bassline.app/Contents/MacOS/Bassline --verify
CHECK_IMPORT="$PWD/examples/Practice Groove.wav" CHECK_OPTIONS='{"bpm":120,"offset":0}' ./Bassline.app/Contents/MacOS/Bassline --verify
```

The native check uses a separate test library in `tmp/check` and saves a screenshot and PDF. Some optional model checks are skipped when the models are absent.

To exercise the four optional note engines used in the published comparison, [install the packs](models.md) with the same Python environment as the app and run the suite with inference enabled.

```sh
BASSLINE_TEST_NOTES=basicpitch,filobass,tsumugi,crepe .venv/bin/python3 -B -m unittest discover -s tests
```

## Stereo M4A import

After building the Mac app, encode the generated demo as stereo AAC and import it through the same analysis worker used by **New song**.

```sh
mkdir -p tmp
demo_dir="$(mktemp -d "$PWD/tmp/m4a.XXXXXX")"
afconvert -f m4af -d aac -c 2 "examples/Practice Groove.wav" "$demo_dir/Practice Groove.m4a"
CHECK_IMPORT="$demo_dir/Practice Groove.m4a" CHECK_OPTIONS='{"bpm":120,"offset":0}' ./Bassline.app/Contents/MacOS/Bassline --verify
```

Look for the playback, editor and PDF checks in the output. The 79-second demo should produce a bass track of the same duration and a two-page PDF in `tmp/check/result.pdf`. The tempo and first beat are fixed for this check.

The exact WAV header that macOS writes can vary. [The audio reader tests](../tests/test_audio_decode.py) generate both ordinary PCM and extensible PCM (format 65534) so the regression stays covered on either system. They also exercise mono excerpts, padding, unsupported subtypes and truncated files.

## Native integration checks

```sh
set -e
mkdir -p tmp/swift-cache
swiftc native/NotationPlayer.swift tests/NotationPlayerTests.swift -o tmp/check-notation
./tmp/check-notation
for test in LIBRARY_TESTS:ChartLibraryTests SECURITY_TESTS:NativeSecurity STUDIO_TESTS:Studio STAFF_TESTS:StaffGestures LOOP_TESTS:Playback NOTATION_TESTS:NotationBridge SELECTION_TESTS:SelectionPNG; do
    name="${test#*:}"
    swiftc -D "${test%:*}" -module-cache-path "$PWD/tmp/swift-cache" native/main.swift native/ChartLibrary.swift native/LoopAudio.swift native/NotationPlayer.swift native/MireloAccount.swift native/MireloJob.swift native/KlangioAccount.swift native/KlangioJob.swift "tests/$name.swift" -o "tmp/check-$name"
    "./tmp/check-$name" --verify
done
```

The [offline notation test](../tests/NotationPlayerTests.swift) renders the Mac’s General MIDI bass and percussion to memory. It compares the energy at 55 Hz for A1 with nearby pitches, checks attacks and silence around rests and loop boundaries, and compares accented downbeats with ordinary beats. It also checks playback and cursor timing at 44.1 and 48 kHz. The muted [WebKit test](../tests/NotationBridge.swift) follows the live MIDI clock, changes the click, switches to Print layout and checks that the recording cursor stays in place.

The [PNG test](../tests/SelectionPNG.swift) selects bars 13–16 of the generated demo and adds a cue, repeat signs and an ending. It clicks the export button in WebKit. Verification mode writes to `tmp/check/selection.png` in place of showing the Save panel. The test decodes the file, checks its dimensions and 300 DPI resolution, and confirms that the chart and selection stayed intact. The [example in the README](selected-bars.png) comes from this test.

The library suite uses temporary charts, its own preferences and a temporary directory in place of Trash. It checks stale selections, failed moves, shared stems, moved recordings and symlink protection.

## Browser checks

Use Node.js with Playwright and its Chromium browser available for these tests. Regenerate the standalone editor after web changes.

```sh
set -e
.venv/bin/python3 browser/package.py
for suite in notation notation-audio score print-score print-music rhythm draft playback browser studio expert staff-drag loop print-layout print-edit print-transport selection-png dashboard delete-chart; do
    node "tests/$suite.cjs"
done
```

The notation suites check the generated bass and click samples, the MIDI events for the written part, tempo changes, score-only loops, editing and undo, keyboard shortcuts and the switch to Print layout.

The [selection export suite](../tests/selection-png.cjs) downloads real PNGs in Chromium and reads their pixels. It checks for opaque white margins on every side, grayscale ink, manually moved text, edited chords, bar widths and a selection crossing a page break. Changing the preview zoom or adding labels outside the selection must leave the image identical. Saving must preserve the selection and undo history.

The dashboard suite runs the standalone file in a temporary browser profile. It checks a loop across Practice and Print, restores a paused chart after a reload and simulates a failed save during Close song. The print transport suite checks copied bars, gaps in the source audio and clean PDF output.

The deletion suite creates two charts from a generated recording in a disposable browser profile. It checks Cancel, Escape, preserving shared audio and the open editor, removing the last audio copy, rolling back a failed write and preventing a stale tab from recreating a deleted chart.

## Repeatable bass test

Double-click **setup/Run Bass Benchmark.command**. The included generator writes a 16-second bass recording and an editable eight-bar chart from the same 49 notes. The test covers open strings, repeated plucks, rests, a sustained note, octaves, a fast fill, low B and offbeats.

The first run also offers the [IDMT-SMT-Bass-Single-Track Dataset by Jakob Abeßer, Fraunhofer IDMT](https://doi.org/10.5281/zenodo.7544099) for non-commercial evaluation. The original archive is about 20 MB under [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/). Bassline verifies the download against the expected SHA-256 digest. The repository excludes the recordings, sheet music and annotations. Later runs use the local copy. Only local transcription engines run. There are no cloud jobs.

### Reproduce the published settings

The launcher uses the available local engines. For the [published comparison](../README.md#bass-transcription-benchmark), install Basic Pitch and FiloBass plus both Expert packs. After downloading the dataset through the launcher, this command explicitly requests all eight rows. It writes results to a separate directory and fails if a required engine is missing.

```sh
.venv/bin/python3 -B tests/benchmark.py \
  --idmt .models/benchmark/IDMT-SMT-BASS-SINGLE-TRACKS.zip \
  --division 16 \
  --models bassline basicpitch filobass tsumugi crepe consensus expert previous \
  --output output/Comparison
```

Compare `settings.json`, `summary.csv` and `clips.csv` with the [2.2 snapshot](benchmarks/2.2/). Each CSV reports counts and two F1 scores. Group scores pool the counts before rounding. The five individual readings for each clip are reused for the voting comparisons. The published files contain only metrics and run settings.

The launcher writes the full run to **output/Benchmark** and a generated-only run to **output/Generated check**. Use `--development-only` with the command above to limit IDMT evaluation to the first 12 recordings while tuning. The last five were held back when choosing the 2.2 voting rules and now serve as a regression check. Use fresh recordings for a new independent evaluation.

- Every engine gets the same mono waveform and the same bar grid, derived from the supplied beat times and printed measure count. The test uses sixteenths by default. It evaluates the resulting notes including quantization. It does not evaluate separation, beat detection or chord identification.
- A match needs the sounding pitch including octave and a start within 50 ms. Each prediction counts once. Note F1 balances missed and extra notes. The second score also requires an end within 50 ms or 20% of the reference duration, whichever is larger. An early cutoff can still count as a match under this tolerance. The original XML timing stays intact, including off-grid playing and harmonics beyond the editor’s pitch range.
- **previous** is the original Cross-check applied to the same readings. **consensus** is the updated Cross-check. **expert** combines all available Expert voters. Compare rows within the same group. The script writes the model selection, group members and tolerances into settings.json.
- To compare another installed local engine, run tests/benchmark.py with the project's Python, using `--models bassline tsumugi crepe muscriptor muscriptor_large` and only the models you have installed. Provide `--idmt .models/benchmark/IDMT-SMT-BASS-SINGLE-TRACKS.zip` to include the 17 recordings. Omit `--resume` after changing an engine or weights. Use `--output` to preserve an earlier run.

For a new reference, record a clean bass take and keep the exact mix, performance and time origin together. Verify the note starts, releases, octaves and repeated plucks against the recording. Keep the written arrangement separate whenever it differs from the take. For full-song testing compare the clean take, separated stem and final printed chart in separate passes.
