import assert from "node:assert/strict";
import { test } from "node:test";
import { BATCH_CONTRACT, validateToolResult, type EditPlan } from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext } from "@motion-mcp/core";
import { FakeAe } from "./fake-ae";
import { gradientPlans } from "../fixtures/plans";

const S = BATCH_CONTRACT.shapes;

test("FakeAe: add, patch, key and inspect gradient fill and stroke end-to-end", async () => {
  const ae = new FakeAe();
  const ctx = await capturePlanContext(ae, 12);
  const res = await applyPlan(ae, gradientPlans(ctx).gradientFillAndStroke!, ctx, {
    requestId: "grad_1"
  });
  assert.ok(validateToolResult(res));
  assert.equal(res.status, "ok", res.error?.message);
  const refs = (res.data as { createdRefs: Record<string, number> }).createdRefs;

  const ctx2 = await capturePlanContext(ae, 12);
  const fillLayer = ctx2.layers.find((l) => l.id === refs.gFillShape)!;
  const gf = fillLayer.vectors!.items[2]!;
  assert.equal(gf.matchName, S.gradientFill);
  assert.equal(gf.type?.value, "radial");
  assert.equal(gf.start?.keyed, true);
  assert.equal(gf.start?.keys, 2);
  assert.equal(gf.highlightLength?.value, 45);
  assert.equal(gf.highlightAngle?.value, 30);
  assert.equal(gf.opacity?.value, 85);

  const strokeLayer = ctx2.layers.find((l) => l.id === refs.gStrokeShape)!;
  const gs = strokeLayer.vectors!.items[2]!;
  assert.equal(gs.matchName, S.gradientStroke);
  assert.equal(gs.type?.value, "linear");
  assert.deepEqual(gs.start?.value, [0, -140]);
  assert.deepEqual(gs.end?.value, [0, 140]);
  assert.equal(gs.opacity?.keyed, true);
  assert.equal(gs.width?.keyed, true);
  assert.equal(gs.lineCap?.value, "round");
  assert.equal(gs.lineJoin?.value, "miter");
  assert.equal(gs.miterLimit?.value, 12);

  // Follow-up plan: patch existing gradient stroke cap/join and add another gradient fill
  const followUp: EditPlan = {
    schemaVersion: 1,
    target: { compId: 12, expectRevision: ctx2.revision },
    intent: "Patch existing gradient stroke and test miter reset",
    assumptions: [],
    operations: [
      {
        op: "setGradient",
        layer: { id: strokeLayer.id },
        vector: [1, 2],
        gradient: { lineJoin: "bevel", lineCap: "projecting" }
      }
    ]
  };
  const res2 = await applyPlan(ae, followUp, ctx2, { requestId: "grad_2" });
  assert.equal(res2.status, "ok", res2.error?.message);
  const ctx3 = await capturePlanContext(ae, 12);
  const gsAfter = ctx3.layers.find((l) => l.id === strokeLayer.id)!.vectors!.items[2]!;
  assert.equal(gsAfter.lineJoin?.value, "bevel");
  assert.equal(gsAfter.lineCap?.value, "projecting");
  // Non-miter join resets miterLimit to 4 natively.
  assert.equal(gsAfter.miterLimit?.value, 4);
});

test("FakeAe: refuses colors, setFill/setStroke on gradients, and stroke-only fields on G-Fill", async () => {
  const ae = new FakeAe();
  const ctx = await capturePlanContext(ae, 12);
  const setup = await applyPlan(ae, gradientPlans(ctx).gradientFillAndStroke!, ctx, {
    requestId: "grad_ref_setup"
  });
  assert.equal(setup.status, "ok");
  const refs = (setup.data as { createdRefs: Record<string, number> }).createdRefs;
  const ctx2 = await capturePlanContext(ae, 12);

  const run = (operations: EditPlan["operations"]) =>
    applyPlan(
      ae,
      {
        schemaVersion: 1,
        target: { compId: 12, expectRevision: ctx2.revision },
        intent: "Refusal check",
        assumptions: [],
        operations
      },
      ctx2,
      { requestId: "grad_ref" }
    );

  const colorsRes = await run([
    {
      op: "setGradient",
      layer: { id: refs.gFillShape! },
      vector: [1, 2],
      gradient: { colors: [{ offset: 0, color: "#FF0000" }] }
    }
  ]);
  assert.equal(colorsRes.status, "error");
  assert.equal(colorsRes.error?.code, "UNSUPPORTED");
  assert.match(colorsRes.error?.hint ?? "", /ADBE Ramp/);

  const setFillRes = await run([
    { op: "setFill", layer: { id: refs.gFillShape! }, vector: [1, 2], fill: { opacity: 50 } }
  ]);
  assert.equal(setFillRes.status, "error");
  assert.equal(setFillRes.error?.code, "UNSUPPORTED");
  assert.match(setFillRes.error?.hint ?? "", /setGradient/);

  const setStrokeRes = await run([
    { op: "setStroke", layer: { id: refs.gStrokeShape! }, vector: [1, 2], stroke: { opacity: 50 } }
  ]);
  assert.equal(setStrokeRes.status, "error");
  assert.equal(setStrokeRes.error?.code, "UNSUPPORTED");
  assert.match(setStrokeRes.error?.hint ?? "", /setGradient/);

  const strokeOnFillRes = await run([
    { op: "setGradient", layer: { id: refs.gFillShape! }, vector: [1, 2], gradient: { width: 5 } }
  ]);
  assert.equal(strokeOnFillRes.status, "error");
  assert.equal(strokeOnFillRes.error?.code, "INVALID_VALUE");
});
