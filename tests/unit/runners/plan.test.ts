import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  MACRO_OPERATIONS,
  EDIT_PLAN_SCHEMA,
  NAMED_EASE_CLASSES,
  PROPERTY_ALIASES,
  batchProblem,
  planProblem,
  validateEditPlan,
  type AgentError,
  type PlanContext,
  type PlanOperation,
  type PropertyAlias
} from "@motion-mcp/contracts";
import { MotionAgentError, compilePlan, validatePlan } from "@motion-mcp/core";
import { card, editPlan, handwrittenPlans, planContext, title } from "../../fixtures/plans";

type UnsafePlan = Record<string, unknown> & {
  target: Record<string, unknown>;
  operations: Record<string, unknown>[];
  assumptions: unknown[];
};
const existing: PlanOperation = {
  op: "setProperty",
  layer: { id: 431 },
  property: "opacity",
  value: 50
};
const key: PlanOperation = {
  op: "setKeyframes",
  layer: { id: 431 },
  property: "opacity",
  keys: [{ frame: 0, value: 50, ease: "linear" }]
};
function object(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}
// A valid inspected-stroke patch; plan-level refusals mutate one field of it.
const strokePatch: PlanOperation = {
  op: "setStroke",
  layer: { id: 431 },
  vector: [1],
  stroke: { lineCap: "round" }
};
const invalid: {
  label: string;
  code: AgentError["code"];
  index?: number;
  operations?: PlanOperation[];
  plan?: (plan: UnsafePlan) => void;
  context?: (context: PlanContext) => void;
}[] = [
  {
    label: "unknown root field",
    code: "VALIDATION_FAILED",
    plan: (p) => {
      p.script = "app.newProject()";
    }
  },
  {
    label: "wrong version",
    code: "VALIDATION_FAILED",
    plan: (p) => {
      p.schemaVersion = 2;
    }
  },
  {
    label: "missing target",
    code: "VALIDATION_FAILED",
    plan: (p) => {
      delete object(p).target;
    }
  },
  {
    label: "comp must have a native ID",
    code: "VALIDATION_FAILED",
    plan: (p) => {
      p.target.compId = "Main";
    }
  },
  {
    label: "opaque revision required",
    code: "VALIDATION_FAILED",
    plan: (p) => {
      p.target.expectRevision = 1;
    }
  },
  {
    label: "uninspected comp",
    code: "COMP_NOT_FOUND",
    plan: (p) => {
      p.target.compId = 99;
    }
  },
  {
    label: "stale plan revision",
    code: "STALE_STATE",
    plan: (p) => {
      p.target.expectRevision = "r1-other";
    }
  },
  {
    label: "empty operations",
    code: "VALIDATION_FAILED",
    plan: (p) => {
      p.operations = [];
    }
  },
  {
    label: "sparse operations",
    code: "VALIDATION_FAILED",
    plan: (p) => {
      p.operations = new Array(1);
    }
  },
  {
    label: "raw code",
    code: "VALIDATION_FAILED",
    index: 0,
    plan: (p) => {
      p.operations[0] = { op: "rawScript", code: "app.newProject()" };
    }
  },
  {
    label: "comp creation inside a comp-targeted plan",
    code: "VALIDATION_FAILED",
    index: 0,
    plan: (p) => {
      p.operations[0] = {
        op: "createComp",
        ref: "intro",
        size: [1920, 1080],
        frameRate: 30,
        durationFrames: 60
      };
    }
  },
  {
    label: "missing text field",
    code: "VALIDATION_FAILED",
    index: 0,
    plan: (p) => {
      delete p.operations[0]!.text;
    }
  },
  {
    label: "unknown style field",
    code: "INVALID_VALUE",
    index: 0,
    plan: (p) => {
      object(p.operations[0]!.style).fallback = "Inter";
    }
  },
  {
    label: "no font fallback",
    code: "FONT_MISSING",
    index: 0,
    plan: (p) => {
      object(p.operations[0]!.style).font = "Missing-Bold";
    }
  },
  {
    label: "font size too large",
    code: "INVALID_VALUE",
    index: 0,
    plan: (p) => {
      object(p.operations[0]!.style).size = 1297;
    }
  },
  {
    label: "alpha colors not approximated",
    code: "INVALID_VALUE",
    index: 0,
    plan: (p) => {
      object(p.operations[0]!.style).fill = "#FFFFFFFF";
    }
  },
  {
    label: "malformed hex",
    code: "INVALID_VALUE",
    index: 0,
    plan: (p) => {
      object(p.operations[0]!.style).fill = "#ZZ0000";
    }
  },
  {
    label: "empty name",
    code: "INVALID_VALUE",
    index: 0,
    plan: (p) => {
      p.operations[0]!.name = "";
    }
  },
  {
    label: "future ref",
    code: "VALIDATION_FAILED",
    index: 0,
    plan: (p) => {
      p.operations = [
        { op: "setProperty", layer: { ref: "future" }, property: "opacity", value: 50 }
      ];
    }
  },
  { label: "duplicate ref", code: "VALIDATION_FAILED", index: 1, operations: [title, title] },
  {
    label: "prototype ref",
    code: "INVALID_VALUE",
    index: 0,
    plan: (p) => {
      p.operations[0]!.ref = "constructor";
    }
  },
  {
    label: "ambiguous ID/ref",
    code: "INVALID_VALUE",
    index: 0,
    operations: [existing],
    plan: (p) => {
      p.operations[0]!.layer = { id: 431, ref: "title" };
    }
  },
  {
    label: "display name target",
    code: "INVALID_VALUE",
    index: 0,
    operations: [existing],
    plan: (p) => {
      p.operations[0]!.layer = { name: "User artwork" };
    }
  },
  {
    label: "missing layer",
    code: "LAYER_NOT_FOUND",
    index: 0,
    operations: [existing],
    plan: (p) => {
      p.operations[0]!.layer = { id: 999 };
    }
  },
  {
    label: "locked layer",
    code: "LAYER_LOCKED",
    index: 0,
    operations: [existing],
    context: (c) => {
      c.layers[0]!.locked = true;
    }
  },
  {
    label: "3D rotation on a 2D layer",
    code: "UNSUPPORTED",
    index: 0,
    operations: [{ op: "setProperty", layer: { id: 431 }, property: "rotationY", value: 50 }]
  },
  {
    label: "camera layer",
    code: "UNSUPPORTED",
    index: 0,
    operations: [{ op: "setProperty", layer: { id: 431 }, property: "opacity", value: 50 }],
    context: (c) => {
      c.layers[0]!.type = "camera";
      c.layers[0]!.oneNode = false;
      c.layers[0]!.effects = null;
      c.layers[0]!.maskItems = null;
      c.layers[0]!.textAnimators = null;
    }
  },
  {
    label: "unknown property",
    code: "PROPERTY_NOT_FOUND",
    index: 0,
    operations: [existing],
    plan: (p) => {
      p.operations[0]!.property = "Position";
    }
  },
  {
    label: "separated Position",
    code: "UNSUPPORTED",
    index: 0,
    operations: [{ ...existing, property: "position", value: [1, 2] }],
    context: (c) => {
      c.layers[0]!.properties[1]!.dimensionsSeparated = true;
    }
  },
  {
    label: "active expression",
    code: "UNSUPPORTED",
    index: 0,
    operations: [existing],
    context: (c) => {
      c.layers[0]!.properties[4]!.expressionEnabled = true;
    }
  },
  {
    label: "roving keys",
    code: "UNSUPPORTED",
    index: 0,
    operations: [existing],
    context: (c) => {
      c.layers[0]!.properties[4]!.rovingKeys = true;
    }
  },
  {
    label: "missing property",
    code: "PROPERTY_NOT_FOUND",
    index: 0,
    operations: [existing],
    context: (c) => {
      c.layers[0]!.properties.splice(4, 1);
    }
  },
  {
    label: "wrong native dimensions",
    code: "INVALID_VALUE",
    index: 0,
    operations: [existing],
    context: (c) => {
      c.layers[0]!.properties[4]!.value = [1, 2];
    }
  },
  {
    label: "wrong planned dimensions",
    code: "INVALID_VALUE",
    index: 0,
    operations: [{ ...existing, value: [1, 2] }]
  },
  {
    label: "opacity out of range",
    code: "INVALID_VALUE",
    index: 0,
    operations: [{ ...existing, value: 101 }]
  },
  {
    label: "static over keyed",
    code: "INVALID_VALUE",
    index: 0,
    operations: [existing],
    context: (c) => {
      c.layers[0]!.properties[4]!.keys = [{ timeSeconds: 0, value: 0 }];
    }
  },
  {
    label: "non-animatable",
    code: "PROPERTY_NOT_ANIMATABLE",
    index: 0,
    operations: [key],
    context: (c) => {
      c.layers[0]!.properties[4]!.canVaryOverTime = false;
    }
  },
  {
    label: "fractional frame",
    code: "INVALID_VALUE",
    index: 0,
    operations: [key],
    plan: (p) => {
      object((p.operations[0]!.keys as unknown[])[0]).frame = 0.5;
    }
  },
  {
    label: "frame at comp end",
    code: "INVALID_VALUE",
    index: 0,
    operations: [key],
    plan: (p) => {
      object((p.operations[0]!.keys as unknown[])[0]).frame = 60;
    }
  },
  {
    label: "unknown ease",
    code: "INVALID_VALUE",
    index: 0,
    operations: [key],
    plan: (p) => {
      object((p.operations[0]!.keys as unknown[])[0]).ease = "bounce";
    }
  },
  {
    label: "custom ease requires explicit descriptors",
    code: "INVALID_VALUE",
    index: 0,
    operations: [key],
    plan: (p) => {
      object((p.operations[0]!.keys as unknown[])[0]).ease = "custom";
    }
  },
  {
    label: "unsorted keys",
    code: "INVALID_VALUE",
    index: 0,
    operations: [key],
    plan: (p) => {
      p.operations[0]!.keys = [
        { frame: 15, value: 100, ease: "linear" },
        { frame: 0, value: 0, ease: "linear" }
      ];
    }
  },
  {
    label: "duplicate key frames",
    code: "INVALID_VALUE",
    index: 0,
    operations: [key],
    plan: (p) => {
      p.operations[0]!.keys = [
        { frame: 0, value: 100, ease: "linear" },
        { frame: 0, value: 0, ease: "hold" }
      ];
    }
  },
  {
    label: "missing removal frame",
    code: "INVALID_VALUE",
    index: 0,
    operations: [{ op: "removeKeyframes", layer: { id: 431 }, property: "opacity", frames: [0] }]
  },
  {
    label: "delete user layer",
    code: "UNSUPPORTED",
    index: 0,
    operations: [{ op: "delete", layer: { id: 431 } }]
  },
  {
    label: "self parenting",
    code: "INVALID_VALUE",
    index: 0,
    operations: [{ op: "setParent", layer: { id: 431 }, parent: { id: 431 } }]
  },
  {
    label: "undefined parent ref",
    code: "VALIDATION_FAILED",
    index: 0,
    operations: [{ op: "setParent", layer: { id: 431 }, parent: { ref: "future" } }]
  },
  {
    label: "polygon with rect fields",
    code: "VALIDATION_FAILED",
    index: 0,
    operations: [card],
    plan: (p) => {
      p.operations[0]!.shape = "polygon";
    }
  },
  {
    label: "shape size invalid",
    code: "INVALID_VALUE",
    index: 0,
    operations: [card],
    plan: (p) => {
      p.operations[0]!.size = [0, 100];
    }
  },
  {
    label: "operations budget",
    code: "LIMIT_EXCEEDED",
    operations: Array.from({ length: 301 }, () => existing)
  },
  {
    label: "creation budget",
    code: "LIMIT_EXCEEDED",
    index: 100,
    operations: Array.from(
      { length: 101 },
      (_, i) => ({ ...title, ref: "layer" + i }) as PlanOperation
    )
  },
  {
    label: "stroke without requested fields",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = {};
    }
  },
  {
    label: "unknown line cap",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = { lineCap: "square" };
    }
  },
  {
    label: "unknown line join",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = { lineJoin: "pointy" };
    }
  },
  {
    label: "miter limit below one",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = { miterLimit: 0 };
    }
  },
  {
    label: "miter limit above one hundred",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = { miterLimit: 100.01 };
    }
  },
  {
    label: "miter limit paired with bevel join",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = { lineJoin: "bevel", miterLimit: 8 };
    }
  },
  {
    label: "miter limit paired with round join on added stroke",
    code: "INVALID_VALUE",
    index: 0,
    operations: [
      {
        op: "setStroke",
        layer: { id: 431 },
        group: [1],
        index: 1,
        stroke: { color: "#FFFFFF", width: 2, lineJoin: "round", miterLimit: 8 }
      }
    ]
  },
  {
    label: "four dash pairs",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = {
        dashes: {
          pattern: [
            { dash: 4, gap: 2 },
            { dash: 4, gap: 2 },
            { dash: 4, gap: 2 },
            { dash: 4, gap: 2 }
          ]
        }
      };
    }
  },
  {
    label: "empty dash pattern",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = { dashes: { pattern: [] } };
    }
  },
  {
    label: "dash set without a pattern",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = { dashes: { offset: 2 } };
    }
  },
  {
    label: "dash set unknown field",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = { dashes: { pattern: [{ dash: 1, gap: 1 }], cap: "butt" } };
    }
  },
  {
    label: "dash offset beyond bound",
    code: "INVALID_VALUE",
    index: 0,
    operations: [strokePatch],
    plan: (p) => {
      p.operations[0]!.stroke = {
        dashes: {
          pattern: [{ dash: 1, gap: 1 }],
          offset: -BATCH_CONTRACT.strokeDashes.offsetBound - 1
        }
      };
    }
  },
  {
    label: "line cap in a fill patch",
    code: "INVALID_VALUE",
    index: 0,
    operations: [{ op: "setFill", layer: { id: 431 }, vector: [1], fill: { color: "#FFFFFF" } }],
    plan: (p) => {
      p.operations[0]!.fill = { lineCap: "round" };
    }
  },
  {
    label: "incomplete inspection",
    code: "PROTOCOL_MISMATCH",
    context: (c) => {
      c.comp.layerCount = 2;
    }
  },
  {
    label: "no session pin",
    code: "PROTOCOL_MISMATCH",
    context: (c) => {
      c.hostSessionId = "";
    }
  }
];
for (const entry of invalid)
  test("plan preflight refuses " + entry.label, () => {
    const context = planContext();
    entry.context?.(context);
    const plan = editPlan(context, entry.operations) as unknown as UnsafePlan;
    entry.plan?.(plan);
    const issue = validatePlan(plan, context);
    assert.equal(issue?.code, entry.code, issue?.message);
    assert.equal(issue?.operationIndex, entry.index);
    assert.throws(
      () => compilePlan(plan, context),
      (error: unknown) =>
        error instanceof MotionAgentError &&
        error.detail.code === entry.code &&
        error.detail.operationIndex === entry.index
    );
  });
for (const property of Object.keys(PROPERTY_ALIASES) as PropertyAlias[])
  for (const ease of NAMED_EASE_CLASSES)
    test("compile " + property + "/" + ease + " deterministically", () => {
      const context = planContext(),
        value =
          property === "rotation" || property === "opacity" ? 50 : ([50, 50] as [number, number]);
      const plan = editPlan(context, [
        { op: "setKeyframes", layer: { id: 431 }, property, keys: [{ frame: 0, value, ease }] }
      ]);
      const first = compilePlan(plan, context);
      assert.equal(
        JSON.stringify(first),
        JSON.stringify(compilePlan(structuredClone(plan), structuredClone(context)))
      );
      assert.equal(batchProblem(first.batch), undefined);
      const op = first.batch.operations[0]!;
      assert.equal(op.op, "setKeyframes");
      if (op.op !== "setKeyframes") return;
      assert.deepEqual(op.path, PROPERTY_ALIASES[property]);
      const key = op.keys[0]!;
      if (ease === "linear" || ease === "hold") assert.equal(key.interpolation, ease);
      else {
        assert.equal(key.interpolation, "bezier");
        if (key.interpolation !== "bezier") return;
        assert.equal(key.inInterpolation, ease === "easeOut" ? "linear" : "bezier");
        assert.equal(key.outInterpolation, ease === "easeIn" ? "linear" : "bezier");
        assert.equal(key.incoming.length, property === "scale" ? 3 : 1);
        assert.equal(key.incoming[0]!.speed, 0);
        assert.equal(key.incoming[0]!.influence, 100 / 3);
      }
    });
for (const fps of [24, 30, 60, 24000 / 1001, 30000 / 1001])
  test(
    "compiler retains integer frames; actual native timing remains authoritative at " + fps,
    () => {
      const context = planContext(fps),
        plan = handwrittenPlans(context).textSlide!;
      const compiled = compilePlan(plan, context);
      const op = compiled.batch.operations[1]!;
      assert.equal(op.op, "setKeyframes");
      if (op.op === "setKeyframes") assert.equal(op.keys[1]!.frame, 15);
      assert.equal(validatePlan(plan, context), undefined);
    }
  );
test("canonical output ignores object insertion order without changing caller data", () => {
  const context = planContext(),
    plan = editPlan(context),
    before = structuredClone(plan);
  const shuffled = Object.fromEntries(Object.entries(plan).reverse());
  assert.equal(
    JSON.stringify(compilePlan(plan, context)),
    JSON.stringify(compilePlan(shuffled, context))
  );
  const compiled = compilePlan(plan, context);
  compiled.batch.operations.length = 0;
  assert.deepEqual(plan, before);
});
test("hex colors, default names and specified assumptions survive compilation", () => {
  const context = planContext(),
    plan = editPlan(context, [card]);
  plan.assumptions = ["Using the inspected comp."];
  const compiled = compilePlan(plan, context),
    op = compiled.batch.operations[0]!;
  assert.equal(op.op, "createShape");
  if (op.op === "createShape") {
    assert.deepEqual(op.fill, [0, 128 / 255, 1]);
    assert.equal(op.name, "card");
  }
  assert.deepEqual(compiled.assumptions, plan.assumptions);
});
test("ordered key simulation permits remove-all then static without touching unspecified keys", () => {
  const context = planContext();
  context.layers[0]!.properties[4]!.keys = [
    { timeSeconds: 0, value: 0 },
    { timeSeconds: 1, value: 100 }
  ];
  const plan = editPlan(context, [
    {
      op: "setKeyframes",
      layer: { id: 431 },
      property: "opacity",
      keys: [{ frame: 15, value: 50, ease: "linear" }]
    },
    { op: "removeKeyframes", layer: { id: 431 }, property: "opacity", frames: [0, 15, 30] },
    existing
  ]);
  assert.equal(validatePlan(plan, context), undefined);
  assert.equal(context.layers[0]!.properties[4]!.keys.length, 2);
});
test("cumulative key budget counts repeated writes, even when frames overlap", () => {
  const context = planContext();
  const ops: PlanOperation[] = Array.from({ length: 2 }, () => ({
    op: "setKeyframes",
    layer: { id: 431 },
    property: "opacity",
    keys: Array.from({ length: 31 }, (_, frame) => ({ frame, value: 50, ease: "linear" }))
  }));
  assert.equal(validatePlan(editPlan(context, ops), context)?.code, "LIMIT_EXCEEDED");
  assert.equal(validatePlan(editPlan(context, ops), context)?.operationIndex, 1);
});
test("parent graph and deletion simulation reject indirect cycles and use-after-delete", () => {
  const context = planContext();
  for (const [operations, index, code] of [
    [
      [
        title,
        card,
        { op: "setParent", layer: { ref: "title" }, parent: { ref: "card" } },
        { op: "setParent", layer: { ref: "card" }, parent: { ref: "title" } }
      ],
      3,
      "INVALID_VALUE"
    ],
    [
      [
        title,
        { op: "delete", layer: { ref: "title" } },
        { op: "setProperty", layer: { ref: "title" }, property: "opacity", value: 50 }
      ],
      2,
      "LAYER_NOT_FOUND"
    ],
    [
      [
        title,
        card,
        { op: "setParent", layer: { ref: "title" }, parent: { ref: "card" } },
        { op: "delete", layer: { ref: "card" } }
      ],
      3,
      "INVALID_VALUE"
    ]
  ] as const) {
    const issue = validatePlan(
      editPlan(context, structuredClone([...operations]) as PlanOperation[]),
      context
    );
    assert.equal(issue?.code, code);
    assert.equal(issue?.operationIndex, index);
  }
  assert.equal(
    validatePlan(
      editPlan(context, [
        title,
        card,
        { op: "setParent", layer: { ref: "title" }, parent: { ref: "card" } },
        { op: "setParent", layer: { ref: "title" }, parent: null },
        { op: "delete", layer: { ref: "card" } }
      ]),
      context
    ),
    undefined
  );
});
test("direct callers cannot smuggle accessors, prototypes, non-finite or non-JSON data", () => {
  const context = planContext();
  let invoked = false;
  const accessor = editPlan(context);
  Object.defineProperty(accessor, "intent", {
    enumerable: true,
    get() {
      invoked = true;
      throw new Error("must not invoke");
    }
  });
  for (const value of [
    accessor,
    Object.assign(Object.create({ inherited: true }) as object, editPlan(context)),
    { ...editPlan(context), intent: NaN },
    { ...editPlan(context), extra: undefined },
    { ...editPlan(context), extra: Infinity },
    { ...editPlan(context), extra: () => {} },
    JSON.parse('{"__proto__":{},"schemaVersion":1}') as unknown
  ])
    assert.equal(planProblem(value)?.code, "VALIDATION_FAILED");
  assert.equal(invoked, false);
});
test("payload and nested data bounds fail before compilation", () => {
  const context = planContext();
  assert.equal(
    planProblem({ ...editPlan(context), intent: "x".repeat(2 * 1024 * 1024) })?.code,
    "LIMIT_EXCEEDED"
  );
  let deep: unknown = 0;
  for (let i = 0; i < 40; i++) deep = [deep];
  assert.equal(planProblem({ ...editPlan(context), extra: deep })?.code, "VALIDATION_FAILED");
});
test("schema exposes only current operations and shares alias/ease/budget data", () => {
  const operations = EDIT_PLAN_SCHEMA.properties.operations as {
    maxItems: number;
    items: { oneOf: { properties: { op: { const: string } } }[] };
  };
  assert.equal(operations.maxItems, BATCH_CONTRACT.limits.operations);
  assert.deepEqual(
    [...new Set(operations.items.oneOf.map((entry) => entry.properties.op.const))],
    // Paint additions are batch forms compiled from setFill/setStroke group targets;
    // macros and template uses exist only in plans and expand into ordinary
    // batch operations.
    [
      ...Object.keys(BATCH_CONTRACT.operations).filter(
        (op) =>
          op !== "addFill" &&
          op !== "addStroke" &&
          op !== "addTrimPaths" &&
          op !== "setShapeExpression" &&
          op !== "setMaskExpression" &&
          op !== "addGradientFill" &&
          op !== "addGradientStroke"
      ),
      ...MACRO_OPERATIONS,
      "applyTemplate"
    ]
  );
  assert.equal(validateEditPlan(editPlan(planContext())), true);
});

test("a wrong plan header names the field to fix", () => {
  const plan = {
    schemaVersion: 1,
    target: { project: true, expectRevision: "r1-x" },
    intent: "Create comp",
    operations: []
  };
  assert.match(planProblem(plan)!.message, /missing assumptions \(assumptions may be \[\]\)/);
  // Mistral sent "1" as text 37 times when the message only said "must be 1".
  assert.match(
    planProblem({ ...plan, assumptions: [], schemaVersion: "1" })!.message,
    /schemaVersion must be the number 1, not the text "1" \(write "schemaVersion": 1 without quotes\)/
  );
  assert.match(
    planProblem({ ...plan, assumptions: [], target: { compId: 1 } })!.message,
    /target must be/
  );
});

test("target.expectRevision refuses non-string or malformed values before the host", () => {
  const base = {
    schemaVersion: 1,
    intent: "Create comp",
    assumptions: [],
    operations: [
      { op: "createComp", ref: "main", size: [1920, 1080], frameRate: 24, durationFrames: 120 }
    ]
  };
  for (const target of [
    { project: true, expectRevision: 0 },
    { project: true, expectRevision: "not-a-revision" },
    { compId: 12, expectRevision: 42 },
    { compId: 12, expectRevision: "" }
  ]) {
    const issue = planProblem({ ...base, target });
    assert.equal(issue?.code, "VALIDATION_FAILED");
    assert.match(
      issue?.message ?? "",
      /target\.expectRevision must be the revision string from ae_status, ae_list_comps or ae_list_items \(project plans\) or ae_inspect_comp \(comp plans\); never a number or a guess\./
    );
  }
});

test("project plan refuses comp-only operations with index and fix message", () => {
  const issue = planProblem({
    schemaVersion: 1,
    target: { project: true, expectRevision: "r1-abc_123_1_500_2_p_hash1" },
    intent: "Create comp and text",
    assumptions: [],
    operations: [
      { op: "createComp", ref: "main", size: [2048, 1080], frameRate: 24, durationFrames: 120 },
      {
        op: "createText",
        ref: "title",
        text: "Hello",
        style: { font: "ArialMT", size: 72, fill: "#FFFFFF" },
        position: [1024, 540]
      },
      {
        op: "setKeyframes",
        layer: { ref: "title" },
        property: "position",
        keys: [
          { frame: 0, value: [1024, 640], ease: "easeOut" },
          { frame: 24, value: [1024, 540], ease: "easeIn" }
        ]
      }
    ]
  });
  assert.equal(issue?.code, "VALIDATION_FAILED");
  assert.equal(issue?.operationIndex, 1);
  assert.equal(
    issue?.message,
    "createText needs a comp-targeted plan: apply createComp in a project plan first, then target {compId, expectRevision} with the new comp's id and its revision from createdCompRevisions."
  );
});

test("FONT_MISSING suggests up to 5 matching installed PostScript fonts without auto-substituting", () => {
  const context = planContext();
  context.fonts = [
    "Arial-Black",
    "Arial-BoldItalicMT",
    "Arial-BoldMT",
    "Arial-ItalicMT",
    "ArialMT",
    "ArialNarrow",
    "HelveticaNeue-Bold",
    "HelveticaNeue-Regular"
  ];
  const createIssue = validatePlan(
    editPlan(context, [
      {
        op: "createText",
        ref: "t",
        text: "Hi",
        style: { font: "Arial", size: 60, fill: "#FFFFFF" },
        position: [960, 540]
      }
    ]),
    context
  );
  assert.equal(createIssue?.code, "FONT_MISSING");
  assert.equal(
    createIssue?.hint,
    "Installed matches: ArialMT, Arial-BoldMT, Arial-Black, Arial-ItalicMT, ArialNarrow. Use one exactly."
  );

  const regularFirst = validatePlan(
    editPlan(context, [
      {
        op: "setTextStyle",
        layer: { id: context.layers[0]!.id },
        style: { font: "Helvetica Neue" }
      }
    ]),
    context
  );
  assert.equal(regularFirst?.code, "FONT_MISSING");
  assert.equal(
    regularFirst?.hint,
    "Installed matches: HelveticaNeue-Regular, HelveticaNeue-Bold. Use one exactly."
  );

  const fitIssue = validatePlan(
    editPlan(context, [
      {
        op: "fitFont",
        layers: [{ id: context.layers[0]!.id }],
        font: "Arial"
      }
    ]),
    context
  );
  assert.equal(fitIssue?.code, "FONT_MISSING");
  assert.match(fitIssue?.hint ?? "", /^Installed matches: ArialMT,/);

  const noMatch = validatePlan(
    editPlan(context, [
      {
        op: "createText",
        ref: "t2",
        text: "Hi",
        style: { font: "NoSuchFont", size: 60, fill: "#FFFFFF" },
        position: [960, 540]
      }
    ]),
    context
  );
  assert.equal(noMatch?.code, "FONT_MISSING");
  assert.equal(noMatch?.hint, "Inspect AE before trying again.");
});

test("a wrong operation field names the missing and unknown fields", () => {
  const issue = planProblem({
    schemaVersion: 1,
    target: { compId: 14, expectRevision: "r1-a_b_1_2_3_14_c" },
    intent: "blue background",
    assumptions: [],
    operations: [{ op: "setCompSettings", background: "#0000FF" }]
  });
  assert.equal(issue?.code, "VALIDATION_FAILED");
  assert.match(
    issue!.message,
    /setCompSettings: missing patch; unknown background\. Fields: patch/
  );
});
