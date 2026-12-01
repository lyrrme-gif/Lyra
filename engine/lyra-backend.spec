# -*- mode: python ; coding: utf-8 -*-
# PyInstaller spec: one-folder, windowed (no console) build of the Lyra backend.
# Build with scripts\build_backend.ps1. Output: engine\dist\lyra-backend\lyra-backend.exe
#
# Models (faster-whisper) are NOT bundled - engine/core/model_setup.py downloads
# them into %APPDATA%\Lyra\models on first run.
import os
from PyInstaller.utils.hooks import (
    collect_all, collect_data_files, collect_dynamic_libs, collect_submodules,
)

HERE = os.path.abspath(SPECPATH)            # the engine/ folder
ROOT = os.path.dirname(HERE)                # the repo root: the Python package is `engine`, imported as engine.core.main ...
import sys
sys.path.insert(0, ROOT)                    # collect_submodules("engine.actions") below must be able to import the package
os.environ["PYTHONPATH"] = ROOT + os.pathsep + os.environ.get("PYTHONPATH", "")      # ... also in PyInstaller's helper processes

datas, binaries, hiddenimports = [], [], []


def grab_all(pkg):
    """collect_all, but never fail the build because an optional package is absent."""
    try:
        d, b, h = collect_all(pkg)
    except Exception as e:  # noqa: BLE001
        print(f"[spec] skipping {pkg}: {e}")
        return
    datas.extend(d); binaries.extend(b); hiddenimports.extend(h)


def subs(pkg):
    try:
        hiddenimports.extend(collect_submodules(pkg))
    except Exception as e:  # noqa: BLE001
        print(f"[spec] skipping submodules of {pkg}: {e}")


# Speech: Whisper runtime (ctranslate2 DLLs, faster_whisper/assets VAD file, av, tokenizers)
for p in ("faster_whisper", "ctranslate2", "av", "tokenizers", "onnxruntime", "sherpa_onnx"):
    grab_all(p)
subs("huggingface_hub")

# Audio / TTS / recognition
for p in ("speech_recognition", "edge_tts", "pygame"):
    grab_all(p)
hiddenimports += ["pyaudio", "_portaudio", "audioop"]
# Offline voice (Kokoro), song-recognition loopback capture, icon helper.
for p in ("kokoro_onnx", "espeakng_loader", "phonemizer", "soundfile", "pyaudiowpatch", "onnxruntime", "shazamio", "shazamio_core"):
    grab_all(p)
hiddenimports += ["engine.features.apps.app_icons", "numpy"]
# Screen recording (Record tab, OBS only): imageio_ffmpeg carries the ffmpeg.exe that makes the recording thumbnails (without
# collecting it the built app says "ffmpeg wasn't found. Run pip install ..."). The recorder modules are imported lazily, so
# PyInstaller can't see them either.
for p in ("imageio_ffmpeg",):
    grab_all(p)
hiddenimports += ["engine.features.recording.screen_record", "engine.features.screen.screen_capture",
                  "engine.features.recording.record_hotkey", "engine.features.recording.obs_control"]
datas += collect_data_files("certifi")
subs("aiohttp")

# Windows audio sessions (ducking). comtypes builds COM wrappers at run time.
subs("comtypes")
subs("pycaw")
hiddenimports += ["comtypes.client", "comtypes.stream"]

# LLM + web search. search.py imports ddgs via importlib, so PyInstaller can't see it.
for p in ("openai", "ddgs", "duckduckgo_search", "primp"):
    grab_all(p)
hiddenimports += ["requests"]

# Desktop automation
for p in ("pyautogui", "pygetwindow", "pymsgbox", "pytweening", "pyscreeze", "pyperclip", "pywinauto"):
    subs(p)
hiddenimports += ["PIL.ImageGrab", "psutil"]

# Circle to Ask is imported dynamically by main's command/startup paths.
hiddenimports += ["engine.features.screen.circle_ask"]
# Modules the code loads by NAME at run time (importlib / a name list), so PyInstaller cannot see them:
#   actions/__init__.py (try_optional_action), command_pipeline.py (voice tabs), game_mode.py, ui_bridge.py (feature start list), agent.py
hiddenimports += [
    "engine.features.translate.translate_mode", "engine.features.recording.screen_record", "engine.features.screen.guide", "engine.features.files.file_index",
    "engine.features.tab_sync", "engine.features.wallpapers.wallpaper", "engine.features.power.controls",
    "engine.features.tab_wheel", "engine.features.alerts.proactive_extra", "engine.core.settings_voice", "engine.core.hotkeys",
    "engine.voice.ptt", "engine.bridge.ui",
    # Discord: routes_discord.py and the plugin (loaded by path) import the service lazily; the service imports rpc_client.
    "engine.features.discord", "engine.features.discord.service", "engine.features.discord.rpc_client",
]

# Our own packages (some are imported lazily inside functions)
for p in ("engine.actions", "engine.tools", "engine.shortcuts", "engine.computer"):
    subs(p)

# Optional features that import lazily or ship data files (templates, backends, models).
for p in ("onnx_asr", "winsdk", "keyring", "qrcode", "docx", "pptx", "pypdf",
          "simple_websocket_server", "pynput"):
    grab_all(p)
subs("screen_brightness_control")
hiddenimports += ["keyring.backends.Windows", "win32timezone"]

# Plugins are loaded from files at run time (plugins/loader.py globs app_path("plugins")/*.py),
# so PyInstaller can't see them: ship the folder as data. node_modules / lockfiles stay out.
def _plugin_files():
    base = os.path.join(HERE, "plugins")
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in dirs if d not in ("node_modules", "__pycache__")]
        for f in files:
            if f in ("package-lock.json",) or f.endswith(".pyc"):
                continue
            src = os.path.join(root, f)
            yield (src, os.path.join("plugins", os.path.relpath(root, base)).rstrip(os.sep + "."))
datas += list(_plugin_files())
# Intel PresentMon (MIT): reads the game's frame rate for the game-mode pill (features/games/fps_meter.py looks in <bundle>/bin).
for _pm in ("PresentMon.exe", "PresentMon-LICENSE.txt"):
    if os.path.isfile(os.path.join(HERE, "bin", _pm)):
        datas.append((os.path.join(HERE, "bin", _pm), "bin"))

# Read-only defaults shipped with the app (found via paths.app_path(...))
for name in ("contacts.example.json", "llm_keys.example.json"):
    if os.path.exists(os.path.join(HERE, name)):
        datas.append((os.path.join(HERE, name), "."))

icon = os.path.join(ROOT, "desktop", "src-tauri", "icons", "icon.ico")

a = Analysis(
    [os.path.join(HERE, "core", "main.py")],
    pathex=[ROOT],
    binaries=binaries,
    datas=datas,
    hiddenimports=sorted(set(hiddenimports)),
    hookspath=[],
    runtime_hooks=[],
    excludes=["PyQt6", "PyQt5", "PySide6", "tflite_runtime", "torch", "matplotlib", "IPython", "pytest"],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,      # one-folder: binaries go to COLLECT, not into the exe
    name="lyra-backend",
    debug=False,
    strip=False,
    upx=False,                  # UPX breaks/flags many DLLs; not worth it
    console=False,              # windowed: no console window
    icon=icon if os.path.exists(icon) else None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="lyra-backend",
)
