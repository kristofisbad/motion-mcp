import assert from "node:assert/strict";
import { test } from "node:test";
import { validateToolResult } from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext } from "@motion-mcp/core";
import { FakeAe } from "./fake-ae";
import { editPlan, shapeGeometryPlans } from "../fixtures/plans";

test("FakeAe executes star, multi-contour path with evenOdd fillRule, and animated geometries", async () => {
  const ae = new FakeAe();
  const ctx = await capturePlanContext(ae, 12);
  const plans = shapeGeometryPlans(ctx);

  const r1 = await applyPlan(ae, plans.starAndContours!, ctx, { requestId: "sg_1" });
  assert.ok(validateToolResult(r1));
  assert.equal(r1.status, "ok", r1.error?.message);
  const refs1 = (r1.data as { createdRefs: Record<string, number> }).createdRefs;

  const ctx2 = await capturePlanContext(ae, 12);
  const starLayer = ctx2.layers.find((l) => l.id === refs1.star)!;
  assert.equal(starLayer.vectors?.complete, true);
  assert.equal(starLayer.vectors?.items[1]?.starType, "star");
  assert.equal(starLayer.vectors?.items[1]?.points?.value, 5);
  assert.equal(starLayer.vectors?.items[1]?.outerRadius?.value, 160);
  assert.equal(starLayer.vectors?.items[1]?.innerRadius?.value, 70);

  const donutLayer = ctx2.layers.find((l) => l.id === refs1.donut)!;
  assert.equal(donutLayer.vectors?.items.length, 4);
  assert.equal(donutLayer.vectors?.items[1]?.shape?.vertexCount, 4);
  assert.equal(donutLayer.vectors?.items[2]?.shape?.vertexCount, 4);
  assert.equal(donutLayer.vectors?.items[3]?.fillRule, "evenOdd");

  const r2 = await applyPlan(ae, shapeGeometryPlans(ctx2).animatedGeometries!, ctx2, {
    requestId: "sg_2"
  });
  assert.equal(r2.status, "ok", r2.error?.message);
  const refs2 = (r2.data as { createdRefs: Record<string, number> }).createdRefs;

  const ctx3 = await capturePlanContext(ae, 12);
  const morphLayer = ctx3.layers.find((l) => l.id === refs2.morph)!;
  assert.equal(morphLayer.vectors?.items[1]?.shape?.keyed, true);
  assert.equal(morphLayer.vectors?.items[1]?.shape?.keys, 3);

  // Static write on keyed morph refuses INVALID_VALUE.
  const badStatic = await applyPlan(
    ae,
    editPlan(ctx3, [
      {
        op: "setShapeGeometry",
        layer: { id: refs2.box! },
        vector: [1, 1],
        geometry: { size: [100, 100] }
      }
    ]),
    ctx3,
    { requestId: "sg_bad_static" }
  );
  assert.equal(badStatic.status, "error");
  assert.equal(badStatic.error?.code, "INVALID_VALUE");

  // Polygon innerRadius refuses INVALID_VALUE.
  const badPoly = await applyPlan(
    ae,
    editPlan(ctx3, [
      {
        op: "setShapeGeometry",
        layer: { id: refs2.poly! },
        vector: [1, 1],
        geometry: { innerRadius: 50 }
      }
    ]),
    ctx3,
    { requestId: "sg_bad_poly" }
  );
  assert.equal(badPoly.status, "error");
  assert.equal(badPoly.error?.code, "INVALID_VALUE");
});
