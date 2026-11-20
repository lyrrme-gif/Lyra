// Settings > AI: the LLM provider card (provider, key, model, test) and the fallback / replies / chat-memory cards.
// Tidy 4 A2: moved out of main.ts, text unchanged. Shared state with the status strip: `status` in ../statusStrip.ts.

import { h, clear } from "../../../shared/views/dom";
import { LYRA, flashSaved, statusDot, item, card } from "../pageKit";
import { type Prefs, prefSelect, prefRange } from "../prefs";
import { prefPick } from "../panels/panelKit";
import { type LlmInfo, hasKey, status, renderStatus } from "../statusStrip";
// >>> phase-0 begin
import { mountKeyStatus } from "../panels/keyStatus";
// <<< phase-0 end

// ── LLM providers (OpenRouter / Gemini / Groq) ────────────────────────────────

const PROVIDERS: [string, string][] = [
  ["openrouter", "OpenRouter"],
  ["gemini", "Gemini"],
  ["groq", "Groq"],
  ["ollama", "Ollama (local)"],
];

const MODELS: Record<string, [string, string][]> = {
  openrouter: [
    ["google/gemini-3.8-flash", "Gemini 3.8 Flash"],
    ["google/gemini-2.5-pro", "Gemini 2.5 Pro"],
    ["openai/gpt-4o-mini", "GPT-4o Mini"],
    ["anthropic/claude-sonnet-4", "Claude Sonnet 4"],
  ],
  gemini: [
    ["gemini-3.8-flash", "Gemini 3.8 Flash"],
    ["gemini-3.7-flash", "Gemini 3.7 Flash"],
  ],
  groq: [
    ["openai/gpt-oss-120b", "GPT-OSS 120B"],
    ["openai/gpt-oss-20b", "GPT-OSS 20B"],
    ["llama-3.3-70b-versatile", "Llama 3.3 70B"],
  ],
  ollama: [["", "Automatic (first installed model)"]],
};

function keyFieldFor(provider: string): string {
  return provider === "gemini"
    ? "gemini_api_key"
    : provider === "groq"
      ? "groq_api_key"
      : "openrouter_api_key";
}

function modelFieldFor(provider: string): string {
  if (provider === "ollama") return "ollama_model";
  return provider === "gemini"
    ? "gemini_model"
    : provider === "groq"
      ? "groq_model"
      : "openrouter_model";
}

function placeholderFor(provider: string): string {
  if (provider === "gemini") return "AIza…";
  if (provider === "groq") return "gsk_…";
  return "sk-or-…";
}

export function llmSection(info: LlmInfo): HTMLElement {
  status.llmInfo = info;
  let provider = info.provider || "openrouter";
  const title = h("span", { class: "ttl" });
  const section = card(title);

  const providerSelect = h("select", {}) as HTMLSelectElement;
  for (const [id, label] of PROVIDERS) {
    providerSelect.append(h("option", { value: id, text: label }));
  }
  providerSelect.value = provider;
  providerSelect.dataset.glyph = "mono";   // cards get a coloured initial instead of a radio dot

  const keyInput = h("input", {
    type: "password",
    placeholder: placeholderFor(provider),
    style: "flex:1 1 140px;min-width:0",
    autocomplete: "off",
    spellcheck: "false",
  }) as HTMLInputElement;

  const modelSelect = h("select", {}) as HTMLSelectElement;
  const fillModels = async () => {
    clear(modelSelect);
    const list = MODELS[provider] || MODELS.openrouter;
    for (const [id, label] of list) modelSelect.append(h("option", { value: id, text: label }));
    const current =
      provider === "ollama"
        ? info.ollama_model
        : provider === "gemini"
        ? info.gemini_model
        : provider === "groq"
          ? info.groq_model
          : info.openrouter_model;
    if (current && !list.some(([id]) => id === current)) {
      modelSelect.append(h("option", { value: current, text: current }));
    }
    modelSelect.value = current || list[0][0];
    try {
      const rr = await fetch(`${LYRA}/settings/llm/models?provider=${encodeURIComponent(provider)}`);
      const md = await rr.json();
      if (md.ok && Array.isArray(md.models) && md.models.length) {
        const selected = modelSelect.value;
        clear(modelSelect);
        for (const id of md.models) modelSelect.append(h("option", { value: id, text: id }));
        modelSelect.value = md.models.includes(selected) ? selected : (md.models[0] || selected);
      }
    } catch { /* static list remains */ }
  };
  void fillModels();

  const feedback = h("div", {});
  const state = h("div", { class: "hint" });

  const refreshHead = () => {
    clear(title);
    title.append(statusDot(hasKey(info, provider)), h("span", { text: "LLM provider" }));
    keyRow.style.display = provider === "ollama" ? "none" : "";
    state.textContent = provider === "ollama"
      ? "Runs on this PC. Install and start Ollama; no key is needed."
      : hasKey(info, provider)
        ? "Key saved — used by Lyra chat & voice. Paste a new one to replace it."
        : "No key yet — chat needs one.";
    keyInput.placeholder = hasKey(info, provider)
      ? "••••••••  (saved — paste to replace)"
      : placeholderFor(provider);
    renderStatus();
    status.onProviderChanged();
  };
  status.refreshLlmUi = () => {
    provider = info.provider || provider;
    providerSelect.value = provider;
    void fillModels();
    refreshHead();
  };

  /** POST provider + model (and the key, when one was typed). Keys never leave the backend again. */
  const persist = async (withKey: boolean, notify: boolean) => {
    clear(feedback);
    const payload: Record<string, string> = {
      provider,
      [modelFieldFor(provider)]: modelSelect.value,
    };
    const key = keyInput.value.trim();
    if (withKey && key) payload[keyFieldFor(provider)] = key;
    try {
      const res = await fetch(`${LYRA}/settings/llm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      info.has_openrouter = !!data.has_openrouter;
      info.has_gemini = !!data.has_gemini;
      info.has_groq = !!data.has_groq;
      info.has_ollama = !!data.has_ollama;
      info.provider = data.provider || provider;
      if (withKey && key) keyInput.value = "";
      if (notify) feedback.append(h("div", { class: "notice ok", text: "Saved. Lyra will use this provider now." }));
      flashSaved();
      refreshHead();
    } catch (err) {
      flashSaved(false);
      feedback.append(
        h("div", {
          class: "notice err",
          text: `Could not save — is Lyra running? (${String(err)})`,
        }),
      );
    }
  };

  providerSelect.addEventListener("change", () => {
    provider = providerSelect.value;
    void fillModels();
    refreshHead();
    void persist(false, false);
  });
  modelSelect.addEventListener("change", () => void persist(false, false));
  keyInput.addEventListener("change", () => {
    if (keyInput.value.trim()) void persist(true, true);
  });

  const saveBtn = h("button", { class: "primary", text: "Save key" });
  saveBtn.addEventListener("click", () => void persist(true, true));

  const clearBtn = h("button", { class: "danger", text: "Remove key" });
  clearBtn.addEventListener("click", async () => {
    clear(feedback);
    try {
      const res = await fetch(`${LYRA}/settings/llm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, clear_provider_key: true }),
      });
      if (!res.ok) throw new Error(res.statusText);
      if (provider === "gemini") info.has_gemini = false;
      else if (provider === "groq") info.has_groq = false;
      else info.has_openrouter = false;
      feedback.append(h("div", { class: "notice ok", text: "Key removed." }));
      flashSaved();
      refreshHead();
    } catch (err) {
      flashSaved(false);
      feedback.append(h("div", { class: "notice err", text: String(err) }));
    }
  });

  const testResult = h("span", { class: "hint" });
  const testBtn = h("button", { text: "Test connection" });
  testBtn.addEventListener("click", async () => {
    testBtn.setAttribute("disabled", "");
    testResult.textContent = "Testing…";
    try {
      const res = await fetch(`${LYRA}/settings/llm/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      testResult.textContent = `${data.ok ? "✓" : "✕"} ${data.message || ""}${data.ms != null ? ` (${data.ms} ms)` : ""}`;
    } catch {
      testResult.textContent = "✕ Could not reach Lyra — is the backend running?";
    } finally {
      testBtn.removeAttribute("disabled");
    }
  });

  const keyRow = item("API key", state, keyInput, saveBtn, clearBtn);
  section.append(
    item("Provider", "Choose a cloud provider or local Ollama.", providerSelect),
    keyRow,
    item("Connection", "Sends a real short chat request with the selected model.", testBtn, testResult),
    item("Model", "The model used for Lyra's replies.", modelSelect),
    feedback,
    h("div", {
      class: "hint",
      text: "Keys are stored only in Lyra’s backend (llm_keys.json) and are never shown in full.",
    }),
  );
  // >>> phase-0 begin
  mountKeyStatus(section);
  // <<< phase-0 end
  refreshHead();
  return section;
}

// ── AI tab: fallback provider + reply style ───────────────────────────────────

export function aiCards(a: Prefs): HTMLElement[] {
  const fallback = h("select", {}) as HTMLSelectElement;
  const note = h("div", { class: "hint" });
  const fillFallback = () => {
    const primary = status.llmInfo?.provider || "openrouter";
    clear(fallback);
    fallback.append(h("option", { value: "", text: "None" }));
    for (const [id, label] of PROVIDERS) {
      if (id !== primary) fallback.append(h("option", { value: id, text: label }));
    }
    const cur = String(a.data.llm_fallback_provider || "");
    fallback.value = cur && cur !== primary ? cur : "";
    const missing = fallback.value && status.llmInfo && !hasKey(status.llmInfo, fallback.value);
    note.textContent = missing
      ? "No key saved for this provider yet — to add one, pick it as the provider above, save its key, then switch back."
      : "";
  };
  fallback.addEventListener("change", () => {
    a.set("llm_fallback_provider", fallback.value);
    fillFallback();
  });
  fillFallback();
  status.onProviderChanged = fillFallback;

  const style = prefSelect(a, "reply_style", [
    ["short", "Short"],
    ["balanced", "Balanced"],
    ["detailed", "Detailed"],
  ]);

  return [
    card(
      "Fallback",
      item(
        "Fallback provider",
        "If the main provider errors, Lyra retries her chat answer with this one. Needs its own saved key. Command routing doesn't use it.",
        fallback,
      ),
      note,
    ),
    card(
      "Replies",
      item(
        "Reply length & style",
        "Short = a sentence or two. Detailed = fuller explanations. Applies to Lyra's chat answers from the next message.",
        style,
      ),
    ),
    card(
      "Chat memory",
      item(
        "Turns she remembers",
        "How many of your latest exchanges Lyra sends to the model so she can follow the conversation. More turns means better follow-ups, but slower and costlier answers. Applies from the next message.",
        ...prefRange(a, "convo_memory_turns", 1, 20, 1, (n) => `${n} ${n === 1 ? "turn" : "turns"}`),
      ),
      item(
        "Reset chat after idle",
        "After this long without talking to Lyra, her next answer starts a fresh chat. The past chats you can browse in the chat bar are not touched. Applies right away.",
        prefPick(a, "convo_idle_reset_seconds", [["0", "Never"], ["60", "1 minute"], ["180", "3 minutes"], ["300", "5 minutes"], ["600", "10 minutes"], ["1800", "30 minutes"], ["3600", "1 hour"]], 180),
      ),
    ),
  ];
}
