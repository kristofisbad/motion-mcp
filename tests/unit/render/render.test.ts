import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, sep } from "node:path";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { validateHostResult, type HostResult } from "@motion-mcp/contracts";
import {
  MotionAgentError,
  collectRenders,
  planFrames,
  renderFolder,
  sweepStaleRenders
} from "@motion-mcp/core";
import { decodePng, encodePng } from "@motion-mcp/visual";
import {
  RENDER_FILE_FOLDER,
  RENDER_FILE_NAME,
  createAeMcpServer
} from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { editPlan, planContext } from "../../fixtures/plans";
import { nativeStub } from "../../fixtures/native-stub";
import { hostSource } from "../../fixtures/host-source";

async function connect(ae: FakeAe) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "render-test", version: "0.0.0" });
  await client.connect(clientSide);
  return (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args }) as Promise<{
      content: (
        { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
      )[];
      isError?: boolean;
    }>;
}
const leftovers = (id: string) =>
  existsSync(renderFolder())
    ? readdirSync(renderFolder()).filter((name) => name.startsWith(id))
    : [];

test("ae_render_frame returns decoded, composited images and deletes its files", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  ae.comps.get(12)!.background = [0.2, 0.4, 0.6];
  const call = await connect(ae);
  const result = await call("ae_render_frame", { compId: 12, frames: [0, 10], maxSize: 256 });
  assert.notEqual(result.isError, true);
  const summary = JSON.parse((result.content[0] as { text: string }).text);
  assert.equal(summary.source, "frames");
  assert.deepEqual(
    summary.frames.map((frame: { frame: number }) => frame.frame),
    [0, 10]
  );
  const images = result.content.filter((item) => item.type === "image");
  assert.equal(images.length, 2);
  const image = decodePng(Buffer.from((images[0] as { data: string }).data, "base64"));
  // Opaque, and empty areas keep AE's background-matted color (no double compositing).
  assert.ok([...image.pixels].every((value, index) => index % 4 !== 3 || value === 255));
  const last = image.pixels.length - 4;
  assert.deepEqual([...image.pixels.slice(last, last + 3)], [51, 102, 153]);
  const request = ae.requests.at(-1)!;
  assert.equal(request.method, "renderFrame");
  assert.deepEqual(leftovers(request.requestId), []);
});

test("ae_render_frame defaults to the current frame and can render the last plan's keys", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const call = await connect(ae);
  let summary = JSON.parse(
    ((await call("ae_render_frame", {})).content[0] as { text: string }).text
  );
  assert.equal(summary.source, "current frame");
  assert.deepEqual(
    summary.frames.map((frame: { frame: number }) => frame.frame),
    [0]
  );
  const refused = await call("ae_render_frame", { fromLastPlan: true });
  assert.equal(refused.isError, true);
  const inspected = JSON.parse(
    ((await call("ae_inspect_comp", { compId: 12 })).content[0] as { text: string }).text
  );
  const applied = await call("ae_apply_plan", {
    plan: {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: inspected.revision },
      intent: "Keys to render",
      assumptions: [],
      operations: [
        {
          op: "setKeyframes",
          layer: { id: layer.id },
          property: "opacity",
          keys: [
            { frame: 5, value: 0, ease: "linear" },
            { frame: 20, value: 100, ease: "linear" }
          ]
        }
      ]
    }
  });
  assert.notEqual(applied.isError, true);
  summary = JSON.parse(
    ((await call("ae_render_frame", { fromLastPlan: true })).content[0] as { text: string }).text
  );
  assert.equal(summary.source, "lastPlan");
  assert.deepEqual(
    summary.frames.map((frame: { frame: number }) => frame.frame),
    [5, 20]
  );
  await assert.rejects(call("ae_render_frame", { frames: [1], fromLastPlan: true }));
  await assert.rejects(call("ae_render_frame", { frames: [1, 2, 3, 4, 5, 6, 7] }));
  await assert.rejects(call("ae_render_frame", { maxSize: 64 }));
});

test("planFrames collects distinct key and timing frames, sampled to six", () => {
  const context = planContext();
  const plan = editPlan(context, [
    {
      op: "setKeyframes",
      layer: { id: 431 },
      property: "opacity",
      keys: [0, 3, 6, 9, 12, 15, 18, 21].map((frame) => ({
        frame,
        value: frame,
        ease: "linear" as const
      }))
    },
    { op: "setTiming", layer: { id: 431 }, timing: { startFrame: 30 } }
  ]);
  assert.deepEqual(planFrames(plan), [0, 6, 9, 15, 18, 30]);
});

test("collectRenders waits for a late PNG, refuses foreign paths and times out cleanly", async (t) => {
  mkdirSync(renderFolder(), { recursive: true });
  const id = "render_late_" + process.pid;
  const path = join(renderFolder(), id + "-0.png");
  const png = encodePng({ width: 4, height: 2, pixels: new Uint8Array(32).fill(128) });
  setTimeout(() => writeFileSync(path, png), 250);
  const late = await collectRenders(
    { background: [0, 0, 0], files: [{ frame: 3, path }] },
    id,
    1024,
    5000
  );
  assert.equal(late.frames[0]!.frame, 3);
  assert.equal(late.frames[0]!.sourceWidth, 4);
  assert.equal(existsSync(path), false);

  const foreign = join(renderFolder(), "someone-else.png");
  t.after(() => rmSync(foreign, { force: true }));
  t.after(() => rmSync(join(renderFolder(), id + "-0.png"), { force: true }));
  writeFileSync(foreign, png);
  writeFileSync(join(renderFolder(), id + "-0.png"), png);
  await assert.rejects(
    collectRenders({ background: [0, 0, 0], files: [{ frame: 0, path: foreign }] }, id, 1024, 1000),
    (error: unknown) => error instanceof MotionAgentError && error.detail.code === "RENDER_FAILED"
  );
  assert.equal(existsSync(join(renderFolder(), id + "-0.png")), false);

  await assert.rejects(
    collectRenders(
      { background: [0, 0, 0], files: [{ frame: 0, path: join(renderFolder(), id + "-0.png") }] },
      id,
      1024,
      300
    ),
    (error: unknown) => error instanceof MotionAgentError && error.detail.code === "RENDER_FAILED"
  );
  // Truncated (still writing) files never decode; the timeout still cleans up.
  writeFileSync(join(renderFolder(), id + "-0.png"), png.subarray(0, 20));
  await assert.rejects(
    collectRenders(
      { background: [0, 0, 0], files: [{ frame: 0, path: join(renderFolder(), id + "-0.png") }] },
      id,
      1024,
      300
    )
  );
  assert.equal(existsSync(join(renderFolder(), id + "-0.png")), false);
  utimesSync(foreign, new Date(0), new Date(0));
  const stale = join(renderFolder(), "stale_" + process.pid + "-0.png");
  writeFileSync(stale, png);
  utimesSync(stale, new Date(0), new Date(0));
  sweepStaleRenders();
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(foreign), true); // Not a host render name; left alone.
});

test("ES3 renderFrame writes host-named PNGs and returns the comp background", () => {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const run = (params: unknown) => {
    const json = JSON.stringify({
      schemaVersion: 1,
      requestId: "render_native",
      method: "renderFrame",
      params
    });
    return JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")",
        context
      ) as string
    ) as HostResult;
  };
  const result = run({ compId: 12, frames: [0, 15] });
  assert.ok(validateHostResult(result));
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(result.data, {
    compId: 12,
    width: 3840,
    height: 2160,
    background: [0.1, 0.2, 0.3],
    files: [
      { frame: 0, path: "/stub/temp/ae-motion-agent-renders/render_native-0.png" },
      { frame: 15, path: "/stub/temp/ae-motion-agent-renders/render_native-1.png" }
    ]
  });
  assert.equal(runInContext("renders.length", context), 2);
  assert.equal(run({ compId: 12, frames: [60] }).error?.code, "INVALID_VALUE");
  assert.equal(run({ compId: 12, frames: [1, 1] }).error?.code, "VALIDATION_FAILED");
  assert.equal(run({ compId: 12, frames: [] }).error?.code, "VALIDATION_FAILED");
  assert.equal(runInContext("renders.length", context), 2);
});

test("rendering the same frames of an unchanged comp again returns no new images", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const first = await call("ae_render_frame", { compId: 12, frames: [0], maxSize: 256 });
  assert.equal(first.content.filter((item) => item.type === "image").length, 1);
  const renders = ae.requests.filter((request) => request.method === "renderFrame").length;
  const again = await call("ae_render_frame", { compId: 12, frames: [0], maxSize: 256 });
  assert.equal(again.content.filter((item) => item.type === "image").length, 0);
  const againBody = JSON.parse((again.content[0] as { text: string }).text);
  assert.equal(againBody.unchanged, true);
  assert.match(againBody.warnings.join(" "), /force: true/);
  assert.equal(ae.requests.filter((request) => request.method === "renderFrame").length, renders);
  // Another frame still renders.
  const other = await call("ae_render_frame", { compId: 12, frames: [5], maxSize: 256 });
  assert.equal(other.content.filter((item) => item.type === "image").length, 1);
  // force: true renders the same frames again.
  const forced = await call("ae_render_frame", {
    compId: 12,
    frames: [0],
    maxSize: 256,
    force: true
  });
  assert.equal(forced.content.filter((item) => item.type === "image").length, 1);
  assert.notEqual(JSON.parse((forced.content[0] as { text: string }).text).unchanged, true);
  assert.equal(
    ae.requests.filter((request) => request.method === "renderFrame").length,
    renders + 2
  );
});

function patchIhdr(png: Uint8Array, mutate: (ihdr: Uint8Array) => void): Uint8Array {
  const copy = new Uint8Array(png);
  mutate(copy.subarray(16, 29));
  let crc = 0xffffffff;
  for (let i = 12; i < 29; i++) {
    crc ^= copy[i]!;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  const value = (crc ^ 0xffffffff) >>> 0;
  copy[29] = (value >>> 24) & 0xff;
  copy[30] = (value >>> 16) & 0xff;
  copy[31] = (value >>> 8) & 0xff;
  copy[32] = value & 0xff;
  return copy;
}

test("collectRenders fails fast on permanent PNG decode errors with the real reason", async (t) => {
  mkdirSync(renderFolder(), { recursive: true });
  const base = encodePng({ width: 2, height: 2, pixels: new Uint8Array(16).fill(200) });
  const interlaced = patchIhdr(base, (ihdr) => {
    ihdr[12] = 1;
  });
  const huge = patchIhdr(base, (ihdr) => {
    // 5000 x 5000 = 25 MP (> 16 MP limit)
    ihdr[0] = 0;
    ihdr[1] = 0;
    ihdr[2] = 0x13;
    ihdr[3] = 0x88;
    ihdr[4] = 0;
    ihdr[5] = 0;
    ihdr[6] = 0x13;
    ihdr[7] = 0x88;
  });
  for (const [label, bytes, expected] of [
    ["interlaced", interlaced, /Interlaced PNG files are not supported/],
    ["huge", huge, /PNG dimensions exceed the visual comparison limit/]
  ] as const) {
    const id = "render_perm_" + label + "_" + process.pid;
    const path = join(renderFolder(), id + "-0.png");
    t.after(() => rmSync(path, { force: true }));
    writeFileSync(path, bytes);
    const started = Date.now();
    await assert.rejects(
      collectRenders({ background: [0, 0, 0], files: [{ frame: 0, path }] }, id, 1024, 5000),
      (error: unknown) =>
        error instanceof MotionAgentError &&
        error.detail.code === "RENDER_FAILED" &&
        expected.test(error.detail.message)
    );
    assert.ok(
      Date.now() - started < 1500,
      label + " should fail fast instead of waiting for timeout"
    );
    assert.equal(existsSync(path), false);
  }
});

const renderOutDir = join(tmpdir(), RENDER_FILE_FOLDER);
interface RenderCallResult {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  isError?: boolean;
}
function bodyOf(result: RenderCallResult): Record<string, unknown> {
  return JSON.parse((result.content[0] as { text: string }).text) as Record<string, unknown>;
}
function imageCount(result: RenderCallResult): number {
  return result.content.filter((item) => item.type === "image").length;
}
// Collects the file paths an image:false reply names and registers their removal.
function trackFiles(t: { after: (fn: () => void) => void }, result: RenderCallResult): string[] {
  const body = bodyOf(result);
  const comps = (body.comps as { frames: { file?: string }[] }[] | undefined) ?? [
    { frames: body.frames as { file?: string }[] }
  ];
  const files = comps
    .flatMap((comp) => comp.frames)
    .map((frame) => frame.file)
    .filter((file): file is string => typeof file === "string");
  t.after(() => {
    for (const file of files) rmSync(file, { force: true });
  });
  return files;
}

test("ae_render_frame with image: false returns no images and writes each frame PNG to a generated file", async (t) => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const result = await call("ae_render_frame", {
    compId: 12,
    frames: [0, 10],
    maxSize: 256,
    image: false
  });
  assert.notEqual(result.isError, true);
  assert.equal(imageCount(result), 0);
  const summary = bodyOf(result);
  const frames = summary.frames as {
    frame: number;
    width: number;
    height: number;
    file?: string;
  }[];
  assert.deepEqual(
    frames.map((frame) => frame.frame),
    [0, 10]
  );
  const files = trackFiles(t, result);
  assert.equal(files.length, 2);
  for (const frame of frames) {
    assert.equal(typeof frame.file, "string");
    assert.ok(frame.file!.startsWith(renderOutDir + sep), "absolute path under the temp folder");
    assert.match(basename(frame.file!), RENDER_FILE_NAME);
    assert.ok(existsSync(frame.file!), "the PNG exists on disk");
    const png = decodePng(readFileSync(frame.file!));
    assert.equal(png.width, frame.width);
    assert.equal(png.height, frame.height);
  }
  assert.equal(new Set(files).size, 2, "generated names are unique");
});

test("image: false and image: true keep separate unchanged-frame caches", async (t) => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const asFile = await call("ae_render_frame", {
    compId: 12,
    frames: [0],
    maxSize: 256,
    image: false
  });
  assert.notEqual(asFile.isError, true);
  assert.equal(imageCount(asFile), 0);
  assert.equal(trackFiles(t, asFile).length, 1);
  // The same frames as images still render: the file call did not hide them.
  const asImage = await call("ae_render_frame", { compId: 12, frames: [0], maxSize: 256 });
  assert.equal(imageCount(asImage), 1);
  assert.notEqual(bodyOf(asImage).unchanged, true);
  // Repeats inside one mode still deduplicate.
  const againImage = await call("ae_render_frame", { compId: 12, frames: [0], maxSize: 256 });
  assert.equal(imageCount(againImage), 0);
  assert.equal(bodyOf(againImage).unchanged, true);
  const againFile = await call("ae_render_frame", {
    compId: 12,
    frames: [0],
    maxSize: 256,
    image: false
  });
  assert.equal(bodyOf(againFile).unchanged, true);
  assert.equal(trackFiles(t, againFile).length, 0);
  // Only the two first calls reached the host.
  assert.equal(ae.requests.filter((request) => request.method === "renderFrame").length, 2);
});

test("image: false works with overrides, compIds and fromLastPlan", async (t) => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const call = await connect(ae);
  const preview = await call("ae_render_frame", {
    compId: 12,
    frames: [0],
    maxSize: 256,
    image: false,
    overrides: [{ layer: layer.id, property: ["ADBE Transform Group", "ADBE Opacity"], value: 40 }]
  });
  assert.notEqual(preview.isError, true, JSON.stringify(bodyOf(preview)));
  assert.equal(imageCount(preview), 0);
  assert.equal(trackFiles(t, preview).length, 1);
  const multi = await call("ae_render_frame", {
    compIds: [12],
    frames: [0, 5],
    maxSize: 256,
    image: false
  });
  assert.notEqual(multi.isError, true, JSON.stringify(bodyOf(multi)));
  assert.equal(imageCount(multi), 0);
  assert.equal(trackFiles(t, multi).length, 2);
  const inspected = JSON.parse(
    ((await call("ae_inspect_comp", { compId: 12 })).content[0] as { text: string }).text
  ) as { revision: string };
  const applied = await call("ae_apply_plan", {
    plan: {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: inspected.revision },
      intent: "Keys to render as files",
      assumptions: [],
      operations: [
        {
          op: "setKeyframes",
          layer: { id: layer.id },
          property: "opacity",
          keys: [
            { frame: 5, value: 0, ease: "linear" },
            { frame: 20, value: 100, ease: "linear" }
          ]
        }
      ]
    }
  });
  assert.notEqual(applied.isError, true);
  const last = await call("ae_render_frame", { fromLastPlan: true, maxSize: 256, image: false });
  assert.notEqual(last.isError, true, JSON.stringify(bodyOf(last)));
  assert.equal(bodyOf(last).source, "lastPlan");
  assert.equal(imageCount(last), 0);
  assert.equal(trackFiles(t, last).length, 2);
});

test("image: false sweeps only its own files older than 24 hours", async (t) => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  mkdirSync(renderOutDir, { recursive: true });
  const png = encodePng({ width: 2, height: 2, pixels: new Uint8Array(16).fill(200) });
  const old = join(renderOutDir, "comp12-f0-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png");
  const fresh = join(renderOutDir, "comp12-f1-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.png");
  const foreign = join(renderOutDir, "comp12-f0-not-a-generated-name.png");
  const old25h = new Date(Date.now() - 25 * 60 * 60 * 1000);
  for (const path of [old, fresh, foreign]) writeFileSync(path, png);
  utimesSync(old, old25h, old25h);
  utimesSync(foreign, old25h, old25h);
  t.after(() => {
    for (const path of [old, fresh, foreign]) rmSync(path, { force: true });
  });
  const result = await call("ae_render_frame", {
    compId: 12,
    frames: [0],
    maxSize: 256,
    image: false
  });
  assert.notEqual(result.isError, true);
  trackFiles(t, result);
  assert.equal(existsSync(old), false, "own file older than 24 h is deleted");
  assert.equal(existsSync(fresh), true, "own file younger than 24 h is kept");
  assert.equal(existsSync(foreign), true, "a file outside the generated pattern is never touched");
});

test("image: false refuses a symlinked render folder", async (t) => {
  if (process.platform === "win32") {
    t.skip("creating symlinks needs privileges on Windows");
    return;
  }
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const target = join(tmpdir(), "motion-mcp-renders-target-" + process.pid);
  rmSync(renderOutDir, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  symlinkSync(target, renderOutDir);
  t.after(() => {
    rmSync(renderOutDir, { recursive: true, force: true });
    rmSync(target, { recursive: true, force: true });
  });
  const result = await call("ae_render_frame", {
    compId: 12,
    frames: [0],
    maxSize: 256,
    image: false
  });
  assert.equal(result.isError, true);
  const body = bodyOf(result) as { error?: { code?: string; message?: string } };
  assert.equal(body.error?.code, "RENDER_FAILED");
  assert.match(body.error?.message ?? "", /symlink/);
  assert.equal(readdirSync(target).length, 0, "nothing was written through the symlink");
});
