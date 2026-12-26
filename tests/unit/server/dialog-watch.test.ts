import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  agentError,
  errorResult,
  validateAgentError,
  type EditPlan,
  type HostReply,
  type HostRequest,
  type SceneSpec
} from "@motion-mcp/contracts";
import {
  MotionAgentError,
  setExpressionsOverride,
  withDialogWatch,
  type AeDialog,
  type PlanHost
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { card } from "../../fixtures/plans";

// The watch timers are unref'd: a real server stays alive through its sockets,
// but a fake host that never answers needs something else to hold the process.
const keepAlive = setInterval(() => undefined, 1000);
after(() => clearInterval(keepAlive));

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const dialog: AeDialog = { pid: 1, text: "Font substitution: Arial", window: null };
const read: HostRequest = { schemaVersion: 1, requestId: "r1", method: "status", params: {} };
const write = {
  schemaVersion: 1,
  requestId: "w1",
  method: "applyBatch",
  params: { batch: {} }
} as unknown as HostRequest;

function okReply(request: HostRequest): HostReply {
  const result = errorResult(request.requestId, agentError("HOST_EXCEPTION", "test"));
  delete result.error;
  result.status = "ok";
  return { hostSessionId: "s", result };
}
// A host call that never answers, like AE blocked by a modal dialog.
const stuck: PlanHost = { request: () => new Promise<HostReply>(() => {}) };

test("a reply before the first scan is delivered without scanning", async () => {
  let scans = 0;
  const host: PlanHost = { request: async (request) => okReply(request) };
  const watched = withDialogWatch(
    host,
    async () => {
      scans += 1;
      return [dialog];
    },
    { firstScanMs: 30, repeatMs: 10 }
  );
  assert.equal((await watched.request(read)).result.status, "ok");
  await sleep(60);
  assert.equal(scans, 0);
});

test("a slow reply without a dialog is delivered after the scans", async () => {
  let scans = 0;
  const host: PlanHost = {
    request: async (request) => {
      await sleep(45);
      return okReply(request);
    }
  };
  const watched = withDialogWatch(
    host,
    async () => {
      scans += 1;
      return [];
    },
    { firstScanMs: 10, repeatMs: 10 }
  );
  assert.equal((await watched.request(read)).result.status, "ok");
  assert.ok(scans >= 1, "scanned while waiting: " + scans);
});

test("an open dialog rejects a pending read at once with its text", async () => {
  const watched = withDialogWatch(stuck, async () => [dialog], { firstScanMs: 10, repeatMs: 10 });
  const started = Date.now();
  await assert.rejects(watched.request(read), (error) => {
    assert.ok(error instanceof MotionAgentError);
    assert.equal(error.detail.code, "AE_BUSY");
    assert.equal(
      error.detail.message,
      'After Effects is showing a dialog: "Font substitution: Arial"'
    );
    assert.equal(error.detail.retryable, true);
    assert.equal(error.detail.aeDetail, 'AE dialog open: "Font substitution: Arial"');
    assert.equal(
      error.detail.hint,
      "Nothing was changed by this call. The owner must close the dialog in After Effects; then retry."
    );
    assert.ok(validateAgentError(error.detail));
    return true;
  });
  assert.ok(Date.now() - started < 500, "failed fast, not after the 30 s timeout");
});

test("a mutating request is never cut short and never scanned", async () => {
  let scans = 0;
  let finish: (() => void) | undefined;
  const host: PlanHost = {
    request: (request) =>
      new Promise<HostReply>((resolve) => {
        finish = () => resolve(okReply(request));
      })
  };
  const watched = withDialogWatch(
    host,
    async () => {
      scans += 1;
      return [dialog];
    },
    { firstScanMs: 10, repeatMs: 10 }
  );
  const pending = watched.request(write, "s");
  const outcome = await Promise.race([
    pending.then(
      () => "settled",
      () => "settled"
    ),
    sleep(80).then(() => "pending")
  ]);
  assert.equal(outcome, "pending");
  assert.equal(scans, 0);
  finish!();
  assert.equal((await pending).result.status, "ok");
});

test("a scan that throws counts as no dialog", async () => {
  const host: PlanHost = {
    request: async (request) => {
      await sleep(35);
      return okReply(request);
    }
  };
  const watched = withDialogWatch(
    host,
    async () => {
      throw new Error("no powershell");
    },
    { firstScanMs: 10, repeatMs: 10 }
  );
  assert.equal((await watched.request(read)).result.status, "ok");
});

test("scans never overlap and repeat only after the previous one ended", async () => {
  let running = 0,
    maxRunning = 0,
    scans = 0;
  const starts: number[] = [];
  const ends: number[] = [];
  const watched = withDialogWatch(
    stuck,
    async () => {
      scans += 1;
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      starts.push(Date.now());
      await sleep(25);
      ends.push(Date.now());
      running -= 1;
      return [];
    },
    { firstScanMs: 10, repeatMs: 5 }
  );
  const pending = watched.request(read);
  pending.catch(() => {});
  await sleep(140);
  assert.ok(scans >= 3, "repeated while pending: " + scans);
  assert.equal(maxRunning, 1);
  for (let index = 1; index < starts.length; index += 1)
    assert.ok(starts[index]! - ends[index - 1]! >= 3, "repeat waits for the previous scan to end");
});

test("a reply that arrives during the scan wins over the dialog", async () => {
  const host: PlanHost = {
    request: async (request) => {
      await sleep(25);
      return okReply(request);
    }
  };
  // The scan starts at 10 ms and finds the dialog only at 50 ms; the reply
  // lands at 25 ms, while the scan is still running.
  const watched = withDialogWatch(
    host,
    async () => {
      await sleep(40);
      return [dialog];
    },
    { firstScanMs: 10, repeatMs: 10 }
  );
  assert.equal((await watched.request(read)).result.status, "ok");
});

test("a late reply or error after the dialog rejection never surfaces", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  try {
    for (const late of ["reply", "error"] as const) {
      let finish: (() => void) | undefined;
      const host: PlanHost = {
        request: (request) =>
          new Promise<HostReply>((resolve, reject) => {
            finish =
              late === "reply"
                ? () => resolve(okReply(request))
                : () => reject(new Error("late failure"));
          })
      };
      const watched = withDialogWatch(host, async () => [dialog], {
        firstScanMs: 10,
        repeatMs: 10
      });
      await assert.rejects(watched.request(read), /showing a dialog/);
      finish!();
      await sleep(30);
    }
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("settling the request clears the watch timers", async () => {
  let scans = 0;
  const host: PlanHost = {
    request: async (request) => {
      await sleep(15);
      return okReply(request);
    }
  };
  const watched = withDialogWatch(
    host,
    async () => {
      scans += 1;
      return [];
    },
    { firstScanMs: 10, repeatMs: 10 }
  );
  await watched.request(read);
  await sleep(60);
  // The scan at 10 ms ran; the repeat it scheduled was cleared at 15 ms.
  assert.equal(scans, 1);
});

test("a host error before the first scan is delivered unchanged", async () => {
  const host: PlanHost = {
    request: async () => {
      throw new MotionAgentError(agentError("COMP_NOT_FOUND", "no such comp"));
    }
  };
  const watched = withDialogWatch(host, async () => [dialog], { firstScanMs: 10, repeatMs: 10 });
  await assert.rejects(
    watched.request(read),
    (error) => error instanceof MotionAgentError && error.detail.code === "COMP_NOT_FOUND"
  );
});

test("the wrapper passes session pins, timeouts and cancelMutation through", async () => {
  const seen: { pin: string | undefined; timeoutMs: number | undefined } = {
    pin: undefined,
    timeoutMs: undefined
  };
  const host = {
    cancels: 0,
    async request(request: HostRequest, pin?: string, timeoutMs?: number): Promise<HostReply> {
      seen.pin = pin;
      seen.timeoutMs = timeoutMs;
      return okReply(request);
    },
    cancelMutation(): void {
      this.cancels += 1;
    }
  };
  const watched = withDialogWatch(host, async () => [], { firstScanMs: 10, repeatMs: 10 });
  await watched.request(read, "session-1", 1234);
  assert.equal(seen.pin, "session-1");
  assert.equal(seen.timeoutMs, 1234);
  watched.cancelMutation!();
  assert.equal(host.cancels, 1);
});

// Server level: a host that never answers while a "modal dialog" is open,
// like real AE, and records every request that reaches the host boundary.
class DialogAe implements PlanHost {
  readonly requests: HostRequest[] = [];
  dialog: AeDialog | null = null;
  constructor(readonly inner: FakeAe) {}
  request(input: HostRequest, pin?: string): Promise<HostReply> {
    this.requests.push(structuredClone(input));
    if (this.dialog !== null) return new Promise<HostReply>(() => {});
    return this.inner.request(input, pin);
  }
}
const applies = (ae: DialogAe) => ae.requests.filter((r) => r.method === "applyBatch").length;

async function connect(ae: DialogAe) {
  const scans = { count: 0 };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, {
    templatePaths: { dir: "/nonexistent/templates" },
    scanDialogs: async () => {
      scans.count += 1;
      return ae.dialog === null ? [] : [ae.dialog];
    },
    dialogWatch: { firstScanMs: 10, repeatMs: 10 },
    // The owner's own skills must not change these tests.
    skills: { dir: "/nonexistent/skills" }
  }).connect(serverSide);
  const client = new Client({ name: "dialog-watch-test", version: "0.0.0" });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
  };
  return { call, scans };
}
function plan(inspection: { compId: number; revision: string }, operations: unknown[]): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId: inspection.compId, expectRevision: inspection.revision },
    intent: "Dialog watch test plan",
    assumptions: [],
    operations: operations as EditPlan["operations"]
  };
}
function assertDialogRefusal(refused: { isError: boolean; data: any }, started: number): void {
  assert.equal(refused.isError, true);
  assert.equal(refused.data.error.code, "AE_BUSY");
  assert.equal(
    refused.data.error.message,
    'After Effects is showing a dialog: "Font substitution: Arial"'
  );
  assert.equal(refused.data.error.aeDetail, 'AE dialog open: "Font substitution: Arial"');
  assert.match(refused.data.error.hint, /Nothing was changed by this call/);
  assert.ok(Date.now() - started < 2000, "failed fast, not after the 30 s timeout");
}

test("an open dialog stops a comp plan at its first read; the next call works once it closes", async () => {
  const ae = new DialogAe(new FakeAe());
  const { call, scans } = await connect(ae);
  const inspection = await call("ae_inspect_comp", { compId: 12 });
  const source = plan(inspection.data, [card]);
  scans.count = 0;
  ae.dialog = dialog;
  const started = Date.now();
  const refused = await call("ae_apply_plan", { plan: source });
  assertDialogRefusal(refused, started);
  // The read reached the host and hung; no applyBatch was ever sent, and the
  // server did not scan a second time to explain the error.
  assert.ok(ae.requests.some((r) => r.method === "inspectComp"));
  assert.equal(applies(ae), 0);
  assert.equal(scans.count, 1);
  ae.dialog = null;
  const status = await call("ae_status");
  assert.equal(status.data.connected, true);
  const applied = await call("ae_apply_plan", { plan: source });
  assert.equal(applied.isError, false, JSON.stringify(applied.data));
  assert.equal(applies(ae), 1);
});

test("an open dialog stops a project plan before applyBatch", async () => {
  const ae = new DialogAe(new FakeAe());
  const { call, scans } = await connect(ae);
  const status = await call("ae_status");
  const source = {
    schemaVersion: 1,
    target: { project: true, expectRevision: status.data.projectRevision },
    intent: "Create intro comp",
    assumptions: [],
    operations: [
      { op: "createComp", ref: "intro", size: [1920, 1080], frameRate: 30, durationFrames: 150 }
    ]
  };
  scans.count = 0;
  ae.dialog = dialog;
  const started = Date.now();
  const refused = await call("ae_apply_plan", { plan: source });
  assertDialogRefusal(refused, started);
  assert.ok(ae.requests.some((r) => r.method === "inspectProject"));
  assert.equal(applies(ae), 0);
  assert.equal(scans.count, 1);
  ae.dialog = null;
  const applied = await call("ae_apply_plan", { plan: source });
  assert.equal(applied.isError, false, JSON.stringify(applied.data));
  assert.equal(applies(ae), 1);
});

test("an open dialog stops ae_build_scene at its font read", async () => {
  const ae = new DialogAe(new FakeAe());
  const { call, scans } = await connect(ae);
  const spec: SceneSpec = {
    schemaVersion: 1,
    comp: { name: "Dialog scene", size: [1920, 1080], frameRate: 30, durationFrames: 90 },
    elements: [{ id: "t", type: "text", text: "x", size: 40 }],
    animations: []
  };
  scans.count = 0;
  ae.dialog = dialog;
  const started = Date.now();
  const refused = await call("ae_build_scene", { scene: spec });
  assertDialogRefusal(refused, started);
  assert.ok(ae.requests.some((r) => r.method === "listFonts"));
  assert.equal(applies(ae), 0);
  assert.equal(scans.count, 1);
  ae.dialog = null;
  const built = await call("ae_build_scene", { scene: spec });
  assert.equal(built.isError, false, JSON.stringify(built.data));
  // A scene build applies several plans (fit, layers), all after the dialog closed.
  assert.ok(applies(ae) >= 1);
});

test("ae_status answers fast with the dialog text and its recovery steps", async () => {
  const ae = new DialogAe(new FakeAe());
  const { call } = await connect(ae);
  ae.dialog = dialog;
  const started = Date.now();
  const status = await call("ae_status");
  assert.ok(Date.now() - started < 2000, "answered fast, not after the 30 s timeout");
  assert.equal(status.data.connected, true);
  assert.equal(status.data.error.code, "AE_BUSY");
  assert.equal(status.data.error.aeDetail, 'AE dialog open: "Font substitution: Arial"');
  assert.ok(
    status.data.recovery.some((step: string) => /close the dialog/i.test(step)),
    JSON.stringify(status.data.recovery)
  );
  ae.dialog = null;
  const recovered = await call("ae_status");
  assert.equal(recovered.data.connected, true);
  assert.equal(recovered.data.error, undefined);
});
