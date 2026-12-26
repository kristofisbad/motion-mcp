import assert from "node:assert/strict";
import { test } from "node:test";
import { planProblem, type PlanOperation } from "@motion-mcp/contracts";
import { compilePlan, expandPlan, validatePlan } from "@motion-mcp/core";
import { editPlan, planContext, timeOpsPlans } from "../../fixtures/plans";

// Stage 17 item 10 (D30) at the plan level: structure, refusals, macro expansion
// and the trusted native-harness fixtures.
// The fixture comp holds one text layer; time remapping needs a source, so the
// plan-level checks use an inspected footage layer as well.
function footageContext() {
  const context = planContext();
  context.layers = [
    ...context.layers,
    {
      ...context.layers[0]!,
      id: 501,
      type: "footage",
      textAnimators: null,
      timing: { startSeconds: 0, inSeconds: 0, outSeconds: context.comp.durationSeconds }
    }
  ];
  context.comp.layerCount = context.layers.length;
  return context;
}
function planAt(context = planContext(), operations: PlanOperation[] = []) {
  return editPlan(context, operations);
}
function issue(operations: PlanOperation[]) {
  return planProblem(planAt(planContext(), operations));
}

test("plan structure accepts the four time operations and their optional fields", () => {
  const context = footageContext();
  assert.equal(
    validatePlan(
      editPlan(context, [
        {
          op: "setTimeRemap",
          layer: { id: 501 },
          enabled: true,
          keys: [
            { frame: 0, sourceFrame: 0 },
            { frame: 10, sourceFrame: 20, ease: "hold" }
          ]
        }
      ]),
      context
    ),
    undefined
  );
  assert.equal(issue([{ op: "setTimeRemap", layer: { id: 431 }, enabled: false }]), undefined);
  assert.equal(issue([{ op: "setTimeStretch", layer: { id: 431 }, percent: -50 }]), undefined);
  assert.equal(issue([{ op: "sequenceLayers", layers: [{ id: 431 }, { id: 432 }] }]), undefined);
  assert.equal(
    issue([
      {
        op: "sequenceLayers",
        layers: [{ id: 431 }, { id: 432 }],
        overlapFrames: -4,
        startFrame: 6
      }
    ]),
    undefined
  );
});

test("plan structure refuses malformed time operations", () => {
  const cases: [unknown, string][] = [
    [{ op: "setTimeRemap", layer: { id: 431 }, enabled: true, keys: [] }, "INVALID_VALUE"],
    [
      {
        op: "setTimeRemap",
        layer: { id: 431 },
        enabled: true,
        keys: [
          { frame: 10, sourceFrame: 0 },
          { frame: 5, sourceFrame: 0 }
        ]
      },
      "INVALID_VALUE"
    ],
    [
      {
        op: "setTimeRemap",
        layer: { id: 431 },
        enabled: true,
        keys: [{ frame: 0, sourceFrame: 0, ease: "easeIn" }]
      },
      "INVALID_VALUE"
    ],
    [
      {
        op: "setTimeRemap",
        layer: { id: 431 },
        enabled: false,
        keys: [{ frame: 0, sourceFrame: 0 }]
      },
      "INVALID_VALUE"
    ],
    [{ op: "setTimeRemap", layer: { id: 431 }, enabled: "yes" }, "INVALID_VALUE"],
    [{ op: "freezeFrame", layer: { id: 431 }, frame: -1 }, "INVALID_VALUE"],
    [{ op: "freezeFrame", layer: { id: 431 }, frame: 2.5 }, "INVALID_VALUE"],
    [{ op: "setTimeStretch", layer: { id: 431 }, percent: 0 }, "INVALID_VALUE"],
    [{ op: "setTimeStretch", layer: { id: 431 }, percent: 0.05 }, "INVALID_VALUE"],
    [{ op: "setTimeStretch", layer: { id: 431 }, percent: 20000 }, "INVALID_VALUE"],
    [{ op: "sequenceLayers", layers: [{ id: 431 }] }, "INVALID_VALUE"],
    [{ op: "sequenceLayers", layers: [{ id: 431 }, { id: 431 }] }, "INVALID_VALUE"],
    [
      { op: "sequenceLayers", layers: [{ id: 431 }, { id: 432 }], overlapFrames: 1.5 },
      "INVALID_VALUE"
    ],
    [
      { op: "sequenceLayers", layers: [{ id: 431 }, { id: 432 }], overlapFrames: 1000001 },
      "INVALID_VALUE"
    ],
    [{ op: "sequenceLayers", layers: [{ id: 431 }, { id: 432 }], startFrame: 1.5 }, "INVALID_VALUE"]
  ];
  for (const [operation, code] of cases) {
    assert.equal(issue([operation as PlanOperation])?.code, code, JSON.stringify(operation));
  }
});

test("precompose moveAttributes is optional, boolean and single-layer only", () => {
  assert.equal(
    issue([{ op: "precompose", layers: [{ id: 431 }], ref: "g" }]),
    undefined,
    "omitted moveAttributes keeps AE's default"
  );
  assert.equal(
    issue([{ op: "precompose", layers: [{ id: 431 }], ref: "g", moveAttributes: false }]),
    undefined
  );
  assert.equal(
    issue([
      { op: "precompose", layers: [{ id: 431 }, { id: 432 }], ref: "g", moveAttributes: false }
    ])?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    issue([
      {
        op: "precompose",
        layers: [{ id: 431 }],
        ref: "g",
        moveAttributes: "no"
      } as unknown as PlanOperation
    ])?.code,
    "INVALID_VALUE"
  );
});

test("the core refuses remapping on layers without a source and bad frames", () => {
  const context = footageContext();
  const check = (operations: PlanOperation[]) =>
    validatePlan(editPlan(context, operations), context);
  const text = check([{ op: "setTimeRemap", layer: { id: 431 }, enabled: true }]);
  assert.equal(text?.code, "UNSUPPORTED");
  assert.match(text!.message, /source/);
  // AE 26.5 remaps only a source with duration: a same-plan solid is refused
  // even though inspection reports existing solids as footage.
  for (const operations of [
    [
      {
        op: "createSolid",
        ref: "plate",
        size: [320, 180],
        fill: "#335577",
        position: [960, 540]
      },
      { op: "setTimeRemap", layer: { ref: "plate" }, enabled: true }
    ],
    [
      {
        op: "createSolid",
        ref: "plate",
        size: [320, 180],
        fill: "#335577",
        position: [960, 540]
      },
      { op: "freezeFrame", layer: { ref: "plate" }, frame: 3 }
    ]
  ] as PlanOperation[][])
    assert.equal(check(operations)?.code, "UNSUPPORTED", JSON.stringify(operations));
  assert.equal(check([{ op: "freezeFrame", layer: { id: 431 }, frame: 3 }])?.code, "UNSUPPORTED");
  // Frame 60 is outside the 2 s, 30 fps fixture comp.
  assert.equal(
    check([
      {
        op: "setTimeRemap",
        layer: { id: 501 },
        enabled: true,
        keys: [{ frame: 60, sourceFrame: 0 }]
      }
    ])?.code,
    "INVALID_VALUE"
  );
  // A source frame beyond 10800 s at 30 fps.
  assert.equal(
    check([
      {
        op: "setTimeRemap",
        layer: { id: 501 },
        enabled: true,
        keys: [{ frame: 0, sourceFrame: 10800 * 30 + 1 }]
      }
    ])?.code,
    "INVALID_VALUE"
  );
  assert.equal(check([{ op: "freezeFrame", layer: { id: 501 }, frame: 12 }]), undefined);
  assert.equal(
    check([
      {
        op: "setTimeRemap",
        layer: { id: 501 },
        enabled: true,
        keys: [
          { frame: 0, sourceFrame: 0 },
          { frame: 10, sourceFrame: 20, ease: "hold" }
        ]
      }
    ]),
    undefined
  );
});

test("the core refuses in-plan retiming conflicts with stretch and remap keys", () => {
  const context = footageContext();
  const check = (operations: PlanOperation[]) =>
    validatePlan(editPlan(context, operations), context);
  const stretched = check([
    { op: "setTimeStretch", layer: { id: 501 }, percent: 50 },
    { op: "offsetKeys", layer: { id: 501 }, frames: 2 }
  ]);
  assert.equal(stretched?.code, "UNSUPPORTED");
  assert.match(stretched!.message, /stretched/);
  // Where AE anchors a stretch is not modelled: a later timing edit or sequence
  // of the same layer in one plan refuses.
  const retimed = check([
    { op: "setTimeStretch", layer: { id: 501 }, percent: 50 },
    { op: "setTiming", layer: { id: 501 }, timing: { startFrame: 3 } }
  ]);
  assert.equal(retimed?.code, "UNSUPPORTED");
  assert.match(retimed!.message, /stretched layer in a separate plan/);
  const remapped = check([
    { op: "setTimeRemap", layer: { id: 501 }, enabled: true, keys: [{ frame: 0, sourceFrame: 0 }] },
    { op: "scaleKeyTiming", layer: { id: 501 }, factor: 2, anchorFrame: 0 }
  ]);
  assert.equal(remapped?.code, "VALIDATION_FAILED");
  // AE takes a remapped layer's duration from its keys, so the host cannot state
  // its stretched out-point: stretching after a remap refuses in one plan.
  const stretchedAfterRemap = check([
    { op: "setTimeRemap", layer: { id: 501 }, enabled: true },
    { op: "setTimeStretch", layer: { id: 501 }, percent: 50 }
  ]);
  assert.equal(stretchedAfterRemap?.code, "UNSUPPORTED");
  assert.match(stretchedAfterRemap!.message, /reset Time Remapping/i);
  // Stretching first and remapping afterwards stays allowed (the stretch runs on
  // the plain layer, then the keys define the duration).
  assert.equal(
    check([
      { op: "setTimeStretch", layer: { id: 501 }, percent: 50 },
      { op: "setTimeRemap", layer: { id: 501 }, enabled: true }
    ]),
    undefined
  );
  // Enabling or disabling remapping writes no keys, so retiming may follow it.
  assert.equal(
    check([
      { op: "setTimeRemap", layer: { id: 501 }, enabled: false },
      { op: "offsetKeys", layer: { id: 431 }, frames: 2 }
    ]),
    undefined
  );
});

test("sequenceLayers expands to setTiming from the inspected bars", () => {
  const context = planContext();
  context.layers = [
    { ...context.layers[0]!, id: 501, timing: { startSeconds: 0, inSeconds: 0, outSeconds: 0.5 } },
    { ...context.layers[0]!, id: 502, timing: { startSeconds: 0, inSeconds: 0, outSeconds: 1 } },
    {
      ...context.layers[0]!,
      id: 503,
      timing: { startSeconds: 0.2, inSeconds: 0.2, outSeconds: 0.7 }
    }
  ];
  const plan = editPlan(context, [
    {
      op: "sequenceLayers",
      layers: [{ id: 501 }, { id: 502 }, { id: 503 }],
      overlapFrames: 2
    }
  ]);
  context.comp.layerCount = context.layers.length;
  const expanded = expandPlan(plan, context);
  // 501 already starts at frame 0, so the expansion leaves it alone.
  assert.deepEqual(
    expanded.plan.operations.map((operation) => operation.op),
    ["setTiming", "setTiming"]
  );
  // 501: 0..15 (30 fps); 502 starts at 15 - 2 = 13 and is 30 long; 503 at 43 - 2 = 41.
  assert.deepEqual(
    expanded.plan.operations.map((operation) => (operation as { timing: unknown }).timing),
    [{ startFrame: 13 }, { startFrame: 41 }]
  );
  // startFrame moves the first layer and everything follows it.
  const shifted = expandPlan(
    editPlan(context, [
      {
        op: "sequenceLayers",
        layers: [{ id: 501 }, { id: 502 }],
        startFrame: 5
      }
    ]),
    context
  );
  assert.deepEqual(
    shifted.plan.operations.map((operation) => (operation as { timing: unknown }).timing),
    [{ startFrame: 5 }, { startFrame: 20 }]
  );
  // A stretch earlier in the plan changes the bar the expansion would read.
  assert.throws(
    () =>
      expandPlan(
        editPlan(context, [
          { op: "setTimeStretch", layer: { id: 501 }, percent: 50 },
          { op: "sequenceLayers", layers: [{ id: 501 }, { id: 502 }] }
        ]),
        context
      ),
    /place it before other timing edits/
  );
});

test("sequenceLayers refuses sub-frame timing and unprocessed layers", () => {
  const context = planContext();
  const offGrid = {
    ...context.layers[0]!,
    id: 501,
    timing: { startSeconds: 0, inSeconds: 0, outSeconds: 0.501 },
    type: "footage" as const,
    textAnimators: null
  };
  const other = { ...offGrid, id: 502 };
  context.layers = [offGrid, other];
  context.comp.layerCount = 2;
  const expanded = validatePlan(
    editPlan(context, [{ op: "sequenceLayers", layers: [{ id: 501 }, { id: 502 }] }]),
    context
  );
  assert.equal(expanded?.code, "UNSUPPORTED");
  assert.match(expanded!.message, /whole comp frames/);
  assert.equal(
    validatePlan(
      editPlan(planContext(), [{ op: "sequenceLayers", layers: [{ id: 999 }, { id: 431 }] }]),
      planContext()
    )?.code,
    "LAYER_NOT_FOUND"
  );
});

test("the native harness fixtures compile to batches with the intended operations", () => {
  const context = planContext();
  context.layers = [];
  context.comp.layerCount = 0;
  const plans = timeOpsPlans(context);
  assert.deepEqual(Object.keys(plans).sort(), [
    "freezeFrame",
    "precomposeKept",
    "sequenceSteps",
    "timeRemapKeys",
    "timeStretch"
  ]);
  for (const [name, plan] of Object.entries(plans)) {
    const compiled = compilePlan(plan, context);
    assert.ok(compiled.batch.operations.length >= 2, name + " compiles to a batch");
  }
  const kept = compilePlan(plans.precomposeKept!, context).batch.operations;
  assert.deepEqual(
    kept.map((operation) => operation.op),
    ["placeComp", "setTimeRemap", "precompose", "rename"]
  );
  assert.equal((kept[2] as { moveAttributes: boolean }).moveAttributes, false);
  const remap = compilePlan(plans.timeRemapKeys!, context).batch.operations[1] as {
    op: string;
    keys: { interpolation: string }[];
  };
  assert.equal(remap.op, "setTimeRemap");
  assert.deepEqual(
    remap.keys.map((key) => key.interpolation),
    ["linear", "hold", "linear"]
  );
});

test("markers refuse a layer stretched earlier in the plan", () => {
  const context = footageContext();
  const check = (operations: PlanOperation[]) =>
    validatePlan(editPlan(context, operations), context);
  const stretch = (percent: number): PlanOperation => ({
    op: "setTimeStretch",
    layer: { id: 501 },
    percent
  });
  const mark = (layer: { id: number } | { ref: string }): PlanOperation => ({
    op: "addMarkers",
    target: { layer },
    markers: [{ frame: 5 }]
  });
  const problem = check([stretch(200), mark({ id: 501 })]);
  assert.equal(problem?.code, "UNSUPPORTED");
  assert.equal(problem?.operationIndex, 1);
  const clone = check([
    stretch(200),
    { op: "duplicate", layer: { id: 501 }, ref: "dup", name: "Dup" },
    mark({ ref: "dup" })
  ]);
  assert.equal(clone?.code, "UNSUPPORTED");
  assert.equal(clone?.operationIndex, 2);
  assert.equal(check([stretch(100), mark({ id: 501 })]), undefined);
});

test("a kept precompose ref and its layer id share one plan state", () => {
  const context = footageContext();
  const keep: PlanOperation = {
    op: "precompose",
    layers: [{ id: 501 }],
    ref: "kept",
    name: "Kept",
    moveAttributes: false
  };
  const remapped = validatePlan(
    editPlan(context, [
      { op: "setTimeRemap", layer: { id: 501 }, enabled: true },
      keep,
      { op: "setTimeStretch", layer: { ref: "kept" }, percent: 50 }
    ]),
    context
  );
  assert.equal(remapped?.code, "UNSUPPORTED");
  // Moving the kept layer and its child together breaks no parent link.
  const moved = validatePlan(
    editPlan(context, [
      { op: "setParent", layer: { id: 501 }, parent: { id: 431 } },
      { op: "setParent", layer: { id: 501 }, parent: null },
      keep,
      { op: "setParent", layer: { id: 431 }, parent: { ref: "kept" } },
      { op: "precompose", layers: [{ id: 501 }, { id: 431 }], ref: "all", name: "All" }
    ]),
    context
  );
  assert.equal(moved, undefined, moved?.message);
});
