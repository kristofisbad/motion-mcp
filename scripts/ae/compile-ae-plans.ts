// Trusted test-fixture generation, never an AI/raw-script interface. Only the
// compiler's whitelisted batch DATA is inserted into the maintained ES3 harness.
import { readFileSync, writeFileSync } from "node:fs";
import { BATCH_CONTRACT, type EditPlan } from "@motion-mcp/contracts";
import { compilePlan, compileScene, setExpressionsOverride } from "@motion-mcp/core";
import {
  editingPlans,
  duplicatePlans,
  geometryPlans,
  handwrittenPlans,
  planContext,
  resourcePlans,
  timingPlans,
  retimePlans,
  threeDContext,
  threeDFlipPlan,
  threeDPlans,
  camerasLightsContext,
  camerasLightsExpressionPlan,
  camerasLightsPlans,
  transformControlPlans,
  vectorStylePlans,
  effectPlans,
  maskPlans,
  alignPlans,
  layerSwitchPlans,
  layerSwitchesItemPlans,
  compSettingsPlans,
  shapeModifierPlans,
  shapeGeometryPlans,
  gradientPlans,
  textAnimatorPlans,
  timeOpsPlans,
  shapeTextPlans,
  compositionPlans,
  projectContext,
  projectPlans,
  projectHousekeepingPlans,
  importPlans
} from "../../tests/fixtures/plans";
const context = planContext();
context.layers = [];
context.comp.layerCount = 0;
const fixtures = Object.entries({ ...handwrittenPlans(context), ...editingPlans(context) }).map(
  ([name, plan]) => ({
    name,
    batch: compilePlan(plan, context).batch
  })
);
const source = readFileSync("tests/host/Plans-SelfTest.jsx", "utf8"),
  marker = "/* @COMPILED_PLANS@ */ []";
if (source.split(marker).length !== 2)
  throw new Error("Expected exactly one compiled fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledPlans-SelfTest.jsx",
  source.replace(marker, () => JSON.stringify(fixtures)),
  "utf8"
);
const resources = Object.entries(resourcePlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const resourceSource = readFileSync("tests/host/Resources-SelfTest.jsx", "utf8"),
  resourceMarker = "/* @RESOURCE_PLANS@ */ []";
if (resourceSource.split(resourceMarker).length !== 2)
  throw new Error("Expected exactly one resource fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledResources-SelfTest.jsx",
  resourceSource.replace(resourceMarker, () => JSON.stringify(resources)),
  "utf8"
);
const geometries = Object.entries(geometryPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const geometrySource = readFileSync("tests/host/Geometry-SelfTest.jsx", "utf8"),
  geometryMarker = "/* @GEOMETRY_PLANS@ */ []";
if (geometrySource.split(geometryMarker).length !== 2)
  throw new Error("Expected exactly one geometry fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledGeometry-SelfTest.jsx",
  geometrySource.replace(geometryMarker, () => JSON.stringify(geometries)),
  "utf8"
);
const timings = Object.entries(timingPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const timingSource = readFileSync("tests/host/Timing-SelfTest.jsx", "utf8"),
  timingMarker = "/* @TIMING_PLANS@ */ []";
if (timingSource.split(timingMarker).length !== 2)
  throw new Error("Expected one timing fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledTiming-SelfTest.jsx",
  timingSource.replace(timingMarker, () => JSON.stringify(timings)),
  "utf8"
);
const duplicates = Object.entries(duplicatePlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const duplicateSource = readFileSync("tests/host/Duplicate-SelfTest.jsx", "utf8"),
  duplicateMarker = "/* @DUPLICATE_PLANS@ */ []";
if (duplicateSource.split(duplicateMarker).length !== 2)
  throw new Error("Expected one duplicate fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledDuplicate-SelfTest.jsx",
  duplicateSource.replace(duplicateMarker, () => JSON.stringify(duplicates)),
  "utf8"
);
const vectorStyles = Object.entries(vectorStylePlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const vectorSource = readFileSync("tests/host/VectorStyle-SelfTest.jsx", "utf8"),
  vectorMarker = "/* @VECTOR_STYLE_PLANS@ */ []";
if (vectorSource.split(vectorMarker).length !== 2)
  throw new Error("Expected one vector style fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledVectorStyle-SelfTest.jsx",
  vectorSource.replace(vectorMarker, () => JSON.stringify(vectorStyles)),
  "utf8"
);
// Stage 9b effect operations on created layers.
const effects = Object.entries(effectPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const effectSource = readFileSync("tests/host/Effects-SelfTest.jsx", "utf8"),
  effectMarker = "/* @EFFECT_PLANS@ */ []";
if (effectSource.split(effectMarker).length !== 2)
  throw new Error("Expected one effect fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledEffects-SelfTest.jsx",
  effectSource.replace(effectMarker, () => JSON.stringify(effects)),
  "utf8"
);
// Stage 9b-4 layer switches on created layers.
const switches = Object.entries(layerSwitchPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const switchSource = readFileSync("tests/host/Switches-SelfTest.jsx", "utf8"),
  switchMarker = "/* @SWITCH_PLANS@ */ []";
if (switchSource.split(switchMarker).length !== 2)
  throw new Error("Expected one layer switch fixture marker.");
for (const marker of ["/* @BLEND_MODES@ */ {}", "/* @MATTE_TYPES@ */ {}"])
  if (switchSource.split(marker).length !== 2)
    throw new Error("Expected one layer switch fixture marker: " + marker);
writeFileSync(
  ".local/stage-2/CompiledSwitches-SelfTest.jsx",
  switchSource
    .replace(switchMarker, () => JSON.stringify(switches))
    .replace("/* @BLEND_MODES@ */ {}", () => JSON.stringify(BATCH_CONTRACT.blendModes))
    .replace("/* @MATTE_TYPES@ */ {}", () => JSON.stringify(BATCH_CONTRACT.matteTypes)),
  "utf8"
);
// Stage 14-1 shape and text features on created layers.
const shapeTexts = Object.entries(shapeTextPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const shapeTextSource = readFileSync("tests/host/ShapeText-SelfTest.jsx", "utf8"),
  shapeTextMarker = "/* @SHAPE_TEXT_PLANS@ */ []";
if (shapeTextSource.split(shapeTextMarker).length !== 2)
  throw new Error("Expected one shape-text fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledShapeText-SelfTest.jsx",
  shapeTextSource.replace(shapeTextMarker, () => JSON.stringify(shapeTexts)),
  "utf8"
);
// Stage 14-2 scene effects: compiled SceneSpec + hidden map & Colorama adjustment follow-up.
const sceneEffectsContext = planContext();
const compiledSceneFx = compileScene(
  {
    schemaVersion: 1,
    comp: { name: "SceneEffects", size: [1920, 1080], frameRate: 30, durationFrames: 90 },
    elements: [
      {
        id: "bg",
        type: "solid",
        effects: [
          {
            effect: "ADBE Ramp",
            params: { "Start Color": "#0E0F14", "End Color": "#1B2848" }
          }
        ]
      },
      {
        id: "map",
        type: "solid",
        effects: [
          {
            effect: "ADBE Ramp",
            params: { "Start Color": "#000000", "End Color": "#FFFFFF" }
          }
        ]
      },
      {
        id: "title",
        type: "text",
        text: "WAVE",
        size: 120,
        font: "ArialMT",
        effects: [
          {
            effect: "ADBE Glo2",
            params: { "Glow Radius": 24 },
            keys: {
              "Glow Intensity": [
                { frame: 0, value: 0, ease: "linear" },
                { frame: 15, value: 1.2, ease: "easeOut" }
              ]
            }
          },
          {
            effect: "ADBE Displacement Map",
            params: { "Displacement Map Layer": "map", "Max Horizontal Displacement": 24 }
          }
        ]
      }
    ],
    animations: []
  },
  ["ArialMT"]
);
const sceneFxFollowup: EditPlan = {
  schemaVersion: 1,
  target: { compId: sceneEffectsContext.comp.id, expectRevision: sceneEffectsContext.revision },
  intent: "Hide map and add Colorama adjustment layer",
  assumptions: [],
  operations: [
    { op: "setLayerEnabled", layer: { id: 431 }, enabled: false },
    { op: "createAdjustment", ref: "grade", name: "Colorama Grade" },
    {
      op: "addEffect",
      layer: { ref: "grade" },
      effect: "APC Colorama",
      effectRef: "cycle",
      params: {
        "Get Phase From": "Intensity",
        "Use Preset Palette": "Hue Cycle",
        "Blend With Original": 25
      }
    },
    {
      op: "setEffectKeys",
      layer: { ref: "grade" },
      effect: { ref: "cycle" },
      param: "Phase Shift",
      keys: [
        { frame: 0, value: 0, ease: "linear" },
        { frame: 45, value: 360, ease: "linear" }
      ]
    }
  ]
};
const sceneEffects = [
  {
    name: "sceneEffects",
    batch: compilePlan(
      {
        schemaVersion: 1,
        target: { compId: context.comp.id, expectRevision: context.revision },
        intent: "Scene effects",
        assumptions: [],
        operations: compiledSceneFx.operations
      },
      context
    ).batch
  },
  {
    name: "sceneEffectsFollowup",
    batch: compilePlan(sceneFxFollowup, sceneEffectsContext).batch
  }
];
const sceneEffectsSource = readFileSync("tests/host/SceneEffects-SelfTest.jsx", "utf8"),
  sceneEffectsMarker = "/* @SCENE_EFFECTS_PLANS@ */ []";
if (sceneEffectsSource.split(sceneEffectsMarker).length !== 2)
  throw new Error("Expected one scene-effects fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledSceneEffects-SelfTest.jsx",
  sceneEffectsSource.replace(sceneEffectsMarker, () => JSON.stringify(sceneEffects)),
  "utf8"
);
// Project-scoped comp creation first, then comp-scoped precompose fixtures.
const compositions = [
  ...Object.entries(projectPlans(projectContext())).map(([name, plan]) => ({
    name,
    batch: compilePlan(plan, projectContext()).batch
  })),
  ...Object.entries(compositionPlans(context)).map(([name, plan]) => ({
    name,
    batch: compilePlan(plan, context).batch
  }))
];
const compositionSource = readFileSync("tests/host/Composition-SelfTest.jsx", "utf8"),
  compositionMarker = "/* @COMPOSITION_PLANS@ */ []";
if (compositionSource.split(compositionMarker).length !== 2)
  throw new Error("Expected one composition fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledComposition-SelfTest.jsx",
  compositionSource.replace(compositionMarker, () => JSON.stringify(compositions)),
  "utf8"
);
// Retiming targets an inspected layer, so it compiles against the default
// fixture context; the harness rebinds layer 431 to its native scratch layer.
const retimeContext = planContext();
const retimes = Object.entries(retimePlans(retimeContext)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, retimeContext).batch
}));
const retimeSource = readFileSync("tests/host/Retime-SelfTest.jsx", "utf8"),
  retimeMarker = "/* @RETIME_PLANS@ */ []";
if (retimeSource.split(retimeMarker).length !== 2)
  throw new Error("Expected one retime fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledRetime-SelfTest.jsx",
  retimeSource.replace(retimeMarker, () => JSON.stringify(retimes)),
  "utf8"
);
// 3D layers: geometry-free edits and [x, y, z] Position on a layer inspected as 3D.
const threeDFixture = threeDContext();
const threeDBatches = Object.entries(threeDPlans(threeDFixture)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, threeDFixture).batch
}));
const flipFixture = planContext();
threeDBatches.push({
  name: "threeDFlip",
  batch: compilePlan(threeDFlipPlan(flipFixture), flipFixture).batch
});
const threeDSource = readFileSync("tests/host/ThreeDLayers-SelfTest.jsx", "utf8"),
  threeDMarker = "/* @THREE_D_PLANS@ */ []";
if (threeDSource.split(threeDMarker).length !== 2)
  throw new Error("Expected one 3D layer fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledThreeDLayers-SelfTest.jsx",
  threeDSource.replace(threeDMarker, () => JSON.stringify(threeDBatches)),
  "utf8"
);
// Cameras, lights and lens/light/material options: created refs plus two
// inspected layers (an existing spot light, an existing 2D solid) the harness
// rebinds to its native scratch layers.
const camerasLightsFixture = camerasLightsContext();
const camerasLightsBatches = Object.entries(camerasLightsPlans(camerasLightsFixture)).map(
  ([name, plan]) => ({
    name,
    batch: compilePlan(plan, camerasLightsFixture).batch
  })
);
// The expression plan compiles with the server-side expressions gate open,
// like the ExpressionsPresets fixtures; the host enforces its own guards.
setExpressionsOverride(true);
camerasLightsBatches.push({
  name: "lightIntensityExpression",
  batch: compilePlan(camerasLightsExpressionPlan(camerasLightsFixture), camerasLightsFixture).batch
});
setExpressionsOverride(false);
const camerasLightsSource = readFileSync("tests/host/CamerasLights-SelfTest.jsx", "utf8"),
  camerasLightsMarker = "/* @CAMERAS_LIGHTS_PLANS@ */ []";
if (camerasLightsSource.split(camerasLightsMarker).length !== 2)
  throw new Error("Expected one cameras/lights fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledCamerasLights-SelfTest.jsx",
  camerasLightsSource.replace(camerasLightsMarker, () => JSON.stringify(camerasLightsBatches)),
  "utf8"
);
// Stage 17 item 4 (D27): transform control targets inspected layer 431, so it
// compiles against the default fixture context; the harness rebinds the ID.
const transformContext = planContext();
const transforms = Object.entries(transformControlPlans(transformContext)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, transformContext).batch
}));
const transformSource = readFileSync("tests/host/TransformControl-SelfTest.jsx", "utf8"),
  transformMarker = "/* @TRANSFORM_CONTROL_PLANS@ */ []";
if (transformSource.split(transformMarker).length !== 2)
  throw new Error("Expected one transform control fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledTransformControl-SelfTest.jsx",
  transformSource.replace(transformMarker, () => JSON.stringify(transforms)),
  "utf8"
);
const host = readFileSync("dist/ae-panel/jsx/host.jsx", "utf8"),
  faultMarker = "/* @HOST_TEST_OPERATION_BOUNDARY@ */";
if (host.split(faultMarker).length !== 2) throw new Error("Expected one native fault boundary.");
writeFileSync(
  ".local/stage-2/ResourceFaultHost.jsx",
  host.replace(
    faultMarker,
    faultMarker + '\nif (i === 1) throw {description: "Fixed resource fixture failure"};'
  ),
  "utf8"
);
writeFileSync(
  ".local/stage-2/GeometryFaultHost.jsx",
  host.replace(
    faultMarker,
    faultMarker + '\nif (i === 1) throw {description: "Fixed geometry fixture failure"};'
  ),
  "utf8"
);
writeFileSync(
  ".local/stage-2/TimingFaultHost.jsx",
  host.replace(
    faultMarker,
    faultMarker + '\nif (i === 2) throw {description: "Fixed timing fixture failure"};'
  ),
  "utf8"
);
writeFileSync(
  ".local/stage-2/DuplicateFaultHost.jsx",
  host.replace(
    faultMarker,
    faultMarker + '\nif (i === 2) throw {description: "Fixed duplicate fixture failure"};'
  ),
  "utf8"
);
writeFileSync(
  ".local/stage-2/VectorStyleFaultHost.jsx",
  host.replace(
    faultMarker,
    faultMarker + '\nif (i === 2) throw {description: "Fixed vector style fixture failure"};'
  ),
  "utf8"
);
writeFileSync(
  ".local/stage-2/CompositionFaultHost.jsx",
  host.replace(
    faultMarker,
    faultMarker + '\nif (i === 2) throw {description: "Fixed composition fixture failure"};'
  ),
  "utf8"
);
const batchAPlan: EditPlan = {
  schemaVersion: 1,
  target: { compId: context.comp.id, expectRevision: context.revision },
  intent: "Layer info: guide layer and self gradient wipe",
  assumptions: [],
  operations: [
    {
      op: "createSolid",
      ref: "card",
      name: "Guide Card",
      size: [800, 600],
      fill: "#336699",
      position: [960, 540]
    },
    { op: "setGuideLayer", layer: { ref: "card" }, guide: true },
    {
      op: "addEffect",
      layer: { ref: "card" },
      effect: "ADBE Gradient Wipe",
      params: {
        "Transition Completion": 0.25,
        "Transition Softness": 0.1,
        "Gradient Layer": { self: true }
      }
    }
  ]
};
const batchAFixtures = [{ name: "batchA", batch: compilePlan(batchAPlan, context).batch }];
const batchASource = readFileSync("tests/host/LayerInfo-SelfTest.jsx", "utf8"),
  batchAMarker = "/* @BATCH_A_PLANS@ */ []";
if (batchASource.split(batchAMarker).length !== 2)
  throw new Error("Expected one LayerInfo fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledLayerInfo-SelfTest.jsx",
  batchASource.replace(batchAMarker, () => JSON.stringify(batchAFixtures)),
  "utf8"
);
const layerStylesPlan: EditPlan = {
  schemaVersion: 1,
  target: { compId: context.comp.id, expectRevision: context.revision },
  intent: "Layer styles: stroke, color overlay, drop shadow and eased effect keys",
  assumptions: [],
  operations: [
    {
      op: "createShape",
      ref: "card",
      name: "Style Card",
      shape: "rect",
      size: [400, 200],
      fill: "#336699",
      position: [960, 540]
    },
    {
      op: "addEffect",
      layer: { ref: "card" },
      effect: "ADBE Gaussian Blur 2",
      effectRef: "blur"
    },
    {
      op: "setEffectKeys",
      layer: { ref: "card" },
      effect: { ref: "blur" },
      param: "ADBE Gaussian Blur 2-0001",
      keys: [
        { frame: 0, value: 0, ease: "easeOut" },
        { frame: 30, value: 20, ease: "easeIn" }
      ]
    },
    {
      op: "setLayerStyle",
      layer: { ref: "card" },
      style: "stroke",
      size: 4,
      color: "#FF0000",
      position: "inside",
      opacity: 80
    },
    {
      op: "setLayerStyle",
      layer: { ref: "card" },
      style: "colorOverlay",
      color: "#00FF00",
      opacity: 40
    },
    {
      op: "setLayerStyle",
      layer: { ref: "card" },
      style: "dropShadow",
      color: "#000000",
      opacity: 60,
      angle: 120,
      distance: 10,
      size: 12
    }
  ]
};
const layerStylesFixtures = [
  { name: "layerStyles", batch: compilePlan(layerStylesPlan, context).batch }
];
const layerStylesSource = readFileSync("tests/host/LayerStyles-SelfTest.jsx", "utf8"),
  layerStylesMarker = "/* @LAYER_STYLES_PLANS@ */ []";
if (layerStylesSource.split(layerStylesMarker).length !== 2)
  throw new Error("Expected one LayerStyles fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledLayerStyles-SelfTest.jsx",
  layerStylesSource.replace(layerStylesMarker, () => JSON.stringify(layerStylesFixtures)),
  "utf8"
);
const measureAnchorParentPlan: EditPlan = {
  schemaVersion: 1,
  target: { compId: context.comp.id, expectRevision: context.revision },
  intent: "Measure, centerAnchor and setParent fixture setup",
  assumptions: [],
  operations: [
    {
      op: "createShape",
      ref: "gp",
      name: "Grandparent",
      shape: "rect",
      size: [200, 100],
      fill: "#334455",
      position: [500, 400]
    },
    { op: "setProperty", layer: { ref: "gp" }, property: "scale", value: [50, 50] },
    { op: "setProperty", layer: { ref: "gp" }, property: "rotation", value: 90 },
    {
      op: "createShape",
      ref: "mid",
      name: "MidParent",
      shape: "rect",
      size: [100, 100],
      fill: "#445566",
      position: [100, 0]
    },
    { op: "setProperty", layer: { ref: "mid" }, property: "scale", value: [200, 200] },
    { op: "setProperty", layer: { ref: "mid" }, property: "rotation", value: -90 },
    { op: "setParent", layer: { ref: "mid" }, parent: { ref: "gp" }, keep: "values" },
    {
      op: "createShape",
      ref: "leaf",
      name: "Leaf",
      shape: "rect",
      size: [40, 20],
      fill: "#556677",
      position: [20, 30]
    },
    { op: "setProperty", layer: { ref: "leaf" }, property: "anchorPoint", value: [-10, 0] },
    { op: "setParent", layer: { ref: "leaf" }, parent: { ref: "mid" }, keep: "values" },
    {
      op: "createText",
      ref: "textStatic",
      name: "StaticText",
      text: "HELLO",
      style: { font: context.fonts[0]!, size: 80, fill: "#FFFFFF" },
      position: [600, 300]
    },
    { op: "setProperty", layer: { ref: "textStatic" }, property: "scale", value: [50, 50] },
    { op: "setProperty", layer: { ref: "textStatic" }, property: "rotation", value: 90 },
    {
      op: "createText",
      ref: "textKeyed",
      name: "KeyedText",
      text: "MOTION",
      style: { font: context.fonts[0]!, size: 70, fill: "#FFFFFF" },
      position: [400, 600]
    },
    {
      op: "setKeyframes",
      layer: { ref: "textKeyed" },
      property: "position",
      keys: [
        { frame: 0, value: [400, 600], ease: "linear" },
        { frame: 15, value: [700, 750], ease: "easeOut" }
      ]
    },
    {
      op: "createShape",
      ref: "shapeKeyed",
      name: "KeyedShape",
      shape: "rect",
      size: [160, 80],
      fill: "#22AA66",
      position: [300, 800]
    },
    { op: "setProperty", layer: { ref: "shapeKeyed" }, property: "anchorPoint", value: [-40, -20] },
    {
      op: "setKeyframes",
      layer: { ref: "shapeKeyed" },
      property: "position",
      keys: [
        { frame: 0, value: [300, 800], ease: "linear" },
        { frame: 15, value: [600, 850], ease: "easeIn" }
      ]
    },
    {
      op: "createShape",
      ref: "parentBox",
      name: "ParentBox",
      shape: "rect",
      size: [100, 100],
      fill: "#111111",
      position: [900, 500]
    },
    {
      op: "createShape",
      ref: "childWorld",
      name: "ChildWorld",
      shape: "rect",
      size: [60, 60],
      fill: "#222222",
      position: [400, 300]
    },
    {
      op: "createShape",
      ref: "childValues",
      name: "ChildValues",
      shape: "rect",
      size: [60, 60],
      fill: "#333333",
      position: [400, 300]
    }
  ]
};
const measureAnchorParentFixtures = [
  { name: "measureAnchorParent", batch: compilePlan(measureAnchorParentPlan, context).batch }
];
const mapSource = readFileSync("tests/host/MeasureAnchorParent-SelfTest.jsx", "utf8"),
  mapMarker = "/* @MEASURE_ANCHOR_PARENT_PLANS@ */ []";
if (mapSource.split(mapMarker).length !== 2)
  throw new Error("Expected one MeasureAnchorParent fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledMeasureAnchorParent-SelfTest.jsx",
  mapSource.replace(mapMarker, () => JSON.stringify(measureAnchorParentFixtures)),
  "utf8"
);
const copyProjCtx = projectContext();
const copyAnimationEffectsPlan: EditPlan = {
  schemaVersion: 1,
  target: { project: true, expectRevision: copyProjCtx.revision },
  intent: "Copy restaurant-1 animation and effects across comps",
  assumptions: [],
  operations: [
    {
      op: "copyAnimation",
      from: { compId: 1001, id: 2001 },
      to: { comps: [1001, 1002], match: "restaurant-*" },
      properties: ["ADBE Transform Group", "ADBE Root Vectors Group"],
      timing: true
    },
    {
      op: "copyEffects",
      from: { compId: 1001, id: 2001 },
      to: { comps: [1001, 1002], match: "restaurant-*" },
      effects: ["Gaussian Blur", "ADBE Displacement Map"],
      keys: true,
      replace: true
    }
  ]
};
const copyAnimationEffectsFixtures = [
  {
    name: "copyAnimationEffects",
    batch: compilePlan(copyAnimationEffectsPlan, copyProjCtx).batch
  }
];
const copySource = readFileSync("tests/host/CopyAnimationEffects-SelfTest.jsx", "utf8"),
  copyMarker = "/* @COPY_ANIMATION_EFFECTS_PLANS@ */ []";
if (copySource.split(copyMarker).length !== 2)
  throw new Error("Expected one CopyAnimationEffects fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledCopyAnimationEffects-SelfTest.jsx",
  copySource.replace(copyMarker, () => JSON.stringify(copyAnimationEffectsFixtures)),
  "utf8"
);
// Expressions, presets and the Colorama Output Cycle (D15/D16). The expressions
// setting is a server-side gate, so the harness batches are compiled with it on;
// the host enforces its own guards regardless of the setting.
const exprContext = planContext();
const exprLayer = exprContext.layers[0]!;
const exprPlan = (operations: EditPlan["operations"], plan = exprContext): EditPlan => ({
  schemaVersion: 1,
  target: { compId: plan.comp.id, expectRevision: plan.revision },
  intent: "Expressions and presets harness",
  assumptions: [],
  operations
});
const removeContext = planContext();
for (const property of removeContext.layers[0]!.properties)
  if (property.path[1] === "ADBE Rotate Z") property.expressionEnabled = true;
removeContext.layers[0]!.effects = {
  complete: true,
  items: [
    {
      matchName: "ADBE Slider Control",
      params: [{ matchName: "ADBE Slider Control-0001", keyed: false, expressionEnabled: true }]
    }
  ]
};
// One mask on the harness layer, with or without expressions on its values.
function maskContext(driven: boolean): ReturnType<typeof planContext> {
  const plan = planContext();
  const value = { keyed: false, expressionEnabled: driven };
  plan.layers[0]!.maskItems = {
    complete: true,
    items: [
      {
        index: 1,
        name: "Mask 1",
        mode: "add",
        inverted: false,
        path: { vertices: 3, closed: true, ...value },
        feather: { value: [0, 0], ...value },
        opacity: { value: 100, ...value },
        expansion: { value: 0, ...value }
      }
    ]
  };
  return plan;
}
const freeMaskContext = maskContext(false);
const drivenMaskContext = maskContext(true);
const badMaskFixture = (name: string, property: string, expression: string) => ({
  name,
  batch: compilePlan(
    exprPlan(
      [
        {
          op: "setExpression",
          layer: { id: exprLayer.id },
          mask: { index: 1 },
          property,
          expression
        }
      ],
      freeMaskContext
    ),
    freeMaskContext
  ).batch
});
const harnessCycle = [
  { pos: 0, color: "#FF0000" },
  { pos: 0.5, color: "#00FF00" },
  { pos: 1, color: "#0000FF" }
];
setExpressionsOverride(true);
function withExpressionsOff<T>(run: () => T): T {
  setExpressionsOverride(false);
  try {
    return run();
  } finally {
    setExpressionsOverride(true);
  }
}
const expressionsPresetsFixtures = [
  {
    name: "expressions",
    batch: compilePlan(
      exprPlan([
        {
          op: "createShape",
          ref: "dot",
          name: "Dot",
          shape: "rect",
          size: [100, 100],
          fill: "#3366CC",
          position: [960, 540]
        },
        {
          op: "addEffect",
          layer: { ref: "dot" },
          effect: "ADBE Slider Control",
          effectRef: "radius",
          name: "Radius"
        },
        {
          op: "setExpression",
          layer: { ref: "dot" },
          effect: { ref: "radius" },
          property: "Slider",
          expression: "Math.sin(time * 2) * 50"
        },
        {
          op: "setExpression",
          layer: { ref: "dot" },
          property: "rotation",
          expression: 'effect("Radius")("Slider") * 2'
        }
      ]),
      exprContext
    ).batch
  },
  {
    name: "badExpression",
    batch: compilePlan(
      exprPlan([
        {
          op: "setExpression",
          layer: { id: exprLayer.id },
          property: "opacity",
          expression: "nope("
        }
      ]),
      exprContext
    ).batch
  },
  {
    name: "removeExpressions",
    batch: compilePlan(
      exprPlan(
        [
          {
            op: "setExpression",
            layer: { id: exprLayer.id },
            property: "rotation",
            expression: null
          },
          {
            op: "setExpression",
            layer: { id: exprLayer.id },
            effect: { index: 1, matchName: "ADBE Slider Control" },
            property: "Slider",
            expression: null
          }
        ],
        removeContext
      ),
      removeContext
    ).batch
  },
  {
    name: "maskExpressions",
    batch: compilePlan(
      exprPlan([
        {
          op: "createShape",
          ref: "masked",
          name: "Masked",
          shape: "rect",
          size: [400, 400],
          fill: "#3366CC",
          position: [960, 540]
        },
        {
          op: "addMask",
          layer: { ref: "masked" },
          ref: "m",
          mask: { shape: { rect: { x: 0, y: 0, width: 100, height: 100 } } }
        },
        {
          op: "setExpression",
          layer: { ref: "masked" },
          mask: { ref: "m" },
          property: "path",
          expression: "createPath([[0, 0], [100 + time * 100, 0], [100, 100]], [], [], true)"
        },
        {
          op: "setExpression",
          layer: { ref: "masked" },
          mask: { ref: "m" },
          property: "feather",
          expression: "[time * 10, time * 20]"
        },
        {
          op: "setExpression",
          layer: { ref: "masked" },
          mask: { ref: "m" },
          property: "opacity",
          expression: "time * 50"
        },
        {
          op: "setExpression",
          layer: { ref: "masked" },
          mask: { ref: "m" },
          property: "expansion",
          expression: "time * 4"
        }
      ]),
      exprContext
    ).batch
  },
  // The wrong result type, then a syntax error.
  badMaskFixture("maskWrongType", "path", "5"),
  badMaskFixture("maskBadSyntax", "opacity", "nope("),
  {
    name: "removeMaskExpressions",
    batch: compilePlan(
      exprPlan(
        BATCH_CONTRACT.masks.keyProperties.map((property) => ({
          op: "setExpression" as const,
          layer: { id: exprLayer.id },
          mask: { index: 1 },
          property,
          expression: null
        })),
        drivenMaskContext
      ),
      drivenMaskContext
    ).batch
  },
  {
    name: "applyPreset",
    // Compiled with expressions off: the preset's expressions must be removed.
    batch: withExpressionsOff(() =>
      compilePlan(
        exprPlan([
          {
            op: "applyPreset",
            layer: { id: exprLayer.id },
            file: "C:\\Program Files\\Adobe\\Presets\\Synthetics\\CD Back.ffx"
          }
        ]),
        exprContext
      )
    ).batch
  },
  {
    name: "colorama",
    cycle: harnessCycle,
    batch: compilePlan(
      exprPlan([
        {
          op: "createSolid",
          ref: "grad",
          name: "Gradient",
          size: [1920, 1080],
          fill: "#808080",
          position: [960, 540]
        },
        {
          op: "addEffect",
          layer: { ref: "grad" },
          effect: "ADBE Ramp",
          params: {
            "Start of Ramp": [0, 540],
            "End of Ramp": [1920, 540],
            "Start Color": "#000000",
            "End Color": "#FFFFFF"
          }
        },
        {
          op: "addEffect",
          layer: { ref: "grad" },
          effect: "Colorama",
          effectRef: "cycle",
          name: "Cycle",
          params: { "Phase Shift": 0, "Cycle Repetitions": 1, "Get Phase From": "Intensity" },
          outputCycle: harnessCycle
        }
      ]),
      exprContext
    ).batch
  }
];
setExpressionsOverride(false);
const exprSource = readFileSync("tests/host/ExpressionsPresets-SelfTest.jsx", "utf8"),
  exprMarker = "/* @EXPRESSIONS_PRESETS_PLANS@ */ []";
if (exprSource.split(exprMarker).length !== 2)
  throw new Error("Expected one ExpressionsPresets fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledExpressionsPresets-SelfTest.jsx",
  exprSource.replace(exprMarker, () => JSON.stringify(expressionsPresetsFixtures)),
  "utf8"
);
// These drive the host directly (no compiled plan): copy them beside the others.
for (const name of [
  "RenderPreview",
  "FieldReport2",
  "MotionChecks",
  "MotionStyle",
  "Fixes010",
  "DuplicateComp",
  "ProjectCheck"
])
  writeFileSync(
    ".local/stage-2/Compiled" + name + "-SelfTest.jsx",
    readFileSync("tests/host/" + name + "-SelfTest.jsx", "utf8"),
    "utf8"
  );
const rfCompContext = planContext();
rfCompContext.fonts = ["ArialMT", "Verdana"];
const rfText1 = rfCompContext.layers.find((layer) => layer.type === "text")!;
const rfText2 = structuredClone(rfText1);
rfText2.id = rfText1.id + 100;
rfCompContext.layers.push(rfText2);
rfCompContext.comp.layerCount = rfCompContext.layers.length;
const rfProjContext = projectContext();
const recolorFitFixtures = [
  {
    name: "addStyle",
    batch: compilePlan(
      {
        schemaVersion: 1,
        target: { compId: 12, expectRevision: rfCompContext.revision },
        intent: "Add stroke style for recolor test",
        assumptions: [],
        operations: [
          {
            op: "setLayerStyle",
            layer: { id: rfText1.id },
            style: "stroke",
            enabled: true,
            size: 3,
            color: "#DA3743",
            position: "outside",
            opacity: 100
          }
        ]
      },
      rfCompContext
    ).batch
  },
  {
    name: "recolorProject",
    batch: compilePlan(
      {
        schemaVersion: 1,
        target: { project: true, expectRevision: rfProjContext.revision },
        intent: "Recolor across comps",
        assumptions: [],
        operations: [
          {
            op: "recolor",
            map: { "#da3743": "#1e6bff" },
            comps: [12, 20, 30],
            skipComps: [30]
          }
        ]
      },
      rfProjContext
    ).batch
  },
  {
    name: "fitFontRespace",
    batch: compilePlan(
      {
        schemaVersion: 1,
        target: { compId: 12, expectRevision: rfCompContext.revision },
        intent: "Fit font and respace",
        assumptions: [],
        operations: [
          {
            op: "fitFont",
            layers: [{ id: rfText1.id }, { id: rfText2.id }],
            font: "Verdana",
            keep: "width",
            respace: true,
            frame: 0
          }
        ]
      },
      rfCompContext
    ).batch
  }
];
const rfSource = readFileSync("tests/host/RecolorFitFont-SelfTest.jsx", "utf8"),
  rfMarker = "/* @RECOLOR_FIT_FONT_PLANS@ */ []";
if (rfSource.split(rfMarker).length !== 2)
  throw new Error("Expected one RecolorFitFont fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledRecolorFitFont-SelfTest.jsx",
  rfSource.replace(rfMarker, () => JSON.stringify(recolorFitFixtures)),
  "utf8"
);
const imgLikeCompCtx = planContext();
const imgLikeSolidId = imgLikeCompCtx.layers[0]!.id;
const imgLikeProjCtx = projectContext();
const createImageLikeFixtures = [
  {
    name: "compLike",
    batch: compilePlan(
      {
        schemaVersion: 1,
        target: { compId: 12, expectRevision: imgLikeCompCtx.revision },
        intent: "Import image matching layer",
        assumptions: [],
        operations: [
          {
            op: "createImage",
            ref: "depthA",
            name: "DepthA",
            file: "C:\\temp\\placeholder.png",
            like: { id: imgLikeSolidId }
          }
        ]
      },
      imgLikeCompCtx
    ).batch
  },
  {
    name: "projectLike",
    batch: compilePlan(
      {
        schemaVersion: 1,
        target: { project: true, expectRevision: imgLikeProjCtx.revision },
        intent: "Import image matching layer across comps",
        assumptions: [],
        operations: [
          {
            op: "createImage",
            ref: "depthB",
            name: "DepthB",
            file: "C:\\temp\\placeholder.png",
            like: { compId: 12, id: imgLikeSolidId }
          }
        ]
      },
      imgLikeProjCtx
    ).batch
  }
];
const imgLikeSource = readFileSync("tests/host/CreateImageLike-SelfTest.jsx", "utf8"),
  imgLikeMarker = "/* @CREATE_IMAGE_LIKE_PLANS@ */ []";
if (imgLikeSource.split(imgLikeMarker).length !== 2)
  throw new Error("Expected one CreateImageLike fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledCreateImageLike-SelfTest.jsx",
  imgLikeSource.replace(imgLikeMarker, () => JSON.stringify(createImageLikeFixtures)),
  "utf8"
);
const placeCompCtx = planContext();
const placeCompAnchorId = placeCompCtx.layers[0]!.id;
const placeCompFixtures = [
  {
    name: "placeDefaultsAndOptions",
    batch: compilePlan(
      {
        schemaVersion: 1,
        target: { compId: 12, expectRevision: placeCompCtx.revision },
        intent: "Place comp with defaults and explicit options",
        assumptions: [],
        operations: [
          { op: "placeComp", ref: "def", comp: 99 },
          {
            op: "placeComp",
            ref: "opt",
            comp: 99,
            name: "Custom Screen",
            position: [400, 300],
            startFrame: 15,
            above: { id: placeCompAnchorId }
          },
          { op: "setProperty", layer: { ref: "def" }, property: "opacity", value: 75 }
        ]
      },
      placeCompCtx
    ).batch
  },
  {
    name: "placeSingle",
    batch: compilePlan(
      {
        schemaVersion: 1,
        target: { compId: 12, expectRevision: placeCompCtx.revision },
        intent: "Place single comp",
        assumptions: [],
        operations: [{ op: "placeComp", ref: "single", comp: 99 }]
      },
      placeCompCtx
    ).batch
  }
];
const placeCompSource = readFileSync("tests/host/PlaceComp-SelfTest.jsx", "utf8"),
  placeCompMarker = "/* @PLACE_COMP_PLANS@ */ []";
if (placeCompSource.split(placeCompMarker).length !== 2)
  throw new Error("Expected one PlaceComp fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledPlaceComp-SelfTest.jsx",
  placeCompSource.replace(placeCompMarker, () => JSON.stringify(placeCompFixtures)),
  "utf8"
);
const layerSwitchesItem = Object.entries(layerSwitchesItemPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const layerSwitchesSource = readFileSync("tests/host/LayerSwitches-SelfTest.jsx", "utf8"),
  layerSwitchesMarker = "/* @LAYER_SWITCHES_PLANS@ */ []",
  layerQualitiesMarker = "/* @LAYER_QUALITIES@ */ {}";
if (
  layerSwitchesSource.split(layerSwitchesMarker).length !== 2 ||
  layerSwitchesSource.split(layerQualitiesMarker).length !== 2
)
  throw new Error("Expected LayerSwitches fixture markers.");
writeFileSync(
  ".local/stage-2/CompiledLayerSwitches-SelfTest.jsx",
  layerSwitchesSource
    .replace(layerSwitchesMarker, () => JSON.stringify(layerSwitchesItem))
    .replace(layerQualitiesMarker, () => JSON.stringify(BATCH_CONTRACT.layerQualities)),
  "utf8"
);
const maskFixtures = Object.entries(maskPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const maskSource = readFileSync("tests/host/Masks-SelfTest.jsx", "utf8"),
  maskMarker = "/* @MASK_PLANS@ */ []";
if (maskSource.split(maskMarker).length !== 2)
  throw new Error("Expected one Masks fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledMasks-SelfTest.jsx",
  maskSource.replace(maskMarker, () => JSON.stringify(maskFixtures)),
  "utf8"
);
const alignFixtures = Object.entries(alignPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const alignSource = readFileSync("tests/host/Align-SelfTest.jsx", "utf8"),
  alignMarker = "/* @ALIGN_PLANS@ */ []";
if (alignSource.split(alignMarker).length !== 2)
  throw new Error("Expected one Align fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledAlign-SelfTest.jsx",
  alignSource.replace(alignMarker, () => JSON.stringify(alignFixtures)),
  "utf8"
);
const projectHousekeepingFixtures = Object.entries(projectHousekeepingPlans(projectContext())).map(
  ([name, plan]) => ({
    name,
    batch: compilePlan(plan, projectContext()).batch
  })
);
const projectHousekeepingSource = readFileSync(
    "tests/host/ProjectHousekeeping-SelfTest.jsx",
    "utf8"
  ),
  projectHousekeepingMarker = "/* @PROJECT_HOUSEKEEPING_PLANS@ */ []";
if (projectHousekeepingSource.split(projectHousekeepingMarker).length !== 2)
  throw new Error("Expected one ProjectHousekeeping fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledProjectHousekeeping-SelfTest.jsx",
  projectHousekeepingSource.replace(projectHousekeepingMarker, () =>
    JSON.stringify(projectHousekeepingFixtures)
  ),
  "utf8"
);
const compSettingsFixtures = Object.entries(compSettingsPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const compSettingsSource = readFileSync("tests/host/CompSettings-SelfTest.jsx", "utf8"),
  compSettingsMarker = "/* @COMP_SETTINGS_PLANS@ */ []";
if (compSettingsSource.split(compSettingsMarker).length !== 2)
  throw new Error("Expected one CompSettings fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledCompSettings-SelfTest.jsx",
  compSettingsSource.replace(compSettingsMarker, () => JSON.stringify(compSettingsFixtures)),
  "utf8"
);
// Stage 17 item 7 (D29): compiled shape modifier plans plus the one contract
// table the harness asserts native matchNames and defaults against.
const shapeModifierFixtures = Object.entries(shapeModifierPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const shapeModifierSource = readFileSync("tests/host/ShapeModifiers-SelfTest.jsx", "utf8"),
  shapeModifierMarker = "/* @SHAPE_MODIFIER_PLANS@ */ []",
  shapeModifierSpecsMarker = "/* @SHAPE_MODIFIER_SPECS@ */ {}";
if (shapeModifierSource.split(shapeModifierMarker).length !== 2)
  throw new Error("Expected one ShapeModifiers fixture marker.");
if (shapeModifierSource.split(shapeModifierSpecsMarker).length !== 2)
  throw new Error("Expected one ShapeModifiers spec marker.");
writeFileSync(
  ".local/stage-2/CompiledShapeModifiers-SelfTest.jsx",
  shapeModifierSource
    .replace(shapeModifierMarker, () => JSON.stringify(shapeModifierFixtures))
    .replace(shapeModifierSpecsMarker, () => JSON.stringify(BATCH_CONTRACT.shapeModifiers.types)),
  "utf8"
);
// Stage 17 item 5 (D28): compiled text animator plans plus the contract table
// the harness asserts native matchNames and enum numbers against.
const textAnimatorFixtures = Object.entries(textAnimatorPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
// Expression selectors need the owner's switch on while compiling. The time-only
// text is read back as a value; the per-word one uses the selector's own names.
setExpressionsOverride(true);
textAnimatorFixtures.push({
  name: "expressionSelector",
  batch: compilePlan(
    exprPlan(
      [
        {
          op: "createText",
          ref: "wave",
          name: "Expression wave",
          text: "ONE TWO THREE",
          style: { font: context.fonts[0]!, size: 120, fill: "#FFFFFF" },
          position: [960, 540]
        },
        {
          op: "addTextAnimator",
          layer: { ref: "wave" },
          name: "Timed",
          properties: { opacity: 0 },
          selector: { expression: "time * 50" }
        },
        {
          op: "addTextAnimator",
          layer: { ref: "wave" },
          name: "Per word",
          properties: { position: [0, -200] },
          selector: {
            expression: "selectorValue * (textIndex == 1 ? 1 : 0) * (textTotal > 0 ? 1 : 0)",
            basedOn: "words"
          }
        }
      ],
      context
    ),
    context
  ).batch
});
setExpressionsOverride(false);
const textAnimatorSource = readFileSync("tests/host/TextAnimators-SelfTest.jsx", "utf8"),
  textAnimatorMarker = "/* @TEXT_ANIMATOR_PLANS@ */ []",
  textAnimatorSpecsMarker = "/* @TEXT_ANIMATOR_SPECS@ */ {}";
if (textAnimatorSource.split(textAnimatorMarker).length !== 2)
  throw new Error("Expected one TextAnimators fixture marker.");
if (textAnimatorSource.split(textAnimatorSpecsMarker).length !== 2)
  throw new Error("Expected one TextAnimators spec marker.");
writeFileSync(
  ".local/stage-2/CompiledTextAnimators-SelfTest.jsx",
  textAnimatorSource
    .replace(textAnimatorMarker, () => JSON.stringify(textAnimatorFixtures))
    .replace(textAnimatorSpecsMarker, () =>
      JSON.stringify({
        textAnimators: BATCH_CONTRACT.textAnimators,
        textDocumentPath: BATCH_CONTRACT.textDocumentPath
      })
    ),
  "utf8"
);
const timeOpsFixtures = Object.entries(timeOpsPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const timeOpsSource = readFileSync("tests/host/TimeOps-SelfTest.jsx", "utf8"),
  timeOpsMarker = "/* @TIME_OPS_PLANS@ */ []";
if (timeOpsSource.split(timeOpsMarker).length !== 2)
  throw new Error("Expected one TimeOps fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledTimeOps-SelfTest.jsx",
  timeOpsSource.replace(timeOpsMarker, () => JSON.stringify(timeOpsFixtures)),
  "utf8"
);
// Stage 17 (D20 extension): the dash slot table the keyed-dash harness asserts
// native matchNames, order and the key budget against. Its batches are
// hand-written, so only the contract data is injected.
const dashSource = readFileSync("tests/host/DashKeys-SelfTest.jsx", "utf8"),
  dashSpecMarker = "/* @DASH_SPEC@ */ {}",
  dashBudgetMarker = "/* @DASH_KEY_BUDGET@ */ 60";
if (dashSource.split(dashSpecMarker).length !== 2)
  throw new Error("Expected one DashKeys spec marker.");
if (dashSource.split(dashBudgetMarker).length !== 2)
  throw new Error("Expected one DashKeys key budget marker.");
writeFileSync(
  ".local/stage-2/CompiledDashKeys-SelfTest.jsx",
  dashSource
    .replace(dashSpecMarker, () => JSON.stringify(BATCH_CONTRACT.strokeDashes))
    .replace(dashBudgetMarker, () => String(BATCH_CONTRACT.limits.keys)),
  "utf8"
);
const importFixtureSet = importPlans(projectContext(), context);
const importFixtures = [
  ...Object.entries(importFixtureSet.project).map(([name, plan]) => ({
    name,
    batch: compilePlan(plan, projectContext()).batch
  })),
  ...Object.entries(importFixtureSet.comp).map(([name, plan]) => ({
    name,
    batch: compilePlan(plan, context).batch
  }))
];
const importSource = readFileSync("tests/host/Import-SelfTest.jsx", "utf8"),
  importMarker = "/* @IMPORT_PLANS@ */ []";
if (importSource.split(importMarker).length !== 2)
  throw new Error("Expected one Import fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledImport-SelfTest.jsx",
  importSource.replace(importMarker, () => JSON.stringify(importFixtures)),
  "utf8"
);
// Stage 17 item 15 (D35): the convertToShapes contract table the harness
// asserts the English menu command names and vector extensions against. Its
// batches are hand-written, so only the contract data is injected.
const convertShapesSource = readFileSync("tests/host/ConvertShapes-SelfTest.jsx", "utf8"),
  convertShapesMarker = "/* @CONVERT_SHAPES_SPEC@ */ {}";
if (convertShapesSource.split(convertShapesMarker).length !== 2)
  throw new Error("Expected one ConvertShapes spec marker.");
writeFileSync(
  ".local/stage-2/CompiledConvertShapes-SelfTest.jsx",
  convertShapesSource.replace(convertShapesMarker, () =>
    JSON.stringify(BATCH_CONTRACT.convertToShapes)
  ),
  "utf8"
);
const shapeGeometryFixtures = Object.entries(shapeGeometryPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const shapeGeometrySource = readFileSync("tests/host/ShapeGeometry-SelfTest.jsx", "utf8"),
  shapeGeometryMarker = "/* @SHAPE_GEOMETRY_PLANS@ */ []";
if (shapeGeometrySource.split(shapeGeometryMarker).length !== 2)
  throw new Error("Expected one ShapeGeometry fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledShapeGeometry-SelfTest.jsx",
  shapeGeometrySource.replace(shapeGeometryMarker, () => JSON.stringify(shapeGeometryFixtures)),
  "utf8"
);
const gradientFixtures = Object.entries(gradientPlans(context)).map(([name, plan]) => ({
  name,
  batch: compilePlan(plan, context).batch
}));
const gradientSource = readFileSync("tests/host/Gradients-SelfTest.jsx", "utf8"),
  gradientMarker = "/* @GRADIENT_PLANS@ */ []";
if (gradientSource.split(gradientMarker).length !== 2)
  throw new Error("Expected one Gradients fixture marker.");
writeFileSync(
  ".local/stage-2/CompiledGradients-SelfTest.jsx",
  gradientSource.replace(gradientMarker, () => JSON.stringify(gradientFixtures)),
  "utf8"
);
process.stdout.write(
  "Prepared seven baseline, three resource, three geometry, three timing, three duplication, three vector style, two effect, six composition, two comp-settings, text animator and five time-op compiler fixtures. No AE requests sent.\n"
);
