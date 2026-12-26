import assert from "node:assert/strict";
import { test } from "node:test";
import { contactSheet, sheetLayout, type PngImage } from "@motion-mcp/visual";

const GAP = 4;
const LABEL_HEIGHT = 14;
const INK = [200, 200, 200];

function solid(width: number, height: number, rgb: number[]): PngImage {
  const pixels = new Uint8Array(width * height * 4);
  for (let index = 0; index < pixels.length; index += 4) {
    pixels[index] = rgb[0]!;
    pixels[index + 1] = rgb[1]!;
    pixels[index + 2] = rgb[2]!;
    pixels[index + 3] = 255;
  }
  return { width, height, pixels };
}
function tiles(count: number, width: number, height: number, rgb: (frame: number) => number[]) {
  return Array.from({ length: count }, (_, frame) => ({
    frame,
    image: solid(width, height, rgb(frame))
  }));
}
function pixel(image: PngImage, x: number, y: number): number[] {
  const offset = (y * image.width + x) * 4;
  return [...image.pixels.subarray(offset, offset + 4)];
}
// Counts pixels of an exact colour inside a rectangle.
function countColor(image: PngImage, x: number, y: number, w: number, h: number, rgb: number[]) {
  let found = 0;
  for (let row = y; row < y + h; row++)
    for (let column = x; column < x + w; column++) {
      const at = pixel(image, column, row);
      if (at[0] === rgb[0] && at[1] === rgb[1] && at[2] === rgb[2]) found++;
    }
  return found;
}

test("sheetLayout picks the largest tiles: wide, tall and square comps", () => {
  // 16:9, 9 tiles in 1024 px: 3x3 of 336x189 fills the width exactly.
  assert.deepEqual(sheetLayout(9, 1920, 1080, 1024), {
    columns: 3,
    rows: 3,
    tileWidth: 336,
    tileHeight: 189,
    width: 1024,
    height: 3 * (189 + LABEL_HEIGHT) + 4 * GAP
  });
  // 9:16, 9 tiles: five columns of 200x356 beat 3x3 of 181x322.
  const tall = sheetLayout(9, 1080, 1920, 1024);
  assert.equal(tall.columns, 5);
  assert.equal(tall.rows, 2);
  assert.equal(tall.tileWidth, 200);
  assert.equal(tall.tileHeight, 356);
  assert.ok(Math.max(tall.width, tall.height) <= 1024);
  // Square, 4 tiles: 2x2 of 492 beats 1x4 and 4x1.
  const square = sheetLayout(4, 1000, 1000, 1024);
  assert.equal(square.columns, 2);
  assert.equal(square.rows, 2);
  assert.equal(square.tileWidth, 492);
  assert.ok(Math.max(square.width, square.height) <= 1024);
});

test("contactSheet keeps the whole sheet inside maxSize for every count", () => {
  for (const [width, height] of [
    [480, 270],
    [270, 480],
    [250, 250]
  ] as const)
    for (let count = 1; count <= 16; count++) {
      const sheet = contactSheet(
        tiles(count, width, height, () => [90, 90, 90]),
        1024
      );
      assert.ok(
        Math.max(sheet.image.width, sheet.image.height) <= 1024,
        `${width}x${height} count ${count}: ${sheet.image.width}x${sheet.image.height}`
      );
      assert.equal(sheet.columns * sheet.rows >= count, true);
    }
});

test("contactSheet never upscales a frame", () => {
  // A 2x2 frame in a 1024 px sheet keeps its own size and exact pixels.
  const image = solid(2, 2, [10, 20, 30]);
  image.pixels.set([200, 0, 0, 255], 0);
  const sheet = contactSheet([{ frame: 7, image }], 1024);
  assert.equal(sheet.columns, 1);
  assert.equal(sheet.rows, 1);
  assert.equal(sheet.image.width, 2 + 2 * GAP);
  assert.equal(sheet.image.height, 2 + LABEL_HEIGHT + 2 * GAP);
  assert.deepEqual(pixel(sheet.image, GAP, GAP), [200, 0, 0, 255]);
  assert.deepEqual(pixel(sheet.image, GAP + 1, GAP + 1), [10, 20, 30, 255]);
});

test("contactSheet reads left to right, top to bottom", () => {
  const sheet = contactSheet(
    tiles(9, 1920, 1080, (frame) => [frame * 20, 0, 0]),
    1024
  );
  assert.equal(sheet.columns, 3);
  assert.equal(sheet.rows, 3);
  const layout = sheetLayout(9, 1920, 1080, 1024);
  for (let index = 0; index < 9; index++) {
    const x = GAP + (index % 3) * (layout.tileWidth + GAP) + Math.floor(layout.tileWidth / 2);
    const y =
      GAP +
      Math.floor(index / 3) * (layout.tileHeight + LABEL_HEIGHT + GAP) +
      Math.floor(layout.tileHeight / 2);
    assert.deepEqual(pixel(sheet.image, x, y), [index * 20, 0, 0, 255], "tile " + index);
  }
});

test("contactSheet labels each tile under the picture, not over it", () => {
  const sheet = contactSheet(
    tiles(9, 1920, 1080, () => [255, 0, 0]),
    1024
  );
  const layout = sheetLayout(9, 1920, 1080, 1024);
  // The tile itself stays pure red: no label ink over the picture.
  assert.equal(countColor(sheet.image, GAP, GAP, layout.tileWidth, layout.tileHeight, INK), 0);
  // The strip under the first tile carries the frame number in light grey.
  const stripY = GAP + layout.tileHeight;
  assert.ok(
    countColor(sheet.image, GAP, stripY, layout.tileWidth, LABEL_HEIGHT, INK) > 0,
    "label pixels present under the tile"
  );
  // Frame 0 and frame 1 labels differ (different digits).
  const labelOf = (index: number) => {
    const x = GAP + (index % 3) * (layout.tileWidth + GAP);
    const y = GAP + Math.floor(index / 3) * (layout.tileHeight + LABEL_HEIGHT + GAP);
    const bytes: number[] = [];
    for (let row = y + layout.tileHeight; row < y + layout.tileHeight + LABEL_HEIGHT; row++)
      for (let column = x; column < x + layout.tileWidth; column++)
        bytes.push(...pixel(sheet.image, column, row));
    return bytes.join(",");
  };
  assert.notEqual(labelOf(0), labelOf(1));
  // The background between tiles is the dark neutral, not white.
  assert.deepEqual(pixel(sheet.image, 0, 0), [0x1b, 0x1b, 0x1b, 255]);
});

test("contactSheet with one tile is that tile plus its label", () => {
  const sheet = contactSheet([{ frame: 42, image: solid(1920, 1080, [0, 0, 255]) }], 1024);
  assert.equal(sheet.columns, 1);
  assert.equal(sheet.rows, 1);
  assert.equal(sheet.image.width, 1024);
  const layout = sheetLayout(1, 1920, 1080, 1024);
  assert.equal(sheet.image.height, layout.tileHeight + LABEL_HEIGHT + 2 * GAP);
  assert.ok(
    countColor(sheet.image, GAP, GAP + layout.tileHeight, layout.tileWidth, LABEL_HEIGHT, INK) > 0,
    "the single tile is labelled"
  );
});
