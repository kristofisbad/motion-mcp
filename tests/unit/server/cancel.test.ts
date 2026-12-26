import assert from "node:assert/strict";
import { test } from "node:test";
import { agentError, errorResult, type HostRequest } from "@motion-mcp/contracts";
import { MotionAgentError, cancellable, type PlanHost } from "@motion-mcp/core";

function reply(request: HostRequest) {
  const result = errorResult(request.requestId, agentError("HOST_EXCEPTION", "test"));
  delete result.error;
  result.status = "ok";
  return { hostSessionId: "s", result };
}
const read: HostRequest = { schemaVersion: 1, requestId: "r", method: "status", params: {} };
const write = {
  schemaVersion: 1,
  requestId: "w",
  method: "applyBatch",
  params: { batch: {} }
} as unknown as HostRequest;

test("an aborted call refuses mutations before dispatch but still reads", async () => {
  const sent: string[] = [];
  const host: PlanHost = {
    async request(request) {
      sent.push(request.method);
      return reply(request);
    }
  };
  const controller = new AbortController();
  controller.abort();
  const wrapped = cancellable(host, controller.signal);
  assert.equal((await wrapped.request(read)).result.status, "ok");
  await assert.rejects(
    wrapped.request(write, "s"),
    (error) =>
      error instanceof MotionAgentError &&
      error.detail.code === "CANCELLED" &&
      !error.detail.partialChanges
  );
  assert.deepEqual(sent, ["status"]);
});
test("aborting during a dispatched mutation asks the host to stop once", async () => {
  let cancels = 0,
    finish: (() => void) | undefined;
  const host: PlanHost = {
    request(request) {
      return new Promise((resolve) => (finish = () => resolve(reply(request))));
    },
    cancelMutation() {
      cancels++;
    }
  };
  const controller = new AbortController();
  const pending = cancellable(host, controller.signal).request(write, "s");
  controller.abort();
  finish!();
  await pending;
  controller.signal.dispatchEvent(new Event("abort"));
  assert.equal(cancels, 1);
});
