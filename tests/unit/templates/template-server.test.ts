import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { EditPlan, TemplateFile } from "@motion-mcp/contracts";
import {
  approveTemplate,
  saveDraftTemplate,
  setExpressionsOverride,
  type PlanHost
} from "@motion-mcp/core";
import {
  createAeMcpServer,
  LIST_TEMPLATES_TOOL,
  SAVE_TEMPLATE_TOOL
} from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import slideInJson from "../../fixtures/templates/slide-in.json";
import gridJson from "../../fixtures/templates/grid.json";
import floatRigJson from "../../fixtures/templates/float-rig.json";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);

const approved = (json: Record<string, unknown>): Record<string, unknown> => ({
  ...json,
  status: "approved",
  approvedAt: "2026-12-30"
});

// Tests never read the real user library: a nonexistent dir unless a test
// passes its own temporary one.
async function connect(ae: PlanHost, options: Record<string, unknown> = {}) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, {
    skills: { dir: "/nonexistent/skills" },
    templatePaths: { dir: "/nonexistent/templates" },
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

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "motion-mcp-templates-test-"));
}

test("ae_list_templates is offered only while a template is available", async () => {
  // No library, nothing injected: the tool and the advice stay out.
  const plain = await connect(new FakeAe());
  const plainTools = (await plain.client.listTools()).tools.map((tool) => tool.name);
  assert.ok(!plainTools.includes(LIST_TEMPLATES_TOOL));
  assert.ok(!plain.client.getInstructions()!.includes(LIST_TEMPLATES_TOOL));
  // Injected templates are offered without any switch.
  const injected = await connect(new FakeAe(), { templates: [approved(slideInJson)] });
  const injectedTools = (await injected.client.listTools()).tools.map((entry) => entry.name);
  assert.ok(injectedTools.includes(LIST_TEMPLATES_TOOL));
  // A draft in the library is not offered; the developer switch offers it.
  const dir = tempDir();
  try {
    saveDraftTemplate(slideInJson as unknown as TemplateFile, { dir });
    const drafts = await connect(new FakeAe(), { templatePaths: { dir } });
    const draftTools = (await drafts.client.listTools()).tools.map((entry) => entry.name);
    assert.ok(!draftTools.includes(LIST_TEMPLATES_TOOL));
    const switched = await connect(new FakeAe(), {
      templatePaths: { dir },
      templateDrafts: true
    });
    const switchedTools = (await switched.client.listTools()).tools.map((entry) => entry.name);
    assert.ok(switchedTools.includes(LIST_TEMPLATES_TOOL));
    const tool = (await switched.client.listTools()).tools.find(
      (entry) => entry.name === LIST_TEMPLATES_TOOL
    )!;
    assert.match(tool.description!, /Available: slide-in/);
    // The environment switch works too.
    process.env.MOTION_MCP_TEMPLATE_DRAFTS = "1";
    try {
      const env = await connect(new FakeAe(), { templatePaths: { dir } });
      const envTools = (await env.client.listTools()).tools.map((entry) => entry.name);
      assert.ok(envTools.includes(LIST_TEMPLATES_TOOL));
    } finally {
      delete process.env.MOTION_MCP_TEMPLATE_DRAFTS;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a template approved between two calls is offered and applies without a new connection", async () => {
  const dir = tempDir();
  try {
    const ae = new FakeAe(30);
    const target = ae.addLayer("text");
    const { client, call } = await connect(ae, { templatePaths: { dir } });
    const toolsBefore = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(!toolsBefore.includes(LIST_TEMPLATES_TOOL));
    assert.equal((await call("ae_capabilities")).data.templates, 0);
    // A draft appears on disk: still not offered.
    saveDraftTemplate(slideInJson as unknown as TemplateFile, { dir });
    const toolsDraft = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(!toolsDraft.includes(LIST_TEMPLATES_TOOL));
    // The user approves it in the panel: offered and applicable at once.
    approveTemplate("slide-in", { dir }, new Date("2026-12-30T00:00:00Z"));
    const toolsAfter = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(toolsAfter.includes(LIST_TEMPLATES_TOOL));
    assert.equal((await call("ae_capabilities")).data.templates, 1);
    const listed = await call(LIST_TEMPLATES_TOOL);
    assert.equal(listed.isError, false);
    assert.deepEqual(
      (listed.data.templates as Record<string, unknown>[]).map((template) => template.id),
      ["slide-in"]
    );
    const inspection = await call("ae_inspect_comp");
    const applied = await call("ae_apply_plan", {
      plan: plan(inspection.data, [
        {
          op: "applyTemplate",
          template: "slide-in",
          layers: [{ id: target.id }],
          params: { duration: 10, stagger: 0 }
        }
      ])
    });
    assert.equal(applied.isError, false, JSON.stringify(applied.data));
    assert.equal(applied.data.status, "ok");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ae_list_templates lists compact entries and adds the summary only for one id", async () => {
  const { call } = await connect(new FakeAe(), {
    templates: [approved(slideInJson), approved(gridJson), approved(floatRigJson)]
  });
  const all = await call(LIST_TEMPLATES_TOOL);
  assert.equal(all.isError, false);
  const templates = all.data.templates as Record<string, unknown>[];
  assert.deepEqual(templates.map((template) => template.id).sort(), [
    "float-rig",
    "grid",
    "slide-in"
  ]);
  // The list carries the description for the AI but not the one-line summary.
  assert.ok(templates.every((template) => typeof template.description === "string"));
  assert.ok(templates.every((template) => !("summary" in template)));
  const slide = templates.find((template) => template.id === "slide-in")!;
  assert.equal(slide.name, "Slide in");
  assert.equal(slide.category, "entrance");
  assert.equal(slide.status, "approved");
  assert.deepEqual(slide.targets, { type: "any", min: 1, max: 50 });
  assert.equal(slide.anchor, "in");
  const params = slide.params as Record<string, unknown>[];
  assert.deepEqual(
    params.map((param) => param.name),
    ["from", "distance", "next", "duration", "fade", "stagger"]
  );
  assert.equal(params[3]!.type, "frames");
  assert.match(params[3]!.hint as string, /^frames; default [0-9.]+ s$/);
  const byCategory = await call(LIST_TEMPLATES_TOOL, { category: "layout" });
  assert.deepEqual(
    (byCategory.data.templates as Record<string, unknown>[]).map((template) => template.id),
    ["grid"]
  );
  // A single-id reply adds the summary line for the user.
  const byId = await call(LIST_TEMPLATES_TOOL, { id: "slide-in" });
  const one = (byId.data.templates as Record<string, unknown>[])[0]!;
  assert.equal(one.id, "slide-in");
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

test("ae_save_template measures the fake AE layers into a draft in the library", async () => {
  const dir = tempDir();
  try {
    const ae = new FakeAe(30);
    const layer = ae.addLayer("text");
    const { call } = await connect(ae, { templatePaths: { dir } });
    // Give the layer a slide: position and opacity keys through a real plan.
    const inspection = await call("ae_inspect_comp");
    const keyed = await call("ae_apply_plan", {
      plan: plan(inspection.data, [
        {
          op: "setKeyframes",
          layer: { id: layer.id },
          property: "position",
          keys: [
            { frame: 0, value: [540, 1000], ease: "linear" },
            { frame: 16, value: [540, 960], ease: "linear" }
          ]
        },
        {
          op: "setKeyframes",
          layer: { id: layer.id },
          property: "opacity",
          keys: [
            { frame: 0, value: 0, ease: "linear" },
            { frame: 4, value: 100, ease: "linear" }
          ]
        }
      ])
    });
    assert.equal(keyed.isError, false, JSON.stringify(keyed.data));
    const saved = await call(SAVE_TEMPLATE_TOOL, {
      layers: [layer.id],
      name: "My slide",
      category: "entrance",
      summary: "Slides up and fades in",
      description: "The user's own slide, measured from one layer."
    });
    assert.equal(saved.isError, false, JSON.stringify(saved.data));
    assert.equal(saved.data.id, "my-slide");
    assert.equal(saved.data.name, "My slide");
    assert.equal(saved.data.status, "draft");
    assert.deepEqual(saved.data.kept, ["position", "opacity"]);
    assert.deepEqual(
      (saved.data.params as Record<string, unknown>[]).map((param) => param.name),
      ["amount", "speed", "stagger"]
    );
    assert.equal(
      saved.data.next,
      'The user previews and approves it in the panel: "⋯" > Templates.'
    );
    // The draft is on disk but not offered: only approved templates are.
    // (The tool itself answers an empty list; offering is decided by tools/list.)
    const listed = await call(LIST_TEMPLATES_TOOL);
    assert.equal(listed.isError, false);
    assert.deepEqual(listed.data.templates, []);
    const tools = (await call("ae_capabilities")).data.templates;
    assert.equal(tools, 0);
    // Saving the same name again refuses with the library's reason.
    const duplicate = await call(SAVE_TEMPLATE_TOOL, {
      layers: [layer.id],
      name: "My slide",
      category: "entrance",
      summary: "Slides up and fades in",
      description: "The user's own slide, measured from one layer."
    });
    assert.equal(duplicate.isError, true);
    assert.match(duplicate.data.error.message, /already have a template called My slide/);
    // A layer without usable keys refuses with the measure's reason.
    const plain = ae.addLayer("text");
    const noKeys = await call(SAVE_TEMPLATE_TOOL, {
      layers: [plain.id],
      name: "Nothing",
      category: "entrance",
      summary: "No keys here",
      description: "A layer without animation."
    });
    assert.equal(noKeys.isError, true);
    assert.match(noKeys.data.error.message, /no usable keys/);
    // Bad arguments are protocol errors, not tool errors.
    await assert.rejects(
      call(SAVE_TEMPLATE_TOOL, {
        layers: [layer.id],
        name: "Bad",
        category: "wipe",
        summary: "s",
        description: "d"
      })
    );
    await assert.rejects(
      call(SAVE_TEMPLATE_TOOL, {
        layers: [],
        name: "Bad",
        category: "entrance",
        summary: "s",
        description: "d"
      })
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
