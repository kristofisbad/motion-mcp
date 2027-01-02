import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { codexServer } from "../../../apps/ae-panel/src/agent/codex-backend";
import {
  codexAccount,
  codexModels,
  createAgent,
  type AgentConfig,
  type Spawn
} from "../../../apps/ae-panel/src/agent/runner";

const codex: AgentConfig = {
  schemaVersion: 1,
  model: null,
  nativeCodex: "C:\\Users\\me\\codex.exe"
};
const TOKEN = "a".repeat(64);

interface Call {
  command: string;
  args: string[];
  env: Record<string, string | undefined>;
}
/** Records what is spawned; the processes answer nothing. */
function recorder() {
  const calls: Call[] = [];
  const children: ChildProcessWithoutNullStreams[] = [];
  const spawn: Spawn = (command, args, options) => {
    calls.push({ command, args, env: options.env ?? {} });
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => child.emit("close", 0)
    }) as unknown as ChildProcessWithoutNullStreams;
    children.push(child);
    return child;
  };
  return { calls, children, spawn };
}

test("the Account page runs Codex with the panel's own CODEX_HOME and no token", () => {
  const { calls, spawn } = recorder();
  const userDataDir = mkdtempSync(join(tmpdir(), "codex-backend-"));
  try {
    const server = codexServer(codex, spawn, { userDataDir });
    server.spawnServer();
    assert.equal(server.workdir, join(userDataDir, "codex-workdir"));
    assert.equal(calls[0]!.command, codex.nativeCodex);
    assert.deepEqual(calls[0]!.args, ["app-server"]);
    assert.equal(calls[0]!.env.CODEX_HOME, join(userDataDir, "codex"));
    assert.equal("MOTION_MCP_TOKEN" in calls[0]!.env, false);
    assert.throws(
      () => codexServer({ schemaVersion: 1, model: null }, spawn, { userDataDir }),
      /Codex was not found/
    );
  } finally {
    rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("a native ChatGPT chat gets the token by environment only, and no API key", () => {
  const { calls, spawn } = recorder();
  const userDataDir = mkdtempSync(join(tmpdir(), "codex-backend-"));
  const before = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-test";
  try {
    const config: AgentConfig = {
      schemaVersion: 1,
      model: null,
      nativeCodex: "C:\\Users\\me\\codex.exe",
      backend: "chatgpt"
    };
    const agent = createAgent(config, () => undefined, spawn, undefined, {
      isMcpHttpReady: () => true,
      readToken: () => TOKEN,
      userDataDir
    });
    agent.send("hi");
    assert.deepEqual(calls[0]!.args, ["app-server"]);
    assert.equal(calls[0]!.env.MOTION_MCP_TOKEN, TOKEN);
    assert.equal(calls[0]!.env.CODEX_HOME, join(userDataDir, "codex"));
    assert.equal("OPENAI_API_KEY" in calls[0]!.env, false);
    assert.equal(
      readFileSync(join(userDataDir, "codex/config.toml"), "utf8").includes(TOKEN),
      false
    );
    agent.dispose();
  } finally {
    if (before === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = before;
  }
});

test("a native ChatGPT chat needs the panel's own endpoint", () => {
  const { spawn } = recorder();
  const agent = createAgent(
    { schemaVersion: 1, model: null, nativeCodex: "C:\\codex.exe", backend: "chatgpt" },
    () => undefined,
    spawn,
    undefined,
    { isMcpHttpReady: () => false }
  );
  assert.throws(() => agent.send("hi"), /local MCP endpoint is not running/);
  assert.equal(agent.busy, false);
  agent.dispose();
});

test("each backend keeps its own model, and ChatGPT needs Codex", () => {
  const { spawn } = recorder();
  const agent = createAgent({ ...codex, backend: "chatgpt" }, () => undefined, spawn);
  agent.setModel("gpt-6-astra");
  assert.equal(agent.model, "gpt-6-astra");
  agent.setBackend("api");
  assert.equal(agent.model, null);
  agent.setBackend("chatgpt");
  assert.equal(agent.model, "gpt-6-astra");
  agent.dispose();
  const bare = createAgent({ schemaVersion: 1, model: null }, () => undefined, spawn);
  assert.throws(() => bare.setBackend("chatgpt"), /Codex was not found/);
  bare.addDetected({ nativeCodex: "C:\\codex.exe", nativeClaude: "C:\\claude.exe" });
  assert.equal(bare.backend, "api");
  bare.setBackend("chatgpt");
  assert.equal(bare.backend, "chatgpt");
  bare.dispose();
});

test("account calls run one after the other", async (t) => {
  const { calls, children, spawn } = recorder();
  // These two find the per-user folder themselves, so point it at a temp one.
  const dir = mkdtempSync(join(tmpdir(), "codex-account-"));
  const names = ["APPDATA", "HOME", "XDG_CONFIG_HOME"];
  const before = names.map((name) => process.env[name]);
  for (const name of names) process.env[name] = dir;
  t.after(() => {
    names.forEach((name, i) => {
      if (before[i] === undefined) delete process.env[name];
      else process.env[name] = before[i];
    });
    rmSync(dir, { recursive: true, force: true });
  });
  const account = codexAccount(codex, spawn);
  const models = codexModels(codex, spawn);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.length, 1);
  assert.ok(calls[0]!.env.CODEX_HOME!.startsWith(dir));
  children[0]!.emit("close", 1);
  assert.equal((await account).error, "Codex stopped.");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.length, 2);
  children[1]!.emit("close", 1);
  assert.equal((await models).error, "Codex stopped.");
});
