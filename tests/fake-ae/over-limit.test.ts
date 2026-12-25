import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { LIMITS, type HostResult, type PlanContext } from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext } from "@motion-mcp/core";
import { hostSource } from "../fixtures/host-source";
import { nativeStub } from "../fixtures/native-stub";
import { FakeAe, type FakeLayer } from "./fake-ae";

// One layer past an inspection limit must not stop plans that leave it alone.
const KEYS = LIMITS.inspectKeys + 1;
const plan = (context: PlanContext, operations: unknown[]) => ({
  schemaVersion: 1,
  target: { compId: 12, expectRevision: context.revision },
  intent: "Over-limit layer",
  assumptions: [],
  operations
});
async function run(ae: FakeAe, operations: unknown[], requestId: string) {
  const context = await capturePlanContext(ae, 12);
  return applyPlan(ae, plan(context, operations), context, { requestId });
}
function heavyKeys(layer: FakeLayer) {
  const opacity = layer.properties.find((entry) => entry.path[1] === "ADBE Opacity")!;
  opacity.keys = Array.from({ length: KEYS }, (_, index) => ({
    time: index / 1000,
    value: 50,
    key: { frame: index, value: 50, interpolation: "linear" }
  })) as typeof opacity.keys;
}
const setOpacity = (id: number) => ({
  op: "setProperty",
  layer: { id },
  property: "opacity",
  value: 40
});

test("a layer with too many keys stops only the plans that name it", async () => {
  const ae = new FakeAe();
  const heavy = ae.addLayerTo(12, "shape", "Dots");
  const other = ae.addLayerTo(12, "shape", "Card");
  heavyKeys(heavy);
  const free = await run(ae, [setOpacity(other.id)], "free");
  assert.equal(free.status, "ok", free.error?.message);
  const named: [string, unknown[]][] = [
    ["edit", [setOpacity(heavy.id)]],
    ["duplicate", [{ op: "duplicate", layer: { id: heavy.id }, ref: "dup", name: "Dup" }]],
    ["switches", [{ op: "setLayerSwitches", layer: { id: heavy.id }, switches: { shy: true } }]],
    ["copy_from", [{ op: "copyAnimation", from: { id: heavy.id }, to: [{ id: other.id }] }]],
    [
      "copy_pattern",
      [{ op: "copyAnimation", from: { id: other.id }, to: { comps: [12], match: "Do*" } }]
    ]
  ];
  for (const [name, operations] of named) {
    const refused = await run(ae, operations, name);
    assert.equal(refused.error?.code, "LIMIT_EXCEEDED", name + JSON.stringify(refused.error));
    assert.match(refused.error!.message, new RegExp(`Layer ${heavy.id} \\("Dots"\\)`), name);
    assert.match(refused.error!.message, /2001 keys on ADBE Transform Group\/ADBE Opacity/);
    assert.equal(refused.error?.partialChanges, false);
  }
});

test("a text animator with nine selectors stops only animator edits on its layer", async () => {
  const ae = new FakeAe();
  const title = ae.addLayerTo(12, "text", "Title");
  const context = await capturePlanContext(ae, 12);
  const added = await applyPlan(
    ae,
    plan(context, [{ op: "addTextAnimator", layer: { id: title.id }, properties: { opacity: 0 } }]),
    context,
    { requestId: "animator" }
  );
  assert.equal(added.status, "ok", added.error?.message);
  const atom = ae.comps.get(12)!.layers.find((layer) => layer.id === title.id)!.animators![0]!;
  while (atom.selectors.length < 9) atom.selectors.push(structuredClone(atom.selectors[0]!));
  const free = await run(ae, [setOpacity(title.id)], "free");
  assert.equal(free.status, "ok", free.error?.message);
  const refused = await run(
    ae,
    [
      {
        op: "setTextAnimatorSelector",
        layer: { id: title.id },
        animator: { index: 1 },
        patch: { start: 10 }
      }
    ],
    "refused"
  );
  assert.equal(refused.error?.code, "LIMIT_EXCEEDED", JSON.stringify(refused.error));
  assert.match(refused.error!.message, new RegExp(`Layer ${title.id} \\("Title"\\).*9 selectors`));
});

test("ES3 inspection counts the keys past the limit instead of failing", () => {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `(function () {
      function fill(property) {
        for (var i = 0; i < ${KEYS}; i += 1) property.keys.push({ time: i / 1000, value: 5 });
      }
      fill(user.transforms["ADBE Opacity"]);
      var blur = effectNode("ADBE Gaussian Blur 2");
      fill(blur.params[0]);
      user.effects.nodes.push(blur);
    })()`,
    vm
  );
  const json = JSON.stringify({
    schemaVersion: 1,
    requestId: "over_limit",
    method: "inspectLayers",
    params: { compId: 12, layerIds: [431] }
  });
  const result = JSON.parse(
    runInContext("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")", vm) as string
  ) as HostResult;
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const layer = (
    result.data as unknown as {
      layers: {
        properties: { path: string[]; keys: unknown[]; keysOmitted?: number }[];
        effects: { items: { params: { keys: unknown[]; keysOmitted?: number }[] }[] };
      }[];
    }
  ).layers[0]!;
  const opacity = layer.properties.find((entry) => entry.path[1] === "ADBE Opacity")!;
  assert.deepEqual([opacity.keys.length, opacity.keysOmitted], [0, KEYS]);
  const [blurriness, edges] = layer.effects.items[0]!.params;
  assert.deepEqual([blurriness!.keys.length, blurriness!.keysOmitted], [0, KEYS]);
  assert.equal(edges!.keysOmitted, undefined);
});
