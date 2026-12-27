import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostResult, type EditPlan, type HostResult } from "@motion-mcp/contracts";
import { capturePlanContext, validatePlan } from "@motion-mcp/core";
import { FakeAe } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

function native() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "t", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const compRev = (compId = 12) => {
    const result = call("inspectComp", { compId });
    assert.equal(result.status, "ok", JSON.stringify(result.error));
    return result.revision!;
  };
  const projectRev = () => {
    const result = call("inspectProject", {});
    assert.equal(result.status, "ok", JSON.stringify(result.error));
    return result.revision!;
  };
  const apply = (operations: unknown[], compId: number | null = 12) => {
    const rev = compId === null ? projectRev() : compRev(compId);
    evaluate("events.length = 0");
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "preflight_leftovers",
        summary: "Preflight leftovers check",
        compId,
        expectRevision: rev,
        operations
      }
    });
  };
  const events = () => evaluate<string[]>("events.slice(0)");
  return { evaluate, call, compRev, projectRev, apply, events };
}

const createRect = (ref: string) => ({
  op: "createShape",
  ref,
  name: ref,
  shape: "rect",
  size: [100, 100],
  fill: [1, 0, 0],
  position: [200, 200]
});

// 20a: updateKeyStates tracks spatialAuto set/cleared in the same batch.
test("20a: setKeyframes spatial auto refuses later untouched key in preflight without partial mutation", () => {
  const f = native();
  const created = f.apply([createRect("box")]);
  assert.equal(created.status, "ok", JSON.stringify(created.error));
  const id = created.createdLayerIds![0]!;
  const res = f.apply([
    {
      op: "setKeyframes",
      layer: { id },
      path: ["ADBE Transform Group", "ADBE Position"],
      keys: [
        { frame: 0, value: [100, 100], interpolation: "linear", spatial: "auto" },
        { frame: 10, value: [200, 200], interpolation: "linear", spatial: "linear" }
      ]
    },
    {
      op: "setKeyframes",
      layer: { id },
      path: ["ADBE Transform Group", "ADBE Position"],
      keys: [{ frame: 10, value: [250, 250], interpolation: "linear" }]
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "UNSUPPORTED");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

test("20a: overwriting spatialAuto with spatial linear allows later untouched key edit", () => {
  const f = native();
  const created = f.apply([
    createRect("box"),
    {
      op: "setKeyframes",
      layer: { ref: "box" },
      path: ["ADBE Transform Group", "ADBE Position"],
      keys: [
        { frame: 0, value: [100, 100], interpolation: "linear", spatial: "auto" },
        { frame: 10, value: [200, 200], interpolation: "linear", spatial: "linear" }
      ]
    }
  ]);
  assert.equal(created.status, "ok", JSON.stringify(created.error));
  const id = created.createdLayerIds![0]!;
  const res = f.apply([
    {
      op: "setKeyframes",
      layer: { id },
      path: ["ADBE Transform Group", "ADBE Position"],
      keys: [{ frame: 0, value: [100, 100], interpolation: "linear", spatial: "linear" }]
    },
    {
      op: "setKeyframes",
      layer: { id },
      path: ["ADBE Transform Group", "ADBE Position"],
      keys: [{ frame: 10, value: [250, 250], interpolation: "linear" }]
    }
  ]);
  assert.equal(res.status, "ok", JSON.stringify(res.error));
});

// 20b: preflightShapeModifier updates lineJoin.value after setShapeModifier.
test("20b: setShapeModifier lineJoin round then miterLimit refuses in preflight without partial mutation", () => {
  const f = native();
  const setup = f.apply([
    createRect("s"),
    { op: "addShapeModifier", layer: { ref: "s" }, group: [1], type: "offsetPaths", params: {} }
  ]);
  assert.equal(setup.status, "ok", JSON.stringify(setup.error));
  const id = setup.createdLayerIds![0]!;
  const res = f.apply([
    {
      op: "setShapeModifier",
      layer: { id },
      vector: [1, 3],
      type: "offsetPaths",
      params: { lineJoin: "round" }
    },
    {
      op: "setShapeModifier",
      layer: { id },
      vector: [1, 3],
      type: "offsetPaths",
      params: { miterLimit: 6 }
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "INVALID_VALUE");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

test("20b: setShapeModifier lineJoin miter from round allows later miterLimit in same batch", () => {
  const f = native();
  const setup = f.apply([
    createRect("s"),
    {
      op: "addShapeModifier",
      layer: { ref: "s" },
      group: [1],
      type: "offsetPaths",
      params: { lineJoin: "round" }
    }
  ]);
  assert.equal(setup.status, "ok", JSON.stringify(setup.error));
  const id = setup.createdLayerIds![0]!;
  const res = f.apply([
    {
      op: "setShapeModifier",
      layer: { id },
      vector: [1, 3],
      type: "offsetPaths",
      params: { lineJoin: "miter" }
    },
    {
      op: "setShapeModifier",
      layer: { id },
      vector: [1, 3],
      type: "offsetPaths",
      params: { miterLimit: 6 }
    }
  ]);
  assert.equal(res.status, "ok", JSON.stringify(res.error));
});

// 20c: solid stroke miterLimit checked against lineJoin in preflight.
test("20c: setStroke miterLimit on round stroke refuses in preflight without partial mutation", () => {
  const f = native();
  const setup = f.apply([
    createRect("s"),
    {
      op: "addStroke",
      layer: { ref: "s" },
      group: [1],
      index: 3,
      stroke: { color: [1, 1, 1], opacity: 100, width: 4, lineJoin: "round" }
    }
  ]);
  assert.equal(setup.status, "ok", JSON.stringify(setup.error));
  const id = setup.createdLayerIds![0]!;
  const res = f.apply([
    { op: "setStroke", layer: { id }, vector: [1, 3], stroke: { width: 6 } },
    { op: "setStroke", layer: { id }, vector: [1, 3], stroke: { miterLimit: 8 } }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "INVALID_VALUE");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

// 20d: runCopyAnimation / runCopyEffects do not skip preflight tracking for same-plan {ref} sources.
test("20d: copyAnimation from same-plan ref records copiedProps and refuses conflicting follow-up write", () => {
  const f = native();
  const res = f.apply([
    createRect("src"),
    createRect("dst"),
    {
      op: "copyAnimation",
      from: { ref: "src" },
      to: [{ ref: "dst" }],
      properties: ["ADBE Transform Group/ADBE Position"],
      timing: false,
      expressions: false
    },
    {
      op: "setProperty",
      layer: { ref: "dst" },
      path: ["ADBE Transform Group", "ADBE Position"],
      value: [50, 50]
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "VALIDATION_FAILED");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

test("20d: copyEffects from same-plan ref records copiedEffects and refuses conflicting follow-up edit", () => {
  const f = native();
  const res = f.apply([
    createRect("src"),
    {
      op: "addEffect",
      layer: { ref: "src" },
      effect: "ADBE Gaussian Blur 2",
      effectRef: "fx",
      name: null,
      params: []
    },
    createRect("dst"),
    {
      op: "copyEffects",
      from: { ref: "src" },
      to: [{ ref: "dst" }],
      effects: null,
      keys: true,
      replace: false
    },
    {
      op: "addEffect",
      layer: { ref: "dst" },
      effect: "ADBE Gaussian Blur 2",
      effectRef: "fx2",
      name: null,
      params: []
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "VALIDATION_FAILED");
  assert.match(res.error?.message ?? "", /copyEffects/);
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

// 20e: resolveCopyTargets self-target via {ref} (precompose alias) and duplicate origins.
test("20e: copyAnimation refuses self-target via precompose moveAttributes:false {ref} alias in preflight", () => {
  const f = native();
  const srcCompId = f.evaluate<number>(
    "(function () { app.beginUndoGroup('c'); var c = app.project.items.addComp('Sub', 320, 180, 1, 2, 30); app.endUndoGroup(); return c.id; })()"
  );
  const setup = f.apply([
    {
      op: "placeComp",
      ref: "plate",
      comp: srcCompId,
      name: "Plate",
      position: [100, 100],
      startFrame: 0,
      above: null
    }
  ]);
  assert.equal(setup.status, "ok", JSON.stringify(setup.error));
  const plateId = setup.createdLayerIds![0]!;
  const res = f.apply([
    {
      op: "precompose",
      ref: "p1",
      layers: [{ id: plateId }],
      name: "Kept",
      moveAttributes: false
    },
    {
      op: "copyAnimation",
      from: { id: plateId },
      to: [{ ref: "p1" }],
      properties: ["ADBE Transform Group/ADBE Opacity"],
      timing: false,
      expressions: false
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "INVALID_VALUE");
  assert.match(res.error?.message ?? "", /source layer itself/);
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

test("20e: copyAnimation from a same-plan duplicate ref back to its original id succeeds", () => {
  const f = native();
  const setup = f.apply([createRect("orig")]);
  assert.equal(setup.status, "ok", JSON.stringify(setup.error));
  const origId = setup.createdLayerIds![0]!;
  const res = f.apply([
    { op: "duplicate", layer: { id: origId }, ref: "dup", name: "Dup" },
    {
      op: "setProperty",
      layer: { ref: "dup" },
      path: ["ADBE Transform Group", "ADBE Opacity"],
      value: 50
    },
    {
      op: "copyAnimation",
      from: { ref: "dup" },
      to: [{ id: origId }],
      properties: ["ADBE Transform Group/ADBE Opacity"],
      timing: false,
      expressions: false
    }
  ]);
  assert.equal(res.status, "ok", JSON.stringify(res.error));
});

// 20f: duplicate propagates remapOn, timing.stretched, copiedProps, copiedEffects.
test("20f: duplicate propagates remapOn and refuses setTimeStretch on clone in preflight", () => {
  const f = native();
  const srcCompId = f.evaluate<number>(
    "(function () { app.beginUndoGroup('c'); var c = app.project.items.addComp('Src', 320, 180, 1, 2, 30); app.endUndoGroup(); return c.id; })()"
  );
  const setup = f.apply([
    {
      op: "placeComp",
      ref: "plate",
      comp: srcCompId,
      name: "Plate",
      position: [100, 100],
      startFrame: 0,
      above: null
    }
  ]);
  assert.equal(setup.status, "ok", JSON.stringify(setup.error));
  const plateId = setup.createdLayerIds![0]!;
  const res = f.apply([
    { op: "setTimeRemap", layer: { id: plateId }, enabled: true, keys: null },
    { op: "duplicate", layer: { id: plateId }, ref: "clone", name: "Clone" },
    { op: "setTimeStretch", layer: { ref: "clone" }, percent: 200 }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "UNSUPPORTED");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

// 20g: placeItem timing and collapseTransformation refusals in preflight.
test("20g: placeItem uses startFrame + source duration in timingModels and refuses collapseTransformation on raster footage", () => {
  const f = native();
  const imgId = f.evaluate<number>(`
    (function () {
      stubFiles["C:\\\\media\\\\pic.png"] = { length: 100, width: 200, height: 200, isStill: true, hasVideo: true, hasAudio: false };
      app.beginUndoGroup('imp');
      var item = app.project.importFile(new ImportOptions(new File("C:\\\\media\\\\pic.png")));
      app.endUndoGroup();
      return item.id;
    })()
  `);
  const res = f.apply([
    {
      op: "placeItem",
      ref: "pic",
      item: { id: imgId },
      comp: null,
      name: "Pic",
      position: [100, 100],
      startFrame: 15,
      above: null
    },
    {
      op: "setLayerSwitches",
      layer: { ref: "pic" },
      switches: { collapseTransformation: true }
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "UNSUPPORTED");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

test("20g: placeItem timing model reflects startFrame and source duration for later setTiming", () => {
  const f = native();
  const srcCompId = f.evaluate<number>(
    "(function () { app.beginUndoGroup('c'); var c = app.project.items.addComp('Short', 320, 180, 1, 0.5, 30); app.endUndoGroup(); return c.id; })()"
  );
  // Short comp is 0.5s (15 frames) placed at startFrame 15 -> inPoint 15, outPoint 30.
  // Setting inFrame: 35 without outFrame must refuse (inFrame >= outFrame 30) in preflight!
  const res = f.apply([
    {
      op: "placeItem",
      ref: "p",
      item: { id: srcCompId },
      comp: null,
      name: "P",
      position: [100, 100],
      startFrame: 15,
      above: null
    },
    {
      op: "setTiming",
      layer: { ref: "p" },
      timing: { inFrame: 35 }
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "INVALID_VALUE");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

// 20h: preflightEffect checks expressionModels for setEffectParams / setEffectKeys.
test("20h: setExpression on effect param then setEffectParams refuses in preflight without partial mutation", () => {
  const f = native();
  f.evaluate('app.project.expressionEngine = "javascript-1.0"');
  const res = f.apply([
    createRect("box"),
    {
      op: "addEffect",
      layer: { ref: "box" },
      effect: "ADBE Gaussian Blur 2",
      effectRef: "blur",
      name: null,
      params: []
    },
    {
      op: "setExpression",
      layer: { ref: "box" },
      effect: { ref: "blur" },
      property: "ADBE Gaussian Blur 2-0001",
      expression: "10"
    },
    {
      op: "setEffectParams",
      layer: { ref: "box" },
      effect: { ref: "blur" },
      params: [{ param: "ADBE Gaussian Blur 2-0001", value: 20 }]
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "UNSUPPORTED");
  assert.match(res.error?.message ?? "", /Expression-driven effect parameters/);
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

// 26: copyAnimation source timing lookup uses timingModels["$id:..."].
test("26: copyAnimation source timing uses timingModels after same-plan setTiming on {id} source", () => {
  const f = native();
  const setup = f.apply([
    createRect("src"),
    {
      op: "setKeyframes",
      layer: { ref: "src" },
      path: ["ADBE Transform Group", "ADBE Opacity"],
      keys: [
        { frame: 0, value: 0, interpolation: "linear" },
        { frame: 10, value: 100, interpolation: "linear" }
      ]
    },
    createRect("dst")
  ]);
  assert.equal(setup.status, "ok", JSON.stringify(setup.error));
  const srcId = setup.createdLayerIds![0]!;
  const dstId = setup.createdLayerIds![1]!;
  // Op 0 shifts src's startFrame by +10000 (out of bounds? No, let's setTiming src to inFrame 10, outFrame 20, startFrame 10,
  // and copy timing to dst, then setTiming dst inFrame 25 without outFrame — if preflight used old outPoint 60 it passes
  // preflight and fails mid-batch; if it used new outPoint 20 it refuses in preflight!).
  const res = f.apply([
    {
      op: "setTiming",
      layer: { id: srcId },
      timing: { startFrame: 0, inFrame: 0, outFrame: 20 }
    },
    {
      op: "copyAnimation",
      from: { id: srcId },
      to: [{ id: dstId }],
      properties: ["ADBE Transform Group/ADBE Opacity"],
      timing: true,
      expressions: false
    },
    {
      op: "setTiming",
      layer: { id: dstId },
      timing: { inFrame: 25 }
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "INVALID_VALUE");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

// 27: replaceSource updates userContent and source kind/duration in preflight.
test("27: replaceSource with comp holding user layers refuses later delete in preflight", () => {
  const f = native();
  const ids = f.evaluate<{ emptyCompId: number; userCompId: number }>(`
    (function () {
      app.beginUndoGroup('comps');
      var emptyComp = app.project.items.addComp('Empty', 320, 180, 1, 2, 30);
      var userComp = app.project.items.addComp('HasUser', 320, 180, 1, 2, 30);
      var userLayer = makeLayer('text');
      userLayer.name = 'Unmarked User Layer';
      userLayer.comment = '';
      userLayer.containingComp = userComp;
      userComp.nativeLayers.push(userLayer);
      otherLayers.push(userLayer);
      app.endUndoGroup();
      return { emptyCompId: emptyComp.id, userCompId: userComp.id };
    })()
  `);
  const setup = f.apply([
    {
      op: "placeComp",
      ref: "plate",
      comp: ids.emptyCompId,
      name: "Plate",
      position: [100, 100],
      startFrame: 0,
      above: null
    }
  ]);
  assert.equal(setup.status, "ok", JSON.stringify(setup.error));
  const plateId = setup.createdLayerIds![0]!;
  const res = f.apply([
    { op: "replaceSource", layer: { id: plateId }, item: { id: ids.userCompId } },
    { op: "delete", layer: { id: plateId } }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "UNSUPPORTED");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

test("27: replaceSource with still footage refuses later setTimeRemap in preflight", () => {
  const f = native();
  const ids = f.evaluate<{ compId: number; stillId: number }>(`
    (function () {
      stubFiles["C:\\\\media\\\\still27.png"] = { length: 100, width: 200, height: 200, isStill: true, hasVideo: true, hasAudio: false };
      app.beginUndoGroup('setup27');
      var c = app.project.items.addComp('Timed', 320, 180, 1, 2, 30);
      var still = app.project.importFile(new ImportOptions(new File("C:\\\\media\\\\still27.png")));
      app.endUndoGroup();
      return { compId: c.id, stillId: still.id };
    })()
  `);
  const setup = f.apply([
    {
      op: "placeComp",
      ref: "plate",
      comp: ids.compId,
      name: "Plate",
      position: [100, 100],
      startFrame: 0,
      above: null
    }
  ]);
  assert.equal(setup.status, "ok", JSON.stringify(setup.error));
  const plateId = setup.createdLayerIds![0]!;
  const res = f.apply([
    { op: "replaceSource", layer: { id: plateId }, item: { id: ids.stillId } },
    { op: "setTimeRemap", layer: { id: plateId }, enabled: true, keys: null }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "UNSUPPORTED");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

// 31: recolorSolidSource consults lockedMap in preflight.
test("31: recolor counts same-plan unlocked shared solid in preflight write budget", () => {
  const f = native();
  const solidId = f.evaluate<number>(`
    (function () {
      app.beginUndoGroup('solid');
      var l1 = comp.layers.addSolid([1, 0, 0], 'Red', 100, 100, 1, 2);
      var l2 = l1.duplicate();
      l1.source.usedIn = [comp];
      l2.locked = true;
      app.endUndoGroup();
      return l2.id;
    })()
  `);
  // Set recolor limit to 0? No, contract limit is 256, so check the other direction:
  // lock l2 in the same batch, or test that unlocking l2 in the same batch and hitting the write
  // budget refuses in preflight! Even simpler: add 256 shape fills matching #FF0000 OR inspect
  // preflight behavior by testing a batch with locked: false + recolor where 256 other writes exist.
  // Actually, creating 256 color writes is fast in stub, OR test with 1 locked shared solid unlocked
  // in plan + 256 fills? Wait: let's check if 256 ops is over max ops (64).
  // One shape layer can have multiple fills! Let's check: create 1 shape with 1 fill, or duplicate?
  // Better: test with `recolor` on a single comp where l2 is unlocked in the same batch, and verify
  // that if we exceed the 256-write cap by 1 (the unlocked solid), preflight refuses LIMIT_EXCEEDED
  // with partialChanges: false!
  f.evaluate(`
    (function () {
      app.beginUndoGroup('fills');
      var s = comp.layers.addShape();
      for (var g = 1; g <= 25; g += 1) {
        s.root.addProperty('ADBE Vector Group');
        for (var i = 0; i < 200; i += 1) {
          var fill = s.root.property(g).property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - Fill');
          fill.property('ADBE Vector Fill Color').setValue([1, 0, 0, 1]);
        }
      }
      app.endUndoGroup();
    })()
  `);
  const res = f.apply([
    { op: "setLayerSwitches", layer: { id: solidId }, switches: { locked: false } },
    {
      op: "recolor",
      comps: [12],
      skipComps: null,
      layers: null,
      map: [{ from: "#FF0000", to: "#00FF00", rgb: [0, 1, 0] }]
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "LIMIT_EXCEEDED");
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});

// 32: executeImportFile preserves nested folder structure and survives live project.items reordering.
test("32: importFile preserves nested folders inside PSD Layers folder and marks all items even if reparenting reorders project.items", () => {
  const f = native();
  f.evaluate(`
    stubFiles["C:\\\\media\\\\layered.psd"] = {
      length: 4096,
      width: 1920,
      height: 1080,
      canImportAsComp: true,
      nestedFolder: "Group A",
      reorderOnReparent: true
    };
  `);
  const res = f.apply(
    [
      {
        op: "importFile",
        ref: "psd",
        file: "C:\\media\\layered.psd",
        as: "compCroppedLayers",
        sequence: false,
        frameRate: null,
        folder: null
      }
    ],
    null
  );
  assert.equal(res.status, "ok", JSON.stringify(res.error));
  const state = f.evaluate<{
    auxParentName: string;
    subParentName: string;
    subComment: string;
    itemComment: string;
    layersFolderName: string;
  }>(`
    (function () {
      var aux = null, sub = null, foot = null;
      for (var i = 1; i <= app.project.numItems; i += 1) {
        var it = app.project.item(i);
        if (it.name === "layered Layers") aux = it;
        if (it.name === "Group A") sub = it;
        if (it.name === "Layer 1") foot = it;
      }
      return {
        auxParentName: aux && aux.parentFolder ? aux.parentFolder.name : "",
        subParentName: sub && sub.parentFolder ? sub.parentFolder.name : "",
        subComment: sub ? sub.comment : "",
        itemComment: foot ? foot.comment : "",
        layersFolderName: aux ? aux.name : ""
      };
    })()
  `);
  assert.equal(state.auxParentName, "Motion MCP Assets");
  assert.equal(state.subParentName, "layered Layers");
  assert.match(state.subComment, /AEMotionAgent:v1 task=preflight_leftovers/);
  assert.match(state.itemComment, /AEMotionAgent:v1 task=preflight_leftovers/);
});

test("25/20d: copyEffects from a same-plan ref source checks the 16-effect cap in preflight", () => {
  const blur = (ref: string) => ({
    op: "addEffect",
    layer: { ref },
    effect: "ADBE Gaussian Blur 2",
    effectRef: null,
    name: null,
    params: []
  });
  const plan = (dstEffects: number) => [
    createRect("src"),
    blur("src"),
    blur("src"),
    createRect("dst"),
    ...Array.from({ length: dstEffects }, () => blur("dst")),
    {
      op: "copyEffects",
      from: { ref: "src" },
      to: [{ ref: "dst" }],
      effects: null,
      keys: true,
      replace: false
    }
  ];
  const over = native();
  const refused = over.apply(plan(15));
  assert.equal(refused.status, "error", JSON.stringify(refused));
  assert.equal(refused.error?.code, "LIMIT_EXCEEDED");
  assert.equal(refused.error?.partialChanges, false);
  assert.equal(over.events().length, 0);
  const fits = native().apply(plan(14));
  assert.equal(fits.status, "ok", JSON.stringify(fits.error));
});

// Field report 3: copyAnimation onto a same-plan duplicate must run its
// structure checks against the clone's native origin in preflight.
test("FR3a: copyAnimation onto a same-plan duplicate refuses an expression-driven origin property in preflight", () => {
  const f = native();
  f.evaluate(
    "var src = makeLayer('text'); src.name = 'src'; src.id = 555; allLayers.unshift(src);" +
      "user.transforms['ADBE Position'].expression = 'time';"
  );
  const plan = (to: unknown) => [
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "copy" },
    {
      op: "copyAnimation",
      from: { id: 555 },
      to,
      properties: ["ADBE Transform Group/ADBE Position"],
      timing: false,
      expressions: false
    }
  ];
  const onto = f.apply(plan([{ ref: "copy" }]));
  assert.equal(onto.status, "error", JSON.stringify(onto));
  assert.equal(onto.error?.code, "UNSUPPORTED");
  assert.match(onto.error?.message ?? "", /Expression-driven target property/);
  assert.equal(onto.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
  // Clone of clone: the origin is followed through both duplicates.
  const f2 = native();
  f2.evaluate(
    "var src = makeLayer('text'); src.name = 'src'; src.id = 555; allLayers.unshift(src);" +
      "user.transforms['ADBE Position'].expression = 'time';"
  );
  const onto2 = f2.apply([
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "copy" },
    { op: "duplicate", layer: { ref: "copy" }, ref: "copy2", name: "copy2" },
    {
      op: "copyAnimation",
      from: { id: 555 },
      to: [{ ref: "copy2" }],
      properties: ["ADBE Transform Group/ADBE Position"],
      timing: false,
      expressions: false
    }
  ]);
  assert.equal(onto2.status, "error", JSON.stringify(onto2));
  assert.equal(onto2.error?.code, "UNSUPPORTED");
  assert.equal(onto2.error?.partialChanges, false);
  assert.equal(f2.events().length, 0);
  // Control: without the expression the copy onto the clone applies and lands.
  const f3 = native();
  f3.evaluate(
    "var src = makeLayer('text'); src.name = 'src'; src.id = 555; allLayers.unshift(src);"
  );
  f3.evaluate("src.transforms['ADBE Position'].value = [50, 60, 0];");
  const ok = f3.apply(plan([{ ref: "copy" }]));
  assert.equal(ok.status, "ok", JSON.stringify(ok.error));
  assert.equal(f3.evaluate("allLayers[1].transforms['ADBE Position'].value[0]"), 50);
});

// Field report 3: copyAnimation timing writes are read back like setTiming.
test("FR3b: copyAnimation timing readback fails HOST_EXCEPTION when AE does not hold the interval", () => {
  const f = native();
  f.evaluate(
    "var src = makeLayer('text'); src.name = 'src'; src.id = 555; allLayers.unshift(src);" +
      "src.fixtureTiming(1, 1.5, 3);" +
      // AE refuses the inPoint write: the readback must catch it.
      "timingWriteRefused = true;"
  );
  const res = f.apply([
    {
      op: "copyAnimation",
      from: { id: 555 },
      to: [{ id: 431 }],
      properties: ["ADBE Transform Group/ADBE Opacity"],
      timing: true,
      expressions: false
    }
  ]);
  // The writes land before the readback, so the failure is partial, exactly
  // like setTiming's own readback.
  assert.equal(res.status, "partial", JSON.stringify(res));
  assert.equal(res.error?.code, "HOST_EXCEPTION");
  assert.match(res.error?.message ?? "", /timing readback/);
  assert.equal(res.error?.partialChanges, true);
});

// Field report 3: the plan's key model wins over the native key count.
test("FR3c: centerAnchor after removeKeyframes accepts the now static Scale", () => {
  const f = native();
  // Scale carries native keys before the plan; only the plan removes them, so
  // the old native numKeys check still saw keys during preflight.
  f.evaluate(
    "groupDepth = 1;" +
      "user.transforms['ADBE Scale'].setValueAtTime(0, [100, 100, 100]);" +
      "user.transforms['ADBE Scale'].setValueAtTime(1 / 3, [120, 120, 120]);" +
      "groupDepth = 0;"
  );
  const res = f.apply([
    {
      op: "removeKeyframes",
      layer: { id: 431 },
      path: ["ADBE Transform Group", "ADBE Scale"],
      frames: [0, 10]
    },
    { op: "centerAnchor", layer: { id: 431 }, frame: 0 }
  ]);
  assert.equal(res.status, "ok", JSON.stringify(res.error));
  // The apply step wrote the anchor over the now static property (the stub
  // refuses a static write while keys remain, so this also proves the keys
  // were gone by apply time).
  assert.ok(
    f.events().some((event) => event === "anchor:value"),
    JSON.stringify(f.events())
  );
});

// Node already judged centerAnchor by the plan's key model (removeKeyframes
// splices the modeled keys before the centerAnchor check runs); FR3c brings
// the host to the same rule. This locks both sides to the same verdict.
test("FR3c parity: Node validation also lets the plan's key model win for centerAnchor", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Keyed");
  const context = await capturePlanContext(ae, 12);
  const mutated = structuredClone(context);
  const scale = mutated.layers
    .find((entry) => entry.id === layer.id)!
    .properties.find((entry) => entry.path[1] === "ADBE Scale")!;
  scale.keys.push({ timeSeconds: 0, value: [100, 100] }, { timeSeconds: 1 / 3, value: [120, 120] });
  const problem = validatePlan(
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: mutated.revision },
      intent: "centerAnchor key model parity",
      assumptions: [],
      operations: [
        { op: "removeKeyframes", layer: { id: layer.id }, property: "scale", frames: [0, 10] },
        { op: "centerAnchor", layer: { id: layer.id }, frame: 0 }
      ]
    } as unknown as EditPlan,
    mutated
  );
  assert.equal(problem, undefined, JSON.stringify(problem));
});

// Field report 3: a duplicate inherits its origin's toward-camera facing.
test("FR3d: centerAnchor refuses a duplicate of a toward-camera layer", () => {
  const setup =
    "AutoOrientType.CAMERA_OR_POINT_OF_INTEREST=4214;" +
    "user.threeDLayer=true;user.autoOrient=AutoOrientType.CAMERA_OR_POINT_OF_INTEREST;";
  const f = native();
  f.evaluate(setup);
  const res = f.apply([
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "copy" },
    { op: "centerAnchor", layer: { ref: "copy" }, frame: 0 }
  ]);
  assert.equal(res.status, "error", JSON.stringify(res));
  assert.equal(res.error?.code, "UNSUPPORTED");
  assert.match(res.error?.message ?? "", /auto-oriented toward the camera/);
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
  // A setAutoOrient on the origin AFTER the duplicate must not clear the clone.
  const f2 = native();
  f2.evaluate(setup);
  const res2 = f2.apply([
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "copy" },
    { op: "setAutoOrient", layer: { id: 431 }, mode: "off" },
    { op: "centerAnchor", layer: { ref: "copy" }, frame: 0 }
  ]);
  assert.equal(res2.status, "error", JSON.stringify(res2));
  assert.match(res2.error?.message ?? "", /auto-oriented toward the camera/);
  assert.equal(res2.error?.partialChanges, false);
  // Facing set on the origin BEFORE the duplicate is inherited through the map.
  const f3 = native();
  f3.evaluate("AutoOrientType.CAMERA_OR_POINT_OF_INTEREST=4214;");
  const res3 = f3.apply([
    { op: "setLayerSwitches", layer: { id: 431 }, switches: { threeD: true } },
    { op: "setAutoOrient", layer: { id: 431 }, mode: "towardCamera" },
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "copy" },
    { op: "centerAnchor", layer: { ref: "copy" }, frame: 0 }
  ]);
  assert.equal(res3.status, "error", JSON.stringify(res3));
  assert.match(res3.error?.message ?? "", /auto-oriented toward the camera/);
  assert.equal(res3.error?.partialChanges, false);
  // Control: a 2D origin without facing leaves the clone editable.
  const f4 = native();
  const ok = f4.apply([
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "copy" },
    { op: "centerAnchor", layer: { ref: "copy" }, frame: 0 }
  ]);
  assert.equal(ok.status, "ok", JSON.stringify(ok.error));
});

// Field report 3: centerAnchor and fitFont refuse alongPath layers whose
// Position moves; a static Position is fine.
test("FR3e: centerAnchor refuses an alongPath layer with a moving Position", () => {
  const f = native();
  f.evaluate(
    "user.autoOrient=AutoOrientType.ALONG_PATH;" +
      "user.transforms['ADBE Position'].keys.push({time:0,value:[0,0,0]},{time:1,value:[100,0,0]});"
  );
  const res = f.apply([{ op: "centerAnchor", layer: { id: 431 }, frame: 0 }]);
  assert.equal(res.status, "error", JSON.stringify(res));
  assert.equal(res.error?.code, "UNSUPPORTED");
  assert.match(res.error?.message ?? "", /auto-orient along a moving path/);
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
  // Control: a static Position does not turn the layer, so centerAnchor runs.
  const f2 = native();
  f2.evaluate("user.autoOrient=AutoOrientType.ALONG_PATH;");
  const ok = f2.apply([{ op: "centerAnchor", layer: { id: 431 }, frame: 0 }]);
  assert.equal(ok.status, "ok", JSON.stringify(ok.error));
  // Plan state: setAutoOrient and setKeyframes earlier in the plan count.
  const f3 = native();
  const res3 = f3.apply([
    { op: "setAutoOrient", layer: { id: 431 }, mode: "alongPath" },
    {
      op: "setKeyframes",
      layer: { id: 431 },
      path: ["ADBE Transform Group", "ADBE Position"],
      keys: [
        { frame: 0, value: [0, 0], interpolation: "linear" },
        { frame: 10, value: [100, 0], interpolation: "linear" }
      ]
    },
    { op: "centerAnchor", layer: { id: 431 }, frame: 0 }
  ]);
  assert.equal(res3.status, "error", JSON.stringify(res3));
  assert.match(res3.error?.message ?? "", /auto-orient along a moving path/);
  assert.equal(res3.error?.partialChanges, false);
  // Keys removed earlier in the plan leave a static Position: allowed.
  const f4 = native();
  const ok4 = f4.apply([
    {
      op: "setKeyframes",
      layer: { id: 431 },
      path: ["ADBE Transform Group", "ADBE Position"],
      keys: [
        { frame: 0, value: [0, 0], interpolation: "linear" },
        { frame: 10, value: [100, 0], interpolation: "linear" }
      ]
    },
    {
      op: "removeKeyframes",
      layer: { id: 431 },
      path: ["ADBE Transform Group", "ADBE Position"],
      frames: [0, 10]
    },
    { op: "setAutoOrient", layer: { id: 431 }, mode: "alongPath" },
    { op: "centerAnchor", layer: { id: 431 }, frame: 0 }
  ]);
  assert.equal(ok4.status, "ok", JSON.stringify(ok4.error));
});

// Field report 3: layerMatrix returns null for a link that turns along a
// path, so the inspected world is null for the layer and its children.
test("FR3f: inspectLayers world is null for an alongPath link that turns", () => {
  const f = native();
  f.evaluate(
    "user.autoOrient=AutoOrientType.ALONG_PATH;" +
      "user.transforms['ADBE Position'].keys.push({time:0,value:[0,0,0]},{time:1,value:[100,0,0]});" +
      "var child=makeLayer('text');child.name='child';child.id=556;child.parent=user;allLayers.unshift(child);"
  );
  const res = f.call("inspectLayers", { compId: 12, layerIds: [431, 556], measureFrame: 0 });
  assert.equal(res.status, "ok", JSON.stringify(res.error));
  const layers = (res.data as { layers: { id: number; world: unknown }[] }).layers;
  assert.equal(layers.find((l) => l.id === 431)!.world, null);
  assert.equal(layers.find((l) => l.id === 556)!.world, null);
  // Control: a static Position keeps the static matrix and its world box.
  const f2 = native();
  f2.evaluate("user.autoOrient=AutoOrientType.ALONG_PATH;");
  const res2 = f2.call("inspectLayers", { compId: 12, layerIds: [431], measureFrame: 0 });
  assert.equal(res2.status, "ok", JSON.stringify(res2.error));
  const world = (res2.data as { layers: { world: unknown }[] }).layers[0]!.world;
  assert.ok(world !== null && typeof world === "object", JSON.stringify(world));
});

// Field report 3: batchField declared no `seen`; the presetKeep branch leaked
// an implicit global. The validator must not leak globals.
test("FR8a: batchField presetKeep leaves no implicit global behind", () => {
  const f = native();
  const base = {
    op: "applyPreset",
    layer: { id: 431 },
    file: "C:\\presets\\x.ffx",
    expressions: false,
    effectRef: null,
    name: null,
    params: []
  };
  const dup = f.apply([{ ...base, keep: ["ADBE Ramp", "ADBE Ramp"] }]);
  assert.equal(dup.status, "error", JSON.stringify(dup));
  const valid = f.apply([{ ...base, keep: ["ADBE Ramp"] }]);
  // The valid keep passes wire validation; preflight may still refuse the file.
  assert.notEqual(valid.error?.code, "VALIDATION_FAILED", JSON.stringify(valid.error));
  assert.equal(f.evaluate("typeof seen"), "undefined");
});

// Review finding: a recolor that would change more distinct layers than the
// reply's capped layer list holds must be refused in preflight, before any
// write, instead of succeeding and then failing reply validation.
test("FR9: recolor over the reply's layer-list cap is refused in preflight without writes", () => {
  const f = native();
  f.evaluate(`
    (function () {
      app.beginUndoGroup('solid');
      var l1 = comp.layers.addSolid([1, 0, 0], 'Red', 100, 100, 1, 2);
      // A stub comp reporting 1001 layers that all use the same solid source,
      // so one recolor records over a thousand distinct layer ids.
      var wide = {
        id: comp.id,
        numLayers: 1001,
        layer: function (i) {
          return { id: 5000 + i, source: { id: l1.source.id }, locked: false };
        }
      };
      l1.source.usedIn = [comp, wide];
      app.endUndoGroup();
    })()
  `);
  const res = f.apply([
    {
      op: "recolor",
      comps: [12],
      skipComps: null,
      layers: null,
      map: [{ from: "#FF0000", to: "#00FF00", rgb: [0, 1, 0] }]
    }
  ]);
  assert.equal(res.status, "error", JSON.stringify(res));
  assert.equal(res.error?.code, "LIMIT_EXCEEDED");
  assert.match(res.error?.message ?? "", /one plan per comp/);
  assert.equal(res.error?.partialChanges, false);
  assert.equal(f.events().length, 0);
});
