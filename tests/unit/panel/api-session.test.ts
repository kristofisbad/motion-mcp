import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createAnthropicApi,
  type MessagesApi
} from "../../../apps/ae-panel/src/agent/api-anthropic";
import {
  DEFAULT_API_MODEL,
  MAX_ROUNDS,
  MAX_SAME_ERROR,
  PRUNED_IMAGE_NOTE,
  SAME_ERROR_STOP,
  createApiSession,
  describeError,
  pruneSessions,
  pruneToolResultImages,
  NOT_RUN,
  repairHistory,
  toResultContent,
  type ModelApi,
  type ToolHost
} from "../../../apps/ae-panel/src/agent/api-session";
import { PANEL_PROMPT } from "../../../apps/ae-panel/src/agent/runner";

type Line = Record<string, any>;
type Reply = { content: any[]; stop_reason: string } | Error;

const FAKE_KEY = "sk-ant-FAKEKEY-do-not-leak";

function fakeApi(replies: Reply[], defaultModel: string | null = null) {
  const seen: any[] = [];
  const client = {
    stream(params: any) {
      // Snapshot: the session mutates its history array after the call.
      seen.push(JSON.parse(JSON.stringify(params)));
      const reply = replies.shift();
      if (reply === undefined) throw new Error("no more replies");
      return {
        async *[Symbol.asyncIterator]() {
          if (reply instanceof Error) throw reply;
          yield { type: "message_start" };
          yield { type: "content_block_delta", delta: { type: "text_delta", text: "hi" } };
        },
        async finalMessage() {
          return reply;
        }
      };
    }
  } as unknown as MessagesApi;
  return { api: createAnthropicApi(client, { defaultModel }), seen };
}
function fakeHost(handler?: ToolHost["call"]) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const host: ToolHost = {
    tools: [{ name: "ae_status", description: "Status", inputSchema: { type: "object" } }],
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
const text = (value: string, stop = "end_turn"): Reply => ({
  content: [{ type: "text", text: value }],
  stop_reason: stop
});
const toolUse = (id: string, input: object = { a: 1 }, stop = "tool_use"): Reply => ({
  content: [{ type: "tool_use", id, name: "ae_status", input }],
  stop_reason: stop
});
function setup(
  replies: Reply[],
  extra: Partial<Parameters<typeof createApiSession>[0]> = {},
  handler?: ToolHost["call"]
) {
  const dir = mkdtempSync(join(tmpdir(), "api-session-"));
  const { api, seen } = fakeApi(replies);
  const { host, calls } = fakeHost(handler);
  const lines: Line[] = [];
  const session = createApiSession({
    api,
    host,
    sessionsDir: dir,
    model: null,
    effort: null,
    resume: null,
    emit: (line) => lines.push(line),
    ...extra
  });
  const stored = (id = session.id) => JSON.parse(readFileSync(join(dir, id + ".json"), "utf8"));
  return { session, lines, seen, calls, dir, stored };
}
const result = (lines: Line[]) => lines.filter((l) => l.type === "result").at(-1)!;

test("init line carries the session id, provider and model, defaulting to opus", () => {
  const a = setup([]);
  assert.deepEqual(a.lines, [
    {
      type: "system",
      subtype: "init",
      session_id: a.session.id,
      model: DEFAULT_API_MODEL,
      provider: "anthropic"
    }
  ]);
  assert.equal(DEFAULT_API_MODEL, "claude-opus-5-6");
  const b = setup([], { model: "claude-haiku-5-5" });
  assert.equal(b.lines[0]!.model, "claude-haiku-5-5");
  assert.equal(b.session.model, "claude-haiku-5-5");
});

test("a text turn emits stream events, the assistant message and a success result", async () => {
  const s = setup([text("Done.")]);
  await s.session.send("hello");
  const types = s.lines.map((l) => l.type);
  assert.deepEqual(types, ["system", "stream_event", "stream_event", "assistant", "result"]);
  assert.equal(s.lines[1]!.session_id, s.session.id);
  assert.deepEqual(s.lines[3]!.message, {
    role: "assistant",
    content: [{ type: "text", text: "Done." }]
  });
  assert.deepEqual(result(s.lines), {
    type: "result",
    subtype: "success",
    is_error: false,
    session_id: s.session.id
  });
  const saved = s.stored();
  assert.equal(saved.schemaVersion, 1);
  assert.deepEqual(
    saved.messages.map((m: any) => m.role),
    ["user", "assistant"]
  );
  assert.equal(saved.messages[0].content[0].text, "hello");
});

test("a tool turn calls the host, maps text and images, then loops to the answer", async () => {
  const s = setup([toolUse("t1", { x: 2 }), text("All set.")], {}, async () => ({
    content: [
      { type: "text", text: "rendered" },
      { type: "image", data: "AAAA", mimeType: "image/png" },
      { type: "resource", uri: "ignored" }
    ],
    isError: false
  }));
  await s.session.send("go");
  assert.deepEqual(s.calls, [{ name: "ae_status", input: { x: 2 } }]);
  const user = s.lines.find((l) => l.type === "user")!;
  assert.deepEqual(user.message.content, [
    {
      type: "tool_result",
      tool_use_id: "t1",
      is_error: false,
      content: [
        { type: "text", text: "rendered" },
        { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }
      ]
    }
  ]);
  assert.equal(s.seen.length, 2);
  assert.equal(result(s.lines).is_error, false);
  assert.deepEqual(
    s.stored().messages.map((m: any) => m.role),
    ["user", "assistant", "user", "assistant"]
  );
});

test("a host call that throws becomes an error result and the loop continues", async () => {
  const s = setup([toolUse("t1"), text("Sorry.")], {}, async () => {
    throw new Error("bridge down");
  });
  await s.session.send("go");
  const user = s.lines.find((l) => l.type === "user")!;
  assert.deepEqual(user.message.content[0], {
    type: "tool_result",
    tool_use_id: "t1",
    is_error: true,
    content: "bridge down"
  });
  assert.equal(result(s.lines).is_error, false);
  assert.equal(s.seen.length, 2);
});

test("a host isError reply is passed on as an error result", async () => {
  const s = setup([toolUse("t1"), text("ok")], {}, async () => ({
    content: [{ type: "text", text: "nope" }],
    isError: true
  }));
  await s.session.send("go");
  assert.equal(s.lines.find((l) => l.type === "user")!.message.content[0].is_error, true);
});

test("a refusal ends with an error result and leaves valid history", async () => {
  const s = setup([toolUse("t1", {}, "refusal")]);
  await s.session.send("go");
  assert.equal(s.calls.length, 0);
  const r = result(s.lines);
  assert.equal(r.is_error, true);
  assert.equal(r.subtype, "error_during_execution");
  assert.match(r.result, /declined/);
  const messages = s.stored().messages;
  assert.equal(messages.at(-1).role, "user");
  assert.equal(messages.at(-1).content[0].tool_use_id, "t1");
  assert.equal(messages.at(-1).content[0].is_error, true);
});

test("max_tokens with a dangling tool call does not run it and repairs history", async () => {
  const s = setup([toolUse("t1", {}, "max_tokens")]);
  await s.session.send("go");
  assert.equal(s.calls.length, 0);
  assert.match(result(s.lines).result, /output limit/);
  const last = s.stored().messages.at(-1);
  assert.equal(last.role, "user");
  assert.equal(last.content[0].type, "tool_result");
  assert.equal(last.content[0].tool_use_id, "t1");
  assert.equal(last.content[0].is_error, true);
});

test("an API 401 explains the key fix and never contains the key", async () => {
  const error = Object.assign(new Error("invalid x-api-key"), { status: 401 });
  const s = setup([error]);
  // The key lives only in the client the caller built; it must not reach output.
  (s.session as unknown as { key: string }).key = FAKE_KEY;
  await s.session.send("go");
  const r = result(s.lines);
  assert.equal(r.is_error, true);
  assert.match(r.result, /Update the API key for the panel\./);
  assert.ok(!JSON.stringify(s.lines).includes(FAKE_KEY));
  assert.deepEqual(
    s.stored().messages.map((m: any) => m.role),
    ["user"]
  );
});

test("describeError maps statuses and network failures", () => {
  assert.match(
    describeError({ status: 403 }, "Anthropic"),
    /Anthropic refused the key\. Update the API key for the panel\./
  );
  assert.match(describeError({ status: 402 }, "OpenRouter"), /OpenRouter needs credit/);
  assert.match(describeError({ status: 404 }, "Mistral"), /Mistral does not offer/);
  assert.match(describeError({ status: 429 }, "Anthropic"), /rate limit/);
  assert.match(describeError({ status: 529 }, "Anthropic"), /overloaded/);
  assert.match(describeError({ status: 500 }, "Anthropic"), /overloaded/);
  assert.match(
    describeError(Object.assign(new Error("bad"), { status: 400 }), "Anthropic"),
    /returned 400: bad/
  );
  assert.equal(
    describeError(new Error("getaddrinfo ENOTFOUND x"), "Anthropic"),
    "Could not reach Anthropic."
  );
  assert.equal(describeError(new Error("fetch failed"), "Mistral"), "Could not reach Mistral.");
  assert.equal(describeError("weird"), "The request failed.");
  assert.equal(describeError(new Error("x".repeat(500))).length, 300);
});

test("resume loads the saved file and answers a trailing tool call", async () => {
  const first = setup([text("one")]);
  await first.session.send("hi");
  const id = first.session.id;
  // Simulate a process that died mid tool call.
  const saved = first.stored();
  saved.messages.push({
    role: "assistant",
    content: [{ type: "tool_use", id: "tX", name: "ae_status", input: {} }]
  });
  writeFileSync(join(first.dir, id + ".json"), JSON.stringify(saved));
  const { api, seen } = fakeApi([text("back")]);
  const lines: Line[] = [];
  const resumed = createApiSession({
    api,
    host: fakeHost().host,
    sessionsDir: first.dir,
    model: null,
    effort: null,
    resume: id,
    emit: (l) => lines.push(l)
  });
  assert.equal(resumed.id, id);
  assert.equal(lines[0]!.session_id, id);
  await resumed.send("again");
  const messages = seen[0].messages;
  assert.deepEqual(
    messages.map((m: any) => m.role),
    ["user", "assistant", "assistant", "user", "user"]
  );
  assert.deepEqual(messages[3].content[0], {
    type: "tool_result",
    tool_use_id: "tX",
    is_error: true,
    content: messages[3].content[0].content
  });
  assert.match(messages[3].content[0].content, /Stopped before this call returned/);
});

test("resume rejects invalid ids, missing files and unknown schemas", () => {
  const dir = mkdtempSync(join(tmpdir(), "api-session-"));
  const base = {
    api: fakeApi([]).api,
    host: fakeHost().host,
    sessionsDir: dir,
    model: null,
    effort: null,
    emit: () => undefined
  };
  assert.throws(
    () => createApiSession({ ...base, resume: "../../etc/passwd" }),
    /Invalid session id/
  );
  assert.throws(() => createApiSession({ ...base, resume: "not-a-uuid" }), /Invalid session id/);
  const id = "11111111-2222-3333-4444-555555555555";
  writeFileSync(join(dir, id + ".json"), JSON.stringify({ schemaVersion: 2, messages: [] }));
  assert.throws(() => createApiSession({ ...base, resume: id }), /Unreadable conversation/);
});

test("unknown model or effort throws", () => {
  assert.throws(() => setup([], { model: "gpt-9" }), /Unknown model/);
  assert.throws(() => setup([], { effort: "huge" }), /Unknown effort/);
});

const THINKING_BETA = "thinking-binding-controls-2026-08-01";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const DROP_CHANGED_THINKING = {
  type: "adaptive",
  block_binding: { prefix_mismatch_behavior: "drop_block" }
};

test("request params: fallbacks, thinking, effort, system prompt and cache control", async () => {
  const opus = setup([text("a")], { effort: "high" });
  await opus.session.send("x");
  const p = opus.seen[0];
  assert.equal(p.model, "claude-opus-5-6");
  assert.equal(p.fallbacks, "default");
  assert.deepEqual(p.betas, [THINKING_BETA, FALLBACK_BETA]);
  assert.deepEqual(p.thinking, DROP_CHANGED_THINKING);
  assert.deepEqual(p.output_config, { effort: "high" });
  assert.ok(p.system[0].text.startsWith(PANEL_PROMPT));
  assert.ok(p.system[0].text.includes("HOST INSTRUCTIONS"));
  assert.deepEqual(p.system[0].cache_control, { type: "ephemeral" });
  assert.deepEqual(p.cache_control, { type: "ephemeral" });
  assert.deepEqual(p.tools[0], {
    name: "ae_status",
    description: "Status",
    input_schema: { type: "object" }
  });
  for (const model of [
    "claude-sonnet-5-6",
    "claude-fable-5-2",
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-fable-5-1"
  ]) {
    const s = setup([text("a")], { model });
    await s.session.send("x");
    assert.equal(s.seen[0].fallbacks, "default", model);
    assert.equal(s.seen[0].model, model);
    assert.deepEqual(s.seen[0].betas, [THINKING_BETA, FALLBACK_BETA], model);
    assert.deepEqual(s.seen[0].thinking, DROP_CHANGED_THINKING, model);
    assert.ok(!("output_config" in s.seen[0]), "no effort unless set");
  }
  const haiku = setup([text("a")], { model: "claude-haiku-5-5" });
  await haiku.session.send("x");
  assert.deepEqual(haiku.seen[0].betas, [THINKING_BETA]);
  assert.deepEqual(haiku.seen[0].thinking, DROP_CHANGED_THINKING);
  assert.ok(!("fallbacks" in haiku.seen[0]));
});

test("a key file's earlier Claude model is used, and an unknown one is refused", async () => {
  const { api, seen } = fakeApi([text("a")], "claude-opus-5-5");
  const s = setup([], { api });
  assert.equal(s.lines[0]!.model, "claude-opus-5-5");
  await s.session.send("x");
  assert.equal(seen[0].model, "claude-opus-5-5");
  assert.throws(() => setup([], { api: fakeApi([], "claude-opus-1").api }), /Unknown model/);
});

test("the round cap ends a runaway tool loop with an error result", async () => {
  const replies = Array.from({ length: MAX_ROUNDS + 5 }, (_, i) => toolUse("t" + i));
  const s = setup(replies);
  await s.session.send("loop");
  assert.equal(s.calls.length, MAX_ROUNDS);
  assert.equal(s.seen.length, MAX_ROUNDS);
  const r = result(s.lines);
  assert.equal(r.is_error, true);
  assert.match(r.result, new RegExp("Stopped after " + MAX_ROUNDS));
});

test("the same tool error repeated in one request stops the turn early", async () => {
  // A weak model kept resending "schemaVersion": "1" 37 times (Checkpoint 19).
  const replies = Array.from({ length: 10 }, (_, i) => toolUse("t" + i));
  let n = 0;
  const s = setup(replies, {}, async () => ({
    content: [
      {
        type: "text",
        text: JSON.stringify({
          status: "error",
          requestId: "req-" + n++,
          error: { code: "VALIDATION_FAILED", message: "schemaVersion must be the number 1" }
        })
      }
    ],
    isError: true
  }));
  await s.session.send("loop");
  assert.equal(s.calls.length, MAX_SAME_ERROR);
  const r = result(s.lines);
  assert.equal(r.is_error, true);
  assert.equal(r.result, SAME_ERROR_STOP);
});

test("different tool errors and successes do not trip the repeat stop", async () => {
  const replies = [...Array.from({ length: 4 }, (_, i) => toolUse("t" + i)), text("done")];
  let n = 0;
  const s = setup(replies, {}, async () => ({
    content: [{ type: "text", text: "failure " + n++ }],
    isError: true
  }));
  await s.session.send("vary");
  assert.equal(s.calls.length, 4);
  assert.notEqual(result(s.lines).result, SAME_ERROR_STOP);
});

test("toResultContent and repairHistory handle edge cases", () => {
  assert.deepEqual(toResultContent([]), [{ type: "text", text: "(no output)" }]);
  assert.deepEqual(toResultContent([{ type: "image", data: "B", mimeType: "image/jpeg" }]), [
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "B" } }
  ]);
  const clean = [{ role: "user" as const, content: "hi" }];
  assert.equal(repairHistory(clean), clean);
});

test("pruneSessions deletes only session files older than 14 days", () => {
  const dir = mkdtempSync(join(tmpdir(), "api-session-"));
  const now = Date.now();
  const day = 24 * 3600 * 1000;
  const make = (name: string, ageDays: number) => {
    const path = join(dir, name);
    writeFileSync(path, "{}");
    const t = new Date(now - ageDays * day);
    utimesSync(path, t, t);
    return path;
  };
  const old = make("old.json", 15);
  const fresh = make("fresh.json", 13);
  const other = make("old.txt", 30);
  pruneSessions(dir, now);
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(fresh), true);
  assert.equal(existsSync(other), true);
  assert.doesNotThrow(() => pruneSessions(join(dir, "missing"), now));
});

test("a session is saved before init, and resuming an id without a file starts empty", async () => {
  const a = setup([]);
  assert.deepEqual(a.stored(), { schemaVersion: 1, messages: [] });
  const id = "11111111-2222-3333-4444-555555555555";
  const b = setup([text("fresh")], { resume: id });
  assert.equal(b.session.id, id);
  await b.session.send("hello");
  assert.equal(b.seen[0].messages.length, 1);
  assert.equal(result(b.lines).is_error, false);
});

test("a truncated tool call is answered as not run", async () => {
  const s = setup([toolUse("t1", {}, "max_tokens")]);
  await s.session.send("x");
  const last = s.stored().messages.at(-1);
  assert.equal(last.content[0].content, NOT_RUN);
  assert.equal(s.calls.length, 0);
});

test("other stop reasons without tool calls end the turn with an error", async () => {
  const s = setup([text("partial", "pause_turn")]);
  await s.session.send("x");
  assert.equal(result(s.lines).is_error, true);
  assert.match(result(s.lines).result, /stopped early \(pause_turn\)/);
});

test("an empty assistant turn is not stored", async () => {
  const s = setup([{ content: [], stop_reason: "refusal" }, text("ok")]);
  await s.session.send("x");
  assert.deepEqual(
    s.stored().messages.map((m: Line) => m.role),
    ["user"]
  );
  await s.session.send("y");
  assert.equal(result(s.lines).is_error, false);
});

test("a failing save ends the turn with an error instead of rejecting", async () => {
  const s = setup([text("ok")]);
  const { rmSync } = await import("node:fs");
  rmSync(s.dir, { recursive: true, force: true });
  await s.session.send("x");
  assert.equal(result(s.lines).is_error, true);
});

test("Anthropic adapter strips provider_data from stored tool_use blocks before sending", async () => {
  const dir = mkdtempSync(join(tmpdir(), "api-session-"));
  const id = "22222222-2222-3333-4444-555555555555";
  writeFileSync(
    join(dir, id + ".json"),
    JSON.stringify({
      schemaVersion: 1,
      messages: [
        { role: "user", content: [{ type: "text", text: "hi" }] },
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "call_1",
              name: "ae_status",
              input: { a: 1 },
              provider_data: { extra_content: { google: { thought_signature: "sig-xyz" } } }
            }
          ]
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "call_1",
              is_error: false,
              content: [{ type: "text", text: "ok" }]
            }
          ]
        }
      ]
    })
  );
  const { api, seen } = fakeApi([text("done")]);
  const lines: Line[] = [];
  const session = createApiSession({
    api,
    host: fakeHost().host,
    sessionsDir: dir,
    model: null,
    effort: null,
    resume: id,
    emit: (l) => lines.push(l)
  });
  await session.send("next");
  const sentToolUse = seen[0].messages[1].content[0];
  assert.equal(sentToolUse.type, "tool_use");
  assert.equal("provider_data" in sentToolUse, false);
  // Stored history keeps provider_data intact for any future resume by the original provider.
  const stored = JSON.parse(readFileSync(join(dir, id + ".json"), "utf8"));
  assert.deepEqual(stored.messages[1].content[0].provider_data, {
    extra_content: { google: { thought_signature: "sig-xyz" } }
  });
});

test("non-Anthropic providers accept any validModelId and require a model", () => {
  const dir = mkdtempSync(join(tmpdir(), "api-session-"));
  const makeApi = (defaultModel: string | null): ModelApi => ({
    provider: "mistral",
    label: "Mistral",
    defaultModel,
    async turn() {
      return { content: [{ type: "text", text: "ok" }], stopReason: "end_turn" };
    }
  });
  assert.throws(
    () =>
      createApiSession({
        api: makeApi(null),
        host: fakeHost().host,
        sessionsDir: dir,
        model: null,
        effort: null,
        resume: null,
        emit: () => undefined
      }),
    /No model is configured for this API key\./
  );
  const lines: Line[] = [];
  const session = createApiSession({
    api: makeApi("mistral-large-latest"),
    host: fakeHost().host,
    sessionsDir: dir,
    model: null,
    effort: null,
    resume: null,
    emit: (l) => lines.push(l)
  });
  assert.equal(session.model, "mistral-large-latest");
  assert.equal(lines[0]!.provider, "mistral");
  assert.throws(
    () =>
      createApiSession({
        api: makeApi("mistral-large-latest"),
        host: fakeHost().host,
        sessionsDir: dir,
        model: "bad model with spaces",
        effort: null,
        resume: null,
        emit: () => undefined
      }),
    /Unknown model/
  );
});

test("createAnthropicApi sends output_config.effort only for Anthropic thinking levels", async () => {
  const { api, seen } = fakeApi([
    { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" },
    { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" },
    { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" }
  ]);
  const base = {
    model: "claude-sonnet-5-5",
    system: "sys",
    tools: [],
    messages: [{ role: "user" as const, content: "hi" }]
  };
  await api.turn({ ...base, effort: "high" }, () => {});
  await api.turn({ ...base, effort: "on" }, () => {});
  await api.turn({ ...base, effort: "off" }, () => {});

  assert.deepEqual(seen[0].output_config, { effort: "high" });
  assert.equal("output_config" in seen[1], false);
  assert.equal("output_config" in seen[2], false);
});

test("system prompt uses ask_comp_settings instruction only when the tool is present", async () => {
  const dir = mkdtempSync(join(tmpdir(), "api-session-comp-"));
  const { api, seen } = fakeApi([text("ok")]);
  const host: ToolHost = {
    tools: [
      { name: "ae_status", description: "Status", inputSchema: { type: "object" } },
      { name: "ask_comp_settings", description: "Comp choices", inputSchema: { type: "object" } }
    ],
    instructions: "HOST",
    async call() {
      return { content: [{ type: "text", text: "ok" }], isError: false };
    }
  };
  const session = createApiSession({
    api,
    host,
    sessionsDir: dir,
    model: null,
    effort: null,
    resume: null,
    emit: () => undefined
  });
  await session.send("make a comp");
  const sysText: string = seen[0].system[0].text;
  assert.match(sysText, /call ask_comp_settings \(with matchCompId when the user is in a comp\)/);
  assert.match(sysText, /never pick them yourself/);
  assert.ok(!PANEL_PROMPT.includes("ask_comp_settings"), "Claude Code prompt stays unchanged");
});

test("long session with 13 renders goes back to the newest 2 images for Anthropic while keeping stored history", async () => {
  const dir = mkdtempSync(join(tmpdir(), "api-session-prune-"));
  const replies: Reply[] = [];
  for (let i = 1; i <= 13; i++) {
    replies.push({
      content: [
        { type: "tool_use", id: `toolu_${i}`, name: "ae_render_frame", input: { frame: i } }
      ],
      stop_reason: "tool_use"
    });
  }
  replies.push(text("Done."));
  const { api, seen } = fakeApi(replies);
  let renderCount = 0;
  const host: ToolHost = {
    tools: [{ name: "ae_render_frame", description: "Render", inputSchema: { type: "object" } }],
    instructions: "",
    async call() {
      renderCount++;
      return {
        content: [
          { type: "text", text: `{"status":"ok","frame":${renderCount}}` },
          { type: "image", data: `ANTHROPIC_IMG_${renderCount}`, mimeType: "image/png" }
        ],
        isError: false
      };
    }
  };
  const session = createApiSession({
    api,
    host,
    sessionsDir: dir,
    model: null,
    effort: null,
    resume: null,
    emit: () => undefined
  });

  await session.send("render 13 frames");
  assert.equal(seen.length, 14);

  const sentImages: string[] = [];
  let prunedNotes = 0;
  for (const msg of seen[13].messages as { role: string; content: unknown }[]) {
    if (msg.role !== "user" || !Array.isArray(msg.content)) continue;
    for (const block of msg.content as { type?: string; content?: unknown }[]) {
      if (block.type !== "tool_result" || !Array.isArray(block.content)) continue;
      for (const part of block.content as {
        type?: string;
        text?: string;
        source?: { data?: string };
      }[]) {
        if (part.type === "image" && part.source?.data) sentImages.push(part.source.data);
        if (part.type === "text" && part.text === PRUNED_IMAGE_NOTE) prunedNotes++;
      }
    }
  }
  assert.deepEqual(sentImages, ["ANTHROPIC_IMG_12", "ANTHROPIC_IMG_13"]);
  assert.equal(prunedNotes, 11);
  // Pruning changes earlier turns, so every request asks to drop the thinking
  // bound to them instead of failing with a 400.
  for (const params of seen) assert.deepEqual(params.thinking, DROP_CHANGED_THINKING);

  const stored = readFileSync(join(dir, `${session.id}.json`), "utf8");
  for (let i = 1; i <= 13; i++) {
    assert.ok(stored.includes(`ANTHROPIC_IMG_${i}`), `stored session keeps ANTHROPIC_IMG_${i}`);
  }
  // Sanity-check direct export doesn't mutate its input.
  assert.equal(pruneToolResultImages([]).length, 0);
});
