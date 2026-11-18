// Settings → Privacy & Memory → Activity log and Screen access.
// The activity log (engine/features/activity_log.py) keeps the command text and Lyra's short reply, on this PC only, so
// "what did I do today" and "undo that" work. This card shows it, switches it off and clears it (route /p9/activity).

import { h, clear } from "../../../shared/views/dom";
import { whenVisible } from "../lazy";
import { api, button, textInput } from "./panelBasics";
import { badge, fmtAgo, prefSwitch, type Kit, type PrefsLike } from "./panelKit";
import { StatusPill } from "../uiKit";

interface Entry { id: number; t: number; kind: string; cmd: string; reply: string; undoable: boolean; undone: boolean }

export function privacyExtraCards(kit: Kit, privacy: PrefsLike): HTMLElement[] {
  const list = h("div", { class: "p9-alog" });
  const count = h("span", { class: "hint", text: "" });
  const search = textInput("", "Search your activity", "14rem");
  let timer = 0;

  async function load(): Promise<void> {
    const r = await api(`/p9/activity?limit=60&q=${encodeURIComponent(search.value.trim())}`);
    clear(list);
    if (!r.ok) { list.append(h("div", { class: "hint", text: r.error || "Can't reach Lyra — is she running?" })); return; }
    const items = (r.data.items ?? []) as Entry[];
    count.textContent = `${r.data.count} saved${r.data.enabled === false ? " · logging is off" : ""}`;
    if (!items.length) list.append(h("div", { class: "hint", text: search.value ? "Nothing matches." : "Nothing logged yet." }));
    for (const e of items) {
      list.append(h("div", { class: "p9-aentry" },
        h("span", { class: "p9-atime", text: fmtAgo(e.t), title: new Date(e.t * 1000).toLocaleString() }),
        h("div", { class: "p9-amain" },
          h("div", { class: "p9-acmd" }, e.cmd || "(no text)", e.undone ? badge("Undone", "warn") : e.undoable ? badge("Can undo", "info") : null),
          e.reply ? h("div", { class: "hint", text: e.reply }) : null)));
    }
  }
  search.addEventListener("input", () => { window.clearTimeout(timer); timer = window.setTimeout(() => void load(), 200); });

  const logCard = kit.card("Activity log",
    kit.item("Keep an activity log", "Remembers what you asked Lyra to do and what she answered, so she can tell you what you did today and undo the last thing. Only the command text and her short reply are kept, on this PC, never what you type into other apps. Off means nothing new is written.",
      prefSwitch(kit, privacy, "activity_log_enabled", true)),
    h("div", { class: "item" }, h("div", { class: "row" }, search, count, button("Refresh", () => void load())), list),
    kit.item("Clear the log", "Deletes every entry. “What did I do today” will start empty.",
      kit.confirmButton("Clear log", "Click again to clear", async () => {
        const r = await api("/p9/activity", { op: "clear", confirm: true });
        kit.flashSaved(r.ok);
        await load();
      })));
  whenVisible(logCard, () => void load(), "activity-log");

  const screenCard = kit.card("Screen access",
    kit.item("When Lyra looks at your screen", "Only when you ask (for example “what's on my screen?”) or while she explains something, and one frame at a time. There is no background watching, so there is nothing to switch on. Only text from the picture can reach an AI model.",
      StatusPill("ok", "On request only")));

  return [logCard, screenCard];
}
