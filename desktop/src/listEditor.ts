// listEditor.ts: a list the user builds by CHOOSING, never by typing paths. Used by Settings > Shortcuts (both sides) and Settings > Edge docks (both docks).
// Each chosen button is a row (move up, move down, remove). "Add a button..." offers the island's own functions, the installed apps, the Windows window to pick a file or folder, and a web link.

// invoke = call a Rust command (list the apps, open the pick window).
import { invoke } from "@tauri-apps/api/core";
// The "make an element" helper.
import { make } from "./musicPreview";
// A short name for a path or link.
import { nameOf } from "./edgeItems";

// One thing that can be on the list: the word that is saved and the name that is shown.
export type Choice = { value: string; label: string };

// What the editor needs to know.
export type ListEditor = {
  // Read what is on the list NOW (read again at every change, the pick window can stay open a long time).
  read: () => string[];
  // Save the new list.
  write: (values: string[]) => void;
  // The ready-made things that can be added.
  choices: Choice[];
  // True = apps, files, folders and web links can be added too.
  apps: boolean;
  // The most entries.
  max: number;
};

// The installed apps (name, path), asked from Rust once.
let installed: Promise<[string, string][]> | undefined;

// A small button.
function button(text: string, title: string, run: () => void): HTMLButtonElement {
  const b = make("button", "reset", text) as HTMLButtonElement;
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", run);
  return b;
}

// A drop-down whose first line is only a title.
function picker(title: string, choices: Choice[], run: (value: string) => void): HTMLSelectElement {
  const select = make("select") as HTMLSelectElement;
  select.setAttribute("aria-label", title);
  select.append(new Option(title, ""));
  for (const choice of choices) select.append(new Option(choice.label, choice.value));
  select.addEventListener("change", () => {
    const value = select.value;
    // Back to the title line, so the same thing can be chosen again later.
    select.value = "";
    if (value) run(value);
  });
  return select;
}

// Build the editor.
export function makeListEditor(editor: ListEditor): HTMLElement {
  const box = make("div", "le");
  const values = editor.read();
  // Add one entry at the end (not twice, not past the maximum).
  const add = (value: string): void => {
    const now = editor.read();
    if (value && !now.includes(value) && now.length < editor.max) editor.write([...now, value]);
  };
  // Move an entry one place up (-1) or down (1).
  const move = (index: number, step: number): void => {
    const now = editor.read();
    const other = index + step;
    if (other < 0 || other >= now.length) return;
    [now[index], now[other]] = [now[other], now[index]];
    editor.write(now);
  };

  // One row for each entry.
  values.forEach((value, index) => {
    const row = make("div", "le-row");
    const name = make("span", "le-name", editor.choices.find((c) => c.value === value)?.label ?? nameOf(value));
    // The full path or link shows when the mouse rests on the name.
    name.title = value;
    const up = button("\u2191", "Move up", () => move(index, -1));
    up.disabled = index === 0;
    const down = button("\u2193", "Move down", () => move(index, 1));
    down.disabled = index === values.length - 1;
    const remove = button("Remove", "Remove", () => editor.write(editor.read().filter((_, i) => i !== index)));
    row.append(name, up, down, remove);
    box.append(row);
  });
  if (values.length === 0) box.append(make("div", "help", "No buttons here yet."));
  if (values.length >= editor.max) return box;

  // Where the app list or the link box appears after it was chosen.
  const extra = make("div", "le-extra");
  // Everything that can still be added.
  const choices = editor.choices.filter((c) => !values.includes(c.value));
  if (editor.apps) choices.push({ value: "?app", label: "An installed app..." }, { value: "?file", label: "A program or file..." }, { value: "?folder", label: "A folder..." }, { value: "?link", label: "A web link..." });
  if (choices.length === 0) return box;

  box.append(
    picker("Add a button...", choices, (value) => {
      extra.replaceChildren();
      // A ready-made function.
      if (!value.startsWith("?")) add(value);
      // The installed apps: a second drop-down with their names.
      else if (value === "?app") {
        extra.append(make("div", "help", "Looking for your apps..."));
        installed ??= invoke<[string, string][]>("list_apps");
        installed
          .then((apps) => extra.replaceChildren(picker("Choose an app...", apps.map(([label, path]) => ({ value: path, label })), add)))
          .catch(() => {
            // Ask again next time.
            installed = undefined;
            extra.replaceChildren(make("div", "help", "The app list could not be read. Use A program or file instead."));
          });
      } else if (value === "?link") {
        // A web address is the one thing that has to be typed (or pasted).
        const input = make("input") as HTMLInputElement;
        input.type = "text";
        input.placeholder = "https://...";
        const submit = (): void => {
          const text = input.value.trim();
          // "|" separates the entries of the shortcut pills, so it cannot be part of one.
          if (text) add((/^https?:\/\//i.test(text) ? text : `https://${text}`).replace(/\|/g, "%7C"));
        };
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") submit();
        });
        extra.append(input, button("Add", "Add the link", submit));
        input.focus();
      } else {
        // The Windows window to choose a file or a folder (cancel = null).
        invoke<string | null>("pick_path", { kind: value.slice(1) })
          .then((path) => path && add(path))
          .catch(() => extra.replaceChildren(make("div", "help", "The window could not be opened. Restart the app and try again.")));
      }
    }),
    extra,
  );
  return box;
}
