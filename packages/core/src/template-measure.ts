// ae_save_template (Stage 3): measures the user's own animated layers into a
// draft template file. Pure and deterministic: the server passes the inspected
// layers exactly as its inspectLayers read returns them plus the comp settings;
// every refusal throws MotionAgentError with a readable reason. The generated
// template restores the measured motion at default params on layers with the
// same resting values in a comp of the same size and frame rate.
import {
  PROPERTY_ALIASES,
  agentError,
  type JsonValue,
  type TemplateFile
} from "@motion-mcp/contracts";
import { MotionAgentError } from "./errors";
import { templateIdFrom } from "./template-library";

export type MeasureCategory = "entrance" | "exit" | "emphasis" | "loop";

// The inspected shapes this module reads (raw host data, not the compacted
// tool reply). Fields the host may omit are optional; missing means default.
export interface MeasureKey {
  timeSeconds?: number;
  frame?: number;
  value?: JsonValue;
  planEase?: unknown;
  inInterpolation?: string;
  outInterpolation?: string;
  incoming?: unknown;
  outgoing?: unknown;
}
export interface MeasureProperty {
  path?: string[];
  value?: JsonValue;
  keys?: MeasureKey[];
  expressionEnabled?: boolean;
  dimensionsSeparated?: boolean;
  rovingKeys?: boolean;
  /** The host found spatial tangents that bend the path (panel 0.9 and newer). */
  curvedPath?: boolean;
  keysOmitted?: number;
}
export interface MeasureLayer {
  id?: number;
  name?: string;
  threeD?: boolean;
  inPoint?: number;
  outPoint?: number;
  properties?: MeasureProperty[];
  effects?: unknown;
  maskItems?: unknown;
  vectors?: unknown;
  text?: unknown;
  textAnimators?: unknown;
}
export interface MeasureComp {
  name: string;
  width: number;
  height: number;
  frameRate: number;
  durationFrames: number;
}
export interface MeasureInput {
  layers: MeasureLayer[];
  comp: MeasureComp;
  name: string;
  category: MeasureCategory;
  summary: string;
  description: string;
  /** Only keys from this comp frame to this one, for layers with other keys too. */
  frames?: readonly [number, number];
}

interface EaseDescriptor {
  speed: number;
  influence: number;
}
type ParsedEase =
  | { kind: "named"; name: string }
  | { kind: "custom"; incoming: EaseDescriptor[]; outgoing: EaseDescriptor[] }
  | null;

interface CandidateKey {
  k: number;
  value: JsonValue;
  ease: ParsedEase;
}

interface KeptProperty {
  alias: "position" | "scale" | "rotation" | "opacity";
  keys: CandidateKey[];
  resting: JsonValue;
  // Position only: whether the z dimension is written.
  withZ: boolean;
}

function fail(message: string): never {
  throw new MotionAgentError(agentError("INVALID_VALUE", message));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Six decimals: readable, and still the measured key at any size. Rounding by
// significant digits would move keys that travel far or sit late.
function tidy(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}
function num(value: number): string {
  return String(tidy(value));
}
function sameValue(a: JsonValue, b: JsonValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
function numbers(value: JsonValue | undefined): number[] | null {
  if (typeof value === "number") return [value];
  if (Array.isArray(value) && value.every((item) => typeof item === "number"))
    return value as number[];
  return null;
}

function easeSide(list: unknown): EaseDescriptor[] | null {
  if (!Array.isArray(list) || list.length === 0 || list.length > 3) return null;
  const out: EaseDescriptor[] = [];
  for (const item of list) {
    if (!isRecord(item) || typeof item.speed !== "number" || typeof item.influence !== "number")
      return null;
    // Handles drawn by hand can be shorter than the 0.1% a script may write.
    out.push({ speed: item.speed, influence: Math.min(100, Math.max(0.1, item.influence)) });
  }
  return out;
}
const NAMED = ["linear", "hold", "ease", "easeIn", "easeOut"];
// planEase is the host's exact answer. It is null for hand-drawn keys: very
// short handles, automatic ones, or one straight and one curved side. Those
// are rebuilt from the native sides. A straight side is the slope to its
// neighbour at one sixth influence. Only a key that eases in and then holds
// has no equivalent; on the last key a hold changes nothing.
function readEase(keys: MeasureKey[], index: number): ParsedEase {
  const key = keys[index]!;
  const first = index === 0;
  const last = index === keys.length - 1;
  const plan = key.planEase;
  if (isRecord(plan) && typeof plan.ease === "string") {
    if (NAMED.includes(plan.ease)) return { kind: "named", name: plan.ease };
    if (plan.ease !== "custom") return null;
  }
  const given = isRecord(plan) ? plan : key;
  const inward = isRecord(plan) ? "bezier" : key.inInterpolation;
  const outward = isRecord(plan) ? "bezier" : key.outInterpolation;
  if (!last && outward === "hold") return first ? { kind: "named", name: "hold" } : null;
  if (!first && inward === "hold") return null;
  const incoming = easeSide(given.incoming);
  const outgoing = easeSide(given.outgoing);
  if (incoming === null || outgoing === null) return null;
  const side = (
    list: EaseDescriptor[],
    type: string | undefined,
    other: MeasureKey | undefined
  ) => {
    // Nothing plays before the first key or after the last one.
    if (other === undefined) return list.map(({ influence }) => ({ speed: 0, influence }));
    if (type !== "linear") return list;
    const a = numbers(key.value);
    const b = numbers(other.value);
    const seconds = (other.timeSeconds ?? NaN) - (key.timeSeconds ?? NaN);
    if (a === null || b === null || !Number.isFinite(seconds) || seconds === 0) return null;
    const slopes = a.map((value, axis) => ((b[axis] ?? value) - value) / seconds);
    // One descriptor for several values is a spatial property: speed along the path.
    const along = list.length === 1 && a.length > 1;
    return list.map((_, axis) => ({
      speed: along ? Math.hypot(...slopes) : (slopes[axis] ?? 0),
      influence: 100 / 6
    }));
  };
  const before = side(incoming, inward, keys[index - 1]);
  const after = side(outgoing, outward, keys[index + 1]);
  if (before === null || after === null) return null;
  return { kind: "custom", incoming: before, outgoing: after };
}

// A layer's animation without its place in time or on screen, to compare how
// two layers move.
function motionShape(
  layer: MeasureLayer,
  keysOf: KeyReader,
  entrance: boolean
): (string | number)[] {
  const parts: (string | number)[] = [];
  let origin: number | undefined;
  const list: [string, MeasureKey[]][] = [];
  for (const alias of ["position", "scale", "rotation", "opacity"] as const) {
    const path = PROPERTY_ALIASES[alias].join("/");
    const property = (layer.properties ?? []).find((item) => item.path?.join("/") === path);
    const keys = property === undefined ? [] : keysOf(property);
    if (keys.every((key) => sameValue(key.value ?? null, keys[0]!.value ?? null))) continue;
    list.push([alias, keys]);
    const first = keys[0]!.timeSeconds ?? 0;
    if (origin === undefined || first < origin) origin = first;
  }
  for (const [alias, keys] of list) {
    const resting = numbers(keys[entrance ? keys.length - 1 : 0]!.value) ?? [];
    const ratio = alias === "scale" || alias === "opacity";
    for (const key of keys)
      parts.push(
        alias,
        ((key.timeSeconds ?? 0) - origin!) * 100,
        ...(numbers(key.value) ?? []).map((value, axis) => {
          const base = resting[axis] ?? 0;
          return ratio && base !== 0 ? (value / base) * 100 : value - base;
        })
      );
  }
  return parts;
}
// Within half a pixel, percent, degree or hundredth of a second.
function sameMotion(a: (string | number)[], b: (string | number)[]): boolean {
  return (
    a.length === b.length &&
    a.every((value, index) => {
      const other = b[index]!;
      return typeof value === "number" && typeof other === "number"
        ? Math.abs(value - other) <= 0.5
        : value === other;
    })
  );
}
type KeyReader = (property: MeasureProperty) => MeasureKey[];

// Deep scan for animation the template does not keep: a `keyed` flag, an
// expressionEnabled flag or a nonempty keys array anywhere in a section.
function sectionAnimated(value: unknown, depth: number): boolean {
  if (depth > 6 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((item) => sectionAnimated(item, depth + 1));
  const record = value as Record<string, unknown>;
  if (record.keyed === true || record.expressionEnabled === true) return true;
  if (Array.isArray(record.keys) && record.keys.length > 0) return true;
  return Object.values(record).some((item) => sectionAnimated(item, depth + 1));
}

const FRIENDLY_PROPERTY: Record<string, string> = {
  "ADBE Anchor Point": "Anchor point",
  "ADBE Position_0": "Separated position X",
  "ADBE Position_1": "Separated position Y",
  "ADBE Position_2": "Separated position Z",
  "ADBE Rotate X": "X rotation",
  "ADBE Rotate Y": "Y rotation",
  "ADBE Orientation": "Orientation"
};

export function measureTemplate(input: MeasureInput): {
  template: TemplateFile;
  warnings: string[];
} {
  const id = templateIdFrom(input.name);
  if (id === null) fail("Give the template a name with letters.");
  const category = input.category;
  if (
    category !== "entrance" &&
    category !== "exit" &&
    category !== "emphasis" &&
    category !== "loop"
  )
    fail("Category is entrance, exit, emphasis or loop.");
  const comp = input.comp;
  const fps = comp.frameRate;
  if (!Number.isFinite(fps) || fps <= 0) fail("The comp has no usable frame rate.");
  if (!Number.isSafeInteger(comp.durationFrames) || comp.durationFrames < 1)
    fail("The comp has no usable duration.");
  const layers = input.layers;
  if (!Array.isArray(layers) || layers.length < 1 || layers.length > 50)
    fail("List 1-50 layers to measure.");
  const source = layers[0]!;
  const warnings: string[] = [];
  const exit = category === "exit";
  // Resting value: the last key for an entrance, the first key otherwise.
  const restingKey = exit || category === "emphasis" || category === "loop" ? "first" : "last";

  const range = input.frames;
  if (range !== undefined && range[0] >= range[1])
    fail("frames is [first, last] with the first before the last.");
  // Keys in time order, only the asked part of the timeline.
  const keysOf: KeyReader = (property) =>
    (Array.isArray(property.keys) ? property.keys : [])
      .filter((key) => {
        if (range === undefined || typeof key.timeSeconds !== "number") return true;
        const frame = Math.round(key.timeSeconds * fps);
        return frame >= range[0] && frame <= range[1];
      })
      .sort((a, b) => (a.timeSeconds ?? 0) - (b.timeSeconds ?? 0));
  const clampFrame = (frame: number): number => Math.min(Math.max(frame, 0), comp.durationFrames);

  const properties = Array.isArray(source.properties) ? source.properties : [];
  const findProperty = (path: readonly string[]): MeasureProperty | undefined =>
    properties.find(
      (property) => Array.isArray(property.path) && property.path.join("/") === path.join("/")
    );

  const kept: KeptProperty[] = [];
  const candidates: {
    alias: KeptProperty["alias"];
    path: readonly string[];
    label: string;
  }[] = [
    { alias: "position", path: PROPERTY_ALIASES.position, label: "Position" },
    { alias: "scale", path: PROPERTY_ALIASES.scale, label: "Scale" },
    { alias: "rotation", path: PROPERTY_ALIASES.rotation, label: "Rotation" },
    { alias: "opacity", path: PROPERTY_ALIASES.opacity, label: "Opacity" }
  ];
  const candidatePaths = new Set(candidates.map((candidate) => candidate.path.join("/")));

  for (const candidate of candidates) {
    const property = findProperty(candidate.path);
    if (property === undefined) continue;
    if (property.expressionEnabled === true) {
      warnings.push(candidate.label + " is expression-driven and is not kept.");
      continue;
    }
    if (candidate.alias === "position" && property.dimensionsSeparated === true) {
      warnings.push("Position is separated and is not kept.");
      continue;
    }
    if ((property.keysOmitted ?? 0) > 0) {
      warnings.push(candidate.label + " has too many keys to read and is not kept.");
      continue;
    }
    const rawKeys = keysOf(property);
    if (rawKeys.length === 0) continue;
    const keys: CandidateKey[] = [];
    let problem: string | undefined;
    for (const [index, key] of rawKeys.entries()) {
      const time = typeof key.timeSeconds === "number" ? key.timeSeconds : NaN;
      if (!Number.isFinite(time) || key.value === undefined) {
        problem = "has a key without a readable time or value";
        break;
      }
      const ease = readEase(rawKeys, index);
      if (ease === null) {
        problem =
          key.outInterpolation === "hold"
            ? "has a key that eases in and then holds"
            : "has a key whose ease cannot be kept";
        break;
      }
      keys.push({ k: time, value: key.value, ease });
    }
    if (problem !== undefined) {
      warnings.push(candidate.label + " " + problem + ", so it is not kept.");
      continue;
    }
    // Values that never change between keys are dropped.
    if (keys.every((key) => sameValue(key.value, keys[0]!.value))) continue;
    // Position and scale need number pairs (triples on 3D layers); rotation
    // and opacity need single numbers.
    const vector = candidate.alias === "position" || candidate.alias === "scale";
    const shaped = keys.every((key) => {
      const list = numbers(key.value);
      return vector ? list !== null && list.length >= 2 : list !== null && list.length === 1;
    });
    if (!shaped) {
      warnings.push(candidate.label + " has no usable values and is not kept.");
      continue;
    }
    const resting = keys[restingKey === "first" ? 0 : keys.length - 1]!.value;
    const restingNumbers = numbers(resting);
    if (restingNumbers === null) {
      warnings.push(candidate.label + " has no numeric resting value and is not kept.");
      continue;
    }
    if (candidate.alias === "scale" || candidate.alias === "opacity") {
      const zero = restingNumbers.some((value) => value === 0);
      if (zero)
        fail(
          candidate.label +
            " is 0 at the " +
            (restingKey === "last" ? "end" : "start") +
            ", where " +
            (category === "loop" ? "a loop" : "an " + category) +
            " rests. If the layer has more than one animation, pass frames [first, last] for the part to save."
        );
    }
    let withZ = false;
    if (candidate.alias === "position") {
      const threeD = source.threeD === true;
      const dims = Math.max(...keys.map((key) => numbers(key.value)?.length ?? 0));
      const zValues = keys.map((key) => numbers(key.value)?.[2]);
      withZ =
        threeD &&
        dims >= 3 &&
        zValues.every((value): value is number => typeof value === "number") &&
        zValues.some((value) => value !== zValues[0]);
      if (withZ) warnings.push("Position Z is kept: this template needs 3D target layers.");
      if (property.curvedPath === true)
        warnings.push("The motion path is curved; the layer will move in straight lines instead.");
    }
    if (candidate.alias === "scale" && source.threeD === true) {
      const zValues = keys.map((key) => numbers(key.value)?.[2]);
      if (
        zValues.every((value): value is number => typeof value === "number") &&
        zValues.some((value) => value !== zValues[0])
      )
        warnings.push("Scale Z changes and is not kept.");
    }
    kept.push({ alias: candidate.alias, keys, resting, withZ });
  }

  if (kept.length === 0)
    fail(["The first layer has no usable keys to save.", ...warnings].join(" "));

  // k counts seconds from the first key, or back from the last one for an exit.
  // Where the user's layers happened to start is not part of the movement: on
  // an untrimmed layer it would delay every use by empty time.
  const times = kept.flatMap((property) => property.keys.map((key) => key.k));
  const origin = exit ? Math.max(...times) : Math.min(...times);
  for (const property of kept)
    for (const key of property.keys) key.k = tidy(exit ? origin - key.k : key.k - origin);

  // Only the first layer is measured; say so when the others move differently.
  const shape = motionShape(source, keysOf, category === "entrance");
  const others = layers
    .slice(1)
    .filter((layer) => !sameMotion(motionShape(layer, keysOf, category === "entrance"), shape));
  if (others.length > 0)
    warnings.push(
      (others.length === 1 ? "1 layer moves" : others.length + " layers move") +
        " differently from the first one; every layer will move like the first."
    );

  // Every other keyed or expression-driven property of the source layer that
  // is not kept is named in the warnings.
  for (const property of properties) {
    const path = Array.isArray(property.path) ? property.path.join("/") : "";
    if (candidatePaths.has(path)) continue;
    const keyed =
      (Array.isArray(property.keys) && property.keys.length > 0) || (property.keysOmitted ?? 0) > 0;
    const driven = property.expressionEnabled === true;
    if (!keyed && !driven) continue;
    const matchName = Array.isArray(property.path) ? property.path[property.path.length - 1] : "";
    const label =
      typeof matchName === "string" && FRIENDLY_PROPERTY[matchName] !== undefined
        ? FRIENDLY_PROPERTY[matchName]
        : String(matchName ?? "A property");
    warnings.push(
      label +
        " is not kept (" +
        (keyed && driven ? "keyed and expression-driven" : keyed ? "keyed" : "expression-driven") +
        ")."
    );
  }
  const section = (value: unknown, label: string): void => {
    if (sectionAnimated(value, 0)) warnings.push(label + " is not kept.");
  };
  section(source.effects, "Effects");
  section(source.maskItems, "Masks");
  section(source.vectors, "Shape content");
  section(source.text, "Text");
  section(source.textAnimators, "Text animators");

  // Two keys that would round to the same frame at 24 fps keep at least one
  // frame between them: nudge the later key's offset past the boundary,
  // preferring a nudge that keeps its frame at the source frame rate. A hold
  // key counts like any other key. Works per property, in time order.
  const separateCollisions = (keys: CandidateKey[]): number[] => {
    const direction = exit ? -1 : 1;
    const g = (k: number): number => direction * Math.round(k * 24);
    const stored = keys.map((key) => tidy(key.k));
    for (let index = 1; index < stored.length; index += 1) {
      if (g(stored[index]!) > g(stored[index - 1]!)) continue;
      const need = g(stored[index - 1]!) + 1;
      const center = direction * need;
      const lo = (center - 0.5) / 24;
      const hi = (center + 0.5) / 24;
      // Prefer a nudge that keeps the key's frame at the source frame rate.
      const frame = Math.round(keys[index]!.k * fps);
      const a = Math.max(lo, (frame - 0.5) / fps);
      const b = Math.min(hi, (frame + 0.5) / fps);
      const nudges = a < b ? [(a + b) / 2, (lo + hi) / 2] : [(lo + hi) / 2];
      let chosen: number | undefined;
      for (const nudge of nudges) {
        const rounded = tidy(nudge);
        if (g(rounded) >= need) {
          chosen = rounded;
          break;
        }
        if (g(nudge) >= need) {
          chosen = nudge;
          break;
        }
      }
      stored[index] = chosen ?? (lo + hi) / 2;
    }
    return stored;
  };

  // Stagger default: the median gap in seconds between the first keys of
  // consecutive listed layers (0 for one layer; negative gaps count as 0).
  // Each layer counts from its own anchor, as the template does when used:
  // layers that start one after another already carry their delay.
  const starts = layers.map((layer) =>
    exit
      ? clampFrame(Math.round((layer.outPoint ?? comp.durationFrames / fps) * fps)) / fps
      : clampFrame(Math.round((layer.inPoint ?? 0) * fps)) / fps
  );
  const firstKeys = layers.map((layer, index) => {
    let first: number | undefined;
    for (const property of Array.isArray(layer.properties) ? layer.properties : []) {
      for (const key of keysOf(property)) {
        if (typeof key.timeSeconds !== "number") continue;
        const time = key.timeSeconds - starts[index]!;
        if (first === undefined || time < first) first = time;
      }
    }
    return first;
  });
  const gaps: number[] = [];
  for (let index = 1; index < firstKeys.length; index += 1) {
    const a = firstKeys[index - 1];
    const b = firstKeys[index];
    if (a === undefined || b === undefined) continue;
    gaps.push(Math.max(0, b - a));
  }
  gaps.sort((a, b) => a - b);
  const middle = Math.floor(gaps.length / 2);
  const median =
    gaps.length === 0
      ? 0
      : gaps.length % 2 === 1
        ? gaps[middle]!
        : (gaps[middle - 1]! + gaps[middle]!) / 2;
  const staggerDefault = Math.min(5, Math.max(0, tidy(median)));
  if (staggerDefault === 0 && starts.some((start) => start !== starts[0]))
    warnings.push(
      "The delay between the layers comes from where each layer starts, so it is not saved; set stagger when using it."
    );
  const u = Math.min(comp.width, comp.height) / 1080;
  const keepsAmount = kept.some((property) => property.alias !== "opacity");
  const keepsPosition = kept.some((property) => property.alias === "position");

  // Value and speed formulas per property, restoring the resting value.
  const valueFormula = (property: KeptProperty, value: JsonValue): JsonValue => {
    const resting = numbers(property.resting)!;
    const current = numbers(value)!;
    if (property.alias === "position") {
      const names = property.withZ ? ["x", "y", "z"] : ["x", "y"];
      return names.map((name, index) => {
        const offset = tidy((current[index]! - resting[index]!) / u);
        if (offset === 0) return "=" + name;
        return offset > 0
          ? "=" + name + " + " + num(offset) + " * u * a"
          : "=" + name + " - " + num(-offset) + " * u * a";
      });
    }
    if (property.alias === "scale") {
      return ["sx", "sy"].map((name, index) => {
        const factor = tidy(current[index]! / resting[index]!);
        return factor === 1 ? "=" + name : "=" + name + " * (1 + (" + num(factor) + " - 1) * a)";
      });
    }
    if (property.alias === "rotation") {
      const offset = tidy(current[0]! - resting[0]!);
      if (offset === 0) return "=r";
      return offset > 0 ? "=r + " + num(offset) + " * a" : "=r - " + num(-offset) + " * a";
    }
    const factor = tidy(current[0]! / resting[0]!);
    // Opacity never scales with amount: results stay inside 0..100.
    if (factor === 1) return "=o";
    // A layer resting higher than the source must not pass 100%.
    return factor > 1 ? "=min(100, o * " + num(factor) + ")" : "=o * " + num(factor);
  };
  const speedFormula = (
    property: KeptProperty,
    speed: number,
    dimension: number
  ): string | number => {
    if (speed === 0) return 0;
    if (property.alias === "position") return "=" + num(speed / u) + " * u * a * v";
    if (property.alias === "scale") {
      const resting = numbers(property.resting)!;
      const name = dimension === 1 ? "sy" : "sx";
      const base = resting[dimension === 1 ? 1 : 0]!;
      return "=" + num((speed * 100) / base) + " * " + name + " / 100 * a * v";
    }
    if (property.alias === "rotation") return "=" + num(speed) + " * a * v";
    const resting = numbers(property.resting)!;
    return "=" + num((speed * 100) / resting[0]!) + " * o / 100 * v";
  };
  const easeFields = (property: KeptProperty, ease: ParsedEase): Record<string, unknown> => {
    if (ease === null) return {};
    if (ease.kind === "named") return { ease: ease.name };
    const side = (list: EaseDescriptor[]): Record<string, unknown>[] =>
      list.map((descriptor, dimension) => ({
        speed: speedFormula(property, descriptor.speed, dimension),
        influence: tidy(Math.max(0.1, descriptor.influence))
      }));
    return {
      ease: "custom",
      incoming: side(ease.incoming),
      outgoing: side(ease.outgoing)
    };
  };

  const operations = kept.map((property) => {
    const offsets = separateCollisions(property.keys);
    return {
      op: "setKeyframes",
      layer: "target",
      property: property.alias,
      keys: property.keys.map((key, index) => ({
        frame: exit
          ? "=t - 1 - (n - 1 - i) * stagger - round(" + num(offsets[index]!) + " * fps / v)"
          : "=t + i * stagger + round(" + num(offsets[index]!) + " * fps / v)",
        value: valueFormula(property, key.value),
        ...easeFields(property, key.ease)
      }))
    };
  });

  const params: TemplateFile["params"] = [];
  if (keepsAmount)
    params.push({
      name: "amount",
      type: "number",
      description: "How far the motion goes, % of the measured travel",
      default: 100,
      min: 10,
      max: 300
    });
  params.push({
    name: "speed",
    type: "number",
    description: "How fast the motion runs, % of the measured speed",
    default: 100,
    min: 25,
    max: 400
  });
  params.push({
    name: "stagger",
    type: "frames",
    description: "Gap between one layer and the next",
    default: staggerDefault,
    min: 0,
    max: 5
  });
  const lets: [string, string][] = [];
  if (keepsPosition) lets.push(["u", "min(W, H) / 1080"]);
  if (keepsAmount) lets.push(["a", "amount / 100"]);
  lets.push(["v", "speed / 100"]);

  const template: TemplateFile = {
    template: 1,
    id,
    version: 1,
    name: input.name,
    category,
    summary: input.summary,
    description: input.description,
    targets: { type: "any", min: 1, max: 50 },
    anchor: exit ? "out" : "in",
    params,
    let: lets,
    steps: [{ repeat: "targets", do: operations }],
    status: "draft",
    origin: { kind: "measured", layers: layers.length, comp: comp.name }
  };
  return { template, warnings };
}
