"""Island auto-hide: static parity checks between the TypeScript and Rust sides (offline, no build).

- autohide.ts `autoHidden()` and autohide.rs `hidden()` implement the same rule
- the Context fields (desktop / covering / sharing) and the packed bit flags agree
- lib.rs registers `autohide::context` and starts the watcher thread
- the stored setting (`islandAutoHide`) exists in settings.rs, state.ts, Settings and the Reset registry,
  and only "always" / "desktop" survive normalising
- the island FSM keeps its suppress / peek / dodge API and island.ts wires it to the context
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3] / "desktop"
SRC = ROOT / "src"
TAURI = ROOT / "src-tauri" / "src"


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


TS = read(SRC / "shared" / "core" / "autohide.ts")
RS = read(TAURI / "autohide.rs")


class RuleParity(unittest.TestCase):
    def test_ts_rule(self):
        body = re.search(r"export function autoHidden\([^)]*\):\s*boolean\s*\{(.*?)\n\}", TS, flags=re.S)
        self.assertIsNotNone(body, "autoHidden() missing in autohide.ts")
        code = body.group(1)
        self.assertRegex(code, r"if \(ctx\.sharing\) return true")
        self.assertRegex(code, r'mode === "desktop"\) return !ctx\.desktop')
        self.assertRegex(code, r"return false")

    def test_rust_rule(self):
        body = re.search(r"pub fn hidden\(mode: &str, ctx: Context\) -> bool \{(.*?)\n\}", RS, flags=re.S)
        self.assertIsNotNone(body, "hidden() missing in autohide.rs")
        code = body.group(1)
        self.assertRegex(code, r"if ctx\.sharing \{\s*return true;")
        self.assertRegex(code, r'"desktop" => !ctx\.desktop')
        self.assertRegex(code, r"_ => false")

    def test_screen_sharing_wins_in_every_mode(self):
        # Neither side may look at the mode before it has looked at `sharing`.
        self.assertLess(TS.index("ctx.sharing"), TS.index('mode === "desktop"'))
        self.assertLess(RS.index("ctx.sharing"), RS.index('"desktop" =>'))


class ContextShape(unittest.TestCase):
    FIELDS = ("desktop", "covering", "sharing")

    def test_ts_interface_fields(self):
        iface = re.search(r"export interface AutoHideContext \{(.*?)\}", TS, flags=re.S).group(1)
        self.assertEqual(re.findall(r"^\s*(\w+):\s*boolean;", iface, flags=re.M), list(self.FIELDS))

    def test_rust_struct_fields_and_camel_case(self):
        struct = re.search(r"pub struct Context \{(.*?)\}", RS, flags=re.S).group(1)
        self.assertEqual(re.findall(r"pub (\w+): bool", struct), list(self.FIELDS))
        self.assertIn('rename_all = "camelCase"', RS)

    def test_rust_bit_flags_are_distinct_powers_of_two(self):
        flags = dict(re.findall(r"const (DESKTOP|COVERING|SHARING): u8 = (\d+);", RS))
        self.assertEqual(set(flags), {"DESKTOP", "COVERING", "SHARING"})
        values = sorted(int(v) for v in flags.values())
        self.assertEqual(values, [1, 2, 4])

    def test_nothing_hides_before_the_first_look(self):
        # page default and Rust start value both mean "on the desktop, not sharing"
        self.assertRegex(TS, r"DEFAULT_CONTEXT: AutoHideContext = \{ desktop: true, covering: false, sharing: false \}")
        self.assertRegex(RS, r"static CTX: AtomicU8 = AtomicU8::new\(DESKTOP\)")

    def test_pack_unpack_cover_all_fields(self):
        for name in ("desktop", "covering", "sharing"):
            self.assertIn(f"self.{name}", RS)
            self.assertIn(f"{name}: v &", RS)


class ModesAndNormalising(unittest.TestCase):
    def test_modes(self):
        self.assertRegex(TS, r'export type AutoHideMode = "always" \| "desktop";')
        ids = re.findall(r'\{ id: "(\w+)", label:', TS)
        self.assertEqual(ids, ["always", "desktop"])

    def test_ts_normalise_keeps_only_desktop(self):
        self.assertRegex(TS, r'return v === "desktop" \? v : "always"')

    def test_rust_normalise_matches(self):
        settings = read(TAURI / "settings.rs")
        self.assertRegex(settings, r'if s\.island_auto_hide != "desktop" \{\s*s\.island_auto_hide = default_auto_hide\(\);')
        self.assertRegex(settings, r"fn default_auto_hide\(\) -> String \{\s*\"always\"")


class RustWiring(unittest.TestCase):
    def test_lib_registers_command_and_starts_thread(self):
        lib = read(TAURI / "lib.rs")
        self.assertIn("mod autohide;", lib)
        self.assertIn("autohide::context,", lib)
        self.assertIn("autohide::start(&handle);", lib)

    def test_event_goes_to_the_island_window_on_change_only(self):
        self.assertIn('emit_to(crate::island::WINDOW_LABEL, "context", next)', RS)
        self.assertRegex(RS, r"if next != current\(\)")

    def test_own_window_keeps_the_last_answer(self):
        self.assertRegex(RS, r"Foreground::Own => \{\}")

    def test_platform_exposes_the_probes(self):
        windows = read(TAURI / "platform" / "windows.rs") if (TAURI / "platform" / "windows.rs").exists() else ""
        mod = read(TAURI / "platform" / "mod.rs") if (TAURI / "platform" / "mod.rs").exists() else ""
        text = windows + mod
        for fn in ("fn foreground", "fn screen_sharing"):
            self.assertIn(fn, text, fn)


class SettingsPlumbing(unittest.TestCase):
    def test_bridge_calls_context(self):
        bridge = read(SRC / "shared" / "core" / "bridge.ts")
        self.assertIn('call<AutoHideContext>("context")', bridge)
        self.assertIn('"context"', re.search(r"QUIET_CMDS = new Set\(\[(.*?)\]\)", bridge, flags=re.S).group(1))

    def test_ts_watch_context_listens_to_the_event(self):
        self.assertIn('onEvent<AutoHideContext>("context", handler)', TS)

    def test_setting_is_in_state_and_defaults_to_always(self):
        state = read(SRC / "shared" / "core" / "state.ts")
        self.assertIn("islandAutoHide: AutoHideMode;", state)
        self.assertRegex(state, r'islandAutoHide: "always"')

    def test_setting_is_in_rust_settings(self):
        settings = read(TAURI / "settings.rs")
        self.assertIn("pub island_auto_hide: String", settings)
        self.assertRegex(settings, r"island_auto_hide: default_auto_hide\(\)")

    def test_settings_row_backup_and_reset(self):
        # Tidy 4 A6: the Auto-hide row (inside islandCard) moved from main.ts to pages/lookPage.ts; the assertions are unchanged.
        look = read(SRC / "windows" / "settings" / "pages" / "lookPage.ts")
        self.assertIn('item("Auto-hide"', look)
        self.assertRegex(look, r"for \(const m of AUTOHIDE_MODES\)")
        # Tidy 4 A3: the backup file's key list moved from main.ts to pages/backup.ts
        backup = read(SRC / "windows" / "settings" / "pages" / "backup.ts")
        self.assertRegex(backup, r'UI_KEYS = \[[^\]]*"islandAutoHide"')
        registry = read(SRC / "windows" / "settings" / "registry.ts")
        self.assertIn('setting("look", "Auto-hide", "islandAutoHide")', registry)


class IslandWiring(unittest.TestCase):
    FSM = read(SRC / "windows" / "island" / "fsm.ts")
    ISLAND = read(SRC / "windows" / "island" / "island.ts")
    # Tidy 3 slice 5: the cursor / dodge / wake-gesture code (and its tunables) moved into islandPointer.ts: read both, every assertion below is unchanged.
    ISLAND += "\n" + read(SRC / "windows" / "island" / "islandPointer.ts")

    def test_fsm_api(self):
        for member in ("suppressed = false", "dodging = false", "setSuppressed(", "peek()", "reveal()", "dodge()", "endDodge()",
                       "activityLive:"):
            self.assertIn(member, self.FSM, member)

    def test_suppressed_notch_never_stays_compact(self):
        self.assertRegex(self.FSM, r"if \(next === \"petit\" && this\.suppressed && !this\.peeking\) next = \"hidden\"")
        self.assertRegex(self.FSM, r"return this\.keepCompact && !this\.suppressed && !this\.dodging")

    def test_turning_it_on_retracts_only_the_compact_notch(self):
        body = re.search(r"setSuppressed\(on: boolean.*?\n  \}", self.FSM, flags=re.S).group(0)
        self.assertIn('if (this.state === "petit") this.transition("hidden")', body)
        self.assertNotIn('"home"', body)   # an open panel was asked for: it stays

    def test_live_activity_keeps_the_notch_until_it_ends(self):
        self.assertRegex(self.FSM, r"this\.suppressed && this\.state === \"petit\" && this\.activityLive\(\)\) \{ this\.schedulePetitHide\(\)")

    def test_island_subscribes_and_syncs(self):
        self.assertIn("watchContext((c) => { this.autoCtx = c; this.syncAutoHide(); })", self.ISLAND)
        self.assertRegex(self.ISLAND, r"autoHidden\(normalizeAutoHide\(State\.settings\.islandAutoHide\), this\.autoCtx\)")
        self.assertIn("this.fsm.setSuppressed(on,", self.ISLAND)

    def test_activity_sources_feed_the_fsm(self):
        line = re.search(r"this\.fsm\.activityLive = \(\) => (.*?);", self.ISLAND).group(1)
        for flag in ("volumeHudOn", "toastOn", "pulseOn", "lyraStatusKind"):
            self.assertIn(flag, line)

    def test_wake_gesture_uses_dwell_when_auto_hidden(self):
        self.assertIn("const AUTOHIDE_DWELL_MS = 450;", self.ISLAND)
        self.assertIn("const dwellMs = this.fsm.suppressed ? AUTOHIDE_DWELL_MS : WAKE_DWELL_MS;", self.ISLAND)

    def test_pointer_dodge_is_covered(self):
        # MrSohaib's dodge shares the FSM: keep its entry points and tunables in place
        self.assertIn("const DODGE_ENABLED = true;", self.ISLAND)
        self.assertRegex(self.ISLAND, r"const DODGE_HOLD_MS = \d+;")
        self.assertIn("readExtras().pointerDodge", self.ISLAND)
        self.assertIn("this.fsm.dodge()", self.ISLAND)


if __name__ == "__main__":
    unittest.main()
