import {
  LIMITS,
  PROPERTY_ALIASES,
  type BatchOperation,
  type JsonValue,
  type PlanContext
} from "@motion-mcp/contracts";

// Operations that can change where or whether a layer is visible.
const VISUAL = new Set<string>([
  "createText",
  "createShape",
  "createNull",
  "createCamera",
  "createLight",
  "createSolid",
  "createImage",
  "createAdjustment",
  "placeComp",
  "placeItem",
  "replaceSource",
  "setProperty",
  "setKeyframes",
  "removeKeyframes",
  "setKeyEase",
  "setSeparateDimensions",
  "setAutoOrient",
  "setParent",
  "centerAnchor",
  "setTiming",
  "duplicate",
  "setText",
  "setTextStyle",
  "setRoundness",
  "setTrimPaths",
  "addTrimPaths",
  "offsetKeys",
  "scaleKeyTiming",
  "precompose",
  "ownerAction",
  "copyAnimation",
  "copyEffects",
  "setExpression",
  "setShapeExpression",
  "fitFont",
  "align",
  "distribute",
  "addMask",
  "setMask",
  "setMaskKeys",
  "setMaskExpression",
  "removeMask",
  // D29: a shape modifier changes what the layer draws.
  "addShapeModifier",
  "setShapeModifier",
  "removeShapeModifier",
  // D35: convertToShapes creates a visible shape layer from the source.
  "convertToShapes",
  // D32: shape geometry changes or morphs what the layer draws.
  "setShapeGeometry",
  // D33: shape gradient fills and strokes change what the layer draws.
  "setGradient",
  "addGradientFill",
  "addGradientStroke"
]);
// Evenly samples sorted distinct frames down to the render/check frame limit.
export function sampleFrames(frames: Iterable<number>): number[] {
  const sorted = [...new Set(frames)].sort((a, b) => a - b);
  if (sorted.length <= LIMITS.renderFrames) return sorted;
  return Array.from(
    { length: LIMITS.renderFrames },
    (_, index) => sorted[Math.round((index * (sorted.length - 1)) / (LIMITS.renderFrames - 1))]!
  );
}
// Layers a compiled batch created or visibly changed, after deletions.
// converted carries the host's per-op {operationIndex, createdLayerId} report
// for convertToShapes, whose created layer only exists after the host ran.
export function checkTargets(
  operations: BatchOperation[],
  createdRefs: Record<string, number>,
  changedLayerIds: number[] = [],
  converted: { operationIndex: number; createdLayerId: number }[] = [],
  skip: ReadonlySet<string> = new Set()
): number[] {
  const ids: number[] = [],
    deleted = new Set<number>();
  const resolve = (target: { id: number } | { ref: string }) =>
    "id" in target ? target.id : createdRefs[target.ref];
  for (const [index, op] of operations.entries()) {
    if (op.op === "delete") {
      const id = resolve(op.layer);
      if (id !== undefined) deleted.add(id);
      continue;
    }
    if (!VISUAL.has(op.op) || skip.has(op.op)) continue;
    if (op.op === "convertToShapes") {
      // D35: the visible result is the created shape layer - via the ref when
      // the plan named one, else via the host's converted report - never the
      // source layer (AE turns its video switch off).
      const created =
        op.ref !== null
          ? createdRefs[op.ref]
          : converted.find((entry) => entry.operationIndex === index)?.createdLayerId;
      if (created !== undefined) ids.push(created);
      continue;
    }
    if (op.op === "copyAnimation" || op.op === "copyEffects") {
      if (Array.isArray(op.to)) {
        for (const target of op.to) {
          const resolved = resolve(target);
          if (resolved !== undefined) ids.push(resolved);
        }
      } else {
        ids.push(...changedLayerIds);
      }
      continue;
    }
    if (op.op === "ownerAction") {
      if (op.ref !== null && createdRefs[op.ref] !== undefined) ids.push(createdRefs[op.ref]!);
      for (const target of op.targets) {
        const resolved = resolve(target);
        if (resolved !== undefined) ids.push(resolved);
      }
      continue;
    }
    if (op.op === "fitFont" || op.op === "align" || op.op === "distribute") {
      for (const target of op.layers) {
        const resolved = resolve(target);
        if (resolved !== undefined) ids.push(resolved);
      }
      continue;
    }
    const id =
      "ref" in op &&
      op.ref !== null &&
      op.op !== "createComp" &&
      op.op !== "createFolder" &&
      op.op !== "importFile" &&
      op.op !== "duplicateComp" &&
      op.op !== "addMask" &&
      op.op !== "addTextAnimator"
        ? createdRefs[op.ref]
        : undefined;
    if (id !== undefined) ids.push(id);
    else if ("layer" in op) {
      const target = resolve(op.layer);
      if (target !== undefined) ids.push(target);
    }
  }
  return [...new Set(ids)].filter((id) => !deleted.has(id)).slice(0, LIMITS.checkLayers);
}
// The changed layers whose placement and visibility the plan can have changed. A
// layer it only moved in time keeps its look: judged at its new start frame, an
// entrance from off screen or from opacity 0 would read as a mistake.
const TIMING_ONLY: ReadonlySet<string> = new Set(["setTiming"]);
export function placementTargets(
  operations: BatchOperation[],
  createdRefs: Record<string, number>,
  changedLayerIds: number[] = [],
  converted: { operationIndex: number; createdLayerId: number }[] = []
): number[] {
  return checkTargets(operations, createdRefs, changedLayerIds, converted, TIMING_ONLY);
}
// Follows each layer's start frame through a plan. Moving a layer's start moves
// every key it holds at that point (AE keeps keys in layer time).
type LayerRef = { id: number } | { ref: string };
const layerKey = (target: LayerRef): string =>
  "id" in target ? "#" + target.id : "@" + target.ref;
class LayerStarts {
  private readonly starts = new Map<string, number>();
  constructor(context: PlanContext | null) {
    for (const layer of context?.layers ?? [])
      this.starts.set(
        "#" + layer.id,
        Math.round(layer.timing.startSeconds / context!.comp.frameDuration)
      );
  }
  // Frames the operation moves its layer's existing keys by (0: none).
  shift(op: BatchOperation): number {
    if (op.op === "placeComp" || op.op === "placeItem")
      this.starts.set(layerKey({ ref: op.ref }), op.startFrame);
    if ((op.op === "duplicate" || op.op === "convertToShapes") && op.ref !== null)
      this.starts.set(layerKey({ ref: op.ref }), this.starts.get(layerKey(op.layer)) ?? 0);
    if (op.op !== "setTiming" || op.timing.startFrame === undefined) return 0;
    const key = layerKey(op.layer),
      before = this.starts.get(key) ?? 0;
    this.starts.set(key, op.timing.startFrame);
    return op.timing.startFrame - before;
  }
}
// All key and timing frames the plan wrote inside the comp, unsampled and where
// they end up after later timing edits; empty when the plan wrote no key frames.
export function keyFrames(
  operations: BatchOperation[],
  durationFrames: number,
  context: PlanContext | null = null
): number[] {
  const starts = new LayerStarts(context);
  const written: { layer: string | null; frame: number }[] = [];
  for (const op of operations) {
    const layer =
        "layer" in op
          ? layerKey(op.layer)
          : op.op === "placeComp" || op.op === "placeItem"
            ? layerKey({ ref: op.ref })
            : null,
      shift = starts.shift(op);
    if (shift !== 0) for (const entry of written) if (entry.layer === layer) entry.frame += shift;
    for (const frame of operationFrames(op)) written.push({ layer, frame });
  }
  return written
    .map((entry) => entry.frame)
    .filter((frame) => frame >= 0 && frame < durationFrames);
}
function operationFrames(op: BatchOperation): number[] {
  const frames: number[] = [];
  if (op.op === "setKeyframes") for (const key of op.keys) frames.push(key.frame);
  if (op.op === "setKeyEase" && op.frames !== null)
    for (const frame of op.frames) frames.push(frame);
  if (op.op === "setFill" && op.fill.colorKeys)
    for (const key of op.fill.colorKeys) frames.push(key.frame);
  if (op.op === "setStroke" && op.stroke.colorKeys)
    for (const key of op.stroke.colorKeys) frames.push(key.frame);
  // Keyed dash slots (D20) are keys too: their frames are worth rendering.
  if (op.op === "setStroke" && op.stroke.dashes) {
    const dashes = op.stroke.dashes,
      slots = dashes.pattern.flatMap((pair) => [pair.dash, pair.gap]);
    if (Array.isArray(dashes.offset)) slots.push(dashes.offset);
    for (const slot of slots)
      if (Array.isArray(slot)) for (const key of slot) frames.push(key.frame);
  }
  if (op.op === "setTrimPaths" || op.op === "addTrimPaths")
    for (const val of Object.values(op.trim))
      if (Array.isArray(val)) for (const key of val) frames.push(key.frame);
  if (op.op === "setShapeModifier" || op.op === "addShapeModifier")
    for (const val of Object.values(op.params))
      if (Array.isArray(val) && typeof val[0] === "object")
        for (const key of val as { frame: number }[]) frames.push(key.frame);
  if (op.op === "setShapeGeometry")
    for (const val of Object.values(op.geometry))
      if (Array.isArray(val) && val.length > 0 && typeof val[0] === "object" && val[0] !== null)
        for (const key of val as { frame: number }[]) frames.push(key.frame);
  if (op.op === "setGradient" || op.op === "addGradientFill" || op.op === "addGradientStroke")
    for (const [key, val] of Object.entries(op.gradient))
      if (
        Array.isArray(val) &&
        ((key !== "start" && key !== "end") ||
          (val.length > 0 && typeof val[0] === "object" && val[0] !== null))
      )
        for (const entry of val as { frame: number }[]) frames.push(entry.frame);
  if (op.op === "setTiming")
    for (const frame of [op.timing.startFrame, op.timing.inFrame])
      if (frame !== undefined) frames.push(frame);
  if (op.op === "fitFont" || op.op === "align" || op.op === "distribute") frames.push(op.frame);
  if (op.op === "placeComp" || op.op === "placeItem") frames.push(op.startFrame);
  if (op.op === "setMaskKeys") for (const key of op.keys) frames.push(key.frame);
  return frames;
}
// Key and timing frames inside the comp, sampled down to the check frame
// limit; the comp's current frame when the plan wrote none.
export function checkFrames(
  operations: BatchOperation[],
  durationFrames: number,
  currentFrame: number,
  context: PlanContext | null = null
): number[] {
  const inside = keyFrames(operations, durationFrames, context);
  return inside.length > 0
    ? sampleFrames(inside)
    : [Math.max(0, Math.min(durationFrames - 1, currentFrame))];
}
// Footage drawn above this share of its own pixels looks soft. Slow zooms and
// overshoots on full-size images stay below it.
const SOFT_SCALE = 1.2;
interface CheckedLayer {
  id: number;
  name?: string;
  type?: string;
  missing?: boolean;
  enabled?: boolean;
  threeD?: boolean;
  // File footage only: the largest drawn scale factor over the in-range
  // checked frames, from the 2D matrix column lengths; null when not measured.
  maxScale?: number | null;
  frames?: {
    frame: number;
    inRange: boolean;
    opacity: number;
    bounds: number[] | null;
    emptyText?: boolean;
  }[];
}
// Opacity keys per layer after a plan: inspected keys, replaced by keys this
// plan wrote. Any key above 0, earlier or later, marks a fade, not a mistake.
export function opacityKeys(
  context: PlanContext | null,
  operations: BatchOperation[],
  createdRefs: Record<string, number>
): Map<number, { frame: number; value: number }[]> {
  const path = PROPERTY_ALIASES.opacity.join("/");
  const keys = new Map<number, { frame: number; value: number }[]>();
  for (const layer of context?.layers ?? []) {
    const property = layer.properties.find((entry) => entry.path.join("/") === path);
    if (property && property.keys.length > 0)
      keys.set(
        layer.id,
        property.keys.map((key) => ({
          frame: Math.round(key.timeSeconds / context!.comp.frameDuration),
          value: Number(key.value)
        }))
      );
  }
  const starts = new LayerStarts(context);
  for (const op of operations) {
    const shift = starts.shift(op);
    if (shift !== 0 && op.op === "setTiming") {
      const id = "id" in op.layer ? op.layer.id : createdRefs[op.layer.ref];
      const moved = id === undefined ? undefined : keys.get(id);
      if (moved)
        keys.set(
          id!,
          moved.map((key) => ({ ...key, frame: key.frame + shift }))
        );
    }
    if (op.op === "setKeyframes" && op.path.join("/") === path) {
      const id = "id" in op.layer ? op.layer.id : createdRefs[op.layer.ref];
      if (id === undefined) continue;
      // replace true removed every existing key first (D27).
      const merged = new Map(
        op.replace === true ? [] : (keys.get(id) ?? []).map((key) => [key.frame, key.value])
      );
      for (const key of op.keys) merged.set(key.frame, Number(key.value));
      keys.set(
        id,
        [...merged].map(([frame, value]) => ({ frame, value }))
      );
    }
  }
  return keys;
}
// Each layer is judged at the last checked frame inside its time range, so
// entrances that start off-screen or transparent are not flagged.
export function structuralWarnings(
  data: JsonValue,
  opacity: Map<number, { frame: number; value: number }[]> = new Map()
): string[] {
  const report = data as unknown as { width: number; height: number; layers: CheckedLayer[] };
  const warnings: string[] = [];
  for (const layer of report.layers) {
    // Nulls never render, so visibility and placement checks do not apply.
    if (layer.missing || !layer.enabled || layer.threeD || layer.type === "null" || !layer.frames)
      continue;
    const last = [...layer.frames].reverse().find((frame) => frame.inRange);
    if (!last) continue;
    const label = 'Check: layer "' + layer.name + '" (' + layer.id + ") ";
    if (last.emptyText) warnings.push(label + "has empty text at frame " + last.frame + ".");
    // Any opacity key above 0, earlier or later, means a fade, not a mistake.
    const keyedAboveZero = (opacity.get(layer.id) ?? []).some((key) => key.value > 0);
    if (last.opacity <= 0 && !keyedAboveZero)
      warnings.push(label + "is invisible (opacity 0) at frame " + last.frame + ".");
    if (typeof layer.maxScale === "number" && layer.maxScale > SOFT_SCALE)
      warnings.push(
        label +
          "is drawn at " +
          Math.round(layer.maxScale * 100) +
          "% of its source pixels, so it will look soft."
      );
    if (last.bounds) {
      const [left, top, right, bottom] = last.bounds as [number, number, number, number];
      const area = Math.max(0, right - left) * Math.max(0, bottom - top);
      const visible =
        Math.max(0, Math.min(right, report.width) - Math.max(left, 0)) *
        Math.max(0, Math.min(bottom, report.height) - Math.max(top, 0));
      const offscreen =
        area > 0
          ? visible === 0
          : left >= report.width || right <= 0 || top >= report.height || bottom <= 0;
      if (offscreen) warnings.push(label + "is completely off-screen at frame " + last.frame + ".");
      // A cover background larger than the comp is not mostly off-screen: warn
      // only when the visible part also covers less than half of the comp.
      else if (area > 0 && visible / area < 0.5 && visible * 2 < report.width * report.height)
        warnings.push(
          label +
            "is mostly off-screen (" +
            Math.round((visible / area) * 100) +
            "% visible) at frame " +
            last.frame +
            "."
        );
    }
  }
  return warnings;
}
