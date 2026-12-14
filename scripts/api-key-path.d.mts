export const API_KEY_FILE: string;
export const LEGACY_API_KEY_FILE: string;
export const API_SESSIONS_DIR: string;
export function currentKeyFile(home?: string): string;
export function writeKeyFileAtomically(
  text: string,
  keyFile?: string,
  legacyKeyFile?: string
): string;
