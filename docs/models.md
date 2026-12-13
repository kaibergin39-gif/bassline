# Choosing models

**Quick** uses Open-Unmix HQ and the built-in note, timing and chord algorithms. **Studio** and **Maximum** select from installed local engines. Check the four menus to see what the preset picked. You can override any menu.

The note engine listens to the isolated bass. Timing and chords use the original mix. For a tricky passage, choose a loop and **Compare**. Try sixteenth notes for fast fills.

## Optional local downloads

Run only the commands you want from the project folder after the [base installation](../README.md). Each optional pack has its own dependencies, resource requirements and upstream terms. Some downloads are large. After setup use **Model availability → Refresh status** or reopen the app.

| Task | Command |
| --- | --- |
| [HTDemucs and BS-RoFormer SW via MLX](https://huggingface.co/ssmall256/mlx-audio-separator) | `.venv/bin/python3 setup/install_separators.py` |
| [Spotify Basic Pitch](https://github.com/spotify/basic-pitch) | `.venv/bin/python3 setup/install_notes.py basicpitch` |
| [FiloBass](https://huggingface.co/xavriley/midi-transcription-models) | `.venv/bin/python3 setup/install_notes.py filobass` |
| [Beat This!](https://github.com/CPJKU/beat_this) | `.venv/bin/python3 setup/install_structure.py beatthis` |
| [ChordMini](https://github.com/ptnghia-j/ChordMini) | `.venv/bin/python3 setup/install_structure.py chordmini` |

For **MuScriptor Medium**, review the terms at [the model page](https://huggingface.co/MuScriptor/muscriptor-medium). If eligible, download `model.safetensors` and run `setup/Install MuScriptor Medium.command`. The installer verifies the checkpoint and tests it on generated tones.

For **Mirelo Audio-to-MIDI**, choose the separator or preset first and then select the online note engine. This service is separate from the local MuScriptor model. Read [privacy and billing details](../SECURITY.md) before uploading.

### Expert and Cross-check

Choose **Studio** or **Maximum** to pick an isolation method. **Expert** then switches just the bass notes, keeping that isolation, beat and chord setup. For fills choose **Sixteenths**. **Compare** on a short loop is a good way to hear alternatives before changing an existing chart.

- **Tsumugi Bass v2** runs the bass-specific model on the isolated recording. Try this first for a single reading. The worker verifies the [Tsumugi inference source](https://github.com/anime-song/tsumugi) and [weights](https://huggingface.co/anime-song/instrument_agnostic_amt) locally.
- **CREPE Notes** uses [CREPE Notes](https://github.com/xavriley/crepe_notes) with [torchcrepe Tiny](https://github.com/maxrmorrison/torchcrepe). It analyzes the part an octave up to capture low B, then restores sounding pitch. Bassline detects repeated attacks separately. The optional madmom splitter is disabled and its legacy dependency is intentionally omitted. The isolated runtime can report that omission during a dependency check. This configuration differs from the original research model.
- **Cross-check** uses Bassline and Basic Pitch. When FiloBass is installed a proposed attack needs FiloBass and at least one other matching reading. This reduces extra attacks.
- **Expert** adds Tsumugi and CREPE Notes to Bassline, plus Basic Pitch and FiloBass when installed. On a five-model setup, it keeps a Tsumugi note if at least one other model agrees, or a note all four other models agree on. It favors Tsumugi for duration. Without both optional supporting models it requires Tsumugi and at least one match. No preset sends audio online.

Select a marked note to see the vote counts, choose an alternate pitch or duration, or **Loop bar** to hear the part. **No attack** removes that note start. Green marks strong agreement, gold flags a reading to check and red flags a pitch supported by half the models or fewer. Agreement indicators can still be wrong. They stay out of print. Use **Confirm** to clear a review mark or ⌘Z to undo an edit.

To install the two local Expert packs, run **setup/Install Expert Models.command** using Python 3.12 on an Apple Silicon Mac. Allow about 2 GB for private environments. For all five readings also install Basic Pitch and FiloBass. After installation, choose **Transcribe again → Model availability → Refresh status**. The local browser launcher supports these engines. Opening the standalone HTML uses the offline editor’s built-in draft.

### Optional MuScriptor Large

Sign in on [MuScriptor Large](https://huggingface.co/MuScriptor/muscriptor-large). Review its non-commercial terms, music rights requirements and sharing of account information. If eligible, accept and download the 5.47 GB model.safetensors. Open **setup/Install MuScriptor Large.command** and choose the downloaded file. The installer checks the file size and SHA-256 digest and runs an offline test before activating it. Medium stays installed separately. Refresh model availability and select **MuScriptor Large** under **Bass notes**.

### Optional Klangio Bass on Mac

1. Open **Bassline → Klangio Account…** and use your own key from the [API dashboard](https://api-dashboard.klang.io/). Saving the key uses a local, non-syncing Keychain entry. A transcription tests API access. The API plan is separate from the web app.
2. Select **Klangio Bass · online** under **Bass notes**. Choose more than five seconds and at most 15 minutes. A native prompt shows the duration and recording. **Compare** sends just the selected bars. **Already isolated** sends the original audio in mono.
3. Approve only if you intend to use the service. A new upload can immediately incur charges, including if you stop waiting. Trial access may return a limited result. Matching requests try to retrieve the saved job for up to 13 days. Check API usage before trying again after an interrupted request. The app maps unquantized MIDI to your existing grid. See [Klangio’s API workflow](https://api-docs.klang.io/docs/jobs/transcription-requests).
