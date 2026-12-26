import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { agentError } from "@motion-mcp/contracts";
import { MotionAgentError, type PlanHost } from "@motion-mcp/core";
import { decodePng } from "@motion-mcp/visual";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { card } from "../../fixtures/plans";

interface ProofCallResult {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  isError?: boolean;
}
async function connect(host: PlanHost) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(host, {
    skills: { dir: "/nonexistent/skills" },
    templatePaths: { dir: "/nonexistent/templates" }
  }).connect(serverSide);
  const client = new Client({ name: "proof-test", version: "0.0.0" });
  await client.connect(clientSide);
  return (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args }) as Promise<ProofCallResult>;
}
function bodyOf(result: ProofCallResult): Record<string, any> {
  return JSON.parse((result.content[0] as { text: string }).text);
}
function imageCount(result: ProofCallResult): number {
  return result.content.filter((item) => item.type === "image").length;
}
const mutations = (ae: FakeAe) => ae.requests.filter((r) => r.method === "applyBatch").length;
const renders = (ae: FakeAe) => ae.requests.filter((r) => r.method === "renderFrame").length;

async function inspect(
  call: (name: string, args?: Record<string, unknown>) => Promise<ProofCallResult>
) {
  return bodyOf(await call("ae_inspect_comp", { compId: 12 })) as {
    compId: number;
    revision: string;
  };
}
function compPlan(inspection: { compId: number; revision: string }, operations: unknown[]) {
  return {
    schemaVersion: 1,
    target: { compId: inspection.compId, expectRevision: inspection.revision },
    intent: "Proof test plan",
    assumptions: [],
    operations
  };
}

test("a changed plan returns proof data and one before | after | difference image", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const inspection = await inspect(call);
  const result = await call("ae_apply_plan", {
    plan: compPlan(inspection, [card]),
    proofFrame: 0
  });
  assert.notEqual(result.isError, true, JSON.stringify(bodyOf(result)));
  const body = bodyOf(result);
  assert.equal(body.status, "ok");
  // The fake renders each layer as a white column at x = (index * 7 + frame) % 64:
  // the new layer takes index 0, pushing the old one to x = 7 (rows 0-3).
  assert.deepEqual(body.data.proof, {
    frame: 0,
    changed: true,
    changedPercent: 0.17,
    bounds: [7, 0, 8, 4]
  });
  assert.equal(imageCount(result), 1);
  const image = decodePng(Buffer.from((result.content[1] as { data: string }).data, "base64"));
  // before | after | difference at the rendered 64x36, 4 px gaps, under 1024.
  assert.deepEqual([image.width, image.height], [200, 36]);
  // One render before the mutation, one after; the plan applied in between.
  assert.equal(renders(ae), 2);
  assert.equal(mutations(ae), 1);
  const methods = ae.requests.map((request) => request.method);
  assert.ok(
    methods.indexOf("renderFrame") < methods.indexOf("applyBatch") &&
      methods.indexOf("applyBatch") < methods.lastIndexOf("renderFrame"),
    "renders bracket the mutation"
  );
});

test("an invisible edit reports changed false with a warning and no image", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const call = await connect(ae);
  const inspection = await inspect(call);
  const result = await call("ae_apply_plan", {
    plan: compPlan(inspection, [
      {
        op: "setKeyframes",
        layer: { id: layer.id },
        property: "opacity",
        keys: [
          { frame: 5, value: 0, ease: "linear" },
          { frame: 20, value: 100, ease: "linear" }
        ]
      }
    ]),
    proofFrame: 0
  });
  assert.notEqual(result.isError, true, JSON.stringify(bodyOf(result)));
  const body = bodyOf(result);
  assert.equal(body.status, "ok");
  assert.deepEqual(body.data.proof, {
    frame: 0,
    changed: false,
    changedPercent: 0,
    bounds: null
  });
  assert.ok(
    body.warnings.includes(
      "Check: the picture did not change at frame 0; the edit may be hidden, off its time range or have no visible effect."
    ),
    JSON.stringify(body.warnings)
  );
  assert.equal(imageCount(result), 0);
  assert.equal(mutations(ae), 1);
});

test("a failed before render applies nothing", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const host: PlanHost = {
    request: (request, pin) =>
      request.method === "renderFrame"
        ? Promise.reject(new MotionAgentError(agentError("RENDER_FAILED", "Proof render failed.")))
        : ae.request(request, pin)
  };
  const call = await connect(host);
  const inspection = await inspect(call);
  const result = await call("ae_apply_plan", {
    plan: compPlan(inspection, [card]),
    proofFrame: 0
  });
  assert.equal(result.isError, true);
  assert.equal(bodyOf(result).error.code, "RENDER_FAILED");
  assert.equal(mutations(ae), 0);
  assert.equal(ae.comps.get(12)!.layers.length, 1);
});

test("a failed after render leaves the applied plan ok with a warning", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  let count = 0;
  const host: PlanHost = {
    request: (request, pin) =>
      request.method === "renderFrame" && ++count > 1
        ? Promise.reject(new MotionAgentError(agentError("RENDER_FAILED", "After render failed.")))
        : ae.request(request, pin)
  };
  const call = await connect(host);
  const inspection = await inspect(call);
  const result = await call("ae_apply_plan", {
    plan: compPlan(inspection, [card]),
    proofFrame: 0
  });
  assert.notEqual(result.isError, true, JSON.stringify(bodyOf(result)));
  const body = bodyOf(result);
  assert.equal(body.status, "ok");
  assert.equal(body.data.proof, undefined);
  assert.ok(
    body.warnings.some((warning: string) => /change proof is unavailable/.test(warning)),
    JSON.stringify(body.warnings)
  );
  assert.equal(imageCount(result), 0);
  assert.equal(mutations(ae), 1, "the plan still applied");
  assert.equal(ae.comps.get(12)!.layers.length, 2);
});

test("proofFrame refusals: project target, dryRun, bad values, past the comp end", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const inspection = await inspect(call);
  const status = bodyOf(await call("ae_status"));
  // Project target: InvalidParams before anything runs.
  await assert.rejects(
    call("ae_apply_plan", {
      plan: {
        schemaVersion: 1,
        target: { project: true, expectRevision: status.projectRevision },
        intent: "Project plan",
        assumptions: [],
        operations: [
          { op: "createComp", ref: "intro", size: [1920, 1080], frameRate: 30, durationFrames: 150 }
        ]
      },
      proofFrame: 0
    })
  );
  // With dryRun: InvalidParams.
  await assert.rejects(
    call("ae_apply_plan", { plan: compPlan(inspection, [card]), dryRun: true, proofFrame: 0 })
  );
  // Not a non-negative integer: InvalidParams.
  await assert.rejects(
    call("ae_apply_plan", { plan: compPlan(inspection, [card]), proofFrame: -1 })
  );
  await assert.rejects(
    call("ae_apply_plan", { plan: compPlan(inspection, [card]), proofFrame: 1.5 })
  );
  // Past the comp end (the fake comp runs 60 frames): INVALID_VALUE, nothing applied.
  const past = await call("ae_apply_plan", {
    plan: compPlan(inspection, [card]),
    proofFrame: 60
  });
  assert.equal(past.isError, true);
  assert.equal(bodyOf(past).error.code, "INVALID_VALUE");
  assert.equal(mutations(ae), 0);
  assert.equal(renders(ae), 0, "the frame check runs before any render");
});

test("without proofFrame no renderFrame request is made", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const inspection = await inspect(call);
  const result = await call("ae_apply_plan", { plan: compPlan(inspection, [card]) });
  assert.notEqual(result.isError, true, JSON.stringify(bodyOf(result)));
  assert.equal(bodyOf(result).data.proof, undefined);
  assert.equal(imageCount(result), 0);
  assert.equal(renders(ae), 0);
  assert.equal(mutations(ae), 1);
});
