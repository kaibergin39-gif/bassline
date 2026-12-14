# Privacy and security

## Local use

The default transcription, practice and PDF tools work offline after installation. Setup downloads packages and model files. The app is a local development build, signed on your Mac. Only run code and model installers you trust. Keep the project folder and its Python environment under your control.

- The Mac app saves charts in `~/Library/Application Support/app.bassline.editor`, remembers recording links in local app preferences and caches bass stems and Mirelo results in `~/Library/Caches/app.bassline.editor`. These local files can contain private music and notes.
- Exported charts omit recording paths and audio. They still include the score, practice log, cues and waveform overview. Check them before sharing. Imported charts require an explicit recording link.
- The browser stores its own charts and linked audio in IndexedDB. Use a private device and browser profile. Clearing site data can remove your work. The optional server binds to `127.0.0.1`, checks browser origin and session headers, and runs local engines only. Stop it with Control-C when done. Do not expose the port through a proxy or tunnel. A session token does not protect against other processes on the same Mac.

**Delete chart** removes the library entry and its preferences. The Mac app moves the chart to Trash and clears identifiable, unshared bass stems. It leaves files in place when ownership is uncertain, including older stems whose recording moved before Bassline tracked its cache keys. Mirelo and Klangio recovery data are shared by account and audio content. Chart deletion leaves those caches, credentials and provider-side data alone. The browser removes its own last audio copy in the same transaction as the chart.

## Optional online features

**Mirelo** uses a non-synchronizing macOS Keychain entry named `app.bassline.editor.mirelo`. The native account sheet verifies the key with Mirelo before storing it. The editor receives availability information. An approved worker gets the key through a pipe. The API client sends the bearer token only to `api.mirelo.ai`. The separate upload uses signed form fields. If you use the sheet’s Paste button, it clears the pasted key after a successful save if the clipboard is unchanged. Clipboard managers may retain copies.

- A new transcription uploads the isolated bass as a mono WAV after you confirm. **Compare** limits it to the selected bars. **Already isolated** uses the original audio in mono. Only use that setting for a bass-only file.
- The upload happens before the price estimate. Declining the estimate prevents a new paid job. Stopping after submission may still incur charges. See [Mirelo’s API documentation](https://mirelo.ai/api-docs.md) for storage, billing and retries.
- Bassline reuses matching local results and pending job references for up to 23 hours. Older files may remain on disk until accessed or cleared. With the app closed you can delete the cache, which also removes recovery information.
- **Remove Key** disconnects this Mac. To revoke access, [revoke the key at Mirelo](https://mirelo.ai/studio/api-keys). macOS may ask you to authorize a rebuilt app. Verify the app and key name before granting access.

**Klangio Bass** uses a separate non-syncing Keychain item under `app.bassline.editor.klangio`. The app passes a key through a private pipe after you approve an online transcription. A new job posts a mono WAV to `api.klang.io` and may incur charges immediately. Compare limits audio to the selected bars. Already isolated uses the original file in mono. The client rejects redirects and never automatically repeats a POST. It can reuse a matching job reference for up to 13 days. The local cache contains job IDs and timestamps with keyed filenames. Old references may remain until accessed or cleared. Removing a local key does not revoke it at the provider. See the [API dashboard](https://api-dashboard.klang.io/) for usage and key management.

**Optional OpenAI review** is disabled on normal launch. The `setup/Bassline AI Review.command` launcher accepts a session key through a hidden prompt and passes it through a pipe. The native app keeps it in memory until you quit. **Compare → AI review** sends up to eight bars and 30 seconds of original audio plus the selected notes, chords, tempo and key after confirmation. It requires compatible API access and may incur charges.

## Reporting problems

Never post credentials, private audio or unredacted diagnostic files. If a key might have leaked, revoke it at the provider before investigating. For sensitive issues use a private report to the repository owner, with a description and a minimal example using generated audio.
