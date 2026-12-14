// Panel API key file paths (Stage 19, D38): the in-panel agent reads the
// per-user data folder (%APPDATA%\ae-motion-agent\api-key.json on Windows).
// From WSL, `npm run panel:api-key` resolves %APPDATA% through Windows interop
// and writes there atomically; the old WSL file is read once as a fallback.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";

const USER_DATA_FOLDER = "ae-motion-agent";
const KEY_FILE_REL = ".config/ae-motion-agent/api-key.json";
const LEGACY_KEY_FILE_REL = ".config/ae-motion-agent/anthropic-api-key";

export const WSL_API_KEY_FILE = join(homedir(), KEY_FILE_REL);
export const LEGACY_API_KEY_FILE = join(homedir(), LEGACY_KEY_FILE_REL);
export const API_KEY_FILE = WSL_API_KEY_FILE;

function readWindowsAppData() {
  return execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "$env:APPDATA"],
    { encoding: "utf8", timeout: 15_000 }
  ).trim();
}

function wslToPosixPath(windowsPath) {
  return execFileSync("wslpath", ["-u", windowsPath], {
    encoding: "utf8",
    timeout: 5_000
  }).trim();
}

// Resolves the per-user api-key.json path that the panel's in-process agent
// reads: %APPDATA%\ae-motion-agent\api-key.json on Windows (and from WSL),
// ~/Library/Application Support/ae-motion-agent/api-key.json on macOS.
export function resolveKeyFile({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  appData,
  readAppData,
  toLocalPath
} = {}) {
  if (platform === "darwin") {
    return posix.join(home, "Library", "Application Support", USER_DATA_FOLDER, "api-key.json");
  }
  if (platform === "win32") {
    const base = appData || env.APPDATA || win32.join(home, "AppData", "Roaming");
    return win32.join(base, USER_DATA_FOLDER, "api-key.json");
  }
  // WSL / Linux developer setup: resolve Windows %APPDATA% to a local path.
  const raw = appData || env.APPDATA || (readAppData ?? readWindowsAppData)();
  if (!raw) throw new Error("Windows %APPDATA% is unavailable.");
  const localBase = raw.startsWith("/") ? raw : (toLocalPath ?? wslToPosixPath)(raw);
  return posix.join(localBase, USER_DATA_FOLDER, "api-key.json");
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
// deleting any legacy Anthropic key file.
export function writeKeyFileAtomically(
  text,
  keyFile = API_KEY_FILE,
  legacyKeyFile = LEGACY_API_KEY_FILE
) {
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
