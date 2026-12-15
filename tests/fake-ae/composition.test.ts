import assert from "node:assert/strict";
import { test } from "node:test";
import { validateToolResult, type HostReply, type JsonValue } from "@motion-mcp/contracts";
import {
  applyPlan,
  captureProjectContext,
  capturePlanContext,
  type PlanHost
} from "@motion-mcp/core";
import { compositionPlans, editPlan, projectPlans } from "../fixtures/plans";
import { FakeAe } from "./fake-ae";

type CompData = {
  compId: number | null;
  createdRefs: Record<string, number>;
  createdCompRefs: Record<string, number>;
  movedLayerIds: Record<string, number>;
  createdItemIds: number[];
  completedOperations: number;
};
for (const name of ["compCreation", "compBounds"])
  test("independent fake creates project comps: " + name, async () => {
    const ae = new FakeAe(),
      context = await captureProjectContext(ae),
      plan = projectPlans(context)[name]!,
      result = await applyPlan(ae, plan, context, { requestId: "project_" + name });
    assert.ok(validateToolResult(result));
    assert.equal(result.status, "ok", result.error?.message);
    const data = result.data as CompData;
    assert.equal(data.compId, null);
    assert.deepEqual(result.createdLayerIds, []);
    for (const op of plan.operations) {
      if (op.op !== "createComp") continue;
      const comp = ae.comps.get(data.createdCompRefs[op.ref]!)!;
      assert.equal(comp.name, op.name ?? op.ref);
      assert.deepEqual([comp.width, comp.height], op.size);
      assert.equal(Math.round(comp.durationSeconds / comp.frameDuration), op.durationFrames);
      assert.equal(comp.pixelAspect, op.pixelAspect ?? 1);
      assert.match(comp.comment!, /^AEMotionAgent:v1 task=p_/);
      assert.equal(comp.layers.length, 0);
    }
    assert.deepEqual(data.createdItemIds, Object.values(data.createdCompRefs));
    assert.notEqual(result.revision, context.revision);
    assert.equal(ae.activeCompId, 12, "creation does not change the active comp");
  });
test("project partial failure keeps the first comps and reports their identities", async () => {
  const ae = new FakeAe(),
    context = await captureProjectContext(ae);
  ae.failOperation = 2;
  const result = await applyPlan(ae, projectPlans(context).compPartial!, context, {
    requestId: "project_partial"
  });
  assert.equal(result.status, "partial");
  assert.equal(result.error?.operationIndex, 2);
  assert.deepEqual(Object.keys((result.data as CompData).createdCompRefs), ["first", "second"]);
  assert.equal(ae.comps.size, 3);
});
test("project revisions fence comp creation; comp inspections invalidate too", async () => {
  const ae = new FakeAe(),
    context = await captureProjectContext(ae);
  ae.addLayer();
  const stale = await applyPlan(ae, projectPlans(context).compCreation!, context, {
    requestId: "project_stale"
  });
  assert.equal(stale.error?.code, "STALE_STATE");
  assert.equal(stale.error?.partialChanges, false);
  assert.equal(ae.comps.size, 1);
});
for (const fps of [24, 30, 30000 / 1001])
  for (const name of ["precomposeMotion", "precomposeNested"])
    test("independent fake precompose fixture " + name + " at " + fps, async () => {
      const ae = new FakeAe(fps),
        user = ae.addLayer("text", "User comment");
      user.selected = true;
      const before = structuredClone(user),
        context = await capturePlanContext(ae, 12),
        plan = compositionPlans(context)[name]!,
        result = await applyPlan(ae, plan, context, { requestId: "pre_" + name });
      assert.ok(validateToolResult(result));
      assert.equal(result.status, "ok", result.error?.message);
      const data = result.data as CompData,
        host = ae.comps.get(12)!;
      if (name === "precomposeMotion") {
        const container = host.layers[0]!,
          nested = ae.comps.get(data.createdCompRefs.group!)!;
        assert.equal(container.id, data.createdRefs.group);
        assert.equal(container.type, "precomp");
        assert.equal(container.sourceId, nested.id);
        assert.equal(container.properties[4]!.keys.length, 2);
        assert.deepEqual(
          nested.layers.map((layer) => layer.id),
          [data.movedLayerIds[data.createdRefs.title!], data.movedLayerIds[data.createdRefs.card!]]
        );
        assert.equal(nested.layers[0]!.parentId, nested.layers[1]!.id, "inner parenting kept");
        assert.equal(nested.layers[0]!.properties[1]!.keys.length, 2, "moved keys kept");
        assert.deepEqual([nested.width, nested.height, nested.frameRate], [1920, 1080, fps]);
      } else {
        const outer = ae.comps.get(data.createdCompRefs.outer!)!,
          inner = ae.comps.get(data.createdCompRefs.inner!)!;
        assert.equal(host.layers[0]!.name, "Outer group");
        assert.equal(outer.layers.length, 2);
        assert.equal(inner.layers.length, 2);
        assert.equal(Object.keys(data.movedLayerIds).length, 4);
        assert.ok(outer.layers.some((layer) => layer.sourceId === inner.id));
      }
      assert.ok(!host.layers.some((layer) => String(layer.id) in data.movedLayerIds));
      assert.deepEqual(
        host.layers.find((layer) => layer.id === user.id),
        before,
        "untouched inspected artwork"
      );
    });
test("existing-ID precompose moves explicit user layers and reports their new IDs", async () => {
  const ae = new FakeAe(),
    parent = ae.addLayer("shape", "Parent comment"),
    child = ae.addLayer("text", "Child comment"),
    lone = ae.addLayer("shape");
  ae.edit(child, (layer) => (layer.parentId = parent.id));
  const context = await capturePlanContext(ae, 12),
    result = await applyPlan(
      ae,
      editPlan(context, [
        { op: "precompose", layers: [{ id: child.id }, { id: parent.id }], ref: "group" }
      ]),
      context,
      { requestId: "pre_existing" }
    );
  assert.equal(result.status, "ok", result.error?.message);
  const data = result.data as CompData,
    nested = ae.comps.get(data.createdCompRefs.group!)!;
  assert.deepEqual(
    nested.layers.map((layer) => layer.comment),
    ["Child comment", "Parent comment"]
  );
  assert.equal(nested.layers[0]!.parentId, data.movedLayerIds[parent.id]);
  assert.deepEqual(
    [...result.changedLayerIds].sort((a, b) => a - b),
    [parent.id, child.id, data.createdRefs.group!].sort((a, b) => a - b)
  );
  assert.equal(ae.comps.get(12)!.layers.length, 2);
  assert.ok(ae.comps.get(12)!.layers.includes(lone));
});
test("precompose refuses either end of a track matte link before dispatch", async () => {
  const ae = new FakeAe(),
    matte = ae.addLayer("shape"),
    matted = ae.addLayer("shape");
  ae.edit(matted, (layer) => (layer.trackMatte = { layerId: matte.id, type: "alpha" }));
  const context = await capturePlanContext(ae, 12),
    requests = ae.requests.length;
  for (const id of [matte.id, matted.id]) {
    const result = await applyPlan(
      ae,
      editPlan(context, [{ op: "precompose", layers: [{ id }], ref: "group" }]),
      context,
      { requestId: "pre_matte_" + id }
    );
    assert.equal(result.error?.code, "UNSUPPORTED");
    assert.equal(result.error?.partialChanges, false);
  }
  assert.equal(ae.requests.length, requests);
  assert.equal(ae.comps.size, 1);
});
test("core refuses crossing links before any fake dispatch", async () => {
  const ae = new FakeAe(),
    parent = ae.addLayer("shape"),
    child = ae.addLayer("shape");
  ae.edit(child, (layer) => (layer.parentId = parent.id));
  const context = await capturePlanContext(ae, 12),
    requests = ae.requests.length,
    result = await applyPlan(
      ae,
      editPlan(context, [{ op: "precompose", layers: [{ id: child.id }], ref: "group" }]),
      context,
      { requestId: "pre_crossing" }
    );
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(ae.requests.length, requests);
});
test("fake precompose partial failure keeps the completed move and new identities", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12);
  ae.failOperation = 2;
  const result = await applyPlan(ae, compositionPlans(context).precomposePartial!, context, {
    requestId: "pre_partial"
  });
  assert.equal(result.status, "partial");
  assert.equal(result.error?.operationIndex, 2);
  const data = result.data as CompData;
  assert.equal(Object.keys(data.movedLayerIds).length, 1);
  assert.equal(ae.comps.get(12)!.layers[0]!.id, data.createdRefs.solo);
});
function tamper(ae: FakeAe, edit: (data: Record<string, JsonValue>) => void): PlanHost {
  return {
    async request(request, pin) {
      const reply: HostReply = await ae.request(request, pin);
      if (request.method === "applyBatch" && reply.result.status === "ok")
        edit(reply.result.data as Record<string, JsonValue>);
      return reply;
    }
  };
}
for (const [label, edit, project] of [
  ["missing comp refs", (data: Record<string, JsonValue>) => delete data.createdCompRefs, false],
  ["missing moved map", (data: Record<string, JsonValue>) => delete data.movedLayerIds, false],
  [
    "moved ID reused as an inspected ID",
    (data: Record<string, JsonValue>) => {
      const moved = data.movedLayerIds as Record<string, number>;
      for (const key of Object.keys(moved)) moved[key] = Number(key);
    },
    false
  ],
  [
    "comp ID absent from created items",
    (data: Record<string, JsonValue>) => (data.createdItemIds = []),
    true
  ],
  ["wrong project scope", (data: Record<string, JsonValue>) => (data.compId = 12), true]
] as const)
  test("executor treats malformed comp results as unknown changes: " + label, async () => {
    const ae = new FakeAe(),
      user = ae.addLayer("shape");
    const context = project ? await captureProjectContext(ae) : await capturePlanContext(ae, 12);
    const plan =
      "project" in context
        ? projectPlans(context).compCreation!
        : editPlan(context, [{ op: "precompose", layers: [{ id: user.id }], ref: "group" }]);
    const result = await applyPlan(tamper(ae, edit), plan, context, { requestId: "tamper" });
    assert.equal(result.status, "partial");
    assert.equal(result.error?.code, "PROTOCOL_MISMATCH");
    assert.equal(result.error?.partialChanges, true);
  });

test("project plan returns createdCompRevisions usable for the next comp plan, and warns when capture fails", async () => {
  const ae = new FakeAe();
  const project = await captureProjectContext(ae);
  const created = await applyPlan(
    ae,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: project.revision },
      intent: "Create intro comp",
      assumptions: [],
      operations: [
        { op: "createComp", ref: "intro", size: [1920, 1080], frameRate: 24, durationFrames: 120 }
      ]
    },
    project,
    { requestId: "created_comp_revisions_ok" }
  );
  assert.equal(created.status, "ok", created.error?.message);
  const data = created.data as CompData & { createdCompRevisions?: Record<string, string> };
  const compId = data.createdCompRefs.intro!;
  assert.ok(data.createdCompRevisions);
  const expectedRevision = (await capturePlanContext(ae, compId)).revision;
  assert.equal(data.createdCompRevisions[String(compId)], expectedRevision);

  // Follow-up comp plan succeeds directly using createdCompRevisions.
  const compContext = await capturePlanContext(ae, compId);
  const next = await applyPlan(
    ae,
    editPlan(compContext, [
      {
        op: "createText",
        ref: "t",
        text: "Hello",
        style: { font: "ArialMT", size: 72, fill: "#FFFFFF" },
        position: [960, 540]
      }
    ]),
    compContext,
    { requestId: "created_comp_revisions_followup" }
  );
  assert.equal(next.status, "ok", next.error?.message);

  // When capture fails for a created comp, omit it and add the warning.
  const project2 = await captureProjectContext(ae);
  const failingHost: PlanHost = {
    request: async (request, session) => {
      if (request.method === "inspectComp") throw new Error("boom");
      return ae.request(request, session);
    }
  };
  const warned = await applyPlan(
    failingHost,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: project2.revision },
      intent: "Create comp with failed capture",
      assumptions: [],
      operations: [
        { op: "createComp", ref: "c2", size: [1280, 720], frameRate: 30, durationFrames: 60 }
      ]
    },
    project2,
    { requestId: "created_comp_revisions_warn" }
  );
  assert.equal(warned.status, "ok", warned.error?.message);
  const warnedData = warned.data as CompData & { createdCompRevisions?: Record<string, string> };
  const c2Id = warnedData.createdCompRefs.c2!;
  assert.deepEqual(warnedData.createdCompRevisions, {});
  assert.ok(
    warned.warnings.includes("Call ae_inspect_comp for comp " + c2Id + " before planning in it.")
  );

  // Cap at first 8 created comps.
  const project3 = await captureProjectContext(ae);
  const nine = await applyPlan(
    ae,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: project3.revision },
      intent: "Create 9 comps",
      assumptions: [],
      operations: Array.from({ length: 9 }, (_, i) => ({
        op: "createComp" as const,
        ref: "c" + i,
        size: [640, 360] as [number, number],
        frameRate: 24,
        durationFrames: 24
      }))
    },
    project3,
    { requestId: "created_comp_revisions_cap8" }
  );
  assert.equal(nine.status, "ok", nine.error?.message);
  const nineData = nine.data as CompData & { createdCompRevisions?: Record<string, string> };
  assert.equal(Object.keys(nineData.createdCompRevisions ?? {}).length, 8);
});
