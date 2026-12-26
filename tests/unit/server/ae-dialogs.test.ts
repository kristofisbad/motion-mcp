import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  agentError,
  validateAgentError,
  type HostReply,
  type HostRequest
} from "@motion-mcp/contracts";
import {
  MotionAgentError,
  parseDialogScan,
  scanAeDialogs,
  type AeDialog,
  type PlanHost
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";

test("the dialog scan keeps dialogs with text and reads anything odd as none", () => {
  assert.deepEqual(
    parseDialogScan(
      '[{"pid":7,"text":"  File not found:\\n  C:\\\\x.png ","window":"Adobe After Effects - a.aep"},{"pid":7,"text":""}]'
    ),
    [{ pid: 7, text: "File not found: C:\\x.png", window: "Adobe After Effects - a.aep" }]
  );
  assert.deepEqual(parseDialogScan('{"pid":3,"text":"Only one","window":""}'), [
    { pid: 3, text: "Only one", window: null }
  ]);
  assert.deepEqual(parseDialogScan(""), []);
  assert.deepEqual(parseDialogScan("not json"), []);
  assert.equal(parseDialogScan(JSON.stringify([{ text: "x".repeat(900) }]))[0]!.text.length, 500);
});

test("the dialog scan runs only on Windows and never throws", async () => {
  let runs = 0;
  const run = async () => {
    runs += 1;
    return '[{"pid":1,"text":"Hello"}]';
  };
  assert.deepEqual(await scanAeDialogs(run, "linux"), []);
  assert.equal(runs, 0);
  assert.deepEqual(await scanAeDialogs(run, "win32"), [{ pid: 1, text: "Hello", window: null }]);
  assert.deepEqual(
    await scanAeDialogs(async () => Promise.reject(new Error("no powershell")), "win32"),
    []
  );
});

class StuckHost implements PlanHost {
  constructor(readonly code: "TIMEOUT" | "AE_BUSY" | "COMP_NOT_FOUND") {}
  async request(_request: HostRequest): Promise<HostReply> {
    throw new MotionAgentError(agentError(this.code, "stuck", { retryable: true }));
  }
}

async function call(host: PlanHost, dialogs: AeDialog[], counter: { scans: number }) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(host, {
    templatePaths: { dir: "/nonexistent/templates" },
    scanDialogs: async () => {
      counter.scans += 1;
      return dialogs;
    }
  }).connect(serverSide);
  const client = new Client({ name: "dialog-test", version: "0.0.0" });
  await client.connect(clientSide);
  const result = (await client.callTool({
    name: "ae_inspect_comp",
    arguments: { compId: 1 }
  })) as { content: { text: string }[]; isError?: boolean };
  return JSON.parse(result.content[0]!.text) as { error: Record<string, unknown> };
}

test("a timeout or busy AE names the dialog AE is showing", async () => {
  const dialog = { pid: 1, text: "Font substitution: Arial", window: null };
  for (const code of ["TIMEOUT", "AE_BUSY"] as const) {
    const counter = { scans: 0 };
    const { error } = await call(new StuckHost(code), [dialog], counter);
    assert.equal(error.code, code);
    assert.equal(error.aeDetail, 'AE dialog open: "Font substitution: Arial"');
    assert.match(String(error.hint), /showing a dialog \("Font substitution: Arial"\)/);
    assert.ok(validateAgentError(error));
    assert.equal(counter.scans, 1);
  }
});

test("other refusals and dialog-free timeouts are left as they are", async () => {
  const counter = { scans: 0 };
  const other = await call(
    new StuckHost("COMP_NOT_FOUND"),
    [{ pid: 1, text: "x", window: null }],
    counter
  );
  assert.equal(other.error.aeDetail, undefined);
  assert.equal(counter.scans, 0);
  const quiet = await call(new StuckHost("TIMEOUT"), [], counter);
  assert.equal(quiet.error.aeDetail, undefined);
  assert.equal(counter.scans, 1);
});
