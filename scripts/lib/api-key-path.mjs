// Panel API key file paths (Stage 19, D38): the in-panel agent reads the
// per-user data folder (%APPDATA%\ae-motion-agent\api-key.json on Windows).
// From WSL, `npm run panel:api-key` resolves %APPDATA% through Windows interop
// and writes there atomically; the old WSL file is read once as a fallback.
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { joinUserDataFile, resolveUserDataDir } from "./user-data-path.mjs";

const KEY_FILE_REL = ".config/ae-motion-agent/api-key.json";
const LEGACY_KEY_FILE_REL = ".config/ae-motion-agent/anthropic-api-key";

export const WSL_API_KEY_FILE = join(homedir(), KEY_FILE_REL);
export const LEGACY_API_KEY_FILE = join(homedir(), LEGACY_KEY_FILE_REL);

// Resolves the per-user api-key.json path that the panel's in-process agent
// reads: %APPDATA%\ae-motion-agent\api-key.json on Windows (and from WSL),
// ~/Library/Application Support/ae-motion-agent/api-key.json on macOS.
export function resolveKeyFile(options = {}) {
  return joinUserDataFile(resolveUserDataDir(options), "api-key.json");
}

// Prefer the Stage 18 WSL JSON key file, fall back to the Stage 11 Anthropic
// key file if present, otherwise return the new WSL path.
export function currentKeyFile(home = homedir()) {
  const next = join(home, KEY_FILE_REL);
  if (existsSync(next)) return next;
  const legacy = join(home, LEGACY_KEY_FILE_REL);
  if (existsSync(legacy)) return legacy;
  return next;
}

// Write the key file atomically with 0600 permissions (where supported) before
// deleting any legacy key files.
export function writeKeyFileAtomically(text, keyFile, legacyKeyFile = null) {
  if (!keyFile) throw new Error("A key file path is required.");
  mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
  const tmpFile = keyFile + ".tmp";
  writeFileSync(tmpFile, text, { mode: 0o600 });
  try {
    chmodSync(tmpFile, 0o600);
  } catch {
    // Windows / drvfs ACLs.
  }
  renameSync(tmpFile, keyFile);
  try {
    chmodSync(keyFile, 0o600);
  } catch {
    // Windows / drvfs ACLs.
  }
  if (legacyKeyFile) rmSync(legacyKeyFile, { force: true });
  return keyFile;
}

// After writing the key to the per-user data folder, remove any old WSL key
// files so only one copy of the secret remains on disk.
export function cleanupOldWslKeyFiles(
  targetKeyFile,
  oldFiles = [WSL_API_KEY_FILE, LEGACY_API_KEY_FILE]
) {
  let removed = false;
  for (const old of oldFiles) {
    if (old && old !== targetKeyFile && existsSync(old)) {
      rmSync(old, { force: true });
      removed = true;
    }
  }
  return removed;
}
