// Shared by the WSL launchers: find Windows Node 22+ (WSL NAT cannot reach the
// Windows loopback bridge, D1) and map WSL paths to Windows ones.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const root = resolve(import.meta.dirname, "../..");
export function windowsNode() {
  if (process.platform === "win32") return process.execPath;
  const portable = resolve(root, ".local/runtime/windows-node/node.exe");
  // The standard install folder by full path: a shell without the Windows
  // folders on its PATH (SSH) cannot find node.exe by name.
  const installed = "/mnt/c/Program Files/nodejs/node.exe";
  const node =
    process.env.AEMOTIONAGENT_WINDOWS_NODE ?? [portable, installed].find(existsSync) ?? "node.exe";
  const version = spawnSync(node, ["--version"], { encoding: "utf8", timeout: 15_000 });
  if (version.error || version.status !== 0 || Number(/^v(\d+)\./.exec(version.stdout)?.[1]) < 22)
    throw new Error(
      "Windows Node 22+ is required. Install it or set AEMOTIONAGENT_WINDOWS_NODE to its WSL executable path."
    );
  return node;
}
export function native(path) {
  if (process.platform === "win32") return path;
  const mapped = spawnSync("wslpath", ["-w", path], { encoding: "utf8", timeout: 15_000 });
  if (mapped.error || mapped.status !== 0) throw new Error("Cannot map a path to Windows.");
  return mapped.stdout.trim();
}
