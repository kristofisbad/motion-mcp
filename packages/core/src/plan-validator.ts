import {
  BATCH_CONTRACT,
  shapeExpressionFields,
  LIMITS,
  MACRO_OPERATIONS,
  OWNER_ACTIONS,
  PROPERTY_ALIASES,
  KEY_PROPERTY_ALIASES,
  OPTION_ALIASES,
  SEPARATED_POSITION_ALIASES,
  cameraLightEditAllowed,
  transformHidden,
  optionSpec,
  propertySpec,
  threeDOnly,
  valueLengthProblem,
  TEXT_DOCUMENT_PATH,
  agentError,
  contextProblem,
  isRangeSelector,
  TEXT_SELECTORS_LIMIT,
  wildcardMatches,
  findOwnerAction,
  keyedDashes,
  planProblem,
  projectContextProblem,
  type AgentError,
  type EditPlan,
  type KeyPropertyAlias,
  type PlanOperation,
  type JsonValue,
  type PlanTrimKey,
  type PlanShapeModifierParams,
  type ShapeModifierType,
  type ShapeModifierParams,
  type LayerState,
  type LayerTarget,
  type OwnerAction,
  type PlanContext,
  type PlanKey,
  type ProjectContext,
  type PropertyState,
  type StrokeLineJoin,
  type StarType,
  type StrokeDashes,
  type VectorDashesState,
  type BatchTrimKey,
  type PlanStrokePatch,
  type VectorState,
  type EffectsState,
  type EffectTarget,
  type MaskItemsState,
  type MaskKeyProperty,
  type MaskTarget,
  type TextAnimatorsState,
  type PlanAnimatorTarget,
  type CopyLayerTarget,
  type GradientType
} from "@motion-mcp/contracts";
import { EFFECT_CATALOG } from "@motion-mcp/contracts/effects";
import { MotionAgentError } from "./errors";
import { expandPlan } from "./plan-expander";
import { resolvePlanEffects } from "./plan-effects";
import {
  describeRevisionMismatch,
  isProjectRevisionForComp,
  PROJECT_REVISION_FOR_COMP_MESSAGE
} from "./stale-state";
import { expressionsEnabled } from "./settings";

export const EXPRESSIONS_OFF_HINT =
  'Expressions are off. Only the owner can turn them on: add "expressions": true to settings.json in the Motion MCP user data folder, then restart the panel or MCP server.';

function targetIdentity(target: LayerTarget): string {
  return "id" in target ? "id:" + target.id : "ref:" + target.ref;
}

function normalizeFontName(name: string): string {
  const stripped = name
    .trim()
    .replace(/(?:PS|MT)+(?=[-\s]|$)/gi, "")
    .replace(/[\s-]+/g, "")
    .toLowerCase();
  return stripped.length > 0 ? stripped : name.replace(/[\s-]+/g, "").toLowerCase();
}

const REGULAR_FONT_SUFFIXES = new Set(["", "regular", "roman", "book", "normal"]);

export function suggestInstalledFonts(
  requested: string,
  installed: readonly string[],
  limit = 5
): string[] {
  const query = normalizeFontName(requested);
  if (query.length === 0) return [];
  const seen = new Set<string>();
  const matches: { name: string; tier: number; normLen: number }[] = [];
  for (const name of installed) {
    if (seen.has(name)) continue;
    const norm = normalizeFontName(name);
    if (!norm.includes(query)) continue;
    seen.add(name);
    let tier = 3;
    if (norm === query) tier = 0;
    else if (norm.startsWith(query)) {
      const rest = norm.slice(query.length);
      tier = REGULAR_FONT_SUFFIXES.has(rest) ? 1 : 2;
    }
    matches.push({ name, tier, normLen: norm.length });
  }
  matches.sort((a, b) => a.tier - b.tier || a.normLen - b.normLen || a.name.localeCompare(b.name));
  return matches.slice(0, limit).map((entry) => entry.name);
}

function missingFontHint(requested: string, installed: readonly string[]): string | undefined {
  const matches = suggestInstalledFonts(requested, installed);
  return matches.length > 0
    ? "Installed matches: " + matches.join(", ") + ". Use one exactly."
    : undefined;
}
// Every key of a dash set's keyed slots (D20), for frame bounds.
function dashKeys(dashes: StrokeDashes): BatchTrimKey[] {
  const keys: BatchTrimKey[] = [];
  for (const pair of dashes.pattern)
    for (const slot of [pair.dash, pair.gap]) if (Array.isArray(slot)) keys.push(...slot);
  if (Array.isArray(dashes.offset)) keys.push(...dashes.offset);
  return keys;
}
interface Model {
  state: LayerState;
  parent: string | null;
  // Identity of this layer's track matte layer.
  matte: string | null;
  alive: boolean;
  // Root shape contents in native order; "incomplete" refuses paint edits.
  vectors: VectorNode[] | "incomplete" | null;
  // Effects in native order; "incomplete" refuses effect edits, null: none possible.
  effects: EffectSlot[] | "incomplete" | null;
  // Masks in native order; "incomplete" refuses mask edits, null: cameras/lights.
  masks: MaskSlot[] | "incomplete" | null;
  // Text animators in native order; "incomplete" refuses animator edits,
  // null: non-text layers.
  animators: AnimatorSlot[] | "incomplete" | null;
  // A precomp layer created in this plan whose comp received non-owned layers.
  userContent?: boolean;
  // A layer created in this plan whose native source is a single frame (a solid,
  // a still image or an adjustment layer): AE cannot time-remap it.
  stillSource?: boolean | undefined;
  // A layer created in this plan (or inspected) backed by a SolidSource:
  // replaceSource refuses solids and adjustment layers.
  solidSource?: boolean | undefined;
}
// token: "i:<n>" for the n-th inspected mask, "r:<ref>" for addMask refs.
interface MaskSlot {
  token: string;
  path: { keyed: boolean; expressionEnabled: boolean };
  feather: { keyed: boolean; expressionEnabled: boolean };
  opacity: { keyed: boolean; expressionEnabled: boolean };
  expansion: { keyed: boolean; expressionEnabled: boolean };
}
// token: "i:<n>" for the n-th inspected effect, "r:<ref>" for addEffect refs.
// params: settable params by matchName, null outside the catalog.
interface EffectSlot {
  token: string;
  matchName: string;
  params: Map<string, { keyed: boolean; expressionEnabled: boolean }> | null;
}
// Expression use is off unless the owner enabled it (D15): refused before any inspection check.
function expressionsGateProblem(plan: EditPlan): AgentError | undefined {
  if (expressionsEnabled()) return undefined;
  for (const [operationIndex, op] of plan.operations.entries()) {
    if (op.op === "setExpression")
      return agentError(
        "UNSUPPORTED",
        "setExpression is off: AI-written expressions are not enabled.",
        {
          operationIndex,
          hint: EXPRESSIONS_OFF_HINT
        }
      );
    if (op.op === "addTextAnimator" && op.selector !== undefined && "expression" in op.selector)
      return agentError(
        "UNSUPPORTED",
        "addTextAnimator: an expression selector is off: AI-written expressions are not enabled.",
        { operationIndex, hint: EXPRESSIONS_OFF_HINT }
      );
    if (op.op === "copyAnimation" && op.expressions === true)
      return agentError(
        "UNSUPPORTED",
        "copyAnimation: expressions are not copied while expressions are off.",
        { operationIndex, hint: EXPRESSIONS_OFF_HINT }
      );
  }
  return undefined;
}
export function effectSlots(state: EffectsState | null): Model["effects"] {
  if (state === null) return null;
  if (!state.complete) return "incomplete";
  return state.items.map((item, index) => ({
    token: "i:" + (index + 1),
    matchName: item.matchName,
    params:
      item.params === null
        ? null
        : new Map(
            item.params.map((param) => [
              param.matchName,
              { keyed: param.keyed, expressionEnabled: param.expressionEnabled }
            ])
          )
  }));
}
const SEALED_EFFECTS_MESSAGE =
  "applyPreset adds effects this plan cannot address; apply it last on the layer and inspect it again before editing its effects.";
const CAMERA_LIGHT_HINT =
  "Cameras and lights take rename, enabled, timing, order, parenting, duplicate, delete, key retiming, separate dimensions, markers, non-AV switches, and position, anchorPoint (the point of interest), rotation, rotationX, rotationY and orientation edits.";
const THREE_D_ONLY_HINT =
  "Switch the layer to 3D first: setLayerSwitches {switches: {threeD: true}}, in this plan or an earlier one.";
function spatialState(state: LayerState): boolean {
  return state.threeD || state.type === "camera" || state.type === "light";
}
// Models AE's 3D switch: on adds Z (0, scale 100) and the 3D rotations; off
// drops Z and them for good (AE 26.5: switching on again reads Z 0).
function setThreeD(state: LayerState, on: boolean): void {
  if (state.threeD === on) return;
  state.threeD = on;
  const resize = (value: unknown, z: number) =>
    Array.isArray(value) ? (on ? [value[0], value[1], z] : value.slice(0, 2)) : value;
  for (const property of state.properties) {
    const spec = propertySpec(property.path);
    if (!spec || !("threeDDimensions" in spec)) continue;
    const z = property.path[1] === "ADBE Scale" ? 100 : 0;
    property.value = resize(property.value, z) as PropertyState["value"];
    for (const key of property.keys) key.value = resize(key.value, z) as typeof key.value;
  }
  if (!on) state.properties = state.properties.filter((entry) => !threeDOnly(entry.path));
  else
    for (const spec of BATCH_CONTRACT.threeDProperties)
      state.properties.push({
        path: [...spec.path],
        value: spec.dimensions === 1 ? 0 : [0, 0, 0],
        keys: [],
        expressionEnabled: false,
        dimensionsSeparated: false,
        canVaryOverTime: true,
        rovingKeys: false
      });
}
function addedEffect(matchName: string, token: string): EffectSlot {
  const effect = EFFECT_CATALOG.effects.find((entry) => entry.matchName === matchName);
  return {
    token,
    matchName,
    params: new Map(
      (effect?.params ?? []).map((param) => [
        param.matchName,
        { keyed: false, expressionEnabled: false }
      ])
    )
  };
}
function effectToken(target: EffectTarget): string {
  return "ref" in target ? "r:" + target.ref : "i:" + target.index;
}
export function maskSlots(state: MaskItemsState | null): Model["masks"] {
  if (state === null) return null;
  if (!state.complete) return "incomplete";
  return state.items.map((item) => ({
    token: "i:" + item.index,
    path: { keyed: item.path.keyed, expressionEnabled: item.path.expressionEnabled },
    feather: { keyed: item.feather.keyed, expressionEnabled: item.feather.expressionEnabled },
    opacity: { keyed: item.opacity.keyed, expressionEnabled: item.opacity.expressionEnabled },
    expansion: { keyed: item.expansion.keyed, expressionEnabled: item.expansion.expressionEnabled }
  }));
}
function addedMaskSlot(token: string): MaskSlot {
  return {
    token,
    path: { keyed: false, expressionEnabled: false },
    feather: { keyed: false, expressionEnabled: false },
    opacity: { keyed: false, expressionEnabled: false },
    expansion: { keyed: false, expressionEnabled: false }
  };
}
function maskToken(target: MaskTarget): string {
  return "ref" in target ? "r:" + target.ref : "i:" + target.index;
}
// token: "i:<n>" for the n-th inspected animator, "r:<ref>" for addTextAnimator refs.
interface AnimatorSlot {
  token: string;
  name: string;
  selectors: AnimatorSelector[];
}
type SelectorField = "start" | "end" | "offset";
// Start, End and Offset each hold their own keys and expression.
interface AnimatorSelector extends Record<SelectorField, PaintFlag> {
  range: boolean;
}
function selectorFlag(state: PaintFlag = { keyed: false, expressionEnabled: false }): PaintFlag {
  return { keyed: state.keyed, expressionEnabled: state.expressionEnabled };
}
export function animatorSlots(state: TextAnimatorsState | null): Model["animators"] {
  if (state === null) return null;
  if (!state.complete) return "incomplete";
  return state.items.map((item) => ({
    token: "i:" + item.index,
    name: item.name,
    selectors: item.selectors.map((selector) => ({
      range: isRangeSelector(selector),
      start: selectorFlag(selector.start),
      end: selectorFlag(selector.end),
      offset: selectorFlag(selector.offset)
    }))
  }));
}
function animatorToken(target: PlanAnimatorTarget): string {
  return "ref" in target ? "r:" + target.ref : "i:" + target.index;
}
type PaintField =
  | "color"
  | "opacity"
  | "width"
  | "lineCap"
  | "lineJoin"
  | "miterLimit"
  | "dashes"
  | "roundness"
  | "size"
  | "position"
  | "points"
  | "rotation"
  | "outerRadius"
  | "innerRadius"
  | "outerRoundness"
  | "innerRoundness"
  | "path"
  | "start"
  | "end"
  | "offset"
  | "type"
  | "highlightLength"
  | "highlightAngle";
interface PaintFlag {
  keyed: boolean;
  expressionEnabled: boolean;
}
// One dash slot: active only while AE shows it (canSetExpression), and each
// active slot carries its own expression (AE 2026 probe).
interface DashSlotFlag {
  active: boolean;
  expressionEnabled: boolean;
}
// The dashes group model: per-slot state is the source of truth; the aggregate
// expressionEnabled flag is recomputed from it.
interface DashesPaint extends PaintFlag {
  slots: Record<string, DashSlotFlag>;
}
interface VectorNode {
  matchName: string;
  children?: VectorNode[];
  paint?: Partial<Record<PaintField, PaintFlag>> & { dashes?: DashesPaint };
  lineJoin?: StrokeLineJoin;
  starType?: StarType;
  // D33: a gradient's static type; null when keyed, expression-driven or unread.
  gradientType?: GradientType | null;
  // A shape group's transform values by setExpression field name (all seven
  // take expressions, AE 2026); only their driven state is modeled.
  transform?: Record<string, { expressionEnabled: boolean }>;
  // Stage 17 item 7 (D29): a shape modifier's type and readable param state.
  modifier?: {
    type: ShapeModifierType;
    params: Record<string, { value: JsonValue; keyed: boolean; expressionEnabled: boolean }>;
  };
}
const SHAPES = BATCH_CONTRACT.shapes;
const SHAPE_MODIFIERS = BATCH_CONTRACT.shapeModifiers.types;
// The seven dash slots by setExpression field name, in native order (D20
// extension: each active slot carries its own expression, AE 2026).
const DASH_SLOT_FIELDS: readonly string[] = BATCH_CONTRACT.strokeDashes.slots.map(
  (slot) => slot[0]
);
const GROUP_TRANSFORM_FIELDS: readonly string[] = Object.keys(
  BATCH_CONTRACT.shapeGroupTransform.fields
);
function isDashSlotField(property: string): boolean {
  return DASH_SLOT_FIELDS.includes(property);
}
function isGroupTransformField(property: string): boolean {
  return GROUP_TRANSFORM_FIELDS.includes(property);
}
// Fresh per-slot dash state: every slot inactive and undriven; a dashes set
// activates pair n's dash and gap, and the offset only when the set names it.
function dashSlotsFromSet(dashes: StrokeDashes | null | undefined): Record<string, DashSlotFlag> {
  const slots: Record<string, DashSlotFlag> = {};
  for (const field of DASH_SLOT_FIELDS) slots[field] = { active: false, expressionEnabled: false };
  if (dashes) {
    dashes.pattern.forEach((_pair, index) => {
      slots[DASH_SLOT_FIELDS[index * 2]!]!.active = true;
      slots[DASH_SLOT_FIELDS[index * 2 + 1]!]!.active = true;
    });
    if (dashes.offset !== undefined) slots["dashOffset"]!.active = true;
  }
  return slots;
}
// Per-slot state from an inspection: a slot is active while its value reads
// non-null; the driven list names the driven slots. An older host omits the
// list, so the aggregate flag then marks every active slot as driven (the host
// preflight stays authoritative for the exact slot).
function dashSlotsFromInspection(
  dashes: VectorDashesState | null | undefined
): Record<string, DashSlotFlag> {
  const slots = dashSlotsFromSet(null);
  if (!dashes) return slots;
  dashes.pattern.forEach((pair, index) => {
    if (pair.dash !== null) slots[DASH_SLOT_FIELDS[index * 2]!]!.active = true;
    if (pair.gap !== null) slots[DASH_SLOT_FIELDS[index * 2 + 1]!]!.active = true;
  });
  if (dashes.offset !== null) slots["dashOffset"]!.active = true;
  const driven =
    dashes.expressions ??
    (dashes.expressionEnabled ? DASH_SLOT_FIELDS.filter((field) => slots[field]!.active) : []);
  for (const field of driven) if (slots[field]) slots[field]!.expressionEnabled = true;
  return slots;
}
// The aggregate flag is recomputed from the per-slot state.
function recomputeDashesExpression(dashes: DashesPaint): void {
  dashes.expressionEnabled = Object.values(dashes.slots).some((slot) => slot.expressionEnabled);
}
// A group's seven transform values, none driven (a native group always has them).
function freshGroupTransform(): Record<string, { expressionEnabled: boolean }> {
  const transform: Record<string, { expressionEnabled: boolean }> = {};
  for (const field of GROUP_TRANSFORM_FIELDS) transform[field] = { expressionEnabled: false };
  return transform;
}
// A polystar's Star Type decides whether the inner-radius fields exist; when
// inspection could not read it, they refuse rather than assume polygon mode.
const STAR_ONLY_GEOMETRY_FIELDS: readonly string[] = (
  BATCH_CONTRACT.shapeGeometry.fields.star as readonly string[]
).filter(
  (field) => !(BATCH_CONTRACT.shapeGeometry.fields.polygon as readonly string[]).includes(field)
);
// Rebuild the inspected pre-order list as a tree so additions shift siblings.
export function vectorTree(state: VectorState | null): Model["vectors"] {
  if (state === null) return null;
  if (!state.complete) return "incomplete";
  const root: VectorNode[] = [];
  const groups = new Map<string, VectorNode[]>([["", root]]);
  for (const item of state.items) {
    const node: VectorNode = { matchName: item.matchName };
    if (item.lineJoin) node.lineJoin = item.lineJoin.value;
    if (item.starType) node.starType = item.starType;
    if (item.matchName === SHAPES.gradientFill || item.matchName === SHAPES.gradientStroke)
      node.gradientType =
        item.type && !item.type.keyed && !item.type.expressionEnabled
          ? (item.type.value as GradientType)
          : null;
    if (item.modifier)
      node.modifier = {
        type: item.modifier.type,
        params: Object.fromEntries(
          Object.entries(item.modifier.params).map(([name, param]) => [
            name,
            {
              value: param.value,
              keyed: param.keyed,
              expressionEnabled: param.expressionEnabled
            }
          ])
        )
      };
    for (const field of [
      "color",
      "opacity",
      "width",
      "lineCap",
      "lineJoin",
      "miterLimit",
      "roundness",
      "size",
      "position",
      "points",
      "rotation",
      "outerRadius",
      "innerRadius",
      "outerRoundness",
      "innerRoundness",
      "start",
      "end",
      "offset",
      "type",
      "highlightLength",
      "highlightAngle"
    ] as const) {
      const paint = item[field];
      if (paint)
        node.paint = {
          ...node.paint,
          [field]: { keyed: paint.keyed, expressionEnabled: paint.expressionEnabled }
        };
    }
    // An empty dashes group is writable (setting dashes creates the pairs), so
    // it always has a model entry even when the inspection reports null.
    const dashState = item.dashes;
    const dashSlots = dashSlotsFromInspection(dashState);
    const dashesPaint: DashesPaint = {
      keyed: dashState ? dashState.keyed : false,
      expressionEnabled: false,
      slots: dashSlots
    };
    recomputeDashesExpression(dashesPaint);
    node.paint = { ...node.paint, dashes: dashesPaint };
    if (item.shape)
      node.paint = {
        ...node.paint,
        path: { keyed: item.shape.keyed, expressionEnabled: item.shape.expressionEnabled }
      };
    if (item.matchName === SHAPES.group) {
      node.children = [];
      groups.set(item.path.join("/"), node.children);
      // A group always has its seven transform values; the inspection lists
      // the driven ones (older hosts omit the list, so none read as driven).
      const driven = item.transformExpressions ?? [];
      node.transform = {};
      for (const field of GROUP_TRANSFORM_FIELDS)
        node.transform[field] = { expressionEnabled: driven.includes(field) };
    }
    groups.get(item.path.slice(0, -1).join("/"))!.push(node);
  }
  return root;
}
function trimNode(trim?: { start?: unknown; end?: unknown; offset?: unknown }): VectorNode {
  return {
    matchName: SHAPES.trimPaths,
    paint: {
      start: { keyed: Array.isArray(trim?.start), expressionEnabled: false },
      end: { keyed: Array.isArray(trim?.end), expressionEnabled: false },
      offset: { keyed: Array.isArray(trim?.offset), expressionEnabled: false }
    }
  };
}
// The plan's optional-value form to the batch's: pairs become two-element
// tuples, named-ease keys become batch keys. planProblem checked names and bounds.
function normalizedModifierParams(params: PlanShapeModifierParams): ShapeModifierParams {
  const out: ShapeModifierParams = {};
  for (const [name, value] of Object.entries(params))
    out[name] = Array.isArray(value)
      ? typeof value[0] === "number"
        ? [(value as number[])[0]!, (value as number[])[1]!]
        : (value as PlanTrimKey[]).map((key) => ({
            frame: key.frame,
            value: key.value,
            ease: key.ease
          }))
      : value;
  return out;
}
// D29: a freshly added modifier starts from AE's own defaults; params the plan
// set override them (a keys array makes the param keyed).
function modifierNode(type: ShapeModifierType, params: ShapeModifierParams): VectorNode {
  const spec = SHAPE_MODIFIERS[type];
  const out: VectorNode = { matchName: spec.matchName, modifier: { type, params: {} } };
  for (const [name, param] of Object.entries(spec.params))
    out.modifier!.params[name] = {
      value: structuredClone(param.default),
      keyed: false,
      expressionEnabled: false
    };
  for (const [name, value] of Object.entries(params)) {
    const param = out.modifier!.params[name]!;
    if (Array.isArray(value) && typeof (value as unknown[])[0] === "object") {
      const keys = value as { value: number }[];
      param.keyed = true;
      param.value = keys[0]!.value;
    } else param.value = structuredClone(value as JsonValue);
  }
  return out;
}
function paintNode(
  kind: "fill" | "stroke",
  lineJoin?: StrokeLineJoin,
  dashes?: StrokeDashes | null
): VectorNode {
  const paint = { keyed: false, expressionEnabled: false };
  return {
    matchName: SHAPES[kind],
    ...(kind === "stroke" ? { lineJoin: lineJoin ?? "miter" } : {}),
    paint:
      kind === "fill"
        ? { color: paint, opacity: paint }
        : {
            color: paint,
            opacity: paint,
            width: paint,
            lineCap: paint,
            lineJoin: paint,
            miterLimit: paint,
            // A fresh stroke's dash slots activate only from its own set.
            dashes: {
              keyed: keyedDashes(dashes),
              expressionEnabled: false,
              slots: dashSlotsFromSet(dashes)
            }
          }
  };
}
function isGradientFieldKeyed(field: string, value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  if (field === "start" || field === "end")
    return value.length > 0 && typeof value[0] === "object" && value[0] !== null;
  return true;
}
function gradientNode(kind: "fill" | "stroke", patch: Record<string, unknown>): VectorNode {
  const state = (field: string) => ({
    keyed: isGradientFieldKeyed(field, patch[field]),
    expressionEnabled: false
  });
  return {
    matchName: kind === "fill" ? SHAPES.gradientFill : SHAPES.gradientStroke,
    gradientType: (patch.type as GradientType | undefined) ?? "linear",
    ...(kind === "stroke"
      ? { lineJoin: (patch.lineJoin as StrokeLineJoin | undefined) ?? "miter" }
      : {}),
    paint:
      kind === "fill"
        ? {
            type: state("type"),
            start: state("start"),
            end: state("end"),
            highlightLength: state("highlightLength"),
            highlightAngle: state("highlightAngle"),
            opacity: state("opacity")
          }
        : {
            type: state("type"),
            start: state("start"),
            end: state("end"),
            highlightLength: state("highlightLength"),
            highlightAngle: state("highlightAngle"),
            opacity: state("opacity"),
            width: state("width"),
            lineCap: state("lineCap"),
            lineJoin: state("lineJoin"),
            miterLimit: state("miterLimit")
          }
  };
}
// D33: After Effects hides Highlight Length/Angle unless the type is radial, so
// a highlight write needs the type radial after the patch (mirrors the host).
function gradientHighlightProblem(
  patch: Record<string, unknown>,
  current: GradientType | null | undefined
): string | undefined {
  if (patch.highlightLength === undefined && patch.highlightAngle === undefined) return undefined;
  if (((patch.type as GradientType | undefined) ?? current) === "radial") return undefined;
  return 'highlightLength and highlightAngle apply only to radial gradients; After Effects hides them on linear ones. Set type "radial" in the same patch.';
}
// Shared miterLimit guard reused by setStroke and setGradient (D20, D33).
function validateMiterLimitPatch(
  patch: { lineJoin?: StrokeLineJoin; miterLimit?: number },
  node: VectorNode,
  reject: (code: AgentError["code"], message: string, hint?: string) => never
): void {
  if (patch.miterLimit === undefined) return;
  const resultingJoin = patch.lineJoin ?? node.lineJoin;
  if (resultingJoin !== "miter") reject("INVALID_VALUE", "miterLimit needs lineJoin miter.");
  // A keyed or expression-driven join can leave Miter at another frame.
  const join = node.paint?.lineJoin;
  if (patch.lineJoin === undefined && (!join || join.keyed || join.expressionEnabled))
    reject("INVALID_VALUE", "miterLimit needs a static miter lineJoin.");
}
export function defaultProperties(
  position: [number, number],
  anchorPoint: [number, number] = [0, 0],
  opacity = 100
): PropertyState[] {
  const values = [anchorPoint, position, [100, 100], 0, opacity];
  return BATCH_CONTRACT.properties.map((spec, index) => ({
    path: [...spec.path],
    value: values[index]!,
    keys: [],
    expressionEnabled: false,
    dimensionsSeparated: false,
    canVaryOverTime: true,
    rovingKeys: false
  }));
}
// A created camera's or light's transform properties: the five base paths as
// [x, y, z] (cameras and lights are spatial) plus the 3D rotations.
function cameraLightTransformProperties(
  position: [number, number, number],
  anchorPoint: [number, number, number]
): PropertyState[] {
  const values: PropertyState["value"][] = [anchorPoint, position, [100, 100, 100], 0, 100];
  return [
    ...BATCH_CONTRACT.properties.map((spec, index) => ({
      path: [...spec.path],
      value: values[index]!,
      keys: [],
      expressionEnabled: false,
      dimensionsSeparated: false,
      canVaryOverTime: true,
      rovingKeys: false
    })),
    ...BATCH_CONTRACT.threeDProperties.map((spec) => ({
      path: [...spec.path],
      value: spec.dimensions === 1 ? 0 : ([0, 0, 0] as [number, number, number]),
      keys: [],
      expressionEnabled: false,
      dimensionsSeparated: false,
      canVaryOverTime: true,
      rovingKeys: false
    }))
  ];
}
// A created camera's or light's option properties with AE's fresh defaults
// (the host writes zoom/position/point of interest, intensity and color
// explicitly; the rest keep AE's defaults). Values matter for validation
// only where a rule reads them (lightFalloff for the falloff options).
function createdOptionProperties(
  on: "camera" | "light",
  defaults: Record<string, number | string>
): PropertyState[] {
  return BATCH_CONTRACT.optionProperties
    .filter((spec) => spec.on === on)
    .map((spec) => ({
      path: [...spec.path],
      value: defaults[spec.path[1]] ?? (spec.dimensions === 1 ? 0 : [0, 0, 0]),
      keys: [],
      expressionEnabled: false,
      dimensionsSeparated: false,
      canVaryOverTime: !("static" in spec && spec.static === true),
      rovingKeys: false
    }));
}
// Semantic preflight against an inspected snapshot, never an AE mutation. The
// independent native preflight repeats authority checks at dispatch time.
export function validatePlan(
  plan: unknown,
  inspection: PlanContext | ProjectContext,
  ownerActions: readonly OwnerAction[] = OWNER_ACTIONS
): AgentError | undefined {
  try {
    plan = resolvePlanEffects(plan);
  } catch (error) {
    if (!(error instanceof MotionAgentError)) throw error;
    return error.detail;
  }
  const issue = planProblem(plan, ownerActions);
  if (issue) return issue;
  const typed = plan as EditPlan;
  // Stage 3: a template use reaches here only when the caller skipped the
  // server's expansion step; refuse instead of validating it as an edit.
  const templateIndex = typed.operations.findIndex((op) => op.op === "applyTemplate");
  if (templateIndex >= 0)
    return agentError(
      "UNSUPPORTED",
      "applyTemplate must be expanded first: apply the plan through ae_apply_plan, which expands templates before validating.",
      { operationIndex: templateIndex }
    );
  const gate = expressionsGateProblem(typed);
  if (gate) return gate;
  if ("project" in typed.target !== "project" in inspection)
    return agentError(
      "VALIDATION_FAILED",
      "Project plans need a project inspection; comp plans need a comp inspection."
    );
  if ("project" in inspection) {
    // Project plans contain createComp, copyAnimation, copyEffects or recolor.
    const problem = projectContextProblem(inspection);
    if (problem) return problem;
    if (typed.target.expectRevision === inspection.revision) return undefined;
    const diff = describeRevisionMismatch(typed.target.expectRevision, inspection.revision);
    return agentError(
      "STALE_STATE",
      diff
        ? "The plan revision does not match its inspection (" + diff + " changed)."
        : "The plan revision does not match its inspection.",
      {
        hint: "Nothing was changed. Call ae_status or ae_list_comps for the current projectRevision and resubmit."
      }
    );
  }
  const context: PlanContext = inspection;
  const structural = contextProblem(context);
  if (structural) return structural;
  if (!("compId" in typed.target) || typed.target.compId !== context.comp.id)
    return agentError("COMP_NOT_FOUND", "The plan targets a different comp than the inspection.");
  if (typed.target.expectRevision !== context.revision) {
    if (isProjectRevisionForComp(typed.target.expectRevision, context.revision)) {
      return agentError("STALE_STATE", PROJECT_REVISION_FOR_COMP_MESSAGE, {
        hint:
          "Nothing was changed. Use data.createdCompRevisions[" +
          context.comp.id +
          "] from the createComp result or call ae_inspect_comp for comp " +
          context.comp.id +
          " and resubmit with its revision."
      });
    }
    const diff = describeRevisionMismatch(typed.target.expectRevision, context.revision);
    return agentError(
      "STALE_STATE",
      diff
        ? "The plan revision does not match its inspection (" + diff + " changed)."
        : "The plan revision does not match its inspection.",
      {
        hint:
          "Nothing was changed. Every applied plan (in any comp) and every edit in AE changes the revision. Call ae_inspect_comp for comp " +
          context.comp.id +
          " again and resubmit with its revision; inspect layers again only if they may have been edited."
      }
    );
  }
  if (typed.operations.some((op) => (MACRO_OPERATIONS as readonly string[]).includes(op.op))) {
    let expanded: EditPlan;
    try {
      expanded = expandPlan(typed, context).plan;
    } catch (error) {
      if (!(error instanceof MotionAgentError)) throw error;
      return error.detail;
    }
    return validatePlan(expanded, context, ownerActions);
  }
  const models = new Map<string, Model>(
    context.layers.map((state) => [
      "id:" + state.id,
      {
        state: structuredClone(state),
        parent: state.parentId === null ? null : "id:" + state.parentId,
        matte: state.trackMatte === null ? null : "id:" + state.trackMatte.layerId,
        alive: true,
        vectors: vectorTree(state.vectors),
        effects: effectSlots(state.effects),
        masks: maskSlots(state.maskItems),
        animators: animatorSlots(state.textAnimators)
      }
    ])
  );
  // A precompose moveAttributes: false ref names its kept layer: both targets
  // share one identity, so per-layer state never splits between them.
  const keptAliases = new Map<string, string>();
  const overLimit = new Map(
    context.layers.flatMap((layer) =>
      layer.overLimit ? [[layer.id, layer.overLimit] as const] : []
    )
  );
  // Every layer an operation names passes here, so a layer whose keys were not
  // read refuses before any rule can take it for an unkeyed one.
  const refuseUnread = (id: number): void => {
    const limit = overLimit.get(id);
    if (limit?.keys)
      reject(
        "LIMIT_EXCEEDED",
        `Layer ${id} ("${limit.name}") has ${limit.keys.count} keys on ${limit.keys.path}, more than the ${LIMITS.inspectKeys} an inspection reads, so a plan cannot use it. Plans that leave this layer out still work.`
      );
  };
  const layerIdentity = (target: LayerTarget): string => {
    if ("id" in target) refuseUnread(target.id);
    const identity = targetIdentity(target);
    return keptAliases.get(identity) ?? identity;
  };
  // Stage 17 item 4 (D27): layers separated earlier in this plan, and the
  // synthetic X/Y child states synthesized for already-separated layers
  // (the normalized inspection reports the leader's dimensionsSeparated flag
  // only; child keys stay native-preflight authority).
  const separatedInPlan = new Set<string>();
  // Layers whose 3D switch this plan changes; the host copies natively, so
  // copyAnimation needs their final state first.
  const switchedInPlan = new Set<LayerState>();
  const syntheticChildren = new Set<string>();
  // Material options inspection lists only when they differ from the default,
  // are keyed or carry an expression; an absent one synthesizes as the
  // default, unkeyed (the host preflight is authoritative for inspected layers).
  const ensureOptionChild = (model: Model, childPath: string[]) => {
    let child = model.state.properties.find(
      (entry) => entry.path.join("/") === childPath.join("/")
    );
    if (!child) {
      const spec = optionSpec(childPath)!;
      child = {
        path: [...childPath],
        value: "default" in spec ? spec.default : 0,
        keys: [],
        expressionEnabled: false,
        dimensionsSeparated: false,
        canVaryOverTime: !("static" in spec && spec.static === true),
        rovingKeys: false
      };
      model.state.properties.push(child);
    }
    return child;
  };
  const ensureSeparatedChild = (model: Model, identity: string, childPath: string[]) => {
    let child = model.state.properties.find(
      (entry) => entry.path.join("/") === childPath.join("/")
    );
    if (!child) {
      const position = model.state.properties.find(
        (entry) => entry.path.join("/") === PROPERTY_ALIASES.position.join("/")
      );
      child = {
        path: [...childPath],
        value: 0,
        keys: [],
        expressionEnabled: position?.expressionEnabled ?? false,
        dimensionsSeparated: false,
        canVaryOverTime: position?.canVaryOverTime ?? true,
        rovingKeys: false
      };
      model.state.properties.push(child);
      syntheticChildren.add(identity + "/" + childPath.join("/"));
    }
    return child;
  };
  for (const [identity, model] of models) {
    const position = model.state.properties.find(
      (entry) => entry.path.join("/") === PROPERTY_ALIASES.position.join("/")
    );
    if (position?.dimensionsSeparated) {
      ensureSeparatedChild(model, identity, [...SEPARATED_POSITION_ALIASES.positionX]);
      ensureSeparatedChild(model, identity, [...SEPARATED_POSITION_ALIASES.positionY]);
      if (spatialState(model.state))
        ensureSeparatedChild(model, identity, [...SEPARATED_POSITION_ALIASES.positionZ]);
    }
  }
  let layerCount = context.comp.layerCount;
  // Inspection supplies times/values, not native control handles. Track custom
  // speeds introduced in this plan; native preflight also checks existing ones.
  // Layers whose effect stack applyPreset changed by an unknown set of effects.
  const sealedEffects = new Set<string>();
  // Layers locked by setLayerSwitches {locked: true} in this plan: no later op may target them.
  const lockedInPlan = new Set<string>();
  // D30: key retiming (offsetKeys/scaleKeyTiming) and Time Remapping key writes
  // are mutually exclusive per layer, whichever comes first.
  const retimed = new Set<string>();
  const remapped = new Set<string>();
  // D30: layers whose Time Remapping switch this plan turns on. AE takes their
  // duration from the remap keys, so setTimeStretch cannot rescale them exactly.
  const remapOn = new Set<string>();
  const stretched = new Set<string>();
  // Layers this plan leaves at a stretch other than 100, their clones included.
  const offSpeed = new Set<string>();
  const customEasing = new Map<
    PropertyState,
    { timeSeconds: number; key: Extract<PlanKey, { ease: "custom" }> }[]
  >();
  function reject(code: AgentError["code"], message: string, hint?: string): never {
    throw new MotionAgentError(agentError(code, message, hint ? { hint } : {}));
  }
  // Lights whose falloff keys were removed: AE keeps the value at the current
  // time, which is not modelled, so the falloff options wait for a new write.
  const falloffUnknown = new WeakSet<LayerState>();
  // Lens, light and material options and the transforms of cameras and lights:
  // the layer must show the property, and the option must take the operation.
  function checkPropertyShown(op: PlanOperation, name: KeyPropertyAlias, state: LayerState): void {
    const path = KEY_PROPERTY_ALIASES[name];
    const option = optionSpec(path);
    const light = state.lightType ?? "";
    if (option === undefined) {
      if (transformHidden(state, path))
        reject(
          "UNSUPPORTED",
          name + " is hidden on this " + (state.oneNode ? "one-node camera." : light + " light.")
        );
      return;
    }
    const kind = state.type === "camera" || state.type === "light" ? state.type : "material";
    if (option.on !== kind)
      reject(
        "UNSUPPORTED",
        name +
          (option.on === "material"
            ? " is a material option of 3D layers."
            : " is a " + option.on + " option; target a " + option.on + " layer."),
        kind === "material" ? undefined : CAMERA_LIGHT_HINT
      );
    if (option.on === "material" && !state.threeD)
      reject("UNSUPPORTED", name + " needs a 3D layer.", THREE_D_ONLY_HINT);
    if ("lights" in option && !(option.lights as readonly string[]).includes(light))
      reject(
        "UNSUPPORTED",
        name + " is hidden on a " + light + " light; it shows on " + option.lights.join(", ") + "."
      );
    if ("static" in option && op.op !== "setProperty")
      reject("UNSUPPORTED", name + " takes no keys or expression; set it as a static value.");
    if ("hold" in option) {
      const eases =
        op.op === "setKeyframes"
          ? op.keys.map((key) => key.ease)
          : op.op === "setKeyEase"
            ? [op.ease]
            : [];
      if (eases.some((ease) => ease !== undefined && ease !== "hold"))
        reject("INVALID_VALUE", name + ' keeps only hold keys; omit the ease or use "hold".');
    }
    if ("needsFalloff" in option) {
      const falloff = state.properties.find(
        (entry) => entry.path.join("/") === OPTION_ALIASES.lightFalloff.join("/")
      );
      const values = [falloff?.value, ...(falloff?.keys ?? []).map((key) => key.value)];
      if (
        falloffUnknown.has(state) ||
        !values.some((value) => typeof value === "number" && value > 1)
      )
        reject(
          "INVALID_VALUE",
          name +
            " is hidden while Falloff is None; set lightFalloff to 2 (smooth) or 3 (inverse square) first, in this plan or an earlier one."
        );
    }
  }
  function resolveTarget(target: LayerTarget, allowCameraLight = false): Model {
    const model = models.get(layerIdentity(target));
    if (!model?.alive)
      reject(
        "LAYER_NOT_FOUND",
        "The inspected layer is missing or was deleted earlier in the plan."
      );
    if (model.state.locked) reject("LAYER_LOCKED", "The inspected target is locked.");
    if (!allowCameraLight && (model.state.type === "camera" || model.state.type === "light"))
      reject("UNSUPPORTED", "Cameras and lights do not support this operation.", CAMERA_LIGHT_HINT);
    return model;
  }
  function refuseAnimatedThreeDRotation(state: LayerState, op: string): void {
    for (const entry of state.properties)
      if (
        BATCH_CONTRACT.threeDProperties.some((spec) => spec.path[1] === entry.path[1]) &&
        (entry.keys.length > 0 || entry.expressionEnabled)
      )
        reject("UNSUPPORTED", op + " refuses keyed or expression-driven 3D rotation.");
  }
  function resolve(target: LayerTarget): Model {
    return resolveTarget(target);
  }
  // D34 review: simulated contains-edges (contained comp key -> container comp
  // key) for comp placements made inside this plan, so a cycle the plan itself
  // creates is refused with its index instead of failing mid-execution in AE.
  const compContains = new Map<string, string>();
  const wouldCreateCycle = (containerKey: string, containedKey: string): boolean => {
    let cursor: string | undefined = containerKey;
    let depth = 0;
    while (cursor !== undefined && depth < 256) {
      if (cursor === containedKey) return true;
      cursor = compContains.get(cursor);
      depth += 1;
    }
    return false;
  };
  const addContainsEdge = (containerKey: string, containedKey: string): void => {
    if (wouldCreateCycle(containerKey, containedKey))
      reject(
        "INVALID_VALUE",
        "Placing this item would create a composition cycle within this plan."
      );
    compContains.set(containedKey, containerKey);
  };
  function liveMasks(model: Model): MaskSlot[] {
    if (model.masks === null) reject("UNSUPPORTED", "This layer type cannot hold masks.");
    if (model.masks === "incomplete")
      reject("LIMIT_EXCEEDED", "The layer has more masks than the inspected bound.");
    return model.masks;
  }
  function maskPosition(slots: MaskSlot[], target: MaskTarget): number {
    const position = slots.findIndex((slot) => slot.token === maskToken(target));
    if (position < 0)
      reject("PROPERTY_NOT_FOUND", "The mask does not exist or was removed earlier in the plan.");
    return position;
  }
  function contents(model: Model, path: number[]): VectorNode[] {
    if (model.state.type !== "shape" || model.vectors === null)
      reject("UNSUPPORTED", "Fill and stroke edits require a shape layer.");
    if (model.vectors === "incomplete")
      reject("LIMIT_EXCEEDED", "The shape contents exceed the inspected vector bound.");
    let group = model.vectors;
    for (const index of path) {
      const node = group[index - 1];
      if (!node?.children)
        reject("PROPERTY_NOT_FOUND", "The inspected vector group path does not exist.");
      group = node.children;
    }
    return group;
  }
  function time(frame: number): number {
    const seconds = frame * context.comp.frameDuration;
    if (!Number.isFinite(seconds) || seconds >= context.comp.durationSeconds - 0.0000001)
      reject("INVALID_VALUE", "Key frame must be inside the actual comp duration.");
    return seconds;
  }
  for (const [operationIndex, op] of typed.operations.entries()) {
    try {
      // Unreachable: macros were expanded above.
      if (op.op === "stagger" || op.op === "sequenceLayers")
        reject("VALIDATION_FAILED", "Unexpanded macro operation.");
      // Unreachable: unexpanded template uses were refused above.
      if (op.op === "applyTemplate") reject("UNSUPPORTED", "Unexpanded applyTemplate operation.");
      if (op.op === "precompose") {
        const moved = new Set(op.layers.map(layerIdentity));
        const targets = op.layers.map(resolve);
        const keepsAttributes = op.moveAttributes === false;
        if (keepsAttributes) {
          // AE leaves all attributes in the containing comp for exactly one
          // layer, and refuses layers whose source cannot be precomposed alone.
          if (targets.length !== 1)
            reject("INVALID_VALUE", "precompose moveAttributes: false accepts exactly one layer.");
          const kept = targets[0]!.state;
          if (!["footage", "precomp"].includes(kept.type))
            reject(
              "UNSUPPORTED",
              "precompose moveAttributes: false needs a layer with a single source (footage or a precomp), not " +
                kept.type +
                "."
            );
        }
        // Like crossing parent links, matte links would be rewritten by AE: move none.
        for (const [identity, model] of models)
          if (
            model.alive &&
            model.matte !== null &&
            (moved.has(identity) || moved.has(model.matte))
          )
            reject(
              "UNSUPPORTED",
              "Precompose refuses layers with track matte links; remove the matte first."
            );
        // AE silently rewrites links crossing the moved set (probe-verified jump
        // and re-parenting), so require the hierarchy to move together.
        for (const [identity, model] of models)
          if (
            model.alive &&
            model.parent !== null &&
            moved.has(identity) !== moved.has(model.parent)
          )
            reject(
              "UNSUPPORTED",
              "Precompose would break a parent link with the remaining comp; detach it first."
            );
        // The container is owned, but deleting it must not remove moved user layers.
        const userContent = targets.some((target) => !target.state.owned || target.userContent);
        if (keepsAttributes) {
          // The single layer stays in this comp and becomes the precomp layer:
          // same native ID, same transform/keys/masks, new source comp.
          const kept = targets[0]!;
          kept.state.type = "precomp";
          keptAliases.set("ref:" + op.ref, layerIdentity(op.layers[0]!));
          continue;
        }
        for (const target of targets) target.alive = false;
        layerCount += 1 - targets.length;
        const center: [number, number] = [context.comp.width / 2, context.comp.height / 2];
        models.set("ref:" + op.ref, {
          alive: true,
          parent: null,
          matte: null,
          vectors: null,
          effects: [],
          masks: [],
          animators: null,
          userContent,
          state: {
            id: 0,
            parentId: null,
            trackMatte: null,
            type: "precomp",
            lightType: null,
            oneNode: null,
            locked: false,
            threeD: false,
            owned: true,
            canSetCollapseTransformation: true,
            timing: { startSeconds: 0, inSeconds: 0, outSeconds: context.comp.durationSeconds },
            properties: defaultProperties(center, center),
            vectors: null,
            effects: { complete: true, items: [] },
            maskItems: { complete: true, items: [] },
            textAnimators: null
          }
        });
        continue;
      }
      if (op.op === "setTimeRemap" || op.op === "freezeFrame" || op.op === "setTimeStretch") {
        const timeModel = resolve(op.layer);
        const identity = layerIdentity(op.layer);
        const sourceBound = (sourceFrame: number): void => {
          if (sourceFrame * context.comp.frameDuration > BATCH_CONTRACT.timingSeconds)
            reject(
              "INVALID_VALUE",
              "A Time Remapping source frame must stay within native 10800-second bounds."
            );
        };
        if (op.op === "setTimeStretch") {
          // Stretch applies to any 2D AV layer; AE's own percent range is checked
          // structurally and native `layer.stretch` is authoritative in the host.
          // A remapped layer gets its duration from its keys, so the host refuses
          // stretching it; refuse here as well instead of running the plan.
          if (remapOn.has(identity))
            reject(
              "UNSUPPORTED",
              "A layer remapped in this plan cannot be stretched; reset Time Remapping first."
            );
          stretched.add(identity);
          if (op.percent === 100) offSpeed.delete(identity);
          else offSpeed.add(identity);
          continue;
        }
        // AE remaps only a source with duration (a comp layer or timed footage);
        // a solid, a still image or an adjustment layer has a single-frame source
        // and the host refuses natively. Inspection reports solids as footage, so
        // the host's canSetTimeRemapEnabled check stays authoritative for layers
        // that already exist.
        if (timeModel.stillSource === true)
          reject(
            "UNSUPPORTED",
            "Time remapping needs a layer whose source has duration (a precomp or timed footage); solids, stills and adjustment layers cannot be time-remapped."
          );
        if (!["footage", "precomp"].includes(timeModel.state.type))
          reject(
            "UNSUPPORTED",
            "Time remapping needs a layer whose source has duration (a precomp or timed footage), not " +
              timeModel.state.type +
              "."
          );
        if (op.op === "freezeFrame") {
          // frame is a source frame (written at the layer's in point), so it is
          // bounded by the source, not by this comp's duration.
          sourceBound(op.frame);
        } else {
          for (const key of op.keys ?? []) {
            time(key.frame);
            sourceBound(key.sourceFrame);
          }
        }
        // Remapping keys are keys: a layer retimed by offsetKeys/scaleKeyTiming in
        // this plan cannot also get them (the batch refuses the same conflict).
        if ((op.op === "freezeFrame" || (op.keys?.length ?? 0) > 0) && retimed.has(identity))
          reject(
            "VALIDATION_FAILED",
            "A retimed layer cannot also get Time Remapping keys in the same plan."
          );
        if (op.op === "freezeFrame" || (op.keys?.length ?? 0) > 0) remapped.add(identity);
        // freezeFrame and `enabled: true` both leave the switch on.
        if (op.op === "freezeFrame" || (op.op === "setTimeRemap" && op.enabled === true))
          remapOn.add(identity);
        continue;
      }
      if (op.op === "createComp")
        reject("VALIDATION_FAILED", "Comps are created only by project-targeted plans.");
      if (op.op === "createFolder" || op.op === "moveItems" || op.op === "renameItem")
        reject(
          "VALIDATION_FAILED",
          "Project housekeeping operations run only in project-targeted plans."
        );
      if (
        op.op === "importFile" ||
        op.op === "replaceFootage" ||
        op.op === "copyLayers" ||
        op.op === "duplicateComp"
      )
        reject("VALIDATION_FAILED", op.op + " runs only in project-targeted plans.");
      if (op.op === "replaceSource") {
        // D34 review: 3D layers are allowed — replacing a source does not
        // touch 3D state; locked layers still refuse.
        const model = resolveTarget(op.layer, true);
        if (
          (model.state.type !== "footage" && model.state.type !== "precomp") ||
          model.solidSource === true
        )
          reject(
            "UNSUPPORTED",
            "replaceSource requires a footage or precomp layer (not text, shape, null, solid, adjustment, camera or light)."
          );
        if (op.item.id === context.comp.id)
          reject("UNSUPPORTED", "Cannot replace a layer's source with its own composition.");
        addContainsEdge("id:" + context.comp.id, "id:" + op.item.id);
        continue;
      }
      if (op.op === "ownerAction") {
        const action = findOwnerAction(op.action, ownerActions);
        if (!action || !action.covered)
          reject("UNSUPPORTED", `Owner action "${op.action}" is not available.`);
        if (++layerCount > LIMITS.inspectLayers)
          reject("LIMIT_EXCEEDED", "Created layers would exceed the comp inspection limit.");
        for (const target of op.targets) {
          const card = resolve(target);
          // A 3D carousel switches its cards to 3D.
          if (
            op.action === "autocarousel.create" &&
            op.params?.mode !== "2D" &&
            !card.state.threeD
          ) {
            setThreeD(card.state, true);
            switchedInPlan.add(card.state);
          }
        }
        if (op.ref !== undefined) {
          const center: [number, number] = [context.comp.width / 2, context.comp.height / 2];
          models.set("ref:" + op.ref, {
            alive: true,
            parent: null,
            matte: null,
            vectors: null,
            effects: "incomplete",
            masks: "incomplete",
            animators: null,
            state: {
              id: 0,
              parentId: null,
              trackMatte: null,
              type: "shape",
              lightType: null,
              oneNode: null,
              locked: false,
              threeD: false,
              owned: true,
              timing: { startSeconds: 0, inSeconds: 0, outSeconds: context.comp.durationSeconds },
              properties: defaultProperties(center, [0, 0]),
              vectors: null,
              effects: { complete: false, items: [] },
              maskItems: { complete: false, items: [] },
              textAnimators: null
            }
          });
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
          (context.comp.durationSeconds < 0.000001 || context.comp.durationSeconds > 10800)
        )
          reject("INVALID_VALUE", "Comp duration exceeds native null/solid timing bounds.");
        if (++layerCount > LIMITS.inspectLayers)
          reject("LIMIT_EXCEEDED", "Created layers would exceed the comp inspection limit.");
        if (op.op === "createText" && !context.fonts.includes(op.style.font))
          reject(
            "FONT_MISSING",
            "The exact PostScript font is not installed.",
            missingFontHint(op.style.font, context.fonts)
          );
        const center: [number, number] = [context.comp.width / 2, context.comp.height / 2];
        if (op.op === "placeComp") {
          if (op.comp === context.comp.id)
            reject("UNSUPPORTED", "Cannot place a composition inside itself.");
          addContainsEdge("id:" + context.comp.id, "id:" + op.comp);
          const startFrame = op.startFrame ?? 0;
          if (startFrame * context.comp.frameDuration >= context.comp.durationSeconds - 1e-7)
            reject("INVALID_VALUE", "placeComp startFrame must be inside the comp duration.");
          if (op.above !== undefined) {
            const aboveModel = models.get(layerIdentity(op.above));
            if (!aboveModel?.alive)
              reject(
                "LAYER_NOT_FOUND",
                "The above layer is missing or was deleted earlier in the plan."
              );
          }
          const startSeconds = startFrame * context.comp.frameDuration;
          models.set("ref:" + op.ref, {
            alive: true,
            parent: null,
            matte: null,
            effects: [],
            masks: [],
            animators: null,
            vectors: null,
            state: {
              id: 0,
              parentId: null,
              trackMatte: null,
              type: "precomp",
              lightType: null,
              oneNode: null,
              locked: false,
              threeD: false,
              owned: true,
              canSetCollapseTransformation: true,
              timing: {
                startSeconds,
                inSeconds: startSeconds,
                outSeconds: Math.max(
                  startSeconds + context.comp.frameDuration,
                  context.comp.durationSeconds
                )
              },
              properties: defaultProperties(op.position ?? center, [0, 0], 100),
              vectors: null,
              effects: { complete: true, items: [] },
              maskItems: { complete: true, items: [] },
              textAnimators: null
            }
          });
          continue;
        }
        if (op.op === "placeItem") {
          if (op.comp !== undefined && ("ref" in op.comp || op.comp.id !== context.comp.id))
            reject(
              "VALIDATION_FAILED",
              "Cross-comp placeItem requires a project-targeted plan ({project: true, expectRevision})."
            );
          if ("ref" in op.item)
            reject("VALIDATION_FAILED", "Item reference must be created before use.");
          if (op.item.id === context.comp.id)
            reject("UNSUPPORTED", "Cannot place a composition inside itself.");
          addContainsEdge("id:" + context.comp.id, "id:" + op.item.id);
          const startFrame = op.startFrame ?? 0;
          if (startFrame * context.comp.frameDuration >= context.comp.durationSeconds - 1e-7)
            reject("INVALID_VALUE", "placeItem startFrame must be inside the comp duration.");
          if (op.above !== undefined) {
            const aboveModel = models.get(layerIdentity(op.above));
            if (!aboveModel?.alive)
              reject(
                "LAYER_NOT_FOUND",
                "The above layer is missing or was deleted earlier in the plan."
              );
          }
          const startSeconds = startFrame * context.comp.frameDuration;
          models.set("ref:" + op.ref, {
            alive: true,
            parent: null,
            matte: null,
            effects: [],
            masks: [],
            animators: null,
            vectors: null,
            state: {
              id: 0,
              parentId: null,
              trackMatte: null,
              type: "footage",
              lightType: null,
              oneNode: null,
              locked: false,
              threeD: false,
              owned: true,
              canSetCollapseTransformation: false,
              timing: {
                startSeconds,
                inSeconds: startSeconds,
                outSeconds: Math.max(
                  startSeconds + context.comp.frameDuration,
                  context.comp.durationSeconds
                )
              },
              properties: defaultProperties(op.position ?? center, [0, 0], 100),
              vectors: null,
              effects: { complete: true, items: [] },
              maskItems: { complete: true, items: [] },
              textAnimators: null
            }
          });
          continue;
        }
        if (op.op === "createImage" && op.like !== undefined) {
          const likeTarget: LayerTarget = "compId" in op.like ? { id: op.like.id } : op.like;
          const likeModel = models.get(layerIdentity(likeTarget));
          if (!likeModel?.alive)
            reject(
              "LAYER_NOT_FOUND",
              "The like layer is missing or was deleted earlier in the plan."
            );
          if (likeModel.state.type === "camera" || likeModel.state.type === "light")
            reject("UNSUPPORTED", "createImage like refuses cameras and lights.");
          const copiedProps = structuredClone(
            likeModel.state.properties.filter((p) => p.path[0] === "ADBE Transform Group")
          );
          if (op.position !== undefined) {
            const posProp = copiedProps.find((p) => p.path[1] === "ADBE Position");
            if (posProp) {
              // A 3D like layer keeps its Z: position sets X and Y.
              const z = Array.isArray(posProp.value) ? posProp.value[2] : undefined;
              posProp.value = [...op.position, ...(z === undefined ? [] : [z])];
              posProp.keys = [];
              posProp.dimensionsSeparated = false;
              posProp.expressionEnabled = false;
            }
          }
          if (op.size !== undefined) {
            const scaleProp = copiedProps.find((p) => p.path[1] === "ADBE Scale");
            if (scaleProp) {
              scaleProp.keys = [];
              scaleProp.expressionEnabled = false;
            }
          }
          for (const prop of copiedProps) prop.expressionEnabled = false;
          models.set("ref:" + op.ref, {
            alive: true,
            parent: likeModel.parent,
            matte: likeModel.matte,
            effects: [],
            masks: [],
            animators: null,
            vectors: null,
            // A still image has a single-frame source: AE cannot time-remap it.
            stillSource: true,
            state: {
              id: 0,
              parentId: likeModel.state.parentId,
              trackMatte: likeModel.state.trackMatte ? { ...likeModel.state.trackMatte } : null,
              type: "footage",
              lightType: null,
              oneNode: null,
              locked: false,
              threeD: likeModel.state.threeD,
              owned: true,
              canSetCollapseTransformation: false,
              timing: structuredClone(likeModel.state.timing),
              properties: copiedProps,
              vectors: null,
              effects: { complete: true, items: [] },
              maskItems: { complete: true, items: [] },
              textAnimators: null
            }
          });
          continue;
        }
        if (op.op === "createCamera" || op.op === "createLight") {
          // The host writes zoom, position and point of interest (camera) and
          // type, position, point of interest, intensity and color (light)
          // explicitly, so the model carries the plan's values or the
          // documented defaults; AE's own dialog defaults are never assumed.
          const width = context.comp.width;
          const height = context.comp.height;
          const center: [number, number, number] = [width / 2, height / 2, 0];
          if (op.op === "createCamera") {
            const zoom = op.zoom ?? (width * 50) / 36;
            const position = op.position ?? [width / 2, height / 2, -zoom];
            const pointOfInterest = op.pointOfInterest ?? center;
            models.set("ref:" + op.ref, {
              alive: true,
              parent: null,
              matte: null,
              effects: null,
              masks: null,
              animators: null,
              vectors: null,
              state: {
                id: 0,
                parentId: null,
                trackMatte: null,
                type: "camera",
                lightType: null,
                oneNode: op.oneNode === true,
                locked: false,
                threeD: false,
                owned: true,
                timing: {
                  startSeconds: 0,
                  inSeconds: 0,
                  outSeconds: context.comp.durationSeconds
                },
                properties: [
                  ...cameraLightTransformProperties(position, pointOfInterest),
                  ...createdOptionProperties("camera", {
                    "ADBE Camera Zoom": zoom,
                    "ADBE Camera Depth of Field": 0,
                    "ADBE Camera Focus Distance": zoom,
                    "ADBE Camera Aperture": width * BATCH_CONTRACT.cameraAperture,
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
                ],
                vectors: null,
                effects: null,
                maskItems: null,
                textAnimators: null
              }
            });
            continue;
          }
          const type = op.type;
          const position = op.position ?? [width / 2, height / 2, (-width * 25) / 36];
          const pointOfInterest = op.pointOfInterest ?? center;
          models.set("ref:" + op.ref, {
            alive: true,
            parent: null,
            matte: null,
            effects: null,
            masks: null,
            animators: null,
            vectors: null,
            state: {
              id: 0,
              parentId: null,
              trackMatte: null,
              type: "light",
              lightType: type,
              oneNode: null,
              locked: false,
              threeD: false,
              owned: true,
              timing: { startSeconds: 0, inSeconds: 0, outSeconds: context.comp.durationSeconds },
              properties: [
                ...cameraLightTransformProperties(
                  type === "ambient" ? [0, 0, (-width * 25) / 36] : position,
                  pointOfInterest
                ),
                ...createdOptionProperties("light", {
                  "ADBE Light Intensity": op.intensity ?? 100,
                  "ADBE Light Color": op.color ?? "#FFFFFF",
                  "ADBE Light Cone Angle": 90,
                  "ADBE Light Cone Feather 2": 50,
                  "ADBE Light Falloff Type": 1,
                  "ADBE Light Falloff Start": 500,
                  "ADBE Light Falloff Distance": 500,
                  "ADBE Casts Shadows": 0,
                  "ADBE Light Shadow Darkness": 100,
                  "ADBE Light Shadow Diffusion": 0
                })
              ],
              vectors: null,
              effects: null,
              maskItems: null,
              textAnimators: null
            }
          });
          continue;
        }
        models.set("ref:" + op.ref, {
          alive: true,
          parent: null,
          matte: null,
          effects: [],
          masks: [],
          animators: [],
          // AE 26.5: solids, still images and adjustment layers have a
          // single-frame source, so Time Remapping is unavailable on them.
          stillSource:
            op.op === "createSolid" || op.op === "createImage" || op.op === "createAdjustment"
              ? true
              : undefined,
          solidSource: op.op === "createSolid" || op.op === "createAdjustment" ? true : undefined,
          // Created shapes: one root group holding geometry (or contours), then its solid fill.
          vectors:
            op.op === "createShape"
              ? [
                  {
                    matchName: SHAPES.group,
                    transform: freshGroupTransform(),
                    children: [
                      ...(op.shape === "path" && "contours" in op
                        ? op.contours.map(() => ({
                            matchName: SHAPES.pathGroup,
                            paint: { path: { keyed: false, expressionEnabled: false } }
                          }))
                        : [
                            {
                              matchName: {
                                rect: SHAPES.rect,
                                ellipse: SHAPES.ellipse,
                                polygon: SHAPES.polygon,
                                star: SHAPES.polygon,
                                path: SHAPES.pathGroup
                              }[op.shape],
                              ...(op.shape === "polygon"
                                ? {
                                    starType: "polygon" as StarType,
                                    paint: {
                                      points: { keyed: false, expressionEnabled: false },
                                      position: { keyed: false, expressionEnabled: false },
                                      rotation: { keyed: false, expressionEnabled: false },
                                      outerRadius: { keyed: false, expressionEnabled: false },
                                      outerRoundness: { keyed: false, expressionEnabled: false }
                                    }
                                  }
                                : op.shape === "star"
                                  ? {
                                      starType: "star" as StarType,
                                      paint: {
                                        points: { keyed: false, expressionEnabled: false },
                                        position: { keyed: false, expressionEnabled: false },
                                        rotation: { keyed: false, expressionEnabled: false },
                                        outerRadius: { keyed: false, expressionEnabled: false },
                                        innerRadius: { keyed: false, expressionEnabled: false },
                                        outerRoundness: { keyed: false, expressionEnabled: false },
                                        innerRoundness: { keyed: false, expressionEnabled: false }
                                      }
                                    }
                                  : op.shape === "rect"
                                    ? {
                                        paint: {
                                          size: { keyed: false, expressionEnabled: false },
                                          position: { keyed: false, expressionEnabled: false },
                                          roundness: { keyed: false, expressionEnabled: false }
                                        }
                                      }
                                    : op.shape === "ellipse"
                                      ? {
                                          paint: {
                                            size: { keyed: false, expressionEnabled: false },
                                            position: { keyed: false, expressionEnabled: false }
                                          }
                                        }
                                      : {
                                          paint: {
                                            path: { keyed: false, expressionEnabled: false }
                                          }
                                        })
                            }
                          ]),
                      paintNode("fill")
                    ]
                  }
                ]
              : null,
          state: {
            id: 0,
            parentId: null,
            trackMatte: null,
            type: BATCH_CONTRACT.layerTypes[op.op],
            lightType: null,
            oneNode: null,
            locked: false,
            threeD: false,
            owned: true,
            // AE 26.5: text and shape layers always collapse (canSet false); solids,
            // adjustment layers and precomps can switch it; images and nulls cannot.
            ...(op.op === "createSolid" || op.op === "createAdjustment"
              ? { canSetCollapseTransformation: true }
              : { canSetCollapseTransformation: false }),
            timing: { startSeconds: 0, inSeconds: 0, outSeconds: context.comp.durationSeconds },
            properties: [
              ...(op.op === "createAdjustment"
                ? defaultProperties(center, center)
                : defaultProperties(
                    op.position!,
                    op.op === "createSolid" ? [op.size[0] / 2, op.size[1] / 2] : [0, 0],
                    op.op === "createNull" ? 0 : 100
                  )),
              ...(op.op === "createText"
                ? [
                    {
                      path: [...TEXT_DOCUMENT_PATH],
                      value: op.text,
                      keys: [],
                      expressionEnabled: false,
                      dimensionsSeparated: false,
                      canVaryOverTime: true,
                      rovingKeys: false
                    }
                  ]
                : [])
            ],
            vectors: null,
            effects: { complete: true, items: [] },
            maskItems: { complete: true, items: [] },
            textAnimators: op.op === "createText" ? { complete: true, items: [] } : null
          }
        });
        continue;
      }
      if (op.op === "setLayerSwitches") {
        const identity = layerIdentity(op.layer);
        const model = models.get(identity);
        if (!model?.alive)
          reject(
            "LAYER_NOT_FOUND",
            "The inspected layer is missing or was deleted earlier in the plan."
          );
        if (lockedInPlan.has(identity))
          reject(
            "LAYER_LOCKED",
            "Setting locked: true must be the last operation on that layer in the plan."
          );
        if (model.state.locked && op.switches.locked !== false)
          reject(
            "LAYER_LOCKED",
            "The inspected target is locked; unlock it with locked: false before editing."
          );
        const avOnly = BATCH_CONTRACT.layerSwitches.avOnly as readonly string[];
        if (
          (model.state.type === "camera" || model.state.type === "light") &&
          Object.keys(op.switches).some((key) => avOnly.includes(key))
        )
          reject(
            "UNSUPPORTED",
            "motionBlur, collapseTransformation, adjustmentLayer, quality, solo and threeD require an AV layer."
          );
        if (op.switches.threeD !== undefined) {
          if (model.state.threeD !== op.switches.threeD) switchedInPlan.add(model.state);
          setThreeD(model.state, op.switches.threeD);
          if (
            op.switches.threeD &&
            model.state.properties.some(
              (entry) => entry.path[1] === "ADBE Position" && entry.dimensionsSeparated
            )
          )
            ensureSeparatedChild(model, identity, [...SEPARATED_POSITION_ALIASES.positionZ]);
        }
        if (op.switches.collapseTransformation !== undefined) {
          if (model.state.type === "null" || model.state.canSetCollapseTransformation === false)
            reject("UNSUPPORTED", "This layer does not support collapseTransformation.");
        }
        if (op.switches.locked === false) model.state.locked = false;
        if (op.switches.locked === true) {
          model.state.locked = true;
          lockedInPlan.add(identity);
        }
        continue;
      }
      if (op.op === "addMarkers" || op.op === "removeOwnedMarkers") {
        // Markers also work on 3D layers, cameras and lights; only locks refuse.
        if ("layer" in op.target) {
          const holder = models.get(layerIdentity(op.target.layer));
          if (!holder?.alive)
            reject(
              "LAYER_NOT_FOUND",
              "The inspected layer is missing or was deleted earlier in the plan."
            );
          if (holder.state.locked) reject("LAYER_LOCKED", "The inspected target is locked.");
          if (offSpeed.has(layerIdentity(op.target.layer)))
            reject("UNSUPPORTED", "Markers on time-stretched layers are unsupported.");
        }
        if (op.op === "addMarkers") {
          const frames = Math.round(context.comp.durationSeconds / context.comp.frameDuration);
          for (const marker of op.markers) {
            const duration = marker.duration ?? 0;
            if (marker.frame >= frames)
              reject("INVALID_VALUE", "Marker frame must be inside the actual comp duration.");
            if (marker.frame + duration > frames)
              reject("INVALID_VALUE", "A marker must end inside the actual comp duration.");
          }
        }
        continue;
      }
      if (op.op === "copyAnimation" || op.op === "copyEffects") {
        const toLocal = (target: CopyLayerTarget): LayerTarget =>
          "compId" in target ? { id: target.id } : target;
        const sourceModel = models.get(layerIdentity(toLocal(op.from)));
        if (!sourceModel?.alive)
          reject(
            "LAYER_NOT_FOUND",
            "The source layer is missing or was deleted earlier in the plan."
          );
        if (sourceModel.state.type === "camera" || sourceModel.state.type === "light")
          reject("UNSUPPORTED", "Copy operations refuse cameras and lights.");
        let selectedFx: string[] = [];
        if (op.op === "copyEffects") {
          if (sealedEffects.has(layerIdentity(toLocal(op.from))))
            reject("UNSUPPORTED", SEALED_EFFECTS_MESSAGE);
          if (sourceModel.effects === null)
            reject("UNSUPPORTED", "Source layer cannot hold effects.");
          if (sourceModel.effects === "incomplete")
            reject("LIMIT_EXCEEDED", "Source layer exceeds the inspected effect bound.");
          const srcSlots = sourceModel.effects;
          if (!op.effects) {
            if (srcSlots.length === 0)
              reject("INVALID_VALUE", "Source layer has no effects to copy.");
            for (const slot of srcSlots) {
              if (!BATCH_CONTRACT.effects.matchNames.includes(slot.matchName))
                reject(
                  "UNSUPPORTED",
                  'Effect "' + slot.matchName + '" is outside the supported catalog.'
                );
              selectedFx.push(slot.matchName);
            }
          } else {
            const picked = new Set<number>();
            for (const sel of op.effects) {
              if (typeof sel === "number") {
                const slot = srcSlots[sel - 1];
                if (!slot)
                  reject("PROPERTY_NOT_FOUND", "Source effect index " + sel + " does not exist.");
                if (!BATCH_CONTRACT.effects.matchNames.includes(slot.matchName))
                  reject(
                    "UNSUPPORTED",
                    'Effect "' + slot.matchName + '" is outside the supported catalog.'
                  );
                if (picked.has(sel - 1))
                  reject("INVALID_VALUE", "Duplicate source effect selected.");
                picked.add(sel - 1);
                selectedFx.push(slot.matchName);
              } else {
                let matched = 0;
                for (const [idx, slot] of srcSlots.entries()) {
                  if (slot.matchName !== sel) continue;
                  if (picked.has(idx)) reject("INVALID_VALUE", "Duplicate source effect selected.");
                  picked.add(idx);
                  selectedFx.push(slot.matchName);
                  matched += 1;
                }
                if (matched === 0)
                  reject("PROPERTY_NOT_FOUND", 'Source layer has no effect "' + sel + '".');
              }
            }
          }
        }
        // Names are known only for the layers past a limit; the host matches the rest.
        if (!Array.isArray(op.to))
          for (const [id, limit] of overLimit)
            if (wildcardMatches(op.to.match, limit.name)) refuseUnread(id);
        if (Array.isArray(op.to)) {
          const targets = op.to.map((t) => resolve(toLocal(t)));
          if (op.op === "copyAnimation") {
            const props = op.properties ?? ["ADBE Transform Group"];
            for (const targetModel of targets) {
              if (op.timing === true) targetModel.state.timing = { ...sourceModel.state.timing };
              if (switchedInPlan.has(sourceModel.state) || switchedInPlan.has(targetModel.state))
                reject(
                  "VALIDATION_FAILED",
                  "The 3D switch changed earlier in this plan; copyAnimation this layer in a later plan."
                );
              for (const rawPath of props) {
                const normalized = Object.prototype.hasOwnProperty.call(
                  KEY_PROPERTY_ALIASES,
                  rawPath
                )
                  ? KEY_PROPERTY_ALIASES[rawPath as keyof typeof KEY_PROPERTY_ALIASES].join("/")
                  : rawPath;
                if (sourceModel.state.threeD !== targetModel.state.threeD) {
                  const spec = propertySpec(normalized.split("/"));
                  if (
                    normalized === "ADBE Transform Group" ||
                    (spec && ("threeDDimensions" in spec || threeDOnly(spec.path)))
                  )
                    reject(
                      "UNSUPPORTED",
                      "Copying " + rawPath + " between a 2D and a 3D layer would lose or reset Z.",
                      "Make both layers 2D or both 3D first with setLayerSwitches {threeD}, or copy only rotation and opacity."
                    );
                }
                if (normalized === "ADBE Transform Group") {
                  for (const srcProp of sourceModel.state.properties) {
                    if (srcProp.path[0] !== "ADBE Transform Group") continue;
                    const dstProp = targetModel.state.properties.find(
                      (p) => p.path.join("/") === srcProp.path.join("/")
                    );
                    if (!dstProp) continue;
                    if (dstProp.expressionEnabled)
                      reject(
                        "UNSUPPORTED",
                        "Expression-driven target properties are not writable."
                      );
                    if (srcProp.dimensionsSeparated !== dstProp.dimensionsSeparated)
                      reject(
                        "UNSUPPORTED",
                        "Position separated-dimensions state differs between source and target."
                      );
                    const delta = op.timing
                      ? 0
                      : targetModel.state.timing.startSeconds -
                        sourceModel.state.timing.startSeconds;
                    dstProp.keys = srcProp.keys.map((k) => ({
                      timeSeconds: k.timeSeconds + delta,
                      value: structuredClone(k.value)
                    }));
                    dstProp.value = structuredClone(srcProp.value);
                    customEasing.delete(dstProp);
                  }
                } else if (normalized.startsWith("ADBE Transform Group/")) {
                  const srcProp = sourceModel.state.properties.find(
                    (p) => p.path.join("/") === normalized
                  );
                  const dstProp = targetModel.state.properties.find(
                    (p) => p.path.join("/") === normalized
                  );
                  if (!srcProp || !dstProp)
                    reject("PROPERTY_NOT_FOUND", "Transform property path is unavailable.");
                  if (dstProp.expressionEnabled)
                    reject("UNSUPPORTED", "Expression-driven target properties are not writable.");
                  if (srcProp.dimensionsSeparated || dstProp.dimensionsSeparated)
                    reject("UNSUPPORTED", "Separated Position is unsupported by transform path.");
                  const delta = op.timing
                    ? 0
                    : targetModel.state.timing.startSeconds - sourceModel.state.timing.startSeconds;
                  dstProp.keys = srcProp.keys.map((k) => ({
                    timeSeconds: k.timeSeconds + delta,
                    value: structuredClone(k.value)
                  }));
                  dstProp.value = structuredClone(srcProp.value);
                  customEasing.delete(dstProp);
                }
              }
            }
          } else {
            const replaceSet = new Set(selectedFx);
            for (let tIdx = 0; tIdx < targets.length; tIdx += 1) {
              if (sealedEffects.has(layerIdentity(toLocal(op.to[tIdx]!))))
                reject("UNSUPPORTED", SEALED_EFFECTS_MESSAGE);
              const targetModel = targets[tIdx]!;
              if (targetModel.effects === null)
                reject("UNSUPPORTED", "Target layer type cannot hold effects.");
              if (targetModel.effects === "incomplete")
                reject("LIMIT_EXCEEDED", "Target layer exceeds the inspected effect bound.");
              const dstSlots = targetModel.effects;
              if (op.replace === true) {
                for (let idx = dstSlots.length - 1; idx >= 0; idx -= 1)
                  if (replaceSet.has(dstSlots[idx]!.matchName)) dstSlots.splice(idx, 1);
              }
              if (dstSlots.length + selectedFx.length > BATCH_CONTRACT.limits.effectsPerLayer)
                reject(
                  "LIMIT_EXCEEDED",
                  "A layer holds at most " +
                    BATCH_CONTRACT.limits.effectsPerLayer +
                    " effects after copyEffects."
                );
              for (const matchName of selectedFx) dstSlots.push(addedEffect(matchName, "copied"));
            }
          }
        }
        continue;
      }
      if (op.op === "recolor") {
        if (op.layers !== undefined) {
          for (const target of op.layers) {
            const refTarget: LayerTarget = "compId" in target ? { id: target.id } : target;
            const model = models.get(layerIdentity(refTarget));
            if (!model?.alive)
              reject(
                "LAYER_NOT_FOUND",
                "The inspected layer is missing or was deleted earlier in the plan."
              );
            if (model.state.locked) reject("LAYER_LOCKED", "The inspected target is locked.");
          }
        }
        continue;
      }
      if (op.op === "fitFont") {
        time(op.frame ?? 0);
        if (!context.fonts.includes(op.font))
          reject(
            "FONT_MISSING",
            "Requested PostScript font is not installed.",
            missingFontHint(op.font, context.fonts)
          );
        if (op.respace === true && op.layers.length < 2)
          reject("INVALID_VALUE", "fitFont with respace: true requires at least 2 layers.");
        for (const target of op.layers) {
          if ("ref" in target)
            reject(
              "UNSUPPORTED",
              "fitFont refuses same-plan layer refs; apply fitFont in a later plan."
            );
          const targetModel = resolve(target);
          if (targetModel.state.type !== "text")
            reject("UNSUPPORTED", "fitFont requires text layers.");
          const sourceText = targetModel.state.properties.find(
            (entry) => entry.path.join("/") === TEXT_DOCUMENT_PATH.join("/")
          );
          if (!sourceText) reject("PROPERTY_NOT_FOUND", "Source Text is unavailable.");
          if (sourceText.expressionEnabled)
            reject("UNSUPPORTED", "Expression-driven Source Text is not writable.");
          const prop = (alias: keyof typeof PROPERTY_ALIASES) => {
            const targetPath = PROPERTY_ALIASES[alias].join("/");
            const found = targetModel.state.properties.find(
              (entry) => entry.path.join("/") === targetPath
            );
            if (!found) reject("PROPERTY_NOT_FOUND", "The inspected property is unavailable.");
            return found!;
          };
          const scale = prop("scale");
          if (scale.keys.length > 0 || scale.expressionEnabled)
            reject("UNSUPPORTED", "fitFont refuses keyed or expression-driven Scale.");
          const rotation = prop("rotation");
          if (rotation.keys.length > 0 || rotation.expressionEnabled)
            reject("UNSUPPORTED", "fitFont refuses keyed or expression-driven Rotation.");
          refuseAnimatedThreeDRotation(targetModel.state, "fitFont");
          const position = prop("position");
          if (!position.dimensionsSeparated && position.expressionEnabled)
            reject("UNSUPPORTED", "fitFont refuses expression-driven Position.");
        }
        continue;
      }
      if (op.op === "align" || op.op === "distribute") {
        time(op.frame ?? 0);
        const seen = new Set<string>();
        for (const target of op.layers) {
          const key = layerIdentity(target);
          if (seen.has(key)) reject("INVALID_VALUE", `${op.op} layers must be unique.`);
          seen.add(key);
          const targetModel = resolve(target);
          if (targetModel.parent !== null)
            reject("UNSUPPORTED", `${op.op} refuses parented layers (v1); unparent them first.`);
          if (targetModel.state.type === "null")
            reject("UNSUPPORTED", `${op.op} refuses layers without a measurable box (null).`);
          const positionPath = PROPERTY_ALIASES.position.join("/");
          const position = targetModel.state.properties.find(
            (entry) => entry.path.join("/") === positionPath
          );
          if (!position) reject("PROPERTY_NOT_FOUND", "The inspected property is unavailable.");
          if (position.dimensionsSeparated)
            reject("UNSUPPORTED", `${op.op} refuses separated Position dimensions.`);
          if (position.expressionEnabled)
            reject("UNSUPPORTED", `${op.op} refuses expression-driven Position.`);
        }
        continue;
      }
      if (op.op === "setCompSettings") {
        // At most one per plan and the alone-in-plan rule for frameRate /
        // durationFrames are structural and already refused in planProblem.
        // Here: preflight the patch against the inspected comp state.
        const cs = BATCH_CONTRACT.compSettings;
        const patch = op.patch;
        const fps = patch.frameRate ?? context.comp.frameRate;
        const durationFrames =
          patch.durationFrames ??
          Math.round(context.comp.durationSeconds / context.comp.frameDuration);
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
              " at the resulting frame rate)."
          );
        continue;
      }
      const model = resolveTarget(
        op.layer,
        cameraLightEditAllowed(
          op.op,
          "property" in op && typeof op.property === "string" && !("effect" in op)
            ? KEY_PROPERTY_ALIASES[op.property as keyof typeof KEY_PROPERTY_ALIASES]
            : undefined
        )
      );
      const identity = layerIdentity(op.layer);
      if (op.op === "duplicate") {
        if (++layerCount > LIMITS.inspectLayers)
          reject("LIMIT_EXCEEDED", "Created layers would exceed the comp inspection limit.");
        if (op.ref !== undefined && offSpeed.has(identity)) offSpeed.add("ref:" + op.ref);
        const clone = structuredClone(model.state);
        clone.id = 0;
        clone.owned = true;
        for (const [index, property] of model.state.properties.entries()) {
          const states = customEasing.get(property);
          if (states) customEasing.set(clone.properties[index]!, structuredClone(states));
        }
        models.set("ref:" + op.ref, {
          state: clone,
          parent: model.parent,
          matte: model.matte,
          alive: true,
          userContent: model.userContent === true,
          // A copy of a solid or still is a solid or still: still no remapping.
          stillSource: model.stillSource === true,
          vectors: structuredClone(model.vectors),
          effects:
            model.effects === null || model.effects === "incomplete"
              ? model.effects
              : model.effects.map((slot) => ({
                  ...slot,
                  token: "copy",
                  params: structuredClone(slot.params)
                })),
          masks:
            model.masks === null || model.masks === "incomplete"
              ? model.masks
              : model.masks.map((slot) => ({
                  ...structuredClone(slot),
                  token: "copy"
                })),
          animators:
            model.animators === null || model.animators === "incomplete"
              ? model.animators
              : model.animators.map((slot) => ({
                  ...structuredClone(slot),
                  token: "copy"
                }))
        });
        continue;
      }
      if (op.op === "convertToShapes") {
        // D35: one whitelisted menu command turns a text layer or a vector
        // footage layer into a shape layer. Whether a footage layer's source
        // is vector (AI/EPS/PDF/SVG) is native state the inspection omits, so
        // the host preflight is authoritative for it; here only the inspected
        // kind is checked. Keyed or expression Source Text is fine: AE
        // converts the text as it stands on the current frame.
        if (++layerCount > LIMITS.inspectLayers)
          reject("LIMIT_EXCEEDED", "Created layers would exceed the comp inspection limit.");
        if ("ref" in op.layer && model.state.type !== "text")
          // A same-plan ref has no inspected native state; only a createText
          // ref (or a duplicate of a text layer) is convertible. A createImage
          // ref is raster, never vector, so it refuses here too.
          reject(
            "UNSUPPORTED",
            "convertToShapes on a same-plan ref needs a createText ref, not a " +
              model.state.type +
              " layer."
          );
        if (model.state.type !== "text" && model.state.type !== "footage")
          reject(
            "UNSUPPORTED",
            "convertToShapes needs a text layer or a vector footage (AI/EPS/PDF/SVG) layer, not " +
              model.state.type +
              "."
          );
        if (op.ref !== undefined) {
          // The created shape layer's contents are unknown until AE runs the
          // command, so vector edits on the ref refuse; basic writes work.
          const center: [number, number] = [context.comp.width / 2, context.comp.height / 2];
          models.set("ref:" + op.ref, {
            alive: true,
            parent: null,
            matte: null,
            vectors: null,
            effects: [],
            masks: [],
            animators: null,
            state: {
              id: 0,
              parentId: null,
              trackMatte: null,
              type: "shape",
              lightType: null,
              oneNode: null,
              locked: false,
              threeD: false,
              owned: true,
              canSetCollapseTransformation: false,
              timing: structuredClone(model.state.timing),
              properties: defaultProperties(center, center),
              vectors: null,
              effects: { complete: true, items: [] },
              maskItems: { complete: true, items: [] },
              textAnimators: null
            }
          });
          // AE keeps the source's 3D switch on the created shape layer.
          setThreeD(models.get("ref:" + op.ref)!.state, model.state.threeD);
        }
        continue;
      }
      if (op.op === "setFill" || op.op === "setStroke") {
        const kind = op.op === "setFill" ? "fill" : "stroke";
        if ("group" in op) {
          const group = contents(model, op.group);
          if (op.index > group.length + 1)
            reject("INVALID_VALUE", "The added item's index exceeds the group's item count.");
          // A fresh stroke's dash slots accept keys too: bound their frames (D20).
          if (op.op === "setStroke" && op.stroke.dashes)
            for (const key of dashKeys(op.stroke.dashes)) time(key.frame);
          if (
            op.op === "setStroke" &&
            op.stroke.miterLimit !== undefined &&
            op.stroke.lineJoin !== undefined &&
            op.stroke.lineJoin !== "miter"
          )
            reject("INVALID_VALUE", "miterLimit needs lineJoin miter.");
          group.splice(
            op.index - 1,
            0,
            paintNode(
              kind,
              op.op === "setStroke" ? (op.stroke.lineJoin ?? "miter") : undefined,
              op.op === "setStroke" ? op.stroke.dashes : undefined
            )
          );
          continue;
        }
        const node = contents(model, op.vector.slice(0, -1))[op.vector[op.vector.length - 1]! - 1];
        if (!node) reject("PROPERTY_NOT_FOUND", "The inspected vector item does not exist.");
        if (node.matchName === SHAPES[kind === "fill" ? "gradientFill" : "gradientStroke"])
          reject(
            "UNSUPPORTED",
            "Gradient paint is not writable with " + op.op + ".",
            "Use setGradient to edit gradient fills and strokes."
          );
        if (node.matchName !== SHAPES[kind])
          reject("INVALID_VALUE", "The addressed vector item is not a solid " + kind + ".");
        // AE keeps Miter Limit only under a Miter join: refuse if the resulting
        // join is non-miter or unknown (never guess when inspected lineJoin is absent).
        if (op.op === "setStroke") validateMiterLimitPatch(op.stroke, node, reject);
        const patch = op.op === "setFill" ? op.fill : op.stroke;
        // A dash set replaces all seven native slots, so keyed slots are
        // rewritable: the host clears their keys before writing (D20).
        const dashes = op.op === "setStroke" ? op.stroke.dashes : undefined;
        if (dashes) for (const key of dashKeys(dashes)) time(key.frame);
        for (const field of Object.keys(patch) as (keyof PlanStrokePatch)[]) {
          const paintField = field === "colorKeys" ? "color" : (field as PaintField);
          const paint = node.paint?.[paintField];
          if (!paint) reject("PROPERTY_NOT_FOUND", "The inspected paint property is unavailable.");
          if (paint.expressionEnabled)
            reject("UNSUPPORTED", "Expression-driven paint properties are not writable.");
          if (field === "colorKeys") {
            for (const key of patch.colorKeys!) time(key.frame);
            paint.keyed = true;
          } else if (field === "dashes") {
            // A dash set replaces all seven slots; the aggregate check above
            // refused while any slot was driven, so none stays driven.
            node.paint!.dashes = {
              keyed: keyedDashes(dashes ?? null),
              expressionEnabled: false,
              slots: dashSlotsFromSet(dashes)
            };
          } else if (paint.keyed)
            reject("INVALID_VALUE", "Static paint edits refuse keyed paint properties.");
        }
        if (op.op === "setStroke" && op.stroke.lineJoin !== undefined)
          node.lineJoin = op.stroke.lineJoin;
        continue;
      }
      if (op.op === "setRoundness") {
        const node = contents(model, op.vector.slice(0, -1))[op.vector[op.vector.length - 1]! - 1];
        if (!node) reject("PROPERTY_NOT_FOUND", "The inspected vector item does not exist.");
        if (node.matchName !== SHAPES.rect)
          reject("INVALID_VALUE", "The addressed vector item is not a rectangle.");
        const roundness = node.paint?.roundness;
        if (!roundness)
          reject("PROPERTY_NOT_FOUND", "The inspected roundness property is unavailable.");
        if (roundness.expressionEnabled)
          reject("UNSUPPORTED", "Expression-driven roundness is not writable.");
        if (roundness.keyed)
          reject("INVALID_VALUE", "Static roundness edits refuse keyed roundness.");
        continue;
      }
      if (op.op === "setShapeGeometry") {
        for (const val of Object.values(op.geometry))
          if (Array.isArray(val) && val.length > 0 && typeof val[0] === "object" && val[0] !== null)
            for (const key of val as { frame: number }[]) time(key.frame);
        const node = contents(model, op.vector.slice(0, -1))[op.vector[op.vector.length - 1]! - 1];
        if (!node) reject("PROPERTY_NOT_FOUND", "The inspected vector item does not exist.");
        // An inspection that could not read the Star Type reports no starType:
        // the star-only fields refuse instead of guessing polygon mode.
        const unreadableStar = node.matchName === SHAPES.polygon && !node.starType;
        const kind =
          node.matchName === SHAPES.rect
            ? "rect"
            : node.matchName === SHAPES.ellipse
              ? "ellipse"
              : node.matchName === SHAPES.polygon
                ? node.starType === "star"
                  ? "star"
                  : "polygon"
                : node.matchName === SHAPES.pathGroup
                  ? "path"
                  : null;
        if (kind === null)
          reject(
            "INVALID_VALUE",
            "The addressed vector item is not a rect, ellipse, polystar, or path."
          );
        const allowed = BATCH_CONTRACT.shapeGeometry.fields[kind] as readonly string[];
        for (const [field, val] of Object.entries(op.geometry)) {
          if (unreadableStar && STAR_ONLY_GEOMETRY_FIELDS.includes(field))
            reject(
              "UNSUPPORTED",
              "Unreadable star type: inner radius and inner roundness are not writable."
            );
          if (!allowed.includes(field))
            reject(
              "INVALID_VALUE",
              "Field '" + field + "' does not apply to a " + kind + " shape."
            );
          const prop = node.paint?.[field as PaintField];
          if (!prop)
            reject(
              "PROPERTY_NOT_FOUND",
              "The inspected geometry property '" + field + "' is unavailable."
            );
          if (prop.expressionEnabled)
            reject("UNSUPPORTED", "Expression-driven geometry properties are not writable.");
          const isKeys =
            Array.isArray(val) && val.length > 0 && typeof val[0] === "object" && val[0] !== null;
          if (isKeys) prop.keyed = true;
          else if (prop.keyed)
            reject("INVALID_VALUE", "Static geometry edits refuse keyed properties.");
        }
        continue;
      }
      if (op.op === "setTrimPaths") {
        for (const val of Object.values(op.trim))
          if (Array.isArray(val)) for (const key of val) time(key.frame);
        if ("group" in op) {
          const group = contents(model, op.group);
          if (op.index > group.length + 1)
            reject("INVALID_VALUE", "The added item's index exceeds the group's item count.");
          group.splice(op.index - 1, 0, trimNode(op.trim));
          continue;
        }
        const node = contents(model, op.vector.slice(0, -1))[op.vector[op.vector.length - 1]! - 1];
        if (!node) reject("PROPERTY_NOT_FOUND", "The inspected vector item does not exist.");
        if (node.matchName !== SHAPES.trimPaths)
          reject("INVALID_VALUE", "The addressed vector item is not Trim Paths.");
        for (const [field, val] of Object.entries(op.trim)) {
          const trimProp = node.paint?.[field as PaintField];
          if (!trimProp)
            reject("PROPERTY_NOT_FOUND", "The inspected trim property is unavailable.");
          if (trimProp.expressionEnabled)
            reject("UNSUPPORTED", "Expression-driven trim properties are not writable.");
          if (Array.isArray(val)) trimProp.keyed = true;
          else if (trimProp.keyed)
            reject("INVALID_VALUE", "Static trim edits refuse keyed trim properties.");
        }
        continue;
      }
      if (op.op === "setGradient") {
        for (const [field, val] of Object.entries(op.gradient))
          if (isGradientFieldKeyed(field, val))
            for (const key of val as { frame: number }[]) time(key.frame);
        if ("group" in op) {
          const group = contents(model, op.group);
          if (op.index > group.length + 1)
            reject("INVALID_VALUE", "The added item's index exceeds the group's item count.");
          if (
            op.kind === "stroke" &&
            op.gradient.miterLimit !== undefined &&
            op.gradient.lineJoin !== undefined &&
            op.gradient.lineJoin !== "miter"
          )
            reject("INVALID_VALUE", "miterLimit needs lineJoin miter.");
          const addHighlight = gradientHighlightProblem(
            op.gradient as Record<string, unknown>,
            "linear"
          );
          if (addHighlight) reject("UNSUPPORTED", addHighlight);
          group.splice(
            op.index - 1,
            0,
            gradientNode(op.kind, op.gradient as Record<string, unknown>)
          );
          continue;
        }
        const node = contents(model, op.vector.slice(0, -1))[op.vector[op.vector.length - 1]! - 1];
        if (!node) reject("PROPERTY_NOT_FOUND", "The inspected vector item does not exist.");
        const isFill = node.matchName === SHAPES.gradientFill;
        const isStroke = node.matchName === SHAPES.gradientStroke;
        if (!isFill && !isStroke)
          reject("INVALID_VALUE", "The addressed vector item is not a gradient fill or stroke.");
        const highlight = gradientHighlightProblem(
          op.gradient as Record<string, unknown>,
          node.gradientType
        );
        if (highlight) reject("UNSUPPORTED", highlight);
        if (op.gradient.type !== undefined) node.gradientType = op.gradient.type;
        if (isFill) {
          for (const field of Object.keys(op.gradient))
            if ((BATCH_CONTRACT.gradient.strokeOnlyFields as readonly string[]).includes(field))
              reject(
                "INVALID_VALUE",
                "Stroke field '" + field + "' does not apply to a gradient fill."
              );
        } else {
          validateMiterLimitPatch(op.gradient, node, reject);
        }
        for (const [field, val] of Object.entries(op.gradient)) {
          const prop = node.paint?.[field as PaintField];
          if (!prop)
            reject(
              "PROPERTY_NOT_FOUND",
              "The inspected gradient property '" + field + "' is unavailable."
            );
          if (prop.expressionEnabled)
            reject("UNSUPPORTED", "Expression-driven gradient properties are not writable.");
          if (isGradientFieldKeyed(field, val)) prop.keyed = true;
          else if (prop.keyed)
            reject("INVALID_VALUE", "Static gradient edits refuse keyed gradient properties.");
        }
        if (isStroke && op.gradient.lineJoin !== undefined) node.lineJoin = op.gradient.lineJoin;
        continue;
      }
      if (op.op === "addShapeModifier") {
        const params = op.params ?? {};
        for (const value of Object.values(params))
          if (Array.isArray(value) && typeof value[0] === "object")
            for (const key of value as { frame: number }[]) time(key.frame);
        contents(model, op.group ?? []).push(
          modifierNode(op.type, normalizedModifierParams(params))
        );
        continue;
      }
      if (op.op === "removeShapeModifier") {
        const group = contents(model, op.modifier.slice(0, -1));
        const position = op.modifier[op.modifier.length - 1]!;
        const node = group[position - 1];
        if (!node) reject("PROPERTY_NOT_FOUND", "The inspected vector item does not exist.");
        if (!node.modifier)
          reject("INVALID_VALUE", "The addressed vector item is not a shape modifier.");
        group.splice(position - 1, 1);
        continue;
      }
      if (op.op === "setShapeModifier") {
        const group = contents(model, op.modifier.slice(0, -1));
        const position = op.modifier[op.modifier.length - 1]!;
        const node = group[position - 1];
        if (!node) reject("PROPERTY_NOT_FOUND", "The inspected vector item does not exist.");
        if (node.modifier?.type !== op.type)
          reject("INVALID_VALUE", "The addressed vector item is not the named shape modifier.");
        for (const [name, value] of Object.entries(op.params)) {
          const param = node.modifier.params[name];
          // An omitted param is one the inspection could not read.
          if (!param)
            reject("PROPERTY_NOT_FOUND", "The inspected " + name + " param is unavailable.");
          if (param.expressionEnabled)
            reject("UNSUPPORTED", "Expression-driven modifier params are not writable.");
          if (Array.isArray(value)) {
            if (typeof value[0] === "object") {
              for (const key of value as { frame: number }[]) time(key.frame);
              param.keyed = true;
              param.value = (value as { value: number }[])[0]!.value;
              continue;
            }
            param.value = [...(value as number[])] as JsonValue;
            continue;
          }
          if (param.keyed) reject("INVALID_VALUE", "Static modifier edits refuse keyed params.");
          param.value = value as JsonValue;
        }
        // AE hides Miter Limit under a Round or Bevel line join.
        if (op.params.miterLimit !== undefined) {
          const join = op.params.lineJoin ?? node.modifier.params.lineJoin?.value ?? null;
          if (join !== "miter") reject("INVALID_VALUE", "miterLimit needs lineJoin miter.");
        }
        continue;
      }
      if (op.op === "setParent") {
        if (op.parent !== null) resolveTarget(op.parent, true);
        let ancestor = op.parent === null ? null : layerIdentity(op.parent);
        const visited = new Set<string>([identity]);
        while (ancestor !== null) {
          if (visited.has(ancestor)) reject("INVALID_VALUE", "Parenting would create a cycle.");
          visited.add(ancestor);
          const parent = models.get(ancestor);
          if (!parent?.alive)
            reject("LAYER_NOT_FOUND", "Parent hierarchy is missing from the inspected comp.");
          ancestor = parent.parent;
        }
        model.parent = op.parent === null ? null : layerIdentity(op.parent);
        continue;
      }
      if (op.op === "centerAnchor") {
        time(op.frame ?? 0);
        const prop = (alias: keyof typeof PROPERTY_ALIASES) => {
          const targetPath = PROPERTY_ALIASES[alias].join("/");
          const found = model.state.properties.find((entry) => entry.path.join("/") === targetPath);
          if (!found) reject("PROPERTY_NOT_FOUND", "The inspected property is unavailable.");
          return found!;
        };
        const anchor = prop("anchorPoint");
        if (anchor.keys.length > 0 || anchor.expressionEnabled)
          reject("UNSUPPORTED", "centerAnchor refuses keyed or expression-driven Anchor Point.");
        const scale = prop("scale");
        if (scale.keys.length > 0 || scale.expressionEnabled)
          reject("UNSUPPORTED", "centerAnchor refuses keyed or expression-driven Scale.");
        const rotation = prop("rotation");
        if (rotation.keys.length > 0 || rotation.expressionEnabled)
          reject("UNSUPPORTED", "centerAnchor refuses keyed or expression-driven Rotation.");
        refuseAnimatedThreeDRotation(model.state, "centerAnchor");
        const position = prop("position");
        if (!position.dimensionsSeparated && position.expressionEnabled)
          reject("UNSUPPORTED", "centerAnchor refuses expression-driven Position.");
        continue;
      }
      if (op.op === "delete") {
        if (!model.state.owned)
          reject("UNSUPPORTED", "Delete is restricted to current-version owned layers.");
        if (model.userContent)
          reject("UNSUPPORTED", "Delete refuses a precomp layer whose comp holds user layers.");
        if ([...models.values()].some((entry) => entry.alive && entry.parent === identity))
          reject("INVALID_VALUE", "Explicitly detach or delete children before deleting a parent.");
        if ([...models.values()].some((entry) => entry.alive && entry.matte === identity))
          reject(
            "INVALID_VALUE",
            "Remove the track matte from layers using this one before deleting it."
          );
        model.alive = false;
        layerCount--;
        continue;
      }
      if (op.op === "setTiming") {
        // A stretch moves the native start around an anchor AE chooses, so the
        // host cannot predict a later timing edit of that layer in one plan.
        if (stretched.has(identity))
          reject(
            "UNSUPPORTED",
            "Change the timing of a stretched layer in a separate plan after the stretch."
          );
        const old = model.state.timing;
        const reversed = old.inSeconds > old.outSeconds;
        if (reversed && (op.timing.inFrame !== undefined || op.timing.outFrame !== undefined))
          reject(
            "UNSUPPORTED",
            "Reverse-time trim is unsupported; native start-only offsets are allowed."
          );
        const startSeconds =
          op.timing.startFrame === undefined
            ? old.startSeconds
            : op.timing.startFrame * context.comp.frameDuration;
        const delta = startSeconds - old.startSeconds;
        const inSeconds =
          op.timing.inFrame === undefined
            ? old.inSeconds + delta
            : op.timing.inFrame * context.comp.frameDuration;
        const outSeconds =
          op.timing.outFrame === undefined
            ? old.outSeconds + delta
            : op.timing.outFrame * context.comp.frameDuration;
        if (
          ![startSeconds, inSeconds, outSeconds].every(
            (seconds) =>
              Number.isFinite(seconds) && Math.abs(seconds) <= BATCH_CONTRACT.timingSeconds
          ) ||
          (reversed ? inSeconds <= outSeconds : inSeconds >= outSeconds)
        )
          reject(
            "INVALID_VALUE",
            "Timing requires a nonempty interval within native +/-10800-second bounds."
          );
        model.state.timing = { startSeconds, inSeconds, outSeconds };
        for (const property of model.state.properties) {
          for (const key of property.keys) key.timeSeconds += delta;
          for (const state of customEasing.get(property) ?? []) state.timeSeconds += delta;
        }
        continue;
      }
      if (op.op === "offsetKeys" || op.op === "scaleKeyTiming") {
        // Inspected keys are simulated here; AE preflight is authoritative for
        // every other keyed property (effects, masks, shapes, time remap).
        if (remapped.has(identity))
          reject(
            "VALIDATION_FAILED",
            "A layer with Time Remapping keys in this plan cannot be key-retimed in the same plan."
          );
        if (stretched.has(identity))
          reject(
            "UNSUPPORTED",
            "Key retiming refuses time-stretched layers; reset the stretch first."
          );
        retimed.add(identity);
        const frame = context.comp.frameDuration;
        const map =
          op.op === "offsetKeys"
            ? (seconds: number) => seconds + op.frames * frame
            : (seconds: number) =>
                Math.round(op.anchorFrame + (seconds / frame - op.anchorFrame) * op.factor) * frame;
        for (const property of model.state.properties) {
          const times = property.keys.map((key) => map(key.timeSeconds));
          if (
            times.some(
              (seconds) =>
                !Number.isFinite(seconds) || Math.abs(seconds) > BATCH_CONTRACT.timingSeconds
            )
          )
            reject("INVALID_VALUE", "Retimed keys would leave native +/-10800-second bounds.");
          if (times.some((seconds, index) => index > 0 && seconds <= times[index - 1]! + 0.0000001))
            reject("INVALID_VALUE", "Retiming would merge keys of one property onto one frame.");
          property.keys.forEach((key, index) => (key.timeSeconds = times[index]!));
        }
        continue;
      }
      if (
        op.op === "rename" ||
        op.op === "setBlendMode" ||
        op.op === "setLayerEnabled" ||
        op.op === "setGuideLayer" ||
        op.op === "setLayerStyle"
      )
        continue;
      if (op.op === "setTrackMatte") {
        if (op.matte === null) {
          model.matte = null;
          continue;
        }
        resolve(op.matte);
        const matte = layerIdentity(op.matte);
        if (matte === identity) reject("INVALID_VALUE", "A layer cannot be its own track matte.");
        let link: string | null = matte;
        for (let depth = 0; link !== null; depth++) {
          if (link === identity || depth > LIMITS.inspectLayers)
            reject("INVALID_VALUE", "Track mattes would form a cycle.");
          link = models.get(link)?.matte ?? null;
        }
        model.matte = matte;
        continue;
      }
      if (op.op === "setOrder") {
        if (op.index > layerCount)
          reject("INVALID_VALUE", "Order index exceeds the live layer count at this operation.");
        continue;
      }
      if (op.op === "setText" || op.op === "setTextStyle") {
        if (model.state.type !== "text") reject("UNSUPPORTED", "Text edits require a text layer.");
        const source = model.state.properties.find(
          (entry) => entry.path.join("/") === TEXT_DOCUMENT_PATH.join("/")
        );
        if (!source) reject("PROPERTY_NOT_FOUND", "Source Text was not inspected.");
        if (source.expressionEnabled)
          reject("UNSUPPORTED", "Expression-driven Source Text is not writable.");
        if (source.keys.length > 0)
          reject("INVALID_VALUE", "Static text edits refuse keyed Source Text.");
        if (typeof source.value !== "string")
          reject("INVALID_VALUE", "Source Text has an unexpected value type.");
        if (op.op === "setText") source.value = op.text;
        else if (op.style.font !== undefined && !context.fonts.includes(op.style.font))
          reject(
            "FONT_MISSING",
            "The exact PostScript font is not installed.",
            missingFontHint(op.style.font, context.fonts)
          );
        continue;
      }
      if (op.op === "setExpression") {
        let target: { expressionEnabled: boolean };
        let dashAggregate: DashesPaint | null = null;
        if (op.vector !== undefined) {
          const node = contents(model, op.vector.slice(0, -1))[
            op.vector[op.vector.length - 1]! - 1
          ];
          if (!node) reject("PROPERTY_NOT_FOUND", "The inspected vector item does not exist.");
          const names = Object.keys(shapeExpressionFields(node.matchName));
          if (!names.includes(op.property))
            reject(
              "PROPERTY_NOT_FOUND",
              names.length === 0
                ? "This shape item has no value that takes an expression."
                : "Field '" + op.property + "' takes no expression on this shape item.",
              names.length === 0 ? undefined : "Fields: " + names.join(", ") + "."
            );
          if (op.property.startsWith("highlight") && node.gradientType !== "radial")
            reject("UNSUPPORTED", "Highlight values exist only on a radial gradient.");
          if (node.matchName === SHAPES.stroke && isDashSlotField(op.property)) {
            // A dash slot takes an expression only while active (AE 2026); each
            // active slot carries its own expression.
            const dashes = node.paint?.dashes;
            const slot = dashes?.slots[op.property];
            if (!dashes || !slot || !slot.active)
              reject(
                "PROPERTY_NOT_FOUND",
                "This dash slot is inactive; add the dashes with setStroke first (dashOffset needs an offset value)."
              );
            target = slot;
            dashAggregate = dashes;
          } else if (node.matchName === SHAPES.group && isGroupTransformField(op.property)) {
            const field = node.transform?.[op.property];
            if (!field)
              reject("PROPERTY_NOT_FOUND", "The inspected shape property is unavailable.");
            target = field;
          } else {
            const found =
              node.modifier?.params[op.property] ?? node.paint?.[op.property as PaintField];
            if (!found)
              reject("PROPERTY_NOT_FOUND", "The inspected shape property is unavailable.");
            target = found;
          }
        } else if (op.mask !== undefined) {
          const slots = liveMasks(model);
          target = slots[maskPosition(slots, op.mask)]![op.property as MaskKeyProperty];
        } else if (op.effect === undefined) {
          const rawPath = KEY_PROPERTY_ALIASES[op.property as keyof typeof KEY_PROPERTY_ALIASES];
          const path = rawPath.join("/");
          const expressionOption = optionSpec(rawPath);
          checkPropertyShown(op, op.property as KeyPropertyAlias, model.state);
          if (separatedInPlan.has(identity) && op.property.startsWith("position"))
            reject(
              "VALIDATION_FAILED",
              "Position separation changed earlier in this plan; add Position expressions in a later plan."
            );
          const found =
            model.state.properties.find((entry) => entry.path.join("/") === path) ??
            (expressionOption !== undefined && expressionOption.on === "material"
              ? ensureOptionChild(model, [...rawPath])
              : undefined);
          if (!found)
            reject(
              "PROPERTY_NOT_FOUND",
              "The inspected property is unavailable.",
              threeDOnly(path.split("/")) ? THREE_D_ONLY_HINT : undefined
            );
          if (found.dimensionsSeparated)
            reject(
              "UNSUPPORTED",
              "Separated Position takes expressions on positionX/positionY/positionZ."
            );
          target = found;
        } else {
          if (sealedEffects.has(identity)) reject("UNSUPPORTED", SEALED_EFFECTS_MESSAGE);
          if (model.effects === null) reject("UNSUPPORTED", "This layer type cannot hold effects.");
          if (model.effects === "incomplete")
            reject("LIMIT_EXCEEDED", "The layer has more effects than the inspected bound.");
          const slot = model.effects.find((entry) => entry.token === effectToken(op.effect!));
          if (!slot)
            reject(
              "PROPERTY_NOT_FOUND",
              "The effect does not exist or was removed earlier in the plan."
            );
          if ("matchName" in op.effect && slot.matchName !== op.effect.matchName)
            reject(
              "PROPERTY_NOT_FOUND",
              "Inspected effect " +
                op.effect.index +
                " is " +
                slot.matchName +
                ", not " +
                op.effect.matchName +
                "."
            );
          if (slot.params === null)
            reject("UNSUPPORTED", "Parameters of effects outside the catalog are not writable.");
          const param = slot.params.get(op.property);
          if (!param)
            reject(
              "PROPERTY_NOT_FOUND",
              "The effect has no expression-capable parameter " + op.property + "."
            );
          target = param;
        }
        if (op.expression === null && !target.expressionEnabled)
          reject("INVALID_VALUE", "The property has no expression to remove.");
        target.expressionEnabled = op.expression !== null;
        if (dashAggregate) recomputeDashesExpression(dashAggregate);
        continue;
      }
      if (op.op === "applyPreset") {
        if (model.effects === null) reject("UNSUPPORTED", "This layer type cannot hold effects.");
        if (model.effects === "incomplete")
          reject("LIMIT_EXCEEDED", "The layer has more effects than the inspected bound.");
        if (sealedEffects.has(identity)) reject("UNSUPPORTED", SEALED_EFFECTS_MESSAGE);
        sealedEffects.add(identity);
        continue;
      }
      if (
        op.op === "addEffect" ||
        op.op === "setEffectParams" ||
        op.op === "setEffectKeys" ||
        op.op === "removeEffect" ||
        op.op === "setEffectEnabled" ||
        op.op === "setEffectOrder"
      ) {
        if (sealedEffects.has(identity)) reject("UNSUPPORTED", SEALED_EFFECTS_MESSAGE);
        if (model.effects === null) reject("UNSUPPORTED", "This layer type cannot hold effects.");
        if (model.effects === "incomplete")
          reject("LIMIT_EXCEEDED", "The layer has more effects than the inspected bound.");
        const slots = model.effects;
        const values =
          op.op === "addEffect"
            ? Object.values(op.params ?? {})
            : op.op === "setEffectParams"
              ? Object.values(op.params)
              : [];
        // Layer parameters name a live layer of this comp at this operation, or {self: true}.
        for (const value of values)
          if (value !== null && typeof value === "object" && !Array.isArray(value)) {
            if ("self" in value && value.self === true) continue;
            const linked = models.get(layerIdentity(value as LayerTarget));
            if (!linked?.alive)
              reject("LAYER_NOT_FOUND", "A layer parameter names a missing or deleted layer.");
          }
        if (op.op === "addEffect") {
          if (slots.length >= BATCH_CONTRACT.limits.effectsPerLayer)
            reject(
              "LIMIT_EXCEEDED",
              "A layer holds at most " +
                BATCH_CONTRACT.limits.effectsPerLayer +
                " effects after an add."
            );
          slots.push(
            addedEffect(op.effect, op.effectRef === undefined ? "added" : "r:" + op.effectRef)
          );
          continue;
        }
        const position = slots.findIndex((slot) => slot.token === effectToken(op.effect));
        if (position < 0)
          reject(
            "PROPERTY_NOT_FOUND",
            "The effect does not exist or was removed earlier in the plan."
          );
        const slot = slots[position]!;
        if ("matchName" in op.effect && slot.matchName !== op.effect.matchName)
          reject(
            "PROPERTY_NOT_FOUND",
            "Inspected effect " +
              op.effect.index +
              " is " +
              slot.matchName +
              ", not " +
              op.effect.matchName +
              "."
          );
        if (op.op === "removeEffect") slots.splice(position, 1);
        else if (op.op === "setEffectOrder") {
          if (op.index > slots.length)
            reject(
              "INVALID_VALUE",
              "Effect index exceeds the layer's effect count at this operation."
            );
          slots.splice(position, 1);
          slots.splice(op.index - 1, 0, slot);
        } else if (op.op === "setEffectParams" || op.op === "setEffectKeys") {
          if (slot.params === null)
            reject("UNSUPPORTED", "Parameters of effects outside the catalog are not writable.");
          const names = op.op === "setEffectKeys" ? [op.param] : Object.keys(op.params);
          for (const name of names) {
            const param = slot.params.get(name);
            if (!param)
              reject("PROPERTY_NOT_FOUND", "The effect has no settable parameter " + name + ".");
            if (param.expressionEnabled)
              reject("UNSUPPORTED", "Expression-driven effect parameters are not writable.");
            param.keyed = op.op === "setEffectKeys";
          }
          if (op.op === "setEffectKeys") for (const key of op.keys) time(key.frame);
        }
        continue;
      }
      if (
        op.op === "addMask" ||
        op.op === "setMask" ||
        op.op === "setMaskKeys" ||
        op.op === "removeMask"
      ) {
        const slots = liveMasks(model);
        if (op.op === "addMask") {
          if (slots.length >= BATCH_CONTRACT.limits.inspectMasks)
            reject("LIMIT_EXCEEDED", "Resulting layer would exceed the mask inspection limit.");
          slots.push(addedMaskSlot(op.ref === undefined ? "added" : "r:" + op.ref));
          continue;
        }
        const position = maskPosition(slots, op.mask);
        const slot = slots[position]!;
        if (op.op === "removeMask") {
          slots.splice(position, 1);
        } else if (op.op === "setMask") {
          const checkProp = (prop: "path" | "feather" | "opacity" | "expansion") => {
            if (slot[prop].expressionEnabled)
              reject("UNSUPPORTED", "Expression-driven mask properties are not writable.");
            if (slot[prop].keyed)
              reject("INVALID_VALUE", "Remove keys before setting a static value.");
          };
          if (op.patch.shape !== undefined) checkProp("path");
          if (op.patch.feather !== undefined) checkProp("feather");
          if (op.patch.opacity !== undefined) checkProp("opacity");
          if (op.patch.expansion !== undefined) checkProp("expansion");
        } else {
          if (slot[op.property].expressionEnabled)
            reject("UNSUPPORTED", "Expression-driven mask properties are not writable.");
          for (const key of op.keys) time(key.frame);
          slot[op.property].keyed = true;
        }
        continue;
      }
      if (
        op.op === "addTextAnimator" ||
        op.op === "removeTextAnimator" ||
        op.op === "setTextAnimatorSelector"
      ) {
        if (model.state.type !== "text")
          reject("UNSUPPORTED", "Text animator edits require a text layer.");
        if (model.animators === null)
          reject("UNSUPPORTED", "This layer cannot hold text animators.");
        if (model.animators === "incomplete") {
          const limit = model.state.overLimit;
          reject(
            "LIMIT_EXCEEDED",
            limit?.selectors
              ? `Layer ${model.state.id} ("${limit.name}") has a text animator with ${limit.selectors} selectors, more than the ${TEXT_SELECTORS_LIMIT} an inspection reads, so its animators cannot be edited.`
              : "The layer has more animators than the inspected bound."
          );
        }
        const slots = model.animators;
        if (op.op === "addTextAnimator") {
          if (slots.length >= BATCH_CONTRACT.limits.inspectTextAnimators)
            reject(
              "LIMIT_EXCEEDED",
              "Resulting layer would exceed the text animator inspection limit."
            );
          slots.push({
            token: op.ref === undefined ? "added" : "r:" + op.ref,
            name: op.name ?? "",
            selectors: [
              {
                range: op.selector === undefined || !("expression" in op.selector),
                start: selectorFlag(),
                end: selectorFlag(),
                offset: selectorFlag()
              }
            ]
          });
          continue;
        }
        const position = slots.findIndex((slot) => slot.token === animatorToken(op.animator));
        if (position < 0)
          reject(
            "PROPERTY_NOT_FOUND",
            "The animator does not exist or was removed earlier in the plan."
          );
        const slot = slots[position]!;
        if (op.op === "removeTextAnimator") {
          slots.splice(position, 1);
          continue;
        }
        const selectorIndex = op.selector ?? 1;
        if (selectorIndex > slot.selectors.length)
          reject("PROPERTY_NOT_FOUND", "The animator has no selector at that index.");
        const selector = slot.selectors[selectorIndex - 1]!;
        if (!selector.range)
          reject(
            "UNSUPPORTED",
            "Only Range selectors are writable; this selector is an Expression or Wiggly selector."
          );
        for (const field of ["start", "end", "offset"] as const) {
          const value = op.patch[field];
          if (value === undefined) continue;
          if (selector[field].expressionEnabled)
            reject("UNSUPPORTED", "Expression-driven selector properties are not writable.");
          if (Array.isArray(value)) {
            for (const key of value) time(key.frame);
            selector[field].keyed = true;
          } else if (selector[field].keyed)
            reject("INVALID_VALUE", "Remove keys before setting a static selector value.");
        }
        continue;
      }
      if (op.op === "setTextKeys" || op.op === "setTextRangeStyle") {
        if (model.state.type !== "text") reject("UNSUPPORTED", "Text edits require a text layer.");
        const source = model.state.properties.find(
          (entry) => entry.path.join("/") === TEXT_DOCUMENT_PATH.join("/")
        );
        if (!source) reject("PROPERTY_NOT_FOUND", "Source Text was not inspected.");
        if (source.expressionEnabled)
          reject("UNSUPPORTED", "Expression-driven Source Text is not writable.");
        if (op.op === "setTextKeys") {
          for (const key of op.keys) time(key.frame);
          source.keys = op.keys.map((key) => ({
            timeSeconds: key.frame * context.comp.frameDuration,
            value: key.text
          }));
          source.value = op.keys[op.keys.length - 1]!.text;
          continue;
        }
        if (source.keys.length > 0)
          reject("INVALID_VALUE", "Static range style edits refuse keyed Source Text.");
        if (op.style.font !== undefined && !context.fonts.includes(op.style.font))
          reject(
            "FONT_MISSING",
            "The exact PostScript font is not installed.",
            missingFontHint(op.style.font, context.fonts)
          );
        continue;
      }
      // Stage 17 item 4 (D27): layer-level transform control.
      if (op.op === "setSeparateDimensions") {
        if (transformHidden(model.state, PROPERTY_ALIASES.position))
          reject("UNSUPPORTED", "An ambient light has no Position.");
        const position = model.state.properties.find(
          (entry) => entry.path.join("/") === PROPERTY_ALIASES.position.join("/")
        );
        if (!position) reject("PROPERTY_NOT_FOUND", "The inspected Position is unavailable.");
        if (position.expressionEnabled)
          reject(
            "UNSUPPORTED",
            "The position property is driven by an expression, which is not writable."
          );
        if (position.rovingKeys)
          reject(
            "UNSUPPORTED",
            "The position property has roving keys; setSeparateDimensions refuses them."
          );
        position.dimensionsSeparated = op.separate;
        if (op.separate) {
          ensureSeparatedChild(model, identity, [...SEPARATED_POSITION_ALIASES.positionX]);
          ensureSeparatedChild(model, identity, [...SEPARATED_POSITION_ALIASES.positionY]);
          if (spatialState(model.state))
            ensureSeparatedChild(model, identity, [...SEPARATED_POSITION_ALIASES.positionZ]);
          separatedInPlan.add(identity);
        } else {
          separatedInPlan.delete(identity);
        }
        continue;
      }
      if (op.op === "setAutoOrient") {
        if (op.mode === "towardCamera" && !model.state.threeD)
          reject("UNSUPPORTED", "Auto-orient towardCamera needs a 3D layer.", THREE_D_ONLY_HINT);
        continue;
      }
      const path = KEY_PROPERTY_ALIASES[op.property];
      if (threeDOnly(path) && !spatialState(model.state))
        reject("UNSUPPORTED", op.property + " needs a 3D layer.", THREE_D_ONLY_HINT);
      const option = optionSpec(path);
      checkPropertyShown(op, op.property, model.state);
      const separatedChild =
        op.property === "positionX" || op.property === "positionY" || op.property === "positionZ";
      let property: PropertyState | undefined;
      if (separatedChild) {
        // X/Y are writable only while Position is separated, and never in the
        // same plan that separated it (native key migration is unmodelled).
        if (separatedInPlan.has(identity))
          reject(
            "VALIDATION_FAILED",
            "Position was separated earlier in this plan; edit positionX/positionY in a later plan after inspecting again."
          );
        const position = model.state.properties.find(
          (entry) => entry.path.join("/") === PROPERTY_ALIASES.position.join("/")
        );
        if (!position || !position.dimensionsSeparated)
          reject(
            "VALIDATION_FAILED",
            "positionX/positionY require the layer's Position to be separated; run setSeparateDimensions {separate: true} in an earlier plan and inspect again."
          );
        property = ensureSeparatedChild(model, identity, [...path]);
      } else {
        property = model.state.properties.find((entry) => entry.path.join("/") === path.join("/"));
        // Material options inspect only when they differ from the default, are
        // keyed or carry an expression; an absent one is the default, unkeyed.
        if (!property && option !== undefined && option.on === "material")
          property = ensureOptionChild(model, [...path]);
        if (!property) reject("PROPERTY_NOT_FOUND", "The inspected property is unavailable.");
        if (property.dimensionsSeparated)
          reject(
            "UNSUPPORTED",
            "The " +
              op.property +
              " property has separated dimensions; use positionX/positionY" +
              (spatialState(model.state) ? "/positionZ" : "") +
              " instead."
          );
      }
      if (property.expressionEnabled)
        reject(
          "UNSUPPORTED",
          "The " +
            op.property +
            " property is driven by an expression, which is not writable; disable or remove the expression in After Effects first."
        );
      if (property.rovingKeys)
        reject(
          "UNSUPPORTED",
          "The " + op.property + " property has roving keys, which are not writable."
        );
      const spec = propertySpec(path)!;
      const colorOption = option !== undefined && "color" in option && option.color === true;
      const nativeLength =
        spatialState(model.state) && "threeDDimensions" in spec
          ? spec.threeDDimensions
          : spec.dimensions;
      const lengthIssue =
        !colorOption && (op.op === "setProperty" || op.op === "setKeyframes")
          ? valueLengthProblem(
              path,
              op.op === "setProperty" ? [op.value] : op.keys.map((key) => key.value),
              op.op === "setProperty"
                ? []
                : op.keys.flatMap((key) => [key.inTangent, key.outTangent]),
              spatialState(model.state)
            )
          : undefined;
      if (lengthIssue) reject("INVALID_VALUE", lengthIssue);
      if (colorOption) {
        // lightColor inspects as "#RRGGBB" (the host converts the native
        // 4-number value) and plan values are "#RRGGBB" strings.
        if (typeof property.value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(property.value))
          reject("INVALID_VALUE", "The inspected native value has unexpected dimensions.");
      } else if (
        spec.dimensions === 1
          ? typeof property.value !== "number"
          : !Array.isArray(property.value) ||
            property.value.length !== nativeLength ||
            !property.value.every((part) => typeof part === "number")
      )
        reject("INVALID_VALUE", "The inspected native value has unexpected dimensions.");
      if (op.op !== "setProperty" && !property.canVaryOverTime)
        reject("PROPERTY_NOT_ANIMATABLE", "The inspected property cannot be animated.");
      if (op.op === "setProperty" && property.keys.length > 0)
        reject("INVALID_VALUE", "Explicitly remove existing keys before assigning a static value.");
      // Same-plan static writes update the modeled value, so later operations
      // (the falloff options read lightFalloff) see them.
      if (op.op === "setProperty") property.value = op.value;
      if (op.property === "lightFalloff") {
        if (op.op === "removeKeyframes") falloffUnknown.add(model.state);
        else if (op.op !== "setKeyEase") falloffUnknown.delete(model.state);
      }
      // D27: a separated child the inspection does not list (an older panel
      // build) is synthesized with no keys, so the native host preflight is
      // authoritative for its key existence.
      const syntheticChild = syntheticChildren.has(identity + "/" + path.join("/"));
      const writtenTimes: number[] = [];
      if (op.op === "setKeyframes") {
        if (op.replace === true) {
          // replace removes every existing key before the new keys are written.
          property.keys = [];
        }
        for (const key of op.keys) {
          const seconds = time(key.frame);
          writtenTimes.push(seconds);
          const index = property.keys.findIndex(
            (entry) => Math.abs(entry.timeSeconds - seconds) < 0.0000001
          );
          if (index < 0) property.keys.push({ timeSeconds: seconds, value: key.value });
          else property.keys[index] = { timeSeconds: seconds, value: key.value };
          if (property.keys.length > LIMITS.inspectKeys)
            reject("LIMIT_EXCEEDED", "Resulting property exceeds the key inspection limit.");
        }
      }
      if (op.op === "removeKeyframes")
        for (const frame of op.frames) {
          const seconds = time(frame);
          writtenTimes.push(seconds);
          const index = property.keys.findIndex(
            (entry) => Math.abs(entry.timeSeconds - seconds) < 0.0000001
          );
          if (index < 0) {
            // A synthesized child lists no native keys; the host preflight
            // decides whether the key exists.
            if (!syntheticChild)
              reject(
                "INVALID_VALUE",
                "No inspected or earlier-created key exists at a removal frame."
              );
            continue;
          }
          property.keys.splice(index, 1);
        }
      if (op.op === "setKeyEase") {
        if (property.keys.length === 0 && !syntheticChild)
          reject("INVALID_VALUE", "The " + op.property + " property has no keys to re-ease.");
        if (op.frames !== undefined)
          for (const frame of op.frames) {
            const seconds = time(frame);
            writtenTimes.push(seconds);
            if (
              !syntheticChild &&
              !property.keys.some((entry) => Math.abs(entry.timeSeconds - seconds) < 0.0000001)
            )
              reject(
                "INVALID_VALUE",
                "No key exists at frame " + frame + " on " + op.property + "."
              );
          }
        else writtenTimes.push(...property.keys.map((entry) => entry.timeSeconds));
      }
      if (op.op === "setKeyframes" || op.op === "removeKeyframes" || op.op === "setKeyEase") {
        let states = customEasing.get(property) ?? [];
        if (op.op === "setKeyframes" && op.replace === true) states = [];
        states = states.filter(
          (state) =>
            !writtenTimes.some((seconds) => Math.abs(seconds - state.timeSeconds) < 0.0000001)
        );
        if (op.op === "setKeyframes")
          for (const key of op.keys)
            if (key.ease === "custom") states.push({ timeSeconds: time(key.frame), key });
        if (op.op === "setKeyEase" && op.ease === "custom")
          for (const seconds of writtenTimes)
            states.push({
              timeSeconds: seconds,
              key: {
                frame: 0,
                value: 0,
                ease: "custom",
                incoming: op.incoming,
                outgoing: op.outgoing
              }
            });
        customEasing.set(property, states);
        // A synthesized child's unlisted native keys may already neighbor these
        // times; the host preflight checks the speeds there.
        if (!syntheticChild)
          for (const { timeSeconds, key } of states) {
            if (
              !property.keys.some((entry) => entry.timeSeconds < timeSeconds - 0.0000001) &&
              key.incoming.some((ease) => ease.speed !== 0)
            )
              reject(
                "INVALID_VALUE",
                "Nonzero incoming speed requires an earlier key at this operation."
              );
            if (
              !property.keys.some((entry) => entry.timeSeconds > timeSeconds + 0.0000001) &&
              key.outgoing.some((ease) => ease.speed !== 0)
            )
              reject(
                "INVALID_VALUE",
                "Nonzero outgoing speed requires a later key at this operation."
              );
          }
      }
    } catch (error) {
      if (!(error instanceof MotionAgentError)) throw error;
      return { ...error.detail, operationIndex };
    }
  }
  return undefined;
}
