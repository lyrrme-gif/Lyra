// Settings > Voice (devices, push-to-talk, speech, name, speech recognition) plus two small cards other pages show:
// "Short replies" (Mochi page) and "Basics" (Dictation page).
// Tidy 4 A4: moved out of main.ts, text unchanged. `VoiceDevices`, `shortRepliesCard` and `dictationBasicsCard` are exported because main.ts still builds the Voice, Mochi and Dictation pages.

import { h } from "../../../shared/views/dom";
import { visiblePoll, type VisiblePoll } from "../../../shared/core/visiblePoll";
import { LYRA, flashSaved, card, item } from "../pageKit";
import { type Prefs, prefToggle, prefSelect, prefRange } from "../prefs";
import { prefPick } from "../panels/panelKit";
import { settingKeyButton } from "../panels/panelBasics";

export type VoiceDevices = { inputs: string[]; outputs: string[]; voices: string[] };

export function voiceCards(v: Prefs, dev: VoiceDevices): HTMLElement[] {
  const mic = prefSelect(
    v,
    "audio_input",
    [["Default Microphone", "System default"], ...dev.inputs.map((n): [string, string] => [n, n])],
    (n) => `${n} (not connected)`,
  );
  const speaker = prefSelect(
    v,
    "audio_output",
    [["Default Speaker", "System default"], ...dev.outputs.map((n): [string, string] => [n, n])],
    (n) => `${n} (not connected)`,
  );
  const names: Record<string, string> = {};
  const voices: [string, string][] = [["", "Default (Jenny)"]];
  for (const id of dev.voices) {
    const short = id.replace(/Neural$/, "").split("-").slice(1).join(" ");
    names[id] = short;
    voices.push([id, `${short} (${id.slice(0, 5)})`]);
  }
  const voice = prefSelect(v, "tts_voice", voices);

  // Voice engine: Microsoft's Edge voice is the default. The offline voice (Kokoro) is an option that is only
  // downloaded when you press the button, never automatically.
  const engine = prefSelect(v, "tts_engine", [
    ["edge", "Microsoft Edge voice (default)", "Natural online voices. Needs an internet connection."],
    ["offline", "Offline voice (Kokoro)", "Runs on this PC and works without internet. One-time download."],
  ]);
  type Off = { installed: boolean; package_ok: boolean; downloading: boolean; done: number; total: number; error: string; active: string };
  let off: Off = { installed: false, package_ok: true, downloading: false, done: 0, total: 1, error: "", active: "edge" };
  const offStatus = h("span", { class: "hint" });
  const offBtn = h("button", { class: "primary", text: "Download offline voice (about 350 MB)" }) as HTMLButtonElement;
  const offDel = h("button", { text: "Remove download" }) as HTMLButtonElement;
  const paintOff = () => {
    const mb = (n: number) => `${Math.round(n / 1048576)} MB`;
    offBtn.hidden = off.installed || off.downloading;
    offDel.hidden = !off.installed || off.downloading;
    offBtn.disabled = off.downloading;
    if (off.downloading) offStatus.textContent = `Downloading… ${mb(off.done)} of ${mb(off.total)}`;
    else if (off.error) offStatus.textContent = `Download failed: ${off.error}`;
    else if (!off.installed) offStatus.textContent = engine.value === "offline"
      ? "Not downloaded yet: Microsoft's voice keeps speaking until you download it."
      : "Not downloaded. Nothing is downloaded unless you press the button.";
    else if (!off.package_ok) offStatus.textContent = "Downloaded, but the kokoro-onnx package is missing from this install.";
    else offStatus.textContent = off.active === "offline" ? "Downloaded. Lyra speaks with it." : "Downloaded. Pick it above to use it.";
  };
  const pollOff = async () => {
    try {
      const r = await fetch(`${LYRA}/voice/offline`);
      if (r.ok) off = (await r.json()) as Off;
    } catch { /* backend not up */ }
    paintOff();
    // Download progress every second only while downloading; cleared while this window is hidden.
    if (off.downloading && !offPoll) offPoll = visiblePoll(() => pollOff(), { ms: 1000, runOnShow: false });
    else if (!off.downloading && offPoll) { offPoll.stop(); offPoll = undefined; }
  };
  let offPoll: VisiblePoll | undefined;
  offBtn.addEventListener("click", async () => {
    try { await fetch(`${LYRA}/voice/offline/download`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); } catch { /* shown by the poll */ }
    void pollOff();
  });
  offDel.addEventListener("click", async () => {
    try { await fetch(`${LYRA}/voice/offline/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); } catch { /* ignore */ }
    void pollOff();
  });
  engine.addEventListener("change", () => { window.setTimeout(() => void pollOff(), 400); });
  void pollOff();

  const testResult = h("span", { class: "hint" });
  const testBtn = h("button", { class: "primary", text: "Test voice" });
  testBtn.addEventListener("click", async () => {
    testResult.textContent = "";
    try {
      const r = await fetch(`${LYRA}/voice/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!r.ok) throw new Error(r.statusText);
      testResult.textContent = "Playing a sample…";
    } catch {
      testResult.textContent = "Could not play — is Lyra running?";
    }
  });

  return [
    card(
      "Devices",
      item(
        "Microphone",
        "Used when you hold your talk key (Right Ctrl unless you changed it) and when you dictate.",
        mic,
      ),
      item("Speaker", "Where Lyra's voice plays. Applies from her next reply.", speaker),
    ),
    card(
      "Push-to-talk",
      item("Talk key", "Hold it to speak, release it to stop. Click the key, then press the one you want (a modifier such as Right Ctrl or Left Alt). A quick tap does nothing, so it keeps working in your other shortcuts. You can change it here or in Shortcuts.", settingKeyButton("p2_talk_key", "rctrl", () => flashSaved())),
    ),
    card(
      "Speech",
      item("Voice engine", "Microsoft's Edge voice is the default and needs an internet connection. The offline voice works without internet but has to be downloaded first; it is never downloaded by itself.", engine),
      item("Offline voice", "Optional. Download it once, then pick it above.", offBtn, offDel, offStatus),
      item("Microsoft voice", "Which Microsoft voice to use (when the Microsoft engine speaks).", voice),
      item("Speech speed", "How fast Lyra talks, from 30% slower to 30% faster. Normal is 0%. It works with the Microsoft voice and the offline voice; the Piper voice has its own speed under Piper (advanced). Applies from her next reply.", ...prefRange(v, "tts_rate_pct", -30, 30, 5, (n) => (n === 0 ? "Normal" : `${n > 0 ? "+" : ""}${n}%`))),
      item("Interrupt Lyra while she speaks", "On: talk over her and she stops and listens. Her microphone can hear her own speakers, so this works best with headphones, and her answers start only after the whole answer is written. Off: she always finishes. Default: off, unless the LYRA_BARGE_IN=1 environment variable is set.", prefSelect(v, "barge_in", [["", "Default (off)"], ["on", "On"], ["off", "Off"]])),
      item("Speak in the reply's language", "When a reply is in French, Spanish, Arabic and so on, Lyra switches to a voice for that language. Off keeps the voice above for everything.", prefToggle(v, "tts_auto_language")),
      item("Try it", "Speaks a sample line with the settings above.", testBtn, testResult),
    ),
    card(
      "Name",
      item("Name you say", "What you call her: “Hey <name>”. Up to 24 letters. If she does not react to the new name straight away, restart the backend under Advanced.", wakeNameInput(v)),
    ),
    card(
      "Speech recognition",
      item("Speech model size", "Size of the Whisper model. Smaller uses far less CPU per sentence and is a little less exact. Applies the next time the model loads.",
        prefPick(v, "whisper_model", [["tiny", "Tiny (lightest)"], ["base", "Base (default)"], ["small", "Small"], ["medium", "Medium (most exact)"]], "base")),
      item("CPU threads for speech", "How many processor threads the speech model may use. Automatic is half of your cores.",
        prefPick(v, "whisper_threads", [["0", "Automatic"], ["1", "1"], ["2", "2"], ["4", "4"], ["6", "6"], ["8", "8"], ["12", "12"], ["16", "16"]], 0)),
      item("Free the main speech model after", "Gives its memory back after this long without speech. The next time you talk it loads again, a moment slower.",
        prefPick(v, "speech_idle_unload_min", IDLE_CHOICES, 5)),
      item("Free the Whisper model after", "Same for the Whisper model.", prefPick(v, "whisper_idle_unload_min", IDLE_CHOICES, 10)),
    ),
  ];
}

const IDLE_CHOICES: Array<[string, string]> = [["0", "Never"], ["2", "2 minutes"], ["5", "5 minutes"], ["10", "10 minutes"], ["30", "30 minutes"], ["60", "1 hour"]];

/** Text box for the name you say; saved when you leave it. An empty box goes back to Lyra. */
function wakeNameInput(p: Prefs): HTMLInputElement {
  const el = h("input", { type: "text", maxlength: "24", spellcheck: "false", placeholder: "Lyra", value: String(p.data.wake_name ?? "Lyra"), "aria-label": "Name you say", style: "width:10rem" }) as HTMLInputElement;
  el.addEventListener("change", () => { const v = el.value.trim() || "Lyra"; el.value = v; p.set("wake_name", v); });
  return el;
}

/** How Lyra gives a short reply ("Done", "Opening Spotify"): Mochi sounds, voice, or both. Sits on the Mochi page. */
export function shortRepliesCard(v: Prefs): HTMLElement {
  const mochiMode = prefSelect(v, "mochi_sound_mode", [
  ["mochi", "Mochi sounds"],
  ["both", "Both"],
  ["speak", "Speak"],
  ]);
  mochiMode.dataset.choice = "pills";
  return card(
    "Short replies",
    item(
      "Done, opened, errors",
      "How Lyra gives a short reply such as “Done” or “Opening Spotify”. Mochi sounds: the Mochi plays a sound and an animation, with a subtitle, instead of speaking. Both: sound and voice. Speak: voice only. Lyra still speaks for answers and asks out loud before anything risky.",
      mochiMode,
    ),
  );
}

/** The dictation switches that used to sit on the Voice tab; the Dictation tab now shows them first. */
export function dictationBasicsCard(v: Prefs): HTMLElement {
  return card(
      "Basics",
      item("Dictation", "Hold your dictation key (Left Alt unless you changed it under Keys) in any window and Lyra pastes what you say when you let go. Say “note one … next point …” for a numbered list. The live preview while you talk is English only; the pasted text comes from the accurate speech engine, which picks the language by itself once it is ready.", prefToggle(v, "dictation_enabled")),
      item("Fix the text when you stop", "When you let go, Lyra re-checks what was typed live with the accurate speech engine and corrects it. Off keeps the live version as it is.", prefToggle(v, "dictation_refine")),
      item("Check sentences while you talk", "Also decodes each sentence as you finish it, so the final fix is quicker. It keeps the processor busier while you speak.", prefToggle(v, "dictation_refine_early")),
    );
}
