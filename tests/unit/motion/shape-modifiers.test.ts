import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  DETAIL_OPERATIONS,
  EDIT_PLAN_SCHEMA,
  SHAPE_MODIFIER_TYPES,
  batchProblem,
  planProblem,
  vectorsProblem,
  type BatchOperation,
  type HostBatch,
  type PlanContext,
  type PlanOperation,
  type ShapeModifierType,
  type VectorItemState
} from "@motion-mcp/contracts";
import { validatePlan } from "@motion-mcp/core";
import { editPlan, planContext } from "../../fixtures/plans";

// Stage 17 item 7 (D29): shape modifier plans, their refusals, and the batch
// they compile to.
const TYPES = BATCH_CONTRACT.shapeModifiers.types;
const S = BATCH_CONTRACT.shapes;
const user = { id: 500 };
const state = (
  value: number | number[] | string,
  keyed = false,
  expressionEnabled = false
): { value: number | number[] | string; keyed: boolean; expressionEnabled: boolean } => ({
  value,
  keyed,
  expressionEnabled
});
// Inspected shape layer: [1] group{rect, fill}, [2] repeater (offset keyed,
// rotation expression-driven), [3] offset paths with a Round line join.
function userVectors(): VectorItemState[] {
  return [
    { path: [1], matchName: S.group },
    { path: [1, 1], matchName: S.rect, roundness: state(0) },
    { path: [1, 2], matchName: S.fill, color: state([1, 1, 1]), opacity: state(100) },
    {
      path: [2],
      matchName: TYPES.repeater.matchName,
      modifier: {
        type: "repeater",
        params: {
          copies: state(3),
          offset: state(0, true),
          composite: state("below"),
          position: state([0, 0]),
          scale: state([100, 100]),
          rotation: state(0, false, true),
          startOpacity: state(100),
          endOpacity: state(100)
        }
      }
    },
    {
      path: [3],
      matchName: TYPES.offsetPaths.matchName,
      modifier: {
        type: "offsetPaths",
        params: {
          amount: state(0),
          lineJoin: state("round"),
          miterLimit: state(4),
          copies: state(1),
          copyOffset: state(0)
        }
      }
    }
  ];
}
function shapeContext(): PlanContext {
  const context = planContext();
  context.layers.push({
    ...structuredClone(context.layers[0]!),
    id: user.id,
    type: "shape",
    properties: context.layers[0]!.properties.slice(0, 5),
    vectors: { complete: true, items: userVectors() },
    textAnimators: null
  });
  context.comp.layerCount = 2;
  return context;
}
const context = shapeContext();
function problemOf(operations: PlanOperation[], target: PlanContext = context) {
  return planProblem(editPlan(target, operations));
}
function semantic(operations: PlanOperation[], target: PlanContext = context) {
  return validatePlan(editPlan(target, operations), target);
}
function batchOf(operations: PlanOperation[]): HostBatch {
  return validateAndCompile(operations);
}
import { compilePlan } from "@motion-mcp/core";
function validateAndCompile(operations: PlanOperation[]): HostBatch {
  return compilePlan(editPlan(context, operations), context).batch;
}

test("the three shape modifier operations are detail operations with schema entries", () => {
  const schemaOps = new Set(
    (EDIT_PLAN_SCHEMA.properties.operations as { items: { oneOf: unknown[] } }).items.oneOf.map(
      (item) => (item as { properties: { op: { const: string } } }).properties.op.const
    )
  );
  for (const name of ["addShapeModifier", "setShapeModifier", "removeShapeModifier"]) {
    assert.ok((DETAIL_OPERATIONS as readonly string[]).includes(name), name);
    assert.ok(schemaOps.has(name), name);
  }
});

test("addShapeModifier normalizes the group, params and layout for the batch", () => {
  const batch = batchOf([
    {
      op: "addShapeModifier",
      layer: user,
      type: "repeater",
      params: { copies: 6, position: [10, -20], composite: "above" }
    }
  ]);
  const op = batch.operations[0] as Extract<BatchOperation, { op: "addShapeModifier" }>;
  assert.deepEqual(op.group, []);
  assert.equal(op.type, "repeater");
  assert.equal(op.params.copies, 6);
  assert.deepEqual(op.params.position, [10, -20]);
  assert.equal(op.params.composite, "above");
  // An omitted params object becomes an empty patch (AE keeps its defaults).
  const empty = batchOf([{ op: "addShapeModifier", layer: user, type: "twist", group: [1] }])
    .operations[0] as Extract<BatchOperation, { op: "addShapeModifier" }>;
  assert.deepEqual(empty.params, {});
  assert.deepEqual(empty.group, [1]);
});

test("setShapeModifier maps the inspected path and keeps keys on keyable params", () => {
  const batch = batchOf([
    {
      op: "setShapeModifier",
      layer: user,
      modifier: [2],
      type: "repeater",
      params: {
        copies: 4,
        position: [0, 40],
        offset: [
          { frame: 0, value: 0, ease: "easeOut" },
          { frame: 20, value: 90, ease: "easeIn" }
        ]
      }
    }
  ]);
  const op = batch.operations[0] as Extract<BatchOperation, { op: "setShapeModifier" }>;
  assert.deepEqual(op.vector, [2]);
  assert.equal(op.type, "repeater");
  assert.equal(op.params.copies, 4);
  assert.deepEqual(op.params.position, [0, 40]);
  assert.deepEqual(op.params.offset, [
    { frame: 0, value: 0, ease: "easeOut" },
    { frame: 20, value: 90, ease: "easeIn" }
  ]);
  const remove = batchOf([{ op: "removeShapeModifier", layer: user, modifier: [3] }])
    .operations[0] as Extract<BatchOperation, { op: "removeShapeModifier" }>;
  assert.deepEqual(remove.vector, [3]);
});

for (const [label, operation, code] of [
  [
    "unknown type",
    { op: "addShapeModifier", layer: user, type: "spherify", params: {} },
    "UNSUPPORTED"
  ],
  [
    "unknown param",
    { op: "addShapeModifier", layer: user, type: "twist", params: { speed: 2 } },
    "UNSUPPORTED"
  ],
  [
    "param from another type",
    { op: "addShapeModifier", layer: user, type: "roundCorners", params: { amount: 3 } },
    "UNSUPPORTED"
  ],
  [
    "negative copies",
    { op: "addShapeModifier", layer: user, type: "repeater", params: { copies: -1 } },
    "INVALID_VALUE"
  ],
  [
    "fractional copies",
    { op: "addShapeModifier", layer: user, type: "repeater", params: { copies: 1.5 } },
    "INVALID_VALUE"
  ],
  [
    "unknown enum",
    { op: "addShapeModifier", layer: user, type: "mergePaths", params: { mode: "union" } },
    "INVALID_VALUE"
  ],
  [
    "three-component point",
    {
      op: "addShapeModifier",
      layer: user,
      type: "repeater",
      params: { position: [0, 0, 0] }
    },
    "INVALID_VALUE"
  ],
  [
    "keys on a non-keyable param",
    {
      op: "addShapeModifier",
      layer: user,
      type: "twist",
      params: { center: [{ frame: 0, value: 1, ease: "linear" }] }
    },
    "INVALID_VALUE"
  ],
  [
    "enum with keys",
    {
      op: "addShapeModifier",
      layer: user,
      type: "zigZag",
      params: { points: [{ frame: 0, value: 1, ease: "linear" }] }
    },
    "INVALID_VALUE"
  ],
  [
    "key value out of range",
    {
      op: "addShapeModifier",
      layer: user,
      type: "puckerBloat",
      params: { amount: [{ frame: 0, value: 400, ease: "linear" }] }
    },
    "INVALID_VALUE"
  ],
  [
    "null element in keyed params",
    {
      op: "addShapeModifier",
      layer: user,
      type: "twist",
      params: { angle: [{ frame: 0, value: 1, ease: "linear" }, null] }
    },
    "INVALID_VALUE"
  ],
  [
    "empty set patch",
    { op: "setShapeModifier", layer: user, modifier: [2], type: "repeater", params: {} },
    "INVALID_VALUE"
  ],
  [
    "set without a type",
    { op: "setShapeModifier", layer: user, modifier: [2], params: { copies: 2 } },
    "VALIDATION_FAILED"
  ],
  [
    "extra field",
    {
      op: "addShapeModifier",
      layer: user,
      type: "twist",
      params: {},
      index: 2
    },
    "VALIDATION_FAILED"
  ],
  [
    "remove with a type",
    { op: "removeShapeModifier", layer: user, modifier: [2], type: "repeater" },
    "VALIDATION_FAILED"
  ]
] as [string, Record<string, unknown>, string][])
  test("planProblem refuses " + label, () => {
    const problem = problemOf([operation as unknown as PlanOperation]);
    assert.equal(problem?.code, code, label + ": " + JSON.stringify(problem));
  });

test("addShapeModifier refuses a group path into a non-group or a non-shape layer", () => {
  const notGroup = semantic([
    { op: "addShapeModifier", layer: user, type: "twist", group: [1, 1] }
  ]);
  assert.equal(notGroup?.code, "PROPERTY_NOT_FOUND");
  const textLayer = semantic([{ op: "addShapeModifier", layer: { id: 431 }, type: "twist" }]);
  assert.equal(textLayer?.code, "UNSUPPORTED");
  // Appending at the root is fine.
  assert.equal(
    semantic([
      { op: "addShapeModifier", layer: user, type: "roundCorners", params: { radius: 6 } }
    ]),
    undefined
  );
});

test("setShapeModifier requires the type that inspection reports", () => {
  const wrongType = semantic([
    { op: "setShapeModifier", layer: user, modifier: [2], type: "twist", params: { angle: 90 } }
  ]);
  assert.equal(wrongType?.code, "INVALID_VALUE");
  assert.equal(wrongType?.operationIndex, 0);
  const notModifier = semantic([
    {
      op: "setShapeModifier",
      layer: user,
      modifier: [1],
      type: "repeater",
      params: { copies: 2 }
    }
  ]);
  assert.equal(notModifier?.code, "INVALID_VALUE");
  assert.equal(
    semantic([
      {
        op: "setShapeModifier",
        layer: user,
        modifier: [2],
        type: "repeater",
        params: { copies: 2 }
      }
    ]),
    undefined
  );
});

test("setShapeModifier refuses keyed, expression-driven and unreadable params", () => {
  const target = shapeContext();
  // The inspected repeater has no miterLimit param at all.
  const missing = semantic([
    {
      op: "setShapeModifier",
      layer: user,
      modifier: [2],
      type: "repeater",
      params: { miterLimit: 4 }
    }
  ]);
  assert.equal(missing?.code, "UNSUPPORTED");
  const keyed = semantic([
    { op: "setShapeModifier", layer: user, modifier: [2], type: "repeater", params: { offset: 40 } }
  ]);
  assert.equal(keyed?.code, "INVALID_VALUE");
  const expression = semantic([
    {
      op: "setShapeModifier",
      layer: user,
      modifier: [2],
      type: "repeater",
      params: { rotation: 90 }
    }
  ]);
  assert.equal(expression?.code, "UNSUPPORTED");
  // Keys on the keyed param replace them; a key outside the comp refuses.
  assert.equal(
    semantic([
      {
        op: "setShapeModifier",
        layer: user,
        modifier: [2],
        type: "repeater",
        params: { offset: [{ frame: 0, value: 10, ease: "linear" }] }
      }
    ]),
    undefined
  );
  const outside = semantic([
    {
      op: "setShapeModifier",
      layer: user,
      modifier: [2],
      type: "repeater",
      params: { offset: [{ frame: 999, value: 10, ease: "linear" }] }
    }
  ]);
  assert.equal(outside?.code, "INVALID_VALUE");
  // A param the inspection omitted is refused rather than guessed: model one.
  const partial = shapeContext();
  delete (partial.layers[1]!.vectors as { items: VectorItemState[] }).items[3]!.modifier!.params
    .endOpacity;
  assert.equal(
    semantic(
      [
        {
          op: "setShapeModifier",
          layer: user,
          modifier: [2],
          type: "repeater",
          params: { endOpacity: 20 }
        }
      ],
      partial
    )?.code,
    "PROPERTY_NOT_FOUND"
  );
  void target;
});

test("the miter limit needs a resulting Miter line join", () => {
  const round = semantic([
    {
      op: "setShapeModifier",
      layer: user,
      modifier: [3],
      type: "offsetPaths",
      params: { miterLimit: 8 }
    }
  ]);
  assert.equal(round?.code, "INVALID_VALUE");
  assert.equal(
    semantic([
      {
        op: "setShapeModifier",
        layer: user,
        modifier: [3],
        type: "offsetPaths",
        params: { lineJoin: "miter", miterLimit: 8 }
      }
    ]),
    undefined
  );
});

test("same-plan simulations shift added modifiers and follow plan order", () => {
  // The inspected root holds [1] group, [2] repeater, [3] offset paths.
  assert.equal(
    semantic([
      { op: "addShapeModifier", layer: user, type: "zigZag", params: { size: 4 } },
      {
        op: "setShapeModifier",
        layer: user,
        modifier: [4],
        type: "zigZag",
        params: { ridgesPerSegment: 3 }
      }
    ]),
    undefined
  );
  const wrongPath = semantic([
    { op: "addShapeModifier", layer: user, type: "zigZag", params: {} },
    {
      op: "setShapeModifier",
      layer: user,
      modifier: [3],
      type: "zigZag",
      params: { size: 4 }
    }
  ]);
  assert.equal(wrongPath?.code, "INVALID_VALUE");
  // Removing a modifier shifts the later indices, like AE does.
  assert.equal(
    semantic([
      { op: "removeShapeModifier", layer: user, modifier: [2] },
      {
        op: "setShapeModifier",
        layer: user,
        modifier: [2],
        type: "offsetPaths",
        params: { amount: 4 }
      }
    ]),
    undefined
  );
  // ...so the removed repeater is gone from the simulated tree.
  const removed = semantic([
    { op: "removeShapeModifier", layer: user, modifier: [2] },
    {
      op: "setShapeModifier",
      layer: user,
      modifier: [3],
      type: "repeater",
      params: { copies: 4 }
    }
  ]);
  assert.equal(removed?.code, "PROPERTY_NOT_FOUND");
  const goneType = semantic([
    { op: "removeShapeModifier", layer: user, modifier: [2] },
    {
      op: "setShapeModifier",
      layer: user,
      modifier: [2],
      type: "repeater",
      params: { copies: 4 }
    }
  ]);
  assert.equal(goneType?.code, "INVALID_VALUE");
});

test("the batch gate refuses bad modifier data and retime conflicts", () => {
  const base: HostBatch = {
    schemaVersion: 1,
    taskId: "t",
    summary: "s",
    compId: 12,
    expectRevision: "r1-x",
    operations: []
  };
  const add = (params: Record<string, unknown>, type = "repeater"): HostBatch => ({
    ...base,
    operations: [
      { op: "addShapeModifier", layer: user, group: [], type, params } as unknown as BatchOperation
    ]
  });
  assert.equal(batchProblem(add({ copies: 3 })), undefined);
  assert.equal(batchProblem(add({ copies: -1 }))?.code, "INVALID_VALUE");
  assert.equal(batchProblem(add({ nope: 1 }))?.code, "UNSUPPORTED");
  assert.equal(batchProblem(add({}, "nope"))?.code, "INVALID_VALUE");
  assert.equal(
    batchProblem({
      ...base,
      operations: [
        {
          op: "setShapeModifier",
          layer: user,
          vector: [2],
          type: "offsetPaths",
          params: { lineJoin: "bevel", miterLimit: 5 }
        }
      ]
    })?.code,
    "INVALID_VALUE"
  );
  // Keyed modifier params replace keys, so a retimed layer cannot carry them.
  const keyed: BatchOperation = {
    op: "setShapeModifier",
    layer: { id: 500 },
    vector: [2],
    type: "repeater",
    params: { offset: [{ frame: 0, value: 1, ease: "linear" }] }
  };
  const retime: BatchOperation = { op: "offsetKeys", layer: { id: 500 }, frames: 3 };
  assert.equal(batchProblem({ ...base, operations: [keyed, retime] })?.code, "VALIDATION_FAILED");
  const staticPatch: BatchOperation = {
    op: "setShapeModifier",
    layer: { id: 500 },
    vector: [2],
    type: "repeater",
    params: { copies: 2 }
  };
  assert.equal(batchProblem({ ...base, operations: [staticPatch, retime] }), undefined);
});

test("inspection accepts a modifier item only with matching type, matchName and params", () => {
  const items = userVectors();
  assert.equal(vectorsProblem("shape", { complete: true, items }), false);
  const mismatched = structuredClone(items);
  mismatched[3]!.modifier!.type = "twist";
  assert.equal(vectorsProblem("shape", { complete: true, items: mismatched }), true);
  const unknownParam = structuredClone(items);
  (unknownParam[3]!.modifier!.params as Record<string, unknown>).speed = state(1);
  assert.equal(vectorsProblem("shape", { complete: true, items: unknownParam }), true);
  const extraField = structuredClone(items);
  (extraField[3] as unknown as Record<string, unknown>).type = "repeater";
  assert.equal(vectorsProblem("shape", { complete: true, items: extraField }), true);
  // A partial param set is valid: the inspection reports only what it read.
  const partial = structuredClone(items);
  delete partial[3]!.modifier!.params.copies;
  assert.equal(vectorsProblem("shape", { complete: true, items: partial }), false);
});

// The measured native tree of a freshly script-added filter (AE 26.5): filter
// matchName, each parameter's property matchName path, and where AE caps a
// value. AE also refuses a matchName longer than 39 bytes, so every name here
// stays inside that limit.
const NATIVE_FILTERS: Record<ShapeModifierType, string> = {
  repeater: "ADBE Vector Filter - Repeater",
  offsetPaths: "ADBE Vector Filter - Offset",
  mergePaths: "ADBE Vector Filter - Merge",
  roundCorners: "ADBE Vector Filter - RC",
  wigglePaths: "ADBE Vector Filter - Roughen",
  zigZag: "ADBE Vector Filter - Zigzag",
  puckerBloat: "ADBE Vector Filter - PB",
  twist: "ADBE Vector Filter - Twist"
};
const NATIVE_PROPS: Record<ShapeModifierType, Record<string, string[]>> = {
  repeater: {
    copies: ["ADBE Vector Repeater Copies"],
    offset: ["ADBE Vector Repeater Offset"],
    composite: ["ADBE Vector Repeater Order"],
    anchor: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Anchor"],
    position: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Position"],
    scale: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Scale"],
    rotation: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Rotation"],
    startOpacity: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Opacity 1"],
    endOpacity: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Opacity 2"]
  },
  offsetPaths: {
    amount: ["ADBE Vector Offset Amount"],
    lineJoin: ["ADBE Vector Offset Line Join"],
    miterLimit: ["ADBE Vector Offset Miter Limit"],
    copies: ["ADBE Vector Offset Copies"],
    copyOffset: ["ADBE Vector Offset Copy Offset"]
  },
  mergePaths: { mode: ["ADBE Vector Merge Type"] },
  roundCorners: { radius: ["ADBE Vector RoundCorner Radius"] },
  wigglePaths: {
    size: ["ADBE Vector Roughen Size"],
    detail: ["ADBE Vector Roughen Detail"],
    points: ["ADBE Vector Roughen Points"],
    wigglesPerSecond: ["ADBE Vector Temporal Freq"],
    correlation: ["ADBE Vector Correlation"],
    temporalPhase: ["ADBE Vector Temporal Phase"],
    spatialPhase: ["ADBE Vector Spatial Phase"],
    randomSeed: ["ADBE Vector Random Seed"]
  },
  zigZag: {
    size: ["ADBE Vector Zigzag Size"],
    ridgesPerSegment: ["ADBE Vector Zigzag Detail"],
    points: ["ADBE Vector Zigzag Points"]
  },
  puckerBloat: { amount: ["ADBE Vector PuckerBloat Amount"] },
  twist: {
    angle: ["ADBE Vector Twist Angle"],
    center: ["ADBE Vector Twist Center"]
  }
};
// AE's own value on a freshly added filter, straight from the same probe.
const NATIVE_FRESH: Record<ShapeModifierType, Record<string, number | number[] | string>> = {
  repeater: {
    copies: 1,
    offset: 0,
    composite: "above",
    anchor: [0, 0],
    position: [0, 0],
    scale: [100, 100],
    rotation: 0,
    startOpacity: 100,
    endOpacity: 100
  },
  offsetPaths: { amount: 10, lineJoin: "miter", miterLimit: 4, copies: 1, copyOffset: 1 },
  mergePaths: { mode: "merge" },
  roundCorners: { radius: 10 },
  wigglePaths: {
    size: 10,
    detail: 10,
    points: "corner",
    wigglesPerSecond: 2,
    correlation: 50,
    temporalPhase: 0,
    spatialPhase: 0,
    randomSeed: 0
  },
  zigZag: { size: 5, ridgesPerSegment: 10, points: "corner" },
  puckerBloat: { amount: 10 },
  twist: { angle: 10, center: [0, 0] }
};

test("the contract table carries the measured native matchNames, fresh values and bounds", () => {
  const LIMIT = 39;
  for (const type of SHAPE_MODIFIER_TYPES) {
    const spec = TYPES[type];
    assert.equal(spec.matchName, NATIVE_FILTERS[type], type);
    assert.ok(Buffer.byteLength(spec.matchName, "utf8") <= LIMIT, type + " filter matchName");
    assert.deepEqual(
      Object.fromEntries(Object.entries(spec.params).map(([name, param]) => [name, param.prop])),
      NATIVE_PROPS[type],
      type + " params"
    );
    assert.deepEqual(
      Object.fromEntries(Object.entries(spec.params).map(([name, param]) => [name, param.default])),
      NATIVE_FRESH[type],
      type + " fresh values"
    );
    for (const [name, param] of Object.entries(spec.params))
      for (const part of param.prop) {
        assert.ok(Buffer.byteLength(part, "utf8") <= LIMIT, type + "." + name + " matchName");
        assert.notEqual(part, spec.matchName, type + "." + name + " is a child of the filter");
      }
  }
});

// Native ranges: the bound itself is accepted and one step outside refuses,
// before the host runs. Where the plan schema is the outer gate (a [x, y] point
// beyond +/-16000 or an angle beyond +/-360000) the refusal is VALIDATION_FAILED.
function boundPlan(type: string, name: string, value: number | number[]): PlanOperation[] {
  const params: Record<string, unknown> = { [name]: value };
  if (name === "miterLimit") params.lineJoin = "miter";
  return [{ op: "addShapeModifier", layer: user, type, params } as unknown as PlanOperation];
}
for (const type of SHAPE_MODIFIER_TYPES)
  for (const [name, param] of Object.entries(TYPES[type].params)) {
    if (param.kind === "enum") continue;
    const low = param.min!,
      high = param.max!,
      at = (value: number) => (param.kind === "pair" ? [value, value] : value);
    test("accepts " + type + "." + name + " at its native bounds", () => {
      assert.equal(
        problemOf(boundPlan(type, name, at(low))),
        undefined,
        type + "." + name + " accepts " + low
      );
      assert.equal(
        problemOf(boundPlan(type, name, at(high))),
        undefined,
        type + "." + name + " accepts " + high
      );
    });
    test("refuses " + type + "." + name + " outside its native bounds", () => {
      for (const value of [at(low - 1), at(high + 1)]) {
        const problem = problemOf(boundPlan(type, name, value));
        assert.ok(problem, type + "." + name + " refuses " + JSON.stringify(value));
        assert.ok(
          problem.code === "INVALID_VALUE" || problem.code === "VALIDATION_FAILED",
          type + "." + name + " refuses " + JSON.stringify(value) + " with " + problem.code
        );
      }
    });
  }
