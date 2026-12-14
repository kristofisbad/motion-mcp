// The panel's API key lives outside the repository, readable only by the
// WSL user (Stage 11-1 legacy plain Anthropic key; Stage 18 multi-provider JSON).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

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
