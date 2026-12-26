import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  EDIT_PLAN_SCHEMA,
  batchProblem,
  contextProblem,
  planProblem,
  type PlanContext
} from "@motion-mcp/contracts";
import { validatePlan } from "@motion-mcp/core";
import { card, planContext } from "../../fixtures/plans";
import timingGuide from "../../../guides/keys-and-timing.md";

const plan = (...operations: Record<string, unknown>[]) => ({
  schemaVersion: 1,
  target: { compId: 12, expectRevision: "r1-fixture" },
  intent: "Markers",
  assumptions: [],
  operations
});
const add = (markers: unknown, extra: Record<string, unknown> = {}) => ({
  op: "addMarkers",
  target: { comp: true },
  markers,
  ...extra
});

test("addMarkers and removeOwnedMarkers structure", () => {
  const layer = { id: 431 };
  const cases: [Record<string, unknown>, string | undefined][] = [
    [add([{ frame: 0 }]), undefined],
    [add([{ frame: 5, comment: "3.1", duration: 2, label: 1 }], { replaceOwned: true }), undefined],
    [add([{ frame: 5, comment: "x".repeat(255), label: 16 }]), undefined],
    [{ op: "addMarkers", target: { layer }, markers: [{ frame: 1 }] }, undefined],
    [{ op: "removeOwnedMarkers", target: { comp: true } }, undefined],
    [{ op: "removeOwnedMarkers", target: { layer } }, undefined],
    // markers: count, frame, comment, duration, label
    [add([]), "INVALID_VALUE"],
    [add(Array.from({ length: 1000 }, (_, frame) => ({ frame }))), undefined],
    [add(Array.from({ length: 1001 }, (_, frame) => ({ frame }))), "INVALID_VALUE"],
    [add("nope"), "INVALID_VALUE"],
    [add([{ frame: -1 }]), "INVALID_VALUE"],
    [add([{ frame: 1.5 }]), "INVALID_VALUE"],
    [add([{ comment: "no frame" }]), "INVALID_VALUE"],
    [add([{ frame: 1, comment: "x".repeat(256) }]), "INVALID_VALUE"],
    [add([{ frame: 1, comment: 4 }]), "INVALID_VALUE"],
    [add([{ frame: 1, comment: "a\0b" }]), "INVALID_VALUE"],
    [add([{ frame: 1, duration: -1 }]), "INVALID_VALUE"],
    [add([{ frame: 1, duration: 0.5 }]), "INVALID_VALUE"],
    [add([{ frame: 1, label: 17 }]), "INVALID_VALUE"],
    [add([{ frame: 1, label: -1 }]), "INVALID_VALUE"],
    [add([{ frame: 1, label: 1.5 }]), "INVALID_VALUE"],
    [add([{ frame: 1, color: "red" }]), "INVALID_VALUE"],
    [add([{ frame: 3 }, { frame: 3, comment: "dup" }]), "INVALID_VALUE"],
    [add([{ frame: 1 }], { replaceOwned: "yes" }), "INVALID_VALUE"],
    [add([{ frame: 1 }], { extra: true }), "VALIDATION_FAILED"],
    // targets
    [{ op: "addMarkers", target: {}, markers: [{ frame: 1 }] }, "INVALID_VALUE"],
    [{ op: "addMarkers", target: { comp: false }, markers: [{ frame: 1 }] }, "INVALID_VALUE"],
    [{ op: "addMarkers", target: { comp: true, layer }, markers: [{ frame: 1 }] }, "INVALID_VALUE"],
    [{ op: "addMarkers", target: { layer: { id: 0 } }, markers: [{ frame: 1 }] }, "INVALID_VALUE"],
    [{ op: "addMarkers", target: { layer: 5 }, markers: [{ frame: 1 }] }, "INVALID_VALUE"],
    [{ op: "addMarkers", markers: [{ frame: 1 }] }, "VALIDATION_FAILED"],
    [
      { op: "addMarkers", target: { layer: { ref: "later" } }, markers: [{ frame: 1 }] },
      "VALIDATION_FAILED"
    ],
    [{ op: "removeOwnedMarkers", target: { layer: { ref: "later" } } }, "VALIDATION_FAILED"],
    [{ op: "removeOwnedMarkers", target: { comp: true }, replaceOwned: true }, "VALIDATION_FAILED"],
    [{ op: "removeOwnedMarkers" }, "VALIDATION_FAILED"]
  ];
  for (const [op, code] of cases)
    assert.equal(planProblem(plan(op))?.code, code, JSON.stringify(op).slice(0, 160));
  // A ref created earlier in the plan is a valid target.
  assert.equal(
    planProblem(
      plan(
        { ...card, ref: "card" },
        { op: "addMarkers", target: { layer: { ref: "card" } }, markers: [{ frame: 1 }] }
      )
    ),
    undefined
  );
});

test("batch markers are normalized, exact and use one shared limit", () => {
  const batch = (op: Record<string, unknown>) => ({
    schemaVersion: 1,
    taskId: "marker_check",
    summary: "Markers",
    compId: 12,
    expectRevision: "r1-x",
    operations: [op]
  });
  const full = { frame: 1, comment: "", duration: 0, label: 0 };
  assert.equal(
    batchProblem(
      batch({ op: "addMarkers", target: { comp: true }, markers: [full], replaceOwned: false })
    ),
    undefined
  );
  // The host batch carries no defaults: every field is required.
  for (const op of [
    { op: "addMarkers", target: { comp: true }, markers: [{ frame: 1 }], replaceOwned: false },
    { op: "addMarkers", target: { comp: true }, markers: [full, full], replaceOwned: false }
  ])
    assert.equal(batchProblem(batch(op))?.code, "INVALID_VALUE", JSON.stringify(op));
  assert.equal(
    batchProblem(batch({ op: "addMarkers", target: { comp: true }, markers: [full] }))?.code,
    "VALIDATION_FAILED"
  );
  assert.equal(BATCH_CONTRACT.markers.perOperation, 1000);
  assert.equal(BATCH_CONTRACT.markers.ownerKey, "AEMotionAgent:v1");
});

test("the plan schema lists both marker operations with their limits", () => {
  const schemas = (
    EDIT_PLAN_SCHEMA.properties.operations as {
      items: { oneOf: { properties: Record<string, Record<string, unknown>> }[] };
    }
  ).items.oneOf;
  const find = (name: string) =>
    schemas.find((entry) => (entry.properties.op as { const?: string }).const === name)!;
  const markers = find("addMarkers").properties.markers as {
    maxItems: number;
    items: { properties: { label: { maximum: number }; comment: { maxLength: number } } };
  };
  assert.equal(markers.maxItems, 1000);
  assert.equal(markers.items.properties.label.maximum, 16);
  assert.equal(markers.items.properties.comment.maxLength, 255);
  assert.ok(find("removeOwnedMarkers"));
});

test("semantic validation checks frames against the real comp and the layer", () => {
  const context = planContext(); // 2 s at 30 fps: frames 0-59, layer 431
  const run = (...operations: Record<string, unknown>[]) =>
    validatePlan(
      { ...plan(...operations), target: { compId: 12, expectRevision: "r1-fixture" } },
      context
    );
  assert.equal(run(add([{ frame: 59 }])), undefined);
  assert.equal(run(add([{ frame: 60 }]))?.code, "INVALID_VALUE");
  assert.equal(run(add([{ frame: 55, duration: 5 }])), undefined);
  assert.equal(run(add([{ frame: 55, duration: 6 }]))?.code, "INVALID_VALUE");
  assert.equal(
    run({ op: "addMarkers", target: { layer: { id: 431 } }, markers: [{ frame: 1 }] }),
    undefined
  );
  const stale = run({ op: "addMarkers", target: { layer: { id: 999 } }, markers: [{ frame: 1 }] });
  assert.equal(stale?.code, "LAYER_NOT_FOUND");
  assert.equal(stale?.operationIndex, 0);
  // At 24 fps the same 2 s hold 48 frames.
  const slow = planContext(24);
  assert.equal(validatePlan(plan(add([{ frame: 47 }])), slow), undefined);
  assert.equal(validatePlan(plan(add([{ frame: 48 }])), slow)?.code, "INVALID_VALUE");
});

test("inspection marker counts are optional but must be consistent", () => {
  const base = (): PlanContext => planContext();
  assert.equal(contextProblem(base()), undefined);
  const counted = base();
  counted.comp.compMarkers = 3;
  counted.comp.ownedMarkers = 2;
  counted.layers[0]!.markers = 1;
  counted.layers[0]!.ownedMarkers = 1;
  assert.equal(contextProblem(counted), undefined);
  const half = base();
  half.comp.compMarkers = 3;
  assert.equal(contextProblem(half)?.code, "PROTOCOL_MISMATCH");
  const more = base();
  more.layers[0]!.markers = 1;
  more.layers[0]!.ownedMarkers = 2;
  assert.equal(contextProblem(more)?.code, "PROTOCOL_MISMATCH");
});

test("the guide's beat formula multiplies by the frame rate", () => {
  // Prettier once rewrapped "* f" into a Markdown bullet, turning it into "- f".
  assert.ok(timingGuide.includes("`round((t0+n*60/b)*f)`"));
  assert.ok(!/\)\s*\n\s*-\s*f\)/.test(timingGuide));
});
