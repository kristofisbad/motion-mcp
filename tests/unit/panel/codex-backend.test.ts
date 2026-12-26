import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { wslExe } from "@motion-mcp/core";
import { codexServer } from "../../../apps/ae-panel/src/agent/codex-backend";
import {
  codexAccount,
  codexModels,
  createAgent,
  readAgentConfig,
  type AgentConfig,
  type Spawn
} from "../../../apps/ae-panel/src/agent/runner";

const wsl: AgentConfig = {
  schemaVersion: 1,
  model: null,
  codex: "/home/u/.local/bin/codex",
  codexHome: "/home/u/.config/ae-motion-agent/codex",
  workdir: "/home/u/work"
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

test("WSL Codex runs with the panel's own CODEX_HOME", () => {
  const { calls, spawn } = recorder();
  codexServer(wsl, spawn).spawnServer();
  assert.equal(calls[0]!.command, wslExe());
  assert.deepEqual(calls[0]!.args, [
    "--cd",
    "/home/u/work",
    "-e",
    "env",
    "CODEX_HOME=/home/u/.config/ae-motion-agent/codex",
    "/home/u/.local/bin/codex",
    "app-server"
  ]);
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
  const agent = createAgent({ ...wsl, backend: "chatgpt" }, () => undefined, spawn);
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

test("account calls run one after the other", async () => {
  const { calls, children, spawn } = recorder();
  const account = codexAccount(wsl, spawn);
  const models = codexModels(wsl, spawn);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.length, 1);
  children[0]!.emit("close", 1);
  assert.equal((await account).error, "Codex stopped.");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.length, 2);
  children[1]!.emit("close", 1);
  assert.equal((await models).error, "Codex stopped.");
});

test("agent.json may name Claude Code, Codex or both, and never a detected binary", () => {
  const dir = mkdtempSync(join(tmpdir(), "codex-agent-json-"));
  const read = (value: unknown) => {
    writeFileSync(join(dir, "agent.json"), JSON.stringify(value));
    return readAgentConfig(dir);
  };
  assert.equal(read(wsl).codex, wsl.codex);
  assert.throws(() => read({ ...wsl, codexHome: undefined }), /not configured/);
  assert.throws(() => read({ ...wsl, nativeCodex: "C:\\codex.exe" }), /not configured/);
  assert.throws(() => read({ schemaVersion: 1, model: null, workdir: "/w" }), /not configured/);
});
