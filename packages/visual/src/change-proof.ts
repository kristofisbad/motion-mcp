import { resize } from "./frame";
import type { PngImage } from "./png";

// A pixel counts as changed when any RGB channel differs by more than this;
// render noise between two renders of the same frame stays at or below it.
export const PROOF_NOISE_DELTA = 2;
const GAP = 4;
// The difference panel dims the after picture to this share of its greyscale
// and shows changed pixels in red, the diffHeatmap language.
const DIM = 0.35;

export interface ChangeProof {
  changed: boolean;
  /** Share of changed pixels in percent, 2 decimals, never 0 when changed. */
  changedPercent: number;
  /** [left, top, right, bottom] in input pixels, right/bottom exclusive. */
  bounds: [number, number, number, number] | null;
  /** before | after | difference side by side; null when nothing changed. */
  review: PngImage | null;
}

/**
 * Proves whether a plan changed the picture: compares two renders of the same
 * frame at full input size and builds a review image (before | after |
 * difference, GAP px gaps over black) downscaled to at most maxSize wide. The
 * difference panel marks the changed bounds with a thin rectangle so a tiny
 * change stays visible after downscaling.
 */
export function changeProof(before: PngImage, after: PngImage, maxSize = 1024): ChangeProof {
  if (before.width !== after.width || before.height !== after.height)
    throw new Error("Change proof images must have the same size.");
  const { width, height } = before;
  // Changed pixels carry their largest channel delta (0 = unchanged).
  const deltas = new Uint8Array(width * height);
  let count = 0,
    left = width,
    top = height,
    right = -1,
    bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      let delta = 0;
      for (let channel = 0; channel < 3; channel++)
        delta = Math.max(
          delta,
          Math.abs((before.pixels[at + channel] ?? 0) - (after.pixels[at + channel] ?? 0))
        );
      if (delta <= PROOF_NOISE_DELTA) continue;
      deltas[y * width + x] = delta;
      count++;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (count === 0) return { changed: false, changedPercent: 0, bounds: null, review: null };
  const changedPercent = Math.max(0.01, Math.round((count / (width * height)) * 10000) / 100);
  const bounds: [number, number, number, number] = [left, top, right + 1, bottom + 1];
  const reviewWidth = width * 3 + GAP * 2,
    differenceAt = (width + GAP) * 2;
  const pixels = new Uint8Array(reviewWidth * height * 4);
  // Gaps stay opaque black; the panels overwrite their pixels below.
  for (let index = 3; index < pixels.length; index += 4) pixels[index] = 255;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      for (const [panel, source] of [
        [0, before],
        [width + GAP, after]
      ] as const) {
        const target = (y * reviewWidth + panel + x) * 4;
        for (let channel = 0; channel < 4; channel++)
          pixels[target + channel] = source.pixels[at + channel] ?? 0;
      }
      const red = after.pixels[at] ?? 0,
        green = after.pixels[at + 1] ?? 0,
        blue = after.pixels[at + 2] ?? 0,
        gray = Math.round(((red + green + blue) / 3) * DIM),
        delta = deltas[y * width + x] ?? 0,
        target = (y * reviewWidth + differenceAt + x) * 4;
      pixels[target] = delta > 0 ? Math.min(255, 96 + delta) : gray;
      pixels[target + 1] = gray;
      pixels[target + 2] = gray;
      pixels[target + 3] = 255;
    }
  }
  let review: PngImage = { width: reviewWidth, height, pixels };
  if (reviewWidth > maxSize)
    review = resize(review, maxSize, Math.max(1, Math.round((height * maxSize) / reviewWidth)));
  // Mark the bounds on the difference panel of the final review, so the
  // rectangle survives the downscale even when the changed pixels do not.
  const scaleX = review.width / reviewWidth,
    scaleY = review.height / height,
    panelLeft = Math.round(differenceAt * scaleX),
    xMax = Math.max(panelLeft, Math.round((differenceAt + width) * scaleX) - 1),
    yMax = review.height - 1;
  const clamp = (value: number, low: number, high: number): number =>
    Math.min(Math.max(value, low), high);
  const x0 = clamp(Math.round((differenceAt + left) * scaleX), panelLeft, xMax),
    x1 = clamp(Math.round((differenceAt + right + 1) * scaleX) - 1, x0, xMax),
    y0 = clamp(Math.round(top * scaleY), 0, yMax),
    y1 = clamp(Math.round((bottom + 1) * scaleY) - 1, y0, yMax);
  const mark = (x: number, y: number): void => {
    const at = (y * review.width + x) * 4;
    review.pixels[at] = 255;
    review.pixels[at + 1] = 255;
    review.pixels[at + 2] = 0;
    review.pixels[at + 3] = 255;
  };
  for (let x = x0; x <= x1; x++) {
    mark(x, y0);
    mark(x, y1);
  }
  for (let y = y0; y <= y1; y++) {
    mark(x0, y);
    mark(x1, y);
  }
  return { changed: true, changedPercent, bounds, review };
}
