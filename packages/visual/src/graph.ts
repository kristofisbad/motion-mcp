import type { PngImage } from "./png";
import { NUMBER_HEIGHT, drawNumber, fill, numberWidth } from "./sheet";

// Value and speed graph of sampled properties, so an agent judges easing from the
// curve instead of from still frames. Numbers and picture come from the same samples.
type Rgb = [number, number, number];
export interface GraphSeries {
  frames: number[];
  /** One entry per frame, one number per dimension. */
  values: number[][];
  keyFrames: number[];
  frameRate: number;
}
export interface CurveMove {
  frames: [number, number];
  from: number[];
  to: number[];
  shape: "linear" | "easeIn" | "easeOut" | "easeInOut" | "cut";
  /** Units per second. */
  peakSpeed: number;
  /** Where the top speed sits in the move: 0 start, 1 end; left out at constant speed. */
  peakAt?: number;
  /** Share of the travel done after a quarter, half and three quarters of the time, in percent. */
  progress: [number, number, number] | null;
  overshootPercent?: number;
  windUpPercent?: number;
}

const round = (value: number, places = 2): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};
// Below this share of the top speed the property counts as resting.
const REST = 0.02;
// Rests up to this many samples (the top of an overshoot) stay inside one move.
const REST_SAMPLES = 3;
// Top speed under this multiple of the average speed reads as constant.
const LINEAR_RATIO = 1.15;
// The top speed in the first or last part of a move makes it an ease out or in.
const EARLY = 0.35;
const LATE = 0.65;
// Passing the target (or backing off first) by less than this percent is not named.
const PAST_PERCENT = 0.5;
const MAX_MOVES = 8;

/** Speed between neighbouring samples, in units per second. */
export function curveSpeeds(series: GraphSeries): number[] {
  const speeds: number[] = [];
  for (let i = 1; i < series.frames.length; i += 1) {
    const a = series.values[i - 1]!;
    const seconds = (series.frames[i]! - series.frames[i - 1]!) / series.frameRate;
    const travel = Math.hypot(...series.values[i]!.map((value, axis) => value - (a[axis] ?? 0)));
    speeds.push(travel / seconds);
  }
  return speeds;
}

// Position of `at` along from -> to: 0 at from, 1 at to; null without travel.
function along(from: number[], at: number[], to: number[]): number | null {
  let dot = 0,
    length = 0;
  for (let axis = 0; axis < from.length; axis += 1) {
    const d = to[axis]! - from[axis]!;
    dot += (at[axis]! - from[axis]!) * d;
    length += d * d;
  }
  return length < 1e-9 ? null : dot / length;
}

/** Every move in the range, in numbers: where it runs, how it eases, how far it overshoots. */
export function curveMoves(series: GraphSeries): { moves: CurveMove[]; omitted: number } {
  const speeds = curveSpeeds(series);
  const top = Math.max(0, ...speeds);
  if (top <= 1e-6) return { moves: [], omitted: 0 };
  // Runs [first, last] of moving steps; step i lies between samples i and i + 1.
  const runs: [number, number][] = [];
  speeds.forEach((speed, i) => {
    if (speed <= top * REST) return;
    const run = runs.at(-1);
    if (run && i - run[1] <= REST_SAMPLES + 1) run[1] = i;
    else runs.push([i, i]);
  });
  const moves = runs.map(([first, last]): CurveMove => {
    const steps = speeds.slice(first, last + 1);
    const peak = Math.max(...steps);
    const peakAt = (steps.indexOf(peak) + 0.5) / steps.length;
    const average = steps.reduce((sum, speed) => sum + speed, 0) / steps.length;
    const from = series.values[first]!,
      to = series.values[last + 1]!;
    const shares = series.values
      .slice(first, last + 2)
      .map((value) => along(from, value, to))
      .filter((value): value is number => value !== null);
    const shape =
      steps.length === 1
        ? "cut"
        : peak < average * LINEAR_RATIO
          ? "linear"
          : peakAt < EARLY
            ? "easeOut"
            : peakAt > LATE
              ? "easeIn"
              : "easeInOut";
    const at = (share: number): number => {
      const spot = share * (shares.length - 1),
        low = Math.floor(spot);
      const a = shares[low]!,
        b = shares[Math.min(low + 1, shares.length - 1)]!;
      return Math.round((a + (b - a) * (spot - low)) * 100);
    };
    const over = shares.length > 0 ? (Math.max(...shares) - 1) * 100 : 0;
    const back = shares.length > 0 ? -Math.min(...shares) * 100 : 0;
    return {
      frames: [series.frames[first]!, series.frames[last + 1]!],
      from: from.map((value) => round(value)),
      to: to.map((value) => round(value)),
      shape,
      peakSpeed: round(peak, 1),
      ...(shape === "linear" || shape === "cut" ? {} : { peakAt: round(peakAt) }),
      progress: shares.length > 0 ? [at(0.25), at(0.5), at(0.75)] : null,
      ...(over > PAST_PERCENT ? { overshootPercent: round(over, 1) } : {}),
      ...(back > PAST_PERCENT ? { windUpPercent: round(back, 1) } : {})
    };
  });
  return { moves: moves.slice(0, MAX_MOVES), omitted: Math.max(0, moves.length - MAX_MOVES) };
}

const WIDTH = 960;
const LEFT = 76;
const RIGHT = 16;
const VALUE_HEIGHT = 200;
const SPEED_HEIGHT = 90;
const PAD = 14;
const LABEL_ROW = NUMBER_HEIGHT + 10;
const PANEL_HEIGHT = PAD + VALUE_HEIGHT + PAD + SPEED_HEIGHT + LABEL_ROW + PAD;
const BACKGROUND: Rgb = [0x1b, 0x1b, 0x1b];
const FRAME_INK: Rgb = [0x26, 0x26, 0x26];
const KEY_INK: Rgb = [0x4a, 0x4a, 0x4a];
const TEXT_INK: Rgb = [190, 190, 190];
/** Dimension colours, in order; the speed is always SPEED_INK. */
const DIMENSION_INK: Rgb[] = [
  [96, 165, 250],
  [74, 222, 128],
  [244, 114, 182],
  [203, 213, 225]
];
const SPEED_INK: Rgb = [251, 146, 60];
export const GRAPH_COLORS = "x blue, y green, z pink; speed orange; grey lines are keys";

function shortNumber(value: number): string {
  const size = Math.abs(value);
  return String(round(value, size >= 100 ? 0 : size >= 10 ? 1 : 2));
}

/** One panel per series: values on top (all dimensions on one scale), speed below. */
export function motionGraph(list: GraphSeries[]): PngImage {
  if (list.length === 0) throw new Error("motionGraph needs at least one series.");
  const height = PANEL_HEIGHT * list.length;
  const pixels = new Uint8Array(WIDTH * height * 4);
  fill(pixels, WIDTH, 0, 0, WIDTH, height, BACKGROUND);
  // A 2 px line, stepped a pixel at a time along its longer side.
  const line = (x0: number, y0: number, x1: number, y1: number, ink: Rgb): void => {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= steps; i += 1)
      fill(
        pixels,
        WIDTH,
        Math.round(x0 + ((x1 - x0) * i) / steps),
        Math.round(y0 + ((y1 - y0) * i) / steps),
        2,
        2,
        ink
      );
  };
  list.forEach((series, panel) => {
    const top = panel * PANEL_HEIGHT + PAD;
    const speedTop = top + VALUE_HEIGHT + PAD;
    const first = series.frames[0]!,
      last = series.frames.at(-1)!;
    const plot = WIDTH - LEFT - RIGHT;
    const x = (frame: number): number =>
      LEFT + ((frame - first) / Math.max(1, last - first)) * (plot - 2);
    fill(pixels, WIDTH, LEFT, top, plot, VALUE_HEIGHT, FRAME_INK);
    fill(pixels, WIDTH, LEFT, speedTop, plot, SPEED_HEIGHT, FRAME_INK);
    // Keys as vertical lines; frame numbers where they fit, range ends first.
    const taken: [number, number][] = [];
    const label = (frame: number): void => {
      const text = String(frame),
        width = numberWidth(text);
      const start = Math.min(
        WIDTH - RIGHT - width,
        Math.max(LEFT, Math.round(x(frame) - width / 2))
      );
      if (taken.some(([a, b]) => start < b + 8 && start + width > a - 8)) return;
      taken.push([start, start + width]);
      drawNumber(pixels, WIDTH, text, start, speedTop + SPEED_HEIGHT + 6, TEXT_INK);
    };
    label(first);
    label(last);
    for (const frame of series.keyFrames) {
      if (frame < first || frame > last) continue;
      fill(pixels, WIDTH, Math.round(x(frame)), top, 1, VALUE_HEIGHT, KEY_INK);
      fill(pixels, WIDTH, Math.round(x(frame)), speedTop, 1, SPEED_HEIGHT, KEY_INK);
      label(frame);
    }
    const flat = series.values.flat();
    const low = Math.min(...flat),
      high = Math.max(...flat);
    const scale = (text: string, y: number): void =>
      drawNumber(pixels, WIDTH, text, Math.max(0, LEFT - 8 - numberWidth(text)), y, TEXT_INK);
    const y = (value: number): number =>
      high - low < 1e-6
        ? top + VALUE_HEIGHT / 2
        : top + 4 + (1 - (value - low) / (high - low)) * (VALUE_HEIGHT - 10);
    if (high - low < 1e-6) scale(shortNumber(high), top + VALUE_HEIGHT / 2 - NUMBER_HEIGHT / 2);
    else {
      scale(shortNumber(high), top);
      scale(shortNumber(low), top + VALUE_HEIGHT - NUMBER_HEIGHT);
    }
    for (let axis = series.values[0]!.length - 1; axis >= 0; axis -= 1)
      for (let i = 1; i < series.frames.length; i += 1)
        line(
          x(series.frames[i - 1]!),
          y(series.values[i - 1]![axis]!),
          x(series.frames[i]!),
          y(series.values[i]![axis]!),
          DIMENSION_INK[axis] ?? DIMENSION_INK[3]!
        );
    const speeds = curveSpeeds(series);
    const peak = Math.max(0, ...speeds);
    if (peak <= 1e-6) return;
    scale(shortNumber(peak), speedTop);
    scale("0", speedTop + SPEED_HEIGHT - NUMBER_HEIGHT);
    // Each speed belongs to the middle of its step.
    const middle = (i: number): number => x((series.frames[i]! + series.frames[i + 1]!) / 2);
    const speedY = (value: number): number =>
      speedTop + 4 + (1 - value / peak) * (SPEED_HEIGHT - 8);
    if (speeds.length === 1) line(x(first), speedY(peak), x(last), speedY(peak), SPEED_INK);
    for (let i = 1; i < speeds.length; i += 1)
      line(middle(i - 1), speedY(speeds[i - 1]!), middle(i), speedY(speeds[i]!), SPEED_INK);
  });
  return { width: WIDTH, height, pixels };
}
