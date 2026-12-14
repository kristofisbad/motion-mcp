import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PROPERTY_ALIASES,
  validateToolResult,
  type HostBatch,
  type PlanOperation
} from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext, compilePlan } from "@motion-mcp/core";
import { curve, editPlan, geometryPlans, polygon } from "../fixtures/plans";
import { FakeAe } from "./fake-ae";
type GeometryData = {
  createdRefs: Record<string, number>;
  createdSourceRefs: object;
  createdItemIds: number[];
  createdFolderIds: number[];
  completedOperations: number;
};
for (const fps of [24, 30, 60, 30000 / 1001])
  for (const name of ["editableGeometry", "geometryBounds"])
    test("independent fake geometry fixture: " + name + " at " + fps, async () => {
      const ae = new FakeAe(fps),
        comp = ae.comps.get(12)!;
      const user = ae.addLayer("shape", "User content");
      user.selected = true;
      const before = structuredClone(user),
        context = await capturePlanContext(ae, 12),
        plan = geometryPlans(context)[name]!;
      const result = await applyPlan(ae, plan, context, { requestId: "geometry_fixture" });
      assert.ok(validateToolResult(result));
      assert.equal(result.status, "ok", result.error?.message);
      const data = result.data as GeometryData;
      for (const op of plan.operations) {
        if (op.op !== "createShape") continue;
        const layer = comp.layers.find((layer) => layer.id === data.createdRefs[op.ref])!;
        assert.equal(layer.type, "shape");
        assert.equal(layer.name, op.name ?? op.ref);
        assert.match(layer.comment, /^AEMotionAgent:v1 task=p_/);
        assert.equal(layer.sourceId, undefined);
        assert.deepEqual(
          layer.geometry,
          op.shape === "polygon"
            ? {
                shape: "polygon",
                points: op.points,
                radius: op.radius,
                fill: [18 / 255, 171 / 255, 52 / 255]
              }
            : {
                shape: "path",
                geometry: op.shape === "path" && "geometry" in op ? op.geometry : undefined,
                fill: [171 / 255, 18 / 255, 52 / 255]
              }
        );
      }
      if (name === "editableGeometry") {
        const curveLayer = comp.layers.find((layer) => layer.id === data.createdRefs.curve)!;
        assert.equal(curveLayer.parentId, data.createdRefs.polygon);
        assert.equal(comp.layers[0]!.id, data.createdRefs.closedCurve);
        const position = curveLayer.properties.find(
          (property) => property.path[1] === PROPERTY_ALIASES.position[1]
        )!;
        assert.deepEqual(
          position.keys.map((key) => key.time),
          [0, 15 / fps]
        );
        assert.deepEqual(
          position.keys.map((key) => key.value),
          [
            [600, 500],
            [700, 450]
          ]
        );
      }
      assert.deepEqual(user, before);
      assert.deepEqual(data.createdSourceRefs, {});
      assert.deepEqual(data.createdItemIds, []);
      assert.deepEqual(data.createdFolderIds, []);
      assert.equal(ae.items.size, 0);
      assert.equal(ae.undoGroups, 1);
      assert.equal(ae.undoDepth, 0);
    });
test("geometry dry run creates no layers, sources, or undo group", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12);
  const result = await applyPlan(ae, editPlan(context, [polygon, curve]), context, {
    requestId: "geometry_dry",
    dryRun: true
  });
  assert.equal(result.status, "ok");
  assert.equal(ae.comps.get(12)!.layers.length, 0);
  assert.equal(ae.items.size, 0);
  assert.equal(ae.undoGroups, 0);
  assert.equal(
    ae.requests.some((request) => request.method === "applyBatch"),
    false
  );
});
test("independent fake owns geometry data without aliasing caller arrays", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12),
    plan = editPlan(context, [curve]);
  const result = await applyPlan(ae, plan, context, { requestId: "geometry_copy" });
  assert.equal(result.status, "ok");
  const caller = plan.operations[0] as typeof curve;
  caller.geometry.vertices[0]![0] = 999;
  caller.geometry.inTangents[0]![0] = 999;
  const geometry = ae.comps.get(12)!.layers[0]!.geometry;
  assert.equal(geometry?.shape, "path");
  if (geometry?.shape !== "path" || !("geometry" in geometry)) throw new Error("Missing path");
  assert.deepEqual(geometry.geometry, curve.geometry);
});
test("geometry failure reports completed refs and deletion preserves unrelated artwork", async () => {
  const ae = new FakeAe(),
    user = ae.addLayer("shape", "User artwork");
  user.selected = true;
  const before = structuredClone(user),
    context = await capturePlanContext(ae, 12);
  ae.failOperation = 1;
  const result = await applyPlan(ae, geometryPlans(context).geometryPartial, context, {
    requestId: "geometry_partial"
  });
  assert.ok(validateToolResult(result));
  assert.equal(result.status, "partial");
  assert.equal(result.error?.operationIndex, 1);
  assert.equal(result.error?.partialChanges, true);
  const data = result.data as GeometryData;
  assert.equal(data.completedOperations, 1);
  assert.equal(Object.keys(data.createdRefs).length, 1);
  assert.deepEqual(data.createdSourceRefs, {});
  ae.failOperation = undefined;
  const next = await capturePlanContext(ae, 12);
  const deleted = await applyPlan(
    ae,
    editPlan(next, [{ op: "delete", layer: { id: data.createdRefs.polygon! } }]),
    next,
    { requestId: "geometry_delete" }
  );
  assert.equal(deleted.status, "ok", deleted.error?.message);
  assert.deepEqual(user, before);
  assert.deepEqual(ae.comps.get(12)!.layers, [user]);
  assert.equal(ae.undoDepth, 0);
});
for (const op of [polygon, curve])
  test(
    "geometry still participates in ordered target/type/ref/ownership validation: " + op.shape,
    async () => {
      const ae = new FakeAe(),
        user = ae.addLayer("shape", "User artwork"),
        context = await capturePlanContext(ae, 12);
      const cases: PlanOperation[][] = [
        [op, { op: "setText", layer: { ref: op.ref }, text: "Wrong" }],
        [op, { op: "delete", layer: { id: user.id } }],
        [op, { op: "setParent", layer: { ref: op.ref }, parent: { ref: op.ref } }],
        [
          op,
          { op: "delete", layer: { ref: op.ref } },
          { op: "rename", layer: { ref: op.ref }, name: "Gone" }
        ]
      ];
      for (const [i, operations] of cases.entries()) {
        const result = await applyPlan(ae, editPlan(context, operations), context, {
          requestId: "geometry_guard_" + i
        });
        assert.equal(result.status, "error");
        assert.equal(result.error?.partialChanges, false);
        assert.equal(ae.undoGroups, 0);
        assert.deepEqual(ae.comps.get(12)!.layers, [user]);
      }
    }
  );
test("fake host refuses malformed path before earlier compiled creation", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12);
  const batch: HostBatch = compilePlan(editPlan(context, [polygon, curve]), context).batch;
  const path = batch.operations[1];
  if (path?.op !== "createShape" || path.shape !== "path" || !("geometry" in path))
    throw new Error("Missing path");
  path.geometry.inTangents = [[0, 0]];
  await assert.rejects(
    ae.request(
      { schemaVersion: 1, requestId: "geometry_wire", method: "applyBatch", params: { batch } },
      context.hostSessionId
    ),
    /Invalid geometry/
  );
  assert.equal(ae.undoGroups, 0);
  assert.equal(ae.comps.get(12)!.layers.length, 0);
});
