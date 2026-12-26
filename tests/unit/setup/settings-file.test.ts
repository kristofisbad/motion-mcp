import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  askBeforeApplying,
  damagedSettingsMessage,
  expressionsEnabled,
  readClaudePathSetting,
  readSettingsFile,
  updateSettings,
  writeAskSetting,
  writeExpressionsSetting
} from "../../../packages/core/src/settings";
import { setSkillOn } from "../../../packages/core/src/skills";
import {
  expressionsOn,
  migrateSettingsFile,
  readSettingsFile as scriptReadSettingsFile,
  writeSettingsFile
} from "../../../scripts/lib/settings-path.mjs";

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

test("a BOM settings file reads as settings and a toggle keeps every key", () => {
  const dir = tempDir("settings-bom-");
  try {
    const file = join(dir, "settings.json");
    const stored = {
      expressions: true,
      claudePath: "C:\\tools\\claude.exe",
      askBeforeApplying: true,
      skillsOff: ["Example.md"]
    };
    writeFileSync(file, "\uFEFF" + JSON.stringify(stored));
    assert.deepEqual(readSettingsFile(file), { kind: "ok", settings: stored });
    assert.equal(askBeforeApplying(file), true);
    assert.equal(expressionsEnabled({}, file), true);
    assert.equal(readClaudePathSetting(file), "C:\\tools\\claude.exe");
    // A toggle rewrites the file without the BOM and keeps every other key.
    writeAskSetting(false, file);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
      ...stored,
      askBeforeApplying: false
    });
    // The skills switch reads the same file through the shared reader.
    setSkillOn("Other.md", false, { settings: file });
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
      ...stored,
      askBeforeApplying: false,
      skillsOff: ["Example.md", "Other.md"]
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a damaged file throws on every write, names the file and keeps its bytes", () => {
  const dir = tempDir("settings-damaged-");
  try {
    const file = join(dir, "settings.json");
    const damaged = ['{"expressions": true,}', "{not json", "[1, 2]", "42", '"text"'];
    for (const content of damaged) {
      writeFileSync(file, content);
      const before = readFileSync(file);
      assert.deepEqual(readSettingsFile(file), { kind: "damaged" }, content);
      assert.equal(askBeforeApplying(file), true, "damaged asks: " + content);
      assert.equal(expressionsEnabled({}, file), false, content);
      assert.equal(readClaudePathSetting(file), null, content);
      const writes = [
        () => updateSettings({ expressions: true }, file),
        () => writeAskSetting(true, file),
        () => writeExpressionsSetting(true, file),
        () => setSkillOn("Example.md", false, { settings: file })
      ];
      for (const write of writes) {
        assert.throws(write, (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message, damagedSettingsMessage(file));
          assert.ok(error.message.includes(file), "names the file");
          assert.match(error.message, /nothing was changed/);
          assert.match(error.message, /Fix or delete the file/);
          return true;
        });
      }
      assert.deepEqual(readFileSync(file), before, "bytes unchanged: " + content);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("missing and empty files mean no settings and write as today", () => {
  const dir = tempDir("settings-empty-");
  try {
    const file = join(dir, "settings.json");
    assert.deepEqual(readSettingsFile(file), { kind: "missing" });
    assert.equal(askBeforeApplying(file), false);
    assert.equal(expressionsEnabled({}, file), false);
    updateSettings({ expressions: true }, file);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { expressions: true });
    for (const empty of ["", "  \n \t"]) {
      writeFileSync(file, empty);
      assert.deepEqual(readSettingsFile(file), { kind: "missing" });
      assert.equal(askBeforeApplying(file), false);
      writeAskSetting(true, file);
      assert.equal(askBeforeApplying(file), true);
      assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { askBeforeApplying: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("settings-path.mjs mirrors the reader: BOM, damaged vs missing, atomic write", () => {
  const dir = tempDir("settings-script-");
  try {
    const file = join(dir, "settings.json");
    assert.deepEqual(scriptReadSettingsFile(file), { kind: "missing" });
    writeFileSync(file, "\uFEFF" + JSON.stringify({ expressions: true, extra: 1 }));
    assert.deepEqual(scriptReadSettingsFile(file), {
      kind: "ok",
      settings: { expressions: true, extra: 1 }
    });
    assert.equal(expressionsOn({}, file), true);
    writeFileSync(file, '{"expressions": true,}');
    assert.deepEqual(scriptReadSettingsFile(file), { kind: "damaged" });
    assert.equal(expressionsOn({}, file), false);
    assert.equal(expressionsOn({ AE_MOTION_EXPRESSIONS: "1" }, file), true);
    writeFileSync(file, "[1]");
    assert.deepEqual(scriptReadSettingsFile(file), { kind: "damaged" });
    writeFileSync(file, " ");
    assert.deepEqual(scriptReadSettingsFile(file), { kind: "missing" });
    // The write is atomic (tmp + rename) and reads back.
    writeSettingsFile({ a: 1 }, file);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { a: 1 });
    assert.equal(existsSync(file + ".tmp"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("migrateSettingsFile never migrates from a damaged or empty old file", () => {
  const dir = tempDir("settings-migrate-");
  try {
    const oldFile = join(dir, "old.json");
    const newFile = join(dir, "win", "settings.json");
    writeFileSync(oldFile, "{not json");
    assert.equal(migrateSettingsFile(newFile, oldFile), false);
    assert.equal(existsSync(newFile), false, "no target is created");
    assert.equal(readFileSync(oldFile, "utf8"), "{not json", "the old file is untouched");
    writeFileSync(oldFile, "");
    assert.equal(migrateSettingsFile(newFile, oldFile), false);
    assert.equal(existsSync(newFile), false);
    writeFileSync(oldFile, JSON.stringify({ expressions: true, extra: 1 }));
    assert.equal(migrateSettingsFile(newFile, oldFile), true);
    assert.deepEqual(JSON.parse(readFileSync(newFile, "utf8")), { expressions: true, extra: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Spawning the real script needs APPDATA to point at a temp folder; on macOS
// the script ignores APPDATA and would touch the real home folder, so it is
// skipped there.
test(
  "set-settings prints the damaged message, exits 1 and leaves the file alone",
  { skip: process.platform === "darwin" },
  () => {
    const dir = tempDir("settings-set-");
    try {
      const settingsDir = join(dir, "ae-motion-agent");
      mkdirSync(settingsDir, { recursive: true });
      const file = join(settingsDir, "settings.json");
      const run = (args: string[]) =>
        spawnSync(process.execPath, [resolve(process.cwd(), "scripts/set-settings.mjs"), ...args], {
          env: { ...process.env, APPDATA: dir },
          encoding: "utf8"
        });
      writeFileSync(file, '{"expressions": true,}\n');
      const before = readFileSync(file);
      const failed = run(["expressions", "on"]);
      assert.equal(failed.status, 1, failed.stderr);
      assert.match(failed.stderr, /is damaged \(not a JSON object\); nothing was changed/);
      assert.ok(failed.stderr.includes(file), "names the file");
      assert.match(failed.stderr, /Fix or delete the file/);
      assert.deepEqual(readFileSync(file), before, "bytes unchanged");
      const status = run([]);
      assert.equal(status.status, 1);
      assert.match(status.stderr, /nothing was changed/);
      assert.deepEqual(readFileSync(file), before);
      // A BOM file writes fine and keeps the other keys.
      writeFileSync(file, "\uFEFF" + JSON.stringify({ claudePath: "C:\\tools\\claude.exe" }));
      const ok = run(["expressions", "on"]);
      assert.equal(ok.status, 0, ok.stderr);
      assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
        claudePath: "C:\\tools\\claude.exe",
        expressions: true
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
