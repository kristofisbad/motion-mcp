import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  DETAIL_OPERATIONS,
  EDIT_PLAN_SCHEMA,
  TEXT_DOCUMENT_PATH,
  batchProblem,
  contextProblem,
  planProblem,
  type BatchOperation,
  type EditPlan,
  type HostBatch,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { editPlan, planContext, title } from "../../fixtures/plans";

const NEW_OPS = [
  "addTextAnimator",
  "removeTextAnimator",
  "setTextAnimatorSelector",
  "setTextKeys",
  "setTextRangeStyle"
] as const;

const context = planContext();
function plan(operations: PlanOperation[]): EditPlan {
  return editPlan(context, operations);
}
function problemOf(operations: PlanOperation[]) {
  return planProblem(plan(operations));
}
function batchOf(operations: PlanOperation[]): HostBatch {
  return compilePlan(plan(operations), context).batch;
}
function operationsOf(operations: PlanOperation[]): BatchOperation[] {
  return batchOf(operations).operations;
}

test("D28 detail operations are registered as one block in DETAIL_OPERATIONS and in the schema", () => {
  for (const op of NEW_OPS) assert.ok(DETAIL_OPERATIONS.includes(op), op);
  const schemaOps = new Set(
    (EDIT_PLAN_SCHEMA.properties.operations as { items: { oneOf: unknown[] } }).items.oneOf.map(
      (item) => (item as { properties: { op: { const: string } } }).properties.op.const
    )
  );
  for (const op of NEW_OPS) assert.ok(schemaOps.has(op), op);
  // Appended as one block after D27's ops; later items (D30) follow it.
  const first = DETAIL_OPERATIONS.indexOf(NEW_OPS[0]!);
  assert.deepEqual(DETAIL_OPERATIONS.slice(first, first + NEW_OPS.length), [...NEW_OPS]);
});

test("a full D28 text plan validates and compiles to the batch", () => {
  const operations = operationsOf([
    title,
    {
      op: "createText",
      ref: "box",
      text: "BOXED",
      style: {
        font: "ArialMT",
        size: 60,
        fill: "#FFFFFF",
        leading: 72,
        allCaps: true,
        strokeColor: "#FF0000",
        strokeWidth: 3,
        strokeOverFill: true
      },
      position: [400, 300],
      box: { width: 500, height: 200 }
    },
    {
      op: "addTextAnimator",
      layer: { ref: "title" },
      ref: "type",
      name: "Typewriter",
      properties: { opacity: 0 },
      selector: {
        basedOn: "characters",
        shape: "square",
        start: 0,
        end: 100,
        offset: [
          { frame: 0, value: 100, ease: "linear" },
          { frame: 30, value: 0, ease: "easeIn" }
        ]
      }
    },
    {
      op: "setTextAnimatorSelector",
      layer: { ref: "title" },
      animator: { ref: "type" },
      patch: { shape: "rampUp", end: 80 }
    },
    {
      op: "setTextKeys",
      layer: { ref: "title" },
      keys: [
        { frame: 0, text: "ONE" },
        { frame: 10, text: "TWO" }
      ]
    },
    {
      op: "setTextStyle",
      layer: { ref: "box" },
      style: { baselineShift: 4, smallCaps: true, applyStroke: false }
    },
    {
      op: "setTextRangeStyle",
      layer: { ref: "box" },
      start: 0,
      length: 2,
      style: { fill: "#00FF00", tracking: 20 }
    },
    { op: "removeTextAnimator", layer: { ref: "title" }, animator: { ref: "type" } }
  ]);
  assert.equal(validatePlan(plan([title]), context), undefined);
  // createText compiles box and the extended style with Rgb colors.
  const createBox = operations[1] as Extract<BatchOperation, { op: "createText" }>;
  assert.deepEqual(createBox.box, { width: 500, height: 200 });
  assert.deepEqual(createBox.style.strokeColor, [1, 0, 0]);
  assert.equal(createBox.style.leading, 72);
  assert.equal(createBox.style.allCaps, true);
  // addTextAnimator keeps properties and converts selector key eases.
  const add = operations[2] as Extract<BatchOperation, { op: "addTextAnimator" }>;
  assert.equal(add.ref, "type");
  assert.equal(add.name, "Typewriter");
  assert.deepEqual(add.properties, { opacity: 0 });
  const offset = (add.selector as { offset: { value: number; ease: string }[] }).offset;
  assert.equal(offset[0]!.ease, "linear");
  assert.equal(offset[1]!.ease, "easeIn");
  // setTextAnimatorSelector defaults selector to 1.
  const sel = operations[3] as Extract<BatchOperation, { op: "setTextAnimatorSelector" }>;
  assert.equal(sel.selector, 1);
  assert.deepEqual(sel.patch, { shape: "rampUp", end: 80 });
  // setTextKeys passes plain {frame, text} keys.
  const keys = operations[4] as Extract<BatchOperation, { op: "setTextKeys" }>;
  assert.deepEqual(keys.keys, [
    { frame: 0, text: "ONE" },
    { frame: 10, text: "TWO" }
  ]);
  // setTextStyle keeps the extension fields.
  const style = operations[5] as Extract<BatchOperation, { op: "setTextStyle" }>;
  assert.equal(style.style.baselineShift, 4);
  assert.equal(style.style.applyStroke, false);
  // setTextRangeStyle converts the 0-based plan start to a 1-based batch index.
  const range = operations[6] as Extract<BatchOperation, { op: "setTextRangeStyle" }>;
  assert.equal(range.start, 1);
  assert.equal(range.length, 2);
  assert.deepEqual(range.style.fill, [0, 1, 0]);
  // removeTextAnimator passes the animator ref through.
  const remove = operations[7] as Extract<BatchOperation, { op: "removeTextAnimator" }>;
  assert.deepEqual(remove.animator, { ref: "type" });
  assert.equal(batchProblem(batchOf([title])), undefined);
});

test("planProblem refuses malformed D28 operations at the right index", () => {
  const bad: [string, string, PlanOperation][] = [
    [
      "empty animator properties",
      "INVALID_VALUE",
      { op: "addTextAnimator", layer: { ref: "title" }, properties: {} }
    ],
    [
      "unknown animator property",
      "INVALID_VALUE",
      { op: "addTextAnimator", layer: { ref: "title" }, properties: { skew: 5 } as never }
    ],
    [
      "bad animator fill color",
      "INVALID_VALUE",
      { op: "addTextAnimator", layer: { ref: "title" }, properties: { fillColor: "red" } }
    ],
    [
      "bad selector basedOn",
      "INVALID_VALUE",
      {
        op: "addTextAnimator",
        layer: { ref: "title" },
        properties: { opacity: 0 },
        selector: { basedOn: "glyphs" as never }
      }
    ],
    [
      "descending selector keys",
      "INVALID_VALUE",
      {
        op: "addTextAnimator",
        layer: { ref: "title" },
        properties: { opacity: 0 },
        selector: {
          start: [
            { frame: 10, value: 0 },
            { frame: 5, value: 1 }
          ]
        }
      }
    ],
    [
      "unknown op field",
      "VALIDATION_FAILED",
      {
        op: "addTextAnimator",
        layer: { ref: "title" },
        properties: { opacity: 0 },
        extra: 1
      } as unknown as PlanOperation
    ],
    [
      "bad animator target",
      "INVALID_VALUE",
      { op: "removeTextAnimator", layer: { ref: "title" }, animator: { nope: 1 } as never }
    ],
    [
      "empty selector patch",
      "INVALID_VALUE",
      { op: "setTextAnimatorSelector", layer: { ref: "title" }, animator: { index: 1 }, patch: {} }
    ],
    ["empty text keys", "INVALID_VALUE", { op: "setTextKeys", layer: { ref: "title" }, keys: [] }],
    [
      "descending text keys",
      "INVALID_VALUE",
      {
        op: "setTextKeys",
        layer: { ref: "title" },
        keys: [
          { frame: 9, text: "b" },
          { frame: 2, text: "a" }
        ]
      }
    ],
    [
      "bad range length",
      "INVALID_VALUE",
      {
        op: "setTextRangeStyle",
        layer: { ref: "title" },
        start: 0,
        length: 0,
        style: { fill: "#FFFFFF" }
      }
    ],
    [
      "range style refuses font",
      "INVALID_VALUE",
      {
        op: "setTextRangeStyle",
        layer: { ref: "title" },
        start: 0,
        length: 1,
        style: { font: "ArialMT" }
      }
    ],
    ["bad box", "INVALID_VALUE", { ...title, box: { width: 0, height: 10 } }],
    [
      "bad leading",
      "INVALID_VALUE",
      { op: "setTextStyle", layer: { ref: "title" }, style: { leading: -1 } }
    ],
    [
      "bad stroke width",
      "INVALID_VALUE",
      { op: "setTextStyle", layer: { ref: "title" }, style: { strokeWidth: 2000 } }
    ]
  ];
  for (const [label, code, op] of bad) {
    const issue = problemOf([title, op]);
    assert.ok(issue, label);
    assert.equal(issue!.operationIndex, 1, label);
    assert.equal(issue!.code, code, label + ": " + issue!.message);
  }
});

test("validator enforces D28 rules in plan order", () => {
  // Animator ops on a non-text layer refuse UNSUPPORTED.
  const shapeCtx = planContext();
  shapeCtx.layers[0]!.type = "shape";
  shapeCtx.layers[0]!.vectors = { complete: true, items: [] };
  shapeCtx.layers[0]!.textAnimators = null;
  assert.equal(
    validatePlan(
      editPlan(shapeCtx, [
        { op: "addTextAnimator", layer: { id: 431 }, properties: { opacity: 0 } }
      ]),
      shapeCtx
    )?.code,
    "UNSUPPORTED"
  );
  // addTextAnimator then remove twice: the second remove refuses.
  assert.equal(
    validatePlan(
      editPlan(context, [
        { op: "addTextAnimator", layer: { id: 431 }, ref: "a", properties: { opacity: 0 } },
        { op: "removeTextAnimator", layer: { id: 431 }, animator: { ref: "a" } },
        { op: "removeTextAnimator", layer: { id: 431 }, animator: { ref: "a" } }
      ]),
      context
    )?.code,
    "PROPERTY_NOT_FOUND"
  );
  // Animator refs are layer-bound.
  assert.equal(
    validatePlan(
      editPlan(context, [
        { op: "addTextAnimator", layer: { id: 431 }, ref: "a", properties: { opacity: 0 } },
        title,
        { op: "removeTextAnimator", layer: { ref: "title" }, animator: { ref: "a" } }
      ]),
      context
    )?.code,
    "VALIDATION_FAILED"
  );
  // setTextKeys marks Source Text keyed: a later static setText refuses.
  assert.equal(
    validatePlan(
      editPlan(context, [
        {
          op: "setTextKeys",
          layer: { id: 431 },
          keys: [
            { frame: 0, text: "A" },
            { frame: 5, text: "B" }
          ]
        },
        { op: "setText", layer: { id: 431 }, text: "C" }
      ]),
      context
    )?.code,
    "INVALID_VALUE"
  );
  // setText before setTextKeys is fine.
  assert.equal(
    validatePlan(
      editPlan(context, [
        { op: "setText", layer: { id: 431 }, text: "C" },
        { op: "setTextKeys", layer: { id: 431 }, keys: [{ frame: 0, text: "A" }] }
      ]),
      context
    ),
    undefined
  );
  // Key retiming conflicts with setTextKeys on the same layer.
  assert.equal(
    validatePlan(
      editPlan(context, [
        { op: "setTextKeys", layer: { id: 431 }, keys: [{ frame: 0, text: "A" }] },
        { op: "offsetKeys", layer: { id: 431 }, frames: 2 }
      ]),
      context
    )?.code,
    "VALIDATION_FAILED"
  );
  // setTextAnimatorSelector past the selector count refuses.
  assert.equal(
    validatePlan(
      editPlan(context, [
        { op: "addTextAnimator", layer: { id: 431 }, ref: "a", properties: { opacity: 0 } },
        {
          op: "setTextAnimatorSelector",
          layer: { id: 431 },
          animator: { ref: "a" },
          selector: 2,
          patch: { start: 10 }
        }
      ]),
      context
    )?.code,
    "PROPERTY_NOT_FOUND"
  );
  // Expression-driven Source Text refuses setTextKeys and range styles.
  const exprCtx = planContext();
  const source = exprCtx.layers[0]!.properties.find(
    (entry) => entry.path.join("/") === TEXT_DOCUMENT_PATH.join("/")
  )!;
  source.expressionEnabled = true;
  assert.equal(
    validatePlan(
      editPlan(exprCtx, [
        { op: "setTextKeys", layer: { id: 431 }, keys: [{ frame: 0, text: "A" }] }
      ]),
      exprCtx
    )?.code,
    "UNSUPPORTED"
  );
  assert.equal(
    validatePlan(
      editPlan(exprCtx, [
        {
          op: "setTextRangeStyle",
          layer: { id: 431 },
          start: 0,
          length: 1,
          style: { fill: "#FFFFFF" }
        }
      ]),
      exprCtx
    )?.code,
    "UNSUPPORTED"
  );
  // A valid full pass returns no error.
  assert.equal(
    validatePlan(
      editPlan(context, [
        title,
        {
          op: "addTextAnimator",
          layer: { ref: "title" },
          ref: "tw",
          properties: { opacity: 0, position: [0, -40] },
          selector: {
            basedOn: "characters",
            offset: [
              { frame: 0, value: 100 },
              { frame: 20, value: 0, ease: "easeOut" }
            ]
          }
        },
        {
          op: "setTextAnimatorSelector",
          layer: { ref: "title" },
          animator: { ref: "tw" },
          patch: { shape: "triangle", end: 90 }
        }
      ]),
      context
    ),
    undefined
  );
});

test("batchProblem enforces animator ref rules and the added-animator budget", () => {
  const base = batchOf([title]);
  const add = (ref: string | null) =>
    ({
      op: "addTextAnimator",
      layer: { ref: "title" },
      ref,
      name: null,
      properties: { opacity: 0 },
      selector: null
    }) as BatchOperation;
  // Duplicate animator refs refuse at the batch level.
  const dupIssue = batchProblem({
    ...base,
    operations: [...base.operations, add("a"), add("a")]
  } as HostBatch);
  assert.equal(dupIssue?.code, "VALIDATION_FAILED");
  assert.match(dupIssue!.message, /Duplicate text animator reference/);
  // Inspected index targets require an inspected layer id.
  const crossIssue = batchProblem({
    ...base,
    operations: [
      ...base.operations,
      {
        op: "removeTextAnimator",
        layer: { ref: "title" },
        animator: { index: 1 }
      } as BatchOperation
    ]
  } as HostBatch);
  assert.equal(crossIssue?.code, "VALIDATION_FAILED");
  // Budget: textAnimatorsAdded + 1 animators refuse LIMIT_EXCEEDED at compile
  // time and at the raw batch level.
  const ops: PlanOperation[] = [title];
  for (let i = 0; i < BATCH_CONTRACT.limits.textAnimatorsAdded + 1; i += 1)
    ops.push({ op: "addTextAnimator", layer: { ref: "title" }, properties: { opacity: i } });
  assert.throws(
    () => batchOf(ops),
    (error: unknown) => {
      assert.equal((error as { detail?: { code?: string } }).detail?.code, "LIMIT_EXCEEDED");
      return true;
    }
  );
  const overBudget = {
    ...base,
    operations: [
      ...base.operations,
      ...Array.from({ length: BATCH_CONTRACT.limits.textAnimatorsAdded + 1 }, () => add(null))
    ]
  } as HostBatch;
  assert.equal(batchProblem(overBudget)?.code, "LIMIT_EXCEEDED");
});

test("createText without box compiles to box null and validates", () => {
  const create = operationsOf([title])[0] as Extract<BatchOperation, { op: "createText" }>;
  assert.equal(create.box, null);
  assert.equal(batchProblem(batchOf([title])), undefined);
});

test("setTextStyle extension fields compile colors and validate", () => {
  const setStyle: PlanOperation = {
    op: "setTextStyle",
    layer: { ref: "title" },
    style: {
      leading: 1.5,
      allCaps: true,
      smallCaps: false,
      baselineShift: -2,
      applyStroke: true,
      strokeColor: "#101010",
      strokeWidth: 2.5,
      strokeOverFill: true
    }
  };
  const operations = operationsOf([title, setStyle]);
  const style = (operations[1] as Extract<BatchOperation, { op: "setTextStyle" }>).style;
  assert.deepEqual(style.strokeColor, [16 / 255, 16 / 255, 16 / 255]);
  assert.equal(style.leading, 1.5);
  assert.equal(style.allCaps, true);
  assert.equal(batchProblem(batchOf([title, setStyle])), undefined);
});

// A rig's Expression or Wiggly selector has no percent Start/End/Offset; the
// host reads each as an absent state. Such a comp must still be editable
// (a real comp with one was refused as a whole), and the selector itself is
// refused by name instead of failing in AE.
test("non-Range text selectors keep the comp editable and refuse selector edits", () => {
  const absent = { value: null, keyed: false, expressionEnabled: false };
  const range = (value: number) => ({ value, keyed: false, expressionEnabled: false });
  const ctx = planContext();
  ctx.layers[0]!.textAnimators = {
    complete: true,
    items: [
      {
        index: 1,
        name: "Rig",
        properties: { opacity: { value: 0, keyed: false, expressionEnabled: false } },
        selectors: [
          {
            index: 1,
            basedOn: "characters",
            units: "percentage",
            shape: "square",
            start: range(0),
            end: range(100),
            offset: range(0)
          },
          {
            index: 2,
            basedOn: "words",
            units: null,
            shape: null,
            start: absent,
            end: absent,
            offset: absent
          }
        ]
      }
    ]
  };
  assert.equal(contextProblem(ctx), undefined);
  const edit = (selector: number) =>
    validatePlan(
      editPlan(ctx, [
        {
          op: "setTextAnimatorSelector",
          layer: { id: 431 },
          animator: { index: 1 },
          selector,
          patch: { end: 50 }
        }
      ]),
      ctx
    );
  assert.equal(edit(1), undefined);
  const refused = edit(2);
  assert.equal(refused?.code, "UNSUPPORTED");
  assert.match(refused!.message, /Expression or Wiggly/);
  // Other edits on the layer still validate.
  assert.equal(
    validatePlan(editPlan(ctx, [{ op: "setText", layer: { id: 431 }, text: "OK" }]), ctx),
    undefined
  );
  // A half-absent selector is still malformed, and the refusal names the layer and part.
  const broken = structuredClone(ctx);
  broken.layers[0]!.textAnimators!.items[0]!.selectors[1]!.start = range(5);
  const problem = contextProblem(broken);
  assert.equal(problem?.code, "PROTOCOL_MISMATCH");
  assert.match(problem!.message, /layer 431: text animators failed the inspection check/);
});

test("setTextKeys schema pattern matches setText (rejects NUL, allows backslash/u/0)", () => {
  const ops = (EDIT_PLAN_SCHEMA.properties.operations as { items: { oneOf: unknown[] } }).items
    .oneOf;
  const setTextKeys = ops.find(
    (item) =>
      (item as { properties: { op: { const: string } } }).properties.op.const === "setTextKeys"
  ) as {
    properties: { keys: { items: { properties: { text: { pattern: string } } } } };
  };
  const pattern = new RegExp(setTextKeys.properties.keys.items.properties.text.pattern);
  assert.equal(pattern.test("user 0 \\ path"), true);
  assert.equal(pattern.test("bad\u0000text"), false);
});

test("a keyed or driven selector field never blocks the other two", () => {
  const animated = planContext();
  const text = animated.layers[0]!;
  const flat = { value: 0, keyed: false, expressionEnabled: false };
  text.textAnimators = {
    complete: true,
    items: [
      {
        index: 1,
        name: "Reveal",
        properties: {},
        selectors: [
          {
            index: 1,
            basedOn: "characters",
            units: "percentage",
            shape: "square",
            start: { value: 0, keyed: true, keys: 2, expressionEnabled: false },
            end: flat,
            offset: { ...flat, expressionEnabled: true }
          }
        ]
      }
    ]
  };
  assert.equal(contextProblem(animated), undefined);
  const patch = (fields: Record<string, unknown>) =>
    validatePlan(
      editPlan(animated, [
        {
          op: "setTextAnimatorSelector",
          layer: { id: text.id },
          animator: { index: 1 },
          patch: fields
        } as PlanOperation
      ]),
      animated
    )?.code;
  assert.equal(patch({ end: 90 }), undefined);
  assert.equal(patch({ shape: "triangle" }), undefined);
  assert.equal(patch({ start: 10 }), "INVALID_VALUE");
  assert.equal(patch({ offset: 10 }), "UNSUPPORTED");
});
