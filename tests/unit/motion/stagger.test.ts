import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EDIT_PLAN_SCHEMA,
  planProblem,
  type PlanContext,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan, expandPlan, validatePlan } from "@motion-mcp/core";
import { editPlan, planContext } from "../../fixtures/plans";

// Stack order 1..4: ids 501..504 with start/in frames (start, in, out).
function staggerContext(timings: [number, number, number][] = []): PlanContext {
  const context = planContext();
  const base = context.layers[0]!;
  const frame = context.comp.frameDuration;
  context.comp.durationSeconds = 10;
  context.comp.layerCount = 4;
  context.layers = [0, 1, 2, 3].map((index) => {
    const [start, inFrame, out] = timings[index] ?? [0, 0, 300];
    return {
      ...structuredClone(base),
      id: 501 + index,
      timing: { startSeconds: start * frame, inSeconds: inFrame * frame, outSeconds: out * frame }
    };
  });
  return context;
}
const ids = (...values: number[]) => values.map((id) => ({ id }));
function starts(context: PlanContext, operations: PlanOperation[]) {
  const plan = editPlan(context, operations);
  assert.equal(validatePlan(plan, context), undefined);
  return compilePlan(plan, context).batch.operations.map((op) => {
    assert.equal(op.op, "setTiming");
    return [(op as { layer: { id: number } }).layer.id, (op as { timing: object }).timing];
  });
}

test("stagger top-to-bottom keeps the first layer and steps later in-points", () => {
  const context = staggerContext(),
    before = structuredClone(context);
  assert.deepEqual(
    starts(context, [
      { op: "stagger", layers: ids(503, 501, 504, 502), stepFrames: 2, order: "topToBottom" }
    ]),
    [
      [502, { startFrame: 2 }],
      [503, { startFrame: 4 }],
      [504, { startFrame: 6 }]
    ]
  );
  assert.deepEqual(context, before);
});

test("stagger orders: given keeps the listed order, bottomToTop reverses the stack", () => {
  const context = staggerContext();
  assert.deepEqual(
    starts(context, [{ op: "stagger", layers: ids(503, 501), stepFrames: 5, order: "given" }]),
    [[501, { startFrame: 5 }]]
  );
  assert.deepEqual(
    starts(context, [
      { op: "stagger", layers: ids(501, 502, 503), stepFrames: 3, order: "bottomToTop" }
    ]),
    [
      [502, { startFrame: 3 }],
      [501, { startFrame: 6 }]
    ]
  );
});

test("stagger lines up visible in-points of trimmed, offset and reversed layers", () => {
  // 501 begins at frame 10; 502 is trimmed (start 0, in 20); 503 starts at -4;
  // 504 is time-reversed (in 90 > out 30), so its bar begins at frame 30.
  const context = staggerContext([
    [10, 10, 100],
    [0, 20, 120],
    [-4, -4, 200],
    [12, 90, 30]
  ]);
  assert.deepEqual(
    starts(context, [
      { op: "stagger", layers: ids(501, 502, 503, 504), stepFrames: 4, order: "given" }
    ]),
    [
      [502, { startFrame: -6 }], // in 20 -> 14
      [503, { startFrame: 18 }], // in -4 -> 18
      [504, { startFrame: 4 }] // visible 30 -> 22
    ]
  );
});

test("stagger is idempotent and supports zero and negative steps", () => {
  const aligned = staggerContext([
    [0, 0, 300],
    [2, 2, 300],
    [4, 4, 300]
  ]);
  assert.deepEqual(
    starts(aligned, [{ op: "stagger", layers: ids(501, 502, 503), stepFrames: 2, order: "given" }]),
    [
      [502, { startFrame: 2 }],
      [503, { startFrame: 4 }]
    ]
  );
  assert.deepEqual(
    starts(aligned, [{ op: "stagger", layers: ids(501, 503), stepFrames: 0, order: "given" }]),
    [[503, { startFrame: 0 }]]
  );
  assert.deepEqual(
    starts(staggerContext(), [
      { op: "stagger", layers: ids(501, 502), stepFrames: -3, order: "given" }
    ]),
    [[502, { startFrame: -3 }]]
  );
});

test("stagger expands inline, keeps neighbors and reports the index mapping", () => {
  const context = staggerContext();
  const plan = editPlan(context, [
    { op: "rename", layer: { id: 504 }, name: "Before" },
    { op: "stagger", layers: ids(501, 502, 503), stepFrames: 1, order: "given" },
    { op: "setTiming", layer: { id: 501 }, timing: { outFrame: 50 } }
  ]);
  const { plan: expanded, notes } = expandPlan(plan, context);
  assert.deepEqual(
    expanded.operations.map((op) => op.op),
    ["rename", "setTiming", "setTiming", "setTiming"]
  );
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /Operation 1 .*operations 1-2/);
  const compiled = compilePlan(plan, context);
  assert.equal(compiled.batch.operations.length, 4);
  assert.deepEqual(compiled.assumptions, notes);
});

for (const [name, operations, code, operationIndex] of [
  [
    "unknown layer",
    [{ op: "stagger", layers: ids(501, 999), stepFrames: 2, order: "given" }],
    "LAYER_NOT_FOUND",
    0
  ],
  [
    "earlier timing edit",
    [
      { op: "setTiming", layer: { id: 502 }, timing: { startFrame: 9 } },
      { op: "stagger", layers: ids(501, 502), stepFrames: 2, order: "given" }
    ],
    "UNSUPPORTED",
    1
  ],
  [
    "earlier reorder",
    [
      { op: "setOrder", layer: { id: 501 }, index: 4 },
      { op: "stagger", layers: ids(501, 502), stepFrames: 2, order: "topToBottom" }
    ],
    "UNSUPPORTED",
    1
  ],
  [
    "timing bounds after expansion",
    [{ op: "stagger", layers: ids(501, 502), stepFrames: 400000, order: "given" }],
    "INVALID_VALUE",
    0
  ]
] as [string, PlanOperation[], string, number][])
  test("stagger refuses " + name + " before mutation", () => {
    const context = staggerContext();
    const issue = validatePlan(editPlan(context, operations), context);
    assert.equal(issue?.code, code);
    assert.equal(issue?.operationIndex, operationIndex);
  });

test("stagger refuses sub-frame layer timing instead of snapping it", () => {
  const context = staggerContext();
  context.layers[1]!.timing.startSeconds = 0.5 / 30;
  const issue = validatePlan(
    editPlan(context, [{ op: "stagger", layers: ids(501, 502), stepFrames: 2, order: "given" }]),
    context
  );
  assert.equal(issue?.code, "UNSUPPORTED");
});

test("stagger refuses locked layers through the ordinary validator", () => {
  const context = staggerContext();
  context.layers[1]!.locked = true;
  const issue = validatePlan(
    editPlan(context, [{ op: "stagger", layers: ids(501, 502), stepFrames: 2, order: "given" }]),
    context
  );
  assert.equal(issue?.code, "LAYER_LOCKED");
});

for (const op of [
  { op: "stagger", layers: ids(501), stepFrames: 2, order: "given" },
  { op: "stagger", layers: ids(501, 501), stepFrames: 2, order: "given" },
  { op: "stagger", layers: [{ ref: "a" }, { id: 2 }], stepFrames: 2, order: "given" },
  { op: "stagger", layers: ids(501, 502), stepFrames: 1.5, order: "given" },
  { op: "stagger", layers: ids(501, 502), stepFrames: 2, order: "selection" },
  { op: "stagger", layers: ids(501, 502), stepFrames: 2 },
  { op: "stagger", layers: ids(501, 502), stepFrames: 2, order: "given", extra: 1 }
])
  test("stagger structure refuses " + JSON.stringify(op), () => {
    const context = staggerContext();
    const plan = editPlan(context, [op as PlanOperation]);
    const issue = planProblem(plan);
    assert.ok(issue);
    assert.equal(issue.operationIndex, 0);
  });

test("ordinary operations after a stagger keep their structural error index", () => {
  const context = staggerContext();
  const plan = editPlan(context, [
    { op: "stagger", layers: ids(501, 502), stepFrames: 2, order: "given" },
    { op: "rename", layer: { id: 503 }, name: "" }
  ]);
  assert.equal(planProblem(plan)?.operationIndex, 1);
});

test("the published schema lists stagger with its orders", () => {
  const items = (EDIT_PLAN_SCHEMA.properties.operations as { items: { oneOf: unknown[] } }).items;
  const stagger = items.oneOf.find(
    (schema) =>
      (schema as { properties: { op: { const: string } } }).properties.op.const === "stagger"
  ) as { properties: { order: { enum: string[] } }; required: string[] };
  assert.deepEqual(stagger.properties.order.enum, ["given", "topToBottom", "bottomToTop"]);
  assert.deepEqual(stagger.required, ["op", "layers", "stepFrames", "order"]);
});
