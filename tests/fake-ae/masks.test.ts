import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { applyPlan, capturePlanContext } from "@motion-mcp/core";
import { createAeMcpServer } from "../../apps/mcp-server/src/server";
import { FakeAe, fakeMask } from "./fake-ae";
import { card, editPlan } from "../fixtures/plans";

async function connect(ae: FakeAe) {
  const server = createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "mask-test", version: "0.0.1" });
  await client.connect(clientTransport);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const reply = await client.callTool({ name, arguments: args });
    const block = (reply.content as { type: string; text: string }[])[0]!;
    return { isError: !!reply.isError, data: JSON.parse(block.text) };
  };
}

test("fake-AE applies addMask, setMask, setMaskKeys and removeMask end-to-end with inspection", async () => {
  const ae = new FakeAe();
  const context = await capturePlanContext(ae, 12);
  const result = await applyPlan(
    ae,
    editPlan(context, [
      card,
      {
        op: "addMask",
        layer: { ref: "card" },
        ref: "wipe",
        mask: {
          shape: { rect: { x: 0, y: 0, width: 100, height: 200 } },
          mode: "add",
          feather: [8, 4],
          expansion: 5,
          opacity: 80,
          name: "Wipe Mask"
        }
      },
      {
        op: "addMask",
        layer: { ref: "card" },
        ref: "drop",
        mask: {
          shape: { ellipse: { x: 20, y: 20, width: 60, height: 60 } },
          mode: "subtract",
          inverted: true
        }
      },
      {
        op: "setMask",
        layer: { ref: "card" },
        mask: { ref: "wipe" },
        patch: { mode: "intersect", opacity: 95 }
      },
      {
        op: "setMaskKeys",
        layer: { ref: "card" },
        mask: { ref: "wipe" },
        property: "path",
        keys: [
          { frame: 0, value: { rect: { x: 0, y: 0, width: 10, height: 200 } }, ease: "easeOut" },
          { frame: 20, value: { rect: { x: 0, y: 0, width: 300, height: 200 } }, ease: "easeIn" }
        ]
      },
      { op: "removeMask", layer: { ref: "card" }, mask: { ref: "drop" } }
    ]),
    context,
    { requestId: "mask_e2e" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  const cardId = (result.data as { createdRefs: Record<string, number> }).createdRefs.card!;
  const after = await capturePlanContext(ae, 12);
  const inspectedCard = after.layers.find((layer) => layer.id === cardId)!;
  assert.equal(inspectedCard.maskItems?.complete, true);
  assert.equal(inspectedCard.maskItems?.items.length, 1);
  const mask = inspectedCard.maskItems!.items[0]!;
  assert.equal(mask.name, "Wipe Mask");
  assert.equal(mask.mode, "intersect");
  assert.equal(mask.opacity.value, 95);
  assert.deepEqual(mask.feather.value, [8, 4]);
  assert.equal(mask.expansion.value, 5);
  assert.equal(mask.path.keyed, true);
  assert.equal(mask.path.keys, 2);

  // Follow-up static write over keyed path refuses; patching unkeyed opacity succeeds
  const refused = await applyPlan(
    ae,
    editPlan(after, [
      {
        op: "setMask",
        layer: { id: cardId },
        mask: { index: 1 },
        patch: { shape: { rect: { x: 0, y: 0, width: 50, height: 50 } } }
      }
    ]),
    after,
    { requestId: "mask_refuse_keyed" }
  );
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "INVALID_VALUE");

  const okPatch = await applyPlan(
    ae,
    editPlan(after, [
      { op: "setMask", layer: { id: cardId }, mask: { index: 1 }, patch: { opacity: 50 } }
    ]),
    after,
    { requestId: "mask_ok_opacity" }
  );
  assert.equal(okPatch.status, "ok", okPatch.error?.message);
});

test("fake-AE preserves inspected mask index identity across removeMask in one plan", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  layer.maskList = [
    fakeMask({ rect: { x: 0, y: 0, width: 50, height: 50 } }, { name: "First" }),
    fakeMask({ rect: { x: 10, y: 10, width: 80, height: 80 } }, { name: "Second", opacity: 100 })
  ];
  const context = await capturePlanContext(ae, 12);
  const res = await applyPlan(
    ae,
    editPlan(context, [
      { op: "removeMask", layer: { id: layer.id }, mask: { index: 1 } },
      { op: "setMask", layer: { id: layer.id }, mask: { index: 2 }, patch: { opacity: 35 } }
    ]),
    context,
    { requestId: "mask_index_stable" }
  );
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(layer.maskList.length, 1);
  assert.equal(layer.maskList[0]!.name, "Second");
  assert.equal(layer.maskList[0]!.opacity.value, 35);
});

test("MCP ae_inspect_layers supports fields:['maskItems'] and ae_explain_comp keeps masks count", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  layer.maskList = [
    fakeMask(
      { ellipse: { x: 0, y: 0, width: 120, height: 80 } },
      { name: "Vignette", mode: "subtract" }
    )
  ];
  const call = await connect(ae);
  const inspected = await call("ae_inspect_layers", {
    compId: 12,
    layerIds: [layer.id],
    fields: ["maskItems"]
  });
  assert.equal(inspected.isError, false);
  const entry = inspected.data.layers[0];
  assert.equal(entry.maskItems.complete, true);
  assert.equal(entry.maskItems.items.length, 1);
  assert.equal(entry.maskItems.items[0].name, "Vignette");
  assert.equal(entry.maskItems.items[0].mode, "subtract");
  assert.equal(entry.properties, undefined);

  const explained = await call("ae_explain_comp", { compId: 12 });
  assert.equal(explained.isError, false);
  assert.equal(explained.data.totals.masks, 1);
  const explainedLayer = explained.data.layers.find((l: { id: number }) => l.id === layer.id);
  assert.equal(explainedLayer.masks, 1);
  assert.equal(explainedLayer.unsupported, undefined);
});
