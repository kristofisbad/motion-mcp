import assert from "node:assert/strict";
import { createServer, type AddressInfo, type Server } from "node:net";
import { test, type TestContext } from "node:test";
import { AeBridgeClient, MotionAgentError } from "@motion-mcp/core";
import {
  ensureBridge,
  ownBridgeToken,
  ownsBridge,
  shutdownOwnedBridge
} from "../../../apps/ae-panel/src/bridge/embedded";

const TOKEN = "a".repeat(64);
// Another program on the port: counts connections, answers nothing.
async function squatter(t: TestContext) {
  let connections = 0;
  const server: Server = createServer((socket) => {
    connections++;
    socket.on("error", () => undefined);
    socket.destroy();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  return { port: (server.address() as AddressInfo).port, connections: () => connections };
}

// A port nothing listens on: taken from the system, then given back.
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((done) => probe.close(() => done()));
  return port;
}

test("a taken bridge port is reported and never contacted", async (t) => {
  const other = await squatter(t);
  await assert.rejects(
    ensureBridge({ schemaVersion: 1, port: other.port, token: TOKEN }),
    /is in use by another After Effects or app/
  );
  assert.equal(other.connections(), 0);
  assert.equal(ownsBridge(), false);
});

test("the panel's clients read and send no token without the panel's own bridge", async (t) => {
  const other = await squatter(t);
  let reads = 0;
  let ready = false;
  const token = ownBridgeToken(
    () => {
      reads++;
      return TOKEN;
    },
    () => ready
  );
  const client = new AeBridgeClient({ port: other.port, token });
  await assert.rejects(
    client.connect(),
    (error: unknown) =>
      error instanceof MotionAgentError &&
      error.detail.code === "AE_NOT_CONNECTED" &&
      /own bridge is not running/.test(error.message)
  );
  assert.equal(reads, 0);
  assert.equal(other.connections(), 0);
  ready = true;
  await assert.rejects(client.connect());
  assert.equal(reads, 1);
  assert.equal(other.connections(), 1);
});

test("ownsBridge follows the bridge this process runs", async (t) => {
  t.after(shutdownOwnedBridge);
  const port = await freePort();
  const started = await ensureBridge({ schemaVersion: 1, port, token: TOKEN });
  assert.equal(started.state, "STARTED");
  assert.equal(ownsBridge(), true);
  await shutdownOwnedBridge();
  assert.equal(ownsBridge(), false);
});
