import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { validateHostResult, type HostResult } from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext } from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { editPlan } from "../../fixtures/plans";
import { nativeStub } from "../../fixtures/native-stub";
import { hostSource } from "../../fixtures/host-source";

async function connect(ae: FakeAe) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "explain-test", version: "0.0.0" });
  await client.connect(clientSide);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
  };
}

test("ae_explain_comp reports hierarchy, keys, expressions, effects and limits", async () => {
  const ae = new FakeAe(),
    icon = ae.addLayer("shape"),
    control = ae.addLayer("null"),
    title = ae.addLayer("text");
  icon.parentId = control.id;
  icon.effects = [
    { matchName: "ADBE Gaussian Blur 2", name: "Gaussian Blur", enabled: true },
    { matchName: "VIDEOCOPILOT OpticalFlares", name: "Optical Flares", enabled: true }
  ];
  title.expressions = { "ADBE Opacity": "wiggle(2, 20)" };
  title.threeD = true;
  const context = await capturePlanContext(ae, 12);
  const keyed = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setKeyframes",
        layer: { id: icon.id },
        property: "position",
        keys: [
          { frame: 0, value: [0, 0], ease: "linear" },
          { frame: 10, value: [100, 0], ease: "linear" }
        ]
      }
    ]),
    context,
    { requestId: "explain_setup" }
  );
  assert.equal(keyed.status, "ok", keyed.error?.message);
  const call = await connect(ae);
  const { isError, data } = await call("ae_explain_comp", { compId: 12 });
  assert.equal(isError, false);
  assert.equal(data.paging.layerCount, 3);
  assert.equal(data.paging.nextOffset, null);
  assert.deepEqual(data.hierarchy.children, { [control.id]: [icon.id] });
  assert.ok(!data.hierarchy.roots.includes(icon.id));
  assert.equal(data.totals.keyedLayers, 1);
  assert.equal(data.totals.expressions, 1);
  assert.equal(data.totals.effects, 2);
  const byId = Object.fromEntries(data.layers.map((layer: { id: number }) => [layer.id, layer]));
  assert.deepEqual(byId[icon.id].unsupported, [
    "effects outside the catalog (remove, enable or reorder only)"
  ]);
  assert.deepEqual(byId[title.id].unsupported, [
    "3D layer (values are [x, y, z])",
    "expressions (read-only)"
  ]);
  assert.equal(byId[title.id].expressions[0].expression, "wiggle(2, 20)");
  assert.equal(byId[icon.id].keyed[0].matchName, "ADBE Position");
});

test("ae_explain_comp pages layers and refuses an out-of-range limit", async () => {
  const ae = new FakeAe();
  for (let index = 0; index < 7; index++) ae.addLayer("shape");
  const call = await connect(ae);
  const first = await call("ae_explain_comp", { compId: 12, limit: 3 });
  assert.equal(first.data.layers.length, 3);
  assert.equal(first.data.paging.nextOffset, 3);
  const last = await call("ae_explain_comp", { compId: 12, offset: 6, limit: 3 });
  assert.equal(last.data.layers.length, 1);
  assert.equal(last.data.paging.nextOffset, null);
  await assert.rejects(call("ae_explain_comp", { compId: 12, limit: 51 }));
});

test("ae_inspect_comp pages large comps and summarizes all layers", async () => {
  const ae = new FakeAe();
  for (let index = 0; index < 205; index++) ae.addLayer(index % 2 ? "shape" : "text");
  const call = await connect(ae);
  const first = await call("ae_inspect_comp", { compId: 12 });
  assert.equal(first.data.layers.length, 50);
  assert.deepEqual(first.data.paging, {
    layerCount: 205,
    offset: 0,
    returned: 50,
    nextOffset: 50
  });
  assert.deepEqual(first.data.summary.types, { text: 103, shape: 102 });
  assert.match(first.data.warnings[0], /1-50 of 205/);
  const rest = await call("ae_inspect_comp", { compId: 12, offset: 200 });
  assert.equal(rest.data.layers.length, 5);
  assert.equal(rest.data.paging.nextOffset, null);
  assert.equal(rest.data.revision, first.data.revision);
  // An explicit limit still reads up to the whole comp in one reply.
  const whole = await call("ae_inspect_comp", { compId: 12, limit: 1000 });
  assert.equal(whole.data.layers.length, 205);
  assert.equal(whole.data.paging.nextOffset, null);
  const small = await call("ae_inspect_comp", { compId: 12, offset: 0, limit: 2 });
  assert.equal(small.data.layers.length, 2);
  assert.equal(small.data.summary, undefined);
});

test("ES3 explainLayers walks every keyed property and reports bounded structure", () => {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  runInContext(
    "user.transforms['ADBE Opacity'].keys=[{time:0,value:0},{time:0.5,value:100}];" +
      "user.transforms['ADBE Rotate Z'].expressionEnabled=true;user.transforms['ADBE Rotate Z'].expression='time*90';" +
      "user.marker.keys=[{time:0,value:0}];",
    context
  );
  const json = JSON.stringify({
    schemaVersion: 1,
    requestId: "explain_native",
    method: "explainLayers",
    params: { compId: 12 }
  });
  const result = JSON.parse(
    runInContext("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")", context) as string
  ) as HostResult;
  assert.ok(validateHostResult(result));
  assert.equal(result.status, "ok", result.error?.message);
  assert.match(result.revision!, /^r1-/);
  const layer = (result.data as { layers: Record<string, unknown>[] }).layers[0]!;
  assert.deepEqual(layer.keyed, [
    { path: ["Transform", "opacity"], matchName: "ADBE Opacity", keys: 2 }
  ]);
  assert.deepEqual(layer.expressions, [
    {
      path: ["Transform", "rotation"],
      matchName: "ADBE Rotate Z",
      expression: "time*90",
      expressionTruncated: false
    }
  ]);
  assert.equal(layer.effects instanceof Array && layer.effects.length, 0);
  assert.equal(layer.masks, 0);
  assert.equal(layer.truncated, false);
});

test("inspected planEase rewrites key values without changing the curve", async () => {
  const ae = new FakeAe(),
    layer = ae.addLayer("shape");
  let context = await capturePlanContext(ae, 12);
  const custom = {
    ease: "custom" as const,
    incoming: [{ speed: 40, influence: 75 }],
    outgoing: [{ speed: 0, influence: 20 }]
  };
  const setup = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setKeyframes",
        layer: { id: layer.id },
        property: "position",
        keys: [
          { frame: 0, value: [0, 0], ease: "linear" },
          { frame: 10, value: [100, 0], ...custom }
        ]
      }
    ]),
    context,
    { requestId: "ease_setup" }
  );
  assert.equal(setup.status, "ok", setup.error?.message);
  const call = await connect(ae);
  const detail = await call("ae_inspect_layers", { compId: 12, layerIds: [layer.id] });
  const keys = detail.data.layers[0].properties.find(
    (property: { path: string[] }) => property.path[1] === "ADBE Position"
  ).keys as { frame: number; value: number[]; planEase: Record<string, unknown> }[];
  assert.deepEqual(keys[0]!.planEase, { ease: "linear" });
  assert.deepEqual(keys[1]!.planEase, custom);
  context = await capturePlanContext(ae, 12);
  const rewrite = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setKeyframes",
        layer: { id: layer.id },
        property: "position",
        keys: keys.map((key) => ({
          frame: key.frame,
          value: [key.value[0]! * 2, key.value[1]!],
          ...key.planEase
        })) as never
      }
    ]),
    context,
    { requestId: "ease_rewrite" }
  );
  assert.equal(rewrite.status, "ok", rewrite.error?.message);
  const after = await call("ae_inspect_layers", { compId: 12, layerIds: [layer.id] });
  const rewritten = after.data.layers[0].properties.find(
    (property: { path: string[] }) => property.path[1] === "ADBE Position"
  ).keys;
  assert.deepEqual(rewritten[1].value, [200, 0]);
  assert.deepEqual(rewritten[1].planEase, custom);
});

test("ae_list_comps lists, filters and marks top-level comps", async () => {
  const ae = new FakeAe();
  const call = await connect(ae);
  const status = await call("ae_status");
  const created = await call("ae_apply_plan", {
    plan: {
      schemaVersion: 1,
      target: { project: true, expectRevision: status.data.projectRevision },
      intent: "Two comps",
      assumptions: [],
      operations: [
        {
          op: "createComp",
          ref: "intro",
          name: "Intro",
          size: [1920, 1080],
          frameRate: 30,
          durationFrames: 90
        },
        {
          op: "createComp",
          ref: "outro",
          name: "Outro",
          size: [1920, 1080],
          frameRate: 30,
          durationFrames: 60
        }
      ]
    }
  });
  assert.equal(created.data.status, "ok", JSON.stringify(created.data.error));
  const all = await call("ae_list_comps");
  assert.equal(all.data.total, 3);
  assert.match(all.data.projectRevision, /^r1-/);
  const intro = await call("ae_list_comps", { query: "intr" });
  assert.equal(intro.data.matched, 1);
  assert.equal(intro.data.comps[0].name, "Intro");
  assert.equal(intro.data.comps[0].durationFrames, 90);
  assert.equal(intro.data.comps[0].usedIn, 0);
  const one = await call("ae_list_comps", { limit: 1 });
  assert.equal(one.data.comps.length, 1);
  await assert.rejects(call("ae_list_comps", { limit: 501 }));
});

test("ES3 panelContext reads the current frame and selected layers without a revision", () => {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const run = (params: unknown) =>
    JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({
              schemaVersion: 1,
              requestId: "panel_ctx",
              method: "panelContext",
              params
            })
          ) +
          ")",
        context
      ) as string
    ) as HostResult;
  runInContext("comp.time = 1.5;", context);
  const selected = JSON.parse(
    runInContext(
      "JSON.stringify(comp.selectedLayers.map(function (l) { return { id: l.id, name: l.name }; }))",
      context
    ) as string
  ) as { id: number; name: string }[];
  assert.ok(selected.length > 0);
  const result = run({});
  assert.equal(result.status, "ok", result.error?.message);
  assert.ok(validateHostResult(result));
  assert.equal(result.revision, undefined);
  assert.deepEqual(result.data, {
    comp: {
      id: 12,
      name: "Test comp",
      currentFrame: 45,
      selectedLayers: selected,
      selectedCount: selected.length
    },
    expressionEngine: null
  });
  assert.deepEqual(run({ compId: 12 }).data, result.data);
  assert.equal(run({ compId: 99 }).error?.code, "COMP_NOT_FOUND");
  // The Expressions settings page names the legacy engine (D40).
  runInContext('app.project.expressionEngine = "extendscript";', context);
  assert.equal((run({}).data as { expressionEngine: string }).expressionEngine, "extendscript");
  runInContext("app.project.activeItem = null;", context);
  assert.deepEqual(run({}).data, { comp: null, expressionEngine: "extendscript" });
});

test("ES3 listComps pages comps in project order with folder and use counts", () => {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const run = (params: unknown) => {
    const json = JSON.stringify({
      schemaVersion: 1,
      requestId: "comps_native",
      method: "listComps",
      params
    });
    return JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")",
        context
      ) as string
    ) as HostResult;
  };
  const result = run({});
  assert.equal(result.status, "ok", result.error?.message);
  assert.match(result.revision!, /^r1-/);
  const data = result.data as { total: number; comps: Record<string, unknown>[] };
  assert.equal(data.total, 1);
  assert.deepEqual(data.comps[0], {
    id: 12,
    name: "Test comp",
    folder: "",
    width: 3840,
    height: 2160,
    frameRate: 30,
    durationFrames: 60,
    layerCount: 1,
    usedIn: 0,
    active: true
  });
  assert.equal((run({ offset: 1 }).data as { comps: unknown[] }).comps.length, 0);
});

test("ES3 selectLayers opens the comp and selects exactly the live layers asked for", () => {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const run = (params: unknown) =>
    JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({
              schemaVersion: 1,
              requestId: "select",
              method: "selectLayers",
              params
            })
          ) +
          ")",
        context
      ) as string
    ) as HostResult;
  runInContext("app.project.activeItem = null;", context);
  const result = run({ compId: 12, layerIds: [431, 999999] });
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(result.data, { compId: 12, selected: 1 });
  assert.equal(runInContext("app.project.activeItem === comp", context), true);
  assert.equal(
    runInContext("JSON.stringify(comp.selectedLayers.map(function (l) { return l.id; }))", context),
    "[431]"
  );
  assert.equal(run({ compId: 99, layerIds: [431] }).error?.code, "COMP_NOT_FOUND");
  assert.equal(run({ compId: 12 }).error?.code, "VALIDATION_FAILED");
});
