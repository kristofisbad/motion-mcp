import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  batchProblem,
  planProblem,
  validateHostResult,
  type BatchOperation,
  type HostResult,
  type PlanContext,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { editPlan, planContext } from "../../fixtures/plans";
import { nativeStub } from "../../fixtures/native-stub";
import { hostSource } from "../../fixtures/host-source";

function keyedContext(frames: number[] = [0, 10, 20]): PlanContext {
  const context = planContext();
  const opacity = context.layers[0]!.properties.find((p) => p.path[1] === "ADBE Opacity")!;
  opacity.keys = frames.map((frame) => ({ timeSeconds: frame / 30, value: frame }));
  return context;
}
function native() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const evaluate = (source: string): unknown => runInContext(source, context) as unknown;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "retime_native", method, params });
    const result: unknown = JSON.parse(
      evaluate("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")") as string
    );
    assert.ok(validateHostResult(result));
    return result;
  }
  function apply(operations: unknown[]) {
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "retime_check",
        summary: "Retime check",
        compId: 12,
        expectRevision: call("inspectComp").revision!,
        operations
      }
    });
  }
  // Three opacity keys with distinct controls on the owner's layer 431.
  evaluate(
    "var op=user.transforms['ADBE Opacity'];op.keys=[" +
      "{time:0,value:0,incoming:'linear',outgoing:'bezier',incomingEase:[new KeyframeEase(0,16.6667)],outgoingEase:[new KeyframeEase(30,40)],label:3}," +
      "{time:10/30,value:50,incoming:'bezier',outgoing:'bezier',incomingEase:[new KeyframeEase(60,25)],outgoingEase:[new KeyframeEase(90,75)],continuous:true,selected:true}," +
      "{time:20/30,value:100,incoming:'hold',outgoing:'hold',incomingEase:[{speed:0,influence:0}],outgoingEase:[{speed:0,influence:0}]}];"
  );
  const keys = () =>
    JSON.parse(
      evaluate(
        "JSON.stringify(user.transforms['ADBE Opacity'].keys.map(function(k){return {frame:Math.round(k.time*30*1000)/1000,value:k.value,incoming:k.incoming,outgoing:k.outgoing,inEase:k.incomingEase.map(function(e){return [e.speed,e.influence];}),outEase:k.outgoingEase.map(function(e){return [e.speed,e.influence];}),continuous:!!k.continuous,selected:!!k.selected,label:k.label||0};}))"
      ) as string
    ) as {
      frame: number;
      value: number;
      incoming: string;
      outgoing: string;
      inEase: number[][];
      outEase: number[][];
      continuous: boolean;
      selected: boolean;
      label: number;
    }[];
  const writes = () =>
    (JSON.parse(evaluate("JSON.stringify(events)") as string) as string[]).filter(
      (event) => event !== "begin" && event !== "end"
    );
  return { evaluate, apply, keys, writes };
}

test("retime operations compile unchanged and simulate inspected key times", () => {
  const context = keyedContext(),
    before = structuredClone(context);
  for (const op of [
    { op: "offsetKeys", layer: { id: 431 }, frames: -4 },
    { op: "scaleKeyTiming", layer: { id: 431 }, factor: 1.5, anchorFrame: 10 }
  ] as PlanOperation[]) {
    const plan = editPlan(context, [op]);
    assert.equal(validatePlan(plan, context), undefined);
    assert.deepEqual(compilePlan(plan, context).batch.operations, [op]);
  }
  assert.deepEqual(context, before);
});

for (const [name, op, code] of [
  ["zero offset", { op: "offsetKeys", layer: { id: 431 }, frames: 0 }, "INVALID_VALUE"],
  ["fractional offset", { op: "offsetKeys", layer: { id: 431 }, frames: 1.5 }, "INVALID_VALUE"],
  [
    "unit factor",
    { op: "scaleKeyTiming", layer: { id: 431 }, factor: 1, anchorFrame: 0 },
    "INVALID_VALUE"
  ],
  [
    "tiny factor",
    { op: "scaleKeyTiming", layer: { id: 431 }, factor: 0.001, anchorFrame: 0 },
    "INVALID_VALUE"
  ],
  [
    "fractional anchor",
    { op: "scaleKeyTiming", layer: { id: 431 }, factor: 2, anchorFrame: 0.5 },
    "INVALID_VALUE"
  ],
  ["created ref", { op: "offsetKeys", layer: { ref: "title" }, frames: 2 }, "VALIDATION_FAILED"],
  [
    "extra field",
    { op: "offsetKeys", layer: { id: 431 }, frames: 2, property: "opacity" },
    "VALIDATION_FAILED"
  ]
] as [string, unknown, string][])
  test("retime structure refuses " + name + " in Node and ES3 alike", () => {
    const context = keyedContext();
    const operations =
      name === "created ref" ? [{ op: "createNull", ref: "title", position: [0, 0] }, op] : [op];
    const issue = planProblem(editPlan(context, operations as PlanOperation[]));
    assert.equal(issue?.code, code);
    const host = native().apply(
      (name === "created ref"
        ? [{ op: "createNull", ref: "title", name: "title", position: [0, 0] }, op]
        : [op]) as unknown[]
    );
    assert.equal(host.status, "error");
    assert.equal(host.error?.code, code);
  });

for (const [name, operations, index] of [
  [
    "a later key edit",
    [
      { op: "offsetKeys", layer: { id: 431 }, frames: 2 },
      {
        op: "removeKeyframes",
        layer: { id: 431 },
        path: ["ADBE Transform Group", "ADBE Opacity"],
        frames: [0]
      }
    ],
    1
  ],
  [
    "an earlier timing edit",
    [
      { op: "setTiming", layer: { id: 431 }, timing: { startFrame: 3 } },
      { op: "scaleKeyTiming", layer: { id: 431 }, factor: 2, anchorFrame: 0 }
    ],
    0
  ],
  [
    "a second retime",
    [
      { op: "offsetKeys", layer: { id: 431 }, frames: 2 },
      { op: "offsetKeys", layer: { id: 431 }, frames: 3 }
    ],
    1
  ],
  [
    "precompose",
    [
      { op: "offsetKeys", layer: { id: 431 }, frames: 2 },
      { op: "precompose", layers: [{ id: 431 }], ref: "p", name: "p" }
    ],
    1
  ]
] as [string, BatchOperation[], number][])
  test("a retimed layer refuses " + name + " in Node and ES3 alike", () => {
    const batch = {
      schemaVersion: 1,
      taskId: "retime_conflict",
      summary: "Conflict",
      compId: 12,
      expectRevision: "r1-fixture",
      operations
    };
    const issue = batchProblem(batch);
    assert.equal(issue?.code, "VALIDATION_FAILED");
    assert.equal(issue?.operationIndex, index);
    const host = native().apply(operations);
    assert.equal(host.error?.code, "VALIDATION_FAILED");
    assert.equal(host.error?.operationIndex, index);
  });

test("retiming a layer alongside unrelated edits, trims and other layers is allowed", () => {
  const context = keyedContext();
  const plan = editPlan(context, [
    { op: "rename", layer: { id: 431 }, name: "Renamed" },
    { op: "setTiming", layer: { id: 431 }, timing: { inFrame: 2, outFrame: 50 } },
    { op: "offsetKeys", layer: { id: 431 }, frames: 2 },
    { op: "createNull", ref: "n", position: [0, 0] }
  ]);
  assert.equal(validatePlan(plan, context), undefined);
  const host = native();
  const result = host.apply([
    { op: "setTiming", layer: { id: 431 }, timing: { inFrame: 2, outFrame: 50 } },
    { op: "scaleKeyTiming", layer: { id: 431 }, factor: 0.5, anchorFrame: 0 }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(
    host.keys().map((key) => key.frame),
    [0, 5, 10]
  );
});

test("validator refuses scaling that merges inspected keys and timing overflow", () => {
  const merge = keyedContext([0, 1, 2]);
  assert.equal(
    validatePlan(
      editPlan(merge, [{ op: "scaleKeyTiming", layer: { id: 431 }, factor: 0.1, anchorFrame: 0 }]),
      merge
    )?.code,
    "INVALID_VALUE"
  );
  const overflow = keyedContext();
  assert.equal(
    validatePlan(
      editPlan(overflow, [{ op: "offsetKeys", layer: { id: 431 }, frames: 400000 }]),
      overflow
    )?.code,
    "INVALID_VALUE"
  );
  const locked = keyedContext();
  locked.layers[0]!.locked = true;
  assert.equal(
    validatePlan(editPlan(locked, [{ op: "offsetKeys", layer: { id: 431 }, frames: 2 }]), locked)
      ?.code,
    "LAYER_LOCKED"
  );
});

test("ES3 host offsets every key in place and preserves its controls", () => {
  const host = native();
  const before = host.keys();
  const result = host.apply([{ op: "offsetKeys", layer: { id: 431 }, frames: 7 }]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(result.changedLayerIds, [431]);
  const after = host.keys();
  assert.deepEqual(
    after.map((key) => key.frame),
    [7, 17, 27]
  );
  // Linear/hold sides that read influence 0 are written as 0.1 (AE reads them back as 0).
  assert.deepEqual(
    after.map(({ frame, ...rest }) => rest),
    before.map(({ frame, ...rest }) => ({
      ...rest,
      inEase: rest.inEase.map(([speed, influence]) => [speed, Math.max(influence!, 0.1)]),
      outEase: rest.outEase.map(([speed, influence]) => [speed, Math.max(influence!, 0.1)])
    }))
  );
});

test("ES3 host scales key times around the anchor and divides ease speeds", () => {
  const host = native();
  const result = host.apply([
    { op: "scaleKeyTiming", layer: { id: 431 }, factor: 2, anchorFrame: 10 }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  const after = host.keys();
  assert.deepEqual(
    after.map((key) => key.frame),
    [-10, 10, 30]
  );
  assert.deepEqual(after[1]!.inEase, [[30, 25]]);
  assert.deepEqual(after[1]!.outEase, [[45, 75]]);
  assert.deepEqual(after[0]!.outEase, [[15, 40]]);
  assert.equal(after[1]!.continuous, true);
  assert.equal(after[1]!.selected, true);
  assert.equal(after[0]!.label, 3);
});

const offset = { op: "offsetKeys", layer: { id: 431 }, frames: 2 };
for (const [name, setup, op, code] of [
  ["no keys", "user.transforms['ADBE Opacity'].keys=[];", offset, "INVALID_VALUE"],
  [
    "only marker keys",
    "user.transforms['ADBE Opacity'].keys=[];user.marker.keys=[{time:0,value:0}];",
    offset,
    "INVALID_VALUE"
  ],
  [
    "a Bezier side below 0.1 influence",
    // Plain literals: AE 26.5 refuses KeyframeEase influence below 0.1, so the
    // stub's constructor cannot build this illegal state either.
    "user.transforms['ADBE Opacity'].keys[1].incomingEase=[{speed:0,influence:0.05}];",
    offset,
    "UNSUPPORTED"
  ],
  ["a time-stretched layer", "user.stretch=50;", offset, "UNSUPPORTED"],
  [
    "a custom-value keyed property",
    "user.transforms['ADBE Rotate Z'].propertyValueType=PropertyValueType.CUSTOM_VALUE;user.transforms['ADBE Rotate Z'].keys=[{time:0,value:0}];",
    offset,
    "UNSUPPORTED"
  ],
  [
    "merged keys after scaling",
    "user.transforms['ADBE Opacity'].keys.forEach(function(k,i){k.time=i/30;});",
    { op: "scaleKeyTiming", layer: { id: 431 }, factor: 0.1, anchorFrame: 0 },
    "INVALID_VALUE"
  ]
] as [string, string, unknown, string][])
  test("ES3 host refuses " + name + " before any write", () => {
    const host = native();
    host.evaluate(setup);
    host.evaluate("events.length=0;");
    const result = host.apply([op]);
    assert.equal(result.error?.code, code, result.error?.message);
    assert.equal(result.error?.partialChanges, false);
    assert.deepEqual(host.writes(), []);
  });

test("ES3 host leaves marker keys where they are", () => {
  const host = native();
  host.evaluate("user.marker.keys=[{time:5/30,value:0}];");
  assert.equal(host.apply([{ op: "offsetKeys", layer: { id: 431 }, frames: 3 }]).status, "ok");
  assert.equal(host.evaluate("Math.round(user.marker.keys[0].time*30)"), 5);
});

test("ES3 host retimes a hold-only property and keeps its keys Hold", () => {
  const host = native();
  // A keyed checkbox-style control (probe 2026-12-27): HOLD is its only valid
  // interpolation and AE refuses every ease write on it.
  host.evaluate(
    "var cb=user.transforms['ADBE Opacity'];cb.holdOnly=true;cb.keys=[" +
      "{time:0,value:0,incoming:'hold',outgoing:'hold',incomingEase:[{speed:0,influence:33}],outgoingEase:[{speed:0,influence:33}]}," +
      "{time:10/30,value:1,incoming:'hold',outgoing:'hold',incomingEase:[{speed:0,influence:33}],outgoingEase:[{speed:0,influence:33}]}];"
  );
  const result = host.apply([{ op: "offsetKeys", layer: { id: 431 }, frames: 5 }]);
  assert.equal(result.status, "ok", result.error?.message);
  // Read types through the property methods: a hold-only key keeps no stored
  // ease (the host skips the ease write), so the raw-field helper cannot read it.
  const keys = JSON.parse(
    host.evaluate(
      "JSON.stringify(user.transforms['ADBE Opacity'].keys.map(function(k,i){var p=user.transforms['ADBE Opacity'];return [Math.round(k.time*30),p.keyInInterpolationType(i+1),p.keyOutInterpolationType(i+1)];}))"
    ) as string
  ) as [number, string, string][];
  assert.deepEqual(keys, [
    [5, "hold", "hold"],
    [15, "hold", "hold"]
  ]);
  assert.deepEqual(
    host.writes().filter((event) => event.endsWith(":ease")),
    [],
    "no ease write on a hold-only property"
  );
});

test("ES3 host clamps a restored key ease whose read influence is 0", () => {
  const host = native();
  // Probe 2026-12-27: a linear/hold side reads influence 0, and KeyframeEase
  // refuses influence below 0.1. The report's trigger is AE recomputing the
  // untouched key's linear-side speed when a neighbouring key is written; the
  // stub has no native recomputation, so the test simulates that one read.
  host.evaluate(
    "var prop=user.transforms['ADBE Opacity'];prop.keys=[" +
      "{time:0,value:0,incoming:'bezier',outgoing:'linear',incomingEase:[{speed:0,influence:50}],outgoingEase:[{speed:20,influence:60}]}," +
      "{time:10/30,value:50,incoming:'linear',outgoing:'linear',incomingEase:[{speed:0,influence:33}],outgoingEase:[{speed:0,influence:33}]}];" +
      "var nativeRead=prop.keyOutTemporalEase,nativeWrite=prop.setValueAtTime,recomputed=false;" +
      "prop.setValueAtTime=function(time,value){recomputed=true;return nativeWrite.call(prop,time,value);};" +
      "prop.keyOutTemporalEase=function(i){var read=nativeRead.call(prop,i);" +
      "if(prop.keys[i-1].outgoing==='linear')return[{speed:recomputed?read[0].speed+5:read[0].speed,influence:0}];" +
      "return read;};"
  );
  const result = host.apply([
    {
      op: "setKeyframes",
      layer: { id: 431 },
      path: ["ADBE Transform Group", "ADBE Opacity"],
      replace: false,
      keys: [{ frame: 5, value: 10, interpolation: "linear" }]
    }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  // Read the untouched first key directly: the inserted key carries no stored
  // ease fields, so the raw-field helper cannot map over all keys.
  const first = JSON.parse(
    host.evaluate(
      "JSON.stringify((function(){var p=user.transforms['ADBE Opacity'],k=p.keys[0];" +
        "return {incoming:p.keyInInterpolationType(1),outgoing:p.keyOutInterpolationType(1)," +
        "outEase:k.outgoingEase.map(function(e){return [e.speed,e.influence];})};})())"
    ) as string
  ) as { incoming: string; outgoing: string; outEase: number[][] };
  // The untouched key keeps its own types; its restored linear-side ease is
  // clamped from the read 0 to the writable 0.1.
  assert.deepEqual([first.incoming, first.outgoing], ["bezier", "linear"]);
  assert.deepEqual(first.outEase, [[20, 0.1]]);
});

// Keyed additions write keys like their set forms; static ones do not.
const selectorKeys = [
  { frame: 0, value: 0, ease: "linear" },
  { frame: 10, value: 100, ease: "linear" }
];
const animator = (selector: unknown) => ({
  op: "addTextAnimator",
  layer: { id: 431 },
  ref: null,
  name: null,
  properties: { opacity: 0 },
  selector
});
const modifier = (amount: unknown) => ({
  op: "addShapeModifier",
  layer: { id: 431 },
  group: [],
  type: "offsetPaths",
  params: { amount }
});
for (const [name, op, conflicts] of [
  ["a keyed text animator", animator({ offset: selectorKeys }), true],
  ["a static text animator", animator({ offset: 20 }), false],
  ["a keyed shape modifier", modifier(selectorKeys), true],
  ["a static shape modifier", modifier(10), false]
] as const)
  test(`key retiming ${conflicts ? "refuses" : "allows"} ${name} on the same layer`, () => {
    const operations = [{ op: "offsetKeys", layer: { id: 431 }, frames: 2 }, op];
    const retimed = /retimed layer cannot/;
    const node = batchProblem({
      schemaVersion: 1,
      taskId: "retime_check",
      summary: "Retime check",
      compId: 12,
      expectRevision: "r1-retime",
      operations
    });
    const host = native().apply(operations);
    if (!conflicts) {
      assert.equal(node, undefined);
      assert.doesNotMatch(host.error?.message ?? "", retimed);
      return;
    }
    for (const issue of [node, host.error]) {
      assert.equal(issue?.code, "VALIDATION_FAILED");
      assert.match(issue!.message, retimed);
      assert.equal(issue!.operationIndex, 1);
    }
  });
