import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  EDIT_PLAN_SCHEMA,
  batchProblem,
  contextProblem,
  planProblem,
  validateHostResult,
  vectorsProblem,
  type AgentError,
  type BatchOperation,
  type HostResult,
  type LayerState,
  type PlanContext,
  type PlanOperation,
  type PlanStrokePatch,
  type VectorDashesState,
  type VectorItemState
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { vectorTree } from "../../../packages/core/src/plan-validator";
import { card, editPlan, planContext, vectorStylePlans } from "../../fixtures/plans";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

const S = BATCH_CONTRACT.shapes;
const paint = (value: number | number[], keyed = false, expressionEnabled = false) => ({
  value,
  keyed,
  expressionEnabled
});
// Single-component values (opacity, width, miter limit) need the numeric shape.
const numeric = (value: number, keyed = false, expressionEnabled = false) => ({
  value,
  keyed,
  expressionEnabled
});
// Native stroke detail defaults: butt cap, miter join, limit 4, no dashes.
function strokeDetails(): Pick<VectorItemState, "lineCap" | "lineJoin" | "miterLimit" | "dashes"> {
  return {
    lineCap: { value: "butt", keyed: false, expressionEnabled: false },
    lineJoin: { value: "miter", keyed: false, expressionEnabled: false },
    miterLimit: numeric(4),
    dashes: null
  };
}
// Inspected user artwork: [1] group{rect, stroke, fill, group{fill}}, [2] gradient,
// [3] fill with keyed color, [4] stroke with an expression-driven width.
function userVectors(): VectorItemState[] {
  return [
    { path: [1], matchName: S.group },
    { path: [1, 1], matchName: S.rect },
    {
      path: [1, 2],
      matchName: S.stroke,
      color: paint([1, 1, 1]),
      opacity: paint(100),
      width: paint(2),
      ...strokeDetails()
    },
    { path: [1, 3], matchName: S.fill, color: paint([0, 0, 1]), opacity: paint(100) },
    { path: [1, 4], matchName: S.group },
    { path: [1, 4, 1], matchName: S.fill, color: paint([0, 1, 0]), opacity: paint(50) },
    {
      path: [2],
      matchName: S.gradientFill,
      type: { value: "linear" as const, keyed: false, expressionEnabled: false },
      start: paint([0, 0]),
      end: paint([100, 0]),
      highlightLength: { value: 0, keyed: false, expressionEnabled: false },
      highlightAngle: { value: 0, keyed: false, expressionEnabled: false },
      opacity: paint(100)
    },
    { path: [3], matchName: S.fill, color: paint([1, 0, 0], true), opacity: paint(100) },
    {
      path: [4],
      matchName: S.stroke,
      color: paint([0, 0, 0]),
      opacity: paint(100),
      width: paint(4, false, true),
      ...strokeDetails()
    }
  ];
}
function shapeContext(vectors: LayerState["vectors"] = { complete: true, items: userVectors() }) {
  const context = planContext();
  context.layers.push({
    ...structuredClone(context.layers[0]!),
    id: 500,
    type: "shape",
    textAnimators: null,
    properties: context.layers[0]!.properties.slice(0, 5),
    vectors
  });
  context.comp.layerCount = 2;
  return context;
}
const user = { id: 500 };
function semantic(operations: PlanOperation[], context: PlanContext = shapeContext()) {
  return validatePlan(editPlan(context, operations), context);
}

for (const [label, operation, code] of [
  ["empty patch", { op: "setFill", layer: user, vector: [1, 3], fill: {} }, "INVALID_VALUE"],
  [
    "unknown field",
    { op: "setFill", layer: user, vector: [1, 3], fill: { width: 2 } },
    "INVALID_VALUE"
  ],
  [
    "short color",
    { op: "setFill", layer: user, vector: [1, 3], fill: { color: "#FFF" } },
    "INVALID_VALUE"
  ],
  [
    "named color",
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { color: "red" } },
    "INVALID_VALUE"
  ],
  [
    "opacity above 100",
    { op: "setFill", layer: user, vector: [1, 3], fill: { opacity: 100.5 } },
    "INVALID_VALUE"
  ],
  [
    "negative opacity",
    { op: "setFill", layer: user, vector: [1, 3], fill: { opacity: -1 } },
    "INVALID_VALUE"
  ],
  [
    "negative width",
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { width: -1 } },
    "INVALID_VALUE"
  ],
  [
    "oversized width",
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { width: 16000.5 } },
    "INVALID_VALUE"
  ],
  [
    "empty item path",
    { op: "setFill", layer: user, vector: [], fill: { opacity: 5 } },
    "INVALID_VALUE"
  ],
  [
    "zero index",
    { op: "setFill", layer: user, vector: [1, 0], fill: { opacity: 5 } },
    "INVALID_VALUE"
  ],
  [
    "fractional index",
    { op: "setFill", layer: user, vector: [1.5], fill: { opacity: 5 } },
    "INVALID_VALUE"
  ],
  [
    "index above bound",
    { op: "setFill", layer: user, vector: [257], fill: { opacity: 5 } },
    "INVALID_VALUE"
  ],
  [
    "too deep",
    { op: "setFill", layer: user, vector: Array(17).fill(1), fill: { opacity: 5 } },
    "INVALID_VALUE"
  ],
  [
    "added group too deep",
    { op: "setFill", layer: user, group: Array(16).fill(1), index: 1, fill: { color: "#000000" } },
    "INVALID_VALUE"
  ],
  [
    "added fill without color",
    { op: "setFill", layer: user, group: [1], index: 1, fill: { opacity: 5 } },
    "INVALID_VALUE"
  ],
  [
    "added stroke without width",
    { op: "setStroke", layer: user, group: [1], index: 1, stroke: { color: "#000000" } },
    "INVALID_VALUE"
  ],
  [
    "added item zero index",
    { op: "setFill", layer: user, group: [1], index: 0, fill: { color: "#000000" } },
    "INVALID_VALUE"
  ],
  [
    "both target forms",
    {
      op: "setFill",
      layer: user,
      vector: [1, 3],
      group: [1],
      index: 1,
      fill: { color: "#000000" }
    },
    "VALIDATION_FAILED"
  ],
  [
    "addition without index",
    { op: "setFill", layer: user, group: [1], fill: { color: "#000000" } },
    "VALIDATION_FAILED"
  ],
  [
    "executable field",
    {
      op: "setFill",
      layer: user,
      vector: [1, 3],
      fill: { color: "#000000" },
      script: "app.quit()"
    },
    "VALIDATION_FAILED"
  ],
  [
    "name lookup",
    { op: "setFill", layer: user, name: "Fill 1", fill: { color: "#000000" } },
    "VALIDATION_FAILED"
  ],
  [
    "future ref",
    { op: "setFill", layer: { ref: "later" }, vector: [1, 2], fill: { color: "#000000" } },
    "VALIDATION_FAILED"
  ],
  [
    "empty stroke patch",
    { op: "setStroke", layer: user, vector: [1, 2], stroke: {} },
    "INVALID_VALUE"
  ],
  [
    "unknown line cap",
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineCap: "square" } },
    "INVALID_VALUE"
  ],
  [
    "unknown line join",
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "pointy" } },
    "INVALID_VALUE"
  ],
  [
    "miter limit below one",
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 0 } },
    "INVALID_VALUE"
  ],
  [
    "miter limit above one hundred",
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 100.5 } },
    "INVALID_VALUE"
  ],
  [
    "miter limit paired with bevel join",
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "bevel", miterLimit: 8 } },
    "INVALID_VALUE"
  ],
  [
    "miter limit paired with round join on added stroke",
    {
      op: "setStroke",
      layer: user,
      group: [1],
      index: 1,
      stroke: { color: "#FFFFFF", width: 2, lineJoin: "round", miterLimit: 8 }
    },
    "INVALID_VALUE"
  ],
  [
    "four dash pairs",
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: {
        dashes: {
          pattern: [
            { dash: 4, gap: 2 },
            { dash: 4, gap: 2 },
            { dash: 4, gap: 2 },
            { dash: 4, gap: 2 }
          ]
        }
      }
    },
    "INVALID_VALUE"
  ],
  [
    "empty dash pattern",
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { dashes: { pattern: [] } } },
    "INVALID_VALUE"
  ],
  [
    "dash above the stroke width bound",
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: { dashes: { pattern: [{ dash: 16000.5, gap: 1 }] } }
    },
    "INVALID_VALUE"
  ],
  [
    "negative gap",
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: { dashes: { pattern: [{ dash: 1, gap: -1 }] } }
    },
    "INVALID_VALUE"
  ],
  [
    "dash offset beyond the bound",
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: { dashes: { pattern: [{ dash: 1, gap: 1 }], offset: 16001 } }
    },
    "INVALID_VALUE"
  ],
  [
    "unknown dash field",
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: { dashes: { pattern: [{ dash: 1, gap: 1 }], join: "round" } }
    },
    "INVALID_VALUE"
  ],
  [
    "unknown dash pair field",
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: { dashes: { pattern: [{ dash: 1, gap: 1, offset: 0 }] } }
    },
    "INVALID_VALUE"
  ],
  [
    "line cap on a fill",
    { op: "setFill", layer: user, vector: [1, 3], fill: { lineCap: "round" } },
    "INVALID_VALUE"
  ],
  [
    "dashes on a fill",
    {
      op: "setFill",
      layer: user,
      vector: [1, 3],
      fill: { dashes: { pattern: [{ dash: 1, gap: 1 }] } }
    },
    "INVALID_VALUE"
  ]
] as const)
  test("structural paint validation refuses " + label + " before dispatch", () => {
    const issue = planProblem({ ...editPlan(planContext()), operations: [operation] });
    assert.equal(issue?.code, code, JSON.stringify(issue));
    assert.equal(issue?.operationIndex, 0);
    assert.equal(issue?.partialChanges, false);
  });

test("paint operations compile deterministically to explicit batch forms", () => {
  const context = shapeContext(),
    plan = editPlan(context, [
      { op: "setFill", layer: user, vector: [1, 3], fill: { color: "#FF5A36" } },
      { op: "setFill", layer: user, group: [], index: 1, fill: { color: "#0000FF" } },
      // The root addition shifted the user's group from [1] to [2].
      { op: "setStroke", layer: user, vector: [2, 2], stroke: { width: 3 } },
      {
        op: "setStroke",
        layer: user,
        group: [2],
        index: 3,
        stroke: { color: "#00FF00", width: 2, opacity: 40 }
      }
    ]);
  const before = structuredClone(plan),
    compiled = compilePlan(plan, context);
  assert.deepEqual(compiled.batch.operations, [
    { op: "setFill", layer: user, vector: [1, 3], fill: { color: [1, 90 / 255, 54 / 255] } },
    { op: "addFill", layer: user, group: [], index: 1, fill: { color: [0, 0, 1], opacity: 100 } },
    { op: "setStroke", layer: user, vector: [2, 2], stroke: { width: 3 } },
    {
      op: "addStroke",
      layer: user,
      group: [2],
      index: 3,
      stroke: { color: [0, 1, 0], opacity: 40, width: 2 }
    }
  ]);
  assert.equal(JSON.stringify(compilePlan(plan, context)), JSON.stringify(compiled));
  assert.deepEqual(plan, before);
  assert.equal(batchProblem(compiled.batch), undefined);
});

test("published schema exposes both paint target forms with required addition fields", () => {
  const operations = EDIT_PLAN_SCHEMA.properties.operations as {
    items: {
      oneOf: {
        properties: Record<string, { const?: string; required?: string[] }>;
        required: string[];
      }[];
    };
  };
  for (const [op, key, required] of [
    ["setFill", "fill", ["color"]],
    ["setStroke", "stroke", ["color", "width"]]
  ] as const) {
    const forms = operations.items.oneOf.filter((entry) => entry.properties.op!.const === op);
    assert.equal(forms.length, 2);
    assert.deepEqual(forms[0]!.required, ["op", "layer", "vector", key]);
    assert.deepEqual(forms[1]!.required, ["op", "layer", "group", "index", key]);
    assert.deepEqual(forms[1]!.properties[key]!.required, required);
  }
});

for (const [label, mutate] of [
  ["shape without vectors", (layer: Record<string, unknown>) => delete layer.vectors],
  ["text with vectors", (layer: Record<string, unknown>) => ((layer.type = "text"), undefined)],
  [
    "incomplete with items",
    (layer: Record<string, unknown>) => (
      (layer.vectors = { complete: false, items: userVectors() }),
      undefined
    )
  ],
  [
    "skipped sibling",
    (layer: Record<string, unknown>) => {
      (layer.vectors as { items: VectorItemState[] }).items.splice(1, 1);
    }
  ],
  [
    "child of a non-group",
    (layer: Record<string, unknown>) => {
      (layer.vectors as { items: VectorItemState[] }).items[0]!.matchName = S.rect;
    }
  ],
  [
    "fill without opacity",
    (layer: Record<string, unknown>) => {
      delete (layer.vectors as { items: VectorItemState[] }).items[3]!.opacity;
    }
  ],
  [
    "four-component color",
    (layer: Record<string, unknown>) => {
      (layer.vectors as { items: VectorItemState[] }).items[3]!.color!.value = [0, 0, 1, 1];
    }
  ],
  [
    "paint on a geometry item",
    (layer: Record<string, unknown>) => {
      (layer.vectors as { items: VectorItemState[] }).items[1]!.width = paint(1);
    }
  ],
  [
    "string keyed flag",
    (layer: Record<string, unknown>) => {
      (layer.vectors as { items: { opacity: { keyed: unknown } }[] }).items[3]!.opacity.keyed =
        "no";
    }
  ],
  [
    "stroke without a line cap",
    (layer: Record<string, unknown>) => {
      delete (layer.vectors as { items: VectorItemState[] }).items[2]!.lineCap;
    }
  ],
  [
    "unknown line cap name",
    (layer: Record<string, unknown>) => {
      (layer.vectors as { items: VectorItemState[] }).items[2]!.lineCap!.value =
        "square" as unknown as VectorItemState["lineCap"] extends { value: infer T } ? T : never;
    }
  ],
  [
    "dash set without a pattern",
    (layer: Record<string, unknown>) => {
      (layer.vectors as { items: VectorItemState[] }).items[2]!.dashes = {
        offset: 0,
        keyed: false,
        expressionEnabled: false
      } as unknown as VectorDashesState;
    }
  ],
  [
    "dash set without flags",
    (layer: Record<string, unknown>) => {
      (layer.vectors as { items: VectorItemState[] }).items[2]!.dashes = {
        pattern: [{ dash: 1, gap: 1 }],
        offset: 0
      } as unknown as VectorDashesState;
    }
  ],
  [
    "dash pair with both dash and gap null",
    (layer: Record<string, unknown>) => {
      (layer.vectors as { items: VectorItemState[] }).items[2]!.dashes = {
        pattern: [{ dash: null, gap: null }],
        offset: 0,
        keyed: false,
        expressionEnabled: false
      };
    }
  ],
  [
    "dash pattern containing an all-null pair",
    (layer: Record<string, unknown>) => {
      (layer.vectors as { items: VectorItemState[] }).items[2]!.dashes = {
        pattern: [
          { dash: 10, gap: 4 },
          { dash: null, gap: null }
        ],
        offset: 0,
        keyed: false,
        expressionEnabled: false
      };
    }
  ],
  [
    "string miter limit",
    (layer: Record<string, unknown>) => {
      (
        layer.vectors as { items: { miterLimit: { value: unknown } }[] }
      ).items[2]!.miterLimit.value = "8";
    }
  ]
] as const)
  test("context validation fails closed for " + label, () => {
    const context = shapeContext();
    mutate(context.layers[1] as unknown as Record<string, unknown>);
    assert.equal(contextProblem(context)?.code, "PROTOCOL_MISMATCH");
  });
test("context accepts complete shape contents, bounded incomplete shapes, partial dash pairs and null elsewhere", () => {
  assert.equal(contextProblem(shapeContext()), undefined);
  assert.equal(contextProblem(shapeContext({ complete: false, items: [] })), undefined);
  for (const pattern of [
    [{ dash: 12, gap: null }],
    [{ dash: null, gap: 6 }],
    [
      { dash: 10, gap: 4 },
      { dash: 2, gap: null }
    ],
    // AE activates slots in any order: Dash 2 alone leaves pair 1 inactive.
    [
      { dash: null, gap: null },
      { dash: 6, gap: null }
    ]
  ]) {
    const context = shapeContext();
    (context.layers[1]!.vectors as { items: VectorItemState[] }).items[2]!.dashes = {
      pattern,
      offset: 5,
      keyed: false,
      expressionEnabled: false
    };
    assert.equal(contextProblem(context), undefined, JSON.stringify(pattern));
  }
  assert.equal(vectorsProblem("text", null), false);
  assert.equal(vectorsProblem("shape", null), true);
});

for (const [label, operations, code, index] of [
  [
    "gradient fill",
    [{ op: "setFill", layer: user, vector: [2], fill: { opacity: 5 } }],
    "UNSUPPORTED",
    0
  ],
  [
    "fill on a stroke",
    [{ op: "setFill", layer: user, vector: [1, 2], fill: { opacity: 5 } }],
    "INVALID_VALUE",
    0
  ],
  [
    "stroke on a fill",
    [{ op: "setStroke", layer: user, vector: [1, 3], stroke: { width: 5 } }],
    "INVALID_VALUE",
    0
  ],
  [
    "fill on a group",
    [{ op: "setFill", layer: user, vector: [1], fill: { opacity: 5 } }],
    "INVALID_VALUE",
    0
  ],
  [
    "keyed color",
    [{ op: "setFill", layer: user, vector: [3], fill: { color: "#000000" } }],
    "INVALID_VALUE",
    0
  ],
  [
    "expression width",
    [{ op: "setStroke", layer: user, vector: [4], stroke: { width: 1 } }],
    "UNSUPPORTED",
    0
  ],
  [
    "missing item",
    [{ op: "setFill", layer: user, vector: [9], fill: { opacity: 5 } }],
    "PROPERTY_NOT_FOUND",
    0
  ],
  [
    "path through geometry",
    [{ op: "setFill", layer: user, vector: [1, 1, 1], fill: { opacity: 5 } }],
    "PROPERTY_NOT_FOUND",
    0
  ],
  [
    "addition into a fill",
    [{ op: "setFill", layer: user, group: [3], index: 1, fill: { color: "#000000" } }],
    "PROPERTY_NOT_FOUND",
    0
  ],
  [
    "addition past the end",
    [{ op: "setFill", layer: user, group: [1], index: 6, fill: { color: "#000000" } }],
    "INVALID_VALUE",
    0
  ],
  [
    "text layer",
    [{ op: "setFill", layer: { id: 431 }, vector: [1], fill: { opacity: 5 } }],
    "UNSUPPORTED",
    0
  ],
  [
    "created text",
    [
      {
        op: "createText",
        ref: "label",
        text: "A",
        style: { font: "ArialMT", size: 10, fill: "#FFFFFF" },
        position: [0, 0]
      },
      { op: "setFill", layer: { ref: "label" }, group: [], index: 1, fill: { color: "#000000" } }
    ],
    "UNSUPPORTED",
    1
  ],
  [
    "created geometry is not paint",
    [card, { op: "setFill", layer: { ref: "card" }, vector: [1, 1], fill: { opacity: 5 } }],
    "INVALID_VALUE",
    1
  ],
  [
    "stale index after an earlier addition",
    [
      {
        op: "setStroke",
        layer: user,
        group: [1],
        index: 1,
        stroke: { color: "#000000", width: 1 }
      },
      { op: "setFill", layer: user, vector: [1, 3], fill: { opacity: 5 } }
    ],
    "INVALID_VALUE",
    1
  ]
] as const)
  test("semantic paint preflight refuses " + label + " without altering the inspection", () => {
    const context = shapeContext(),
      before = structuredClone(context),
      issue = semantic(operations as unknown as PlanOperation[], context);
    assert.equal(issue?.code, code, JSON.stringify(issue));
    assert.equal(issue?.operationIndex, index);
    assert.deepEqual(context, before);
  });
test("incomplete inspected contents refuse paint but allow other edits", () => {
  const context = shapeContext({ complete: false, items: [] });
  assert.equal(
    semantic(
      [{ op: "setFill", layer: user, group: [], index: 1, fill: { color: "#000000" } }],
      context
    )?.code,
    "LIMIT_EXCEEDED"
  );
  assert.equal(semantic([{ op: "rename", layer: user, name: "Renamed" }], context), undefined);
});
test("semantic paint simulation follows additions, copies and unkeyed fields in order", () => {
  assert.equal(
    semantic([
      { op: "setFill", layer: user, vector: [1, 4, 1], fill: { color: "#123456", opacity: 0 } },
      { op: "setFill", layer: user, vector: [3], fill: { opacity: 40 } },
      { op: "setStroke", layer: user, vector: [4], stroke: { color: "#FFFFFF", opacity: 0 } },
      {
        op: "setStroke",
        layer: user,
        group: [1],
        index: 1,
        stroke: { color: "#000000", width: 1 }
      },
      { op: "setStroke", layer: user, vector: [1, 1], stroke: { width: 9 } },
      { op: "setFill", layer: user, vector: [1, 4], fill: { color: "#ABCDEF" } },
      { op: "setFill", layer: user, group: [1, 5], index: 2, fill: { color: "#000000" } },
      { op: "setFill", layer: user, vector: [1, 5, 2], fill: { opacity: 1 } },
      { op: "duplicate", layer: user, ref: "copy" },
      { op: "setStroke", layer: { ref: "copy" }, vector: [1, 1], stroke: { opacity: 10 } },
      { op: "setFill", layer: user, group: [], index: 5, fill: { color: "#000000" } },
      { op: "setFill", layer: { ref: "copy" }, vector: [5], fill: { opacity: 1 } }
    ])?.operationIndex,
    11,
    "the root addition belongs only to the original, not the earlier copy"
  );
  for (const plan of Object.values(vectorStylePlans(planContext())))
    assert.equal(validatePlan(plan, planContext()), undefined);
});

test("stroke details compile to explicit batch fields and dashes copy field by field", () => {
  const context = shapeContext(),
    plan = editPlan(context, [
      {
        op: "setStroke",
        layer: user,
        vector: [1, 2],
        stroke: {
          lineCap: "round",
          lineJoin: "miter",
          miterLimit: 8,
          dashes: {
            pattern: [
              { dash: 10, gap: 4 },
              { dash: 2, gap: 6 }
            ],
            offset: 5
          }
        }
      },
      { op: "setStroke", layer: user, vector: [1, 2], stroke: { dashes: null } },
      {
        op: "setStroke",
        layer: user,
        vector: [1, 2],
        stroke: {
          dashes: {
            pattern: [
              {
                dash: [
                  { frame: 0, value: 6, ease: "linear" },
                  { frame: 20, value: 18, ease: "easeOut" }
                ],
                gap: 4
              }
            ],
            offset: [{ frame: 0, value: 2, ease: "hold" }]
          }
        }
      },
      {
        op: "setStroke",
        layer: user,
        group: [1],
        index: 5,
        stroke: { color: "#FFFFFF", width: 3, lineCap: "projecting", lineJoin: "bevel" }
      }
    ]);
  assert.deepEqual(compilePlan(plan, context).batch.operations, [
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: {
        lineCap: "round",
        lineJoin: "miter",
        miterLimit: 8,
        dashes: {
          pattern: [
            { dash: 10, gap: 4 },
            { dash: 2, gap: 6 }
          ],
          offset: 5
        }
      }
    },
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { dashes: null } },
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: {
        dashes: {
          pattern: [
            {
              dash: [
                { frame: 0, value: 6, ease: "linear" },
                { frame: 20, value: 18, ease: "easeOut" }
              ],
              gap: 4
            }
          ],
          offset: [{ frame: 0, value: 2, ease: "hold" }]
        }
      }
    },
    {
      op: "addStroke",
      layer: user,
      group: [1],
      index: 5,
      stroke: {
        color: [1, 1, 1],
        opacity: 100,
        width: 3,
        lineCap: "projecting",
        lineJoin: "bevel"
      }
    }
  ]);
  assert.equal(validatePlan(plan, context), undefined);
  assert.equal(batchProblem(compilePlan(plan, context).batch), undefined);
});
test("published stroke schema keeps its detail fields optional in both forms", () => {
  const operations = EDIT_PLAN_SCHEMA.properties.operations as {
    items: {
      oneOf: {
        properties: Record<string, { const?: string; properties?: Record<string, unknown> }>;
      }[];
    };
  };
  const forms = operations.items.oneOf.filter(
    (entry) => entry.properties.op!.const === "setStroke"
  );
  assert.equal(forms.length, 2);
  for (const form of forms)
    assert.deepEqual(Object.keys(form.properties.stroke!.properties!), [
      ...(form === forms[0]! ? ["color", "colorKeys"] : ["color"]),
      "opacity",
      "width",
      "lineCap",
      "lineJoin",
      "miterLimit",
      "dashes"
    ]);
});
test("semantic paint preflight refuses keyed or expression-driven stroke details", () => {
  const cases: {
    label: string;
    mutate: (stroke: VectorItemState) => void;
    stroke: PlanStrokePatch;
    code: string;
  }[] = [
    {
      label: "keyed cap",
      mutate: (stroke) =>
        (stroke.lineCap = { value: "round", keyed: true, expressionEnabled: false }),
      stroke: { lineCap: "butt" },
      code: "INVALID_VALUE"
    },
    {
      label: "expression join",
      mutate: (stroke) =>
        (stroke.lineJoin = { value: "miter", keyed: false, expressionEnabled: true }),
      stroke: { lineJoin: "round" },
      code: "UNSUPPORTED"
    },
    {
      // A keyed or expression-driven join can leave Miter at another frame.
      label: "miter limit under a keyed miter join",
      mutate: (stroke) =>
        (stroke.lineJoin = { value: "miter", keyed: true, expressionEnabled: false }),
      stroke: { miterLimit: 8 },
      code: "INVALID_VALUE"
    },
    {
      label: "miter limit under an expression-driven miter join",
      mutate: (stroke) =>
        (stroke.lineJoin = { value: "miter", keyed: false, expressionEnabled: true }),
      stroke: { miterLimit: 8 },
      code: "INVALID_VALUE"
    },
    {
      label: "expression miter limit",
      mutate: (stroke) => (stroke.miterLimit = numeric(4, false, true)),
      stroke: { miterLimit: 8 },
      code: "UNSUPPORTED"
    },
    {
      label: "expression dashes",
      mutate: (stroke) => {
        stroke.dashes = {
          pattern: [{ dash: 4, gap: 2 }],
          offset: 0,
          keyed: false,
          expressionEnabled: true
        };
      },
      stroke: { dashes: { pattern: [{ dash: 1, gap: 1 }] } },
      code: "UNSUPPORTED"
    }
  ];
  for (const entry of cases) {
    const context = shapeContext(),
      before = structuredClone(context);
    entry.mutate((context.layers[1]!.vectors as { items: VectorItemState[] }).items[2]!);
    const inspected = structuredClone(context),
      issue = semantic(
        [{ op: "setStroke", layer: user, vector: [1, 2], stroke: entry.stroke }],
        context
      );
    assert.equal(issue?.code, entry.code, entry.label + ": " + JSON.stringify(issue));
    assert.equal(issue?.operationIndex, 0);
    assert.equal(contextProblem(context), undefined, entry.label + " inspection stays valid");
    assert.deepEqual(context, inspected, entry.label + " leaves the inspection untouched");
    assert.notDeepEqual(before, context, entry.label + " actually changed the fixture");
  }
});
test("semantic paint preflight accepts stroke details on an unkeyed stroke", () => {
  assert.equal(
    semantic([
      {
        op: "setStroke",
        layer: user,
        vector: [1, 2],
        stroke: {
          lineCap: "projecting",
          lineJoin: "miter",
          miterLimit: 100,
          dashes: { pattern: [{ dash: 0, gap: 16000 }] }
        }
      }
    ]),
    undefined
  );
});
test("keyed dash slots are replaceable: keys write, static values and null clear the old keys", () => {
  const context = shapeContext();
  (context.layers[1]!.vectors as { items: VectorItemState[] }).items[2]!.dashes = {
    pattern: [{ dash: 4, gap: 2 }],
    offset: 0,
    keyed: true,
    expressionEnabled: false
  };
  const keys = [
    { frame: 0, value: 10, ease: "linear" as const },
    { frame: 12, value: 40, ease: "easeOut" as const }
  ];
  const keyed = semantic(
    [
      {
        op: "setStroke",
        layer: user,
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: keys, gap: 6 }], offset: keys } }
      }
    ],
    context
  );
  assert.equal(keyed, undefined, JSON.stringify(keyed));
  // A static replacement and null both clear the keyed slots instead of refusing.
  assert.equal(
    semantic(
      [
        {
          op: "setStroke",
          layer: user,
          vector: [1, 2],
          stroke: { dashes: { pattern: [{ dash: 3, gap: 3 }] } }
        }
      ],
      context
    ),
    undefined
  );
  assert.equal(
    semantic([{ op: "setStroke", layer: user, vector: [1, 2], stroke: { dashes: null } }], context),
    undefined
  );
  // The simulated model keeps the keyed flag of what the set wrote.
  assert.equal(
    semantic(
      [
        {
          op: "setStroke",
          layer: user,
          vector: [1, 2],
          stroke: { dashes: { pattern: [{ dash: keys, gap: 3 }] } }
        },
        { op: "setStroke", layer: user, vector: [1, 2], stroke: { dashes: null } }
      ],
      context
    ),
    undefined
  );
});
test("keyed dash slots bound values, key count and frames like trim keys", () => {
  const keys = (length: number, value = 5) =>
    Array.from({ length }, (_, index) => ({
      frame: index,
      value,
      ease: "linear" as const
    }));
  const cases: [string, unknown][] = [
    ["61 keys", { pattern: [{ dash: keys(61), gap: 4 }] }],
    ["no keys", { pattern: [{ dash: [], gap: 4 }] }],
    ["dash above the stroke width", { pattern: [{ dash: keys(2, 16001), gap: 4 }] }],
    ["negative dash", { pattern: [{ dash: -1, gap: 4 }] }],
    ["offset beyond its bound", { pattern: [{ dash: 4, gap: 4 }], offset: keys(1, 16001) }],
    ["unordered key frames", { pattern: [{ dash: keys(4).reverse(), gap: 4 }] }],
    ["unknown ease", { pattern: [{ dash: [{ frame: 0, value: 4, ease: "custom" }], gap: 4 }] }],
    ["frame beyond the comp", { pattern: [{ dash: keys(1, 4), gap: 4 }] }]
  ];
  for (const [label, dashes] of cases) {
    const beyond =
      label === "frame beyond the comp"
        ? { pattern: [{ dash: [{ frame: 100000, value: 4, ease: "linear" }], gap: 4 }] }
        : dashes;
    const issue = semantic([
      { op: "setStroke", layer: user, vector: [1, 2], stroke: { dashes: beyond } } as PlanOperation
    ]);
    assert.equal(issue?.code, "INVALID_VALUE", label + ": " + JSON.stringify(issue));
    assert.equal(issue?.operationIndex, 0, label);
  }
  // The same key budget and bounds accept 60 keys.
  assert.equal(
    semantic([
      {
        op: "setStroke",
        layer: user,
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: keys(60), gap: 4 }] } }
      }
    ]),
    undefined
  );
});
test("a stroke addition bounds keyed dash frames like a patch", () => {
  const add = (frame: number) =>
    semantic([
      {
        op: "setStroke",
        layer: user,
        group: [1],
        index: 5,
        stroke: {
          color: "#FFFFFF",
          width: 2,
          dashes: {
            pattern: [
              {
                dash: [
                  { frame: 0, value: 4, ease: "linear" },
                  { frame, value: 8, ease: "linear" }
                ],
                gap: 4
              }
            ]
          }
        }
      } as PlanOperation
    ]);
  assert.equal(add(20), undefined, JSON.stringify(add(20)));
  assert.equal(add(100000)?.code, "INVALID_VALUE");
});

test("keyed dash slots count as keyed paint for key retiming", () => {
  const batch = (operations: BatchOperation[]) => ({
    schemaVersion: 1 as const,
    taskId: "dash_retime",
    summary: "Dash retime",
    compId: 12,
    expectRevision: "r1-dashes",
    operations
  });
  const keyed: BatchOperation = {
    op: "setStroke",
    layer: { id: 500 },
    vector: [1, 2],
    stroke: { dashes: { pattern: [{ dash: [{ frame: 0, value: 10, ease: "linear" }], gap: 4 }] } }
  };
  const keyedOffset: BatchOperation = {
    op: "setStroke",
    layer: { id: 500 },
    vector: [1, 2],
    stroke: {
      dashes: { pattern: [{ dash: 4, gap: 4 }], offset: [{ frame: 0, value: 3, ease: "linear" }] }
    }
  };
  const staticSet: BatchOperation = {
    op: "setStroke",
    layer: { id: 500 },
    vector: [1, 2],
    stroke: { dashes: { pattern: [{ dash: 4, gap: 4 }], offset: 2 } }
  };
  const retime: BatchOperation = { op: "offsetKeys", layer: { id: 500 }, frames: 3 };
  for (const keyedBatch of [keyed, keyedOffset])
    assert.equal(batchProblem(batch([keyedBatch, retime]))?.code, "VALIDATION_FAILED");
  assert.equal(batchProblem(batch([staticSet, retime])), undefined);
});
test("miterLimit requires a resulting miter join in static, semantic and batch validation", () => {
  const strokeItem = (context: PlanContext) =>
    (context.layers[1]!.vectors as { items: VectorItemState[] }).items[2]!;
  // Static refusal: non-miter lineJoin paired with miterLimit in one op.
  const paired = semantic([
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "bevel", miterLimit: 8 } }
  ]);
  assert.equal(paired?.code, "INVALID_VALUE");
  assert.equal(paired?.operationIndex, 0);
  assert.match(paired?.message ?? "", /miterLimit needs lineJoin miter/i);

  // Inspected join is round: patching miterLimit alone is refused.
  const roundContext = shapeContext();
  strokeItem(roundContext).lineJoin = { value: "round", keyed: false, expressionEnabled: false };
  const onRound = semantic(
    [{ op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 8 } }],
    roundContext
  );
  assert.equal(onRound?.code, "INVALID_VALUE");
  assert.equal(onRound?.operationIndex, 0);
  assert.match(onRound?.message ?? "", /miterLimit needs lineJoin miter/i);

  // Inspected join is bevel: patching lineJoin:"miter" together with miterLimit is accepted.
  const bevelContext = shapeContext();
  strokeItem(bevelContext).lineJoin = { value: "bevel", keyed: false, expressionEnabled: false };
  assert.equal(
    semantic(
      [
        {
          op: "setStroke",
          layer: user,
          vector: [1, 2],
          stroke: { lineJoin: "miter", miterLimit: 8 }
        }
      ],
      bevelContext
    ),
    undefined
  );
  // Multi-op: switching a bevel stroke to miter in op 0 allows miterLimit in op 1.
  assert.equal(
    semantic(
      [
        { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "miter" } },
        { op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 8 } }
      ],
      bevelContext
    ),
    undefined
  );
  // Multi-op: switching a miter stroke to round in op 0 refuses miterLimit in op 1.
  const switched = semantic([
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "round" } },
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 8 } }
  ]);
  assert.equal(switched?.code, "INVALID_VALUE");
  assert.equal(switched?.operationIndex, 1);

  // addStroke with miterLimit and no lineJoin defaults to miter and is accepted.
  assert.equal(
    semantic([
      {
        op: "setStroke",
        layer: user,
        group: [1],
        index: 2,
        stroke: { color: "#000000", width: 3, miterLimit: 6 }
      }
    ]),
    undefined
  );
  // addStroke with non-miter join in op 0 refuses a follow-up miterLimit patch in op 1.
  const addedBevel = semantic([
    {
      op: "setStroke",
      layer: user,
      group: [1],
      index: 2,
      stroke: { color: "#000000", width: 3, lineJoin: "bevel" }
    },
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 6 } }
  ]);
  assert.equal(addedBevel?.code, "INVALID_VALUE");
  assert.equal(addedBevel?.operationIndex, 1);

  // Missing inspected lineJoin is never guessed as miter.
  const missingJoinContext = shapeContext();
  delete strokeItem(missingJoinContext).lineJoin;
  const tree = vectorTree(missingJoinContext.layers[1]!.vectors);
  assert.ok(Array.isArray(tree));
  assert.equal(tree[0]!.children![1]!.lineJoin, undefined);
  assert.ok(
    semantic(
      [{ op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 8 } }],
      missingJoinContext
    )
  );

  // Batch-level static validation: non-miter lineJoin + miterLimit is invalid for patch and add.
  const batchFor = (operations: unknown[]) => ({
    schemaVersion: 1,
    taskId: "miter_static",
    summary: "Miter static check",
    compId: 12,
    expectRevision: "r1-miter",
    operations
  });
  assert.equal(
    batchProblem(
      batchFor([
        {
          op: "setStroke",
          layer: user,
          vector: [1, 2],
          stroke: { lineJoin: "bevel", miterLimit: 8 }
        }
      ])
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    batchProblem(
      batchFor([
        {
          op: "addStroke",
          layer: user,
          group: [1],
          index: 1,
          stroke: { color: [0, 0, 0], opacity: 100, width: 2, lineJoin: "round", miterLimit: 8 }
        }
      ])
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    batchProblem(
      batchFor([
        {
          op: "addStroke",
          layer: user,
          group: [1],
          index: 1,
          stroke: { color: [0, 0, 0], opacity: 100, width: 2, miterLimit: 6 }
        }
      ])
    ),
    undefined
  );
});

function native() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  // Prepared native artwork mirrors userVectors(); fixtures bypass undo-group writes.
  runInContext(
    `var shape = makeLayer("shape"); shape.id = 500; shape.name = "User shape"; shape.comment = "User shape comment"; shape.selected = false; allLayers.push(shape);
    var g = vectorNode("ADBE Vector Group"), inner = vectorNode("ADBE Vector Group");
    g.children.push(vectorNode("ADBE Vector Shape - Rect"), vectorNode("ADBE Vector Graphic - Stroke"), vectorNode("ADBE Vector Graphic - Fill"), inner);
    inner.children.push(vectorNode("ADBE Vector Graphic - Fill"));
    g.children[2].properties["ADBE Vector Fill Color"].value = [0, 0, 1, 1];
    g.children[2].enabled = false;
    var keyed = vectorNode("ADBE Vector Graphic - Fill"); keyed.properties["ADBE Vector Fill Color"].keys.push({time: 0, value: [1, 0, 0, 1]});
    var expression = vectorNode("ADBE Vector Graphic - Stroke"); expression.properties["ADBE Vector Stroke Width"].expressionEnabled = true;
    shape.root.groups.push(g, vectorNode("ADBE Vector Graphic - G-Fill"), keyed, expression);`,
    vm
  );
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "paint_native", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const apply = (operations: unknown[]) =>
    call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "paint_check",
        summary: "Paint check",
        compId: 12,
        expectRevision: call("inspectComp").revision!,
        operations
      }
    });
  const order = (path = "shape.root.groups[0].children") =>
    evaluate<string>(
      path + ".map(function (n) { return n.name.replace('ADBE Vector ', ''); }).join(',')"
    );
  return { evaluate, call, apply, order };
}
test("ES3 inspection reports bounded pre-order contents, hints and paint flags", () => {
  const f = native(),
    data = f.call("inspectLayers", { layerIds: [500, 431] }).data as {
      layers: { vectors: { complete: boolean; items: Record<string, unknown>[] } | null }[];
    },
    vectors = data.layers[0]!.vectors!;
  assert.equal(data.layers[1]!.vectors, null);
  assert.equal(vectorsProblem("shape", vectors), true, "hints are not context fields");
  const stripPaint = (val: unknown) => {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const {
        expression: _e,
        preExpressionValue: _p,
        expressionError: _err,
        expressionText: _text,
        expressionLength: _length,
        ...rest
      } = val as Record<string, unknown>;
      return rest;
    }
    return val;
  };
  const normalized = {
    complete: vectors.complete,
    items: vectors.items.map(
      ({ name: _name, enabled: _enabled, size: _size, position: _position, ...item }) =>
        Object.fromEntries(Object.entries(item).map(([k, v]) => [k, stripPaint(v)]))
    )
  };
  assert.equal(vectorsProblem("shape", normalized), false);
  // Stub defaults: white paint, 100% opacity and 2px strokes unless prepared.
  const expected = userVectors();
  expected[1]!.roundness = paint(0);
  expected[3]!.fillRule = "nonZero";
  expected[5]!.color = paint([1, 1, 1]);
  expected[5]!.opacity = paint(100);
  expected[5]!.fillRule = "nonZero";
  expected[7]!.color = { ...paint([1, 1, 1], true), keys: 1 };
  expected[7]!.fillRule = "nonZero";
  expected[8]!.color = paint([1, 1, 1]);
  expected[8]!.width = paint(2, false, true);
  assert.deepEqual(normalized.items, expected);
  assert.equal(vectors.items[3]!.enabled, false);
  assert.equal(vectors.items[3]!.name, "Graphic - Fill");
});
test("ES3 inspection reports oversized or too-deep contents as incomplete", () => {
  for (const setup of [
    'for (var i = 0; i < 257; i++) shape.root.groups.push(vectorNode("ADBE Vector Shape - Rect"));',
    'var node = shape.root.groups[0]; for (var d = 1; d < 16; d++) { var next = vectorNode("ADBE Vector Group"); node.children.push(next); node = next; } node.children.push(vectorNode("ADBE Vector Shape - Rect"));'
  ]) {
    const f = native();
    f.evaluate(setup);
    const data = f.call("inspectLayers", { layerIds: [500] }).data as {
      layers: { vectors: { complete: boolean; items: unknown[] } }[];
    };
    assert.deepEqual(data.layers[0]!.vectors, { complete: false, items: [] });
    const result = f.apply([{ op: "setFill", layer: user, vector: [3], fill: { opacity: 5 } }]);
    assert.equal(result.error?.code, "LIMIT_EXCEEDED");
    assert.equal(result.error?.partialChanges, false);
  }
});
test("ES3 paint patches, ordered additions and moves write only requested fields", () => {
  const f = native();
  const result = f.apply([
    { op: "setFill", layer: user, vector: [1, 3], fill: { color: [1, 0.5, 0], opacity: 25 } },
    {
      op: "addStroke",
      layer: user,
      group: [1],
      index: 2,
      stroke: { color: [0, 0, 0], opacity: 70, width: 8 }
    },
    { op: "setStroke", layer: user, vector: [1, 3], stroke: { width: 1.5 } },
    { op: "addFill", layer: user, group: [], index: 5, fill: { color: [0, 1, 1], opacity: 100 } },
    {
      op: "addFill",
      layer: user,
      group: [1, 5],
      index: 1,
      fill: { color: [1, 0, 1], opacity: 10 }
    },
    { op: "setFill", layer: user, vector: [1, 5, 2], fill: { opacity: 30 } }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.deepEqual(result.changedLayerIds, [500]);
  assert.equal(f.order(), "Shape - Rect,Graphic - Stroke,Graphic - Stroke,Graphic - Fill,Group");
  assert.equal(
    f.order("shape.root.groups"),
    "Group,Graphic - G-Fill,Graphic - Fill,Graphic - Stroke,Graphic - Fill"
  );
  assert.equal(
    f.order("shape.root.groups[0].children[4].children"),
    "Graphic - Fill,Graphic - Fill"
  );
  const prop = (path: string, name: string) =>
    f.evaluate<string>("JSON.stringify(shape.root." + path + '.properties["' + name + '"].value)');
  assert.equal(prop("groups[0].children[3]", "ADBE Vector Fill Color"), "[1,0.5,0]");
  assert.equal(prop("groups[0].children[3]", "ADBE Vector Fill Opacity"), "25");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Color"), "[0,0,0]");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Width"), "8");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Opacity"), "70");
  // The user's original stroke moved to index 3; only its width changed.
  assert.equal(prop("groups[0].children[2]", "ADBE Vector Stroke Width"), "1.5");
  assert.equal(prop("groups[0].children[2]", "ADBE Vector Stroke Color"), "[1,1,1,1]");
  assert.equal(prop("groups[4]", "ADBE Vector Fill Color"), "[0,1,1]");
  assert.equal(prop("groups[0].children[4].children[0]", "ADBE Vector Fill Opacity"), "10");
  assert.equal(prop("groups[0].children[4].children[1]", "ADBE Vector Fill Opacity"), "30");
  assert.equal(f.evaluate<boolean>("shape.root.groups[0].children[3].enabled"), false);
  assert.equal(f.evaluate<string>("shape.comment"), "User shape comment");
  assert.equal(
    f.evaluate<boolean>("shape.selected"),
    false,
    "native writes must not keep selection"
  );
  assert.equal(
    f.evaluate<number>("events.filter(function (e) { return e === 'shape:move'; }).length"),
    2
  );
  assert.equal(f.evaluate<number>("groupDepth"), 0);
});
for (const [label, operations, code, index] of [
  [
    "gradient",
    [{ op: "setFill", layer: user, vector: [2], fill: { opacity: 1 } }],
    "UNSUPPORTED",
    0
  ],
  [
    "keyed color",
    [{ op: "setFill", layer: user, vector: [3], fill: { color: [0, 0, 0] } }],
    "INVALID_VALUE",
    0
  ],
  [
    "expression width",
    [{ op: "setStroke", layer: user, vector: [4], stroke: { width: 1 } }],
    "UNSUPPORTED",
    0
  ],
  [
    "wrong kind",
    [{ op: "setStroke", layer: user, vector: [1, 3], stroke: { width: 1 } }],
    "INVALID_VALUE",
    0
  ],
  [
    "missing",
    [{ op: "setFill", layer: user, vector: [1, 9], fill: { opacity: 1 } }],
    "PROPERTY_NOT_FOUND",
    0
  ],
  [
    "text layer",
    [{ op: "setFill", layer: { id: 431 }, vector: [1], fill: { opacity: 1 } }],
    "UNSUPPORTED",
    0
  ],
  [
    "index past end",
    [
      {
        op: "addFill",
        layer: user,
        group: [1, 4],
        index: 3,
        fill: { color: [0, 0, 0], opacity: 1 }
      }
    ],
    "INVALID_VALUE",
    0
  ],
  [
    "late refusal after an earlier addition",
    [
      { op: "addFill", layer: user, group: [1], index: 1, fill: { color: [0, 0, 0], opacity: 1 } },
      { op: "setStroke", layer: user, vector: [1, 2], stroke: { width: 1 } }
    ],
    "INVALID_VALUE",
    1
  ],
  [
    "copy of text",
    [
      { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy" },
      {
        op: "addFill",
        layer: { ref: "copy" },
        group: [],
        index: 1,
        fill: { color: [0, 0, 0], opacity: 1 }
      }
    ],
    "UNSUPPORTED",
    1
  ]
] as const)
  test("ES3 paint preflight refuses " + label + " before any write", () => {
    const f = native(),
      writes = f.evaluate<number>("events.length"),
      revision = f.call("inspectComp").revision;
    const result = f.apply(operations as unknown as BatchOperation[]);
    assert.equal(result.status, "error");
    assert.equal(result.error?.code, code, JSON.stringify(result.error));
    assert.equal(result.error?.operationIndex, index);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate<number>("events.length"), writes);
    assert.equal(f.call("inspectComp").revision, revision);
  });
for (const operation of [
  { op: "setFill", layer: user, vector: [1, 3], fill: {} },
  { op: "setFill", layer: user, vector: [1, 3], fill: { color: [1.5, 0, 0] } },
  { op: "setStroke", layer: user, vector: [1, 2], stroke: { width: 16001 } },
  { op: "addFill", layer: user, group: [1], index: 1, fill: { color: [0, 0, 0] } },
  { op: "addStroke", layer: user, group: [1], index: 1, stroke: { color: [0, 0, 0], opacity: 1 } },
  { op: "setFill", layer: user, vector: Array(17).fill(1), fill: { opacity: 1 } },
  {
    op: "addFill",
    layer: user,
    group: Array(16).fill(1),
    index: 1,
    fill: { color: [0, 0, 0], opacity: 1 }
  },
  { op: "setFill", layer: user, vector: [1, 3], fill: { opacity: 1, script: "x" } },
  { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineCap: "square" } },
  { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "pointy" } },
  { op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 0.5 } },
  { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "bevel", miterLimit: 8 } },
  {
    op: "addStroke",
    layer: user,
    group: [1],
    index: 1,
    stroke: { color: [0, 0, 0], opacity: 100, width: 2, lineJoin: "round", miterLimit: 4 }
  },
  {
    op: "setStroke",
    layer: user,
    vector: [1, 2],
    stroke: { dashes: { pattern: [{ dash: 1, gap: 1 }], offset: 16000.5 } }
  },
  { op: "setStroke", layer: user, vector: [1, 2], stroke: { dashes: { pattern: [] } } },
  {
    op: "setStroke",
    layer: user,
    vector: [1, 2],
    stroke: { dashes: { pattern: [{ dash: 1, gap: 1, extra: 0 }] } }
  },
  {
    op: "setStroke",
    layer: user,
    vector: [1, 2],
    stroke: { dashes: { pattern: [{ dash: [{ frame: 0, value: 1, ease: "custom" }], gap: 1 }] } }
  },
  {
    op: "setStroke",
    layer: user,
    vector: [1, 2],
    stroke: {
      dashes: {
        pattern: [
          {
            dash: [
              { frame: 4, value: 1, ease: "linear" },
              { frame: 4, value: 2, ease: "linear" }
            ],
            gap: 1
          }
        ]
      }
    }
  },
  {
    op: "setStroke",
    layer: user,
    vector: [1, 2],
    stroke: {
      dashes: { pattern: [{ dash: [{ frame: 0, value: 16001, ease: "linear" }], gap: 1 }] }
    }
  },
  { op: "setFill", layer: user, vector: [1, 3], fill: { lineCap: "round" } }
])
  test(
    "Node and ES3 paint structural validation agree: " + JSON.stringify(operation).slice(0, 90),
    () => {
      const batch = {
        schemaVersion: 1,
        taskId: "paint_parity",
        summary: "Parity",
        compId: 12,
        expectRevision: "r1-parity",
        operations: [operation]
      };
      const node = batchProblem(batch) as AgentError;
      const result = native().apply([operation]);
      assert.ok(node);
      assert.equal(result.error?.code, node.code);
      assert.equal(result.error?.operationIndex, 0);
    }
  );
test("ES3 stroke details write caps, joins, miter limit and replace or clear dashes", () => {
  const f = native();
  const prop = (path: string, name: string) =>
    f.evaluate<string>("JSON.stringify(shape.root." + path + '.properties["' + name + '"].value)');
  const dashes = (item = "children[1]") =>
    f.evaluate<string>(
      "JSON.stringify(shape.root.groups[0]." +
        item +
        ".dashes.filter(function (p) { return p.active; }).map(function (p) { return [p.matchName, p.value]; }))"
    );
  const inspection = () =>
    f.call("inspectLayers", { layerIds: [500] }).data as {
      layers: { vectors: { items: Record<string, unknown>[] } | null }[];
    };
  const strokeAt = (path: number[]) =>
    inspection().layers[0]!.vectors!.items.find(
      (item) => JSON.stringify(item.path) === JSON.stringify(path)
    )!;
  let result = f.apply([
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: { lineCap: "round", lineJoin: "miter", miterLimit: 8 }
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Line Cap"), "2");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Line Join"), "1");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Miter Limit"), "8");
  // Unrequested paint stays untouched.
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Color"), "[1,1,1,1]");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Width"), "2");
  assert.equal(dashes(), "[]");
  result = f.apply([
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: {
        dashes: {
          pattern: [
            { dash: 10, gap: 4 },
            { dash: 2, gap: 6 }
          ],
          offset: 5
        }
      }
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(
    dashes(),
    JSON.stringify([
      ["ADBE Vector Stroke Dash 1", 10],
      ["ADBE Vector Stroke Gap 1", 4],
      ["ADBE Vector Stroke Dash 2", 2],
      ["ADBE Vector Stroke Gap 2", 6],
      ["ADBE Vector Stroke Offset", 5]
    ])
  );
  const read = strokeAt([1, 2]);
  assert.deepEqual(read.lineCap, { value: "round", keyed: false, expressionEnabled: false });
  assert.deepEqual(read.lineJoin, { value: "miter", keyed: false, expressionEnabled: false });
  assert.deepEqual(read.miterLimit, { value: 8, keyed: false, expressionEnabled: false });
  assert.deepEqual(read.dashes, {
    pattern: [
      { dash: 10, gap: 4 },
      { dash: 2, gap: 6 }
    ],
    offset: 5,
    keyed: false,
    expressionEnabled: false
  });
  // A new set replaces the old one, including dropping the offset.
  result = f.apply([
    {
      op: "setStroke",
      layer: user,
      vector: [1, 2],
      stroke: { dashes: { pattern: [{ dash: 3, gap: 3 }] } }
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(
    dashes(),
    JSON.stringify([
      ["ADBE Vector Stroke Dash 1", 3],
      ["ADBE Vector Stroke Gap 1", 3]
    ])
  );
  // dashes null removes every dash property and reports null again.
  result = f.apply([{ op: "setStroke", layer: user, vector: [1, 2], stroke: { dashes: null } }]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(dashes(), "[]");
  assert.equal(strokeAt([1, 2]).dashes, null);
  // Additions with miterLimit and no lineJoin default to miter and write the limit.
  result = f.apply([
    {
      op: "addStroke",
      layer: user,
      group: [1],
      index: 2,
      stroke: {
        color: [0, 0, 0],
        opacity: 100,
        width: 3,
        lineCap: "projecting",
        miterLimit: 2,
        dashes: { pattern: [{ dash: 1, gap: 2 }] }
      }
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.order(), "Shape - Rect,Graphic - Stroke,Graphic - Stroke,Graphic - Fill,Group");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Line Cap"), "3");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Line Join"), "1");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Miter Limit"), "2");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Width"), "3");
  assert.equal(
    dashes(),
    JSON.stringify([
      ["ADBE Vector Stroke Dash 1", 1],
      ["ADBE Vector Stroke Gap 1", 2]
    ])
  );
  assert.equal((strokeAt([1, 2]).lineCap as { value: string }).value, "projecting");
  // Non-miter join without miterLimit succeeds and resets miterLimit to 4.
  result = f.apply([
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "bevel" } }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Line Join"), "3");
  assert.equal(prop("groups[0].children[1]", "ADBE Vector Stroke Miter Limit"), "4");
  assert.equal(f.evaluate<number>("groupDepth"), 0);
});
test("ES3 native miter limit models AE 26.5 visibility/reset and refuses stale non-miter batches", () => {
  const f = native();
  const prop = (name: string) =>
    f.evaluate<unknown>('shape.root.groups[0].children[1].properties["' + name + '"].value');
  const canExpr = () =>
    f.evaluate<boolean>(
      'shape.root.groups[0].children[1].properties["ADBE Vector Stroke Miter Limit"].canSetExpression'
    );
  // Under Miter join: writable and canSetExpression is true.
  assert.equal(canExpr(), true);
  assert.equal(
    f.apply([{ op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 8 } }]).status,
    "ok"
  );
  assert.equal(prop("ADBE Vector Stroke Miter Limit"), 8);
  // Switching to Round hides miter limit, resets its value to 4, and blocks direct setValue.
  assert.equal(
    f.apply([{ op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "round" } }])
      .status,
    "ok"
  );
  assert.equal(canExpr(), false);
  assert.equal(prop("ADBE Vector Stroke Miter Limit"), 4);
  assert.equal(
    f.evaluate<string>(
      '(function () { groupDepth = 1; try { shape.root.groups[0].children[1].properties["ADBE Vector Stroke Miter Limit"].setValue(6); return "ok"; } catch (e) { return e.description; } finally { groupDepth = 0; } })()'
    ),
    "property is hidden"
  );
  // Switching back to Miter reads the reset value 4, not the earlier 8.
  assert.equal(
    f.apply([{ op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "miter" } }])
      .status,
    "ok"
  );
  assert.equal(canExpr(), true);
  assert.equal(prop("ADBE Vector Stroke Miter Limit"), 4);

  // Switch to Bevel, then verify switching back to Miter + writing miterLimit in one op succeeds.
  assert.equal(
    f.apply([{ op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "bevel" } }])
      .status,
    "ok"
  );
  assert.equal(
    f.apply([
      {
        op: "setStroke",
        layer: user,
        vector: [1, 2],
        stroke: { lineJoin: "miter", miterLimit: 9 }
      }
    ]).status,
    "ok"
  );
  assert.equal(prop("ADBE Vector Stroke Line Join"), 1);
  assert.equal(prop("ADBE Vector Stroke Miter Limit"), 9);

  // Stale plan reaching the host when join is Round: host refuses INVALID_VALUE with operationIndex.
  assert.equal(
    f.apply([{ op: "setStroke", layer: user, vector: [1, 2], stroke: { lineJoin: "round" } }])
      .status,
    "ok"
  );
  const staleAtZero = f.apply([
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 8 } }
  ]);
  assert.equal(staleAtZero.error?.code, "INVALID_VALUE");
  assert.equal(staleAtZero.error?.operationIndex, 0);
  assert.equal(prop("ADBE Vector Stroke Miter Limit"), 4);
  assert.equal(f.evaluate<number>("groupDepth"), 0);

  const staleAtOne = f.apply([
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { lineCap: "round" } },
    { op: "setStroke", layer: user, vector: [1, 2], stroke: { miterLimit: 8 } }
  ]);
  assert.equal(staleAtOne.status, "error");
  assert.equal(staleAtOne.error?.code, "INVALID_VALUE");
  assert.equal(staleAtOne.error?.operationIndex, 1);
  assert.equal(staleAtOne.error?.partialChanges, false);
  assert.equal(prop("ADBE Vector Stroke Miter Limit"), 4);
  assert.equal(f.evaluate<number>("groupDepth"), 0);
});
test("ES3 7-slot dashes inspect partial or offset-only states, deactivate excess and keyed slots and refuse expression-driven sets", () => {
  const inspectStroke = (f: ReturnType<typeof native>, layerId = 500, path = [1, 2]) => {
    const data = f.call("inspectLayers", { layerIds: [layerId] }).data as {
      layers: { vectors: { complete: boolean; items: Record<string, unknown>[] } }[];
    };
    const vectors = data.layers[0]!.vectors;
    return {
      vectors,
      stroke: vectors.items.find((item) => JSON.stringify(item.path) === JSON.stringify(path))!
    };
  };

  // (a) Dash 1 + Offset active, Gap 1 inactive -> pattern [{dash, gap: null}], offset v.
  {
    const f = native();
    f.evaluate(
      "var d = shape.root.groups[0].children[1].dashes; d[0].active = true; d[0].value = 12; d[6].active = true; d[6].value = 5;"
    );
    assert.equal(
      f.evaluate<number>(
        'shape.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(2).property("ADBE Vector Stroke Dashes").numProperties'
      ),
      7
    );
    const { vectors, stroke } = inspectStroke(f);
    assert.deepEqual(stroke.dashes, {
      pattern: [{ dash: 12, gap: null }],
      offset: 5,
      keyed: false,
      expressionEnabled: false
    });
    const normalized = {
      complete: vectors.complete,
      items: vectors.items.map(
        ({ name: _name, enabled: _enabled, size: _size, position: _position, ...item }) =>
          Object.fromEntries(
            Object.entries(item).map(([k, v]) => {
              if (v && typeof v === "object" && !Array.isArray(v)) {
                const {
                  expression: _e,
                  preExpressionValue: _p,
                  expressionError: _err,
                  expressionText: _text,
                  expressionLength: _length,
                  ...rest
                } = v as Record<string, unknown>;
                return [k, rest];
              }
              return [k, v];
            })
          )
      )
    };
    assert.equal(vectorsProblem("shape", normalized), false);
  }

  // (b) Only Offset active -> an empty pattern with the offset; writing a dash set deactivates Offset.
  {
    const f = native();
    f.evaluate(
      "var d = shape.root.groups[0].children[1].dashes; d[6].active = true; d[6].value = 7;"
    );
    assert.deepEqual(inspectStroke(f).stroke.dashes, {
      pattern: [],
      offset: 7,
      keyed: false,
      expressionEnabled: false
    });
    const result = f.apply([
      {
        op: "setStroke",
        layer: user,
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: 8, gap: 4 }] } }
      }
    ]);
    assert.equal(result.status, "ok", JSON.stringify(result.error));
    assert.equal(f.evaluate<boolean>("shape.root.groups[0].children[1].dashes[6].active"), false);
    assert.deepEqual(inspectStroke(f).stroke.dashes, {
      pattern: [{ dash: 8, gap: 4 }],
      offset: null,
      keyed: false,
      expressionEnabled: false
    });
  }

  // (c) Replacing a 2-pair set with 1 pair deactivates Dash 2, Gap 2 and Offset; slots stay 7;
  // inactive slots refuse setValue and duplicate preserves 7-slot state independently.
  {
    const f = native();
    let result = f.apply([
      {
        op: "setStroke",
        layer: user,
        vector: [1, 2],
        stroke: {
          dashes: {
            pattern: [
              { dash: 10, gap: 4 },
              { dash: 2, gap: 6 }
            ],
            offset: 5
          }
        }
      }
    ]);
    assert.equal(result.status, "ok", JSON.stringify(result.error));
    assert.equal(
      f.evaluate<string>(
        "JSON.stringify(shape.root.groups[0].children[1].dashes.map(function (p) { return p.active; }))"
      ),
      "[true,true,true,true,false,false,true]"
    );
    result = f.apply([
      {
        op: "setStroke",
        layer: user,
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: 3, gap: 3 }] } }
      }
    ]);
    assert.equal(result.status, "ok", JSON.stringify(result.error));
    assert.equal(
      f.evaluate<string>(
        "JSON.stringify(shape.root.groups[0].children[1].dashes.map(function (p) { return [p.active, p.canSetExpression]; }))"
      ),
      "[[true,true],[true,true],[false,false],[false,false],[false,false],[false,false],[false,false]]"
    );
    assert.equal(
      f.evaluate<string>(
        '(function(){ try { shape.root.groups[0].children[1].dashes[2].setValue(9); return "ok"; } catch (e) { return e.description; } })()'
      ),
      "property is hidden"
    );
    // Duplicating the shape clones the 7-slot dash group independently.
    result = f.apply([
      { op: "duplicate", layer: user, ref: "copy", name: "Copy" },
      { op: "setStroke", layer: { ref: "copy" }, vector: [1, 2], stroke: { dashes: null } }
    ]);
    assert.equal(result.status, "ok", JSON.stringify(result.error));
    const copyId = (result.data as { createdRefs: Record<string, number> }).createdRefs.copy!;
    assert.equal(inspectStroke(f, copyId).stroke.dashes, null);
    assert.deepEqual(inspectStroke(f, 500).stroke.dashes, {
      pattern: [{ dash: 3, gap: 3 }],
      offset: null,
      keyed: false,
      expressionEnabled: false
    });
  }

  // (e) A keyed active Gap is replaceable: the set clears its keys and writes the
  // new values; expression-driven active Offset still refuses with UNSUPPORTED.
  {
    const f = native();
    const slot = (index: number, property: string) =>
      `shape.root.groups[0].children[1].dashes[${index}].${property}`;
    f.evaluate(
      "var d = shape.root.groups[0].children[1].dashes; d[0].active = true; d[0].value = 10; d[1].active = true; d[1].value = 4; d[1].keys.push({ time: 0, value: 4 });"
    );
    assert.deepEqual(inspectStroke(f).stroke.dashes, {
      pattern: [{ dash: 10, gap: 4 }],
      offset: null,
      keyed: true,
      expressionEnabled: false
    });
    let result = f.apply([
      {
        op: "setStroke",
        layer: user,
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: 5, gap: 5 }] } }
      }
    ]);
    assert.equal(result.status, "ok", JSON.stringify(result.error));
    // The replaced keyed gap lost its keys and took the static value.
    assert.equal(f.evaluate<number>(slot(1, "numKeys")), 0);
    assert.equal(f.evaluate<number>(slot(1, "value")), 5);
    assert.deepEqual(inspectStroke(f).stroke.dashes, {
      pattern: [{ dash: 5, gap: 5 }],
      offset: null,
      keyed: false,
      expressionEnabled: false
    });
    // Unrelated stroke fields remain writable.
    const widthOk = f.apply([
      { op: "setStroke", layer: user, vector: [1, 2], stroke: { width: 6 } }
    ]);
    assert.equal(widthOk.status, "ok", JSON.stringify(widthOk.error));
    assert.equal(
      f.evaluate<number>(
        'shape.root.groups[0].children[1].properties["ADBE Vector Stroke Width"].value'
      ),
      6
    );
  }
  {
    const f = native();
    f.evaluate(
      "var d = shape.root.groups[0].children[1].dashes; d[0].active = true; d[0].value = 10; d[6].active = true; d[6].value = 2; d[6].expressionEnabled = true;"
    );
    assert.deepEqual(inspectStroke(f).stroke.dashes, {
      pattern: [{ dash: 10, gap: null }],
      offset: 2,
      keyed: false,
      expressionEnabled: true,
      // The driven slot is listed by its setExpression field name.
      expressions: ["dashOffset"]
    });
    const refused = f.apply([
      { op: "setStroke", layer: user, vector: [1, 2], stroke: { dashes: null } }
    ]);
    assert.equal(refused.status, "error");
    assert.equal(refused.error?.code, "UNSUPPORTED");
    assert.equal(refused.error?.partialChanges, false);
  }
});
test("ES3 paint write failure reports an indexed partial change in one closed group", () => {
  const f = native();
  f.evaluate('failAt = "stroke:width:value"');
  const result = f.apply([
    { op: "setFill", layer: user, vector: [1, 3], fill: { opacity: 5 } },
    {
      op: "addStroke",
      layer: user,
      group: [1],
      index: 2,
      stroke: { color: [0, 0, 0], opacity: 1, width: 3 }
    }
  ]);
  assert.equal(result.status, "partial");
  assert.equal(result.error?.operationIndex, 1);
  assert.equal(result.error?.partialChanges, true);
  assert.equal((result.data as { completedOperations: number }).completedOperations, 1);
  assert.equal(f.evaluate<number>("groupDepth"), 0);
});

// D33 review: the plan validator models a same-plan added paint item with
// ONE flag object shared by its fields, exactly like the host's
// paintVectorNode, so a static write after keys on that item refuses in the
// validator, not later in AE. Shared stroke checks keep the plan's hint.
test("same-plan added paint shares keyed flags with the host model; setStroke hints stay plan-level", () => {
  const context = shapeContext(),
    plan = editPlan(context, [
      { op: "setFill", layer: user, group: [], index: 1, fill: { color: "#0000FF" } },
      {
        op: "setFill",
        layer: user,
        vector: [1],
        fill: {
          colorKeys: [
            { frame: 0, value: "#000000", ease: "linear" },
            { frame: 10, value: "#FFFFFF", ease: "linear" }
          ]
        }
      },
      { op: "setFill", layer: user, vector: [1], fill: { opacity: 50 } }
    ]);
  assert.equal(validatePlan(plan, context)?.code, "INVALID_VALUE");
  const issue = planProblem({
    ...editPlan(planContext()),
    operations: [
      { op: "setStroke", layer: { id: 431 }, vector: [1], stroke: { lineCap: "square" } }
    ]
  } as never);
  assert.equal(issue?.code, "INVALID_VALUE");
  assert.match(issue!.hint, /plan/);
});

test("Node batchProblem and ES3 validateBatch agree on which ops conflict with key retiming", () => {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const host = (batch: unknown) =>
    (
      JSON.parse(
        runInContext(
          "$.global.AEMotionAgent.execute(" +
            JSON.stringify(
              JSON.stringify({
                schemaVersion: 1,
                requestId: "retime_parity",
                method: "applyBatch",
                params: { batch }
              })
            ) +
            ")",
          vm
        ) as string
      ) as { error?: { code: string } }
    ).error?.code;
  const batch = (op: BatchOperation) => ({
    schemaVersion: 1 as const,
    taskId: "retime_parity",
    summary: "Retime parity",
    compId: 12,
    expectRevision: "r1-retime",
    operations: [op, { op: "offsetKeys", layer: { id: 500 }, frames: 3 } as BatchOperation]
  });
  const keyedDash = {
    pattern: [{ dash: [{ frame: 0, value: 10, ease: "linear" as const }], gap: 4 }]
  };
  const cases: [string, BatchOperation, boolean][] = [
    [
      "setStroke keyed dashes",
      { op: "setStroke", layer: { id: 500 }, vector: [1, 2], stroke: { dashes: keyedDash } },
      true
    ],
    [
      "addStroke keyed dashes",
      {
        op: "addStroke",
        layer: { id: 500 },
        group: [1],
        index: 2,
        stroke: { color: [0, 0, 0], opacity: 100, width: 2, dashes: keyedDash }
      } as BatchOperation,
      true
    ],
    [
      "addStroke static",
      {
        op: "addStroke",
        layer: { id: 500 },
        group: [1],
        index: 2,
        stroke: { color: [0, 0, 0], opacity: 100, width: 2 }
      } as BatchOperation,
      false
    ],
    [
      "setTimeRemap without keys",
      { op: "setTimeRemap", layer: { id: 500 }, enabled: true, keys: null },
      false
    ],
    [
      "setShapeModifier static pair",
      {
        op: "setShapeModifier",
        layer: { id: 500 },
        vector: [1, 2],
        type: "repeater",
        params: { position: [10, 0] }
      } as BatchOperation,
      false
    ]
  ];
  for (const [label, op, conflicts] of cases) {
    const node = batchProblem(batch(op))?.code;
    const es3 = host(batch(op));
    if (conflicts) {
      assert.equal(node, "VALIDATION_FAILED", label);
      assert.equal(es3, "VALIDATION_FAILED", label);
    } else {
      assert.equal(node, undefined, label + " " + node);
      assert.notEqual(es3, "VALIDATION_FAILED", label);
    }
  }
});

test("a null paint opacity is refused, never read as 100", () => {
  const context = planContext();
  for (const operation of [
    { op: "setFill", group: [], index: 1, fill: { color: "#000000", opacity: null } },
    { op: "setStroke", group: [], index: 1, stroke: { color: "#000000", width: 2, opacity: null } },
    { op: "setFill", vector: [1], fill: { opacity: null } }
  ]) {
    const issue = planProblem(
      editPlan(context, [{ layer: { id: 431 }, ...operation } as unknown as PlanOperation])
    );
    assert.equal(issue?.code, "INVALID_VALUE", JSON.stringify(operation));
  }
});
