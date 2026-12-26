import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostResult, type HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// Layer 431 (user text) plus two owned shapes: art (id 100) above map (id 101).
function native(setup = "") {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `var map = makeLayer("shape"); map.id = 101; map.comment = "AEMotionAgent:v1 task=earlier"; allLayers.unshift(map);
    var art = makeLayer("shape"); art.id = 100; art.comment = "AEMotionAgent:v1 task=earlier"; allLayers.unshift(art);
    ${setup}`,
    vm
  );
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "switches", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const apply = (operations: unknown[]) => {
    const revision = call("inspectComp").revision!;
    evaluate("events.length = 0");
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "switch_check",
        summary: "Switch check",
        compId: 12,
        expectRevision: revision,
        operations
      }
    });
  };
  return { evaluate, call, apply };
}
type Row = Record<string, unknown> & { id: number };
const rows = (f: ReturnType<typeof native>) =>
  (f.call("inspectComp").data as { layers: Row[] }).layers;

test("ES3 host creates adjustment layers and sets blend, visibility and mattes", () => {
  const f = native();
  const result = f.apply([
    { op: "createAdjustment", ref: "grade", name: "Grade" },
    { op: "setBlendMode", layer: { id: 100 }, mode: "silhouetteAlpha" },
    { op: "setLayerEnabled", layer: { id: 101 }, enabled: false },
    { op: "setTrackMatte", layer: { id: 100 }, matte: { id: 101 }, type: "luma" },
    { op: "setTrackMatte", layer: { id: 431 }, matte: { ref: "grade" }, type: "alphaInverted" },
    { op: "setTrackMatte", layer: { id: 431 }, matte: null, type: null }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const grade = (result.data as { createdRefs: Record<string, number> }).createdRefs.grade!;
  assert.equal(
    f.evaluate<string>("events.join()"),
    "begin,create:solid,timing:out,source:comment,folder:comment,timing:start,timing:in," +
      "timing:out,adjustment,blend,matte:set,matte:set,matte:remove,end"
  );
  // A white comp-size solid with the comp's pixel aspect and duration.
  assert.equal(
    f.evaluate<string>(
      `var g = app.project.layerByID(${grade}); [g.source.width === comp.width, g.source.height === comp.height, g.source.mainSource.color.join(" "), g.adjustmentLayer].join()`
    ),
    "true,true,1 1 1,true"
  );
  const byId = new Map(rows(f).map((row) => [row.id, row]));
  assert.deepEqual(
    [100, 101, 431, grade].map((id) => {
      const row = byId.get(id)!;
      return [row.adjustment, row.blendMode, row.enabled, row.trackMatte];
    }),
    [
      [false, "silhouetteAlpha", true, { layerId: 101, type: "luma" }],
      [false, "normal", false, null],
      [false, "normal", true, null],
      // Linking 431 to grade hid grade, as AE 26.5 does.
      [true, "normal", false, null]
    ]
  );
  assert.deepEqual(
    [...result.changedLayerIds].sort((a, b) => a - b),
    [100, 101, 431, grade].sort((a, b) => a - b)
  );
});

test("ES3 preflight refuses matte cycles, matte deletion and precompose before writes", () => {
  // Direct native state: setup runs outside an undo group.
  const linked =
    "art.hasTrackMatte = true; art.trackMatteLayer = map; art.trackMatteType = TrackMatteType.ALPHA; map.isTrackMatte = true;";
  for (const [label, setup, operations, code, index] of [
    [
      "cycle",
      linked,
      [{ op: "setTrackMatte", layer: { id: 101 }, matte: { id: 100 }, type: "alpha" }],
      "INVALID_VALUE",
      0
    ],
    ["matte in use", linked, [{ op: "delete", layer: { id: 101 } }], "INVALID_VALUE", 0],
    [
      "precompose matte",
      linked,
      [{ op: "precompose", layers: [{ id: 101 }], ref: "g", name: "g" }],
      "UNSUPPORTED",
      0
    ],
    [
      "copy keeps the matte",
      linked,
      [
        { op: "duplicate", layer: { id: 100 }, ref: "copy", name: "copy" },
        { op: "setTrackMatte", layer: { id: 100 }, matte: null, type: null },
        { op: "delete", layer: { id: 101 } }
      ],
      "INVALID_VALUE",
      2
    ],
    [
      "missing native mode",
      "delete BlendingMode.HARD_MIX;",
      [{ op: "setBlendMode", layer: { id: 100 }, mode: "hardMix" }],
      "UNSUPPORTED",
      0
    ],
    [
      "missing matte API",
      "art.setTrackMatte = undefined;",
      [{ op: "setTrackMatte", layer: { id: 100 }, matte: { id: 101 }, type: "alpha" }],
      "UNSUPPORTED",
      0
    ],
    [
      "locked matte",
      "map.locked = true;",
      [{ op: "setTrackMatte", layer: { id: 100 }, matte: { id: 101 }, type: "alpha" }],
      "LAYER_LOCKED",
      0
    ],
    [
      "type without matte",
      "",
      [{ op: "setTrackMatte", layer: { id: 100 }, matte: null, type: "alpha" }],
      "INVALID_VALUE",
      0
    ]
  ] as const) {
    const f = native(setup);
    const result = f.apply([...operations]);
    assert.equal(result.error?.code, code, label + ": " + JSON.stringify(result.error));
    assert.equal(result.error?.operationIndex, index, label);
    assert.equal(f.evaluate("events.length"), 0, label);
  }
});

test("ES3 removing a matte link lets the matte layer be deleted in the same batch", () => {
  const f = native(
    "art.hasTrackMatte = true; art.trackMatteLayer = map; art.trackMatteType = TrackMatteType.ALPHA;"
  );
  const result = f.apply([
    { op: "setTrackMatte", layer: { id: 100 }, matte: null, type: null },
    { op: "delete", layer: { id: 101 } }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.evaluate<string>("events.join()"), "begin,matte:remove,delete,end");
  assert.equal(rows(f).find((row) => row.id === 100)!.trackMatte, null);
});
