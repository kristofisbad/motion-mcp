// Deletes this tool's runtime leftovers: all audit logs in logs/audit, and
// render PNGs and cancel markers in the Windows %TEMP% that are older than ten
// minutes (younger ones may belong to a request still running in AE).
import { readdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { windowsTemp } from "./ae/ae-session.mjs";

const root = resolve(import.meta.dirname, "..");
const IN_USE_MS = 10 * 60 * 1000;
async function clean(directory, keep) {
  let names;
  try {
    names = await readdir(directory);
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }
  let removed = 0;
  for (const name of names) {
    const path = join(directory, name);
    const info = await stat(path);
    if (!info.isFile() || !keep(name, info)) continue;
    await rm(path, { force: true });
    removed += 1;
  }
  return removed;
}
const audit = await clean(join(root, "logs/audit"), (name) => name.endsWith(".jsonl"));
const lines = ["Removed " + audit + " audit log file(s)."];
let temp;
try {
  temp = windowsTemp(false).folder;
} catch {
  lines.push("Windows %TEMP% is unavailable; render and cancel files were not checked.");
}
if (temp !== undefined) {
  const old = (_name, info) => Date.now() - info.mtimeMs > IN_USE_MS;
  const renders = await clean(
    join(temp, "ae-motion-agent-renders"),
    (name, info) => name.endsWith(".png") && old(name, info)
  );
  const markers = await clean(join(temp, "ae-motion-agent-cancel"), old);
  lines.push("Removed " + renders + " render file(s) and " + markers + " cancel marker(s).");
}
process.stdout.write(lines.join("\n") + "\n");
