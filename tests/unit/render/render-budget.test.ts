import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  LIMITS,
  agentError,
  previewOverridesProblem,
  validateAgentError,
  validateHostRequest,
  type HostReply,
  type HostRequest
} from "@motion-mcp/contracts";
import { MotionAgentError, type AuditEntry, type PlanHost } from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe, fakeEffect } from "../../fake-ae/fake-ae";

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A host whose renders take time, like AE blocking inside ExtendScript.
class SlowHost implements PlanHost {
  seen: string[] = [];
  hostBusy: string | undefined;
  constructor(
    readonly ae: FakeAe,
    readonly renderMs: number,
    readonly failRemove = false
  ) {}
  async request(request: HostRequest, pin?: string, timeoutMs?: number): Promise<HostReply> {
    this.seen.push(request.method);
    if (this.hostBusy !== undefined && request.method !== "renderFrame")
      throw new MotionAgentError(
        agentError("AE_BUSY", "After Effects is rendering (1 s so far); try again or cancel", {
          retryable: true,
          busy: { method: this.hostBusy, seconds: 1 }
        })
      );
    if (request.method === "removePreview" && this.failRemove)
      throw new MotionAgentError(agentError("AE_BUSY", "busy", { retryable: true }));
    if (request.method === "renderFrame") {
      this.hostBusy = "renderFrame";
      try {
        if (timeoutMs !== undefined && this.renderMs > timeoutMs) {
          await sleep(timeoutMs);
          throw new MotionAgentError(
            agentError("TIMEOUT", "Request timed out; it was not replayed.")
          );
        }
        await sleep(this.renderMs);
      } finally {
        this.hostBusy = undefined;
      }
    }
    return this.ae.request(request, pin);
  }
}
async function connect(host: PlanHost, audit?: (entry: AuditEntry) => void) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(host, {
    templatePaths: { dir: "/nonexistent/templates" },
    ...(audit === undefined ? {} : { audit })
  }).connect(serverSide);
  const client = new Client({ name: "render-budget-test", version: "0.0.0" });
  await client.connect(clientSide);
  const call = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args }) as Promise<{
      content: Content[];
      isError?: boolean;
    }>;
  return { client, call };
}
const body = (result: { content: Content[] }) =>
  JSON.parse((result.content[0] as { text: string }).text) as Record<string, any>;
const images = (result: { content: Content[] }) =>
  result.content.filter((item) => item.type === "image").length;

test("a budget shorter than the frames returns the frames done with incomplete", async () => {
  const host = new SlowHost(new FakeAe(), 600);
  const { call } = await connect(host);
  const result = await call("ae_render_frame", { frames: [0, 1, 2, 3], timeoutMs: 1000 });
  assert.notEqual(result.isError, true);
  const data = body(result);
  assert.deepEqual(data.incomplete, { done: data.frames.length, requested: 4 });
  assert.ok(data.frames.length >= 1 && data.frames.length < 4);
  assert.equal(images(result), data.frames.length);
  assert.ok(data.warnings.length > 0);
  // Each frame is its own host call.
  assert.equal(host.seen.filter((method) => method === "renderFrame").length >= 1, true);
});

test("a frame that outlives the budget is reported, not hung on", async () => {
  const host = new SlowHost(new FakeAe(), 1500);
  const { call } = await connect(host);
  const started = Date.now();
  const result = await call("ae_render_frame", { frames: [0, 1], timeoutMs: 1000 });
  assert.ok(Date.now() - started < 1400);
  const data = body(result);
  assert.deepEqual(data.incomplete, { done: 0, requested: 2 });
  assert.match(data.warnings[0], /cannot interrupt|AE_BUSY/);
  assert.equal(images(result), 0);
});

test("a call that cannot start within 2 s fails with retryable AE_BUSY; ae_status still answers", async () => {
  const host = new SlowHost(new FakeAe(), 2600);
  const { call } = await connect(host);
  const render = call("ae_render_frame", { frames: [0] });
  await sleep(50);
  const started = Date.now();
  const refused = await call("ae_inspect_comp");
  assert.ok(Date.now() - started < LIMITS.busyWaitMs + 500);
  assert.equal(refused.isError, true);
  const error = body(refused).error;
  assert.equal(error.code, "AE_BUSY");
  assert.equal(error.retryable, true);
  assert.equal(error.busy.method, "ae_render_frame");
  const status = body(await call("ae_status"));
  assert.equal(status.connected, true);
  assert.equal(status.busy.method, "ae_render_frame");
  assert.notEqual((await render).isError, true);
  // Free again afterwards.
  assert.notEqual((await call("ae_inspect_comp")).isError, true);
});

test("an aborted render stops between frames and keeps what it rendered", async () => {
  const host = new SlowHost(new FakeAe(), 250);
  const entries: AuditEntry[] = [];
  const { client } = await connect(host, (entry) => entries.push(entry));
  const controller = new AbortController();
  const pending = client
    .callTool({ name: "ae_render_frame", arguments: { frames: [0, 1, 2, 3, 4] } }, undefined, {
      signal: controller.signal
    })
    .catch((error: unknown) => error);
  await sleep(400);
  controller.abort();
  await pending;
  await sleep(700);
  const rendered = host.seen.filter((method) => method === "renderFrame").length;
  assert.ok(rendered >= 1 && rendered < 5, "stopped between frames: " + rendered);
  assert.equal(entries.at(-1)?.images, rendered);
});

test("compIds render the same frames per comp, grouped, under one image budget", async () => {
  const ae = new FakeAe();
  ae.addComp(20, "Second");
  const { call } = await connect(ae);
  const result = await call("ae_render_frame", { compIds: [12, 20], frames: [0, 5], maxSize: 256 });
  assert.notEqual(result.isError, true);
  const data = body(result);
  assert.deepEqual(
    data.comps.map((comp: { compId: number }) => comp.compId),
    [12, 20]
  );
  assert.deepEqual(
    data.comps.map((comp: { frames: { frame: number }[] }) => comp.frames.map((f) => f.frame)),
    [
      [0, 5],
      [0, 5]
    ]
  );
  assert.equal(images(result), 4);
  const defaults = body(await call("ae_render_frame", { compIds: [12, 20], maxSize: 256 }));
  assert.equal(defaults.comps.length, 2);
  for (const refused of [
    { compIds: [12, 20], frames: [0, 1, 2, 3] },
    { compIds: [12, 20], compId: 12 },
    { compIds: [12, 20], fromLastPlan: true },
    { compIds: [12, 12] },
    { compIds: [1, 2, 3, 4, 5, 6, 7, 8, 9] }
  ])
    await assert.rejects(
      call("ae_render_frame", refused),
      /Invalid|Expected|Pass|Frames|compId|fromLastPlan/
    );
});

test("overrides render a temporary copy and leave the original exactly as it was", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const position = layer.properties.find((item) => item.path[1] === "ADBE Position")!;
  position.keys = [
    {
      time: 0,
      value: [10, 10],
      key: { frame: 0, value: [10, 10], interpolation: "bezier" } as never
    },
    {
      time: 1,
      value: [200, 10],
      key: { frame: 30, value: [200, 10], interpolation: "bezier" } as never,
      spatialInTangent: [1, 2, 3],
      spatialOutTangent: [4, 5, 6]
    }
  ];
  layer.effects = [fakeEffect("ADBE Gaussian Blur 2")];
  const param = layer.effects[0]!.params![0]!;
  const before = structuredClone([...ae.comps.values()]);
  const { call } = await connect(ae);
  const result = await call("ae_render_frame", {
    compId: 12,
    frames: [0, 10],
    maxSize: 256,
    overrides: [
      { layer: layer.id, property: ["ADBE Transform Group", "ADBE Position"], value: [50, 60] },
      { layer: layer.id, property: ["ADBE Transform Group", "ADBE Opacity"], value: 40 },
      { layer: layer.id, property: ["ADBE Effect Parade", "1", param.matchName], value: 7 }
    ]
  });
  assert.notEqual(result.isError, true);
  assert.equal(images(result), 2);
  assert.deepEqual(
    [...ae.comps.values()],
    before,
    "full property tree identical (keys, tangents, effects)"
  );
  assert.equal(ae.previewComps.size, 0);
  const methods = ae.requests.map((request) => request.method);
  assert.ok(methods.indexOf("renderPreview") < methods.indexOf("removePreview"));
  const data = body(result);
  assert.equal(data.revision, ae.revision(12), "the call returns the revision after cleanup");
  assert.match(String(data.revision), /^r1-fake/);
  // Overrides are previews: never deduplicated as "unchanged".
  const again = await call("ae_render_frame", {
    compId: 12,
    frames: [0, 10],
    maxSize: 256,
    overrides: [{ layer: layer.id, property: ["ADBE Transform Group", "ADBE Opacity"], value: 40 }]
  });
  assert.equal(images(again), 2);
});

test("a missing override layer fails before anything is created; a failed removal warns", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const { call } = await connect(ae);
  const missing = await call("ae_render_frame", {
    frames: [0],
    overrides: [{ layer: 999999, property: ["ADBE Transform Group", "ADBE Opacity"], value: 1 }]
  });
  assert.equal(missing.isError, true);
  assert.equal(ae.previewComps.size, 0);
  const sticky = new SlowHost(ae, 0, true);
  const { call: callSticky } = await connect(sticky);
  const result = await callSticky("ae_render_frame", {
    frames: [0],
    overrides: [{ layer: layer.id, property: ["ADBE Transform Group", "ADBE Opacity"], value: 10 }]
  });
  assert.equal(images(result), 1);
  assert.match(body(result).warnings.join(" "), /preview comp/);
  assert.equal(ae.previewComps.size, 1, "a stuck copy is reported, never silently dropped");
});

test("override validation and the host request contract", () => {
  const ok = [
    { layer: 1, property: ["ADBE Transform Group", "ADBE Position"], value: [1, 2] },
    { layer: 1, property: ["ADBE Effect Parade", "2", "ADBE Fill-0002"], value: "#FF0000" }
  ];
  assert.equal(previewOverridesProblem(ok), undefined);
  for (const bad of [
    [],
    new Array(LIMITS.renderOverrides + 1).fill(ok[0]),
    [{ layer: 0, property: ["ADBE Transform Group", "ADBE Opacity"], value: 1 }],
    [{ layer: 1, property: ["ADBE Transform Group", "ADBE Opacity"], value: 101 }],
    [{ layer: 1, property: ["ADBE Transform Group", "ADBE Position"], value: 5 }],
    [{ layer: 1, property: ["ADBE Transform Group", "ADBE Nope"], value: 5 }],
    [{ layer: 1, property: ["ADBE Effect Parade", "0", "x"], value: 5 }],
    [{ layer: 1, property: ["ADBE Effect Parade", "1", "x"], value: { id: 3 } }],
    [{ layer: 1, property: ["ADBE Effect Parade", "1", "x"], value: null }],
    [ok[0], ok[0]],
    [{ layer: 1, property: ["ADBE Transform Group", "ADBE Opacity"], value: 1, extra: 1 }]
  ])
    assert.notEqual(previewOverridesProblem(bad), undefined, JSON.stringify(bad));
  const request = (method: string, params: unknown) => ({
    schemaVersion: 1,
    requestId: "preview-1",
    method,
    params
  });
  assert.equal(validateHostRequest(request("renderPreview", { frames: [0], overrides: ok })), true);
  assert.equal(validateHostRequest(request("renderPreview", { frames: [0] })), false);
  assert.equal(validateHostRequest(request("removePreview", { compId: 3 })), true);
  assert.equal(validateHostRequest(request("removePreview", {})), false);
  assert.equal(
    validateAgentError(
      agentError("AE_BUSY", "busy", {
        retryable: true,
        busy: { method: "renderFrame", seconds: 3 }
      })
    ),
    true
  );
  assert.equal(
    validateAgentError(agentError("AE_BUSY", "busy", { busy: { method: "x" } as never })),
    false
  );
});
