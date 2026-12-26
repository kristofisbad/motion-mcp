import { randomBytes } from "node:crypto";
import { cp, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

export const BUNDLE_ID = "local.ae-motion-agent";
function bundleId(xml) {
  return /\bExtensionBundleId\s*=\s*(["'])([^"']+)\1/.exec(xml)?.[2];
}
const files = [
  "index.html",
  "panel.css",
  "ui.js",
  "bridge/embedded.cjs",
  "agent/runner.cjs",
  "jsx/host.jsx",
  "CSXS/manifest.xml"
];
export const PANEL_FILES = files;
// agent (optional): the panel chat runner's WSL paths, written as agent.json.
export async function installPanel({
  source,
  userCepRoot,
  otherCepRoots = [],
  token,
  agent = null
}) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid pairing token.");
  const wslPath = (value) => typeof value === "string" && /^\/[^\0\r\n]*$/.test(value);
  if (
    agent !== null &&
    !(
      wslPath(agent.workdir) &&
      // Claude Code, Codex or both.
      (agent.claude !== undefined || agent.codex !== undefined) &&
      (agent.claude === undefined || (wslPath(agent.claude) && wslPath(agent.mcpConfig))) &&
      (agent.codex === undefined || (wslPath(agent.codex) && wslPath(agent.codexHome)))
    )
  )
    throw new Error("Invalid panel agent configuration.");
  for (const file of files)
    if (!(await lstat(join(source, file))).isFile())
      throw new Error("Build the complete panel before installing.");
  const manifest = await readFile(join(source, "CSXS/manifest.xml"), "utf8");
  if (bundleId(manifest) !== BUNDLE_ID) throw new Error("Wrong source bundle ID.");
  const destination = resolve(userCepRoot, BUNDLE_ID);
  for (const root of [userCepRoot, ...otherCepRoots]) {
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    for (const entry of entries) {
      const path = resolve(root, entry.name);
      if (path === destination || (!entry.isDirectory() && !entry.isSymbolicLink())) continue;
      let xml;
      try {
        xml = await readFile(join(path, "CSXS/manifest.xml"), "utf8");
      } catch (error) {
        if (error.code === "ENOENT") continue;
        throw error;
      }
      if (bundleId(xml) === BUNDLE_ID)
        throw new Error("Duplicate bundle exists at " + path + "; it was not changed.");
    }
  }
  let exists = false;
  try {
    const stat = await lstat(destination);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new Error("Destination is not an owned extension directory.");
    exists = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (exists) {
    let xml;
    try {
      xml = await readFile(join(destination, "CSXS/manifest.xml"), "utf8");
    } catch {
      throw new Error("Destination has no readable ownership manifest; it was not changed.");
    }
    if (bundleId(xml) !== BUNDLE_ID)
      throw new Error("Destination is not our extension; it was not changed.");
  }
  await mkdir(userCepRoot, { recursive: true });
  const suffix = randomBytes(12).toString("hex");
  const staging = destination + ".staging-" + suffix;
  const backup = destination + ".backup-" + suffix;
  let moved = false,
    installed = false;
  try {
    await cp(source, staging, { recursive: true });
    await writeFile(
      // Must equal BRIDGE_PORT in packages/contracts (asserted in tests/unit/setup/install.test.ts).
      join(staging, "pairing.json"),
      JSON.stringify({ schemaVersion: 1, port: 38422, token }) + "\n",
      { mode: 0o600 }
    );
    if (agent !== null)
      await writeFile(
        join(staging, "agent.json"),
        JSON.stringify({
          schemaVersion: 1,
          ...(agent.claude === undefined
            ? {}
            : { claude: agent.claude, mcpConfig: agent.mcpConfig }),
          ...(agent.codex === undefined ? {} : { codex: agent.codex, codexHome: agent.codexHome }),
          workdir: agent.workdir,
          model: null
        }) + "\n"
      );
    if (exists) {
      await rename(destination, backup);
      moved = true;
    }
    try {
      await rename(staging, destination);
      installed = true;
    } catch (error) {
      if (moved) {
        await rename(backup, destination);
        moved = false;
      }
      throw error;
    }
    if (moved) {
      await rm(backup, { recursive: true });
      moved = false;
    }
    return destination;
  } finally {
    await rm(staging, { recursive: true, force: true });
    // Preserve a backup if replacement/restore failed; never silently discard it.
    if (moved && !installed)
      process.stderr.write("Installation backup preserved at " + backup + "\n");
  }
}
// Removes only our own user-level extension folder: a real directory whose
// manifest carries our bundle ID. Returns null when nothing was installed.
export async function uninstallPanel({ userCepRoot }) {
  const destination = resolve(userCepRoot, BUNDLE_ID);
  let stat;
  try {
    stat = await lstat(destination);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new Error("Destination is not an owned extension directory; it was not changed.");
  let xml;
  try {
    xml = await readFile(join(destination, "CSXS/manifest.xml"), "utf8");
  } catch {
    throw new Error("Destination has no readable ownership manifest; it was not changed.");
  }
  if (bundleId(xml) !== BUNDLE_ID)
    throw new Error("Destination is not our extension; it was not changed.");
  await rm(destination, { recursive: true });
  return destination;
}
