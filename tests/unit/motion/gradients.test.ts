import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  DETAIL_OPERATIONS,
  batchProblem,
  planProblem,
  vectorsProblem,
  type EditPlan,
  type PlanContext,
  type VectorItemState
} from "@motion-mcp/contracts";
import { checkFrames, checkTargets, compilePlan, validatePlan } from "@motion-mcp/core";
import { gradientPlans, planContext } from "../../fixtures/plans";

const S = BATCH_CONTRACT.shapes;

function prop<T>(value: T, keyed = false, expressionEnabled = false, keys?: number) {
  return { value, keyed, expressionEnabled, ...(keys !== undefined ? { keys } : {}) };
}

function gradientContext(items?: VectorItemState[]): PlanContext {
  const ctx = planContext();
  const base = ctx.layers[0]!;
  const shapeLayer: PlanContext["layers"][number] = {
    ...structuredClone(base),
    id: 42,
    type: "shape",
    textAnimators: null,
    vectors: {
      complete: true,
      items: items ?? [
        { path: [1], matchName: S.group },
        { path: [1, 1], matchName: S.rect, roundness: prop(0) },
        {
          path: [1, 2],
          matchName: S.gradientFill,
          type: prop("linear" as const),
          start: prop<[number, number]>([0, 0]),
          end: prop<[number, number]>([100, 0]),
          highlightLength: prop(0),
          highlightAngle: prop(0),
          opacity: prop(100)
        },
        {
          path: [1, 3],
          matchName: S.gradientStroke,
          type: prop("radial" as const),
          start: prop<[number, number]>([0, 0]),
          end: prop<[number, number]>([120, 0]),
          highlightLength: prop(20),
          highlightAngle: prop(45),
          opacity: prop(90),
          width: prop(8),
          lineCap: prop("butt" as const),
          lineJoin: prop("miter" as const),
          miterLimit: prop(4)
        }
      ]
    }
  };
  ctx.layers = [shapeLayer];
  ctx.comp.layerCount = 1;
  return ctx;
}

function makePlan(ctx: PlanContext, operations: EditPlan["operations"]): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId: ctx.comp.id, expectRevision: ctx.revision },
    intent: "Test gradient operations",
    assumptions: [],
    operations
  };
}

test("setGradient is in DETAIL_OPERATIONS and produces check targets", () => {
  assert.ok((DETAIL_OPERATIONS as readonly string[]).includes("setGradient"));
  const targets = checkTargets(
    [
      {
        op: "setGradient",
        layer: { id: 11 },
        vector: [1, 2],
        gradient: { opacity: 50 }
      }
    ],
    {},
    []
  );
  assert.deepEqual(targets, [11]);
});

test("gradientPlans fixture compiles cleanly to addGradientFill, addGradientStroke and setGradient", () => {
  const ctx = planContext();
  ctx.layers = [];
  ctx.comp.layerCount = 0;
  const plan = gradientPlans(ctx).gradientFillAndStroke!;
  assert.equal(planProblem(plan), undefined);
  const compiled = compilePlan(plan, ctx);
  assert.equal(batchProblem(compiled.batch), undefined);
  assert.deepEqual(
    compiled.batch.operations.map((op) => op.op),
    ["createShape", "addGradientFill", "setGradient", "createShape", "addGradientStroke"]
  );
  // Keyed frames from start/end/opacity/width show up in checkFrames.
  const frames = checkFrames(compiled.batch.operations, 90, 0);
  assert.ok(frames.includes(0));
  assert.ok(frames.includes(15));
});

test("setGradient patches existing G-Fill and G-Stroke with static and keyed fields", () => {
  const ctx = gradientContext();
  const shapeId = ctx.layers.find((l) => l.type === "shape")!.id;
  const plan = makePlan(ctx, [
    {
      op: "setGradient",
      layer: { id: shapeId },
      vector: [1, 2],
      gradient: {
        type: "radial",
        start: [
          { frame: 0, value: [-50, 0], ease: "linear" },
          { frame: 20, value: [50, 0], ease: "easeOut" }
        ],
        end: [150, 80],
        highlightLength: -40,
        highlightAngle: 120,
        opacity: 75
      }
    },
    {
      op: "setGradient",
      layer: { id: shapeId },
      vector: [1, 3],
      gradient: {
        type: "linear",
        width: [
          { frame: 0, value: 4, ease: "easeIn" },
          { frame: 20, value: 16, ease: "ease" }
        ],
        lineCap: "projecting",
        lineJoin: "miter",
        miterLimit: 10
      }
    }
  ]);
  assert.equal(planProblem(plan), undefined);
  assert.equal(validatePlan(plan, ctx), undefined);
  const { batch } = compilePlan(plan, ctx);
  assert.equal(batchProblem(batch), undefined);
});

test("setGradient same-plan add is addressable by later ops and shifts sibling indices", () => {
  const ctx = gradientContext();
  const shapeId = ctx.layers.find((l) => l.type === "shape")!.id;
  const plan = makePlan(ctx, [
    // Insert a gradient fill at [1, 2]; old [1, 2] shifts to [1, 3], old [1, 3] (stroke) shifts to [1, 4].
    {
      op: "setGradient",
      layer: { id: shapeId },
      group: [1],
      index: 2,
      kind: "fill",
      gradient: { type: "radial", start: [0, 0], end: [200, 0] }
    },
    // Patch the newly added (radial) gradient fill at [1, 2].
    {
      op: "setGradient",
      layer: { id: shapeId },
      vector: [1, 2],
      gradient: { opacity: 50, highlightLength: 10 }
    },
    // Patch the shifted existing gradient stroke now at [1, 4].
    {
      op: "setGradient",
      layer: { id: shapeId },
      vector: [1, 4],
      gradient: { width: 12, lineCap: "round" }
    }
  ]);
  assert.equal(validatePlan(plan, ctx), undefined);
});

test("highlight fields need a radial type after the patch (AE hides them on linear)", () => {
  const ctx = gradientContext();
  const shapeId = ctx.layers.find((l) => l.type === "shape")!.id;
  const outcome = (operations: EditPlan["operations"], context = ctx) => {
    const err = validatePlan(makePlan(context, operations), context);
    return err ? err.code + " " + err.message : "ok";
  };
  const patch = (vector: number[], gradient: Record<string, unknown>) =>
    ({
      op: "setGradient",
      layer: { id: shapeId },
      vector,
      gradient
    }) as EditPlan["operations"][number];
  // [1, 2] is inspected linear, [1, 3] inspected radial.
  assert.match(outcome([patch([1, 2], { highlightLength: 20 })]), /^UNSUPPORTED .*radial/);
  assert.match(outcome([patch([1, 3], { type: "linear", highlightAngle: 10 })]), /^UNSUPPORTED /);
  assert.equal(outcome([patch([1, 2], { type: "radial", highlightLength: 20 })]), "ok");
  assert.equal(outcome([patch([1, 3], { highlightAngle: 10 })]), "ok");
  // A same-plan type change carries to the next patch of the item.
  assert.equal(
    outcome([patch([1, 2], { type: "radial" }), patch([1, 2], { highlightLength: 5 })]),
    "ok"
  );
  // Added gradients start linear.
  assert.match(
    outcome([
      {
        op: "setGradient",
        layer: { id: shapeId },
        group: [1],
        index: 1,
        kind: "fill",
        gradient: { highlightLength: 5 }
      }
    ]),
    /^UNSUPPORTED /
  );
  // A keyed inspected type is not provably radial.
  const keyedCtx = gradientContext();
  (keyedCtx.layers[0]!.vectors!.items[3] as { type: unknown }).type = prop("radial" as const, true);
  assert.match(outcome([patch([1, 3], { highlightAngle: 10 })], keyedCtx), /^UNSUPPORTED /);
});

test("setGradient refuses colors with UNSUPPORTED and ADBE Ramp hint", () => {
  const ctx = gradientContext();
  const shapeId = ctx.layers.find((l) => l.type === "shape")!.id;
  const plan = makePlan(ctx, [
    {
      op: "setGradient",
      layer: { id: shapeId },
      vector: [1, 2],
      gradient: {
        colors: [
          { offset: 0, color: "#FF0000" },
          { offset: 100, color: "#0000FF", opacity: 80 }
        ]
      }
    }
  ]);
  const issue = planProblem(plan);
  assert.equal(issue?.code, "UNSUPPORTED");
  assert.match(issue?.hint ?? "", /ADBE Ramp/);
  assert.match(issue?.hint ?? "", /After Effects/);

  // Batch validator also refuses colors if ever smuggled into a batch.
  const bIssue = batchProblem({
    schemaVersion: 1,
    taskId: "t1",
    summary: "smuggled colors",
    compId: ctx.comp.id,
    expectRevision: ctx.revision,
    operations: [
      {
        op: "setGradient",
        layer: { id: shapeId },
        vector: [1, 2],
        gradient: { colors: [{ offset: 0, color: "#FF0000" }] } as never
      }
    ]
  });
  assert.equal(bIssue?.code, "UNSUPPORTED");
  assert.match(bIssue?.hint ?? "", /ADBE Ramp/);
});

test("setFill and setStroke keep refusing gradients and name setGradient in hint", () => {
  const ctx = gradientContext();
  const shapeId = ctx.layers.find((l) => l.type === "shape")!.id;
  const fillErr = validatePlan(
    makePlan(ctx, [
      { op: "setFill", layer: { id: shapeId }, vector: [1, 2], fill: { opacity: 50 } }
    ]),
    ctx
  );
  assert.equal(fillErr?.code, "UNSUPPORTED");
  assert.match(fillErr?.hint ?? "", /setGradient/);

  const strokeErr = validatePlan(
    makePlan(ctx, [
      { op: "setStroke", layer: { id: shapeId }, vector: [1, 3], stroke: { opacity: 50 } }
    ]),
    ctx
  );
  assert.equal(strokeErr?.code, "UNSUPPORTED");
  assert.match(strokeErr?.hint ?? "", /setGradient/);
});

test("setGradient refuses stroke-only fields on G-Fill, bad bounds, bad cap/join/miter", () => {
  const ctx = gradientContext();
  const shapeId = ctx.layers.find((l) => l.type === "shape")!.id;
  const cases: [string, EditPlan["operations"], string][] = [
    [
      "empty patch",
      [{ op: "setGradient", layer: { id: shapeId }, vector: [1, 2], gradient: {} }],
      "INVALID_VALUE"
    ],
    [
      "bad type",
      [
        {
          op: "setGradient",
          layer: { id: shapeId },
          vector: [1, 2],
          gradient: { type: "conic" as never }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "start out of bounds",
      [
        {
          op: "setGradient",
          layer: { id: shapeId },
          vector: [1, 2],
          gradient: { start: [20000, 0] }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "highlightLength > 100",
      [
        {
          op: "setGradient",
          layer: { id: shapeId },
          vector: [1, 2],
          gradient: { highlightLength: 101 }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "highlightLength < -100",
      [
        {
          op: "setGradient",
          layer: { id: shapeId },
          vector: [1, 2],
          gradient: { highlightLength: -101 }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "opacity > 100",
      [{ op: "setGradient", layer: { id: shapeId }, vector: [1, 2], gradient: { opacity: 110 } }],
      "INVALID_VALUE"
    ],
    [
      "width on add kind fill",
      [
        {
          op: "setGradient",
          layer: { id: shapeId },
          group: [1],
          index: 2,
          kind: "fill",
          gradient: { width: 10 }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "width on inspected G-Fill",
      [{ op: "setGradient", layer: { id: shapeId }, vector: [1, 2], gradient: { width: 10 } }],
      "INVALID_VALUE"
    ],
    [
      "lineCap on inspected G-Fill",
      [
        {
          op: "setGradient",
          layer: { id: shapeId },
          vector: [1, 2],
          gradient: { lineCap: "round" }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "miterLimit with round join",
      [
        {
          op: "setGradient",
          layer: { id: shapeId },
          vector: [1, 3],
          gradient: { lineJoin: "round", miterLimit: 8 }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "miterLimit out of range",
      [
        { op: "setGradient", layer: { id: shapeId }, vector: [1, 3], gradient: { miterLimit: 101 } }
      ],
      "INVALID_VALUE"
    ],
    [
      "non-increasing key frames",
      [
        {
          op: "setGradient",
          layer: { id: shapeId },
          vector: [1, 2],
          gradient: {
            start: [
              { frame: 10, value: [0, 0], ease: "linear" },
              { frame: 10, value: [50, 0], ease: "linear" }
            ]
          }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "wrong target kind (rect)",
      [{ op: "setGradient", layer: { id: shapeId }, vector: [1, 1], gradient: { opacity: 50 } }],
      "INVALID_VALUE"
    ],
    [
      "missing vector item",
      [{ op: "setGradient", layer: { id: shapeId }, vector: [1, 9], gradient: { opacity: 50 } }],
      "PROPERTY_NOT_FOUND"
    ]
  ];
  for (const [label, ops, code] of cases) {
    const err = validatePlan(makePlan(ctx, ops), ctx);
    assert.equal(err?.code, code, label);
  }
});

test("setGradient refuses static write on keyed property, expression-driven property, and miterLimit on non-miter join", () => {
  const ctx = gradientContext([
    { path: [1], matchName: S.group },
    {
      path: [1, 1],
      matchName: S.gradientFill,
      type: prop("linear" as const),
      start: prop<[number, number]>([0, 0], true, false, 2),
      end: prop<[number, number]>([100, 0], false, true),
      highlightLength: prop(0),
      highlightAngle: prop(0),
      opacity: prop(100)
    },
    {
      path: [1, 2],
      matchName: S.gradientStroke,
      type: prop("linear" as const),
      start: prop<[number, number]>([0, 0]),
      end: prop<[number, number]>([100, 0]),
      highlightLength: prop(0),
      highlightAngle: prop(0),
      opacity: prop(100),
      width: prop(4),
      lineCap: prop("butt" as const),
      lineJoin: prop("round" as const),
      miterLimit: prop(4)
    }
  ]);
  const shapeId = ctx.layers.find((l) => l.type === "shape")!.id;
  assert.equal(
    validatePlan(
      makePlan(ctx, [
        { op: "setGradient", layer: { id: shapeId }, vector: [1, 1], gradient: { start: [10, 10] } }
      ]),
      ctx
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    validatePlan(
      makePlan(ctx, [
        { op: "setGradient", layer: { id: shapeId }, vector: [1, 1], gradient: { end: [20, 20] } }
      ]),
      ctx
    )?.code,
    "UNSUPPORTED"
  );
  assert.equal(
    validatePlan(
      makePlan(ctx, [
        { op: "setGradient", layer: { id: shapeId }, vector: [1, 2], gradient: { miterLimit: 8 } }
      ]),
      ctx
    )?.code,
    "INVALID_VALUE"
  );
});

test("keyed setGradient conflicts with offsetKeys on the same layer; static setGradient does not", () => {
  const ctx = gradientContext();
  const shapeLayer = ctx.layers.find((l) => l.type === "shape")!;
  shapeLayer.properties[0]!.keys = [{ timeSeconds: 0, value: [0, 0] }];

  const conflict = validatePlan(
    makePlan(ctx, [
      { op: "offsetKeys", layer: { id: shapeLayer.id }, frames: 5 },
      {
        op: "setGradient",
        layer: { id: shapeLayer.id },
        vector: [1, 2],
        gradient: { start: [{ frame: 0, value: [0, 0], ease: "linear" }] }
      }
    ]),
    ctx
  );
  assert.equal(conflict?.code, "VALIDATION_FAILED");

  const staticOk = validatePlan(
    makePlan(ctx, [
      { op: "offsetKeys", layer: { id: shapeLayer.id }, frames: 5 },
      {
        op: "setGradient",
        layer: { id: shapeLayer.id },
        vector: [1, 2],
        gradient: { type: "radial", opacity: 80 }
      }
    ]),
    ctx
  );
  assert.equal(staticOk, undefined);
});

test("vectorsProblem validates inspected G-Fill and G-Stroke items", () => {
  const ctx = gradientContext();
  const shapeLayer = ctx.layers.find((l) => l.type === "shape")!;
  assert.equal(vectorsProblem("shape", shapeLayer.vectors), false);
  // Invalid gradient type rejected.
  const bad = structuredClone(shapeLayer.vectors!);
  (bad.items[2]!.type as { value: unknown }).value = "conic";
  assert.equal(vectorsProblem("shape", bad), true);
  // Invalid start (not pair) rejected.
  const badStart = structuredClone(shapeLayer.vectors!);
  badStart.items[2]!.start!.value = 42;
  assert.equal(vectorsProblem("shape", badStart), true);
});
