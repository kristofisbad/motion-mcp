import type {
  Pair,
  PlanKey,
  SceneAnimation,
  SceneColor,
  SceneElement,
  SceneSpec
} from "@motion-mcp/contracts";

type Rig = Extract<SceneElement, { type: "rig" }>;
const round = (value: number) => Math.round(value * 100) / 100;
function origin(rig: Rig, size: Pair): Pair {
  const offset = rig.layout?.offset ?? [0, 0];
  const base = rig.layout?.position ?? [size[0] / 2, size[1] / 2];
  return [base[0] + offset[0], base[1] + offset[1]];
}
const linear = (frame: number, value: number | Pair): PlanKey => ({ frame, value, ease: "linear" });
function line(from: Pair, to: Pair) {
  return {
    vertices: [from, to],
    inTangents: [
      [0, 0],
      [0, 0]
    ] as Pair[],
    outTangents: [
      [0, 0],
      [0, 0]
    ] as Pair[],
    closed: false as const
  };
}
// Bicycle: a group travels; wheels turn by distance, the crank spins once per
// second and the legs swing around the hip in opposite phase.
function bicycle(
  rig: Rig,
  scene: SceneSpec
): { elements: SceneElement[]; animations: SceneAnimation[] } {
  const s = rig.scale ?? 1,
    color: SceneColor = rig.color ?? "text",
    accent: SceneColor = rig.accent ?? "accent";
  const [ox, oy] = origin(rig, scene.comp.size);
  const end = scene.comp.durationFrames - 1;
  const fps = scene.comp.frameRate;
  const halfTurn = Math.max(1, Math.round(fps / 2));
  const r = 90 * s,
    stroke = (width: number) => ({ color, width: round(width * s) });
  const at = (x: number, y: number): Pair => [round(ox + x * s), round(oy + y * s)];
  const id = (part: string) => (rig.id + "_" + part).slice(0, 64);
  const travel = rig.travel ?? [-300 * s, scene.comp.size[0] + 300 * s];
  const degrees = round(((travel[1] - travel[0]) / (2 * Math.PI * r)) * 360);
  const group = id("rig");
  const rear: Pair = [-150, -90],
    front: Pair = [150, -90],
    crank: Pair = [0, -90],
    seat: Pair = [-55, -230],
    head: Pair = [120, -250],
    hip: Pair = [-50, -250];
  const rel = (point: Pair): Pair => [round(point[0] * s), round(point[1] * s)];
  const elements: SceneElement[] = [
    {
      id: group,
      type: "group",
      name: rig.name ?? "Bicycle",
      parent: rig.parent,
      layout: { position: [ox, oy] }
    } as SceneElement,
    {
      id: id("frame"),
      type: "shape",
      shape: "path",
      name: "Frame",
      parent: group,
      geometry: {
        vertices: [rel(rear), rel(seat), rel(head), rel(crank)],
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
      },
      fill: color,
      fillOpacity: 0,
      stroke: stroke(10),
      layout: { position: [ox, oy] }
    },
    {
      id: id("fork"),
      type: "shape",
      shape: "path",
      name: "Fork",
      parent: group,
      geometry: line(rel(head), rel(front)),
      fill: color,
      fillOpacity: 0,
      stroke: stroke(10),
      layout: { position: [ox, oy] }
    }
  ];
  const animations: SceneAnimation[] = [
    {
      target: group,
      property: "position",
      keys: [linear(0, [round(travel[0]), oy]), linear(end, [round(travel[1]), oy])]
    }
  ];
  for (const [name, point] of [
    ["back", rear],
    ["front", front]
  ] as const) {
    const wheel = id("wheel_" + name);
    elements.push({
      id: wheel,
      type: "shape",
      shape: "ellipse",
      name: "Wheel " + name,
      parent: group,
      size: [round(2 * r), round(2 * r)],
      fill: color,
      fillOpacity: 0,
      stroke: stroke(8),
      layout: { position: at(...point) }
    });
    for (const [spoke, from, to] of [
      ["h", [-r + 6 * s, 0], [r - 6 * s, 0]],
      ["v", [0, -r + 6 * s], [0, r - 6 * s]]
    ] as const)
      elements.push({
        id: id("spoke_" + name + "_" + spoke),
        type: "shape",
        shape: "path",
        name: "Spoke " + name,
        parent: wheel,
        geometry: line([round(from[0]), round(from[1])], [round(to[0]), round(to[1])]),
        fill: color,
        fillOpacity: 0,
        stroke: stroke(4),
        layout: { position: at(...point) }
      });
    animations.push({
      target: wheel,
      property: "rotation",
      keys: [linear(0, 0), linear(end, degrees)]
    });
  }
  elements.push({
    id: id("crank"),
    type: "shape",
    shape: "rect",
    name: "Crank",
    parent: group,
    size: [round(70 * s), round(10 * s)],
    fill: color,
    layout: { position: at(...crank) }
  });
  animations.push({
    target: id("crank"),
    property: "rotation",
    keys: [linear(0, 0), linear(end, round((end / fps) * 360))]
  });
  elements.push(
    {
      id: id("body"),
      type: "shape",
      shape: "path",
      name: "Rider body",
      parent: group,
      geometry: line([0, 0], [round(70 * s), round(-120 * s)]),
      fill: accent,
      fillOpacity: 0,
      stroke: { color: accent, width: round(14 * s) },
      layout: { position: at(...hip) }
    },
    {
      id: id("head"),
      type: "shape",
      shape: "ellipse",
      name: "Rider head",
      parent: group,
      size: [round(56 * s), round(56 * s)],
      fill: accent,
      layout: { position: at(hip[0] + 82, hip[1] - 150) }
    },
    {
      id: id("arm"),
      type: "shape",
      shape: "path",
      name: "Rider arm",
      parent: group,
      // Shoulder (end of the body line) to the handlebar.
      geometry: line([round(70 * s), round(-120 * s)], rel([head[0] - hip[0], head[1] - hip[1]])),
      fill: accent,
      fillOpacity: 0,
      stroke: { color: accent, width: round(10 * s) },
      layout: { position: at(...hip) }
    }
  );
  for (const [leg, phase] of [
    ["left", 1],
    ["right", -1]
  ] as const) {
    elements.push({
      id: id("leg_" + leg),
      type: "shape",
      shape: "path",
      name: "Rider leg " + leg,
      parent: group,
      geometry: line([0, 0], [round(50 * s), round(160 * s)]),
      fill: accent,
      fillOpacity: 0,
      stroke: { color: accent, width: round(12 * s) },
      layout: { position: at(...hip) }
    });
    const keys: { frame: number; value: number }[] = [];
    for (let frame = 0, step = 0; frame <= end && keys.length < 60; frame += halfTurn, step++)
      keys.push({ frame, value: phase * (step % 2 === 0 ? 18 : -18) });
    animations.push(
      keys.length > 1
        ? { target: id("leg_" + leg), property: "rotation", curve: "inOut", keys }
        : {
            target: id("leg_" + leg),
            property: "rotation",
            keys: [{ ...keys[0]!, ease: "linear" }]
          }
    );
  }
  return { elements, animations };
}
// Loader: dots pulse in turn; each cycle starts and ends at rest, so it loops.
function loader(
  rig: Rig,
  scene: SceneSpec
): { elements: SceneElement[]; animations: SceneAnimation[] } {
  const s = rig.scale ?? 1,
    count = rig.dots ?? 5,
    loop = rig.loopFrames ?? Math.min(60, scene.comp.durationFrames);
  const [ox, oy] = origin(rig, scene.comp.size);
  const id = (part: string) => (rig.id + "_" + part).slice(0, 64);
  const group = id("rig");
  const elements: SceneElement[] = [
    {
      id: group,
      type: "group",
      name: rig.name ?? "Loader",
      parent: rig.parent,
      layout: { position: [ox, oy] }
    } as SceneElement
  ];
  const animations: SceneAnimation[] = [];
  for (let index = 0; index < count; index++) {
    const dot = id("dot_" + (index + 1));
    elements.push({
      id: dot,
      type: "shape",
      shape: "ellipse",
      name: "Dot " + (index + 1),
      parent: group,
      size: [round(18 * s), round(18 * s)],
      fill: index % 2 === 0 ? (rig.color ?? "accent") : (rig.accent ?? rig.color ?? "accent"),
      layout: { position: [round(ox + (index - (count - 1) / 2) * 36 * s), oy] }
    });
    const start = Math.round((index * loop) / (2 * count));
    const frames = new Map<number, number>();
    for (let cycle = 0; cycle * loop < scene.comp.durationFrames; cycle++) {
      const base = cycle * loop;
      for (const [frame, value] of [
        [base, 100],
        [base + start, 100],
        [base + start + Math.round(loop / 4), 170],
        [base + start + Math.round(loop / 2), 100]
      ] as const)
        if (frame < scene.comp.durationFrames) frames.set(frame, value);
    }
    const keys = [...frames.entries()]
      .sort((a, b) => a[0] - b[0])
      .slice(0, 60)
      .map(([frame, value]) => ({ frame, value: [value, value] as Pair }));
    animations.push(
      keys.length > 1
        ? { target: dot, property: "scale", curve: "inOutStrong", keys }
        : { target: dot, property: "scale", keys: [{ ...keys[0]!, ease: "linear" }] }
    );
  }
  return { elements, animations };
}
// Replaces rig elements with ordinary elements and keys (in place, so z order holds).
export function expandRigs(scene: SceneSpec): SceneSpec {
  if (!scene.elements.some((element) => element.type === "rig")) return scene;
  const elements: SceneElement[] = [];
  const animations: SceneAnimation[] = [];
  // The rig's own id refers to its group (parents and user animations).
  const groups = new Map<string, string>();
  for (const element of scene.elements) {
    if (element.type !== "rig") {
      elements.push(element);
      continue;
    }
    const expanded = element.rig === "bicycle" ? bicycle(element, scene) : loader(element, scene);
    if (element.effects !== undefined) expanded.elements[0]!.effects = element.effects;
    groups.set(element.id, expanded.elements[0]!.id);
    elements.push(...expanded.elements);
    animations.push(...expanded.animations);
  }
  const target = (id: string) => groups.get(id) ?? id;
  return {
    ...scene,
    elements: elements.map((element) =>
      element.parent !== undefined && groups.has(element.parent)
        ? { ...element, parent: target(element.parent) }
        : element
    ),
    animations: [
      ...animations,
      ...scene.animations.map((animation) => ({ ...animation, target: target(animation.target) }))
    ]
  };
}
