import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { LIMITS } from "@motion-mcp/contracts";
import { setExpressionsOverride, type PlanHost } from "@motion-mcp/core";
import { TOOLS } from "../../apps/mcp-server/src/server";
import {
  MCP_PATH,
  startMcpHttp,
  type McpHttpHandle
} from "../../apps/ae-panel/src/bridge/mcp-http";
import { FakeAe } from "../fake-ae/fake-ae";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);

const token = "c".repeat(64); // Test-only fake value, never a real pairing token.
const wrongToken = "d".repeat(64);

async function setup(t: TestContext, host: PlanHost = new FakeAe()): Promise<McpHttpHandle> {
  const handle = await startMcpHttp({ port: 0, token, host });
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

test("the adapter streams an SSE response through unchanged", async (t) => {
  const handle = await setup(t);
  const reply = await raw(handle, { headers: authHeaders(), body: listToolsBody });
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

test("an oversize body gets 413", async (t) => {
  const handle = await setup(t);
  const oversize = Buffer.alloc(LIMITS.jsonBytes + 1, 0x61);
  const reply = await raw(handle, { headers: authHeaders(), body: oversize });
  assert.equal(reply.status, 413);
  assert.ok(!reply.body.includes(token));
});

test("only POST/GET/DELETE on /mcp are served", async (t) => {
  const handle = await setup(t);
  const otherPath = await raw(handle, { headers: authHeaders(), path: "/", body: initializeBody });
  assert.equal(otherPath.status, 404);
  const put = await raw(handle, { method: "PUT", headers: authHeaders(), body: initializeBody });
  assert.equal(put.status, 405);
  assert.match(String(put.headers.allow), /POST/);
  const get = await raw(handle, {
    method: "GET",
    headers: { authorization: "Bearer " + token, accept: "text/event-stream" },
    firstChunk: true
  });
  assert.equal(get.status, 200);
  assert.match(String(get.headers["content-type"]), /^text\/event-stream/);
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
