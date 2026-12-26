import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import {
  callHost,
  hostReloadScript,
  hostScript,
  isHostNotLoaded
} from "@motion-mcp/core/host-call";
import { agentError, errorResult, type HostRequest } from "@motion-mcp/contracts";

const request: HostRequest = { schemaVersion: 1, requestId: "req", method: "status", params: {} };
test("fixed JSX entry receives data, never executable request text", () => {
  let received = "";
  const script = hostScript(request);
  const result = runInNewContext(script, {
    $: {
      global: {
        AEMotionAgent: {
          execute(json: string) {
            received = json;
            return "ok";
          }
        }
      }
    }
  });
  assert.equal(result, "ok");
  assert.deepEqual(JSON.parse(received), request);
  assert.equal(runInNewContext(script, { $: { global: {} } }), "AEMOTIONAGENT_HOST_NOT_LOADED");
});
test("reject executable or extra fields before any evalScript dispatch", async () => {
  let calls = 0;
  const result = await callHost(
    {
      evalScript() {
        calls++;
      }
    },
    { ...request, params: { code: "app.newProject()" } } as unknown as HostRequest
  );
  assert.equal(calls, 0);
  assert.equal(result.error?.code, "VALIDATION_FAILED");
});
for (const raw of [
  "",
  "EvalScript error.",
  "not json",
  "null",
  "{}",
  "AEMOTIONAGENT_HOST_NOT_LOADED"
]) {
  test("host failure is not success: " + JSON.stringify(raw), async () => {
    const result = await callHost(
      {
        evalScript(_script, callback) {
          callback(raw);
        }
      },
      request
    );
    assert.equal(result.status, "error");
    assert.ok(result.error);
    assert.deepEqual(result.createdLayerIds, []);
  });
}
test("host callback correlation rejects another request's result", async () => {
  const wrong = errorResult("other", agentError("NO_ACTIVE_COMP", "No comp"));
  const result = await callHost(
    {
      evalScript(_script, callback) {
        callback(JSON.stringify(wrong));
      }
    },
    request
  );
  assert.equal(result.error?.code, "HOST_EXCEPTION");
});
test("valid host errors are returned intact without retry", async () => {
  let calls = 0;
  const expected = errorResult(request.requestId, agentError("NO_ACTIVE_COMP", "No comp"));
  const result = await callHost(
    {
      evalScript(_script, callback) {
        calls++;
        callback(JSON.stringify(expected));
      }
    },
    request
  );
  assert.deepEqual(result, expected);
  assert.equal(calls, 1);
});
const mutation: HostRequest = {
  schemaVersion: 1,
  requestId: "mutation",
  method: "applyBatch",
  params: {
    batch: {
      schemaVersion: 1,
      taskId: "test",
      summary: "Set opacity",
      compId: 12,
      expectRevision: "r1-test",
      operations: [
        {
          op: "setProperty",
          layer: { id: 431 },
          path: ["ADBE Transform Group", "ADBE Opacity"],
          value: 50
        }
      ]
    }
  }
};
for (const raw of [
  "",
  "EvalScript error.",
  "not json",
  JSON.stringify(errorResult("other", agentError("HOST_EXCEPTION", "Wrong request")))
])
  test("uncertain mutation callback flags unknown changes: " + raw, async () => {
    const result = await callHost(
      {
        evalScript(_script, callback) {
          callback(raw);
        }
      },
      mutation
    );
    assert.equal(result.error?.partialChanges, true);
    assert.match(result.error!.hint, /do not replay/);
  });
test("missing host is a known pre-mutation refusal", async () => {
  const result = await callHost(
    {
      evalScript(_script, callback) {
        callback("AEMOTIONAGENT_HOST_NOT_LOADED");
      }
    },
    mutation
  );
  assert.equal(result.error?.partialChanges, false);
});
test("synchronous mutation dispatch failure preserves uncertainty", async () => {
  const result = await callHost(
    {
      evalScript() {
        throw new Error("Dispatch failed");
      }
    },
    mutation
  );
  assert.equal(result.error?.partialChanges, true);
});
test("trusted partial results preserve failing index, IDs and revision without retry", async () => {
  const expected = {
    ...errorResult(
      "mutation",
      agentError("HOST_EXCEPTION", "Native failure", { partialChanges: true, operationIndex: 1 })
    ),
    status: "partial",
    createdLayerIds: [123],
    revision: "r1-next"
  };
  let calls = 0;
  const result = await callHost(
    {
      evalScript(_script, callback) {
        calls++;
        callback(JSON.stringify(expected));
      }
    },
    mutation
  );
  assert.deepEqual(result, expected);
  assert.equal(calls, 1);
});
test("synchronous CEP exception becomes a structured failure", async () => {
  const result = await callHost(
    {
      evalScript() {
        throw new Error("Native failure");
      }
    },
    request
  );
  assert.equal(result.error?.code, "HOST_EXCEPTION");
});

test("the host reload script is fixed except for the URI-encoded file path", () => {
  const file = "C:/Program Files (x86)/Adobe/CEP/extensions/local.ae-motion-agent/jsx/host.jsx";
  const script = hostReloadScript(file);
  // The path never appears raw: no backslash, quote or space can break out.
  assert.ok(!script.includes(file));
  assert.ok(!/['\\]/.test(script.replace(/^.*decodeURIComponent\(/, "")));
  const evaluated = runInNewContext(script, {
    $: {
      evalFile(path: string) {
        return path;
      }
    },
    decodeURIComponent
  });
  assert.equal(evaluated, file);
  // A path with quotes and non-ASCII round-trips too.
  const odd = "C:/Users/Üser O'Brien/host.jsx";
  const oddScript = hostReloadScript(odd);
  const oddEvaluated = runInNewContext(oddScript, {
    $: {
      evalFile(path: string) {
        return path;
      }
    },
    decodeURIComponent
  });
  assert.equal(oddEvaluated, odd);
});

test("the not-loaded answer is recognised in one place", async () => {
  const notLoaded = await callHost(
    {
      evalScript(_script, callback) {
        callback("AEMOTIONAGENT_HOST_NOT_LOADED");
      }
    },
    request
  );
  assert.equal(isHostNotLoaded(notLoaded), true);
  const other = await callHost(
    {
      evalScript(_script, callback) {
        callback("EvalScript error.");
      }
    },
    request
  );
  assert.equal(isHostNotLoaded(other), false);
  assert.equal(
    isHostNotLoaded(errorResult("req", agentError("UNSUPPORTED", "Something else"))),
    false
  );
});
