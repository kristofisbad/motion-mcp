import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { EditPlan, SceneSpec } from "@motion-mcp/contracts";
import {
  askBeforeApplying,
  setAskBeforeApplyingOverride,
  setExpressionsOverride,
  writeAskSetting,
  type AuditEntry,
  type PlanHost
} from "@motion-mcp/core";
import {
  answerApproval,
  currentApprovalTurn,
  onApproval,
  openApprovalTurn,
  panelApproval,
  requestApproval,
  PANEL_CHAT_HEADER,
  PANEL_CHAT_HEADER_VALUE,
  type PendingApproval
} from "../../../apps/ae-panel/src/agent/approval";
import { startMcpHttp, type McpHttpHandle } from "../../../apps/ae-panel/src/bridge/mcp-http";
import {
  callToolOptions,
  APPROVAL_CALL_TIMEOUT_MS
} from "../../../apps/ae-panel/src/agent/api-host";
import {
  createAeMcpServer,
  type ApprovalRequest,
  type ApproveProvider
} from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { card, title } from "../../fixtures/plans";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);

async function connect(
  ae: FakeAe,
  options: { approve?: ApproveProvider; audit?: AuditEntry[] } = {}
) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, {
    templatePaths: { dir: "/nonexistent/templates" },
    ...(options.approve ? { approve: options.approve } : {}),
    ...(options.audit ? { audit: (entry) => void options.audit!.push(entry) } : {}),
    // The owner's own skills must not change these tests.
    skills: { dir: "/nonexistent/skills" }
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
  };
  return { client, call };
}
function plan(inspection: { compId: number; revision: string }, operations: unknown[]): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId: inspection.compId, expectRevision: inspection.revision },
    intent: "MCP test plan",
    assumptions: [],
    operations: operations as EditPlan["operations"]
  };
}
const mutations = (ae: FakeAe) => ae.requests.filter((r) => r.method === "applyBatch").length;
async function waitFor(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !condition(); i++)
    await new Promise((resolve) => setImmediate(resolve));
  assert.ok(condition(), "condition did not arrive");
}
// A provider whose ask waits until the test releases it, one promise per ask.
function manualAsk(asks: ApprovalRequest[]) {
  const releases: ((apply: boolean) => void)[] = [];
  const provider: ApproveProvider = {
    begin: () => (request) => {
      asks.push(request);
      return new Promise<boolean>((resolve) => releases.push(resolve));
    }
  };
  return {
    provider,
    release: (apply: boolean) => {
      const next = releases.shift();
      assert.ok(next, "no ask is waiting");
      next(apply);
    }
  };
}

test("askBeforeApplying reads the switch; writeAskSetting keeps the other keys", () => {
  const dir = mkdtempSync(join(tmpdir(), "ask-settings-"));
  try {
    const file = join(dir, "settings.json");
    assert.equal(askBeforeApplying(file), false, "missing file");
    writeFileSync(file, "{not json");
    assert.equal(askBeforeApplying(file), true, "a damaged file asks (the safe side)");
    writeFileSync(file, JSON.stringify({ expressions: true, claudePath: "C:\\tools\\claude.exe" }));
    assert.equal(askBeforeApplying(file), false, "key absent");
    writeAskSetting(true, file);
    assert.equal(askBeforeApplying(file), true);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
      expressions: true,
      claudePath: "C:\\tools\\claude.exe",
      askBeforeApplying: true
    });
    writeAskSetting(false, file);
    assert.equal(askBeforeApplying(file), false);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
      expressions: true,
      claudePath: "C:\\tools\\claude.exe",
      askBeforeApplying: false
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("approval requests queue in order, answer by id, and abort settles false", async () => {
  const seen: (PendingApproval | null)[] = [];
  let headId: string | null = null;
  // An accessor, so control-flow narrowing cannot freeze the observed head.
  const head = (): PendingApproval | null => seen.at(-1) ?? null;
  const off = onApproval((pending) => {
    seen.push(pending);
    headId = pending?.id ?? null;
  });
  try {
    assert.equal(seen.length, 1);
    assert.equal(seen[0], null, "listener is called at once with the empty queue");
    const first = requestApproval(
      { tool: "ae_apply_plan", intent: "One", changes: 2 },
      new AbortController().signal
    );
    const second = requestApproval(
      { tool: "ae_build_scene", intent: "Build scene S", changes: 5 },
      new AbortController().signal
    );
    assert.deepEqual(head()?.request, { tool: "ae_apply_plan", intent: "One", changes: 2 });
    // Only the head is shown; answering it reveals the next in order.
    answerApproval(headId!, true);
    assert.equal(await first, true);
    assert.deepEqual(head()?.request, {
      tool: "ae_build_scene",
      intent: "Build scene S",
      changes: 5
    });
    answerApproval(headId!, false);
    assert.equal(await second, false);
    assert.equal(head(), null);
    // Abort settles false and clears the bar.
    const controller = new AbortController();
    const third = requestApproval(
      { tool: "ae_apply_plan", intent: "Three", changes: 1 },
      controller.signal
    );
    assert.ok(headId !== null);
    controller.abort();
    assert.equal(await third, false);
    assert.equal(head(), null);
    // An already-aborted signal never queues; unknown ids are ignored.
    const aborted = new AbortController();
    aborted.abort();
    assert.equal(
      await requestApproval({ tool: "ae_apply_plan", intent: "Four", changes: 1 }, aborted.signal),
      false
    );
    assert.equal(head(), null);
    answerApproval("ask-999", true);
    assert.equal(head(), null);
  } finally {
    off();
  }
});

test("server: asking off means no dry run and identical host calls", async () => {
  const baseline = new FakeAe();
  const base = await connect(baseline);
  const inspection = await base.call("ae_inspect_comp");
  const applied = await base.call("ae_apply_plan", { plan: plan(inspection.data, [title]) });
  assert.equal(applied.isError, false);

  const ae = new FakeAe();
  let began = 0;
  const off = await connect(ae, {
    approve: {
      begin: () => {
        began++;
        return null;
      }
    }
  });
  const inspection2 = await off.call("ae_inspect_comp");
  const applied2 = await off.call("ae_apply_plan", { plan: plan(inspection2.data, [title]) });
  assert.equal(applied2.isError, false);
  assert.equal(began, 1, "begin() is read at each plan, and null means not asking");
  assert.deepEqual(
    ae.requests.map((r) => r.method),
    baseline.requests.map((r) => r.method),
    "identical host calls, no extra dry run"
  );
  assert.equal(mutations(ae), 1);
});

test("server: on + Apply dry-runs, asks with intent and count, then applies once", async () => {
  const ae = new FakeAe();
  const audit: AuditEntry[] = [];
  const asks: ApprovalRequest[] = [];
  const { provider, release } = manualAsk(asks);
  const { call } = await connect(ae, { approve: provider, audit });
  const inspection = await call("ae_inspect_comp");
  const auditedBefore = audit.length;
  const pending = call("ae_apply_plan", { plan: plan(inspection.data, [title, card]) });
  await waitFor(() => asks.length === 1);
  assert.deepEqual(asks[0], { tool: "ae_apply_plan", intent: "MCP test plan", changes: 2 });
  // The dry run changed nothing and left no audit entry or applied-plan trace.
  assert.equal(mutations(ae), 0);
  assert.equal(audit.length, auditedBefore);
  release(true);
  const result = await pending;
  assert.equal(result.isError, false);
  assert.equal(result.data.status, "ok");
  assert.equal(mutations(ae), 1, "applied exactly once");
  assert.equal(audit.length, auditedBefore + 1, "only the real call is audited");
});

test("server: a plan with proofFrame is asked about, then proven", async () => {
  const ae = new FakeAe();
  const asks: ApprovalRequest[] = [];
  const { provider, release } = manualAsk(asks);
  const { call } = await connect(ae, { approve: provider });
  const inspection = await call("ae_inspect_comp");
  const pending = call("ae_apply_plan", {
    plan: plan(inspection.data, [title, card]),
    proofFrame: 0
  });
  await waitFor(() => asks.length === 1);
  release(true);
  const result = await pending;
  assert.equal(result.data.status, "ok");
  assert.equal((result.data.data as { proof: { frame: number } }).proof.frame, 0);
});

test("server: on + Skip applies nothing and answers declined, not an error", async () => {
  const ae = new FakeAe();
  const audit: AuditEntry[] = [];
  const asks: ApprovalRequest[] = [];
  const { provider, release } = manualAsk(asks);
  const { call } = await connect(ae, { approve: provider, audit });
  const inspection = await call("ae_inspect_comp");
  const auditedBefore = audit.length;
  const pending = call("ae_apply_plan", { plan: plan(inspection.data, [title]) });
  await waitFor(() => asks.length === 1);
  release(false);
  const result = await pending;
  assert.equal(result.isError, false, "declined is not an error");
  assert.equal(result.data.status, "declined");
  assert.match(result.data.message, /The user chose Skip; nothing was changed\./);
  assert.equal(mutations(ae), 0);
  assert.equal(audit.length, auditedBefore, "no applied-plan audit entry");
});

test("server: an invalid plan is refused by the dry run and never asked", async () => {
  const ae = new FakeAe();
  let asked = 0;
  const { call } = await connect(ae, {
    approve: {
      begin: () => async () => {
        asked++;
        return true;
      }
    }
  });
  const inspection = await call("ae_inspect_comp");
  const raw = await call("ae_apply_plan", {
    plan: {
      ...plan(inspection.data, [title]),
      operations: [{ op: "rawScript", code: "app.quit()" }]
    }
  });
  assert.equal(raw.isError, true);
  const notAPlan = await call("ae_apply_plan", { plan: "app.quit()" });
  assert.equal(notAPlan.isError, true);
  assert.equal(asked, 0, "an invalid plan is never put to the user");
  assert.equal(mutations(ae), 0);
});

test("server: an explicit dryRun is never asked about", async () => {
  const ae = new FakeAe();
  let asked = 0;
  const { call } = await connect(ae, {
    approve: {
      begin: () => async () => {
        asked++;
        return true;
      }
    }
  });
  const inspection = await call("ae_inspect_comp");
  const dry = await call("ae_apply_plan", { plan: plan(inspection.data, [title]), dryRun: true });
  assert.equal(dry.isError, false);
  assert.equal(dry.data.data.dryRun, true);
  assert.equal(asked, 0);
  assert.equal(mutations(ae), 0);
});

test("server: the gate is free while waiting, so ae_status and other calls answer", async () => {
  const ae = new FakeAe();
  const asks: ApprovalRequest[] = [];
  const { provider, release } = manualAsk(asks);
  const { call } = await connect(ae, { approve: provider });
  const inspection = await call("ae_inspect_comp");
  const pending = call("ae_apply_plan", { plan: plan(inspection.data, [title]) });
  await waitFor(() => asks.length === 1);
  const status = await call("ae_status");
  assert.equal(status.isError, false);
  assert.equal(status.data.connected, true);
  assert.equal(status.data.busy, undefined, "a real answer, not the busy report");
  const comps = await call("ae_list_comps");
  assert.equal(comps.isError, false);
  release(false);
  await pending;
});

test("server: closing the client mid-wait aborts the ask and applies nothing", async () => {
  const ae = new FakeAe();
  const seen: (PendingApproval | null)[] = [];
  const off = onApproval((pending) => seen.push(pending));
  try {
    const { client, call } = await connect(ae, {
      approve: {
        begin: () => (request, signal) => requestApproval(request, signal)
      }
    });
    const inspection = await call("ae_inspect_comp");
    const pending = call("ae_apply_plan", { plan: plan(inspection.data, [title]) });
    await waitFor(() => seen.some((entry) => entry !== null));
    await client.close();
    // The transport close aborts the request signal; the queue settles false.
    await waitFor(() => seen.at(-1) === null);
    assert.equal(mutations(ae), 0);
    await pending.catch(() => undefined);
  } finally {
    off();
  }
});

test("server: a comp edited while waiting gets the normal stale refusal", async () => {
  const ae = new FakeAe();
  const edited = ae.addLayer("shape");
  const asks: ApprovalRequest[] = [];
  const { provider, release } = manualAsk(asks);
  const { call } = await connect(ae, { approve: provider });
  const inspection = await call("ae_inspect_comp");
  const pending = call("ae_apply_plan", {
    plan: plan(inspection.data, [
      { op: "setTiming", layer: { id: edited.id }, timing: { startFrame: 3 } }
    ])
  });
  await waitFor(() => asks.length === 1);
  // The owner edits the comp while the panel waits for the answer.
  ae.edit(edited, (layer) => {
    layer.name = "Renamed by the owner";
  });
  release(true);
  const result = await pending;
  assert.equal(result.isError, true);
  assert.equal(result.data.error.code, "STALE_STATE");
  assert.equal(mutations(ae), 0, "the asked call applied nothing");
});

test("server: ae_build_scene asks with the comp name and element count", async () => {
  const ae = new FakeAe();
  ae.fonts = ["ArialMT"];
  const spec: SceneSpec = {
    schemaVersion: 1,
    comp: { name: "Scene test", size: [1920, 1080], frameRate: 30, durationFrames: 90 },
    elements: [
      { id: "bg", type: "solid" },
      { id: "box", type: "shape", shape: "rect", size: [400, 200] }
    ],
    animations: []
  };
  const asks: ApprovalRequest[] = [];
  const { provider, release } = manualAsk(asks);
  const { call } = await connect(ae, { approve: provider });

  const skipped = call("ae_build_scene", { scene: spec });
  await waitFor(() => asks.length === 1);
  assert.deepEqual(asks[0], {
    tool: "ae_build_scene",
    intent: "Build scene Scene test",
    changes: 2
  });
  release(false);
  const declined = await skipped;
  assert.equal(declined.isError, false);
  assert.equal(declined.data.status, "declined");
  assert.equal(mutations(ae), 0);

  const applied = call("ae_build_scene", { scene: spec });
  await waitFor(() => asks.length === 2);
  release(true);
  const built = await applied;
  assert.equal(built.isError, false);
  assert.ok(mutations(ae) > 0, "the approved scene was built");
});

test("mcp-http: only sessions carrying the panel chat header are asked", async (t) => {
  const token = "c".repeat(64); // Test-only fake value, never a real pairing token.
  const ae = new FakeAe();
  const asks: ApprovalRequest[] = [];
  const handle = await startMcpHttp({
    port: 0,
    token,
    host: ae,
    approve: {
      begin: () => async (request) => {
        asks.push(request);
        return false;
      }
    }
  });
  t.after(async () => {
    await handle.close();
  });
  const sdkClient = async (headers: Record<string, string> = {}) => {
    const transport = new StreamableHTTPClientTransport(
      new URL("http://127.0.0.1:" + handle.port + "/mcp"),
      { requestInit: { headers: { authorization: "Bearer " + token, ...headers } } }
    );
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(transport);
    return client;
  };
  const call = async (client: Client, name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
  };

  // The panel's own chat: asked, and Skip declines without applying.
  const chat = await sdkClient({ [PANEL_CHAT_HEADER]: PANEL_CHAT_HEADER_VALUE });
  t.after(() => chat.close());
  const inspection = await call(chat, "ae_inspect_comp", {});
  const declined = await call(chat, "ae_apply_plan", { plan: plan(inspection.data, [title]) });
  assert.equal(declined.isError, false);
  assert.equal(declined.data.status, "declined");
  assert.equal(asks.length, 1);
  assert.equal(mutations(ae), 0);

  // An external session without the header is never asked and applies directly.
  const external = await sdkClient();
  t.after(() => external.close());
  const inspection2 = await call(external, "ae_inspect_comp", {});
  const applied = await call(external, "ae_apply_plan", { plan: plan(inspection2.data, [title]) });
  assert.equal(applied.isError, false);
  assert.equal(applied.data.status, "ok");
  assert.equal(asks.length, 1, "the external session was not asked");
  assert.equal(mutations(ae), 1);
});

test("api-host: the applying tools get a 2 h call timeout, the others the default", () => {
  assert.equal(APPROVAL_CALL_TIMEOUT_MS, 2 * 60 * 60 * 1000);
  assert.deepEqual(callToolOptions("ae_apply_plan"), { timeout: APPROVAL_CALL_TIMEOUT_MS });
  assert.deepEqual(callToolOptions("ae_build_scene"), { timeout: APPROVAL_CALL_TIMEOUT_MS });
  assert.equal(callToolOptions("ae_status"), undefined);
  assert.equal(callToolOptions("ae_render_frame"), undefined);
});

// --- Chat turns: Stop, New chat or a dead client must not leave a bar ---

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitForMs(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("condition did not arrive in time");
    await wait(5);
  }
}
/** A host whose every request takes ms, like a real After Effects. */
function slowHost(ae: FakeAe, ms: number): PlanHost {
  return {
    request: async (request, hostSessionId) => {
      await wait(ms);
      return ae.request(request, hostSessionId);
    }
  };
}
/** The loopback endpoint with the panel's own provider. */
async function startPanelServer(host: PlanHost, t: TestContext, withApprove = true) {
  const token = "c".repeat(64); // Test-only fake value, never a real pairing token.
  const handle = await startMcpHttp({
    port: 0,
    token,
    host,
    ...(withApprove ? { approve: panelApproval } : {})
  });
  t.after(async () => {
    await handle.close();
  });
  return { handle, token };
}
/** An SDK client carrying the panel chat header, against a running endpoint. */
async function connectPanelClient(handle: McpHttpHandle, token: string, t: TestContext) {
  const transport = new StreamableHTTPClientTransport(
    new URL("http://127.0.0.1:" + handle.port + "/mcp"),
    {
      requestInit: {
        headers: {
          authorization: "Bearer " + token,
          [PANEL_CHAT_HEADER]: PANEL_CHAT_HEADER_VALUE
        }
      }
    }
  );
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(transport);
  t.after(() => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
  };
  return { client, transport, call };
}
async function startPanelHttp(host: PlanHost, t: TestContext, withApprove = true) {
  const { handle, token } = await startPanelServer(host, t, withApprove);
  const connected = await connectPanelClient(handle, token, t);
  return { handle, ...connected };
}

test("panelApproval: the switch off means begin() returns null", () => {
  setAskBeforeApplyingOverride(false);
  try {
    assert.equal(panelApproval.begin(), null);
  } finally {
    setAskBeforeApplyingOverride(undefined);
  }
});

test("panelApproval: no open turn declines at once, without ever showing a bar", async () => {
  setAskBeforeApplyingOverride(true);
  const seen: (PendingApproval | null)[] = [];
  const off = onApproval((pending) => seen.push(pending));
  try {
    const ask = panelApproval.begin();
    assert.ok(ask !== null, "the switch is on, so begin() returns an ask function");
    assert.equal(
      await ask(
        { tool: "ae_apply_plan", intent: "No chat", changes: 1 },
        new AbortController().signal
      ),
      false,
      "a tool call from a chat that is not running declines"
    );
    assert.ok(
      seen.every((pending) => pending === null),
      "no bar is ever shown"
    );
  } finally {
    off();
    setAskBeforeApplyingOverride(undefined);
  }
});

test("panelApproval: an ask whose turn has closed resolves false without a bar", async () => {
  setAskBeforeApplyingOverride(true);
  const seen: (PendingApproval | null)[] = [];
  const off = onApproval((pending) => seen.push(pending));
  const closeTurn = openApprovalTurn();
  try {
    // begin() runs where the tool call starts, while the turn is open.
    const ask = panelApproval.begin();
    assert.ok(ask !== null);
    closeTurn(); // Stop, New chat or the client's exit closes the turn mid-call.
    assert.equal(currentApprovalTurn(), null);
    assert.equal(
      await ask(
        { tool: "ae_apply_plan", intent: "Stopped plan", changes: 2 },
        new AbortController().signal
      ),
      false
    );
    assert.ok(
      seen.every((pending) => pending === null),
      "no bar is ever shown"
    );
  } finally {
    off();
    closeTurn();
    setAskBeforeApplyingOverride(undefined);
  }
});

test("turns: a new turn settles the old one's queue; an old close never touches a newer turn", async () => {
  const seen: (PendingApproval | null)[] = [];
  const off = onApproval((pending) => seen.push(pending));
  try {
    const closeFirst = openApprovalTurn();
    const firstTurn = currentApprovalTurn();
    const first = requestApproval(
      { tool: "ae_apply_plan", intent: "One", changes: 1 },
      new AbortController().signal,
      firstTurn
    );
    assert.notEqual(seen.at(-1), null, "the first turn's bar is up");
    // New chat: a new turn opens and settles the old turn's request as false.
    const closeSecond = openApprovalTurn();
    assert.equal(await first, false);
    assert.equal(seen.at(-1), null, "the old bar is cleared");
    const secondTurn = currentApprovalTurn();
    assert.ok(secondTurn !== null && secondTurn !== firstTurn);
    // Closing the OLD turn now must not touch the new one.
    closeFirst();
    assert.equal(currentApprovalTurn(), secondTurn);
    const second = requestApproval(
      { tool: "ae_apply_plan", intent: "Two", changes: 1 },
      new AbortController().signal,
      secondTurn
    );
    assert.notEqual(seen.at(-1), null);
    closeFirst(); // idempotent, and still harmless
    assert.equal(currentApprovalTurn(), secondTurn);
    assert.notEqual(seen.at(-1), null, "the new turn's bar survives the old close");
    // Closing the current turn settles its own requests as false.
    closeSecond();
    assert.equal(await second, false);
    assert.equal(currentApprovalTurn(), null);
    assert.equal(seen.at(-1), null);
    closeSecond(); // idempotent
  } finally {
    off();
  }
});

test("mcp-http: a client that dies mid-dry-run with its turn closed never shows a bar", async (t) => {
  setAskBeforeApplyingOverride(true);
  const ae = new FakeAe();
  const seen: (PendingApproval | null)[] = [];
  const off = onApproval((pending) => seen.push(pending));
  t.after(() => {
    off();
    setAskBeforeApplyingOverride(undefined);
  });
  const { handle, token } = await startPanelServer(slowHost(ae, 150), t);
  const { transport, call } = await connectPanelClient(handle, token, t);
  const inspection = await call("ae_inspect_comp");
  const closeTurn = openApprovalTurn(); // the runner opens the turn on send
  t.after(() => closeTurn());
  // The model's plan call; the client process dies mid dry run (Stop).
  const pending = call("ae_apply_plan", {
    plan: plan(inspection.data, [title])
  }).catch(() => null);
  await wait(60); // mid dry run: each host request takes 150 ms
  await transport.close(); // sockets drop, like a killed claude.exe
  closeTurn(); // the runner notices the exit and closes the turn
  await pending;
  // Synchronization: a gated call from a live client can only complete once
  // the dead call's dry run has released the tool gate, and its question is
  // asked in the same tick as that release — so it has been asked (and
  // declined without a bar) by the time this answer arrives.
  const liveTurn = openApprovalTurn();
  t.after(() => liveTurn());
  const live = await connectPanelClient(handle, token, t);
  await live.call("ae_inspect_comp");
  assert.ok(
    seen.every((pending2) => pending2 === null),
    "no listener ever sees a request"
  );
  assert.equal(mutations(ae), 0, "nothing is applied");
});

test("mcp-http: closing the turn while the bar waits clears it and applies nothing", async (t) => {
  setAskBeforeApplyingOverride(true);
  const ae = new FakeAe();
  const seen: (PendingApproval | null)[] = [];
  const off = onApproval((pending) => seen.push(pending));
  t.after(() => {
    off();
    setAskBeforeApplyingOverride(undefined);
  });
  const { call } = await startPanelHttp(ae, t);
  const inspection = await call("ae_inspect_comp");
  const closeTurn = openApprovalTurn();
  t.after(() => closeTurn());
  const pending = call("ae_apply_plan", { plan: plan(inspection.data, [title]) });
  await waitForMs(() => seen.at(-1) !== null);
  const barId = seen.at(-1)!.id;
  closeTurn(); // Stop, New chat or the client's exit
  assert.equal(seen.at(-1), null, "the bar is cleared");
  const result = await pending;
  assert.equal(result.isError, false);
  assert.equal(result.data.status, "declined");
  answerApproval(barId, true); // a stale bar id answers nothing
  assert.equal(mutations(ae), 0, "nothing is applied");
  assert.equal(currentApprovalTurn(), null);
});

test("mcp-http: an old turn's request never blocks a new turn's request", async (t) => {
  setAskBeforeApplyingOverride(true);
  const ae = new FakeAe();
  const seen: (PendingApproval | null)[] = [];
  const off = onApproval((pending) => seen.push(pending));
  t.after(() => {
    off();
    setAskBeforeApplyingOverride(undefined);
  });
  const { call } = await startPanelHttp(ae, t);
  const inspection = await call("ae_inspect_comp");
  const closeOld = openApprovalTurn();
  const oldPending = call("ae_apply_plan", { plan: plan(inspection.data, [title]) });
  await waitForMs(() => seen.at(-1) !== null);
  const oldBarId = seen.at(-1)!.id;
  // New chat: a new turn opens; the old turn's request settles as false.
  const closeNew = openApprovalTurn();
  t.after(() => {
    closeOld();
    closeNew();
  });
  assert.equal(seen.at(-1), null, "the old bar is cleared");
  const oldResult = await oldPending;
  assert.equal(oldResult.data.status, "declined");
  // The new turn's question is the head now, not blocked by the old request.
  const newPending = call("ae_apply_plan", { plan: plan(inspection.data, [title]) });
  await waitForMs(() => seen.at(-1) !== null);
  const newBar = seen.at(-1)!;
  assert.notEqual(newBar.id, oldBarId);
  assert.deepEqual(newBar.request, { tool: "ae_apply_plan", intent: "MCP test plan", changes: 1 });
  // Apply in the open turn still applies exactly once.
  answerApproval(newBar.id, true);
  const newResult = await newPending;
  assert.equal(newResult.isError, false);
  assert.equal(newResult.data.status, "ok");
  assert.equal(mutations(ae), 1, "only the new turn's plan applied, exactly once");
  closeNew();
  assert.equal(currentApprovalTurn(), null);
});

test("mcp-http: a tool call with no open turn is declined without a bar", async (t) => {
  setAskBeforeApplyingOverride(true);
  const ae = new FakeAe();
  const seen: (PendingApproval | null)[] = [];
  const off = onApproval((pending) => seen.push(pending));
  t.after(() => {
    off();
    setAskBeforeApplyingOverride(undefined);
  });
  const { call } = await startPanelHttp(ae, t);
  const inspection = await call("ae_inspect_comp");
  // No turn is open: no chat is running, so no bar may ever appear.
  const result = await call("ae_apply_plan", { plan: plan(inspection.data, [title]) });
  assert.equal(result.isError, false, "declined is not an error");
  assert.equal(result.data.status, "declined");
  assert.ok(
    seen.every((pending) => pending === null),
    "no bar is ever shown"
  );
  assert.equal(mutations(ae), 0);
});

test("mcp-http: the switch off means no dry run and identical host calls", async (t) => {
  setAskBeforeApplyingOverride(false);
  t.after(() => setAskBeforeApplyingOverride(undefined));
  const baseline = new FakeAe();
  const base = await startPanelHttp(baseline, t, false);
  const baseInspection = await base.call("ae_inspect_comp");
  const baseApplied = await base.call("ae_apply_plan", {
    plan: plan(baseInspection.data, [title])
  });
  assert.equal(baseApplied.isError, false);

  const ae = new FakeAe();
  const seen: (PendingApproval | null)[] = [];
  const off = onApproval((pending) => seen.push(pending));
  t.after(() => off());
  const { call } = await startPanelHttp(ae, t);
  const closeTurn = openApprovalTurn(); // a chat is running; the switch is just off
  t.after(() => closeTurn());
  const inspection = await call("ae_inspect_comp");
  const applied = await call("ae_apply_plan", { plan: plan(inspection.data, [title]) });
  assert.equal(applied.isError, false);
  assert.equal(applied.data.status, "ok");
  assert.ok(
    seen.every((pending) => pending === null),
    "never asked while off"
  );
  assert.deepEqual(
    ae.requests.map((r) => r.method),
    baseline.requests.map((r) => r.method),
    "identical host calls, no extra dry run"
  );
  assert.equal(mutations(ae), 1);
});
