import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { setExpressionsOverride } from "@motion-mcp/core";
import { TOOLS, createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe, fakeEffect, fakeMask, type FakeLayer } from "../../fake-ae/fake-ae";

setExpressionsOverride(false);

type Layer = Record<string, any>;
// `patch` edits each detailed layer on its way out of the host.
async function connect(ae: FakeAe, patch?: (layer: Layer) => void) {
  const bridge = Object.create(ae) as FakeAe;
  bridge.request = async (...args: Parameters<FakeAe["request"]>) => {
    const reply = await ae.request(...args);
    if (!patch || args[0].method !== "inspectLayers") return reply;
    const copy = structuredClone(reply);
    for (const layer of (copy.result.data as { layers: Layer[] }).layers) patch(layer);
    return copy;
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(bridge, {
    skills: { dir: "/nonexistent/skills" },
    templatePaths: { dir: "/nonexistent/templates" }
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
    };
    return JSON.parse(result.content[0]!.text);
  };
}
const find = (reply: { layers: Layer[] }, layer: FakeLayer) =>
  reply.layers.find((entry) => entry.id === layer.id)!;
const property = (layer: Layer, name: string) =>
  layer.properties.find((entry: { path: string[] }) => entry.path[1] === name);
const move = (compId: number, revision: string, id: number) => ({
  plan: {
    schemaVersion: 1,
    target: { compId, expectRevision: revision },
    intent: "Test",
    assumptions: [],
    operations: [{ op: "setTiming", layer: { id }, timing: { startFrame: 3 } }]
  }
});
const READS = ["ae_inspect_comp", "ae_inspect_layers", "ae_explain_comp"] as const;
const args = (name: string, ids: number[]) =>
  name === "ae_inspect_layers" ? { compId: 12, layerIds: ids } : { compId: 12 };

const OMITTED = [
  "parentId",
  "trackMatte",
  "enabled",
  "locked",
  "shy",
  "solo",
  "selected",
  "threeD",
  "adjustment",
  "owned",
  "motionBlur",
  "collapseTransformation",
  "blendMode",
  "quality",
  "effects",
  "maskItems",
  "textAnimators",
  "keyed",
  "lightType",
  "oneNode",
  "autoOrient",
  "stretch",
  "timeRemap"
];

test("a plain layer's defaults are left out, its numbers and identity are not", async () => {
  const ae = new FakeAe();
  const plain = ae.addLayer("text");
  const call = await connect(ae);
  for (const name of READS) {
    const line = find(await call(name, args(name, [plain.id])), plain);
    for (const key of OMITTED) assert.ok(!(key in line), name + " " + key);
    for (const key of ["id", "index", "name", "type", "outPoint"])
      assert.ok(key in line, name + " " + key);
    for (const key of ["inPoint", "startTime", "label", "markers", "ownedMarkers"])
      assert.equal(line[key], 0, name + " " + key);
  }
  const explained = find(await call("ae_explain_comp"), plain);
  assert.deepEqual(explained.flags, { stretch: 100 });
  assert.equal(explained.masks, 0);
  for (const key of ["source", "expressions", "unsupported", "truncated", "incomplete"])
    assert.ok(!(key in explained), key);
});

test("zero values stay, and property flags go only at their default", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const set = (name: string) => layer.properties.find((entry) => entry.path[1] === name)!;
  set("ADBE Position").value = [0, 0];
  set("ADBE Opacity").value = 0;
  set("ADBE Scale").expressionEnabled = true;
  set("ADBE Rotate Z").canVaryOverTime = false;
  const call = await connect(ae);
  const line = find(await call("ae_inspect_layers", { layerIds: [layer.id] }), layer);
  assert.deepEqual(property(line, "ADBE Position").value, [0, 0]);
  assert.deepEqual(property(line, "ADBE Opacity"), {
    path: ["ADBE Transform Group", "ADBE Opacity"],
    value: 0
  });
  assert.equal(property(line, "ADBE Scale").expressionEnabled, true);
  assert.equal(property(line, "ADBE Rotate Z").canVaryOverTime, false);
  assert.equal(property(line, "ADBE Rotate Z").value, 0);
});

test("every field that is not at its default is shown", async () => {
  const ae = new FakeAe();
  const parent = ae.addLayer("null");
  const layer = ae.addLayer("text", "AEMotionAgent:v1 task=test");
  Object.assign(layer, {
    parentId: parent.id,
    trackMatte: { layerId: parent.id, type: "alpha" },
    enabled: false,
    locked: true,
    shy: true,
    solo: true,
    selected: true,
    threeD: true,
    adjustment: true,
    motionBlur: true,
    collapseTransformation: true,
    blendMode: "multiply",
    quality: "draft",
    guide: true
  });
  const glow = fakeEffect("ADBE Glo2");
  glow.enabled = false;
  layer.effects = [glow, fakeEffect("ADBE Drop Shadow")];
  layer.maskList = [
    fakeMask({ ellipse: { x: 0, y: 0, width: 10, height: 10 } }, { inverted: true })
  ];
  const call = await connect(ae);
  for (const name of READS) {
    const line = find(await call(name, args(name, [layer.id])), layer);
    assert.equal(line.parentId, parent.id, name);
    assert.deepEqual(line.trackMatte, { layerId: parent.id, type: "alpha" }, name);
    assert.equal(line.enabled, false, name);
    for (const key of [
      "locked",
      "shy",
      "solo",
      "selected",
      "threeD",
      "adjustment",
      "owned",
      "motionBlur",
      "collapseTransformation",
      "guide"
    ])
      assert.equal(line[key], true, name + " " + key);
    assert.equal(line.blendMode, "multiply", name);
    assert.equal(line.quality, "draft", name);
    const effects = Array.isArray(line.effects) ? line.effects : line.effects.items;
    assert.equal(effects[0].enabled, false, name);
    assert.ok(!("enabled" in effects[1]), name);
    if (name !== "ae_explain_comp") assert.equal(line.maskItems.items[0].inverted, true);
  }
  const flags = find(await call("ae_explain_comp"), layer).flags;
  for (const key of ["guide", "shy", "solo", "collapse", "motionBlur"])
    assert.equal(flags[key], true, key);
});

test("unknown, unreadable and unsupported state never looks like a default", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("text");
  const camera = ae.addLayer("camera");
  const light = ae.addLayer("light");
  layer.effects = [{ ...fakeEffect("ADBE Glo2"), params: null }];
  const call = await connect(ae, (entry) => {
    if (entry.type === "light") entry.lightType = null;
    if (entry.type !== "text") return;
    entry.blendMode = null;
    entry.quality = null;
    entry.maskItems = { complete: false, items: [] };
    entry.textAnimators = { complete: false, items: [] };
    delete entry.markers;
    entry.properties[0].value = null;
  });
  const ids = [layer.id, camera.id, light.id];
  for (const name of ["ae_inspect_comp", "ae_inspect_layers"]) {
    const reply = await call(name, args(name, ids));
    const line = find(reply, layer);
    assert.equal(line.blendMode, null, name);
    assert.equal(line.quality, null, name);
    assert.deepEqual(line.maskItems, { complete: false, items: [] }, name);
    assert.deepEqual(line.textAnimators, { complete: false, items: [] }, name);
    assert.equal(line.effects.items[0].params, null, name);
    assert.ok(!("markers" in line), name);
    // Cameras cannot carry effects or masks: null, unlike a layer without any.
    assert.equal(find(reply, camera).effects, null, name);
    assert.equal(find(reply, camera).maskItems, null, name);
    assert.equal(find(reply, camera).oneNode, false, name);
    assert.equal(find(reply, light).lightType, null, name);
  }
  // An unreadable value keeps its flags: they were not read either.
  const detail = find(await call("ae_inspect_layers", { layerIds: ids }), layer);
  assert.equal(detail.properties[0].value, null);
  assert.equal(detail.properties[0].expressionEnabled, false);
  assert.deepEqual(detail.properties[0].keys, []);
});

test("shape contents that could not be read have no count", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const call = await connect(ae, (entry) => {
    if (entry.type === "shape") entry.vectors = { complete: false, items: [] };
  });
  assert.equal(find(await call("ae_inspect_comp"), layer).vectorItems, null);
});

test("sections named in fields come even when empty", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("text");
  const call = await connect(ae);
  const reply = await call("ae_inspect_layers", {
    layerIds: [layer.id],
    fields: ["effects", "vectors"]
  });
  const line = find(reply, layer);
  assert.deepEqual(line.effects, { complete: true, items: [] });
  assert.equal(line.vectors, null);
  assert.ok(!("maskItems" in line));
});

test("a change to a field the reply left out still refuses the plan", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const call = await connect(ae);
  const seen = await call("ae_inspect_comp");
  assert.ok(!("motionBlur" in find(seen, layer)));
  ae.edit(layer, (entry) => {
    entry.motionBlur = true;
  });
  const refused = await call("ae_apply_plan", move(12, seen.revision, layer.id));
  assert.equal(refused.error.code, "STALE_STATE");
  assert.match(refused.error.message, new RegExp(layer.id + " \\(motionBlur\\)"));
});

test("ae_inspect_comp shows 50 layers unless asked for more, and only those count as shown", async () => {
  const ae = new FakeAe();
  for (let index = 0; index < 50; index++) ae.addLayer("shape");
  const call = await connect(ae);
  const fits = await call("ae_inspect_comp");
  assert.equal(fits.layers.length, 50);
  assert.equal(fits.paging.nextOffset, null);
  assert.equal(fits.summary, undefined);
  for (let index = 0; index < 10; index++) ae.addLayer("text");

  const fresh = await connect(ae);
  const first = await fresh("ae_inspect_comp");
  assert.equal(first.layers.length, 50);
  assert.equal(first.paging.nextOffset, 50);
  assert.deepEqual(first.summary.types, { text: 10, shape: 50 });
  const layers = ae.comps.get(12)!.layers;
  const [top, last] = [layers[0]!, layers[59]!];
  // Something else changes, so the plan is judged against what was shown.
  ae.edit(layers[30]!, (entry) => {
    entry.name = "Owner edit";
  });
  const hidden = await fresh("ae_apply_plan", move(12, first.revision, last.id));
  assert.equal(hidden.error.code, "STALE_STATE");
  assert.match(hidden.error.message, new RegExp("have not inspected: " + last.id + "\\b"));
  const rest = await fresh("ae_inspect_comp", { offset: 50 });
  assert.equal(rest.layers.length, 10);
  assert.equal(rest.paging.nextOffset, null);
  const accepted = await fresh("ae_apply_plan", move(12, first.revision, last.id));
  assert.equal(accepted.status, "ok", JSON.stringify(accepted.error));
  const shown = await fresh("ae_apply_plan", move(12, first.revision, top.id));
  assert.equal(shown.status, "ok", JSON.stringify(shown.error));

  const whole = await fresh("ae_inspect_comp", { limit: 60 });
  assert.equal(whole.layers.length, 60);
  assert.equal(whole.summary, undefined);
});

test("autoOrient, stretch and timeRemap show only off their default", async () => {
  const ae = new FakeAe();
  const plain = ae.addLayer("shape");
  const call = await connect(ae);
  const line = find(await call("ae_inspect_layers", { layerIds: [plain.id] }), plain);
  assert.ok(!("autoOrient" in line), "autoOrient at default stays out");
  assert.ok(!("stretch" in line), "stretch at default stays out");
  assert.ok(!("timeRemap" in line), "timeRemap at default stays out");
  Object.assign(plain, {
    autoOrient: "alongPath",
    stretch: 150,
    timeRemap: { enabled: true, keys: [] }
  });
  const set = find(await call("ae_inspect_layers", { layerIds: [plain.id] }), plain);
  assert.equal(set.autoOrient, "alongPath");
  assert.equal(set.stretch, 150);
  assert.equal(set.timeRemap, true);
});

test("a keyed style property shows as keyed, without its animation digest", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const call = await connect(ae, (l) => {
    l.styles = { outerGlow: { enabled: true, size: 12, animated: { size: "abc123" } } };
  });
  const line = find(await call("ae_inspect_layers", { layerIds: [layer.id] }), layer);
  assert.deepEqual(line.styles, { outerGlow: { enabled: true, size: 12, keyed: ["size"] } });
  assert.doesNotMatch(JSON.stringify(line), /abc123/);
});

test("the tool descriptions name every default the replies leave out", () => {
  const text = (name: string) => TOOLS.find((tool) => tool.name === name)!.description;
  const base = text("ae_inspect_comp");
  assert.match(base, /default 50/);
  for (const key of [...OMITTED, "keys", "expressionEnabled", "inverted"])
    if (key !== "lightType" && key !== "oneNode") assert.ok(base.includes(key), key);
  for (const key of ["canVaryOverTime true", "rovingKeys", "dimensionsSeparated"])
    assert.ok(text("ae_inspect_layers").includes(key), key);
  for (const key of ["source", "expressions", "unsupported", "truncated", "incomplete", "flags"])
    assert.ok(text("ae_explain_comp").includes(key), key);
});
