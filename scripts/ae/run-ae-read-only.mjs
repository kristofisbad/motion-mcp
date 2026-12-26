import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { requireRunningAe, withAeSession } from "./ae-session.mjs";

const root = resolve(import.meta.dirname, "../..");
if (process.platform === "win32")
  throw new Error("Run the AE harness from WSL with the linked ae-extendscript-wsl skill.");
const runner = resolve(root, ".agents/skills/ae-extendscript-wsl/scripts/run-ae-selftest.mjs");
if (!existsSync(runner) || !existsSync(resolve(root, "dist/ae-panel/jsx/host.jsx")))
  throw new Error("Build first and link the required ae-extendscript-wsl skill.");
requireRunningAe();
await withAeSession("motion-mcp-read-only", async (session) => {
  await mkdir(resolve(root, ".local"), { recursive: true });
  const ownerFile = resolve(root, ".local/read-only-selftest-owner.json");
  await writeFile(ownerFile, JSON.stringify(session.owner) + "\n");
  session.markLaunched();
  const result = spawnSync(
    process.execPath,
    [
      runner,
      "--lease-owner",
      ownerFile,
      "--timeout",
      "120",
      resolve(root, "tests/host/ReadOnly-SelfTest.jsx")
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024 }
  );
  await writeFile(
    resolve(root, ".local/ae-read-only-last.log"),
    (result.stdout ?? "") + (result.stderr ?? "")
  );
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  // A trusted harness report proves completion even when an assertion failed.
  // Timeout/no-report paths retain the lease. Never infer completion from exit 1.
  const report = /^(PASS|FAIL) ReadOnly-SelfTest\.jsx: \d+ passed, \d+ failed; AE /m;
  if (report.test(result.stdout + result.stderr)) session.confirmComplete();
  if (result.status !== 0)
    throw new Error(
      session.canClean
        ? "AE read-only harness completed with failed checks; see .local/ae-read-only-last.log."
        : "AE completion is uncertain. Its lease is retained; inspect AE before continuing."
    );
  if (!session.canClean)
    throw new Error("Runner returned without a trusted completion report; lease retained.");
});
