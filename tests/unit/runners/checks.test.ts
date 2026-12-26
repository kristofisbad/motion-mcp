import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import type { BatchOperation, HostResult, HostRequest } from "@motion-mcp/contracts";
import {
  applyPlan,
  capturePlanContext,
  checkFrames,
  checkTargets,
  keyFrames,
  opacityKeys,
  placementTargets,
  structuralWarnings
} from "@motion-mcp/core";
import { FakeAe } from "../../fake-ae/fake-ae";
import { editPlan } from "../../fixtures/plans";
import { nativeStub } from "../../fixtures/native-stub";
import { hostSource } from "../../fixtures/host-source";

const frame = (frame: number, bounds: number[] | null, opacity = 100, inRange = true) => ({
  frame,
  inRange,
  opacity,
  bounds
});
const report = (frames: ReturnType<typeof frame>[], extra: Record<string, unknown> = {}) => ({
  width: 1920,
  height: 1080,
  layers: [{ id: 7, name: "Title", enabled: true, threeD: false, frames, ...extra }]
});

test("structural warnings judge the last in-range frame only", () => {
  assert.deepEqual(
    structuralWarnings(report([frame(0, [-900, 0, -100, 100]), frame(15, [100, 100, 500, 200])])),
    []
  );
  assert.match(
    structuralWarnings(report([frame(15, [2000, 100, 2400, 200])]))[0]!,
    /completely off-screen at frame 15/
  );
  assert.match(
    structuralWarnings(report([frame(15, [1700, 100, 2300, 200])]))[0]!,
    /mostly off-screen \(37% visible\)/
  );
  assert.deepEqual(structuralWarnings(report([frame(15, [1500, 100, 2000, 200])])), []);
  // A cover background larger than the comp: less than half of itself is
  // inside, but the visible part covers the whole comp, so it is not reported.
  assert.deepEqual(structuralWarnings(report([frame(15, [-240, -460, 2160, 1540])])), []);
  assert.match(
    structuralWarnings(report([frame(0, [0, 0, 10, 10], 0), frame(20, [0, 0, 10, 10], 0)]))[0]!,
    /opacity 0\) at frame 20/
  );
  assert.deepEqual(
    structuralWarnings(report([frame(0, [0, 0, 10, 10], 0), frame(20, [0, 0, 10, 10], 100)])),
    []
  );
  assert.deepEqual(structuralWarnings(report([frame(0, [5000, 0, 5100, 10], 100, false)])), []);
  assert.match(
    structuralWarnings(report([{ ...frame(3, [0, 0, 10, 10]), emptyText: true } as never]))[0]!,
    /empty text/
  );
  assert.deepEqual(
    structuralWarnings(report([frame(0, [5000, 0, 5100, 10])], { enabled: false })),
    []
  );
  assert.deepEqual(
    structuralWarnings(report([frame(0, [5000, 0, 5100, 10])], { threeD: true })),
    []
  );
  assert.deepEqual(structuralWarnings(report([frame(0, null, 0)], { type: "null" })), []);
});

test("check targets cover visible edits and created refs, never deleted or renamed-only layers", () => {
  const ops = [
    {
      op: "createText",
      ref: "t",
      name: "t",
      text: "A",
      style: { font: "ArialMT", size: 10, fill: [1, 1, 1] },
      position: [0, 0]
    },
    { op: "rename", layer: { id: 3 }, name: "x" },
    { op: "setFill", layer: { id: 4 }, vector: [1, 2], fill: { color: [1, 0, 0] } },
    {
      op: "setProperty",
      layer: { id: 5 },
      path: ["ADBE Transform Group", "ADBE Opacity"],
      value: 50
    },
    { op: "offsetKeys", layer: { id: 6 }, frames: 3 },
    { op: "setTiming", layer: { id: 8 }, timing: { startFrame: 4 } },
    { op: "delete", layer: { id: 8 } }
  ] as unknown as BatchOperation[];
  assert.deepEqual(checkTargets(ops, { t: 99 }), [99, 5, 6]);
  assert.deepEqual(checkFrames(ops, 300, 12), [4]);
  assert.deepEqual(checkFrames([], 300, 12), [12]);
  assert.deepEqual(checkFrames([], 10, 50), [9]);
});

async function apply(ae: FakeAe, operations: Parameters<typeof editPlan>[1], id: string) {
  const context = await capturePlanContext(ae, 12);
  return applyPlan(ae, editPlan(context, operations), context, { requestId: id });
}
test("applyPlan adds structural warnings for broken results and none for good ones", async () => {
  const ae = new FakeAe();
  const bad = await apply(
    ae,
    [
      {
        op: "createShape",
        ref: "box",
        shape: "rect",
        size: [100, 100],
        fill: "#FFFFFF",
        position: [5000, 500]
      }
    ],
    "check_bad"
  );
  assert.equal(bad.status, "ok", bad.error?.message);
  assert.ok(
    bad.warnings.some((warning) => /completely off-screen/.test(warning)),
    bad.warnings.join("\n")
  );
  const good = await apply(
    ae,
    [
      {
        op: "createShape",
        ref: "card",
        shape: "rect",
        size: [100, 100],
        fill: "#FFFFFF",
        position: [960, 540]
      }
    ],
    "check_good"
  );
  assert.ok(
    !good.warnings.some((warning) => warning.startsWith("Check:")),
    good.warnings.join("\n")
  );
  const fade = await apply(
    ae,
    [
      {
        op: "createShape",
        ref: "fade",
        shape: "rect",
        size: [100, 100],
        fill: "#FFFFFF",
        position: [960, 540]
      },
      {
        op: "setKeyframes",
        layer: { ref: "fade" },
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 10, value: 0, ease: "linear" }
        ]
      }
    ],
    "check_fade"
  );
  assert.ok(
    fade.warnings.some((warning) => /opacity 0\) at frame 10/.test(warning)),
    fade.warnings.join("\n")
  );
});

test("a failing structural check stays advisory and keeps the applied result", async () => {
  const ae = new FakeAe();
  const original = ae.request.bind(ae);
  ae.request = async (request: HostRequest, pin?: string) => {
    if (request.method === "checkLayers") throw new Error("check exploded");
    return original(request, pin);
  };
  const result = await apply(
    ae,
    [
      {
        op: "createShape",
        ref: "box",
        shape: "rect",
        size: [100, 100],
        fill: "#FFFFFF",
        position: [960, 540]
      }
    ],
    "check_failure"
  );
  assert.equal(result.status, "ok");
  assert.ok(
    result.warnings.includes("Check: structural check unavailable; render frames to verify.")
  );
});

test("ES3 checkLayers composes anchor, scale, rotation, position and parents", () => {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  runInContext(
    "var parent=makeLayer('shape');parent.id=500;allLayers.push(parent);" +
      "parent.transforms['ADBE Position'].value=[1000,500,0];parent.transforms['ADBE Rotate Z'].value=90;" +
      "user.parent=parent;user.transforms['ADBE Position'].value=[100,0,0];user.transforms['ADBE Scale'].value=[200,200,100];" +
      "user.transforms['ADBE Opacity'].keys=[{time:0,value:0},{time:0.5,value:100}];",
    context
  );
  const json = JSON.stringify({
    schemaVersion: 1,
    requestId: "check_native",
    method: "checkLayers",
    params: { compId: 12, layerIds: [431, 999], frames: [0, 30] }
  });
  const result = JSON.parse(
    runInContext("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")", context) as string
  ) as HostResult;
  assert.equal(result.status, "ok", result.error?.message);
  const layers = (result.data as { layers: Record<string, unknown>[] }).layers;
  assert.deepEqual(layers[1], { id: 999, missing: true });
  const frames = layers[0]!.frames as { opacity: number; bounds: number[]; emptyText: boolean }[];
  assert.equal(frames[0]!.opacity, 0);
  assert.equal(frames[1]!.opacity, 100);
  assert.equal(frames[0]!.emptyText, true);
  // Stub source rect 0..100 scaled 2x, offset 100 along the parent's rotated x axis (down).
  const [left, top, right, bottom] = frames[0]!.bounds.map((value) => Math.round(value));
  assert.deepEqual([left, top, right, bottom], [800, 600, 1000, 800]);
});

test("ES3 checkLayers reports the drawn scale of file footage only", () => {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  runInContext(
    `var clip = new FootageItem(); clip.id = nextItemId++; clip.name = "clip.png";
     clip.width = 100; clip.height = 100; clip.pixelAspect = 1; clip.duration = 2; clip.usedIn = [];
     var fileSource = new FileSource(); fileSource.file = new File("C:\\\\media\\\\clip.png");
     clip.mainSource = fileSource; clip.parentFolder = rootFolder;
     nativeItems.push(clip); app.project.numItems = nativeItems.length;
     var footage = makeLayer("footage"); footage.id = 600; footage.name = "Clip"; footage.source = clip;
     allLayers.push(footage); footage.transforms['ADBE Scale'].value = [180, 180, 100];
     var solidLayer = makeLayer("footage"); solidLayer.id = 601; solidLayer.name = "Solid";
     solidLayer.source = nativeSource("Solid", [100, 100], [1, 1, 1], 1); allLayers.push(solidLayer);
     solidLayer.transforms['ADBE Scale'].value = [180, 180, 100];
     var collapsing = makeLayer("footage"); collapsing.id = 602; collapsing.name = "Collapse";
     collapsing.source = clip; allLayers.push(collapsing);
     collapsing.transforms['ADBE Scale'].value = [180, 180, 100];
     collapsing.collapseTransformation = true;`,
    context
  );
  const json = JSON.stringify({
    schemaVersion: 1,
    requestId: "check_scale",
    method: "checkLayers",
    params: { compId: 12, layerIds: [600, 601, 602], frames: [0] }
  });
  const result = JSON.parse(
    runInContext("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")", context) as string
  ) as HostResult;
  assert.equal(result.status, "ok", result.error?.message);
  const layers = (result.data as { layers: Record<string, unknown>[] }).layers;
  // File footage at 180%: the largest matrix column length over the frames.
  assert.ok(Math.abs((layers[0]!.maxScale as number) - 1.8) < 0.0001, JSON.stringify(layers[0]));
  // Solids and collapse-transformed layers are not measured.
  assert.equal(layers[1]!.maxScale, null);
  assert.equal(layers[2]!.maxScale, null);
});

test("a layer that fades in after the checked frame is not reported invisible", () => {
  const invisible = report([frame(1, [0, 0, 10, 10], 0)]);
  assert.match(structuralWarnings(invisible)[0]!, /opacity 0\) at frame 1/);
  // Inspected opacity keys 0 -> 100 at frames 30-40 (30 fps).
  const context = {
    comp: { frameDuration: 1 / 30 },
    layers: [
      {
        id: 7,
        timing: { startSeconds: 0, inSeconds: 0, outSeconds: 10 },
        properties: [
          {
            path: ["ADBE Transform Group", "ADBE Opacity"],
            keys: [
              { timeSeconds: 1, value: 0 },
              { timeSeconds: 40 / 30, value: 100 }
            ]
          }
        ]
      }
    ]
  } as never;
  assert.deepEqual(structuralWarnings(invisible, opacityKeys(context, [], {})), []);
  // Keys written by the plan for a created layer count the same way.
  const written = opacityKeys(
    null,
    [
      {
        op: "setKeyframes",
        layer: { ref: "t" },
        path: ["ADBE Transform Group", "ADBE Opacity"],
        keys: [
          { frame: 1, value: 0, ease: "linear" },
          { frame: 10, value: 100, ease: "linear" }
        ]
      } as never
    ],
    { t: 7 }
  );
  assert.deepEqual(structuralWarnings(invisible, written), []);
  // A normal fade-out (an earlier key above 0) is not reported either.
  const fadeOut = opacityKeys(
    null,
    [
      {
        op: "setKeyframes",
        layer: { ref: "t" },
        path: ["ADBE Transform Group", "ADBE Opacity"],
        keys: [
          { frame: 0, value: 100, ease: "linear" },
          { frame: 1, value: 0, ease: "linear" }
        ]
      } as never
    ],
    { t: 7 }
  );
  assert.deepEqual(structuralWarnings(invisible, fadeOut), []);
  // Keys that never rise above 0 still are.
  const alwaysZero = opacityKeys(
    null,
    [
      {
        op: "setKeyframes",
        layer: { ref: "t" },
        path: ["ADBE Transform Group", "ADBE Opacity"],
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 1, value: 0, ease: "linear" }
        ]
      } as never
    ],
    { t: 7 }
  );
  assert.equal(structuralWarnings(invisible, alwaysZero).length, 1);
});

test("footage drawn above its source pixels is reported once", () => {
  assert.match(
    structuralWarnings(report([frame(3, [0, 0, 10, 10])], { maxScale: 1.8 }))[0]!,
    /Check: layer "Title" \(7\) is drawn at 180% of its source pixels, so it will look soft\./
  );
  // At or below the 1.2 threshold, without a matrix, or unreported: no warning.
  assert.deepEqual(structuralWarnings(report([frame(3, [0, 0, 10, 10])], { maxScale: 1.2 })), []);
  assert.deepEqual(structuralWarnings(report([frame(3, [0, 0, 10, 10])], { maxScale: null })), []);
  assert.deepEqual(structuralWarnings(report([frame(3, [0, 0, 10, 10])])), []);
});

test("check targets include a created image ref", () => {
  const ops = [
    { op: "createImage", ref: "pic", file: "C:\\a.png", position: [0, 0] }
  ] as unknown as BatchOperation[];
  assert.deepEqual(checkTargets(ops, { pic: 77 }), [77]);
});

test("applyPlan warns when file footage is drawn above its source pixels", async () => {
  const ae = new FakeAe();
  const clip = ae.addFootage("clip.png");
  const layer = ae.addLayer("footage");
  layer.sourceId = clip.id;
  const scaled = await apply(
    ae,
    [
      {
        op: "setProperty",
        layer: { id: layer.id },
        property: "scale",
        value: [180, 180]
      }
    ],
    "check_scale"
  );
  assert.equal(scaled.status, "ok", scaled.error?.message);
  assert.ok(
    scaled.warnings.some((warning) => /drawn at 180% of its source pixels/.test(warning)),
    scaled.warnings.join("\n")
  );
  // A solid at the same scale draws cleanly: no warning.
  const solid = ae.addFootage("Solid", ae.rootFolderId, true);
  const solidLayer = ae.addLayer("footage");
  solidLayer.sourceId = solid.id;
  const solidResult = await apply(
    ae,
    [
      {
        op: "setProperty",
        layer: { id: solidLayer.id },
        property: "scale",
        value: [180, 180]
      }
    ],
    "check_solid_scale"
  );
  assert.equal(solidResult.status, "ok", solidResult.error?.message);
  assert.ok(
    !solidResult.warnings.some((warning) => /source pixels/.test(warning)),
    solidResult.warnings.join("\n")
  );
});

// Regression (review item 6): a ref-less convertToShapes is checked at the
// created shape layer from the host's converted report, never the source.
test("check targets point convertToShapes at the created shape layer", () => {
  const ops = [
    { op: "convertToShapes", layer: { id: 431 }, ref: null },
    { op: "convertToShapes", layer: { id: 431 }, ref: "shapes" }
  ] as unknown as BatchOperation[];
  assert.deepEqual(
    checkTargets(ops, { shapes: 90 }, [], [{ operationIndex: 0, createdLayerId: 80 }]),
    [80, 90]
  );
  // Without the converted report there is nothing visible to check.
  assert.deepEqual(checkTargets(ops, { shapes: 90 }), [90]);
});

const opacityPath = ["ADBE Transform Group", "ADBE Opacity"];
test("keys move with their layer: check frames and opacity keys follow later timing edits", () => {
  const fade = {
    op: "setKeyframes",
    layer: { ref: "t" },
    path: opacityPath,
    keys: [
      { frame: 0, value: [0] },
      { frame: 20, value: [100] }
    ]
  };
  const move = { op: "setTiming", layer: { ref: "t" }, timing: { startFrame: 40 } };
  const other = { op: "setMaskKeys", layer: { id: 7 }, keys: [{ frame: 5 }] };
  const ops = [other, fade, move] as unknown as BatchOperation[];
  assert.deepEqual(keyFrames(ops, 300), [5, 40, 60, 40]);
  // Keys written after the move are already at comp time.
  assert.deepEqual(keyFrames([move, fade] as unknown as BatchOperation[], 300), [40, 0, 20]);
  assert.deepEqual(opacityKeys(null, ops, { t: 9 }).get(9), [
    { frame: 40, value: 0 },
    { frame: 60, value: 100 }
  ]);
  // A placed comp starts at its own frame; a second move counts from the first.
  const placed = [
    { op: "placeComp", ref: "t", startFrame: 10 },
    fade,
    move,
    { ...move, timing: { startFrame: 45 } }
  ] as unknown as BatchOperation[];
  assert.deepEqual(keyFrames(placed, 300), [45, 35, 55, 45, 45]);
});

test("a layer the plan only moves in time is not judged for placement", () => {
  const ops = [
    { op: "setTiming", layer: { id: 8 }, timing: { startFrame: 4 } },
    { op: "setTiming", layer: { id: 9 }, timing: { startFrame: 8 } },
    { op: "setProperty", layer: { id: 9 }, path: opacityPath, value: 50 }
  ] as unknown as BatchOperation[];
  assert.deepEqual(checkTargets(ops, {}), [8, 9]);
  assert.deepEqual(placementTargets(ops, {}), [9]);
});

test("stagger and setTiming on layers with entrance keys raise no false alarms", async () => {
  const ae = new FakeAe();
  const first = ae.addLayer("shape"),
    second = ae.addLayer("shape");
  const entrance = (id: number) => [
    {
      op: "setKeyframes" as const,
      layer: { id },
      property: "opacity" as const,
      keys: [
        { frame: 0, value: 0, ease: "linear" as const },
        { frame: 12, value: 100, ease: "linear" as const }
      ]
    },
    {
      op: "setKeyframes" as const,
      layer: { id },
      property: "position" as const,
      keys: [
        { frame: 0, value: [-900, 500] as [number, number], ease: "linear" as const },
        { frame: 12, value: [900, 500] as [number, number], ease: "linear" as const }
      ]
    }
  ];
  const keyed = await apply(ae, [...entrance(first.id), ...entrance(second.id)], "entrances");
  assert.equal(keyed.status, "ok", keyed.error?.message);
  const quiet = (result: typeof keyed) => {
    assert.equal(result.status, "ok", result.error?.message);
    assert.deepEqual(
      result.warnings.filter((warning) => warning.startsWith("Check:")),
      []
    );
  };
  quiet(
    await apply(
      ae,
      [
        {
          op: "stagger",
          layers: [{ id: first.id }, { id: second.id }],
          stepFrames: 6,
          order: "given"
        }
      ],
      "stagger_quiet"
    )
  );
  // Entrance keys and the move in one plan: judged at the moved last key.
  quiet(
    await apply(
      ae,
      [
        {
          op: "createShape",
          ref: "box",
          shape: "rect",
          size: [100, 100],
          fill: "#FFFFFF",
          position: [500, 500]
        },
        {
          op: "setKeyframes",
          layer: { ref: "box" },
          property: "opacity",
          keys: [
            { frame: 0, value: 0, ease: "linear" },
            { frame: 10, value: 100, ease: "linear" }
          ]
        },
        { op: "setTiming", layer: { ref: "box" }, timing: { startFrame: 20 } }
      ],
      "timing_quiet"
    )
  );
});

test("a long animation says from which frame jumps were not checked", async () => {
  const ae = new FakeAe();
  ae.comps.get(12)!.durationSeconds = 20;
  const layer = ae.addLayer("shape");
  const result = await apply(
    ae,
    [
      {
        op: "setKeyframes",
        layer: { id: layer.id },
        property: "opacity",
        keys: [
          { frame: 10, value: 50, ease: "linear" },
          { frame: 500, value: 100, ease: "linear" }
        ]
      }
    ],
    "long_plan"
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.ok(
    result.warnings.some((warning) => /not checked from frame 308 on/.test(warning)),
    result.warnings.join("\n")
  );
});
