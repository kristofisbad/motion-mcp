import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { agentError, type HostReply, type HostRequest } from "@motion-mcp/contracts";
import { MotionAgentError, type PlanHost } from "@motion-mcp/core";
import { decodePng } from "@motion-mcp/visual";
import {
  RENDER_FILE_FOLDER,
  RENDER_FILE_NAME,
  createAeMcpServer
} from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
interface CallResult {
  content: Content[];
  isError?: boolean;
}
async function connect(host: PlanHost) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(host, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "render-sheet-test", version: "0.0.0" });
  await client.connect(clientSide);
  return (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args }) as Promise<CallResult>;
}
const bodyOf = (result: CallResult): Record<string, any> =>
  JSON.parse((result.content[0] as { text: string }).text) as Record<string, any>;
const imageCount = (result: CallResult): number =>
  result.content.filter((item) => item.type === "image").length;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A host whose renders take time, like AE blocking inside ExtendScript.
class SlowHost implements PlanHost {
  constructor(
    readonly ae: FakeAe,
    readonly renderMs: number
  ) {}
  async request(request: HostRequest, pin?: string, timeoutMs?: number): Promise<HostReply> {
    if (request.method === "renderFrame") {
      if (timeoutMs !== undefined && this.renderMs > timeoutMs) {
        await sleep(timeoutMs);
        throw new MotionAgentError(
          agentError("TIMEOUT", "Request timed out; it was not replayed.")
        );
      }
      await sleep(this.renderMs);
    }
    return this.ae.request(request, pin);
  }
}

test("ae_render_frame sheet renders evenly spaced frames as one labelled image", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const result = await call("ae_render_frame", {
    compId: 12,
    sheet: { fromFrame: 0, toFrame: 20, count: 5 },
    maxSize: 512
  });
  assert.notEqual(result.isError, true, JSON.stringify(bodyOf(result)));
  const body = bodyOf(result);
  assert.equal(body.compId, 12);
  assert.equal(body.source, "sheet");
  assert.deepEqual(body.sheet.frames, [0, 5, 10, 15, 20]);
  assert.ok(body.sheet.columns >= 1 && body.sheet.rows >= 1);
  assert.ok(body.sheet.columns * body.sheet.rows >= 5);
  assert.equal(imageCount(result), 1, "exactly one image for the whole sheet");
  const image = decodePng(
    Buffer.from(
      (result.content.find((item) => item.type === "image") as { data: string }).data,
      "base64"
    )
  );
  assert.equal(image.width, body.sheet.width);
  assert.equal(image.height, body.sheet.height);
  assert.ok(Math.max(image.width, image.height) <= 512, "maxSize caps the whole sheet");
  // One host call per frame, each asking for a single frame.
  const renders = ae.requests.filter((request) => request.method === "renderFrame");
  assert.deepEqual(
    renders.map((request) => (request.params as { frames: number[] }).frames),
    [[0], [5], [10], [15], [20]]
  );
});

test("sheet frames are rounded, unique and default to nine", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const rounded = bodyOf(
    await call("ae_render_frame", { sheet: { fromFrame: 0, toFrame: 7, count: 4 } })
  );
  assert.deepEqual(rounded.sheet.frames, [0, 2, 5, 7]);
  const unique = bodyOf(
    await call("ae_render_frame", { sheet: { fromFrame: 0, toFrame: 2, count: 9 } })
  );
  assert.deepEqual(unique.sheet.frames, [0, 1, 2]);
  const nine = bodyOf(await call("ae_render_frame", { sheet: { fromFrame: 10, toFrame: 20 } }));
  assert.deepEqual(nine.sheet.frames, [10, 11, 13, 14, 15, 16, 18, 19, 20]);
});

test("sheet clamps toFrame to the comp end and refuses a fromFrame past it", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  // The fake comp runs 60 frames (2 s at 30 fps), so 100 clamps to 59.
  const clamped = bodyOf(
    await call("ae_render_frame", { sheet: { fromFrame: 0, toFrame: 100, count: 3 } })
  );
  assert.deepEqual(clamped.sheet.frames, [0, 30, 59]);
  const past = await call("ae_render_frame", { sheet: { fromFrame: 60, toFrame: 100 } });
  assert.equal(past.isError, true);
  assert.equal(bodyOf(past).error.code, "INVALID_VALUE");
  assert.match(bodyOf(past).error.message, /past the end/);
});

test("sheet refuses bad parameters and combinations with other frame inputs", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const sheet = { fromFrame: 0, toFrame: 10 };
  for (const args of [
    { sheet, frames: [1] },
    { sheet, fromLastPlan: true },
    { sheet, compIds: [12] },
    {
      sheet,
      overrides: [{ layer: 431, property: ["ADBE Transform Group", "ADBE Opacity"], value: 40 }]
    },
    { sheet: { fromFrame: 10, toFrame: 10 } },
    { sheet: { fromFrame: -1, toFrame: 10 } },
    { sheet: { fromFrame: 0, toFrame: 10, count: 1 } },
    { sheet: { fromFrame: 0, toFrame: 10, count: 17 } },
    { sheet: { fromFrame: 0, toFrame: 10, count: 2.5 } },
    { sheet: { fromFrame: 0, toFrame: 10, bogus: 1 } },
    { sheet: "yes" },
    { sheet: { fromFrame: 0 } }
  ])
    await assert.rejects(call("ae_render_frame", args), /sheet/, JSON.stringify(args));
});

test("an unchanged comp returns no new sheet image; the key includes range and count", async () => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const args = { compId: 12, sheet: { fromFrame: 0, toFrame: 20, count: 5 }, maxSize: 512 };
  const first = await call("ae_render_frame", args);
  assert.equal(imageCount(first), 1);
  const renders = ae.requests.filter((request) => request.method === "renderFrame").length;
  const again = await call("ae_render_frame", args);
  assert.equal(imageCount(again), 0);
  assert.equal(bodyOf(again).unchanged, true);
  assert.match(bodyOf(again).warnings.join(" "), /force: true/);
  assert.equal(ae.requests.filter((request) => request.method === "renderFrame").length, renders);
  // A different count is a different sheet and renders again.
  const other = await call("ae_render_frame", {
    compId: 12,
    sheet: { fromFrame: 0, toFrame: 20, count: 4 },
    maxSize: 512
  });
  assert.equal(imageCount(other), 1);
  assert.notEqual(bodyOf(other).unchanged, true);
  // force: true renders the same sheet again.
  const forced = await call("ae_render_frame", { ...args, force: true });
  assert.equal(imageCount(forced), 1);
  assert.notEqual(bodyOf(forced).unchanged, true);
});

test("sheet with image: false writes the one sheet PNG to a generated file", async (t) => {
  const ae = new FakeAe();
  ae.addLayer("shape");
  const call = await connect(ae);
  const result = await call("ae_render_frame", {
    compId: 12,
    sheet: { fromFrame: 0, toFrame: 20, count: 5 },
    maxSize: 512,
    image: false
  });
  assert.notEqual(result.isError, true, JSON.stringify(bodyOf(result)));
  assert.equal(imageCount(result), 0);
  const body = bodyOf(result);
  assert.equal(typeof body.file, "string");
  const file = body.file as string;
  t.after(() => rmSync(file, { force: true }));
  assert.ok(file.startsWith(join(tmpdir(), RENDER_FILE_FOLDER) + sep));
  assert.match(file.slice(file.lastIndexOf(sep) + 1), RENDER_FILE_NAME);
  assert.ok(existsSync(file));
  const png = decodePng(readFileSync(file));
  assert.equal(png.width, body.sheet.width);
  assert.equal(png.height, body.sheet.height);
  assert.deepEqual(body.sheet.frames, [0, 5, 10, 15, 20]);
});

test("a budget stop still returns a sheet of the frames that finished", async () => {
  const host = new SlowHost(new FakeAe(), 600);
  host.ae.addLayer("shape");
  const call = await connect(host);
  const result = await call("ae_render_frame", {
    sheet: { fromFrame: 0, toFrame: 40, count: 9 },
    timeoutMs: 1000
  });
  assert.notEqual(result.isError, true, JSON.stringify(bodyOf(result)));
  const body = bodyOf(result);
  assert.deepEqual(body.incomplete, { done: 1, requested: 9 });
  assert.deepEqual(body.sheet.frames, [0]);
  assert.equal(imageCount(result), 1, "the partial sheet is still one image");
  assert.ok(body.warnings.length > 0);
  const image = decodePng(
    Buffer.from(
      (result.content.find((item) => item.type === "image") as { data: string }).data,
      "base64"
    )
  );
  assert.equal(image.width, body.sheet.width);
  assert.equal(image.height, body.sheet.height);
});
