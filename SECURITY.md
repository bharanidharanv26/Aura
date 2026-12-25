# Security and privacy

[Report a vulnerability privately on GitHub](https://github.com/saadkamal/opensky/security/advisories/new). Include the version, your desktop setup, steps to reproduce the problem with sample data and the likely impact. Keep keys, recordings, personal screenshots and exploit details out of public issues. Security fixes target the latest release.

Use that channel for suspected approval bypasses, unintended data sharing, exposed credentials or compromised downloads. If a key was exposed, revoke it at the provider. Never send the key in a report. The [maintainer](GOVERNANCE.md) will follow up privately, verify the affected versions and coordinate a fix and disclosure with the reporter. Please wait for coordinated disclosure before publishing details.

## Reviewing contributions

Review the latest diff, including tests, generated files, workflow changes and instructions for coding agents. A passing build is only part of the evidence. Ask for a regression test that exercises the failure as well as the successful path.

| If a change touches… | Check before merging |
| --- | --- |
| Clicks, typing or replay | Stop during a wait, change focus and replace the target. No later input should reach the desktop. See [input tests](test/input-guard.test.js) and [workflow tests](test/workflows.test.js). |
| Renderer or approval | Keep sandboxing and context isolation. The command bar cannot approve its own actions, and a broken preview must cancel. See [preload tests](test/preload.test.js) and [Electron smoke checks](scripts/smoke-controls.js). |
| Providers or capture | Document what leaves the computer and when sharing ends. Check credential isolation, redirects, cancellation and cleanup using synthetic data. See [provider tests](test/provider-environment.test.js) and [gateway tests](test/custom-gateway.test.js). |
| Windows local additions | Keep the separate `Aura Local` profile denied all provider, update, developer and automatic listening paths. Keep the font helper limited to one named `ValuePattern` control with foreground, identity, review and readback checks. Keep Spotify limited to a complete English request, manual review, the verified Store package and foreground window, one exact song row, a single Play invocation and readback of the title and Pause control with no replay. Keep OpenCode on the fixed CLI, manual review, default-deny policy, event validation, unchanged-original check and cleanup. Test refusal, cancellation and cleanup as well as success. See [typed command tests](test/typed-command.test.js), [font tests](test/font.test.js), [Windows control tests](test/windows-controls.test.js) and [developer tests](test/developer.test.js). |
| Dependencies, CI or releases | Explain new code and permissions. Inspect install hooks, scripts and lockfile changes. Preserve [update verification](test/updates.test.js) and [packaged file checks](test/verify-sources.test.js). |

Before approving a fork’s workflow, inspect what will run. Use read-only permissions and disposable runners for untrusted code. Keep signing and publishing separate. Pin actions to full commit SHAs. Never run PR code in a privileged workflow or give it secrets. See [GitHub’s secure use guide](https://docs.github.com/en/actions/reference/security/secure-use).

## Before you let Aura act

Aura can click and type in apps with your desktop permissions. A model can misread a request, pick the wrong window or follow malicious instructions on a page. Aura uses local approval checks for model actions. The app can’t determine every consequence of a shortcut or click. Keep private windows closed, watch each action and use a separate desktop with sample data when testing.

**Press Stop in the bar or tray to end the session.** You can use the tray even when the bar is hidden. Stop cancels pending work. It can’t undo a click or keystroke that already reached an app. On Omarchy, set up the [stop shortcut](docs/linux.md) before testing. On Windows, an independent emergency shortcut defaults to <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>F12</kbd> and runs the same Stop cleanup; `stop shortcut` in the bar reports or changes it. The Windows `--local-only` profile runs with no provider, updates or automatic listening. See [Aura on Windows](docs/aura-local.md).

## What leaves your computer?

| Connection | What gets sent and where |
| --- | --- |
| Built-in commands | No model call. Screenshots replace the clipboard contents. Recordings go to local files. Clipboard managers and sync services may keep copies. Stop any live session first if you want to end sharing. |
| Font guide and change (Windows) | No model call. The packaged helper reads and writes one named `Font size` control through Windows UI Automation. The selection and display value stay in memory; nothing is logged, saved or sent. |
| Spotify song (Windows) | No model call. After a separate manual review, the title goes into the installed Microsoft Store Spotify app’s own search box and Spotify plays the matching song. Aura checks the Store package, foreground window, search query, exact song row, Play button, `Now playing` title and Pause control through Windows UI Automation. The title is not sent to your shell, Explorer, command-line arguments, task history or model tools. Spotify may keep the search and playback in your account’s listening history. |
| Local-only profile (`--local-only`) | No provider, update, developer or automatic listening request. The separate `Aura Local` profile never reads the normal profile. Local voice uses only the bundled Whisper server on loopback, asks for no screen capture and saves no audio; final transcripts can only guide or change a font size or stop. Unsupported speech is answered locally. |
| OpenCode handoff (`developer review` / `developer edit`) | After a separate manual review, the fixed local OpenCode CLI at `%APPDATA%\npm\node_modules\@opencode\cli` sends the task, a copy of the selected file and the new session title `AURA <id>` to the OpenAI provider configured in your OpenCode account. OpenCode may retain the session and usage may cost money. The original file is not used as the working copy, and Aura does not pass its own provider keys or an inherited OpenCode session. |
| Ollama or MonstarX Studio | Text and screenshots go to the selected local vision server. For speech, Whisper receives command audio on this computer. An exact built-in transcript runs locally without a vision call. Whisper can mishear commands. |
| MiniCPM Live | While listening, one second of audio and a screen image at a time go to Studio’s local MiniCPM server. Replies are text only. The server writes temporary media on disk. A crash or forced exit may leave files behind. |
| ChatGPT via Codex | Prompts and selected screenshots go to ChatGPT through a local Codex process. While **Settings → Voice → Turn speech into text on this computer** is on, microphone audio stays here. It’s on by default in the macOS and Windows apps. While it’s off, voice clips go to ChatGPT if the model accepts audio. On Linux it starts off. Choosing **Turn on microphone** during setup with [local Whisper](docs/local.md#using-whisper-with-a-chatgpt-subscription) turns local transcription on. Updating the app preserves your choice. The same page shows who hears you. With local transcription, exact navigation and screenshot commands run locally. Other spoken requests send the transcript and a screenshot to ChatGPT. If Whisper fails, voice stops. Aura uses a temporary thread with a desktop tool. For identical screenshots, Aura usually sends an unchanged-screen note with the action result and any enabled control hints. If the screen changed and the next request only waits, Aura sends the settled image once more even if it is identical. This can add one image to the model input per screen change. Codex manages sign-in and may keep local logs or apply its own policies. |
| Private on this computer | Nothing. Whisper and the Qwen3-VL model both run here. The one-time model download comes from [Hugging Face](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF), which receives your IP address. |
| Manual reports and copied reports | Nothing leaves Aura until you press **Copy report**. The current report stays in the main process only; copying writes plain text to the Windows clipboard once, where clipboard history, managers or sync tools may keep it. Aura never submits a manual report to ChatGPT or OpenCode. |
| History (only after `history on`) | Nothing leaves the computer. Aura stores at most 20 time-and-category summaries in the profile’s `preferences.json` and never replays or sends them. |
| OpenAI API | Whisper transcribes speech on this computer. For model requests, OpenAI receives your text, recent conversation, tool results and a current screenshot. Requests ask OpenAI not to store the response. Exact built-in commands bypass OpenAI. |
| OpenAI Realtime | OpenAI receives microphone audio while Aura is listening, plus prompts and selected screen images. |
| GPT-Live 1.2 · GPT-6.1 Terra (Windows) | Selecting this pair saves `gpt-live-1.2` in the existing OpenAI live model slot. Each manual start sends a WebRTC offer to `https://api.openai.com/v1/live/sessions`. The key stays in the main process. OpenAI receives connection metadata, microphone audio and H.264 video of the selected monitor, even during silence. The session can incur charges on startup. No camera or system audio is requested. Local Whisper also transcribes microphone audio. The spoken conversation has no desktop tools. A task needs a final addressed transcript and a separate manual confirmation. Both outgoing tracks and playback are muted during tasks and their reviews. For model tasks and typed requests, the existing OpenAI Responses connection uses Terra with task text, recent task history, instructions, screenshots, tool results and any enabled control hints. Earlier media may remain in the live conversation. Stop closes the peer and cancels outstanding work. |
| Google AI Studio without Live | Whisper transcribes speech on this computer. For model requests, Google receives your text, recent conversation, tool results and a current screenshot. On the free plan, Google may use what you send to improve its products. |
| [OpenAI-compatible API](#custom-gateways) | The server you choose receives your prompt or transcript, custom instructions, recent conversation, tool results and current screenshots. Whisper processes microphone audio locally. Exact built-in commands bypass the server. |
| Vercel AI Gateway | The model list comes from Vercel’s public catalog without credentials. Whisper transcribes speech on this computer. For model requests, Vercel and the selected upstream provider receive your text, recent conversation, tool results and a current screenshot. Exact built-in commands bypass the gateway. |
| DeepSeek API | Whisper transcribes speech on this computer. For model requests, DeepSeek receives your text, recent conversation, tool results and a current screenshot. If a desktop call lacks a list of one to eight actions, Aura can resend that same view once to DeepSeek to request a correction. Your key is used to list models. Exact built-in commands bypass DeepSeek. |
| OpenRouter API | OpenRouter and the providers it routes to receive text and screenshots. On macOS and Windows, Whisper transcribes speech on this computer. On Linux, they also receive voice clips if the model accepts audio. Aura uses OpenRouter’s public catalog to list models. |
| TrustedRouter API | Aura uses TrustedRouter’s public model catalog without credentials. For model requests, TrustedRouter and the model provider receive your prompt or transcript, custom instructions, recent conversation, tool results and current screenshots. Whisper transcribes microphone audio on this computer. Exact built-in commands bypass the gateway. |
| Gemini Live · Google AI Studio | Google receives your microphone audio and updates from your selected screen throughout a listening session. |
| Gemini Live · OpenRouter | OpenRouter and Google receive the same kinds of audio and screen updates. |

### Custom gateways

Only connect to a server you trust to see your screen and suggest desktop actions. Use HTTPS for remote servers. HTTP works on `localhost`, `127.0.0.1` and `[::1]`. Since 0.9.0, HTTP also works for private network addresses (10.x, 172.16–31.x, 192.168.x, `.local` and IPv6 local addresses). Aura warns you first, because others on a shared network could read your screenshots and key.

**When you connect a server in setup**, Aura asks for its model list. On a loopback address, a private IP or a `.local` address, browsing the list sends no picture. Only the model you choose receives a tiny two-color test picture when you press **Continue** or switch models in **More models**. On other addresses, Aura tests up to four models when it fetches the list. If you type a model name, Aura tests that model alone. It doesn’t send your screen until you ask for something.

 Aura rejects redirects, credentials in the URL, query strings and fragments. The URL is stored in plain text, so keep secrets out of the path too.

Enter a key when you connect your server, if it needs one, or set both `AURA_CUSTOM_BASE_URL` and `AURA_CUSTOM_API_KEY` before starting Aura. The environment key takes precedence only at the matching API root. Aura never borrows a key from another provider. Changing the host, port, scheme or path clears the previous saved key and turns off automatic listening. A trailing slash makes no difference.

### Local connections

The macOS and Windows apps include a Whisper server. It starts when you first use voice, listens only on IPv4 loopback at a random port and secret path, and exits with Aura. It needs no network access and doesn't save your audio. The local vision server in those versions works the same way. It starts only if you choose **Keep it on this Mac** or **this PC**, and has no web page, no tools and no access to your files beyond the model.

Use [trusted local servers](docs/local.md). Disable Ollama cloud features and Studio network sharing for offline use. Aura restricts these requests to IPv4 loopback, rejects redirects and checks model metadata. The checks can catch a wrong server or model. They can’t authenticate another program running under your account. Keep other users and untrusted software away from the ports. The initial model and server downloads require internet access.

### While Gemini Live is listening

**Sharing continues through silence.** A private notification or someone talking nearby can become part of the session. Aura samples your selected screen at up to one frame per second and sends extra images with typed commands and the results of actions. In text-only mode, it sends images on demand.

On Windows, the bar uses the current monitor track, playback count and sample time to decide whether to wait briefly for a newer frame. It keeps no extra image. Stop cancels the wait and releases the track. After waiting, Aura checks for cancellation and verifies the same track is still live and unmuted before drawing.

### Browser commands

[Browser commands](docs/browser.md) open one HTTPS origin in a separate, sandboxed Chromium window. The command goes directly from the bar to Aura. Opening a site contacts it, including the address path and query. Sites can see and act on text immediately. Keep sensitive information out of addresses, commands and pages. Stop any screen sharing before typing confidential information. A visible page can appear in later screenshots.

Aura ends its live session when you submit one of these commands. The [CLI](docs/cli.md) rejects these commands locally, even during an existing conversation. The window uses a fresh in-memory session with no preload or access to your regular browser profile. It blocks cross-origin requests, embedded pages, popups, downloads and permission prompts. Some sites won’t work. Close the window to discard the session. Stop cancels pending work and leaves the window open.

Aura uses Chromium’s debugger inside the app, without opening a debugging port. A fixed script in an isolated world waits briefly for a single named control to settle. You can narrow a search to one named row or group. When a modal dialog is open, controls behind it are unavailable. Only the names needed for the search, including any requested option label, enter this script before approval. Replacement text waits until you approve.

Each click, text replacement or drop-down selection asks for approval by hand, even if you reduced other prompts. The site, control and any group appear with the exact text or option, or a local preview for clicks. No model can approve a step. Aura checks selection and toggle states locally without returning field values or lists of options to the bar. A site controls its labels and can respond immediately to an action. Check the site and what happened before continuing. No action repeats automatically.

### Local-only profile and local voice

Launching `Aura.exe` with `--local-only` on Windows selects the separate `%APPDATA%\Aura Local` profile (or `<user-data-dir>\Aura Local`). Aura refuses that folder if it is a symbolic link, opens the single-instance lock in that profile only and never forwards a local-only launch to a normal instance or the reverse. It never imports the normal `Aura` profile’s settings, keys, connector, models, workflows or history. Provider connections, model requests, `developer review`/`developer edit`, update checks and auto-listen are disabled. Built-in local commands, window controls, font commands, manual reports and the history commands remain available. See [Aura on Windows](docs/aura-local.md).

Voice in this profile is off by default. Turning it on in Settings enables only manual start from the microphone button; neither opening the bar nor launching or logging in starts listening. Aura requests `capture: false` from the renderer and creates no provider client. Audio goes only to the bundled Whisper server on IPv4 loopback at a random port and secret path, and is not saved. Only a fresh final transcript that matches a font command or `Stop` can act. Other speech gets a local reply and never reaches a model, provider or developer tool. A new local utterance interrupts pending input before transcription has words; a late, cancelled or stale transcript cannot act.

### Recovering from a focus pause (Windows)

The window selection notice offers one manual attempt to resume a saved request. Aura requests the transfer while the bar still owns the foreground. A refused transfer cannot redirect keys to the next window. Aura checks the window handle, foreground ownership, input counts and bar focus again before a local keyboard shortcut after handoff and before a resumed shortcut. Voice handoffs also verify the original window. A missing or changed target ends the attempt. Stop and Escape in the notice discard the request, including queued retries. A failed font handoff cannot become a model prompt through **Carry on**. Workflows and commands at the pointer require a new instruction after a focus failure, including short follow-ups to a scroll. The focus check grants no approval and saves no window details to disk.

### Font size control (Windows)

The packaged UI Automation helper can find one visible, enabled, writable control named `Font size` (case-insensitive, trailing colon ignored) that exposes `ValuePattern`. It refuses ambiguous matches, read-only, password or offscreen controls, values outside whole numbers `1` to `200`, changed window/process/control identity, moved screen bounds, or a value changed by hand. `Where is the font size?` marks the control for 7 seconds and keeps the selection in memory for 30 seconds; `Set it to 14` or `Wait, make that 16` checks the foreground window, focus, input activity, bounds, value and selection lifetime again before writing through `ValuePattern`, then reads the value back and reports success only on an exact match. A failed or differing readback is reported without a retry.

When **Ask before** is **Every click and keystroke**, a separate manual review shows the before value and exact target size. It requires a click or approval shortcut reported by the review and one corresponding Windows input count. Missing or extra input cancels the write. Aura rechecks the window, focus, value, bounds and lifetime before dispatch. A new utterance interrupts pending input. Stop, a failed foreground check, ambiguity or an observed manual value change discards the selection. Only verified changes can add a category/time summary. The value and selection are never logged, saved or included in model input, workflows, history or reports.

`pause font` retains only the existing in-memory reference and prevents writes. `resume font` must match that paused window, process, control identity and value within the original 30 seconds. It only marks the field and reports the current value. No approval, proposed size or pending action is restored. An attempted write while paused, a failed check, expiry, Stop or closing Aura discards the reference.

### OpenCode handoff and manual reports

`developer review: <task>` and `developer edit: <task>` are typed bar commands only. Aura accepts a single regular, non-symlink `.md`, `.txt`, `.js`, `.ts` or `.py` file up to 8 KB with valid UTF-8, no null bytes and no obvious secret patterns, outside the Aura project and with a non-sensitive name. The task is 1 to 2,048 well-formed characters without null bytes or obvious secret patterns. Aura shows a separate manual review with the model, new session id, private folder, cost/data warning, exact instruction, task and file contents. No model, timer or synthetic event approves it; a changed original or a denied review stops the round.

OpenCode runs only from the fixed native executable `%APPDATA%\npm\node_modules\@opencode\cli\bin\opencode.exe` after Aura checks version `2.6.6` (accepting `opencode v2.6.6`), the required `run` flags and `openai/gpt-6.3-astra` in `models --standalone`. It runs `run --standalone --format json --model openai/gpt-6.3-astra --agent aura-round --title "AURA <id>"` in a newly created private `aura-round-*` folder under the user’s temporary directory. That folder holds a copy of the file, `task.txt` and `opencode.json`, all written with mode `0600`. The child gets only `SystemRoot`, `WINDIR`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP` and `TMP` from the existing environment, no shell (`shell: false`), no inherited OpenCode session and no provider keys from Aura. The generated config sets `share: "disabled"`, `snapshots: false`, `formatter: false`, `lsp: false`, denies all provider, skill, plugin, MCP, web-search and tool policies by default, then allows only the `openai` provider and reads of the copied file and `task.txt` (plus edit permission for the copy in edit mode).

Aura independently validates JSON rows and accepts a report only for one session id beginning `ses_` that ends with `step_finish.reason === "stop"` and non-empty text up to 8 KB, with no permission, error, failure, cancellation or trailing events. Every tool use must be completed and limited to reads of the copy and `task.txt`, plus edits or one strict `*** Update File:` patch targeting the copy in edit mode. Malformed JSON, parser errors and invalid events produce a fixed failure message without echoing private output. Staged files, folder identity, original file identity/content and file count are rechecked before launch, on request and after the round. Stop or cancellation kills the child. Cleanup removes the temporary folder in a `finally` block, though a forced process kill can leave a temp copy behind. A round times out after 90 seconds, and version/help/model checks after 15 seconds.

**Limits.** OpenCode can still inherit machine, global or parent-folder OpenCode configuration, plugins, instructions, policies and provider settings. The generated project config and Aura’s validation narrow the task but are not an operating-system sandbox. Your OpenCode account controls sign-in and may retain sessions or charge for usage. Do not hand off secrets or files you cannot share. A verified result is only a proposal in a report; Aura never applies an edit to the original.

Manual commands (`manual reply: <text>`, `transfer task: <task>`) and `prepare report` build or show reports only in the main process. `transfer task` reads only the folder path you choose in the system dialog. The bar can show the current report and a **Copy report** button; copying requires the exact current report id, no busy task, active voice session or review, and a trusted click, writes the plain text once and consumes the report. Stale or forged ids copy nothing. Aura never posts, opens or submits a manual report anywhere else.

### History and stored summaries

History is off by default. `history on` saves at most 20 entries in `preferences.json`, each containing only `time` (a safe positive integer timestamp not in the future) and `category` from a fixed list: `Font size`, `Manual reply for ChatGPT`, `Manual transfer to OpenCode` or `OpenCode`. Entries are added only after a completed local font change, manual report, manual transfer or verified OpenCode round. Prompts, file names, paths, approvals, model replies, screenshots, actions and input are never stored, and entries are never replayed or sent anywhere. `history off` stops saving and removes stored summaries; `clear history` removes summaries while keeping the setting; `forget history` removes them and leaves saving off. `task history` shows summaries in the bar. `export history` creates a local report copied only through the same one-shot **Copy report** button. Invalid or unknown stored entries are ignored when loading.

### Screen detail and stale actions

On supported desktop tool connections, the selected model may request up to three higher-detail regions during a request. Each comes from the screen already being shared. A region can reveal text too small to read in the full view. Only the crop goes to that same service for the close-up. If that part of the screen has changed since the model saw it, Aura discards the crop and sends the whole shared screen again at its usual detail. It never goes to a second provider, a file or the clipboard. Live video does not use this tool.

The action binding stays in memory. A new observation, a cancelled request or a consumed view invalidates it. A second click needs another screen. Aura checks the live target again after approval, including the original window for a coordinate click when available. It can still miss a visual change between the last check and dispatch.

### Active window controls

[Saved workflows](docs/commands.md#save-and-replay-a-workflow) store names and command templates in plain text in the app data directory. Only save templates you trust. Enter private values at replay time, and stop any live audio or video sharing first. Aura keeps recognized workflow requests from the bar and local Whisper out of model conversations. Sensitive steps still require approval even if you have reduced prompts for model actions.

[Learning a workflow](docs/commands.md#learn-a-workflow) is opt-in and starts from the bar. It closes live sharing. Ordinary AI requests during learning can still send their usual content to the chosen service. The draft holds only the name you gave it and supported action templates in memory. No listener records your keystrokes. Text and click targets become inputs. The draft excludes screenshots, positions, labels, requests and model replies. Review and correction stay local even if you remove the command prefix. Check any literal labels you add before saving. Stop discards the draft.

Workflows with explicit control states use versioned templates. Existing lists keep their literal labels. A missing or ambiguous state stops a required check. A failed check cannot undo steps already completed.

Aura can read names, roles, locations and local identifiers for supported controls in the foreground window. On Mac and Windows it can also check visible controls in a background window on the shared display during a request. These checks use macOS Accessibility, Windows UI Automation or Linux AT-SPI on X11. They exclude editable values and password fields. They run during requests, never as a continuous background scan. Aura drops the map when you stop or finish a task.

On a Mac, the local Accessibility worker gets the bounds of Aura’s visible windows before each point check so it can skip its own windows. On Windows, the local helper can compare the outside and visible edges of a maximized window. These measurements stay on the computer and aren’t saved.

Pointing and workflow steps that name a control can search beyond the usual list. The search still has a time limit and visits at most 256 nodes on Mac and X11 or 512 on Windows. Reaching a limit with work left makes the local result unusable. Only the request to search further goes to the helper. Aura matches the words locally.

For a checkbox, switch, radio button, tab or expandable menu item, Aura can keep one additional yes or no answer in memory. On Mac it accepts only a boolean or a numeric zero or one from these controls. The answer stays local, including when **Share button names** is on. It isn’t logged or saved. A screenshot can still show the control’s state.

With each picture for a request, and again before it types, Aura also asks the system which control has the keyboard. It keeps only a random or hashed identifier and a position, for any kind of control including a password field. This check never asks for the control’s name or text. The answer stays in memory on your computer and isn’t logged or sent.

On Windows, Aura reads and presses controls through a small program that comes with it, `aura-controls.exe`. It’s built from [this source file](app/controls/windows-helper.cs). It starts without arguments, gets no settings or keys, and exchanges only short messages with Aura. It opens no network connection and writes no files.

A read-only copy of it starts when the bar opens. It answers keyboard focus questions and can separately recheck a supported control at a given point in the foreground window. Each recheck reads the current window and control again. The helper can’t press a button. It looks only when asked and can stay ready between requests. Pending focus checks are cancelled when their request ends. The helper exits on **Stop**, when Aura quits or after 10 minutes without work.

If the Windows UI Automation helpers fail to start three times in a row, Aura stops trying to launch them until the app restarts. A failed check doesn’t authorize input.

With multiple Windows displays, the first action after the helper closes can wait up to 4.8 seconds for it to start. Its startup reply contains no window information. Aura then asks for the current focus and checks the shared display. **Stop** cancels the wait. A timeout or an ambiguous window prevents input.

An explicit search by name on Windows can take longer than a quick scan. A separate read-only helper can stay ready during the task so each check sees a fresh list without starting the program again. It gets no search text. It stops on cancellation, at the end of the task or after 30 seconds without work. A timed-out or incomplete search never establishes that a name is unique.

**Which screen is shared.** With several displays on Mac, Windows or X11, a request shares the one with the window you’re using when it starts, or the one with your pointer if no window is open. It stays there until the request ends, unless Aura itself opens a window on another display. If it’s unclear which display the window is on, the current one stays selected. A live conversation follows the window you use between requests, so switching apps while listening can show your AI another entire display, including unrelated windows and notifications. Moving the pointer alone never changes what a live conversation shares.

To limit pictures, recordings, live video and control checks to one display, choose it under **Settings → More → Screen to share until you quit**. The choice stays in memory. Changing it ends the session and discards outstanding capture requests. Focus and pointer movement never replace a chosen display. If it’s removed or cannot be identified, Aura won’t substitute another one. An automatic switch discards the previous stream and control targets. A pending click or keypress cannot move to the new display.

**One window only** is optional and off by default. Enabling it ends the current session. The app saves one boolean. The selected window, process identity, accessibility tokens and geometry stay in memory. To choose a window, focus it, open the bar with its shortcut and type `use this window`. Aura requests only native window sources, without icons or thumbnails. It checks the foreground target on both sides of each capture and checks the video track type. Titles never select a source. A full-screen crop is never a substitute. Stop and quitting clear the grant. Disable the restriction explicitly in Settings to resume display sharing.

On Mac, a unique onscreen window must match the active process and accessibility frame. Windows uses a foreground handle and UI Automation identity. X11 needs the active X window and its accessibility identity at 100% display scale. Wayland is unsupported. Use typed requests. This mode blocks voice sessions, learning a workflow, browser commands other than closing, recording, copying, wheel input and global shortcuts. It permits direct activation of a verified button and checks foreground identity before keyboard input. A window can still display private data or navigate within the same app. Apps can react to input by opening other windows. The operating system can change focus between a check and a key event. This feature limits the view and eligible targets, and does not isolate the app from your system.

**Check my computer** runs only from the bar. It discards the test frame locally and skips screen capture while restricted to a window. It reads permission flags, local speech readiness, display geometry, pointer position and focus availability. The bar gets fixed descriptions, dimensions and scale. This check never records audio, sends clicks, types or contacts an AI service. Local speech readiness can start your configured local speech server.

**Checking an action** compares existing task frames in memory. A scroll needs matching content moving near the target in the requested direction. The check looks across empty space beside the target and stops at content that stayed, so another pane can’t confirm it. A field change is evidence of a visible edit, never a comparison with the value of a password or other field. A long jump, a blank pane or an app that hides edits can cause a pause. No extra screen capture is required for direct built-in scroll commands.

For [numbered navigation](docs/commands.md#choose-a-control-by-number), Aura holds the selected window's control references locally between commands for up to 20 seconds. The overlay receives only badge positions. A numbered click requires local review, including a screen preview, and consumes the list. Stop clears the list. Number commands recognized from typed input or local Whisper do not send the selection or preview to a model. This also applies when you retry a cancelled or expired selection.

**Settings → More → Share button names** is off by default. Turning it on adds up to 48 control names, roles, center points and temporary references to supported model requests. Screen readers may see labels you can’t see in the app, including private text. Filtering can miss sensitive names. Treat the active connection and any upstream model provider as recipients. Changing the connection resets this option. The switch does not control text already visible in screenshots, audio, or previous requests.

Each list gets a new random prefix. The system’s window and control identifiers stay on your computer. Your AI can use one reference for a single click, subject to the usual approvals. Stop, a new view or using that view invalidates the list. Close-ups include no references. Aura checks the exact control again before sending input. If it can’t confirm the target or activate a referenced button directly, it pauses without trying a coordinate click.

<a id="when-opensky-asks-first"></a>

### When Aura asks first

**Only when it matters** is the default for new setups. Aura asks before a step that could pay, order, send, post, share, delete, move, record, run a command, install something or accept terms. It doesn’t ask for other clicks, typing or shortcuts. An earlier version also had a level called “Clicks and typing”. That level is gone, and anyone who had it now has this one. Version 0.8.0 saved **Every click and keystroke** for everyone, so 0.9.1 moves it to this level once, and a message in the bar says so. If you choose it again, it stays. **Never** isn’t changed.

Aura decides on this computer, using:

- the name of the button or link, in 15 languages
- the app in front. Return runs a command in a terminal and sends a message in a chat app
- the key, such as Delete in File Explorer or Command + Delete

A model must also say what each step causes. If any step omits that information or names an unknown effect, Aura rejects the whole group before acting. ChatGPT can then send one corrected group, which goes through every check again. A declared effect can only add a question. Aura still checks the app and the control independently.

**This can still miss something.** A page can give a button a harmless name, or draw one Aura can’t read. If it can’t read the button, a model that was tricked by the page could call the click harmless. **Every click and keystroke** asks before each click, text entry, recording, copied screen region and most shortcuts. Use it for anything sensitive. **Never** turns the questions off. A misread request or malicious page could then trigger an action you didn’t intend.

A question shows the action, the app, and the exact text with hidden characters made visible. It never shows the model’s description of its own plan. You can’t allow long text until you scroll to its end. Clicks in the first 400 ms are ignored, and no answer within 24 seconds means no.

Where a question offers voice approval, you can say **Allow** or the other button. Speech is recognized on this computer and nothing said during a question reaches the AI. Only the whole word counts, and only if you say it after the question appears. **A video or another person could say it too**, so paying, deleting, running a command and clicking something Aura can’t read need a click or <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>F8</kbd> (<kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>F8</kbd>). GPT-Live always requires manual approval.

Numbered selections and sensitive workflow steps ask at every level. Checks for target changes, your own input, repeated actions and cancellation also run at every level. Switching to another connection changes **Never** back to **Only when it matters**. Model replies and tool results can’t change this setting. Built-in commands that you say or type yourself run without a question.

Two Windows additions ask separately. With **Every click and keystroke**, a font size write shows a manual review with the exact before value, app and target size; extra input, takeover, a changed window or Stop cancels it. A `developer review` or `developer edit` command always shows the exact task, copied file, model, new session id, private folder and cost/data warning, and requires a manual click or approval shortcut, never a model or voice answer. Manual replies and manual transfers send nothing.

On Mac, Windows and X11, Aura checks which window has keyboard focus before a typing or shortcut step and again before sending input. A missing or different window pauses the step, even if the screen looks the same. While the keyboard moves between two apps, Windows can name no window for a few milliseconds, or the taskbar. Aura then looks again for up to 0.4 seconds and sends nothing meanwhile. A step that already has a window continues only in that one. The window identifier stays on your computer. A previous click can select a window for the next step. Focus can still change after a check, so stay at the keyboard.

On X11, Aura checks keyboard focus before each character and after the last. A key already sent can still reach a newly focused window. The local AT-SPI check counts each control once and ignores inactive, stale or minimized controls. Conflicting focus reports or an incomplete search cause Aura to compare the whole window or screen. No field contents are read.

Text and most shortcuts are also compared with the picture the decision was based on:

- **The app says which control has the keyboard.** It must be the same control in the same place, and its part of the screen must look the same. If the app names only the window at first, Aura asks twice more within a quarter of a second, and still counts anything you did meanwhile. Changes elsewhere, such as a video, a clock or a list of suggestions, don’t pause the step.
- **The app doesn’t say**, names something as large as a whole page or as small as a cursor, or the answer came late and you did something meanwhile. The whole window must look the same.
- **You clicked something or pressed a key since that picture.** Some apps reuse one text box for every conversation, so the whole window must look the same. Aura counts mouse and key presses for this and doesn’t record which or where. Clicking **Allow** or pressing its shortcut doesn’t count. On Linux, Aura can’t count them and compares the whole window. X11 only tells how long ago anyone last used the mouse or keyboard, and nothing else about it. Aura asks the X server on this computer. It signs in with the same file as `xdotool`, and that key goes nowhere else. If that was before the picture, the box itself is enough there too. If you pressed a key after Aura’s own click or text, or clicked without moving the mouse, more text doesn’t follow you. If the mouse moved, Aura can’t tell whether you also clicked.
- **You click something or press a key right after Aura’s own input, or click while it types.** Aura doesn’t send the rest until it has looked at the screen again, or it pauses. A page that moves to another box by itself, such as the next digit of a code, is followed.
- **The window isn’t known either**, as on Wayland. The whole screen must look the same.

If only the picture differs, nothing is sent and the remaining steps are dropped. Aura waits up to about a second for that place to be calm, unless it never is, then shows the AI a new picture. The AI can choose a new step, which goes through the same checks and questions again. This happens at most twice before a step works. If it was text or a key that wasn’t sent, a click or another key that works in between doesn’t count. It’s not offered after you answered a question, in a workflow, with **One window only**, for a control the AI chose by reference, or if another window has the keyboard by then. For text and keys, it’s also not offered if you clicked or pressed something since the picture, including while Aura waits. If you press a key right after Aura’s own click into a text box, the text is held back and the AI gets a new picture. It may choose the same click again, within the same limit, but not on a button that the app names, and not after a click of yours. On X11, that also goes for a key you press later, before the text, unless the mouse has moved or the app says that it’s still the same box. On X11, any use of the mouse or keyboard counts, even moving the mouse. On Hyprland, Aura can’t rule it out for text and keys, so the request pauses. GNOME reports that somebody pressed a key or clicked, and Aura sees the mouse move. Because GNOME doesn’t say which window has the keyboard, the AI must click the box again before any text. The same goes for text that follows a click that wasn’t sent, unless the AI opens an app first. The new picture goes to the AI you chose, like every other picture during a request.

Right after you answer a question, the bar can still be in the picture. If something looks different then, Aura looks again for up to 0.4 seconds, and stops if it stays different. After its own input, Aura waits briefly for the screen to settle and compares the next step with that. If it doesn’t settle, the last picture counts. A few changed pixels are ignored, so that a blinking cursor doesn’t pause a step. One changed letter can be missed for the same reason. Tab, the arrow keys, Escape and a few browser shortcuts get only the window check.

Moving your mouse doesn’t pause Aura. On Linux you share one pointer, so before a click or a scroll Aura waits up to 5 seconds for it to rest and pauses otherwise. It also pauses if the pointer leaves the target before the click. On Mac and Windows, while you type, a voice request can keep reading or pointing. When the keyboard is on another display, Aura looks for the window at the center of the shared screen. For side-by-side windows it can check a visible button outside the window you’re typing in. It rechecks the window, the button and the picture before asking the system to press the button directly. The normal approval rules still apply. If it can’t verify a background button, it pauses without sending a mouse click. An app may itself open a window or change focus in response. Opening the bar pauses work. **Stop** and <kbd>Esc</kbd> end the session.

For a foreground click, Aura checks that the target looks the same, then sends the click to that exact place. If the app named the button or link, Aura also asks whether it’s still the same one, and stops if it isn’t or if the app doesn’t answer. On Windows the helper can take too long to start. Only then, and only for a control without a known state, Aura can rely on the picture if the button’s window still has the keyboard. If Aura can’t tell which window has the keyboard, it stops. [How it shares the mouse](docs/commands.md#your-mouse-and-aura)

**Where nothing ever stands still**, such as in a game or beside a video, the whole place can’t look the same. If it looks different, Aura takes a few more pictures for up to about a second and sends nothing meanwhile. They stay on your computer. A change that comes to rest, such as a notification, still stops the step. If the place keeps moving, Aura compares less. It does so up to four times within about half a second, because something like snow can pass right over the button, and goes on only if the last picture matches:

- **The button or text box itself** must look the same, without its edge. If the app doesn’t name a button, that’s a small patch at the pointer, so a change beside it can be missed.
- **If a mistake would cost something**, such as paying, deleting or sending, everything around it that stood still must look the same too. That’s also so after you allowed it.
- **A button that itself moves or glows** says nothing by its looks. Aura clicks it only if the app confirms the same button in the same window and place, and only for an ordinary single click. A text box like that must still have the keyboard, and you must not have clicked or pressed anything.
- **On X11, most apps don’t say which box has the keyboard.** Text can then still follow a click that Aura itself just made in the same window. The spot of the click must look the same, and nobody may have touched the mouse or keyboard since. Any other key or a scroll ends that.

When a control reported a state, Aura checks it again before a click and checks the expected result after a single left click. If the control disappears, moves, stops answering or reports an unexpected result, the remaining steps are skipped. Aura never retries the click. After launching a known Mac app or a Windows program with a fixed executable, Aura also checks the app in front before continuing. That check uses the app’s file name, which can’t distinguish documents in the same app.

For a request such as “point to the pause button”, Aura can check for an exact English text match in a frame it has already shared. The text reader runs locally with bundled files. A match can reposition a visual label. It cannot trigger a click. Treat the marker as a suggestion, especially on a changing screen.

Opening Settings or pressing **Stop** ends sharing. The Google connection keeps its session resumption handle in memory. Read [Google’s data-use terms](https://ai.google.dev/gemini-api/terms) before sharing sensitive content, especially on the free tier.

During the voice trial in setup, leaving the step, closing setup or pressing **Stop** cancels any pending request to start listening. The local speech service may finish loading. A late request from the trial can’t start a normal session.

### When Aura starts

On Mac and Windows, opening the bar turns on the microphone when speech is turned into text on your computer and you’ve already allowed the microphone. Hiding the bar turns it off. Your computer shows its own microphone sign while it’s on. Turn this off under **Settings → Voice → Start listening when Aura opens**. If you set up an earlier version and it was off there, it stays off.

**A live conversation doesn’t start by itself,** because it sends your voice and your selected screen to that company. Neither does ChatGPT when it hears you directly. You can turn it on in the same place. Switching to another AI turns it off again.

**Settings → Open at login** is also optional. It registers an XDG autostart entry on Linux, a login item on macOS or a Run entry on Windows, depending on your system. Aura then starts in the tray without showing the bar. A login start never turns on the microphone or screen sharing, even when **Start listening when Aura opens** is on; voice only starts after you open the bar. Aura records no separate copy of this setting, so **Quit Aura** leaves the OS entry in place until you turn the option off.

**The Windows local-only profile** never starts listening from opening the bar, logging in or setup. Voice stays off until turned on in Settings, and even then starts only after pressing the microphone. It does not schedule updates, repair login entries or start an OpenCode child. History is written only after a completed action when `history on` is saved.

## What setup downloads

Both downloads start only when you choose that AI in setup. Aura checks the size and a digest built into the app before using a file, resumes after a lost connection and deletes anything that doesn’t match.

- **ChatGPT.** If Codex isn’t installed, Aura downloads one pinned version from the npm registry. It checks the archive’s SHA-512 digest and extracts only Codex and its desktop tool host (`codex-code-mode-host`) to its data folder. It runs no install scripts. Choosing ChatGPT in setup can repair a missing helper. An existing complete CLI installation needs no download.
- **Private on this computer.** The Qwen3-VL 2B model, 1.9 GB, from a Hugging Face repository owned by Qwen.

**OpenCode for the developer handoff is not downloaded by Aura.** Aura only runs an existing executable at `%APPDATA%\npm\node_modules\@opencode\cli\bin\opencode.exe` after checking its version, flags and model list. You are responsible for installing, signing in to and updating that program and for the files, prompts, account permissions and provider costs it uses. Its configuration can come from machine, global or parent folders, and OpenCode may write its own logs, sessions or snapshots outside Aura’s control.

**An API key is checked before it’s saved.** Aura makes one request to the service the key belongs to. For most services it reads the model or account information. TrustedRouter shows its models to anyone, so Aura sends it the word “Hi” instead, which can cost a fraction of a cent. If you pick the service yourself because the key could belong to several, only that one receives it.

## Dependency checks

From a reviewed checkout, run `node scripts/check-lockfile.js`, `npm ci --ignore-scripts` and `npm run audit:deps`. [CI](.github/workflows/ci.yml) runs these checks on macOS, Windows and Linux for pull requests and pushes to `main`. Before installation, the [lockfile check](scripts/check-lockfile.js) checks registry tarball URLs, SHA-512 metadata and declared install hooks. The install skips lifecycle scripts. Later build and test commands still execute code from the checkout and its dependencies.

The audit inspects installed dependencies, runs [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/) including build tools and verifies registry signatures and available attestations. A moderate or higher advisory fails the check. Use `npm audit --omit=dev` to see production packages separately. Electron itself is a development dependency, so check both.

Aura uses NSIS and ZIP for Windows. The packaging tool also declares a peer for Squirrel.Windows, which brings in an older copy of [glob](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g). The project [npm configuration](.npmrc) disables automatic peer installation. `npm ls --all` reports that missing Squirrel peer. The [dependency check](scripts/check-dependencies.js) allows that specific omission and fails on other dependency problems. The [packaging check](scripts/verify-package.js) also rejects build tools such as `glob` in the desktop app.

The Mac packaging tools use a pinned version of [plist](https://github.com/advisories/GHSA-rwwr-mcmf-whxp) to read and write property lists. This build dependency stays out of the packaged app.

These checks cover known npm advisories and package integrity. They cannot establish that all code is safe. They do not audit external model servers, downloaded weights or services you connect to Aura.

## Mac permissions

macOS ties each permission to an app’s ID and signature. Aura uses `app.aura.desktop`. `npm run pack` builds **Aura Dev** with `app.aura.desktop.dev`. Permission repair accepts only these two bundle IDs.

To repair an old entry, Aura runs Apple’s `tccutil reset` when you press the button for a permission that’s off. It does this at most once per permission each time it runs, only in an installed app and only for its own ID. This removes Aura’s entry. It never grants access. You still decide in the macOS window or in System Settings.

## Update checks

Aura has no update feed or publisher configured. It performs no scheduled or manual release checks, downloads or installs. A saved option cannot activate the updater. Use a reviewed Aura build for manual updates. The upstream project's downloads install a different app. The updater tests exercise release selection, manifest validation and approval using a simulated channel. The Windows `--local-only` profile never schedules or runs update checks.

## Where keys and settings live

Aura sets its profile and Chromium session directory before acquiring the single-instance lock. The default is `%APPDATA%\Aura` on Windows, `~/Library/Application Support/Aura` on macOS and `$XDG_CONFIG_HOME/Aura` (usually `~/.config/Aura`) on Linux. A custom `--user-data-dir` gets its own `Aura` subdirectory. On Windows with `--local-only`, the subdirectory is `Aura Local` instead; Aura creates it with owner-only permissions, refuses a symbolic link there and takes its single-instance lock and all saved data from that folder only. Aura never imports another app’s preferences, keys, workflows, portal tokens, browser storage or model files. Windows login uses the `Aura` entry and Linux uses `aura.desktop`.

Standard provider variables such as `OPENAI_API_KEY` and `GEMINI_API_KEY` and the external Codex account can still be shared across apps. Aura-specific overrides use `AURA_`, including `AURA_MODEL`, `AURA_CUSTOM_BASE_URL`, `AURA_CUSTOM_API_KEY` and `AURA_WHISPER_PORT`.

- Aura ships without provider keys. It encrypts saved keys with Electron’s `safeStorage`. On Linux, it won’t save a key if the only available backend is `basic_text`. You can also use [environment variables](README.md#choose-a-connection).
- On startup, Aura keeps its provider credentials in the main process and removes variables ending in `_API_KEY` from the environment it passes to other apps. This leaves your shell unchanged. If an app needs its own key, launch it separately.
- Both OpenRouter connections use the same key. Removing it affects both. TrustedRouter, Vercel AI Gateway, DeepSeek, Google and OpenAI each have their own key.
- Aura also stores how far you got in setup, your shortcut, the Windows emergency shortcut (`emergencyShortcut`), where its icon appears and whether voice is on.
- On Windows only, `historyEnabled` and up to 20 `taskHistory` objects are stored only after `history on`. Each object contains just `time` and a category. `history off` or `forget history` removes them; `clear history` removes them while keeping `historyEnabled`. They are never replayed, sent to a provider or written to workflows.
- Aura stores custom instructions and connection preferences in plain text in Electron’s user data directory. Keep secrets out of custom instructions.
- A developer round writes a private temporary folder under the user’s temp directory (`aura-round-*`) with a copy of the reviewed file, `task.txt` and `opencode.json`, mode `0600`. Aura removes it in a `finally` block after success, failure, cancellation or a changed source; a forced process kill can leave the copies behind. Generated temporary files aren’t used outside the round.
- The current manual or exported report stays only in the main process until closed, replaced or copied. **Copy report** sends that text to the Windows clipboard once; no report file is written.
- To save settings, Aura creates a temporary file named `preferences.json.<random ID>` in that directory with the same key encryption and owner-only file mode. It replaces `preferences.json` only after closing the new file. A failed save removes the temporary file. An abrupt process exit can leave a temporary copy behind.

## Linux permissions

Linux voice setup checks the local Whisper server at `127.0.0.1` on port 8178 or the configured `AURA_WHISPER_PORT`. The health check sends no audio, follows no redirects and starts no microphone. It runs when you reach the microphone step and when you come back from the voice guide.

On GNOME with Wayland, Aura uses the desktop portal. GNOME asks first and shows an indicator while sharing is on. Stop ends the sharing session, and only a new command or voice session starts another.

When the packaged app needs to restart on X11 from a mounted AppImage, it starts the outer AppImage directly with its original arguments, environment and the X11 switch before it exits. This happens before loading a saved session. The outer path must be absolute and the running executable must be in the AppImage directory. There is no shell, permission request or automatic fallback on launch failure.

If you let GNOME remember the choice, Aura saves the restore token in its settings folder, readable only by your user. It needs keyboard and pointer access and one usable screen. If GNOME returns only part of that access, Aura removes the matching saved choice and waits for your next request. If the file can’t be removed, Aura ignores it until you save a new choice or quit. Cancelling the dialog leaves your saved choice alone. GNOME can replace a valid token as you press Stop. Saving the replacement does not restart sharing.

Before clicking, Aura checks the pointer position reported by GNOME. Skipping a move when the pointer is already there never extends the lifetime of that reading.

Before a picture, Aura hides its bar. The GNOME helper compares a few spots where the bar was, in memory, and holds the picture back until they have changed or 0.4 seconds have passed. The checks before input still compare the whole picture. Hiding the bar never starts sharing.

The GNOME helper checks the configured and most recently used input sources locally. If the active layout is unknown, the helper stops before layout-dependent input. It checks again after preparing the clipboard and before sending the paste shortcut. To paste text your keyboard layout can’t type, Aura briefly puts it on the clipboard, then restores what was there unless you copied something new.

On Hyprland, `grim` can capture a display without a portal prompt. On Hyprland and X11, pressing **Check screen** in setup tests one picture locally and discards it. On X11, Electron can report only the low 32 bits of a screen ID for capture. Aura accepts that form only if it can reconstruct the display ID, the source and display counts agree, and the match is unique in both directions. Input tools run as the current user. Never start Aura as root or disable the Chromium sandbox to fix a launch failure.

When Aura brings back a bar it hid on Hyprland, it asks the local compositor which window has focus. It compares the process ID and window address for that handoff and before sending keys, discards titles and keeps the identifiers out of files, logs and AI requests. A local check of the XWayland flag prevents sending text to incompatible windows.

Aura also gives the running compositor window rules through `hyprctl eval`. They cover only XWayland windows titled “Aura”, turn off their fading, stop the mouse from selecting them and let the bar come back without the keyboard. The commands are fixed text in Aura, apart from a window address that Aura has checked. Nothing is written to your Hyprland configuration. The rules end when you reload it or log out.

The [niri and Sway experiment](docs/linux.md#niri-and-sway) accepts four commands directly from the bar and disables voice and model requests. If session detection fails, Aura exits before loading saved listening preferences. Keyboard commands are disabled because a focus change can redirect keystrokes. Compositor replies can include window titles. Aura checks focus locally and retains only the window and process IDs and output name. Scrolling goes to the pointer, which can be over another window. `screenshot` uses `grim` without a portal prompt and `wl-copy` to replace the clipboard. Clipboard history tools may keep the image.

See the [MIT license](LICENSE) for warranty terms.
