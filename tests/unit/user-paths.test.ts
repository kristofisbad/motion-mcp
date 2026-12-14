import assert from "node:assert/strict";
import { test } from "node:test";
import { userDataDir, userPaths } from "../../packages/core/src/user-paths";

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

test("userPaths uses the folder's own separator", () => {
  assert.deepEqual(userPaths("C:\\d\\ae-motion-agent"), {
    dir: "C:\\d\\ae-motion-agent",
    keyFile: "C:\\d\\ae-motion-agent\\api-key.json",
    sessionsDir: "C:\\d\\ae-motion-agent\\api-sessions",
    auditDir: "C:\\d\\ae-motion-agent\\logs\\audit"
  });
  assert.equal(userPaths("/u/ae-motion-agent").auditDir, "/u/ae-motion-agent/logs/audit");
});
