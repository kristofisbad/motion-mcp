import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  validateHostResult,
  type BatchOperation,
  type BezierGeometry,
  type HostBatch,
  type HostResult
} from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

const SQUARE: BezierGeometry = {
  vertices: [
    [-100, -100],
    [100, -100],
    [100, 100],
    [-100, 100]
  ],
  inTangents: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  outTangents: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  closed: true
};
const HOLE: BezierGeometry = {
  vertices: [
    [-40, -40],
    [40, -40],
    [40, 40],
    [-40, 40]
  ],
  inTangents: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  outTangents: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  closed: true
};
const DIAMOND: BezierGeometry = {
  vertices: [
    [0, -120],
    [120, 0],
    [0, 120],
    [-120, 0]
  ],
  inTangents: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  outTangents: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  closed: true
};
const DIAMOND2: BezierGeometry = {
  vertices: [
    [0, -80],
    [80, 0],
    [0, 80],
    [-80, 0]
  ],
  inTangents: [
    [-20, 0],
    [0, -20],
    [20, 0],
    [0, 20]
  ],
  outTangents: [
    [20, 0],
    [0, 20],
    [-20, 0],
    [0, -20]
  ],
  closed: true
};

function fixture() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "shape_geom", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  function apply(operations: BatchOperation[]): HostResult {
    const batch = {
      schemaVersion: 1,
      taskId: "shape_geom",
      summary: "Shape geometry",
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

test("ES3 host creates star and inspects starType, points, radii, roundness, rotation", () => {
  const f = fixture();
  const res = f.apply([
    {
      op: "createShape",
      ref: "star",
      name: "Star",
      shape: "star",
      points: 7,
      outerRadius: 180,
      innerRadius: 75,
      outerRoundness: 20,
      innerRoundness: 12,
      rotation: 30,
      fill: [1, 0.8, 0.2],
      position: [400, 400]
    }
  ]);
  assert.equal(res.status, "ok", res.error?.message);
  const starId = (res.data as { createdRefs: Record<string, number> }).createdRefs.star!;
  const inspected = f.inspectLayer(starId);
  assert.equal(inspected.vectors.complete, true);
  const starItem = inspected.vectors.items[1]!;
  assert.equal(starItem.matchName, BATCH_CONTRACT.shapes.polygon);
  assert.equal(starItem.starType, "star");
  assert.equal((starItem.points as { value: number }).value, 7);
  assert.equal((starItem.outerRadius as { value: number }).value, 180);
  assert.equal((starItem.innerRadius as { value: number }).value, 75);
  assert.equal((starItem.outerRoundness as { value: number }).value, 20);
  assert.equal((starItem.innerRoundness as { value: number }).value, 12);
  assert.equal((starItem.rotation as { value: number }).value, 30);
});

test("ES3 host creates multi-contour path in one group with fillRule and inspects summary", () => {
  const f = fixture();
  const res = f.apply([
    {
      op: "createShape",
      ref: "donut",
      name: "Donut",
      shape: "path",
      contours: [SQUARE, HOLE],
      fill: [0.2, 0.6, 1],
      position: [960, 540]
    }
  ]);
  assert.equal(res.status, "ok", res.error?.message);
  const donutId = (res.data as { createdRefs: Record<string, number> }).createdRefs.donut!;
  const inspected = f.inspectLayer(donutId);
  // Group [1], Path 1 [1, 1], Path 2 [1, 2], Fill [1, 3].
  assert.equal(inspected.vectors.items.length, 4);
  assert.deepEqual(inspected.vectors.items[1]!.path, [1, 1]);
  // The path summary gained an optional static-geometry hash (contract
  // change): verify its form, then compare the remaining fields.
  const summaryOf = (index: number) => {
    const { hash, ...summary } = inspected.vectors.items[index]!.shape as Record<string, unknown>;
    assert.match(String(hash), /^[0-9a-f]{1,16}$/);
    return { hash, summary };
  };
  const first = summaryOf(1);
  assert.deepEqual(first.summary, {
    vertexCount: 4,
    closed: true,
    keyed: false,
    expressionEnabled: false
  });
  assert.deepEqual(inspected.vectors.items[2]!.path, [1, 2]);
  const second = summaryOf(2);
  assert.deepEqual(second.summary, {
    vertexCount: 4,
    closed: true,
    keyed: false,
    expressionEnabled: false
  });
  // Different geometry (square vs hole) hashes differently.
  assert.notEqual(first.hash, second.hash);
  assert.deepEqual(inspected.vectors.items[3]!.path, [1, 3]);
  assert.equal(inspected.vectors.items[3]!.fillRule, "evenOdd");
});

test("ES3 host keys rect, ellipse, polygon, star and 3-key path morph and enforces refusals", () => {
  const f = fixture();
  const res = f.apply([
    {
      op: "createShape",
      ref: "rect",
      name: "Rect",
      shape: "rect",
      size: [100, 80],
      roundness: 5,
      fill: [1, 0, 0],
      position: [200, 200]
    },
    {
      op: "setShapeGeometry",
      layer: { ref: "rect" },
      vector: [1, 1],
      geometry: {
        size: [
          { frame: 0, value: [100, 80], ease: "easeOut" },
          { frame: 15, value: [240, 140], ease: "easeIn" }
        ],
        position: [10, -5]
      }
    },
    {
      op: "createShape",
      ref: "poly",
      name: "Poly",
      shape: "polygon",
      points: 6,
      radius: 90,
      fill: [0, 1, 0],
      position: [500, 200]
    },
    {
      op: "createShape",
      ref: "morph",
      name: "Morph",
      shape: "path",
      geometry: SQUARE,
      fill: [0, 0, 1],
      position: [800, 200]
    },
    {
      op: "setShapeGeometry",
      layer: { ref: "morph" },
      vector: [1, 1],
      geometry: {
        path: [
          { frame: 0, value: SQUARE, ease: "easeOut" },
          { frame: 10, value: DIAMOND, ease: "ease" },
          { frame: 20, value: DIAMOND2, ease: "easeIn" }
        ]
      }
    }
  ]);
  assert.equal(res.status, "ok", res.error?.message);
  const refs = (res.data as { createdRefs: Record<string, number> }).createdRefs;
  const rectIns = f.inspectLayer(refs.rect!);
  assert.equal((rectIns.vectors.items[1]!.size as { keyed: boolean; keys: number }).keyed, true);
  assert.equal((rectIns.vectors.items[1]!.size as { keyed: boolean; keys: number }).keys, 2);
  assert.deepEqual((rectIns.vectors.items[1]!.position as { value: number[] }).value, [10, -5]);

  const morphIns = f.inspectLayer(refs.morph!);
  assert.deepEqual(morphIns.vectors.items[1]!.shape, {
    vertexCount: 4,
    closed: true,
    keyed: true,
    keys: 3,
    expressionEnabled: false
  });

  // Static write on keyed rect size refuses INVALID_VALUE.
  const staticOnKeyed = f.apply([
    {
      op: "setShapeGeometry",
      layer: { id: refs.rect! },
      vector: [1, 1],
      geometry: { size: [150, 150] }
    }
  ]);
  assert.equal(staticOnKeyed.status, "error");
  assert.equal(staticOnKeyed.error?.code, "INVALID_VALUE");

  // innerRadius on polygon refuses INVALID_VALUE.
  const innerOnPoly = f.apply([
    {
      op: "setShapeGeometry",
      layer: { id: refs.poly! },
      vector: [1, 1],
      geometry: { innerRadius: 40 }
    }
  ]);
  assert.equal(innerOnPoly.status, "error");
  assert.equal(innerOnPoly.error?.code, "INVALID_VALUE");

  // Expression-driven property refuses UNSUPPORTED.
  f.evaluate(
    `app.project.layerByID(${refs.poly!}).property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(1).property("ADBE Vector Star Outer Radius").expressionEnabled = true;`
  );
  const exprRefusal = f.apply([
    {
      op: "setShapeGeometry",
      layer: { id: refs.poly! },
      vector: [1, 1],
      geometry: { outerRadius: 120 }
    }
  ]);
  assert.equal(exprRefusal.status, "error");
  assert.equal(exprRefusal.error?.code, "UNSUPPORTED");
});

test("ES3 host refuses star-only geometry fields when the Star Type is unreadable", () => {
  const f = fixture();
  const res = f.apply([
    {
      op: "createShape",
      ref: "star",
      name: "Star",
      shape: "star",
      points: 5,
      outerRadius: 120,
      innerRadius: 60,
      fill: [1, 1, 0],
      position: [300, 300]
    }
  ]);
  assert.equal(res.status, "ok", res.error?.message);
  const starId = (res.data as { createdRefs: Record<string, number> }).createdRefs.star!;
  const starType = (id: number, expression: string) =>
    `app.project.layerByID(${id}).property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(1).property("${BATCH_CONTRACT.shapes.polygonType}")${expression};`;
  // An unknown native Star Type reads as no star type at all, never polygon.
  f.evaluate(starType(starId, ".value = 7"));
  assert.equal(f.inspectLayer(starId).vectors.items[1]!.starType, undefined);

  for (const geometry of [{ innerRadius: 40 }, { innerRoundness: 10 }]) {
    const refused = f.apply([
      { op: "setShapeGeometry", layer: { id: starId }, vector: [1, 1], geometry }
    ]);
    assert.equal(refused.status, "error");
    assert.equal(refused.error?.code, "UNSUPPORTED");
    assert.match(refused.error!.message, /unreadable star type/i);
  }
  // Fields both modes share stay writable, so the item is not blocked outright.
  const shared = f.apply([
    {
      op: "setShapeGeometry",
      layer: { id: starId },
      vector: [1, 1],
      geometry: { outerRadius: 150, points: 6 }
    }
  ]);
  assert.equal(shared.status, "ok", shared.error?.message);
  // A readable polygon mode still refuses the star-only fields as before.
  f.evaluate(starType(starId, `.value = ${BATCH_CONTRACT.starTypes.polygon}`));
  const polygonRefusal = f.apply([
    { op: "setShapeGeometry", layer: { id: starId }, vector: [1, 1], geometry: { innerRadius: 40 } }
  ]);
  assert.equal(polygonRefusal.error?.code, "INVALID_VALUE");
});
