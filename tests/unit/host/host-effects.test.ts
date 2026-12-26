import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  batchProblem,
  effectsProblem,
  validateHostResult,
  type BatchOperation,
  type HostResult,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan } from "@motion-mcp/core";
import { card, editPlan, planContext } from "../../fixtures/plans";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

function native() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  // The user's layer 431 already holds a keyed blur and a third-party effect.
  runInContext(
    `var blur = effectNode("ADBE Gaussian Blur 2"); blur.params[0].keys.push({time: 0, value: 5});
    user.effects.nodes.push(blur, {matchName: "VIDEOCOPILOT OpticalFlares", name: "Optical Flares", enabled: true, params: []});`,
    vm
  );
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "effects_native", method, params });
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
        taskId: "effects_check",
        summary: "Effects check",
        compId: 12,
        expectRevision: call("inspectComp").revision!,
        operations
      }
    });
  return { evaluate, call, apply };
}
// Compile through the core so the host sees resolved catalog matchNames.
function compiled(operations: PlanOperation[]): BatchOperation[] {
  const context = planContext();
  return compilePlan(editPlan(context, operations), context).batch.operations;
}
const layer = { ref: "card" };

test("ES3 inspection lists effects in order with plan-form values and keys", () => {
  const f = native();
  const data = f.call("inspectLayers", { layerIds: [431] }).data as {
    layers: { effects: { complete: boolean; items: Record<string, unknown>[] } }[];
  };
  const effects = data.layers[0]!.effects;
  assert.equal(effects.complete, true);
  assert.deepEqual(
    effects.items.map((item) => [item.index, item.matchName, item.params === null]),
    [
      [1, "ADBE Gaussian Blur 2", false],
      [2, "VIDEOCOPILOT OpticalFlares", true]
    ]
  );
  const params = effects.items[0]!.params as Record<string, unknown>[];
  assert.deepEqual(params[0], {
    matchName: "ADBE Gaussian Blur 2-0001",
    name: "Blurriness",
    value: 0,
    expressionEnabled: false,
    keys: [
      {
        timeSeconds: 0,
        frame: 0,
        value: 5,
        inInterpolation: "linear",
        outInterpolation: "linear",
        incoming: [{ speed: 0, influence: 33 }],
        outgoing: [{ speed: 0, influence: 33 }],
        temporalAutoBezier: false,
        temporalContinuous: false,
        planEase: { ease: "linear" }
      }
    ]
  });
  assert.equal(effectsProblem("text", effects), true, "names and values are not context fields");
});

test("ES3 effect batch adds, keys, links, reorders, toggles and removes in one undo group", () => {
  const f = native();
  const operations = compiled([
    card,
    {
      op: "addEffect",
      layer,
      effect: "Gaussian Blur",
      effectRef: "blur",
      name: "Soft",
      params: { Blurriness: 12, "Repeat Edge Pixels": true }
    },
    {
      op: "setEffectKeys",
      layer,
      effect: { ref: "blur" },
      param: "Blurriness",
      keys: [
        { frame: 0, value: 10, ease: "easeOut" },
        { frame: 20, value: 60, ease: "ease" }
      ]
    },
    {
      op: "addEffect",
      layer,
      effect: "ADBE Ramp",
      effectRef: "ramp",
      params: { "Start Color": "#336699" }
    },
    {
      op: "setEffectKeys",
      layer,
      effect: { ref: "ramp" },
      param: "Start of Ramp",
      keys: [
        { frame: 0, value: [0, 0], ease: "linear" },
        { frame: 10, value: [200, 100], ease: "hold" }
      ]
    },
    { op: "setEffectOrder", layer, effect: { ref: "ramp" }, index: 1 },
    { op: "setEffectEnabled", layer, effect: { ref: "blur" }, enabled: false },
    {
      op: "addEffect",
      layer,
      effect: "Displacement Map",
      effectRef: "map",
      params: { "Displacement Map Layer": { id: 431 }, "Use For Horizontal Displacement": 5 }
    },
    // A static value replaces the parameter's keys.
    { op: "setEffectParams", layer, effect: { ref: "blur" }, params: { Blurriness: 4 } },
    { op: "removeEffect", layer, effect: { ref: "map" } }
  ]);
  const result = f.apply(operations);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.evaluate("events.filter(function (e) { return e === 'begin'; }).length"), 1);
  const nodes = "allLayers[0].effects.nodes";
  assert.equal(
    f.evaluate<string>(
      nodes +
        ".map(function (n) { return n.matchName + '/' + n.name + '/' + n.enabled; }).join(',')"
    ),
    "ADBE Ramp/Ramp/true,ADBE Gaussian Blur 2/Soft/false"
  );
  assert.equal(f.evaluate(nodes + "[1].params[0].value"), 4);
  assert.equal(f.evaluate(nodes + "[1].params[0].keys.length"), 0);
  assert.equal(f.evaluate(nodes + "[1].params[1].value"), 1);
  assert.equal(f.evaluate("JSON.stringify(" + nodes + "[0].params[1].value)"), "[0.2,0.4,0.6,1]");
  assert.equal(
    f.evaluate(
      "JSON.stringify(" +
        nodes +
        "[0].params[0].keys.map(function (k) { return [k.value, k.incoming, k.outgoing]; }))"
    ),
    '[[[0,0,0],"linear","linear"],[[200,100,0],"hold","hold"]]'
  );
  // The displacement map linked the user layer by its native index before removal.
  assert.ok(f.evaluate<boolean>("events.indexOf('effect:Displacement Map Layer:value') >= 0"));
});

test("ES3 eased effect keys get AE's own ease length and named sides", () => {
  const f = native();
  const result = f.apply(
    compiled([
      card,
      { op: "addEffect", layer, effect: "Gaussian Blur", effectRef: "blur" },
      {
        op: "setEffectKeys",
        layer,
        effect: { ref: "blur" },
        param: "Blurriness",
        keys: [
          { frame: 0, value: 10, ease: "easeOut" },
          { frame: 10, value: 20, ease: "easeIn" }
        ]
      }
    ])
  );
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(
    f.evaluate<string>(
      "JSON.stringify(allLayers[0].effects.nodes[0].params[0].keys.map(function (k) { return [k.incoming, k.outgoing, k.incomingEase.length, Math.round(k.outgoingEase[0].influence)]; }))"
    ),
    '[["linear","bezier",1,33],["bezier","linear",1,33]]'
  );
});

test("ES3 inspected effect indices keep identity through removes and moves", () => {
  const f = native();
  const target = { id: 431 };
  const result = f.apply([
    {
      op: "addEffect",
      layer: target,
      effect: "ADBE Ramp",
      effectRef: null,
      name: null,
      params: []
    },
    {
      op: "removeEffect",
      layer: target,
      effect: { index: 2, matchName: "VIDEOCOPILOT OpticalFlares" }
    },
    {
      op: "setEffectOrder",
      layer: target,
      effect: { index: 1, matchName: "ADBE Gaussian Blur 2" },
      index: 2
    },
    {
      op: "setEffectParams",
      layer: target,
      effect: { index: 1, matchName: "ADBE Gaussian Blur 2" },
      params: [{ param: "ADBE Gaussian Blur 2-0001", value: 9 }]
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(
    f.evaluate<string>("user.effects.nodes.map(function (n) { return n.matchName; }).join(',')"),
    "ADBE Ramp,ADBE Gaussian Blur 2"
  );
  assert.equal(f.evaluate("user.effects.nodes[1].params[0].value"), 9);
  assert.equal(f.evaluate("user.effects.nodes[1].params[0].keys.length"), 0);
});

const blurTarget = { index: 1, matchName: "ADBE Gaussian Blur 2" };
const refusals: [string, unknown[], string, string?][] = [
  [
    "a mismatched inspected index",
    [{ op: "removeEffect", layer: { id: 431 }, effect: { index: 1, matchName: "ADBE Ramp" } }],
    "PROPERTY_NOT_FOUND"
  ],
  [
    "a value of the wrong native type",
    [
      {
        op: "setEffectParams",
        layer: { id: 431 },
        effect: blurTarget,
        params: [{ param: "ADBE Gaussian Blur 2-0001", value: "#FFFFFF" }]
      }
    ],
    "INVALID_VALUE"
  ],
  [
    "a value outside the native range",
    [
      {
        op: "setEffectParams",
        layer: { id: 431 },
        effect: blurTarget,
        params: [{ param: "ADBE Gaussian Blur 2-0001", value: 40000 }]
      }
    ],
    "INVALID_VALUE"
  ],
  [
    "an expression-driven parameter",
    [
      {
        op: "setEffectParams",
        layer: { id: 431 },
        effect: blurTarget,
        params: [{ param: "ADBE Gaussian Blur 2-0001", value: 1 }]
      }
    ],
    "UNSUPPORTED",
    "user.effects.nodes[0].params[0].expressionEnabled = true;"
  ],
  [
    "parameters of a third-party effect",
    [
      {
        op: "setEffectParams",
        layer: { id: 431 },
        effect: { index: 2, matchName: "VIDEOCOPILOT OpticalFlares" },
        params: [{ param: "Brightness", value: 1 }]
      }
    ],
    "UNSUPPORTED"
  ],
  [
    "an effect AE no longer lists",
    [
      {
        op: "addEffect",
        layer: { id: 431 },
        effect: "ADBE Ramp",
        effectRef: null,
        name: null,
        params: []
      }
    ],
    "UNSUPPORTED",
    "app.effects = app.effects.slice(0, 1);"
  ],
  [
    "a seventeenth effect",
    Array.from({ length: 15 }, () => ({
      op: "addEffect",
      layer: { id: 431 },
      effect: "ADBE Ramp",
      effectRef: null,
      name: null,
      params: []
    })),
    "LIMIT_EXCEEDED"
  ],
  [
    "a matchName outside the allowlist",
    [
      {
        op: "addEffect",
        layer: { id: 431 },
        effect: "VIDEOCOPILOT OpticalFlares",
        effectRef: null,
        name: null,
        params: []
      }
    ],
    "INVALID_VALUE"
  ],
  [
    "keys on a layer parameter",
    [
      {
        op: "addEffect",
        layer: { id: 431 },
        effect: "ADBE Displacement Map",
        effectRef: "map",
        name: null,
        params: []
      },
      {
        op: "setEffectKeys",
        layer: { id: 431 },
        effect: { ref: "map" },
        param: "ADBE Displacement Map-0001",
        keys: [{ frame: 0, value: 1, ease: "hold" }]
      }
    ],
    "PROPERTY_NOT_ANIMATABLE"
  ]
];
for (const [label, operations, code, setup] of refusals)
  test("ES3 effect preflight refuses " + label + " before any mutation", () => {
    const f = native();
    if (setup) f.evaluate(setup);
    const result = f.apply(operations);
    assert.equal(result.error?.code, code, JSON.stringify(result.error));
    if (code !== "PROPERTY_NOT_ANIMATABLE") assert.equal(f.evaluate("events.length"), 0);
  });

test("ES3 host refuses a null effect key as invalid instead of throwing", () => {
  const f = native();
  const result = f.apply([
    {
      op: "setEffectKeys",
      layer: { id: 431 },
      effect: { index: 1, matchName: "ADBE Gaussian Blur 2" },
      param: "ADBE Gaussian Blur 2-0001",
      keys: [null]
    }
  ]);
  assert.equal(result.status, "error", JSON.stringify(result));
  assert.notEqual(result.error!.code, "HOST_EXCEPTION", JSON.stringify(result.error));
  assert.equal(result.error!.partialChanges, false);
});

test("a duplicate effectRef names the ref and refuses across layers, in Node and the ES3 host", () => {
  const f = native();
  f.evaluate(`var other = makeLayer("shape"); allLayers.push(other); var otherId = other.id;`);
  const otherId = f.evaluate<number>("otherId");
  const operations = [
    {
      op: "addEffect",
      layer: { id: 431 },
      effect: "ADBE Gaussian Blur 2",
      effectRef: "shared",
      name: null,
      params: []
    },
    {
      op: "addEffect",
      layer: { id: otherId },
      effect: "ADBE Gaussian Blur 2",
      effectRef: "shared",
      name: null,
      params: []
    }
  ];
  const batch = {
    schemaVersion: 1,
    taskId: "dup_ref",
    summary: "Duplicate effect ref",
    compId: 12,
    expectRevision: f.call("inspectComp").revision!,
    operations
  };
  const nodeProblem = batchProblem(batch as never);
  assert.equal(nodeProblem?.code, "VALIDATION_FAILED", JSON.stringify(nodeProblem));
  assert.match(nodeProblem?.message ?? "", /"shared"/);
  assert.match(nodeProblem?.message ?? "", /unique in the whole plan, also across layers/);
  const result = f.call("applyBatch", { batch });
  assert.equal(result.status, "error", JSON.stringify(result));
  assert.equal(result.error!.code, "VALIDATION_FAILED");
  assert.equal(result.error!.message, nodeProblem!.message);
  assert.equal(result.error!.partialChanges, false);
});
