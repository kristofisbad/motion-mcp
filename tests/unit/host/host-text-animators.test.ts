import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  batchProblem,
  validateHostResult,
  type BatchOperation,
  type HostBatch,
  type HostResult
} from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

const A = BATCH_CONTRACT.textAnimators;

const create: BatchOperation = {
  op: "createText",
  ref: "title",
  name: "Title",
  text: "HELLO WORLD",
  style: { font: "ArialMT", size: 120, fill: [1, 1, 1] },
  position: [960, 540],
  box: null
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
  function batch(operations: BatchOperation[]): HostBatch {
    return {
      schemaVersion: 1,
      taskId: "test",
      summary: "Text animator host regression",
      compId: 12,
      expectRevision: revision(),
      operations
    };
  }
  function apply(operations: BatchOperation[]) {
    return call("applyBatch", { batch: batch(operations) });
  }
  // Native animator state of a layer, read straight from the stub nodes.
  function animatorState(layerId: number): Record<string, unknown> {
    const probe = `JSON.stringify((function () {
      var layer = null, i;
      for (i = 1; i <= comp.numLayers; i += 1) if (comp.layer(i).id === ${layerId}) layer = comp.layer(i);
      var parade = layer.property(${JSON.stringify(A.textGroup)}).property(${JSON.stringify(A.parade)});
      var atom = parade.property(1);
      var props = atom.property(${JSON.stringify(A.propsGroup)});
      var names = ${JSON.stringify(Object.values(A.props))};
      var out = { paradeCount: parade.numProperties, numProps: props.numProperties, hidden: {}, values: {}, selector: null };
      for (i = 0; i < names.length; i += 1) {
        var p = props.property(names[i]);
        out.hidden[names[i]] = p ? p.hidden : null;
        out.values[names[i]] = p ? p.value : null;
      }
      var sel = atom.property(${JSON.stringify(A.selectors)}).property(1);
      var adv = sel.property(${JSON.stringify(A.advanced)});
      out.selector = {
        units: adv.property(${JSON.stringify(A.units)}).value,
        type: adv.property(${JSON.stringify(A.type)}).value,
        shape: adv.property(${JSON.stringify(A.shape)}).value,
        start: sel.property(${JSON.stringify(A.start)}).value,
        end: sel.property(${JSON.stringify(A.end)}).value,
        offsetKeys: sel.property(${JSON.stringify(A.offset)}).numKeys,
        offsetKeyValues: (function () { var p = sel.property(${JSON.stringify(A.offset)}), v = [], k; for (k = 1; k <= p.numKeys; k += 1) v.push(p.keyValue(k)); return v; })()
      };
      return out;
    })())`;
    return JSON.parse(evaluate<string>(probe)) as Record<string, unknown>;
  }
  return { context, evaluate, call, revision, batch, apply, animatorState };
}

test("D28 contract carries the real AE 26.5.4 range-selector numbering", () => {
  assert.deepEqual(A.unitsByName, { percentage: 1, index: 2 });
  assert.deepEqual(A.basedOnByName, {
    characters: 1,
    charactersExcludingSpaces: 2,
    words: 3,
    lines: 4
  });
  assert.deepEqual(A.shapesByName, {
    square: 1,
    rampUp: 2,
    rampDown: 3,
    triangle: 4,
    round: 5,
    smooth: 6
  });
  assert.equal(A.propsChildren, 103);
  assert.equal(A.start, "ADBE Text Percent Start");
  assert.equal(A.end, "ADBE Text Percent End");
  assert.equal(A.offset, "ADBE Text Percent Offset");
  assert.equal(A.indexStart, "ADBE Text Index Start");
  assert.equal(A.indexEnd, "ADBE Text Index End");
  assert.equal(A.indexOffset, "ADBE Text Index Offset");
  assert.equal(A.type, "ADBE Text Range Type2");
});

test("addTextAnimator activates all seven properties individually and keys the percent offset", () => {
  const f = fixture();
  const result = f.apply([
    structuredClone(create),
    {
      op: "addTextAnimator",
      layer: { ref: "title" },
      ref: "anim",
      name: "Reveal",
      properties: {
        opacity: 0,
        position: [0, -40],
        scale: [50, 60],
        rotation: 45,
        blur: [4, 6],
        fillColor: [1, 0, 0],
        tracking: 120
      },
      selector: {
        basedOn: "words",
        shape: "rampDown",
        start: 0,
        end: 100,
        offset: [
          { frame: 0, value: 100, ease: "linear" },
          { frame: 24, value: 0, ease: "easeOut" }
        ]
      }
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result));
  const layerId = result.createdLayerIds[0]!;
  const state = f.animatorState(layerId);
  // The group always enumerates 103 children; added properties are the
  // specific unhidden ones that read back their values.
  assert.equal(state.numProps, A.propsChildren);
  const hidden = state.hidden as Record<string, boolean>;
  const values = state.values as Record<string, unknown>;
  for (const name of Object.values(A.props)) assert.equal(hidden[name], false, name);
  assert.deepEqual(values[A.props.opacity], 0);
  assert.deepEqual(values[A.props.position], [0, -40, 0]);
  assert.deepEqual(values[A.props.scale], [50, 60, 100]);
  assert.equal(values[A.props.rotation], 45);
  assert.deepEqual(values[A.props.blur], [4, 6]);
  // An AE colour value reads back [r, g, b, a]; the host's read-back check
  // compares RGB only (real AE run 2 refused the word fixture on this).
  assert.deepEqual(values[A.props.fillColor], [1, 0, 0, 1]);
  assert.equal(values[A.props.tracking], 120);
  // basedOn went to Type2 (3 = words), units stayed percentage (1).
  const selector = state.selector as Record<string, unknown>;
  assert.equal(selector.units, 1);
  assert.equal(selector.type, 3);
  assert.equal(selector.shape, 3);
  assert.equal(selector.start, 0);
  assert.equal(selector.end, 100);
  assert.equal(selector.offsetKeys, 2);
  assert.deepEqual(selector.offsetKeyValues, [100, 0]);
  // Inspection reports the enums by name plus units.
  const inspection = f.call("inspectLayers", { compId: 12, layerIds: [layerId] });
  assert.equal(inspection.status, "ok");
  const text = JSON.stringify(inspection.data);
  assert.ok(text.includes('"basedOn":"words"'), text);
  assert.ok(text.includes('"units":"percentage"'), text);
  assert.ok(text.includes('"shape":"rampDown"'), text);
  assert.ok(text.includes('"name":"Reveal"'), text);
  // Inspection reports the fill colour as RGB, which the contract validates.
  assert.ok(text.includes('"fillColor":{"value":[1,0,0],'), text);
});

test("text style caps go through fontCapsOption and leading 0 means auto", () => {
  const f = fixture();
  const result = f.apply([
    {
      ...structuredClone(create),
      style: { font: "ArialMT", size: 72, fill: [1, 1, 1], allCaps: true, leading: 90 }
    } as BatchOperation,
    { op: "setTextStyle", layer: { ref: "title" }, style: { smallCaps: false } }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result));
  const layerId = result.createdLayerIds[0]!;
  const doc = (expr: string) =>
    f.evaluate(
      "(function(){var l=allLayers.filter(function(x){return x.id===" +
        layerId +
        "})[0];return l.sourceText.value." +
        expr +
        ";})()"
    );
  // allCaps/smallCaps are read-only natively; the one caps state is the enum.
  assert.equal(doc("allCaps"), true);
  assert.equal(doc("smallCaps"), false);
  assert.equal(doc("autoLeading"), false);
  assert.equal(doc("leading"), 90);
  const next = f.apply([
    { op: "setTextStyle", layer: { id: layerId }, style: { smallCaps: true, leading: 0 } }
  ]);
  assert.equal(next.status, "ok", JSON.stringify(next));
  assert.equal(doc("allCaps"), false);
  assert.equal(doc("smallCaps"), true);
  assert.equal(doc("autoLeading"), true);
  const off = f.apply([
    { op: "setTextStyle", layer: { id: layerId }, style: { smallCaps: false } }
  ]);
  assert.equal(off.status, "ok", JSON.stringify(off));
  assert.equal(doc("smallCaps"), false);
  assert.equal(doc("fontCapsOption"), f.evaluate("FontCapsOption.FONT_NORMAL_CAPS"));
});

test("the host pins Units = percentage before percent writes (hidden-family rule)", () => {
  const f = fixture();
  const first = f.apply([
    structuredClone(create),
    {
      op: "addTextAnimator",
      layer: { ref: "title" },
      ref: "anim",
      name: null,
      properties: { opacity: 0 },
      selector: null
    }
  ]);
  assert.equal(first.status, "ok", JSON.stringify(first));
  const layerId = first.createdLayerIds[0]!;
  // Inspection lists only added properties (canSetExpression true natively),
  // not the 102 dormant ones that always exist.
  const listed = f.call("inspectLayers", { compId: 12, layerIds: [layerId] });
  const listedText = JSON.stringify(listed.data);
  assert.ok(listedText.includes('"properties":{"opacity":{'), listedText);
  assert.ok(!listedText.includes('"scale":{'), listedText);
  // Flip the selector to index units natively (bypassing the write fence).
  f.evaluate(
    `(function () {
      var layer = comp.layer(1);
      var node = layer.animators.nodes[0].selectors[0];
      node.units.value = 2;
      try { node.percent.start.setValue(5); return "percent wrote while index"; }
      catch (e) { return "hidden: " + e.description; }
    })()`
  );
  const refusal = f.evaluate<string>(
    `(function () {
      var node = comp.layer(1).animators.nodes[0].selectors[0];
      try { node.percent.start.setValue(5); return "no-throw"; } catch (e) { return e.description; }
    })()`
  );
  assert.match(refusal, /hidden/);
  // A selector patch through the host must pin units back to percentage first.
  const patched = f.apply([
    {
      op: "setTextAnimatorSelector",
      layer: { id: layerId },
      animator: { index: 1 },
      selector: 1,
      patch: { start: 10, basedOn: "lines" }
    }
  ] as BatchOperation[]);
  assert.equal(patched.status, "ok", JSON.stringify(patched));
  const state = f.animatorState(layerId);
  const selector = state.selector as Record<string, unknown>;
  assert.equal(selector.units, 1);
  assert.equal(selector.start, 10);
  assert.equal(selector.type, 4);
});

test("stub native facts: units enum range 1-2 and hidden families", () => {
  const f = fixture();
  const result = f.apply([
    structuredClone(create),
    {
      op: "addTextAnimator",
      layer: { ref: "title" },
      ref: null,
      name: null,
      properties: { opacity: 0 },
      selector: null
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result));
  // Units accepts 1 and 2 and refuses 3 with the native range error.
  const outOfRange = f.evaluate<string>(
    `(function () {
      var node = comp.layer(1).animators.nodes[0].selectors[0];
      try { node.units.setValue(3); return "no-throw"; } catch (e) { return e.description; }
    })()`
  );
  assert.match(outOfRange, /out of range 1 to 2/);
  // Type2 accepts 1-4 and refuses 5.
  const typeOutOfRange = f.evaluate<string>(
    `(function () {
      var node = comp.layer(1).animators.nodes[0].selectors[0];
      try { node.type2.setValue(5); return "no-throw"; } catch (e) { return e.description; }
    })()`
  );
  assert.match(typeOutOfRange, /out of range 1 to 4/);
  // With units = index, the percent family is hidden and the index family writable.
  const families = f.evaluate<string>(
    `JSON.stringify((function () {
      var node = comp.layer(1).animators.nodes[0].selectors[0];
      groupDepth = 1;
      node.units.value = 2;
      var percentThrew = false, indexWrote = false;
      try { node.percent.start.setValue(5); } catch (e) { percentThrew = true; }
      try { node.index.start.setValue(3); indexWrote = node.index.start.value === 3; } catch (e) {}
      node.units.value = 1;
      var indexThrew = false, percentWrote = false;
      try { node.index.end.setValue(5); } catch (e) { indexThrew = true; }
      try { node.percent.end.setValue(80); percentWrote = node.percent.end.value === 80; } catch (e) {}
      groupDepth = 0;
      return { percentThrew: percentThrew, indexWrote: indexWrote, indexThrew: indexThrew, percentWrote: percentWrote };
    })())`
  );
  assert.deepEqual(JSON.parse(families), {
    percentThrew: true,
    indexWrote: true,
    indexThrew: true,
    percentWrote: true
  });
});

test("setTextRangeStyle uses native characterRange(start0, end) and refuses spans past the text", () => {
  const f = fixture();
  const ok = f.apply([
    structuredClone(create),
    // Batch start is 1-based (plan start 0); native gets (0, 4).
    {
      op: "setTextRangeStyle",
      layer: { ref: "title" },
      start: 1,
      length: 4,
      style: { fill: [1, 0, 0] }
    }
  ]);
  assert.equal(ok.status, "ok", JSON.stringify(ok));
  const layerId = ok.createdLayerIds[0]!;
  const ranges = (layer: number) =>
    JSON.parse(
      f.evaluate<string>(
        "JSON.stringify(allLayers.filter(function(x){return x.id===" +
          layer +
          "})[0].sourceText.value.ranges.map(function(r){return [r.characterStart,r.characterEnd];}))"
      )
    ) as number[][];
  assert.deepEqual(ranges(layerId), [[0, 4]]);
  // "HELLO WORLD" has 11 characters: plan start 8 + length 4 is past the end.
  const before = f.revision();
  const refused = f.apply([
    {
      op: "setTextRangeStyle",
      layer: { id: layerId },
      start: 9,
      length: 4,
      style: { fill: [0, 1, 0] }
    }
  ]);
  assert.equal(refused.status, "error", JSON.stringify(refused));
  assert.equal(refused.error?.code, "INVALID_VALUE");
  assert.equal(f.revision(), before);
  assert.deepEqual(ranges(layerId), [[0, 4]]);
  // A created layer is checked against its createText text before any write.
  const created = f.apply([
    { ...structuredClone(create), ref: "short", text: "HI" },
    {
      op: "setTextRangeStyle",
      layer: { ref: "short" },
      start: 2,
      length: 2,
      style: { fill: [0, 1, 0] }
    }
  ]);
  assert.equal(created.status, "error", JSON.stringify(created));
  assert.equal(created.error?.code, "INVALID_VALUE");
  assert.equal(created.createdLayerIds.length, 0);
});

test("textAnimatorsSnapshot reads Index properties when Units is index and survives unreadable property values", () => {
  const f = fixture();
  const created = f.apply([
    structuredClone(create),
    {
      op: "addTextAnimator",
      layer: { ref: "title" },
      ref: "anim",
      name: "IndexAnim",
      properties: { opacity: 25 },
      selector: null
    }
  ]);
  assert.equal(created.status, "ok", JSON.stringify(created));
  const layerId = created.createdLayerIds[0]!;
  // Switch selector to Index units, populate index Start/End/Offset, and make
  // hidden percent Start throw on .value access to simulate unreadable native state.
  f.evaluate(`(function () {
    var layer = comp.layer(1);
    var node = layer.animators.nodes[0].selectors[0];
    groupDepth = 1;
    node.units.value = 2;
    node.index.start.setValue(1);
    node.index.end.setValue(4);
    node.index.offset.setValue(2);
    groupDepth = 0;
    Object.defineProperty(node.percent.start, "value", {
      get: function () { throw new Error("hidden property unreadable"); }
    });
  })()`);
  const inspected = f.call("inspectLayers", { compId: 12, layerIds: [layerId] });
  assert.equal(inspected.status, "ok", JSON.stringify(inspected));
  const layers = (
    inspected.data as {
      layers: {
        textAnimators: {
          items: {
            properties: Record<string, { value: unknown; keyed: boolean }>;
            selectors: {
              units: string;
              start: { value: unknown };
              end: { value: unknown };
              offset: { value: unknown };
            }[];
          }[];
        };
      }[];
    }
  ).layers;
  const sel = layers[0]!.textAnimators.items[0]!.selectors[0]!;
  assert.equal(sel.units, "index");
  assert.equal(sel.start.value, 1);
  assert.equal(sel.end.value, 4);
  assert.equal(sel.offset.value, 2);
  // Also ensure an unreadable property value falls back to null instead of throwing HOST_EXCEPTION.
  f.evaluate(`(function () {
    var node = comp.layer(1).animators.nodes[0].selectors[0];
    Object.defineProperty(node.index.offset, "value", {
      get: function () { throw new Error("unreadable"); }
    });
  })()`);
  const inspectedAfter = f.call("inspectLayers", { compId: 12, layerIds: [layerId] });
  assert.equal(inspectedAfter.status, "ok", JSON.stringify(inspectedAfter));
  const selAfter = (
    inspectedAfter.data as {
      layers: {
        textAnimators: {
          items: { selectors: { offset: { value: unknown; keyed: boolean } }[] }[];
        };
      }[];
    }
  ).layers[0]!.textAnimators.items[0]!.selectors[0]!;
  assert.deepEqual(selAfter.offset, { value: null, keyed: false, expressionEnabled: false });
});

test("keyed selector fields keep each key's ease (linear, hold, easeOut)", () => {
  const f = fixture();
  const result = f.apply([
    structuredClone(create),
    {
      op: "addTextAnimator",
      layer: { ref: "title" },
      ref: "anim",
      name: "Reveal",
      properties: { opacity: 0 },
      selector: {
        offset: [
          { frame: 0, value: 100, ease: "linear" },
          { frame: 12, value: 50, ease: "hold" },
          { frame: 24, value: 0, ease: "easeOut" }
        ]
      }
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result));
  const layerId = result.createdLayerIds[0]!;
  const eases = JSON.parse(
    f.evaluate<string>(`JSON.stringify((function () {
      var layer = null, i, out = [];
      for (i = 1; i <= comp.numLayers; i += 1) if (comp.layer(i).id === ${layerId}) layer = comp.layer(i);
      var sel = layer.property(${JSON.stringify(A.textGroup)}).property(${JSON.stringify(A.parade)})
        .property(1).property(${JSON.stringify(A.selectors)}).property(1);
      var p = sel.property(${JSON.stringify(A.offset)});
      for (i = 1; i <= p.numKeys; i += 1) out.push([p.keyInInterpolationType(i), p.keyOutInterpolationType(i)]);
      return out;
    })())`)
  ) as string[][];
  assert.deepEqual(eases, [
    ["linear", "linear"],
    ["hold", "hold"],
    ["linear", "bezier"]
  ]);
});

test("static text edits after same-batch setTextKeys refuse in preflight", () => {
  const f = fixture();
  const keys = {
    op: "setTextKeys",
    layer: { ref: "title" },
    keys: [
      { frame: 0, text: "ONE" },
      { frame: 10, text: "TWO" }
    ]
  } as BatchOperation;
  for (const later of [
    { op: "setText", layer: { ref: "title" }, text: "Static" },
    { op: "setTextStyle", layer: { ref: "title" }, style: { size: 40 } }
  ] as BatchOperation[]) {
    const before = f.revision();
    const result = f.apply([structuredClone(create), keys, later]);
    assert.equal(result.status, "error", JSON.stringify(result));
    assert.equal(result.error!.code, "INVALID_VALUE");
    assert.equal(result.error!.partialChanges, false, JSON.stringify(result.error));
    assert.equal(f.revision(), before);
  }
});

test("Node and ES3 both accept createText without the optional box", () => {
  const f = fixture();
  const pointText = structuredClone(create) as Record<string, unknown>;
  delete pointText.box;
  const operations = [pointText as unknown as BatchOperation];
  assert.equal(batchProblem(f.batch(operations)), undefined);
  const result = f.apply(operations);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
});

test("setTextAnimatorSelector refuses expression-driven keyed fields and non-Range selectors in preflight", () => {
  const f = fixture();
  const created = f.apply([
    structuredClone(create),
    {
      op: "addTextAnimator",
      layer: { ref: "title" },
      ref: "anim",
      name: "Reveal",
      properties: { opacity: 0 },
      selector: null
    }
  ]);
  assert.equal(created.status, "ok", JSON.stringify(created.error));
  const layerId = created.createdLayerIds[0]!;
  const node = `(function () { var l = null, i; for (i = 1; i <= comp.numLayers; i += 1) if (comp.layer(i).id === ${layerId}) l = comp.layer(i); return l.animators.nodes[0].selectors[0]; })()`;
  const keyed = {
    op: "setTextAnimatorSelector",
    layer: { id: layerId },
    animator: { index: 1 },
    selector: 1,
    patch: {
      start: [
        { frame: 0, value: 0, ease: "linear" },
        { frame: 10, value: 50, ease: "linear" }
      ]
    }
  } as BatchOperation;
  for (const setup of [
    `${node}.percent.start.expressionEnabled = true;`,
    `${node}.percent.start.expressionEnabled = false; ${node}.matchName = "ADBE Text Expressible Selector";`
  ]) {
    f.evaluate(setup);
    const before = f.revision();
    const result = f.apply([keyed]);
    assert.equal(result.status, "error", JSON.stringify(result));
    assert.equal(result.error!.code, "UNSUPPORTED", JSON.stringify(result.error));
    assert.equal(result.error!.partialChanges, false);
    assert.equal(f.revision(), before);
  }
});

test("setTextKeys keeps the layer name when AE renames implicitly named text", () => {
  const f = fixture();
  const created = f.apply([structuredClone(create)]);
  assert.equal(created.status, "ok", JSON.stringify(created.error));
  const layerId = created.createdLayerIds[0]!;
  const layer = `(function () { var l = null, i; for (i = 1; i <= comp.numLayers; i += 1) if (comp.layer(i).id === ${layerId}) l = comp.layer(i); return l; })()`;
  // Model AE's auto-rename: writing Source Text renames the layer after it.
  f.evaluate(`(function () {
    var l = ${layer}, source = l.sourceText, write = source.setValueAtTime;
    source.setValueAtTime = function (time, value) { write.call(source, time, value); l.name = value.text; };
  })()`);
  const result = f.apply([
    {
      op: "setTextKeys",
      layer: { id: layerId },
      keys: [{ frame: 0, text: "ONE" }]
    } as BatchOperation
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.evaluate(`${layer}.name`), "Title");
});

test("a selector patch without start, end or offset leaves the Units alone", () => {
  const f = fixture();
  const created = f.apply([
    structuredClone(create),
    {
      op: "addTextAnimator",
      layer: { ref: "title" },
      ref: "anim",
      name: null,
      properties: { opacity: 0 },
      selector: null
    }
  ]);
  assert.equal(created.status, "ok", JSON.stringify(created.error));
  const layerId = created.createdLayerIds[0]!;
  const units = `app.project.layerByID(${layerId}).animators.nodes[0].selectors[0].units.value`;
  const patch = (fields: Record<string, unknown>) =>
    f.apply([
      {
        op: "setTextAnimatorSelector",
        layer: { id: layerId },
        animator: { index: 1 },
        selector: 1,
        patch: fields
      } as BatchOperation
    ]);
  f.evaluate(`${units} = 2`);
  const shaped = patch({ shape: "rampUp", basedOn: "words" });
  assert.equal(shaped.status, "ok", JSON.stringify(shaped.error));
  assert.equal(f.evaluate(units), 2);
  // A percent value still needs the percentage family.
  const valued = patch({ end: 40 });
  assert.equal(valued.status, "ok", JSON.stringify(valued.error));
  assert.equal(f.evaluate(units), 1);
});

// Field report 3: AE stores line breaks as CR, so a multi-line setTextKeys
// text must read back with breaks normalized, and the stub stores CR like AE.
test("FR6: setTextKeys accepts multi-line text and reads it back normalized", () => {
  const f = fixture();
  const created = f.apply([structuredClone(create)]);
  assert.equal(created.status, "ok", JSON.stringify(created.error));
  const layerId = created.createdLayerIds![0]!;
  const layerExpr =
    "(function () { var l = null, i; for (i = 1; i <= comp.numLayers; i += 1)" +
    " if (comp.layer(i).id === " +
    layerId +
    ") l = comp.layer(i); return l; })()";
  const res = f.apply([
    {
      op: "setTextKeys",
      layer: { id: layerId },
      keys: [{ frame: 0, text: "line one\nline two" }]
    } as BatchOperation
  ]);
  assert.equal(res.status, "ok", JSON.stringify(res.error));
  // The stub stores CR like AE; the readback compared with breaks normalized.
  assert.equal(
    f.evaluate<string>(layerExpr + ".sourceText.keyValue(1).text"),
    "line one\rline two"
  );
  // A CRLF plan text is the same break and also reads back.
  const res2 = f.apply([
    {
      op: "setTextKeys",
      layer: { id: layerId },
      keys: [{ frame: 0, text: "a\r\nb" }]
    } as BatchOperation
  ]);
  assert.equal(res2.status, "ok", JSON.stringify(res2.error));
  assert.equal(f.evaluate<string>(layerExpr + ".sourceText.keyValue(1).text"), "a\rb");
});
