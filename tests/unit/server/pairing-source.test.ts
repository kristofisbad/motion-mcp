import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readTokenFile } from "@motion-mcp/core";
import { pairingSource } from "../../../scripts/lib/pairing-source.mjs";

const DATA = "/roaming/ae-motion-agent";
const PANEL = "/roaming/Adobe/CEP/extensions/local.ae-motion-agent";
const pick = (...files: string[]) =>
  pairingSource("/repo/token", { userDataDir: DATA, exists: (path) => files.includes(path) });

test("developer clients pair with the panel that is installed", () => {
  const user = DATA + "/pairing.json";
  assert.equal(pick("/repo/token", PANEL + "/CSXS", user), user, "released panel");
  assert.equal(
    pick("/repo/token", PANEL + "/CSXS", PANEL + "/pairing.json", user),
    "/repo/token",
    "development install"
  );
  assert.equal(pick("/repo/token", user), "/repo/token", "no panel installed");
  assert.throws(() => pick(PANEL + "/CSXS"), /No paired panel found/);
});

test("a token file is a plain token or a pairing.json", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "token-file-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const token = "b".repeat(64);
  const file = join(dir, "file");
  writeFileSync(file, token + "\n");
  assert.equal(readTokenFile(file), token);
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, port: 38422, token }));
  assert.equal(readTokenFile(file), token);
  writeFileSync(file, "{}");
  assert.throws(() => readTokenFile(file), /Invalid pairing file/);
});
