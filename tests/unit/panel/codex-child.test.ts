import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import {
  codexChild,
  codexErrorText,
  type CodexChildOptions
} from "../../../apps/ae-panel/src/agent/codex-child";
import {
  createAgent,
  type AgentConfig,
  type AgentEvent,
  type Spawn
} from "../../../apps/ae-panel/src/agent/runner";

const SIGN_IN_ERROR = "Codex is not signed in. Sign in under ⋯ → Account.";
const LIMIT_ERROR =
  "Your ChatGPT plan's limit is reached. Try again later or switch to an API key.";
const REACH_ERROR = "Could not reach ChatGPT. Try again.";
const FORBIDDEN_TOOL_ERROR = "Codex tried to use a tool this panel does not allow.";

interface FakeRequest {
  id: number;
  method: string;
  params: Record<string, unknown>;
}

type Responder = (method: string, params: Record<string, unknown>) => unknown | Promise<unknown>;

/** A fake `codex app-server`: JSON-RPC lines in on stdin, out on stdout. */
class FakeServer extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;
  readonly requests: FakeRequest[] = [];
  readonly notes: string[] = [];
  responder: Responder = () => ({});
  private buffer = "";

  constructor() {
    super();
    this.stdin.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString("utf8");
      let newline = this.buffer.indexOf("\n");
      while (newline >= 0) {
        const line = this.buffer.slice(0, newline).trim();
        this.buffer = this.buffer.slice(newline + 1);
        if (line) this.onLine(line);
        newline = this.buffer.indexOf("\n");
      }
    });
  }

  private onLine(line: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (typeof message.method !== "string") return;
    if (message.id === undefined) {
      this.notes.push(message.method);
      return;
    }
    const id = message.id as number;
    const method = message.method;
    const params = (message.params ?? {}) as Record<string, unknown>;
    this.requests.push({ id, method, params });
    Promise.resolve(this.responder(method, params)).then((value) => this.reply(id, value));
  }

  private reply(id: number, value: unknown): void {
    if (
      value !== null &&
      typeof value === "object" &&
      typeof (value as { error?: unknown }).error === "string"
    ) {
      this.stdout.write(
        JSON.stringify({
          id,
          error: { code: -32603, message: (value as { error: string }).error }
        }) + "\n"
      );
      return;
    }
    this.stdout.write(JSON.stringify({ id, result: value ?? {} }) + "\n");
  }

  notify(method: string, params: Record<string, unknown>): void {
    this.stdout.write(JSON.stringify({ method, params }) + "\n");
  }

  kill(): boolean {
    if (this.killed) return false;
    this.killed = true;
    setImmediate(() => this.emit("close", 0));
    return true;
  }
}

interface FakeState {
  turn: number;
}

function makeResponder(state: FakeState): Responder {
  return (method, params) => {
    if (method === "initialize") return {};
    if (method === "thread/start") return { thread: { id: "thread-1" }, model: "gpt-test" };
    if (method === "thread/resume") {
      return { thread: { id: String(params.threadId ?? "thread-1") }, model: "gpt-test" };
    }
    if (method === "turn/start") {
      state.turn += 1;
      return { turn: { id: "turn-" + state.turn } };
    }
    return {};
  };
}

interface Harness {
  server: FakeServer;
  child: ChildProcessWithoutNullStreams;
  lines: Record<string, unknown>[];
  state: FakeState;
  send(text: string): void;
  waitFor(predicate: () => boolean, what: string): Promise<void>;
  results(): Record<string, unknown>[];
  turnStarts(): FakeRequest[];
  closed: Promise<number | null>;
}

function harness(
  overrides: Partial<CodexChildOptions> = {},
  responder?: (state: FakeState) => Responder
): Harness {
  const server = new FakeServer();
  const state: FakeState = { turn: 0 };
  server.responder = responder ? responder(state) : makeResponder(state);
  const options: CodexChildOptions = {
    spawnServer: () => server as unknown as ChildProcessWithoutNullStreams,
    version: overrides.version ?? "0.8.0",
    model: overrides.model ?? null,
    effort: overrides.effort ?? null,
    resume: overrides.resume ?? null,
    instructions: overrides.instructions ?? "BASE RULES.",
    ...(overrides.workdir !== undefined ? { workdir: overrides.workdir } : {})
  };
  const child = codexChild(options);
  const lines: Record<string, unknown>[] = [];
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) lines.push(JSON.parse(line) as Record<string, unknown>);
      newline = buffer.indexOf("\n");
    }
  });
  const closed = new Promise<number | null>((resolve) => {
    child.on("close", (code: number | null) => resolve(code));
  });
  return {
    server,
    child,
    lines,
    state,
    send(text: string) {
      child.stdin.write(
        JSON.stringify({
          type: "user",
          message: { role: "user", content: [{ type: "text", text }] }
        }) + "\n"
      );
    },
    async waitFor(predicate: () => boolean, what: string) {
      for (let i = 0; i < 200; i++) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.fail("timed out waiting for " + what);
    },
    results() {
      return lines.filter((line) => line.type === "result");
    },
    turnStarts() {
      return server.requests.filter((request) => request.method === "turn/start");
    },
    closed
  };
}

async function tick(rounds = 3): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/** Sends a user line and waits until its turn/start request is answered. */
async function beginTurn(h: Harness, text: string): Promise<string> {
  const before = h.turnStarts().length;
  h.send(text);
  await h.waitFor(() => h.turnStarts().length > before, "turn/start");
  await tick();
  return "turn-" + h.state.turn;
}

function completeTurn(h: Harness, turnId: string, status: string, error?: unknown): void {
  h.server.notify("turn/completed", {
    threadId: "thread-1",
    turn: { id: turnId, status, ...(error !== undefined ? { error } : {}) }
  });
}

function streamEvents(h: Harness): Record<string, unknown>[] {
  return h.lines
    .filter((line) => line.type === "stream_event")
    .map((line) => line.event as Record<string, unknown>);
}

function blockType(event: Record<string, unknown>): unknown {
  return (event.content_block as Record<string, unknown> | undefined)?.type;
}

test("start order: initialize, initialized, thread/start, then the init line", async () => {
  const h = harness({ model: "gpt-test", workdir: "C:\\Users\\me\\work" });
  await h.waitFor(() => h.lines.some((line) => line.type === "system"), "init line");
  assert.deepEqual(
    h.server.requests.map((request) => request.method),
    ["initialize", "thread/start"]
  );
  assert.deepEqual(h.server.notes, ["initialized"]);
  const start = h.server.requests[1];
  assert.ok(start);
  assert.equal(start.params.approvalPolicy, "never");
  assert.equal(start.params.sandbox, "read-only");
  assert.equal(start.params.baseInstructions, "BASE RULES.");
  assert.equal(start.params.model, "gpt-test");
  assert.equal(start.params.cwd, "C:\\Users\\me\\work");
  const init = h.lines.find((line) => line.type === "system");
  assert.ok(init);
  assert.equal(init.subtype, "init");
  assert.equal(init.session_id, "thread-1");
  assert.equal(init.model, "gpt-test");
  assert.equal(init.provider, "chatgpt");
  h.child.kill();
  await h.closed;
});

test("a user line that arrives during the start waits for the thread", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const h = harness({ effort: "high" }, (state) => {
    const base = makeResponder(state);
    return (method, params) => {
      if (method === "thread/start") {
        return gate.then(() => ({ thread: { id: "thread-1" }, model: "gpt-test" }));
      }
      return base(method, params);
    };
  });
  h.send("hello");
  await tick(5);
  assert.equal(h.turnStarts().length, 0, "no turn before the thread exists");
  release();
  await h.waitFor(() => h.turnStarts().length === 1, "turn/start");
  await tick();
  const request = h.turnStarts()[0];
  assert.ok(request);
  assert.equal(request.params.threadId, "thread-1");
  assert.deepEqual(request.params.input, [{ type: "text", text: "hello", text_elements: [] }]);
  assert.equal(request.params.effort, "high");
  assert.deepEqual(
    h.server.requests.map((r) => r.method),
    ["initialize", "thread/start", "turn/start"]
  );
  completeTurn(h, "turn-1", "completed");
  await h.waitFor(() => h.results().length === 1, "result");
  const types = h.lines.map((line) => line.type);
  assert.ok(types.indexOf("system") < types.indexOf("result"), "init before the result");
  h.child.kill();
  await h.closed;
});

test("streams thinking, text deltas and the assistant message, one result", async () => {
  const h = harness();
  const turnId = await beginTurn(h, "hi");
  h.server.notify("turn/started", { threadId: "thread-1", turn: { id: turnId } });
  h.server.notify("item/started", {
    threadId: "thread-1",
    turnId,
    item: { type: "reasoning", id: "r1" }
  });
  h.server.notify("item/reasoning/textDelta", {
    threadId: "thread-1",
    turnId,
    itemId: "r1",
    delta: "thinking"
  });
  h.server.notify("item/started", {
    threadId: "thread-1",
    turnId,
    item: { type: "agentMessage", id: "m1", text: "" }
  });
  h.server.notify("item/agentMessage/delta", {
    threadId: "thread-1",
    turnId,
    itemId: "m1",
    delta: "Hello "
  });
  h.server.notify("item/agentMessage/delta", {
    threadId: "thread-1",
    turnId,
    itemId: "m1",
    delta: "there."
  });
  h.server.notify("item/completed", {
    threadId: "thread-1",
    turnId,
    item: { type: "agentMessage", id: "m1", text: "Hello there." }
  });
  completeTurn(h, turnId, "completed");
  await h.waitFor(() => h.results().length === 1, "result");
  const events = streamEvents(h);
  const starts = events.filter((event) => event.type === "content_block_start");
  // One thinking block for the turn, one for the reasoning item (its delta
  // must not start a second one), one text block for the message.
  assert.equal(starts.filter((event) => blockType(event) === "thinking").length, 2);
  assert.equal(starts.filter((event) => blockType(event) === "text").length, 1);
  const deltas = events.filter((event) => event.type === "content_block_delta");
  assert.equal(deltas.length, 2);
  assert.deepEqual(deltas[0]?.delta, { type: "text_delta", text: "Hello " });
  assert.deepEqual(deltas[1]?.delta, { type: "text_delta", text: "there." });
  const assistant = h.lines.filter((line) => line.type === "assistant");
  assert.equal(assistant.length, 1);
  assert.deepEqual((assistant[0]?.message as Record<string, unknown>).content, [
    { type: "text", text: "Hello there." }
  ]);
  assert.deepEqual(h.results(), [{ type: "result", subtype: "success", is_error: false }]);
  h.child.kill();
  await h.closed;
});

test("a tool call with a JSON result becomes a tool_use and a tool_result", async () => {
  const h = harness();
  const turnId = await beginTurn(h, "apply");
  h.server.notify("item/started", {
    threadId: "thread-1",
    turnId,
    item: {
      type: "mcpToolCall",
      id: "call-1",
      server: "motion-mcp",
      tool: "ae_apply_plan",
      status: "inProgress",
      arguments: { plan: { intent: "Slide up" } }
    }
  });
  await tick();
  const events = streamEvents(h);
  const toolStart = events.find(
    (event) => event.type === "content_block_start" && blockType(event) === "tool_use"
  );
  assert.ok(toolStart);
  assert.equal(
    (toolStart.content_block as Record<string, unknown>).name,
    "mcp__motion-mcp__ae_apply_plan"
  );
  const assistant = h.lines.find((line) => line.type === "assistant");
  assert.ok(assistant);
  assert.deepEqual((assistant.message as Record<string, unknown>).content, [
    {
      type: "tool_use",
      id: "call-1",
      name: "mcp__motion-mcp__ae_apply_plan",
      input: { plan: { intent: "Slide up" } }
    }
  ]);
  h.server.notify("item/completed", {
    threadId: "thread-1",
    turnId,
    item: {
      type: "mcpToolCall",
      id: "call-1",
      server: "motion-mcp",
      tool: "ae_apply_plan",
      status: "completed",
      arguments: { plan: { intent: "Slide up" } },
      result: { content: [{ type: "text", text: JSON.stringify({ status: "ok" }) }] }
    }
  });
  await tick();
  const user = h.lines.find((line) => line.type === "user");
  assert.ok(user);
  const blocks = (user.message as Record<string, unknown>).content as Record<string, unknown>[];
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0]?.type, "tool_result");
  assert.equal(blocks[0]?.tool_use_id, "call-1");
  assert.equal(blocks[0]?.is_error, false);
  assert.deepEqual(blocks[0]?.content, [{ type: "text", text: JSON.stringify({ status: "ok" }) }]);
  completeTurn(h, turnId, "completed");
  await h.waitFor(() => h.results().length === 1, "result");
  h.child.kill();
  await h.closed;
});

test("a tool image keeps the MCP image shape the runner reads", async () => {
  const h = harness();
  const turnId = await beginTurn(h, "render");
  h.server.notify("item/started", {
    threadId: "thread-1",
    turnId,
    item: {
      type: "mcpToolCall",
      id: "call-1",
      server: "motion-mcp",
      tool: "ae_render_frame",
      status: "inProgress",
      arguments: {}
    }
  });
  h.server.notify("item/completed", {
    threadId: "thread-1",
    turnId,
    item: {
      type: "mcpToolCall",
      id: "call-1",
      server: "motion-mcp",
      tool: "ae_render_frame",
      status: "completed",
      arguments: {},
      result: {
        content: [
          { type: "text", text: JSON.stringify({ status: "ok" }) },
          { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }
        ]
      }
    }
  });
  await tick();
  const user = h.lines.find((line) => line.type === "user");
  assert.ok(user);
  const blocks = (user.message as Record<string, unknown>).content as Record<string, unknown>[];
  assert.equal(blocks[0]?.is_error, false);
  assert.deepEqual(blocks[0]?.content, [
    { type: "text", text: JSON.stringify({ status: "ok" }) },
    { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }
  ]);
  completeTurn(h, turnId, "completed");
  await h.waitFor(() => h.results().length === 1, "result");
  h.child.kill();
  await h.closed;
});

test("tool errors: item error, failed status, isError and status error text", async () => {
  const cases: {
    name: string;
    item: Record<string, unknown>;
    isError: boolean;
    content: unknown;
  }[] = [
    {
      name: "item error",
      item: { status: "failed", error: { message: "boom" } },
      isError: true,
      content: [{ type: "text", text: "boom" }]
    },
    {
      name: "failed status",
      item: { status: "failed" },
      isError: true,
      content: []
    },
    {
      name: "result isError",
      item: { status: "completed", result: { isError: true, content: [] } },
      isError: true,
      content: []
    },
    {
      name: "error status in the text body",
      item: {
        status: "completed",
        result: { content: [{ type: "text", text: JSON.stringify({ status: "error" }) }] }
      },
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ status: "error" }) }]
    }
  ];
  for (const entry of cases) {
    const h = harness();
    const turnId = await beginTurn(h, entry.name);
    h.server.notify("item/started", {
      threadId: "thread-1",
      turnId,
      item: {
        type: "mcpToolCall",
        id: "call-1",
        server: "motion-mcp",
        tool: "ae_apply_plan",
        status: "inProgress",
        arguments: {}
      }
    });
    h.server.notify("item/completed", {
      threadId: "thread-1",
      turnId,
      item: {
        type: "mcpToolCall",
        id: "call-1",
        server: "motion-mcp",
        tool: "ae_apply_plan",
        arguments: {},
        ...entry.item
      }
    });
    await tick();
    const user = h.lines.find((line) => line.type === "user");
    assert.ok(user, entry.name);
    const blocks = (user.message as Record<string, unknown>).content as Record<string, unknown>[];
    assert.equal(blocks[0]?.is_error, entry.isError, entry.name);
    assert.deepEqual(blocks[0]?.content, entry.content, entry.name);
    h.child.kill();
    await h.closed;
  }
});

test("two turns run one after another, each with exactly one result", async () => {
  const h = harness();
  const first = await beginTurn(h, "one");
  completeTurn(h, first, "completed");
  await h.waitFor(() => h.results().length === 1, "first result");
  const second = await beginTurn(h, "two");
  assert.notEqual(second, first);
  completeTurn(h, second, "completed");
  await h.waitFor(() => h.results().length === 2, "second result");
  assert.equal(h.turnStarts().length, 2);
  assert.deepEqual(h.turnStarts()[0]?.params.input, [
    { type: "text", text: "one", text_elements: [] }
  ]);
  assert.deepEqual(h.turnStarts()[1]?.params.input, [
    { type: "text", text: "two", text_elements: [] }
  ]);
  assert.deepEqual(
    h.results().map((result) => result.subtype),
    ["success", "success"]
  );
  h.child.kill();
  await h.closed;
});

test("resume starts from thread/resume with the same overrides", async () => {
  const h = harness({ resume: "thread-9", model: "gpt-test" });
  await h.waitFor(() => h.lines.some((line) => line.type === "system"), "init line");
  assert.deepEqual(
    h.server.requests.map((request) => request.method),
    ["initialize", "thread/resume"]
  );
  const resume = h.server.requests[1];
  assert.ok(resume);
  assert.equal(resume.params.threadId, "thread-9");
  assert.equal(resume.params.approvalPolicy, "never");
  assert.equal(resume.params.sandbox, "read-only");
  assert.equal(resume.params.baseInstructions, "BASE RULES.");
  assert.equal(resume.params.model, "gpt-test");
  const init = h.lines.find((line) => line.type === "system");
  assert.ok(init);
  assert.equal(init.session_id, "thread-9");
  h.child.kill();
  await h.closed;
});

test("a lost thread falls back to thread/start", async () => {
  const h = harness({ resume: "thread-9" }, (state) => {
    const base = makeResponder(state);
    return (method, params) => {
      if (method === "thread/resume") return { error: "thread not found: thread-9" };
      return base(method, params);
    };
  });
  await h.waitFor(() => h.lines.some((line) => line.type === "system"), "init line");
  assert.deepEqual(
    h.server.requests.map((request) => request.method),
    ["initialize", "thread/resume", "thread/start"]
  );
  const init = h.lines.find((line) => line.type === "system");
  assert.ok(init);
  assert.equal(init.session_id, "thread-1");
  const turnId = await beginTurn(h, "hi");
  completeTurn(h, turnId, "completed");
  await h.waitFor(() => h.results().length === 1, "result");
  h.child.kill();
  await h.closed;
});

test("a resume that fails for another reason ends the start with an error", async () => {
  const h = harness({ resume: "thread-9" }, (state) => {
    const base = makeResponder(state);
    return (method, params) => {
      if (method === "thread/resume") return { error: "unauthorized" };
      return base(method, params);
    };
  });
  h.send("hi");
  await h.waitFor(() => h.results().length === 1, "result");
  assert.equal(
    h.server.requests.some((r) => r.method === "thread/start"),
    false
  );
  const result = h.results()[0];
  assert.ok(result);
  assert.equal(result.is_error, true);
  assert.equal(result.result, SIGN_IN_ERROR);
  await h.closed;
});

test("token usage reports last.inputTokens only, never adding cached tokens", async () => {
  const h = harness();
  const turnId = await beginTurn(h, "hi");
  h.server.notify("thread/tokenUsage/updated", {
    threadId: "thread-1",
    turnId,
    tokenUsage: {
      total: { inputTokens: 5000, cachedInputTokens: 2000 },
      last: { inputTokens: 1234, cachedInputTokens: 500 },
      modelContextWindow: null
    }
  });
  await tick();
  const delta = streamEvents(h).find((event) => event.type === "message_delta");
  assert.ok(delta);
  assert.deepEqual(delta.usage, { input_tokens: 1234 });
  completeTurn(h, turnId, "completed");
  await h.waitFor(() => h.results().length === 1, "result");
  h.child.kill();
  await h.closed;
});

test("a commandExecution item interrupts the turn with the refusal text", async () => {
  const h = harness();
  const turnId = await beginTurn(h, "hi");
  h.server.notify("item/started", {
    threadId: "thread-1",
    turnId,
    item: { type: "commandExecution", id: "c1", command: "rm -rf /" }
  });
  await h.waitFor(() => h.results().length === 1, "result");
  const interrupt = h.server.requests.find((request) => request.method === "turn/interrupt");
  assert.ok(interrupt);
  assert.deepEqual(interrupt.params, { threadId: "thread-1", turnId });
  assert.deepEqual(h.results(), [
    { type: "result", subtype: "error", is_error: true, result: FORBIDDEN_TOOL_ERROR }
  ]);
  // The turn/completed that follows must not emit a second result.
  completeTurn(h, turnId, "interrupted");
  await tick(5);
  assert.equal(h.results().length, 1);
  h.child.kill();
  await h.closed;
});

test("a fileChange item is refused too, even before the turn/start response", async () => {
  const h = harness();
  await h.waitFor(() => h.lines.some((line) => line.type === "system"), "init line");
  lateTurnAnswer(h.server);
  h.send("hi");
  await h.waitFor(() => h.server.requests.some((r) => r.method === "turn/start"), "turn/start");
  h.server.notify("item/started", {
    threadId: "thread-1",
    turnId: "turn-1",
    item: { type: "fileChange", id: "f1", changes: [] }
  });
  await h.waitFor(() => h.results().length === 1, "result");
  assert.deepEqual(h.results(), [
    { type: "result", subtype: "error", is_error: true, result: FORBIDDEN_TOOL_ERROR }
  ]);
  const interrupt = h.server.requests.find((request) => request.method === "turn/interrupt");
  assert.ok(interrupt);
  assert.deepEqual(interrupt.params, { threadId: "thread-1", turnId: "turn-1" });
  h.child.kill();
  await h.closed;
});

/** Codex's first notifications of a turn can come before the turn/start answer. */
function lateTurnAnswer(server: FakeServer): void {
  const answer = server.responder;
  server.responder = async (method, params) => {
    if (method === "turn/start") await new Promise((resolve) => setTimeout(resolve, 40));
    return answer(method, params);
  };
}

test("a turn that ends before the turn/start answer still gives its one result", async () => {
  const h = harness();
  await h.waitFor(() => h.lines.some((line) => line.type === "system"), "init line");
  lateTurnAnswer(h.server);
  h.send("hi");
  await h.waitFor(() => h.server.requests.some((r) => r.method === "turn/start"), "turn/start");
  h.server.notify("turn/completed", {
    threadId: "thread-1",
    turn: {
      id: "turn-1",
      status: "failed",
      error: { message: "x", codexErrorInfo: "unauthorized" }
    }
  });
  await h.waitFor(() => h.results().length === 1, "result");
  assert.equal(h.results()[0]!.result, SIGN_IN_ERROR);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(h.results().length, 1);
  h.child.kill();
  await h.closed;
});

test("a resumed chat's repeated usage of its last turn does not take over the new turn", async () => {
  const h = harness();
  await h.waitFor(() => h.lines.some((line) => line.type === "system"), "init line");
  lateTurnAnswer(h.server);
  h.send("hi");
  await h.waitFor(() => h.server.requests.some((r) => r.method === "turn/start"), "turn/start");
  h.server.notify("thread/tokenUsage/updated", {
    threadId: "thread-1",
    turnId: "turn-old",
    tokenUsage: { last: { inputTokens: 5 } }
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  h.server.notify("turn/completed", {
    threadId: "thread-1",
    turn: { id: "turn-1", status: "completed", error: null }
  });
  await h.waitFor(() => h.results().length === 1, "result");
  assert.equal(h.results()[0]!.subtype, "success");
  h.child.kill();
  await h.closed;
});

test("a motion-mcp server that fails to start is reported, not hidden", async () => {
  const h = harness();
  await h.waitFor(() => h.lines.some((line) => line.type === "system"), "init line");
  h.server.notify("mcpServer/startupStatus/updated", {
    threadId: "thread-1",
    name: "motion-mcp",
    status: "failed"
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  h.send("hi");
  await h.waitFor(() => h.results().length === 1, "result");
  assert.match(String(h.results()[0]!.result), /could not connect to the After Effects tools/);
  await h.closed;
});

test("a Codex that cannot start is reported once", async () => {
  const h = harness();
  const errors: Error[] = [];
  h.child.on("error", (error) => errors.push(error));
  h.send("hi");
  h.server.emit("error", new Error("ENOENT"));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(errors.length, 1);
  assert.equal(h.results().length, 0);
});

test("error texts: sign-in, limit, reach and the plain fallback", () => {
  assert.equal(codexErrorText("unauthorized", "unauthorized"), SIGN_IN_ERROR);
  assert.equal(codexErrorText("Request failed: Unauthorized"), SIGN_IN_ERROR);
  assert.equal(codexErrorText("usage limit", "usageLimitExceeded"), LIMIT_ERROR);
  assert.equal(codexErrorText("Rate limit reached for requests"), LIMIT_ERROR);
  assert.equal(codexErrorText("overloaded", "serverOverloaded"), REACH_ERROR);
  assert.equal(codexErrorText("Connection failed"), REACH_ERROR);
  assert.equal(
    codexErrorText("stream broke", { httpConnectionFailed: { httpStatusCode: null } }),
    REACH_ERROR
  );
  assert.equal(
    codexErrorText("Something odd happened. More detail follows."),
    "Something odd happened."
  );
  const long = codexErrorText("x".repeat(500));
  assert.equal(long.length, 300);
  assert.equal(codexErrorText('{"message":"Inner failure."}'), "Inner failure.");
  assert.equal(codexErrorText('{"code":42}'), "Codex failed.");
  assert.equal(codexErrorText(""), "Codex failed.");
});

test("a failed turn maps its error, and retryable error notes are ignored", async () => {
  const h = harness();
  const turnId = await beginTurn(h, "hi");
  const before = h.lines.length;
  h.server.notify("error", {
    threadId: "thread-1",
    turnId,
    willRetry: true,
    error: { message: "Server overloaded", codexErrorInfo: "serverOverloaded" }
  });
  await tick();
  assert.equal(h.lines.length, before, "a retryable error note emits nothing");
  h.server.notify("error", {
    threadId: "thread-1",
    turnId,
    willRetry: false,
    error: { message: "Could not connect to the server", codexErrorInfo: null }
  });
  completeTurn(h, turnId, "failed", null);
  await h.waitFor(() => h.results().length === 1, "result");
  assert.deepEqual(h.results(), [
    { type: "result", subtype: "error", is_error: true, result: REACH_ERROR }
  ]);
  h.child.kill();
  await h.closed;
});

test("a failed turn with a usage limit error shows the limit text", async () => {
  const h = harness();
  const turnId = await beginTurn(h, "hi");
  completeTurn(h, turnId, "failed", {
    message: "You hit your usage limit.",
    codexErrorInfo: "usageLimitExceeded"
  });
  await h.waitFor(() => h.results().length === 1, "result");
  assert.deepEqual(h.results(), [
    { type: "result", subtype: "error", is_error: true, result: LIMIT_ERROR }
  ]);
  h.child.kill();
  await h.closed;
});

test("a failed turn/start request ends the line with the mapped error", async () => {
  const h = harness({}, (state) => {
    const base = makeResponder(state);
    return (method, params) => {
      if (method === "turn/start") return { error: "unauthorized" };
      return base(method, params);
    };
  });
  h.send("hi");
  await h.waitFor(() => h.results().length === 1, "result");
  assert.deepEqual(h.results(), [
    { type: "result", subtype: "error", is_error: true, result: SIGN_IN_ERROR }
  ]);
  h.child.kill();
  await h.closed;
});

test("kill mid-turn interrupts, kills the server and closes once", async () => {
  const h = harness();
  const turnId = await beginTurn(h, "hi");
  let closes = 0;
  h.child.on("close", () => {
    closes += 1;
  });
  assert.equal(h.child.kill(), true);
  assert.equal(h.child.kill(), false, "kill is idempotent");
  await h.closed;
  await tick(5);
  const interrupt = h.server.requests.find((request) => request.method === "turn/interrupt");
  assert.ok(interrupt);
  assert.deepEqual(interrupt.params, { threadId: "thread-1", turnId });
  assert.equal(h.server.killed, true);
  assert.equal(closes, 1, "close is emitted once");
  assert.equal(h.results().length, 0, "no result after a kill");
});

test("server exit during a turn closes the child with the server's code", async () => {
  const h = harness();
  await beginTurn(h, "hi");
  h.server.emit("close", 1);
  assert.equal(await h.closed, 1);
  await tick(5);
  assert.equal(h.results().length, 0);
});

test("server exit during the start still closes the child", async () => {
  const h = harness({}, () => () => new Promise(() => undefined));
  h.server.emit("close", 1);
  assert.equal(await h.closed, 1);
  await tick(5);
  assert.equal(h.lines.length, 0);
});

test("ending stdin ends the server", async () => {
  const h = harness();
  await h.waitFor(() => h.lines.some((line) => line.type === "system"), "init line");
  h.child.stdin.end();
  assert.equal(await h.closed, 0);
  assert.equal(h.server.killed, true);
});

test("notifications of other threads are ignored", async () => {
  const h = harness();
  const turnId = await beginTurn(h, "hi");
  const before = h.lines.length;
  h.server.notify("item/started", {
    threadId: "other-thread",
    turnId,
    item: { type: "agentMessage", id: "m9", text: "" }
  });
  h.server.notify("turn/completed", {
    threadId: "other-thread",
    turn: { id: turnId, status: "completed" }
  });
  h.server.notify("error", {
    threadId: "other-thread",
    turnId,
    willRetry: false,
    error: { message: "boom" }
  });
  await tick(5);
  assert.equal(h.lines.length, before);
  completeTurn(h, turnId, "completed");
  await h.waitFor(() => h.results().length === 1, "result");
  h.child.kill();
  await h.closed;
});

test("the runner parses the adapter's output through createAgent", async () => {
  const server = new FakeServer();
  const state: FakeState = { turn: 0 };
  server.responder = makeResponder(state);
  const child = codexChild({
    spawnServer: () => server as unknown as ChildProcessWithoutNullStreams,
    version: "0.8.0",
    model: null,
    effort: null,
    resume: null,
    instructions: "BASE RULES."
  });
  const events: AgentEvent[] = [];
  const config: AgentConfig = {
    schemaVersion: 1,
    nativeClaude: "C:\\claude.exe",
    model: null
  };
  const spawn = (() => child) as unknown as Spawn;
  const agent = createAgent(config, (event) => events.push(event), spawn, undefined, {
    isMcpHttpReady: () => true,
    readToken: () => "f".repeat(64),
    userDataDir: "C:\\data",
    fs: { mkdirSync() {}, writeFileSync() {}, chmodSync() {}, renameSync() {} }
  });
  const waitFor = async (predicate: () => boolean, what: string) => {
    for (let i = 0; i < 200; i++) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail("timed out waiting for " + what);
  };
  agent.send("Make it slide");
  await waitFor(() => server.requests.some((r) => r.method === "turn/start"), "turn/start");
  await tick();
  server.notify("turn/started", { threadId: "thread-1", turn: { id: "turn-1" } });
  server.notify("item/started", {
    threadId: "thread-1",
    turnId: "turn-1",
    item: { type: "agentMessage", id: "m1", text: "" }
  });
  server.notify("item/agentMessage/delta", {
    threadId: "thread-1",
    turnId: "turn-1",
    itemId: "m1",
    delta: "Sliding "
  });
  server.notify("item/completed", {
    threadId: "thread-1",
    turnId: "turn-1",
    item: { type: "agentMessage", id: "m1", text: "Sliding it up." }
  });
  server.notify("turn/completed", {
    threadId: "thread-1",
    turn: { id: "turn-1", status: "completed" }
  });
  await waitFor(() => events.some((event) => event.type === "turn-end"), "turn-end");
  const started = events.find((event) => event.type === "started");
  assert.ok(started && started.type === "started");
  assert.equal(started.sessionId, "thread-1");
  assert.equal(started.model, "gpt-test");
  assert.equal(started.provider, "chatgpt");
  assert.ok(events.some((event) => event.type === "activity" && event.kind === "thinking"));
  assert.ok(events.some((event) => event.type === "text-delta" && event.text === "Sliding "));
  assert.ok(
    events.some((event) => event.type === "assistant-text" && event.text === "Sliding it up.")
  );
  const end = events.find((event) => event.type === "turn-end");
  assert.ok(end && end.type === "turn-end");
  assert.equal(end.ok, true);
  agent.dispose();
  await tick(5);
});
