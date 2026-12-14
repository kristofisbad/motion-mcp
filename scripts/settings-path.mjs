// Owner settings in the per-user data folder (D15, Stage 19):
// %APPDATA%\ae-motion-agent\settings.json on Windows (and from WSL),
// ~/Library/Application Support/ae-motion-agent/settings.json on macOS.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { joinUserDataFile, resolveUserDataDir } from "./user-data-path.mjs";

export const WSL_SETTINGS_FILE = join(homedir(), ".config/ae-motion-agent/settings.json");

export function resolveSettingsFile(options = {}) {
  return joinUserDataFile(resolveUserDataDir(options), "settings.json");
}

export function readSettings(file = resolveSettingsFile()) {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function writeSettingsFile(settings, file) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n", { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows / drvfs ACLs.
  }
  return file;
}

// One-time migration: if the old WSL settings.json exists and the per-user
// file does not yet exist, copy it over.
export function migrateSettingsFile(targetFile, oldFile = WSL_SETTINGS_FILE) {
  if (targetFile === oldFile || existsSync(targetFile) || !existsSync(oldFile)) return false;
  const parsed = readSettings(oldFile);
  writeSettingsFile(parsed, targetFile);
  return true;
}

// AE_MOTION_EXPRESSIONS=1 or 0 beats the file, like packages/core settings.ts.
export function expressionsOn(env = process.env, file) {
  if (env.AE_MOTION_EXPRESSIONS === "1") return true;
  if (env.AE_MOTION_EXPRESSIONS === "0") return false;
  return readSettings(file ?? resolveSettingsFile()).expressions === true;
}
