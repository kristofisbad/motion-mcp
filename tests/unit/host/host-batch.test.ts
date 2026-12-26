import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  batchProblem,
  validateHostResult,
  type BatchOperation,
  type HostBatch,
  type HostResult,
  type PropertyPath
} from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

const position: PropertyPath = ["ADBE Transform Group", "ADBE Position"];
const opacity: PropertyPath = ["ADBE Transform Group", "ADBE Opacity"];
const create: BatchOperation = {
  op: "createText",
  ref: "title",
  name: "Title",
  text: "Ünïcødé ✓ 日本",
  style: { font: "ArialMT", size: 120, fill: [1, 1, 1] },
  position: [960, 700],
  box: null
};
const slide: BatchOperation = {
  op: "setKeyframes",
  layer: { ref: "title" },
  path: position,
  keys: [
    { frame: 0, value: [960, 700], interpolation: "linear" },
    { frame: 15, value: [960, 500], interpolation: "hold" }
  ]
};
function fixture() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  function evaluate<T = unknown>(source: string): T {
    return runInContext(source, context) as T;
  }
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "req", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  function revision() {
    const result = call("inspectComp");
    assert.equal(result.status, "ok");
    return result.revision!;
  }
  function batch(
    operations: BatchOperation[] = [structuredClone(create), structuredClone(slide)]
  ): HostBatch {
    return {
      schemaVersion: 1,
      taskId: "test",
      summary: "Create title",
      compId: 12,
      expectRevision: revision(),
      operations
    };
  }
  function apply(value: unknown) {
    return call("applyBatch", { batch: value });
  }
  function events(): string[] {
    return JSON.parse(evaluate<string>("JSON.stringify(events)")) as string[];
  }
  return { context, evaluate, call, revision, batch, apply, events };
}
test("text, native IDs, Unicode and frame keys run inside exactly one balanced undo group", () => {
  const f = fixture(),
    batch = f.batch(),
    before = f.revision();
  const result = f.apply(batch);
  assert.equal(result.status, "ok");
  assert.equal(result.createdLayerIds.length, 1);
  assert.deepEqual(result.changedLayerIds, result.createdLayerIds);
  assert.notEqual(result.revision, before);
  assert.equal(f.events()[0], "begin");
  assert.equal(f.events().at(-1), "end");
  assert.equal(f.events().filter((e) => e === "begin").length, 1);
  assert.equal(f.evaluate("groupDepth"), 0);
  assert.equal(f.evaluate("allLayers[0].sourceText.value.text"), (create as { text: string }).text);
  assert.equal(f.evaluate("allLayers[0].sourceText.value.fontSize"), 120);
  assert.equal(
    f.evaluate("allLayers[0].comment"),
    "Native default comment\nAEMotionAgent:v1 task=test"
  );
  assert.equal(f.evaluate("allLayers[1].comment"), "Never change this");
  assert.equal(f.evaluate("user.selected"), true);
  assert.equal(f.evaluate("allLayers[0].selected"), false);
  const detail = f.call("inspectLayers", { compId: 12, layerIds: result.createdLayerIds });
  const data = detail.data as {
    layers: { properties: { path: string[]; keys: { frame: number; value: number[] }[] }[] }[];
  };
  const keys = data.layers[0]!.properties.find((p) => p.path[1] === "ADBE Position")!.keys as {
    timeSeconds: number;
    frame: number;
    value: number[];
    planEase: { ease: string } | null;
  }[];
  assert.deepEqual(
    keys.map(({ timeSeconds, frame, value }) => ({ timeSeconds, frame, value })),
    [
      { timeSeconds: 0, frame: 0, value: [960, 700] },
      { timeSeconds: 0.5, frame: 15, value: [960, 500] }
    ]
  );
  assert.deepEqual(keys[1]!.planEase, { ease: "hold" });
  assert.equal(f.evaluate("allLayers[0].transforms['ADBE Position'].keys[1].outgoing"), "hold");
});
for (const fps of [24, 30, 60, 24000 / 1001, 30000 / 1001])
  test("frame conversion uses real comp timing: " + fps, () => {
    const f = fixture();
    f.evaluate("comp.frameRate=" + fps + "; comp.frameDuration=1/comp.frameRate");
    assert.equal(f.apply(f.batch()).status, "ok");
    // AE reads fractional frame rates back rounded and the stub models this
    // with Math.fround, so the comp's real timing is the rounded rate; the
    // host multiplies frame * comp.frameDuration.
    assert.equal(
      f.evaluate("allLayers[0].transforms['ADBE Position'].keys[1].time"),
      15 * (1 / Math.fround(fps))
    );
  });
for (const shape of ["rect", "ellipse"] as const)
  test("verified " + shape + " geometry reacquires indexed-group wrappers", () => {
    const f = fixture();
    const result = f.apply(
      f.batch([
        {
          op: "createShape",
          ref: "shape",
          name: "Shape",
          shape,
          size: [300, 200],
          fill: [0, 0.5, 1],
          position: [300, 400]
        }
      ])
    );
    assert.equal(result.status, "ok");
    assert.match(
      f.evaluate<string>("allLayers[0].root.groups[0].children[0].name"),
      shape === "rect" ? /Rect$/ : /Ellipse$/
    );
    assert.equal(
      f.evaluate(
        "allLayers[0].root.groups[0].children[1].properties['ADBE Vector Fill Color'].value[1]"
      ),
      0.5
    );
  });
test("explicit user-layer writes preserve its comment, source and selection", () => {
  const f = fixture();
  const result = f.apply(
    f.batch([{ op: "setProperty", layer: { id: 431 }, path: opacity, value: 50 }])
  );
  assert.equal(result.status, "ok");
  assert.deepEqual(result.createdLayerIds, []);
  assert.deepEqual(result.changedLayerIds, [431]);
  assert.equal(f.evaluate("user.transforms['ADBE Opacity'].value"), 50);
  assert.equal(f.evaluate("user.comment"), "Never change this");
  assert.equal(f.evaluate("user.selected"), true);
});
test("merge/update keys preserve keys outside explicit removal frames; simulated preflight follows operation order", () => {
  const f = fixture();
  f.evaluate("user.transforms['ADBE Opacity'].keys=[{time:0,value:10},{time:1,value:80}]");
  const batch = f.batch([
    {
      op: "setKeyframes",
      layer: { id: 431 },
      path: opacity,
      keys: [
        { frame: 0, value: 20, interpolation: "linear" },
        { frame: 15, value: 50, interpolation: "linear" }
      ]
    },
    { op: "removeKeyframes", layer: { id: 431 }, path: opacity, frames: [0, 15] }
  ]);
  assert.equal(f.apply(batch).status, "ok");
  assert.equal(f.evaluate("user.transforms['ADBE Opacity'].numKeys"), 1);
  assert.equal(f.evaluate("user.transforms['ADBE Opacity'].keyValue(1)"), 80);
  assert.equal(
    f.apply(
      f.batch([
        { op: "removeKeyframes", layer: { id: 431 }, path: opacity, frames: [30] },
        { op: "setProperty", layer: { id: 431 }, path: opacity, value: 60 }
      ])
    ).status,
    "ok"
  );
});
for (const [setup, operation, code] of [
  ["", { op: "setProperty", layer: { id: 999 }, path: opacity, value: 50 }, "LAYER_NOT_FOUND"],
  [
    "user.containingComp={id:99}",
    { op: "setProperty", layer: { id: 431 }, path: opacity, value: 50 },
    "LAYER_NOT_FOUND"
  ],
  [
    "user.locked=true",
    { op: "setProperty", layer: { id: 431 }, path: opacity, value: 50 },
    "LAYER_LOCKED"
  ],
  [
    "",
    {
      op: "setProperty",
      layer: { id: 431 },
      path: ["ADBE Transform Group", "ADBE Rotate Y"],
      value: 50
    },
    "UNSUPPORTED"
  ],
  [
    "user.transforms['ADBE Position'].isSeparationLeader=true; user.transforms['ADBE Position'].dimensionsSeparated=true",
    { op: "setProperty", layer: { id: 431 }, path: position, value: [1, 2] },
    "UNSUPPORTED"
  ],
  [
    "user.transforms['ADBE Opacity'].expressionEnabled=true",
    { op: "setProperty", layer: { id: 431 }, path: opacity, value: 50 },
    "UNSUPPORTED"
  ],
  [
    "user.transforms['ADBE Opacity'].keys=[{time:0,value:0}]",
    { op: "setProperty", layer: { id: 431 }, path: opacity, value: 50 },
    "INVALID_VALUE"
  ],
  ["", { op: "removeKeyframes", layer: { id: 431 }, path: opacity, frames: [0] }, "INVALID_VALUE"],
  [
    "user.transforms['ADBE Opacity'].canVaryOverTime=false",
    {
      op: "setKeyframes",
      layer: { id: 431 },
      path: opacity,
      keys: [{ frame: 0, value: 50, interpolation: "linear" }]
    },
    "PROPERTY_NOT_ANIMATABLE"
  ],
  [
    "delete user.transforms['ADBE Opacity']",
    { op: "setProperty", layer: { id: 431 }, path: opacity, value: 50 },
    "PROPERTY_NOT_FOUND"
  ],
  [
    "user.transforms['ADBE Opacity'].value='bad'",
    { op: "setProperty", layer: { id: 431 }, path: opacity, value: 50 },
    "INVALID_VALUE"
  ],
  [
    "user.transforms['ADBE Opacity'].isSpatial=true; user.transforms['ADBE Opacity'].propertyValueType=PropertyValueType.TwoD_SPATIAL; user.transforms['ADBE Opacity'].keys=[{time:0,value:0}]; user.transforms['ADBE Opacity'].keyRoving=function(){return true;}",
    {
      op: "setKeyframes",
      layer: { id: 431 },
      path: opacity,
      keys: [{ frame: 0, value: 50, interpolation: "linear" }]
    },
    "UNSUPPORTED"
  ],
  ["", { ...create, style: { font: "Missing", size: 120, fill: [1, 1, 1] } }, "FONT_MISSING"],
  [
    "",
    {
      op: "setKeyframes",
      layer: { ref: "title" },
      path: position,
      keys: [{ frame: 60, value: [1, 2], interpolation: "linear" }]
    },
    "INVALID_VALUE"
  ]
] as const)
  test("full native preflight refuses " + code + " before earlier valid creation", () => {
    const f = fixture();
    f.evaluate(setup);
    const operations = [structuredClone(create), structuredClone(operation)] as BatchOperation[];
    if (operation.op === "createText")
      operations[1] = { ...operations[1], ref: "second" } as BatchOperation;
    const result = f.apply(f.batch(operations));
    assert.equal(result.error?.code, code);
    assert.equal(result.error?.operationIndex, 1);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("allLayers.length"), 1);
    assert.deepEqual(f.events(), []);
  });
for (const setup of [
  "app.project.revision++",
  "comp.frameDuration=1/60",
  "app.project=Object.assign({},app.project)"
])
  test("state fence refuses changed snapshot: " + setup, () => {
    const f = fixture(),
      batch = f.batch();
    f.evaluate(setup);
    assert.equal(f.apply(batch).error?.code, "STALE_STATE");
    assert.deepEqual(f.events(), []);
  });
test("D8: scrubbing or selecting after inspection keeps the plan fresh and the live selection", () => {
  const f = fixture(),
    batch = f.batch();
  f.evaluate("comp.time=0.5; user.selected=false");
  assert.equal(f.apply(batch).status, "ok");
  assert.equal(f.evaluate("user.selected"), false);
  assert.equal(f.evaluate("comp.time"), 0.5);
});
test("revision is stable across repeated read-only inspection, changes on mutation and host reload", () => {
  const f = fixture(),
    before = f.revision();
  assert.equal(f.revision(), before);
  assert.equal(f.call("inspectLayers", { layerIds: [] }).revision, before);
  const batch = f.batch();
  assert.equal(f.apply(batch).status, "ok");
  assert.equal(f.apply(batch).error?.code, "STALE_STATE");
  const current = f.revision();
  runInContext(hostSource(), f.context);
  assert.notEqual(f.revision(), current);
});
for (const setup of ["delete app.project.revision", "app.project.revision=NaN"])
  test("no weak revision fallback: " + setup, () => {
    const f = fixture();
    f.evaluate(setup);
    assert.equal(f.call("inspectComp").error?.code, "UNSUPPORTED");
    assert.deepEqual(f.events(), []);
  });
for (const label of [
  "create:text",
  "text:value",
  "position:value",
  "position:key",
  "position:interpolation",
  "end"
])
  test("forced " + label + " closes grouping, reports partial, never rolls back/replays", () => {
    const f = fixture(),
      batch = f.batch();
    f.evaluate("failAt=" + JSON.stringify(label));
    const result = f.apply(batch);
    assert.equal(result.status, "partial");
    assert.equal(result.error?.partialChanges, true);
    assert.equal(result.error?.code, "HOST_EXCEPTION");
    assert.equal(
      result.error?.operationIndex,
      label === "position:key" || label === "position:interpolation" ? 1 : label === "end" ? 1 : 0
    );
    assert.equal(f.events().filter((e) => e === "begin").length, 1);
    assert.equal(f.events().filter((e) => e === "end").length, 1);
    assert.equal(f.evaluate("groupDepth"), 0);
    if (label !== "create:text") {
      assert.equal(result.createdLayerIds.length, 1);
      assert.equal(f.evaluate("allLayers.length"), 2);
    }
    assert.match(result.error!.hint, /do not replay/);
    assert.ok(result.revision);
  });
for (const [after, status, index] of [
  [0, "error", 0],
  [1, "partial", 1]
] as const)
  test("a cancel marker stops the batch before operation " + index + " in one closed group", () => {
    const f = fixture(),
      batch = f.batch();
    // The marker appears after `after` operation boundaries were checked.
    f.evaluate(
      "var cancelChecks=0;Object.defineProperty(stubFiles,'/stub/temp/ae-motion-agent-cancel/req',{get:function(){cancelChecks++;return cancelChecks>" +
        after +
        "?{length:0}:undefined;}});"
    );
    const result = f.apply(batch);
    assert.equal(result.status, status);
    assert.equal(result.error?.code, "CANCELLED");
    assert.equal(result.error?.operationIndex, index);
    assert.equal(result.error?.partialChanges, index > 0);
    assert.equal((result.data as { completedOperations: number }).completedOperations, index);
    assert.equal(f.evaluate("allLayers.length"), 1 + index);
    assert.equal(f.evaluate("groupDepth"), 0);
  });
test("failure opening undo group reports no attempted mutation", () => {
  const f = fixture(),
    batch = f.batch();
  f.evaluate("failAt='begin'");
  const result = f.apply(batch);
  assert.equal(result.status, "error");
  assert.equal(result.error?.partialChanges, false);
  assert.equal(f.evaluate("allLayers.length"), 1);
  assert.deepEqual(f.events(), []);
});
for (const operation of [
  { op: "rawScript", code: "app.newProject()" },
  { ...create, ref: "constructor" },
  { ...create, extra: "code" },
  { ...create, style: { font: "ArialMT", size: NaN, fill: [1, 1, 1] } },
  { op: "setProperty", layer: { id: 431 }, path: ["ADBE Transform Group", "Wrong"], value: 50 },
  { op: "setProperty", layer: { id: 431, ref: "title" }, path: opacity, value: 50 },
  { op: "setProperty", layer: { id: 431 }, path: opacity, value: [50, 50] },
  { op: "setProperty", layer: { id: 431 }, path: opacity, value: 101 },
  {
    op: "setKeyframes",
    layer: { ref: "future" },
    path: position,
    keys: [{ frame: 0, value: [1, 2], interpolation: "linear" }]
  },
  {
    op: "setKeyframes",
    layer: { id: 431 },
    path: opacity,
    keys: [{ frame: 0.5, value: 50, interpolation: "linear" }]
  },
  {
    op: "setKeyframes",
    layer: { id: 431 },
    path: opacity,
    keys: [{ frame: 0, value: 50, interpolation: "custom" }]
  },
  { op: "removeKeyframes", layer: { id: 431 }, path: opacity, frames: [15, 0] },
  {
    op: "createShape",
    ref: "shape",
    name: "Shape",
    shape: "polygon",
    size: [100, 100],
    fill: [0, 0, 0],
    position: [0, 0]
  },
  // Field report 2: rename expressions takes only "keep" (renameItem is
  // project-scoped and covered in host-rename-guard.test.ts).
  { op: "rename", layer: { id: 431 }, name: "New", expressions: "drop" }
])
  test("Node and ES3 batch validators agree on refusal " + JSON.stringify(operation), () => {
    const f = fixture(),
      batch = f.batch([operation as BatchOperation]);
    // Compare actual wire data (JSON maps NaN to null).
    const wire: unknown = JSON.parse(JSON.stringify(batch));
    const issue = batchProblem(wire),
      result = f.apply(wire);
    assert.ok(issue);
    assert.equal(result.error?.code, issue.code);
    assert.equal(result.error?.operationIndex, issue.operationIndex);
    assert.deepEqual(f.events(), []);
  });
test("sparse vectors/key/frame arrays are refused before transport serialization", () => {
  const f = fixture();
  for (const operation of [
    { op: "setProperty", layer: { id: 431 }, path: position, value: new Array(2) },
    { op: "setKeyframes", layer: { id: 431 }, path: opacity, keys: new Array(1) },
    { op: "removeKeyframes", layer: { id: 431 }, path: opacity, frames: new Array(1) }
  ])
    assert.equal(batchProblem(f.batch([operation as BatchOperation]))?.code, "INVALID_VALUE");
});
test("operation, creation, cumulative key budgets and empty batches fail before mutation", () => {
  const f = fixture();
  for (const ops of [
    [],
    Array.from({ length: 301 }, () => ({
      op: "setProperty",
      layer: { id: 431 },
      path: opacity,
      value: 50
    })),
    Array.from({ length: 101 }, (_, i) => ({ ...create, ref: "layer" + i })),
    [
      create,
      ...Array.from({ length: 2 }, () => ({
        op: "setKeyframes",
        layer: { ref: "title" },
        path: position,
        keys: Array.from({ length: 31 }, (_, frame) => ({
          frame,
          value: [1, 2],
          interpolation: "linear"
        }))
      }))
    ]
  ]) {
    const value = f.batch(ops as BatchOperation[]),
      expected = batchProblem(value);
    assert.ok(expected);
    assert.equal(f.apply(value).error?.code, expected.code);
    assert.deepEqual(f.events(), []);
  }
});

test("a 3D layer takes [x, y, z] values only, a 2D layer [x, y]", () => {
  const f = fixture();
  f.evaluate(
    "user.threeDLayer=true; user.transforms['ADBE Position'].isSpatial=true; user.transforms['ADBE Position'].value=[1,2,3]"
  );
  const layer = { id: 431 };
  const done = f.apply(
    f.batch([
      { op: "rename", layer, name: "Card" },
      { op: "setProperty", layer, path: opacity, value: 50 },
      { op: "setProperty", layer, path: position, value: [5, 6, -70] }
    ] as BatchOperation[])
  );
  assert.equal(done.status, "ok", done.error?.message);
  assert.equal(f.evaluate("user.name"), "Card");
  assert.equal(f.evaluate("user.transforms['ADBE Position'].value.join()"), "5,6,-70");
  for (const [operation, code] of [
    [{ op: "setProperty", layer, path: position, value: [5, 6] }, "INVALID_VALUE"],
    [
      { op: "setProperty", layer, path: ["ADBE Transform Group", "ADBE Scale"], value: [50, 50] },
      "INVALID_VALUE"
    ]
  ] as [BatchOperation, string][]) {
    const refused = f.apply(f.batch([operation]));
    assert.equal(refused.error?.code, code, JSON.stringify(operation));
    assert.equal(f.evaluate("user.transforms['ADBE Position'].value.join()"), "5,6,-70");
  }
  f.evaluate("user.threeDLayer=false");
  assert.equal(
    f.apply(f.batch([{ op: "setProperty", layer, path: position, value: [5, 6, 7] }])).error?.code,
    "INVALID_VALUE"
  );
});
