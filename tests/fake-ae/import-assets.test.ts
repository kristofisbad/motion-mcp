import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { validateToolResult } from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext, captureProjectContext } from "@motion-mcp/core";
import { createAeMcpServer } from "../../apps/mcp-server/src/server";
import { FakeAe } from "./fake-ae";

test("FakeAe importFile, placeItem, replaceSource, replaceFootage and ae_list_items end-to-end", async () => {
  const fake = new FakeAe();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(fake, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  const callTool = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    assert.ok(!res.isError, `${name} failed: ${JSON.stringify(res)}`);
    return JSON.parse(res.content.map((c) => c.text).join(""));
  };

  // 1. Inspect project revision via ae_list_items
  const before = await callTool("ae_list_items");
  const projRev = before.projectRevision as string;
  assert.match(projRev, /^r1-/);

  // 2. Project plan: import video, audio, image sequence, SVG, layered PSD, and place into comp 12 in one step
  const pCtx = await captureProjectContext(fake);
  const projApplied = await applyPlan(
    fake,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: pCtx.revision },
      intent: "Import assets and place into main comp",
      assumptions: [],
      operations: [
        { op: "importFile", ref: "vid", file: "C:\\assets\\hero.mp4" },
        { op: "importFile", ref: "aud", file: "C:\\assets\\vo.wav" },
        {
          op: "importFile",
          ref: "seq",
          file: "C:\\assets\\shot_0001.png",
          sequence: true,
          frameRate: 24
        },
        { op: "importFile", ref: "vec", file: "C:\\assets\\badge.svg" },
        { op: "importFile", ref: "ui", file: "C:\\assets\\screens.psd", as: "compCroppedLayers" },
        {
          op: "placeItem",
          ref: "lVid",
          comp: { id: 12 },
          item: { ref: "vid" },
          position: [960, 540],
          startFrame: 0
        },
        { op: "placeItem", ref: "lAud", comp: { id: 12 }, item: { ref: "aud" }, startFrame: 10 }
      ]
    },
    pCtx,
    { requestId: "imp_e2e_1" }
  );
  assert.ok(validateToolResult(projApplied));
  assert.equal(projApplied.status, "ok", projApplied.error?.message);
  const pData = projApplied.data as {
    createdRefs: Record<string, number>;
    createdSourceRefs: Record<string, number>;
    createdCompRefs: Record<string, number>;
    importedItems: {
      ref: string;
      kind: string;
      layerCount: number | null;
      layersFolderId: number | null;
    }[];
  };
  assert.equal(pData.importedItems.length, 5);
  assert.equal(pData.importedItems[4]!.kind, "comp");
  assert.equal(pData.importedItems[4]!.layerCount, 1);
  assert.ok(pData.importedItems[4]!.layersFolderId !== null);
  const placedLayerId = pData.createdRefs.lVid!;
  const vecItemId = pData.createdSourceRefs.vec!;
  const vidItemId = pData.createdSourceRefs.vid!;

  // 3. ae_list_items reports footageKind, durationFrames, frameRate, hasVideo, hasAudio, width, height
  const listed = await callTool("ae_list_items", { type: "footage" });
  const byName = new Map<string, Record<string, unknown>>(
    (listed.items as Record<string, unknown>[]).map((item) => [item.name as string, item])
  );
  assert.equal(byName.get("hero.mp4")?.footageKind, "video");
  assert.equal(byName.get("hero.mp4")?.frameRate, 30);
  assert.equal(byName.get("hero.mp4")?.durationFrames, 90);
  assert.equal(byName.get("hero.mp4")?.hasVideo, true);
  assert.equal(byName.get("hero.mp4")?.hasAudio, true);
  assert.equal(byName.get("vo.wav")?.footageKind, "audio");
  assert.equal(byName.get("vo.wav")?.hasVideo, false);
  assert.equal(byName.get("vo.wav")?.hasAudio, true);
  assert.equal(byName.get("shot_0001.png")?.footageKind, "sequence");
  assert.equal(byName.get("shot_0001.png")?.frameRate, 24);
  assert.equal(byName.get("badge.svg")?.footageKind, "vector");

  // 4. Comp plan: replaceSource on placed layer
  const cCtx = await capturePlanContext(fake, 12);
  const swapApplied = await applyPlan(
    fake,
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: cCtx.revision },
      intent: "Swap video layer source to SVG badge",
      assumptions: [],
      operations: [{ op: "replaceSource", layer: { id: placedLayerId }, item: { id: vecItemId } }]
    },
    cCtx,
    { requestId: "imp_e2e_2" }
  );
  assert.ok(validateToolResult(swapApplied));
  assert.equal(swapApplied.status, "ok", swapApplied.error?.message);

  // 5. Project plan: replaceFootage on hero.mp4 reports the comps using it
  const pCtx2 = await captureProjectContext(fake);
  const replApplied = await applyPlan(
    fake,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: pCtx2.revision },
      intent: "Replace footage file",
      assumptions: [],
      operations: [
        { op: "replaceFootage", item: { id: vidItemId }, file: "C:\\assets\\hero_v2.mov" }
      ]
    },
    pCtx2,
    { requestId: "imp_e2e_3" }
  );
  assert.ok(validateToolResult(replApplied));
  assert.equal(replApplied.status, "ok", replApplied.error?.message);
  const replaced = (
    replApplied.data as { replacedFootage?: { itemId: number; usedIn: number[] }[] }
  ).replacedFootage;
  assert.ok(replaced && replaced.length === 1, "replaceFootage reports its result");
  assert.equal(replaced![0]!.itemId, vidItemId);
  // The video layer's source was swapped to the SVG badge in step 4, so no comp uses it now.
  assert.deepEqual(replaced![0]!.usedIn, []);
  // The audio item is still placed in comp 12: its usedIn reports [12].
  const audItemId = pData.createdSourceRefs.aud!;
  const pCtxAud = await captureProjectContext(fake);
  const replAud = await applyPlan(
    fake,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: pCtxAud.revision },
      intent: "Replace audio file",
      assumptions: [],
      operations: [{ op: "replaceFootage", item: { id: audItemId }, file: "C:\\assets\\vo_v2.wav" }]
    },
    pCtxAud,
    { requestId: "imp_e2e_3b" }
  );
  assert.equal(replAud.status, "ok", replAud.error?.message);
  const replacedAud = (replAud.data as { replacedFootage?: { itemId: number; usedIn: number[] }[] })
    .replacedFootage;
  assert.deepEqual(replacedAud![0]!.usedIn, [12]);
  const finalListed = await callTool("ae_list_items", { type: "footage" });
  const updated = (finalListed.items as Record<string, unknown>[]).find((i) => i.id === vidItemId);
  assert.equal(updated?.name, "hero_v2.mov");

  // 6. D34 review: replaceFootage refuses a kind change (video -> audio) with INVALID_VALUE
  const pCtx3 = await captureProjectContext(fake);
  const kindChange = await applyPlan(
    fake,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: pCtx3.revision },
      intent: "Illegal kind change",
      assumptions: [],
      operations: [{ op: "replaceFootage", item: { id: vidItemId }, file: "C:\\assets\\vo.wav" }]
    },
    pCtx3,
    { requestId: "imp_e2e_4" }
  );
  // The fake models a host refusal mid-batch as "partial"; the real host
  // refuses in preflight before any mutation.
  assert.equal(kindChange.error?.code, "INVALID_VALUE");
  assert.equal(kindChange.error?.operationIndex, 0);

  // 7. D34 review: same-plan placeItem cycle refuses INVALID_VALUE before mutating
  const pCtx4 = await captureProjectContext(fake);
  const cyclic = await applyPlan(
    fake,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: pCtx4.revision },
      intent: "Cycle",
      assumptions: [],
      operations: [
        { op: "createComp", ref: "ca", size: [640, 480], frameRate: 30, durationFrames: 90 },
        { op: "createComp", ref: "cb", size: [640, 480], frameRate: 30, durationFrames: 90 },
        { op: "placeItem", ref: "l1", comp: { ref: "cb" }, item: { ref: "ca" } },
        { op: "placeItem", ref: "l2", comp: { ref: "ca" }, item: { ref: "cb" } }
      ]
    },
    pCtx4,
    { requestId: "imp_e2e_5" }
  );
  assert.equal(cyclic.status, "error");
  assert.equal(cyclic.error?.code, "INVALID_VALUE");
  assert.equal(cyclic.error?.operationIndex, 3);
});

test("FakeAe validates, compiles and runs a plan with macOS image and import paths", async () => {
  const fake = new FakeAe();
  const ctx = await capturePlanContext(fake, 12);
  const res = await applyPlan(
    fake,
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: ctx.revision },
      intent: "Mac image",
      assumptions: [],
      operations: [
        {
          op: "createImage",
          ref: "logo",
          file: "/Users/K/Desktop/logo.png",
          position: [960, 540]
        }
      ]
    },
    ctx,
    { requestId: "mac_img_e2e" }
  );
  assert.equal(res.status, "ok", res.error?.message);
});
