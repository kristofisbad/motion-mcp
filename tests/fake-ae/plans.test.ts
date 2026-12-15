import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentError,
  validateToolResult,
  type AgentError,
  type HostReply,
  type HostRequest,
  type PlanOperation,
  type ToolResult
} from "@motion-mcp/contracts";
import {
  applyPlan,
  capturePlanContext,
  captureProjectContext,
  MotionAgentError,
  type PlanHost
} from "@motion-mcp/core";
import { card, editPlan, handwrittenPlans, title } from "../fixtures/plans";
import { FakeAe } from "./fake-ae";
function data(result: ToolResult) {
  return result.data as { createdRefs: Record<string, number>; completedOperations: number };
}
function valid(result: ToolResult) {
  assert.equal(validateToolResult(result), true, JSON.stringify(result));
}
function intercept(
  ae: FakeAe,
  run: (request: HostRequest, reply: HostReply) => HostReply
): PlanHost {
  return {
    async request(request, pin) {
      return run(request, await ae.request(request, pin));
    }
  };
}
for (const name of ["textSlide", "shapePop", "opacityFade", "parentMove", "multiLayer"])
  test("handwritten " + name + " through real core API and independent fake host", async () => {
    const ae = new FakeAe(),
      context = await capturePlanContext(ae, 12),
      plan = handwrittenPlans(context)[name]!;
    const result = await applyPlan(ae, plan, context, { requestId: "fixture_" + name });
    valid(result);
    assert.equal(result.status, "ok");
    assert.equal(data(result).completedOperations, plan.operations.length);
    assert.equal(ae.undoGroups, 1);
    assert.equal(ae.undoDepth, 0);
    assert.notEqual(result.revision, context.revision);
    const refs = data(result).createdRefs;
    const layers = ae.comps.get(12)!.layers;
    if (name === "parentMove") {
      const text = layers.find((layer) => layer.id === refs.title)!;
      assert.equal(text.parentId, refs.card);
      assert.deepEqual(
        text.properties[1]!.value,
        [60, 50],
        "parenting must not compensate local transforms"
      );
    }
    if (name === "textSlide") {
      const text = layers.find((layer) => layer.id === refs.title)!;
      assert.deepEqual(
        text.properties[1]!.keys.map((key) => [key.time, key.value]),
        [
          [0, [960, 700]],
          [0.5, [960, 500]]
        ]
      );
    }
    if (name === "shapePop") {
      const layer = layers.find((layer) => layer.id === refs.card)!;
      assert.deepEqual(
        layer.properties[2]!.keys.map((key) => key.value),
        [
          [0, 0],
          [115, 115],
          [100, 100]
        ]
      );
    }
    if (name === "opacityFade")
      assert.deepEqual(
        layers[0]!.properties[4]!.keys.map((key) => key.value),
        [0, 100]
      );
    if (name === "multiLayer") {
      assert.equal(layers.length, 3);
      assert.equal(layers.find((layer) => layer.id === refs.circle)!.geometry!.shape, "ellipse");
    }
    assert.ok(layers.every((layer) => layer.comment.startsWith("AEMotionAgent:v1 task=p_")));
  });
for (const fps of [24, 30, 60, 24000 / 1001, 30000 / 1001])
  test("fake host uses actual frameDuration at " + fps, async () => {
    const ae = new FakeAe(fps),
      context = await capturePlanContext(ae, 12);
    assert.equal(
      (await applyPlan(ae, handwrittenPlans(context).textSlide!, context, { requestId: "frames" }))
        .status,
      "ok"
    );
    assert.equal(ae.comps.get(12)!.layers[0]!.properties[1]!.keys[1]!.time, 15 / fps);
  });
test("every supported operation works while existing user content and selection survive", async () => {
  const ae = new FakeAe(),
    user = ae.addLayer("text", "Owner comment");
  user.selected = true;
  const original = structuredClone(user),
    context = await capturePlanContext(ae, 12);
  const plan = editPlan(context, [
    title,
    card,
    { op: "setProperty", layer: { ref: "title" }, property: "opacity", value: 42 },
    {
      op: "setKeyframes",
      layer: { ref: "title" },
      property: "position",
      keys: [
        { frame: 0, value: [100, 200], ease: "linear" },
        { frame: 15, value: [200, 200], ease: "ease" }
      ]
    },
    { op: "removeKeyframes", layer: { ref: "title" }, property: "position", frames: [0] },
    { op: "setParent", layer: { ref: "title" }, parent: { ref: "card" } },
    { op: "setParent", layer: { ref: "title" }, parent: null },
    { op: "delete", layer: { ref: "card" } }
  ]);
  const result = await applyPlan(ae, plan, context, { requestId: "every_op" });
  valid(result);
  assert.equal(result.status, "ok");
  assert.deepEqual(user, original);
  assert.equal(ae.comps.get(12)!.layers.length, 2);
  const made = ae.comps.get(12)!.layers[0]!;
  assert.equal(made.properties[4]!.value, 42);
  assert.equal(made.properties[1]!.keys.length, 1);
  assert.equal(made.properties[1]!.keys[0]!.time, 0.5);
  assert.equal(ae.undoGroups, 1);
});
test("dry run returns compiled steps but no predicted native IDs, undo group or mutation", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12),
    plan = handwrittenPlans(context).textSlide!;
  const result = await applyPlan(ae, plan, context, { requestId: "dry", dryRun: true });
  valid(result);
  assert.equal(result.status, "ok");
  assert.deepEqual(result.createdLayerIds, []);
  assert.deepEqual(result.changedLayerIds, []);
  assert.equal(result.revision, context.revision);
  assert.equal(ae.undoGroups, 0);
  assert.equal(ae.requests.filter((request) => request.method === "applyBatch").length, 0);
  assert.equal(ae.comps.get(12)!.layers.length, 0);
  assert.equal((result.data as { dryRun: boolean }).dryRun, true);
  assert.match(result.warnings[0]!, /Native preflight/);
});
test("caller mutation while the read-only freshness await is pending cannot change the dispatched plan", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12),
    plan = editPlan(context);
  let resolve!: () => void;
  const gate = new Promise<void>((done) => {
    resolve = done;
  });
  const host: PlanHost = {
    async request(request, pin) {
      if (request.method === "inspectComp") await gate;
      return ae.request(request, pin);
    }
  };
  const promise = applyPlan(host, plan, context, { requestId: "snapshot" });
  plan.operations.length = 0;
  context.hostSessionId = "other_session";
  context.revision = "r1-changed";
  resolve();
  const result = await promise;
  assert.equal(result.status, "ok");
  assert.equal(ae.comps.get(12)!.layers[0]!.text!.text, "HELLO");
});
for (const mode of ["locked", "missing", "revision", "restart"] as const)
  test("inspected state is invalidated by native " + mode + " without dispatch", async () => {
    const ae = new FakeAe(),
      layer = ae.addLayer(),
      context = await capturePlanContext(ae, 12),
      plan = editPlan(context, [
        { op: "setProperty", layer: { id: layer.id }, property: "opacity", value: 50 }
      ]);
    if (mode === "restart") ae.restart();
    else
      ae.edit(layer, (layer) => {
        if (mode === "locked") layer.locked = true;
        else if (mode === "missing") ae.comps.get(12)!.layers = [];
      });
    const result = await applyPlan(ae, plan, context, { requestId: "stale" });
    valid(result);
    assert.equal(result.error?.code, "STALE_STATE");
    assert.equal(result.error?.partialChanges, false);
    assert.equal(ae.undoGroups, 0);
    assert.equal(ae.requests.filter((request) => request.method === "applyBatch").length, 0);
  });
for (const [mode, code] of [
  ["locked", "LAYER_LOCKED"],
  ["missing", "LAYER_NOT_FOUND"],
  ["font", "FONT_MISSING"]
] as const)
  test(
    "native preflight remains authoritative for " + mode + " after Node freshness read",
    async () => {
      const ae = new FakeAe(),
        user = ae.addLayer(),
        context = await capturePlanContext(ae, 12),
        plan = editPlan(context, [
          title,
          { op: "setProperty", layer: { id: user.id }, property: "opacity", value: 50 }
        ]);
      const host: PlanHost = {
        async request(request, pin) {
          if (request.method === "applyBatch") {
            if (mode === "locked") user.locked = true;
            if (mode === "missing") ae.comps.get(12)!.layers = [];
            if (mode === "font") ae.fonts = [];
          }
          return ae.request(request, pin);
        }
      };
      const result = await applyPlan(host, plan, context, { requestId: "native_refusal" });
      valid(result);
      assert.equal(result.error?.code, code);
      assert.equal(result.error?.operationIndex, mode === "font" ? 0 : 1);
      assert.equal(result.error?.partialChanges, false);
      assert.equal(ae.undoGroups, 0);
    }
  );
for (const operationIndex of [0, 1, 2])
  test(
    "operation-indexed partial failure at " +
      operationIndex +
      " preserves actual changes and closes exactly one group",
    async () => {
      const ae = new FakeAe(),
        context = await capturePlanContext(ae, 12),
        plan = editPlan(context, [
          title,
          card,
          { op: "setProperty", layer: { ref: "title" }, property: "opacity", value: 50 }
        ]);
      ae.failOperation = operationIndex;
      const result = await applyPlan(ae, plan, context, { requestId: "partial" });
      valid(result);
      // A failure before anything changed is a clean error, not a partial result.
      const changed = operationIndex > 0;
      assert.equal(result.status, changed ? "partial" : "error");
      assert.equal(result.error?.operationIndex, operationIndex);
      assert.equal(result.error?.partialChanges, changed);
      assert.equal(data(result).completedOperations, operationIndex);
      assert.equal(result.createdLayerIds.length, operationIndex);
      assert.equal(ae.comps.get(12)!.layers.length, operationIndex);
      assert.equal(ae.undoGroups, 1);
      assert.equal(ae.undoDepth, 0);
      if (changed) assert.match(result.error!.hint, /do not replay/);
    }
  );
test("timeout does not clear the dispatched host fence; only actual completion permits a new inspect", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12),
    plan = editPlan(context);
  ae.timeoutNextMutation = true;
  const result = await applyPlan(ae, plan, context, { requestId: "timeout" });
  valid(result);
  assert.equal(result.status, "partial");
  assert.equal(result.error?.code, "TIMEOUT");
  assert.equal(result.error?.partialChanges, true);
  assert.equal(ae.requests.filter((request) => request.method === "applyBatch").length, 1);
  await assert.rejects(
    () => capturePlanContext(ae, 12),
    (error: unknown) => error instanceof MotionAgentError && error.detail.code === "AE_BUSY"
  );
  assert.equal(ae.completePending().result.status, "ok");
  const after = await capturePlanContext(ae, 12);
  assert.notEqual(after.revision, context.revision);
  assert.equal(after.layers.length, 1);
  assert.equal(ae.undoGroups, 1);
});
test("used mutation IDs are never replayed, even after a fresh inspect", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12);
  assert.equal(
    (await applyPlan(ae, editPlan(context), context, { requestId: "once" })).status,
    "ok"
  );
  const after = await capturePlanContext(ae, 12),
    result = await applyPlan(ae, editPlan(after), after, { requestId: "once" });
  assert.equal(result.error?.code, "VALIDATION_FAILED");
  assert.equal(ae.undoGroups, 1);
  assert.equal(ae.comps.get(12)!.layers.length, 1);
});
for (const code of [
  "AE_NOT_CONNECTED",
  "AE_BUSY",
  "AUTH_FAILED",
  "PROTOCOL_MISMATCH",
  "LIMIT_EXCEEDED"
] as const)
  test("known pre-dispatch " + code + " does not imply changed layers", async () => {
    const ae = new FakeAe(),
      context = await capturePlanContext(ae, 12);
    const host: PlanHost = {
      async request() {
        throw new MotionAgentError(agentError(code, "Pre-dispatch refusal."));
      }
    };
    const result = await applyPlan(host, editPlan(context), context, { requestId: "refuse" });
    valid(result);
    assert.equal(result.error?.code, code);
    assert.equal(result.status, "error");
    assert.equal(result.error?.partialChanges, false);
    assert.equal(ae.undoGroups, 0);
  });
for (const malformed of [
  "correlation",
  "session",
  "completed",
  "refs",
  "index",
  "nullData",
  "extraCreated",
  "foreignChanged",
  "falseUnchanged",
  "badRevision",
  "missingChanged",
  "exception"
])
  test(
    "post-dispatch " + malformed + " reports unknown changes, never success or automatic replay",
    async () => {
      const ae = new FakeAe(),
        context = await capturePlanContext(ae, 12);
      const host = intercept(ae, (request, reply) => {
        if (request.method !== "applyBatch") return reply;
        if (malformed === "exception") throw new Error("Broken adapter");
        if (malformed === "correlation") reply.result.requestId = "other";
        if (malformed === "session") reply.hostSessionId = "other_session";
        if (malformed === "completed")
          (reply.result.data as { completedOperations: number }).completedOperations = 0;
        if (malformed === "refs")
          (reply.result.data as { createdRefs: Record<string, number> }).createdRefs = {};
        if (malformed === "index") {
          reply.result.status = "partial";
          reply.result.error = agentError("HOST_EXCEPTION", "Bad index", {
            partialChanges: true,
            operationIndex: 99
          });
        }
        if (malformed === "nullData") reply.result.data = null;
        if (malformed === "extraCreated") reply.result.createdLayerIds.push(999);
        if (malformed === "foreignChanged") reply.result.changedLayerIds.push(999);
        if (malformed === "badRevision") reply.result.revision = "not-an-inspected-token";
        if (malformed === "missingChanged") reply.result.changedLayerIds = [];
        if (malformed === "falseUnchanged") {
          reply.result.status = "error";
          reply.result.error = agentError("HOST_EXCEPTION", "Wrong unchanged flag");
        }
        return reply;
      });
      const result = await applyPlan(host, editPlan(context), context, { requestId: "malformed" });
      valid(result);
      assert.equal(result.status, "partial");
      assert.equal(result.error?.partialChanges, true);
      assert.equal(ae.undoGroups, 1);
      assert.equal(ae.comps.get(12)!.layers.length, 1);
      assert.equal(ae.requests.filter((request) => request.method === "applyBatch").length, 1);
      assert.match(result.error!.hint, /do not replay/);
    }
  );
test("duplicate created-ref aliases are not accepted as a valid success", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12);
  const host = intercept(ae, (request, reply) => {
    if (request.method === "applyBatch") {
      const refs = (reply.result.data as { createdRefs: Record<string, number> }).createdRefs;
      refs.card = refs.title!;
    }
    return reply;
  });
  const result = await applyPlan(host, editPlan(context, [title, card]), context, {
    requestId: "alias_refs"
  });
  valid(result);
  assert.equal(result.status, "partial");
  assert.equal(result.error?.code, "PROTOCOL_MISMATCH");
  assert.equal(result.createdLayerIds.length, 2);
  assert.equal(ae.undoGroups, 1);
});
test("read-only capture is revision-consistent and pages installed fonts without mutation", async () => {
  const ae = new FakeAe();
  ae.fonts = Array.from({ length: 617 }, (_, i) => "Font" + i);
  const context = await capturePlanContext(ae, 12);
  assert.equal(context.fonts.length, 617);
  assert.equal(ae.requests.filter((request) => request.method === "listFonts").length, 2);
  assert.equal(ae.undoGroups, 0);
});
for (const mode of ["revision", "session", "capabilities", "ids", "paging"] as const)
  test("capture refuses mixed or incomplete " + mode, async () => {
    const ae = new FakeAe();
    ae.addLayer();
    const host = intercept(ae, (request, reply) => {
      if (request.method === "inspectLayers") {
        if (mode === "revision") reply.result.revision = "r1-changed";
        if (mode === "session") reply.hostSessionId = "other_session";
        const data = reply.result.data as {
          layers: { id: number; properties: Record<string, unknown>[] }[];
        };
        if (mode === "capabilities") delete data.layers[0]!.properties[0]!.canVaryOverTime;
        if (mode === "ids") data.layers[0]!.id = 999;
      }
      if (request.method === "listFonts" && mode === "paging")
        (reply.result.data as { nextOffset: number | null }).nextOffset = 0;
      return reply;
    });
    await assert.rejects(
      () => capturePlanContext(host, 12),
      (error: unknown) =>
        error instanceof MotionAgentError &&
        ["STALE_STATE", "PROTOCOL_MISMATCH"].includes(error.detail.code)
    );
    assert.equal(ae.undoGroups, 0);
  });
for (const [mode, code] of [
  ["noProject", "NO_PROJECT"],
  ["missingComp", "COMP_NOT_FOUND"]
] as const)
  test("read-only context reports " + code, async () => {
    const ae = new FakeAe();
    if (mode === "noProject") ae.projectOpen = false;
    else ae.comps.delete(12);
    await assert.rejects(
      () => capturePlanContext(ae, 12),
      (error: unknown) => error instanceof MotionAgentError && error.detail.code === code
    );
    assert.equal(ae.undoGroups, 0);
  });
test("unowned delete and invalid plans never reach the host mutation API", async () => {
  const ae = new FakeAe(),
    user = ae.addLayer("text", "Owner artwork"),
    context = await capturePlanContext(ae, 12);
  const operations: PlanOperation[] = [{ op: "delete", layer: { id: user.id } }];
  const result = await applyPlan(ae, editPlan(context, operations), context, {
    requestId: "delete_user"
  });
  valid(result);
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(ae.undoGroups, 0);
  assert.equal(ae.comps.get(12)!.layers[0], user);
  assert.equal(ae.requests.filter((request) => request.method === "applyBatch").length, 0);
});
test("executor preserves transport uncertainty details, including disconnect after dispatch", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12);
  const detail: AgentError = agentError("AE_NOT_CONNECTED", "Host disconnected.", {
    partialChanges: true,
    hint: "Inspect; do not replay."
  });
  const host: PlanHost = {
    async request(request, pin) {
      if (request.method === "applyBatch") throw new MotionAgentError(detail);
      return ae.request(request, pin);
    }
  };
  const result = await applyPlan(host, editPlan(context), context, { requestId: "disconnect" });
  valid(result);
  assert.deepEqual(result.error, detail);
  assert.equal(result.status, "partial");
});
test("large comps are inspected in revision-checked chunks", async () => {
  const ae = new FakeAe();
  while (ae.comps.get(12)!.layers.length < 250) ae.addLayer("shape");
  const context = await capturePlanContext(ae, 12);
  const sizes = ae.requests
    .filter((request) => request.method === "inspectLayers")
    .map((request) => (request.params as { layerIds: number[] }).layerIds.length);
  assert.deepEqual(sizes, [100, 100, 50]);
  assert.equal(context.layers.length, 250);
  let calls = 0;
  const host = intercept(ae, (request, reply) => {
    if (request.method === "inspectLayers" && ++calls === 2)
      return { ...reply, result: { ...reply.result, revision: "r1-other" } };
    return reply;
  });
  await assert.rejects(
    capturePlanContext(host, 12),
    (error) => error instanceof MotionAgentError && error.detail.code === "STALE_STATE"
  );
});
test("createdCompRevisions uses one inspectComp per comp and warns for comps left without a revision", async () => {
  const ae = new FakeAe();
  const project = await captureProjectContext(ae);
  const ops: PlanOperation[] = Array.from({ length: 9 }, (_, index) => ({
    op: "createComp",
    ref: "c" + (index + 1),
    name: "Comp " + (index + 1),
    size: [1920, 1080] as [number, number],
    frameRate: 30,
    durationFrames: 30
  }));
  const result = await applyPlan(
    ae,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: project.revision },
      intent: "Create nine comps",
      assumptions: [],
      operations: ops
    },
    project,
    { requestId: "nine_comps" }
  );
  valid(result);
  assert.equal(result.status, "ok");
  const afterApply = ae.requests.slice(
    ae.requests.findIndex((entry) => entry.method === "applyBatch") + 1
  );
  assert.equal(afterApply.filter((entry) => entry.method === "listFonts").length, 0);
  assert.equal(afterApply.filter((entry) => entry.method === "inspectLayers").length, 0);
  assert.equal(afterApply.filter((entry) => entry.method === "inspectComp").length, 8);
  const payload = result.data as {
    createdCompRefs: Record<string, number>;
    createdCompRevisions: Record<string, string>;
  };
  assert.equal(Object.keys(payload.createdCompRevisions).length, 8);
  const ninthId = payload.createdCompRefs.c9!;
  assert.equal(payload.createdCompRevisions[String(ninthId)], undefined);
  assert.ok(
    result.warnings.includes(
      "Call ae_inspect_comp for comp " + ninthId + " before planning in it."
    ),
    result.warnings.join("\n")
  );
});
test("applyPlan returns a valid error ToolResult on an invalid requestId", async () => {
  const ae = new FakeAe();
  const context = await capturePlanContext(ae, 12);
  const before = ae.requests.length;
  const result = await applyPlan(ae, editPlan(context), context, { requestId: "bad id!" });
  valid(result);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "VALIDATION_FAILED");
  assert.equal(result.error?.partialChanges, false);
  assert.equal(ae.requests.length, before);
});
