import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostRequest, type HostRequest, type HostResult } from "@motion-mcp/contracts";
import {
  applyPlan,
  capturePlanContext,
  motionWarnings,
  type MotionLayerReport,
  type MotionReply,
  type MotionSample
} from "@motion-mcp/core";
import { FakeAe } from "../../fake-ae/fake-ae";
import { editPlan } from "../../fixtures/plans";
import { nativeStub } from "../../fixtures/native-stub";
import { hostSource } from "../../fixtures/host-source";

// Comp 1920x1080: diagonal 2202.9, so the pop gate is a 132.2 px one-frame jump.
const sample = (
  x: number,
  y: number,
  options: { scale?: number; opacity?: number; box?: [number, number, number, number] | null } = {}
): MotionSample => {
  const box: [number, number, number, number] | null =
    options.box === undefined ? [x - 50, y - 50, x + 50, y + 50] : options.box;
  return [
    x,
    y,
    options.scale ?? 1,
    options.opacity ?? 100,
    box ? box[0] : null,
    box ? box[1] : null,
    box ? box[2] : null,
    box ? box[3] : null
  ];
};
const reply = (layers: MotionLayerReport[], extra: Partial<MotionReply> = {}): MotionReply => ({
  compId: 12,
  width: 1920,
  height: 1080,
  frameRate: 30,
  fromFrame: 0,
  step: 1,
  layers,
  ...extra
});
const layer = (
  id: number,
  samples: MotionSample[],
  extra: Partial<MotionLayerReport> = {}
): MotionLayerReport => ({
  id,
  name: "L" + id,
  type: "shape",
  enabled: true,
  threeD: false,
  samples,
  ...extra
});
const xs = (values: number[], extra: Partial<MotionLayerReport> = {}): MotionLayerReport =>
  layer(
    1,
    values.map((x) => sample(x, 500)),
    extra
  );

test("pop: a one-frame jump fires, an eased fast entrance and a hold cut stay quiet", () => {
  // Planted: 200 px between frames 2 and 3 with still neighbours.
  const planted = motionWarnings(reply([xs([100, 100, 100, 300, 300])]), null, new Set([1]));
  assert.deepEqual(planted, [
    'Check: layer "L1" (1) jumps 200 px in one frame at frame 3; add keys or ease, or use hold keys if the cut is intended.'
  ]);
  // Clean: an accelerating entrance - every big step has a big neighbour.
  assert.deepEqual(motionWarnings(reply([xs([0, 20, 70, 210, 410, 650])]), null, new Set([1])), []);
  // Clean: the same jump lands on a hold key frame (an intended cut).
  assert.deepEqual(
    motionWarnings(reply([xs([100, 100, 100, 300, 300], { holdFrames: [3] })]), null, new Set([1])),
    []
  );
  // Clean: the jump happens while the layer is transparent.
  assert.deepEqual(
    motionWarnings(
      reply([
        layer(1, [
          sample(100, 500),
          sample(100, 500),
          sample(100, 500),
          sample(300, 500, { opacity: 0 }),
          sample(300, 500)
        ])
      ]),
      null,
      new Set([1])
    ),
    []
  );
  // Clean: the jump happens off-screen.
  assert.deepEqual(
    motionWarnings(
      reply([
        layer(
          1,
          [100, 100, 100, 300, 300].map((x) => sample(x, 500, { box: [5000, 500, 5100, 600] }))
        )
      ]),
      null,
      new Set([1])
    ),
    []
  );
});

test("pop: a one-frame size change fires, gradual or neighbouring growth stays quiet", () => {
  const scales = (values: number[]) =>
    layer(
      1,
      values.map((scale) => sample(500, 500, { scale }))
    );
  assert.deepEqual(motionWarnings(reply([scales([1, 1, 1, 2, 2])]), null, new Set([1])), [
    'Check: layer "L1" (1) changes size by 2.0x in one frame at frame 3; add keys or ease, or use hold keys if the cut is intended.'
  ]);
  assert.deepEqual(
    motionWarnings(reply([scales([1, 1.2, 1.5, 1.9, 2.4])]), null, new Set([1])),
    []
  );
  // The neighbours grow nearly as fast, so the 1.54x step is a ramp, not a pop.
  assert.deepEqual(motionWarnings(reply([scales([1, 1.3, 2.0, 2.9])]), null, new Set([1])), []);
});

test("jitter: direction flips fire, a bounce, small deltas and expressions stay quiet", () => {
  const wiggle = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1];
  assert.deepEqual(motionWarnings(reply([xs(wiggle)]), null, new Set([1])), [
    'Check: layer "L1" (1) jitters on x from frame 0; smooth the curve or remove extra keys.'
  ]);
  // Clean: an overshoot bounce with 3 direction changes, under the 5-flip gate.
  const bounce = [0, 10, 15, 13, 12, 12.8, 14.8, 13.8, 10.8];
  assert.deepEqual(motionWarnings(reply([xs(bounce)]), null, new Set([1])), []);
  // Clean: the same wiggle driven by an expression.
  assert.deepEqual(
    motionWarnings(reply([xs(wiggle, { transformExpression: true })]), null, new Set([1])),
    []
  );
  // Clean: flips below the 0.75 px delta gate.
  assert.deepEqual(
    motionWarnings(reply([xs([0, 0.5, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0.5])]), null, new Set([1])),
    []
  );
  // Fires on y as well.
  const yWiggle = layer(
    1,
    wiggle.map((y) => sample(500, y))
  );
  assert.deepEqual(motionWarnings(reply([yWiggle]), null, new Set([1])), [
    'Check: layer "L1" (1) jitters on y from frame 0; smooth the curve or remove extra keys.'
  ]);
});

const textLayer = (
  id: number,
  text: string,
  samples: MotionSample[],
  extra: Partial<MotionLayerReport> = {}
): MotionLayerReport =>
  layer(id, samples, { type: "text", text: { text, animated: false }, ...extra });

test("reading time: a short readable run fires, a long title and animated text stay quiet", () => {
  const coarse = (layers: MotionLayerReport[]) => reply(layers, { step: 3 });
  const readable = (count: number, opacity = 100) =>
    Array.from({ length: count }, () => sample(500, 500, { opacity }));
  // Planted: 4 words need 1.0 s, readable for 2 samples x 3 frames = 0.2 s.
  assert.deepEqual(
    motionWarnings(
      null,
      coarse([textLayer(7, "Hello brave new world", [...readable(2), ...readable(3, 0)])]),
      new Set([7])
    ),
    ['Check: layer "L7" (7) is readable for only 0.2 s (frames 0-3); 4 words need about 1.0 s.']
  );
  // Clean: a long readable title.
  assert.deepEqual(
    motionWarnings(
      null,
      coarse([textLayer(7, "Hello brave new world", readable(40))]),
      new Set([7])
    ),
    []
  );
  // Clean: an animated counter (text changes over time).
  assert.deepEqual(
    motionWarnings(
      null,
      coarse([
        textLayer(7, "0", [...readable(2), ...readable(3, 0)], {
          text: { text: "0", animated: true }
        })
      ]),
      new Set([7])
    ),
    []
  );
  // Clean: empty text, and a layer the plan did not change.
  assert.deepEqual(
    motionWarnings(null, coarse([textLayer(7, "   ", readable(2))]), new Set([7])),
    []
  );
  assert.deepEqual(
    motionWarnings(null, coarse([textLayer(7, "Hello brave new world", readable(2))]), new Set()),
    []
  );
  // CJK text without spaces counts characters / 2: 8 characters -> 4 words.
  assert.deepEqual(
    motionWarnings(null, coarse([textLayer(7, "日本語のテキスト", readable(2))]), new Set([7])),
    ['Check: layer "L7" (7) is readable for only 0.2 s (frames 0-3); 4 words need about 1.0 s.']
  );
});

const overlapPair = (
  boxesA: [number, number, number, number][],
  boxesB: [number, number, number, number][],
  anchorAX: number[] = boxesA.map(() => 500),
  anchorBX: number[] = boxesB.map(() => 500)
): MotionLayerReport[] => [
  textLayer(
    1,
    "A",
    boxesA.map((box, i) => sample(anchorAX[i]!, 500, { box })),
    { name: "A" }
  ),
  textLayer(
    2,
    "B",
    boxesB.map((box, i) => sample(anchorBX[i]!, 500, { box })),
    { name: "B" }
  )
];

test("text overlap: a resting overlap fires, moving crossfades and shadow copies stay quiet", () => {
  const coarse = (layers: MotionLayerReport[]) => reply(layers, { step: 3 });
  const boxA: [number, number, number, number] = [100, 100, 300, 200];
  const boxB: [number, number, number, number] = [150, 150, 350, 250];
  // Planted: both static and readable for 3 samples x 3 frames = 0.3 s.
  assert.deepEqual(
    motionWarnings(
      null,
      coarse(overlapPair([boxA, boxA, boxA, boxA], [boxB, boxB, boxB, boxB])),
      new Set([1])
    ),
    ['Check: text layers "A" (1) and "B" (2) overlap from frame 3.']
  );
  // Clean: the texts overlap only while one of them moves (a crossfade).
  const movingA = [0, 20, 40, 60].map(
    (dx) => [100 + dx, 100, 300 + dx, 200] as [number, number, number, number]
  );
  assert.deepEqual(
    motionWarnings(
      null,
      coarse(overlapPair(movingA, [boxB, boxB, boxB, boxB], [100, 120, 140, 160])),
      new Set([1])
    ),
    []
  );
  // Clean: a near-identical shadow copy (IoU over 0.85).
  const shadow: [number, number, number, number] = [101, 101, 301, 201];
  assert.deepEqual(
    motionWarnings(
      null,
      coarse(overlapPair([boxA, boxA, boxA, boxA], [shadow, shadow, shadow, shadow])),
      new Set([1])
    ),
    []
  );
  // Clean: the resting overlap lasts under 0.3 s. Animated text keeps the
  // reading-time check out of this case (it skips animated text).
  const shortPair = overlapPair([boxA, boxA, boxA], [boxB, boxB, boxB]).map((entry) => ({
    ...entry,
    text: { text: entry.text!.text, animated: true }
  }));
  assert.deepEqual(motionWarnings(null, coarse(shortPair), new Set([1])), []);
  // Clean: neither layer was changed by the plan.
  assert.deepEqual(
    motionWarnings(
      null,
      coarse(overlapPair([boxA, boxA, boxA, boxA], [boxB, boxB, boxB, boxB])),
      new Set()
    ),
    []
  );
});

test("motion warnings skip missing, disabled, 3D and matte layers and cap at 8 plus a summary", () => {
  const popped = xs([100, 100, 100, 300, 300]);
  assert.deepEqual(
    motionWarnings(
      reply([
        { ...popped, missing: true },
        { ...popped, id: 2, enabled: false },
        { ...popped, id: 3, threeD: true },
        { ...popped, id: 4, isMatte: true }
      ]),
      null,
      new Set([1, 2, 3, 4])
    ),
    []
  );
  assert.deepEqual(motionWarnings(null, null, new Set()), []);
  const many = Array.from({ length: 10 }, (_, index) => ({
    ...popped,
    id: index + 1,
    name: "L" + (index + 1)
  }));
  const warnings = motionWarnings(reply(many), null, new Set(many.map((entry) => entry.id)));
  assert.equal(warnings.length, 9);
  assert.equal(warnings[8], "Check: 2 more motion warnings.");
  assert.ok(warnings.slice(0, 8).every((warning) => /jumps 200 px/.test(warning)));
});

test("sampleMotion requests validate the same in Node and the host", () => {
  const request = (params: Record<string, unknown>) => ({
    schemaVersion: 1,
    requestId: "motion_validate",
    method: "sampleMotion",
    params
  });
  const valid = { compId: 12, layerIds: [431], fromFrame: 0, toFrame: 59, step: 1 };
  assert.equal(validateHostRequest(request(valid)), true);
  for (const params of [
    { ...valid, step: 0 },
    { ...valid, fromFrame: 10, toFrame: 5 },
    { ...valid, toFrame: 300 },
    { ...valid, layerIds: Array.from({ length: 41 }, (_, index) => index + 1) },
    { compId: 12, layerIds: [431], fromFrame: 0, toFrame: 59 }
  ])
    assert.equal(validateHostRequest(request(params)), false, JSON.stringify(params));
});

function es3() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const call = (params: Record<string, unknown>): HostResult =>
    JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({
              schemaVersion: 1,
              requestId: "motion_es3",
              method: "sampleMotion",
              params
            })
          ) +
          ")",
        context
      ) as string
    ) as HostResult;
  return { context, call };
}

test("ES3 sampleMotion composes parents, scale and rotation into anchor, scale and box", () => {
  const { context, call } = es3();
  runInContext(
    "var parent=makeLayer('shape');parent.id=500;allLayers.push(parent);" +
      "parent.transforms['ADBE Position'].value=[1000,500,0];parent.transforms['ADBE Rotate Z'].value=90;" +
      "var child=makeLayer('shape');child.id=501;allLayers.push(child);child.parent=parent;" +
      "child.transforms['ADBE Position'].value=[100,0,0];child.transforms['ADBE Scale'].value=[200,200,100];",
    context
  );
  const result = call({ compId: 12, layerIds: [501, 999], fromFrame: 0, toFrame: 2, step: 1 });
  assert.equal(result.status, "ok", result.error?.message);
  const data = result.data as {
    width: number;
    height: number;
    frameRate: number;
    fromFrame: number;
    step: number;
    truncated: boolean;
    layers: Record<string, unknown>[];
  };
  assert.equal(data.width, 3840);
  assert.equal(data.frameRate, 30);
  assert.equal(data.fromFrame, 0);
  assert.equal(data.step, 1);
  assert.equal(data.truncated, false);
  assert.deepEqual(data.layers[1], { id: 999, missing: true });
  const first = data.layers[0]!;
  assert.equal(first.name, "New");
  assert.equal(first.type, "shape");
  assert.equal(first.enabled, true);
  assert.equal(first.threeD, false);
  assert.equal(first.isMatte, false);
  assert.equal(first.transformExpression, false);
  assert.deepEqual(first.holdFrames, []);
  assert.equal(first.text, null);
  // Parent rotated 90 degrees, child offset 100 and scaled 2x: anchor at
  // (1000, 600), matrix scale 2, stub rect 0..100 through the matrix.
  assert.deepEqual(first.samples, [
    [1000, 600, 2, 100, 800, 600, 1000, 800],
    [1000, 600, 2, 100, 800, 600, 1000, 800],
    [1000, 600, 2, 100, 800, 600, 1000, 800]
  ]);
});

test("ES3 sampleMotion reports hold jumps and expressions along the parent chain", () => {
  const { context, call } = es3();
  runInContext(
    "var parent=makeLayer('shape');parent.id=500;allLayers.push(parent);" +
      "parent.transforms['ADBE Opacity'].expression='50';" +
      "var child=makeLayer('shape');child.id=501;allLayers.push(child);child.parent=parent;" +
      "child.transforms['ADBE Position'].keys=[{time:0,value:[0,0,0]},{time:0.5,value:[500,0,0],outgoing:KeyframeInterpolationType.HOLD},{time:1,value:[900,0,0]}];" +
      "child.transforms['ADBE Opacity'].keys=[{time:0,value:100},{time:0.2,value:50,outgoing:KeyframeInterpolationType.HOLD},{time:0.4,value:0}];",
    context
  );
  const result = call({ compId: 12, layerIds: [501], fromFrame: 0, toFrame: 40, step: 10 });
  assert.equal(result.status, "ok", result.error?.message);
  const first = (result.data as { layers: Record<string, unknown>[] }).layers[0]!;
  // The position hold lands at key 3 (1.0 s -> frame 30), the opacity hold at
  // key 3 (0.4 s -> frame 12); the parent's expression marks the chain.
  assert.deepEqual(first.holdFrames, [12, 30]);
  assert.equal(first.transformExpression, true);
});

test("ES3 sampleMotion reports matte use, text state and null samples outside the span", () => {
  const { context, call } = es3();
  runInContext(
    "var matte=makeLayer('shape');matte.id=502;allLayers.push(matte);matte.isTrackMatte=true;" +
      "user.sourceText.value.text='Hello world';" +
      "var span=makeLayer('shape');span.id=503;allLayers.push(span);span.fixtureTiming(0,0.5,1.0);",
    context
  );
  const result = call({
    compId: 12,
    layerIds: [502, 431, 503],
    fromFrame: 0,
    toFrame: 40,
    step: 5
  });
  assert.equal(result.status, "ok", result.error?.message);
  const layers = (result.data as { layers: Record<string, unknown>[] }).layers;
  assert.equal(layers[0]!.isMatte, true);
  assert.deepEqual(layers[1]!.text, { text: "Hello world", animated: false });
  // Frames 0,5,10 are before the in point, 15-25 inside, 30+ past the out point.
  assert.deepEqual(
    (layers[2]!.samples as unknown[]).map((entry) => (entry === null ? null : "sample")),
    [null, null, null, "sample", "sample", "sample", null, null, null]
  );
  // Keyed or expression-driven source text reads as animated; text caps at 400.
  runInContext(
    "user.sourceText.keys=[{time:0,value:user.sourceText.value}];user.sourceText.value.text='" +
      "x".repeat(500) +
      "';",
    context
  );
  const animated = call({ compId: 12, layerIds: [431], fromFrame: 0, toFrame: 1, step: 1 });
  const text = (animated.data as { layers: { text: { text: string; animated: boolean } }[] })
    .layers[0]!.text;
  assert.equal(text.animated, true);
  assert.equal(text.text.length, 400);
});

test("ES3 sampleMotion refuses bad ranges like Node does", () => {
  const { call } = es3();
  for (const params of [
    { compId: 12, layerIds: [431], fromFrame: 0, toFrame: 10, step: 0 },
    { compId: 12, layerIds: [431], fromFrame: 10, toFrame: 5, step: 1 },
    { compId: 12, layerIds: [431], fromFrame: 0, toFrame: 300, step: 1 }
  ]) {
    const result = call(params);
    assert.equal(result.status, "error", JSON.stringify(params));
    assert.equal(result.error?.code, "VALIDATION_FAILED", JSON.stringify(params));
    assert.equal(
      validateHostRequest({
        schemaVersion: 1,
        requestId: "motion_es3",
        method: "sampleMotion",
        params
      }),
      false,
      JSON.stringify(params)
    );
  }
  // Frame 60 is the comp end (2 s at 30 fps): a valid sample count that Node
  // accepts, but outside the comp, so the host refuses it in the method body
  // (the same split as checkLayers frames outside the comp).
  const outside = call({ compId: 12, layerIds: [431], fromFrame: 0, toFrame: 60, step: 1 });
  assert.equal(outside.error?.code, "INVALID_VALUE");
  assert.equal(
    validateHostRequest({
      schemaVersion: 1,
      requestId: "motion_es3",
      method: "sampleMotion",
      params: { compId: 12, layerIds: [431], fromFrame: 0, toFrame: 60, step: 1 }
    }),
    true
  );
});

async function apply(ae: FakeAe, operations: Parameters<typeof editPlan>[1], id: string) {
  const context = await capturePlanContext(ae, 12);
  return applyPlan(ae, editPlan(context, operations), context, { requestId: id });
}

test("applyPlan warns about a planted pop in the plan result", async () => {
  const ae = new FakeAe();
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
      },
      {
        op: "setKeyframes",
        layer: { ref: "box" },
        property: "position",
        keys: [
          { frame: 10, value: [960, 540], ease: "linear" },
          { frame: 20, value: [960, 540], ease: "linear" },
          { frame: 21, value: [1500, 540], ease: "linear" },
          { frame: 30, value: [1500, 540], ease: "linear" }
        ]
      }
    ],
    "motion_pop"
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.ok(
    result.warnings.some((warning) => /jumps 540 px in one frame at frame 21/.test(warning)),
    result.warnings.join("\n")
  );
});

test("applyPlan stays ok when sampleMotion throws and keeps structural warnings", async () => {
  const ae = new FakeAe();
  const original = ae.request.bind(ae);
  ae.request = async (request: HostRequest, pin?: string) => {
    if (request.method === "sampleMotion") throw new Error("motion exploded");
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
        position: [5000, 500]
      },
      {
        op: "setKeyframes",
        layer: { ref: "box" },
        property: "position",
        keys: [
          { frame: 5, value: [5000, 500], ease: "linear" },
          { frame: 10, value: [5000, 500], ease: "linear" }
        ]
      }
    ],
    "motion_failure"
  );
  assert.equal(result.status, "ok", result.error?.message);
  // The structural warning survives; the failed motion check adds nothing.
  assert.ok(
    result.warnings.some((warning) => /completely off-screen/.test(warning)),
    result.warnings.join("\n")
  );
  assert.ok(!result.warnings.some((warning) => /jumps|jitters|readable|overlap/.test(warning)));
});
