import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
const resolve = posix.resolve;
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

const runnerSource = readFileSync("scripts/ae/run-ae-plans.mjs", "utf8")
  .replace(/^import .*;\n/gm, "")
  .replace("import.meta.dirname", '"/fixture/scripts/ae"');
const planReport = "PASS CompiledPlans-SelfTest.jsx: 214 passed, 0 failed; AE 27.0\n";
const resourceReport = "PASS CompiledResources-SelfTest.jsx: 90 passed, 0 failed; AE 27.0\n";
const geometryReport = "PASS CompiledGeometry-SelfTest.jsx: 110 passed, 0 failed; AE 27.0\n";
const timingReport = "PASS CompiledTiming-SelfTest.jsx: 125 passed, 0 failed; AE 27.0\n";
const duplicateReport = "PASS CompiledDuplicate-SelfTest.jsx: 90 passed, 0 failed; AE 27.0\n";
const vectorReport = "PASS CompiledVectorStyle-SelfTest.jsx: 80 passed, 0 failed; AE 27.0\n";
const compositionReport = "PASS CompiledComposition-SelfTest.jsx: 90 passed, 0 failed; AE 27.0\n";
const retimeReport = "PASS CompiledRetime-SelfTest.jsx: 1298 passed, 0 failed; AE 27.0\n";
const effectReport = "PASS CompiledEffects-SelfTest.jsx: 40 passed, 0 failed; AE 27.0\n";
const switchReport = "PASS CompiledSwitches-SelfTest.jsx: 60 passed, 0 failed; AE 27.0\n";
const shapeTextReport = "PASS CompiledShapeText-SelfTest.jsx: 80 passed, 0 failed; AE 27.0\n";
const sceneEffectsReport = "PASS CompiledSceneEffects-SelfTest.jsx: 20 passed, 0 failed; AE 27.0\n";
const batchAReport = "PASS CompiledLayerInfo-SelfTest.jsx: 15 passed, 0 failed; AE 27.0\n";
const layerStylesReport = "PASS CompiledLayerStyles-SelfTest.jsx: 25 passed, 0 failed; AE 27.0\n";
const measureAnchorParentReport =
  "PASS CompiledMeasureAnchorParent-SelfTest.jsx: 22 passed, 0 failed; AE 27.0\n";
const copyAnimationEffectsReport =
  "PASS CompiledCopyAnimationEffects-SelfTest.jsx: 36 passed, 0 failed; AE 27.0\n";
const renderPreviewReport =
  "PASS CompiledRenderPreview-SelfTest.jsx: 30 passed, 0 failed; AE 27.0\n";
const expressionsPresetsReport =
  "PASS CompiledExpressionsPresets-SelfTest.jsx: 30 passed, 0 failed; AE 27.0\n";
const recolorFitFontReport =
  "PASS CompiledRecolorFitFont-SelfTest.jsx: 24 passed, 0 failed; AE 27.0\n";
const createImageLikeReport =
  "PASS CompiledCreateImageLike-SelfTest.jsx: 25 passed, 0 failed; AE 27.0\n";
const placeCompReport = "PASS CompiledPlaceComp-SelfTest.jsx: 24 passed, 0 failed; AE 27.0\n";
const layerSwitchesReport =
  "PASS CompiledLayerSwitches-SelfTest.jsx: 40 passed, 0 failed; AE 27.0\n";
const masksReport = "PASS CompiledMasks-SelfTest.jsx: 60 passed, 0 failed; AE 27.0\n";
const alignReport = "PASS CompiledAlign-SelfTest.jsx: 60 passed, 0 failed; AE 27.0\n";
const projectHousekeepingReport =
  "PASS CompiledProjectHousekeeping-SelfTest.jsx: 40 passed, 0 failed; AE 27.0\n";
const compSettingsReport = "PASS CompiledCompSettings-SelfTest.jsx: 40 passed, 0 failed; AE 27.0\n";
const shapeModifiersReport =
  "PASS CompiledShapeModifiers-SelfTest.jsx: 120 passed, 0 failed; AE 27.0\n";
const camerasLightsReport =
  "PASS CompiledCamerasLights-SelfTest.jsx: 40 passed, 0 failed; AE 27.0\n";
const threeDReport = "PASS CompiledThreeDLayers-SelfTest.jsx: 20 passed, 0 failed; AE 27.0\n";
const transformControlReport =
  "PASS CompiledTransformControl-SelfTest.jsx: 40 passed, 0 failed; AE 27.0\n";
const textAnimatorsReport =
  "PASS CompiledTextAnimators-SelfTest.jsx: 140 passed, 0 failed; AE 27.0\n";
const timeOpsReport = "PASS CompiledTimeOps-SelfTest.jsx: 60 passed, 0 failed; AE 27.0\n";
const dashKeysReport = "PASS CompiledDashKeys-SelfTest.jsx: 30 passed, 0 failed; AE 27.0\n";
const importReport = "PASS CompiledImport-SelfTest.jsx: 40 passed, 0 failed; AE 27.0\n";
const convertShapesReport =
  "PASS CompiledConvertShapes-SelfTest.jsx: 20 passed, 0 failed; AE 27.0\n";
const shapeGeometryReport =
  "PASS CompiledShapeGeometry-SelfTest.jsx: 40 passed, 0 failed; AE 27.0\n";
const fieldReport2Report = "PASS CompiledFieldReport2-SelfTest.jsx: 38 passed, 0 failed; AE 27.0\n";
const motionChecksReport = "PASS CompiledMotionChecks-SelfTest.jsx: 30 passed, 0 failed; AE 27.0\n";
const duplicateCompReport =
  "PASS CompiledDuplicateComp-SelfTest.jsx: 26 passed, 0 failed; AE 27.0\n";
const projectCheckReport = "PASS CompiledProjectCheck-SelfTest.jsx: 19 passed, 0 failed; AE 27.0\n";
const fixes010Report = "PASS CompiledFixes010-SelfTest.jsx: 22 passed, 0 failed; AE 27.0\n";
const motionStyleReport = "PASS CompiledMotionStyle-SelfTest.jsx: 26 passed, 0 failed; AE 27.0\n";
const gradientsReport = "PASS CompiledGradients-SelfTest.jsx: 30 passed, 0 failed; AE 27.0\n";
const allReports =
  planReport +
  resourceReport +
  geometryReport +
  timingReport +
  duplicateReport +
  vectorReport +
  compositionReport +
  retimeReport +
  effectReport +
  switchReport +
  shapeTextReport +
  sceneEffectsReport +
  batchAReport +
  layerStylesReport +
  measureAnchorParentReport +
  copyAnimationEffectsReport +
  renderPreviewReport +
  expressionsPresetsReport +
  recolorFitFontReport +
  createImageLikeReport +
  placeCompReport +
  layerSwitchesReport +
  masksReport +
  alignReport +
  projectHousekeepingReport +
  compSettingsReport +
  shapeModifiersReport +
  transformControlReport +
  threeDReport +
  camerasLightsReport +
  textAnimatorsReport +
  timeOpsReport +
  dashKeysReport +
  importReport +
  convertShapesReport +
  shapeGeometryReport +
  gradientsReport +
  fieldReport2Report +
  motionChecksReport +
  motionStyleReport +
  fixes010Report +
  duplicateCompReport +
  projectCheckReport;
for (const [label, output, complete, failed] of [
  ["all complete", allReports, true, false],
  ["only baseline", planReport, false, true],
  ["only resources", resourceReport, false, true],
  ["only geometry", geometryReport, false, true],
  ["only timing", timingReport, false, true],
  ["only duplication", duplicateReport, false, true],
  ["only vector style", vectorReport, false, true],
  ["only composition", compositionReport, false, true],
  ["missing composition", allReports.replace(compositionReport, ""), false, true],
  ["only retime", retimeReport, false, true],
  ["missing retime", allReports.replace(retimeReport, ""), false, true],
  ["only effects", effectReport, false, true],
  ["missing effects", allReports.replace(effectReport, ""), false, true],
  ["only switches", switchReport, false, true],
  ["missing switches", allReports.replace(switchReport, ""), false, true],
  ["only shape text", shapeTextReport, false, true],
  ["missing shape text", allReports.replace(shapeTextReport, ""), false, true],
  [
    "trusted shape text FAIL",
    allReports.replace("PASS CompiledShapeText", "FAIL CompiledShapeText"),
    true,
    true
  ],
  [
    "missing copy animation effects",
    allReports.replace(copyAnimationEffectsReport, ""),
    false,
    true
  ],
  [
    "trusted copy animation effects FAIL",
    allReports.replace("PASS CompiledCopyAnimationEffects", "FAIL CompiledCopyAnimationEffects"),
    true,
    true
  ],
  ["missing render preview", allReports.replace(renderPreviewReport, ""), false, true],
  ["missing expressions presets", allReports.replace(expressionsPresetsReport, ""), false, true],
  ["missing recolor fitFont", allReports.replace(recolorFitFontReport, ""), false, true],
  ["missing createImage like", allReports.replace(createImageLikeReport, ""), false, true],
  [
    "trusted createImage like FAIL",
    allReports.replace("PASS CompiledCreateImageLike", "FAIL CompiledCreateImageLike"),
    true,
    true
  ],
  ["missing placeComp", allReports.replace(placeCompReport, ""), false, true],
  [
    "trusted placeComp FAIL",
    allReports.replace("PASS CompiledPlaceComp", "FAIL CompiledPlaceComp"),
    true,
    true
  ],
  ["missing layerSwitches", allReports.replace(layerSwitchesReport, ""), false, true],
  [
    "trusted layerSwitches FAIL",
    allReports.replace("PASS CompiledLayerSwitches", "FAIL CompiledLayerSwitches"),
    true,
    true
  ],
  ["missing masks", allReports.replace(masksReport, ""), false, true],
  ["missing align", allReports.replace(alignReport, ""), false, true],
  [
    "trusted align FAIL",
    allReports.replace("PASS CompiledAlign", "FAIL CompiledAlign"),
    true,
    true
  ],
  [
    "trusted masks FAIL",
    allReports.replace("PASS CompiledMasks", "FAIL CompiledMasks"),
    true,
    true
  ],
  ["missing projectHousekeeping", allReports.replace(projectHousekeepingReport, ""), false, true],
  [
    "trusted projectHousekeeping FAIL",
    allReports.replace("PASS CompiledProjectHousekeeping", "FAIL CompiledProjectHousekeeping"),
    true,
    true
  ],
  ["missing timeOps", allReports.replace(timeOpsReport, ""), false, true],
  [
    "trusted timeOps FAIL",
    allReports.replace("PASS CompiledTimeOps", "FAIL CompiledTimeOps"),
    true,
    true
  ],
  ["missing import", allReports.replace(importReport, ""), false, true],
  [
    "trusted import FAIL",
    allReports.replace("PASS CompiledImport", "FAIL CompiledImport"),
    true,
    true
  ],
  ["missing compSettings", allReports.replace(compSettingsReport, ""), false, true],
  [
    "trusted compSettings FAIL",
    allReports.replace("PASS CompiledCompSettings", "FAIL CompiledCompSettings"),
    true,
    true
  ],
  ["missing shapeModifiers", allReports.replace(shapeModifiersReport, ""), false, true],
  [
    "trusted shapeModifiers FAIL",
    allReports.replace("PASS CompiledShapeModifiers", "FAIL CompiledShapeModifiers"),
    true,
    true
  ],
  ["missing shapeGeometry", allReports.replace(shapeGeometryReport, ""), false, true],
  [
    "trusted shapeGeometry FAIL",
    allReports.replace("PASS CompiledShapeGeometry", "FAIL CompiledShapeGeometry"),
    true,
    true
  ],
  ["missing field report 2", allReports.replace(fieldReport2Report, ""), false, true],
  ["missing motion checks", allReports.replace(motionChecksReport, ""), false, true],
  ["missing motion style", allReports.replace(motionStyleReport, ""), false, true],
  ["missing 0.10 fixes", allReports.replace(fixes010Report, ""), false, true],
  ["missing projectCheck", allReports.replace(projectCheckReport, ""), false, true],
  ["missing duplicateComp", allReports.replace(duplicateCompReport, ""), false, true],
  ["missing gradients", allReports.replace(gradientsReport, ""), false, true],
  [
    "trusted gradients FAIL",
    allReports.replace("PASS CompiledGradients", "FAIL CompiledGradients"),
    true,
    true
  ],
  ["missing camerasLights", allReports.replace(camerasLightsReport, ""), false, true],
  ["missing threeD", allReports.replace(threeDReport, ""), false, true],
  ["missing transformControl", allReports.replace(transformControlReport, ""), false, true],
  [
    "trusted transformControl FAIL",
    allReports.replace("PASS CompiledTransformControl", "FAIL CompiledTransformControl"),
    true,
    true
  ],
  ["missing textAnimators", allReports.replace(textAnimatorsReport, ""), false, true],
  [
    "trusted textAnimators FAIL",
    allReports.replace("PASS CompiledTextAnimators", "FAIL CompiledTextAnimators"),
    true,
    true
  ],
  [
    "trusted recolor fitFont FAIL",
    allReports.replace("PASS CompiledRecolorFitFont", "FAIL CompiledRecolorFitFont"),
    true,
    true
  ],
  [
    "trusted expressions presets FAIL",
    allReports.replace("PASS CompiledExpressionsPresets", "FAIL CompiledExpressionsPresets"),
    true,
    true
  ],
  [
    "trusted render preview FAIL",
    allReports.replace("PASS CompiledRenderPreview", "FAIL CompiledRenderPreview"),
    true,
    true
  ],
  [
    "trusted effects FAIL",
    allReports.replace("PASS CompiledEffects", "FAIL CompiledEffects"),
    true,
    true
  ],
  [
    "trusted retime FAIL",
    allReports.replace("PASS CompiledRetime", "FAIL CompiledRetime"),
    true,
    true
  ],
  [
    "trusted composition FAIL",
    allReports.replace("PASS CompiledComposition", "FAIL CompiledComposition"),
    true,
    true
  ],
  ["missing vector style", allReports.replace(vectorReport, ""), false, true],
  [
    "trusted vector style FAIL",
    allReports.replace("PASS CompiledVectorStyle", "FAIL CompiledVectorStyle"),
    true,
    true
  ],
  ["missing geometry", allReports.replace(geometryReport, ""), false, true],
  ["missing resources", allReports.replace(resourceReport, ""), false, true],
  ["missing baseline", allReports.replace(planReport, ""), false, true],
  ["missing timing", allReports.replace(timingReport, ""), false, true],
  ["missing duplication", allReports.replace(duplicateReport, ""), false, true],
  [
    "trusted duplication FAIL",
    allReports.replace("PASS CompiledDuplicate", "FAIL CompiledDuplicate"),
    true,
    true
  ],
  [
    "trusted timing FAIL",
    allReports.replace("PASS CompiledTiming", "FAIL CompiledTiming"),
    true,
    true
  ],
  [
    "trusted resource FAIL",
    allReports.replace("PASS CompiledResources", "FAIL CompiledResources"),
    true,
    true
  ],
  [
    "trusted geometry FAIL",
    allReports.replace("PASS CompiledGeometry", "FAIL CompiledGeometry"),
    true,
    true
  ],
  [
    "missing final report on timeout",
    planReport + resourceReport + "Stopping: an AE request may still be running\n",
    false,
    true
  ],
  [
    "uncertainty despite report text",
    allReports + "Stopping: an AE request may still be running\n",
    false,
    true
  ]
] as const)
  test("multi-harness coordinator requires every completion: " + label, async () => {
    let launched = false,
      confirmed = false,
      released = false;
    const writes = new Map<string, string>(),
      dispatched: string[][] = [];
    const owner = Object.freeze({
      requestId: "new-own-id",
      workspace: "/fixture/temp",
      label: "test"
    });
    const context = createContext({
      process: {
        argv: ["node", "runner", "--owner-ready"],
        platform: "linux",
        execPath: "node",
        stdout: { write() {} },
        stderr: { write() {} }
      },
      resolve,
      existsSync(path: string) {
        return path.endsWith(".lock") ? !released : true;
      },
      async mkdir() {},
      async build() {},
      async writeFile(path: string, text: string) {
        writes.set(path, text);
      },
      spawnSync(name: string, args: string[]) {
        if (name === "powershell.exe") return { status: 0, stdout: "[4312]" };
        if (args[0]!.endsWith("compile-fixtures.cjs")) return { status: 0, stdout: "" };
        dispatched.push(args);
        return { status: failed ? 1 : 0, stdout: output, stderr: "" };
      },
      // The running-AE check lives in ae-session.mjs; the coordinator only calls it.
      requireRunningAe: () => ({ year: "2027", pid: 4312 }),
      async withAeSession(_label: string, run: (session: object) => Promise<void>) {
        const session = {
          owner,
          temp: { leaseRoot: "/fixture/temp" },
          markLaunched() {
            launched = true;
          },
          confirmComplete() {
            confirmed = true;
          },
          get canClean() {
            return !launched || confirmed;
          }
        };
        try {
          await run(session);
        } finally {
          released = session.canClean;
        }
      }
    });
    const run = runInContext(
      "(async function () {" + runnerSource + "})()",
      context
    ) as Promise<void>;
    if (failed)
      await assert.rejects(run, complete ? /completed with failures/ : /Shared lease retained/);
    else await run;
    assert.equal(confirmed, complete);
    assert.equal(released, complete);
    assert.equal(launched, true);
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0]!.filter((arg) => arg.endsWith("-SelfTest.jsx")).length, 43);
    assert.deepEqual(JSON.parse(writes.get("/fixture/.local/stage-2/selftest-owner.json")!), owner);
    const review = JSON.parse(writes.get("/fixture/.local/stage-2/native-session.json")!) as {
      knownHostCompletion: boolean;
      leaseReleased: boolean;
    };
    assert.equal(review.knownHostCompletion, complete);
    assert.equal(review.leaseReleased, complete);
  });

const harnessSource = readFileSync("tests/host/Resources-SelfTest.jsx", "utf8");
for (const mode of ["normal", "foreignSource", "externalUse", "foreignFolder"])
  test("resource harness cleanup honors exact identity, metadata and use: " + mode, () => {
    let depth = 0,
      reports = 0,
      removedComp = false,
      removedSource = false,
      removedFolder = false;
    const original = { id: 1, comment: "Owner artwork", parentFolder: { id: 2 } },
      items: object[] = [original];
    class FootageItem {}
    class FolderItem {}
    const folder = Object.assign(new FolderItem(), {
      id: 101,
      comment: "AEMotionAgent:v1 task=fixture",
      parentFolder: { id: 2 },
      get numItems() {
        return removedSource ? 0 : 1;
      },
      remove() {
        assert.equal(depth, 1);
        items.splice(items.indexOf(folder), 1);
        removedFolder = true;
      }
    });
    const source = Object.assign(new FootageItem(), {
      id: 102,
      comment: "AEMotionAgent:v1 task=fixture",
      parentFolder: folder,
      width: 64,
      height: 32,
      pixelAspect: 1.5,
      mainSource: { color: [0.1, 0.2, 0.3] },
      remove() {
        assert.equal(depth, 1);
        items.splice(items.indexOf(source), 1);
        removedSource = true;
      }
    });
    Object.defineProperty(source, "usedIn", {
      get() {
        return mode === "externalUse" ? [{ id: 999 }] : [];
      }
    });
    Object.defineProperty(folder, "numItems", {
      get() {
        return removedSource ? 0 : 1;
      }
    });
    const sentinel = {
      id: 123,
      name: "",
      comment: "",
      selected: false,
      property() {
        return {
          property() {
            return {
              value: [20, 30],
              setValue() {
                assert.equal(depth, 1);
              }
            };
          }
        };
      }
    };
    const comp = {
      id: 99,
      comment: "",
      width: 1920,
      height: 1080,
      pixelAspect: 1.5,
      frameRate: 30,
      duration: 2,
      usedIn: [],
      selectedLayers: [sentinel],
      layers: {
        addShape() {
          return sentinel;
        }
      },
      remove() {
        assert.equal(depth, 1);
        items.splice(items.indexOf(comp), 1);
        removedComp = true;
      }
    };
    let mutations = 0;
    const priorHost = {
      execute(json: string) {
        const request = JSON.parse(json) as { method: string };
        if (request.method === "inspectComp") return '{"status":"ok","revision":"r1-test"}';
        if (request.method === "applyBatch") {
          mutations++;
          items.push(folder, source);
          // Trusted completed error, with owned created-resource data, then cleanup.
          return '{"status":"error","createdRefs":{},"createdSourceRefs":{"s":102},"createdFolderIds":[101],"createdItemIds":[102,101]}';
        }
        throw new Error("Unexpected request");
      }
    };
    // Change metadata only after remember() has recorded the owned identities.
    Object.defineProperty(comp, "selectedLayers", {
      get() {
        if (mode === "foreignSource") source.comment = "Foreign owner";
        if (mode === "foreignFolder") folder.comment = "Foreign owner";
        return [sentinel];
      }
    });
    const project = {
      revision: 1,
      rootFolder: { id: 2 },
      renderQueue: { numItems: 0 },
      get numItems() {
        return items.length;
      },
      item(i: number) {
        return items[i - 1];
      },
      items: {
        addComp() {
          items.push(comp);
          return comp;
        }
      }
    };
    const global = {
      AEMotionAgent: priorHost,
      AE_SELFTEST: {
        report(pass: boolean) {
          assert.equal(pass, false);
          reports++;
        }
      }
    };
    const context = createContext({
      FootageItem,
      FolderItem,
      testSource: source,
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
      File: function () {
        return { parent: { parent: { parent: { fullName: "C:/fixture" } } } };
      },
      $: {
        fileName: "C:/fixture/.local/stage-2/CompiledResources-SelfTest.jsx",
        evalFile() {},
        global
      }
    });
    runInContext("testSource.mainSource.color = [0.1, 0.2, 0.3]", context);
    const fixtures = Array.from({ length: 3 }, () => ({
      name: "fixture",
      batch: { taskId: "fixture", operations: [] }
    }));
    runInContext(
      harnessSource.replace("/* @RESOURCE_PLANS@ */ []", JSON.stringify(fixtures)),
      context
    );
    assert.equal(mutations, 1);
    assert.equal(reports, 1);
    assert.equal(depth, 0);
    assert.equal(removedComp, true);
    assert.equal(removedSource, mode === "normal" || mode === "foreignFolder");
    assert.equal(removedFolder, mode === "normal");
    assert.equal(items[0], original);
    assert.equal(original.comment, "Owner artwork");
    assert.equal(global.AEMotionAgent, priorHost);
  });
