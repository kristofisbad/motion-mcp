import assert from "node:assert/strict";
import { test } from "node:test";
import { encode as encodeJpeg } from "jpeg-js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readReference } from "@motion-mcp/core";
import {
  compareFrames,
  decodeImage,
  decodePng,
  encodePng,
  type PngImage
} from "@motion-mcp/visual";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";

function solid(width: number, height: number, rgba: number[]): PngImage {
  const pixels = new Uint8Array(width * height * 4);
  for (let index = 0; index < pixels.length; index += 4) pixels.set(rgba, index);
  return { width, height, pixels };
}
function paint(image: PngImage, x: number, y: number, size: number, rgba: number[]): PngImage {
  const pixels = new Uint8Array(image.pixels);
  for (let row = y; row < y + size; row++)
    for (let column = x; column < x + size; column++)
      pixels.set(rgba, (row * image.width + column) * 4);
  return { ...image, pixels };
}
const BLUE = [20, 40, 160, 255];

test("decodeImage reads PNG and JPEG by signature and refuses other files", () => {
  const png = decodeImage(encodePng(solid(8, 4, BLUE)));
  assert.deepEqual([png.width, png.height, ...png.pixels.slice(0, 4)], [8, 4, ...BLUE]);
  const jpeg = decodeImage(
    encodeJpeg({ width: 16, height: 8, data: solid(16, 8, BLUE).pixels }, 95).data
  );
  assert.deepEqual([jpeg.width, jpeg.height], [16, 8]);
  assert.ok(Math.abs(jpeg.pixels[2]! - 160) <= 4 && jpeg.pixels[3] === 255);
  assert.throws(() => decodeImage(new TextEncoder().encode("GIF89a")), /not a PNG or JPEG/);
});

test("identical frames score 100 with no regions; a missing square is located in comp pixels", () => {
  const render = solid(64, 36, BLUE);
  const same = compareFrames(render, render, [0, 0, 0], 30);
  assert.equal(same.similarity, 100);
  assert.deepEqual(same.regions, []);
  assert.equal(same.aspectMismatch, false);
  assert.deepEqual([same.review.width, same.review.height], [192, 36]);
  // A white square at (20,8)-(32,20) in the reference only; scale 30 → comp 1920x1080.
  const reference = paint(render, 20, 8, 12, [255, 255, 255, 255]);
  const result = compareFrames(reference, render, [0, 0, 0], 30);
  assert.ok(result.similarity < 100 && result.changedPixelRatio > 0.05);
  const region = result.regions[0]!;
  assert.ok(region.x <= 600 && region.x + region.width >= 960, JSON.stringify(region));
  assert.ok(region.y <= 240 && region.y + region.height >= 600, JSON.stringify(region));
  assert.equal(region.renderColor, "#1428A0");
  assert.match(region.kind, /missing|color/);
  // Reversed, the render has detail the reference lacks.
  assert.match(compareFrames(render, reference, [0, 0, 0], 30).regions[0]!.kind, /extra|color/);
});

test("reference transparency shows the comp background and aspect mismatches are flagged", () => {
  const background = [20, 40, 160];
  const render = solid(64, 36, BLUE);
  const transparent = compareFrames(solid(128, 72, [255, 0, 0, 0]), render, background);
  assert.equal(transparent.similarity, 100);
  assert.equal(compareFrames(solid(64, 64, BLUE), render, background).aspectMismatch, true);
});

for (const path of [
  "~/frame.png",
  "frame.png",
  "//server/frame.png",
  "/Users/k/../frame.png",
  "/Users/k/./frame.png",
  "/Users/k/frame.gif",
  "C:\\frame.gif",
  "\\\\server\\frame.png",
  "\\\\remote\\share\\frame.png",
  "\\\\?\\C:\\frame.png",
  "\\\\.\\C:\\frame.png",
  "\\\\wsl.localhost\\Ubuntu\\..\\frame.png",
  "\\\\wsl.localhost\\Ubuntu\\.\\frame.png",
  "\\\\wsl.localhost\\Ubuntu\\frame.gif",
  "\\\\wsl.localhost\\frame.png",
  "\\\\wsl.localhost\\Ubuntu\\home/k\\frame.png",
  "\\\\wsl$\\Ubuntu\\..\\frame.png",
  42
])
  test("readReference refuses the path " + JSON.stringify(path), () => {
    assert.throws(
      () => readReference(path, () => new Uint8Array()),
      (error: { detail?: { code: string } }) => error.detail?.code === "INVALID_VALUE"
    );
  });

test("readReference accepts the two WSL UNC hosts and names them in refusals", () => {
  const bytes = encodePng(solid(4, 4, BLUE));
  for (const path of [
    "\\\\wsl.localhost\\Ubuntu\\home\\k\\frame.png",
    "\\\\wsl$\\Ubuntu\\home\\k\\frame.png",
    "\\\\WSL.LOCALHOST\\Ubuntu-22.04\\home\\k\\frame.jpeg"
  ])
    assert.deepEqual(
      [
        readReference(
          path,
          () => bytes,
          () => bytes.byteLength
        ).width,
        path
      ],
      [4, path]
    );
  assert.throws(
    () => readReference("\\\\server\\frame.png", () => new Uint8Array()),
    (error: { detail?: { code: string; message: string } }) =>
      error.detail?.code === "INVALID_VALUE" && /wsl\.localhost/.test(error.detail.message)
  );
});

test("readReference accepts a macOS POSIX PNG path", () => {
  const bytes = encodePng(solid(4, 4, BLUE));
  const img = readReference(
    "/Users/k/Desktop/frame.png",
    () => bytes,
    () => bytes.byteLength
  );
  assert.deepEqual([img.width, img.height], [4, 4]);
});

test("readReference refuses an oversized file from its size before reading it", () => {
  let reads = 0;
  assert.throws(
    () =>
      readReference(
        "C:\\big.png",
        () => {
          reads++;
          return new Uint8Array();
        },
        () => 50 * 1024 * 1024 + 1
      ),
    (error: { detail?: { code: string; message: string } }) =>
      error.detail?.code === "INVALID_VALUE" && /larger than 50 MB/.test(error.detail.message)
  );
  assert.equal(reads, 0);
});

async function connect(ae: FakeAe, files: Record<string, Uint8Array>) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, {
    templatePaths: { dir: "/nonexistent/templates" },
    readFile: (path) => {
      const file = files[path];
      if (!file) throw new Error("ENOENT");
      return file;
    }
  }).connect(serverSide);
  const client = new Client({ name: "compare-test", version: "0.0.0" });
  await client.connect(clientSide);
  return (args: Record<string, unknown>) =>
    client.callTool({ name: "ae_compare_frames", arguments: args }) as Promise<{
      content: ({ type: "text"; text: string } | { type: "image"; data: string })[];
      isError?: boolean;
    }>;
}

test("ae_compare_frames renders the comp, scores it and returns one review image", async () => {
  const ae = new FakeAe();
  ae.comps.get(12)!.background = [0, 0, 0];
  const reference = "C:\\Users\\K\\Desktop\\frame.png";
  const call = await connect(ae, {
    [reference]: encodePng(paint(solid(64, 36, [0, 0, 0, 255]), 8, 8, 16, [255, 255, 255, 255]))
  });
  const result = await call({ reference, compId: 12, maxSize: 256 });
  assert.notEqual(result.isError, true);
  const summary = JSON.parse((result.content[0] as { text: string }).text);
  assert.equal(summary.frame, 0);
  assert.deepEqual(summary.reference, { width: 64, height: 36 });
  assert.ok(summary.similarity < 100 && summary.regions.length >= 1);
  assert.deepEqual(summary.warnings, []);
  assert.equal(ae.requests.at(-1)!.method, "renderFrame");
  const images = result.content.filter((item) => item.type === "image");
  assert.equal(images.length, 1);
  const review = decodePng(Buffer.from((images[0] as { data: string }).data, "base64"));
  assert.deepEqual([review.width, review.height], [192, 36]);

  // The same comparison of an unchanged comp keeps the numbers, not the image.
  const again = await call({ reference, compId: 12, maxSize: 256 });
  assert.equal(again.content.filter((item) => item.type === "image").length, 0);
  const againBody = JSON.parse((again.content[0] as { text: string }).text);
  assert.match(againBody.warnings[0], /not changed/);
  assert.match(againBody.warnings[0], /force: true/);
  // force: true returns the review image again.
  const forced = await call({ reference, compId: 12, maxSize: 256, force: true });
  assert.equal(forced.content.filter((item) => item.type === "image").length, 1);
  const numbers = await call({ reference, compId: 12, maxSize: 512, image: false });
  assert.equal(numbers.content.length, 1);
  assert.deepEqual(JSON.parse((numbers.content[0] as { text: string }).text).warnings, []);

  const missing = await call({ reference: "C:\\Users\\K\\missing.jpg" });
  assert.equal(missing.isError, true);
  assert.match((missing.content[0] as { text: string }).text, /INVALID_VALUE/);
  await assert.rejects(call({ reference, maxSize: 2048 }));
});
test("decodePng rejects a chunk with a bad checksum", () => {
  const png = encodePng(solid(2, 2, BLUE));
  png[png.length - 1] = (png[png.length - 1] ?? 0) ^ 0xff; // corrupt the IEND CRC
  assert.throws(() => decodePng(png), /checksum is invalid/);
  const idat = encodePng(solid(2, 2, BLUE));
  idat[20] = (idat[20] ?? 0) ^ 0xff; // corrupt IHDR data
  assert.throws(() => decodePng(idat), /checksum is invalid/);
});
