# Bassline

Turn a recording into an editable bass and chord chart on your Mac. Isolate the bass, drag notes on the staff, loop tricky bars with the recording, and print a rehearsal chart or export a PDF.

**Start with the included demo.** Drag across the bar numbers to loop a phrase. Switch on **Solo bass**, slow it down and edit what you hear. **Compare** lets you try another transcription on just those bars and keep the changes you like.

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

## Optional features

- **Mirelo Audio-to-MIDI** runs online. Connect your own key in **Bassline → Mirelo Account…** and choose **Mirelo 2.0 · online** under **Bass notes**. The app asks before uploading and shows a credit estimate before starting a paid job.
- **More local models** are available for separation, notes, beats and chords. See [model setup](docs/models.md).
- **Browser mode** runs locally. After setup, double-click `Bassline Browser.command` on your Mac. For a simpler offline editor, run `python3.12 browser/package.py` and open `Bassline.html`. The standalone version estimates notes from the mix.

See [privacy and security](SECURITY.md) for what stays on your device, what optional services receive and how to handle keys. [Development checks](docs/testing.md) cover the editor, audio engine and credential handling.

## Credits

The bass separator uses [Open-Unmix UMX-HQ](https://zenodo.org/records/3370489) by Fabian-Robert Stöter and Antoine Liutkus ([license](engine/Open-Unmix-LICENSE.txt)). Music symbols use Leland glyphs by MuseScore BVBA ([SIL Open Font License](web/music-glyphs-OFL.txt)). The included Practice Groove example is synthesized by [the demo generator](setup/generate_demo.py).
