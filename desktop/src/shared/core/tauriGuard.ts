// The ONLY place the island's shared code talks to Tauri (invoke, events, the webview).
//
// Why: Settings shows the real island in an iframe (island-preview.html). Inside a Tauri window, Tauri puts its own locked
// `window.__TAURI_INTERNALS__` into that iframe too (on Windows its scripts run in every frame), and a locked property cannot
// be replaced. So the preview is kept away from the real windows here instead: when previewShim.ts has marked the page as a
// preview, every call below does nothing and answers "nothing" (null / a listener that never fires), exactly like the
// island behaves with no backend. Outside the preview these are the plain Tauri functions.
//
// Keep it that way: no other file of the island may import "@tauri-apps/*" (tauriGuard.test.mjs checks it).

import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { InvokeArgs, InvokeOptions } from "@tauri-apps/api/core";
import { emit as tauriEmit, listen as tauriListen } from "@tauri-apps/api/event";
import type { EventCallback, EventName, Options, UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview as tauriGetCurrentWebview } from "@tauri-apps/api/webview";

const PREVIEW_PAGE = /(?:^|\/)island-preview(?:\.html)?$/;

/** True on island-preview.html. Decided by the page address, not only by the flag previewShim.ts sets: in a production
 *  build shared code can run before that flag is set (a listener registered at start-up would reach the real Tauri). */
export function inPreview(): boolean {
  if (typeof window === "undefined") return false;
  return (window as unknown as { __LYRA_PREVIEW__?: boolean }).__LYRA_PREVIEW__ === true || PREVIEW_PAGE.test(window.location?.pathname ?? "");
}

export function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  return inPreview() ? Promise.resolve(null as T) : tauriInvoke<T>(cmd, args, options);
}

export function emit(event: string, payload?: unknown): Promise<void> {
  return inPreview() ? Promise.resolve() : tauriEmit(event, payload);
}

export function listen<T>(event: EventName, handler: EventCallback<T>, options?: Options): Promise<UnlistenFn> {
  return inPreview() ? Promise.resolve((): void => { /* nothing registered */ }) : tauriListen<T>(event, handler, options);
}

type Webview = ReturnType<typeof tauriGetCurrentWebview>;
export function getCurrentWebview(): Webview {
  if (!inPreview()) return tauriGetCurrentWebview();
  return { onDragDropEvent: async (): Promise<UnlistenFn> => (): void => { /* nothing registered */ } } as unknown as Webview;
}
