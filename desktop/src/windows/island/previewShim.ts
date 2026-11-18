// MUST be the first import of preview.ts. The island preview is the real island code running inside Settings,
// so it must never be able to talk to the real island window or to the operating system. Every Tauri call made
// from this page goes to this shim and answers "nothing" (null); the island already copes with that (it is how it
// behaves when the backend is down). Sounds are muted here too: Settings plays them itself (livePreview.ts), so the
// preview follows the person's own sound switches.

(window as unknown as { __LYRA_PREVIEW__: boolean }).__LYRA_PREVIEW__ = true;

const none = async (): Promise<null> => null;
const shim = {
  invoke: none,
  transformCallback: () => 0,
  unregisterCallback: () => { /* nothing registered */ },
  convertFileSrc: (p: string) => p,
  metadata: {
    currentWindow: { label: "island-preview" },
    currentWebview: { label: "island-preview", windowLabel: "island-preview" },
    windows: [{ label: "island-preview" }],
    webviews: [{ label: "island-preview", windowLabel: "island-preview" }],
  },
  plugins: {},
};
try {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: shim, configurable: true, writable: true });
} catch {
  try { (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = shim; } catch { /* see preview.ts */ }
}
// Inside a real Tauri window the internals are locked and the shim above cannot replace them (Tauri defines them without
// configurable/writable). What keeps this page away from the real windows is shared/core/tauriGuard.ts: it does nothing
// while __LYRA_PREVIEW__ is set, and it is the only file of the island that imports @tauri-apps (tauriGuard.test.mjs checks).
export const previewShimInstalled = (window as unknown as { __LYRA_PREVIEW__?: boolean }).__LYRA_PREVIEW__ === true && /island-preview/.test(window.location.pathname);
