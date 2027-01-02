// Per-user data folder of the scripts, the same one the panel uses
// (packages/core/src/user-paths.ts): %APPDATA%\ae-motion-agent on Windows,
// ~/Library/Application Support/ae-motion-agent on macOS.
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

export const USER_DATA_FOLDER = "ae-motion-agent";

export function resolveUserDataDir({
  platform = process.platform,
  env = process.env,
  home = homedir()
} = {}) {
  if (platform === "win32")
    return win32.join(env.APPDATA || win32.join(home, "AppData", "Roaming"), USER_DATA_FOLDER);
  if (platform === "darwin")
    return posix.join(home, "Library", "Application Support", USER_DATA_FOLDER);
  return posix.join(env.XDG_CONFIG_HOME || posix.join(home, ".config"), USER_DATA_FOLDER);
}

export function joinUserDataFile(dir, fileName) {
  const path = /^[A-Za-z]:[\\/]/.test(dir) ? win32 : posix;
  return path.join(dir, fileName);
}
