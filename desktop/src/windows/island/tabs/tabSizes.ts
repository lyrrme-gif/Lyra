/**
 * Registry of every tab's size config (Phase 2 b). One line per tab: `<view>: <TAB>_SIZE`.
 * Only constants live in the imported files, so importing this from shared/core/layout.ts is safe (no cycle).
 * Complete Record<TabViewName, TabSize>: adding a tab to TabViewName without a config here is a tsc error.
 */
import type { TabSize, TabViewName } from "./tabSize";
import { TODO_SIZE } from "./todo/todoConfig";
import { WEATHER_SIZE } from "./weather/weatherConfig";
import { CALENDAR_SIZE } from "./calendar/calendarConfig";
import { STATS_SIZE } from "./stats/statsConfig";
import { RECOGNITION_SIZE } from "./recognition/recognitionConfig";
import { MUSIC_SIZE } from "./music/musicConfig";
import { CONTROLS_SIZE } from "./controls/controlsConfig";
import { VOLUME_SIZE } from "./volume/volumeConfig";
import { TIMER_SIZE } from "./timer/timerConfig";
import { CAMERA_SIZE } from "./camera/cameraConfig";
import { WATCH_SIZE } from "./watch/watchConfig";
import { RECORD_SIZE } from "./record/recordConfig";
import { TRANSLATE_SIZE } from "./translate/translateConfig";
import { APPS_SIZE } from "./apps/appsConfig";
import { BROWSER_SIZE } from "./browser/browserConfig";
import { CLIPBOARD_SIZE } from "./clipboard/clipboardConfig";
import { WALLPAPER_SIZE } from "./wallpaper/wallpaperConfig";
import { MOCHI_SIZE } from "./mochi/mochiConfig";
import { CHAT_SIZE } from "./chat/chatConfig";
import { DISCORD_SIZE } from "./discord/discordConfig";

export const TAB_SIZES: Record<TabViewName, TabSize> = {
  todo: TODO_SIZE,
  weather: WEATHER_SIZE,
  calendar: CALENDAR_SIZE,
  stats: STATS_SIZE,
  recognition: RECOGNITION_SIZE,
  music: MUSIC_SIZE,
  controls: CONTROLS_SIZE,
  volume: VOLUME_SIZE,
  timer: TIMER_SIZE,
  camera: CAMERA_SIZE,
  watch: WATCH_SIZE,
  record: RECORD_SIZE,
  translate: TRANSLATE_SIZE,
  apps: APPS_SIZE,
  browser: BROWSER_SIZE,
  clipboard: CLIPBOARD_SIZE,
  wallpaper: WALLPAPER_SIZE,
  overview: MOCHI_SIZE,
  prompt: CHAT_SIZE,
  discord: DISCORD_SIZE,
};
