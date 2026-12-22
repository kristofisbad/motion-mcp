import { resize } from "./frame";
import type { PngImage } from "./png";

// Contact sheet: several frames of one comp tiled into a single PNG, each
// labelled with its frame number, so motion is judged with one image.
const GAP = 4;
const BACKGROUND: [number, number, number] = [0x1b, 0x1b, 0x1b];
const LABEL_INK: [number, number, number] = [200, 200, 200];
// Built-in 3x5 digit font, scaled 2x so labels stay legible at 1024 px.
const DIGIT_ROWS = [
  "111101101101111",
  "010110010010111",
  "111001111100111",
  "111001111001111",
  "101101111001001",
  "111100111001111",
  "111100111101111",
  "111001001010010",
  "111101111101111",
  "111101111001111"
] as const;
const MINUS = "000000111000000";
const POINT = "000000000000010";
const DIGIT_SCALE = 2;
const GLYPH_WIDTH = 3 * DIGIT_SCALE;
const GLYPH_HEIGHT = 5 * DIGIT_SCALE;
const DIGIT_ADVANCE = GLYPH_WIDTH + DIGIT_SCALE;
const LABEL_HEIGHT = GLYPH_HEIGHT + 2 * DIGIT_SCALE;

export interface SheetLayout {
  columns: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  width: number;
  height: number;
}

// The column count that gives the largest tiles for the source aspect inside
// maxSize x maxSize (smallest column count wins ties); tiles never upscale.
export function sheetLayout(
  count: number,
  sourceWidth: number,
  sourceHeight: number,
  maxSize: number
): SheetLayout {
  let best:
    | { columns: number; rows: number; tileWidth: number; tileHeight: number; area: number }
    | undefined;
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const cellWidth = Math.floor((maxSize - (columns + 1) * GAP) / columns);
    const cellHeight = Math.floor((maxSize - (rows + 1) * GAP) / rows) - LABEL_HEIGHT;
    if (cellWidth < 1 || cellHeight < 1) continue;
    const scale = Math.min(cellWidth / sourceWidth, cellHeight / sourceHeight, 1);
    // Round, then cap at the cell: source * (cell / source) can land a hair
    // below the cell in floating point and floor would lose a pixel.
    const tileWidth = Math.max(1, Math.min(cellWidth, Math.round(sourceWidth * scale)));
    const tileHeight = Math.max(1, Math.min(cellHeight, Math.round(sourceHeight * scale)));
    const area = tileWidth * tileHeight;
    if (best === undefined || area > best.area)
      best = { columns, rows, tileWidth, tileHeight, area };
  }
  if (best === undefined) throw new Error("maxSize is too small for the tile count.");
  const width = best.columns * best.tileWidth + (best.columns + 1) * GAP;
  const height = best.rows * (best.tileHeight + LABEL_HEIGHT) + (best.rows + 1) * GAP;
  return {
    columns: best.columns,
    rows: best.rows,
    tileWidth: best.tileWidth,
    tileHeight: best.tileHeight,
    width,
    height
  };
}

export function fill(
  pixels: Uint8Array,
  width: number,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: [number, number, number]
): void {
  for (let row = y; row < y + h; row++)
    for (let column = x; column < x + w; column++) {
      const offset = (row * width + column) * 4;
      pixels[offset] = rgb[0];
      pixels[offset + 1] = rgb[1];
      pixels[offset + 2] = rgb[2];
      pixels[offset + 3] = 255;
    }
}

// The frame number under a tile, centred, in the built-in digit font.
function drawLabel(
  pixels: Uint8Array,
  sheetWidth: number,
  frame: number,
  x: number,
  y: number,
  tileWidth: number
): void {
  const text = String(frame);
  drawNumber(
    pixels,
    sheetWidth,
    text,
    x + Math.floor((tileWidth - numberWidth(text)) / 2),
    y + DIGIT_SCALE,
    LABEL_INK
  );
}

export const NUMBER_HEIGHT = GLYPH_HEIGHT;
export function numberWidth(text: string): number {
  return text.length * DIGIT_ADVANCE - DIGIT_SCALE;
}
// Digits, minus and point only; the caller keeps the text inside the image.
export function drawNumber(
  pixels: Uint8Array,
  sheetWidth: number,
  text: string,
  startX: number,
  startY: number,
  ink: [number, number, number]
): void {
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    const rows =
      character === "-" ? MINUS : character === "." ? POINT : DIGIT_ROWS[Number(character)]!;
    for (let row = 0; row < 5; row++)
      for (let column = 0; column < 3; column++)
        if (rows[row * 3 + column] === "1")
          fill(
            pixels,
            sheetWidth,
            startX + index * DIGIT_ADVANCE + column * DIGIT_SCALE,
            startY + row * DIGIT_SCALE,
            DIGIT_SCALE,
            DIGIT_SCALE,
            ink
          );
  }
}

export function contactSheet(
  tiles: { frame: number; image: PngImage }[],
  maxSize: number
): { image: PngImage; columns: number; rows: number } {
  if (tiles.length === 0) throw new Error("contactSheet needs at least one tile.");
  const first = tiles[0]!.image;
  const layout = sheetLayout(tiles.length, first.width, first.height, maxSize);
  const { columns, tileWidth, tileHeight, width, height } = layout;
  const pixels = new Uint8Array(width * height * 4);
  fill(pixels, width, 0, 0, width, height, BACKGROUND);
  tiles.forEach((tile, index) => {
    const cellX = GAP + (index % columns) * (tileWidth + GAP);
    const cellY = GAP + Math.floor(index / columns) * (tileHeight + LABEL_HEIGHT + GAP);
    // Never upscale: a tile smaller than its cell is centred at its own size.
    const targetWidth = Math.min(tileWidth, tile.image.width);
    const targetHeight = Math.min(tileHeight, tile.image.height);
    const image = resize(tile.image, targetWidth, targetHeight);
    const x = cellX + Math.floor((tileWidth - targetWidth) / 2);
    const y = cellY + Math.floor((tileHeight - targetHeight) / 2);
    for (let row = 0; row < targetHeight; row++)
      pixels.set(
        image.pixels.subarray(row * targetWidth * 4, (row + 1) * targetWidth * 4),
        ((y + row) * width + x) * 4
      );
    drawLabel(pixels, width, tile.frame, cellX, cellY + tileHeight, tileWidth);
  });
  return { image: { width, height, pixels }, columns, rows: layout.rows };
}
