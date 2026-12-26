import assert from "node:assert/strict";
import { Agent as HttpAgent, request as httpRequest, type ClientRequest } from "node:http";
import { connect as netConnect } from "node:net";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { LIMITS, type HostReply, type HostRequest } from "@motion-mcp/contracts";
import { setExpressionsOverride, type PlanHost } from "@motion-mcp/core";
import { TOOLS } from "../../../apps/mcp-server/src/server";
import {
  MAX_SESSIONS,
  MCP_PATH,
  startMcpHttp,
  type McpHttpHandle,
  type McpHttpOptions
} from "../../../apps/ae-panel/src/bridge/mcp-http";
import { FakeAe } from "../../fake-ae/fake-ae";
import { title } from "../../fixtures/plans";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);

const token = "c".repeat(64); // Test-only fake value, never a real pairing token.
const wrongToken = "d".repeat(64);

async function setup(
  t: TestContext,
  host: PlanHost = new FakeAe(),
  extra: Partial<McpHttpOptions> = {}
): Promise<McpHttpHandle> {
  const handle = await startMcpHttp({ port: 0, token, host, ...extra });
  t.after(async () => {
    await handle.close();
  });
  return handle;
}
function authHeaders(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    authorization: "Bearer " + token,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...overrides
  };
}
interface RawReply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}
function raw(
  handle: McpHttpHandle,
  options: {
    method?: string;
    path?: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
    /** For endless SSE streams: resolve on the first chunk, then hang up. */
    firstChunk?: boolean;
  }
): Promise<RawReply> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port: handle.port,
        path: options.path ?? MCP_PATH,
        method: options.method ?? "POST",
        headers: { host: "127.0.0.1:" + handle.port, ...options.headers }
      },
      (res) => {
        const chunks: Buffer[] = [];
        const finish = (): void => {
          if (settled) return;
          settled = true;
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8")
          });
        };
        // An endless SSE stream sends no chunk before the keep-alive: hang up
        // as soon as the response headers prove the stream opened.
        if (options.firstChunk === true) {
          req.destroy();
          finish();
          return;
        }
        res.on("data", (chunk) => chunks.push(chunk as Buffer));
        res.on("end", finish);
      }
    );
    req.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}
const initializeBody = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "test", version: "0.0.0" }
  }
});
const listToolsBody = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });

async function sdkClient(handle: McpHttpHandle, auth: string = token): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(
    new URL("http://127.0.0.1:" + handle.port + MCP_PATH),
    { requestInit: { headers: { authorization: "Bearer " + auth } } }
  );
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

test("initialize + tools/list over HTTP return the same tools as the stdio server", async (t) => {
  const handle = await setup(t);
  const client = await sdkClient(handle);
  t.after(() => client.close());
  assert.equal(client.getServerVersion()?.name, "motion-mcp");
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    TOOLS.map((tool) => tool.name)
  );
  // A real tool round trip through the SSE stream, against the fake host.
  const status = (await client.callTool({ name: "ae_status", arguments: {} })) as {
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  assert.equal(status.isError, false);
  assert.equal(JSON.parse(status.content[0]!.text).connected, true);
});

async function initSession(handle: McpHttpHandle): Promise<string> {
  const reply = await raw(handle, { headers: authHeaders(), body: initializeBody });
  assert.equal(reply.status, 200);
  const sessionId = reply.headers["mcp-session-id"];
  assert.equal(typeof sessionId, "string");
  return sessionId as string;
}

test("the adapter streams an SSE response through unchanged", async (t) => {
  const handle = await setup(t);
  const sessionId = await initSession(handle);
  const reply = await raw(handle, {
    headers: authHeaders({ "mcp-session-id": sessionId }),
    body: listToolsBody
  });
  assert.equal(reply.status, 200);
  assert.match(String(reply.headers["content-type"]), /^text\/event-stream/);
  const events = reply.body
    .split("\n\n")
    .filter((block) => block.startsWith("event: message\n"))
    .map((block) => block.slice("event: message\ndata: ".length));
  assert.ok(events.length >= 1, "at least one SSE message event");
  const messages = events.map(
    (data) =>
      JSON.parse(data) as { jsonrpc: string; id: number; result?: { tools?: { name: string }[] } }
  );
  for (const message of messages) assert.equal(message.jsonrpc, "2.0");
  const response = messages.find((message) => message.id === 2);
  assert.ok(response?.result?.tools !== undefined);
  assert.deepEqual(
    response.result.tools.map((tool) => tool.name),
    TOOLS.map((tool) => tool.name)
  );
});

test("missing or wrong bearer token gets 401 with no detail and never the token", async (t) => {
  const handle = await setup(t);
  const missing = await raw(handle, {
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: initializeBody
  });
  assert.equal(missing.status, 401);
  const wrong = await raw(handle, {
    headers: authHeaders({ authorization: "Bearer " + wrongToken }),
    body: initializeBody
  });
  assert.equal(wrong.status, 401);
  const malformed = await raw(handle, {
    headers: authHeaders({ authorization: token }),
    body: initializeBody
  });
  assert.equal(malformed.status, 401);
  for (const reply of [missing, wrong, malformed]) {
    assert.ok(!reply.body.includes(token), "token must not appear in a 401 body");
    assert.ok(!reply.body.includes(wrongToken));
    assert.equal(reply.body, missing.body, "401 body is the same fixed text");
  }
});

test("a foreign Host or Origin gets 403; localhost variants pass", async (t) => {
  const handle = await setup(t);
  const badHost = await raw(handle, {
    headers: authHeaders({ host: "evil.example.com" }),
    body: initializeBody
  });
  assert.equal(badHost.status, 403);
  const badOrigin = await raw(handle, {
    headers: authHeaders({ origin: "https://evil.example" }),
    body: initializeBody
  });
  assert.equal(badOrigin.status, 403);
  for (const reply of [badHost, badOrigin]) assert.ok(!reply.body.includes(token));
  const localhostHost = await raw(handle, {
    headers: authHeaders({ host: "localhost:" + handle.port }),
    body: initializeBody
  });
  assert.equal(localhostHost.status, 200);
  const localhostOrigin = await raw(handle, {
    headers: authHeaders({ origin: "http://localhost:" + handle.port }),
    body: initializeBody
  });
  assert.equal(localhostOrigin.status, 200);
});

test("an oversize body gets 413 with connection: close", async (t) => {
  const handle = await setup(t);
  const oversize = Buffer.alloc(LIMITS.jsonBytes + 1, 0x61);
  const reply = await raw(handle, { headers: authHeaders(), body: oversize });
  assert.equal(reply.status, 413);
  assert.equal(reply.headers.connection, "close");
  assert.ok(!reply.body.includes(token));
});

test("only POST/GET/DELETE on /mcp are served", async (t) => {
  const handle = await setup(t);
  const otherPath = await raw(handle, { headers: authHeaders(), path: "/", body: initializeBody });
  assert.equal(otherPath.status, 404);
  const put = await raw(handle, { method: "PUT", headers: authHeaders(), body: initializeBody });
  assert.equal(put.status, 405);
  assert.match(String(put.headers.allow), /POST/);
  const sessionId = await initSession(handle);
  const get = await raw(handle, {
    method: "GET",
    headers: {
      authorization: "Bearer " + token,
      accept: "text/event-stream",
      "mcp-session-id": sessionId
    },
    firstChunk: true
  });
  assert.equal(get.status, 200);
  assert.match(String(get.headers["content-type"]), /^text\/event-stream/);
  const del = await raw(handle, {
    method: "DELETE",
    headers: { authorization: "Bearer " + token, "mcp-session-id": sessionId }
  });
  assert.equal(del.status, 200);
  const afterDelete = await raw(handle, {
    headers: authHeaders({ "mcp-session-id": sessionId }),
    body: listToolsBody
  });
  assert.equal(afterDelete.status, 404);
});

test("the pairing token never appears in any response body", async (t) => {
  const handle = await setup(t);
  const bodies: string[] = [];
  const collect = async (options: Parameters<typeof raw>[1]): Promise<void> => {
    bodies.push((await raw(handle, options)).body);
  };
  await collect({ headers: authHeaders(), body: initializeBody });
  await collect({ headers: authHeaders(), body: listToolsBody });
  await collect({
    headers: { accept: "application/json, text/event-stream" },
    body: initializeBody
  });
  await collect({
    headers: authHeaders({ authorization: "Bearer " + wrongToken }),
    body: initializeBody
  });
  await collect({ headers: authHeaders({ host: "rebind.example" }), body: initializeBody });
  await collect({
    headers: authHeaders({ origin: "http://rebind.example" }),
    body: initializeBody
  });
  await collect({ method: "PUT", headers: authHeaders(), body: initializeBody });
  await collect({ path: "/admin", headers: authHeaders(), body: initializeBody });
  await collect({ headers: authHeaders(), body: Buffer.alloc(LIMITS.jsonBytes + 1, 0x61) });
  // The token the client sends back is its own header value; no body echoes it.
  for (const body of bodies) assert.ok(!body.includes(token), JSON.stringify(body.slice(0, 200)));
});

test("works when Request.prototype.body is undefined (Chromium 99) and invalid JSON returns fixed -32700", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(Request.prototype, "body");
  Object.defineProperty(Request.prototype, "body", {
    configurable: true,
    get: () => undefined
  });
  t.after(() => {
    if (descriptor !== undefined) Object.defineProperty(Request.prototype, "body", descriptor);
    else delete (Request.prototype as { body?: unknown }).body;
  });

  const handle = await setup(t);
  const badJson = await raw(handle, { headers: authHeaders(), body: "{bad-secret-echo" });
  assert.equal(badJson.status, 400);
  assert.equal(
    badJson.body,
    '{"jsonrpc":"2.0","error":{"code":-32700,"message":"Parse error"},"id":null}'
  );

  const client = await sdkClient(handle);
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.equal(tools.length, TOOLS.length);
  const status = (await client.callTool({ name: "ae_status", arguments: {} })) as {
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  assert.equal(status.isError, false);
  assert.equal(JSON.parse(status.content[0]!.text).connected, true);
});

test("stateful sessions: per-session state, max 8 cap, unknown session 404", async (t) => {
  const handle = await setup(t, new FakeAe());

  // Unknown session ID gets 404.
  const unknown = await raw(handle, {
    headers: authHeaders({ "mcp-session-id": "nonexistent-session" }),
    body: listToolsBody
  });
  assert.equal(unknown.status, 404);

  // Per-session state: ae_apply_plan in session A shows in A's ae_undo_last, not B's.
  const clientA = await sdkClient(handle);
  const clientB = await sdkClient(handle);
  t.after(async () => {
    await clientA.close().catch(() => undefined);
    await clientB.close().catch(() => undefined);
  });
  const comps = await clientA.callTool({ name: "ae_list_comps", arguments: {} });
  const compData = JSON.parse((comps.content as { text: string }[])[0]!.text) as {
    comps: { id: number }[];
  };
  const compId = compData.comps[0]!.id;
  const inspected = await clientA.callTool({ name: "ae_inspect_comp", arguments: { compId } });
  const rev = (
    JSON.parse((inspected.content as { text: string }[])[0]!.text) as { revision: string }
  ).revision;
  const applyRes = await clientA.callTool({
    name: "ae_apply_plan",
    arguments: {
      plan: {
        schemaVersion: 1,
        intent: "session A marker",
        target: { compId, expectRevision: rev },
        assumptions: [],
        operations: [title]
      }
    }
  });
  assert.equal(applyRes.isError, false);
  const undoA = JSON.parse(
    (
      (await clientA.callTool({ name: "ae_undo_last", arguments: {} })).content as {
        text: string;
      }[]
    )[0]!.text
  ) as { lastPlan: { intent: string } | null };
  const undoB = JSON.parse(
    (
      (await clientB.callTool({ name: "ae_undo_last", arguments: {} })).content as {
        text: string;
      }[]
    )[0]!.text
  ) as { lastPlan: { intent: string } | null };
  assert.equal(undoA.lastPlan?.intent, "session A marker");
  assert.equal(undoB.lastPlan, null);

  // Fill remaining slots up to MAX_SESSIONS (8).
  const extraSessions: string[] = [];
  for (let i = 2; i < MAX_SESSIONS; i++) extraSessions.push(await initSession(handle));
  // At the cap a new initialize evicts the longest-idle session without an open
  // stream instead of refusing with 503. The SDK clients hold an open GET
  // listen stream, so the oldest raw session (extraSessions[0]) is evicted.
  const ninth = await raw(handle, { headers: authHeaders(), body: initializeBody });
  assert.equal(ninth.status, 200);
  const evicted = await raw(handle, {
    headers: authHeaders({ "mcp-session-id": extraSessions[0]! }),
    body: listToolsBody
  });
  assert.equal(evicted.status, 404);
  assert.match(evicted.body, /Session not found/);
  assert.equal((await clientA.callTool({ name: "ae_status", arguments: {} })).isError, false);
  assert.equal((await clientB.callTool({ name: "ae_status", arguments: {} })).isError, false);

  // DELETE frees a slot.
  const del = await raw(handle, {
    method: "DELETE",
    headers: { authorization: "Bearer " + token, "mcp-session-id": extraSessions[1]! }
  });
  assert.equal(del.status, 200);
  const replacement = await initSession(handle);
  assert.ok(replacement.length > 0);
});

// Opens a GET /mcp SSE stream and resolves once the server has answered with
// response headers (so the session's open-stream count is already incremented).
function openStream(handle: McpHttpHandle, sessionId: string): Promise<ClientRequest> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port: handle.port,
        path: MCP_PATH,
        method: "GET",
        headers: {
          host: "127.0.0.1:" + handle.port,
          authorization: "Bearer " + token,
          accept: "text/event-stream",
          "mcp-session-id": sessionId
        }
      },
      (res) => {
        res.on("error", () => undefined);
        res.resume();
        resolve(req);
      }
    );
    req.on("error", reject);
    req.end();
  });
}
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
function sessionPost(handle: McpHttpHandle, sessionId: string): Promise<RawReply> {
  return raw(handle, {
    headers: authHeaders({ "mcp-session-id": sessionId }),
    body: listToolsBody
  });
}

test("at the cap a new initialize evicts the longest-idle session without an open stream", async (t) => {
  const handle = await setup(t);
  const sessions: string[] = [];
  for (let i = 0; i < MAX_SESSIONS; i++) {
    sessions.push(await initSession(handle));
    await sleep(15); // distinct lastActivity per session
  }
  // The oldest session holds an open SSE stream; stream-less sessions are
  // evicted first, so the next-oldest (sessions[1]) goes, not sessions[0].
  const stream = await openStream(handle, sessions[0]!);
  t.after(() => stream.destroy());
  const fresh = await raw(handle, { headers: authHeaders(), body: initializeBody });
  assert.equal(fresh.status, 200);
  const evicted = await sessionPost(handle, sessions[1]!);
  assert.equal(evicted.status, 404);
  assert.match(evicted.body, /Session not found/);
  assert.equal((await sessionPost(handle, sessions[0]!)).status, 200);
  for (const id of sessions.slice(2)) assert.equal((await sessionPost(handle, id)).status, 200);
  const freshId = fresh.headers["mcp-session-id"];
  assert.equal(typeof freshId, "string");
  assert.equal((await sessionPost(handle, freshId as string)).status, 200);
});

test("a session with an open stream is evicted only when every idle session has one", async (t) => {
  const handle = await setup(t);
  const sessions: string[] = [];
  for (let i = 0; i < MAX_SESSIONS; i++) {
    sessions.push(await initSession(handle));
    await sleep(15);
  }
  const streams: ClientRequest[] = [];
  t.after(() => {
    for (const stream of streams) stream.destroy();
  });
  // Open a stream on every session, oldest first, so sessions[0] is longest idle.
  for (const id of sessions) {
    streams.push(await openStream(handle, id));
    await sleep(15);
  }
  const fresh = await raw(handle, { headers: authHeaders(), body: initializeBody });
  assert.equal(fresh.status, 200);
  const evicted = await sessionPost(handle, sessions[0]!);
  assert.equal(evicted.status, 404);
  assert.match(evicted.body, /Session not found/);
  for (const id of sessions.slice(1)) assert.equal((await sessionPost(handle, id)).status, 200);
});

test("busy sessions are never evicted: 503 naming the retry when all 8 run a request", async (t) => {
  const fake = new FakeAe();
  let release!: () => void;
  let hung = false;
  const hostStarted = new Promise<void>((resolve) => {
    const origRequest = fake.request.bind(fake);
    fake.request = async (req: HostRequest, pin?: string): Promise<HostReply> => {
      if (req.method === "listComps" && !hung) {
        hung = true;
        resolve();
        await new Promise<void>((done) => {
          release = done;
        });
      }
      return origRequest(req, pin);
    };
  });
  const handle = await setup(t, fake);
  const sessions: string[] = [];
  for (let i = 0; i < MAX_SESSIONS; i++) sessions.push(await initSession(handle));
  // One hanging tool call per session: the first reaches the host, the rest
  // wait in the shared tool gate; every POST stays in flight (activePosts > 0).
  const callBody = JSON.stringify({
    jsonrpc: "2.0",
    id: 9,
    method: "tools/call",
    params: { name: "ae_list_comps", arguments: {} }
  });
  const pending = sessions.map((id) =>
    raw(handle, { headers: authHeaders({ "mcp-session-id": id }), body: callBody })
  );
  t.after(() => release?.());
  await hostStarted;
  await sleep(150); // let the other seven POSTs register as in flight
  const ninth = await raw(handle, { headers: authHeaders(), body: initializeBody });
  assert.equal(ninth.status, 503);
  assert.equal(
    ninth.body,
    "Too many sessions: all " +
      MAX_SESSIONS +
      " sessions are running a request; retry when one finishes.\n"
  );
  release();
  for (const reply of await Promise.all(pending)) assert.equal(reply.status, 200);
  // No busy session was evicted.
  for (const id of sessions) assert.equal((await sessionPost(handle, id)).status, 200);
});

test("concurrent initializes at the cap never exceed it or evict the same session twice", async (t) => {
  const handle = await setup(t);
  const sessions: string[] = [];
  for (let i = 0; i < MAX_SESSIONS; i++) sessions.push(await initSession(handle));
  const fresh = await Promise.all(
    Array.from({ length: 4 }, () => raw(handle, { headers: authHeaders(), body: initializeBody }))
  );
  for (const reply of fresh) assert.equal(reply.status, 200);
  const freshIds = fresh.map((reply) => reply.headers["mcp-session-id"] as string);
  assert.equal(new Set(freshIds).size, 4);
  // The four longest-idle originals were evicted, each exactly once.
  for (const id of sessions.slice(0, 4)) assert.equal((await sessionPost(handle, id)).status, 404);
  for (const id of sessions.slice(4)) assert.equal((await sessionPost(handle, id)).status, 200);
  for (const id of freshIds) assert.equal((await sessionPost(handle, id)).status, 200);
  // Exactly MAX_SESSIONS live sessions among all known ids: the cap held.
  const live = await Promise.all(
    [...sessions, ...freshIds].map(async (id) => (await sessionPost(handle, id)).status === 200)
  );
  assert.equal(live.filter(Boolean).length, MAX_SESSIONS);
});

// Own handle with a short idle time: a slow CI runner must not expire the
// sessions the test above still uses between its calls.
test("stateful sessions: an idle session is closed after sessionIdleMs", async (t) => {
  const handle = await setup(t, new FakeAe(), { sessionIdleMs: 50 });
  const session = await initSession(handle);
  await new Promise((resolve) => setTimeout(resolve, 400));
  const expired = await raw(handle, {
    headers: authHeaders({ "mcp-session-id": session }),
    body: listToolsBody
  });
  assert.equal(expired.status, 404);
});

test("shared toolGate: ae_status answers busy during another session's tool and aborting a waiter does not cancel the runner", async (t) => {
  const fake = new FakeAe();
  let releaseSlow!: () => void;
  const slowStarted = new Promise<void>((resolve) => {
    const origRequest = fake.request.bind(fake);
    fake.request = async (req: HostRequest, pin?: string): Promise<HostReply> => {
      if (req.method === "applyBatch") {
        resolve();
        await new Promise<void>((done) => {
          releaseSlow = done;
        });
      }
      return origRequest(req, pin);
    };
  });
  let cancelled = false;
  const host: PlanHost = {
    request: (req, pin) => fake.request(req, pin),
    cancelMutation: () => {
      cancelled = true;
    }
  };
  const handle = await setup(t, host);
  const clientA = await sdkClient(handle);
  const clientB = await sdkClient(handle);
  t.after(async () => {
    releaseSlow?.();
    await clientA.close().catch(() => undefined);
    await clientB.close().catch(() => undefined);
  });

  const inspected = await clientA.callTool({ name: "ae_inspect_comp", arguments: {} });
  const inspectedData = JSON.parse((inspected.content as { text: string }[])[0]!.text) as {
    compId: number;
    revision: string;
  };

  // Start slow mutation on session A.
  const callA = clientA.callTool({
    name: "ae_apply_plan",
    arguments: {
      plan: {
        schemaVersion: 1,
        intent: "slow plan",
        target: { compId: inspectedData.compId, expectRevision: inspectedData.revision },
        assumptions: [],
        operations: [title]
      }
    }
  });
  await slowStarted;

  // Session B's ae_status reports statusWhileBusy without touching the host.
  const statusB = await clientB.callTool({ name: "ae_status", arguments: {} });
  const statusData = JSON.parse((statusB.content as { text: string }[])[0]!.text) as {
    busy?: { method: string };
  };
  assert.equal(statusData.busy?.method, "ae_apply_plan");

  // Session B's waiting tool call is aborted; host.cancelMutation must NOT be called.
  const abortB = new AbortController();
  const callB = clientB
    .callTool(
      {
        name: "ae_apply_plan",
        arguments: {
          plan: {
            schemaVersion: 1,
            intent: "waiting plan",
            target: { compId: inspectedData.compId, expectRevision: inspectedData.revision },
            assumptions: [],
            operations: [title]
          }
        }
      },
      undefined,
      { signal: abortB.signal }
    )
    .catch((error: unknown) => error);
  await new Promise((resolve) => setTimeout(resolve, 25));
  abortB.abort();
  await callB;
  assert.equal(cancelled, false);

  releaseSlow();
  const resA = await callA;
  assert.equal(resA.isError, false);
});

test("the handle exposes the tool gate the sessions share, so a panel preview queues behind them", async (t) => {
  const fake = new FakeAe();
  let releaseSlow!: () => void;
  const slowStarted = new Promise<void>((resolve) => {
    const origRequest = fake.request.bind(fake);
    fake.request = async (req: HostRequest, pin?: string): Promise<HostReply> => {
      if (req.method === "applyBatch") {
        resolve();
        await new Promise<void>((done) => {
          releaseSlow = done;
        });
      }
      return origRequest(req, pin);
    };
  });
  const handle = await setup(t, fake);
  const client = await sdkClient(handle);
  t.after(() => client.close().catch(() => undefined));

  const inspected = await client.callTool({ name: "ae_inspect_comp", arguments: {} });
  const inspectedData = JSON.parse((inspected.content as { text: string }[])[0]!.text) as {
    compId: number;
    revision: string;
  };
  const callA = client.callTool({
    name: "ae_apply_plan",
    arguments: {
      plan: {
        schemaVersion: 1,
        intent: "slow plan",
        target: { compId: inspectedData.compId, expectRevision: inspectedData.revision },
        assumptions: [],
        operations: [title]
      }
    }
  });
  await slowStarted;
  // The session's tool call holds the very gate the handle exposes.
  assert.equal(handle.toolGate.holder()?.tool, "ae_apply_plan");
  // A preview-style acquire (template-preview.ts passes this gate to its
  // server) waits instead of running alongside the session.
  let acquired = false;
  const waiting = handle.toolGate.acquire("previewTemplate").then((ok) => {
    acquired = ok;
    return ok;
  });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(acquired, false);
  releaseSlow();
  await callA;
  assert.equal(await waiting, true);
  assert.equal(handle.toolGate.holder()?.tool, "previewTemplate");
  handle.toolGate.release();
  assert.equal(handle.toolGate.holder(), undefined);
});

test("close() with open keep-alive and GET /mcp SSE stream resolves within 1 s and frees the port", async (t) => {
  const handle = await startMcpHttp({ port: 0, token, host: new FakeAe() });
  const port = handle.port;
  const sessionId = await initSession(handle);

  // Open keep-alive socket + open GET /mcp SSE stream.
  const agent = new HttpAgent({ keepAlive: true });
  t.after(() => agent.destroy());
  await new Promise<void>((resolve) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path: MCP_PATH,
        method: "GET",
        agent,
        headers: {
          host: "127.0.0.1:" + port,
          authorization: "Bearer " + token,
          accept: "text/event-stream",
          "mcp-session-id": sessionId
        }
      },
      (res) => {
        assert.equal(res.statusCode, 200);
        res.on("error", () => undefined);
        resolve();
      }
    );
    req.on("error", () => undefined);
    req.end();
  });

  const started = Date.now();
  await handle.close();
  assert.ok(Date.now() - started < 1000, "close() must resolve within 1 s");

  // Port can be bound again immediately.
  const rebound = await startMcpHttp({ port, token, host: new FakeAe() });
  await rebound.close();
});

test("client disconnecting mid-stream does not hang writeResponse or close()", async (t) => {
  const handle = await setup(t);
  const sessionId = await initSession(handle);
  await new Promise<void>((resolve, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port: handle.port,
        path: MCP_PATH,
        method: "POST",
        headers: authHeaders({ "mcp-session-id": sessionId })
      },
      (res) => {
        res.on("error", () => undefined);
        req.destroy();
        resolve();
      }
    );
    req.on("error", reject);
    req.write(listToolsBody);
    req.end();
  });
  await handle.close();
});

test("WHATWG-invalid header value is dropped instead of returning 500", async (t) => {
  const handle = await setup(t);
  const rawResponse = await new Promise<string>((resolve, reject) => {
    const socket = netConnect(handle.port, "127.0.0.1", () => {
      const payload =
        "POST " +
        MCP_PATH +
        " HTTP/1.1\r\n" +
        "Host: 127.0.0.1:" +
        handle.port +
        "\r\n" +
        "Authorization: Bearer " +
        token +
        "\r\n" +
        "Accept: application/json, text/event-stream\r\n" +
        "Content-Type: application/json\r\n" +
        "Last-Event-Id: \u2603\r\n" +
        "Content-Length: " +
        Buffer.byteLength(initializeBody) +
        "\r\n" +
        "Connection: close\r\n\r\n" +
        initializeBody;
      socket.write(payload);
    });
    const chunks: Buffer[] = [];
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    socket.on("error", reject);
  });
  assert.match(rawResponse, /^HTTP\/1\.1 200 /);
});

test("EADDRINUSE on listen rejects without printing MCP HTTP server error", async (t) => {
  const first = await setup(t);
  const chunks: string[] = [];
  const origWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  }) as typeof process.stderr.write;
  t.after(() => {
    process.stderr.write = origWrite;
  });
  await assert.rejects(
    startMcpHttp({ port: first.port, token, host: new FakeAe() }),
    (error: unknown) => (error as { code?: string }).code === "EADDRINUSE"
  );
  assert.equal(
    chunks.some((c) => c.includes("MCP HTTP server error")),
    false
  );
});
