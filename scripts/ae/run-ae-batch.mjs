import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { requireRunningAe, withAeSession } from "./ae-session.mjs";

const root = resolve(import.meta.dirname, "../..");
if (process.argv.slice(2).length !== 1 || process.argv[2] !== "--owner-ready")
  throw new Error(
    "Owner consent is required. Once the owner says ready, pass --owner-ready; do not ask again or require an empty/unsaved project. Tests use only owned scratch comps and never reset, save or close the project."
  );
if (process.platform === "win32")
  throw new Error("Run from WSL with the linked ae-extendscript-wsl skill.");
const runner = resolve(root, ".agents/skills/ae-extendscript-wsl/scripts/run-ae-selftest.mjs");
const host = resolve(root, "dist/ae-panel/jsx/host.jsx");
if (!existsSync(runner) || !existsSync(host))
  throw new Error("Build first and link the required ae-extendscript-wsl skill.");
requireRunningAe();
await withAeSession("motion-mcp-batch", async (session) => {
  const source = await readFile(host, "utf8"),
    marker = "/* @HOST_TEST_OPERATION_BOUNDARY@ */";
  if (source.split(marker).length !== 2)
    throw new Error("Expected exactly one host fault-injection marker.");
  await mkdir(resolve(root, ".local/stage-1"), { recursive: true });
  // Fixed test-source instrumentation, not an executable operation or developer
  // switch in production. Host whitelist and full preflight stay unchanged.
  await writeFile(
    resolve(root, ".local/stage-1/failure-host.jsx"),
    source.replace(marker, 'if (i === 1) fail("HOST_EXCEPTION", "Injected checkpoint failure");')
  );
  const ownerFile = resolve(root, ".local/stage-1/selftest-owner.json");
  await writeFile(ownerFile, JSON.stringify(session.owner) + "\n");
  session.markLaunched();
  const result = spawnSync(
    process.execPath,
    [
      runner,
      "--lease-owner",
      ownerFile,
      "--timeout",
      "180",
      resolve(root, "tests/host/Batch-SelfTest.jsx")
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024 }
  );
  const output = (result.stdout ?? "") + (result.stderr ?? "");
  await writeFile(resolve(root, ".local/stage-1/batch-last.log"), output);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (/^(PASS|FAIL) Batch-SelfTest\.jsx: \d+ passed, \d+ failed; AE /m.test(output))
    session.confirmComplete();
  if (result.status !== 0)
    throw new Error(
      session.canClean
        ? "Native suite completed with failed checks; inspect .local/stage-1/batch-last.log."
        : "AE completion is uncertain. The shared lease/evidence are retained. Stop desktop tests and inspect AE."
    );
  if (!session.canClean) throw new Error("No trusted completion report. Shared lease retained.");
});
