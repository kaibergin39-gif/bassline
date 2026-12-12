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
