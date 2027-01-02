// Owner settings in the per-user data folder (D15, Stage 19):
// %APPDATA%\ae-motion-agent\settings.json on Windows,
// ~/Library/Application Support/ae-motion-agent/settings.json on macOS.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { joinUserDataFile, resolveUserDataDir } from "./user-data-path.mjs";

export function resolveSettingsFile(options = {}) {
  return joinUserDataFile(resolveUserDataDir(options), "settings.json");
}

// Mirror of packages/core settings.ts: a leading BOM (Notepad, PowerShell 5) is
// stripped, and a damaged file is distinguished from a missing or empty one so
// it is never mistaken for "no settings" and overwritten.
export function readSettingsFile(file = resolveSettingsFile()) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return error && error.code === "ENOENT" ? { kind: "missing" } : { kind: "damaged" };
  }
  const stripped = text.replace(/^\uFEFF/, "");
  if (stripped.trim() === "") return { kind: "missing" };
  let parsed;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return { kind: "damaged" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return { kind: "damaged" };
  return { kind: "ok", settings: parsed };
}

// The one message a damaged settings file produces; nothing may overwrite it.
// Kept identical to damagedSettingsMessage in packages/core/src/settings.ts.
export function damagedSettingsMessage(file) {
  return (
    "Settings file " +
    file +
    " is damaged (not a JSON object); nothing was changed. Fix or delete the file, then try again."
  );
}

export function writeSettingsFile(settings, file) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, file);
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows ACLs.
  }
  return file;
}

// AE_MOTION_EXPRESSIONS=1 or 0 beats the file, like packages/core settings.ts.
export function expressionsOn(env = process.env, file) {
  if (env.AE_MOTION_EXPRESSIONS === "1") return true;
  if (env.AE_MOTION_EXPRESSIONS === "0") return false;
  const read = readSettingsFile(file ?? resolveSettingsFile());
  return read.kind === "ok" && read.settings.expressions === true;
}
