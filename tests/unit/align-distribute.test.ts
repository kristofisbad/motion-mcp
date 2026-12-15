import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  batchProblem,
  planProblem,
  type BatchOperation,
  type EditPlan,
  type HostResult
} from "@motion-mcp/contracts";
import {
  alignDeltas,
  applyPlan,
  capturePlanContext,
  compilePlan,
  distributeDeltas,
  validatePlan,
  type LayoutBox
} from "@motion-mcp/core";
import { FakeAe } from "../fake-ae/fake-ae";
import { hostSource } from "../fixtures/host-source";
import { nativeStub } from "../fixtures/native-stub";
import { alignPlans, editPlan, planContext } from "../fixtures/plans";

function close(actual: number, expected: number, message: string, eps = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}: expected ${expected}, got ${actual}`);
}

const comp = { width: 1920, height: 1080 };
// The native stub's comp.
const stubComp = { width: 3840, height: 2160 };

test("alignDeltas aligns world boxes to the comp or the union box, per axis", () => {
  const boxes: LayoutBox[] = [
    [100, 50, 100, 100],
    [400, 300, 200, 50],
    [900, 10, 60, 160]
  ];
  const left = alignDeltas(boxes, { to: "comp", x: "left", y: null }, comp);
  assert.deepEqual(left, [
    [-100, 0],
    [-400, 0],
    [-900, 0]
  ]);
  const compCentre = alignDeltas(boxes, { to: "comp", x: "center", y: "center" }, comp);
  close(compCentre[1]![0], 960 - 500, "b centre x");
  close(compCentre[1]![1], 540 - 325, "b centre y");
  const bottomRight = alignDeltas(boxes, { to: "comp", x: "right", y: "bottom" }, comp);
  close(bottomRight[2]![0], 1920 - 960, "c right");
  close(bottomRight[0]![1], 1080 - 150, "a bottom");
  // Selection: union box is [100, 10, 860, 340].
  const selection = alignDeltas(boxes, { to: "selection", x: "right", y: "top" }, comp);
  assert.deepEqual(selection, [
    [760, -40],
    [360, -290],
    [0, 0]
  ]);
  const centre = alignDeltas(boxes, { to: "selection", x: "center", y: null }, comp);
  close(centre[0]![0], 530 - 150, "a to union centre");
  // Already aligned layers get an exact zero.
  assert.deepEqual(alignDeltas([[0, 0, 10, 10]], { to: "comp", x: "left", y: "top" }, comp), [
    [0, 0]
  ]);
});

test("distributeDeltas keeps the outermost layers and spaces the rest evenly", () => {
  // Given order is not the visual order: the outermost are by centre, not by index.
  const boxes: LayoutBox[] = [
    [900, 0, 100, 100],
    [0, 0, 100, 100],
    [1900, 0, 100, 100],
    [300, 40, 300, 20]
  ];
  const centres = distributeDeltas(boxes, "x", "centers");
  assert.deepEqual(centres[1], [0, 0]);
  assert.deepEqual(centres[2], [0, 0]);
  // Centres 50, 450 (box [300..600]), 950, 1950 -> steps of 1900 / 3.
  close(centres[3]![0], 50 + 1900 / 3 - 450, "rank 1 centre delta");
  close(centres[0]![0], 50 + (2 * 1900) / 3 - 950, "rank 2 centre delta");
  for (const delta of centres) assert.equal(delta[1], 0);
  const gaps = distributeDeltas(boxes, "x", "gaps");
  // Span 0..2000, widths 100+300+100+100 = 600, gap 1400 / 3.
  const gap = 1400 / 3;
  close(gaps[3]![0], 100 + gap - 300, "rank 1 left after one gap");
  close(gaps[0]![0], 100 + gap + 300 + gap - 900, "rank 2 left after two gaps");
  const vertical = distributeDeltas(
    [
      [0, 0, 10, 100],
      [0, 100, 10, 50],
      [0, 900, 10, 100]
    ],
    "y",
    "centers"
  );
  assert.deepEqual(vertical[0], [0, 0]);
  close(vertical[1]![1], 500 - 125, "middle box to the centre midpoint");
  // Equal centres keep the given order: nothing moves between identical outer boxes.
  assert.deepEqual(
    distributeDeltas(
      [
        [0, 0, 10, 10],
        [0, 0, 10, 10],
        [0, 0, 10, 10]
      ],
      "x",
      "gaps"
    ),
    [
      [0, 0],
      [0, 0],
      [0, 0]
    ]
  );
});

function planWith(operations: Record<string, unknown>[]) {
  return editPlan(planContext(), operations as never);
}

test("plan shape: defaults, bounds and one-of x/y are checked in Node", () => {
  const layers = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.equal(
    planProblem(planWith([{ op: "align", layers, to: "comp", x: "left", y: "bottom", frame: 4 }])),
    undefined
  );
  assert.equal(
    planProblem(planWith([{ op: "distribute", layers, axis: "y", by: "gaps" }])),
    undefined
  );
  const bad: Record<string, unknown>[] = [
    { op: "align", layers, to: "comp" },
    { op: "align", layers, to: "page", x: "left" },
    { op: "align", layers, to: "comp", x: "top" },
    { op: "align", layers, to: "comp", y: "left" },
    { op: "align", layers: [{ id: 1 }], to: "selection", x: "left" },
    { op: "align", layers: [], to: "comp", x: "left" },
    { op: "align", layers: [{ id: 1 }, { id: 1 }], to: "comp", x: "left" },
    { op: "align", layers, to: "comp", x: "left", frame: -1 },
    { op: "align", layers, to: "comp", x: "left", extra: true },
    { op: "distribute", layers: [{ id: 1 }, { id: 2 }], axis: "x" },
    { op: "distribute", layers, axis: "z" },
    { op: "distribute", layers, axis: "x", by: "edges" },
    { op: "distribute", layers, axis: "x", frame: 1.5 }
  ];
  for (const op of bad)
    assert.ok(planProblem(planWith([op])), "should reject " + JSON.stringify(op));
  const refRow = [{ ref: "a" }, { ref: "b" }, { ref: "c" }];
  const rect = (ref: string) => ({
    op: "createShape",
    ref,
    shape: "rect",
    size: [10, 10],
    fill: "#112233",
    position: [10, 10]
  });
  const compiled = compilePlan(
    planWith([
      rect("a"),
      rect("b"),
      rect("c"),
      { op: "align", layers: refRow, to: "comp", x: "center" },
      { op: "distribute", layers: refRow, axis: "x" }
    ]),
    planContext()
  ).batch.operations.slice(3);
  assert.deepEqual(compiled[0], {
    op: "align",
    layers: refRow,
    to: "comp",
    x: "center",
    y: null,
    frame: 0
  });
  assert.deepEqual(compiled[1], {
    op: "distribute",
    layers: refRow,
    axis: "x",
    by: "centers",
    frame: 0
  });
});

test("the compiled fixture plan validates and Node/batch checks agree", () => {
  const context = planContext();
  const plan = alignPlans(context).align!;
  assert.equal(validatePlan(plan, context), undefined);
  const batch = compilePlan(plan, context).batch;
  assert.equal(batchProblem(batch), undefined);
  const align = batch.operations.at(-1) as BatchOperation;
  for (const broken of [
    { ...align, x: null, y: null },
    { ...align, to: "selection", layers: [{ ref: "a" }] },
    { ...align, layers: [{ ref: "a" }, { ref: "a" }] },
    { ...align, layers: [{ ref: "ghost" }] }
  ])
    assert.ok(
      batchProblem({ ...batch, operations: [...batch.operations.slice(0, -1), broken] } as never),
      "batch should reject " + JSON.stringify(broken)
    );
});

test("fake-AE: distribute then align in one plan keeps outer layers and centres the row", async () => {
  const ae = new FakeAe();
  const context = await capturePlanContext(ae, 12);
  const result = await applyPlan(ae, alignPlans(context).align!, context, {
    requestId: "align_e2e"
  });
  assert.equal(result.status, "ok", result.error?.message);
  const refs = (result.data as { createdRefs: Record<string, number> }).createdRefs;
  const layers = ae.comps.get(12)!.layers;
  const position = (id: number) =>
    layers.find((layer) => layer.id === id)!.properties.find((p) => p.path[1] === "ADBE Position")!
      .value as [number, number];
  // a [100x100], b [200x50], c [60x160] start centred at x 200, 700, 1500.
  assert.deepEqual(position(refs.a!), [200, 540]);
  assert.deepEqual(position(refs.c!), [1500, 540]);
  // Gap: (1530 - 150 - 360) / 2 = 510 -> b spans 760..960, centre 860.
  assert.deepEqual(position(refs.b!), [860, 540]);
  assert.deepEqual([...result.changedLayerIds].sort(), [refs.a, refs.b, refs.c].sort());
});

test("fake-AE and Node validator refuse the same native states before any change", async () => {
  const ae = new FakeAe();
  const makeRow = async () => {
    const context = await capturePlanContext(ae, 12);
    const created = await applyPlan(
      ae,
      editPlan(context, [
        {
          op: "createShape",
          ref: "a",
          shape: "rect",
          size: [100, 100],
          fill: "#0080FF",
          position: [200, 300]
        },
        {
          op: "createShape",
          ref: "b",
          shape: "rect",
          size: [100, 100],
          fill: "#0080FF",
          position: [700, 300]
        },
        {
          op: "createShape",
          ref: "c",
          shape: "rect",
          size: [100, 100],
          fill: "#0080FF",
          position: [1500, 300]
        }
      ]),
      context,
      { requestId: "align_row" }
    );
    assert.equal(created.status, "ok", created.error?.message);
    return (created.data as { createdRefs: Record<string, number> }).createdRefs;
  };
  const refs = await makeRow();
  const layerOf = (id: number) => ae.comps.get(12)!.layers.find((layer) => layer.id === id)!;
  const row = [{ id: refs.a! }, { id: refs.b! }, { id: refs.c! }];
  const attempt = async (code: string, label: string, ops?: Record<string, unknown>[]) => {
    const context = await capturePlanContext(ae, 12);
    const plan = editPlan(
      context,
      (ops ?? [{ op: "align", layers: row, to: "comp", x: "left" }]) as never
    ) as EditPlan;
    const before = JSON.stringify(ae.comps.get(12));
    const checked = validatePlan(plan, context);
    assert.equal(checked?.code, code, label + " (validator)");
    const applied = await applyPlan(ae, plan, context, {
      requestId: "refuse_" + label.replace(/\W+/g, "_")
    });
    assert.equal(applied.status, "error", label);
    assert.equal(applied.error?.code, code, label + " (apply)");
    assert.equal(JSON.stringify(ae.comps.get(12)), before, label + " left the comp unchanged");
  };
  const position = (layerId: number) =>
    layerOf(layerId).properties.find((p) => p.path[1] === "ADBE Position")!;
  layerOf(refs.b!).locked = true;
  await attempt("LAYER_LOCKED", "locked");
  layerOf(refs.b!).locked = false;
  layerOf(refs.b!).threeD = true;
  await attempt("UNSUPPORTED", "threeD");
  layerOf(refs.b!).threeD = false;
  layerOf(refs.c!).parentId = refs.a!;
  await attempt("UNSUPPORTED", "parented");
  layerOf(refs.c!).parentId = null;
  position(refs.b!).expressionEnabled = true;
  await attempt("UNSUPPORTED", "expression");
  position(refs.b!).expressionEnabled = false;
  position(refs.b!).dimensionsSeparated = true;
  await attempt("UNSUPPORTED", "separated");
  position(refs.b!).dimensionsSeparated = false;
  await attempt("INVALID_VALUE", "frame", [
    { op: "align", layers: row, to: "comp", x: "left", frame: 9999 }
  ]);
  await attempt("LAYER_NOT_FOUND", "missing", [
    { op: "align", layers: [{ id: 999999 }, { id: refs.a! }], to: "comp", x: "left" }
  ]);
  await attempt("UNSUPPORTED", "null in the same plan", [
    { op: "createNull", ref: "n", position: [0, 0] },
    { op: "align", layers: [{ ref: "n" }, { id: refs.a! }], to: "comp", x: "left" }
  ]);
  await attempt("UNSUPPORTED", "parented in the same plan", [
    { op: "setParent", layer: { id: refs.c! }, parent: { id: refs.a! } },
    { op: "distribute", layers: row, axis: "x" }
  ]);
});

test("fake-AE moves every Position key by the same delta", async () => {
  const ae = new FakeAe();
  const context = await capturePlanContext(ae, 12);
  const created = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "createShape",
        ref: "a",
        shape: "rect",
        size: [100, 100],
        fill: "#0080FF",
        position: [200, 300]
      },
      {
        op: "createShape",
        ref: "b",
        shape: "rect",
        size: [100, 100],
        fill: "#0080FF",
        position: [700, 300]
      },
      {
        op: "setKeyframes",
        layer: { ref: "a" },
        property: "position",
        keys: [
          { frame: 0, value: [200, 300], ease: "linear" },
          { frame: 20, value: [400, 500], ease: "linear" }
        ]
      },
      {
        op: "align",
        layers: [{ ref: "a" }, { ref: "b" }],
        to: "selection",
        x: "right",
        y: "bottom"
      }
    ]),
    context,
    { requestId: "align_keys" }
  );
  assert.equal(created.status, "ok", created.error?.message);
  const refs = (created.data as { createdRefs: Record<string, number> }).createdRefs;
  const prop = ae.comps
    .get(12)!
    .layers.find((layer) => layer.id === refs.a)!
    .properties.find((p) => p.path[1] === "ADBE Position")!;
  // Union right = 750 (b), bottom = 350: a (frame 0 box right 250, bottom 350) moves +500, 0.
  assert.deepEqual(
    prop.keys.map((key) => key.value),
    [
      [700, 300],
      [900, 500]
    ]
  );
});

// ES3 host against the same math.
function es3() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const exec = (method: string, params: Record<string, unknown>): HostResult => {
    const json = JSON.stringify({
      schemaVersion: 1,
      requestId: "align_" + Math.random().toString(36).slice(2, 10),
      method,
      params
    });
    return JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")",
        context
      ) as string
    ) as HostResult;
  };
  const apply = (operations: BatchOperation[]) =>
    exec("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "align_es3",
        summary: "Align ES3 test",
        compId: 12,
        expectRevision: exec("inspectComp", { compId: 12 }).revision!,
        operations
      }
    });
  return { exec, apply, evaluate: (code: string) => runInContext(code, context) };
}

const sizes: [number, number][] = [
  [100, 100],
  [200, 50],
  [60, 160],
  [140, 30]
];
const starts: [number, number][] = [
  [200, 300],
  [700, 600],
  [1500, 200],
  [820, 900]
];

function es3Row() {
  const f = es3();
  const created = f.apply(
    starts.map(
      (position, index) =>
        ({
          op: "createShape",
          ref: "r" + index,
          name: "Row " + index,
          shape: "rect",
          size: sizes[index]!,
          fill: [0, 0.5, 1],
          position
        }) as BatchOperation
    )
  );
  assert.equal(created.status, "ok", created.error?.message);
  const refs = (created.data as { createdRefs: Record<string, number> }).createdRefs;
  const ids = starts.map((_, index) => refs["r" + index]!);
  for (const [index, id] of ids.entries()) {
    const [w, h] = sizes[index]!;
    f.evaluate(
      `app.project.layerByID(${id}).sourceRectAtTime = function () { return {left: ${-w / 2}, top: ${-h / 2}, width: ${w}, height: ${h}}; };`
    );
  }
  const positions = () =>
    ids.map(
      (id) =>
        f.evaluate(`app.project.layerByID(${id}).transforms["ADBE Position"].value`) as number[]
    );
  const boxes = (): LayoutBox[] =>
    positions().map((p, index) => [
      p[0]! - sizes[index]![0] / 2,
      p[1]! - sizes[index]![1] / 2,
      sizes[index]![0],
      sizes[index]![1]
    ]);
  return { f, ids, positions, boxes };
}

test("ES3 align and distribute match the Node math, including keyed Position", () => {
  const { f, ids, positions, boxes } = es3Row();
  const target = ids.map((id) => ({ id }));
  const cases: { op: Record<string, unknown>; deltas: (b: LayoutBox[]) => [number, number][] }[] = [
    {
      op: { op: "align", layers: target, to: "comp", x: "right", y: "top", frame: 0 },
      deltas: (b) => alignDeltas(b, { to: "comp", x: "right", y: "top" }, stubComp)
    },
    {
      op: { op: "align", layers: target, to: "selection", x: "center", y: "bottom", frame: 0 },
      deltas: (b) => alignDeltas(b, { to: "selection", x: "center", y: "bottom" }, stubComp)
    },
    {
      op: { op: "distribute", layers: target, axis: "x", by: "centers", frame: 0 },
      deltas: (b) => distributeDeltas(b, "x", "centers")
    },
    {
      op: { op: "distribute", layers: target, axis: "y", by: "gaps", frame: 0 },
      deltas: (b) => distributeDeltas(b, "y", "gaps")
    }
  ];
  for (const item of cases) {
    const before = positions();
    const expected = item.deltas(boxes());
    const res = f.apply([item.op as unknown as BatchOperation]);
    assert.equal(res.status, "ok", res.error?.message);
    assert.deepEqual([...res.changedLayerIds!].sort(), [...ids].sort());
    const after = positions();
    for (const [index, position] of after.entries()) {
      close(position[0]!, before[index]![0]! + expected[index]![0], "x " + JSON.stringify(item.op));
      close(position[1]!, before[index]![1]! + expected[index]![1], "y " + JSON.stringify(item.op));
      assert.equal(position[2], before[index]![2], "z kept");
    }
  }
  // Keyed Position: every key shifts by the delta read at the measured frame.
  f.evaluate(
    `var kp = app.project.layerByID(${ids[0]}).transforms["ADBE Position"]; kp.keys = [{time: 0, value: [200, 300, 0]}, {time: 0.5, value: [260, 380, 0]}];`
  );
  const [box0] = [
    f.evaluate(
      `app.project.layerByID(${ids[0]}).transforms["ADBE Position"].keys[0].value`
    ) as number[]
  ];
  const res = f.apply([
    { op: "align", layers: [{ id: ids[0]! }], to: "comp", x: "left", y: null, frame: 0 }
  ]);
  assert.equal(res.status, "ok", res.error?.message);
  const keys = f.evaluate(
    `app.project.layerByID(${ids[0]}).transforms["ADBE Position"].keys.map(function (k) { return k.value; })`
  ) as number[][];
  close(keys[0]![0]!, 50, "key 0 x puts the box left on 0");
  close(keys[1]![0]! - keys[0]![0]!, 60, "key spacing x kept");
  close(keys[1]![1]! - keys[0]![1]!, 80, "key spacing y kept");
  close(keys[0]![1]!, box0![1]!, "y untouched when y is null");
});

test("ES3 refuses the same states as Node and changes nothing", () => {
  const { f, ids, positions } = es3Row();
  const target = ids.map((id) => ({ id }));
  const layer = (id: number) => `app.project.layerByID(${id})`;
  const expectRefusal = (code: string, label: string, ops?: BatchOperation[]) => {
    const before = JSON.stringify(positions());
    const res = f.apply(
      ops ?? [{ op: "align", layers: target, to: "comp", x: "left", y: null, frame: 0 }]
    );
    assert.equal(res.error?.code, code, label);
    assert.equal(res.error?.partialChanges, false, label);
    assert.equal(JSON.stringify(positions()), before, label + " changed positions");
  };
  f.evaluate(`${layer(ids[1]!)}.locked = true;`);
  expectRefusal("LAYER_LOCKED", "locked");
  f.evaluate(`${layer(ids[1]!)}.locked = false;`);
  f.evaluate(`${layer(ids[1]!)}.threeDLayer = true;`);
  expectRefusal("UNSUPPORTED", "3D");
  f.evaluate(`${layer(ids[1]!)}.threeDLayer = false;`);
  f.evaluate(`${layer(ids[2]!)}.parent = ${layer(ids[0]!)};`);
  expectRefusal("UNSUPPORTED", "parented");
  f.evaluate(`${layer(ids[2]!)}.parent = null;`);
  f.evaluate(`${layer(ids[1]!)}.transforms["ADBE Position"].expressionEnabled = true;`);
  expectRefusal("UNSUPPORTED", "expression");
  f.evaluate(`${layer(ids[1]!)}.transforms["ADBE Position"].expressionEnabled = false;`);
  f.evaluate(`${layer(ids[1]!)}.transforms["ADBE Position"].dimensionsSeparated = true;`);
  expectRefusal("UNSUPPORTED", "separated");
  f.evaluate(`${layer(ids[1]!)}.transforms["ADBE Position"].dimensionsSeparated = false;`);
  expectRefusal("INVALID_VALUE", "frame", [
    { op: "align", layers: target, to: "comp", x: "left", y: null, frame: 600 }
  ]);
  expectRefusal("UNSUPPORTED", "null created earlier in the batch", [
    { op: "createNull", ref: "n", name: "N", position: [0, 0] },
    { op: "align", layers: [{ ref: "n" }, target[0]!], to: "comp", x: "left", y: null, frame: 0 }
  ] as BatchOperation[]);
  expectRefusal("UNSUPPORTED", "parented earlier in the batch", [
    { op: "setParent", layer: target[2]!, parent: target[0]!, keep: "values" },
    { op: "distribute", layers: target, axis: "x", by: "centers", frame: 0 }
  ] as BatchOperation[]);
  // A layer created earlier in the same batch is allowed.
  const res = f.apply([
    {
      op: "createShape",
      ref: "late",
      name: "Late",
      shape: "rect",
      size: [80, 40],
      fill: [1, 0, 0],
      position: [900, 500]
    },
    {
      op: "align",
      layers: [{ ref: "late" }, target[0]!],
      to: "comp",
      x: "left",
      y: "top",
      frame: 0
    }
  ] as BatchOperation[]);
  assert.equal(res.status, "ok", res.error?.message);
  // Node and ES3 agree on malformed operations.
  for (const op of [
    { op: "align", layers: target, to: "comp", x: null, y: null, frame: 0 },
    { op: "align", layers: [target[0]!], to: "selection", x: "left", y: null, frame: 0 },
    { op: "align", layers: target, to: "page", x: "left", y: null, frame: 0 },
    { op: "align", layers: [target[0]!, target[0]!], to: "comp", x: "left", y: null, frame: 0 },
    { op: "align", layers: target, to: "comp", x: "top", y: null, frame: 0 },
    { op: "distribute", layers: target.slice(0, 2), axis: "x", by: "centers", frame: 0 },
    { op: "distribute", layers: target, axis: "z", by: "centers", frame: 0 },
    { op: "distribute", layers: target, axis: "x", by: "edges", frame: 0 },
    { op: "distribute", layers: target, axis: "x", by: "centers", frame: -1 },
    { op: "distribute", layers: target, axis: "x", by: "centers" }
  ]) {
    const nodeCode = batchProblem({
      schemaVersion: 1,
      taskId: "parity_batch",
      summary: "Parity check",
      compId: 12,
      expectRevision: "r1-test",
      operations: [op as never]
    })?.code;
    assert.ok(nodeCode, "Node should reject " + JSON.stringify(op));
    assert.equal(
      f.apply([op as unknown as BatchOperation]).error?.code,
      nodeCode,
      "ES3/Node parity for " + JSON.stringify(op)
    );
  }
});

test("ES3 align accepts a layer unparented earlier in the same batch", () => {
  const { f, ids } = es3Row();
  f.evaluate(`app.project.layerByID(${ids[2]}).parent = app.project.layerByID(${ids[0]});`);
  const res = f.apply([
    { op: "setParent", layer: { id: ids[2]! }, parent: null, keep: "values" },
    { op: "align", layers: [{ id: ids[2]! }], to: "comp", x: "left", y: null, frame: 0 }
  ] as BatchOperation[]);
  assert.equal(res.status, "ok", JSON.stringify(res.error));
  assert.equal(f.evaluate(`app.project.layerByID(${ids[2]}).parent`), null);
});
