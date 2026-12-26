import assert from "node:assert/strict";
import { test } from "node:test";
import { createBusyFlag } from "../../../apps/ae-panel/src/ui/host-busy";

// Field report 2: the busy flag's counter and file content. The panel keeps
// <tmpdir>/motion-mcp-busy.json while a host call runs so a one-off JSX
// runner can wait instead of timing out.
test("the busy flag writes pid, since and action, and removes the file at the last end", () => {
  const writes: string[] = [];
  let removed = 0;
  const flag = createBusyFlag(
    (text) => writes.push(text),
    () => {
      removed += 1;
    },
    () => 4242,
    () => 1700000000000
  );
  flag.begin("applyBatch");
  assert.equal(writes.length, 1);
  const raw = JSON.parse(writes[0]!);
  assert.deepEqual(Object.keys(raw).sort(), ["action", "pid", "since"]);
  assert.equal(raw.action, "applyBatch");
  assert.equal(raw.pid, 4242);
  assert.equal(raw.since, 1700000000000);
  assert.equal(removed, 0);
  flag.end();
  assert.equal(removed, 1);
});

test("overlapping calls keep the file until the last one settles", () => {
  const writes: string[] = [];
  let removed = 0;
  const flag = createBusyFlag(
    (text) => writes.push(text),
    () => {
      removed += 1;
    },
    () => 1
  );
  flag.begin("status");
  flag.begin("applyBatch");
  flag.end();
  assert.equal(removed, 0);
  // The latest action names the file while a call still runs.
  assert.equal(JSON.parse(writes[writes.length - 1]!).action, "applyBatch");
  flag.end();
  assert.equal(removed, 1);
  // An unbalanced end is harmless.
  flag.end();
  assert.equal(removed, 2);
});

test("writer failures never escape into the host call", () => {
  const flag = createBusyFlag(
    () => {
      throw new Error("disk full");
    },
    () => {
      throw new Error("disk full");
    },
    () => 1
  );
  assert.doesNotThrow(() => flag.begin("status"));
  assert.doesNotThrow(() => flag.end());
  assert.doesNotThrow(() => flag.end());
});
