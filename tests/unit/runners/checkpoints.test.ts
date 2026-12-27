import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  CHECKPOINTS_KEPT,
  MotionAgentError,
  checkpointLabel,
  listCheckpoints,
  parseCheckpointName,
  saveCheckpoint,
  setExpressionsOverride
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);

// Real files in a temporary folder: a fake file system would hide what a
// missing folder or a taken name really does.
async function project(t: TestContext, name = "My film v1.2.aep") {
  const folder = await mkdtemp(join(tmpdir(), "motion-mcp-checkpoints-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, name);
  await writeFile(file, "one");
  return { folder, file, copies: join(folder, "Checkpoints") };
}
const at = (second: number): Date => new Date(2026, 11, 26, 15, 40, second);
const refusal = (pattern: RegExp) => (error: unknown) =>
  error instanceof MotionAgentError && pattern.test(error.detail.message);

test("a checkpoint is a dated copy beside the project; the original is untouched", async (t) => {
  const { file, copies } = await project(t);
  const saved = await saveCheckpoint(file, "before: re/timing", at(12));
  assert.equal(saved.created, true);
  assert.equal(saved.takenAt, "2026-12-26 15:40:12");
  assert.equal(saved.label, "before re timing");
  assert.equal(saved.sizeBytes, 3);
  assert.equal(dirname(saved.path), copies);
  assert.match(
    basename(saved.path),
    /^My film v1\.2 2026-12-26 15-40-12 before re timing \[[0-9a-f]{8}\]\.aep$/
  );
  assert.equal(await readFile(saved.path, "utf8"), "one");
  assert.equal(await readFile(file, "utf8"), "one");
  assert.deepEqual(await readdir(copies), [basename(saved.path)], "no temporary file stays");
});

test("an unchanged project is not copied twice; a changed one is", async (t) => {
  const { file } = await project(t);
  const first = await saveCheckpoint(file, "", at(1));
  const again = await saveCheckpoint(file, "other label", at(2));
  assert.equal(again.created, false);
  assert.equal(again.path, first.path);
  await writeFile(file, "two");
  const third = await saveCheckpoint(file, "", at(3));
  assert.equal(third.created, true);
  // Back to older content: only the newest copy counts, so this is a new one.
  await writeFile(file, "one");
  assert.equal((await saveCheckpoint(file, "", at(4))).created, true);
  const list = await listCheckpoints(file);
  assert.deepEqual(
    list.checkpoints.map((item) => item.takenAt.slice(-2)),
    ["04", "03", "01"]
  );
});

test("a newest copy the user changed never counts as covering the project", async (t) => {
  const { file } = await project(t);
  const first = await saveCheckpoint(file, "", at(1));
  await writeFile(first.path, "edited");
  assert.equal((await saveCheckpoint(file, "", at(2))).created, true);
  assert.equal(await readFile(first.path, "utf8"), "edited");
});

test("clean-up removes only the oldest untouched copies of this project", async (t) => {
  const { folder, file, copies } = await project(t);
  await mkdir(copies);
  const foreign = [
    "My film v1.2 notes.aep",
    "Other 2020-01-01 10-00-00 [00000000].aep",
    "My film v1.2 2020-01-01 10-00-00 [00000000].txt"
  ];
  for (const name of foreign) await writeFile(join(copies, name), "x");
  const made: string[] = [];
  for (let i = 0; i < CHECKPOINTS_KEPT; i += 1) {
    await writeFile(file, "version " + i);
    made.push((await saveCheckpoint(file, "", at(i))).path);
  }
  await writeFile(made[0]!, "the user worked in this copy");
  await writeFile(file, "version 10");
  let saved = await saveCheckpoint(file, "", at(20));
  assert.deepEqual(saved.removed, [], "the changed copy is the oldest and stays");
  await writeFile(file, "version 11");
  saved = await saveCheckpoint(file, "", at(21));
  assert.deepEqual(saved.removed, [made[1]]);
  const left = await readdir(copies);
  for (const name of [...foreign, basename(made[0]!)]) assert.ok(left.includes(name), name);
  assert.deepEqual((await readdir(folder)).sort(), ["Checkpoints", basename(file)]);
});

test("an open checkpoint lists its siblings and refuses to be checkpointed", async (t) => {
  const { file, copies } = await project(t);
  const first = await saveCheckpoint(file, "a", at(1));
  const list = await listCheckpoints(first.path);
  assert.equal(list.openIsCheckpoint, true);
  assert.equal(list.project, "My film v1.2.aep");
  assert.equal(list.folder, copies);
  assert.equal(list.checkpoints.length, 1);
  await assert.rejects(saveCheckpoint(first.path), refusal(/itself a checkpoint/));
});

test("a project whose own name carries a date-time keeps its checkpoints", async (t) => {
  // A Save-As copy that kept the offered checkpoint name carries a date-time
  // in its own name; the stamp is the last date-time before the hash, not the
  // first date in the name.
  const { file } = await project(t, "Promo 2026-12-26 15-40-12 before x [abcd1234].aep");
  const saved = await saveCheckpoint(file, "", at(1));
  assert.equal(saved.created, true);
  assert.equal(saved.takenAt, "2026-12-26 15:40:01");
  assert.equal(saved.sizeBytes, 3);
  assert.equal((await saveCheckpoint(file, "", at(2))).created, false);
  const list = await listCheckpoints(file);
  assert.equal(list.checkpoints.length, 1);
  assert.equal(list.checkpoints[0]!.takenAt, "2026-12-26 15:40:01");
});

test("a missing project file is refused and leaves nothing behind", async (t) => {
  const { folder, file } = await project(t);
  await rm(file);
  await assert.rejects(saveCheckpoint(file), refusal(/no longer at/));
  assert.deepEqual(await readdir(folder), []);
  assert.deepEqual((await listCheckpoints(file)).checkpoints, []);
});

test("names and labels", () => {
  assert.equal(checkpointLabel(' a\n<b>: "c" [d] '), "a b c d");
  assert.equal(checkpointLabel("???"), "");
  assert.equal(checkpointLabel("x".repeat(60)).length, 40);
  assert.equal(parseCheckpointName("Film 2026-12-26 15-40-12"), null);
  assert.deepEqual(parseCheckpointName("Film 2 2026-12-26 15-40-12 x [0a1b2c3d]"), {
    project: "Film 2",
    takenAt: "2026-12-26 15:40:12",
    label: "x",
    hash: "0a1b2c3d"
  });
  // A project name with its own date-time: the stamp is the last one.
  assert.deepEqual(
    parseCheckpointName("shoot 2026-01-01 10-00-00 2026-12-27 11-00-00 [0a1b2c3d]"),
    {
      project: "shoot 2026-01-01 10-00-00",
      takenAt: "2026-12-27 11:00:00",
      hash: "0a1b2c3d"
    }
  );
});

async function connect(ae: FakeAe) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, {
    skills: { dir: "/nonexistent/skills" },
    templatePaths: { dir: "/nonexistent/templates" }
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return async (args: Record<string, unknown>) => {
    const result = (await client.callTool({ name: "ae_checkpoint", arguments: args })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
  };
}

test("ae_checkpoint saves and lists, and says what a copy would miss", async (t) => {
  const { file, copies } = await project(t);
  const ae = new FakeAe();
  const call = await connect(ae);

  ae.projectFilePath = null;
  for (const action of ["save", "list"]) {
    const never = await call({ action });
    assert.equal(never.isError, true);
    assert.match(JSON.stringify(never.data), /never saved/);
  }

  ae.projectFilePath = file;
  ae.projectDirty = true;
  const dirty = await call({});
  assert.equal(dirty.isError, true);
  assert.match(JSON.stringify(dirty.data), /unsaved changes.*Ctrl\+S/);
  await assert.rejects(readdir(copies), "a refusal makes no folder");

  const older = await call({ lastSaved: true });
  assert.equal(older.isError, false);
  assert.match(older.data.missing, /not in this copy/);

  ae.projectDirty = false;
  await writeFile(file, "two");
  const saved = await call({ label: "before cleanup" });
  assert.equal(saved.data.created, true);
  assert.equal(saved.data.missing, undefined);
  assert.match(saved.data.goBack, /Open Project/);

  const list = await call({ action: "list" });
  assert.equal(list.data.checkpoints.length, 2);
  assert.equal(list.data.unsavedChanges, false);
  // AE calls a just-opened copy changed; Ctrl+S there would overwrite it.
  ae.projectFilePath = saved.data.path;
  ae.projectDirty = true;
  const copy = await call({});
  assert.equal(copy.isError, true);
  assert.match(JSON.stringify(copy.data), /itself a checkpoint.*Save As/);
  assert.doesNotMatch(JSON.stringify(copy.data), /Ctrl\+S/);

  await assert.rejects(call({ action: "list", label: "x" }), /list takes nothing/);
  await assert.rejects(call({ action: "restore" }), /save or list/);
});
