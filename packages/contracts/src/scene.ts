// SceneSpec v1 (Stage 7): a whole new comp, compiled by core into
// ordinary EditPlans. Structural checks only; plans carry the deep validation.
import { BATCH_CONTRACT, imageFile, type BezierGeometry, type Pair } from "./batch";
import {
  NAMED_EASE_CLASSES,
  PLAN_LIMITS,
  PROPERTY_ALIASES,
  type NamedEaseClass,
  type PlanEffectParams,
  type PlanKey,
  type PropertyAlias
} from "./plan";
import { type AgentError } from "./index";

export const STYLE_PRESETS = ["midnight", "daylight", "bold", "pastel", "mono"] as const;
export type StylePreset = (typeof STYLE_PRESETS)[number];
export const COLOR_ROLES = ["background", "text", "muted", "accent", "accent2"] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];
export type SceneColor = string; // "#RRGGBB" or a ColorRole
export const SCENE_LIMITS = {
  elements: 100,
  animations: 200,
  safeMargin: 0.4
} as const;
export interface SceneLayout {
  // Comp-space position of the element's center (text: visual middle), or an
  // alignment inside the safe area plus an optional pixel offset.
  position?: Pair;
  align?: { h: "left" | "center" | "right"; v: "top" | "center" | "bottom" };
  offset?: Pair;
}
// Image recreation (Stage 9): how sure the AI is of an element and which rung
// of the fallback order it used; echoed in the build result, not compiled.
export const SCENE_CONFIDENCE = ["high", "medium", "low"] as const;
export const SCENE_FALLBACKS = ["native", "approximation", "image", "placeholder"] as const;
export interface SceneEffectKey {
  frame: number;
  value: number | boolean | string | number[];
  ease: NamedEaseClass;
}
export interface SceneEffect {
  effect: string;
  name?: string;
  params?: PlanEffectParams;
  keys?: Record<string, SceneEffectKey[]>;
}
interface ElementBase {
  id: string;
  name?: string;
  parent?: string;
  layout?: SceneLayout;
  confidence?: (typeof SCENE_CONFIDENCE)[number];
  fallback?: (typeof SCENE_FALLBACKS)[number];
  effects?: SceneEffect[];
}
// Optional outline and fill transparency for shapes (rings, lines, outlines).
interface ShapePaint {
  fill?: SceneColor;
  fillOpacity?: number;
  stroke?: { color: SceneColor; width: number };
}
export const RIGS = ["bicycle", "loader"] as const;
export type RigKind = (typeof RIGS)[number];
export type SceneElement =
  | (ElementBase & {
      type: "text";
      text: string;
      size: number;
      role?: "display" | "body";
      font?: string;
      fill?: SceneColor;
      maxWidth?: number;
    })
  | (ElementBase & ShapePaint & { type: "shape"; shape: "rect" | "ellipse"; size: Pair })
  | (ElementBase & ShapePaint & { type: "shape"; shape: "polygon"; points: number; radius: number })
  | (ElementBase & ShapePaint & { type: "shape"; shape: "path"; geometry: BezierGeometry })
  | (ElementBase & { type: "solid"; size?: Pair; fill?: SceneColor })
  | (ElementBase & { type: "null" | "group" })
  // A PNG/JPEG the user named by absolute local path; size is a fit box.
  | (ElementBase & { type: "image"; file: string; size?: Pair })
  // Expanded by core into ordinary elements and keys (see the scene guide).
  | (ElementBase & {
      type: "rig";
      rig: RigKind;
      scale?: number;
      color?: SceneColor;
      accent?: SceneColor;
      travel?: Pair;
      dots?: number;
      loopFrames?: number;
    });
// The anchor point a created layer carries in its own pixels. A solid is
// anchored at its centre like any footage; every other element type is created
// with its anchor at [0, 0]. A child's position is written in its parent's
// space, whose origin sits at the parent's position minus this anchor.
export function sceneElementAnchor(element: SceneElement, compSize: Pair): Pair {
  if (element.type !== "solid") return [0, 0];
  const size = element.size ?? compSize;
  return [size[0] / 2, size[1] / 2];
}
// Named segment curves: [start key's outgoing influence, end key's incoming
// influence], both at speed 0 (0.1/0.1 is exactly linear). `overshoot` passes
// the end value by 10% at 60% of the segment, then settles with `inOut`.
export const SCENE_CURVES = {
  linear: [0.1, 0.1],
  outSoft: [0.1, 40],
  out: [0.1, 70],
  outStrong: [0.1, 90],
  outExpo: [0.1, 100],
  inSoft: [40, 0.1],
  in: [70, 0.1],
  inStrong: [90, 0.1],
  inExpo: [100, 0.1],
  inOutSoft: [40, 40],
  inOut: [60, 60],
  inOutStrong: [85, 85],
  inOutExpo: [100, 100],
  overshoot: [0.1, 85]
} as const satisfies Record<string, readonly [number, number]>;
export type SceneCurve = keyof typeof SCENE_CURVES;
// With `curve` (one name, or one per segment), keys are {frame, value} only.
export interface SceneAnimation {
  target: string;
  property: PropertyAlias;
  keys: PlanKey[] | { frame: number; value: number | number[] }[];
  curve?: SceneCurve | SceneCurve[];
}
export interface SceneSpec {
  schemaVersion: 1;
  comp: {
    name: string;
    size: Pair;
    frameRate: number;
    durationFrames: number;
    background?: SceneColor;
  };
  style?: StylePreset;
  safeMargin?: number;
  elements: SceneElement[];
  animations: SceneAnimation[];
}

const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function only(value: Record<string, unknown>, allowed: string[], required: string[]): boolean {
  return (
    required.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    Object.keys(value).every((key) => allowed.includes(key))
  );
}
function pair(value: unknown, min: number, max: number): boolean {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every(
      (item) => typeof item === "number" && Number.isFinite(item) && item >= min && item <= max
    )
  );
}
function number(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}
export function sceneColor(value: unknown): value is SceneColor {
  return (
    typeof value === "string" &&
    (HEX.test(value) || (COLOR_ROLES as readonly string[]).includes(value))
  );
}
function problem(message: string, path: string): AgentError {
  return {
    code: "VALIDATION_FAILED",
    message: path + ": " + message,
    retryable: false,
    partialChanges: false,
    hint: "Correct the SceneSpec; nothing was changed."
  };
}
function layoutProblem(value: unknown, path: string): AgentError | undefined {
  if (value === undefined) return undefined;
  if (!record(value) || !only(value, ["position", "align", "offset"], []))
    return problem("layout takes position, align and offset only", path);
  if ((value.position === undefined) === (value.align === undefined))
    return problem(
      "layout needs exactly one of position or align (offset may accompany align)",
      path
    );
  if (value.position !== undefined && !pair(value.position, -100000, 100000))
    return problem("position must be two numbers", path);
  if (value.align !== undefined) {
    const align = value.align;
    if (
      !record(align) ||
      !only(align, ["h", "v"], ["h", "v"]) ||
      !["left", "center", "right"].includes(align.h as string) ||
      !["top", "center", "bottom"].includes(align.v as string)
    )
      return problem("align needs h (left|center|right) and v (top|center|bottom)", path);
  }
  if (value.offset !== undefined && !pair(value.offset, -100000, 100000))
    return problem("offset must be two numbers", path);
  return undefined;
}
function effectValueOk(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean" || typeof value === "string") return true;
  return (
    Array.isArray(value) &&
    (value.length === 2 || value.length === 3) &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}
function effectsProblem(value: unknown, path: string, lastFrame: number): AgentError | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > BATCH_CONTRACT.limits.effectsPerLayer)
    return problem(
      "at most " + BATCH_CONTRACT.limits.effectsPerLayer + " effects per element",
      path
    );
  for (const [index, entry] of value.entries()) {
    const itemPath = path + "[" + index + "]";
    if (
      !record(entry) ||
      !only(entry, ["effect", "name", "params", "keys"], ["effect"]) ||
      typeof entry.effect !== "string" ||
      entry.effect.length < 1 ||
      entry.effect.length > 256
    )
      return problem("effect entry needs effect (matchName or name)", itemPath);
    if (
      entry.name !== undefined &&
      (typeof entry.name !== "string" || entry.name.length < 1 || entry.name.length > 256)
    )
      return problem("invalid effect name", itemPath);
    if (entry.params !== undefined) {
      if (!record(entry.params)) return problem("params must be an object", itemPath + ".params");
      for (const [paramName, paramValue] of Object.entries(entry.params)) {
        if (paramName.length < 1 || paramName.length > 256)
          return problem("invalid parameter name", itemPath + ".params");
        if (paramValue !== null && !effectValueOk(paramValue))
          return problem("invalid parameter value for " + paramName, itemPath + ".params");
      }
    }
    if (entry.keys !== undefined) {
      if (!record(entry.keys)) return problem("keys must be an object", itemPath + ".keys");
      for (const [paramName, list] of Object.entries(entry.keys)) {
        if (paramName.length < 1 || paramName.length > 256)
          return problem("invalid parameter name", itemPath + ".keys");
        if (!Array.isArray(list) || list.length < 1 || list.length > PLAN_LIMITS.keys)
          return problem(
            "keys for " + paramName + " must have 1-" + PLAN_LIMITS.keys + " entries",
            itemPath + ".keys"
          );
        for (const [keyIndex, key] of list.entries()) {
          if (!record(key) || !only(key, ["frame", "value", "ease"], ["frame", "value", "ease"]))
            return problem(
              "key " + keyIndex + " needs frame, value and ease",
              itemPath + ".keys." + paramName
            );
          if (
            !Number.isSafeInteger(key.frame) ||
            (key.frame as number) < 0 ||
            (key.frame as number) > lastFrame
          )
            return problem(
              "keys[" +
                keyIndex +
                "].frame must be a whole frame from 0 to " +
                lastFrame +
                " (the comp's last frame)",
              itemPath + ".keys." + paramName
            );
          if (!effectValueOk(key.value))
            return problem("invalid key value", itemPath + ".keys." + paramName);
          if (!(NAMED_EASE_CLASSES as readonly string[]).includes(key.ease as string))
            return problem(
              "ease must be linear, hold, ease, easeIn or easeOut",
              itemPath + ".keys." + paramName
            );
        }
      }
    }
  }
  return undefined;
}
// Structural validation; colors, sizes, geometry and keys are checked again
// by the compiled plans. Ids are plan refs, so they share the ref pattern.
export function sceneProblem(value: unknown): AgentError | undefined {
  if (
    !record(value) ||
    !only(
      value,
      ["schemaVersion", "comp", "style", "safeMargin", "elements", "animations"],
      ["schemaVersion", "comp", "elements", "animations"]
    ) ||
    value.schemaVersion !== 1
  )
    return problem("expected schemaVersion 1, comp, elements and animations", "scene");
  const comp = value.comp;
  if (
    !record(comp) ||
    !only(
      comp,
      ["name", "size", "frameRate", "durationFrames", "background"],
      ["name", "size", "frameRate", "durationFrames"]
    ) ||
    typeof comp.name !== "string" ||
    comp.name.length < 1 ||
    comp.name.length > 256 ||
    !pair(comp.size, 4, 30000) ||
    !(comp.size as number[]).every(Number.isInteger) ||
    !number(comp.frameRate, 1, 999) ||
    !Number.isSafeInteger(comp.durationFrames) ||
    (comp.durationFrames as number) < 1 ||
    (comp.background !== undefined && !sceneColor(comp.background))
  )
    return problem(
      "comp needs name, integer size, frameRate, durationFrames and an optional background color",
      "comp"
    );
  if (
    value.style !== undefined &&
    !(STYLE_PRESETS as readonly string[]).includes(value.style as string)
  )
    return problem("unknown style preset", "style");
  if (value.safeMargin !== undefined && !number(value.safeMargin, 0, SCENE_LIMITS.safeMargin))
    return problem("safeMargin is a fraction from 0 to 0.4", "safeMargin");
  if (
    !Array.isArray(value.elements) ||
    value.elements.length < 1 ||
    value.elements.length > SCENE_LIMITS.elements
  )
    return problem(
      "1-" +
        SCENE_LIMITS.elements +
        " elements; build the main elements here and add the rest to the new comp with ae_apply_plan",
      "elements"
    );
  const lastFrame = (comp as { durationFrames: number }).durationFrames - 1;
  let effectOps = 0;
  const ids = new Map<string, Record<string, unknown>>();
  for (const [index, element] of value.elements.entries()) {
    const path = "elements[" + index + "]";
    if (
      !record(element) ||
      typeof element.id !== "string" ||
      !ID.test(element.id) ||
      ["constructor", "prototype", "__proto__"].includes(element.id)
    )
      return problem("id must start with a letter and use letters, digits, _ or -", path);
    if (ids.has(element.id)) return problem("duplicate id " + element.id, path);
    ids.set(element.id, element);
    const base = ["id", "type", "name", "parent", "layout", "confidence", "fallback", "effects"];
    let allowed: string[], required: string[];
    if (element.type === "text") {
      allowed = [...base, "text", "size", "role", "font", "fill", "maxWidth"];
      required = ["text", "size"];
    } else if (element.type === "shape") {
      const extra: Record<string, string[]> = {
        rect: ["size"],
        ellipse: ["size"],
        polygon: ["points", "radius"],
        path: ["geometry"]
      };
      if (
        typeof element.shape !== "string" ||
        !Object.prototype.hasOwnProperty.call(extra, element.shape)
      )
        return problem("shape is rect, ellipse, polygon or path", path);
      allowed = [...base, "shape", "fill", "fillOpacity", "stroke", ...extra[element.shape]!];
      required = ["shape", ...extra[element.shape]!];
    } else if (element.type === "solid") {
      allowed = [...base, "size", "fill"];
      required = [];
    } else if (element.type === "null" || element.type === "group") {
      allowed = base;
      required = [];
    } else if (element.type === "image") {
      allowed = [...base, "file", "size"];
      required = ["file"];
      if (!imageFile(element.file))
        return problem(
          "file is an absolute local PNG/JPEG path (C:\\...\\name.png or /Users/.../name.png)",
          path
        );
      if (element.size !== undefined && !pair(element.size, 1, 32000))
        return problem("size is a fit box of two numbers 1-32000", path);
    } else if (element.type === "rig") {
      allowed = [...base, "rig", "scale", "color", "accent", "travel", "dots", "loopFrames"];
      required = ["rig"];
      if (!(RIGS as readonly string[]).includes(element.rig as string))
        return problem("rig is bicycle or loader", path);
      if (element.scale !== undefined && !number(element.scale, 0.25, 4))
        return problem("rig scale is 0.25-4", path);
      for (const key of ["color", "accent"])
        if (element[key] !== undefined && !sceneColor(element[key]))
          return problem(key + " is #RRGGBB or a palette role", path);
      if (element.travel !== undefined && !pair(element.travel, -100000, 100000))
        return problem("travel is [fromX, toX]", path);
      if (
        element.dots !== undefined &&
        !(Number.isInteger(element.dots) && number(element.dots, 3, 8))
      )
        return problem("dots is 3-8", path);
      if (
        element.loopFrames !== undefined &&
        !(Number.isInteger(element.loopFrames) && number(element.loopFrames, 12, 600))
      )
        return problem("loopFrames is 12-600", path);
    } else return problem("type is text, shape, solid, image, null, group or rig", path);
    if (!only(element, allowed, required))
      return problem("unexpected or missing fields for " + element.type, path);
    if (
      element.name !== undefined &&
      (typeof element.name !== "string" || element.name.length < 1 || element.name.length > 256)
    )
      return problem("invalid name", path);
    if (
      element.confidence !== undefined &&
      !(SCENE_CONFIDENCE as readonly unknown[]).includes(element.confidence)
    )
      return problem("confidence is high, medium or low", path);
    if (
      element.fallback !== undefined &&
      !(SCENE_FALLBACKS as readonly unknown[]).includes(element.fallback)
    )
      return problem("fallback is native, approximation, image or placeholder", path);
    if (element.parent !== undefined && typeof element.parent !== "string")
      return problem("parent must be an element id", path);
    if (element.fill !== undefined && !sceneColor(element.fill))
      return problem("fill is #RRGGBB or a palette role", path);
    if (element.fillOpacity !== undefined && !number(element.fillOpacity, 0, 100))
      return problem("fillOpacity is 0-100", path);
    if (element.stroke !== undefined) {
      const stroke = element.stroke;
      if (
        !record(stroke) ||
        !only(stroke, ["color", "width"], ["color", "width"]) ||
        !sceneColor(stroke.color) ||
        !number(stroke.width, 0, 1000)
      )
        return problem("stroke needs color and width 0-1000", path);
    }
    if (element.type === "text") {
      if (
        typeof element.text !== "string" ||
        element.text.length < 1 ||
        element.text.length > 10000
      )
        return problem("text must be 1-10000 characters", path);
      if (!number(element.size, 1, 1296)) return problem("size must be 1-1296", path);
      if (element.role !== undefined && element.role !== "display" && element.role !== "body")
        return problem("role is display or body", path);
      if (
        element.font !== undefined &&
        (typeof element.font !== "string" || element.font.length < 1)
      )
        return problem("font is an exact PostScript name", path);
      if (element.maxWidth !== undefined && !number(element.maxWidth, 1, 30000))
        return problem("maxWidth must be 1-30000", path);
    }
    if (
      element.type === "solid" &&
      element.size !== undefined &&
      !(pair(element.size, 4, 30000) && (element.size as number[]).every(Number.isInteger))
    )
      return problem("solid size is two integers 4-30000", path);
    const layout = layoutProblem(element.layout, path + ".layout");
    if (layout) return layout;
    if (record(element.layout) && element.layout.align !== undefined) {
      if (element.type === "rig")
        return problem(
          "layout.align is not supported for a rig; use layout.position",
          path + ".layout"
        );
      if (element.type === "image" && element.size === undefined)
        return problem(
          "layout.align on an image needs its size; give size or use layout.position",
          path + ".layout"
        );
    }
    const fxIssue = effectsProblem(element.effects, path + ".effects", lastFrame);
    if (fxIssue) return fxIssue;
    if (Array.isArray(element.effects)) {
      for (const entry of element.effects)
        effectOps += 1 + (record(entry.keys) ? Object.keys(entry.keys).length : 0);
      if (effectOps > PLAN_LIMITS.effectOperations)
        return problem(
          "at most " + PLAN_LIMITS.effectOperations + " effect operations per scene",
          "elements"
        );
    }
  }
  for (const [id, element] of ids) {
    const seen = new Set([id]);
    let parent = element.parent as string | undefined;
    while (parent !== undefined) {
      if (!ids.has(parent))
        return problem("parent " + parent + " is not an element", "elements." + id);
      if (ids.get(parent)!.type === "image")
        return problem(
          "parent " +
            parent +
            " is an image; parent to a group or null instead (an image's anchor and scale would move the child)",
          "elements." + id
        );
      if (seen.has(parent)) return problem("parenting forms a cycle", "elements." + id);
      seen.add(parent);
      parent = ids.get(parent)!.parent as string | undefined;
    }
  }
  if (!Array.isArray(value.animations) || value.animations.length > SCENE_LIMITS.animations)
    return problem("at most " + SCENE_LIMITS.animations + " animations", "animations");
  for (const [index, animation] of value.animations.entries()) {
    const path = "animations[" + index + "]";
    if (
      !record(animation) ||
      !only(animation, ["target", "property", "keys", "curve"], ["target", "property", "keys"])
    )
      return problem("animation needs target, property and keys", path);
    if (typeof animation.target !== "string" || !ids.has(animation.target))
      return problem("target is not an element", path);
    if (
      typeof animation.property !== "string" ||
      !Object.prototype.hasOwnProperty.call(PROPERTY_ALIASES, animation.property)
    )
      return problem("property is anchorPoint, position, scale, rotation or opacity", path);
    if (!Array.isArray(animation.keys) || animation.keys.length < 1)
      return problem("keys must be a nonempty list", path);
    // Checked here, before anything is created: a bad key otherwise fails
    // after the comp already exists.
    const last = (value.comp as { durationFrames: number }).durationFrames - 1;
    for (const [keyIndex, key] of animation.keys.entries()) {
      const frame = record(key) ? key.frame : undefined;
      if (!Number.isSafeInteger(frame) || (frame as number) < 0 || (frame as number) > last)
        return problem(
          "keys[" +
            keyIndex +
            "].frame must be a whole frame from 0 to " +
            last +
            " (the comp's last frame)",
          path
        );
      if (animation.curve === undefined && record(key) && key.ease === undefined)
        return problem(
          "keys[" +
            keyIndex +
            "] needs ease (linear, hold, ease, easeIn, easeOut or custom), or give the animation a curve",
          path
        );
    }
    if (animation.curve !== undefined) {
      const failure = curveProblem(animation.curve, animation.keys, animation.property);
      if (failure) return problem(failure, path);
    }
  }
  return undefined;
}

const curveName = (value: unknown): value is SceneCurve =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(SCENE_CURVES, value);
function curveProblem(curve: unknown, keys: unknown[], property: string): string | undefined {
  const segments = keys.length - 1;
  if (segments < 1) return "a curve needs at least two keys";
  const names = Array.isArray(curve) ? curve : [curve];
  if (!names.every(curveName)) return "curve must name curves from the scene guide";
  if (Array.isArray(curve) && curve.length !== segments)
    return "a curve list needs one name per segment (" + segments + ")";
  for (const [index, key] of keys.entries())
    if (!record(key) || !only(key, ["frame", "value"], ["frame", "value"]))
      return "keys[" + index + "]: with a curve, keys are {frame, value} only";
  const frames = keys.map((key) => (key as { frame: unknown }).frame);
  for (let index = 0; index < segments; index++) {
    const name = Array.isArray(curve) ? curve[index] : curve;
    if (name !== "overshoot") continue;
    if (property === "opacity") return "overshoot cannot be used on opacity";
    const [from, to] = [frames[index], frames[index + 1]];
    if (typeof from !== "number" || typeof to !== "number" || to - from < 4)
      return "an overshoot segment needs at least 4 frames";
  }
  return undefined;
}
// JSON Schema for MCP clients; sceneProblem and the compiled plans enforce the rest.
const colorSchema = {
  type: "string",
  pattern: "^(#[0-9a-fA-F]{6}|background|text|muted|accent|accent2)$"
};
const pairSchema = {
  type: "array",
  minItems: 2,
  maxItems: 2,
  items: { type: "number", minimum: -100000, maximum: 100000 }
};
const idSchema = { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" };
const layoutSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    position: pairSchema,
    align: {
      type: "object",
      additionalProperties: false,
      properties: {
        h: { enum: ["left", "center", "right"] },
        v: { enum: ["top", "center", "bottom"] }
      },
      required: ["h", "v"]
    },
    offset: pairSchema
  }
};
const effectValSchema = {
  oneOf: [
    { type: "number" },
    { type: "boolean" },
    { type: "string" },
    { type: "array", minItems: 2, maxItems: 3, items: { type: "number" } }
  ]
};
const sceneEffectSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    effect: { type: "string", minLength: 1, maxLength: 256 },
    name: { type: "string", minLength: 1, maxLength: 256 },
    params: {
      type: "object",
      additionalProperties: { oneOf: [...effectValSchema.oneOf, { type: "null" }] }
    },
    keys: {
      type: "object",
      additionalProperties: {
        type: "array",
        minItems: 1,
        maxItems: PLAN_LIMITS.keys,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
            value: effectValSchema,
            ease: { enum: NAMED_EASE_CLASSES }
          },
          required: ["frame", "value", "ease"]
        }
      }
    }
  },
  required: ["effect"]
};
const base = {
  id: idSchema,
  name: { type: "string", minLength: 1, maxLength: 256 },
  parent: idSchema,
  layout: layoutSchema,
  confidence: { enum: [...SCENE_CONFIDENCE] },
  fallback: { enum: [...SCENE_FALLBACKS] },
  effects: {
    type: "array",
    maxItems: BATCH_CONTRACT.limits.effectsPerLayer,
    items: sceneEffectSchema
  }
};
function element(type: unknown, properties: Record<string, unknown>, required: string[]) {
  return {
    type: "object",
    additionalProperties: false,
    properties: { ...base, type, ...properties },
    required: ["id", "type", ...required]
  };
}
export const SCENE_SPEC_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    schemaVersion: { const: 1 },
    comp: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 1, maxLength: 256 },
        size: {
          type: "array",
          minItems: 2,
          maxItems: 2,
          items: { type: "integer", minimum: 4, maximum: 30000 }
        },
        frameRate: { type: "number", minimum: 1, maximum: 999 },
        durationFrames: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
        background: colorSchema
      },
      required: ["name", "size", "frameRate", "durationFrames"]
    },
    style: { enum: [...STYLE_PRESETS] },
    safeMargin: { type: "number", minimum: 0, maximum: SCENE_LIMITS.safeMargin },
    elements: {
      type: "array",
      minItems: 1,
      maxItems: SCENE_LIMITS.elements,
      items: {
        oneOf: [
          element(
            { const: "text" },
            {
              text: { type: "string", minLength: 1, maxLength: 10000 },
              size: { type: "number", minimum: 1, maximum: 1296 },
              role: { enum: ["display", "body"] },
              font: { type: "string", minLength: 1, maxLength: 256 },
              fill: colorSchema,
              maxWidth: { type: "number", minimum: 1, maximum: 30000 }
            },
            ["text", "size"]
          ),
          element(
            { const: "shape" },
            {
              shape: { enum: ["rect", "ellipse", "polygon", "path"] },
              size: pairSchema,
              points: { type: "integer", minimum: 3, maximum: 128 },
              radius: { type: "number", minimum: 1, maximum: 16000 },
              geometry: { type: "object" },
              fill: colorSchema,
              fillOpacity: { type: "number", minimum: 0, maximum: 100 },
              stroke: {
                type: "object",
                additionalProperties: false,
                properties: {
                  color: colorSchema,
                  width: { type: "number", minimum: 0, maximum: 1000 }
                },
                required: ["color", "width"]
              }
            },
            ["shape"]
          ),
          element(
            { const: "solid" },
            {
              size: {
                type: "array",
                minItems: 2,
                maxItems: 2,
                items: { type: "integer", minimum: 4, maximum: 30000 }
              },
              fill: colorSchema
            },
            []
          ),
          element({ enum: ["null", "group"] }, {}, []),
          element(
            { const: "image" },
            {
              file: {
                type: "string",
                maxLength: BATCH_CONTRACT.imageFile.maxLength,
                pattern: BATCH_CONTRACT.imageFile.pattern
              },
              size: {
                type: "array",
                minItems: 2,
                maxItems: 2,
                items: { type: "number", minimum: 1, maximum: 32000 }
              }
            },
            ["file"]
          ),
          element(
            { const: "rig" },
            {
              rig: { enum: [...RIGS] },
              scale: { type: "number", minimum: 0.25, maximum: 4 },
              color: colorSchema,
              accent: colorSchema,
              travel: pairSchema,
              dots: { type: "integer", minimum: 3, maximum: 8 },
              loopFrames: { type: "integer", minimum: 12, maximum: 600 }
            },
            ["rig"]
          )
        ]
      }
    },
    animations: {
      type: "array",
      maxItems: SCENE_LIMITS.animations,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          target: idSchema,
          property: { enum: Object.keys(PROPERTY_ALIASES) },
          keys: { type: "array", minItems: 1, maxItems: 60, items: { type: "object" } },
          curve: {
            anyOf: [
              { enum: Object.keys(SCENE_CURVES) },
              { type: "array", maxItems: 59, items: { enum: Object.keys(SCENE_CURVES) } }
            ]
          }
        },
        required: ["target", "property", "keys"]
      }
    }
  },
  required: ["schemaVersion", "comp", "elements", "animations"]
} as const;
