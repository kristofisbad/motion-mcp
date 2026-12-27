import assert from "node:assert/strict";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import {
  AE_NOT_CONNECTED_HINT,
  AeBridgeClient,
  MotionAgentError,
  startBridge,
  type BridgeHandle
} from "@motion-mcp/core";
import {
  BUILD_ID,
  agentError,
  errorResult,
  frame,
  parseEnvelope,
  type HostBatch,
  type Envelope,
  type HostResult
} from "@motion-mcp/contracts";

const token = "b".repeat(64); // Test-only, never used for an installed panel.
function ok(requestId: string): HostResult {
  const value = errorResult(requestId, agentError("HOST_EXCEPTION", "test"));
  delete value.error;
  value.status = "ok";
  value.data = { aeVersion: "fake-AE" };
  return value;
}
// Port 0 lets the OS pick; it once picked 38421, which clients refuse as
// figma-to-ae's reserved port (CI flake 2026-12-14). Pick again then.
async function startTestBridge(
  options: Omit<Parameters<typeof startBridge>[0], "port">
): Promise<BridgeHandle> {
  let bridge = await startBridge({ ...options, port: 0 });
  while (bridge.port === 38421) {
    const reserved = bridge;
    bridge = await startBridge({ ...options, port: 0 });
    await reserved.close();
  }
  return bridge;
}
async function setup(t: TestContext, options = {}): Promise<BridgeHandle> {
  const bridge = await startTestBridge({ token, ...options });
  t.after(() => bridge.close());
  return bridge;
}
function receive(socket: WebSocket, predicate: (message: Envelope) => boolean): Promise<Envelope> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeListener("message", listener);
      reject(new Error("Test reply timed out"));
    }, 2000);
    function listener(raw: WebSocket.RawData): void {
      const message = parseEnvelope(raw.toString());
      if (!predicate(message)) return;
      clearTimeout(timer);
      socket.removeListener("message", listener);
      resolve(message);
    }
    socket.on("message", listener);
  });
}
async function panel(
  t: TestContext,
  bridge: BridgeHandle,
  instanceId = "panel-1",
  socketOptions: WebSocket.ClientOptions = {}
): Promise<WebSocket> {
  const socket = new WebSocket("ws://127.0.0.1:" + bridge.port, socketOptions);
  t.after(() => socket.terminate());
  await once(socket, "open");
  const response = receive(
    socket,
    (message) => "replyTo" in message && message.replyTo === "reg-panel"
  );
  socket.send(
    JSON.stringify(
      frame("register", "reg-panel", { role: "panel", instanceId, token, build: BUILD_ID })
    )
  );
  assert.equal((await response).kind, "registered");
  return socket;
}
function responds(socket: WebSocket, sessionId = "panel-1"): void {
  socket.on("message", (raw) => {
    const message = parseEnvelope(raw.toString());
    if (message.kind === "request")
      socket.send(
        JSON.stringify(
          frame(
            "response",
            "reply-" + message.id,
            { hostSessionId: sessionId, result: ok(message.id) },
            message.id
          )
        )
      );
  });
}
function client(t: TestContext, bridge: BridgeHandle, options = {}): AeBridgeClient {
  const value = new AeBridgeClient({ token, port: bridge.port, ...options });
  t.after(() => value.close());
  return value;
}
function code(expected: string): (error: unknown) => boolean {
  return (error) => error instanceof MotionAgentError && error.detail.code === expected;
}

test("authenticated client -> single panel -> correlated host result", async (t) => {
  const bridge = await setup(t);
  responds(await panel(t, bridge));
  const core = client(t, bridge);
  const response = await core.call("status", {});
  assert.equal(response.hostSessionId, "panel-1");
  assert.equal(response.result.status, "ok");
  assert.equal(bridge.peerCount(), 2);
  assert.equal(core.bridgeId, bridge.bridgeId);
  assert.equal(core.panelBuild, BUILD_ID);
});
async function registerRefused(
  t: TestContext,
  bridge: BridgeHandle,
  build: string,
  role: "client" | "panel" = "panel"
): Promise<{ code: string; message: string; hint?: string }> {
  const socket = new WebSocket("ws://127.0.0.1:" + bridge.port);
  t.after(() => socket.terminate());
  await once(socket, "open");
  const reply = receive(socket, (item) => item.kind === "error");
  socket.send(
    JSON.stringify(frame("register", "reg-old", { role, instanceId: "peer-old", token, build }))
  );
  const result = await reply;
  assert.equal(result.kind, "error");
  if (result.kind !== "error") throw new Error("expected an error reply");
  return result.payload as { code: string; message: string; hint?: string };
}
test("a peer from another build is refused with rebuild instructions", async (t) => {
  const bridge = await setup(t);
  const payload = await registerRefused(t, bridge, "0.0.1+00000000");
  assert.equal(payload.code, "PROTOCOL_MISMATCH");
  assert.match(payload.message, /0\.0\.1\+00000000/);
  // The version prefix orders the builds: 0.0.1 is older than the panel's.
  assert.match(payload.message, /The panel runs the older build; update that side\./);
  assert.match(payload.hint ?? "", /rebuild and restart the MCP client/);
  assert.match(payload.hint ?? "", /npm run panel:install/);
  assert.match(payload.hint ?? "", /MCP HTTP http:\/\/127\.0\.0\.1:38423\/mcp/);
  assert.ok(!payload.message.includes(token));
  assert.ok(!(payload.hint ?? "").includes(token));
  assert.equal(bridge.peerCount(), 0);
});
test("a newer peer build names the AE panel as the older side to update", async (t) => {
  const bridge = await setup(t);
  const payload = await registerRefused(t, bridge, "9.9.9+00000000", "client");
  assert.equal(payload.code, "PROTOCOL_MISMATCH");
  assert.match(payload.message, /The AE panel runs the older build; update that side\./);
});
test("equal version prefixes leave the two digests unorderable", async (t) => {
  const bridge = await setup(t);
  const samePrefix = BUILD_ID.replace(/\+[0-9a-f]{8}$/, "+00000000");
  assert.notEqual(samePrefix, BUILD_ID);
  const payload = await registerRefused(t, bridge, samePrefix, "client");
  assert.equal(payload.code, "PROTOCOL_MISMATCH");
  assert.match(payload.message, /ids alone do not show which side is older/);
});
test("wrong pairing fails without echoing credentials", async (t) => {
  const bridge = await setup(t);
  const core = client(t, bridge, { token: "c".repeat(64) });
  await assert.rejects(
    core.connect(),
    (error) => code("AUTH_FAILED")(error) && !(error as Error).message.includes(token)
  );
});
test("request without a panel returns AE_NOT_CONNECTED", async (t) => {
  const bridge = await setup(t);
  const core = client(t, bridge);
  await assert.rejects(core.call("status", {}), code("AE_NOT_CONNECTED"));
});
test("second panel is refused, never chosen as the newest or closest", async (t) => {
  const bridge = await setup(t);
  responds(await panel(t, bridge));
  const second = new WebSocket("ws://127.0.0.1:" + bridge.port);
  t.after(() => second.terminate());
  await once(second, "open");
  const reply = receive(second, (item) => item.kind === "error");
  second.send(
    JSON.stringify(
      frame("register", "reg-second", {
        role: "panel",
        instanceId: "panel-2",
        token,
        build: BUILD_ID
      })
    )
  );
  const result = await reply;
  assert.equal(result.kind, "error");
  if (result.kind === "error") assert.equal(result.payload.code, "AE_BUSY");
  assert.equal((await client(t, bridge).call("status", {})).hostSessionId, "panel-1");
});
test("old host session is rejected before dispatch", async (t) => {
  const bridge = await setup(t);
  const host = await panel(t, bridge);
  let dispatched = 0;
  host.on("message", () => dispatched++);
  await assert.rejects(client(t, bridge).call("status", {}, "old-panel"), code("STALE_STATE"));
  assert.equal(dispatched, 0);
});
test("timeout preserves the busy fence; late completion releases it without replay", async (t) => {
  const bridge = await setup(t, { requestTimeoutMs: 40 });
  const host = await panel(t, bridge);
  const core = client(t, bridge, { timeoutMs: 500 });
  const received = receive(host, (message) => message.kind === "request");
  const pending = core.call("status", {});
  const sent = await received;
  await assert.rejects(pending, code("TIMEOUT"));
  await assert.rejects(core.call("status", {}), code("AE_BUSY"));
  if (sent.kind !== "request") throw new Error("No request");
  host.send(
    JSON.stringify(
      frame("response", "late", { hostSessionId: "panel-1", result: ok(sent.id) }, sent.id)
    )
  );
  responds(host);
  // Ping travels after the late reply on the same ordered socket, a deterministic barrier.
  const pong = receive(host, (message) => message.kind === "pong" && message.replyTo === "barrier");
  host.send(JSON.stringify(frame("ping", "barrier", {})));
  await pong;
  assert.equal((await core.call("status", {})).result.status, "ok");
});
test("duplicate request IDs cannot execute twice", async (t) => {
  const bridge = await setup(t);
  const host = await panel(t, bridge);
  responds(host);
  let calls = 0;
  host.on("message", (raw) => {
    if (parseEnvelope(raw.toString()).kind === "request") calls++;
  });
  const core = client(t, bridge);
  const request = {
    schemaVersion: 1 as const,
    requestId: "same",
    method: "status" as const,
    params: {}
  };
  await core.request(request);
  await assert.rejects(core.request(request), code("VALIDATION_FAILED"));
  assert.equal(calls, 1);
});
test("wrong reply correlation cannot complete another request", async (t) => {
  const bridge = await setup(t, { requestTimeoutMs: 60 });
  const host = await panel(t, bridge);
  host.on("message", (raw) => {
    const request = parseEnvelope(raw.toString());
    if (request.kind === "request")
      host.send(
        JSON.stringify(
          frame("response", "wrong", { hostSessionId: "panel-1", result: ok("other") }, "other")
        )
      );
  });
  await assert.rejects(client(t, bridge).call("status", {}), code("TIMEOUT"));
});
test("host disconnect rejects in-flight request without replay", async (t) => {
  const bridge = await setup(t);
  const host = await panel(t, bridge);
  host.on("message", (raw) => {
    if (parseEnvelope(raw.toString()).kind === "request") host.terminate();
  });
  await assert.rejects(client(t, bridge).call("status", {}), code("AE_NOT_CONNECTED"));
});
test("reconnect is only for a new request and invalidates old host session", async (t) => {
  const bridge = await setup(t);
  const host = await panel(t, bridge);
  responds(host);
  const core = client(t, bridge);
  await core.call("status", {});
  await core.close();
  assert.equal((await core.call("status", {})).result.status, "ok");
  host.terminate();
  await once(host, "close");
  // The bridge may see the lost panel a moment after this side does, and until
  // then it rightly refuses a second one: wait until only the client is left.
  for (const end = Date.now() + 2000; bridge.peerCount() > 1 && Date.now() < end;)
    await new Promise((resolve) => setTimeout(resolve, 5));
  const newHost = await panel(t, bridge, "panel-new");
  responds(newHost, "panel-new");
  await assert.rejects(core.call("status", {}, "panel-1"), code("STALE_STATE"));
  assert.equal((await core.call("status", {})).hostSessionId, "panel-new");
});
test("bridge shutdown rejects in-flight work and reconnects only on a new call", async (t) => {
  const bridge = await setup(t);
  const host = await panel(t, bridge);
  const core = client(t, bridge);
  const received = receive(host, (item) => item.kind === "request");
  const pending = core.call("status", {});
  await received;
  const rejected = assert.rejects(pending, code("AE_NOT_CONNECTED"));
  await bridge.close();
  await rejected;
  const replacement = await startBridge({ token, port: bridge.port });
  t.after(() => replacement.close());
  responds(await panel(t, replacement));
  assert.equal((await core.call("status", {})).result.status, "ok");
  assert.notEqual(core.bridgeId, bridge.bridgeId);
});
test("client-side timeout never sends the request again", async (t) => {
  const bridge = await setup(t, { requestTimeoutMs: 500 });
  const host = await panel(t, bridge);
  let calls = 0;
  host.on("message", (raw) => {
    if (parseEnvelope(raw.toString()).kind === "request") calls++;
  });
  const core = client(t, bridge, { timeoutMs: 40 });
  await assert.rejects(core.call("status", {}), code("TIMEOUT"));
  assert.equal(calls, 1);
  await assert.rejects(core.call("status", {}), code("AE_BUSY"));
  assert.equal(calls, 1);
});
test("browser-origin sockets and binary data are rejected", async (t) => {
  const bridge = await setup(t);
  const browser = new WebSocket("ws://127.0.0.1:" + bridge.port, {
    origin: "https://untrusted.example"
  });
  const closed = once(browser, "close");
  await closed;
  const host = await panel(t, bridge);
  const binaryClosed = once(host, "close");
  host.send(Buffer.from("binary"));
  assert.equal((await binaryClosed)[0], 1008);
});
test("a refused origin socket cannot raise an unhandled error with an oversized message", async (t) => {
  const bridge = await setup(t);
  // Field report panel 1: the refusal returns before the socket's error
  // listener is attached, and ws keeps reading while the socket closes. An
  // oversized message then escapes as an uncaught exception.
  const uncaught: unknown[] = [];
  const onUncaught = (error: unknown): void => {
    uncaught.push(error);
  };
  process.on("uncaughtException", onUncaught);
  t.after(() => process.removeListener("uncaughtException", onUncaught));
  const browser = new WebSocket("ws://127.0.0.1:" + bridge.port, {
    origin: "https://untrusted.example"
  });
  browser.on("open", () => {
    browser.send("x".repeat(2 * 1024 * 1024 + 1));
  });
  await once(browser, "close");
  // The server surfaces a socket error while the close handshake finishes.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(uncaught, []);
});
const mutation: HostBatch = {
  schemaVersion: 1,
  taskId: "transport",
  summary: "Set opacity",
  compId: 12,
  expectRevision: "r1-test",
  operations: [
    {
      op: "setProperty",
      layer: { id: 431 },
      path: ["ADBE Transform Group", "ADBE Opacity"],
      value: 50
    }
  ]
};
test("mutation requires an inspected host session before connecting or dispatch", async (t) => {
  const bridge = await setup(t),
    host = await panel(t, bridge),
    core = client(t, bridge);
  let dispatched = 0;
  host.on("message", (raw) => {
    if (parseEnvelope(raw.toString()).kind === "request") dispatched++;
  });
  responds(host);
  await assert.rejects(core.call("applyBatch", { batch: mutation }), code("STALE_STATE"));
  await assert.rejects(
    core.call("applyBatch", { batch: mutation }, "old-panel"),
    code("STALE_STATE")
  );
  assert.equal(dispatched, 0);
  assert.equal((await core.call("applyBatch", { batch: mutation }, "panel-1")).result.status, "ok");
  assert.equal(dispatched, 1);
});
test("validated batch is snapshotted across asynchronous connection", async (t) => {
  const bridge = await setup(t),
    host = await panel(t, bridge),
    core = client(t, bridge);
  const received = receive(host, (item) => item.kind === "request");
  responds(host);
  const batch = structuredClone(mutation),
    request = {
      schemaVersion: 1 as const,
      requestId: "snapshot",
      method: "applyBatch" as const,
      params: { batch }
    };
  const pending = core.request(request, "panel-1");
  request.requestId = "mutated";
  batch.operations[0] = {
    op: "setProperty",
    layer: { id: 999 },
    path: ["ADBE Transform Group", "ADBE Opacity"],
    value: 0
  };
  const sent = await received;
  assert.equal(sent.id, "snapshot");
  if (sent.kind === "request") assert.deepEqual(sent.payload.request.params, { batch: mutation });
  assert.equal((await pending).result.requestId, "snapshot");
});
test("bad mutation reports the operation index without any connection", async () => {
  const core = new AeBridgeClient({ token, port: 1 });
  const batch = structuredClone(mutation);
  batch.operations[0] = {
    op: "setProperty",
    layer: { id: 431 },
    path: ["ADBE Transform Group", "ADBE Opacity"],
    value: [50, 50]
  };
  await assert.rejects(
    core.call("applyBatch", { batch }, "panel-1"),
    (error) =>
      code("INVALID_VALUE")(error) &&
      (error as MotionAgentError).detail.operationIndex === 0 &&
      !(error as MotionAgentError).detail.partialChanges
  );
});
for (const kind of [
  "server-timeout",
  "client-timeout",
  "host-disconnect",
  "bridge-disconnect",
  "client-close"
] as const)
  test("uncertain mutation " + kind + " is not reported as unchanged or replayed", async (t) => {
    const bridge = await setup(t, { requestTimeoutMs: kind === "server-timeout" ? 30 : 500 }),
      host = await panel(t, bridge),
      core = client(t, bridge, { timeoutMs: kind === "client-timeout" ? 30 : 1000 });
    const received = receive(host, (item) => item.kind === "request");
    let dispatched = 0;
    host.on("message", (raw) => {
      if (parseEnvelope(raw.toString()).kind === "request") dispatched++;
    });
    const pending = core.call("applyBatch", { batch: mutation }, "panel-1");
    const expected = kind.endsWith("timeout") ? "TIMEOUT" : "AE_NOT_CONNECTED";
    const rejected = assert.rejects(
      pending,
      (error) => code(expected)(error) && (error as MotionAgentError).detail.partialChanges
    );
    await received;
    if (kind === "host-disconnect") host.terminate();
    if (kind === "bridge-disconnect") await bridge.close();
    if (kind === "client-close") await core.close();
    await rejected;
    assert.equal(dispatched, 1);
    if (kind.endsWith("timeout")) await assert.rejects(core.call("status", {}), code("AE_BUSY"));
  });
test("explicit pre-dispatch mutation refusal remains partialChanges false", async (t) => {
  const bridge = await setup(t),
    core = client(t, bridge);
  await assert.rejects(
    core.call("applyBatch", { batch: mutation }, "panel-1"),
    (error) => code("AE_NOT_CONNECTED")(error) && !(error as MotionAgentError).detail.partialChanges
  );
});
test("requests rejected before dispatch do not use mutation ID slots; dispatched IDs stay fenced", async (t) => {
  const bridge = await setup(t),
    socket = new WebSocket("ws://127.0.0.1:" + bridge.port);
  t.after(() => socket.terminate());
  await once(socket, "open");
  const registered = receive(socket, (item) => item.kind === "registered");
  socket.send(
    JSON.stringify(
      frame("register", "reg-slots", {
        role: "client",
        instanceId: "slots-client",
        token,
        build: BUILD_ID
      })
    )
  );
  await registered;
  const request = (requestId: string) =>
    frame("request", requestId, {
      request: {
        schemaVersion: 1,
        requestId,
        method: "applyBatch",
        params: { batch: mutation }
      },
      hostSessionId: "panel-1"
    });
  async function send(requestId: string): Promise<string> {
    const reply = receive(socket, (item) => item.kind === "error" && item.replyTo === requestId);
    socket.send(JSON.stringify(request(requestId)));
    const item = await reply;
    return item.kind === "error" ? item.payload.code : "none";
  }
  // Far more rejections than the 8192 slots, all with distinct IDs.
  for (let i = 0; i < 8200; i++) assert.equal(await send("slot-" + i), "AE_NOT_CONNECTED");
  // A rejected ID may be retried; it was never recorded.
  assert.equal(await send("slot-0"), "AE_NOT_CONNECTED");
  // A busy rejection is also pre-dispatch.
  const host = await panel(t, bridge);
  const received = receive(host, (item) => item.kind === "request");
  socket.send(JSON.stringify(request("dispatched")));
  const sent = await received;
  assert.equal(await send("busy-1"), "AE_BUSY");
  assert.equal(await send("busy-1"), "AE_BUSY");
  assert.equal(await send("dispatched"), "VALIDATION_FAILED");
  if (sent.kind !== "request") throw new Error("No request");
  host.send(
    JSON.stringify(
      frame("response", "done", { hostSessionId: "panel-1", result: ok(sent.id) }, sent.id)
    )
  );
  await receive(socket, (item) => item.kind === "response");
  assert.equal(await send("dispatched"), "VALIDATION_FAILED");
});
test("read request IDs roll over while a mutation replay fence is never evicted", async (t) => {
  const bridge = await setup(t),
    socket = new WebSocket("ws://127.0.0.1:" + bridge.port);
  // A dispatching panel: only dispatched IDs are recorded in the fence.
  t.after(() => socket.terminate());
  await once(socket, "open");
  responds(await panel(t, bridge));
  const registered = receive(socket, (item) => item.kind === "registered");
  socket.send(
    JSON.stringify(
      frame("register", "reg-capacity", {
        role: "client",
        instanceId: "capacity-client",
        token,
        build: BUILD_ID
      })
    )
  );
  await registered;
  const fenced = receive(socket, (item) => item.kind === "response" && item.replyTo === "fenced");
  socket.send(
    JSON.stringify(
      frame("request", "fenced", {
        request: {
          schemaVersion: 1,
          requestId: "fenced",
          method: "applyBatch",
          params: { batch: mutation }
        },
        hostSessionId: "panel-1"
      })
    )
  );
  await fenced;
  // One at a time: the bridge refuses overlapping host calls with AE_BUSY.
  for (let i = 0; i < 8192; i++) {
    const requestId = "capacity-" + i;
    const reply = receive(socket, (item) => "replyTo" in item && item.replyTo === requestId);
    socket.send(
      JSON.stringify(
        frame("request", requestId, {
          request: { schemaVersion: 1, requestId, method: "status", params: {} }
        })
      )
    );
    assert.equal((await reply).kind, "response");
  }
  for (const [requestId, expected] of [
    // Still inside the read window: a duplicate.
    ["capacity-0", "VALIDATION_FAILED"],
    // A full read window rolls over instead of refusing new work.
    ["capacity-new", "ok"],
    // The mutation sent before 8193 reads is still fenced.
    ["fenced", "VALIDATION_FAILED"]
  ] as const) {
    const reply = receive(socket, (item) => "replyTo" in item && item.replyTo === requestId);
    socket.send(
      JSON.stringify(
        frame("request", requestId, {
          request: { schemaVersion: 1, requestId, method: "status", params: {} }
        })
      )
    );
    const item = await reply;
    assert.equal(item.kind === "error" ? item.payload.code : "ok", expected);
  }
});
test("loopback and reserved-port guards hold at runtime", async () => {
  await assert.rejects(startBridge({ token, host: "0.0.0.0" as "127.0.0.1" }), /127\.0\.0\.1/);
  await assert.rejects(startBridge({ token, port: 38421 }), /reserved/);
  assert.throws(() => new AeBridgeClient({ token: "short" }), /pairing/);
});
test("cancel reaches the panel only for the requester's in-flight mutation", async (t) => {
  const bridge = await setup(t),
    host = await panel(t, bridge),
    core = client(t, bridge),
    other = client(t, bridge);
  const seen: Envelope[] = [];
  host.on("message", (raw) => seen.push(parseEnvelope(raw.toString())));
  const dispatched = receive(host, (item) => item.kind === "request");
  const pending = core.call("applyBatch", { batch: mutation }, "panel-1");
  const request = await dispatched;
  await other.connect();
  other.cancelMutation(); // nothing in flight for this client
  core.cancelMutation();
  const cancel = await receive(host, (item) => item.kind === "cancel");
  assert.equal(cancel.kind === "cancel" && cancel.payload.requestId, request.id);
  host.send(
    JSON.stringify(
      frame("response", "done", { hostSessionId: "panel-1", result: ok(request.id) }, request.id)
    )
  );
  assert.equal((await pending).result.status, "ok");
  assert.equal(seen.filter((item) => item.kind === "cancel").length, 1);
});
test("a cancel during the connect phase refuses the mutation before dispatch", async (t) => {
  const bridge = await setup(t),
    host = await panel(t, bridge),
    core = client(t, bridge);
  let dispatched = 0;
  host.on("message", (raw) => {
    if (parseEnvelope(raw.toString()).kind === "request") dispatched++;
  });
  responds(host);
  const pending = core.call("applyBatch", { batch: mutation }, "panel-1");
  core.cancelMutation(); // the request is still awaiting connect()
  await assert.rejects(
    pending,
    (error) => code("CANCELLED")(error) && !(error as MotionAgentError).detail.partialChanges
  );
  assert.equal(dispatched, 0);
  // The flag does not leak into the next mutation.
  assert.equal((await core.call("applyBatch", { batch: mutation }, "panel-1")).result.status, "ok");
  assert.equal(dispatched, 1);
});

test("any request during a running host call fails fast with a retryable AE_BUSY naming it", async (t) => {
  const bridge = await setup(t);
  const host = await panel(t, bridge);
  const core = client(t, bridge, { timeoutMs: 5000 });
  const other = client(t, bridge, { timeoutMs: 5000 });
  const received = receive(host, (message) => message.kind === "request");
  const rendering = core.call("renderFrame", { frames: [0] });
  const sent = await received;
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const started = Date.now();
  // Read-only calls are refused too, with what runs and for how long.
  for (const method of ["status", "inspectComp"] as const) {
    await assert.rejects(other.call(method, {}), (error) => {
      assert.ok(error instanceof MotionAgentError);
      assert.equal(error.detail.code, "AE_BUSY");
      assert.equal(error.detail.retryable, true);
      assert.equal(error.detail.busy?.method, "renderFrame");
      assert.ok((error.detail.busy?.seconds ?? 0) >= 1);
      assert.match(error.detail.message, /rendering \(\d+ s so far\); try again or cancel/);
      return true;
    });
  }
  assert.ok(Date.now() - started < 2000);
  if (sent.kind !== "request") throw new Error("No request");
  host.send(
    JSON.stringify(
      frame("response", "done", { hostSessionId: "panel-1", result: ok(sent.id) }, sent.id)
    )
  );
  assert.equal((await rendering).result.status, "ok");
});

test("a per-call client timeout ends the wait but keeps the bridge busy until AE returns", async (t) => {
  const bridge = await setup(t);
  const host = await panel(t, bridge);
  const core = client(t, bridge, { timeoutMs: 5000 });
  const received = receive(host, (message) => message.kind === "request");
  const pending = core.request(
    { schemaVersion: 1, requestId: "frame-1", method: "renderFrame", params: { frames: [0] } },
    undefined,
    60
  );
  const sent = await received;
  await assert.rejects(pending, code("TIMEOUT"));
  await assert.rejects(core.call("status", {}), code("AE_BUSY"));
  if (sent.kind !== "request") throw new Error("No request");
  host.send(
    JSON.stringify(
      frame("response", "late", { hostSessionId: "panel-1", result: ok(sent.id) }, sent.id)
    )
  );
  responds(host);
  const pong = receive(
    host,
    (message) => message.kind === "pong" && message.replyTo === "barrier2"
  );
  host.send(JSON.stringify(frame("ping", "barrier2", {})));
  await pong;
  assert.equal((await core.call("status", {})).result.status, "ok");
});

test("bridge client reconnects and re-reads pairing after bridge restart with new port/token/session", async (t) => {
  const token1 = "a".repeat(64);
  const token2 = "b".repeat(64);
  let activeToken = token1;
  const bridge1 = await startTestBridge({ token: token1, heartbeatMs: 60000 });
  let activePort = bridge1.port;
  const host1 = await new Promise<WebSocket>((resolve, reject) => {
    const s = new WebSocket("ws://127.0.0.1:" + bridge1.port);
    s.once("error", reject);
    s.once("open", () => {
      s.send(
        JSON.stringify(
          frame("register", "reg-h1", {
            role: "panel",
            instanceId: "panel-old",
            token: token1,
            build: BUILD_ID
          })
        )
      );
    });
    s.once("message", () => resolve(s));
  });
  responds(host1, "panel-old");
  const core = new AeBridgeClient({
    token: () => activeToken,
    port: () => activePort,
    timeoutMs: 1000,
    handshakeTimeoutMs: 500
  });
  t.after(async () => {
    await core.close();
    host1.terminate();
    if (bridge1.isListening()) await bridge1.close();
  });

  const first = await core.call("status", {});
  assert.equal(first.hostSessionId, "panel-old");
  const oldBridgeId = core.bridgeId;

  // Simulate AE restart: bridge1 and host1 go away.
  host1.terminate();
  await bridge1.close();
  await assert.rejects(core.call("status", {}), (error) => {
    assert.ok(error instanceof MotionAgentError);
    assert.equal(error.detail.code, "AE_NOT_CONNECTED");
    assert.equal(error.detail.hint, AE_NOT_CONNECTED_HINT);
    return true;
  });

  // Panel reopens with a new bridge (new port, new pairing token, new hostSessionId).
  const bridge2 = await startTestBridge({ token: token2, heartbeatMs: 60000 });
  t.after(() => bridge2.close());
  const host2 = await new Promise<WebSocket>((resolve, reject) => {
    const s = new WebSocket("ws://127.0.0.1:" + bridge2.port);
    s.once("error", reject);
    s.once("open", () => {
      s.send(
        JSON.stringify(
          frame("register", "reg-h2", {
            role: "panel",
            instanceId: "panel-new",
            token: token2,
            build: BUILD_ID
          })
        )
      );
    });
    s.once("message", () => resolve(s));
  });
  t.after(() => host2.terminate());
  responds(host2, "panel-new");
  activeToken = token2;
  activePort = bridge2.port;

  // Next call reconnects, re-reads token & port, and talks to the new session.
  const second = await core.call("status", {});
  assert.equal(second.hostSessionId, "panel-new");
  assert.notEqual(core.bridgeId, oldBridgeId);
  // Stale pin from the old session is refused.
  await assert.rejects(
    core.call("applyBatch", { batch: mutation }, "panel-old"),
    code("STALE_STATE")
  );
});
test("a panel that misses one heartbeat stays; one silent for three checks is dropped with the reason", async (t) => {
  const bridge = await setup(t, { heartbeatMs: 40 });
  // Answers no ping until the third: two misses in a row must not drop it.
  const late = await panel(t, bridge, "panel-1", { autoPong: false });
  let pings = 0;
  late.on("ping", () => {
    pings += 1;
    if (pings >= 3) late.pong();
  });
  responds(late);
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.ok(pings >= 5, "heartbeats ran");
  const core = client(t, bridge);
  assert.equal((await core.call("status", {})).result.status, "ok");
  // A panel that never answers is dropped, and the next request says why.
  late.removeAllListeners("ping");
  await new Promise((resolve) => setTimeout(resolve, 400));
  await assert.rejects(
    core.call("status", {}),
    (error) =>
      code("AE_NOT_CONNECTED")(error) &&
      /disconnected \d+ s ago \(no heartbeat reply for 3 checks\)/.test(
        (error as MotionAgentError).detail.message
      )
  );
});
