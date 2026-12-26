import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  BATCH_CONTRACT,
  DETAIL_OPERATIONS,
  listCoveredOwnerActions,
  BUILD_ID,
  EDIT_PLAN_SCHEMA,
  agentError,
  expressionTextProblem,
  planProblem,
  type EditPlan,
  type ToolResult
} from "@motion-mcp/contracts";
import {
  MotionAgentError,
  applyPlan,
  capturePlanContext,
  setExpressionsOverride,
  type AuditEntry
} from "@motion-mcp/core";
import { catalogParam, effectParamValue } from "../../../packages/core/src/plan-effects";
import {
  createAeMcpServer,
  EFFECTS_GUIDE_URI,
  RECIPES_GUIDE_URI,
  EXPRESSIONS_GUIDE_URI,
  GUIDE_URI,
  OWNER_TOOLS_GUIDE_URI,
  SCENE_GUIDE_URI,
  RECREATION_GUIDE_URI,
  SELF_CHECK_URI,
  TEMPLATES_GUIDE_URI,
  SERVER_INSTRUCTIONS,
  TOOLS,
  INSPECT_LAYERS_CHARS
} from "../../../apps/mcp-server/src/server";
import {
  DESCRIBE_EFFECT_SCHEMA,
  EFFECT_CATALOG,
  LIST_EFFECTS_SCHEMA,
  findCatalogEffect
} from "@motion-mcp/contracts/effects";
import { FakeAe } from "../../fake-ae/fake-ae";
import { card, title } from "../../fixtures/plans";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);
async function connect(
  ae: FakeAe,
  audit?: AuditEntry[],
  skills: { dir: string; settings?: string } = { dir: "/nonexistent/skills" }
) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, {
    ...(audit ? { audit: (entry) => void audit.push(entry) } : {}),
    // The owner's own skills and template library must not change these tests.
    skills,
    templatePaths: { dir: "/nonexistent/templates" }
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
    intent: "MCP test plan",
    assumptions: [],
    operations: operations as EditPlan["operations"]
  };
}
const mutations = (ae: FakeAe) => ae.requests.filter((r) => r.method === "applyBatch").length;

test("lists exactly the Stage 3-4 tools with the contracts' EditPlan schema and instructions", async () => {
  const { client } = await connect(new FakeAe());
  const tools = (await client.listTools()).tools;
  assert.deepEqual(
    tools.map((tool) => tool.name),
    [
      "ae_status",
      "ae_capabilities",
      "ae_inspect_comp",
      "ae_explain_comp",
      "ae_list_comps",
      "ae_list_items",
      "ae_inspect_layers",
      "ae_render_frame",
      "ae_compare_frames",
      "ae_motion_graph",
      "ae_analyze_motion",
      "ae_list_fonts",
      "ae_list_effects",
      "ae_describe_effect",
      "ae_apply_plan",
      "ae_build_scene",
      "ae_undo_last",
      "ae_save_template",
      "ae_export_video",
      "ae_checkpoint",
      "ae_check_project"
    ]
  );
  const apply = tools.find((tool) => tool.name === "ae_apply_plan")!;
  // Compact definitions (Stage 10, D23): core operations carry full signatures
  // inline; detail operations are listed by name and fetched via ae_capabilities {ops}.
  const detailSet = new Set<string>(DETAIL_OPERATIONS);
  const operations = (EDIT_PLAN_SCHEMA.properties.operations as { items: { oneOf: unknown[] } })
    .items.oneOf;
  // setExpression is listed only while expressions are enabled (D15).
  assert.ok(!apply.description!.includes("setExpression"));
  for (const schema of operations) {
    const name = (schema as { properties: { op: { const: string } } }).properties.op.const;
    if (detailSet.has(name)) {
      assert.ok(!apply.description!.includes('{op: "' + name + '"'));
      if (name !== "setExpression") assert.ok(apply.description!.includes(name));
    } else {
      assert.ok(apply.description!.includes('{op: "' + name + '"'));
    }
  }
  // Deduplicated descriptions + complete overrides/list_items schemas: about
  // 17,344 chars after the cameras/lights batch (2 operations, 31 option
  // aliases, #RRGGBB light color) raised the old ~16,970 (+~1% headroom);
  // about 17,437 with copyLayers, setExpression vector and the paths section;
  // about 17,789 with the ae_render_frame sheet input, about 17,946 with proofFrame;
  // about 19,410 with ae_motion_graph and ae_analyze_motion;
  // about 19,940 with the defaults the inspection replies leave out;
  // about 21,280 with ae_save_template (the one tool this guardrail grew for);
  // about 21,331 with the force flag on ae_render_frame and ae_compare_frames;
  // about 21,369 naming the autoOrient/stretch/timeRemap reply defaults.
  // about 22,460 with ae_export_video (the one tool this guardrail grew for);
  // about 23,115 with ae_checkpoint (the one tool this guardrail grew for);
  // about 23,735 with ae_check_project (the one tool this guardrail grew for).
  assert.ok(
    JSON.stringify(tools).length < 23800,
    `tool definitions stay compact (${JSON.stringify(tools).length} chars)`
  );
  assert.ok(!apply.description!.includes("MaskSpec ="));
  assert.ok(!client.getInstructions()!.includes("vertex count"));
  assert.ok(TOOLS.every((tool) => tool.inputSchema.type === "object"));
  assert.ok(!tools.some((tool) => /raw/.test(tool.name)));
  assert.match(client.getInstructions()!, /never send scripts/);
});
test("tool definitions stay compact when expressions are enabled", async () => {
  setExpressionsOverride(true);
  try {
    const { client } = await connect(new FakeAe());
    const { tools } = await client.listTools();
    const apply = tools.find((tool) => tool.name === "ae_apply_plan")!;
    assert.ok(!apply.description!.includes('{op: "setExpression"'));
    assert.ok(apply.description!.includes("setExpression"));
    // Stage 17 D23 + D28: detail op names are listed, signatures on demand.
    // about 23,750 with ae_check_project and expressions ON.
    assert.ok(
      JSON.stringify(tools).length < 23820,
      `tool definitions with expressions ON stay compact (${JSON.stringify(tools).length} chars)`
    );
  } finally {
    setExpressionsOverride(undefined);
  }
});
test("status, inspection and fonts are read-only and carry the fences a plan needs", async () => {
  const ae = new FakeAe(),
    user = ae.addLayer("text", "User comment");
  user.name = "Headline";
  const { call } = await connect(ae);
  const status = await call("ae_status");
  assert.equal(status.isError, false);
  assert.match(status.data.projectRevision, /^r1-/);
  const inspection = await call("ae_inspect_comp");
  assert.equal(inspection.data.compId, 12);
  assert.equal(inspection.data.revision, ae.revision(12));
  assert.equal(inspection.data.layers[0].name, "Headline");
  assert.equal(inspection.data.layers[0].id, user.id);
  assert.equal(inspection.data.layers[0].keyed, undefined);
  assert.equal(inspection.data.layers[0].properties, undefined);
  const detail = await call("ae_inspect_layers", { layerIds: [user.id] });
  assert.equal(detail.data.revision, ae.revision(12));
  assert.equal(detail.data.source, "layerIds");
  assert.ok(Array.isArray(detail.data.layers[0].properties));
  const fonts = await call("ae_list_fonts", { query: "optima|arial" });
  assert.deepEqual(fonts.data.families, [{ family: "ArialMT", styles: { Regular: "ArialMT" } }]);
  assert.equal(mutations(ae), 0);
});
test("an MCP plan equals the direct core call on an identical fake", async () => {
  const viaMcp = new FakeAe(),
    direct = new FakeAe();
  const { call } = await connect(viaMcp);
  const inspection = await call("ae_inspect_comp");
  const source = plan(inspection.data, [
    title,
    card,
    {
      op: "setKeyframes",
      layer: { ref: "title" },
      property: "position",
      keys: [
        { frame: 0, value: [960, 700], ease: "easeOut" },
        { frame: 15, value: [960, 500], ease: "easeIn" }
      ]
    }
  ]);
  const mcp = await call("ae_apply_plan", { plan: source });
  assert.equal(mcp.isError, false, JSON.stringify(mcp.data));
  const context = await capturePlanContext(direct, 12);
  const core = await applyPlan(
    direct,
    { ...source, target: { compId: 12, expectRevision: context.revision } },
    context,
    {
      requestId: "direct"
    }
  );
  const strip = (result: ToolResult) => {
    const {
      requestId: _r,
      durationMs: _d,
      hostSessionId: _h,
      revision: _v,
      warnings: _w,
      data,
      ...rest
    } = result;
    const { compId: _c, ...shape } = data as Record<string, unknown>;
    return { ...rest, data: shape };
  };
  assert.deepEqual(strip(mcp.data as ToolResult), strip(core));
  assert.ok((mcp.data as ToolResult).warnings.some((warning) => /Ctrl\+Z/.test(warning)));
  assert.deepEqual(
    viaMcp.comps.get(12)!.layers.map((layer) => [layer.name, layer.type]),
    direct.comps.get(12)!.layers.map((layer) => [layer.name, layer.type])
  );
});
test("dry run, stale revisions, raw scripts and invalid plans never mutate", async () => {
  const ae = new FakeAe();
  const edited = ae.addLayer("shape");
  const { call } = await connect(ae);
  const inspection = await call("ae_inspect_comp");
  const dry = await call("ae_apply_plan", { plan: plan(inspection.data, [card]), dryRun: true });
  assert.equal(dry.isError, false);
  assert.equal(dry.data.data.dryRun, true);
  ae.edit(edited, (layer) => {
    layer.name = "Renamed by the owner";
  });
  const stale = await call("ae_apply_plan", {
    plan: plan(inspection.data, [
      { op: "setTiming", layer: { id: edited.id }, timing: { startFrame: 3 } }
    ])
  });
  assert.equal(stale.isError, true);
  assert.equal(stale.data.error.code, "STALE_STATE");
  const fresh = await call("ae_inspect_comp");
  for (const operation of [
    { op: "rawScript", code: "app.newProject()" },
    { ...card, fill: "red" }
  ]) {
    const refused = await call("ae_apply_plan", { plan: plan(fresh.data, [operation]) });
    assert.equal(refused.isError, true);
    assert.equal(refused.data.error.partialChanges, false);
  }
  const notAPlan = await call("ae_apply_plan", { plan: "app.quit()" });
  assert.equal(notAPlan.data.error.code, "VALIDATION_FAILED");
  assert.equal(mutations(ae), 0);
});
test("project-targeted plans create comps from the status projectRevision", async () => {
  const ae = new FakeAe();
  const { call } = await connect(ae);
  const status = await call("ae_status");
  const result = await call("ae_apply_plan", {
    plan: {
      schemaVersion: 1,
      target: { project: true, expectRevision: status.data.projectRevision },
      intent: "Create intro comp",
      assumptions: [],
      operations: [
        { op: "createComp", ref: "intro", size: [1920, 1080], frameRate: 30, durationFrames: 150 }
      ]
    }
  });
  assert.equal(result.isError, false, JSON.stringify(result.data));
  const id = result.data.data.createdCompRefs.intro as number;
  const inspection = await call("ae_inspect_comp", { compId: id });
  assert.equal(inspection.data.comp.layerCount, 0);
});
test("ae_status reports builds, and recovery steps instead of failing when disconnected", async () => {
  const { call } = await connect(new FakeAe());
  const connected = await call("ae_status");
  assert.equal(connected.data.connected, true);
  assert.equal(connected.data.serverBuild, BUILD_ID);
  assert.equal(connected.data.panelBuild, null);
  for (const code of ["AE_NOT_CONNECTED", "PROTOCOL_MISMATCH"] as const) {
    const offline = {
      request: () => Promise.reject(new MotionAgentError(agentError(code, "offline")))
    };
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createAeMcpServer(offline, {
      panelBuild: () => undefined,
      templatePaths: { dir: "/nonexistent/templates" }
    }).connect(serverSide);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientSide);
    const result = (await client.callTool({ name: "ae_status", arguments: {} })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    const data = JSON.parse(result.content[0]!.text);
    assert.equal(result.isError, false);
    assert.equal(data.connected, false);
    assert.equal(data.error.code, code);
    assert.ok(data.recovery.length > 0);
    await client.close();
  }
});
test("an uncertain dispatched mutation is reported, never replayed", async () => {
  const ae = new FakeAe();
  const { call } = await connect(ae);
  const inspection = await call("ae_inspect_comp");
  ae.timeoutNextMutation = true;
  const result = await call("ae_apply_plan", { plan: plan(inspection.data, [card]) });
  assert.equal(result.isError, true);
  assert.equal(result.data.error.partialChanges, true);
  assert.equal(mutations(ae), 1);
  const busy = await call("ae_inspect_comp");
  assert.equal(busy.data.error.code, "AE_BUSY");
  assert.equal(mutations(ae), 1);
});
test("unknown tools and malformed arguments are protocol errors", async () => {
  const { client } = await connect(new FakeAe());
  for (const [name, args] of [
    ["ae_raw_script", {}],
    ["ae_status", { verbose: true }],
    ["ae_inspect_comp", { compId: "12" }],
    ["ae_inspect_layers", { layerIds: [] }],
    ["ae_inspect_layers", { layerIds: [3, 3] }],
    ["ae_capabilities", { all: true }],
    ["ae_undo_last", { force: true }],
    ["ae_list_fonts", { limit: 0 }],
    ["ae_list_effects", { limit: 501 }],
    ["ae_list_effects", { query: "" }],
    ["ae_list_effects", { category: 3 }],
    ["ae_describe_effect", {}],
    ["ae_describe_effect", { effect: "x".repeat(257) }],
    ["ae_describe_effect", { effect: "CC Light Sweep", params: true }],
    ["ae_apply_plan", {}],
    ["ae_apply_plan", { plan: {}, dryRun: "yes" }]
  ] as const)
    await assert.rejects(client.callTool({ name, arguments: args }));
});

test("effect tools list and describe only built-in effects AE still lists", async () => {
  const ae = new FakeAe();
  const { client, call } = await connect(ae);
  const tools = (await client.listTools()).tools;
  assert.deepEqual(
    tools.find((tool) => tool.name === "ae_list_effects")!.inputSchema,
    LIST_EFFECTS_SCHEMA
  );
  assert.deepEqual(
    tools.find((tool) => tool.name === "ae_describe_effect")!.inputSchema,
    DESCRIBE_EFFECT_SCHEMA
  );
  const usable = EFFECT_CATALOG.effects.filter((effect) => effect.blocked === undefined);
  const all = await call("ae_list_effects", { limit: 500 });
  assert.equal(all.isError, false);
  assert.equal(all.data.total, usable.length);
  assert.ok(!all.data.effects.some((e: { matchName: string }) => /VIDEOCOPILOT/.test(e.matchName)));
  assert.equal(
    all.data.categories.reduce((sum: number, c: { count: number }) => sum + c.count, 0),
    usable.length
  );
  ae.effects.delete("CC Light Sweep");
  const sweep = await call("ae_list_effects", { query: "light sweep" });
  assert.deepEqual(sweep.data.effects, []);
  const missing = await call("ae_describe_effect", { effect: "CC Light Sweep" });
  assert.equal(missing.data.error.code, "UNSUPPORTED");
  assert.match(missing.data.error.message, /not installed/);
  ae.effects.add("CC Light Sweep");
  const generate = await call("ae_list_effects", { category: "generate", query: "LIGHT" });
  assert.ok(generate.data.effects.length > 0);
  assert.ok(generate.data.effects.every((e: { category: string }) => e.category === "Generate"));
  assert.ok(
    generate.data.effects.some((e: { matchName: string }) => e.matchName === "CC Light Sweep")
  );
  for (const name of ["CC Light Sweep", "cc light sweep"]) {
    const described = await call("ae_describe_effect", { effect: name });
    assert.equal(described.isError, false);
    assert.equal(described.data.matchName, "CC Light Sweep");
    const shape = described.data.params.find((p: { name: string }) => p.name === "Shape");
    assert.deepEqual(shape.items, ["Linear", "Smooth", "Sharp"]);
    assert.equal(shape.type, "dropdown");
    const color = described.data.params.find((p: { type: string }) => p.type === "color");
    assert.match(color.default, /^#[0-9A-F]{6}$/);
  }
  const plugin = await call("ae_describe_effect", { effect: "VIDEOCOPILOT OpticalFlares" });
  assert.equal(plugin.data.error.code, "UNSUPPORTED");
  const blocked = EFFECT_CATALOG.effects.find((effect) => effect.blocked !== undefined);
  if (blocked) {
    const refused = await call("ae_describe_effect", { effect: blocked.matchName });
    assert.match(refused.data.error.message, /is not offered/);
  }
  assert.equal(mutations(ae), 0);
});
test("capabilities come from the contracts and need no AE call", async () => {
  const ae = new FakeAe();
  const { call } = await connect(ae);
  const capabilities = await call("ae_capabilities");
  assert.equal(capabilities.isError, false);
  assert.equal(capabilities.data.operations.length, 85);
  assert.ok(capabilities.data.operations.includes("applyTemplate"));
  assert.ok(capabilities.data.operations.includes("createCamera"));
  assert.ok(capabilities.data.operations.includes("createLight"));
  assert.ok(capabilities.data.operations.includes("importFile"));
  assert.ok(capabilities.data.operations.includes("placeItem"));
  assert.ok(capabilities.data.operations.includes("replaceSource"));
  assert.ok(capabilities.data.operations.includes("replaceFootage"));
  assert.ok(capabilities.data.operations.includes("convertToShapes"));
  assert.ok(capabilities.data.operations.includes("setGradient"));
  assert.ok(capabilities.data.operations.includes("setLayerSwitches"));
  assert.ok(capabilities.data.operations.includes("setCompSettings"));
  assert.ok(capabilities.data.operations.includes("addTextAnimator"));
  assert.ok(capabilities.data.operations.includes("removeTextAnimator"));
  assert.ok(capabilities.data.operations.includes("setTextAnimatorSelector"));
  assert.ok(capabilities.data.operations.includes("setTextKeys"));
  assert.ok(capabilities.data.operations.includes("setTextRangeStyle"));
  assert.ok(capabilities.data.operations.includes("addMask"));
  assert.ok(capabilities.data.operations.includes("setMask"));
  assert.ok(capabilities.data.operations.includes("setMaskKeys"));
  assert.ok(capabilities.data.operations.includes("removeMask"));
  assert.ok(!capabilities.data.unsupported.includes("masks"));
  assert.ok(capabilities.data.operations.includes("placeComp"));
  assert.ok(capabilities.data.operations.includes("applyPreset"));
  assert.ok(!capabilities.data.operations.includes("setExpression"));
  assert.ok(capabilities.data.operations.includes("centerAnchor"));
  assert.ok(capabilities.data.operations.includes("setLayerStyle"));
  assert.ok(capabilities.data.operations.includes("setRoundness"));
  assert.ok(capabilities.data.operations.includes("setTrimPaths"));
  assert.ok(capabilities.data.operations.includes("copyAnimation"));
  assert.ok(capabilities.data.operations.includes("copyEffects"));
  assert.ok(capabilities.data.operations.includes("recolor"));
  assert.ok(capabilities.data.operations.includes("fitFont"));
  assert.deepEqual(
    capabilities.data.ownerActions.map((action: { id: string }) => action.id),
    ["autocarousel.create", "cascade.create", "proxrig.create"]
  );
  assert.ok(capabilities.data.operations.includes("precompose"));
  assert.deepEqual(capabilities.data.properties, [
    "anchorPoint",
    "position",
    "scale",
    "rotation",
    "opacity",
    "positionX",
    "positionY",
    "positionZ",
    "rotationX",
    "rotationY",
    "orientation",
    "zoom",
    "depthOfField",
    "focusDistance",
    "aperture",
    "blurLevel",
    "irisShape",
    "irisRotation",
    "irisRoundness",
    "irisAspectRatio",
    "irisDiffractionFringe",
    "highlightGain",
    "highlightThreshold",
    "highlightSaturation",
    "lightIntensity",
    "lightColor",
    "coneAngle",
    "coneFeather",
    "lightFalloff",
    "falloffRadius",
    "falloffDistance",
    "lightCastsShadows",
    "shadowDarkness",
    "shadowDiffusion",
    "castsShadows",
    "acceptsShadows",
    "acceptsLights",
    "lightTransmission",
    "ambient",
    "diffuse",
    "specularIntensity",
    "specularShininess",
    "metal"
  ]);
  assert.ok(capabilities.data.easeClasses.includes("custom"));
  assert.equal(capabilities.data.limits.operations, 300);
  assert.equal(ae.requests.length, 0);
});
test("inspect_comp summarizes keys while inspect_layers details the selection", async () => {
  const ae = new FakeAe();
  const { call } = await connect(ae);
  const inspection = await call("ae_inspect_comp");
  const applied = await call("ae_apply_plan", {
    plan: plan(inspection.data, [
      title,
      {
        op: "setKeyframes",
        layer: { ref: "title" },
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 8, value: 100, ease: "linear" }
        ]
      }
    ])
  });
  assert.equal(applied.isError, false, JSON.stringify(applied.data));
  const id = applied.data.data.createdRefs.title as number;
  const compact = await call("ae_inspect_comp");
  const line = compact.data.layers.find((layer: { id: number }) => layer.id === id);
  assert.deepEqual(line.keyed, { opacity: 2 });
  assert.equal(line.owned, true);
  const none = await call("ae_inspect_layers");
  assert.equal(none.data.source, "selection");
  assert.deepEqual(none.data.layers, []);
  assert.match(none.data.warnings[0], /No layers are selected/);
  assert.match(
    none.data.warnings[0],
    /Without layerIds, ae_inspect_layers reads the current selection/
  );
  assert.match(none.data.warnings[0], /pass layerIds \(ids from ae_inspect_comp\)/);
  ae.comps.get(12)!.layers.find((layer) => layer.id === id)!.selected = true;
  const selected = await call("ae_inspect_layers");
  assert.deepEqual(
    selected.data.layers.map((layer: { id: number }) => layer.id),
    [id]
  );
  const missing = await call("ae_inspect_layers", { layerIds: [999999] });
  assert.equal(missing.data.error.code, "LAYER_NOT_FOUND");
});
test("undo_last only explains the manual Ctrl+Z and never calls AE", async () => {
  const ae = new FakeAe();
  const { call } = await connect(ae);
  const before = await call("ae_undo_last");
  assert.equal(before.data.executed, false);
  assert.equal(before.data.lastPlan, null);
  const inspection = await call("ae_inspect_comp");
  await call("ae_apply_plan", { plan: plan(inspection.data, [card]), dryRun: true });
  assert.equal((await call("ae_undo_last")).data.lastPlan, null);
  await call("ae_apply_plan", { plan: plan(inspection.data, [card]) });
  const requests = ae.requests.length;
  const after = await call("ae_undo_last");
  assert.equal(after.data.executed, false);
  assert.equal(after.data.lastPlan.intent, "MCP test plan");
  assert.match(after.data.instructions, /Ctrl\+Z once .*Motion MCP: MCP test plan/);
  assert.equal(ae.requests.length, requests);
});
const TOPIC_GUIDES = [
  "text",
  "shapes-and-masks",
  "keys-and-timing",
  "layers-and-comps",
  "cameras-and-3d",
  "project-and-assets",
  "recipes",
  "templates"
];
test("the usage and self-check guides are served as resources and prompts", async () => {
  const { client } = await connect(new FakeAe());
  const resources = (await client.listResources()).resources;
  assert.deepEqual(
    resources.map((resource) => resource.uri),
    [
      GUIDE_URI,
      SELF_CHECK_URI,
      SCENE_GUIDE_URI,
      RECREATION_GUIDE_URI,
      OWNER_TOOLS_GUIDE_URI,
      EFFECTS_GUIDE_URI,
      EXPRESSIONS_GUIDE_URI,
      ...TOPIC_GUIDES.map((name) => "motion-mcp://guides/" + name)
    ]
  );
  const read = await client.readResource({ uri: GUIDE_URI });
  const guide = (read.contents[0] as { text: string }).text;
  assert.match(guide, /^# Using Motion MCP/);
  assert.match(guide, /ae_inspect_layers/);
  const prompts = (await client.listPrompts()).prompts;
  assert.deepEqual(
    prompts.map((prompt) => prompt.name),
    [
      "using-motion-mcp",
      "self-check",
      "scene-building",
      "recreation-workflow",
      "owner-tools",
      "effects",
      "expressions",
      ...TOPIC_GUIDES
    ]
  );
  // The main guide's index names every other guide, and only real ones.
  const names = prompts.map((prompt) => prompt.name);
  const index = [...guide.matchAll(/^\|.*\| `([a-z0-9-]+)` +\|$/gm)].map((match) => match[1]!);
  assert.deepEqual([...index].sort(), names.filter((name) => name !== "using-motion-mcp").sort());
  for (const name of TOPIC_GUIDES) {
    assert.ok(SERVER_INSTRUCTIONS.includes(name), name);
    const topic = await client.readResource({ uri: "motion-mcp://guides/" + name });
    assert.match((topic.contents[0] as { text: string }).text, /^# .+\n\nRead this when/);
  }
  const prompt = await client.getPrompt({ name: "using-motion-mcp" });
  assert.equal((prompt.messages[0]!.content as { text: string }).text, guide);
  const selfCheck = (
    (await client.readResource({ uri: SELF_CHECK_URI })).contents[0] as { text: string }
  ).text;
  assert.match(selfCheck, /^# Self-check workflow/);
  assert.match(selfCheck, /Stop after 2 correction passes/);
  const scene = (
    (await client.readResource({ uri: SCENE_GUIDE_URI })).contents[0] as { text: string }
  ).text;
  assert.match(scene, /^# Scene building/);
  assert.match(scene, /ae_build_scene/);
  const ownerTools = (
    (await client.readResource({ uri: OWNER_TOOLS_GUIDE_URI })).contents[0] as { text: string }
  ).text;
  assert.match(ownerTools, /^# Rig tools/);
  for (const action of listCoveredOwnerActions()) assert.ok(ownerTools.includes(action.id));
  const ownerToolsPrompt = await client.getPrompt({ name: "owner-tools" });
  assert.equal((ownerToolsPrompt.messages[0]!.content as { text: string }).text, ownerTools);
  const effectsGuide = (
    (await client.readResource({ uri: EFFECTS_GUIDE_URI })).contents[0] as { text: string }
  ).text;
  assert.match(effectsGuide, /^# Effect recipes/);
  assert.match(effectsGuide, /Linear Wipe.*maps to comp x/s);
  const effectsPrompt = await client.getPrompt({ name: "effects" });
  assert.equal((effectsPrompt.messages[0]!.content as { text: string }).text, effectsGuide);
  const recipes = (
    (await client.readResource({ uri: RECIPES_GUIDE_URI })).contents[0] as { text: string }
  ).text;
  // Every expression in guides/recipes.md must pass the scanner setExpression runs.
  const expressions = [...recipes.matchAll(/```js\n([\s\S]*?)\n```/g)].map((match) => match[1]!);
  assert.ok(expressions.length > 10);
  for (const text of expressions) assert.equal(expressionTextProblem(text), undefined, text);
  // Every effect matchName, param and value in both guides must exist in the catalog.
  for (const match of (effectsGuide + "\n" + recipes).matchAll(/```json\n([\s\S]*?)\n```/g)) {
    const snippet = JSON.parse(match[1]!) as Record<string, unknown>;
    const effectEntries: {
      effect: string;
      params?: Record<string, unknown>;
      keys?: Record<string, { value: unknown }[]>;
    }[] = Array.isArray(snippet.effects)
      ? (snippet.effects as [])
      : Array.isArray(snippet.operations)
        ? (snippet.operations as Record<string, unknown>[])
            .filter((op) => op.op === "addEffect")
            .map((op) => ({
              effect: op.effect as string,
              ...(op.params !== undefined ? { params: op.params as Record<string, unknown> } : {})
            }))
        : [];
    for (const entry of effectEntries) {
      const found = findCatalogEffect(entry.effect);
      assert.ok(found && "effect" in found && !found.effect.blocked, entry.effect);
      const cat = found.effect;
      for (const [paramName, paramVal] of Object.entries(entry.params ?? {})) {
        const param = catalogParam(cat, paramName);
        if (param.type !== "layer") effectParamValue(param, paramVal);
      }
      for (const [paramName, keyList] of Object.entries(entry.keys ?? {})) {
        const param = catalogParam(cat, paramName);
        assert.ok(param.keyable, paramName);
        for (const key of keyList) effectParamValue(param, key.value);
      }
    }
  }
  const templatesGuide = (
    (await client.readResource({ uri: TEMPLATES_GUIDE_URI })).contents[0] as { text: string }
  ).text;
  assert.match(templatesGuide, /^# Motion basics and the user's templates/);
  // Every JSON block in the templates guide must pass plan validation; the
  // helper wraps a block's operations in a plan shape (blocks may also be a
  // single operation).
  const guideBlocks = [...templatesGuide.matchAll(/```json\n([\s\S]*?)\n```/g)].map(
    (match) => match[1]!
  );
  assert.ok(guideBlocks.length > 0);
  for (const block of guideBlocks) {
    const snippet = JSON.parse(block) as Record<string, unknown>;
    const operations = Array.isArray(snippet.operations) ? snippet.operations : [snippet];
    const issue = planProblem({
      schemaVersion: 1,
      target: { compId: 12, expectRevision: "r1-fixture" },
      intent: "Guide block",
      assumptions: [],
      operations
    });
    assert.equal(issue, undefined, block.slice(0, 120));
  }
  const checkPrompt = await client.getPrompt({ name: "self-check" });
  assert.equal((checkPrompt.messages[0]!.content as { text: string }).text, selfCheck);
  await assert.rejects(client.readResource({ uri: "file:///etc/passwd" }));
  await assert.rejects(client.getPrompt({ name: "other" }));
});
test("every tool call is audited; plan results are recorded, read results are not", async () => {
  const audit: AuditEntry[] = [];
  const { client, call } = await connect(new FakeAe(), audit);
  const inspection = await call("ae_inspect_comp");
  await call("ae_apply_plan", { plan: plan(inspection.data, [card]) });
  const stale = await call("ae_apply_plan", { plan: plan(inspection.data, [card]) });
  assert.equal(stale.isError, true);
  await assert.rejects(client.callTool({ name: "ae_status", arguments: { verbose: true } }));
  assert.deepEqual(
    audit.map((entry) => [entry.tool, entry.status, entry.errorCode ?? null]),
    [
      ["ae_inspect_comp", "ok", null],
      ["ae_apply_plan", "ok", null],
      ["ae_apply_plan", "error", "STALE_STATE"],
      ["ae_status", "protocolError", "INVALID_PARAMS"]
    ]
  );
  assert.equal(audit[0]!.result, undefined);
  assert.equal((audit[1]!.result as { status: string }).status, "ok");
  assert.equal((audit[1]!.arguments as unknown as { plan: EditPlan }).plan.intent, "MCP test plan");
  assert.ok(audit.every((entry) => entry.durationMs >= 0));
});

test("a render that fails while collecting is not answered as unchanged on retry", async () => {
  class FlakyRender extends FakeAe {
    fail = true;
    override async request(input: Parameters<FakeAe["request"]>[0], pin?: string) {
      const reply = await super.request(input, pin);
      if (input.method === "renderFrame" && this.fail) {
        this.fail = false;
        return { ...reply, result: { ...reply.result, data: { files: [] } } } as typeof reply;
      }
      return reply;
    }
  }
  const ae = new FlakyRender();
  ae.addLayer("shape");
  const { client } = await connect(ae);
  const render = () =>
    client.callTool({
      name: "ae_render_frame",
      arguments: { compId: 12, frames: [0] }
    }) as Promise<{
      content: { type: string; text?: string }[];
      isError?: boolean;
    }>;
  assert.equal((await render()).isError, true);
  const second = await render();
  assert.notEqual(second.isError, true);
  assert.equal(JSON.parse(second.content[0]!.text!).unchanged, undefined);
  assert.equal(second.content.filter((part) => part.type === "image").length, 1);
});

test("the audit redacts the compare reference path without changing the call", async () => {
  const audit: AuditEntry[] = [];
  const { call } = await connect(new FakeAe(), audit);
  await call("ae_compare_frames", { reference: "/home/owner/secret/ref.png", compId: 12 });
  const entry = audit.find((item) => item.tool === "ae_compare_frames")!;
  assert.equal((entry.arguments as unknown as { reference: string }).reference, "<redacted>");
  assert.equal((entry.arguments as unknown as { compId: number }).compId, 12);
});
test("inspect_layers keeps only the requested fields and caps the reply size", async () => {
  const ae = new FakeAe();
  const layers = Array.from({ length: 6 }, (_, index) => ae.addLayerTo(12, "text", "T" + index));
  const ids = layers.map((layer) => layer.id);
  const { call } = await connect(ae);
  const slim = await call("ae_inspect_layers", { layerIds: ids, fields: ["text"] });
  assert.equal(slim.isError, false, JSON.stringify(slim.data));
  assert.deepEqual(slim.data.fields, ["text"]);
  for (const layer of slim.data.layers) {
    assert.ok("text" in layer && "name" in layer && "inPoint" in layer);
    assert.ok(!("properties" in layer) && !("vectors" in layer) && !("effects" in layer));
  }
  await assert.rejects(
    (async () => {
      const result = await call("ae_inspect_layers", { layerIds: ids, fields: ["bogus"] });
      if (result.isError) throw new Error(JSON.stringify(result.data));
    })()
  );
  // Seen 2026-12-07: 7 shape layers returned 55 k characters in one reply.
  const full = await call("ae_inspect_layers", { layerIds: ids });
  const perLayer = JSON.stringify(full.data.layers[0]).length;
  assert.ok(perLayer * 6 < INSPECT_LAYERS_CHARS, "fixture layers fit the cap");
  for (const layer of layers) layer.name = "x".repeat(Math.ceil(INSPECT_LAYERS_CHARS / 4));
  const capped = await call("ae_inspect_layers", { layerIds: ids });
  assert.equal(capped.isError, false);
  assert.ok(JSON.stringify(capped.data.layers).length <= INSPECT_LAYERS_CHARS + 2);
  assert.ok(capped.data.layers.length >= 1 && capped.data.layers.length < 6);
  assert.deepEqual(
    [
      ...capped.data.layers.map((layer: { id: number }) => layer.id),
      ...capped.data.omittedLayerIds
    ],
    ids
  );
  assert.match(capped.data.warnings.join(" "), /call again with layerIds/);
});

test("every tool inputSchema recursively defines array items and types every enum/const", () => {
  const walk = (node: unknown, path: string): void => {
    if (typeof node !== "object" || node === null) return;
    if (Array.isArray(node)) {
      node.forEach((entry, index) => walk(entry, `${path}[${index}]`));
      return;
    }
    const schema = node as Record<string, unknown>;
    if (schema.type === "array")
      assert.ok(schema.items !== undefined, `${path}: array schema missing items`);
    if ("enum" in schema || "const" in schema)
      assert.equal(typeof schema.type, "string", `${path}: enum/const schema missing type`);
    if (typeof schema.properties === "object" && schema.properties !== null)
      for (const [key, value] of Object.entries(schema.properties as Record<string, unknown>))
        walk(value, `${path}.properties.${key}`);
    if (schema.items !== undefined) walk(schema.items, `${path}.items`);
    for (const key of ["anyOf", "oneOf", "allOf"])
      if (Array.isArray(schema[key])) walk(schema[key], `${path}.${key}`);
    if (typeof schema.additionalProperties === "object" && schema.additionalProperties !== null)
      walk(schema.additionalProperties, `${path}.additionalProperties`);
  };
  for (const tool of TOOLS) walk(tool.inputSchema, `${tool.name}.inputSchema`);

  const listItems = TOOLS.find((tool) => tool.name === "ae_list_items")!;
  assert.equal((listItems.inputSchema.properties.type as { type?: string }).type, "string");
  const render = TOOLS.find((tool) => tool.name === "ae_render_frame")!;
  const renderProps = render.inputSchema.properties;
  assert.equal((renderProps.compIds.items as { minimum?: number }).minimum, 1);
  assert.equal((renderProps.timeoutMs as { minimum?: number }).minimum, 1000);
  const overrideProps = renderProps.overrides.items.properties;
  assert.ok("layer" in overrideProps && "property" in overrideProps && "value" in overrideProps);
});

test("ae_list_comps and ae_list_fonts enforce query maxLength 100 at runtime", async () => {
  const { call } = await connect(new FakeAe());
  assert.equal((await call("ae_list_comps", { query: "a".repeat(100) })).isError, false);
  await assert.rejects(call("ae_list_comps", { query: "a".repeat(101) }), /Invalid comp query/);
  assert.equal((await call("ae_list_fonts", { query: "a".repeat(100) })).isError, false);
  await assert.rejects(call("ae_list_fonts", { query: "a".repeat(101) }), /Invalid font query/);
});

test("ae_capabilities drops expressions from unsupported when expressions are enabled", async () => {
  const { call } = await connect(new FakeAe());
  const disabled = await call("ae_capabilities");
  assert.ok(disabled.data.unsupported.includes("expressions"));
  setExpressionsOverride(true);
  try {
    const enabled = await call("ae_capabilities");
    assert.ok(enabled.data.operations.includes("setExpression"));
    assert.ok(!enabled.data.unsupported.includes("expressions"));
  } finally {
    setExpressionsOverride(false);
  }
});

test("instructions, setTimeStretch notes/guide and self-check guide match shipped contracts", async () => {
  for (const op of BATCH_CONTRACT.projectOperations)
    assert.ok(SERVER_INSTRUCTIONS.includes(op), `SERVER_INSTRUCTIONS missing project op: ${op}`);
  const { client, call } = await connect(new FakeAe());
  const stretch = await call("ae_capabilities", { ops: ["setTimeStretch"] });
  const notes = (stretch.data.ops[0] as { notes: string }).notes;
  assert.doesNotMatch(notes, /key times do not move/i);
  assert.match(notes, /carries existing keys/);
  const timing = (
    (await client.readResource({ uri: "motion-mcp://guides/keys-and-timing" })).contents[0] as {
      text: string;
    }
  ).text;
  assert.doesNotMatch(timing, /keep their comp times/i);
  assert.match(timing, /carr(y|ies)\s+existing\s+keys/);
  const selfCheck = (
    (await client.readResource({ uri: SELF_CHECK_URI })).contents[0] as { text: string }
  ).text;
  assert.doesNotMatch(selfCheck, /cannot do\s*\([^)]*masks/i);
});

test("ae_motion_graph returns curve numbers and one image for a keyed property", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const { client, call } = await connect(ae);
  const inspection = await call("ae_inspect_comp");
  const applied = await call("ae_apply_plan", {
    plan: plan(inspection.data, [
      {
        op: "setKeyframes",
        layer: { id: layer.id },
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 10, value: 100, ease: "linear" }
        ]
      }
    ])
  });
  assert.equal(applied.isError, false, JSON.stringify(applied.data));
  const before = mutations(ae);
  const result = (await client.callTool({
    name: "ae_motion_graph",
    arguments: { layerId: layer.id, properties: ["opacity"] }
  })) as { content: { type: string; text?: string; mimeType?: string }[] };
  assert.deepEqual(
    result.content.map((item) => item.type),
    ["text", "image"]
  );
  const body = JSON.parse(result.content[0]!.text!);
  assert.deepEqual(body.properties[0].range, [0, 10]);
  assert.equal(body.properties[0].moves[0].shape, "linear");
  assert.deepEqual(body.properties[0].moves[0].progress, [25, 50, 75]);
  const numbers = await call("ae_motion_graph", {
    layerId: layer.id,
    properties: ["opacity"],
    image: false
  });
  assert.equal(numbers.data.graph, undefined);
  assert.equal(mutations(ae), before);
  for (const bad of [
    { layerId: layer.id, properties: [] },
    { layerId: layer.id, properties: ["glow"] },
    { layerId: layer.id, properties: ["opacity"], fromFrame: 5, toFrame: 5 },
    { properties: ["opacity"] }
  ])
    await assert.rejects(call("ae_motion_graph", bad), /property|properties/);
});

test("ae_analyze_motion measures without saving unless asked", async () => {
  const root = mkdtempSync(join(tmpdir(), "analyze-"));
  const skills = { dir: join(root, "skills"), settings: join(root, "settings.json") };
  try {
    const ae = new FakeAe();
    const layer = ae.addLayer("shape");
    const { call } = await connect(ae, undefined, skills);
    const inspection = await call("ae_inspect_comp");
    await call("ae_apply_plan", {
      plan: plan(inspection.data, [
        {
          op: "setKeyframes",
          layer: { id: layer.id },
          property: "opacity",
          keys: [
            { frame: 0, value: 0, ease: "ease" },
            { frame: 12, value: 100, ease: "ease" }
          ]
        }
      ])
    });
    const measured = await call("ae_analyze_motion");
    assert.ok(measured.data.moves >= 1);
    assert.match(measured.data.lines.join(" "), /Typical move/);
    assert.equal(measured.data.saved, undefined);
    assert.equal(existsSync(skills.dir), false);
    const saved = await call("ae_analyze_motion", {
      compIds: [inspection.data.compId],
      save: true
    });
    assert.equal(saved.data.saved, true);
    assert.match(readFileSync(saved.data.file, "utf8"), /Typical move/);
    await assert.rejects(call("ae_analyze_motion", { compIds: [] }), /compIds takes/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
