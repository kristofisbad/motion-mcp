import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostResult, type HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";

// A project that is closing or opening invalidates its wrappers mid-read:
// every property access can throw "Object is invalid". status() must answer
// anyway, with null (false/0 for flags and counts) for what cannot be read.
function dyingProjectContext(kind: "closed" | "half-dead" | "dead-active-comp") {
  const context = createContext({});
  runInContext(
    `
    var writes = 0;
    function CompItem() {}
    function TextLayer() {}
    function ShapeLayer() {}
    function CameraLayer() {}
    function LightLayer() {}
    var KeyframeInterpolationType = { LINEAR: 1, BEZIER: 2, HOLD: 3 };
    function invalid() { throw new Error("Object is invalid"); }
    function dyingProperty(owner, name) {
      Object.defineProperty(owner, name, { get: invalid, configurable: true });
    }
    var comp = new CompItem();
    var project = { numItems: 3, revision: 7, expressionEngine: "left" };
    var app = { version: "26.5-fake", fonts: { allFonts: [] },
      beginUndoGroup: function () { writes++; }, endUndoGroup: function () { writes++; } };
    var $ = { global: {} };
    `,
    context
  );
  if (kind === "closed") {
    runInContext("Object.defineProperty(app, 'project', { get: invalid });", context);
  } else {
    runInContext("app.project = project;", context);
    if (kind === "half-dead") {
      runInContext(
        `
        dyingProperty(project, "renderQueue");
        dyingProperty(project, "dirty");
        dyingProperty(project, "file");
        dyingProperty(project, "revision");
        dyingProperty(project, "activeItem");
        `,
        context
      );
    } else {
      runInContext(
        `
        project.activeItem = comp;
        for (var name in { id: 1, name: 1, width: 1, height: 1, frameRate: 1, frameDuration: 1,
          duration: 1, time: 1, numLayers: 1, bgColor: 1, workAreaStart: 1, workAreaDuration: 1,
          motionBlur: 1, shutterAngle: 1, shutterPhase: 1 }) dyingProperty(comp, name);
        `,
        context
      );
    }
  }
  runInContext(hostSource(), context);
  function call(): HostResult {
    const value: unknown = JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({ schemaVersion: 1, requestId: "status", method: "status", params: {} })
          ) +
          ")",
        context
      ) as string
    );
    assert.ok(validateHostResult(value));
    return value as HostResult;
  }
  return { call, context };
}

test("status answers when the project wrapper itself is dead", () => {
  const { call, context } = dyingProjectContext("closed");
  const result = call();
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const data = result.data as Record<string, unknown>;
  assert.equal(data.projectOpen, false);
  assert.equal(data.projectItems, 0);
  assert.equal(data.renderQueueItems, 0);
  assert.equal(data.unsavedChanges, false);
  assert.equal(data.projectFilePresent, false);
  assert.equal(data.projectRevision, null);
  assert.equal(data.activeComp, null);
  assert.equal(data.aeVersion, "26.5-fake");
  assert.ok(Array.isArray(data.hostMethods));
  assert.equal(runInContext("writes", context), 0);
});

test("status guards each read: a half-dead project keeps what still reads", () => {
  const { call } = dyingProjectContext("half-dead");
  const result = call();
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const data = result.data as Record<string, unknown>;
  assert.equal(data.projectOpen, true);
  assert.equal(data.projectItems, 3, "numItems still reads");
  assert.equal(data.renderQueueItems, 0, "renderQueue threw");
  assert.equal(data.unsavedChanges, false, "dirty threw");
  assert.equal(data.projectFilePresent, false, "file threw");
  assert.equal(data.projectRevision, null, "revision threw");
  assert.equal(data.activeComp, null, "activeItem threw");
  assert.equal(data.expressionEngine, "left", "expressionEngine still reads");
});

test("status survives a dead active comp wrapper", () => {
  const { call } = dyingProjectContext("dead-active-comp");
  const result = call();
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const data = result.data as Record<string, unknown>;
  assert.equal(data.projectOpen, true);
  assert.equal(data.projectItems, 3);
  assert.equal(data.projectRevision, 7);
  assert.equal(data.activeComp, null, "compSummary threw");
});

test("status still reports a healthy project unchanged", () => {
  const context = createContext({});
  runInContext(
    `
    var writes = 0;
    function CompItem() {}
    function TextLayer() {}
    function ShapeLayer() {}
    function CameraLayer() {}
    function LightLayer() {}
    var KeyframeInterpolationType = { LINEAR: 1, BEZIER: 2, HOLD: 3 };
    var comp = new CompItem();
    comp.id = 12; comp.name = "Native fixture"; comp.width = 1920; comp.height = 1080;
    comp.frameRate = 30; comp.frameDuration = 1 / 30; comp.duration = 2; comp.time = 0;
    comp.numLayers = 0;
    var app = { version: "26.5-fake", fonts: { allFonts: [] },
      project: { numItems: 1, activeItem: comp, renderQueue: { numItems: 2 }, dirty: true,
        file: { fsName: "C:/work/a.aep" }, revision: 7, expressionEngine: "left" },
      beginUndoGroup: function () { writes++; }, endUndoGroup: function () { writes++; } };
    var $ = { global: {} };
    `,
    context
  );
  runInContext(hostSource(), context);
  const value: unknown = JSON.parse(
    runInContext(
      "$.global.AEMotionAgent.execute(" +
        JSON.stringify(
          JSON.stringify({ schemaVersion: 1, requestId: "status", method: "status", params: {} })
        ) +
        ")",
      context
    ) as string
  );
  assert.ok(validateHostResult(value));
  const result = value as HostResult;
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const data = result.data as Record<string, unknown>;
  assert.equal(data.projectOpen, true);
  assert.equal(data.projectItems, 1);
  assert.equal(data.renderQueueItems, 2);
  assert.equal(data.unsavedChanges, true);
  assert.equal(data.projectFilePresent, true);
  assert.equal(data.projectRevision, 7);
  assert.equal(data.expressionEngine, "left");
  const active = data.activeComp as Record<string, unknown>;
  assert.equal(active.id, 12);
  assert.equal(active.name, "Native fixture");
});
