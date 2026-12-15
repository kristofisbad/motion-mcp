// Copied from figma-to-ae packages/visual-diff (commit 78961c3, same author).
// Strict PNG decode with CRC/size limits, RGBA encode and alpha-aware comparison.
import { deflateSync, inflateSync } from "node:zlib";

export interface PngImage {
  width: number;
  height: number;
  pixels: Uint8Array;
}

export interface VisualDiffThresholds {
  changedPixelDelta: number;
  maximumChangedPixelRatio: number;
  maximumMeanAbsoluteError: number;
  /** Maximum per-pixel alpha delta, in 8-bit channel values. */
  alphaChangedPixelDelta?: number;
  /** Maximum fraction of pixels whose alpha delta exceeds alphaChangedPixelDelta. */
  maximumChangedAlphaPixelRatio?: number;
  /** Maximum mean absolute alpha error, normalized to 0..1. */
  maximumMeanAlphaAbsoluteError?: number;
}

export interface VisualDiffReport {
  passed: boolean;
  referenceSize: { width: number; height: number };
  actualSize: { width: number; height: number };
  comparedRegion: { x: number; y: number; width: number; height: number };
  meanAbsoluteError: number;
  rootMeanSquareError: number;
  maximumChannelDelta: number;
  changedPixelCount: number;
  changedPixelRatio: number;
  meanAlphaAbsoluteError: number;
  maximumAlphaDelta: number;
  alphaChangedPixelCount: number;
  alphaChangedPixelRatio: number;
  thresholds: VisualDiffThresholds;
}

/** Bounds are intentionally independent of the asset-transfer limit: this is a decoder guard. */
export const MAX_PNG_INPUT_BYTES = 64 * 1024 * 1024;
export const MAX_PNG_DIMENSION = 32768;
export const MAX_PNG_PIXELS = 16 * 1024 * 1024;
export const MAX_PNG_DECOMPRESSED_BYTES = 128 * 1024 * 1024;

export interface VisualDiffOrigin {
  x: number;
  y: number;
}

export const SMOKE_VISUAL_THRESHOLDS: VisualDiffThresholds = {
  changedPixelDelta: 8,
  maximumChangedPixelRatio: 0.03,
  maximumMeanAbsoluteError: 0.01,
  alphaChangedPixelDelta: 8,
  maximumChangedAlphaPixelRatio: 0.03,
  maximumMeanAlphaAbsoluteError: 0.01
};

function readUInt16(data: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > data.length) throw new Error("Truncated PNG integer");
  return (data[offset] ?? 0) * 256 + (data[offset + 1] ?? 0);
}

function readUInt32(data: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > data.length) throw new Error("Truncated PNG integer");
  return (
    (data[offset] ?? 0) * 0x1000000 +
    ((data[offset + 1] ?? 0) << 16) +
    ((data[offset + 2] ?? 0) << 8) +
    (data[offset + 3] ?? 0)
  );
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Range(data: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let index = start; index < end; index += 1)
    crc = (CRC_TABLE[(crc ^ (data[index] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunkName(data: Uint8Array, offset: number): string {
  return String.fromCharCode(
    data[offset] ?? 0,
    data[offset + 1] ?? 0,
    data[offset + 2] ?? 0,
    data[offset + 3] ?? 0
  );
}

function paeth(left: number, above: number, upperLeft: number): number {
  const estimate = left + above - upperLeft;
  const leftDistance = Math.abs(estimate - left);
  const aboveDistance = Math.abs(estimate - above);
  const upperLeftDistance = Math.abs(estimate - upperLeft);
  if (leftDistance <= aboveDistance && leftDistance <= upperLeftDistance) return left;
  if (aboveDistance <= upperLeftDistance) return above;
  return upperLeft;
}

function channelsForColorType(colorType: number): number {
  if (colorType === 0 || colorType === 3) return 1;
  if (colorType === 2) return 3;
  if (colorType === 4) return 2;
  if (colorType === 6) return 4;
  throw new Error("Unsupported PNG color type: " + colorType);
}

export function decodePng(data: Uint8Array): PngImage {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (data.length < signature.length || signature.some((value, index) => data[index] !== value))
    throw new Error("Input is not a PNG file");
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let interlace = -1;
  let palette: Uint8Array | undefined;
  let transparency: Uint8Array | undefined;
  const imageParts: Uint8Array[] = [];
  let sawHeader = false;
  let sawEnd = false;
  let offset = 8;
  if (data.byteLength > MAX_PNG_INPUT_BYTES)
    throw new Error("PNG input exceeds the visual comparison limit");
  while (offset + 12 <= data.length) {
    const length = readUInt32(data, offset);
    const type = chunkName(data, offset + 4);
    const start = offset + 8;
    if (length > data.length - offset - 12) throw new Error("Truncated PNG chunk: " + type);
    const end = start + length;
    const contents = data.slice(start, end);
    const expectedCrc = readUInt32(data, end);
    if (crc32Range(data, offset + 4, end) !== expectedCrc)
      throw new Error("PNG chunk checksum is invalid: " + type);
    if (type === "IHDR") {
      if (offset !== 8 || sawHeader || length !== 13) throw new Error("Invalid PNG header");
      sawHeader = true;
      width = readUInt32(contents, 0);
      height = readUInt32(contents, 4);
      bitDepth = contents[8] ?? 0;
      colorType = contents[9] ?? -1;
      if ((contents[10] ?? -1) !== 0 || (contents[11] ?? -1) !== 0)
        throw new Error("Unsupported PNG compression or filter method");
      interlace = contents[12] ?? -1;
    } else if (!sawHeader) throw new Error("PNG image data precedes its header");
    if (type === "PLTE") {
      if (
        palette !== undefined ||
        contents.length === 0 ||
        contents.length % 3 !== 0 ||
        contents.length > 768
      )
        throw new Error("Invalid PNG palette");
      palette = contents;
    } else if (type === "tRNS") {
      if (transparency !== undefined) throw new Error("PNG contains multiple transparency chunks");
      transparency = contents;
    } else if (type === "IDAT") imageParts.push(contents);
    else if (type === "IEND") {
      if (length !== 0) throw new Error("Invalid PNG end chunk");
      sawEnd = true;
      offset = end + 4;
      break;
    }
    offset = end + 4;
  }
  if (
    !sawHeader ||
    !sawEnd ||
    offset !== data.length ||
    width <= 0 ||
    height <= 0 ||
    imageParts.length === 0
  )
    throw new Error("PNG is missing its header, image data, or end marker");
  if (width > MAX_PNG_DIMENSION || height > MAX_PNG_DIMENSION || width * height > MAX_PNG_PIXELS)
    throw new Error("PNG dimensions exceed the visual comparison limit");
  // AE writes 16-bit PNGs from 16/32 bpc projects. Decode them exactly and
  // reduce each sample to 8 bits (rounded) so the unchanged 8-bit thresholds apply.
  if (bitDepth !== 8 && !(bitDepth === 16 && colorType !== 3))
    throw new Error("Only 8-bit or 16-bit non-indexed PNG files are supported");
  if (interlace !== 0) throw new Error("Interlaced PNG files are not supported");
  const channels = channelsForColorType(colorType);
  if (colorType === 3 && palette === undefined)
    throw new Error("Indexed PNG is missing its palette");
  if (transparency !== undefined) {
    if (
      (colorType === 0 && transparency.length !== 2) ||
      (colorType === 2 && transparency.length !== 6) ||
      (colorType === 3 && (transparency.length < 1 || transparency.length > 256)) ||
      (colorType !== 0 && colorType !== 2 && colorType !== 3)
    )
      throw new Error("Invalid PNG transparency chunk");
  }
  const bytesPerSample = bitDepth / 8;
  const bytesPerPixel = channels * bytesPerSample;
  const rowLength = width * bytesPerPixel;
  const expectedScanlineBytes = (rowLength + 1) * height;
  const outputBytes = width * height * 4;
  if (
    !Number.isSafeInteger(expectedScanlineBytes) ||
    !Number.isSafeInteger(outputBytes) ||
    expectedScanlineBytes > MAX_PNG_DECOMPRESSED_BYTES ||
    outputBytes > MAX_PNG_DECOMPRESSED_BYTES
  )
    throw new Error("PNG decompressed data exceeds the visual comparison limit");
  const inflated = inflateSync(Buffer.concat(imageParts.map((part) => Buffer.from(part))), {
    maxOutputLength: expectedScanlineBytes
  });
  if (inflated.length !== expectedScanlineBytes)
    throw new Error("PNG scanline length does not match its dimensions");
  const unfiltered = new Uint8Array(rowLength * height);
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[y * (rowLength + 1)] ?? -1;
    const sourceStart = y * (rowLength + 1) + 1;
    const targetStart = y * rowLength;
    for (let x = 0; x < rowLength; x += 1) {
      const encoded = inflated[sourceStart + x] ?? 0;
      const left = x >= bytesPerPixel ? (unfiltered[targetStart + x - bytesPerPixel] ?? 0) : 0;
      const above = y > 0 ? (unfiltered[targetStart + x - rowLength] ?? 0) : 0;
      const upperLeft =
        y > 0 && x >= bytesPerPixel
          ? (unfiltered[targetStart + x - rowLength - bytesPerPixel] ?? 0)
          : 0;
      let value: number;
      if (filter === 0) value = encoded;
      else if (filter === 1) value = encoded + left;
      else if (filter === 2) value = encoded + above;
      else if (filter === 3) value = encoded + Math.floor((left + above) / 2);
      else if (filter === 4) value = encoded + paeth(left, above, upperLeft);
      else throw new Error("Unsupported PNG scanline filter: " + filter);
      unfiltered[targetStart + x] = value & 255;
    }
  }
  const pixels = new Uint8Array(outputBytes);
  const transparentGray =
    colorType === 0 && transparency !== undefined ? readUInt16(transparency, 0) : -1;
  const transparentRed =
    colorType === 2 && transparency !== undefined ? readUInt16(transparency, 0) : -1;
  const transparentGreen =
    colorType === 2 && transparency !== undefined ? readUInt16(transparency, 2) : -1;
  const transparentBlue =
    colorType === 2 && transparency !== undefined ? readUInt16(transparency, 4) : -1;
  // Raw sample value (8- or 16-bit) for transparency keys; to8 reduces it for output.
  const raw = (pixel: number, channel: number) =>
    bytesPerSample === 1
      ? (unfiltered[pixel * bytesPerPixel + channel] ?? 0)
      : readUInt16(unfiltered, pixel * bytesPerPixel + channel * 2);
  const to8 = (value: number) => (bytesPerSample === 1 ? value : Math.round(value / 257));
  for (let index = 0; index < width * height; index += 1) {
    const source = index * channels;
    const target = index * 4;
    if (colorType === 0) {
      const gray = raw(index, 0);
      pixels[target] = to8(gray);
      pixels[target + 1] = to8(gray);
      pixels[target + 2] = to8(gray);
      pixels[target + 3] = gray === transparentGray ? 0 : 255;
    } else if (colorType === 2) {
      const red = raw(index, 0);
      const green = raw(index, 1);
      const blue = raw(index, 2);
      pixels[target] = to8(red);
      pixels[target + 1] = to8(green);
      pixels[target + 2] = to8(blue);
      pixels[target + 3] =
        red === transparentRed && green === transparentGreen && blue === transparentBlue ? 0 : 255;
    } else if (colorType === 3) {
      const paletteIndex = unfiltered[source] ?? 0;
      const paletteOffset = paletteIndex * 3;
      if (palette === undefined || paletteOffset + 2 >= palette.length)
        throw new Error("Indexed PNG refers to a missing palette color");
      pixels[target] = palette[paletteOffset] ?? 0;
      pixels[target + 1] = palette[paletteOffset + 1] ?? 0;
      pixels[target + 2] = palette[paletteOffset + 2] ?? 0;
      pixels[target + 3] = transparency?.[paletteIndex] ?? 255;
    } else if (colorType === 4) {
      const gray = to8(raw(index, 0));
      pixels[target] = gray;
      pixels[target + 1] = gray;
      pixels[target + 2] = gray;
      pixels[target + 3] = to8(raw(index, 1));
    } else {
      pixels[target] = to8(raw(index, 0));
      pixels[target + 1] = to8(raw(index, 1));
      pixels[target + 2] = to8(raw(index, 2));
      pixels[target + 3] = to8(raw(index, 3));
    }
  }
  return { width, height, pixels };
}

function compositeOnBlack(channel: number, alpha: number): number {
  return Math.round((channel * alpha) / 255);
}

type ResolvedVisualDiffThresholds = Required<VisualDiffThresholds>;

function resolveThresholds(thresholds: VisualDiffThresholds): ResolvedVisualDiffThresholds {
  const resolved = {
    changedPixelDelta: thresholds.changedPixelDelta,
    maximumChangedPixelRatio: thresholds.maximumChangedPixelRatio,
    maximumMeanAbsoluteError: thresholds.maximumMeanAbsoluteError,
    alphaChangedPixelDelta: thresholds.alphaChangedPixelDelta ?? thresholds.changedPixelDelta,
    maximumChangedAlphaPixelRatio:
      thresholds.maximumChangedAlphaPixelRatio ?? thresholds.maximumChangedPixelRatio,
    maximumMeanAlphaAbsoluteError:
      thresholds.maximumMeanAlphaAbsoluteError ?? thresholds.maximumMeanAbsoluteError
  };
  if (
    !Number.isFinite(resolved.changedPixelDelta) ||
    resolved.changedPixelDelta < 0 ||
    resolved.changedPixelDelta > 255 ||
    !Number.isFinite(resolved.alphaChangedPixelDelta) ||
    resolved.alphaChangedPixelDelta < 0 ||
    resolved.alphaChangedPixelDelta > 255 ||
    !Number.isFinite(resolved.maximumChangedPixelRatio) ||
    resolved.maximumChangedPixelRatio < 0 ||
    resolved.maximumChangedPixelRatio > 1 ||
    !Number.isFinite(resolved.maximumChangedAlphaPixelRatio) ||
    resolved.maximumChangedAlphaPixelRatio < 0 ||
    resolved.maximumChangedAlphaPixelRatio > 1 ||
    !Number.isFinite(resolved.maximumMeanAbsoluteError) ||
    resolved.maximumMeanAbsoluteError < 0 ||
    resolved.maximumMeanAbsoluteError > 1 ||
    !Number.isFinite(resolved.maximumMeanAlphaAbsoluteError) ||
    resolved.maximumMeanAlphaAbsoluteError < 0 ||
    resolved.maximumMeanAlphaAbsoluteError > 1
  )
    throw new Error("Visual diff thresholds must be finite values within their documented ranges");
  return resolved;
}

export function compareImages(
  reference: PngImage,
  actual: PngImage,
  thresholds: VisualDiffThresholds = SMOKE_VISUAL_THRESHOLDS,
  actualOrigin: VisualDiffOrigin = { x: 0, y: 0 }
): VisualDiffReport {
  if (
    reference.width <= 0 ||
    reference.height <= 0 ||
    !Number.isInteger(reference.width) ||
    !Number.isInteger(reference.height)
  )
    throw new Error("Reference image dimensions must be positive integers");
  if (
    !Number.isInteger(actual.width) ||
    !Number.isInteger(actual.height) ||
    actual.width <= 0 ||
    actual.height <= 0
  )
    throw new Error("Actual image dimensions must be positive integers");
  if (reference.pixels.length !== reference.width * reference.height * 4)
    throw new Error("Reference RGBA buffer length is invalid");
  if (actual.pixels.length !== actual.width * actual.height * 4)
    throw new Error("Actual RGBA buffer length is invalid");
  if (
    !Number.isInteger(actualOrigin.x) ||
    !Number.isInteger(actualOrigin.y) ||
    actualOrigin.x < 0 ||
    actualOrigin.y < 0
  )
    throw new Error("AE comparison origin must use non-negative integer pixels");
  if (
    actual.width < actualOrigin.x + reference.width ||
    actual.height < actualOrigin.y + reference.height
  )
    throw new Error("AE render does not contain the requested Figma-sized comparison region");
  const resolved = resolveThresholds(thresholds);
  let absoluteTotal = 0;
  let squaredTotal = 0;
  let alphaAbsoluteTotal = 0;
  let maximumChannelDelta = 0;
  let maximumAlphaDelta = 0;
  let changedPixelCount = 0;
  let alphaChangedPixelCount = 0;
  const pixelCount = reference.width * reference.height;
  for (let y = 0; y < reference.height; y += 1) {
    for (let x = 0; x < reference.width; x += 1) {
      const referenceIndex = (y * reference.width + x) * 4;
      const actualIndex = ((y + actualOrigin.y) * actual.width + x + actualOrigin.x) * 4;
      const referenceAlpha = reference.pixels[referenceIndex + 3] ?? 255;
      const actualAlpha = actual.pixels[actualIndex + 3] ?? 255;
      const alphaDelta = Math.abs(referenceAlpha - actualAlpha);
      let pixelMaximum = 0;
      alphaAbsoluteTotal += alphaDelta;
      if (alphaDelta > maximumAlphaDelta) maximumAlphaDelta = alphaDelta;
      if (alphaDelta > resolved.alphaChangedPixelDelta) alphaChangedPixelCount += 1;
      for (let channel = 0; channel < 3; channel += 1) {
        const referenceValue = compositeOnBlack(
          reference.pixels[referenceIndex + channel] ?? 0,
          referenceAlpha
        );
        const actualValue = compositeOnBlack(
          actual.pixels[actualIndex + channel] ?? 0,
          actualAlpha
        );
        const delta = Math.abs(referenceValue - actualValue);
        absoluteTotal += delta;
        squaredTotal += delta * delta;
        if (delta > pixelMaximum) pixelMaximum = delta;
        if (delta > maximumChannelDelta) maximumChannelDelta = delta;
      }
      if (pixelMaximum > resolved.changedPixelDelta) changedPixelCount += 1;
    }
  }
  const channelCount = pixelCount * 3;
  const meanAbsoluteError = absoluteTotal / channelCount / 255;
  const rootMeanSquareError = Math.sqrt(squaredTotal / channelCount) / 255;
  const changedPixelRatio = changedPixelCount / pixelCount;
  const meanAlphaAbsoluteError = alphaAbsoluteTotal / pixelCount / 255;
  const alphaChangedPixelRatio = alphaChangedPixelCount / pixelCount;
  return {
    passed:
      meanAbsoluteError <= resolved.maximumMeanAbsoluteError &&
      changedPixelRatio <= resolved.maximumChangedPixelRatio &&
      meanAlphaAbsoluteError <= resolved.maximumMeanAlphaAbsoluteError &&
      alphaChangedPixelRatio <= resolved.maximumChangedAlphaPixelRatio,
    referenceSize: { width: reference.width, height: reference.height },
    actualSize: { width: actual.width, height: actual.height },
    comparedRegion: {
      x: actualOrigin.x,
      y: actualOrigin.y,
      width: reference.width,
      height: reference.height
    },
    meanAbsoluteError,
    rootMeanSquareError,
    maximumChannelDelta,
    changedPixelCount,
    changedPixelRatio,
    meanAlphaAbsoluteError,
    maximumAlphaDelta,
    alphaChangedPixelCount,
    alphaChangedPixelRatio,
    thresholds: resolved
  };
}

export function comparePngBuffers(
  reference: Uint8Array,
  actual: Uint8Array,
  thresholds: VisualDiffThresholds = SMOKE_VISUAL_THRESHOLDS,
  actualOrigin: VisualDiffOrigin = { x: 0, y: 0 }
): VisualDiffReport {
  return compareImages(decodePng(reference), decodePng(actual), thresholds, actualOrigin);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index += 1) chunk[4 + index] = type.charCodeAt(index);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32Range(chunk, 4, 8 + data.length));
  return chunk;
}

export const IDAT_CHUNK_BYTES = 8192;
/** Encodes 8-bit RGBA pixels as a PNG (frames returned to the AI and reports). */
export function encodePng(image: PngImage): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, image.width);
  view.setUint32(4, image.height);
  header.set([8, 6, 0, 0, 0], 8);
  const stride = image.width * 4;
  const raw = new Uint8Array((stride + 1) * image.height);
  for (let y = 0; y < image.height; y += 1)
    raw.set(image.pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  // One IDAT per IDAT_CHUNK_BYTES, as libpng writes them: strict readers (and
  // image pipelines behind MCP clients) reject a single IDAT beyond ~100 KB with
  // "IDAT chunk too big", which hit every frame whose PNG outgrew that size.
  const compressed = deflateSync(raw);
  const idat: Uint8Array[] = [];
  for (let start = 0; start < compressed.length; start += IDAT_CHUNK_BYTES)
    idat.push(pngChunk("IDAT", compressed.subarray(start, start + IDAT_CHUNK_BYTES)));
  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    ...idat,
    pngChunk("IEND", new Uint8Array(0))
  ];
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/**
 * AE's saveFrameToPng writes premultiplied color (a white pixel at 7%
 * opacity is saved as 18,18,18,19). Convert it to the straight alpha that PNG
 * and Figma's exports use before comparing.
 */
export function unpremultiplyImage(image: PngImage): PngImage {
  const pixels = new Uint8Array(image.pixels.length);
  for (let index = 0; index < image.pixels.length; index += 4) {
    const alpha = image.pixels[index + 3] ?? 0;
    for (let channel = 0; channel < 3; channel += 1)
      pixels[index + channel] =
        alpha === 0
          ? 0
          : Math.min(255, Math.round(((image.pixels[index + channel] ?? 0) * 255) / alpha));
    pixels[index + 3] = alpha;
  }
  return { width: image.width, height: image.height, pixels };
}

/**
 * A review image for a failed comparison: the Figma reference, the AE render
 * and a heatmap (dimmed reference; red where the composited colors differ,
 * blue where only alpha differs), side by side over black.
 */
export function diffHeatmap(
  reference: PngImage,
  actual: PngImage,
  changedPixelDelta = SMOKE_VISUAL_THRESHOLDS.changedPixelDelta
): PngImage {
  const width = reference.width,
    height = reference.height;
  const out = new Uint8Array(width * 3 * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const referenceAlpha = reference.pixels[index + 3] ?? 255;
      const inActual = x < actual.width && y < actual.height;
      const actualIndex = (y * actual.width + x) * 4;
      const actualAlpha = inActual ? (actual.pixels[actualIndex + 3] ?? 255) : 0;
      let delta = 0;
      const referenceRgb: number[] = [],
        actualRgb: number[] = [];
      for (let channel = 0; channel < 3; channel += 1) {
        referenceRgb.push(compositeOnBlack(reference.pixels[index + channel] ?? 0, referenceAlpha));
        actualRgb.push(
          inActual ? compositeOnBlack(actual.pixels[actualIndex + channel] ?? 0, actualAlpha) : 0
        );
        delta = Math.max(delta, Math.abs((referenceRgb[channel] ?? 0) - (actualRgb[channel] ?? 0)));
      }
      const alphaDelta = Math.abs(referenceAlpha - actualAlpha);
      const row = y * width * 3;
      const put = (column: number, rgb: number[]) => {
        const at = (row + column) * 4;
        out[at] = rgb[0] ?? 0;
        out[at + 1] = rgb[1] ?? 0;
        out[at + 2] = rgb[2] ?? 0;
        out[at + 3] = 255;
      };
      put(x, referenceRgb);
      put(width + x, actualRgb);
      const gray = Math.round(
        (((referenceRgb[0] ?? 0) + (referenceRgb[1] ?? 0) + (referenceRgb[2] ?? 0)) / 3) * 0.35
      );
      if (delta > changedPixelDelta) put(width * 2 + x, [Math.min(255, 96 + delta), gray, gray]);
      else if (alphaDelta > changedPixelDelta)
        put(width * 2 + x, [gray, gray, Math.min(255, 96 + alphaDelta)]);
      else put(width * 2 + x, [gray, gray, gray]);
    }
  }
  return { width: width * 3, height, pixels: out };
}
