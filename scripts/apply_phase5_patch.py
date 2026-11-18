"""Phase 5 (option B) patch: "Show as a tab" switches for Translate, Sounds, Controls and Watch.

Why a script: some desktop files use CRLF line endings and the editing tool I have would turn them into LF. This script
changes every spot as raw text, keeps each file's own line endings, and is all-or-nothing: if any spot is not found exactly
once, NOTHING is written. Running it twice is safe (it says "already applied").

    python scripts/apply_phase5_patch.py            # apply
    python scripts/apply_phase5_patch.py --dry-run  # only check that every spot matches

Delete this file afterwards.
"""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent

# file -> list of (old, new). "old" must occur exactly once. If "new" is already in the file the edit is skipped.
EDITS: dict[str, list[tuple[str, str]]] = {}

# ---------------------------------------------------------------------------------------------------------------
# 1. The registry: the four optional tabs and the function that adds them to the fixed list.
# ---------------------------------------------------------------------------------------------------------------
EDITS["desktop/src/shared/core/destinations.ts"] = [
    (
        r"""// Sounds, Controls and Translate are NOT tabs any more: they have no entry here, so they are not on the""",
        r"""// (Settings > Look > Extra tabs can switch Translate, Sounds, Controls and Watch on as tabs: see OPTIONAL_TABS at the bottom.
// They are off by default and are NOT in DESTINATIONS, so the fixed registry that check-constellation.mjs checks does not change.)
// Sounds, Controls and Translate are NOT tabs any more: they have no entry here, so they are not on the""",
    ),
    (
        r"""  return destinationFor(view) ?? HIDDEN_DESTINATIONS.find((d) => d.view === view);
}""",
        r"""  return destinationFor(view) ?? HIDDEN_DESTINATIONS.find((d) => d.view === view);
}

/**
 * Tabs the user can switch on in Settings > Look > Extra tabs. They are OFF by default, so a fresh install has the same
 * wheel, dock and scroller as before. They are kept apart from DESTINATIONS on purpose (that list is the fixed registry
 * scripts/check-constellation.mjs checks); `tabsWith` adds the switched-on ones on top. Each of them still opens by voice
 * whether it is a tab or not (HIDDEN_DESTINATIONS / openableFor).
 * Group sizes with all four on (Info also holds Settings on the wheel): Talk 3, Media 4, Time 3, Info 3, Capture 3, Desk 4.
 * The limit is 4 tabs per group and 6 groups; the check script verifies this.
 */
export const OPTIONAL_TABS: Destination[] = [
  { view: "translate", label: "Translate", icon: "translate", page: 0, from: "#4aa3ff", to: "#5a45e0", evenodd: true },
  { view: "volume", label: "Sounds", icon: "speakerFill", page: 1, from: "#ff6b8a", to: "#e0245e" },
  { view: "watch", label: "Watch", icon: "play", page: 1, from: "#ff6b61", to: "#c4161c" },
  { view: "controls", label: "Controls", icon: "sliders", page: 5, from: "#46d4ee", to: "#1595b8", stroke: 2.2 },
];

/** The fixed tabs plus every optional tab that is switched on (`on` = UiExtras.optionalTabs; a missing key = off). Returns DESTINATIONS itself when none is on. */
export function tabsWith(on: Partial<Record<string, boolean>> | undefined): Destination[] {
  const extra = OPTIONAL_TABS.filter((d) => on?.[d.view] === true);
  return extra.length ? [...DESTINATIONS, ...extra] : DESTINATIONS;
}

/** Every tab that can exist (fixed + optional): what the wheel draws from, filtered by the list of views the island sends. */
export const ALL_TABS: Destination[] = [...DESTINATIONS, ...OPTIONAL_TABS];""",
    ),
]

# ---------------------------------------------------------------------------------------------------------------
# 2. State: the setting itself (localStorage extras, same place as Tab navigation) and the shared tab list.
# ---------------------------------------------------------------------------------------------------------------
EDITS["desktop/src/shared/core/state.ts"] = [
    (
        r"""import { FEATURE_FOR_ACTIVITY, FEATURE_FOR_VIEW, featureEnabled } from "./features";""",
        r"""import { FEATURE_FOR_ACTIVITY, FEATURE_FOR_VIEW, featureEnabled } from "./features";
import { tabsWith, type Destination } from "./destinations";""",
    ),
    (
        r"""  features: Partial<Record<string, boolean>>;""",
        r"""  features: Partial<Record<string, boolean>>;
  /** Optional tabs switched on in Settings > Look > Extra tabs (translate, volume, watch, controls). Missing key = off. See core/destinations.ts. */
  optionalTabs: Partial<Record<string, boolean>>;""",
    ),
    (
        r"""  features: {},
  islandScale: 0.9,""",
        r"""  features: {},
  optionalTabs: {},
  islandScale: 0.9,""",
    ),
    (
        r"""      if (saved.youtubeBlocked !== "skip" && saved.youtubeBlocked !== "open" && saved.youtubeBlocked !== "ask") delete saved.youtubeBlocked;""",
        r"""      if (saved.youtubeBlocked !== "skip" && saved.youtubeBlocked !== "open" && saved.youtubeBlocked !== "ask") delete saved.youtubeBlocked;
      if (!saved.optionalTabs || typeof saved.optionalTabs !== "object" || Array.isArray(saved.optionalTabs)) delete saved.optionalTabs;   // a bad value means: none are on""",
    ),
    (
        r"""    return !id || this.featureOn(id);
  }""",
        r"""    return !id || this.featureOn(id);
  }

  /** The tabs on the wheel, the dock and the scroller: the fixed registry plus any optional tab switched on (Settings > Look > Extra tabs). */
  tabs(): Destination[] {
    return tabsWith(this.extras.optionalTabs).filter((d) => this.viewAllowed(d.view));
  }

  /** One tab by view id (fixed or optional-and-on), or undefined. */
  tabFor(view: string): Destination | undefined {
    return this.tabs().find((d) => d.view === view);
  }""",
    ),
]

# ---------------------------------------------------------------------------------------------------------------
# 3. The three places that build a tab list: scroller, dock (context tab), wheel + island.
# ---------------------------------------------------------------------------------------------------------------
EDITS["desktop/src/windows/island/views/dockScroller.ts"] = [
    (
        r"""import { DESTINATIONS, type Destination } from "../../../shared/core/destinations";""",
        r"""import type { Destination } from "../../../shared/core/destinations";""",
    ),
    (
        r"""DESTINATIONS.filter((d) => State.viewAllowed(d.view)).sort((a, b) => rank(a) - rank(b))""",
        r"""[...State.tabs()].sort((a, b) => rank(a) - rank(b))""",
    ),
]
EDITS["desktop/src/windows/island/views/dock.ts"] = [
    (
        r"""import { destinationFor } from "../../../shared/core/destinations";""",
        r"""// The tab list (State.tabs / State.tabFor, core/state.ts) already includes the optional tabs switched on in Settings.""",
    ),
    (
        r"""const d = destinationFor(v);""",
        r"""const d = State.tabFor(v);""",
    ),
]
EDITS["desktop/src/windows/island/island.ts"] = [
    (
        r"""import { DESTINATIONS, destinationFor, openableFor } from "../../shared/core/destinations";""",
        r"""import { openableFor } from "../../shared/core/destinations";""",
    ),
    (
        r"""views: DESTINATIONS.filter((d) => State.viewAllowed(d.view)).map((d) => d.view),""",
        r"""views: State.tabs().map((d) => d.view),""",
    ),
    (
        r"""${destinationFor(view) && State.viewAllowed(destinationFor(view)!.view) ? "" """.rstrip(),
        r"""${State.tabFor(view) ? "" """.rstrip(),
    ),
    (
        r"""const dest = destinationFor(view);""",
        r"""const dest = State.tabFor(view);""",
    ),
]
EDITS["desktop/src/windows/wheel/wheel.ts"] = [
    (
        r"""import { DESTINATIONS, PAGES, type Destination } from "../../shared/core/destinations";""",
        r"""import { ALL_TABS, DESTINATIONS, PAGES, type Destination } from "../../shared/core/destinations";""",
    ),
    (
        r"""const on = [...DESTINATIONS.filter((d) => !o.views || o.views.includes(d.view)), SETTINGS_DEST];""",
        r"""const on = [...(o.views ? ALL_TABS.filter((d) => o.views!.includes(d.view)) : DESTINATIONS), SETTINGS_DEST];""",
    ),
]

# ---------------------------------------------------------------------------------------------------------------
# 4. Settings: the "Extra tabs" card (Look page), the backup file, and the registry spec (changed dot + reset).
# ---------------------------------------------------------------------------------------------------------------
EDITS["desktop/src/windows/settings/main.ts"] = [
    (
        r"""import { FEATURES, type FeatureDef } from "../../shared/core/features";""",
        r"""import { FEATURES, type FeatureDef } from "../../shared/core/features";
import { OPTIONAL_TABS, PAGES } from "../../shared/core/destinations";""",
    ),
    (
        r"""      return [display.look, islandCard(display.behaviour)];""",
        r"""      return [display.look, extraTabsCard(), islandCard(display.behaviour)];""",
    ),
    (
        r"""// Pages, by what you want to do (see the Phase A mapping). Every stored key keeps its name; only the place changed.""",
        r"""/** Settings > Look > Extra tabs. Translate, Sounds, Controls and Watch are voice-only by default: they still open by voice, and Lyra still opens
 *  them to show a result. Each switch here also puts that view on the tab wheel and in the scroller as a normal tab. The island follows at once
 *  (stored in UiExtras.optionalTabs, the same localStorage as Tab navigation). Labels = OPTIONAL_TABS labels (registry.ts uses the same ones). */
const EXTRA_TAB_HINTS: Record<string, string> = {
  translate: "Type or paste text and pick a language. By voice it keeps working either way: “translate hello to French”.",
  volume: "The volume of each app that is playing sound. By voice it keeps working either way: “set Spotify volume to 50”.",
  watch: "The YouTube player. A video you pick still opens here whether this is on or not; as a tab it says “Nothing to watch yet” until you pick one.",
  controls: "Quick system switches and the power buttons. By voice it keeps working either way: “shut down the PC”.",
};

function extraTabsCard(): HTMLElement {
  const rows = OPTIONAL_TABS.map((t) => item(
    t.label,
    `${EXTRA_TAB_HINTS[t.view] ?? ""} On the wheel it sits in the ${PAGES[t.page]?.label ?? ""} group.`,
    toggle(readExtras().optionalTabs?.[t.view] === true, (on) => {
      const next = { ...readExtras().optionalTabs };
      if (on) next[t.view] = true; else delete next[t.view];
      writeExtras({ optionalTabs: next });
    }),
  ));
  return card(
    "Extra tabs",
    h("div", { class: "hint", text: "These four are switched off, so the wheel and the scroller look as before. They keep working by voice either way. Switch one on to also find it as a tab." }),
    ...rows,
  );
}

// Pages, by what you want to do (see the Phase A mapping). Every stored key keeps its name; only the place changed.""",
    ),
    (
        r""""keepClipboard", "keepChat", "activities", "glow", "sound", "mochi"] as const;""",
        r""""keepClipboard", "keepChat", "optionalTabs", "activities", "glow", "sound", "mochi"] as const;""",
    ),
    (
        r"""  if (Object.keys(patch).length) writeExtras(patch as Partial<UiExtras>);""",
        r"""  if ("optionalTabs" in s && flags(s.optionalTabs)) {
    const clean: Record<string, boolean> = {};
    for (const t of OPTIONAL_TABS) { const v = (s.optionalTabs as Record<string, unknown>)[t.view]; if (typeof v === "boolean") clean[t.view] = v; }
    patch.optionalTabs = clean;
  }
  if (Object.keys(patch).length) writeExtras(patch as Partial<UiExtras>);""",
    ),
]
EDITS["desktop/src/windows/settings/registry.ts"] = [
    (
        r"""import { p2Cache, p2Put } from "./panels/p2_common";""",
        r"""import { p2Cache, p2Put } from "./panels/p2_common";
import { OPTIONAL_TABS } from "../../shared/core/destinations";""",
    ),
    (
        r"""  extra("look", "Tab navigation", "navStyle");""",
        r"""  extra("look", "Tab navigation", "navStyle");
  // Extra tabs (Translate, Sounds, Watch, Controls): off by default; "reset" switches the tab off again. Labels = the rows in main.ts (extraTabsCard).
  for (const t of OPTIONAL_TABS) {
    add({ page: "look", card: "Extra tabs", label: t.label, changed: () => readExtras().optionalTabs?.[t.view] === true,
          reset: () => { const next = { ...readExtras().optionalTabs }; delete next[t.view]; writeExtras({ optionalTabs: next }); } });
  }""",
    ),
]

# ---------------------------------------------------------------------------------------------------------------
# 5. The layout check: new assertions for the optional tabs, and the stale tab count (the Browser tab made it 15).
# ---------------------------------------------------------------------------------------------------------------
EDITS["desktop/scripts/check-constellation.mjs"] = [
    (
        r"""export { DESTINATIONS, PAGES } from""",
        r"""export { DESTINATIONS, OPTIONAL_TABS, PAGES, tabsWith } from""",
    ),
    (
        r"""// 3b. The real registry: 6 groups, 14 tabs,""",
        r"""// 3b. The real registry: 6 groups, 15 tabs,""",
    ),
    (
        r"""G.DESTINATIONS.length === 14, `14 tabs (""",
        r"""G.DESTINATIONS.length === 15, `15 tabs (""",
    ),
    (
        r"""ok(new Set(G.DESTINATIONS.map((d) => d.view)).size === G.DESTINATIONS.length, "no tab listed twice");""",
        r"""ok(new Set(G.DESTINATIONS.map((d) => d.view)).size === G.DESTINATIONS.length, "no tab listed twice");

// 3c. The optional tabs (Settings > Look > Extra tabs): off by default, never in the fixed registry, and with all of them on
//     no group goes over 4 tabs (Info also holds Settings on the wheel; Settings is not in the registry, so it is counted here).
ok(G.OPTIONAL_TABS.length === 4, `4 optional tabs (${G.OPTIONAL_TABS.length})`);
ok(G.OPTIONAL_TABS.every((d) => d.page >= 0 && d.page < G.PAGES.length), "every optional tab sits in a real group");
ok(G.OPTIONAL_TABS.every((d) => !G.DESTINATIONS.some((x) => x.view === d.view)), "optional tabs are not in the fixed registry");
ok(new Set(G.OPTIONAL_TABS.map((d) => d.view)).size === G.OPTIONAL_TABS.length, "no optional tab listed twice");
ok(G.tabsWith({}) === G.DESTINATIONS && G.tabsWith(undefined) === G.DESTINATIONS, "nothing extra is on by default");
{
  const all = G.tabsWith(Object.fromEntries(G.OPTIONAL_TABS.map((d) => [d.view, true])));
  const info = G.PAGES.findIndex((p) => p.id === "info");
  const per = G.PAGES.map((_, i) => all.filter((d) => d.page === i).length + (i === info ? 1 : 0));
  ok(all.length === G.DESTINATIONS.length + G.OPTIONAL_TABS.length, "all optional tabs switch on");
  ok(per.every((c) => c >= 2 && c <= 4), `with every optional tab on, each group has 2-4 tabs (${per})`);
  ok(G.PAGES.length <= 6, "still at most 6 groups");
  const one = G.tabsWith({ watch: true });
  ok(one.length === G.DESTINATIONS.length + 1 && one.some((d) => d.view === "watch"), "one optional tab can be on alone");
}""",
    ),
]


def convert(text: str, crlf: bool) -> str:
    return text.replace("\n", "\r\n") if crlf else text


def main() -> int:
    dry = "--dry-run" in sys.argv
    plan: dict[Path, bytes] = {}
    problems: list[str] = []
    applied = skipped = 0
    for rel, edits in EDITS.items():
        path = ROOT / rel
        if not path.exists():
            problems.append(f"{rel}: file not found")
            continue
        raw = path.read_bytes()
        crlf = b"\r\n" in raw
        text = raw.decode("utf-8")
        changed = False
        for old, new in edits:
            o, n = convert(old, crlf), convert(new, crlf)
            if n in text:
                skipped += 1
                continue
            hits = text.count(o)
            if hits != 1:
                problems.append(f"{rel}: expected exactly one match, found {hits} for: {old[:90]!r}")
                continue
            text = text.replace(o, n)
            applied += 1
            changed = True
        if changed:
            plan[path] = text.encode("utf-8")
    if problems:
        print("STOP, nothing was written:")
        for p in problems:
            print("  -", p)
        return 1
    if not plan:
        print("Phase 5 patch: already applied.")
        return 0
    if dry:
        print(f"Dry run OK: {applied} edit(s) would be applied in {len(plan)} file(s), {skipped} already there.")
        return 0
    for path, data in plan.items():
        path.write_bytes(data)
        print("patched", path.relative_to(ROOT))
    print(f"Done: {applied} edit(s), {skipped} already there.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
