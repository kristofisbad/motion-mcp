// MCP client entry: picks the pairing file and the expressions setting, runs
// the bundled server and relays its stdio.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pairingSource } from "./lib/pairing-source.mjs";
import { expressionsOn } from "./lib/settings-path.mjs";

const root = resolve(import.meta.dirname, "..");
const bundle = resolve(root, "dist/mcp-server.cjs");
if (!existsSync(bundle)) throw new Error("Run npm run build first.");
const token = pairingSource(resolve(root, ".ae-motion-agent-token"));
// stdout is relayed, not inherited: Node's stream pipe handles back-pressure
// when a client reads a large reply slowly.
const child = spawn(
  process.execPath,
  [bundle, token, expressionsOn() ? "--expressions" : "--expressions=off"],
  { stdio: ["pipe", "pipe", "inherit"] }
);
child.stdout.pipe(process.stdout);
// stdin is piped, not inherited: when this launcher ends for any reason, even
// a hard kill, the server sees its stdin close and exits.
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
