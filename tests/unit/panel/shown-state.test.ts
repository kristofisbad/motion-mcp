import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BATCH_CONTRACT, type EditPlan } from "@motion-mcp/contracts";
import {
  ShownState,
  capturePlanContext,
  setExpressionsOverride,
  type CompRead
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe, fakeMask } from "../../fake-ae/fake-ae";
import { card } from "../../fixtures/plans";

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
test("a refusal names other changed layers and remembers them as unseen", () => {
  const first = read(1, [layer(1), layer(2), layer(3)]);
  const state = shown(first);
  const edited = read(2, [layer(1, { name: "A" }), layer(2, { name: "B" }), layer(3)]);
  const refused = state.check(plan(first, [move(1)]), edited);
  assert.equal(refused.kind, "refuse");
  assert.match(message(refused), /1 \(name\)/);
  assert.match(message(refused), /Other layers changed since you last inspected them: 2\./);
  // Re-inspecting only layer 1 and resubmitting with the current revision is
  // accepted, but layer 2 is still named as unseen.
  state.showLayers(12, { ...edited, layers: [edited.layers[0]!] });
  const rebased = state.check(plan(edited, [move(1)]), edited);
  assert.equal(rebased.kind, "current");
  assert.match(rebased.kind === "current" ? rebased.notes.join(" ") : "", /inspected them: 2\./);
  // A plan on layer 2 with that revision is refused: it was never shown again.
  const onTwo = state.check(plan(edited, [move(2)]), edited);
  assert.equal(onTwo.kind, "refuse");
  assert.match(message(onTwo), /2 \(name\)/);
  // After layer 2 is inspected too, the current revision is accepted cleanly.
  state.showLayers(12, edited);
  const recovered = state.check(plan(edited, [move(2)]), edited);
  assert.ok(recovered.kind === "strict" || recovered.kind === "current");
  assert.deepEqual(recovered.kind === "current" ? recovered.notes : [], []);
});
test("after a refusal a current revision is compared until the layer is shown again", () => {
  const first = read(1, [layer(1), layer(2)]);
  const state = shown(first);
  const now = read(2, [layer(1, { name: "New" }), layer(2)]);
  assert.equal(state.check(plan(first, [move(1)]), now).kind, "refuse");
  // The new revision alone (for example from ae_status) shows nothing.
  assert.equal(state.check(plan(now, [move(1)]), now).kind, "refuse");
  state.showLayers(12, now);
  assert.notEqual(state.check(plan(now, [move(1)]), now).kind, "refuse");
});

test("a separated Position leader that follows its keyed X is not a change", () => {
  const separated = (value: number[], x: number) =>
    layer(1, {
      properties: [
        {
          path: ["ADBE Transform Group", "ADBE Position"],
          value,
          keys: [],
          expressionEnabled: false,
          dimensionsSeparated: true
        },
        {
          path: ["ADBE Transform Group", "ADBE Position_0"],
          value: value[0],
          keys: [{ timeSeconds: 0, value: x }],
          expressionEnabled: false,
          dimensionsSeparated: false
        }
      ]
    });
  const first = read(1, [separated([10, 5], 10)]);
  const state = shown(first);
  const scrubbed = state.check(plan(first, [move(1)]), read(2, [separated([60, 5], 10)]));
  assert.equal(scrubbed.kind, "current");
  const edited = state.check(plan(first, [move(1)]), read(3, [separated([60, 5], 11)]));
  assert.equal(edited.kind, "refuse");
});

test("an exact revision still compares what was shown", () => {
  const first = read(1, [layer(1), layer(2), layer(3)]);
  const state = shown(first);
  // The client learned the current revision without inspecting anything (an
  // ae_status-style read), but the user changed shown layer 2 since: an exact
  // revision must not let a plan on it through blindly.
  const now = read(1, [layer(1), layer(2, { name: "Owner edit" }), layer(3)]);
  const onTwo = state.check(plan(now, [move(2)]), now);
  assert.equal(onTwo.kind, "refuse");
  assert.match(message(onTwo), /2 \(name\)/);
  // A plan on an unchanged shown layer applies, noting the changed other.
  const onOne = state.check(plan(now, [move(1)]), now);
  assert.equal(onOne.kind, "current");
  assert.match(onOne.kind === "current" ? onOne.notes.join(" ") : "", /inspected them: 2\./);
  // Never-inspected layers and comp settings do not refuse an exact revision.
  const partial = new ShownState();
  partial.showLayers(12, { hostSessionId: "h1", revision: first.revision, layers: [layer(1)] });
  const twoLayers = read(1, [layer(1), layer(2)]);
  assert.notEqual(partial.check(plan(twoLayers, [move(2)]), twoLayers).kind, "refuse");
  // An unchanged comp with an exact revision returns no notes.
  const clean = shown(first).check(plan(first, [move(1)]), first);
  assert.equal(clean.kind, "strict");
});

test("an exact revision never starts refusing layers that were not shown", () => {
  const first = read(1, [layer(1)]);
  const state = new ShownState();
  state.showLayers(12, { hostSessionId: "h1", revision: first.revision, layers: [layer(1)] });
  const now = read(1, [layer(1, { name: "Owner edit" }), layer(2)]);
  assert.equal(state.check(plan(now, [move(1)]), now).kind, "refuse");
  // The refusal (and a note) about layer 1 leaves layer 2 usable, twice.
  assert.notEqual(state.check(plan(now, [move(2)]), now).kind, "refuse");
  assert.notEqual(state.check(plan(now, [move(2)]), now).kind, "refuse");
});

test("an applied plan never takes over a stack order the user changed", () => {
  const first = read(1, [layer(1), layer(2), layer(3)]);
  const state = shown(first);
  const before = read(2, [layer(3), layer(1), layer(2)]);
  const after = read(3, [layer(3), layer(1, { startTime: 2 }), layer(2)]);
  assert.equal(state.check(plan(before, [move(1)]), before).kind, "current");
  state.applied(12, plan(before, [move(1)]), before, [1], after);
  const order = { op: "setOrder", layer: { id: 1 }, index: 1 } as never;
  assert.equal(state.check(plan(after, [order]), after).kind, "refuse");
});

test("an applied plan refreshes its own side effects but never launders a drift", () => {
  const first = read(1, [layer(1), layer(2), layer(3)]);
  const planA = plan(first, [move(1)]);
  // Plan A touched layer 1 and changed layer 3 as an unreported side effect.
  const state = shown(first);
  const before = read(2, [layer(1), layer(2), layer(3)]);
  const after = read(3, [layer(1, { startTime: 2 }), layer(2), layer(3, { name: "Side effect" })]);
  state.applied(12, planA, before, [1], after);
  // Plan B with A's result revision (exact) on the side-effect layer applies.
  assert.notEqual(state.check(plan(after, [move(3)]), after).kind, "refuse");
  // A layer that had already drifted before the plan stays stale.
  const drifted = shown(first);
  const beforeDrift = read(2, [layer(1), layer(2), layer(3, { name: "Owner edit" })]);
  const afterDrift = read(3, [
    layer(1, { startTime: 2 }),
    layer(2),
    layer(3, { name: "Owner edit 2" })
  ]);
  drifted.applied(12, planA, beforeDrift, [1], afterDrift);
  const onThree = drifted.check(plan(afterDrift, [move(3)]), afterDrift);
  assert.equal(onThree.kind, "refuse");
  assert.match(message(onThree), /3 \(name\)/);
});

test("a keyed style property follows its animation digest, not the playhead", () => {
  const styled = (size: number, digest: string) =>
    layer(1, { styles: { outerGlow: { enabled: true, size, animated: { size: digest } } } });
  const first = read(1, [styled(12, "aaa")]);
  const state = shown(first);
  // Scrubbing moves the current value but not the digest: not a change.
  assert.equal(state.check(plan(first, [move(1)]), read(2, [styled(40, "aaa")])).kind, "current");
  // A real key edit changes the digest: refused, naming the styles section.
  assert.match(
    message(state.check(plan(first, [move(1)]), read(3, [styled(40, "bbb")]))),
    /1 \(styles\)/
  );
  // A static style property still compares its value directly.
  const plain = (size: number) => layer(1, { styles: { outerGlow: { enabled: true, size } } });
  const staticFirst = read(1, [plain(12)]);
  const staticState = shown(staticFirst);
  assert.equal(
    staticState.check(plan(staticFirst, [move(1)]), read(2, [plain(12)])).kind,
    "current"
  );
  assert.match(
    message(staticState.check(plan(staticFirst, [move(1)]), read(3, [plain(40)]))),
    /1 \(styles\)/
  );
});

test("a comp read that details every layer clears the unseen state", () => {
  const first = read(1, [layer(1), layer(2)]);
  const state = shown(first);
  const edited = read(2, [layer(1, { name: "A" }), layer(2, { name: "B" })]);
  assert.equal(state.check(plan(first, [move(1)]), edited).kind, "refuse");
  // A partial comp read (one layer detailed) leaves the unseen state standing.
  state.showComp(12, { ...edited, layers: [edited.layers[0]!] });
  const partial = state.check(plan(edited, [move(1)]), edited);
  assert.equal(partial.kind, "current");
  assert.match(partial.kind === "current" ? partial.notes.join(" ") : "", /inspected them: 2\./);
  // A full comp read clears it: the next exact-revision plan is strict.
  state.showComp(12, edited);
  assert.equal(state.check(plan(edited, [move(1)]), edited).kind, "strict");
});

async function connect(ae: FakeAe) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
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
test("a refusal remembers other changed layers until they are inspected again", async () => {
  const ae = new FakeAe();
  const mine = ae.addLayer("shape");
  const theirs = ae.addLayer("shape");
  const call = await connect(ae);
  const main = await call("ae_inspect_comp");
  ae.edit(mine, (entry) => {
    entry.name = "Owner A";
  });
  ae.edit(theirs, (entry) => {
    entry.name = "Owner B";
  });
  // The plan on `mine` is refused, naming both changed layers.
  const first = await call("ae_apply_plan", target(12, main.revision, [move(mine.id)]));
  assert.equal(first.error.code, "STALE_STATE");
  assert.match(first.error.message, new RegExp(mine.id + " \\(name\\)"));
  assert.match(first.error.message, new RegExp("inspected them: " + theirs.id + "\\b"));
  // Re-inspecting only `mine` and resubmitting is accepted, still naming `theirs`.
  const seen = await call("ae_inspect_layers", { compId: 12, layerIds: [mine.id] });
  const second = await call("ae_apply_plan", target(12, seen.revision, [move(mine.id)]));
  assert.equal(second.status, "ok", JSON.stringify(second.error));
  assert.match(second.warnings.join(" "), new RegExp("inspected them: " + theirs.id + "\\b"));
  // `theirs` was never shown again: editing it with the result revision is refused.
  const third = await call("ae_apply_plan", target(12, second.revision, [move(theirs.id)]));
  assert.equal(third.error.code, "STALE_STATE");
  assert.match(third.error.message, new RegExp(theirs.id + " \\(name\\)"));
  // Inspecting it clears the state: accepted without extra notes.
  const seenTheirs = await call("ae_inspect_layers", { compId: 12, layerIds: [theirs.id] });
  const fourth = await call("ae_apply_plan", target(12, seenTheirs.revision, [move(theirs.id)]));
  assert.equal(fourth.status, "ok", JSON.stringify(fourth.error));
  assert.doesNotMatch(fourth.warnings.join(" "), /inspected them|changed after the inspection/);
});
test("the path hash detects unseen vertex edits but never reaches the AI", async () => {
  const ae = new FakeAe();
  const shaped = ae.addLayer("shape");
  shaped.maskList = [
    fakeMask({
      path: {
        vertices: [
          [0, 0],
          [50, 0],
          [50, 50]
        ],
        closed: true
      }
    })
  ];
  shaped.vectors = [
    {
      matchName: BATCH_CONTRACT.shapes.group,
      name: "Group 1",
      enabled: true,
      children: [
        {
          matchName: BATCH_CONTRACT.shapes.pathGroup,
          name: "Path 1",
          enabled: true,
          shape: {
            vertexCount: 3,
            closed: true,
            keyed: false,
            expressionEnabled: false,
            geometry: {
              vertices: [
                [0, 0],
                [10, 0],
                [10, 10]
              ],
              inTangents: [
                [0, 0],
                [0, 0],
                [0, 0]
              ],
              outTangents: [
                [0, 0],
                [0, 0],
                [0, 0]
              ],
              closed: true
            }
          }
        }
      ]
    }
  ];
  const other = ae.addLayer("shape");
  // The raw read carries the hash for both path kinds, and the normalized
  // plan context accepts and keeps it.
  const context = await capturePlanContext(ae, 12);
  assert.match(JSON.stringify(context), /"hash":"[0-9a-f]{1,16}"/);
  const call = await connect(ae);
  const main = await call("ae_inspect_comp");
  const detail = await call("ae_inspect_layers", { compId: 12, layerIds: [shaped.id] });
  // The hash is the shown state's detector, not AI content.
  assert.doesNotMatch(JSON.stringify(main), /"hash"/);
  assert.doesNotMatch(JSON.stringify(detail), /"hash"/);
  // Moving one vertex (same count, same closed flag) is only visible in the hash.
  ae.edit(shaped, (entry) => {
    entry.maskList![0]!.path.vertices[0]![0] += 5;
  });
  const applied = await call("ae_apply_plan", target(12, main.revision, [move(other.id)]));
  assert.equal(applied.status, "ok", JSON.stringify(applied.error));
  assert.match(applied.warnings.join(" "), new RegExp("inspected them: " + shaped.id + "\\b"));
});

test("an exact revision refuses a shown layer the user changed, notes it for others", async () => {
  const ae = new FakeAe();
  const five = ae.addLayer("shape");
  const six = ae.addLayer("shape");
  const call = await connect(ae);
  await call("ae_inspect_comp", { compId: 12 });
  // The user edits layer five; the client learns the current revision without
  // inspecting anything (an ae_status-style read shows no layer).
  ae.edit(five, (entry) => {
    entry.name = "Owner edit";
  });
  const current = ae.revision(12);
  const onFive = await call("ae_apply_plan", target(12, current, [move(five.id)]));
  assert.equal(onFive.error?.code, "STALE_STATE", JSON.stringify(onFive));
  assert.match(onFive.error?.message ?? "", new RegExp(five.id + " \\(name\\)"));
  // A plan on the unchanged layer six applies with the note about layer five.
  const onSix = await call("ae_apply_plan", target(12, current, [move(six.id)]));
  assert.equal(onSix.status, "ok", JSON.stringify(onSix.error));
  assert.match(onSix.warnings.join(" "), new RegExp("inspected them: " + five.id + "\\b"));
  // Re-inspecting clears the state: an exact plan on the unchanged comp is
  // accepted without notes.
  const again = await call("ae_inspect_comp", { compId: 12 });
  const clean = await call("ae_apply_plan", target(12, again.revision, [move(six.id)]));
  assert.equal(clean.status, "ok", JSON.stringify(clean.error));
  assert.doesNotMatch(clean.warnings.join(" "), /inspected them|changed after the inspection/);
});

test("a plan's own unreported side effect does not stale the next exact plan", async () => {
  const ae = new FakeAe();
  const one = ae.addLayer("shape");
  ae.addLayer("shape");
  const three = ae.addLayer("shape");
  // A host that changes layer three as a side effect of plan A without
  // reporting it in changedLayerIds (parent, matte and precompose side
  // effects can escape the report). The mutation stays inside plan A's
  // revision, like a real host side effect.
  const bridge = Object.create(ae) as FakeAe;
  const original = ae.request.bind(ae);
  let sideEffect = false;
  bridge.request = async (request, pin) => {
    const reply = await original(request, pin);
    if (sideEffect && request.method === "applyBatch" && reply.result.status === "ok") {
      sideEffect = false;
      three.name = "Side effect";
    }
    return reply;
  };
  const call = await connect(bridge);
  const main = await call("ae_inspect_comp", { compId: 12 });
  sideEffect = true;
  const first = await call("ae_apply_plan", target(12, main.revision, [move(one.id)]));
  assert.equal(first.status, "ok", JSON.stringify(first.error));
  // Plan B uses A's result revision (exact) on the side-effect layer: the
  // client's own plan must never cause this refusal.
  const second = await call("ae_apply_plan", target(12, first.revision, [move(three.id)]));
  assert.equal(second.status, "ok", JSON.stringify(second.error));
});
