import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import {
  BUILD_ID,
  VERSION,
  agentError,
  errorResult,
  frame,
  parseEnvelope,
  type Envelope,
  type HostRequest,
  type HostResult
} from "@motion-mcp/contracts";

const nextTick = () => new Promise<void>((resolve) => setImmediate(resolve));
async function fixture() {
  const bundle = await build({
    entryPoints: ["apps/ae-panel/src/ui/index.ts"],
    bundle: true,
    write: false,
    platform: "browser",
    target: "chrome99",
    format: "iife"
  });
  const status = { textContent: "", dataset: { kind: "" }, title: "" };
  const task = { textContent: "" };
  const cancelled: string[] = [],
    cleared: string[] = [];
  // Field report 2: the busy flag file the panel keeps around host calls.
  const busyDir = mkdtempSync(path.join(tmpdir(), "panel-busy-"));
  const cancel = {
    hidden: true,
    disabled: false,
    click: undefined as (() => void) | undefined,
    addEventListener(_name: string, callback: () => void) {
      cancel.click = callback;
    }
  };
  let serial = 0,
    closed = 0,
    shutdown = 0,
    shutdownHttp = 0,
    hostCalls = 0;
  let release: (() => void) | undefined;
  const lifecycle = new Map<string, () => void>();
  const sent: Envelope[] = [];
  class Socket extends EventEmitter {
    readyState = 1;
    send(text: string): void {
      const message = parseEnvelope(text);
      sent.push(message);
      if (message.kind === "register")
        queueMicrotask(() =>
          this.emit(
            "message",
            JSON.stringify(
              frame("registered", "registered", { bridgeId: "bridge", build: BUILD_ID }, message.id)
            ),
            false
          )
        );
    }
    terminate(): void {
      if (this.readyState === 3) return;
      this.readyState = 3;
      closed++;
      this.emit("close");
    }
  }
  const socket = new Socket();
  const bridge = {
    instanceId() {
      return "mock-" + ++serial;
    },
    readPairing() {
      return { schemaVersion: 1, port: 38422, token: "e".repeat(64) };
    },
    async ensureBridge() {
      return { state: "STARTED", port: 38422 };
    },
    ownsBridge() {
      return true;
    },
    async ensureMcpHttp() {
      return { state: "STARTED", port: 38423 };
    },
    createSocket() {
      queueMicrotask(() => socket.emit("open"));
      return socket;
    },
    async shutdownOwnedBridge() {
      shutdown++;
    },
    async shutdownMcpHttp() {
      shutdownHttp++;
    },
    requestCancel(requestId: string) {
      cancelled.push(requestId);
    },
    clearCancel(requestId: string) {
      cleared.push(requestId);
    }
  };
  const window = {
    require(name: string) {
      // The busy flag writes through CEP Node; root its tmpdir in the test's
      // own folder and give the bundle a fixed pid.
      if (name === "fs") return fs;
      if (name === "os") return { tmpdir: () => busyDir };
      if (name === "path") return path;
      if (name === "process") return { pid: 4242 };
      return bridge;
    },
    __adobe_cep__: {
      getSystemPath() {
        return "file:///C:/CEP/AE%20Motion%20Agent";
      },
      evalScript(script: string, callback: (raw: string) => void) {
        let requestId = "";
        hostCalls++;
        const result: string = runInNewContext(script, {
          $: {
            global: {
              AEMotionAgent: {
                execute(json: string) {
                  requestId = (JSON.parse(json) as { requestId: string }).requestId;
                  const value: HostResult = errorResult(
                    requestId,
                    agentError("HOST_EXCEPTION", "test")
                  );
                  delete value.error;
                  value.status = "ok";
                  value.data = { aeVersion: "fake" };
                  return JSON.stringify(value);
                }
              }
            }
          }
        });
        if (requestId.startsWith("slow")) release = () => callback(result);
        else callback(result);
      }
    },
    addEventListener(name: string, callback: () => void) {
      lifecycle.set(name, callback);
    }
  };
  runInNewContext(bundle.outputFiles[0]!.text, {
    window,
    document: {
      querySelector(selector: string) {
        if (selector === "#cancel") return cancel;
        return selector === "#status" ? status : task;
      }
    },
    TextEncoder,
    setTimeout,
    clearTimeout
  });
  for (let i = 0; i < 5; i++) await nextTick();
  function request(requestId: string): void {
    socket.emit(
      "message",
      JSON.stringify(
        frame("request", requestId, {
          request: { schemaVersion: 1, requestId, method: "status", params: {} }
        })
      ),
      false
    );
  }
  function batch(requestId: string): void {
    const request: HostRequest = {
      schemaVersion: 1,
      requestId,
      method: "applyBatch",
      params: {
        batch: {
          schemaVersion: 1,
          taskId: "panel",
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
        }
      }
    };
    socket.emit(
      "message",
      JSON.stringify(frame("request", requestId, { request, hostSessionId: "session" })),
      false
    );
  }
  function cancelMessage(requestId: string): void {
    socket.emit("message", JSON.stringify(frame("cancel", "cancel-1", { requestId })), false);
  }
  return {
    status,
    task,
    cancel,
    cancelled,
    cleared,
    busyDir,
    sent,
    request,
    batch,
    cancelMessage,
    release: () => release?.(),
    calls: () => hostCalls,
    dispose: () => {
      lifecycle.get("beforeunload")?.();
      rmSync(busyDir, { recursive: true, force: true });
    },
    counts: () => ({ closed, shutdown, shutdownHttp })
  };
}
test("actual browser bundle pairs, shows Connected, and shuts down only its owned bridge", async () => {
  const f = await fixture();
  assert.equal(f.status.textContent, "● Connected · v" + VERSION);
  assert.equal(f.status.dataset.kind, "ok");
  // Stage 19: the connected status detail names the loopback MCP HTTP endpoint.
  assert.match(f.status.title, /MCP HTTP http:\/\/127\.0\.0\.1:38423\/mcp/);
  assert.equal(f.sent[0]!.kind, "register");
  f.dispose();
  await nextTick();
  assert.deepEqual(f.counts(), { closed: 1, shutdown: 1, shutdownHttp: 1 });
});
test("panel forwards the actual fixed host call and reports last task", async () => {
  const f = await fixture();
  try {
    f.request("inspect");
    await nextTick();
    const response = f.sent.find((item) => item.kind === "response");
    assert.equal(response?.kind, "response");
    if (response?.kind === "response") {
      assert.equal(response.replyTo, "inspect");
      assert.equal(response.payload.result.requestId, "inspect");
    }
    assert.equal(f.task.textContent, "Last task: status.");
    const html = readFileSync("apps/ae-panel/src/ui/index.html", "utf8");
    assert.match(html, /aria-live="polite"/);
    // The only controls: comp pill, "⋯", New chat, Cancel plan and
    // the composer (textarea, +, settings, Stop, Send, and the Ask bar's
    // Skip and Apply); no free-form inputs.
    assert.doesNotMatch(html, /<input|<select|<iframe/i);
    assert.doesNotMatch(html, /style=/i);
    assert.equal(html.match(/<textarea/g)?.length, 1);
    assert.equal(html.match(/<button/g)?.length, 10);
    assert.match(html, /img-src data:/);
    // The in-panel API-key agent fetches the provider from the page: HTTPS
    // anywhere, plain http only to a local model server (normalizeBaseUrl).
    const connect = /connect-src ([^;]*);/.exec(html)?.[1]?.split(/\s+/) ?? [];
    assert.deepEqual(connect, [
      "https:",
      "http://127.0.0.1:*",
      "http://localhost:*",
      "http://[::1]:*"
    ]);
  } finally {
    f.dispose();
  }
});
test("panel keeps the busy fence until AE's real callback, including after a caller timeout", async () => {
  const f = await fixture();
  try {
    f.request("slow");
    f.request("second");
    await nextTick();
    const busy = f.sent.find((item) => item.kind === "error");
    assert.equal(busy?.kind, "error");
    if (busy?.kind === "error") assert.equal(busy.payload.code, "AE_BUSY");
    assert.equal(f.calls(), 2); // one startup probe, one slow call, no second dispatch
    f.release();
    await nextTick();
    f.request("third");
    await nextTick();
    assert.equal(f.calls(), 3);
  } finally {
    f.dispose();
  }
});
test("a cancel message or the Cancel button marks only the in-flight plan", async () => {
  const f = await fixture();
  try {
    f.cancelMessage("slow-batch");
    assert.deepEqual(f.cancelled, []);
    f.batch("slow-batch");
    await nextTick();
    assert.equal(f.cancel.hidden, false);
    f.cancelMessage("other");
    f.cancelMessage("slow-batch");
    assert.deepEqual(f.cancelled, ["slow-batch"]);
    assert.equal(f.task.textContent, "Cancelling…");
    assert.equal(f.cancel.disabled, true);
    f.release();
    await nextTick();
    assert.equal(f.cancel.hidden, true);
    assert.deepEqual(f.cleared, ["slow-batch"]);
    f.batch("slow-batch-2");
    await nextTick();
    f.cancel.click?.();
    assert.deepEqual(f.cancelled, ["slow-batch", "slow-batch-2"]);
    f.release();
    await nextTick();
    f.cancel.click?.();
    assert.deepEqual(f.cancelled, ["slow-batch", "slow-batch-2"]);
  } finally {
    f.dispose();
  }
});

test("panel keeps motion-mcp-busy.json around every host call", async () => {
  const f = await fixture();
  const file = path.join(f.busyDir, "motion-mcp-busy.json");
  const exists = () => {
    try {
      statSync(file);
      return true;
    } catch {
      return false;
    }
  };
  try {
    // The startup probe already settled: no flag file is left behind.
    assert.equal(exists(), false);
    f.request("slow");
    await nextTick();
    // The call is in flight: the flag is up and names the host action only.
    assert.equal(exists(), true);
    const raw = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(Object.keys(raw).sort(), ["action", "pid", "since"]);
    assert.equal(raw.action, "status");
    assert.equal(raw.pid, 4242);
    assert.equal(typeof raw.since, "number");
    // The busy fence refused the second dispatch before any host call.
    f.request("second");
    await nextTick();
    assert.equal(JSON.parse(readFileSync(file, "utf8")).action, "status");
    f.release();
    await nextTick();
    assert.equal(exists(), false);
    f.batch("slow-batch");
    await nextTick();
    assert.equal(JSON.parse(readFileSync(file, "utf8")).action, "applyBatch");
    f.release();
    await nextTick();
    assert.equal(exists(), false);
  } finally {
    f.dispose();
  }
});
