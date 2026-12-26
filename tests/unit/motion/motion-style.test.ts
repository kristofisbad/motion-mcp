import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { expressionTextProblem, validateHostRequest, type HostResult } from "@motion-mcp/contracts";
import {
  STYLE_SKILL_FILE,
  readSkill,
  saveStyleSkill,
  styleSkill,
  summarizeMotion,
  type MotionKeys,
  type RawKey,
  type RawProp
} from "@motion-mcp/core";
import { curveMoves, motionGraph, type GraphSeries } from "@motion-mcp/visual";
import guide from "../../../guides/expressions.md";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

const eased = (time: number, value: number[], influence = 70): RawKey => [
  time,
  "b",
  "b",
  influence,
  0,
  influence,
  0,
  value
];
const prop = (layerId: number, keys: RawKey[], extra: Partial<RawProp> = {}): RawProp => ({
  layerId,
  layer: "Card " + layerId,
  path: "Transform > Scale",
  matchName: "ADBE Scale",
  keys,
  inPoint: 0,
  outPoint: 10,
  ...extra
});
const comps = (props: RawProp[], extra: Partial<MotionKeys> = {}): MotionKeys => ({
  comps: [
    {
      id: 1,
      name: "Main",
      frameRate: 30,
      duration: 10,
      numLayers: props.length,
      props,
      skipped: { notMotion: 0, expressionDriven: 0 }
    }
  ],
  keysRead: 0,
  maxKeys: 4000,
  truncated: false,
  keysNotRead: 0,
  propsNotRead: 0,
  ...extra
});

test("motion style: pops with overshoot, staggered by 3 frames, read as the designer sees them", () => {
  const pops = [0, 1, 2, 3, 4, 5, 6, 7].map((index) => {
    const start = index * 0.1;
    return prop(index + 1, [
      eased(start, [0, 0]),
      eased(start + 0.4, [110, 110]),
      eased(start + 0.6, [100, 100])
    ]);
  });
  const result = summarizeMotion(comps(pops));
  assert.equal(result.moves, 8);
  assert.equal(result.segments, 16);
  assert.equal(result.durations.moveFrames?.median, 18);
  assert.equal(result.overshoot.share, 1);
  assert.equal(result.overshoot.amountPercent?.median, 10);
  assert.equal(result.staggers.top[0]?.offsetFrames, 3);
  assert.equal(result.staggers.top[0]?.evenness, 1);
  assert.deepEqual(result.eases.commonPairs[0], {
    outInfluence: 70,
    inInfluence: 70,
    segments: 16,
    share: 1
  });
  const lines = result.suggestedLines.join("\n");
  assert.match(lines, /Typical move: 0\.6s \(18f at 30fps\)/);
  assert.match(lines, /Ease: 70% influence both ends/);
  assert.match(lines, /Overshoot on 100% of moves \(on Scale\): ~10%/);
  assert.match(lines, /Stagger: 3f \(0\.1s\) between layers/);
});

test("motion style: baked keys, off-screen moves and holds do not count as moves", () => {
  const baked = prop(
    1,
    Array.from({ length: 40 }, (_, i) => eased(i / 30, [i]))
  );
  const offscreen = prop(2, [eased(11, [0]), eased(12, [100])]);
  const hold = prop(3, [eased(0, [5]), eased(2, [5]), eased(2.5, [50])]);
  const result = summarizeMotion(comps([baked, offscreen, hold]));
  assert.equal(result.moves, 1);
  assert.equal(result.bakedProperties, 1);
  assert.equal(result.holds.count, 1);
  assert.match(result.notes.join("\n"), /outside its layer's in\/out/);
  assert.match(result.notes.join("\n"), /Only 1 move read/);
  assert.deepEqual(summarizeMotion(comps([])).suggestedLines, []);
});

test("motion style: the saved skill keeps the user's own text and foreign files", () => {
  const root = mkdtempSync(join(tmpdir(), "style-"));
  const paths = { dir: join(root, "skills"), settings: join(root, "settings.json") };
  try {
    const file = saveStyleSkill(["Typical move: 0.6s"], paths)!;
    assert.match(readSkill("My motion style", paths)!, /- Typical move: 0\.6s/);
    writeFileSync(file, readFileSync(file, "utf8") + "\nNever bounce the logo.\n");
    assert.equal(saveStyleSkill(["Typical move: 0.4s"], paths), file);
    const text = readSkill("My motion style", paths)!;
    assert.match(text, /0\.4s/);
    assert.doesNotMatch(text, /0\.6s/);
    assert.match(text, /Never bounce the logo\./);
    writeFileSync(join(paths.dir, STYLE_SKILL_FILE), "my own notes");
    assert.equal(saveStyleSkill(["x"], paths), null);
    assert.equal(readFileSync(file, "utf8"), "my own notes");
    assert.equal(styleSkill(["x"], "<!-- measured:end --> <!-- measured:start -->"), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const series = (f: (t: number) => number[], frames = 31): GraphSeries => ({
  frames: Array.from({ length: frames }, (_, i) => i),
  values: Array.from({ length: frames }, (_, i) => f(i / (frames - 1))),
  keyFrames: [0, frames - 1],
  frameRate: 30
});

test("curve numbers: linear, ease in, ease out, ease in-out, cut, rest and overshoot", () => {
  const one = (f: (t: number) => number[]) => curveMoves(series(f)).moves;
  assert.deepEqual(one((t) => [t * 300])[0], {
    frames: [0, 30],
    from: [0],
    to: [300],
    shape: "linear",
    peakSpeed: 300,
    progress: [25, 50, 75]
  });
  assert.equal(one((t) => [100 * t * t * t])[0]!.shape, "easeIn");
  const out = one((t) => [0, 100 * (1 - (1 - t) ** 3)])[0]!;
  assert.equal(out.shape, "easeOut");
  assert.ok(out.progress![1] > 80);
  assert.equal(one((t) => [100 * t * t * (3 - 2 * t)])[0]!.shape, "easeInOut");
  assert.equal(one((t) => [t < 0.5 ? 0 : 100])[0]!.shape, "cut");
  assert.deepEqual(
    one(() => [5, 5]),
    []
  );
  const pop = one((t) => [
    t < 0.6
      ? 110 * Math.sin((t / 0.6) * (Math.PI / 2))
      : 105 + 5 * Math.cos(((t - 0.6) / 0.4) * Math.PI)
  ]);
  assert.equal(pop.length, 1);
  assert.ok(Math.abs(pop[0]!.overshootPercent! - 10) < 0.6);
  // Two moves with a long rest between them are two moves.
  assert.equal(one((t) => [t < 0.3 ? t : t < 0.7 ? 0.3 : t - 0.4]).length, 2);
  // There and back has no target, so no progress and no overshoot is claimed.
  assert.equal(one((t) => [Math.sin(t * Math.PI) * 100])[0]!.progress, null);
});

test("the graph draws value and speed inside its image for flat, single-step and 4-value series", () => {
  for (const list of [
    [series((t) => [t * 100, -40])],
    [series(() => [7])],
    [series((t) => [t], 2)],
    [series((t) => [t, 0, 1, 1]), series((t) => [-12345.678 * t])]
  ]) {
    const image = motionGraph(list);
    assert.equal(image.pixels.length, image.width * image.height * 4);
    for (let i = 3; i < image.pixels.length; i += 4) assert.equal(image.pixels[i], 255);
  }
});

function host() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const call = (method: string, params: Record<string, unknown>): HostResult => {
    const request = { schemaVersion: 1, requestId: "style_es3", method, params };
    assert.equal(validateHostRequest(request), true, JSON.stringify(params));
    return JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" + JSON.stringify(JSON.stringify(request)) + ")",
        context
      ) as string
    ) as HostResult;
  };
  return { context, call };
}

test("ES3 sampleProperty reads a range or the keys' own span and refuses clearly", () => {
  const { context, call } = host();
  runInContext(
    "var l=makeLayer('shape');l.id=501;allLayers.push(l);" +
      "l.transforms['ADBE Opacity'].keys=[{time:0,value:0},{time:0.5,value:100}];",
    context
  );
  const own = call("sampleProperty", { compId: 12, layerId: 501, property: "ADBE Opacity" });
  assert.equal(own.status, "ok", own.error?.message);
  const data = own.data as unknown as GraphSeries & { expression: boolean };
  assert.deepEqual([data.frames[0], data.frames.at(-1)], [0, 15]);
  assert.deepEqual(data.keyFrames, [0, 15]);
  assert.deepEqual([data.values[0], data.values.at(-1)], [[0], [100]]);
  assert.equal(data.expression, false);
  const still = { compId: 12, layerId: 501, property: "ADBE Scale" };
  assert.equal(call("sampleProperty", still).error?.code, "INVALID_VALUE");
  const range = call("sampleProperty", { ...still, fromFrame: 3, toFrame: 6 });
  assert.deepEqual((range.data as unknown as GraphSeries).frames, [3, 4, 5, 6]);
  assert.equal(
    call("sampleProperty", { ...still, property: "Nope", fromFrame: 0, toFrame: 5 }).error?.code,
    "PROPERTY_NOT_FOUND"
  );
  assert.equal(call("sampleProperty", { ...still, layerId: 9999 }).error?.code, "LAYER_NOT_FOUND");
  assert.equal(
    call("sampleProperty", { ...still, effectIndex: 7 }).error?.code,
    "PROPERTY_NOT_FOUND"
  );
});

test("host requests for the two reads validate in Node", () => {
  const request = (method: string, params: unknown) => ({
    schemaVersion: 1,
    requestId: "style_validate",
    method,
    params
  });
  assert.equal(validateHostRequest(request("motionKeys", {})), true);
  assert.equal(validateHostRequest(request("motionKeys", { compIds: [1, 1] })), false);
  assert.equal(
    validateHostRequest(request("motionKeys", { compIds: [1, 2, 3, 4, 5, 6, 7, 8, 9] })),
    false
  );
  assert.equal(validateHostRequest(request("sampleProperty", { layerId: 1 })), false);
  for (const property of ["", "a\0", "x".repeat(121), 5])
    assert.equal(validateHostRequest(request("sampleProperty", { layerId: 1, property })), false);
});

// The recipes run here in a small stand-in for AE's expression engine, so the
// numbers the guide promises are checked, not copied.
const recipes = [...guide.matchAll(/```js\n([\s\S]*?)\n```/g)].map((match) => match[1]!);
type Key = { time: number; value: number | number[] };
function evaluate(source: string, time: number, keys: Key[], extra: Record<string, unknown> = {}) {
  const zip = (f: (a: number, b: number) => number) => (a: unknown, b: unknown) =>
    Array.isArray(a)
      ? a.map((value, i) => f(value as number, Array.isArray(b) ? (b[i] as number) : (b as number)))
      : f(a as number, b as number);
  const hold = keys.reduce((found, key) => (key.time <= time + 1e-9 ? key : found), keys[0]);
  return runInContext(
    source,
    createContext({
      time,
      value: structuredClone(hold?.value),
      numKeys: keys.length,
      key: (index: number) => structuredClone(keys[index - 1]),
      add: zip((a, b) => a + b),
      sub: zip((a, b) => a - b),
      mul: zip((a, b) => a * b),
      length: (v: number[]) => Math.hypot(...v),
      ease: (t: number, a: number, b: number, from: unknown, to: unknown) => {
        const u = (t - a) / (b - a);
        const mix = zip((p, q) => p + (q - p) * u * u * (3 - 2 * u));
        return mix(from, to);
      },
      thisComp: { frameDuration: 1 / 60 },
      thisLayer: { marker: { numKeys: 0 } },
      ...extra
    })
  ) as number | number[];
}

test("every expression recipe passes the expression check", () => {
  assert.equal(recipes.length, 4);
  for (const recipe of recipes) assert.equal(expressionTextProblem(recipe), undefined, recipe);
});

test("the spring reaches every target with the overshoot and settle time the guide lists", () => {
  const rows = [...guide.matchAll(/\| (\d+) +\| ([\d.]+) +\| ([\d.]+)% +\| ([\d.]+) s/g)];
  assert.equal(rows.length, 5);
  for (const [, w, z, over, settled] of rows) {
    const source = recipes[0]!.replace(/w = 14,\s*z = 0\.82/, `w = ${w}, z = ${z}`);
    const keys = [
      { time: 0, value: 0 },
      { time: 1, value: 100 }
    ];
    const at = (t: number) => evaluate(source, 1 + t, keys) as number;
    const samples = Array.from({ length: 250 }, (_, i) => at(i / 200));
    const measured = Math.max(...samples) - 100;
    assert.ok(Math.abs(Math.max(0, measured) - Number(over)) < 0.1, `${w}/${z} over ${measured}`);
    const moving = samples.map((value, i) => (Math.abs(value - 100) > 1 ? i + 1 : 0));
    const rest = Math.max(...moving) / 200;
    assert.ok(Math.abs(rest - Number(settled)) < 0.02, `${w}/${z} settles after ${rest}`);
  }
  const points = [
    { time: 0, value: [0, 0] },
    { time: 1, value: [100, 50] },
    { time: 1.2, value: [0, 0] }
  ];
  const end = evaluate(recipes[0]!, 5, points) as number[];
  assert.ok(Math.hypot(...end) < 1e-6);
  assert.equal(evaluate(recipes[0]!, 1, [{ time: 0, value: 7 }]), 7);
});

test("the hop lands on every key and rises as high as the guide says", () => {
  const keys = [
    { time: 0, value: [0, 500] },
    { time: 0.5, value: [200, 500] },
    { time: 0.9, value: [300, 420] }
  ];
  const at = (t: number, extra = {}) => evaluate(recipes[1]!, t, keys, extra) as number[];
  for (const key of keys)
    assert.deepEqual(
      at(key.time).map((v) => Math.round(v * 1e6) / 1e6),
      key.value
    );
  assert.deepEqual(at(0.25).map(Math.round), [100, 375]);
  const near = at(0.9 - 1e-6);
  assert.ok(Math.abs(near[0]! - 300) < 0.01 && Math.abs(near[1]! - 420) < 0.01);
  const marker = { numKeys: 1, key: () => ({ time: 0, comment: "slide" }) };
  assert.deepEqual(at(0.25, { thisLayer: { marker } }).map(Math.round), [100, 500]);
});

test("the squash keeps the area and is full at contact; follow-through trails its parent", () => {
  const position = {
    numKeys: 1,
    key: () => ({ time: 1 }),
    velocity: [0, 0]
  };
  const squash = (time: number, velocity = [0, 0]) =>
    evaluate(recipes[2]!, time, [{ time: 0, value: [100, 100] }], {
      transform: { position: { ...position, velocity } }
    }) as number[];
  assert.deepEqual(squash(1).map(Math.round), [125, 80]);
  assert.deepEqual(squash(3).map(Math.round), [100, 100]);
  assert.deepEqual(squash(0.5).map(Math.round), [100, 100]);
  const falling = squash(1.5, [0, 2500]);
  assert.ok(falling[1]! > 110 && Math.abs(falling[0]! * falling[1]! - 10000) < 1e-6);
  const rotation = { value: 30, valueAtTime: (t: number) => t * 100 };
  const trail = evaluate(recipes[3]!, 0.3, [{ time: 0, value: 10 }], {
    thisLayer: { parent: { transform: { rotation: Object.assign(rotation, {}) } } }
  });
  assert.ok(Math.abs((trail as number) - (10 + 0.8 * (24 - 30))) < 1e-9);
});
