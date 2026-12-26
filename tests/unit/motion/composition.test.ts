import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  EDIT_PLAN_SCHEMA,
  batchProblem,
  planProblem,
  projectContextProblem,
  validateHostResult,
  type AgentError,
  type HostResult,
  type PlanContext,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import {
  card,
  compositionPlans,
  editPlan,
  planContext,
  projectContext,
  projectPlans
} from "../../fixtures/plans";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

const comp = (extra: Record<string, unknown> = {}) => ({
  op: "createComp",
  ref: "intro",
  size: [1920, 1080],
  frameRate: 30,
  durationFrames: 60,
  ...extra
});
function projectPlan(operations: unknown[], target: unknown = undefined): unknown {
  return {
    schemaVersion: 1,
    target: target ?? { project: true, expectRevision: projectContext().revision },
    intent: "Comp plan",
    assumptions: [],
    operations
  };
}
function emptyContext(): PlanContext {
  const context = planContext();
  context.layers = [];
  context.comp.layerCount = 0;
  return context;
}

test("fixtures validate in their own scope and compile deterministically", () => {
  for (const plan of Object.values(projectPlans(projectContext()))) {
    assert.equal(validatePlan(plan, projectContext()), undefined);
    const compiled = compilePlan(plan, projectContext());
    assert.equal(compiled.batch.compId, null);
    assert.equal(JSON.stringify(compilePlan(plan, projectContext())), JSON.stringify(compiled));
    assert.equal(batchProblem(compiled.batch), undefined);
  }
  for (const plan of Object.values(compositionPlans(emptyContext()))) {
    assert.equal(validatePlan(plan, emptyContext()), undefined);
    assert.equal(batchProblem(compilePlan(plan, emptyContext()).batch), undefined);
  }
});
test("createComp compiles explicit native settings with ref name, square pixels and black", () => {
  const compiled = compilePlan(projectPlans(projectContext()).compCreation!, projectContext()).batch
    .operations;
  assert.deepEqual(compiled[0], {
    op: "createComp",
    ref: "intro",
    name: "intro",
    size: [1920, 1080],
    frameRate: 30,
    durationFrames: 150,
    pixelAspect: 1,
    background: [0, 0, 0]
  });
  assert.deepEqual(compiled[1]!.op === "createComp" && compiled[1]!.background, [
    16 / 255,
    32 / 255,
    48 / 255
  ]);
  assert.equal(compiled[2]!.op === "createComp" && compiled[2]!.pixelAspect, 4 / 3);
});
for (const [label, operation, code] of [
  ["three-pixel width", comp({ size: [3, 1080] }), "INVALID_VALUE"],
  ["oversized height", comp({ size: [1920, 30001] }), "INVALID_VALUE"],
  ["fractional size", comp({ size: [1920.5, 1080] }), "INVALID_VALUE"],
  ["sub-1 fps", comp({ frameRate: 0.5 }), "INVALID_VALUE"],
  ["1000 fps", comp({ frameRate: 1000 }), "INVALID_VALUE"],
  ["zero frames", comp({ durationFrames: 0 }), "INVALID_VALUE"],
  ["fractional frames", comp({ durationFrames: 1.5 }), "INVALID_VALUE"],
  ["over 120 seconds", comp({ durationFrames: 3601 }), "LIMIT_EXCEEDED"],
  ["tiny pixel aspect", comp({ pixelAspect: 0.009 }), "INVALID_VALUE"],
  ["huge pixel aspect", comp({ pixelAspect: 101 }), "INVALID_VALUE"],
  ["named background", comp({ background: "black" }), "INVALID_VALUE"],
  ["empty name", comp({ name: "" }), "INVALID_VALUE"],
  ["folder override", comp({ folder: "Renders" }), "VALIDATION_FAILED"],
  [
    "missing rate",
    { op: "createComp", ref: "x", size: [10, 10], durationFrames: 1 },
    "VALIDATION_FAILED"
  ],
  ["layer creation in a project plan", card, "VALIDATION_FAILED"]
] as const)
  test("project plan refuses " + label + " before dispatch", () => {
    const issue = planProblem(projectPlan([comp({ ref: "earlier" }), operation]));
    assert.equal(issue?.code, code, JSON.stringify(issue));
    assert.equal(issue?.operationIndex, 1);
    assert.equal(issue?.partialChanges, false);
  });
for (const [label, target] of [
  ["false project flag", { project: false, expectRevision: "r1-x" }],
  ["mixed target", { project: true, compId: 12, expectRevision: "r1-x" }],
  ["missing revision", { project: true }],
  ["bad revision", { project: true, expectRevision: "r2-x" }]
] as const)
  test("project target header refuses " + label, () => {
    assert.equal(planProblem(projectPlan([comp()], target))?.code, "VALIDATION_FAILED");
  });
test("plan and inspection scopes must match; project revisions fence", () => {
  const project = projectPlans(projectContext()).compCreation!;
  assert.equal(validatePlan(project, planContext())?.code, "VALIDATION_FAILED");
  assert.equal(validatePlan(editPlan(planContext()), projectContext())?.code, "VALIDATION_FAILED");
  assert.equal(
    validatePlan(project, { ...projectContext(), revision: "r1-other" })?.code,
    "STALE_STATE"
  );
  for (const broken of [
    { ...projectContext(), project: { itemCount: -1, activeItemId: null } },
    { ...projectContext(), project: { itemCount: 0, activeItemId: 0 } },
    { ...projectContext(), project: { itemCount: 0 } },
    { ...projectContext(), layers: [] }
  ])
    assert.equal(projectContextProblem(broken)?.code, "PROTOCOL_MISMATCH");
});
test("published schema exposes project targets, createComp and precompose", () => {
  const schema = EDIT_PLAN_SCHEMA.properties as unknown as {
    target: { oneOf: { required: string[] }[] };
    operations: {
      items: { oneOf: { properties: { op: { const: string } }; required: string[] }[] };
    };
  };
  assert.deepEqual(
    schema.target.oneOf.map((entry) => entry.required),
    [
      ["compId", "expectRevision"],
      ["project", "expectRevision"]
    ]
  );
  const forms = schema.operations.items.oneOf;
  assert.deepEqual(forms.find((entry) => entry.properties.op.const === "createComp")!.required, [
    "op",
    "ref",
    "size",
    "frameRate",
    "durationFrames"
  ]);
  assert.deepEqual(forms.find((entry) => entry.properties.op.const === "precompose")!.required, [
    "op",
    "layers",
    "ref"
  ]);
});

// Deliberately loose: structural tests pass malformed precompose data too.
const precompose = (layers: unknown[], extra: Record<string, unknown> = {}) =>
  ({ op: "precompose", layers, ref: "group", ...extra }) as unknown as PlanOperation;
for (const [label, operation, code] of [
  ["no layers", precompose([]), "INVALID_VALUE"],
  ["duplicate targets", precompose([{ ref: "card" }, { ref: "card" }]), "INVALID_VALUE"],
  ["future ref", precompose([{ ref: "later" }]), "VALIDATION_FAILED"],
  ["name lookup", precompose([{ name: "Card" }]), "INVALID_VALUE"],
  [
    "leave attributes option",
    precompose([{ ref: "card" }], { moveAll: false }),
    "VALIDATION_FAILED"
  ],
  ["reused ref", precompose([{ ref: "card" }], { ref: "card" }), "VALIDATION_FAILED"]
] as const)
  test("precompose structure refuses " + label + " before dispatch", () => {
    const issue = planProblem(editPlan(planContext(), [card, operation as PlanOperation]));
    assert.equal(issue?.code, code, JSON.stringify(issue));
    assert.equal(issue?.operationIndex, 1);
  });
function hierarchyContext(): PlanContext {
  const context = planContext();
  const base = context.layers[0]!;
  // 500 parent <- 501 child; 502 lone; 503 locked; 504 3D.
  context.layers = [500, 501, 502, 503, 504].map((id) => ({
    ...structuredClone(base),
    id,
    type: "shape",
    textAnimators: null,
    vectors: { complete: true, items: [] },
    parentId: id === 501 ? 500 : null,
    locked: id === 503,
    threeD: id === 504,
    properties: base.properties.slice(0, 5)
  }));
  context.comp.layerCount = 5;
  return context;
}
for (const [label, operations, code, index] of [
  ["a child without its parent", [precompose([{ id: 501 }])], "UNSUPPORTED", 0],
  ["a parent without its child", [precompose([{ id: 500 }])], "UNSUPPORTED", 0],
  ["a locked layer", [precompose([{ id: 503 }])], "LAYER_LOCKED", 0],
  ["a missing layer", [precompose([{ id: 999 }])], "LAYER_NOT_FOUND", 0],
  [
    "a moved layer afterwards",
    [precompose([{ id: 502 }]), { op: "rename", layer: { id: 502 }, name: "Gone" }],
    "LAYER_NOT_FOUND",
    1
  ],
  [
    "a moved created layer afterwards",
    [card, precompose([{ ref: "card" }]), { op: "delete", layer: { ref: "card" } }],
    "LAYER_NOT_FOUND",
    2
  ],
  [
    "text edits on the precomp layer",
    [precompose([{ id: 502 }]), { op: "setText", layer: { ref: "group" }, text: "x" }],
    "UNSUPPORTED",
    1
  ],
  [
    "paint on the precomp layer",
    [
      precompose([{ id: 502 }]),
      { op: "setFill", layer: { ref: "group" }, group: [], index: 1, fill: { color: "#000000" } }
    ],
    "UNSUPPORTED",
    1
  ],
  [
    "deleting a precomp layer that holds user layers",
    [precompose([{ id: 502 }]), { op: "delete", layer: { ref: "group" } }],
    "UNSUPPORTED",
    1
  ],
  [
    "deleting a copy of a precomp layer that holds user layers",
    [
      precompose([{ id: 502 }]),
      { op: "duplicate", layer: { ref: "group" }, ref: "copy" },
      { op: "delete", layer: { ref: "copy" } }
    ],
    "UNSUPPORTED",
    2
  ],
  [
    "deleting a precomp of a precomp that holds user layers",
    [
      precompose([{ id: 502 }]),
      precompose([{ ref: "group" }], { ref: "outer" }),
      { op: "delete", layer: { ref: "outer" } }
    ],
    "UNSUPPORTED",
    2
  ],
  [
    "comp creation in a comp plan",
    [{ op: "rename", layer: { id: 502 }, name: "x" }, comp()],
    "VALIDATION_FAILED",
    1
  ]
] as const)
  test("semantic precompose refuses " + label + " without altering the inspection", () => {
    const context = hierarchyContext(),
      before = structuredClone(context),
      issue = validatePlan(editPlan(context, operations as unknown as PlanOperation[]), context);
    assert.equal(issue?.code, code, JSON.stringify(issue));
    assert.equal(issue?.operationIndex, index);
    assert.deepEqual(context, before);
  });
test("precompose moves whole hierarchies and exposes an owned centered precomp layer", () => {
  const context = hierarchyContext();
  // Only a precomp of owned layers may be deleted again.
  for (const layer of context.layers) layer.owned = true;
  assert.equal(
    validatePlan(
      editPlan(context, [
        precompose([{ id: 501 }, { id: 500 }]),
        {
          op: "setKeyframes",
          layer: { ref: "group" },
          property: "anchorPoint",
          keys: [{ frame: 0, value: [960, 540], ease: "hold" }]
        },
        { op: "setOrder", layer: { ref: "group" }, index: 4 },
        { op: "delete", layer: { ref: "group" } },
        { op: "setOrder", layer: { id: 502 }, index: 3 }
      ]),
      context
    ),
    undefined
  );
  // Live count after moving two and adding one is four, then three after deletion.
  assert.equal(
    validatePlan(
      editPlan(context, [
        precompose([{ id: 501 }, { id: 500 }]),
        { op: "setOrder", layer: { ref: "group" }, index: 5 }
      ]),
      context
    )?.code,
    "INVALID_VALUE"
  );
});

function native() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `var parent = makeLayer("shape"); parent.id = 500; parent.name = "Parent"; parent.comment = "Parent comment"; allLayers.push(parent);
    var child = makeLayer("shape"); child.id = 501; child.name = "Child"; child.parent = parent; allLayers.push(child);
    var lone = makeLayer("shape"); lone.id = 502; lone.name = "Lone"; lone.selected = false; allLayers.push(lone);
    user.selected = true; parent.selected = false; child.selected = false;`,
    vm
  );
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "comp_native", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const batch = (operations: unknown[], project = false) => ({
    schemaVersion: 1,
    taskId: "comp_check",
    summary: "Comp check",
    compId: project ? null : 12,
    expectRevision: call(project ? "inspectProject" : "inspectComp").revision!,
    operations
  });
  const apply = (operations: unknown[], project = false) =>
    call("applyBatch", { batch: batch(operations, project) });
  return { evaluate, call, apply };
}
test("ES3 inspectProject reports items/active comp and its revision tracks project edits", () => {
  const f = native(),
    first = f.call("inspectProject");
  assert.deepEqual(first.data, { itemCount: 1, activeItemId: 12 });
  assert.match(first.revision!, /^r1-[A-Za-z0-9_-]+_p_/);
  assert.equal(f.call("inspectProject").revision, first.revision);
  const created = f.apply([comp({ name: "Intro", pixelAspect: 1, background: [0, 0, 0] })], true);
  assert.equal(created.status, "ok", JSON.stringify(created.error));
  assert.notEqual(f.call("inspectProject").revision, first.revision);
  assert.deepEqual(f.call("inspectProject").data, { itemCount: 2, activeItemId: 12 });
});
test("ES3 createComp records identities, ownership, settings and background", () => {
  const f = native(),
    result = f.apply(
      [
        comp({ name: "Intro", pixelAspect: 1, background: [0.1, 0.2, 0.3] }),
        comp({
          ref: "film",
          name: "Film",
          frameRate: 24000 / 1001,
          durationFrames: 48,
          pixelAspect: 2,
          background: [0, 0, 0]
        })
      ],
      true
    );
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const data = result.data as {
    compId: null;
    createdCompRefs: Record<string, number>;
    createdItemIds: number[];
    movedLayerIds: object;
  };
  assert.equal(data.compId, null);
  assert.deepEqual(data.createdItemIds, Object.values(data.createdCompRefs));
  assert.deepEqual(data.movedLayerIds, {});
  assert.deepEqual(result.createdLayerIds, []);
  const film = data.createdCompRefs.film!;
  assert.equal(
    f.evaluate<string>(
      "var c = nativeItems.filter(function (i) { return i.id === " +
        film +
        "; })[0]; [c.name, c.width, c.height, c.pixelAspect, Math.round(c.duration / c.frameDuration), c.comment].join('|')"
    ),
    "Film|1920|1080|2|48|AEMotionAgent:v1 task=comp_check"
  );
  assert.equal(f.evaluate<number>("groupDepth"), 0);
});
test("ES3 project batches fence on the project revision and refuse comp ops", () => {
  const f = native(),
    stale = f.call("inspectProject").revision!;
  f.apply([comp({ name: "A", pixelAspect: 1, background: [0, 0, 0] })], true);
  const result = f.call("applyBatch", {
    batch: {
      schemaVersion: 1,
      taskId: "stale",
      summary: "Stale",
      compId: null,
      expectRevision: stale,
      operations: [comp({ name: "B", pixelAspect: 1, background: [0, 0, 0] })]
    }
  });
  assert.equal(result.error?.code, "STALE_STATE");
  assert.equal(result.error?.partialChanges, false);
  const mixed = f.apply([{ ...card, name: "card", fill: [0, 0, 1] }], true);
  assert.equal(mixed.error?.code, "VALIDATION_FAILED");
});
test("ES3 precompose maps old to new IDs, adds an owned comp layer and restores selection", () => {
  const f = native(),
    result = f.apply([
      { op: "precompose", layers: [{ id: 501 }, { id: 500 }], ref: "group", name: "Group" },
      {
        op: "setProperty",
        layer: { ref: "group" },
        path: ["ADBE Transform Group", "ADBE Rotate Z"],
        value: 10
      }
    ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const data = result.data as {
    createdRefs: Record<string, number>;
    createdCompRefs: Record<string, number>;
    movedLayerIds: Record<string, number>;
    createdItemIds: number[];
  };
  // Stack order: parent (500) above child (501) at execution time.
  const moved = data.movedLayerIds;
  assert.deepEqual(Object.keys(moved).sort(), ["500", "501"]);
  assert.equal(
    f.evaluate<string>(
      "var n = nativeItems.filter(function (i) { return i.id === " +
        data.createdCompRefs.group +
        "; })[0]; [n.layer(1).id, n.layer(1).name, n.layer(2).id, n.layer(2).name, n.layer(2).parent.id, n.comment].join('|')"
    ),
    [
      moved["500"],
      "Parent",
      moved["501"],
      "Child",
      moved["500"],
      "AEMotionAgent:v1 task=comp_check"
    ].join("|")
  );
  assert.equal(f.evaluate("app.project.layerByID(500)"), null);
  assert.deepEqual(data.createdItemIds, [data.createdCompRefs.group]);
  assert.deepEqual(result.createdLayerIds, [data.createdRefs.group]);
  assert.deepEqual([...result.changedLayerIds].sort(), [500, 501, data.createdRefs.group].sort());
  assert.equal(
    f.evaluate<string>(
      "var c = app.project.layerByID(" +
        data.createdRefs.group +
        "); [c.index, c.comment, c.transforms['ADBE Rotate Z'].value, c.selected].join('|')"
    ),
    "2|AEMotionAgent:v1 task=comp_check|10|false"
  );
  assert.equal(
    f.evaluate<string>("comp.selectedLayers.map(function (l) { return l.id; }).join()"),
    "431"
  );
});
test("ES3 delete refuses a precomp layer that holds user layers, in the same and a later plan", () => {
  const marker = "AEMotionAgent:v1 task=comp_check";
  const same = native(),
    refused = same.apply([
      { op: "precompose", layers: [{ id: 502 }], ref: "g", name: "g" },
      { op: "delete", layer: { ref: "g" } }
    ]);
  assert.equal(refused.error?.code, "UNSUPPORTED", JSON.stringify(refused));
  assert.equal(refused.error?.partialChanges, false);
  assert.equal(same.evaluate<number>("app.project.layerByID(502).id"), 502);

  const later = native(),
    made = later.apply([{ op: "precompose", layers: [{ id: 502 }], ref: "g", name: "g" }]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const container = (made.data as { createdRefs: Record<string, number> }).createdRefs.g!;
  assert.equal(later.evaluate<string>("app.project.layerByID(" + container + ").comment"), marker);
  for (const operations of [
    [{ op: "delete", layer: { id: container } }],
    [
      { op: "duplicate", layer: { id: container }, ref: "copy", name: "copy" },
      { op: "delete", layer: { ref: "copy" } }
    ],
    [
      { op: "precompose", layers: [{ id: container }], ref: "outer", name: "outer" },
      { op: "delete", layer: { ref: "outer" } }
    ]
  ]) {
    const result = later.apply(operations);
    assert.equal(result.error?.code, "UNSUPPORTED", JSON.stringify(result));
    assert.equal(result.error?.partialChanges, false);
  }
  assert.notEqual(later.evaluate("app.project.layerByID(" + container + ")"), null);

  const owned = native();
  owned.evaluate("lone.comment = " + JSON.stringify(marker) + ";");
  const removed = owned.apply([
    { op: "precompose", layers: [{ id: 502 }], ref: "g", name: "g" },
    { op: "delete", layer: { ref: "g" } }
  ]);
  assert.equal(removed.status, "ok", JSON.stringify(removed.error));
});
for (const [label, setup, operations, code, index] of [
  [
    "track matte",
    "lone.hasTrackMatte = true;",
    [{ op: "precompose", layers: [{ id: 502 }], ref: "g", name: "g" }],
    "UNSUPPORTED",
    0
  ],
  [
    "matte source",
    "lone.isTrackMatte = true; var user = app.project.layerByID(431); user.hasTrackMatte = true; user.trackMatteLayer = lone;",
    [{ op: "precompose", layers: [{ id: 502 }], ref: "g", name: "g" }],
    "UNSUPPORTED",
    0
  ],
  [
    "crossing child",
    "",
    [{ op: "precompose", layers: [{ id: 501 }], ref: "g", name: "g" }],
    "UNSUPPORTED",
    0
  ],
  [
    "crossing parent",
    "",
    [{ op: "precompose", layers: [{ id: 500 }], ref: "g", name: "g" }],
    "UNSUPPORTED",
    0
  ],
  [
    "locked",
    "lone.locked = true;",
    [{ op: "precompose", layers: [{ id: 502 }], ref: "g", name: "g" }],
    "LAYER_LOCKED",
    0
  ],
  [
    "moved reuse",
    "",
    [
      { op: "precompose", layers: [{ id: 502 }], ref: "g", name: "g" },
      { op: "rename", layer: { id: 502 }, name: "x" }
    ],
    "LAYER_NOT_FOUND",
    1
  ],
  [
    "unavailable API",
    "comp.layers.precompose = undefined;",
    [{ op: "precompose", layers: [{ id: 502 }], ref: "g", name: "g" }],
    "UNSUPPORTED",
    0
  ]
] as const)
  test("ES3 precompose preflight refuses " + label + " before any write", () => {
    const f = native();
    f.evaluate(setup);
    const writes = f.evaluate<number>("events.length"),
      result = f.apply(operations as unknown as unknown[]);
    assert.equal(result.error?.code, code, JSON.stringify(result.error));
    assert.equal(result.error?.operationIndex, index);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate<number>("events.length"), writes);
  });
test("ES3 precomposed comps replace inherited ownership lines but keep other comment text", () => {
  const f = native();
  f.evaluate('comp.comment = "Host note\\nAEMotionAgent:v1 task=older\\nTail";');
  const result = f.apply([{ op: "precompose", layers: [{ id: 502 }], ref: "g", name: "g" }]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const nested = (result.data as { createdCompRefs: Record<string, number> }).createdCompRefs.g!;
  assert.equal(
    f.evaluate<string>(
      "nativeItems.filter(function (i) { return i.id === " + nested + "; })[0].comment"
    ),
    "Host note\nTail\nAEMotionAgent:v1 task=comp_check"
  );
  assert.equal(f.evaluate<string>("comp.comment"), "Host note\nAEMotionAgent:v1 task=older\nTail");
});
test("ES3 precompose failure after native creation reports indexed partial identities", () => {
  const f = native();
  // Native precompose succeeds; the new comp layer's ownership comment write fails.
  f.evaluate(
    "var realPrecompose = comp.layers.precompose; comp.layers.precompose = function (i, n, m) { var nested = realPrecompose(i, n, m); allLayers.forEach(function (l) { if (l.source === nested) Object.defineProperty(l, 'comment', {get: function () { return ''; }, set: function () { throw {description: 'Forced metadata failure'}; }}); }); return nested; };"
  );
  const result = f.apply([
    {
      op: "setProperty",
      layer: { id: 502 },
      path: ["ADBE Transform Group", "ADBE Rotate Z"],
      value: 5
    },
    { op: "precompose", layers: [{ id: 502 }], ref: "g", name: "g" }
  ]);
  assert.equal(result.status, "partial");
  assert.equal(result.error?.operationIndex, 1);
  const data = result.data as {
    createdRefs: Record<string, number>;
    movedLayerIds: Record<string, number>;
    createdCompRefs: Record<string, number>;
  };
  assert.equal(typeof data.createdRefs.g, "number");
  assert.equal(typeof data.movedLayerIds["502"], "number");
  assert.equal(typeof data.createdCompRefs.g, "number");
  assert.equal(f.evaluate<number>("groupDepth"), 0);
});
for (const operation of [
  comp({ size: [3, 100], name: "x", pixelAspect: 1, background: [0, 0, 0] }),
  comp({ frameRate: 1000, name: "x", pixelAspect: 1, background: [0, 0, 0] }),
  comp({ durationFrames: 3601, name: "x", pixelAspect: 1, background: [0, 0, 0] }),
  comp({ name: "x", pixelAspect: 101, background: [0, 0, 0] }),
  comp({ name: "x", pixelAspect: 1, background: [2, 0, 0] }),
  comp({ name: "x", pixelAspect: 1 })
])
  test(
    "Node and ES3 createComp validation agree: " + JSON.stringify(operation).slice(30, 110),
    () => {
      const node = batchProblem({
        schemaVersion: 1,
        taskId: "parity",
        summary: "Parity",
        compId: null,
        expectRevision: "r1-parity",
        operations: [operation]
      }) as AgentError;
      assert.ok(node);
      const result = native().apply([operation], true);
      assert.equal(result.error?.code, node.code);
      assert.equal(result.error?.operationIndex, 0);
    }
  );
for (const operation of [
  { op: "precompose", layers: [], ref: "g", name: "g" },
  { op: "precompose", layers: [{ id: 502 }, { id: 502 }], ref: "g", name: "g" },
  { op: "precompose", layers: [{ ref: "missing" }], ref: "g", name: "g" },
  { op: "precompose", layers: [{ id: 502 }], ref: "g" }
])
  test(
    "Node and ES3 precompose validation agree: " + JSON.stringify(operation).slice(0, 80),
    () => {
      const node = batchProblem({
        schemaVersion: 1,
        taskId: "parity",
        summary: "Parity",
        compId: 12,
        expectRevision: "r1-parity",
        operations: [operation]
      }) as AgentError;
      assert.ok(node);
      const result = native().apply([operation]);
      assert.equal(result.error?.code, node.code);
      assert.equal(result.error?.operationIndex, 0);
    }
  );

test("a project plan refuses stagger with the operation index", () => {
  const stagger = { op: "stagger", layers: [{ id: 1 }, { id: 2 }], stepFrames: 2, order: "given" };
  for (const [operations, index] of [
    [[stagger], 0],
    [[comp(), stagger], 1]
  ] as const) {
    const issue = planProblem(projectPlan([...operations]));
    assert.equal(issue?.code, "VALIDATION_FAILED");
    assert.equal(issue?.operationIndex, index);
  }
});
