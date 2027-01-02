import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { powershellExe } from "../../../packages/core/src/ae-dialogs";
import {
  cmdPath,
  powershellPath,
  windowsToolPath
} from "../../../scripts/lib/windows-tool-path.mjs";

const RELATIVE = "System32\\WindowsPowerShell\\v1.0\\powershell.exe";

test("on Windows the tool path comes from SystemRoot, windir or the default", () => {
  assert.equal(
    windowsToolPath(RELATIVE, { env: { SystemRoot: "D:\\Win" } }),
    "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
  );
  assert.equal(
    windowsToolPath(RELATIVE, { env: { windir: "E:\\Windows" } }),
    "E:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
  );
  assert.equal(
    windowsToolPath(RELATIVE, { env: {} }),
    "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
  );
});

test("the PowerShell and cmd paths follow the same system folder", () => {
  const env = { SystemRoot: "D:\\Win" };
  assert.equal(
    powershellPath({ env }),
    "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
  );
  assert.equal(cmdPath({ env }), "D:\\Win\\System32\\cmd.exe");
});

test("no script spawns PowerShell or cmd by bare name any more", () => {
  const scripts = readdirSync("scripts", { recursive: true, encoding: "utf8" }).filter(
    (name) => name.endsWith(".mjs") && !name.endsWith("windows-tool-path.mjs")
  );
  assert.ok(scripts.some((name) => name.startsWith("ae")) && scripts.length > 25);
  for (const name of scripts) {
    const source = readFileSync("scripts/" + name, "utf8");
    assert.ok(
      !/["'](powershell|cmd)\.exe["']/.test(source),
      name + " still names a Windows tool by its bare name"
    );
  }
  const dialogs = readFileSync("packages/core/src/ae-dialogs.ts", "utf8");
  assert.ok(
    !/(execFile|execFileSync|spawnSync|spawn)\(\s*["']powershell\.exe["']/.test(dialogs),
    "ae-dialogs.ts still spawns PowerShell by bare name"
  );
});

test("ae-dialogs builds the PowerShell path from SystemRoot, windir or the default", () => {
  assert.equal(
    powershellExe({ SystemRoot: "D:\\Win" }),
    "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
  );
  assert.equal(
    powershellExe({ windir: "E:\\Windows" }),
    "E:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
  );
  assert.equal(powershellExe({}), "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
});
