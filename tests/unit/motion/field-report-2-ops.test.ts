import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  BATCH_CONTRACT,
  batchProblem,
  planProblem,
  shapeExpressionFields,
  type EditPlan,
  type BatchOperation,
  type HostResult
} from "@motion-mcp/contracts";
import {
  applyPlan,
  captureProjectContext,
  capturePlanContext,
  setExpressionsOverride,
  validatePlan
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

setExpressionsOverride(true);
const ROUTE = {
  vertices: [
    [0, 0],
    [100.1234, 0],
    [100, 80]
  ],
  inTangents: [
    [0, 0],
    [-25, -10],
    [0, 0]
  ],
  outTangents: [
    [25, -12.5],
    [0, 0],
    [0, 0]
  ],
  closed: false
};
const route = {
  op: "createShape",
  ref: "route",
  name: "Route",
  shape: "path",
  geometry: ROUTE,
  position: [500, 500]
};
function plan(target: EditPlan["target"], operations: unknown[]): EditPlan {
  return {
    schemaVersion: 1,
    target,
    intent: "Field report 2",
    assumptions: [],
    operations: operations as EditPlan["operations"]
  };
}
async function runComp(ae: FakeAe, operations: unknown[]) {
  const context = await capturePlanContext(ae, 12);
  return applyPlan(
    ae,
    plan({ compId: 12, expectRevision: context.revision }, operations),
    context,
    {
      requestId: randomUUID()
    }
  );
}
async function runProject(ae: FakeAe, operations: unknown[]) {
  const context = await captureProjectContext(ae);
  return applyPlan(
    ae,
    plan({ project: true, expectRevision: context.revision }, operations),
    context,
    { requestId: randomUUID() }
  );
}
function es3Host() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext('app.project.expressionEngine = "javascript-1.0"', vm);
  const call = (method: string, params: Record<string, unknown> = {}): HostResult =>
    JSON.parse(
      runInContext(
        `$.global.AEMotionAgent.execute(${JSON.stringify(
          JSON.stringify({ schemaVersion: 1, requestId: "fr2", method, params })
        )})`,
        vm
      ) as string
    ) as HostResult;
  const apply = (operations: unknown[], compId: number | null = 12) =>
    call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "p_fr2",
        summary: "Field report 2",
        compId,
        expectRevision: call(compId === null ? "inspectProject" : "inspectComp").revision,
        operations
      }
    });
  return { call, apply };
}
const shapeExpression = (
  layer: unknown,
  property: string,
  expression: string | null,
  vector = [1, 1]
) => ({ op: "setExpression", layer, vector, property, expression });

test("setExpression with vector drives, protects and frees a shape value", async () => {
  const ae = new FakeAe();
  const made = await runComp(ae, [
    { ...route, fill: "#FFFFFF" },
    { op: "setTrimPaths", layer: { ref: "route" }, group: [1], index: 3, trim: { end: 40 } },
    shapeExpression({ ref: "route" }, "path", "createPath([[0,0],[time,5]], [], [], false)"),
    shapeExpression({ ref: "route" }, "end", "time * 25", [1, 3])
  ]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const layer = { id: made.createdLayerIds[0]! };
  const driven = await runComp(ae, [
    { op: "setTrimPaths", layer, vector: [1, 3], trim: { end: 10 } }
  ]);
  assert.equal(driven.error?.code, "UNSUPPORTED");
  const freed = await runComp(ae, [
    shapeExpression(layer, "end", null, [1, 3]),
    { op: "setTrimPaths", layer, vector: [1, 3], trim: { end: 10 } }
  ]);
  assert.equal(freed.status, "ok", JSON.stringify(freed.error));
  const again = await runComp(ae, [shapeExpression(layer, "end", null, [1, 3])]);
  assert.equal(again.error?.code, "INVALID_VALUE");
});

test("setExpression with vector refuses wrong fields, blocked text and effect plus vector", async () => {
  const ae = new FakeAe();
  const context = await capturePlanContext(ae, 12);
  const target = { compId: 12, expectRevision: context.revision };
  const made = { ...route, fill: "#FFFFFF" };
  const ref = { ref: "route" };
  const wrong = validatePlan(plan(target, [made, shapeExpression(ref, "end", "5")]), context);
  assert.equal(wrong?.code, "PROPERTY_NOT_FOUND");
  assert.match(wrong?.hint ?? "", /path/);
  assert.equal(
    validatePlan(plan(target, [made, shapeExpression(ref, "path", "app.quit()")]), context)?.code,
    "UNSUPPORTED"
  );
  assert.equal(
    validatePlan(plan(target, [made, shapeExpression(ref, "path", "1", [1, 9])]), context)?.code,
    "PROPERTY_NOT_FOUND"
  );
  const both = { ...shapeExpression(ref, "path", "1"), effect: { ref: "x" } };
  assert.equal(planProblem(plan(target, [made, both]))?.code, "VALIDATION_FAILED");
  setExpressionsOverride(false);
  try {
    const off = validatePlan(plan(target, [made, shapeExpression(ref, "path", "1")]), context);
    assert.match(off?.message ?? "", /setExpression is off/);
  } finally {
    setExpressionsOverride(true);
  }
});

test("shape expression fields skip enums and cover modifiers", () => {
  assert.deepEqual(Object.keys(shapeExpressionFields("ADBE Vector Filter - Trim")), [
    "start",
    "end",
    "offset"
  ]);
  assert.deepEqual(Object.keys(shapeExpressionFields("ADBE Vector Filter - RC")), ["radius"]);
  assert.deepEqual(Object.keys(shapeExpressionFields("ADBE Vector Filter - Merge")), []);
  // A shape group offers its seven transform values as matchName paths.
  assert.deepEqual(Object.keys(shapeExpressionFields("ADBE Vector Group")), [
    "anchorPoint",
    "position",
    "scale",
    "skew",
    "skewAxis",
    "rotation",
    "opacity"
  ]);
  assert.deepEqual(shapeExpressionFields("ADBE Vector Group").rotation, [
    "ADBE Vector Transform Group",
    "ADBE Vector Rotation"
  ]);
  // A solid stroke offers its seven dash slots; a gradient stroke none.
  assert.deepEqual(shapeExpressionFields("ADBE Vector Graphic - Stroke").dashOffset, [
    "ADBE Vector Stroke Dashes",
    "ADBE Vector Stroke Offset"
  ]);
  assert.deepEqual(shapeExpressionFields("ADBE Vector Graphic - Stroke").gap2, [
    "ADBE Vector Stroke Dashes",
    "ADBE Vector Stroke Gap 2"
  ]);
  assert.equal("dash1" in shapeExpressionFields("ADBE Vector Graphic - G-Stroke"), false);
});

test("ES3 host applies shape expressions and refuses like Node", () => {
  const f = es3Host();
  const made = f.apply([{ ...route, fill: [1, 1, 1] }]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const layer = { id: made.createdLayerIds[0]! };
  const op = (property: string, expression: string | null, vector = [1, 1]) => ({
    op: "setShapeExpression",
    layer,
    vector,
    property,
    expression
  });
  const set = f.apply([op("path", "createPath([[0,0],[1,1]], [], [], false)")]);
  assert.equal(set.status, "ok", JSON.stringify(set.error));
  const driven = f.apply([
    { op: "setShapeGeometry", layer, vector: [1, 1], geometry: { path: ROUTE } }
  ]);
  assert.equal(driven.error?.code, "UNSUPPORTED");
  assert.equal(f.apply([op("path", null)]).status, "ok");
  assert.equal(f.apply([op("path", null)]).error?.code, "INVALID_VALUE");
  assert.equal(f.apply([op("end", "5")]).error?.code, "PROPERTY_NOT_FOUND");
  assert.equal(f.apply([op("path", "app.quit()")]).error?.code, "UNSUPPORTED");
  assert.equal(f.apply([op("path", "5", [2, 1])]).error?.code, "PROPERTY_NOT_FOUND");
});

test("ES3 host returns path points only when asked, in the write format", () => {
  const f = es3Host();
  const id = f.apply([{ ...route, fill: [1, 1, 1] }]).createdLayerIds[0]!;
  const read = (extra: Record<string, unknown>) =>
    (
      f.call("inspectLayers", { compId: 12, layerIds: [id], ...extra }).data as {
        layers: Record<string, unknown>[];
      }
    ).layers[0]!;
  assert.ok(!("paths" in read({})));
  assert.deepEqual(read({ pathPoints: true }).paths, {
    complete: true,
    items: [{ vector: [1, 1], expressionEnabled: false, value: ROUTE }]
  });
  assert.equal(
    f.call("inspectLayers", { compId: 12, layerIds: [id], pathPoints: false }).error?.code,
    "VALIDATION_FAILED"
  );
});

test("ae_inspect_layers fields paths returns points and names layers over the budget", async () => {
  const ae = new FakeAe();
  const made = await runComp(ae, [{ ...route, fill: "#FFFFFF" }]);
  const id = made.createdLayerIds[0]!;
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  const inspect = async (fields?: string[]) => {
    const result = (await client.callTool({
      name: "ae_inspect_layers",
      arguments: { compId: 12, layerIds: [id], ...(fields ? { fields } : {}) }
    })) as { content: { text: string }[] };
    return JSON.parse(result.content[0]!.text) as {
      layers: { paths?: { complete: boolean; items: { value?: unknown; omitted?: boolean }[] } }[];
      warnings?: string[];
    };
  };
  assert.equal((await inspect()).layers[0]!.paths, undefined);
  assert.deepEqual((await inspect(["paths"])).layers[0]!.paths!.items[0]!.value, ROUTE);
  const node = ae.comps.get(12)!.layers.find((layer) => layer.id === id)!;
  const shape = (node.vectors as { children?: { shape?: { geometry?: unknown } }[] }[])[0]!
    .children![0]!.shape!;
  const many = Array.from({ length: BATCH_CONTRACT.limits.pathPoints + 1 }, () => [0, 0]);
  shape.geometry = { vertices: many, inTangents: many, outTangents: many, closed: false };
  const cut = await inspect(["paths"]);
  assert.equal(cut.layers[0]!.paths!.items[0]!.omitted, true);
  assert.match(cut.warnings!.join(" "), /have no points here/);
});

test("copyLayers copies into a comp of the same plan and keeps links between copies", async () => {
  const ae = new FakeAe();
  const parent = ae.addLayerTo(12, "null", "Rig");
  const child = ae.addLayerTo(12, "shape", "Card");
  child.parentId = parent.id;
  const result = await runProject(ae, [
    {
      op: "createComp",
      ref: "to",
      name: "To",
      size: [500, 500],
      frameRate: 25,
      durationFrames: 50
    },
    {
      op: "copyLayers",
      layers: [
        { compId: 12, id: child.id },
        { compId: 12, id: parent.id }
      ],
      comp: { ref: "to" }
    },
    { op: "copyLayers", layers: [{ compId: 12, id: child.id }], comp: { ref: "to" } }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const data = result.data as {
    createdCompRefs: Record<string, number>;
    copiedLayers: { layers: { layerId: number; parentDropped?: boolean }[] }[];
  };
  const layers = ae.comps.get(data.createdCompRefs.to!)!.layers;
  assert.deepEqual(
    layers.map((layer) => layer.name),
    ["Card", "Card", "Rig"]
  );
  assert.equal(layers[1]!.parentId, layers[2]!.id);
  assert.equal(layers[0]!.parentId, null);
  assert.equal(data.copiedLayers[1]!.layers[0]!.parentDropped, true);
  assert.equal(result.createdLayerIds.length, 3);
});

test("copyLayers refusals match in Node and the ES3 host", () => {
  const f = es3Host();
  const cases: [unknown, number | null, string][] = [
    [{ layers: [{ compId: 12, id: 5 }], comp: { id: 12 } }, null, "INVALID_VALUE"],
    [{ layers: [{ compId: 12, id: 5 }], comp: { id: 13 } }, 12, "VALIDATION_FAILED"],
    [{ layers: [{ id: 5 }], comp: { id: 13 } }, null, "INVALID_VALUE"],
    [{ layers: [], comp: { id: 13 } }, null, "INVALID_VALUE"],
    [{ layers: [{ compId: 12, id: 5 }], comp: { ref: "none" } }, null, "VALIDATION_FAILED"]
  ];
  for (const [fields, compId, code] of cases) {
    const operation = { op: "copyLayers", ...(fields as Record<string, unknown>) };
    const batch = {
      schemaVersion: 1,
      taskId: "p_fr2",
      summary: "x",
      compId,
      expectRevision: "r1-test",
      operations: [operation]
    };
    assert.equal(batchProblem(batch)?.code, code, JSON.stringify(fields));
    assert.equal(f.apply([operation], compId).error?.code, code, JSON.stringify(fields));
  }
});

const addStrokePlan = (layer: unknown, dashes?: unknown) => ({
  op: "setStroke",
  layer,
  group: [1],
  index: 3,
  stroke: { color: "#FFFFFF", width: 2, ...(dashes === undefined ? {} : { dashes }) }
});
const setDashesPlan = (layer: unknown, dashes: unknown) => ({
  op: "setStroke",
  layer,
  vector: [1, 3],
  stroke: { dashes }
});
const vectorItemAt = (context: unknown, layerId: number, path: string) => {
  const layers = (
    context as {
      layers: { id: number; vectors: { items: Record<string, unknown>[] } | null }[];
    }
  ).layers;
  const layer = layers.find((entry) => entry.id === layerId)!;
  return layer.vectors!.items.find((item) => (item.path as number[]).join(".") === path)!;
};

test("setExpression drives group transforms and lists them in inspection", async () => {
  const ae = new FakeAe();
  const made = await runComp(ae, [
    { ...route, fill: "#FFFFFF" },
    shapeExpression({ ref: "route" }, "rotation", "time * 45", [1]),
    shapeExpression({ ref: "route" }, "skewAxis", "5", [1])
  ]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const layer = { id: made.createdLayerIds[0]! };
  const context = await capturePlanContext(ae, 12);
  assert.deepEqual(vectorItemAt(context, layer.id, "1").transformExpressions, [
    "skewAxis",
    "rotation"
  ]);
  // A wrong field name refuses with the valid names.
  const wrong = await runComp(ae, [shapeExpression(layer, "banana", "5", [1])]);
  assert.equal(wrong.error?.code, "PROPERTY_NOT_FOUND");
  // Removing needs the expression on that exact field; order in the plan counts.
  const early = await runComp(ae, [
    shapeExpression(layer, "opacity", null, [1]),
    shapeExpression(layer, "opacity", "50", [1])
  ]);
  assert.equal(early.error?.code, "INVALID_VALUE");
  const freed = await runComp(ae, [
    shapeExpression(layer, "rotation", null, [1]),
    shapeExpression(layer, "skewAxis", null, [1])
  ]);
  assert.equal(freed.status, "ok", JSON.stringify(freed.error));
  const again = await runComp(ae, [shapeExpression(layer, "rotation", null, [1])]);
  assert.equal(again.error?.code, "INVALID_VALUE");
  const after = await capturePlanContext(ae, 12);
  assert.equal("transformExpressions" in vectorItemAt(after, layer.id, "1"), false);
});

test("setExpression drives stroke dash slots per slot and frees setStroke", async () => {
  const ae = new FakeAe();
  const made = await runComp(ae, [
    { ...route, fill: "#FFFFFF" },
    addStrokePlan({ ref: "route" }, { pattern: [{ dash: 12, gap: 8 }], offset: 5 }),
    shapeExpression({ ref: "route" }, "dashOffset", "time * -60", [1, 3]),
    shapeExpression({ ref: "route" }, "dash1", "10 + time", [1, 3])
  ]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const layer = { id: made.createdLayerIds[0]! };
  const context = await capturePlanContext(ae, 12);
  const dashes = vectorItemAt(context, layer.id, "1.3").dashes as Record<string, unknown>;
  assert.deepEqual(dashes.expressions, ["dash1", "dashOffset"]);
  // While any slot is driven, a dashes set or clear refuses.
  const driven = await runComp(ae, [setDashesPlan(layer, { pattern: [{ dash: 3, gap: 3 }] })]);
  assert.equal(driven.error?.code, "UNSUPPORTED");
  // Clearing one of two driven slots does not free the set.
  const oneCleared = await runComp(ae, [
    shapeExpression(layer, "dash1", null, [1, 3]),
    setDashesPlan(layer, null)
  ]);
  assert.equal(oneCleared.error?.code, "UNSUPPORTED");
  // Clearing the last driven slot earlier in the same plan frees it.
  const freed = await runComp(ae, [
    shapeExpression(layer, "dash1", null, [1, 3]),
    shapeExpression(layer, "dashOffset", null, [1, 3]),
    setDashesPlan(layer, { pattern: [{ dash: 3, gap: 3 }] })
  ]);
  assert.equal(freed.status, "ok", JSON.stringify(freed.error));
  const after = await capturePlanContext(ae, 12);
  const dashesAfter = vectorItemAt(after, layer.id, "1.3").dashes as Record<string, unknown>;
  assert.deepEqual(dashesAfter, {
    pattern: [{ dash: 3, gap: 3 }],
    offset: null,
    keyed: false,
    expressionEnabled: false
  });
});

test("dash expressions need an active slot, activated by setStroke in plan order", async () => {
  const ae = new FakeAe();
  const made = await runComp(ae, [{ ...route, fill: "#FFFFFF" }, addStrokePlan({ ref: "route" })]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const layer = { id: made.createdLayerIds[0]! };
  // A fresh stroke has no active slot: the refusal names setStroke.
  const inactive = await runComp(ae, [shapeExpression(layer, "dash1", "5", [1, 3])]);
  assert.equal(inactive.error?.code, "PROPERTY_NOT_FOUND");
  assert.match(inactive.error?.message ?? "", /setStroke/);
  const context = await capturePlanContext(ae, 12);
  const target = { compId: 12, expectRevision: context.revision };
  // A setStroke earlier in the same plan activates pair n's dash and gap.
  const activated = validatePlan(
    plan(target, [
      setDashesPlan(layer, { pattern: [{ dash: 12, gap: 8 }] }),
      shapeExpression(layer, "dash1", "5", [1, 3]),
      shapeExpression(layer, "gap1", "5", [1, 3])
    ]),
    context
  );
  assert.equal(activated, undefined);
  // The offset activates only when the set names it.
  const noOffset = validatePlan(
    plan(target, [
      setDashesPlan(layer, { pattern: [{ dash: 12, gap: 8 }] }),
      shapeExpression(layer, "dashOffset", "5", [1, 3])
    ]),
    context
  );
  assert.equal(noOffset?.code, "PROPERTY_NOT_FOUND");
  const withOffset = validatePlan(
    plan(target, [
      setDashesPlan(layer, { pattern: [{ dash: 12, gap: 8 }], offset: 5 }),
      shapeExpression(layer, "dashOffset", "5", [1, 3])
    ]),
    context
  );
  assert.equal(withOffset, undefined);
  // A later setStroke dashes set replaces the active set.
  const replaced = validatePlan(
    plan(target, [
      setDashesPlan(layer, { pattern: [{ dash: 12, gap: 8 }], offset: 5 }),
      setDashesPlan(layer, { pattern: [{ dash: 3, gap: 3 }] }),
      shapeExpression(layer, "dashOffset", "5", [1, 3])
    ]),
    context
  );
  assert.equal(replaced?.code, "PROPERTY_NOT_FOUND");
  // Removing needs the expression on that exact slot; order counts.
  const earlyRemove = validatePlan(
    plan(target, [
      setDashesPlan(layer, { pattern: [{ dash: 12, gap: 8 }] }),
      shapeExpression(layer, "dash1", null, [1, 3]),
      shapeExpression(layer, "dash1", "5", [1, 3])
    ]),
    context
  );
  assert.equal(earlyRemove?.code, "INVALID_VALUE");
});

test("an older host dash snapshot without the slot list still validates", async () => {
  const ae = new FakeAe();
  const made = await runComp(ae, [
    { ...route, fill: "#FFFFFF" },
    addStrokePlan({ ref: "route" }, { pattern: [{ dash: 12, gap: 8 }] }),
    shapeExpression({ ref: "route" }, "dash1", "5", [1, 3])
  ]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const layer = { id: made.createdLayerIds[0]! };
  const context = await capturePlanContext(ae, 12);
  // An older host reports the aggregate flag but no per-slot list.
  const dashes = vectorItemAt(context, layer.id, "1.3").dashes as {
    expressions?: string[];
    expressionEnabled: boolean;
  };
  assert.equal(dashes.expressionEnabled, true);
  delete dashes.expressions;
  const target = { compId: 12, expectRevision: context.revision };
  // The aggregate flag still refuses a dashes write (active slots count as driven).
  const write = validatePlan(plan(target, [setDashesPlan(layer, null)]), context);
  assert.equal(write?.code, "UNSUPPORTED");
  // Setting an expression on an active slot does not crash.
  const set = validatePlan(plan(target, [shapeExpression(layer, "gap1", "5", [1, 3])]), context);
  assert.equal(set, undefined);
});

test("duplicate carries driven dash slots and group transforms", async () => {
  const ae = new FakeAe();
  const made = await runComp(ae, [
    { ...route, fill: "#FFFFFF" },
    addStrokePlan({ ref: "route" }, { pattern: [{ dash: 12, gap: 8 }] }),
    shapeExpression({ ref: "route" }, "dash1", "5", [1, 3]),
    shapeExpression({ ref: "route" }, "rotation", "time * 45", [1])
  ]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const layer = { id: made.createdLayerIds[0]! };
  const copied = await runComp(ae, [{ op: "duplicate", layer, ref: "copy", name: "Copy" }]);
  assert.equal(copied.status, "ok", JSON.stringify(copied.error));
  const copyId = (copied.data as { createdRefs: Record<string, number> }).createdRefs.copy!;
  const context = await capturePlanContext(ae, 12);
  assert.deepEqual(
    (vectorItemAt(context, copyId, "1.3").dashes as { expressions: string[] }).expressions,
    ["dash1"]
  );
  assert.deepEqual(vectorItemAt(context, copyId, "1").transformExpressions, ["rotation"]);
  // Clearing on the copy leaves the original driven.
  const cleared = await runComp(ae, [
    shapeExpression({ id: copyId }, "dash1", null, [1, 3]),
    shapeExpression({ id: copyId }, "rotation", null, [1])
  ]);
  assert.equal(cleared.status, "ok", JSON.stringify(cleared.error));
  const stillDriven = await runComp(ae, [setDashesPlan(layer, null)]);
  assert.equal(stillDriven.error?.code, "UNSUPPORTED");
});

test("the fake AE itself refuses an inactive slot and a driven dashes write", async () => {
  const ae = new FakeAe();
  const made = await runComp(ae, [{ ...route, fill: "#FFFFFF" }, addStrokePlan({ ref: "route" })]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const layer = { id: made.createdLayerIds[0]! };
  // Direct batches bypass the Node validator, so the fake's own preflight decides.
  let directCounter = 0;
  const direct = async (operations: unknown[]) => {
    const context = await capturePlanContext(ae, 12);
    directCounter += 1;
    const reply = await ae.request(
      {
        schemaVersion: 1,
        requestId: "fr2_direct_" + directCounter,
        method: "applyBatch",
        params: {
          batch: {
            schemaVersion: 1,
            taskId: "p_fr2_direct",
            summary: "direct",
            compId: 12,
            expectRevision: context.revision,
            operations: operations as BatchOperation[]
          }
        }
      },
      context.hostSessionId
    );
    return reply.result;
  };
  const inactive = await direct([
    { op: "setShapeExpression", layer, vector: [1, 3], property: "dash1", expression: "5" }
  ]);
  assert.equal(inactive.status, "error");
  assert.equal(inactive.error?.code, "PROPERTY_NOT_FOUND");
  assert.match(inactive.error?.message ?? "", /setStroke/);
  const driven = await direct([
    {
      op: "setStroke",
      layer,
      vector: [1, 3],
      stroke: { dashes: { pattern: [{ dash: 12, gap: 8 }] } }
    },
    { op: "setShapeExpression", layer, vector: [1, 3], property: "dash1", expression: "5" }
  ]);
  assert.equal(driven.status, "ok", JSON.stringify(driven.error));
  const write = await direct([
    { op: "setStroke", layer, vector: [1, 3], stroke: { dashes: null } }
  ]);
  assert.equal(write.status, "error");
  assert.equal(write.error?.code, "UNSUPPORTED");
});

test("ES3 host applies dash and group transform expressions and refuses like Node", () => {
  const f = es3Host();
  const made = f.apply([{ ...route, fill: [1, 1, 1] }]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const layer = { id: made.createdLayerIds[0]! };
  const op = (property: string, expression: string | null, vector: number[]) => ({
    op: "setShapeExpression",
    layer,
    vector,
    property,
    expression
  });
  const setDashes = (dashes: unknown) => ({
    op: "setStroke",
    layer,
    vector: [1, 3],
    stroke: { dashes }
  });
  // A fresh stroke has no active dash slot: the refusal names setStroke.
  assert.equal(
    f.apply([
      {
        op: "addStroke",
        layer,
        group: [1],
        index: 3,
        stroke: { color: [1, 1, 1], opacity: 100, width: 2 }
      }
    ]).status,
    "ok"
  );
  const inactive = f.apply([op("dash1", "5", [1, 3])]);
  assert.equal(inactive.error?.code, "PROPERTY_NOT_FOUND");
  assert.match(inactive.error?.message ?? "", /setStroke/);
  // Dash, offset and group rotation expressions apply once the slots exist.
  const set = f.apply([
    setDashes({ pattern: [{ dash: 12, gap: 8 }], offset: 5 }),
    op("dash1", "10 + time", [1, 3]),
    op("dashOffset", "time * -60", [1, 3]),
    op("rotation", "time * 45", [1])
  ]);
  assert.equal(set.status, "ok", JSON.stringify(set.error));
  const read = () =>
    (
      f.call("inspectLayers", { compId: 12, layerIds: [layer.id] }).data as {
        layers: { vectors: { items: Record<string, unknown>[] } }[];
      }
    ).layers[0]!.vectors.items;
  const items = read();
  const strokeItem = items.find((item) => JSON.stringify(item.path) === "[1,3]")!;
  assert.deepEqual((strokeItem.dashes as { expressions: string[] }).expressions, [
    "dash1",
    "dashOffset"
  ]);
  const groupItem = items.find((item) => JSON.stringify(item.path) === "[1]")!;
  assert.deepEqual(groupItem.transformExpressions, ["rotation"]);
  // While any slot is driven a dashes write refuses; clearing one of two does not free it.
  assert.equal(f.apply([setDashes({ pattern: [{ dash: 3, gap: 3 }] })]).error?.code, "UNSUPPORTED");
  assert.equal(f.apply([op("dash1", null, [1, 3]), setDashes(null)]).error?.code, "UNSUPPORTED");
  // Clearing both frees the set; removing a slot that never had an expression refuses.
  const freed = f.apply([
    op("dash1", null, [1, 3]),
    op("dashOffset", null, [1, 3]),
    setDashes({ pattern: [{ dash: 3, gap: 3 }] })
  ]);
  assert.equal(freed.status, "ok", JSON.stringify(freed.error));
  assert.equal(f.apply([op("gap1", null, [1, 3])]).error?.code, "INVALID_VALUE");
  // The dash list disappears once nothing is driven; the group list remains.
  const after = read();
  const strokeAfter = after.find((item) => JSON.stringify(item.path) === "[1,3]")!;
  assert.equal("expressions" in (strokeAfter.dashes as Record<string, unknown>), false);
  const groupAfter = after.find((item) => JSON.stringify(item.path) === "[1]")!;
  assert.deepEqual(groupAfter.transformExpressions, ["rotation"]);
});
