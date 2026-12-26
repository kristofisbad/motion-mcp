// MCP client entry from WSL: run the bundled server with Windows Node (WSL NAT
// cannot reach the Windows loopback bridge, D1) and relay its stdio.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pairingSource } from "./lib/pairing-source.mjs";
import { expressionsOn } from "./lib/settings-path.mjs";
import { native, root, windowsNode } from "./lib/windows-node.mjs";

const bundle = resolve(root, "dist/mcp-server.cjs");
if (!existsSync(bundle)) throw new Error("Run npm run build first.");
const token = pairingSource(resolve(root, ".ae-motion-agent-token"));
// stdout is relayed, not inherited: MCP clients make their stdout pipe
// non-blocking, and WSL interop drops a Windows process's writes that hit
// EAGAIN ("write failed 11: Resource temporarily unavailable"), which hung or
// corrupted large replies such as 512 px render images (2026-11-24). Node's
// stream pipe handles back-pressure.
const child = spawn(
  windowsNode(),
  [native(bundle), native(token), expressionsOn() ? "--expressions" : "--expressions=off"],
  { stdio: ["pipe", "pipe", "inherit"] }
);
child.stdout.pipe(process.stdout);
// stdin is piped, not inherited: when this launcher ends for any reason, even
// a hard kill, the Windows server sees its stdin close and exits.
process.stdin.pipe(child.stdin);
child.stdin.on("error", () => undefined);
const stop = () => {
  child.stdin.end();
  child.kill();
};
process.stdin.on("end", stop);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, stop);
// "close" waits for the relayed stdout to end, so the last reply is not cut.
child.on("close", (code) => process.exit(code ?? 1));
