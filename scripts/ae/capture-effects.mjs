// Dev capture of the Stage 9b effect catalog in the one running AE 2027. Runs
// tests/host/EffectCatalog-Capture.jsx under the shared AE session lease, prints
// progress from the capture's JSON-lines file and writes the tracked catalog.
// A timeout names the effect that hung and keeps the lease; never kills AE.
// Usage: npm run capture:effects -- --owner-ready [--skip <matchName>]...
//        npm run capture:effects -- --from .local/stage-9b/effects-capture.jsonl
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { requireRunningAe, withAeSession } from "./ae-session.mjs";
import {
  BUILT_IN_CATEGORIES,
  EXCLUDED_MATCH_NAMES,
  buildEffectCatalog,
  effectMatchNames
} from "../lib/effect-catalog.mjs";

const root = resolve(import.meta.dirname, "../..");
const local = resolve(root, ".local/stage-9b");
const target = resolve(root, "packages/contracts/src/effect-catalog.json");
// The ES3 host's allowlist: only these effect matchNames are ever added (safety invariant 12).
const namesTarget = resolve(root, "packages/contracts/src/effect-names.json");

function readLines(file) {
  try {
    return readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
  } catch {
    return undefined; // Missing, unreadable or a line still being written.
  }
}
async function writeCatalog(lines) {
  const catalog = buildEffectCatalog(lines);
  await writeFile(target, JSON.stringify(catalog) + "\n");
  await writeFile(namesTarget, JSON.stringify(effectMatchNames(catalog)) + "\n");
  const blocked = catalog.effects.filter((effect) => effect.blocked).length;
  process.stdout.write(
    "Wrote " +
      catalog.effects.length +
      " effects (" +
      blocked +
      " blocked) to packages/contracts/src/effect-catalog.json\n"
  );
}

const args = process.argv.slice(2);
if (args[0] === "--from" && args[1] && args.length === 2) {
  const lines = readLines(resolve(args[1]));
  if (!lines) throw new Error("Cannot read " + args[1]);
  await writeCatalog(lines);
  process.exit(0);
}
if (args[0] !== "--owner-ready")
  throw new Error("Pass --owner-ready once the owner said ready; the capture uses a new comp.");
const skip = [];
for (let i = 1; i < args.length; i += 2) {
  if (args[i] !== "--skip" || !args[i + 1]) throw new Error("Usage: --skip <matchName>");
  skip.push(args[i + 1]);
}
const runner = resolve(root, ".agents/skills/ae-extendscript-wsl/scripts/run-ae-selftest.mjs");
if (!existsSync(runner)) throw new Error("Link the required ae-extendscript-wsl skill first.");
if (requireRunningAe().year !== "2027")
  throw new Error("Capture the effect catalog in AE 2027 only: the catalog is per-version data.");
await mkdir(local, { recursive: true });

await withAeSession("motion-mcp-effect-capture", async (session) => {
  const name = "aema-effect-capture-" + session.owner.requestId + ".jsonl";
  const capture = {
    file: resolve(session.temp.folder, name),
    windows: session.temp.windows + "/" + name
  };
  const harness = readFileSync(resolve(root, "tests/host/EffectCatalog-Capture.jsx"), "utf8");
  const marker = "/* @CAPTURE_OPTIONS@ */ {}";
  if (harness.split(marker).length !== 2) throw new Error("Expected one capture options marker.");
  const staged = resolve(local, "EffectCatalog-Capture.jsx");
  const options = {
    output: capture.windows,
    categories: BUILT_IN_CATEGORIES,
    exclude: EXCLUDED_MATCH_NAMES,
    skip
  };
  await writeFile(
    staged,
    harness.replace(marker, () => JSON.stringify(options))
  );
  const ownerFile = resolve(local, "capture-owner.json");
  await writeFile(ownerFile, JSON.stringify(session.owner) + "\n");
  session.markLaunched();
  let printed = 0;
  const progress = setInterval(() => {
    const lines = readLines(capture.file);
    if (!lines) return;
    const done = lines.filter((line) => line.event === "effect").length;
    if (done - printed >= 50) {
      printed = done;
      process.stdout.write("captured " + done + " effects\n");
    }
  }, 2000);
  const child = spawn(
    process.execPath,
    [runner, "--lease-owner", ownerFile, "--timeout", "1200", staged],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] }
  );
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const status = await new Promise((done) => child.on("close", done));
  clearInterval(progress);
  process.stdout.write(output);
  // A trusted harness report proves completion; timeout/no report keeps the lease.
  if (/^(PASS|FAIL) EffectCatalog-Capture\.jsx: \d+ captured, \d+ blocked/m.test(output))
    session.confirmComplete();
  const lines = readLines(capture.file) ?? [];
  await writeFile(
    resolve(local, "effects-capture.jsonl"),
    lines.map((line) => JSON.stringify(line)).join("\n") + "\n"
  );
  if (!session.canClean) {
    const finished = new Set(
      lines.filter((line) => line.event === "effect").map((line) => line.index)
    );
    const hung = lines.filter((line) => line.event === "start" && !finished.has(line.index)).pop();
    await writeFile(
      resolve(local, "capture-hang.json"),
      JSON.stringify({ matchName: hung?.matchName ?? null, at: new Date().toISOString() }) + "\n"
    );
    throw new Error(
      "Capture did not complete" +
        (hung ? "; last started effect " + hung.matchName : "") +
        ". Lease retained; inspect AE, then rerun with --skip for a hung effect."
    );
  }
  rmSync(capture.file, { force: true });
  if (status !== 0) throw new Error("Capture harness reported failures; see the output above.");
  await writeCatalog(lines);
});
