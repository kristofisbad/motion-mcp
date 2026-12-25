// Stage 18 (D37): the providers the panel's API-key backend can use and the
// key file that names one. Shared by `npm run panel:api-key` (WSL Node), the
// panel's in-process API agent and `dist/api-agent.cjs`. Nothing here prints,
// logs or returns the key in an error message.

// api: "anthropic" uses the Anthropic Messages adapter; "openai" the
// OpenAI-compatible Chat Completions adapter.
// images: tool-result frames are sent as images (else as a text note).
// maxTokensField: the output cap field this provider wants, or null to send none.
// streamUsage: send stream_options.include_usage.
// keyOptional: local servers that need no key.
export const PROVIDERS = {
  anthropic: {
    label: "Anthropic",
    api: "anthropic",
    baseUrl: "https://api.anthropic.com",
    images: true,
    maxTokensField: null,
    streamUsage: false,
    keyOptional: false
  },
  openai: {
    label: "OpenAI",
    api: "openai",
    baseUrl: "https://api.openai.com/v1",
    images: true,
    maxTokensField: "max_completion_tokens",
    streamUsage: true,
    keyOptional: false
  },
  mistral: {
    label: "Mistral",
    api: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    images: true,
    maxTokensField: null,
    streamUsage: false,
    keyOptional: false
  },
  gemini: {
    label: "Google Gemini",
    api: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    images: true,
    maxTokensField: null,
    streamUsage: false,
    keyOptional: false
  },
  deepseek: {
    label: "DeepSeek",
    api: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    images: false,
    maxTokensField: null,
    streamUsage: true,
    keyOptional: false
  },
  xai: {
    label: "xAI",
    api: "openai",
    baseUrl: "https://api.x.ai/v1",
    images: true,
    maxTokensField: null,
    streamUsage: true,
    keyOptional: false
  },
  groq: {
    label: "Groq",
    api: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    images: false,
    maxTokensField: null,
    streamUsage: true,
    keyOptional: false
  },
  openrouter: {
    label: "OpenRouter",
    api: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    images: true,
    maxTokensField: null,
    streamUsage: true,
    keyOptional: false
  },
  ollama: {
    label: "Ollama (local)",
    api: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    images: false,
    maxTokensField: null,
    streamUsage: true,
    keyOptional: true
  },
  lmstudio: {
    label: "LM Studio (local)",
    api: "openai",
    baseUrl: "http://127.0.0.1:1234/v1",
    images: false,
    maxTokensField: null,
    streamUsage: false,
    keyOptional: true
  },
  custom: {
    label: "Other OpenAI-compatible server",
    api: "openai",
    baseUrl: null,
    images: false,
    maxTokensField: null,
    streamUsage: false,
    keyOptional: true
  }
};

const ANTHROPIC_KEY = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;
const OTHER_KEY = /^[\x21-\x7e]{8,512}$/;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
// Ids that are never chat models with tools (embeddings, audio, images, ...).
const NOT_CHAT =
  /embed|whisper|tts|dall-e|moderation|transcribe|realtime|audio|image|imagen|veo|search|davinci|babbage|ocr|guard|rerank|aqa/i;

export function validModelId(id) {
  return typeof id === "string" && MODEL_ID.test(id);
}
export function validKey(provider, key) {
  const preset = PROVIDERS[provider];
  if (!preset || typeof key !== "string") return false;
  if (key === "") return preset.keyOptional;
  return provider === "anthropic" ? ANTHROPIC_KEY.test(key) : OTHER_KEY.test(key);
}
// https anywhere; plain http only to this machine (local model servers). No
// credentials, query or fragment. Returns the URL without a trailing slash.
export function normalizeBaseUrl(text) {
  let url;
  try {
    url = new URL(String(text).trim());
  } catch {
    throw new Error("The base URL is not a valid URL.");
  }
  if (url.username || url.password || url.search || url.hash)
    throw new Error("The base URL must not carry credentials, a query or a fragment.");
  if (url.protocol === "http:") {
    if (!LOOPBACK.has(url.hostname))
      throw new Error("Plain http is allowed only for a local server (127.0.0.1 or localhost).");
  } else if (url.protocol !== "https:") throw new Error("The base URL must use https.");
  return url.href.replace(/\/+$/, "");
}
// Whether two base URLs name the same server (scheme, host and port): a saved
// key may only ever go back to the server it was typed for.
export function sameServer(a, b) {
  try {
    return new URL(normalizeBaseUrl(a)).origin === new URL(normalizeBaseUrl(b)).origin;
  } catch {
    return false;
  }
}

// The key file: JSON {schemaVersion: 1, provider, baseUrl, key, model, images?}.
// A file holding only an Anthropic key (Stage 11-1) still works.
export function parseKeyFile(text) {
  const raw = String(text).trim();
  if (!raw.startsWith("{")) {
    if (!ANTHROPIC_KEY.test(raw))
      throw new Error("The API key file is not readable. Add an API key for the panel.");
    return keyConfig({ provider: "anthropic", key: raw, model: null });
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("The API key file is not readable. Add an API key for the panel.");
  }
  if (data === null || typeof data !== "object" || data.schemaVersion !== 1)
    throw new Error("The API key file is not readable. Add an API key for the panel.");
  return keyConfig(data);
}
function keyConfig(data) {
  const provider = data.provider;
  if (typeof provider !== "string" || !Object.hasOwn(PROVIDERS, provider))
    throw new Error("The API key file names an unknown provider. Add an API key for the panel.");
  const preset = PROVIDERS[provider];
  const key = data.key ?? "";
  if (!validKey(provider, key))
    throw new Error(
      "The API key file does not hold a valid " +
        preset.label +
        " key. Add an API key for the panel."
    );
  const baseUrl = preset.baseUrl ?? normalizeBaseUrl(data.baseUrl);
  const model = data.model ?? null;
  if (model !== null && !validModelId(model))
    throw new Error("The API key file names an invalid model. Add an API key for the panel.");
  if (data.images !== undefined && typeof data.images !== "boolean")
    throw new Error("The API key file is not readable. Add an API key for the panel.");
  return {
    provider,
    label: preset.label,
    api: preset.api,
    baseUrl,
    key,
    model,
    images: data.images ?? preset.images,
    maxTokensField: preset.maxTokensField,
    streamUsage: preset.streamUsage
  };
}
export function serializeKeyFile({ provider, baseUrl, key, model, images }) {
  const config = keyConfig({ provider, baseUrl, key, model, images });
  const body = { schemaVersion: 1, provider, baseUrl: config.baseUrl, key, model: config.model };
  if (images !== undefined) body.images = images;
  return JSON.stringify(body, null, 2) + "\n";
}

// Requests use redirect: "manual", so a redirect is never followed (it could
// carry the key to another server). Chromium then answers with an opaque
// response, Node with the redirect itself.
export function isRedirect(response) {
  return response.type === "opaqueredirect" || [301, 302, 303, 307, 308].includes(response.status);
}
export function redirectMessage(provider, label = PROVIDERS[provider].label) {
  return provider === "custom"
    ? "This address redirects to another address, and the key was not sent there. " +
        "Type the final address as the server URL."
    : label +
        " answered with a redirect to another address, and the key was not sent there. " +
        "A proxy or a Wi-Fi sign-in page may be in the way.";
}
// Chromium can hide a redirect behind a plain network failure.
export const UNREACHABLE_CUSTOM_HINT =
  "Check the server URL: if it redirects to another address, type the final one.";

// GET <baseUrl>/models -> sorted chat-model ids that can call tools, where the
// provider says which can. Errors carry the HTTP status only, never the key.
// Uses AbortController + setTimeout (CEP Chromium 99 has no AbortSignal.timeout).
export async function fetchModels({ fetch, baseUrl, key, provider, signal, timeoutMs = 15000 }) {
  const headers = { accept: "application/json" };
  if (key) headers.authorization = "Bearer " + key;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer =
    typeof timeoutMs === "number" && timeoutMs > 0
      ? setTimeout(() => controller.abort(), timeoutMs)
      : undefined;
  timer?.unref?.();
  try {
    let response;
    try {
      response = await fetch(baseUrl + "/models", {
        headers,
        redirect: "manual",
        signal: controller.signal
      });
    } catch {
      throw new Error(
        "Could not reach " +
          PROVIDERS[provider].label +
          " to list its models." +
          (provider === "custom" ? " " + UNREACHABLE_CUSTOM_HINT : "")
      );
    }
    if (isRedirect(response)) throw new Error(redirectMessage(provider));
    if (!response.ok)
      throw new Error(
        PROVIDERS[provider].label +
          " refused the model list (HTTP " +
          response.status +
          (response.status === 401 || response.status === 403 ? ": check the key" : "") +
          ")."
      );
    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error(PROVIDERS[provider].label + " sent an unreadable model list.");
    }
    return filterModels(body);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
export function filterModels(body) {
  const list = Array.isArray(body?.data)
    ? body.data
    : Array.isArray(body?.models)
      ? body.models
      : [];
  const ids = new Set();
  for (const entry of list) {
    if (entry === null || typeof entry !== "object") continue;
    // Gemini's OpenAI endpoint lists "models/<id>"; chat takes "<id>".
    const id = String(entry.id ?? entry.name ?? "").replace(/^models\//, "");
    if (!validModelId(id) || NOT_CHAT.test(id)) continue;
    // Mistral: capabilities.function_calling; OpenRouter: supported_parameters.
    if (entry.capabilities && entry.capabilities.function_calling === false) continue;
    if (entry.capabilities && entry.capabilities.completion_chat === false) continue;
    if (Array.isArray(entry.supported_parameters) && !entry.supported_parameters.includes("tools"))
      continue;
    ids.add(id);
  }
  return [...ids].sort();
}
