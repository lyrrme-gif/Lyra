"""Tidy 7: readable names for test_p1_* .. test_p8_* and a few P-symbols. Run from the repo root.
Never touches setting keys / page ids like `p2_dictation` (saved data). Uses `git mv`, then rewrites references."""
import pathlib, re, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
T = ROOT / "engine" / "tests"
FILES = {
    "voice/test_p1_bench": "test_stt_bench", "voice/test_p1_downloader": "test_stt_downloader",
    "voice/test_p1_engines": "test_stt_engines", "voice/test_p1_languages": "test_stt_languages",
    "voice/test_p2_api": "test_dictation_api", "voice/test_p2_clean": "test_dictation_clean",
    "voice/test_p2_env": "test_dictation_env", "voice/test_p2_hotkey": "test_dictation_hotkey",
    "voice/test_p2_pipeline": "test_dictation_pipeline", "voice/test_p2_stores": "test_dictation_stores",
    "voice/test_p2_text": "test_dictation_text", "voice/test_p3_stats": "test_dictation_stats",
    "bridge/test_p8_api": "test_updates_api", "bridge/test_p8_bridge": "test_updates_bridge",
    "core/test_p8_updater": "test_updater", "core/test_p6_startup_setting": "test_startup_setting",
    "desktop/test_p4_contrast": "test_design_contrast", "desktop/test_p4_design_files": "test_design_files",
    "desktop/test_p4_shortcuts": "test_design_shortcuts", "notetaker/test_p7_notetaker": "test_notetaker",
}
SYMBOLS = {"buildP2Panels": "buildDictationPanels", "registerP2": "registerDictationPanels",
           "P2Kit": "DictationKit", "p0KeyStatus": "mountKeyStatus", "registerP4": "registerPageExtras"}
apply = "--apply" in sys.argv

for old, new in FILES.items():
    src, dst = T / (old + ".py"), T / (old.split("/")[0] + "/" + new + ".py")
    if not src.exists() or dst.exists():
        print("PROBLEM", old, "src exists:", src.exists(), "dst exists:", dst.exists()); sys.exit(1)
print(len(FILES), "test files to rename,", len(SYMBOLS), "symbols")
if not apply:
    print("dry run. --apply to do it"); sys.exit(0)

for old, new in FILES.items():
    d = old.split("/")[0]
    subprocess.run(["git", "mv", str(T / (old + ".py")), str(T / d / (new + ".py"))], cwd=ROOT, check=True)

name_map = {o.split("/")[1]: n for o, n in FILES.items()}
name_map.update({"tests.test_p8_api": "tests.test_updates_api"})
changed = []
for base in (ROOT / "engine", ROOT / "desktop" / "src"):
    for p in base.rglob("*"):
        if p.suffix not in (".py", ".ts") or "node_modules" in p.parts or "__pycache__" in p.parts or "venv" in p.parts:
            continue
        raw = p.read_bytes()
        try:
            s = raw.decode("utf-8")
        except UnicodeDecodeError:
            continue
        t = s
        for o, n in name_map.items():
            t = re.sub(r"\b" + re.escape(o) + r"\b", n, t)
        for o, n in SYMBOLS.items():
            t = re.sub(r"\b" + re.escape(o) + r"\b", n, t)
        t = t.replace('-p "test_p2_*.py"', '-p "test_dictation_*.py"').replace("backend/tests/test_p4_shortcuts.py", "engine/tests/desktop/test_design_shortcuts.py")
        if t != s:
            p.write_bytes(t.encode("utf-8")); changed.append(str(p.relative_to(ROOT)))
print("rewrote references in", len(changed), "files:"); print("\n".join(changed))
