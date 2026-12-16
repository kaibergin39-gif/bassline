# Bassline

Turn a recording into an editable bass and chord chart on your Mac. Isolate the bass, edit notes on the staff and check the written part with MIDI playback and a metronome. Print the chart, export an A4 PDF or save a few bars as a PNG.

[Build the Mac app](#build-the-mac-app) · [MIDI & metronome](#play-notation) · [Save bars as PNG](#save-bars-as-png) · [M4A import](#import-an-m4a-recording) · [My charts](#start-window-and-my-charts) · [Print layout](#print-layout) · [Model setup](docs/models.md) · [Test results](#app-checks) · [Transcription benchmark](#bass-transcription-benchmark)

![Practice Groove in Bassline with the chorus at bars 13–16 looped at 0.75× and the bass note editor open](docs/practice-groove.png)

**Try the chorus.** Choose **Try example** on the start window. In the generated *Practice Groove* chart, drag across bar numbers **13–16**, select **0.75×** and click **Play loop**. Switch on **Solo bass** to hear the part. Open **Print layout** while it plays and the same four bars will keep looping.

## Build the Mac app

Use an Apple Silicon Mac with macOS 14 or newer, Xcode Command Line Tools and Python 3.12. Run these commands in Terminal.

```sh
git clone https://github.com/kaibergin39-gif/bassline.git
cd bassline
python3.12 -m venv .venv
.venv/bin/python3 -m pip install --only-binary=:all: --require-hashes -r requirements.txt
./build.sh
open Bassline.app
```

The first build downloads and verifies the Open-Unmix bass model and generates the demo audio. Keep the project folder in place. The app uses its Python environment and local models. If you move the folder, recreate the environment and rebuild.

## Import an M4A recording

Drop a local, unprotected `.m4a` file onto the start window or choose **New song**. You can use AAC and Apple Lossless recordings directly. Bassline leaves the original file untouched.

**Version 2.4.2** fixes `wave.Error: unknown format: 65534`. Some recordings prompted macOS to write an extended WAV header during conversion. Bassline now reads that header for both full songs and selected passages. If you saw this error, rebuild the app with `./build.sh` after updating and try the same file again.

## Start window and My charts

| Start window | My charts |
| --- | --- |
| [![Start window with a score preview and a saved chorus ready to resume](docs/start-window.png)](docs/start-window.png) | [![Chart library with search, favourites, practice status and a sheet music preview](docs/my-charts.png)](docs/my-charts.png) |

- **Pick up where you stopped.** The start window previews your last passage. **Resume** restores the saved position, loop and speed. Click the **Bassline** logo to return to Start without closing the chart.
- **Find a chart.** Search by title or artist, star favourites and filter by practice status. Select a result to preview the music, then open it in Practice or Print layout.
- **Start fresh.** Drop in a recording, choose **New song** or use **Open chart** for a `.basschart` file. **Close song** saves your work before clearing the editor. If the save fails, the chart stays open.
- **Listen while arranging.** Practice and Print layout share recording playback, speed, bass solo and the active loop. You can also [loop a passage directly from the printed score](#print-layout).

Turn off **Show at startup** to go straight to the open chart next time. If you chose **Close song**, Bassline opens at Start with **Reopen** available for the saved chart.

### Delete a saved chart

In **My charts**, select a chart and choose **Delete chart…** below the preview. Check the title, artist and edit time, especially if you have several versions of a song. **Cancel** is selected by default. You can also press Escape.

| Where you saved it | What happens when you confirm |
| --- | --- |
| Mac app | **Move to Trash** sends the chart, print layout and practice log to the macOS Trash. Bassline removes cached bass tracks it can identify as exclusive to that chart. |
| Browser | **Delete chart** permanently removes the chart from that browser. It removes the stored audio copy only when the last chart using it is deleted. |

Both versions keep your original recording, exported files and shared audio. [Online job and cache details](SECURITY.md#local-use) explain what stays on your device. To clear the editor and keep the chart, choose **Close song**.

<details>
<summary>Preview the Mac confirmation dialog</summary>

![The Mac confirmation shows the selected Practice Groove chart, its last edit time, Cancel and Move to Trash](docs/delete-chart.png)

</details>

## Make a chart

1. Choose **New song** and select a recording. **Quick** works offline after setup. If Tsumugi Bass v2 is installed, Bassline preselects it with the Studio isolation settings.
2. Bassline isolates the bass for note detection and uses the mix for timing and chords. Drag a note to change its pitch or timing. Drag the handle below it to change its length.
3. Loop a tricky passage and choose **Compare** to try another transcription on those bars. Keep the edits you like.
4. Choose **Bass + chords**, **Bass** or **Chords** and click **Export PDF**. Edits save locally. **Save as** creates a portable `.basschart` file. Use **Link recording** when opening a shared chart.

Treat a transcription as a first draft. The editor fits one bass pitch at a time to the chosen grid. Check fast fills, overlapping notes and the first beat by ear.

## Play notation

On **Practice**, select a bar and click **Play notation** (Shift + Space) to hear the written bass line from there to the end. To repeat a passage, drag across the bar numbers or set **Loop bars** first. **Hear bar** plays just the selected measure. The cursor follows the notes and rests. After an edit, press Play notation again to hear the change.

- **Metronome** (M) adds a click while the notes play. Click it on its own to repeat the selected measure’s meter or the active loop. The first beat of each bar has a higher, stronger click.
- The **BPM** beside Metronome sets the practice tempo for both sounds. Use the reset arrow to return to the chart tempo. The written tempo, recording speed and recording position stay intact.
- **Space** stops the practice sound. Starting the recording stops the notation and click. Starting the notation or click pauses the recording. Opening **Print layout** stops and hides both practice sounds.

The Mac app uses the system General MIDI Electric Bass (finger) sound. The browser uses a built-in synthesized bass. Both work offline with a chart alone. Timing comes from the written note lengths and meter, so the part can differ from a live performance that speeds up or slows down.

## Print layout

Switch from **Practice** to **Print layout** at the top of the window. The white pages are the A4 portrait score. All lettering prints in black Times New Roman. Selection outlines, note confidence marks, loop controls and editor buttons stay off the page.

**Loop a passage.** Drag across consecutive printed bars, choose **Loop selection**, then **Play loop**. The **From** and **To** fields show bar numbers in the original recording. A copied bar plays its source audio. If the selection includes a blank bar or jumps between nonconsecutive parts of the recording, choose a shorter continuous passage.

![Print layout with the same four chorus bars selected and the playback and loop controls above the page](docs/print-layout.png)

- **Delete notes.** Click a note and press Delete or Backspace. Shift-click another note to select a run. Bassline replaces the selected notes with rests. To clear all the notes in a bar, click a blank area in that bar and press Delete. The chord symbols, bar length and markings stay in place.
- **Edit chords.** Click a printed chord and type the new name, or use the beat fields in the sidebar. Clear the field to remove the symbol. Original practice notes and chords stay linked until you edit that part of a printed bar. Use **Restore** beside Bass notes or Chords to reconnect it.
- **Arrange bars.** Shift-click or drag across bars to select a passage. **Copy bar** (⌘C) and **Paste bar** (⌘V) replace music from the destination bar, preserving its layout and meter. **Insert copy after** (⇧⌘V) adds the copied passage. **Insert bar** adds an empty measure. **Delete bar** removes the selected printed measures. The recording, practice loops and playing order stay intact.
- **Mark repeats.** With a passage selected, choose **Start** and **End** to enclose it in repeat signs. Select each alternate ending and set **Ending** to its number. **Sign at start** places a segno or coda. **Jump at end** adds directions such as To Coda, D.S. al Coda or Fine. These marks guide the player on paper. Use **Loop bars** in either view to repeat audio.
- **Label parts.** Choose **Section** for a verse or chorus. Choose **Add text** for rehearsal notes, or double-click blank paper to type there. Click any heading, cue or note to edit it in **Text**. Adjust point size, bold, italic or underline. Drag text, or nudge it with the arrow keys. Hold Shift for larger steps. **Auto position** restores placement above the music.
- **Control spacing.** Drag the line between two bars to redistribute their space. Set **Bar width** to change the weight of the selection relative to the rest of the line. Set **Bars per line** from 1 to 8. **Break after** starts a fresh line or page. The **Page** tab controls the gap between lines in millimetres, bar numbers, chord size and the bass or chord view.
- **Keep your work.** Changes save with the chart. Use **Save as** to keep an editable copy. Undo with ⌘Z. **Page → Reset print layout** restores the original arrangement. **Export PDF** and **Print** use the same pages. In the browser, choose A4 portrait and turn off browser headers and footers in the print dialog.

## Save bars as PNG

In **Print layout**, click a bar or drag across a passage. You can also click the first bar and Shift-click the last. At the bottom of the right sidebar, choose **Save bars 13–16 as PNG**. The button shows your actual selection. On Mac, choose where to save the image. In a browser, it downloads directly.

Bassline makes one rectangular image with a small white margin around the music. It uses the current print view, bar widths and edits. It keeps chord symbols, section labels, rehearsal notes, repeats and endings attached to the selected bars. Page headings, footers, selection colours and neighbouring bars stay out of the picture.

If the passage crosses a line or page break, the selected lines stack in printed order. The Mac app saves PNGs at 300 DPI. Very long passages may be scaled down to fit. For full detail, save them in shorter sections. **Print** and **Export PDF** still produce A4 portrait pages.

These four bars from *Practice Groove* include a rehearsal cue, a repeated passage and a first ending.

![Bars 13–16 of Practice Groove exported as one staff with a Chorus heading, Play twice cue, chords and repeat marks](docs/selected-bars.png)

## Optional features

- **Expert** compares up to five local bass transcribers, including Tsumugi Bass v2 and CREPE Notes. Choose your usual isolation first, then select Expert. Click a marked note to review alternatives or loop that bar. See [installation and practice tips](docs/models.md#expert-and-cross-check).
- **Klangio Bass** is an optional online model. Add a separate API key via **Bassline → Klangio Account…**. A new upload can start a paid job. Review the [privacy details](SECURITY.md) before approving.
- **Mirelo Audio-to-MIDI** runs online. Connect your own key in **Bassline → Mirelo Account…** and choose **Mirelo 2.0 · online** under **Bass notes**. The app asks before uploading and shows a credit estimate before starting a paid job.
- **More local models** are available for separation, notes, beats and chords. See [model setup](docs/models.md).
- **Browser mode** runs locally. After setup, double-click `Bassline Browser.command` on your Mac. For a simpler offline editor, run `python3.12 browser/package.py` and open `Bassline.html`. The standalone version estimates notes from the mix.

See [privacy and security](SECURITY.md) for what stays on your device, what optional services receive and how to handle keys. [Development checks](docs/testing.md) cover the editor, audio engine and credential handling.

## App checks

### Version 2.6.0 · 16 December 2026

| Checks | Result | What was verified |
| --- | --- | --- |
| [Browser and JavaScript suites](docs/testing.md#browser-checks) | **19/19 passed** | Written notes, tempo changes, click, loops without a recording, editing, chart management and print layout. |
| [Mac integration suites](docs/testing.md#native-integration-checks) | **7/7 passed** | The MIDI cursor followed the written part. The metronome left the recording position intact. Both practice sounds stopped on entering Print layout. The suites also covered the library, credentials, Studio, note dragging, audio loops and PNG export. |
| [Offline MIDI rendering](tests/NotationPlayerTests.swift) | **Passed** | Checked the 55 Hz bass note A1, attacks, rests, loop wrap, accented downbeats and click muting. Tested playback at 48 and 44.1 kHz. |
| [Selected bars](tests/selection-png.cjs) | **Passed** | Checked white margins, moved text, chord edits, print modes, zoom and page breaks in downloaded images. The [Mac test](tests/SelectionPNG.swift) saved the [four-bar example](docs/selected-bars.png) at **2366 × 476 pixels, 300 DPI**. |
| [Python tests](docs/testing.md#local-checks) | **93/93 passed** | Audio decoding, analysis, timing, chords, browser service and local model inference. |
| [Demo import and PDF export](docs/testing.md#local-checks) | **Passed** | The Mac app imported the generated 79-second *Practice Groove* WAV, verified the mix, seeking, speed and isolated bass duration, and exported two PDF pages. |

The Python total combines 84 tests in the project environment and nine structure tests in the Mac runtime with matching beat and chord libraries. Cloud checks used simulated responses. The MIDI rendering check runs separately. The PNG checks are included in the browser and Mac suites.

<details>
<summary>Earlier app checks</summary>

### Version 2.4.2 · 14 December 2026

| Checks | Result | What was verified |
| --- | --- | --- |
| [Python tests](docs/testing.md#local-checks) | **93/93 passed** | Audio analysis, timing, chords, browser service and local inference, including Basic Pitch, FiloBass, Tsumugi Bass v2 and CREPE Notes. |
| [Audio reader](tests/test_audio_decode.py) | **6/6 passed** | These six tests are included in the Python total. They check standard and extended WAV headers, stereo order, mono excerpts, sample levels and rejection of malformed files. |
| [Stereo M4A import](docs/testing.md#stereo-m4a-import) | **Passed** | The public Mac app imported a 79-second AAC copy of the generated *Practice Groove* demo, verified playback, seeking, speed and isolated bass duration, and exported a two-page PDF. |

The Python total combines 84 tests in the project virtual environment and nine structure tests in the Mac runtime that matched the installed beat and chord libraries. Cloud tests used simulated responses.

### Version 2.4.1 · 14 December 2026

| Checks | Result | What was verified |
| --- | --- | --- |
| [Browser suites](docs/testing.md#browser-checks) | **16/16 passed** | A saved loop resumed across views. Deleting a chart kept shared audio playable. A simulated storage failure rolled back the chart, audio and favourite changes together. |
| [Python tests](docs/testing.md#local-checks) | **87/87 passed** | Audio analysis, timing, chords, browser service and local inference with Basic Pitch, FiloBass, Tsumugi Bass v2 and CREPE Notes. |
| [Mac integration suites](docs/testing.md#native-integration-checks) | **5/5 passed** | Chart deletion and recovery from a failed move, shared bass tracks, note dragging, undo, audio looping, model selection and credential handling. |
| [Demo import and export](docs/testing.md#local-checks) | **Passed** | The Mac app imported the generated *Practice Groove* recording, played the mix and isolated bass, and exported a two-page PDF. |

The [Mac deletion tests](tests/ChartLibraryTests.swift) use a temporary directory in place of Trash. The [browser deletion tests](tests/delete-chart.cjs) use a generated recording and a disposable browser profile.

</details>

The app checks measure behaviour. The separate benchmark below reports transcription accuracy from version 2.2.

## Bass transcription benchmark

**Tsumugi Bass v2** had the highest score for pitch and start time. **Expert** scored highest when note endings counted too. The difference was small. On the five test recordings, Tsumugi matched 233 of 268 notes and Expert matched 231. Checking the endings reduced those counts to 183 and 184. For a first draft, try Tsumugi. Use Expert to review places where the models disagree.

### Results on five held-out recordings

These are the **Bassline 2.2** results from 13 December 2026. Each row measures a local transcription option as used in Bassline. F1 runs from 0 to 100. Higher is better. Missed and extra counts use the pitch and start test.

| Bass notes | Pitch + start F1 | With end F1 | Missed | Extra |
| --- | ---: | ---: | ---: | ---: |
| Tsumugi Bass v2 | **89.96** | 70.66 | 35 | 17 |
| Expert (five models) | 89.53 | **71.32** | 37 | 17 |
| FiloBass + Bassline | 87.85 | 68.41 | 33 | 32 |
| Cross-check (three models) | 87.81 | 67.70 | 41 | 22 |
| Previous Cross-check (2.1.1 rules) | 83.33 | 64.81 | 43 | 47 |
| Bassline | 82.90 | 64.68 | 45 | 47 |
| Basic Pitch + Bassline | 82.81 | 63.96 | 44 | 49 |
| CREPE Notes (Tiny) | 74.87 | 52.37 | 55 | 88 |

The revised **Cross-check** cut extra notes from 47 to 22 while missing two fewer notes. Both versions used the same readings from Bassline, Basic Pitch + Bassline and FiloBass + Bassline. Expert also used Tsumugi and CREPE Notes.

### Data and method

- **Real performances.** Jakob Abeßer at [Fraunhofer IDMT](https://www.idmt.fraunhofer.de/en/publications/datasets/bass_lines.html) published the [IDMT-SMT-Bass-Single-Track Dataset, v1.0.0](https://doi.org/10.5281/zenodo.7544099) under [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/). It contains 17 solo bass recordings with 948 annotated notes. The XML performance annotations supply the reference pitches, starts and ends. The sheet music PDFs are for reading along.
- **Test split.** We used recordings 001–012 (680 notes) to choose how the models vote, then scored 013–017 (268 notes) separately. All 17 feature one player and one bass. The split applies to Bassline’s voting rules. We cannot establish which recordings each upstream model saw during training.
- **Same input.** Each engine received the same mono audio and bar times derived from the supplied beat files and MusicXML measure counts. Bassline placed notes on a sixteenth-note grid. The scores cover transcription and quantization only. Bass isolation, beat detection and chord naming need separate tests.
- **Scoring.** A prediction matches one reference note if the pitch and octave agree and the start is within 50 ms. The second score also requires an end within 50 ms or 20% of the reference duration, whichever is larger. We pool counts across recordings and calculate F1 as `200 × matches / (predicted notes + reference notes)`. Unmatched reference notes are misses. Unmatched predictions are extras.
- **Generated control.** The [benchmark script](tests/benchmark.py) creates a 16-second recording and an eight-bar chart from the same 49 notes, including low B, repeated plucks, rests and a fast fill. All eight options scored 100 on both measures within tolerance. This control is scored separately from the real recordings.

### Reproduce the comparison

After building the app, [install Basic Pitch, FiloBass and the two Expert models](docs/models.md). Double-click [Run Bass Benchmark.command](setup/Run%20Bass%20Benchmark.command) and choose the IDMT download for non-commercial evaluation. Bassline verifies the archive and runs locally. The repository includes the scores and settings. The dataset stays on your Mac.

[Model totals](docs/benchmarks/2.2/summary.csv) · [Per-recording scores](docs/benchmarks/2.2/clips.csv) · [Run settings and dataset checksum](docs/benchmarks/2.2/settings.json) · [Test instructions](docs/testing.md#repeatable-bass-test)

## Credits

The bass separator uses [Open-Unmix UMX-HQ](https://zenodo.org/records/3370489) by Fabian-Robert Stöter and Antoine Liutkus ([license](engine/Open-Unmix-LICENSE.txt)). Music symbols use Leland glyphs by MuseScore BVBA ([SIL Open Font License](web/music-glyphs-OFL.txt)). The included Practice Groove example is synthesized by [the demo generator](setup/generate_demo.py).
