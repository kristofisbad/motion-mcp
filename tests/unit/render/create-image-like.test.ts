import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  HOST_CONTRACT,
  batchProblem,
  planProblem,
  type EditPlan,
  type HostBatch
} from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext, captureProjectContext } from "@motion-mcp/core";
import { FakeAe, setFakeThreeD } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

const IMG = "C:\\Users\\owner\\depth.png";

function makeCompPlan(
  compId: number,
  revision: string,
  operations: EditPlan["operations"]
): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId, expectRevision: revision },
    intent: "createImage like test",
    assumptions: [],
    operations
  };
}

function makeProjectPlan(revision: string, operations: EditPlan["operations"]): EditPlan {
  return {
    schemaVersion: 1,
    target: { project: true, expectRevision: revision },
    intent: "cross-comp createImage like test",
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
            requestId: "r-parity",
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

test("createImage without like still requires position; with like position is optional", () => {
  const missingPos = planProblem({
    schemaVersion: 1,
    target: { compId: 12, expectRevision: "r1-x" },
    intent: "missing position",
    assumptions: [],
    operations: [{ op: "createImage", ref: "img", file: IMG }]
  });
  assert.equal(missingPos?.code, "VALIDATION_FAILED");

  const withLike = planProblem({
    schemaVersion: 1,
    target: { compId: 12, expectRevision: "r1-x" },
    intent: "with like",
    assumptions: [],
    operations: [{ op: "createImage", ref: "img", file: IMG, like: { id: 1 } }]
  });
  assert.equal(withLike, undefined);

  const projectWithLike = planProblem({
    schemaVersion: 1,
    target: { project: true, expectRevision: "r1-p" },
    intent: "project with like",
    assumptions: [],
    operations: [{ op: "createImage", ref: "img", file: IMG, like: { compId: 12, id: 1 } }]
  });
  assert.equal(projectWithLike, undefined);
});

test("Node and ES3 batch validation parity for createImage like refusals", () => {
  const cases: [string, HostBatch, string][] = [
    [
      "neither position nor like",
      {
        schemaVersion: 1,
        taskId: "t1",
        summary: "x",
        compId: 12,
        expectRevision: "r1-x",
        operations: [
          {
            op: "createImage",
            ref: "img",
            name: "img",
            file: IMG,
            position: null,
            fit: [0, 0],
            like: null
          }
        ]
      },
      "VALIDATION_FAILED"
    ],
    [
      "project batch without like",
      {
        schemaVersion: 1,
        taskId: "t1",
        summary: "x",
        compId: null,
        expectRevision: "r1-p",
        operations: [
          {
            op: "createImage",
            ref: "img",
            name: "img",
            file: IMG,
            position: [100, 100],
            fit: [0, 0],
            like: null
          }
        ]
      },
      "VALIDATION_FAILED"
    ],
    [
      "project batch with local like {id}",
      {
        schemaVersion: 1,
        taskId: "t1",
        summary: "x",
        compId: null,
        expectRevision: "r1-p",
        operations: [
          {
            op: "createImage",
            ref: "img",
            name: "img",
            file: IMG,
            position: null,
            fit: [0, 0],
            like: { id: 1 }
          }
        ]
      },
      "VALIDATION_FAILED"
    ],
    [
      "comp batch with cross-comp like",
      {
        schemaVersion: 1,
        taskId: "t1",
        summary: "x",
        compId: 12,
        expectRevision: "r1-x",
        operations: [
          {
            op: "createImage",
            ref: "img",
            name: "img",
            file: IMG,
            position: null,
            fit: [0, 0],
            like: { compId: 99, id: 1 }
          }
        ]
      },
      "VALIDATION_FAILED"
    ],
    [
      "comp batch with self-ref like",
      {
        schemaVersion: 1,
        taskId: "t1",
        summary: "x",
        compId: 12,
        expectRevision: "r1-x",
        operations: [
          {
            op: "createImage",
            ref: "img",
            name: "img",
            file: IMG,
            position: null,
            fit: [0, 0],
            like: { ref: "img" }
          }
        ]
      },
      "VALIDATION_FAILED"
    ]
  ];
  for (const [label, batch, expected] of cases) {
    const nodeErr = batchProblem(batch);
    assert.equal(nodeErr?.code, expected, "Node: " + label);
    const es3Err = runHostBatchValidator(batch);
    assert.equal(es3Err.ok, false, "ES3 rejected: " + label);
    assert.equal(es3Err.code, expected, "ES3: " + label);
  }
  assert.ok(HOST_CONTRACT.batch.projectOperations.includes("createImage"));
});

test("createImage like copies static/keyed transform, parent, timing, blend mode, track matte and places above like", async () => {
  const ae = new FakeAe();
  const compId = ae.activeCompId!;
  // Create a parent, a matte, and a styled/animated target solid in one setup plan.
  const ctx0 = await capturePlanContext(ae, compId);
  const setup = await applyPlan(
    ae,
    makeCompPlan(compId, ctx0.revision, [
      { op: "createNull", ref: "par", name: "Parent", position: [100, 100] },
      {
        op: "createShape",
        ref: "mat",
        name: "Matte",
        shape: "rect",
        size: [200, 200],
        fill: "#FFFFFF",
        position: [960, 540]
      },
      {
        op: "createSolid",
        ref: "src",
        name: "PhotoSolid",
        size: [300, 200],
        fill: "#336699",
        position: [400, 300]
      },
      { op: "setParent", layer: { ref: "src" }, parent: { ref: "par" }, keep: "values" },
      {
        op: "setTiming",
        layer: { ref: "src" },
        timing: { startFrame: 5, inFrame: 10, outFrame: 40 }
      },
      { op: "setBlendMode", layer: { ref: "src" }, mode: "multiply" },
      { op: "setTrackMatte", layer: { ref: "src" }, matte: { ref: "mat" }, type: "alpha" },
      { op: "setProperty", layer: { ref: "src" }, property: "rotation", value: 15 },
      { op: "setProperty", layer: { ref: "src" }, property: "opacity", value: 80 },
      {
        op: "setKeyframes",
        layer: { ref: "src" },
        property: "position",
        keys: [
          { frame: 10, value: [400, 300], ease: "easeOut" },
          { frame: 25, value: [600, 420], ease: "easeIn" }
        ]
      }
    ]),
    ctx0,
    { requestId: "req-setup" }
  );
  assert.equal(setup.status, "ok");
  const refs = (setup.data as { createdRefs: Record<string, number> }).createdRefs;
  const srcId = refs.src!;
  const parId = refs.par!;
  const matId = refs.mat!;

  // Now createImage matching src.
  const ctx1 = await capturePlanContext(ae, compId);
  const applied = await applyPlan(
    ae,
    makeCompPlan(compId, ctx1.revision, [
      { op: "createImage", ref: "depth", name: "DepthMap", file: IMG, like: { id: srcId } }
    ]),
    ctx1,
    { requestId: "req-like" }
  );
  assert.equal(applied.status, "ok");
  const data = applied.data as {
    createdRefs: Record<string, number>;
    createdImages: {
      operationIndex: number;
      ref: string;
      compId: number;
      layerId: number;
      likeLayerId: number;
      scale: [number, number];
      coverFactor: number | null;
    }[];
  };
  const depthId = data.createdRefs.depth!;
  assert.equal(data.createdImages.length, 1);
  assert.equal(data.createdImages[0]!.layerId, depthId);
  assert.equal(data.createdImages[0]!.likeLayerId, srcId);
  assert.deepEqual(data.createdImages[0]!.scale, [100, 100]);
  assert.equal(data.createdImages[0]!.coverFactor, null);

  const comp = ae.comps.get(compId)!;
  const depthIdx = comp.layers.findIndex((l) => l.id === depthId);
  const srcIdx = comp.layers.findIndex((l) => l.id === srcId);
  assert.equal(depthIdx, srcIdx - 1, "new image is placed directly above like");

  const depth = comp.layers[depthIdx]!;
  assert.equal(depth.parentId, parId);
  assert.equal(depth.blendMode, "multiply");
  assert.deepEqual(depth.trackMatte, { layerId: matId, type: "alpha" });
  assert.equal(depth.timing.startTime, comp.layers[srcIdx]!.timing.startTime);
  assert.equal(depth.timing.inPoint, comp.layers[srcIdx]!.timing.inPoint);
  assert.equal(depth.timing.outPoint, comp.layers[srcIdx]!.timing.outPoint);
  const posProp = depth.properties.find((p) => p.path[1] === "ADBE Position")!;
  assert.equal(posProp.keys.length, 2);
  assert.deepEqual(posProp.keys[0]!.value, [400, 300]);
  assert.deepEqual(posProp.keys[1]!.value, [600, 420]);
  assert.equal(depth.properties.find((p) => p.path[1] === "ADBE Rotate Z")!.value, 15);
  assert.equal(depth.properties.find((p) => p.path[1] === "ADBE Opacity")!.value, 80);
});

test("createImage like scales to cover footage like's source and reports scale and coverFactor", async () => {
  const ae = new FakeAe();
  const compId = ae.activeCompId!;
  const comp = ae.comps.get(compId)!;
  // Add an existing 1000x800 footage layer at 50% scale (displayed box 500x400).
  const photoSourceId = 9001;
  ae.items.set(photoSourceId, {
    kind: "footage",
    id: photoSourceId,
    name: "photo.jpg",
    parentId: 1,
    comment: "",
    size: [1000, 800],
    fill: null,
    pixelAspect: 1,
    durationSeconds: 0
  });
  const ctx0 = await capturePlanContext(ae, compId);
  const base = await applyPlan(
    ae,
    makeCompPlan(compId, ctx0.revision, [
      {
        op: "createImage",
        ref: "photo",
        name: "Photo",
        file: "C:\\Users\\owner\\photo.jpg",
        position: [960, 540]
      }
    ]),
    ctx0,
    { requestId: "req-setup" }
  );
  assert.equal(base.status, "ok");
  const photoId = (base.data as { createdRefs: Record<string, number> }).createdRefs.photo!;
  const photoLayer = comp.layers.find((l) => l.id === photoId)!;
  photoLayer.sourceId = photoSourceId;
  photoLayer.properties.find((p) => p.path[1] === "ADBE Anchor Point")!.value = [500, 400];
  photoLayer.properties.find((p) => p.path[1] === "ADBE Scale")!.value = [50, 50];

  // Fake imported depth image is 400x300; coverFactor = max(1000/400, 800/300) = 800/300 = 2.666666...
  const ctx1 = await capturePlanContext(ae, compId);
  const matched = await applyPlan(
    ae,
    makeCompPlan(compId, ctx1.revision, [
      { op: "createImage", ref: "depth", name: "Depth", file: IMG, like: { id: photoId } }
    ]),
    ctx1,
    { requestId: "req-like" }
  );
  assert.equal(matched.status, "ok");
  const info = (
    matched.data as {
      createdImages: { scale: [number, number]; coverFactor: number | null; layerId: number }[];
    }
  ).createdImages[0]!;
  const expectedCover = Math.max(1000 / 400, 800 / 300);
  assert.ok(Math.abs((info.coverFactor ?? 0) - expectedCover) < 1e-6);
  assert.ok(Math.abs(info.scale[0] - 50 * expectedCover) < 1e-6);
  assert.ok(Math.abs(info.scale[1] - 50 * expectedCover) < 1e-6);
  const depthLayer = comp.layers.find((l) => l.id === info.layerId)!;
  // Centered anchor [500, 400] on 1000x800 maps to centered anchor [200, 150] on 400x300.
  assert.deepEqual(
    depthLayer.properties.find((p) => p.path[1] === "ADBE Anchor Point")!.value,
    [200, 150]
  );
});

test("createImage like with size keeps the anchor's relative place in the picture", async () => {
  const ae = new FakeAe();
  const compId = ae.activeCompId!;
  const comp = ae.comps.get(compId)!;
  // Existing 1000x800 footage layer with an off-centre anchor at [250, 200]
  // (a quarter from the top-left of the picture).
  const photoSourceId = 9001;
  ae.items.set(photoSourceId, {
    kind: "footage",
    id: photoSourceId,
    name: "photo.jpg",
    parentId: 1,
    comment: "",
    size: [1000, 800],
    fill: null,
    pixelAspect: 1,
    durationSeconds: 0
  });
  const ctx0 = await capturePlanContext(ae, compId);
  const base = await applyPlan(
    ae,
    makeCompPlan(compId, ctx0.revision, [
      {
        op: "createImage",
        ref: "photo",
        name: "Photo",
        file: "C:\\Users\\owner\\photo.jpg",
        position: [960, 540]
      }
    ]),
    ctx0,
    { requestId: "req-setup-off" }
  );
  assert.equal(base.status, "ok");
  const photoId = (base.data as { createdRefs: Record<string, number> }).createdRefs.photo!;
  const photoLayer = comp.layers.find((l) => l.id === photoId)!;
  photoLayer.sourceId = photoSourceId;
  photoLayer.properties.find((p) => p.path[1] === "ADBE Anchor Point")!.value = [250, 200];

  // New fake image is 400x300, fit into 200x150. The anchor ratio is
  // min(400/1000, 300/800) = 0.375, so [250, 200] maps to
  // [200 + (250-500)*0.375, 150 + (200-400)*0.375] = [106.25, 75] - the same
  // relative place in the picture, not the verbatim [250, 200].
  const ctx1 = await capturePlanContext(ae, compId);
  const matched = await applyPlan(
    ae,
    makeCompPlan(compId, ctx1.revision, [
      {
        op: "createImage",
        ref: "depth",
        name: "Depth",
        file: IMG,
        like: { id: photoId },
        size: [200, 150]
      }
    ]),
    ctx1,
    { requestId: "req-like-size" }
  );
  assert.equal(matched.status, "ok", JSON.stringify(matched.error));
  const info = (
    matched.data as {
      createdImages: { scale: [number, number]; layerId: number }[];
    }
  ).createdImages[0]!;
  // Fit scale: min(200/400, 150/300) * 100 = 50.
  assert.deepEqual(info.scale, [50, 50]);
  const depthLayer = comp.layers.find((l) => l.id === info.layerId)!;
  assert.deepEqual(
    depthLayer.properties.find((p) => p.path[1] === "ADBE Anchor Point")!.value,
    [106.25, 75]
  );
});

test("createImage like keeps the 3D switch and Z of a 3D layer", async () => {
  const ae = new FakeAe();
  const compId = ae.activeCompId!;
  const comp = ae.comps.get(compId)!;
  const ctx0 = await capturePlanContext(ae, compId);
  const created = await applyPlan(
    ae,
    makeCompPlan(compId, ctx0.revision, [
      {
        op: "createSolid",
        ref: "s3d",
        name: "Solid3D",
        size: [200, 200],
        fill: "#884422",
        position: [400, 300]
      }
    ]),
    ctx0,
    { requestId: "req-3d" }
  );
  assert.equal(created.status, "ok");
  const layerId = (created.data as { createdRefs: Record<string, number> }).createdRefs.s3d!;
  const source = comp.layers.find((l) => l.id === layerId)!;
  setFakeThreeD(source, true);
  source.properties.find((p) => p.path[1] === "ADBE Position")!.value = [400, 300, -250] as never;
  source.properties.find((p) => p.path[1] === "ADBE Rotate Y")!.value = 30;
  const ctx = await capturePlanContext(ae, compId);
  const placed = await applyPlan(
    ae,
    makeCompPlan(compId, ctx.revision, [
      { op: "createImage", ref: "depth", file: IMG, like: { id: layerId }, position: [10, 20] },
      { op: "setProperty", layer: { ref: "depth" }, property: "rotationX", value: 12 }
    ]),
    ctx,
    { requestId: "req-3d-like" }
  );
  assert.equal(placed.status, "ok", placed.error?.message);
  const copyId = (placed.data as { createdRefs: Record<string, number> }).createdRefs.depth!;
  const copied = comp.layers.find((l) => l.id === copyId)!;
  const value = (name: string) => copied.properties.find((p) => p.path[1] === name)!.value;
  assert.equal(copied.threeD, true);
  assert.deepEqual(value("ADBE Position"), [10, 20, -250]);
  assert.equal(value("ADBE Rotate Y"), 30);
  assert.equal(value("ADBE Rotate X"), 12);
});

test("project-targeted createImage with like: {compId, id} places images across multiple comps in one undo group", async () => {
  const ae = new FakeAe();
  // Create two card precomps via project plan.
  const proj0 = await captureProjectContext(ae);
  const compsCreated = await applyPlan(
    ae,
    makeProjectPlan(proj0.revision, [
      {
        op: "createComp",
        ref: "c1",
        name: "Card 1",
        size: [800, 600],
        frameRate: 30,
        durationFrames: 60
      },
      {
        op: "createComp",
        ref: "c2",
        name: "Card 2",
        size: [800, 600],
        frameRate: 30,
        durationFrames: 60
      }
    ]),
    proj0,
    { requestId: "req-proj0" }
  );
  assert.equal(compsCreated.status, "ok");
  const compRefs = (compsCreated.data as { createdCompRefs: Record<string, number> })
    .createdCompRefs;
  const c1 = compRefs.c1!;
  const c2 = compRefs.c2!;
  const photoIds: number[] = [];
  for (const cid of [c1, c2]) {
    const cctx = await capturePlanContext(ae, cid);
    const added = await applyPlan(
      ae,
      makeCompPlan(cid, cctx.revision, [
        {
          op: "createSolid",
          ref: "p",
          name: "Photo",
          size: [400, 300],
          fill: "#224466",
          position: [400, 300]
        },
        { op: "setBlendMode", layer: { ref: "p" }, mode: "screen" }
      ]),
      cctx,
      { requestId: "req-c-" + cid }
    );
    assert.equal(added.status, "ok");
    photoIds.push((added.data as { createdRefs: Record<string, number> }).createdRefs.p!);
  }

  const undoBefore = ae.undoGroups;
  const proj1 = await captureProjectContext(ae);
  const res = await applyPlan(
    ae,
    makeProjectPlan(proj1.revision, [
      {
        op: "createImage",
        ref: "d1",
        name: "Depth 1",
        file: IMG,
        like: { compId: c1, id: photoIds[0]! }
      },
      {
        op: "createImage",
        ref: "d2",
        name: "Depth 2",
        file: IMG,
        like: { compId: c2, id: photoIds[1]! }
      }
    ]),
    proj1,
    { requestId: "req-proj1" }
  );
  assert.equal(res.status, "ok");
  assert.equal(ae.undoGroups, undoBefore + 1, "single undo group across both comps");
  const data = res.data as {
    createdRefs: Record<string, number>;
    createdImages: { compId: number; layerId: number; likeLayerId: number }[];
  };
  assert.equal(data.createdImages.length, 2);
  assert.equal(ae.comps.get(c1)!.layers[0]!.id, data.createdRefs.d1);
  assert.equal(ae.comps.get(c1)!.layers[0]!.blendMode, "screen");
  assert.equal(ae.comps.get(c2)!.layers[0]!.id, data.createdRefs.d2);
  assert.equal(ae.comps.get(c2)!.layers[0]!.blendMode, "screen");
});

test("ES3 createImage like preserves 3D Anchor/Scale elements, 3D spatial tangents, and parent/matte graph refs", () => {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `
    groupDepth = 1;
    var comp = app.project.item(1);
    var srcLayer = makeLayer("footage");
    srcLayer.name = "SrcPhoto";
    var parentLayer = makeLayer("shape");
    parentLayer.name = "Parent";
    parentLayer.comment = "AEMotionAgent:v1 task=t0";
    var matteLayer = makeLayer("shape");
    matteLayer.name = "Matte";
    matteLayer.comment = "AEMotionAgent:v1 task=t0";
    allLayers.push(srcLayer, parentLayer, matteLayer);
    srcLayer.parent = parentLayer;
    srcLayer.hasTrackMatte = true;
    srcLayer.trackMatteLayer = matteLayer;
    srcLayer.trackMatteType = TrackMatteType.ALPHA;
    srcLayer.source = new FootageItem();
    srcLayer.source.width = 1000;
    srcLayer.source.height = 800;
    srcLayer.source.mainSource = {};
    // 3-element Anchor Point (keyed with 3-element spatial tangents) and 3-element Scale
    var srcTf = srcLayer.property("ADBE Transform Group");
    var srcAnchor = srcTf.property("ADBE Anchor Point");
    srcAnchor.isSpatial = true;
    srcAnchor.propertyValueType = PropertyValueType.ThreeD_SPATIAL;
    srcAnchor.setValueAtTime(0, [500, 400, 12]);
    srcAnchor.setValueAtTime(1, [600, 480, 24]);
    srcAnchor.setSpatialTangentsAtKey(1, [0, 0, 0], [20, -10, 4]);
    srcAnchor.setSpatialTangentsAtKey(2, [-20, 10, -4], [0, 0, 0]);
    var srcScale = srcTf.property("ADBE Scale");
    srcScale.setValue([50, 50, 100]);
    groupDepth = 0;
    events = [];

    // Stub File, importFile & comp.layers.add for createImage
    stubFiles["C:\\\\Users\\\\owner\\\\depth.png"] = { length: 1024, importable: true };
    File = function (p) {
      var isImg = p === "C:\\\\Users\\\\owner\\\\depth.png" || p === "C:/Users/owner/depth.png";
      this.fsName = p;
      this.exists = isImg;
      this.length = isImg ? 1024 : -1;
      this.alias = false;
      this.encoding = "";
      this.open = function () { return isImg; };
      this.read = function () { return "\\x89PNG\\r\\n\\x1a\\n"; };
      this.close = function () {};
    };
    app.project.importFile = function () {
      var f = new FootageItem();
      f.id = 9100;
      f.name = "depth.png";
      f.width = 500;
      f.height = 400;
      f.mainSource = {};
      nativeItems.push(f);
      app.project.numItems = nativeItems.length;
      return f;
    };
    comp.layers.add = function (src) {
      write("create:image");
      var l = makeLayer("footage");
      l.source = src;
      l.transforms["ADBE Anchor Point"].isSpatial = true;
      l.transforms["ADBE Anchor Point"].propertyValueType = PropertyValueType.ThreeD_SPATIAL;
      allLayers.forEach(function (other) { other.selected = false; });
      allLayers.unshift(l);
      return l;
    };
    var parentId = parentLayer.id;
    var matteId = matteLayer.id;
    var srcId = srcLayer.id;
    `,
    vm
  );
  const rev = JSON.parse(
    runInContext(
      '$.global.AEMotionAgent.execute(JSON.stringify({schemaVersion:1,requestId:"i",method:"inspectComp",params:{compId:12}}))',
      vm
    ) as string
  ).revision as string;
  const ids = runInContext("({ srcId: srcId, parentId: parentId, matteId: matteId })", vm) as {
    srcId: number;
    parentId: number;
    matteId: number;
  };
  const apply = (operations: unknown[]) =>
    JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({
              schemaVersion: 1,
              requestId: "img",
              method: "applyBatch",
              params: {
                batch: {
                  schemaVersion: 1,
                  taskId: "t_img",
                  summary: "like",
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
    ) as { status: string; error?: { code: string; operationIndex?: number } };

  const createImgOp = {
    op: "createImage",
    ref: "img",
    name: "Depth",
    file: "C:\\Users\\owner\\depth.png",
    position: null,
    fit: [0, 0],
    like: { id: ids.srcId }
  };

  // Item 8(b): deleting like's parent or matte in the same plan must refuse.
  const delParent = apply([createImgOp, { op: "delete", layer: { id: ids.parentId } }]);
  assert.equal(delParent.error?.code, "INVALID_VALUE");
  assert.equal(delParent.error?.operationIndex, 1);

  const delMatte = apply([createImgOp, { op: "delete", layer: { id: ids.matteId } }]);
  assert.equal(delMatte.error?.code, "INVALID_VALUE");
  assert.equal(delMatte.error?.operationIndex, 1);

  // Item 2: applying createImage like preserves 3D anchor values, 3D spatial tangents, and 3D scale z.
  const ok = apply([createImgOp]) as {
    status: string;
    data?: { createdRefs: { img: number } };
  };
  assert.equal(ok.status, "ok", JSON.stringify(ok));
  const check = runInContext(
    `
    var imgLayer = app.project.layerByID(${ok.data!.createdRefs.img});
    var tf = imgLayer.property("ADBE Transform Group");
    var ap = tf.property("ADBE Anchor Point");
    var sc = tf.property("ADBE Scale");
    ({
      k1Val: ap.keyValue(1),
      k2Val: ap.keyValue(2),
      k1OutTan: ap.keyOutSpatialTangent(1),
      scaleVal: sc.value
    })
    `,
    vm
  ) as { k1Val: number[]; k2Val: number[]; k1OutTan: number[]; scaleVal: number[] };
  // coverFactor = 1000/500 = 2, invFactor = 0.5
  assert.deepEqual([...check.k1Val], [250, 200, 12]);
  assert.deepEqual([...check.k2Val], [300, 240, 24]);
  assert.deepEqual([...check.k1OutTan], [10, -5, 2]);
  assert.deepEqual([...check.scaleVal], [100, 100, 100]);
});

test("ES3 createImage like with size maps the anchor into the new image's pixels", () => {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `
    groupDepth = 1;
    var comp = app.project.item(1);
    var srcLayer = makeLayer("footage");
    srcLayer.name = "SrcPhoto";
    allLayers.push(srcLayer);
    srcLayer.source = new FootageItem();
    srcLayer.source.width = 1000;
    srcLayer.source.height = 800;
    srcLayer.source.mainSource = {};
    // Centred anchor on the 1000x800 like image.
    srcLayer.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([500, 400]);
    groupDepth = 0;
    events = [];

    stubFiles["C:\\\\Users\\\\owner\\\\depth.png"] = { length: 1024, importable: true };
    File = function (p) {
      var isImg = p === "C:\\\\Users\\\\owner\\\\depth.png" || p === "C:/Users/owner/depth.png";
      this.fsName = p;
      this.exists = isImg;
      this.length = isImg ? 1024 : -1;
      this.alias = false;
      this.encoding = "";
      this.open = function () { return isImg; };
      this.read = function () { return "\\x89PNG\\r\\n\\x1a\\n"; };
      this.close = function () {};
    };
    app.project.importFile = function () {
      var f = new FootageItem();
      f.id = 9100;
      f.name = "depth.png";
      f.width = 500;
      f.height = 400;
      f.mainSource = {};
      nativeItems.push(f);
      app.project.numItems = nativeItems.length;
      return f;
    };
    comp.layers.add = function (src) {
      write("create:image");
      var l = makeLayer("footage");
      l.source = src;
      allLayers.unshift(l);
      return l;
    };
    var srcId = srcLayer.id;
    `,
    vm
  );
  const rev = JSON.parse(
    runInContext(
      '$.global.AEMotionAgent.execute(JSON.stringify({schemaVersion:1,requestId:"i",method:"inspectComp",params:{compId:12}}))',
      vm
    ) as string
  ).revision as string;
  const srcId = runInContext("srcId", vm) as number;
  const res = JSON.parse(
    runInContext(
      "$.global.AEMotionAgent.execute(" +
        JSON.stringify(
          JSON.stringify({
            schemaVersion: 1,
            requestId: "img2",
            method: "applyBatch",
            params: {
              batch: {
                schemaVersion: 1,
                taskId: "t_img2",
                summary: "like with size",
                compId: 12,
                expectRevision: rev,
                operations: [
                  {
                    op: "createImage",
                    ref: "img",
                    name: "Depth",
                    file: "C:\\Users\\owner\\depth.png",
                    position: null,
                    fit: [250, 200],
                    like: { id: srcId }
                  }
                ]
              }
            }
          })
        ) +
        ")",
      vm
    ) as string
  ) as { status: string; error?: { message?: string }; data?: { createdRefs: { img: number } } };
  assert.equal(res.status, "ok", JSON.stringify(res.error));
  const check = runInContext(
    `
    var imgLayer = app.project.layerByID(${res.data!.createdRefs.img});
    var tf = imgLayer.property("ADBE Transform Group");
    ({
      anchor: tf.property("ADBE Anchor Point").value,
      scale: tf.property("ADBE Scale").value
    })
    `,
    vm
  ) as { anchor: number[]; scale: number[] };
  // The new 500x400 image is fit into 250x200 (scale 50). The like layer's
  // centred anchor [500,400] maps to the new centre [250,200] - with a size
  // given the anchor must not be copied verbatim into the smaller image.
  // (The stub pads spatial values to 3 elements, so compare X and Y.)
  assert.deepEqual([...check.anchor].slice(0, 2), [250, 200]);
  assert.deepEqual([...check.scale].slice(0, 2), [50, 50]);
});
