import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import type { HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

function host() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  return (method: string, params: unknown): HostResult =>
    JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({ schemaVersion: 1, requestId: "preview", method, params })
          ) +
          ")",
        vm
      ) as string
    ) as HostResult;
}
const opacity = ["ADBE Transform Group", "ADBE Opacity"];

test("ES3 host validates preview overrides before touching the project", () => {
  const call = host();
  for (const overrides of [
    [],
    [{ layer: 1, property: opacity, value: 500 }],
    [{ layer: 1, property: ["ADBE Transform Group", "ADBE Nope"], value: 5 }],
    [{ layer: 1, property: ["ADBE Effect Parade", "0", "x"], value: 5 }],
    [{ layer: 1, property: ["ADBE Effect Parade", "1", "x"], value: { id: 2 } }],
    [
      { layer: 1, property: opacity, value: 5 },
      { layer: 1, property: opacity, value: 6 }
    ],
    [{ layer: 1, property: opacity, value: 5, extra: true }],
    [{ layer: 1, property: ["ADBE Transform Group", "ADBE Position_0"], value: 100 }],
    [{ layer: 1, property: ["ADBE Transform Group", "ADBE Position_1"], value: 100 }],
    [{ layer: 1, property: ["ADBE Effect Parade", "1", "Blur\u0000x"], value: 5 }]
  ])
    assert.equal(
      call("renderPreview", { frames: [0], overrides }).error?.code,
      "VALIDATION_FAILED",
      JSON.stringify(overrides)
    );
  assert.equal(
    call("renderPreview", { frames: [0] }).error?.code,
    "VALIDATION_FAILED",
    "overrides are required"
  );
});

test("ES3 host refuses a layer outside the comp and a non-preview comp removal", () => {
  const call = host();
  assert.equal(
    call("renderPreview", {
      compId: 12,
      frames: [0],
      overrides: [{ layer: 424242, property: opacity, value: 5 }]
    }).error?.code,
    "LAYER_NOT_FOUND"
  );
  assert.equal(call("removePreview", { compId: 12 }).error?.code, "INVALID_VALUE");
  assert.equal(call("removePreview", { compId: 99999 }).error?.code, "COMP_NOT_FOUND");
});

test("ES3 renderPreview checks frames before beginUndoGroup and restores selection on failure", () => {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `
    var undoBegins = 0;
    var origBegin = app.beginUndoGroup;
    app.beginUndoGroup = function (name) { undoBegins += 1; return origBegin(name); };
    var pComp = app.project.item(1);
    var layerA = makeLayer("shape");
    allLayers.push(layerA);
    var layerAId = layerA.id;
    pComp.selected = true;
    var dupRemoved = false;
    pComp.duplicate = function () {
      var d = {
        id: 777,
        name: "dup",
        comment: "",
        selected: true,
        frameDuration: pComp.frameDuration,
        duration: pComp.duration,
        layer: function () {
          return layerA;
        },
        remove: function () {
          dupRemoved = true;
          d.selected = false;
        }
      };
      pComp.selected = false;
      app.project.selection = [d];
      return d;
    };
    // Make app.project.item(1) stay selectable and reflect selection
    Object.defineProperty(app.project, "selection", {
      get: function () { return pComp.selected ? [pComp] : []; },
      set: function () {},
      configurable: true
    });
    `,
    vm
  );
  const exec = (params: unknown): HostResult =>
    JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({ schemaVersion: 1, requestId: "p1", method: "renderPreview", params })
          ) +
          ")",
        vm
      ) as string
    ) as HostResult;

  const layerId = runInContext("layerAId", vm) as number;
  // Frame outside comp duration must refuse before beginUndoGroup.
  const outOfRange = exec({
    compId: 12,
    frames: [9999],
    overrides: [{ layer: layerId, property: opacity, value: 50 }]
  });
  assert.equal(outOfRange.error?.code, "INVALID_VALUE");
  assert.equal(runInContext("undoBegins", vm), 0);

  // Override failure after duplicate removes the duplicate and restores project selection.
  const failed = exec({
    compId: 12,
    frames: [0],
    overrides: [{ layer: layerId, property: ["ADBE Effect Parade", "1", "Blur"], value: 5 }]
  });
  assert.equal(failed.error?.code, "PROPERTY_NOT_FOUND");
  assert.equal(runInContext("dupRemoved", vm), true);
  assert.equal(runInContext("pComp.selected", vm), true);
});

test("ES3 renderPreview refuses a two-value position on a 3D layer before duplicating", () => {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `
    var undoBegins = 0;
    var origBegin = app.beginUndoGroup;
    app.beginUndoGroup = function (name) { undoBegins += 1; return origBegin(name); };
    var pComp = app.project.item(1);
    var layer3d = makeLayer("shape");
    layer3d.threeDLayer = true;
    allLayers.push(layer3d);
    var layer3dId = layer3d.id;
    pComp.duplicate = function () {
      throw new Error("should not duplicate for 3D layer");
    };
    `,
    vm
  );
  const layer3dId = runInContext("layer3dId", vm) as number;
  const result = JSON.parse(
    runInContext(
      "$.global.AEMotionAgent.execute(" +
        JSON.stringify(
          JSON.stringify({
            schemaVersion: 1,
            requestId: "p3d",
            method: "renderPreview",
            params: {
              compId: 12,
              frames: [0],
              overrides: [
                {
                  layer: layer3dId,
                  property: ["ADBE Transform Group", "ADBE Position"],
                  value: [500, 540]
                }
              ]
            }
          })
        ) +
        ")",
      vm
    ) as string
  ) as HostResult;
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "INVALID_VALUE");
  assert.equal(runInContext("undoBegins", vm), 0);
});
