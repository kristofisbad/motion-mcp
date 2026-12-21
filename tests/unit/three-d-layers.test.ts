import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  planProblem,
  validateToolResult,
  type PlanOperation
} from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext, compilePlan, validatePlan } from "@motion-mcp/core";
import { editPlan, planContext, threeDContext, threeDPlans } from "../fixtures/plans";
import { FakeAe } from "../fake-ae/fake-ae";

const layer = { id: 431 };
const code = (operation: PlanOperation, context = threeDContext()) =>
  validatePlan(editPlan(context, [operation]), context)?.code;

test("geometry-free edits and [x, y, z] position validate and compile on a 3D layer", () => {
  const context = threeDContext();
  for (const [name, plan] of Object.entries(threeDPlans(context))) {
    assert.equal(planProblem(plan), undefined, name);
    assert.equal(validatePlan(plan, context), undefined, name);
    assert.ok(compilePlan(plan, context).batch.operations.length > 0, name);
  }
});

test("every other write still refuses a 3D layer", () => {
  for (const operation of [
    { op: "setProperty", layer, property: "rotation", value: 5 },
    { op: "setProperty", layer, property: "scale", value: [50, 50] },
    { op: "setProperty", layer, property: "anchorPoint", value: [0, 0] },
    { op: "setSeparateDimensions", layer, separate: true },
    { op: "setAutoOrient", layer, mode: "off" },
    { op: "setText", layer, text: "No" },
    { op: "setParent", layer, parent: null },
    { op: "centerAnchor", layer },
    { op: "duplicate", layer, ref: "copy" },
    { op: "setOrder", layer, index: 1 },
    { op: "offsetKeys", layer, frames: 2 },
    { op: "setTimeStretch", layer, percent: 50 },
    { op: "applyPreset", layer, file: "C:\\\\x.ffx" }
  ] as PlanOperation[])
    assert.equal(code(operation), "UNSUPPORTED", operation.op);
  const camera = planContext();
  camera.layers[0]!.type = "camera";
  camera.layers[0]!.effects = null;
  camera.layers[0]!.maskItems = null;
  camera.layers[0]!.textAnimators = null;
  camera.layers[0]!.threeD = true;
  assert.equal(code({ op: "rename", layer, name: "No" }, camera), "UNSUPPORTED");
});

test("position length must match the layer", () => {
  const flat = planContext();
  assert.equal(
    code({ op: "setProperty", layer, property: "position", value: [1, 2] }),
    "INVALID_VALUE"
  );
  assert.equal(
    code({ op: "setProperty", layer, property: "position", value: [1, 2, 3] }, flat),
    "INVALID_VALUE"
  );
  assert.equal(
    code({
      op: "setKeyframes",
      layer,
      property: "position",
      keys: [
        { frame: 0, value: [1, 2, 3], ease: "linear" },
        { frame: 5, value: [1, 2], ease: "linear" }
      ]
    }),
    "INVALID_VALUE"
  );
  assert.equal(
    code({ op: "setProperty", layer, property: "position", value: [1, 2, 3] }),
    undefined
  );
});

test("the fake host applies the 3D plans and refuses the rest like the core", async () => {
  const ae = new FakeAe(),
    owner = ae.addLayer("shape", "Card");
  ae.edit(owner, (entry) => {
    entry.threeD = true;
    for (const property of entry.properties)
      if (property.path[1] === "ADBE Position") property.value = [10, 20, 30] as never;
  });
  const context = await capturePlanContext(ae, 12);
  const result = await applyPlan(
    ae,
    editPlan(context, [
      { op: "rename", layer: { id: owner.id }, name: "Far card" },
      { op: "setProperty", layer: { id: owner.id }, property: "position", value: [10, 20, -300] }
    ]),
    context,
    { requestId: "three_d" }
  );
  assert.ok(validateToolResult(result));
  assert.equal(result.status, "ok", result.error?.message);
  const after = ae.comps.get(12)!.layers.find((entry) => entry.id === owner.id)!;
  assert.equal(after.name, "Far card");
  assert.deepEqual(
    after.properties.find((entry) => entry.path[1] === "ADBE Position")!.value,
    [10, 20, -300]
  );
});

test("the 3D allow-list names only real operations and writable paths", () => {
  const rules = BATCH_CONTRACT.threeDLayers;
  const known = Object.keys(BATCH_CONTRACT.operations);
  for (const op of [...rules.operations, ...rules.propertyOperations])
    assert.ok(known.includes(op), op);
  for (const path of rules.properties)
    assert.ok(BATCH_CONTRACT.properties.some((spec) => spec.path.join() === path.join()));
});
