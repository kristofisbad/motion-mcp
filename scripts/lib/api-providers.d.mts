export interface ProviderPreset {
  label: string;
  api: "anthropic" | "openai";
  baseUrl: string | null;
  images: boolean;
  maxTokensField: "max_completion_tokens" | "max_tokens" | null;
  streamUsage: boolean;
  keyOptional: boolean;
}
export type ProviderId =
  | "anthropic"
  | "openai"
  | "mistral"
  | "gemini"
  | "deepseek"
  | "xai"
  | "groq"
  | "openrouter"
  | "ollama"
  | "lmstudio"
  | "custom";
export const PROVIDERS: Record<ProviderId, ProviderPreset>;
/** A parsed key file: everything the adapters need. `key` never leaves the agent process. */
export interface KeyConfig {
  provider: ProviderId;
  label: string;
  api: "anthropic" | "openai";
  baseUrl: string;
  key: string;
  model: string | null;
  images: boolean;
  maxTokensField: "max_completion_tokens" | "max_tokens" | null;
  streamUsage: boolean;
}
export function validModelId(id: unknown): id is string;
export function validKey(provider: string, key: unknown): boolean;
export function normalizeBaseUrl(text: string): string;
export function sameServer(a: string, b: string): boolean;
export function parseKeyFile(text: string): KeyConfig;
export function serializeKeyFile(input: {
  provider: ProviderId;
  baseUrl?: string | null;
  key: string;
  model: string | null;
  images?: boolean;
}): string;
export function fetchModels(input: {
  fetch: typeof globalThis.fetch;
  baseUrl: string;
  key: string;
  provider: ProviderId;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<string[]>;
export function isRedirect(response: Response): boolean;
export function redirectMessage(provider: ProviderId, label?: string): string;
export const UNREACHABLE_CUSTOM_HINT: string;
export function filterModels(body: unknown): string[];
