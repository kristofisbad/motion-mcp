import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  EDIT_PLAN_SCHEMA,
  TEXT_DOCUMENT_PATH,
  planProblem,
  type PlanOperation,
  type PropertyAlias
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { card, editPlan, planContext, title } from "../../fixtures/plans";

const textEdit: PlanOperation = { op: "setText", layer: { id: 431 }, text: "WELCOME ✓ 日本" };
const styleEdit: PlanOperation = { op: "setTextStyle", layer: { id: 431 }, style: { size: 96 } };
for (const [label, operation] of [
  ["clear text", { ...textEdit, text: "" }],
  ["Unicode text", textEdit],
  ["size patch", styleEdit],
  ["font patch", { ...styleEdit, style: { font: "ArialMT" } }],
  ["fill patch", { ...styleEdit, style: { fill: "#ff8000" } }],
  ["rename", { op: "rename", layer: { id: 431 }, name: "Welcome" }],
  ["order", { op: "setOrder", layer: { id: 431 }, index: 1 }]
] as const)
  test("compile explicit " + label + " without inventing targets or style defaults", () => {
    const context = planContext();
    const plan = editPlan(context, [operation as PlanOperation]);
    const before = structuredClone(context);
    const compiled = compilePlan(plan, context);
    assert.equal(compiled.batch.operations.length, 1);
    assert.equal(
      JSON.stringify(compiled),
      JSON.stringify(compilePlan(structuredClone(plan), context))
    );
    assert.deepEqual(context, before);
    const actual = compiled.batch.operations[0]!;
    if (actual.op === "setTextStyle" && "style" in operation && "fill" in operation.style)
      assert.deepEqual(actual.style, { fill: [1, 128 / 255, 0] });
    else assert.deepEqual(actual, operation);
  });

for (const [label, operation] of [
  ["empty style patch", { op: "setTextStyle", layer: { id: 431 }, style: {} }],
  ["unsupported bold shortcut", { op: "setTextStyle", layer: { id: 431 }, style: { bold: true } }],
  ["invalid size", { op: "setTextStyle", layer: { id: 431 }, style: { size: 0 } }],
  ["invalid font type", { op: "setTextStyle", layer: { id: 431 }, style: { font: 5 } }],
  ["invalid fill", { op: "setTextStyle", layer: { id: 431 }, style: { fill: "white" } }],
  ["non-object style", { op: "setTextStyle", layer: { id: 431 }, style: "ArialMT" }],
  ["empty rename", { op: "rename", layer: { id: 431 }, name: "" }],
  ["NUL text", { op: "setText", layer: { id: 431 }, text: "BAD\0TEXT" }],
  ["oversized text", { op: "setText", layer: { id: 431 }, text: "x".repeat(10001) }],
  ["non-string text", { op: "setText", layer: { id: 431 }, text: 5 }],
  ["zero index", { op: "setOrder", layer: { id: 431 }, index: 0 }],
  ["fractional index", { op: "setOrder", layer: { id: 431 }, index: 1.5 }],
  ["string index", { op: "setOrder", layer: { id: 431 }, index: "1" }]
] as const)
  test("structural edit refusal: " + label, () => {
    const context = planContext();
    const plan = { ...editPlan(context), operations: [title, operation] };
    const issue = planProblem(plan);
    assert.equal(issue?.code, "INVALID_VALUE");
    assert.equal(issue?.operationIndex, 1);
    assert.equal(issue?.partialChanges, false);
  });

for (const operation of [textEdit, styleEdit])
  for (const [mode, code] of [
    ["notText", "UNSUPPORTED"],
    ["missingSource", "PROPERTY_NOT_FOUND"],
    ["expression", "UNSUPPORTED"],
    ["keyedSource", "INVALID_VALUE"],
    ["badValue", "INVALID_VALUE"],
    ["locked", "LAYER_LOCKED"]
  ] as const)
    test(operation.op + " preflight refuses " + mode + " without altering inspected state", () => {
      const context = planContext();
      const layer = context.layers[0]!;
      const source = layer.properties.find(
        (p) => p.path.join("/") === TEXT_DOCUMENT_PATH.join("/")
      )!;
      if (mode === "notText") {
        layer.type = "shape";
        layer.vectors = { complete: true, items: [] };
        layer.textAnimators = null;
      }
      if (mode === "missingSource") layer.properties.pop();
      if (mode === "expression") source.expressionEnabled = true;
      if (mode === "keyedSource") source.keys.push({ timeSeconds: 0, value: "Animated text" });
      if (mode === "badValue") source.value = null;
      if (mode === "locked") layer.locked = true;
      const before = structuredClone(context);
      const issue = validatePlan(editPlan(context, [title, operation]), context);
      assert.equal(issue?.code, code);
      assert.equal(issue?.operationIndex, 1);
      assert.deepEqual(context, before);
    });

test("font changes require the exact installed PostScript font, never a substitute", () => {
  const context = planContext();
  const issue = validatePlan(
    editPlan(context, [
      title,
      { op: "setTextStyle", layer: { ref: "title" }, style: { font: "Missing-Bold" } }
    ]),
    context
  );
  assert.equal(issue?.code, "FONT_MISSING");
  assert.equal(issue?.operationIndex, 1);
});
test("created refs obey text type, deletion and current live stack size in operation order", () => {
  const context = planContext();
  const valid: PlanOperation[] = [
    title,
    card,
    { ...textEdit, layer: { ref: "title" } },
    { ...styleEdit, layer: { ref: "title" } },
    { op: "setOrder", layer: { id: 431 }, index: 3 },
    { op: "delete", layer: { ref: "card" } },
    { op: "setOrder", layer: { ref: "title" }, index: 2 }
  ];
  assert.equal(validatePlan(editPlan(context, valid), context), undefined);
  const variants: [PlanOperation[], string, number][] = [
    [[card, { ...textEdit, layer: { ref: "card" } }], "UNSUPPORTED", 1],
    [
      [title, { op: "delete", layer: { ref: "title" } }, { ...textEdit, layer: { ref: "title" } }],
      "LAYER_NOT_FOUND",
      2
    ],
    [[...valid, { op: "setOrder", layer: { id: 431 }, index: 3 }], "INVALID_VALUE", 7],
    [[{ op: "setOrder", layer: { id: 431 }, index: 2 }, title], "INVALID_VALUE", 0]
  ];
  for (const [operations, code, index] of variants) {
    const issue = validatePlan(editPlan(context, operations), context);
    assert.equal(issue?.code, code);
    assert.equal(issue?.operationIndex, index);
  }
});

for (const [index, spec] of BATCH_CONTRACT.properties.entries())
  test(
    "custom easing retains independent descriptors for native dimensions of " + spec.path[1],
    () => {
      const property = ["anchorPoint", "position", "scale", "rotation", "opacity"][
        index
      ] as PropertyAlias;
      const incoming = Array.from({ length: spec.temporalDimensions }, (_, i) => ({
        speed: i * 12,
        influence: 20 + i * 5
      }));
      const outgoing = Array.from({ length: spec.temporalDimensions }, (_, i) => ({
        speed: i * 7,
        influence: 70 - i * 5
      }));
      const context = planContext();
      const plan = editPlan(context, [
        {
          op: "setKeyframes",
          layer: { id: 431 },
          property,
          keys: [
            { frame: 0, value: spec.dimensions === 1 ? 0 : [0, 0], ease: "linear" },
            {
              frame: 15,
              value: spec.dimensions === 1 ? 50 : [50, 50],
              ease: "custom",
              incoming,
              outgoing
            },
            { frame: 30, value: spec.dimensions === 1 ? 100 : [100, 100], ease: "linear" }
          ]
        }
      ]);
      const first = compilePlan(plan, context);
      const op = first.batch.operations[0]!;
      assert.equal(op.op, "setKeyframes");
      if (op.op !== "setKeyframes") return;
      const key = op.keys[1]!;
      assert.equal(key.interpolation, "bezier");
      if (key.interpolation !== "bezier") return;
      assert.equal(key.inInterpolation, "bezier");
      assert.equal(key.outInterpolation, "bezier");
      assert.deepEqual(key.incoming, incoming);
      assert.deepEqual(key.outgoing, outgoing);
      incoming[0]!.speed = 999;
      assert.notEqual(key.incoming[0]!.speed, 999, "compiler output must not share caller data");
    }
  );
for (const [label, patch] of [
  ["empty descriptor", { incoming: [] }],
  ["negative speed along a path", { incoming: [{ speed: -1, influence: 30 }] }],
  ["zero influence", { incoming: [{ speed: 0, influence: 0 }] }],
  ["too much influence", { outgoing: [{ speed: 0, influence: 101 }] }],
  ["extra easing field", { outgoing: [{ speed: 0, influence: 30, code: "evil" }] }],
  [
    "spatial dimensions",
    {
      incoming: [
        { speed: 0, influence: 30 },
        { speed: 0, influence: 30 }
      ]
    }
  ]
] as const)
  test("custom easing rejects " + label, () => {
    const context = planContext();
    const plan = {
      ...editPlan(context),
      operations: [
        {
          op: "setKeyframes",
          layer: { id: 431 },
          property: "position",
          keys: [
            Object.assign(
              {
                frame: 0,
                value: [10, 20],
                ease: "custom",
                incoming: [{ speed: 0, influence: 20 }],
                outgoing: [{ speed: 0, influence: 80 }]
              },
              patch
            )
          ]
        }
      ]
    };
    const issue = planProblem(plan);
    assert.equal(issue?.code, "INVALID_VALUE");
    assert.equal(issue?.operationIndex, 0);
  });
test("a falling value takes the negative speed After Effects reports for it", () => {
  const context = planContext();
  const plan = (speed: number) => ({
    ...editPlan(context),
    operations: [
      {
        op: "setKeyframes",
        layer: { id: 431 },
        property: "rotation",
        keys: [
          {
            frame: 0,
            value: 10,
            ease: "custom",
            incoming: [{ speed: 0, influence: 20 }],
            outgoing: [{ speed, influence: 80 }]
          },
          { frame: 10, value: 0, ease: "linear" }
        ]
      }
    ]
  });
  assert.equal(planProblem(plan(-90)), undefined);
  assert.equal(planProblem(plan(-1000001))?.code, "INVALID_VALUE");
});
test("custom descriptors are forbidden on a named ease; custom Scale requires three entries", () => {
  const context = planContext();
  for (const property of ["position", "scale"]) {
    const plan = {
      ...editPlan(context),
      operations: [
        {
          op: "setKeyframes",
          layer: { id: 431 },
          property,
          keys: [
            {
              frame: 0,
              value: [10, 20],
              ease: property === "scale" ? "custom" : "ease",
              incoming: [{ speed: 0, influence: 20 }],
              outgoing: [{ speed: 0, influence: 80 }]
            }
          ]
        }
      ]
    };
    assert.equal(planProblem(plan)?.code, "INVALID_VALUE");
  }
});
for (const side of ["incoming", "outgoing"] as const)
  test(
    "custom " +
      side +
      " nonzero speed requires a neighbor after this operation's complete value merge",
    () => {
      const context = planContext();
      const key = {
        frame: 15,
        value: 50,
        ease: "custom" as const,
        incoming: [{ speed: 0, influence: 20 }],
        outgoing: [{ speed: 0, influence: 80 }]
      };
      key[side][0]!.speed = 12;
      const custom: PlanOperation = {
        op: "setKeyframes",
        layer: { id: 431 },
        property: "opacity",
        keys: [key]
      };
      const neighbor: PlanOperation = {
        op: "setKeyframes",
        layer: { id: 431 },
        property: "opacity",
        keys: [{ frame: side === "incoming" ? 0 : 30, value: 100, ease: "linear" }]
      };
      assert.equal(validatePlan(editPlan(context, [custom]), context)?.code, "INVALID_VALUE");
      assert.equal(
        validatePlan(editPlan(context, [custom, neighbor]), context)?.operationIndex,
        0,
        "later operations do not count as current neighbors"
      );
      assert.equal(validatePlan(editPlan(context, [neighbor, custom]), context), undefined);
      const removal: PlanOperation = {
        op: "removeKeyframes",
        layer: { id: 431 },
        property: "opacity",
        frames: [side === "incoming" ? 0 : 30]
      };
      const issue = validatePlan(editPlan(context, [neighbor, removal, custom]), context);
      assert.equal(issue?.code, "INVALID_VALUE");
      assert.equal(issue?.operationIndex, 2);
      if (neighbor.op !== "setKeyframes" || custom.op !== "setKeyframes") return;
      const keys = [...neighbor.keys, ...custom.keys].sort((a, b) => a.frame - b.frame);
      assert.equal(
        validatePlan(editPlan(context, [{ ...custom, keys }]), context),
        undefined,
        "all same-operation values exist before any easing is assigned"
      );
      context.layers[0]!.properties[4]!.keys = [
        { timeSeconds: (side === "incoming" ? 0 : 30) * context.comp.frameDuration, value: 100 }
      ];
      assert.equal(
        validatePlan(editPlan(context, [custom]), context),
        undefined,
        "inspected keys also count as neighbors"
      );
    }
  );
test("custom zero speeds remain valid without neighbors; one nonzero Scale axis cannot be silently discarded", () => {
  const context = planContext();
  const key = {
    frame: 0,
    value: [50, 50] as [number, number],
    ease: "custom" as const,
    incoming: Array.from({ length: 3 }, () => ({ speed: 0, influence: 20 })),
    outgoing: Array.from({ length: 3 }, () => ({ speed: 0, influence: 80 }))
  };
  const op: PlanOperation = {
    op: "setKeyframes",
    layer: { id: 431 },
    property: "scale",
    keys: [key]
  };
  assert.equal(validatePlan(editPlan(context, [op]), context), undefined);
  key.outgoing[2]!.speed = 12;
  assert.equal(validatePlan(editPlan(context, [op]), context)?.code, "INVALID_VALUE");
});
for (const removed of [5, 15])
  test(
    "removing a neighbor cannot silently discard a previously requested custom speed at " + removed,
    () => {
      const context = planContext();
      const keys = [5, 15].map((frame) => ({
        frame,
        value: 50,
        ease: "custom" as const,
        incoming: [{ speed: frame === 5 ? 0 : 12, influence: 20 }],
        outgoing: [{ speed: frame === 15 ? 0 : 7, influence: 80 }]
      }));
      const write: PlanOperation = {
        op: "setKeyframes",
        layer: { id: 431 },
        property: "opacity",
        keys
      };
      const remove: PlanOperation = {
        op: "removeKeyframes",
        layer: { id: 431 },
        property: "opacity",
        frames: [removed]
      };
      const issue = validatePlan(editPlan(context, [write, remove]), context);
      assert.equal(issue?.code, "INVALID_VALUE");
      assert.equal(issue?.operationIndex, 1);
      const survivor = keys.find((key) => key.frame !== removed)!;
      const reset: PlanOperation = {
        ...write,
        keys: [
          {
            ...survivor,
            incoming: [{ speed: 0, influence: 20 }],
            outgoing: [{ speed: 0, influence: 80 }]
          }
        ]
      };
      assert.equal(
        validatePlan(editPlan(context, [write, reset, remove]), context),
        undefined,
        "explicitly zero the now-unused side before removing its neighbor"
      );
    }
  );
test("published schema distinguishes complete custom keys from named easing and nonempty patches", () => {
  const operations = EDIT_PLAN_SCHEMA.properties.operations as {
    items: { oneOf: { properties: Record<string, unknown> }[] };
  };
  const variants = operations.items.oneOf;
  const byOp = (name: string) =>
    variants.find((entry) => (entry.properties.op as { const: string }).const === name)!;
  const keys = byOp("setKeyframes").properties.keys as {
    items: { oneOf: { required: string[]; properties: Record<string, unknown> }[] };
  };
  assert.deepEqual(keys.items.oneOf[1]!.required, [
    "frame",
    "value",
    "ease",
    "incoming",
    "outgoing"
  ]);
  assert.deepEqual(keys.items.oneOf[1]!.properties.ease, { const: "custom" });
  assert.equal(
    (byOp("setTextStyle").properties.style as { minProperties: number }).minProperties,
    1
  );
});
