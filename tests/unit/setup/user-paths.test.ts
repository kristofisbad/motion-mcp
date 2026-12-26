import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { settingsFile } from "../../../packages/core/src/settings";
import { userDataDir, userPaths } from "../../../packages/core/src/user-paths";
import {
  expressionsOn,
  migrateSettingsFile,
  resolveSettingsFile
} from "../../../scripts/lib/settings-path.mjs";

test("userDataDir picks the per-user folder of each platform", () => {
  assert.equal(
    userDataDir("win32", { APPDATA: "C:\\Users\\you\\AppData\\Roaming" }, "C:\\Users\\you"),
    "C:\\Users\\you\\AppData\\Roaming\\ae-motion-agent"
  );
  assert.equal(
    userDataDir("win32", {}, "C:\\Users\\you"),
    "C:\\Users\\you\\AppData\\Roaming\\ae-motion-agent"
  );
  assert.equal(
    userDataDir("darwin", {}, "/Users/you"),
    "/Users/you/Library/Application Support/ae-motion-agent"
  );
  assert.equal(userDataDir("linux", {}, "/home/you"), "/home/you/.config/ae-motion-agent");
  assert.equal(userDataDir("linux", { XDG_CONFIG_HOME: "/x" }, "/home/you"), "/x/ae-motion-agent");
});

test("userPaths uses the folder's own separator and includes settingsFile and instructionsFile", () => {
  assert.deepEqual(userPaths("C:\\d\\ae-motion-agent"), {
    dir: "C:\\d\\ae-motion-agent",
    keyFile: "C:\\d\\ae-motion-agent\\api-key.json",
    settingsFile: "C:\\d\\ae-motion-agent\\settings.json",
    pairingFile: "C:\\d\\ae-motion-agent\\pairing.json",
    instructionsFile: "C:\\d\\ae-motion-agent\\instructions.txt",
    modelCapsFile: "C:\\d\\ae-motion-agent\\model-caps.json",
    skillsDir: "C:\\d\\ae-motion-agent\\skills",
    templatesDir: "C:\\d\\ae-motion-agent\\templates",
    claudeWorkdir: "C:\\d\\ae-motion-agent\\claude-workdir",
    codexHome: "C:\\d\\ae-motion-agent\\codex",
    codexWorkdir: "C:\\d\\ae-motion-agent\\codex-workdir",
    sessionsDir: "C:\\d\\ae-motion-agent\\api-sessions",
    auditDir: "C:\\d\\ae-motion-agent\\logs\\audit",
    exportsDir: "C:\\d\\ae-motion-agent\\exports"
  });
  assert.equal(userPaths("/u/ae-motion-agent").settingsFile, "/u/ae-motion-agent/settings.json");
  assert.equal(
    userPaths("/u/ae-motion-agent").instructionsFile,
    "/u/ae-motion-agent/instructions.txt"
  );
  assert.equal(userPaths("/u/ae-motion-agent").modelCapsFile, "/u/ae-motion-agent/model-caps.json");
  assert.equal(userPaths("/u/ae-motion-agent").claudeWorkdir, "/u/ae-motion-agent/claude-workdir");
  assert.equal(userPaths("/u/ae-motion-agent").codexHome, "/u/ae-motion-agent/codex");
  assert.equal(userPaths("/u/ae-motion-agent").codexWorkdir, "/u/ae-motion-agent/codex-workdir");
  assert.equal(userPaths("/u/ae-motion-agent").auditDir, "/u/ae-motion-agent/logs/audit");
  assert.equal(settingsFile(), userPaths().settingsFile);
  assert.equal(settingsFile("C:\\d\\ae-motion-agent"), "C:\\d\\ae-motion-agent\\settings.json");
});

test("resolveSettingsFile, migrateSettingsFile and expressionsOn share the per-user folder", () => {
  assert.equal(
    resolveSettingsFile({
      platform: "win32",
      env: { APPDATA: "C:\\Users\\alice\\AppData\\Roaming" }
    }),
    "C:\\Users\\alice\\AppData\\Roaming\\ae-motion-agent\\settings.json"
  );
  assert.equal(
    resolveSettingsFile({
      platform: "linux",
      env: {},
      appData: "C:\\Users\\alice\\AppData\\Roaming",
      toLocalPath: (p) => "/mnt/c" + p.slice(2).replace(/\\/g, "/")
    }),
    "/mnt/c/Users/alice/AppData/Roaming/ae-motion-agent/settings.json"
  );
  assert.equal(
    resolveSettingsFile({ platform: "darwin", home: "/Users/alice" }),
    "/Users/alice/Library/Application Support/ae-motion-agent/settings.json"
  );

  const dir = mkdtempSync(join(tmpdir(), "ae-settings-mig-"));
  try {
    const oldFile = join(dir, "old-settings.json");
    const newFile = join(dir, "win", "settings.json");
    writeFileSync(oldFile, JSON.stringify({ expressions: true, extra: 1 }) + "\n");

    assert.equal(migrateSettingsFile(newFile, oldFile), true);
    assert.equal(existsSync(newFile), true);
    assert.deepEqual(JSON.parse(readFileSync(newFile, "utf8")), { expressions: true, extra: 1 });
    assert.equal(expressionsOn({}, newFile), true);
    assert.equal(expressionsOn({ AE_MOTION_EXPRESSIONS: "0" }, newFile), false);
    assert.equal(expressionsOn({ AE_MOTION_EXPRESSIONS: "1" }, join(dir, "missing.json")), true);

    // Second call is a no-op once the target file exists.
    writeFileSync(oldFile, JSON.stringify({ expressions: false }) + "\n");
    assert.equal(migrateSettingsFile(newFile, oldFile), false);
    assert.equal(expressionsOn({}, newFile), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
