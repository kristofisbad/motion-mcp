import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostResult, type HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// Owned shape art (id 100); comp 12 runs 2 s at 30 fps (frames 0-59).
function native(setup = "") {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `var art = makeLayer("shape"); art.id = 100; art.comment = "AEMotionAgent:v1 task=earlier"; allLayers.unshift(art);
    function seed(property, time, comment, parameters) { var value = new MarkerValue(comment); value.setParameters(parameters); property.keys.push({time: time, value: value}); property.keys.sort(function (a, b) { return a.time - b.time; }); }
    ${setup}`,
    vm
  );
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "markers", method, params });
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
        taskId: "marker_check",
        summary: "Marker check",
        compId: 12,
        expectRevision: revision,
        operations
      }
    });
  };
  // [frame, comment, duration frames, label, owned] per native marker.
  const list = (property: string) =>
    evaluate<string>(
      `JSON.stringify(${property}.keys.map(function (key) { return [Math.round(key.time * 30), key.value.comment, Math.round(key.value.duration * 30), key.value.label, key.value.getParameters()["AEMotionAgent:v1"] === "1"]; }))`
    );
  return { evaluate, call, apply, list };
}
const full = (frame: number, comment = "", duration = 0, label = 0) => ({
  frame,
  comment,
  duration,
  label
});

test("ES3 host writes tagged comp and layer markers with durations and labels", () => {
  const f = native();
  const result = f.apply([
    {
      op: "addMarkers",
      target: { comp: true },
      markers: [full(0, "1.1", 0, 1), full(30, "2", 10, 0)],
      replaceOwned: false
    },
    {
      op: "addMarkers",
      target: { layer: { id: 100 } },
      markers: [full(5, "layer")],
      replaceOwned: false
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.deepEqual(result.changedLayerIds, [100]);
  assert.equal(
    f.list("comp.markerProperty"),
    JSON.stringify([
      [0, "1.1", 0, 1, true],
      [30, "2", 10, 0, true]
    ])
  );
  assert.equal(f.list("art.marker"), JSON.stringify([[5, "layer", 0, 0, true]]));
  // Counts only, on the comp and on the inspected layer.
  const inspected = f.call("inspectComp").data as { comp: Record<string, unknown> };
  assert.deepEqual([inspected.comp.compMarkers, inspected.comp.ownedMarkers], [2, 2]);
  const detail = (
    f.call("inspectLayers", { compId: 12, layerIds: [100] }).data as {
      layers: Record<string, unknown>[];
    }
  ).layers[0]!;
  assert.deepEqual([detail.markers, detail.ownedMarkers], [1, 1]);
});

test("ES3 host writes layer markers in comp time on a layer that starts later", () => {
  const f = native("art.fixtureTiming(10 / 30, 10 / 30, 2);");
  const result = f.apply([
    {
      op: "addMarkers",
      target: { layer: { id: 100 } },
      markers: [full(20, "x")],
      replaceOwned: false
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.list("art.marker"), JSON.stringify([[20, "x", 0, 0, true]]));
  // Moving the layer in the same batch moves its markers: frame 25 is taken.
  const start = f.apply([
    { op: "setTiming", layer: { id: 100 }, timing: { startFrame: 15 } },
    { op: "addMarkers", target: { layer: { id: 100 } }, markers: [full(25)], replaceOwned: false }
  ]);
  assert.equal(start.status, "error");
  assert.equal(start.error?.code, "INVALID_VALUE");
  assert.equal(f.evaluate<string>("events.join()"), "");
});

test("ES3 host replaceOwned keeps user and foreign markers; collisions change nothing", () => {
  const f = native(`
    seed(comp.markerProperty, 5 / 30, "mine", {});
    seed(comp.markerProperty, 10 / 30, "beat", {"ideas-beat-markers": "1"});
    seed(comp.markerProperty, 20 / 30, "old", {"AEMotionAgent:v1": "1"});
    seed(comp.markerProperty, 25 / 30, "old2", {"AEMotionAgent:v1": "1"});
  `);
  const refused = f.apply([
    { op: "setLayerEnabled", layer: { id: 100 }, enabled: false },
    {
      op: "addMarkers",
      target: { comp: true },
      markers: [full(20, "new"), full(5, "clash")],
      replaceOwned: true
    }
  ]);
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "INVALID_VALUE");
  assert.equal(refused.error?.operationIndex, 1);
  assert.equal(refused.error?.partialChanges, false);
  assert.equal(f.evaluate<string>("events.join()"), "");
  assert.equal(f.evaluate<boolean>("art.enabled"), true);
  assert.equal(f.list("comp.markerProperty").split("],[").length, 4);
  const replaced = f.apply([
    {
      op: "addMarkers",
      target: { comp: true },
      markers: [full(20, "new"), full(40, "newer")],
      replaceOwned: true
    }
  ]);
  assert.equal(replaced.status, "ok", JSON.stringify(replaced.error));
  assert.equal(
    f.list("comp.markerProperty"),
    JSON.stringify([
      [5, "mine", 0, 0, false],
      [10, "beat", 0, 0, false],
      [20, "new", 0, 0, true],
      [40, "newer", 0, 0, true]
    ])
  );
});

test("ES3 host removeOwnedMarkers removes only owned markers and may find none", () => {
  const f = native(`
    seed(art.marker, 5 / 30, "mine", {});
    seed(art.marker, 10 / 30, "old", {"AEMotionAgent:v1": "1"});
    seed(art.marker, 15 / 30, "beat", {"ideas-beat-markers": "1"});
  `);
  const result = f.apply([
    { op: "removeOwnedMarkers", target: { layer: { id: 100 } } },
    { op: "removeOwnedMarkers", target: { comp: true } },
    { op: "removeOwnedMarkers", target: { layer: { id: 100 } } }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.deepEqual(result.changedLayerIds, [100]);
  assert.equal(
    f.list("art.marker"),
    JSON.stringify([
      [5, "mine", 0, 0, false],
      [15, "beat", 0, 0, false]
    ])
  );
});

test("ES3 host refuses out-of-range frames, durations and unsupported native state", () => {
  const f = native();
  const cases: [unknown[], string][] = [
    [
      [{ op: "addMarkers", target: { comp: true }, markers: [full(60)], replaceOwned: false }],
      "INVALID_VALUE"
    ],
    [
      [
        {
          op: "addMarkers",
          target: { comp: true },
          markers: [full(55, "", 6)],
          replaceOwned: false
        }
      ],
      "INVALID_VALUE"
    ],
    [
      [
        {
          op: "addMarkers",
          target: { layer: { id: 4242 } },
          markers: [full(1)],
          replaceOwned: false
        }
      ],
      "LAYER_NOT_FOUND"
    ],
    [
      [
        {
          op: "addMarkers",
          target: { layer: { ref: "later" } },
          markers: [full(1)],
          replaceOwned: false
        }
      ],
      "VALIDATION_FAILED"
    ],
    [
      [
        {
          op: "addMarkers",
          target: { comp: true },
          markers: [full(3), full(3, "dup")],
          replaceOwned: false
        }
      ],
      "INVALID_VALUE"
    ],
    [[{ op: "addMarkers", target: { comp: true }, markers: [full(3)] }], "VALIDATION_FAILED"],
    [
      [
        {
          op: "addMarkers",
          target: { comp: true },
          markers: [{ frame: 3, comment: "x".repeat(256), duration: 0, label: 0 }],
          replaceOwned: false
        }
      ],
      "INVALID_VALUE"
    ]
  ];
  for (const [operations, code] of cases) {
    const result = f.apply(operations);
    assert.equal(result.error?.code, code, JSON.stringify(operations).slice(0, 120));
    assert.equal(f.evaluate<string>("events.join()"), "");
  }
  // A stretched layer's marker times are not modelled; refuse instead of guessing.
  f.evaluate("art.stretch = 50;");
  assert.equal(
    f.apply([
      { op: "addMarkers", target: { layer: { id: 100 } }, markers: [full(3)], replaceOwned: false }
    ]).error?.code,
    "UNSUPPORTED"
  );
  // Without native marker support (AE before 17.1) comp markers refuse.
  f.evaluate("art.stretch = 100; comp.markerProperty = undefined;");
  assert.equal(
    f.apply([{ op: "addMarkers", target: { comp: true }, markers: [full(3)], replaceOwned: false }])
      .error?.code,
    "UNSUPPORTED"
  );
});
