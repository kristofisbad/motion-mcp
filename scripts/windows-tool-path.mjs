// Full path of a Windows system tool. A bare name lets another program that
// happens to sit on PATH run instead, and WSL interop cannot find the tool
// when the shell's PATH lacks the Windows folders (SSH, some editors), which
// killed `node scripts/mcp-server.mjs` with "Could not locate Windows
// %APPDATA% through WSL interop".
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";

function defaultWslpath(windowsPath) {
  return execFileSync("wslpath", ["-u", windowsPath], {
    encoding: "utf8",
    timeout: 5_000,
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}

// `relative` is the tool's path under %SystemRoot%, backslashes included, for
// example "System32\\WindowsPowerShell\\v1.0\\powershell.exe". On Windows the
// %SystemRoot% path is returned as is. In WSL the same file is returned under
// the mount of the system drive: /mnt/<drive> first, then the mount `wslpath`
// reports for the drive. Only when neither file exists does the bare name
// come back, so an odd setup still fails the way it always did.
export function windowsToolPath(
  relative,
  { platform = process.platform, env = process.env, exists = existsSync, wslpath } = {}
) {
  const systemRoot = env.SystemRoot || env.windir || "C:\\Windows";
  const windows = win32.join(systemRoot, ...relative.split("\\"));
  if (platform === "win32") return windows;
  const drive = /^[A-Za-z]:/.exec(windows);
  if (drive === null) return relative.split("\\").pop();
  const letter = drive[0].charAt(0).toLowerCase();
  const rest = windows.slice(2).replace(/\\/g, "/");
  const standard = posix.join("/mnt/" + letter, rest);
  if (exists(standard)) return standard;
  try {
    const mounted = posix.join((wslpath ?? defaultWslpath)(letter + ":\\"), rest);
    if (exists(mounted)) return mounted;
  } catch {
    // No wslpath (not WSL): the bare name below fails the way it always did.
  }
  return relative.split("\\").pop();
}

export function powershellPath(options) {
  return windowsToolPath("System32\\WindowsPowerShell\\v1.0\\powershell.exe", options);
}

export function cmdPath(options) {
  return windowsToolPath("System32\\cmd.exe", options);
}
