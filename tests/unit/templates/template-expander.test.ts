import assert from "node:assert/strict";
import { test } from "node:test";
import {
  KEY_PROPERTY_ALIASES,
  templateProblem,
  type EditPlan,
  type JsonValue,
  type LayerState,
  type PlanContext,
  type PlanOperation,
  type TemplateFile
} from "@motion-mcp/contracts";
import {
  MotionAgentError,
  applyPlan,
  capturePlanContext,
  compilePlan,
  expandPlan,
  expandTemplates,
  setExpressionsOverride,
  templateNeeds,
  validatePlan,
  chainMatrix2D,
  localMatrix2D,
  measureWorld2D,
  multiplyAffine,
  type TemplateMeasure,
  type TemplateMeasures
} from "@motion-mcp/core";
import { editPlan, planContext } from "../../fixtures/plans";
import { loadFixtureTemplates } from "../../fixtures/template-files";
import { FakeAe } from "../../fake-ae/fake-ae";

setExpressionsOverride(false);

const bundled = loadFixtureTemplates({ includeDrafts: true });

function tpl(value: Record<string, unknown>): TemplateFile {
  const problem = templateProblem(value);
  assert.equal(problem, undefined, problem);
  return value as unknown as TemplateFile;
}

// Local stand-in for the deleted trial template: opacity 0 to resting, staggered.
const fadeIn = tpl({
  template: 1,
  id: "fade-in",
  version: 1,
  name: "Fade in",
  category: "entrance",
  summary: "Fade each layer in",
  description: "Fade each target layer in from opacity 0 to its resting opacity.",
  targets: { type: "any", min: 1, max: 100 },
  anchor: "in",
  params: [
    {
      name: "duration",
      type: "frames",
      description: "Fade length.",
      default: 0.5,
      min: 0.1,
      max: 5
    },
    {
      name: "stagger",
      type: "frames",
      description: "Delay between layers.",
      default: 0.1,
      min: 0,
      max: 10
    }
  ],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [
        {
          op: "setKeyframes",
          layer: "target",
          property: "opacity",
          keys: [
            { frame: "=t + i*stagger", value: 0, ease: "easeOut" },
            { frame: "=t + i*stagger + duration", value: "=o", ease: "linear" }
          ]
        }
      ]
    }
  ],
  status: "draft"
});

// Exit counterpart: the last key sits on the last visible frame (out - 1).
const fadeOut = tpl({
  template: 1,
  id: "fade-out-local",
  version: 1,
  name: "Fade out",
  category: "exit",
  summary: "Fade each layer out",
  description: "Fade each target out ending on its last visible frame.",
  targets: { type: "any", min: 1, max: 100 },
  anchor: "out",
  params: [
    {
      name: "duration",
      type: "frames",
      description: "Fade length.",
      default: 0.5,
      min: 0.1,
      max: 5
    }
  ],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [
        {
          op: "setKeyframes",
          layer: "target",
          property: "opacity",
          keys: [
            { frame: "=out - 1 - duration", value: "=o", ease: "linear" },
            { frame: "=out - 1", value: 0, ease: "linear" }
          ]
        }
      ]
    }
  ],
  status: "draft"
});

const placeCentre = tpl({
  template: 1,
  id: "place-centre",
  version: 1,
  name: "Place",
  category: "layout",
  summary: "Centre each box",
  description: "Centre each target box on a comp point.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "in",
  params: [],
  let: [],
  steps: [{ repeat: "targets", do: [{ op: "place", layer: "target", x: 960, y: 540 }] }],
  status: "draft"
});

const move3d = tpl({
  template: 1,
  id: "move-3d",
  version: 1,
  name: "Move 3D",
  category: "emphasis",
  summary: "Move and scale 3D",
  description: "Move and scale a 3D target.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "in",
  params: [],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [
        { op: "setProperty", layer: "target", property: "position", value: ["=x + 10", "=y + 20"] },
        { op: "setProperty", layer: "target", property: "scale", value: ["=sx * 2", "=sy * 2"] }
      ]
    }
  ],
  status: "draft"
});

const moveThree = tpl({
  template: 1,
  id: "move-three",
  version: 1,
  name: "Move three",
  category: "emphasis",
  summary: "Write three numbers",
  description: "Write three position numbers.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "in",
  params: [],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [{ op: "setProperty", layer: "target", property: "position", value: ["=x", "=y", 0] }]
    }
  ],
  status: "draft"
});

function keysTemplate(id: string, frames: string[]): TemplateFile {
  return tpl({
    template: 1,
    id,
    version: 1,
    name: id,
    category: "emphasis",
    summary: "Key opacity",
    description: "Key opacity at fixed formula frames.",
    targets: { type: "any", min: 1, max: 10 },
    anchor: "in",
    params: [],
    let: [],
    steps: [
      {
        repeat: "targets",
        do: [
          {
            op: "setKeyframes",
            layer: "target",
            property: "opacity",
            keys: frames.map((frame, index) => ({
              frame: frame.startsWith("=") ? frame : Number(frame),
              value: index === 0 ? 0 : 50,
              ease: "linear"
            }))
          }
        ]
      }
    ],
    status: "draft"
  });
}

const fadeRound = keysTemplate("fade-round", ["=t + 2.6"]);
const fadeNegative = keysTemplate("fade-negative", ["=t - 5"]);
const fadePast = keysTemplate("fade-past", ["=t + 100"]);
const fadeAtEnd = keysTemplate("fade-at-end", ["=t + 60"]);
const fadeLastOk = keysTemplate("fade-last-ok", ["=t + 59"]);
const fadeDouble = keysTemplate("fade-double", ["=t", "=t"]);
const fadeOverlap = keysTemplate("fade-overlap", ["15"]);
const fadeAnchored = tpl({
  template: 1,
  id: "fade-anchored",
  version: 1,
  name: "Fade anchored",
  category: "entrance",
  summary: "Fade with no anchor",
  description: "Fade in with anchor none.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "none",
  params: [],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [
        {
          op: "setKeyframes",
          layer: "target",
          property: "opacity",
          keys: [{ frame: "=t", value: 0, ease: "linear" }]
        }
      ]
    }
  ],
  status: "draft"
});

// Review 8a: a let that uses the per-target anchor frame t.
const letUsesT = tpl({
  template: 1,
  id: "let-uses-t",
  version: 1,
  name: "Let uses t",
  category: "entrance",
  summary: "Let reads t",
  description: "A let formula reads the per-target anchor frame.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "in",
  params: [],
  let: [["s", "t + i * 2"]],
  steps: [
    {
      repeat: "targets",
      do: [
        {
          op: "setKeyframes",
          layer: "target",
          property: "opacity",
          keys: [
            { frame: "=s", value: 0, ease: "linear" },
            { frame: "=s + 1", value: "=o", ease: "linear" }
          ]
        }
      ]
    }
  ],
  status: "draft"
});

// Review 8a+8b: lets that use aggregates, with anchor none and no caller frame.
const letUsesAggregate = tpl({
  template: 1,
  id: "let-uses-aggregate",
  version: 1,
  name: "Let uses aggregate",
  category: "layout",
  summary: "Let reads boxes",
  description: "Let formulas read the measured group centre.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "none",
  params: [],
  let: [
    ["mx", "gx"],
    ["my", "gy"]
  ],
  steps: [
    {
      do: [{ op: "createNull", ref: "n{{uid}}", name: "N {{uid}}", position: ["=mx", "=my"] }]
    }
  ],
  status: "draft"
});

// Item 2: first, topmost and lowest in a step that runs once.
const globalsOnce = tpl({
  template: 1,
  id: "globals-once",
  version: 1,
  name: "Globals once",
  category: "layout",
  summary: "Read first and stack",
  description: "A once-step reads first, topmost and lowest.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "in",
  params: [],
  let: [],
  steps: [
    {
      do: [
        {
          op: "createNull",
          ref: "g{{uid}}",
          name: "G {{uid}}",
          position: ["=first", "=topmost * 1000 + lowest"]
        }
      ]
    }
  ],
  status: "draft"
});

// Item 3: place after an earlier step resized the target.
const resizeEven = tpl({
  template: 1,
  id: "resize-even",
  version: 1,
  name: "Resize even",
  category: "layout",
  summary: "Scale then place",
  description: "Scale the target evenly, then place it.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "in",
  params: [],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [
        { op: "setProperty", layer: "target", property: "scale", value: ["=sx * 2", "=sy * 2"] },
        { op: "place", layer: "target", x: 960, y: 540 }
      ]
    }
  ],
  status: "draft"
});

const resizeUneven = tpl({
  template: 1,
  id: "resize-uneven",
  version: 1,
  name: "Resize uneven",
  category: "layout",
  summary: "Scale uneven then place",
  description: "Scale the target unevenly, then place it.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "in",
  params: [],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [
        { op: "setProperty", layer: "target", property: "scale", value: ["=sx * 2", "=sy * 3"] },
        { op: "place", layer: "target", x: 960, y: 540 }
      ]
    }
  ],
  status: "draft"
});

// Review 8h: choice params at expansion.
const choiceDir = tpl({
  template: 1,
  id: "choice-dir",
  version: 1,
  name: "Choice dir",
  category: "emphasis",
  summary: "Nudge by choice",
  description: "Nudge the target by a choice param's number.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "in",
  params: [
    {
      name: "dir",
      type: "choice",
      description: "Direction.",
      default: "left",
      options: { left: { dx: -1 }, right: { dx: 1 } }
    }
  ],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [
        {
          op: "setProperty",
          layer: "target",
          property: "position",
          value: ["=x + dx * 10", "=y"]
        }
      ]
    }
  ],
  status: "draft"
});

// Review 8f: a param whose name is an inherited Object.prototype key.
const ctorParam = tpl({
  template: 1,
  id: "ctor-param",
  version: 1,
  name: "Ctor param",
  category: "emphasis",
  summary: "Param named constructor",
  description: "A number param named constructor.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "in",
  params: [
    { name: "constructor", type: "number", description: "Odd name.", default: 5, min: 0, max: 10 }
  ],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [
        {
          op: "setProperty",
          layer: "target",
          property: "opacity",
          value: "=constructor * 2"
        }
      ]
    }
  ],
  status: "draft"
});

// Review 8e: setTiming frames from formulas.
const timingOut = tpl({
  template: 1,
  id: "timing-out",
  version: 1,
  name: "Timing out",
  category: "emphasis",
  summary: "Trim to the out point",
  description: "Set inFrame and outFrame from the anchor names.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "out",
  params: [],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [
        {
          op: "setTiming",
          layer: "target",
          timing: { inFrame: "=in", outFrame: "=out" }
        }
      ]
    }
  ],
  status: "draft"
});

const timingOutPast = tpl({
  template: 1,
  id: "timing-out-past",
  version: 1,
  name: "Timing out past",
  category: "emphasis",
  summary: "Trim past the end",
  description: "Set outFrame past the comp end.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "out",
  params: [],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [{ op: "setTiming", layer: "target", timing: { outFrame: "=out + 1" } }]
    }
  ],
  status: "draft"
});

const timingStartNegative = tpl({
  template: 1,
  id: "timing-start-negative",
  version: 1,
  name: "Timing start negative",
  category: "emphasis",
  summary: "Negative start frame",
  description: "Set a negative startFrame, which the ordinary contract allows.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "in",
  params: [],
  let: [],
  steps: [
    {
      repeat: "targets",
      do: [{ op: "setTiming", layer: "target", timing: { startFrame: "=0 - 5" } }]
    }
  ],
  status: "draft"
});

// Review 8c: an out-anchored template that reads a measured box (place).
const placeOut = tpl({
  template: 1,
  id: "place-out",
  version: 1,
  name: "Place out",
  category: "layout",
  summary: "Place at the out point",
  description: "Place each target with anchor out.",
  targets: { type: "any", min: 1, max: 10 },
  anchor: "out",
  params: [],
  let: [],
  steps: [{ repeat: "targets", do: [{ op: "place", layer: "target", x: 960, y: 540 }] }],
  status: "draft"
});

// Review 8a: a let that references a later let is refused at load (see
// template.test.ts); only earlier lets are in scope, here and at expansion.

const templates = [
  ...bundled,
  fadeIn,
  fadeOut,
  placeCentre,
  placeOut,
  move3d,
  moveThree,
  fadeRound,
  fadeNegative,
  fadePast,
  fadeAtEnd,
  fadeLastOk,
  fadeDouble,
  fadeOverlap,
  fadeAnchored,
  letUsesT,
  letUsesAggregate,
  globalsOnce,
  resizeEven,
  resizeUneven,
  choiceDir,
  ctorParam,
  timingOut,
  timingOutPast,
  timingStartNegative
];

function layer(id: number, patch: Partial<LayerState> = {}): LayerState {
  return { ...structuredClone(planContext().layers[0]!), id, ...patch };
}
function contextWith(layers: LayerState[], fps = 30): PlanContext {
  const context = planContext(fps);
  context.layers = layers;
  context.comp.layerCount = layers.length;
  return context;
}
function setProp(
  state: LayerState,
  alias: keyof typeof KEY_PROPERTY_ALIASES,
  value: JsonValue,
  keys: { timeSeconds: number; value: JsonValue }[] = []
): void {
  const path = KEY_PROPERTY_ALIASES[alias].join("/");
  const property = state.properties.find((entry) => entry.path.join("/") === path)!;
  property.value = value;
  property.keys = keys;
}
function measuresOf(
  entries: [number, number, [number, number, number, number], [number, number]?][]
): TemplateMeasures {
  const map = new Map<number, Map<number, TemplateMeasure>>();
  for (const [layerId, frame, box, anchor] of entries) {
    let frames = map.get(layerId);
    if (frames === undefined) {
      frames = new Map();
      map.set(layerId, frames);
    }
    frames.set(frame, { box, anchor: anchor ?? [box[0], box[1]] });
  }
  return map;
}
const noMeasures: TemplateMeasures = new Map();
function applyTemplate(
  template: string,
  layers: number[],
  extra: { params?: Record<string, number | boolean | string>; frame?: number } = {}
): PlanOperation {
  return {
    op: "applyTemplate",
    template,
    layers: layers.map((id) => ({ id })),
    ...extra
  } as PlanOperation;
}
function expand(plan: EditPlan, context: PlanContext, measures: TemplateMeasures = noMeasures) {
  return expandTemplates(plan, context, measures, templates);
}
function expectRefusal(
  plan: EditPlan,
  context: PlanContext,
  code: string,
  operationIndex: number,
  message: RegExp,
  measures: TemplateMeasures = noMeasures
): void {
  assert.throws(
    () => expand(plan, context, measures),
    (error: unknown) => {
      assert.ok(error instanceof MotionAgentError);
      assert.equal(error.detail.code, code);
      assert.equal(error.detail.operationIndex, operationIndex);
      assert.match(error.detail.message, message);
      return true;
    }
  );
}

test("fade-in expands per target with resting opacity, sources and notes", () => {
  const context = contextWith([layer(431), layer(432)]);
  const plan = editPlan(context, [
    { op: "rename", layer: { id: 431 }, name: "Before" },
    applyTemplate("fade-in", [431, 432], { params: { stagger: 3 } })
  ]);
  const first = expand(plan, context);
  const second = expand(plan, context);
  assert.deepEqual(second, first);
  assert.deepEqual(
    first.plan.operations.map((op) => op.op),
    ["rename", "setKeyframes", "setKeyframes"]
  );
  assert.deepEqual(first.sources, [0, 1, 1]);
  assert.equal(first.notes.length, 1);
  assert.match(first.notes[0]!, /Operation 1 \(applyTemplate fade-in\) became operations 1-2/);
  const keys = (first.plan.operations[1] as { keys: { frame: number; value: JsonValue }[] }).keys;
  // t = 0 (in point), i = 0, stagger 3 frames, duration default 0.5 s = 15 frames, o = 100.
  assert.deepEqual(keys, [
    { frame: 0, value: 0, ease: "easeOut" },
    { frame: 15, value: 100, ease: "linear" }
  ]);
  const secondKeys = (first.plan.operations[2] as { keys: { frame: number; value: JsonValue }[] })
    .keys;
  assert.deepEqual(
    secondKeys.map((key) => key.frame),
    [3, 18]
  );
  assert.equal(validatePlan(first.plan, context), undefined);
  assert.deepEqual(
    context.layers.map((state) => state.id),
    [431, 432]
  );
});

test("frames params convert seconds at 24, 30 and 60 fps and bound the caller", () => {
  for (const [fps, frames] of [
    [24, 12],
    [30, 15],
    [60, 30]
  ] as const) {
    const context = contextWith([layer(431)], fps);
    const plan = editPlan(context, [applyTemplate("fade-in", [431])]);
    const expanded = expand(plan, context);
    const keys = (expanded.plan.operations[0] as { keys: { frame: number }[] }).keys;
    assert.equal(keys[1]!.frame, frames, "fps " + fps);
  }
  const context = contextWith([layer(431)]);
  // Caller passes whole frames; 200 frames is over the 5 s maximum at 30 fps.
  expectRefusal(
    editPlan(context, [applyTemplate("fade-in", [431], { params: { duration: 200 } })]),
    context,
    "INVALID_VALUE",
    0,
    /above its maximum of 5 s/
  );
  expectRefusal(
    editPlan(context, [applyTemplate("fade-in", [431], { params: { duration: 2.5 } })]),
    context,
    "INVALID_VALUE",
    0,
    /whole frames/
  );
});

test("entrance then exit in one plan reads the simulated keys", () => {
  const context = contextWith([layer(431)]);
  const plan = editPlan(context, [
    applyTemplate("fade-in", [431], { params: { duration: 15, stagger: 0 } }),
    applyTemplate("fade-out-local", [431], { params: { duration: 15 } })
  ]);
  const expanded = expand(plan, context);
  assert.deepEqual(
    expanded.plan.operations.map((op) => op.op),
    ["setKeyframes", "setKeyframes"]
  );
  const exit = expanded.plan.operations[1] as { keys: { frame: number; value: JsonValue }[] };
  // out is the frame AFTER the last visible one: 60 for a full-length 2 s layer
  // at 30 fps, so the exit ends on frame 59, the last frame of the comp.
  assert.deepEqual(exit.keys, [
    { frame: 44, value: 100, ease: "linear" },
    { frame: 59, value: 0, ease: "linear" }
  ]);
  assert.equal(validatePlan(expanded.plan, context), undefined);
});

test("an exit works on an already keyed layer with equal neighbour values", () => {
  const keyed = layer(431);
  setProp(keyed, "opacity", 100, [
    { timeSeconds: 0, value: 100 },
    { timeSeconds: 1, value: 100 }
  ]);
  const context = contextWith([keyed]);
  const plan = editPlan(context, [
    applyTemplate("fade-out-local", [431], { params: { duration: 10 } })
  ]);
  const expanded = expand(plan, context);
  const keys = (expanded.plan.operations[0] as { keys: { frame: number; value: JsonValue }[] })
    .keys;
  assert.deepEqual(
    keys.map((key) => [key.frame, key.value]),
    [
      [49, 100],
      [59, 0]
    ]
  );
  assert.equal(validatePlan(expanded.plan, context), undefined);
});

test("resting reads and key writes refuse between two different key values", () => {
  const keyed = layer(431);
  setProp(keyed, "opacity", 0, [
    { timeSeconds: 0, value: 0 },
    { timeSeconds: 1, value: 100 }
  ]);
  const context = contextWith([keyed]);
  // fade-in reads o at its anchor frame 15, between keys 0 (0) and 30 (100).
  expectRefusal(
    editPlan(context, [applyTemplate("fade-in", [431], { frame: 15 })]),
    context,
    "UNSUPPORTED",
    0,
    /between keys at 0 and 30 with different values/
  );
  // A write at frame 15 sits between the same two different keys.
  expectRefusal(
    editPlan(context, [applyTemplate("fade-overlap", [431])]),
    context,
    "UNSUPPORTED",
    0,
    /between keys at 0 and 30 with different values/
  );
});

test("two keys of one property on the same frame refuse", () => {
  const context = contextWith([layer(431)]);
  const keyed = layer(431);
  setProp(keyed, "opacity", 100, [{ timeSeconds: 0.5, value: 100 }]);
  const keyedContext = contextWith([keyed]);
  // fade-in with frame 15 writes its first key on the existing key at frame 15.
  expectRefusal(
    editPlan(keyedContext, [
      applyTemplate("fade-in", [431], { frame: 15, params: { stagger: 0 } })
    ]),
    keyedContext,
    "INVALID_VALUE",
    0,
    /where a key already exists/
  );
  expectRefusal(
    editPlan(context, [applyTemplate("fade-double", [431])]),
    context,
    "INVALID_VALUE",
    0,
    /two keys of one property on the same frame 0/
  );
});

test("frames written by formulas round and refuse outside the comp with numbers", () => {
  const context = contextWith([layer(431)]);
  const expanded = expand(editPlan(context, [applyTemplate("fade-round", [431])]), context);
  assert.equal((expanded.plan.operations[0] as { keys: { frame: number }[] }).keys[0]!.frame, 3);
  expectRefusal(
    editPlan(context, [applyTemplate("fade-negative", [431])]),
    context,
    "INVALID_VALUE",
    0,
    /frame -5 .* before the comp start \(frames 0\.\.59\)/
  );
  expectRefusal(
    editPlan(context, [applyTemplate("fade-past", [431])]),
    context,
    "INVALID_VALUE",
    0,
    /frame 100 .* past the comp end \(frames 0\.\.59\)/
  );
  // Review 8e: keys stay inside 0..durationFrames-1; frame 60 (the comp end
  // itself) is past the last key frame, 59 is allowed.
  expectRefusal(
    editPlan(context, [applyTemplate("fade-at-end", [431])]),
    context,
    "INVALID_VALUE",
    0,
    /frame 60 .* past the comp end \(frames 0\.\.59\)/
  );
  const okExpanded = expand(editPlan(context, [applyTemplate("fade-last-ok", [431])]), context);
  assert.equal((okExpanded.plan.operations[0] as { keys: { frame: number }[] }).keys[0]!.frame, 59);
});

test("place centres the world box through a scaled and rotated static parent", () => {
  const parent = layer(900, { type: "shape" });
  setProp(parent, "anchorPoint", [0, 0]);
  setProp(parent, "position", [500, 500]);
  setProp(parent, "scale", [200, 200]);
  setProp(parent, "rotation", 90);
  const target = layer(901, { type: "shape", parentId: 900 });
  setProp(target, "anchorPoint", [0, 0]);
  setProp(target, "position", [100, 50]);
  setProp(target, "scale", [100, 100]);
  setProp(target, "rotation", 0);
  const context = contextWith([parent, target]);
  // The measured box, computed with the same geometry the host mirrors.
  const parentMatrix = localMatrix2D({
    anchor: [0, 0],
    position: [500, 500],
    scale: [200, 200],
    rotation: 90
  });
  const targetMatrix = localMatrix2D({
    anchor: [0, 0],
    position: [100, 50],
    scale: [100, 100],
    rotation: 0
  });
  const rect = { left: 0, top: 0, width: 40, height: 20 };
  const world = measureWorld2D(multiplyAffine(parentMatrix, targetMatrix), rect, [0, 0]);
  const measures = measuresOf([[901, 0, world.box, world.anchor]]);
  const plan = editPlan(context, [applyTemplate("place-centre", [901])]);
  const expanded = expand(plan, context, measures);
  const set = expanded.plan.operations[0] as { op: string; property: string; value: number[] };
  assert.equal(set.op, "setProperty");
  assert.equal(set.property, "position");
  // Recompute the world box centre with the emitted position: it must be [960, 540].
  const moved = localMatrix2D({
    anchor: [0, 0],
    position: [set.value[0]!, set.value[1]!],
    scale: [100, 100],
    rotation: 0
  });
  const after = measureWorld2D(multiplyAffine(parentMatrix, moved), rect, [0, 0]);
  const centre: [number, number] = [
    after.box[0] + after.box[2] / 2,
    after.box[1] + after.box[3] / 2
  ];
  assert.ok(Math.abs(centre[0] - 960) < 1e-9, "x " + centre[0]);
  assert.ok(Math.abs(centre[1] - 540) < 1e-9, "y " + centre[1]);
  // The parent chain math agrees with chainMatrix2D.
  assert.deepEqual(
    chainMatrix2D([{ anchor: [0, 0], position: [500, 500], scale: [200, 200], rotation: 90 }]),
    parentMatrix
  );
});

test("place after an even resize scales the measured box about the anchor point", () => {
  const target = layer(431, { type: "shape" });
  setProp(target, "anchorPoint", [10, 5]);
  setProp(target, "position", [300, 200]);
  setProp(target, "scale", [100, 100]);
  setProp(target, "rotation", 0);
  const context = contextWith([target]);
  const rect = { left: 0, top: 0, width: 40, height: 20 };
  const rest = localMatrix2D({
    anchor: [10, 5],
    position: [300, 200],
    scale: [100, 100],
    rotation: 0
  });
  const world = measureWorld2D(rest, rect, [10, 5]);
  const measures = measuresOf([[431, 0, world.box, world.anchor]]);
  const expanded = expand(
    editPlan(context, [applyTemplate("resize-even", [431])]),
    context,
    measures
  );
  assert.deepEqual(
    expanded.plan.operations.map((op) => op.op),
    ["setProperty", "setProperty"]
  );
  const placed = expanded.plan.operations[1] as { property: string; value: number[] };
  assert.equal(placed.property, "position");
  // With scale [200, 200] and the emitted position, the world box centre is
  // exactly the place point: the box was scaled about the layer's anchor.
  const moved = localMatrix2D({
    anchor: [10, 5],
    position: [placed.value[0]!, placed.value[1]!],
    scale: [200, 200],
    rotation: 0
  });
  const after = measureWorld2D(moved, rect, [10, 5]);
  const centre: [number, number] = [
    after.box[0] + after.box[2] / 2,
    after.box[1] + after.box[3] / 2
  ];
  assert.ok(Math.abs(centre[0] - 960) < 1e-9, "x " + centre[0]);
  assert.ok(Math.abs(centre[1] - 540) < 1e-9, "y " + centre[1]);
  assert.deepEqual([after.box[2], after.box[3]], [80, 40]);
});

test("place after an uneven resize refuses UNSUPPORTED", () => {
  const target = layer(431, { type: "shape" });
  setProp(target, "anchorPoint", [0, 0]);
  setProp(target, "position", [300, 200]);
  const context = contextWith([target]);
  const measures = measuresOf([[431, 0, [280, 180, 40, 20], [300, 200]]]);
  expectRefusal(
    editPlan(context, [applyTemplate("resize-uneven", [431])]),
    context,
    "UNSUPPORTED",
    0,
    /uneven resize .*only an even resize before place is supported/,
    measures
  );
});

test("place refuses without a measured box or on a 3D layer", () => {
  const context = contextWith([layer(431)]);
  expectRefusal(
    editPlan(context, [applyTemplate("place-centre", [431])]),
    context,
    "UNSUPPORTED",
    0,
    /needs a measured box for layer 431/
  );
  const threeDContext = contextWith([layer(431, { threeD: true })]);
  expectRefusal(
    editPlan(threeDContext, [applyTemplate("place-centre", [431])]),
    threeDContext,
    "UNSUPPORTED",
    0,
    /place needs a 2D layer; layer 431 is 3D/,
    measuresOf([[431, 0, [0, 0, 10, 10]]])
  );
});

test("the bundled grid expands places from the measured aggregate boxes", () => {
  const context = contextWith([layer(431), layer(432)]);
  const measures = measuresOf([
    [431, 0, [100, 100, 200, 100], [200, 150]],
    [432, 0, [400, 100, 200, 100], [500, 150]]
  ]);
  const plan = editPlan(context, [applyTemplate("grid", [431, 432])]);
  const expanded = expand(plan, context, measures);
  assert.deepEqual(
    expanded.plan.operations.map((op) => op.op),
    ["setProperty", "setProperty"]
  );
  for (const op of expanded.plan.operations) {
    const set = op as { property: string; value: number[] };
    assert.equal(set.property, "position");
    assert.equal(set.value.length, 2);
    assert.ok(set.value.every((value) => Number.isFinite(value)));
  }
  assert.equal(validatePlan(expanded.plan, context), undefined);
});

test("templateNeeds lists the measure frames the expansion reads (review 8c/8d)", () => {
  const context = contextWith([layer(431), layer(432)]);
  assert.deepEqual(
    templateNeeds(editPlan(context, [applyTemplate("fade-in", [431, 432])]), context, templates),
    []
  );
  // Anchor none without a caller frame measures at each target's first
  // visible frame; a caller frame moves the measure frame.
  assert.deepEqual(
    templateNeeds(editPlan(context, [applyTemplate("grid", [431, 432])]), context, templates),
    [
      { layerId: 431, frame: 0 },
      { layerId: 432, frame: 0 }
    ]
  );
  assert.deepEqual(
    templateNeeds(
      editPlan(context, [applyTemplate("grid", [431, 432], { frame: 7 })]),
      context,
      templates
    ),
    [
      { layerId: 431, frame: 7 },
      { layerId: 432, frame: 7 }
    ]
  );
  // Anchor out on a full-length layer: out is 60, the box is measured at
  // min(60, 59) = 59, the last frame of the comp.
  assert.deepEqual(
    templateNeeds(editPlan(context, [applyTemplate("place-out", [431])]), context, templates),
    [{ layerId: 431, frame: 59 }]
  );
  // A caller frame for an out template may equal durationFrames; the box is
  // still measured at the last frame.
  assert.deepEqual(
    templateNeeds(
      editPlan(context, [applyTemplate("place-out", [431], { frame: 60 })]),
      context,
      templates
    ),
    [{ layerId: 431, frame: 59 }]
  );
  assert.deepEqual(
    templateNeeds(
      editPlan(context, [applyTemplate("place-out", [431], { frame: 30 })]),
      context,
      templates
    ),
    [{ layerId: 431, frame: 30 }]
  );
});

test("3D layers pad position and scale with the resting z; 2D layers refuse three", () => {
  const threeD = layer(431, { threeD: true });
  setProp(threeD, "position", [100, 100, 5]);
  setProp(threeD, "scale", [100, 100, 100]);
  const context = contextWith([threeD]);
  const expanded = expand(editPlan(context, [applyTemplate("move-3d", [431])]), context);
  assert.deepEqual((expanded.plan.operations[0] as { value: number[] }).value, [110, 120, 5]);
  assert.deepEqual((expanded.plan.operations[1] as { value: number[] }).value, [200, 200, 100]);
  const twoDContext = contextWith([layer(431)]);
  expectRefusal(
    editPlan(twoDContext, [applyTemplate("move-three", [431])]),
    twoDContext,
    "INVALID_VALUE",
    0,
    /2D layers take \[x, y\]/
  );
});

test("refusals name the template, the caller index and the valid choices", () => {
  const context = contextWith([layer(431), layer(432, { type: "shape" })]);
  const lockedContext = contextWith([layer(431), layer(433, { locked: true })]);
  const cases: [EditPlan, PlanContext, string, RegExp][] = [
    [
      editPlan(context, [applyTemplate("nope", [431])]),
      context,
      "INVALID_VALUE",
      /Unknown template "nope"\. Available templates: .*fade-in/
    ],
    [
      editPlan(context, [applyTemplate("fade-in", [])]),
      context,
      "INVALID_VALUE",
      /takes 1\.\.100 target layers; got 0/
    ],
    [
      editPlan(context, [applyTemplate("float-rig", [431, 432])]),
      context,
      "INVALID_VALUE",
      /takes 1\.\.1 target layers; got 2/
    ],
    [
      editPlan(context, [applyTemplate("fade-in", [999])]),
      context,
      "LAYER_NOT_FOUND",
      /layer 999 is not in the inspection/
    ],
    [
      editPlan(lockedContext, [applyTemplate("fade-in", [433])]),
      lockedContext,
      "LAYER_LOCKED",
      /layer 433 is locked/
    ],
    [
      editPlan(context, [applyTemplate("fade-in", [431], { params: { nope: 1 } })]),
      context,
      "INVALID_VALUE",
      /has no param "nope"; valid params: duration, stagger/
    ],
    [
      editPlan(context, [applyTemplate("fade-in", [431], { params: { stagger: 400 } })]),
      context,
      "INVALID_VALUE",
      /above its maximum of 10 s/
    ],
    [
      editPlan(context, [
        { op: "setProperty", layer: { id: 431 }, property: "opacity", value: 50 },
        applyTemplate("fade-in", [431])
      ]),
      context,
      "UNSUPPORTED",
      /put applyTemplate first or in its own plan/
    ],
    [
      editPlan(context, [applyTemplate("fade-anchored", [431])]),
      context,
      "INVALID_VALUE",
      /anchor is none; pass frame/
    ]
  ];
  for (const [plan, ctx, code, message] of cases)
    expectRefusal(plan, ctx, code, plan.operations.length - 1, message);
  // A harmless earlier operation (rename) is allowed.
  const ok = expand(
    editPlan(context, [
      { op: "rename", layer: { id: 431 }, name: "Renamed" },
      applyTemplate("fade-in", [431])
    ]),
    context
  );
  assert.equal(ok.plan.operations.length, 2);
  // Duplicate layers refuse in the expander too.
  const duplicate = editPlan(context, [applyTemplate("fade-in", [431])]);
  (duplicate.operations[0] as { layers: { id: number }[] }).layers.push({ id: 431 });
  expectRefusal(duplicate, context, "INVALID_VALUE", 0, /same layer twice/);
  // Error index mapping: the refusal carries the caller's index, not the expanded one.
  const mapped = editPlan(context, [
    { op: "rename", layer: { id: 431 }, name: "A" },
    { op: "rename", layer: { id: 432 }, name: "B" },
    applyTemplate("fade-in", [431], { params: { stagger: 400 } })
  ]);
  expectRefusal(mapped, context, "INVALID_VALUE", 2, /Template "fade-in"/);
});

test("an unexpanded applyTemplate refuses instead of crashing", () => {
  const context = contextWith([layer(431)]);
  const plan = editPlan(context, [applyTemplate("fade-in", [431])]);
  const issue = validatePlan(plan, context);
  assert.equal(issue?.code, "UNSUPPORTED");
  assert.equal(issue?.operationIndex, 0);
  assert.match(issue!.message, /applyTemplate must be expanded first/);
  assert.throws(() => expandPlan(plan, context), /applyTemplate must be expanded first/);
  assert.throws(() => compilePlan(plan, context), MotionAgentError);
});

test("float-rig is refused by the existing expressions rule and passes when enabled", () => {
  const context = contextWith([layer(431)]);
  const plan = editPlan(context, [applyTemplate("float-rig", [431])]);
  const expanded = expand(plan, context);
  assert.deepEqual(
    expanded.plan.operations.map((op) => op.op),
    ["createNull", "addEffect", "setExpression"]
  );
  const off = validatePlan(expanded.plan, context);
  assert.equal(off?.code, "UNSUPPORTED");
  assert.match(off!.message, /setExpression is off/);
  setExpressionsOverride(true);
  try {
    assert.equal(validatePlan(expanded.plan, context), undefined);
  } finally {
    setExpressionsOverride(false);
  }
});

test("the expanded plan applies through applyPlan on the fake AE", async () => {
  const ae = new FakeAe(30);
  const target = ae.addLayer("text");
  const context = await capturePlanContext(ae, 12);
  const plan = editPlan(context, [
    applyTemplate("fade-in", [target.id], { params: { duration: 10, stagger: 0 } })
  ]);
  assert.deepEqual(templateNeeds(plan, context, templates), []);
  const expanded = expand(plan, context);
  const result = await applyPlan(ae, expanded.plan, context, { requestId: "tpl_fake_apply" });
  assert.equal(result.status, "ok", result.error?.message);
  const opacity = target.properties.find((property) => property.path.at(-1) === "ADBE Opacity")!;
  assert.equal(opacity.keys.length, 2);
  assert.equal(opacity.keys[0]!.time, 0);
  assert.equal(opacity.keys[1]!.time, 10 / 30);
  // Dry run compiles the expanded plan without mutating (a fresh fake: re-applying
  // fade-in on the same layer correctly refuses on the existing keys).
  const dryAe = new FakeAe(30);
  const dryTarget = dryAe.addLayer("text");
  const dryContext = await capturePlanContext(dryAe, 12);
  const dryPlan = editPlan(dryContext, [
    applyTemplate("fade-in", [dryTarget.id], { params: { duration: 10, stagger: 0 } })
  ]);
  const dry = expand(dryPlan, dryContext);
  const dryResult = await applyPlan(dryAe, dry.plan, dryContext, {
    requestId: "tpl_fake_dry",
    dryRun: true
  });
  assert.equal(dryResult.status, "ok");
  assert.equal((dryResult.data as { dryRun: boolean }).dryRun, true);
});

test("let formulas use the full lookup of their iteration (review 8a)", () => {
  const context = contextWith([layer(431), layer(432)]);
  // A let reading the per-target t and i expands per target.
  const expanded = expand(editPlan(context, [applyTemplate("let-uses-t", [431, 432])]), context);
  const first = expanded.plan.operations[0] as { keys: { frame: number }[] };
  const second = expanded.plan.operations[1] as { keys: { frame: number }[] };
  assert.deepEqual(
    first.keys.map((key) => key.frame),
    [0, 1]
  );
  assert.deepEqual(
    second.keys.map((key) => key.frame),
    [2, 3]
  );
  // A let reading aggregates works in a once-step, and templateNeeds asks for
  // the boxes the let names (review 8b) even with anchor none and no frame.
  const plan = editPlan(context, [applyTemplate("let-uses-aggregate", [431, 432])]);
  assert.deepEqual(templateNeeds(plan, context, templates), [
    { layerId: 431, frame: 0 },
    { layerId: 432, frame: 0 }
  ]);
  const measures = measuresOf([
    [431, 0, [100, 100, 200, 100], [200, 150]],
    [432, 0, [400, 100, 200, 100], [500, 150]]
  ]);
  const withMeasures = expand(plan, context, measures);
  const created = withMeasures.plan.operations[0] as { op: string; position: number[] };
  assert.equal(created.op, "createNull");
  // gx = 350, gy = 150 over the two boxes.
  assert.deepEqual(created.position, [350, 150]);
});

test("first, topmost and lowest read the targets' frames and stack positions", () => {
  const early = layer(431, { timing: { startSeconds: 0, inSeconds: 0.5, outSeconds: 2 } });
  const bystander = layer(999);
  const late = layer(432, { timing: { startSeconds: 0, inSeconds: 0.2, outSeconds: 2 } });
  // Stack order is the context's layer order, index 1 first: 431 top, then the
  // bystander, then 432.
  const context = contextWith([early, bystander, late]);
  const expanded = expand(editPlan(context, [applyTemplate("globals-once", [431, 432])]), context);
  const created = expanded.plan.operations[0] as { op: string; position: number[] };
  assert.equal(created.op, "createNull");
  // first = earliest anchor frame = min(15, 6) = 6; topmost = 1, lowest = 3.
  assert.deepEqual(created.position, [6, 1003]);
});

test("anchor none without a frame measures and reads at the first visible frame (review 8d)", () => {
  const late = layer(431, { timing: { startSeconds: 0, inSeconds: 0.5, outSeconds: 2 } });
  const context = contextWith([late]);
  // grid (anchor none) works without a frame; the box is measured at inFrame 15.
  const twoContext = contextWith([
    late,
    layer(432, { timing: { startSeconds: 0, inSeconds: 0.5, outSeconds: 2 } })
  ]);
  const twoPlan = editPlan(twoContext, [applyTemplate("grid", [431, 432])]);
  assert.deepEqual(templateNeeds(twoPlan, twoContext, templates), [
    { layerId: 431, frame: 15 },
    { layerId: 432, frame: 15 }
  ]);
  const measures = measuresOf([
    [431, 15, [100, 100, 200, 100], [200, 150]],
    [432, 15, [400, 100, 200, 100], [500, 150]]
  ]);
  const expanded = expand(twoPlan, twoContext, measures);
  assert.deepEqual(
    expanded.plan.operations.map((op) => op.op),
    ["setProperty", "setProperty"]
  );
  // A template whose formulas use t still refuses without a frame.
  expectRefusal(
    editPlan(context, [applyTemplate("fade-anchored", [431])]),
    context,
    "INVALID_VALUE",
    0,
    /anchor is none; pass frame/
  );
});

test("a caller frame for an out template may equal durationFrames (review 8c)", () => {
  const context = contextWith([layer(431)]);
  const expanded = expand(
    editPlan(context, [
      applyTemplate("fade-out-local", [431], { frame: 60, params: { duration: 10 } })
    ]),
    context
  );
  const keys = (expanded.plan.operations[0] as { keys: { frame: number }[] }).keys;
  assert.deepEqual(
    keys.map((key) => key.frame),
    [49, 59]
  );
  // The same frame on an in-anchored template is past the last key frame.
  expectRefusal(
    editPlan(context, [applyTemplate("fade-in", [431], { frame: 60 })]),
    context,
    "INVALID_VALUE",
    0,
    /frame 60 is outside the comp \(frames 0\.\.59\)/
  );
  expectRefusal(
    editPlan(context, [applyTemplate("fade-out-local", [431], { frame: 61 })]),
    context,
    "INVALID_VALUE",
    0,
    /frame 61 is outside the comp \(frames 0\.\.60\)/
  );
});

test("setTiming frames follow the ordinary contract (review 8e)", () => {
  const context = contextWith([layer(431)]);
  // outFrame may equal durationFrames (60), the normal end of a full-length layer.
  const expanded = expand(editPlan(context, [applyTemplate("timing-out", [431])]), context);
  const timing = expanded.plan.operations[0] as { timing: { inFrame: number; outFrame: number } };
  assert.deepEqual(timing.timing, { inFrame: 0, outFrame: 60 });
  // outFrame past durationFrames refuses.
  expectRefusal(
    editPlan(context, [applyTemplate("timing-out-past", [431])]),
    context,
    "INVALID_VALUE",
    0,
    /outFrame 61, outside 1\.\.60/
  );
  // A negative startFrame is allowed; the ordinary validator owns its bounds.
  const negative = expand(
    editPlan(context, [applyTemplate("timing-start-negative", [431])]),
    context
  );
  const start = negative.plan.operations[0] as { timing: { startFrame: number } };
  assert.equal(start.timing.startFrame, -5);
});

test("param and option reads use own properties only (review 8f)", () => {
  const context = contextWith([layer(431)]);
  // A param named like an inherited key reads its own default, not the prototype.
  const expanded = expand(editPlan(context, [applyTemplate("ctor-param", [431])]), context);
  const set = expanded.plan.operations[0] as { value: number };
  assert.equal(set.value, 10);
  // An inherited name is not a choice option, given or not.
  expectRefusal(
    editPlan(context, [applyTemplate("choice-dir", [431], { params: { dir: "toString" } })]),
    context,
    "INVALID_VALUE",
    0,
    /param "dir" is one of: left, right/
  );
  expectRefusal(
    editPlan(context, [applyTemplate("choice-dir", [431], { params: { dir: "constructor" } })]),
    context,
    "INVALID_VALUE",
    0,
    /param "dir" is one of: left, right/
  );
});

test("choice params select their option numbers at expansion (review 8h)", () => {
  const target = layer(431, { type: "shape" });
  setProp(target, "position", [100, 100]);
  const context = contextWith([target]);
  const left = expand(editPlan(context, [applyTemplate("choice-dir", [431])]), context);
  assert.deepEqual((left.plan.operations[0] as { value: number[] }).value, [90, 100]);
  const right = expand(
    editPlan(context, [applyTemplate("choice-dir", [431], { params: { dir: "right" } })]),
    context
  );
  assert.deepEqual((right.plan.operations[0] as { value: number[] }).value, [110, 100]);
});

test("the guide sequence grid, stagger-in, scale-out compiles in one plan (review 8g)", () => {
  const context = planContext(30);
  context.comp.durationSeconds = 4;
  const base = context.layers[0]!;
  const layers: LayerState[] = [];
  const ids: number[] = [];
  for (let index = 0; index < 4; index += 1) {
    const state = structuredClone(base);
    state.id = 500 + index;
    setProp(state, "position", [200 + index * 160, 240 + index * 90]);
    setProp(state, "anchorPoint", [0, 0]);
    state.timing = { startSeconds: 0, inSeconds: 0, outSeconds: 4 };
    layers.push(state);
    if (index < 2) ids.push(state.id);
  }
  context.layers = layers;
  context.comp.layerCount = layers.length;
  const plan = editPlan(context, [
    applyTemplate("grid", ids),
    applyTemplate("stagger-in", ids),
    applyTemplate("scale-out", ids)
  ]);
  const needs = templateNeeds(plan, context, bundled);
  assert.deepEqual(needs, [
    { layerId: 500, frame: 0 },
    { layerId: 501, frame: 0 }
  ]);
  const measures = measuresOf([
    [500, 0, [140, 200, 120, 80], [200, 240]],
    [501, 0, [300, 290, 120, 80], [360, 330]]
  ]);
  const expanded = expandTemplates(plan, context, measures, bundled);
  // grid places both layers, stagger-in keys position/scale/opacity per target,
  // scale-out keys scale/opacity per target.
  assert.deepEqual(
    expanded.plan.operations.map((op) => op.op),
    [
      "setProperty",
      "setProperty",
      "setKeyframes",
      "setKeyframes",
      "setKeyframes",
      "setKeyframes",
      "setKeyframes",
      "setKeyframes",
      "setKeyframes",
      "setKeyframes",
      "setKeyframes",
      "setKeyframes"
    ]
  );
  // The later templates read the state the earlier ones left: stagger-in's
  // resting position is the position grid wrote.
  const gridPosition = (expanded.plan.operations[0] as { value: number[] }).value;
  const entrance = expanded.plan.operations[2] as {
    property: string;
    keys: { frame: number; value: JsonValue }[];
  };
  assert.equal(entrance.property, "position");
  assert.deepEqual(entrance.keys[1]!.value, gridPosition);
  // The whole expanded plan compiles: no refusal, resting values included.
  assert.doesNotThrow(() => compilePlan(expanded.plan, context));
});
