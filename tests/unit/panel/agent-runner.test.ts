import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { wslExe } from "@motion-mcp/core";
import {
  approveTemplateFile,
  claudeArgs,
  createAgent,
  deleteTemplateFile,
  exportTemplateFile,
  hasSubscriptionBackend,
  importTemplateFile,
  listModels,
  readAgentConfig,
  readKeyFileBytes,
  readTemplate,
  readTemplates,
  restoreKeyFileBytes,
  saveInstructions,
  saveKeyFile,
  NATIVE_MCP_TOOL_TIMEOUT_MS,
  PANEL_PROMPT,
  TOOL_PREFIX,
  type AgentConfig,
  type AgentEvent,
  type ApiSpawn,
  type ModelList,
  type NativePrepFs,
  type Spawn
} from "../../../apps/ae-panel/src/agent/runner";
import { currentApprovalTurn, openApprovalTurn } from "../../../apps/ae-panel/src/agent/approval";
import { listCoveredOwnerActions } from "@motion-mcp/contracts";
import {
  MAX_INSTRUCTIONS_CHARS,
  USER_INSTRUCTIONS_HEADER,
  readUserInstructions,
  writeUserInstructions
} from "../../../apps/ae-panel/src/agent/instructions";
import { thinkingLevelsForModel } from "../../../apps/ae-panel/src/agent/thinking";
import { serializeKeyFile } from "../../../scripts/lib/api-providers.mjs";

const apiConfig: AgentConfig = {
  schemaVersion: 1,
  claude: "/home/u/.local/bin/claude",
  mcpConfig: "/home/u/.cache/ae-motion-agent/agent/mcp.json",
  workdir: "/home/u/.cache/ae-motion-agent/agent",
  node: "/home/u/.nvm/bin/node",
  apiAgent: "/home/u/repo/scripts/api-agent.mjs",
  model: null
};
const config: AgentConfig = {
  schemaVersion: 1,
  claude: "/home/u/.local/bin/claude",
  mcpConfig: "/home/u/.cache/ae-motion-agent/agent/mcp.json",
  workdir: "/home/u/.cache/ae-motion-agent/agent",
  model: null
};
class FakeChild extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  written: string[] = [];
  constructor() {
    super();
    this.stdin.on("data", (chunk: Buffer) => this.written.push(chunk.toString()));
  }
  kill() {
    this.killed = true;
    setImmediate(() => this.emit("close", null));
    return true;
  }
  emitLines(events: unknown[]) {
    for (const event of events) this.stdout.write(JSON.stringify(event) + "\n");
  }
}
function harness() {
  const children: FakeChild[] = [];
  const calls: { command: string; args: string[] }[] = [];
  const events: AgentEvent[] = [];
  const spawn = ((command: string, args: string[]) => {
    calls.push({ command, args });
    const child = new FakeChild();
    children.push(child);
    return child;
  }) as unknown as Spawn;
  const agent = createAgent(config, (event) => events.push(event), spawn);
  return { agent, children, calls, events };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const turn = (session: string) => [
  { type: "system", subtype: "init", session_id: session },
  {
    type: "stream_event",
    event: { type: "content_block_delta", delta: { type: "text_delta", text: "Cent" } }
  },
  {
    type: "assistant",
    message: {
      content: [
        { type: "text", text: "Centering the title." },
        {
          type: "tool_use",
          id: "t1",
          name: TOOL_PREFIX + "ae_apply_plan",
          input: { plan: { intent: "Center the title" } }
        },
        { type: "tool_use", id: "t2", name: TOOL_PREFIX + "ae_render_frame", input: {} }
      ]
    }
  },
  {
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: "t1",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status: "ok",
                warnings: [
                  'Check: layer "T" (5) is mostly off-screen',
                  "One Ctrl+Z in After Effects reverts this plan."
                ]
              })
            }
          ]
        },
        {
          type: "tool_result",
          tool_use_id: "t2",
          content: [
            { type: "text", text: "{}" },
            { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0K" } }
          ]
        }
      ]
    }
  },
  { type: "result", subtype: "success", is_error: false, session_id: session }
];

test("claude arguments allow only the motion-mcp tools and no shell", () => {
  const args = claudeArgs(config, null);
  assert.deepEqual(args.slice(0, 5), ["--cd", config.workdir, "-e", config.claude, "-p"]);
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(args[args.indexOf("--allowedTools") + 1], "mcp__motion-mcp__*");
  assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk");
  assert.ok(args.includes("--strict-mcp-config"));
  // Lean session: our prompt replaces Claude Code's; no user settings or skills.
  assert.equal(args[args.indexOf("--system-prompt") + 1], PANEL_PROMPT);
  assert.ok(!args.includes("--append-system-prompt"));
  assert.equal(args[args.indexOf("--setting-sources") + 1], "project");
  assert.ok(args.includes("--disable-slash-commands"));
  assert.ok(!args.includes("--resume"));
  assert.deepEqual(claudeArgs(config, "abc").slice(-2), ["--resume", "abc"]);
  assert.deepEqual(claudeArgs({ ...config, model: "claude-opus-5-5" }, null).slice(-2), [
    "--model",
    "claude-opus-5-5"
  ]);
});

test("a turn streams text, plan and render results, then ends", async () => {
  const { agent, children, calls, events } = harness();
  agent.send("  center the title  ");
  assert.equal(calls[0]!.command, wslExe());
  assert.equal(agent.busy, true);
  assert.throws(() => agent.send("again"), /still working/);
  const message = JSON.parse(children[0]!.written[0]!);
  assert.deepEqual(message, {
    type: "user",
    message: { role: "user", content: [{ type: "text", text: "center the title" }] }
  });
  children[0]!.emitLines(turn("s1"));
  await tick();
  assert.equal(agent.busy, false);
  assert.equal(agent.sessionId, "s1");
  assert.deepEqual(
    events.map((event) => event.type),
    [
      "started",
      "text-delta",
      "assistant-text",
      "tool-start",
      "tool-start",
      "tool-result",
      "tool-result",
      "turn-end"
    ]
  );
  const plan = events.find(
    (event) => event.type === "tool-start" && event.name === "ae_apply_plan"
  );
  assert.deepEqual(plan, {
    type: "tool-start",
    id: "t1",
    name: "ae_apply_plan",
    intent: "Center the title"
  });
  const results = events.filter((event) => event.type === "tool-result");
  assert.deepEqual(results[0], {
    type: "tool-result",
    id: "t1",
    name: "ae_apply_plan",
    isError: false,
    status: "ok",
    warnings: [
      'Check: layer "T" (5) is mostly off-screen',
      "One Ctrl+Z in After Effects reverts this plan."
    ],
    images: [],
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 1
  });
  assert.deepEqual((results[1] as { images: string[] }).images, ["iVBORw0K"]);
  // The same process takes the next message.
  agent.send("thanks");
  assert.equal(calls.length, 1);
  assert.equal(children[0]!.written.length, 2);
});

test("cancel ends the turn and the next message resumes the session", async () => {
  const { agent, children, calls, events } = harness();
  agent.send("first");
  children[0]!.emitLines([{ type: "system", subtype: "init", session_id: "s9" }]);
  await tick();
  agent.cancel();
  await tick();
  assert.equal(children[0]!.killed, true);
  assert.equal(agent.busy, false);
  assert.deepEqual(
    events.filter((event) => event.type === "turn-end"),
    [{ type: "turn-end", ok: false, error: "The assistant stopped before finishing." }]
  );
  agent.send("second");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1]!.args.slice(-2), ["--resume", "s9"]);
});

test("a model change applies from the next message and resumes the session", async () => {
  const { agent, children, calls, events } = harness();
  assert.equal(agent.model, null);
  agent.send("first");
  children[0]!.emitLines([
    { type: "system", subtype: "init", session_id: "s7" },
    { type: "result", subtype: "success", is_error: false, result: "ok" }
  ]);
  await tick();
  assert.equal(agent.busy, false);
  agent.setModel("claude-sonnet-5-5");
  assert.equal(agent.model, "claude-sonnet-5-5");
  assert.equal(children[0]!.killed, true);
  await tick();
  assert.equal(
    events.filter((event) => event.type === "turn-end").length,
    1,
    "ending the idle process is not a failed turn"
  );
  agent.send("second");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1]!.args.slice(-4), ["--model", "claude-sonnet-5-5", "--resume", "s7"]);
  // The same model is a no-op; unknown models and changes mid-turn are refused.
  agent.setModel("claude-sonnet-5-5");
  assert.equal(children[1]!.killed, false);
  assert.throws(() => agent.setModel("claude-opus-5-5"), /after the current reply/);
  children[1]!.emitLines([{ type: "result", subtype: "success", is_error: false, result: "ok" }]);
  await tick();
  assert.throws(() => agent.setModel("gpt"), /Unknown model/);
  assert.throws(() => agent.setModel("claude-opus-1"), /Unknown model/);
  // Thinking effort follows the same rule and adds --effort.
  agent.setEffort("high");
  assert.equal(agent.effort, "high");
  assert.throws(() => agent.setEffort("huge"), /Unknown effort/);
  agent.send("third");
  assert.deepEqual(calls.at(-1)!.args.slice(-6), [
    "--model",
    "claude-sonnet-5-5",
    "--effort",
    "high",
    "--resume",
    "s7"
  ]);
});

test("the subscription accepts every current and earlier Claude model", () => {
  for (const model of [
    "claude-haiku-5-5",
    "claude-sonnet-5-6",
    "claude-opus-5-6",
    "claude-fable-5-2",
    "claude-sonnet-5-5",
    "claude-opus-5-5",
    "claude-fable-5-1"
  ]) {
    const { agent, calls } = harness();
    agent.setModel(model);
    agent.send("go");
    assert.deepEqual(calls[0]!.args.slice(-2), ["--model", model]);
    agent.dispose();
  }
});

test("a failed turn and a spawn error both end the turn with a message", async () => {
  const { agent, children, events } = harness();
  agent.send("go");
  children[0]!.emitLines([{ type: "result", subtype: "error_during_execution", is_error: true }]);
  await tick();
  assert.deepEqual(events.at(-1), { type: "turn-end", ok: false, error: "The turn failed." });
  agent.send("again");
  children[0]!.emit("error", new Error("wsl.exe not found"));
  assert.match(
    (events.at(-1) as { error: string }).error,
    /Could not start the assistant: wsl.exe not found/
  );
  assert.equal(agent.busy, false);
});

test("agent config accepts only absolute WSL paths and a safe model name", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-config-"));
  const write = (value: unknown) => writeFileSync(join(dir, "agent.json"), JSON.stringify(value));
  write(config);
  assert.deepEqual(readAgentConfig(dir), config);
  for (const bad of [
    { ...config, claude: "claude" },
    { ...config, workdir: "/tmp/x\nrm -rf /" },
    { ...config, model: "opus; rm" },
    { ...config, schemaVersion: 2 }
  ]) {
    write(bad);
    assert.throws(() => readAgentConfig(dir), /not configured/);
  }
});

test("stream starts report thinking, writing and the tool being written", async () => {
  const { agent, children, events } = harness();
  agent.send("pop the logo");
  children[0]!.emitLines([
    { type: "stream_event", event: { type: "message_start", message: {} } },
    {
      type: "stream_event",
      event: { type: "content_block_start", content_block: { type: "thinking" } }
    },
    {
      type: "stream_event",
      event: { type: "content_block_start", content_block: { type: "text" } }
    },
    {
      type: "stream_event",
      event: {
        type: "content_block_start",
        content_block: { type: "tool_use", name: TOOL_PREFIX + "ae_apply_plan" }
      }
    }
  ]);
  await tick();
  assert.deepEqual(
    events.filter((event) => event.type === "activity"),
    [
      { type: "activity", kind: "thinking", tool: null },
      { type: "activity", kind: "thinking", tool: null },
      { type: "activity", kind: "writing", tool: null },
      { type: "activity", kind: "tool", tool: "ae_apply_plan" }
    ]
  );
});

test("a replaced process cannot end or disturb the new process's turn", async () => {
  const { agent, children, events } = harness();
  agent.send("first");
  children[0]!.emitLines([
    { type: "system", subtype: "init", session_id: "s9" },
    { type: "result", subtype: "success", is_error: false, result: "ok" }
  ]);
  await tick();
  agent.setModel("claude-sonnet-5-5");
  agent.send("second");
  assert.equal(agent.busy, true);
  const ends = () => events.filter((event) => event.type === "turn-end").length;
  const before = ends();
  children[0]!.stdout.write(
    JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "old" }) + "\n"
  );
  children[0]!.emit("close", null);
  await tick();
  assert.equal(agent.busy, true);
  assert.equal(ends(), before);
  children[1]!.emitLines([{ type: "result", subtype: "success", is_error: false, result: "ok" }]);
  await tick();
  assert.equal(agent.busy, false);
  assert.equal(ends(), before + 1);
});

test("only a plan that changed AE counts as an undo step", async () => {
  const { agent, children, events } = harness();
  agent.send("go");
  const result = (id: string, body: unknown) => ({
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: id,
          content: [{ type: "text", text: JSON.stringify(body) }]
        }
      ]
    }
  });
  const use = (id: string) => ({
    type: "assistant",
    message: {
      content: [{ type: "tool_use", id, name: TOOL_PREFIX + "ae_apply_plan", input: {} }]
    }
  });
  children[0]!.emitLines([
    use("p1"),
    use("p2"),
    result("p1", { status: "partial", error: { partialChanges: false } }),
    result("p2", { status: "partial", error: { partialChanges: true } })
  ]);
  await tick();
  const steps = events.flatMap((event) => (event.type === "tool-result" ? [event.undoSteps] : []));
  assert.deepEqual(steps, [0, 1]);
});

test("api backend uses the in-process child without spawning wsl.exe", async () => {
  const wslCalls: { command: string; args: string[] }[] = [];
  const apiCalls: {
    isBridgeReady?: () => boolean;
    extensionPath: string;
    model: string | null;
    effort: string | null;
    resume: string | null;
  }[] = [];
  const apiChildren: FakeChild[] = [];
  const spawn = ((command: string, args: string[]) => {
    wslCalls.push({ command, args });
    return new FakeChild();
  }) as unknown as Spawn;
  const apiSpawn: ApiSpawn = (opts) => {
    apiCalls.push(opts);
    const child = new FakeChild();
    apiChildren.push(child);
    return child as never;
  };
  const standalone: AgentConfig = {
    schemaVersion: 1,
    extensionPath: "C:/ext",
    model: null
  };
  assert.equal(hasSubscriptionBackend(standalone), false);
  const agent = createAgent(standalone, () => undefined, spawn, apiSpawn);
  assert.equal(agent.backend, "api");
  assert.throws(() => agent.setBackend("subscription"), /not configured/);
  agent.setModel("mistral-large-latest");
  agent.setEffort("high");
  agent.send("go");
  assert.equal(wslCalls.length, 0, "no wsl.exe spawn on the API backend");
  // Without the panel's word that its own bridge runs, no token may be sent.
  assert.equal(apiCalls[0]!.isBridgeReady!(), false);
  for (const call of apiCalls) delete call.isBridgeReady;
  assert.deepEqual(apiCalls[0], {
    extensionPath: "C:/ext",
    model: "mistral-large-latest",
    effort: "high",
    resume: null
  });
  apiChildren[0]!.emitLines([
    { type: "system", subtype: "init", session_id: "s-api" },
    { type: "result", subtype: "success", is_error: false }
  ]);
  await tick();
  agent.setModel("mistral-small-latest");
  agent.send("next");
  delete apiCalls[1]!.isBridgeReady;
  assert.deepEqual(apiCalls[1], {
    extensionPath: "C:/ext",
    model: "mistral-small-latest",
    effort: "high",
    resume: "s-api"
  });
});

test("each backend keeps its own model and setModel follows the backend's rules", async () => {
  const calls: { command: string; args: string[] }[] = [];
  const apiCalls: { model: string | null }[] = [];
  const children: FakeChild[] = [];
  const apiChildren: FakeChild[] = [];
  const spawn = ((command: string, args: string[]) => {
    calls.push({ command, args });
    const child = new FakeChild();
    children.push(child);
    return child;
  }) as unknown as Spawn;
  const apiSpawn: ApiSpawn = (opts) => {
    apiCalls.push({ model: opts.model });
    const child = new FakeChild();
    apiChildren.push(child);
    return child as never;
  };
  const agent = createAgent({ ...config, backend: "api" }, () => undefined, spawn, apiSpawn);
  assert.equal(agent.backend, "api");
  assert.equal(agent.model, null);
  // Any id the provider accepts, not only the four Claude models.
  agent.setModel("mistral-large-latest");
  assert.equal(agent.model, "mistral-large-latest");
  assert.throws(() => agent.setModel("bad id!"), /Unknown model/);
  assert.throws(() => agent.setModel(""), /Unknown model/);
  agent.send("go");
  assert.equal(calls.length, 0);
  assert.deepEqual(apiCalls[0], { model: "mistral-large-latest" });
  apiChildren[0]!.emitLines([{ type: "result", subtype: "success", is_error: false }]);
  await tick();
  // The subscription keeps its own model across backend switches.
  agent.setBackend("subscription");
  assert.equal(agent.model, null);
  agent.setModel("claude-sonnet-5-5");
  assert.equal(agent.model, "claude-sonnet-5-5");
  assert.throws(() => agent.setModel("mistral-large-latest"), /Unknown model/);
  agent.setBackend("api");
  assert.equal(agent.model, "mistral-large-latest");
  agent.send("again");
  assert.deepEqual(apiCalls[1], { model: "mistral-large-latest" });
  // Back on the subscription the Claude model is passed to Claude Code via wsl.exe.
  apiChildren[1]!.emitLines([{ type: "result", subtype: "success", is_error: false }]);
  await tick();
  agent.setBackend("subscription");
  agent.send("third");
  assert.equal(calls[0]!.command, wslExe());
  assert.deepEqual(calls[0]!.args.slice(-2), ["--model", "claude-sonnet-5-5"]);
});

test("switching to the api backend restarts the process and starts a new session", async () => {
  const calls: { command: string; args: string[] }[] = [];
  const apiCalls: { resume: string | null }[] = [];
  const children: FakeChild[] = [];
  const apiChildren: FakeChild[] = [];
  const spawn = ((command: string, args: string[]) => {
    calls.push({ command, args });
    const child = new FakeChild();
    children.push(child);
    return child;
  }) as unknown as Spawn;
  const apiSpawn: ApiSpawn = (opts) => {
    apiCalls.push({ resume: opts.resume });
    const child = new FakeChild();
    apiChildren.push(child);
    return child as never;
  };
  const agent = createAgent(config, () => undefined, spawn, apiSpawn);
  assert.equal(agent.backend, "subscription");
  agent.send("first");
  children[0]!.emitLines([
    { type: "system", subtype: "init", session_id: "s1" },
    { type: "result", subtype: "success", is_error: false, result: "ok" }
  ]);
  await tick();
  assert.equal(agent.sessionId, "s1");
  agent.setBackend("subscription");
  assert.equal(children[0]!.killed, false, "the same backend is a no-op");
  agent.setBackend("api");
  assert.equal(agent.backend, "api");
  assert.equal(children[0]!.killed, true);
  assert.equal(agent.sessionId, null);
  await tick();
  agent.send("second");
  assert.equal(calls.length, 1, "api backend does not spawn wsl.exe");
  assert.deepEqual(apiCalls, [{ resume: null }]);
  // Back to the subscription: Claude Code arguments, again without --resume.
  apiChildren[0]!.emitLines([
    { type: "result", subtype: "success", is_error: false, result: "ok" }
  ]);
  await tick();
  agent.setBackend("subscription");
  agent.send("third");
  assert.deepEqual(calls[1]!.args, claudeArgs(config, null));
});

test("a backend change is refused while busy and when subscription is not configured", async () => {
  const standalone = createAgent({ schemaVersion: 1, model: null }, () => undefined);
  assert.throws(() => standalone.setBackend("subscription"), /not configured/);
  const spawn = (() => new FakeChild()) as unknown as Spawn;
  const busy = createAgent(config, () => undefined, spawn);
  busy.send("go");
  assert.throws(() => busy.setBackend("api"), /after the current reply/);
  assert.equal(busy.backend, "subscription");
});

test("agent config accepts node and apiAgent paths and rejects a stored backend", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-config-"));
  const write = (value: unknown) => writeFileSync(join(dir, "agent.json"), JSON.stringify(value));
  write(apiConfig);
  assert.deepEqual(readAgentConfig(dir), apiConfig);
  for (const bad of [
    { ...apiConfig, backend: "api" },
    { ...apiConfig, backend: "subscription" },
    { ...apiConfig, apiModel: "mistral-large-latest" },
    { ...apiConfig, apiModel: null },
    { ...apiConfig, node: "node" },
    { ...apiConfig, apiAgent: "scripts/api-agent.mjs" },
    { ...apiConfig, node: "/usr/bin/node\nx".replace("\\n", "\n") }
  ]) {
    write(bad);
    assert.throws(() => readAgentConfig(dir), /not configured/);
  }
});

test("the panel prompt lists every covered owner action, so no capabilities lookup is needed", () => {
  const covered = listCoveredOwnerActions();
  assert.ok(covered.length > 0);
  for (const action of covered) {
    assert.ok(PANEL_PROMPT.includes(action.id + " (targets "), action.id);
    for (const param of action.params)
      assert.ok(
        PANEL_PROMPT.includes(param.name + " ") || PANEL_PROMPT.includes(param.name + "="),
        `${action.id}.${param.name}`
      );
  }
  assert.ok(PANEL_PROMPT.includes("do not dry-run"));
});

test("system/init passes through a short provider name on the started event", async () => {
  const { agent, children, events } = harness();
  agent.send("go");
  children[0]!.emitLines([
    {
      type: "system",
      subtype: "init",
      session_id: "s1",
      model: "mistral-large-latest",
      provider: "mistral"
    },
    { type: "result", subtype: "success", is_error: false }
  ]);
  await tick();
  assert.deepEqual(events[0], {
    type: "started",
    sessionId: "s1",
    model: "mistral-large-latest",
    provider: "mistral"
  });
  const plain = harness();
  plain.agent.send("go");
  plain.children[0]!.emitLines([
    { type: "system", subtype: "init", session_id: "s2" },
    { type: "result", subtype: "success", is_error: false }
  ]);
  await tick();
  assert.deepEqual(plain.events[0], {
    type: "started",
    sessionId: "s2",
    model: null,
    provider: null
  });
});

test("message_delta usage counts too, without double-counting message_start", async () => {
  const { agent, children, events } = harness();
  agent.send("go");
  children[0]!.emitLines([
    {
      type: "stream_event",
      event: {
        type: "message_start",
        message: { usage: { input_tokens: 1000, cache_read_input_tokens: 200 } }
      }
    },
    // Anthropic's message_delta carries output only: no new context, no sum.
    { type: "stream_event", event: { type: "message_delta", usage: { output_tokens: 50 } } },
    // A later, larger value wins.
    {
      type: "stream_event",
      event: { type: "message_delta", usage: { input_tokens: 1500 } }
    },
    { type: "result", subtype: "success", is_error: false }
  ]);
  await tick();
  assert.deepEqual(
    events.filter((event) => event.type === "usage"),
    [
      { type: "usage", context: 1200 },
      { type: "usage", context: 1500 }
    ]
  );
  // OpenAI-compatible providers report usage only in message_delta.
  const open = harness();
  open.agent.send("go");
  open.children[0]!.emitLines([
    { type: "stream_event", event: { type: "message_start", message: {} } },
    {
      type: "stream_event",
      event: { type: "message_delta", usage: { input_tokens: 800, output_tokens: 12 } }
    },
    { type: "result", subtype: "success", is_error: false }
  ]);
  await tick();
  assert.deepEqual(
    open.events.filter((event) => event.type === "usage"),
    [{ type: "usage", context: 800 }]
  );
});

test("listModels runs in-process, filters invalid ids and caps at 200", async () => {
  const dir = mkdtempSync(join(tmpdir(), "runner-models-"));
  const keyFile = join(dir, "api-key.json");
  writeFileSync(
    keyFile,
    serializeKeyFile({
      provider: "mistral",
      key: "sk-FAKEKEY0123456789abcdef",
      model: "mistral-large-latest"
    })
  );
  const fetchOk = (async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: "ministral-8b-latest", capabilities: { function_calling: true } },
          { id: "mistral-large-latest", capabilities: { function_calling: true } },
          { id: "bad id!" },
          { id: "mistral-small-latest", capabilities: { function_calling: true } }
        ]
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    )) as typeof globalThis.fetch;

  const list = await listModels({ keyFile, fetch: fetchOk });
  assert.deepEqual(list, {
    provider: "mistral",
    label: "Mistral",
    models: ["mistral-large-latest", "ministral-8b-latest", "mistral-small-latest"],
    defaultModel: "mistral-large-latest",
    images: true
  });

  const fetchMany = (async () =>
    new Response(
      JSON.stringify({ data: Array.from({ length: 250 }, (_, i) => ({ id: "model-" + i })) }),
      { status: 200, headers: { "content-type": "application/json" } }
    )) as typeof globalThis.fetch;
  const capped = await listModels({ keyFile, fetch: fetchMany });
  assert.equal(capped.models.length, 200);
});

test("listModels handles unreadable key file, provider error and timeout", async () => {
  const dir = mkdtempSync(join(tmpdir(), "runner-models-err-"));
  const badKeyFile = join(dir, "bad.json");
  writeFileSync(badKeyFile, "{not valid json");
  const unreadable = await listModels({ keyFile: badKeyFile });
  assert.equal(unreadable.provider, null);
  assert.deepEqual(unreadable.models, []);
  assert.match(unreadable.error ?? "", /not readable/);

  const keyFile = join(dir, "api-key.json");
  writeFileSync(
    keyFile,
    serializeKeyFile({
      provider: "openrouter",
      key: "sk-FAKEKEY0123456789abcdef",
      model: "openrouter/auto"
    })
  );
  const badReply = await listModels({
    keyFile,
    fetch: (async () => new Response("not json", { status: 200 })) as typeof globalThis.fetch
  });
  assert.deepEqual(badReply.models, ["openrouter/auto"]);
  assert.match(badReply.error ?? "", /unreadable model list/);

  // Timeout aborts the fetch signal and returns an error ModelList.
  let aborted = false;
  const keepAlive = setInterval(() => undefined, 1000);
  const slow = await listModels({
    keyFile,
    timeoutMs: 20,
    fetch: ((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
      })) as typeof globalThis.fetch
  }).finally(() => clearInterval(keepAlive));
  assert.equal(aborted, true);
  assert.match(slow.error ?? "", /too long/);
  const typed: ModelList = slow;
  assert.equal(typed.provider, null);
});

test("claudeArgs passes user instructions as one --append-system-prompt element and omits non-Anthropic effort", () => {
  const config: AgentConfig = {
    schemaVersion: 1,
    claude: "/usr/local/bin/claude",
    mcpConfig: "/tmp/mcp.json",
    workdir: "/tmp/work",
    model: null,
    effort: "on"
  };
  const args = claudeArgs(config, null, "Use 30 fps.");
  const flagIdx = args.indexOf("--append-system-prompt");
  assert.ok(flagIdx >= 0);
  assert.equal(args[flagIdx + 1], USER_INSTRUCTIONS_HEADER + "\nUse 30 fps.");
  assert.equal(args.includes("--effort"), false);
  assert.equal(claudeArgs(config, null, "   \n  ").includes("--append-system-prompt"), false);
});

test("writeUserInstructions caps at 4000 chars and empty/whitespace removes the file", () => {
  const dir = mkdtempSync(join(tmpdir(), "runner-instr-"));
  const file = join(dir, "instructions.txt");
  const longText = "a".repeat(MAX_INSTRUCTIONS_CHARS + 200);
  const saved = writeUserInstructions(longText, file);
  assert.equal(saved.length, MAX_INSTRUCTIONS_CHARS);
  assert.equal(readUserInstructions(file), saved);

  const cleared = writeUserInstructions("   ", file);
  assert.equal(cleared, "");
  assert.equal(readUserInstructions(file), "");
});

test("thinkingLevelsForModel maps known families and remembered caps", () => {
  assert.deepEqual(thinkingLevelsForModel("anthropic", "claude-opus-5-5"), [
    "low",
    "medium",
    "high",
    "xhigh",
    "max"
  ]);
  assert.deepEqual(thinkingLevelsForModel("openai", "o3"), ["low", "medium", "high"]);
  assert.deepEqual(thinkingLevelsForModel("openai", "gpt-5-mini"), ["low", "medium", "high"]);
  assert.deepEqual(thinkingLevelsForModel("openai", "gpt-4o"), []);
  assert.deepEqual(thinkingLevelsForModel("gemini", "gemini-2.5-pro"), ["low", "medium", "high"]);
  assert.deepEqual(thinkingLevelsForModel("gemini", "gemini-2.0-flash"), []);
  assert.deepEqual(thinkingLevelsForModel("mistral", "magistral-medium-latest"), ["on", "off"]);
  assert.deepEqual(thinkingLevelsForModel("mistral", "mistral-large-latest"), []);
  assert.deepEqual(thinkingLevelsForModel("custom", "unknown-model-1"), ["low", "medium", "high"]);
  assert.deepEqual(
    thinkingLevelsForModel("custom", "unknown-model-1", { custom: { "unknown-model-1": "none" } }),
    []
  );
  // Persisted "none" wins over hardcoded prefix families.
  assert.deepEqual(
    thinkingLevelsForModel("openrouter", "anthropic/claude-3.5-sonnet", {
      openrouter: { "anthropic/claude-3.5-sonnet": "none" }
    }),
    []
  );
  assert.deepEqual(
    thinkingLevelsForModel("openai", "o1-mini", { openai: { "o1-mini": "none" } }),
    []
  );
  assert.deepEqual(
    thinkingLevelsForModel("mistral", "magistral-small", {
      mistral: { "magistral-small": "none" }
    }),
    []
  );
  assert.deepEqual(
    thinkingLevelsForModel("deepseek", "deepseek-reasoner", {
      deepseek: { "deepseek-reasoner": "none" }
    }),
    []
  );
});

test("readKeyFileBytes and restoreKeyFileBytes snapshot and roll back key files", () => {
  const dir = mkdtempSync(join(tmpdir(), "runner-key-rb-"));
  const file = join(dir, "api-key.json");

  assert.equal(readKeyFileBytes(file), null);
  writeFileSync(file, '{"provider":"mistral","key":"sk-FAKE-new"}\n');
  restoreKeyFileBytes(null, file);
  assert.equal(existsSync(file), false);

  const prev = Buffer.from('{"provider":"anthropic","key":"sk-ant-FAKE-prev"}\n', "utf8");
  writeFileSync(file, prev);
  const snap = readKeyFileBytes(file);
  assert.ok(snap !== null && snap.equals(prev));
  writeFileSync(file, '{"provider":"openai","key":"sk-FAKE-bad"}\n');
  restoreKeyFileBytes(snap, file);
  assert.equal(readFileSync(file).equals(prev), true);
});

test("saveKeyFile keeps a saved key only for the server it was typed for", () => {
  const file = join(mkdtempSync(join(tmpdir(), "runner-key-server-")), "api-key.json");
  const key = "sk-FAKE-custom-0123456789";
  const custom = { provider: "custom" as const, key: "", keepExistingKey: true };
  const saved = () => JSON.parse(readFileSync(file, "utf8"));
  saveKeyFile({ provider: "custom", baseUrl: "https://llm.example.com/v1", key }, file);

  // Another host, port or scheme: refused, and the file stays as it was.
  const before = readFileSync(file, "utf8");
  for (const baseUrl of [
    "https://llm.example.org/v1",
    "https://llm.example.com:8443/v1",
    "http://127.0.0.1:1234/v1"
  ]) {
    assert.throws(
      () => saveKeyFile({ ...custom, baseUrl }, file),
      (error: Error) =>
        error.message === "The server changed. Type the key for the new server." &&
        !error.message.includes(key)
    );
    assert.equal(readFileSync(file, "utf8"), before, baseUrl);
  }

  // Another path on the same server keeps the key.
  saveKeyFile({ ...custom, baseUrl: "https://llm.example.com/v2/" }, file);
  assert.equal(saved().baseUrl, "https://llm.example.com/v2");
  assert.equal(saved().key, key);

  // A typed key, or none for a server that needs none, goes to the new server.
  const other = "sk-FAKE-other-0123456789";
  saveKeyFile({ ...custom, baseUrl: "https://llm.example.org/v1", key: other }, file);
  assert.equal(saved().key, other);
  saveKeyFile({ ...custom, baseUrl: "http://127.0.0.1:1234/v1", keepExistingKey: false }, file);
  assert.equal(saved().key, "");
  // No saved key to protect, so a changed server is not refused.
  saveKeyFile({ ...custom, baseUrl: "http://127.0.0.1:8080/v1" }, file);
  assert.equal(saved().baseUrl, "http://127.0.0.1:8080/v1");

  // A provider with a fixed server keeps its key.
  saveKeyFile({ provider: "mistral", key }, file);
  saveKeyFile({ provider: "mistral", key: "", keepExistingKey: true }, file);
  assert.equal(saved().key, key);
});

test("tool-result carries bounded errorCode, errorMessage and partialChanges and comp_choices emits comp-choices", async () => {
  const { agent, children, events } = harness();
  agent.send("run plan");
  const longMsg = "X".repeat(500);
  children[0]!.emitLines([
    { type: "system", subtype: "init", session_id: "s-err" },
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "t-err",
            name: TOOL_PREFIX + "ae_apply_plan",
            input: { plan: { intent: "Move title" } }
          }
        ]
      }
    },
    {
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "t-err",
            is_error: true,
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  status: "error",
                  error: {
                    code: "STALE_STATE",
                    message: longMsg,
                    partialChanges: false
                  }
                })
              }
            ]
          }
        ]
      }
    },
    {
      type: "comp_choices",
      matchComp: {
        id: 7,
        name: "Hero",
        width: 1920,
        height: 1080,
        frameRate: 24,
        durationSeconds: 5
      }
    },
    { type: "comp_choices", matchComp: { id: "bad" } },
    { type: "result", subtype: "success", is_error: false, session_id: "s-err" }
  ]);
  await tick();

  const tr = events.find((e) => e.type === "tool-result");
  assert.ok(tr && tr.type === "tool-result");
  assert.equal(tr.errorCode, "STALE_STATE");
  assert.equal(tr.errorMessage?.length, 300);
  assert.equal(tr.partialChanges, false);

  const choices = events.filter((e) => e.type === "comp-choices");
  assert.deepEqual(choices, [
    {
      type: "comp-choices",
      matchComp: {
        id: 7,
        name: "Hero",
        width: 1920,
        height: 1080,
        frameRate: 24,
        durationSeconds: 5
      }
    },
    { type: "comp-choices", matchComp: null }
  ]);
});

test("saveKeyFile and saveInstructions restart the idle child and defer when busy while keeping the session", async () => {
  const dir = mkdtempSync(join(tmpdir(), "runner-cfg-restart-"));
  const keyFile = join(dir, "api-key.json");
  const instFile = join(dir, "instructions.txt");

  // API-key backend: saveKeyFile restarts when idle, defers when busy, keeps sessionId.
  const apiChildren: FakeChild[] = [];
  const apiResumes: (string | null)[] = [];
  const apiEvents: AgentEvent[] = [];
  const apiAgent = createAgent(
    { ...apiConfig, backend: "api" },
    (e) => apiEvents.push(e),
    () => {
      throw new Error("should not spawn wsl");
    },
    (opts) => {
      apiResumes.push(opts.resume);
      const child = new FakeChild();
      apiChildren.push(child);
      return child as never;
    }
  );
  try {
    apiAgent.send("first");
    apiChildren[0]!.emitLines([
      { type: "system", subtype: "init", session_id: "s-api-1" },
      { type: "result", subtype: "success", is_error: false, session_id: "s-api-1" }
    ]);
    await tick();
    assert.equal(apiAgent.busy, false);

    // Idle saveKeyFile retires child 0 immediately; next send resumes s-api-1.
    saveKeyFile({ provider: "openai", key: "sk-proj-FAKEKEY1234567890" }, keyFile);
    assert.equal(apiChildren[0]!.killed, true);

    apiAgent.send("second");
    assert.equal(apiChildren.length, 2);
    assert.equal(apiResumes[1], "s-api-1");
    assert.equal(apiAgent.busy, true);

    // Busy saveKeyFile defers restart until after turn-end.
    saveKeyFile({ provider: "openai", key: "sk-proj-FAKEKEY9876543210" }, keyFile);
    assert.equal(apiChildren[1]!.killed, false);

    apiChildren[1]!.emitLines([
      { type: "result", subtype: "success", is_error: false, session_id: "s-api-1" }
    ]);
    await tick();
    assert.equal(apiChildren[1]!.killed, true);

    apiAgent.send("third");
    assert.equal(apiChildren.length, 3);
    assert.equal(apiResumes[2], "s-api-1");
  } finally {
    apiAgent.dispose();
  }

  // Subscription backend: saveKeyFile does not restart it, but saveInstructions does.
  const sub = harness();
  try {
    sub.agent.send("hello");
    sub.children[0]!.emitLines([
      { type: "system", subtype: "init", session_id: "s-sub-1" },
      { type: "result", subtype: "success", is_error: false, session_id: "s-sub-1" }
    ]);
    await tick();

    saveKeyFile({ provider: "openai", key: "sk-proj-FAKEKEY0000000000" }, keyFile);
    assert.equal(sub.children[0]!.killed, false);

    saveInstructions("Keep replies short.", instFile);
    assert.equal(sub.children[0]!.killed, true);

    sub.agent.send("again");
    assert.equal(sub.children.length, 2);
    assert.ok(sub.calls[1]!.args.includes("--resume"));
    assert.ok(sub.calls[1]!.args.includes("s-sub-1"));
  } finally {
    sub.agent.dispose();
  }
});

test("stdin error on child process does not throw an uncaught exception", async () => {
  const { agent, children } = harness();
  try {
    agent.send("hello");
    assert.doesNotThrow(() => {
      children[0]!.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    });
  } finally {
    agent.dispose();
  }
});

test("retired child process does not emit an exit event", async () => {
  const { agent, children, events } = harness();
  try {
    agent.send("hello");
    children[0]!.emitLines([
      { type: "system", subtype: "init", session_id: "s-retire" },
      { type: "result", subtype: "success", is_error: false, session_id: "s-retire" }
    ]);
    await tick();

    // Override kill to simulate Windows TerminateProcess exiting with code 1 and stderr.
    const oldChild = children[0]!;
    oldChild.kill = () => {
      oldChild.killed = true;
      oldChild.stderr.write("terminated by signal\n");
      setImmediate(() => oldChild.emit("close", 1));
      return true;
    };

    agent.setModel("claude-sonnet-5-5");
    await tick();
    assert.equal(
      events.some((e) => e.type === "exit"),
      false
    );
  } finally {
    agent.dispose();
  }
});

test("a declined plan result is not an error, counts no undo step, and scenes carry their comp name", async () => {
  const { agent, children, events } = harness();
  agent.send("go");
  children[0]!.emitLines([
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "d1",
            name: TOOL_PREFIX + "ae_apply_plan",
            input: { plan: { intent: "Slide the title" } }
          },
          {
            type: "tool_use",
            id: "s1",
            name: TOOL_PREFIX + "ae_build_scene",
            input: { scene: { comp: { name: "Intro" } } }
          }
        ]
      }
    },
    {
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "d1",
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  status: "declined",
                  message: "The user chose Skip; nothing was changed."
                })
              }
            ]
          },
          {
            type: "tool_result",
            tool_use_id: "s1",
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  status: "declined",
                  message: "The user chose Skip; nothing was changed."
                })
              }
            ]
          }
        ]
      }
    }
  ]);
  await tick();
  const starts = events.filter((event) => event.type === "tool-start");
  assert.deepEqual(
    starts.map((event) => (event.type === "tool-start" ? event.intent : null)),
    ["Slide the title", "Build scene Intro"]
  );
  const results = events.filter((event) => event.type === "tool-result");
  assert.deepEqual(
    results.map((event) =>
      event.type === "tool-result" ? [event.status, event.isError, event.undoSteps] : null
    ),
    [
      ["declined", false, 0],
      ["declined", false, 0]
    ]
  );
});

test("native Claude Code spawns with MCP_TOOL_TIMEOUT so waiting for Apply cannot time out", () => {
  const calls: {
    command: string;
    options: { cwd?: string; env?: Record<string, string | undefined> };
  }[] = [];
  const spawn = ((
    command: string,
    _args: string[],
    options: { cwd?: string; env?: Record<string, string | undefined> }
  ) => {
    calls.push({ command, options });
    return new FakeChild() as never;
  }) as Spawn;
  const fakeFs: NativePrepFs = {
    mkdirSync() {},
    writeFileSync() {},
    chmodSync() {},
    renameSync() {}
  };
  const agent = createAgent(
    {
      schemaVersion: 1,
      extensionPath: "C:/ext",
      nativeClaude: "C:\\Users\\alice\\.local\\bin\\claude.exe",
      model: null
    },
    () => undefined,
    spawn,
    undefined,
    {
      isMcpHttpReady: () => true,
      readToken: () => "f".repeat(64),
      userDataDir: "C:\\Users\\alice\\AppData\\Roaming\\ae-motion-agent",
      fs: fakeFs
    }
  );
  agent.send("animate the title");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.command, "C:\\Users\\alice\\.local\\bin\\claude.exe");
  assert.equal(calls[0]!.options.env?.MCP_TOOL_TIMEOUT, String(NATIVE_MCP_TOOL_TIMEOUT_MS));
  assert.equal(calls[0]!.options.env?.MCP_TOOL_TIMEOUT, "7200000");
});

// --- The approval turn (approval.ts): open while a message runs, closed when it ends ---

// Force a clean slate: open and at once close a turn, which settles anything
// an earlier test left queued and clears the current turn.
const resetTurns = () => openApprovalTurn()();

test("the approval turn is open while a message runs and closed when it ends (WSL backend)", async () => {
  resetTurns();
  assert.equal(currentApprovalTurn(), null);
  const { agent, children } = harness();
  agent.send("first");
  assert.ok(currentApprovalTurn() !== null, "open while the message runs");
  children[0]!.emitLines([{ type: "result", subtype: "success", is_error: false }]);
  await tick();
  assert.equal(currentApprovalTurn(), null, "closed after the result event");
  // The idle process takes the next message; cancel closes the turn at once.
  agent.send("second");
  assert.ok(currentApprovalTurn() !== null);
  agent.cancel();
  assert.equal(currentApprovalTurn(), null, "closed at once on cancel");
  await tick();
  // The client process exiting (crash) closes the turn.
  agent.send("third");
  assert.ok(currentApprovalTurn() !== null);
  children[1]!.emit("close", 1);
  await tick();
  assert.equal(currentApprovalTurn(), null, "closed on client process exit");
  // A spawn error closes it too.
  agent.send("fourth");
  assert.ok(currentApprovalTurn() !== null);
  children[2]!.emit("error", new Error("boom"));
  await tick();
  assert.equal(currentApprovalTurn(), null, "closed on client process error");
  // dispose() closes it.
  agent.send("fifth");
  assert.ok(currentApprovalTurn() !== null);
  agent.dispose();
  assert.equal(currentApprovalTurn(), null, "closed on dispose");
});

test("the approval turn follows the native backend's message lifecycle", async () => {
  resetTurns();
  const children: FakeChild[] = [];
  const spawn = (() => {
    const child = new FakeChild();
    children.push(child);
    return child;
  }) as unknown as Spawn;
  const fakeFs: NativePrepFs = {
    mkdirSync() {},
    writeFileSync() {},
    chmodSync() {},
    renameSync() {}
  };
  const agent = createAgent(
    {
      schemaVersion: 1,
      extensionPath: "C:/ext",
      nativeClaude: "C:\\Users\\alice\\.local\\bin\\claude.exe",
      model: null
    },
    () => undefined,
    spawn,
    undefined,
    {
      isMcpHttpReady: () => true,
      readToken: () => "f".repeat(64),
      userDataDir: "C:\\Users\\alice\\AppData\\Roaming\\ae-motion-agent",
      fs: fakeFs
    }
  );
  agent.send("animate the title");
  assert.ok(currentApprovalTurn() !== null, "open while the message runs");
  children[0]!.emitLines([{ type: "result", subtype: "success", is_error: false }]);
  await tick();
  assert.equal(currentApprovalTurn(), null, "closed after the result event");
  agent.send("again");
  assert.ok(currentApprovalTurn() !== null);
  agent.cancel();
  assert.equal(currentApprovalTurn(), null, "closed at once on cancel");
  await tick();
  agent.send("third");
  assert.ok(currentApprovalTurn() !== null);
  agent.dispose();
  assert.equal(currentApprovalTurn(), null, "closed on dispose");
});

test("the approval turn follows the API backend's message lifecycle", async () => {
  resetTurns();
  const apiChildren: FakeChild[] = [];
  const apiSpawn: ApiSpawn = () => {
    const child = new FakeChild();
    apiChildren.push(child);
    return child as never;
  };
  const agent = createAgent(
    { schemaVersion: 1, extensionPath: "C:/ext", model: null },
    () => undefined,
    (() => new FakeChild()) as unknown as Spawn,
    apiSpawn
  );
  assert.equal(agent.backend, "api");
  agent.send("go");
  assert.ok(currentApprovalTurn() !== null, "open while the message runs");
  apiChildren[0]!.emitLines([{ type: "result", subtype: "success", is_error: false }]);
  await tick();
  assert.equal(currentApprovalTurn(), null, "closed after the result event");
  agent.send("next");
  assert.ok(currentApprovalTurn() !== null);
  agent.cancel();
  assert.equal(currentApprovalTurn(), null, "closed at once on cancel");
  await tick();
  agent.send("third");
  assert.ok(currentApprovalTurn() !== null);
  agent.dispose();
  assert.equal(currentApprovalTurn(), null, "closed on dispose");
});

// A minimal valid template file (checked against templateProblem): one
// setProperty over the targets. Variants add origin, expressions or approval.
const TEMPLATE_FILE = {
  template: 1,
  id: "pop-in",
  version: 1,
  name: "Pop in",
  category: "entrance",
  summary: "Grows past its size.",
  description: "A test template.",
  targets: { type: "any", min: 1, max: 3 },
  anchor: "in",
  params: [],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [
        {
          op: "setProperty",
          layer: "target",
          path: ["ADBE Transform Group", "ADBE Opacity"],
          value: 100
        }
      ]
    }
  ],
  status: "draft"
} as const;

test("the template wrappers list, read, approve, import, export and delete the user's own files", () => {
  const dir = mkdtempSync(join(tmpdir(), "runner-templates-"));
  const outside = mkdtempSync(join(tmpdir(), "runner-template-import-"));
  const paths = { dir };
  const write = (id: string, extra: Record<string, unknown> = {}) =>
    writeFileSync(join(dir, id + ".json"), JSON.stringify({ ...TEMPLATE_FILE, id, ...extra }));

  assert.deepEqual(readTemplates(paths), [], "an empty folder lists nothing");
  write("pop-in", { origin: { kind: "measured", layers: 3, comp: "Pricing" } });
  write("zeta", { name: "Zeta", status: "approved", approvedAt: "2026-12-30" });
  writeFileSync(join(dir, "broken.json"), "{ not json");
  write("with-expression", {
    steps: [
      {
        repeat: "targets",
        do: [
          {
            op: "setExpression",
            layer: "target",
            path: ["ADBE Transform Group", "ADBE Opacity"],
            expression: "time"
          }
        ]
      }
    ]
  });

  const listed = readTemplates(paths);
  assert.deepEqual(
    listed.map((entry) => entry.file),
    ["broken.json", "pop-in.json", "with-expression.json", "zeta.json"]
  );
  const popIn = listed.find((entry) => entry.id === "pop-in")!;
  assert.equal(popIn.status, "draft");
  assert.equal(popIn.problem, null);
  assert.deepEqual(popIn.origin, { kind: "measured", layers: 3, comp: "Pricing" });
  assert.equal(popIn.usesExpressions, false);
  assert.equal(listed.find((entry) => entry.id === "with-expression")!.usesExpressions, true);
  assert.equal(listed.find((entry) => entry.id === "zeta")!.status, "approved");
  const broken = listed.find((entry) => entry.file === "broken.json")!;
  assert.notEqual(broken.problem, null, "an unusable file is listed with its problem");

  // readTemplate reads one file fresh; a missing id gives null.
  assert.equal(readTemplate("pop-in", paths)?.name, "Pop in");
  assert.equal(readTemplate("missing", paths), null);

  // Approve writes the status and an ISO date; approving again changes nothing.
  approveTemplateFile("pop-in", paths);
  const approved = readTemplate("pop-in", paths)!;
  assert.equal(approved.status, "approved");
  assert.match(approved.approvedAt ?? "", /^\d{4}-\d{2}-\d{2}/);
  const again = readFileSync(join(dir, "pop-in.json"), "utf8");
  approveTemplateFile("pop-in", paths);
  assert.equal(readFileSync(join(dir, "pop-in.json"), "utf8"), again);
  assert.throws(() => approveTemplateFile("missing", paths), /no longer there/);

  // Import always lands as a draft, whatever the file says, with its origin.
  const sourcePath = join(outside, "whatever.json");
  writeFileSync(
    sourcePath,
    JSON.stringify({
      ...TEMPLATE_FILE,
      id: "imported-one",
      name: "Imported one",
      status: "approved",
      approvedAt: "2026-12-30"
    })
  );
  const imported = importTemplateFile(sourcePath, paths);
  assert.equal(imported.status, "draft");
  assert.deepEqual(imported.origin, { kind: "imported" });
  assert.equal(readTemplate("imported-one", paths)?.status, "draft");
  assert.throws(
    () => importTemplateFile(sourcePath, paths),
    /You already have a template called Imported one\./
  );
  const badPath = join(outside, "bad.json");
  writeFileSync(badPath, '{"nope": true}');
  assert.throws(
    () => importTemplateFile(badPath, paths),
    (error: unknown) =>
      error instanceof Error &&
      error.name === "TemplateLibraryError" &&
      error.message === "This file is not a template."
  );

  // Export writes a shareable draft: no origin, no approvedAt, draft status.
  const outPath = join(outside, "pop-in.json");
  exportTemplateFile("pop-in", outPath, paths);
  const exported = JSON.parse(readFileSync(outPath, "utf8")) as Record<string, unknown>;
  assert.equal(exported.id, "pop-in");
  assert.equal(exported.status, "draft");
  assert.equal("origin" in exported, false);
  assert.equal("approvedAt" in exported, false);

  // Delete removes the listed file; a second delete refuses.
  deleteTemplateFile("zeta.json", paths);
  assert.equal(readTemplate("zeta", paths), null);
  assert.throws(() => deleteTemplateFile("zeta.json", paths), /no longer there/);
});

test("wsl.exe is started by its full path, whatever PATH After Effects got", () => {
  assert.equal(wslExe({ SystemRoot: "D:\\Win" }), "D:\\Win\\System32\\wsl.exe");
  assert.equal(wslExe({}), "C:\\Windows\\System32\\wsl.exe");
});
