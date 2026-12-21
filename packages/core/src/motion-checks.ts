// One sampled frame of one layer: anchor in comp space, matrix scale, opacity
// and the comp-space box (null numbers when the layer has no rect). Null when
// the layer is outside its in/out span or has no 2D matrix.
export type MotionSample =
  | [
      x: number,
      y: number,
      scale: number,
      opacity: number,
      left: number | null,
      top: number | null,
      right: number | null,
      bottom: number | null
    ]
  | null;
export interface MotionLayerReport {
  id: number;
  name?: string;
  type?: string;
  missing?: boolean;
  enabled?: boolean;
  threeD?: boolean;
  isMatte?: boolean;
  transformExpression?: boolean;
  holdFrames?: number[];
  text?: { text: string; animated: boolean } | null;
  samples?: MotionSample[];
}
export interface MotionReply {
  compId: number;
  width: number;
  height: number;
  frameRate: number;
  fromFrame: number;
  step: number;
  truncated?: boolean;
  layers: MotionLayerReport[];
}

// A one-frame jump over 6% of the comp diagonal reads as a cut, not a move.
const POP_DIAGONAL = 0.06;
// A pop travels at least 4x further than the steps around it; eases accelerate.
const POP_NEIGHBOUR = 4;
// A one-frame size change over 1.5x with calm neighbours (under 1.1x) is a pop.
const POP_SCALE = 1.5;
const POP_SCALE_NEIGHBOUR = 1.1;
// Under 5% opacity or 0.05 scale a layer is effectively invisible.
const POP_MIN_OPACITY = 5;
const POP_MIN_SCALE = 0.05;
// Jitter: at least 5 direction flips within 8 steps, each step over 0.75 px.
const JITTER_WINDOW = 8;
const JITTER_FLIPS = 5;
const JITTER_MIN_DELTA = 0.75;
// Readable text: opacity at least 50 and at least half the box on screen.
const READ_MIN_OPACITY = 50;
const READ_MIN_VISIBLE = 0.5;
// Reading time: 0.2 s base plus 0.2 s per word, capped at 6 s.
const READ_BASE_SECONDS = 0.2;
const READ_PER_WORD = 0.2;
const READ_MAX_SECONDS = 6;
// Overlap: over 15% of the smaller box, not a near-identical shadow copy
// (IoU over 0.85), both layers at rest (under 0.5 px per step) for 0.3 s.
const OVERLAP_SHARE = 0.15;
const OVERLAP_IOU = 0.85;
const OVERLAP_REST_PX = 0.5;
const OVERLAP_MIN_SECONDS = 0.3;
// At most 8 warnings, then one summary line so a bad plan cannot flood.
const MAX_WARNINGS = 8;

function skipped(layer: MotionLayerReport): boolean {
  return (
    layer.missing === true ||
    layer.enabled === false ||
    layer.threeD === true ||
    layer.isMatte === true
  );
}
function frameAt(reply: MotionReply, index: number): number {
  return reply.fromFrame + index * reply.step;
}
function boxOf(sample: MotionSample): [number, number, number, number] | null {
  if (!sample) return null;
  const [, , , , left, top, right, bottom] = sample;
  if (left === null || top === null || right === null || bottom === null) return null;
  return [left, top, right, bottom];
}
function boxArea(box: [number, number, number, number]): number {
  return Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
}
// Share of the box inside the comp, 0 for a degenerate box.
function visibleShare(box: [number, number, number, number], reply: MotionReply): number {
  const area = boxArea(box);
  if (area <= 0) return 0;
  const visible =
    Math.max(0, Math.min(box[2], reply.width) - Math.max(box[0], 0)) *
    Math.max(0, Math.min(box[3], reply.height) - Math.max(box[1], 0));
  return visible / area;
}
function onScreen(box: [number, number, number, number] | null, reply: MotionReply): boolean {
  if (!box) return false;
  return (
    Math.min(box[2], reply.width) > Math.max(box[0], 0) &&
    Math.min(box[3], reply.height) > Math.max(box[1], 0)
  );
}
function label(layer: MotionLayerReport): string {
  return 'Check: layer "' + (layer.name ?? "") + '" (' + layer.id + ") ";
}
// One-frame displacement or size pop between samples i-1 and i, else null.
function popWarning(layer: MotionLayerReport, reply: MotionReply): string | null {
  const samples = layer.samples ?? [];
  const diagonal = Math.sqrt(reply.width * reply.width + reply.height * reply.height);
  const holds = new Set(layer.holdFrames ?? []);
  for (let i = 1; i < samples.length; i += 1) {
    const previous = samples[i - 1]!;
    const current = samples[i]!;
    if (!previous || !current) continue;
    const frame = frameAt(reply, i);
    if (holds.has(frame)) continue;
    if (previous[3] <= POP_MIN_OPACITY || current[3] <= POP_MIN_OPACITY) continue;
    if (!onScreen(boxOf(previous), reply) && !onScreen(boxOf(current), reply)) continue;
    const distance = Math.hypot(current[0] - previous[0], current[1] - previous[1]);
    const before =
      i >= 2 && samples[i - 2]
        ? Math.hypot(previous[0] - samples[i - 2]![0], previous[1] - samples[i - 2]![1])
        : 0;
    const after =
      i + 1 < samples.length && samples[i + 1]
        ? Math.hypot(samples[i + 1]![0] - current[0], samples[i + 1]![1] - current[1])
        : 0;
    if (distance > POP_DIAGONAL * diagonal && distance > POP_NEIGHBOUR * Math.max(before, after))
      return (
        "jumps " +
        Math.round(distance) +
        " px in one frame at frame " +
        frame +
        "; add keys or ease, or use hold keys if the cut is intended."
      );
    const from = previous[2];
    const to = current[2];
    if (from > POP_MIN_SCALE && to > POP_MIN_SCALE) {
      const factor = Math.max(to / from, from / to);
      // A missing or near-zero neighbour counts as no size change (factor 1).
      const ratio = (a: MotionSample, b: MotionSample): number =>
        a && b && a[2] > POP_MIN_SCALE && b[2] > POP_MIN_SCALE
          ? Math.max(a[2] / b[2], b[2] / a[2])
          : 1;
      const calmer =
        ratio(i >= 2 ? samples[i - 2]! : null, previous) < POP_SCALE_NEIGHBOUR &&
        ratio(current, i + 1 < samples.length ? samples[i + 1]! : null) < POP_SCALE_NEIGHBOUR;
      if (factor > POP_SCALE && calmer)
        return (
          "changes size by " +
          factor.toFixed(1) +
          "x in one frame at frame " +
          frame +
          "; add keys or ease, or use hold keys if the cut is intended."
        );
    }
  }
  return null;
}
// Direction-flip jitter on one axis within any 8-step window, else null.
function jitterWarning(layer: MotionLayerReport, reply: MotionReply): string | null {
  if (layer.transformExpression === true) return null;
  const samples = layer.samples ?? [];
  for (const axis of [0, 1] as const) {
    for (let start = 0; start + JITTER_WINDOW < samples.length; start += 1) {
      const deltas: number[] = [];
      for (let k = 0; k < JITTER_WINDOW; k += 1) {
        const a = samples[start + k]!;
        const b = samples[start + k + 1]!;
        if (!a || !b) break;
        deltas.push(b[axis] - a[axis]);
      }
      if (deltas.length < JITTER_WINDOW) continue;
      if (!deltas.every((delta) => Math.abs(delta) >= JITTER_MIN_DELTA)) continue;
      let flips = 0;
      for (let k = 1; k < deltas.length; k += 1) if (deltas[k - 1]! * deltas[k]! < 0) flips += 1;
      if (flips >= JITTER_FLIPS)
        return (
          "jitters on " +
          (axis === 0 ? "x" : "y") +
          " from frame " +
          frameAt(reply, start) +
          "; smooth the curve or remove extra keys."
        );
    }
  }
  return null;
}
// Whitespace-separated words; unspaced CJK text counts characters / 2.
function wordCount(text: string): number {
  const words = text.split(/\s+/).filter((part) => part.length > 0).length;
  if (words <= 1 && /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(text))
    return Math.max(1, Math.round(text.length / 2));
  return Math.max(1, words);
}
// Longest readable run of a changed, static, non-empty text, else null.
function readingWarning(
  layer: MotionLayerReport,
  reply: MotionReply,
  changedIds: Set<number>
): string | null {
  if (!changedIds.has(layer.id)) return null;
  const text = layer.text;
  if (!text || text.animated || !/\S/.test(text.text)) return null;
  const samples = layer.samples ?? [];
  const readable = samples.map((sample) => {
    if (!sample || sample[3] < READ_MIN_OPACITY) return false;
    const box = boxOf(sample);
    return box !== null && visibleShare(box, reply) >= READ_MIN_VISIBLE;
  });
  let bestStart = -1;
  let bestLength = 0;
  for (let i = 0; i < readable.length;) {
    if (!readable[i]) {
      i += 1;
      continue;
    }
    let end = i;
    while (end < readable.length && readable[end]) end += 1;
    if (end - i > bestLength) {
      bestLength = end - i;
      bestStart = i;
    }
    i = end;
  }
  if (bestLength === 0) return null;
  const seconds = (bestLength * reply.step) / reply.frameRate;
  const words = wordCount(text.text);
  const needed = Math.min(READ_MAX_SECONDS, READ_BASE_SECONDS + READ_PER_WORD * words);
  if (seconds <= 0 || seconds >= needed - reply.step / reply.frameRate) return null;
  return (
    "is readable for only " +
    seconds.toFixed(1) +
    " s (frames " +
    frameAt(reply, bestStart) +
    "-" +
    frameAt(reply, bestStart + bestLength - 1) +
    "); " +
    words +
    " words need about " +
    needed.toFixed(1) +
    " s."
  );
}
// Both readable, overlapping over 15% of the smaller box, not near-identical,
// both at rest since the previous sample.
function overlapAt(
  a: MotionSample,
  b: MotionSample,
  previousA: MotionSample,
  previousB: MotionSample,
  reply: MotionReply
): boolean {
  if (!a || !b || !previousA || !previousB) return false;
  if (a[3] < READ_MIN_OPACITY || b[3] < READ_MIN_OPACITY) return false;
  const boxA = boxOf(a);
  const boxB = boxOf(b);
  if (!boxA || !boxB) return false;
  if (visibleShare(boxA, reply) < READ_MIN_VISIBLE || visibleShare(boxB, reply) < READ_MIN_VISIBLE)
    return false;
  const left = Math.max(boxA[0], boxB[0]);
  const top = Math.max(boxA[1], boxB[1]);
  const right = Math.min(boxA[2], boxB[2]);
  const bottom = Math.min(boxA[3], boxB[3]);
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top);
  const smaller = Math.min(boxArea(boxA), boxArea(boxB));
  if (smaller <= 0 || intersection <= OVERLAP_SHARE * smaller) return false;
  const union = boxArea(boxA) + boxArea(boxB) - intersection;
  if (union > 0 && intersection / union > OVERLAP_IOU) return false;
  return (
    Math.hypot(a[0] - previousA[0], a[1] - previousA[1]) < OVERLAP_REST_PX &&
    Math.hypot(b[0] - previousB[0], b[1] - previousB[1]) < OVERLAP_REST_PX
  );
}
// One warning per text pair whose resting overlap lasts at least 0.3 s.
function overlapWarnings(reply: MotionReply, changedIds: Set<number>): string[] {
  const layers = (reply.layers ?? []).filter((layer) => !skipped(layer) && layer.type === "text");
  const warnings: string[] = [];
  for (let a = 0; a < layers.length; a += 1) {
    for (let b = a + 1; b < layers.length; b += 1) {
      const first = layers[a]!;
      const second = layers[b]!;
      if (!changedIds.has(first.id) && !changedIds.has(second.id)) continue;
      const samplesA = first.samples ?? [];
      const samplesB = second.samples ?? [];
      const count = Math.min(samplesA.length, samplesB.length);
      for (let start = 0; start < count;) {
        if (
          !overlapAt(
            samplesA[start]!,
            samplesB[start]!,
            start > 0 ? samplesA[start - 1]! : null,
            start > 0 ? samplesB[start - 1]! : null,
            reply
          )
        ) {
          start += 1;
          continue;
        }
        let end = start;
        while (
          end < count &&
          overlapAt(samplesA[end]!, samplesB[end]!, samplesA[end - 1]!, samplesB[end - 1]!, reply)
        )
          end += 1;
        if ((end - start) * reply.step >= OVERLAP_MIN_SECONDS * reply.frameRate) {
          warnings.push(
            'Check: text layers "' +
              (first.name ?? "") +
              '" (' +
              first.id +
              ') and "' +
              (second.name ?? "") +
              '" (' +
              second.id +
              ") overlap from frame " +
              frameAt(reply, start) +
              "."
          );
          break;
        }
        start = end;
      }
    }
  }
  return warnings;
}
// Advisory motion warnings from fine (step-1 samples of the changed layers)
// and coarse (whole-comp samples of the text layers) sampleMotion replies.
export function motionWarnings(
  fine: MotionReply | null,
  coarse: MotionReply | null,
  changedIds: Set<number>
): string[] {
  const warnings: string[] = [];
  if (fine)
    for (const layer of fine.layers ?? []) {
      if (skipped(layer)) continue;
      const pop = popWarning(layer, fine);
      if (pop) warnings.push(label(layer) + pop);
      const jitter = jitterWarning(layer, fine);
      if (jitter) warnings.push(label(layer) + jitter);
    }
  if (coarse) {
    for (const layer of coarse.layers ?? []) {
      if (skipped(layer)) continue;
      const reading = readingWarning(layer, coarse, changedIds);
      if (reading) warnings.push(label(layer) + reading);
    }
    warnings.push(...overlapWarnings(coarse, changedIds));
  }
  if (warnings.length > MAX_WARNINGS)
    return [
      ...warnings.slice(0, MAX_WARNINGS),
      "Check: " + (warnings.length - MAX_WARNINGS) + " more motion warnings."
    ];
  return warnings;
}
