import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BATCH_CONTRACT,
  DETAIL_OPERATIONS,
  batchProblem,
  contextProblem,
  planProblem,
  vectorsProblem,
  type BezierGeometry,
  type EditPlan,
  type HostReply,
  type HostRequest,
  type PlanContext,
  type PlanOperation,
  type VectorItemState
} from "@motion-mcp/contracts";
import {
  capturePlanContext,
  checkFrames,
  checkTargets,
  compilePlan,
  validatePlan,
  type PlanHost
} from "@motion-mcp/core";
import { editPlan, planContext, shapeGeometryPlans } from "../../fixtures/plans";

const SQUARE: BezierGeometry = {
  vertices: [
    [-100, -100],
    [100, -100],
    [100, 100],
    [-100, 100]
  ],
  inTangents: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  outTangents: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  closed: true
};
const HOLE: BezierGeometry = {
  vertices: [
    [-40, -40],
    [40, -40],
    [40, 40],
    [-40, 40]
  ],
  inTangents: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  outTangents: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  closed: true
};
const TRIANGLE: BezierGeometry = {
  vertices: [
    [0, -100],
    [100, 100],
    [-100, 100]
  ],
  inTangents: [
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  outTangents: [
    [0, 0],
    [0, 0],
    [0, 0]
  ],
  closed: true
};
const OPEN_FOUR: BezierGeometry = { ...SQUARE, closed: false };

function shapeContext(items: VectorItemState[], complete = true): PlanContext {
  const ctx = planContext();
  ctx.layers.push({
    id: 500,
    parentId: null,
    type: "shape",
    lightType: null,
    oneNode: null,
    locked: false,
    threeD: false,
    owned: true,
    timing: { startSeconds: 0, inSeconds: 0, outSeconds: ctx.comp.durationSeconds },
    properties: ctx.layers[0]!.properties.slice(0, 5),
    vectors: complete ? { complete: true, items } : { complete: false, items: [] },
    effects: { complete: true, items: [] },
    maskItems: { complete: true, items: [] },
    textAnimators: null,
    trackMatte: null
  });
  ctx.comp.layerCount = ctx.layers.length;
  return ctx;
}

const val = <T>(value: T, keyed = false, expressionEnabled = false) => ({
  value,
  keyed,
  expressionEnabled,
  ...(keyed ? { keys: 2 } : {})
});

test("setShapeGeometry is registered in DETAIL_OPERATIONS", () => {
  assert.ok((DETAIL_OPERATIONS as readonly string[]).includes("setShapeGeometry"));
});

test("createShape star validates bounds and refuses innerRadius > outerRadius", () => {
  const ctx = planContext();
  const valid = shapeGeometryPlans(ctx).starAndContours!;
  assert.equal(planProblem(valid), undefined);
  assert.equal(validatePlan(valid, ctx), undefined);
  const compiled = compilePlan(valid, ctx);
  assert.equal(batchProblem(compiled.batch), undefined);

  const badCases: [string, Record<string, unknown>, string][] = [
    ["innerRadius > outerRadius", { points: 5, outerRadius: 50, innerRadius: 80 }, "INVALID_VALUE"],
    ["points < 3", { points: 2, outerRadius: 100, innerRadius: 50 }, "INVALID_VALUE"],
    ["points > 128", { points: 129, outerRadius: 100, innerRadius: 50 }, "INVALID_VALUE"],
    ["fractional points", { points: 5.5, outerRadius: 100, innerRadius: 50 }, "INVALID_VALUE"],
    ["outerRadius < 1", { points: 5, outerRadius: 0.5, innerRadius: 0.2 }, "INVALID_VALUE"],
    [
      "outerRoundness > 100",
      { points: 5, outerRadius: 100, innerRadius: 50, outerRoundness: 101 },
      "INVALID_VALUE"
    ],
    [
      "innerRoundness < 0",
      { points: 5, outerRadius: 100, innerRadius: 50, innerRoundness: -1 },
      "INVALID_VALUE"
    ],
    [
      "rotation out of bounds",
      { points: 5, outerRadius: 100, innerRadius: 50, rotation: 400000 },
      "INVALID_VALUE"
    ]
  ];
  for (const [label, fields, code] of badCases) {
    const plan = editPlan(ctx, [
      {
        op: "createShape",
        ref: "s",
        shape: "star",
        fill: "#FFFFFF",
        position: [100, 100],
        ...fields
      } as unknown as PlanOperation
    ]);
    const issue = planProblem(plan);
    assert.equal(issue?.code, code, label);
  }
});

test("createShape path accepts contours (2-32, <=1024 verts) and fillRule, refuses geometry+contours", () => {
  const ctx = planContext();
  const okPlan = editPlan(ctx, [
    {
      op: "createShape",
      ref: "donut",
      shape: "path",
      contours: [SQUARE, HOLE],
      fillRule: "nonZero",
      fill: "#112233",
      position: [500, 500]
    },
    {
      op: "setShapeGeometry",
      layer: { ref: "donut" },
      vector: [1, 2],
      geometry: { path: HOLE }
    },
    {
      op: "setFill",
      layer: { ref: "donut" },
      vector: [1, 3],
      fill: { opacity: 80 }
    }
  ]);
  assert.equal(planProblem(okPlan), undefined);
  assert.equal(validatePlan(okPlan, ctx), undefined);

  // Both geometry and contours refused.
  const both = editPlan(ctx, [
    {
      op: "createShape",
      ref: "bad",
      shape: "path",
      geometry: SQUARE,
      contours: [SQUARE, HOLE],
      fill: "#112233",
      position: [0, 0]
    } as unknown as PlanOperation
  ]);
  assert.equal(planProblem(both)?.code, "INVALID_VALUE");

  // Neither geometry nor contours refused.
  const neither = editPlan(ctx, [
    {
      op: "createShape",
      ref: "bad",
      shape: "path",
      fill: "#112233",
      position: [0, 0]
    } as unknown as PlanOperation
  ]);
  assert.equal(planProblem(neither)?.code, "INVALID_VALUE");

  // Single contour refused (min 2).
  const oneContour = editPlan(ctx, [
    {
      op: "createShape",
      ref: "bad",
      shape: "path",
      contours: [SQUARE],
      fill: "#112233",
      position: [0, 0]
    }
  ]);
  assert.equal(planProblem(oneContour)?.code, "INVALID_VALUE");

  // >1024 total vertices refused with LIMIT_EXCEEDED.
  const bigContour: BezierGeometry = {
    vertices: Array.from({ length: 200 }, (_, i) => [i, 0]),
    inTangents: Array.from({ length: 200 }, () => [0, 0]),
    outTangents: Array.from({ length: 200 }, () => [0, 0]),
    closed: true
  };
  const tooManyVerts = editPlan(ctx, [
    {
      op: "createShape",
      ref: "big",
      shape: "path",
      contours: [bigContour, bigContour, bigContour, bigContour, bigContour, bigContour],
      fill: "#112233",
      position: [0, 0]
    }
  ]);
  assert.equal(planProblem(tooManyVerts)?.code, "LIMIT_EXCEEDED");

  // Invalid fillRule refused.
  const badRule = editPlan(ctx, [
    {
      op: "createShape",
      ref: "bad",
      shape: "path",
      contours: [SQUARE, HOLE],
      fillRule: "winding" as "evenOdd",
      fill: "#112233",
      position: [0, 0]
    }
  ]);
  assert.equal(planProblem(badRule)?.code, "INVALID_VALUE");
});

test("setShapeGeometry validates all item kinds, keys, path morph parity, and refusals", () => {
  const ctx = planContext();
  const animPlan = shapeGeometryPlans(ctx).animatedGeometries!;
  assert.equal(planProblem(animPlan), undefined);
  assert.equal(validatePlan(animPlan, ctx), undefined);
  const { batch } = compilePlan(animPlan, ctx);
  assert.equal(batchProblem(batch), undefined);

  // Structural checks include setShapeGeometry targets and key frames.
  const targets = checkTargets(batch.operations, {
    box: 1,
    oval: 2,
    poly: 3,
    starAnim: 4,
    morph: 5
  });
  assert.ok(targets.includes(1) && targets.includes(5));
  const frames = checkFrames(batch.operations, 90, 0);
  assert.deepEqual(frames, [0, 10, 15, 20]);

  // Path morph mismatched vertex count refused with clear message.
  const badMorphVerts = editPlan(ctx, [
    {
      op: "createShape",
      ref: "p",
      shape: "path",
      geometry: SQUARE,
      fill: "#FFFFFF",
      position: [0, 0]
    },
    {
      op: "setShapeGeometry",
      layer: { ref: "p" },
      vector: [1, 1],
      geometry: {
        path: [
          { frame: 0, value: SQUARE, ease: "linear" },
          { frame: 10, value: TRIANGLE, ease: "linear" }
        ]
      }
    }
  ]);
  const vertErr = planProblem(badMorphVerts);
  assert.equal(vertErr?.code, "INVALID_VALUE");
  assert.match(vertErr?.message ?? "", /same vertex count and closed flag/i);

  // Path morph mismatched closed flag refused with clear message.
  const badMorphClosed = editPlan(ctx, [
    {
      op: "createShape",
      ref: "p",
      shape: "path",
      geometry: SQUARE,
      fill: "#FFFFFF",
      position: [0, 0]
    },
    {
      op: "setShapeGeometry",
      layer: { ref: "p" },
      vector: [1, 1],
      geometry: {
        path: [
          { frame: 0, value: SQUARE, ease: "linear" },
          { frame: 10, value: OPEN_FOUR, ease: "linear" }
        ]
      }
    }
  ]);
  const closedErr = planProblem(badMorphClosed);
  assert.equal(closedErr?.code, "INVALID_VALUE");
  assert.match(closedErr?.message ?? "", /same vertex count and closed flag/i);
});

test("setShapeGeometry refuses wrong item kind, polygon inner radii, keyed static writes, expressions, and retime conflicts", () => {
  const ctx = shapeContext([
    { path: [1], matchName: BATCH_CONTRACT.shapes.group },
    {
      path: [1, 1],
      matchName: BATCH_CONTRACT.shapes.rect,
      size: val([100, 100] as [number, number], true),
      position: val([0, 0] as [number, number], false, true),
      roundness: val(0)
    },
    {
      path: [1, 2],
      matchName: BATCH_CONTRACT.shapes.polygon,
      starType: "polygon",
      points: val(6),
      position: val([0, 0] as [number, number]),
      rotation: val(0),
      outerRadius: val(100),
      outerRoundness: val(0)
    },
    {
      path: [1, 3],
      matchName: BATCH_CONTRACT.shapes.fill,
      color: val([1, 1, 1]),
      opacity: val(100),
      fillRule: "nonZero"
    }
  ]);

  // Static write on keyed rect size refuses INVALID_VALUE.
  assert.equal(
    validatePlan(
      editPlan(ctx, [
        {
          op: "setShapeGeometry",
          layer: { id: 500 },
          vector: [1, 1],
          geometry: { size: [200, 200] }
        }
      ]),
      ctx
    )?.code,
    "INVALID_VALUE"
  );
  // Keyed write on keyed rect size succeeds (replaces keys).
  assert.equal(
    validatePlan(
      editPlan(ctx, [
        {
          op: "setShapeGeometry",
          layer: { id: 500 },
          vector: [1, 1],
          geometry: { size: [{ frame: 0, value: [200, 200], ease: "linear" }] }
        }
      ]),
      ctx
    ),
    undefined
  );
  // Expression-driven rect position refuses UNSUPPORTED.
  assert.equal(
    validatePlan(
      editPlan(ctx, [
        {
          op: "setShapeGeometry",
          layer: { id: 500 },
          vector: [1, 1],
          geometry: { position: [10, 10] }
        }
      ]),
      ctx
    )?.code,
    "UNSUPPORTED"
  );
  // innerRadius on polygon refuses INVALID_VALUE.
  assert.equal(
    validatePlan(
      editPlan(ctx, [
        {
          op: "setShapeGeometry",
          layer: { id: 500 },
          vector: [1, 2],
          geometry: { innerRadius: 40 }
        }
      ]),
      ctx
    )?.code,
    "INVALID_VALUE"
  );
  // innerRoundness on polygon refuses INVALID_VALUE.
  assert.equal(
    validatePlan(
      editPlan(ctx, [
        {
          op: "setShapeGeometry",
          layer: { id: 500 },
          vector: [1, 2],
          geometry: { innerRoundness: 10 }
        }
      ]),
      ctx
    )?.code,
    "INVALID_VALUE"
  );
  // Non-geometry item (fill) refuses INVALID_VALUE.
  assert.equal(
    validatePlan(
      editPlan(ctx, [
        { op: "setShapeGeometry", layer: { id: 500 }, vector: [1, 3], geometry: { roundness: 5 } }
      ]),
      ctx
    )?.code,
    "INVALID_VALUE"
  );
  // Keyed setShapeGeometry conflicts with offsetKeys on the same layer.
  const retimeConflict: EditPlan = editPlan(ctx, [
    { op: "offsetKeys", layer: { id: 500 }, frames: 5 },
    {
      op: "setShapeGeometry",
      layer: { id: 500 },
      vector: [1, 1],
      geometry: { roundness: [{ frame: 0, value: 10, ease: "linear" }] }
    }
  ]);
  assert.equal(planProblem(retimeConflict)?.code, "VALIDATION_FAILED");
  // Static setShapeGeometry does NOT conflict with offsetKeys.
  const retimeStatic: EditPlan = editPlan(ctx, [
    { op: "offsetKeys", layer: { id: 500 }, frames: 5 },
    { op: "setShapeGeometry", layer: { id: 500 }, vector: [1, 1], geometry: { roundness: 10 } }
  ]);
  assert.equal(planProblem(retimeStatic), undefined);

  // Incomplete vectors refuse LIMIT_EXCEEDED.
  const incompleteCtx = shapeContext([], false);
  assert.equal(
    validatePlan(
      editPlan(incompleteCtx, [
        { op: "setShapeGeometry", layer: { id: 500 }, vector: [1, 1], geometry: { roundness: 10 } }
      ]),
      incompleteCtx
    )?.code,
    "LIMIT_EXCEEDED"
  );
});

test("vectorsProblem validates new polystar, path summary, and fillRule inspection fields", () => {
  assert.equal(
    vectorsProblem("shape", {
      complete: true,
      items: [
        { path: [1], matchName: BATCH_CONTRACT.shapes.group },
        {
          path: [1, 1],
          matchName: BATCH_CONTRACT.shapes.polygon,
          starType: "star",
          points: val(5),
          position: val([0, 0]),
          rotation: val(15),
          outerRadius: val(120),
          innerRadius: val(50),
          outerRoundness: val(10),
          innerRoundness: val(5)
        },
        {
          path: [1, 2],
          matchName: BATCH_CONTRACT.shapes.pathGroup,
          shape: { vertexCount: 4, closed: true, keyed: false, expressionEnabled: false }
        },
        {
          path: [1, 3],
          matchName: BATCH_CONTRACT.shapes.fill,
          color: val([1, 0, 0]),
          opacity: val(100),
          fillRule: "evenOdd"
        }
      ]
    }),
    false
  );
  // Polygon with innerRadius must fail vectorsProblem.
  assert.equal(
    vectorsProblem("shape", {
      complete: true,
      items: [
        { path: [1], matchName: BATCH_CONTRACT.shapes.group },
        {
          path: [1, 1],
          matchName: BATCH_CONTRACT.shapes.polygon,
          starType: "polygon",
          points: val(6),
          innerRadius: val(50)
        }
      ]
    }),
    true
  );
});

test("an unreadable inspected starType refuses inner radii and roundness UNSUPPORTED", () => {
  const ctx = shapeContext([
    { path: [1], matchName: BATCH_CONTRACT.shapes.group },
    {
      path: [1, 1],
      matchName: BATCH_CONTRACT.shapes.polygon,
      points: val(5),
      position: val([0, 0] as [number, number]),
      rotation: val(0),
      outerRadius: val(120),
      outerRoundness: val(0)
    }
  ]);
  for (const geometry of [{ innerRadius: 40 }, { innerRoundness: 10 }]) {
    const issue = validatePlan(
      editPlan(ctx, [{ op: "setShapeGeometry", layer: { id: 500 }, vector: [1, 1], geometry }]),
      ctx
    );
    assert.equal(issue?.code, "UNSUPPORTED");
    assert.match(issue!.message, /unreadable star type/i);
  }
  // Fields both modes share stay writable: the item is not refused outright.
  assert.equal(
    validatePlan(
      editPlan(ctx, [
        {
          op: "setShapeGeometry",
          layer: { id: 500 },
          vector: [1, 1],
          geometry: { outerRadius: 150, points: 6 }
        }
      ]),
      ctx
    ),
    undefined
  );
});

// The host's inspectLayers detail as the panel sends it: display-only names and
// enabled flags, expression text, and keys carrying frame/ease data. Every one
// of those must survive or be dropped cleanly enough that contextProblem passes;
// a context it rejects would refuse every plan against the comp.
const HOST_REVISION = "r1-geometry1";
const HOST_SESSION = "s-geometry1";

function hostShapeDetail(): Record<string, unknown> {
  const plain = (value: unknown) => ({ value, keyed: false, expressionEnabled: false });
  const expression = {
    expression: true,
    expressionText: "loopOut('cycle')",
    expressionLength: 17,
    preExpressionValue: 0
  };
  const paths = BATCH_CONTRACT.properties;
  return {
    id: 500,
    index: 1,
    name: "Shapes",
    type: "shape",
    lightType: null,
    oneNode: null,
    parentId: null,
    locked: false,
    enabled: true,
    selected: true,
    threeD: false,
    inPoint: 0,
    outPoint: 10,
    startTime: 0,
    owned: true,
    adjustment: false,
    blendMode: "normal",
    trackMatte: null,
    shy: false,
    solo: false,
    motionBlur: false,
    collapseTransformation: false,
    canSetCollapseTransformation: true,
    quality: null,
    label: 0,
    markers: 0,
    ownedMarkers: 0,
    sourceRect: { left: -120, top: -120, width: 240, height: 240 },
    properties: paths.map((spec, index) => ({
      path: [...spec.path],
      value: [[0, 0], [960, 540], [100, 100], 0, 100][index],
      keys: [],
      expressionEnabled: false,
      canVaryOverTime: true,
      rovingKeys: false,
      dimensionsSeparated: false
    })),
    vectors: {
      complete: true,
      items: [
        { path: [1], matchName: BATCH_CONTRACT.shapes.group, name: "Group 1", enabled: true },
        {
          path: [1, 1],
          matchName: BATCH_CONTRACT.shapes.polygon,
          name: "Star 1",
          enabled: true,
          starType: "star",
          points: plain(5),
          position: plain([0, 0]),
          rotation: { value: 0, keyed: false, expressionEnabled: true, ...expression },
          outerRadius: plain(120),
          innerRadius: plain(55),
          outerRoundness: plain(10),
          innerRoundness: plain(5)
        },
        {
          path: [1, 2],
          matchName: BATCH_CONTRACT.shapes.polygon,
          name: "Polystar 1",
          enabled: true,
          starType: "polygon",
          points: plain(6),
          position: plain([0, 0]),
          rotation: plain(15),
          outerRadius: plain(90),
          outerRoundness: plain(0)
        },
        {
          path: [1, 3],
          matchName: BATCH_CONTRACT.shapes.pathGroup,
          name: "Path 1",
          enabled: true,
          shape: { vertexCount: 4, closed: true, keyed: true, keys: 3, expressionEnabled: false }
        },
        {
          path: [1, 4],
          matchName: BATCH_CONTRACT.shapes.fill,
          name: "Fill 1",
          enabled: true,
          color: plain([1, 0.2, 0]),
          opacity: plain(100),
          fillRule: "evenOdd"
        }
      ],
      keyed: [
        {
          path: [
            "ADBE Root Vectors Group",
            "ADBE Vector Group",
            "ADBE Vectors Group",
            "ADBE Vector Shape - Group",
            "ADBE Vector Shape"
          ],
          vectorPath: [1, 3],
          name: "Path 1",
          value: { vertices: 4, closed: true },
          keys: [0, 12, 24].map((frame) => ({
            timeSeconds: frame / 30,
            frame,
            value: { vertices: 4, closed: true },
            inInterpolation: "linear",
            outInterpolation: "linear",
            incoming: [{ speed: 0, influence: 16.67 }],
            outgoing: [{ speed: 0, influence: 16.67 }],
            temporalAutoBezier: false,
            temporalContinuous: false,
            planEase: { ease: "linear" }
          })),
          expressionEnabled: false
        }
      ]
    },
    effects: { complete: true, items: [] },
    maskItems: { complete: true, items: [] },
    textAnimators: null
  };
}

function hostCompSummary() {
  return {
    id: 12,
    width: 1920,
    height: 1080,
    frameRate: 30,
    frameDuration: 1 / 30,
    durationSeconds: 10,
    layerCount: 1,
    background: "#000000",
    workArea: { startFrame: 0, endFrame: 300 },
    motionBlur: false,
    shutterAngle: 180,
    shutterPhase: 0
  };
}

function hostReply(request: HostRequest, data: unknown): HostReply {
  return {
    hostSessionId: HOST_SESSION,
    result: {
      schemaVersion: 1,
      requestId: request.requestId,
      status: "ok",
      revision: HOST_REVISION,
      data,
      warnings: [],
      createdLayerIds: [],
      changedLayerIds: [],
      durationMs: 0
    } as HostReply["result"]
  };
}

test("a host-shaped shape inspection normalizes into a context setShapeGeometry validates against", async () => {
  const detail = hostShapeDetail();
  const host: PlanHost = {
    async request(request) {
      if (request.method === "inspectComp")
        return hostReply(request, {
          comp: hostCompSummary(),
          layers: [{ id: 500, index: 1, name: "Shapes" }]
        });
      if (request.method === "inspectLayers")
        return hostReply(request, { compId: 12, layers: [detail] });
      if (request.method === "listFonts")
        return hostReply(request, { fonts: [], total: 0, offset: 0, nextOffset: null });
      throw new Error("unexpected host call " + request.method);
    }
  };
  const ctx = await capturePlanContext(host, 12);
  // A context the contracts reject would refuse every plan against the comp.
  assert.equal(contextProblem(ctx), undefined);
  assert.equal(ctx.revision, HOST_REVISION);
  // Star Type, path summary and fill rule survive normalization; display-only
  // names and expression text do not.
  const items = ctx.layers[0]!.vectors!.items;
  assert.equal(items[1]!.starType, "star");
  assert.equal(items[2]!.starType, "polygon");
  assert.deepEqual(items[3]!.shape, {
    vertexCount: 4,
    closed: true,
    keyed: true,
    expressionEnabled: false,
    keys: 3
  });
  assert.equal(items[4]!.fillRule, "evenOdd");
  assert.equal("name" in items[1]!, false);

  const morphKeys = [SQUARE, HOLE, SQUARE].map((value, index) => ({
    frame: index * 12,
    value,
    ease: "linear" as const
  }));
  const ok = editPlan(ctx, [
    {
      op: "setShapeGeometry",
      layer: { id: 500 },
      vector: [1, 1],
      geometry: { innerRadius: 40, outerRadius: 150 }
    },
    { op: "setShapeGeometry", layer: { id: 500 }, vector: [1, 2], geometry: { points: 8 } },
    { op: "setShapeGeometry", layer: { id: 500 }, vector: [1, 3], geometry: { path: morphKeys } }
  ]);
  assert.equal(validatePlan(ok, ctx), undefined);

  // The expression-driven rotation refuses, and so does the polygon inner radius.
  const expressionDriven = editPlan(ctx, [
    { op: "setShapeGeometry", layer: { id: 500 }, vector: [1, 1], geometry: { rotation: 45 } }
  ]);
  assert.equal(validatePlan(expressionDriven, ctx)?.code, "UNSUPPORTED");
  const polygonInner = editPlan(ctx, [
    { op: "setShapeGeometry", layer: { id: 500 }, vector: [1, 2], geometry: { innerRadius: 40 } }
  ]);
  assert.equal(validatePlan(polygonInner, ctx)?.code, "INVALID_VALUE");
});
