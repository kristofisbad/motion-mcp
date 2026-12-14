export const WSL_API_KEY_FILE: string;
export const LEGACY_API_KEY_FILE: string;
export function resolveKeyFile(options?: {
  platform?: string;
  env?: Record<string, string | undefined>;
  home?: string;
  appData?: string;
  readAppData?: () => string;
  toLocalPath?: (windowsPath: string) => string;
}): string;
export function currentKeyFile(home?: string): string;
export function writeKeyFileAtomically(
  text: string | Uint8Array,
  keyFile: string,
  legacyKeyFile?: string | null
): string;
export function cleanupOldWslKeyFiles(targetKeyFile: string, oldFiles?: string[]): boolean;
