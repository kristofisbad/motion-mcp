// Independent in-memory HOST model. Does not evaluate JSX, use native API stubs,
// or call the production compiler/semantic validator. Shared wire validation is
// deliberate: real bridge and fake host reject the same batch vocabulary.
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodePng } from "@motion-mcp/visual";
import {
  BATCH_CONTRACT,
  shapeExpressionFields,
  LIMITS,
  OWNER_ACTIONS,
  PROPERTY_ALIASES,
  TEXT_DOCUMENT_PATH,
  agentError,
  batchProblem,
  errorResult,
  footageKindChangeRefused,
  importFileExtension,
  cameraLightEditAllowed,
  optionSpec,
  transformHidden,
  propertySpec,
  threeDOnly,
  valueLengthProblem,
  validateHostRequest,
  wildcardMatches,
  type AgentError,
  type FootageKind,
  expressionTextProblem,
  type BatchKey,
  type BatchOperation,
  type BatchTimeRemapKey,
  type CopyLayerTarget,
  type HostBatch,
  type HostReply,
  type HostRequest,
  type JsonValue,
  type LayerTarget,
  type OwnerAction,
  type FillRule,
  type StarType,
  type ShapeGeometry,
  type ShapeGeometryPatch,
  type BatchShapeGeometryKey,
  type BezierGeometry,
  type TimingPatch,
  type Pair,
  type PropertyPath,
  type PropertyValue,
  type BlendMode,
  type MatteType,
  type LayerQuality,
  type MaskMode,
  type MaskShape,
  type ShapeModifierType,
  type TextAnimatorPropertyName,
  type TextSelectorPatch,
  type TextSelectorBasedOn,
  type TextSelectorShape,
  type TextSelectorUnits
} from "@motion-mcp/contracts";
import { EFFECT_CATALOG } from "@motion-mcp/contracts/effects";
import {
  IDENTITY_AFFINE,
  applyAffine,
  alignDeltas,
  distributeDeltas,
  invertAffine,
  localMatrix2D,
  measureWorld2D,
  multiplyAffine,
  type Affine2D,
  type Rect2D,
  type WorldMeasure
} from "@motion-mcp/core";
import { MotionAgentError, type PlanHost, type ProjectCheckPage } from "@motion-mcp/core";

export interface FakeProperty {
  path: PropertyPath | typeof TEXT_DOCUMENT_PATH;
  value: PropertyValue | string;
  keys: {
    time: number;
    value: PropertyValue | string;
    key: BatchKey | { frame: number; value: string; interpolation: "hold" };
    temporalAutoBezier?: boolean;
    temporalContinuous?: boolean;
    spatialAutoBezier?: boolean;
    spatialContinuous?: boolean;
    spatialInTangent?: number[];
    spatialOutTangent?: number[];
    roving?: boolean;
  }[];
  expressionEnabled: boolean;
  expression?: string;
  preExpressionValue?: PropertyValue | string;
  expressionError?: string;
  dimensionsSeparated: boolean;
  canVaryOverTime: boolean;
  rovingKeys: boolean;
}
export interface FakePaint {
  value: number | number[];
  keyed: boolean;
  expressionEnabled: boolean;
  // Key count when keyed (the inspection reports it).
  keys?: number;
}
export interface FakeDashSlot {
  expressionEnabled: boolean;
  expression?: string;
}
export interface FakeDashes {
  pattern: { dash: number | null; gap: number | null }[];
  offset: number | null;
  keyed: boolean;
  expressionEnabled: boolean;
  // Per-slot expression state by setExpression field name; the inspection
  // lists the driven names. The aggregate flag is recomputed from it.
  slots?: Record<string, FakeDashSlot>;
  // Inspection output: the driven slot field names (flatten converts slots).
  expressions?: string[];
}
export interface FakeVectorNode {
  matchName: string;
  name: string;
  enabled: boolean;
  children?: FakeVectorNode[];
  color?: FakePaint;
  opacity?: FakePaint;
  width?: FakePaint;
  lineCap?: FakePaint;
  lineJoin?: FakePaint;
  miterLimit?: FakePaint;
  // null models an empty native dashes group: settable, nothing to preserve.
  dashes?: FakeDashes | null;
  fillRule?: FillRule;
  roundness?: FakePaint;
  size?: FakePaint;
  position?: FakePaint;
  starType?: StarType;
  points?: FakePaint;
  rotation?: FakePaint;
  outerRadius?: FakePaint;
  innerRadius?: FakePaint;
  outerRoundness?: FakePaint;
  innerRoundness?: FakePaint;
  shape?: {
    vertexCount: number;
    closed: boolean;
    keyed: boolean;
    keys?: number;
    expressionEnabled: boolean;
    geometry?: BezierGeometry;
    keyList?: BatchShapeGeometryKey<BezierGeometry>[];
  };
  shapeProps?: Record<string, FakeProperty>;
  // Stage 17 item 7 (D29): a shape path modifier's type and param state.
  modifier?: { type: ShapeModifierType; params: Record<string, FakePaint> };
  // Stage 17 item 8 (D33): gradient fill/stroke properties.
  type?: FakePaint;
  start?: FakePaint;
  end?: FakePaint;
  highlightLength?: FakePaint;
  highlightAngle?: FakePaint;
  // A shape group's transform values by setExpression field name (all seven
  // take expressions, AE 2026); the inspection lists the driven names.
  transform?: Record<string, FakeDashSlot>;
}
// Transform matchNames whose hold keys and expressions move a layer; mirrors
// the host's sampleMotion property list.
const MOTION_TRANSFORM_PROPS = [
  "ADBE Anchor Point",
  "ADBE Position",
  "ADBE Position_0",
  "ADBE Position_1",
  "ADBE Scale",
  "ADBE Rotate Z",
  "ADBE Opacity"
] as const;
const VECTORS = BATCH_CONTRACT.shapes;
const SHAPE_MODIFIERS = BATCH_CONTRACT.shapeModifiers.types;
// The seven dash slots by setExpression field name, in native order (each
// active slot carries its own expression, AE 2026).
const DASH_SLOT_FIELDS: readonly string[] = BATCH_CONTRACT.strokeDashes.slots.map(
  (slot) => slot[0]
);
const GROUP_TRANSFORM_FIELDS: readonly string[] = Object.keys(
  BATCH_CONTRACT.shapeGroupTransform.fields
);
// A dash slot is active while its value reads non-null (the inspection shape).
function fakeDashSlotActive(dashes: FakeDashes, field: string): boolean {
  const index = DASH_SLOT_FIELDS.indexOf(field);
  if (index < 0) return false;
  if (index === DASH_SLOT_FIELDS.length - 1) return dashes.offset !== null;
  const pair = dashes.pattern[Math.floor(index / 2)];
  if (!pair) return false;
  return index % 2 === 0 ? pair.dash !== null : pair.gap !== null;
}
// The aggregate flag recomputed from the per-slot state.
function recomputeFakeDashesExpression(dashes: FakeDashes): void {
  dashes.expressionEnabled = Object.values(dashes.slots ?? {}).some(
    (slot) => slot.expressionEnabled
  );
}
// A freshly added modifier starts at AE's own defaults.
function fakeModifier(type: ShapeModifierType): FakeVectorNode {
  const spec = SHAPE_MODIFIERS[type],
    params: Record<string, FakePaint> = {};
  for (const [name, param] of Object.entries(spec.params))
    params[name] = {
      value: structuredClone(param.default) as number | number[],
      keyed: false,
      expressionEnabled: false
    };
  return {
    matchName: spec.matchName,
    name: spec.matchName.replace("ADBE Vector Filter - ", ""),
    enabled: true,
    modifier: { type, params }
  };
}
// The miter-limit rule: AE hides the limit under a Round or Bevel line join.
function modifierJoinProblem(
  params: Record<string, unknown>,
  current: unknown
): string | undefined {
  if (params.miterLimit === undefined) return undefined;
  const join = params.lineJoin ?? current ?? null;
  return join === "miter" ? undefined : "A miter limit needs a Miter line join.";
}
function modifierLayer(layer: FakeLayer, op: BatchOperation, checkTime?: (frame: number) => void) {
  if (op.op === "addShapeModifier") {
    const group = vectorGroup(layer, op.group);
    const params = op.params as Record<string, unknown>;
    const problem = modifierJoinProblem(params, "miter");
    if (problem) reject("INVALID_VALUE", problem);
    const node = fakeModifier(op.type);
    for (const [name, value] of Object.entries(params)) {
      const param = node.modifier!.params[name]!;
      if (Array.isArray(value) && typeof value[0] === "object") {
        if (checkTime) for (const key of value as { frame: number }[]) checkTime(key.frame);
        param.keyed = true;
        param.keys = value.length;
        param.value = (value as { value: number }[])[0]!.value;
        continue;
      }
      const spec = SHAPE_MODIFIERS[op.type];
      if (spec.params[name]!.kind === "enum") {
        const native = spec.params[name]!.values![value as string]!;
        param.value = native === undefined ? (value as number) : native;
        continue;
      }
      param.value = value as number | number[];
    }
    group.push(node);
    return;
  }
  if (op.op !== "setShapeModifier" && op.op !== "removeShapeModifier") return;
  const group = vectorGroup(layer, op.vector.slice(0, -1));
  const position = op.vector.at(-1)!;
  const node = group[position - 1];
  if (!node) reject("PROPERTY_NOT_FOUND", "Missing vector item.");
  if (op.op === "removeShapeModifier") {
    if (!node.modifier) reject("INVALID_VALUE", "Not a shape modifier.");
    group.splice(position - 1, 1);
    return;
  }
  if (node.modifier?.type !== op.type)
    reject("INVALID_VALUE", "The vector item is not the named shape modifier.");
  const params = op.params as Record<string, unknown>;
  const problem = modifierJoinProblem(params, node.modifier.params.lineJoin?.value ?? null);
  if (problem) reject("INVALID_VALUE", problem);
  for (const [name, value] of Object.entries(params)) {
    const param = node.modifier.params[name];
    if (!param) reject("PROPERTY_NOT_FOUND", "Missing modifier param.");
    if (param.expressionEnabled) reject("UNSUPPORTED", "Expression-driven modifier param.");
    if (Array.isArray(value) && typeof value[0] === "object") {
      if (checkTime) for (const key of value as { frame: number }[]) checkTime(key.frame);
      param.keyed = true;
      param.keys = value.length;
      param.value = (value as { value: number }[])[0]!.value;
      continue;
    }
    if (param.keyed) reject("INVALID_VALUE", "Static modifier edits refuse keyed params.");
    const kind = SHAPE_MODIFIERS[op.type].params[name]!.kind;
    if (kind === "enum") {
      const native = SHAPE_MODIFIERS[op.type].params[name]!.values![value as string]!;
      param.value = native === undefined ? (value as number) : native;
      continue;
    }
    param.value = value as number | number[];
  }
}
export function fakePaint(
  kind: "fill" | "stroke",
  color: number[],
  options: { opacity?: number; width?: number; name?: string } = {}
): FakeVectorNode {
  const paint = (value: number | number[]): FakePaint => ({
    value,
    keyed: false,
    expressionEnabled: false
  });
  return {
    matchName: VECTORS[kind],
    name: options.name ?? (kind === "fill" ? "Fill 1" : "Stroke 1"),
    enabled: true,
    color: paint([...color]),
    opacity: paint(options.opacity ?? 100),
    ...(kind === "stroke"
      ? {
          width: paint(options.width ?? 2),
          // AE's defaults for a fresh stroke: butt cap, miter join, limit 4.
          lineCap: paint(1),
          lineJoin: paint(1),
          miterLimit: paint(4),
          dashes: null
        }
      : {})
  };
}
export interface FakeEffectParam {
  matchName: string;
  name: string;
  value: JsonValue;
  keys: { time: number; value: JsonValue; ease: string }[];
  expressionEnabled: boolean;
  expression?: string;
  preExpressionValue?: JsonValue;
  expressionError?: string;
}
export interface FakeEffect {
  matchName: string;
  name: string;
  enabled: boolean;
  params?: FakeEffectParam[] | null;
}
type EffectOperation = Extract<
  BatchOperation,
  { op: (typeof BATCH_CONTRACT.effectOperations)[number] }
>;
function isEffectOp(op: BatchOperation): op is EffectOperation {
  return (BATCH_CONTRACT.effectOperations as readonly string[]).includes(op.op);
}
export interface FakeMaskProp<T> {
  value: T;
  keys: { time: number; value: T; ease: string }[];
  expressionEnabled: boolean;
  expression?: string;
}
export interface FakeMaskPath {
  vertices: Pair[];
  inTangents: Pair[];
  outTangents: Pair[];
  closed: boolean;
  keys: {
    time: number;
    value: { vertices: Pair[]; inTangents: Pair[]; outTangents: Pair[]; closed: boolean };
    ease: string;
  }[];
  expressionEnabled: boolean;
  expression?: string;
}
export interface FakeMask {
  name: string;
  mode: MaskMode;
  inverted: boolean;
  locked?: boolean;
  path: FakeMaskPath;
  feather: FakeMaskProp<Pair>;
  opacity: FakeMaskProp<number>;
  expansion: FakeMaskProp<number>;
}
// Stage 17 item 5 (D28): fake text animators on text layers.
export interface FakeSelectorProp {
  value: number;
  keys: { time: number; value: number; ease: string }[];
  expressionEnabled: boolean;
}
export interface FakeTextSelector {
  basedOn: TextSelectorBasedOn;
  // Native "ADBE Text Range Units"; the host pins "percentage" before writing
  // the percent start/end/offset family (AE 26.5.4 hidden-property rule).
  units: TextSelectorUnits;
  shape: TextSelectorShape;
  start: FakeSelectorProp;
  end: FakeSelectorProp;
  offset: FakeSelectorProp;
  // Set on an Expression selector: its Amount's text; the range fields read null.
  expression?: string;
}
export interface FakeAnimatorProp {
  value: JsonValue;
  keys: { time: number; value: JsonValue; ease: string }[];
  expressionEnabled: boolean;
}
export interface FakeTextAnimator {
  name: string;
  properties: Partial<Record<TextAnimatorPropertyName, FakeAnimatorProp>>;
  selectors: FakeTextSelector[];
}
type MaskOperation = Extract<
  BatchOperation,
  { op: (typeof BATCH_CONTRACT.maskOperations)[number] }
>;
function isMaskOp(op: BatchOperation): op is MaskOperation {
  return (BATCH_CONTRACT.maskOperations as readonly string[]).includes(op.op);
}
type MaskTokens = WeakMap<FakeMask, string>;
function tokenMasks(layers: FakeLayer[], tokens: MaskTokens) {
  for (const layer of layers)
    (layer.maskList ?? []).forEach((mask, index) => tokens.set(mask, "i:" + (index + 1)));
}
function fakeMaskShape(spec: MaskShape): {
  vertices: Pair[];
  inTangents: Pair[];
  outTangents: Pair[];
  closed: boolean;
} {
  if ("rect" in spec) {
    const b = spec.rect;
    return {
      vertices: [
        [b.x, b.y],
        [b.x + b.width, b.y],
        [b.x + b.width, b.y + b.height],
        [b.x, b.y + b.height]
      ],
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
    };
  }
  if ("ellipse" in spec) {
    const b = spec.ellipse;
    const k = BATCH_CONTRACT.masks.ellipseKappa;
    const rx = b.width / 2;
    const ry = b.height / 2;
    const cx = b.x + rx;
    const cy = b.y + ry;
    const kx = rx * k;
    const ky = ry * k;
    return {
      vertices: [
        [cx, b.y],
        [b.x + b.width, cy],
        [cx, b.y + b.height],
        [b.x, cy]
      ],
      inTangents: [
        [-kx, 0],
        [0, -ky],
        [kx, 0],
        [0, ky]
      ],
      outTangents: [
        [kx, 0],
        [0, ky],
        [-kx, 0],
        [0, -ky]
      ],
      closed: true
    };
  }
  const b = spec.path;
  const zeros: Pair[] = b.vertices.map(() => [0, 0]);
  return {
    vertices: structuredClone(b.vertices),
    inTangents: b.inTangents ? structuredClone(b.inTangents) : structuredClone(zeros),
    outTangents: b.outTangents ? structuredClone(b.outTangents) : structuredClone(zeros),
    closed: b.closed
  };
}
export function fakeMask(
  shape: MaskShape,
  options: {
    name?: string;
    mode?: MaskMode;
    inverted?: boolean;
    locked?: boolean;
    feather?: Pair;
    opacity?: number;
    expansion?: number;
  } = {}
): FakeMask {
  const geom = fakeMaskShape(shape);
  return {
    name: options.name ?? "Mask 1",
    mode: options.mode ?? "add",
    inverted: options.inverted ?? false,
    ...(options.locked ? { locked: true } : {}),
    path: { ...geom, keys: [], expressionEnabled: false },
    feather: {
      value: [...(options.feather ?? [0, 0])] as Pair,
      keys: [],
      expressionEnabled: false
    },
    opacity: { value: options.opacity ?? 100, keys: [], expressionEnabled: false },
    expansion: { value: options.expansion ?? 0, keys: [], expressionEnabled: false }
  };
}
// The host's static-path checksum (ES3 there): two modular accumulators over
// the 1e-4-rounded coordinates, so a moved vertex or tangent changes it.
// Every intermediate stays an exact integer below 2^53; lower-case hex, at
// most 16 characters.
function fakePathHash(shape: {
  vertices: Pair[];
  inTangents: Pair[];
  outTangents: Pair[];
  closed: boolean;
}): string {
  const moduli = [2147483647, 2147483629];
  const acc = [0, 0];
  const feed = (value: unknown): void => {
    let n = typeof value === "number" && Number.isFinite(value) ? Math.round(value * 10000) : 0;
    if (n === 0) n = 0; // -0 hashes as 0
    for (let m = 0; m < 2; m += 1)
      acc[m] = (acc[m]! * 65599 + (((n % moduli[m]!) + moduli[m]!) % moduli[m]!)) % moduli[m]!;
  };
  const hex = (value: number): string => {
    let out = "";
    do {
      out = "0123456789abcdef".charAt(value % 16) + out;
      value = Math.floor(value / 16);
    } while (value > 0);
    return out;
  };
  feed(shape.closed ? 1 : 0);
  for (const list of [shape.vertices, shape.inTangents, shape.outTangents]) {
    if (!Array.isArray(list)) continue;
    feed(list.length);
    for (const point of list) {
      feed(Array.isArray(point) ? point[0] : undefined);
      feed(Array.isArray(point) ? point[1] : undefined);
    }
  }
  return hex(acc[0]!) + hex(acc[1]!);
}
function maskItemsData(layer: FakeLayer): JsonValue {
  if (layer.type === "camera" || layer.type === "light") return null;
  const list = layer.maskList ?? [];
  if (list.length > BATCH_CONTRACT.limits.inspectMasks) return { complete: false, items: [] };
  return {
    complete: true,
    items: list.map((mask, index) => ({
      index: index + 1,
      name: mask.name,
      mode: mask.mode,
      inverted: mask.inverted,
      path: {
        vertices: mask.path.vertices.length,
        closed: mask.path.closed,
        keyed: mask.path.keys.length > 0,
        ...(mask.path.keys.length > 0 ? { keys: mask.path.keys.length } : {}),
        expressionEnabled: mask.path.expressionEnabled,
        // Like the host: only a static, expression-free path carries a hash.
        ...(mask.path.keys.length === 0 && !mask.path.expressionEnabled
          ? { hash: fakePathHash(mask.path) }
          : {})
      },
      feather: {
        value: [...mask.feather.value],
        keyed: mask.feather.keys.length > 0,
        ...(mask.feather.keys.length > 0 ? { keys: mask.feather.keys.length } : {}),
        expressionEnabled: mask.feather.expressionEnabled
      },
      opacity: {
        value: mask.opacity.value,
        keyed: mask.opacity.keys.length > 0,
        ...(mask.opacity.keys.length > 0 ? { keys: mask.opacity.keys.length } : {}),
        expressionEnabled: mask.opacity.expressionEnabled
      },
      expansion: {
        value: mask.expansion.value,
        keyed: mask.expansion.keys.length > 0,
        ...(mask.expansion.keys.length > 0 ? { keys: mask.expansion.keys.length } : {}),
        expressionEnabled: mask.expansion.expressionEnabled
      }
    }))
  };
}
// Native caps are one fontCapsOption state (TextDocument allCaps/smallCaps
// are read-only): a true field selects its state (allCaps wins when both are
// true), a false field clears only its own state.
interface FakeCaps {
  allCaps?: boolean;
  smallCaps?: boolean;
}
interface FakeCapsPatch {
  allCaps?: boolean | undefined;
  smallCaps?: boolean | undefined;
}
function applyFakeCaps(text: FakeCaps, patch: FakeCapsPatch): void {
  let allCaps = text.allCaps ?? false;
  let smallCaps = text.smallCaps ?? false;
  if (patch.smallCaps === true) {
    smallCaps = true;
    allCaps = false;
  } else if (patch.smallCaps === false) smallCaps = false;
  if (patch.allCaps === true) {
    allCaps = true;
    smallCaps = false;
  } else if (patch.allCaps === false) allCaps = false;
  if (patch.allCaps !== undefined || patch.smallCaps !== undefined || text.allCaps !== undefined)
    text.allCaps = allCaps;
  if (patch.allCaps !== undefined || patch.smallCaps !== undefined || text.smallCaps !== undefined)
    text.smallCaps = smallCaps;
}
function fakeCapsFields(patch: FakeCapsPatch): FakeCaps {
  const text: FakeCaps = {};
  applyFakeCaps(text, patch);
  return text;
}
// Stage 17 item 5 (D28): text animator inspection data and batch ops.
const ABSENT_SELECTOR_PROP = { value: null, keyed: false, expressionEnabled: false };
function textAnimatorItemsData(layer: FakeLayer): JsonValue {
  if (layer.type !== "text") return null;
  const list = layer.animators ?? [];
  if (list.length > BATCH_CONTRACT.limits.inspectTextAnimators)
    return { complete: false, items: [] };
  const propData = (prop: FakeSelectorProp | FakeAnimatorProp) => ({
    value: prop.value,
    keyed: prop.keys.length > 0,
    ...(prop.keys.length > 0 ? { keys: prop.keys.length } : {}),
    expressionEnabled: prop.expressionEnabled
  });
  return {
    complete: true,
    items: list.map((atom, index) => ({
      index: index + 1,
      name: atom.name,
      properties: Object.fromEntries(
        Object.entries(atom.properties).map(([key, prop]) => [key, propData(prop!)])
      ),
      selectors: atom.selectors.map((sel, selIndex) => ({
        index: selIndex + 1,
        basedOn: sel.basedOn,
        ...(sel.expression === undefined
          ? {
              units: sel.units,
              shape: sel.shape,
              start: propData(sel.start),
              end: propData(sel.end),
              offset: propData(sel.offset)
            }
          : {
              units: null,
              shape: null,
              start: ABSENT_SELECTOR_PROP,
              end: ABSENT_SELECTOR_PROP,
              offset: ABSENT_SELECTOR_PROP,
              expressionText: sel.expression.slice(0, BATCH_CONTRACT.expressions.inspectText),
              expressionLength: sel.expression.length
            })
      }))
    }))
  };
}
type TextAnimatorOperation = Extract<
  BatchOperation,
  { op: (typeof BATCH_CONTRACT.textAnimatorOperations)[number] }
>;
function isTextAnimatorOp(op: BatchOperation): op is TextAnimatorOperation {
  return (BATCH_CONTRACT.textAnimatorOperations as readonly string[]).includes(op.op);
}
type AnimatorTokens = WeakMap<FakeTextAnimator, string>;
function tokenAnimators(layers: FakeLayer[], tokens: AnimatorTokens) {
  for (const layer of layers)
    (layer.animators ?? []).forEach((atom, index) => tokens.set(atom, "i:" + (index + 1)));
}
function fakeSelectorProp(value: number): FakeSelectorProp {
  return { value, keys: [], expressionEnabled: false };
}
function fakeAnimatorProp(value: JsonValue): FakeAnimatorProp {
  return { value: structuredClone(value), keys: [], expressionEnabled: false };
}
function applySelectorPatchFake(
  sel: FakeTextSelector,
  patch: TextSelectorPatch,
  time?: (frame: number) => number
) {
  if (patch.basedOn !== undefined) sel.basedOn = patch.basedOn;
  if (patch.shape !== undefined) sel.shape = patch.shape;
  for (const field of ["start", "end", "offset"] as const) {
    const value = patch[field];
    if (value === undefined) continue;
    // The plan's start/end/offset are percentages: units stay percentage (1),
    // which is what keeps the percent family visible in real AE.
    sel.units = "percentage";
    const prop = sel[field];
    if (Array.isArray(value))
      prop.keys = value.map((key) => ({
        time: time ? time(key.frame) : key.frame,
        value: key.value,
        ease: key.ease
      }));
    else prop.value = value;
  }
}
function fakeAnimator(
  op: Extract<BatchOperation, { op: "addTextAnimator" }>,
  time?: (frame: number) => number
): FakeTextAnimator {
  const properties: FakeTextAnimator["properties"] = {};
  for (const [key, value] of Object.entries(op.properties)) {
    const name = key as TextAnimatorPropertyName;
    properties[name] = fakeAnimatorProp(
      name === "position"
        ? [...(value as Pair), 0]
        : name === "scale"
          ? [...(value as Pair), 100]
          : (structuredClone(value) as JsonValue)
    );
  }
  const selector: FakeTextSelector = {
    basedOn: "characters",
    units: "percentage",
    shape: "square",
    start: fakeSelectorProp(0),
    end: fakeSelectorProp(100),
    offset: fakeSelectorProp(0)
  };
  if (op.selector !== null && "expression" in op.selector) {
    selector.basedOn = op.selector.basedOn;
    selector.expression = op.selector.expression;
  } else if (op.selector !== null) applySelectorPatchFake(selector, op.selector, time);
  return {
    name: op.name ?? "Animator",
    properties,
    selectors: [selector]
  };
}
function editTextAnimator(
  layer: FakeLayer,
  op: TextAnimatorOperation,
  tokens: AnimatorTokens,
  env: FakeExpressionEnv,
  // The host evaluates while applying, never in preflight.
  evaluate: boolean,
  time?: (frame: number) => number
) {
  if (layer.type !== "text") reject("UNSUPPORTED", "Not a text layer.");
  const list = (layer.animators ??= []);
  if (list.length > BATCH_CONTRACT.limits.inspectTextAnimators)
    reject("LIMIT_EXCEEDED", "The layer has more animators than the inspected bound.");
  if (op.op === "addTextAnimator") {
    if (list.length >= BATCH_CONTRACT.limits.inspectTextAnimators)
      reject("LIMIT_EXCEEDED", "Resulting layer would exceed the animator inspection limit.");
    if (op.selector !== null && "expression" in op.selector) {
      if (env.engine !== "javascript-1.0")
        reject("UNSUPPORTED", "Expressions need the JavaScript expression engine.");
      const error = evaluate ? env.evaluate(op.selector.expression) : null;
      if (error !== null)
        reject("INVALID_VALUE", "addTextAnimator expression error: " + error.slice(0, 300));
    }
    const created = fakeAnimator(op, time);
    list.push(created);
    if (op.ref !== null) tokens.set(created, "r:" + op.ref);
    return;
  }
  const wanted = "ref" in op.animator ? "r:" + op.animator.ref : "i:" + op.animator.index;
  const idx = list.findIndex((entry) => tokens.get(entry) === wanted);
  if (idx < 0)
    reject(
      "PROPERTY_NOT_FOUND",
      "The animator does not exist or was removed earlier in this batch."
    );
  const atom = list[idx]!;
  if (op.op === "removeTextAnimator") {
    list.splice(idx, 1);
    return;
  }
  const selector = atom.selectors[op.selector - 1];
  if (!selector) reject("PROPERTY_NOT_FOUND", "The animator has no selector at that index.");
  if (selector.expression !== undefined)
    reject("UNSUPPORTED", "Only Range selectors are writable; this selector is another kind.");
  if (op.patch.basedOn !== undefined) selector.basedOn = op.patch.basedOn;
  if (op.patch.shape !== undefined) selector.shape = op.patch.shape;
  for (const field of ["start", "end", "offset"] as const) {
    const value = op.patch[field];
    if (value === undefined) continue;
    selector.units = "percentage";
    const prop = selector[field];
    if (prop.expressionEnabled)
      reject("UNSUPPORTED", "Expression-driven selector properties are not writable.");
    if (Array.isArray(value)) {
      prop.keys = value.map((key) => ({
        time: time ? time(key.frame) : key.frame,
        value: key.value,
        ease: key.ease
      }));
    } else {
      if (prop.keys.length > 0)
        reject("INVALID_VALUE", "Remove keys before setting a static selector value.");
      prop.value = value;
    }
  }
}
function editMask(
  layer: FakeLayer,
  op: MaskOperation,
  tokens: MaskTokens,
  env: FakeExpressionEnv,
  // The host evaluates while applying, never in preflight.
  evaluate: boolean,
  time?: (frame: number) => number
) {
  if (layer.type === "camera" || layer.type === "light")
    reject("UNSUPPORTED", "This layer type cannot hold masks.");
  const list = (layer.maskList ??= []);
  if (list.length > BATCH_CONTRACT.limits.inspectMasks)
    reject("LIMIT_EXCEEDED", "The layer has more masks than the inspected bound.");
  if (op.op === "addMask") {
    if (list.length >= BATCH_CONTRACT.limits.inspectMasks)
      reject("LIMIT_EXCEEDED", "Resulting layer would exceed the mask inspection limit.");
    const created = fakeMask(op.mask.shape, {
      name: op.mask.name ?? "Mask " + (list.length + 1),
      mode: op.mask.mode ?? "add",
      inverted: op.mask.inverted ?? false,
      feather: op.mask.feather ?? [0, 0],
      opacity: op.mask.opacity ?? 100,
      expansion: op.mask.expansion ?? 0
    });
    list.push(created);
    if (op.ref !== null) tokens.set(created, "r:" + op.ref);
    return;
  }
  const wanted = "ref" in op.mask ? "r:" + op.mask.ref : "i:" + op.mask.index;
  const idx = list.findIndex((entry) => tokens.get(entry) === wanted);
  if (idx < 0)
    reject("PROPERTY_NOT_FOUND", "The mask does not exist or was removed earlier in this batch.");
  const atom = list[idx]!;
  if (atom.locked) reject("LAYER_LOCKED", "The mask is locked.");
  if (op.op === "removeMask") {
    list.splice(idx, 1);
    return;
  }
  if (op.op === "setMask") {
    if (op.patch.shape !== undefined) {
      if (atom.path.expressionEnabled)
        reject("UNSUPPORTED", "Expression-driven mask properties are not writable.");
      if (atom.path.keys.length > 0)
        reject("INVALID_VALUE", "Remove keys before setting a static value.");
      const geom = fakeMaskShape(op.patch.shape);
      atom.path.vertices = geom.vertices;
      atom.path.inTangents = geom.inTangents;
      atom.path.outTangents = geom.outTangents;
      atom.path.closed = geom.closed;
    }
    if (op.patch.mode !== undefined) atom.mode = op.patch.mode;
    if (op.patch.inverted !== undefined) atom.inverted = op.patch.inverted;
    if (op.patch.feather !== undefined) {
      if (atom.feather.expressionEnabled)
        reject("UNSUPPORTED", "Expression-driven mask properties are not writable.");
      if (atom.feather.keys.length > 0)
        reject("INVALID_VALUE", "Remove keys before setting a static value.");
      atom.feather.value = [...op.patch.feather] as Pair;
    }
    if (op.patch.opacity !== undefined) {
      if (atom.opacity.expressionEnabled)
        reject("UNSUPPORTED", "Expression-driven mask properties are not writable.");
      if (atom.opacity.keys.length > 0)
        reject("INVALID_VALUE", "Remove keys before setting a static value.");
      atom.opacity.value = op.patch.opacity;
    }
    if (op.patch.expansion !== undefined) {
      if (atom.expansion.expressionEnabled)
        reject("UNSUPPORTED", "Expression-driven mask properties are not writable.");
      if (atom.expansion.keys.length > 0)
        reject("INVALID_VALUE", "Remove keys before setting a static value.");
      atom.expansion.value = op.patch.expansion;
    }
    if (op.patch.name !== undefined) atom.name = op.patch.name;
    return;
  }
  const prop = atom[op.property];
  if (op.op === "setMaskExpression") {
    writeFakeExpression(prop, op.expression, env, evaluate);
    return;
  }
  if (prop.expressionEnabled)
    reject("UNSUPPORTED", "Expression-driven mask properties are not writable.");
  if (op.property === "path") {
    atom.path.keys = op.keys.map((key) => ({
      time: time ? time(key.frame) : key.frame,
      value: fakeMaskShape(key.value as MaskShape),
      ease: key.ease
    }));
  } else if (op.property === "feather") {
    atom.feather.keys = op.keys.map((key) => ({
      time: time ? time(key.frame) : key.frame,
      value: [...(key.value as Pair)] as Pair,
      ease: key.ease
    }));
  } else if (op.property === "opacity") {
    atom.opacity.keys = op.keys.map((key) => ({
      time: time ? time(key.frame) : key.frame,
      value: key.value as number,
      ease: key.ease
    }));
  } else {
    atom.expansion.keys = op.keys.map((key) => ({
      time: time ? time(key.frame) : key.frame,
      value: key.value as number,
      ease: key.ease
    }));
  }
}
/** A catalog effect as AE adds it: default values, no keys. */
export function fakeEffect(matchName: string, name?: string): FakeEffect {
  const effect = EFFECT_CATALOG.effects.find((entry) => entry.matchName === matchName)!;
  return {
    matchName,
    name: name ?? effect.displayName,
    enabled: true,
    params: (effect.params ?? [])
      .filter((param) => !["custom", "button", "mask"].includes(param.type))
      .map((param) => ({
        matchName: param.matchName,
        name: param.name,
        value:
          param.type === "layer"
            ? null
            : param.type === "point2"
              ? [100, 100]
              : param.type === "point3"
                ? [100, 100, 0]
                : (param.default ?? 0),
        keys: [],
        expressionEnabled: false
      }))
  };
}
// What an .ffx adds to a layer in the fake: effects (appended) and the
// expressions its effect parameters carry (param matchName -> text).
export interface FakePreset {
  effects: { matchName: string; name?: string; expressions?: Record<string, string> }[];
}
// Fake of the host's expression and preset environment (D15/D16).
export interface FakeExpressionEnv {
  engine: string | null;
  // AE's expressionError after evaluating the text; null when it evaluates fine.
  evaluate(text: string): string | null;
  installPath: string;
  presets: Map<string, FakePreset>;
}
const FAKE_USER_PRESETS = "C:/Users/test/Documents/Adobe/After Effects 2026/User Presets";
function presetPathAllowed(reference: string, env: FakeExpressionEnv): boolean {
  if (/^generated:[0-9a-f]{26}$/.test(reference)) return true;
  const path = reference.replace(/\\/g, "/").replace(/\/+/g, "/").toLowerCase();
  return [env.installPath.replace(/\\/g, "/") + "/Presets", FAKE_USER_PRESETS].some((root) =>
    path.startsWith(root.toLowerCase() + "/")
  );
}
export interface FakePresetReport {
  file: string;
  added: { index: number; matchName: string }[];
  removed: string[];
  expressionsRemoved: number;
  expressionsKept: number;
}
function expressionProperty(
  layer: FakeLayer,
  op: Extract<BatchOperation, { op: "setExpression" }>,
  tokens: EffectTokens
): FakeProperty | FakeEffectParam {
  if (op.effect === null) {
    const path = (op.property as readonly string[]).join("/");
    const property = layer.properties.find((entry) => entry.path.join("/") === path);
    if (!property) reject("PROPERTY_NOT_FOUND", "Missing property.");
    if (property.dimensionsSeparated) reject("UNSUPPORTED", "Separated Position.");
    return property;
  }
  const token = "ref" in op.effect ? "r:" + op.effect.ref : "i:" + op.effect.index;
  const effect = (layer.effects ?? []).find((entry) => tokens.get(entry) === token);
  if (!effect) reject("PROPERTY_NOT_FOUND", "Effect missing or removed.");
  if ("matchName" in op.effect && effect.matchName !== op.effect.matchName)
    reject("PROPERTY_NOT_FOUND", "Effect index names another effect.");
  const param = effect.params?.find((entry) => entry.matchName === op.property);
  if (!param) reject("PROPERTY_NOT_FOUND", "Missing effect parameter.");
  return param;
}
// Mirrors host.jsx pathPointsSnapshot for shape paths (the fake's masks keep no points).
function fakePathPoints(layer: FakeLayer): JsonValue {
  let budget: number = BATCH_CONTRACT.limits.pathPoints;
  const items: Record<string, JsonValue>[] = [];
  const visit = (nodes: FakeVectorNode[], path: number[]) => {
    for (const [index, node] of nodes.entries()) {
      const vector = [...path, index + 1];
      if (node.children) visit(node.children, vector);
      if (!node.shape) continue;
      const keys = node.shape.keyList;
      const values = keys ? keys.map((key) => key.value) : [node.shape.geometry!];
      const total = values.reduce((sum, value) => sum + value.vertices.length, 0);
      const entry = { vector, expressionEnabled: node.shape.expressionEnabled };
      if (total > budget) {
        items.push({ ...entry, omitted: true });
        continue;
      }
      budget -= total;
      items.push({
        ...entry,
        ...(keys
          ? { keys: keys.map((key) => ({ frame: key.frame, value: key.value })) }
          : { value: node.shape.geometry })
      } as unknown as Record<string, JsonValue>);
    }
  };
  if (Array.isArray(layer.vectors)) visit(layer.vectors, []);
  return { complete: items.every((item) => item.omitted !== true), items };
}
function shapeExpressionTarget(
  layer: FakeLayer,
  op: Extract<BatchOperation, { op: "setShapeExpression" }>
): { expressionEnabled: boolean; expression?: string } {
  const node = vectorGroup(layer, op.vector.slice(0, -1))[op.vector.at(-1)! - 1];
  if (!node) reject("PROPERTY_NOT_FOUND", "Missing vector item.");
  if (!(op.property in shapeExpressionFields(node.matchName)))
    reject("PROPERTY_NOT_FOUND", "No such expression field.");
  if (op.property.startsWith("highlight") && node.type?.value !== 2)
    reject("UNSUPPORTED", "Highlight values exist only on a radial gradient.");
  if (node.matchName === VECTORS.stroke && DASH_SLOT_FIELDS.includes(op.property)) {
    // A dash slot takes an expression only while active (AE 2026); each active
    // slot carries its own expression.
    const dashes = node.dashes;
    if (dashes === undefined) reject("PROPERTY_NOT_FOUND", "Missing paint property.");
    if (dashes === null || !fakeDashSlotActive(dashes, op.property))
      reject(
        "PROPERTY_NOT_FOUND",
        "This dash slot is inactive; add the dashes with setStroke first."
      );
    if (!dashes.slots) dashes.slots = {};
    const slot = (dashes.slots[op.property] ??= { expressionEnabled: false });
    return slot;
  }
  if (node.matchName === VECTORS.group && GROUP_TRANSFORM_FIELDS.includes(op.property)) {
    const field = node.transform?.[op.property];
    if (!field) reject("PROPERTY_NOT_FOUND", "Missing shape property.");
    return field;
  }
  const property =
    node.modifier?.params[op.property] ??
    (op.property === "path"
      ? node.shape
      : (node as unknown as Record<string, FakeVectorPaint | undefined>)[op.property]);
  if (!property) reject("PROPERTY_NOT_FOUND", "Missing shape property.");
  return property;
}
// After a shape expression write, recompute the aggregate dash flag from the
// per-slot state (the slot itself was mutated through the returned target).
function recomputeShapeExpressionAggregates(
  layer: FakeLayer,
  op: Extract<BatchOperation, { op: "setShapeExpression" }>
): void {
  const node = vectorGroup(layer, op.vector.slice(0, -1))[op.vector.at(-1)! - 1];
  if (node?.matchName === VECTORS.stroke && node.dashes && DASH_SLOT_FIELDS.includes(op.property))
    recomputeFakeDashesExpression(node.dashes);
}
// Sets or removes one expression; an evaluation error removes it again.
function writeFakeExpression(
  target: { expressionEnabled: boolean; expression?: string },
  expression: string | null,
  env: FakeExpressionEnv,
  evaluate: boolean
) {
  if (expression === null) {
    if (!target.expressionEnabled) reject("INVALID_VALUE", "No expression to remove.");
    target.expressionEnabled = false;
    delete target.expression;
    return;
  }
  if (env.engine !== "javascript-1.0")
    reject("UNSUPPORTED", "Expressions need the JavaScript expression engine.");
  target.expression = expression;
  target.expressionEnabled = true;
  const error = evaluate ? env.evaluate(expression) : null;
  if (error !== null) {
    target.expressionEnabled = false;
    delete target.expression;
    reject("INVALID_VALUE", "setExpression expression error: " + error.slice(0, 300));
  }
}
function editExpression(
  layer: FakeLayer,
  op: Extract<BatchOperation, { op: "setExpression" | "setShapeExpression" }>,
  tokens: EffectTokens,
  env: FakeExpressionEnv,
  // The host evaluates while applying, never in preflight.
  evaluate: boolean
) {
  const target: { expressionEnabled: boolean; expression?: string } =
    op.op === "setShapeExpression"
      ? shapeExpressionTarget(layer, op)
      : expressionProperty(layer, op, tokens);
  try {
    writeFakeExpression(target, op.expression, env, evaluate);
  } finally {
    if (op.op === "setShapeExpression") recomputeShapeExpressionAggregates(layer, op);
  }
}
// ---- rename expression guard (field report 2) ----
// Mirrors the host preflight (batch.jsx checkRenameExpressions /
// checkRenameItemExpressions): a scripted rename does not rewrite
// layer("old name") in expressions, so a rename whose old name is quoted
// refuses UNSUPPORTED unless the op carries expressions: "keep" (the reply
// then warns with the same places). The unescaped string arguments of every
// fn("...") / fn('...') call in text; single or double quotes, whitespace
// inside the parentheses and escaped quotes/backslashes are accepted, and the
// name must match exactly.
function expressionCallNames(text: string, fn: string, out: string[]): void {
  let i = 0;
  const n = text.length;
  while (i < n) {
    const start = text.indexOf(fn, i);
    if (start < 0) return;
    i = start + fn.length;
    if (start > 0 && /[A-Za-z0-9_$]/.test(text.charAt(start - 1))) continue;
    let j = i;
    while (j < n && /\s/.test(text.charAt(j))) j += 1;
    if (text.charAt(j) !== "(") continue;
    j += 1;
    while (j < n && /\s/.test(text.charAt(j))) j += 1;
    const quote = text.charAt(j);
    if (quote !== '"' && quote !== "'") continue;
    j += 1;
    let arg = "";
    while (j < n) {
      const ch = text.charAt(j);
      if (ch === "\\") {
        const next = text.charAt(j + 1);
        if (next === '"' || next === "'" || next === "\\") {
          arg += next;
          j += 2;
          continue;
        }
        arg += ch;
        j += 1;
        continue;
      }
      if (ch === quote) break;
      arg += ch;
      j += 1;
    }
    if (j >= n) return;
    let k = j + 1;
    while (k < n && /\s/.test(text.charAt(k))) k += 1;
    if (text.charAt(k) === ")") out.push(arg);
    i = j + 1;
  }
}
interface FakeExpressionEntry {
  compId: number;
  compName: string;
  layerId: number;
  matchPath: string;
  place: string;
  layers: string[];
  comps: string[];
  footages: string[];
}
interface FakeRenameGuardState {
  entries: FakeExpressionEntry[] | null;
  names: Map<string, string>;
  warnings: string[];
}
// Every expression text in the project, collected once per batch: the own
// comp first, then the other comps. touched names the properties an earlier
// setExpression in the plan removed or replaced (their scanned text is stale).
// Disabled expressions count too: non-empty text counts.
function collectFakeExpressions(
  ae: FakeAe,
  firstComp: FakeComp | null,
  touched: ReadonlySet<string>
): FakeExpressionEntry[] {
  const entries: FakeExpressionEntry[] = [];
  const comps: FakeComp[] = [];
  if (firstComp) comps.push(firstComp);
  for (const comp of ae.comps.values()) {
    if (firstComp && comp.id === firstComp.id) continue;
    comps.push(comp);
  }
  for (const comp of comps) {
    const compName = comp.name ?? "";
    for (const layer of comp.layers) {
      const collect = (text: string | undefined, matchPath: string, touchedKey?: string): void => {
        if (!text) return;
        if (touched.has("id:" + layer.id + "|" + (touchedKey ?? matchPath))) return;
        const entry: FakeExpressionEntry = {
          compId: comp.id,
          compName,
          layerId: layer.id,
          matchPath,
          place: `comp "${compName}" > layer "${layer.name}" > ${matchPath}`,
          layers: [],
          comps: [],
          footages: []
        };
        expressionCallNames(text, "layer", entry.layers);
        expressionCallNames(text, "comp", entry.comps);
        expressionCallNames(text, "footage", entry.footages);
        if (entry.layers.length > 0 || entry.comps.length > 0 || entry.footages.length > 0)
          entries.push(entry);
      };
      for (const property of layer.properties)
        collect(property.expression, property.path.join("/"));
      // The touched key carries the effect index, not the matchName: two
      // same-type effects must not be confused (mirrors the host's i:<index>
      // model tokens). matchPath keeps the display form.
      for (const [effectIndex, effect] of (layer.effects ?? []).entries())
        for (const param of effect.params ?? [])
          collect(
            param.expression,
            "effect:" + effect.matchName + "/" + param.matchName,
            "effect:" + effectIndex + "/" + param.matchName
          );
      const M = BATCH_CONTRACT.masks;
      for (const mask of layer.maskList ?? [])
        for (const [prop, name] of [
          [mask.path, M.shape],
          [mask.feather, M.feather],
          [mask.opacity, M.opacity],
          [mask.expansion, M.expansion]
        ] as const)
          collect(prop.expression, [M.parade, M.atom, name].join("/"));
      const A = BATCH_CONTRACT.textAnimators;
      for (const atom of layer.animators ?? [])
        for (const selector of atom.selectors)
          collect(
            selector.expression,
            [
              A.textGroup,
              A.parade,
              A.atom,
              A.selectors,
              A.expressionSelector,
              A.expressionAmount
            ].join("/")
          );
    }
  }
  return entries;
}
function fakeRenameGuardScan(
  ae: FakeAe,
  state: FakeRenameGuardState,
  firstComp: FakeComp | null,
  touched: ReadonlySet<string>
): FakeExpressionEntry[] {
  if (state.entries === null) state.entries = collectFakeExpressions(ae, firstComp, touched);
  return state.entries;
}
function fakeRenameGuardReport(
  state: FakeRenameGuardState,
  op: { expressions?: "keep" },
  operationIndex: number,
  what: string,
  oldName: string,
  places: string[],
  total: number
): void {
  const maxPlaces = BATCH_CONTRACT.renameGuard.maxPlaces;
  const shown = Math.min(places.length, total, maxPlaces);
  let text = "";
  for (let i = 0; i < shown; i += 1) text += (i === 0 ? "" : "; ") + places[i];
  if (total > shown) text += "; and " + (total - shown) + " more";
  if (op.expressions === "keep") {
    state.warnings.push(
      what +
        ' ran with expressions: "keep", but ' +
        total +
        " expression" +
        (total === 1 ? "" : "s") +
        " still quote" +
        (total === 1 ? "s" : "") +
        ' the old name "' +
        oldName +
        '" (operation ' +
        operationIndex +
        "): " +
        text +
        ". Set the new expression text to repair them."
    );
    return;
  }
  const advice =
    what === "This replaceSource"
      ? ". The layer has no name of its own and takes the new source's; rename it or set the new expression text first."
      : what === "Replacing this footage item's file"
        ? ". The item takes the new file's name; set the new expression text in an earlier plan."
        : '. Rename with expressions: "keep" and set the new expression text afterwards, or keep the old name.';
  reject(
    "UNSUPPORTED",
    what +
      " would break " +
      total +
      " expression" +
      (total === 1 ? "" : "s") +
      ' that quote the old name "' +
      oldName +
      '" (operation ' +
      operationIndex +
      "): " +
      text +
      advice,
    operationIndex
  );
}
// Comp-batch rename, mirroring checkRenameExpressions. `model` is the shadow
// of the target; comp.layers gives the native stack order (index 0 = top) for
// the same-name check, and models supplies the simulated alive/name state.
function checkFakeRename(
  ae: FakeAe,
  state: FakeRenameGuardState,
  touched: ReadonlySet<string>,
  models: ReadonlyMap<string, Shadow>,
  op: Extract<BatchOperation, { op: "rename" }>,
  operationIndex: number,
  model: Shadow,
  comp: FakeComp
): void {
  const target = op.layer;
  const key = identity(target);
  if (!("id" in target)) {
    // Layers created by the same plan are not scanned; still model the name.
    state.names.set(key, op.name);
    return;
  }
  const oldName = state.names.get(key) ?? model.layer.name;
  state.names.set(key, op.name);
  if (op.name === oldName) return;
  // AE resolves layer("name") to the topmost layer with that name: a layer
  // above the target with the same name means expressions point to that one.
  for (const above of comp.layers) {
    if (above.id === model.layer.id) break;
    const aboveKey = "id:" + above.id;
    const shadow = models.get(aboveKey);
    if (shadow && !shadow.alive) continue;
    const aboveName = state.names.get(aboveKey) ?? above.name;
    if (aboveName === oldName) return;
  }
  const entries = fakeRenameGuardScan(ae, state, comp, touched);
  const compName = comp.name ?? "";
  const places: string[] = [];
  let total = 0;
  for (const entry of entries) {
    if (entry.compId === comp.id) {
      if (!entry.layers.includes(oldName)) continue;
    } else {
      if (!entry.comps.includes(compName)) continue;
      if (!entry.layers.includes(oldName)) continue;
    }
    total += 1;
    if (places.length < BATCH_CONTRACT.renameGuard.maxPlaces) places.push(entry.place);
  }
  if (total > 0) {
    fakeRenameGuardReport(state, op, operationIndex, "This rename", oldName, places, total);
  }
}
// Project-batch renameItem, mirroring checkRenameItemExpressions: comp("old")
// when the item is a comp, footage("old") when it is footage; folders are
// never scanned, and a no-op name is skipped.
function checkFakeRenameItem(
  ae: FakeAe,
  state: FakeRenameGuardState,
  op: { item: { id: number } | { ref: string }; name: string; expressions?: "keep" },
  operationIndex: number,
  item: FakeProjectItem | FakeComp,
  whatOverride?: string
): void {
  if (!("id" in op.item)) return;
  const kind = "kind" in item ? item.kind : "comp";
  if (kind === "folder") return;
  const oldName = item.name ?? "";
  if (op.name === oldName) return;
  const what =
    whatOverride ?? (kind === "comp" ? "Renaming this comp" : "Renaming this footage item");
  const quoted: "comps" | "footages" = kind === "comp" ? "comps" : "footages";
  const entries = fakeRenameGuardScan(ae, state, null, new Set());
  const places: string[] = [];
  let total = 0;
  for (const entry of entries) {
    if (!entry[quoted].includes(oldName)) continue;
    total += 1;
    if (places.length < BATCH_CONTRACT.renameGuard.maxPlaces) places.push(entry.place);
  }
  if (total > 0) {
    fakeRenameGuardReport(state, op, operationIndex, what, oldName, places, total);
  }
}
function applyFakePreset(
  layer: FakeLayer,
  op: Extract<BatchOperation, { op: "applyPreset" }>,
  tokens: EffectTokens,
  env: FakeExpressionEnv,
  installed: Set<string>
): FakePresetReport {
  if (!presetPathAllowed(op.file, env)) reject("UNSUPPORTED", "Preset outside the allowed roots.");
  const preset = env.presets.get(op.file);
  if (!preset) reject("PROPERTY_NOT_FOUND", "The preset file does not exist.");
  if (layer.type === "camera" || layer.type === "light")
    reject("UNSUPPORTED", "No effects on cameras or lights.");
  const effects = (layer.effects ??= []);
  const start = effects.length;
  const catalog = new Set(EFFECT_CATALOG.effects.map((entry) => entry.matchName));
  const added = preset.effects.map((entry) => {
    const effect = fakeEffect(
      catalog.has(entry.matchName) ? entry.matchName : "ADBE Gaussian Blur 2",
      entry.name
    );
    effect.matchName = entry.matchName;
    for (const [param, text] of Object.entries(entry.expressions ?? {})) {
      const found = effect.params?.find((item) => item.matchName === param);
      if (found) {
        found.expressionEnabled = true;
        found.expression = text;
      }
    }
    return effect;
  });
  const foreign = added.filter((effect) => !catalog.has(effect.matchName));
  if (op.keep === null && foreign.length > 0)
    reject(
      "UNSUPPORTED",
      "The preset adds effects outside the supported catalog (" +
        foreign.map((effect) => effect.matchName).join(", ") +
        "); its effects were removed again."
    );
  const report: FakePresetReport = {
    file: op.file,
    added: [],
    removed: [],
    expressionsRemoved: 0,
    expressionsKept: 0
  };
  let kept = added;
  if (op.keep !== null) {
    kept = added.filter((effect) => op.keep!.includes(effect.matchName));
    if (kept.length !== 1)
      reject("UNSUPPORTED", "The preset does not hold exactly one kept effect.");
    if (!installed.has(op.keep[0]!)) reject("UNSUPPORTED", "Effect not installed.");
    report.removed = added.filter((effect) => !kept.includes(effect)).map((e) => e.matchName);
  }
  for (const effect of kept)
    for (const param of effect.params ?? [])
      if (param.expressionEnabled) {
        if (op.expressions) report.expressionsKept += 1;
        else {
          param.expressionEnabled = false;
          delete param.expression;
          report.expressionsRemoved += 1;
        }
      }
  if (op.keep !== null) {
    const effect = kept[0]!;
    if (op.name !== null) effect.name = op.name;
    for (const entry of op.params) {
      const param = effect.params?.find((item) => item.matchName === entry.param);
      if (!param) reject("PROPERTY_NOT_FOUND", "Missing effect parameter.");
      if (param.expressionEnabled) reject("UNSUPPORTED", "Expression-driven parameter.");
      param.keys = [];
      param.value = structuredClone(entry.value as JsonValue);
    }
    if (op.effectRef !== null) tokens.set(effect, "r:" + op.effectRef);
  }
  effects.push(...kept);
  kept.forEach((effect, index) =>
    report.added.push({ index: start + index + 1, matchName: effect.matchName })
  );
  return report;
}
// Batch-time identity of effects: "i:<n>" inspected, "r:<ref>" added by ref.
type EffectTokens = WeakMap<FakeEffect, string>;
function tokenEffects(layers: FakeLayer[], tokens: EffectTokens) {
  for (const layer of layers)
    (layer.effects ?? []).forEach((effect, index) => tokens.set(effect, "i:" + (index + 1)));
}
function editEffects(
  layer: FakeLayer,
  op: EffectOperation,
  tokens: EffectTokens,
  installed: Set<string>,
  layerId: (target: LayerTarget) => number,
  frameDuration: number,
  env: FakeExpressionEnv
): FakePresetReport | undefined {
  if (layer.type === "camera" || layer.type === "light")
    reject("UNSUPPORTED", "No effects on cameras or lights.");
  const effects = (layer.effects ??= []);
  if (op.op === "applyPreset") return applyFakePreset(layer, op, tokens, env, installed);
  const write = (effect: FakeEffect, name: string, value: JsonValue) => {
    const param = effect.params?.find((entry) => entry.matchName === name);
    if (!param) reject("PROPERTY_NOT_FOUND", "Missing effect parameter.");
    if (param.expressionEnabled) reject("UNSUPPORTED", "Expression-driven parameter.");
    return {
      param,
      value:
        value !== null && typeof value === "object" && !Array.isArray(value)
          ? "self" in value && value.self === true
            ? layer.id
            : layerId(value as LayerTarget)
          : value
    };
  };
  if (op.op === "addEffect") {
    if (!installed.has(op.effect)) reject("UNSUPPORTED", "Effect not installed.");
    if (effects.length >= BATCH_CONTRACT.limits.effectsPerLayer)
      reject("LIMIT_EXCEEDED", "Too many effects.");
    const effect = fakeEffect(op.effect, op.name ?? undefined);
    for (const entry of op.params) {
      const { param, value } = write(effect, entry.param, entry.value);
      param.value = value;
    }
    effects.push(effect);
    if (op.effectRef !== null) tokens.set(effect, "r:" + op.effectRef);
    return undefined;
  }
  const token = "ref" in op.effect ? "r:" + op.effect.ref : "i:" + op.effect.index;
  const position = effects.findIndex((effect) => tokens.get(effect) === token);
  if (position < 0) reject("PROPERTY_NOT_FOUND", "Effect missing or removed.");
  const effect = effects[position]!;
  if ("matchName" in op.effect && effect.matchName !== op.effect.matchName)
    reject("PROPERTY_NOT_FOUND", "Effect index names another effect.");
  if (op.op === "removeEffect") effects.splice(position, 1);
  else if (op.op === "setEffectEnabled") effect.enabled = op.enabled;
  else if (op.op === "setEffectOrder") {
    if (op.index > effects.length) reject("INVALID_VALUE", "Effect index out of range.");
    effects.splice(position, 1);
    effects.splice(op.index - 1, 0, effect);
  } else if (op.op === "setEffectParams") {
    if (!effect.params) reject("UNSUPPORTED", "Not a catalog effect.");
    for (const entry of op.params) {
      const { param, value } = write(effect, entry.param, entry.value);
      param.keys = [];
      param.value = value;
    }
  } else {
    if (!effect.params) reject("UNSUPPORTED", "Not a catalog effect.");
    const { param } = write(effect, op.param, null);
    param.keys = op.keys.map((key) => ({
      time: key.frame * frameDuration,
      value: structuredClone(key.value),
      ease: key.ease
    }));
    param.value = structuredClone(op.keys[0]!.value);
  }
  return undefined;
}
function fakeEffectKeyEasing(ease: string): Record<string, JsonValue> {
  if (ease === "hold")
    return {
      inInterpolation: "hold",
      outInterpolation: "hold",
      incoming: [{ speed: 0, influence: 100 / 6 }],
      outgoing: [{ speed: 0, influence: 100 / 6 }],
      temporalAutoBezier: false,
      temporalContinuous: false,
      planEase: { ease: "hold" }
    };
  if (ease === "linear")
    return {
      inInterpolation: "linear",
      outInterpolation: "linear",
      incoming: [{ speed: 0, influence: 100 / 6 }],
      outgoing: [{ speed: 0, influence: 100 / 6 }],
      temporalAutoBezier: false,
      temporalContinuous: false,
      planEase: { ease: "linear" }
    };
  const inInterp = ease === "easeOut" ? "linear" : "bezier";
  const outInterp = ease === "easeIn" ? "linear" : "bezier";
  const incoming = [{ speed: 0, influence: 100 / 3 }];
  const outgoing = [{ speed: 0, influence: 100 / 3 }];
  return {
    inInterpolation: inInterp,
    outInterpolation: outInterp,
    incoming,
    outgoing,
    temporalAutoBezier: false,
    temporalContinuous: false,
    planEase:
      inInterp === "bezier" && outInterp === "bezier"
        ? { ease: "custom", incoming, outgoing }
        : null
  };
}
function effectsData(layer: FakeLayer, frameDuration: number): JsonValue {
  if (layer.type === "camera" || layer.type === "light") return null;
  const effects = layer.effects ?? [];
  if (effects.length > BATCH_CONTRACT.limits.inspectEffects) return { complete: false, items: [] };
  return {
    complete: true,
    items: effects.map((effect, index) => ({
      index: index + 1,
      matchName: effect.matchName,
      name: effect.name,
      enabled: effect.enabled,
      params:
        effect.params === undefined || effect.params === null
          ? null
          : effect.params.map((param) => ({
              matchName: param.matchName,
              name: param.name,
              value: structuredClone(param.value),
              expressionEnabled: param.expressionEnabled,
              ...(param.expressionEnabled
                ? {
                    expression: true,
                    ...(param.expression === undefined
                      ? {}
                      : {
                          expressionText: param.expression.slice(0, 500),
                          expressionLength: param.expression.length
                        }),
                    preExpressionValue: structuredClone(
                      param.preExpressionValue !== undefined
                        ? param.preExpressionValue
                        : param.value
                    )
                  }
                : {}),
              ...(param.expressionError ? { expressionError: param.expressionError } : {}),
              ...(param.keys.length > LIMITS.inspectKeys
                ? { keys: [], keysOmitted: param.keys.length }
                : {
                    keys: param.keys.map((key) => ({
                      timeSeconds: key.time,
                      frame: key.time / frameDuration,
                      value: structuredClone(key.value),
                      ...fakeEffectKeyEasing(key.ease)
                    }))
                  })
            }))
    }))
  };
}
// A native marker: times in comp seconds, parameters like MarkerValue.getParameters().
export interface FakeMarker {
  time: number;
  comment: string;
  duration: number;
  label: number;
  parameters: Record<string, string>;
}
const MARKERS = BATCH_CONTRACT.markers;
const ownedMarker = (marker: FakeMarker) =>
  marker.parameters[MARKERS.ownerKey] === MARKERS.ownerValue;
const ownedMarkerCount = (markers: FakeMarker[] | undefined) =>
  (markers ?? []).filter(ownedMarker).length;
type MarkerOperation = Extract<BatchOperation, { op: "addMarkers" | "removeOwnedMarkers" }>;
// Like the host: owned markers go first when asked, then every new marker must
// land on a free time; the list is edited in place.
function editMarkers(op: MarkerOperation, markers: FakeMarker[], comp: FakeComp) {
  const frames = Math.round(comp.durationSeconds / comp.frameDuration);
  if (op.op === "removeOwnedMarkers" || op.replaceOwned)
    for (let index = markers.length - 1; index >= 0; index--)
      if (ownedMarker(markers[index]!)) markers.splice(index, 1);
  if (op.op === "removeOwnedMarkers") return;
  for (const marker of op.markers) {
    if (marker.frame >= frames) reject("INVALID_VALUE", "Marker frame outside the comp.");
    if (marker.frame + marker.duration > frames)
      reject("INVALID_VALUE", "Marker ends after the comp.");
    const time = marker.frame * comp.frameDuration;
    if (markers.some((entry) => Math.abs(entry.time - time) < 0.0000001))
      reject("INVALID_VALUE", "A marker already exists at frame " + marker.frame + ".");
    markers.push({
      time,
      comment: marker.comment,
      duration: marker.duration * comp.frameDuration,
      label: marker.label,
      parameters: { [MARKERS.ownerKey]: MARKERS.ownerValue }
    });
  }
  markers.sort((a, b) => a.time - b.time);
}
export interface FakeLayer {
  id: number;
  name: string;
  type: "text" | "shape" | "null" | "footage" | "precomp" | "camera" | "light";
  // Lights only: the native light type; cameras carry oneNode instead.
  lightType?: "parallel" | "spot" | "point" | "ambient" | "environment";
  oneNode?: boolean;
  comment: string;
  locked: boolean;
  threeD: boolean;
  selected: boolean;
  parentId: number | null;
  timing: { startTime: number; inPoint: number; outPoint: number };
  sourceId?: number;
  properties: FakeProperty[];
  text?: {
    text: string;
    font: string;
    size: number;
    fill: number[];
    stroke?: { color: number[]; width: number; overFill?: boolean } | null;
    applyStroke?: boolean;
    leading?: number;
    allCaps?: boolean;
    smallCaps?: boolean;
    baselineShift?: number;
    tracking?: number;
    justify?: string;
    keys?: Record<string, JsonValue>[];
    ranges?: { start: number; length: number; style: Record<string, JsonValue> }[];
    boxText?: boolean;
    boxTextSize?: Pair;
    multiStyle?: boolean;
  };
  geometry?: ShapeGeometry & { fill: number[] };
  // Shape contents; "incomplete" models a layer beyond the inspected bound.
  vectors?: FakeVectorNode[] | "incomplete";
  vectorKeyed?: JsonValue[];
  // Enabled/stored layer styles (ADBE Layer Styles).
  styles?: Record<string, Record<string, JsonValue>>;
  // Stage 17 item 4 (D27): auto-orientation mode; absent means AE's default.
  autoOrient?: keyof typeof BATCH_CONTRACT.autoOrient;
  // Layer switches (Stage 9b-4 & Stage 17 item 9); absent means AE's defaults.
  enabled?: boolean;
  guide?: boolean;
  adjustment?: boolean;
  blendMode?: BlendMode;
  trackMatte?: { layerId: number; type: MatteType };
  shy?: boolean;
  solo?: boolean;
  motionBlur?: boolean;
  collapseTransformation?: boolean;
  quality?: LayerQuality;
  label?: number;
  canSetCollapseTransformation?: boolean;
  // Effects in native order. params null: outside the catalog (read-only values).
  effects?: FakeEffect[];
  // Layer markers in time order; absent means none.
  markers?: FakeMarker[];
  // Masks in native 1-based order (Stage 17 item 2).
  maskList?: FakeMask[];
  // Stage 17 item 5 (D28): text animators; undefined on non-text layers.
  animators?: FakeTextAnimator[];
  // Read-only structure only explainLayers reports (masks, expressions).
  masks?: number;
  expressions?: Record<string, string>;
  // Stage 17 item 10 (D30): native stretch percent and the layer's Time
  // Remapping property (AE 26.5: one property on the layer, matchName
  // "ADBE Time Remapping", not a group) with its source-time keys.
  stretch?: number;
  timeRemap?: { enabled: boolean; keys: { time: number; source: number; hold: boolean }[] };
}
export type FakeProjectItem =
  | { kind: "folder"; id: number; name: string; comment: string; parentId: number }
  | {
      kind: "footage";
      id: number;
      name: string;
      comment: string;
      parentId: number;
      size: Pair;
      fill: number[] | null;
      pixelAspect: number;
      durationSeconds: number;
      // Stage 17 item 12 (D34): optional footage metadata for listItems/replaceFootage.
      footageKind?: FootageKind;
      durationFrames?: number;
      frameRate?: number;
      hasVideo?: boolean;
      hasAudio?: boolean;
      filePath?: string;
      placeholder?: boolean;
      // Stage 17 item 15 (D35): file name for file footage (null fill), so the
      // fake can tell vector footage (AI/EPS/PDF/SVG) from raster/video.
      fileName?: string;
    };
export interface FakeComp {
  id: number;
  name?: string;
  comment?: string;
  parentId?: number;
  background?: number[];
  width: number;
  height: number;
  pixelAspect: number;
  frameRate: number;
  frameDuration: number;
  durationSeconds: number;
  // Stage 17 item 3 (D24): native comp settings in seconds / frames.
  workAreaStart?: number;
  workAreaDuration?: number;
  motionBlur?: boolean;
  shutterAngle?: number;
  shutterPhase?: number;
  // Comp time indicator in seconds (panelContext); 0 when unset.
  time?: number;
  // Display start time in seconds (exportInfo); 0 when unset.
  displayStartTime?: number;
  // Comp markers in time order; absent means none.
  markers?: FakeMarker[];
  layers: FakeLayer[];
}
interface Shadow {
  layer: FakeLayer;
  parent: string | null;
  matte?: string | null;
  alive: boolean;
}
const ownership = /(^|\r?\n)AEMotionAgent:v1 task=[A-Za-z0-9_-]+( tpl=[A-Za-z0-9_-]+)?(\r?\n|$)/;
function identity(target: LayerTarget) {
  return "id" in target ? "id:" + target.id : "ref:" + target.ref;
}
function rgbHex(rgb: number[]): string {
  return (
    "#" +
    rgb
      .slice(0, 3)
      .map((value) =>
        Math.max(0, Math.min(255, Math.round(value * 255)))
          .toString(16)
          .toUpperCase()
          .padStart(2, "0")
      )
      .join("")
  );
}
function properties(position: Pair): FakeProperty[] {
  return BATCH_CONTRACT.properties.map((spec) => ({
    path: spec.path,
    value:
      spec.dimensions === 1
        ? spec.path[1] === "ADBE Opacity"
          ? 100
          : 0
        : ((spec.path[1] === "ADBE Position"
            ? [...position]
            : spec.path[1] === "ADBE Scale"
              ? [100, 100]
              : [0, 0]) as Pair),
    keys: [],
    expressionEnabled: false,
    dimensionsSeparated: false,
    canVaryOverTime: true,
    rovingKeys: false
  }));
}
// A created camera's or light's transform properties: the five base paths as
// [x, y, z] plus the 3D rotations (cameras and lights are spatial layers).
function cameraLightProperties(
  position: [number, number, number],
  anchorPoint: [number, number, number]
): FakeProperty[] {
  const values: FakeProperty["value"][] = [anchorPoint, position, [100, 100, 100], 0, 100];
  return [
    ...BATCH_CONTRACT.properties.map((spec, index) => ({
      path: spec.path,
      value: values[index]!,
      keys: [],
      expressionEnabled: false,
      dimensionsSeparated: false,
      canVaryOverTime: true,
      rovingKeys: false
    })),
    ...BATCH_CONTRACT.threeDProperties.map((spec) => ({
      path: spec.path,
      value: (spec.dimensions === 1 ? 0 : [0, 0, 0]) as FakeProperty["value"],
      keys: [],
      expressionEnabled: false,
      dimensionsSeparated: false,
      canVaryOverTime: true,
      rovingKeys: false
    }))
  ];
}
// A created camera's or light's option properties with AE's fresh defaults.
function fakeOptionProperties(
  on: "camera" | "light",
  defaults: Record<string, number | string | number[]>
): FakeProperty[] {
  return BATCH_CONTRACT.optionProperties
    .filter((spec) => spec.on === on)
    .map((spec) => ({
      path: spec.path,
      value: (defaults[spec.path[1]] ??
        (spec.dimensions === 1 ? 0 : [0, 0, 0])) as FakeProperty["value"],
      keys: [],
      expressionEnabled: false,
      dimensionsSeparated: false,
      canVaryOverTime: !("static" in spec && spec.static === true),
      rovingKeys: false
    }));
}
function newLayer(
  id: number,
  type: FakeLayer["type"],
  position: Pair = [0, 0],
  duration = 2
): FakeLayer {
  return {
    id,
    name: "Layer",
    type,
    comment: "",
    locked: false,
    threeD: false,
    selected: false,
    parentId: null,
    timing: { startTime: 0, inPoint: 0, outPoint: duration },
    properties: [
      ...properties(position),
      ...(type === "text"
        ? [
            {
              path: TEXT_DOCUMENT_PATH,
              value: "",
              keys: [],
              expressionEnabled: false,
              dimensionsSeparated: false,
              canVaryOverTime: true,
              rovingKeys: false
            }
          ]
        : [])
    ],
    ...(type === "text"
      ? {
          text: {
            text: "",
            font: "ArialMT",
            size: 12,
            fill: [1, 1, 1],
            tracking: 0,
            justify: "left",
            leading: 0,
            applyStroke: false
          },
          animators: []
        }
      : {}),
    ...(type === "shape" ? { vectors: [] } : {})
  };
}
const cameraOrLight = (layer: FakeLayer) => layer.type === "camera" || layer.type === "light";
const spatialLayer = (layer: FakeLayer) => layer.threeD || cameraOrLight(layer);
// AE 26.5's 3D switch: on adds Z (0, scale 100) and the 3D rotations, off drops
// them for good and resets auto-orientation.
export function setFakeThreeD(layer: FakeLayer, on: boolean): void {
  if (layer.threeD === on) return;
  layer.threeD = on;
  const separated = layer.properties.find(
    (entry) => entry.path[1] === "ADBE Position"
  )?.dimensionsSeparated;
  for (const property of layer.properties) {
    const spec = propertySpec(property.path);
    if (!spec || !("threeDDimensions" in spec)) continue;
    const z = property.path[1] === "ADBE Scale" ? 100 : 0;
    const resize = (value: unknown) =>
      Array.isArray(value) ? (on ? [value[0], value[1], z] : value.slice(0, 2)) : value;
    property.value = resize(property.value) as FakeProperty["value"];
    for (const key of property.keys) {
      key.value = resize(key.value) as typeof key.value;
      key.key.value = key.value as typeof key.key.value;
    }
  }
  if (!on) {
    layer.properties = layer.properties.filter((entry) => !threeDOnly(entry.path));
    delete layer.autoOrient;
    return;
  }
  const add = (name: string, value: number | number[]) =>
    layer.properties.push({
      path: ["ADBE Transform Group", name],
      value: value as FakeProperty["value"],
      keys: [],
      expressionEnabled: false,
      dimensionsSeparated: false,
      canVaryOverTime: true,
      rovingKeys: false
    } as FakeProperty);
  add("ADBE Rotate X", 0);
  add("ADBE Rotate Y", 0);
  add("ADBE Orientation", [0, 0, 0]);
  if (separated) add("ADBE Position_2", 0);
}
type Triple = [number, number, number];
function rotateAbout(vector: Triple, axis: number, degrees: number): Triple {
  const rad = (degrees * Math.PI) / 180,
    a = (axis + 1) % 3,
    b = (axis + 2) % 3,
    out: Triple = [...vector];
  out[a] = Math.cos(rad) * vector[a]! - Math.sin(rad) * vector[b]!;
  out[b] = Math.sin(rad) * vector[a]! + Math.cos(rad) * vector[b]!;
  return out;
}
// Moves Position (or its separated children) and every key by one offset.
function shiftFakePosition(layer: FakeLayer, offset: Triple): void {
  const pos = layer.properties.find((entry) => entry.path[1] === "ADBE Position")!;
  const shift = (property: FakeProperty | undefined, by: number[]) => {
    if (!property) return;
    const moved = (value: unknown) =>
      Array.isArray(value)
        ? value.map((entry: number, index) => entry + by[index]!)
        : (value as number) + by[0]!;
    property.value = moved(property.value) as FakeProperty["value"];
    for (const key of property.keys) {
      key.value = moved(key.value) as typeof key.value;
      key.key.value = key.value as typeof key.key.value;
    }
  };
  shift(pos, offset);
  for (const axis of [0, 1, 2])
    shift(
      layer.properties.find((entry) => entry.path[1] === "ADBE Position_" + axis),
      [offset[axis]!]
    );
}
// Native caps/joins are numbers; inspection reports the named values plans use.
function nativeName(map: Record<string, number>, value: unknown): unknown {
  const entry = Object.entries(map).find(([, numeric]) => numeric === value);
  return entry ? entry[0] : value;
}
function flatten(nodes: FakeVectorNode[], prefix: number[] = []): JsonValue[] {
  return nodes.flatMap((node, index) => {
    const path = [...prefix, index + 1];
    const { children, shapeProps: _shapeProps, ...item } = node;
    const entry = { path, ...structuredClone(item) } as Record<string, unknown>;
    // A modifier reports its params with AE's named enum values; the model keeps
    // the native numbers, so convert on the cloned entry only.
    const modifier = entry.modifier as
      { type: ShapeModifierType; params: Record<string, { value: unknown }> } | undefined;
    if (modifier) {
      const spec = SHAPE_MODIFIERS[modifier.type];
      for (const [name, param] of Object.entries(modifier.params))
        if (spec.params[name]?.kind === "enum")
          param.value = nativeName(spec.params[name]!.values!, param.value);
    }
    if (node.matchName === VECTORS.stroke || node.matchName === VECTORS.gradientStroke) {
      for (const [field, map] of [
        ["lineCap", BATCH_CONTRACT.strokeLineCaps],
        ["lineJoin", BATCH_CONTRACT.strokeLineJoins]
      ] as const) {
        const paint = entry[field] as FakePaint | undefined;
        if (paint) paint.value = nativeName(map, paint.value) as number;
      }
    }
    if (node.matchName === VECTORS.gradientFill || node.matchName === VECTORS.gradientStroke) {
      const gradType = entry.type as FakePaint | undefined;
      if (gradType)
        gradType.value = nativeName(BATCH_CONTRACT.gradientTypes, gradType.value) as number;
    }
    if (entry.shape && typeof entry.shape === "object") {
      const s = entry.shape as Record<string, unknown>;
      // Like the host: only a static, expression-free path carries the hash.
      const geometry = s.geometry as BezierGeometry | undefined;
      if (geometry !== undefined && s.keyed !== true && s.expressionEnabled !== true)
        s.hash = fakePathHash(geometry);
      delete s.geometry;
      delete s.keyList;
    }
    // Per-slot dash state and group transform state are model-internal; the
    // inspection lists the driven field names in native order, only while one
    // is driven.
    const dashes = entry.dashes as FakeDashes | null | undefined;
    if (dashes && dashes.slots) {
      const driven = DASH_SLOT_FIELDS.filter((field) => dashes.slots?.[field]?.expressionEnabled);
      if (driven.length > 0) dashes.expressions = driven;
      delete dashes.slots;
    }
    if (node.transform) {
      const driven = GROUP_TRANSFORM_FIELDS.filter(
        (field) => node.transform?.[field]?.expressionEnabled
      );
      if (driven.length > 0) entry.transformExpressions = driven;
      delete entry.transform;
    }
    return [entry as unknown as JsonValue, ...(children ? flatten(children, path) : [])];
  });
}
function vectorGroup(layer: FakeLayer, path: number[]): FakeVectorNode[] {
  if (layer.type !== "shape" || !layer.vectors) reject("UNSUPPORTED", "Not a shape layer.");
  if (layer.vectors === "incomplete") reject("LIMIT_EXCEEDED", "Vector bound exceeded.");
  let nodes = layer.vectors;
  for (const index of path) {
    const children = nodes[index - 1]?.children;
    if (!children) reject("PROPERTY_NOT_FOUND", "Missing vector group.");
    nodes = children;
  }
  return nodes;
}
type FakeVectorPaint = {
  value: JsonValue;
  keyed: boolean;
  keys?: number;
  expressionEnabled: boolean;
};
type PaintOperation = Extract<
  HostBatch["operations"][number],
  { op: "setFill" | "addFill" | "setStroke" | "addStroke" }
>;
// Preflight runs this against cloned shadow layers, so ordered writes are safe.
function paintLayer(layer: FakeLayer, op: PaintOperation, checkTime?: (frame: number) => void) {
  const stroke = op.op === "setStroke" || op.op === "addStroke";
  const style = ("fill" in op ? op.fill : op.stroke) as Record<string, unknown>;
  let node: FakeVectorNode | undefined;
  if (op.op === "addFill" || op.op === "addStroke") {
    const group = vectorGroup(layer, op.group);
    if (op.index < 1 || op.index > group.length + 1)
      reject("INVALID_VALUE", "Addition index outside the group.");
    node = fakePaint(stroke ? "stroke" : "fill", [1, 1, 1]);
    group.splice(op.index - 1, 0, node);
  } else {
    node = vectorGroup(layer, op.vector.slice(0, -1))[op.vector.at(-1)! - 1];
    if (!node) reject("PROPERTY_NOT_FOUND", "Missing vector item.");
    if (node.matchName === (stroke ? VECTORS.gradientStroke : VECTORS.gradientFill))
      reject("UNSUPPORTED", "Gradient paint is not writable; use setGradient.");
    if (node.matchName !== (stroke ? VECTORS.stroke : VECTORS.fill))
      reject("INVALID_VALUE", "Wrong paint kind.");
  }
  // Apply lineJoin before miterLimit: AE keeps Miter Limit only under a Miter
  // join and resets it to 4 under Round/Bevel joins (verified AE 26.5).
  const entries = Object.entries(style).sort(([a], [b]) =>
    a === "lineJoin"
      ? -1
      : b === "lineJoin"
        ? 1
        : a === "miterLimit"
          ? 1
          : b === "miterLimit"
            ? -1
            : 0
  );
  for (const [field, value] of entries) {
    if (field === "dashes") {
      // A dash set replaces the whole group; null empties it, and keyed slots
      // are rewritten (their keys are removed first, D20).
      const dashes = node.dashes;
      if (dashes === undefined) reject("PROPERTY_NOT_FOUND", "Missing paint property.");
      if (dashes !== null && dashes.expressionEnabled)
        reject("UNSUPPORTED", "Expression-driven paint.");
      const set =
        value === null
          ? null
          : (value as {
              pattern: { dash: number | { frame: number; value: number }[]; gap: number }[];
              offset?: number | { frame: number; value: number }[];
            });
      const slotValue = (slot: number | { frame: number; value: number }[]) => {
        if (!Array.isArray(slot)) return slot;
        if (checkTime) for (const key of slot) checkTime(key.frame);
        return slot[0]!.value;
      };
      const slotKeyed = (slot: number | { frame: number; value: number }[]) => Array.isArray(slot);
      node.dashes =
        set === null
          ? null
          : {
              pattern: set.pattern.map((pair) => ({
                dash: slotValue(pair.dash),
                gap: slotValue(pair.gap)
              })),
              offset: set.offset === undefined ? null : slotValue(set.offset),
              keyed:
                set.pattern.some((pair) => slotKeyed(pair.dash) || slotKeyed(pair.gap)) ||
                (set.offset !== undefined && slotKeyed(set.offset)),
              expressionEnabled: false
            };
      continue;
    }
    const paintField = field === "colorKeys" ? "color" : field;
    const paint = (node as unknown as Record<string, FakeVectorPaint | undefined>)[paintField];
    if (!paint) reject("PROPERTY_NOT_FOUND", "Missing paint property.");
    if (paint.expressionEnabled) reject("UNSUPPORTED", "Expression-driven paint.");
    if (field === "colorKeys") {
      const keys = value as { frame: number; value: number[] }[];
      if (checkTime) for (const key of keys) checkTime(key.frame);
      paint.keyed = true;
      paint.keys = keys.length;
      paint.value = structuredClone(keys[0]!.value);
    } else {
      if (paint.keyed) reject("INVALID_VALUE", "Keyed paint.");
      if (field === "miterLimit" && node.lineJoin?.value !== BATCH_CONTRACT.strokeLineJoins.miter)
        reject("INVALID_VALUE", "A miter limit needs a Miter line join.");
      // Named caps/joins are stored as AE's native numbers.
      const native =
        field === "lineCap"
          ? (BATCH_CONTRACT.strokeLineCaps as Record<string, number>)[value as string]
          : field === "lineJoin"
            ? (BATCH_CONTRACT.strokeLineJoins as Record<string, number>)[value as string]
            : undefined;
      paint.value = structuredClone(native ?? value) as number | number[];
      if (
        field === "lineJoin" &&
        native !== BATCH_CONTRACT.strokeLineJoins.miter &&
        node.miterLimit
      )
        node.miterLimit.value = 4;
    }
  }
}
function roundnessLayer(
  layer: FakeLayer,
  op: Extract<HostBatch["operations"][number], { op: "setRoundness" }>
) {
  const node = vectorGroup(layer, op.vector.slice(0, -1))[op.vector.at(-1)! - 1];
  if (!node) reject("PROPERTY_NOT_FOUND", "Missing vector item.");
  if (node.matchName !== VECTORS.rect) reject("INVALID_VALUE", "Not a rectangle.");
  const roundness = (node as unknown as Record<string, FakeVectorPaint | undefined>).roundness;
  if (!roundness) reject("PROPERTY_NOT_FOUND", "Missing roundness property.");
  if (roundness.expressionEnabled) reject("UNSUPPORTED", "Expression-driven roundness.");
  if (roundness.keyed) reject("INVALID_VALUE", "Keyed roundness.");
  roundness.value = op.roundness;
}
function trimLayer(
  layer: FakeLayer,
  op: Extract<HostBatch["operations"][number], { op: "setTrimPaths" | "addTrimPaths" }>,
  checkTime?: (frame: number) => void
) {
  let node: FakeVectorNode | undefined;
  if (op.op === "addTrimPaths") {
    const group = vectorGroup(layer, op.group);
    if (op.index < 1 || op.index > group.length + 1)
      reject("INVALID_VALUE", "Addition index outside the group.");
    node = {
      matchName: VECTORS.trimPaths,
      start: { value: 0, keyed: false, expressionEnabled: false },
      end: { value: 100, keyed: false, expressionEnabled: false },
      offset: { value: 0, keyed: false, expressionEnabled: false }
    } as unknown as FakeVectorNode;
    group.splice(op.index - 1, 0, node);
  } else {
    node = vectorGroup(layer, op.vector.slice(0, -1))[op.vector.at(-1)! - 1];
    if (!node) reject("PROPERTY_NOT_FOUND", "Missing vector item.");
    if (node.matchName !== VECTORS.trimPaths) reject("INVALID_VALUE", "Not Trim Paths.");
  }
  for (const [field, val] of Object.entries(op.trim)) {
    const prop = (node as unknown as Record<string, FakeVectorPaint | undefined>)[field];
    if (!prop) reject("PROPERTY_NOT_FOUND", "Missing trim property.");
    if (prop.expressionEnabled) reject("UNSUPPORTED", "Expression-driven trim.");
    if (Array.isArray(val)) {
      if (checkTime) for (const key of val) checkTime(key.frame);
      prop.keyed = true;
      prop.keys = val.length;
      prop.value = val[0]!.value;
    } else {
      if (prop.keyed) reject("INVALID_VALUE", "Keyed trim.");
      prop.value = val;
    }
  }
}
function shapeGeometryLayer(
  layer: FakeLayer,
  op: Extract<HostBatch["operations"][number], { op: "setShapeGeometry" }>,
  checkTime?: (frame: number) => void
) {
  const node = vectorGroup(layer, op.vector.slice(0, -1))[op.vector.at(-1)! - 1];
  if (!node) reject("PROPERTY_NOT_FOUND", "Missing vector item.");
  const kind =
    node.matchName === VECTORS.rect
      ? "rect"
      : node.matchName === VECTORS.ellipse
        ? "ellipse"
        : node.matchName === VECTORS.polygon
          ? node.starType === "star"
            ? "star"
            : "polygon"
          : node.matchName === VECTORS.pathGroup
            ? "path"
            : null;
  if (kind === null)
    reject("INVALID_VALUE", "The addressed vector item is not a rect, ellipse, polystar, or path.");
  const allowed = BATCH_CONTRACT.shapeGeometry.fields[kind] as readonly string[];
  for (const [field, val] of Object.entries(op.geometry as ShapeGeometryPatch)) {
    if (!allowed.includes(field))
      reject("INVALID_VALUE", "Field '" + field + "' does not apply to a " + kind + " shape.");
    const isKeys =
      Array.isArray(val) && val.length > 0 && typeof val[0] === "object" && val[0] !== null;
    if (field === "path") {
      if (!node.shape) reject("PROPERTY_NOT_FOUND", "Missing path property.");
      if (node.shape.expressionEnabled) reject("UNSUPPORTED", "Expression-driven path.");
      if (isKeys) {
        const keys = val as BatchShapeGeometryKey<BezierGeometry>[];
        if (checkTime) for (const key of keys) checkTime(key.frame);
        node.shape.keyed = true;
        node.shape.keys = keys.length;
        node.shape.vertexCount = keys[0]!.value.vertices.length;
        node.shape.closed = keys[0]!.value.closed;
        node.shape.geometry = structuredClone(keys[0]!.value);
        node.shape.keyList = structuredClone(keys);
      } else {
        if (node.shape.keyed) reject("INVALID_VALUE", "Keyed path.");
        const geom = val as BezierGeometry;
        node.shape.vertexCount = geom.vertices.length;
        node.shape.closed = geom.closed;
        node.shape.geometry = structuredClone(geom);
      }
      continue;
    }
    const prop = (node as unknown as Record<string, FakeVectorPaint | undefined>)[field];
    if (!prop) reject("PROPERTY_NOT_FOUND", "Missing geometry property '" + field + "'.");
    if (prop.expressionEnabled) reject("UNSUPPORTED", "Expression-driven geometry.");
    if (isKeys) {
      const keys = val as BatchShapeGeometryKey<number | Pair>[];
      if (checkTime) for (const key of keys) checkTime(key.frame);
      prop.keyed = true;
      prop.keys = keys.length;
      prop.value = structuredClone(keys[0]!.value);
    } else {
      if (prop.keyed) reject("INVALID_VALUE", "Keyed geometry.");
      prop.value = structuredClone(val as number | Pair);
    }
  }
}
export function fakeGradient(
  kind: "fill" | "stroke",
  options: { name?: string; opacity?: number; width?: number } = {}
): FakeVectorNode {
  const paint = (value: number | number[]): FakePaint => ({
    value,
    keyed: false,
    expressionEnabled: false
  });
  return {
    matchName: kind === "stroke" ? VECTORS.gradientStroke : VECTORS.gradientFill,
    name: options.name ?? (kind === "stroke" ? "Gradient Stroke 1" : "Gradient Fill 1"),
    enabled: true,
    type: paint(1),
    start: paint([0, 0]),
    end: paint([100, 0]),
    highlightLength: paint(0),
    highlightAngle: paint(0),
    opacity: paint(options.opacity ?? 100),
    ...(kind === "stroke"
      ? {
          width: paint(options.width ?? 2),
          lineCap: paint(1),
          lineJoin: paint(1),
          miterLimit: paint(4)
        }
      : {})
  };
}
type GradientOperation = Extract<
  HostBatch["operations"][number],
  { op: "setGradient" | "addGradientFill" | "addGradientStroke" }
>;
function gradientLayer(
  layer: FakeLayer,
  op: GradientOperation,
  checkTime?: (frame: number) => void
) {
  let node: FakeVectorNode | undefined;
  if (op.op === "addGradientFill" || op.op === "addGradientStroke") {
    const group = vectorGroup(layer, op.group);
    if (op.index < 1 || op.index > group.length + 1)
      reject("INVALID_VALUE", "Addition index outside the group.");
    node = fakeGradient(op.op === "addGradientStroke" ? "stroke" : "fill");
    group.splice(op.index - 1, 0, node);
  } else {
    node = vectorGroup(layer, op.vector.slice(0, -1))[op.vector.at(-1)! - 1];
    if (!node) reject("PROPERTY_NOT_FOUND", "Missing vector item.");
    if (node.matchName !== VECTORS.gradientFill && node.matchName !== VECTORS.gradientStroke)
      reject("INVALID_VALUE", "The addressed vector item is not a gradient fill or stroke.");
  }
  const isStroke = node.matchName === VECTORS.gradientStroke;
  const entries = Object.entries(op.gradient).sort(([a], [b]) =>
    a === "lineJoin"
      ? -1
      : b === "lineJoin"
        ? 1
        : a === "miterLimit"
          ? 1
          : b === "miterLimit"
            ? -1
            : 0
  );
  for (const [field, val] of entries) {
    if (
      !isStroke &&
      (BATCH_CONTRACT.gradient.strokeOnlyFields as readonly string[]).includes(field)
    )
      reject("INVALID_VALUE", "Stroke field '" + field + "' does not apply to a gradient fill.");
    const prop = (node as unknown as Record<string, FakeVectorPaint | undefined>)[field];
    if (!prop) reject("PROPERTY_NOT_FOUND", "Missing gradient property '" + field + "'.");
    if (prop.expressionEnabled) reject("UNSUPPORTED", "Expression-driven gradient.");
    if (field === "miterLimit") {
      if (node.lineJoin?.value !== BATCH_CONTRACT.strokeLineJoins.miter)
        reject("INVALID_VALUE", "miterLimit needs lineJoin miter.");
      if (
        op.gradient.lineJoin === undefined &&
        (node.lineJoin.keyed || node.lineJoin.expressionEnabled)
      )
        reject("INVALID_VALUE", "miterLimit needs a static miter lineJoin.");
    }
    const isKeys =
      Array.isArray(val) &&
      ((field !== "start" && field !== "end") ||
        (val.length > 0 && typeof val[0] === "object" && val[0] !== null));
    if (isKeys) {
      const keys = val as { frame: number; value: number | Pair }[];
      if (checkTime) for (const key of keys) checkTime(key.frame);
      prop.keyed = true;
      prop.keys = keys.length;
      prop.value = structuredClone(keys[0]!.value);
    } else {
      if (prop.keyed) reject("INVALID_VALUE", "Keyed gradient property.");
      if (field === "type")
        prop.value = BATCH_CONTRACT.gradientTypes[val as keyof typeof BATCH_CONTRACT.gradientTypes];
      else if (field === "lineCap")
        prop.value =
          BATCH_CONTRACT.strokeLineCaps[val as keyof typeof BATCH_CONTRACT.strokeLineCaps];
      else if (field === "lineJoin") {
        const joinVal =
          BATCH_CONTRACT.strokeLineJoins[val as keyof typeof BATCH_CONTRACT.strokeLineJoins];
        prop.value = joinVal;
        if (joinVal !== BATCH_CONTRACT.strokeLineJoins.miter && node.miterLimit)
          node.miterLimit.value = 4;
      } else prop.value = structuredClone(val as number | Pair);
    }
  }
}
function createdVectors(
  op: Extract<HostBatch["operations"][number], { op: "createShape" }>
): FakeVectorNode[] {
  const staticProp = (value: number | Pair): FakePaint => ({
    value: Array.isArray(value) ? [...value] : value,
    keyed: false,
    expressionEnabled: false
  });
  const fillNode = fakePaint("fill", op.fill);
  if (op.shape === "path" && (op.fillRule !== undefined || "contours" in op))
    fillNode.fillRule = op.fillRule ?? "evenOdd";
  else fillNode.fillRule = "nonZero";
  let geomNodes: FakeVectorNode[];
  if (op.shape === "rect") {
    geomNodes = [
      {
        matchName: VECTORS.rect,
        name: "Rectangle Path 1",
        enabled: true,
        size: staticProp(op.size),
        position: staticProp([0, 0]),
        roundness: staticProp(op.roundness ?? 0)
      }
    ];
  } else if (op.shape === "ellipse") {
    geomNodes = [
      {
        matchName: VECTORS.ellipse,
        name: "Ellipse Path 1",
        enabled: true,
        size: staticProp(op.size),
        position: staticProp([0, 0])
      }
    ];
  } else if (op.shape === "polygon") {
    geomNodes = [
      {
        matchName: VECTORS.polygon,
        name: "Polystar Path 1",
        enabled: true,
        starType: "polygon",
        points: staticProp(op.points),
        position: staticProp([0, 0]),
        rotation: staticProp(0),
        outerRadius: staticProp(op.radius),
        outerRoundness: staticProp(0)
      }
    ];
  } else if (op.shape === "star") {
    geomNodes = [
      {
        matchName: VECTORS.polygon,
        name: "Polystar Path 1",
        enabled: true,
        starType: "star",
        points: staticProp(op.points),
        position: staticProp([0, 0]),
        rotation: staticProp(op.rotation ?? 0),
        outerRadius: staticProp(op.outerRadius),
        innerRadius: staticProp(op.innerRadius),
        outerRoundness: staticProp(op.outerRoundness ?? 0),
        innerRoundness: staticProp(op.innerRoundness ?? 0)
      }
    ];
  } else {
    const list = "contours" in op ? op.contours : [op.geometry];
    geomNodes = list.map((g, i) => ({
      matchName: VECTORS.pathGroup,
      name: "Path " + (i + 1),
      enabled: true,
      shape: {
        vertexCount: g.vertices.length,
        closed: g.closed,
        keyed: false,
        expressionEnabled: false,
        geometry: structuredClone(g)
      }
    }));
  }
  return [
    {
      matchName: VECTORS.group,
      name: "Group 1",
      enabled: true,
      // A native group always has its seven transform values, none driven.
      transform: Object.fromEntries(
        GROUP_TRANSFORM_FIELDS.map((field) => [field, { expressionEnabled: false }])
      ),
      children: [...geomNodes, fillNode]
    }
  ];
}
function reject(code: AgentError["code"], message: string, operationIndex?: number): never {
  throw new MotionAgentError(
    agentError(code, message, operationIndex === undefined ? {} : { operationIndex })
  );
}
// Stage 17 item 15 (D35): a vector footage layer is a file-footage layer whose
// source file is AI/EPS/PDF/SVG; solids and raster/video files are not vector.
function isVectorFootage(ae: FakeAe, layer: FakeLayer): boolean {
  if (layer.type !== "footage" || layer.sourceId === undefined) return false;
  if (ae.comps.has(layer.sourceId)) return false;
  const source = ae.items.get(layer.sourceId);
  if (source?.kind !== "footage" || source.fill !== null) return false;
  const fileName = source.fileName ?? source.name;
  const dot = fileName.lastIndexOf(".");
  if (dot < 0) return false;
  return (BATCH_CONTRACT.convertToShapes.vectorExtensions as readonly string[]).includes(
    fileName.slice(dot + 1).toLowerCase()
  );
}
// Stage 17 item 10 (D30): AE 26.5 remaps only a source with duration - a comp
// layer or timed footage. A solid, a still image or an adjustment layer has a
// single-frame source and refuses; a fixture footage layer without a source item
// stands for timed footage.
function canTimeRemap(ae: FakeAe, layer: FakeLayer): boolean {
  if (layer.type === "precomp") return true;
  if (layer.type !== "footage") return false;
  if (layer.sourceId === undefined) return true;
  if (ae.comps.has(layer.sourceId)) return true;
  const source = ae.items.get(layer.sourceId);
  return source?.kind === "footage" && source.durationSeconds > 0;
}
// Switching remapping on makes AE create two default keys at the layer's visible
// interval; requested keys then replace them.
function editTimeRemap(
  layer: FakeLayer,
  op: { enabled: boolean; keys: BatchTimeRemapKey[] | null } | { frame: number },
  frameDuration: number
): void {
  const remap = (layer.timeRemap ??= { enabled: false, keys: [] });
  if (!remap.enabled) {
    remap.enabled = true;
    remap.keys = [
      { time: layer.timing.inPoint, source: 0, hold: false },
      {
        time: layer.timing.outPoint,
        source: layer.timing.outPoint - layer.timing.inPoint,
        hold: false
      }
    ];
  }
  if (!("enabled" in op)) {
    // freezeFrame: one hold key at the visible in-point for the whole layer.
    remap.keys = [{ time: layer.timing.inPoint, source: op.frame * frameDuration, hold: true }];
    return;
  }
  if (!op.enabled) {
    remap.enabled = false;
    remap.keys = [];
    return;
  }
  if (op.keys !== null)
    remap.keys = op.keys.map((key) => ({
      time: key.frame * frameDuration,
      source: key.sourceFrame * frameDuration,
      hold: key.interpolation === "hold"
    }));
}
// Native stretch rescales the bar around an anchor AE chooses (real AE 26.5.4:
// 25% -> -100% on a layer starting at 0 read back in 0, out -2 s), so the host
// shifts the native start afterwards: the bar keeps its earlier edge, its
// length becomes |old| x |new| / |old percent| and a negative percent reads
// back reversed (in > out). AE takes a remapped layer's duration from its remap
// keys instead of its source, so stretching it refuses.
function editTimeStretch(layer: FakeLayer, percent: number): number {
  const from = typeof layer.stretch === "number" ? layer.stretch : 100;
  if (layer.timeRemap?.enabled === true)
    reject(
      "UNSUPPORTED",
      "A time-remapped layer cannot be stretched: AE takes its duration from the remap keys. Reset Time Remapping first."
    );
  layer.stretch = percent;
  const before = layer.timing.outPoint;
  const { inPoint, outPoint } = layer.timing;
  const earlier = Math.min(inPoint, outPoint);
  const length = Math.abs(outPoint - inPoint) * Math.abs(percent / from);
  // Native rescale about the start, then the host's start shift.
  const scaledEarlier =
    layer.timing.startTime + (earlier - layer.timing.startTime) * (percent / from);
  const scaledLater =
    layer.timing.startTime +
    (Math.max(inPoint, outPoint) - layer.timing.startTime) * (percent / from);
  layer.timing.startTime += earlier - Math.min(scaledEarlier, scaledLater);
  layer.timing.inPoint = percent < 0 ? earlier + length : earlier;
  layer.timing.outPoint = percent < 0 ? earlier : earlier + length;
  return before;
}
function retime(layer: FakeLayer, patch: TimingPatch, frameDuration: number) {
  const reversed = layer.timing.inPoint > layer.timing.outPoint;
  if (reversed && (patch.inFrame !== undefined || patch.outFrame !== undefined))
    reject("UNSUPPORTED", "Reverse-time trims are refused; shifting the native start is allowed.");
  const start =
    patch.startFrame === undefined ? layer.timing.startTime : patch.startFrame * frameDuration;
  const offset = start - layer.timing.startTime;
  const leading =
    patch.inFrame === undefined ? layer.timing.inPoint + offset : patch.inFrame * frameDuration;
  const trailing =
    patch.outFrame === undefined ? layer.timing.outPoint + offset : patch.outFrame * frameDuration;
  if (
    ![start, leading, trailing].every((time) => Number.isFinite(time) && Math.abs(time) <= 10800) ||
    (reversed ? leading <= trailing : leading >= trailing)
  )
    reject("INVALID_VALUE", "Empty timing interval or native time overflow.");
  layer.timing = { startTime: start, inPoint: leading, outPoint: trailing };
  for (const property of layer.properties) for (const key of property.keys) key.time += offset;
  for (const marker of layer.markers ?? []) marker.time += offset;
}
// Independent mirror of the host's per-key easing report and planEase.
function fakeHexColor(value: number[]): string {
  let text = "#";
  for (let i = 0; i < 3; i += 1) {
    let part = Math.round(Math.max(0, Math.min(1, value[i] ?? 0)) * 255)
      .toString(16)
      .toUpperCase();
    if (part.length < 2) part = "0" + part;
    text += part;
  }
  return text;
}
function fakeKeyEasing(
  property: FakeProperty,
  entry: FakeProperty["keys"][number]
): Record<string, JsonValue> {
  const dimensions = propertySpec(property.path)?.temporalDimensions ?? 1;
  const flat = () => Array.from({ length: dimensions }, () => ({ speed: 0, influence: 100 / 6 }));
  const key = entry.key;
  const automatic = !!entry.temporalAutoBezier,
    continuous = !!entry.temporalContinuous;
  if (key.interpolation !== "bezier")
    return {
      inInterpolation: key.interpolation,
      outInterpolation: key.interpolation,
      incoming: flat(),
      outgoing: flat(),
      temporalAutoBezier: automatic,
      temporalContinuous: continuous,
      planEase: { ease: key.interpolation }
    } as unknown as Record<string, JsonValue>;
  const both =
    key.inInterpolation === "bezier" &&
    key.outInterpolation === "bezier" &&
    !automatic &&
    !continuous;
  return {
    inInterpolation: key.inInterpolation,
    outInterpolation: key.outInterpolation,
    incoming: structuredClone(key.incoming),
    outgoing: structuredClone(key.outgoing),
    temporalAutoBezier: automatic,
    temporalContinuous: continuous,
    planEase: both
      ? {
          ease: "custom",
          incoming: structuredClone(key.incoming),
          outgoing: structuredClone(key.outgoing)
        }
      : null
  } as unknown as Record<string, JsonValue>;
}
// Independent model of in-place key retiming: offsets keep sub-frame times,
// scaling snaps to whole frames and divides Bezier speeds by the factor.
function retimeKeys(
  layer: FakeLayer,
  op: Extract<BatchOperation, { op: "offsetKeys" | "scaleKeyTiming" }>,
  frameDuration: number
) {
  const keyed = layer.properties.filter((property) => property.keys.length > 0);
  if (keyed.length === 0) reject("INVALID_VALUE", "No keys to retime.");
  const factor = op.op === "scaleKeyTiming" ? op.factor : 1;
  const move = (time: number) =>
    op.op === "offsetKeys"
      ? time + op.frames * frameDuration
      : Math.round(op.anchorFrame + (time / frameDuration - op.anchorFrame) * op.factor) *
        frameDuration;
  for (const property of keyed) {
    const times = property.keys.map((entry) => move(entry.time));
    if (times.some((time) => !Number.isFinite(time) || Math.abs(time) > 10800))
      reject("INVALID_VALUE", "Retimed key overflow.");
    for (let index = 1; index < times.length; index++)
      if (times[index]! - times[index - 1]! < 0.0000001)
        reject("INVALID_VALUE", "Retimed keys collide.");
  }
  for (const property of keyed)
    for (const entry of property.keys) {
      entry.time = move(entry.time);
      entry.key = { ...entry.key, frame: Math.round(entry.time / frameDuration) };
      if (entry.key.interpolation === "bezier" && !entry.temporalAutoBezier) {
        entry.key.incoming = entry.key.incoming.map((ease) => ({
          ...ease,
          speed: ease.speed / factor
        }));
        entry.key.outgoing = entry.key.outgoing.map((ease) => ({
          ...ease,
          speed: ease.speed / factor
        }));
      }
    }
}
export type FakeOwnerActionHandler = (context: {
  comp: FakeComp;
  targets: FakeLayer[];
  op: Extract<BatchOperation, { op: "ownerAction" }>;
  taskId: string;
  allocateLayerId: () => number;
}) => {
  controlLayer: FakeLayer;
  createdLayers?: FakeLayer[];
  changedLayers?: FakeLayer[];
};

export class FakeAe implements PlanHost {
  readonly comps = new Map<number, FakeComp>();
  readonly items = new Map<number, FakeProjectItem>();
  rootFolderId = 1;
  ownerActions: readonly OwnerAction[] = OWNER_ACTIONS;
  ownerActionHandlers = new Map<string, FakeOwnerActionHandler>();
  solidsFolderId: number | undefined;
  assetsFolderId: number | undefined;
  readonly requests: HostRequest[] = [];
  readonly usedIds = new Set<string>();
  fonts = ["ArialMT"];
  // Optional width multipliers per PostScript font name for fitFont tests.
  readonly fontWidthScales = new Map<string, number>();
  // app.effects matchNames: the whole catalog plus one third-party plugin.
  effects = new Set([
    ...EFFECT_CATALOG.effects.map((effect) => effect.matchName),
    "VIDEOCOPILOT OpticalFlares"
  ]);
  projectOpen = true;
  // Video export (0.10): the saved project file and its dirty flag.
  projectFilePath: string | null = "C:\\work\\project.aep";
  projectDirty = false;
  projectCheckPages: ProjectCheckPage[] = [];
  activeCompId: number | undefined = 12;
  hostSessionId = "fake_session_1";
  undoGroups = 0;
  undoDepth = 0;
  failOperation: number | undefined;
  timeoutNextMutation = false;
  // Expression and preset environment (D15/D16); tests replace evaluate/presets.
  readonly expressionEnv: FakeExpressionEnv = {
    engine: "javascript-1.0",
    evaluate: () => null,
    installPath: "C:\\Program Files\\Adobe\\Adobe After Effects 2026\\Support Files",
    presets: new Map()
  };
  private generation = 1;
  private revisionNumber = 1;
  private nextId = 431;
  private nextItemId = 2000;
  private pending: (() => HostReply) | undefined;
  /** Temporary preview copies currently in the project (renderPreview). */
  readonly previewComps = new Set<number>();
  constructor(fps = 30) {
    this.comps.set(12, {
      id: 12,
      parentId: this.rootFolderId,
      width: 1920,
      height: 1080,
      pixelAspect: 1,
      frameRate: fps,
      frameDuration: 1 / fps,
      durationSeconds: 2,
      workAreaStart: 0,
      workAreaDuration: 2,
      motionBlur: false,
      shutterAngle: 180,
      shutterPhase: 0,
      layers: []
    });
  }
  addFolder(name: string, parentId = this.rootFolderId, comment = ""): FakeProjectItem {
    const id = this.nextItemId++;
    const folder: FakeProjectItem = { kind: "folder", id, name, comment, parentId };
    this.items.set(id, folder);
    this.revisionNumber++;
    return folder;
  }
  addFootage(
    name: string,
    parentId = this.rootFolderId,
    solid = false,
    comment = ""
  ): FakeProjectItem {
    const id = this.nextItemId++;
    const footage: FakeProjectItem = {
      kind: "footage",
      id,
      name,
      comment,
      parentId,
      size: [100, 100],
      fill: solid ? [1, 0, 0] : null,
      pixelAspect: 1,
      durationSeconds: 0
    };
    this.items.set(id, footage);
    this.revisionNumber++;
    return footage;
  }
  revision(compId: number | "p") {
    return "r1-fake_0_" + this.generation + "_" + this.revisionNumber + "_0_" + compId + "_0";
  }
  addLayer(type: FakeLayer["type"] = "text", comment = ""): FakeLayer {
    const layer = newLayer(this.nextId++, type, [0, 0], this.comps.get(12)!.durationSeconds);
    layer.comment = comment;
    this.comps.get(12)!.layers.unshift(layer);
    this.revisionNumber++;
    return layer;
  }
  addComp(
    id: number,
    name: string,
    fps = 30,
    durationSeconds = 2,
    width = 1920,
    height = 1080
  ): FakeComp {
    const created: FakeComp = {
      id,
      name,
      width,
      height,
      pixelAspect: 1,
      frameRate: fps,
      frameDuration: 1 / fps,
      durationSeconds,
      workAreaStart: 0,
      workAreaDuration: durationSeconds,
      motionBlur: false,
      shutterAngle: 180,
      shutterPhase: 0,
      layers: []
    };
    this.comps.set(id, created);
    this.revisionNumber++;
    return created;
  }
  addLayerTo(
    compId: number,
    type: FakeLayer["type"] = "shape",
    name = "Layer",
    comment = ""
  ): FakeLayer {
    const targetComp = this.comps.get(compId)!;
    const layer = newLayer(this.nextId++, type, [0, 0], targetComp.durationSeconds);
    layer.name = name;
    layer.comment = comment;
    targetComp.layers.unshift(layer);
    this.revisionNumber++;
    return layer;
  }
  edit(layer: FakeLayer, run: (layer: FakeLayer) => void) {
    run(layer);
    this.revisionNumber++;
  }
  restart() {
    this.generation++;
    this.hostSessionId = "fake_session_" + this.generation;
    this.usedIds.clear();
    this.pending = undefined;
  }
  completePending(): HostReply {
    if (!this.pending) throw new Error("No dispatched callback is pending");
    const complete = this.pending;
    this.pending = undefined;
    return complete();
  }
  private comp(compId?: number): FakeComp {
    if (!this.projectOpen) reject("NO_PROJECT", "Open a project.");
    if (compId === undefined) compId = this.activeCompId;
    if (compId === undefined) reject("NO_ACTIVE_COMP", "Open a comp.");
    const comp = this.comps.get(compId);
    if (!comp) reject("COMP_NOT_FOUND", "The comp no longer exists.");
    return comp;
  }
  private summary(comp: FakeComp): JsonValue {
    return {
      id: comp.id,
      name: "Fake comp",
      width: comp.width,
      height: comp.height,
      frameRate: comp.frameRate,
      frameDuration: comp.frameDuration,
      durationSeconds: comp.durationSeconds,
      durationFrames: Math.round(comp.durationSeconds / comp.frameDuration),
      timeSeconds: 0,
      layerCount: comp.layers.length,
      // Stage 17 item 3 (D24): comp settings like the host's compSummary.
      background: rgbHex(comp.background ?? [0, 0, 0]),
      workArea: {
        startFrame: Math.round((comp.workAreaStart ?? 0) / comp.frameDuration),
        endFrame: Math.round(
          ((comp.workAreaStart ?? 0) + (comp.workAreaDuration ?? comp.durationSeconds)) /
            comp.frameDuration
        )
      },
      motionBlur: comp.motionBlur ?? false,
      shutterAngle: comp.shutterAngle ?? 180,
      shutterPhase: comp.shutterPhase ?? 0
    };
  }
  private evalProp(layer: FakeLayer, matchName: string, time: number): number | number[] {
    const property = layer.properties.find((entry) => entry.path[1] === matchName);
    if (!property) return matchName === "ADBE Rotate Z" ? 0 : [0, 0];
    const keys = property.keys;
    if (keys.length === 0) return property.value as number | number[];
    if (time <= keys[0]!.time) return keys[0]!.value as number | number[];
    if (time >= keys.at(-1)!.time) return keys.at(-1)!.value as number | number[];
    const next = keys.findIndex((key) => key.time > time);
    const a = keys[next - 1]!,
      b = keys[next]!,
      t = (time - a.time) / (b.time - a.time);
    const mix = (x: number, y: number) => x + (y - x) * t;
    return Array.isArray(a.value)
      ? (a.value as number[]).map((value, index) => mix(value, (b.value as number[])[index]!))
      : mix(a.value as number, b.value as number);
  }
  private layerMatrix(layer: FakeLayer, comp: FakeComp, time: number, depth = 0): Affine2D | null {
    if (
      layer.threeD ||
      layer.type === "camera" ||
      layer.type === "light" ||
      depth > LIMITS.inspectLayers
    )
      return null;
    const anchor = this.evalProp(layer, "ADBE Anchor Point", time) as [number, number];
    const position = this.evalProp(layer, "ADBE Position", time) as [number, number];
    const scale = this.evalProp(layer, "ADBE Scale", time) as [number, number];
    const rotation = this.evalProp(layer, "ADBE Rotate Z", time) as number;
    const local = localMatrix2D({ anchor, position, scale, rotation });
    if (layer.parentId === null) return local;
    const parent = comp.layers.find((entry) => entry.id === layer.parentId);
    if (!parent) return null;
    const parentMatrix = this.layerMatrix(parent, comp, time, depth + 1);
    return parentMatrix ? multiplyAffine(parentMatrix, local) : null;
  }
  // A layer-space offset through scale and rotation into the parent's space.
  private rotatedOffset(layer: FakeLayer, dx: number, dy: number, time: number): Triple {
    const scale = this.evalProp(layer, "ADBE Scale", time) as number[];
    const angle = (name: string) => this.evalProp(layer, name, time) as number;
    let out: Triple = [(dx * scale[0]!) / 100, (dy * scale[1]!) / 100, 0];
    out = rotateAbout(out, 2, angle("ADBE Rotate Z"));
    if (!layer.threeD) return out;
    out = rotateAbout(out, 1, angle("ADBE Rotate Y"));
    out = rotateAbout(out, 0, angle("ADBE Rotate X"));
    const orientation = this.evalProp(layer, "ADBE Orientation", time) as number[];
    out = rotateAbout(out, 2, orientation[2]!);
    out = rotateAbout(out, 1, orientation[1]!);
    return rotateAbout(out, 0, orientation[0]!);
  }
  // An unparented 3D layer through AE's default camera (zoom = width * 50 / 36).
  // Other cameras and 3D parents are not modelled.
  private projectedBox(layer: FakeLayer, comp: FakeComp, time: number): WorldMeasure["box"] | null {
    const rect = this.layerInkRect(layer);
    if (!layer.threeD || layer.parentId !== null || !rect) return null;
    const anchor = this.evalProp(layer, "ADBE Anchor Point", time) as number[];
    const position = this.evalProp(layer, "ADBE Position", time) as number[];
    const zoom = (comp.width * 50) / 36;
    const points = [
      [rect.left, rect.top],
      [rect.left + rect.width, rect.top],
      [rect.left + rect.width, rect.top + rect.height],
      [rect.left, rect.top + rect.height]
    ].map(([x, y]) => {
      const offset = this.rotatedOffset(layer, x! - anchor[0]!, y! - anchor[1]!, time);
      const factor = zoom / (zoom + position[2]! + offset[2]);
      return [
        comp.width / 2 + (position[0]! + offset[0] - comp.width / 2) * factor,
        comp.height / 2 + (position[1]! + offset[1] - comp.height / 2) * factor
      ];
    });
    const xs = points.map((point) => point[0]!),
      ys = points.map((point) => point[1]!);
    const left = Math.min(...xs),
      top = Math.min(...ys);
    return [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
  }
  private compBox(layer: FakeLayer, comp: FakeComp, time: number): WorldMeasure["box"] | null {
    if (layer.threeD) return this.projectedBox(layer, comp, time);
    return this.measureWorld(layer, comp, time)?.box ?? null;
  }
  // Moves a 3D layer until the chosen part of its projected box travelled [dx, dy].
  private moveProjected(
    layer: FakeLayer,
    comp: FakeComp,
    time: number,
    dx: number,
    dy: number,
    edges: [number, number]
  ): void {
    const spot = (): [number, number] => {
      const box = this.projectedBox(layer, comp, time)!;
      return [box[0] + box[2] * edges[0], box[1] + box[3] * edges[1]];
    };
    const start = spot();
    for (let step = 0; step < 12; step += 1) {
      const here = spot();
      const ex = start[0] + dx - here[0],
        ey = start[1] + dy - here[1];
      if (Math.abs(ex) < 0.0005 && Math.abs(ey) < 0.0005) return;
      shiftFakePosition(layer, [1, 0, 0]);
      const ax = spot();
      shiftFakePosition(layer, [-1, 1, 0]);
      const ay = spot();
      shiftFakePosition(layer, [0, -1, 0]);
      const a = ax[0] - here[0],
        b = ay[0] - here[0],
        c = ax[1] - here[1],
        d = ay[1] - here[1],
        det = a * d - b * c;
      if (Math.abs(det) < 1e-6) break;
      shiftFakePosition(layer, [(ex * d - ey * b) / det, (ey * a - ex * c) / det, 0]);
    }
    reject("UNSUPPORTED", "The 3D layer cannot be placed exactly in this camera view.");
  }
  private layerInkRect(layer: FakeLayer): Rect2D | null {
    if (layer.type === "null" || layer.type === "camera" || layer.type === "light") return null;
    const custom = (layer as FakeLayer & { sourceRect?: Rect2D }).sourceRect;
    if (custom) return custom;
    if (layer.geometry && "size" in layer.geometry) {
      const [w, h] = layer.geometry.size;
      return { left: -w / 2, top: -h / 2, width: w, height: h };
    }
    if (layer.geometry && "radius" in layer.geometry) {
      const r = layer.geometry.radius;
      return { left: -r, top: -r, width: r * 2, height: r * 2 };
    }
    if (layer.text) {
      const fontMult = this.fontWidthScales.get(layer.text.font) ?? 1;
      const trackingExtra =
        (layer.text.tracking ?? 0) !== 0
          ? Math.max(0, layer.text.text.length - 1) *
            (layer.text.tracking! / 1000) *
            layer.text.size
          : 0;
      return {
        left: 0,
        top: -layer.text.size,
        width:
          Math.max(1, layer.text.text.length) * layer.text.size * 0.6 * fontMult + trackingExtra,
        height: layer.text.size
      };
    }
    if (layer.sourceId !== undefined) {
      const item = this.items.get(layer.sourceId);
      if (item?.kind === "footage")
        return { left: 0, top: 0, width: item.size[0], height: item.size[1] };
      const precomp = this.comps.get(layer.sourceId);
      if (precomp) return { left: 0, top: 0, width: precomp.width, height: precomp.height };
    }
    return { left: -50, top: -50, width: 100, height: 100 };
  }
  private worldAnchor(layer: FakeLayer, comp: FakeComp, time: number): [number, number] | null {
    const matrix = this.layerMatrix(layer, comp, time);
    if (!matrix) return null;
    const anchor = this.evalProp(layer, "ADBE Anchor Point", time) as [number, number];
    return applyAffine(matrix, anchor[0], anchor[1]);
  }
  private measureWorld(layer: FakeLayer, comp: FakeComp, time: number): WorldMeasure | null {
    const matrix = this.layerMatrix(layer, comp, time);
    if (!matrix) return null;
    const rect = this.layerInkRect(layer);
    if (!rect) return null;
    const anchor = this.evalProp(layer, "ADBE Anchor Point", time) as [number, number];
    return measureWorld2D(matrix, rect, anchor);
  }
  // Independent geometry for post-apply checks: unparented, unrotated boxes
  // from position, scale and content size (text approximated from its size).
  // Linear key interpolation of one transform property at a time, like the
  // host's evaluated(): the value when unkeyed, else the surrounding keys mixed.
  private atProperty(layer: FakeLayer, name: string, time: number): number | number[] {
    const property = layer.properties.find((entry) => entry.path[1] === name)!;
    const keys = property.keys;
    if (keys.length === 0) return property.value as number | number[];
    if (time <= keys[0]!.time) return keys[0]!.value as number | number[];
    if (time >= keys.at(-1)!.time) return keys.at(-1)!.value as number | number[];
    const next = keys.findIndex((key) => key.time > time);
    const a = keys[next - 1]!,
      b = keys[next]!,
      t = (time - a.time) / (b.time - a.time);
    const mix = (x: number, y: number) => x + (y - x) * t;
    return Array.isArray(a.value)
      ? (a.value as number[]).map((value, index) => mix(value, (b.value as number[])[index]!))
      : mix(a.value as number, b.value as number);
  }
  private checkFrame(layer: FakeLayer, time: number, frame: number): JsonValue {
    const at = (name: string) => this.atProperty(layer, name, time);
    const position = at("ADBE Position") as number[],
      scale = at("ADBE Scale") as number[];
    let size: number[] | null = null;
    if (layer.geometry && "size" in layer.geometry) size = layer.geometry.size;
    else if (layer.geometry && "radius" in layer.geometry)
      size = [layer.geometry.radius * 2, layer.geometry.radius * 2];
    else if (layer.text)
      size = [Math.max(1, layer.text.text.length) * layer.text.size * 0.6, layer.text.size];
    else if (layer.sourceId !== undefined) {
      const item = this.items.get(layer.sourceId);
      if (item?.kind === "footage") size = item.size;
    }
    const half = size && [(size[0]! * scale[0]!) / 100 / 2, (size[1]! * scale[1]!) / 100 / 2];
    return {
      frame,
      inRange: time >= layer.timing.inPoint && time < layer.timing.outPoint,
      opacity: at("ADBE Opacity") as number,
      bounds:
        half === null
          ? null
          : [
              position[0]! - half[0]!,
              position[1]! - half[1]!,
              position[0]! + half[0]!,
              position[1]! + half[1]!
            ],
      ...(layer.text ? { emptyText: layer.text.text.trim() === "" } : {})
    };
  }
  // Mirror of the host's sampleMotion: per-frame transform samples plus hold
  // jumps, expressions, matte use and text state for post-apply motion checks.
  private motionLayer(
    comp: FakeComp,
    id: number,
    params: { fromFrame: number; toFrame: number; step: number }
  ): JsonValue {
    const layer = comp.layers.find((entry) => entry.id === id);
    if (!layer) return { id, missing: true };
    const round3 = (value: number) => Math.round(value * 1000) / 1000;
    // Hold jumps and expressions anywhere in the parent chain move the layer.
    const holdFrames = new Set<number>();
    let transformExpression = false;
    let chain: FakeLayer | undefined = layer;
    while (chain) {
      for (const property of chain.properties) {
        if (!(MOTION_TRANSFORM_PROPS as readonly string[]).includes(property.path[1]!)) continue;
        const keys = [...property.keys].sort((a, b) => a.time - b.time);
        for (let k = 1; k < keys.length; k += 1)
          if (keys[k - 1]!.key.interpolation === "hold")
            holdFrames.add(Math.round(keys[k]!.time / comp.frameDuration));
        if (
          property.expressionEnabled &&
          typeof property.expression === "string" &&
          property.expression !== ""
        )
          transformExpression = true;
      }
      chain =
        chain.parentId === null
          ? undefined
          : comp.layers.find((entry) => entry.id === chain!.parentId);
    }
    const isMatte = comp.layers.some((other) => other.trackMatte?.layerId === layer.id);
    let text: JsonValue = null;
    if (layer.type === "text") {
      const source = layer.properties.find(
        (property) => property.path.join("/") === TEXT_DOCUMENT_PATH.join("/")
      );
      const current =
        source && typeof source.value === "string" ? source.value : (layer.text?.text ?? "");
      const animated =
        (source?.keys.length ?? 0) > 0 ||
        (source?.expressionEnabled === true &&
          typeof source.expression === "string" &&
          source.expression !== "");
      text = { text: current.substr(0, 400), animated };
    }
    const samples: JsonValue[] = [];
    const inStart = Math.min(layer.timing.inPoint, layer.timing.outPoint);
    const inEnd = Math.max(layer.timing.inPoint, layer.timing.outPoint);
    const count = Math.floor((params.toFrame - params.fromFrame) / params.step) + 1;
    for (let j = 0; j < count; j += 1) {
      const frame = params.fromFrame + j * params.step;
      const time = frame * comp.frameDuration;
      let sample: JsonValue = null;
      if (time >= inStart && time < inEnd) {
        const matrix = this.layerMatrix(layer, comp, time);
        if (matrix) {
          const anchor = this.evalProp(layer, "ADBE Anchor Point", time) as number[];
          const opacity = this.evalProp(layer, "ADBE Opacity", time) as number;
          if (anchor && anchor.length >= 2 && typeof opacity === "number") {
            const rect = this.layerInkRect(layer);
            const world = rect ? measureWorld2D(matrix, rect, [anchor[0]!, anchor[1]!]) : null;
            const spot = applyAffine(matrix, anchor[0]!, anchor[1]!);
            const det = matrix[0]! * matrix[3]! - matrix[1]! * matrix[2]!;
            sample = [
              round3(spot[0]),
              round3(spot[1]),
              round3(Math.sqrt(Math.abs(det))),
              round3(opacity),
              world ? round3(world.box[0]) : null,
              world ? round3(world.box[1]) : null,
              world ? round3(world.box[0] + world.box[2]) : null,
              world ? round3(world.box[1] + world.box[3]) : null
            ];
          }
        }
      }
      samples.push(sample);
    }
    return {
      id: layer.id,
      name: layer.name,
      type: layer.type,
      enabled: layer.enabled ?? true,
      threeD: layer.threeD,
      isMatte,
      transformExpression,
      holdFrames: [...holdFrames].sort((a, b) => a - b),
      text,
      samples
    };
  }
  // Matted RGBA like saveFrameToPng: background RGB at alpha 0, one white mark per layer.
  renderPng(comp: FakeComp, frame: number): Uint8Array {
    const width = Math.min(comp.width, 64),
      height = Math.min(comp.height, 36),
      pixels = new Uint8Array(width * height * 4);
    const background = (comp.background ?? [0, 0, 0]).map((value) => Math.round(value * 255));
    for (let index = 0; index < pixels.length; index += 4) pixels.set([...background, 0], index);
    comp.layers.forEach((_layer, index) => {
      const x = (index * 7 + frame) % width;
      for (let y = 0; y < Math.min(4, height); y++)
        pixels.set([255, 255, 255, 255], (y * width + x) * 4);
    });
    return encodePng({ width, height, pixels });
  }
  private explainData(layer: FakeLayer, comp: FakeComp): JsonValue {
    const summary = this.layerData(layer, comp) as Record<string, JsonValue>;
    const expressions = Object.entries(layer.expressions ?? {});
    return {
      ...summary,
      inFrame: layer.timing.inPoint / comp.frameDuration,
      outFrame: layer.timing.outPoint / comp.frameDuration,
      startFrame: layer.timing.startTime / comp.frameDuration,
      flags: {
        guide: layer.guide ?? false,
        shy: layer.shy ?? false,
        solo: layer.solo ?? false,
        stretch: layer.stretch ?? 100,
        timeRemap: layer.timeRemap?.enabled ?? false,
        collapse: layer.collapseTransformation ?? false,
        motionBlur: layer.motionBlur ?? false
      },
      source:
        layer.sourceId === undefined
          ? null
          : { id: layer.sourceId, name: "Source " + layer.sourceId, kind: "solid" },
      effects: (layer.effects ?? []).map((effect, index) => ({
        index: index + 1,
        matchName: effect.matchName,
        name: effect.name,
        enabled: effect.enabled
      })),
      masks: layer.maskList ? layer.maskList.length : (layer.masks ?? 0),
      markers: (layer.markers ?? []).length,
      ownedMarkers: ownedMarkerCount(layer.markers),
      keyed: layer.properties
        .filter((property) => property.keys.length > 0)
        .map((property) => ({
          path: [...property.path],
          matchName: property.path.at(-1)!,
          keys: property.keys.length
        })),
      expressions: expressions.map(([matchName, expression]) => ({
        path: [matchName],
        matchName,
        expression,
        expressionTruncated: false
      })),
      truncated: false,
      incomplete: false
    };
  }
  private layerSourceSummary(layer: FakeLayer): JsonValue | undefined {
    if (layer.sourceId === undefined) return undefined;
    const comp = this.comps.get(layer.sourceId);
    if (comp)
      return {
        name: comp.name ?? "Comp " + comp.id,
        width: comp.width,
        height: comp.height,
        kind: "comp",
        compId: comp.id
      };
    const item = this.items.get(layer.sourceId);
    if (!item || item.kind === "folder") return undefined;
    return {
      name: item.name,
      width: item.size[0],
      height: item.size[1],
      kind: item.fill !== null ? "solid" : "file"
    };
  }
  private canCollapseLayer(layer: FakeLayer): boolean {
    if (typeof layer.canSetCollapseTransformation === "boolean")
      return layer.canSetCollapseTransformation;
    if (layer.type === "camera" || layer.type === "light" || layer.type === "null") return false;
    // AE 26.5: text and shape layers always collapse and cannot switch it.
    if (layer.type === "shape" || layer.type === "text") return false;
    if (layer.type === "precomp") return true;
    // Footage: allow solids, refuse raster file footage by default.
    const item = layer.sourceId !== undefined ? this.items.get(layer.sourceId) : undefined;
    return item?.kind === "footage" && item.fill !== null;
  }
  private layerData(layer: FakeLayer, comp: FakeComp, detail = false): JsonValue {
    const source = this.layerSourceSummary(layer);
    const av = layer.type !== "camera" && layer.type !== "light";
    // Option properties list like the host: cameras and lights list every
    // visible one (light-type flags and falloff state decide); 3D AV layers
    // list a material option only when it differs from the default, is keyed
    // or carries an expression. lightColor reports as "#RRGGBB".
    const falloff = layer.properties.find(
      (entry) => entry.path.join("/") === "ADBE Light Options Group/ADBE Light Falloff Type"
    );
    const falloffOn =
      falloff !== undefined &&
      ((typeof falloff.value === "number" && falloff.value > 1) ||
        falloff.keys.some((key) => typeof key.value === "number" && key.value > 1));
    // The host lists the separated Position children only while the leader is
    // separated, and the Z child only on 3D layers, cameras and lights.
    const positionSeparated =
      layer.properties.find((entry) => entry.path[1] === "ADBE Position")?.dimensionsSeparated ===
      true;
    const listedProperties = layer.properties.filter((property) => {
      const name = property.path[1];
      if (name === "ADBE Position_0" || name === "ADBE Position_1" || name === "ADBE Position_2") {
        if (!positionSeparated) return false;
        return name !== "ADBE Position_2" || spatialLayer(layer);
      }
      const spec = optionSpec(property.path);
      if (spec === undefined) return true;
      if (spec.on === "material")
        return (
          av &&
          layer.threeD &&
          (property.value !== ("default" in spec ? spec.default : undefined) ||
            property.keys.length > 0 ||
            property.expressionEnabled)
        );
      if (spec.on === "camera") return layer.type === "camera";
      if (layer.type !== "light") return false;
      if ("lights" in spec && spec.lights !== undefined)
        return (spec.lights as readonly string[]).includes(layer.lightType ?? "");
      if ("needsFalloff" in spec && spec.needsFalloff === true) return falloffOn;
      return true;
    });
    const optionValue = (property: FakeProperty, value: FakeProperty["value"]): JsonValue => {
      const spec = optionSpec(property.path);
      if (spec !== undefined && "color" in spec && spec.color === true && Array.isArray(value))
        return fakeHexColor(value as number[]);
      return value as JsonValue;
    };
    return {
      id: layer.id,
      name: layer.name,
      index: comp.layers.indexOf(layer) + 1,
      parentId: layer.parentId,
      type: layer.type,
      lightType: layer.type === "light" ? (layer.lightType ?? "spot") : null,
      oneNode: layer.type === "camera" ? layer.oneNode === true : null,
      locked: layer.locked,
      threeD: layer.threeD,
      selected: layer.selected,
      enabled: layer.enabled ?? true,
      ...(layer.guide ? { guide: true } : {}),
      ...(source ? { source } : {}),
      owned: ownership.test(layer.comment),
      adjustment: layer.adjustment ?? false,
      blendMode: av ? (layer.blendMode ?? "normal") : null,
      trackMatte: layer.trackMatte ? { ...layer.trackMatte } : null,
      shy: layer.shy ?? false,
      solo: av ? (layer.solo ?? false) : false,
      motionBlur: av ? (layer.motionBlur ?? false) : false,
      collapseTransformation: av ? (layer.collapseTransformation ?? false) : false,
      quality: av ? (layer.quality ?? "best") : null,
      label: layer.label ?? 0,
      ...layer.timing,
      ...(detail
        ? {
            ...(av ? { canSetCollapseTransformation: this.canCollapseLayer(layer) } : {}),
            // Native switches like the host's layerDetail (D27, D30).
            autoOrient: layer.autoOrient ?? "off",
            stretch: layer.stretch ?? 100,
            timeRemap: layer.timeRemap?.enabled ?? false,
            markers: (layer.markers ?? []).length,
            ownedMarkers: ownedMarkerCount(layer.markers),
            properties: listedProperties.map((property) => ({
              path: [...property.path],
              value: optionValue(property, property.value),
              expressionEnabled: property.expressionEnabled,
              ...(property.expressionEnabled
                ? {
                    expression: true,
                    ...(property.expression === undefined
                      ? {}
                      : {
                          expressionText: property.expression.slice(0, 500),
                          expressionLength: property.expression.length
                        }),
                    preExpressionValue:
                      property.preExpressionValue !== undefined
                        ? optionValue(property, property.preExpressionValue)
                        : optionValue(property, property.value)
                  }
                : {}),
              ...(property.expressionError ? { expressionError: property.expressionError } : {}),
              dimensionsSeparated: property.dimensionsSeparated,
              canVaryOverTime: property.canVaryOverTime,
              rovingKeys: property.rovingKeys,
              // Past the limit the host reports the count instead of the keys.
              ...(property.keys.length > LIMITS.inspectKeys
                ? { keys: [], keysOmitted: property.keys.length }
                : {
                    keys: property.keys.map((key) => ({
                      timeSeconds: key.time,
                      frame: key.time / comp.frameDuration,
                      value: optionValue(property, key.value),
                      ...fakeKeyEasing(property, key)
                    }))
                  })
            })),
            ...(layer.text
              ? {
                  text: {
                    ...layer.text,
                    stroke: layer.text.stroke ?? null,
                    inkWidth: Math.max(1, layer.text.text.length) * layer.text.size * 0.6,
                    inkHeight: layer.text.size
                  }
                }
              : {}),
            // Same centered text box as checkFrame, in layer space.
            ...(layer.text
              ? {
                  sourceRect: {
                    left: -(Math.max(1, layer.text.text.length) * layer.text.size * 0.3),
                    top: -layer.text.size / 2,
                    width: Math.max(1, layer.text.text.length) * layer.text.size * 0.6,
                    height: layer.text.size
                  }
                }
              : {}),
            effects: effectsData(layer, comp.frameDuration),
            maskItems: maskItemsData(layer),
            textAnimators: textAnimatorItemsData(layer),
            ...(layer.styles
              ? (() => {
                  const enabled = Object.fromEntries(
                    Object.entries(layer.styles).filter(([, v]) => v.enabled === true)
                  );
                  return Object.keys(enabled).length > 0 ? { styles: enabled } : {};
                })()
              : {}),
            vectors:
              layer.type !== "shape"
                ? null
                : layer.vectors === "incomplete"
                  ? { complete: false, items: [] }
                  : {
                      complete: true,
                      items: flatten(layer.vectors ?? []),
                      ...(layer.vectorKeyed && layer.vectorKeyed.length > 0
                        ? { keyed: structuredClone(layer.vectorKeyed) }
                        : {})
                    }
          }
        : {})
    };
  }
  private compContainsComp(rootComp: FakeComp, targetCompId: number): boolean {
    const maxDepth = BATCH_CONTRACT.limits.compNestDepth;
    const maxComps = BATCH_CONTRACT.limits.compNestComps;
    const visited = new Set<number>();
    let visitedCount = 0;
    const walk = (current: FakeComp, depth: number): boolean => {
      if (current.id === targetCompId) return true;
      if (visited.has(current.id)) return false;
      if (depth > maxDepth)
        reject("LIMIT_EXCEEDED", "Composition nesting exceeds the safe cycle-check depth limit.");
      if (++visitedCount > maxComps)
        reject("LIMIT_EXCEEDED", "Composition nesting exceeds the safe cycle-check item limit.");
      visited.add(current.id);
      for (const l of current.layers) {
        if (l.type === "precomp" && l.sourceId !== undefined) {
          const nested = this.comps.get(l.sourceId);
          if (nested && walk(nested, depth + 1)) return true;
        }
      }
      return false;
    };
    return walk(rootComp, 0);
  }
  // Stage 17 item 3 (D24): write the comp settings in the host's order, then
  // verify natively like the ES3 host (exact frame count, size, fps, work area).
  private applyFakeCompSettings(
    comp: FakeComp,
    op: Extract<BatchOperation, { op: "setCompSettings" }>
  ): void {
    const patch = op.patch;
    const beforeDuration = comp.durationSeconds;
    if (patch.frameRate !== undefined) {
      // AE reads fractional frame rates back rounded (measured AE 26.5: 29.97
      // comes back 29.9700012207031); the fake models the rounding with
      // Math.fround, so the readback check needs a tolerance.
      comp.frameRate = Math.fround(patch.frameRate);
      comp.frameDuration = 1 / comp.frameRate;
    }
    if (patch.durationFrames !== undefined)
      comp.durationSeconds = patch.durationFrames / comp.frameRate;
    if (patch.size !== undefined) {
      comp.width = patch.size[0];
      comp.height = patch.size[1];
    }
    if (patch.pixelAspect !== undefined) comp.pixelAspect = patch.pixelAspect;
    if (patch.background !== undefined) comp.background = [...patch.background];
    if (patch.workArea !== undefined) {
      comp.workAreaStart = patch.workArea.startFrame / comp.frameRate;
      comp.workAreaDuration =
        (patch.workArea.endFrame - patch.workArea.startFrame) / comp.frameRate;
    }
    if (patch.motionBlur !== undefined) comp.motionBlur = patch.motionBlur;
    if (patch.shutterAngle !== undefined) comp.shutterAngle = patch.shutterAngle;
    if (patch.shutterPhase !== undefined) comp.shutterPhase = patch.shutterPhase;
    const expectedFrames = patch.durationFrames ?? Math.round(beforeDuration * comp.frameRate);
    if (Math.round(comp.durationSeconds * comp.frameRate) !== expectedFrames)
      reject(
        "INVALID_VALUE",
        "AE refused or clamped the comp duration: AE value " + comp.durationSeconds + " s."
      );
    if (patch.size !== undefined && (comp.width !== patch.size[0] || comp.height !== patch.size[1]))
      reject(
        "INVALID_VALUE",
        "AE refused or clamped the comp size: " + comp.width + "x" + comp.height + "."
      );
    if (
      patch.frameRate !== undefined &&
      Math.abs(comp.frameRate - patch.frameRate) > BATCH_CONTRACT.compSettings.frameRateTolerance
    )
      reject("INVALID_VALUE", "AE refused or clamped the frame rate: " + comp.frameRate + ".");
    if (
      patch.workArea !== undefined &&
      (Math.round((comp.workAreaStart ?? 0) * comp.frameRate) !== patch.workArea.startFrame ||
        Math.round(((comp.workAreaStart ?? 0) + (comp.workAreaDuration ?? 0)) * comp.frameRate) !==
          patch.workArea.endFrame)
    )
      reject("INVALID_VALUE", "AE refused or clamped the work area.");
  }
  private preflight(batch: HostBatch, comp: FakeComp): string[] {
    if (batch.expectRevision !== this.revision(comp.id))
      reject("STALE_STATE", "The comp changed since inspection.");
    const models = new Map<string, Shadow>(
      comp.layers.map((layer) => [
        "id:" + layer.id,
        {
          layer: structuredClone(layer),
          parent: layer.parentId === null ? null : "id:" + layer.parentId,
          matte: layer.trackMatte ? "id:" + layer.trackMatte.layerId : null,
          alive: true
        }
      ])
    );
    let layerCount = comp.layers.length;
    // Distinct layers a recolor would change, counted across the whole batch
    // so an over-large plan is refused in preflight, before any write.
    const recolorChangedIds: number[] = [];
    const tokens: EffectTokens = new WeakMap();
    tokenEffects(
      [...models.values()].map((model) => model.layer),
      tokens
    );
    const maskTokens: MaskTokens = new WeakMap();
    tokenMasks(
      [...models.values()].map((model) => model.layer),
      maskTokens
    );
    const animatorTokens: AnimatorTokens = new WeakMap();
    tokenAnimators(
      [...models.values()].map((model) => model.layer),
      animatorTokens
    );
    function target(target: LayerTarget, cameraLightAllowed = false): Shadow {
      const model = models.get(identity(target));
      if (!model?.alive) reject("LAYER_NOT_FOUND", "Target missing or deleted.");
      if (model.layer.locked) reject("LAYER_LOCKED", "Target is locked.");
      if (!cameraLightAllowed && cameraOrLight(model.layer))
        reject("UNSUPPORTED", "Cameras and lights do not support this operation.");
      return model;
    }
    // Layers whose 3D switch changed in this batch.
    const switched = new Set<FakeLayer>();
    // Falloff state per light identity: whether Falloff is not None as this
    // batch's own writes left it (mirrors the host's falloffState and the core
    // validator). After removeKeyframes AE keeps a value at the current time,
    // which is not modelled, so the falloff options wait for a new write.
    const falloffState = new Map<string, boolean>();
    function falloffOn(target: LayerTarget, layer: FakeLayer): boolean {
      const tracked = falloffState.get(identity(target));
      if (tracked !== undefined) return tracked;
      const falloff = layer.properties.find(
        (entry) => entry.path.join("/") === "ADBE Light Options Group/ADBE Light Falloff Type"
      );
      return (
        falloff !== undefined &&
        ((typeof falloff.value === "number" && falloff.value > 1) ||
          falloff.keys.some((key) => typeof key.value === "number" && key.value > 1))
      );
    }
    function refuseThreeDPivot(layer: FakeLayer, op: string): void {
      if (layer.autoOrient === "towardCamera")
        reject("UNSUPPORTED", op + " refuses layers auto-oriented toward the camera.");
      for (const entry of layer.properties)
        if (
          BATCH_CONTRACT.threeDProperties.some((spec) => spec.path[1] === entry.path[1]) &&
          (entry.keys.length > 0 || entry.expressionEnabled)
        )
          reject("UNSUPPORTED", op + " refuses keyed or expression-driven 3D rotation.");
    }
    function time(frame: number): number {
      const time = frame * comp.frameDuration;
      if (!Number.isFinite(time) || time >= comp.durationSeconds - 0.0000001)
        reject("INVALID_VALUE", "Frame outside comp.");
      return time;
    }
    const shadowComp: { markers: FakeMarker[] } = { markers: structuredClone(comp.markers ?? []) };
    const keyBudgets = new Map<string, number>();
    const effectOpsState = { count: 0 };
    const lockedInPlan = new Set<string>();
    // Field report 2: rename expression guard (lazy scan, modeled names) and
    // the properties an earlier setExpression removed or replaced.
    const renameGuard: FakeRenameGuardState = { entries: null, names: new Map(), warnings: [] };
    const touchedExpressions = new Set<string>();
    for (const [operationIndex, op] of batch.operations.entries()) {
      try {
        if (op.op === "copyAnimation" || op.op === "copyEffects") {
          if (op.op === "copyAnimation" && switched.size > 0) {
            const sameComp = (item: CopyLayerTarget) =>
              !("compId" in item) || item.compId === comp.id;
            const touched = Array.isArray(op.to) ? [op.from, ...op.to] : null;
            if (
              touched === null ||
              touched.some((item) => {
                if (!sameComp(item)) return false;
                const entry = models.get("ref" in item ? "ref:" + item.ref : "id:" + item.id);
                return entry !== undefined && switched.has(entry.layer);
              })
            )
              reject("VALIDATION_FAILED", "The 3D switch changed earlier in this plan.");
          }
          this.runFakeCopy(op, comp, models, tokens, keyBudgets, effectOpsState, false);
          continue;
        }
        if (op.op === "recolor") {
          this.runFakeRecolor(op, comp, models, recolorChangedIds, false);
          continue;
        }
        if (op.op === "fitFont") {
          if (op.frame * comp.frameDuration >= comp.durationSeconds - 0.0000001)
            reject("INVALID_VALUE", "fitFont frame outside comp duration.");
          if (!this.fonts.includes(op.font)) reject("FONT_MISSING", "Font is not installed.");
          if (op.respace && op.layers.length < 2)
            reject("INVALID_VALUE", "fitFont with respace: true requires at least 2 layers.");
          const time = op.frame * comp.frameDuration;
          for (const item of op.layers) {
            const m = target(item);
            if (m.layer.type !== "text" || !m.layer.text)
              reject("UNSUPPORTED", "fitFont requires text layers.");
            const srcText = m.layer.properties.find(
              (entry) => entry.path.join("/") === TEXT_DOCUMENT_PATH.join("/")
            );
            if (!srcText) reject("PROPERTY_NOT_FOUND", "Source Text is unavailable.");
            if (srcText!.expressionEnabled)
              reject("UNSUPPORTED", "Expression-driven Source Text is not writable.");
            if (m.layer.text.multiStyle)
              reject("UNSUPPORTED", "fitFont refuses text documents with multiple styles.");
            const scale = m.layer.properties.find((entry) => entry.path[1] === "ADBE Scale");
            const rot = m.layer.properties.find((entry) => entry.path[1] === "ADBE Rotate Z");
            const pos = m.layer.properties.find((entry) => entry.path[1] === "ADBE Position");
            if (!scale || !rot || !pos)
              reject("PROPERTY_NOT_FOUND", "Missing 2D transform property.");
            if (scale!.keys.length > 0 || scale!.expressionEnabled)
              reject("UNSUPPORTED", "fitFont refuses keyed or expression-driven Scale.");
            if (rot!.keys.length > 0 || rot!.expressionEnabled)
              reject("UNSUPPORTED", "fitFont refuses keyed or expression-driven Rotation.");
            if (pos!.expressionEnabled)
              reject("UNSUPPORTED", "fitFont refuses expression-driven Position.");
            refuseThreeDPivot(m.layer, "fitFont");
            if (this.compBox(m.layer, comp, time) === null)
              reject("UNSUPPORTED", "fitFont refuses layers without a measurable box.");
          }
          continue;
        }
        if (op.op === "align" || op.op === "distribute") {
          time(op.frame);
          for (const item of op.layers) {
            const m = target(item);
            if (m.parent !== null) reject("UNSUPPORTED", op.op + " refuses parented layers (v1).");
            const pos = m.layer.properties.find((entry) => entry.path[1] === "ADBE Position");
            if (!pos) reject("PROPERTY_NOT_FOUND", "Missing 2D transform property.");
            if (pos!.dimensionsSeparated)
              reject("UNSUPPORTED", op.op + " refuses separated Position dimensions.");
            if (pos!.expressionEnabled)
              reject("UNSUPPORTED", op.op + " refuses expression-driven Position.");
            if (this.layerInkRect(m.layer) === null)
              reject("UNSUPPORTED", op.op + " refuses layers without a measurable box.");
          }
          continue;
        }
        if (op.op === "setCompSettings") {
          // Structural rules (at most one, alone for frameRate/durationFrames)
          // ran in batchProblem; here preflight against the native comp state.
          const cs = BATCH_CONTRACT.compSettings;
          const patch = op.patch;
          const fps = patch.frameRate ?? comp.frameRate;
          const durationFrames =
            patch.durationFrames ?? Math.round(comp.durationSeconds * comp.frameRate);
          if (patch.durationFrames !== undefined && patch.durationFrames / fps > cs.durationSeconds)
            reject(
              "LIMIT_EXCEEDED",
              "setCompSettings duration is limited to " +
                cs.durationSeconds +
                " seconds of frames at the resulting frame rate."
            );
          if (patch.workArea !== undefined && patch.workArea.endFrame > durationFrames)
            reject(
              "INVALID_VALUE",
              "workArea endFrame must be at most the comp duration in frames (" +
                durationFrames +
                ")."
            );
          continue;
        }
        if (op.op === "setLayerSwitches") {
          const id = identity(op.layer);
          const m = models.get(id);
          if (!m?.alive) reject("LAYER_NOT_FOUND", "Target missing or deleted.");
          if (lockedInPlan.has(id))
            reject(
              "LAYER_LOCKED",
              "Setting locked: true must be the last operation on that layer in the plan."
            );
          if (m.layer.locked && op.switches.locked !== false)
            reject("LAYER_LOCKED", "Target is locked.");
          const avOnly = BATCH_CONTRACT.layerSwitches.avOnly as readonly string[];
          if (
            (m.layer.type === "camera" || m.layer.type === "light") &&
            Object.keys(op.switches).some((key) => avOnly.includes(key))
          )
            reject(
              "UNSUPPORTED",
              "motionBlur, collapseTransformation, adjustmentLayer, quality, solo and threeD require an AV layer."
            );
          if (op.switches.threeD !== undefined && op.switches.threeD !== m.layer.threeD) {
            switched.add(m.layer);
            setFakeThreeD(m.layer, op.switches.threeD);
          }
          if (op.switches.collapseTransformation !== undefined && !this.canCollapseLayer(m.layer))
            reject("UNSUPPORTED", "This layer does not support collapseTransformation.");
          if (op.switches.locked === false) m.layer.locked = false;
          if (op.switches.locked === true) {
            m.layer.locked = true;
            lockedInPlan.add(id);
          }
          continue;
        }
        if (op.op === "addMarkers" || op.op === "removeOwnedMarkers") {
          if ("comp" in op.target) editMarkers(op, shadowComp.markers, comp);
          else {
            const holder = models.get(identity(op.target.layer));
            if (!holder?.alive) reject("LAYER_NOT_FOUND", "Target missing or deleted.");
            if (holder.layer.locked) reject("LAYER_LOCKED", "Target is locked.");
            if ((holder.layer.stretch ?? 100) !== 100)
              reject("UNSUPPORTED", "Markers on time-stretched layers are unsupported.");
            editMarkers(op, (holder.layer.markers ??= []), comp);
          }
          continue;
        }
        if (op.op === "precompose") {
          const ids = new Set(op.layers.map(identity));
          op.layers.forEach((entry) => target(entry));
          if (op.moveAttributes === false && ids.size !== 1)
            reject("INVALID_VALUE", "precompose moveAttributes: false accepts exactly one layer.");
          for (const [key, entry] of models)
            if (entry.alive && entry.matte && (ids.has(key) || ids.has(entry.matte)))
              reject("UNSUPPORTED", "Track matte link.");
          for (const [key, entry] of models)
            if (entry.alive && entry.parent !== null && ids.has(key) !== ids.has(entry.parent))
              reject("UNSUPPORTED", "Crossing parent link.");
          if (op.moveAttributes === false) {
            // The single layer stays and becomes the precomp layer.
            const kept = models.get([...ids][0]!)!;
            kept.layer.type = "precomp";
            models.set("ref:" + op.ref, kept);
            continue;
          }
          for (const key of ids) models.get(key)!.alive = false;
          layerCount += 1 - ids.size;
          const container = newLayer(0, "precomp", [comp.width / 2, comp.height / 2]);
          container.comment = "AEMotionAgent:v1 task=" + batch.taskId;
          models.set("ref:" + op.ref, { layer: container, parent: null, alive: true });
          continue;
        }
        if (op.op === "createComp")
          reject("VALIDATION_FAILED", "Comp batches cannot create comps.");
        if (
          op.op === "createFolder" ||
          op.op === "moveItems" ||
          op.op === "renameItem" ||
          op.op === "importFile" ||
          op.op === "copyLayers" ||
          op.op === "duplicateComp" ||
          op.op === "replaceFootage"
        )
          reject(
            "VALIDATION_FAILED",
            op.op === "importFile" ||
              op.op === "replaceFootage" ||
              op.op === "copyLayers" ||
              op.op === "duplicateComp"
              ? op.op + " requires a project-targeted plan ({project: true, expectRevision})."
              : "Project housekeeping operations require a project-targeted plan ({project: true, expectRevision})."
          );
        if (op.op === "ownerAction") {
          if (!this.ownerActionHandlers.has(op.action))
            reject("UNSUPPORTED", `Owner action "${op.action}" has no fake host handler.`);
          for (const entry of op.targets) {
            const card = target(entry).layer;
            if (op.action === "autocarousel.create" && op.params?.mode !== "2D" && !card.threeD) {
              switched.add(card);
              setFakeThreeD(card, true);
            }
          }
          if (++layerCount > LIMITS.inspectLayers)
            reject("LIMIT_EXCEEDED", "Comp layer limit exceeded.");
          if (op.ref !== null) {
            const control = newLayer(0, "shape", [comp.width / 2, comp.height / 2]);
            control.comment = "AEMotionAgent:v1 task=" + batch.taskId;
            models.set("ref:" + op.ref, { layer: control, parent: null, alive: true });
          }
          continue;
        }
        if (
          "ref" in op &&
          op.op !== "duplicate" &&
          op.op !== "addMask" &&
          op.op !== "addTextAnimator" &&
          // D35: convertToShapes has an optional ref handled separately below.
          op.op !== "convertToShapes"
        ) {
          if (
            (op.op === "createNull" || op.op === "createSolid" || op.op === "createAdjustment") &&
            (!Number.isFinite(comp.pixelAspect) ||
              comp.pixelAspect < 0.01 ||
              comp.pixelAspect > 100 ||
              !Number.isFinite(comp.durationSeconds) ||
              comp.durationSeconds < 0.000001 ||
              comp.durationSeconds > 10800)
          )
            reject("INVALID_VALUE", "Invalid native source timing or pixel aspect.");
          if (
            (op.op === "createNull" || op.op === "createSolid" || op.op === "createAdjustment") &&
            this.items.size + this.comps.size > BATCH_CONTRACT.limits.sourceInventory
          )
            reject("LIMIT_EXCEEDED", "Project source inventory exceeds the creation limit.");
          if (++layerCount > LIMITS.inspectLayers)
            reject("LIMIT_EXCEEDED", "Comp layer limit exceeded.");
          // Fake files exist unless named missing.png (native checks File.exists).
          if (op.op === "createImage" && /missing\.png$/i.test(op.file))
            reject("INVALID_VALUE", "The image file does not exist.");
          if (op.op === "placeComp") {
            const sourceComp = this.comps.get(op.comp);
            if (!sourceComp) {
              if (this.items.has(op.comp))
                reject("INVALID_VALUE", "placeComp target item is not a composition.");
              reject("COMP_NOT_FOUND", "The requested source comp does not exist.");
            }
            if (sourceComp!.id === comp.id)
              reject("UNSUPPORTED", "Cannot place a composition inside itself.");
            if (this.compContainsComp(sourceComp!, comp.id))
              reject(
                "UNSUPPORTED",
                "Cannot place a composition that contains the target composition."
              );
            if (op.startFrame * comp.frameDuration >= comp.durationSeconds - 1e-7)
              reject("INVALID_VALUE", "placeComp startFrame must be inside the comp duration.");
            if (op.above !== null) {
              const aboveKey = "ref" in op.above ? "ref:" + op.above.ref : "id:" + op.above.id;
              if (!models.get(aboveKey)?.alive)
                reject(
                  "LAYER_NOT_FOUND",
                  "The above layer is missing or was deleted earlier in the plan."
                );
            }
          }
          if (op.op === "createImage" && op.like !== null) {
            const likeKey = "ref" in op.like ? "ref:" + op.like.ref : "id:" + op.like.id;
            const likeModel = models.get(likeKey);
            if (!likeModel?.alive) reject("LAYER_NOT_FOUND", "Like layer missing or deleted.");
            if (cameraOrLight(likeModel.layer))
              reject("UNSUPPORTED", "createImage like refuses cameras and lights.");
            if (likeModel.layer.timing.inPoint >= likeModel.layer.timing.outPoint)
              reject("UNSUPPORTED", "createImage like refuses reversed or empty timing.");
          }
          if (op.op === "createText" && !this.fonts.includes(op.style.font))
            reject("FONT_MISSING", "Exact font missing.");
          const center: Pair = [comp.width / 2, comp.height / 2];
          const placedSource = op.op === "placeComp" ? this.comps.get(op.comp)! : undefined;
          let placedItemSource: FakeProjectItem | FakeComp | undefined;
          if (op.op === "placeItem") {
            if ("ref" in op.item)
              reject("VALIDATION_FAILED", "Item reference must be created before use.");
            const foundComp = this.comps.get(op.item.id);
            const foundItem = this.items.get(op.item.id);
            if (!foundComp && !foundItem)
              reject("COMP_NOT_FOUND", "The requested project item does not exist.");
            if (foundItem && foundItem.kind === "folder")
              reject(
                "INVALID_VALUE",
                "placeItem item must be footage or a composition, not a folder."
              );
            if (foundComp) {
              if (foundComp.id === comp.id)
                reject("UNSUPPORTED", "Cannot place a composition inside itself.");
              if (this.compContainsComp(foundComp, comp.id))
                reject(
                  "UNSUPPORTED",
                  "Cannot place a composition that contains the target composition."
                );
            }
            if (
              foundItem &&
              foundItem.kind === "footage" &&
              foundItem.hasVideo === false &&
              foundItem.hasAudio === true &&
              op.position !== null
            )
              reject("INVALID_VALUE", "Audio-only items do not have a visual position.");
            if (op.startFrame * comp.frameDuration >= comp.durationSeconds - 1e-7)
              reject("INVALID_VALUE", "placeItem startFrame must be inside the comp duration.");
            if (op.above !== null) {
              const aboveModel = models.get(identity(op.above));
              if (!aboveModel?.alive)
                reject("LAYER_NOT_FOUND", "The above layer is missing or was deleted earlier.");
            }
            placedItemSource = foundComp ?? foundItem;
          }
          if (op.op === "createCamera" || op.op === "createLight") {
            // Model the created camera/light like execute does (spatial
            // transforms plus option defaults), so later operations in this
            // batch see the same state.
            const width = comp.width,
              height = comp.height,
              center3: [number, number, number] = [width / 2, height / 2, 0];
            let camLight: FakeLayer;
            if (op.op === "createCamera") {
              const zoom = op.zoom ?? (width * 50) / 36,
                position = op.position ?? [width / 2, height / 2, -zoom],
                pointOfInterest = op.pointOfInterest ?? center3;
              camLight = newLayer(0, "camera", [0, 0], comp.durationSeconds);
              camLight.properties = [
                ...cameraLightProperties(position, pointOfInterest),
                ...fakeOptionProperties("camera", {
                  "ADBE Camera Zoom": zoom,
                  "ADBE Camera Depth of Field": 0,
                  "ADBE Camera Focus Distance": zoom,
                  "ADBE Camera Aperture": 0,
                  "ADBE Camera Blur Level": 100,
                  "ADBE Iris Shape": 1,
                  "ADBE Iris Rotation": 0,
                  "ADBE Iris Roundness": 0,
                  "ADBE Iris Aspect Ratio": 1,
                  "ADBE Iris Diffraction Fringe": 0,
                  "ADBE Iris Highlight Gain": 0,
                  "ADBE Iris Highlight Threshold": 1,
                  "ADBE Iris Hightlight Saturation": 0
                })
              ];
              camLight.oneNode = op.oneNode === true;
            } else {
              const position = op.position ?? [width / 2, height / 2, (-width * 25) / 36],
                pointOfInterest = op.pointOfInterest ?? center3;
              camLight = newLayer(0, "light", [0, 0], comp.durationSeconds);
              camLight.lightType = op.type;
              camLight.properties = [
                ...cameraLightProperties(
                  op.type === "ambient" ? [0, 0, (-width * 25) / 36] : position,
                  pointOfInterest
                ),
                ...fakeOptionProperties("light", {
                  "ADBE Light Intensity": op.intensity ?? 100,
                  "ADBE Light Color": op.color ?? [1, 1, 1],
                  "ADBE Light Cone Angle": 90,
                  "ADBE Light Cone Feather 2": 50,
                  "ADBE Light Falloff Type": 1,
                  "ADBE Light Falloff Start": 500,
                  "ADBE Light Falloff Distance": 500,
                  "ADBE Casts Shadows": 0,
                  "ADBE Light Shadow Darkness": 100,
                  "ADBE Light Shadow Diffusion": 0
                })
              ];
            }
            camLight.comment = "AEMotionAgent:v1 task=" + batch.taskId;
            models.set("ref:" + op.ref, { layer: camLight, parent: null, alive: true });
            continue;
          }
          const layer = newLayer(
            0,
            op.op === "placeItem" && placedItemSource && !("kind" in placedItemSource)
              ? "precomp"
              : BATCH_CONTRACT.layerTypes[op.op],
            op.op === "createAdjustment"
              ? center
              : (op.op === "createImage" || op.op === "placeComp" || op.op === "placeItem") &&
                  op.position === null
                ? center
                : op.position!,
            placedSource ? placedSource.durationSeconds : comp.durationSeconds
          );
          if (op.op === "placeComp" && placedSource) {
            const startSeconds = op.startFrame * comp.frameDuration;
            layer.sourceId = placedSource.id;
            layer.timing = {
              startTime: startSeconds,
              inPoint: startSeconds,
              outPoint: startSeconds + placedSource.durationSeconds
            };
            layer.properties.find((property) => property.path[1] === "ADBE Anchor Point")!.value = [
              placedSource.width / 2,
              placedSource.height / 2
            ];
          }
          if (op.op === "createAdjustment")
            layer.properties.find((property) => property.path[1] === "ADBE Anchor Point")!.value =
              center;
          if (op.op === "createImage") layer.canSetCollapseTransformation = false;
          if (op.op === "createImage" && op.like !== null)
            setFakeThreeD(
              layer,
              models.get("ref" in op.like ? "ref:" + op.like.ref : "id:" + op.like.id)!.layer.threeD
            );
          if (op.op === "createSolid" || op.op === "createAdjustment")
            layer.canSetCollapseTransformation = true;
          if (op.op === "createNull")
            layer.properties.find((property) => property.path[1] === "ADBE Opacity")!.value = 0;
          if (op.op === "createSolid")
            layer.properties.find((property) => property.path[1] === "ADBE Anchor Point")!.value = [
              op.size[0] / 2,
              op.size[1] / 2
            ];
          layer.comment = "AEMotionAgent:v1 task=" + batch.taskId;
          if (op.op === "createShape") layer.vectors = createdVectors(op);
          models.set("ref:" + op.ref, { layer, parent: null, alive: true });
          continue;
        }
        const model = target(
          op.layer,
          cameraLightEditAllowed(
            op.op,
            op.op === "setExpression"
              ? op.effect === null
                ? (op.property as readonly string[])
                : undefined
              : "path" in op
                ? (op.path as readonly string[])
                : undefined
          )
        );
        if (isEffectOp(op)) {
          if (++effectOpsState.count > BATCH_CONTRACT.limits.effectOperations)
            reject("LIMIT_EXCEEDED", "Too many effect operations in one batch.");
          editEffects(
            model.layer,
            op,
            tokens,
            this.effects,
            (linked) => {
              const entry = models.get(identity(linked));
              if (!entry?.alive) reject("LAYER_NOT_FOUND", "Layer parameter target missing.");
              return entry.layer.id;
            },
            comp.frameDuration,
            this.expressionEnv
          );
          if (op.op === "setEffectKeys") for (const key of op.keys) time(key.frame);
          continue;
        }
        if (op.op === "setShapeExpression") {
          editExpression(model.layer, op, tokens, this.expressionEnv, false);
          continue;
        }
        if (op.op === "setExpression") {
          // Field report 2: an expression removed or replaced here no longer
          // holds its scanned text when a later rename scans expressions.
          const expressionTargetProperty = expressionProperty(model.layer, op, tokens);
          if (op.effect === null) {
            touchedExpressions.add(
              identity(op.layer) + "|" + (op.property as readonly string[]).join("/")
            );
          } else {
            const param = expressionTargetProperty as FakeEffectParam;
            // Index-keyed like the scan (see collectFakeExpressions): a
            // matchName key would mark every same-type effect as touched.
            const effectIndex = (model.layer.effects ?? []).findIndex((entry) =>
              (entry.params ?? []).includes(param)
            );
            touchedExpressions.add(
              identity(op.layer) + "|effect:" + effectIndex + "/" + param.matchName
            );
          }
          editExpression(model.layer, op, tokens, this.expressionEnv, false);
          continue;
        }
        if (
          op.op === "setFill" ||
          op.op === "addFill" ||
          op.op === "setStroke" ||
          op.op === "addStroke"
        ) {
          paintLayer(model.layer, op, time);
          continue;
        }
        if (op.op === "setRoundness") {
          roundnessLayer(model.layer, op);
          continue;
        }
        if (op.op === "setShapeGeometry") {
          shapeGeometryLayer(model.layer, op, time);
          continue;
        }
        if (
          op.op === "setGradient" ||
          op.op === "addGradientFill" ||
          op.op === "addGradientStroke"
        ) {
          gradientLayer(model.layer, op, time);
          continue;
        }
        if (op.op === "setTrimPaths" || op.op === "addTrimPaths") {
          trimLayer(model.layer, op, time);
          continue;
        }
        if (
          op.op === "addShapeModifier" ||
          op.op === "setShapeModifier" ||
          op.op === "removeShapeModifier"
        ) {
          modifierLayer(model.layer, op, time);
          continue;
        }
        if (isMaskOp(op)) {
          editMask(model.layer, op, maskTokens, this.expressionEnv, false, time);
          continue;
        }
        if (op.op === "duplicate") {
          if (++layerCount > LIMITS.inspectLayers)
            reject("LIMIT_EXCEEDED", "Comp layer limit exceeded.");
          const clone = structuredClone(model.layer);
          clone.id = 0;
          clone.comment = "AEMotionAgent:v1 task=" + batch.taskId;
          models.set("ref:" + op.ref, {
            layer: clone,
            parent: model.parent,
            matte: model.matte ?? null,
            alive: true
          });
          continue;
        }
        if (op.op === "convertToShapes") {
          // D35: text or vector footage only; the created layer is a shape
          // layer whose contents the fake does not model.
          if (++layerCount > LIMITS.inspectLayers)
            reject("LIMIT_EXCEEDED", "Comp layer limit exceeded.");
          if (model.layer.type !== "text" && !isVectorFootage(this, model.layer))
            reject(
              "UNSUPPORTED",
              "convertToShapes needs a text layer or a vector footage (AI/EPS/PDF/SVG) layer."
            );
          if (op.ref !== null) {
            const shape = newLayer(0, "shape", [comp.width / 2, comp.height / 2]);
            shape.comment = "AEMotionAgent:v1 task=" + batch.taskId;
            setFakeThreeD(shape, model.layer.threeD);
            models.set("ref:" + op.ref, { layer: shape, parent: null, alive: true });
          }
          continue;
        }
        if (op.op === "setParent") {
          if (op.parent !== null) target(op.parent, true);
          const visited = new Set([identity(op.layer)]);
          let ancestor = op.parent === null ? null : identity(op.parent);
          while (ancestor !== null) {
            if (visited.has(ancestor)) reject("INVALID_VALUE", "Parent cycle.");
            visited.add(ancestor);
            const entry = models.get(ancestor);
            if (!entry?.alive) reject("LAYER_NOT_FOUND", "Missing parent.");
            ancestor = entry.parent;
          }
          model.parent = op.parent === null ? null : identity(op.parent);
          continue;
        }
        if (op.op === "centerAnchor") {
          if (op.frame * comp.frameDuration >= comp.durationSeconds - 0.0000001)
            reject("INVALID_VALUE", "centerAnchor frame outside comp duration.");
          const prop = (name: string) =>
            model.layer.properties.find((entry) => entry.path[1] === name);
          const anchor = prop("ADBE Anchor Point");
          const scale = prop("ADBE Scale");
          const rot = prop("ADBE Rotate Z");
          const pos = prop("ADBE Position");
          if (!anchor || !scale || !rot || !pos)
            reject("PROPERTY_NOT_FOUND", "Missing 2D transform property.");
          if (anchor!.keys.length > 0 || anchor!.expressionEnabled)
            reject("UNSUPPORTED", "centerAnchor refuses keyed or expression-driven Anchor Point.");
          if (scale!.keys.length > 0 || scale!.expressionEnabled)
            reject("UNSUPPORTED", "centerAnchor refuses keyed or expression-driven Scale.");
          if (rot!.keys.length > 0 || rot!.expressionEnabled)
            reject("UNSUPPORTED", "centerAnchor refuses keyed or expression-driven Rotation.");
          if (pos!.expressionEnabled)
            reject("UNSUPPORTED", "centerAnchor refuses expression-driven Position.");
          refuseThreeDPivot(model.layer, "centerAnchor");
          continue;
        }
        if (op.op === "delete") {
          if (!ownership.test(model.layer.comment)) reject("UNSUPPORTED", "Not an owned layer.");
          if (
            [...models.values()].some((entry) => entry.alive && entry.parent === identity(op.layer))
          )
            reject("INVALID_VALUE", "Detach children first.");
          if (
            [...models.values()].some((entry) => entry.alive && entry.matte === identity(op.layer))
          )
            reject("INVALID_VALUE", "Remove matte links to this layer first.");
          model.alive = false;
          layerCount--;
          continue;
        }
        if (op.op === "setTiming") {
          retime(model.layer, op.timing, comp.frameDuration);
          continue;
        }
        if (op.op === "offsetKeys" || op.op === "scaleKeyTiming") {
          retimeKeys(model.layer, op, comp.frameDuration);
          continue;
        }
        if (op.op === "setTimeRemap" || op.op === "freezeFrame") {
          if (!canTimeRemap(this, model.layer))
            reject(
              "UNSUPPORTED",
              "Time remapping needs a layer whose source has duration (a precomp or timed footage); solids, stills and adjustment layers cannot be time-remapped."
            );
          if (op.op !== "freezeFrame") for (const key of op.keys ?? []) time(key.frame);
          editTimeRemap(model.layer, op, comp.frameDuration);
          continue;
        }
        if (op.op === "setTimeStretch") {
          if (Math.abs(op.percent) >= 0.0000001) editTimeStretch(model.layer, op.percent);
          continue;
        }
        if (op.op === "rename") {
          checkFakeRename(
            this,
            renameGuard,
            touchedExpressions,
            models,
            op,
            operationIndex,
            model,
            comp
          );
          continue;
        }
        if (
          op.op === "setBlendMode" ||
          op.op === "setLayerEnabled" ||
          op.op === "setGuideLayer" ||
          op.op === "setLayerStyle"
        )
          continue;
        if (op.op === "setTrackMatte") {
          let link = op.matte === null ? null : identity(op.matte);
          if (op.matte !== null) target(op.matte);
          for (let depth = 0; link !== null; depth++) {
            if (link === identity(op.layer) || depth > LIMITS.inspectLayers)
              reject("INVALID_VALUE", "Matte cycle.");
            link = models.get(link)?.matte ?? null;
          }
          model.matte = op.matte === null ? null : identity(op.matte);
          continue;
        }
        if (op.op === "setOrder") {
          if (op.index > layerCount) reject("INVALID_VALUE", "Index outside live layer stack.");
          continue;
        }
        if (
          op.op === "setText" ||
          op.op === "setTextStyle" ||
          op.op === "setTextKeys" ||
          op.op === "setTextRangeStyle"
        ) {
          if (model.layer.type !== "text") reject("UNSUPPORTED", "Not a text layer.");
          const source = model.layer.properties.find(
            (property) => property.path.join("/") === TEXT_DOCUMENT_PATH.join("/")
          );
          if (!source) reject("PROPERTY_NOT_FOUND", "Missing Source Text.");
          if (source.expressionEnabled) reject("UNSUPPORTED", "Expression-driven text.");
          if (op.op !== "setTextKeys" && source.keys.length)
            reject("INVALID_VALUE", "Keyed Source Text.");
          if (typeof source.value !== "string")
            reject("INVALID_VALUE", "Invalid Source Text value.");
          if (op.op === "setText") source.value = op.text;
          else if (op.op === "setTextKeys") {
            for (const key of op.keys) time(key.frame);
            source.keys = op.keys.map((key) => ({
              time: key.frame * comp.frameDuration,
              value: key.text,
              key: { frame: key.frame, value: key.text, interpolation: "hold" }
            }));
            source.value = op.keys[op.keys.length - 1]!.text;
            model.layer.text!.keys = op.keys.map((key) => ({ frame: key.frame, text: key.text }));
          } else if (op.style.font !== undefined && !this.fonts.includes(op.style.font))
            reject("FONT_MISSING", "Exact font missing.");
          continue;
        }
        // Stage 17 item 4 (D27): layer-level transform control.
        if (op.op === "setSeparateDimensions") {
          const pos = model.layer.properties.find((p) => p.path[1] === "ADBE Position");
          if (!pos) reject("PROPERTY_NOT_FOUND", "Missing Position.");
          if (pos.expressionEnabled) reject("UNSUPPORTED", "Expression-driven Position.");
          if (pos.rovingKeys) reject("UNSUPPORTED", "Roving keys.");
          pos.dimensionsSeparated = op.separate;
          if (op.separate) {
            // Native AE migrates the leader's keys onto the X/Y children.
            for (const [axis, name] of (
              ["ADBE Position_0", "ADBE Position_1", "ADBE Position_2"] as const
            ).entries()) {
              if (axis === 2 && !spatialLayer(model.layer)) continue;
              let child = model.layer.properties.find((p) => p.path[1] === name);
              if (!child) {
                child = {
                  path: ["ADBE Transform Group", name],
                  value: Array.isArray(pos.value) ? (pos.value as number[])[axis]! : 0,
                  keys: [],
                  expressionEnabled: pos.expressionEnabled,
                  dimensionsSeparated: false,
                  canVaryOverTime: pos.canVaryOverTime,
                  rovingKeys: false
                };
                model.layer.properties.push(child);
              }
              child.keys = pos.keys.map(
                (key) =>
                  ({
                    time: key.time,
                    value: Array.isArray(key.value) ? (key.value as number[])[axis]! : key.value,
                    key: {
                      ...key.key,
                      value: Array.isArray(key.value) ? (key.value as number[])[axis]! : key.value
                    }
                  }) as FakeProperty["keys"][number]
              );
            }
            pos.keys = [];
          } else {
            // Native AE migrates the X/Y children's keys back onto the leader.
            const px = model.layer.properties.find((p) => p.path[1] === "ADBE Position_0");
            const py = model.layer.properties.find((p) => p.path[1] === "ADBE Position_1");
            const pz = model.layer.properties.find((p) => p.path[1] === "ADBE Position_2");
            const depth = (index: number) =>
              pz ? [(pz.keys[index]?.value as number) ?? (pz.value as number)] : [];
            if (px && py) {
              pos.keys = px.keys.map((key, i) => ({
                time: key.time,
                value: [
                  key.value as number,
                  py.keys[i] ? (py.keys[i].value as number) : 0,
                  ...depth(i)
                ],
                key: {
                  ...key.key,
                  value: [
                    key.value as number,
                    py.keys[i] ? (py.keys[i].value as number) : 0,
                    ...depth(i)
                  ]
                }
              })) as FakeProperty["keys"];
              pos.value = [
                px.value as number,
                py.value as number,
                ...(pz ? [pz.value as number] : [])
              ] as FakeProperty["value"];
            }
            model.layer.properties = model.layer.properties.filter(
              (p) => !/^ADBE Position_[012]$/.test(p.path[1]!)
            );
          }
          continue;
        }
        if (op.op === "setAutoOrient") {
          if (op.mode === "towardCamera" && !model.layer.threeD)
            reject("UNSUPPORTED", "Auto-orient towardCamera needs a 3D layer.");
          model.layer.autoOrient = op.mode;
          continue;
        }
        if (op.op === "replaceSource") {
          const isSolid =
            model.layer.sourceId !== undefined &&
            this.items.get(model.layer.sourceId)?.kind === "footage" &&
            (this.items.get(model.layer.sourceId) as Extract<FakeProjectItem, { kind: "footage" }>)
              .fill !== null;
          if (
            (model.layer.type !== "footage" && model.layer.type !== "precomp") ||
            model.layer.adjustment ||
            isSolid
          )
            reject(
              "UNSUPPORTED",
              "replaceSource requires a footage or precomp layer (not text, shape, null, solid, adjustment, camera or light)."
            );
          const srcComp = this.comps.get(op.item.id);
          const srcItem = this.items.get(op.item.id);
          if (!srcComp && !srcItem)
            reject("COMP_NOT_FOUND", "Project item " + op.item.id + " does not exist.");
          if (srcItem && srcItem.kind === "folder")
            reject(
              "INVALID_VALUE",
              "replaceSource item must be footage or a composition, not a folder."
            );
          if (srcComp) {
            if (srcComp.id === comp.id)
              reject("UNSUPPORTED", "Cannot replace a layer's source with its own composition.");
            if (this.compContainsComp(srcComp, comp.id))
              reject(
                "UNSUPPORTED",
                "Cannot replace a layer's source with a composition that contains this composition."
              );
          }
          continue;
        }
        if (isTextAnimatorOp(op)) {
          editTextAnimator(
            model.layer,
            op,
            animatorTokens,
            this.expressionEnv,
            false,
            (frame) => frame * comp.frameDuration
          );
          continue;
        }
        let property = model.layer.properties.find(
          (property) => property.path.join("/") === op.path.join("/")
        );
        if (threeDOnly(op.path) && !spatialLayer(model.layer))
          reject("UNSUPPORTED", "This property needs a 3D layer.");
        if (
          transformHidden(
            {
              lightType: model.layer.lightType ?? null,
              oneNode: model.layer.type === "camera" ? model.layer.oneNode === true : null
            },
            op.path
          )
        )
          reject("UNSUPPORTED", op.path[1] + " is hidden on this camera or light.");
        // Lens, light and material options: kind, light-type visibility,
        // falloff and static rules, mirroring the core validator.
        const option = optionSpec(op.path);
        if (option !== undefined) {
          const kind =
            model.layer.type === "camera" || model.layer.type === "light" ? model.layer.type : "av";
          if (option.on === "camera" && kind !== "camera")
            reject("UNSUPPORTED", op.path[1] + " is a camera option; target a camera layer.");
          if (option.on === "light" && kind !== "light")
            reject("UNSUPPORTED", op.path[1] + " is a light option; target a light layer.");
          if (option.on === "material") {
            if (kind !== "av") reject("UNSUPPORTED", op.path[1] + " is for 3D AV layers.");
            if (!model.layer.threeD) reject("UNSUPPORTED", "This property needs a 3D layer.");
          }
          if (
            option.on === "light" &&
            "lights" in option &&
            option.lights !== undefined &&
            !(option.lights as readonly string[]).includes(model.layer.lightType ?? "")
          )
            reject(
              "UNSUPPORTED",
              op.path[1] + " is hidden on a " + (model.layer.lightType ?? "this") + " light."
            );
          if ("static" in option && option.static === true)
            if (op.op === "setKeyframes" || op.op === "removeKeyframes" || op.op === "setKeyEase")
              reject("UNSUPPORTED", op.path[1] + " cannot be keyframed; set it statically.");
          if ("hold" in option && option.hold === true) {
            if (op.op === "setKeyframes")
              for (const key of op.keys)
                if (key.interpolation !== "hold")
                  reject("INVALID_VALUE", op.path[1] + ' keeps only hold keys; use "hold".');
            if (op.op === "setKeyEase" && op.ease.interpolation !== "hold")
              reject("INVALID_VALUE", op.path[1] + ' keeps only hold keys; use "hold".');
          }
          if ("needsFalloff" in option && option.needsFalloff === true) {
            if (!falloffOn(op.layer, model.layer))
              reject(
                "INVALID_VALUE",
                op.path[1] + " is hidden while Falloff is None; set lightFalloff above 1 first."
              );
          }
        }
        // D27: the separated X/Y children exist only while Position is separated.
        if (
          /^ADBE Position_[012]$/.test(op.path[1]!) &&
          (!property ||
            !model.layer.properties.find((p) => p.path[1] === "ADBE Position")?.dimensionsSeparated)
        )
          reject("UNSUPPORTED", "Position is not separated on this layer.");
        // Material options inspect only when non-default; an absent one is the
        // default, unkeyed (mirror of the core validator).
        if (!property && option !== undefined && option.on === "material") {
          property = {
            path: [...op.path],
            value: ("default" in option ? option.default : 0) as FakeProperty["value"],
            keys: [],
            expressionEnabled: false,
            dimensionsSeparated: false,
            canVaryOverTime: !("static" in option && option.static === true),
            rovingKeys: false
          };
          model.layer.properties.push(property);
        }
        if (!property) reject("PROPERTY_NOT_FOUND", "Missing property.");
        if (property.expressionEnabled || property.dimensionsSeparated || property.rovingKeys)
          reject("UNSUPPORTED", "Unsafe property.");
        const spec = propertySpec(op.path)!;
        const colorOption = option !== undefined && "color" in option && option.color === true;
        if (colorOption) {
          if (!Array.isArray(property.value) || property.value.length !== 3)
            reject("INVALID_VALUE", "Unexpected native dimensions.");
        } else if (
          spec.dimensions === 1
            ? typeof property.value !== "number"
            : !Array.isArray(property.value) ||
              property.value.length !==
                (spatialLayer(model.layer) && "threeDDimensions" in spec
                  ? spec.threeDDimensions
                  : spec.dimensions)
        )
          reject("INVALID_VALUE", "Unexpected native dimensions.");
        const lengthIssue =
          !colorOption && (op.op === "setProperty" || op.op === "setKeyframes")
            ? valueLengthProblem(
                op.path,
                op.op === "setProperty" ? [op.value] : op.keys.map((key) => key.value),
                op.op === "setProperty"
                  ? []
                  : op.keys.flatMap((key) => [key.inTangent, key.outTangent]),
                spatialLayer(model.layer)
              )
            : undefined;
        if (lengthIssue) reject("INVALID_VALUE", lengthIssue);
        if (op.op !== "setProperty" && !property.canVaryOverTime)
          reject("PROPERTY_NOT_ANIMATABLE", "Static-only property.");
        if (op.op === "setProperty" && property.keys.length)
          reject("INVALID_VALUE", "Remove keys before static assignment.");
        if (op.op === "setKeyframes") {
          // D27: replace removes every existing key before the new keys land.
          if (op.replace === true) property.keys = [];
          for (const key of op.keys) {
            const seconds = time(key.frame);
            const index = property.keys.findIndex(
              (entry) => Math.abs(entry.time - seconds) < 0.0000001
            );
            const entry: FakeProperty["keys"][number] = { time: seconds, value: key.value, key };
            if (index >= 0 && property.keys[index]!.spatialAutoBezier)
              entry.spatialAutoBezier = true;
            // D27: explicit per-key spatial interpolation.
            if (key.spatial !== undefined) {
              entry.spatialAutoBezier = key.spatial === "auto" || key.spatial === "continuous";
              entry.spatialContinuous = key.spatial === "continuous";
              if (key.inTangent) entry.spatialInTangent = [...key.inTangent];
              if (key.outTangent) entry.spatialOutTangent = [...key.outTangent];
            }
            if (index < 0) property.keys.push(entry);
            else property.keys[index] = entry;
            if (property.keys.length > LIMITS.inspectKeys) reject("LIMIT_EXCEEDED", "Key limit.");
          }
        }
        if (op.op === "removeKeyframes")
          for (const frame of op.frames) {
            const seconds = time(frame);
            const index = property.keys.findIndex(
              (entry) => Math.abs(entry.time - seconds) < 0.0000001
            );
            if (index < 0) reject("INVALID_VALUE", "No removal key.");
            property.keys.splice(index, 1);
          }
        // D27: setKeyEase re-eases the targeted existing keys in place.
        if (op.op === "setKeyEase") {
          if (property.keys.length === 0)
            reject("INVALID_VALUE", "The property has no keys to re-ease.");
          const targetTime = (t: number) =>
            op.frames === null || op.frames.some((frame) => Math.abs(time(frame) - t) < 0.0000001);
          if (op.frames !== null)
            for (const frame of op.frames) {
              const seconds = time(frame);
              if (!property.keys.some((entry) => Math.abs(entry.time - seconds) < 0.0000001))
                reject("INVALID_VALUE", "No key exists at a requested setKeyEase frame.");
            }
          for (const entry of property.keys)
            if (targetTime(entry.time))
              entry.key = { ...entry.key, ...op.ease } as FakeProperty["keys"][number]["key"];
        }
        // Same-plan lightFalloff writes update the tracked falloff state, so
        // later falloff option operations see them (the host's falloffState).
        if (option !== undefined && option.path[1] === "ADBE Light Falloff Type") {
          const key = identity(op.layer);
          let on = falloffOn(op.layer, model.layer);
          if (op.op === "setProperty") on = (op.value as number) > 1;
          else if (op.op === "removeKeyframes") on = false;
          else if (op.op === "setKeyframes") {
            if (op.replace === true) on = false;
            for (const keyframe of op.keys) if ((keyframe.value as number) > 1) on = true;
          }
          falloffState.set(key, on);
        }
        if (op.op === "setKeyframes" || op.op === "removeKeyframes" || op.op === "setKeyEase")
          for (const entry of property.keys) {
            const explicitlyWritten =
              (op.op === "setKeyframes" &&
                (op.replace === true ||
                  op.keys.some((key) => Math.abs(time(key.frame) - entry.time) < 0.0000001))) ||
              (op.op === "setKeyEase" &&
                (op.frames === null ||
                  op.frames.some((frame) => Math.abs(time(frame) - entry.time) < 0.0000001)));
            if (
              !explicitlyWritten &&
              (entry.temporalAutoBezier ||
                entry.temporalContinuous ||
                ((spec.path[1] === PROPERTY_ALIASES.position[1] ||
                  spec.path[1] === PROPERTY_ALIASES.anchorPoint[1] ||
                  spec.path[1] === "ADBE Position_0" ||
                  spec.path[1] === "ADBE Position_1") &&
                  entry.spatialAutoBezier))
            )
              reject("UNSUPPORTED", "Cannot preserve unrequested automatic controls.");
            const key = entry.key;
            if (key.interpolation !== "bezier") continue;
            if (
              key.inInterpolation === "bezier" &&
              !property.keys.some((other) => other.time < entry.time - 0.0000001) &&
              key.incoming.some((ease) => ease.speed !== 0)
            )
              reject("INVALID_VALUE", "Incoming speed on a key without an earlier neighbor.");
            if (
              key.outInterpolation === "bezier" &&
              !property.keys.some((other) => other.time > entry.time + 0.0000001) &&
              key.outgoing.some((ease) => ease.speed !== 0)
            )
              reject("INVALID_VALUE", "Outgoing speed on a key without a later neighbor.");
          }
      } catch (error) {
        if (error instanceof MotionAgentError)
          throw new MotionAgentError({ ...error.detail, operationIndex });
        throw error;
      }
    }
    return renameGuard.warnings;
  }
  private resolveFakeCopyNode(
    layer: FakeLayer,
    pathString: string
  ):
    | { kind: "prop"; prop: FakeProperty; path: string }
    | { kind: "fxParam"; param: FakeEffectParam; path: string }
    | { kind: "vecGroup"; nodes: FakeVectorNode[]; path: string }
    | { kind: "vecNode"; node: FakeVectorNode; path: string }
    | { kind: "fxGroup"; effect: FakeEffect; path: string }
    | { kind: "transformGroup"; layer: FakeLayer; path: string } {
    if (pathString === "ADBE Transform Group")
      return { kind: "transformGroup", layer, path: pathString };
    const parts = pathString.split("/");
    if (parts[0] === "ADBE Transform Group" && parts.length === 2) {
      const prop = layer.properties.find((p) => p.path.join("/") === pathString);
      if (!prop) reject("PROPERTY_NOT_FOUND", 'Missing property "' + pathString + '".');
      return { kind: "prop", prop: prop!, path: pathString };
    }
    if (parts[0] === "ADBE Text Properties" && parts.length === 2) {
      const prop = layer.properties.find((p) => p.path.join("/") === pathString);
      if (!prop) reject("PROPERTY_NOT_FOUND", 'Missing property "' + pathString + '".');
      return { kind: "prop", prop: prop!, path: pathString };
    }
    if (parts[0] === "ADBE Effect Parade") {
      if (layer.type === "camera" || layer.type === "light")
        reject("PROPERTY_NOT_FOUND", "Layer cannot hold effects.");
      const fxList = layer.effects ?? [];
      if (parts.length === 1) reject("PROPERTY_NOT_FOUND", "Specify an effect under Parade.");
      const fxSeg = parts[1]!;
      let effect: FakeEffect | undefined;
      if (/^[1-9][0-9]*$/.test(fxSeg)) {
        effect = fxList[parseInt(fxSeg, 10) - 1];
      } else {
        const matches = fxList.filter((e) => e.matchName === fxSeg);
        if (matches.length > 1) reject("INVALID_VALUE", "Ambiguous effect matchName.");
        effect = matches[0];
      }
      if (!effect) reject("PROPERTY_NOT_FOUND", 'Missing effect in "' + pathString + '".');
      if (parts.length === 2) return { kind: "fxGroup", effect: effect!, path: pathString };
      if (parts.length === 3) {
        const param = (effect!.params ?? []).find((p) => p.matchName === parts[2]);
        if (!param) reject("PROPERTY_NOT_FOUND", 'Missing effect param "' + pathString + '".');
        return { kind: "fxParam", param: param!, path: pathString };
      }
      reject("PROPERTY_NOT_FOUND", 'Invalid effect path "' + pathString + '".');
    }
    if (parts[0] === "ADBE Root Vectors Group") {
      if (layer.type !== "shape" || !layer.vectors || layer.vectors === "incomplete")
        reject("PROPERTY_NOT_FOUND", "Target layer has no shape vector contents.");
      if (parts.length === 1) return { kind: "vecGroup", nodes: layer.vectors, path: pathString };
      let curNodes: FakeVectorNode[] | undefined = layer.vectors;
      let curNode: FakeVectorNode | undefined;
      for (let i = 1; i < parts.length; i += 1) {
        const seg = parts[i]!;
        if (curNode && seg === VECTORS.contents) {
          if (!curNode.children) reject("PROPERTY_NOT_FOUND", "Vector item is not a group.");
          curNodes = curNode.children;
          curNode = undefined;
          continue;
        }
        if (curNode && i === parts.length - 1 && curNode.shapeProps?.[seg]) {
          return { kind: "prop", prop: curNode.shapeProps[seg]!, path: pathString };
        }
        if (!curNodes) reject("PROPERTY_NOT_FOUND", 'Missing vector path "' + pathString + '".');
        if (/^[1-9][0-9]*$/.test(seg)) {
          curNode = curNodes![parseInt(seg, 10) - 1];
        } else {
          const matches = curNodes!.filter((n) => n.matchName === seg);
          if (matches.length > 1) reject("INVALID_VALUE", "Ambiguous vector matchName.");
          curNode = matches[0];
        }
        if (!curNode) reject("PROPERTY_NOT_FOUND", 'Missing vector item in "' + pathString + '".');
        curNodes = undefined;
      }
      if (curNodes) return { kind: "vecGroup", nodes: curNodes, path: pathString };
      return { kind: "vecNode", node: curNode!, path: pathString };
    }
    reject("PROPERTY_NOT_FOUND", 'Property path "' + pathString + '" does not exist.');
  }
  private collectFakeCopyLeafs(
    srcLayer: FakeLayer,
    dstLayer: FakeLayer,
    pathString: string
  ): (
    | { kind: "prop"; src: FakeProperty; dst: FakeProperty; path: string }
    | { kind: "fxParam"; src: FakeEffectParam; dst: FakeEffectParam; path: string }
  )[] {
    const threeDSpec = propertySpec(pathString.split("/"));
    if (
      srcLayer.threeD !== dstLayer.threeD &&
      (pathString === "ADBE Transform Group" ||
        (threeDSpec && ("threeDDimensions" in threeDSpec || threeDOnly(threeDSpec.path))))
    )
      reject("UNSUPPORTED", "Copying these transforms between 2D and 3D would lose or reset Z.");
    const sResolved = this.resolveFakeCopyNode(srcLayer, pathString);
    const dResolved = this.resolveFakeCopyNode(dstLayer, pathString);
    if (sResolved.kind !== dResolved.kind)
      reject("PROPERTY_NOT_FOUND", "Source and target property structure differ.");
    if (sResolved.kind === "transformGroup") {
      const out: { kind: "prop"; src: FakeProperty; dst: FakeProperty; path: string }[] = [];
      for (const spec of [
        ...BATCH_CONTRACT.properties,
        ...(srcLayer.threeD ? BATCH_CONTRACT.threeDProperties : [])
      ]) {
        const pName = spec.path.join("/");
        const sP = srcLayer.properties.find((p) => p.path.join("/") === pName);
        const dP = dstLayer.properties.find((p) => p.path.join("/") === pName);
        if (!sP || !dP) reject("PROPERTY_NOT_FOUND", "Missing transform property.");
        if (sP!.dimensionsSeparated !== dP!.dimensionsSeparated)
          reject("UNSUPPORTED", "Separated Position mismatch.");
        out.push({ kind: "prop", src: sP!, dst: dP!, path: pName });
      }
      return out;
    }
    if (sResolved.kind === "prop" && dResolved.kind === "prop")
      return [{ kind: "prop", src: sResolved.prop, dst: dResolved.prop, path: pathString }];
    if (sResolved.kind === "fxParam" && dResolved.kind === "fxParam")
      return [{ kind: "fxParam", src: sResolved.param, dst: dResolved.param, path: pathString }];
    if (sResolved.kind === "fxGroup" && dResolved.kind === "fxGroup") {
      if (
        sResolved.effect.matchName !== dResolved.effect.matchName ||
        !sResolved.effect.params ||
        !dResolved.effect.params
      )
        reject("PROPERTY_NOT_FOUND", "Target effect structure does not match source.");
      return sResolved.effect.params
        .filter((sp) => {
          const catFx = EFFECT_CATALOG.effects.find(
            (e) => e.matchName === sResolved.effect.matchName
          );
          const catP = catFx?.params?.find((cp) => cp.matchName === sp.matchName);
          return catP?.type !== "layer";
        })
        .map((sp) => {
          const dp = dResolved.effect.params!.find((p) => p.matchName === sp.matchName);
          if (!dp) reject("PROPERTY_NOT_FOUND", "Missing target effect parameter.");
          return {
            kind: "fxParam" as const,
            src: sp,
            dst: dp!,
            path: pathString + "/" + sp.matchName
          };
        });
    }
    const walkVecNodes = (
      sNodes: FakeVectorNode[],
      dNodes: FakeVectorNode[],
      curPath: string
    ): { kind: "prop"; src: FakeProperty; dst: FakeProperty; path: string }[] => {
      if (sNodes.length !== dNodes.length)
        reject("PROPERTY_NOT_FOUND", "Target vector structure differs from source.");
      const out: { kind: "prop"; src: FakeProperty; dst: FakeProperty; path: string }[] = [];
      for (let i = 0; i < sNodes.length; i += 1) {
        const sn = sNodes[i]!,
          dn = dNodes[i]!;
        if (sn.matchName !== dn.matchName)
          reject("PROPERTY_NOT_FOUND", "Target vector item matchName differs from source.");
        for (const [k, sp] of Object.entries(sn.shapeProps ?? {})) {
          const dp = dn.shapeProps?.[k];
          if (!dp) reject("PROPERTY_NOT_FOUND", "Target shape lacks property " + k + ".");
          out.push({ kind: "prop", src: sp, dst: dp, path: curPath + "/" + (i + 1) + "/" + k });
        }
        if (sn.children || dn.children) {
          if (!sn.children || !dn.children)
            reject("PROPERTY_NOT_FOUND", "Target vector group nesting differs.");
          out.push(...walkVecNodes(sn.children, dn.children, curPath + "/" + (i + 1)));
        }
      }
      return out;
    };
    if (sResolved.kind === "vecGroup" && dResolved.kind === "vecGroup")
      return walkVecNodes(sResolved.nodes, dResolved.nodes, pathString);
    if (sResolved.kind === "vecNode" && dResolved.kind === "vecNode")
      return walkVecNodes([sResolved.node], [dResolved.node], pathString);
    return [];
  }
  private runFakeCopy(
    op: Extract<BatchOperation, { op: "copyAnimation" | "copyEffects" }>,
    defaultComp: FakeComp | null,
    shadowModels: Map<string, Shadow> | null,
    effectTokens: EffectTokens | null,
    keyBudgets: Map<string, number>,
    effectOpsState: { count: number },
    mutate: boolean
  ): { compId: number; layerId: number; [k: string]: JsonValue }[] {
    const getCompById = (cid: number): FakeComp => {
      const c = this.comps.get(cid);
      if (!c) reject("COMP_NOT_FOUND", "The comp no longer exists.");
      return c!;
    };
    const resolveLayerInComp = (
      target: CopyLayerTarget,
      forWrite: boolean
    ): { comp: FakeComp; layer: FakeLayer } => {
      const comp = "compId" in target ? getCompById(target.compId) : defaultComp;
      if (!comp) reject("COMP_NOT_FOUND", "Missing target comp.");
      if (shadowModels && comp!.id === defaultComp?.id) {
        const key = "ref" in target ? "ref:" + target.ref : "id:" + target.id;
        const entry = shadowModels.get(key);
        if (!entry?.alive) reject("LAYER_NOT_FOUND", "Layer missing or deleted.");
        if (forWrite && entry.layer.locked) reject("LAYER_LOCKED", "Target is locked.");
        if (cameraOrLight(entry.layer))
          reject("UNSUPPORTED", "Copy operations refuse cameras and lights.");
        return { comp: comp!, layer: entry.layer };
      }
      if ("ref" in target) reject("LAYER_NOT_FOUND", "Unknown layer ref.");
      const found = comp!.layers.find((l) => l.id === target.id);
      if (!found) reject("LAYER_NOT_FOUND", "Layer missing from comp " + comp!.id + ".");
      if (forWrite && found!.locked) reject("LAYER_LOCKED", "Target is locked.");
      if (cameraOrLight(found!))
        reject("UNSUPPORTED", "Copy operations refuse cameras and lights.");
      return { comp: comp!, layer: found! };
    };
    const src = resolveLayerInComp(op.from, false);
    const dstList: { comp: FakeComp; layer: FakeLayer }[] = [];
    if (Array.isArray(op.to)) {
      for (const item of op.to) {
        const dst = resolveLayerInComp(item, true);
        if (dst.comp.id === src.comp.id && src.layer.id !== 0 && dst.layer.id === src.layer.id)
          reject("INVALID_VALUE", "Target layer cannot be the source layer itself.");
        dstList.push(dst);
      }
    } else {
      const pattern = op.to.match;
      const hasWildcard = pattern.includes("*");
      for (const cid of op.to.comps) {
        const dstComp = getCompById(cid);
        const layers =
          shadowModels && dstComp.id === defaultComp?.id
            ? [...shadowModels.values()].filter((m) => m.alive).map((m) => m.layer)
            : dstComp.layers;
        const matches = layers.filter(
          (l) =>
            !(dstComp.id === src.comp.id && src.layer.id !== 0 && l.id === src.layer.id) &&
            wildcardMatches(pattern, l.name)
        );
        if (matches.length === 0)
          reject(
            "INVALID_VALUE",
            `Pattern "${pattern}" matched 0 layers in comp "${dstComp.name ?? dstComp.id}" (${dstComp.id}).`
          );
        if (matches.length > 1 && !hasWildcard)
          reject(
            "INVALID_VALUE",
            `Pattern "${pattern}" matched ${matches.length} layers in comp "${dstComp.name ?? dstComp.id}" (${dstComp.id}); * required.`
          );
        for (const m of matches) {
          if (m.locked) reject("LAYER_LOCKED", "Matched target is locked.");
          if (cameraOrLight(m)) reject("UNSUPPORTED", "Copy operations refuse cameras and lights.");
          dstList.push({ comp: dstComp, layer: m });
          if (dstList.length > BATCH_CONTRACT.copyLimits.maxTargets)
            reject("LIMIT_EXCEEDED", "Pattern matched more than 50 target layers.");
        }
      }
    }
    const mapTime = (
      srcTime: number,
      srcStart: number,
      dstStart: number,
      dstComp: FakeComp,
      roving = false
    ): number => {
      const raw = dstStart + (srcTime - srcStart);
      const rawFrame = raw / dstComp.frameDuration;
      const rounded = Math.round(rawFrame);
      if (!roving && Math.abs(rawFrame - rounded) > BATCH_CONTRACT.copyLimits.frameTolerance)
        reject(
          "INVALID_VALUE",
          `Copied key lands at frame ${rawFrame.toFixed(3)} in comp ${dstComp.id} (>0.01 frame off).`
        );
      const out = roving ? raw : rounded * dstComp.frameDuration;
      if (!Number.isFinite(out) || Math.abs(out) > BATCH_CONTRACT.timingSeconds)
        reject("INVALID_VALUE", "Copied key time overflow.");
      return out;
    };
    const convertTiming = (t: number, dstComp: FakeComp): number => {
      const rawFrame = t / dstComp.frameDuration;
      const rounded = Math.round(rawFrame);
      if (Math.abs(rawFrame - rounded) > BATCH_CONTRACT.copyLimits.frameTolerance)
        reject("INVALID_VALUE", `Source timing off whole frame in comp ${dstComp.id}.`);
      const out = rounded * dstComp.frameDuration;
      if (!Number.isFinite(out) || Math.abs(out) > BATCH_CONTRACT.timingSeconds)
        reject("INVALID_VALUE", "Copied timing overflow.");
      return out;
    };
    if (op.op === "copyAnimation") {
      const srcSnapshotLayer = structuredClone(src.layer);
      const reports: { compId: number; layerId: number; [k: string]: JsonValue }[] = [];
      const plans: {
        dst: { comp: FakeComp; layer: FakeLayer };
        newTiming: { startTime: number; inPoint: number; outPoint: number } | null;
        leafs: ReturnType<FakeAe["collectFakeCopyLeafs"]>;
        dstStart: number;
      }[] = [];
      for (const dst of dstList) {
        let newTiming: { startTime: number; inPoint: number; outPoint: number } | null = null;
        if (op.timing) {
          newTiming = {
            startTime: convertTiming(srcSnapshotLayer.timing.startTime, dst.comp),
            inPoint: convertTiming(srcSnapshotLayer.timing.inPoint, dst.comp),
            outPoint: convertTiming(srcSnapshotLayer.timing.outPoint, dst.comp)
          };
          if (newTiming.inPoint >= newTiming.outPoint)
            reject("UNSUPPORTED", "Invalid copied timing interval.");
        }
        const dstStart = newTiming ? newTiming.startTime : dst.layer.timing.startTime;
        const allLeafs: ReturnType<FakeAe["collectFakeCopyLeafs"]> = [];
        const seenPaths = new Set<string>();
        for (const p of op.properties) {
          for (const leaf of this.collectFakeCopyLeafs(srcSnapshotLayer, dst.layer, p)) {
            if (seenPaths.has(leaf.path)) continue;
            seenPaths.add(leaf.path);
            if (leaf.dst.expressionEnabled)
              reject("UNSUPPORTED", "Expression-driven target property.");
            const sSample = leaf.src.keys.length > 0 ? leaf.src.keys[0]!.value : leaf.src.value;
            const dSample = leaf.dst.keys.length > 0 ? leaf.dst.keys[0]!.value : leaf.dst.value;
            if (
              Array.isArray(sSample) !== Array.isArray(dSample) ||
              (Array.isArray(sSample) &&
                Array.isArray(dSample) &&
                sSample.length !== dSample.length) ||
              typeof sSample !== typeof dSample
            )
              reject("INVALID_VALUE", 'Value dimensions differ at "' + leaf.path + '".');
            if (leaf.src.keys.length > 0) {
              if ("canVaryOverTime" in leaf.dst && !leaf.dst.canVaryOverTime)
                reject("PROPERTY_NOT_ANIMATABLE", "Target property cannot be animated.");
              const bKey = `${dst.comp.id}:${dst.layer.id}:${leaf.path}`;
              const nextCount = (keyBudgets.get(bKey) ?? 0) + leaf.src.keys.length;
              if (nextCount > BATCH_CONTRACT.limits.keys)
                reject("LIMIT_EXCEEDED", "Too many keys for one property in this batch.");
              keyBudgets.set(bKey, nextCount);
              let prev = -Infinity;
              for (const k of leaf.src.keys) {
                const isRov = "roving" in k && !!k.roving;
                const mapped = mapTime(
                  k.time,
                  srcSnapshotLayer.timing.startTime,
                  dstStart,
                  dst.comp,
                  isRov
                );
                if (mapped <= prev + 1e-7) reject("INVALID_VALUE", "Copied keys collide.");
                prev = mapped;
              }
            }
            allLeafs.push(leaf);
          }
        }
        plans.push({ dst, newTiming, leafs: allLeafs, dstStart });
      }
      if (!mutate && !shadowModels) return [];
      for (const plan of plans) {
        const { dst, newTiming, leafs, dstStart } = plan;
        if (newTiming) dst.layer.timing = { ...newTiming };
        let keyedProperties = 0,
          staticProperties = 0,
          keysCount = 0;
        for (const leaf of leafs) {
          if (leaf.kind === "prop") {
            const sVal =
              leaf.src.expressionEnabled && leaf.src.preExpressionValue !== undefined
                ? leaf.src.preExpressionValue
                : leaf.src.value;
            if (leaf.src.keys.length > 0) {
              leaf.dst.keys = leaf.src.keys.map((k) => {
                const mappedTime = mapTime(
                  k.time,
                  srcSnapshotLayer.timing.startTime,
                  dstStart,
                  dst.comp,
                  !!k.roving
                );
                const cloned = structuredClone(k);
                cloned.time = mappedTime;
                cloned.key = {
                  ...cloned.key,
                  frame: Math.round(mappedTime / dst.comp.frameDuration)
                };
                return cloned;
              });
              leaf.dst.rovingKeys = leaf.src.rovingKeys;
              leaf.dst.value = structuredClone(sVal);
              keyedProperties += 1;
              keysCount += leaf.dst.keys.length;
            } else {
              leaf.dst.keys = [];
              leaf.dst.rovingKeys = false;
              leaf.dst.value = structuredClone(sVal);
              staticProperties += 1;
            }
          } else {
            const sVal =
              leaf.src.expressionEnabled && leaf.src.preExpressionValue !== undefined
                ? leaf.src.preExpressionValue
                : leaf.src.value;
            if (leaf.src.keys.length > 0) {
              leaf.dst.keys = leaf.src.keys.map((k) => ({
                time: mapTime(k.time, srcSnapshotLayer.timing.startTime, dstStart, dst.comp, false),
                value: structuredClone(k.value),
                ease: k.ease
              }));
              leaf.dst.value = structuredClone(sVal);
              keyedProperties += 1;
              keysCount += leaf.dst.keys.length;
            } else {
              leaf.dst.keys = [];
              leaf.dst.value = structuredClone(sVal);
              staticProperties += 1;
            }
          }
        }
        // D15: expression text is copied only when the plan asks, guarded like setExpression.
        let expressionCount = 0;
        if (op.expressions)
          for (const leaf of leafs) {
            if (!leaf.src.expressionEnabled || leaf.src.expression === undefined) continue;
            const problem = expressionTextProblem(leaf.src.expression);
            if (problem) reject("UNSUPPORTED", "The copied expression is refused: " + problem);
            if (this.expressionEnv.engine !== "javascript-1.0")
              reject("UNSUPPORTED", "Expressions need the JavaScript expression engine.");
            leaf.dst.expression = leaf.src.expression;
            leaf.dst.expressionEnabled = true;
            const error = this.expressionEnv.evaluate(leaf.src.expression);
            if (error !== null) {
              leaf.dst.expressionEnabled = false;
              delete leaf.dst.expression;
              reject("INVALID_VALUE", "copyAnimation expression error: " + error.slice(0, 300));
            }
            expressionCount += 1;
          }
        reports.push({
          compId: dst.comp.id,
          layerId: dst.layer.id,
          keyedProperties,
          staticProperties,
          keys: keysCount,
          expressions: expressionCount,
          timing: op.timing
        });
      }
      return reports;
    }
    // copyEffects
    if (src.layer.type === "camera" || src.layer.type === "light")
      reject("UNSUPPORTED", "Source layer cannot hold effects.");
    const srcFxList = structuredClone(src.layer.effects ?? []);
    if (srcFxList.length > BATCH_CONTRACT.limits.inspectEffects)
      reject("LIMIT_EXCEEDED", "Source layer exceeds effect inspection limit.");
    const selectedFx: FakeEffect[] = [];
    if (op.effects === null) {
      if (srcFxList.length === 0) reject("INVALID_VALUE", "Source layer has no effects to copy.");
      selectedFx.push(...srcFxList);
    } else {
      const picked = new Set<number>();
      for (const sel of op.effects) {
        if (typeof sel === "number") {
          const fx = srcFxList[sel - 1];
          if (!fx) reject("PROPERTY_NOT_FOUND", `Source effect index ${sel} does not exist.`);
          if (picked.has(sel - 1)) reject("INVALID_VALUE", "Duplicate source effect selected.");
          picked.add(sel - 1);
          selectedFx.push(fx!);
        } else {
          let count = 0;
          srcFxList.forEach((fx, idx) => {
            if (fx.matchName !== sel) return;
            if (picked.has(idx)) reject("INVALID_VALUE", "Duplicate source effect selected.");
            picked.add(idx);
            selectedFx.push(fx);
            count += 1;
          });
          if (count === 0) reject("PROPERTY_NOT_FOUND", `Source layer has no effect "${sel}".`);
        }
      }
    }
    for (const fx of selectedFx) {
      if (!BATCH_CONTRACT.effects.matchNames.includes(fx.matchName) || !fx.params)
        reject("UNSUPPORTED", `Effect "${fx.matchName}" is outside the supported catalog.`);
      if (!this.effects.has(fx.matchName))
        reject("UNSUPPORTED", `Effect "${fx.matchName}" is not installed.`);
    }
    effectOpsState.count += dstList.length * selectedFx.length;
    if (effectOpsState.count > BATCH_CONTRACT.limits.effectOperations)
      reject("LIMIT_EXCEEDED", "Too many effect operations in one batch.");
    const replaceSet = new Set(selectedFx.map((f) => f.matchName));
    const fxPlans: {
      dst: { comp: FakeComp; layer: FakeLayer };
      clones: FakeEffect[];
      paramCount: number;
      keyCount: number;
    }[] = [];
    for (const dst of dstList) {
      const existing = dst.layer.effects ?? [];
      if (existing.length > BATCH_CONTRACT.limits.inspectEffects)
        reject("LIMIT_EXCEEDED", "Target layer exceeds effect inspection limit.");
      const surviving = op.replace
        ? existing.filter((e) => !replaceSet.has(e.matchName)).length
        : existing.length;
      if (surviving + selectedFx.length > BATCH_CONTRACT.limits.effectsPerLayer)
        reject("LIMIT_EXCEEDED", "Too many effects on target layer after copyEffects.");
      const clones: FakeEffect[] = [];
      let paramCount = 0,
        keyCount = 0;
      for (const [fxIdx, fx] of selectedFx.entries()) {
        const catFx = EFFECT_CATALOG.effects.find((e) => e.matchName === fx.matchName)!;
        const clone: FakeEffect = {
          matchName: fx.matchName,
          name: fx.name,
          enabled: fx.enabled,
          params: []
        };
        for (const sp of fx.params!) {
          const catParam = catFx.params?.find((cp) => cp.matchName === sp.matchName);
          const rawVal =
            sp.expressionEnabled && sp.preExpressionValue !== undefined
              ? sp.preExpressionValue
              : sp.value;
          if (catParam?.type === "layer") {
            let mappedVal: number | null = null;
            if (typeof rawVal === "number") {
              if (rawVal === src.layer.id) {
                mappedVal = dst.layer.id;
              } else {
                const refLayer = src.comp.layers.find((l) => l.id === rawVal);
                if (!refLayer) reject("INVALID_VALUE", "Referenced source layer missing.");
                const candidateLayers =
                  shadowModels && dst.comp.id === defaultComp?.id
                    ? [...shadowModels.values()].filter((m) => m.alive).map((m) => m.layer)
                    : dst.comp.layers;
                const named = candidateLayers.filter((l) => l.name === refLayer!.name);
                if (named.length !== 1)
                  reject(
                    "INVALID_VALUE",
                    `Layer param "${sp.name}" could not uniquely resolve "${refLayer!.name}" in comp ${dst.comp.id}.`
                  );
                mappedVal = named[0]!.id;
              }
            }
            clone.params!.push({
              matchName: sp.matchName,
              name: sp.name,
              value: mappedVal,
              keys: [],
              expressionEnabled: false
            });
            paramCount += 1;
          } else if (op.keys && sp.keys.length > 0) {
            const bKey = `${dst.comp.id}:${dst.layer.id}:fx:${fxIdx}:${sp.matchName}`;
            const nextCount = (keyBudgets.get(bKey) ?? 0) + sp.keys.length;
            if (nextCount > BATCH_CONTRACT.limits.keys)
              reject("LIMIT_EXCEEDED", "Too many keys for one property in this batch.");
            keyBudgets.set(bKey, nextCount);
            let prev = -Infinity;
            const mappedKeys = sp.keys.map((k) => {
              const t = mapTime(
                k.time,
                src.layer.timing.startTime,
                dst.layer.timing.startTime,
                dst.comp,
                false
              );
              if (t <= prev + 1e-7) reject("INVALID_VALUE", "Copied effect keys collide.");
              prev = t;
              return { time: t, value: structuredClone(k.value), ease: k.ease };
            });
            clone.params!.push({
              matchName: sp.matchName,
              name: sp.name,
              value: structuredClone(rawVal),
              keys: mappedKeys,
              expressionEnabled: false
            });
            paramCount += 1;
            keyCount += mappedKeys.length;
          } else {
            clone.params!.push({
              matchName: sp.matchName,
              name: sp.name,
              value: structuredClone(rawVal),
              keys: [],
              expressionEnabled: false
            });
            paramCount += 1;
          }
        }
        clones.push(clone);
      }
      fxPlans.push({ dst, clones, paramCount, keyCount });
    }
    if (!mutate && !shadowModels) return [];
    const reports: { compId: number; layerId: number; [k: string]: JsonValue }[] = [];
    for (const plan of fxPlans) {
      const fxArr = (plan.dst.layer.effects ??= []);
      let removedEffects = 0;
      if (op.replace) {
        for (let idx = fxArr.length - 1; idx >= 0; idx -= 1) {
          if (replaceSet.has(fxArr[idx]!.matchName)) {
            fxArr.splice(idx, 1);
            removedEffects += 1;
          }
        }
      }
      for (const c of plan.clones) {
        const added = structuredClone(c);
        fxArr.push(added);
        if (effectTokens) effectTokens.set(added, "-");
      }
      reports.push({
        compId: plan.dst.comp.id,
        layerId: plan.dst.layer.id,
        effects: plan.clones.length,
        removedEffects,
        params: plan.paramCount,
        keys: plan.keyCount
      });
    }
    return reports;
  }
  private runFakeRecolor(
    op: Extract<BatchOperation, { op: "recolor" }>,
    defaultComp: FakeComp | null,
    models: Map<string, Shadow> | null,
    changed: number[] | null,
    doWrite: boolean
  ): Record<string, JsonValue> {
    const colorMap = new Map(op.map.map((e) => [e.from, e]));
    const rgbToHex = (val: unknown): string | null => {
      if (typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val)) return val.toUpperCase();
      if (!Array.isArray(val) || val.length < 3) return null;
      const [r, g, b] = val as number[];
      if (
        typeof r !== "number" ||
        typeof g !== "number" ||
        typeof b !== "number" ||
        !Number.isFinite(r) ||
        !Number.isFinite(g) ||
        !Number.isFinite(b) ||
        r < -0.002 ||
        r > 1.002 ||
        g < -0.002 ||
        g > 1.002 ||
        b < -0.002 ||
        b > 1.002
      )
        return null;
      const toHex = (n: number) =>
        Math.max(0, Math.min(255, Math.round(n * 255)))
          .toString(16)
          .toUpperCase()
          .padStart(2, "0");
      return "#" + toHex(r) + toHex(g) + toHex(b);
    };
    const skipSet = new Set<number>();
    if (op.skipComps !== null) {
      for (const id of op.skipComps) {
        this.comp(id);
        skipSet.add(id);
      }
    }
    const chosenComps: FakeComp[] = [];
    const chosenCompSet = new Set<number>();
    if (defaultComp !== null) {
      chosenComps.push(defaultComp);
      chosenCompSet.add(defaultComp.id);
    } else if (op.comps !== null) {
      for (const id of op.comps) {
        const c = this.comp(id);
        if (!skipSet.has(c.id)) {
          chosenComps.push(c);
          chosenCompSet.add(c.id);
        }
      }
    } else if (op.layers !== null) {
      for (const t of op.layers) {
        const cid = (t as { compId: number }).compId;
        if (!chosenCompSet.has(cid)) {
          const c = this.comp(cid);
          chosenComps.push(c);
          chosenCompSet.add(c.id);
        }
      }
    } else {
      for (const c of this.comps.values()) {
        if (!skipSet.has(c.id)) {
          chosenComps.push(c);
          chosenCompSet.add(c.id);
        }
      }
    }
    if (chosenComps.length === 0) reject("INVALID_VALUE", "No comps left to recolor.");
    let explicitByComp: Map<number, FakeLayer[]> | null = null;
    let explicitLayerSet: Set<string> | null = null;
    if (op.layers !== null) {
      explicitByComp = new Map();
      explicitLayerSet = new Set();
      for (const target of op.layers) {
        if ("ref" in target) {
          const m = models?.get("ref:" + target.ref);
          if (models && !m?.alive) reject("LAYER_NOT_FOUND", "Target layer deleted.");
          if (m) {
            if (m.layer.locked) reject("LAYER_LOCKED", "Target layer is locked.");
            const cid = defaultComp!.id;
            const list = explicitByComp.get(cid) ?? [];
            list.push(m.layer);
            explicitByComp.set(cid, list);
            explicitLayerSet.add(cid + ":" + m.layer.id);
          }
        } else {
          const cid = "compId" in target ? target.compId : defaultComp!.id;
          const c = this.comp(cid);
          const l = c.layers.find((entry) => entry.id === target.id);
          if (!l) reject("LAYER_NOT_FOUND", "Target layer is missing from comp " + cid + ".");
          if (models && cid === defaultComp?.id && !models.get("id:" + l.id)?.alive)
            reject("LAYER_NOT_FOUND", "Target layer deleted.");
          if (l.locked) reject("LAYER_LOCKED", "Target layer is locked.");
          const list = explicitByComp.get(cid) ?? [];
          list.push(l);
          explicitByComp.set(cid, list);
          explicitLayerSet.add(cid + ":" + l.id);
        }
      }
    }
    const maxWrites = BATCH_CONTRACT.recolorLimits.maxWrites;
    const maxSkipped = BATCH_CONTRACT.recolorLimits.maxSkipped;
    let totalWrites = 0;
    const counts = { shapes: 0, effects: 0, text: 0, layerStyles: 0, solids: 0 };
    const byComp: JsonValue[] = [];
    const skipped: JsonValue[] = [];
    let skippedTruncated = false;
    const handledSolids = new Set<number>();
    const changedByComp = new Map<number, number[]>();
    for (const c of chosenComps) changedByComp.set(c.id, []);
    const recordCompChanged = (compId: number, layerId: number) => {
      const list = changedByComp.get(compId);
      if (list && !list.includes(layerId)) list.push(layerId);
    };
    const recordSkip = (
      compId: number,
      layerId: number,
      category: string,
      property: string | null,
      reason: string
    ) => {
      if (skipped.length >= maxSkipped) {
        skippedTruncated = true;
        return;
      }
      skipped.push({
        compId,
        layerId,
        category,
        ...(property ? { property } : {}),
        reason
      });
    };
    for (const c of chosenComps) {
      const compCounts = { shapes: 0, effects: 0, text: 0, layerStyles: 0, solids: 0 };
      let compWrites = 0;
      const countWrite = (cat: keyof typeof counts, layerObj: FakeLayer) => {
        totalWrites += 1;
        if (totalWrites > maxWrites)
          reject("LIMIT_EXCEEDED", "recolor exceeds the " + maxWrites + "-write limit.");
        counts[cat] += 1;
        compCounts[cat] += 1;
        compWrites += 1;
        // Recorded in both passes so preflight refuses a recolor that would
        // overflow the reply's layer list before anything is written.
        if (changed && !changed.includes(layerObj.id)) changed.push(layerObj.id);
        if (doWrite) recordCompChanged(c.id, layerObj.id);
      };
      const layersList =
        explicitByComp !== null
          ? (explicitByComp.get(c.id) ?? [])
          : c.layers.filter((l) => {
              if (models && defaultComp && c.id === defaultComp.id) {
                const shadow = models.get("id:" + l.id);
                if (shadow && !shadow.alive) return false;
              }
              return true;
            });
      for (const layerObj of layersList) {
        if (layerObj.locked) {
          recordSkip(c.id, layerObj.id, "layer", null, "locked");
          continue;
        }
        // 1. Shapes
        const walkVectors = (nodes: FakeVectorNode[]) => {
          for (const node of nodes) {
            if (node.children) walkVectors(node.children);
            if (
              node.matchName === VECTORS.gradientFill ||
              node.matchName === VECTORS.gradientStroke
            ) {
              recordSkip(c.id, layerObj.id, "shapes", node.matchName, "gradient");
              continue;
            }
            if (
              (node.matchName === VECTORS.fill || node.matchName === VECTORS.stroke) &&
              node.color
            ) {
              const propName =
                node.matchName === VECTORS.fill ? VECTORS.fillColor : VECTORS.strokeColor;
              if (node.color.expressionEnabled) {
                recordSkip(c.id, layerObj.id, "shapes", propName, "expression");
                continue;
              }
              const colorKeys = (node.color as FakePaint & { colorKeys?: { value: number[] }[] })
                .colorKeys;
              if (node.color.keyed && Array.isArray(colorKeys)) {
                for (const key of colorKeys) {
                  const hex = rgbToHex(key.value);
                  if (hex && colorMap.has(hex) && colorMap.get(hex)!.to !== hex) {
                    const entry = colorMap.get(hex)!;
                    countWrite("shapes", layerObj);
                    if (doWrite) key.value = [...entry.rgb];
                  }
                }
              } else {
                const hex = rgbToHex(node.color.value);
                if (hex && colorMap.has(hex) && colorMap.get(hex)!.to !== hex) {
                  const entry = colorMap.get(hex)!;
                  countWrite("shapes", layerObj);
                  if (doWrite) node.color.value = [...entry.rgb];
                }
              }
            }
          }
        };
        if (layerObj.type === "shape" && Array.isArray(layerObj.vectors))
          walkVectors(layerObj.vectors);
        // 2. Text
        if (layerObj.type === "text" && layerObj.text) {
          const srcProp = layerObj.properties.find(
            (p) => p.path.join("/") === TEXT_DOCUMENT_PATH.join("/")
          );
          if (srcProp?.expressionEnabled) {
            recordSkip(c.id, layerObj.id, "text", TEXT_DOCUMENT_PATH[1], "expression");
          } else if (Array.isArray(layerObj.text.keys) && layerObj.text.keys.length > 0) {
            for (const keyDoc of layerObj.text.keys) {
              const fillHex = rgbToHex(keyDoc.fill);
              if (fillHex && colorMap.has(fillHex) && colorMap.get(fillHex)!.to !== fillHex) {
                const entry = colorMap.get(fillHex)!;
                countWrite("text", layerObj);
                if (doWrite) keyDoc.fill = [...entry.rgb];
              }
              if (
                keyDoc.stroke &&
                typeof keyDoc.stroke === "object" &&
                !Array.isArray(keyDoc.stroke)
              ) {
                const strokeHex = rgbToHex((keyDoc.stroke as { color?: unknown }).color);
                if (
                  strokeHex &&
                  colorMap.has(strokeHex) &&
                  colorMap.get(strokeHex)!.to !== strokeHex
                ) {
                  const entry = colorMap.get(strokeHex)!;
                  countWrite("text", layerObj);
                  if (doWrite) (keyDoc.stroke as { color: number[] }).color = [...entry.rgb];
                }
              }
            }
          } else {
            const fillHex = rgbToHex(layerObj.text.fill);
            if (fillHex && colorMap.has(fillHex) && colorMap.get(fillHex)!.to !== fillHex) {
              const entry = colorMap.get(fillHex)!;
              countWrite("text", layerObj);
              if (doWrite) layerObj.text.fill = [...entry.rgb];
            }
            if (layerObj.text.stroke) {
              const strokeHex = rgbToHex(layerObj.text.stroke.color);
              if (
                strokeHex &&
                colorMap.has(strokeHex) &&
                colorMap.get(strokeHex)!.to !== strokeHex
              ) {
                const entry = colorMap.get(strokeHex)!;
                countWrite("text", layerObj);
                if (doWrite) layerObj.text.stroke.color = [...entry.rgb];
              }
            }
          }
        }
        // 3. Effects
        if (layerObj.effects) {
          for (const fx of layerObj.effects) {
            if (!fx.params) continue;
            for (const param of fx.params) {
              const isColor =
                (typeof param.value === "string" && /^#[0-9a-fA-F]{6}$/.test(param.value)) ||
                (param.keys.length > 0 &&
                  typeof param.keys[0]!.value === "string" &&
                  /^#[0-9a-fA-F]{6}$/.test(param.keys[0]!.value));
              if (!isColor) continue;
              if (param.expressionEnabled) {
                recordSkip(
                  c.id,
                  layerObj.id,
                  "effects",
                  fx.matchName + "/" + param.matchName,
                  "expression"
                );
                continue;
              }
              if (param.keys.length > 0) {
                for (const k of param.keys) {
                  const hex = rgbToHex(k.value);
                  if (hex && colorMap.has(hex) && colorMap.get(hex)!.to !== hex) {
                    const entry = colorMap.get(hex)!;
                    countWrite("effects", layerObj);
                    if (doWrite) k.value = entry.to;
                  }
                }
              } else {
                const hex = rgbToHex(param.value);
                if (hex && colorMap.has(hex) && colorMap.get(hex)!.to !== hex) {
                  const entry = colorMap.get(hex)!;
                  countWrite("effects", layerObj);
                  if (doWrite) param.value = entry.to;
                }
              }
            }
          }
        }
        // 4. Layer styles
        if (layerObj.styles) {
          for (const [styleKey, styleVal] of Object.entries(layerObj.styles)) {
            if (!styleVal || styleVal.enabled !== true) continue;
            if (typeof styleVal.color === "string") {
              const hex = rgbToHex(styleVal.color);
              if (hex && colorMap.has(hex) && colorMap.get(hex)!.to !== hex) {
                const entry = colorMap.get(hex)!;
                countWrite("layerStyles", layerObj);
                if (doWrite) styleVal.color = entry.to;
              }
            } else {
              void styleKey;
            }
          }
        }
        // 5. Solids
        if (layerObj.type === "footage" && layerObj.sourceId !== undefined) {
          const item = this.items.get(layerObj.sourceId);
          if (item?.kind === "footage" && item.fill !== null) {
            const hex = rgbToHex(item.fill);
            if (
              hex &&
              colorMap.has(hex) &&
              colorMap.get(hex)!.to !== hex &&
              !handledSolids.has(item.id)
            ) {
              handledSolids.add(item.id);
              let allInside = true;
              let hasLocked = false;
              for (const otherComp of this.comps.values()) {
                for (const otherLayer of otherComp.layers) {
                  if (otherLayer.sourceId === item.id) {
                    if (models && defaultComp && otherComp.id === defaultComp.id) {
                      const shadow = models.get("id:" + otherLayer.id);
                      if (shadow && !shadow.alive) continue;
                    }
                    if (!chosenCompSet.has(otherComp.id)) {
                      allInside = false;
                      continue;
                    }
                    if (otherLayer.locked) hasLocked = true;
                    if (
                      explicitLayerSet !== null &&
                      !explicitLayerSet.has(otherComp.id + ":" + otherLayer.id)
                    )
                      allInside = false;
                  }
                }
              }
              if (hasLocked) {
                recordSkip(c.id, layerObj.id, "solids", item.name, "locked");
              } else if (!allInside) {
                recordSkip(c.id, layerObj.id, "solids", item.name, "sharedOutsideScope");
              } else {
                const entry = colorMap.get(hex)!;
                countWrite("solids", layerObj);
                if (doWrite) item.fill = [...entry.rgb];
                // Recorded in both passes, like the host, so preflight refuses
                // a too-large recolor before anything is written.
                for (const otherComp of this.comps.values()) {
                  for (const otherLayer of otherComp.layers) {
                    if (otherLayer.sourceId === item.id) {
                      if (changed && !changed.includes(otherLayer.id)) changed.push(otherLayer.id);
                      if (doWrite) recordCompChanged(otherComp.id, otherLayer.id);
                    }
                  }
                }
              }
            }
          }
        }
      }
      byComp.push({
        compId: c.id,
        writes: compWrites,
        counts: compCounts,
        changedLayerIds: changedByComp.get(c.id) ?? []
      });
    }
    // The reply's layer lists are capped, so a plan that would change more
    // layers than fit is refused here - in preflight, before any write.
    if (!doWrite && changed && changed.length > LIMITS.inspectLayers)
      reject(
        "LIMIT_EXCEEDED",
        "This plan would change more than " +
          LIMITS.inspectLayers +
          " different layers; a result lists at most " +
          LIMITS.inspectLayers +
          ". Split the work into one plan per comp."
      );
    return {
      totalWrites,
      counts,
      byComp,
      skipped,
      ...(skippedTruncated ? { skippedTruncated: true } : {})
    };
  }
  // Align/distribute (D26): the same alignDeltas/distributeDeltas math as the ES3 host.
  private runFakeLayout(
    op: Extract<BatchOperation, { op: "align" | "distribute" }>,
    comp: FakeComp,
    resolveLayer: (t: LayerTarget) => FakeLayer,
    changed: number[]
  ): void {
    const time = op.frame * comp.frameDuration;
    const layers = op.layers.map(resolveLayer);
    const boxes = layers.map((item) => this.compBox(item, comp, time)!);
    const edges: [number, number] = [0.5, 0.5];
    if (op.op === "align") {
      if (op.x === "left" || op.x === "right") edges[0] = op.x === "left" ? 0 : 1;
      if (op.y === "top" || op.y === "bottom") edges[1] = op.y === "top" ? 0 : 1;
    } else if (op.by !== "centers") edges[op.axis === "x" ? 0 : 1] = 0;
    const deltas =
      op.op === "align"
        ? alignDeltas(boxes, { to: op.to, x: op.x, y: op.y }, comp)
        : distributeDeltas(boxes, op.axis, op.by);
    for (const [index, item] of layers.entries()) {
      if (!changed.includes(item.id)) changed.push(item.id);
      const [dx, dy] = deltas[index]!;
      if (dx === 0 && dy === 0) continue;
      if (item.threeD) this.moveProjected(item, comp, time, dx, dy, edges);
      else shiftFakePosition(item, [dx, dy, 0]);
    }
  }
  private runFakeFitFont(
    op: Extract<BatchOperation, { op: "fitFont" }>,
    comp: FakeComp,
    resolveLayer: (t: LayerTarget) => FakeLayer,
    changed: number[]
  ): Record<string, JsonValue> {
    const time = op.frame * comp.frameDuration;
    const minSize = BATCH_CONTRACT.fitFontLimits.minSize;
    const maxSize = BATCH_CONTRACT.fitFontLimits.maxSize;
    const clampSize = (v: number) => Math.max(minSize, Math.min(maxSize, v));
    const shiftPos = (layer: FakeLayer, dx: number, dy: number) =>
      shiftFakePosition(layer, [dx, dy, 0]);
    const states = op.layers.map((target) => {
      const layer = resolveLayer(target);
      const oldRect = this.layerInkRect(layer)!;
      const oldWorld = { box: this.compBox(layer, comp, time)! };
      const oldSize = layer.text!.size;
      const origKeySizes = (layer.text!.keys ?? []).map((k) => Number(k.size ?? oldSize));
      return {
        layer,
        oldRect,
        oldWorld,
        oldSize,
        origKeySizes,
        newRect: oldRect,
        newSize: oldSize
      };
    });
    const oldGaps: number[] = [];
    if (op.respace) {
      for (let i = 1; i < states.length; i += 1) {
        oldGaps[i] =
          states[i]!.oldWorld.box[0] -
          (states[i - 1]!.oldWorld.box[0] + states[i - 1]!.oldWorld.box[2]);
      }
    }
    const writeScaled = (state: (typeof states)[number], ratio: number | null) => {
      state.layer.text!.font = op.font;
      if (ratio !== null) state.layer.text!.size = clampSize(state.oldSize * ratio);
      if (Array.isArray(state.layer.text!.keys)) {
        for (let k = 0; k < state.layer.text!.keys.length; k += 1) {
          state.layer.text!.keys[k]!.font = op.font;
          if (ratio !== null)
            state.layer.text!.keys[k]!.size = clampSize(state.origKeySizes[k]! * ratio);
        }
      }
    };
    for (const state of states) {
      if (!changed.includes(state.layer.id)) changed.push(state.layer.id);
      if (op.keep === "size") {
        writeScaled(state, null);
      } else {
        writeScaled(state, 1);
        const rect1 = this.layerInkRect(state.layer)!;
        if (state.oldRect.width > 0.001 && rect1.width > 0.001) {
          const ratio1 = state.oldRect.width / rect1.width;
          writeScaled(state, ratio1);
          const rect2 = this.layerInkRect(state.layer)!;
          if (rect2.width > 0.001) {
            const ratio2 = ratio1 * (state.oldRect.width / rect2.width);
            writeScaled(state, ratio2);
          }
        }
      }
      const newRect = this.layerInkRect(state.layer)!;
      const dLocalX =
        newRect.left + newRect.width / 2 - (state.oldRect.left + state.oldRect.width / 2);
      const dLocalY =
        newRect.top + newRect.height / 2 - (state.oldRect.top + state.oldRect.height / 2);
      const offset = this.rotatedOffset(state.layer, -dLocalX, -dLocalY, time);
      if (offset.some((entry) => Math.abs(entry) > 1e-6)) shiftFakePosition(state.layer, offset);
      state.newRect = newRect;
      state.newSize = state.layer.text!.size;
    }
    if (op.respace) {
      const curWorlds = states.map((s) => ({ box: this.compBox(s.layer, comp, time)! }));
      const shifts: number[] = [0];
      for (let i = 1; i < states.length; i += 1) {
        shifts[i] =
          curWorlds[i - 1]!.box[0] +
          curWorlds[i - 1]!.box[2] +
          shifts[i - 1]! +
          oldGaps[i]! -
          curWorlds[i]!.box[0];
      }
      const oldGroupCenter =
        (states[0]!.oldWorld.box[0] +
          (states[states.length - 1]!.oldWorld.box[0] +
            states[states.length - 1]!.oldWorld.box[2])) /
        2;
      const newGroupCenter =
        (curWorlds[0]!.box[0] +
          shifts[0]! +
          (curWorlds[states.length - 1]!.box[0] +
            curWorlds[states.length - 1]!.box[2] +
            shifts[states.length - 1]!)) /
        2;
      const groupOffset = newGroupCenter - oldGroupCenter;
      for (let i = 0; i < states.length; i += 1) {
        const dx = shifts[i]! - groupOffset;
        if (Math.abs(dx) <= 1e-6) continue;
        const l = states[i]!.layer;
        if (l.threeD) {
          this.moveProjected(l, comp, time, dx, 0, [0, 0.5]);
        } else if (l.parentId === null) {
          shiftPos(l, dx, 0);
        } else {
          const parent = comp.layers.find((entry) => entry.id === l.parentId)!;
          const parentMat = this.layerMatrix(parent, comp, time)!;
          const det = parentMat[0] * parentMat[3] - parentMat[1] * parentMat[2];
          if (Math.abs(det) < 1e-9) reject("UNSUPPORTED", "Parent transform is singular.");
          shiftPos(l, (parentMat[3] * dx) / det, (-parentMat[1] * dx) / det);
        }
      }
    }
    return {
      font: op.font,
      keep: op.keep,
      respace: op.respace,
      frame: op.frame,
      layers: states.map((s) => ({
        layerId: s.layer.id,
        oldSize: s.oldSize,
        newSize: s.newSize,
        oldWidth: s.oldRect.width,
        newWidth: s.newRect.width
      }))
    };
  }
  // Project-scoped batches run createComp, copyAnimation, copyEffects and recolor.
  private executeProject(request: Extract<HostRequest, { method: "applyBatch" }>): HostReply {
    const batch = request.params.batch;
    if (!this.projectOpen) reject("NO_PROJECT", "Open a project.");
    if (batch.expectRevision !== this.revision("p"))
      reject("STALE_STATE", "The project changed since inspection.");
    const preflightKeyBudgets = new Map<string, number>();
    const preflightEffectOps = { count: 0 };
    const preflightRecolorChangedIds: number[] = [];
    // Field report 2: rename expression guard (lazy scan, modeled names).
    const renameGuard: FakeRenameGuardState = { entries: null, names: new Map(), warnings: [] };
    const simParent = new Map<string, string>();
    const simFolderRefs = new Set<string>();
    const resolveSimFolder = (
      target: { id: number } | { ref: string } | { root: true }
    ): string => {
      if ("root" in target) return "root";
      if ("ref" in target) {
        if (!simFolderRefs.has(target.ref))
          reject("INVALID_VALUE", "Destination must be a folder, not a comp.");
        return "ref:" + target.ref;
      }
      if (target.id === this.rootFolderId) return "root";
      const item = this.items.get(target.id);
      if (item) {
        if (item.kind !== "folder")
          reject("INVALID_VALUE", "Item " + target.id + " is not a folder.");
        return "id:" + item.id;
      }
      if (this.comps.has(target.id))
        reject("INVALID_VALUE", "Item " + target.id + " is not a folder.");
      reject("COMP_NOT_FOUND", "Folder " + target.id + " does not exist.");
    };
    const simParentOf = (key: string): string => {
      if (simParent.has(key)) return simParent.get(key)!;
      if (key.startsWith("id:")) {
        const id = Number(key.slice(3));
        const item = this.items.get(id);
        if (item) return item.parentId === this.rootFolderId ? "root" : "id:" + item.parentId;
        const c = this.comps.get(id);
        if (c) {
          const p = c.parentId ?? this.rootFolderId;
          return p === this.rootFolderId ? "root" : "id:" + p;
        }
      }
      return "root";
    };
    for (const [operationIndex, op] of batch.operations.entries()) {
      try {
        if (op.op === "createComp") {
          simParent.set("ref:" + op.ref, "root");
        } else if (op.op === "createFolder") {
          const destKey = resolveSimFolder(op.parent);
          simFolderRefs.add(op.ref);
          simParent.set("ref:" + op.ref, destKey);
        } else if (op.op === "moveItems") {
          const destKey = resolveSimFolder(op.to);
          const movedKeys: string[] = [];
          for (const entry of op.items) {
            let itemKey: string;
            let isFolder = false;
            if ("ref" in entry) {
              itemKey = "ref:" + entry.ref;
              isFolder = simFolderRefs.has(entry.ref);
            } else {
              if (entry.id === this.rootFolderId)
                reject("INVALID_VALUE", "Cannot move the root folder.");
              const item = this.items.get(entry.id);
              const c = this.comps.get(entry.id);
              if (!item && !c)
                reject("COMP_NOT_FOUND", "Project item " + entry.id + " does not exist.");
              itemKey = "id:" + entry.id;
              isFolder = item?.kind === "folder";
            }
            if (isFolder) {
              let cursor = destKey;
              let depth = 0;
              while (cursor && cursor !== "root" && depth < 256) {
                if (cursor === itemKey)
                  reject(
                    "INVALID_VALUE",
                    "Cannot move a folder into itself or one of its descendants."
                  );
                cursor = simParentOf(cursor);
                depth += 1;
              }
              if (depth >= 256)
                reject("LIMIT_EXCEEDED", "Folder hierarchy exceeds maximum safe depth.");
            }
            movedKeys.push(itemKey);
          }
          for (const k of movedKeys) simParent.set(k, destKey);
        } else if (op.op === "renameItem") {
          if ("id" in op.item) {
            if (op.item.id === this.rootFolderId)
              reject("INVALID_VALUE", "Cannot rename the root folder.");
            if (!this.items.has(op.item.id) && !this.comps.has(op.item.id))
              reject("COMP_NOT_FOUND", "Project item " + op.item.id + " does not exist.");
            checkFakeRenameItem(
              this,
              renameGuard,
              op,
              operationIndex,
              (this.items.get(op.item.id) ?? this.comps.get(op.item.id))!
            );
          }
        } else if (op.op === "importFile") {
          if (/missing\.[a-z0-9]+$/i.test(op.file))
            reject("INVALID_VALUE", "The import file does not exist.");
          if (/unsupported\.[a-z0-9]+$/i.test(op.file))
            reject("UNSUPPORTED", "After Effects cannot import this file as " + op.as + ".");
          if (op.folder !== null) resolveSimFolder(op.folder);
          simParent.set("ref:" + op.ref, "root");
        } else if (op.op === "placeItem") {
          if (op.comp === null)
            reject(
              "VALIDATION_FAILED",
              "Project-targeted placeItem requires comp as {id} or {ref}."
            );
          let targetComp: FakeComp | undefined;
          if ("id" in op.comp) {
            targetComp = this.comps.get(op.comp.id);
            if (!targetComp) {
              if (this.items.has(op.comp.id))
                reject("INVALID_VALUE", "placeItem comp must be a composition.");
              reject("COMP_NOT_FOUND", "Comp " + op.comp.id + " does not exist.");
            }
            if (op.startFrame * targetComp.frameDuration >= targetComp.durationSeconds - 1e-7)
              reject("INVALID_VALUE", "placeItem startFrame must be inside the comp duration.");
          }
          if ("id" in op.item) {
            const srcComp = this.comps.get(op.item.id);
            const srcItem = this.items.get(op.item.id);
            if (!srcComp && !srcItem)
              reject("COMP_NOT_FOUND", "Project item " + op.item.id + " does not exist.");
            if (srcItem && srcItem.kind === "folder")
              reject(
                "INVALID_VALUE",
                "placeItem item must be footage or a composition, not a folder."
              );
            if (srcComp && targetComp) {
              if (srcComp.id === targetComp.id)
                reject("UNSUPPORTED", "Cannot place a composition inside itself.");
              if (this.compContainsComp(srcComp, targetComp.id))
                reject(
                  "UNSUPPORTED",
                  "Cannot place a composition that contains the target composition."
                );
            }
            if (
              srcItem &&
              srcItem.kind === "footage" &&
              srcItem.hasVideo === false &&
              srcItem.hasAudio === true &&
              op.position !== null
            )
              reject("INVALID_VALUE", "Audio-only items do not have a visual position.");
          }
        } else if (op.op === "replaceFootage") {
          if (/missing\.[a-z0-9]+$/i.test(op.file))
            reject("INVALID_VALUE", "The replacement file does not exist.");
          if ("id" in op.item) {
            const existing = this.items.get(op.item.id);
            if (!existing) {
              if (this.comps.has(op.item.id))
                reject(
                  "UNSUPPORTED",
                  "replaceFootage requires a file-based footage item, not a comp or folder."
                );
              reject("COMP_NOT_FOUND", "Project item " + op.item.id + " does not exist.");
            }
            if (existing.kind !== "footage")
              reject(
                "UNSUPPORTED",
                "replaceFootage requires a file-based footage item, not a comp or folder."
              );
            if (existing.fill !== null)
              reject("UNSUPPORTED", "replaceFootage refuses solid footage items.");
            if (existing.placeholder)
              reject("UNSUPPORTED", "replaceFootage refuses placeholder footage items.");
            // AE 26.5 probe: replace renames an item that still carries its
            // file's name, so the rename expression guard applies.
            const currentName = existing.filePath?.split("\\").pop();
            const newName = op.file.split("\\").pop() ?? "";
            if (
              currentName !== undefined &&
              existing.name === currentName &&
              newName !== currentName
            ) {
              checkFakeRenameItem(
                this,
                renameGuard,
                { item: op.item, name: newName },
                operationIndex,
                existing,
                "Replacing this footage item's file"
              );
            }
          }
        } else if (op.op === "duplicateComp") {
          simParent.set("ref:" + op.ref, simParentOf("id:" + op.comp.id));
          this.compsInside(this.comp(op.comp.id), op.nested);
        } else if (op.op === "copyLayers") {
          const target = "id" in op.comp ? this.comp(op.comp.id) : undefined;
          for (const source of op.layers) {
            const layer = this.comp(source.compId).layers.find((entry) => entry.id === source.id);
            if (!layer) reject("LAYER_NOT_FOUND", "Source layer is missing.");
            const nested =
              layer.sourceId === undefined ? undefined : this.comps.get(layer.sourceId);
            if (nested && target && this.compContainsComp(nested, target.id))
              reject("UNSUPPORTED", "Cannot copy a precomp layer into a comp it contains.");
          }
        } else if (op.op === "copyAnimation" || op.op === "copyEffects") {
          this.runFakeCopy(op, null, null, null, preflightKeyBudgets, preflightEffectOps, false);
        } else if (op.op === "recolor") {
          this.runFakeRecolor(op, null, null, preflightRecolorChangedIds, false);
        } else if (op.op === "createImage") {
          if (/missing\.png$/i.test(op.file))
            reject("INVALID_VALUE", "The image file does not exist.");
          if (op.like === null || !("compId" in op.like))
            reject(
              "VALIDATION_FAILED",
              "Project-targeted createImage requires like as {compId, id}."
            );
          const likeTarget = op.like;
          const targetComp = this.comps.get(likeTarget.compId);
          if (!targetComp) reject("COMP_NOT_FOUND", "Like comp not found.");
          const likeLayer = targetComp.layers.find((entry) => entry.id === likeTarget.id);
          if (!likeLayer) reject("LAYER_NOT_FOUND", "Like layer missing from comp.");
          if (cameraOrLight(likeLayer))
            reject("UNSUPPORTED", "createImage like refuses cameras and lights.");
          if (likeLayer.timing.inPoint >= likeLayer.timing.outPoint)
            reject("UNSUPPORTED", "createImage like refuses reversed or empty timing.");
        } else {
          reject(
            "VALIDATION_FAILED",
            "Project batches contain only createComp, createFolder, moveItems, renameItem, copyAnimation, copyEffects, recolor or createImage (with like)."
          );
        }
      } catch (error) {
        if (error instanceof MotionAgentError)
          throw new MotionAgentError({ ...error.detail, operationIndex });
        throw error;
      }
    }
    const copiedLayers: JsonValue[] = [];
    const duplicatedComps: JsonValue[] = [];
    const compRefs: Record<string, number> = {},
      folderRefs: Record<string, number> = {},
      refs: Record<string, number> = {},
      sourceRefs: Record<string, number> = {},
      folderIds: number[] = [],
      itemIds: number[] = [],
      created: number[] = [],
      changed: number[] = [],
      projectRefIds = new Map<string, number>(),
      copied: {
        operationIndex: number;
        op: string;
        targets: { compId: number; layerId: number; [k: string]: JsonValue }[];
      }[] = [],
      recolored: Record<string, JsonValue>[] = [],
      createdImages: Record<string, JsonValue>[] = [],
      importedItems: Record<string, JsonValue>[] = [],
      replacedFootage: Record<string, JsonValue>[] = [];
    let completed = 0,
      error: AgentError | undefined;
    this.undoGroups++;
    this.undoDepth++;
    try {
      for (const [index, op] of batch.operations.entries()) {
        if (this.failOperation === index)
          throw new MotionAgentError(agentError("HOST_EXCEPTION", "Injected native failure."));
        if (op.op === "createComp") {
          const id = this.nextItemId++;
          this.comps.set(id, {
            id,
            name: op.name,
            comment: "AEMotionAgent:v1 task=" + batch.taskId,
            parentId: this.rootFolderId,
            background: [...op.background],
            width: op.size[0],
            height: op.size[1],
            pixelAspect: op.pixelAspect,
            frameRate: Math.fround(op.frameRate),
            frameDuration: 1 / Math.fround(op.frameRate),
            durationSeconds: op.durationFrames / op.frameRate,
            workAreaStart: 0,
            workAreaDuration: op.durationFrames / op.frameRate,
            motionBlur: false,
            shutterAngle: 180,
            shutterPhase: 0,
            layers: []
          });
          compRefs[op.ref] = id;
          projectRefIds.set(op.ref, id);
          itemIds.push(id);
        } else if (op.op === "createFolder") {
          const id = this.nextItemId++;
          const parentId =
            "root" in op.parent
              ? this.rootFolderId
              : "ref" in op.parent
                ? projectRefIds.get(op.parent.ref)!
                : op.parent.id;
          this.items.set(id, {
            kind: "folder",
            id,
            name: op.name,
            comment: "AEMotionAgent:v1 task=" + batch.taskId,
            parentId
          });
          folderRefs[op.ref] = id;
          projectRefIds.set(op.ref, id);
          itemIds.push(id);
        } else if (op.op === "moveItems") {
          const destId =
            "root" in op.to
              ? this.rootFolderId
              : "ref" in op.to
                ? projectRefIds.get(op.to.ref)!
                : op.to.id;
          for (const entry of op.items) {
            const targetId = "ref" in entry ? projectRefIds.get(entry.ref)! : entry.id;
            const item = this.items.get(targetId);
            if (item) {
              if (item.parentId !== destId) item.parentId = destId;
            } else {
              const targetComp = this.comps.get(targetId);
              if (targetComp && (targetComp.parentId ?? this.rootFolderId) !== destId)
                targetComp.parentId = destId;
            }
          }
        } else if (op.op === "renameItem") {
          const targetId = "ref" in op.item ? projectRefIds.get(op.item.ref)! : op.item.id;
          const item = this.items.get(targetId);
          if (item) item.name = op.name;
          else {
            const targetComp = this.comps.get(targetId);
            if (targetComp) targetComp.name = op.name;
          }
        } else if (op.op === "importFile") {
          let destFolderId: number;
          if (op.folder !== null) {
            destFolderId =
              "root" in op.folder
                ? this.rootFolderId
                : "ref" in op.folder
                  ? projectRefIds.get(op.folder.ref)!
                  : op.folder.id;
          } else {
            let assets = [...this.items.values()].find(
              (entry) =>
                entry.kind === "folder" &&
                entry.name === "Motion MCP Assets" &&
                entry.parentId === this.rootFolderId &&
                entry.comment.includes("AEMotionAgent:v1")
            );
            if (!assets) {
              const fid = this.nextItemId++;
              assets = {
                kind: "folder",
                id: fid,
                name: "Motion MCP Assets",
                parentId: this.rootFolderId,
                comment: "AEMotionAgent:v1 task=" + batch.taskId
              };
              this.items.set(fid, assets);
              itemIds.push(fid);
              folderIds.push(fid);
            }
            destFolderId = assets.id;
          }
          const baseName = op.file.split("\\").pop() || op.ref;
          const ext = importFileExtension(op.file);
          if (op.as === "footage") {
            const id = this.nextItemId++;
            const isAudio = (
              BATCH_CONTRACT.importFile.extensions.audio as readonly string[]
            ).includes(ext);
            const isVideo = (
              BATCH_CONTRACT.importFile.extensions.video as readonly string[]
            ).includes(ext);
            const isVector = (
              BATCH_CONTRACT.importFile.extensions.vector as readonly string[]
            ).includes(ext);
            const footageKind: FootageKind = isAudio
              ? "audio"
              : op.sequence
                ? "sequence"
                : isVideo
                  ? "video"
                  : isVector
                    ? "vector"
                    : "still";
            const fps = isAudio ? 0 : op.sequence ? (op.frameRate ?? 30) : isVideo ? 30 : 0;
            const durFrames = isAudio ? 0 : op.sequence ? 3 : isVideo ? 90 : 0;
            this.items.set(id, {
              kind: "footage",
              id,
              name: baseName,
              comment: "AEMotionAgent:v1 task=" + batch.taskId,
              parentId: destFolderId,
              size: isAudio ? [0, 0] : [1920, 1080],
              fill: null,
              pixelAspect: 1,
              durationSeconds: isAudio ? 2 : fps > 0 ? durFrames / fps : 0,
              footageKind,
              durationFrames: durFrames,
              frameRate: fps,
              hasVideo: !isAudio,
              hasAudio: isAudio || isVideo,
              filePath: op.file
            });
            sourceRefs[op.ref] = id;
            itemIds.push(id);
            projectRefIds.set(op.ref, id);
            importedItems.push({
              operationIndex: index,
              ref: op.ref,
              itemId: id,
              kind: "footage",
              layerCount: null,
              layersFolderId: null,
              folderId: destFolderId
            });
          } else {
            const compId = this.nextItemId++;
            const layersFolderId = this.nextItemId++;
            const auxFootageId = this.nextItemId++;
            const newComp: FakeComp = {
              id: compId,
              name: baseName.replace(/\.[^.]+$/, ""),
              comment: "AEMotionAgent:v1 task=" + batch.taskId,
              parentId: destFolderId,
              width: 1920,
              height: 1080,
              pixelAspect: 1,
              frameRate: 30,
              frameDuration: 1 / 30,
              durationSeconds: 10,
              layers: [newLayer(this.nextId++, "footage", [960, 540], 10)]
            };
            this.comps.set(compId, newComp);
            this.items.set(layersFolderId, {
              kind: "folder",
              id: layersFolderId,
              name: newComp.name + " Layers",
              comment: "AEMotionAgent:v1 task=" + batch.taskId,
              parentId: destFolderId
            });
            this.items.set(auxFootageId, {
              kind: "footage",
              id: auxFootageId,
              name: "Layer 1",
              comment: "AEMotionAgent:v1 task=" + batch.taskId,
              parentId: layersFolderId,
              size: [1920, 1080],
              fill: null,
              pixelAspect: 1,
              durationSeconds: 0,
              footageKind: ext === "ai" ? "vector" : "still",
              durationFrames: 0,
              frameRate: 0,
              hasVideo: true,
              hasAudio: false,
              filePath: op.file
            });
            compRefs[op.ref] = compId;
            itemIds.push(compId, layersFolderId, auxFootageId);
            folderIds.push(layersFolderId);
            projectRefIds.set(op.ref, compId);
            importedItems.push({
              operationIndex: index,
              ref: op.ref,
              itemId: compId,
              kind: "comp",
              layerCount: newComp.layers.length,
              layersFolderId,
              folderId: destFolderId
            });
          }
        } else if (op.op === "placeItem") {
          const targetCompId = "ref" in op.comp! ? projectRefIds.get(op.comp!.ref)! : op.comp!.id;
          const targetComp = this.comps.get(targetCompId)!;
          const srcId = "ref" in op.item ? projectRefIds.get(op.item.ref)! : op.item.id;
          const srcComp = this.comps.get(srcId);
          const srcItem = this.items.get(srcId);
          if (op.startFrame * targetComp.frameDuration >= targetComp.durationSeconds - 1e-7)
            reject("INVALID_VALUE", "placeItem startFrame must be inside the comp duration.");
          const isAudioOnly =
            srcItem !== undefined &&
            srcItem.kind === "footage" &&
            srcItem.hasVideo === false &&
            srcItem.hasAudio === true;
          if (isAudioOnly && op.position !== null)
            reject("INVALID_VALUE", "Audio-only items do not have a visual position.");
          const startSeconds = op.startFrame * targetComp.frameDuration;
          const dur = srcComp
            ? srcComp.durationSeconds
            : srcItem && srcItem.kind === "footage" && srcItem.durationSeconds > 0
              ? srcItem.durationSeconds
              : targetComp.durationSeconds;
          const createdLayer = newLayer(
            this.nextId++,
            srcComp ? "precomp" : "footage",
            op.position !== null
              ? structuredClone(op.position)
              : [targetComp.width / 2, targetComp.height / 2],
            dur
          );
          createdLayer.name = op.name ?? srcComp?.name ?? srcItem?.name ?? op.ref;
          createdLayer.comment = "AEMotionAgent:v1 task=" + batch.taskId;
          createdLayer.sourceId = srcId;
          createdLayer.timing = {
            startTime: startSeconds,
            inPoint: startSeconds,
            outPoint: startSeconds + dur
          };
          created.push(createdLayer.id);
          changed.push(createdLayer.id);
          refs[op.ref] = createdLayer.id;
          targetComp.layers.unshift(createdLayer);
        } else if (op.op === "replaceFootage") {
          const targetId = "ref" in op.item ? projectRefIds.get(op.item.ref)! : op.item.id;
          const existing = this.items.get(targetId);
          if (existing && existing.kind === "footage") {
            const baseName = op.file.split("\\").pop() || existing.name;
            const ext = importFileExtension(op.file);
            // D34 review: refuse a kind change (video <-> audio, still -> video).
            if (
              existing.filePath !== undefined &&
              footageKindChangeRefused(importFileExtension(existing.filePath), ext)
            )
              reject(
                "INVALID_VALUE",
                "replaceFootage cannot change the footage kind (video, audio or still) of the item."
              );
            // AE 26.5 probe: replace renames only an item that still carries
            // its file's name; an item with a custom name keeps it.
            const currentName = existing.filePath?.split("\\").pop();
            if (currentName === undefined || existing.name === currentName)
              existing.name = baseName;
            existing.filePath = op.file;
            const isAudio = (
              BATCH_CONTRACT.importFile.extensions.audio as readonly string[]
            ).includes(ext);
            const isVideo = (
              BATCH_CONTRACT.importFile.extensions.video as readonly string[]
            ).includes(ext);
            const isVector = (
              BATCH_CONTRACT.importFile.extensions.vector as readonly string[]
            ).includes(ext);
            existing.footageKind = isAudio
              ? "audio"
              : op.sequence
                ? "sequence"
                : isVideo
                  ? "video"
                  : isVector
                    ? "vector"
                    : "still";
            existing.hasVideo = !isAudio;
            existing.hasAudio = isAudio || isVideo;
            // D34 review: report the comps using the item (bounded usedIn).
            const usedIn: number[] = [];
            for (const comp of this.comps.values())
              if (comp.layers.some((layer) => layer.sourceId === targetId)) usedIn.push(comp.id);
            replacedFootage.push({
              operationIndex: index,
              itemId: targetId,
              usedIn: usedIn.slice(0, 100)
            });
          }
        } else if (op.op === "duplicateComp") {
          const copies = new Map<number, FakeComp>();
          for (const source of this.compsInside(this.comp(op.comp.id), op.nested)) {
            const copy = structuredClone(source);
            copy.id = this.nextItemId++;
            const names = new Set([...this.comps.values()].map((comp) => comp.name));
            const base = (source.name ?? "Fake comp").replace(/ \d+$/, "");
            let number = 2;
            while (names.has(base + " " + number)) number += 1;
            copy.name = copies.size === 0 && op.name !== null ? op.name : base + " " + number;
            copy.comment = "AEMotionAgent:v1 task=" + batch.taskId;
            const ids = new Map(copy.layers.map((layer) => [layer.id, this.nextId++]));
            for (const layer of copy.layers) {
              layer.id = ids.get(layer.id)!;
              if (layer.parentId !== null) layer.parentId = ids.get(layer.parentId) ?? null;
              if (layer.trackMatte)
                layer.trackMatte = {
                  ...layer.trackMatte,
                  layerId: ids.get(layer.trackMatte.layerId)!
                };
            }
            this.comps.set(copy.id, copy);
            copies.set(source.id, copy);
            itemIds.push(copy.id);
          }
          let relinkedLayers = 0;
          for (const copy of copies.values())
            for (const layer of copy.layers) {
              const inner = copies.get(layer.sourceId ?? 0);
              if (!op.nested || !inner) continue;
              layer.sourceId = inner.id;
              relinkedLayers += 1;
            }
          const top = copies.get(op.comp.id)!;
          compRefs[op.ref] = top.id;
          projectRefIds.set(op.ref, top.id);
          duplicatedComps.push({
            operationIndex: index,
            comps: [...copies].map(([sourceId, copy]) => ({
              sourceId,
              compId: copy.id,
              name: copy.name!
            })),
            relinkedLayers
          });
        } else if (op.op === "copyLayers") {
          const target = this.comps.get(
            "ref" in op.comp ? projectRefIds.get(op.comp.ref)! : op.comp.id
          )!;
          const copies = new Map<number, FakeLayer>();
          const pairs = op.layers.map((source) => {
            const layer = this.comp(source.compId).layers.find((entry) => entry.id === source.id)!;
            const copy = structuredClone(layer);
            copy.id = this.nextId++;
            copy.comment = "AEMotionAgent:v1 task=" + batch.taskId;
            copies.set(layer.id, copy);
            created.push(copy.id);
            changed.push(copy.id);
            return { source, layer, copy };
          });
          for (const { layer, copy } of pairs) {
            copy.parentId = copies.get(layer.parentId ?? 0)?.id ?? null;
            const matte = copies.get(layer.trackMatte?.layerId ?? 0);
            if (matte && layer.trackMatte)
              copy.trackMatte = { ...layer.trackMatte, layerId: matte.id };
            else delete copy.trackMatte;
          }
          target.layers.unshift(...pairs.map((pair) => pair.copy));
          copiedLayers.push({
            operationIndex: index,
            compId: target.id,
            layers: pairs.map(({ source, layer, copy }) => ({
              compId: source.compId,
              sourceId: source.id,
              layerId: copy.id,
              ...(layer.parentId !== null && copy.parentId === null ? { parentDropped: true } : {})
            }))
          });
        } else if (op.op === "copyAnimation" || op.op === "copyEffects") {
          const targets = this.runFakeCopy(op, null, null, null, new Map(), { count: 0 }, true);
          for (const t of targets) if (!changed.includes(t.layerId)) changed.push(t.layerId);
          copied.push({ operationIndex: index, op: op.op, targets });
        } else if (op.op === "recolor") {
          const report = this.runFakeRecolor(op, null, null, changed, true);
          recolored.push({ operationIndex: index, ...report });
        } else if (op.op === "createImage" && op.like !== null && "compId" in op.like) {
          const likeTarget = op.like;
          const targetComp = this.comps.get(likeTarget.compId)!;
          const likeLayer = targetComp.layers.find((entry) => entry.id === likeTarget.id)!;
          const report = this.applyFakeCreateImage(
            targetComp,
            op,
            likeLayer,
            batch.taskId,
            index,
            refs,
            sourceRefs,
            itemIds,
            folderIds,
            created,
            changed
          );
          if (report) createdImages.push(report);
        } else {
          reject("VALIDATION_FAILED", "Invalid project batch operation.");
        }
        completed++;
      }
    } catch (caught) {
      error = {
        ...(caught instanceof MotionAgentError
          ? caught.detail
          : agentError("HOST_EXCEPTION", "Unknown fake host failure.")),
        operationIndex: completed,
        partialChanges: true,
        hint: "Inspect AE; do not replay. One manual Ctrl+Z can revert the undo group."
      };
    } finally {
      this.undoDepth--;
      this.revisionNumber++;
    }
    return {
      hostSessionId: this.hostSessionId,
      result: {
        schemaVersion: 1,
        requestId: request.requestId,
        status: error ? "partial" : "ok",
        data: {
          compId: null,
          completedOperations: completed,
          createdRefs: refs,
          createdSourceRefs: sourceRefs,
          createdItemIds: itemIds,
          createdFolderIds: folderIds,
          createdCompRefs: compRefs,
          createdFolderRefs: folderRefs,
          movedLayerIds: {},
          ...(copiedLayers.length > 0 ? { copiedLayers } : {}),
          ...(duplicatedComps.length > 0 ? { duplicatedComps } : {}),
          ...(copied.length > 0 ? { copied } : {}),
          ...(recolored.length > 0 ? { recolored } : {}),
          ...(createdImages.length > 0 ? { createdImages } : {}),
          ...(importedItems.length > 0 ? { importedItems } : {}),
          ...(replacedFootage.length > 0 ? { replacedFootage } : {})
        },
        createdLayerIds: created,
        changedLayerIds: changed,
        warnings: renameGuard.warnings,
        durationMs: 0,
        revision: this.revision("p"),
        ...(error ? { error } : {})
      }
    };
  }
  // duplicateComp: the comp and, when nested, every comp inside it, each once.
  private compsInside(root: FakeComp, nested: boolean): FakeComp[] {
    const list = [root];
    for (const comp of list) {
      if (!nested) break;
      for (const layer of comp.layers) {
        const inner = this.comps.get(layer.sourceId ?? 0);
        if (inner && !list.includes(inner)) list.push(inner);
      }
    }
    return list;
  }
  private applyFakeCreateImage(
    comp: FakeComp,
    op: Extract<BatchOperation, { op: "createImage" }>,
    likeLayer: FakeLayer | null,
    taskId: string,
    opIndex: number,
    refs: Record<string, number>,
    sourceRefs: Record<string, number>,
    itemIds: number[],
    folderIds: number[],
    created: number[],
    changed: number[]
  ): Record<string, JsonValue> | null {
    if (this.assetsFolderId === undefined) {
      const folderId = this.nextItemId++;
      this.items.set(folderId, {
        kind: "folder",
        id: folderId,
        name: "Motion MCP Assets",
        parentId: 1,
        comment: "AEMotionAgent:v1 task=" + taskId
      });
      this.assetsFolderId = folderId;
      itemIds.push(folderId);
      folderIds.push(folderId);
    }
    const newW = 400,
      newH = 300;
    const sourceId = this.nextItemId++;
    this.items.set(sourceId, {
      kind: "footage",
      id: sourceId,
      name: op.file.split("\\").at(-1)!,
      parentId: this.assetsFolderId,
      comment: "AEMotionAgent:v1 task=" + taskId,
      size: [newW, newH],
      fill: null,
      pixelAspect: 1,
      durationSeconds: 0
    });
    sourceRefs[op.ref] = sourceId;
    itemIds.push(sourceId);
    const createdLayer = newLayer(
      this.nextId++,
      "footage",
      op.position ? structuredClone(op.position) : [comp.width / 2, comp.height / 2],
      comp.durationSeconds
    );
    createdLayer.name = op.name;
    createdLayer.comment = "AEMotionAgent:v1 task=" + taskId;
    createdLayer.sourceId = sourceId;
    createdLayer.properties.find((property) => property.path[1] === "ADBE Anchor Point")!.value = [
      newW / 2,
      newH / 2
    ];
    created.push(createdLayer.id);
    changed.push(createdLayer.id);
    refs[op.ref] = createdLayer.id;
    if (likeLayer === null) {
      if (op.fit[0] > 0) {
        const scale = Math.min(op.fit[0] / newW, op.fit[1] / newH) * 100;
        createdLayer.properties.find((property) => property.path[1] === "ADBE Scale")!.value = [
          scale,
          scale
        ];
      }
      comp.layers.unshift(createdLayer);
      return null;
    }
    const likeIdx = comp.layers.indexOf(likeLayer);
    comp.layers.splice(likeIdx >= 0 ? likeIdx : 0, 0, createdLayer);
    createdLayer.timing = structuredClone(likeLayer.timing);
    createdLayer.parentId = likeLayer.parentId;
    createdLayer.blendMode = likeLayer.blendMode ?? "normal";
    if (likeLayer.trackMatte) createdLayer.trackMatte = { ...likeLayer.trackMatte };
    else delete createdLayer.trackMatte;
    const likeSource =
      likeLayer.sourceId !== undefined ? this.items.get(likeLayer.sourceId) : undefined;
    const likeFootageSize =
      likeLayer.type === "footage" &&
      likeSource !== undefined &&
      likeSource.kind === "footage" &&
      likeSource.fill === null &&
      likeSource.size !== null &&
      likeSource.size[0] > 0 &&
      likeSource.size[1] > 0
        ? likeSource.size
        : null;
    const coverFactor =
      op.fit[0] === 0 && likeFootageSize !== null
        ? Math.max(likeFootageSize[0] / newW, likeFootageSize[1] / newH)
        : null;
    // Mirror of the host: the like layer's anchor is mapped into the new
    // image's pixels whenever the like layer is footage - a centred anchor
    // stays centred, others keep their relative place in the picture. With a
    // fit box the ratio is the fit factor instead of the cover factor.
    let anchorFactor: number | null = null;
    if (likeFootageSize !== null)
      anchorFactor =
        op.fit[0] === 0
          ? 1 / coverFactor!
          : Math.min(newW / likeFootageSize[0], newH / likeFootageSize[1]);
    setFakeThreeD(createdLayer, likeLayer.threeD);
    for (const dstProp of createdLayer.properties) {
      const name = dstProp.path[1]!;
      const srcProp = likeLayer.properties.find((p) => p.path[1] === name);
      if (!srcProp) continue;
      if (name === "ADBE Position" && op.position !== null) {
        dstProp.value = [
          ...op.position,
          ...(likeLayer.threeD ? [(srcProp.value as number[])[2]!] : [])
        ] as FakeProperty["value"];
        dstProp.keys = [];
        continue;
      }
      if (name === "ADBE Scale" && op.fit[0] > 0) {
        const fitScale = Math.min(op.fit[0] / newW, op.fit[1] / newH) * 100;
        dstProp.value = [
          fitScale,
          fitScale,
          ...(likeLayer.threeD ? [100] : [])
        ] as FakeProperty["value"];
        dstProp.keys = [];
        continue;
      }
      dstProp.value = structuredClone(srcProp.value);
      dstProp.keys = structuredClone(srcProp.keys);
      dstProp.dimensionsSeparated = srcProp.dimensionsSeparated;
      dstProp.rovingKeys = srcProp.rovingKeys;
      if (name === "ADBE Scale" && coverFactor !== null) {
        const sv = dstProp.value as [number, number];
        dstProp.value = [
          sv[0] * coverFactor,
          sv[1] * coverFactor,
          ...sv.slice(2)
        ] as FakeProperty["value"];
        for (const k of dstProp.keys) {
          const kv = k.value as [number, number];
          k.value = [kv[0] * coverFactor, kv[1] * coverFactor, ...kv.slice(2)] as typeof k.value;
          k.key.value = [...(k.value as [number, number])];
        }
      } else if (
        name === "ADBE Anchor Point" &&
        anchorFactor !== null &&
        likeFootageSize !== null
      ) {
        const likeCx = likeFootageSize[0] / 2,
          likeCy = likeFootageSize[1] / 2;
        const mapA = (v: [number, number]) =>
          [
            newW / 2 + (v[0] - likeCx) * anchorFactor,
            newH / 2 + (v[1] - likeCy) * anchorFactor,
            ...v.slice(2)
          ] as [number, number];
        dstProp.value = mapA(dstProp.value as [number, number]);
        for (const k of dstProp.keys) {
          k.value = mapA(k.value as [number, number]);
          k.key.value = [...(k.value as [number, number])];
        }
      }
    }
    const scaleProp = createdLayer.properties.find((p) => p.path[1] === "ADBE Scale")!;
    const reportedScale = (
      scaleProp.keys.length > 0 ? scaleProp.keys[0]!.value : scaleProp.value
    ) as [number, number];
    return {
      operationIndex: opIndex,
      ref: op.ref,
      compId: comp.id,
      layerId: createdLayer.id,
      likeLayerId: likeLayer.id,
      scale: [reportedScale[0], reportedScale[1]],
      coverFactor
    };
  }
  private execute(request: Extract<HostRequest, { method: "applyBatch" }>): HostReply {
    const batch = request.params.batch;
    if (batch.compId === null) return this.executeProject(request);
    const comp = this.comp(batch.compId);
    const guardWarnings = this.preflight(batch, comp);
    const refs: Record<string, number> = {},
      compRefs: Record<string, number> = {},
      moved: Record<string, number> = {},
      sourceRefs: Record<string, number> = {},
      itemIds: number[] = [],
      folderIds: number[] = [],
      created: number[] = [],
      changed: number[] = [],
      warnings: string[] = [...guardWarnings],
      ownerActions: {
        operationIndex: number;
        action: string;
        controlLayerId: number;
        createdLayerIds: number[];
        changedLayerIds: number[];
      }[] = [],
      copied: {
        operationIndex: number;
        op: string;
        targets: { compId: number; layerId: number; [k: string]: JsonValue }[];
      }[] = [],
      presets: ({ operationIndex: number } & FakePresetReport)[] = [],
      recolored: Record<string, JsonValue>[] = [],
      fitFonts: Record<string, JsonValue>[] = [],
      createdImages: Record<string, JsonValue>[] = [],
      // Stage 17 item 15 (D35): {operationIndex, createdLayerId, sourceLayerId} per convertToShapes.
      converted: {
        operationIndex: number;
        createdLayerId: number;
        sourceLayerId: number;
      }[] = [];
    let completed = 0;
    const tokens: EffectTokens = new WeakMap();
    tokenEffects(comp.layers, tokens);
    const maskTokens: MaskTokens = new WeakMap();
    tokenMasks(comp.layers, maskTokens);
    const animatorTokens: AnimatorTokens = new WeakMap();
    tokenAnimators(comp.layers, animatorTokens);
    const layer = (target: LayerTarget): FakeLayer => {
      const id = "id" in target ? target.id : refs[target.ref];
      const layer = comp.layers.find((layer) => layer.id === id);
      if (!layer) reject("LAYER_NOT_FOUND", "Target disappeared.");
      return layer;
    };
    // Like AE's project revision: an operation that refuses before its first
    // write leaves the comp as it was, and the batch reports a clean error.
    const before = JSON.stringify(comp);
    this.undoGroups++;
    this.undoDepth++;
    let error: AgentError | undefined;
    try {
      for (const [index, op] of batch.operations.entries()) {
        if (this.failOperation === index)
          throw new MotionAgentError(
            agentError("HOST_EXCEPTION", "Injected native failure.", { operationIndex: index })
          );
        if (op.op === "precompose" && op.moveAttributes === false) {
          // Leave all attributes: the layer becomes the precomp layer of a new
          // comp that holds a plain copy of its source; the layer keeps its ID.
          const kept = layer(op.layers[0]!),
            nestedId = this.nextItemId++;
          this.comps.set(nestedId, {
            ...structuredClone({ ...comp, layers: [] }),
            id: nestedId,
            name: op.name,
            // AE copies the original comp's comment; ownership lines are replaced.
            comment: [
              ...(comp.comment ?? "")
                .split("\n")
                .filter(
                  (line) =>
                    line !== "" &&
                    !/^AEMotionAgent:v1 task=[A-Za-z0-9_-]+( tpl=[A-Za-z0-9_-]+)?\r?$/.test(line)
                ),
              "AEMotionAgent:v1 task=" + batch.taskId
            ].join("\n"),
            layers: [{ ...structuredClone(kept), id: this.nextId++, threeD: false }]
          });
          kept.type = "precomp";
          kept.sourceId = nestedId;
          compRefs[op.ref] = nestedId;
          itemIds.push(nestedId);
          refs[op.ref] = kept.id;
          if (!changed.includes(kept.id)) changed.push(kept.id);
        } else if (op.op === "precompose") {
          const targets = op.layers
            .map(layer)
            .sort((a, b) => comp.layers.indexOf(a) - comp.layers.indexOf(b));
          const at = comp.layers.indexOf(targets[0]!),
            nestedId = this.nextItemId++,
            ids = new Map(targets.map((target) => [target.id, this.nextId++]));
          const inner = targets.map((target) => {
            const copy = structuredClone(target);
            copy.id = ids.get(target.id)!;
            if (copy.parentId !== null) copy.parentId = ids.get(copy.parentId)!;
            moved[String(target.id)] = copy.id;
            if (!changed.includes(target.id)) changed.push(target.id);
            return copy;
          });
          this.comps.set(nestedId, {
            ...structuredClone({ ...comp, layers: [] }),
            id: nestedId,
            name: op.name,
            // AE copies the original comp's comment; ownership lines are replaced.
            comment: [
              ...(comp.comment ?? "")
                .split("\n")
                .filter(
                  (line) =>
                    line !== "" &&
                    !/^AEMotionAgent:v1 task=[A-Za-z0-9_-]+( tpl=[A-Za-z0-9_-]+)?\r?$/.test(line)
                ),
              "AEMotionAgent:v1 task=" + batch.taskId
            ].join("\n"),
            layers: inner
          });
          const container = newLayer(
            this.nextId++,
            "precomp",
            [comp.width / 2, comp.height / 2],
            comp.durationSeconds
          );
          container.properties.find((p) => p.path[1] === "ADBE Anchor Point")!.value = [
            comp.width / 2,
            comp.height / 2
          ];
          container.name = op.name;
          container.comment = "AEMotionAgent:v1 task=" + batch.taskId;
          container.sourceId = nestedId;
          comp.layers = comp.layers.filter((entry) => !ids.has(entry.id));
          comp.layers.splice(at, 0, container);
          compRefs[op.ref] = nestedId;
          itemIds.push(nestedId);
          refs[op.ref] = container.id;
          created.push(container.id);
          changed.push(container.id);
        } else if (op.op === "duplicate") {
          const source = layer(op.layer),
            clone = structuredClone(source);
          clone.id = this.nextId++;
          clone.name = op.name;
          clone.selected = false;
          clone.comment = clone.comment
            .split("\n")
            .filter(
              (line) =>
                !/^AEMotionAgent:v1 task=[A-Za-z0-9_-]+( tpl=[A-Za-z0-9_-]+)?\r?$/.test(line)
            )
            .join("\n");
          if (clone.comment) clone.comment += "\n";
          clone.comment += "AEMotionAgent:v1 task=" + batch.taskId;
          refs[op.ref] = clone.id;
          created.push(clone.id);
          changed.push(clone.id);
          comp.layers.splice(comp.layers.indexOf(source), 0, clone);
        } else if (op.op === "convertToShapes") {
          // D35: AE's command inserts one shape layer directly above the source
          // and turns the source's video switch off; the source stays.
          const source = layer(op.layer);
          if (source.type !== "text" && !isVectorFootage(this, source))
            reject(
              "UNSUPPORTED",
              "convertToShapes needs a text layer or a vector footage (AI/EPS/PDF/SVG) layer."
            );
          const shape = newLayer(this.nextId++, "shape", [comp.width / 2, comp.height / 2]);
          shape.name = source.name + " Outlines";
          shape.comment = "AEMotionAgent:v1 task=" + batch.taskId;
          shape.timing = { ...source.timing };
          setFakeThreeD(shape, source.threeD);
          comp.layers.splice(comp.layers.indexOf(source), 0, shape);
          source.enabled = false;
          created.push(shape.id);
          changed.push(shape.id);
          if (!changed.includes(source.id)) changed.push(source.id);
          if (op.ref !== null) refs[op.ref] = shape.id;
          converted.push({
            operationIndex: index,
            createdLayerId: shape.id,
            sourceLayerId: source.id
          });
        } else if (op.op === "setCompSettings") {
          this.applyFakeCompSettings(comp, op);
        } else if (op.op === "createComp") {
          reject("VALIDATION_FAILED", "Comp batches cannot create comps.");
        } else if (
          op.op === "createFolder" ||
          op.op === "moveItems" ||
          op.op === "renameItem" ||
          op.op === "importFile" ||
          op.op === "copyLayers" ||
          op.op === "duplicateComp" ||
          op.op === "replaceFootage"
        ) {
          reject(
            "VALIDATION_FAILED",
            op.op === "importFile" ||
              op.op === "replaceFootage" ||
              op.op === "copyLayers" ||
              op.op === "duplicateComp"
              ? op.op + " requires a project-targeted plan ({project: true, expectRevision})."
              : "Project housekeeping operations require a project-targeted plan ({project: true, expectRevision})."
          );
        } else if (op.op === "ownerAction") {
          const handler = this.ownerActionHandlers.get(op.action);
          if (!handler)
            reject("UNSUPPORTED", `Owner action "${op.action}" has no fake host handler.`);
          const targets = op.targets.map(layer);
          const outcome = handler({
            comp,
            targets,
            op,
            taskId: batch.taskId,
            allocateLayerId: () => this.nextId++
          });
          const actionCreated: number[] = [];
          const actionChanged: number[] = [];
          const addCreated = (entry: FakeLayer) => {
            if (!comp.layers.includes(entry)) comp.layers.unshift(entry);
            if (!entry.comment.includes("AEMotionAgent:v1")) {
              entry.comment =
                (entry.comment ? entry.comment + "\n" : "") +
                "AEMotionAgent:v1 task=" +
                batch.taskId;
            }
            if (!created.includes(entry.id)) created.push(entry.id);
            if (!changed.includes(entry.id)) changed.push(entry.id);
            if (!actionCreated.includes(entry.id)) actionCreated.push(entry.id);
            if (!actionChanged.includes(entry.id)) actionChanged.push(entry.id);
          };
          addCreated(outcome.controlLayer);
          for (const extra of outcome.createdLayers ?? []) addCreated(extra);
          for (const entry of [...(outcome.changedLayers ?? []), ...targets]) {
            if (!changed.includes(entry.id)) changed.push(entry.id);
            if (!actionChanged.includes(entry.id)) actionChanged.push(entry.id);
          }
          if (op.ref !== null) refs[op.ref] = outcome.controlLayer.id;
          ownerActions.push({
            operationIndex: index,
            action: op.action,
            controlLayerId: outcome.controlLayer.id,
            createdLayerIds: actionCreated,
            changedLayerIds: actionChanged
          });
        } else if (op.op === "addMarkers" || op.op === "removeOwnedMarkers") {
          if ("comp" in op.target) editMarkers(op, (comp.markers ??= []), comp);
          else {
            const holder = layer(op.target.layer);
            if (!changed.includes(holder.id)) changed.push(holder.id);
            editMarkers(op, (holder.markers ??= []), comp);
          }
        } else if (op.op === "copyAnimation" || op.op === "copyEffects") {
          const resolveRefTarget = (t: CopyLayerTarget): CopyLayerTarget =>
            "ref" in t ? { id: refs[t.ref]! } : t;
          const resolvedOp = {
            ...op,
            from: resolveRefTarget(op.from),
            to: Array.isArray(op.to) ? op.to.map(resolveRefTarget) : op.to
          };
          const targets = this.runFakeCopy(
            resolvedOp,
            comp,
            null,
            tokens,
            new Map(),
            { count: 0 },
            true
          );
          for (const t of targets) if (!changed.includes(t.layerId)) changed.push(t.layerId);
          copied.push({ operationIndex: index, op: op.op, targets });
        } else if (op.op === "recolor") {
          const resolveRefTarget = (t: CopyLayerTarget): CopyLayerTarget =>
            "ref" in t ? { id: refs[t.ref]! } : t;
          const resolvedOp = {
            ...op,
            layers: op.layers ? op.layers.map(resolveRefTarget) : null
          };
          const report = this.runFakeRecolor(resolvedOp, comp, null, changed, true);
          recolored.push({ operationIndex: index, ...report });
        } else if (op.op === "align" || op.op === "distribute") {
          this.runFakeLayout(op, comp, layer, changed);
        } else if (op.op === "fitFont") {
          const report = this.runFakeFitFont(op, comp, layer, changed);
          fitFonts.push({ operationIndex: index, ...report });
        } else if (op.op === "placeComp") {
          const sourceComp = this.comps.get(op.comp)!;
          const startSeconds = op.startFrame * comp.frameDuration;
          const createdLayer = newLayer(
            this.nextId++,
            "precomp",
            op.position !== null ? structuredClone(op.position) : [comp.width / 2, comp.height / 2],
            sourceComp.durationSeconds
          );
          createdLayer.name = op.name ?? sourceComp.name ?? op.ref;
          createdLayer.comment = "AEMotionAgent:v1 task=" + batch.taskId;
          createdLayer.sourceId = sourceComp.id;
          createdLayer.timing = {
            startTime: startSeconds,
            inPoint: startSeconds,
            outPoint: startSeconds + sourceComp.durationSeconds
          };
          createdLayer.properties.find(
            (property) => property.path[1] === "ADBE Anchor Point"
          )!.value = [sourceComp.width / 2, sourceComp.height / 2];
          created.push(createdLayer.id);
          changed.push(createdLayer.id);
          refs[op.ref] = createdLayer.id;
          if (op.above !== null) {
            const aboveLayer = layer(op.above);
            const aboveIdx = comp.layers.findIndex((entry) => entry.id === aboveLayer.id);
            if (aboveIdx >= 0) comp.layers.splice(aboveIdx, 0, createdLayer);
            else comp.layers.unshift(createdLayer);
          } else {
            comp.layers.unshift(createdLayer);
          }
        } else if (op.op === "createImage") {
          const likeLayer =
            op.like === null ? null : layer("compId" in op.like ? { id: op.like.id } : op.like);
          const report = this.applyFakeCreateImage(
            comp,
            op,
            likeLayer,
            batch.taskId,
            index,
            refs,
            sourceRefs,
            itemIds,
            folderIds,
            created,
            changed
          );
          if (report) createdImages.push(report);
        } else if (op.op === "placeItem") {
          const srcId = (op.item as { id: number }).id;
          const srcComp = this.comps.get(srcId);
          const srcItem = this.items.get(srcId);
          const startSeconds = op.startFrame * comp.frameDuration;
          const dur = srcComp
            ? srcComp.durationSeconds
            : srcItem && srcItem.kind === "footage" && srcItem.durationSeconds > 0
              ? srcItem.durationSeconds
              : comp.durationSeconds;
          const createdLayer = newLayer(
            this.nextId++,
            srcComp ? "precomp" : "footage",
            op.position !== null ? structuredClone(op.position) : [comp.width / 2, comp.height / 2],
            dur
          );
          createdLayer.name = op.name ?? srcComp?.name ?? srcItem?.name ?? op.ref;
          createdLayer.comment = "AEMotionAgent:v1 task=" + batch.taskId;
          createdLayer.sourceId = srcId;
          createdLayer.timing = {
            startTime: startSeconds,
            inPoint: startSeconds,
            outPoint: startSeconds + dur
          };
          created.push(createdLayer.id);
          changed.push(createdLayer.id);
          refs[op.ref] = createdLayer.id;
          if (op.above !== null) {
            const aboveLayer = layer(op.above);
            const aboveIdx = comp.layers.findIndex((entry) => entry.id === aboveLayer.id);
            if (aboveIdx >= 0) comp.layers.splice(aboveIdx, 0, createdLayer);
            else comp.layers.unshift(createdLayer);
          } else {
            comp.layers.unshift(createdLayer);
          }
        } else if (op.op === "createCamera" || op.op === "createLight") {
          // Mirror of the host's applyCreateCamera/applyCreateLight: AE's own
          // defaults are never assumed; zoom, position, point of interest,
          // intensity and color are written explicitly.
          const width = comp.width,
            height = comp.height,
            center: [number, number, number] = [width / 2, height / 2, 0];
          let createdLayer: FakeLayer;
          if (op.op === "createCamera") {
            const zoom = op.zoom ?? (width * 50) / 36,
              position = op.position ?? [width / 2, height / 2, -zoom],
              pointOfInterest = op.pointOfInterest ?? center;
            createdLayer = newLayer(this.nextId++, "camera", [0, 0], comp.durationSeconds);
            createdLayer.properties = [
              ...cameraLightProperties(position, pointOfInterest),
              ...fakeOptionProperties("camera", {
                "ADBE Camera Zoom": zoom,
                "ADBE Camera Depth of Field": 0,
                "ADBE Camera Focus Distance": zoom,
                "ADBE Camera Aperture": 0,
                "ADBE Camera Blur Level": 100,
                "ADBE Iris Shape": 1,
                "ADBE Iris Rotation": 0,
                "ADBE Iris Roundness": 0,
                "ADBE Iris Aspect Ratio": 1,
                "ADBE Iris Diffraction Fringe": 0,
                "ADBE Iris Highlight Gain": 0,
                "ADBE Iris Highlight Threshold": 1,
                "ADBE Iris Hightlight Saturation": 0
              })
            ];
            createdLayer.oneNode = op.oneNode === true;
            if (op.oneNode === true) createdLayer.autoOrient = "off";
          } else {
            const position = op.position ?? [width / 2, height / 2, (-width * 25) / 36],
              pointOfInterest = op.pointOfInterest ?? center;
            createdLayer = newLayer(this.nextId++, "light", [0, 0], comp.durationSeconds);
            createdLayer.lightType = op.type;
            createdLayer.properties = [
              ...cameraLightProperties(
                op.type === "ambient" ? [0, 0, (-width * 25) / 36] : position,
                pointOfInterest
              ),
              ...fakeOptionProperties("light", {
                "ADBE Light Intensity": op.intensity ?? 100,
                "ADBE Light Color": op.color ?? [1, 1, 1],
                "ADBE Light Cone Angle": 90,
                "ADBE Light Cone Feather 2": 50,
                "ADBE Light Falloff Type": 1,
                "ADBE Light Falloff Start": 500,
                "ADBE Light Falloff Distance": 500,
                "ADBE Casts Shadows": 0,
                "ADBE Light Shadow Darkness": 100,
                "ADBE Light Shadow Diffusion": 0
              })
            ];
          }
          createdLayer.name = op.name ?? op.ref;
          createdLayer.comment = "AEMotionAgent:v1 task=" + batch.taskId;
          created.push(createdLayer.id);
          changed.push(createdLayer.id);
          refs[op.ref] = createdLayer.id;
          comp.layers.unshift(createdLayer);
        } else if ("ref" in op && op.op !== "addMask" && op.op !== "addTextAnimator") {
          const createdLayer = newLayer(
            this.nextId++,
            BATCH_CONTRACT.layerTypes[op.op],
            op.op === "createAdjustment"
              ? [comp.width / 2, comp.height / 2]
              : structuredClone(op.position),
            comp.durationSeconds
          );
          created.push(createdLayer.id);
          changed.push(createdLayer.id);
          refs[op.ref] = createdLayer.id;
          createdLayer.name = op.name;
          createdLayer.comment = "AEMotionAgent:v1 task=" + batch.taskId;
          if (op.op === "createText") {
            createdLayer.text = {
              text: op.text,
              font: op.style.font,
              size: op.style.size,
              fill: [...op.style.fill],
              tracking: op.style.tracking ?? 0,
              justify: op.style.justify ?? "left",
              leading: op.style.leading ?? 0,
              applyStroke: op.style.applyStroke ?? false,
              ...fakeCapsFields({ allCaps: op.style.allCaps, smallCaps: op.style.smallCaps }),
              ...(op.style.baselineShift !== undefined
                ? { baselineShift: op.style.baselineShift }
                : {}),
              ...(op.style.strokeColor !== undefined
                ? {
                    stroke: {
                      color: [...op.style.strokeColor],
                      width: op.style.strokeWidth ?? 2,
                      overFill: op.style.strokeOverFill ?? false
                    }
                  }
                : {}),
              ...(op.box
                ? { boxText: true, boxTextSize: [op.box.width, op.box.height] as Pair }
                : {})
            };
            createdLayer.properties.find(
              (property) => property.path[1] === TEXT_DOCUMENT_PATH[1]
            )!.value = op.text;
          } else if (op.op === "createShape") {
            if (op.shape === "polygon")
              createdLayer.geometry = {
                shape: "polygon",
                points: op.points,
                radius: op.radius,
                fill: [...op.fill]
              };
            else if (op.shape === "star")
              createdLayer.geometry = {
                shape: "star",
                points: op.points,
                outerRadius: op.outerRadius,
                innerRadius: op.innerRadius,
                ...(op.outerRoundness !== undefined ? { outerRoundness: op.outerRoundness } : {}),
                ...(op.innerRoundness !== undefined ? { innerRoundness: op.innerRoundness } : {}),
                ...(op.rotation !== undefined ? { rotation: op.rotation } : {}),
                fill: [...op.fill]
              };
            else if (op.shape === "path")
              createdLayer.geometry =
                "contours" in op
                  ? {
                      shape: "path",
                      contours: structuredClone(op.contours),
                      ...(op.fillRule !== undefined ? { fillRule: op.fillRule } : {}),
                      fill: [...op.fill]
                    }
                  : {
                      shape: "path",
                      geometry: structuredClone(op.geometry),
                      ...(op.fillRule !== undefined ? { fillRule: op.fillRule } : {}),
                      fill: [...op.fill]
                    };
            else
              createdLayer.geometry = { shape: op.shape, size: [...op.size], fill: [...op.fill] };
            createdLayer.vectors = createdVectors(op);
          } else {
            if (this.solidsFolderId === undefined) {
              const folderId = this.nextItemId++;
              this.items.set(folderId, {
                kind: "folder",
                id: folderId,
                name: "Solids",
                parentId: 1,
                comment: "AEMotionAgent:v1 task=" + batch.taskId
              });
              this.solidsFolderId = folderId;
              itemIds.push(folderId);
              folderIds.push(folderId);
            }
            const size: Pair =
              op.op === "createNull"
                ? [100, 100]
                : op.op === "createAdjustment"
                  ? [comp.width, comp.height]
                  : [...op.size];
            const sourceId = this.nextItemId++;
            this.items.set(sourceId, {
              kind: "footage",
              id: sourceId,
              name: op.name,
              parentId: this.solidsFolderId,
              comment: "AEMotionAgent:v1 task=" + batch.taskId,
              size,
              fill:
                op.op === "createNull"
                  ? null
                  : op.op === "createAdjustment"
                    ? [1, 1, 1]
                    : [...op.fill],
              pixelAspect: comp.pixelAspect,
              durationSeconds: 0
            });
            sourceRefs[op.ref] = sourceId;
            itemIds.push(sourceId);
            createdLayer.sourceId = sourceId;
            if (op.op === "createNull")
              createdLayer.properties.find(
                (property) => property.path[1] === "ADBE Opacity"
              )!.value = 0;
            else
              createdLayer.properties.find(
                (property) => property.path[1] === "ADBE Anchor Point"
              )!.value = [size[0] / 2, size[1] / 2];
            if (op.op === "createAdjustment") createdLayer.adjustment = true;
          }
          comp.layers.unshift(createdLayer);
        } else {
          const target = layer(op.layer);
          if (!changed.includes(target.id)) changed.push(target.id);
          if (isEffectOp(op)) {
            const report = editEffects(
              target,
              op,
              tokens,
              this.effects,
              (linked) => layer(linked).id,
              comp.frameDuration,
              this.expressionEnv
            );
            if (report) presets.push({ operationIndex: index, ...report });
          } else if (op.op === "setExpression" || op.op === "setShapeExpression")
            editExpression(target, op, tokens, this.expressionEnv, true);
          else if (op.op === "setParent") {
            const newParentId = op.parent === null ? null : layer(op.parent).id;
            if (op.keep === "values") {
              const beforePos = this.worldAnchor(target, comp, 0);
              target.parentId = newParentId;
              const afterPos = this.worldAnchor(target, comp, 0);
              if (beforePos && afterPos) {
                const dist = Math.hypot(afterPos[0] - beforePos[0], afterPos[1] - beforePos[1]);
                if (dist > 50)
                  warnings.push(
                    'Check: setParent keep="values" moved layer "' +
                      target.name +
                      '" (' +
                      target.id +
                      ") by " +
                      Math.round(dist) +
                      " px at frame 0."
                  );
              }
            } else {
              const oldM = this.layerMatrix(target, comp, 0);
              const posProp = target.properties.find((p) => p.path[1] === "ADBE Position")!;
              const oldKeyWorlds = posProp.keys.map((k) => ({
                time: k.time,
                world: this.worldAnchor(target, comp, k.time)
              }));
              target.parentId = newParentId;
              const parentLayer =
                newParentId === null
                  ? null
                  : (comp.layers.find((entry) => entry.id === newParentId) ?? null);
              const parentM =
                parentLayer === null ? IDENTITY_AFFINE : this.layerMatrix(parentLayer, comp, 0);
              const invParent = parentM ? invertAffine(parentM) : null;
              if (oldM && invParent) {
                const localM = multiplyAffine(invParent, oldM);
                const anchor = this.evalProp(target, "ADBE Anchor Point", 0) as [number, number];
                const newPos = applyAffine(localM, anchor[0], anchor[1]);
                const sx = Math.hypot(localM[0], localM[1]);
                const det = localM[0] * localM[3] - localM[1] * localM[2];
                const sy = sx > 1e-12 ? det / sx : 0;
                const newRot = (Math.atan2(localM[1], localM[0]) * 180) / Math.PI;
                if (posProp.keys.length > 0) {
                  for (let k = 0; k < posProp.keys.length; k += 1) {
                    const entry = oldKeyWorlds[k]!;
                    const pmAt =
                      parentLayer === null
                        ? IDENTITY_AFFINE
                        : this.layerMatrix(parentLayer, comp, entry.time);
                    const invAt = pmAt ? invertAffine(pmAt) : null;
                    if (entry.world && invAt) {
                      const rewritten = applyAffine(invAt, entry.world[0], entry.world[1]);
                      posProp.keys[k]!.value = rewritten;
                      posProp.keys[k]!.key.value = rewritten;
                    }
                  }
                  posProp.value = structuredClone(posProp.keys[0]!.value);
                } else {
                  posProp.value = newPos;
                }
                const scaleProp = target.properties.find((p) => p.path[1] === "ADBE Scale")!;
                if (scaleProp.keys.length === 0) scaleProp.value = [sx * 100, sy * 100];
                const rotProp = target.properties.find((p) => p.path[1] === "ADBE Rotate Z")!;
                if (rotProp.keys.length === 0) rotProp.value = newRot;
              }
            }
          } else if (op.op === "centerAnchor") {
            const rect = this.layerInkRect(target) ?? { left: 0, top: 0, width: 100, height: 100 };
            const anchorProp = target.properties.find((p) => p.path[1] === "ADBE Anchor Point")!;
            const oldAnchor = anchorProp.value as number[];
            const newAnchor = [rect.left + rect.width / 2, rect.top + rect.height / 2];
            const offset = this.rotatedOffset(
              target,
              newAnchor[0]! - oldAnchor[0]!,
              newAnchor[1]! - oldAnchor[1]!,
              0
            );
            anchorProp.value = [...newAnchor, ...oldAnchor.slice(2)] as FakeProperty["value"];
            shiftFakePosition(target, offset);
          } else if (op.op === "delete") comp.layers.splice(comp.layers.indexOf(target), 1);
          else if (op.op === "setTiming") retime(target, op.timing, comp.frameDuration);
          else if (op.op === "offsetKeys" || op.op === "scaleKeyTiming")
            retimeKeys(target, op, comp.frameDuration);
          else if (op.op === "setTimeRemap" || op.op === "freezeFrame")
            editTimeRemap(target, op, comp.frameDuration);
          else if (op.op === "setTimeStretch") editTimeStretch(target, op.percent);
          else if (op.op === "rename") target.name = op.name;
          else if (op.op === "setBlendMode") target.blendMode = op.mode;
          else if (op.op === "setLayerEnabled") target.enabled = op.enabled;
          else if (op.op === "setGuideLayer") target.guide = op.guide;
          else if (op.op === "setLayerSwitches") {
            const sw = op.switches;
            if (sw.locked === false) target.locked = false;
            if (sw.threeD !== undefined) setFakeThreeD(target, sw.threeD);
            if (sw.shy !== undefined) target.shy = sw.shy;
            if (sw.label !== undefined) target.label = sw.label;
            if (sw.solo !== undefined) target.solo = sw.solo;
            if (sw.motionBlur !== undefined) target.motionBlur = sw.motionBlur;
            if (sw.collapseTransformation !== undefined)
              target.collapseTransformation = sw.collapseTransformation;
            if (sw.adjustmentLayer !== undefined) target.adjustment = sw.adjustmentLayer;
            if (sw.quality !== undefined) target.quality = sw.quality;
            if (sw.locked === true) {
              target.locked = true;
              target.selected = false;
            }
          } else if (op.op === "setLayerStyle") {
            const styles = (target.styles ??= {});
            const defaults: Record<string, Record<string, JsonValue>> = {
              stroke: {
                enabled: true,
                size: 3,
                color: "#FF0000",
                position: "outside",
                opacity: 100
              },
              colorOverlay: { enabled: true, color: "#FF0000", opacity: 100 },
              dropShadow: {
                enabled: true,
                color: "#000000",
                opacity: 75,
                angle: 120,
                distance: 5,
                size: 5
              },
              innerShadow: {
                enabled: true,
                color: "#000000",
                opacity: 75,
                angle: 120,
                distance: 5,
                size: 5,
                choke: 0
              },
              outerGlow: {
                enabled: true,
                color: "#FFFF00",
                opacity: 75,
                size: 10,
                spread: 0,
                noise: 0
              },
              innerGlow: { enabled: true, color: "#FFFF00", opacity: 75, size: 10, choke: 0 },
              bevelEmboss: {
                enabled: true,
                size: 3,
                depth: 100,
                softness: 0,
                highlightOpacity: 75,
                shadowOpacity: 75
              },
              satin: {
                enabled: true,
                color: "#FFFFFF",
                opacity: 50,
                angle: 120,
                distance: 5,
                size: 5
              },
              gradientOverlay: {
                enabled: true,
                opacity: 100,
                angle: 90,
                scale: 100,
                reverse: false
              }
            };
            const existing = styles[op.style];
            if (!existing && op.params.enabled === false) continue;
            const entry = existing ?? { ...defaults[op.style]! };
            if (op.params.color !== undefined) {
              const hex =
                "#" +
                op.params.color
                  .map((c) =>
                    Math.round(Math.max(0, Math.min(1, c)) * 255)
                      .toString(16)
                      .toUpperCase()
                      .padStart(2, "0")
                  )
                  .join("");
              entry.color = hex;
            }
            if (op.params.size !== undefined) entry.size = op.params.size;
            if (op.params.position !== undefined) entry.position = op.params.position;
            if (op.params.opacity !== undefined) entry.opacity = op.params.opacity;
            if (op.params.angle !== undefined) entry.angle = op.params.angle;
            if (op.params.distance !== undefined) entry.distance = op.params.distance;
            if (op.params.choke !== undefined) entry.choke = op.params.choke;
            if (op.params.spread !== undefined) entry.spread = op.params.spread;
            if (op.params.noise !== undefined) entry.noise = op.params.noise;
            if (op.params.depth !== undefined) entry.depth = op.params.depth;
            if (op.params.softness !== undefined) entry.softness = op.params.softness;
            if (op.params.highlightOpacity !== undefined)
              entry.highlightOpacity = op.params.highlightOpacity;
            if (op.params.shadowOpacity !== undefined)
              entry.shadowOpacity = op.params.shadowOpacity;
            if (op.params.scale !== undefined) entry.scale = op.params.scale;
            if (op.params.reverse !== undefined) entry.reverse = op.params.reverse;
            entry.enabled = op.params.enabled !== false;
            styles[op.style] = entry;
          } else if (op.op === "setTrackMatte") {
            if (op.matte === null) delete target.trackMatte;
            else {
              // Like AE 26.5, linking turns the matte layer's video off.
              const matte = layer(op.matte);
              matte.enabled = false;
              if (!changed.includes(matte.id)) changed.push(matte.id);
              target.trackMatte = { layerId: matte.id, type: op.type };
            }
          } else if (
            op.op === "setFill" ||
            op.op === "addFill" ||
            op.op === "setStroke" ||
            op.op === "addStroke"
          )
            paintLayer(target, op);
          else if (op.op === "setRoundness") roundnessLayer(target, op);
          else if (op.op === "setShapeGeometry") shapeGeometryLayer(target, op);
          else if (
            op.op === "setGradient" ||
            op.op === "addGradientFill" ||
            op.op === "addGradientStroke"
          )
            gradientLayer(target, op);
          else if (op.op === "setTrimPaths" || op.op === "addTrimPaths") trimLayer(target, op);
          else if (
            op.op === "addShapeModifier" ||
            op.op === "setShapeModifier" ||
            op.op === "removeShapeModifier"
          )
            modifierLayer(target, op, (frame) => frame * comp.frameDuration);
          else if (isMaskOp(op))
            editMask(
              target,
              op,
              maskTokens,
              this.expressionEnv,
              true,
              (frame) => frame * comp.frameDuration
            );
          else if (isTextAnimatorOp(op))
            editTextAnimator(
              target,
              op,
              animatorTokens,
              this.expressionEnv,
              true,
              (frame) => frame * comp.frameDuration
            );
          else if (op.op === "setOrder") {
            comp.layers.splice(comp.layers.indexOf(target), 1);
            comp.layers.splice(op.index - 1, 0, target);
          } else if (op.op === "setText") {
            target.text!.text = op.text;
            target.properties.find(
              (property) => property.path[1] === TEXT_DOCUMENT_PATH[1]
            )!.value = op.text;
          } else if (op.op === "setTextStyle") {
            const {
              strokeColor,
              strokeWidth,
              strokeOverFill,
              applyStroke,
              allCaps,
              smallCaps,
              ...rest
            } = op.style;
            Object.assign(target.text!, structuredClone(rest));
            applyFakeCaps(target.text!, { allCaps, smallCaps });
            if (applyStroke !== undefined) target.text!.applyStroke = applyStroke;
            else if (
              strokeColor !== undefined ||
              strokeWidth !== undefined ||
              strokeOverFill !== undefined
            )
              target.text!.applyStroke = true;
            if (strokeColor !== undefined)
              target.text!.stroke = {
                color: [...strokeColor],
                width: strokeWidth ?? target.text!.stroke?.width ?? 2,
                overFill: strokeOverFill ?? target.text!.stroke?.overFill ?? false
              };
            else if (strokeWidth !== undefined || strokeOverFill !== undefined) {
              const stroke = target.text!.stroke ?? { color: [0, 0, 0], width: 2 };
              target.text!.stroke = {
                ...stroke,
                ...(strokeWidth !== undefined ? { width: strokeWidth } : {}),
                ...(strokeOverFill !== undefined ? { overFill: strokeOverFill } : {})
              };
            }
          } else if (op.op === "setTextKeys") {
            const source = target.properties.find(
              (property) => property.path[1] === TEXT_DOCUMENT_PATH[1]
            )!;
            source.keys = op.keys.map((key) => ({
              time: key.frame * comp.frameDuration,
              value: key.text,
              key: { frame: key.frame, value: key.text, interpolation: "hold" }
            }));
            source.value = op.keys[op.keys.length - 1]!.text;
            target.text!.text = source.value as string;
            target.text!.keys = op.keys.map((key) => ({ frame: key.frame, text: key.text }));
          } else if (op.op === "setTextRangeStyle") {
            const source = target.properties.find(
              (property) => property.path[1] === TEXT_DOCUMENT_PATH[1]
            )!;
            if (source.expressionEnabled) reject("UNSUPPORTED", "Expression-driven text.");
            if (source.keys.length) reject("INVALID_VALUE", "Keyed Source Text.");
            // Batch start is 1-based; native characterRange throws past the text.
            if (op.start - 1 + op.length > target.text!.text.length)
              reject("INVALID_VALUE", "The character range is outside the layer text.");
            (target.text!.ranges ??= []).push({
              start: op.start,
              length: op.length,
              style: structuredClone(op.style) as Record<string, JsonValue>
            });
          } else if (op.op === "setSeparateDimensions") {
            // D27: toggle the leader's separated flag and migrate keys, like AE.
            const pos = target.properties.find((p) => p.path[1] === "ADBE Position");
            if (pos) {
              pos.dimensionsSeparated = op.separate;
              if (op.separate) {
                for (const [name, axis] of [
                  ["ADBE Position_0", 0],
                  ["ADBE Position_1", 1],
                  ["ADBE Position_2", 2]
                ] as const) {
                  if (axis === 2 && !spatialLayer(target)) continue;
                  let child = target.properties.find((p) => p.path[1] === name);
                  if (!child) {
                    child = {
                      path: ["ADBE Transform Group", name],
                      value: Array.isArray(pos.value) ? (pos.value as number[])[axis]! : 0,
                      keys: [],
                      expressionEnabled: pos.expressionEnabled,
                      dimensionsSeparated: false,
                      canVaryOverTime: pos.canVaryOverTime,
                      rovingKeys: false
                    };
                    target.properties.push(child);
                  }
                  child.keys = pos.keys.map(
                    (key) =>
                      ({
                        time: key.time,
                        value: Array.isArray(key.value)
                          ? (key.value as number[])[axis]!
                          : key.value,
                        key: {
                          ...key.key,
                          value: Array.isArray(key.value)
                            ? (key.value as number[])[axis]!
                            : key.value
                        }
                      }) as FakeProperty["keys"][number]
                  );
                }
                pos.keys = [];
              } else {
                // Native AE migrates the X/Y children's keys back onto the leader.
                const px = target.properties.find((p) => p.path[1] === "ADBE Position_0");
                const py = target.properties.find((p) => p.path[1] === "ADBE Position_1");
                const pz = target.properties.find((p) => p.path[1] === "ADBE Position_2");
                const depth = (index: number) =>
                  pz ? [(pz.keys[index]?.value as number) ?? (pz.value as number)] : [];
                if (px && py) {
                  pos.keys = px.keys.map((key, i) => ({
                    time: key.time,
                    value: [
                      key.value as number,
                      py.keys[i] ? (py.keys[i].value as number) : 0,
                      ...depth(i)
                    ],
                    key: {
                      ...key.key,
                      value: [
                        key.value as number,
                        py.keys[i] ? (py.keys[i].value as number) : 0,
                        ...depth(i)
                      ]
                    }
                  })) as FakeProperty["keys"];
                  pos.value = [
                    px.value as number,
                    py.value as number,
                    ...(pz ? [pz.value as number] : [])
                  ] as FakeProperty["value"];
                }
                target.properties = target.properties.filter(
                  (p) => !/^ADBE Position_[012]$/.test(p.path[1]!)
                );
              }
            }
          } else if (op.op === "setAutoOrient") target.autoOrient = op.mode;
          else if (op.op === "replaceSource") {
            const srcComp = this.comps.get(op.item.id);
            target.sourceId = op.item.id;
            target.type = srcComp ? "precomp" : "footage";
          } else {
            let property = target.properties.find(
              (entry) => entry.path.join("/") === op.path.join("/")
            );
            // Material options exist natively on every AV layer but inspect
            // only when they differ from the default; a write creates the
            // stored property (core treats an absent one as the default).
            if (!property && optionSpec(op.path)?.on === "material") {
              const spec = optionSpec(op.path)!;
              property = {
                path: [...op.path],
                value: ("default" in spec ? spec.default : 0) as FakeProperty["value"],
                keys: [],
                expressionEnabled: false,
                dimensionsSeparated: false,
                canVaryOverTime: !("static" in spec && spec.static === true),
                rovingKeys: false
              };
              target.properties.push(property);
            }
            if (!property) reject("PROPERTY_NOT_FOUND", "Missing property.");
            if (op.op === "setProperty") property.value = structuredClone(op.value);
            if (op.op === "setKeyframes") {
              // D27: replace removes every existing key before the new keys land.
              if (op.replace === true) property.keys = [];
              for (const key of op.keys) {
                const time = key.frame * comp.frameDuration,
                  index = property.keys.findIndex(
                    (entry) => Math.abs(entry.time - time) < 0.0000001
                  );
                const entry: FakeProperty["keys"][number] = {
                  time,
                  value: structuredClone(key.value),
                  key: structuredClone(key)
                };
                if (index >= 0 && property.keys[index]!.spatialAutoBezier)
                  entry.spatialAutoBezier = true;
                if (key.spatial !== undefined) {
                  entry.spatialAutoBezier = key.spatial === "auto" || key.spatial === "continuous";
                  entry.spatialContinuous = key.spatial === "continuous";
                  if (key.inTangent) entry.spatialInTangent = [...key.inTangent];
                  if (key.outTangent) entry.spatialOutTangent = [...key.outTangent];
                }
                if (index < 0) property.keys.push(entry);
                else property.keys[index] = entry;
                property.keys.sort((a, b) => a.time - b.time);
              }
            }
            if (op.op === "removeKeyframes")
              for (const frame of op.frames)
                property.keys.splice(
                  property.keys.findIndex(
                    (entry) => Math.abs(entry.time - frame * comp.frameDuration) < 0.0000001
                  ),
                  1
                );
            // D27: setKeyEase re-eases the targeted existing keys in place.
            if (op.op === "setKeyEase")
              for (const entry of property.keys) {
                const targeted =
                  op.frames === null ||
                  op.frames.some(
                    (frame) => Math.abs(entry.time - frame * comp.frameDuration) < 0.0000001
                  );
                if (targeted)
                  entry.key = {
                    ...entry.key,
                    ...structuredClone(op.ease)
                  } as FakeProperty["keys"][number]["key"];
              }
          }
        }
        completed++;
      }
    } catch (caught) {
      error = {
        ...(caught instanceof MotionAgentError
          ? caught.detail
          : agentError("HOST_EXCEPTION", "Unknown fake host failure.")),
        operationIndex: completed,
        partialChanges: true,
        hint: "Inspect AE; do not replay. One manual Ctrl+Z can revert the undo group."
      };
      if (
        completed === 0 &&
        created.length === 0 &&
        changed.length === 0 &&
        JSON.stringify(comp) === before
      )
        error = {
          ...error,
          partialChanges: false,
          hint: "Inspect AE and correct the target before issuing a new request."
        };
    } finally {
      this.undoDepth--;
      if (error?.partialChanges !== false) this.revisionNumber++;
    }
    return {
      hostSessionId: this.hostSessionId,
      result: {
        schemaVersion: 1,
        requestId: request.requestId,
        status: error ? (error.partialChanges ? "partial" : "error") : "ok",
        data: {
          compId: comp.id,
          completedOperations: completed,
          createdRefs: refs,
          createdSourceRefs: sourceRefs,
          createdItemIds: itemIds,
          createdFolderIds: folderIds,
          createdCompRefs: compRefs,
          createdFolderRefs: {},
          movedLayerIds: moved,
          ownerActions,
          ...(copied.length > 0 ? { copied } : {}),
          ...(presets.length > 0 ? { presets: presets as unknown as JsonValue } : {}),
          ...(recolored.length > 0 ? { recolored } : {}),
          ...(fitFonts.length > 0 ? { fitFonts } : {}),
          ...(createdImages.length > 0 ? { createdImages } : {}),
          ...(converted.length > 0 ? { converted } : {})
        },
        createdLayerIds: created,
        changedLayerIds: changed,
        warnings,
        durationMs: 0,
        revision: this.revision(comp.id),
        ...(error ? { error } : {})
      }
    };
  }
  async request(input: HostRequest, pin?: string): Promise<HostReply> {
    if (this.pending)
      throw new MotionAgentError(agentError("AE_BUSY", "A dispatched callback is still pending."));
    if (pin !== undefined && pin !== this.hostSessionId)
      throw new MotionAgentError(agentError("STALE_STATE", "Host session changed."));
    if (
      (input.method === "applyBatch" ||
        input.method === "renderPreview" ||
        input.method === "removePreview") &&
      pin === undefined
    )
      throw new MotionAgentError(agentError("STALE_STATE", "Inspect and pin the host session."));
    if (input.method === "applyBatch") {
      const issue = batchProblem(input.params.batch, this.ownerActions);
      if (issue) throw new MotionAgentError(issue);
    }
    if (!validateHostRequest(input, this.ownerActions))
      throw new MotionAgentError(agentError("VALIDATION_FAILED", "Malformed host request."));
    if (this.usedIds.has(input.requestId))
      throw new MotionAgentError(agentError("VALIDATION_FAILED", "Never replay request IDs."));
    if (this.usedIds.size >= 8192)
      throw new MotionAgentError(agentError("LIMIT_EXCEEDED", "Replay fence capacity."));
    this.usedIds.add(input.requestId);
    const request = structuredClone(input);
    this.requests.push(request);
    try {
      if (request.method === "applyBatch") {
        if (this.timeoutNextMutation) {
          this.timeoutNextMutation = false;
          this.pending = () => this.execute(request);
          throw new MotionAgentError(
            agentError("TIMEOUT", "Dispatched callback timed out.", {
              partialChanges: true,
              hint: "Inspect AE; do not replay."
            })
          );
        }
        return this.execute(request);
      }
      let data: JsonValue;
      let revision: string | undefined;
      if (request.method === "status")
        data = {
          projectOpen: this.projectOpen,
          projectItems: this.comps.size + this.items.size,
          installPath: this.expressionEnv.installPath
        };
      else if (request.method === "inspectProject") {
        if (!this.projectOpen) reject("NO_PROJECT", "Open a project.");
        data = {
          itemCount: this.comps.size + this.items.size,
          activeItemId: this.activeCompId ?? null
        };
        revision = this.revision("p");
      } else if (request.method === "projectFile") {
        data = { projectPath: this.projectFilePath, unsavedChanges: this.projectDirty };
      } else if (request.method === "listEffects") {
        data = { matchNames: [...this.effects] };
      } else if (request.method === "panelContext") {
        if (request.params.compId === undefined && this.activeCompId === undefined)
          data = { comp: null };
        else {
          const comp = this.comp(request.params.compId);
          const selected = comp.layers.filter((layer) => layer.selected);
          data = {
            comp: {
              id: comp.id,
              name: comp.name ?? "Fake comp",
              currentFrame: Math.round((comp.time ?? 0) / comp.frameDuration),
              selectedLayers: selected
                .slice(0, LIMITS.inspectLayers)
                .map((layer) => ({ id: layer.id, name: layer.name.slice(0, 200) })),
              selectedCount: selected.length
            }
          };
        }
      } else if (request.method === "listFonts") {
        const offset = request.params.offset ?? 0,
          limit = request.params.limit ?? 100;
        const fonts = [...this.fonts].sort();
        data = {
          fonts: fonts
            .slice(offset, offset + limit)
            .map((name) => ({ postScriptName: name, familyName: "", styleName: "" })),
          total: fonts.length,
          offset,
          nextOffset: offset + limit < fonts.length ? offset + limit : null
        };
      } else if (request.method === "renderFrame") {
        const comp = this.comp(request.params.compId);
        const folder = join(tmpdir(), "ae-motion-agent-renders");
        mkdirSync(folder, { recursive: true });
        const files = request.params.frames.map((frame, index) => {
          if (frame * comp.frameDuration >= comp.durationSeconds - 0.0000001)
            reject("INVALID_VALUE", "Render frame outside the comp.");
          const path = join(folder, request.requestId + "-" + index + ".png");
          writeFileSync(path, this.renderPng(comp, frame));
          return { frame, path };
        });
        data = {
          compId: comp.id,
          width: comp.width,
          height: comp.height,
          background: comp.background ?? [0, 0, 0],
          files
        };
      } else if (request.method === "renderPreview") {
        const comp = this.comp(request.params.compId);
        const copy = structuredClone(comp);
        copy.id = this.nextItemId++;
        copy.name = "AEMotionAgent preview " + request.requestId;
        for (const override of request.params.overrides) {
          const index = comp.layers.findIndex((layer) => layer.id === override.layer);
          if (index < 0) reject("LAYER_NOT_FOUND", "An override names a layer outside the comp.");
          const layer = copy.layers[index]!;
          if (override.property.length === 2) {
            const property = layer.properties.find(
              (item) =>
                item.path[0] === override.property[0] && item.path[1] === override.property[1]
            );
            if (!property) reject("PROPERTY_NOT_FOUND", "The target property does not exist.");
            property.keys = [];
            property.value = override.value as PropertyValue;
          } else {
            const effect = layer.effects?.[Number(override.property[1]) - 1];
            const param = effect?.params?.find((item) => item.matchName === override.property[2]);
            if (!param) reject("PROPERTY_NOT_FOUND", "The effect has no such parameter.");
            param.keys = [];
            param.value = override.value as JsonValue;
          }
        }
        this.comps.set(copy.id, copy);
        this.previewComps.add(copy.id);
        this.revisionNumber++;
        const folder = join(tmpdir(), "ae-motion-agent-renders");
        mkdirSync(folder, { recursive: true });
        const files = request.params.frames.map((frame, index) => {
          if (frame * copy.frameDuration >= copy.durationSeconds - 0.0000001)
            reject("INVALID_VALUE", "Render frame outside the comp.");
          const path = join(folder, request.requestId + "-" + index + ".png");
          writeFileSync(path, this.renderPng(copy, frame));
          return { frame, path };
        });
        data = {
          compId: copy.id,
          width: copy.width,
          height: copy.height,
          background: copy.background ?? [0, 0, 0],
          files,
          previewCompId: copy.id
        };
      } else if (request.method === "removePreview") {
        if (!this.previewComps.delete(request.params.compId))
          reject("INVALID_VALUE", "That comp is not a preview copy.");
        this.comps.delete(request.params.compId);
        this.revisionNumber++;
        data = { removed: true };
      } else if (request.method === "checkLayers") {
        const comp = this.comp(request.params.compId);
        revision = this.revision(comp.id);
        for (const frame of request.params.frames)
          if (frame * comp.frameDuration >= comp.durationSeconds - 0.0000001)
            reject("INVALID_VALUE", "Check frame outside the comp.");
        data = {
          compId: comp.id,
          width: comp.width,
          height: comp.height,
          layers: request.params.layerIds.map((id) => {
            const layer = comp.layers.find((entry) => entry.id === id);
            if (!layer) return { id, missing: true };
            const entry: Record<string, JsonValue> = {
              id,
              name: layer.name,
              type: layer.type,
              enabled: true,
              threeD: layer.threeD,
              frames: request.params.frames.map((frame) =>
                this.checkFrame(layer, frame * comp.frameDuration, frame)
              )
            };
            // Mirror of the host: the drawn scale of file footage only (not
            // solids, comps or collapse-transformed layers), over in-range frames.
            const item = layer.sourceId !== undefined ? this.items.get(layer.sourceId) : undefined;
            if (
              item?.kind === "footage" &&
              item.fill === null &&
              !layer.collapseTransformation &&
              !layer.threeD
            ) {
              let maxScale: number | null = null;
              for (const frame of request.params.frames) {
                const time = frame * comp.frameDuration;
                if (time < layer.timing.inPoint || time >= layer.timing.outPoint) continue;
                const scale = this.atProperty(layer, "ADBE Scale", time) as number[];
                const drawn = Math.max(scale[0]!, scale[1]!) / 100;
                if (maxScale === null || drawn > maxScale) maxScale = drawn;
              }
              entry.maxScale = maxScale;
            } else entry.maxScale = null;
            return entry;
          })
        };
      } else if (request.method === "sampleMotion") {
        const comp = this.comp(request.params.compId);
        revision = this.revision(comp.id);
        if (request.params.toFrame * comp.frameDuration >= comp.durationSeconds - 0.0000001)
          reject("INVALID_VALUE", "Motion sample frame outside the comp.");
        data = {
          compId: comp.id,
          width: comp.width,
          height: comp.height,
          frameRate: comp.frameRate,
          fromFrame: request.params.fromFrame,
          step: request.params.step,
          truncated: false,
          layers: request.params.layerIds.map((id) => this.motionLayer(comp, id, request.params))
        };
      } else if (request.method === "motionKeys") {
        const letter = { linear: "l", hold: "h" } as Record<string, string>;
        const comps = (request.params.compIds ?? [undefined]).map((id) => this.comp(id));
        const list = comps.map((comp) => ({
          id: comp.id,
          name: comp.name ?? "Comp",
          frameRate: comp.frameRate,
          duration: comp.durationSeconds,
          numLayers: comp.layers.length,
          props: comp.layers.flatMap((layer) =>
            layer.properties
              .filter((property) => property.keys.length > 0 && !property.expressionEnabled)
              .map((property) => ({
                layerId: layer.id,
                layer: layer.name,
                path: "Transform > " + property.path[1]!.replace("ADBE ", ""),
                matchName: property.path[1]!,
                reversed: false,
                inPoint: layer.timing.inPoint,
                outPoint: layer.timing.outPoint,
                keys: property.keys.map(({ time, value, key }) => {
                  const kind = letter[key.interpolation] ?? "b";
                  return [time, kind, kind, 33, 0, 33, 0, [value].flat()];
                })
              }))
          ),
          skipped: { notMotion: 0, expressionDriven: 0 }
        }));
        data = {
          comps: list,
          keysRead: list.flatMap((comp) => comp.props.flatMap((prop) => prop.keys)).length,
          maxKeys: LIMITS.motionKeys,
          truncated: false,
          keysNotRead: 0,
          propsNotRead: 0
        } as unknown as JsonValue;
      } else if (request.method === "sampleProperty") {
        const { layerId, property: matchName, fromFrame, toFrame } = request.params;
        const comp = this.comp(request.params.compId);
        revision = this.revision(comp.id);
        const layer = comp.layers.find((entry) => entry.id === layerId);
        if (!layer) return reject("LAYER_NOT_FOUND", "Missing graph layer.");
        const property = layer.properties.find((entry) => entry.path[1] === matchName);
        if (!property) return reject("PROPERTY_NOT_FOUND", "Missing graph property.");
        const keyFrames = property.keys.map((key) => Math.round(key.time / comp.frameDuration));
        if (keyFrames.length === 0 && (fromFrame === undefined || toFrame === undefined))
          reject("INVALID_VALUE", "This property has no keys: pass fromFrame and toFrame.");
        const from = fromFrame ?? keyFrames[0]!,
          to = toFrame ?? keyFrames.at(-1)!;
        const frames = Array.from({ length: to - from + 1 }, (_, index) => from + index);
        data = {
          compId: comp.id,
          layerId,
          layer: layer.name,
          property: matchName,
          frameRate: comp.frameRate,
          frames,
          values: frames.map((frame) =>
            [this.evalProp(layer, matchName, frame * comp.frameDuration)].flat()
          ),
          keyFrames,
          expression: property.expressionEnabled === true,
          truncated: false
        };
      } else if (request.method === "checkProject") {
        // Project check (0.10): the fake evaluates no expressions, so a test sets
        // the host pages itself; the item offset picks the page.
        const page = this.projectCheckPages[request.params.offset ?? 0];
        if (!page) return reject("INVALID_VALUE", "No project check page at this offset.");
        data = structuredClone(page) as unknown as JsonValue;
        revision = this.revision("p");
      } else if (request.method === "listItems") {
        const offset = request.params.offset ?? 0,
          limit = request.params.limit ?? LIMITS.itemPage,
          filterType = request.params.type,
          filterFolder = request.params.folderId;
        if (filterFolder !== undefined && filterFolder !== this.rootFolderId) {
          const item = this.items.get(filterFolder);
          if (!item && !this.comps.has(filterFolder))
            reject("COMP_NOT_FOUND", "Folder " + filterFolder + " does not exist.");
          if (!item || item.kind !== "folder")
            reject("INVALID_VALUE", "Item " + filterFolder + " is not a folder.");
        }
        const all: Record<string, JsonValue>[] = [
          ...[...this.comps.values()].map((comp) => ({
            id: comp.id,
            name: comp.name ?? "Comp " + comp.id,
            type: "comp",
            folderId: comp.parentId ?? this.rootFolderId
          })),
          ...[...this.items.values()].map((item) => {
            const itemType =
              item.kind === "folder" ? "folder" : item.fill !== null ? "solid" : "footage";
            const base: Record<string, JsonValue> = {
              id: item.id,
              name: item.name,
              type: itemType,
              folderId: item.parentId
            };
            if (item.kind === "footage" && itemType === "footage") {
              base.footageKind = item.footageKind ?? "still";
              base.durationFrames = item.durationFrames ?? 0;
              base.frameRate = item.frameRate ?? 0;
              base.hasVideo = item.hasVideo ?? true;
              base.hasAudio = item.hasAudio ?? false;
              base.width = item.size[0];
              base.height = item.size[1];
            }
            return base;
          })
        ].filter(
          (entry) =>
            (filterType === undefined || entry.type === filterType) &&
            (filterFolder === undefined || entry.folderId === filterFolder)
        );
        const slice = all.slice(offset, offset + limit);
        data = {
          rootFolderId: this.rootFolderId,
          total: all.length,
          offset,
          complete: offset + slice.length >= all.length,
          items: slice
        };
        revision = this.revision("p");
      } else if (request.method === "listComps") {
        const offset = request.params.offset ?? 0,
          limit = request.params.limit ?? LIMITS.compPage;
        const all = [...this.comps.values()];
        const used = (id: number) =>
          all.filter((comp) => comp.layers.some((layer) => layer.sourceId === id)).length;
        data = {
          total: all.length,
          offset,
          comps: all.slice(offset, offset + limit).map((comp) => {
            const summary = this.summary(comp) as Record<string, JsonValue>;
            return {
              id: comp.id,
              name: comp.name ?? (summary.name as string),
              folder: "",
              width: summary.width ?? null,
              height: summary.height ?? null,
              frameRate: summary.frameRate ?? null,
              durationFrames: summary.durationFrames ?? null,
              layerCount: comp.layers.length,
              usedIn: used(comp.id),
              active: comp.id === this.activeCompId
            };
          })
        };
        revision = this.revision("p");
      } else {
        const comp = this.comp(request.params.compId);
        revision = this.revision(comp.id);
        if (request.method === "inspectComp")
          data = {
            comp: {
              ...(this.summary(comp) as Record<string, JsonValue>),
              compMarkers: (comp.markers ?? []).length,
              ownedMarkers: ownedMarkerCount(comp.markers),
              // Next to the marker counts, out of summary() like the host, so
              // the revision signature is unchanged.
              pixelAspect: comp.pixelAspect
            },
            layers: comp.layers.map((layer) => this.layerData(layer, comp))
          };
        else if (request.method === "exportInfo") {
          // Video export (0.10): the same facts the ES3 host reports.
          const name = comp.name ?? "Fake comp";
          data = {
            projectPath: this.projectFilePath,
            unsavedChanges: this.projectDirty,
            comp: {
              id: comp.id,
              name,
              width: comp.width,
              height: comp.height,
              frameRate: comp.frameRate,
              durationFrames: Math.round(comp.durationSeconds / comp.frameDuration)
            },
            displayStartFrame: Math.round((comp.displayStartTime ?? 0) / comp.frameDuration),
            sameNameComps: [...this.comps.values()].filter(
              (other) => (other.name ?? "Fake comp") === name
            ).length
          };
        } else if (request.method === "explainLayers") {
          const offset = request.params.offset ?? 0,
            limit = request.params.limit ?? LIMITS.explainPage;
          data = {
            compId: comp.id,
            layerCount: comp.layers.length,
            offset,
            layers: comp.layers
              .slice(offset, offset + limit)
              .map((layer) => this.explainData(layer, comp))
          };
        } else {
          const ids =
            request.params.layerIds ??
            comp.layers.filter((layer) => layer.selected).map((layer) => layer.id);
          const measureFrame =
            "measureFrame" in request.params ? request.params.measureFrame : undefined;
          if (
            measureFrame !== undefined &&
            measureFrame * comp.frameDuration >= comp.durationSeconds - 0.0000001
          )
            reject("INVALID_VALUE", "Measure frame outside the comp.");
          data = {
            compId: comp.id,
            layers: ids.map((id) => {
              const layer = comp.layers.find((layer) => layer.id === id);
              if (!layer) reject("LAYER_NOT_FOUND", "Missing detail target.");
              const detail = this.layerData(layer, comp, true) as Record<string, JsonValue>;
              if (measureFrame !== undefined)
                detail.world = this.measureWorld(
                  layer,
                  comp,
                  measureFrame * comp.frameDuration
                ) as unknown as JsonValue;
              if ("pathPoints" in request.params && request.params.pathPoints === true)
                detail.paths = fakePathPoints(layer);
              return detail;
            })
          };
        }
      }
      return {
        hostSessionId: this.hostSessionId,
        result: {
          schemaVersion: 1,
          requestId: request.requestId,
          status: "ok",
          data,
          warnings: [],
          createdLayerIds: [],
          changedLayerIds: [],
          durationMs: 0,
          ...(revision ? { revision } : {})
        }
      };
    } catch (error) {
      if (!(error instanceof MotionAgentError) || error.detail.partialChanges) throw error;
      return {
        hostSessionId: this.hostSessionId,
        result: errorResult(request.requestId, error.detail)
      };
    }
  }
}
