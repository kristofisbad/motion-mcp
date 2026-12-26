import assert from "node:assert/strict";
import { test } from "node:test";
import {
  KEY_PROPERTY_ALIASES,
  type JsonValue,
  type LayerState,
  type PlanContext
} from "@motion-mcp/contracts";
import {
  compilePlan,
  expandTemplates,
  setExpressionsOverride,
  templateNeeds,
  type TemplateMeasures
} from "@motion-mcp/core";
import { editPlan, planContext } from "../../fixtures/plans";
import { loadFixtureTemplates } from "../../fixtures/template-files";

// Every fixture template expands and validates through compilePlan at 24, 30
// and 60 fps, in 1920x1080 and 1080x1920 comps, with its minimum number of
// targets and with 5 (or its maximum), at default params; every key frame lies
// inside the comp. float-rig needs expressions, so they are enabled here (the
// expressions-off refusal is covered in template-expander.test.ts).
setExpressionsOverride(true);

const bundled = loadFixtureTemplates({ includeDrafts: true });
const DURATION_SECONDS = 12;

function setProp(
  state: LayerState,
  alias: keyof typeof KEY_PROPERTY_ALIASES,
  value: JsonValue
): void {
  const path = KEY_PROPERTY_ALIASES[alias].join("/");
  const property = state.properties.find((entry) => entry.path.join("/") === path)!;
  property.value = value;
}

function makeContext(
  fps: number,
  width: number,
  height: number,
  targetCount: number
): { context: PlanContext; ids: number[] } {
  const context = planContext(fps);
  context.comp.durationSeconds = DURATION_SECONDS;
  context.comp.width = width;
  context.comp.height = height;
  const base = context.layers[0]!;
  const layers: LayerState[] = [];
  const ids: number[] = [];
  // Targets sit at the top of the stack; two bystanders below keep setOrder
  // indices inside the live layer count.
  for (let index = 0; index < targetCount + 2; index += 1) {
    const state = structuredClone(base);
    state.id = 500 + index;
    setProp(state, "position", [200 + index * 160, 240 + index * 90]);
    setProp(state, "anchorPoint", [0, 0]);
    state.timing = { startSeconds: 0, inSeconds: 0, outSeconds: DURATION_SECONDS };
    layers.push(state);
    if (index < targetCount) ids.push(state.id);
  }
  context.layers = layers;
  context.comp.layerCount = layers.length;
  return { context, ids };
}

function synthMeasures(
  needs: { layerId: number; frame: number }[],
  context: PlanContext
): TemplateMeasures {
  const map = new Map<
    number,
    Map<number, { box: [number, number, number, number]; anchor: [number, number] } | null>
  >();
  for (const need of needs) {
    const state = context.layers.find((layer) => layer.id === need.layerId)!;
    const position = state.properties.find(
      (property) => property.path.join("/") === KEY_PROPERTY_ALIASES.position.join("/")
    )!.value as number[];
    let frames = map.get(need.layerId);
    if (frames === undefined) {
      frames = new Map();
      map.set(need.layerId, frames);
    }
    frames.set(need.frame, {
      box: [position[0]! - 60, position[1]! - 40, 120, 80],
      anchor: [position[0]!, position[1]!]
    });
  }
  return map as TemplateMeasures;
}

// Every numeric "frame" field of the expanded operations (key frames, animator
// selector frames) must lie inside 0..durationFrames-1.
function keyFramesOutOfComp(operations: unknown, lastFrame: number): number[] {
  const bad: number[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) for (const item of value) walk(item);
    else if (value !== null && typeof value === "object")
      for (const [key, item] of Object.entries(value)) {
        if (key === "frame" && typeof item === "number" && (item < 0 || item > lastFrame))
          bad.push(item);
        walk(item);
      }
  };
  walk(operations);
  return bad;
}

test("every fixture template expands and compiles across fps, comp sizes and target counts", () => {
  assert.ok(bundled.length >= 16, "bundled templates loaded: " + bundled.length);
  let runs = 0;
  for (const fps of [24, 30, 60]) {
    for (const [width, height] of [
      [1920, 1080],
      [1080, 1920]
    ] as const) {
      for (const template of bundled) {
        const counts = new Set([template.targets.min, Math.min(5, template.targets.max)]);
        for (const count of counts) {
          const tag =
            template.id + " at " + fps + " fps " + width + "x" + height + " with " + count;
          const { context, ids } = makeContext(fps, width, height, count);
          const plan = editPlan(context, [
            {
              op: "applyTemplate",
              template: template.id,
              layers: ids.map((id) => ({ id }))
            } as never
          ]);
          const needs = templateNeeds(plan, context, bundled);
          const measures = synthMeasures(needs, context);
          const expanded = expandTemplates(plan, context, measures, bundled);
          assert.doesNotThrow(() => compilePlan(expanded.plan, context), tag);
          const lastFrame =
            Math.round(context.comp.durationSeconds / context.comp.frameDuration) - 1;
          assert.deepEqual(keyFramesOutOfComp(expanded.plan.operations, lastFrame), [], tag);
          runs += 1;
        }
      }
    }
  }
  assert.ok(runs > 150, "table runs: " + runs);
});
