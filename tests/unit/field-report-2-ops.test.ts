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
  type HostResult
} from "@motion-mcp/contracts";
import {
  applyPlan,
  captureProjectContext,
  capturePlanContext,
  setExpressionsOverride,
  validatePlan
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../apps/mcp-server/src/server";
import { FakeAe } from "../fake-ae/fake-ae";
import { hostSource } from "../fixtures/host-source";
import { nativeStub } from "../fixtures/native-stub";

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
  assert.deepEqual(Object.keys(shapeExpressionFields("ADBE Vector Group")), []);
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
  await createAeMcpServer(ae).connect(serverSide);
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
