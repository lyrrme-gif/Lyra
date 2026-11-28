import { h } from "../../shared/views/dom";
import { toggle } from "./pageKit";

// Settings → Features: the things that can act on, or read from, your PC.
//   • Screen guide: what Lyra may do (point only / ask before each click / whole task).
//   • Terminal access: one switch (off by default) for running PowerShell commands, each one asked about first.
// (Features have no on/off switches any more: they are always on. Terminal access is the one exception, because it can change your PC.)

type PrefVal = boolean | number | string;
export interface AccessDeps {
  prefs: { data: Record<string, PrefVal>; set: (key: string, value: PrefVal) => void; flush: () => Promise<boolean> };
  card: (title: string | null, ...children: Array<Node | string | null | undefined | false>) => HTMLElement;
  item: (label: string, hint: string | HTMLElement | null, ...controls: Array<Node | string | null | undefined | false>) => HTMLElement;
  lyra: string; // backend base URL
}

const LEVELS: Array<[string, string]> = [
  ["look", "Show only — she points, never clicks"],
  ["step", "One step at a time — she asks before each click"],
  ["auto", "Whole task — one go-ahead, then she does it"],
];

function guideCard({ prefs, card, item }: AccessDeps): HTMLElement {
  const sel = h("select", {}) as HTMLSelectElement;
  for (const [v, label] of LEVELS) sel.append(h("option", { value: v, text: label }));
  const cur = String(prefs.data.guide_level ?? "look");
  sel.value = LEVELS.some(([v]) => v === cur) ? cur : "look";
  sel.addEventListener("change", () => prefs.set("guide_level", sel.value));
  return card("Screen guide — what Lyra may do",
    item("Level", "Then say “how do I … in Chrome”, followed by “do it for me”, or “open the Privacy tab for me on screen”. She finds buttons by their name, shows her cursor, and re-checks the screen after every click.", sel),
  );
}

// Terminal access: lets Lyra run PowerShell commands ("delete X", "download Roblox"). OFF until the user switches it on.
// Even when on, every command is shown word for word and needs a yes first, and disk-wipe style commands are always refused (engine/actions/terminal.py).
function terminalCard({ prefs, card, item, lyra }: AccessDeps): HTMLElement {
  // Where installs go (winget --location <folder>\<PackageId>). Empty = the program's own default. Some installers ignore it.
  // Same look as Settings → Recordings → Save location: the path as text + "Change folder…" (Windows folder window) + "Use default".
  let chosen = String(prefs.data.terminal_install_dir ?? "").trim();
  const dirPath = h("div", { style: "word-break:break-all;user-select:text;font-weight:600;color:var(--ink,#f5f6f8)", text: "" });
  const dirNote = h("div", { text: "" });
  const dirErr = h("div", { style: "color:#f4505e", text: "" });
  const dirHint = h("div", { class: "hint" }, dirPath, dirNote, dirErr);          // .hint: same padding as every other row's hint
  const mkBtn = (label: string, onClick: () => void) => {
    const b = h("button", { type: "button", text: label }) as HTMLButtonElement;
    b.addEventListener("click", onClick);
    return b;
  };
  const changeBtn = mkBtn("Change folder…", () => void changeDir());
  const defaultBtn = mkBtn("Use default", () => { dirErr.textContent = ""; chosen = ""; prefs.set("terminal_install_dir", ""); paintDir(); });
  const paintDir = () => {
    defaultBtn.hidden = chosen === "";
    dirPath.textContent = chosen || "Default: each program chooses its own folder";
    dirNote.textContent = chosen
      ? `Apps Lyra installs with winget go into a sub-folder of this one (for example ${chosen.replace(/[\\/]+$/, "")}\\Roblox.Roblox). Some installers ignore a custom folder.`
      : "Choose a folder to install apps somewhere else, such as another drive. Some installers ignore a custom folder.";
  };
  async function changeDir(): Promise<void> {
    dirErr.textContent = "";
    changeBtn.disabled = defaultBtn.disabled = true;
    try {
      const r = await fetch(`${lyra}/settings/terminal-folder`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const j = (await r.json()) as { ok?: boolean; picked?: boolean; path?: string; error?: string };
      if (j.ok === false) dirErr.textContent = j.error || "Couldn't change the folder.";
      else if (j.picked && j.path) { chosen = j.path; prefs.set("terminal_install_dir", chosen); paintDir(); }   // cancelled window: nothing changes
    } catch {
      dirErr.textContent = "Lyra isn't running.";
    } finally {
      changeBtn.disabled = defaultBtn.disabled = false;
    }
  }
  paintDir();
  return card("Terminal access",
    item("Let Lyra run terminal commands",
      "Off by default. When on, Lyra can run PowerShell commands for you, for example “delete that folder” or “download Roblox”. She always shows you the exact command and waits for your yes before running it, and she never runs commands that could wipe a disk.",
      toggle(prefs.data.terminal_enabled === true, (v) => prefs.set("terminal_enabled", v))),
    item("Install folder", dirHint, changeBtn, defaultBtn),
    item("Run the setup after downloading",
      "On: Lyra opens the installer's own setup window (so launchers like Roblox's finish their download) and waits for you to finish it. Off: the install runs silently in the background.",
      toggle(prefs.data.terminal_setup_window !== false, (v) => prefs.set("terminal_setup_window", v))),
  );
}

export function accessCards(deps: AccessDeps): HTMLElement[] {
  return [guideCard(deps), terminalCard(deps)];
}
