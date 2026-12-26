import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostRequest, validateHostResult, type HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// The stub comp is 3840x2160, 30 fps, 2 s (60 frames), displayStartTime 0.
function native() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "ei", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  return { evaluate, call };
}

test("exportInfo reads the saved project, the comp and the display start frame", () => {
  const { evaluate, call } = native();
  // Never saved: projectPath is null.
  let result = call("exportInfo");
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  let data = result.data as Record<string, unknown>;
  assert.equal(data.projectPath, null);
  assert.equal(data.unsavedChanges, false);
  assert.equal(data.sameNameComps, 1);
  assert.equal(data.displayStartFrame, 0);
  assert.deepEqual(data.comp, {
    id: 12,
    name: "Test comp",
    width: 3840,
    height: 2160,
    frameRate: 30,
    durationFrames: 60
  });
  // Saved, dirty, and a display start offset of 4 frames at 30 fps.
  evaluate('app.project.file = new File("C:\\\\work\\\\proj.aep"); app.project.dirty = true;');
  evaluate("comp.displayStartTime = 4 / 30;");
  result = call("exportInfo", { compId: 12 });
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  data = result.data as Record<string, unknown>;
  assert.equal(data.projectPath, "C:\\work\\proj.aep");
  assert.equal(data.unsavedChanges, true);
  assert.equal(data.displayStartFrame, 4);
});

test("projectFile needs no comp and reports the saved path and unsaved changes", () => {
  const { evaluate, call } = native();
  evaluate("app.project.activeItem = null;");
  assert.deepEqual(call("projectFile").data, { projectPath: null, unsavedChanges: false });
  evaluate('app.project.file = new File("C:\\\\work\\\\proj.aep"); app.project.dirty = true;');
  assert.deepEqual(call("projectFile").data, {
    projectPath: "C:\\work\\proj.aep",
    unsavedChanges: true
  });
});

test("exportInfo counts only comps with exactly this name", () => {
  const { evaluate, call } = native();
  evaluate('nativeComp("Test comp", 100, 100, 1, 1, 30);');
  evaluate('nativeComp("Test comp 2", 100, 100, 1, 1, 30);');
  const data = call("exportInfo").data as { sameNameComps: number };
  assert.equal(data.sameNameComps, 2);
  // A stale comp id refuses like every other read.
  const missing = call("exportInfo", { compId: 999999 });
  assert.equal(missing.status, "error");
  assert.equal(missing.error?.code, "COMP_NOT_FOUND");
});

test("exportInfo params validate like the other reads", () => {
  assert.ok(
    validateHostRequest({ schemaVersion: 1, requestId: "r", method: "exportInfo", params: {} })
  );
  assert.ok(
    validateHostRequest({
      schemaVersion: 1,
      requestId: "r",
      method: "exportInfo",
      params: { compId: 12 }
    })
  );
  assert.equal(
    validateHostRequest({
      schemaVersion: 1,
      requestId: "r",
      method: "exportInfo",
      params: { compId: "12" }
    }),
    false
  );
  assert.equal(
    validateHostRequest({
      schemaVersion: 1,
      requestId: "r",
      method: "exportInfo",
      params: { compId: 12, extra: true }
    }),
    false
  );
});
