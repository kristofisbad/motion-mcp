import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import {
  IDAT_CHUNK_BYTES,
  decodePng,
  encodePng,
  prepareFrame,
  type PngImage
} from "@motion-mcp/visual";

// Regression: a frame PNG above ~100 KB was returned as one huge IDAT chunk and
// strict image readers refused it ("IDAT chunk too big"). The encoder now splits
// the compressed stream; the decoder reads any chunking.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function header(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return chunk("IHDR", ihdr);
}
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function idatSizes(png: Uint8Array): number[] {
  const buffer = Buffer.from(png);
  const sizes: number[] = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    assert.equal(
      buffer.readUInt32BE(offset + 8 + length),
      crc(buffer.subarray(offset + 4, offset + 8 + length)),
      "chunk checksum"
    );
    if (type === "IDAT") sizes.push(length);
    offset += 12 + length;
  }
  assert.equal(offset, buffer.length);
  return sizes;
}
// Deterministic noise: incompressible enough to give a multi-MB PNG.
function noise(width: number, height: number): PngImage {
  const pixels = new Uint8Array(width * height * 4);
  let seed = 12345;
  for (let index = 0; index < pixels.length; index++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[index] = index % 4 === 3 ? 255 : seed >>> 24;
  }
  return { width, height, pixels };
}
function rawScanlines(image: PngImage): Buffer {
  const stride = image.width * 4;
  const raw = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y++)
    raw.set(image.pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  return raw;
}

test("encodePng splits a multi-MB frame into small IDAT chunks that round-trip", () => {
  const image = noise(1024, 768);
  const png = encodePng(image);
  assert.ok(png.length > 2_000_000, "a multi-MB PNG");
  const sizes = idatSizes(png);
  assert.ok(sizes.length > 100);
  assert.ok(sizes.every((size) => size <= IDAT_CHUNK_BYTES));
  const decoded = decodePng(png);
  assert.equal(decoded.width, 1024);
  assert.deepEqual(decoded.pixels, image.pixels);
});

test("prepareFrame output stays under the chunk bound for a large source", () => {
  const source = encodePng(noise(1024, 768));
  const frame = prepareFrame(source, 512);
  assert.equal(frame.width, 512);
  assert.ok(frame.png.length > 100_000, "above the size that used to fail");
  assert.ok(idatSizes(frame.png).every((size) => size <= IDAT_CHUNK_BYTES));
});

test("the decoder reads one large IDAT and unevenly split IDATs", () => {
  const image = noise(640, 480);
  const compressed = deflateSync(rawScanlines(image));
  assert.ok(compressed.length > 1_000_000);
  const single = Buffer.concat([
    SIGNATURE,
    header(640, 480),
    chunk("IDAT", compressed),
    chunk("IEND", new Uint8Array(0))
  ]);
  assert.deepEqual(decodePng(single).pixels, image.pixels);
  const parts: Buffer[] = [];
  const cuts = [1, 5000, 70_000, 400_000];
  let start = 0;
  for (const cut of [...cuts, compressed.length]) {
    parts.push(chunk("IDAT", compressed.subarray(start, cut)));
    start = cut;
  }
  const split = Buffer.concat([
    SIGNATURE,
    header(640, 480),
    ...parts,
    chunk("IEND", new Uint8Array(0))
  ]);
  assert.deepEqual(decodePng(split).pixels, image.pixels);
});

test("the decoder refuses an oversized header before allocating", () => {
  const huge = Buffer.concat([
    SIGNATURE,
    header(20000, 20000),
    chunk("IDAT", deflateSync(Buffer.alloc(64))),
    chunk("IEND", new Uint8Array(0))
  ]);
  assert.throws(() => decodePng(huge), /exceed/);
});
