import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pairingSource } from "../lib/pairing-source.mjs";

const root = resolve(import.meta.dirname, "../..");
const bundle = resolve(root, "dist/query-client.cjs");
if (!existsSync(bundle)) throw new Error("Run npm run build first.");
const token = pairingSource(resolve(root, ".ae-motion-agent-token"));
const args = process.argv.slice(2);
if (process.platform === "win32") {
  const result = spawnSync(process.execPath, [bundle, token, ...args], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} else {
  // WSL NAT cannot reach Windows loopback. Never widen the bridge bind address.
  const portable = resolve(root, ".local/runtime/windows-node/node.exe");
  const node =
    process.env.AEMOTIONAGENT_WINDOWS_NODE ?? (existsSync(portable) ? portable : "node.exe");
  const version = spawnSync(node, ["--version"], { encoding: "utf8", timeout: 15_000 });
  if (
    version.error ||
    version.status !== 0 ||
    !/^v(\d+)\./.test(version.stdout) ||
    Number(/^v(\d+)\./.exec(version.stdout)[1]) < 22
  )
    throw new Error(
      "Windows Node 22+ is required. Install it or set AEMOTIONAGENT_WINDOWS_NODE to its WSL executable path."
    );
  const native = (path) => {
    const mapped = spawnSync("wslpath", ["-w", path], { encoding: "utf8", timeout: 15_000 });
    if (mapped.error || mapped.status !== 0)
      throw new Error("Cannot map the query client to Windows.");
    return mapped.stdout.trim();
  };
  const result = spawnSync(node, [native(bundle), native(token), ...args], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
