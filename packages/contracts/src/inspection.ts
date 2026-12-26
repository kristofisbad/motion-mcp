import { LIMITS, type AgentError, type JsonValue } from "./index";
import { PLAN_LIMITS, isPlainJson } from "./plan";
import {
  BATCH_CONTRACT,
  type FillRule,
  type GradientType,
  type Pair,
  type ShapeModifierType,
  type StarType,
  type MaskMode,
  type MatteType,
  type StrokeLineCap,
  type StrokeLineJoin,
  type TextSelectorBasedOn,
  type TextSelectorShape,
  type TextSelectorUnits
} from "./batch";

export interface PropertyState {
  path: string[];
  value: JsonValue;
  keys: { timeSeconds: number; value: JsonValue }[];
  expressionEnabled: boolean;
  dimensionsSeparated: boolean;
  canVaryOverTime: boolean;
  rovingKeys: boolean;
  /** Present and true only when spatial tangents bend the path between keys. */
  curvedPath?: boolean;
}
export interface VectorValueState<T> {
  value: T;
  keyed: boolean;
  keys?: number;
  expressionEnabled: boolean;
}
export interface VectorPaintState extends VectorValueState<JsonValue> {}
// The stroke's dashes group as one replaceable set (null when no slot is active;
// an empty pattern when only Offset is); inactive dash, gap or Offset slots read
// null, and keyed/expressionEnabled cover every active slot. `expressions` lists
// the driven slots by setExpression field name, present only while at least one
// slot is driven (older hosts omit it).
export interface VectorDashesState {
  pattern: { dash: number | null; gap: number | null }[];
  offset: number | null;
  keyed: boolean;
  expressionEnabled: boolean;
  expressions?: string[];
}
// Stage 17 item 7 (D29): one shape path modifier with the params inspection
// could read. A param whose native property is missing or unreadable is
// omitted (value null when only the value is unreadable), so a static write to
// an omitted param refuses PROPERTY_NOT_FOUND instead of guessing.
export interface VectorModifierState {
  type: ShapeModifierType;
  params: Record<string, VectorValueState<JsonValue>>;
}
// Stage 17 item 6 (D32): bounded summary of a shape path item's ADBE Vector Shape
// property (never full vertex arrays). `hash` is a short deterministic checksum
// of the static path's geometry (present only while the path is unkeyed and
// expression-free); the shown state compares it so unseen vertex edits are
// detected, and replies strip it. Older hosts omit it.
export interface VectorPathSummaryState {
  vertexCount: number;
  closed: boolean;
  keyed: boolean;
  keys?: number;
  expressionEnabled: boolean;
  hash?: string;
}
// One inspected shape-contents item. Paths are one-based native indices (see
// VectorPath); names/enabled flags are display hints the context omits.
export interface VectorItemState {
  path: number[];
  matchName: string;
  modifier?: VectorModifierState;
  color?: VectorPaintState;
  opacity?: VectorPaintState;
  fillRule?: FillRule;
  width?: VectorPaintState;
  lineCap?: VectorValueState<StrokeLineCap>;
  lineJoin?: VectorValueState<StrokeLineJoin>;
  miterLimit?: VectorValueState<number>;
  dashes?: VectorDashesState | null;
  roundness?: VectorPaintState;
  size?: VectorValueState<Pair>;
  position?: VectorValueState<Pair>;
  starType?: StarType;
  points?: VectorValueState<number>;
  rotation?: VectorValueState<number>;
  outerRadius?: VectorValueState<number>;
  innerRadius?: VectorValueState<number>;
  outerRoundness?: VectorValueState<number>;
  innerRoundness?: VectorValueState<number>;
  shape?: VectorPathSummaryState;
  start?: VectorPaintState;
  end?: VectorPaintState;
  offset?: VectorPaintState;
  // Stage 17 item 8 (D33): gradient fill/stroke properties.
  type?: VectorValueState<GradientType>;
  highlightLength?: VectorValueState<number>;
  highlightAngle?: VectorValueState<number>;
  // A shape group's driven transform fields by setExpression field name,
  // present only while at least one is driven (older hosts omit it).
  transformExpressions?: string[];
}
// Pre-order, bounded inspection. Incomplete layers report no items and refuse
// vector paint edits rather than guessing beyond the inspected bound.
export interface VectorState {
  complete: boolean;
  items: VectorItemState[];
}
// Stage 9b. Inspected effects in native order (index = position + 1). Params
// are null for effects outside the host allowlist (they can still be removed,
// enabled or moved); only settable catalog-typed params are listed.
export interface EffectParamState {
  matchName: string;
  keyed: boolean;
  expressionEnabled: boolean;
}
export interface EffectState {
  matchName: string;
  params: EffectParamState[] | null;
}
// More than limits.inspectEffects effects inspect as incomplete with no items;
// effect edits on such a layer refuse rather than guess.
export interface EffectsState {
  complete: boolean;
  items: EffectState[];
}
// Stage 17 item 2: inspected masks in native 1-based order. Beyond inspectMasks,
// complete is false with no items and mask edits on that layer refuse.
export interface MaskPathState {
  vertices: number;
  closed: boolean;
  keyed: boolean;
  keys?: number;
  expressionEnabled: boolean;
  // Static-geometry checksum like VectorPathSummaryState.hash; older hosts omit it.
  hash?: string;
}
export interface MaskItemState {
  index: number;
  name: string;
  mode: MaskMode;
  inverted: boolean;
  path: MaskPathState;
  feather: VectorValueState<[number, number]>;
  opacity: VectorValueState<number>;
  expansion: VectorValueState<number>;
}
export interface MaskItemsState {
  complete: boolean;
  items: MaskItemState[];
}
// Stage 17 item 5 (D28): one inspected range selector of a text animator.
export interface TextSelectorState {
  index: number;
  // Native "ADBE Text Range Type2" (Based On), 1-4, by name.
  basedOn: TextSelectorBasedOn | null;
  // Native "ADBE Text Range Units": "percentage" (1) hides the Index
  // Start/End/Offset family, "index" (2) hides the Percent family that
  // start/end/offset report.
  units: TextSelectorUnits | null;
  shape: TextSelectorShape | null;
  // Null values (never keyed or expression-driven) for an Expression or
  // Wiggly selector, which has no percent Start/End/Offset (isRangeSelector).
  // ae_inspect_layers also reports an Expression selector's expressionText,
  // expressionLength and expressionError; planning needs none of them, so the
  // executor drops them here and older hosts stay valid.
  start: VectorValueState<number | null>;
  end: VectorValueState<number | null>;
  offset: VectorValueState<number | null>;
}
// One inspected animator: its name, 1-based index, the animator properties it
// carries (keys are the seven writable property names) and its range selectors.
export interface TextAnimatorState {
  index: number;
  name: string;
  properties: Record<string, VectorPaintState>;
  selectors: TextSelectorState[];
}
export interface TextAnimatorsState {
  complete: boolean;
  items: TextAnimatorState[];
}
export type LightTypeName = "parallel" | "spot" | "point" | "ambient" | "environment";
export const LIGHT_TYPE_NAMES: readonly LightTypeName[] = [
  "parallel",
  "spot",
  "point",
  "ambient",
  "environment"
];
export interface LayerState {
  id: number;
  parentId: number | null;
  type: "text" | "shape" | "null" | "footage" | "precomp" | "camera" | "light";
  // Lights only: the native light type (environment lights inspect but cannot
  // be created); null for every other layer. Current hosts always report it.
  lightType: LightTypeName | null;
  // Cameras only: true when one-node (auto-orient off hides the point of
  // interest); null for every other layer. Current hosts always report it.
  oneNode: boolean | null;
  locked: boolean;
  threeD: boolean;
  owned: boolean;
  timing: { startSeconds: number; inSeconds: number; outSeconds: number };
  properties: PropertyState[];
  // Shape layers only; null for every other type. Older builds omit it and fail.
  vectors: VectorState | null;
  // Every 2D-capable layer; null for cameras and lights. Older builds omit it and fail.
  effects: EffectsState | null;
  // Stage 17 item 2: AV layers; null for cameras and lights. Older builds omit it and fail.
  maskItems: MaskItemsState | null;
  // Stage 17 item 5 (D28): text layers only; null for every other type. Older builds omit it and fail.
  textAnimators: TextAnimatorsState | null;
  // Stage 9b-4: this layer's track matte (a layer of the same comp). Older builds omit it and fail.
  trackMatte: { layerId: number; type: MatteType } | null;
  // Marker counts (all, and those the agent created); absent from older hosts.
  markers?: number;
  ownedMarkers?: number;
  // Native AVLayer.canSetCollapseTransformation; absent on cameras/lights and older hosts.
  canSetCollapseTransformation?: boolean;
  // Native auto-orient mode by contract name (off|alongPath|towardCamera);
  // null when the layer cannot report it. Absent from older hosts.
  autoOrient?: keyof typeof BATCH_CONTRACT.autoOrient | null;
  // Native stretch percent (100 default) and the Time Remap switch; absent
  // from older hosts.
  stretch?: number;
  timeRemap?: boolean;
  // Present when the layer holds more than an inspection lists. With `keys` (a
  // property path) its keys are unknown and every plan naming the layer refuses;
  // with `selectors` only its text animators are. The name is for the refusal.
  overLimit?: { name: string; keys?: { path: string; count: number }; selectors?: number };
}
// Selectors listed per text animator.
export const TEXT_SELECTORS_LIMIT = 8;
export interface PlanContext {
  schemaVersion: 1;
  hostSessionId: string;
  revision: string;
  comp: {
    id: number;
    width: number;
    height: number;
    frameRate: number;
    frameDuration: number;
    durationSeconds: number;
    layerCount: number;
    // Comp marker counts (all, and those the agent created); absent from older hosts.
    compMarkers?: number;
    ownedMarkers?: number;
    // Stage 17 item 3 (D24) comp settings; absent from older hosts.
    background?: string;
    workArea?: { startFrame: number; endFrame: number };
    motionBlur?: boolean;
    shutterAngle?: number;
    shutterPhase?: number;
  };
  layers: LayerState[];
  fonts: string[];
}
// Project-scoped plans only create comps; their fence is the inspectProject
// revision (native project revision, host session/load and mutation serial).
export interface ProjectContext {
  schemaVersion: 1;
  hostSessionId: string;
  revision: string;
  project: { itemCount: number; activeItemId: number | null };
}

// Video export (0.10): what aerender needs, read-only. projectPath is null
// while the project was never saved; sameNameComps counts comps with exactly
// this name (aerender finds comps by name only, so 1 means unique).
export interface ExportInfoReply {
  projectPath: string | null;
  unsavedChanges: boolean;
  comp: {
    id: number;
    name: string;
    width: number;
    height: number;
    frameRate: number;
    durationFrames: number;
  };
  displayStartFrame: number;
  sameNameComps: number;
}
// Checkpoints (0.10): projectPath is null while the project was never saved.
export interface ProjectFileReply {
  projectPath: string | null;
  unsavedChanges: boolean;
}
export function projectContextProblem(value: unknown): AgentError | undefined {
  if (
    !isPlainJson(value) ||
    !object(value) ||
    Object.keys(value).length !== 4 ||
    value.schemaVersion !== 1 ||
    typeof value.hostSessionId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(value.hostSessionId) ||
    typeof value.revision !== "string" ||
    !/^r1-[A-Za-z0-9_-]{1,240}$/.test(value.revision) ||
    !object(value.project) ||
    Object.keys(value.project).length !== 2 ||
    !Number.isSafeInteger(value.project.itemCount) ||
    (value.project.itemCount as number) < 0 ||
    !(value.project.activeItemId === null || id(value.project.activeItemId))
  )
    return {
      code: "PROTOCOL_MISMATCH",
      message: "A complete, current project inspection is required.",
      retryable: false,
      partialChanges: false,
      hint: "Update matching panel/client builds and inspect the project again."
    };
  return undefined;
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}
function id(value: unknown): value is number {
  return positive(value) && Number.isSafeInteger(value);
}
// Optional marker counts: both absent, or integers with owned <= total.
function markerCounts(value: Record<string, unknown>, total: string): boolean {
  const all = value[total],
    owned = value.ownedMarkers;
  if (all === undefined && owned === undefined) return true;
  return (
    typeof all === "number" &&
    typeof owned === "number" &&
    Number.isSafeInteger(all) &&
    Number.isSafeInteger(owned) &&
    owned >= 0 &&
    all >= owned
  );
}
// Optional Stage 17 item 3 comp settings: absent from older hosts, present
// with these exact shapes from current ones.
function compSettingsProblem(comp: Record<string, unknown>): boolean {
  if (
    comp.background !== undefined &&
    (typeof comp.background !== "string" || !/^#[0-9a-fA-F]{6}$/.test(comp.background))
  )
    return false;
  if (comp.workArea !== undefined) {
    const area = comp.workArea;
    if (
      !object(area) ||
      Object.keys(area).length !== 2 ||
      !Number.isSafeInteger(area.startFrame) ||
      (area.startFrame as number) < 0 ||
      !Number.isSafeInteger(area.endFrame) ||
      (area.endFrame as number) <= (area.startFrame as number)
    )
      return false;
  }
  if (comp.motionBlur !== undefined && typeof comp.motionBlur !== "boolean") return false;
  if (comp.shutterAngle !== undefined && !finiteValue(comp.shutterAngle)) return false;
  if (comp.shutterPhase !== undefined && !finiteValue(comp.shutterPhase)) return false;
  return true;
}
function paintState(value: unknown, checkValue: (item: unknown) => boolean): boolean {
  if (!object(value)) return false;
  const keysCount = Object.keys(value).length;
  if (
    keysCount !== 3 &&
    !(
      keysCount === 4 &&
      typeof value.keys === "number" &&
      Number.isSafeInteger(value.keys) &&
      value.keys >= 0 &&
      value.keys > 0 === value.keyed
    )
  )
    return false;
  return (
    typeof value.keyed === "boolean" &&
    typeof value.expressionEnabled === "boolean" &&
    checkValue(value.value)
  );
}
function colourValue(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((part) => typeof part === "number" && Number.isFinite(part))
  );
}
function finiteValue(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value);
}
function nullableFiniteValue(value: unknown): boolean {
  return value === null || finiteValue(value);
}
function pairValue(value: unknown): boolean {
  return Array.isArray(value) && value.length === 2 && value.every(finiteValue);
}
function maskPathState(value: unknown): boolean {
  if (!object(value)) return false;
  const keys = Object.keys(value);
  if (
    keys.length < 4 ||
    keys.length > 6 ||
    !keys.every((key) =>
      ["vertices", "closed", "keyed", "keys", "expressionEnabled", "hash"].includes(key)
    )
  )
    return false;
  return (
    typeof value.vertices === "number" &&
    Number.isSafeInteger(value.vertices) &&
    value.vertices >= 0 &&
    typeof value.closed === "boolean" &&
    typeof value.keyed === "boolean" &&
    typeof value.expressionEnabled === "boolean" &&
    (value.keys === undefined
      ? true
      : typeof value.keys === "number" &&
        Number.isSafeInteger(value.keys) &&
        value.keys >= 0 &&
        value.keys > 0 === value.keyed) &&
    (value.hash === undefined ||
      (typeof value.hash === "string" && /^[0-9a-f]{1,16}$/.test(value.hash)))
  );
}
// A Range selector reports its percent Start/End/Offset. Expression and Wiggly
// selectors have no such properties: the host reads each as a null value that
// is neither keyed nor expression-driven, so all three are absent together.
function rangeSelectorState(selector: Record<string, unknown>): boolean {
  return (
    paintState(selector.start, finiteValue) &&
    paintState(selector.end, finiteValue) &&
    paintState(selector.offset, finiteValue)
  );
}
function absentState(value: unknown): boolean {
  return (
    object(value) &&
    Object.keys(value).length === 3 &&
    value.value === null &&
    value.keyed === false &&
    value.expressionEnabled === false
  );
}
function otherSelectorState(selector: Record<string, unknown>): boolean {
  return absentState(selector.start) && absentState(selector.end) && absentState(selector.offset);
}
export function isRangeSelector(selector: TextSelectorState): boolean {
  return selector.start.value !== null;
}
export function textAnimatorsProblem(type: unknown, value: unknown): boolean {
  if (type !== "text") return value !== null;
  const A = BATCH_CONTRACT.textAnimators;
  const limits = BATCH_CONTRACT.limits;
  if (
    !object(value) ||
    Object.keys(value).length !== 2 ||
    typeof value.complete !== "boolean" ||
    !Array.isArray(value.items) ||
    value.items.length > limits.inspectTextAnimators ||
    (!value.complete && value.items.length > 0)
  )
    return true;
  for (let i = 0; i < value.items.length; i += 1) {
    const item = value.items[i];
    if (
      !object(item) ||
      Object.keys(item).length !== 4 ||
      item.index !== i + 1 ||
      typeof item.name !== "string" ||
      item.name.length > 256 ||
      !object(item.properties) ||
      !Array.isArray(item.selectors)
    )
      return true;
    for (const key of Object.keys(item.properties)) {
      if (
        !Object.prototype.hasOwnProperty.call(A.props, key) ||
        !paintState(item.properties[key], (v) => finiteValue(v) || pairValue(v) || colourValue(v))
      )
        return true;
    }
    if (item.selectors.length > TEXT_SELECTORS_LIMIT) return true;
    for (let s = 0; s < item.selectors.length; s += 1) {
      const selector = item.selectors[s];
      if (
        !object(selector) ||
        Object.keys(selector).length !== 7 ||
        selector.index !== s + 1 ||
        (selector.basedOn !== null &&
          !(
            typeof selector.basedOn === "string" &&
            Object.prototype.hasOwnProperty.call(A.basedOnByName, selector.basedOn)
          )) ||
        (selector.units !== null &&
          !(
            typeof selector.units === "string" &&
            Object.prototype.hasOwnProperty.call(A.unitsByName, selector.units)
          )) ||
        (selector.shape !== null &&
          !(
            typeof selector.shape === "string" &&
            Object.prototype.hasOwnProperty.call(A.shapesByName, selector.shape)
          )) ||
        !(rangeSelectorState(selector) || otherSelectorState(selector))
      )
        return true;
    }
  }
  return false;
}
export function masksProblem(type: unknown, value: unknown): boolean {
  if (type === "camera" || type === "light") return value !== null;
  const { limits, masks } = BATCH_CONTRACT;
  if (
    !object(value) ||
    Object.keys(value).length !== 2 ||
    typeof value.complete !== "boolean" ||
    !Array.isArray(value.items) ||
    value.items.length > limits.inspectMasks ||
    (!value.complete && value.items.length > 0)
  )
    return true;
  for (let i = 0; i < value.items.length; i += 1) {
    const item = value.items[i];
    if (
      !object(item) ||
      Object.keys(item).length !== 8 ||
      item.index !== i + 1 ||
      typeof item.name !== "string" ||
      item.name.length > 256 ||
      typeof item.mode !== "string" ||
      !Object.prototype.hasOwnProperty.call(masks.modes, item.mode) ||
      typeof item.inverted !== "boolean" ||
      !maskPathState(item.path) ||
      !paintState(item.feather, pairValue) ||
      !paintState(item.opacity, finiteValue) ||
      !paintState(item.expansion, finiteValue)
    )
      return true;
  }
  return false;
}
// D29: the modifier item's type must match its native matchName, and every
// reported param must be one of that type's params with a readable value.
function modifierState(matchName: unknown, value: unknown): boolean {
  if (!object(value) || Object.keys(value).length !== 2) return false;
  if (typeof value.type !== "string" || !object(value.params)) return false;
  const types = BATCH_CONTRACT.shapeModifiers.types,
    spec = Object.prototype.hasOwnProperty.call(types, value.type)
      ? types[value.type as ShapeModifierType]
      : undefined;
  if (!spec || spec.matchName !== matchName) return false;
  const params = value.params as Record<string, unknown>,
    names = Object.keys(params);
  if (names.length > Object.keys(spec.params).length) return false;
  return names.every((name) => {
    if (!Object.prototype.hasOwnProperty.call(spec.params, name)) return false;
    const param = spec.params[name]!;
    const check =
      param.kind === "enum"
        ? (candidate: unknown) =>
            candidate === null ||
            (typeof candidate === "string" &&
              Object.prototype.hasOwnProperty.call(param.values ?? {}, candidate))
        : param.kind === "pair"
          ? (candidate: unknown) => candidate === null || pairValue(candidate)
          : nullableFiniteValue;
    return paintState(params[name], check);
  });
}
// The dashes group reports as one set: 1-3 pairs (each with at least one active
// dash or gap; inactive members read null) plus the offset (0 when inactive),
// with the flags of all its active children. `expressions` (newer hosts) lists
// the driven slots by field name and only appears while one is driven.
function dashesState(value: unknown): boolean {
  if (!object(value)) return false;
  const keys = Object.keys(value);
  if (
    (keys.length !== 4 && keys.length !== 5) ||
    typeof value.keyed !== "boolean" ||
    typeof value.expressionEnabled !== "boolean" ||
    !nullableFiniteValue(value.offset) ||
    !Array.isArray(value.pattern) ||
    value.pattern.length > BATCH_CONTRACT.strokeDashes.pairs.length
  )
    return false;
  if (keys.length === 5) {
    const fields = BATCH_CONTRACT.strokeDashes.slots.map((slot) => slot[0]);
    if (
      !Array.isArray(value.expressions) ||
      value.expressions.length < 1 ||
      value.expressions.length > fields.length ||
      new Set(value.expressions).size !== value.expressions.length ||
      !value.expressions.every((name) => typeof name === "string" && fields.includes(name)) ||
      value.expressionEnabled !== true
    )
      return false;
  }
  // The pattern runs to the highest active pair: an earlier pair may be fully
  // inactive (AE activates slots in any order), the last one never is. An empty
  // pattern means only the Offset slot is active, so offset is then a number.
  if (value.pattern.length === 0) return value.offset !== null;
  const last = value.pattern[value.pattern.length - 1];
  return (
    value.pattern.every(
      (pair) =>
        object(pair) &&
        Object.keys(pair).length === 2 &&
        nullableFiniteValue(pair.dash) &&
        nullableFiniteValue(pair.gap)
    ) &&
    object(last) &&
    (last.dash !== null || last.gap !== null)
  );
}
export function effectsProblem(type: unknown, value: unknown): boolean {
  if (type === "camera" || type === "light") return value !== null;
  const { limits } = BATCH_CONTRACT;
  if (
    !object(value) ||
    Object.keys(value).length !== 2 ||
    typeof value.complete !== "boolean" ||
    !Array.isArray(value.items) ||
    value.items.length > limits.inspectEffects ||
    (!value.complete && value.items.length > 0)
  )
    return true;
  return !value.items.every(
    (item) =>
      object(item) &&
      Object.keys(item).length === 2 &&
      typeof item.matchName === "string" &&
      item.matchName.length >= 1 &&
      item.matchName.length <= 256 &&
      (item.params === null ||
        (Array.isArray(item.params) &&
          item.params.length <= limits.effectParams &&
          new Set(item.params.map((param) => object(param) && param.matchName)).size ===
            item.params.length &&
          item.params.every(
            (param) =>
              object(param) &&
              Object.keys(param).length === 3 &&
              typeof param.matchName === "string" &&
              param.matchName.length >= 1 &&
              param.matchName.length <= 256 &&
              typeof param.keyed === "boolean" &&
              typeof param.expressionEnabled === "boolean"
          )))
  );
}
function vectorPathSummaryState(value: unknown): boolean {
  if (!object(value)) return false;
  const keys = Object.keys(value);
  if (
    keys.length < 4 ||
    keys.length > 6 ||
    !keys.every((key) =>
      ["vertexCount", "closed", "keyed", "keys", "expressionEnabled", "hash"].includes(key)
    )
  )
    return false;
  return (
    typeof value.vertexCount === "number" &&
    Number.isSafeInteger(value.vertexCount) &&
    value.vertexCount >= 0 &&
    typeof value.closed === "boolean" &&
    typeof value.keyed === "boolean" &&
    typeof value.expressionEnabled === "boolean" &&
    (value.keys === undefined
      ? true
      : value.keyed &&
        typeof value.keys === "number" &&
        Number.isSafeInteger(value.keys) &&
        value.keys > 0) &&
    (value.hash === undefined ||
      (typeof value.hash === "string" && /^[0-9a-f]{1,16}$/.test(value.hash)))
  );
}
export function vectorsProblem(type: unknown, value: unknown): boolean {
  if (type !== "shape") return value !== null;
  const { shapes, limits } = BATCH_CONTRACT;
  if (
    !object(value) ||
    Object.keys(value).length !== 2 ||
    typeof value.complete !== "boolean" ||
    !Array.isArray(value.items) ||
    value.items.length > limits.vectorItems ||
    (!value.complete && value.items.length > 0)
  )
    return true;
  // Pre-order: each item is the next child of an already listed group.
  const children = new Map<string, number>([["", 0]]);
  for (const item of value.items) {
    if (
      !object(item) ||
      !Array.isArray(item.path) ||
      item.path.length < 1 ||
      item.path.length > limits.vectorDepth ||
      !item.path.every((index) => id(index)) ||
      typeof item.matchName !== "string" ||
      item.matchName.length < 1 ||
      item.matchName.length > 256
    )
      return true;
    const path = item.path as number[],
      index = path[path.length - 1]!,
      parent = path.slice(0, -1).join("/");
    if (children.get(parent) !== index - 1) return true;
    children.set(parent, index);
    if (item.matchName === shapes.group) children.set(item.path.join("/"), 0);
    // A shape modifier item reports its type and the params inspection read.
    if (item.modifier !== undefined) {
      if (!modifierState(item.matchName, item.modifier)) return true;
      if (!Object.keys(item).every((key) => ["path", "matchName", "modifier"].includes(key)))
        return true;
      continue;
    }
    const requiredFields =
      item.matchName === shapes.fill
        ? ["color", "opacity"]
        : item.matchName === shapes.stroke
          ? ["color", "opacity", "width", "lineCap", "lineJoin", "miterLimit", "dashes"]
          : item.matchName === shapes.trimPaths
            ? ["start", "end", "offset"]
            : [];
    const optionalFields =
      item.matchName === shapes.fill
        ? ["fillRule"]
        : item.matchName === shapes.group
          ? ["transformExpressions"]
          : item.matchName === shapes.rect
            ? ["roundness", "size", "position"]
            : item.matchName === shapes.ellipse
              ? ["size", "position"]
              : item.matchName === shapes.polygon
                ? [
                    "starType",
                    "points",
                    "position",
                    "rotation",
                    "outerRadius",
                    "outerRoundness",
                    "innerRadius",
                    "innerRoundness"
                  ]
                : item.matchName === shapes.pathGroup
                  ? ["shape"]
                  : item.matchName === shapes.gradientFill
                    ? ["type", "start", "end", "highlightLength", "highlightAngle", "opacity"]
                    : item.matchName === shapes.gradientStroke
                      ? [
                          "type",
                          "start",
                          "end",
                          "highlightLength",
                          "highlightAngle",
                          "opacity",
                          "width",
                          "lineCap",
                          "lineJoin",
                          "miterLimit"
                        ]
                      : [];
    if (
      !Object.keys(item).every((key) =>
        ["path", "matchName", ...requiredFields, ...optionalFields].includes(key)
      )
    )
      return true;
    const presentFields = [
      ...requiredFields,
      ...optionalFields.filter((key) => item[key] !== undefined)
    ];
    if (
      item.matchName === shapes.polygon &&
      item.starType === "polygon" &&
      (item.innerRadius !== undefined || item.innerRoundness !== undefined)
    )
      return true;
    for (const field of presentFields) {
      if (field === "dashes") {
        if (item.dashes !== null && !dashesState(item.dashes)) return true;
        continue;
      }
      if (field === "fillRule") {
        if (
          typeof item.fillRule !== "string" ||
          !Object.prototype.hasOwnProperty.call(BATCH_CONTRACT.fillRules, item.fillRule)
        )
          return true;
        continue;
      }
      if (field === "starType") {
        if (
          typeof item.starType !== "string" ||
          !Object.prototype.hasOwnProperty.call(BATCH_CONTRACT.starTypes, item.starType)
        )
          return true;
        continue;
      }
      if (field === "shape") {
        if (!vectorPathSummaryState(item.shape)) return true;
        continue;
      }
      if (field === "transformExpressions") {
        const names = Object.keys(BATCH_CONTRACT.shapeGroupTransform.fields);
        if (
          !Array.isArray(item.transformExpressions) ||
          item.transformExpressions.length < 1 ||
          item.transformExpressions.length > names.length ||
          new Set(item.transformExpressions).size !== item.transformExpressions.length ||
          !item.transformExpressions.every(
            (name) => typeof name === "string" && names.includes(name)
          )
        )
          return true;
        continue;
      }
      const isGradientItem =
        item.matchName === shapes.gradientFill || item.matchName === shapes.gradientStroke;
      const check =
        field === "color"
          ? colourValue
          : field === "size" ||
              field === "position" ||
              (isGradientItem && (field === "start" || field === "end"))
            ? pairValue
            : field === "type"
              ? (candidate: unknown) =>
                  typeof candidate === "string" &&
                  Object.prototype.hasOwnProperty.call(BATCH_CONTRACT.gradientTypes, candidate)
              : field === "lineCap"
                ? (candidate: unknown) =>
                    typeof candidate === "string" &&
                    Object.prototype.hasOwnProperty.call(BATCH_CONTRACT.strokeLineCaps, candidate)
                : field === "lineJoin"
                  ? (candidate: unknown) =>
                      typeof candidate === "string" &&
                      Object.prototype.hasOwnProperty.call(
                        BATCH_CONTRACT.strokeLineJoins,
                        candidate
                      )
                  : finiteValue;
      if (!paintState(item[field], check)) return true;
    }
  }
  return false;
}
// Normalized context is intentionally independent of names, indices and localized
// display data. The executor obtains it from the authenticated read-only host.
export function contextProblem(value: unknown): AgentError | undefined {
  // The reason names the comp part or the layer id and part that failed, so a
  // refusal on a real comp can be traced to the native state that caused it.
  const invalid = (reason?: string): AgentError => ({
    code: "PROTOCOL_MISMATCH",
    message:
      "A complete, current detailed inspection is required" +
      (reason === undefined ? "." : ` (${reason} failed the inspection check).`),
    retryable: false,
    partialChanges: false,
    hint: "Update matching panel/client builds and inspect again; if it persists, report the named layer and part."
  });
  if (
    !isPlainJson(value) ||
    !object(value) ||
    value.schemaVersion !== 1 ||
    typeof value.hostSessionId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(value.hostSessionId) ||
    typeof value.revision !== "string" ||
    !/^r1-[A-Za-z0-9_-]{1,240}$/.test(value.revision)
  )
    return invalid("the session or revision");
  if (
    !object(value.comp) ||
    !id(value.comp.id) ||
    !id(value.comp.width) ||
    !id(value.comp.height) ||
    !positive(value.comp.frameRate) ||
    !positive(value.comp.frameDuration) ||
    value.comp.frameDuration < 0.000001 ||
    value.comp.frameDuration > 1000 ||
    !positive(value.comp.durationSeconds) ||
    value.comp.durationSeconds > 10000000 ||
    !Number.isSafeInteger(value.comp.layerCount) ||
    !markerCounts(value.comp, "compMarkers") ||
    !compSettingsProblem(value.comp)
  )
    return invalid("the comp settings");
  if (
    !Array.isArray(value.layers) ||
    value.layers.length > LIMITS.inspectLayers ||
    value.layers.length !== value.comp.layerCount
  )
    return invalid("the layer list");
  if (
    !Array.isArray(value.fonts) ||
    value.fonts.length > PLAN_LIMITS.fonts ||
    !value.fonts.every((font) => typeof font === "string" && font.length > 0 && font.length <= 256)
  )
    return invalid("the installed font list");
  const seen = new Set<number>();
  const parents = new Map<number, number | null>();
  for (const layer of value.layers) {
    if (!object(layer) || !id(layer.id) || seen.has(layer.id)) return invalid("a layer id");
    const at = `layer ${layer.id}: `;
    if (
      !(layer.parentId === null || id(layer.parentId)) ||
      typeof layer.type !== "string" ||
      !["text", "shape", "null", "footage", "precomp", "camera", "light"].includes(layer.type) ||
      typeof layer.locked !== "boolean" ||
      typeof layer.threeD !== "boolean" ||
      typeof layer.owned !== "boolean" ||
      (layer.type === "light"
        ? typeof layer.lightType !== "string" ||
          !LIGHT_TYPE_NAMES.includes(layer.lightType as LightTypeName)
        : layer.lightType !== null) ||
      (layer.type === "camera" ? typeof layer.oneNode !== "boolean" : layer.oneNode !== null) ||
      !markerCounts(layer, "markers") ||
      (layer.canSetCollapseTransformation !== undefined &&
        typeof layer.canSetCollapseTransformation !== "boolean") ||
      (layer.autoOrient !== undefined &&
        layer.autoOrient !== null &&
        (typeof layer.autoOrient !== "string" ||
          !Object.prototype.hasOwnProperty.call(BATCH_CONTRACT.autoOrient, layer.autoOrient))) ||
      (layer.stretch !== undefined && typeof layer.stretch !== "number") ||
      (layer.timeRemap !== undefined && typeof layer.timeRemap !== "boolean") ||
      (layer.overLimit !== undefined &&
        (!object(layer.overLimit) || typeof layer.overLimit.name !== "string")) ||
      !object(layer.timing) ||
      ![layer.timing.startSeconds, layer.timing.inSeconds, layer.timing.outSeconds].every(
        (time) => typeof time === "number" && Number.isFinite(time)
      ) ||
      !Array.isArray(layer.properties)
    )
      return invalid(at + "its type, flags, timing or markers");
    if (vectorsProblem(layer.type, layer.vectors)) return invalid(at + "shape contents");
    if (effectsProblem(layer.type, layer.effects)) return invalid(at + "effects");
    if (masksProblem(layer.type, layer.maskItems)) return invalid(at + "masks");
    if (textAnimatorsProblem(layer.type, layer.textAnimators))
      return invalid(at + "text animators");
    if (!(
      layer.trackMatte === null ||
      (object(layer.trackMatte) &&
        Object.keys(layer.trackMatte).length === 2 &&
        id(layer.trackMatte.layerId) &&
        layer.trackMatte.layerId !== layer.id &&
        typeof layer.trackMatte.type === "string" &&
        Object.prototype.hasOwnProperty.call(BATCH_CONTRACT.matteTypes, layer.trackMatte.type))
    ))
      return invalid(at + "track matte");
    seen.add(layer.id);
    parents.set(layer.id, layer.parentId as number | null);
    const paths = new Set<string>();
    for (const property of layer.properties) {
      if (
        !object(property) ||
        !Array.isArray(property.path) ||
        property.path.length !== 2 ||
        !property.path.every((part) => typeof part === "string") ||
        !Array.isArray(property.keys) ||
        property.keys.length > LIMITS.inspectKeys ||
        typeof property.expressionEnabled !== "boolean" ||
        typeof property.dimensionsSeparated !== "boolean" ||
        typeof property.canVaryOverTime !== "boolean" ||
        typeof property.rovingKeys !== "boolean" ||
        (property.curvedPath !== undefined && property.curvedPath !== true) ||
        !Object.prototype.hasOwnProperty.call(property, "value")
      )
        return invalid(at + "a transform or text property");
      const path = property.path.join("/");
      if (paths.has(path)) return invalid(at + `a duplicate ${path} property`);
      paths.add(path);
      let last = -Infinity;
      for (const key of property.keys) {
        if (
          !object(key) ||
          typeof key.timeSeconds !== "number" ||
          !Number.isFinite(key.timeSeconds) ||
          key.timeSeconds <= last ||
          !Object.prototype.hasOwnProperty.call(key, "value")
        )
          return invalid(at + `the keys of ${path}`);
        last = key.timeSeconds;
      }
    }
  }
  // A missing parent or matte in the complete comp inspection indicates inconsistent data.
  for (const layer of value.layers as LayerState[]) {
    if (layer.trackMatte !== null && !seen.has(layer.trackMatte.layerId))
      return invalid(`layer ${layer.id}: its track matte layer`);
    const visited = new Set<number>([layer.id]);
    let parent = layer.parentId;
    while (parent !== null) {
      if (!seen.has(parent) || visited.has(parent))
        return invalid(`layer ${layer.id}: its parent chain`);
      visited.add(parent);
      parent = parents.get(parent)!;
    }
  }
  return undefined;
}
