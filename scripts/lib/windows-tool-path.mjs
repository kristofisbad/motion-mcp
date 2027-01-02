// Full path of a Windows system tool: a bare name lets another program that
// happens to sit on PATH run instead.
import { win32 } from "node:path";

// `relative` is the tool's path under %SystemRoot%, backslashes included, for
// example "System32\\WindowsPowerShell\\v1.0\\powershell.exe".
export function windowsToolPath(relative, { env = process.env } = {}) {
  return win32.join(env.SystemRoot || env.windir || "C:\\Windows", relative);
}

export function powershellPath(options) {
  return windowsToolPath("System32\\WindowsPowerShell\\v1.0\\powershell.exe", options);
}

export function cmdPath(options) {
  return windowsToolPath("System32\\cmd.exe", options);
}
