import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  DETAIL_OPERATIONS,
  EDIT_PLAN_SCHEMA,
  batchProblem,
  planProblem,
  type BatchOperation,
  type EditPlan,
  type HostBatch,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { editPlan, planContext, projectContext } from "../../fixtures/plans";

const context = planContext();
const cs = BATCH_CONTRACT.compSettings;

function plan(operations: PlanOperation[]): EditPlan {
  return editPlan(context, operations);
}
function problemOf(operations: PlanOperation[]) {
  return planProblem(plan(operations));
}
function batchOf(operations: PlanOperation[]): HostBatch {
  return compilePlan(plan(operations), context).batch;
}
const settings = (patch: Record<string, unknown>): PlanOperation =>
  ({ op: "setCompSettings", patch }) as PlanOperation;

test("setCompSettings is a detail operation with a schema entry", () => {
  assert.ok((DETAIL_OPERATIONS as readonly string[]).includes("setCompSettings"));
  const schemaOps = new Set(
    (EDIT_PLAN_SCHEMA.properties.operations as { items: { oneOf: unknown[] } }).items.oneOf.map(
      (item) => (item as { properties: { op: { const: string } } }).properties.op.const
    )
  );
  assert.ok(schemaOps.has("setCompSettings"));
});

test("planProblem accepts a valid patch and converts background to rgb in the batch", () => {
  assert.equal(problemOf([settings({ background: "#101820", motionBlur: true })]), undefined);
  const batch = batchOf([
    settings({
      size: [1280, 720],
      pixelAspect: 2,
      background: "#FF8040",
      workArea: { startFrame: 6, endFrame: 48 },
      motionBlur: true,
      shutterAngle: 270,
      shutterPhase: -45
    })
  ]);
  assert.equal(batch.operations.length, 1);
  const op = batch.operations[0] as Extract<BatchOperation, { op: "setCompSettings" }>;
  assert.deepEqual(op.patch.background, [1, 0.50196078431372549, 0.25098039215686274]);
  assert.deepEqual(op.patch.size, [1280, 720]);
  assert.deepEqual(op.patch.workArea, { startFrame: 6, endFrame: 48 });
  assert.equal(op.patch.pixelAspect, 2);
  assert.equal(op.patch.motionBlur, true);
  assert.equal(op.patch.shutterAngle, 270);
  assert.equal(op.patch.shutterPhase, -45);
});

test("frameRate/durationFrames patches must be the only operation in the plan", () => {
  assert.equal(problemOf([settings({ frameRate: 24 })]), undefined);
  assert.equal(problemOf([settings({ durationFrames: 48 })]), undefined);
  const mixed = problemOf([
    { op: "createSolid", ref: "p", size: [10, 10], fill: "#000000", position: [0, 0] },
    settings({ frameRate: 24 })
  ]);
  assert.equal(mixed?.code, "VALIDATION_FAILED");
  assert.equal(mixed?.operationIndex, 1);
  assert.equal(mixed?.hint, "Change frame rate or duration in its own plan, then inspect again.");
  const mixedDuration = problemOf([
    settings({ durationFrames: 10 }),
    { op: "rename", layer: { id: 431 }, name: "x" } as PlanOperation
  ]);
  assert.equal(mixedDuration?.code, "VALIDATION_FAILED");
  assert.equal(
    mixedDuration?.hint,
    "Change frame rate or duration in its own plan, then inspect again."
  );
  // Non-timing patches may mix freely.
  assert.equal(
    problemOf([
      { op: "rename", layer: { id: 431 }, name: "x" },
      settings({ motionBlur: true, background: "#000000" })
    ]),
    undefined
  );
});

test("at most one setCompSettings per plan, also enforced on batches", () => {
  const two = problemOf([settings({ motionBlur: true }), settings({ motionBlur: false })]);
  assert.equal(two?.code, "VALIDATION_FAILED");
  assert.equal(two?.operationIndex, 1);
  assert.match(two!.message, /At most one setCompSettings/);
  const batch: HostBatch = {
    schemaVersion: 1,
    taskId: "t",
    summary: "s",
    compId: 12,
    expectRevision: "r1-x",
    operations: [
      { op: "setCompSettings", patch: { motionBlur: true } },
      { op: "setCompSettings", patch: { motionBlur: false } }
    ]
  };
  const batchIssue = batchProblem(batch);
  assert.equal(batchIssue?.code, "VALIDATION_FAILED");
  assert.equal(batchIssue?.operationIndex, 1);
  const batchAlone: HostBatch = {
    ...batch,
    operations: [
      { op: "setCompSettings", patch: { frameRate: 25 } },
      { op: "rename", layer: { id: 431 }, name: "x" }
    ]
  };
  assert.equal(batchProblem(batchAlone)?.code, "VALIDATION_FAILED");
  // Project-scoped batches refuse setCompSettings entirely.
  const projectBatch: HostBatch = {
    schemaVersion: 1,
    taskId: "t",
    summary: "s",
    compId: null,
    expectRevision: "r1-x",
    operations: [{ op: "setCompSettings", patch: { motionBlur: true } }]
  };
  assert.equal(batchProblem(projectBatch)?.code, "VALIDATION_FAILED");
});

test("planProblem refuses invalid patches with INVALID_VALUE", () => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{}, /nonempty subset/],
    [{ size: [3, 100] }, /nonempty subset/],
    [{ size: [30001, 100] }, /nonempty subset/],
    [{ size: [100.5, 100] }, /nonempty subset/],
    [{ size: [100] }, /nonempty subset/],
    [{ pixelAspect: 0.005 }, /nonempty subset/],
    [{ pixelAspect: 100.5 }, /nonempty subset/],
    [{ frameRate: 0.5 }, /nonempty subset/],
    [{ frameRate: 1000 }, /nonempty subset/],
    [{ durationFrames: 0 }, /nonempty subset/],
    [{ durationFrames: 1.5 }, /nonempty subset/],
    [{ background: "red" }, /nonempty subset/],
    [{ background: "#12345" }, /nonempty subset/],
    [{ workArea: { startFrame: 0 } }, /nonempty subset/],
    [{ workArea: { startFrame: -1, endFrame: 5 } }, /nonempty subset/],
    [{ workArea: { startFrame: 5, endFrame: 5 } }, /nonempty subset/],
    [{ workArea: { startFrame: 0, endFrame: 61, durationFrames: 60 } }, /nonempty subset/],
    [{ motionBlur: 1 }, /nonempty subset/],
    [{ shutterAngle: -0.5 }, /nonempty subset/],
    [{ shutterAngle: 720.5 }, /nonempty subset/],
    [{ shutterPhase: -360.5 }, /nonempty subset/],
    [{ shutterPhase: 360.5 }, /nonempty subset/],
    [{ nope: 1 }, /nonempty subset/]
  ];
  for (const [patch, pattern] of cases) {
    const issue = problemOf([settings(patch)]);
    assert.equal(issue?.code, "INVALID_VALUE", JSON.stringify(patch));
    assert.match(issue!.message, pattern, JSON.stringify(patch));
    assert.equal(issue?.operationIndex, 0);
  }
  // Unknown op fields refuse structurally.
  const extra = planProblem(
    plan([
      { op: "setCompSettings", patch: { motionBlur: true }, extra: 1 } as unknown as PlanOperation
    ])
  );
  assert.equal(extra?.code, "VALIDATION_FAILED");
});

test("batchProblem validates the batch-form patch (rgb background, cross-field workArea)", () => {
  const good: HostBatch = {
    schemaVersion: 1,
    taskId: "t",
    summary: "s",
    compId: 12,
    expectRevision: "r1-x",
    operations: [
      {
        op: "setCompSettings",
        patch: {
          size: [4, 4],
          pixelAspect: 0.01,
          frameRate: 999,
          durationFrames: 1,
          background: [0, 0, 1],
          workArea: { startFrame: 0, endFrame: 1 },
          motionBlur: false,
          shutterAngle: 0,
          shutterPhase: -360
        }
      }
    ]
  };
  assert.equal(batchProblem(good), undefined);
  const badBackground = structuredClone(good);
  (badBackground.operations[0] as { patch: { background: number[] } }).patch.background = [2, 0, 0];
  assert.equal(batchProblem(badBackground)?.code, "INVALID_VALUE");
  const badArea = structuredClone(good);
  (
    badArea.operations[0] as { patch: { workArea: { startFrame: number; endFrame: number } } }
  ).patch.workArea = { startFrame: 0, endFrame: 2 };
  assert.equal(batchProblem(badArea)?.code, "INVALID_VALUE");
});

test("validatePlan preflights against the inspected comp: 10800 s cap and workArea bound", () => {
  // Fixture comp: 1920x1080, 30 fps, 2 s (60 frames).
  assert.equal(validatePlan(plan([settings({ durationFrames: 60 })]), context), undefined);
  assert.equal(
    validatePlan(plan([settings({ workArea: { startFrame: 0, endFrame: 60 } })]), context),
    undefined
  );
  const tooLong = validatePlan(plan([settings({ durationFrames: 324001 })]), context);
  assert.equal(tooLong?.code, "LIMIT_EXCEEDED");
  assert.equal(tooLong?.operationIndex, 0);
  const tooLongAtNewFps = validatePlan(
    plan([settings({ frameRate: 1, durationFrames: 10801 })]),
    context
  );
  assert.equal(tooLongAtNewFps?.code, "LIMIT_EXCEEDED");
  const areaTooFar = validatePlan(
    plan([settings({ workArea: { startFrame: 0, endFrame: 61 } })]),
    context
  );
  assert.equal(areaTooFar?.code, "INVALID_VALUE");
  assert.match(areaTooFar!.message, /workArea endFrame/);
  // With a patched durationFrames the workArea bound uses the patched duration.
  assert.equal(
    validatePlan(
      plan([settings({ durationFrames: 30, workArea: { startFrame: 0, endFrame: 30 } })]),
      context
    ),
    undefined
  );
  const areaBeyondPatch = validatePlan(
    plan([settings({ durationFrames: 30, workArea: { startFrame: 0, endFrame: 31 } })]),
    context
  );
  assert.equal(areaBeyondPatch?.code, "INVALID_VALUE");
  // Project plans cannot carry setCompSettings.
  const projectPlan = {
    schemaVersion: 1 as const,
    target: { project: true as const, expectRevision: projectContext().revision },
    intent: "project comp settings",
    assumptions: [],
    operations: [settings({ motionBlur: true })]
  };
  const projectIssue = planProblem(projectPlan);
  assert.equal(projectIssue?.code, "VALIDATION_FAILED");
});

test("compilePlan produces a comp-scoped batch whose compId matches the target", () => {
  const compiled = compilePlan(
    plan([settings({ size: [640, 480], background: "#000000" })]),
    context
  );
  assert.equal(compiled.batch.compId, 12);
  assert.deepEqual(compiled.batch.operations[0], {
    op: "setCompSettings",
    patch: { size: [640, 480], background: [0, 0, 0] }
  });
  assert.ok(cs.fields.includes("workArea"));
});
