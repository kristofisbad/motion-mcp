import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  BATCH_CONTRACT,
  EDIT_PLAN_SCHEMA,
  batchProblem,
  planProblem,
  validateHostResult,
  validateToolResult,
  type EditPlan,
  type HostResult,
  type LayerSwitchesPatch,
  type PlanOperation
} from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext, compilePlan, validatePlan } from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";
import { card, editPlan } from "../../fixtures/plans";

const owned = "AEMotionAgent:v1 task=earlier";

async function connectMcp(ae: FakeAe) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "switches-test", version: "0.0.0" });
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

function native(setup = "") {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(
    `
    var shape = makeLayer("shape"); shape.id = 100; shape.name = "Shape"; shape.comment = "AEMotionAgent:v1 task=earlier"; allLayers.unshift(shape);
    var solid = makeLayer("footage"); solid.id = 101; solid.name = "Solid"; solid.source = nativeSource("Solid", [400, 300], [0.2, 0.4, 0.6], 1); solid.canSetCollapseTransformation = true; solid.comment = "AEMotionAgent:v1 task=earlier"; allLayers.unshift(solid);
    var preCompItem = nativeComp("Nested", 640, 360, 1, 2, 30);
    var precomp = makeLayer("precomp"); precomp.id = 102; precomp.name = "Nested"; precomp.source = preCompItem; precomp.canSetCollapseTransformation = true; precomp.comment = "AEMotionAgent:v1 task=earlier"; allLayers.unshift(precomp);
    var rasterItem = new FootageItem(); rasterItem.id = nextItemId++; rasterItem.name = "Photo.png"; rasterItem.width = 800; rasterItem.height = 600; rasterItem.mainSource = {}; nativeItems.push(rasterItem); app.project.numItems = nativeItems.length;
    var raster = makeLayer("footage"); raster.id = 103; raster.name = "Photo"; raster.source = rasterItem; raster.canSetCollapseTransformation = false; raster.comment = "AEMotionAgent:v1 task=earlier"; allLayers.unshift(raster);
    var nullL = makeLayer("null"); nullL.id = 104; nullL.name = "Null"; nullL.source = nativeSource("Null", [100, 100], [1, 0, 0], 1); nullL.canSetCollapseTransformation = false; nullL.comment = "AEMotionAgent:v1 task=earlier"; allLayers.unshift(nullL);
    var cam = makeLayer("camera"); cam.id = 105; cam.name = "Cam"; allLayers.unshift(cam);
    var light = makeLayer("light"); light.id = 106; light.name = "KeyLight"; allLayers.unshift(light);
    ${setup}
    `,
    vm
  );
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "switches9", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const apply = (operations: unknown[]) => {
    const revision = call("inspectComp").revision!;
    evaluate("events.length = 0");
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "switches_s17",
        summary: "Stage 17 layer switches",
        compId: 12,
        expectRevision: revision,
        operations
      }
    });
  };
  return { evaluate, call, apply };
}

test("setLayerSwitches structural validation has Node plan, Node batch and ES3 host parity", () => {
  const f = native();
  const makePlan = (op: Record<string, unknown>) => ({
    schemaVersion: 1,
    target: { compId: 12, expectRevision: "r1-x" },
    intent: "Switch validation",
    assumptions: [],
    operations: [op]
  });
  const makeBatch = (op: Record<string, unknown>) => ({
    schemaVersion: 1,
    taskId: "sw_check",
    summary: "Switch validation",
    compId: 12,
    expectRevision: f.call("inspectComp").revision!,
    operations: [op]
  });
  const layer = { id: 100 };
  const cases: [Record<string, unknown>, string | undefined][] = [
    [{ op: "setLayerSwitches", layer, switches: { motionBlur: true } }, undefined],
    [{ op: "setLayerSwitches", layer, switches: { shy: true } }, undefined],
    [{ op: "setLayerSwitches", layer, switches: { locked: true } }, undefined],
    [{ op: "setLayerSwitches", layer, switches: { solo: true } }, undefined],
    [{ op: "setLayerSwitches", layer, switches: { collapseTransformation: true } }, undefined],
    [{ op: "setLayerSwitches", layer, switches: { adjustmentLayer: true } }, undefined],
    [{ op: "setLayerSwitches", layer, switches: { quality: "best" } }, undefined],
    [{ op: "setLayerSwitches", layer, switches: { quality: "draft" } }, undefined],
    [{ op: "setLayerSwitches", layer, switches: { quality: "wireframe" } }, undefined],
    [{ op: "setLayerSwitches", layer, switches: { label: 0 } }, undefined],
    [{ op: "setLayerSwitches", layer, switches: { label: 16 } }, undefined],
    [
      {
        op: "setLayerSwitches",
        layer,
        switches: {
          motionBlur: true,
          shy: true,
          locked: false,
          solo: true,
          collapseTransformation: true,
          adjustmentLayer: true,
          quality: "draft",
          label: 9
        }
      },
      undefined
    ],
    // Refusals:
    [{ op: "setLayerSwitches", layer, switches: {} }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: null }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: [] }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { samplingQuality: "bicubic" } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { enabled: false } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { motionBlur: 1 } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { shy: "yes" } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { locked: 0 } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { solo: null } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { collapseTransformation: 1 } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { adjustmentLayer: "true" } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { quality: "BEST" } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { quality: "half" } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { label: -1 } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { label: 17 } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { label: 1.5 } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer, switches: { label: "3" } }, "INVALID_VALUE"],
    [{ op: "setLayerSwitches", layer }, "VALIDATION_FAILED"],
    [{ op: "setLayerSwitches", layer, switches: { shy: true }, extra: 1 }, "VALIDATION_FAILED"],
    [
      { op: "setLayerSwitches", layer: { ref: "missing" }, switches: { shy: true } },
      "VALIDATION_FAILED"
    ]
  ];
  for (const [op, expected] of cases) {
    const pIssue = planProblem(makePlan(op));
    const bIssue = batchProblem(makeBatch(op));
    assert.equal(pIssue?.code, expected, "planProblem " + JSON.stringify(op));
    assert.equal(bIssue?.code, expected, "batchProblem " + JSON.stringify(op));
    if (expected !== undefined) {
      const hostRes = f.apply([op]);
      assert.equal(hostRes.error?.code, expected, "ES3 host " + JSON.stringify(op));
      assert.equal(f.evaluate("events.length"), 0, "no writes on refusal " + JSON.stringify(op));
    }
  }
  // Schema advertises setLayerSwitches with minProperties 1 and exact enum/bounds.
  const ops = (
    EDIT_PLAN_SCHEMA.properties.operations as {
      items: {
        oneOf: {
          properties: Record<
            string,
            {
              const?: string;
              minProperties?: number;
              properties?: Record<string, { enum?: string[]; minimum?: number; maximum?: number }>;
            }
          >;
        }[];
      };
    }
  ).items.oneOf;
  const schema = ops.find((entry) => entry.properties.op?.const === "setLayerSwitches")!;
  assert.ok(schema, "setLayerSwitches in EDIT_PLAN_SCHEMA");
  assert.equal(schema.properties.switches?.minProperties, 1);
  assert.deepEqual(
    schema.properties.switches?.properties?.quality?.enum,
    Object.keys(BATCH_CONTRACT.layerQualities)
  );
  assert.equal(schema.properties.switches?.properties?.label?.minimum, 0);
  assert.equal(schema.properties.switches?.properties?.label?.maximum, 16);
  assert.equal("samplingQuality" in (schema.properties.switches?.properties ?? {}), false);
});

test("every switch round-trips through FakeAe, MCP inspection and ES3 host", async () => {
  const ae = new FakeAe();
  // A precomp layer: AE 26.5 shape/text layers cannot switch collapse.
  const shape = ae.addLayer("precomp", owned);
  const { call } = await connectMcp(ae);
  const before = await call("ae_inspect_layers", { compId: 12, layerIds: [shape.id] });
  assert.equal(before.isError, false);
  const b0 = before.data.layers[0] as Record<string, unknown>;
  // Replies leave switches out while they are at their default.
  for (const key of [
    "shy",
    "solo",
    "motionBlur",
    "collapseTransformation",
    "quality",
    "locked",
    "adjustment"
  ])
    assert.ok(!(key in b0), key);
  assert.equal(b0.label, 0);
  assert.equal(b0.canSetCollapseTransformation, true);

  const ctx = await capturePlanContext(ae, 12);
  const plan = editPlan(ctx, [
    {
      op: "setLayerSwitches",
      layer: { id: shape.id },
      switches: {
        motionBlur: true,
        shy: true,
        solo: true,
        collapseTransformation: true,
        adjustmentLayer: true,
        quality: "wireframe",
        label: 12
      }
    }
  ]);
  const res = await applyPlan(ae, plan, ctx, { requestId: "sw-roundtrip" });
  assert.equal(res.status, "ok", res.error?.message);
  assert.ok(validateToolResult(res));

  const after = await call("ae_inspect_layers", { compId: 12, layerIds: [shape.id] });
  const a0 = after.data.layers[0] as Record<string, unknown>;
  assert.equal(a0.motionBlur, true);
  assert.equal(a0.shy, true);
  assert.equal(a0.solo, true);
  assert.equal(a0.collapseTransformation, true);
  assert.equal(a0.adjustment, true);
  assert.equal(a0.quality, "wireframe");
  assert.equal(a0.label, 12);

  // Quality enum values & label bounds in ES3 host.
  const f = native();
  for (const q of ["draft", "wireframe", "best"] as const) {
    const r = f.apply([{ op: "setLayerSwitches", layer: { id: 100 }, switches: { quality: q } }]);
    assert.equal(r.status, "ok", JSON.stringify(r.error));
    const detail = (
      f.call("inspectLayers", { compId: 12, layerIds: [100] }).data as {
        layers: Record<string, unknown>[];
      }
    ).layers[0]!;
    assert.equal(detail.quality, q);
  }
  for (const label of [0, 1, 8, 16]) {
    const r = f.apply([{ op: "setLayerSwitches", layer: { id: 100 }, switches: { label } }]);
    assert.equal(r.status, "ok", JSON.stringify(r.error));
    const detail = (
      f.call("inspectLayers", { compId: 12, layerIds: [100] }).data as {
        layers: Record<string, unknown>[];
      }
    ).layers[0]!;
    assert.equal(detail.label, label);
  }
  // All switches in one batch op on ES3 host, inside one undo group.
  const all = f.apply([
    {
      op: "setLayerSwitches",
      layer: { id: 102 },
      switches: {
        motionBlur: true,
        shy: true,
        solo: true,
        collapseTransformation: true,
        adjustmentLayer: true,
        quality: "draft",
        label: 11
      }
    }
  ]);
  assert.equal(all.status, "ok", JSON.stringify(all.error));
  assert.equal(
    f.evaluate<string>("events.join()"),
    "begin,switch:shy,switch:label,switch:solo,switch:motionBlur,switch:collapse,adjustment,switch:quality,end"
  );
  const inspected = (
    f.call("inspectLayers", { compId: 12, layerIds: [102] }).data as {
      layers: Record<string, unknown>[];
    }
  ).layers[0]!;
  assert.deepEqual(
    [
      inspected.motionBlur,
      inspected.shy,
      inspected.solo,
      inspected.collapseTransformation,
      inspected.adjustment,
      inspected.quality,
      inspected.label,
      inspected.locked
    ],
    [true, true, true, true, true, "draft", 11, false]
  );
});

test("AV-only switches refuse camera/light UNSUPPORTED while non-AV switches and 3D AV layers succeed", async () => {
  const ae = new FakeAe();
  const cam = ae.addLayer("camera");
  const light = ae.addLayer("light");
  const layer3d = ae.addLayer("shape", owned);
  ae.edit(layer3d, (l) => (l.threeD = true));

  const avSwitches: LayerSwitchesPatch[] = [
    { motionBlur: true },
    { collapseTransformation: true },
    { adjustmentLayer: true },
    { quality: "draft" },
    { solo: true }
  ];
  const ctx = await capturePlanContext(ae, 12);
  const f = native();
  for (const sw of avSwitches) {
    for (const [targetId, es3Id] of [
      [cam.id, 105],
      [light.id, 106]
    ] as const) {
      const plan = editPlan(ctx, [
        { op: "setLayerSwitches", layer: { id: targetId }, switches: sw }
      ]);
      assert.equal(validatePlan(plan, ctx)?.code, "UNSUPPORTED", "validator " + JSON.stringify(sw));
      const es3Res = f.apply([{ op: "setLayerSwitches", layer: { id: es3Id }, switches: sw }]);
      assert.equal(es3Res.error?.code, "UNSUPPORTED", "ES3 " + JSON.stringify(sw));
      assert.equal(f.evaluate("events.length"), 0);
    }
  }
  // Non-AV switches (shy, label, locked) work on cameras and lights, and all switches work on 3D AV layers.
  const okPlan = editPlan(ctx, [
    { op: "setLayerSwitches", layer: { id: cam.id }, switches: { shy: true, label: 4 } },
    {
      op: "setLayerSwitches",
      layer: { id: light.id },
      switches: { shy: true, label: 6, locked: true }
    },
    {
      op: "setLayerSwitches",
      layer: { id: layer3d.id },
      switches: { motionBlur: true, quality: "draft", solo: true, shy: true, label: 3 }
    }
  ]);
  const applied = await applyPlan(ae, okPlan, ctx, { requestId: "cam-light-3d" });
  assert.equal(applied.status, "ok", applied.error?.message);
  assert.equal(cam.shy, true);
  assert.equal(cam.label, 4);
  assert.equal(light.locked, true);
  assert.equal(layer3d.motionBlur, true);
  assert.equal(layer3d.quality, "draft");

  // ES3 parity: camera/light inspect quality: null and allow non-AV switches.
  const camBefore = (
    f.call("inspectLayers", { compId: 12, layerIds: [105] }).data as {
      layers: Record<string, unknown>[];
    }
  ).layers[0]!;
  assert.equal(camBefore.quality, null);
  assert.equal("canSetCollapseTransformation" in camBefore, false);
  const camOk = f.apply([
    { op: "setLayerSwitches", layer: { id: 105 }, switches: { shy: true, label: 5, locked: true } }
  ]);
  assert.equal(camOk.status, "ok", JSON.stringify(camOk.error));
  const camAfter = (
    f.call("inspectLayers", { compId: 12, layerIds: [105] }).data as {
      layers: Record<string, unknown>[];
    }
  ).layers[0]!;
  assert.deepEqual([camAfter.shy, camAfter.label, camAfter.locked], [true, 5, true]);
});

test("collapseTransformation checks canSetCollapseTransformation and falls back on non-comp footage", async () => {
  const ae = new FakeAe();
  const comp = ae.comps.get(12)!;
  ae.items.set(500, {
    kind: "footage",
    id: 500,
    name: "Photo.png",
    comment: "",
    parentId: 0,
    size: [800, 600],
    fill: null,
    pixelAspect: 1,
    durationSeconds: 0
  });
  comp.layers.push({
    id: 700,
    name: "Photo",
    type: "footage",
    comment: "",
    locked: false,
    threeD: false,
    selected: false,
    parentId: null,
    sourceId: 500,
    timing: { startTime: 0, inPoint: 0, outPoint: 2 },
    properties: []
  });
  const nullLayer = ae.addLayer("null", owned);
  const precomp = ae.addLayer("precomp", owned);
  const ctx = await capturePlanContext(ae, 12);

  // Raster footage and null refuse UNSUPPORTED in Node validator.
  for (const id of [700, nullLayer.id]) {
    const issue = validatePlan(
      editPlan(ctx, [
        { op: "setLayerSwitches", layer: { id }, switches: { collapseTransformation: true } }
      ]),
      ctx
    );
    assert.equal(issue?.code, "UNSUPPORTED", "layer " + id);
  }
  // Same-plan createImage and createNull refuse collapseTransformation in Node validator.
  assert.equal(
    validatePlan(
      editPlan(ctx, [
        { op: "createImage", ref: "img", file: "C:\\tmp\\a.png", position: [100, 100] },
        {
          op: "setLayerSwitches",
          layer: { ref: "img" },
          switches: { collapseTransformation: true }
        }
      ]),
      ctx
    )?.code,
    "UNSUPPORTED"
  );
  assert.equal(
    validatePlan(
      editPlan(ctx, [
        { op: "createNull", ref: "n1", position: [100, 100] },
        {
          op: "setLayerSwitches",
          layer: { ref: "n1" },
          switches: { collapseTransformation: true }
        }
      ]),
      ctx
    )?.code,
    "UNSUPPORTED"
  );
  // Precomp succeeds.
  const preOk = await applyPlan(
    ae,
    editPlan(ctx, [
      {
        op: "setLayerSwitches",
        layer: { id: precomp.id },
        switches: { collapseTransformation: true }
      }
    ]),
    ctx,
    { requestId: "collapse-precomp" }
  );
  assert.equal(preOk.status, "ok", preOk.error?.message);
  assert.equal(precomp.collapseTransformation, true);

  // ES3 host: uses canSetCollapseTransformation when boolean, else falls back.
  const f = native();
  assert.equal(
    f.apply([
      { op: "setLayerSwitches", layer: { id: 103 }, switches: { collapseTransformation: true } }
    ]).error?.code,
    "UNSUPPORTED"
  );
  assert.equal(
    f.apply([
      { op: "setLayerSwitches", layer: { id: 104 }, switches: { collapseTransformation: true } }
    ]).error?.code,
    "UNSUPPORTED"
  );
  // Fallback when canSetCollapseTransformation is absent: precomp/solid pass;
  // shape (always collapsed in AE 26.5), raster and null refuse.
  const fNoProp = native(
    "delete precomp.canSetCollapseTransformation; delete shape.canSetCollapseTransformation; delete solid.canSetCollapseTransformation; delete raster.canSetCollapseTransformation; delete nullL.canSetCollapseTransformation;"
  );
  assert.equal(
    fNoProp.apply([
      { op: "setLayerSwitches", layer: { id: 102 }, switches: { collapseTransformation: true } },
      { op: "setLayerSwitches", layer: { id: 101 }, switches: { collapseTransformation: true } }
    ]).status,
    "ok"
  );
  assert.equal(
    fNoProp.apply([
      { op: "setLayerSwitches", layer: { id: 100 }, switches: { collapseTransformation: true } }
    ]).error?.code,
    "UNSUPPORTED"
  );
  assert.equal(
    fNoProp.apply([
      { op: "setLayerSwitches", layer: { id: 103 }, switches: { collapseTransformation: true } }
    ]).error?.code,
    "UNSUPPORTED"
  );
  assert.equal(
    fNoProp.apply([
      { op: "setLayerSwitches", layer: { id: 104 }, switches: { collapseTransformation: true } }
    ]).error?.code,
    "UNSUPPORTED"
  );
  // Missing LayerQuality enum refuses UNSUPPORTED before writes.
  const fNoQuality = native("delete LayerQuality.DRAFT;");
  assert.equal(
    fNoQuality.apply([
      { op: "setLayerSwitches", layer: { id: 100 }, switches: { quality: "draft" } }
    ]).error?.code,
    "UNSUPPORTED"
  );
  assert.equal(fNoQuality.evaluate("events.length"), 0);
});

test("locked-layer semantics: refuse locked edits, unlock-first, lock-last, and refuse anything after locked: true", async () => {
  const ae = new FakeAe();
  const locked = ae.addLayer("shape", owned);
  const unlocked = ae.addLayer("shape", owned);
  ae.edit(locked, (l) => (l.locked = true));
  const ctx = await capturePlanContext(ae, 12);

  // (a) Any op targeting a locked layer without unlocking first refuses LAYER_LOCKED.
  const blockedOps: PlanOperation[][] = [
    [{ op: "rename", layer: { id: locked.id }, name: "Blocked" }],
    [{ op: "setProperty", layer: { id: locked.id }, property: "opacity", value: 50 }],
    [{ op: "setBlendMode", layer: { id: locked.id }, mode: "screen" }],
    [{ op: "setGuideLayer", layer: { id: locked.id }, guide: true }],
    [{ op: "delete", layer: { id: locked.id } }],
    [
      {
        op: "addMarkers",
        target: { layer: { id: locked.id } },
        markers: [{ frame: 0, comment: "x" }]
      }
    ],
    [{ op: "setLayerSwitches", layer: { id: locked.id }, switches: { shy: true } }],
    [{ op: "setLayerSwitches", layer: { id: locked.id }, switches: { locked: true } }],
    // (b) locked: true must be the last write on that layer in the plan (even another setLayerSwitches!).
    [
      { op: "setLayerSwitches", layer: { id: unlocked.id }, switches: { locked: true } },
      { op: "rename", layer: { id: unlocked.id }, name: "After lock" }
    ],
    [
      { op: "setLayerSwitches", layer: { id: unlocked.id }, switches: { locked: true } },
      { op: "setLayerSwitches", layer: { id: unlocked.id }, switches: { locked: false } }
    ],
    [
      { op: "setLayerSwitches", layer: { id: unlocked.id }, switches: { locked: true } },
      { op: "setLayerSwitches", layer: { id: unlocked.id }, switches: { shy: true } }
    ],
    [
      { ...card, ref: "fresh" },
      { op: "setLayerSwitches", layer: { ref: "fresh" }, switches: { locked: true } },
      { op: "setProperty", layer: { ref: "fresh" }, property: "opacity", value: 25 }
    ],
    // Unlock -> edit -> re-lock -> extra edit after re-lock must refuse at index 3.
    [
      { op: "setLayerSwitches", layer: { id: locked.id }, switches: { locked: false } },
      { op: "rename", layer: { id: locked.id }, name: "Temp" },
      { op: "setLayerSwitches", layer: { id: locked.id }, switches: { locked: true } },
      { op: "rename", layer: { id: locked.id }, name: "Too late" }
    ]
  ];
  for (const operations of blockedOps) {
    const issue = validatePlan(editPlan(ctx, operations), ctx);
    assert.equal(issue?.code, "LAYER_LOCKED", "validator " + JSON.stringify(operations));
    assert.equal(issue?.operationIndex, operations.length - 1);
  }

  // Unlock + edit + re-lock in one plan succeeds!
  const unlockEditRelock = editPlan(ctx, [
    { op: "setLayerSwitches", layer: { id: locked.id }, switches: { locked: false, shy: true } },
    { op: "rename", layer: { id: locked.id }, name: "Edited while unlocked" },
    { op: "duplicate", layer: { id: locked.id }, ref: "clone", name: "Unlocked Clone" },
    { op: "rename", layer: { ref: "clone" }, name: "Clone Renamed" },
    { op: "setLayerSwitches", layer: { id: locked.id }, switches: { label: 5, locked: true } }
  ]);
  const res = await applyPlan(ae, unlockEditRelock, ctx, { requestId: "unlock-edit-relock" });
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(locked.name, "Edited while unlocked");
  assert.equal(locked.shy, true);
  assert.equal(locked.label, 5);
  assert.equal(locked.locked, true);

  // ES3 host parity: locked-layer unlock-first, lock-last, duplicate-after-unlock,
  // locking a selected layer (it stays selected: AE selects locked layers),
  // and refusing any op after locked: true before mutation.
  const f = native("shape.locked = true; solid.selected = true;");
  // Refused before mutation when locked and not unlocked:
  assert.equal(
    f.apply([{ op: "setLayerSwitches", layer: { id: 100 }, switches: { shy: true } }]).error?.code,
    "LAYER_LOCKED"
  );
  assert.equal(f.evaluate("events.length"), 0);
  // Refused before mutation when an op follows locked: true:
  assert.equal(
    f.apply([
      { op: "setLayerSwitches", layer: { id: 101 }, switches: { locked: true } },
      { op: "setLayerSwitches", layer: { id: 101 }, switches: { locked: false } }
    ]).error?.code,
    "LAYER_LOCKED"
  );
  assert.equal(f.evaluate("events.length"), 0);
  // Unlock + edit + duplicate + edit clone + re-lock in one batch; also lock selected solid!
  const es3Ok = f.apply([
    { op: "setLayerSwitches", layer: { id: 100 }, switches: { locked: false, shy: true } },
    { op: "rename", layer: { id: 100 }, name: "Unlocked Shape" },
    { op: "duplicate", layer: { id: 100 }, ref: "copy", name: "Copy" },
    { op: "rename", layer: { ref: "copy" }, name: "Copy Renamed" },
    { op: "setLayerSwitches", layer: { id: 100 }, switches: { label: 9, locked: true } },
    { op: "setLayerSwitches", layer: { id: 101 }, switches: { motionBlur: true, locked: true } }
  ]);
  assert.equal(es3Ok.status, "ok", JSON.stringify(es3Ok.error));
  const evs = f.evaluate<string>("events.join()");
  // Verify unlock runs BEFORE shy, and motionBlur runs BEFORE lock.
  assert.ok(evs.indexOf("switch:locked,switch:shy") >= 0, "unlock before shy: " + evs);
  assert.ok(evs.indexOf("switch:label,switch:locked") >= 0, "label before relock: " + evs);
  assert.ok(evs.indexOf("switch:motionBlur,switch:locked") >= 0, "motionBlur before lock: " + evs);
  assert.equal(f.evaluate("shape.locked"), true);
  assert.equal(f.evaluate("shape.shy"), true);
  assert.equal(f.evaluate("shape.label"), 9);
  assert.equal(f.evaluate("solid.locked"), true);
  assert.equal(f.evaluate("solid.motionBlur"), true);
  // AE 26.5 selects locked layers, so the restore keeps the locked solid selected.
  assert.equal(f.evaluate("solid.selected"), true);
});

test("compilePlan produces deterministic batch for setLayerSwitches", async () => {
  const ae = new FakeAe();
  const shape = ae.addLayer("shape", owned);
  const ctx = await capturePlanContext(ae, 12);
  const plan: EditPlan = editPlan(ctx, [
    {
      op: "setLayerSwitches",
      layer: { id: shape.id },
      switches: { label: 3, motionBlur: true, quality: "draft" }
    }
  ]);
  const a = compilePlan(plan, ctx);
  const b = compilePlan(plan, ctx);
  assert.deepEqual(a, b);
  assert.equal(a.batch.operations[0]!.op, "setLayerSwitches");
});
