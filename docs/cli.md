# Command line

`opensky-cli` runs Opensky requests from a terminal or a script, without the bar, overlay or Electron. It uses the same model clients, tool contract and batch validation as the app. It controls the desktop it runs on, so run it in a graphical session.

```sh
npm run cli -- "open the downloads folder"
node bin/opensky-cli.js --provider ollama "what is on screen?"
```

Pass a request to run it once and exit. Without a request, the CLI reads one request per line from stdin and runs them in order:

```sh
printf 'scroll down\nwhat changed?\n' | node bin/opensky-cli.js
```

| Option | Meaning |
| --- | --- |
| `--provider <id>` | `openrouter`, `vercel`, `custom`, `ollama` or `chatgpt`. |
| `--model <id>` | Model ID. Defaults to the app’s default for the provider. |
| `--json` | Print NDJSON events on stdout instead of plain text. |
| `--slow` | Move the pointer slowly. |
| `-h`, `--help` | Show usage. |

Text requests only. Voice is a follow-up.

## Choose a provider

The CLI reads keys from the environment only. It never reads the keys saved in the app, which stay in the system key store.

| Provider | Environment | Default model |
| --- | --- | --- |
| `openrouter` | `OPENROUTER_API_KEY` | `google/gemini-4-neon` |
| `vercel` | `AI_GATEWAY_API_KEY` | `google/gemini-4-neon-fast` |
| `custom` | `OPENSKY_CUSTOM_BASE_URL` and, if the gateway needs one, `OPENSKY_CUSTOM_API_KEY` | none, pass `--model` |
| `ollama` | none. Set `OPENSKY_OLLAMA_PORT` for a port other than 11434 | `qwen3-vl:2b-instruct` |
| `chatgpt` | none. Run `codex login` first | picked from your Codex account |

Without `--provider`, the CLI uses the first provider in the table whose variable is set. Ollama and ChatGPT run only when you choose them.

## Output

The final answer goes to stdout. Progress, actions and errors go to stderr, so `answer=$(opensky-cli "…")` captures only the answer.

With `--json`, every event is one JSON object per line on stdout:

```json
{"type":"status","text":"Looking…"}
{"type":"action","steps":[{"action":"click","x":512,"y":304}]}
{"type":"mark","action":"label","x":512,"y":304,"text":"Save"}
{"type":"done","text":"Saved the file."}
```

Each request ends with exactly one `done` or `error` event (`{"type":"error","message":"…"}`). Startup errors, such as a missing key, are printed on stderr before any event.

## Stop a request

Ctrl+C cancels the current request. Opensky stops sending input after the step in progress and the model turn is interrupted. In stdin mode, the next line runs. Press Ctrl+C again within two seconds, or while no request is running, to exit.

Moving the pointer or typing while the model is working also pauses the request, as in the app.

| Exit code | Meaning |
| --- | --- |
| 0 | Every request finished. |
| 1 | A request failed or was paused. |
| 2 | Invalid arguments or no provider configured. |
| 130 | Stopped with Ctrl+C. |

## What isn’t supported yet

- Voice input.
- `copy_region` and `record`. A batch that contains them is rejected before any input.
- Labels, boxes and lines aren’t drawn. They’re reported as `mark` events instead.
- Gemini Live, OpenAI Realtime, MonstarX Studio and MiniCPM.
