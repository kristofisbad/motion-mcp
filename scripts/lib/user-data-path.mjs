// Per-user data folder resolution from WSL, Windows or macOS (Stage 19, D38).
// Shared by `npm run panel:api-key`, `npm run settings` and `scripts/mcp-server.mjs`.
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { powershellPath } from "./windows-tool-path.mjs";

export const USER_DATA_FOLDER = "ae-motion-agent";

function readWindowsAppData() {
  try {
    return execFileSync(
      powershellPath(),
      ["-NoProfile", "-NonInteractive", "-Command", "$env:APPDATA"],
      { encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] }
    ).trim();
  } catch {
    throw new Error(
      "Could not locate Windows %APPDATA% through WSL interop. Run from WSL with Windows interop enabled, or set APPDATA."
    );
  }
}

function wslToPosixPath(windowsPath) {
  try {
    return execFileSync("wslpath", ["-u", windowsPath], {
      encoding: "utf8",
      timeout: 5_000,
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
  } catch {
    throw new Error(
      "Could not convert Windows %APPDATA% path with wslpath. Run from WSL with Windows interop enabled."
    );
  }
}

// Resolves the per-user data folder (%APPDATA%\ae-motion-agent on Windows and
// from WSL, ~/Library/Application Support/ae-motion-agent on macOS).
export function resolveUserDataDir({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  appData,
  readAppData,
  toLocalPath
} = {}) {
  if (platform === "darwin") {
    return posix.join(home, "Library", "Application Support", USER_DATA_FOLDER);
  }
  if (platform === "win32") {
    const base = appData || env.APPDATA || win32.join(home, "AppData", "Roaming");
    return win32.join(base, USER_DATA_FOLDER);
  }
  const raw = appData || env.APPDATA || (readAppData ?? readWindowsAppData)();
  if (!raw) throw new Error("Windows %APPDATA% is unavailable.");
  const localBase = raw.startsWith("/") ? raw : (toLocalPath ?? wslToPosixPath)(raw);
  return posix.join(localBase, USER_DATA_FOLDER);
}

export function joinUserDataFile(dir, fileName) {
  const path = /^[A-Za-z]:[\\/]/.test(dir) ? win32 : posix;
  return path.join(dir, fileName);
}
