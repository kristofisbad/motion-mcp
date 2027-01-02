import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAuditLog } from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { ASK_COMP_SETTINGS_TOOL, InPanelChild } from "../../../apps/ae-panel/src/agent/api-host";
import {
  createAnthropicApi,
  type MessagesApi
} from "../../../apps/ae-panel/src/agent/api-anthropic";
import { createAgent, type AgentEvent } from "../../../apps/ae-panel/src/agent/runner";
import { serializeKeyFile } from "../../../scripts/lib/api-providers.mjs";
import { FakeAe } from "../../fake-ae/fake-ae";

const FAKE_KEY = "sk-FAKEINPANELKEY0123456789abcdef";

function sse(events: (Record<string, unknown> | string)[]): string {
  return (
    events.map((ev) => (typeof ev === "string" ? ev : "data: " + JSON.stringify(ev))).join("\n\n") +
    "\n\n"
  );
}

function sseResponse(body: string): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(body));
      controller.close();
    }
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" }
  });
}

function makeTempEnv() {
  const root = mkdtempSync(join(tmpdir(), "ae-inpanel-"));
  const keyFile = join(root, "api-key.json");
  const sessionsDir = join(root, "sessions");
  const auditDir = join(root, "audit");
  writeFileSync(
    keyFile,
    serializeKeyFile({
      provider: "mistral",
      key: FAKE_KEY,
      model: "mistral-large-latest"
    })
  );
  return {
    root,
    keyFile,
    sessionsDir,
    auditDir,
    cleanup: () => rmSync(root, { recursive: true, force: true })
  };
}

async function createFakeAeHost(auditDir: string, auditId: string) {
  const ae = new FakeAe();
  const audit = createAuditLog(auditDir, auditId);
  const server = createAeMcpServer(ae, {
    audit: audit.write,
    templatePaths: { dir: "/nonexistent/templates" }
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const mcp = new Client({ name: "test-inpanel", version: "1" });
  await mcp.connect(clientSide);
  const listed = await mcp.listTools();
  return {
    host: {
      tools: listed.tools.map((tool) => ({
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        inputSchema: tool.inputSchema as Record<string, unknown>
      })),
      instructions: mcp.getInstructions() ?? "",
      async call(name: string, input: Record<string, unknown>) {
        const reply = await mcp.callTool({ name, arguments: input });
        return {
          content: Array.isArray(reply.content) ? (reply.content as unknown[]) : [],
          isError: reply.isError === true
        };
      }
    },
    async close() {
      await Promise.allSettled([mcp.close(), server.close()]);
    }
  };
}

test("InPanelChild routes user lines through MCP tools and emits stream-json without leaking the key", async () => {
  const env = makeTempEnv();
  try {
    const turn1 = sse([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call_1",
                  type: "function",
                  function: { name: "ae_status", arguments: "{}" }
                }
              ]
            },
            finish_reason: "tool_calls"
          }
        ]
      },
      "data: [DONE]"
    ]);
    const turn2 = sse([
      { choices: [{ delta: { content: "AE is connected." }, finish_reason: "stop" }] },
      { usage: { prompt_tokens: 420, completion_tokens: 12 }, choices: [] },
      "data: [DONE]"
    ]);
    const responses = [turn1, turn2];
    const fakeFetch = (async () => sseResponse(responses.shift()!)) as typeof globalThis.fetch;

    const events: AgentEvent[] = [];
    const rawLines: string[] = [];
    const spawnCalls: string[] = [];
    let activeChild: InPanelChild | null = null;

    const agent = createAgent(
      { schemaVersion: 1, model: null, backend: "api" },
      (ev) => events.push(ev),
      ((cmd: string) => {
        spawnCalls.push(cmd);
        throw new Error("should not spawn Claude Code");
      }) as never,
      (opts) => {
        activeChild = new InPanelChild({
          keyFile: env.keyFile,
          tokenSupplier: () => "unused",
          sessionsDir: env.sessionsDir,
          auditDir: env.auditDir,
          model: opts.model,
          effort: opts.effort,
          resume: opts.resume,
          fetch: fakeFetch,
          createHost: createFakeAeHost
        });
        activeChild.stdout.on("data", (chunk: Buffer | string) => rawLines.push(String(chunk)));
        return activeChild as never;
      }
    );

    const turnDone = new Promise<void>((resolve) => {
      const check = () => {
        if (events.some((e) => e.type === "turn-end")) resolve();
        else setTimeout(check, 5);
      };
      check();
    });

    agent.send("check status");
    await turnDone;

    assert.equal(spawnCalls.length, 0, "API backend never spawns Claude Code");
    assert.equal(agent.busy, false);
    assert.ok(agent.sessionId);
    assert.ok(events.some((e) => e.type === "started" && e.provider === "mistral"));
    assert.ok(events.some((e) => e.type === "tool-start" && e.name === "ae_status"));
    assert.ok(events.some((e) => e.type === "tool-result" && e.name === "ae_status" && !e.isError));
    assert.ok(events.some((e) => e.type === "assistant-text" && e.text === "AE is connected."));
    assert.ok(events.some((e) => e.type === "usage" && e.context === 420));
    assert.deepEqual(
      events.find((e) => e.type === "turn-end"),
      { type: "turn-end", ok: true, error: null }
    );

    // Key must not appear in emitted lines, session files or audit logs.
    assert.equal(rawLines.join("").includes(FAKE_KEY), false);
    const sessionFiles = readdirSync(env.sessionsDir).filter((f) => f.endsWith(".json"));
    assert.equal(sessionFiles.length, 1);
    assert.equal(
      readFileSync(join(env.sessionsDir, sessionFiles[0]!), "utf8").includes(FAKE_KEY),
      false
    );
    const auditFiles = readdirSync(env.auditDir).filter((f) => f.endsWith(".jsonl"));
    assert.ok(auditFiles.length >= 1);
    for (const file of auditFiles) {
      assert.equal(readFileSync(join(env.auditDir, file), "utf8").includes(FAKE_KEY), false);
    }

    agent.dispose();
  } finally {
    env.cleanup();
  }
});

test("InPanelChild kill() during a model request aborts fetch, runs no tool call and emits close", async () => {
  const env = makeTempEnv();
  try {
    let fetchAborted = false;
    let toolCalls = 0;
    let fetchStarted!: () => void;
    const waitForFetch = new Promise<void>((resolve) => {
      fetchStarted = resolve;
    });

    const fakeFetch = ((_url: unknown, init?: RequestInit) => {
      fetchStarted();
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          fetchAborted = true;
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    }) as typeof globalThis.fetch;

    const child = new InPanelChild({
      keyFile: env.keyFile,
      tokenSupplier: () => "unused",
      sessionsDir: env.sessionsDir,
      auditDir: env.auditDir,
      model: null,
      effort: null,
      resume: null,
      fetch: fakeFetch,
      createHost: async () => ({
        host: {
          tools: [{ name: "ae_status", description: "Status", inputSchema: { type: "object" } }],
          instructions: "",
          async call() {
            toolCalls++;
            return { content: [{ type: "text", text: "ok" }], isError: false };
          }
        },
        async close() {}
      })
    });

    const closed = new Promise<number | null>((resolve) => {
      child.on("close", (code: number | null) => resolve(code));
    });

    child.stdin.write(
      JSON.stringify({
        type: "user",
        message: { role: "user", content: [{ type: "text", text: "do something" }] }
      }) + "\n"
    );

    await waitForFetch;
    assert.equal(child.kill(), true);
    assert.equal(child.killed, true);
    const code = await closed;
    assert.equal(code, null);
    assert.equal(fetchAborted, true);
    assert.equal(toolCalls, 0);

    // History was saved consistently before close.
    const sessionFiles = readdirSync(env.sessionsDir).filter((f) => f.endsWith(".json"));
    assert.equal(sessionFiles.length, 1);
    const stored = JSON.parse(readFileSync(join(env.sessionsDir, sessionFiles[0]!), "utf8"));
    assert.equal(stored.messages.length, 1);
    assert.equal(stored.messages[0].role, "user");
  } finally {
    env.cleanup();
  }
});

test("InPanelChild kill() during a tool call runs no further tool call or model request", async () => {
  const env = makeTempEnv();
  try {
    let fetchCount = 0;
    let toolCalls = 0;
    let toolStarted!: () => void;
    let releaseTool!: () => void;
    const waitForTool = new Promise<void>((resolve) => {
      toolStarted = resolve;
    });
    const toolGate = new Promise<void>((resolve) => {
      releaseTool = resolve;
    });

    const twoCalls = sse([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call_1",
                  type: "function",
                  function: { name: "ae_status", arguments: "{}" }
                },
                {
                  index: 1,
                  id: "call_2",
                  type: "function",
                  function: { name: "ae_status", arguments: "{}" }
                }
              ]
            },
            finish_reason: "tool_calls"
          }
        ]
      },
      "data: [DONE]"
    ]);

    const fakeFetch = (async () => {
      fetchCount++;
      return sseResponse(twoCalls);
    }) as typeof globalThis.fetch;

    const child = new InPanelChild({
      keyFile: env.keyFile,
      tokenSupplier: () => "unused",
      sessionsDir: env.sessionsDir,
      auditDir: env.auditDir,
      model: null,
      effort: null,
      resume: null,
      fetch: fakeFetch,
      createHost: async () => ({
        host: {
          tools: [{ name: "ae_status", description: "Status", inputSchema: { type: "object" } }],
          instructions: "",
          async call() {
            toolCalls++;
            toolStarted();
            await toolGate;
            return { content: [{ type: "text", text: "ok" }], isError: false };
          }
        },
        async close() {}
      })
    });

    const closed = new Promise<number | null>((resolve) => {
      child.on("close", (code: number | null) => resolve(code));
    });

    child.stdin.write(
      JSON.stringify({
        type: "user",
        message: { role: "user", content: [{ type: "text", text: "run tools" }] }
      }) + "\n"
    );

    await waitForTool;
    child.kill();
    const code = await closed;
    releaseTool();
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(code, null);
    assert.equal(toolCalls, 1, "second tool call never runs");
    assert.equal(fetchCount, 1, "no second model request runs");

    // History is repaired and saved consistently.
    const sessionFiles = readdirSync(env.sessionsDir).filter((f) => f.endsWith(".json"));
    assert.equal(sessionFiles.length, 1);
    const stored = JSON.parse(readFileSync(join(env.sessionsDir, sessionFiles[0]!), "utf8"));
    assert.equal(stored.messages.at(-1).role, "user");
    assert.equal(stored.messages.at(-1).content[0].type, "tool_result");
    assert.equal(stored.messages.at(-1).content[0].is_error, true);
  } finally {
    env.cleanup();
  }
});

test("InPanelChild kill() aborts an Anthropic SDK stream", async () => {
  const env = makeTempEnv();
  try {
    let aborted = false;
    let streamStarted!: () => void;
    const waitForStream = new Promise<void>((resolve) => {
      streamStarted = resolve;
    });

    const fakeMessages: MessagesApi = {
      stream(_params, opts) {
        streamStarted();
        return {
          abort() {
            aborted = true;
          },
          async *[Symbol.asyncIterator]() {
            await new Promise<void>((_resolve, reject) => {
              opts?.signal?.addEventListener("abort", () => {
                const err = new Error("Aborted");
                err.name = "AbortError";
                reject(err);
              });
            });
          },
          async finalMessage() {
            throw new Error("should not reach finalMessage");
          }
        };
      }
    };

    const child = new InPanelChild({
      keyFile: env.keyFile,
      tokenSupplier: () => "unused",
      sessionsDir: env.sessionsDir,
      auditDir: env.auditDir,
      model: "claude-opus-5-5",
      effort: null,
      resume: null,
      createApi: () => createAnthropicApi(fakeMessages),
      createHost: async () => ({
        host: {
          tools: [],
          instructions: "",
          async call() {
            return { content: [], isError: false };
          }
        },
        async close() {}
      })
    });

    const closed = new Promise<number | null>((resolve) => {
      child.on("close", (code: number | null) => resolve(code));
    });

    child.stdin.write(
      JSON.stringify({
        type: "user",
        message: { role: "user", content: [{ type: "text", text: "hello" }] }
      }) + "\n"
    );

    await waitForStream;
    child.kill();
    assert.equal(await closed, null);
    assert.equal(aborted, true);
  } finally {
    env.cleanup();
  }
});

test("InPanelChild startup failure reports the error once (empty stderr detail)", async () => {
  const env = makeTempEnv();
  try {
    const events: AgentEvent[] = [];
    const agent = createAgent(
      { schemaVersion: 1, model: null, backend: "api" },
      (ev) => events.push(ev),
      (() => {
        throw new Error("should not spawn");
      }) as never,
      (opts) =>
        new InPanelChild({
          keyFile: join(env.root, "missing-key.json"),
          tokenSupplier: () => "unused",
          sessionsDir: env.sessionsDir,
          auditDir: env.auditDir,
          model: opts.model,
          effort: opts.effort,
          resume: opts.resume
        }) as never
    );

    const exited = new Promise<void>((resolve) => {
      const check = () => {
        if (events.some((e) => e.type === "exit")) resolve();
        else setTimeout(check, 5);
      };
      check();
    });
    agent.send("hello");
    await exited;

    const turnEnds = events.filter((e) => e.type === "turn-end");
    assert.equal(turnEnds.length, 1);
    assert.equal(turnEnds[0]!.ok, false);
    assert.match(turnEnds[0]!.error ?? "", /Add an API key for the panel\./);
    const exitEvent = events.find((e) => e.type === "exit");
    assert.ok(exitEvent && exitEvent.type === "exit");
    assert.equal(exitEvent.code, 1);
    assert.equal(exitEvent.detail, "", "no duplicate error text on stderr");
    agent.dispose();
  } finally {
    env.cleanup();
  }
});

test("InPanelChild kill() before host is ready closes cleanly without creating a session file", async () => {
  const env = makeTempEnv();
  try {
    let resolveHost!: () => void;
    let hostClosed = false;
    const hostGate = new Promise<void>((resolve) => {
      resolveHost = resolve;
    });

    const child = new InPanelChild({
      keyFile: env.keyFile,
      tokenSupplier: () => "unused",
      sessionsDir: env.sessionsDir,
      auditDir: env.auditDir,
      model: null,
      effort: null,
      resume: null,
      createHost: async () => {
        await hostGate;
        return {
          host: {
            tools: [],
            instructions: "",
            async call() {
              return { content: [], isError: false };
            }
          },
          async close() {
            hostClosed = true;
          }
        };
      }
    });

    let closeCount = 0;
    const closed = new Promise<number | null>((resolve) => {
      child.on("close", (code: number | null) => {
        closeCount++;
        resolve(code);
      });
    });

    // Kill before createHost resolves.
    assert.equal(child.kill(), true);
    resolveHost();
    assert.equal(await closed, null);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(closeCount, 1);
    assert.equal(hostClosed, true);
    assert.equal(
      readdirSync(env.root).includes("sessions")
        ? readdirSync(env.sessionsDir).filter((f) => f.endsWith(".json")).length
        : 0,
      0,
      "no session file created when killed before ready"
    );
  } finally {
    env.cleanup();
  }
});

test("InPanelChild stop() racing ended fires close exactly once", async () => {
  const env = makeTempEnv();
  try {
    const child = new InPanelChild({
      keyFile: join(env.root, "missing-key.json"),
      tokenSupplier: () => "unused",
      sessionsDir: env.sessionsDir,
      auditDir: env.auditDir,
      model: null,
      effort: null,
      resume: null
    });

    let closeCount = 0;
    const closed = new Promise<void>((resolve) => {
      child.on("close", () => {
        closeCount++;
        resolve();
      });
    });

    // Race kill() and stdin.end() against startup failure's ended resolution.
    child.kill();
    child.stdin.end();
    await closed;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(closeCount, 1);
  } finally {
    env.cleanup();
  }
});

test("InPanelChild Stop while real in-memory MCP callTool is in flight closes without unhandled rejections", async () => {
  const env = makeTempEnv();
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    let statusCalled!: () => void;
    const waitForStatus = new Promise<void>((resolve) => {
      statusCalled = resolve;
    });

    // Real createAeMcpServer backed by a PlanHost whose status call never resolves.
    const hangingAe = new FakeAe();
    const baseRequest = hangingAe.request.bind(hangingAe);
    hangingAe.request = (input, pin) => {
      if (input.method === "status") {
        statusCalled();
        return new Promise(() => undefined);
      }
      return baseRequest(input, pin);
    };

    const toolCallTurn = sse([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call_hang",
                  type: "function",
                  function: { name: "ae_status", arguments: "{}" }
                }
              ]
            },
            finish_reason: "tool_calls"
          }
        ]
      },
      "data: [DONE]"
    ]);
    const fakeFetch = (async () => sseResponse(toolCallTurn)) as typeof globalThis.fetch;

    const child = new InPanelChild({
      keyFile: env.keyFile,
      tokenSupplier: () => "unused",
      sessionsDir: env.sessionsDir,
      auditDir: env.auditDir,
      model: null,
      effort: null,
      resume: null,
      fetch: fakeFetch,
      createHost: async (auditDir, auditId) => {
        const audit = createAuditLog(auditDir, auditId);
        const server = createAeMcpServer(hangingAe, {
          audit: audit.write,
          templatePaths: { dir: "/nonexistent/templates" }
        });
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
        await server.connect(serverSide);
        const mcp = new Client({ name: "test-hang", version: "1" });
        await mcp.connect(clientSide);
        const listed = await mcp.listTools();
        return {
          host: {
            tools: listed.tools.map((tool) => ({
              name: tool.name,
              ...(tool.description ? { description: tool.description } : {}),
              inputSchema: tool.inputSchema as Record<string, unknown>
            })),
            instructions: mcp.getInstructions() ?? "",
            async call(name: string, input: Record<string, unknown>) {
              const reply = await mcp.callTool({ name, arguments: input });
              return {
                content: Array.isArray(reply.content) ? (reply.content as unknown[]) : [],
                isError: reply.isError === true
              };
            }
          },
          async close() {
            await Promise.allSettled([mcp.close(), server.close()]);
          }
        };
      }
    });

    const closed = new Promise<number | null>((resolve) => {
      child.on("close", (code: number | null) => resolve(code));
    });

    child.stdin.write(
      JSON.stringify({
        type: "user",
        message: { role: "user", content: [{ type: "text", text: "check status" }] }
      }) + "\n"
    );

    await waitForStatus;
    child.kill();
    assert.equal(await closed, null);
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(unhandled, [], "no unhandled rejections when closing MCP mid-callTool");
  } finally {
    process.off("unhandledRejection", onUnhandled);
    env.cleanup();
  }
});

test("InPanelChild exposes ask_comp_settings locally without calling MCP and emits comp-choices", async () => {
  const env = makeTempEnv();
  try {
    const mcpCalls: string[] = [];
    let seenTools: string[] = [];
    const turn1 = sse([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call_comp",
                  type: "function",
                  function: {
                    name: ASK_COMP_SETTINGS_TOOL,
                    arguments: JSON.stringify({ matchCompId: 12 })
                  }
                }
              ]
            },
            finish_reason: "tool_calls"
          }
        ]
      },
      "data: [DONE]"
    ]);
    const turn2 = sse([
      { choices: [{ delta: { content: "Pick your settings below." }, finish_reason: "stop" }] },
      "data: [DONE]"
    ]);
    const responses = [turn1, turn2];
    const seenToolResults: unknown[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        tools?: { function?: { name?: string } }[];
        messages?: { role?: string; content?: unknown }[];
      };
      if (seenTools.length === 0 && Array.isArray(body.tools)) {
        seenTools = body.tools.map((t) => t.function?.name ?? "");
      }
      const toolMsg = body.messages?.find((m) => m.role === "tool");
      if (toolMsg) seenToolResults.push(toolMsg.content);
      return sseResponse(responses.shift()!);
    }) as typeof globalThis.fetch;

    const events: AgentEvent[] = [];
    const agent = createAgent(
      { schemaVersion: 1, model: null, backend: "api" },
      (ev) => events.push(ev),
      (() => {
        throw new Error("should not spawn");
      }) as never,
      (opts) =>
        new InPanelChild({
          keyFile: env.keyFile,
          tokenSupplier: () => "unused",
          sessionsDir: env.sessionsDir,
          auditDir: env.auditDir,
          model: opts.model,
          effort: opts.effort,
          resume: opts.resume,
          resolveComp: opts.resolveComp,
          fetch: fakeFetch,
          createHost: async () => ({
            host: {
              tools: [
                { name: "ae_status", description: "Status", inputSchema: { type: "object" } }
              ],
              instructions: "",
              async call(name) {
                mcpCalls.push(name);
                return { content: [{ type: "text", text: "ok" }], isError: false };
              }
            },
            async close() {}
          })
        }) as never,
      {
        resolveComp: (id) =>
          id === 12
            ? {
                id: 12,
                name: "Main Comp",
                width: 1920,
                height: 1080,
                frameRate: 30,
                durationSeconds: 10
              }
            : null
      }
    );

    const waitTurnEnd = () =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (events.some((e) => e.type === "turn-end")) resolve();
          else setTimeout(check, 5);
        };
        check();
      });

    agent.send("Make a new comp");
    await waitTurnEnd();

    assert.ok(seenTools.includes(ASK_COMP_SETTINGS_TOOL), "local tool listed for API agent");
    assert.deepEqual(mcpCalls, [], "ask_comp_settings is never passed to MCP server");
    // The panel ends the turn itself after ask_comp_settings: the model is not
    // asked again (weaker models kept calling the tool until the round cap).
    assert.equal(responses.length, 1, "no second model request after ask_comp_settings");
    assert.deepEqual(seenToolResults, []);
    assert.equal(events.filter((e) => e.type === "comp-choices").length, 1);
    const ended = events.find((e) => e.type === "turn-end") as { ok?: boolean } | undefined;
    assert.equal(ended?.ok, true);
    assert.deepEqual(
      events.find((e) => e.type === "comp-choices"),
      {
        type: "comp-choices",
        matchComp: {
          id: 12,
          name: "Main Comp",
          width: 1920,
          height: 1080,
          frameRate: 30,
          durationSeconds: 10
        }
      }
    );

    // Restoring the saved session does not re-emit comp-choices.
    const savedSessionId = agent.sessionId!;
    agent.dispose();

    const resumedEvents: AgentEvent[] = [];
    const resumedAgent = createAgent(
      { schemaVersion: 1, model: null, backend: "api" },
      (ev) => resumedEvents.push(ev),
      (() => {
        throw new Error("should not spawn");
      }) as never,
      (opts) =>
        new InPanelChild({
          keyFile: env.keyFile,
          tokenSupplier: () => "unused",
          sessionsDir: env.sessionsDir,
          auditDir: env.auditDir,
          model: opts.model,
          effort: opts.effort,
          resume: savedSessionId,
          fetch: (async () =>
            sseResponse(
              sse([
                { choices: [{ delta: { content: "Back again." }, finish_reason: "stop" }] },
                "data: [DONE]"
              ])
            )) as typeof globalThis.fetch,
          createHost: async () => ({
            host: {
              tools: [],
              instructions: "",
              async call() {
                return { content: [], isError: false };
              }
            },
            async close() {}
          })
        }) as never
    );

    resumedAgent.send("Continue");
    await new Promise<void>((resolve) => {
      const check = () => {
        if (resumedEvents.some((e) => e.type === "turn-end")) resolve();
        else setTimeout(check, 5);
      };
      check();
    });
    assert.equal(
      resumedEvents.some((e) => e.type === "comp-choices"),
      false,
      "restored session emits no live comp-choices card"
    );
    resumedAgent.dispose();
  } finally {
    env.cleanup();
  }
});
