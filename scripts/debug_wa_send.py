"""Diagnostic for engine/tests/plugins/test_wa_media.py::test_send_media_sends_an_outbox_file_then_deletes_it

Runs the real bridge.js against the fake Baileys with the same 4 send_media commands as the test, then prints
every RAW stdout line (repr) and stderr. Runs twice: with the test's 0.6 s gap and with a 2.5 s gap.
Not part of the product and not a test: delete it once test_wa_media passes.

    cd D:\\App\\Download\\Lyra
    python scripts/debug_wa_send.py > wa_debug.txt 2>&1
"""
import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FAKE = ROOT / "engine" / "tests" / "plugins" / "wa_fake_baileys.js"
BRIDGE = ROOT / "engine" / "plugins" / "whatsapp_bridge" / "bridge.js"
SARA = "212600000001@s.whatsapp.net"


def run(gap, traced=False):
    tmp = Path(tempfile.mkdtemp())
    bridge = BRIDGE
    if traced:      # temporary copy of bridge.js with stderr trace lines (the real file is not touched)
        src = BRIDGE.read_text(encoding="utf-8")
        src = src.replace("    await sock.sendMessage(to, content);\n    out({ event: \"sent\", to, ok: true });",
                          "    console.error('T before send', cmd.name);\n    const r = await sock.sendMessage(to, content);\n    console.error('T after send', cmd.name, typeof r);\n    out({ event: \"sent\", to, ok: true });")
        src = src.replace("  } catch (e) {\n    out({ event: \"sent\"", "  } catch (e) {\n    console.error('T caught', cmd.name, String(e && e.stack || e));\n    out({ event: \"sent\"")
        src = src.replace("    if (file) { try { fs.unlinkSync(file); }", "    console.error('T finally', cmd.name, file);\n    if (file) { try { fs.unlinkSync(file); }")
        src = src.replace('"use strict";', '"use strict";\nprocess.on("unhandledRejection", (e) => console.error("T unhandledRejection", e));\nprocess.on("uncaughtException", (e) => console.error("T uncaught", e));', 1)
        bridge = tmp / "bridge_traced.js"
        bridge.write_text(src, encoding="utf-8")
        print("traced copy: markers found =", [m in src for m in ("T before send", "T caught", "T finally", "T unhandledRejection")])
    try:
        (tmp / "outbox").mkdir()
        (tmp / "outbox" / "a1.png").write_bytes(b"\x89PNG-fake")
        (tmp / "outbox" / "d1.pdf").write_bytes(b"%PDF-fake-bytes")
        (tmp / "precious.txt").write_text("not for WhatsApp")
        o = tmp / "outbox"
        cmds = [
            {"cmd": "send_media", "to": SARA, "path": str(o / "a1.png"), "name": "a1.png", "mime": "image/png", "kind": "image", "caption": "look"},
            {"cmd": "send_media", "to": SARA, "path": str(o / "d1.pdf"), "name": "d1.pdf", "mime": "application/pdf", "kind": "file"},
            {"cmd": "send_media", "to": SARA, "path": str(tmp / "precious.txt"), "name": "p.txt", "mime": "text/plain", "kind": "file"},
            {"cmd": "send_media", "to": SARA, "path": str(o / ".." / "precious.txt"), "name": "p.txt", "mime": "text/plain", "kind": "file"},
        ]
        proc = subprocess.Popen(
            ["node", "-r", str(FAKE), str(bridge), str(tmp / "auth"), str(tmp / "media"), str(tmp / "outbox")],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        t0 = time.time()
        proc.stdin.write(json.dumps({"cmd": "config", "media": False}) + "\n")
        proc.stdin.flush()
        time.sleep(2.5)
        for c in cmds:
            print(f"[{time.time() - t0:5.2f}s] sending {c['name']}")
            proc.stdin.write(json.dumps(c) + "\n")
            proc.stdin.flush()
            time.sleep(gap)
        proc.stdin.write('{"cmd":"quit"}\n')
        proc.stdin.flush()
        out, err = proc.communicate(timeout=20)
        print(f"--- gap {gap}s: returncode {proc.returncode}")
        for line in out.splitlines():
            if '"event":"sent"' in line or '"event":"fake_sent"' in line or '"event":"error"' in line or not line.startswith("{"):
                print("  OUT", repr(line))
        print("  STDERR:", repr(err))
        print("  outbox left:", sorted(p.name for p in o.iterdir()))
    finally:
        shutil.rmtree(tmp, True)


if __name__ == "__main__":
    print("node:", shutil.which("node"))
    run(0.6, traced=True)
