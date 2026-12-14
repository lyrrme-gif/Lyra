// Entry point: full Lyra UI shell + Lyra brain connection.

import "./styles/style.css";
import "./styles/notch.css";      // volume HUD + timer chip (moved out of style.css): must stay RIGHT AFTER style.css, before apple.css
import "./styles/apple.css";
import "./styles/tokens.css";
import "./styles/home.css";
import "./styles/controls.css";
import "./styles/gameHud.css";
import "./discord/discord.css";
import "./styles/idleClock.css";   // the resting notch: time in the middle, battery ring on the right (idleClock.ts)
import "./styles/mochiSlot.css";   // last: the Mochi's left slot (scoped to #island.mochi-ok)
import "./styles/appLaunch.css";   // the app / folder launch card (launchUi.ts); after mochiSlot.css
import "./styles/onePiece.css";   // attached + open island drawn as ONE shape (corners + body), see islandGeometry.applyGeometry
import "./glass/glass.css";   // the Glass material (glassCanvas.ts draws its body); last so its overrides win
import "./glass2/glass2.css";   // the Glass 2 material (liquid-glass-react, glass2Layer.ts); same rule
import { Bridge, IS_TAURI, onEvent } from "../../shared/core/bridge";
import { Sound } from "../../shared/core/sound";
import { State, readExtras, type Settings } from "../../shared/core/state";
import { Island } from "./island";
import { mountNotchMochi } from "./notchMochi";
import { mountIdleClock } from "./idleClock";
import { mountIslandElastic } from "./elastic";
import { mountGlass2Layer } from "./glass2/glass2Layer";
import { handleTray, startTraySync } from "./trayControls";
import { onMochiSound } from "../../shared/mascot/dock";
import { isMochiKind, playMochi } from "../../shared/core/mochiSound";
import { connectLyra } from "../../shared/lyra/client";
import { installTracer, trace } from "../../shared/core/trace";
import { installIslandTrace } from "../../shared/core/traceIsland";

installTracer();

async function main() {
  const root = document.getElementById("root");
  if (!root) return;

  void Sound.preload();

  const island = new Island(root);
  installIslandTrace(island);
  mountNotchMochi();
  mountIdleClock();   // resting notch: time + battery ring (the Mochi moves to its left slot while it shows)
  // Sounds the floating Mochi asks for (it only has the animation): the island owns the audio. They come from you poking it
  // (dizzy / rage), so they follow Settings > Mochi > Mochi sounds.
  void onMochiSound((k) => { if (isMochiKind(k) && readExtras().mochiSounds !== false) playMochi(k); });

  const boot = await Bridge.boot();
  trace("boot", boot ? `Lyra UI ${boot.version} booted, screen ${boot.screen.width}x${boot.screen.height} @${boot.screen.scale}x, cursorPoll=${boot.cursorPoll}` : "boot info not available (plain browser?)");
  if (boot) {
    State.settings = { ...State.settings, ...boot.settings };
  }
  island.applySettings();
  { const el = document.getElementById("island"); if (el) { mountGlass2Layer(el); mountIslandElastic(el); } }   // Glass 2 layer (liquid-glass-react, glass2/) + hold-and-drag elastic stretch of the island (elastic.ts)
  startTraySync();   // the tray's Show Mochi / Black / Frost / Clear checks follow the real settings
  State.loadIntegrationTasks();
  if (boot && !boot.cursorPoll) island.followPageCursor();

  await onEvent<{ x: number; y: number }>("cursor", ({ x, y }) => island.onCursor(x, y));

  const setPaused = (on: boolean) => {
    if (State.paused === on) return;
    State.paused = on;
    void Bridge.setPaused(on);
  };

  await onEvent<string>("tray", (what) => {
    if (handleTray(what)) return;   // Show Mochi / Black / Frost / Clear (trayControls.ts)
    switch (what) {
      case "settings":
        setPaused(false);
        void Bridge.openSettingsWindow();
        break;
      case "open":
        setPaused(false);
        island.alert(State.defaultView());
        break;
      case "chat":
        setPaused(false);
        island.alert("prompt");
        break;
      case "quit": {
        // Play the closing animation, then really quit (Rust also force-quits after 1.5 s).
        document.getElementById("island")?.classList.add("quitting");
        document.getElementById("lyra-dock")?.classList.add("quitting");
        window.setTimeout(() => void Bridge.quit(), 520);
        break;
      }
      case "pause":
        setPaused(!State.paused);
        if (State.paused) island.fsm.forceHidden();
        else island.reveal();
        break;
    }
  });

  await onEvent<null>("screen-changed", () => void Bridge.reposition());
  // The tab wheel window (src/wheel) reports a choice, or that it went away without one.
  await onEvent<string>("wheel-pick", (view) => island.onWheelPick(view));
  await onEvent<null>("wheel-closed", () => island.onWheelClosed());

  // System speaker volume changed: show the volume HUD in the notch.
  await onEvent<{ level: number; muted: boolean }>("volume", (v) =>
    island.onVolume(v.level, v.muted),
  );

  // Caps Lock / Num Lock / Scroll Lock switched on or off (src-tauri/src/lockkeys.rs): show it in the notch.
  await onEvent<{ key: string; on: boolean }>("lockkey", (k) => island.onLockKey(k));

  await onEvent<Settings>("settings-changed", (s) => {
    State.settings = { ...State.settings, ...s };
    island.applySettings();
    State.loadIntegrationTasks();
  });

  island.launch();

  // First launch opens the mandatory setup wizard in the Settings window.
  try {
    if (window.localStorage.getItem("lyra-onboarding-complete") !== "1") {
      window.setTimeout(() => void Bridge.openSettingsWindow(), 350);
    }
  } catch { /* localStorage may be unavailable in hardened WebViews */ }

  // Only addition: Lyra brain over WebSocket (does not change Lyra UI)
  // "Keep chat": restore the last conversation and save it as it changes.
  const CHAT_KEY = "lyra-chat-keep";
  if (State.extras.keepChat) {
    try {
      const saved = JSON.parse(window.localStorage.getItem(CHAT_KEY) || "[]");
      if (Array.isArray(saved) && saved.length) State.chatHistory = saved;
    } catch { /* ignore */ }
  }
  let chatSaveTimer = 0;
  State.subscribe(() => {
    if (!State.extras.keepChat) return;
    window.clearTimeout(chatSaveTimer);
    chatSaveTimer = window.setTimeout(() => {
      try { window.localStorage.setItem(CHAT_KEY, JSON.stringify(State.chatHistory.slice(-60).map((c) => ({ id: c.id, role: c.role, content: c.content })))); } catch { /* ignore */ }
    }, 400);
  });
  connectLyra(island);

  if (!IS_TAURI) {
    island.followPageCursor();
    document.addEventListener("click", () => Sound.resume(), { once: true });
  }
}

void main();
