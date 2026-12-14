import assert from "node:assert/strict";
import { test } from "node:test";
import { validateToolResult, type PlanOperation } from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext, validatePlan } from "@motion-mcp/core";
import { editPlan } from "../fixtures/plans";
import { FakeAe } from "./fake-ae";

// Stage 17 item 15 (D35): convertToShapes through the independent fake — one
// shape layer directly above the source, source kept with its video switch
// off, ref resolved, and every refusal leaving the comp unchanged.
async function apply(ae: FakeAe, operations: PlanOperation[], requestId: string) {
  const context = await capturePlanContext(ae, 12);
  const result = await applyPlan(ae, editPlan(context, operations), context, { requestId });
  assert.ok(validateToolResult(result));
  return result;
}
function stage() {
  const ae = new FakeAe(30);
  const text = ae.addLayer("text");
  ae.edit(text, (layer) => {
    layer.name = "Title";
    layer.text!.text = "HELLO";
  });
  return { ae, text };
}
function vectorFootage(ae: FakeAe, fileName: string) {
  const item = ae.addFootage(fileName);
  if (item.kind === "footage") item.fileName = fileName;
  const layer = ae.addLayer("footage");
  ae.edit(layer, (entry) => {
    entry.name = fileName;
    entry.sourceId = item.id;
  });
  return layer;
}

test("convertToShapes on a text layer creates one marked shape layer above it and keeps the source", async () => {
  const { ae, text } = stage();
  const result = await apply(
    ae,
    [
      { op: "convertToShapes", layer: { id: text.id }, ref: "shapes" },
      { op: "rename", layer: { ref: "shapes" }, name: "Outlined" }
    ],
    "convert_text"
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(result.createdLayerIds.length, 1);
  const created = result.createdLayerIds[0]!;
  const comp = ae.comps.get(12)!;
  const shape = comp.layers.find((layer) => layer.id === created)!;
  assert.equal(shape.type, "shape");
  assert.equal(shape.name, "Outlined"); // the later rename resolved the ref
  assert.match(shape.comment, /^AEMotionAgent:v1 task=/);
  // Directly above the source (layers are stored top-first); the source stays
  // with its video switch off.
  assert.equal(comp.layers.indexOf(shape), comp.layers.indexOf(text) - 1);
  assert.ok(comp.layers.includes(text));
  assert.equal(text.enabled, false);
  assert.deepEqual(result.changedLayerIds, [created, text.id]);
  const data = result.data as { createdRefs: Record<string, number>; converted: unknown[] };
  assert.equal(data.createdRefs.shapes, created);
  assert.deepEqual(data.converted, [
    { operationIndex: 0, createdLayerId: created, sourceLayerId: text.id }
  ]);
});

test("convertToShapes without ref still reports createdLayerId and sourceLayerId", async () => {
  const { ae, text } = stage();
  const result = await apply(
    ae,
    [{ op: "convertToShapes", layer: { id: text.id } }],
    "convert_noref"
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(result.createdLayerIds.length, 1);
  const data = result.data as { converted: { createdLayerId: number; sourceLayerId: number }[] };
  assert.deepEqual(data.converted, [
    { operationIndex: 0, createdLayerId: result.createdLayerIds[0], sourceLayerId: text.id }
  ]);
});

test("convertToShapes works on vector footage (AI/EPS/PDF/SVG) and refuses raster footage", async () => {
  const ae = new FakeAe(30);
  const svg = vectorFootage(ae, "logo.svg");
  const ok = await apply(
    ae,
    [{ op: "convertToShapes", layer: { id: svg.id }, ref: "v" }],
    "convert_svg"
  );
  assert.equal(ok.status, "ok", ok.error?.message);
  assert.equal(
    ae.comps.get(12)!.layers.find((layer) => layer.id === ok.createdLayerIds[0])!.type,
    "shape"
  );

  const png = vectorFootage(ae, "photo.png");
  const refused = await apply(
    ae,
    [{ op: "convertToShapes", layer: { id: png.id } }],
    "convert_png"
  );
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.equal(refused.error?.partialChanges, false);
  // Nothing changed: the raster layer's video switch is still on and no layer was added.
  assert.notEqual(png.enabled, false);
  assert.equal(ae.comps.get(12)!.layers.length, 3); // svg, its shape, png
});

test("convertToShapes refuses shape, null and locked layers at validation time", async () => {
  const ae = new FakeAe(30);
  const shape = ae.addLayer("shape");
  const nullLayer = ae.addLayer("null");
  const locked = ae.addLayer("text");
  ae.edit(locked, (layer) => {
    layer.locked = true;
  });
  const context = await capturePlanContext(ae, 12);
  for (const target of [shape.id, nullLayer.id, locked.id]) {
    const problem = validatePlan(
      editPlan(context, [{ op: "convertToShapes", layer: { id: target } }]),
      context
    );
    assert.ok(problem, String(target));
    assert.ok(["UNSUPPORTED", "LAYER_LOCKED"].includes(problem.code), problem.code);
  }
});

// Regression (review item 6): a ref-less convert must point the structural
// check (the layers rendered at the check frames) at the created shape layer
// from the host result, not at the source layer.
test("applyPlan checks the created shape layer, not the source, for a ref-less convert", async () => {
  const { ae, text } = stage();
  const seen: { ids: number[] | null } = { ids: null };
  const original = ae.request.bind(ae);
  ae.request = async (request, pin) => {
    if (request.method === "checkLayers")
      seen.ids = (request.params as { layerIds: number[] }).layerIds;
    return original(request, pin);
  };
  const result = await apply(
    ae,
    [{ op: "convertToShapes", layer: { id: text.id } }],
    "convert_check"
  );
  assert.equal(result.status, "ok", result.error?.message);
  const created = result.createdLayerIds[0]!;
  assert.ok(seen.ids !== null, "the structural check ran");
  assert.ok(seen.ids.includes(created), JSON.stringify(seen.ids));
  assert.ok(!seen.ids.includes(text.id), JSON.stringify(seen.ids));
});

// Regression (review item 5): duplicate createdLayerId values in the host's
// converted report are a protocol mismatch.
test("applyPlan rejects duplicate converted createdLayerId values", async () => {
  const { ae, text } = stage();
  const original = ae.request.bind(ae);
  ae.request = async (request, pin) => {
    const reply = await original(request, pin);
    if (request.method === "applyBatch") {
      const data = reply.result.data as {
        converted?: { operationIndex: number; createdLayerId: number; sourceLayerId: number }[];
      };
      if (Array.isArray(data.converted) && data.converted.length === 2) {
        data.converted[1]!.createdLayerId = data.converted[0]!.createdLayerId;
        data.converted[1]!.sourceLayerId = data.converted[0]!.sourceLayerId;
      }
    }
    return reply;
  };
  const result = await apply(
    ae,
    [
      { op: "convertToShapes", layer: { id: text.id } },
      { op: "convertToShapes", layer: { id: text.id } }
    ],
    "convert_dup"
  );
  assert.equal(result.status, "partial"); // PROTOCOL_MISMATCH after mutation reports partial
  assert.equal(result.error?.code, "PROTOCOL_MISMATCH");
  assert.match(result.error?.message ?? "", /Duplicate convertToShapes createdLayerId/);
});
