// Template expansion (PLAN 4.1, Stage 3): rewrites applyTemplate operations
// into ordinary EditPlan operations from the inspected state plus measured
// world boxes, before structural validation. Pure and deterministic: same
// inputs give deep-equal outputs. Refusals throw MotionAgentError with the
// caller's operation index and a message naming the template.
import {
  KEY_PROPERTY_ALIASES,
  PROPERTY_ALIASES,
  agentError,
  classifyLets,
  evaluate,
  formulaNames,
  parseFormula,
  tNameScope,
  FormulaError,
  MEASURED_NAMES,
  TEMPLATE_LIMITS,
  type EditPlan,
  type FormulaAst,
  type JsonValue,
  type LayerState,
  type PlanContext,
  type PlanOperation,
  type TemplateFile
} from "@motion-mcp/contracts";
import { MotionAgentError } from "./errors";
import { chainMatrix2D, type Transform2D, type WorldMeasure } from "./geometry";

export type TemplateMeasure = WorldMeasure | null;
// layerId -> frame -> measured world box (null when the layer has none: 3D
// layers, layers with a 3D parent, nulls, cameras and lights).
export type TemplateMeasures = ReadonlyMap<number, ReadonlyMap<number, TemplateMeasure>>;
export interface TemplateNeed {
  layerId: number;
  frame: number;
}
export interface TemplateExpansion {
  plan: EditPlan;
  notes: string[];
  // sources[k] is the caller's operation index of expanded operation k.
  sources: number[];
}

// Earlier ordinary operations that name a target layer yet cannot change its
// transform, size, timing or measured box. Anything else refuses.
const HARMLESS_EARLIER = new Set([
  "setFill",
  "setStroke",
  "setRoundness",
  "setTrimPaths",
  "setGradient",
  "addShapeModifier",
  "setShapeModifier",
  "removeShapeModifier",
  "addEffect",
  "setEffectParams",
  "setEffectKeys",
  "removeEffect",
  "setEffectEnabled",
  "setEffectOrder",
  "setBlendMode",
  "setLayerEnabled",
  "setGuideLayer",
  "setLayerStyle",
  "addMarkers",
  "removeOwnedMarkers",
  "addMask",
  "setMask",
  "setMaskKeys",
  "removeMask",
  "rename",
  "setLayerSwitches"
]);
const TRANSFORM_ALIASES = new Set([
  "anchorPoint",
  "position",
  "scale",
  "rotation",
  "positionX",
  "positionY",
  "positionZ",
  "rotationX",
  "rotationY",
  "orientation"
]);
const FRAME_FIELDS = new Set([
  "frame",
  "inFrame",
  "outFrame",
  "startFrame",
  "sourceFrame",
  "frames"
]);
const SUBSTITUTION = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g;
const EXACT_SUBSTITUTION = /^\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const FRAME_TOLERANCE = 0.001;

type Reject = (code: Parameters<typeof agentError>[0], message: string) => never;

interface SimKey {
  frame: number;
  value: JsonValue;
}
interface SimProperty {
  value: JsonValue;
  keys: SimKey[];
  expressionEnabled: boolean;
  dimensionsSeparated: boolean;
  subFrameKeys: boolean;
}
interface SimLayer {
  id: number;
  type: LayerState["type"];
  locked: boolean;
  threeD: boolean;
  parentId: number | null;
  timing: { start: number; in: number; out: number };
  properties: Map<string, SimProperty>;
  dirty: boolean;
}
interface TargetContext {
  id: number;
  index: number;
  stackIndex: number;
  // The anchor frame: the caller's frame or the template's anchor. Undefined
  // only for anchor none without a caller frame, which reads at inFrame.
  t: number | undefined;
  readFrame: number;
  measureFrame: number;
  inFrame: number;
  outFrame: number;
  measure: TemplateMeasure | undefined;
}
type Iteration =
  | { kind: "once" }
  | { kind: "repeat"; i: number; n: number }
  | { kind: "target"; target: TargetContext; n: number };

function pathKey(path: readonly string[]): string {
  return path.join("/");
}
// The visible frames of one inspected layer (PLAN 4.1): in is the first visible
// frame, out the frame AFTER the last visible one. Both clamp to
// 0..durationFrames, so a full-length layer ends on durationFrames.
function visibleFrames(
  inSeconds: number,
  outSeconds: number,
  fd: number,
  durationFrames: number
): { inFrame: number; outFrame: number } {
  const clamp = (frame: number): number => Math.min(Math.max(frame, 0), durationFrames);
  const a = Math.round(inSeconds / fd);
  const b = Math.round(outSeconds / fd);
  return { inFrame: clamp(Math.min(a, b)), outFrame: clamp(Math.max(a, b)) };
}
function deepEqual(a: JsonValue, b: JsonValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Every {id: n} target an operation names, at any depth.
function namedLayerIds(value: unknown, into: Set<number>): void {
  if (Array.isArray(value)) {
    for (const item of value) namedLayerIds(item, into);
    return;
  }
  if (!isRecord(value)) return;
  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0] === "id" && typeof value.id === "number") {
    into.add(value.id);
    return;
  }
  for (const item of Object.values(value)) namedLayerIds(item, into);
}

// All formula sources of a template: let entries, repeat and when hold raw
// formula text (no "="), operation values hold "=formula" strings. Review 8b:
// measured names and t used only in let/repeat/when must be collected too.
function formulaSources(template: TemplateFile): string[] {
  const sources: string[] = [];
  for (const [, source] of template.let) sources.push(source);
  for (const step of template.steps) {
    if (step.repeat !== undefined && step.repeat !== "targets") sources.push(step.repeat);
    if (step.when !== undefined) sources.push(step.when);
    const walk = (value: unknown): void => {
      if (typeof value === "string") {
        if (value.startsWith("=")) sources.push(value.slice(1));
      } else if (Array.isArray(value)) for (const item of value) walk(item);
      else if (isRecord(value)) for (const item of Object.values(value)) walk(item);
    };
    for (const op of step.do) walk(op);
  }
  return sources;
}
function usedNames(template: TemplateFile, cache: Map<string, FormulaAst>): Set<string> {
  const names = new Set<string>();
  for (const source of formulaSources(template)) {
    try {
      let ast = cache.get(source);
      if (ast === undefined) {
        ast = parseFormula(source);
        cache.set(source, ast);
      }
      for (const name of formulaNames(ast)) names.add(name);
    } catch {
      // Unparseable formulas refuse when evaluated; the load check owns them.
    }
  }
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      for (const match of value.matchAll(SUBSTITUTION)) names.add(match[1]!);
    } else if (Array.isArray(value)) for (const item of value) walk(item);
    else if (isRecord(value)) for (const item of Object.values(value)) walk(item);
  };
  for (const step of template.steps) for (const op of step.do) walk(op);
  return names;
}
function templateNeedsMeasures(template: TemplateFile, cache: Map<string, FormulaAst>): boolean {
  if (template.steps.some((step) => step.do.some((op) => op.op === "place"))) return true;
  const names = usedNames(template, cache);
  return MEASURED_NAMES.some((name) => names.has(name));
}

export function templateNeeds(
  plan: EditPlan,
  context: PlanContext,
  templates: readonly TemplateFile[]
): TemplateNeed[] {
  const byId = new Map(templates.map((template) => [template.id, template]));
  const cache = new Map<string, FormulaAst>();
  const states = new Map(context.layers.map((state) => [state.id, state]));
  const fd = context.comp.frameDuration;
  const durationFrames = Math.round(context.comp.durationSeconds / fd);
  const lastFrame = Math.max(durationFrames - 1, 0);
  const needs = new Map<string, TemplateNeed>();
  for (const op of plan.operations) {
    if (op.op !== "applyTemplate") continue;
    const template = byId.get(op.template);
    if (template === undefined || !templateNeedsMeasures(template, cache)) continue;
    for (const { id } of op.layers) {
      const state = states.get(id);
      if (state === undefined) continue;
      const { inFrame, outFrame } = visibleFrames(
        state.timing.inSeconds,
        state.timing.outSeconds,
        fd,
        durationFrames
      );
      // The anchor frame: the caller's frame, or the template's anchor. Anchor
      // none without a caller frame reads at the first visible frame; a box is
      // always measured at min(readFrame, lastFrame) (PLAN 4.1).
      const readFrame = op.frame ?? (template.anchor === "out" ? outFrame : inFrame);
      const measureFrame = Math.min(Math.max(readFrame, 0), lastFrame);
      needs.set(id + ":" + measureFrame, { layerId: id, frame: measureFrame });
    }
  }
  return [...needs.values()];
}

export function expandTemplates(
  plan: EditPlan,
  context: PlanContext,
  measures: TemplateMeasures,
  templates: readonly TemplateFile[]
): TemplateExpansion {
  const byId = new Map(templates.map((template) => [template.id, template]));
  const fd = context.comp.frameDuration;
  const fps = context.comp.frameRate;
  const durationFrames = Math.round(context.comp.durationSeconds / fd);
  const lastFrame = Math.max(durationFrames - 1, 0);
  const formulaCache = new Map<string, FormulaAst>();
  const sim = new Map<number, SimLayer>();
  // The inspected scale of every layer, snapshotted before any step runs:
  // place compares it with the simulated scale to detect an earlier resize.
  const originalScale = new Map<number, SimProperty>();
  for (const state of context.layers) {
    const properties = new Map<string, SimProperty>();
    for (const property of state.properties) {
      let subFrameKeys = false;
      const keys: SimKey[] = [];
      for (const key of property.keys) {
        const frames = key.timeSeconds / fd;
        const rounded = Math.round(frames);
        if (Math.abs(frames - rounded) > FRAME_TOLERANCE) subFrameKeys = true;
        keys.push({ frame: rounded, value: key.value });
      }
      keys.sort((a, b) => a.frame - b.frame);
      properties.set(pathKey(property.path), {
        value: property.value,
        keys,
        expressionEnabled: property.expressionEnabled,
        dimensionsSeparated: property.dimensionsSeparated,
        subFrameKeys
      });
    }
    const scale = properties.get(pathKey(PROPERTY_ALIASES.scale));
    if (scale !== undefined)
      originalScale.set(state.id, { ...scale, keys: scale.keys.map((key) => ({ ...key })) });
    sim.set(state.id, {
      id: state.id,
      type: state.type,
      locked: state.locked,
      threeD: state.threeD,
      parentId: state.parentId,
      timing: {
        start: state.timing.startSeconds,
        in: state.timing.inSeconds,
        out: state.timing.outSeconds
      },
      properties,
      dirty: false
    });
  }
  // Layers created by expanded operations, by ref; only their 3D switch is
  // tracked (padding), the ordinary validator owns the rest.
  const created = new Map<string, { threeD: boolean }>();
  const operations: PlanOperation[] = [];
  const sources: number[] = [];
  const notes: string[] = [];

  const parse = (source: string, reject: Reject, templateId: string): FormulaAst => {
    const cached = formulaCache.get(source);
    if (cached !== undefined) return cached;
    try {
      const ast = parseFormula(source);
      formulaCache.set(source, ast);
      return ast;
    } catch (error) {
      return reject(
        "INVALID_VALUE",
        'Template "' +
          templateId +
          '": ' +
          (error instanceof FormulaError ? error.message : "a formula does not parse.")
      );
    }
  };

  for (const [callerIndex, op] of plan.operations.entries()) {
    if (op.op !== "applyTemplate") {
      operations.push(op);
      sources.push(callerIndex);
      continue;
    }
    const reject: Reject = (code, message): never => {
      throw new MotionAgentError(agentError(code, message, { operationIndex: callerIndex }));
    };
    const template = byId.get(op.template);
    if (template === undefined)
      reject(
        "INVALID_VALUE",
        'Unknown template "' +
          op.template +
          '". Available templates: ' +
          (byId.size > 0 ? [...byId.keys()].join(", ") : "none") +
          "."
      );
    const templateId = template.id;
    const fail: (code: Parameters<typeof agentError>[0], message: string) => never = (
      code,
      message
    ) => reject(code, 'Template "' + templateId + '" ' + message);

    // Target layers.
    const ids = op.layers.map((layer) => layer.id);
    if (new Set(ids).size !== ids.length)
      fail("INVALID_VALUE", "names the same layer twice; pass unique layer ids.");
    if (ids.length < template.targets.min || ids.length > template.targets.max)
      fail(
        "INVALID_VALUE",
        "takes " +
          template.targets.min +
          ".." +
          template.targets.max +
          " target layers; got " +
          ids.length +
          "."
      );
    const targetStates = ids.map((id) => {
      const layer = sim.get(id);
      if (layer === undefined)
        fail("LAYER_NOT_FOUND", "layer " + id + " is not in the inspection.");
      if (layer.locked) fail("LAYER_LOCKED", "layer " + id + " is locked.");
      if (template.targets.type === "text" && layer.type !== "text")
        fail("INVALID_VALUE", "takes text layers; layer " + id + " is a " + layer.type + ".");
      if (template.targets.type === "shape" && layer.type !== "shape")
        fail("INVALID_VALUE", "takes shape layers; layer " + id + " is a " + layer.type + ".");
      if (layer.type === "camera" || layer.type === "light")
        fail("INVALID_VALUE", "cannot target camera or light layer " + id + ".");
      return layer;
    });

    // Earlier ordinary operations that name a target refuse unless harmless.
    const targetIds = new Set(ids);
    for (const earlier of plan.operations.slice(0, callerIndex)) {
      if (earlier.op === "applyTemplate") continue;
      const named = new Set<number>();
      namedLayerIds(earlier, named);
      const hit = [...named].find((id) => targetIds.has(id));
      if (hit === undefined) continue;
      const harmless =
        HARMLESS_EARLIER.has(earlier.op) &&
        (earlier.op !== "setLayerSwitches" ||
          !("switches" in earlier && isRecord(earlier.switches) && "threeD" in earlier.switches));
      if (!harmless)
        fail(
          "UNSUPPORTED",
          "reads the inspected state of layer " +
            hit +
            ", but an earlier " +
            earlier.op +
            " names it; put applyTemplate first or in its own plan."
        );
    }

    // Params: caller values or defaults, typed for {{name}} and numeric for formulas.
    const given = op.params ?? {};
    for (const name of Object.keys(given))
      if (!template.params.some((param) => param.name === name))
        fail(
          "INVALID_VALUE",
          'has no param "' +
            name +
            '"; valid params: ' +
            (template.params.length > 0
              ? template.params.map((param) => param.name).join(", ")
              : "none") +
            "."
        );
    const values = new Map<string, number | boolean | string>();
    const numeric = new Map<string, number>();
    for (const param of template.params) {
      // Own-property reads only: inherited names such as constructor are not params.
      const raw = Object.prototype.hasOwnProperty.call(given, param.name)
        ? given[param.name]
        : param.default;
      if (raw === undefined)
        fail("INVALID_VALUE", 'param "' + param.name + '" needs a value (it has no default).');
      if (param.type === "number") {
        if (typeof raw !== "number")
          fail("INVALID_VALUE", 'param "' + param.name + '" is a number.');
        if (param.min !== undefined && raw < param.min)
          fail(
            "INVALID_VALUE",
            'param "' + param.name + '" is below its minimum ' + param.min + "."
          );
        if (param.max !== undefined && raw > param.max)
          fail(
            "INVALID_VALUE",
            'param "' + param.name + '" is above its maximum ' + param.max + "."
          );
        values.set(param.name, raw);
        numeric.set(param.name, raw);
      } else if (param.type === "frames") {
        // default/min/max are seconds; the caller passes whole frames.
        const toFrames = (seconds: number): number => Math.round(seconds * fps);
        let frames: number;
        if (Object.prototype.hasOwnProperty.call(given, param.name)) {
          if (typeof raw !== "number" || !Number.isSafeInteger(raw))
            fail("INVALID_VALUE", 'param "' + param.name + '" is whole frames (an integer).');
          frames = raw;
        } else frames = toFrames(raw as number);
        if (param.min !== undefined && frames < toFrames(param.min))
          fail(
            "INVALID_VALUE",
            'param "' + param.name + '" is below its minimum of ' + param.min + " s."
          );
        if (param.max !== undefined && frames > toFrames(param.max))
          fail(
            "INVALID_VALUE",
            'param "' + param.name + '" is above its maximum of ' + param.max + " s."
          );
        values.set(param.name, frames);
        numeric.set(param.name, frames);
      } else if (param.type === "boolean") {
        if (typeof raw !== "boolean")
          fail("INVALID_VALUE", 'param "' + param.name + '" is a boolean.');
        values.set(param.name, raw);
        numeric.set(param.name, raw ? 1 : 0);
      } else if (param.type === "choice") {
        if (
          typeof raw !== "string" ||
          !isRecord(param.options) ||
          !Object.prototype.hasOwnProperty.call(param.options, raw)
        )
          fail(
            "INVALID_VALUE",
            'param "' +
              param.name +
              '" is one of: ' +
              Object.keys(param.options ?? {}).join(", ") +
              "."
          );
        values.set(param.name, raw);
        for (const [name, value] of Object.entries(
          (param.options as Record<string, Record<string, number>>)[raw]!
        ))
          numeric.set(name, value);
      } else if (param.type === "color") {
        if (typeof raw !== "string" || !HEX_COLOR.test(raw))
          fail("INVALID_VALUE", 'param "' + param.name + '" is #RRGGBB.');
        values.set(param.name, raw);
      } else {
        if (typeof raw !== "string" || raw.length > TEMPLATE_LIMITS.textParamChars)
          fail(
            "INVALID_VALUE",
            'param "' +
              param.name +
              '" is text of at most ' +
              TEMPLATE_LIMITS.textParamChars +
              " characters."
          );
        values.set(param.name, raw);
      }
    }

    // Anchor frames. A caller's frame for an out template may equal
    // durationFrames (the frame after the last visible one); every other
    // anchor stays inside 0..lastFrame (PLAN 4.1).
    const maxCallerFrame = template.anchor === "out" ? durationFrames : lastFrame;
    if (op.frame !== undefined && (op.frame < 0 || op.frame > maxCallerFrame))
      fail(
        "INVALID_VALUE",
        "frame " +
          op.frame +
          " is outside the comp (frames 0.." +
          maxCallerFrame +
          "); pass a frame inside the comp."
      );
    const stackIndexOf = new Map(context.layers.map((state, index) => [state.id, index + 1]));
    const targetContexts: TargetContext[] = targetStates.map((layer, index) => {
      const { inFrame, outFrame } = visibleFrames(
        layer.timing.in,
        layer.timing.out,
        fd,
        durationFrames
      );
      const t =
        op.frame ??
        (template.anchor === "in" ? inFrame : template.anchor === "out" ? outFrame : undefined);
      // Anchor none without a caller frame measures and reads resting values at
      // the target's first visible frame; only formulas that use t need frame.
      const readFrame = t ?? inFrame;
      const measureFrame = Math.min(Math.max(readFrame, 0), lastFrame);
      return {
        id: layer.id,
        index,
        stackIndex: stackIndexOf.get(layer.id) ?? index + 1,
        t,
        readFrame,
        measureFrame,
        inFrame,
        outFrame,
        measure: measures.get(layer.id)?.get(measureFrame)
      };
    });
    const names = usedNames(template, formulaCache);
    const measuredUsed = templateNeedsMeasures(template, formulaCache);
    if (names.has("t") && op.frame === undefined && template.anchor === "none")
      fail("INVALID_VALUE", "uses t but its anchor is none; pass frame.");
    if (measuredUsed) {
      for (const target of targetContexts) {
        if (!target.measure)
          fail(
            "UNSUPPORTED",
            "needs a measured box for layer " +
              target.id +
              " at frame " +
              target.measureFrame +
              ", but the layer has none (3D layers, layers with a 3D parent, nulls, cameras and lights have none)."
          );
      }
    }
    // Measured reads use the pre-plan snapshot; a layer an earlier operation
    // changed refuses instead of reading a stale box.
    const dirtyAtStart = new Set(
      [...sim.values()].filter((layer) => layer.dirty).map((layer) => layer.id)
    );
    if (measuredUsed)
      for (const target of targetContexts)
        if (dirtyAtStart.has(target.id))
          fail(
            "UNSUPPORTED",
            "reads measured boxes, but layer " +
              target.id +
              " was changed by an earlier operation; put applyTemplate first or in its own plan."
          );

    const uid = ids.length > 0 ? ids[0]! : callerIndex;
    const letKinds = classifyLets(template);
    // Global per-use names (PLAN 4.1): first is the earliest anchor frame of
    // all targets, topmost and lowest their smallest and largest inspected
    // stack index (the context's layer order is the stack, index 1 first).
    const firstFrame =
      targetContexts.length > 0 ? Math.min(...targetContexts.map((target) => target.readFrame)) : 0;
    const topmostIndex =
      targetContexts.length > 0
        ? Math.min(...targetContexts.map((target) => target.stackIndex))
        : 1;
    const lowestIndex =
      targetContexts.length > 0
        ? Math.max(...targetContexts.map((target) => target.stackIndex))
        : 1;

    // Resting value of one simulated property at a frame (neighbour-key rule).
    const restingProperty = (
      property: SimProperty,
      layerId: number,
      frame: number | undefined,
      what: string
    ): JsonValue => {
      if (property.expressionEnabled)
        fail(
          "UNSUPPORTED",
          "reads " + what + " of layer " + layerId + ", but the property is expression-driven."
        );
      if (property.subFrameKeys)
        fail(
          "UNSUPPORTED",
          "reads " + what + " of layer " + layerId + ", but its keys are off whole frames."
        );
      if (property.keys.length === 0) return property.value;
      if (frame === undefined)
        fail(
          "INVALID_VALUE",
          "reads keyed " + what + " of layer " + layerId + " but gives no anchor frame; pass frame."
        );
      const exact = property.keys.find((key) => key.frame === frame);
      if (exact !== undefined) return exact.value;
      const prev = [...property.keys].reverse().find((key) => key.frame < frame);
      const next = property.keys.find((key) => key.frame > frame);
      if (prev !== undefined && next !== undefined) {
        if (!deepEqual(prev.value, next.value))
          fail(
            "UNSUPPORTED",
            "reads " +
              what +
              " of layer " +
              layerId +
              " at frame " +
              frame +
              ", between keys at " +
              prev.frame +
              " and " +
              next.frame +
              " with different values; move the anchor frame or put applyTemplate in its own plan."
          );
        return prev.value;
      }
      return (prev ?? next)!.value;
    };
    const resting = (
      layerId: number,
      path: string,
      frame: number | undefined,
      what: string
    ): JsonValue => {
      const layer = sim.get(layerId)!;
      const property = layer.properties.get(path);
      if (property === undefined)
        fail("PROPERTY_NOT_FOUND", "layer " + layerId + " has no " + what + ".");
      return restingProperty(property, layerId, frame, what);
    };
    const restingNumber = (
      layerId: number,
      path: string,
      frame: number | undefined,
      what: string
    ): number => {
      const value = resting(layerId, path, frame, what);
      if (typeof value !== "number")
        fail("UNSUPPORTED", what + " of layer " + layerId + " is not a number.");
      return value;
    };
    const restingPair = (
      layerId: number,
      path: string,
      frame: number | undefined,
      what: string
    ): number[] => {
      const value = resting(layerId, path, frame, what);
      if (!Array.isArray(value) || typeof value[0] !== "number" || typeof value[1] !== "number")
        fail("UNSUPPORTED", what + " of layer " + layerId + " is not a number pair.");
      return value as number[];
    };

    // Aggregates over all targets' snapshot boxes, computed on first read.
    const AGGREGATE_NAMES = new Set(["gx", "gy", "gw", "gh", "maxw", "maxh", "sumw", "sumh"]);
    let aggregates: Map<string, number> | undefined;
    const aggregate = (name: string): number | undefined => {
      if (!AGGREGATE_NAMES.has(name)) return undefined;
      if (aggregates === undefined) {
        aggregates = new Map();
        const boxes: [number, number, number, number][] = [];
        for (const target of targetContexts) {
          const box = target.measure?.box;
          if (box === undefined)
            fail(
              "UNSUPPORTED",
              "reads " +
                name +
                ", but layer " +
                target.id +
                " has no measured box at frame " +
                target.measureFrame +
                "."
            );
          boxes.push(box);
        }
        let left = Infinity,
          top = Infinity,
          right = -Infinity,
          bottom = -Infinity;
        let maxw = 0,
          maxh = 0,
          sumw = 0,
          sumh = 0;
        for (const box of boxes) {
          left = Math.min(left, box[0]);
          top = Math.min(top, box[1]);
          right = Math.max(right, box[0] + box[2]);
          bottom = Math.max(bottom, box[1] + box[3]);
          maxw = Math.max(maxw, box[2]);
          maxh = Math.max(maxh, box[3]);
          sumw += box[2];
          sumh += box[3];
        }
        aggregates.set("gx", (left + right) / 2);
        aggregates.set("gy", (top + bottom) / 2);
        aggregates.set("gw", right - left);
        aggregates.set("gh", bottom - top);
        aggregates.set("maxw", maxw);
        aggregates.set("maxh", maxh);
        aggregates.set("sumw", sumw);
        aggregates.set("sumh", sumh);
      }
      return aggregates.get(name);
    };

    // One iteration's lookup: globals, params, in-scope lets, then i/n and the
    // per-target names. Per-target reads are lazy and cached per target.
    const targetCaches = new Map<number, Map<string, number>>();
    const buildLookup = (iteration: Iteration): ((name: string) => number | undefined) => {
      const scope = new Map<string, number>();
      scope.set("W", context.comp.width);
      scope.set("H", context.comp.height);
      scope.set("fps", fps);
      scope.set("uid", uid);
      scope.set("first", firstFrame);
      scope.set("topmost", topmostIndex);
      scope.set("lowest", lowestIndex);
      if (op.frame !== undefined) scope.set("t", op.frame);
      for (const [name, value] of numeric) scope.set(name, value);
      if (iteration.kind === "repeat") {
        scope.set("i", iteration.i);
        scope.set("n", iteration.n);
      } else if (iteration.kind === "target") {
        scope.set("i", iteration.target.index);
        scope.set("n", iteration.n);
      }
      const lookup = (name: string): number | undefined => {
        const held = scope.get(name);
        if (held !== undefined) return held;
        if (iteration.kind !== "target") return aggregate(name);
        const target = iteration.target;
        let cache = targetCaches.get(target.id);
        if (cache === undefined) {
          cache = new Map();
          targetCaches.set(target.id, cache);
        }
        const cached = cache.get(name);
        if (cached !== undefined) return cached;
        let value: number | undefined;
        if (name === "in") value = target.inFrame;
        else if (name === "out") value = target.outFrame;
        else if (name === "t" && tNameScope(template.anchor) === "target") value = target.t;
        else if (name === "x" || name === "y" || name === "z") {
          const pair = restingPair(
            target.id,
            pathKey(PROPERTY_ALIASES.position),
            target.readFrame,
            "position"
          );
          value = name === "x" ? pair[0]! : name === "y" ? pair[1]! : (pair[2] ?? 0);
        } else if (name === "sx" || name === "sy") {
          const pair = restingPair(
            target.id,
            pathKey(PROPERTY_ALIASES.scale),
            target.readFrame,
            "scale"
          );
          value = name === "sx" ? pair[0]! : pair[1]!;
        } else if (name === "r")
          value = restingNumber(
            target.id,
            pathKey(PROPERTY_ALIASES.rotation),
            target.readFrame,
            "rotation"
          );
        else if (name === "o")
          value = restingNumber(
            target.id,
            pathKey(PROPERTY_ALIASES.opacity),
            target.readFrame,
            "opacity"
          );
        else if (name === "w" || name === "h" || name === "cx" || name === "cy") {
          const box = target.measure?.box;
          if (box === undefined)
            fail(
              "UNSUPPORTED",
              "reads " + name + " of layer " + target.id + ", but no box was measured."
            );
          value =
            name === "w"
              ? box[2]
              : name === "h"
                ? box[3]
                : name === "cx"
                  ? box[0] + box[2] / 2
                  : box[1] + box[3] / 2;
        } else if (name === "beforew" || name === "beforeh") {
          let sum = 0;
          for (let index = 0; index < target.index; index += 1) {
            const box = targetContexts[index]!.measure?.box;
            if (box === undefined)
              fail(
                "UNSUPPORTED",
                "reads " +
                  name +
                  " of layer " +
                  target.id +
                  ", but layer " +
                  targetContexts[index]!.id +
                  " has no measured box."
              );
            sum += name === "beforew" ? box[2] : box[3];
          }
          value = sum;
        } else return aggregate(name);
        if (value === undefined) return undefined;
        cache.set(name, value);
        return value;
      };
      // Lets run in list order, each evaluated with the full lookup of this
      // iteration, so a let may use target names and aggregates; a let sees
      // only the lets listed before it, and only runs when its names are
      // available in this iteration (PLAN 4.1, review 8a).
      const allowLet = (kind: string): boolean =>
        iteration.kind === "target" ||
        (iteration.kind === "repeat" ? kind !== "target" : kind === "global");
      template.let.forEach(([name, source], index) => {
        if (!allowLet(letKinds[index]!)) return;
        scope.set(name, evaluateFormula(source, lookup));
      });
      return lookup;
    };

    const evaluateFormula = (
      source: string,
      lookup: (name: string) => number | undefined
    ): number => {
      const ast = parse(source, reject, templateId);
      try {
        return evaluate(ast, lookup, source);
      } catch (error) {
        if (error instanceof MotionAgentError) throw error;
        return fail(
          "INVALID_VALUE",
          error instanceof FormulaError ? error.message : "a formula failed."
        );
      }
    };

    const typedValue = (
      name: string,
      lookup: (name: string) => number | undefined
    ): number | boolean | string => {
      const held = values.get(name);
      if (held !== undefined) return held;
      const num = lookup(name);
      if (num === undefined) fail("INVALID_VALUE", 'substitutes unknown name "' + name + '".');
      return num;
    };

    // Substitutes formulas, {{name}} and "target" into one operation.
    const substitute = (
      value: unknown,
      field: string | null,
      iteration: Iteration,
      lookup: (name: string) => number | undefined
    ): unknown => {
      if (typeof value === "string") {
        if (field === "expression")
          return value.replace(SUBSTITUTION, (_match, name: string) =>
            String(typedValue(name, lookup))
          );
        if (value.startsWith("=")) {
          const result = evaluateFormula(value.slice(1), lookup);
          return field !== null && FRAME_FIELDS.has(field) ? Math.round(result) : result;
        }
        const exact = EXACT_SUBSTITUTION.exec(value);
        if (exact !== null) return typedValue(exact[1]!, lookup);
        if (value === "target" && field === "layer") {
          if (iteration.kind !== "target")
            fail("INVALID_VALUE", 'uses "layer": "target" outside a targets repeat.');
          return { id: iteration.target.id };
        }
        return value.replace(SUBSTITUTION, (_match, name: string) =>
          String(typedValue(name, lookup))
        );
      }
      if (Array.isArray(value))
        return value.map((item) => substitute(item, field, iteration, lookup));
      if (isRecord(value))
        return Object.fromEntries(
          Object.entries(value).map(([key, item]) => [
            key,
            substitute(item, key, iteration, lookup)
          ])
        );
      return value;
    };

    // Frame rules per field (PLAN 4.1, review 8e): key frames and ordinary
    // frame fields stay inside 0..lastFrame; outFrame is the frame after the
    // last visible one, 1..durationFrames; startFrame follows the ordinary
    // setTiming contract, which allows negative native start offsets (its
    // bounds are checked when the expanded plan is validated).
    const frameProblem = (frame: number, field: string): void => {
      const what = 'field "' + field + '"';
      if (!Number.isSafeInteger(frame))
        fail("INVALID_VALUE", "writes a non-integer frame " + frame + " on " + what + ".");
      if (field === "startFrame") return;
      if (field === "outFrame") {
        if (frame < 1 || frame > durationFrames)
          fail(
            "INVALID_VALUE",
            "writes outFrame " +
              frame +
              ", outside 1.." +
              durationFrames +
              "; move the anchor frame or change the formula."
          );
        return;
      }
      if (frame < 0)
        fail(
          "INVALID_VALUE",
          "writes frame " +
            frame +
            " on " +
            what +
            ", before the comp start (frames 0.." +
            lastFrame +
            "); move the anchor frame or change the formula."
        );
      if (frame > lastFrame)
        fail(
          "INVALID_VALUE",
          "writes frame " +
            frame +
            " on " +
            what +
            ", past the comp end (frames 0.." +
            lastFrame +
            "); move the anchor frame or shorten the formula."
        );
    };
    const validateFrames = (value: unknown, field: string | null): void => {
      if (typeof value === "number" && field !== null && FRAME_FIELDS.has(field))
        frameProblem(value, field);
      else if (Array.isArray(value)) for (const item of value) validateFrames(item, field);
      else if (isRecord(value))
        for (const [key, item] of Object.entries(value)) validateFrames(item, key);
    };

    const resolveLayer = (target: unknown): { id: number } | { ref: string } | undefined => {
      if (!isRecord(target)) return undefined;
      if (typeof target.id === "number") return { id: target.id };
      if (typeof target.ref === "string") return { ref: target.ref };
      return undefined;
    };
    // Own-property alias lookup: an inherited name such as constructor is not
    // a property alias; the ordinary validator refuses it later.
    const keyPath = (alias: unknown): readonly string[] | undefined =>
      typeof alias === "string" && Object.prototype.hasOwnProperty.call(KEY_PROPERTY_ALIASES, alias)
        ? KEY_PROPERTY_ALIASES[alias as keyof typeof KEY_PROPERTY_ALIASES]
        : undefined;
    const simLayerOf = (target: unknown): SimLayer | undefined => {
      const resolved = resolveLayer(target);
      return resolved !== undefined && "id" in resolved ? sim.get(resolved.id) : undefined;
    };
    const threeDOf = (target: unknown): boolean => {
      const resolved = resolveLayer(target);
      if (resolved === undefined) return false;
      if ("id" in resolved) return sim.get(resolved.id)?.threeD ?? false;
      return created.get(resolved.ref)?.threeD ?? false;
    };

    // Position/scale writes take three numbers on 3D layers, two elsewhere.
    const padDimensions = (op2: Record<string, unknown>, frame: number | undefined): void => {
      const alias = op2.property;
      if (alias !== "position" && alias !== "scale") return;
      const threeD = threeDOf(op2.layer);
      const pad = (value: unknown): unknown => {
        if (!Array.isArray(value) || value.some((item) => typeof item !== "number")) return value;
        if (threeD && value.length === 2) {
          let z = alias === "scale" ? 100 : 0;
          const layer = simLayerOf(op2.layer);
          if (layer !== undefined) {
            const restingValue = resting(layer.id, pathKey(PROPERTY_ALIASES[alias]), frame, alias);
            if (Array.isArray(restingValue) && typeof restingValue[2] === "number")
              z = restingValue[2];
          }
          return [...value, z];
        }
        if (!threeD && value.length === 3)
          fail(
            "INVALID_VALUE",
            "writes three numbers to " + alias + " of a 2D layer; 2D layers take [x, y]."
          );
        return value;
      };
      if (op2.op === "setProperty") op2.value = pad(op2.value);
      else if (op2.op === "setKeyframes" && Array.isArray(op2.keys))
        for (const key of op2.keys) if (isRecord(key)) key.value = pad(key.value);
    };

    // Key writes must not collide with or sit between existing keys.
    const checkKeys = (op2: Record<string, unknown>): void => {
      if (!Array.isArray(op2.keys)) return;
      const frames: number[] = [];
      for (const key of op2.keys) {
        if (!isRecord(key) || typeof key.frame !== "number") return;
        frames.push(key.frame);
      }
      const seen = new Set<number>();
      for (const frame of frames) {
        if (seen.has(frame))
          fail("INVALID_VALUE", "writes two keys of one property on the same frame " + frame + ".");
        seen.add(frame);
      }
      if (op2.op !== "setKeyframes") return;
      const layer = simLayerOf(op2.layer);
      if (layer === undefined || typeof op2.property !== "string") return;
      const alias = op2.property;
      const path = keyPath(alias);
      if (path === undefined) return;
      const property = layer.properties.get(pathKey(path));
      if (property === undefined) return;
      if (property.expressionEnabled)
        fail(
          "UNSUPPORTED",
          "writes keys on " +
            alias +
            " of layer " +
            layer.id +
            ", but the property is expression-driven."
        );
      if (alias === "position" && property.dimensionsSeparated)
        fail(
          "UNSUPPORTED",
          "writes keys on separated Position of layer " +
            layer.id +
            "; address positionX/positionY or join the dimensions first."
        );
      for (const key of op2.keys) {
        if (!isRecord(key) || typeof key.frame !== "number") continue;
        const keyFrame = key.frame;
        if (property.keys.some((existing) => existing.frame === keyFrame))
          fail(
            "INVALID_VALUE",
            "writes a key on frame " +
              keyFrame +
              " of " +
              alias +
              " (layer " +
              layer.id +
              "), where a key already exists; move the anchor frame or change the timing."
          );
        const prev = [...property.keys].reverse().find((existing) => existing.frame < keyFrame);
        const next = property.keys.find((existing) => existing.frame > keyFrame);
        if (prev !== undefined && next !== undefined && !deepEqual(prev.value, next.value))
          fail(
            "UNSUPPORTED",
            "writes frame " +
              keyFrame +
              " of " +
              alias +
              " (layer " +
              layer.id +
              ") between keys at " +
              prev.frame +
              " and " +
              next.frame +
              " with different values; move the anchor frame past the existing keys."
          );
      }
    };

    const updateSim = (op2: Record<string, unknown>): void => {
      const layer = simLayerOf(op2.layer);
      if (op2.op === "setProperty" && layer !== undefined && typeof op2.property === "string") {
        const path = keyPath(op2.property);
        const property = path === undefined ? undefined : layer.properties.get(pathKey(path));
        if (property !== undefined) {
          if (property.expressionEnabled)
            fail(
              "UNSUPPORTED",
              "writes " +
                op2.property +
                " of layer " +
                layer.id +
                ", but the property is expression-driven."
            );
          if (op2.property === "position" && property.dimensionsSeparated)
            fail(
              "UNSUPPORTED",
              "writes separated Position of layer " +
                layer.id +
                "; address positionX/positionY or join the dimensions first."
            );
          property.value = op2.value as JsonValue;
          if (TRANSFORM_ALIASES.has(op2.property)) layer.dirty = true;
        }
      } else if (
        op2.op === "setKeyframes" &&
        layer !== undefined &&
        typeof op2.property === "string"
      ) {
        const path = keyPath(op2.property);
        const property = path === undefined ? undefined : layer.properties.get(pathKey(path));
        if (property !== undefined && Array.isArray(op2.keys)) {
          for (const key of op2.keys)
            if (isRecord(key) && typeof key.frame === "number")
              property.keys.push({ frame: key.frame, value: key.value as JsonValue });
          property.keys.sort((a, b) => a.frame - b.frame);
          if (TRANSFORM_ALIASES.has(op2.property)) layer.dirty = true;
        }
      } else if (op2.op === "setTiming" && layer !== undefined && isRecord(op2.timing)) {
        const timing = op2.timing;
        if (typeof timing.startFrame === "number") {
          const delta = timing.startFrame - Math.round(layer.timing.start / fd);
          layer.timing.start += delta * fd;
          layer.timing.in += delta * fd;
          layer.timing.out += delta * fd;
          for (const property of layer.properties.values())
            for (const key of property.keys) key.frame += delta;
        }
        if (typeof timing.inFrame === "number") layer.timing.in = timing.inFrame * fd;
        if (typeof timing.outFrame === "number") layer.timing.out = timing.outFrame * fd;
        layer.dirty = true;
      } else if (op2.op === "setParent" && layer !== undefined) {
        const parent = resolveLayer(op2.parent);
        layer.parentId =
          parent !== null && parent !== undefined && "id" in parent ? parent.id : null;
        layer.dirty = true;
      } else if (op2.op === "setLayerSwitches" && isRecord(op2.switches)) {
        if (typeof op2.switches.threeD === "boolean") {
          const resolved = resolveLayer(op2.layer);
          if (resolved !== undefined && "id" in resolved) {
            const target2 = sim.get(resolved.id);
            if (target2 !== undefined) {
              target2.threeD = op2.switches.threeD;
              target2.dirty = true;
            }
          } else if (resolved !== undefined) {
            const entry = created.get(resolved.ref);
            if (entry !== undefined) entry.threeD = op2.switches.threeD;
          }
        }
      } else if (op2.op === "setAutoOrient" && layer !== undefined) layer.dirty = true;
      else if (
        op2.op === "setExpression" &&
        layer !== undefined &&
        typeof op2.property === "string"
      ) {
        const path = keyPath(op2.property);
        const property = path === undefined ? undefined : layer.properties.get(pathKey(path));
        if (
          property !== undefined &&
          op2.effect === undefined &&
          op2.vector === undefined &&
          op2.mask === undefined
        )
          property.expressionEnabled = op2.expression !== null;
      } else if (
        (op2.op === "createText" ||
          op2.op === "createShape" ||
          op2.op === "createSolid" ||
          op2.op === "createNull" ||
          op2.op === "createAdjustment") &&
        typeof op2.ref === "string"
      )
        created.set(op2.ref, { threeD: false });
    };

    // place {layer: "target", x, y}: one setProperty moving the visible box
    // centre onto the comp point, through the parent's static 2D transform.
    const expandPlace = (op2: Record<string, unknown>, iteration: Iteration): PlanOperation => {
      if (iteration.kind !== "target")
        fail("INVALID_VALUE", 'place exists only inside a repeat: "targets" step.');
      const target = iteration.target;
      if (dirtyAtStart.has(target.id))
        fail(
          "UNSUPPORTED",
          "places layer " +
            target.id +
            ", but an earlier operation changed it; put applyTemplate first or in its own plan."
        );
      const measure = target.measure;
      if (!measure)
        fail(
          "UNSUPPORTED",
          "place needs a measured 2D box for layer " +
            target.id +
            " at frame " +
            target.measureFrame +
            " (3D layers, nulls, cameras and lights have none)."
        );
      if (typeof op2.x !== "number" || typeof op2.y !== "number")
        fail("INVALID_VALUE", "place needs numeric x and y.");
      const layer = sim.get(target.id)!;
      if (layer.threeD)
        fail("UNSUPPORTED", "place needs a 2D layer; layer " + target.id + " is 3D.");
      const positionPath = pathKey(PROPERTY_ALIASES.position);
      const position = layer.properties.get(positionPath);
      if (position?.expressionEnabled)
        fail(
          "UNSUPPORTED",
          "place writes Position of layer " + target.id + ", but the property is expression-driven."
        );
      if (position?.dimensionsSeparated)
        fail("UNSUPPORTED", "place writes separated Position of layer " + target.id + ".");
      // Parent chain, outermost first, from resting transforms at the anchor.
      const chain: Transform2D[] = [];
      let parentId = layer.parentId;
      const seen = new Set<number>();
      while (parentId !== null) {
        if (seen.has(parentId)) fail("UNSUPPORTED", "layer " + target.id + " has a parent cycle.");
        seen.add(parentId);
        const parent = sim.get(parentId);
        if (parent === undefined)
          fail("LAYER_NOT_FOUND", "parent layer " + parentId + " is not in the inspection.");
        if (parent.threeD)
          fail("UNSUPPORTED", "place needs a 2D parent chain; layer " + parentId + " is 3D.");
        chain.unshift({
          anchor: restingPair(
            parent.id,
            pathKey(PROPERTY_ALIASES.anchorPoint),
            target.readFrame,
            "anchor point"
          ) as [number, number],
          position: restingPair(parent.id, positionPath, target.readFrame, "position") as [
            number,
            number
          ],
          scale: restingPair(
            parent.id,
            pathKey(PROPERTY_ALIASES.scale),
            target.readFrame,
            "scale"
          ) as [number, number],
          rotation: restingNumber(
            parent.id,
            pathKey(PROPERTY_ALIASES.rotation),
            target.readFrame,
            "rotation"
          )
        });
        parentId = parent.parentId;
      }
      const matrix = chainMatrix2D(chain);
      const [a, b, c, d] = matrix;
      const det = a * d - b * c;
      if (!Number.isFinite(det) || Math.abs(det) < 1e-12)
        fail(
          "UNSUPPORTED",
          "place cannot move layer " + target.id + " through a degenerate parent transform."
        );
      // An earlier step of this template may have resized the target: the
      // measured box is then scaled about the layer's anchor point by that
      // factor. Only an even resize (both factors equal) is supported (PLAN 4.1).
      let box = measure.box;
      const original = originalScale.get(target.id);
      if (original !== undefined) {
        const scalePath = pathKey(PROPERTY_ALIASES.scale);
        const before = restingProperty(original, target.id, target.measureFrame, "scale");
        const now = restingPair(target.id, scalePath, target.measureFrame, "scale");
        if (
          Array.isArray(before) &&
          typeof before[0] === "number" &&
          typeof before[1] === "number"
        ) {
          const fx = now[0]! / before[0];
          const fy = now[1]! / before[1];
          if (fx !== 1 || fy !== 1) {
            if (!Number.isFinite(fx) || !Number.isFinite(fy) || Math.abs(fx - fy) > 1e-9)
              fail(
                "UNSUPPORTED",
                "place reads the box of layer " +
                  target.id +
                  " after an uneven resize (x factor " +
                  fx +
                  ", y factor " +
                  fy +
                  "); only an even resize before place is supported."
              );
            const [ax, ay] = measure.anchor;
            box = [ax + (box[0] - ax) * fx, ay + (box[1] - ay) * fx, box[2] * fx, box[3] * fx];
          }
        }
      }
      const dx = op2.x - (box[0] + box[2] / 2);
      const dy = op2.y - (box[1] + box[3] / 2);
      const px = (d * dx - c * dy) / det;
      const py = (-b * dx + a * dy) / det;
      const restingPosition = restingPair(target.id, positionPath, target.readFrame, "position");
      return {
        op: "setProperty",
        layer: { id: target.id },
        property: "position",
        value: [restingPosition[0]! + px, restingPosition[1]! + py]
      };
    };

    const from = operations.length;
    for (const [stepIndex, step] of template.steps.entries()) {
      let iterations: Iteration[];
      if (step.repeat === "targets")
        iterations = targetContexts.map((target) => ({
          kind: "target" as const,
          target,
          n: targetContexts.length
        }));
      else if (step.repeat !== undefined) {
        const count = evaluateFormula(step.repeat, buildLookup({ kind: "once" }));
        const n = Math.round(count);
        if (n < 0 || n > TEMPLATE_LIMITS.repeatMax)
          fail(
            "INVALID_VALUE",
            "step " +
              stepIndex +
              " repeat gave " +
              count +
              "; expected 0.." +
              TEMPLATE_LIMITS.repeatMax +
              "."
          );
        iterations = Array.from({ length: n }, (_, i) => ({ kind: "repeat" as const, i, n }));
      } else iterations = [{ kind: "once" }];
      for (const iteration of iterations) {
        const lookup = buildLookup(iteration);
        if (step.when !== undefined && evaluateFormula(step.when, lookup) === 0) continue;
        const frame = iteration.kind === "target" ? iteration.target.readFrame : op.frame;
        for (const rawOp of step.do) {
          const substituted = substitute(rawOp, null, iteration, lookup);
          if (!isRecord(substituted) || typeof substituted.op !== "string")
            fail(
              "INVALID_VALUE",
              "step " + stepIndex + " holds an operation that is not an object with an op name."
            );
          const op2 = substituted as Record<string, unknown>;
          let expanded: PlanOperation;
          if (op2.op === "place") {
            expanded = expandPlace(op2, iteration);
            updateSim(expanded as unknown as Record<string, unknown>);
          } else {
            validateFrames(op2, null);
            checkKeys(op2);
            padDimensions(op2, frame);
            updateSim(op2);
            expanded = op2 as unknown as PlanOperation;
          }
          operations.push(expanded);
          sources.push(callerIndex);
        }
      }
    }
    if (operations.length > from)
      notes.push(
        "Operation " +
          callerIndex +
          " (applyTemplate " +
          templateId +
          ") became operations " +
          from +
          "-" +
          (operations.length - 1) +
          "; result indices refer to the expanded plan."
      );
  }
  return { plan: { ...plan, operations }, notes, sources };
}
