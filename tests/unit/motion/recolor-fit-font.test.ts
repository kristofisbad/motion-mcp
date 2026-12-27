import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  batchProblem,
  planProblem,
  validateHostResult,
  type EditPlan,
  type HostBatch,
  type HostResult,
  type PlanOperation
} from "../../../packages/contracts/src";
import {
  applyPlan,
  capturePlanContext,
  captureProjectContext,
  checkTargets,
  compilePlan,
  validatePlan
} from "../../../packages/core/src";
import { FakeAe, fakeEffect, fakePaint } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

function compPlan(compId: number, expectRevision: string, operations: PlanOperation[]): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId, expectRevision },
    intent: "Batch F test",
    assumptions: [],
    operations
  };
}
function projectPlan(expectRevision: string, operations: PlanOperation[]): EditPlan {
  return {
    schemaVersion: 1,
    target: { project: true, expectRevision },
    intent: "Batch F project test",
    assumptions: [],
    operations
  };
}
function hostValidate(batch: HostBatch) {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const json = JSON.stringify({
    schemaVersion: 1,
    requestId: "parity",
    method: "applyBatch",
    params: { batch }
  });
  const raw = runInContext(
    "$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")",
    vm
  ) as string;
  return JSON.parse(raw) as { status: string; error?: { code: string; operationIndex?: number } };
}

test("recolor contract & Node/ES3 batch validation parity", () => {
  // Valid map with case-insensitive hex
  const okPlan = projectPlan("r1-p1", [
    { op: "recolor", map: { "#da3743": "#1e6bff" }, comps: [12, 13], skipComps: [14] }
  ]);
  assert.equal(planProblem(okPlan), undefined);

  // Empty map refused
  assert.equal(
    planProblem(projectPlan("r1-p1", [{ op: "recolor", map: {} }]))?.code,
    "INVALID_VALUE"
  );

  // >32 pairs refused
  const tooMany: Record<string, string> = {};
  for (let i = 0; i < 33; i += 1) tooMany["#" + i.toString(16).padStart(6, "0")] = "#FFFFFF";
  assert.equal(
    planProblem(projectPlan("r1-p1", [{ op: "recolor", map: tooMany }]))?.code,
    "INVALID_VALUE"
  );

  // Case-insensitive duplicate key refused
  assert.equal(
    planProblem(
      projectPlan("r1-p1", [{ op: "recolor", map: { "#ff0000": "#00FF00", "#FF0000": "#0000FF" } }])
    )?.code,
    "INVALID_VALUE"
  );

  // Invalid hex refused
  assert.equal(
    planProblem(projectPlan("r1-p1", [{ op: "recolor", map: { "#GGGGGG": "#000000" } }]))?.code,
    "INVALID_VALUE"
  );

  // Comp-targeted plan with cross-comp comps refused in both Node and ES3
  const crossInComp: HostBatch = {
    schemaVersion: 1,
    taskId: "t1",
    summary: "Cross comp in comp batch",
    compId: 12,
    expectRevision: "r1-c1",
    operations: [
      {
        op: "recolor",
        map: [{ from: "#FF0000", to: "#00FF00", rgb: [0, 1, 0] }],
        comps: [12, 13],
        skipComps: null,
        layers: null
      }
    ]
  };
  assert.equal(batchProblem(crossInComp)?.code, "VALIDATION_FAILED");
  assert.equal(hostValidate(crossInComp).error?.code, "VALIDATION_FAILED");

  // Comp-targeted plan with skipComps containing target comp refused in both Node and ES3
  const skipOwn: HostBatch = {
    schemaVersion: 1,
    taskId: "t2",
    summary: "Skip own comp",
    compId: 12,
    expectRevision: "r1-c1",
    operations: [
      {
        op: "recolor",
        map: [{ from: "#FF0000", to: "#00FF00", rgb: [0, 1, 0] }],
        comps: null,
        skipComps: [12],
        layers: null
      }
    ]
  };
  assert.equal(batchProblem(skipOwn)?.code, "INVALID_VALUE");
  assert.equal(hostValidate(skipOwn).error?.code, "INVALID_VALUE");

  // Project-targeted recolor with {id} instead of {compId, id} refused in both Node and ES3
  const badProjLayer: HostBatch = {
    schemaVersion: 1,
    taskId: "t3",
    summary: "Bad project layer target",
    compId: null,
    expectRevision: "r1-p1",
    operations: [
      {
        op: "recolor",
        map: [{ from: "#FF0000", to: "#00FF00", rgb: [0, 1, 0] }],
        comps: null,
        skipComps: null,
        layers: [{ id: 10 }]
      }
    ]
  };
  assert.equal(batchProblem(badProjLayer)?.code, "VALIDATION_FAILED");
  assert.equal(hostValidate(badProjLayer).error?.code, "VALIDATION_FAILED");
});

test("fitFont contract & Node/ES3 batch validation parity", () => {
  // respace: true with 1 layer refused in both Node and ES3
  const singleRespace: HostBatch = {
    schemaVersion: 1,
    taskId: "f1",
    summary: "Single layer respace",
    compId: 12,
    expectRevision: "r1-c1",
    operations: [
      {
        op: "fitFont",
        layers: [{ id: 10 }],
        font: "ArialMT",
        keep: "width",
        respace: true,
        frame: 0
      }
    ]
  };
  assert.equal(batchProblem(singleRespace)?.code, "INVALID_VALUE");
  assert.equal(hostValidate(singleRespace).error?.code, "INVALID_VALUE");

  // Duplicate layer refused in both Node and ES3
  const dupLayer: HostBatch = {
    schemaVersion: 1,
    taskId: "f2",
    summary: "Dup layer",
    compId: 12,
    expectRevision: "r1-c1",
    operations: [
      {
        op: "fitFont",
        layers: [{ id: 10 }, { id: 10 }],
        font: "ArialMT",
        keep: "width",
        respace: false,
        frame: 0
      }
    ]
  };
  assert.equal(batchProblem(dupLayer)?.code, "INVALID_VALUE");
  assert.equal(hostValidate(dupLayer).error?.code, "INVALID_VALUE");

  // Invalid keep refused
  assert.equal(
    planProblem(
      compPlan(12, "r1-c1", [
        {
          op: "fitFont",
          layers: [{ id: 10 }],
          font: "ArialMT",
          keep: "height" as "width"
        }
      ])
    )?.code,
    "INVALID_VALUE"
  );

  // Conflict with offsetKeys on same layer refused in both Node and ES3
  const retimeConflict: HostBatch = {
    schemaVersion: 1,
    taskId: "f3",
    summary: "Retime conflict",
    compId: 12,
    expectRevision: "r1-c1",
    operations: [
      { op: "offsetKeys", layer: { id: 10 }, frames: 5 },
      {
        op: "fitFont",
        layers: [{ id: 10 }],
        font: "ArialMT",
        keep: "width",
        respace: false,
        frame: 0
      }
    ]
  };
  assert.equal(batchProblem(retimeConflict)?.code, "VALIDATION_FAILED");
  assert.equal(hostValidate(retimeConflict).error?.code, "VALIDATION_FAILED");
});

test("recolor across two comps with skipped comp, all categories, expressions and shared solids", async () => {
  const ae = new FakeAe();
  const compB = ae.addComp(20, "Comp B");
  const compSkip = ae.addComp(30, "Skipped Comp");

  const red: [number, number, number] = [218 / 255, 55 / 255, 67 / 255]; // #DA3743
  const blue: [number, number, number] = [30 / 255, 107 / 255, 255 / 255]; // #1E6BFF

  // Comp 12: shape with keyed fill + static stroke + gradient fill + expression fill
  const shape1 = ae.addLayerTo(12, "shape", "Card");
  const fillNode = fakePaint("fill", red);
  fillNode.color!.keyed = true;
  (fillNode.color as { colorKeys?: { value: number[] }[] }).colorKeys = [
    { value: [...red] },
    { value: [0, 0, 0] }
  ];
  const strokeNode = fakePaint("stroke", red, { width: 4 });
  const exprFill = fakePaint("fill", red);
  exprFill.color!.expressionEnabled = true;
  shape1.vectors = [
    {
      matchName: BATCH_CONTRACT.shapes.group,
      name: "Group 1",
      enabled: true,
      children: [
        fillNode,
        strokeNode,
        exprFill,
        { matchName: BATCH_CONTRACT.shapes.gradientFill, name: "Grad", enabled: true }
      ]
    }
  ];

  // Comp 12: text with keyed Source Text fill + stroke + layer style stroke
  const txt1 = ae.addLayerTo(12, "text", "Title");
  txt1.text = {
    text: "Hello",
    font: "ArialMT",
    size: 60,
    fill: [...red],
    keys: [
      { timeSeconds: 0, frame: 0, text: "A", font: "ArialMT", size: 60, fill: [...red] },
      {
        timeSeconds: 0.5,
        frame: 15,
        text: "B",
        font: "ArialMT",
        size: 60,
        fill: [...red],
        stroke: { color: [...red], width: 2 }
      }
    ]
  };
  txt1.styles = {
    stroke: { enabled: true, size: 3, color: "#DA3743", position: "outside", opacity: 100 }
  };

  // Comp 20: effect color + solid used only inside chosen comps + solid shared with skipped comp
  const fxLayer = ae.addLayerTo(compB.id, "shape", "FX");
  const fillFx = fakeEffect("ADBE Fill");
  fillFx.params!.find((p) => p.matchName === "ADBE Fill-0002")!.value = "#DA3743";
  fxLayer.effects = [fillFx];

  const insideSolidId = 5001;
  ae.items.set(insideSolidId, {
    kind: "footage",
    id: insideSolidId,
    name: "InsideRed",
    comment: "",
    parentId: 0,
    size: [100, 100],
    fill: [...red],
    pixelAspect: 1,
    durationSeconds: 0
  });
  const solidInside = ae.addLayerTo(compB.id, "footage", "InsideSolid");
  solidInside.sourceId = insideSolidId;

  const sharedSolidId = 5002;
  ae.items.set(sharedSolidId, {
    kind: "footage",
    id: sharedSolidId,
    name: "SharedRed",
    comment: "",
    parentId: 0,
    size: [100, 100],
    fill: [...red],
    pixelAspect: 1,
    durationSeconds: 0
  });
  const solidSharedB = ae.addLayerTo(compB.id, "footage", "SharedB");
  solidSharedB.sourceId = sharedSolidId;
  const solidSharedSkip = ae.addLayerTo(compSkip.id, "footage", "SharedSkip");
  solidSharedSkip.sourceId = sharedSolidId;

  // Comp 30 (skipped): shape with red fill must stay untouched
  const skippedShape = ae.addLayerTo(compSkip.id, "shape", "Untouched");
  skippedShape.vectors = [fakePaint("fill", red)];

  const projCtx = await captureProjectContext(ae);
  const res = await applyPlan(
    ae,
    projectPlan(projCtx.revision, [
      {
        op: "recolor",
        map: { "#da3743": "#1e6bff" },
        comps: [12, compB.id, compSkip.id],
        skipComps: [compSkip.id]
      }
    ]),
    projCtx,
    { requestId: "req_recolor_1" }
  );

  assert.equal(res.status, "ok", JSON.stringify(res.error));
  const report = (res.data as { recolored: Record<string, unknown>[] }).recolored[0]!;
  // shapes: 1 keyed fill + 1 static stroke = 2
  // text: 2 keyed fills + 1 keyed stroke = 3
  // layerStyles: 1 stroke = 1
  // effects: 1 Fill color = 1
  // solids: 1 inside solid = 1
  assert.deepEqual(report.counts, { shapes: 2, effects: 1, text: 3, layerStyles: 1, solids: 1 });
  assert.equal(report.totalWrites, 8);
  const skipped = report.skipped as { category: string; reason: string }[];
  assert.ok(skipped.some((s) => s.category === "shapes" && s.reason === "expression"));
  assert.ok(skipped.some((s) => s.category === "shapes" && s.reason === "gradient"));
  assert.ok(skipped.some((s) => s.category === "solids" && s.reason === "sharedOutsideScope"));

  // Verify mutations actually landed and skipped items stayed red
  assert.deepEqual(strokeNode.color!.value, blue);
  assert.deepEqual(exprFill.color!.value, red);
  assert.equal(txt1.styles.stroke!.color, "#1E6BFF");
  assert.equal(fillFx.params!.find((p) => p.matchName === "ADBE Fill-0002")!.value, "#1E6BFF");
  assert.deepEqual((ae.items.get(insideSolidId) as { fill: number[] }).fill, blue);
  assert.deepEqual((ae.items.get(sharedSolidId) as { fill: number[] }).fill, red);
  assert.deepEqual((skippedShape.vectors as { color: { value: number[] } }[])[0]!.color.value, red);
});

test("recolor refuses when writes exceed 5000", async () => {
  const ae = new FakeAe();
  const red: [number, number, number] = [1, 0, 0];
  const shape = ae.addLayerTo(12, "shape", "Huge");
  const fill = fakePaint("fill", red);
  fill.color!.keyed = true;
  (fill.color as { colorKeys?: { value: number[] }[] }).colorKeys = Array.from(
    { length: 5001 },
    () => ({ value: [...red] })
  );
  shape.vectors = [fill];

  const ctx = await capturePlanContext(ae, 12);
  const res = await applyPlan(
    ae,
    compPlan(12, ctx.revision, [{ op: "recolor", map: { "#FF0000": "#00FF00" } }]),
    ctx,
    { requestId: "req_recolor_bound" }
  );
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "LIMIT_EXCEEDED");
  assert.equal(res.error?.partialChanges, false);
});

test("recolor refuses before writing when more than 1000 layers would change", async () => {
  const ae = new FakeAe();
  const red: [number, number, number] = [1, 0, 0];
  // 26 comps with 40 red-filled shapes each: 1040 different layers, over the
  // 1000-id reply cap but within the 5000-write budget.
  const compIds: number[] = [];
  for (let c = 0; c < 26; c += 1) {
    const comp = ae.addComp(100 + c, "Recolor " + c);
    compIds.push(comp.id);
    for (let l = 0; l < 40; l += 1) {
      const shape = ae.addLayerTo(comp.id, "shape", "S" + l);
      shape.vectors = [fakePaint("fill", red)];
    }
  }
  const projCtx = await captureProjectContext(ae);
  const res = await applyPlan(
    ae,
    projectPlan(projCtx.revision, [
      { op: "recolor", map: { "#FF0000": "#00FF00" }, comps: compIds }
    ]),
    projCtx,
    { requestId: "req_recolor_layer_cap" }
  );
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "LIMIT_EXCEEDED");
  assert.match(res.error?.message ?? "", /one plan per comp/);
  assert.equal(res.error?.partialChanges, false);
  // Nothing was written: every fill is still red.
  for (const id of compIds)
    for (const layer of ae.comps.get(id)!.layers)
      assert.deepEqual((layer.vectors as { color: { value: number[] } }[])[0]!.color.value, red);
});

test("fitFont keeps width, visual centre, keyed positions, and respace gaps", async () => {
  const ae = new FakeAe();
  ae.fonts = ["ArialMT", "WideFont-Bold"];
  ae.fontWidthScales.set("ArialMT", 1.0);
  ae.fontWidthScales.set("WideFont-Bold", 1.4);

  const t1 = ae.addLayerTo(12, "text", "GroupA");
  t1.text = { text: "OPEN", font: "ArialMT", size: 80, fill: [1, 1, 1], tracking: 50 };
  const pos1 = t1.properties.find((p) => p.path[1] === "ADBE Position")!;
  pos1.value = [300, 500];
  pos1.keys = [
    { time: 0, value: [300, 500], key: { frame: 0, value: [300, 500], interpolation: "linear" } },
    { time: 0.5, value: [300, 400], key: { frame: 15, value: [300, 400], interpolation: "linear" } }
  ];

  const t2 = ae.addLayerTo(12, "text", "GroupB");
  t2.text = { text: "TABLE", font: "ArialMT", size: 80, fill: [1, 1, 1], tracking: 50 };
  const pos2 = t2.properties.find((p) => p.path[1] === "ADBE Position")!;
  pos2.value = [540, 500];

  // Inspect before
  const beforeInspect = await ae.request({
    schemaVersion: 1,
    requestId: "insp_before",
    method: "inspectLayers",
    params: { compId: 12, layerIds: [t1.id, t2.id], measureFrame: 0 }
  });
  const beforeLayers = (beforeInspect.result.data as { layers: { world: { box: number[] } }[] })
    .layers;
  const oldBox1 = beforeLayers[0]!.world.box;
  const oldBox2 = beforeLayers[1]!.world.box;
  const oldGap = oldBox2[0]! - (oldBox1[0]! + oldBox1[2]!);
  const oldCenter1 = [oldBox1[0]! + oldBox1[2]! / 2, oldBox1[1]! + oldBox1[3]! / 2];

  const ctx = await capturePlanContext(ae, 12);
  const plan = compPlan(12, ctx.revision, [
    {
      op: "fitFont",
      layers: [{ id: t1.id }, { id: t2.id }],
      font: "WideFont-Bold",
      keep: "width",
      respace: true,
      frame: 0
    }
  ]);
  const compiled = compilePlan(plan, ctx);
  assert.deepEqual(checkTargets(compiled.batch.operations, {}), [t1.id, t2.id]);

  const res = await applyPlan(ae, plan, ctx, { requestId: "req_fitfont_1" });
  assert.equal(res.status, "ok", JSON.stringify(res.error));
  const report = (
    res.data as {
      fitFonts: {
        layers: {
          layerId: number;
          oldSize: number;
          newSize: number;
          oldWidth: number;
          newWidth: number;
        }[];
      }[];
    }
  ).fitFonts[0]!;
  assert.equal(report.layers.length, 2);
  assert.ok(report.layers[0]!.newSize < report.layers[0]!.oldSize, "wider font shrinks size");
  assert.ok(
    Math.abs(report.layers[0]!.newWidth - report.layers[0]!.oldWidth) / report.layers[0]!.oldWidth <
      0.01,
    "width kept within 1%"
  );

  // Inspect after
  const afterInspect = await ae.request({
    schemaVersion: 1,
    requestId: "insp_after",
    method: "inspectLayers",
    params: { compId: 12, layerIds: [t1.id, t2.id], measureFrame: 0 }
  });
  const afterLayers = (afterInspect.result.data as { layers: { world: { box: number[] } }[] })
    .layers;
  const newBox1 = afterLayers[0]!.world.box;
  const newBox2 = afterLayers[1]!.world.box;
  const newGap = newBox2[0]! - (newBox1[0]! + newBox1[2]!);
  const newCenter1 = [newBox1[0]! + newBox1[2]! / 2, newBox1[1]! + newBox1[3]! / 2];

  assert.ok(Math.abs(newGap - oldGap) < 0.5, "respace gap kept within 0.5 px");
  assert.ok(Math.abs(newCenter1[0]! - oldCenter1[0]!) < 0.5, "centre X kept within 0.5 px");
  assert.ok(Math.abs(newCenter1[1]! - oldCenter1[1]!) < 0.5, "centre Y kept within 0.5 px");
  // Keyed position shifted consistently: key 1 and key 2 retain exact 100 px Y difference
  const k0 = pos1.keys[0]!.value as [number, number];
  const k1 = pos1.keys[1]!.value as [number, number];
  assert.ok(Math.abs(k0[0] - k1[0]) < 1e-6 && Math.abs(k0[1] - k1[1] - 100) < 1e-6);
});

test("fitFont refuses missing font, non-text, multi-style text, and keyed scale/rotation", async () => {
  const ae = new FakeAe();
  ae.fonts = ["ArialMT", "Inter-Bold"];
  const txt = ae.addLayerTo(12, "text", "T");
  const shape = ae.addLayerTo(12, "shape", "S");
  let ctx = await capturePlanContext(ae, 12);

  // Missing font
  assert.equal(
    validatePlan(
      compPlan(12, ctx.revision, [{ op: "fitFont", layers: [{ id: txt.id }], font: "NoSuchFont" }]),
      ctx
    )?.code,
    "FONT_MISSING"
  );

  // Non-text layer
  assert.equal(
    validatePlan(
      compPlan(12, ctx.revision, [
        { op: "fitFont", layers: [{ id: shape.id }], font: "Inter-Bold" }
      ]),
      ctx
    )?.code,
    "UNSUPPORTED"
  );

  // Keyed scale
  ae.edit(txt, (l) => {
    const scale = l.properties.find((p) => p.path[1] === "ADBE Scale")!;
    scale.keys.push({
      time: 0,
      value: [100, 100],
      key: { frame: 0, value: [100, 100], interpolation: "linear" }
    });
  });
  ctx = await capturePlanContext(ae, 12);
  assert.equal(
    validatePlan(
      compPlan(12, ctx.revision, [{ op: "fitFont", layers: [{ id: txt.id }], font: "Inter-Bold" }]),
      ctx
    )?.code,
    "UNSUPPORTED"
  );

  // Multi-style text (native preflight refusal)
  ae.edit(txt, (l) => {
    l.properties.find((p) => p.path[1] === "ADBE Scale")!.keys = [];
    l.text!.multiStyle = true;
  });
  ctx = await capturePlanContext(ae, 12);
  const multiRes = await applyPlan(
    ae,
    compPlan(12, ctx.revision, [{ op: "fitFont", layers: [{ id: txt.id }], font: "Inter-Bold" }]),
    ctx,
    { requestId: "req_multistyle" }
  );
  assert.equal(multiRes.status, "error");
  assert.equal(multiRes.error?.code, "UNSUPPORTED");
  assert.equal(multiRes.error?.partialChanges, false);
});

test("recolor skips solid shared with a locked layer with reason locked regardless of layers, and skips deleted layers", async () => {
  const ae = new FakeAe();
  // Two solid layers sharing the same red SolidSource; one is locked.
  const s1 = ae.addLayerTo(12, "footage", "RedSolid1");
  const s2 = ae.addLayerTo(12, "footage", "RedSolid2");
  const solidItemId = 7001;
  ae.items.set(solidItemId, {
    kind: "footage",
    id: solidItemId,
    name: "RedSolid",
    parentId: 1,
    comment: "",
    size: [100, 100],
    fill: [1, 0, 0],
    pixelAspect: 1,
    durationSeconds: 0
  });
  ae.edit(s1, (l) => {
    l.sourceId = solidItemId;
  });
  ae.edit(s2, (l) => {
    l.sourceId = solidItemId;
    l.locked = true;
  });

  // Whole-comp recolor: solid shared with locked s2 is skipped with reason "locked".
  let ctx = await capturePlanContext(ae, 12);
  const whole = await applyPlan(
    ae,
    compPlan(12, ctx.revision, [{ op: "recolor", map: { "#FF0000": "#0000FF" } }]),
    ctx,
    { requestId: "rec-locked-whole" }
  );
  assert.equal(whole.status, "ok", JSON.stringify(whole.error));
  const wholeRec = (
    whole.data as {
      recolored: { totalWrites: number; skipped: { category: string; reason: string }[] }[];
    }
  ).recolored[0]!;
  assert.equal(wholeRec.totalWrites, 0);
  assert.ok(wholeRec.skipped.some((s) => s.category === "solids" && s.reason === "locked"));

  // Explicit layers=[s1]: still skipped with reason "locked" (not recolored).
  ctx = await capturePlanContext(ae, 12);
  const explicit = await applyPlan(
    ae,
    compPlan(12, ctx.revision, [
      { op: "recolor", map: { "#FF0000": "#0000FF" }, layers: [{ id: s1.id }] }
    ]),
    ctx,
    { requestId: "rec-locked-explicit" }
  );
  assert.equal(explicit.status, "ok", JSON.stringify(explicit.error));
  const expRec = (
    explicit.data as {
      recolored: { totalWrites: number; skipped: { category: string; reason: string }[] }[];
    }
  ).recolored[0]!;
  assert.equal(expRec.totalWrites, 0);
  assert.ok(expRec.skipped.some((s) => s.category === "solids" && s.reason === "locked"));

  // Item 10: whole-comp recolor skips layers deleted earlier in the same plan.
  const ownedShape = ae.addLayerTo(12, "shape", "DelMe", "AEMotionAgent:v1 task=t0");
  ae.edit(ownedShape, (l) => {
    l.vectors = [fakePaint("fill", [1, 0, 0])];
  });
  ctx = await capturePlanContext(ae, 12);
  const delThenRec = await applyPlan(
    ae,
    compPlan(12, ctx.revision, [
      { op: "delete", layer: { id: ownedShape.id } },
      { op: "recolor", map: { "#FF0000": "#00FF00" } }
    ]),
    ctx,
    { requestId: "rec-after-del" }
  );
  assert.equal(delThenRec.status, "ok", JSON.stringify(delThenRec.error));
  assert.equal(
    (delThenRec.data as { recolored: { totalWrites: number }[] }).recolored[0]!.totalWrites,
    0
  );
});

test("fitFont refuses same-plan {ref} targets in validator and ES3 host", async () => {
  const ae = new FakeAe();
  ae.fonts = ["ArialMT", "Inter-Bold"];
  const ctx = await capturePlanContext(ae, 12);
  const err = validatePlan(
    compPlan(12, ctx.revision, [
      {
        op: "createText",
        ref: "t",
        name: "T",
        text: "Hello",
        position: [200, 200],
        style: { font: "ArialMT", size: 40, fill: "#FFFFFF" }
      },
      { op: "fitFont", layers: [{ ref: "t" }], font: "Inter-Bold" }
    ]),
    ctx
  );
  assert.equal(err?.code, "UNSUPPORTED");
  assert.equal(err?.operationIndex, 1);

  // ES3 host preflight also refuses same-plan {ref} targets.
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const rev = JSON.parse(
    runInContext(
      '$.global.AEMotionAgent.execute(JSON.stringify({schemaVersion:1,requestId:"i",method:"inspectComp",params:{compId:12}}))',
      vm
    ) as string
  ).revision as string;
  const hostRes = JSON.parse(
    runInContext(
      "$.global.AEMotionAgent.execute(" +
        JSON.stringify(
          JSON.stringify({
            schemaVersion: 1,
            requestId: "ff",
            method: "applyBatch",
            params: {
              batch: {
                schemaVersion: 1,
                taskId: "t_ff",
                summary: "fit ref",
                compId: 12,
                expectRevision: rev,
                operations: [
                  {
                    op: "createText",
                    ref: "t",
                    name: "T",
                    text: "Hello",
                    position: [200, 200],
                    style: { font: "ArialMT", size: 40, fill: [1, 1, 1] }
                  },
                  {
                    op: "fitFont",
                    layers: [{ ref: "t" }],
                    font: "ArialMT",
                    keep: "width",
                    respace: false,
                    frame: 0
                  }
                ]
              }
            }
          })
        ) +
        ")",
      vm
    ) as string
  ) as { error?: { code: string; operationIndex?: number } };
  assert.equal(hostRes.error?.code, "UNSUPPORTED");
  assert.equal(hostRes.error?.operationIndex, 1);
});

test("ES3 preflightCenterAnchor and preflightFitFont use / model keys and refuse after setExpression", () => {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `
    groupDepth = 1;
    app.project.expressionEngine = "javascript-1.0";
    var txt = makeLayer("text");
    txt.name = "Txt";
    allLayers.push(txt);
    var tf = txt.property("ADBE Transform Group");
    tf.property("ADBE Anchor Point").canSetExpression = true;
    tf.property("ADBE Position").canSetExpression = true;
    tf.property("ADBE Scale").canSetExpression = true;
    tf.property("ADBE Rotate Z").canSetExpression = true;
    groupDepth = 0;
    events = [];
    var txtId = txt.id;
    `,
    vm
  );
  const txtId = runInContext("txtId", vm) as number;
  const rev = JSON.parse(
    runInContext(
      '$.global.AEMotionAgent.execute(JSON.stringify({schemaVersion:1,requestId:"i",method:"inspectComp",params:{compId:12}}))',
      vm
    ) as string
  ).revision as string;
  const apply = (operations: unknown[]) =>
    JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({
              schemaVersion: 1,
              requestId: "ca",
              method: "applyBatch",
              params: {
                batch: {
                  schemaVersion: 1,
                  taskId: "t_ca",
                  summary: "ca",
                  compId: 12,
                  expectRevision: rev,
                  operations
                }
              }
            })
          ) +
          ")",
        vm
      ) as string
    ) as { error?: { code: string; operationIndex?: number } };

  // setKeyframes on Scale then centerAnchor must refuse (real "/" model key).
  const keyedScale = apply([
    {
      op: "setKeyframes",
      layer: { id: txtId },
      path: ["ADBE Transform Group", "ADBE Scale"],
      keys: [
        { frame: 0, value: [100, 100], interpolation: "linear" },
        { frame: 10, value: [120, 120], interpolation: "linear" }
      ]
    },
    { op: "centerAnchor", layer: { id: txtId }, frame: 0 }
  ]);
  assert.equal(keyedScale.error?.code, "UNSUPPORTED");
  assert.equal(keyedScale.error?.operationIndex, 1);

  // setExpression on Position then centerAnchor must refuse.
  const exprCenter = apply([
    {
      op: "setExpression",
      layer: { id: txtId },
      effect: null,
      property: ["ADBE Transform Group", "ADBE Position"],
      expression: "value"
    },
    { op: "centerAnchor", layer: { id: txtId }, frame: 0 }
  ]);
  assert.equal(exprCenter.error?.code, "UNSUPPORTED");
  assert.equal(exprCenter.error?.operationIndex, 1);

  // setExpression on Anchor Point then fitFont must refuse.
  const exprFit = apply([
    {
      op: "setExpression",
      layer: { id: txtId },
      effect: null,
      property: ["ADBE Transform Group", "ADBE Anchor Point"],
      expression: "value"
    },
    {
      op: "fitFont",
      layers: [{ id: txtId }],
      font: "ArialMT",
      keep: "width",
      respace: false,
      frame: 0
    }
  ]);
  assert.equal(exprFit.error?.code, "UNSUPPORTED");
  assert.equal(exprFit.error?.operationIndex, 1);
});

test("plan-executor keeps unexpected-change check when recolor is in a plan", async () => {
  let sneakyId = 0;
  class SneakyRecolorHost extends FakeAe {
    mode: "extraChanged" | "outOfScope" = "extraChanged";
    override async request(req: Parameters<FakeAe["request"]>[0], pin?: string) {
      const reply = await super.request(req, pin);
      if (req.method === "applyBatch" && reply.result.status === "ok") {
        if (this.mode === "extraChanged") {
          reply.result.changedLayerIds.push(sneakyId);
        } else {
          const rec = (
            reply.result.data as {
              recolored: { byComp: { changedLayerIds: number[] }[] }[];
            }
          ).recolored[0]!;
          rec.byComp[0]!.changedLayerIds.push(sneakyId);
          reply.result.changedLayerIds.push(sneakyId);
        }
      }
      return reply;
    }
  }
  const host = new SneakyRecolorHost();
  const s1 = host.addLayerTo(12, "shape", "S1");
  const s2 = host.addLayerTo(12, "shape", "S2");
  sneakyId = s2.id;
  host.edit(s1, (l) => {
    l.vectors = [fakePaint("fill", [1, 0, 0])];
  });
  const ctx = await capturePlanContext(host, 12);

  // Unexpected changedLayerId not reported by recolor -> PROTOCOL_MISMATCH.
  const res1 = await applyPlan(
    host,
    compPlan(12, ctx.revision, [
      { op: "recolor", map: { "#FF0000": "#00FF00" }, layers: [{ id: s1.id }] }
    ]),
    ctx,
    { requestId: "rec-sneaky-1" }
  );
  assert.equal(res1.status, "partial");
  assert.equal(res1.error?.code, "PROTOCOL_MISMATCH");

  // recolor reports a layer outside its explicit layers filter -> PROTOCOL_MISMATCH.
  host.mode = "outOfScope";
  const ctx2 = await capturePlanContext(host, 12);
  const res2 = await applyPlan(
    host,
    compPlan(12, ctx2.revision, [
      { op: "recolor", map: { "#00FF00": "#0000FF" }, layers: [{ id: s1.id }] }
    ]),
    ctx2,
    { requestId: "rec-sneaky-2" }
  );
  assert.equal(res2.status, "partial");
  assert.equal(res2.error?.code, "PROTOCOL_MISMATCH");
});

test("plan-executor accepts a recolor whose chosen comps include one without listed layers or changes", async () => {
  class AllCompsHost extends FakeAe {
    emptyComp = 0;
    override async request(req: Parameters<FakeAe["request"]>[0], pin?: string) {
      const reply = await super.request(req, pin);
      if (req.method === "applyBatch" && reply.result.status === "ok") {
        const rec = (
          reply.result.data as {
            recolored: { byComp: Record<string, unknown>[] }[];
          }
        ).recolored[0]!;
        // The host reports every chosen comp, also one with no writes.
        if (!rec.byComp.some((entry) => entry.compId === this.emptyComp))
          rec.byComp.push({ compId: this.emptyComp, writes: 0, counts: {}, changedLayerIds: [] });
      }
      return reply;
    }
  }
  const host = new AllCompsHost();
  host.emptyComp = host.addComp(20, "Comp B").id;
  const s1 = host.addLayerTo(12, "shape", "S1");
  host.edit(s1, (l) => {
    l.vectors = [fakePaint("fill", [1, 0, 0])];
  });
  const projCtx = await captureProjectContext(host);
  const res = await applyPlan(
    host,
    projectPlan(projCtx.revision, [
      {
        op: "recolor",
        map: { "#FF0000": "#00FF00" },
        comps: [12, host.emptyComp],
        layers: [{ compId: 12, id: s1.id }]
      }
    ]),
    projCtx,
    { requestId: "rec-all-comps" }
  );
  assert.equal(res.status, "ok", JSON.stringify(res.error));
});

test("ES3 host recolours mixed-colour text per character run, not the whole document", () => {
  const GREEN = [0, 1, 0];
  const BLUE = [0, 0, 1];
  const ORANGE = [1, 0.647, 0];
  const PURPLE = [0.502, 0, 0.502];
  const redToGreen = [{ from: "#FF0000", to: "#00FF00", rgb: GREEN }];

  // Each scenario gets a fresh stub VM so earlier recolours cannot cross-talk.
  function scenario(setup: string, map: { from: string; to: string; rgb: number[] }[]) {
    const vm = createContext({});
    runInContext(nativeStub, vm);
    runInContext(hostSource(), vm);
    const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
    function call(method: string, params: unknown = {}): HostResult {
      const json = JSON.stringify({ schemaVersion: 1, requestId: "rc", method, params });
      const result: unknown = JSON.parse(
        evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
      );
      assert.ok(validateHostResult(result), JSON.stringify(result));
      return result;
    }
    evaluate(`
      groupDepth = 1;
      function textLayer(name, text, chars) {
        var l = makeLayer("text"); l.name = name; l.selected = false;
        l.sourceText.value.text = text;
        l.sourceText.value.chars = chars;
        allLayers.push(l);
        return l;
      }
      var RED = [1, 0, 0], GREEN = [0, 1, 0], BLUE = [0, 0, 1];
      var ORANGE = [1, 0.647, 0], PURPLE = [0.502, 0, 0.502];
      ${setup}
      groupDepth = 0;
      events = [];
    `);
    const rev = call("inspectComp", { compId: 12 }).revision!;
    const result = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "t_rc",
        summary: "recolor mixed text",
        compId: 12,
        expectRevision: rev,
        operations: [{ op: "recolor", comps: [12], skipComps: null, layers: null, map }]
      }
    });
    const report = (result.data as { recolored: Record<string, unknown>[] }).recolored[0]!;
    const chars = (name: string, keyIndex: number | null = null) => {
      const docExpr =
        keyIndex === null
          ? `allLayers.filter(function (l) { return l.name === "${name}"; })[0].sourceText.value`
          : `allLayers.filter(function (l) { return l.name === "${name}"; })[0].sourceText.keys[${keyIndex}].value`;
      return JSON.parse(
        evaluate<string>(
          `JSON.stringify((${docExpr}).chars.map(function (c) { return [c.fill, c.stroke]; }))`
        )
      ) as [number[] | null, number[] | null][];
    };
    const textWrites = () =>
      evaluate<number>(
        "events.filter(function (e) { return e === 'text:value' || e === 'text:key'; }).length"
      );
    return { result, report, chars, textWrites, evaluate };
  }

  // A: mixed static text, first character matches — only that run is written.
  const a = scenario(
    `var mix = textLayer("Mix", "AB", [
       { fill: RED.slice(0), stroke: null },
       { fill: BLUE.slice(0), stroke: null }
     ]);`,
    redToGreen
  );
  assert.equal(a.result.status, "ok", JSON.stringify(a.result.error));
  assert.equal(a.report.totalWrites, 1);
  assert.deepEqual((a.report.counts as Record<string, number>).text, 1);
  assert.deepEqual(a.chars("Mix"), [
    [GREEN, null],
    [BLUE, null]
  ]);
  assert.equal(a.textWrites(), 1, "one native write for one counted write");

  // B: the first character not matching must not suppress the matching run.
  const b = scenario(
    `var mix = textLayer("Mix", "AB", [
       { fill: BLUE.slice(0), stroke: null },
       { fill: RED.slice(0), stroke: null }
     ]);`,
    redToGreen
  );
  assert.equal(b.result.status, "ok", JSON.stringify(b.result.error));
  assert.equal(b.report.totalWrites, 1);
  assert.deepEqual(b.chars("Mix"), [
    [BLUE, null],
    [GREEN, null]
  ]);

  // C: a swap inside one text stays simultaneous and counts one write per
  // document and attribute, however many runs.
  const c = scenario(
    `var swap = textLayer("Swap", "AB", [
       { fill: ORANGE.slice(0), stroke: null },
       { fill: PURPLE.slice(0), stroke: null }
     ]);`,
    [
      { from: "#FFA500", to: "#800080", rgb: PURPLE },
      { from: "#800080", to: "#FFA500", rgb: ORANGE }
    ]
  );
  assert.equal(c.result.status, "ok", JSON.stringify(c.result.error));
  assert.equal(c.report.totalWrites, 1);
  assert.deepEqual((c.report.counts as Record<string, number>).text, 1);
  assert.deepEqual(c.chars("Swap"), [
    [PURPLE, null],
    [ORANGE, null]
  ]);

  // D: every Source Text key is walked (the donor layer is never scanned:
  // makeLayer alone does not register it in the comp).
  const d = scenario(
    `var keyed = textLayer("Keyed", "AB", [
       { fill: RED.slice(0), stroke: null },
       { fill: BLUE.slice(0), stroke: null }
     ]);
     var donor = makeLayer("text");
     donor.sourceText.value.text = "CD";
     donor.sourceText.value.chars = [
       { fill: BLUE.slice(0), stroke: null },
       { fill: RED.slice(0), stroke: null }
     ];
     keyed.sourceText.keys = [
       { time: 0, value: keyed.sourceText.value },
       { time: 1 / 30, value: donor.sourceText.value }
     ];`,
    redToGreen
  );
  assert.equal(d.result.status, "ok", JSON.stringify(d.result.error));
  assert.equal(d.report.totalWrites, 2);
  assert.deepEqual((d.report.counts as Record<string, number>).text, 2);
  assert.deepEqual(d.chars("Keyed", 0), [
    [GREEN, null],
    [BLUE, null]
  ]);
  assert.deepEqual(d.chars("Keyed", 1), [
    [BLUE, null],
    [GREEN, null]
  ]);

  // E: uniform fill keeps the whole-document write; mixed stroke writes only
  // the stroked run and leaves the character without a stroke alone.
  const e = scenario(
    `var partial = textLayer("Partial", "AB", [
       { fill: RED.slice(0), stroke: RED.slice(0) },
       { fill: RED.slice(0), stroke: null }
     ]);`,
    redToGreen
  );
  assert.equal(e.result.status, "ok", JSON.stringify(e.result.error));
  assert.equal(e.report.totalWrites, 2);
  assert.deepEqual((e.report.counts as Record<string, number>).text, 2);
  assert.deepEqual(e.chars("Partial"), [
    [GREEN, GREEN],
    [GREEN, null]
  ]);

  // E2: a stroke that only starts after the first character is still found.
  const e2 = scenario(
    `var late = textLayer("Late", "AB", [
       { fill: BLUE.slice(0), stroke: null },
       { fill: BLUE.slice(0), stroke: RED.slice(0) }
     ]);`,
    redToGreen
  );
  assert.equal(e2.result.status, "ok", JSON.stringify(e2.result.error));
  assert.equal(e2.report.totalWrites, 1);
  assert.deepEqual(e2.chars("Late"), [
    [BLUE, null],
    [BLUE, GREEN]
  ]);

  // F: uniform text keeps the whole-document path and its single count.
  const f2 = scenario(
    `var uniform = textLayer("Uniform", "AB", [
       { fill: RED.slice(0), stroke: null },
       { fill: RED.slice(0), stroke: null }
     ]);`,
    redToGreen
  );
  assert.equal(f2.result.status, "ok", JSON.stringify(f2.result.error));
  assert.equal(f2.report.totalWrites, 1);
  assert.deepEqual(f2.chars("Uniform"), [
    [GREEN, null],
    [GREEN, null]
  ]);

  // G: mixed text beyond the contract text length limit is skipped with
  // reason "mixedColors" instead of being guessed.
  const g = scenario(
    `var long = makeLayer("text"); long.name = "Long"; long.selected = false;
     var longText = "", longChars = [], li;
     for (li = 0; li < 10001; li += 1) {
       longText += "x";
       longChars.push({ fill: (li % 2 === 0 ? RED : BLUE).slice(0), stroke: null });
     }
     long.sourceText.value.text = longText;
     long.sourceText.value.chars = longChars;
     allLayers.push(long);`,
    redToGreen
  );
  assert.equal(g.result.status, "ok", JSON.stringify(g.result.error));
  assert.equal(g.report.totalWrites, 0);
  const skipped = g.report.skipped as { category: string; reason: string }[];
  assert.ok(
    skipped.some((s) => s.category === "text" && s.reason === "mixedColors"),
    JSON.stringify(skipped)
  );
  assert.equal(
    g.evaluate<number>(
      "allLayers.filter(function (l) { return l.name === 'Long'; })[0].sourceText.value.chars.filter(function (c) { return c.fill && c.fill[1] === 1; }).length"
    ),
    0,
    "no long-text character was recolored"
  );
});
