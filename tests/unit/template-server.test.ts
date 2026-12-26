import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { EditPlan } from "@motion-mcp/contracts";
import { setExpressionsOverride, type PlanHost } from "@motion-mcp/core";
import { createAeMcpServer, LIST_TEMPLATES_TOOL } from "../../apps/mcp-server/src/server";
import { FakeAe } from "../fake-ae/fake-ae";
import slideInJson from "../../templates/slide-in.json";
import gridJson from "../../templates/grid.json";
import floatRigJson from "../../templates/float-rig.json";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);

const approved = (json: Record<string, unknown>): Record<string, unknown> => ({
  ...json,
  status: "approved",
  approvedAt: "2026-12-30"
});

async function connect(ae: PlanHost, options: Record<string, unknown> = {}) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, {
    skills: { dir: "/nonexistent/skills" },
    ...options
  }).connect(serverSide);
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

function plan(inspection: { compId: number; revision: string }, operations: unknown[]): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId: inspection.compId, expectRevision: inspection.revision },
    intent: "Template test plan",
    assumptions: [],
    operations: operations as EditPlan["operations"]
  };
}

const BUNDLED_IDS = [
  "circle",
  "column",
  "fade-out",
  "float-rig",
  "grid",
  "logo-reveal",
  "lower-third",
  "pop-in",
  "row",
  "scale-in",
  "scale-out",
  "slide-in",
  "slide-out",
  "spin-loop",
  "stack",
  "stagger-in",
  "typewriter"
];

test("ae_list_templates is offered only while a template is available", async () => {
  // Bundled templates are drafts: without the developer switch the tool stays out.
  const plain = await connect(new FakeAe());
  const plainTools = (await plain.client.listTools()).tools.map((tool) => tool.name);
  assert.ok(!plainTools.includes(LIST_TEMPLATES_TOOL));
  // The advice to use templates names that tool, so it stays out too.
  assert.ok(!plain.client.getInstructions()!.includes(LIST_TEMPLATES_TOOL));
  // The developer switch offers the drafts.
  const drafts = await connect(new FakeAe(), { templateDrafts: true });
  assert.ok(drafts.client.getInstructions()!.includes(LIST_TEMPLATES_TOOL));
  const draftTools = (await drafts.client.listTools()).tools;
  const tool = draftTools.find((entry) => entry.name === LIST_TEMPLATES_TOOL)!;
  assert.match(tool.description!, /Available: circle, column, fade-out, float-rig, grid/);
  // Injected templates are offered without the switch.
  const injected = await connect(new FakeAe(), { templates: [approved(slideInJson)] });
  const injectedTools = (await injected.client.listTools()).tools.map((entry) => entry.name);
  assert.ok(injectedTools.includes(LIST_TEMPLATES_TOOL));
  // The environment switch works too.
  process.env.MOTION_MCP_TEMPLATE_DRAFTS = "1";
  try {
    const env = await connect(new FakeAe());
    const envTools = (await env.client.listTools()).tools.map((entry) => entry.name);
    assert.ok(envTools.includes(LIST_TEMPLATES_TOOL));
  } finally {
    delete process.env.MOTION_MCP_TEMPLATE_DRAFTS;
  }
});

test("ae_list_templates lists compact entries and adds the summary only for one id", async () => {
  const { call } = await connect(new FakeAe(), { templateDrafts: true });
  const all = await call(LIST_TEMPLATES_TOOL);
  assert.equal(all.isError, false);
  const templates = all.data.templates as Record<string, unknown>[];
  assert.deepEqual(templates.map((template) => template.id).sort(), [...BUNDLED_IDS].sort());
  // The list carries the description for the AI but not the one-line summary.
  assert.ok(templates.every((template) => typeof template.description === "string"));
  assert.ok(templates.every((template) => !("summary" in template)));
  const fade = templates.find((template) => template.id === "fade-out")!;
  assert.equal(fade.name, "Fade out");
  assert.equal(fade.category, "exit");
  assert.equal(fade.status, "draft");
  assert.deepEqual(fade.targets, { type: "any", min: 1, max: 50 });
  assert.equal(fade.anchor, "out");
  const params = fade.params as Record<string, unknown>[];
  assert.deepEqual(
    params.map((param) => param.name),
    ["duration", "stagger"]
  );
  assert.equal(params[0]!.type, "frames");
  assert.match(params[0]!.hint as string, /^frames; default [0-9.]+ s$/);
  const byCategory = await call(LIST_TEMPLATES_TOOL, { category: "layout" });
  assert.deepEqual(
    (byCategory.data.templates as Record<string, unknown>[]).map((template) => template.id),
    ["circle", "column", "grid", "row", "stack"]
  );
  // A single-id reply adds the summary line for the user.
  const byId = await call(LIST_TEMPLATES_TOOL, { id: "fade-out" });
  const one = (byId.data.templates as Record<string, unknown>[])[0]!;
  assert.equal(one.id, "fade-out");
  assert.equal(typeof one.summary, "string");
  assert.ok((one.summary as string).length <= 60);
  await assert.rejects(call(LIST_TEMPLATES_TOOL, { id: "nope" }), /Unknown template id/);
  await assert.rejects(call(LIST_TEMPLATES_TOOL, { category: 3 }));
});

test("ae_list_templates never waits for After Effects", async () => {
  const broken: PlanHost = {
    request: () => Promise.reject(new Error("no AE"))
  };
  const { call } = await connect(broken, { templates: [approved(slideInJson)] });
  const result = await call(LIST_TEMPLATES_TOOL);
  assert.equal(result.isError, false);
  assert.equal((result.data.templates as unknown[]).length, 1);
});

test("apply expands a template, warns with the note and applies the expanded plan", async () => {
  const ae = new FakeAe(30);
  const target = ae.addLayer("text");
  const { call } = await connect(ae, { templates: [approved(slideInJson)] });
  const inspection = await call("ae_inspect_comp");
  const result = await call("ae_apply_plan", {
    plan: plan(inspection.data, [
      {
        op: "applyTemplate",
        template: "slide-in",
        layers: [{ id: target.id }],
        params: { duration: 10, stagger: 0 }
      }
    ])
  });
  assert.equal(result.isError, false, JSON.stringify(result.data));
  assert.equal(result.data.status, "ok");
  assert.ok(
    (result.data.warnings as string[]).some((warning) =>
      /applyTemplate slide-in.*became operations/.test(warning)
    ),
    JSON.stringify(result.data.warnings)
  );
  const opacity = target.properties.find((property) => property.path.at(-1) === "ADBE Opacity")!;
  assert.equal(opacity.keys.length, 2);
  // Dry run expands and compiles without mutating.
  const fresh = await call("ae_inspect_comp");
  const dry = await call("ae_apply_plan", {
    plan: plan(fresh.data, [
      {
        op: "applyTemplate",
        template: "slide-in",
        layers: [{ id: target.id }],
        params: { duration: 10, stagger: 0 },
        frame: 20
      }
    ]),
    dryRun: true
  });
  assert.equal(dry.isError, false, JSON.stringify(dry.data));
  assert.equal(dry.data.data.dryRun, true);
  assert.equal(opacity.keys.length, 2);
});

test("apply measures only the needed boxes and runs grid through the server", async () => {
  const ae = new FakeAe(30);
  const a = ae.addLayer("text");
  const b = ae.addLayer("text");
  const reads: string[] = [];
  const counting: PlanHost = {
    request: (request, pin) => {
      reads.push(request.method + JSON.stringify(request.params));
      return ae.request(request, pin);
    }
  };
  const { call } = await connect(counting, { templates: [approved(gridJson)] });
  const inspection = await call("ae_inspect_comp");
  const result = await call("ae_apply_plan", {
    plan: plan(inspection.data, [
      {
        op: "applyTemplate",
        template: "grid",
        layers: [{ id: a.id }, { id: b.id }]
      }
    ])
  });
  assert.equal(result.isError, false, JSON.stringify(result.data));
  assert.equal(result.data.status, "ok");
  // The measure reads name measureFrame; the plain context capture does not.
  const measures = reads.filter((read) => read.includes("measureFrame"));
  assert.ok(measures.length >= 1, JSON.stringify(reads));
  assert.ok(measures.every((read) => read.includes("inspectLayers")));
});

test("a revision change during the measuring reads is STALE_STATE (review 8h)", async () => {
  const ae = new FakeAe(30);
  const a = ae.addLayer("text");
  const b = ae.addLayer("text");
  // A host whose revision moves while the template boxes are measured.
  const bumping: PlanHost = {
    request: async (request, pin) => {
      const reply = await ae.request(request, pin);
      if (
        request.method === "inspectLayers" &&
        "measureFrame" in request.params &&
        request.params.measureFrame !== undefined
      )
        reply.result.revision = "r1-bumped-during-measure";
      return reply;
    }
  };
  const { call } = await connect(bumping, { templates: [approved(gridJson)] });
  const inspection = await call("ae_inspect_comp");
  const result = await call("ae_apply_plan", {
    plan: plan(inspection.data, [
      {
        op: "applyTemplate",
        template: "grid",
        layers: [{ id: a.id }, { id: b.id }]
      }
    ])
  });
  assert.equal(result.isError, true, JSON.stringify(result.data));
  assert.equal(result.data.error.code, "STALE_STATE");
  assert.match(result.data.error.message, /changed while template boxes were measured/);
});

test("errors after expansion report the caller index and name the template", async () => {
  const ae = new FakeAe(30);
  const target = ae.addLayer("text");
  const { call } = await connect(ae, { templates: [approved(floatRigJson)] });
  const inspection = await call("ae_inspect_comp");
  // Expressions are off: the existing rule refuses the expanded setExpression,
  // reported at the caller's operation index with the template named.
  const result = await call("ae_apply_plan", {
    plan: plan(inspection.data, [
      { op: "rename", layer: { id: target.id }, name: "Before" },
      { op: "applyTemplate", template: "float-rig", layers: [{ id: target.id }] }
    ])
  });
  assert.equal(result.isError, true);
  assert.equal(result.data.error.code, "UNSUPPORTED");
  assert.equal(result.data.error.operationIndex, 1);
  assert.match(result.data.error.message, /setExpression is off/);
  assert.match(result.data.error.message, /from template "float-rig" at operation 1/);
  // An expansion refusal also carries the caller index.
  const fresh = await call("ae_inspect_comp");
  const bad = await call("ae_apply_plan", {
    plan: plan(fresh.data, [
      {
        op: "applyTemplate",
        template: "float-rig",
        layers: [{ id: target.id }],
        params: { height: 5000 }
      }
    ])
  });
  assert.equal(bad.isError, true);
  assert.equal(bad.data.error.operationIndex, 0);
  assert.match(bad.data.error.message, /Template "float-rig"/);
  assert.match(bad.data.error.message, /above its maximum/);
});

test("a plan without applyTemplate behaves as before", async () => {
  const ae = new FakeAe(30);
  const target = ae.addLayer("text");
  const { call } = await connect(ae, { templates: [approved(slideInJson)] });
  const inspection = await call("ae_inspect_comp");
  const result = await call("ae_apply_plan", {
    plan: plan(inspection.data, [
      { op: "setProperty", layer: { id: target.id }, property: "opacity", value: 50 }
    ])
  });
  assert.equal(result.isError, false, JSON.stringify(result.data));
  assert.equal(result.data.status, "ok");
  assert.ok(
    !(result.data.warnings as string[]).some((warning) => warning.includes("applyTemplate"))
  );
});
