import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { BRIDGE_PORT } from "@motion-mcp/contracts";
import { installPanel, uninstallPanel } from "../../../scripts/lib/install-artifacts.mjs";
import { localToken } from "../../../scripts/lib/pairing.mjs";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "motion-mcp-install-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source"),
    user = join(root, "user"),
    common = join(root, "common");
  for (const file of [
    "index.html",
    "panel.css",
    "ui.js",
    "bridge/embedded.cjs",
    "agent/runner.cjs",
    "jsx/host.jsx",
    "CSXS/manifest.xml"
  ]) {
    await mkdir(join(source, file, ".."), { recursive: true });
    await writeFile(
      join(source, file),
      file === "CSXS/manifest.xml"
        ? '<ExtensionManifest ExtensionBundleId="local.ae-motion-agent" />'
        : "test build"
    );
  }
  return { root, source, user, common, token: "d".repeat(64) };
}
test("installer adds only our paired user-level extension and updates it", async (t) => {
  const f = await fixture(t);
  const foreign = join(f.user, "figma-to-ae");
  await mkdir(foreign, { recursive: true });
  await writeFile(join(foreign, "keep"), "untouched");
  const path = await installPanel({
    source: f.source,
    userCepRoot: f.user,
    otherCepRoots: [f.common],
    token: f.token
  });
  assert.equal(path, join(f.user, "local.ae-motion-agent"));
  assert.deepEqual(JSON.parse(await readFile(join(path, "pairing.json"), "utf8")), {
    schemaVersion: 1,
    port: BRIDGE_PORT,
    token: f.token
  });
  await writeFile(join(f.source, "ui.js"), "new build");
  await installPanel({ source: f.source, userCepRoot: f.user, token: f.token });
  assert.equal(await readFile(join(path, "ui.js"), "utf8"), "new build");
  assert.equal(await readFile(join(foreign, "keep"), "utf8"), "untouched");
});
test("installer refuses same-named foreign directory without altering it", async (t) => {
  const f = await fixture(t);
  const path = join(f.user, "local.ae-motion-agent", "CSXS");
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "manifest.xml"), '<ExtensionManifest ExtensionBundleId="foreign" />');
  await assert.rejects(
    installPanel({ source: f.source, userCepRoot: f.user, token: f.token }),
    /not our extension/
  );
  assert.match(await readFile(join(path, "manifest.xml"), "utf8"), /foreign/);
});
test("installer refuses duplicate bundle in common CEP root", async (t) => {
  const f = await fixture(t);
  const path = join(f.common, "other-folder", "CSXS");
  await mkdir(path, { recursive: true });
  await writeFile(
    join(path, "manifest.xml"),
    "<ExtensionManifest ExtensionBundleId = 'local.ae-motion-agent' />"
  );
  await assert.rejects(
    installPanel({
      source: f.source,
      userCepRoot: f.user,
      otherCepRoots: [f.common],
      token: f.token
    }),
    /Duplicate bundle/
  );
});
test("installer preserves an opaque destination with no ownership manifest", async (t) => {
  const f = await fixture(t);
  const path = join(f.user, "local.ae-motion-agent");
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "keep"), "user data");
  await assert.rejects(
    installPanel({ source: f.source, userCepRoot: f.user, token: f.token }),
    /ownership manifest/
  );
  assert.equal(await readFile(join(path, "keep"), "utf8"), "user data");
});
test("pairing is private, stable, and never silently rotated on corruption", async (t) => {
  const f = await fixture(t);
  const path = join(f.root, "token");
  const token = await localToken(path);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(await localToken(path), token);
  await writeFile(path, "broken");
  await assert.rejects(localToken(path), /not changed/);
  assert.equal(await readFile(path, "utf8"), "broken");
});

test("installer writes the panel agent configuration atomically and validates it", async (t) => {
  const f = await fixture(t);
  const agent = {
    claude: "/home/u/.local/bin/claude",
    mcpConfig: "/home/u/.cache/ae-motion-agent/agent/mcp.json",
    workdir: "/home/u/.cache/ae-motion-agent/agent"
  };
  const path = await installPanel({ source: f.source, userCepRoot: f.user, token: f.token, agent });
  assert.deepEqual(JSON.parse(await readFile(join(path, "agent.json"), "utf8")), {
    schemaVersion: 1,
    ...agent,
    model: null
  });
  await assert.rejects(
    installPanel({
      source: f.source,
      userCepRoot: f.user,
      token: f.token,
      agent: { ...agent, claude: "claude; rm -rf /" }
    }),
    /Invalid panel agent configuration/
  );
  // Without Claude Code no agent.json is written (panel uses the API-key backend).
  const plain = await installPanel({ source: f.source, userCepRoot: f.user, token: f.token });
  await assert.rejects(readFile(join(plain, "agent.json"), "utf8"));
});
test("uninstaller removes only our installed extension", async (t) => {
  const f = await fixture(t);
  assert.equal(await uninstallPanel({ userCepRoot: f.user }), null);
  const foreign = join(f.user, "figma-to-ae");
  await mkdir(foreign, { recursive: true });
  await writeFile(join(foreign, "keep"), "untouched");
  const path = await installPanel({ source: f.source, userCepRoot: f.user, token: f.token });
  assert.equal(await uninstallPanel({ userCepRoot: f.user }), path);
  await assert.rejects(readFile(join(path, "pairing.json")));
  assert.equal(await readFile(join(foreign, "keep"), "utf8"), "untouched");
  const impostor = join(f.user, "local.ae-motion-agent", "CSXS");
  await mkdir(impostor, { recursive: true });
  await writeFile(
    join(impostor, "manifest.xml"),
    '<ExtensionManifest ExtensionBundleId="foreign" />'
  );
  await assert.rejects(uninstallPanel({ userCepRoot: f.user }), /not our extension/);
  assert.match(await readFile(join(impostor, "manifest.xml"), "utf8"), /foreign/);
});
