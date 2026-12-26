import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import {
  HOST_CONTRACT,
  OWNER_ACTIONS,
  OWNER_ACTION_BUNDLES,
  batchProblem,
  findOwnerAction,
  listCoveredOwnerActions,
  normalizeOwnerActionParams,
  ownerActionParamsProblem,
  planOperations,
  planProblem,
  type EditPlan,
  type OwnerAction
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { loadOwnerActionBundles } from "../../../scripts/ae/owner-actions.mjs";
// @ts-expect-error script has no .d.mts declaration file
import { enableOwnerActionInHostSource } from "../../../scripts/ae/run-ae-owner-action.mjs";
import { FakeAe } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { editPlan } from "../../fixtures/plans";

const TEST_ACTION: OwnerAction = {
  id: "test.rig",
  version: 1,
  source: {
    repo: "test-repo",
    commit: "0000000000000000000000000000000000000000",
    files: ["Rig.jsx"]
  },
  description: "Test owner action for 12-1 plumbing.",
  params: [
    { name: "mode", type: "enum", description: "Rig mode", default: "2D", options: ["2D", "3D"] },
    { name: "count", type: "integer", description: "Slot count", default: 4, min: 2, max: 12 },
    { name: "spacing", type: "number", description: "Spacing px", default: 120, min: 0, max: 2000 },
    { name: "loop", type: "boolean", description: "Loop rig", default: true },
    { name: "label", type: "string", description: "Optional tag", default: "rig", maxLength: 16 }
  ],
  minTargets: 2,
  maxTargets: 8,
  covered: true
};

const UNCOVERED_ACTION: OwnerAction = {
  ...TEST_ACTION,
  id: "test.uncovered",
  covered: false
};

const REGISTRY = [TEST_ACTION, UNCOVERED_ACTION];

function runHostBatch(batch: unknown, actions: readonly OwnerAction[] = REGISTRY) {
  const contract = { ...HOST_CONTRACT, ownerActions: actions };
  const source = readFile("apps/ae-panel/jsx/host.jsx");
  void source;
  const hostCode = hostSource().replace(JSON.stringify(HOST_CONTRACT), () =>
    JSON.stringify(contract)
  );
  const sandbox: Record<string, unknown> = {
    $: { global: {} },
    app: { project: { numItems: 0, itemByID: () => null, revision: 1 } }
  };
  runInNewContext(hostCode, sandbox, { filename: "host.jsx" });
  const api = (sandbox.$ as { global: { AEMotionAgent: { execute: (json: string) => string } } })
    .global.AEMotionAgent;
  return JSON.parse(
    api.execute(
      JSON.stringify({
        schemaVersion: 1,
        requestId: "req_owner_1",
        method: "applyBatch",
        params: { batch }
      })
    )
  ) as { status: string; error?: { code: string; operationIndex?: number } };
}

test("autocarousel.create is registered with bounds and AI-facing description", () => {
  assert.ok(OWNER_ACTIONS.some((a) => a.id === "autocarousel.create"));
  const action = findOwnerAction("autocarousel.create");
  assert.ok(action, "autocarousel.create should be registered in OWNER_ACTIONS");
  assert.equal(action.minTargets, 4);
  assert.equal(action.maxTargets, 50);
  assert.match(action.description, /stagger/);
  assert.equal(typeof action.covered, "boolean");
  assert.equal(
    listCoveredOwnerActions([TEST_ACTION, UNCOVERED_ACTION])
      .map((a) => a.id)
      .join(","),
    "test.rig"
  );
});

test("autocarousel.create parameter validation enforces mode, shape, bounds and target count", async () => {
  const action = findOwnerAction("autocarousel.create")!;
  const coveredAction: OwnerAction = { ...action, covered: true };
  assert.equal(ownerActionParamsProblem(coveredAction, {}), null);
  assert.equal(
    ownerActionParamsProblem(coveredAction, {
      mode: "2D",
      shape: "ellipse",
      width: 1300,
      height: 520,
      arc: 180,
      otherScale: 80,
      otherOpacity: 60,
      autoOrient: 2
    }),
    null
  );
  assert.equal(ownerActionParamsProblem(coveredAction, { mode: "4D" })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(coveredAction, { shape: "spiral" })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(coveredAction, { arc: 361 })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(coveredAction, { width: -1 })?.code, "INVALID_VALUE");
  assert.equal(
    ownerActionParamsProblem(coveredAction, { otherOpacity: 101 })?.code,
    "INVALID_VALUE"
  );
  assert.equal(ownerActionParamsProblem(coveredAction, { autoOrient: 6 })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(coveredAction, { autoOrient: 1.5 })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(coveredAction, { unknown: 1 })?.code, "INVALID_VALUE");

  const ae = new FakeAe();
  const c1 = ae.addLayer("shape", "Card 1");
  const c2 = ae.addLayer("shape", "Card 2");
  const c3 = ae.addLayer("shape", "Card 3");
  const c4 = ae.addLayer("shape", "Card 4");
  const planContext = await (await import("@motion-mcp/core")).capturePlanContext(ae, 12);
  const registry = [coveredAction];

  const tooFew = editPlan(planContext, [
    {
      op: "ownerAction",
      action: "autocarousel.create",
      targets: [{ id: c1.id }, { id: c2.id }, { id: c3.id }]
    }
  ]);
  assert.equal(planProblem(tooFew, registry)?.code, "INVALID_VALUE");

  const valid = editPlan(planContext, [
    {
      op: "ownerAction",
      action: "autocarousel.create",
      targets: [{ id: c1.id }, { id: c2.id }, { id: c3.id }, { id: c4.id }],
      ref: "carousel",
      params: { mode: "2D", shape: "linear", spacing: 540 }
    }
  ]);
  assert.equal(planProblem(valid, registry), undefined);
  assert.equal(validatePlan(valid, planContext, registry), undefined);
  const compiled = compilePlan(valid, planContext, registry);
  assert.equal(
    (compiled.batch.operations[0] as { params: Record<string, unknown> }).params.spacing,
    540
  );
  assert.equal(
    (compiled.batch.operations[0] as { params: Record<string, unknown> }).params.mode,
    "2D"
  );
});

test("cascade.create is registered and validates order, loop, delayFrames and targets", async () => {
  const action = findOwnerAction("cascade.create")!;
  assert.ok(action, "cascade.create should be registered in OWNER_ACTIONS");
  assert.equal(action.minTargets, 2);
  assert.equal(action.maxTargets, 50);
  assert.equal(action.covered, true);
  assert.match(action.description, /stagger/);

  const coveredAction: OwnerAction = { ...action, covered: true };
  assert.equal(ownerActionParamsProblem(coveredAction, {}), null);
  assert.equal(
    ownerActionParamsProblem(coveredAction, { order: "center", loop: "wave", delayFrames: 6 }),
    null
  );
  assert.equal(ownerActionParamsProblem(coveredAction, { order: "spiral" })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(coveredAction, { loop: "bounce" })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(coveredAction, { delayFrames: -1 })?.code, "INVALID_VALUE");
  assert.equal(
    ownerActionParamsProblem(coveredAction, { delayFrames: 1001 })?.code,
    "INVALID_VALUE"
  );
  assert.equal(ownerActionParamsProblem(coveredAction, { unknown: 1 })?.code, "INVALID_VALUE");

  const ae = new FakeAe();
  const l1 = ae.addLayer("shape", "Leader");
  const l2 = ae.addLayer("shape", "Follower");
  const planContext = await (await import("@motion-mcp/core")).capturePlanContext(ae, 12);
  const registry = [coveredAction];

  const tooFew = editPlan(planContext, [
    { op: "ownerAction", action: "cascade.create", targets: [{ id: l1.id }] }
  ]);
  assert.equal(planProblem(tooFew, registry)?.code, "INVALID_VALUE");

  const valid = editPlan(planContext, [
    {
      op: "ownerAction",
      action: "cascade.create",
      targets: [{ id: l1.id }, { id: l2.id }],
      ref: "cascade",
      params: { order: "right", loop: "seq", delayFrames: 8 }
    }
  ]);
  assert.equal(planProblem(valid, registry), undefined);
  assert.equal(validatePlan(valid, planContext, registry), undefined);
  const compiled = compilePlan(valid, planContext, registry);
  assert.deepEqual((compiled.batch.operations[0] as { params: Record<string, unknown> }).params, {
    delayFrames: 8,
    loop: "seq",
    order: "right"
  });
});

test("proxrig.create is registered and enforces driverCount and at-least-one-reaction rules", async () => {
  const action = findOwnerAction("proxrig.create")!;
  assert.ok(action, "proxrig.create should be registered in OWNER_ACTIONS");
  assert.equal(action.minTargets, 2);
  assert.equal(action.maxTargets, 50);
  assert.equal(action.covered, true);
  assert.match(action.description, /proximity/);

  const coveredAction: OwnerAction = { ...action, covered: true };
  assert.equal(ownerActionParamsProblem(coveredAction, {}), null);
  assert.equal(
    ownerActionParamsProblem(
      coveredAction,
      { driverCount: 1, position: true, scale: false, rotation: true, opacity: false },
      0,
      3
    ),
    null
  );
  // All reactions false refused before anything runs.
  assert.equal(
    ownerActionParamsProblem(coveredAction, {
      position: false,
      scale: false,
      rotation: false,
      opacity: false
    })?.code,
    "INVALID_VALUE"
  );
  // driverCount >= targetCount refused before anything runs.
  assert.equal(
    ownerActionParamsProblem(coveredAction, { driverCount: 2, scale: true }, 0, 2)?.code,
    "INVALID_VALUE"
  );
  assert.equal(ownerActionParamsProblem(coveredAction, { driverCount: 0 })?.code, "INVALID_VALUE");
  assert.equal(
    ownerActionParamsProblem(coveredAction, { driverCount: 1.5 })?.code,
    "INVALID_VALUE"
  );

  const ae = new FakeAe();
  const d1 = ae.addLayer("shape", "Driver 1");
  const d2 = ae.addLayer("shape", "Driver 2");
  const t1 = ae.addLayer("shape", "Target 1");
  const planContext = await (await import("@motion-mcp/core")).capturePlanContext(ae, 12);
  const registry = [coveredAction];

  const noTargetsLeft = editPlan(planContext, [
    {
      op: "ownerAction",
      action: "proxrig.create",
      targets: [{ id: d1.id }, { id: d2.id }],
      params: { driverCount: 2, scale: true }
    }
  ]);
  assert.equal(planProblem(noTargetsLeft, registry)?.code, "INVALID_VALUE");

  const valid = editPlan(planContext, [
    {
      op: "ownerAction",
      action: "proxrig.create",
      targets: [{ id: d1.id }, { id: d2.id }, { id: t1.id }],
      ref: "prox",
      params: { driverCount: 2, position: true, scale: false }
    }
  ]);
  assert.equal(planProblem(valid, registry), undefined);
  assert.equal(validatePlan(valid, planContext, registry), undefined);
  const compiled = compilePlan(valid, planContext, registry);
  assert.deepEqual((compiled.batch.operations[0] as { params: Record<string, unknown> }).params, {
    driverCount: 2,
    opacity: false,
    position: true,
    rotation: false,
    scale: false
  });
});

test("ownerAction parameter validation enforces types, bounds, options and unknowns", () => {
  assert.equal(ownerActionParamsProblem(TEST_ACTION, {}), null);
  assert.equal(
    ownerActionParamsProblem(TEST_ACTION, {
      mode: "3D",
      count: 6,
      spacing: 12.5,
      loop: false,
      label: "cards"
    }),
    null
  );
  assert.equal(ownerActionParamsProblem(TEST_ACTION, { extra: 1 })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(TEST_ACTION, { mode: "4D" })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(TEST_ACTION, { count: 1 })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(TEST_ACTION, { count: 13 })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(TEST_ACTION, { count: 2.5 })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(TEST_ACTION, { spacing: -1 })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(TEST_ACTION, { spacing: 2001 })?.code, "INVALID_VALUE");
  assert.equal(ownerActionParamsProblem(TEST_ACTION, { loop: "yes" })?.code, "INVALID_VALUE");
  assert.equal(
    ownerActionParamsProblem(TEST_ACTION, { label: "x".repeat(17) })?.code,
    "INVALID_VALUE"
  );
  assert.equal(ownerActionParamsProblem(TEST_ACTION, { label: "a\0b" })?.code, "INVALID_VALUE");
  assert.deepEqual(normalizeOwnerActionParams(TEST_ACTION, { count: 6 }), {
    mode: "2D",
    count: 6,
    spacing: 120,
    loop: true,
    label: "rig"
  });
});

test("planProblem and validatePlan refuse uncovered actions, bad targets and compile deterministically", async () => {
  const ae = new FakeAe();
  const l1 = ae.addLayer("shape", "Card 1");
  const l2 = ae.addLayer("shape", "Card 2");
  const context = await ae.request({
    schemaVersion: 1,
    requestId: "inspect_oa_1",
    method: "inspectComp",
    params: { compId: 12 }
  });
  void context;
  const planContext = await (await import("@motion-mcp/core")).capturePlanContext(ae, 12);

  const uncoveredPlan = editPlan(planContext, [
    { op: "ownerAction", action: "test.uncovered", targets: [{ id: l1.id }, { id: l2.id }] }
  ]);
  assert.equal(planProblem(uncoveredPlan, REGISTRY)?.code, "UNSUPPORTED");
  assert.equal(validatePlan(uncoveredPlan, planContext, REGISTRY)?.code, "UNSUPPORTED");

  const tooFewTargets = editPlan(planContext, [
    { op: "ownerAction", action: "test.rig", targets: [{ id: l1.id }] }
  ]);
  assert.equal(planProblem(tooFewTargets, REGISTRY)?.code, "INVALID_VALUE");

  const dupTargets = editPlan(planContext, [
    { op: "ownerAction", action: "test.rig", targets: [{ id: l1.id }, { id: l1.id }] }
  ]);
  assert.equal(planProblem(dupTargets, REGISTRY)?.code, "INVALID_VALUE");

  const validPlan: EditPlan = editPlan(planContext, [
    {
      op: "ownerAction",
      action: "test.rig",
      targets: [{ id: l1.id }, { id: l2.id }],
      ref: "ctrl",
      params: { count: 5 }
    },
    { op: "setProperty", layer: { ref: "ctrl" }, property: "opacity", value: 80 }
  ]);
  assert.equal(planProblem(validPlan, REGISTRY), undefined);
  assert.equal(validatePlan(validPlan, planContext, REGISTRY), undefined);
  const compiled = compilePlan(validPlan, planContext, REGISTRY);
  assert.deepEqual(compiled.batch.operations[0], {
    action: "test.rig",
    name: null,
    op: "ownerAction",
    params: { count: 5, label: "rig", loop: true, mode: "2D", spacing: 120 },
    ref: "ctrl",
    targets: [{ id: l1.id }, { id: l2.id }]
  });
});

test("Node batchProblem and ES3 host validateBatch agree on ownerAction structural refusals", () => {
  const base = {
    schemaVersion: 1,
    taskId: "task_1",
    summary: "Owner action parity",
    compId: 12,
    expectRevision: "r1-test_1"
  };
  const cases: unknown[] = [
    {
      ...base,
      operations: [
        {
          op: "ownerAction",
          action: "test.uncovered",
          targets: [{ id: 1 }, { id: 2 }],
          ref: null,
          name: null,
          params: {}
        }
      ]
    },
    {
      ...base,
      operations: [
        {
          op: "ownerAction",
          action: "test.rig",
          targets: [{ id: 1 }],
          ref: null,
          name: null,
          params: {}
        }
      ]
    },
    {
      ...base,
      operations: [
        {
          op: "ownerAction",
          action: "test.rig",
          targets: [{ id: 1 }, { id: 2 }],
          ref: null,
          name: null,
          params: { count: 99 }
        }
      ]
    },
    {
      ...base,
      operations: [
        {
          op: "ownerAction",
          action: "test.rig",
          targets: [{ id: 1 }, { id: 2 }],
          ref: null,
          name: null,
          params: { unknown: 1 }
        }
      ]
    }
  ];
  for (const batch of cases) {
    const nodeIssue = batchProblem(batch, REGISTRY);
    const hostReply = runHostBatch(batch, REGISTRY);
    assert.ok(nodeIssue, "Node should reject invalid ownerAction batch");
    assert.equal(hostReply.status, "error");
    assert.equal(hostReply.error?.code, nodeIssue.code);
    assert.equal(hostReply.error?.operationIndex, nodeIssue.operationIndex);
  }
});

test("pinned AutoCarousel core bundle matches git show at pinned commit and is in built host", async () => {
  const root = process.cwd();
  const bundled = await loadOwnerActionBundles(root, OWNER_ACTION_BUNDLES);
  assert.match(bundled, /function acCreateCarouselCore\(comp, cards, options\)/);
  assert.match(bundled, /1306e9d8c42edb022c0cd7f7cb0ce8f91e95d99c/);
  assert.match(bundled, /CASCADE_LIBRARY\.createRigCore = createRigCore/);
  assert.match(bundled, /010de35bb6c6b5c650f80da009cb0341b5e6a7ad/);
  assert.match(bundled, /PROXRIG_LIBRARY\.createRigCore = createRigCore/);
  assert.match(bundled, /fa4ca2d8678031f7ff478a2b8a23bd8626546a3e/);
  const builtHostPath = resolve(root, "dist/ae-panel/jsx/host.jsx");
  if (existsSync(builtHostPath)) {
    const builtHost = await readFile(builtHostPath, "utf8");
    assert.ok(builtHost.includes("function acCreateCarouselCore(comp, cards, options)"));
    assert.ok(builtHost.includes("AC_FFX_ROOT"));
    assert.ok(existsSync(resolve(root, "dist/ae-panel/ffx/Carousel 3D Ellipse.ffx")));
  }
  const { checkOwnerActionCollisions } = await import("../../../scripts/ae/owner-actions.mjs");
  assert.throws(
    () =>
      checkOwnerActionCollisions("(function(contract){ var x = 1; })();", "function fail(){}", [
        { id: "bad", source: "function fail(){}" }
      ]),
    /collides with host\/batch/
  );
  await assert.rejects(
    loadOwnerActionBundles(root, [
      {
        id: "bad",
        repo: "autocarousel",
        commit: "short",
        files: ["AutoCarousel-CEP/jsx/CarouselShared.jsx"]
      }
    ]),
    /40-char commit hash/
  );
  const emptyDir = await mkdtemp(join(tmpdir(), "oa-test-"));
  try {
    const ops = planOperations(
      {
        schemaVersion: 1,
        target: { compId: 12, expectRevision: "r1-x" },
        intent: "test",
        assumptions: [],
        operations: [{ op: "ownerAction", action: "test.rig", targets: [{ id: 1 }, { id: 2 }] }]
      },
      REGISTRY
    );
    assert.equal((ops[0] as { ref: string | null }).ref, null);
  } finally {
    await rm(emptyDir, { recursive: true, force: true });
  }
});

test("checkOwnerActionCollisions catches hoisted var declarations inside top-level blocks", async () => {
  const { checkOwnerActionCollisions } = await import("../../../scripts/ae/owner-actions.mjs");
  // Hoisted var inside if / for / try blocks collides with host/batch scope.
  for (const snippet of [
    "if (true) { var clash = 1; }",
    "for (var clash = 0; clash < 1; clash += 1) {}",
    "try { var clash = 1; } catch (e) {}"
  ]) {
    assert.throws(
      () =>
        checkOwnerActionCollisions("(function(contract){ var clash = 0; })();", "", [
          { id: "bad", source: snippet }
        ]),
      /collides with host\/batch/,
      snippet
    );
  }
  // Hoisted var inside another bundle's block collides across bundles.
  assert.throws(
    () =>
      checkOwnerActionCollisions("(function(contract){})();", "", [
        { id: "a", source: "if (true) { var shared = 1; }" },
        { id: "b", source: "var shared = 2;" }
      ]),
    /collides with bundle "a"/
  );
  // Function-scoped var and catch parameters do not leak to the top-level scope.
  assert.doesNotThrow(() =>
    checkOwnerActionCollisions(
      "(function(contract){ var inner = 1; try {} catch (err) {} })();",
      "",
      [
        {
          id: "ok",
          source: "(function(){ var inner = 2; })(); try {} catch (err) {}"
        }
      ]
    )
  );
});

test("enableOwnerActionInHostSource flips only the target action entry", () => {
  const sample = JSON.stringify({
    ownerActions: [
      {
        id: "autocarousel.create",
        params: [{ name: "mode", options: ["2D", "3D"] }],
        covered: true
      },
      {
        id: "future.action",
        params: [{ name: "nested", note: "has } brace in string" }],
        covered: false
      }
    ]
  });
  // Already-covered target must NOT flip a later uncovered action's flag.
  assert.equal(enableOwnerActionInHostSource(sample, "autocarousel.create"), sample);
  // Uncovered target flips only its own covered flag.
  const flipped = JSON.parse(enableOwnerActionInHostSource(sample, "future.action")) as {
    ownerActions: { id: string; covered: boolean }[];
  };
  assert.equal(flipped.ownerActions[0]!.covered, true);
  assert.equal(flipped.ownerActions[1]!.covered, true);
});
