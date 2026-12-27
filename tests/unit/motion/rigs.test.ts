import assert from "node:assert/strict";
import { test } from "node:test";
import type { SceneSpec } from "@motion-mcp/contracts";
import { buildScene, compileScene } from "@motion-mcp/core";
import { FakeAe, type FakeLayer } from "../../fake-ae/fake-ae";

const fonts = ["ArialMT", "Arial-BoldMT"];

function fake(): FakeAe {
  const ae = new FakeAe();
  ae.fonts = fonts;
  return ae;
}

function rigScene(elements: SceneSpec["elements"], durationFrames = 150): SceneSpec {
  return {
    schemaVersion: 1,
    comp: { name: "Rig test", size: [1920, 1080], frameRate: 30, durationFrames },
    elements,
    animations: []
  };
}

// World position of a layer at a frame through the fake AE: the Position
// property's keys (linear between them) plus every ancestor's position.
function positionAt(layer: FakeLayer, frame: number, frameRate: number): [number, number] {
  const property = layer.properties.find(
    (entry) => entry.path.join("/") === "ADBE Transform Group/ADBE Position"
  );
  assert.ok(property, layer.name + " has a Position property");
  const time = frame / frameRate;
  const keys = property.keys;
  let value = property.value as number[];
  if (keys.length > 0) {
    if (time <= keys[0]!.time) value = keys[0]!.value as number[];
    else if (time >= keys[keys.length - 1]!.time) value = keys[keys.length - 1]!.value as number[];
    else {
      for (let index = 1; index < keys.length; index++) {
        const from = keys[index - 1]!;
        const to = keys[index]!;
        if (time >= from.time && time <= to.time) {
          const mix = (time - from.time) / (to.time - from.time);
          value = (from.value as number[]).map(
            (component, dimension) =>
              component + ((to.value as number[])[dimension]! - component) * mix
          );
          break;
        }
      }
    }
  }
  return [value[0]!, value[1]!];
}

function worldAt(
  comp: { layers: FakeLayer[] },
  layer: FakeLayer,
  frame: number,
  frameRate: number
): [number, number] {
  const local = positionAt(layer, frame, frameRate);
  if (layer.parentId === null) return local;
  const parent = comp.layers.find((entry) => entry.id === layer.parentId);
  assert.ok(parent, "parent layer exists");
  const above = worldAt(comp, parent, frame, frameRate);
  // The parent's space origin sits at its position minus its anchor point.
  const anchor = parent.properties.find((entry) => entry.path[1] === "ADBE Anchor Point")!
    .value as number[];
  return [above[0] + local[0] - anchor[0]!, above[1] + local[1] - anchor[1]!];
}

async function buildRig(spec: SceneSpec) {
  const ae = fake();
  const build = await buildScene(ae, spec, "rig-test");
  assert.equal(build.status, "ok", JSON.stringify(build.error));
  const comp = ae.comps.get(build.compId!)!;
  return { ae, build, comp };
}

test("a parented bicycle travels the same comp-space path as an unparented one", async () => {
  const bike = (parent?: string): SceneSpec["elements"][number] => ({
    id: "bike",
    type: "rig",
    rig: "bicycle",
    layout: { position: [960, 900] },
    ...(parent === undefined ? {} : { parent })
  });
  const plain = await buildRig(rigScene([bike()]));
  const parented = await buildRig(
    rigScene([{ id: "mount", type: "null", layout: { position: [400, 300] } }, bike("mount")])
  );
  const plainGroup = plain.comp.layers.find(
    (layer) => layer.id === plain.build.layers["bike_rig"]
  )!;
  const parentedGroup = parented.comp.layers.find(
    (layer) => layer.id === parented.build.layers["bike_rig"]
  )!;
  assert.ok(parentedGroup.parentId !== null, "the rig group is parented");
  // Default travel: off the left edge to off the right edge at the rig's height.
  for (const frame of [0, 75, 149]) {
    const expected = worldAt(plain.comp, plainGroup, frame, 30);
    const actual = worldAt(parented.comp, parentedGroup, frame, 30);
    assert.ok(
      Math.abs(actual[0] - expected[0]) < 0.01 && Math.abs(actual[1] - expected[1]) < 0.01,
      "frame " + frame + ": parented " + actual + " vs unparented " + expected
    );
  }
  const start = worldAt(parented.comp, parentedGroup, 0, 30);
  const end = worldAt(parented.comp, parentedGroup, 149, 30);
  assert.deepEqual(start.map(Math.round), [-300, 900]);
  assert.deepEqual(end.map(Math.round), [2220, 900]);
});

test("a parented loader sits where the unparented one does", async () => {
  const loader = (parent?: string): SceneSpec["elements"][number] => ({
    id: "spin",
    type: "rig",
    rig: "loader",
    dots: 3,
    layout: { position: [960, 300] },
    ...(parent === undefined ? {} : { parent })
  });
  const plain = await buildRig(rigScene([loader()]));
  const parented = await buildRig(
    rigScene([{ id: "mount", type: "null", layout: { position: [250, 700] } }, loader("mount")])
  );
  const plainDot = plain.comp.layers.find(
    (layer) => layer.id === plain.build.layers["spin_dot_2"]
  )!;
  const parentedDot = parented.comp.layers.find(
    (layer) => layer.id === parented.build.layers["spin_dot_2"]
  )!;
  const expected = worldAt(plain.comp, plainDot, 0, 30);
  const actual = worldAt(parented.comp, parentedDot, 0, 30);
  assert.ok(
    Math.abs(actual[0] - expected[0]) < 0.01 && Math.abs(actual[1] - expected[1]) < 0.01,
    "parented " + actual + " vs unparented " + expected
  );
});

test("a bicycle parented to a solid travels the same comp-space path", async () => {
  // A solid's anchor is its centre, so the parent space origin sits at the
  // solid's position minus [200, 100] here; the travel keys must shift by it.
  const bike = (parent?: string): SceneSpec["elements"][number] => ({
    id: "bike",
    type: "rig",
    rig: "bicycle",
    layout: { position: [960, 900] },
    ...(parent === undefined ? {} : { parent })
  });
  const plain = await buildRig(rigScene([bike()]));
  const parented = await buildRig(
    rigScene([
      { id: "mount", type: "solid", size: [400, 200], layout: { position: [500, 400] } },
      bike("mount")
    ])
  );
  const plainGroup = plain.comp.layers.find(
    (layer) => layer.id === plain.build.layers["bike_rig"]
  )!;
  const parentedGroup = parented.comp.layers.find(
    (layer) => layer.id === parented.build.layers["bike_rig"]
  )!;
  assert.ok(parentedGroup.parentId !== null, "the rig group is parented");
  for (const frame of [0, 75, 149]) {
    const expected = worldAt(plain.comp, plainGroup, frame, 30);
    const actual = worldAt(parented.comp, parentedGroup, frame, 30);
    assert.ok(
      Math.abs(actual[0] - expected[0]) < 0.01 && Math.abs(actual[1] - expected[1]) < 0.01,
      "frame " + frame + ": parented " + actual + " vs unparented " + expected
    );
  }
});

function legKeys(spec: SceneSpec, ref: string) {
  const compiled = compileScene(spec, fonts);
  const operation = compiled.operations.find(
    (op) => op.op === "setKeyframes" && (op.layer as { ref: string }).ref === ref
  ) as { keys: { frame: number; value: number }[] } | undefined;
  assert.ok(operation, ref + " has a key operation");
  return operation.keys;
}

test("leg keys reach the end of a 60 s comp within one half turn", async () => {
  // 60 s at 30 fps: the natural half-turn step would need 121 keys, but one
  // property takes at most 60 keys in a plan (cumulative per property).
  const spec = rigScene(
    [{ id: "bike", type: "rig", rig: "bicycle", layout: { position: [960, 900] } }],
    1800
  );
  const keys = legKeys(spec, "bike_leg_left");
  assert.ok(keys.length <= 60, "keys fit the per-property budget: " + keys.length);
  const last = keys[keys.length - 1]!.frame;
  assert.ok(1799 - last <= 15, "last key at " + last + " is within one half turn of 1799");
  // The swing alternates to the end instead of freezing.
  assert.ok(keys.length > 2);
  const build = await buildRig(spec);
  assert.equal(build.build.status, "ok");
});

test("loader dot keys reach the end of a 60 s comp", async () => {
  const spec = rigScene(
    [{ id: "spin", type: "rig", rig: "loader", dots: 3, layout: { position: [960, 300] } }],
    1800
  );
  for (const ref of ["spin_dot_1", "spin_dot_2", "spin_dot_3"]) {
    const compiled = compileScene(spec, fonts);
    const operation = compiled.operations.find(
      (op) => op.op === "setKeyframes" && (op.layer as { ref: string }).ref === ref
    ) as { keys: { frame: number; value: number[] }[] } | undefined;
    assert.ok(operation, ref + " has keys");
    assert.ok(operation.keys.length <= 60, ref + " fits the budget: " + operation.keys.length);
    const last = operation.keys[operation.keys.length - 1]!.frame;
    assert.ok(1799 - last <= 60, ref + " last key at " + last + " is within one loop of 1799");
  }
  const build = await buildRig(spec);
  assert.equal(build.build.status, "ok");
});

test("loader keys stay valid when the sampled loop already ends on the last cycle", async () => {
  // 31 cycles of 30 frames in a 930-frame comp: the per-property key budget
  // samples every second cycle, and the sample already ends on the last cycle,
  // so its rest-and-peak pair must not be appended a second time.
  const spec = rigScene(
    [
      {
        id: "spin",
        type: "rig",
        rig: "loader",
        dots: 3,
        loopFrames: 30,
        layout: { position: [960, 300] }
      }
    ],
    930
  );
  const compiled = compileScene(spec, fonts);
  for (const ref of ["spin_dot_1", "spin_dot_2", "spin_dot_3"]) {
    const operation = compiled.operations.find(
      (op) => op.op === "setKeyframes" && (op.layer as { ref: string }).ref === ref
    ) as { keys: { frame: number }[] } | undefined;
    assert.ok(operation, ref + " has keys");
    const frames = operation.keys.map((key) => key.frame);
    assert.deepEqual(
      frames,
      [...new Set(frames)].sort((a, b) => a - b),
      ref + " key frames are unique and ascending"
    );
  }
  await buildRig(spec);
});

test("short comps keep their natural key rhythm", () => {
  const spec = rigScene(
    [{ id: "bike", type: "rig", rig: "bicycle", layout: { position: [960, 900] } }],
    150
  );
  const keys = legKeys(spec, "bike_leg_left");
  // 150 frames at a 15-frame half turn: the natural every-half-turn keys.
  assert.deepEqual(
    keys.map((key) => key.frame),
    [0, 15, 30, 45, 60, 75, 90, 105, 120, 135]
  );
});
