import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  validateHostResult,
  type BatchOperation,
  type HostBatch,
  type HostResult
} from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

function fixture(setup = "") {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  if (setup) runInContext(setup, vm);
  runInContext(hostSource(), vm);
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "grad_host", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  function apply(operations: BatchOperation[]): HostResult {
    const batch = {
      schemaVersion: 1,
      taskId: "grad_host",
      summary: "Gradient host test",
      compId: 12,
      expectRevision: call("inspectComp").revision!,
      operations
    } as HostBatch;
    return call("applyBatch", { batch });
  }
  function inspectLayer(layerId: number) {
    const res = call("inspectLayers", { compId: 12, layerIds: [layerId] });
    assert.equal(res.status, "ok");
    const layers = (
      res.data as {
        layers: { id: number; vectors: { complete: boolean; items: Record<string, unknown>[] } }[];
      }
    ).layers;
    return layers.find((l) => l.id === layerId)!;
  }
  return { evaluate, call, apply, inspectLayer };
}

const SHAPE_WITH_GRADIENTS = `
  var shape = makeLayer("shape"); shape.id = 55; shape.name = "Shape"; allLayers.push(shape);
  var g = vectorNode("ADBE Vector Group");
  g.children.push(
    vectorNode("ADBE Vector Shape - Rect"),
    vectorNode("ADBE Vector Graphic - G-Fill"),
    vectorNode("ADBE Vector Graphic - G-Stroke")
  );
  shape.root.groups.push(g);
`;

test("host ES3 inspects G-Fill and G-Stroke with type, start, end, highlight, opacity and stroke fields", () => {
  const f = fixture(SHAPE_WITH_GRADIENTS);
  const res = f.apply([
    {
      op: "setGradient",
      layer: { id: 55 },
      vector: [1, 2],
      gradient: {
        type: "radial",
        start: [-50, 10],
        end: [120, -20],
        highlightLength: 35,
        highlightAngle: -45,
        opacity: 80
      }
    },
    {
      op: "setGradient",
      layer: { id: 55 },
      vector: [1, 3],
      gradient: {
        type: "linear",
        start: [
          { frame: 0, value: [0, -100], ease: "linear" },
          { frame: 10, value: [0, 100], ease: "easeOut" }
        ],
        width: 14,
        lineCap: "round",
        lineJoin: "miter",
        miterLimit: 9
      }
    }
  ]);
  assert.equal(res.status, "ok", JSON.stringify(res));

  const layer = f.inspectLayer(55);
  const gf = layer.vectors.items[2]!;
  assert.equal(gf.matchName, BATCH_CONTRACT.shapes.gradientFill);
  assert.deepEqual(gf.type, { value: "radial", keyed: false, expressionEnabled: false });
  assert.deepEqual(gf.start, { value: [-50, 10], keyed: false, expressionEnabled: false });
  assert.deepEqual(gf.end, { value: [120, -20], keyed: false, expressionEnabled: false });
  assert.deepEqual(gf.highlightLength, { value: 35, keyed: false, expressionEnabled: false });
  assert.deepEqual(gf.highlightAngle, { value: -45, keyed: false, expressionEnabled: false });
  assert.deepEqual(gf.opacity, { value: 80, keyed: false, expressionEnabled: false });

  const gs = layer.vectors.items[3]!;
  assert.equal(gs.matchName, BATCH_CONTRACT.shapes.gradientStroke);
  assert.deepEqual(gs.type, { value: "linear", keyed: false, expressionEnabled: false });
  assert.equal((gs.start as { keyed: boolean; keys: number }).keyed, true);
  assert.equal((gs.start as { keyed: boolean; keys: number }).keys, 2);
  assert.deepEqual(gs.width, { value: 14, keyed: false, expressionEnabled: false });
  assert.deepEqual(gs.lineCap, { value: "round", keyed: false, expressionEnabled: false });
  assert.deepEqual(gs.lineJoin, { value: "miter", keyed: false, expressionEnabled: false });
  assert.deepEqual(gs.miterLimit, { value: 9, keyed: false, expressionEnabled: false });
});

test("host ES3 adds G-Fill and G-Stroke and allows same-plan follow-up setGradient", () => {
  const f = fixture(`
    var shape = makeLayer("shape"); shape.id = 56; shape.name = "Shape"; allLayers.push(shape);
    var g = vectorNode("ADBE Vector Group");
    g.children.push(vectorNode("ADBE Vector Shape - Rect"));
    shape.root.groups.push(g);
  `);
  const res = f.apply([
    {
      op: "addGradientFill",
      layer: { id: 56 },
      group: [1],
      index: 2,
      gradient: { type: "linear", start: [0, 0], end: [100, 0], opacity: 70 }
    },
    {
      op: "setGradient",
      layer: { id: 56 },
      vector: [1, 2],
      gradient: { type: "radial", highlightLength: 50 }
    },
    {
      op: "addGradientStroke",
      layer: { id: 56 },
      group: [1],
      index: 3,
      gradient: { width: 6, lineCap: "projecting", lineJoin: "bevel" }
    }
  ]);
  assert.equal(res.status, "ok", JSON.stringify(res));
  const items = f.inspectLayer(56).vectors.items;
  assert.equal(items[2]!.matchName, BATCH_CONTRACT.shapes.gradientFill);
  assert.equal((items[2]!.type as { value: string }).value, "radial");
  assert.equal((items[2]!.highlightLength as { value: number }).value, 50);
  assert.equal((items[2]!.opacity as { value: number }).value, 70);
  assert.equal(items[3]!.matchName, BATCH_CONTRACT.shapes.gradientStroke);
  assert.equal((items[3]!.lineCap as { value: string }).value, "projecting");
  assert.equal((items[3]!.lineJoin as { value: string }).value, "bevel");
});

test("host ES3 refuses setFill/setStroke on gradients, colors, stroke-only on G-Fill, static-on-keyed, expression, and bad miterLimit", () => {
  const f = fixture(SHAPE_WITH_GRADIENTS);
  const rFill = f.apply([
    { op: "setFill", layer: { id: 55 }, vector: [1, 2], fill: { opacity: 50 } }
  ]);
  assert.equal(rFill.status, "error");
  assert.equal(rFill.error?.code, "UNSUPPORTED");
  assert.match(rFill.error?.message ?? "", /setGradient/);

  const rStroke = f.apply([
    { op: "setStroke", layer: { id: 55 }, vector: [1, 3], stroke: { opacity: 50 } }
  ]);
  assert.equal(rStroke.status, "error");
  assert.equal(rStroke.error?.code, "UNSUPPORTED");
  assert.match(rStroke.error?.message ?? "", /setGradient/);

  const rColors = f.apply([
    {
      op: "setGradient",
      layer: { id: 55 },
      vector: [1, 2],
      gradient: { colors: [{ offset: 0, color: "#FF0000" }] } as never
    }
  ]);
  assert.equal(rColors.status, "error");
  assert.equal(rColors.error?.code, "UNSUPPORTED");

  const rStrokeOnFill = f.apply([
    { op: "setGradient", layer: { id: 55 }, vector: [1, 2], gradient: { width: 10 } }
  ]);
  assert.equal(rStrokeOnFill.status, "error");
  assert.equal(rStrokeOnFill.error?.code, "INVALID_VALUE");

  const fKeyed = fixture(`
    ${SHAPE_WITH_GRADIENTS}
    g.children[1].properties["ADBE Vector Grad Start Pt"].keys.push({ time: 0, value: [0, 0] });
  `);
  const rKeyed = fKeyed.apply([
    { op: "setGradient", layer: { id: 55 }, vector: [1, 2], gradient: { start: [10, 10] } }
  ]);
  assert.equal(rKeyed.status, "error");
  assert.equal(rKeyed.error?.code, "INVALID_VALUE");

  const fExpr = fixture(`
    ${SHAPE_WITH_GRADIENTS}
    g.children[1].properties["ADBE Vector Fill Opacity"].expressionEnabled = true;
  `);
  const rExpr = fExpr.apply([
    { op: "setGradient", layer: { id: 55 }, vector: [1, 2], gradient: { opacity: 50 } }
  ]);
  assert.equal(rExpr.status, "error");
  assert.equal(rExpr.error?.code, "UNSUPPORTED");

  const fMiter = fixture(`
    ${SHAPE_WITH_GRADIENTS}
    g.children[2].properties["ADBE Vector Stroke Line Join"].value = 2;
  `);
  const rMiter = fMiter.apply([
    { op: "setGradient", layer: { id: 55 }, vector: [1, 3], gradient: { miterLimit: 8 } }
  ]);
  assert.equal(rMiter.status, "error");
  assert.equal(rMiter.error?.code, "INVALID_VALUE");
});

test("host ES3 refuses highlight writes unless the gradient is radial after the patch", () => {
  const f = fixture(SHAPE_WITH_GRADIENTS);
  // The stub's new G-Fill is linear, like AE's; AE hides its highlight then.
  const refused = f.apply([
    { op: "setGradient", layer: { id: 55 }, vector: [1, 2], gradient: { highlightLength: 20 } }
  ]);
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.equal(refused.error?.partialChanges, false);
  const added = f.apply([
    {
      op: "addGradientFill",
      layer: { id: 55 },
      group: [1],
      index: 1,
      gradient: { highlightAngle: 10 }
    } as BatchOperation
  ]);
  assert.equal(added.error?.code, "UNSUPPORTED");
  const ok = f.apply([
    { op: "setGradient", layer: { id: 55 }, vector: [1, 2], gradient: { type: "radial" } },
    { op: "setGradient", layer: { id: 55 }, vector: [1, 2], gradient: { highlightLength: 20 } }
  ]);
  assert.equal(ok.status, "ok", JSON.stringify(ok));
});

// Field report 3: keyed gradient points are spatial in AE, so the host writes
// straight spatial segments after the temporal ease.
test("FR5: keyed gradient points get straight spatial segments, temporal ease kept", () => {
  const f = fixture(SHAPE_WITH_GRADIENTS);
  const res = f.apply([
    {
      op: "setGradient",
      layer: { id: 55 },
      vector: [1, 2],
      gradient: {
        start: [
          { frame: 0, value: [0, 0], ease: "linear" },
          { frame: 10, value: [100, 50], ease: "easeOut" }
        ],
        end: [
          { frame: 0, value: [100, 0], ease: "linear" },
          { frame: 10, value: [200, 50], ease: "linear" }
        ]
      }
    }
  ]);
  assert.equal(res.status, "ok", JSON.stringify(res.error));
  const keys = JSON.parse(
    f.evaluate<string>(
      "JSON.stringify(g.children[1].properties['ADBE Vector Grad Start Pt'].keys.map(function (k) {" +
        " return { spatialAuto: !!k.spatialAuto, spatialContinuous: !!k.spatialContinuous," +
        " incoming: k.incoming, outgoing: k.outgoing, in: k.spatialIncoming, out: k.spatialOutgoing }; }))"
    )
  ) as {
    spatialAuto: boolean;
    spatialContinuous: boolean;
    incoming: string;
    outgoing: string;
    in: number[];
    out: number[];
  }[];
  assert.equal(keys.length, 2);
  for (const key of keys) {
    assert.equal(key.spatialAuto, false);
    assert.equal(key.spatialContinuous, false);
    assert.deepEqual(key.in, [0, 0, 0]);
    assert.deepEqual(key.out, [0, 0, 0]);
  }
  // The temporal ease is untouched by the spatial write: the linear key keeps
  // linear sides, the easeOut key keeps its bezier outgoing side.
  assert.equal(keys[0]!.incoming, "linear");
  assert.equal(keys[0]!.outgoing, "linear");
  assert.equal(keys[1]!.incoming, "linear");
  assert.equal(keys[1]!.outgoing, "bezier");
  // A non-spatial keyed gradient field (highlight length) takes no tangents.
  const res2 = f.apply([
    {
      op: "setGradient",
      layer: { id: 55 },
      vector: [1, 2],
      gradient: {
        type: "radial",
        highlightLength: [
          { frame: 0, value: 10, ease: "linear" },
          { frame: 10, value: 40, ease: "linear" }
        ]
      }
    }
  ]);
  assert.equal(res2.status, "ok", JSON.stringify(res2.error));
  const hl = JSON.parse(
    f.evaluate<string>(
      "JSON.stringify(g.children[1].properties['ADBE Vector Grad HiLite Length'].keys.map(function (k) {" +
        " return !!k.spatialAuto; }))"
    )
  ) as boolean[];
  assert.deepEqual(hl, [false, false]);
});
