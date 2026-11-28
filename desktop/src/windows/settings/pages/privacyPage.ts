// Settings > Privacy & Memory: the "Confirmations" + "Your data" cards and the memory list (what Lyra remembers, with Forget / Clear all).
// Tidy 4 A5: moved out of main.ts, text unchanged. main.ts still builds the page from `privacyCards`, `privacyExtraCards` (panels/privacy.ts), `memoryHost` and `backupCard` (pages/backup.ts).

import { h, clear } from "../../../shared/views/dom";
import { lyra, flashSaved, confirmButton, card, item } from "../pageKit";
import { type Prefs, prefToggle } from "../prefs";
import { whenVisible } from "../lazy";

type MemItem = { key: string; value: string };
type MemSnapshot = { facts: MemItem[]; paths: MemItem[]; sites: MemItem[] };

export function memoryHost(): HTMLElement {
  const host = h("div", {});
  const GROUPS: [keyof MemSnapshot, string, string, string][] = [
    ["facts", "fact", "Things you told her to remember", "Facts"],
    ["paths", "path", "Folder nicknames", "Folders"],
    ["sites", "learned_site", "Websites she learned", "Sites"],
  ];

  const load = async () => {
    const r = await lyra("/memory");
    clear(host);
    if (!r.ok) {
      host.append(card("Memory", h("p", { class: "empty", text: r.error || "Could not load memory." })));
      return;
    }
    const snap = r.data as MemSnapshot;
    const total = GROUPS.reduce((n, [k]) => n + (snap[k]?.length ?? 0), 0);

    const refresh = h("button", { text: "Refresh" });
    refresh.addEventListener("click", () => void load());
    const clearAll = confirmButton("Clear all memory", "Click again to erase", async () => {
      const d = await lyra("/memory/clear", {});
      flashSaved(d.ok);
      void load();
    });
    if (total === 0) clearAll.setAttribute("disabled", "");

    const head = card(
      "Memory",
      item(
        "What Lyra remembers",
        `${total} item${total === 1 ? "" : "s"} stored on this PC (lyra_memory.db). Used in her answers; never shown to anyone else.`,
        h("span", { class: "spacer" }),
        refresh,
        clearAll,
      ),
    );
    host.append(head);

    for (const [key, kind, title] of GROUPS) {
      const rows = snap[key] ?? [];
      if (!rows.length) continue;
      const c = card(title);
      for (const m of rows) {
        const forget = h("button", { class: "danger", text: "Forget" });
        forget.addEventListener("click", async () => {
          forget.setAttribute("disabled", "");
          const d = await lyra("/memory/forget", { kind, key: m.key });
          flashSaved(d.ok);
          void load();
        });
        const row = item(m.key, null, h("span", { class: "val wrap", text: m.value }), h("span", { class: "spacer" }), forget);
        row.dataset.s += ` ${m.value} memory`.toLowerCase();
        c.append(row);
      }
      host.append(c);
    }
  };

  whenVisible(host, () => void load());
  return host;
}

export function privacyCards(p: Prefs): HTMLElement[] {
  return [
    card(
      "Your data",
      item(
        "Where it lives",
        "No telemetry. API keys, memory and settings stay on this PC; only your LLM provider and the voice service see what you ask.",
        h("span", { class: "val", text: "Local" }),
      ),
    ),
    card(
      "Confirmations",
      item(
        "Confirm before clicking",
        "Lyra asks for a yes before she clicks something on screen for you. Messages are different: she always reads one back and waits for your yes before sending, and that can't be switched off.",
        prefToggle(p, "confirm_before_click"),
      ),
    ),
  ];
}
