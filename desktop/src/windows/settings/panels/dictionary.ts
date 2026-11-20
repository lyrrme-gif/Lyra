// Settings → Dictation → Dictionary and Snippets (backend: engine/voice/dictionary_store.py and engine/actions/snippets.py,
// routes /p9/dictionary and /p9/snippets). Both only ever live on this PC.
//   Dictionary: names and jargon the speech engine should get right, and "what it writes -> what you want" replacements.
//   Snippets:   short texts you type often; say the trigger while dictating (or "type my email") and the full text appears.

import { h, clear } from "../../../shared/views/dom";
import { Banner } from "../uiKit";
import { api, button, textInput, type DictationKit } from "./panelBasics";
import { whenVisible } from "../lazy";

interface Dict { words: string[]; replacements: Array<{ from: string; to: string }>; limits: { words: number; replacements: number }; changed?: boolean }
interface Snip { name: string; text: string; trigger: string }

/** A removable pill: the label, and a small × that asks `onRemove`. */
function chip(label: string, onRemove: () => void, title = ""): HTMLElement {
  const x = h("button", { type: "button", class: "p9-x", "aria-label": `Remove ${label}`, text: "×" });
  x.addEventListener("click", onRemove);
  return h("span", { class: "p9-chip static", title }, h("span", { text: label }), x);
}

export function dictionaryPanel(kit: DictationKit): HTMLElement {
  const { card, item, confirmButton } = kit;
  const note = h("div", { class: "hint", role: "status", "aria-live": "polite" });
  const words = h("div", { class: "p9-chips" });
  const reps = h("div", { class: "p9-replist" });
  const wordCount = h("span", { class: "hint" });
  const repCount = h("span", { class: "hint" });

  const post = async (body: Record<string, unknown>): Promise<void> => {
    const r = await api("/p9/dictionary", body);
    if (!r.ok) { note.textContent = r.error || "Could not save."; kit.flashSaved(false); return; }
    const d = r.data as unknown as Dict;
    note.textContent = d.changed === false ? "That one is already there (or the list is full)." : "";
    kit.flashSaved(true);
    paint(d);
  };

  function paint(d: Dict): void {
    clear(words);
    clear(reps);
    wordCount.textContent = `${d.words.length} of ${d.limits.words}`;
    repCount.textContent = `${d.replacements.length} of ${d.limits.replacements}`;
    if (!d.words.length) words.append(h("div", { class: "hint", text: "No words yet. Add a name or a word the speech engine keeps getting wrong." }));
    for (const w of d.words) words.append(chip(w, () => void post({ op: "remove_word", word: w })));
    if (!d.replacements.length) reps.append(h("div", { class: "hint", text: "No replacements yet." }));
    for (const r of d.replacements) {
      reps.append(h("div", { class: "p9-rep" },
        h("span", { class: "p9-rep-from", text: r.from }), h("span", { class: "p9-arrow", "aria-hidden": "true", text: "→" }), h("span", { class: "p9-rep-to", text: r.to || "(nothing: it is deleted)" }),
        button("Remove", () => void post({ op: "remove_replacement", from: r.from }))));
    }
  }

  async function load(): Promise<void> {
    const r = await api("/p9/dictionary");
    if (!r.ok) { clear(words); words.append(h("div", { class: "hint", text: r.error || "Can't reach Lyra — is she running?" })); return; }
    paint(r.data as unknown as Dict);
  }

  // ── add a word ──
  const wordIn = textInput("", "A name or word, for example Anouk or Kubernetes", "20rem");
  const addWord = (): void => {
    const w = wordIn.value.trim();
    if (!w) return;
    wordIn.value = "";
    void post({ op: "add_word", word: w });
  };
  wordIn.addEventListener("keydown", (e) => { if (e.key === "Enter") addWord(); });

  // ── add a replacement ──
  const fromIn = textInput("", "What the recognizer writes: gonna", "12rem");
  const toIn = textInput("", "What you want: going to", "12rem");
  const addRep = (): void => {
    const a = fromIn.value.trim();
    const b = toIn.value.trim();
    if (!a) return;
    fromIn.value = "";
    toIn.value = "";
    void post({ op: "set_replacement", from: a, to: b });
  };
  const addRepClick = addRep;
  toIn.addEventListener("keydown", (e) => { if (e.key === "Enter") addRep(); });

  const top = card("Words and names",
    item("Add a word", "Names, brands and jargon. They are passed to the speech engine as hints, and a word with capitals or digits (iPhone, GitHub) is also fixed when it comes out in lower case.", wordIn, button("Add", addWord, "primary")),
    h("div", { class: "item" }, h("div", { class: "row" }, h("label", { text: "Your words" }), wordCount), words));
  const mid = card("Replacements",
    item("Add a replacement", "Whenever the text contains the left side as a whole word, it becomes the right side. Capitals are ignored and punctuation is kept. Leave the right side empty to delete a word you never want.", fromIn, toIn, button("Add", addRepClick, "primary")),
    h("div", { class: "item" }, h("div", { class: "row" }, h("label", { text: "Your replacements" }), repCount), reps));
  const wipe = card("Start over",
    item("Clear the dictionary", "Removes every word and replacement. Snippets are not touched. This cannot be undone.",
      confirmButton("Clear dictionary", "Click again to clear", async () => { await post({ op: "clear", confirm: true }); })),
    h("div", { class: "p9-pad" }, note));
  const root = h("div", {}, top, mid, wipe);
  whenVisible(root, () => void load(), "dictionary");
  return root;
}

export function snippetsPanel(kit: DictationKit): HTMLElement {
  const { card, item, toggle, confirmButton } = kit;
  const list = h("div", { class: "p9-slist" });
  const note = h("div", { class: "hint", role: "status", "aria-live": "polite" });
  let all: Snip[] = [];
  let editing = "";                                             // the stored name being edited ("" = a new snippet)
  let maxText = 4000;

  const nameIn = textInput("", "Name, for example email", "14rem");
  const trigIn = textInput("", "Phrase to say (empty = the name)", "16rem");
  const text = h("textarea", { class: "p9-area", rows: "4", placeholder: "The text that gets typed", spellcheck: "false", "aria-label": "Snippet text" }) as HTMLTextAreaElement;
  const insertOn = toggle(true, (v) => { trigIn.disabled = !v; });
  const saveBtn = button("Save snippet", () => void saveIt(), "primary");
  const cancelBtn = button("Cancel", () => reset());
  cancelBtn.hidden = true;
  const formTitle = h("span", { class: "hint", text: "" });

  function reset(): void {
    editing = "";
    nameIn.value = "";
    trigIn.value = "";
    text.value = "";
    trigIn.disabled = false;
    insertOn.classList.add("on");
    insertOn.setAttribute("aria-checked", "true");
    insertOn.setAttribute("aria-pressed", "true");
    cancelBtn.hidden = true;
    saveBtn.textContent = "Save snippet";
    formTitle.textContent = "";
  }

  function edit(s: Snip): void {
    editing = s.name;
    nameIn.value = s.name;
    text.value = s.text;
    const dictating = !!s.trigger;
    trigIn.value = s.trigger && s.trigger !== s.name ? s.trigger : "";
    trigIn.disabled = !dictating;
    insertOn.classList.toggle("on", dictating);
    insertOn.setAttribute("aria-checked", String(dictating));
    insertOn.setAttribute("aria-pressed", String(dictating));
    cancelBtn.hidden = false;
    saveBtn.textContent = "Save changes";
    formTitle.textContent = `Editing “${s.name}”`;
    nameIn.focus();
  }

  async function saveIt(): Promise<void> {
    const name = nameIn.value.trim();
    const dictating = insertOn.classList.contains("on");
    const body: Record<string, unknown> = { op: "set", name, text: text.value, trigger: dictating ? (trigIn.value.trim() || name) : "" };
    const r = await api("/p9/snippets", body);
    if (!r.ok) { note.textContent = r.error || "Could not save."; kit.flashSaved(false); return; }
    if (editing && editing.toLowerCase() !== name.toLowerCase()) await api("/p9/snippets", { op: "delete", name: editing });   // it was renamed
    note.textContent = "";
    kit.flashSaved(true);
    reset();
    await load();
  }

  function paint(): void {
    clear(list);
    if (!all.length) { list.append(h("div", { class: "hint", text: "No snippets yet. Add one below, or say “save snippet email as me@example.com”." })); return; }
    for (const s of all) {
      const preview = s.text.replace(/\s+/g, " ").slice(0, 90) + (s.text.length > 90 ? "…" : "");
      list.append(h("div", { class: "p9-srow" },
        h("div", { class: "p9-smain" },
          h("div", { class: "p9-mtitle" }, s.name, s.trigger ? h("span", { class: "p9-badge info", text: `say “${s.trigger}”` }) : h("span", { class: "p9-badge idle", text: "voice command only" })),
          h("div", { class: "p9-mprev", text: preview })),
        h("div", { class: "p9-mbtns" },
          button("Edit", () => edit(s)),
          confirmButton("Delete", "Click again to delete", async () => {
            await api("/p9/snippets", { op: "delete", name: s.name });
            if (editing === s.name) reset();
            await load();
          }))));
    }
  }

  async function load(): Promise<void> {
    const r = await api("/p9/snippets");
    if (!r.ok) { clear(list); list.append(h("div", { class: "hint", text: r.error || "Can't reach Lyra — is she running?" })); return; }
    all = (r.data.snippets ?? []) as Snip[];
    maxText = Number(r.data.limits?.text ?? 4000);
    text.maxLength = maxText;
    paint();
  }

  const have = card("Your snippets", h("div", { class: "item" }, list));
  const form = card("Add or change a snippet",
    item("Name", "What you call it. “type my email” (or “type snippet email”) types it into the window in front.", nameIn),
    item("Insert while dictating", "When on, saying the phrase while you dictate puts the full text in. The phrase defaults to the name; use something unusual so an everyday word never fires by accident.", insertOn, trigIn),
    item("Text", "Up to 4000 characters. Line breaks are kept.", text),
    h("div", { class: "item" }, h("div", { class: "row" }, formTitle, saveBtn, cancelBtn), note),
    h("div", { class: "p9-pad" }, Banner("warn", "Snippets are stored as plain text", "Do not keep passwords in them. Lyra never reads a snippet aloud; she only says which one she typed.")));
  const wipe = card("Start over",
    item("Delete every snippet", "This cannot be undone. The dictionary is not touched.",
      confirmButton("Delete all", "Click again to delete everything", async () => {
        for (const s of all) await api("/p9/snippets", { op: "delete", name: s.name });
        reset();
        await load();
      })));
  const root = h("div", {}, have, form, wipe);
  whenVisible(root, () => void load(), "snippets");
  return root;
}
