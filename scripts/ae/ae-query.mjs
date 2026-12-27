import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pairingSource } from "../lib/pairing-source.mjs";
import { native, windowsNode } from "../lib/windows-node.mjs";

const root = resolve(import.meta.dirname, "../..");
const bundle = resolve(root, "dist/query-client.cjs");
if (!existsSync(bundle)) throw new Error("Run npm run build first.");
const token = pairingSource(resolve(root, ".ae-motion-agent-token"));
const args = process.argv.slice(2);
// WSL NAT cannot reach Windows loopback. Never widen the bridge bind address.
const result = spawnSync(windowsNode(), [native(bundle), native(token), ...args], {
  stdio: "inherit"
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
