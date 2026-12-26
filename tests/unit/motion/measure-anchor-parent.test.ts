import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  batchProblem,
  planProblem,
  validateHostRequest,
  type BatchOperation,
  type EditPlan,
  type HostResult
} from "@motion-mcp/contracts";
import {
  applyPlan,
  capturePlanContext,
  centerAnchorDelta,
  chainMatrix2D,
  compilePlan,
  invertAffine,
  localMatrix2D,
  measureWorld2D,
  multiplyAffine,
  validatePlan
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

function close(actual: number, expected: number, eps = 1e-6, msg?: string) {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    (msg ? msg + ": " : "") + `expected ${expected}, got ${actual}`
  );
}

function closeArr(actual: number[], expected: number[], eps = 1e-6, msg?: string) {
  // Native spatial values read back as 3-element arrays; compare the plan's
  // components (the first expected.length).
  assert.ok(actual.length >= expected.length, msg);
  for (let i = 0; i < expected.length; i += 1) close(actual[i]!, expected[i]!, eps, msg);
}

function makeEs3Fixture() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const exec = (method: string, params: Record<string, unknown>): HostResult => {
    const json = JSON.stringify({
      schemaVersion: 1,
      requestId: "map_" + Math.random().toString(36).slice(2, 10),
      method,
      params
    });
    return JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")",
        context
      ) as string
    ) as HostResult;
  };
  const revision = () => exec("inspectComp", { compId: 12 }).revision!;
  const apply = (operations: BatchOperation[]) =>
    exec("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "map_es3",
        summary: "Measure/anchor/parent ES3 test",
        compId: 12,
        expectRevision: revision(),
        operations
      }
    });
  return {
    context,
    exec,
    apply,
    evaluate: (code: string) => runInContext(code, context)
  };
}

async function connectMcp(ae: FakeAe) {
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

test("2D affine matrix math: rotation 90, scale 50%, non-zero anchor, parent chain of two", () => {
  // Single layer: anchor [100, 50], position [400, 300], scale [50, 50], rotation 90°
  const m = localMatrix2D({
    anchor: [100, 50],
    position: [400, 300],
    scale: [50, 50],
    rotation: 90
  });
  const world = measureWorld2D(m, { left: 0, top: 0, width: 200, height: 100 }, [100, 50]);
  // Anchor maps to position [400, 300].
  // 200x100 scaled 50% -> 100x50, rotated 90° -> 50x100 centered at [400, 300] -> [375, 250, 50, 100].
  closeArr(world.anchor, [400, 300]);
  closeArr(world.box, [375, 250, 50, 100]);

  // Parent chain of two:
  // Grandparent: pos [500, 400], scale [50, 50], rot 90, anchor [0, 0]
  // Parent: pos [100, 0], scale [200, 200], rot -90, anchor [0, 0]
  //   -> GP maps parent origin (100, 0) to (500, 450); combined scale = 100%, combined rot = 0°
  // Child: pos [20, 30], scale [100, 100], rot 0, anchor [10, 10], rect [0, 0, 40, 20]
  const chain = chainMatrix2D([
    { anchor: [0, 0], position: [500, 400], scale: [50, 50], rotation: 90 },
    { anchor: [0, 0], position: [100, 0], scale: [200, 200], rotation: -90 },
    { anchor: [10, 10], position: [20, 30], scale: [100, 100], rotation: 0 }
  ]);
  const chained = measureWorld2D(chain, { left: 0, top: 0, width: 40, height: 20 }, [10, 10]);
  closeArr(chained.anchor, [520, 480]);
  closeArr(chained.box, [510, 470, 40, 20]);

  // Invert affine round-trips to identity
  const inv = invertAffine(m)!;
  assert.ok(inv);
  closeArr(multiplyAffine(inv, m), [1, 0, 0, 1, 0, 0]);
  assert.equal(invertAffine([0, 0, 0, 0, 10, 20]), null);

  // centerAnchorDelta keeps comp-space box identical under scale + rotation
  const rect = { left: 10, top: -60, width: 200, height: 80 };
  const oldAnchor: [number, number] = [0, 0];
  const newAnchor: [number, number] = [110, -20];
  const scale: [number, number] = [50, 150];
  const rotation = 37;
  const pos: [number, number] = [600, 350];
  const before = measureWorld2D(
    localMatrix2D({ anchor: oldAnchor, position: pos, scale, rotation }),
    rect,
    oldAnchor
  );
  const [dx, dy] = centerAnchorDelta(oldAnchor, newAnchor, scale, rotation);
  const after = measureWorld2D(
    localMatrix2D({ anchor: newAnchor, position: [pos[0] + dx, pos[1] + dy], scale, rotation }),
    rect,
    newAnchor
  );
  closeArr(after.box, before.box, 1e-9);
});

test("ae_inspect_layers measureFrame returns world {box, anchor} for 2D chains and null for 3D/null", async () => {
  const ae = new FakeAe();
  const comp = ae.comps.get(12)!;
  const { call } = await connectMcp(ae);
  const insp = await call("ae_inspect_comp");
  const created = await call("ae_apply_plan", {
    plan: {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: insp.data.revision },
      intent: "Create parent chain and 3D test layers",
      assumptions: [],
      operations: [
        {
          op: "createShape",
          ref: "gp",
          shape: "rect",
          size: [200, 100],
          fill: "#112233",
          position: [500, 400]
        },
        { op: "setProperty", layer: { ref: "gp" }, property: "scale", value: [50, 50] },
        { op: "setProperty", layer: { ref: "gp" }, property: "rotation", value: 90 },
        {
          op: "createShape",
          ref: "mid",
          shape: "rect",
          size: [100, 100],
          fill: "#112233",
          position: [100, 0]
        },
        { op: "setProperty", layer: { ref: "mid" }, property: "scale", value: [200, 200] },
        { op: "setProperty", layer: { ref: "mid" }, property: "rotation", value: -90 },
        { op: "setParent", layer: { ref: "mid" }, parent: { ref: "gp" }, keep: "values" },
        {
          op: "createShape",
          ref: "leaf",
          shape: "rect",
          size: [40, 20],
          fill: "#445566",
          position: [20, 30]
        },
        { op: "setProperty", layer: { ref: "leaf" }, property: "anchorPoint", value: [-10, 0] },
        { op: "setParent", layer: { ref: "leaf" }, parent: { ref: "mid" }, keep: "values" },
        { op: "createNull", ref: "ctrl", position: [100, 100] },
        {
          op: "createSolid",
          ref: "bg",
          size: [200, 100],
          fill: "#000000",
          position: [300, 200]
        }
      ]
    }
  });
  assert.equal(created.isError, false);
  const refs = created.data.data.createdRefs as Record<string, number>;
  const undoBefore = ae.undoGroups;
  const revBefore = created.data.revision;

  // Without measureFrame: no world field
  const plain = await call("ae_inspect_layers", { layerIds: [refs.leaf!] });
  assert.equal(plain.isError, false);
  assert.equal("world" in plain.data.layers[0], false);

  // With measureFrame: 0 -> read-only, exact world box & anchor
  const measured = await call("ae_inspect_layers", {
    layerIds: [refs.gp!, refs.leaf!, refs.ctrl!, refs.bg!],
    measureFrame: 0
  });
  assert.equal(measured.isError, false);
  assert.equal(ae.undoGroups, undoBefore, "measureFrame must not create undo entries");
  assert.equal(measured.data.revision, revBefore, "measureFrame must not change revision");

  // gp: rect [-100,-50,200,100], scale 50%, rot 90°, pos [500,400] -> box [475,350,50,100], anchor [500,400]
  closeArr(measured.data.layers[0].world.anchor, [500, 400]);
  closeArr(measured.data.layers[0].world.box, [475, 350, 50, 100]);

  // leaf: rect [-20,-10,40,20], anchor [-10,0], pos [20,30] under mid(scale 200,rot -90,pos [100,0]) under gp(scale 50,rot 90,pos [500,400])
  // mid origin in comp = [500, 450], net scale = 100%, net rot = 0°
  // leaf anchor [-10,0] -> comp [520, 480]; rect [-20..20, -10..10] shifted by +[10,0]+[520,480] = [510..550, 470..490]
  closeArr(measured.data.layers[1].world.anchor, [520, 480]);
  closeArr(measured.data.layers[1].world.box, [510, 470, 40, 20]);

  // null -> world: null
  assert.equal(measured.data.layers[2].world, null);

  // solid (200x100, anchor [100,50], pos [300,200]) -> box [200, 150, 200, 100], anchor [300, 200]
  closeArr(measured.data.layers[3].world.anchor, [300, 200]);
  closeArr(measured.data.layers[3].world.box, [200, 150, 200, 100]);

  // 3D parent makes child report world: null
  comp.layers.find((l) => l.id === refs.mid!)!.threeD = true;
  const threeD = await call("ae_inspect_layers", {
    layerIds: [refs.mid!, refs.leaf!],
    measureFrame: 0
  });
  assert.equal(threeD.data.layers[0].world, null);
  assert.equal(threeD.data.layers[1].world, null);

  // Out-of-range measureFrame refuses INVALID_VALUE
  const oob = await call("ae_inspect_layers", { layerIds: [refs.gp!], measureFrame: 9999 });
  assert.equal(oob.isError, true);
  assert.equal(oob.data.error.code, "INVALID_VALUE");
});

test("ES3 inspectLayers measureFrame handles separated Position, 3D layers and rotation/scale", () => {
  const f = makeEs3Fixture();
  f.evaluate(
    "var px = nativeProperty(300, 'px'), py = nativeProperty(200, 'py');" +
      "user.transforms['ADBE Position'].dimensionsSeparated = true;" +
      "user.transforms['ADBE Position_0'] = px; user.transforms['ADBE Position_1'] = py;" +
      "user.transforms['ADBE Anchor Point'].value = [50, 50, 0];" +
      "user.transforms['ADBE Scale'].value = [50, 50, 100];" +
      "user.transforms['ADBE Rotate Z'].value = 90;" +
      "user.sourceRectAtTime = function () { return { left: 0, top: 0, width: 100, height: 60 }; };"
  );
  const res = f.exec("inspectLayers", { compId: 12, layerIds: [431], measureFrame: 0 });
  assert.equal(res.status, "ok", res.error?.message);
  const layer = (res.data as { layers: { world: { box: number[]; anchor: number[] } }[] })
    .layers[0]!;
  // Anchor [50,50] -> comp [300,200].
  // Rect [0..100, 0..60] relative to anchor [50,50] is [-50..50, -50..10], scaled 50% -> [-25..25, -25..5],
  // rotated 90° CW: x'=-y, y'=x -> x' in [-5..25], y' in [-25..25] + [300,200] -> [295, 175, 30, 50].
  closeArr(layer.world.anchor, [300, 200]);
  closeArr(layer.world.box, [295, 175, 30, 50]);

  // 3D layer -> world: null
  f.evaluate("user.threeDLayer = true;");
  const res3d = f.exec("inspectLayers", { compId: 12, layerIds: [431], measureFrame: 0 });
  assert.equal(res3d.status, "ok");
  assert.equal((res3d.data as { layers: { world: unknown }[] }).layers[0]!.world, null);
});

test("centerAnchor contracts, validator refusals, FakeAe static/keyed compensation and copied text", async () => {
  const ae = new FakeAe();
  const initial = await capturePlanContext(ae, 12);
  const seed = await applyPlan(
    ae,
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: initial.revision },
      intent: "Seed layer for centerAnchor tests",
      assumptions: [],
      operations: [
        {
          op: "createShape",
          ref: "seed",
          shape: "rect",
          size: [100, 100],
          fill: "#112233",
          position: [500, 400]
        }
      ]
    },
    initial,
    { requestId: "seed_center" }
  );
  assert.equal(seed.status, "ok");
  const seedId = (seed.data as { createdRefs: Record<string, number> }).createdRefs.seed!;
  const context = await capturePlanContext(ae, 12);

  // Default frame compiles to 0
  const compiled = compilePlan(
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: context.revision },
      intent: "Center anchor default frame",
      assumptions: [],
      operations: [{ op: "centerAnchor", layer: { id: seedId } }]
    },
    context
  );
  assert.deepEqual(compiled.batch.operations[0], {
    op: "centerAnchor",
    layer: { id: seedId },
    frame: 0
  });

  // Invalid frame refused in planProblem
  assert.equal(
    planProblem({
      schemaVersion: 1,
      target: { compId: 12, expectRevision: context.revision },
      intent: "Bad frame",
      assumptions: [],
      operations: [{ op: "centerAnchor", layer: { id: seedId }, frame: -1 }]
    })?.code,
    "INVALID_VALUE"
  );

  // Frame outside comp duration refused by validator
  assert.equal(
    validatePlan(
      {
        schemaVersion: 1,
        target: { compId: 12, expectRevision: context.revision },
        intent: "OOB frame",
        assumptions: [],
        operations: [{ op: "centerAnchor", layer: { id: seedId }, frame: 999 }]
      },
      context
    )?.code,
    "INVALID_VALUE"
  );

  // Refusals: keyed anchor, expression anchor, keyed scale, keyed rotation, keyed 3D rotation
  for (const [label, mutate] of [
    [
      "keyed anchor",
      (c: typeof context) =>
        c.layers[0]!.properties.find((p) => p.path[1] === "ADBE Anchor Point")!.keys.push({
          timeSeconds: 0,
          value: [0, 0]
        })
    ],
    [
      "expression anchor",
      (c: typeof context) => {
        c.layers[0]!.properties.find((p) => p.path[1] === "ADBE Anchor Point")!.expressionEnabled =
          true;
      }
    ],
    [
      "keyed scale",
      (c: typeof context) =>
        c.layers[0]!.properties.find((p) => p.path[1] === "ADBE Scale")!.keys.push({
          timeSeconds: 0,
          value: [100, 100]
        })
    ],
    [
      "keyed rotation",
      (c: typeof context) =>
        c.layers[0]!.properties.find((p) => p.path[1] === "ADBE Rotate Z")!.keys.push({
          timeSeconds: 0,
          value: 0
        })
    ],
    [
      "keyed 3D rotation",
      (c: typeof context) => {
        c.layers[0]!.threeD = true;
        c.layers[0]!.properties.push({
          ...structuredClone(c.layers[0]!.properties[3]!),
          path: ["ADBE Transform Group", "ADBE Rotate Y"],
          keys: [{ timeSeconds: 0, value: 0 }]
        });
      }
    ]
  ] as const) {
    const mutated = structuredClone(context);
    mutate(mutated);
    const err = validatePlan(
      {
        schemaVersion: 1,
        target: { compId: 12, expectRevision: mutated.revision },
        intent: "Refusal " + label,
        assumptions: [],
        operations: [{ op: "centerAnchor", layer: { id: seedId } }]
      },
      mutated
    );
    assert.equal(err?.code, "UNSUPPORTED", "expected UNSUPPORTED for " + label);
  }

  // Static & keyed position compensation + copied text layers centering independently
  const plan: EditPlan = {
    schemaVersion: 1,
    target: { compId: 12, expectRevision: context.revision },
    intent: "Center anchor on text and keyed shape",
    assumptions: [],
    operations: [
      {
        op: "createText",
        ref: "short",
        text: "HI",
        style: { font: context.fonts[0]!, size: 100, fill: "#FFFFFF" },
        position: [500, 400]
      },
      { op: "duplicate", layer: { ref: "short" }, ref: "long" },
      { op: "setText", layer: { ref: "long" }, text: "LONGER TITLE" },
      { op: "setProperty", layer: { ref: "short" }, property: "scale", value: [50, 50] },
      { op: "setProperty", layer: { ref: "short" }, property: "rotation", value: 90 },
      {
        op: "setKeyframes",
        layer: { ref: "long" },
        property: "position",
        keys: [
          { frame: 0, value: [400, 300], ease: "linear" },
          { frame: 15, value: [700, 500], ease: "linear" }
        ]
      }
    ]
  };
  const created = await applyPlan(ae, plan, context, { requestId: "map_center_setup" });
  assert.equal(created.status, "ok", created.error?.message);
  const refs = (created.data as { createdRefs: Record<string, number> }).createdRefs;

  const { call } = await connectMcp(ae);
  const beforeF0 = await call("ae_inspect_layers", {
    layerIds: [refs.short!, refs.long!],
    measureFrame: 0
  });
  const beforeF15 = await call("ae_inspect_layers", {
    layerIds: [refs.long!],
    measureFrame: 15
  });

  const centered = await call("ae_apply_plan", {
    plan: {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: created.revision! },
      intent: "Center both text anchors",
      assumptions: [],
      operations: [
        { op: "centerAnchor", layer: { id: refs.short! } },
        { op: "centerAnchor", layer: { id: refs.long! }, frame: 0 }
      ]
    }
  });
  assert.equal(centered.isError, false);
  assert.deepEqual(centered.data.changedLayerIds, [refs.short!, refs.long!]);

  const afterF0 = await call("ae_inspect_layers", {
    layerIds: [refs.short!, refs.long!],
    measureFrame: 0
  });
  const afterF15 = await call("ae_inspect_layers", {
    layerIds: [refs.long!],
    measureFrame: 15
  });

  // World ink boxes unchanged at frame 0 and frame 15!
  closeArr(afterF0.data.layers[0].world.box, beforeF0.data.layers[0].world.box, 1e-6);
  closeArr(afterF0.data.layers[1].world.box, beforeF0.data.layers[1].world.box, 1e-6);
  closeArr(afterF15.data.layers[0].world.box, beforeF15.data.layers[0].world.box, 1e-6);

  // Each copied text layer centered on its own width (distinct anchors)!
  const shortAnchor = afterF0.data.layers[0].properties.find(
    (p: { path: string[] }) => p.path[1] === "ADBE Anchor Point"
  ).value as number[];
  const longAnchor = afterF0.data.layers[1].properties.find(
    (p: { path: string[] }) => p.path[1] === "ADBE Anchor Point"
  ).value as number[];
  assert.ok(longAnchor[0]! > shortAnchor[0]!, "longer text must get its own wider anchor center");
});

test("ES3 centerAnchor compensates separated X/Y position (static and keyed) and refuses expressions", () => {
  const f = makeEs3Fixture();
  f.evaluate(
    "var px = nativeProperty(400, 'px'), py = nativeProperty(300, 'py');" +
      "px.keys = [{time: 0, value: 400}, {time: 0.5, value: 600}];" +
      "user.transforms['ADBE Position'].dimensionsSeparated = true;" +
      "user.transforms['ADBE Position_0'] = px; user.transforms['ADBE Position_1'] = py;" +
      "user.transforms['ADBE Anchor Point'].value = [0, 0, 0];" +
      "user.transforms['ADBE Scale'].value = [50, 50, 100];" +
      "user.transforms['ADBE Rotate Z'].value = 90;" +
      "user.sourceRectAtTime = function () { return { left: 0, top: 0, width: 200, height: 100 }; };"
  );
  // New anchor = [100, 50]. da = [100, 50], scaled 50% -> [50, 25], rot 90° -> dx = -25, dy = 50.
  const res = f.apply([{ op: "centerAnchor", layer: { id: 431 }, frame: 0 }]);
  assert.equal(res.status, "ok", res.error?.message);
  assert.deepEqual(res.changedLayerIds, [431]);
  closeArr(f.evaluate("user.transforms['ADBE Anchor Point'].value") as number[], [100, 50]);
  close(f.evaluate("user.transforms['ADBE Position_0'].keys[0].value") as number, 375);
  close(f.evaluate("user.transforms['ADBE Position_0'].keys[1].value") as number, 575);
  close(f.evaluate("user.transforms['ADBE Position_1'].value") as number, 350);

  // Refuses expression on separated X Position
  f.evaluate("user.transforms['ADBE Position_0'].expressionEnabled = true;");
  const refused = f.apply([{ op: "centerAnchor", layer: { id: 431 }, frame: 0 }]);
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.equal(refused.error?.partialChanges, false);
});

test("setParent keep mode: default values (original contract), world keeps on-screen position, values warns when jump > 50 px", async () => {
  const ae = new FakeAe();
  const { call } = await connectMcp(ae);
  const insp = await call("ae_inspect_comp");

  // Default keep compiles to "values" (the original setParentWithJump contract)
  const ctx = await capturePlanContext(ae, 12);
  const compiled = compilePlan(
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: ctx.revision },
      intent: "Default setParent keep",
      assumptions: [],
      operations: [
        {
          op: "createShape",
          ref: "box",
          shape: "rect",
          size: [100, 100],
          fill: "#111111",
          position: [100, 100]
        },
        { op: "setParent", layer: { ref: "box" }, parent: null }
      ]
    },
    ctx
  );
  assert.deepEqual(compiled.batch.operations[1], {
    op: "setParent",
    layer: { ref: "box" },
    parent: null,
    keep: "values"
  });

  // Invalid keep refused
  assert.equal(
    planProblem({
      schemaVersion: 1,
      target: { compId: 12, expectRevision: ctx.revision },
      intent: "Bad keep",
      assumptions: [],
      operations: [
        { op: "setParent", layer: { id: 431 }, parent: null, keep: "local" as unknown as "world" }
      ]
    })?.code,
    "INVALID_VALUE"
  );

  // Create parent at [900, 500], childWorld at [400, 300], childValues at [400, 300], childSmall at [400, 300]
  const setup = await call("ae_apply_plan", {
    plan: {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: insp.data.revision },
      intent: "Setup parent and children",
      assumptions: [],
      operations: [
        {
          op: "createShape",
          ref: "parent",
          shape: "rect",
          size: [100, 100],
          fill: "#111111",
          position: [900, 500]
        },
        {
          op: "createShape",
          ref: "nearParent",
          shape: "rect",
          size: [100, 100],
          fill: "#111111",
          position: [30, 0]
        },
        {
          op: "createShape",
          ref: "childWorld",
          shape: "rect",
          size: [80, 80],
          fill: "#222222",
          position: [400, 300]
        },
        {
          op: "createShape",
          ref: "childValues",
          shape: "rect",
          size: [80, 80],
          fill: "#333333",
          position: [400, 300]
        },
        {
          op: "createShape",
          ref: "childSmall",
          shape: "rect",
          size: [80, 80],
          fill: "#444444",
          position: [400, 300]
        }
      ]
    }
  });
  assert.equal(setup.isError, false);
  const refs = setup.data.data.createdRefs as Record<string, number>;

  // World mode (explicit): stays at [400, 300] on screen, no jump warning
  const worldRes = await call("ae_apply_plan", {
    plan: {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: setup.data.revision },
      intent: "Parent in world mode",
      assumptions: [],
      operations: [
        {
          op: "setParent",
          layer: { id: refs.childWorld! },
          parent: { id: refs.parent! },
          keep: "world"
        }
      ]
    }
  });
  assert.equal(worldRes.isError, false);
  assert.deepEqual(worldRes.data.changedLayerIds, [refs.childWorld!]);
  assert.equal(
    worldRes.data.warnings.some((w: string) => w.includes('setParent keep="values"')),
    false
  );
  const afterWorld = await call("ae_inspect_layers", {
    layerIds: [refs.childWorld!],
    measureFrame: 0
  });
  closeArr(afterWorld.data.layers[0].world.anchor, [400, 300]);

  // Values mode with large jump (> 50 px): keeps local [400, 300], jumps to [1300, 800], warns!
  const valuesRes = await call("ae_apply_plan", {
    plan: {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: worldRes.data.revision },
      intent: "Parent in values mode with big jump",
      assumptions: [],
      operations: [
        {
          op: "setParent",
          layer: { id: refs.childValues! },
          parent: { id: refs.parent! },
          keep: "values"
        }
      ]
    }
  });
  assert.equal(valuesRes.isError, false);
  assert.deepEqual(valuesRes.data.changedLayerIds, [refs.childValues!]);
  assert.ok(
    valuesRes.data.warnings.some(
      (w: string) => w.includes('Check: setParent keep="values"') && w.includes("px at frame 0")
    ),
    "expected jump warning, got: " + JSON.stringify(valuesRes.data.warnings)
  );
  const afterValues = await call("ae_inspect_layers", {
    layerIds: [refs.childValues!],
    measureFrame: 0
  });
  closeArr(afterValues.data.layers[0].world.anchor, [1300, 800]);

  // Values mode with small jump (30 px <= 50 px): NO jump warning
  const smallRes = await call("ae_apply_plan", {
    plan: {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: valuesRes.data.revision },
      intent: "Parent in values mode with small move",
      assumptions: [],
      operations: [
        {
          op: "setParent",
          layer: { id: refs.childSmall! },
          parent: { id: refs.nearParent! },
          keep: "values"
        }
      ]
    }
  });
  assert.equal(smallRes.isError, false);
  assert.equal(
    smallRes.data.warnings.some((w: string) => w.includes('setParent keep="values"')),
    false
  );
});

test("ES3 setParent keep=values emits Check warning when world position moves > 50 px", () => {
  const f = makeEs3Fixture();
  f.evaluate(
    "var p = makeLayer('shape'); p.id = 500; allLayers.push(p);" +
      "p.transforms['ADBE Position'].value = [1000, 0, 0];" +
      "user.transforms['ADBE Position'].value = [200, 100, 0];"
  );
  const res = f.apply([
    { op: "setParent", layer: { id: 431 }, parent: { id: 500 }, keep: "values" }
  ]);
  assert.equal(res.status, "ok", res.error?.message);
  assert.ok(
    res.warnings.some((w) => w.includes('Check: setParent keep="values"') && w.includes("1000 px")),
    "expected ES3 jump warning, got: " + JSON.stringify(res.warnings)
  );
});

test("Node and ES3 validation parity for measureFrame, centerAnchor and setParent keep", () => {
  assert.equal(
    validateHostRequest({
      schemaVersion: 1,
      requestId: "req1",
      method: "inspectLayers",
      params: { compId: 12, measureFrame: 0 }
    }),
    true
  );
  assert.equal(
    validateHostRequest({
      schemaVersion: 1,
      requestId: "req2",
      method: "inspectLayers",
      params: { compId: 12, measureFrame: -1 }
    }),
    false
  );
  const f = makeEs3Fixture();
  assert.equal(
    f.exec("inspectLayers", { compId: 12, measureFrame: -1 }).error?.code,
    "VALIDATION_FAILED"
  );
  for (const op of [
    { op: "setParent", layer: { id: 431 }, parent: null },
    { op: "setParent", layer: { id: 431 }, parent: null, keep: "invalid" },
    { op: "centerAnchor", layer: { id: 431 } },
    { op: "centerAnchor", layer: { id: 431 }, frame: -2 }
  ]) {
    const batch = {
      schemaVersion: 1,
      taskId: "parity_batch",
      summary: "Parity check",
      compId: 12,
      expectRevision: "r1-test",
      operations: [op]
    };
    const nodeCode = batchProblem(batch)?.code;
    const es3Code = f.apply([op as unknown as BatchOperation]).error?.code;
    assert.ok(nodeCode, "Node should reject " + JSON.stringify(op));
    assert.equal(es3Code, nodeCode, "ES3/Node parity for " + JSON.stringify(op));
  }
});
