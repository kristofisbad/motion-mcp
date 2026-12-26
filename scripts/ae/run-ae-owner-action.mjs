import { existsSync } from "node:fs";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { basename, resolve } from "node:path";
import { requireRunningAe, withAeSession } from "./ae-session.mjs";

export function enableOwnerActionInHostSource(source, actionId) {
  const idAt = source.indexOf(`"id":${JSON.stringify(actionId)}`);
  if (idAt < 0) return source;
  const objStart = source.lastIndexOf("{", idAt);
  if (objStart < 0) return source;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let objEnd = -1;
  for (let i = objStart; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        objEnd = i + 1;
        break;
      }
    }
  }
  if (objEnd < 0) return source;
  const entry = source.slice(objStart, objEnd);
  const coveredAt = entry.indexOf('"covered":false');
  if (coveredAt < 0) return source;
  const absoluteAt = objStart + coveredAt;
  return (
    source.slice(0, absoluteAt) +
    '"covered":true' +
    source.slice(absoluteAt + '"covered":false'.length)
  );
}

export async function runAeOwnerActionSuite(config) {
  const root = resolve(import.meta.dirname, "../..");
  if (process.argv.slice(2).length !== 1 || process.argv[2] !== "--owner-ready")
    throw new Error(
      "Owner consent is required. Once the owner says ready, pass --owner-ready; do not ask again or require an empty/unsaved project. Tests use only owned scratch comps and never reset, save or close the project."
    );
  if (process.platform === "win32")
    throw new Error("Run from WSL with the linked ae-extendscript-wsl skill.");
  const runner = resolve(root, ".agents/skills/ae-extendscript-wsl/scripts/run-ae-selftest.mjs");
  const host = resolve(root, "dist/ae-panel/jsx/host.jsx");
  const ffxDir = resolve(root, "dist/ae-panel/ffx");
  if (!existsSync(runner) || !existsSync(host) || (config.copyFfx && !existsSync(ffxDir)))
    throw new Error("Build first and link the required ae-extendscript-wsl skill.");
  requireRunningAe();
  const selftestName = basename(config.selftestFile).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const reportPattern = new RegExp(
    `^(PASS|FAIL) ${selftestName}: \\d+ passed, \\d+ failed; AE `,
    "m"
  );
  await withAeSession(config.sessionName, async (session) => {
    await mkdir(resolve(root, ".local/stage-12/jsx"), { recursive: true });
    if (config.copyFfx) {
      await cp(ffxDir, resolve(root, ".local/stage-12/ffx"), { recursive: true });
    }
    const source = await readFile(host, "utf8");
    // Enable the uncovered action in this staged copy only, bounded to its own
    // JSON entry so a later uncovered action is never flipped.
    const coveredSource = enableOwnerActionInHostSource(source, config.actionId);
    await writeFile(resolve(root, ".local/stage-12/jsx/host.jsx"), coveredSource, "utf8");
    const ownerFile = resolve(root, ".local/stage-12/selftest-owner.json");
    await writeFile(ownerFile, JSON.stringify(session.owner) + "\n");
    session.markLaunched();
    const result = spawnSync(
      process.execPath,
      [runner, "--lease-owner", ownerFile, "--timeout", "180", resolve(root, config.selftestFile)],
      { cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024 }
    );
    const output = (result.stdout ?? "") + (result.stderr ?? "");
    await writeFile(resolve(root, config.logFile), output);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.error) throw result.error;
    if (reportPattern.test(output)) session.confirmComplete();
    if (result.status !== 0)
      throw new Error(
        session.canClean
          ? `Native suite completed with failed checks; inspect ${config.logFile}.`
          : "AE completion is uncertain. The shared lease/evidence are retained. Stop desktop tests and inspect AE."
      );
    if (!session.canClean) throw new Error("No trusted completion report. Shared lease retained.");
  });
}
