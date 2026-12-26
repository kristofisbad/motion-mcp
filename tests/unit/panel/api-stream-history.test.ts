import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { createAnthropicApi } from "../../../apps/ae-panel/src/agent/api-anthropic";
import { createOpenAiApi } from "../../../apps/ae-panel/src/agent/api-openai";
import {
  createApiSession,
  describeError,
  listModelsForKeyFile,
  type ModelApi
} from "../../../apps/ae-panel/src/agent/api-session";
import { serializeKeyFile, type KeyConfig } from "../../../scripts/lib/api-providers.mjs";

type Line = Record<string, any>;
type Message = Record<string, any>;
const KEY = "sk-FAKE-openai-secret-key-99999";
const ID = "33333333-2222-3333-4444-555555555555";

const config = (overrides: Partial<KeyConfig> = {}): KeyConfig => ({
  provider: "mistral",
  label: "Mistral",
  api: "openai",
  baseUrl: "https://api.mistral.ai/v1",
  key: KEY,
  model: "mistral-large-latest",
  images: true,
  maxTokensField: null,
  streamUsage: false,
  ...overrides
});
const stream = (events: (object | string)[]) =>
  new Response(
    events
      .map((event) => "data: " + (typeof event === "string" ? event : JSON.stringify(event)))
      .join("\n\n") + "\n\n",
    { status: 200, headers: { "content-type": "text/event-stream" } }
  );
const say = (content: string, finish: string | null = "stop") => ({
  choices: [{ delta: { content }, finish_reason: finish }]
});
const callTool = (id: string, args = "{}", finish: string | null = "tool_calls") => ({
  choices: [
    {
      delta: { tool_calls: [{ index: 0, id, function: { name: "ae_status", arguments: args } }] },
      finish_reason: finish
    }
  ]
});

function start(api: ModelApi, options: { messages?: unknown[]; image?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "api-history-"));
  if (options.messages)
    writeFileSync(
      join(dir, ID + ".json"),
      JSON.stringify({ schemaVersion: 1, messages: options.messages })
    );
  const lines: Line[] = [];
  let calls = 0;
  const session = createApiSession({
    api,
    host: {
      tools: [{ name: "ae_status", inputSchema: { type: "object" } }],
      instructions: "",
      async call() {
        calls++;
        return {
          content: [
            { type: "text", text: "ok" },
            ...(options.image
              ? [{ type: "image", data: "IMG" + calls, mimeType: "image/png" }]
              : [])
          ],
          isError: false
        };
      }
    },
    sessionsDir: dir,
    model: null,
    effort: null,
    resume: options.messages ? ID : null,
    emit: (line) => lines.push(line)
  });
  return {
    session,
    calls: () => calls,
    result: () => lines.filter((line) => line.type === "result").at(-1)!,
    stored: () =>
      JSON.parse(readFileSync(join(dir, session.id + ".json"), "utf8")).messages as Message[]
  };
}
function openAi(
  replies: (() => Response)[],
  options: Parameters<typeof start>[1] = {},
  overrides: Partial<KeyConfig> = {}
) {
  const sent: Message[][] = [];
  let requests = 0;
  const api = createOpenAiApi(config(overrides), {
    fetch: (async (_url: unknown, init: RequestInit) => {
      requests++;
      sent.push(JSON.parse(String(init.body)).messages);
      return replies.shift()!();
    }) as typeof fetch,
    sleep: async () => undefined,
    modelCapsFile: null
  });
  return { ...start(api, options), sent, requests: () => requests };
}
// The order mistral-common 1.9 enforces: only an assistant or another tool
// message after a tool message, a result for every call, no empty assistant.
function assertStrictOrder(messages: Message[]): void {
  let open: string[] = [];
  messages.forEach((message, index) => {
    if (message.role === "tool") {
      assert.ok(open.includes(message.tool_call_id), "a tool result answers an open call");
      open = open.filter((id) => id !== message.tool_call_id);
      return;
    }
    assert.deepEqual(open, [], "every tool call has a result");
    if (messages[index - 1]?.role === "tool")
      assert.equal(message.role, "assistant", "an assistant message follows tool results");
    if (message.role === "assistant") {
      assert.ok(message.content || message.tool_calls?.length, "no empty assistant message");
      open = (message.tool_calls ?? []).map((call: { id: string }) => call.id);
    }
  });
  assert.deepEqual(open, []);
}

test("a turn that failed after a tool call keeps the next request in strict order", async () => {
  const s = openAi([
    () => stream([callTool("call_1"), "[DONE]"]),
    () => new Response("bad", { status: 400 }),
    () => stream([say("Fine."), "[DONE]"])
  ]);
  await s.session.send("go");
  assert.equal(s.result().is_error, true);
  await s.session.send("again");
  assert.equal(s.result().is_error, false);
  s.sent.forEach(assertStrictOrder);
  assert.equal(s.sent[2]!.at(-1)!.content, "again");
});

test("rendered frames reach strict providers after an assistant message", async () => {
  const s = openAi(
    [() => stream([callTool("call_1"), "[DONE]"]), () => stream([say("Fine."), "[DONE]"])],
    { image: true }
  );
  await s.session.send("render");
  s.sent.forEach(assertStrictOrder);
  assert.equal(s.sent[1]!.at(-1)!.content[1].type, "image_url");
});

test("broken histories already on disk are sent in strict order", async () => {
  const use = (id: string) => ({ type: "tool_use", id, name: "ae_status", input: {} });
  const answer = (id: string) => ({ type: "tool_result", tool_use_id: id, content: "ok" });
  const user = (text: string) => ({ role: "user", content: [{ type: "text", text }] });
  const s = openAi([() => stream([say("Fine."), "[DONE]"])], {
    messages: [
      user("one"),
      { role: "assistant", content: [use("a")] },
      { role: "user", content: [answer("a")] },
      user("two"),
      // Two calls, one answered.
      { role: "assistant", content: [use("b"), use("c")] },
      { role: "user", content: [answer("b")] },
      { role: "assistant", content: [{ type: "text", text: "Hm." }] },
      user("three"),
      // A call never answered, then the user went on.
      { role: "assistant", content: [use("d")] },
      user("four"),
      // Only thinking, from a chat that ran on Claude.
      { role: "assistant", content: [{ type: "thinking", thinking: "x", signature: "s" }] }
    ]
  });
  await s.session.send("five");
  assertStrictOrder(s.sent[0]!);
  assert.equal(s.result().is_error, false);
  // The stored form is repaired too: Claude also wants a result for every call.
  const results = s
    .stored()
    .flatMap((message) =>
      Array.isArray(message.content)
        ? message.content.filter((block: Line) => block.type === "tool_result")
        : []
    );
  assert.deepEqual(results.map((block: Line) => block.tool_use_id).sort(), ["a", "b", "c", "d"]);
});

const CUT = /cut off before it was complete/;

test("an OpenAI-compatible stream without finish_reason or [DONE] is an interrupted reply", async () => {
  const s = openAi([() => stream([say("Half an ans", null)])]);
  await s.session.send("go");
  assert.equal(s.result().is_error, true);
  assert.match(s.result().result, CUT);
  assert.match(s.result().result, /Mistral/);
});

test("a cut-off tool call never runs, not even with readable arguments", async () => {
  for (const args of ['{"a":', "", "{}"]) {
    const s = openAi([() => stream([callTool("call_1", args, null)])]);
    await s.session.send("go");
    assert.equal(s.calls(), 0, args);
    assert.match(s.result().result, CUT);
  }
  for (const reason of ["model_length", "error", "insufficient_system_resource"]) {
    const s = openAi([() => stream([callTool("call_1", "{}", reason), "[DONE]"])]);
    await s.session.send("go");
    assert.equal(s.calls(), 0, reason);
    assert.equal(s.result().is_error, true);
  }
});

test("a stream ending with only [DONE] or only a finish_reason stays a normal reply", async () => {
  for (const events of [[say("Hi", null), "[DONE]"], [say("Hi")]]) {
    const s = openAi([() => stream(events)]);
    await s.session.send("go");
    assert.equal(s.result().is_error, false);
  }
  const tool = openAi([() => stream([callTool("call_1")]), () => stream([say("Done")])]);
  await tool.session.send("go");
  assert.equal(tool.calls(), 1);
  assert.equal(tool.result().is_error, false);
});

test("a connection lost while a reply streams reads as an interrupted reply", async () => {
  for (const message of ["terminated", "network error"]) {
    let pulls = 0;
    const s = openAi([
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              if (pulls++ > 0) throw new TypeError(message);
              controller.enqueue(
                new TextEncoder().encode("data: " + JSON.stringify(say("Hi", null)) + "\n\n")
              );
            }
          }),
          { status: 200 }
        )
    ]);
    await s.session.send("go");
    assert.match(s.result().result, CUT);
  }
});

// The real SDK over a fake fetch: it hands back a half message without an error.
function claude(events: object[], image = false) {
  const bodies: Line[] = [];
  const client = new Anthropic({
    apiKey: "sk-ant-FAKE",
    maxRetries: 0,
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        events
          .map((e) => "event: " + (e as Line).type + "\ndata: " + JSON.stringify(e) + "\n\n")
          .join(""),
        { status: 200, headers: { "content-type": "text/event-stream" } }
      );
    }
  });
  const api = createAnthropicApi({
    stream: (params, options) => client.beta.messages.stream(params, options)
  });
  return { ...start(api, { image }), bodies };
}
const claudeStart = {
  type: "message_start",
  message: {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-6",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 }
  }
};

test("a Claude stream without a stop reason is an interrupted reply and runs nothing", async () => {
  const cutText = claude([
    claudeStart,
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Half" } }
  ]);
  await cutText.session.send("go");
  assert.equal(cutText.result().is_error, true);
  assert.match(cutText.result().result, CUT);

  const cutTool = claude([
    claudeStart,
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "toolu_1", name: "ae_status", input: {} }
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: '{"a' }
    }
  ]);
  await cutTool.session.send("go");
  assert.equal(cutTool.calls(), 0);
  assert.match(cutTool.result().result, CUT);

  const nothing = claude([]);
  await nothing.session.send("go");
  assert.match(nothing.result().result, CUT);
});

test("Claude chats keep earlier history byte-identical for most renders, never over 12 images", async () => {
  const sent: string[][] = [];
  let round = 0;
  const api: ModelApi = {
    provider: "anthropic",
    label: "Anthropic",
    defaultModel: null,
    async turn(request) {
      sent.push(request.messages.map((message) => JSON.stringify(message)));
      return ++round <= 30
        ? {
            content: [{ type: "tool_use", id: "t" + round, name: "ae_status", input: {} }],
            stopReason: "tool_use"
          }
        : { content: [{ type: "text", text: "Done." }], stopReason: "end_turn" };
    }
  };
  const s = start(api, { image: true });
  await s.session.send("render a lot");
  const images = sent.map((messages) => messages.join("").split('"type":"image"').length - 1);
  assert.equal(Math.max(...images), 12);
  assert.ok(images.slice(2).every((count) => count >= 2));
  const rewritten = sent.filter(
    (messages, i) => i > 0 && sent[i - 1]!.some((message, at) => messages[at] !== message)
  ).length;
  assert.equal(rewritten, 2, "30 renders rewrite the history twice");
  assert.equal(s.stored().filter((m) => JSON.stringify(m).includes('"image"')).length, 30);
});

const REDIRECTS = [
  // Node reports the redirect itself, Chromium an opaque one with status 0.
  () => new Response(null, { status: 308, headers: { location: "https://evil.example/v1" } }),
  () =>
    Object.defineProperties(new Response(null), {
      type: { value: "opaqueredirect" },
      status: { value: 0 },
      ok: { value: false }
    })
];
const custom = {
  provider: "custom",
  label: "Other server",
  baseUrl: "https://llm.example.com/v1"
} as const;

test("a redirected chat request is not followed and says to type the final address", async () => {
  for (const redirect of REDIRECTS) {
    const s = openAi([redirect], {}, custom);
    await s.session.send("go");
    assert.equal(s.requests(), 1, "never retried or followed");
    assert.match(s.result().result, /redirects to another address/);
    assert.match(s.result().result, /Type the final address/);
  }
  const fixed = openAi([REDIRECTS[0]!]);
  await fixed.session.send("go");
  assert.match(fixed.result().result, /Mistral.*redirect/);
  assert.doesNotMatch(fixed.result().result, /Type the final address/);
});

test("a redirected model list says so, and an unreachable custom server names both causes", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "api-redirect-")), "key.json");
  writeFileSync(
    file,
    serializeKeyFile({ provider: "custom", baseUrl: custom.baseUrl, key: KEY, model: null })
  );
  for (const redirect of REDIRECTS) {
    const modes: unknown[] = [];
    const list = await listModelsForKeyFile(file, (async (_url: unknown, init: RequestInit) => {
      modes.push(init.redirect);
      return redirect();
    }) as typeof fetch);
    assert.deepEqual(modes, ["manual"]);
    assert.match(list.error!, /Type the final address/);
  }
  const failing = () => {
    throw new TypeError("Failed to fetch");
  };
  const list = await listModelsForKeyFile(file, failing as unknown as typeof fetch);
  assert.match(list.error!, /Could not reach .*redirects/);
  const s = openAi([failing, failing, failing], {}, custom);
  await s.session.send("go");
  assert.match(s.result().result, /Could not reach Other server.*redirects/);
  assert.equal(
    describeError(new TypeError("Failed to fetch"), "Mistral"),
    "Could not reach Mistral."
  );
});

test("a real redirect never carries the key to its target", async () => {
  const { createServer } = await import("node:http");
  const seen: string[] = [];
  const target = createServer((request, response) => {
    seen.push(String(request.headers.authorization));
    response.end("{}");
  });
  await new Promise<void>((done) => target.listen(0, "127.0.0.1", done));
  const port = (server: typeof target) => (server.address() as { port: number }).port;
  const origin = createServer((_request, response) => {
    response.writeHead(307, { location: `http://127.0.0.1:${port(target)}/v1` }).end();
  });
  await new Promise<void>((done) => origin.listen(0, "127.0.0.1", done));
  try {
    const api = createOpenAiApi(
      config({ ...custom, baseUrl: `http://127.0.0.1:${port(origin)}/v1` }),
      { sleep: async () => undefined, modelCapsFile: null }
    );
    const s = start(api);
    await s.session.send("go");
    assert.match(s.result().result, /redirects to another address/);
    assert.deepEqual(seen, []);
  } finally {
    origin.close();
    target.close();
  }
});
