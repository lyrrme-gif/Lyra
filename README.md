# Lyra

Windows desktop AI assistant — a Dynamic-Island style notch, voice, and local tools.

Lyra is two programs that talk over HTTP on `127.0.0.1:8765`:

| Part | Folder | Stack | Role |
|------|--------|-------|------|
| **Desktop** | `desktop/` | Tauri (Rust) + Vite/TypeScript | Island, Settings, Mochi mascot, caption bar, wheel |
| **Engine** | `engine/` | Python | Wake word, STT/TTS, brain, tools, features, HTTP bridge |

Installed builds: the Tauri shell starts `lyra-backend.exe` and waits for `/health`.  
Development: run the engine yourself, then start the UI.

---

## Quick start (development)

**Requirements:** Windows, Node 18+, Rust (for Tauri), Python 3.11+.

```powershell
# 1) Engine
cd engine
python -m venv venv
.\venv\Scripts\activate
pip install -r requirements.txt   # see docs/ENGINE_README.md if the path differs
python -m engine.core.main

# 2) Desktop (new terminal)
cd desktop
npm install
npm run tauri:dev
```

User data lives in `%APPDATA%\Lyra` (override with `LYRA_DATA_DIR`).

More detail: [docs/QUICK_START.md](docs/QUICK_START.md) · [docs/ENGINE_README.md](docs/ENGINE_README.md) · [docs/DESKTOP_README.md](docs/DESKTOP_README.md)

---

## Build installer

```powershell
.\scripts\build_exe.ps1          # full app + backend
.\scripts\build_backend.ps1      # backend only
```

See [docs/BUILD.md](docs/BUILD.md).

---

## Repository layout

```
Lyra/
  README.md                 this file
  PROJECT_MAP.md            full file-by-file map (start here when exploring)
  .gitignore
  desktop/                  Tauri + Vite UI
    index.html …            one HTML entry per window
    src/windows/island/     Dynamic Island (notch, music, tabs)
    src/windows/settings/   Settings UI
    src/shared/             state, design tokens, sounds, bridge
    src-tauri/              Rust shell, windowing, autohide
    public/sounds/          Mochi / activity SFX
  engine/                   Python backend
    core/                   main, settings, paths, hotkeys, bridge server
    brain/                  routing, LLM, answer mode, memory
    voice/                  wake, STT, TTS, Mochi sounds
    features/               music, web, calendar, … island features
    actions/ tools/         command handlers and LLM tools
    tests/                  pytest suite
  docs/                     build notes, answer-mode design, changelog
  scripts/                  build_exe.ps1, build_backend.ps1
```

For “where do I change X?”, use the tables in [PROJECT_MAP.md](PROJECT_MAP.md).

---

## Notable UI surfaces

- **Compact island** — stadium pill (music now-playing, timers, status). Geometry is snapped to whole pixels; no hard 1px border (avoids fringe on the curves).
- **Expanded island** — tabs (music + lyrics, weather, calendar, search, …).
- **Settings** — theme, features, voice, glow; live island preview.
- **Mochi** — floating mascot + sound reactions.

---

## Docs

| Doc | Contents |
|-----|----------|
| [PROJECT_MAP.md](PROJECT_MAP.md) | Every folder/file and where to change common things |
| [docs/QUICK_START.md](docs/QUICK_START.md) | First-run walkthrough |
| [docs/BUILD.md](docs/BUILD.md) | Packaging / installer |
| [docs/ENGINE_README.md](docs/ENGINE_README.md) | Backend setup |
| [docs/DESKTOP_README.md](docs/DESKTOP_README.md) | UI setup |
| [docs/ANSWERS.md](docs/ANSWERS.md) | How answer mode chooses search / card / chat / local |
| [docs/CHANGES.md](docs/CHANGES.md) | Changelog |
| [docs/MOVES.md](docs/MOVES.md) | Historical path moves (old → new) |

---

## License / notes

Private project tree. Do not commit secrets (`.env`, `llm_keys.json`, `settings.json` are gitignored). Runtime data stays under `%APPDATA%\Lyra`.
