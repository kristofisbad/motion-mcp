import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostResult, type HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// Stage 17 item 10 (D30) at the low-level batch: Time Remapping, freeze frame,
// stretch and precompose that leaves attributes, on the native stub comp
// (30 fps, 2 s). AE remaps only a source with duration, so the remapped layers
// are placed comp layers; solids, stills and text refuse (the stub's user layer
// 431 is text).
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
  const revision = () => {
    const result = call("inspectComp", { compId: 12 });
    assert.equal(result.status, "ok");
    return result.revision!;
  };
  const apply = (operations: unknown[], compId: number | null = 12) => {
    const rev = revision();
    evaluate("events.length = 0");
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "time_ops_check",
        summary: "Time ops check",
        compId,
        expectRevision: rev,
        operations
      }
    });
  };
  // A comp layer is the only created layer AE can time-remap, so the fixtures
  // place one: the stub creates project items only inside one undo group.
  const sourceComp = () =>
    evaluate<number>(
      "(function () { app.beginUndoGroup('source'); var source = app.project.items.addComp('Source comp', 320, 180, 1, 2, 30); app.endUndoGroup(); return source.id; })()"
    );
  return { evaluate, call, revision, apply, sourceComp };
}
const solid = (ref: string) => ({
  op: "createSolid",
  ref,
  name: ref,
  size: [10, 10],
  fill: [0, 0, 0],
  position: [0, 0]
});
const place = (ref: string, comp: number) => ({
  op: "placeComp",
  ref,
  comp,
  name: ref,
  position: [0, 0],
  startFrame: 0,
  above: null
});

test("ES3 host reads Time Remapping as the ADBE Time Remapping property, not a group", () => {
  // Real AE 26.5 exposes Time Remapping as one PROPERTY directly on the layer
  // (`propertyType` PROPERTY, the same object as `layer.timeRemap`); there is no
  // `ADBE Time Remap` child and no group, so a group-and-child lookup throws.
  const f = native();
  const created = f.apply([
    place("plate", f.sourceComp()),
    { op: "setTimeRemap", layer: { ref: "plate" }, enabled: true, keys: null }
  ]);
  assert.equal(created.status, "ok", JSON.stringify(created.error));
  assert.equal(
    f.evaluate("allLayers[0].property('ADBE Time Remapping').matchName"),
    "ADBE Time Remapping"
  );
  assert.equal(f.evaluate("allLayers[0].property('ADBE Time Remap')"), null);
  assert.equal(
    typeof f.evaluate("allLayers[0].property('ADBE Time Remapping').property"),
    "undefined"
  );
  // Scripting hands out a fresh wrapper per access (real AE 26.5 too), so the two
  // reads match by matchName; what matters is that both address the property.
  assert.equal(
    f.evaluate("allLayers[0].timeRemap.matchName"),
    f.evaluate("allLayers[0].property('ADBE Time Remapping').matchName")
  );
  // AE's two default keys prove the host reached the property itself.
  assert.equal(f.evaluate("allLayers[0].timeRemap.numKeys"), 2);
  assert.equal(f.evaluate("allLayers[0].timeRemapEnabled"), true);
});

test("a Time Remapping wrapper taken while the switch was off stays hidden", () => {
  // Real AE 26.5 refuses setValueAtTime through a wrapper resolved while the
  // switch was off ("the property or a parent property is hidden"), so the host
  // resolves the property again after switching remapping on. This stub models
  // that: without the re-resolve the keys tests above throw a HOST_EXCEPTION.
  const f = native();
  f.apply([place("plate", f.sourceComp())]);
  assert.equal(f.evaluate("allLayers[0].timeRemap.numKeys"), 0);
  assert.throws(() => f.evaluate("allLayers[0].timeRemap.setValueAtTime(0, 0)"));
  const plateId = f.evaluate<number>("allLayers[0].id");
  const enabled = f.apply([
    { op: "setTimeRemap", layer: { id: plateId }, enabled: true, keys: null }
  ]);
  assert.equal(enabled.status, "ok", JSON.stringify(enabled.error));
  assert.equal(f.evaluate("allLayers[0].timeRemap.numKeys"), 2);
  f.evaluate("app.beginUndoGroup('write')");
  f.evaluate("allLayers[0].timeRemap.setValueAtTime(0.5, 0.1)");
  f.evaluate("app.endUndoGroup()");
  assert.equal(f.evaluate("allLayers[0].timeRemap.numKeys"), 3);
});

test("ES3 host writes Time Remapping keys, freeze frame and stretch in one undo group", () => {
  const f = native();
  const source = f.sourceComp();
  const before = f.revision();
  const created = f.apply([
    place("plate", source),
    {
      op: "setTimeRemap",
      layer: { ref: "plate" },
      enabled: true,
      keys: [
        { frame: 0, sourceFrame: 6, interpolation: "linear" },
        { frame: 30, sourceFrame: 48, interpolation: "hold" }
      ]
    }
  ]);
  assert.equal(created.status, "ok", JSON.stringify(created.error));
  assert.notEqual(f.revision(), before);
  const events = f.evaluate<string>("events.join()");
  assert.equal(events.split(",")[0], "begin");
  assert.equal(events.split(",").at(-1), "end");
  assert.equal(f.evaluate("groupDepth"), 0);
  const layer = (f.evaluate("allLayers[0].id") as number) || 0;
  assert.ok(layer > 0);
  assert.equal(f.evaluate("allLayers[0].timeRemapEnabled"), true);
  assert.equal(f.evaluate("allLayers[0].canSetTimeRemapEnabled"), true);
  assert.equal(f.evaluate("allLayers[0].timeRemap.numKeys"), 2);
  assert.equal(f.evaluate("allLayers[0].timeRemap.keyTime(2)"), 1);
  assert.equal(f.evaluate("allLayers[0].timeRemap.keyValue(2)"), 1.6);
  assert.equal(f.evaluate("allLayers[0].timeRemap.keyOutInterpolationType(2)"), "hold");
  assert.equal(f.evaluate("allLayers[0].timeRemap.keyInInterpolationType(1)"), "linear");
  // The changed layer is reported, and its keys are replaced by the request.
  assert.deepEqual(created.changedLayerIds, [layer]);
});

test("ES3 host freeze frame leaves one hold key at the visible in-point", () => {
  const f = native();
  const result = f.apply([
    place("plate", f.sourceComp()),
    { op: "setTimeRemap", layer: { ref: "plate" }, enabled: true, keys: null },
    { op: "setTiming", layer: { ref: "plate" }, timing: { startFrame: 6, inFrame: 6 } },
    { op: "freezeFrame", layer: { ref: "plate" }, frame: 12 }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.evaluate("allLayers[0].timeRemap.numKeys"), 1);
  assert.equal(f.evaluate("allLayers[0].timeRemap.keyTime(1)"), f.evaluate("allLayers[0].inPoint"));
  assert.equal(f.evaluate("allLayers[0].timeRemap.keyValue(1)"), 0.4);
  assert.equal(f.evaluate("allLayers[0].timeRemap.keyOutInterpolationType(1)"), "hold");
});

test("ES3 host stretch keeps the bar's earlier edge and scales it, refusing 0 and stale APIs", () => {
  const f = native();
  const halved = f.apply([
    place("plate", f.sourceComp()),
    { op: "setTimeStretch", layer: { ref: "plate" }, percent: 50 }
  ]);
  assert.equal(halved.status, "ok", JSON.stringify(halved.error));
  assert.equal(f.evaluate("allLayers[0].stretch"), 50);
  // AE multiplies the bar by |new| / |old|: 2 s at 50% reads back 1 s (twice as
  // fast), and the in-point stays.
  assert.equal(f.evaluate("allLayers[0].inPoint"), 0);
  assert.equal(f.evaluate("allLayers[0].outPoint"), 1);
  // Real AE 26.5.4 rescales around its own anchor (the stub: the start), which
  // would put a reversed bar before the comp start; the host shifts the start so
  // the bar keeps its earlier edge and reads back reversed (in > out).
  const flipped = f.apply([
    { op: "setTimeStretch", layer: { id: f.evaluate("allLayers[0].id") as number }, percent: -100 }
  ]);
  assert.equal(flipped.status, "ok", JSON.stringify(flipped.error));
  assert.equal(f.evaluate("allLayers[0].inPoint"), 2);
  assert.equal(f.evaluate("allLayers[0].outPoint"), 0);
  assert.equal(f.evaluate("allLayers[0].startTime"), 2);
  const quarter = f.apply([
    { op: "setTimeStretch", layer: { id: f.evaluate("allLayers[0].id") as number }, percent: 25 }
  ]);
  assert.equal(quarter.status, "ok", JSON.stringify(quarter.error));
  assert.equal(f.evaluate("allLayers[0].inPoint"), 0);
  assert.equal(f.evaluate("allLayers[0].outPoint"), 0.5);
  assert.equal(f.evaluate("allLayers[0].startTime"), 0);
  // The native start AE ends at is not modelled, so a later timing edit or a
  // keyed property of the same layer in one batch refuses before mutation.
  const plateId = f.evaluate("allLayers[0].id") as number;
  const beforeMix = f.revision();
  const retimed = f.apply([
    { op: "setTimeStretch", layer: { id: plateId }, percent: 50 },
    { op: "setTiming", layer: { id: plateId }, timing: { startFrame: 3 } }
  ]);
  assert.equal(retimed.status, "error");
  assert.equal(retimed.error!.code, "UNSUPPORTED");
  assert.equal(retimed.error!.partialChanges, false);
  assert.equal(f.revision(), beforeMix);
  const reversed = f.apply([{ op: "setTimeStretch", layer: { id: 431 }, percent: -100 }]);
  // Layer 431 is text: it still stretches natively.
  assert.equal(reversed.status, "ok", JSON.stringify(reversed.error));
  assert.equal(f.evaluate("allLayers[allLayers.length - 1].stretch"), -100);
  // AE derives a remapped layer's duration from its keys, so the out-point rule
  // below cannot be stated for it: stretch refuses after a remap in one batch.
  const remapped = f.apply([
    place("plate", f.sourceComp()),
    { op: "setTimeRemap", layer: { ref: "plate" }, enabled: true, keys: null },
    { op: "setTimeStretch", layer: { ref: "plate" }, percent: 50 }
  ]);
  assert.equal(remapped.status, "error");
  assert.equal(remapped.error!.code, "UNSUPPORTED");
  assert.equal(remapped.error!.partialChanges, false);
  const before = f.revision();
  for (const [operations, code] of [
    [[{ op: "setTimeStretch", layer: { id: 431 }, percent: 0 }], "INVALID_VALUE"],
    [[{ op: "setTimeStretch", layer: { id: 431 }, percent: 10001 }], "INVALID_VALUE"],
    [[{ op: "setTimeStretch", layer: { id: 431 }, percent: 50, extra: 1 }], "VALIDATION_FAILED"]
  ] as [unknown[], string][]) {
    const refused = f.apply(operations);
    assert.equal(refused.status, "error", JSON.stringify(operations));
    assert.equal(refused.error!.code, code, JSON.stringify(operations));
    assert.equal(refused.error!.partialChanges, false);
    assert.equal(f.revision(), before);
    assert.equal(f.evaluate("events.length"), 0);
  }
});

test("ES3 host refuses remapping without a source that has duration", () => {
  const f = native();
  const before = f.revision();
  for (const operations of [
    // Text layer 431 has no source at all.
    [{ op: "setTimeRemap", layer: { id: 431 }, enabled: true, keys: null }],
    [{ op: "freezeFrame", layer: { id: 431 }, frame: 3 }],
    // AE 26.5: a solid's source is one frame, so it cannot be remapped either.
    [solid("plate"), { op: "setTimeRemap", layer: { ref: "plate" }, enabled: true, keys: null }],
    [solid("plate"), { op: "freezeFrame", layer: { ref: "plate" }, frame: 3 }]
  ]) {
    const refused = f.apply(operations);
    assert.equal(refused.status, "error", JSON.stringify(operations));
    assert.equal(refused.error!.code, "UNSUPPORTED", JSON.stringify(operations));
    assert.equal(refused.error!.partialChanges, false);
    assert.equal(f.revision(), before);
  }
  // Every refusal happens in preflight: no solid layer of those batches exists.
  assert.equal(f.evaluate("allLayers.length"), 1);
});

test("ES3 host keys need enabled: true and stay inside the comp and native bounds", () => {
  const f = native();
  // The source comps exist before the revision snapshot each refusal restores.
  const first = f.sourceComp();
  const second = f.sourceComp();
  const before = f.revision();
  for (const [operations, code] of [
    [
      [
        {
          op: "setTimeRemap",
          layer: { id: 431 },
          enabled: false,
          keys: [{ frame: 0, sourceFrame: 0, interpolation: "linear" }]
        }
      ],
      "INVALID_VALUE"
    ],
    [
      // A source frame past the 10800 s native bound (324000 frames at 30 fps).
      [place("plate", first), { op: "freezeFrame", layer: { ref: "plate" }, frame: 324001 }],
      "INVALID_VALUE"
    ],
    [
      [
        place("plate", second),
        {
          op: "setTimeRemap",
          layer: { ref: "plate" },
          enabled: true,
          keys: [{ frame: 10, sourceFrame: 0, interpolation: "easeIn" }]
        }
      ],
      "INVALID_VALUE"
    ]
  ] as [unknown[], string][]) {
    const refused = f.apply(operations);
    assert.equal(refused.status, "error", JSON.stringify(operations));
    assert.equal(refused.error!.code, code, JSON.stringify(operations));
    assert.equal(refused.error!.partialChanges, false);
    assert.equal(f.revision(), before);
  }
});

test("ES3 host precompose can leave attributes on one layer and keeps its ID", () => {
  const f = native();
  const result = f.apply([
    solid("plate"),
    {
      op: "precompose",
      layers: [{ ref: "plate" }],
      ref: "kept",
      name: "Kept",
      moveAttributes: false
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const data = result.data as {
    createdRefs: Record<string, number>;
    createdCompRefs: Record<string, number>;
    createdItemIds: number[];
    movedLayerIds: Record<string, number>;
  };
  const keptId = data.createdRefs.kept!;
  assert.deepEqual(data.movedLayerIds, {});
  assert.equal(typeof data.createdCompRefs.kept, "number");
  assert.ok(data.createdItemIds.includes(data.createdCompRefs.kept!));
  // Same layer, same ID, now a precomp layer of the new comp.
  assert.equal(f.evaluate("app.project.layerByID(" + keptId + ").id"), keptId);
  assert.equal(
    f.evaluate("app.project.layerByID(" + keptId + ").source.id"),
    data.createdCompRefs.kept
  );
  // A comp layer now: AE offers Time Remapping on it.
  assert.equal(f.evaluate("app.project.layerByID(" + keptId + ").canSetTimeRemapEnabled"), true);
  // No new comp layer replaced it: the comp still holds exactly the one layer,
  // and only that same-plan solid's own creation is reported.
  assert.ok(result.changedLayerIds.includes(keptId));
  assert.deepEqual(result.createdLayerIds, [keptId]);
  // The stub's own user text layer plus the kept solid: no extra comp layer.
  assert.equal(f.evaluate("allLayers.length"), 2);
  // A later operation in the same batch can edit the kept layer through its ref.
  const later = f.apply([
    solid("plate2"),
    {
      op: "precompose",
      layers: [{ ref: "plate2" }],
      ref: "kept2",
      name: "Kept2",
      moveAttributes: false
    },
    { op: "rename", layer: { ref: "kept2" }, name: "Renamed" }
  ]);
  assert.equal(later.status, "ok", JSON.stringify(later.error));
});

test("ES3 host precompose refuses leaving attributes for several or sourceless layers", () => {
  const f = native();
  const before = f.revision();
  for (const [operations, code] of [
    [
      [
        solid("a"),
        solid("b"),
        {
          op: "precompose",
          layers: [{ ref: "a" }, { ref: "b" }],
          ref: "both",
          name: "Both",
          moveAttributes: false
        }
      ],
      "INVALID_VALUE"
    ],
    [
      [{ op: "precompose", layers: [{ id: 431 }], ref: "t", name: "t", moveAttributes: false }],
      "UNSUPPORTED"
    ]
  ] as [unknown[], string][]) {
    const refused = f.apply(operations);
    assert.equal(refused.status, "error", JSON.stringify(operations));
    assert.equal(refused.error!.code, code, JSON.stringify(operations));
    assert.equal(refused.error!.partialChanges, false);
    assert.equal(f.revision(), before);
  }
  // Moving all attributes still accepts several layers.
  const moved = f.apply([
    solid("c"),
    solid("d"),
    { op: "precompose", layers: [{ ref: "c" }, { ref: "d" }], ref: "both", name: "Both" }
  ]);
  assert.equal(moved.status, "ok", JSON.stringify(moved.error));
  const data = moved.data as { movedLayerIds: Record<string, number> };
  assert.equal(Object.keys(data.movedLayerIds).length, 2);
});

test("ES3 host freezes a source frame past the target comp's end", () => {
  // freezeFrame's frame is a source frame: the 2 s source comp is placed in the
  // 2 s (60-frame) stub comp, and source frame 150 lies past both ends, which
  // AE shows as the source's last frame.
  const f = native();
  const result = f.apply([
    place("plate", f.sourceComp()),
    { op: "freezeFrame", layer: { ref: "plate" }, frame: 150 }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.evaluate("allLayers[0].timeRemap.numKeys"), 1);
  assert.equal(f.evaluate("allLayers[0].timeRemap.keyValue(1)"), 5);
});

test("ES3 host remaps a same-plan placeItem of a comp and refuses one of a still", () => {
  const f = native();
  const item = (ref: string, id: number) => ({
    op: "placeItem",
    ref,
    item: { id },
    comp: null,
    name: ref,
    position: [0, 0],
    startFrame: 0,
    above: null
  });
  const placed = f.apply([
    item("plate", f.sourceComp()),
    { op: "freezeFrame", layer: { ref: "plate" }, frame: 12 }
  ]);
  assert.equal(placed.status, "ok", JSON.stringify(placed.error));
  assert.equal(f.evaluate("allLayers[0].timeRemap.numKeys"), 1);
  const stillId = f.evaluate<number>(
    "(function () { app.beginUndoGroup('still'); stubFiles['C:\\\\\\\\media\\\\\\\\s.png'] = { length: 9, width: 4, height: 4, isStill: true }; var item = app.project.importFile(new ImportOptions(new File('C:\\\\\\\\media\\\\\\\\s.png'))); app.endUndoGroup(); return item.id; })()"
  );
  const before = f.revision();
  const refused = f.apply([
    item("still", stillId),
    { op: "freezeFrame", layer: { ref: "still" }, frame: 3 }
  ]);
  assert.equal(refused.status, "error");
  assert.equal(refused.error!.code, "UNSUPPORTED");
  assert.equal(refused.error!.partialChanges, false);
  assert.equal(f.revision(), before);
});

test("ES3 host edits an existing layer through its precompose moveAttributes: false ref", () => {
  // The ref names the kept layer itself: its timing reads the native layer
  // (a TypeError before) and a user layer kept this way still refuses delete.
  const f = native();
  const source = f.sourceComp();
  const placed = f.apply([place("plate", source)]);
  assert.equal(placed.status, "ok", JSON.stringify(placed.error));
  const plateId = placed.createdLayerIds[0]!;
  const keep = (ref: string) => ({
    op: "precompose",
    layers: [{ id: plateId }],
    ref,
    name: ref,
    moveAttributes: false
  });
  const kept = f.apply([
    keep("kept"),
    { op: "setTiming", layer: { ref: "kept" }, timing: { startFrame: 3 } }
  ]);
  assert.equal(kept.status, "ok", JSON.stringify(kept.error));
  assert.equal(f.evaluate("Math.round(app.project.layerByID(" + plateId + ").startTime * 30)"), 3);
  // Strip the ownership marker: the layer is the user's now.
  f.evaluate("app.project.layerByID(" + plateId + ").comment = ''");
  const before = f.revision();
  const refused = f.apply([keep("kept2"), { op: "delete", layer: { ref: "kept2" } }]);
  assert.equal(refused.status, "error");
  assert.equal(refused.error!.code, "UNSUPPORTED", JSON.stringify(refused.error));
  assert.equal(refused.error!.partialChanges, false);
  assert.equal(f.revision(), before);
});

test("ES3 host stretches a layer whose remapping the same batch switched off", () => {
  const f = native();
  const placed = f.apply([
    place("plate", f.sourceComp()),
    { op: "setTimeRemap", layer: { ref: "plate" }, enabled: true, keys: null }
  ]);
  assert.equal(placed.status, "ok", JSON.stringify(placed.error));
  const plateId = placed.createdLayerIds[0]!;
  const result = f.apply([
    { op: "setTimeRemap", layer: { id: plateId }, enabled: false, keys: null },
    { op: "setTimeStretch", layer: { id: plateId }, percent: 50 }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.evaluate("app.project.layerByID(" + plateId + ").timeRemapEnabled"), false);
  assert.equal(f.evaluate("app.project.layerByID(" + plateId + ").stretch"), 50);
});

// One kept layer addressed by its ID and by its precompose ref is one effect,
// mask and copy target: the tokens of both must move together.
function keptPlate(effects: string[]) {
  const f = native();
  const placed = f.apply([
    place("plate", f.sourceComp()),
    ...effects.map((effect) => ({
      op: "addEffect",
      layer: { ref: "plate" },
      effect,
      effectRef: null,
      name: null,
      params: []
    }))
  ]);
  assert.equal(placed.status, "ok", JSON.stringify(placed.error));
  const id = placed.createdLayerIds[0]!;
  const keep = {
    op: "precompose",
    layers: [{ id }],
    ref: "kept",
    name: "Kept",
    moveAttributes: false
  };
  const effectsNow = () =>
    f.evaluate<string>(
      "app.project.layerByID(" +
        id +
        ").effects.nodes.map(function (n) { return n.matchName + ':' + n.enabled; }).join(',')"
    );
  return { f, id, keep, effectsNow };
}

test("ES3 host keeps one effect order for a kept precompose layer named by id and ref", () => {
  const { f, id, keep, effectsNow } = keptPlate(["ADBE Gaussian Blur 2", "ADBE Ramp"]);
  const kept = { ref: "kept" };
  const result = f.apply([
    keep,
    // The first touch by ID used to start a second order next to the ref's.
    {
      op: "setEffectEnabled",
      layer: { id },
      effect: { index: 2, matchName: "ADBE Ramp" },
      enabled: true
    },
    { op: "addEffect", layer: kept, effect: "ADBE Ramp", effectRef: "a", name: null, params: [] },
    {
      op: "addEffect",
      layer: kept,
      effect: "ADBE Gaussian Blur 2",
      effectRef: "b",
      name: null,
      params: []
    },
    {
      op: "removeEffect",
      layer: { id },
      effect: { index: 1, matchName: "ADBE Gaussian Blur 2" }
    },
    { op: "setEffectEnabled", layer: kept, effect: { ref: "a" }, enabled: false },
    // The inspected index still names the second inspected effect.
    {
      op: "setEffectParams",
      layer: { id },
      effect: { index: 2, matchName: "ADBE Ramp" },
      params: [{ param: "ADBE Ramp-0002", value: "#FF0000" }]
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(effectsNow(), "ADBE Ramp:true,ADBE Ramp:false,ADBE Gaussian Blur 2:true");
  assert.deepEqual(
    JSON.parse(
      f.evaluate(
        "JSON.stringify(app.project.layerByID(" +
          id +
          ").effects.nodes.slice(0, 2).map(function (n) { return n.params[1].value; }))"
      )
    ),
    [
      [1, 0, 0, 1],
      [0, 0, 0, 1]
    ]
  );
});

test("ES3 host keeps one mask order for a kept precompose layer named by id and ref", () => {
  const { f, id, keep } = keptPlate([]);
  const box = (size: number) => ({
    vertices: [
      [0, 0],
      [size, 0],
      [size, size]
    ],
    inTangents: [
      [0, 0],
      [0, 0],
      [0, 0]
    ],
    outTangents: [
      [0, 0],
      [0, 0],
      [0, 0]
    ],
    closed: true
  });
  const mask = (layer: unknown, ref: string | null, size: number) => ({
    op: "addMask",
    layer,
    ref,
    mask: { shape: { path: box(size) } }
  });
  const first = f.apply([mask({ id }, null, 10)]);
  assert.equal(first.status, "ok", JSON.stringify(first.error));
  const result = f.apply([
    keep,
    mask({ ref: "kept" }, "a", 20),
    mask({ ref: "kept" }, "b", 30),
    { op: "removeMask", layer: { id }, mask: { index: 1 } },
    { op: "removeMask", layer: { ref: "kept" }, mask: { ref: "a" } }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.evaluate("app.project.layerByID(" + id + ").masks.numProperties"), 1);
  assert.equal(
    f.evaluate(
      "app.project.layerByID(" +
        id +
        ").masks.property(1).property('ADBE Mask Shape').value.vertices[1][0]"
    ),
    30
  );
});

test("copyEffects sees a kept precompose layer's earlier copies through id and ref", () => {
  const { f, id, keep, effectsNow } = keptPlate(["ADBE Gaussian Blur 2"]);
  const other = f.apply([
    place("other", f.sourceComp()),
    {
      op: "addEffect",
      layer: { ref: "other" },
      effect: "ADBE Ramp",
      effectRef: null,
      name: null,
      params: []
    }
  ]);
  const to = other.createdLayerIds[0]!;
  const copy = (from: unknown, target: unknown) => ({
    op: "copyEffects",
    from,
    to: [target],
    effects: null,
    keys: true,
    replace: false
  });
  const before = f.revision();
  const refused = f.apply([keep, copy({ id: to }, { ref: "kept" }), copy({ id: to }, { id })]);
  assert.equal(refused.error?.code, "VALIDATION_FAILED", JSON.stringify(refused));
  assert.equal(refused.error?.partialChanges, false);
  assert.equal(f.revision(), before);
  assert.equal(effectsNow(), "ADBE Gaussian Blur 2:true");
});

test("markers refuse a layer stretched earlier in the same batch, and its clone", () => {
  const f = native();
  const placed = f.apply([place("plate", f.sourceComp())]);
  assert.equal(placed.status, "ok", JSON.stringify(placed.error));
  const layer = { id: placed.createdLayerIds[0]! };
  const stretch = { op: "setTimeStretch", layer, percent: 200 };
  const mark = (target: unknown) => ({
    op: "addMarkers",
    target: { layer: target },
    markers: [{ frame: 5, comment: "", duration: 0, label: 0 }],
    replaceOwned: false
  });
  const duplicate = { op: "duplicate", layer, ref: "dup", name: "Dup" };
  const before = f.revision();
  for (const operations of [
    [stretch, mark(layer)],
    [mark(layer), stretch, mark(layer)],
    [stretch, duplicate, mark({ ref: "dup" })]
  ]) {
    const result = f.apply(operations);
    assert.equal(result.error?.code, "UNSUPPORTED", JSON.stringify(result));
    assert.match(result.error!.message, /Markers on time-stretched layers/);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.revision(), before);
  }
  // A stretch of 100 leaves the layer at normal speed.
  const same = f.apply([{ op: "setTimeStretch", layer, percent: 100 }, mark(layer)]);
  assert.equal(same.status, "ok", JSON.stringify(same.error));
  // Marking first is fine: the markers follow the stretch.
  const marked = f.apply([{ ...mark(layer), replaceOwned: true }, stretch]);
  assert.equal(marked.status, "ok", JSON.stringify(marked.error));
  // The clone of a layer that was already stretched refuses too.
  const clone = f.apply([duplicate, mark({ ref: "dup" })]);
  assert.equal(clone.error?.code, "UNSUPPORTED", JSON.stringify(clone));
});
