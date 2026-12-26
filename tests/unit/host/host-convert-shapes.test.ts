import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostResult, type HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// Stage 17 item 15 (D35) at the low-level ES3 batch on the native stub:
// convertToShapes runs exactly one whitelisted menu command (id looked up via
// app.findMenuCommandId, 0 refuses before any write), selects only the target,
// restores the selection, marks the new shape layer and reports
// {createdLayerId, sourceLayerId}. The stub's user layer 431 is a text layer.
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
    evaluate("events.length = 0; menuLookups.length = 0");
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "convert_shapes_check",
        summary: "Convert shapes check",
        compId,
        expectRevision: rev,
        operations
      }
    });
  };
  const events = () => evaluate<string[]>("events.slice(0)");
  const menuLookups = () => evaluate<string[]>("menuLookups.slice(0)");
  // Import a file footage item and place it as a layer in the stub comp.
  const addFileFootage = (path: string, width = 100, height = 100) =>
    evaluate<number>(
      "(function () { stubFiles[" +
        JSON.stringify(path) +
        "] = {length: 10, width: " +
        width +
        ", height: " +
        height +
        "}; app.beginUndoGroup('import'); var item = app.project.importFile(new ImportOptions(new File(" +
        JSON.stringify(path) +
        "))); var layer = comp.layers.add(item); app.endUndoGroup(); return layer.id; })()"
    );
  return { evaluate, call, revision, apply, events, menuLookups, addFileFootage };
}
// The batch contract always carries ref explicitly (null when omitted).
const convert = (layer: unknown, ref: string | null = null) => ({
  op: "convertToShapes",
  layer,
  ref
});

test("ES3 host converts the text layer with exactly the text menu command", () => {
  const f = native();
  const result = f.apply([convert({ id: 431 }, "shapes")]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.deepEqual(f.menuLookups().join("|"), "Create Shapes from Text");
  assert.ok(f.events().includes("command:3781"), JSON.stringify(f.events()));
  assert.equal(result.createdLayerIds.length, 1);
  const created = result.createdLayerIds[0]!;
  const data = result.data as {
    createdRefs: Record<string, number>;
    converted: { operationIndex: number; createdLayerId: number; sourceLayerId: number }[];
  };
  assert.equal(data.createdRefs.shapes, created);
  assert.deepEqual(JSON.parse(JSON.stringify(data.converted)), [
    { operationIndex: 0, createdLayerId: created, sourceLayerId: 431 }
  ]);
  // The new layer is a marked shape layer named after the source; the source
  // stays with its video switch off; the user's selection is restored.
  const state = f.evaluate<{
    kind: string;
    name: string;
    comment: string;
    enabled: boolean;
    sourceThere: boolean;
    selectedIds: number[];
  }>(
    "(function () { var l = app.project.layerByID(" +
      created +
      "); var s = app.project.layerByID(431); return { kind: l instanceof ShapeLayer ? 'shape' : 'other', name: l.name, comment: l.comment, enabled: s.enabled, sourceThere: !!s, selectedIds: comp.selectedLayers.map(function (x) { return x.id; }) }; })()"
  );
  assert.equal(state.kind, "shape");
  assert.equal(state.name, "User artwork Outlines");
  assert.match(state.comment, /AEMotionAgent:v1 task=convert_shapes_check/);
  assert.equal(state.enabled, false);
  assert.equal(state.sourceThere, true);
  assert.deepEqual(state.selectedIds.join(","), "431");
});

test("ES3 host converts vector footage with the vector menu command only", () => {
  const f = native();
  const svgId = f.addFileFootage("/stub/logo.svg");
  const result = f.apply([convert({ id: svgId }, "vec")]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.deepEqual(f.menuLookups().join("|"), "Create Shapes from Vector Layer");
  assert.ok(f.events().includes("command:3973"), JSON.stringify(f.events()));
  assert.equal(
    (result.data as { createdRefs: Record<string, number> }).createdRefs.vec,
    result.createdLayerIds[0]
  );
});

test("ES3 host refuses raster footage, solids, shape layers and locked layers before any command", () => {
  const f = native();
  const pngId = f.addFileFootage("/stub/photo.png");
  const raster = f.apply([convert({ id: pngId })]);
  assert.equal(raster.status, "error");
  assert.equal(raster.error?.code, "UNSUPPORTED");
  assert.equal(raster.error?.partialChanges, false);
  assert.equal(f.events().filter((event) => event.indexOf("command:") === 0).length, 0);
  assert.equal(f.menuLookups().length, 0); // kind refused before the id lookup

  // Shape layer refuses.
  const shape = f.apply([
    {
      op: "createShape",
      ref: "card",
      name: "card",
      shape: "rect",
      size: [100, 100],
      fill: [0, 0, 1],
      position: [0, 0]
    }
  ]);
  assert.equal(shape.status, "ok", JSON.stringify(shape.error));
  const shapeRef = (shape.data as { createdRefs: Record<string, number> }).createdRefs.card;
  const onShape = f.apply([convert({ id: shapeRef })]);
  assert.equal(onShape.status, "error");
  assert.equal(onShape.error?.code, "UNSUPPORTED");

  // Locked layer refuses LAYER_LOCKED.
  f.evaluate("app.project.layerByID(431).locked = true");
  const locked = f.apply([convert({ id: 431 })]);
  assert.equal(locked.status, "error");
  assert.equal(locked.error?.code, "LAYER_LOCKED");
  f.evaluate("app.project.layerByID(431).locked = false");
  assert.equal(f.events().filter((event) => event.indexOf("command:") === 0).length, 0);
});

test("ES3 host refuses UNSUPPORTED when findMenuCommandId returns 0 (localized AE)", () => {
  const f = native();
  f.evaluate("app.findMenuCommandId = function (name) { menuLookups.push(name); return 0; }");
  const result = f.apply([convert({ id: 431 })]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.match(result.error?.message ?? "", /Create Shapes from Text/);
  assert.equal(result.error?.partialChanges, false);
  assert.equal(f.events().filter((event) => event.indexOf("command:") === 0).length, 0);
  assert.equal(f.evaluate<number>("comp.numLayers"), 1); // nothing was created
});

test("ES3 host reports a partial change when the command leaves no new shape layer", () => {
  const f = native();
  // Simulate a command that runs but creates nothing.
  f.evaluate("app.executeCommand = function (id) { write('command:' + id); };");
  const result = f.apply([convert({ id: 431 })]);
  assert.equal(result.status, "partial", JSON.stringify(result.error));
  assert.equal(result.error?.code, "HOST_EXCEPTION");
  assert.equal(result.error?.partialChanges, true);
  assert.match(result.error?.message ?? "", /exactly one new shape layer/);
});

test("ES3 host validates the batch op fields and duplicate refs", () => {
  const f = native();
  const bad = f.apply([{ op: "convertToShapes", layer: { id: 431 }, ref: "x", extra: 1 }]);
  assert.equal(bad.status, "error");
  assert.equal(bad.error?.code, "VALIDATION_FAILED");
  const dup = f.apply([convert({ id: 431 }, "x"), convert({ id: 431 }, "x")]);
  assert.equal(dup.status, "error");
  assert.match(dup.error?.message ?? "", /Duplicate created-layer reference/);
  assert.equal(f.events().filter((event) => event.indexOf("command:") === 0).length, 0);
});

// comp.selectedLayers is rebuilt on every read in AE (and in the stub): with
// several user-selected layers the host must still run the command on the
// target alone and give the user their whole selection back.
test("ES3 host converts only the target when the user has several layers selected", () => {
  const f = native();
  f.addFileFootage("/stub/a.png");
  f.addFileFootage("/stub/b.png");
  const before = f.evaluate<number[]>(
    "(function () { var i, ids = []; for (i = 1; i <= comp.numLayers; i += 1) { comp.layer(i).selected = true; ids.push(comp.layer(i).id); } return ids; })()"
  );
  assert.ok(before.length >= 3, "the fixture needs at least three layers");
  const result = f.apply([convert({ id: 431 }, "shapes")]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(result.createdLayerIds.length, 1);
  const selected = f.evaluate<number[]>(
    "(function () { return comp.selectedLayers.map(function (x) { return x.id; }); })()"
  );
  assert.deepEqual([...selected].sort(), [...before].sort());
});

// Regression (review item 1): a same-batch {ref} source resolves to no native
// layer in preflight (only duplicates carry an origin), so the kind must come
// from the created-type record: createText converts with the text command.
test("ES3 host converts a same-batch createText ref via the created-type record", () => {
  const f = native();
  const result = f.apply([
    {
      op: "createText",
      ref: "title",
      name: "Title",
      text: "AB",
      style: { font: "ArialMT", size: 120, fill: [1, 1, 1] },
      position: [10, 10],
      box: null
    },
    convert({ ref: "title" }, "shapes")
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.deepEqual(f.menuLookups().join("|"), "Create Shapes from Text");
  assert.ok(f.events().includes("command:3781"), JSON.stringify(f.events()));
  const data = result.data as {
    createdRefs: Record<string, number>;
    converted: { operationIndex: number; createdLayerId: number; sourceLayerId: number }[];
  };
  assert.equal(data.createdRefs.shapes, result.createdLayerIds[1]);
  assert.deepEqual(JSON.parse(JSON.stringify(data.converted)), [
    {
      operationIndex: 1,
      createdLayerId: result.createdLayerIds[1],
      sourceLayerId: data.createdRefs.title
    }
  ]);
});

// Regression (review item 1): any other same-batch created kind refuses
// UNSUPPORTED before any command - a same-plan createShape (or createImage,
// raster) is never convertible.
test("ES3 host refuses convertToShapes on a same-batch createShape ref", () => {
  const f = native();
  const result = f.apply([
    {
      op: "createShape",
      ref: "card",
      name: "card",
      shape: "rect",
      size: [100, 100],
      fill: [0, 0, 1],
      position: [0, 0]
    },
    convert({ ref: "card" })
  ]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(result.error?.partialChanges, false);
  assert.equal(f.menuLookups().length, 0); // refused before the command id lookup
  assert.equal(f.events().filter((event) => event.indexOf("command:") === 0).length, 0);
});

// Regression (review item 4): the host validateBatch counts every ref-less
// convertToShapes against limits.createdLayers too, like batchProblem.
test("ES3 host counts every ref-less convertToShapes against limits.createdLayers", () => {
  const f = native();
  const ops: unknown[] = [];
  for (let k = 0; k < 101; k += 1) ops.push(convert({ id: 431 }));
  const result = f.apply(ops);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "LIMIT_EXCEEDED");
  assert.match(result.error?.message ?? "", /Too many layers or comps/);
  assert.equal(f.events().filter((event) => event.indexOf("command:") === 0).length, 0);
});

// Regression (batch review 4): the converted ref is the new shape layer, not
// its source: timing edits and duplicates work, text edits refuse in preflight.
test("ES3 host models a convertToShapes ref as the new shape layer", () => {
  const f = native();
  const result = f.apply([
    {
      op: "createText",
      ref: "title",
      name: "Title",
      text: "AB",
      style: { font: "ArialMT", size: 120, fill: [1, 1, 1] },
      position: [10, 10],
      box: null
    },
    convert({ ref: "title" }, "shapes"),
    { op: "setTiming", layer: { ref: "shapes" }, timing: { startFrame: 3 } },
    { op: "duplicate", layer: { ref: "shapes" }, ref: "copy", name: "Copy" }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const before = f.revision();
  const refused = f.apply([
    convert({ id: 431 }, "outlines"),
    { op: "setText", layer: { ref: "outlines" }, text: "Nope" }
  ]);
  assert.equal(refused.status, "error", JSON.stringify(refused));
  assert.equal(refused.error!.partialChanges, false, JSON.stringify(refused.error));
  assert.equal(f.revision(), before);
  assert.ok(!f.events().includes("command:3781"), JSON.stringify(f.events()));
});

test("ES3 host refuses convertToShapes on a layer an earlier precompose kept", () => {
  // precompose moveAttributes: false turns the kept vector layer into a
  // precomp layer, by its ref or its old id; refuse before any change instead
  // of failing mid-batch (review finding on batchRefAliases).
  const f = native();
  const aiId = f.addFileFootage("/stub/artwork.ai");
  for (const target of [{ ref: "kept" }, { id: aiId }]) {
    const before = f.revision();
    const result = f.apply([
      {
        op: "precompose",
        layers: [{ id: aiId }],
        ref: "kept",
        name: "Kept",
        moveAttributes: false
      },
      convert(target, "shapes")
    ]);
    assert.equal(result.status, "error", JSON.stringify(target));
    assert.equal(result.error!.code, "UNSUPPORTED");
    assert.equal(result.error!.operationIndex, 1);
    assert.equal(result.error!.partialChanges, false);
    assert.equal(f.revision(), before);
    assert.equal(f.menuLookups().length, 0);
  }
});
