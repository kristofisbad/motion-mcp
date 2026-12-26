import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, cp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createContext, runInContext } from "node:vm";
import { build } from "esbuild";
import { hostSource } from "../../fixtures/host-source";
const source = readFileSync("tests/host/Plans-SelfTest.jsx", "utf8");
const marker = "/* @COMPILED_PLANS@ */ []";
function fileStub() {
  return { parent: { parent: { parent: { fullName: "C:/fixture" } } } };
}
for (const args of [[], ["--confirm-empty-project"]])
  test(
    "native plan runner requires owner-ready, not project-state confirmation: " + args.join(" "),
    () => {
      const result = spawnSync(process.execPath, ["scripts/ae/run-ae-plans.mjs", ...args], {
        encoding: "utf8"
      });
      assert.notEqual(result.status, 0);
      assert.match(
        result.stderr,
        /Once the owner says ready, pass --owner-ready; do not ask again/
      );
      assert.equal(result.stdout, "");
    }
  );
test("fixture preparation uses the real compiler and writes only ignored trusted data, with no AE dispatch", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "ae-plan-fixtures-"));
  try {
    await mkdir(resolve(directory, "tests/host"), { recursive: true });
    await mkdir(resolve(directory, ".local/stage-2"), { recursive: true });
    await cp("tests/host/Plans-SelfTest.jsx", resolve(directory, "tests/host/Plans-SelfTest.jsx"));
    await cp(
      "tests/host/Resources-SelfTest.jsx",
      resolve(directory, "tests/host/Resources-SelfTest.jsx")
    );
    await cp(
      "tests/host/Geometry-SelfTest.jsx",
      resolve(directory, "tests/host/Geometry-SelfTest.jsx")
    );
    await cp(
      "tests/host/Timing-SelfTest.jsx",
      resolve(directory, "tests/host/Timing-SelfTest.jsx")
    );
    await cp(
      "tests/host/Duplicate-SelfTest.jsx",
      resolve(directory, "tests/host/Duplicate-SelfTest.jsx")
    );
    await cp(
      "tests/host/VectorStyle-SelfTest.jsx",
      resolve(directory, "tests/host/VectorStyle-SelfTest.jsx")
    );
    await cp(
      "tests/host/Composition-SelfTest.jsx",
      resolve(directory, "tests/host/Composition-SelfTest.jsx")
    );
    await cp(
      "tests/host/Retime-SelfTest.jsx",
      resolve(directory, "tests/host/Retime-SelfTest.jsx")
    );
    await cp(
      "tests/host/Effects-SelfTest.jsx",
      resolve(directory, "tests/host/Effects-SelfTest.jsx")
    );
    await cp(
      "tests/host/Switches-SelfTest.jsx",
      resolve(directory, "tests/host/Switches-SelfTest.jsx")
    );
    await cp(
      "tests/host/ShapeText-SelfTest.jsx",
      resolve(directory, "tests/host/ShapeText-SelfTest.jsx")
    );
    await cp(
      "tests/host/SceneEffects-SelfTest.jsx",
      resolve(directory, "tests/host/SceneEffects-SelfTest.jsx")
    );
    await cp(
      "tests/host/LayerInfo-SelfTest.jsx",
      resolve(directory, "tests/host/LayerInfo-SelfTest.jsx")
    );
    await cp(
      "tests/host/LayerStyles-SelfTest.jsx",
      resolve(directory, "tests/host/LayerStyles-SelfTest.jsx")
    );
    await cp(
      "tests/host/MeasureAnchorParent-SelfTest.jsx",
      resolve(directory, "tests/host/MeasureAnchorParent-SelfTest.jsx")
    );
    await cp(
      "tests/host/CopyAnimationEffects-SelfTest.jsx",
      resolve(directory, "tests/host/CopyAnimationEffects-SelfTest.jsx")
    );
    await cp(
      "tests/host/ExpressionsPresets-SelfTest.jsx",
      resolve(directory, "tests/host/ExpressionsPresets-SelfTest.jsx")
    );
    await cp(
      "tests/host/RenderPreview-SelfTest.jsx",
      resolve(directory, "tests/host/RenderPreview-SelfTest.jsx")
    );
    await cp(
      "tests/host/FieldReport2-SelfTest.jsx",
      resolve(directory, "tests/host/FieldReport2-SelfTest.jsx")
    );
    await cp(
      "tests/host/MotionChecks-SelfTest.jsx",
      resolve(directory, "tests/host/MotionChecks-SelfTest.jsx")
    );
    await cp(
      "tests/host/MotionStyle-SelfTest.jsx",
      resolve(directory, "tests/host/MotionStyle-SelfTest.jsx")
    );
    await cp(
      "tests/host/Fixes010-SelfTest.jsx",
      resolve(directory, "tests/host/Fixes010-SelfTest.jsx")
    );
    await cp(
      "tests/host/DuplicateComp-SelfTest.jsx",
      resolve(directory, "tests/host/DuplicateComp-SelfTest.jsx")
    );
    await cp(
      "tests/host/ProjectCheck-SelfTest.jsx",
      resolve(directory, "tests/host/ProjectCheck-SelfTest.jsx")
    );
    await cp(
      "tests/host/RecolorFitFont-SelfTest.jsx",
      resolve(directory, "tests/host/RecolorFitFont-SelfTest.jsx")
    );
    await cp(
      "tests/host/CreateImageLike-SelfTest.jsx",
      resolve(directory, "tests/host/CreateImageLike-SelfTest.jsx")
    );
    await cp(
      "tests/host/PlaceComp-SelfTest.jsx",
      resolve(directory, "tests/host/PlaceComp-SelfTest.jsx")
    );
    await cp(
      "tests/host/LayerSwitches-SelfTest.jsx",
      resolve(directory, "tests/host/LayerSwitches-SelfTest.jsx")
    );
    await cp("tests/host/Masks-SelfTest.jsx", resolve(directory, "tests/host/Masks-SelfTest.jsx"));
    await cp("tests/host/Align-SelfTest.jsx", resolve(directory, "tests/host/Align-SelfTest.jsx"));
    await cp(
      "tests/host/ProjectHousekeeping-SelfTest.jsx",
      resolve(directory, "tests/host/ProjectHousekeeping-SelfTest.jsx")
    );
    await cp(
      "tests/host/CompSettings-SelfTest.jsx",
      resolve(directory, "tests/host/CompSettings-SelfTest.jsx")
    );
    await cp(
      "tests/host/ShapeModifiers-SelfTest.jsx",
      resolve(directory, "tests/host/ShapeModifiers-SelfTest.jsx")
    );
    await cp(
      "tests/host/TransformControl-SelfTest.jsx",
      resolve(directory, "tests/host/TransformControl-SelfTest.jsx")
    );
    await cp(
      "tests/host/ThreeDLayers-SelfTest.jsx",
      resolve(directory, "tests/host/ThreeDLayers-SelfTest.jsx")
    );
    await cp(
      "tests/host/CamerasLights-SelfTest.jsx",
      resolve(directory, "tests/host/CamerasLights-SelfTest.jsx")
    );
    await cp(
      "tests/host/TextAnimators-SelfTest.jsx",
      resolve(directory, "tests/host/TextAnimators-SelfTest.jsx")
    );
    await cp(
      "tests/host/TimeOps-SelfTest.jsx",
      resolve(directory, "tests/host/TimeOps-SelfTest.jsx")
    );
    await cp(
      "tests/host/DashKeys-SelfTest.jsx",
      resolve(directory, "tests/host/DashKeys-SelfTest.jsx")
    );
    await cp(
      "tests/host/Import-SelfTest.jsx",
      resolve(directory, "tests/host/Import-SelfTest.jsx")
    );
    await cp(
      "tests/host/ConvertShapes-SelfTest.jsx",
      resolve(directory, "tests/host/ConvertShapes-SelfTest.jsx")
    );
    await cp(
      "tests/host/ShapeGeometry-SelfTest.jsx",
      resolve(directory, "tests/host/ShapeGeometry-SelfTest.jsx")
    );
    await cp(
      "tests/host/Gradients-SelfTest.jsx",
      resolve(directory, "tests/host/Gradients-SelfTest.jsx")
    );
    await mkdir(resolve(directory, "dist/ae-panel/jsx"), { recursive: true });
    await writeFile(resolve(directory, "dist/ae-panel/jsx/host.jsx"), hostSource());
    await build({
      entryPoints: [resolve("scripts/ae/compile-ae-plans.ts")],
      bundle: true,
      platform: "node",
      target: "node22",
      format: "cjs",
      outfile: resolve(directory, "prepare.cjs")
    });
    const result = spawnSync(process.execPath, [resolve(directory, "prepare.cjs")], {
      cwd: directory,
      encoding: "utf8"
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /No AE requests sent/);
    const generated = await readFile(
      resolve(directory, ".local/stage-2/CompiledPlans-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!generated.includes(marker));
    assert.match(generated, /"name":"parentMove"/);
    assert.match(generated, /"name":"textEdits"/);
    assert.match(generated, /"name":"customEase"/);
    assert.match(generated, /"op":"setTextStyle"/);
    assert.match(generated, /"op":"setOrder"/);
    assert.match(generated, /"interpolation":"bezier"/);
    assert.match(generated, /"taskId":"p_[a-f0-9]{32}"/);
    const resources = await readFile(
      resolve(directory, ".local/stage-2/CompiledResources-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!resources.includes("/* @RESOURCE_PLANS@ */ []"));
    assert.match(resources, /"name":"nativeResources"/);
    assert.match(resources, /"name":"solidBounds"/);
    assert.match(resources, /"name":"resourcePartial"/);
    assert.match(resources, /"op":"createNull"/);
    assert.match(resources, /"op":"createSolid"/);
    const faultHost = await readFile(
      resolve(directory, ".local/stage-2/ResourceFaultHost.jsx"),
      "utf8"
    );
    assert.match(faultHost, /if \(i === 1\) throw/);
    assert.equal(faultHost.split("Fixed resource fixture failure").length, 2);
    const geometry = await readFile(
      resolve(directory, ".local/stage-2/CompiledGeometry-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!geometry.includes("/* @GEOMETRY_PLANS@ */ []"));
    assert.match(geometry, /"name":"editableGeometry"/);
    assert.match(geometry, /"name":"geometryBounds"/);
    assert.match(geometry, /"name":"geometryPartial"/);
    assert.match(geometry, /"shape":"polygon"/);
    assert.match(geometry, /"shape":"path"/);
    const geometryFault = await readFile(
      resolve(directory, ".local/stage-2/GeometryFaultHost.jsx"),
      "utf8"
    );
    assert.equal(geometryFault.split("Fixed geometry fixture failure").length, 2);
    const timing = await readFile(
      resolve(directory, ".local/stage-2/CompiledTiming-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!timing.includes("/* @TIMING_PLANS@ */ []"));
    assert.match(timing, /"name":"timedMotion"/);
    assert.match(timing, /"name":"timingIntervals"/);
    assert.match(timing, /"name":"timingPartial"/);
    assert.match(timing, /"op":"setTiming"/);
    const timingFault = await readFile(
      resolve(directory, ".local/stage-2/TimingFaultHost.jsx"),
      "utf8"
    );
    assert.equal(timingFault.split("Fixed timing fixture failure").length, 2);
    assert.match(timingFault, /if \(i === 2\) throw/);
    const duplicate = await readFile(
      resolve(directory, ".local/stage-2/CompiledDuplicate-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!duplicate.includes("/* @DUPLICATE_PLANS@ */ []"));
    for (const name of ["duplicateMotion", "duplicateResources", "duplicatePartial"])
      assert.ok(duplicate.includes('"name":"' + name + '"'));
    assert.match(duplicate, /"op":"duplicate"/);
    const duplicateFault = await readFile(
      resolve(directory, ".local/stage-2/DuplicateFaultHost.jsx"),
      "utf8"
    );
    assert.equal(duplicateFault.split("Fixed duplicate fixture failure").length, 2);
    assert.match(duplicateFault, /if \(i === 2\) throw/);
    const vectorStyle = await readFile(
      resolve(directory, ".local/stage-2/CompiledVectorStyle-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!vectorStyle.includes("/* @VECTOR_STYLE_PLANS@ */ []"));
    for (const name of ["paintEdits", "paintCopies", "paintPartial"])
      assert.ok(vectorStyle.includes('"name":"' + name + '"'));
    for (const op of ["setFill", "addFill", "setStroke", "addStroke"])
      assert.ok(vectorStyle.includes('"op":"' + op + '"'));
    const vectorFault = await readFile(
      resolve(directory, ".local/stage-2/VectorStyleFaultHost.jsx"),
      "utf8"
    );
    assert.equal(vectorFault.split("Fixed vector style fixture failure").length, 2);
    const composition = await readFile(
      resolve(directory, ".local/stage-2/CompiledComposition-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!composition.includes("/* @COMPOSITION_PLANS@ */ []"));
    for (const name of [
      "compCreation",
      "compBounds",
      "compPartial",
      "precomposeMotion",
      "precomposeNested",
      "precomposePartial"
    ])
      assert.ok(composition.includes('"name":"' + name + '"'));
    assert.match(composition, /"compId":null/);
    assert.match(composition, /"op":"precompose"/);
    const compositionFault = await readFile(
      resolve(directory, ".local/stage-2/CompositionFaultHost.jsx"),
      "utf8"
    );
    assert.equal(compositionFault.split("Fixed composition fixture failure").length, 2);
    assert.match(vectorFault, /if \(i === 2\) throw/);
    const retime = await readFile(
      resolve(directory, ".local/stage-2/CompiledRetime-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!retime.includes("/* @RETIME_PLANS@ */ []"));
    for (const name of ["offsetLater", "offsetEarlier", "scaleSlower", "scaleMerge"])
      assert.ok(retime.includes('"name":"' + name + '"'));
    assert.match(retime, /"op":"offsetKeys"/);
    assert.match(retime, /"op":"scaleKeyTiming"/);
    const effects = await readFile(
      resolve(directory, ".local/stage-2/CompiledEffects-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!effects.includes("/* @EFFECT_PLANS@ */ []"));
    for (const name of ["effectEdits", "effectLinks"])
      assert.ok(effects.includes('"name":"' + name + '"'));
    assert.match(effects, /"effect":"ADBE Glo2"/);
    const switches = await readFile(
      resolve(directory, ".local/stage-2/CompiledSwitches-SelfTest.jsx"),
      "utf8"
    );
    for (const marker of ["SWITCH_PLANS", "BLEND_MODES", "MATTE_TYPES"])
      assert.ok(!switches.includes("/* @" + marker + "@ */"));
    assert.match(switches, /"name":"layerSwitches"/);
    assert.match(switches, /"op":"setTrackMatte"/);
    assert.match(switches, /"silhouetteAlpha":"SILHOUETE_ALPHA"/);
    const shapeText = await readFile(
      resolve(directory, ".local/stage-2/CompiledShapeText-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!shapeText.includes("/* @SHAPE_TEXT_PLANS@ */ []"));
    assert.match(shapeText, /"name":"shapeText"/);
    assert.match(shapeText, /"op":"setRoundness"/);
    assert.match(shapeText, /"op":"addTrimPaths"/);
    const sceneEffects = await readFile(
      resolve(directory, ".local/stage-2/CompiledSceneEffects-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!sceneEffects.includes("/* @SCENE_EFFECTS_PLANS@ */ []"));
    assert.match(sceneEffects, /"name":"sceneEffects"/);
    assert.match(sceneEffects, /"effect":"ADBE Displacement Map"/);
    assert.match(sceneEffects, /"effect":"APC Colorama"/);
    const copyFx = await readFile(
      resolve(directory, ".local/stage-2/CompiledCopyAnimationEffects-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!copyFx.includes("/* @COPY_ANIMATION_EFFECTS_PLANS@ */ []"));
    assert.match(copyFx, /"op":"copyAnimation"/);
    assert.match(copyFx, /"op":"copyEffects"/);
    assert.match(copyFx, /"ADBE Gaussian Blur 2"/);
    const previewHarness = await readFile(
      resolve(directory, ".local/stage-2/CompiledRenderPreview-SelfTest.jsx"),
      "utf8"
    );
    assert.match(previewHarness, /renderPreview/);
    const expressions = await readFile(
      resolve(directory, ".local/stage-2/CompiledExpressionsPresets-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!expressions.includes("/* @EXPRESSIONS_PRESETS_PLANS@ */ []"));
    assert.match(expressions, /"op":"setExpression"/);
    assert.match(expressions, /"op":"applyPreset"/);
    assert.match(expressions, /"file":"generated:[0-9a-f]{26}"/);
    const imgLike = await readFile(
      resolve(directory, ".local/stage-2/CompiledCreateImageLike-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!imgLike.includes("/* @CREATE_IMAGE_LIKE_PLANS@ */ []"));
    assert.match(imgLike, /"op":"createImage"/);
    const compSettings = await readFile(
      resolve(directory, ".local/stage-2/CompiledCompSettings-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!compSettings.includes("/* @COMP_SETTINGS_PLANS@ */ []"));
    assert.match(compSettings, /"name":"compSettingsMixed"/);
    assert.match(compSettings, /"name":"compSettingsTimingAlone"/);
    assert.match(compSettings, /"op":"setCompSettings"/);
    assert.match(imgLike, /"like":\{"compId":12/);
    const timeOps = await readFile(
      resolve(directory, ".local/stage-2/CompiledTimeOps-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!timeOps.includes("/* @TIME_OPS_PLANS@ */ []"));
    assert.match(timeOps, /"name":"timeRemapKeys"/);
    assert.match(timeOps, /"op":"setTimeRemap"/);
    assert.match(timeOps, /"op":"freezeFrame"/);
    assert.match(timeOps, /"op":"setTimeStretch"/);
    assert.match(timeOps, /"moveAttributes":false/);
    const dashKeys = await readFile(
      resolve(directory, ".local/stage-2/CompiledDashKeys-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!dashKeys.includes("/* @DASH_SPEC@ */ {}"));
    assert.match(dashKeys, /"ADBE Vector Stroke Dashes"/);
    assert.match(dashKeys, /"ADBE Vector Stroke Offset"/);
    assert.match(dashKeys, /keyBudget = 60,/);
    const importHarness = await readFile(
      resolve(directory, ".local/stage-2/CompiledImport-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!importHarness.includes("/* @IMPORT_PLANS@ */ []"));
    assert.match(importHarness, /"name":"importAndPlace"/);
    assert.match(importHarness, /"op":"importFile"/);
    assert.match(importHarness, /"op":"placeItem"/);
    assert.match(importHarness, /"op":"replaceSource"/);
    assert.match(importHarness, /"op":"replaceFootage"/);
    const convertShapes = await readFile(
      resolve(directory, ".local/stage-2/CompiledConvertShapes-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!convertShapes.includes("/* @CONVERT_SHAPES_SPEC@ */ {}"));
    assert.match(convertShapes, /"Create Shapes from Text"/);
    assert.match(convertShapes, /"Create Shapes from Vector Layer"/);
    assert.match(convertShapes, /"svg"/);
    const shapeGeometry = await readFile(
      resolve(directory, ".local/stage-2/CompiledShapeGeometry-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!shapeGeometry.includes("/* @SHAPE_GEOMETRY_PLANS@ */ []"));
    assert.match(shapeGeometry, /"name":"starAndContours"/);
    assert.match(shapeGeometry, /"op":"setShapeGeometry"/);
    const gradients = await readFile(
      resolve(directory, ".local/stage-2/CompiledGradients-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!gradients.includes("/* @GRADIENT_PLANS@ */ []"));
    assert.match(gradients, /"name":"gradientFillAndStroke"/);
    assert.match(gradients, /"op":"addGradientFill"/);
    assert.match(gradients, /"op":"addGradientStroke"/);
    const projectHousekeeping = await readFile(
      resolve(directory, ".local/stage-2/CompiledProjectHousekeeping-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!projectHousekeeping.includes("/* @PROJECT_HOUSEKEEPING_PLANS@ */ []"));
    assert.match(projectHousekeeping, /"op":"createFolder"/);
    assert.match(projectHousekeeping, /"op":"moveItems"/);
    assert.match(projectHousekeeping, /"op":"renameItem"/);
    const shapeModifiers = await readFile(
      resolve(directory, ".local/stage-2/CompiledShapeModifiers-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!shapeModifiers.includes("/* @SHAPE_MODIFIER_PLANS@ */ []"));
    assert.ok(!shapeModifiers.includes("/* @SHAPE_MODIFIER_SPECS@ */ {}"));
    assert.match(shapeModifiers, /"name":"shapeModifiersMixed"/);
    assert.match(shapeModifiers, /"op":"addShapeModifier"/);
    assert.match(shapeModifiers, /"matchName":"ADBE Vector Filter - Repeater"/);
    const transformControl = await readFile(
      resolve(directory, ".local/stage-2/CompiledTransformControl-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!transformControl.includes("/* @TRANSFORM_CONTROL_PLANS@ */ []"));
    for (const name of [
      "keyframesReplace",
      "keyEaseInPlace",
      "spatialKeys",
      "separateDimensions",
      "joinDimensions",
      "autoOrientAlongPath",
      "effectKeysCustom"
    ])
      assert.ok(transformControl.includes('"name":"' + name + '"'), name);
    assert.match(transformControl, /"op":"setKeyEase"/);
    assert.match(transformControl, /"op":"setSeparateDimensions"/);
    assert.match(transformControl, /"op":"setAutoOrient"/);
    assert.match(transformControl, /"replace":true/);
    assert.match(transformControl, /"spatial":"bezier"/);
    const threeD = await readFile(
      resolve(directory, ".local/stage-2/CompiledThreeDLayers-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!threeD.includes("/* @THREE_D_PLANS@ */ []"));
    for (const name of ["threeDStatic", "threeDKeys", "threeDTransform", "threeDFlip"])
      assert.ok(threeD.includes('"name":"' + name + '"'), name);
    assert.match(threeD, /"value":\[300,200,-450\]/);
    const camerasLights = await readFile(
      resolve(directory, ".local/stage-2/CompiledCamerasLights-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!camerasLights.includes("/* @CAMERAS_LIGHTS_PLANS@ */ []"));
    assert.match(camerasLights, /"op":"createCamera"/);
    assert.match(camerasLights, /"op":"createLight"/);
    const textAnimators = await readFile(
      resolve(directory, ".local/stage-2/CompiledTextAnimators-SelfTest.jsx"),
      "utf8"
    );
    assert.ok(!textAnimators.includes("/* @TEXT_ANIMATOR_PLANS@ */ []"));
    assert.ok(!textAnimators.includes("/* @TEXT_ANIMATOR_SPECS@ */ {}"));
    assert.match(textAnimators, /"name":"typewriter"/);
    assert.match(textAnimators, /"name":"wordReveal"/);
    assert.match(textAnimators, /"op":"addTextAnimator"/);
    assert.match(textAnimators, /"op":"setTextKeys"/);
    assert.match(textAnimators, /"op":"setTextRangeStyle"/);
    assert.match(textAnimators, /"op":"removeTextAnimator"/);
    assert.match(textAnimators, /"parade":"ADBE Text Animators"/);
    assert.match(textAnimators, /"ADBE Text Percent Offset"/);
    assert.match(textAnimators, /"unitsByName":\{"percentage":1,"index":2\}/);
    assert.match(textAnimators, /"basedOnByName":\{"characters":1/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
for (const queue of [0, 2])
  test(
    "native plan harness reaches host in a saved/dirty/nonempty project; pending queue=" + queue,
    () => {
      let reports = 0,
        loads = 0;
      const project = {
        revision: 1,
        numItems: 2,
        renderQueue: { numItems: queue },
        item(i: number) {
          return { id: i };
        }
      };
      for (const field of ["file", "dirty"])
        Object.defineProperty(project, field, {
          get() {
            throw new Error("Must not gate on project " + field);
          }
        });
      const context = createContext({
        app: { version: "27.0", project },
        File: fileStub,
        $: {
          fileName: "C:/fixture/tests/host/Plans-SelfTest.jsx",
          evalFile() {
            loads++;
            throw { description: "Controlled pre-fixture stop" };
          },
          global: {
            AE_SELFTEST: {
              report(pass: boolean, summary: string) {
                assert.equal(pass, false);
                assert.match(summary, /^\d+ passed, \d+ failed; AE 27\.0$/);
                reports++;
              }
            }
          }
        }
      });
      runInContext(
        source.replace(
          marker,
          JSON.stringify(Array.from({ length: 7 }, () => ({ name: "fixture" })))
        ),
        context
      );
      assert.equal(loads, 1);
      assert.equal(reports, 1);
      assert.equal(project.numItems, 2);
      assert.equal(project.renderQueue.numItems, queue);
    }
  );
for (const corrupt of [false, true])
  test(
    "native plan failure cleanup removes only its exact scratch marker; corrupted=" + corrupt,
    () => {
      const original = { id: 1, comment: "Owner artwork" },
        items: object[] = [original];
      let removed = 0,
        depth = 0,
        reports = 0;
      const project = {
        get numItems() {
          return items.length;
        },
        revision: 1,
        renderQueue: { numItems: 0 },
        item(i: number) {
          return items[i - 1];
        },
        items: {
          addComp() {
            const comp = {
              id: 99,
              comment: "",
              width: 1920,
              height: 1080,
              frameRate: 30,
              duration: 2,
              remove() {
                assert.equal(depth, 1);
                assert.notEqual(comp, original);
                items.splice(items.indexOf(comp), 1);
                removed++;
              }
            };
            items.push(comp);
            return comp;
          }
        }
      };
      const priorHost = {
        execute() {
          const scratch = items[1] as { comment: string };
          if (corrupt) scratch.comment = "Foreign marker";
          return '{"status":"error"}';
        }
      };
      const global = {
        AEMotionAgent: priorHost,
        AE_SELFTEST: {
          report(pass: boolean, summary: string) {
            assert.equal(pass, false);
            assert.match(summary, /^\d+ passed, \d+ failed; AE 27\.0$/);
            reports++;
          }
        }
      };
      const context = createContext({
        CompItem: function () {},
        app: {
          version: "27.0",
          project,
          beginUndoGroup() {
            depth++;
          },
          endUndoGroup() {
            depth--;
          }
        },
        File: fileStub,
        $: { fileName: "C:/fixture/tests/host/Plans-SelfTest.jsx", evalFile() {}, global }
      });
      runInContext(
        source.replace(
          marker,
          JSON.stringify(Array.from({ length: 7 }, () => ({ name: "fixture", batch: {} })))
        ),
        context
      );
      assert.equal(reports, 1);
      assert.equal(removed, corrupt ? 0 : 1);
      assert.equal(depth, 0);
      assert.equal(items[0], original);
      assert.equal(original.comment, "Owner artwork");
      assert.equal(global.AEMotionAgent, priorHost);
    }
  );
