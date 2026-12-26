import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { batchProblem, planProblem, type EditPlan } from "@motion-mcp/contracts";
import { EFFECT_CATALOG } from "@motion-mcp/contracts/effects";
import { applyPlan, capturePlanContext, compilePlan, validatePlan } from "@motion-mcp/core";
import { describeRevisionMismatch } from "../../../packages/core/src/stale-state";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";

async function connect(ae: FakeAe) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
  };
  return { client, call };
}

test("ae_list_comps query supports | alternatives across folder and name", async () => {
  const ae = new FakeAe();
  ae.comps.get(12)!.name = "Main";
  ae.comps.set(2, {
    id: 2,
    name: "Frame_01",
    width: 1920,
    height: 1080,
    pixelAspect: 1,
    frameRate: 30,
    frameDuration: 1 / 30,
    durationSeconds: 3,
    layers: []
  });
  ae.comps.set(3, {
    id: 3,
    name: "No_Match_Here",
    width: 1920,
    height: 1080,
    pixelAspect: 1,
    frameRate: 30,
    frameDuration: 1 / 30,
    durationSeconds: 3,
    layers: []
  });
  ae.comps.set(4, {
    id: 4,
    name: "Other_Comp",
    width: 1920,
    height: 1080,
    pixelAspect: 1,
    frameRate: 30,
    frameDuration: 1 / 30,
    durationSeconds: 3,
    layers: []
  });
  const { call } = await connect(ae);
  const res = await call("ae_list_comps", { query: "Frame|No|Main" });
  assert.equal(res.isError, false);
  const names = (res.data.comps as { name: string }[]).map((c) => c.name).sort();
  assert.deepEqual(names, ["Frame_01", "Main", "No_Match_Here"]);
});

test("ae_describe_effect never reports units percent with max <= 1 without a 0-1 note", async () => {
  const ae = new FakeAe();
  const affected = EFFECT_CATALOG.effects.filter(
    (eff) =>
      eff.blocked === undefined &&
      (eff.params ?? []).some(
        (p) => p.type === "number" && p.units === "percent" && p.max !== undefined && p.max <= 1
      )
  );
  assert.ok(affected.length > 0, "expected percent-with-max<=1 effects in catalog");
  ae.effects = new Set(affected.map((e) => e.matchName));
  const { call } = await connect(ae);
  for (const eff of affected) {
    const res = await call("ae_describe_effect", { effect: eff.matchName });
    assert.equal(res.isError, false);
    for (const p of res.data.params as {
      matchName: string;
      units?: string;
      max?: number;
      note?: string;
    }[]) {
      if (p.max !== undefined && p.max <= 1) {
        assert.notEqual(
          p.units,
          "percent",
          `${eff.matchName}.${p.matchName} must not report units: "percent" when max <= 1`
        );
      }
    }
  }
  const gw = await call("ae_describe_effect", { effect: "ADBE Gradient Wipe" });
  assert.equal(gw.isError, false);
  const compParam = (gw.data.params as { matchName: string; units?: string; note?: string }[]).find(
    (p) => p.matchName === "ADBE Gradient Wipe-0001"
  )!;
  assert.equal(compParam.units, "fraction");
  assert.equal(compParam.note, "0–1 (UI shows 0–100%)");
});

test("setEffectParams refuses 25 for Gradient Wipe Transition Completion (0..1)", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const ctx = await capturePlanContext(ae, 12);
  const plan: EditPlan = {
    schemaVersion: 1,
    target: { compId: 12, expectRevision: ctx.revision },
    intent: "Reject out-of-range 25 on 0..1 effect param",
    assumptions: [],
    operations: [
      {
        op: "addEffect",
        layer: { id: layer.id },
        effect: "ADBE Gradient Wipe",
        params: { "Transition Completion": 25 }
      }
    ]
  };
  assert.throws(
    () => compilePlan(plan, ctx),
    (err: { detail?: { code: string } }) => err.detail?.code === "INVALID_VALUE"
  );
});

test("setGuideLayer and guide/source inspection work end to end in FakeAe", async () => {
  const ae = new FakeAe();
  ae.items.set(500, {
    kind: "footage",
    id: 500,
    name: "Photo.png",
    comment: "",
    parentId: 0,
    size: [1200, 800],
    fill: null,
    pixelAspect: 1,
    durationSeconds: 0
  });
  ae.comps.set(2, {
    id: 2,
    name: "PrecompSource",
    width: 640,
    height: 360,
    pixelAspect: 1,
    frameRate: 30,
    frameDuration: 1 / 30,
    durationSeconds: 3,
    layers: []
  });
  const comp = ae.comps.get(12)!;
  comp.layers.push(
    {
      id: 110,
      name: "Photo",
      type: "footage",
      comment: "",
      locked: false,
      threeD: false,
      selected: false,
      parentId: null,
      sourceId: 500,
      timing: { startTime: 0, inPoint: 0, outPoint: 3 },
      properties: []
    },
    {
      id: 111,
      name: "Nested",
      type: "precomp",
      comment: "",
      locked: false,
      threeD: false,
      selected: false,
      parentId: null,
      sourceId: 2,
      timing: { startTime: 0, inPoint: 0, outPoint: 3 },
      properties: []
    }
  );
  const { call } = await connect(ae);
  const before = await call("ae_inspect_comp", { compId: 12 });
  const photoSummary = (before.data.layers as Record<string, unknown>[]).find((l) => l.id === 110)!;
  assert.equal("guide" in photoSummary, false, "guide omitted when false");
  assert.deepEqual(photoSummary.source, {
    name: "Photo.png",
    width: 1200,
    height: 800,
    kind: "file"
  });
  const nestedSummary = (before.data.layers as Record<string, unknown>[]).find(
    (l) => l.id === 111
  )!;
  assert.deepEqual(nestedSummary.source, {
    name: "PrecompSource",
    width: 640,
    height: 360,
    kind: "comp",
    compId: 2
  });

  const ctx = await capturePlanContext(ae, 12);
  const plan: EditPlan = {
    schemaVersion: 1,
    target: { compId: 12, expectRevision: ctx.revision },
    intent: "Enable guide layer",
    assumptions: [],
    operations: [{ op: "setGuideLayer", layer: { id: 110 }, guide: true }]
  };
  assert.equal(planProblem(plan), undefined);
  const compiled = compilePlan(plan, ctx);
  assert.equal(batchProblem(compiled.batch), undefined);
  const applied = await applyPlan(ae, plan, ctx, { requestId: "layer-info-guide" });
  assert.equal(applied.status, "ok");

  const afterComp = await call("ae_inspect_comp", { compId: 12 });
  const afterLayer = (afterComp.data.layers as Record<string, unknown>[]).find(
    (l) => l.id === 110
  )!;
  assert.equal(afterLayer.guide, true);
  const afterLayers = await call("ae_inspect_layers", { compId: 12, layerIds: [110] });
  assert.equal((afterLayers.data.layers as Record<string, unknown>[])[0]!.guide, true);
});

test("effect layer parameter accepts {self: true} across contracts, compiler, and FakeAe", async () => {
  const ae = new FakeAe();
  const targetLayer = ae.addLayer("shape");
  const ctx = await capturePlanContext(ae, 12);
  const plan: EditPlan = {
    schemaVersion: 1,
    target: { compId: 12, expectRevision: ctx.revision },
    intent: "Gradient wipe with self layer",
    assumptions: [],
    operations: [
      {
        op: "addEffect",
        layer: { id: targetLayer.id },
        effect: "ADBE Gradient Wipe",
        params: { "Gradient Layer": { self: true } }
      }
    ]
  };
  assert.equal(planProblem(plan), undefined);
  const compiled = compilePlan(plan, ctx);
  assert.equal(batchProblem(compiled.batch), undefined);
  const applied = await applyPlan(ae, plan, ctx, { requestId: "layer-info-self" });
  assert.equal(applied.status, "ok");
  const layer = ae.comps.get(12)!.layers.find((l) => l.id === targetLayer.id)!;
  const param = layer.effects![0]!.params!.find((p) => p.matchName === "ADBE Gradient Wipe-0003")!;
  assert.equal(param.value, targetLayer.id);
});

test("STALE_STATE diagnostics name the changed revision part", async () => {
  const base = "r1-abc_123_1_500_2_42_hash1";
  assert.match(describeRevisionMismatch(base, "r1-xyz_999_1_500_2_42_hash1") ?? "", /host session/);
  assert.match(
    describeRevisionMismatch(base, "r1-abc_123_1_501_2_42_hash1") ?? "",
    /native project revision/
  );
  assert.match(
    describeRevisionMismatch(base, "r1-abc_123_1_500_3_42_hash1") ?? "",
    /mutation serial/
  );
  assert.match(
    describeRevisionMismatch(base, "r1-abc_123_1_500_2_42_hash2") ?? "",
    /layer set\/settings signature/
  );
  assert.equal(describeRevisionMismatch(base, "unparseable"), null);

  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const ctx = await capturePlanContext(ae, 12);
  ctx.revision = "r1-abc_123_1_501_2_12_hash1";
  const err = validatePlan(
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: "r1-abc_123_1_500_2_12_hash1" },
      intent: "Stale check",
      assumptions: [],
      operations: [{ op: "rename", layer: { id: layer.id }, name: "X" }]
    },
    ctx
  );
  assert.equal(err?.code, "STALE_STATE");
  assert.match(err?.message ?? "", /native project revision/);
});

test("STALE_STATE tells the model when a comp plan carries a project revision", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const ctx = await capturePlanContext(ae, 12);
  ctx.revision = "r1-abc_123_1_501_2_12_hash1";
  const err = validatePlan(
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: "r1-abc_123_1_501_2_p_hash0" },
      intent: "Comp plan with project revision",
      assumptions: [],
      operations: [{ op: "rename", layer: { id: layer.id }, name: "X" }]
    },
    ctx
  );
  assert.equal(err?.code, "STALE_STATE");
  assert.equal(
    err?.message,
    "That is the project revision; comp plans need the comp's revision from createdCompRevisions or ae_inspect_comp."
  );

  // Also works with FakeAe's short project revision format.
  const liveCtx = await capturePlanContext(ae, 12);
  const fakeErr = validatePlan(
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: ae.revision("p") },
      intent: "Comp plan with fake project revision",
      assumptions: [],
      operations: [{ op: "rename", layer: { id: layer.id }, name: "Y" }]
    },
    liveCtx
  );
  assert.equal(fakeErr?.code, "STALE_STATE");
  assert.equal(
    fakeErr?.message,
    "That is the project revision; comp plans need the comp's revision from createdCompRevisions or ae_inspect_comp."
  );
});
