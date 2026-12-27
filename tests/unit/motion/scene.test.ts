import assert from "node:assert/strict";
import { test } from "node:test";
import { planProblem, sceneProblem, type SceneSpec } from "@motion-mcp/contracts";
import { MotionAgentError, compileScene, STYLES } from "@motion-mcp/core";
import { editPlan, planContext } from "../../fixtures/plans";

const fonts = ["ArialMT", "Arial-BoldMT", "Geist-Regular", "Geist-Bold"];
function spec(overrides: Partial<SceneSpec> = {}): SceneSpec {
  return {
    schemaVersion: 1,
    comp: { name: "Intro", size: [1920, 1080], frameRate: 30, durationFrames: 150 },
    style: "midnight",
    elements: [
      { id: "bg", type: "solid" },
      { id: "rig", type: "group", layout: { position: [960, 700] } },
      {
        id: "dot",
        type: "shape",
        shape: "ellipse",
        size: [40, 40],
        parent: "rig",
        layout: { position: [1000, 700] }
      },
      {
        id: "title",
        type: "text",
        text: "BUILD",
        size: 100,
        role: "display",
        layout: { align: { h: "center", v: "center" } }
      },
      {
        id: "tag",
        type: "text",
        text: "something great",
        size: 40,
        fill: "muted",
        maxWidth: 800,
        layout: { align: { h: "left", v: "bottom" }, offset: [0, -10] }
      }
    ],
    animations: [
      {
        target: "title",
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 15, value: 100, ease: "easeOut" }
        ]
      }
    ],
    ...overrides
  };
}

test("a scene compiles to a comp plan and a valid layer plan with palette, fonts and layout", () => {
  const compiled = compileScene(spec(), fonts);
  const palette = STYLES.midnight.palette;
  assert.deepEqual(compiled.comp, {
    op: "createComp",
    ref: "scene",
    name: "Intro",
    size: [1920, 1080],
    frameRate: 30,
    durationFrames: 150,
    background: palette.background
  });
  assert.deepEqual(
    compiled.operations.map((op) => op.op),
    [
      "createSolid",
      "createNull",
      "createShape",
      "createText",
      "createText",
      "setParent",
      "setKeyframes"
    ]
  );
  assert.deepEqual(compiled.owners, ["bg", "rig", "dot", "title", "tag", "dot", "title"]);
  const [bg, rig, dot, title, tag] = compiled.operations as Record<string, unknown>[];
  assert.deepEqual(bg, {
    op: "createSolid",
    ref: "bg",
    name: "bg",
    size: [1920, 1080],
    fill: palette.background,
    position: [960, 540]
  });
  assert.deepEqual(rig!.position, [960, 700]);
  // Parenting keeps local values, so the child is created in parent space.
  assert.deepEqual(dot!.position, [40, 0]);
  assert.equal(dot!.fill, palette.accent);
  assert.deepEqual(title!.style, { font: "Geist-Bold", size: 100, fill: palette.text });
  // Centered text: baseline below the visual middle by about half the cap height.
  assert.deepEqual(title!.position, [960, 576]);
  assert.deepEqual((tag!.style as { font: string; fill: string }).font, "Geist-Regular");
  assert.equal((tag!.style as { fill: string }).fill, palette.muted);
  // Left/bottom inside the 5% safe area, from the estimated text box.
  const tagPosition = tag!.position as number[];
  assert.ok(Math.abs(tagPosition[0]! - (96 + (15 * 40 * 0.56) / 2)) < 0.01);
  assert.deepEqual(
    compiled.texts.map((text) => [text.id, text.maxWidth, text.positionKeyed]),
    [
      ["title", 1728, false],
      ["tag", 800, false]
    ]
  );
  const context = planContext();
  context.layers = [];
  context.comp.layerCount = 0;
  context.fonts = fonts;
  assert.equal(planProblem(editPlan(context, compiled.operations)), undefined);
  assert.deepEqual(compileScene(spec(), fonts), compiled, "deterministic");
});

test("fonts fall back to the first installed candidate and exact fonts must exist", () => {
  const arialOnly = compileScene(spec(), ["ArialMT", "Arial-BoldMT"]);
  assert.deepEqual(arialOnly.fonts, { title: "Arial-BoldMT", tag: "ArialMT" });
  const bold = compileScene(spec({ style: "bold" }), [
    "ArialMT",
    "Arial-BoldMT",
    "BebasNeue-Regular",
    "Bahnschrift"
  ]);
  assert.equal(bold.fonts.title, "BebasNeue-Regular");
  assert.throws(
    () =>
      compileScene(
        spec({
          elements: [{ id: "t", type: "text", text: "x", size: 10, font: "Nope-Font" }],
          animations: []
        }),
        fonts
      ),
    (error: unknown) => error instanceof MotionAgentError && error.detail.code === "FONT_MISSING"
  );
  assert.throws(
    () => compileScene(spec(), ["Courier"]),
    (error: unknown) => error instanceof MotionAgentError && error.detail.code === "FONT_MISSING"
  );
});

test("a child of a solid is placed in the solid's centre-anchored space", () => {
  const compiled = compileScene(
    spec({
      elements: [
        { id: "card", type: "solid", size: [800, 400], layout: { position: [960, 540] } },
        {
          id: "mark",
          type: "shape",
          shape: "rect",
          size: [40, 40],
          parent: "card",
          layout: { position: [960, 600] }
        }
      ],
      animations: []
    }),
    fonts
  );
  const mark = compiled.operations.find((op) => op.op === "createShape") as { position: number[] };
  // The parent space origin sits at the parent's position minus its anchor
  // ([400, 200] for an 800x400 solid): [960, 600] - [960, 540] + [400, 200].
  assert.deepEqual(mark.position, [400, 260]);
});

for (const [name, broken, pattern] of [
  [
    "duplicate ids",
    {
      elements: [
        { id: "a", type: "null" },
        { id: "a", type: "null" }
      ]
    },
    /duplicate id a/
  ],
  [
    "missing parent",
    { elements: [{ id: "a", type: "null", parent: "ghost" }] },
    /parent ghost is not an element/
  ],
  [
    "image parent",
    {
      elements: [
        { id: "logo", type: "image", file: "C:\\pics\\logo.png" },
        { id: "a", type: "null", parent: "logo" }
      ]
    },
    /parent logo is an image; parent to a group or null instead/
  ],
  [
    "rig align",
    {
      elements: [
        { id: "a", type: "rig", rig: "loader", layout: { align: { h: "left", v: "top" } } }
      ]
    },
    /layout.align is not supported for a rig; use layout.position/
  ],
  [
    "image align without size",
    {
      elements: [
        {
          id: "a",
          type: "image",
          file: "C:\\pics\\logo.png",
          layout: { align: { h: "left", v: "top" } }
        }
      ]
    },
    /layout.align on an image needs its size/
  ],
  [
    "parent cycle",
    {
      elements: [
        { id: "a", type: "null", parent: "b" },
        { id: "b", type: "null", parent: "a" }
      ]
    },
    /cycle/
  ],
  [
    "bad color role",
    { elements: [{ id: "a", type: "shape", shape: "rect", size: [1, 1], fill: "pink" }] },
    /fill is #RRGGBB or a palette role/
  ],
  [
    "position and align",
    {
      elements: [
        { id: "a", type: "null", layout: { position: [0, 0], align: { h: "left", v: "top" } } }
      ]
    },
    /exactly one of position or align/
  ],
  [
    "unknown target",
    {
      animations: [
        { target: "ghost", property: "opacity", keys: [{ frame: 0, value: 1, ease: "linear" }] }
      ]
    },
    /target is not an element/
  ],
  ["bad id", { elements: [{ id: "1st", type: "null" }] }, /id must start with a letter/],
  [
    "unknown field",
    { elements: [{ id: "a", type: "null", color: "#FFFFFF" }] },
    /unexpected or missing fields/
  ],
  ["unknown style", { style: "neon" }, /unknown style preset/]
] as [string, Partial<SceneSpec>, RegExp][])
  test("scene validation refuses " + name, () => {
    assert.throws(
      () => compileScene({ ...spec(), ...broken }, fonts),
      (error: unknown) =>
        error instanceof MotionAgentError &&
        error.detail.code === "VALIDATION_FAILED" &&
        pattern.test(error.detail.message)
    );
  });

test("rigs expand into ordinary parented elements with valid keys", () => {
  const compiled = compileScene(
    {
      schemaVersion: 1,
      comp: { name: "Rigs", size: [1920, 1080], frameRate: 30, durationFrames: 150 },
      elements: [
        { id: "bg", type: "solid" },
        { id: "bike", type: "rig", rig: "bicycle", layout: { position: [960, 900] } },
        {
          id: "spin",
          type: "rig",
          rig: "loader",
          dots: 4,
          loopFrames: 60,
          layout: { position: [960, 300] }
        },
        {
          id: "label",
          type: "text",
          text: "Riding",
          size: 40,
          parent: "bike",
          layout: { position: [960, 600] }
        }
      ],
      animations: [
        { target: "bike", property: "opacity", keys: [{ frame: 0, value: 100, ease: "linear" }] }
      ]
    },
    fonts
  );
  const refs = compiled.operations
    .filter((op) => "ref" in op)
    .map((op) => (op as { ref: string }).ref);
  assert.ok(
    refs.includes("bike_rig") && refs.includes("bike_wheel_back") && refs.includes("bike_leg_left")
  );
  assert.equal(refs.filter((ref) => ref.startsWith("spin_dot_")).length, 4);
  // The rig id still works as a parent and as an animation target.
  assert.ok(
    compiled.operations.some(
      (op) =>
        op.op === "setParent" &&
        (op.layer as { ref: string }).ref === "label" &&
        (op.parent as { ref: string }).ref === "bike_rig"
    )
  );
  // Opacity on the rig reaches its visible parts and the parented label.
  const faded = compiled.operations
    .filter((op) => op.op === "setKeyframes" && op.property === "opacity")
    .map((op) => (op as { layer: { ref: string } }).layer.ref);
  assert.ok(faded.includes("bike_wheel_back") && faded.includes("label"), faded.join());
  assert.ok(!faded.includes("bike_rig"));
  // Rings: transparent fill plus an added stroke on the shape's group.
  assert.ok(
    compiled.operations.some(
      (op) =>
        op.op === "setStroke" &&
        (op.layer as { ref: string }).ref === "bike_wheel_back" &&
        "group" in op
    )
  );
  const dotKeys = compiled.operations.find(
    (op) => op.op === "setKeyframes" && (op.layer as { ref: string }).ref === "spin_dot_2"
  ) as { keys: { frame: number; value: number[]; incoming: { influence: number }[] }[] };
  assert.deepEqual(
    [dotKeys.keys[0]!.frame, dotKeys.keys[0]!.value, dotKeys.keys[1]!.incoming[0]!.influence],
    [0, [100, 100], 85]
  );
  assert.ok(
    dotKeys.keys.every((key, index, list) => index === 0 || key.frame > list[index - 1]!.frame)
  );
  assert.ok(
    dotKeys.keys.some((key) => key.frame === 60 && key.value[0] === 100),
    "next cycle starts at rest"
  );
  const context = planContext();
  context.layers = [];
  context.comp.layerCount = 0;
  context.comp.durationSeconds = 5;
  context.fonts = fonts;
  assert.equal(planProblem(editPlan(context, compiled.operations)), undefined);
});

test("shape outlines compile to stroke and fill-opacity operations", () => {
  const compiled = compileScene(
    {
      schemaVersion: 1,
      comp: { name: "Outline", size: [1920, 1080], frameRate: 30, durationFrames: 30 },
      elements: [
        {
          id: "ring",
          type: "shape",
          shape: "ellipse",
          size: [200, 200],
          fillOpacity: 0,
          stroke: { color: "accent", width: 6 }
        }
      ],
      animations: []
    },
    fonts
  );
  assert.deepEqual(compiled.operations.slice(1), [
    { op: "setFill", layer: { ref: "ring" }, vector: [1, 2], fill: { opacity: 0 } },
    {
      op: "setStroke",
      layer: { ref: "ring" },
      group: [1],
      index: 3,
      stroke: { color: STYLES.midnight.palette.accent, width: 6 }
    }
  ]);
});

test("curve tracks compile to custom influence keys; overshoot adds a settle key", () => {
  const curved = (animations: SceneSpec["animations"]) =>
    compileScene(
      {
        schemaVersion: 1,
        comp: { name: "Curves", size: [1920, 1080], frameRate: 30, durationFrames: 90 },
        elements: [{ id: "box", type: "shape", shape: "rect", size: [100, 100] }],
        animations
      },
      fonts
    );
  const keysOf = (compiled: ReturnType<typeof compileScene>, property: string) =>
    (
      compiled.operations.find((op) => op.op === "setKeyframes" && op.property === property) as {
        keys: {
          frame: number;
          value: unknown;
          incoming: { influence: number }[];
          outgoing: { influence: number }[];
        }[];
      }
    ).keys;
  const entrance = keysOf(
    curved([
      {
        target: "box",
        property: "position",
        curve: "outStrong",
        keys: [
          { frame: 0, value: [960, 640] },
          { frame: 13, value: [960, 540] }
        ]
      }
    ]),
    "position"
  );
  // Fast start, long landing: the curve eases the arrival, never the start.
  assert.deepEqual(
    entrance.map((key) => [key.outgoing[0]!.influence, key.incoming[0]!.influence]),
    [
      [0.1, 100 / 6],
      [100 / 6, 90]
    ]
  );
  const pop = keysOf(
    curved([
      {
        target: "box",
        property: "scale",
        curve: ["overshoot", "linear"],
        keys: [
          { frame: 0, value: [0, 0] },
          { frame: 10, value: [100, 100] },
          { frame: 40, value: [104, 104] }
        ]
      }
    ]),
    "scale"
  );
  assert.deepEqual(
    pop.map((key) => [key.frame, key.value]),
    [
      [0, [0, 0]],
      [6, [110, 110]],
      [10, [100, 100]],
      [40, [104, 104]]
    ]
  );
  assert.equal(pop[1]!.incoming.length, 3, "scale eases have three temporal dimensions");
  assert.deepEqual(
    pop.map((key) => key.incoming[0]!.influence),
    [100 / 6, 85, 60, 0.1]
  );
  for (const [animation, pattern] of [
    [
      {
        curve: "bouncy",
        keys: [
          { frame: 0, value: 0 },
          { frame: 9, value: 9 }
        ]
      },
      /name curves/
    ],
    [{ curve: ["out"], keys: [{ frame: 0, value: 0 }] }, /at least two keys/],
    [
      {
        curve: "out",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 9, value: 9 }
        ]
      },
      /\{frame, value\} only/
    ],
    [
      {
        curve: ["out"],
        keys: [
          { frame: 0, value: 0 },
          { frame: 5, value: 5 },
          { frame: 9, value: 9 }
        ]
      },
      /one name per segment/
    ],
    [
      {
        property: "opacity",
        curve: "overshoot",
        keys: [
          { frame: 0, value: 0 },
          { frame: 9, value: 100 }
        ]
      },
      /overshoot cannot be used on opacity/
    ],
    [
      {
        curve: "overshoot",
        keys: [
          { frame: 0, value: 0 },
          { frame: 3, value: 90 }
        ]
      },
      /at least 4 frames/
    ]
  ] as [Record<string, unknown>, RegExp][])
    assert.throws(
      () => curved([{ target: "box", property: "rotation", ...animation } as never]),
      (error: unknown) => error instanceof MotionAgentError && pattern.test(error.detail.message),
      JSON.stringify(animation)
    );
});

test("image elements compile to createImage with an optional fit box", () => {
  const compiled = compileScene(
    {
      schemaVersion: 1,
      comp: { name: "Logo", size: [1920, 1080], frameRate: 30, durationFrames: 60 },
      elements: [
        {
          id: "logo",
          type: "image",
          file: "C:\\Users\\K\\Desktop\\logo.png",
          size: [400, 300],
          layout: { align: { h: "center", v: "top" } }
        }
      ],
      animations: []
    },
    fonts
  );
  assert.deepEqual(compiled.operations[0], {
    op: "createImage",
    ref: "logo",
    name: "logo",
    file: "C:\\Users\\K\\Desktop\\logo.png",
    position: [960, 204],
    size: [400, 300]
  });
  assert.throws(
    () =>
      compileScene(
        {
          schemaVersion: 1,
          comp: { name: "Logo", size: [1920, 1080], frameRate: 30, durationFrames: 60 },
          elements: [{ id: "logo", type: "image", file: "\\\\server\\logo.png" }],
          animations: []
        },
        fonts
      ),
    /absolute local PNG\/JPEG path/
  );
  const macCompiled = compileScene(
    {
      schemaVersion: 1,
      comp: { name: "MacLogo", size: [1920, 1080], frameRate: 30, durationFrames: 60 },
      elements: [{ id: "logo", type: "image", file: "/Users/K/Desktop/logo.png" }],
      animations: []
    },
    fonts
  );
  assert.equal((macCompiled.operations[0] as { file: string }).file, "/Users/K/Desktop/logo.png");
});

test("opacity on a group or null is keyed on every visible descendant", () => {
  const fade = [
    { frame: 0, value: 0, ease: "linear" as const },
    { frame: 15, value: 100, ease: "easeOut" as const }
  ];
  const compiled = compileScene(
    spec({
      elements: [
        { id: "logo", type: "group" },
        { id: "inner", type: "null", parent: "logo" },
        { id: "mark", type: "shape", shape: "rect", size: [40, 40], parent: "inner" },
        { id: "word", type: "text", text: "Coeh", size: 60, parent: "logo" },
        { id: "empty", type: "group" }
      ],
      animations: [{ target: "logo", property: "opacity", keys: fade }]
    }),
    fonts
  );
  const fades = compiled.operations.filter((op) => op.op === "setKeyframes") as {
    layer: { ref: string };
    property: string;
    keys: unknown[];
  }[];
  assert.deepEqual(
    fades.map((op) => [op.layer.ref, op.property]),
    [
      ["mark", "opacity"],
      ["word", "opacity"]
    ]
  );
  assert.deepEqual(fades[0]!.keys, fade);
  assert.deepEqual(compiled.owners.slice(-2), ["logo", "logo"]);
  const refused = (animations: SceneSpec["animations"], message: RegExp) =>
    assert.throws(
      () =>
        compileScene(
          spec({
            elements: [
              { id: "logo", type: "group" },
              { id: "mark", type: "shape", shape: "rect", size: [40, 40], parent: "logo" },
              { id: "empty", type: "null" }
            ],
            animations
          }),
          fonts
        ),
      (error: unknown) =>
        error instanceof MotionAgentError &&
        error.detail.code === "VALIDATION_FAILED" &&
        message.test(error.message)
    );
  refused(
    [
      { target: "logo", property: "opacity", keys: fade },
      { target: "mark", property: "opacity", keys: fade }
    ],
    /mark would get opacity keys from both logo and mark/
  );
  refused(
    [{ target: "empty", property: "opacity", keys: fade }],
    /null empty has no visible children/
  );
});

test("text position keys name the visual middle like layout.position", () => {
  const compiled = compileScene(
    spec({
      elements: [
        { id: "title", type: "text", text: "SLIDE", size: 100, layout: { position: [960, 540] } },
        { id: "box", type: "shape", shape: "rect", size: [40, 40] }
      ],
      animations: [
        {
          target: "title",
          property: "position",
          curve: "outStrong",
          keys: [
            { frame: 0, value: [960, 640] },
            { frame: 15, value: [960, 540] }
          ]
        },
        {
          target: "box",
          property: "position",
          keys: [{ frame: 0, value: [960, 540], ease: "linear" }]
        }
      ]
    }),
    fonts
  );
  const created = compiled.operations[0] as { position: number[] };
  const keyed = compiled.operations.filter((op) => op.op === "setKeyframes") as {
    keys: { value: number[] }[];
  }[];
  // The settled key lands exactly where the static layout puts the baseline.
  assert.deepEqual(keyed[0]!.keys.at(-1)!.value, created.position);
  assert.deepEqual(keyed[0]!.keys[0]!.value, [960, 676]);
  assert.deepEqual(keyed[1]!.keys[0]!.value, [960, 540]);
});

test("scene element effects compile to addEffect and setEffectKeys with layer refs", () => {
  const compiled = compileScene(
    spec({
      elements: [
        { id: "map", type: "solid" },
        {
          id: "title",
          type: "text",
          text: "GLOW",
          size: 120,
          effects: [
            {
              effect: "ADBE Glo2",
              name: "Soft Glow",
              params: {
                "Glow Threshold": 180,
                "Glow Radius": 24,
                "Glow Colors": "Original Colors"
              },
              keys: {
                "Glow Intensity": [
                  { frame: 0, value: 0, ease: "linear" },
                  { frame: 15, value: 1.2, ease: "easeOut" }
                ]
              }
            },
            {
              effect: "ADBE Displacement Map",
              params: { "Displacement Map Layer": "map", "Max Horizontal Displacement": 20 }
            }
          ]
        }
      ],
      animations: []
    }),
    fonts
  );
  const adds = compiled.operations.filter((op) => op.op === "addEffect") as Record<
    string,
    unknown
  >[];
  const keys = compiled.operations.filter((op) => op.op === "setEffectKeys") as Record<
    string,
    unknown
  >[];
  assert.equal(adds.length, 2);
  assert.equal(keys.length, 1);
  assert.deepEqual(adds[0], {
    op: "addEffect",
    layer: { ref: "title" },
    effect: "ADBE Glo2",
    name: "Soft Glow",
    effectRef: "fx_0",
    params: {
      "ADBE Glo2-0002": 180,
      "ADBE Glo2-0003": 24,
      "ADBE Glo2-0007": 1
    }
  });
  assert.deepEqual(keys[0], {
    op: "setEffectKeys",
    layer: { ref: "title" },
    effect: { ref: "fx_0" },
    param: "ADBE Glo2-0004",
    keys: [
      { frame: 0, value: 0, ease: "linear" },
      { frame: 15, value: 1.2, ease: "easeOut" }
    ]
  });
  assert.deepEqual(adds[1], {
    op: "addEffect",
    layer: { ref: "title" },
    effect: "ADBE Displacement Map",
    params: {
      "ADBE Displacement Map-0001": { ref: "map" },
      "ADBE Displacement Map-0003": 20
    }
  });
  const plan = editPlan(planContext(), compiled.operations);
  assert.equal(planProblem(plan), undefined);
});

test("scene effects refuse unknown matchName, bad param, missing layer ref and over-budget effects", () => {
  const bad = (elements: SceneSpec["elements"], pattern: RegExp) =>
    assert.throws(
      () => compileScene(spec({ elements, animations: [] }), fonts),
      (error: unknown) => error instanceof MotionAgentError && pattern.test(error.detail.message)
    );
  bad(
    [{ id: "bg", type: "solid", effects: [{ effect: "ADBE NotARealEffect" }] }],
    /not a built-in effect/
  );
  bad(
    [{ id: "bg", type: "solid", effects: [{ effect: "ADBE Glo2", params: { Bogus: 1 } }] }],
    /has no parameter 'Bogus'/
  );
  bad(
    [
      {
        id: "bg",
        type: "solid",
        effects: [{ effect: "ADBE Glo2", params: { "Glow Threshold": 999 } }]
      }
    ],
    /0 to 255/
  );
  bad(
    [
      {
        id: "bg",
        type: "solid",
        effects: [{ effect: "ADBE Displacement Map", params: { "Displacement Map Layer": "nope" } }]
      }
    ],
    /unknown element nope/
  );
  bad(
    [
      {
        id: "bg",
        type: "solid",
        effects: Array.from({ length: 17 }, () => ({ effect: "ADBE Glo2" }))
      }
    ],
    /at most 16 effects per element/
  );
  bad(
    Array.from({ length: 5 }, (_, i) => ({
      id: "s" + i,
      type: "solid" as const,
      effects: Array.from({ length: 13 }, () => ({ effect: "ADBE Glo2" }))
    })),
    /at most 64 effect operations per scene/
  );
});

test("sceneProblem refuses Object.prototype property names as shape without throwing", () => {
  for (const shape of ["toString", "constructor", "__proto__", "valueOf", "hasOwnProperty"]) {
    const issue = sceneProblem(
      spec({
        elements: [{ id: "s", type: "shape", shape } as unknown as SceneSpec["elements"][number]]
      })
    );
    assert.equal(issue?.code, "VALIDATION_FAILED");
    assert.match(issue!.message, /shape is rect, ellipse, polygon or path/);
  }
});

test("bicycle rig scales crank speed and leg cadence to the comp frame rate", () => {
  for (const [frameRate, durationFrames, expectedLegFrames] of [
    [60, 121, [0, 30, 60, 90, 120]],
    [24, 49, [0, 12, 24, 36, 48]]
  ] as const) {
    const compiled = compileScene(
      {
        schemaVersion: 1,
        comp: { name: "Bike " + frameRate, size: [1920, 1080], frameRate, durationFrames },
        elements: [{ id: "bike", type: "rig", rig: "bicycle", layout: { position: [960, 900] } }],
        animations: []
      },
      fonts
    );
    const crank = compiled.operations.find(
      (op) => op.op === "setKeyframes" && (op.layer as { ref: string }).ref === "bike_crank"
    ) as { keys: { frame: number; value: number }[] };
    assert.deepEqual(
      crank.keys.map((key) => [key.frame, key.value]),
      [
        [0, 0],
        [durationFrames - 1, 720]
      ]
    );
    const leg = compiled.operations.find(
      (op) => op.op === "setKeyframes" && (op.layer as { ref: string }).ref === "bike_leg_left"
    ) as { keys: { frame: number; value: number }[] };
    assert.deepEqual(
      leg.keys.map((key) => key.frame),
      [...expectedLegFrames]
    );
  }
});
