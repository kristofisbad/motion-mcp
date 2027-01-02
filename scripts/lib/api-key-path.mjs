// Panel API key file paths (Stage 19, D38): the in-panel agent reads the
// per-user data folder (%APPDATA%\ae-motion-agent\api-key.json on Windows).
import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { joinUserDataFile, resolveUserDataDir } from "./user-data-path.mjs";

// Resolves the per-user api-key.json path that the panel's in-process agent
// reads: %APPDATA%\ae-motion-agent\api-key.json on Windows,
// ~/Library/Application Support/ae-motion-agent/api-key.json on macOS.
export function resolveKeyFile(options = {}) {
  return joinUserDataFile(resolveUserDataDir(options), "api-key.json");
}

// Write the key file atomically with 0600 permissions (where supported).
export function writeKeyFileAtomically(text, keyFile) {
  if (!keyFile) throw new Error("A key file path is required.");
  mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
  const tmpFile = keyFile + ".tmp";
  writeFileSync(tmpFile, text, { mode: 0o600 });
  try {
    chmodSync(tmpFile, 0o600);
  } catch {
    // Windows ACLs.
  }
  renameSync(tmpFile, keyFile);
  try {
    chmodSync(keyFile, 0o600);
  } catch {
    // Windows ACLs.
  }
  return keyFile;
}
