import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  templateProblem,
  type EditPlan,
  type HostReply,
  type HostRequest,
  type JsonValue
} from "@motion-mcp/contracts";
import {
  approveTemplate,
  measureTemplate,
  setExpressionsOverride,
  type MeasureInput,
  type MeasureLayer
} from "@motion-mcp/core";
import {
  createAeMcpServer,
  SAVE_TEMPLATE_TOOL,
  type ServerOptions
} from "../../../apps/mcp-server/src/server";
import { FakeAe, setFakeThreeD, type FakeLayer } from "../../fake-ae/fake-ae";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);

const COMP = { name: "Comp 1", width: 1080, height: 1920, frameRate: 30, durationFrames: 300 };
const TRANSFORM = "ADBE Transform Group";

function key(timeSeconds: number, value: JsonValue, planEase: unknown): Record<string, unknown> {
  return { timeSeconds, frame: timeSeconds * COMP.frameRate, value, planEase };
}
function property(
  matchName: string,
  keys: Record<string, unknown>[],
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    path: [TRANSFORM, matchName],
    value: keys.length > 0 ? keys[keys.length - 1]!.value : 0,
    keys,
    expressionEnabled: false,
    dimensionsSeparated: false,
    canVaryOverTime: true,
    rovingKeys: false,
    ...extra
  };
}
function layer(
  properties: Record<string, unknown>[],
  extra: Record<string, unknown> = {}
): MeasureLayer {
  return {
    id: 1,
    name: "Layer 1",
    threeD: false,
    inPoint: 0,
    outPoint: 10,
    properties: properties as never[],
    ...extra
  } as MeasureLayer;
}
function input(layers: MeasureLayer[], extra: Partial<MeasureInput> = {}): MeasureInput {
  return {
    layers,
    comp: COMP,
    name: "Test motion",
    category: "entrance",
    summary: "A test motion",
    description: "A test motion measured from one layer.",
    ...extra
  };
}
const linear = { ease: "linear" };
const hold = { ease: "hold" };
function custom(
  incoming: { speed: number; influence: number }[],
  outgoing: { speed: number; influence: number }[]
): unknown {
  return { ease: "custom", incoming, outgoing };
}

test("measureTemplate refuses a name without letters", () => {
  const source = layer([property("ADBE Opacity", [key(0, 0, linear), key(4 / 30, 100, linear)])]);
  assert.throws(() => measureTemplate(input([source], { name: "123" })), /name with letters/);
});

test("measureTemplate refuses when no property has usable keys", () => {
  const source = layer([property("ADBE Opacity", [])]);
  assert.throws(() => measureTemplate(input([source])), /no usable keys/);
  // Keys that never change are dropped too.
  const still = layer([
    property("ADBE Position", [key(0, [540, 960], linear), key(16 / 30, [540, 960], linear)])
  ]);
  assert.throws(() => measureTemplate(input([still])), /no usable keys/);
});

test("measureTemplate refuses a scale or opacity resting at 0 and names the resting key", () => {
  // An entrance rests on its LAST key; a shrink to 0 cannot be a factor base.
  const shrink = layer([
    property("ADBE Scale", [key(0, [100, 100], linear), key(10 / 30, [0, 0], linear)])
  ]);
  assert.throws(
    () => measureTemplate(input([shrink])),
    /Scale is 0 at the end, where an entrance rests/
  );
  // An exit rests on its FIRST key.
  const fadeIn = layer([property("ADBE Opacity", [key(0, 0, linear), key(10 / 30, 100, linear)])]);
  assert.throws(
    () => measureTemplate(input([fadeIn], { category: "exit" })),
    /Opacity is 0 at the start/
  );
});

test("measureTemplate drops a property whose key has no planEase, with a warning", () => {
  const source = layer([
    property("ADBE Position", [key(0, [540, 1010], linear), key(16 / 30, [540, 960], null)]),
    property("ADBE Opacity", [key(0, 0, linear), key(4 / 30, 100, linear)])
  ]);
  const { template, warnings } = measureTemplate(input([source]));
  assert.equal(templateProblem(template), undefined);
  const kept = template.steps[0]!.do.map((op) => op.property);
  assert.deepEqual(kept, ["opacity"]);
  assert.ok(warnings.some((warning) => /Position.*ease cannot be kept/.test(warning)));
});

test("measureTemplate names other keyed or driven properties in the warnings", () => {
  const source = layer(
    [
      property("ADBE Opacity", [key(0, 0, linear), key(4 / 30, 100, linear)]),
      property("ADBE Anchor Point", [key(0, [0, 0], linear), key(4 / 30, [10, 10], linear)]),
      property("ADBE Rotate X", [key(0, 0, linear), key(4 / 30, 45, linear)])
    ],
    {
      effects: {
        complete: true,
        items: [
          {
            index: 1,
            matchName: "ADBE Glob",
            name: "Glow",
            params: [
              { matchName: "ADBE Glob-0001", keys: [{ timeSeconds: 0 }], expressionEnabled: false }
            ]
          }
        ]
      }
    }
  );
  const { warnings } = measureTemplate(input([source]));
  assert.ok(warnings.some((warning) => /Anchor point is not kept \(keyed\)/.test(warning)));
  assert.ok(warnings.some((warning) => /X rotation is not kept \(keyed\)/.test(warning)));
  assert.ok(warnings.some((warning) => /Effects is not kept/.test(warning)));
});

test("measureTemplate warns about expression-driven and separated properties", () => {
  const driven = layer([
    property("ADBE Opacity", [key(0, 0, linear), key(4 / 30, 100, linear)], {
      expressionEnabled: true
    }),
    property("ADBE Position", [key(0, [540, 1010], linear), key(16 / 30, [540, 960], linear)])
  ]);
  const first = measureTemplate(input([driven]));
  assert.ok(first.warnings.some((warning) => /Opacity is expression-driven/.test(warning)));
  const separated = layer([
    property("ADBE Opacity", [key(0, 0, linear), key(4 / 30, 100, linear)]),
    property("ADBE Position", [key(0, [540, 1010], linear), key(16 / 30, [540, 960], linear)], {
      dimensionsSeparated: true
    })
  ]);
  const second = measureTemplate(input([separated]));
  assert.ok(second.warnings.some((warning) => /Position is separated/.test(warning)));
  assert.deepEqual(
    second.template.steps[0]!.do.map((op) => op.property),
    ["opacity"]
  );
});

test("measureTemplate warns that a curved motion path is not kept", () => {
  const source = layer([
    property("ADBE Position", [key(0, [540, 1010], linear), key(16 / 30, [540, 960], linear)], {
      curvedPath: true
    })
  ]);
  const { warnings } = measureTemplate(input([source]));
  assert.ok(warnings.some((warning) => warning.includes("motion path is curved")));
});

test("measureTemplate keeps position z only for a 3D source whose z changes", () => {
  const moving3d = layer(
    [
      property("ADBE Position", [
        key(0, [540, 1010, 0], linear),
        key(16 / 30, [540, 960, 100], linear)
      ])
    ],
    { threeD: true }
  );
  const kept3d = measureTemplate(input([moving3d]));
  assert.equal(templateProblem(kept3d.template), undefined);
  assert.ok(kept3d.warnings.some((warning) => /3D target layers/.test(warning)));
  const values = (kept3d.template.steps[0]!.do[0]!.keys as Record<string, unknown>[]).map(
    (key) => key.value
  );
  assert.ok(values.every((value) => Array.isArray(value) && value.length === 3));
  // A 3D source whose z never changes keeps two dimensions and no warning.
  const flat3d = layer(
    [
      property("ADBE Position", [
        key(0, [540, 1010, 100], linear),
        key(16 / 30, [540, 960, 100], linear)
      ])
    ],
    { threeD: true }
  );
  const keptFlat = measureTemplate(input([flat3d]));
  assert.ok(!keptFlat.warnings.some((warning) => /3D target layers/.test(warning)));
  const flatValues = (keptFlat.template.steps[0]!.do[0]!.keys as Record<string, unknown>[]).map(
    (key) => key.value
  );
  assert.ok(flatValues.every((value) => Array.isArray(value) && value.length === 2));
});

test("measureTemplate sets the stagger default from the median first-key gap", () => {
  const opacityKeys = (startFrame: number) => [
    key(startFrame / 30, 0, linear),
    key((startFrame + 4) / 30, 100, linear)
  ];
  const three = [0, 2, 5].map((start) =>
    layer([property("ADBE Opacity", opacityKeys(start))], { id: start + 1 })
  );
  const median = measureTemplate(input(three));
  const stagger = median.template.params.find((param) => param.name === "stagger")!;
  // Gaps 2/30 and 3/30 s: median 2.5/30 s.
  assert.equal(stagger.default, 0.083333);
  assert.equal(stagger.type, "frames");
  assert.equal(stagger.min, 0);
  assert.equal(stagger.max, 5);
  // Negative gaps count as 0; one layer means no stagger.
  const negative = [0, 5, 2].map((start) =>
    layer([property("ADBE Opacity", opacityKeys(start))], { id: start + 1 })
  );
  const clamped = measureTemplate(input(negative));
  assert.equal(
    clamped.template.params.find((param) => param.name === "stagger")!.default,
    0.083333
  );
  const single = measureTemplate(input([three[0]!]));
  assert.equal(single.template.params.find((param) => param.name === "stagger")!.default, 0);
});

test("measureTemplate adds amount only when position, scale or rotation is kept", () => {
  const opacityOnly = layer([
    property("ADBE Opacity", [key(0, 0, linear), key(4 / 30, 100, linear)])
  ]);
  const fade = measureTemplate(input([opacityOnly]));
  assert.deepEqual(
    fade.template.params.map((param) => param.name),
    ["speed", "stagger"]
  );
  assert.deepEqual(fade.template.let, [["v", "speed / 100"]]);
  const withPosition = layer([
    property("ADBE Opacity", [key(0, 0, linear), key(4 / 30, 100, linear)]),
    property("ADBE Position", [key(0, [540, 1010], linear), key(16 / 30, [540, 960], linear)])
  ]);
  const slide = measureTemplate(input([withPosition]));
  assert.deepEqual(
    slide.template.params.map((param) => param.name),
    ["amount", "speed", "stagger"]
  );
  assert.deepEqual(slide.template.let, [
    ["u", "min(W, H) / 1080"],
    ["a", "amount / 100"],
    ["v", "speed / 100"]
  ]);
  assert.deepEqual(slide.template.params[0], {
    name: "amount",
    type: "number",
    description: "How far the motion goes, % of the measured travel",
    default: 100,
    min: 10,
    max: 300
  });
});

test("measureTemplate keeps keys that would collide at 24 fps at least one frame apart", () => {
  // A 60 fps source with keys one frame apart: at 24 fps they would round to
  // the same frame, so the stored offsets are nudged to keep the order.
  const fast = layer(
    [
      property("ADBE Position", [
        key(0, [540, 1010], linear),
        key(1 / 60, [540, 990], linear),
        key(2 / 60, [540, 960], linear)
      ])
    ],
    {}
  );
  const { template } = measureTemplate(
    input([fast], { comp: { ...COMP, frameRate: 60, durationFrames: 600 } })
  );
  const frames = (template.steps[0]!.do[0]!.keys as Record<string, unknown>[]).map(
    (key) => key.frame as string
  );
  const offsets = frames.map((frame) => {
    const match = /round\((-?[\d.]+) \* fps \/ v\)/.exec(frame)!;
    return Number(match[1]);
  });
  const rounded = offsets.map((offset) => Math.round(offset * 24));
  assert.ok(rounded[1]! > rounded[0]!, JSON.stringify(rounded));
  assert.ok(rounded[2]! > rounded[1]!, JSON.stringify(rounded));
  assert.equal(templateProblem(template), undefined);
});

test("measureTemplate copies eases: named as they are, custom speeds as formulas", () => {
  const source = layer([
    property("ADBE Rotate Z", [
      key(0, -30, custom([{ speed: 0, influence: 33.333333 }], [{ speed: 90, influence: 45 }])),
      key(10 / 30, 0, custom([{ speed: 90, influence: 45 }], [{ speed: 0, influence: 0.05 }]))
    ]),
    property("ADBE Opacity", [key(0, 0, hold), key(4 / 30, 100, linear)])
  ]);
  const { template } = measureTemplate(input([source]));
  assert.equal(templateProblem(template), undefined);
  const rotation = template.steps[0]!.do.find((op) => op.property === "rotation")!;
  const keys = rotation.keys as Record<string, unknown>[];
  // A speed of 0 stays the number 0; influence below 0.1 becomes 0.1.
  assert.deepEqual(keys[0]!.incoming, [{ speed: 0, influence: 33.333333 }]);
  assert.deepEqual(keys[0]!.outgoing, [{ speed: "=90 * a * v", influence: 45 }]);
  assert.deepEqual(keys[1]!.outgoing, [{ speed: 0, influence: 0.1 }]);
  const opacity = template.steps[0]!.do.find((op) => op.property === "opacity")!;
  assert.deepEqual(
    (opacity.keys as Record<string, unknown>[]).map((key) => key.ease),
    ["hold", "linear"]
  );
});

test("measureTemplate builds exit templates anchored out with the first key resting", () => {
  const source = layer([
    property("ADBE Opacity", [key(280 / 30, 100, linear), key(299 / 30, 0, linear)])
  ]);
  const { template } = measureTemplate(input([source], { category: "exit" }));
  assert.equal(templateProblem(template), undefined);
  assert.equal(template.anchor, "out");
  const keys = template.steps[0]!.do[0]!.keys as Record<string, unknown>[];
  assert.match(keys[0]!.frame as string, /^=t - 1 - \(n - 1 - i\) \* stagger - round\(/);
  // The first key rests: its factor is 1, the last key fades to 0.
  assert.deepEqual(
    keys.map((key) => key.value),
    ["=o", "=o * 0"]
  );
  assert.deepEqual(template.origin, { kind: "measured", layers: 1, comp: "Comp 1" });
  assert.equal(template.status, "draft");
  assert.deepEqual(template.targets, { type: "any", min: 1, max: 50 });
});

// ---------------------------------------------------------------------------
// The round trip: measure a source animation, apply the template with default
// params to layers with the same resting values in a comp of the same size and
// frame rate, and compare frames, values, influences and speeds key by key.
// ---------------------------------------------------------------------------

interface CaseKey {
  frame: number;
  value: number | number[];
  ease?:
    | "linear"
    | "hold"
    | {
        incoming: { speed: number; influence: number }[];
        outgoing: { speed: number; influence: number }[];
      };
}
interface CaseProperty {
  property: string;
  matchName: string;
  keys: CaseKey[];
}
interface CaseLayer {
  /** First visible second, when the layers themselves start one after another. */
  inPoint?: number;
  threeD?: boolean;
  resting: Record<string, number | number[]>;
  properties: CaseProperty[];
}
interface CaseSpec {
  name: string;
  category: "entrance" | "exit" | "emphasis" | "loop";
  layers: CaseLayer[];
  /** The caller's frame, for sources that do not start or end with their layer. */
  frame?: number;
}

function planKey(key: CaseKey): Record<string, unknown> {
  const ease = key.ease ?? "linear";
  const value = key.value as never;
  if (ease === "linear" || ease === "hold") return { frame: key.frame, value, ease };
  return {
    frame: key.frame,
    value,
    ease: "custom",
    incoming: ease.incoming,
    outgoing: ease.outgoing
  };
}

function setStatic(layer: FakeLayer, matchName: string, value: number | number[]): void {
  const property = layer.properties.find((entry) => entry.path[1] === matchName)!;
  property.value = value as never;
}

async function connect(
  ae: FakeAe,
  options: ServerOptions
): Promise<{
  client: Client;
  call: (name: string, args?: Record<string, unknown>) => Promise<{ isError: boolean; data: any }>;
}> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, {
    skills: { dir: "/nonexistent/skills" },
    ...options
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
  };
  return { client, call };
}

function editPlan(
  inspection: { compId: number; revision: string },
  operations: unknown[]
): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId: inspection.compId, expectRevision: inspection.revision },
    intent: "Round trip test",
    assumptions: [],
    operations: operations as EditPlan["operations"]
  };
}

let requestCounter = 0;
async function inspectRaw(ae: FakeAe, compId: number, layerIds: number[]): Promise<any[]> {
  const reply: HostReply = await ae.request({
    schemaVersion: 1,
    requestId: "round-trip-" + requestCounter++,
    method: "inspectLayers",
    params: { compId, layerIds }
  } as HostRequest);
  assert.equal(reply.result.status, "ok");
  return (reply.result.data as { layers: any[] }).layers;
}

function findProperty(layer: any, matchName: string): any {
  return layer.properties.find((property: any) => property.path[1] === matchName);
}

function compareValues(source: JsonValue, target: JsonValue, label: string): void {
  if (typeof source === "number" && typeof target === "number") {
    assert.ok(Math.abs(source - target) <= 0.01, label + ": value " + target + " != " + source);
    return;
  }
  assert.ok(Array.isArray(source) && Array.isArray(target), label + ": value shape");
  assert.equal((target as unknown[]).length, (source as unknown[]).length, label + ": dims");
  for (let index = 0; index < (source as unknown[]).length; index += 1)
    compareValues(
      (source as unknown[])[index] as JsonValue,
      (target as unknown[])[index] as JsonValue,
      label + "[" + index + "]"
    );
}

function compareEase(source: any, target: any, label: string): void {
  assert.ok(source.planEase, label + ": source key has no planEase");
  assert.ok(target.planEase, label + ": target key has no planEase");
  if (source.planEase.ease !== "custom") {
    assert.deepEqual(target.planEase, source.planEase, label + ": ease");
    return;
  }
  assert.equal(target.planEase.ease, "custom", label + ": ease class");
  for (const side of ["incoming", "outgoing"] as const) {
    const a = source.planEase[side] as { speed: number; influence: number }[];
    const b = target.planEase[side] as { speed: number; influence: number }[];
    assert.equal(b.length, a.length, label + ": " + side + " length");
    for (let index = 0; index < a.length; index += 1) {
      assert.ok(
        Math.abs(b[index]!.influence - a[index]!.influence) <= 0.01,
        label +
          ": " +
          side +
          "[" +
          index +
          "] influence " +
          b[index]!.influence +
          " != " +
          a[index]!.influence
      );
      const speed = a[index]!.speed;
      assert.ok(
        Math.abs(b[index]!.speed - speed) <= Math.max(0.001 * Math.abs(speed), 1e-9),
        label + ": " + side + "[" + index + "] speed " + b[index]!.speed + " != " + speed
      );
    }
  }
}

function compareKeys(sourceLayer: any, targetLayer: any, matchName: string, label: string): void {
  const a = findProperty(sourceLayer, matchName).keys;
  const b = findProperty(targetLayer, matchName).keys;
  assert.equal(b.length, a.length, label + ": key count");
  for (let index = 0; index < a.length; index += 1) {
    const where = label + " key " + index;
    assert.ok(
      Math.abs(b[index].frame - a[index].frame) < 0.001,
      where + ": frame " + b[index].frame + " != " + a[index].frame
    );
    compareValues(a[index].value, b[index].value, where);
    compareEase(a[index], b[index], where);
  }
}

async function runCase(
  spec: CaseSpec,
  targetFps?: number
): Promise<{
  ae: FakeAe;
  sourceIds: number[];
  targetIds: number[];
  sourceComp: number;
  targetComp: number;
  fps: number;
}> {
  const dir = mkdtempSync(join(tmpdir(), "motion-mcp-round-trip-"));
  try {
    const fps = 30;
    const ae = new FakeAe(fps);
    const sourceComp = 100;
    const targetComp = 200;
    ae.addComp(sourceComp, "Source", fps, 10, 1080, 1920);
    const sourceIds = spec.layers.map((layerSpec) => {
      const layer = ae.addLayerTo(sourceComp, "shape", "Source");
      ae.edit(layer, () => {
        if (layerSpec.inPoint !== undefined) layer.timing.inPoint = layerSpec.inPoint;
        if (layerSpec.threeD === true) setFakeThreeD(layer, true);
        for (const [matchName, value] of Object.entries(layerSpec.resting))
          setStatic(layer, matchName, value);
      });
      return layer.id;
    });
    const { call } = await connect(ae, { templatePaths: { dir } });
    // Key the source layers through ordinary plans.
    const inspection = await call("ae_inspect_comp", { compId: sourceComp });
    const operations = spec.layers.flatMap((layerSpec, index) =>
      layerSpec.properties.map((property) => ({
        op: "setKeyframes",
        layer: { id: sourceIds[index] },
        property: property.property,
        keys: property.keys.map(planKey)
      }))
    );
    const keyed = await call("ae_apply_plan", {
      plan: editPlan(inspection.data, operations)
    });
    assert.equal(keyed.isError, false, JSON.stringify(keyed.data));
    // Save the animation as a draft and approve it like the panel does.
    const saved = await call(SAVE_TEMPLATE_TOOL, {
      compId: sourceComp,
      layers: sourceIds,
      name: spec.name,
      category: spec.category,
      summary: "Round trip " + spec.name,
      description: "A round trip test template measured from the source layers."
    });
    assert.equal(saved.isError, false, JSON.stringify(saved.data));
    approveTemplate(saved.data.id, { dir }, new Date("2026-12-30T00:00:00Z"));
    // Target layers with the same resting values in a comp of the same size.
    const fpsTarget = targetFps ?? fps;
    ae.addComp(targetComp, "Target", fpsTarget, 10, 1080, 1920);
    const targetIds = spec.layers.map((layerSpec) => {
      const layer = ae.addLayerTo(targetComp, "shape", "Target");
      ae.edit(layer, () => {
        if (layerSpec.inPoint !== undefined) layer.timing.inPoint = layerSpec.inPoint;
        if (layerSpec.threeD === true) setFakeThreeD(layer, true);
        for (const [matchName, value] of Object.entries(layerSpec.resting))
          setStatic(layer, matchName, value);
      });
      return layer.id;
    });
    const targetInspection = await call("ae_inspect_comp", { compId: targetComp });
    const applied = await call("ae_apply_plan", {
      plan: editPlan(targetInspection.data, [
        {
          op: "applyTemplate",
          template: saved.data.id,
          ...(spec.frame === undefined ? {} : { frame: spec.frame }),
          layers: targetIds.map((id) => ({ id }))
        }
      ])
    });
    assert.equal(applied.isError, false, JSON.stringify(applied.data));
    return { ae, sourceIds, targetIds, sourceComp, targetComp, fps: fpsTarget };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function expectRoundTrip(spec: CaseSpec): Promise<void> {
  const { ae, sourceIds, targetIds, sourceComp, targetComp } = await runCase(spec);
  const sourceLayers = await inspectRaw(ae, sourceComp, sourceIds);
  const targetLayers = await inspectRaw(ae, targetComp, targetIds);
  for (let index = 0; index < spec.layers.length; index += 1) {
    for (const property of spec.layers[index]!.properties) {
      compareKeys(
        sourceLayers[index],
        targetLayers[index],
        property.matchName,
        spec.name + " layer " + index + " " + property.property
      );
    }
  }
}

const slide: CaseSpec = {
  name: "Slide",
  category: "entrance",
  layers: [
    {
      resting: { "ADBE Position": [540, 960], "ADBE Opacity": 100 },
      properties: [
        {
          property: "position",
          matchName: "ADBE Position",
          keys: [
            {
              frame: 0,
              value: [540, 1010],
              ease: {
                incoming: [{ speed: 0, influence: 90 }],
                outgoing: [{ speed: 120, influence: 0.1 }]
              }
            },
            {
              frame: 16,
              value: [540, 960],
              ease: {
                incoming: [{ speed: 120, influence: 90 }],
                outgoing: [{ speed: 0, influence: 0.1 }]
              }
            }
          ]
        },
        {
          property: "opacity",
          matchName: "ADBE Opacity",
          keys: [
            { frame: 0, value: 0 },
            { frame: 4, value: 100 }
          ]
        }
      ]
    }
  ]
};

const pop: CaseSpec = {
  name: "Pop",
  category: "entrance",
  layers: [
    {
      resting: { "ADBE Scale": [100, 100] },
      properties: [
        {
          property: "scale",
          matchName: "ADBE Scale",
          keys: [
            {
              frame: 0,
              value: [85, 85],
              ease: {
                incoming: [
                  { speed: 0, influence: 90 },
                  { speed: 0, influence: 90 },
                  { speed: 0, influence: 90 }
                ],
                outgoing: [
                  { speed: 2000, influence: 0.1 },
                  { speed: 1500, influence: 0.1 },
                  { speed: 2000, influence: 0.1 }
                ]
              }
            },
            {
              frame: 8,
              value: [103, 103],
              ease: {
                incoming: [
                  { speed: 2000, influence: 30 },
                  { speed: 1500, influence: 30 },
                  { speed: 2000, influence: 30 }
                ],
                outgoing: [
                  { speed: 500, influence: 80 },
                  { speed: 400, influence: 80 },
                  { speed: 500, influence: 80 }
                ]
              }
            },
            {
              frame: 14,
              value: [100, 100],
              ease: {
                incoming: [
                  { speed: 500, influence: 20 },
                  { speed: 400, influence: 20 },
                  { speed: 500, influence: 20 }
                ],
                outgoing: [
                  { speed: 0, influence: 0.1 },
                  { speed: 0, influence: 0.1 },
                  { speed: 0, influence: 0.1 }
                ]
              }
            }
          ]
        }
      ]
    }
  ]
};

const fade: CaseSpec = {
  name: "Fade",
  category: "entrance",
  layers: [
    {
      resting: { "ADBE Opacity": 100 },
      properties: [
        {
          property: "opacity",
          matchName: "ADBE Opacity",
          keys: [
            { frame: 0, value: 0 },
            { frame: 4, value: 100 }
          ]
        }
      ]
    }
  ]
};

const rotate: CaseSpec = {
  name: "Rotate",
  category: "entrance",
  layers: [
    {
      resting: { "ADBE Rotate Z": 0 },
      properties: [
        {
          property: "rotation",
          matchName: "ADBE Rotate Z",
          keys: [
            {
              frame: 0,
              value: -30,
              ease: {
                incoming: [{ speed: 0, influence: 33.333333 }],
                outgoing: [{ speed: 90, influence: 45 }]
              }
            },
            {
              frame: 10,
              value: 0,
              ease: {
                incoming: [{ speed: 90, influence: 45 }],
                outgoing: [{ speed: 0, influence: 33.333333 }]
              }
            }
          ]
        }
      ]
    }
  ]
};

const holdKeys: CaseSpec = {
  name: "Hold keys",
  category: "entrance",
  layers: [
    {
      resting: { "ADBE Opacity": 100 },
      properties: [
        {
          property: "opacity",
          matchName: "ADBE Opacity",
          keys: [
            { frame: 0, value: 0 },
            { frame: 4, value: 100, ease: "hold" },
            { frame: 12, value: 100 }
          ]
        }
      ]
    }
  ]
};

const exitSlide: CaseSpec = {
  name: "Exit slide",
  category: "exit",
  layers: [
    {
      resting: { "ADBE Position": [540, 960], "ADBE Opacity": 100 },
      properties: [
        {
          property: "position",
          matchName: "ADBE Position",
          keys: [
            {
              frame: 280,
              value: [540, 960],
              ease: {
                incoming: [{ speed: 0, influence: 90 }],
                outgoing: [{ speed: 120, influence: 45 }]
              }
            },
            {
              frame: 299,
              value: [540, 1010],
              ease: {
                incoming: [{ speed: 120, influence: 45 }],
                outgoing: [{ speed: 0, influence: 90 }]
              }
            }
          ]
        },
        {
          property: "opacity",
          matchName: "ADBE Opacity",
          keys: [
            {
              frame: 280,
              value: 100,
              ease: {
                incoming: [{ speed: 0, influence: 50 }],
                outgoing: [{ speed: 60, influence: 50 }]
              }
            },
            {
              frame: 299,
              value: 0,
              ease: {
                incoming: [{ speed: 60, influence: 50 }],
                outgoing: [{ speed: 0, influence: 50 }]
              }
            }
          ]
        }
      ]
    }
  ]
};

const stagger3: CaseSpec = {
  name: "Stagger three",
  category: "entrance",
  layers: [0, 1, 2].map((index) => ({
    resting: { "ADBE Position": [540, 960] },
    properties: [
      {
        property: "position",
        matchName: "ADBE Position",
        keys: [
          { frame: index * 2, value: [540, 1010] },
          { frame: index * 2 + 16, value: [540, 960] }
        ]
      }
    ]
  }))
};

const scale50: CaseSpec = {
  name: "Scale fifty",
  category: "entrance",
  layers: [
    {
      resting: { "ADBE Scale": [50, 50] },
      properties: [
        {
          property: "scale",
          matchName: "ADBE Scale",
          keys: [
            {
              frame: 0,
              value: [40, 40],
              ease: {
                incoming: [
                  { speed: 0, influence: 90 },
                  { speed: 0, influence: 90 },
                  { speed: 0, influence: 90 }
                ],
                outgoing: [
                  { speed: 750, influence: 0.1 },
                  { speed: 750, influence: 0.1 },
                  { speed: 750, influence: 0.1 }
                ]
              }
            },
            {
              frame: 8,
              value: [55, 55],
              ease: {
                incoming: [
                  { speed: 750, influence: 30 },
                  { speed: 750, influence: 30 },
                  { speed: 750, influence: 30 }
                ],
                outgoing: [
                  { speed: 250, influence: 80 },
                  { speed: 250, influence: 80 },
                  { speed: 250, influence: 80 }
                ]
              }
            },
            {
              frame: 14,
              value: [50, 50],
              ease: {
                incoming: [
                  { speed: 250, influence: 20 },
                  { speed: 250, influence: 20 },
                  { speed: 250, influence: 20 }
                ],
                outgoing: [
                  { speed: 0, influence: 0.1 },
                  { speed: 0, influence: 0.1 },
                  { speed: 0, influence: 0.1 }
                ]
              }
            }
          ]
        }
      ]
    }
  ]
};

const opacity80: CaseSpec = {
  name: "Opacity eighty",
  category: "entrance",
  layers: [
    {
      resting: { "ADBE Opacity": 80 },
      properties: [
        {
          property: "opacity",
          matchName: "ADBE Opacity",
          keys: [
            { frame: 0, value: 0 },
            { frame: 4, value: 80 }
          ]
        }
      ]
    }
  ]
};

const slideLayer = (
  start: number,
  from: number[],
  to: number[],
  extra: Partial<CaseLayer> = {}
): CaseLayer => ({
  resting: { "ADBE Position": [540, 960] },
  properties: [
    {
      property: "position",
      matchName: "ADBE Position",
      keys: [
        { frame: start, value: from },
        { frame: start + 15, value: to }
      ]
    }
  ],
  ...extra
});
const down = [540, 1010];
const rest = [540, 960];

test("round trip: a staggered exit ends on its last layer", async () => {
  await expectRoundTrip({
    name: "Exit three",
    category: "exit",
    layers: [280, 282, 284].map((start) => slideLayer(start, rest, down))
  });
  // The last layer may also stop before its own last visible frame.
  await expectRoundTrip({
    name: "Early exit three",
    category: "exit",
    frame: 222,
    layers: [200, 203, 206].map((start) => slideLayer(start, rest, down))
  });
});
test("round trip: layers that start one after another keep one delay, not two", async () => {
  await expectRoundTrip({
    name: "Late layers",
    category: "entrance",
    layers: [0, 10, 20].map((start) => slideLayer(start, down, rest, { inPoint: start / 30 }))
  });
});
test("round trip: long travel and late keys stay exact", async () => {
  await expectRoundTrip({
    name: "Long travel",
    category: "entrance",
    frame: 277,
    layers: [slideLayer(277, [1774.5678, -1234.5678], rest)]
  });
});
test("round trip: a 3D layer that moves only in x and y", async () => {
  await expectRoundTrip({
    name: "Three d",
    category: "entrance",
    layers: [
      slideLayer(0, [540, 1010, 25], [540, 960, 25], {
        threeD: true,
        resting: { "ADBE Position": [540, 960, 25] }
      })
    ]
  });
});
test("round trip: hand-drawn handles, a falling value and an overshoot", async () => {
  // The owner's own pop, as After Effects 26.5 reported it (2026-12-26).
  const side = (speed: number, influence: number) => [
    { speed, influence },
    { speed, influence },
    { speed: 0, influence }
  ];
  await expectRoundTrip({
    name: "Hand drawn pop",
    category: "entrance",
    layers: [
      {
        resting: { "ADBE Scale": [100, 100] },
        properties: [
          {
            property: "scale",
            matchName: "ADBE Scale",
            keys: [
              {
                frame: 0,
                value: [85, 85],
                ease: { incoming: side(0, 90), outgoing: side(0, 0.1) }
              },
              {
                frame: 8,
                value: [103, 103],
                ease: { incoming: side(0.007728, 100), outgoing: side(-0.535905, 80.666677) }
              },
              {
                frame: 14,
                value: [100, 100],
                ease: { incoming: side(0.232076, 32.00002), outgoing: side(0, 0.1) }
              }
            ]
          }
        ]
      }
    ]
  });
});
test("keys no plan ease names are rebuilt from their native sides", () => {
  const bezier = (speed: number, influence: number) => ({
    inInterpolation: "bezier",
    outInterpolation: "bezier",
    incoming: [{ speed, influence }],
    outgoing: [{ speed, influence }]
  });
  const source = layer([
    property("ADBE Rotate Z", [
      { ...key(0, -30, null), ...bezier(0, 0.01) },
      // Straight in, curved out: the straight side is the slope of its segment.
      { ...key(0.5, 0, null), ...bezier(-12, 40), inInterpolation: "linear" },
      { ...key(1, -6, null), ...bezier(0, 80), outInterpolation: "hold" }
    ])
  ]);
  const { template, warnings } = measureTemplate(input([source]));
  assert.deepEqual(warnings, []);
  const step = template.steps[0]!.do[0] as unknown as {
    keys: { ease: string; incoming: unknown; outgoing: unknown }[];
  };
  assert.deepEqual(step.keys[0]!.outgoing, [{ speed: 0, influence: 0.1 }]);
  assert.deepEqual(step.keys[1]!.incoming, [{ speed: "=60 * a * v", influence: 16.666667 }]);
  assert.deepEqual(step.keys[1]!.outgoing, [{ speed: "=-12 * a * v", influence: 40 }]);
  assert.deepEqual(step.keys[2]!.incoming, [{ speed: 0, influence: 80 }]);
  // Easing in and then holding has no equivalent in the middle of a move.
  const holding = layer([
    property("ADBE Rotate Z", [
      { ...key(0, -30, null), ...bezier(0, 30) },
      { ...key(0.5, 0, null), ...bezier(0, 30), outInterpolation: "hold" },
      key(1, -6, linear)
    ])
  ]);
  assert.throws(() => measureTemplate(input([holding])), /eases in and then holds/);
});
test("frames picks one animation of a layer that has two", () => {
  const both = layer([
    property("ADBE Opacity", [
      key(6 / 30, 0, linear),
      key(10 / 30, 100, linear),
      key(85 / 30, 100, linear),
      key(89 / 30, 0, linear)
    ])
  ]);
  assert.throws(
    () => measureTemplate(input([both], { category: "exit" })),
    /Opacity is 0 at the start, where an exit rests\. .*pass frames/
  );
  const { template } = measureTemplate(input([both], { category: "exit", frames: [80, 90] }));
  const step = template.steps[0]!.do[0] as unknown as { keys: { frame: string; value: string }[] };
  assert.deepEqual(
    step.keys.map((item) => [item.frame, item.value]),
    [
      ["=t - 1 - (n - 1 - i) * stagger - round(0.133333 * fps / v)", "=o"],
      ["=t - 1 - (n - 1 - i) * stagger - round(0 * fps / v)", "=o * 0"]
    ]
  );
});
test("a save says when the layers move differently or only start one after another", () => {
  const move = (start: number, travel: number, extra: Record<string, unknown> = {}) =>
    layer(
      [
        property("ADBE Position", [
          key(start, [540, 960 + travel], linear),
          key(start + 0.5, [540, 960], linear)
        ])
      ],
      extra
    );
  assert.deepEqual(measureTemplate(input([move(0, 17), move(0.1, 17)])).warnings, []);
  assert.deepEqual(measureTemplate(input([move(0, 17), move(0.1, 9)])).warnings, [
    "1 layer moves differently from the first one; every layer will move like the first."
  ]);
  const trimmed = measureTemplate(input([move(0, 17), move(1, 17, { inPoint: 1 })])).warnings;
  assert.equal(trimmed.length, 1);
  assert.match(trimmed[0]!, /where each layer starts/);
});
test("a template never pushes opacity past 100", () => {
  const source = layer([property("ADBE Opacity", [key(0, 100, linear), key(10 / 30, 80, linear)])]);
  const { template } = measureTemplate(input([source]));
  const step = template.steps[0]!.do[0] as unknown as { keys: { value: JsonValue }[] };
  assert.equal(step.keys[0]!.value, "=min(100, o * 1.25)");
});
test("a refusal names what kept the animation from being saved", () => {
  const source = layer([
    property("ADBE Position", [key(0, [540, 1010], linear), key(16 / 30, [540, 960], linear)], {
      dimensionsSeparated: true
    }),
    property("ADBE Scale", [], { keysOmitted: 900 })
  ]);
  assert.throws(
    () => measureTemplate(input([source])),
    /no usable keys to save\. Position is separated and is not kept\. Scale has too many keys/
  );
});

test("round trip: slide", async () => {
  await expectRoundTrip(slide);
});
test("round trip: pop with overshoot and custom speeds", async () => {
  await expectRoundTrip(pop);
});
test("round trip: fade", async () => {
  await expectRoundTrip(fade);
});
test("round trip: rotate", async () => {
  await expectRoundTrip(rotate);
});
test("round trip: hold keys", async () => {
  await expectRoundTrip(holdKeys);
});
test("round trip: exit", async () => {
  await expectRoundTrip(exitSlide);
});
test("round trip: a stagger of 3 layers", async () => {
  await expectRoundTrip(stagger3);
});
test("round trip: a source resting at scale 50", async () => {
  await expectRoundTrip(scale50);
});
test("round trip: a source resting at opacity 80", async () => {
  await expectRoundTrip(opacity80);
});

test("round trip at 24 and 60 fps: key times stay within one frame of the measured seconds", async () => {
  for (const spec of [slide, exitSlide]) {
    for (const fps of [24, 60]) {
      const { ae, sourceIds, targetIds, sourceComp, targetComp } = await runCase(spec, fps);
      const sourceLayers = await inspectRaw(ae, sourceComp, sourceIds);
      const targetLayers = await inspectRaw(ae, targetComp, targetIds);
      const sourceLayer = sourceLayers[0];
      const targetLayer = targetLayers[0];
      // The anchor in seconds on both sides: the first visible frame, or (for
      // an exit) the last visible one.
      const exit = spec.category === "exit";
      const sourceAnchor = exit
        ? (Math.round(sourceLayer.outPoint * 30) - 1) / 30
        : Math.round(sourceLayer.inPoint * 30) / 30;
      const targetAnchor = exit
        ? (Math.round(targetLayer.outPoint * fps) - 1) / fps
        : Math.round(targetLayer.inPoint * fps) / fps;
      for (const property of spec.layers[0]!.properties) {
        const a = findProperty(sourceLayer, property.matchName).keys;
        const b = findProperty(targetLayer, property.matchName).keys;
        assert.equal(b.length, a.length, spec.name + " at " + fps + " fps: key count");
        for (let index = 0; index < a.length; index += 1) {
          const k = exit
            ? sourceAnchor - a[index].timeSeconds
            : a[index].timeSeconds - sourceAnchor;
          const expected = exit ? targetAnchor - k : targetAnchor + k;
          assert.ok(
            Math.abs(b[index].timeSeconds - expected) <= 1 / fps + 1e-6,
            spec.name +
              " at " +
              fps +
              " fps key " +
              index +
              ": time " +
              b[index].timeSeconds +
              " vs expected " +
              expected
          );
        }
      }
    }
  }
});
