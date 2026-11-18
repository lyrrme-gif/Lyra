# Lyra engine (the Python backend)

Python engine for the Lyra desktop assistant (voice, actions, memory, island bridge).

## Quick start (from source)

```bash
cd engine
python -m venv venv
venv\Scripts\activate          # Windows
pip install -r requirements.txt
cd ..                          # back to the repo root (the folder that holds engine/)
# Set GROQ_API_KEY (Settings → AI, or engine/llm_keys.example.json)
python -m engine.core.main
```

The full UI is the Tauri app under `desktop/` (it starts this backend automatically).

## Layout

Everything is a package under `engine/` and is imported as `engine.<group>.<module>` (for example `from engine.core import config`).

| Folder | Role |
|--------|------|
| `core/` | `main.py` (process entry, startup, text/voice loops), `command_pipeline.py` (one user turn), `command_helpers.py`, config, paths, settings/secrets stores, permissions, updater, perf, low-CPU and game mode |
| `voice/` | `voice.py` (listen + patterns; re-exports the TTS API), `tts*.py`, `stt*.py`, `stt_engines/`, push-to-talk, dictation, mic devices, Mochi sounds |
| `brain/` | `brain.py` / `router.py` (chat LLM + intent router), planner, agent, fast path, knowledge, persona, memory, search |
| `features/` | Timers, scheduler, screen recording, OBS, music recognition, island helpers, clipboard, Google, messaging, proactive alerts, file index ... |
| `bridge/` | The local HTTP side the desktop app talks to: `ui_bridge.py`, `api_keys`, `api_voice_engine`, `api_dictation`, `api_dictation_stats`, `api_notetaker`, `api_updates`, `api_settings_extras`, `ui.py`, `ui_trace.py` |
| `actions/` `tools/` `computer/` `plugins/` `shortcuts/` `notetaker/` | Local command handlers, LLM tools, screen/PC control, drop-in plugins, voice shortcuts, meeting notes |
| `tests/` | Mirrors the folders above (`tests/core`, `tests/voice` ...); `tests/desktop` checks desktop files from Python |
| `paths.py` | (in `core/`) Data dir: always `%APPDATA%\Lyra` (override with `LYRA_DATA_DIR`) |

## Data directory

Runtime data (settings, logs, shortcuts, models cache) goes to:

- Windows: `%APPDATA%\Lyra`
- Override: env `LYRA_DATA_DIR`
- First run from source migrates any old files left in `engine/` (the old `backend/`) into that folder

## Environment variables

Lyra does **not** read a `.env` file (there is no dotenv). These must be real environment variables, set before the backend starts: `$env:X = "value"` in PowerShell (this window only) or `setx X value` (kept; start Lyra again). `engine/.env.example` lists them as a copy-paste reference.

Each variable is either **also in Settings** (Settings keeps its own copy; what is saved there is used first, the variable is the fallback) or **env only**.

### Also in Settings

| Variable | Where in Settings |
|---|---|
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` | AI |
| `OPENROUTER_MODEL`, `GEMINI_MODEL`, `GROQ_MODEL_NAME`, `LLM_PROVIDER` | AI |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_VISION_MODEL` | AI (Local AI) |
| `TAVILY_API_KEY`, `SERPER_API_KEY`, `TMDB_API_KEY`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | AI -> Search & content keys (the AudD token has no variable) |
| `LYRA_REGION` | AI -> Search & content keys ("where to watch" country, `watch_region`) |
| `LYRA_PIPER_MODEL` | Voice -> Piper (advanced) |
| `LYRA_BARGE_IN` | Voice -> Interrupt Lyra |

Settings only, no variable: speech speed, chat memory turns, reset after idle.

### Env only

| Variable | What it does |
|---|---|
| `GOOGLE_API_KEY` | Gemini key used when `GEMINI_API_KEY` is empty |
| `OPENROUTER_ROUTER_MODEL`, `GEMINI_ROUTER_MODEL`, `GROQ_ROUTER_MODEL_NAME` | Model for the intent router |
| `OPENROUTER_VISION_MODEL`, `GEMINI_VISION_MODEL`, `GROQ_VISION_MODEL_NAME` | Model for screen vision |

### Developer card (env only)

Shown read-only in Settings -> System -> Advanced -> Developer.

| Variable | What it does |
|---|---|
| `LYRA_TRACE` | Live trace in the log (off by default; set `1`). Dictated words appear in it |
| `LYRA_TRACE_RES` | How often the trace measures CPU/GPU, in seconds (default 5, 0 = never) |
| `LYRA_TRACE_PIDMAP` | `1` also matches windows to processes (can freeze windows for a moment) |
| `LYRA_QUIET` | Any value: no printing in the backend terminal (the log file is still written) |
| `LYRA_SETTINGS_LOG` | Needs the trace on. `0` turns off only the Settings log |
| `LYRA_SETTINGS_LOG_EVERY`, `LYRA_SETTINGS_LOG_GPU` | Sampling interval in seconds (default 3 and 6) |
| `LYRA_NOTIFY` | `0` turns off the notification watcher |
| `LYRA_LYRICS_CACHE` | `0` turns off the lyrics cache on disk |
| `LYRA_PRESENTMON` | Path of `PresentMon.exe` for the FPS meter |
| `FFMPEG_BINARY` | Path of an ffmpeg to use for recordings |
| `LYRA_DATA_DIR` | Moves the data folder (normally `%APPDATA%\Lyra`) |
| `LYRA_LEGACY_DIR` | An old folder to copy files from, once |
| `LYRA_SECRETS_BACKEND` | `auto` (default), `keyring` or `file`: where keys are kept |
| `LYRA_KEYRING_SERVICE` | Name used in the keychain (default `Lyra`) |
| `LYRA_APP_VERSION` | Set by the app for the update check: do not set it |
| `LYRA_LAYER_SHELL` | Linux only: `0` turns off the layer-shell window |
| `LYRA_BROWSER_SPIKE` | Rust test hook: a web address opened in the Browser tab five seconds after start |

The settings.json key `proactive_debug_seconds` (test mode for proactive heads-ups, 0 = normal) is not a variable and has no Settings row.

### System variables Lyra only reads

`APPDATA`, `LOCALAPPDATA`, `USERPROFILE`, `PROGRAMDATA`, `PATH`, `PATHEXT`, `SystemDrive`, `XDG_*`.

## Tests

```bash
# from the repo root, one test file per process:
python -m pytest engine/tests/core/test_hotkeys.py
```

The tests need `pytest`. `engine/tests/conftest.py` makes the engine packages honour test stubs in `sys.modules`.
A module that has a `__main__` block is started with `-m`, e.g. `python -m engine.core.paths`.

See `docs/BUILD.md` for the Windows installer.
