import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  batchProblem,
  shapeGeometryProblem,
  validateHostResult,
  type BatchOperation,
  type HostBatch,
  type HostResult
} from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// Field report 2: "Invalid geometry for createShape." states the expected form
// and the failed part; the contract helper and the ES3 host mirror agree.
const source = hostSource();

const valid = {
  vertices: [
    [0, 0],
    [100, 0],
    [100, 100]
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
};

test("shapeGeometryProblem accepts a valid path geometry", () => {
  assert.equal(shapeGeometryProblem(valid), null);
  assert.equal(
    shapeGeometryProblem({
      ...valid,
      closed: false,
      vertices: valid.vertices.slice(0, 2),
      inTangents: valid.inTangents.slice(0, 2),
      outTangents: valid.outTangents.slice(0, 2)
    }),
    null
  );
});

test("shapeGeometryProblem names the expected form and the failed part", () => {
  const cases: [unknown, RegExp][] = [
    ["nope", /not an object with exactly those four fields$/],
    [{ ...valid, extra: 1 }, /not an object with exactly those four fields$/],
    [{ ...valid, closed: "yes" }, /; closed is not true or false$/],
    [{ ...valid, vertices: "x" }, /; vertices is not an array$/],
    [
      {
        ...valid,
        vertices: valid.vertices.slice(0, 2),
        inTangents: valid.inTangents.slice(0, 2),
        outTangents: valid.outTangents.slice(0, 2)
      },
      /; vertices has 2 points, at least 3 required$/
    ],
    [
      {
        vertices: Array.from({ length: 257 }, () => [0, 0]),
        inTangents: Array.from({ length: 257 }, () => [0, 0]),
        outTangents: Array.from({ length: 257 }, () => [0, 0]),
        closed: true
      },
      /; vertices has 257 points, at most 256 allowed$/
    ],
    [
      { ...valid, inTangents: valid.inTangents.slice(0, 2) },
      /; inTangents has 2 points but vertices has 3$/
    ],
    [{ ...valid, outTangents: null }, /; outTangents has no points but vertices has 3$/],
    [
      {
        ...valid,
        vertices: [
          [0, 0],
          ["x", 1],
          [100, 100]
        ]
      },
      /; vertices\[1\] is not a numeric \[x, y\] within \+\/\-16000$/
    ],
    [
      {
        ...valid,
        outTangents: [
          [0, 0],
          [0, 0],
          [0, 20000]
        ]
      },
      /; outTangents\[2\] is not a numeric \[x, y\] within \+\/\-16000$/
    ]
  ];
  for (const [value, pattern] of cases) {
    const message = shapeGeometryProblem(value);
    assert.ok(message, "expected a problem for " + JSON.stringify(value).slice(0, 80));
    assert.match(
      message!,
      /^Invalid geometry for createShape\. Expected \{vertices, inTangents, outTangents, closed\}/
    );
    assert.match(message!, pattern);
  }
});

function fixture() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(source, context);
  function evaluate<T = unknown>(code: string): T {
    return runInContext(code, context) as T;
  }
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "req", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  function apply(operations: BatchOperation[]): HostResult {
    const inspected = call("inspectComp", { compId: 12 });
    const batch: HostBatch = {
      schemaVersion: 1,
      taskId: "test",
      summary: "Geometry message test",
      compId: 12,
      expectRevision: inspected.revision!,
      operations
    };
    return call("applyBatch", { batch });
  }
  return { apply };
}

function pathOp(geometry: unknown): BatchOperation {
  return {
    op: "createShape",
    ref: "path",
    name: "Path",
    shape: "path",
    geometry,
    fill: [1, 1, 1],
    position: [960, 540]
  } as BatchOperation;
}

test("contract and ES3 host geometry refusals carry the identical message", () => {
  const f = fixture();
  const bad: unknown[] = [
    "nope",
    { ...valid, closed: "yes" },
    {
      ...valid,
      vertices: valid.vertices.slice(0, 2),
      inTangents: valid.inTangents.slice(0, 2),
      outTangents: valid.outTangents.slice(0, 2)
    },
    { ...valid, inTangents: valid.inTangents.slice(0, 2) },
    {
      ...valid,
      vertices: [
        [0, 0],
        ["x", 1],
        [100, 100]
      ]
    }
  ];
  for (const geometry of bad) {
    const expected = shapeGeometryProblem(geometry);
    assert.ok(expected);
    // Node batchProblem (the compiler/dry-run path) agrees.
    const wire = JSON.parse(
      JSON.stringify({
        schemaVersion: 1,
        taskId: "test",
        summary: "Geometry message test",
        compId: 12,
        expectRevision: "r1-test",
        operations: [pathOp(geometry)]
      })
    );
    const issue = batchProblem(wire);
    assert.equal(issue?.code, "INVALID_VALUE");
    assert.equal(issue?.message, expected);
    // The ES3 host agrees, byte for byte.
    const result = f.apply([pathOp(geometry)]);
    assert.equal(result.status, "error");
    assert.equal(result.error?.code, "INVALID_VALUE");
    assert.equal(result.error?.operationIndex, 0);
    assert.equal(result.error?.message, expected);
  }
});

test("a valid path geometry still applies through the host", () => {
  const f = fixture();
  const result = f.apply([pathOp(valid)]);
  assert.equal(result.status, "ok", result.error?.message);
});
