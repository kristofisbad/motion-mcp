// Panel API-key backend from WSL (Stage 11-1, Stage 18): run dist/api-agent.cjs
// with Windows Node over inherited stdio. Only file paths are passed, never the key.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { API_SESSIONS_DIR, currentKeyFile } from "./api-key-path.mjs";
import { expressionsOn } from "./settings-path.mjs";
import { native, root, windowsNode } from "./windows-node.mjs";

const listModels = process.argv.includes("--list-models");
const bundle = resolve(root, "dist/api-agent.cjs");
const token = resolve(root, ".ae-motion-agent-token");
if (!existsSync(bundle) || (!listModels && !existsSync(token)))
  throw new Error("Run npm run build and npm run panel:install first.");
mkdirSync(API_SESSIONS_DIR, { recursive: true, mode: 0o700 });
const passed = [];
if (listModels) passed.push("--list-models");
for (const name of ["--model", "--effort", "--resume"]) {
  const index = process.argv.indexOf(name);
  if (index >= 0 && index + 1 < process.argv.length) passed.push(name, process.argv[index + 1]);
}
const child = spawn(
  windowsNode(),
  [
    native(bundle),
    "--key-file",
    native(currentKeyFile()),
    ...(listModels ? [] : ["--token-file", native(token)]),
    "--sessions",
    native(API_SESSIONS_DIR),
    expressionsOn() ? "--expressions" : "--expressions=off",
    ...passed
  ],
  { stdio: ["pipe", "pipe", "inherit"] }
);
// stdout is relayed, not inherited: WSL interop drops a Windows process's
// writes to a non-blocking pipe that hit EAGAIN (see scripts/mcp-server.mjs).
child.stdout.pipe(process.stdout);
// Stop in the panel kills wsl.exe: this side's stdin ends or a signal
// arrives. Either way the Windows process sees its stdin close and exits at
// once, so no further request or tool call runs.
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
