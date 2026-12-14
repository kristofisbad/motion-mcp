// The panel's API key lives outside the repository, readable only by the
// WSL user (Stage 11-1 legacy plain Anthropic key; Stage 18 multi-provider JSON).
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const KEY_FILE_REL = ".config/ae-motion-agent/api-key.json";
const LEGACY_KEY_FILE_REL = ".config/ae-motion-agent/anthropic-api-key";

export const API_KEY_FILE = join(homedir(), KEY_FILE_REL);
export const LEGACY_API_KEY_FILE = join(homedir(), LEGACY_KEY_FILE_REL);
export const API_SESSIONS_DIR = join(homedir(), ".cache/ae-motion-agent/agent/api-sessions");

// Prefer the Stage 18 JSON key file, fall back to the Stage 11 Anthropic key
// file if present, otherwise return the new path.
export function currentKeyFile(home = homedir()) {
  const next = join(home, KEY_FILE_REL);
  if (existsSync(next)) return next;
  const legacy = join(home, LEGACY_KEY_FILE_REL);
  if (existsSync(legacy)) return legacy;
  return next;
}

// Write the key file atomically with 0600 permissions before deleting the
// legacy Anthropic key file.
export function writeKeyFileAtomically(
  text,
  keyFile = API_KEY_FILE,
  legacyKeyFile = LEGACY_API_KEY_FILE
) {
  mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
  const tmpFile = keyFile + ".tmp";
  writeFileSync(tmpFile, text, { mode: 0o600 });
  chmodSync(tmpFile, 0o600);
  renameSync(tmpFile, keyFile);
  chmodSync(keyFile, 0o600);
  rmSync(legacyKeyFile, { force: true });
  return keyFile;
}
