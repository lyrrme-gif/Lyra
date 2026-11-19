// Settings: the status strip in the top bar (backend running? LLM key saved?) and the little bit of state it shares with the AI page.
// Tidy 4 A2: moved out of main.ts, text unchanged. The module variables that used to be `let` in main.ts (llmInfo, backendUp, refreshLlmUi,
// onProviderChanged) are now fields of ONE object, `status`, so every file reads and writes the same value.

import { h, clear } from "../../shared/views/dom";
import { LYRA, statusDot } from "./pageKit";

export type LlmInfo = {
  provider: string;
  openrouter_model: string;
  gemini_model: string;
  groq_model: string;
  ollama_model: string;
  has_openrouter: boolean;
  has_gemini: boolean;
  has_groq: boolean;
  has_ollama: boolean;
};

export function hasKey(info: LlmInfo, provider: string): boolean {
  if (provider === "ollama") return info.has_ollama;
  if (provider === "gemini") return info.has_gemini;
  if (provider === "groq") return info.has_groq;
  return info.has_openrouter;
}

export const status = {
  /** Set by llmSection() (aiPage.ts) when the AI page is built; null until then. */
  llmInfo: null as LlmInfo | null,
  /** null = not checked yet. */
  backendUp: null as boolean | null,
  /** Set by llmSection(): re-reads the provider / model after the backend came back. */
  refreshLlmUi: (() => {}) as () => void,
  /** Set by aiCards(): AI page keeps the fallback list in step with the provider. */
  onProviderChanged: (() => {}) as () => void,
};

export const backendChip = h("span", { class: "chip" });
export const llmChip = h("span", { class: "chip" });

export function renderStatus() {
  clear(backendChip);
  backendChip.append(
    statusDot(status.backendUp),
    h("span", { text: status.backendUp == null ? "Checking backend…" : status.backendUp ? "Backend running" : "Backend offline" }),
  );
  clear(llmChip);
  let ok: boolean | null = null;
  let text = "LLM key unknown";
  if (status.backendUp !== false && status.llmInfo) {
    ok = hasKey(status.llmInfo, status.llmInfo.provider || "openrouter");
    text = ok ? "LLM key OK" : "No LLM key";
  }
  llmChip.append(statusDot(ok), h("span", { text }));
}

export async function pollBackend() {
  const was = status.backendUp;
  try {
    const r = await fetch(`${LYRA}/health`, { signal: AbortSignal.timeout(2000) });
    status.backendUp = r.ok;
  } catch {
    status.backendUp = false;
  }
  if (status.backendUp && was !== true && status.llmInfo) {
    try {
      const r = await fetch(`${LYRA}/settings/llm`);
      if (r.ok) Object.assign(status.llmInfo, await r.json());
      status.refreshLlmUi();
    } catch {
      /* */
    }
  }
  renderStatus();
}
