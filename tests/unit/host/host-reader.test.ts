import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  HOST_CONTRACT,
  validateHostRequest,
  validateHostResult,
  type HostResult
} from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";

function fixture() {
  const context = createContext({});
  runInContext(
    `
    var writes = 0;
    function CompItem() {}
    function TextLayer() {}
    function ShapeLayer() {}
    function CameraLayer() {}
    function LightLayer() {}
    var comp = new CompItem();
    comp.id = 12; comp.name = "Native fixture"; comp.width = 3840; comp.height = 2160;
    comp.frameRate = 30; comp.frameDuration = 1 / 30; comp.duration = 2; comp.time = 0;
    var layer = new TextLayer();
    layer.id = 431; layer.index = 1; layer.name = "Ünïcødé ✓ 日本"; layer.comment = "User note";
    layer.containingComp = comp; layer.inPoint = 0; layer.outPoint = 2; layer.startTime = 0;
    layer.enabled = true; layer.selected = true; layer.parent = null; layer.locked = false;
    var KeyframeInterpolationType = { LINEAR: 1, BEZIER: 2, HOLD: 3 };
    var position = { value: [960,700,0], numKeys: 2, keyTime: function (i) { return i === 1 ? 0 : 0.5; }, keyValue: function (i) { return i === 1 ? [960,700,0] : [960,500,0]; },
      keyInSpatialTangent: function () { return [0,0,0]; }, keyOutSpatialTangent: function () { return [0,0,0]; },
      keyInInterpolationType: function (i) { return i === 1 ? 1 : 2; }, keyOutInterpolationType: function (i) { return i === 1 ? 2 : 2; },
      keyInTemporalEase: function (i) { return [{ speed: i === 1 ? 0 : 40, influence: i === 1 ? 16.67 : 75 }]; },
      keyOutTemporalEase: function (i) { return [{ speed: 0, influence: i === 1 ? 33 : 0.05 }]; },
      keyTemporalAutoBezier: function () { return false; }, keyTemporalContinuous: function () { return false; } };
    var text = { value: { text: layer.name, font: "ArialMT", fontSize: 120, applyFill: true, fillColor: [1,1,1] }, numKeys: 0 };
    var transform = { property: function (name) { if (name === "ADBE Position") return position; return { value: name === "ADBE Opacity" ? 100 : [0,0,0], numKeys: 0 }; } };
    layer.property = function (name) { return name === "ADBE Transform Group" ? transform : name === "ADBE Text Properties" ? { property: function () { return text; } } : null; };
    layer.sourceRectAtTime = function () { return { left: 0, top: -90, width: 400, height: 90 }; };
    comp.numLayers = 1; comp.layer = function () { return layer; }; comp.selectedLayers = [layer];
    var app = { version: "27.0-fake", project: { numItems: 1, activeItem: comp, renderQueue: { numItems: 0 },
      dirty: false, revision: 1, item: function () { return comp; }, layerByID: function (id) { return id === layer.id ? layer : null; } },
      fonts: { allFonts: [[{ postScriptName: "ArialMT", familyName: "Arial", styleName: "Regular", isSubstitute: false },
        { postScriptName: "ArialMT", familyName: "Arial", styleName: "Regular", isSubstitute: false },
        { postScriptName: "Missing", isSubstitute: true }], [{ postScriptName: "Arial-BoldMT", familyName: "Arial", styleName: "Bold" }]] },
      beginUndoGroup: function () { writes++; }, endUndoGroup: function () { writes++; }, newProject: function () { writes++; } };
    var $ = { global: {} };
  `,
    context
  );
  runInContext(hostSource(), context);
  function executeRaw(json: string): HostResult {
    const value: unknown = JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")",
        context
      ) as string
    );
    assert.ok(validateHostResult(value));
    assert.equal(runInContext("writes", context), 0);
    return value;
  }
  function call(method: string, params = {}): HostResult {
    return executeRaw(JSON.stringify({ schemaVersion: 1, requestId: "test", method, params }));
  }
  return { context, executeRaw, call };
}

test("reader returns native IDs, values, keys, Unicode and normalized 2D dimensions", () => {
  const { call } = fixture();
  const result = call("inspectLayers", { layerIds: [431], compId: 12 });
  assert.equal(result.status, "ok");
  const data = result.data as {
    layers: {
      id: number;
      name: string;
      properties: { path: string[]; value: number[]; keys: { frame: number; value: number[] }[] }[];
    }[];
  };
  const layer = data.layers[0]!;
  assert.equal(layer.id, 431);
  assert.equal(layer.name, "Ünïcødé ✓ 日本");
  const position = layer.properties.find((item) => item.path[1] === "ADBE Position")!;
  assert.deepEqual(position.value, [960, 700]);
  assert.equal(position.keys[1]!.frame, 15);
  // Mixed linear/Bezier and sub-0.1 influence have no exact plan ease.
  const eased = position.keys as unknown as {
    inInterpolation: string;
    outInterpolation: string;
    incoming: { speed: number; influence: number }[];
    planEase: unknown;
  }[];
  assert.equal(eased[0]!.inInterpolation, "linear");
  assert.equal(eased[0]!.outInterpolation, "bezier");
  assert.equal(eased[0]!.planEase, null);
  assert.deepEqual(eased[1]!.incoming, [{ speed: 40, influence: 75 }]);
  assert.equal(eased[1]!.planEase, null);
  assert.deepEqual(position.keys[1]!.value, [960, 500]);
});
test("empty selection is a valid empty inspection", () => {
  const { call, context } = fixture();
  runInContext("comp.selectedLayers = []", context);
  const result = call("inspectLayers");
  assert.deepEqual(result.data, { compId: 12, layers: [] });
  assert.match(result.revision!, /^r1-/);
});
test("comp inspection has stable IDs, timing and strict ownership boundaries", () => {
  const { call, context } = fixture();
  assert.equal(call("inspectComp").status, "ok");
  for (const [comment, expected] of [
    ["User AEMotionAgent:v1 task=test", false],
    ["AEMotionAgent:v10 task=test", false],
    ["User note\nAEMotionAgent:v1 task=test\nKeep this", true]
  ] as const) {
    runInContext("layer.comment = " + JSON.stringify(comment), context);
    const data = call("inspectComp").data as { layers: { owned: boolean }[] };
    assert.equal(data.layers[0]!.owned, expected);
  }
});
test("font enumeration filters substitutes, deduplicates and pages PostScript names", () => {
  const { call } = fixture();
  assert.deepEqual(call("listFonts", { limit: 1 }).data, {
    fonts: [{ postScriptName: "Arial-BoldMT", familyName: "Arial", styleName: "Bold" }],
    total: 2,
    offset: 0,
    nextOffset: 1
  });
  assert.deepEqual(call("listFonts", { offset: 99 }).data, {
    fonts: [],
    total: 2,
    offset: 99,
    nextOffset: null
  });
});
test("effect enumeration returns every installed matchName", () => {
  const { call, context } = fixture();
  runInContext(
    'app.effects = [{ matchName: "ADBE Gaussian Blur 2", displayName: "Gaussian Blur" }, { matchName: "VIDEOCOPILOT OpticalFlares" }];',
    context
  );
  assert.deepEqual(call("listEffects").data, {
    matchNames: ["ADBE Gaussian Blur 2", "VIDEOCOPILOT OpticalFlares"]
  });
});
for (const [setup, method, params, expected] of [
  ["app.project = null", "inspectComp", {}, "NO_PROJECT"],
  ["app.project.activeItem = null", "inspectComp", {}, "NO_ACTIVE_COMP"],
  ["", "inspectComp", { compId: 999 }, "COMP_NOT_FOUND"],
  ["", "inspectLayers", { layerIds: [999] }, "LAYER_NOT_FOUND"],
  ["layer.containingComp = { id: 99 }", "inspectLayers", { layerIds: [431] }, "LAYER_NOT_FOUND"],
  ["app.fonts = null", "listFonts", {}, "UNSUPPORTED"],
  ["app.effects = null", "listEffects", {}, "UNSUPPORTED"],
  ["comp.numLayers = 1001", "inspectComp", {}, "LIMIT_EXCEEDED"]
] as const)
  test("read-only refusal " + expected + " / " + setup, () => {
    const { call, context } = fixture();
    runInContext(setup, context);
    assert.equal(call(method, params).error?.code, expected);
  });
test("a property past the key limit reports its key count, not a refusal", () => {
  const { call, context } = fixture();
  runInContext("position.numKeys = 2001", context);
  const result = call("inspectLayers", {});
  assert.equal(result.error, undefined);
  assert.match(JSON.stringify(result.data), /"keysOmitted":2001/);
});
test("a refusal names the host functions that refused it; a native error names its line and file", () => {
  const { call, context } = fixture();
  runInContext(
    '$.stack = \'[host.jsx]\\nexecute("{}")\\ninspectComp([object Object])\\nfail("X", "Y")\\n\';',
    context
  );
  runInContext("app.fonts = null", context);
  runInContext("comp.numLayers = 1001", context);
  const refused = call("inspectComp", {});
  assert.equal(refused.error?.code, "LIMIT_EXCEEDED");
  assert.equal(refused.error?.aeDetail, "Refused in execute > inspectComp");
  runInContext(
    'app.project.item = function () { var e = new Error("Native failure"); e.line = 41; e.fileName = "C:\\\\AE\\\\host.jsx"; throw e; }',
    context
  );
  const native = call("inspectComp", { compId: 12 });
  assert.equal(native.error?.code, "HOST_EXCEPTION");
  assert.equal(native.error?.aeDetail, "Host line 41 in host.jsx");
});
test("AE exceptions are read through description, never unsafe string coercion", () => {
  const { call, context } = fixture();
  runInContext(
    'app.project.item = function () { throw { description: "Native failure", toString: function () { throw new Error("unsafe coercion"); } }; }',
    context
  );
  const result = call("inspectComp", { compId: 12 });
  assert.equal(result.error?.code, "HOST_EXCEPTION");
  assert.equal(result.error?.message, "Native failure");
});
for (const json of [
  "",
  "null",
  "[]",
  "{",
  "{} trailing",
  '{"x":01}',
  '{"x":1.}',
  '{"x":-}',
  '{"x":.5}',
  '{"x":1e}',
  '{"x":+1}',
  '{"x":1e999}',
  '{"x":"\\x22"}',
  '{"x":"\\u00ZZ"}',
  '{"x":"\n"}',
  '{"__proto__":{}}',
  '{"\\u005f\\u005fproto__":{}}',
  '{"constructor":{}}',
  '{"x":1,"x":2}',
  '{"x":[1,]}',
  '{"x":true,}',
  '{"schemaVersion":1,"requestId":"test","method":"rawScript","params":{"code":"app.newProject()"}}'
])
  test("restricted parser refuses " + JSON.stringify(json), () => {
    const { executeRaw } = fixture();
    assert.equal(executeRaw(json).error?.code, "VALIDATION_FAILED");
  });
for (const number of ["-0", "0.5", "1e3", "1E-2", "12.25e+2"])
  test("restricted parser accepts the number " + number, () => {
    const { executeRaw } = fixture();
    const result = executeRaw('{"x":' + number + "}");
    assert.equal(result.error?.code, "VALIDATION_FAILED");
    assert.doesNotMatch(result.error?.message ?? "", /Malformed JSON/);
  });
for (const number of ["12", "1.2e1", "120E-1", "0.12e2", "12.00", "1200e-2"])
  test("restricted parser reads " + number + " as 12", () => {
    const { executeRaw } = fixture();
    const result = executeRaw(
      '{"schemaVersion":1,"requestId":"n","method":"inspectComp","params":{"compId":' +
        number +
        "}}"
    );
    assert.equal(result.error?.code, undefined, result.error?.message);
  });
test("host and Node agree on supported canonical request schemas", () => {
  const { executeRaw } = fixture();
  for (const method of Object.keys(HOST_CONTRACT.methods))
    for (const params of [
      {},
      { compId: 12 },
      { layerIds: [] },
      { layerIds: [431, 431] },
      { limit: 0 },
      { limit: 500 },
      { offset: -1 },
      { code: "app.newProject()" }
    ]) {
      const request = { schemaVersion: 1, requestId: "test", method, params };
      assert.equal(
        executeRaw(JSON.stringify(request)).error?.code !== "VALIDATION_FAILED",
        validateHostRequest(request),
        method + " " + JSON.stringify(params)
      );
    }
});
test("payload and nesting limits are enforced without any mutation", () => {
  const { executeRaw } = fixture();
  assert.equal(
    executeRaw(" ".repeat(HOST_CONTRACT.limits.jsonBytes + 1)).error?.code,
    "LIMIT_EXCEEDED"
  );
  assert.equal(executeRaw("[".repeat(40) + "0" + "]".repeat(40)).error?.code, "LIMIT_EXCEEDED");
});
test("checkLayers reports reversed-stretch layers (inPoint > outPoint) as inRange within their span", () => {
  const { call, context } = fixture();
  runInContext(
    `
    function AVLayer() {}
    layer.inPoint = 1.5;
    layer.outPoint = 0.5;
    transform.property = function (name) {
      if (name === "ADBE Opacity") return { valueAtTime: function () { return 100; }, value: 100, numKeys: 0 };
      if (name === "ADBE Scale") return { valueAtTime: function () { return [100, 100, 100]; }, value: [100, 100, 100], numKeys: 0 };
      if (name === "ADBE Rotation") return { valueAtTime: function () { return 0; }, value: 0, numKeys: 0 };
      return { valueAtTime: function () { return [0, 0, 0]; }, value: [0, 0, 0], numKeys: 0 };
    };
    text.valueAtTime = function () { return { text: "Reversed" }; };
    `,
    context
  );
  const result = call("checkLayers", { compId: 12, layerIds: [431], frames: [0, 15, 30, 45] });
  assert.equal(result.status, "ok");
  const data = result.data as { layers: { frames: { frame: number; inRange: boolean }[] }[] };
  const frames = data.layers[0]!.frames;
  // Frame 0 = 0.0s (< 0.5), 15 = 0.5s (in), 30 = 1.0s (in), 45 = 1.5s (>= 1.5 out)
  assert.deepEqual(
    frames.map((f) => [f.frame, f.inRange]),
    [
      [0, false],
      [15, true],
      [30, true],
      [45, false]
    ]
  );
});
test("payload-overflow guard flags partialChanges on non-layer mutations", () => {
  const context = createContext({});
  runInContext(
    `
    function CompItem() {}
    function TextLayer() {}
    function ShapeLayer() {}
    function CameraLayer() {}
    function LightLayer() {}
    var comp = new CompItem();
    comp.id = 12; comp.name = "Overflow fixture"; comp.width = 1920; comp.height = 1080;
    comp.frameRate = 30; comp.frameDuration = 1 / 30; comp.duration = 2; comp.time = 0;
    var layer = new TextLayer();
    layer.id = 431; layer.index = 1; layer.name = "Title"; layer.comment = "";
    layer.containingComp = comp; layer.selected = false;
    comp.numLayers = 1; comp.layer = function () { return layer; }; comp.selectedLayers = [];
    var app = {
      version: "26.5-fake",
      project: {
        numItems: 1, activeItem: comp, renderQueue: { numItems: 0 }, dirty: false, revision: 1,
        item: function () { return comp; },
        layerByID: function (id) { return id === layer.id ? layer : null; }
      },
      beginUndoGroup: function () {}, endUndoGroup: function () {}
    };
    var $ = { global: {} };
    `,
    context
  );
  const tinyContract = {
    ...HOST_CONTRACT,
    limits: { ...HOST_CONTRACT.limits, jsonBytes: 120 }
  };
  const tinyHost = hostSource().replace(JSON.stringify(HOST_CONTRACT), () =>
    JSON.stringify(tinyContract)
  );
  runInContext(tinyHost, context);
  const raw = runInContext(
    "$.global.AEMotionAgent.execute(" +
      JSON.stringify(
        JSON.stringify({
          schemaVersion: 1,
          requestId: "overflow_1",
          method: "selectLayers",
          params: { compId: 12, layerIds: [431] }
        })
      ) +
      ")",
    context
  ) as string;
  const result = JSON.parse(raw) as HostResult;
  assert.equal(result.status, "partial");
  assert.equal(result.error?.code, "LIMIT_EXCEEDED");
  assert.equal(result.error?.partialChanges, true);
  assert.equal(runInContext("layer.selected", context), true);
});

test("a separated Position lists its X/Y children with values and keys, Z only on 3D layers", () => {
  const { call, context } = fixture();
  runInContext(
    `
    var leader = { value: [960, 540], numKeys: 0, canVaryOverTime: true,
      isSeparationLeader: true, dimensionsSeparated: true };
    var childX = { value: 961.5, numKeys: 2, canVaryOverTime: true,
      keyTime: function (i) { return i === 1 ? 0 : 0.5; },
      keyValue: function (i) { return i === 1 ? 960 : 970; } };
    var childY = { value: 540.25, numKeys: 0, canVaryOverTime: true };
    var childZ = { value: 12, numKeys: 0, canVaryOverTime: true };
    transform.property = function (name) {
      if (name === "ADBE Position") return leader;
      if (name === "ADBE Position_0") return childX;
      if (name === "ADBE Position_1") return childY;
      if (name === "ADBE Position_2") return childZ;
      return { value: name === "ADBE Opacity" ? 100 : [0, 0, 0], numKeys: 0 };
    };
    `,
    context
  );
  type PropertyRead = {
    path: string[];
    value: unknown;
    keys: { frame: number; value: unknown }[];
  };
  const read = (): PropertyRead[] => {
    const result = call("inspectLayers", { layerIds: [431], compId: 12 });
    assert.equal(result.status, "ok");
    return (result.data as { layers: { properties: PropertyRead[] }[] }).layers[0]!.properties;
  };
  const byName = (properties: PropertyRead[], name: string) =>
    properties.find((property) => property.path[1] === name);
  let properties = read();
  const x = byName(properties, "ADBE Position_0");
  assert.ok(x, "the X child is listed while Position is separated");
  assert.equal(x.value, 961.5);
  assert.deepEqual(
    x.keys.map((key) => key.frame),
    [0, 15]
  );
  assert.deepEqual(
    x.keys.map((key) => key.value),
    [960, 970]
  );
  const y = byName(properties, "ADBE Position_1");
  assert.ok(y, "the Y child is listed while Position is separated");
  assert.equal(y.value, 540.25);
  assert.equal(y.keys.length, 0);
  assert.equal(byName(properties, "ADBE Position_2"), undefined, "no Z child on a 2D layer");
  // A 3D layer lists the Z child too.
  runInContext("layer.threeDLayer = true", context);
  properties = read();
  assert.equal(byName(properties, "ADBE Position_2")?.value, 12);
  // Joined again: no children are listed.
  runInContext("layer.threeDLayer = false; leader.dimensionsSeparated = false", context);
  properties = read();
  assert.equal(byName(properties, "ADBE Position_0"), undefined);
  assert.equal(byName(properties, "ADBE Position_1"), undefined);
  assert.equal(byName(properties, "ADBE Position_2"), undefined);
});

// A shape layer with one static path group and one static mask, for the
// path-geometry hash reads.
function shapeFixture() {
  const context = createContext({});
  runInContext(
    `
    function CompItem() {}
    function TextLayer() {}
    function ShapeLayer() {}
    function CameraLayer() {}
    function LightLayer() {}
    var comp = new CompItem();
    comp.id = 12; comp.name = "Hash fixture"; comp.width = 1920; comp.height = 1080;
    comp.frameRate = 30; comp.frameDuration = 1 / 30; comp.duration = 2; comp.time = 0;
    var layer = new ShapeLayer();
    layer.id = 431; layer.index = 1; layer.name = "Shape"; layer.comment = "";
    layer.containingComp = comp; layer.inPoint = 0; layer.outPoint = 2; layer.startTime = 0;
    layer.enabled = true; layer.selected = true; layer.parent = null; layer.locked = false;
    var pathValue = { value: {
        vertices: [[0, 0], [100, 0], [100, 100]],
        inTangents: [[0, 0], [0, 0], [0, 0]],
        outTangents: [[0, 0], [0, 0], [0, 0]],
        closed: true }, numKeys: 0, expressionEnabled: false };
    var pathGroup = { matchName: "ADBE Vector Shape - Group", name: "Path 1", enabled: true,
      property: function (name) { return name === "ADBE Vector Shape" ? pathValue : null; } };
    var rootGroup = { matchName: "ADBE Root Vectors Group", numProperties: 1,
      property: function (i) { return i === 1 ? pathGroup : null; } };
    var maskShape = { value: {
        vertices: [[0, 0], [50, 0], [50, 50]],
        inTangents: [[0, 0], [0, 0], [0, 0]],
        outTangents: [[0, 0], [0, 0], [0, 0]],
        closed: true }, numKeys: 0, expressionEnabled: false };
    var maskAtom = { name: "Mask 1", maskMode: 6813, inverted: false,
      property: function (name) {
        if (name === "ADBE Mask Shape") return maskShape;
        if (name === "ADBE Mask Feather") return { value: [0, 0], numKeys: 0 };
        if (name === "ADBE Mask Opacity") return { value: 100, numKeys: 0 };
        if (name === "ADBE Mask Offset") return { value: 0, numKeys: 0 };
        return null;
      } };
    var maskParade = { numProperties: 1, property: function (i) { return i === 1 ? maskAtom : null; } };
    layer.property = function (name) {
      if (name === "ADBE Root Vectors Group") return rootGroup;
      if (name === "ADBE Mask Parade") return maskParade;
      if (name === "ADBE Transform Group")
        return { property: function () { return { value: [0, 0], numKeys: 0 }; } };
      return null;
    };
    layer.sourceRectAtTime = function () { return { left: 0, top: 0, width: 100, height: 100 }; };
    comp.numLayers = 1; comp.layer = function () { return layer; }; comp.selectedLayers = [layer];
    var app = { version: "27.0-fake", project: { numItems: 1, activeItem: comp, renderQueue: { numItems: 0 },
      dirty: false, revision: 1, item: function () { return comp; },
      layerByID: function (id) { return id === layer.id ? layer : null; } },
      beginUndoGroup: function () {}, endUndoGroup: function () {} };
    var $ = { global: {} };
  `,
    context
  );
  runInContext(hostSource(), context);
  function call(method: string, params = {}): HostResult {
    const value: unknown = JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(JSON.stringify({ schemaVersion: 1, requestId: "test", method, params })) +
          ")",
        context
      ) as string
    );
    assert.ok(validateHostResult(value));
    return value;
  }
  type HashRead = {
    vectors: { items: { shape?: { hash?: string; keyed?: boolean; keys?: number } }[] };
    maskItems: { items: { path: { hash?: string; keyed?: boolean; keys?: number } }[] };
  };
  const read = (): HashRead => {
    const result = call("inspectLayers", { layerIds: [431], compId: 12 });
    assert.equal(result.status, "ok");
    return (result.data as { layers: HashRead[] }).layers[0]!;
  };
  return { context, read };
}

test("static shape and mask paths carry a stable geometry hash that follows their points", () => {
  const { context, read } = shapeFixture();
  const first = read();
  const shapeHash = first.vectors.items[0]!.shape?.hash;
  const maskHash = first.maskItems.items[0]!.path.hash;
  assert.match(shapeHash ?? "", /^[0-9a-f]{1,16}$/);
  assert.match(maskHash ?? "", /^[0-9a-f]{1,16}$/);
  // Repeated reads are stable.
  assert.equal(read().vectors.items[0]!.shape?.hash, shapeHash);
  assert.equal(read().maskItems.items[0]!.path.hash, maskHash);
  // A moved vertex changes the hash.
  runInContext("pathValue.value.vertices[0][0] = 5", context);
  const moved = read();
  assert.notEqual(moved.vectors.items[0]!.shape?.hash, shapeHash);
  assert.equal(moved.maskItems.items[0]!.path.hash, maskHash, "the mask path is unchanged");
  // A moved tangent changes it too.
  runInContext("pathValue.value.outTangents[1][1] = 7", context);
  assert.notEqual(read().vectors.items[0]!.shape?.hash, moved.vectors.items[0]!.shape?.hash);
  // -0 rounds to 0: a coordinate of -0.00001 hashes like 0.
  runInContext(
    "pathValue.value.vertices[0][0] = -0.00001; pathValue.value.outTangents[1][1] = 0",
    context
  );
  assert.equal(read().vectors.items[0]!.shape?.hash, shapeHash);
  // A moved mask vertex changes the mask hash.
  runInContext("maskShape.value.vertices[2][0] = 60", context);
  assert.notEqual(read().maskItems.items[0]!.path.hash, maskHash);
  // Keyed or expression-driven paths carry no hash.
  runInContext("pathValue.numKeys = 1; maskShape.numKeys = 2", context);
  const keyed = read();
  assert.equal(keyed.vectors.items[0]!.shape?.hash, undefined);
  assert.equal(keyed.vectors.items[0]!.shape?.keys, 1);
  assert.equal(keyed.maskItems.items[0]!.path.hash, undefined);
  assert.equal(keyed.maskItems.items[0]!.path.keys, 2);
  runInContext(
    "pathValue.numKeys = 0; maskShape.numKeys = 0; pathValue.expressionEnabled = true",
    context
  );
  assert.equal(read().vectors.items[0]!.shape?.hash, undefined);
});
