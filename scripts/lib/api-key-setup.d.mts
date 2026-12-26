import type { KeyConfig, ProviderId } from "./api-providers.mjs";

export interface SetupApiKeyOptions {
  ask(question: string): Promise<string>;
  askHidden(question: string): Promise<string>;
  print(text: string): void;
  fetch: typeof globalThis.fetch;
  writeKeyFile(text: string): Promise<string | void> | string | void;
  keyFilePath?: string;
  fallbackKeyConfig?: KeyConfig | null;
}

export interface SetupApiKeyResult {
  provider: ProviderId;
  baseUrl: string;
  model: string | null;
  images: boolean | undefined;
  savedPath: string;
}

export function setupApiKey(options: SetupApiKeyOptions): Promise<SetupApiKeyResult>;
