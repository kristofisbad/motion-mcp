import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { agentError, type HostReply, type HostRequest } from "@motion-mcp/contracts";
import {
  MotionAgentError,
  setExpressionsOverride,
  type AeDialog,
  type ExportStartRequest,
  type ExportStatus,
  type PlanHost,
  type VideoExporter
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);

class FakeExporter implements VideoExporter {
  readonly starts: ExportStartRequest[] = [];
  statusReply: ExportStatus = {
    state: "none",
    framesDone: 0,
    totalFrames: 0,
    percent: 0,
    elapsedSeconds: 0,
    warnings: []
  };
  cancelReply: ExportStatus = {
    state: "cancelled",
    framesDone: 3,
    totalFrames: 60,
    percent: 5,
    elapsedSeconds: 4,
    warnings: []
  };
  statusCalls = 0;
  statusSequence: ExportStatus[] | null = null;
  async start(request: ExportStartRequest) {
    this.starts.push(request);
    return {
      id: "job-1",
      state: "running" as const,
      comp: request.compName,
      totalFrames: request.toFrame - request.fromFrame + 1,
      folder: "C:\\work\\Exports"
    };
  }
  async status(): Promise<ExportStatus> {
    this.statusCalls += 1;
    if (this.statusSequence !== null)
      return this.statusSequence[Math.min(this.statusCalls - 1, this.statusSequence.length - 1)]!;
    return this.statusReply;
  }
  async cancel(): Promise<ExportStatus> {
    return this.cancelReply;
  }
  async settle(): Promise<void> {}
  async resume(): Promise<void> {}
}

async function connect(
  ae: FakeAe,
  exporter: FakeExporter,
  host?: PlanHost,
  scanDialogs?: () => Promise<AeDialog[]>
) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(host ?? ae, {
    exporter,
    ...(scanDialogs === undefined ? {} : { scanDialogs }),
    // The owner's own skills and template library must not change these tests.
    skills: { dir: "/nonexistent/skills" },
    templatePaths: { dir: "/nonexistent/templates" }
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  const call = async (args: Record<string, unknown>) => {
    const result = (await client.callTool({
      name: "ae_export_video",
      arguments: args
    })) as { content: { type: string; text: string }[]; isError?: boolean };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
  };
  return { client, call };
}

const running: ExportStatus = {
  state: "running",
  comp: "Fake comp",
  framesDone: 10,
  totalFrames: 60,
  percent: 17,
  elapsedSeconds: 5,
  warnings: []
};

test("ae_export_video start reads status + exportInfo and starts the exporter", async () => {
  const ae = new FakeAe();
  const exporter = new FakeExporter();
  const { call } = await connect(ae, exporter);
  const result = await call({});
  assert.equal(result.isError, false);
  assert.equal(result.data.state, "running");
  assert.equal(result.data.comp, "Fake comp");
  assert.equal(result.data.totalFrames, 60, "the whole comp, never the work area");
  assert.equal(result.data.folder, "C:\\work\\Exports");
  assert.match(result.data.note, /background/);
  assert.equal(exporter.starts.length, 1);
  const request = exporter.starts[0]!;
  assert.equal(request.compName, "Fake comp");
  assert.equal(request.projectPath, "C:\\work\\project.aep");
  assert.equal(
    request.installPath,
    "C:\\Program Files\\Adobe\\Adobe After Effects 2026\\Support Files"
  );
  assert.equal(request.quality, "standard", "the default quality");
  assert.equal(request.fromFrame, 0);
  assert.equal(request.toFrame, 59);
  assert.equal(request.displayStartFrame, 0);
  assert.equal(request.destination, undefined);
  // The host saw exactly the two reads.
  assert.deepEqual(
    ae.requests.map((request) => request.method),
    ["status", "exportInfo"]
  );
});

test("ae_export_video start passes the display start frame offset and options through", async () => {
  const ae = new FakeAe();
  // A comp whose timeline starts at frame 4 (displayStartTime 4/30 s).
  ae.comps.get(12)!.displayStartTime = 4 / 30;
  const exporter = new FakeExporter();
  const { call } = await connect(ae, exporter);
  const result = await call({
    compId: 12,
    quality: "high",
    fromFrame: 2,
    toFrame: 5,
    path: "C:\\out\\clip.mp4"
  });
  assert.equal(result.isError, false);
  assert.equal(result.data.totalFrames, 4);
  const request = exporter.starts[0]!;
  assert.equal(request.displayStartFrame, 4);
  assert.equal(request.fromFrame, 2);
  assert.equal(request.toFrame, 5);
  assert.equal(request.quality, "high");
  assert.equal(request.destination, "C:\\out\\clip.mp4");
});

test("ae_export_video refuses before any render, each with its next step", async () => {
  const cases: {
    name: string;
    prepare: (ae: FakeAe) => void;
    args: Record<string, unknown>;
    message: RegExp;
  }[] = [
    {
      name: "never saved",
      prepare: (ae) => {
        ae.projectFilePath = null;
      },
      args: {},
      message: /Save the project once \(Ctrl\+S\), then export\./
    },
    {
      name: "unsaved changes",
      prepare: (ae) => {
        ae.projectDirty = true;
      },
      args: {},
      message: /unsaved changes and the export reads the saved file\. Ask the user to press Ctrl\+S/
    },
    {
      name: "duplicate comp name",
      prepare: (ae) => {
        ae.addComp(13, "Fake comp");
      },
      args: {},
      message: /same name.*finds comps by name only\. Rename one/s
    },
    {
      name: "apostrophe in the comp name",
      prepare: (ae) => {
        ae.comps.get(12)!.name = "O'Brien";
      },
      args: {},
      message: /apostrophe or quote.*Rename the comp/s
    },
    {
      name: "quote in the comp name",
      prepare: (ae) => {
        ae.comps.get(12)!.name = 'Say "hi"';
      },
      args: {},
      message: /apostrophe or quote.*Rename the comp/s
    },
    {
      name: "frame range outside the comp",
      prepare: () => {},
      args: { toFrame: 60 },
      message: /inside the comp \(0-59\)/
    },
    {
      name: "fromFrame after toFrame",
      prepare: () => {},
      args: { fromFrame: 5, toFrame: 2 },
      message: /fromFrame must not exceed toFrame/
    }
  ];
  for (const item of cases) {
    const ae = new FakeAe();
    item.prepare(ae);
    const exporter = new FakeExporter();
    const { call } = await connect(ae, exporter);
    const result = await call(item.args);
    assert.equal(result.isError, true, item.name);
    assert.match(result.data.error.message, item.message, item.name);
    assert.equal(exporter.starts.length, 0, item.name + ": no render may start");
  }
});

test("ae_export_video: a running export is named as the reason, never an open AE dialog", async () => {
  const exporter = new FakeExporter();
  exporter.start = async () => {
    throw new MotionAgentError(agentError("AE_BUSY", "An export is already running."));
  };
  let scans = 0;
  const { call } = await connect(new FakeAe(), exporter, undefined, async () => {
    scans += 1;
    return [{ pid: 1, text: "Some dialog", window: null }];
  });
  const result = await call({});
  assert.equal(result.isError, true);
  assert.equal(result.data.error.message, "An export is already running.");
  assert.doesNotMatch(JSON.stringify(result.data), /Some dialog/);
  assert.equal(scans, 0);
});

test("ae_export_video argument checks refuse fields that do not belong to the action", async () => {
  const ae = new FakeAe();
  const exporter = new FakeExporter();
  const { client, call } = await connect(ae, exporter);
  for (const args of [
    { action: "bogus" },
    { action: "start", waitSeconds: 5 },
    { action: "start", quality: "ultra" },
    { action: "start", fromFrame: -1 },
    { action: "status", compId: 12 },
    { action: "status", waitSeconds: 0 },
    { action: "status", waitSeconds: 51 },
    { action: "cancel", path: "C:\\out" },
    { action: "cancel", waitSeconds: 5 }
  ]) {
    await assert.rejects(
      client.callTool({ name: "ae_export_video", arguments: args }),
      /action|start takes|status takes|cancel takes/,
      JSON.stringify(args)
    );
  }
  assert.equal(exporter.starts.length, 0);
  // A well-formed status still answers.
  exporter.statusReply = running;
  const status = await call({ action: "status" });
  assert.equal(status.data.state, "running");
});

test("ae_export_video status and cancel work without a connected host", async () => {
  const requests: HostRequest[] = [];
  const deadHost: PlanHost = {
    request: (request: HostRequest): Promise<HostReply> => {
      requests.push(request);
      return Promise.reject(
        new MotionAgentError(agentError("AE_NOT_CONNECTED", "After Effects is closed."))
      );
    }
  };
  const exporter = new FakeExporter();
  exporter.statusReply = running;
  const { call } = await connect(new FakeAe(), exporter, deadHost);
  const status = await call({ action: "status" });
  assert.equal(status.isError, false);
  assert.equal(status.data.state, "running");
  assert.equal(status.data.framesDone, 10);
  const cancelled = await call({ action: "cancel" });
  assert.equal(cancelled.isError, false);
  assert.equal(cancelled.data.state, "cancelled");
  assert.equal(requests.length, 0, "status and cancel never call the host");
});

test("ae_export_video status waitSeconds returns early when the job ends", async () => {
  const ae = new FakeAe();
  const exporter = new FakeExporter();
  const done: ExportStatus = {
    state: "done",
    comp: "Fake comp",
    framesDone: 60,
    totalFrames: 60,
    percent: 100,
    elapsedSeconds: 30,
    output: "C:\\work\\Exports\\Fake comp.mp4",
    sizeBytes: 12_345,
    warnings: ["Font 'Some Font' is missing."]
  };
  exporter.statusSequence = [running, running, done];
  const { call } = await connect(ae, exporter);
  const started = Date.now();
  const result = await call({ action: "status", waitSeconds: 30 });
  assert.equal(result.data.state, "done");
  assert.equal(result.data.output, "C:\\work\\Exports\\Fake comp.mp4");
  assert.deepEqual(result.data.warnings, ["Font 'Some Font' is missing."]);
  assert.ok(Date.now() - started < 30_000, "returned early, not after the full wait");
  assert.ok(exporter.statusCalls >= 2);
});
