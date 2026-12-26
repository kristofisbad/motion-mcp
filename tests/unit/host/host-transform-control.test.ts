import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  validateHostResult,
  type BatchOperation,
  type HostResult,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan } from "@motion-mcp/core";
import { editPlan, planContext, transformControlPlans } from "../../fixtures/plans";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

function fixture() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({
      schemaVersion: 1,
      requestId: "transform_control",
      method,
      params
    });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const apply = (operations: unknown[]) =>
    call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "transform_control",
        summary: "Transform control check",
        compId: 12,
        expectRevision: call("inspectComp").revision!,
        operations
      }
    });
  return { evaluate, call, apply };
}
// Compile through the core so the host sees the same batch a real plan produces.
function compiled(operations: PlanOperation[]): BatchOperation[] {
  const context = planContext();
  return compilePlan(editPlan(context, operations), context).batch.operations;
}
function compiledPlan(name: keyof ReturnType<typeof transformControlPlans>): BatchOperation[] {
  const context = planContext();
  return compilePlan(transformControlPlans(context)[name], context).batch.operations;
}
const layer = { id: 431 };
const position = ["ADBE Transform Group", "ADBE Position"];
const positionX = ["ADBE Transform Group", "ADBE Position_0"];
const keys = (label: string) => `user.transforms['${label}'].keys`;

test("host setKeyframes replace removes every existing key before the new keys land", () => {
  const f = fixture();
  let result = f.apply(compiledPlan("keyframesReplace"));
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("groupDepth"), 0);
  // The replace step left exactly the two new keys; the removal then took frame 5.
  assert.equal(f.evaluate(keys("ADBE Position") + ".length"), 1);
  assert.equal(f.evaluate(keys("ADBE Position") + "[0].time"), 25 / 30);
  // Native spatial values read back as 3-element arrays; the plan's 2
  // components are the first two.
  assert.deepEqual(
    f.evaluate("JSON.stringify(" + keys("ADBE Position") + "[0].value.slice(0, 2))"),
    "[500,400]"
  );
});

test("host setKeyframes replace also works inside one batch and on an empty property", () => {
  const f = fixture();
  const result = f.apply([
    {
      op: "setKeyframes",
      layer,
      path: position,
      keys: [{ frame: 0, value: [0, 0], interpolation: "linear" }],
      replace: false
    },
    {
      op: "setKeyframes",
      layer,
      path: position,
      keys: [{ frame: 12, value: [60, 70], interpolation: "linear" }],
      replace: true
    }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate(keys("ADBE Position") + ".length"), 1);
  assert.equal(f.evaluate(keys("ADBE Position") + "[0].time"), 12 / 30);
  const empty = f.apply([
    {
      op: "setKeyframes",
      layer,
      path: ["ADBE Transform Group", "ADBE Rotate Z"],
      keys: [{ frame: 3, value: 45, interpolation: "linear" }],
      replace: true
    }
  ]);
  assert.equal(empty.status, "ok", empty.error?.message);
  assert.equal(f.evaluate(keys("ADBE Rotate Z") + ".length"), 1);
});

test("host setKeyEase re-eases every key in place when frames is null", () => {
  const f = fixture();
  const result = f.apply(compiledPlan("keyEaseInPlace"));
  assert.equal(result.status, "ok", result.error?.message);
  // All three keys keep their times and values; the ease changed.
  const rot = keys("ADBE Rotate Z");
  assert.equal(f.evaluate(rot + ".length"), 3);
  assert.deepEqual(
    f.evaluate(`JSON.stringify(${rot}.map(function (k) { return k.time; }))`),
    JSON.stringify([0, 10 / 30, 20 / 30])
  );
  assert.deepEqual(
    f.evaluate(`JSON.stringify(${rot}.map(function (k) { return k.value; }))`),
    JSON.stringify([0, 90, 180])
  );
  // easeOut re-eased keys 1 and 3 (key 2 was re-eased custom afterwards).
  assert.equal(f.evaluate(rot + "[0].incoming"), "linear");
  assert.equal(f.evaluate(rot + "[0].outgoing"), "bezier");
  // The custom frame-10 key carries the requested speed/influence.
  assert.equal(f.evaluate(rot + "[1].incomingEase[0].speed"), 12);
  assert.equal(f.evaluate(rot + "[1].incomingEase[0].influence"), 40);
  assert.equal(f.evaluate(rot + "[1].outgoingEase[0].speed"), 0);
  assert.equal(f.evaluate(rot + "[2].incoming"), "linear");
  assert.equal(f.evaluate(rot + "[2].outgoing"), "bezier");
});

test("host setKeyEase refuses an unknown frame and a keyless property", () => {
  const f = fixture();
  f.apply(
    compiled([
      {
        op: "setKeyframes",
        layer,
        property: "rotation",
        keys: [{ frame: 0, value: 0, ease: "linear" }]
      }
    ])
  );
  const unknown = f.apply([
    {
      op: "setKeyEase",
      layer,
      path: ["ADBE Transform Group", "ADBE Rotate Z"],
      frames: [7],
      ease: { interpolation: "hold" }
    }
  ]);
  assert.equal(unknown.status, "error");
  assert.equal(unknown.error?.code, "INVALID_VALUE");
  assert.equal(unknown.error?.operationIndex, 0);
  assert.equal(unknown.error?.partialChanges, false);
  const keyless = f.apply([
    {
      op: "setKeyEase",
      layer,
      path: position,
      frames: null,
      ease: { interpolation: "hold" }
    }
  ]);
  assert.equal(keyless.error?.code, "INVALID_VALUE");
  // Nothing was re-eased by either refusal.
  assert.equal(f.evaluate(keys("ADBE Rotate Z") + "[0].incoming"), "linear");
});

test("host setSeparateDimensions exposes positionX/positionY and refuses them while joined", () => {
  const f = fixture();
  const refused = f.apply([{ op: "setProperty", layer, path: positionX, value: 42 }]);
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.match(refused.error?.message ?? "", /not separated/);
  const separated = f.apply(compiledPlan("separateDimensions"));
  assert.equal(separated.status, "ok", separated.error?.message);
  assert.equal(f.evaluate("user.transforms['ADBE Position'].dimensionsSeparated"), true);
  // The separated leader itself is refused in favour of the children.
  const leader = f.apply([{ op: "setProperty", layer, path: position, value: [1, 2] }]);
  assert.equal(leader.error?.code, "UNSUPPORTED");
  assert.match(leader.error?.message ?? "", /positionX\/positionY/);
  const onX = f.apply([{ op: "setProperty", layer, path: positionX, value: 42 }]);
  assert.equal(onX.status, "ok", onX.error?.message);
  assert.equal(f.evaluate("user.transforms['ADBE Position_0'].value"), 42);
  const keyed = f.apply([
    {
      op: "setKeyframes",
      layer,
      path: positionX,
      keys: [{ frame: 0, value: 10, interpolation: "linear" }],
      replace: false
    }
  ]);
  assert.equal(keyed.status, "ok", keyed.error?.message);
  assert.equal(f.evaluate(keys("ADBE Position_0") + ".length"), 1);
  // Native key migration: separating moved the leader's keys onto X/Y (here
  // the X key written above), joining merges them back onto the leader.
  const joined = f.apply(compiledPlan("joinDimensions"));
  assert.equal(joined.status, "ok", joined.error?.message);
  assert.equal(f.evaluate("user.transforms['ADBE Position'].dimensionsSeparated"), false);
  assert.equal(f.evaluate("typeof user.transforms['ADBE Position_0']"), "undefined");
  assert.equal(f.evaluate(keys("ADBE Position") + ".length"), 1);
  // The joined leader is keyed, so a static write is refused until the keys
  // are removed (the shipped "remove keys before a static value" rule).
  const keyedLeader = f.apply([{ op: "setProperty", layer, path: position, value: [7, 8] }]);
  assert.equal(keyedLeader.status, "error");
  assert.equal(keyedLeader.error?.code, "INVALID_VALUE");
  const after = f.apply([
    { op: "removeKeyframes", layer, path: position, frames: [0] },
    { op: "setProperty", layer, path: position, value: [7, 8] }
  ]);
  assert.equal(after.status, "ok", after.error?.message);
  assert.deepEqual(
    f.evaluate("JSON.stringify(user.transforms['ADBE Position'].value.slice(0, 2))"),
    "[7,8]"
  );
});

test("host setSeparateDimensions migrates existing Position keys onto the X/Y children", () => {
  const f = fixture();
  const setup = f.apply(
    compiled([
      {
        op: "setKeyframes",
        layer,
        property: "position",
        keys: [
          { frame: 0, value: [10, 20], ease: "linear" },
          { frame: 10, value: [110, 220], ease: "linear" }
        ]
      }
    ])
  );
  assert.equal(setup.status, "ok", setup.error?.message);
  const separated = f.apply(compiledPlan("separateDimensions"));
  assert.equal(separated.status, "ok", separated.error?.message);
  assert.equal(f.evaluate(keys("ADBE Position") + ".length"), 0);
  assert.deepEqual(
    f.evaluate(`JSON.stringify(${keys("ADBE Position_0")}.map(function (k) { return k.value; }))`),
    "[10,110]"
  );
  assert.deepEqual(
    f.evaluate(`JSON.stringify(${keys("ADBE Position_1")}.map(function (k) { return k.value; }))`),
    "[20,220]"
  );
  // A static write to the keyed separated child is refused (shipped rule).
  const keyedX = f.apply([{ op: "setProperty", layer, path: positionX, value: 5 }]);
  assert.equal(keyedX.status, "error");
  assert.equal(keyedX.error?.code, "INVALID_VALUE");
  assert.match(keyedX.error?.message ?? "", /remove existing keys/);
});

test("host refuses Position edits in the same batch that separates the dimensions", () => {
  const f = fixture();
  const result = f.apply([
    { op: "setSeparateDimensions", layer, separate: true },
    { op: "setProperty", layer, path: positionX, value: 5 }
  ]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "VALIDATION_FAILED");
  assert.equal(result.error?.operationIndex, 1);
  assert.equal(result.error?.partialChanges, false);
  // The refusal ran in preflight, before any native write.
  assert.equal(f.evaluate("user.transforms['ADBE Position'].dimensionsSeparated"), false);
  assert.equal(f.evaluate("events.length"), 0);
});

test("host setAutoOrient sets and reads back the native auto-orientation", () => {
  const f = fixture();
  // AutoOrientType.NO_AUTO_ORIENT is 4212 in AE 26.5.
  assert.equal(f.evaluate("user.autoOrient"), 4212);
  const on = f.apply(compiledPlan("autoOrientAlongPath"));
  assert.equal(on.status, "ok", on.error?.message);
  assert.equal(f.evaluate("user.autoOrient"), 4213); // AutoOrientType.ALONG_PATH
  assert.equal(f.evaluate("groupDepth"), 0);
  const off = f.apply(compiled([{ op: "setAutoOrient", layer, mode: "off" }]));
  assert.equal(off.status, "ok", off.error?.message);
  assert.equal(f.evaluate("user.autoOrient"), 4212);
});

test("host applies per-key spatial interpolation and tangents on Position keys", () => {
  const f = fixture();
  const result = f.apply(compiledPlan("spatialKeys"));
  assert.equal(result.status, "ok", result.error?.message);
  const pos = keys("ADBE Position");
  assert.equal(f.evaluate(pos + ".length"), 4);
  // linear: auto-bezier off, zero tangents (native tangents are 3-element).
  assert.equal(f.evaluate(pos + "[0].spatialAuto"), false);
  assert.equal(f.evaluate(pos + "[0].spatialContinuous"), false);
  assert.deepEqual(f.evaluate("JSON.stringify(" + pos + "[0].spatialIncoming)"), "[0,0,0]");
  // bezier: explicit plan tangents land padded to 3 elements on the key.
  assert.equal(f.evaluate(pos + "[1].spatialAuto"), false);
  assert.deepEqual(f.evaluate("JSON.stringify(" + pos + "[1].spatialIncoming)"), "[-20,0,0]");
  assert.deepEqual(f.evaluate("JSON.stringify(" + pos + "[1].spatialOutgoing)"), "[20,0,0]");
  // auto / continuous set their flags and leave tangents alone.
  assert.equal(f.evaluate(pos + "[2].spatialAuto"), true);
  assert.equal(f.evaluate(pos + "[2].spatialContinuous"), false);
  assert.equal(f.evaluate(pos + "[3].spatialAuto"), true);
  assert.equal(f.evaluate(pos + "[3].spatialContinuous"), true);
  // Values and times were untouched by the spatial writes (native reads back
  // 3-element spatial values; compare the plan's 2 components).
  assert.deepEqual(
    f.evaluate(`JSON.stringify(${pos}.map(function (k) { return k.value.slice(0, 2); }))`),
    JSON.stringify([
      [0, 0],
      [100, 0],
      [200, 100],
      [300, 100]
    ])
  );
});

test("host setEffectKeys accepts custom eases on effect parameters", () => {
  const f = fixture();
  const result = f.apply(compiledPlan("effectKeysCustom"));
  assert.equal(result.status, "ok", result.error?.message);
  const blur = f.evaluate<string>(
    "JSON.stringify(user.effects.nodes[0].params[0].keys.map(function (k) { return [k.incomingEase[0].speed, k.incomingEase[0].influence, k.outgoingEase[0].speed, k.value]; }))"
  );
  assert.equal(
    blur,
    JSON.stringify([
      [0, 50, 20, 0],
      [0, 100 / 3, 0, 40]
    ])
  );
});

test("host refuses Position edits after joining a natively separated Position in the same batch", () => {
  const f = fixture();
  const separated = f.apply([{ op: "setSeparateDimensions", layer, separate: true }]);
  assert.equal(separated.status, "ok", separated.error?.message);
  const before = f.call("inspectComp").revision;
  const joinThenX = f.apply([
    { op: "setSeparateDimensions", layer, separate: false },
    { op: "setProperty", layer, path: positionX, value: 42 }
  ]);
  assert.equal(joinThenX.status, "error");
  assert.equal(joinThenX.error?.code, "VALIDATION_FAILED", JSON.stringify(joinThenX.error));
  assert.equal(joinThenX.error?.partialChanges, false);
  assert.equal(f.call("inspectComp").revision, before);
  // An expression on a separated child refuses the join too.
  f.evaluate("user.transforms['ADBE Position_0'].expressionEnabled = true");
  const exprJoin = f.apply([{ op: "setSeparateDimensions", layer, separate: false }]);
  assert.equal(exprJoin.error?.code, "UNSUPPORTED", JSON.stringify(exprJoin.error));
  assert.equal(exprJoin.error?.partialChanges, false);
});

test("host refuses align and duplicate Position edits after a same-batch separation", () => {
  const f = fixture();
  const before = f.call("inspectComp").revision;
  for (const operations of [
    [
      { op: "setSeparateDimensions", layer, separate: true },
      { op: "align", layers: [layer], to: "comp", x: "left", y: null, frame: 0 }
    ],
    [
      { op: "setSeparateDimensions", layer, separate: true },
      { op: "duplicate", layer, ref: "copy", name: "Copy" },
      { op: "setProperty", layer: { ref: "copy" }, path: positionX, value: 42 }
    ]
  ]) {
    const result = f.apply(operations);
    assert.equal(result.status, "error", JSON.stringify(operations));
    assert.equal(result.error?.code, "VALIDATION_FAILED", JSON.stringify(result.error));
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.call("inspectComp").revision, before);
  }
});
