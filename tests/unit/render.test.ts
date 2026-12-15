import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
import { createAeMcpServer } from "../../apps/mcp-server/src/server";
import { FakeAe } from "../fake-ae/fake-ae";
import { editPlan, planContext } from "../fixtures/plans";
import { nativeStub } from "../fixtures/native-stub";
import { hostSource } from "../fixtures/host-source";

async function connect(ae: FakeAe) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae).connect(serverSide);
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
  assert.equal(JSON.parse((again.content[0] as { text: string }).text).unchanged, true);
  assert.equal(ae.requests.filter((request) => request.method === "renderFrame").length, renders);
  // Another frame still renders.
  const other = await call("ae_render_frame", { compId: 12, frames: [5], maxSize: 256 });
  assert.equal(other.content.filter((item) => item.type === "image").length, 1);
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
