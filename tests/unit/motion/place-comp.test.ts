import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  batchProblem,
  planProblem,
  type EditPlan,
  type HostBatch
} from "@motion-mcp/contracts";
import {
  applyPlan,
  capturePlanContext,
  captureProjectContext,
  compilePlan,
  validatePlan
} from "@motion-mcp/core";
import { FakeAe } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

let reqSeq = 0;
const applyOpts = () => ({ requestId: "pc-req-" + ++reqSeq, dryRun: false });

function makePlan(compId: number, revision: string, operations: EditPlan["operations"]): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId, expectRevision: revision },
    intent: "placeComp test",
    assumptions: [],
    operations
  };
}

function runHostBatchValidator(batch: unknown): { ok: boolean; code: string | undefined } {
  const ctx = createContext({
    $: { global: {} },
    app: { version: "27.0", project: { revision: 1, numItems: 0, activeItem: null } }
  });
  runInContext(hostSource(), ctx);
  const reply = JSON.parse(
    runInContext(
      "$.global.AEMotionAgent.execute(" +
        JSON.stringify(
          JSON.stringify({
            schemaVersion: 1,
            requestId: "r-place-parity",
            method: "applyBatch",
            params: { batch }
          })
        ) +
        ")",
      ctx
    ) as string
  ) as { status: string; error?: { code: string } };
  return reply.status === "ok"
    ? { ok: true, code: undefined }
    : { ok: false, code: reply.error?.code };
}

test("placeComp planProblem accepts valid forms and rejects invalid fields or project target", () => {
  assert.equal(
    planProblem(makePlan(12, "r1-x", [{ op: "placeComp", ref: "screen", comp: 20 }])),
    undefined
  );
  assert.equal(
    planProblem(
      makePlan(12, "r1-x", [
        {
          op: "placeComp",
          ref: "screen",
          comp: 20,
          name: "Hero Screen",
          position: [640, 360],
          startFrame: 15,
          above: { id: 1 }
        }
      ])
    ),
    undefined
  );
  assert.equal(
    planProblem(makePlan(12, "r1-x", [{ op: "placeComp", ref: "screen", comp: 0 }]))?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    planProblem(
      makePlan(12, "r1-x", [{ op: "placeComp", ref: "screen", comp: 20, startFrame: -1 }])
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    planProblem({
      schemaVersion: 1,
      target: { project: true, expectRevision: "r1-p" },
      intent: "bad project placeComp",
      assumptions: [],
      operations: [{ op: "placeComp", ref: "screen", comp: 20 }]
    })?.code,
    "VALIDATION_FAILED"
  );
});

test("Node and ES3 batch validation parity for placeComp refusals", () => {
  const cases: [string, HostBatch, string][] = [
    [
      "comp id 0",
      {
        schemaVersion: 1,
        taskId: "t1",
        summary: "x",
        compId: 12,
        expectRevision: "r1-x",
        operations: [
          {
            op: "placeComp",
            ref: "s1",
            comp: 0,
            name: null,
            position: null,
            startFrame: 0,
            above: null
          }
        ]
      },
      "INVALID_VALUE"
    ],
    [
      "negative startFrame",
      {
        schemaVersion: 1,
        taskId: "t2",
        summary: "x",
        compId: 12,
        expectRevision: "r1-x",
        operations: [
          {
            op: "placeComp",
            ref: "s1",
            comp: 20,
            name: null,
            position: null,
            startFrame: -5,
            above: null
          }
        ]
      },
      "INVALID_VALUE"
    ],
    [
      "forward above ref",
      {
        schemaVersion: 1,
        taskId: "t3",
        summary: "x",
        compId: 12,
        expectRevision: "r1-x",
        operations: [
          {
            op: "placeComp",
            ref: "s1",
            comp: 20,
            name: null,
            position: null,
            startFrame: 0,
            above: { ref: "later" }
          }
        ]
      },
      "VALIDATION_FAILED"
    ],
    [
      "project-scoped batch",
      {
        schemaVersion: 1,
        taskId: "t4",
        summary: "x",
        compId: null,
        expectRevision: "r1-p",
        operations: [
          {
            op: "placeComp",
            ref: "s1",
            comp: 20,
            name: null,
            position: null,
            startFrame: 0,
            above: null
          }
        ]
      },
      "VALIDATION_FAILED"
    ]
  ];
  for (const [label, batch, expected] of cases) {
    const nodeIssue = batchProblem(batch);
    const es3Issue = runHostBatchValidator(batch);
    assert.equal(nodeIssue?.code, expected, "Node mismatch for: " + label);
    assert.equal(es3Issue.code, expected, "ES3 mismatch for: " + label);
  }
});

test("validatePlan checks self-placement, startFrame bounds, and above layer existence", async () => {
  const fake = new FakeAe();
  const ctx = await capturePlanContext(fake, 12);

  // Self placement refused in validator (so dryRun catches it)
  const selfIssue = validatePlan(
    makePlan(12, ctx.revision, [{ op: "placeComp", ref: "self", comp: 12 }]),
    ctx
  );
  assert.equal(selfIssue?.code, "UNSUPPORTED");

  // startFrame outside comp duration (10s at 30fps = 300 frames -> frame 300 is outside)
  const oobIssue = validatePlan(
    makePlan(12, ctx.revision, [{ op: "placeComp", ref: "late", comp: 99, startFrame: 300 }]),
    ctx
  );
  assert.equal(oobIssue?.code, "INVALID_VALUE");

  // Missing above layer
  const missingAbove = validatePlan(
    makePlan(12, ctx.revision, [{ op: "placeComp", ref: "s", comp: 99, above: { id: 99999 } }]),
    ctx
  );
  assert.equal(missingAbove?.code, "LAYER_NOT_FOUND");

  // Valid compile produces canonical null defaults
  const compiled = compilePlan(
    makePlan(12, ctx.revision, [
      { op: "placeComp", ref: "screen", comp: 99 },
      {
        op: "setKeyframes",
        layer: { ref: "screen" },
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "easeOut" },
          { frame: 15, value: 100, ease: "easeIn" }
        ]
      }
    ]),
    ctx
  );
  assert.deepEqual(compiled.batch.operations[0], {
    op: "placeComp",
    ref: "screen",
    comp: 99,
    name: null,
    position: null,
    startFrame: 0,
    above: null
  });
});

test("FakeAe applies placeComp with defaults, explicit options, above ordering, and follow-up animation", async () => {
  const fake = new FakeAe();
  // Create a source comp ("Figma Screen") via project plan
  const projCtx = await captureProjectContext(fake);
  const createRes = await applyPlan(
    fake,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: projCtx.revision },
      intent: "Create source screen comp",
      assumptions: [],
      operations: [
        {
          op: "createComp",
          ref: "screenComp",
          name: "Figma Screen",
          size: [390, 844],
          frameRate: 30,
          durationFrames: 150
        }
      ]
    },
    projCtx,
    applyOpts()
  );
  assert.equal(createRes.status, "ok");
  const screenCompId = (createRes.data as { createdCompRefs: Record<string, number> })
    .createdCompRefs.screenComp!;
  const sourceBefore = (
    await fake.request({
      schemaVersion: 1,
      requestId: "q1",
      method: "inspectComp",
      params: { compId: screenCompId }
    })
  ).result;

  // Create a base shape layer in comp 12 so we can test `above: {id}`
  const ctx0 = await capturePlanContext(fake, 12);
  const baseRes = await applyPlan(
    fake,
    makePlan(12, ctx0.revision, [
      {
        op: "createShape",
        ref: "base",
        shape: "rect",
        size: [200, 200],
        fill: "#224466",
        position: [960, 540]
      }
    ]),
    ctx0,
    applyOpts()
  );
  assert.equal(baseRes.status, "ok");

  // Target comp 12: inspect, then place screenComp twice (defaults + explicit options with above)
  const ctx = await capturePlanContext(fake, 12);
  const existingLayerId = ctx.layers[0]!.id;
  const res = await applyPlan(
    fake,
    makePlan(12, ctx.revision, [
      { op: "placeComp", ref: "s1", comp: screenCompId },
      {
        op: "placeComp",
        ref: "s2",
        comp: screenCompId,
        name: "Screen Copy",
        position: [400, 300],
        startFrame: 30,
        above: { id: existingLayerId }
      },
      {
        op: "setKeyframes",
        layer: { ref: "s1" },
        property: "scale",
        keys: [
          { frame: 0, value: [80, 80], ease: "easeOut" },
          { frame: 15, value: [100, 100], ease: "easeIn" }
        ]
      }
    ]),
    ctx,
    applyOpts()
  );
  assert.equal(res.status, "ok", JSON.stringify(res.error));
  const data = res.data as {
    createdRefs: Record<string, number>;
    createdItemIds: number[];
    createdSourceRefs: Record<string, number>;
    createdFolderIds: number[];
  };
  assert.equal(data.createdItemIds.length, 0);
  assert.deepEqual(data.createdSourceRefs, {});
  assert.equal(data.createdFolderIds.length, 0);

  const s1Id = data.createdRefs.s1!;
  const s2Id = data.createdRefs.s2!;
  const inspected = (
    await fake.request({
      schemaVersion: 1,
      requestId: "q2",
      method: "inspectComp",
      params: { compId: 12 }
    })
  ).result;
  const layers = (inspected.data as { layers: { id: number; name: string; index: number }[] })
    .layers;
  // s1 placed at top (index 1); s2 placed directly above existingLayerId
  const s1Idx = layers.findIndex((l) => l.id === s1Id);
  const s2Idx = layers.findIndex((l) => l.id === s2Id);
  const exIdx = layers.findIndex((l) => l.id === existingLayerId);
  assert.equal(s1Idx, 0);
  assert.equal(s2Idx, exIdx - 1);

  const detail = (
    await fake.request({
      schemaVersion: 1,
      requestId: "q3",
      method: "inspectLayers",
      params: { compId: 12, layerIds: [s1Id, s2Id] }
    })
  ).result;
  const detLayers = (
    detail.data as {
      layers: {
        id: number;
        name: string;
        type: string;
        owned: boolean;
        startTime: number;
        inPoint: number;
        outPoint: number;
        properties: { path: string[]; value: unknown; keys: unknown[] }[];
      }[];
    }
  ).layers;
  const d1 = detLayers.find((l) => l.id === s1Id)!;
  const d2 = detLayers.find((l) => l.id === s2Id)!;
  assert.equal(d1.name, "Figma Screen");
  assert.equal(d1.type, "precomp");
  assert.equal(d1.owned, true);
  assert.equal(d1.startTime, 0);
  assert.deepEqual(d1.properties.find((p) => p.path[1] === "ADBE Position")!.value, [960, 540]);
  assert.equal(d1.properties.find((p) => p.path[1] === "ADBE Scale")!.keys.length, 2);

  assert.equal(d2.name, "Screen Copy");
  assert.equal(d2.startTime, 1);
  assert.deepEqual(d2.properties.find((p) => p.path[1] === "ADBE Position")!.value, [400, 300]);

  // Source comp untouched
  const sourceAfter = (
    await fake.request({
      schemaVersion: 1,
      requestId: "q4",
      method: "inspectComp",
      params: { compId: screenCompId }
    })
  ).result;
  assert.deepEqual(sourceAfter.data, sourceBefore.data);
});

test("FakeAe refuses unknown comp, non-comp item, self, direct and 2-level cycles, and depth limit", async () => {
  const fake = new FakeAe();
  // Create two extra comps A and B; put target (12) inside B, and B inside A -> placing A in 12 is a 2-level cycle
  const pCtx = await captureProjectContext(fake);
  const mk = await applyPlan(
    fake,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: pCtx.revision },
      intent: "Create cycle comps",
      assumptions: [],
      operations: [
        {
          op: "createComp",
          ref: "a",
          name: "CompA",
          size: [1920, 1080],
          frameRate: 30,
          durationFrames: 90
        },
        {
          op: "createComp",
          ref: "b",
          name: "CompB",
          size: [1920, 1080],
          frameRate: 30,
          durationFrames: 90
        }
      ]
    },
    pCtx,
    applyOpts()
  );
  assert.equal(mk.status, "ok");
  const { a: compA, b: compB } = (mk.data as { createdCompRefs: Record<string, number> })
    .createdCompRefs;

  // Put comp 12 inside compB
  let ctx = await capturePlanContext(fake, compB!);
  let res = await applyPlan(
    fake,
    makePlan(compB!, ctx.revision, [{ op: "placeComp", ref: "t", comp: 12 }]),
    ctx,
    applyOpts()
  );
  assert.equal(res.status, "ok");

  // Put compB inside compA
  ctx = await capturePlanContext(fake, compA!);
  res = await applyPlan(
    fake,
    makePlan(compA!, ctx.revision, [{ op: "placeComp", ref: "b", comp: compB! }]),
    ctx,
    applyOpts()
  );
  assert.equal(res.status, "ok");

  // Also create a solid in comp 12 so we have a real non-comp footage item id
  ctx = await capturePlanContext(fake, 12);
  const solidRes = await applyPlan(
    fake,
    makePlan(12, ctx.revision, [
      { op: "createSolid", ref: "sol", size: [100, 100], fill: "#FF0000", position: [100, 100] }
    ]),
    ctx,
    applyOpts()
  );
  assert.equal(solidRes.status, "ok");
  const footageItemId = (solidRes.data as { createdSourceRefs: Record<string, number> })
    .createdSourceRefs.sol!;

  ctx = await capturePlanContext(fake, 12);
  // 1. Unknown comp id
  const unknown = await applyPlan(
    fake,
    makePlan(12, ctx.revision, [{ op: "placeComp", ref: "x", comp: 999999 }]),
    ctx,
    applyOpts()
  );
  assert.equal(unknown.status, "error");
  assert.equal(unknown.error?.code, "COMP_NOT_FOUND");
  assert.equal(unknown.error?.partialChanges, false);

  // 2. Non-comp item id
  const nonComp = await applyPlan(
    fake,
    makePlan(12, ctx.revision, [{ op: "placeComp", ref: "x", comp: footageItemId }]),
    ctx,
    applyOpts()
  );
  assert.equal(nonComp.status, "error");
  assert.equal(nonComp.error?.code, "INVALID_VALUE");

  // 3. Direct cycle (compB contains 12)
  const direct = await applyPlan(
    fake,
    makePlan(12, ctx.revision, [{ op: "placeComp", ref: "x", comp: compB! }]),
    ctx,
    applyOpts()
  );
  assert.equal(direct.status, "error");
  assert.equal(direct.error?.code, "UNSUPPORTED");

  // 4. Two-level nested cycle (compA -> compB -> 12)
  const nested = await applyPlan(
    fake,
    makePlan(12, ctx.revision, [{ op: "placeComp", ref: "x", comp: compA! }]),
    ctx,
    applyOpts()
  );
  assert.equal(nested.status, "error");
  assert.equal(nested.error?.code, "UNSUPPORTED");

  // 5. Depth limit: chain of compNestDepth + 2 comps
  const chainLength = BATCH_CONTRACT.limits.compNestDepth + 2;
  const pCtx2 = await captureProjectContext(fake);
  const chainCreate = await applyPlan(
    fake,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: pCtx2.revision },
      intent: "Create deep chain",
      assumptions: [],
      operations: Array.from({ length: chainLength }, (_, idx) => ({
        op: "createComp" as const,
        ref: "c" + idx,
        size: [100, 100] as [number, number],
        frameRate: 30,
        durationFrames: 30
      }))
    },
    pCtx2,
    applyOpts()
  );
  assert.equal(chainCreate.status, "ok");
  const chainRefs = (chainCreate.data as { createdCompRefs: Record<string, number> })
    .createdCompRefs;
  for (let idx = 0; idx < chainLength - 1; idx += 1) {
    const parentId = chainRefs["c" + idx]!;
    const childId = chainRefs["c" + (idx + 1)]!;
    const cCtx = await capturePlanContext(fake, parentId);
    const step = await applyPlan(
      fake,
      makePlan(parentId, cCtx.revision, [{ op: "placeComp", ref: "n", comp: childId }]),
      cCtx,
      applyOpts()
    );
    assert.equal(step.status, "ok");
  }
  const deepCtx = await capturePlanContext(fake, 12);
  const deepRes = await applyPlan(
    fake,
    makePlan(12, deepCtx.revision, [{ op: "placeComp", ref: "tooDeep", comp: chainRefs.c0! }]),
    deepCtx,
    applyOpts()
  );
  assert.equal(deepRes.status, "error");
  assert.equal(deepRes.error?.code, "LIMIT_EXCEEDED");
});

test("ES3 host stub executes placeComp with defaults, above, cycle refusals, undo group and selection restore", () => {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `
    var comp = app.project.item(1);
    var sentinelLayer = makeLayer("shape");
    sentinelLayer.name = "Sentinel";
    sentinelLayer.containingComp = comp;
    allLayers.push(sentinelLayer);
    function makeComp(id, name, w, h, dur) {
      var c = new CompItem();
      c.id = id;
      c.name = name;
      c.width = w;
      c.height = h;
      c.pixelAspect = 1;
      c.frameRate = 30;
      c.frameDuration = 1 / 30;
      c.duration = dur;
      c.time = 0;
      c.comment = "";
      var ls = [];
      c.layers = {
        add: function (src) {
          write("place:comp");
          var l = makeLayer("precomp");
          l.name = src.name;
          l.source = src;
          l.containingComp = c;
          l.startTime = 0;
          l.inPoint = 0;
          l.outPoint = src.duration;
          l.moveBefore = function (other) {
            var from = ls.indexOf(l), to = ls.indexOf(other);
            if (from >= 0 && to >= 0) {
              ls.splice(from, 1);
              to = ls.indexOf(other);
              ls.splice(to, 0, l);
            }
          };
          ls.forEach(function (other) { other.selected = false; });
          ls.unshift(l);
          return l;
        }
      };
      Object.defineProperty(c, "numLayers", { get: function () { return ls.length; } });
      c.layer = function (idx) { return ls[idx - 1]; };
      c._layers = ls;
      nativeItems.push(c);
      app.project.numItems = nativeItems.length;
      return c;
    }

    var srcComp = makeComp(201, "Screen_Home", 390, 844, 5);
    var userLayerInSrc = makeLayer("shape");
    userLayerInSrc.comment = "user layer";
    userLayerInSrc.containingComp = srcComp;
    srcComp._layers.push(userLayerInSrc);

    var midComp = makeComp(202, "MidComp", 1920, 1080, 5);
    var midLayer = makeLayer("precomp");
    midLayer.source = comp;
    midLayer.containingComp = midComp;
    midComp._layers.push(midLayer);

    var outerComp = makeComp(203, "OuterComp", 1920, 1080, 5);
    var outerLayer = makeLayer("precomp");
    outerLayer.source = midComp;
    outerLayer.containingComp = outerComp;
    outerComp._layers.push(outerLayer);

    var footageItem = new FootageItem();
    footageItem.id = 204;
    footageItem.name = "NotAComp.png";
    nativeItems.push(footageItem);
    app.project.numItems = nativeItems.length;

    comp.layers.add = function (src) {
      write("place:comp");
      var l = makeLayer("precomp");
      l.name = src.name;
      l.source = src;
      l.containingComp = comp;
      l.startTime = 0;
      l.inPoint = 0;
      l.outPoint = src.duration;
      l.moveBefore = function (other) {
        var from = allLayers.indexOf(l), to = allLayers.indexOf(other);
        if (from >= 0 && to >= 0) {
          allLayers.splice(from, 1);
          to = allLayers.indexOf(other);
          allLayers.splice(to, 0, l);
        }
      };
      allLayers.forEach(function (other) { other.selected = false; });
      allLayers.unshift(l);
      return l;
    };
    var sentinelId = allLayers[0].id;
    allLayers.forEach(function (l) { l.selected = l.id === sentinelId; });
    events = [];
    `,
    vm
  );

  const inspect = () =>
    JSON.parse(
      runInContext(
        '$.global.AEMotionAgent.execute(JSON.stringify({schemaVersion:1,requestId:"i",method:"inspectComp",params:{compId:12}}))',
        vm
      ) as string
    ) as { revision: string };
  const apply = (operations: unknown[]) =>
    JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({
              schemaVersion: 1,
              requestId: "pc",
              method: "applyBatch",
              params: {
                batch: {
                  schemaVersion: 1,
                  taskId: "pc_test",
                  summary: "placeComp test",
                  compId: 12,
                  expectRevision: inspect().revision,
                  operations
                }
              }
            })
          ) +
          ")",
        vm
      ) as string
    ) as {
      status: string;
      data?: { createdRefs: Record<string, number>; createdItemIds: number[] };
      error?: { code: string; partialChanges: boolean };
    };

  const sentinelId = runInContext("sentinelId", vm) as number;

  // Refusals before mutation
  assert.equal(
    apply([
      {
        op: "placeComp",
        ref: "x",
        comp: 999,
        name: null,
        position: null,
        startFrame: 0,
        above: null
      }
    ]).error?.code,
    "COMP_NOT_FOUND"
  );
  assert.equal(
    apply([
      {
        op: "placeComp",
        ref: "x",
        comp: 204,
        name: null,
        position: null,
        startFrame: 0,
        above: null
      }
    ]).error?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    apply([
      {
        op: "placeComp",
        ref: "x",
        comp: 12,
        name: null,
        position: null,
        startFrame: 0,
        above: null
      }
    ]).error?.code,
    "UNSUPPORTED"
  );
  assert.equal(
    apply([
      {
        op: "placeComp",
        ref: "x",
        comp: 203,
        name: null,
        position: null,
        startFrame: 0,
        above: null
      }
    ]).error?.code,
    "UNSUPPORTED"
  );
  // Deleting placed comp that contains user layers in same plan is refused
  assert.equal(
    apply([
      {
        op: "placeComp",
        ref: "s",
        comp: 201,
        name: null,
        position: null,
        startFrame: 0,
        above: null
      },
      { op: "delete", layer: { ref: "s" } }
    ]).error?.code,
    "UNSUPPORTED"
  );

  // Success with defaults + explicit options + above
  runInContext("events = [];", vm);
  const ok = apply([
    {
      op: "placeComp",
      ref: "def",
      comp: 201,
      name: null,
      position: null,
      startFrame: 0,
      above: null
    },
    {
      op: "placeComp",
      ref: "opt",
      comp: 201,
      name: "Custom Screen",
      position: [500, 400],
      startFrame: 15,
      above: { id: sentinelId }
    }
  ]);
  assert.equal(ok.status, "ok", JSON.stringify(ok));
  assert.equal(ok.data?.createdItemIds.length, 0);
  const check = JSON.parse(
    runInContext(
      `JSON.stringify({
        beginCount: events.filter(function (e) { return e === "begin"; }).length,
        endCount: events.filter(function (e) { return e === "end"; }).length,
        selectedIds: comp.selectedLayers.map(function (l) { return l.id; }),
        srcComment: srcComp.comment,
        srcLayers: srcComp.numLayers,
        order: allLayers.map(function (l) { return { id: l.id, name: l.name, startTime: l.startTime, pos: l.transforms["ADBE Position"].value, comment: l.comment }; })
      })`,
      vm
    ) as string
  ) as {
    beginCount: number;
    endCount: number;
    selectedIds: number[];
    srcComment: string;
    srcLayers: number;
    order: { id: number; name: string; startTime: number; pos: number[]; comment: string }[];
  };
  assert.equal(check.beginCount, 1);
  assert.equal(check.endCount, 1);
  assert.deepEqual(check.selectedIds, [sentinelId]);
  assert.equal(check.srcComment, "");
  assert.equal(check.srcLayers, 1);
  assert.equal(check.order[0]!.id, ok.data!.createdRefs.def);
  assert.equal(check.order[0]!.name, "Screen_Home");
  assert.deepEqual(check.order[0]!.pos, [1920, 1080, 0]); // native 3-element spatial value
  assert.match(check.order[0]!.comment, /AEMotionAgent:v1/);
  const optIdx = check.order.findIndex((l) => l.id === ok.data!.createdRefs.opt);
  const sentIdx = check.order.findIndex((l) => l.id === sentinelId);
  assert.equal(optIdx, sentIdx - 1);
  assert.equal(check.order[optIdx]!.name, "Custom Screen");
  assert.equal(check.order[optIdx]!.startTime, 0.5);
  assert.deepEqual(check.order[optIdx]!.pos, [500, 400, 0]);
});
