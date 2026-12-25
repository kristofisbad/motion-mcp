import assert from "node:assert/strict";
import { test } from "node:test";
import { validateToolResult, type PlanOperation } from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext, expandPlan, validatePlan } from "@motion-mcp/core";
import { editPlan } from "../fixtures/plans";
import { FakeAe } from "./fake-ae";

// Stage 17 item 10 (D30): Time Remapping, freeze frame, stretch, sequenced
// layers and precompose that leaves attributes, through the independent fake.
async function apply(ae: FakeAe, operations: PlanOperation[], requestId: string) {
  const context = await capturePlanContext(ae, 12);
  const result = await applyPlan(ae, editPlan(context, operations), context, { requestId });
  assert.ok(validateToolResult(result));
  return result;
}
async function refusal(ae: FakeAe, operations: PlanOperation[]) {
  const context = await capturePlanContext(ae, 12);
  return validatePlan(editPlan(context, operations), context);
}
// A footage layer with a visible bar from frame 0 to 30, and a text layer.
function stage(fps = 30) {
  const ae = new FakeAe(fps);
  const footage = ae.addLayer("footage");
  const text = ae.addLayer("text");
  const frame = 1 / fps;
  ae.edit(footage, (layer) => {
    layer.timing = { startTime: 0, inPoint: 0, outPoint: 30 * frame };
  });
  ae.edit(text, (layer) => {
    layer.timing = { startTime: 0, inPoint: 0, outPoint: 30 * frame };
  });
  return { ae, footage, text, frame };
}
const remapKeys = (layer: {
  timeRemap?: { keys: { time: number; source: number; hold: boolean }[] };
}) => layer.timeRemap?.keys ?? [];

test("setTimeRemap switches remapping on, replaces the default keys and holds", async () => {
  const { ae, footage, frame } = stage();
  const result = await apply(
    ae,
    [
      {
        op: "setTimeRemap",
        layer: { id: footage.id },
        enabled: true,
        keys: [
          { frame: 0, sourceFrame: 6 },
          { frame: 15, sourceFrame: 24, ease: "hold" }
        ]
      }
    ],
    "time_remap"
  );
  assert.equal(result.status, "ok", result.error?.message);
  const keys = remapKeys(footage);
  assert.equal(keys.length, 2);
  assert.ok(Math.abs(keys[0]!.time - 0) < 1e-9);
  assert.ok(Math.abs(keys[0]!.source - 6 * frame) < 1e-9);
  assert.equal(keys[0]!.hold, false);
  assert.ok(Math.abs(keys[1]!.time - 15 * frame) < 1e-9);
  assert.ok(Math.abs(keys[1]!.source - 24 * frame) < 1e-9);
  assert.equal(keys[1]!.hold, true);
  assert.deepEqual(result.changedLayerIds, [footage.id]);
  // AE's own two default keys are replaced, not merged with.
  assert.equal(footage.timeRemap!.enabled, true);
});

test("setTimeRemap enabled without keys keeps AE's default keys; disabled drops them", async () => {
  const { ae, footage } = stage();
  const enabled = await apply(
    ae,
    [{ op: "setTimeRemap", layer: { id: footage.id }, enabled: true }],
    "time_remap_enable"
  );
  assert.equal(enabled.status, "ok", enabled.error?.message);
  assert.equal(remapKeys(footage).length, 2);
  const disabled = await apply(
    ae,
    [{ op: "setTimeRemap", layer: { id: footage.id }, enabled: false }],
    "time_remap_disable"
  );
  assert.equal(disabled.status, "ok", disabled.error?.message);
  assert.equal(footage.timeRemap!.enabled, false);
  assert.equal(remapKeys(footage).length, 0);
});

test("freezeFrame leaves one hold key at the visible in-point", async () => {
  const { ae, footage, frame } = stage();
  ae.edit(footage, (layer) => {
    layer.timing = { startTime: 2 * frame, inPoint: 2 * frame, outPoint: 20 * frame };
  });
  const result = await apply(
    ae,
    [{ op: "freezeFrame", layer: { id: footage.id }, frame: 12 }],
    "freeze_frame"
  );
  assert.equal(result.status, "ok", result.error?.message);
  const keys = remapKeys(footage);
  assert.equal(keys.length, 1);
  assert.ok(Math.abs(keys[0]!.time - 2 * frame) < 1e-9);
  assert.ok(Math.abs(keys[0]!.source - 12 * frame) < 1e-9);
  assert.equal(keys[0]!.hold, true);
});

test("freezeFrame takes a source frame past the comp's end", async () => {
  const { ae, footage, frame } = stage();
  const pastEnd = 60 * 30; // 60 s, far past the fake comp's end
  const result = await apply(
    ae,
    [{ op: "freezeFrame", layer: { id: footage.id }, frame: pastEnd }],
    "freeze_past_end"
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.ok(Math.abs(remapKeys(footage)[0]!.source - pastEnd * frame) < 1e-9);
});

test("time remapping refuses layers without their own source and bad frames", async () => {
  const { ae, footage, text } = stage();
  const nullLayer = ae.addLayer("null");
  assert.equal(
    (await refusal(ae, [{ op: "setTimeRemap", layer: { id: text.id }, enabled: true }]))!.code,
    "UNSUPPORTED"
  );
  assert.equal(
    (await refusal(ae, [{ op: "freezeFrame", layer: { id: text.id }, frame: 3 }]))!.code,
    "UNSUPPORTED"
  );
  // A null layer has a synthetic source of its own: AE still cannot remap it.
  assert.equal(
    (await refusal(ae, [{ op: "setTimeRemap", layer: { id: nullLayer.id }, enabled: true }]))!.code,
    "UNSUPPORTED"
  );
  // AE 26.5 remaps only a source with duration, so the solids and stills a plan
  // creates in the same batch are refused too, not just text and null layers.
  for (const operations of [
    [
      {
        op: "createSolid",
        ref: "plate",
        name: "Plate",
        size: [320, 180],
        fill: "#335577",
        position: [960, 540]
      },
      { op: "setTimeRemap", layer: { ref: "plate" }, enabled: true }
    ],
    [
      {
        op: "createSolid",
        ref: "plate",
        name: "Plate",
        size: [320, 180],
        fill: "#335577",
        position: [960, 540]
      },
      { op: "freezeFrame", layer: { ref: "plate" }, frame: 3 }
    ]
  ] as PlanOperation[][])
    assert.equal((await refusal(ae, operations))!.code, "UNSUPPORTED", JSON.stringify(operations));
  // Frame 30 is the last frame of a 30-frame comp, so 60 is outside it.
  assert.equal(
    (await refusal(ae, [
      {
        op: "setTimeRemap",
        layer: { id: footage.id },
        enabled: true,
        keys: [{ frame: 60, sourceFrame: 0 }]
      }
    ]))!.code,
    "INVALID_VALUE"
  );
  // Keys need enabled: true; a source frame stays inside native bounds.
  assert.equal(
    (await refusal(ae, [
      {
        op: "setTimeRemap",
        layer: { id: footage.id },
        enabled: false,
        keys: [{ frame: 0, sourceFrame: 0 }]
      }
    ]))!.code,
    "INVALID_VALUE"
  );
  assert.equal(
    (await refusal(ae, [{ op: "freezeFrame", layer: { id: footage.id }, frame: 10800 * 30 + 1 }]))!
      .code,
    "INVALID_VALUE"
  );
});

test("setTimeStretch scales the visible bar, reverses, and refuses key retiming", async () => {
  const { ae, footage, frame } = stage();
  const halved = await apply(
    ae,
    [{ op: "setTimeStretch", layer: { id: footage.id }, percent: 50 }],
    "time_stretch_slow"
  );
  assert.equal(halved.status, "ok", halved.error?.message);
  assert.equal(footage.stretch, 50);
  // AE multiplies the bar by the new percent over the old one: a 30-frame bar at
  // 50% reads back 15 frames (it plays twice as fast).
  assert.ok(Math.abs(footage.timing.outPoint - 15 * frame) < 1e-9);
  // 50% -> 200% quadruples the bar; negative reverses it at the same length.
  const doubled = await apply(
    ae,
    [{ op: "setTimeStretch", layer: { id: footage.id }, percent: 200 }],
    "time_stretch_fast"
  );
  assert.equal(doubled.status, "ok", doubled.error?.message);
  assert.ok(Math.abs(footage.timing.outPoint - 60 * frame) < 1e-9);
  const reversed = await apply(
    ae,
    [{ op: "setTimeStretch", layer: { id: footage.id }, percent: -100 }],
    "time_stretch_reverse"
  );
  assert.equal(reversed.status, "ok", reversed.error?.message);
  assert.equal(footage.stretch, -100);
  // The bar keeps its earlier edge (0) and its 30-frame length, read back
  // reversed: in 30, out 0.
  assert.ok(Math.abs(footage.timing.inPoint - 30 * frame) < 1e-9);
  assert.ok(Math.abs(footage.timing.outPoint) < 1e-9);
  // Zero and out-of-range percentages refuse structurally.
  assert.equal(
    (await refusal(ae, [{ op: "setTimeStretch", layer: { id: footage.id }, percent: 0 }]))!.code,
    "INVALID_VALUE"
  );
  assert.equal(
    (await refusal(ae, [{ op: "setTimeStretch", layer: { id: footage.id }, percent: 10001 }]))!
      .code,
    "INVALID_VALUE"
  );
  // AE takes a remapped layer's duration from its remap keys, so stretching it
  // refuses; the plan must reset Time Remapping first.
  const remapped = await refusal(ae, [
    { op: "setTimeRemap", layer: { id: footage.id }, enabled: true },
    { op: "setTimeStretch", layer: { id: footage.id }, percent: 50 }
  ]);
  assert.equal(remapped?.code, "UNSUPPORTED");
  assert.match(remapped!.message, /reset Time Remapping/i);
  // A plan cannot retime the keys of a layer it also stretches.
  const conflict = await refusal(ae, [
    { op: "setTimeStretch", layer: { id: footage.id }, percent: 50 },
    { op: "offsetKeys", layer: { id: footage.id }, frames: 2 }
  ]);
  assert.equal(conflict?.code, "UNSUPPORTED");
  assert.match(conflict!.message, /stretched/i);
});

test("sequenceLayers places each layer where the previous one ends", async () => {
  const ae = new FakeAe(30);
  const frame = 1 / 30;
  const first = ae.addLayer("footage"),
    second = ae.addLayer("footage"),
    third = ae.addLayer("footage");
  // Stack order is third, second, first; lengths are 10, 5 and 4 frames.
  ae.edit(first, (layer) => {
    layer.timing = { startTime: 0, inPoint: 0, outPoint: 10 * frame };
  });
  ae.edit(second, (layer) => {
    layer.timing = { startTime: 0, inPoint: 0, outPoint: 5 * frame };
  });
  ae.edit(third, (layer) => {
    layer.timing = { startTime: 0, inPoint: 0, outPoint: 4 * frame };
  });
  const close = (value: number, frames: number) =>
    assert.ok(Math.abs(value - frames * frame) < 1e-7, value + " != " + frames + " frames");
  const result = await apply(
    ae,
    [
      {
        op: "sequenceLayers",
        layers: [{ id: first.id }, { id: second.id }, { id: third.id }],
        overlapFrames: 1,
        startFrame: 2
      }
    ],
    "sequence_layers"
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.ok(result.warnings.some((warning) => /sequenceLayers/.test(warning)));
  // first: 2..12; second starts at 12 - 1 = 11 and is 5 long; third at 16 - 1 = 15.
  close(first.timing.startTime, 2);
  close(first.timing.inPoint, 2);
  close(first.timing.outPoint, 12);
  close(second.timing.startTime, 11);
  close(second.timing.inPoint, 11);
  close(second.timing.outPoint, 16);
  close(third.timing.startTime, 15);
  close(third.timing.outPoint, 19);
  // Re-running the same sequence changes nothing.
  const again = await apply(
    ae,
    [
      {
        op: "sequenceLayers",
        layers: [{ id: first.id }, { id: second.id }, { id: third.id }],
        overlapFrames: 1,
        startFrame: 2
      }
    ],
    "sequence_layers_again"
  );
  assert.equal(again.status, "ok", again.error?.message);
  close(third.timing.outPoint, 19);
});

test("sequenceLayers refuses timing that an earlier operation already changed", async () => {
  const { ae, footage, text } = stage();
  assert.equal(
    (await refusal(ae, [
      { op: "setTiming", layer: { id: footage.id }, timing: { startFrame: 4 } },
      { op: "sequenceLayers", layers: [{ id: footage.id }, { id: text.id }] }
    ]))!.code,
    "UNSUPPORTED"
  );
});

test("precompose moveAttributes false keeps the layer and its native ID", async () => {
  const { ae, footage } = stage();
  const before = footage.id;
  const result = await apply(
    ae,
    [
      {
        op: "precompose",
        layers: [{ id: footage.id }],
        ref: "kept",
        name: "Kept",
        moveAttributes: false
      }
    ],
    "precompose_kept"
  );
  assert.equal(result.status, "ok", result.error?.message);
  const data = result.data as {
    createdCompRefs: Record<string, number>;
    movedLayerIds: Record<string, number>;
  };
  assert.deepEqual(data.movedLayerIds, {});
  assert.equal(typeof data.createdCompRefs.kept, "number");
  // The layer is still in this comp, with its ID, now pointing at the new comp.
  const kept = ae.comps.get(12)!.layers.find((layer) => layer.id === before)!;
  assert.equal(kept.type, "precomp");
  assert.equal(kept.sourceId, data.createdCompRefs.kept);
  assert.ok(result.changedLayerIds.includes(before));
  assert.ok(!result.createdLayerIds.includes(before));
  const inner = ae.comps.get(data.createdCompRefs.kept!);
  assert.equal(inner?.layers.length, 1);
});

test("precompose moveAttributes false refuses several layers and sourceless ones", async () => {
  const { ae, footage, text } = stage();
  assert.equal(
    (await refusal(ae, [
      {
        op: "precompose",
        layers: [{ id: footage.id }, { id: text.id }],
        ref: "both",
        moveAttributes: false
      }
    ]))!.code,
    "INVALID_VALUE"
  );
  assert.equal(
    (await refusal(ae, [
      { op: "precompose", layers: [{ id: text.id }], ref: "t", moveAttributes: false }
    ]))!.code,
    "UNSUPPORTED"
  );
  // Moving all attributes still works for several layers.
  const moved = await apply(
    ae,
    [{ op: "precompose", layers: [{ id: footage.id }, { id: text.id }], ref: "both" }],
    "precompose_moved"
  );
  assert.equal(moved.status, "ok", moved.error?.message);
});

test("the expansion keeps result indices of the plan's later operations", async () => {
  const { ae, footage, text } = stage();
  const context = await capturePlanContext(ae, 12);
  const expanded = expandPlan(
    editPlan(context, [
      { op: "sequenceLayers", layers: [{ id: footage.id }, { id: text.id }], startFrame: 3 },
      { op: "rename", layer: { id: text.id }, name: "Renamed" }
    ]),
    context
  );
  assert.deepEqual(
    expanded.plan.operations.map((operation) => operation.op),
    ["setTiming", "setTiming", "rename"]
  );
  assert.equal(expanded.notes.length, 1);
});

test("precompose that leaves attributes works on a layer the same plan placed", async () => {
  const { ae, text } = stage();
  const made = await apply(
    ae,
    [{ op: "precompose", layers: [{ id: text.id }], ref: "inner", name: "Inner" }],
    "make_comp"
  );
  assert.equal(made.status, "ok", made.error?.message);
  const comp = (made.data as { createdCompRefs: Record<string, number> }).createdCompRefs.inner!;
  const result = await apply(
    ae,
    [
      { op: "placeComp", ref: "placed", comp },
      {
        op: "precompose",
        layers: [{ ref: "placed" }],
        ref: "kept",
        name: "Kept",
        moveAttributes: false
      }
    ],
    "place_and_keep"
  );
  assert.equal(result.status, "ok", result.error?.message);
  const refs = (result.data as { createdRefs: Record<string, number> }).createdRefs;
  assert.equal(refs.kept, refs.placed);
  assert.deepEqual(result.createdLayerIds, [refs.placed]);
});

test("a kept precompose reply that names another layer is still refused", async () => {
  const { ae, footage, text } = stage();
  const original = ae.request.bind(ae);
  ae.request = async (request, pin) => {
    const reply = await original(request, pin);
    if (request.method === "applyBatch" && reply.result.status === "ok") {
      (reply.result.data as { createdRefs: Record<string, number> }).createdRefs.kept = text.id;
      reply.result.changedLayerIds.push(text.id);
    }
    return reply;
  };
  const result = await apply(
    ae,
    [
      {
        op: "precompose",
        layers: [{ id: footage.id }],
        ref: "kept",
        name: "Kept",
        moveAttributes: false
      }
    ],
    "kept_wrong_layer"
  );
  assert.equal(result.error?.code, "PROTOCOL_MISMATCH");
});
