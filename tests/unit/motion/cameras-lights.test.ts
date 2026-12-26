import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  OPTION_ALIASES,
  contextProblem,
  optionSpec,
  planOperations,
  planProblem,
  propertySpec,
  validateHostResult,
  validateToolResult,
  type BatchOperation,
  type HostBatch,
  type HostResult,
  type LightTypeName,
  type PlanContext,
  type PlanOperation,
  type PropertyState
} from "@motion-mcp/contracts";
import {
  ShownState,
  applyPlan,
  capturePlanContext,
  compilePlan,
  validatePlan,
  type CompRead
} from "@motion-mcp/core";
import { editPlan, planContext, threeDContext } from "../../fixtures/plans";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";
import { FakeAe } from "../../fake-ae/fake-ae";

const layer = { id: 431 };
const label = (operation: PlanOperation): string =>
  operation.op + ("property" in operation ? " " + String(operation.property) : "");

// A compiled batch operation field, read without narrowing the operation union.
const field = <T>(operation: unknown, name: string): T => (operation as Record<string, T>)[name]!;

// --- Context builders: inspected cameras and lights with their options ---

// Cameras and lights are spatial layers: Position, Anchor Point and Scale are
// [x, y, z] and the 3D rotations exist.
function spatialTransforms(state: PlanContext["layers"][number]): void {
  for (const property of state.properties)
    if (["ADBE Position", "ADBE Anchor Point", "ADBE Scale"].includes(property.path[1]!))
      property.value = [100, 100, 100] as never;
  for (const [name, value] of [
    ["ADBE Rotate X", 0],
    ["ADBE Rotate Y", 0],
    ["ADBE Orientation", [0, 0, 0]]
  ] as const)
    state.properties.push({
      path: ["ADBE Transform Group", name],
      value: value as never,
      keys: [],
      expressionEnabled: false,
      dimensionsSeparated: false,
      canVaryOverTime: true,
      rovingKeys: false
    });
}

// Every option of the kind at its default, as inspection lists them.
function optionStates(
  on: "camera" | "light",
  defaults: Record<string, number | string>
): PropertyState[] {
  return BATCH_CONTRACT.optionProperties
    .filter((spec) => spec.on === on)
    .map((spec) => ({
      path: [...spec.path],
      value: (defaults[spec.path[1]!] ?? (spec.dimensions === 1 ? 0 : [0, 0, 0])) as never,
      keys: [],
      expressionEnabled: false,
      dimensionsSeparated: false,
      canVaryOverTime: !("static" in spec && spec.static === true),
      rovingKeys: false
    }));
}

function cameraContext(oneNode: boolean): PlanContext {
  const context = planContext();
  const state = context.layers[0]!;
  Object.assign(state, {
    type: "camera",
    lightType: null,
    oneNode,
    threeD: false,
    effects: null,
    maskItems: null,
    textAnimators: null
  });
  spatialTransforms(state);
  const zoom = (context.comp.width * 50) / 36;
  state.properties.push(
    ...optionStates("camera", {
      "ADBE Camera Zoom": zoom,
      "ADBE Camera Depth of Field": 0,
      "ADBE Camera Focus Distance": zoom,
      "ADBE Camera Aperture": 0,
      "ADBE Camera Blur Level": 100,
      "ADBE Iris Shape": 1,
      "ADBE Iris Rotation": 0,
      "ADBE Iris Roundness": 0,
      "ADBE Iris Aspect Ratio": 1,
      "ADBE Iris Diffraction Fringe": 0,
      "ADBE Iris Highlight Gain": 0,
      "ADBE Iris Highlight Threshold": 1,
      "ADBE Iris Hightlight Saturation": 0
    })
  );
  return context;
}

function lightContext(
  type: LightTypeName,
  falloffValue = 1,
  falloffKeys: number[] = []
): PlanContext {
  const context = planContext();
  const state = context.layers[0]!;
  Object.assign(state, {
    type: "light",
    lightType: type,
    oneNode: null,
    threeD: false,
    effects: null,
    maskItems: null,
    textAnimators: null
  });
  spatialTransforms(state);
  const options = optionStates("light", {
    "ADBE Light Intensity": 100,
    "ADBE Light Color": "#FFFFFF",
    "ADBE Light Cone Angle": 90,
    "ADBE Light Cone Feather 2": 50,
    "ADBE Light Falloff Type": falloffValue,
    "ADBE Light Falloff Start": 500,
    "ADBE Light Falloff Distance": 500,
    "ADBE Casts Shadows": 0,
    "ADBE Light Shadow Darkness": 100,
    "ADBE Light Shadow Diffusion": 0
  });
  options.find((property) => property.path[1] === "ADBE Light Falloff Type")!.keys =
    falloffKeys.map((value) => ({ timeSeconds: 0, value }));
  state.properties.push(...options);
  return context;
}

// --- Surfaces: planProblem, validatePlan, compilePlan ---

function compileCode(operations: PlanOperation[], context: PlanContext): string | undefined {
  try {
    compilePlan(editPlan(context, operations), context);
    return undefined;
  } catch (error) {
    return (error as { detail?: { code?: string } }).detail?.code;
  }
}

// A refusal the plan validator itself raises (structure, values, eases).
function planRefusal(operation: PlanOperation, context: PlanContext, expected: string): void {
  const plan = editPlan(context, [operation]);
  const name = label(operation);
  assert.equal(planProblem(plan)?.code, expected, "planProblem " + name);
  assert.equal(validatePlan(plan, context)?.code, expected, "validatePlan " + name);
  assert.equal(compileCode([operation], context), expected, "compilePlan " + name);
}

// A refusal only the semantic validation against the inspection raises.
function semanticRefusal(
  operations: PlanOperation[],
  context: PlanContext,
  expected: string
): void {
  const plan = editPlan(context, operations);
  const name = operations.map(label).join(", ");
  assert.equal(planProblem(plan), undefined, "planProblem " + name);
  assert.equal(validatePlan(plan, context)?.code, expected, "validatePlan " + name);
  assert.equal(compileCode(operations, context), expected, "compilePlan " + name);
}

function accepted(operations: PlanOperation[], context: PlanContext) {
  const plan = editPlan(context, operations);
  const name = operations.map(label).join(", ");
  assert.equal(planProblem(plan), undefined, "planProblem " + name);
  assert.equal(validatePlan(plan, context), undefined, "validatePlan " + name);
  return compilePlan(plan, context);
}

// --- 1. Creation, color, eases, integer and static rules ---

test("createCamera and createLight validate and compile with defaults and full parameters", () => {
  const context = planContext();
  const defaults = accepted([{ op: "createCamera", ref: "cam" }], context);
  assert.deepEqual(defaults.batch.operations[0], {
    op: "createCamera",
    ref: "cam",
    name: "cam",
    position: null,
    pointOfInterest: null,
    zoom: null,
    oneNode: null
  });
  const full = accepted(
    [
      {
        op: "createCamera",
        ref: "cam",
        name: "Camera",
        position: [1, 2, -3],
        pointOfInterest: [4, 5, 0],
        zoom: 1000,
        oneNode: false
      }
    ],
    context
  );
  assert.deepEqual(full.batch.operations[0], {
    op: "createCamera",
    ref: "cam",
    name: "Camera",
    position: [1, 2, -3],
    pointOfInterest: [4, 5, 0],
    zoom: 1000,
    oneNode: false
  });
  const lightDefaults = accepted([{ op: "createLight", ref: "key", type: "spot" }], context);
  assert.deepEqual(lightDefaults.batch.operations[0], {
    op: "createLight",
    ref: "key",
    name: "key",
    type: "spot",
    position: null,
    pointOfInterest: null,
    intensity: null,
    color: null
  });
  const lightFull = accepted(
    [
      {
        op: "createLight",
        ref: "key",
        name: "Key",
        type: "parallel",
        position: [1, 2, 3],
        pointOfInterest: [4, 5, 0],
        intensity: 50,
        color: "#FF0000"
      }
    ],
    context
  );
  assert.deepEqual(lightFull.batch.operations[0], {
    op: "createLight",
    ref: "key",
    name: "Key",
    type: "parallel",
    position: [1, 2, 3],
    pointOfInterest: [4, 5, 0],
    intensity: 50,
    color: [1, 0, 0]
  });
  // Later operations in the same plan target the created refs.
  const edited = accepted(
    [
      { op: "createCamera", ref: "cam" },
      { op: "rename", layer: { ref: "cam" }, name: "Rig" },
      { op: "setProperty", layer: { ref: "cam" }, property: "zoom", value: 2000 }
    ],
    context
  );
  assert.equal(edited.batch.operations.length, 3);
  assert.deepEqual(field<string[]>(edited.batch.operations[2], "path"), OPTION_ALIASES.zoom);
});

test("creation refusals: one-node point of interest, ambient position, point point of interest, unknown type", () => {
  const context = planContext();
  planRefusal(
    { op: "createCamera", ref: "cam", oneNode: true, pointOfInterest: [960, 540, 0] },
    context,
    "INVALID_VALUE"
  );
  planRefusal(
    { op: "createLight", ref: "l", type: "ambient", position: [1, 2, 3] },
    context,
    "INVALID_VALUE"
  );
  planRefusal(
    { op: "createLight", ref: "l", type: "ambient", pointOfInterest: [1, 2, 0] },
    context,
    "INVALID_VALUE"
  );
  planRefusal(
    { op: "createLight", ref: "l", type: "point", pointOfInterest: [1, 2, 0] },
    context,
    "INVALID_VALUE"
  );
  planRefusal(
    { op: "createLight", ref: "l", type: "laser" } as unknown as PlanOperation,
    context,
    "INVALID_VALUE"
  );
  planRefusal(
    { op: "createLight", ref: "l", type: "environment" } as unknown as PlanOperation,
    context,
    "INVALID_VALUE"
  );
});

test("lightColor compiles #RRGGBB to [r, g, b]; strings are refused elsewhere", () => {
  const spot = lightContext("spot");
  const set = accepted(
    [{ op: "setProperty", layer, property: "lightColor", value: "#FF8000" }],
    spot
  );
  assert.deepEqual(field<number[]>(set.batch.operations[0], "value"), [1, 128 / 255, 0]);
  const keys = accepted(
    [
      {
        op: "setKeyframes",
        layer,
        property: "lightColor",
        keys: [
          { frame: 0, value: "#00FF00", ease: "linear" },
          { frame: 10, value: "#0000FF", ease: "linear" }
        ]
      }
    ],
    spot
  );
  assert.deepEqual(
    field<{ value: number[] }[]>(keys.batch.operations[0], "keys").map((key) => key.value),
    [
      [0, 1, 0],
      [0, 0, 1]
    ]
  );
  const camera = cameraContext(false);
  const flat = planContext();
  const threeD = threeDContext();
  for (const [operation, context] of [
    [{ op: "setProperty", layer, property: "zoom", value: "#FFFFFF" }, camera],
    [{ op: "setProperty", layer, property: "lightIntensity", value: "#FFFFFF" }, spot],
    [{ op: "setProperty", layer, property: "diffuse", value: "#FFFFFF" }, threeD],
    [{ op: "setProperty", layer, property: "opacity", value: "#FFFFFF" }, flat],
    [{ op: "setProperty", layer, property: "lightColor", value: 5 }, spot],
    [{ op: "setProperty", layer, property: "lightColor", value: "red" }, spot],
    [
      {
        op: "setKeyframes",
        layer,
        property: "zoom",
        keys: [{ frame: 0, value: "#FF8000", ease: "linear" }]
      },
      camera
    ]
  ] as [PlanOperation, PlanContext][])
    planRefusal(operation, context, "INVALID_VALUE");
});

test("hold-only options compile an omitted ease to hold and refuse every other ease", () => {
  const camera = cameraContext(false);
  const spot = lightContext("spot");
  for (const [property, context, values] of [
    ["depthOfField", camera, [1, 0]],
    ["irisShape", camera, [2, 1]],
    ["lightFalloff", spot, [2, 1]]
  ] as const) {
    const compiled = accepted(
      [
        {
          op: "setKeyframes",
          layer,
          property,
          keys: [
            { frame: 0, value: values[0] },
            { frame: 10, value: values[1] }
          ]
        }
      ],
      context
    );
    assert.deepEqual(
      field<{ interpolation: string }[]>(compiled.batch.operations[0], "keys").map(
        (key) => key.interpolation
      ),
      ["hold", "hold"],
      property
    );
    // An explicit hold ease is accepted too.
    accepted(
      [
        {
          op: "setKeyframes",
          layer,
          property,
          keys: [{ frame: 0, value: 1, ease: "hold" }]
        }
      ],
      context
    );
    for (const ease of ["linear", "ease", "easeIn", "easeOut"] as const)
      planRefusal(
        {
          op: "setKeyframes",
          layer,
          property,
          keys: [{ frame: 0, value: 1, ease }]
        },
        context,
        "INVALID_VALUE"
      );
    planRefusal(
      { op: "setKeyEase", layer, property, frames: [0], ease: "linear" },
      context,
      "INVALID_VALUE"
    );
  }
  // An omitted ease compiles to hold on setKeyEase as well.
  const keyed = cameraContext(false);
  keyed.layers[0]!.properties.find(
    (property) => property.path[1] === "ADBE Camera Depth of Field"
  )!.keys = [{ timeSeconds: 0, value: 0 }];
  const eased = accepted(
    [{ op: "setKeyEase", layer, property: "depthOfField", frames: [0] }],
    keyed
  );
  assert.deepEqual(field<unknown>(eased.batch.operations[0], "ease"), {
    interpolation: "hold"
  });
  // Every other property needs an explicit ease.
  for (const [operation, context] of [
    [{ op: "setKeyframes", layer, property: "zoom", keys: [{ frame: 0, value: 100 }] }, camera],
    [
      {
        op: "setKeyframes",
        layer,
        property: "focusDistance",
        keys: [{ frame: 0, value: 100 }]
      },
      camera
    ],
    [
      {
        op: "setKeyframes",
        layer,
        property: "lightIntensity",
        keys: [{ frame: 0, value: 100 }]
      },
      spot
    ],
    [
      { op: "setKeyframes", layer, property: "position", keys: [{ frame: 0, value: [1, 2] }] },
      planContext()
    ]
  ] as [PlanOperation, PlanContext][])
    planRefusal(operation, context, "INVALID_VALUE");
});

test("integer options refuse fractional values", () => {
  const camera = cameraContext(false);
  const spot = lightContext("spot");
  const threeD = threeDContext();
  for (const [operation, context] of [
    [{ op: "setProperty", layer, property: "depthOfField", value: 0.5 }, camera],
    [{ op: "setProperty", layer, property: "irisShape", value: 2.5 }, camera],
    [{ op: "setProperty", layer, property: "lightFalloff", value: 1.5 }, spot],
    [{ op: "setProperty", layer, property: "lightCastsShadows", value: 0.5 }, spot],
    [{ op: "setProperty", layer, property: "castsShadows", value: 0.5 }, threeD],
    [{ op: "setProperty", layer, property: "acceptsLights", value: 0.5 }, threeD],
    [
      {
        op: "setKeyframes",
        layer,
        property: "depthOfField",
        keys: [{ frame: 0, value: 0.5 }]
      },
      camera
    ],
    [
      {
        op: "setKeyframes",
        layer,
        property: "irisShape",
        keys: [{ frame: 0, value: 2.5 }]
      },
      camera
    ]
  ] as [PlanOperation, PlanContext][])
    planRefusal(operation, context, "INVALID_VALUE");
});

test("static options refuse keys, key ease and expressions", () => {
  const spot = lightContext("spot");
  const threeD = threeDContext();
  for (const [property, context] of [
    ["lightCastsShadows", spot],
    ["castsShadows", threeD],
    ["acceptsShadows", threeD],
    ["acceptsLights", threeD]
  ] as const) {
    planRefusal(
      {
        op: "setKeyframes",
        layer,
        property,
        keys: [{ frame: 0, value: 1, ease: "hold" }]
      },
      context,
      "UNSUPPORTED"
    );
    planRefusal({ op: "removeKeyframes", layer, property, frames: [0] }, context, "UNSUPPORTED");
    planRefusal(
      { op: "setKeyEase", layer, property, frames: [0], ease: "hold" },
      context,
      "UNSUPPORTED"
    );
    planRefusal({ op: "setExpression", layer, property, expression: "1" }, context, "UNSUPPORTED");
    // The static value itself is accepted.
    accepted([{ op: "setProperty", layer, property, value: 1 }], context);
  }
});

// --- 2. Wrong kind, light-type visibility and the falloff rule ---

test("options refuse the wrong layer kind", () => {
  const camera = cameraContext(false);
  const spot = lightContext("spot");
  const flat = planContext();
  const threeD = threeDContext();
  semanticRefusal(
    [{ op: "setProperty", layer, property: "zoom", value: 2000 }],
    spot,
    "UNSUPPORTED"
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "lightIntensity", value: 50 }],
    flat,
    "UNSUPPORTED"
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "lightIntensity", value: 50 }],
    camera,
    "UNSUPPORTED"
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "zoom", value: 2000 }],
    flat,
    "UNSUPPORTED"
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "diffuse", value: 60 }],
    camera,
    "UNSUPPORTED"
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "diffuse", value: 60 }],
    spot,
    "UNSUPPORTED"
  );
  // Material options need a 3D layer, respected within the same plan.
  semanticRefusal(
    [{ op: "setProperty", layer, property: "diffuse", value: 60 }],
    flat,
    "UNSUPPORTED"
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "castsShadows", value: 1 }],
    flat,
    "UNSUPPORTED"
  );
  accepted(
    [
      { op: "setLayerSwitches", layer, switches: { threeD: true } },
      { op: "setProperty", layer, property: "diffuse", value: 60 },
      { op: "setProperty", layer, property: "castsShadows", value: 1 }
    ],
    flat
  );
  accepted([{ op: "setProperty", layer, property: "diffuse", value: 60 }], threeD);
});

test("light types hide their options", () => {
  for (const type of ["parallel", "point", "ambient"] as const) {
    const context = lightContext(type);
    semanticRefusal(
      [{ op: "setProperty", layer, property: "coneAngle", value: 45 }],
      context,
      "UNSUPPORTED"
    );
    semanticRefusal(
      [{ op: "setProperty", layer, property: "coneFeather", value: 50 }],
      context,
      "UNSUPPORTED"
    );
  }
  const ambient = lightContext("ambient");
  for (const property of [
    "lightFalloff",
    "falloffRadius",
    "falloffDistance",
    "lightCastsShadows",
    "shadowDarkness",
    "shadowDiffusion"
  ] as const)
    semanticRefusal([{ op: "setProperty", layer, property, value: 1 }], ambient, "UNSUPPORTED");
  const parallel = lightContext("parallel");
  semanticRefusal(
    [{ op: "setProperty", layer, property: "shadowDiffusion", value: 10 }],
    parallel,
    "UNSUPPORTED"
  );
  // What the type shows is accepted.
  const spot = lightContext("spot");
  accepted([{ op: "setProperty", layer, property: "coneAngle", value: 45 }], spot);
  accepted([{ op: "setProperty", layer, property: "coneFeather", value: 50 }], spot);
  accepted([{ op: "setProperty", layer, property: "shadowDiffusion", value: 10 }], spot);
  accepted(
    [{ op: "setProperty", layer, property: "shadowDiffusion", value: 10 }],
    lightContext("point")
  );
  accepted([{ op: "setProperty", layer, property: "lightFalloff", value: 2 }], parallel);
});

test("falloff options need Falloff above 1, respecting same-plan writes", () => {
  const spot = lightContext("spot");
  // Falloff None hides them.
  semanticRefusal(
    [{ op: "setProperty", layer, property: "falloffRadius", value: 100 }],
    spot,
    "INVALID_VALUE"
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "falloffDistance", value: 100 }],
    spot,
    "INVALID_VALUE"
  );
  // An inspected value above 1 shows them.
  accepted(
    [{ op: "setProperty", layer, property: "falloffRadius", value: 100 }],
    lightContext("spot", 2)
  );
  // A keyed falloff counts when any key is above 1.
  accepted(
    [{ op: "setProperty", layer, property: "falloffRadius", value: 100 }],
    lightContext("spot", 1, [2])
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "falloffRadius", value: 100 }],
    lightContext("spot", 1, [1]),
    "INVALID_VALUE"
  );
  // Same-plan writes count.
  accepted(
    [
      { op: "setProperty", layer, property: "lightFalloff", value: 2 },
      { op: "setProperty", layer, property: "falloffRadius", value: 100 }
    ],
    spot
  );
  accepted(
    [
      { op: "setKeyframes", layer, property: "lightFalloff", keys: [{ frame: 0, value: 2 }] },
      { op: "setProperty", layer, property: "falloffDistance", value: 100 }
    ],
    spot
  );
  // After removeKeyframes the value AE keeps is unmodelled: refused until a
  // new lightFalloff write.
  const keyed = lightContext("spot", 2, [2]);
  semanticRefusal(
    [
      { op: "removeKeyframes", layer, property: "lightFalloff", frames: [0] },
      { op: "setProperty", layer, property: "falloffRadius", value: 100 }
    ],
    keyed,
    "INVALID_VALUE"
  );
  accepted(
    [
      { op: "removeKeyframes", layer, property: "lightFalloff", frames: [0] },
      { op: "setProperty", layer, property: "lightFalloff", value: 2 },
      { op: "setProperty", layer, property: "falloffRadius", value: 100 }
    ],
    keyed
  );
  // Created lights start at Falloff None.
  const created = planContext();
  semanticRefusal(
    [
      { op: "createLight", ref: "l", type: "spot" },
      { op: "setProperty", layer: { ref: "l" }, property: "falloffRadius", value: 100 }
    ],
    created,
    "INVALID_VALUE"
  );
  accepted(
    [
      { op: "createLight", ref: "l", type: "spot" },
      { op: "setProperty", layer: { ref: "l" }, property: "lightFalloff", value: 2 },
      { op: "setProperty", layer: { ref: "l" }, property: "falloffRadius", value: 100 }
    ],
    created
  );
});

// --- 3. Hidden transforms ---

test("transforms hidden by light type or one-node refuse, inspected and created", () => {
  // Inspected layers.
  semanticRefusal(
    [{ op: "setProperty", layer, property: "anchorPoint", value: [1, 2, 0] }],
    cameraContext(true),
    "UNSUPPORTED"
  );
  accepted(
    [{ op: "setProperty", layer, property: "anchorPoint", value: [1, 2, 0] }],
    cameraContext(false)
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "rotationX", value: 10 }],
    lightContext("parallel"),
    "UNSUPPORTED"
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "orientation", value: [1, 2, 3] }],
    lightContext("parallel"),
    "UNSUPPORTED"
  );
  accepted([{ op: "setProperty", layer, property: "rotationX", value: 10 }], lightContext("spot"));
  semanticRefusal(
    [{ op: "setProperty", layer, property: "anchorPoint", value: [1, 2, 0] }],
    lightContext("point"),
    "UNSUPPORTED"
  );
  semanticRefusal(
    [{ op: "setProperty", layer, property: "position", value: [1, 2, 3] }],
    lightContext("ambient"),
    "UNSUPPORTED"
  );
  accepted(
    [{ op: "setProperty", layer, property: "position", value: [1, 2, 3] }],
    lightContext("spot")
  );
  // Created refs.
  const created = planContext();
  semanticRefusal(
    [
      { op: "createCamera", ref: "cam", oneNode: true },
      { op: "setProperty", layer: { ref: "cam" }, property: "anchorPoint", value: [1, 2, 0] }
    ],
    created,
    "UNSUPPORTED"
  );
  accepted(
    [
      { op: "createCamera", ref: "cam" },
      { op: "setProperty", layer: { ref: "cam" }, property: "anchorPoint", value: [1, 2, 0] }
    ],
    created
  );
  semanticRefusal(
    [
      { op: "createLight", ref: "l", type: "parallel" },
      { op: "setProperty", layer: { ref: "l" }, property: "rotationX", value: 10 }
    ],
    created,
    "UNSUPPORTED"
  );
  semanticRefusal(
    [
      { op: "createLight", ref: "l", type: "point" },
      { op: "setProperty", layer: { ref: "l" }, property: "anchorPoint", value: [1, 2, 0] }
    ],
    created,
    "UNSUPPORTED"
  );
  semanticRefusal(
    [
      { op: "createLight", ref: "l", type: "ambient" },
      { op: "setProperty", layer: { ref: "l" }, property: "position", value: [1, 2, 3] }
    ],
    created,
    "UNSUPPORTED"
  );
  accepted(
    [
      { op: "createLight", ref: "l", type: "spot" },
      { op: "setProperty", layer: { ref: "l" }, property: "position", value: [1, 2, 3] }
    ],
    created
  );
  // A duplicate of a created light or camera keeps its hidden transforms.
  semanticRefusal(
    [
      { op: "createLight", ref: "l", type: "parallel" },
      { op: "duplicate", layer: { ref: "l" }, ref: "copy" },
      { op: "setProperty", layer: { ref: "copy" }, property: "rotationX", value: 10 }
    ],
    created,
    "UNSUPPORTED"
  );
  semanticRefusal(
    [
      { op: "createCamera", ref: "cam", oneNode: true },
      { op: "duplicate", layer: { ref: "cam" }, ref: "copy" },
      { op: "setProperty", layer: { ref: "copy" }, property: "anchorPoint", value: [1, 2, 0] }
    ],
    created,
    "UNSUPPORTED"
  );
  accepted(
    [
      { op: "createLight", ref: "l", type: "spot" },
      { op: "duplicate", layer: { ref: "l" }, ref: "copy" },
      { op: "setProperty", layer: { ref: "copy" }, property: "coneAngle", value: 45 }
    ],
    created
  );
});

// --- 4. AV-only operations on created refs ---

test("AV-only operations refuse a created camera or light ref", () => {
  const context = planContext();
  for (const create of [
    { op: "createCamera", ref: "x" },
    { op: "createLight", ref: "x", type: "spot" }
  ] as PlanOperation[])
    for (const operation of [
      { op: "setBlendMode", layer: { ref: "x" }, mode: "screen" },
      { op: "addEffect", layer: { ref: "x" }, effect: "ADBE Gaussian Blur 2" },
      { op: "setLayerSwitches", layer: { ref: "x" }, switches: { motionBlur: true } },
      {
        op: "copyAnimation",
        from: { ref: "x" },
        to: [{ id: 431 }],
        properties: ["position"]
      },
      { op: "setProperty", layer: { ref: "x" }, property: "opacity", value: 50 },
      { op: "centerAnchor", layer: { ref: "x" } }
    ] as PlanOperation[])
      semanticRefusal([create, operation], context, "UNSUPPORTED");
});

function threeDContextWithSecond(): PlanContext {
  const context = threeDContext();
  const second = structuredClone(context.layers[0]!);
  second.id = 432;
  context.layers.push(second);
  context.comp.layerCount = 2;
  return context;
}

test("copyAnimation refuses option paths", () => {
  const context = planContext();
  const second = structuredClone(context.layers[0]!);
  second.id = 432;
  context.layers.push(second);
  context.comp.layerCount = 2;
  for (const property of ["zoom", "lightCastsShadows", "castsShadows", "diffuse"] as const)
    planRefusal(
      {
        op: "copyAnimation",
        from: { id: 431 },
        to: [{ id: 432 }],
        properties: [property]
      },
      property === "castsShadows" || property === "diffuse" ? threeDContextWithSecond() : context,
      "UNSUPPORTED"
    );
  accepted(
    [{ op: "copyAnimation", from: { id: 431 }, to: [{ id: 432 }], properties: ["position"] }],
    context
  );
});

// --- 5. ES3 host preflight parity ---

// The native stub predates cameras and lights: give it the enums and the
// creation entry points the host checks for. Refused batches never call them.
const HOST_SETUP =
  "var LightType={PARALLEL:4412,SPOT:4413,POINT:4414,AMBIENT:4415,ENVIRONMENT:4416};" +
  "AutoOrientType.CAMERA_OR_POINT_OF_INTEREST=4214;" +
  "comp.layers.addCamera=function(name,center){return makeLayer('camera');};" +
  "comp.layers.addLight=function(name,center){return makeLayer('light');};";
const SPOT_LIGHT =
  "Object.setPrototypeOf(user,LightLayer.prototype);user.lightType=LightType.SPOT;";
const POINT_LIGHT =
  "Object.setPrototypeOf(user,LightLayer.prototype);user.lightType=LightType.POINT;";
const PARALLEL_LIGHT =
  "Object.setPrototypeOf(user,LightLayer.prototype);user.lightType=LightType.PARALLEL;";
const AMBIENT_LIGHT =
  "Object.setPrototypeOf(user,LightLayer.prototype);user.lightType=LightType.AMBIENT;";
const ONE_NODE_CAMERA = "Object.setPrototypeOf(user,CameraLayer.prototype);";
const TWO_NODE_CAMERA =
  "Object.setPrototypeOf(user,CameraLayer.prototype);user.autoOrient=AutoOrientType.CAMERA_OR_POINT_OF_INTEREST;";
const THREE_D_AV = "user.threeDLayer=true;";

function hostFixture() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const evaluate = <T>(source: string): T => runInContext(source, context) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "req", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  function apply(operations: PlanOperation[]): HostResult {
    const inspected = call("inspectComp");
    assert.equal(inspected.status, "ok");
    const batch: HostBatch = {
      schemaVersion: 1,
      taskId: "test",
      summary: "Cameras and lights",
      compId: 12,
      expectRevision: inspected.revision!,
      operations: planOperations(editPlan(planContext(), operations)) as BatchOperation[]
    };
    return call("applyBatch", { batch });
  }
  function events(): string[] {
    return JSON.parse(evaluate<string>("JSON.stringify(events)")) as string[];
  }
  evaluate(HOST_SETUP);
  return { evaluate, apply, events };
}

const createCamera = (extra: Record<string, unknown> = {}): PlanOperation =>
  ({ op: "createCamera", ref: "cam", ...extra }) as PlanOperation;
const createLight = (type: string, ref = "l"): PlanOperation =>
  ({ op: "createLight", ref, type }) as PlanOperation;
const setOn = (target: object, property: string, value: unknown): PlanOperation =>
  ({ op: "setProperty", layer: target, property, value }) as PlanOperation;

for (const [name, setup, operations, expected, index] of [
  [
    "one-node camera with a point of interest",
    "",
    [createCamera({ oneNode: true, pointOfInterest: [960, 540, 0] })],
    "INVALID_VALUE",
    0
  ],
  [
    "ambient light with a position",
    "",
    [{ op: "createLight", ref: "l", type: "ambient", position: [1, 2, 3] } as PlanOperation],
    "INVALID_VALUE",
    0
  ],
  [
    "point light with a point of interest",
    "",
    [{ op: "createLight", ref: "l", type: "point", pointOfInterest: [1, 2, 0] } as PlanOperation],
    "INVALID_VALUE",
    0
  ],
  [
    "unknown light type",
    "",
    [{ op: "createLight", ref: "l", type: "laser" } as unknown as PlanOperation],
    "INVALID_VALUE",
    0
  ],
  ["camera option on a light", SPOT_LIGHT, [setOn({ id: 431 }, "zoom", 2000)], "UNSUPPORTED", 0],
  ["light option on an AV layer", "", [setOn({ id: 431 }, "lightIntensity", 50)], "UNSUPPORTED", 0],
  [
    "material option on a camera",
    TWO_NODE_CAMERA,
    [setOn({ id: 431 }, "diffuse", 60)],
    "UNSUPPORTED",
    0
  ],
  ["material option on a 2D layer", "", [setOn({ id: 431 }, "diffuse", 60)], "UNSUPPORTED", 0],
  [
    "cone angle on a point light",
    POINT_LIGHT,
    [setOn({ id: 431 }, "coneAngle", 45)],
    "UNSUPPORTED",
    0
  ],
  [
    "falloff radius while falloff is none",
    SPOT_LIGHT,
    [setOn({ id: 431 }, "falloffRadius", 100)],
    "INVALID_VALUE",
    0
  ],
  [
    "anchor point on a one-node camera",
    ONE_NODE_CAMERA,
    [setOn({ id: 431 }, "anchorPoint", [1, 2, 0])],
    "UNSUPPORTED",
    0
  ],
  [
    "rotation on a parallel light",
    PARALLEL_LIGHT,
    [setOn({ id: 431 }, "rotationX", 10)],
    "UNSUPPORTED",
    0
  ],
  [
    "anchor point on a point light",
    POINT_LIGHT,
    [setOn({ id: 431 }, "anchorPoint", [1, 2, 0])],
    "UNSUPPORTED",
    0
  ],
  [
    "position on an ambient light",
    AMBIENT_LIGHT,
    [setOn({ id: 431 }, "position", [1, 2, 3])],
    "UNSUPPORTED",
    0
  ],
  [
    "keys on a static light option",
    SPOT_LIGHT,
    [
      {
        op: "setKeyframes",
        layer: { id: 431 },
        property: "lightCastsShadows",
        keys: [{ frame: 0, value: 1, ease: "hold" }]
      } as PlanOperation
    ],
    "UNSUPPORTED",
    0
  ],
  [
    "expression on a static light option",
    SPOT_LIGHT,
    [
      {
        op: "setExpression",
        layer: { id: 431 },
        property: "lightCastsShadows",
        expression: "1"
      } as PlanOperation
    ],
    "UNSUPPORTED",
    0
  ],
  [
    "fractional value on an integer option",
    SPOT_LIGHT,
    [setOn({ id: 431 }, "lightCastsShadows", 0.5)],
    "INVALID_VALUE",
    0
  ],
  [
    "linear ease on a hold-only option",
    SPOT_LIGHT,
    [
      {
        op: "setKeyframes",
        layer: { id: 431 },
        property: "lightFalloff",
        keys: [{ frame: 0, value: 2, ease: "linear" }]
      } as PlanOperation
    ],
    "INVALID_VALUE",
    0
  ],
  [
    "keys on a static material option",
    THREE_D_AV,
    [
      {
        op: "setKeyframes",
        layer: { id: 431 },
        property: "castsShadows",
        keys: [{ frame: 0, value: 1, ease: "hold" }]
      } as PlanOperation
    ],
    "UNSUPPORTED",
    0
  ],
  [
    "anchor point on a created one-node camera",
    "",
    [createCamera({ oneNode: true }), setOn({ ref: "cam" }, "anchorPoint", [1, 2, 0])],
    "UNSUPPORTED",
    1
  ],
  [
    "rotation on a created parallel light",
    "",
    [createLight("parallel"), setOn({ ref: "l" }, "rotationX", 10)],
    "UNSUPPORTED",
    1
  ],
  [
    "anchor point on a created point light",
    "",
    [createLight("point"), setOn({ ref: "l" }, "anchorPoint", [1, 2, 0])],
    "UNSUPPORTED",
    1
  ],
  [
    "position on a created ambient light",
    "",
    [createLight("ambient"), setOn({ ref: "l" }, "position", [1, 2, 3])],
    "UNSUPPORTED",
    1
  ],
  [
    "falloff radius on a created light with falloff none",
    "",
    [createLight("spot"), setOn({ ref: "l" }, "falloffRadius", 100)],
    "INVALID_VALUE",
    1
  ],
  [
    "cone angle on a created point light",
    "",
    [createLight("point"), setOn({ ref: "l" }, "coneAngle", 45)],
    "UNSUPPORTED",
    1
  ],
  [
    "blend mode on a created camera ref",
    "",
    [
      createCamera(),
      { op: "setBlendMode", layer: { ref: "cam" }, mode: "screen" } as PlanOperation
    ],
    "UNSUPPORTED",
    1
  ],
  [
    "effect on a created camera ref",
    "",
    [
      createCamera(),
      { op: "addEffect", layer: { ref: "cam" }, effect: "ADBE Gaussian Blur 2" } as PlanOperation
    ],
    "UNSUPPORTED",
    1
  ],
  [
    "motion blur switch on a created camera ref",
    "",
    [
      createCamera(),
      {
        op: "setLayerSwitches",
        layer: { ref: "cam" },
        switches: { motionBlur: true }
      } as PlanOperation
    ],
    "UNSUPPORTED",
    1
  ],
  [
    "rotation on a duplicate of a created parallel light",
    "",
    [
      createLight("parallel"),
      { op: "duplicate", layer: { ref: "l" }, ref: "copy" } as PlanOperation,
      setOn({ ref: "copy" }, "rotationX", 10)
    ],
    "UNSUPPORTED",
    2
  ],
  [
    "anchor point on a duplicate of a created one-node camera",
    "",
    [
      createCamera({ oneNode: true }),
      { op: "duplicate", layer: { ref: "cam" }, ref: "copy" } as PlanOperation,
      setOn({ ref: "copy" }, "anchorPoint", [1, 2, 0])
    ],
    "UNSUPPORTED",
    2
  ],
  [
    "falloff radius after removing the falloff keys of a created light",
    "",
    [
      createLight("spot"),
      {
        op: "setKeyframes",
        layer: { ref: "l" },
        property: "lightFalloff",
        keys: [{ frame: 0, value: 2 }]
      } as PlanOperation,
      {
        op: "removeKeyframes",
        layer: { ref: "l" },
        property: "lightFalloff",
        frames: [0]
      } as PlanOperation,
      setOn({ ref: "l" }, "falloffRadius", 100)
    ],
    "INVALID_VALUE",
    3
  ]
] as [string, string, PlanOperation[], string, number][])
  test("host preflight refuses " + name + " before any write", () => {
    const f = hostFixture();
    if (setup) f.evaluate(setup);
    const result = f.apply(operations);
    assert.equal(result.status, "error", name);
    assert.equal(result.error?.code, expected, name);
    assert.equal(result.error?.operationIndex, index, name);
    assert.equal(result.error?.partialChanges, false, name);
    assert.deepEqual(f.events(), [], name);
    assert.equal(f.evaluate("allLayers.length"), 1, name);
  });

// Known host gap, named in the task report: the host preflight does not
// recognize a same-plan created camera or light as the copyAnimation source
// (batch.jsx resolveCopySource reads no native layer for a created ref), so
// the refusal the core raises never fires and the apply fails after opening
// the undo group. This test goes green when the host refuses like the core.
test("host preflight refuses copyAnimation from a created camera ref", () => {
  const f = hostFixture();
  const result = f.apply([
    createCamera(),
    {
      op: "copyAnimation",
      from: { ref: "cam" },
      to: [{ id: 431 }],
      properties: ["position"]
    } as PlanOperation
  ]);
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(result.error?.operationIndex, 1);
  assert.deepEqual(f.events(), []);
});

// --- 6. Fake-AE apply and inspection ---

async function applyOk(ae: FakeAe, id: string, operations: PlanOperation[]) {
  const context = await capturePlanContext(ae, 12);
  const plan = editPlan(context, operations);
  assert.equal(validatePlan(plan, context), undefined, id);
  const result = await applyPlan(ae, plan, context, { requestId: id });
  assert.ok(validateToolResult(result));
  assert.equal(result.status, "ok", result.error?.message);
  return result;
}

test("fake AE applies created cameras and lights and inspects them back", async () => {
  const ae = new FakeAe();
  const result = await applyOk(ae, "cameras_lights", [
    { op: "createCamera", ref: "cam" },
    { op: "createCamera", ref: "cam1", oneNode: true, zoom: 1000 },
    { op: "createLight", ref: "key", type: "spot", color: "#FF8000", intensity: 80 },
    { op: "createLight", ref: "fill", type: "ambient" },
    { op: "setProperty", layer: { ref: "cam" }, property: "zoom", value: 2000 },
    {
      op: "setKeyframes",
      layer: { ref: "key" },
      property: "lightColor",
      keys: [{ frame: 0, value: "#00FF00", ease: "linear" }]
    },
    { op: "setProperty", layer: { ref: "key" }, property: "lightFalloff", value: 2 },
    { op: "setProperty", layer: { ref: "key" }, property: "falloffRadius", value: 300 }
  ]);
  assert.equal(result.createdLayerIds.length, 4);
  const after = await capturePlanContext(ae, 12);
  assert.equal(contextProblem(after), undefined);
  const byId = new Map(after.layers.map((entry) => [entry.id, entry]));
  const options = (id: number, group: string) =>
    byId
      .get(id)!
      .properties.filter((property) => property.path[0] === group)
      .map((property) => [property.path[1], property.value, property.keys.length]);
  const [cam, cam1, key, fill] = result.createdLayerIds as [number, number, number, number];
  // Default camera: zoom written at creation, focus distance follows it.
  assert.equal(byId.get(cam)!.type, "camera");
  assert.equal(byId.get(cam)!.oneNode, false);
  assert.equal(byId.get(cam)!.lightType, null);
  const zoom = (1920 * 50) / 36;
  assert.deepEqual(options(cam, "ADBE Camera Options Group"), [
    ["ADBE Camera Zoom", 2000, 0],
    ["ADBE Camera Depth of Field", 0, 0],
    ["ADBE Camera Focus Distance", zoom, 0],
    ["ADBE Camera Aperture", 0, 0],
    ["ADBE Camera Blur Level", 100, 0],
    ["ADBE Iris Shape", 1, 0],
    ["ADBE Iris Rotation", 0, 0],
    ["ADBE Iris Roundness", 0, 0],
    ["ADBE Iris Aspect Ratio", 1, 0],
    ["ADBE Iris Diffraction Fringe", 0, 0],
    ["ADBE Iris Highlight Gain", 0, 0],
    ["ADBE Iris Highlight Threshold", 1, 0],
    ["ADBE Iris Hightlight Saturation", 0, 0]
  ]);
  assert.deepEqual(
    byId.get(cam)!.properties.find((property) => property.path[1] === "ADBE Position")!.value,
    [960, 540, -zoom]
  );
  assert.deepEqual(
    byId.get(cam)!.properties.find((property) => property.path[1] === "ADBE Anchor Point")!.value,
    [960, 540, 0]
  );
  // One-node camera with an explicit zoom.
  assert.equal(byId.get(cam1)!.oneNode, true);
  assert.deepEqual(options(cam1, "ADBE Camera Options Group")[0], ["ADBE Camera Zoom", 1000, 0]);
  assert.deepEqual(options(cam1, "ADBE Camera Options Group")[2], [
    "ADBE Camera Focus Distance",
    1000,
    0
  ]);
  // Spot light: color inspects as #RRGGBB, keys included; falloff options show.
  assert.equal(byId.get(key)!.type, "light");
  assert.equal(byId.get(key)!.lightType, "spot");
  assert.equal(byId.get(key)!.oneNode, null);
  const keyOptions = options(key, "ADBE Light Options Group");
  assert.deepEqual(keyOptions[0], ["ADBE Light Intensity", 80, 0]);
  assert.deepEqual(keyOptions[1], ["ADBE Light Color", "#FF8000", 1]);
  assert.deepEqual(
    byId.get(key)!.properties.find((property) => property.path[1] === "ADBE Light Color")!.keys[0]!
      .value,
    "#00FF00"
  );
  assert.deepEqual(keyOptions[4], ["ADBE Light Falloff Type", 2, 0]);
  assert.deepEqual(keyOptions[5], ["ADBE Light Falloff Start", 300, 0]);
  // Ambient light: only intensity and color matter, the rest is hidden.
  assert.equal(byId.get(fill)!.lightType, "ambient");
  assert.deepEqual(options(fill, "ADBE Light Options Group"), [
    ["ADBE Light Intensity", 100, 0],
    ["ADBE Light Color", "#FFFFFF", 0]
  ]);
});

test("fake AE lists material options only when they differ from the default", async () => {
  const ae = new FakeAe();
  const card = ae.addLayer("shape", "Card");
  ae.edit(card, (entry) => {
    entry.threeD = true;
  });
  await applyOk(ae, "material", [
    { op: "setProperty", layer: { id: card.id }, property: "diffuse", value: 60 },
    { op: "setProperty", layer: { id: card.id }, property: "ambient", value: 100 },
    { op: "setProperty", layer: { id: card.id }, property: "castsShadows", value: 1 }
  ]);
  const after = await capturePlanContext(ae, 12);
  assert.equal(contextProblem(after), undefined);
  const inspected = after.layers.find((entry) => entry.id === card.id)!;
  const listed = inspected.properties
    .filter((property) => property.path[0] === "ADBE Material Options Group")
    .map((property) => property.path[1] + "=" + String(property.value))
    .sort();
  assert.deepEqual(listed, ["ADBE Casts Shadows=1", "ADBE Diffuse Coefficient=60"]);
});

test("fake AE apply refuses what the core refuses, with the same code", async () => {
  const ae = new FakeAe();
  const context = await capturePlanContext(ae, 12);
  const refused = async (id: string, operations: PlanOperation[]) => {
    const result = await applyPlan(ae, editPlan(context, operations), context, { requestId: id });
    assert.equal(result.status, "error", id);
    return result.error!;
  };
  assert.equal(
    (
      await refused("point_cone", [
        { op: "createLight", ref: "l", type: "point" },
        { op: "setProperty", layer: { ref: "l" }, property: "coneAngle", value: 45 }
      ])
    ).code,
    "UNSUPPORTED"
  );
  assert.equal(
    (
      await refused("falloff_none", [
        { op: "createLight", ref: "l", type: "spot" },
        { op: "setProperty", layer: { ref: "l" }, property: "falloffRadius", value: 100 }
      ])
    ).code,
    "INVALID_VALUE"
  );
  assert.equal(
    (
      await refused("one_node_anchor", [
        { op: "createCamera", ref: "cam", oneNode: true },
        { op: "setProperty", layer: { ref: "cam" }, property: "anchorPoint", value: [1, 2, 0] }
      ])
    ).code,
    "UNSUPPORTED"
  );
  assert.equal(
    (
      await refused("removed_falloff", [
        { op: "createLight", ref: "l", type: "spot" },
        {
          op: "setKeyframes",
          layer: { ref: "l" },
          property: "lightFalloff",
          keys: [{ frame: 0, value: 2 }]
        },
        { op: "removeKeyframes", layer: { ref: "l" }, property: "lightFalloff", frames: [0] },
        { op: "setProperty", layer: { ref: "l" }, property: "falloffRadius", value: 100 }
      ])
    ).code,
    "INVALID_VALUE"
  );
  // Same-plan falloff writes show the falloff options (fake-AE preflight
  // parity with the core and the host).
  await applyOk(ae, "falloff_written", [
    { op: "createLight", ref: "l", type: "spot" },
    { op: "setProperty", layer: { ref: "l" }, property: "lightFalloff", value: 2 },
    { op: "setProperty", layer: { ref: "l" }, property: "falloffRadius", value: 300 }
  ]);
});

test("inspection rejects a light without lightType and a camera without oneNode", () => {
  const light = planContext();
  Object.assign(light.layers[0]!, { type: "light", lightType: null, oneNode: null });
  assert.equal(contextProblem(light)?.code, "PROTOCOL_MISMATCH");
  const camera = planContext();
  Object.assign(camera.layers[0]!, { type: "camera", lightType: null, oneNode: null });
  assert.equal(contextProblem(camera)?.code, "PROTOCOL_MISMATCH");
  // Environment lights inspect (they just cannot be created).
  const environment = lightContext("environment");
  assert.equal(contextProblem(environment), undefined);
});

// --- 7. ShownState notices option, lightType and oneNode changes ---

const shownLayer = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  index: 1,
  name: "Layer " + id,
  selected: false,
  parentId: null,
  trackMatte: null,
  startTime: 0,
  properties: [
    {
      path: ["ADBE Light Options Group", "ADBE Light Intensity"],
      value: 100,
      keys: [],
      expressionEnabled: false
    }
  ],
  ...extra
});
const shownComp = { id: 12, name: "Main", width: 1920, timeSeconds: 0, layerCount: 2 };
function shownRead(serial: number, layers: ReturnType<typeof shownLayer>[]): CompRead {
  return {
    hostSessionId: "h1",
    revision: "r1-n_o_1_" + serial + "_0_12_" + serial,
    comp: shownComp,
    order: layers.map((entry) => entry.id),
    layers
  };
}
function shownPlan(from: CompRead, id: number) {
  return {
    schemaVersion: 1,
    target: { compId: 12, expectRevision: from.revision },
    intent: "Test",
    assumptions: [],
    operations: [{ op: "setTiming", layer: { id }, timing: { startFrame: 2 } }]
  } as never;
}
const verdictMessage = (verdict: ReturnType<ShownState["check"]>) =>
  verdict.kind === "refuse" ? verdict.error.message : verdict.kind;

test("shown state refuses an older revision when an option, lightType or oneNode changed", () => {
  const light = (intensity: number, lightType: string) =>
    shownLayer(1, {
      type: "light",
      lightType,
      oneNode: null,
      properties: [
        {
          path: ["ADBE Light Options Group", "ADBE Light Intensity"],
          value: intensity,
          keys: [],
          expressionEnabled: false
        }
      ]
    });
  const camera = (oneNode: boolean, zoom: number) =>
    shownLayer(2, {
      type: "camera",
      lightType: null,
      oneNode,
      properties: [
        {
          path: ["ADBE Camera Options Group", "ADBE Camera Zoom"],
          value: zoom,
          keys: [],
          expressionEnabled: false
        }
      ]
    });
  const first = shownRead(1, [light(100, "spot"), camera(false, 2666)]);
  const state = new ShownState();
  state.showComp(12, first);
  // A changed option value on the used layer refuses.
  assert.match(
    verdictMessage(
      state.check(shownPlan(first, 1), shownRead(2, [light(80, "spot"), camera(false, 2666)]))
    ),
    /1 \(properties\)/
  );
  // A changed lightType refuses.
  assert.match(
    verdictMessage(
      state.check(shownPlan(first, 1), shownRead(2, [light(100, "point"), camera(false, 2666)]))
    ),
    /1 \(lightType\)/
  );
  // A changed oneNode on the used camera refuses.
  assert.match(
    verdictMessage(
      state.check(shownPlan(first, 2), shownRead(2, [light(100, "spot"), camera(true, 2666)]))
    ),
    /2 \(oneNode\)/
  );
  // A changed option on an unrelated camera does not refuse; it is noted.
  const unrelated = state.check(
    shownPlan(first, 1),
    shownRead(2, [light(100, "spot"), camera(false, 1000)])
  );
  assert.equal(unrelated.kind, "current");
  assert.match(
    unrelated.kind === "current" ? unrelated.notes.join(" ") : "",
    /inspected them: 2\./
  );
});

// --- 8. "ADBE Casts Shadows" resolves per group ---

test("ADBE Casts Shadows resolves to the light group and the material group", () => {
  assert.deepEqual(OPTION_ALIASES.lightCastsShadows, [
    "ADBE Light Options Group",
    "ADBE Casts Shadows"
  ]);
  assert.deepEqual(OPTION_ALIASES.castsShadows, [
    "ADBE Material Options Group",
    "ADBE Casts Shadows"
  ]);
  assert.equal(optionSpec(OPTION_ALIASES.lightCastsShadows)?.on, "light");
  assert.equal(optionSpec(OPTION_ALIASES.castsShadows)?.on, "material");
  assert.ok(propertySpec(OPTION_ALIASES.lightCastsShadows));
  assert.ok(propertySpec(OPTION_ALIASES.castsShadows));
  // End to end: each alias compiles to its own group's path.
  const light = accepted(
    [{ op: "setProperty", layer, property: "lightCastsShadows", value: 1 }],
    lightContext("spot")
  );
  assert.deepEqual(
    field<string[]>(light.batch.operations[0], "path"),
    OPTION_ALIASES.lightCastsShadows
  );
  const material = accepted(
    [{ op: "setProperty", layer, property: "castsShadows", value: 1 }],
    threeDContext()
  );
  assert.deepEqual(
    field<string[]>(material.batch.operations[0], "path"),
    OPTION_ALIASES.castsShadows
  );
});
