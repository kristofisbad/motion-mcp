import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  batchProblem,
  planProblem,
  validateHostResult,
  type EditPlan,
  type HostResult
} from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext, compilePlan, validatePlan } from "@motion-mcp/core";
import { FakeAe } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

function runHost(setup: string) {
  const context = createContext({});
  runInContext(
    `
    var writes = 0, undoOpens = 0, undoCloses = 0, executedCmds = [];
    function CompItem() {}
    function TextLayer() {}
    function ShapeLayer() {}
    function CameraLayer() {}
    function LightLayer() {}
    function AVLayer() {}
    var PropertyType = { PROPERTY: 1, INDEXED_GROUP: 2, NAMED_GROUP: 3 };
    var PropertyValueType = { OneD: 1, TwoD: 2, TwoD_SPATIAL: 3, ThreeD: 4, ThreeD_SPATIAL: 5, COLOR: 6, LAYER_INDEX: 7, SHAPE: 8 };
    var KeyframeInterpolationType = { LINEAR: 1, BEZIER: 2, HOLD: 3 };
    var ParagraphJustification = { LEFT_JUSTIFY: 1, CENTER_JUSTIFY: 2, RIGHT_JUSTIFY: 3 };
    var comp = new CompItem();
    comp.id = 12; comp.name = "Inspection fixture"; comp.width = 1920; comp.height = 1080;
    comp.frameRate = 30; comp.frameDuration = 1 / 30; comp.duration = 4; comp.time = 0.5;
    var layers = [];
    comp.numLayers = 0;
    comp.layer = function (idx) { return layers[idx - 1]; };
    Object.defineProperty(comp, "selectedLayers", {
      get: function () {
        var out = [], i;
        for (i = 0; i < layers.length; i += 1) if (layers[i].selected) out.push(layers[i]);
        return out;
      }
    });
    comp.openInViewer = function () { app.project.activeItem = comp; };
    function makeProp(opts) {
      var keys = opts.keys || [];
      var p = {
        matchName: opts.matchName || "",
        name: opts.name || opts.matchName || "",
        propertyType: PropertyType.PROPERTY,
        propertyValueType: opts.valueType || PropertyValueType.OneD,
        value: opts.value,
        numKeys: keys.length,
        expressionEnabled: !!opts.expressionEnabled,
        expressionError: opts.expressionError || "",
        canVaryOverTime: true,
        isSpatial: !!opts.isSpatial,
        isSeparationLeader: false,
        dimensionsSeparated: false,
        setValue: function (v) { p.value = v; app.project.revision += 1; },
        valueAtTime: function (t, pre) {
          if (pre && typeof opts.preExpressionValue !== "undefined") return opts.preExpressionValue;
          return p.value;
        },
        keyTime: function (i) { return keys[i - 1].time; },
        keyValue: function (i) { return keys[i - 1].value; },
        keyInInterpolationType: function (i) { return keys[i - 1].inInterp || 1; },
        keyOutInterpolationType: function (i) { return keys[i - 1].outInterp || 1; },
        keyInTemporalEase: function (i) { return keys[i - 1].incoming || [{ speed: 0, influence: 33.33 }]; },
        keyOutTemporalEase: function (i) { return keys[i - 1].outgoing || [{ speed: 0, influence: 33.33 }]; },
        keyTemporalAutoBezier: function (i) { return !!keys[i - 1].autoBezier; },
        keyTemporalContinuous: function (i) { return !!keys[i - 1].continuous; },
        keyRoving: function () { return false; }
      };
      return p;
    }
    function makeGroup(matchName, name, children, extra) {
      var g = {
        matchName: matchName,
        name: name || matchName,
        enabled: true,
        canSetEnabled: true,
        propertyType: PropertyType.NAMED_GROUP,
        numProperties: children.length,
        property: function (key) {
          if (typeof key === "number") return children[key - 1] || null;
          for (var i = 0; i < children.length; i += 1)
            if (children[i].matchName === key || children[i].name === key) return children[i];
          return null;
        }
      };
      if (extra) for (var k in extra) g[k] = extra[k];
      return g;
    }
    function makeBaseTransforms(overrides) {
      overrides = overrides || {};
      var map = {
        "ADBE Anchor Point": overrides.anchor || makeProp({ matchName: "ADBE Anchor Point", value: [0, 0, 0] }),
        "ADBE Position": overrides.position || makeProp({ matchName: "ADBE Position", value: [960, 540, 0] }),
        "ADBE Scale": overrides.scale || makeProp({ matchName: "ADBE Scale", value: [100, 100, 100] }),
        "ADBE Rotate Z": overrides.rotation || makeProp({ matchName: "ADBE Rotate Z", value: 0 }),
        "ADBE Opacity": overrides.opacity || makeProp({ matchName: "ADBE Opacity", value: 100 })
      };
      return {
        property: function (name) { return map[name] || null; }
      };
    }
    function makeStylesGroup() {
      var styleMap = {};
      function addStyle(matchName, props) {
        var g = makeGroup(matchName, matchName, props, { enabled: false, canSetEnabled: false });
        styleMap[matchName] = g;
        return g;
      }
      addStyle("frameFX/enabled", [
        makeProp({ matchName: "frameFX/size", value: 3 }),
        makeProp({ matchName: "frameFX/color", value: [1, 0, 0], valueType: PropertyValueType.COLOR }),
        makeProp({ matchName: "frameFX/style", value: 1 }),
        makeProp({ matchName: "frameFX/opacity", value: 100 })
      ]);
      addStyle("solidFill/enabled", [
        makeProp({ matchName: "solidFill/color", value: [1, 0, 0], valueType: PropertyValueType.COLOR }),
        makeProp({ matchName: "solidFill/opacity", value: 100 })
      ]);
      addStyle("dropShadow/enabled", [
        makeProp({ matchName: "dropShadow/color", value: [0, 0, 0], valueType: PropertyValueType.COLOR }),
        makeProp({ matchName: "dropShadow/opacity", value: 75 }),
        makeProp({ matchName: "dropShadow/localLightingAngle", value: 120 }),
        makeProp({ matchName: "dropShadow/distance", value: 5 }),
        makeProp({ matchName: "dropShadow/blur", value: 5 })
      ]);
      addStyle("innerShadow/enabled", [
        makeProp({ matchName: "innerShadow/color", value: [0, 0, 0], valueType: PropertyValueType.COLOR }),
        makeProp({ matchName: "innerShadow/opacity", value: 75 }),
        makeProp({ matchName: "innerShadow/localLightingAngle", value: 120 }),
        makeProp({ matchName: "innerShadow/distance", value: 5 }),
        makeProp({ matchName: "innerShadow/blur", value: 5 }),
        makeProp({ matchName: "innerShadow/chokeMatte", value: 0 })
      ]);
      addStyle("outerGlow/enabled", [
        makeProp({ matchName: "outerGlow/color", value: [1, 1, 0], valueType: PropertyValueType.COLOR }),
        makeProp({ matchName: "outerGlow/opacity", value: 75 }),
        makeProp({ matchName: "outerGlow/blur", value: 10 }),
        makeProp({ matchName: "outerGlow/chokeMatte", value: 0 }),
        makeProp({ matchName: "outerGlow/noise", value: 0 })
      ]);
      addStyle("innerGlow/enabled", [
        makeProp({ matchName: "innerGlow/color", value: [1, 1, 0], valueType: PropertyValueType.COLOR }),
        makeProp({ matchName: "innerGlow/opacity", value: 75 }),
        makeProp({ matchName: "innerGlow/blur", value: 10 }),
        makeProp({ matchName: "innerGlow/chokeMatte", value: 0 })
      ]);
      addStyle("bevelEmboss/enabled", [
        makeProp({ matchName: "bevelEmboss/blur", value: 3 }),
        makeProp({ matchName: "bevelEmboss/strengthRatio", value: 100 }),
        makeProp({ matchName: "bevelEmboss/softness", value: 0 }),
        makeProp({ matchName: "bevelEmboss/highlightOpacity", value: 75 }),
        makeProp({ matchName: "bevelEmboss/shadowOpacity", value: 75 })
      ]);
      // D31 native facts (AE 26.5): satin's group is chromeFX/, and the
      // gradient reverse flag is a OneD 0/1 number, not a boolean.
      addStyle("chromeFX/enabled", [
        makeProp({ matchName: "chromeFX/color", value: [1, 1, 1], valueType: PropertyValueType.COLOR }),
        makeProp({ matchName: "chromeFX/opacity", value: 50 }),
        makeProp({ matchName: "chromeFX/localLightingAngle", value: 120 }),
        makeProp({ matchName: "chromeFX/distance", value: 5 }),
        makeProp({ matchName: "chromeFX/blur", value: 5 })
      ]);
      addStyle("gradientFill/enabled", [
        makeProp({ matchName: "gradientFill/opacity", value: 100 }),
        makeProp({ matchName: "gradientFill/angle", value: 90 }),
        makeProp({ matchName: "gradientFill/scale", value: 100 }),
        makeProp({ matchName: "gradientFill/reverse", value: 0 })
      ]);
      return {
        property: function (name) { return styleMap[name] || null; },
        _styles: styleMap
      };
    }
    function File() { this.exists = false; this.remove = function () { return true; }; }
    function Folder() { this.exists = false; this.fsName = "/tmp"; }
    Folder.temp = { fsName: "/tmp" };
    Folder.userData = { fsName: "/tmp" };
    Folder.commonFiles = { fsName: "/tmp" };
    var app = {
      version: "27.0-fake",
      project: {
        numItems: 1, activeItem: comp, renderQueue: { numItems: 0 },
        dirty: false, revision: 1,
        item: function () { return comp; },
        layerByID: function (id) {
          for (var i = 0; i < layers.length; i += 1) if (layers[i].id === id) return layers[i];
          return null;
        }
      },
      fonts: { allFonts: [[{ postScriptName: "ArialMT", familyName: "Arial", styleName: "Regular", isSubstitute: false }]] },
      beginUndoGroup: function () { undoOpens += 1; },
      endUndoGroup: function () { undoCloses += 1; },
      activeViewer: { setActive: function () { return true; } },
      executeCommand: function (cmdId) {
        executedCmds.push(cmdId);
        var sel = comp.selectedLayers;
        if (sel.length !== 1) throw { description: "Expected exactly 1 selected layer" };
        var target = sel[0];
        var sg = target.property("ADBE Layer Styles");
        var key =
          cmdId === 9008 ? "frameFX/enabled" :
          cmdId === 9006 ? "solidFill/enabled" :
          cmdId === 9000 ? "dropShadow/enabled" :
          cmdId === 9001 ? "innerShadow/enabled" :
          cmdId === 9002 ? "outerGlow/enabled" :
          cmdId === 9003 ? "innerGlow/enabled" :
          cmdId === 9004 ? "bevelEmboss/enabled" :
          cmdId === 9005 ? "chromeFX/enabled" :
          cmdId === 9007 ? "gradientFill/enabled" : null;
        if (key && sg && sg._styles[key]) {
          sg._styles[key].canSetEnabled = true;
          sg._styles[key].enabled = true;
          app.project.revision += 1;
        }
      }
    };
    var $ = { global: {} };
    ` + setup,
    context
  );
  runInContext(hostSource(), context);
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "req", method, params });
    const result: unknown = JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")",
        context
      ) as string
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  return { context, call };
}

test("ES3 host inspects shape-content keys, rect/ellipse size/position, path vertex counts, and preExpressionValue", () => {
  const { call } = runHost(`
    var shape = new ShapeLayer();
    shape.id = 101; shape.index = 1; shape.name = "Mask Card"; shape.comment = "";
    shape.containingComp = comp; shape.inPoint = 0; shape.outPoint = 4; shape.startTime = 0;
    shape.enabled = true; shape.selected = true; shape.parent = null; shape.locked = false; shape.threeDLayer = false;

    var rectSize = makeProp({
      matchName: "ADBE Vector Rect Size",
      name: "Size",
      value: [400, 200],
      valueType: PropertyValueType.TwoD,
      keys: [
        { time: 0, value: [200, 100], inInterp: 2, outInterp: 2, incoming: [{ speed: 0, influence: 33.33 }], outgoing: [{ speed: 0, influence: 33.33 }] },
        { time: 1, value: [400, 200], inInterp: 2, outInterp: 2, incoming: [{ speed: 0, influence: 33.33 }], outgoing: [{ speed: 0, influence: 33.33 }] }
      ]
    });
    var rectPos = makeProp({ matchName: "ADBE Vector Rect Position", name: "Position", value: [10, 20], valueType: PropertyValueType.TwoD });
    var rectRound = makeProp({ matchName: "ADBE Vector Rect Roundness", name: "Roundness", value: 12 });
    var rectItem = makeGroup("ADBE Vector Shape - Rect", "Rectangle Path 1", [rectSize, rectPos, rectRound]);

    var pathProp = makeProp({
      matchName: "ADBE Vector Shape",
      name: "Path",
      value: { vertices: [[0,0],[100,0],[100,100],[0,100]], closed: true },
      valueType: PropertyValueType.SHAPE,
      keys: [
        { time: 0, value: { vertices: [[0,0],[50,0],[50,50]], closed: false }, inInterp: 1, outInterp: 1 },
        { time: 1, value: { vertices: [[0,0],[100,0],[100,100],[0,100]], closed: true }, inInterp: 1, outInterp: 1 }
      ]
    });
    var pathItem = makeGroup("ADBE Vector Shape - Group", "Path 1", [pathProp]);

    var ellipseSize = makeProp({ matchName: "ADBE Vector Ellipse Size", name: "Size", value: [80, 80], valueType: PropertyValueType.TwoD });
    var ellipsePos = makeProp({ matchName: "ADBE Vector Ellipse Position", name: "Position", value: [5, -5], valueType: PropertyValueType.TwoD });
    var ellipseItem = makeGroup("ADBE Vector Shape - Ellipse", "Ellipse Path 1", [ellipseSize, ellipsePos]);

    var fillColor = makeProp({
      matchName: "ADBE Vector Fill Color",
      name: "Color",
      value: [1, 0, 0],
      preExpressionValue: [0, 0, 1],
      expressionEnabled: true,
      valueType: PropertyValueType.COLOR
    });
    var fillOp = makeProp({ matchName: "ADBE Vector Fill Opacity", name: "Opacity", value: 100 });
    var fillItem = makeGroup("ADBE Vector Graphic - Fill", "Fill 1", [fillColor, fillOp]);

    var contents = makeGroup("ADBE Vectors Group", "Contents", [rectItem, pathItem, ellipseItem, fillItem]);
    var group1 = makeGroup("ADBE Vector Group", "Group 1", [contents]);
    var root = makeGroup("ADBE Root Vectors Group", "Contents", [group1]);

    var anchorExpr = makeProp({
      matchName: "ADBE Anchor Point",
      value: [0, 388.5, 0],
      preExpressionValue: [0, 0, 0],
      expressionEnabled: true,
      expressionError: ""
    });
    var opacityErr = makeProp({
      matchName: "ADBE Opacity",
      value: 100,
      expressionEnabled: false,
      expressionError: "ReferenceError: badVar is not defined"
    });
    var transforms = makeBaseTransforms({ anchor: anchorExpr, opacity: opacityErr });

    var blurParam = makeProp({
      matchName: "ADBE Gaussian Blur 2-0001",
      name: "Blurriness",
      value: 25,
      preExpressionValue: 10,
      expressionEnabled: true,
      keys: [
        { time: 0, value: 0, inInterp: 2, outInterp: 2, incoming: [{ speed: 0, influence: 33.33 }], outgoing: [{ speed: 0, influence: 66.67 }] },
        { time: 1, value: 20, inInterp: 3, outInterp: 3 }
      ]
    });
    var blurEffect = makeGroup("ADBE Gaussian Blur 2", "Gaussian Blur", [blurParam]);
    var parade = makeGroup("ADBE Effect Parade", "Effects", [blurEffect]);
    var styles = makeStylesGroup();
    styles._styles["outerGlow/enabled"].canSetEnabled = true;
    styles._styles["outerGlow/enabled"].enabled = true;

    shape.property = function (name) {
      if (name === "ADBE Transform Group") return transforms;
      if (name === "ADBE Root Vectors Group") return root;
      if (name === "ADBE Effect Parade") return parade;
      if (name === "ADBE Layer Styles") return styles;
      return null;
    };
    shape.sourceRectAtTime = function () { return { left: -200, top: -100, width: 400, height: 200 }; };
    layers.push(shape);
    comp.numLayers = 1;
  `);

  const res = call("inspectLayers", { compId: 12, layerIds: [101] });
  assert.equal(res.status, "ok");
  const layer = (res.data as { layers: Record<string, unknown>[] }).layers[0]!;

  // Item 2: transform preExpressionValue & expressionError
  const props = layer.properties as Record<string, unknown>[];
  const anchor = props.find((p) => (p.path as string[])[1] === "ADBE Anchor Point")!;
  assert.deepEqual(anchor.value, [0, 388.5]);
  assert.equal(anchor.expression, true);
  assert.deepEqual(anchor.preExpressionValue, [0, 0]);
  const opacity = props.find((p) => (p.path as string[])[1] === "ADBE Opacity")!;
  assert.equal(opacity.expressionError, "ReferenceError: badVar is not defined");

  // Item 1: rect/ellipse size & position + shape-content keyed properties + path vertex count
  const vectors = layer.vectors as {
    complete: boolean;
    items: Record<string, unknown>[];
    keyed: Record<string, unknown>[];
  };
  assert.equal(vectors.complete, true);
  const rect = vectors.items.find((it) => it.matchName === "ADBE Vector Shape - Rect")!;
  assert.deepEqual((rect.size as Record<string, unknown>).value, [400, 200]);
  assert.equal((rect.size as Record<string, unknown>).keyed, true);
  assert.deepEqual((rect.position as Record<string, unknown>).value, [10, 20]);
  const ellipse = vectors.items.find((it) => it.matchName === "ADBE Vector Shape - Ellipse")!;
  assert.deepEqual((ellipse.size as Record<string, unknown>).value, [80, 80]);
  assert.deepEqual((ellipse.position as Record<string, unknown>).value, [5, -5]);

  // Shape paint preExpressionValue
  const fill = vectors.items.find((it) => it.matchName === "ADBE Vector Graphic - Fill")!;
  assert.equal((fill.color as Record<string, unknown>).expression, true);
  assert.deepEqual((fill.color as Record<string, unknown>).preExpressionValue, [0, 0, 1]);

  // Keyed properties under Contents
  assert.equal(vectors.keyed.length, 2);
  const keyedSize = vectors.keyed[0]!;
  assert.deepEqual(keyedSize.path, [
    "ADBE Root Vectors Group",
    "ADBE Vector Group",
    "ADBE Vectors Group",
    "ADBE Vector Shape - Rect",
    "ADBE Vector Rect Size"
  ]);
  assert.deepEqual(keyedSize.vectorPath, [1, 1]);
  assert.equal((keyedSize.keys as unknown[]).length, 2);
  assert.equal((keyedSize.keys as Record<string, unknown>[])[0]!.inInterpolation, "bezier");

  const keyedPath = vectors.keyed[1]!;
  assert.deepEqual(keyedPath.value, { vertices: 4, closed: true });
  assert.deepEqual((keyedPath.keys as Record<string, unknown>[])[0]!.value, {
    vertices: 3,
    closed: false
  });

  // Item 3 + 2: effect key eases & preExpressionValue
  const effects = layer.effects as { items: { params: Record<string, unknown>[] }[] };
  const blur = effects.items[0]!.params[0]!;
  assert.equal(blur.value, 25);
  assert.equal(blur.expression, true);
  assert.equal(blur.preExpressionValue, 10);
  const blurKeys = blur.keys as Record<string, unknown>[];
  assert.equal(blurKeys[0]!.inInterpolation, "bezier");
  assert.deepEqual(blurKeys[0]!.outgoing, [{ speed: 0, influence: 66.67 }]);
  assert.deepEqual(blurKeys[1]!.planEase, { ease: "hold" });

  // Item 5: enabled layer style inspection
  const styles = layer.styles as Record<string, Record<string, unknown>>;
  assert.deepEqual(Object.keys(styles), ["outerGlow"]);
  assert.deepEqual(styles.outerGlow, {
    enabled: true,
    color: "#FFFF00",
    opacity: 75,
    size: 10,
    spread: 0,
    noise: 0
  });
});

test("ES3 host inspects text stroke, inkWidth/inkHeight, per-key text docs, and truncation bound", () => {
  const { call } = runHost(`
    var txt = new TextLayer();
    txt.id = 202; txt.index = 1; txt.name = "Keyed Title"; txt.comment = "";
    txt.containingComp = comp; txt.inPoint = 0; txt.outPoint = 4; txt.startTime = 0;
    txt.enabled = true; txt.selected = true; txt.parent = null; txt.locked = false; txt.threeDLayer = false;

    var keyDocs = [];
    for (var k = 0; k < 65; k += 1) {
      keyDocs.push({
        time: k / 30,
        value: {
          text: "Key " + k,
          font: k === 0 ? "ArialMT" : "Arial-BoldMT",
          fontSize: 40 + k,
          applyFill: true,
          fillColor: [1, 1, 1],
          applyStroke: k === 0,
          strokeColor: [0, 0, 0],
          strokeWidth: 2,
          tracking: k * 10,
          justification: k % 2 === 0 ? ParagraphJustification.LEFT_JUSTIFY : ParagraphJustification.CENTER_JUSTIFY
        }
      });
    }
    var srcText = makeProp({
      matchName: "ADBE Text Document",
      value: keyDocs[0].value,
      preExpressionValue: { text: "Raw Text" },
      expressionEnabled: true,
      keys: keyDocs
    });
    var transforms = makeBaseTransforms();
    txt.property = function (name) {
      if (name === "ADBE Transform Group") return transforms;
      if (name === "ADBE Text Properties") return { property: function () { return srcText; } };
      return null;
    };
    txt.sourceRectAtTime = function () { return { left: 0, top: -40, width: 245.5, height: 48 }; };
    layers.push(txt);
    comp.numLayers = 1;
  `);

  const res = call("inspectLayers", { compId: 12, layerIds: [202] });
  assert.equal(res.status, "ok");
  const layer = (res.data as { layers: Record<string, unknown>[] }).layers[0]!;
  const text = layer.text as Record<string, unknown>;
  assert.equal(text.font, "ArialMT");
  assert.equal(text.size, 40);
  assert.deepEqual(text.stroke, { color: [0, 0, 0], width: 2, overFill: false });
  assert.equal(text.inkWidth, 245.5);
  assert.equal(text.inkHeight, 48);
  assert.equal(text.expression, true);
  assert.equal(text.preExpressionValue, "Raw Text");
  assert.equal(text.keysTruncated, true);
  const keys = text.keys as Record<string, unknown>[];
  assert.equal(keys.length, 60);
  assert.equal(keys[0]!.font, "ArialMT");
  assert.equal(keys[0]!.justify, "left");
  assert.deepEqual(keys[0]!.stroke, { color: [0, 0, 0], width: 2, overFill: false });
  assert.equal(keys[1]!.font, "Arial-BoldMT");
  assert.equal(keys[1]!.size, 41);
  assert.equal(keys[1]!.justify, "center");
  assert.equal(keys[1]!.stroke, null);
});

test("ES3 host setLayerStyle adds, edits, disables, restores selection, and refuses without a viewer and on unsupported layers", () => {
  const { call, context } = runHost(`
    var sentinel = new ShapeLayer();
    sentinel.id = 301; sentinel.index = 1; sentinel.name = "Sentinel"; sentinel.comment = "";
    sentinel.containingComp = comp; sentinel.inPoint = 0; sentinel.outPoint = 4; sentinel.startTime = 0;
    sentinel.enabled = true; sentinel.selected = true; sentinel.parent = null; sentinel.locked = false; sentinel.threeDLayer = false;
    sentinel.property = function (name) {
      if (name === "ADBE Transform Group") return makeBaseTransforms();
      if (name === "ADBE Root Vectors Group") return makeGroup("ADBE Root Vectors Group", "Contents", []);
      return null;
    };

    var card = new ShapeLayer();
    card.id = 302; card.index = 2; card.name = "Card"; card.comment = "";
    card.containingComp = comp; card.inPoint = 0; card.outPoint = 4; card.startTime = 0;
    card.enabled = true; card.selected = false; card.parent = null; card.locked = false; card.threeDLayer = false;
    var cardStyles = makeStylesGroup();
    card.property = function (name) {
      if (name === "ADBE Transform Group") return makeBaseTransforms();
      if (name === "ADBE Root Vectors Group") return makeGroup("ADBE Root Vectors Group", "Contents", []);
      if (name === "ADBE Layer Styles") return cardStyles;
      return null;
    };

    var cam = new CameraLayer();
    cam.id = 303; cam.index = 3; cam.name = "Cam"; cam.comment = "";
    cam.containingComp = comp; cam.inPoint = 0; cam.outPoint = 4; cam.startTime = 0;
    cam.enabled = true; cam.selected = false; cam.parent = null; cam.locked = false; cam.threeDLayer = true;
    cam.property = function () { return null; };

    layers.push(sentinel, card, cam);
    comp.numLayers = 3;
  `);

  const rev = () => call("inspectComp", { compId: 12 }).revision!;

  // 1. Add & configure all nine styles in one undo group
  const addRes = call("applyBatch", {
    batch: {
      schemaVersion: 1,
      taskId: "ls_add",
      summary: "Add layer styles",
      compId: 12,
      expectRevision: rev(),
      operations: [
        {
          op: "setLayerStyle",
          layer: { id: 302 },
          style: "stroke",
          params: { size: 4, color: [1, 0, 0], position: "inside", opacity: 80 }
        },
        {
          op: "setLayerStyle",
          layer: { id: 302 },
          style: "colorOverlay",
          params: { color: [0, 1, 0], opacity: 50 }
        },
        {
          op: "setLayerStyle",
          layer: { id: 302 },
          style: "dropShadow",
          params: { color: [0, 0, 0], opacity: 60, angle: 90, distance: 12, size: 18 }
        },
        {
          op: "setLayerStyle",
          layer: { id: 302 },
          style: "innerShadow",
          params: { color: [0, 0, 1], opacity: 55, angle: -45, distance: 8, size: 6, choke: 20 }
        },
        {
          op: "setLayerStyle",
          layer: { id: 302 },
          style: "outerGlow",
          params: { color: [1, 1, 0], opacity: 70, size: 20, spread: 40, noise: 15 }
        },
        {
          op: "setLayerStyle",
          layer: { id: 302 },
          style: "innerGlow",
          params: { color: [0, 1, 1], opacity: 65, size: 14, choke: 10 }
        },
        {
          op: "setLayerStyle",
          layer: { id: 302 },
          style: "bevelEmboss",
          params: { size: 9, depth: 80, softness: 8, highlightOpacity: 60, shadowOpacity: 45 }
        },
        {
          op: "setLayerStyle",
          layer: { id: 302 },
          style: "satin",
          params: { color: [1, 1, 1], opacity: 40, angle: 30, distance: 4, size: 7 }
        },
        {
          op: "setLayerStyle",
          layer: { id: 302 },
          style: "gradientOverlay",
          params: { opacity: 85, angle: 15, scale: 120, reverse: true }
        }
      ]
    }
  });
  assert.equal(addRes.status, "ok", JSON.stringify(addRes));
  // Fixed Layer > Layer Styles command IDs (Stroke 9008, Color Overlay 9006, Drop Shadow 9000,
  // D31: Inner Shadow 9001, Outer Glow 9002, Inner Glow 9003, Bevel and Emboss 9004,
  // Satin 9005, Gradient Overlay 9007).
  assert.equal(
    runInContext('executedCmds.join(",")', context),
    "9008,9006,9000,9001,9002,9003,9004,9005,9007"
  );
  assert.equal(runInContext("undoOpens", context), 1);
  assert.equal(runInContext("undoCloses", context), 1);
  // Selection restored to sentinel only
  assert.equal(runInContext("comp.selectedLayers.length", context), 1);
  assert.equal(runInContext("comp.selectedLayers[0].id", context), 301);

  const inspected = call("inspectLayers", { compId: 12, layerIds: [302] });
  const styles = (inspected.data as { layers: { styles: Record<string, unknown> }[] }).layers[0]!
    .styles;
  assert.deepEqual(styles.stroke, {
    enabled: true,
    size: 4,
    color: "#FF0000",
    position: "inside",
    opacity: 80
  });
  assert.deepEqual(styles.colorOverlay, { enabled: true, color: "#00FF00", opacity: 50 });
  assert.deepEqual(styles.dropShadow, {
    enabled: true,
    color: "#000000",
    opacity: 60,
    angle: 90,
    distance: 12,
    size: 18
  });
  assert.deepEqual(styles.innerShadow, {
    enabled: true,
    color: "#0000FF",
    opacity: 55,
    angle: -45,
    distance: 8,
    size: 6,
    choke: 20
  });
  assert.deepEqual(styles.outerGlow, {
    enabled: true,
    color: "#FFFF00",
    opacity: 70,
    size: 20,
    spread: 40,
    noise: 15
  });
  assert.deepEqual(styles.innerGlow, {
    enabled: true,
    color: "#00FFFF",
    opacity: 65,
    size: 14,
    choke: 10
  });
  assert.deepEqual(styles.bevelEmboss, {
    enabled: true,
    size: 9,
    depth: 80,
    softness: 8,
    highlightOpacity: 60,
    shadowOpacity: 45
  });
  assert.deepEqual(styles.satin, {
    enabled: true,
    color: "#FFFFFF",
    opacity: 40,
    angle: 30,
    distance: 4,
    size: 7
  });
  assert.deepEqual(styles.gradientOverlay, {
    enabled: true,
    opacity: 85,
    angle: 15,
    scale: 120,
    reverse: true
  });

  // 2. Disable stroke (enabled: false); does not delete, omitted from enabled styles
  const offRes = call("applyBatch", {
    batch: {
      schemaVersion: 1,
      taskId: "ls_off",
      summary: "Disable stroke",
      compId: 12,
      expectRevision: rev(),
      operations: [
        { op: "setLayerStyle", layer: { id: 302 }, style: "stroke", params: { enabled: false } }
      ]
    }
  });
  assert.equal(offRes.status, "ok");
  const afterOff = call("inspectLayers", { compId: 12, layerIds: [302] });
  const stylesAfter = (afterOff.data as { layers: { styles: Record<string, unknown> }[] })
    .layers[0]!.styles;
  assert.equal(stylesAfter.stroke, undefined);
  assert.ok(stylesAfter.colorOverlay);

  // 3. No comp viewer (styles are added through the active viewer) refuses UNSUPPORTED before mutating
  runInContext("app.activeViewer = null;", context);
  const localized = call("applyBatch", {
    batch: {
      schemaVersion: 1,
      taskId: "ls_loc",
      summary: "Localized refusal",
      compId: 12,
      expectRevision: rev(),
      operations: [
        { op: "setLayerStyle", layer: { id: 301 }, style: "stroke", params: { size: 2 } }
      ]
    }
  });
  assert.equal(localized.status, "error");
  assert.equal(localized.error?.code, "UNSUPPORTED");
  assert.equal(localized.error?.partialChanges, false);

  // 4. Camera layer refuses UNSUPPORTED
  const camRes = call("applyBatch", {
    batch: {
      schemaVersion: 1,
      taskId: "ls_cam",
      summary: "Camera refusal",
      compId: 12,
      expectRevision: rev(),
      operations: [
        { op: "setLayerStyle", layer: { id: 303 }, style: "stroke", params: { size: 2 } }
      ]
    }
  });
  assert.equal(camRes.status, "error");
  assert.equal(camRes.error?.code, "UNSUPPORTED");
});

test("setLayerStyle contract validation and FakeAe end-to-end", async () => {
  const ae = new FakeAe();
  const shape = ae.addLayer("shape");
  const cam = ae.addLayer("camera");
  const ctx = await capturePlanContext(ae, 12);

  // Valid stroke + colorOverlay + dropShadow + D31 styles plan
  const good: EditPlan = {
    schemaVersion: 1,
    target: { compId: 12, expectRevision: ctx.revision },
    intent: "Apply stroke, shadow and glow/bevel styles",
    assumptions: [],
    operations: [
      {
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "stroke",
        size: 5,
        color: "#112233",
        position: "center",
        opacity: 90
      },
      {
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "dropShadow",
        color: "#000000",
        opacity: 50,
        angle: 135,
        distance: 10,
        size: 12
      },
      {
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "outerGlow",
        color: "#FFAA00",
        opacity: 70,
        size: 24,
        spread: 55,
        noise: 20
      },
      {
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "innerShadow",
        color: "#000000",
        opacity: 60,
        angle: -90,
        distance: 6,
        size: 9,
        choke: 25
      },
      {
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "innerGlow",
        color: "#00FFCC",
        opacity: 45,
        size: 16,
        choke: 15
      },
      {
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "bevelEmboss",
        size: 8,
        depth: 90,
        softness: 8,
        highlightOpacity: 70,
        shadowOpacity: 50
      },
      {
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "satin",
        color: "#FFFFFF",
        opacity: 35,
        angle: 45,
        distance: 3,
        size: 5
      },
      {
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "gradientOverlay",
        opacity: 80,
        angle: 20,
        scale: 120,
        reverse: true
      }
    ]
  };
  assert.equal(planProblem(good), undefined);
  assert.equal(validatePlan(good, ctx), undefined);
  const compiled = compilePlan(good, ctx);
  assert.equal(batchProblem(compiled.batch), undefined);

  const applied = await applyPlan(ae, good, ctx, { requestId: "ls_fake_1" });
  assert.equal(applied.status, "ok", JSON.stringify(applied));
  const detail = await ae.request({
    schemaVersion: 1,
    requestId: "ls_fake_2",
    method: "inspectLayers",
    params: { compId: 12, layerIds: [shape.id] }
  });
  const styles = (detail.result.data as { layers: { styles: Record<string, unknown> }[] })
    .layers[0]!.styles;
  assert.deepEqual(styles.stroke, {
    enabled: true,
    size: 5,
    color: "#112233",
    position: "center",
    opacity: 90
  });
  assert.deepEqual(styles.dropShadow, {
    enabled: true,
    color: "#000000",
    opacity: 50,
    angle: 135,
    distance: 10,
    size: 12
  });
  assert.deepEqual(styles.outerGlow, {
    enabled: true,
    color: "#FFAA00",
    opacity: 70,
    size: 24,
    spread: 55,
    noise: 20
  });
  assert.deepEqual(styles.innerShadow, {
    enabled: true,
    color: "#000000",
    opacity: 60,
    angle: -90,
    distance: 6,
    size: 9,
    choke: 25
  });
  assert.deepEqual(styles.innerGlow, {
    enabled: true,
    color: "#00FFCC",
    opacity: 45,
    size: 16,
    choke: 15
  });
  assert.deepEqual(styles.bevelEmboss, {
    enabled: true,
    size: 8,
    depth: 90,
    softness: 8,
    highlightOpacity: 70,
    shadowOpacity: 50
  });
  assert.deepEqual(styles.satin, {
    enabled: true,
    color: "#FFFFFF",
    opacity: 35,
    angle: 45,
    distance: 3,
    size: 5
  });
  assert.deepEqual(styles.gradientOverlay, {
    enabled: true,
    opacity: 80,
    angle: 20,
    scale: 120,
    reverse: true
  });

  // Refusals: unknown style, empty params, wrong field for style, out-of-range size, bad color,
  // camera target, gradient colour stops (UNSUPPORTED, D31), out-of-range new params
  const basePlan = (op: unknown) => ({
    schemaVersion: 1,
    target: { compId: 12, expectRevision: ctx.revision },
    intent: "Bad style",
    assumptions: [],
    operations: [op]
  });
  assert.equal(
    planProblem(basePlan({ op: "setLayerStyle", layer: { id: shape.id }, style: "sheen", size: 4 }))
      ?.code,
    "UNSUPPORTED"
  );
  assert.equal(
    planProblem(basePlan({ op: "setLayerStyle", layer: { id: shape.id }, style: "stroke" }))?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    planProblem(
      basePlan({ op: "setLayerStyle", layer: { id: shape.id }, style: "stroke", angle: 90 })
    )?.code,
    "VALIDATION_FAILED"
  );
  assert.equal(
    planProblem(
      basePlan({
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "stroke",
        size: BATCH_CONTRACT.layerStyles.writable.stroke.bounds.size[1] + 1
      })
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    planProblem(
      basePlan({ op: "setLayerStyle", layer: { id: shape.id }, style: "stroke", color: "red" })
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    validatePlan(
      basePlan({ op: "setLayerStyle", layer: { id: cam.id }, style: "stroke", size: 3 }),
      ctx
    )?.code,
    "UNSUPPORTED"
  );
  // D31: gradientOverlay colour stops are a custom value scripts cannot set.
  assert.equal(
    planProblem(
      basePlan({
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "gradientOverlay",
        colors: [{ pos: 0, color: "#000000" }]
      })
    )?.code,
    "UNSUPPORTED"
  );
  // D31: new params are validated per style and range.
  assert.equal(
    planProblem(
      basePlan({ op: "setLayerStyle", layer: { id: shape.id }, style: "stroke", spread: 10 })
    )?.code,
    "VALIDATION_FAILED"
  );
  assert.equal(
    planProblem(
      basePlan({
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "outerGlow",
        spread: BATCH_CONTRACT.layerStyles.writable.outerGlow.bounds.spread[1] + 1
      })
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    planProblem(
      basePlan({
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "outerGlow",
        noise: -1
      })
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    planProblem(
      basePlan({
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "bevelEmboss",
        depth: BATCH_CONTRACT.layerStyles.writable.bevelEmboss.bounds.depth[1] + 1
      })
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    planProblem(
      basePlan({
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "gradientOverlay",
        scale: BATCH_CONTRACT.layerStyles.writable.gradientOverlay.bounds.scale[0] - 0.5
      })
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    planProblem(
      basePlan({
        op: "setLayerStyle",
        layer: { id: shape.id },
        style: "gradientOverlay",
        reverse: "yes"
      })
    )?.code,
    "INVALID_VALUE"
  );
  // D31 native bounds (AE 26.5), one out-of-range case per changed bound —
  // each refused before the host runs: satin distance 1-250 (not 0-30000),
  // bevelEmboss depth 1-1000 / softness 0-16, gradientOverlay scale 10-150,
  // choke 0-100 on innerShadow/innerGlow.
  const lsBounds = BATCH_CONTRACT.layerStyles.writable;
  const outOfRange: [string, string, Record<string, unknown>][] = [
    ["satin", "distance above max", { distance: lsBounds.satin.bounds.distance[1] + 1 }],
    ["satin", "distance below min", { distance: lsBounds.satin.bounds.distance[0] - 1 }],
    ["bevelEmboss", "depth above max", { depth: lsBounds.bevelEmboss.bounds.depth[1] + 1 }],
    ["bevelEmboss", "depth below min", { depth: lsBounds.bevelEmboss.bounds.depth[0] - 1 }],
    [
      "bevelEmboss",
      "softness above max",
      { softness: lsBounds.bevelEmboss.bounds.softness[1] + 1 }
    ],
    ["gradientOverlay", "scale above max", { scale: lsBounds.gradientOverlay.bounds.scale[1] + 1 }],
    ["gradientOverlay", "scale below min", { scale: lsBounds.gradientOverlay.bounds.scale[0] - 1 }],
    ["innerShadow", "choke above max", { choke: lsBounds.innerShadow.bounds.choke[1] + 1 }],
    ["innerGlow", "choke below min", { choke: lsBounds.innerGlow.bounds.choke[0] - 1 }]
  ];
  for (const [style, label, params] of outOfRange)
    assert.equal(
      planProblem(basePlan({ op: "setLayerStyle", layer: { id: shape.id }, style, ...params }))
        ?.code,
      "INVALID_VALUE",
      label
    );
});

test("ES3 applyLayerStyle restores previous viewer on error and primeLayerStyleCommands sets flag only on success", () => {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `
    var targetComp = app.project.item(1);
    var otherComp = new CompItem();
    otherComp.id = 88;
    otherComp.name = "OtherComp";
    var reopenedOther = 0;
    otherComp.openInViewer = function () { reopenedOther += 1; };
    targetComp.openInViewer = function () {};
    app.project.activeItem = otherComp;
    app.activeViewer = { setActive: function () {} };

    var layer = makeLayer("shape");
    allLayers.push(layer);
    var layerId = layer.id;
    var strokeStyle = { canSetEnabled: false, enabled: false, property: function () { return null; } };
    var stylesGroup = { property: function (mn) { return mn === "frameFX/enabled" ? strokeStyle : null; } };
    var effectNodes = [];
    var parade = {
      get numProperties() { return effectNodes.length; },
      property: function (i) { return effectNodes[i - 1]; }
    };
    var origProp = layer.property;
    layer.property = function (mn) {
      if (mn === "ADBE Layer Styles") return stylesGroup;
      if (mn === "ADBE Effect Parade") return parade;
      return origProp.call(layer, mn);
    };

    var primeAttempts = 0;
    var primeSucceeds = false;
    var styleCmdThrows = true;
    app.findMenuCommandId = function (name) {
      if (name === "Stroke") {
        primeAttempts += 1;
        return primeSucceeds ? 5001 : 0;
      }
      return 0;
    };
    app.executeCommand = function (cmd) {
      if (cmd === 5001) {
        effectNodes.push({
          matchName: "ADBE Stroke",
          remove: function () { effectNodes.pop(); }
        });
        return;
      }
      if (styleCmdThrows) throw new Error("boom");
      strokeStyle.canSetEnabled = true;
      strokeStyle.enabled = true;
    };
    `,
    vm
  );
  const layerId = runInContext("layerId", vm) as number;
  const callApply = (rev: string) =>
    JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({
              schemaVersion: 1,
              requestId: "ls",
              method: "applyBatch",
              params: {
                batch: {
                  schemaVersion: 1,
                  taskId: "t_ls",
                  summary: "style",
                  compId: 12,
                  expectRevision: rev,
                  operations: [
                    {
                      op: "setLayerStyle",
                      layer: { id: layerId },
                      style: "stroke",
                      params: { enabled: true }
                    }
                  ]
                }
              }
            })
          ) +
          ")",
        vm
      ) as string
    ) as { status: string; error?: { code: string } };
  const currentRev = () =>
    JSON.parse(
      runInContext(
        '$.global.AEMotionAgent.execute(JSON.stringify({schemaVersion:1,requestId:"i",method:"inspectComp",params:{compId:12}}))',
        vm
      ) as string
    ).revision as string;

  // First call: prime returns 0 (not primed) and style command throws; previous viewer MUST still reopen.
  const first = callApply(currentRev());
  assert.notEqual(first.status, "ok");
  assert.equal(runInContext("reopenedOther", vm), 1, "previous viewer restored in finally");
  assert.equal(runInContext("primeAttempts", vm), 1);

  // Second call: priming now succeeds and style command succeeds; prime runs again because first failed.
  runInContext("primeSucceeds = true; styleCmdThrows = false;", vm);
  const second = callApply(currentRev());
  assert.equal(second.status, "ok", JSON.stringify(second));
  assert.equal(runInContext("primeAttempts", vm), 2, "priming retried after earlier no-op");
  assert.equal(runInContext("reopenedOther", vm), 2);

  // Third call on a reset style: priming is NOT retried now that it succeeded.
  runInContext("strokeStyle.canSetEnabled = false; strokeStyle.enabled = false;", vm);
  const third = callApply(currentRev());
  assert.equal(third.status, "ok", JSON.stringify(third));
  assert.equal(runInContext("primeAttempts", vm), 2, "primed flag stays true after success");
});

test("ES3 layerDetail reports autoOrient, stretch, timeRemap, pixelAspect and keyed style digests", () => {
  const { call } = runHost(`
    var AutoOrientType = { NO_AUTO_ORIENT: 4212, ALONG_PATH: 4213, CAMERA_OR_POINT_OF_INTEREST: 4214 };
    comp.pixelAspect = 1.5;
    var shape = new ShapeLayer();
    shape.id = 303; shape.index = 1; shape.name = "Styled"; shape.comment = "";
    shape.containingComp = comp; shape.inPoint = 0; shape.outPoint = 4; shape.startTime = 0;
    shape.enabled = true; shape.selected = true; shape.parent = null; shape.locked = false;
    shape.threeDLayer = false;
    shape.autoOrient = AutoOrientType.ALONG_PATH;
    shape.stretch = 150;
    shape.timeRemapEnabled = true;
    var transforms = makeBaseTransforms({});
    var styles = makeStylesGroup();
    styles._styles["outerGlow/enabled"].canSetEnabled = true;
    styles._styles["outerGlow/enabled"].enabled = true;
    // Key the blur (inspected as size); the other props stay static.
    var blur = styles._styles["outerGlow/enabled"].property("outerGlow/blur");
    blur.numKeys = 2;
    blur.keyTime = function (i) { return i === 1 ? 0 : 1; };
    blur.keyValue = function (i) { return i === 1 ? 5 : 25; };
    shape.property = function (name) {
      if (name === "ADBE Transform Group") return transforms;
      if (name === "ADBE Layer Styles") return styles;
      return null;
    };
    layers.push(shape);
    comp.numLayers = 1;
  `);
  const res = call("inspectLayers", { compId: 12, layerIds: [303] });
  assert.equal(res.status, "ok", JSON.stringify(res.error));
  const layer = (res.data as { layers: Record<string, unknown>[] }).layers[0]!;
  assert.equal(layer.autoOrient, "alongPath");
  assert.equal(layer.stretch, 150);
  assert.equal(layer.timeRemap, true);
  const glow = (layer.styles as Record<string, Record<string, unknown>>).outerGlow!;
  // The keyed property carries an animation digest; static props stay plain.
  const animated = glow.animated as Record<string, string>;
  assert.deepEqual(Object.keys(animated), ["size"]);
  assert.match(animated.size!, /^[0-9a-z]+$/);
  assert.equal(glow.color, "#FFFF00");
  assert.equal(glow.opacity, 75);
  // inspectComp carries pixelAspect next to the marker counts.
  const compReply = call("inspectComp", { compId: 12 });
  assert.equal(compReply.status, "ok", JSON.stringify(compReply.error));
  const summary = (compReply.data as { comp: Record<string, unknown> }).comp;
  assert.equal(summary.pixelAspect, 1.5);
  assert.equal(summary.compMarkers, 0);
});
