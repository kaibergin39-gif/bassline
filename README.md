# Bassline

Turn a recording into an editable bass and chord chart on your Mac. Isolate the bass, drag notes on the staff, loop tricky bars with the recording, and print a rehearsal chart or export a PDF.

**Start with the included demo.** Drag across the bar numbers to loop a phrase. Switch on **Solo bass**, slow it down and edit what you hear. **Compare** lets you try another transcription on just those bars and keep the changes you like.

[Build the Mac app](#build-the-mac-app) · [Print layout](#print-layout) · [Model setup](docs/models.md) · [Transcription results and data](#bass-transcription-benchmark)

![Bassline showing the Practice Groove demo, transport, notation and note editor](docs/practice-groove.png)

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

## Make a chart

1. Choose **Import audio** and select a recording. **Quick** works offline after setup.
2. Check the notes against the recording. Drag a note to change its pitch or timing. Drag the handle below it to change its length.
3. Choose **Bass + chords**, **Bass** or **Chords** and click **Export PDF**. Edits save locally. **Save as** creates a portable `.basschart` file. Use **Link recording** when opening a shared chart.

Treat a transcription as a first draft. The editor fits one bass pitch at a time to the chosen grid. Check fast fills, overlapping notes and the first beat by ear.

## Print layout

Click **Print layout** beside **Export PDF**. The white pages are the A4 portrait score. All lettering prints in black Times New Roman. Selection outlines, note confidence marks, loop controls and editor buttons stay off the page.

- **Delete notes.** Click a note and press Delete or Backspace. Shift-click another note to select a run. Bassline replaces the selected notes with rests. To clear all the notes in a bar, click a blank area in that bar and press Delete. The chord symbols, bar length and markings stay in place.
- **Edit chords.** Click a printed chord and type the new name, or use the beat fields in the sidebar. Clear the field to remove the symbol. Original practice notes and chords stay linked until you edit that part of a printed bar. Use **Restore** beside Bass notes or Chords to reconnect it.
- **Arrange bars.** Shift-click or drag across bars to select a passage. **Copy bar** (⌘C) and **Paste bar** (⌘V) replace music from the destination bar, preserving its layout and meter. **Insert copy after** (⇧⌘V) adds the copied passage. **Insert bar** adds an empty measure. **Delete bar** removes the selected printed measures. The recording, practice loops and playing order stay intact.
- **Mark repeats.** With a passage selected, choose **Start** and **End** to enclose it in repeat signs. Select each alternate ending and set **Ending** to its number. **Sign at start** places a segno or coda. **Jump at end** adds directions such as To Coda, D.S. al Coda or Fine. These marks guide the player on paper. Use **Loop bars** in the practice editor to repeat audio.
- **Label parts.** Choose **Section** for a verse or chorus. Choose **Add text** for rehearsal notes, or double-click blank paper to type there. Click any heading, cue or note to edit it in **Text**. Adjust point size, bold, italic or underline. Drag text, or nudge it with the arrow keys. Hold Shift for larger steps. **Auto position** restores placement above the music.
- **Control spacing.** Drag the line between two bars to redistribute their space. Set **Bar width** to change the weight of the selection relative to the rest of the line. Set **Bars per line** from 1 to 8. **Break after** starts a fresh line or page. The **Page** tab controls the gap between lines in millimetres, bar numbers, chord size and the bass or chord view.
- **Keep your work.** Changes save with the chart. Use **Save as** to keep an editable copy. Undo with ⌘Z. **Page → Reset print layout** restores the original arrangement. **Export PDF** and **Print** use the same pages. In the browser, choose A4 portrait and turn off browser headers and footers in the print dialog.

## Optional features

- **Expert** compares up to five local bass transcribers, including Tsumugi Bass v2 and CREPE Notes. Choose your usual isolation first, then select Expert. Click a marked note to review alternatives or loop that bar. See [installation and practice tips](docs/models.md#expert-and-cross-check).
- **Klangio Bass** is an optional online model. Add a separate API key via **Bassline → Klangio Account…**. A new upload can start a paid job. Review the [privacy details](SECURITY.md) before approving.
- **Mirelo Audio-to-MIDI** runs online. Connect your own key in **Bassline → Mirelo Account…** and choose **Mirelo 2.0 · online** under **Bass notes**. The app asks before uploading and shows a credit estimate before starting a paid job.
- **More local models** are available for separation, notes, beats and chords. See [model setup](docs/models.md).
- **Browser mode** runs locally. After setup, double-click `Bassline Browser.command` on your Mac. For a simpler offline editor, run `python3.12 browser/package.py` and open `Bassline.html`. The standalone version estimates notes from the mix.

See [privacy and security](SECURITY.md) for what stays on your device, what optional services receive and how to handle keys. [Development checks](docs/testing.md) cover the editor, audio engine and credential handling.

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

## App checks for 2.3.1

On 14 December 2026, all **87 Python tests** passed with the optional note models enabled, and all **13 browser suites** passed. The Mac build opened and imported the generated demo and exported a two-page PDF. The checks cover note and chord edits, print layout, saved charts, loop playback and credential handling. Cloud tests used simulated responses.

The native staff test missed a horizontal drag on its first run. Three consecutive reruns passed, including undo, resizing and looping across bars. See [how to run the checks](docs/testing.md).

## Credits

The bass separator uses [Open-Unmix UMX-HQ](https://zenodo.org/records/3370489) by Fabian-Robert Stöter and Antoine Liutkus ([license](engine/Open-Unmix-LICENSE.txt)). Music symbols use Leland glyphs by MuseScore BVBA ([SIL Open Font License](web/music-glyphs-OFL.txt)). The included Practice Groove example is synthesized by [the demo generator](setup/generate_demo.py).
