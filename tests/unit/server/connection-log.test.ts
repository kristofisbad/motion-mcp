import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  CONNECTION_LOG_MAX_BYTES,
  createConnectionLog,
  sanitizeDetail
} from "../../../apps/ae-panel/src/ui/connection-log";

function tempFile(): { file: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "connection-log-"));
  return { file: join(dir, "connection.log"), cleanup: () => rmSync(dir, { recursive: true }) };
}

const realFs = {
  append: (file: string, text: string) => appendFileSync(file, text),
  read: (file: string) => readFileSync(file, "utf8"),
  write: (file: string, text: string) => writeFileSync(file, text),
  size: (file: string) => statSync(file).size
};

test("the connection log appends one timestamped line per event", () => {
  const { file, cleanup } = tempFile();
  try {
    const log = createConnectionLog({
      file,
      fs: realFs,
      now: () => Date.UTC(2026, 0, 2, 3, 4, 5)
    });
    log.log("panel started");
    log.log("connected");
    const lines = readFileSync(file, "utf8").split("\n");
    assert.equal(lines.length, 3);
    assert.equal(lines[0], "2026-01-02T03:04:05.000Z panel started");
    assert.equal(lines[1], "2026-01-02T03:04:05.000Z connected");
  } finally {
    cleanup();
  }
});

test("the log keeps the newest half once it grows past the cap", () => {
  const { file, cleanup } = tempFile();
  try {
    const old = Array.from(
      { length: 10_000 },
      (_, index) => "2026-01-01T00:00:00.000Z old event " + index + "\n"
    ).join("");
    writeFileSync(file, old);
    assert.ok(old.length > CONNECTION_LOG_MAX_BYTES);
    const log = createConnectionLog({ file, fs: realFs, now: () => Date.UTC(2026, 0, 2) });
    log.log("connected");
    const text = readFileSync(file, "utf8");
    assert.ok(text.length <= CONNECTION_LOG_MAX_BYTES, "capped at " + text.length);
    assert.ok(text.endsWith("2026-01-02T00:00:00.000Z connected\n"));
    const firstKept = /old event (\d+)/.exec(text);
    assert.ok(firstKept !== null && Number(firstKept[1]) > 0, "the oldest lines are gone");
    assert.ok(text.includes("old event 9999"), "the newest half is kept");
    // Every kept line starts on a line boundary.
    assert.equal(
      text.split("\n").every((line) => line === "" || line.includes(" ")),
      true
    );
  } finally {
    cleanup();
  }
});

test("a write failure never escapes the log", () => {
  const log = createConnectionLog({
    file: "/nonexistent/connection.log",
    fs: {
      append: () => {
        throw new Error("read-only");
      },
      read: () => {
        throw new Error("missing");
      },
      write: () => {
        throw new Error("read-only");
      },
      size: () => {
        throw new Error("missing");
      }
    }
  });
  log.log("panel started");
});

test("event detail is one line, without control characters, and capped", () => {
  assert.equal(
    sanitizeDetail("disconnected code=1006 reason=Pairing failed"),
    "disconnected code=1006 reason=Pairing failed"
  );
  assert.equal(sanitizeDetail("a\nb\tc\u0000d"), "a b c d");
  assert.equal(sanitizeDetail("x".repeat(500)).length, 120);
});
