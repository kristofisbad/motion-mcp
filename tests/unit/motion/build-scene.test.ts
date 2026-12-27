import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { agentError, type SceneSpec } from "@motion-mcp/contracts";
import {
  MotionAgentError,
  buildScene,
  compileScene,
  fitText,
  installedFonts,
  safeArea
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe, type FakeLayer } from "../../fake-ae/fake-ae";

function fake() {
  const ae = new FakeAe();
  ae.fonts = ["ArialMT", "Arial-BoldMT"];
  return ae;
}
const scene = (
  elements: SceneSpec["elements"],
  animations: SceneSpec["animations"] = []
): SceneSpec => ({
  schemaVersion: 1,
  comp: { name: "Scene test", size: [1920, 1080], frameRate: 30, durationFrames: 90 },
  elements,
  animations
});
// The scene format accepts this key, but Scale needs one ease entry per dimension.
const badKeyScene = (): SceneSpec => {
  const ease = [{ speed: 0, influence: 33 }];
  return scene(
    [{ id: "box", type: "shape", shape: "rect", size: [10, 10] }],
    [
      {
        target: "box",
        property: "scale",
        keys: [{ frame: 0, value: [100, 100], ease: "custom", incoming: ease, outgoing: ease }]
      }
    ]
  );
};
async function connect(ae: FakeAe) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "scene-test", version: "0.0.0" });
  await client.connect(clientSide);
  return async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text?: string }[];
      isError?: boolean;
    };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text!) };
  };
}
// Comp-space point of a layer's anchor through the fake's layer tree: position
// values plus every ancestor's, each parent space origin sitting at the
// parent's position minus its anchor point. (checkLayers bounds are the fake's
// independent per-layer geometry and ignore parenting, so they cannot show it.)
function worldAnchorAt(ae: FakeAe, compId: number, layerId: number): [number, number] {
  const comp = ae.comps.get(compId)!;
  const chain: FakeLayer[] = [];
  let layer = comp.layers.find((entry) => entry.id === layerId);
  assert.ok(layer, "layer " + layerId + " exists");
  while (layer !== undefined) {
    chain.push(layer);
    layer =
      layer.parentId === null
        ? undefined
        : comp.layers.find((entry) => entry.id === layer!.parentId);
  }
  const positionOf = (entry: FakeLayer) =>
    entry.properties.find((property) => property.path[1] === "ADBE Position")!.value as number[];
  const anchorOf = (entry: FakeLayer) =>
    entry.properties.find((property) => property.path[1] === "ADBE Anchor Point")!
      .value as number[];
  const top = positionOf(chain[chain.length - 1]!);
  let point: [number, number] = [top[0]!, top[1]!];
  for (let index = chain.length - 2; index >= 0; index -= 1) {
    const position = positionOf(chain[index]!);
    const anchor = anchorOf(chain[index + 1]!);
    point = [point[0] + position[0]! - anchor[0]!, point[1] + position[1]! - anchor[1]!];
  }
  return point;
}

test("ae_build_scene creates the comp, layers and animation and maps element ids", async () => {
  const ae = fake();
  const call = await connect(ae);
  const spec = scene(
    [
      { id: "bg", type: "solid" },
      {
        id: "card",
        type: "shape",
        shape: "rect",
        size: [400, 200],
        layout: { align: { h: "center", v: "center" } }
      },
      {
        id: "title",
        type: "text",
        text: "HI",
        size: 100,
        role: "display",
        layout: { position: [960, 300] }
      }
    ],
    [
      {
        target: "card",
        property: "opacity",
        keys: [
          { frame: 0, value: 0, ease: "linear" },
          { frame: 20, value: 100, ease: "easeOut" }
        ]
      }
    ]
  );
  const { isError, data } = await call("ae_build_scene", { scene: spec });
  assert.equal(isError, false, JSON.stringify(data));
  assert.equal(data.status, "ok");
  assert.deepEqual(Object.keys(data.layers).sort(), ["bg", "card", "title"]);
  const comp = ae.comps.get(data.compId)!;
  assert.equal(comp.layers.length, 3);
  assert.equal(comp.layers.at(-1)!.id, data.layers.bg); // first element at the bottom
  assert.deepEqual(data.fonts, { title: "Arial-BoldMT" });
  assert.match(data.undo, /Ctrl\+Z/);
  const render = await call("ae_render_frame", { fromLastPlan: true, maxSize: 256 });
  assert.equal(render.data.source, "lastPlan");
  assert.deepEqual(
    render.data.frames.map((frame: { frame: number }) => frame.frame),
    [0, 20]
  );
});

test("the fit pass shrinks overflowing text and re-aligns it from the measured box", async () => {
  const ae = fake();
  const build = await buildScene(
    ae,
    scene([
      {
        id: "long",
        type: "text",
        text: "A VERY LONG HEADLINE THAT CANNOT FIT",
        size: 200,
        maxWidth: 1000,
        layout: { align: { h: "left", v: "top" } }
      }
    ]),
    "fit-test"
  );
  assert.equal(build.status, "ok", JSON.stringify(build.error));
  assert.equal(build.plansApplied, 3);
  assert.equal(build.fitted.length, 1);
  assert.ok(
    !build.warnings.some((warning) => warning.startsWith("Check:")),
    build.warnings.join("\n")
  );
  assert.ok(build.fitted[0]!.size! < 200 && build.fitted[0]!.moved);
  const layer = [...ae.comps.values()].at(-1)!.layers[0]!;
  assert.equal(layer.text!.size, build.fitted[0]!.size);
  // Fake text width = chars * size * 0.6: now within maxWidth and left in the safe area.
  const width = layer.text!.text.length * layer.text!.size * 0.6;
  assert.ok(width <= 1000, String(width));
  const position = layer.properties.find((property) => property.path[1] === "ADBE Position")!
    .value as number[];
  assert.ok(Math.abs(position[0]! - width / 2 - 96) < 1, String(position[0]));
});

test("dry run compiles without changing AE; a bad key is refused before the comp exists", async () => {
  const ae = fake();
  const call = await connect(ae);
  const before = ae.comps.size;
  const dry = await call("ae_build_scene", {
    scene: scene([{ id: "t", type: "text", text: "x", size: 40 }]),
    dryRun: true
  });
  assert.equal(dry.data.dryRun, true);
  assert.equal(dry.data.operations[0].op, "createText");
  assert.equal(ae.comps.size, before);
  // A key outside the comp is refused before the comp is created.
  const outside = await call("ae_build_scene", {
    scene: scene(
      [{ id: "box", type: "shape", shape: "rect", size: [10, 10] }],
      [{ target: "box", property: "opacity", keys: [{ frame: 500, value: 0, ease: "linear" }] }]
    )
  });
  assert.equal(outside.data.error.code, "VALIDATION_FAILED");
  assert.match(outside.data.error.message, /keys\[0\]\.frame/);
  assert.equal(ae.comps.size, before);
  for (const dryRun of [true, false]) {
    const bad = await call("ae_build_scene", { scene: badKeyScene(), dryRun });
    assert.equal(bad.isError, true);
    assert.equal(bad.data.dryRun, dryRun ? true : undefined);
    assert.equal(bad.data.status, "error");
    assert.equal(bad.data.plansApplied, 0);
    assert.equal(bad.data.compId, null);
    assert.equal(bad.data.error.operationIndex, 1);
    assert.notEqual(bad.data.error.partialChanges, true);
    assert.deepEqual(bad.data.warnings, ["The failing operation belongs to element box."]);
    assert.equal(bad.data.undo, "Nothing was changed.");
  }
  assert.equal(ae.comps.size, before);
  assert.ok(!ae.requests.some((entry) => entry.method === "applyBatch"));
  const invalid = await call("ae_build_scene", { scene: { schemaVersion: 1 } });
  assert.equal(invalid.isError, true);
  assert.equal(invalid.data.error.code, "VALIDATION_FAILED");
});

test("a scene over the operation limit is refused by the dry run and the build", async () => {
  const ae = fake();
  const call = await connect(ae);
  const before = ae.comps.size;
  // 100 elements and 200 animations stay inside the SceneSpec limits, but the
  // compiled plan also needs a stroke operation for every shape.
  const elements = Array.from({ length: 100 }, (_, index) => ({
    id: "e" + index,
    type: "shape" as const,
    shape: "rect" as const,
    size: [10, 10] as [number, number],
    stroke: { color: "#FFFFFF", width: 2 }
  }));
  const spec = scene(
    elements,
    elements.flatMap(({ id }) =>
      (["opacity", "rotation"] as const).map((property) => ({
        target: id,
        property,
        keys: [{ frame: 0, value: 0, ease: "linear" as const }]
      }))
    )
  );
  assert.ok(compileScene(spec, ae.fonts).operations.length > 300);
  for (const dryRun of [true, false]) {
    const { isError, data } = await call("ae_build_scene", { scene: spec, dryRun });
    assert.equal(isError, true);
    assert.equal(data.status, "error");
    assert.match(data.error.message, /Too many plan operations/);
    assert.equal(data.plansApplied, 0);
    assert.equal(data.compId, null);
  }
  assert.equal(ae.comps.size, before);
  assert.ok(!ae.requests.some((entry) => entry.method === "applyBatch"));
});

test("a comp plan that does not validate is refused without naming an element", async () => {
  const ae = fake();
  const spec = scene([{ id: "bg", type: "solid" }]);
  spec.comp.durationFrames = 30 * 121; // over the 120-second limit for created comps
  const build = await buildScene(ae, spec, "bad-comp");
  assert.equal(build.status, "error");
  assert.equal(build.error?.code, "LIMIT_EXCEEDED");
  assert.equal(build.plansApplied, 0);
  assert.deepEqual(build.warnings, []);
  assert.ok(!ae.requests.some((entry) => entry.method === "applyBatch"));
});

test("a layer plan that fails in AE after the comp exists is partial and names its element", async () => {
  const ae = fake();
  const original = ae.request.bind(ae);
  let batches = 0;
  ae.request = async (input, pin) => {
    // The second batch is the layer plan; its first operation creates "box".
    if (input.method === "applyBatch" && ++batches === 2) ae.failOperation = 0;
    return original(input, pin);
  };
  const call = await connect(ae);
  const { isError, data } = await call("ae_build_scene", {
    scene: scene([{ id: "box", type: "shape", shape: "rect", size: [10, 10] }])
  });
  assert.equal(isError, true);
  assert.equal(data.status, "partial");
  assert.equal(data.plansApplied, 1);
  assert.ok(ae.comps.has(data.compId));
  assert.ok(data.warnings.includes("The failing operation belongs to element box."));
  assert.match(data.undo, /1 Ctrl\+Z in After Effects reverts the scene \(comp\)/);
});

test("the check before the build accepts NTSC rates with a key on the last frame", async () => {
  for (const [frameRate, nominal] of [
    [23.976, 24],
    [29.97, 30],
    [59.94, 60]
  ] as const)
    for (const durationFrames of [1, 90, 2800]) {
      const ae = fake();
      const original = ae.request.bind(ae);
      // AE stores these rates as 24000/1001, 30000/1001 and 60000/1001.
      ae.request = async (input, pin) => {
        const reply = await original(input, pin);
        if (input.method === "applyBatch")
          for (const comp of ae.comps.values())
            if (comp.name === "Scene test") {
              comp.frameDuration = 1001 / (nominal * 1000);
              comp.durationSeconds = durationFrames * comp.frameDuration;
            }
        return reply;
      };
      const spec = scene(
        [{ id: "bg", type: "solid" }],
        [
          {
            target: "bg",
            property: "opacity",
            keys: [{ frame: durationFrames - 1, value: 100, ease: "linear" }]
          }
        ]
      );
      spec.comp.frameRate = frameRate;
      spec.comp.durationFrames = durationFrames;
      const label = frameRate + " fps, " + durationFrames + " frames: ";
      const dry = await (await connect(ae))("ae_build_scene", { scene: spec, dryRun: true });
      assert.equal(dry.isError, false, label + JSON.stringify(dry.data));
      const build = await buildScene(ae, spec, "ntsc-last-frame");
      assert.equal(build.status, "ok", label + JSON.stringify(build.error));
    }
});

test("fitText keeps keyed text in place and aligns parented text from its layer box", () => {
  const safe = safeArea([1920, 1080], 0.05);
  const base = {
    id: "t",
    maxWidth: 500,
    align: { h: "center" as const, v: "center" as const },
    center: [960, 540] as [number, number],
    origin: [960, 560] as [number, number],
    offset: [0, 0] as [number, number],
    size: 100,
    parent: null,
    positionKeyed: false
  };
  const fix = fitText(base, [400, 480, 1400, 560], [960, 560], safe, [1920, 1080]);
  assert.equal(fix.size, 49);
  assert.ok(fix.position);
  assert.deepEqual(
    fitText(
      { ...base, positionKeyed: true },
      [460, 480, 1460, 560],
      [960, 560],
      safe,
      [1920, 1080]
    ),
    { size: 49 }
  );
  const parented = { ...base, parent: "g", maxWidth: 2000 };
  // Without its layer box a parented text cannot be aligned; with it, the
  // parent's movement by the settled frame does not matter.
  assert.deepEqual(fitText(parented, [0, 0, 10, 10], [40, 20], safe, [1920, 1080]), {});
  assert.deepEqual(
    fitText(parented, [0, 0, 10, 10], [40, 20], safe, [1920, 1080], [-500, -90, 500, -10]),
    { position: [40, 50] }
  );
});

test("the fit pass re-aligns parented text even after its group moved", async () => {
  const ae = fake();
  const build = await buildScene(
    ae,
    scene(
      [
        { id: "logo", type: "group", layout: { position: [960, 540] } },
        {
          id: "word",
          type: "text",
          text: "COEH",
          size: 100,
          parent: "logo",
          layout: { position: [960, 600] }
        }
      ],
      [
        {
          target: "logo",
          property: "position",
          keys: [
            { frame: 0, value: [960, 540], ease: "linear" },
            { frame: 30, value: [700, 300], ease: "linear" }
          ]
        },
        {
          target: "logo",
          property: "opacity",
          keys: [
            { frame: 0, value: 0, ease: "linear" },
            { frame: 30, value: 100, ease: "linear" }
          ]
        }
      ]
    ),
    "parented-fit"
  );
  assert.equal(build.status, "ok", JSON.stringify(build.error));
  assert.deepEqual(build.fitted, [{ id: "word", moved: true }]);
  // Re-checked once its group has settled, not mid-fade at frame 0.
  assert.deepEqual(build.warnings, []);
  const layer = [...ae.comps.values()].at(-1)!.layers.find((entry) => entry.text)!;
  const position = layer.properties.find((property) => property.path[1] === "ADBE Position")!;
  // The fake text box is centered on its origin, so the fit undoes the
  // baseline offset: 60 px below the group, in parent space.
  assert.deepEqual(position.value, [0, 60]);
  const opacity = layer.properties.find((property) => property.path[1] === "ADBE Opacity")!;
  assert.equal(opacity.keys.length, 2);
});

test("a child of a solid lands where the same unparented element lands", async () => {
  const mark: SceneSpec["elements"][number] = {
    id: "mark",
    type: "shape",
    shape: "rect",
    size: [40, 40],
    layout: { position: [960, 600] }
  };
  const plainAe = fake();
  const plain = await buildScene(plainAe, scene([mark]), "solid-parent-plain");
  const parentedAe = fake();
  const parented = await buildScene(
    parentedAe,
    scene([
      { id: "card", type: "solid", size: [800, 400], layout: { position: [960, 540] } },
      { ...mark, parent: "card" }
    ]),
    "solid-parent"
  );
  assert.equal(plain.status, "ok", JSON.stringify(plain.error));
  assert.equal(parented.status, "ok", JSON.stringify(parented.error));
  const expected = worldAnchorAt(plainAe, plain.compId!, plain.layers["mark"]!);
  const actual = worldAnchorAt(parentedAe, parented.compId!, parented.layers["mark"]!);
  assert.ok(
    Math.abs(actual[0] - expected[0]) < 0.01 && Math.abs(actual[1] - expected[1]) < 0.01,
    "parented " + actual + " vs unparented " + expected
  );
});

test("the fit pass lands a text child of a solid where the unparented text lands", async () => {
  const word: SceneSpec["elements"][number] = {
    id: "word",
    type: "text",
    text: "Hi",
    size: 80,
    layout: { position: [960, 600] }
  };
  const plainAe = fake();
  const plain = await buildScene(plainAe, scene([word]), "solid-parent-text-plain");
  const parentedAe = fake();
  const parented = await buildScene(
    parentedAe,
    scene([
      { id: "card", type: "solid", size: [800, 400], layout: { position: [960, 540] } },
      { ...word, parent: "card" }
    ]),
    "solid-parent-text"
  );
  assert.equal(plain.status, "ok", JSON.stringify(plain.error));
  assert.equal(parented.status, "ok", JSON.stringify(parented.error));
  const expected = worldAnchorAt(plainAe, plain.compId!, plain.layers["word"]!);
  const actual = worldAnchorAt(parentedAe, parented.compId!, parented.layers["word"]!);
  assert.ok(
    Math.abs(actual[0] - expected[0]) < 0.01 && Math.abs(actual[1] - expected[1]) < 0.01,
    "parented " + actual + " vs unparented " + expected
  );
});

test("a scene build does not warn about the intended setParent jump", async () => {
  const ae = fake();
  const build = await buildScene(
    ae,
    scene([
      { id: "logo", type: "group", layout: { position: [960, 540] } },
      {
        id: "mark",
        type: "shape",
        shape: "rect",
        size: [40, 40],
        parent: "logo",
        layout: { position: [1000, 540] }
      }
    ]),
    "setparent-warning"
  );
  assert.equal(build.status, "ok", JSON.stringify(build.error));
  assert.ok(
    !build.warnings.some((warning) => warning.includes("setParent")),
    JSON.stringify(build.warnings)
  );
});

test("recreation confidence and fallback are validated and echoed in the build result", async () => {
  const ae = fake();
  const elements: SceneSpec["elements"] = [
    { id: "bg", type: "solid", confidence: "high", fallback: "native" },
    { id: "logo", type: "shape", shape: "ellipse", size: [80, 80], fallback: "placeholder" },
    { id: "plain", type: "null" }
  ];
  const build = await buildScene(ae, scene(elements), "recreate");
  assert.equal(build.status, "ok");
  assert.deepEqual(build.recreation, [
    { id: "bg", confidence: "high", fallback: "native" },
    { id: "logo", fallback: "placeholder" }
  ]);
  assert.equal((await buildScene(fake(), scene([elements[2]!]), "plain")).recreation, undefined);
  const call = await connect(fake());
  const refused = await call("ae_build_scene", {
    scene: scene([{ id: "bg", type: "solid", confidence: "sure" } as never]),
    dryRun: true
  });
  assert.equal(refused.isError, true);
  assert.match(JSON.stringify(refused.data), /confidence is high, medium or low/);
});

test("a failing inspection after the comp plan is a partial result, not a refusal", async () => {
  const ae = fake();
  const original = ae.request.bind(ae);
  let applied = 0;
  ae.request = async (input, pin) => {
    if (input.method === "applyBatch") applied++;
    if (applied > 0 && input.method === "inspectComp")
      throw new MotionAgentError(agentError("TIMEOUT", "inspect timed out"));
    return original(input, pin);
  };
  const build = await buildScene(ae, scene([{ id: "bg", type: "solid" }]), "partial");
  assert.equal(build.status, "partial");
  assert.equal(build.plansApplied, 1);
  assert.equal(build.error?.code, "TIMEOUT");
  assert.equal(build.error?.partialChanges, true);
  assert.notEqual(build.compId, undefined);
});

test("installedFonts refuses a font page that does not advance", async () => {
  const ae = fake();
  const original = ae.request.bind(ae);
  ae.request = async (input, pin) => {
    const reply = await original(input, pin);
    if (input.method === "listFonts")
      (reply.result.data as { nextOffset: number | null }).nextOffset = 0;
    return reply;
  };
  await assert.rejects(
    installedFonts(ae),
    (error: unknown) =>
      error instanceof MotionAgentError &&
      error.detail.code === "HOST_EXCEPTION" &&
      /invalid font page/.test(error.detail.message)
  );
});

test("ae_build_scene applies element effects, keys and element-to-layer references in FakeAe", async () => {
  const ae = fake();
  const call = await connect(ae);
  const spec = scene([
    {
      id: "bg",
      type: "solid",
      effects: [
        {
          effect: "ADBE Ramp",
          params: { "Start Color": "#0E0F14", "End Color": "#1B2848" }
        }
      ]
    },
    { id: "map", type: "solid" },
    {
      id: "title",
      type: "text",
      text: "FX",
      size: 120,
      effects: [
        {
          effect: "ADBE Glo2",
          params: { "Glow Radius": 24 },
          keys: {
            "Glow Intensity": [
              { frame: 0, value: 0, ease: "linear" },
              { frame: 15, value: 1.5, ease: "easeOut" }
            ]
          }
        },
        {
          effect: "ADBE Displacement Map",
          params: { "Displacement Map Layer": "map", "Max Horizontal Displacement": 18 }
        }
      ]
    }
  ]);
  const { isError, data } = await call("ae_build_scene", { scene: spec });
  assert.equal(isError, false, JSON.stringify(data));
  assert.equal(data.status, "ok");
  const comp = ae.comps.get(data.compId)!;
  const titleLayer = comp.layers.find((layer) => layer.id === data.layers.title)!;
  assert.equal(titleLayer.effects?.length, 2);
  assert.equal(titleLayer.effects?.[0]!.matchName, "ADBE Glo2");
  assert.equal(
    titleLayer.effects?.[0]!.params?.find((p) => p.matchName === "ADBE Glo2-0004")?.keys.length,
    2
  );
  assert.equal(titleLayer.effects?.[1]!.matchName, "ADBE Displacement Map");
  assert.equal(
    titleLayer.effects?.[1]!.params?.find((p) => p.matchName === "ADBE Displacement Map-0001")
      ?.value,
    data.layers.map
  );
});

test("buildScene reuses createdCompRevisions instead of capturing plan context again after createComp", async () => {
  const ae = fake();
  const build = await buildScene(ae, scene([{ id: "bg", type: "solid" }]), "reuse-rev");
  assert.equal(build.status, "ok", JSON.stringify(build.error));
  assert.equal(ae.requests.filter((entry) => entry.method === "listFonts").length, 1);
  assert.equal(ae.requests.filter((entry) => entry.method === "inspectComp").length, 2);
});

test("buildScene inspects the new comp again for a fractional frame rate", async () => {
  const ae = fake();
  const spec = scene([{ id: "bg", type: "solid" }]) as { comp: { frameRate: number } };
  spec.comp.frameRate = 29.97;
  const build = await buildScene(ae, spec, "ntsc-rate");
  assert.equal(build.status, "ok", JSON.stringify(build.error));
  assert.ok(ae.requests.filter((entry) => entry.method === "inspectComp").length >= 2);
  assert.ok(ae.requests.filter((entry) => entry.method === "listFonts").length >= 2);
});

// Frames the fit pass itself asked checkLayers for, in request order. Its
// hostRead calls carry no session pin; the plans' own structural checks do.
const recordFitFrames = (ae: FakeAe): number[] => {
  const frames: number[] = [];
  const original = ae.request.bind(ae);
  ae.request = async (input, pin) => {
    if (input.method === "checkLayers" && pin === undefined)
      frames.push(...(input.params as { frames: number[] }).frames);
    return original(input, pin);
  };
  return frames;
};
const textLayer = (ae: FakeAe) =>
  [...ae.comps.values()].at(-1)!.layers.find((entry) => entry.text)!;
const textPosition = (ae: FakeAe): number[] =>
  textLayer(ae).properties.find((property) => property.path[1] === "ADBE Position")!
    .value as number[];

test("the fit pass measures a scale-in text at its last key frame, as before", async () => {
  const ae = fake();
  const frames = recordFitFrames(ae);
  const build = await buildScene(
    ae,
    scene(
      [
        { id: "t", type: "text", text: "HI", size: 100, layout: { align: { h: "left", v: "top" } } }
      ],
      [
        {
          target: "t",
          property: "scale",
          keys: [
            { frame: 0, value: [0, 0], ease: "linear" },
            { frame: 12, value: [100, 100], ease: "linear" }
          ]
        }
      ]
    ),
    "scale-in"
  );
  assert.equal(build.status, "ok", JSON.stringify(build.error));
  assert.ok(frames.length > 0);
  assert.ok(
    frames.every((frame) => frame === 12),
    JSON.stringify(frames)
  );
});

test("a text that scales in and out lands where the same text without the exit lands", async () => {
  const element: SceneSpec["elements"][number] = {
    id: "t",
    type: "text",
    text: "HELLO WORLD",
    size: 100,
    layout: { align: { h: "left", v: "top" } }
  };
  const pop = (exit: boolean): SceneSpec["animations"] => [
    {
      target: "t",
      property: "scale",
      keys: exit
        ? [
            { frame: 0, value: [0, 0], ease: "linear" },
            { frame: 12, value: [100, 100], ease: "linear" },
            { frame: 75, value: [100, 100], ease: "linear" },
            { frame: 85, value: [0, 0], ease: "linear" }
          ]
        : [
            { frame: 0, value: [0, 0], ease: "linear" },
            { frame: 12, value: [100, 100], ease: "linear" }
          ]
    }
  ];
  const plain = fake(),
    exiting = fake();
  const frames = recordFitFrames(exiting);
  const a = await buildScene(plain, scene([element], pop(false)), "fit-plain");
  const b = await buildScene(exiting, scene([element], pop(true)), "fit-exit");
  assert.equal(a.status, "ok", JSON.stringify(a.error));
  assert.equal(b.status, "ok", JSON.stringify(b.error));
  // The exit is measured at its last visible frame (75), not at the zero-size
  // end of the exit (85), where the old rule placed the text on the safe edge.
  assert.ok(frames.length > 0);
  assert.ok(
    frames.every((frame) => frame === 75),
    JSON.stringify(frames)
  );
  assert.deepEqual(textPosition(exiting), textPosition(plain));
  assert.equal(textLayer(exiting).text!.size, textLayer(plain).text!.size);
  assert.deepEqual(b.fitted, a.fitted);
});

test("a too wide text with a scale exit is shrunk like the one without", async () => {
  const wide = (exit: boolean): SceneSpec =>
    scene(
      [
        {
          id: "t",
          type: "text",
          text: "A VERY LONG HEADLINE THAT NEVER FITS",
          size: 200,
          maxWidth: 1000,
          layout: { align: { h: "left", v: "top" } }
        }
      ],
      exit
        ? [
            {
              target: "t",
              property: "scale",
              keys: [
                { frame: 0, value: [100, 100], ease: "linear" },
                { frame: 40, value: [100, 100], ease: "linear" },
                { frame: 85, value: [0, 0], ease: "linear" }
              ]
            }
          ]
        : []
    );
  const plain = fake(),
    exiting = fake();
  const a = await buildScene(plain, wide(false), "wide-plain");
  const b = await buildScene(exiting, wide(true), "wide-exit");
  assert.equal(a.status, "ok", JSON.stringify(a.error));
  assert.equal(b.status, "ok", JSON.stringify(b.error));
  assert.ok(a.fitted[0]!.size! < 200, "the plain text is shrunk");
  // Width 0 at the end of the exit used to look like it fits: no shrink at all.
  assert.equal(textLayer(exiting).text!.size, textLayer(plain).text!.size);
  assert.deepEqual(b.fitted, a.fitted);
});

test("an exit by an ancestor group's scale is measured at the last visible frame", async () => {
  const ae = fake();
  const frames = recordFitFrames(ae);
  const build = await buildScene(
    ae,
    scene(
      [
        { id: "g", type: "group", layout: { position: [960, 540] } },
        {
          id: "t",
          type: "text",
          text: "HI",
          size: 100,
          parent: "g",
          layout: { position: [960, 600] }
        }
      ],
      [
        {
          target: "g",
          property: "scale",
          keys: [
            { frame: 0, value: [100, 100], ease: "linear" },
            { frame: 20, value: [100, 100], ease: "linear" },
            { frame: 30, value: [0, 0], ease: "linear" }
          ]
        }
      ]
    ),
    "group-exit"
  );
  assert.equal(build.status, "ok", JSON.stringify(build.error));
  // FakeAe's checkLayers measures a layer's own transform only (deliberately
  // independent geometry), so the frame asked for is what proves the rule here.
  assert.ok(frames.length > 0);
  assert.ok(
    frames.every((frame) => frame === 20),
    JSON.stringify(frames)
  );
});

test("a text that fades in and out is measured at its last visible frame", async () => {
  const ae = fake();
  const frames = recordFitFrames(ae);
  const build = await buildScene(
    ae,
    scene(
      [{ id: "t", type: "text", text: "HI", size: 100, layout: { position: [960, 540] } }],
      [
        {
          target: "t",
          property: "opacity",
          keys: [
            { frame: 0, value: 0, ease: "linear" },
            { frame: 10, value: 100, ease: "linear" },
            { frame: 20, value: 100, ease: "linear" },
            { frame: 30, value: 0, ease: "linear" }
          ]
        }
      ]
    ),
    "fade-in-out"
  );
  assert.equal(build.status, "ok", JSON.stringify(build.error));
  assert.ok(frames.length > 0);
  assert.ok(
    frames.every((frame) => frame === 20),
    JSON.stringify(frames)
  );
});

test("a text at zero scale throughout is not moved and warns it could not be measured", async () => {
  const ae = fake();
  const spec = scene(
    [{ id: "t", type: "text", text: "HI", size: 100, layout: { align: { h: "left", v: "top" } } }],
    [
      {
        target: "t",
        property: "scale",
        keys: [
          { frame: 0, value: [0, 0], ease: "linear" },
          { frame: 30, value: [0, 0], ease: "linear" }
        ]
      }
    ]
  );
  const build = await buildScene(ae, spec, "zero-scale");
  assert.equal(build.status, "ok", JSON.stringify(build.error));
  assert.deepEqual(build.fitted, [], "nothing is moved or resized");
  assert.ok(
    build.warnings.some((warning) => /^Text t could not be measured/.test(warning)),
    build.warnings.join("\n")
  );
  // The layer keeps the position it was created with.
  const created = compileScene(spec, ["ArialMT", "Arial-BoldMT"]).operations.find(
    (op) => op.op === "createText"
  ) as { position: number[] };
  assert.deepEqual(textPosition(ae), created.position);
});
