import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostResult, type HostBatch, type HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// The stub has no AutoCarousel ffx folder, so AC_FFX_ROOT is null like a
// broken install. The refusal must come from preflight, before any write.
const CARDS = `
  for (var c = 0; c < 4; c++) {
    var card = makeLayer("shape"); card.id = 501 + c; card.name = "Card " + c; allLayers.push(card);
  }
`;

test("AutoCarousel without its preset folder is refused in preflight, before earlier operations write", () => {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(CARDS, vm);
  runInContext(hostSource(), vm);
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "carousel_host", method, params });
    const result: unknown = JSON.parse(
      runInContext("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")", vm) as string
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const before = runInContext("events.length", vm) as number;
  const batch = {
    schemaVersion: 1,
    taskId: "carousel_host",
    summary: "Carousel preflight test",
    compId: 12,
    expectRevision: call("inspectComp").revision!,
    operations: [
      { op: "rename", layer: { id: 501 }, name: "Renamed first" },
      {
        op: "ownerAction",
        action: "autocarousel.create",
        targets: [{ id: 501 }, { id: 502 }, { id: 503 }, { id: 504 }],
        ref: null,
        name: null,
        params: {}
      }
    ]
  } as HostBatch;
  const res = call("applyBatch", { batch });
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "UNSUPPORTED");
  assert.equal(res.error?.operationIndex, 1);
  assert.match(res.error?.message ?? "", /preset folder/);
  assert.equal(runInContext("events.length", vm), before, "no native write may happen");
  assert.equal(runInContext("allLayers[1].name", vm), "Card 0");
});
