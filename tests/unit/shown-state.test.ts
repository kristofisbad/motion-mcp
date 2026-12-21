import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { EditPlan } from "@motion-mcp/contracts";
import { ShownState, setExpressionsOverride, type CompRead } from "@motion-mcp/core";
import { createAeMcpServer } from "../../apps/mcp-server/src/server";
import { FakeAe } from "../fake-ae/fake-ae";
import { card } from "../fixtures/plans";

setExpressionsOverride(false);

const layer = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  index: 1,
  name: "Layer " + id,
  selected: false,
  parentId: null,
  trackMatte: null,
  startTime: 0,
  properties: [{ path: ["Opacity"], value: 100, keys: [], expressionEnabled: false }],
  ...extra
});
const comp = { id: 12, name: "Main", width: 1920, timeSeconds: 0, layerCount: 3, compMarkers: 0 };
function read(serial: number, layers: ReturnType<typeof layer>[], extra: Partial<CompRead> = {}) {
  return {
    hostSessionId: "h1",
    revision: "r1-n_o_1_" + serial + "_0_12_" + serial,
    comp,
    order: layers.map((entry) => entry.id),
    layers,
    ...extra
  } satisfies CompRead;
}
function plan(from: CompRead, operations: unknown[]): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId: 12, expectRevision: from.revision },
    intent: "Test",
    assumptions: [],
    operations: operations as EditPlan["operations"]
  };
}
const move = (id: number) => ({ op: "setTiming", layer: { id }, timing: { startFrame: 2 } });
function shown(first: CompRead): ShownState {
  const state = new ShownState();
  state.showComp(12, first);
  return state;
}
const message = (verdict: ReturnType<ShownState["check"]>) =>
  verdict.kind === "refuse" ? verdict.error.message : verdict.kind;

test("an old revision holds while the plan's own layers are unchanged", () => {
  const first = read(1, [layer(1), layer(2), layer(3)]);
  const state = shown(first);
  assert.equal(state.check(plan(first, [move(1)]), first).kind, "strict");
  const same = state.check(plan(first, [move(1)]), read(2, [layer(1), layer(2), layer(3)]));
  assert.equal(same.kind, "current");
  assert.equal(same.kind === "current" && same.notes.length, 1);
  // Another layer changed: allowed, but named.
  const other = state.check(
    plan(first, [move(1)]),
    read(3, [layer(1), layer(2, { name: "New" }), layer(3)])
  );
  assert.match(other.kind === "current" ? other.notes.join(" ") : "", /inspected them: 2\./);
  // The target changed: refused, naming the layer and what changed.
  const target = state.check(
    plan(first, [move(1)]),
    read(3, [layer(1, { name: "New" }), layer(2), layer(3)])
  );
  assert.match(message(target), /1 \(name\)/);
  assert.match(
    target.kind === "refuse" ? target.error.hint : "",
    /ae_inspect_layers with compId 12 with layerIds \[1\]/
  );
});
test("parents, their parents and mattes of a target count as dependencies", () => {
  const tree = (over: Record<number, Record<string, unknown>> = {}) => [
    layer(1, { parentId: 2, trackMatte: { layerId: 4, type: "alpha" } }),
    layer(2, { parentId: 3 }),
    layer(3, over[3]),
    layer(4, over[4]),
    layer(5, over[5])
  ];
  const first = read(1, tree());
  const state = shown(first);
  for (const id of [3, 4])
    assert.match(
      message(state.check(plan(first, [move(1)]), read(2, tree({ [id]: { startTime: 1 } })))),
      new RegExp(id + " \\(startTime\\)")
    );
  assert.equal(
    state.check(plan(first, [move(1)]), read(2, tree({ 5: { startTime: 1 } }))).kind,
    "current"
  );
});
test("scrubbing, selecting and moving in the stack do not change a layer", () => {
  const keyed = (value: number) =>
    layer(1, {
      index: value,
      selected: value > 1,
      sourceRect: { left: value },
      properties: [{ path: ["Opacity"], value, keys: [{ frame: 0, value: 5 }] }]
    });
  const first = read(1, [keyed(1)]);
  assert.equal(
    shown(first).check(
      plan(first, [move(1)]),
      read(2, [keyed(2)], { comp: { ...comp, timeSeconds: 1 } })
    ).kind,
    "current"
  );
  const rekeyed = layer(1, {
    properties: [{ path: ["Opacity"], value: 1, keys: [{ frame: 0, value: 6 }] }]
  });
  assert.match(message(shown(first).check(plan(first, [move(1)]), read(2, [rekeyed]))), /1 \(prop/);
});
test("missing, never inspected and deleted state is refused", () => {
  const first = read(1, [layer(1), layer(2)]);
  const state = shown({ ...first, layers: [layer(1)] });
  assert.match(
    message(state.check(plan(first, [move(2)]), read(2, [layer(1), layer(2)]))),
    /not inspected: 2/
  );
  assert.match(
    message(state.check(plan(first, [move(1)]), read(2, [layer(2)]))),
    /no longer in the comp: 1/
  );
  // Nothing known, another host session or another project load: the strict path decides.
  assert.equal(new ShownState().check(plan(first, [move(1)]), read(2, [layer(1)])).kind, "strict");
  assert.equal(
    state.check(plan(first, [move(1)]), read(2, [layer(1)], { hostSessionId: "h2" })).kind,
    "strict"
  );
  assert.equal(
    state.check(plan(first, [move(1)]), read(2, [layer(1)], { revision: "r1-n_o_2_2_0_12_2" }))
      .kind,
    "strict"
  );
});
test("sections left out of a reply stay as last shown", () => {
  const first = read(1, [layer(1)]);
  const state = shown(first);
  const now = read(2, [layer(1, { startTime: 4 })]);
  state.showLayers(12, now, ["startTime"]);
  assert.match(message(state.check(plan(first, [move(1)]), now)), /1 \(startTime\)/);
  state.showLayers(12, now);
  assert.equal(state.check(plan(first, [move(1)]), now).kind, "current");
});
test("comp settings always count; order and comp markers only where a plan uses them", () => {
  const first = read(1, [layer(1), layer(2)]);
  const state = shown(first);
  assert.match(
    message(
      state.check(
        plan(first, [move(1)]),
        read(2, first.layers as never, { comp: { ...comp, width: 9 } })
      )
    ),
    /comp settings changed: width/
  );
  const swapped = read(2, [layer(2), layer(1)]);
  assert.equal(state.check(plan(first, [move(1)]), swapped).kind, "current");
  assert.match(
    message(state.check(plan(first, [{ op: "setOrder", layer: { id: 1 }, index: 1 }]), swapped)),
    /stack order changed/
  );
  const marked = read(2, first.layers as never, { comp: { ...comp, compMarkers: 1 } });
  assert.equal(state.check(plan(first, [move(1)]), marked).kind, "current");
  assert.match(
    message(
      state.check(plan(first, [{ op: "removeOwnedMarkers", target: { comp: true } }]), marked)
    ),
    /compMarkers/
  );
});
test("a palette swap without a layer list depends on every layer", () => {
  const first = read(1, [layer(1), layer(2)]);
  assert.match(
    message(
      shown(first).check(
        plan(first, [{ op: "recolor", map: { "#000000": "#FFFFFF" } }]),
        read(2, [layer(1), layer(2, { name: "x" })])
      )
    ),
    /2 \(name\)/
  );
});

async function connect(ae: FakeAe) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
    };
    return JSON.parse(result.content[0]!.text);
  };
}
const target = (compId: number, revision: string, operations: unknown[]) => ({
  plan: {
    schemaVersion: 1,
    target: { compId, expectRevision: revision },
    intent: "Test",
    assumptions: [],
    operations
  }
});
test("work in one comp does not stale another, and a plan's own result is remembered", async () => {
  const ae = new FakeAe();
  ae.addComp(40, "Other");
  const other = ae.addLayerTo(40);
  const call = await connect(ae);
  const main = await call("ae_inspect_comp", { compId: 12 });
  const second = await call("ae_inspect_comp", { compId: 40 });
  const made = await call("ae_apply_plan", target(12, main.revision, [card]));
  assert.equal(made.status, "ok");
  const moved = await call("ae_apply_plan", target(40, second.revision, [move(other.id)]));
  assert.equal(moved.status, "ok", JSON.stringify(moved.error));
  assert.match(moved.warnings.join(" "), /nothing the plan depends on did/);
  // The layer the first plan created was never inspected, but its author knows it.
  const again = await call(
    "ae_apply_plan",
    target(12, made.revision, [move(made.createdLayerIds[0])])
  );
  assert.equal(again.status, "ok", JSON.stringify(again.error));
});
test("the same plan is never applied twice from its old revision", async () => {
  const ae = new FakeAe();
  const call = await connect(ae);
  const main = await call("ae_inspect_comp");
  assert.equal((await call("ae_apply_plan", target(12, main.revision, [card]))).status, "ok");
  const count = ae.comps.get(12)!.layers.length;
  const replay = await call("ae_apply_plan", target(12, main.revision, [card]));
  assert.equal(replay.error.code, "STALE_STATE");
  assert.match(replay.error.message, /already applied/);
  assert.equal(ae.comps.get(12)!.layers.length, count);
});
test("a rebased plan's revision does not vouch for layers the owner changed", async () => {
  const ae = new FakeAe();
  const mine = ae.addLayer("shape");
  const theirs = ae.addLayer("shape");
  const call = await connect(ae);
  const main = await call("ae_inspect_comp");
  ae.edit(theirs, (entry) => {
    entry.name = "Owner edit";
  });
  const first = await call("ae_apply_plan", target(12, main.revision, [move(mine.id)]));
  assert.equal(first.status, "ok", JSON.stringify(first.error));
  assert.match(first.warnings.join(" "), new RegExp("inspected them: " + theirs.id + "\\."));
  const refused = await call("ae_apply_plan", target(12, first.revision, [move(theirs.id)]));
  assert.equal(refused.error.code, "STALE_STATE");
  assert.match(refused.error.message, new RegExp(theirs.id + " \\(name\\)"));
  const seen = await call("ae_inspect_layers", { compId: 12, layerIds: [theirs.id] });
  const accepted = await call("ae_apply_plan", target(12, seen.revision, [move(theirs.id)]));
  assert.equal(accepted.status, "ok", JSON.stringify(accepted.error));
});
