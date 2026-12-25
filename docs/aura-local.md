# Aura on Windows

Aura is a modified fork of [OpenSky](https://github.com/saadkamal/opensky). It keeps the MIT licence and upstream attribution, uses its own `Aura` profile and has no update channel. It adds a Windows local guide and font workflow, Spotify song playback, a reviewed OpenCode handoff, manual ChatGPT reports, local-only operation, opt-in history and an emergency stop shortcut. Skydive parity is not claimed.

This page covers setup, commands, limits and verification for the additions. For the rest of the app, see [PRODUCT.md](../PRODUCT.md) and [SECURITY.md](../SECURITY.md).

## Run and build

Use Node.js 24 and npm.

```powershell
node scripts/check-lockfile.js
npm ci --ignore-scripts
npm run check
npm run audit:deps
```

Start from source:

```powershell
# Normal profile: %APPDATA%\Aura
npm start

# Local-only profile: %APPDATA%\Aura Local
npm start -- . --local-only
```

The first `start.js` argument is the Electron entry, so pass `.` before `--local-only`. `scripts/start.js` builds the Windows UIA helper if needed. To build it explicitly:

```powershell
node scripts/windows-helper.js
```

Package the unpacked Windows x64 app separately, preserving any existing `dist/`, `dist-arrow/` and `.git-rewrite/` folders:

```powershell
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
node node_modules/electron-builder/cli.js --win --x64 --dir `
  --config.appId=app.aura.desktop.dev `
  --config.directories.output=dist/aura-local --publish never
```

`npm run pack` first runs `npm run servers`, which needs CMake to rebuild native servers. The Electron Builder command above uses existing Whisper and llama binaries in `vendor/`. On this machine those binaries matched the previous Windows package. Verify and start the unpacked build:

```powershell
node scripts/verify-package.js dist/aura-local/win-unpacked/resources v0.9.11
.\dist\aura-local\win-unpacked\Aura.exe --local-only
```

Package and helper builds are unsigned development artifacts. No installer, release, signing or publishing is performed here.

## Local-only profile

`--local-only` is Windows-only and uses `%APPDATA%\Aura Local` (or `<user-data-dir>\Aura Local`). It never imports the normal `Aura` profile. In this profile:

- Provider connections, model requests, updates, automatic listening, microphone auto-start and developer/OpenCode requests are rejected.
- The shortcut, permissions, voice toggle, language and local commands remain available.
- The bar stays local for `scroll`, `shot`, `open`, `label`, `show numbers`, workflows and font commands that the existing app supports locally.
- Spotify song playback (`Go Spotify and play …` or `Play … on Spotify`) is refused before any review or launch.
- Manual ChatGPT handoffs (`manual reply:` and `transfer task:`) only produce a local report. Nothing is sent to ChatGPT or OpenCode.

Two processes for the same profile share the single-instance lock. A local-only launch cannot forward its request to an existing normal instance.

## If Aura says “Paused”

Aura asks Windows to return the keyboard to your app while the bar still has focus. If Windows refuses or another app takes focus, click inside the app you want to use, then choose **Carry on** if offered. With a specific screen selected, move the whole window onto that screen first. If Windows still can’t confirm the window, Aura ends the request. Check what happened before asking again. A workflow, a failed font handoff or a command at the pointer requires a fresh request after a focus failure.

Choose **Stop** or press Escape in the window selection notice to cancel. For a font change, start again with `Where is the font size?` so Aura checks the field before you request a new value.

## Font guide and change

Open an app with one visible, enabled, writable numeric control named `Font size` (case-insensitive, trailing colon ignored) that exposes UI Automation `ValuePattern`. Keep it in the foreground. Then type or say:

1. `Where is the font size?` or `Show me where to change the font.`
   Aura reads the value on this computer, marks the control for 7 seconds and keeps a 30-second selection reference in memory. Nothing is sent to a model.
2. `Set it to 14.`
   Aura checks the foreground window, process, control identity, value, screen bounds and selection lifetime again, then writes `14` through `ValuePattern` and reads the value back. A failed or different readback is reported and never retried.
3. `Wait, make that 16.`
   The correction supersedes a pending write only while the same selection is valid.
4. `Stop.`
   Clears the selection, pending input, overlay and any review.

If **Ask before** is **Every click and keystroke**, a separate review appears for the exact font value. A review is consumed only by its own click or approval shortcut, and extra input, takeover or a changed window cancels the write. Manual changes to the value end the selection before another write.

`What is the font size?` reads the current value without selecting it. To take a short break after a guide or change, use `pause font`. With the same window in front, `resume font` verifies the field and marks it again. It keeps the original 30-second deadline. You must request each change separately. A write attempted while paused discards the selection. Resume never restores approvals.

Only values `1`–`200` are accepted. The helper refuses ambiguous, read-only, password or offscreen controls, a different foreground window, or a field that moves during dispatch. Apps without a uniquely named `Font size` `ValuePattern` control (including canvases, custom menus and many web views) are unsupported. A value read back from the control confirms the field’s contents; the app may still require a manual step to apply the formatting to a document.

## Spotify song

On Windows, type or say a complete English request such as `Go Spotify and play Vibe Venuma song.` or `Play Vibe Venuma on Spotify.` Aura recognizes it locally, before general model navigation and Gemini Live tool calls.

A separate review shows the exact title Spotify will receive and whose account history may include it. Approve it with the review’s own click or approval shortcut. Voice cannot answer this review. Stop, Escape, extra input, takeover, a changed foreground window or a changed target cancels it. Cancellation, refusal or failure leaves playback unchanged and never retries automatically.

After approval, Aura launches the fixed Microsoft Store Spotify application ID and checks all of these in one foreground Spotify window:

1. The process is the signed `SpotifyAB.SpotifyMusic_zpdnekdrzrea0` package and the search box shows the exact current query.
2. The `Search results` grid contains exactly one matching song row with its song-specific options cell and visible Play button. Same-name playlists, albums and generic top results are refused.
3. Play was invoked once, and the `Now playing` bar shows the exact title with a Pause control.

If Spotify pauses later, Aura leaves it alone. Song titles are not sent through Explorer, a shell, command-line arguments, history or model tools. `--local-only` and One window only refuse playback. This path depends on the English Microsoft Store Spotify app and its observed accessibility structure; other app versions, locales and standalone Spotify installs remain unverified.

## Local voice

In the local-only profile, enable **Settings → Voice → Voice**. Auto-listen stays off. Press the microphone in the bar to start listening; press Stop or say `Stop` to stop.

Local speech runs through the packaged Whisper server on loopback, starts only after an explicit press, and requests `capture: false` from the renderer. It creates no provider client, takes no screenshots and only passes final transcripts to the local font/Stop handler. Unsupported speech gets a local reply asking for a font command or Stop. A new utterance interrupts pending local input immediately; the final transcript is checked again before any font write.

`npm run test:whisper -- dist/aura-local/win-unpacked/resources/whisper` exercises both packaged Whisper servers with synthetic/public audio. `.\scripts\windows-speech.ps1` uses the installed Microsoft Zira Desktop voice to synthesize the four font journey commands in memory. It tests the speech detector, packaged loopback transcription and command parser without opening the microphone or sending desktop input. The parser accepts both `Wait, make that 16` and Whisper’s `Wait. Make that 16`.

## Developer handoff and ChatGPT reports

Typed commands from the bar:

| Command | What it does |
| --- | --- |
| `developer review: <task>` | Shows a separate review, then sends one copied file and the task to OpenCode in a disposable folder. Read-only by policy. |
| `developer edit: <task>` | Same, but OpenCode may propose an edit to the copied file. The original is never changed and no patch is applied automatically. |
| `transfer task: <task>` | Opens a folder picker and builds a manual OpenCode transfer report with that task and folder. |
| `manual reply: <text>` | Builds a manual ChatGPT reply report locally. |
| `prepare report` | Shows the current report again while it is still current. |
| `Copy report` button | Copies the current report once; stale or forged IDs are ignored. |

OpenCode use is fixed to the native CLI at `%APPDATA%\npm\node_modules\@opencode\cli\bin\opencode.exe`, version `2.6.6`, model `openai/gpt-6.3-astra`, with a new standalone titled session. The child gets an allowlisted environment (no provider keys or inherited session), explicit working directory and shell disabled. The generated config disables sharing, snapshots, formatters, LSP and policies outside the allowed provider/tool resources, and the agent permissions allow only reads of the copied file plus `task.txt` (and edits to the copy in edit mode). Aura independently validates JSON rows, session identity, terminal completion, tool destinations, patch headers, staged files and cleanup.

**Limits.** OpenCode can still inherit machine/global/parent OpenCode configuration or plugins. The generated project config and Aura's local validation narrow the task but are not an operating-system sandbox. Your OpenCode account sends the task and file to the configured OpenAI provider; usage may cost money and OpenCode can retain the session. Do not use this for secrets or source outside the reviewed copy. A manual report is only clipboard text; Aura does not submit it to ChatGPT.

The live CLI was exercised earlier against `openai/gpt-6.3-astra` with one read-only checklist task and one disposable edit task. Both passed, and those sessions were not resubmitted. The later stricter completion/tool checks are covered by synthetic tests; a fresh paid live run was not repeated.

## Emergency stop shortcut

While Aura is running on Windows, the independent emergency shortcut defaults to `Control+Shift+F12` and triggers the same Stop cleanup as the bar. It is registered separately from the open shortcut and from `Ctrl+Shift+F8` approval.

Type `stop shortcut` in the bar to see the current key (`Emergency stop: …` or `Not set`). Type `stop shortcut Control+Shift+F10` to choose another valid shortcut. Approval `Ctrl+Shift+F8`, incomplete keys and conflicting registrations are rejected; a conflict or failed save keeps the previous shortcut.

The packaged check temporarily registers `Control+Shift+F23` in a separate process, verifies that the conflict leaves the previous shortcut intact, releases it, then changes the shortcut and restores the default. Physical key delivery from another app remains unverified.

## History and checkpoints

Type `history on` to opt in. Aura saves at most 20 category/time summaries in `preferences.json` after completed local font changes, manual ChatGPT replies, manual OpenCode transfers and verified OpenCode rounds. Summaries never contain prompts, file paths, approvals, model replies, screenshots or actions, and are never replayed.

- `task history` shows summaries.
- `export history` shows a report with **Copy report**.
- `history off` stops new summaries and removes saved summaries.
- `forget history` removes all saved summaries and disables saving.
- `clear history` removes summaries without changing the on/off setting.

History is off by default. Interrupted, failed, cancelled or unchanged font requests create no summary. A paused font task lives only in memory and expires independently of history. Saved summaries cannot resume work across restarts.

## Limitations and verification

Run the local checks from PowerShell at the project root. The packaged check uses a disposable profile and expects the default English UI and a free default emergency shortcut.

```powershell
.\scripts\windows-isolated.ps1 smoke
.\scripts\windows-isolated.ps1 smoke 1
.\scripts\windows-package.ps1
.\scripts\windows-package.ps1 -Normal
.\scripts\windows-package.ps1 -Normal -SpotifyReview
.\scripts\windows-package.ps1 -SpotifyReview
.\scripts\windows-speech.ps1
npm run bench:desktop
```

The packaged test defaults to local-only. `-Normal` creates a disposable onboarded profile with no provider credentials and automatic listening off. It opens and closes Settings and runs local commands. `-Baseline` checks only startup, Settings and a local label for older builds. `-SpotifyReview` alone checks the exact review and cancellation in a disposable normal profile; with local-only it checks refusal. It never invokes Allow. Use `-Exe "$env:LOCALAPPDATA\Programs\aura\Aura.exe"` to check that installation. Quit your regular Aura before checking shortcut registration.

The following optional tests open disposable windows on the active desktop and require foreground focus. Run each separately in a dedicated test session. The Chrome check uses a new profile and a local editor page with a rendered-size readout. If the test window loses focus, the run can stop before input.

```powershell
node scripts/windows-font.js
.\scripts\windows-package.ps1 -Normal -Fixture
.\scripts\windows-package.ps1 -Normal -Chrome
```

Verified on this checkout:

- Lockfile, isolated install, dependency audit and Node 24 checks. [Development checkpoint](../AURA_PROGRESS.md) records the current totals (1,588 passed, 0 failed, 3 skipped).
- Isolated Electron smoke passed at 100% and system 125% scaling, including real bar/overlay IPC with simulated UIA, movement, pause, resume, correction and Stop. One 125% run measured 16.9 ms median and 29.0 ms p95 from submit to overlay DOM over 20 warm samples.
- The native [WinForms fixture](../scripts/windows-font.js) passed once with movement, two changes (11 → 14 → 16), the decoy unchanged at 99 and refusal after duplication. The 20 synthetic desktop scenarios also passed with no wrong actions or false pauses.
- Packaged launch, manual report, Copy report visibility, shortcut conflict and replacement, opt-in history and deletion, and graceful shutdown passed. The installed normal-mode check took 713 ms to the accessible bar and measured 124.8 MiB main-process working set and 0% of one CPU over a two-second sample.
- With disposable normal profiles, the installed app read `11`, set `14`, corrected to `16`, stopped and refused `18` in both WinForms and Chrome. Both targets recorded exactly two edits and an unchanged second field at `99`. Chrome also confirmed the sample text rendered at `16px`.
- The installed Spotify check showed the exact `Search and play on Spotify?` review, the song title and **Allow**/**Cancel**, then cancelled cleanly. The same request was refused in local-only mode. An authorized source-adapter test reached real Spotify and verified search, the exact song result, one Play invocation and the `Now playing` title with Pause; the playback was independently observed later paused at 0:05 of 2:34.
- `node scripts/verify-package.js dist/aura-local/win-unpacked/resources v0.9.11` passed on the rebuilt package and the installed resources matched all 84 packaged files.
- Both packaged Whisper servers passed with synthetic and public audio, including restart and force-quit cleanup. The four synthetic font journey phrases were recognized and parsed correctly. The llama server launched and refused a missing model; no model inference was run.
- Mocked Windows UIA helper flows for font guide/change/correction/Stop, Spotify parsing, stop routing, target checks and review cancellation, review consumption, takeover, cancellation, stale selections, readback failures and offline voice history.
- Emergency shortcut validation, conflict/save rollback and simulated Windows key delivery via the typed command harness.
- OpenCode policy/staging/event rejection tests and the two earlier live sessions noted above.

Not verified or still limited:

- A physical click approving the packaged Spotify review. Only preview/cancellation and the authorized source-adapter playback were exercised; a real user click or key is still required for the whole UI approval path.
- Continuous Spotify playback after the observed pause at 0:05, other Spotify versions or locales, and standalone Spotify installs.
- Windows can still refuse initial focus for a test window. Formatting in other editors and Notepad typing/readback remain unverified.
- Physical mixed-DPI scaling. Forcing Electron to 150% on this 125% Windows desktop reported 1280 × 720 pixels for a 1920 × 1080 display. Aura stopped at `Display changed. Ask again.` during setup. Use system scaling for normal operation.
- A live physical microphone and spoken local-voice session.
- A real global emergency-shortcut keypress delivered while another app is active.
- A newer paid OpenCode live run under the stricter completion schema.
- CMake-based native server rebuild (`npm run pack`), code signing, installers and release publishing.
- Behavioral parity with ChatGPT Skydive.
