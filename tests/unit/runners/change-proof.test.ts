import assert from "node:assert/strict";
import { test } from "node:test";
import { changeProof, type PngImage } from "@motion-mcp/visual";

function solid(width: number, height: number, rgba: number[]): PngImage {
  const pixels = new Uint8Array(width * height * 4);
  for (let index = 0; index < pixels.length; index += 4) pixels.set(rgba, index);
  return { width, height, pixels };
}
function paint(image: PngImage, x: number, y: number, rgba: number[]): PngImage {
  const pixels = new Uint8Array(image.pixels);
  pixels.set(rgba, (y * image.width + x) * 4);
  return { ...image, pixels };
}
const GRAY = [128, 128, 128, 255];

test("identical images report no change and no review", () => {
  const image = solid(16, 8, GRAY);
  const proof = changeProof(image, solid(16, 8, GRAY));
  assert.equal(proof.changed, false);
  assert.equal(proof.changedPercent, 0);
  assert.equal(proof.bounds, null);
  assert.equal(proof.review, null);
});

test("one changed pixel reports changed with minimum percent and exact bounds", () => {
  const before = solid(100, 100, GRAY);
  const after = paint(before, 40, 60, [200, 128, 128, 255]);
  const proof = changeProof(before, after);
  assert.equal(proof.changed, true);
  // 1 of 10 000 pixels rounds to 0.01%, the minimum when changed.
  assert.equal(proof.changedPercent, 0.01);
  assert.deepEqual(proof.bounds, [40, 60, 41, 61]);
  assert.notEqual(proof.review, null);
});

test("a channel delta of 2 is render noise; 3 counts as changed", () => {
  const before = solid(8, 8, GRAY);
  const noise = paint(before, 0, 0, [130, 126, 128, 255]);
  assert.equal(changeProof(before, noise).changed, false);
  const changed = paint(before, 0, 0, [131, 128, 128, 255]);
  assert.equal(changeProof(before, changed).changed, true);
});

test("bounds span every changed pixel, right and bottom exclusive", () => {
  let after = solid(20, 30, GRAY);
  const before = after;
  after = paint(after, 2, 3, [255, 128, 128, 255]);
  after = paint(after, 10, 20, [128, 255, 128, 255]);
  after = paint(after, 5, 20, [128, 128, 255, 255]);
  const proof = changeProof(before, after);
  assert.deepEqual(proof.bounds, [2, 3, 11, 21]);
  // 3 of 600 pixels = 0.5%.
  assert.equal(proof.changedPercent, 0.5);
});

test("the review is before | after | difference with 4 px gaps, at most maxSize wide", () => {
  const before = solid(10, 6, GRAY);
  const after = paint(before, 3, 2, [255, 255, 255, 255]);
  const full = changeProof(before, after);
  assert.deepEqual([full.review!.width, full.review!.height], [38, 6]);
  // Panels sit at 0, 14 and 28; the gaps are opaque black.
  const at = (x: number, y: number) => [
    ...full.review!.pixels.slice((y * 38 + x) * 4, (y * 38 + x) * 4 + 4)
  ];
  assert.deepEqual(at(0, 0), GRAY);
  assert.deepEqual(at(14, 0), GRAY);
  assert.deepEqual(at(10, 0), [0, 0, 0, 255]);
  assert.deepEqual(at(24, 0), [0, 0, 0, 255]);
  // The difference panel dims the after picture and marks the changed pixel.
  assert.deepEqual(at(28 + 0, 0), [45, 45, 45, 255]);
  assert.ok(at(28 + 3, 2)[0]! > 200, "changed pixel stands out in the difference panel");
  const small = changeProof(before, after, 20);
  assert.equal(small.review!.width, 20);
  assert.equal(small.review!.height, 3);
  assert.deepEqual(small.bounds, full.bounds);
});

test("a tiny change stays visible after downscaling via the bounds rectangle", () => {
  const before = solid(400, 300, GRAY);
  const after = paint(before, 200, 150, [255, 255, 255, 255]);
  const proof = changeProof(before, after, 100);
  assert.equal(proof.review!.width, 100);
  // The single changed pixel is averaged away by the downscale, but the thin
  // yellow rectangle around the bounds survives in the difference panel.
  let marked = 0;
  for (let index = 0; index < proof.review!.pixels.length; index += 4)
    if (
      proof.review!.pixels[index] === 255 &&
      proof.review!.pixels[index + 1] === 255 &&
      proof.review!.pixels[index + 2] === 0
    )
      marked++;
  assert.ok(marked > 0, "the bounds rectangle is visible in the downscaled review");
});

test("different sizes throw", () => {
  assert.throws(() => changeProof(solid(8, 8, GRAY), solid(8, 4, GRAY)), /same size/);
});
