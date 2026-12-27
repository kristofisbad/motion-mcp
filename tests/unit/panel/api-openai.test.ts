import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createOpenAiApi,
  FRAMES_FOLLOW_TEXT,
  mapToolCallId,
  toChatMessages
} from "../../../apps/ae-panel/src/agent/api-openai";
import {
  DEFAULT_API_MODEL,
  INVALID_JSON_ARGS,
  MAX_TOKENS,
  NOT_RUN,
  createApiSession,
  listModelsForKeyFile,
  type ToolHost
} from "../../../apps/ae-panel/src/agent/api-session";
import { PANEL_MODELS } from "../../../apps/ae-panel/src/agent/runner";
import {
  parseKeyFile,
  serializeKeyFile,
  type KeyConfig
} from "../../../scripts/lib/api-providers.mjs";

type Line = Record<string, any>;

const FAKE_KEY = "sk-FAKE-openai-secret-key-99999";

function makeConfig(overrides: Partial<KeyConfig> = {}): KeyConfig {
  return {
    provider: "openai",
    label: "OpenAI",
    api: "openai",
    baseUrl: "https://api.openai.com/v1",
    key: FAKE_KEY,
    model: "gpt-4o",
    images: true,
    maxTokensField: "max_completion_tokens",
    streamUsage: true,
    ...overrides
  };
}

// Splits raw SSE text into awkward byte chunks (mid-line, mid-JSON, mid-CRLF).
function sseResponse(rawText: string, chunkSizes: number[] = [7, 3, 19, 1, 13, 5, 29]): Response {
  const bytes = new TextEncoder().encode(rawText);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let offset = 0;
      let i = 0;
      while (offset < bytes.length) {
        const size = chunkSizes[i % chunkSizes.length]!;
        controller.enqueue(bytes.slice(offset, offset + size));
        offset += size;
        i++;
      }
      controller.close();
    }
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" }
  });
}

function sse(events: (Record<string, unknown> | string)[], crlf = false): string {
  const sep = crlf ? "\r\n" : "\n";
  return (
    events
      .map((ev) => {
        if (typeof ev === "string") return ev;
        return "data: " + JSON.stringify(ev);
      })
      .join(sep + sep) +
    sep +
    sep
  );
}

interface RecordedRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, any>;
  redirect: string | undefined;
}

function fakeFetch(handlers: ((req: RecordedRequest) => Response | Promise<Response>)[]): {
  fetch: typeof globalThis.fetch;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === "object") {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>))
        headers[k.toLowerCase()] = v;
    }
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    const rec: RecordedRequest = { url, headers, body, redirect: init?.redirect };
    requests.push(rec);
    const handler = handlers.shift();
    if (!handler) throw new Error("unexpected fetch call");
    return handler(rec);
  }) as typeof globalThis.fetch;
  return { fetch: fn, requests };
}

function fakeHost(handler?: ToolHost["call"]) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const host: ToolHost = {
    tools: [
      {
        name: "ae_status",
        description: "Status",
        inputSchema: {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: { a: { type: "number" } }
        }
      },
      {
        name: "ae_render_frame",
        description: "Render",
        inputSchema: { type: "object", properties: { frame: { type: "number" } } }
      }
    ],
    instructions: "HOST INSTRUCTIONS",
    async call(name, input) {
      calls.push({ name, input });
      return handler
        ? handler(name, input)
        : { content: [{ type: "text", text: "ok" }], isError: false };
    }
  };
  return { host, calls };
}

function setupSession(
  config: KeyConfig,
  handlers: ((req: RecordedRequest) => Response | Promise<Response>)[],
  opts: {
    model?: string | null;
    effort?: string | null;
    resume?: string | null;
    dir?: string;
    hostHandler?: ToolHost["call"];
    sleep?: (ms: number) => Promise<void>;
    idleTimeoutMs?: number;
    modelCapsFile?: string | null;
  } = {}
) {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), "api-openai-"));
  const { fetch, requests } = fakeFetch(handlers);
  const sleeps: number[] = [];
  const sleep =
    opts.sleep ??
    (async (ms: number) => {
      sleeps.push(ms);
    });
  const api = createOpenAiApi(config, {
    fetch,
    sleep,
    modelCapsFile: opts.modelCapsFile ?? null,
    ...(opts.idleTimeoutMs !== undefined ? { idleTimeoutMs: opts.idleTimeoutMs } : {})
  });
  const { host, calls } = fakeHost(opts.hostHandler);
  const lines: Line[] = [];
  const session = createApiSession({
    api,
    host,
    sessionsDir: dir,
    model: opts.model ?? null,
    effort: opts.effort ?? null,
    resume: opts.resume ?? null,
    emit: (l) => lines.push(l)
  });
  const stored = (id = session.id) => JSON.parse(readFileSync(join(dir, id + ".json"), "utf8"));
  return { session, lines, requests, calls, sleeps, dir, stored };
}

const result = (lines: Line[]) => lines.filter((l) => l.type === "result").at(-1)!;

test("plain text reply streams Anthropic-shaped events, usage and succeeds", async () => {
  const body = sse(
    [
      ": OPENROUTER PROCESSING",
      { choices: [{ delta: { content: "Hel" }, finish_reason: null }] },
      { choices: [{ delta: { content: "lo!" }, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 120, completion_tokens: 15 } },
      "data: [DONE]"
    ],
    true
  );
  const s = setupSession(makeConfig(), [() => sseResponse(body)]);
  await s.session.send("hi");

  assert.equal(s.lines[0]!.provider, "openai");
  assert.equal(s.lines[0]!.model, "gpt-4o");
  const events = s.lines.filter((l) => l.type === "stream_event").map((l) => l.event);
  assert.deepEqual(events, [
    { type: "message_start", message: {} },
    { type: "content_block_start", index: 0, content_block: { type: "text" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hel" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "lo!" } },
    { type: "message_delta", usage: { input_tokens: 120, output_tokens: 15 } }
  ]);
  assert.deepEqual(result(s.lines), {
    type: "result",
    subtype: "success",
    is_error: false,
    session_id: s.session.id
  });
  assert.deepEqual(s.stored().messages[1], {
    role: "assistant",
    content: [{ type: "text", text: "Hello!" }]
  });
});

test("tool call streamed over several deltas loops to final text answer", async () => {
  const turn1 = sse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_abc_1",
                type: "function",
                function: { name: "ae_status", arguments: '{"a":' }
              }
            ]
          },
          finish_reason: null
        }
      ]
    },
    {
      choices: [
        {
          delta: { tool_calls: [{ index: 0, function: { arguments: " 42}" } }] },
          finish_reason: "tool_calls"
        }
      ]
    },
    "data: [DONE]"
  ]);
  const turn2 = sse([
    { choices: [{ delta: { content: "All good." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(makeConfig(), [() => sseResponse(turn1), () => sseResponse(turn2)]);
  await s.session.send("check status");

  assert.deepEqual(s.calls, [{ name: "ae_status", input: { a: 42 } }]);
  assert.equal(s.requests.length, 2);
  // Original provider id is stored in history.
  const stored = s.stored();
  assert.equal(stored.messages[1].content[0].id, "call_abc_1");
  assert.equal(stored.messages[2].content[0].tool_use_id, "call_abc_1");
  // Mapped id on the wire is 9 alnum chars and matches between assistant and tool messages.
  const req2Messages = s.requests[1]!.body.messages;
  const assistantCallId = req2Messages[2].tool_calls[0].id;
  const toolResultId = req2Messages[3].tool_call_id;
  assert.match(assistantCallId, /^[A-Za-z0-9]{9}$/);
  assert.equal(assistantCallId, toolResultId);
  assert.equal(assistantCallId, mapToolCallId("call_abc_1"));
  assert.equal(result(s.lines).is_error, false);
});

test("two parallel tool calls with interleaved indexes accumulate cleanly", async () => {
  const turn1 = sse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_0",
                type: "function",
                function: { name: "ae_status", arguments: '{"a":' }
              },
              {
                index: 1,
                id: "call_1",
                type: "function",
                function: { name: "ae_render_frame", arguments: '{"frame":' }
              }
            ]
          },
          finish_reason: null
        }
      ]
    },
    {
      choices: [
        {
          delta: {
            tool_calls: [
              { index: 1, function: { arguments: " 10}" } },
              { index: 0, function: { arguments: " 1}" } }
            ]
          },
          finish_reason: "tool_calls"
        }
      ]
    },
    "data: [DONE]"
  ]);
  const turn2 = sse([
    { choices: [{ delta: { content: "Both done." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(makeConfig(), [() => sseResponse(turn1), () => sseResponse(turn2)]);
  await s.session.send("run both");

  assert.deepEqual(s.calls, [
    { name: "ae_status", input: { a: 1 } },
    { name: "ae_render_frame", input: { frame: 10 } }
  ]);
  const toolStarts = s.lines
    .filter((l) => l.type === "stream_event" && l.event?.type === "content_block_start")
    .map((l) => l.event.content_block);
  assert.deepEqual(toolStarts.slice(0, 2), [
    { type: "tool_use", name: "ae_status" },
    { type: "tool_use", name: "ae_render_frame" }
  ]);
});

test("two whole tool calls that share index 0 stay two calls", async () => {
  const call = (id: string, name: string, args: string) => ({
    choices: [
      {
        delta: {
          tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: args } }]
        },
        finish_reason: null
      }
    ]
  });
  const turn1 = sse([
    call("call_a", "ae_inspect_comp", '{"a":1}'),
    call("call_b", "ae_inspect_layers", '{"b":'),
    {
      choices: [
        {
          delta: { tool_calls: [{ index: 0, function: { arguments: "2}" } }] },
          finish_reason: "tool_calls"
        }
      ]
    },
    "data: [DONE]"
  ]);
  const turn2 = sse([
    { choices: [{ delta: { content: "Done." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(makeConfig(), [() => sseResponse(turn1), () => sseResponse(turn2)]);
  await s.session.send("inspect");
  assert.deepEqual(s.calls, [
    { name: "ae_inspect_comp", input: { a: 1 } },
    { name: "ae_inspect_layers", input: { b: 2 } }
  ]);
});

test("Gemini-style whole tool call without index preserves extra_content and finish_reason stop", async () => {
  const turn1 = sse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                id: "gem_call_1",
                type: "function",
                function: { name: "ae_status", arguments: '{"a":7}' },
                extra_content: { google: { thought_signature: "sig-gemini-123" } }
              },
              {
                id: "gem_call_2",
                type: "function",
                function: { name: "ae_render_frame", arguments: '{"frame":5}' },
                extra_content: { google: { thought_signature: "sig-gemini-456" } }
              }
            ]
          },
          finish_reason: "stop"
        }
      ]
    },
    "data: [DONE]"
  ]);
  const turn2 = sse([
    { choices: [{ delta: { content: "Finished." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(makeConfig({ provider: "gemini", label: "Google Gemini" }), [
    () => sseResponse(turn1),
    () => sseResponse(turn2)
  ]);
  await s.session.send("go");

  assert.equal(s.calls.length, 2);
  // Stored block has provider_data.
  const storedAssistant = s.stored().messages[1];
  assert.deepEqual(storedAssistant.content[0].provider_data, {
    extra_content: { google: { thought_signature: "sig-gemini-123" } }
  });
  // Second request spreads extra_content back onto tool_calls.
  const sentCalls = s.requests[1]!.body.messages[2].tool_calls;
  assert.deepEqual(sentCalls[0].extra_content, {
    google: { thought_signature: "sig-gemini-123" }
  });
  assert.deepEqual(sentCalls[1].extra_content, {
    google: { thought_signature: "sig-gemini-456" }
  });
});

test("finish_reason length maps to max_tokens and does not run a truncated tool call", async () => {
  const body = sse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_cut",
                type: "function",
                function: { name: "ae_status", arguments: '{"a":' }
              }
            ]
          },
          finish_reason: "length"
        }
      ]
    },
    "data: [DONE]"
  ]);
  const s = setupSession(makeConfig(), [() => sseResponse(body)]);
  await s.session.send("go");

  assert.equal(s.calls.length, 0);
  assert.equal(result(s.lines).is_error, true);
  assert.match(result(s.lines).result, /output limit/);
  assert.equal(s.stored().messages.at(-1).content[0].content, NOT_RUN);
});

test("content_filter and delta.refusal both map to refusal", async () => {
  const filterBody = sse([
    { choices: [{ delta: { content: "Nope" }, finish_reason: "content_filter" }] },
    "data: [DONE]"
  ]);
  const s1 = setupSession(makeConfig(), [() => sseResponse(filterBody)]);
  await s1.session.send("bad");
  assert.equal(result(s1.lines).is_error, true);
  assert.match(result(s1.lines).result, /declined/);

  const refusalBody = sse([
    { choices: [{ delta: { refusal: "I cannot do that." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s2 = setupSession(makeConfig(), [() => sseResponse(refusalBody)]);
  await s2.session.send("bad");
  assert.equal(result(s2.lines).is_error, true);
  assert.match(result(s2.lines).result, /declined/);
});

test("invalid-JSON tool arguments are not run and get an error tool_result", async () => {
  const turn1 = sse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_bad",
                type: "function",
                function: { name: "ae_status", arguments: "{not valid json" }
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
    { choices: [{ delta: { content: "Fixed it." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(makeConfig(), [() => sseResponse(turn1), () => sseResponse(turn2)]);
  await s.session.send("go");

  assert.equal(s.calls.length, 0);
  const userLine = s.lines.find((l) => l.type === "user")!;
  assert.deepEqual(userLine.message.content[0], {
    type: "tool_result",
    tool_use_id: "call_bad",
    is_error: true,
    content: INVALID_JSON_ARGS
  });
  assert.deepEqual(s.stored().messages[1].content[0].input, {});
  assert.equal(result(s.lines).is_error, false);
});

test("429 retries with injected sleep (including retry-after cap) then succeeds", async () => {
  const okBody = sse([
    { choices: [{ delta: { content: "Recovered" }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(makeConfig(), [
    () =>
      new Response(JSON.stringify({ error: { message: "slow down" } }), {
        status: 429,
        headers: { "retry-after": "60" }
      }),
    () => new Response("server busy", { status: 503 }),
    () => sseResponse(okBody)
  ]);
  await s.session.send("try");

  assert.equal(s.requests.length, 3);
  assert.deepEqual(s.sleeps, [20_000, 3000]);
  assert.equal(result(s.lines).is_error, false);
});

test("401 explains the key fix and never leaks the key in emitted lines or session file", async () => {
  const s = setupSession(makeConfig({ provider: "mistral", label: "Mistral" }), [
    () =>
      new Response(JSON.stringify({ error: { message: `Invalid key ${FAKE_KEY} rejected` } }), {
        status: 401
      })
  ]);
  await s.session.send("hi");

  const r = result(s.lines);
  assert.equal(r.is_error, true);
  assert.match(r.result, /Mistral refused the key\. Update the API key for the panel\./);
  assert.ok(!JSON.stringify(s.lines).includes(FAKE_KEY));
  const rawSession = readFileSync(join(s.dir, s.session.id + ".json"), "utf8");
  assert.ok(!rawSession.includes(FAKE_KEY));
});

test("400 error body redacts the key and truncates to 300 chars", async () => {
  const s = setupSession(makeConfig(), [
    () =>
      new Response(
        JSON.stringify({ error: { message: `Bad request with ${FAKE_KEY} ` + "x".repeat(400) } }),
        { status: 400 }
      )
  ]);
  await s.session.send("hi");
  const r = result(s.lines);
  assert.equal(r.is_error, true);
  assert.ok(!r.result.includes(FAKE_KEY));
  assert.match(r.result, /\[key\]/);
  assert.ok(r.result.length <= 330);
});

test("mid-stream error object throws with status and redacted message", async () => {
  const body = sse([
    { choices: [{ delta: { content: "Start" }, finish_reason: null }] },
    { error: { code: 502, message: `Upstream failed for ${FAKE_KEY}` } }
  ]);
  const s = setupSession(makeConfig({ provider: "openrouter", label: "OpenRouter" }), [
    () => sseResponse(body)
  ]);
  await s.session.send("hi");
  const r = result(s.lines);
  assert.equal(r.is_error, true);
  assert.match(r.result, /OpenRouter is overloaded/);
  assert.ok(!JSON.stringify(s.lines).includes(FAKE_KEY));
});

test("missing finish_reason at [DONE] infers end_turn or tool_use", async () => {
  const noFinishText = sse([
    { choices: [{ delta: { content: "Local reply" }, finish_reason: null }] },
    "data: [DONE]"
  ]);
  const s = setupSession(makeConfig({ provider: "ollama", label: "Ollama (local)", key: "" }), [
    () => sseResponse(noFinishText)
  ]);
  await s.session.send("hi");
  assert.equal(result(s.lines).is_error, false);
  assert.equal(s.requests[0]!.headers["authorization"], undefined);

  const noFinishTool = sse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_nofinish",
                type: "function",
                function: { name: "ae_status", arguments: "{}" }
              }
            ]
          },
          finish_reason: null
        }
      ]
    },
    "data: [DONE]"
  ]);
  const doneTurn = sse([
    { choices: [{ delta: { content: "Done." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  let toolCalled = 0;
  const sTool = setupSession(
    makeConfig({ provider: "ollama", label: "Ollama (local)", key: "" }),
    [() => sseResponse(noFinishTool), () => sseResponse(doneTurn)],
    {
      hostHandler: async (name) => {
        toolCalled++;
        assert.equal(name, "ae_status");
        return { content: [{ type: "text", text: "ok" }], isError: false };
      }
    }
  );
  await sTool.session.send("run status");
  assert.equal(toolCalled, 1);
  assert.equal(result(sTool.lines).is_error, false);
});

test("reasoning_content and reasoning emit thinking once and are not stored", async () => {
  const body = sse([
    { choices: [{ delta: { reasoning_content: "step 1" }, finish_reason: null }] },
    { choices: [{ delta: { reasoning: "step 2" }, finish_reason: null }] },
    { choices: [{ delta: { content: "Answer." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(makeConfig(), [() => sseResponse(body)]);
  await s.session.send("think");

  const thinkingStarts = s.lines.filter(
    (l) =>
      l.type === "stream_event" &&
      l.event?.type === "content_block_start" &&
      l.event?.content_block?.type === "thinking"
  );
  assert.equal(thinkingStarts.length, 1);
  assert.deepEqual(s.stored().messages[1].content, [{ type: "text", text: "Answer." }]);
});

test("image tool result: images=true adds one user message after tool messages; images=false appends note", async () => {
  const callTurn = sse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_img",
                type: "function",
                function: { name: "ae_render_frame", arguments: '{"frame":0}' }
              }
            ]
          },
          finish_reason: "tool_calls"
        }
      ]
    },
    "data: [DONE]"
  ]);
  const doneTurn = sse([
    { choices: [{ delta: { content: "Looks good." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const hostHandler: ToolHost["call"] = async () => ({
    content: [
      { type: "text", text: "Check: ok" },
      { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }
    ],
    isError: false
  });

  // images: true
  const sTrue = setupSession(
    makeConfig({ images: true }),
    [() => sseResponse(callTurn), () => sseResponse(doneTurn)],
    { hostHandler }
  );
  await sTrue.session.send("render");
  const msgsTrue = sTrue.requests[1]!.body.messages;
  assert.equal(msgsTrue[3].role, "tool");
  assert.equal(msgsTrue[3].content, "Check: ok");
  // Strict providers refuse a user message right after a tool message.
  assert.deepEqual(msgsTrue[4], { role: "assistant", content: FRAMES_FOLLOW_TEXT });
  assert.equal(msgsTrue[5].role, "user");
  assert.deepEqual(msgsTrue[5].content, [
    { type: "text", text: "Frames from the tool results above." },
    { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } }
  ]);

  // images: false
  const sFalse = setupSession(
    makeConfig({ provider: "deepseek", label: "DeepSeek", images: false }),
    [() => sseResponse(callTurn), () => sseResponse(doneTurn)],
    { hostHandler }
  );
  await sFalse.session.send("render");
  const msgsFalse = sFalse.requests[1]!.body.messages;
  assert.equal(msgsFalse.length, 4);
  assert.equal(msgsFalse[3].role, "tool");
  assert.match(msgsFalse[3].content, /Check: ok/);
  assert.match(msgsFalse[3].content, /this model cannot see images/);
});

test("stored Anthropic session with thinking, toolu_ ids and image result converts and resumes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "api-openai-"));
  const id = "33333333-2222-3333-4444-555555555555";
  writeFileSync(
    join(dir, id + ".json"),
    JSON.stringify({
      schemaVersion: 1,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Check this" },
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "JPGDATA" } }
          ]
        },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "secret thought", signature: "s1" },
            { type: "text", text: "Checking" },
            { type: "tool_use", id: "toolu_01ABCXYZ", name: "ae_render_frame", input: { frame: 1 } }
          ]
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_01ABCXYZ",
              is_error: true,
              content: [
                { type: "text", text: "warning" },
                {
                  type: "image",
                  source: { type: "base64", media_type: "image/png", data: "PNGDATA" }
                }
              ]
            }
          ]
        }
      ]
    })
  );
  const doneTurn = sse([
    { choices: [{ delta: { content: "Resumed!" }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(
    makeConfig({ provider: "mistral", label: "Mistral", images: true }),
    [() => sseResponse(doneTurn)],
    { dir, resume: id }
  );
  await s.session.send("continue");

  const sent = s.requests[0]!.body.messages;
  assert.equal(sent[0].role, "system");
  assert.equal(sent[1].role, "user");
  assert.deepEqual(sent[1].content, [
    { type: "text", text: "Check this" },
    { type: "image_url", image_url: { url: "data:image/jpeg;base64,JPGDATA" } }
  ]);
  // Thinking dropped, toolu_ mapped to 9 alnum chars.
  assert.equal(sent[2].role, "assistant");
  assert.equal(sent[2].content, "Checking");
  const mappedId = sent[2].tool_calls[0].id;
  assert.match(mappedId, /^[A-Za-z0-9]{9}$/);
  assert.equal(sent[3].role, "tool");
  assert.equal(sent[3].tool_call_id, mappedId);
  assert.equal(sent[3].content, "Error: warning");
  assert.equal(sent.length, 6);
  assert.equal(sent[4].role, "assistant");
  assert.equal(sent[5].role, "user");
  assert.deepEqual(sent[5].content, [
    { type: "text", text: "Frames from the tool results above." },
    { type: "image_url", image_url: { url: "data:image/png;base64,PNGDATA" } },
    { type: "text", text: "continue" }
  ]);
  assert.equal(result(s.lines).is_error, false);
});

test("request body fields match preset: stream_options, reasoning_effort, maxTokensField, no $schema", async () => {
  const ok = () =>
    sseResponse(
      sse([{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }, "data: [DONE]"])
    );

  // OpenAI reasoning model (o3) with xhigh effort -> reasoning_effort: "high", stream_options, max_completion_tokens
  const s1 = setupSession(makeConfig({ model: "o3" }), [ok], { effort: "xhigh" });
  await s1.session.send("hi");
  const b1 = s1.requests[0]!.body;
  assert.deepEqual(b1.stream_options, { include_usage: true });
  assert.equal(b1.reasoning_effort, "high");
  assert.equal(b1.max_completion_tokens, MAX_TOKENS);
  assert.equal("$schema" in b1.tools[0].function.parameters, false);
  assert.equal(s1.requests[0]!.headers["authorization"], "Bearer " + FAKE_KEY);
  // A redirect is never followed: that could carry the key to another server.
  assert.equal(s1.requests[0]!.redirect, "manual");

  // Mistral non-reasoning model with high effort -> no reasoning_effort, no stream_options, no max_completion_tokens
  const s2 = setupSession(
    makeConfig({
      provider: "mistral",
      label: "Mistral",
      model: "mistral-large-latest",
      streamUsage: false,
      maxTokensField: null
    }),
    [ok],
    { effort: "high" }
  );
  await s2.session.send("hi");
  const b2 = s2.requests[0]!.body;
  assert.equal("stream_options" in b2, false);
  assert.equal("reasoning_effort" in b2, false);
  assert.equal("max_completion_tokens" in b2, false);
  assert.equal("max_tokens" in b2, false);

  // Low/medium effort mapping on reasoning model
  for (const [panelEffort, expected] of [
    ["low", "low"],
    ["medium", "medium"],
    ["max", "high"]
  ] as const) {
    const s = setupSession(makeConfig({ model: "gpt-5" }), [ok], { effort: panelEffort });
    await s.session.send("hi");
    assert.equal(s.requests[0]!.body.reasoning_effort, expected);
  }

  // Mistral Magistral on/off -> prompt_mode: "reasoning" when on, omitted when off
  const magOn = setupSession(
    makeConfig({
      provider: "mistral",
      label: "Mistral",
      model: "magistral-medium-latest",
      streamUsage: false,
      maxTokensField: null
    }),
    [ok],
    { effort: "on" }
  );
  await magOn.session.send("hi");
  assert.equal(magOn.requests[0]!.body.prompt_mode, "reasoning");

  const magOff = setupSession(
    makeConfig({
      provider: "mistral",
      label: "Mistral",
      model: "magistral-medium-latest",
      streamUsage: false,
      maxTokensField: null
    }),
    [ok],
    { effort: "off" }
  );
  await magOff.session.send("hi");
  assert.equal("prompt_mode" in magOff.requests[0]!.body, false);
});

test("idle stream timeout aborts with 'The provider stopped responding.'", async () => {
  const hangingStream = new ReadableStream<Uint8Array>({
    start() {
      // Never enqueues or closes.
    }
  });
  const s = setupSession(
    makeConfig(),
    [
      () =>
        new Response(hangingStream, {
          status: 200,
          headers: { "content-type": "text/event-stream" }
        })
    ],
    { idleTimeoutMs: 30 }
  );
  await s.session.send("wait");
  const r = result(s.lines);
  assert.equal(r.is_error, true);
  assert.equal(r.result, "The provider stopped responding.");
});

test("listModelsForKeyFile covers missing file, Anthropic, OpenAI-compatible and fetch errors", async () => {
  const dir = mkdtempSync(join(tmpdir(), "api-models-"));

  // Missing key file
  const missing = await listModelsForKeyFile(join(dir, "nope.json"));
  assert.equal(missing.type, "models");
  assert.deepEqual(missing.models, []);
  assert.ok(missing.error);

  // Anthropic key file (legacy raw format)
  const antPath = join(dir, "ant-key");
  writeFileSync(antPath, "sk-ant-FAKEKEY-012345678901234567890");
  const ant = await listModelsForKeyFile(antPath);
  assert.deepEqual(ant, {
    type: "models",
    provider: "anthropic",
    label: "Anthropic",
    models: [...PANEL_MODELS],
    defaultModel: DEFAULT_API_MODEL,
    images: true
  });

  assert.deepEqual(ant.models, [
    "claude-haiku-5-5",
    "claude-sonnet-5-6",
    "claude-opus-5-6",
    "claude-fable-5-2"
  ]);

  // A key file naming an earlier Claude model keeps it as the default.
  const earlierPath = join(dir, "earlier.json");
  writeFileSync(
    earlierPath,
    serializeKeyFile({
      provider: "anthropic",
      key: "sk-ant-FAKEKEY-012345678901234567890",
      model: "claude-opus-5-5"
    })
  );
  const earlier = await listModelsForKeyFile(earlierPath);
  assert.equal(earlier.defaultModel, "claude-opus-5-5");
  assert.equal(earlier.error, undefined);

  // Mistral key file: key-file model listed first even if missing from /models
  const mistralPath = join(dir, "mistral.json");
  writeFileSync(
    mistralPath,
    serializeKeyFile({
      provider: "mistral",
      key: FAKE_KEY,
      model: "mistral-custom-pinned"
    })
  );
  const { fetch: okFetch } = fakeFetch([
    () =>
      new Response(
        JSON.stringify({
          data: [
            { id: "mistral-large-latest", capabilities: { function_calling: true } },
            { id: "mistral-embed", capabilities: { function_calling: false } },
            { id: "mistral-small-latest", capabilities: { function_calling: true } }
          ]
        }),
        { status: 200 }
      )
  ]);
  const mis = await listModelsForKeyFile(mistralPath, okFetch);
  assert.deepEqual(mis, {
    type: "models",
    provider: "mistral",
    label: "Mistral",
    models: ["mistral-custom-pinned", "mistral-large-latest", "mistral-small-latest"],
    defaultModel: "mistral-custom-pinned",
    images: true
  });

  // Fetch failure: models holds just the key-file model, error is key-free
  const { fetch: failFetch } = fakeFetch([() => new Response("unauthorized", { status: 401 })]);
  const failed = await listModelsForKeyFile(mistralPath, failFetch);
  assert.deepEqual(failed.models, ["mistral-custom-pinned"]);
  assert.ok(failed.error && !failed.error.includes(FAKE_KEY));
  assert.equal(parseKeyFile(readFileSync(mistralPath, "utf8")).provider, "mistral");
});

test("toChatMessages coalesces consecutive user text messages with a blank line", () => {
  const out = toChatMessages(
    "sys",
    [
      { role: "user", content: [{ type: "text", text: "first attempt" }] },
      { role: "user", content: [{ type: "text", text: "second attempt" }] }
    ],
    true
  );
  assert.equal(out.length, 2);
  assert.equal(out[1]!.role, "user");
  assert.equal(out[1]!.content, "first attempt\n\nsecond attempt");
});

test("non-SSE 200 replies and empty end_turn replies fail without retrying", async () => {
  // 200 JSON error body throws like a stream error and does not retry.
  const sErr = setupSession(makeConfig({ provider: "openrouter", label: "OpenRouter" }), [
    () =>
      new Response(JSON.stringify({ error: { code: 502, message: `Bad gateway ${FAKE_KEY}` } }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
  ]);
  await sErr.session.send("hi");
  assert.equal(sErr.requests.length, 1);
  const rErr = result(sErr.lines);
  assert.equal(rErr.is_error, true);
  assert.match(rErr.result, /OpenRouter is overloaded/);
  assert.ok(!JSON.stringify(sErr.lines).includes(FAKE_KEY));

  // 200 non-SSE JSON body without error throws unreadable reply without retrying.
  const sJson = setupSession(makeConfig({ label: "LM Studio (local)" }), [
    () =>
      new Response(JSON.stringify({ choices: [{ message: { content: "ignored" } }] }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
  ]);
  await sJson.session.send("hi");
  assert.equal(sJson.requests.length, 1);
  const rJson = result(sJson.lines);
  assert.equal(rJson.is_error, true);
  assert.match(rJson.result, /LM Studio \(local\) sent a reply this panel could not read\./);

  // 200 SSE stream with stop and no text/tool calls throws empty reply without retrying.
  const emptySse = sse([{ choices: [{ delta: {}, finish_reason: "stop" }] }, "data: [DONE]"]);
  const sEmpty = setupSession(makeConfig({ label: "OpenAI" }), [() => sseResponse(emptySse)]);
  await sEmpty.session.send("hi");
  assert.equal(sEmpty.requests.length, 1);
  const rEmpty = result(sEmpty.lines);
  assert.equal(rEmpty.is_error, true);
  assert.match(rEmpty.result, /OpenAI sent an empty reply\./);
});

test("reasoning_effort 400 fallback drops the field and remembers none in model-caps.json", async () => {
  const capsDir = mkdtempSync(join(tmpdir(), "api-caps-"));
  const modelCapsFile = join(capsDir, "model-caps.json");
  const okSse = sse([
    { choices: [{ delta: { content: "Recovered." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(
    makeConfig({ model: "unknown-model-x" }),
    [
      () => new Response("rate limit", { status: 429 }),
      () => new Response("rate limit", { status: 429 }),
      () =>
        new Response(
          JSON.stringify({
            error: {
              message: "Unsupported parameter: 'reasoning_effort' is not supported with this model."
            }
          }),
          { status: 400, headers: { "content-type": "application/json" } }
        ),
      () => sseResponse(okSse),
      () => sseResponse(okSse)
    ],
    { effort: "high", modelCapsFile }
  );

  await s.session.send("first");
  assert.equal(result(s.lines).is_error, false);
  // 2x 429 + 1x 400 (with reasoning_effort) + 1x 200 (without reasoning_effort)
  assert.equal(s.requests.length, 4);
  assert.equal(s.requests[0]!.body.reasoning_effort, "high");
  assert.equal("reasoning_effort" in s.requests[3]!.body, false);

  await s.session.send("second");
  assert.equal(s.requests.length, 5);
  assert.equal("reasoning_effort" in s.requests[4]!.body, false);

  // Fresh adapter reading the same model-caps.json remembers "none" and omits reasoning_effort from the start.
  const s2 = setupSession(makeConfig({ model: "unknown-model-x" }), [() => sseResponse(okSse)], {
    effort: "high",
    modelCapsFile
  });
  await s2.session.send("third");
  assert.equal("reasoning_effort" in s2.requests[0]!.body, false);
});

test("empty end_turn after a tool call succeeds while first-round empty reply still fails", async () => {
  const toolSse = sse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_ask_1",
                type: "function",
                function: { name: "ask_comp_settings", arguments: "{}" }
              }
            ]
          },
          finish_reason: "tool_calls"
        }
      ]
    },
    "data: [DONE]"
  ]);
  const silentEndSse = sse([{ choices: [{ delta: {}, finish_reason: "stop" }] }, "data: [DONE]"]);
  const textSse = sse([
    { choices: [{ delta: { content: "Done." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(makeConfig({ label: "OpenAI" }), [
    () => sseResponse(toolSse),
    () => sseResponse(silentEndSse),
    () => sseResponse(textSse)
  ]);

  await s.session.send("create a comp");
  assert.equal(s.requests.length, 2);
  const r = result(s.lines);
  assert.equal(r.is_error, false);
  assert.equal(r.subtype, "success");

  // The user's answer must not follow the tool message directly: strict
  // providers (Mistral) refuse a user message right after a tool message.
  await s.session.send("New comp: 1920x1080, 30 fps, 5 s");
  const roles = (s.requests[2]!.body.messages as { role: string }[]).map((m) => m.role);
  const toolAt = roles.lastIndexOf("tool");
  assert.equal(roles[toolAt + 1], "assistant");
  assert.equal(roles[roles.length - 1], "user");
});

test("Magistral array delta.content emits thinking once and streams text parts", async () => {
  const magistralSse = sse([
    {
      choices: [
        {
          delta: {
            content: [{ type: "thinking", thinking: [{ type: "text", text: "step 1" }] }]
          }
        }
      ]
    },
    {
      choices: [
        {
          delta: {
            content: [
              { type: "thinking", thinking: [{ type: "text", text: "step 2" }] },
              { type: "text", text: "Hello " }
            ]
          }
        }
      ]
    },
    {
      choices: [
        {
          delta: { content: [{ type: "text", text: "Magistral." }] },
          finish_reason: "stop"
        }
      ]
    },
    "data: [DONE]"
  ]);
  const s = setupSession(
    makeConfig({ provider: "mistral", label: "Mistral", model: "magistral-medium-latest" }),
    [() => sseResponse(magistralSse)],
    { effort: "on" }
  );

  await s.session.send("hi");
  assert.equal(s.requests[0]!.body.prompt_mode, "reasoning");
  assert.equal(result(s.lines).is_error, false);
  const thinkingStarts = s.lines.filter(
    (l) =>
      l.type === "stream_event" &&
      l.event?.type === "content_block_start" &&
      l.event?.content_block?.type === "thinking"
  );
  assert.equal(thinkingStarts.length, 1);
  const assistant = s.lines.find((l) => l.type === "assistant");
  assert.deepEqual(assistant?.message?.content, [{ type: "text", text: "Hello Magistral." }]);
});

test("unindexed repeated tool_call id merges chunks and null provider fields do not wipe saved providerData", async () => {
  const toolSse = sse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                id: "call_repeat",
                type: "function",
                extra_content: { google: { thought_signature: "sig-keep" } },
                function: { name: "ae_status", arguments: '{"a":' }
              }
            ]
          }
        }
      ]
    },
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                id: "call_repeat",
                extra_content: null,
                function: { arguments: "1}" }
              }
            ]
          },
          finish_reason: "tool_calls"
        }
      ]
    },
    "data: [DONE]"
  ]);
  const finalSse = sse([
    { choices: [{ delta: { content: "Done." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const s = setupSession(
    makeConfig({ provider: "gemini", label: "Gemini" }),
    [() => sseResponse(toolSse), () => sseResponse(finalSse)],
    {
      hostHandler: async (name, input) => {
        calls.push({ name, input });
        return { content: [{ type: "text", text: '{"status":"ok"}' }], isError: false };
      }
    }
  );

  await s.session.send("check");
  assert.equal(result(s.lines).is_error, false);
  assert.deepEqual(calls, [{ name: "ae_status", input: { a: 1 } }]);
  const secondMsgs = s.requests[1]!.body.messages as Record<string, unknown>[];
  const assistantMsg = secondMsgs.find((m) => m.role === "assistant") as {
    tool_calls?: Record<string, unknown>[];
  };
  assert.equal(assistantMsg.tool_calls?.length, 1);
  assert.deepEqual(assistantMsg.tool_calls?.[0]?.extra_content, {
    google: { thought_signature: "sig-keep" }
  });
});

test("reasoning_effort HTTP 422 fallback drops the field and remembers none in model-caps.json", async () => {
  const capsDir = mkdtempSync(join(tmpdir(), "api-caps-422-"));
  const modelCapsFile = join(capsDir, "model-caps.json");
  const okSse = sse([
    { choices: [{ delta: { content: "Recovered 422." }, finish_reason: "stop" }] },
    "data: [DONE]"
  ]);
  const s = setupSession(
    makeConfig({ provider: "mistral", label: "Mistral", model: "magistral-small-latest" }),
    [
      () =>
        new Response(
          JSON.stringify({
            message: "Extra inputs are not permitted: prompt_mode"
          }),
          { status: 422, headers: { "content-type": "application/json" } }
        ),
      () => sseResponse(okSse)
    ],
    { effort: "on", modelCapsFile }
  );

  await s.session.send("hi");
  assert.equal(result(s.lines).is_error, false);
  assert.equal(s.requests.length, 2);
  assert.equal(s.requests[0]!.body.prompt_mode, "reasoning");
  assert.equal("prompt_mode" in s.requests[1]!.body, false);
});

test("stream read exceptions redact the API key", async () => {
  const brokenStreamResponse = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n')
          );
        },
        pull() {
          throw new Error(`Stream broke with ${FAKE_KEY}`);
        }
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } }
    );
  const s = setupSession(makeConfig({ label: "OpenAI" }), [brokenStreamResponse]);

  await s.session.send("hi");
  const r = result(s.lines);
  assert.equal(r.is_error, true);
  assert.ok(!JSON.stringify(s.lines).includes(FAKE_KEY));
  assert.match(r.result, /\[key\]/);
});

test("long session with 5 renders sends only the newest 2 images to OpenAI-compatible provider", async () => {
  const replies: (() => Response)[] = [];
  for (let i = 1; i <= 5; i++) {
    replies.push(() =>
      sseResponse(
        sse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: `call_render_${i}`,
                      type: "function",
                      function: { name: "ae_render_frame", arguments: JSON.stringify({ frame: i }) }
                    }
                  ]
                },
                finish_reason: "tool_calls"
              }
            ]
          },
          "data: [DONE]"
        ])
      )
    );
  }
  replies.push(() =>
    sseResponse(
      sse([
        { choices: [{ delta: { content: "All 5 checked." }, finish_reason: "stop" }] },
        "data: [DONE]"
      ])
    )
  );

  let renderCount = 0;
  const s = setupSession(makeConfig({ images: true }), replies, {
    hostHandler: async () => {
      renderCount++;
      return {
        content: [
          { type: "text", text: `{"status":"ok","frame":${renderCount}}` },
          { type: "image", data: `IMG_DATA_${renderCount}`, mimeType: "image/png" }
        ],
        isError: false
      };
    }
  });

  await s.session.send("render 5 frames");
  assert.equal(result(s.lines).is_error, false);
  assert.equal(s.requests.length, 6);

  const lastMsgs = s.requests[5]!.body.messages as Record<string, unknown>[];
  const sentImageUrls: string[] = [];
  for (const m of lastMsgs) {
    if (Array.isArray(m.content)) {
      for (const part of m.content as Record<string, unknown>[]) {
        if (part.type === "image_url") {
          sentImageUrls.push(String((part.image_url as { url?: string })?.url ?? ""));
        }
      }
    }
  }
  assert.deepEqual(sentImageUrls, [
    "data:image/png;base64,IMG_DATA_4",
    "data:image/png;base64,IMG_DATA_5"
  ]);
  const prunedToolMsgs = lastMsgs.filter(
    (m) =>
      m.role === "tool" &&
      typeof m.content === "string" &&
      m.content.includes("Earlier rendered frame removed")
  );
  assert.equal(prunedToolMsgs.length, 3);

  // Stored session file still preserves all 5 images.
  const storedRaw = readFileSync(join(s.dir, `${s.session.id}.json`), "utf8");
  for (let i = 1; i <= 5; i++) {
    assert.ok(storedRaw.includes(`IMG_DATA_${i}`), `stored session keeps IMG_DATA_${i}`);
  }
});
