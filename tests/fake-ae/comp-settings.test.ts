import assert from "node:assert/strict";
import { test } from "node:test";
import { validateToolResult, type PlanOperation } from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext, validatePlan } from "@motion-mcp/core";
import { editPlan } from "../fixtures/plans";
import { FakeAe } from "./fake-ae";

let requestCounter = 0;
async function apply(ae: FakeAe, operations: PlanOperation[]) {
  const context = await capturePlanContext(ae, 12);
  const result = await applyPlan(ae, editPlan(context, operations), context, {
    requestId: "comp-settings-" + ++requestCounter
  });
  assert.ok(validateToolResult(result));
  return result;
}
async function refusal(ae: FakeAe, operations: PlanOperation[]) {
  const context = await capturePlanContext(ae, 12);
  return validatePlan(editPlan(context, operations), context);
}
const settings = (patch: Record<string, unknown>): PlanOperation =>
  ({ op: "setCompSettings", patch }) as PlanOperation;

test("setCompSettings applies every field to the fake comp and inspects back", async () => {
  const ae = new FakeAe();
  const result = await apply(ae, [
    settings({
      size: [1280, 720],
      pixelAspect: 2,
      background: "#FF8040",
      workArea: { startFrame: 6, endFrame: 48 },
      motionBlur: true,
      shutterAngle: 270,
      shutterPhase: -45
    })
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  const comp = ae.comps.get(12)!;
  assert.equal(comp.width, 1280);
  assert.equal(comp.height, 720);
  assert.equal(comp.pixelAspect, 2);
  assert.deepEqual(comp.background, [1, 0.50196078431372549, 0.25098039215686274]);
  assert.equal(comp.motionBlur, true);
  assert.equal(comp.shutterAngle, 270);
  assert.equal(comp.shutterPhase, -45);
  assert.equal(Math.round(comp.workAreaStart! * comp.frameRate), 6);
  assert.equal(Math.round((comp.workAreaStart! + comp.workAreaDuration!) * comp.frameRate), 48);
  // The new plan context reports the settings too.
  const context = await capturePlanContext(ae, 12);
  assert.equal(context.comp.background, "#FF8040");
  assert.deepEqual(context.comp.workArea, { startFrame: 6, endFrame: 48 });
  assert.equal(context.comp.motionBlur, true);
  assert.equal(context.comp.shutterAngle, 270);
  assert.equal(context.comp.shutterPhase, -45);
});

test("timing changes apply alone and keep the exact frame count", async () => {
  const ae = new FakeAe();
  const result = await apply(ae, [settings({ frameRate: 24, durationFrames: 48 })]);
  assert.equal(result.status, "ok", result.error?.message);
  const comp = ae.comps.get(12)!;
  assert.equal(comp.frameRate, 24);
  assert.equal(Math.abs(comp.frameDuration - 1 / 24) < 1e-12, true);
  assert.equal(Math.round(comp.durationSeconds * comp.frameRate), 48);
  const context = await capturePlanContext(ae, 12);
  assert.equal(context.comp.frameRate, 24);
  assert.equal(context.comp.durationSeconds, 2);
});

test("fake-AE parity refusals match the contracts", async () => {
  const ae = new FakeAe();
  // Two in one plan.
  assert.equal(
    (await refusal(ae, [settings({ motionBlur: true }), settings({ motionBlur: false })]))?.code,
    "VALIDATION_FAILED"
  );
  // frameRate mixed with another op.
  const mixed = await refusal(ae, [
    settings({ frameRate: 25 }),
    { op: "rename", layer: { id: 431 }, name: "x" } as PlanOperation
  ]);
  assert.equal(mixed?.code, "VALIDATION_FAILED");
  assert.equal(mixed?.hint, "Change frame rate or duration in its own plan, then inspect again.");
  // Duration cap at the resulting fps (fixture comp: 30 fps, 2 s).
  const tooLong = await refusal(ae, [settings({ durationFrames: 324001 })]);
  assert.equal(tooLong?.code, "LIMIT_EXCEEDED");
  // Work area past the inspected duration (60 frames).
  const far = await refusal(ae, [settings({ workArea: { startFrame: 0, endFrame: 61 } })]);
  assert.equal(far?.code, "INVALID_VALUE");
  // Bounds.
  assert.equal((await refusal(ae, [settings({ size: [3, 10] })]))?.code, "INVALID_VALUE");
  assert.equal((await refusal(ae, [settings({ shutterAngle: 721 })]))?.code, "INVALID_VALUE");
  assert.equal((await refusal(ae, [settings({})]))?.code, "INVALID_VALUE");
  // Nothing was mutated by any refusal.
  const comp = ae.comps.get(12)!;
  assert.equal(comp.width, 1920);
  assert.equal(comp.motionBlur, false);
  assert.equal(comp.frameRate, 30);
});

test("a refused apply leaves the fake comp untouched (no partial changes)", async () => {
  const ae = new FakeAe();
  const before = JSON.stringify(ae.comps.get(12));
  const result = await apply(ae, [settings({ workArea: { startFrame: 0, endFrame: 61 } })]);
  // Preflight refuses before the undo group: clean error, comp unchanged.
  assert.equal(result.status, "error");
  assert.equal(result.error!.partialChanges, false);
  assert.equal(JSON.stringify(ae.comps.get(12)), before);
});

test("fractional frame rates read back rounded like AE and pass the tolerance", async () => {
  const ae = new FakeAe();
  // The fake rounds the frame rate like AE does (Math.fround): 59.94 reads back
  // 59.939998626708984, 1.4e-6 off — over the old exact compare.
  for (const fps of [29.97, 23.976, 59.94]) {
    const alone = await apply(ae, [settings({ frameRate: fps })]);
    assert.equal(alone.status, "ok", fps + " alone: " + alone.error?.message);
    assert.equal(ae.comps.get(12)!.frameRate, Math.fround(fps));
    const withDuration = await apply(ae, [settings({ frameRate: fps, durationFrames: 90 })]);
    assert.equal(
      withDuration.status,
      "ok",
      fps + " with durationFrames: " + withDuration.error?.message
    );
    const comp = ae.comps.get(12)!;
    assert.equal(comp.frameRate, Math.fround(fps));
    assert.equal(Math.round(comp.durationSeconds * comp.frameRate), 90);
  }
});
