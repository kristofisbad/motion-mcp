import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  planProblem,
  validateToolResult,
  type PlanOperation
} from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext, compilePlan, validatePlan } from "@motion-mcp/core";
import {
  editPlan,
  planContext,
  threeDContext,
  threeDFlipPlan,
  threeDPlans
} from "../../fixtures/plans";
import { FakeAe, setFakeThreeD, type FakeLayer } from "../../fake-ae/fake-ae";

const layer = { id: 431 };
const code = (operation: PlanOperation, context = threeDContext()) =>
  validatePlan(editPlan(context, [operation]), context)?.code;

test("the 3D plans validate and compile", () => {
  const context = threeDContext();
  for (const [name, plan] of Object.entries(threeDPlans(context))) {
    assert.equal(planProblem(plan), undefined, name);
    assert.equal(validatePlan(plan, context), undefined, name);
    assert.ok(compilePlan(plan, context).batch.operations.length > 0, name);
  }
});

test("every layer operation is open on a 3D layer", () => {
  for (const operation of [
    { op: "setProperty", layer, property: "rotation", value: 5 },
    { op: "setProperty", layer, property: "scale", value: [50, 50, 100] },
    { op: "setSeparateDimensions", layer, separate: true },
    { op: "setAutoOrient", layer, mode: "towardCamera" },
    { op: "setText", layer, text: "Yes" },
    { op: "setParent", layer, parent: null },
    { op: "centerAnchor", layer },
    { op: "duplicate", layer, ref: "copy" },
    { op: "setOrder", layer, index: 1 },
    { op: "align", layers: [layer], to: "comp", x: "left" },
    { op: "applyPreset", layer, file: "C:\\x.ffx" }
  ] as PlanOperation[])
    assert.equal(code(operation), undefined, operation.op);
});

test("one plan switches a layer to 3D and animates its new properties", () => {
  const context = planContext();
  const plan = threeDFlipPlan(context);
  assert.equal(planProblem(plan), undefined);
  assert.equal(validatePlan(plan, context), undefined);
  // Without the switch the same edits refuse and point at it.
  const flat = editPlan(context, [plan.operations[1]!]);
  const refused = validatePlan(flat, context);
  assert.equal(refused?.code, "UNSUPPORTED");
  assert.match(refused?.hint ?? "", /threeD: true/);
  // Switched off again, Z and the 3D rotations are gone.
  const off = { op: "setLayerSwitches", layer, switches: { threeD: false } } as const;
  const back = (value: number[]) =>
    validatePlan(
      editPlan(threeDContext(), [
        off,
        { op: "setProperty", layer, property: "position", value: value as [number, number] }
      ]),
      threeDContext()
    )?.code;
  assert.equal(back([1, 2]), undefined);
  assert.equal(back([1, 2, 3]), "INVALID_VALUE");
});

test("cameras and lights take their own edits and nothing else", () => {
  for (const type of ["camera", "light"] as const) {
    const context = threeDContext();
    Object.assign(context.layers[0]!, {
      type,
      lightType: type === "light" ? "spot" : null,
      oneNode: type === "camera" ? false : null,
      threeD: false,
      effects: null,
      maskItems: null,
      textAnimators: null
    });
    for (const operation of [
      { op: "rename", layer, name: "Rig" },
      { op: "setProperty", layer, property: "position", value: [1, 2, -900] },
      { op: "setProperty", layer, property: "anchorPoint", value: [1, 2, 0] },
      { op: "setProperty", layer, property: "rotationY", value: 10 },
      { op: "setSeparateDimensions", layer, separate: true },
      { op: "setLayerEnabled", layer, enabled: false },
      { op: "duplicate", layer, ref: "copy" }
    ] as PlanOperation[])
      assert.equal(code(operation, context), undefined, type + " " + operation.op);
    for (const operation of [
      { op: "setProperty", layer, property: "opacity", value: 5 },
      { op: "setProperty", layer, property: "scale", value: [5, 5, 5] },
      { op: "setBlendMode", layer, mode: "screen" },
      { op: "setLayerSwitches", layer, switches: { threeD: true } },
      { op: "setAutoOrient", layer, mode: "towardCamera" },
      { op: "centerAnchor", layer },
      { op: "addEffect", layer, effect: "ADBE Gaussian Blur 2" }
    ] as PlanOperation[])
      assert.equal(code(operation, context), "UNSUPPORTED", type + " " + operation.op);
  }
});

test("copies between 2D and 3D layers refuse the values that hold Z", () => {
  const context = threeDContext();
  const flat = structuredClone(planContext().layers[0]!);
  flat.id = 432;
  context.layers.push(flat);
  context.comp.layerCount = 2;
  const copy = (property: string) =>
    code(
      {
        op: "copyAnimation",
        from: layer,
        to: [{ id: 432 }],
        properties: [property]
      } as PlanOperation,
      context
    );
  assert.equal(copy("rotation"), undefined);
  for (const property of ["position", "rotationY", "ADBE Transform Group"])
    assert.equal(copy(property), "UNSUPPORTED", property);
  // The host copies natively, so a layer switched in the same plan waits.
  assert.equal(
    validatePlan(
      editPlan(context, [
        { op: "setLayerSwitches", layer: { id: 432 }, switches: { threeD: true } },
        { op: "copyAnimation", from: layer, to: [{ id: 432 }], properties: ["position"] }
      ]),
      context
    )?.code,
    "VALIDATION_FAILED"
  );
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

const values = (entry: FakeLayer, name: string) =>
  entry.properties.find((property) => property.path[1] === name)!;
async function run(ae: FakeAe, id: string, operations: unknown[]) {
  const context = await capturePlanContext(ae, 12);
  const plan = editPlan(context, operations as PlanOperation[]);
  assert.equal(validatePlan(plan, context), undefined, id);
  const result = await applyPlan(ae, plan, context, { requestId: id });
  assert.ok(validateToolResult(result));
  assert.equal(result.status, "ok", result.error?.message);
  return result;
}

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

test("the camera and light allow-list names only real operations and writable paths", () => {
  const rules = BATCH_CONTRACT.cameraLight;
  const known = Object.keys(BATCH_CONTRACT.operations);
  for (const op of [...rules.operations, ...rules.propertyOperations])
    assert.ok(known.includes(op), op);
  for (const path of rules.hiddenProperties)
    assert.ok(BATCH_CONTRACT.properties.some((spec) => spec.path[1] === path));
});

test("the fake host switches, separates and joins Z", async () => {
  const ae = new FakeAe(),
    card = ae.addLayer("shape", "Card");
  const target = { id: card.id };
  await run(ae, "switch_on", [
    { op: "setLayerSwitches", layer: target, switches: { threeD: true } },
    {
      op: "setKeyframes",
      layer: target,
      property: "position",
      keys: [
        { frame: 0, value: [0, 0, 100], ease: "linear" },
        { frame: 10, value: [50, 0, 200], ease: "linear" }
      ]
    }
  ]);
  const now = () => ae.comps.get(12)!.layers.find((entry) => entry.id === card.id)!;
  assert.equal(now().threeD, true);
  assert.deepEqual(values(now(), "ADBE Scale").value, [100, 100, 100]);
  await run(ae, "separate", [{ op: "setSeparateDimensions", layer: target, separate: true }]);
  assert.deepEqual(
    values(now(), "ADBE Position_2").keys.map((key) => key.value),
    [100, 200]
  );
  await run(ae, "join", [{ op: "setSeparateDimensions", layer: target, separate: false }]);
  assert.deepEqual(
    values(now(), "ADBE Position").keys.map((key) => key.value),
    [
      [0, 0, 100],
      [50, 0, 200]
    ]
  );
  await run(ae, "switch_off", [
    { op: "setLayerSwitches", layer: target, switches: { threeD: false } }
  ]);
  assert.deepEqual(values(now(), "ADBE Position").keys[1]!.value, [50, 0]);
  assert.ok(!now().properties.some((entry) => entry.path[1] === "ADBE Rotate Y"));
});

test("align puts a tilted, distant 3D layer's on-screen edge on the comp edge", async () => {
  const ae = new FakeAe(),
    card = ae.addLayer("shape", "Card");
  ae.edit(card, (entry) => {
    Object.assign(entry, { sourceRect: { left: -100, top: -50, width: 200, height: 100 } });
    setFakeThreeD(entry, true);
    values(entry, "ADBE Position").value = [300, 200, 600] as never;
    values(entry, "ADBE Rotate Y").value = 40;
  });
  await run(ae, "align_left", [
    { op: "align", layers: [{ id: card.id }], to: "comp", x: "left", y: "top" }
  ]);
  const comp = ae.comps.get(12)!;
  const after = comp.layers.find((entry) => entry.id === card.id)!;
  const position = values(after, "ADBE Position").value as number[];
  assert.equal(position[2], 600);
  // Project the corners independently: rotation Y, then the default camera.
  const zoom = (comp.width * 50) / 36,
    turn = (40 * Math.PI) / 180;
  const corner = (x: number, y: number) => {
    const depth = zoom + position[2]! - Math.sin(turn) * x;
    return [
      comp.width / 2 + ((position[0]! + Math.cos(turn) * x - comp.width / 2) * zoom) / depth,
      comp.height / 2 + ((position[1]! + y - comp.height / 2) * zoom) / depth
    ];
  };
  const corners = [corner(-100, -50), corner(100, -50), corner(100, 50), corner(-100, 50)];
  assert.ok(Math.abs(Math.min(...corners.map((point) => point[0]!))) < 0.01);
  assert.ok(Math.abs(Math.min(...corners.map((point) => point[1]!))) < 0.01);
});

test("centerAnchor keeps a rotated 3D layer in place", async () => {
  const ae = new FakeAe(),
    card = ae.addLayer("shape", "Card");
  ae.edit(card, (entry) => {
    Object.assign(entry, { sourceRect: { left: 0, top: 0, width: 200, height: 100 } });
    setFakeThreeD(entry, true);
    values(entry, "ADBE Position").value = [300, 200, 50] as never;
    values(entry, "ADBE Rotate Y").value = 90;
  });
  await run(ae, "center_3d", [{ op: "centerAnchor", layer: { id: card.id } }]);
  const after = ae.comps.get(12)!.layers.find((entry) => entry.id === card.id)!;
  assert.deepEqual(values(after, "ADBE Anchor Point").value, [100, 50, 0]);
  // Turned 90 degrees about Y, local +X points away from X and into -Z.
  const position = values(after, "ADBE Position").value as number[];
  for (const [index, expected] of [300, 250, -50].entries())
    assert.ok(Math.abs(position[index]! - expected) < 1e-9, position.join());
});
