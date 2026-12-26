import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostResult, type HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// The stub comp is 3840x2160, 30 fps, 2 s (60 frames), PAR 1, bgColor [0.1,0.2,0.3],
// work area 0..2 s, motionBlur false, shutterAngle 180, shutterPhase 0.
function native() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "cs", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const revision = () => {
    const result = call("inspectComp", { compId: 12 });
    assert.equal(result.status, "ok");
    return result.revision!;
  };
  const apply = (operations: unknown[], compId: number | null = 12) => {
    const rev = revision();
    evaluate("events.length = 0");
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "comp_settings_check",
        summary: "Comp settings check",
        compId,
        expectRevision: rev,
        operations
      }
    });
  };
  const compData = () =>
    (call("inspectComp", { compId: 12 }).data as { comp: Record<string, unknown> }).comp;
  return { evaluate, call, revision, apply, compData };
}

const patch = (p: Record<string, unknown>) => ({ op: "setCompSettings", patch: p });

test("ES3 host applies a comp settings patch in one undo group and inspects it back", () => {
  const f = native();
  const before = f.revision();
  const result = f.apply([
    patch({
      size: [1920, 1080],
      pixelAspect: 2,
      background: [1, 0.5, 0.25],
      workArea: { startFrame: 6, endFrame: 48 },
      motionBlur: true,
      shutterAngle: 270,
      shutterPhase: -45
    })
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.notEqual(f.revision(), before);
  const events = f.evaluate<string>("events.join()");
  assert.equal(events.split(",")[0], "begin");
  assert.equal(events.split(",").at(-1), "end");
  assert.equal(events.split(",").filter((e) => e === "begin").length, 1);
  assert.equal(f.evaluate("groupDepth"), 0);
  // Write order: size, PAR, background, work area, then the switches.
  const labels = events.split(",");
  const order = [
    "comp:width",
    "comp:pixelAspect",
    "comp:bgColor",
    "comp:workAreaStart",
    "comp:workAreaDuration",
    "comp:motionBlur",
    "comp:shutterAngle",
    "comp:shutterPhase"
  ].map((label) => labels.indexOf(label));
  assert.ok(
    order.every((at) => at >= 0),
    events
  );
  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    order,
    "fixed write order: " + events
  );
  // Native state and inspection readback.
  assert.equal(f.evaluate("comp.width"), 1920);
  assert.equal(f.evaluate("comp.height"), 1080);
  assert.equal(f.evaluate("comp.pixelAspect"), 2);
  assert.equal(f.evaluate("comp.motionBlur"), true);
  assert.equal(f.evaluate("comp.shutterAngle"), 270);
  assert.equal(f.evaluate("comp.shutterPhase"), -45);
  assert.equal(f.evaluate("Math.round(comp.workAreaStart*comp.frameRate)"), 6);
  assert.equal(
    f.evaluate("Math.round((comp.workAreaStart+comp.workAreaDuration)*comp.frameRate)"),
    48
  );
  const comp = f.compData();
  assert.equal(comp.background, "#FF8040");
  assert.deepEqual(comp.workArea, { startFrame: 6, endFrame: 48 });
  assert.equal(comp.motionBlur, true);
  assert.equal(comp.shutterAngle, 270);
  assert.equal(comp.shutterPhase, -45);
});

test("ES3 host writes frameRate before duration and verifies the exact frame count", () => {
  const f = native();
  const result = f.apply([patch({ frameRate: 24, durationFrames: 48 })]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const labels = f.evaluate<string>("events.join()").split(",");
  assert.ok(labels.indexOf("comp:frameRate") < labels.indexOf("comp:duration"));
  assert.equal(f.evaluate("comp.frameRate"), 24);
  assert.equal(f.evaluate("Math.abs(comp.frameDuration - 1/24) < 1e-9"), true);
  assert.equal(f.evaluate("Math.round(comp.duration*comp.frameRate)"), 48);
  assert.equal(f.compData().durationFrames, 48);
});

test("ES3 host refuses structural violations before any write", () => {
  const f = native();
  const before = f.revision();
  const cases: [unknown[], string][] = [
    [[patch({ motionBlur: true }), patch({ motionBlur: false })], "VALIDATION_FAILED"],
    [
      [patch({ frameRate: 25 }), { op: "rename", layer: { id: 431 }, name: "x" }],
      "VALIDATION_FAILED"
    ],
    [
      [{ op: "rename", layer: { id: 431 }, name: "x" }, patch({ durationFrames: 10 })],
      "VALIDATION_FAILED"
    ],
    [[patch({})], "INVALID_VALUE"],
    [[patch({ size: [3, 100] })], "INVALID_VALUE"],
    [[patch({ size: [100.5, 100] })], "INVALID_VALUE"],
    [[patch({ pixelAspect: 0.005 })], "INVALID_VALUE"],
    [[patch({ frameRate: 1000 })], "INVALID_VALUE"],
    [[patch({ durationFrames: 0 })], "INVALID_VALUE"],
    [[patch({ background: [2, 0, 0] })], "INVALID_VALUE"],
    [[patch({ workArea: { startFrame: 5, endFrame: 5 } })], "INVALID_VALUE"],
    [[patch({ workArea: { startFrame: -1, endFrame: 5 } })], "INVALID_VALUE"],
    [[patch({ workArea: { startFrame: 0, endFrame: 61 } })], "INVALID_VALUE"],
    [[patch({ motionBlur: 1 })], "INVALID_VALUE"],
    [[patch({ shutterAngle: 721 })], "INVALID_VALUE"],
    [[patch({ shutterPhase: -361 })], "INVALID_VALUE"],
    [[patch({ nope: 1 })], "INVALID_VALUE"]
  ];
  for (const [operations, code] of cases) {
    const result = f.apply(operations);
    assert.equal(result.status, "error", JSON.stringify(operations));
    assert.equal(result.error!.code, code, JSON.stringify(operations));
    assert.equal(result.error!.partialChanges, false, JSON.stringify(operations));
    assert.equal(f.revision(), before, "nothing changed on refusal: " + JSON.stringify(operations));
    assert.equal(f.evaluate("events.length"), 0, "no writes on refusal");
  }
  // Project-scoped batches refuse the op.
  const project = f.apply([patch({ motionBlur: true })], null);
  assert.equal(project.status, "error");
  assert.equal(project.error!.code, "VALIDATION_FAILED");
  assert.equal(f.revision(), before);
});

test("ES3 host preflight refuses duration beyond 10800 s and work area past the duration", () => {
  const f = native();
  const before = f.revision();
  const tooLong = f.apply([patch({ durationFrames: 324001 })]);
  assert.equal(tooLong.status, "error");
  assert.equal(tooLong.error!.code, "LIMIT_EXCEEDED");
  assert.equal(tooLong.error!.partialChanges, false);
  assert.equal(f.revision(), before);
  assert.equal(f.evaluate("events.length"), 0);
  // 60-frame comp: endFrame 61 is past the inspected duration.
  const far = f.apply([patch({ workArea: { startFrame: 0, endFrame: 61 } })]);
  assert.equal(far.status, "error");
  assert.equal(far.error!.code, "INVALID_VALUE");
  assert.equal(f.revision(), before);
  // With its own durationFrames the patch may set a matching work area.
  const okPatch = f.apply([
    patch({ durationFrames: 30, workArea: { startFrame: 0, endFrame: 30 } })
  ]);
  assert.equal(okPatch.status, "ok", JSON.stringify(okPatch.error));
  assert.equal(f.evaluate("Math.round(comp.duration*comp.frameRate)"), 30);
});

test("ES3 host maps a native write throw to INVALID_VALUE with the AE values", () => {
  const f = native();
  f.evaluate('failAt = "comp:width"');
  const result = f.apply([patch({ size: [640, 480] })]);
  f.evaluate('failAt = ""');
  // The write was attempted inside the undo group, so the outcome is partial.
  assert.equal(result.status, "partial");
  assert.equal(result.error!.code, "INVALID_VALUE");
  assert.equal(result.error!.partialChanges, true);
  assert.match(result.error!.message, /AE refused a comp setting/);
  assert.match(result.error!.message, /3840x2160/);
});

test("ES3 host mixes a non-timing patch with layer ops in one batch", () => {
  const f = native();
  const result = f.apply([
    {
      op: "createSolid",
      ref: "plate",
      name: "P",
      size: [10, 10],
      fill: [0, 0, 0],
      position: [0, 0]
    },
    patch({ size: [800, 600], motionBlur: true }),
    { op: "rename", layer: { ref: "plate" }, name: "R" }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.evaluate("comp.width"), 800);
  assert.equal(f.evaluate("comp.height"), 600);
  assert.equal(f.evaluate("comp.motionBlur"), true);
  assert.equal(
    (result.data as { createdRefs: Record<string, number> }).createdRefs.plate! > 0,
    true
  );
});

test("ES3 host preflight counts the work area in frames at the patched frame rate", () => {
  const f = native();
  const before = f.revision();
  // 2 s at 15 fps is 30 frames: endFrame 60 fits the old rate only.
  const slower = f.apply([patch({ frameRate: 15, workArea: { startFrame: 0, endFrame: 60 } })]);
  assert.equal(slower.status, "error");
  assert.equal(slower.error!.code, "INVALID_VALUE");
  assert.equal(slower.error!.partialChanges, false);
  assert.match(slower.error!.message, /\(30 at the resulting frame rate\)/);
  assert.equal(f.revision(), before);
  // 2 s at 60 fps is 120 frames: endFrame 120 fits the new rate.
  const faster = f.apply([patch({ frameRate: 60, workArea: { startFrame: 0, endFrame: 120 } })]);
  assert.equal(faster.status, "ok", JSON.stringify(faster.error));
  assert.equal(
    f.evaluate("Math.round((comp.workAreaStart+comp.workAreaDuration)*comp.frameRate)"),
    120
  );
});

test("ES3 host accepts fractional frame rates AE reads back rounded", () => {
  const f = native();
  // AE reads fractional frame rates back rounded (measured AE 26.5: 29.97 comes
  // back 29.9700012207031, over 1e-6 off). The stub models the rounding with
  // Math.fround; 59.94 lands 1.4e-6 off, over the old exact compare.
  for (const fps of [29.97, 23.976, 59.94]) {
    const alone = f.apply([patch({ frameRate: fps })]);
    assert.equal(alone.status, "ok", fps + " alone: " + JSON.stringify(alone.error));
    assert.equal(f.evaluate("comp.frameRate"), Math.fround(fps));
    const withDuration = f.apply([patch({ frameRate: fps, durationFrames: 90 })]);
    assert.equal(
      withDuration.status,
      "ok",
      fps + " with durationFrames: " + JSON.stringify(withDuration.error)
    );
    assert.equal(f.evaluate("Math.round(comp.duration*comp.frameRate)"), 90);
    assert.equal(f.evaluate("comp.frameRate"), Math.fround(fps));
  }
});
