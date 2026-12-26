import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAuditLog, pruneAuditLogs } from "@motion-mcp/core";

function folder(t: { after(run: () => void): void }): string {
  const path = mkdtempSync(join(tmpdir(), "audit-test-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
const entry = { tool: "ae_status", arguments: {}, status: "ok" as const, durationMs: 1 };

test("a session rolls to a new part file at the size limit", (t) => {
  const directory = folder(t);
  const log = createAuditLog(directory, "abcdef12-0000", { maxBytes: 300 });
  const first = log.path;
  for (let i = 0; i < 6; i++) log.write(entry);
  const files = readdirSync(directory).sort();
  assert.ok(files.length > 1, files.join());
  assert.ok(first.endsWith("-abcdef12.jsonl"));
  assert.match(log.path, /-abcdef12-\d+\.jsonl$/);
  const lines = files.flatMap((name) =>
    readFileSync(join(directory, name), "utf8").trim().split("\n")
  );
  assert.deepEqual(
    lines.map((line) => (JSON.parse(line) as { sequence: number }).sequence).sort(),
    [1, 2, 3, 4, 5, 6]
  );
});
test("startup keeps the newest files, drops old ones and ignores foreign files", (t) => {
  const directory = folder(t);
  const now = Date.parse("2026-10-26T12:00:00Z");
  const names: string[] = [];
  for (let i = 0; i < 5; i++) {
    const name = "2026-10-2" + i + "T10-00-00-000Z-0000000" + i + ".jsonl";
    writeFileSync(join(directory, name), "{}\n");
    const time = (now - (5 - i) * 24 * 60 * 60 * 1000) / 1000;
    utimesSync(join(directory, name), time, time);
    names.push(name);
  }
  writeFileSync(join(directory, "notes.txt"), "owner file");
  const removed = pruneAuditLogs(directory, { keepFiles: 3, maxAgeDays: 4.5, now });
  assert.deepEqual(removed.sort(), [names[0], names[1]]);
  assert.deepEqual(readdirSync(directory).sort(), [...names.slice(2), "notes.txt"].sort());
  pruneAuditLogs(directory, { keepFiles: 1, now });
  assert.deepEqual(readdirSync(directory).sort(), [names[4], "notes.txt"].sort());
});
