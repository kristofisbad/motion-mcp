import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  KEY_PROPERTY_ALIASES,
  batchProblem,
  planProblem,
  type BatchOperation,
  type EditPlan,
  type HostBatch,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan, setExpressionsOverride, validatePlan } from "@motion-mcp/core";
import { editPlan, planContext, transformControlPlans } from "../../fixtures/plans";

const layer = { id: 431 };
const position = KEY_PROPERTY_ALIASES.position;

function batchOf(operations: unknown[]): HostBatch {
  return {
    schemaVersion: 1,
    taskId: "transform_control",
    summary: "Transform control check",
    compId: 12,
    expectRevision: "r1-fixture",
    operations: operations as BatchOperation[]
  };
}

// ---- planProblem: structural acceptance and refusals ----

test("D27 plan ops are structurally accepted with their exact fields", () => {
  const context = planContext();
  for (const plan of Object.values(transformControlPlans(context)))
    assert.equal(planProblem(plan), undefined, plan.intent);
});

test("setKeyframes replace must be a boolean and keys may carry spatial fields", () => {
  const context = planContext();
  const bad = editPlan(context, [
    {
      op: "setKeyframes",
      layer,
      property: "position",
      // @ts-expect-error deliberate wrong type
      replace: "yes",
      keys: [{ frame: 0, value: [0, 0], ease: "linear" }]
    }
  ]);
  assert.equal(planProblem(bad)?.code, "INVALID_VALUE");
  const unknownSpatial = editPlan(context, [
    {
      op: "setKeyframes",
      layer,
      property: "position",
      keys: [{ frame: 0, value: [0, 0], ease: "linear", spatial: "curvy" } as never]
    }
  ]);
  assert.equal(planProblem(unknownSpatial)?.code, "INVALID_VALUE");
  const spatialOnScale = editPlan(context, [
    {
      op: "setKeyframes",
      layer,
      property: "scale",
      keys: [{ frame: 0, value: [100, 100], ease: "linear", spatial: "auto" } as never]
    }
  ]);
  assert.equal(planProblem(spatialOnScale)?.code, "INVALID_VALUE");
  const tangentsWithoutBezier = editPlan(context, [
    {
      op: "setKeyframes",
      layer,
      property: "position",
      keys: [
        { frame: 0, value: [0, 0], ease: "linear", spatial: "linear", inTangent: [1, 1] } as never
      ]
    }
  ]);
  assert.equal(planProblem(tangentsWithoutBezier)?.code, "INVALID_VALUE");
});

test("setKeyEase / setSeparateDimensions / setAutoOrient structural refusals", () => {
  const context = planContext();
  const badEase = editPlan(context, [
    { op: "setKeyEase", layer, property: "position", ease: "bouncy" } as never
  ]);
  assert.equal(planProblem(badEase)?.code, "INVALID_VALUE");
  const badFrames = editPlan(context, [
    { op: "setKeyEase", layer, property: "position", frames: [3, 3], ease: "linear" }
  ]);
  assert.equal(planProblem(badFrames)?.code, "INVALID_VALUE");
  const badCustom = editPlan(context, [
    {
      op: "setKeyEase",
      layer,
      property: "position",
      ease: "custom",
      incoming: [{ speed: 1, influence: 40 }],
      outgoing: [
        { speed: 0, influence: 40 },
        { speed: 0, influence: 40 }
      ]
    }
  ]);
  assert.equal(planProblem(badCustom)?.code, "INVALID_VALUE", "scale needs 3, position 1 per side");
  const badSeparate = editPlan(context, [
    { op: "setSeparateDimensions", layer, separate: 1 } as never
  ]);
  assert.equal(planProblem(badSeparate)?.code, "INVALID_VALUE");
  const badOrient = editPlan(context, [{ op: "setAutoOrient", layer, mode: "sideways" } as never]);
  assert.equal(planProblem(badOrient)?.code, "INVALID_VALUE");
});

test("positionX/positionY are accepted aliases for the four key ops and setExpression", () => {
  const context = planContext();
  for (const op of ["setProperty", "setKeyframes", "removeKeyframes", "setKeyEase"] as const) {
    const base =
      op === "setProperty"
        ? { op, layer, property: "positionX", value: 5 }
        : op === "setKeyframes"
          ? { op, layer, property: "positionX", keys: [{ frame: 0, value: 5, ease: "linear" }] }
          : op === "removeKeyframes"
            ? { op, layer, property: "positionX", frames: [0] }
            : { op, layer, property: "positionX", ease: "linear" };
    assert.equal(planProblem(editPlan(context, [base as PlanOperation])), undefined, op);
  }
  const expression = (property: string) =>
    editPlan(context, [{ op: "setExpression", layer, property, expression: "value" } as never]);
  assert.equal(planProblem(expression("positionX")), undefined);
  // The separated children exist only while Position is separated.
  setExpressionsOverride(true);
  try {
    assert.equal(validatePlan(expression("positionX"), context)?.code, "PROPERTY_NOT_FOUND");
    const separated = structuredClone(context);
    separated.layers[0]!.properties[1]!.dimensionsSeparated = true;
    assert.equal(validatePlan(expression("positionX"), separated), undefined);
  } finally {
    setExpressionsOverride(undefined);
  }
  assert.notEqual(planProblem(expression("positionW")), undefined);
});

// ---- compiler ----

test("compile setKeyframes replace, spatial keys and setKeyEase into batch form", () => {
  const context = planContext();
  const compiled = compilePlan(transformControlPlans(context).keyframesReplace, context);
  const ops = compiled.batch.operations;
  assert.equal(ops.length, 3);
  assert.deepEqual(ops[1], {
    op: "setKeyframes",
    layer,
    path: position,
    replace: true,
    keys: [
      {
        frame: 5,
        value: [200, 200],
        interpolation: "bezier",
        inInterpolation: "bezier",
        outInterpolation: "linear",
        incoming: [{ speed: 0, influence: 100 / 3 }],
        outgoing: [{ speed: 0, influence: 100 / 3 }]
      },
      {
        frame: 25,
        value: [500, 400],
        interpolation: "bezier",
        inInterpolation: "bezier",
        outInterpolation: "bezier",
        incoming: [{ speed: 0, influence: 100 / 3 }],
        outgoing: [{ speed: 0, influence: 100 / 3 }]
      }
    ]
  });
  assert.deepEqual(ops[0], { ...ops[0], replace: false });
  assert.equal((ops[0] as { replace?: boolean }).replace, false);

  const ease = compilePlan(transformControlPlans(context).keyEaseInPlace, context).batch.operations;
  assert.deepEqual(ease[1], {
    op: "setKeyEase",
    layer,
    path: KEY_PROPERTY_ALIASES.rotation,
    frames: null,
    ease: {
      interpolation: "bezier",
      inInterpolation: "linear",
      outInterpolation: "bezier",
      incoming: [{ speed: 0, influence: 100 / 3 }],
      outgoing: [{ speed: 0, influence: 100 / 3 }]
    }
  });
  const custom = ease[2] as Extract<BatchOperation, { op: "setKeyEase" }>;
  assert.deepEqual(custom.frames, [10]);
  assert.equal(custom.ease.interpolation, "bezier");
  assert.deepEqual(custom.ease.incoming, [{ speed: 12, influence: 40 }]);

  const spatial = compilePlan(transformControlPlans(context).spatialKeys, context).batch
    .operations[0] as Extract<BatchOperation, { op: "setKeyframes" }>;
  assert.equal(spatial.keys[1]!.spatial, "bezier");
  assert.deepEqual(spatial.keys[1]!.inTangent, [-20, 0]);
  assert.equal(spatial.keys[2]!.spatial, "auto");
  assert.equal(spatial.keys[3]!.spatial, "continuous");

  const sep = compilePlan(transformControlPlans(context).separateDimensions, context).batch
    .operations[0];
  assert.deepEqual(sep, { op: "setSeparateDimensions", layer, separate: true });
  const orient = compilePlan(transformControlPlans(context).autoOrientAlongPath, context).batch
    .operations[0];
  assert.deepEqual(orient, { op: "setAutoOrient", layer, mode: "alongPath" });
});

test("compile setEffectKeys custom eases and positionX path mapping", () => {
  const context = planContext();
  const keys = compilePlan(transformControlPlans(context).effectKeysCustom, context).batch
    .operations[1] as Extract<BatchOperation, { op: "setEffectKeys" }>;
  assert.deepEqual(keys.keys[0], {
    frame: 0,
    value: 0,
    ease: "custom",
    incoming: [{ speed: 0, influence: 50 }],
    outgoing: [{ speed: 20, influence: 50 }]
  });
  const separated = planContext();
  separated.layers[0]!.properties[1]!.dimensionsSeparated = true;
  const plan = editPlan(separated, [
    { op: "setProperty", layer, property: "positionX", value: 123 }
  ]);
  const compiled = compilePlan(plan, separated).batch.operations[0];
  assert.deepEqual(compiled, {
    op: "setProperty",
    layer,
    path: ["ADBE Transform Group", "ADBE Position_0"],
    value: 123
  });
});

test("separated Position axes take falling speeds and refuse spatial key fields", () => {
  const separatedPath = ["ADBE Transform Group", "ADBE Position_0"];
  // Each separated axis is an ordinary one-number property, so a value going
  // down has a negative speed, like Rotation or Opacity - not a motion path
  // where speed runs along the path and cannot be negative.
  const falling = batchOf([
    {
      op: "setKeyframes",
      layer,
      path: separatedPath,
      keys: [
        {
          frame: 0,
          value: 500,
          interpolation: "bezier",
          inInterpolation: "bezier",
          outInterpolation: "bezier",
          incoming: [{ speed: 0, influence: 33 }],
          outgoing: [{ speed: -100, influence: 33 }]
        },
        {
          frame: 10,
          value: 100,
          interpolation: "bezier",
          inInterpolation: "bezier",
          outInterpolation: "bezier",
          incoming: [{ speed: -100, influence: 33 }],
          outgoing: [{ speed: 0, influence: 33 }]
        }
      ]
    }
  ]);
  assert.equal(batchProblem(falling), undefined);
  // Spatial key fields are refused on them instead of being silently ignored.
  const tangents = batchOf([
    {
      op: "setKeyframes",
      layer,
      path: separatedPath,
      keys: [
        {
          frame: 0,
          value: 500,
          interpolation: "linear",
          spatial: "bezier",
          inTangent: [0, 0],
          outTangent: [0, 0]
        }
      ]
    }
  ]);
  assert.match(batchProblem(tangents)?.message ?? "", /Spatial key fields need a spatial property/);
});

// ---- batchProblem ----

test("batchProblem validates D27 batch forms and parity refusals", () => {
  const good = batchOf([
    {
      op: "setKeyframes",
      layer,
      path: position,
      replace: true,
      keys: [
        {
          frame: 0,
          value: [1, 2],
          interpolation: "linear",
          spatial: "bezier",
          inTangent: [0, 0],
          outTangent: [0, 0]
        }
      ]
    },
    {
      op: "setKeyEase",
      layer,
      path: KEY_PROPERTY_ALIASES.rotation,
      frames: null,
      ease: { interpolation: "linear" }
    },
    { op: "setSeparateDimensions", layer, separate: true },
    { op: "setAutoOrient", layer, mode: "off" }
  ]);
  assert.equal(batchProblem(good), undefined);
  const spatialOnScale = batchOf([
    {
      op: "setKeyframes",
      layer,
      path: KEY_PROPERTY_ALIASES.scale,
      keys: [{ frame: 0, value: [1, 1], interpolation: "linear", spatial: "auto" }]
    }
  ]);
  assert.equal(batchProblem(spatialOnScale)?.code, "INVALID_VALUE");
  const easeDims = batchOf([
    {
      op: "setKeyEase",
      layer,
      path: KEY_PROPERTY_ALIASES.scale,
      frames: null,
      ease: {
        interpolation: "bezier",
        inInterpolation: "bezier",
        outInterpolation: "bezier",
        incoming: [{ speed: 0, influence: 40 }],
        outgoing: [{ speed: 0, influence: 40 }]
      }
    }
  ]);
  assert.equal(batchProblem(easeDims)?.code, "INVALID_VALUE", "scale needs 3 ease entries");
  const effectCustom = batchOf([
    {
      op: "setEffectKeys",
      layer,
      effect: { ref: "fx" },
      param: "p",
      keys: [
        {
          frame: 0,
          value: 1,
          ease: "custom",
          incoming: [{ speed: 5, influence: 40 }],
          outgoing: [{ speed: 0, influence: 40 }]
        },
        { frame: 5, value: 2, ease: "linear" }
      ]
    }
  ]);
  assert.equal(batchProblem(effectCustom)?.code, "INVALID_VALUE", "first incoming speed must be 0");
  const effectCustomLong = batchOf([
    {
      op: "setEffectKeys",
      layer,
      effect: { ref: "fx" },
      param: "p",
      keys: [
        {
          frame: 0,
          value: 1,
          ease: "custom",
          incoming: [{ speed: 0, influence: 40 }],
          outgoing: [
            { speed: 0, influence: 40 },
            { speed: 0, influence: 40 }
          ]
        }
      ]
    }
  ]);
  assert.equal(batchProblem(effectCustomLong)?.code, "INVALID_VALUE", "one descriptor per side");
});

test("setKeyframes replace resets the per-property key budget", () => {
  const keys = Array.from({ length: BATCH_CONTRACT.limits.keys }, (_, i) => ({
    frame: i,
    value: [i, i],
    interpolation: "linear" as const
  }));
  const over = batchOf([
    { op: "setKeyframes", layer, path: position, keys },
    {
      op: "setKeyframes",
      layer,
      path: position,
      keys: [{ frame: 59, value: [1, 1], interpolation: "linear" as const }]
    }
  ]);
  assert.equal(batchProblem(over)?.code, "LIMIT_EXCEEDED");
  const replaced = batchOf([
    { op: "setKeyframes", layer, path: position, keys },
    {
      op: "setKeyframes",
      layer,
      path: position,
      replace: true,
      keys: [{ frame: 59, value: [1, 1], interpolation: "linear" as const }]
    }
  ]);
  assert.equal(batchProblem(replaced), undefined);
});

// ---- validatePlan (semantic, against the inspection) ----

test("validatePlan accepts replace/setKeyEase/spatial plans and refuses bad ones", () => {
  const context = planContext();
  for (const plan of Object.values(transformControlPlans(context)))
    assert.equal(validatePlan(plan, context), undefined, plan.intent);

  const noKeys = editPlan(context, [
    { op: "setKeyEase", layer, property: "rotation", ease: "easeOut" }
  ]);
  assert.equal(validatePlan(noKeys, context)?.code, "INVALID_VALUE");

  const unknownFrame = editPlan(context, [
    {
      op: "setKeyframes",
      layer,
      property: "rotation",
      keys: [
        { frame: 0, value: 0, ease: "linear" },
        { frame: 10, value: 90, ease: "linear" }
      ]
    },
    { op: "setKeyEase", layer, property: "rotation", frames: [7], ease: "ease" }
  ]);
  const issue = validatePlan(unknownFrame, context);
  assert.equal(issue?.code, "INVALID_VALUE");
  assert.match(issue!.message, /frame 7/);
});

test("validatePlan retime exclusivity covers setKeyEase and setSeparateDimensions", () => {
  const context = planContext();
  const keyed = editPlan(context, [
    {
      op: "setKeyframes",
      layer,
      property: "rotation",
      keys: [{ frame: 0, value: 0, ease: "linear" }]
    }
  ]);
  assert.equal(validatePlan(keyed, context), undefined);
  const withRetime = editPlan(context, [
    {
      op: "setKeyframes",
      layer,
      property: "rotation",
      keys: [{ frame: 0, value: 0, ease: "linear" }]
    },
    { op: "offsetKeys", layer, frames: 2 },
    { op: "setKeyEase", layer, property: "rotation", ease: "ease" }
  ]);
  assert.equal(validatePlan(withRetime, context)?.code, "VALIDATION_FAILED");
  const withSeparate = editPlan(context, [
    { op: "offsetKeys", layer, frames: 2 },
    { op: "setSeparateDimensions", layer, separate: true }
  ]);
  assert.equal(validatePlan(withSeparate, context)?.code, "VALIDATION_FAILED");
});

test("validatePlan positionX/positionY rules and same-plan separation", () => {
  const context = planContext();
  const onUnseparated = editPlan(context, [
    { op: "setProperty", layer, property: "positionX", value: 5 }
  ]);
  const issue = validatePlan(onUnseparated, context);
  assert.equal(issue?.code, "VALIDATION_FAILED");
  assert.match(issue!.message, /separat/i);

  // Position alias on a separated layer refuses; X/Y works.
  const separated = planContext();
  separated.layers[0]!.properties[1]!.dimensionsSeparated = true;
  const onPosition = editPlan(separated, [
    { op: "setProperty", layer, property: "position", value: [1, 2] }
  ]);
  assert.equal(validatePlan(onPosition, separated)?.code, "UNSUPPORTED");
  const onX = editPlan(separated, [
    { op: "setProperty", layer, property: "positionX", value: 5 },
    {
      op: "setKeyframes",
      layer,
      property: "positionY",
      keys: [{ frame: 0, value: 7, ease: "linear" }]
    },
    { op: "setKeyEase", layer, property: "positionY", ease: "easeIn" }
  ]);
  assert.equal(validatePlan(onX, separated), undefined);

  // Separating and editing X/Y in one plan refuses (native key migration).
  const samePlan = editPlan(context, [
    { op: "setSeparateDimensions", layer, separate: true },
    { op: "setProperty", layer, property: "positionX", value: 5 }
  ]);
  assert.equal(validatePlan(samePlan, context)?.code, "VALIDATION_FAILED");
  // But separating alone, or with unrelated ops, is fine.
  const alone = editPlan(context, [
    { op: "setSeparateDimensions", layer, separate: true },
    { op: "rename", layer, name: "Renamed" }
  ]);
  assert.equal(validatePlan(alone, context), undefined);
});

test("validatePlan key ops on inspected separated children use their listed keys", () => {
  const context = planContext();
  const state = context.layers[0]!;
  state.properties[1]!.dimensionsSeparated = true;
  const child = (name: string, value: number, keys: { timeSeconds: number; value: number }[]) => ({
    path: ["ADBE Transform Group", name],
    value,
    keys,
    expressionEnabled: false,
    dimensionsSeparated: false,
    canVaryOverTime: true,
    rovingKeys: false
  });
  state.properties.push(
    child("ADBE Position_0", 960, [
      { timeSeconds: 0, value: 960 },
      { timeSeconds: 10 / 30, value: 970 }
    ]),
    child("ADBE Position_1", 540, [])
  );
  // removeKeyframes at a listed frame is accepted; an unlisted frame refuses.
  assert.equal(
    validatePlan(
      editPlan(context, [{ op: "removeKeyframes", layer, property: "positionX", frames: [0] }]),
      context
    ),
    undefined
  );
  assert.equal(
    validatePlan(
      editPlan(context, [{ op: "removeKeyframes", layer, property: "positionX", frames: [5] }]),
      context
    )?.code,
    "INVALID_VALUE"
  );
  // setKeyEase re-eases the listed keys.
  assert.equal(
    validatePlan(
      editPlan(context, [{ op: "setKeyEase", layer, property: "positionX", ease: "easeIn" }]),
      context
    ),
    undefined
  );
  // A static write to the keyed child refuses; the unkeyed Y child takes one.
  assert.equal(
    validatePlan(
      editPlan(context, [{ op: "setProperty", layer, property: "positionX", value: 5 }]),
      context
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    validatePlan(
      editPlan(context, [{ op: "setProperty", layer, property: "positionY", value: 5 }]),
      context
    ),
    undefined
  );
});

test("validatePlan leaves key existence on unlisted separated children to the host preflight", () => {
  // An older panel build reports the separated leader but not its children,
  // so the validator synthesizes them without keys.
  const context = planContext();
  context.layers[0]!.properties[1]!.dimensionsSeparated = true;
  for (const op of [
    { op: "removeKeyframes", layer, property: "positionX", frames: [3] },
    { op: "setKeyEase", layer, property: "positionX", ease: "easeIn" },
    { op: "setKeyEase", layer, property: "positionY", frames: [7], ease: "linear" },
    {
      op: "setKeyEase",
      layer,
      property: "positionX",
      frames: [3],
      ease: "custom",
      incoming: [{ speed: 10, influence: 50 }],
      outgoing: [{ speed: 10, influence: 50 }]
    }
  ] as PlanOperation[])
    assert.equal(validatePlan(editPlan(context, [op]), context), undefined, op.op);
});

test("validatePlan refuses D27 ops on locked and expression-driven targets and allows 3D", () => {
  const locked = planContext();
  locked.layers[0]!.locked = true;
  for (const op of [
    { op: "setKeyEase", layer, property: "position", ease: "ease" },
    { op: "setSeparateDimensions", layer, separate: true },
    { op: "setAutoOrient", layer, mode: "alongPath" }
  ] as PlanOperation[])
    assert.equal(validatePlan(editPlan(locked, [op]), locked)?.code, "LAYER_LOCKED", op.op);

  const threeD = planContext();
  threeD.layers[0]!.threeD = true;
  for (const op of [
    { op: "setSeparateDimensions", layer, separate: true },
    { op: "setAutoOrient", layer, mode: "towardCamera" }
  ] as PlanOperation[])
    assert.equal(validatePlan(editPlan(threeD, [op]), threeD), undefined, op.op);
  const flat = planContext();
  assert.equal(
    validatePlan(editPlan(flat, [{ op: "setAutoOrient", layer, mode: "towardCamera" }]), flat)
      ?.code,
    "UNSUPPORTED"
  );

  const expressed = planContext();
  expressed.layers[0]!.properties[1]!.expressionEnabled = true; // position
  assert.equal(
    validatePlan(
      editPlan(expressed, [{ op: "setSeparateDimensions", layer, separate: true }]),
      expressed
    )?.code,
    "UNSUPPORTED"
  );
});

test("validatePlan setEffectKeys custom ease neighbor rules", () => {
  const context = planContext();
  const badFirst = editPlan(context, [
    {
      op: "addEffect",
      layer,
      effect: "ADBE Gaussian Blur 2",
      effectRef: "blur",
      params: { "ADBE Gaussian Blur 2-0001": 10 }
    },
    {
      op: "setEffectKeys",
      layer,
      effect: { ref: "blur" },
      param: "ADBE Gaussian Blur 2-0001",
      keys: [
        {
          frame: 0,
          value: 0,
          ease: "custom",
          incoming: [{ speed: 9, influence: 40 }],
          outgoing: [{ speed: 0, influence: 40 }]
        },
        { frame: 10, value: 5, ease: "linear" }
      ]
    }
  ]);
  assert.equal(validatePlan(badFirst, context)?.code, "INVALID_VALUE");
});

test("compiled D27 plans are deterministic", () => {
  const context = planContext();
  for (const [name, plan] of Object.entries(transformControlPlans(context))) {
    const a = JSON.stringify(compilePlan(plan, context));
    const b = JSON.stringify(compilePlan(structuredClone(plan as EditPlan), planContext()));
    assert.equal(a, b, name);
  }
});
