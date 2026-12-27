import { BATCH_CONTRACT, sceneElementAnchor } from "@motion-mcp/contracts";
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
export function origin(rig: Rig, size: Pair): Pair {
  const offset = rig.layout?.offset ?? [0, 0];
  const base = rig.layout?.position ?? [size[0] / 2, size[1] / 2];
  return [base[0] + offset[0], base[1] + offset[1]];
}
const linear = (frame: number, value: number | Pair): PlanKey => ({ frame, value, ease: "linear" });

// One property takes at most BATCH_CONTRACT.limits.keys keys in a plan: the
// batch budget counts every setKeyframes operation on the property together,
// so extra blocks cannot hold the rest. A long comp therefore re-spaces the
// keys across the whole duration — the motion stays complete with fewer keys
// instead of freezing at the limit.
function fitFrames(frames: number[], end: number): number[] {
  const limit = BATCH_CONTRACT.limits.keys;
  if (frames.length <= limit) return frames;
  const fitted: number[] = [];
  for (let index = 0; index < limit; index++) fitted.push(Math.round((index * end) / (limit - 1)));
  return fitted;
}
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
// second and the legs swing around the hip in opposite phase. parentAt is the
// comp-space point the parent's space origin maps to (its position minus its
// anchor point): position keys of a parented element are relative to its
// parent (the space scene.ts creates the group in), so the travel keys shift
// by it and the rig follows the same comp-space path.
function bicycle(
  rig: Rig,
  scene: SceneSpec,
  parentAt?: Pair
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
      keys: [
        linear(
          0,
          parentAt === undefined
            ? [round(travel[0]), oy]
            : [round(travel[0] - parentAt[0]), round(oy - parentAt[1])]
        ),
        linear(
          end,
          parentAt === undefined
            ? [round(travel[1]), oy]
            : [round(travel[1] - parentAt[0]), round(oy - parentAt[1])]
        )
      ]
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
    const natural: number[] = [];
    for (let frame = 0; frame <= end; frame += halfTurn) natural.push(frame);
    const keys = fitFrames(natural, end).map((frame, step) => ({
      frame,
      value: phase * (step % 2 === 0 ? 18 : -18)
    }));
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
// fitLoaderKeys keeps every cycle's pulse inside the per-property key budget:
// the cycle-base rest goes first (it only repeats the previous rest), then the
// post-peak rest, and when not even one rest-and-peak pair per cycle fits,
// every k-th pulse is kept — always the last — so the dots oscillate to the
// final frame instead of freezing at key 60.
function fitLoaderKeys(cycles: { frame: number; value: number }[][]) {
  const limit = BATCH_CONTRACT.limits.keys;
  const flat = cycles.flat();
  if (flat.length <= limit) return flat;
  const pair = (cycle: { frame: number; value: number }[]) => {
    const peak = cycle.findIndex((entry) => entry.value > 100);
    if (peak === -1) return cycle;
    return peak === 0 ? cycle.slice(0, 1) : cycle.slice(peak - 1, peak + 1);
  };
  const perCycle = Math.floor(limit / cycles.length);
  if (perCycle >= 2) {
    return cycles.flatMap((cycle) => {
      const peak = cycle.findIndex((entry) => entry.value > 100);
      if (peak === -1) return cycle;
      const keep = new Set<number>([peak]);
      if (peak > 0) keep.add(peak - 1);
      if (perCycle >= 3 && peak + 1 < cycle.length) keep.add(peak + 1);
      if (perCycle >= 4) cycle.forEach((_, index) => keep.add(index));
      return cycle.filter((_, index) => keep.has(index));
    });
  }
  const step = Math.max(1, Math.ceil((cycles.length * 2) / limit));
  const kept: { frame: number; value: number }[] = [];
  for (let index = 0; index < cycles.length; index += step) kept.push(...pair(cycles[index]!));
  const last = pair(cycles[cycles.length - 1]!);
  // Append the final pair only when the sampled loop did not already end on
  // it: comparing with its first frame would re-add a pair already kept.
  if (kept[kept.length - 1]!.frame < last[last.length - 1]!.frame) kept.push(...last);
  return kept.slice(Math.max(0, kept.length - limit));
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
    const cycles: { frame: number; value: number }[][] = [];
    for (let cycle = 0; cycle * loop < scene.comp.durationFrames; cycle++) {
      const base = cycle * loop;
      const frames = new Map<number, number>();
      for (const [frame, value] of [
        [base, 100],
        [base + start, 100],
        [base + start + Math.round(loop / 4), 170],
        [base + start + Math.round(loop / 2), 100]
      ] as const)
        if (frame < scene.comp.durationFrames) frames.set(frame, value);
      cycles.push(
        [...frames.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([frame, value]) => ({ frame, value }))
      );
    }
    const keys = fitLoaderKeys(cycles).map(({ frame, value }) => ({
      frame,
      value: [value, value] as Pair
    }));
    animations.push(
      keys.length > 1
        ? { target: dot, property: "scale", curve: "inOutStrong", keys }
        : { target: dot, property: "scale", keys: [{ ...keys[0]!, ease: "linear" }] }
    );
  }
  return { elements, animations };
}
// Replaces rig elements with ordinary elements and keys (in place, so z order holds).
// placedPosition maps element ids to the comp-space position each is created
// at (text: baseline point; rigs: their group's position) — the same values
// compileScene uses to turn layout positions into parent space. A rig's travel
// keys are written in its parent's space, like any position keys of a
// parented element.
export function expandRigs(
  scene: SceneSpec,
  placedPosition?: ReadonlyMap<string, Pair>
): SceneSpec {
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
    let parentAt =
      element.parent !== undefined && placedPosition !== undefined
        ? placedPosition.get(element.parent)
        : undefined;
    if (parentAt !== undefined && element.parent !== undefined) {
      // Travel keys are written in the parent's space like any position keys
      // of a parented element (scene.ts local), so the parent's anchor shifts
      // them too: the space's origin sits at the position minus the anchor.
      const parent = scene.elements.find((entry) => entry.id === element.parent);
      if (parent !== undefined) {
        const anchor = sceneElementAnchor(parent, scene.comp.size);
        parentAt = [parentAt[0] - anchor[0], parentAt[1] - anchor[1]];
      }
    }
    const expanded =
      element.rig === "bicycle" ? bicycle(element, scene, parentAt) : loader(element, scene);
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
