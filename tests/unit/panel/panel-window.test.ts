import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";

const windowsOnly = { skip: process.platform !== "win32" };
const helper = resolve("scripts/ae/panel-window.ps1");
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "motion-mcp-window-guard-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const owner = {
    requestId: "window-guard-fixture",
    workspace: root,
    label: "motion-mcp-test"
  };
  const file = join(root, "figma-to-ae-auto-session.lock", "owner.json");
  await mkdir(join(root, "figma-to-ae-auto-session.lock"));
  await writeFile(file, JSON.stringify(owner));
  const run = (args: string[]) =>
    spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", helper, ...args],
      {
        encoding: "utf8",
        timeout: 15_000,
        env: { ...process.env, TEMP: root, TMP: root }
      }
    );
  return { root, owner, file, run };
}

test(
  "native panel helper refuses every mismatched lease field without touching it",
  windowsOnly,
  async (t) => {
    const f = await fixture(t);
    const before = await readFile(f.file, "utf8");
    for (const field of ["requestId", "workspace", "label"] as const) {
      const owner = { ...f.owner, [field]: "foreign-owner" };
      const result = f.run([
        "-RequestId",
        owner.requestId,
        "-Workspace",
        owner.workspace,
        "-Label",
        owner.label,
        "-Action",
        "Close"
      ]);
      assert.equal(result.error, undefined);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Exact active Motion MCP lease owner required/);
      assert.equal(await readFile(f.file, "utf8"), before);
    }
  }
);

test(
  "native capture refuses output escaping ignored evidence before any desktop access",
  windowsOnly,
  async (t) => {
    const f = await fixture(t);
    for (const path of [f.root, resolve(".local", "..", "foreign-capture-output")]) {
      const result = f.run([
        "-RequestId",
        f.owner.requestId,
        "-Workspace",
        f.owner.workspace,
        "-Label",
        f.owner.label,
        "-Action",
        "Capture",
        "-OutDir",
        path
      ]);
      assert.equal(result.error, undefined);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Capture output must be inside this repository/);
      assert.deepEqual(JSON.parse(await readFile(f.file, "utf8")), f.owner);
    }
  }
);

test(
  "native capture accepts a path inside this repository .local directory",
  windowsOnly,
  async (t) => {
    const f = await fixture(t);
    const result = f.run([
      "-RequestId",
      f.owner.requestId,
      "-Workspace",
      f.owner.workspace,
      "-Label",
      f.owner.label,
      "-Action",
      "Capture",
      "-OutDir",
      resolve(".local", "panel-window-test")
    ]);
    assert.equal(result.error, undefined);
    assert.doesNotMatch(result.stderr, /Capture output must be inside this repository/);
  }
);

test("panel-window.ps1 resolves repo .local from scripts/ae/ and accepts AE 26 and 27 main window classes", async () => {
  const script = await readFile(helper, "utf8");
  const localMatch = script.match(/Join-Path \$PSScriptRoot '([^']+)'/);
  assert.ok(localMatch, "expected Join-Path $PSScriptRoot for .local");
  const resolved = resolve("scripts/ae", localMatch[1]!.replace(/\\/g, "/"));
  assert.equal(resolved, resolve(".local"));

  const classMatch = script.match(/\(WindowClass \$main\) -notmatch '([^']+)'/);
  assert.ok(classMatch, "expected AE 26/27 main window class regex");
  const pattern = new RegExp(classMatch[1]!);
  assert.ok(pattern.test("AE_CApplication_26.5"));
  assert.ok(pattern.test("AE_CApplication_27.0"));
  assert.ok(!pattern.test("AE_CApplication_25.0"));
  assert.ok(!pattern.test("DroverLord - Window Class"));
});
