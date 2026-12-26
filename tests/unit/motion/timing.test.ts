import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  EDIT_PLAN_SCHEMA,
  PROPERTY_ALIASES,
  batchProblem,
  contextProblem,
  planProblem,
  validateHostResult,
  type BatchOperation,
  type HostResult,
  type TimingPatch
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { card, editPlan, planContext, timingPlans } from "../../fixtures/plans";
import { nativeStub } from "../../fixtures/native-stub";
import { hostSource } from "../../fixtures/host-source";

function native(fps = 30) {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext("comp.frameRate=" + fps + ";comp.frameDuration=1/comp.frameRate;", context);
  runInContext(hostSource(), context);
  const evaluate = (source: string): unknown => runInContext(source, context) as unknown;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "timing_native", method, params });
    const result: unknown = JSON.parse(
      evaluate("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")") as string
    );
    assert.ok(validateHostResult(result));
    return result;
  }
  function apply(operations: BatchOperation[]) {
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "timing_check",
        summary: "Timing check",
        compId: 12,
        expectRevision: call("inspectComp").revision!,
        operations
      }
    });
  }
  return { evaluate, apply };
}
for (const timing of [
  { inFrame: 0 },
  { outFrame: 30 },
  { startFrame: 10 },
  { startFrame: -10 },
  { inFrame: -30, outFrame: -20 },
  { inFrame: 5, outFrame: 50, startFrame: 10 }
])
  test("timing compiles explicit signed frame patch " + JSON.stringify(timing), () => {
    const context = planContext(),
      before = structuredClone(context);
    const plan = editPlan(context, [{ op: "setTiming", layer: { id: 431 }, timing }]);
    assert.equal(validatePlan(plan, context), undefined);
    assert.deepEqual(compilePlan(plan, context).batch.operations, plan.operations);
    assert.deepEqual(context, before);
  });
for (const timing of [
  {},
  { inFrame: 1.5 },
  { outFrame: "30" },
  { startFrame: null },
  { startFrame: Infinity },
  { startFrame: Number.MAX_SAFE_INTEGER + 1 },
  { durationFrames: 20 },
  { startFrame: 0, script: "x" },
  []
])
  test("structural timing refuses " + JSON.stringify(timing), () => {
    const context = planContext(),
      plan = {
        ...editPlan(context),
        operations: [card, { op: "setTiming", layer: { id: 431 }, timing }]
      };
    const error = planProblem(plan);
    assert.ok(error);
    if (!("startFrame" in timing && timing.startFrame === Infinity))
      assert.equal(error.operationIndex, 1);
    assert.equal(error.partialChanges, false);
  });
for (const fps of [24, 30, 60, 30000 / 1001])
  test("timing ordered key state uses actual frameDuration at " + fps, () => {
    const context = planContext(fps),
      target = { ref: "card" };
    const operations = timingPlans(context).timedMotion!.operations;
    assert.equal(validatePlan(editPlan(context, operations), context), undefined);
    const invalid = editPlan(context, [
      card,
      {
        op: "setKeyframes",
        layer: target,
        property: "rotation",
        keys: [{ frame: 0, value: 0, ease: "linear" }]
      },
      { op: "setTiming", layer: target, timing: { startFrame: 10 } },
      { op: "removeKeyframes", layer: target, property: "rotation", frames: [0] }
    ]);
    assert.equal(validatePlan(invalid, context)?.operationIndex, 3);
    context.layers[0]!.properties[3]!.keys = [{ timeSeconds: 0, value: 0 }];
    assert.equal(
      validatePlan(
        editPlan(context, [
          { op: "setTiming", layer: { id: 431 }, timing: { startFrame: 10 } },
          { op: "removeKeyframes", layer: { id: 431 }, property: "rotation", frames: [10] }
        ]),
        context
      ),
      undefined
    );
  });
for (const timing of [
  { inFrame: 60 },
  { outFrame: 0 },
  { startFrame: 400000 },
  { inFrame: -400000 },
  { outFrame: 400000 },
  { inFrame: 5, outFrame: 5 }
])
  test(
    "timing rejects empty/native-overflow interval before earlier creation " +
      JSON.stringify(timing),
    () => {
      const context = planContext(),
        plan = editPlan(context, [card, { op: "setTiming", layer: { id: 431 }, timing }]);
      const issue = validatePlan(plan, context);
      assert.equal(issue?.code, "INVALID_VALUE");
      assert.equal(issue?.operationIndex, 1);
      assert.equal(issue?.partialChanges, false);
      const f = native(),
        result = f.apply([
          {
            op: "createShape",
            ref: "first",
            name: "First",
            shape: "rect",
            size: [10, 10],
            fill: [1, 0, 0],
            position: [0, 0]
          },
          { op: "setTiming", layer: { id: 431 }, timing }
        ]);
      assert.equal(result.status, "error");
      assert.equal(result.error?.operationIndex, 1);
      assert.equal(f.evaluate("events.length"), 0);
    }
  );
for (const field of ["startSeconds", "inSeconds", "outSeconds"] as const)
  test("complete context requires finite inspected " + field, () => {
    const context = planContext();
    context.layers[0]!.timing[field] = NaN;
    assert.equal(contextProblem(context)?.code, "PROTOCOL_MISMATCH");
  });
test("older builds without timing fail closed instead of inventing zero", () => {
  const context = planContext();
  delete (context.layers[0] as unknown as Record<string, unknown>).timing;
  assert.equal(contextProblem(context)?.code, "PROTOCOL_MISMATCH");
});
test("reverse native intervals inspect and shift without inventing trim semantics", () => {
  const context = planContext();
  context.layers[0]!.timing = { startSeconds: 0, inSeconds: 2, outSeconds: 0 };
  assert.equal(contextProblem(context), undefined);
  assert.equal(
    validatePlan(
      editPlan(context, [{ op: "setTiming", layer: { id: 431 }, timing: { startFrame: 10 } }]),
      context
    ),
    undefined
  );
  const refused = validatePlan(
    editPlan(context, [
      card,
      { op: "setTiming", layer: { id: 431 }, timing: { inFrame: 60, outFrame: 0 } }
    ]),
    context
  );
  assert.equal(refused?.code, "UNSUPPORTED");
  assert.equal(refused?.operationIndex, 1);
  const f = native();
  f.evaluate("user.fixtureTiming(0,2,0)");
  const shifted = f.apply([{ op: "setTiming", layer: { id: 431 }, timing: { startFrame: 30 } }]);
  assert.equal(shifted.status, "ok");
  assert.equal(f.evaluate("user.inPoint"), 3);
  assert.equal(f.evaluate("user.outPoint"), 1);
  f.evaluate("events=[]");
  const result = f.apply([
    { op: "rename", layer: { id: 431 }, name: "Must not rename" },
    { op: "setTiming", layer: { id: 431 }, timing: { inFrame: 90 } }
  ]);
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(result.error?.operationIndex, 1);
  assert.equal(f.evaluate("events.length"), 0);
});
test("timing schema and native bounds are published by contracts", () => {
  const operations = EDIT_PLAN_SCHEMA.properties.operations as {
    items: { oneOf: { properties: Record<string, unknown> & { op: { const: string } } }[] };
  };
  const schema = operations.items.oneOf.find((entry) => entry.properties.op.const === "setTiming")!;
  assert.ok(schema);
  assert.equal(BATCH_CONTRACT.timingSeconds, 10800);
  const timing = schema.properties.timing as {
    minProperties: number;
    additionalProperties: boolean;
    properties: Record<string, { type: string; minimum: number }>;
  };
  assert.equal(timing.minProperties, 1);
  assert.equal(timing.additionalProperties, false);
  assert.equal(timing.properties.startFrame!.type, "integer");
  assert.equal(timing.properties.startFrame!.minimum, -Number.MAX_SAFE_INTEGER);
});
test("start offsets custom easing states before neighbor-removal refusal", () => {
  const context = planContext(),
    layer = { ref: "card" };
  const plan = editPlan(context, [
    card,
    {
      op: "setKeyframes",
      layer,
      property: "rotation",
      keys: [
        {
          frame: 0,
          value: 0,
          ease: "custom",
          incoming: [{ speed: 0, influence: 40 }],
          outgoing: [{ speed: 20, influence: 60 }]
        },
        { frame: 15, value: 100, ease: "linear" }
      ]
    },
    { op: "setTiming", layer, timing: { startFrame: 10 } },
    { op: "removeKeyframes", layer, property: "rotation", frames: [25] }
  ]);
  assert.equal(validatePlan(plan, context)?.operationIndex, 3);
  assert.match(validatePlan(plan, context)!.message, /outgoing speed/);
});
for (const fps of [30, 30000 / 1001])
  test(
    "ES3 preflight simulates uncached and earlier-written keys through repeated timing at " + fps,
    () => {
      const f = native(fps),
        layer = { id: 431 },
        path = PROPERTY_ALIASES.rotation;
      assert.equal(
        f.apply([
          {
            op: "setKeyframes",
            layer,
            path,
            keys: [
              { frame: 0, value: 10, interpolation: "linear" },
              { frame: 15, value: 70, interpolation: "hold" }
            ]
          }
        ]).status,
        "ok"
      );
      const before = f.evaluate("user.comment");
      const result = f.apply([
        { op: "setTiming", layer, timing: { startFrame: 10 } },
        { op: "removeKeyframes", layer, path, frames: [10] },
        { op: "setTiming", layer, timing: { startFrame: 20 } },
        { op: "removeKeyframes", layer, path, frames: [35] },
        { op: "setProperty", layer, path, value: 45 }
      ]);
      assert.equal(result.status, "ok", result.error?.message);
      assert.equal(f.evaluate("user.transforms['ADBE Rotate Z'].numKeys"), 0);
      assert.equal(f.evaluate("user.transforms['ADBE Rotate Z'].value"), 45);
      assert.equal(f.evaluate("user.comment"), before);
      assert.equal(f.evaluate("groupDepth"), 0);
      assert.deepEqual(
        JSON.parse(
          JSON.stringify(f.evaluate("events.filter(function(e){return e==='begin'||e==='end';})"))
        ),
        ["begin", "end", "begin", "end"]
      );
    }
  );
for (const timing of [
  { inFrame: -90, outFrame: -60 },
  { inFrame: 150, outFrame: 180 },
  { startFrame: 30 },
  { startFrame: -30 }
])
  test("ES3 native timing uses safe interval order " + JSON.stringify(timing), () => {
    const f = native(),
      layer = { id: 431 };
    assert.equal(
      f.apply([{ op: "setTiming", layer, timing: { inFrame: 150, outFrame: 180 } }]).status,
      "ok"
    );
    const result = f.apply([{ op: "setTiming", layer, timing }]);
    assert.equal(result.status, "ok", result.error?.message);
    assert.equal(f.evaluate("groupDepth"), 0);
    if (timing.inFrame !== undefined) {
      assert.equal(f.evaluate("user.inPoint"), timing.inFrame / 30);
      assert.equal(f.evaluate("user.outPoint"), timing.outFrame! / 30);
    }
  });
for (const failure of ["timing:start", "timing:in", "timing:out"])
  test("timing setter failure is indexed partial with one closed group: " + failure, () => {
    const f = native();
    f.evaluate("failAt=" + JSON.stringify(failure));
    const result = f.apply([
      { op: "rename", layer: { id: 431 }, name: "Earlier edit" },
      { op: "setTiming", layer: { id: 431 }, timing: { startFrame: 10, inFrame: 20, outFrame: 50 } }
    ]);
    assert.equal(result.status, "partial");
    assert.equal(result.error?.operationIndex, 1);
    assert.equal(result.error?.partialChanges, true);
    assert.equal(f.evaluate("user.name"), "Earlier edit");
    assert.equal(f.evaluate("groupDepth"), 0);
    assert.equal(f.evaluate("events.filter(function(e){return e==='begin';}).length"), 1);
  });
test("structural native timing patch parity refuses wrong fields before undo", () => {
  const f = native();
  const result = f.apply([
    { op: "setTiming", layer: { id: 431 }, timing: { inFrame: 0, script: "bad" } as TimingPatch }
  ]);
  assert.equal(result.error?.code, "INVALID_VALUE");
  assert.equal(f.evaluate("events.length"), 0);
  assert.equal(
    batchProblem({
      schemaVersion: 1,
      taskId: "t",
      summary: "x",
      compId: 12,
      expectRevision: "r1-x",
      operations: [{ op: "setTiming", layer: { id: 431 }, timing: {} }]
    })?.code,
    "INVALID_VALUE"
  );
});
