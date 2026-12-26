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
  type HostResult,
  type LayerState,
  type PlanContext,
  type PlanOperation,
  type VectorItemState
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { editPlan, planContext } from "../../fixtures/plans";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

const S = BATCH_CONTRACT.shapes;
const paint = (
  value: number | number[],
  keyed = false,
  expressionEnabled = false,
  keys?: number
) => ({
  value,
  keyed,
  ...(keys === undefined ? {} : { keys }),
  expressionEnabled
});

function shapeTextContext(
  vectors: LayerState["vectors"] = {
    complete: true,
    items: [
      { path: [1], matchName: S.group },
      { path: [1, 1], matchName: S.rect, roundness: paint(12) },
      { path: [1, 2], matchName: S.fill, color: paint([1, 0, 0]), opacity: paint(100) },
      {
        path: [1, 3],
        matchName: S.stroke,
        color: paint([1, 1, 1]),
        opacity: paint(100),
        width: paint(4),
        lineCap: { value: "butt", keyed: false, expressionEnabled: false },
        lineJoin: { value: "miter", keyed: false, expressionEnabled: false },
        miterLimit: { value: 4, keyed: false, expressionEnabled: false },
        dashes: null
      },
      {
        path: [1, 4],
        matchName: S.trimPaths,
        start: paint(0),
        end: paint(50, true, false, 2),
        offset: paint(0, false, true)
      }
    ]
  }
): PlanContext {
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

const userText = { id: 431 };
const userShape = { id: 500 };

for (const [label, op, code] of [
  [
    "createText tracking below min",
    {
      op: "createText",
      ref: "t1",
      text: "A",
      style: { font: "ArialMT", size: 40, fill: "#FFFFFF", tracking: -1001 },
      position: [100, 100]
    },
    "INVALID_VALUE"
  ],
  [
    "createText tracking above max",
    {
      op: "createText",
      ref: "t1",
      text: "A",
      style: { font: "ArialMT", size: 40, fill: "#FFFFFF", tracking: 10001 },
      position: [100, 100]
    },
    "INVALID_VALUE"
  ],
  [
    "createText invalid justify",
    {
      op: "createText",
      ref: "t1",
      text: "A",
      style: { font: "ArialMT", size: 40, fill: "#FFFFFF", justify: "full" },
      position: [100, 100]
    },
    "INVALID_VALUE"
  ],
  [
    "setTextStyle invalid tracking",
    { op: "setTextStyle", layer: userText, style: { tracking: 20000 } },
    "INVALID_VALUE"
  ],
  [
    "setTextStyle invalid justify",
    { op: "setTextStyle", layer: userText, style: { justify: "justified" } },
    "INVALID_VALUE"
  ],
  [
    "createShape rect negative roundness",
    {
      op: "createShape",
      ref: "r1",
      shape: "rect",
      size: [100, 100],
      roundness: -1,
      fill: "#FFFFFF",
      position: [100, 100]
    },
    "INVALID_VALUE"
  ],
  [
    "createShape ellipse rejects roundness",
    {
      op: "createShape",
      ref: "e1",
      shape: "ellipse",
      size: [100, 100],
      roundness: 10,
      fill: "#FFFFFF",
      position: [100, 100]
    },
    "VALIDATION_FAILED"
  ],
  [
    "setFill rejects both color and colorKeys",
    {
      op: "setFill",
      layer: userShape,
      vector: [1, 2],
      fill: { color: "#FFFFFF", colorKeys: [{ frame: 0, value: "#000000", ease: "linear" }] }
    },
    "INVALID_VALUE"
  ],
  [
    "setFill rejects empty colorKeys",
    { op: "setFill", layer: userShape, vector: [1, 2], fill: { colorKeys: [] } },
    "INVALID_VALUE"
  ],
  [
    "setFill rejects duplicate frame in colorKeys",
    {
      op: "setFill",
      layer: userShape,
      vector: [1, 2],
      fill: {
        colorKeys: [
          { frame: 5, value: "#000000", ease: "linear" },
          { frame: 5, value: "#FFFFFF", ease: "linear" }
        ]
      }
    },
    "INVALID_VALUE"
  ],
  [
    "setTrimPaths rejects empty trim",
    { op: "setTrimPaths", layer: userShape, vector: [1, 4], trim: {} },
    "INVALID_VALUE"
  ],
  [
    "setTrimPaths rejects start > 100",
    { op: "setTrimPaths", layer: userShape, vector: [1, 4], trim: { start: 101 } },
    "INVALID_VALUE"
  ],
  [
    "setTrimPaths rejects end < 0",
    { op: "setTrimPaths", layer: userShape, vector: [1, 4], trim: { end: -1 } },
    "INVALID_VALUE"
  ],
  [
    "setTrimPaths rejects offset > 360000",
    { op: "setTrimPaths", layer: userShape, vector: [1, 4], trim: { offset: 360001 } },
    "INVALID_VALUE"
  ],
  [
    "setTrimPaths rejects unsorted keys",
    {
      op: "setTrimPaths",
      layer: userShape,
      vector: [1, 4],
      trim: {
        end: [
          { frame: 10, value: 100, ease: "linear" },
          { frame: 5, value: 0, ease: "linear" }
        ]
      }
    },
    "INVALID_VALUE"
  ]
] as [string, unknown, string][]) {
  test("structural validation refuses " + label, () => {
    const context = shapeTextContext();
    const issue = planProblem(editPlan(context, [op as PlanOperation]));
    assert.equal(issue?.code, code);
  });
}

for (const [label, op, code] of [
  [
    "setRoundness on missing vector",
    { op: "setRoundness", layer: userShape, vector: [1, 9], roundness: 10 },
    "PROPERTY_NOT_FOUND"
  ],
  [
    "setRoundness on non-rect vector",
    { op: "setRoundness", layer: userShape, vector: [1, 2], roundness: 10 },
    "INVALID_VALUE"
  ],
  [
    "setRoundness on text layer",
    { op: "setRoundness", layer: userText, vector: [1, 1], roundness: 10 },
    "UNSUPPORTED"
  ],
  [
    "setTrimPaths static on keyed end",
    { op: "setTrimPaths", layer: userShape, vector: [1, 4], trim: { end: 50 } },
    "INVALID_VALUE"
  ],
  [
    "setTrimPaths on expression offset",
    { op: "setTrimPaths", layer: userShape, vector: [1, 4], trim: { offset: 10 } },
    "UNSUPPORTED"
  ],
  [
    "setTrimPaths on non-trim item",
    { op: "setTrimPaths", layer: userShape, vector: [1, 2], trim: { start: 0 } },
    "INVALID_VALUE"
  ],
  [
    "setTrimPaths add past group end",
    { op: "setTrimPaths", layer: userShape, group: [1], index: 6, trim: { start: 0 } },
    "INVALID_VALUE"
  ],
  [
    "setTrimPaths key frame outside comp",
    {
      op: "setTrimPaths",
      layer: userShape,
      vector: [1, 4],
      trim: { start: [{ frame: 999, value: 100, ease: "linear" }] }
    },
    "INVALID_VALUE"
  ],
  [
    "setFill colorKeys frame outside comp",
    {
      op: "setFill",
      layer: userShape,
      vector: [1, 2],
      fill: { colorKeys: [{ frame: 999, value: "#FF0000", ease: "linear" }] }
    },
    "INVALID_VALUE"
  ],
  [
    "keyRetimeConflict with keyed colorKeys",
    [
      { op: "offsetKeys", layer: userShape, frames: 2 },
      {
        op: "setFill",
        layer: userShape,
        vector: [1, 2],
        fill: { colorKeys: [{ frame: 0, value: "#FF0000", ease: "linear" }] }
      }
    ],
    "VALIDATION_FAILED"
  ],
  [
    "keyRetimeConflict with keyed trim",
    [
      { op: "offsetKeys", layer: userShape, frames: 2 },
      {
        op: "setTrimPaths",
        layer: userShape,
        vector: [1, 4],
        trim: { start: [{ frame: 0, value: 0, ease: "linear" }] }
      }
    ],
    "VALIDATION_FAILED"
  ]
] as [string, unknown, string][]) {
  test("semantic validation refuses " + label, () => {
    const context = shapeTextContext();
    const ops = Array.isArray(op) ? op : [op];
    const issue = validatePlan(editPlan(context, ops as PlanOperation[]), context);
    assert.equal(issue?.code, code);
  });
}

test("semantic validation updates keyed state and allows static paint alongside retime", () => {
  const context = shapeTextContext();
  assert.equal(
    validatePlan(
      editPlan(context, [
        { op: "offsetKeys", layer: userShape, frames: 2 },
        { op: "setFill", layer: userShape, vector: [1, 2], fill: { color: "#112233" } },
        { op: "setRoundness", layer: userShape, vector: [1, 1], roundness: 20 },
        { op: "setTrimPaths", layer: userShape, vector: [1, 4], trim: { start: 10 } }
      ]),
      context
    ),
    undefined
  );
  // Keying color makes a subsequent static color write fail.
  const keyedThenStatic = validatePlan(
    editPlan(context, [
      {
        op: "setFill",
        layer: userShape,
        vector: [1, 2],
        fill: { colorKeys: [{ frame: 0, value: "#112233", ease: "linear" }] }
      },
      { op: "setFill", layer: userShape, vector: [1, 2], fill: { color: "#445566" } }
    ]),
    context
  );
  assert.equal(keyedThenStatic?.code, "INVALID_VALUE");
});

test("compilePlan and schema include Stage 14-1 operations and fields", () => {
  const context = shapeTextContext();
  const plan = editPlan(context, [
    {
      op: "createText",
      ref: "t1",
      text: "HELLO",
      style: { font: "ArialMT", size: 64, fill: "#FFFFFF", tracking: 50, justify: "center" },
      position: [960, 540]
    },
    { op: "setTextStyle", layer: { ref: "t1" }, style: { tracking: 120, justify: "right" } },
    {
      op: "createShape",
      ref: "box",
      shape: "rect",
      size: [300, 120],
      roundness: 24,
      fill: "#FF0000",
      position: [960, 540]
    },
    { op: "setRoundness", layer: { ref: "box" }, vector: [1, 1], roundness: 36 },
    {
      op: "setFill",
      layer: { ref: "box" },
      vector: [1, 2],
      fill: {
        colorKeys: [
          { frame: 0, value: "#FF0000", ease: "easeOut" },
          { frame: 10, value: "#00FF00", ease: "easeIn" }
        ]
      }
    },
    {
      op: "setTrimPaths",
      layer: { ref: "box" },
      group: [1],
      index: 3,
      trim: {
        start: 0,
        end: [
          { frame: 0, value: 0, ease: "easeOut" },
          { frame: 15, value: 100, ease: "easeIn" }
        ],
        offset: 45
      }
    }
  ]);
  assert.equal(validatePlan(plan, context), undefined);
  const compiled = compilePlan(plan, context);
  assert.equal(compiled.batch.operations[5]!.op, "addTrimPaths");
  assert.equal(batchProblem(compiled.batch), undefined);
  assert.ok(JSON.stringify(EDIT_PLAN_SCHEMA).includes("setTrimPaths"));
  assert.ok(JSON.stringify(EDIT_PLAN_SCHEMA).includes("setRoundness"));
});

test("contextProblem and vectorsProblem accept keys count, roundness and trimPaths", () => {
  const context = shapeTextContext();
  assert.equal(contextProblem(context), undefined);
  assert.equal(
    vectorsProblem("shape", {
      complete: true,
      items: [{ path: [1], matchName: S.trimPaths } as VectorItemState]
    }),
    true
  );
});

test("ES3 host inspects and executes Stage 14-1 operations and preflight refusals", () => {
  const vm = createContext({
    app: undefined as unknown,
    CompItem: undefined as unknown,
    AVLayer: undefined as unknown,
    TextLayer: undefined as unknown,
    ShapeLayer: undefined as unknown,
    CameraLayer: undefined as unknown,
    LightLayer: undefined as unknown,
    FolderItem: undefined as unknown,
    FootageItem: undefined as unknown,
    SolidSource: undefined as unknown,
    PropertyType: undefined as unknown,
    PropertyValueType: undefined as unknown,
    KeyframeInterpolationType: undefined as unknown,
    BlendingMode: undefined as unknown,
    TrackMatteType: undefined as unknown,
    ParagraphJustification: undefined as unknown,
    Shape: undefined as unknown,
    KeyframeEase: undefined as unknown,
    File: undefined as unknown,
    ImportOptions: undefined as unknown,
    ImportAsType: undefined as unknown,
    MarkerValue: undefined as unknown
  });
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const call = (method: string, params: unknown = {}): HostResult => {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "st_native", method, params });
    const result = JSON.parse(
      runInContext("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")", vm) as string
    );
    assert.ok(validateHostResult(result));
    return result;
  };
  const rev = call("inspectComp").revision!;
  const context = shapeTextContext();
  const plan = editPlan(context, [
    {
      op: "createText",
      ref: "t1",
      text: "HELLO",
      style: { font: "ArialMT", size: 64, fill: "#FFFFFF", tracking: 40, justify: "center" },
      position: [960, 540]
    },
    { op: "setTextStyle", layer: { ref: "t1" }, style: { tracking: 80, justify: "right" } },
    {
      op: "createShape",
      ref: "box",
      shape: "rect",
      size: [300, 120],
      roundness: 24,
      fill: "#FF0000",
      position: [960, 540]
    },
    { op: "setRoundness", layer: { ref: "box" }, vector: [1, 1], roundness: 36 },
    {
      op: "setFill",
      layer: { ref: "box" },
      vector: [1, 2],
      fill: {
        colorKeys: [
          { frame: 0, value: "#FF0000", ease: "easeOut" },
          { frame: 10, value: "#00FF00", ease: "easeIn" }
        ]
      }
    },
    {
      op: "setTrimPaths",
      layer: { ref: "box" },
      group: [1],
      index: 3,
      trim: {
        start: 0,
        end: [
          { frame: 0, value: 0, ease: "easeOut" },
          { frame: 15, value: 100, ease: "easeIn" }
        ],
        offset: 45
      }
    }
  ]);
  const batch = compilePlan(plan, context).batch;
  batch.expectRevision = rev;
  const applied = call("applyBatch", { batch });
  assert.equal(applied.status, "ok", applied.error?.message);
  const createdRefs = (applied.data as { createdRefs: Record<string, number> }).createdRefs;
  const inspected = call("inspectLayers", { layerIds: [createdRefs.t1!, createdRefs.box!] })
    .data as unknown as {
    layers: {
      text?: { tracking: number; justify: string };
      vectors?: { items: VectorItemState[] };
    }[];
  };
  assert.equal(inspected.layers[0]!.text?.tracking, 80);
  assert.equal(inspected.layers[0]!.text?.justify, "right");
  assert.equal(inspected.layers[1]!.vectors?.items[1]?.roundness?.value, 36);
  assert.equal(inspected.layers[1]!.vectors?.items[2]?.color?.keyed, true);
  assert.equal(inspected.layers[1]!.vectors?.items[2]?.color?.keys, 2);
  assert.equal(inspected.layers[1]!.vectors?.items[3]?.start?.value, 0);
  assert.equal(inspected.layers[1]!.vectors?.items[3]?.end?.keyed, true);
  assert.equal(inspected.layers[1]!.vectors?.items[3]?.end?.keys, 2);
  assert.equal(inspected.layers[1]!.vectors?.items[3]?.offset?.value, 45);
});
