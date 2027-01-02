import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { acquireAeLease, withAeSession } from "../../../scripts/ae/ae-session.mjs";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "motion-mcp-lease-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const owner = { requestId: "test-id", workspace: root, label: "test-only" };
  return { root, owner, file: join(root, "figma-to-ae-auto-session.lock/owner.json") };
}
test("shared legacy lease refuses overlap and releases only its owner", async (t) => {
  const f = await fixture(t);
  const release = await acquireAeLease(f.root, f.owner);
  assert.ok(release);
  assert.equal(await acquireAeLease(f.root, { ...f.owner, requestId: "other" }), undefined);
  assert.deepEqual(JSON.parse(await readFile(f.file, "utf8")), f.owner);
  await release();
  await assert.rejects(readFile(f.file), { code: "ENOENT" });
});
test("session exposes its exact immutable owner for guarded native helpers", async (t) => {
  const f = await fixture(t);
  await withAeSession(
    "test-only",
    async (session) => {
      assert.deepEqual(session.owner, JSON.parse(await readFile(f.file, "utf8")));
      assert.match(session.owner.requestId, /^[0-9a-f-]{36}$/);
      assert.equal(Reflect.set(session.owner, "requestId", "foreign"), false);
      assert.equal(Reflect.set(session, "owner", { requestId: "foreign" }), false);
      assert.deepEqual(session.owner, JSON.parse(await readFile(f.file, "utf8")));
    },
    { folder: f.root, windows: "test-only", leaseRoot: f.root }
  );
  await assert.rejects(readFile(f.file), { code: "ENOENT" });
});
for (const field of ["requestId", "workspace", "label"])
  test("changed lease " + field + " is preserved, never reclaimed", async (t) => {
    const f = await fixture(t);
    const release = await acquireAeLease(f.root, f.owner);
    assert.ok(release);
    const other = { ...f.owner, [field]: "foreign" };
    await writeFile(f.file, JSON.stringify(other));
    await assert.rejects(release(), /preserved/);
    assert.deepEqual(JSON.parse(await readFile(f.file, "utf8")), other);
  });
test("known completion releases lease even if checks reported failure", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    withAeSession(
      "test-only",
      async (session) => {
        session.markLaunched();
        session.confirmComplete();
        throw new Error("completed assertion failure");
      },
      { folder: f.root, windows: "test-only", leaseRoot: f.root }
    ),
    /completed assertion failure/
  );
  await assert.rejects(readFile(f.file), { code: "ENOENT" });
});
test("uncertain in-flight failure retains lease", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    withAeSession(
      "test-only",
      async (session) => {
        session.markLaunched();
        throw new Error("simulated no report; no actual AE");
      },
      { folder: f.root, windows: "test-only", leaseRoot: f.root }
    ),
    /simulated no report/
  );
  assert.equal(JSON.parse(await readFile(f.file, "utf8")).label, "test-only");
});
test("a failing release never replaces the run's own error, but fails a successful run", async (t) => {
  const f = await fixture(t);
  const options = { folder: f.root, windows: "test-only", leaseRoot: f.root };
  const corrupt = () => writeFile(f.file, JSON.stringify({ ...f.owner, label: "foreign" }));
  await assert.rejects(
    withAeSession(
      "test-only",
      async () => {
        await corrupt();
        throw new Error("original run failure");
      },
      options
    ),
    /original run failure/
  );
  await writeFile(f.file, JSON.stringify({ ...f.owner, label: "foreign" }));
  await rm(join(f.root, "figma-to-ae-auto-session.lock"), { recursive: true, force: true });
  await assert.rejects(
    withAeSession("test-only", async () => corrupt(), options),
    /preserved/
  );
});
