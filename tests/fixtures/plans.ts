import {
  BATCH_CONTRACT,
  TEXT_DOCUMENT_PATH,
  PROPERTY_ALIASES,
  type PropertyAlias,
  type EditPlan,
  type PlanContext,
  type PlanOperation,
  type ProjectContext
} from "@motion-mcp/contracts";
export function planContext(fps = 30): PlanContext {
  return {
    schemaVersion: 1,
    hostSessionId: "fixture_session",
    revision: "r1-fixture",
    comp: {
      id: 12,
      width: 1920,
      height: 1080,
      frameRate: fps,
      frameDuration: 1 / fps,
      durationSeconds: 2,
      layerCount: 1
    },
    fonts: ["ArialMT"],
    layers: [
      {
        id: 431,
        parentId: null,
        type: "text",
        lightType: null,
        oneNode: null,
        locked: false,
        threeD: false,
        owned: false,
        trackMatte: null,
        timing: { startSeconds: 0, inSeconds: 0, outSeconds: 2 },
        properties: [
          ...BATCH_CONTRACT.properties.map((spec) => ({
            path: [...spec.path],
            value: spec.dimensions === 1 ? 100 : [100, 100],
            keys: [],
            expressionEnabled: false,
            dimensionsSeparated: false,
            canVaryOverTime: true,
            rovingKeys: false
          })),
          {
            path: [...TEXT_DOCUMENT_PATH],
            value: "Owner text",
            keys: [],
            expressionEnabled: false,
            dimensionsSeparated: false,
            canVaryOverTime: true,
            rovingKeys: false
          }
        ],
        vectors: null,
        effects: { complete: true, items: [] },
        maskItems: { complete: true, items: [] },
        textAnimators: { complete: true, items: [] }
      }
    ]
  };
}
export const title = {
  op: "createText",
  ref: "title",
  text: "HELLO",
  style: { font: "ArialMT", size: 120, fill: "#FFFFFF" },
  position: [960, 700]
} satisfies PlanOperation;
export const card = {
  op: "createShape",
  ref: "card",
  shape: "rect",
  size: [300, 200],
  fill: "#0080FF",
  position: [960, 540]
} satisfies PlanOperation;
export function editPlan(
  context: PlanContext,
  operations: PlanOperation[] = [structuredClone(title)]
): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId: context.comp.id, expectRevision: context.revision },
    intent: "Handwritten motion plan",
    assumptions: [],
    operations: structuredClone(operations)
  };
}
// Additional Stage 2 slices stay ordinary plans, compiled by the same core.
export function editingPlans(context: PlanContext): Record<string, EditPlan> {
  return {
    textEdits: editPlan(context, [
      { ...title, style: { font: context.fonts[0]!, size: 120, fill: "#FFFFFF" } },
      card,
      { ...card, ref: "temporary" },
      { op: "setText", layer: { ref: "title" }, text: "" },
      { op: "setText", layer: { ref: "title" }, text: "WELCOME ✓ 日本" },
      { op: "setTextStyle", layer: { ref: "title" }, style: { size: 96, fill: "#FF8000" } },
      { op: "setTextStyle", layer: { ref: "title" }, style: { font: context.fonts[0]! } },
      { op: "rename", layer: { ref: "title" }, name: "Welcome title" },
      { op: "setOrder", layer: { ref: "title" }, index: 1 },
      { op: "delete", layer: { ref: "temporary" } },
      { op: "setOrder", layer: { ref: "card" }, index: 2 }
    ]),
    customEase: editPlan(context, [
      card,
      ...BATCH_CONTRACT.properties.map((spec, index): PlanOperation => ({
        op: "setKeyframes",
        layer: { ref: "card" },
        property: (["anchorPoint", "position", "scale", "rotation", "opacity"] as const)[index]!,
        keys: [5, 15].map((frame) => ({
          frame,
          value: spec.dimensions === 1 ? frame + 45 : [frame + 45, frame * 2 + 40],
          ease: "custom",
          incoming: Array.from({ length: spec.temporalDimensions }, (_, i) => ({
            speed: frame === 5 ? 0 : 12 * (i + 1),
            influence: 20 + i * 10
          })),
          outgoing: Array.from({ length: spec.temporalDimensions }, (_, i) => ({
            speed: frame === 15 ? 0 : 7 * (i + 1),
            influence: 80 - i * 10
          }))
        }))
      }))
    ])
  };
}
export function timingPlans(context: PlanContext): Record<string, EditPlan> {
  const layer = { ref: "card" };
  const properties = Object.keys(PROPERTY_ALIASES) as PropertyAlias[];
  return {
    timedMotion: editPlan(context, [
      card,
      ...properties.map((property, index): PlanOperation => ({
        op: "setKeyframes",
        layer,
        property,
        keys: [0, 15].map((frame) => ({
          frame,
          value: index >= 3 ? (frame === 0 ? 10 : 70) : frame === 0 ? [10, 20] : [70, 80],
          ease: "custom",
          incoming: Array.from(
            { length: BATCH_CONTRACT.properties[index]!.temporalDimensions },
            () => ({ speed: frame === 0 ? 0 : 8, influence: 40 })
          ),
          outgoing: Array.from(
            { length: BATCH_CONTRACT.properties[index]!.temporalDimensions },
            () => ({ speed: frame === 0 ? 12 : 0, influence: 60 })
          )
        }))
      })),
      { op: "setTiming", layer, timing: { startFrame: 10 } },
      { op: "setTiming", layer, timing: { inFrame: 20, outFrame: 50 } },
      { op: "setTiming", layer, timing: { startFrame: 20 } },
      ...properties.flatMap((property, index): PlanOperation[] => [
        {
          op: "setKeyframes",
          layer,
          property,
          keys: [{ frame: 35, value: index >= 3 ? 70 : [70, 80], ease: "ease" }]
        },
        { op: "removeKeyframes", layer, property, frames: [20] }
      ]),
      { op: "setTiming", layer, timing: { startFrame: -10, inFrame: -30, outFrame: -10 } }
    ]),
    timingIntervals: editPlan(context, [
      card,
      { op: "setTiming", layer, timing: { inFrame: 150, outFrame: 180 } },
      { op: "setTiming", layer, timing: { inFrame: -90, outFrame: -60 } },
      { op: "setTiming", layer, timing: { startFrame: -30 } },
      { op: "setTiming", layer, timing: { startFrame: 30, inFrame: 5, outFrame: 30 } }
    ]),
    timingPartial: editPlan(context, [
      card,
      { op: "setTiming", layer, timing: { startFrame: 10 } },
      { op: "setTiming", layer, timing: { startFrame: 20 } },
      { op: "rename", layer, name: "Must not execute after fixed failure" }
    ])
  };
}
export function duplicatePlans(context: PlanContext): Record<string, EditPlan> {
  const layer = { ref: "card" };
  const keys = timingPlans(context)
    .timedMotion!.operations.filter((op) => op.op === "setKeyframes")
    .slice(0, 5);
  return {
    duplicateMotion: editPlan(context, [
      card,
      { ...card, ref: "parent", size: [10, 10] },
      { op: "setParent", layer, parent: { ref: "parent" } },
      ...keys,
      { op: "setTiming", layer, timing: { startFrame: 10 } },
      { op: "duplicate", layer, ref: "copy" },
      { op: "setTiming", layer, timing: { startFrame: 40 } },
      { op: "removeKeyframes", layer: { ref: "copy" }, property: "rotation", frames: [10, 25] },
      { op: "setProperty", layer: { ref: "copy" }, property: "rotation", value: 45 },
      { op: "duplicate", layer: { ref: "copy" }, ref: "second", name: "Second copy" },
      { op: "setTiming", layer: { ref: "copy" }, timing: { startFrame: 20 } },
      { op: "removeKeyframes", layer: { ref: "second" }, property: "opacity", frames: [10, 25] },
      { op: "setProperty", layer: { ref: "second" }, property: "opacity", value: 55 },
      { op: "delete", layer },
      { op: "setOrder", layer: { ref: "second" }, index: 1 }
    ]),
    duplicateResources: editPlan(context, [
      { op: "createNull", ref: "controller", position: [20, 30] },
      { op: "createSolid", ref: "solid", size: [64, 48], fill: "#123456", position: [100, 200] },
      { op: "setParent", layer: { ref: "solid" }, parent: { ref: "controller" } },
      { op: "duplicate", layer: { ref: "solid" }, ref: "solidCopy" },
      { op: "duplicate", layer: { ref: "controller" }, ref: "nullCopy" },
      { op: "duplicate", layer: { ref: "solidCopy" }, ref: "secondSolid" },
      {
        op: "setKeyframes",
        layer: { ref: "solidCopy" },
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 15, value: 100, ease: "easeIn" }
        ]
      }
    ]),
    duplicatePartial: editPlan(context, [
      title,
      { op: "duplicate", layer: { ref: "title" }, ref: "copy" },
      { op: "duplicate", layer: { ref: "copy" }, ref: "second" },
      { op: "setText", layer: { ref: "copy" }, text: "Changed copy" }
    ])
  };
}
// Paint fixtures address created shapes' known contents: group [1] holds the
// geometry at [1, 1] and its solid fill at [1, 2]; additions shift later items.
export function vectorStylePlans(context: PlanContext): Record<string, EditPlan> {
  const layer = { ref: "card" };
  return {
    paintEdits: editPlan(context, [
      card,
      { op: "setFill", layer, vector: [1, 2], fill: { color: "#FF5A36", opacity: 60 } },
      { op: "setStroke", layer, group: [1], index: 2, stroke: { color: "#FFFFFF", width: 6 } },
      { op: "setStroke", layer, vector: [1, 2], stroke: { opacity: 50, width: 12.5 } },
      { op: "setFill", layer, vector: [1, 3], fill: { color: "#112233" } },
      {
        op: "createShape",
        ref: "ring",
        shape: "ellipse",
        size: [120, 120],
        fill: "#336699",
        position: [400, 300]
      },
      {
        op: "setFill",
        layer: { ref: "ring" },
        group: [],
        index: 2,
        fill: { color: "#00FF00", opacity: 25 }
      },
      {
        op: "setStroke",
        layer: { ref: "ring" },
        group: [1],
        index: 3,
        stroke: { color: "#000000", width: 0, opacity: 0 }
      }
    ]),
    paintCopies: editPlan(context, [
      polygon,
      {
        op: "setStroke",
        layer: { ref: "polygon" },
        group: [1],
        index: 2,
        stroke: { color: "#FFFF00", width: 3, opacity: 80 }
      },
      { op: "duplicate", layer: { ref: "polygon" }, ref: "badgeCopy" },
      {
        op: "setStroke",
        layer: { ref: "badgeCopy" },
        vector: [1, 2],
        stroke: { color: "#FF0000" }
      },
      { op: "setFill", layer: { ref: "polygon" }, vector: [1, 3], fill: { color: "#00FFFF" } },
      {
        op: "setFill",
        layer: { ref: "badgeCopy" },
        group: [1],
        index: 1,
        fill: { color: "#0000FF" }
      }
    ]),
    paintPartial: editPlan(context, [
      card,
      { op: "setStroke", layer, group: [1], index: 2, stroke: { color: "#FFFFFF", width: 4 } },
      { op: "setFill", layer, vector: [1, 3], fill: { color: "#000000" } }
    ]),
    // Stroke details on an added stroke, then a later patch of two of them.
    strokeDetails: editPlan(context, [
      card,
      {
        op: "setStroke",
        layer,
        group: [1],
        index: 2,
        stroke: {
          color: "#FFFFFF",
          width: 6,
          lineCap: "round",
          lineJoin: "miter",
          miterLimit: 8,
          dashes: {
            pattern: [
              { dash: 10, gap: 4 },
              { dash: 2, gap: 6 }
            ],
            offset: 5
          }
        }
      },
      { op: "setStroke", layer, vector: [1, 2], stroke: { lineCap: "butt", miterLimit: 2 } }
    ]),
    // Non-miter joins (bevel, then round) without a miter limit.
    strokeJoins: editPlan(context, [
      card,
      {
        op: "setStroke",
        layer,
        group: [1],
        index: 2,
        stroke: { color: "#FFFFFF", width: 6, lineCap: "round", lineJoin: "bevel" }
      },
      { op: "setStroke", layer, vector: [1, 2], stroke: { lineJoin: "round" } }
    ])
  };
}
export function projectContext(): ProjectContext {
  return {
    schemaVersion: 1,
    hostSessionId: "fixture_session",
    revision: "r1-fixture_project",
    project: { itemCount: 0, activeItemId: null }
  };
}
function projectPlan(context: ProjectContext, operations: PlanOperation[]): EditPlan {
  return {
    schemaVersion: 1,
    target: { project: true, expectRevision: context.revision },
    intent: "Handwritten comp plan",
    assumptions: [],
    operations: structuredClone(operations)
  };
}
// Project-targeted plans create empty comps; later plans inspect and fill them.
export function projectPlans(context: ProjectContext): Record<string, EditPlan> {
  return {
    compCreation: projectPlan(context, [
      { op: "createComp", ref: "intro", size: [1920, 1080], frameRate: 30, durationFrames: 150 },
      {
        op: "createComp",
        ref: "film",
        name: "Film 23.976 ✓",
        size: [3840, 2160],
        frameRate: 24000 / 1001,
        durationFrames: 240,
        background: "#102030"
      },
      {
        op: "createComp",
        ref: "anamorphic",
        size: [1440, 1080],
        frameRate: 30000 / 1001,
        durationFrames: 120,
        pixelAspect: 4 / 3
      }
    ]),
    compBounds: projectPlan(context, [
      { op: "createComp", ref: "smallest", size: [4, 4], frameRate: 1, durationFrames: 1 },
      {
        op: "createComp",
        ref: "largest",
        size: [30000, 30000],
        frameRate: 999,
        durationFrames: 119880,
        pixelAspect: 100
      },
      {
        op: "createComp",
        ref: "narrow",
        size: [100, 30000],
        frameRate: 60,
        durationFrames: 7200,
        pixelAspect: 0.01
      }
    ]),
    compPartial: projectPlan(context, [
      { op: "createComp", ref: "first", size: [640, 360], frameRate: 25, durationFrames: 50 },
      { op: "createComp", ref: "second", size: [640, 360], frameRate: 25, durationFrames: 50 },
      { op: "createComp", ref: "third", size: [640, 360], frameRate: 25, durationFrames: 50 }
    ])
  };
}
// Precompose replaces moved layers' IDs; the returned map is the only link.
export function compositionPlans(context: PlanContext): Record<string, EditPlan> {
  return {
    precomposeMotion: editPlan(context, [
      card,
      title,
      { op: "setParent", layer: { ref: "title" }, parent: { ref: "card" } },
      {
        op: "setKeyframes",
        layer: { ref: "title" },
        property: "position",
        keys: [
          { frame: 0, value: [0, 40], ease: "easeOut" },
          { frame: 15, value: [0, -40], ease: "easeIn" }
        ]
      },
      {
        op: "precompose",
        layers: [{ ref: "card" }, { ref: "title" }],
        ref: "group",
        name: "Card group"
      },
      {
        op: "setKeyframes",
        layer: { ref: "group" },
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 10, value: 100, ease: "easeOut" }
        ]
      },
      { op: "setOrder", layer: { ref: "group" }, index: 1 }
    ]),
    precomposeNested: editPlan(context, [
      { ...card, ref: "a" },
      { ...card, ref: "b", size: [80, 80] },
      { op: "createNull", ref: "ctrl", position: [100, 100] },
      { op: "setParent", layer: { ref: "b" }, parent: { ref: "ctrl" } },
      { op: "precompose", layers: [{ ref: "b" }, { ref: "ctrl" }], ref: "inner" },
      { op: "precompose", layers: [{ ref: "inner" }, { ref: "a" }], ref: "outer" },
      { op: "rename", layer: { ref: "outer" }, name: "Outer group" }
    ]),
    precomposePartial: editPlan(context, [
      card,
      { op: "precompose", layers: [{ ref: "card" }], ref: "solo" },
      { op: "setProperty", layer: { ref: "solo" }, property: "rotation", value: 15 }
    ])
  };
}
export function resourcePlans(context: PlanContext): Record<string, EditPlan> {
  return {
    nativeResources: editPlan(context, [
      { op: "createNull", ref: "control", position: [100, 120] },
      {
        op: "createSolid",
        ref: "background",
        name: "Backdrop",
        size: [640, 360],
        fill: "#1234AB",
        position: [960, 540]
      },
      { op: "setParent", layer: { ref: "background" }, parent: { ref: "control" } },
      {
        op: "setKeyframes",
        layer: { ref: "control" },
        property: "position",
        keys: [
          { frame: 0, value: [100, 120], ease: "easeOut" },
          { frame: 15, value: [180, 160], ease: "easeIn" }
        ]
      },
      {
        op: "setKeyframes",
        layer: { ref: "background" },
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 15, value: 100, ease: "hold" }
        ]
      },
      { op: "setOrder", layer: { ref: "background" }, index: 2 }
    ]),
    resourcePartial: editPlan(context, [
      { op: "createSolid", ref: "partial", size: [64, 32], fill: "#FF8000", position: [20, 30] },
      { op: "rename", layer: { ref: "partial" }, name: "Not reached" }
    ]),
    solidBounds: editPlan(context, [
      { op: "createSolid", ref: "small", size: [4, 4], fill: "#00FF80", position: [-25, 50] },
      { op: "createSolid", ref: "wide", size: [30000, 4], fill: "#00FF80", position: [500, 0] },
      { op: "createSolid", ref: "tall", size: [4, 30000], fill: "#00FF80", position: [0, 500] },
      {
        op: "createSolid",
        ref: "same",
        name: "small",
        size: [4, 4],
        fill: "#00FF80",
        position: [-25, 50]
      },
      { op: "createNull", ref: "secondControl", name: "Other controller", position: [0, 0] }
    ])
  };
}
export const polygon = {
  op: "createShape",
  ref: "polygon",
  shape: "polygon",
  points: 6,
  radius: 70,
  fill: "#12AB34",
  position: [300, 400]
} satisfies PlanOperation;
export const curve = {
  op: "createShape",
  ref: "curve",
  shape: "path",
  geometry: {
    vertices: [
      [-50.5, -20.25],
      [80.125, 90.5]
    ],
    inTangents: [
      [5.5, -2.25],
      [-30.5, 40.25]
    ],
    outTangents: [
      [70.25, -15.5],
      [10.5, -8.25]
    ],
    closed: false
  },
  fill: "#AB1234",
  position: [600, 500]
} satisfies PlanOperation;
export function geometryPlans(context: PlanContext): Record<string, EditPlan> {
  return {
    editableGeometry: editPlan(context, [
      polygon,
      curve,
      {
        ...curve,
        ref: "closedCurve",
        name: "Closed curve ✓",
        geometry: {
          vertices: [
            [-50, -40],
            [60, -30],
            [30, 80]
          ],
          inTangents: [
            [10, 20],
            [-20, 30],
            [0, 0]
          ],
          outTangents: [
            [40, -20],
            [10, 30],
            [-40, -10]
          ],
          closed: true
        }
      },
      { op: "setParent", layer: { ref: "curve" }, parent: { ref: "polygon" } },
      { op: "setOrder", layer: { ref: "closedCurve" }, index: 1 },
      { op: "setProperty", layer: { ref: "polygon" }, property: "rotation", value: 45 },
      {
        op: "setKeyframes",
        layer: { ref: "curve" },
        property: "position",
        keys: [
          { frame: 0, value: [600, 500], ease: "easeOut" },
          { frame: 15, value: [700, 450], ease: "easeIn" }
        ]
      }
    ]),
    geometryBounds: editPlan(context, [
      { ...polygon, ref: "minimum", points: 3, radius: 1 },
      { ...polygon, ref: "maximum", points: 128, radius: 16000 },
      { ...polygon, ref: "fractional", points: 5, radius: 15999.12345 },
      {
        ...curve,
        ref: "extremes",
        geometry: {
          vertices: [
            [-16000, 16000],
            [16000, -16000]
          ],
          inTangents: [
            [-16000, 16000],
            [16000, -16000]
          ],
          outTangents: [
            [16000, -16000],
            [-16000, 16000]
          ],
          closed: false
        }
      },
      {
        ...curve,
        ref: "manyVertices",
        geometry: {
          vertices: Array.from({ length: 256 }, (_, i) => [
            Math.cos((i * Math.PI) / 128) * 16000,
            Math.sin((i * Math.PI) / 128) * 16000
          ]),
          inTangents: Array.from({ length: 256 }, () => [0, 0]),
          outTangents: Array.from({ length: 256 }, () => [0, 0]),
          closed: true
        }
      }
    ]),
    geometryPartial: editPlan(context, [polygon, curve])
  };
}
// The checkpoint fixtures are ordinary plans, not a second compiler/host API.
// Each uses only created refs so native tests never target owner artwork.
// Stage 4 key retiming on the inspected layer 431; native harnesses rebind the ID.
export function retimePlans(context: PlanContext): Record<string, EditPlan> {
  return {
    offsetLater: editPlan(context, [{ op: "offsetKeys", layer: { id: 431 }, frames: 7 }]),
    offsetEarlier: editPlan(context, [{ op: "offsetKeys", layer: { id: 431 }, frames: -5 }]),
    scaleSlower: editPlan(context, [
      { op: "scaleKeyTiming", layer: { id: 431 }, factor: 1.5, anchorFrame: 2 }
    ]),
    scaleMerge: editPlan(context, [
      { op: "scaleKeyTiming", layer: { id: 431 }, factor: 0.01, anchorFrame: 0 }
    ])
  };
}
export function handwrittenPlans(context: PlanContext): Record<string, EditPlan> {
  const text = {
    ...title,
    style: { font: context.fonts[0]!, size: 120, fill: "#FFFFFF" }
  } as PlanOperation;
  return {
    textSlide: editPlan(context, [
      text,
      {
        op: "setKeyframes",
        layer: { ref: "title" },
        property: "position",
        keys: [
          { frame: 0, value: [960, 700], ease: "easeOut" },
          { frame: 15, value: [960, 500], ease: "easeIn" }
        ]
      }
    ]),
    shapePop: editPlan(context, [
      card,
      {
        op: "setKeyframes",
        layer: { ref: "card" },
        property: "scale",
        keys: [
          { frame: 0, value: [0, 0], ease: "easeOut" },
          { frame: 8, value: [115, 115], ease: "ease" },
          { frame: 15, value: [100, 100], ease: "easeIn" }
        ]
      }
    ]),
    opacityFade: editPlan(context, [
      text,
      {
        op: "setKeyframes",
        layer: { ref: "title" },
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 15, value: 100, ease: "hold" }
        ]
      }
    ]),
    parentMove: editPlan(context, [
      { ...card, position: [300, 300] } as PlanOperation,
      { ...text, position: [60, 50] } as PlanOperation,
      { op: "setParent", layer: { ref: "title" }, parent: { ref: "card" }, keep: "values" },
      {
        op: "setKeyframes",
        layer: { ref: "card" },
        property: "position",
        keys: [
          { frame: 0, value: [300, 300], ease: "linear" },
          { frame: 15, value: [500, 300], ease: "easeIn" }
        ]
      }
    ]),
    multiLayer: editPlan(context, [
      text,
      card,
      {
        ...card,
        ref: "circle",
        shape: "ellipse",
        size: [100, 100],
        fill: "#FF8000",
        position: [300, 400]
      } as PlanOperation,
      { op: "setProperty", layer: { ref: "title" }, property: "rotation", value: 15 },
      {
        op: "setKeyframes",
        layer: { ref: "circle" },
        property: "anchorPoint",
        keys: [
          { frame: 0, value: [0, 0], ease: "ease" },
          { frame: 15, value: [10, 20], ease: "ease" }
        ]
      }
    ])
  };
}
// Stage 9b effect operations on created layers (fake AE and the native suite).
export function effectPlans(context: PlanContext): Record<string, EditPlan> {
  const layer = { ref: "card" };
  const bg = { ref: "bg" };
  return {
    effectEdits: editPlan(context, [
      card,
      {
        op: "addEffect",
        layer,
        effect: "Glow",
        effectRef: "glow",
        params: {
          "Glow Colors": "A & B Colors",
          "Glow Radius": 40,
          "Composite Original": "Behind",
          "Color A": "#ff8800"
        }
      },
      {
        op: "addEffect",
        layer,
        effect: "ADBE Gaussian Blur 2",
        effectRef: "blur",
        name: "Soft",
        params: { Blurriness: 12, "Repeat Edge Pixels": true }
      },
      {
        op: "setEffectKeys",
        layer,
        effect: { ref: "glow" },
        param: "Glow Radius",
        keys: [
          { frame: 0, value: 10, ease: "easeOut" },
          { frame: 20, value: 60, ease: "ease" }
        ]
      },
      {
        op: "setEffectKeys",
        layer,
        effect: { ref: "blur" },
        param: "Repeat Edge Pixels",
        keys: [
          { frame: 0, value: true, ease: "hold" },
          { frame: 10, value: false, ease: "hold" }
        ]
      },
      { op: "setEffectOrder", layer, effect: { ref: "blur" }, index: 1 },
      { op: "setEffectEnabled", layer, effect: { ref: "glow" }, enabled: false },
      { op: "setEffectParams", layer, effect: { ref: "blur" }, params: { Blurriness: 4 } },
      { op: "addEffect", layer, effect: "Drop Shadow", effectRef: "shadow" },
      { op: "removeEffect", layer, effect: { ref: "shadow" } }
    ]),
    effectLinks: editPlan(context, [
      { ...card, ref: "map", size: [200, 200], fill: "#808080", position: [100, 100] },
      { ...card, ref: "bg", size: [400, 300], fill: "#203040", position: [480, 270] },
      {
        op: "addEffect",
        layer: bg,
        effect: "Displacement Map",
        effectRef: "displace",
        params: {
          "Displacement Map Layer": { ref: "map" },
          "Use For Horizontal Displacement": "Luminance",
          "Max Horizontal Displacement": 30
        }
      },
      {
        op: "addEffect",
        layer: bg,
        effect: "ADBE Ramp",
        effectRef: "ramp",
        params: { "Start Color": "#112233", "End Color": "#AABBCC" }
      },
      {
        op: "setEffectKeys",
        layer: bg,
        effect: { ref: "ramp" },
        param: "Start of Ramp",
        keys: [
          { frame: 0, value: [0, 0], ease: "linear" },
          { frame: 20, value: [200, 150], ease: "easeIn" }
        ]
      },
      {
        op: "setEffectKeys",
        layer: bg,
        effect: { ref: "ramp" },
        param: "End Color",
        keys: [
          { frame: 0, value: "#000000", ease: "linear" },
          { frame: 10, value: "#FFFFFF", ease: "ease" }
        ]
      },
      {
        op: "setEffectParams",
        layer: bg,
        effect: { ref: "displace" },
        params: { "Displacement Map Layer": null }
      }
    ])
  };
}
// Stage 9b-4: an adjustment layer, blend mode, a hidden displacement map layer
// that is also a luma matte, all on created layers.
export function layerSwitchPlans(context: PlanContext): Record<string, EditPlan> {
  const art = { ref: "art" },
    map = { ref: "map" };
  return {
    layerSwitches: editPlan(context, [
      { ...card, ref: "map", name: "Map" },
      { ...card, ref: "art", name: "Art", fill: "#33c2ff" },
      { op: "createAdjustment", ref: "grade", name: "Grade" },
      { op: "setBlendMode", layer: art, mode: "screen" },
      { op: "setLayerEnabled", layer: map, enabled: false },
      {
        op: "addEffect",
        layer: art,
        effect: "ADBE Displacement Map",
        params: { "Displacement Map Layer": map }
      },
      { op: "setTrackMatte", layer: art, matte: map, type: "luma" }
    ])
  };
}
// Stage 14-1: trim paths (static and keyed draw-on), keyed fill/stroke colour,
// rectangle roundness, text tracking and left/center/right justification.
export function shapeTextPlans(context: PlanContext): Record<string, EditPlan> {
  const title = { ref: "title" },
    box = { ref: "box" };
  return {
    shapeText: editPlan(context, [
      {
        op: "createText",
        ref: "title",
        name: "Title",
        text: "DRAW ON",
        style: {
          font: context.fonts[0] ?? "ArialMT",
          size: 72,
          fill: "#FFFFFF",
          tracking: 40,
          justify: "center"
        },
        position: [960, 300]
      },
      {
        op: "setTextStyle",
        layer: title,
        style: { tracking: 120, justify: "right" }
      },
      {
        op: "createShape",
        ref: "box",
        name: "Box",
        shape: "rect",
        size: [480, 220],
        roundness: 24,
        fill: "#FF5A36",
        position: [960, 620]
      },
      {
        op: "setRoundness",
        layer: box,
        vector: [1, 1],
        roundness: 48
      },
      {
        op: "setFill",
        layer: box,
        vector: [1, 2],
        fill: {
          colorKeys: [
            { frame: 0, value: "#FF5A36", ease: "easeOut" },
            { frame: 15, value: "#33C2FF", ease: "easeIn" }
          ]
        }
      },
      {
        op: "setStroke",
        layer: box,
        group: [1],
        index: 3,
        stroke: { color: "#FFFFFF", width: 8, opacity: 100 }
      },
      {
        op: "setStroke",
        layer: box,
        vector: [1, 3],
        stroke: {
          colorKeys: [
            { frame: 0, value: "#FFFFFF", ease: "linear" },
            { frame: 15, value: "#FFE066", ease: "hold" }
          ]
        }
      },
      {
        op: "setTrimPaths",
        layer: box,
        group: [1],
        index: 4,
        trim: {
          start: 0,
          end: [
            { frame: 0, value: 0, ease: "easeOut" },
            { frame: 20, value: 100, ease: "easeIn" }
          ],
          offset: 45
        }
      }
    ])
  };
}
// Stage 17 item 9: setLayerSwitches on created layers (round-trip switches and lock-last).
export function layerSwitchesItemPlans(context: PlanContext): Record<string, EditPlan> {
  return {
    layerSwitches: editPlan(context, [
      { ...card, ref: "hero", name: "Hero Shape" },
      {
        op: "createSolid",
        ref: "plate",
        name: "Solid Plate",
        size: [640, 360],
        fill: "#224466",
        position: [960, 540]
      },
      {
        op: "setLayerSwitches",
        layer: { ref: "hero" },
        switches: {
          motionBlur: true,
          shy: true,
          solo: true,
          quality: "draft",
          label: 7
        }
      },
      {
        op: "setLayerSwitches",
        layer: { ref: "plate" },
        switches: {
          adjustmentLayer: true,
          quality: "wireframe",
          label: 16,
          locked: true
        }
      }
    ])
  };
}
// Stage 17 item 2: mask creation, patching, keyframing and removal on created layers.
export function maskPlans(context: PlanContext): Record<string, EditPlan> {
  const plate = { ref: "plate" } as const;
  const label = { ref: "label" } as const;
  const card = { ref: "card" } as const;
  return {
    maskShapesAndModes: editPlan(context, [
      {
        op: "createSolid",
        ref: "plate",
        name: "Masked plate",
        size: [600, 400],
        fill: "#2266CC",
        position: [960, 540]
      },
      {
        op: "createShape",
        ref: "card",
        name: "Masked shape",
        shape: "rect",
        size: [400, 300],
        fill: "#FF5A36",
        position: [500, 540]
      },
      {
        op: "createText",
        ref: "label",
        name: "Masked text",
        text: "MASK",
        style: { font: context.fonts[0]!, size: 96, fill: "#FFFFFF" },
        position: [960, 540]
      },
      {
        op: "addMask",
        layer: plate,
        ref: "mRect",
        mask: {
          shape: { rect: { x: 40, y: 30, width: 320, height: 200 } },
          mode: "add",
          inverted: false,
          feather: [12, 8],
          expansion: 6,
          opacity: 85,
          name: "Rect Mask"
        }
      },
      {
        op: "addMask",
        layer: plate,
        ref: "mEllipse",
        mask: {
          shape: { ellipse: { x: 100, y: 50, width: 200, height: 100 } },
          mode: "subtract",
          inverted: true,
          feather: [0, 0],
          expansion: -4,
          opacity: 60,
          name: "Hole"
        }
      },
      {
        op: "addMask",
        layer: plate,
        ref: "mPath",
        mask: {
          shape: {
            path: {
              vertices: [
                [0, 0],
                [200, 0],
                [100, 150]
              ],
              inTangents: [
                [-10, 0],
                [0, -10],
                [10, 0]
              ],
              outTangents: [
                [10, 0],
                [0, 10],
                [-10, 0]
              ],
              closed: true
            }
          },
          mode: "intersect"
        }
      },
      {
        op: "addMask",
        layer: card,
        ref: "mOpen",
        mask: {
          shape: {
            path: {
              vertices: [
                [-100, -50],
                [0, 50],
                [100, -50]
              ],
              closed: false
            }
          },
          mode: "none",
          name: "Open Guide"
        }
      },
      {
        op: "addMask",
        layer: label,
        ref: "mText",
        mask: {
          shape: { rect: { x: -200, y: -120, width: 400, height: 180 } },
          mode: "add"
        }
      },
      {
        op: "setMask",
        layer: plate,
        mask: { ref: "mRect" },
        patch: { mode: "lighten", opacity: 70, name: "Rect Patched" }
      }
    ]),
    maskWipeKeysAndRemove: editPlan(context, [
      {
        op: "createSolid",
        ref: "plate",
        name: "Wipe plate",
        size: [800, 400],
        fill: "#33AA77",
        position: [960, 540]
      },
      {
        op: "addMask",
        layer: plate,
        ref: "wipe",
        mask: {
          shape: { rect: { x: 0, y: 0, width: 10, height: 400 } },
          name: "Wipe"
        }
      },
      {
        op: "addMask",
        layer: plate,
        ref: "temp",
        mask: {
          shape: { rect: { x: 0, y: 0, width: 50, height: 50 } },
          name: "Temporary"
        }
      },
      {
        op: "setMaskKeys",
        layer: plate,
        mask: { ref: "wipe" },
        property: "path",
        keys: [
          { frame: 0, value: { rect: { x: 0, y: 0, width: 10, height: 400 } }, ease: "easeOut" },
          { frame: 15, value: { ellipse: { x: 0, y: 0, width: 800, height: 400 } }, ease: "easeIn" }
        ]
      },
      {
        op: "setMaskKeys",
        layer: plate,
        mask: { ref: "wipe" },
        property: "feather",
        keys: [
          { frame: 0, value: [0, 0] },
          { frame: 15, value: [40, 20], ease: "ease" }
        ]
      },
      {
        op: "setMaskKeys",
        layer: plate,
        mask: { ref: "wipe" },
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "hold" },
          { frame: 10, value: 100, ease: "linear" }
        ]
      },
      {
        op: "setMaskKeys",
        layer: plate,
        mask: { ref: "wipe" },
        property: "expansion",
        keys: [
          { frame: 0, value: -20, ease: "easeOut" },
          { frame: 15, value: 12, ease: "easeIn" }
        ]
      },
      { op: "removeMask", layer: plate, mask: { ref: "temp" } }
    ])
  };
}
// Stage 17 item 13: distribute (equal gaps) then align (comp centre) on created layers (D26).
export function alignPlans(context: PlanContext): Record<string, EditPlan> {
  const rect = (ref: string, size: [number, number], position: [number, number]) =>
    ({
      op: "createShape",
      ref,
      shape: "rect",
      size,
      fill: "#0080FF",
      position
    }) satisfies PlanOperation;
  const row = [{ ref: "a" }, { ref: "b" }, { ref: "c" }];
  return {
    align: editPlan(context, [
      rect("a", [100, 100], [200, 300]),
      rect("b", [200, 50], [700, 600]),
      rect("c", [60, 160], [1500, 200]),
      { op: "distribute", layers: row, axis: "x", by: "gaps" },
      { op: "align", layers: row, to: "comp", y: "center" }
    ])
  };
}
export function projectHousekeepingPlans(context: ProjectContext): Record<string, EditPlan> {
  return {
    createAndOrganize: projectPlan(context, [
      { op: "createFolder", ref: "rootA", name: "01 Comps" },
      { op: "createFolder", ref: "subB", name: "Nested", parent: { ref: "rootA" } },
      {
        op: "createComp",
        ref: "hero",
        name: "Hero Temp",
        size: [640, 360],
        frameRate: 30,
        durationFrames: 30
      },
      { op: "moveItems", items: [{ ref: "hero" }], to: { ref: "subB" } },
      { op: "renameItem", item: { ref: "hero" }, name: "Hero Final" },
      { op: "renameItem", item: { ref: "subB" }, name: "Sub Comps" }
    ])
  };
}
// Stage 17 item 3 (D24): setCompSettings patches the plan's target comp. The
// first plan mixes the patch with layer ops (no frameRate/durationFrames); the
// second changes timing and must stand alone in its plan.
// Stage 17 item 10 (D30): trusted data for the native time-ops harness. AE
// remaps only a source with duration, so every remapped, frozen or stretched
// layer is a placed comp layer: the harness creates that owned source comp and
// rebinds the placeholder comp id below before it applies the fixture. Solids
// are refused for remapping, which the harness asserts on its own plates.
const timeOpsSourceComp = 1;
export function timeOpsPlans(context: PlanContext): Record<string, EditPlan> {
  return {
    timeRemapKeys: editPlan(context, [
      {
        op: "placeComp",
        ref: "plate",
        comp: timeOpsSourceComp,
        name: "Remap plate",
        position: [960, 540]
      },
      {
        op: "setTimeRemap",
        layer: { ref: "plate" },
        enabled: true,
        keys: [
          { frame: 0, sourceFrame: 6 },
          { frame: 20, sourceFrame: 30, ease: "hold" },
          { frame: 50, sourceFrame: 12, ease: "linear" }
        ]
      }
    ]),
    freezeFrame: editPlan(context, [
      {
        op: "placeComp",
        ref: "plate",
        comp: timeOpsSourceComp,
        name: "Frozen plate",
        position: [960, 540]
      },
      { op: "freezeFrame", layer: { ref: "plate" }, frame: 12 }
    ]),
    timeStretch: editPlan(context, [
      {
        op: "placeComp",
        ref: "plate",
        comp: timeOpsSourceComp,
        name: "Stretched plate",
        position: [960, 540]
      },
      { op: "setTimeStretch", layer: { ref: "plate" }, percent: 50 }
    ]),
    // The bars sequenceLayers computes for its documented rule (first starts at
    // startFrame, each next one where the previous bar ends minus the overlap):
    // 0..10 then 9..14 with one frame of overlap. The macro itself expands in the
    // core, so the host only ever sees these setTiming steps.
    sequenceSteps: editPlan(context, [
      {
        op: "createSolid",
        ref: "one",
        name: "Sequence one",
        size: [320, 180],
        fill: "#228855",
        position: [480, 540]
      },
      {
        op: "createSolid",
        ref: "two",
        name: "Sequence two",
        size: [320, 180],
        fill: "#882255",
        position: [960, 540]
      },
      {
        op: "setTiming",
        layer: { ref: "one" },
        timing: { startFrame: 0, inFrame: 0, outFrame: 10 }
      },
      {
        op: "setTiming",
        layer: { ref: "two" },
        timing: { startFrame: 0, inFrame: 0, outFrame: 5 }
      },
      { op: "setTiming", layer: { ref: "two" }, timing: { startFrame: 9 } }
    ]),
    precomposeKept: editPlan(context, [
      {
        op: "placeComp",
        ref: "plate",
        comp: timeOpsSourceComp,
        name: "Kept plate",
        position: [960, 540]
      },
      {
        op: "setTimeRemap",
        layer: { ref: "plate" },
        enabled: true,
        keys: [
          { frame: 0, sourceFrame: 0 },
          { frame: 40, sourceFrame: 20 }
        ]
      },
      {
        op: "precompose",
        layers: [{ ref: "plate" }],
        ref: "kept",
        name: "Kept comp",
        moveAttributes: false
      },
      { op: "rename", layer: { ref: "kept" }, name: "Kept and renamed" }
    ])
  };
}
export function compSettingsPlans(context: PlanContext): Record<string, EditPlan> {
  return {
    compSettingsMixed: editPlan(context, [
      {
        op: "createSolid",
        ref: "plate",
        name: "Settings plate",
        size: [640, 360],
        fill: "#224466",
        position: [960, 540]
      },
      {
        op: "setCompSettings",
        patch: {
          background: "#101820",
          motionBlur: true,
          shutterAngle: 270,
          shutterPhase: -45,
          workArea: { startFrame: 6, endFrame: 48 }
        }
      },
      { op: "rename", layer: { ref: "plate" }, name: "Renamed plate" }
    ]),
    compSettingsTimingAlone: editPlan(context, [
      { op: "setCompSettings", patch: { frameRate: 24, durationFrames: 48, size: [1280, 720] } }
    ])
  };
}
// Stage 17 item 7 (D29): add, patch, key and remove shape modifiers in one plan.
// The first plan builds a repeater fan with a keyed offset and a Round Corners
// inside the shape group; the second patches static Offset Paths and Twist.
export function shapeModifierPlans(context: PlanContext): Record<string, EditPlan> {
  const badge = { ref: "badge" } as const;
  return {
    shapeModifiersMixed: editPlan(context, [
      {
        op: "createShape",
        ref: "badge",
        name: "Modifier badge",
        shape: "rect",
        size: [320, 180],
        roundness: 12,
        fill: "#FF5A36",
        position: [960, 540]
      },
      {
        op: "addShapeModifier",
        layer: badge,
        type: "repeater",
        params: {
          copies: 6,
          composite: "above",
          anchor: [10, 20],
          position: [0, -60],
          scale: [90, 90],
          rotation: -8,
          startOpacity: 100,
          endOpacity: 15
        }
      },
      {
        op: "addShapeModifier",
        layer: badge,
        group: [1],
        type: "roundCorners",
        params: { radius: 6 }
      },
      {
        op: "setShapeModifier",
        layer: badge,
        modifier: [2],
        type: "repeater",
        params: {
          offset: [
            { frame: 0, value: 0, ease: "easeOut" },
            { frame: 24, value: 60, ease: "easeIn" }
          ]
        }
      },
      { op: "removeShapeModifier", layer: badge, modifier: [1, 3] }
    ]),
    shapeModifiersStatic: editPlan(context, [
      {
        op: "createShape",
        ref: "badge",
        name: "Offset badge",
        shape: "ellipse",
        size: [240, 240],
        fill: "#33C2FF",
        position: [960, 540]
      },
      {
        op: "addShapeModifier",
        layer: badge,
        type: "offsetPaths",
        params: { amount: 24, lineJoin: "miter", miterLimit: 8, copies: 3, copyOffset: 30 }
      },
      {
        op: "setShapeModifier",
        layer: badge,
        modifier: [2],
        type: "offsetPaths",
        params: { amount: 40 }
      },
      {
        op: "addShapeModifier",
        layer: badge,
        type: "twist",
        params: {
          angle: [
            { frame: 0, value: 0, ease: "linear" },
            { frame: 30, value: 180, ease: "linear" }
          ],
          center: [0, 0]
        }
      },
      {
        op: "addShapeModifier",
        layer: badge,
        type: "zigZag",
        params: { size: 12, ridgesPerSegment: 3, points: "smooth" }
      },
      { op: "addShapeModifier", layer: badge, type: "puckerBloat", params: { amount: -35 } },
      { op: "addShapeModifier", layer: badge, type: "mergePaths", params: { mode: "add" } },
      {
        op: "addShapeModifier",
        layer: badge,
        type: "wigglePaths",
        params: {
          size: 9,
          detail: 3,
          points: "smooth",
          wigglesPerSecond: 2,
          correlation: 40,
          randomSeed: 7
        }
      }
    ])
  };
}

// Stage 17 item 4 (D27): transform control plans. They compile against the
// default fixture context (layer 431); native harnesses rebind the layer ID.
export function transformControlPlans(context: PlanContext): Record<string, EditPlan> {
  const layer = { id: 431 };
  return {
    keyframesReplace: editPlan(context, [
      {
        op: "setKeyframes",
        layer,
        property: "position",
        keys: [
          { frame: 0, value: [100, 100], ease: "linear" },
          { frame: 20, value: [400, 300], ease: "easeOut" }
        ]
      },
      {
        op: "setKeyframes",
        layer,
        property: "position",
        replace: true,
        keys: [
          { frame: 5, value: [200, 200], ease: "easeIn" },
          { frame: 25, value: [500, 400], ease: "ease" }
        ]
      },
      { op: "removeKeyframes", layer, property: "position", frames: [5] }
    ]),
    keyEaseInPlace: editPlan(context, [
      {
        op: "setKeyframes",
        layer,
        property: "rotation",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 10, value: 90, ease: "linear" },
          { frame: 20, value: 180, ease: "hold" }
        ]
      },
      { op: "setKeyEase", layer, property: "rotation", ease: "easeOut" },
      {
        op: "setKeyEase",
        layer,
        property: "rotation",
        frames: [10],
        ease: "custom",
        incoming: [{ speed: 12, influence: 40 }],
        outgoing: [{ speed: 0, influence: 40 }]
      }
    ]),
    spatialKeys: editPlan(context, [
      {
        op: "setKeyframes",
        layer,
        property: "position",
        replace: true,
        keys: [
          { frame: 0, value: [0, 0], ease: "linear", spatial: "linear" },
          {
            frame: 10,
            value: [100, 0],
            ease: "ease",
            spatial: "bezier",
            inTangent: [-20, 0],
            outTangent: [20, 0]
          },
          { frame: 20, value: [200, 100], ease: "ease", spatial: "auto" },
          { frame: 30, value: [300, 100], ease: "linear", spatial: "continuous" }
        ]
      }
    ]),
    separateDimensions: editPlan(context, [{ op: "setSeparateDimensions", layer, separate: true }]),
    joinDimensions: editPlan(context, [{ op: "setSeparateDimensions", layer, separate: false }]),
    autoOrientAlongPath: editPlan(context, [{ op: "setAutoOrient", layer, mode: "alongPath" }]),
    effectKeysCustom: editPlan(context, [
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
            incoming: [{ speed: 0, influence: 50 }],
            outgoing: [{ speed: 20, influence: 50 }]
          },
          { frame: 20, value: 40, ease: "easeOut" }
        ]
      }
    ])
  };
}

// Stage 17 item 5 (D28): a typewriter (characters, keyed offset, hold Source
// Text keys, then a selector patch) and a word reveal on box text with the
// style extensions, a per-character range patch and an animator removal.
export function textAnimatorPlans(context: PlanContext): Record<string, EditPlan> {
  return {
    typewriter: editPlan(context, [
      {
        op: "createText",
        ref: "title",
        name: "Typewriter title",
        text: "HELLO WORLD",
        style: { font: context.fonts[0]!, size: 120, fill: "#FFFFFF" },
        position: [960, 540]
      },
      {
        op: "addTextAnimator",
        layer: { ref: "title" },
        ref: "type",
        name: "Typewriter",
        properties: { opacity: 0, position: [0, -40] },
        selector: {
          basedOn: "characters",
          shape: "square",
          start: 0,
          end: 100,
          offset: [
            { frame: 0, value: 100, ease: "linear" },
            { frame: 24, value: 0, ease: "easeOut" }
          ]
        }
      },
      {
        op: "setTextAnimatorSelector",
        layer: { ref: "title" },
        animator: { ref: "type" },
        patch: { shape: "rampUp", end: 80 }
      },
      {
        op: "setTextKeys",
        layer: { ref: "title" },
        keys: [
          { frame: 0, text: "HELLO" },
          { frame: 30, text: "HELLO WORLD" }
        ]
      }
    ]),
    wordReveal: editPlan(context, [
      {
        op: "createText",
        ref: "box",
        name: "Box reveal",
        text: "WORD BY WORD",
        style: {
          font: context.fonts[0]!,
          size: 72,
          fill: "#FFE066",
          leading: 90,
          allCaps: true,
          baselineShift: 4,
          strokeColor: "#202020",
          strokeWidth: 3,
          strokeOverFill: false
        },
        box: { width: 800, height: 200 },
        position: [960, 540]
      },
      {
        op: "setTextStyle",
        layer: { ref: "box" },
        style: { leading: 100, applyStroke: true, strokeOverFill: true, smallCaps: false }
      },
      {
        op: "addTextAnimator",
        layer: { ref: "box" },
        ref: "reveal",
        name: "Word reveal",
        properties: { opacity: 0, scale: [100, 100], fillColor: "#33C2FF", tracking: 20 },
        selector: { basedOn: "words", shape: "rampDown", start: 0, end: 100, offset: 0 }
      },
      {
        op: "setTextRangeStyle",
        layer: { ref: "box" },
        start: 0,
        length: 4,
        style: { fill: "#FF5A36", smallCaps: true }
      },
      {
        op: "addTextAnimator",
        layer: { ref: "box" },
        ref: "ghost",
        properties: { rotation: 5 },
        selector: { basedOn: "charactersExcludingSpaces", start: 10, end: 90 }
      },
      { op: "removeTextAnimator", layer: { ref: "box" }, animator: { ref: "ghost" } }
    ])
  };
}
// Stage 17 item 12 (D34): importFile, placeItem, replaceSource, replaceFootage.
export function importPlans(
  pCtx: ProjectContext,
  cCtx: PlanContext
): { project: Record<string, EditPlan>; comp: Record<string, EditPlan> } {
  return {
    project: {
      importAndPlace: projectPlan(pCtx, [
        { op: "importFile", ref: "still", file: "C:\\temp\\fixture_a.png" },
        { op: "importFile", ref: "audio", file: "C:\\temp\\fixture_tone.wav" },
        {
          op: "importFile",
          ref: "seq",
          file: "C:\\temp\\fixture_seq_001.png",
          sequence: true,
          frameRate: 24
        },
        {
          op: "placeItem",
          ref: "lStill",
          comp: { id: cCtx.comp.id },
          item: { ref: "still" },
          name: "Placed Still",
          position: [640, 360],
          startFrame: 0
        },
        {
          op: "placeItem",
          ref: "lAudio",
          comp: { id: cCtx.comp.id },
          item: { ref: "audio" },
          name: "Placed Audio",
          startFrame: 5
        }
      ]),
      importSvg: projectPlan(pCtx, [
        { op: "importFile", ref: "vec", file: "C:\\temp\\fixture_icon.svg" }
      ]),
      replaceFootageFile: projectPlan(pCtx, [
        { op: "replaceFootage", item: { id: 500 }, file: "C:\\temp\\fixture_b.png" }
      ]),
      replaceFootageSeq: projectPlan(pCtx, [
        {
          op: "replaceFootage",
          item: { id: 500 },
          file: "C:\\temp\\fixture_seq_001.png",
          sequence: true
        }
      ])
    },
    comp: {
      placeAndSwap: editPlan(cCtx, [
        {
          op: "placeItem",
          ref: "clip",
          item: { id: 500 },
          name: "Swap Clip",
          position: [400, 300],
          startFrame: 2
        },
        { op: "replaceSource", layer: { ref: "clip" }, item: { id: 501 } }
      ])
    }
  };
}

// Stage 17 item 15 (D35): convertToShapes fixtures. The fixture comp's layer
// 431 is a text layer; vector-footage fixtures add a footage layer per test.
export function convertShapesPlans(context: PlanContext): Record<string, EditPlan> {
  return {
    convertTextWithRef: editPlan(context, [
      { op: "convertToShapes", layer: { id: 431 }, ref: "shapes" },
      { op: "rename", layer: { ref: "shapes" }, name: "Outlined title" }
    ]),
    convertTextNoRef: editPlan(context, [{ op: "convertToShapes", layer: { id: 431 } }])
  };
}
// Stage 17 item 6 (D32): star, multi-contour path with hole, and setShapeGeometry
// static/keyed/morph plans for fake AE and the compiled native AE harness.
export function shapeGeometryPlans(context: PlanContext): Record<string, EditPlan> {
  const outerSquare = {
    vertices: [
      [-120, -120],
      [120, -120],
      [120, 120],
      [-120, 120]
    ] as [number, number][],
    inTangents: [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0]
    ] as [number, number][],
    outTangents: [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0]
    ] as [number, number][],
    closed: true
  };
  const innerHole = {
    vertices: [
      [-50, -50],
      [50, -50],
      [50, 50],
      [-50, 50]
    ] as [number, number][],
    inTangents: [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0]
    ] as [number, number][],
    outTangents: [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0]
    ] as [number, number][],
    closed: true
  };
  const diamond = {
    vertices: [
      [0, -140],
      [140, 0],
      [0, 140],
      [-140, 0]
    ] as [number, number][],
    inTangents: [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0]
    ] as [number, number][],
    outTangents: [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0]
    ] as [number, number][],
    closed: true
  };
  const roundedDiamond = {
    vertices: [
      [0, -100],
      [100, 0],
      [0, 100],
      [-100, 0]
    ] as [number, number][],
    inTangents: [
      [-30, 0],
      [0, -30],
      [30, 0],
      [0, 30]
    ] as [number, number][],
    outTangents: [
      [30, 0],
      [0, 30],
      [-30, 0],
      [0, -30]
    ] as [number, number][],
    closed: true
  };
  return {
    starAndContours: editPlan(context, [
      {
        op: "createShape",
        ref: "star",
        name: "Five-point Star",
        shape: "star",
        points: 5,
        outerRadius: 160,
        innerRadius: 70,
        outerRoundness: 15,
        innerRoundness: 10,
        rotation: 18,
        fill: "#F5C542",
        position: [480, 540]
      },
      {
        op: "createShape",
        ref: "donut",
        name: "Square With Hole",
        shape: "path",
        contours: [outerSquare, innerHole],
        fill: "#33A1FD",
        position: [1440, 540]
      }
    ]),
    animatedGeometries: editPlan(context, [
      {
        op: "createShape",
        ref: "box",
        name: "Animated Rect",
        shape: "rect",
        size: [200, 120],
        roundness: 10,
        fill: "#E63946",
        position: [400, 300]
      },
      {
        op: "setShapeGeometry",
        layer: { ref: "box" },
        vector: [1, 1],
        geometry: {
          size: [
            { frame: 0, value: [200, 120], ease: "easeOut" },
            { frame: 15, value: [360, 180], ease: "easeIn" }
          ],
          roundness: [
            { frame: 0, value: 10, ease: "linear" },
            { frame: 15, value: 40, ease: "ease" }
          ]
        }
      },
      {
        op: "createShape",
        ref: "oval",
        name: "Animated Ellipse",
        shape: "ellipse",
        size: [140, 140],
        fill: "#2A9D8F",
        position: [960, 300]
      },
      {
        op: "setShapeGeometry",
        layer: { ref: "oval" },
        vector: [1, 1],
        geometry: {
          size: [
            { frame: 0, value: [140, 140], ease: "linear" },
            { frame: 15, value: [240, 100], ease: "hold" }
          ]
        }
      },
      {
        op: "createShape",
        ref: "poly",
        name: "Animated Polygon",
        shape: "polygon",
        points: 6,
        radius: 100,
        fill: "#E9C46A",
        position: [1520, 300]
      },
      {
        op: "setShapeGeometry",
        layer: { ref: "poly" },
        vector: [1, 1],
        geometry: {
          outerRadius: [
            { frame: 0, value: 100, ease: "easeOut" },
            { frame: 15, value: 180, ease: "easeIn" }
          ]
        }
      },
      {
        op: "createShape",
        ref: "starAnim",
        name: "Animated Star",
        shape: "star",
        points: 5,
        outerRadius: 150,
        innerRadius: 60,
        fill: "#F4A261",
        position: [640, 760]
      },
      {
        op: "setShapeGeometry",
        layer: { ref: "starAnim" },
        vector: [1, 1],
        geometry: {
          outerRadius: [
            { frame: 0, value: 150, ease: "linear" },
            { frame: 15, value: 210, ease: "ease" }
          ],
          innerRadius: [
            { frame: 0, value: 60, ease: "easeOut" },
            { frame: 15, value: 110, ease: "easeIn" }
          ]
        }
      },
      {
        op: "createShape",
        ref: "morph",
        name: "Path Morph",
        shape: "path",
        geometry: outerSquare,
        fill: "#9B5DE5",
        position: [1280, 760]
      },
      {
        op: "setShapeGeometry",
        layer: { ref: "morph" },
        vector: [1, 1],
        geometry: {
          path: [
            { frame: 0, value: outerSquare, ease: "easeOut" },
            { frame: 10, value: diamond, ease: "ease" },
            { frame: 20, value: roundedDiamond, ease: "easeIn" }
          ]
        }
      }
    ])
  };
}
// Stage 17 item 8 (D33): gradient fill and stroke additions, same-plan follow-up
// patches, radial highlight, stroke cap/join/miter and keyed gradient properties.
export function gradientPlans(context: PlanContext): Record<string, EditPlan> {
  const plan = (intent: string, operations: EditPlan["operations"]): EditPlan => ({
    schemaVersion: 1,
    target: { compId: context.comp.id, expectRevision: context.revision },
    intent,
    assumptions: ["Using inspected scratch comp"],
    operations
  });
  return {
    gradientFillAndStroke: plan("Add and edit gradient fill and stroke with keys", [
      {
        op: "createShape",
        ref: "gFillShape",
        name: "Gradient Fill Shape",
        shape: "rect",
        size: [320, 200],
        fill: "#112233",
        position: [640, 540]
      },
      {
        op: "setGradient",
        layer: { ref: "gFillShape" },
        group: [1],
        index: 2,
        kind: "fill",
        gradient: {
          type: "linear",
          start: [-120, 0],
          end: [120, 0],
          opacity: 85
        }
      },
      {
        op: "setGradient",
        layer: { ref: "gFillShape" },
        vector: [1, 2],
        gradient: {
          type: "radial",
          highlightLength: 45,
          highlightAngle: 30,
          start: [
            { frame: 0, value: [-100, -20], ease: "linear" },
            { frame: 15, value: [60, 40], ease: "easeOut" }
          ],
          end: [
            { frame: 0, value: [100, 20], ease: "easeIn" },
            { frame: 15, value: [180, -40], ease: "ease" }
          ]
        }
      },
      {
        op: "createShape",
        ref: "gStrokeShape",
        name: "Gradient Stroke Shape",
        shape: "ellipse",
        size: [280, 280],
        fill: "#223344",
        position: [1280, 540]
      },
      {
        op: "setGradient",
        layer: { ref: "gStrokeShape" },
        group: [1],
        index: 2,
        kind: "stroke",
        gradient: {
          type: "linear",
          start: [0, -140],
          end: [0, 140],
          opacity: [
            { frame: 0, value: 40, ease: "linear" },
            { frame: 15, value: 100, ease: "easeOut" }
          ],
          width: [
            { frame: 0, value: 8, ease: "easeIn" },
            { frame: 15, value: 24, ease: "ease" }
          ],
          lineCap: "round",
          lineJoin: "miter",
          miterLimit: 12
        }
      }
    ])
  };
}

// The inspected layer 431 as a 3D layer: Position is [x, y, z].
export function threeDContext(): PlanContext {
  const context = planContext();
  const layer = context.layers[0]!;
  layer.threeD = true;
  for (const property of layer.properties)
    if (["ADBE Position", "ADBE Anchor Point", "ADBE Scale"].includes(property.path[1]!))
      property.value = [100, 100, 100];
  for (const [name, value] of [
    ["ADBE Rotate X", 0],
    ["ADBE Rotate Y", 0],
    ["ADBE Orientation", [0, 0, 0]]
  ] as const)
    layer.properties.push({
      ...structuredClone(layer.properties[3]!),
      path: ["ADBE Transform Group", name],
      value: typeof value === "number" ? value : [...value]
    });
  return context;
}
export function threeDPlans(context: PlanContext): Record<string, EditPlan> {
  const layer = { id: 431 };
  return {
    threeDStatic: editPlan(context, [
      { op: "rename", layer, name: "Depth card" },
      { op: "setBlendMode", layer, mode: "screen" },
      { op: "setLayerEnabled", layer, enabled: false },
      { op: "setGuideLayer", layer, guide: true },
      { op: "setTiming", layer, timing: { inFrame: 5, outFrame: 50 } },
      { op: "setProperty", layer, property: "position", value: [300, 200, -450] },
      { op: "setProperty", layer, property: "opacity", value: 60 },
      { op: "addEffect", layer, effect: "ADBE Gaussian Blur 2", params: { Blurriness: 7 } }
    ]),
    threeDKeys: editPlan(context, [
      {
        op: "setKeyframes",
        layer,
        property: "position",
        keys: [
          { frame: 0, value: [0, 0, 900], ease: "easeOut" },
          { frame: 20, value: [100, 50, 0], ease: "easeIn" },
          { frame: 30, value: [100, 50, -80], ease: "linear" }
        ]
      },
      { op: "removeKeyframes", layer, property: "position", frames: [30] },
      { op: "setKeyEase", layer, property: "position", frames: [20], ease: "ease" }
    ]),
    threeDTransform: editPlan(context, [
      { op: "setProperty", layer, property: "anchorPoint", value: [10, 20, 30] },
      { op: "setProperty", layer, property: "scale", value: [50, 60, 70] },
      { op: "setProperty", layer, property: "rotation", value: 15 },
      { op: "setProperty", layer, property: "rotationX", value: -20 },
      { op: "setProperty", layer, property: "orientation", value: [10, 20, 30] },
      {
        op: "setKeyframes",
        layer,
        property: "position",
        replace: true,
        keys: [
          {
            frame: 0,
            value: [0, 0, 0],
            ease: "ease",
            spatial: "bezier",
            outTangent: [50, 0, -40]
          },
          { frame: 30, value: [400, 0, 300], ease: "ease", spatial: "linear" }
        ]
      }
    ])
  };
}
// A 2D layer switched to 3D and flipped in one plan.
export function threeDFlipPlan(context: PlanContext): EditPlan {
  const layer = { id: 431 };
  return editPlan(context, [
    { op: "setLayerSwitches", layer, switches: { threeD: true } },
    {
      op: "setKeyframes",
      layer,
      property: "rotationY",
      keys: [
        { frame: 0, value: 0, ease: "ease" },
        { frame: 30, value: 180, ease: "ease" }
      ]
    },
    { op: "setProperty", layer, property: "anchorPoint", value: [0, 0, 5] },
    { op: "setAutoOrient", layer, mode: "towardCamera" }
  ]);
}
// Cameras, lights and their lens, light and material options. The context
// holds an existing spot light with Falloff None (id 431) and an existing 2D
// solid (id 432) for the plans that target inspected layers; the real-AE
// harness rebinds those ids to its own scratch layers.
export function camerasLightsContext(): PlanContext {
  const context = planContext();
  const lightOption = (matchName: string, value: number) => ({
    path: ["ADBE Light Options Group", matchName],
    value,
    keys: [],
    expressionEnabled: false,
    dimensionsSeparated: false,
    canVaryOverTime: true,
    rovingKeys: false
  });
  context.comp.layerCount = 2;
  context.layers = [
    {
      id: 431,
      parentId: null,
      type: "light",
      lightType: "spot",
      oneNode: null,
      locked: false,
      threeD: false,
      owned: false,
      trackMatte: null,
      timing: { startSeconds: 0, inSeconds: 0, outSeconds: context.comp.durationSeconds },
      properties: [
        lightOption("ADBE Light Intensity", 100),
        lightOption("ADBE Light Falloff Type", 1),
        lightOption("ADBE Light Falloff Start", 500),
        lightOption("ADBE Light Falloff Distance", 500)
      ],
      vectors: null,
      effects: null,
      maskItems: null,
      textAnimators: null
    },
    {
      id: 432,
      parentId: null,
      type: "footage",
      lightType: null,
      oneNode: null,
      locked: false,
      threeD: false,
      owned: false,
      trackMatte: null,
      timing: { startSeconds: 0, inSeconds: 0, outSeconds: context.comp.durationSeconds },
      properties: [],
      vectors: null,
      effects: { complete: true, items: [] },
      maskItems: { complete: true, items: [] },
      textAnimators: null
    }
  ];
  return context;
}
export function camerasLightsPlans(context: PlanContext): Record<string, EditPlan> {
  const light = { id: 431 };
  const solid = { id: 432 };
  return {
    // A camera with the documented defaults (zoom, position, point of interest).
    cameraDefaults: editPlan(context, [{ op: "createCamera", ref: "cam", name: "Default cam" }]),
    // A one-node camera with its own position and zoom.
    oneNodeCamera: editPlan(context, [
      {
        op: "createCamera",
        ref: "one",
        name: "One node",
        position: [300, 200, -1500],
        zoom: 1200,
        oneNode: true
      }
    ]),
    // All four light types with intensity and color.
    lightTypes: editPlan(context, [
      {
        op: "createLight",
        ref: "par",
        name: "Parallel",
        type: "parallel",
        intensity: 80,
        color: "#FF0000"
      },
      {
        op: "createLight",
        ref: "spot",
        name: "Spot",
        type: "spot",
        intensity: 120,
        color: "#00FF00",
        position: [300, 400, -500],
        pointOfInterest: [960, 540, 0]
      },
      {
        op: "createLight",
        ref: "point",
        name: "Point",
        type: "point",
        intensity: 60,
        color: "#0000FF"
      },
      {
        op: "createLight",
        ref: "amb",
        name: "Ambient",
        type: "ambient",
        intensity: 50,
        color: "#FFFF00"
      }
    ]),
    // Keys on lens and light options, all on refs created in this plan. The
    // depthOfField keys omit the ease: hold-only options compile it to hold.
    optionKeys: editPlan(context, [
      { op: "createCamera", ref: "cam", name: "Keyed cam" },
      {
        op: "setKeyframes",
        layer: { ref: "cam" },
        property: "zoom",
        keys: [
          { frame: 0, value: 2000, ease: "easeOut" },
          { frame: 20, value: 3000, ease: "easeIn" }
        ]
      },
      {
        op: "setKeyframes",
        layer: { ref: "cam" },
        property: "focusDistance",
        keys: [
          { frame: 0, value: 2000, ease: "linear" },
          { frame: 20, value: 2600, ease: "linear" }
        ]
      },
      {
        op: "setKeyframes",
        layer: { ref: "cam" },
        property: "depthOfField",
        keys: [
          { frame: 0, value: 0 },
          { frame: 10, value: 1 }
        ]
      },
      { op: "createLight", ref: "lit", name: "Keyed light", type: "spot" },
      {
        op: "setKeyframes",
        layer: { ref: "lit" },
        property: "lightIntensity",
        keys: [
          { frame: 0, value: 100, ease: "linear" },
          { frame: 15, value: 250, ease: "linear" }
        ]
      },
      {
        op: "setKeyframes",
        layer: { ref: "lit" },
        property: "lightColor",
        keys: [
          { frame: 0, value: "#FF0000", ease: "linear" },
          { frame: 15, value: "#0000FF", ease: "linear" }
        ]
      }
    ]),
    // Falloff options on an existing light whose Falloff is None: the plan
    // turns Falloff on earlier in the same plan.
    existingLightFalloff: editPlan(context, [
      { op: "setProperty", layer: light, property: "lightFalloff", value: 2 },
      { op: "setProperty", layer: light, property: "falloffRadius", value: 300 },
      { op: "setProperty", layer: light, property: "falloffDistance", value: 700 }
    ]),
    // Material options on an existing 2D solid switched to 3D in the same plan.
    existingSolidMaterial: editPlan(context, [
      { op: "setLayerSwitches", layer: solid, switches: { threeD: true } },
      { op: "setProperty", layer: solid, property: "castsShadows", value: 1 },
      { op: "setProperty", layer: solid, property: "acceptsShadows", value: 1 },
      { op: "setProperty", layer: solid, property: "ambient", value: 40 },
      { op: "setProperty", layer: solid, property: "metal", value: 60 }
    ]),
    // A duplicate of a created light keeps its type and values.
    duplicateLight: editPlan(context, [
      {
        op: "createLight",
        ref: "orig",
        name: "Original light",
        type: "point",
        intensity: 75,
        color: "#33CCFF",
        position: [400, 300, -600]
      },
      { op: "duplicate", layer: { ref: "orig" }, ref: "copy", name: "Copied light" }
    ])
  };
}
// An expression on a light option; the compile script opens the server-side
// expressions gate for this plan like the ExpressionsPresets fixtures.
export function camerasLightsExpressionPlan(context: PlanContext): EditPlan {
  return editPlan(context, [
    { op: "createLight", ref: "expr", name: "Expression light", type: "spot" },
    {
      op: "setExpression",
      layer: { ref: "expr" },
      property: "lightIntensity",
      expression: "100 + 50 * Math.sin(time * 2)"
    }
  ]);
}
