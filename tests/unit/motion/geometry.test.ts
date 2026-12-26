import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  EDIT_PLAN_SCHEMA,
  batchProblem,
  planProblem,
  validateHostResult,
  type AgentError,
  type BatchOperation,
  type HostBatch,
  type HostResult,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { card, curve, editPlan, geometryPlans, planContext, polygon } from "../../fixtures/plans";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";
function fixture() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const evaluate = (source: string): unknown => runInContext(source, context) as unknown;
  const call = (method: string, params: unknown = {}): HostResult => {
    const request = JSON.stringify({ schemaVersion: 1, requestId: "geometry", method, params });
    const result: unknown = JSON.parse(
      evaluate("$.global.AEMotionAgent.execute(" + JSON.stringify(request) + ")") as string
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  };
  const batch = (operations: BatchOperation[]): HostBatch => ({
    schemaVersion: 1,
    taskId: "geometry",
    summary: "Geometry boundary",
    compId: 12,
    expectRevision: call("inspectComp").revision!,
    operations
  });
  const apply = (operations: BatchOperation[]) => call("applyBatch", { batch: batch(operations) });
  return { evaluate, call, batch, apply };
}
for (const [name, plan] of Object.entries(geometryPlans(planContext())))
  test("geometry compiles deterministically without modifying inputs: " + name, () => {
    const before = structuredClone(plan),
      compiled = compilePlan(plan, planContext());
    assert.equal(validatePlan(plan, planContext()), undefined);
    assert.equal(batchProblem(compiled.batch), undefined);
    assert.deepEqual(compiled, compilePlan(plan, planContext()));
    assert.equal(compiled.batch.operations.length, plan.operations.length);
    assert.deepEqual(plan, before);
  });
test("compiler keeps polygon/path geometry and ref-default names, converts only color", () => {
  const context = planContext(),
    compiled = compilePlan(editPlan(context, [polygon, curve, card]), context);
  assert.deepEqual(compiled.batch.operations[0], {
    ...polygon,
    name: "polygon",
    fill: [18 / 255, 171 / 255, 52 / 255]
  });
  assert.deepEqual(compiled.batch.operations[1], {
    ...curve,
    name: "curve",
    fill: [171 / 255, 18 / 255, 52 / 255]
  });
  assert.deepEqual(compiled.batch.operations[2], {
    ...card,
    name: "card",
    fill: [0, 128 / 255, 1]
  });
});
const invalid: [string, unknown, AgentError["code"]][] = [
  ["two polygon points", { ...polygon, points: 2 }, "INVALID_VALUE"],
  ["fractional polygon points", { ...polygon, points: 6.5 }, "INVALID_VALUE"],
  ["too many polygon points", { ...polygon, points: 129 }, "INVALID_VALUE"],
  ["zero radius", { ...polygon, radius: 0 }, "INVALID_VALUE"],
  ["negative radius", { ...polygon, radius: -1 }, "INVALID_VALUE"],
  ["oversized radius", { ...polygon, radius: 16000.01 }, "INVALID_VALUE"],
  ["polygon size is not inferred", { ...polygon, size: [100, 100] }, "VALIDATION_FAILED"],
  [
    "geometry rotation is not a hidden transform",
    { ...polygon, rotation: 45 },
    "VALIDATION_FAILED"
  ],
  ["path size is not inferred", { ...curve, size: [100, 100] }, "VALIDATION_FAILED"],
  [
    "extra path field",
    { ...curve, geometry: { ...curve.geometry, expression: "time" } },
    "INVALID_VALUE"
  ],
  [
    "empty vertices",
    { ...curve, geometry: { ...curve.geometry, vertices: [], inTangents: [], outTangents: [] } },
    "INVALID_VALUE"
  ],
  [
    "one open vertex",
    {
      ...curve,
      geometry: {
        ...curve.geometry,
        vertices: [[0, 0]],
        inTangents: [[0, 0]],
        outTangents: [[0, 0]]
      }
    },
    "INVALID_VALUE"
  ],
  [
    "two closed vertices",
    { ...curve, geometry: { ...curve.geometry, closed: true } },
    "INVALID_VALUE"
  ],
  [
    "tangents must be explicit",
    { ...curve, geometry: { vertices: curve.geometry.vertices, closed: false } },
    "INVALID_VALUE"
  ],
  [
    "incoming length mismatch",
    { ...curve, geometry: { ...curve.geometry, inTangents: [[0, 0]] } },
    "INVALID_VALUE"
  ],
  [
    "outgoing length mismatch",
    {
      ...curve,
      geometry: {
        ...curve.geometry,
        outTangents: [
          [0, 0],
          [0, 0],
          [0, 0]
        ]
      }
    },
    "INVALID_VALUE"
  ],
  [
    "closed must be boolean",
    { ...curve, geometry: { ...curve.geometry, closed: "false" } },
    "INVALID_VALUE"
  ],
  [
    "3D vertices",
    {
      ...curve,
      geometry: {
        ...curve.geometry,
        vertices: [
          [0, 0, 0],
          [1, 2, 3]
        ]
      }
    },
    "INVALID_VALUE"
  ],
  [
    "string coordinates",
    {
      ...curve,
      geometry: {
        ...curve.geometry,
        vertices: [
          ["0", 0],
          [1, 2]
        ]
      }
    },
    "INVALID_VALUE"
  ],
  [
    "native-overflow coordinates",
    {
      ...curve,
      geometry: {
        ...curve.geometry,
        vertices: [
          [100000, 0],
          [1, 2]
        ]
      }
    },
    "INVALID_VALUE"
  ],
  [
    "negative coordinate bound",
    {
      ...curve,
      geometry: {
        ...curve.geometry,
        vertices: [
          [-16000.1, 0],
          [1, 2]
        ]
      }
    },
    "INVALID_VALUE"
  ],
  [
    "incoming bound",
    {
      ...curve,
      geometry: {
        ...curve.geometry,
        inTangents: [
          [0, 16001],
          [0, 0]
        ]
      }
    },
    "INVALID_VALUE"
  ],
  [
    "outgoing bound",
    {
      ...curve,
      geometry: {
        ...curve.geometry,
        outTangents: [
          [0, 0],
          [-16001, 0]
        ]
      }
    },
    "INVALID_VALUE"
  ],
  [
    "vertex budget",
    {
      ...curve,
      geometry: {
        vertices: Array.from({ length: 257 }, () => [0, 0]),
        inTangents: Array.from({ length: 257 }, () => [0, 0]),
        outTangents: Array.from({ length: 257 }, () => [0, 0]),
        closed: true
      }
    },
    "INVALID_VALUE"
  ]
];
for (const [label, operation, code] of invalid) {
  test("geometry plan refuses " + label + " at original index", () => {
    const plan = editPlan(planContext(), [polygon]);
    (plan.operations as unknown[]).push(operation);
    assert.equal(planProblem(plan)?.code, code);
    assert.equal(planProblem(plan)?.operationIndex, 1);
  });
  test("Node/ES3 geometry refusal parity without earlier mutation: " + label, () => {
    const f = fixture();
    const operationRgb = { ...(operation as object), fill: [0, 0, 0], name: "Geometry" };
    const first = compilePlan(
      editPlan(planContext(), [{ ...polygon, ref: "earlier" }]),
      planContext()
    ).batch.operations[0]!;
    const batch = f.batch([first, operationRgb as BatchOperation]);
    const expected = batchProblem(batch),
      native = f.call("applyBatch", { batch });
    assert.equal(expected?.code, code);
    assert.equal(native.error?.code, expected?.code);
    assert.equal(native.error?.operationIndex, 1);
    assert.equal(native.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
  });
}
for (const operation of [polygon, curve])
  test(
    "geometry refuses sparse/non-finite/accessor input without invoking code: " + operation.shape,
    () => {
      let invoked = false;
      const plan = editPlan(planContext(), [operation]);
      Object.defineProperty(plan.operations[0], "radius", {
        enumerable: true,
        get() {
          invoked = true;
          return 1;
        }
      });
      assert.equal(planProblem(plan)?.code, "VALIDATION_FAILED");
      assert.equal(invoked, false);
      const nonfinite = editPlan(planContext(), [operation]);
      const created = nonfinite.operations[0]!;
      if (!("position" in created) || !Array.isArray(created.position))
        throw new Error("Missing creation operation");
      created.position[0] = Infinity;
      assert.equal(planProblem(nonfinite)?.code, "VALIDATION_FAILED");
      const sparse = editPlan(planContext(), [curve]);
      const op = sparse.operations[0]! as typeof curve;
      delete (op.geometry.vertices as unknown[])[0];
      assert.equal(planProblem(sparse)?.code, "VALIDATION_FAILED");
    }
  );
test("unknown geometry stays unsupported; polygon/path never invent missing fields", () => {
  const context = planContext();
  for (const operation of [
    { ...polygon, shape: "spiral" },
    { ...curve, shape: "mesh" }
  ]) {
    const plan = editPlan(context);
    (plan.operations as unknown[])[0] = operation;
    assert.equal(planProblem(plan)?.code, "UNSUPPORTED");
  }
  const missing = editPlan(context, [polygon]);
  delete (missing.operations[0] as unknown as Record<string, unknown>).points;
  assert.equal(planProblem(missing)?.code, "VALIDATION_FAILED");
});
test("geometry participates in the shared creation budget", () => {
  const context = planContext();
  const operations = Array.from({ length: 101 }, (_, i): PlanOperation => ({
    ...curve,
    ref: "p" + i
  }));
  const issue = validatePlan(editPlan(context, operations), context);
  assert.equal(issue?.code, "LIMIT_EXCEEDED");
  assert.equal(issue?.operationIndex, 100);
});
test("source-free geometry does not invoke the native source-inventory guard", () => {
  const f = fixture();
  f.evaluate("app.project.numItems=10001");
  const result = f.apply(
    compilePlan(editPlan(planContext(), [polygon, curve]), planContext()).batch.operations
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("app.project.numItems"), 10001);
});
test("ES3 writes native polygon/path with fresh wrappers and no backing resources", () => {
  const f = fixture(),
    context = planContext(),
    result = f.apply(compilePlan(editPlan(context, [polygon, curve]), context).batch.operations);
  assert.equal(result.status, "ok", result.error?.message);
  const data = result.data as {
    createdRefs: Record<string, number>;
    createdSourceRefs: object;
    createdItemIds: number[];
    createdFolderIds: number[];
  };
  assert.equal(Object.keys(data.createdRefs).length, 2);
  assert.deepEqual(data.createdSourceRefs, {});
  assert.deepEqual(data.createdItemIds, []);
  assert.deepEqual(data.createdFolderIds, []);
  assert.equal(f.evaluate("app.project.numItems"), 1);
  assert.equal(
    f.evaluate("allLayers[1].root.groups[0].children[0].properties['ADBE Vector Star Type'].value"),
    2
  );
  assert.equal(
    f.evaluate(
      "allLayers[1].root.groups[0].children[0].properties['ADBE Vector Star Points'].value"
    ),
    6
  );
  assert.equal(
    f.evaluate(
      "allLayers[1].root.groups[0].children[0].properties['ADBE Vector Star Outer Radius'].value"
    ),
    70
  );
  const geometry = JSON.parse(
    f.evaluate(
      "JSON.stringify(allLayers[0].root.groups[0].children[0].properties['ADBE Vector Shape'].value)"
    ) as string
  ) as unknown;
  assert.deepEqual(geometry, curve.geometry);
  assert.equal(f.evaluate("user.comment"), "Never change this");
  assert.equal(f.evaluate("user.selected"), true);
  assert.equal(f.evaluate("events.filter(function(e) {return e==='begin';}).length"), 1);
  assert.equal(f.evaluate("groupDepth"), 0);
});
for (const unavailable of ["Shape = undefined", "comp.layers.addShape = undefined"])
  test(
    "native creation capability is preflighted before any earlier creation: " + unavailable,
    () => {
      const f = fixture();
      f.evaluate(unavailable);
      const compiled = compilePlan(editPlan(planContext(), [polygon, curve]), planContext());
      const result = f.apply(compiled.batch.operations);
      assert.equal(result.error?.code, "UNSUPPORTED");
      assert.equal(result.error?.partialChanges, false);
      assert.equal(f.evaluate("events.length"), 0);
    }
  );
for (const failure of ["path:value", "polygon:points:value", "fill:value"])
  test("geometry configuration failure retains new IDs and balances one group: " + failure, () => {
    const f = fixture();
    f.evaluate("failAt=" + JSON.stringify(failure));
    const operation: PlanOperation = failure.startsWith("polygon") ? polygon : curve;
    const result = f.apply(
      compilePlan(editPlan(planContext(), [operation]), planContext()).batch.operations
    );
    assert.equal(result.status, "partial");
    assert.equal(result.error?.operationIndex, 0);
    assert.equal(result.createdLayerIds.length, 1);
    assert.equal(f.evaluate("allLayers.length"), 2);
    assert.equal(f.evaluate("user.selected"), true);
    assert.equal(f.evaluate("user.comment"), "Never change this");
    assert.equal(f.evaluate("groupDepth"), 0);
  });
test("published schema distinguishes existing rect/ellipse, polygon and path formats", () => {
  const operations = EDIT_PLAN_SCHEMA.properties.operations as {
    items: { oneOf: { required: string[]; properties: Record<string, unknown> }[] };
  };
  const shapes = operations.items.oneOf.filter(
    (op) => (op.properties.op as { const: string }).const === "createShape"
  );
  assert.equal(shapes.length, 5);
  assert.ok(shapes[0]!.required.includes("size"));
  assert.ok(shapes[1]!.required.includes("size"));
  assert.ok(shapes[2]!.required.includes("points"));
  assert.ok(shapes[2]!.required.includes("radius"));
  assert.ok(shapes[3]!.required.includes("points"));
  assert.ok(shapes[3]!.required.includes("outerRadius"));
  assert.ok(shapes[3]!.required.includes("innerRadius"));
  assert.ok("geometry" in shapes[4]!.properties);
  assert.ok("contours" in shapes[4]!.properties);
  assert.deepEqual(shapes[2]!.properties.points, {
    type: "integer",
    minimum: 3,
    maximum: BATCH_CONTRACT.limits.polygonPoints
  });
  const geometry = shapes[4]!.properties.geometry as {
    oneOf: {
      properties: { vertices: { minItems: number; maxItems: number }; closed: { const: boolean } };
    }[];
  };
  assert.equal(geometry.oneOf[0]!.properties.vertices.minItems, 3);
  assert.equal(geometry.oneOf[0]!.properties.closed.const, true);
  assert.equal(geometry.oneOf[1]!.properties.vertices.minItems, 2);
  assert.equal(geometry.oneOf[1]!.properties.closed.const, false);
  assert.equal(geometry.oneOf[0]!.properties.vertices.maxItems, BATCH_CONTRACT.limits.pathVertices);
});
