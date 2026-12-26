import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { BRIDGE_PORT } from "@motion-mcp/contracts";
import { readPairing } from "../../../apps/ae-panel/src/bridge/embedded";

async function dirs(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "motion-pairing-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const extension = join(root, "extension");
  await mkdir(extension);
  return { extension, userFile: join(root, "user", "data", "pairing.json") };
}
const valid = (token: string) => JSON.stringify({ schemaVersion: 1, port: BRIDGE_PORT, token });

test("a development install's pairing.json in the extension wins", async (t) => {
  const { extension, userFile } = await dirs(t);
  await writeFile(join(extension, "pairing.json"), valid("a".repeat(64)));
  assert.equal(readPairing(extension, userFile).token, "a".repeat(64));
  await assert.rejects(stat(userFile), { code: "ENOENT" });
});

test("a released panel creates one private per-user token and keeps it", async (t) => {
  const { extension, userFile } = await dirs(t);
  const first = readPairing(extension, userFile);
  assert.equal(first.port, BRIDGE_PORT);
  assert.match(first.token, /^[a-f0-9]{64}$/);
  assert.deepEqual(JSON.parse(await readFile(userFile, "utf8")), first);
  if (process.platform !== "win32") assert.equal((await stat(userFile)).mode & 0o777, 0o600);
  assert.deepEqual(readPairing(extension, userFile), first);
});

test("a damaged per-user pairing file is reported, never silently rotated", async (t) => {
  const { extension, userFile } = await dirs(t);
  readPairing(extension, userFile);
  await writeFile(userFile, "{broken");
  assert.throws(() => readPairing(extension, userFile), /pairing file .* is damaged/);
  assert.equal(await readFile(userFile, "utf8"), "{broken");
});

test("an invalid extension pairing.json still fails without falling back", async (t) => {
  const { extension, userFile } = await dirs(t);
  await writeFile(join(extension, "pairing.json"), valid("short"));
  assert.throws(() => readPairing(extension, userFile), /not paired/);
  await assert.rejects(stat(userFile), { code: "ENOENT" });
});
