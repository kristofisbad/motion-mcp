import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  batchProblem,
  planProblem,
  validateHostResult,
  type AgentError,
  type BatchOperation,
  type HostResult,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { editPlan, planContext, resourcePlans } from "../../fixtures/plans";
import { nativeStub } from "../../fixtures/native-stub";
import { hostSource } from "../../fixtures/host-source";

const control: PlanOperation = { op: "createNull", ref: "control", position: [100, 120] };
const solid: PlanOperation = {
  op: "createSolid",
  ref: "solid",
  size: [640, 360],
  fill: "#1234AB",
  position: [960, 540]
};
function fixture() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const evaluate = (source: string): unknown => runInContext(source, context) as unknown;
  const call = (method: string, params: unknown = {}): HostResult => {
    const request = JSON.stringify({ schemaVersion: 1, requestId: "resources", method, params });
    const result: unknown = JSON.parse(
      evaluate("$.global.AEMotionAgent.execute(" + JSON.stringify(request) + ")") as string
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  };
  const apply = (operations: BatchOperation[]) =>
    call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "resources",
        summary: "Native source boundary",
        compId: 12,
        expectRevision: call("inspectComp").revision!,
        operations
      }
    });
  return { evaluate, call, apply };
}
type ResourceData = {
  createdRefs: Record<string, number>;
  createdSourceRefs: Record<string, number>;
  createdItemIds: number[];
  createdFolderIds: number[];
  completedOperations: number;
};
for (const [name, plan] of Object.entries(resourcePlans(planContext())))
  test("resource plan compiles deterministically: " + name, () => {
    const before = structuredClone(plan);
    assert.equal(validatePlan(plan, planContext()), undefined);
    const compiled = compilePlan(plan, planContext());
    assert.deepEqual(compiled, compilePlan(plan, planContext()));
    assert.equal(batchProblem(compiled.batch), undefined);
    assert.equal(compiled.batch.operations.length, plan.operations.length);
    assert.deepEqual(plan, before);
  });
test("source creation defaults names, converts exact hex, and keeps explicit pixel sizes", () => {
  const context = planContext();
  const ops = compilePlan(editPlan(context, [control, solid]), context).batch.operations;
  assert.deepEqual(ops[0], { ...control, name: "control" });
  assert.deepEqual(ops[1], { ...solid, name: "solid", fill: [18 / 255, 52 / 255, 171 / 255] });
});
const invalid: [string, unknown, AgentError["code"]][] = [
  ["fractional width", { ...solid, size: [4.5, 4] }, "INVALID_VALUE"],
  ["under native minimum", { ...solid, size: [3, 4] }, "INVALID_VALUE"],
  ["above native maximum", { ...solid, size: [4, 30001] }, "INVALID_VALUE"],
  ["wrong dimensions", { ...solid, size: [4, 4, 4] }, "INVALID_VALUE"],
  ["negative height", { ...solid, size: [4, -4] }, "INVALID_VALUE"],
  [
    "missing solid size",
    { op: "createSolid", ref: "s", fill: "#123456", position: [0, 0] },
    "VALIDATION_FAILED"
  ],
  ["alpha fill", { ...solid, fill: "#12345678" }, "INVALID_VALUE"],
  ["RGB input is not hex", { ...solid, fill: [1, 0, 0] }, "INVALID_VALUE"],
  ["null geometry is not invented", { ...control, size: [100, 100] }, "VALIDATION_FAILED"],
  ["caller pixel aspect is not accepted", { ...solid, pixelAspect: 2 }, "VALIDATION_FAILED"],
  ["caller duration is not accepted", { ...control, duration: 2 }, "VALIDATION_FAILED"],
  ["source reuse is not accepted", { ...solid, sourceId: 999 }, "VALIDATION_FAILED"],
  ["zero ref", { ...control, ref: "" }, "INVALID_VALUE"],
  ["empty name", { ...solid, name: "" }, "INVALID_VALUE"],
  ["wrong position", { ...control, position: [0, 0, 0] }, "INVALID_VALUE"]
];
for (const [label, operation, code] of invalid)
  test("resource plan refuses " + label + " at its original index", () => {
    const plan = editPlan(planContext(), [control]);
    (plan.operations as unknown[]).push(operation);
    assert.equal(planProblem(plan)?.code, code);
    assert.equal(planProblem(plan)?.operationIndex, 1);
  });
for (const [label, operations, code] of [
  ["cross-kind duplicate ref", [control, { ...solid, ref: "control" }], "VALIDATION_FAILED"],
  [
    "use before definition",
    [{ op: "setParent", layer: { id: 431 }, parent: { ref: "control" } }, control],
    "VALIDATION_FAILED"
  ],
  [
    "null is not text",
    [control, { op: "setText", layer: { ref: "control" }, text: "Wrong" }],
    "UNSUPPORTED"
  ],
  [
    "solid is not text",
    [solid, { op: "setTextStyle", layer: { ref: "solid" }, style: { size: 20 } }],
    "UNSUPPORTED"
  ],
  [
    "child must detach first",
    [
      control,
      solid,
      { op: "setParent", layer: { ref: "solid" }, parent: { ref: "control" } },
      { op: "delete", layer: { ref: "control" } }
    ],
    "INVALID_VALUE"
  ],
  [
    "creation budget",
    Array.from({ length: 101 }, (_, i) => ({ ...control, ref: "n" + i })),
    "LIMIT_EXCEEDED"
  ]
] as [string, PlanOperation[], AgentError["code"]][])
  test("ordered resource validation refuses " + label, () => {
    assert.equal(validatePlan(editPlan(planContext(), operations), planContext())?.code, code);
  });
test("ES3 records actual source/folder IDs and native defaults in one group", () => {
  const f = fixture(),
    context = planContext();
  f.evaluate("comp.pixelAspect=1.5");
  const result = f.apply(
    compilePlan(editPlan(context, [control, solid]), context).batch.operations
  );
  assert.equal(result.status, "ok", result.error?.message);
  const data = result.data as ResourceData;
  assert.equal(data.createdItemIds.length, 3);
  assert.equal(data.createdFolderIds.length, 1);
  assert.equal(Object.keys(data.createdSourceRefs).length, 2);
  assert.equal(new Set(data.createdItemIds).size, 3);
  assert.equal(f.evaluate("allLayers[1].nullLayer"), true);
  assert.equal(f.evaluate("allLayers[1].transforms['ADBE Opacity'].value"), 0);
  assert.equal(
    f.evaluate("JSON.stringify(allLayers[0].transforms['ADBE Anchor Point'].value)"),
    "[320,180,0]"
  );
  assert.equal(f.evaluate("allLayers[0].source.pixelAspect"), 1.5);
  assert.equal(f.evaluate("allLayers[0].source.duration"), 0);
  assert.equal(f.evaluate("allLayers[0].source.id"), data.createdSourceRefs.solid);
  assert.equal(
    f.evaluate("allLayers[0].source.comment"),
    "Native source comment\nAEMotionAgent:v1 task=resources"
  );
  assert.equal(
    f.evaluate("solidFolder.comment"),
    "Native folder comment\nAEMotionAgent:v1 task=resources"
  );
  assert.equal(f.evaluate("rootFolder.comment"), "Owner root");
  assert.equal(f.evaluate("user.comment"), "Never change this");
  assert.equal(f.evaluate("user.selected"), true);
  assert.equal(f.evaluate("groupDepth"), 0);
  assert.equal(f.evaluate("events.filter(function(e) {return e==='begin';}).length"), 1);
});
test("ES3 does not tag or rename an existing source folder", () => {
  const f = fixture(),
    context = planContext();
  f.evaluate(
    "solidFolder = new FolderItem(); solidFolder.id=999; solidFolder.name='Owner sources'; solidFolder.comment='Owner note'; nativeItems.push(solidFolder); app.project.numItems=2"
  );
  const result = f.apply(compilePlan(editPlan(context, [solid]), context).batch.operations);
  assert.equal(result.status, "ok", result.error?.message);
  const data = result.data as ResourceData;
  assert.deepEqual(data.createdFolderIds, []);
  assert.equal(data.createdItemIds.length, 1);
  assert.equal(f.evaluate("solidFolder.comment"), "Owner note");
  assert.equal(f.evaluate("solidFolder.name"), "Owner sources");
});
for (const label of ["source:comment", "folder:comment", "position:value"])
  test("partial resource configuration retains identities and selection: " + label, () => {
    const f = fixture(),
      context = planContext();
    f.evaluate("failAt=" + JSON.stringify(label));
    const result = f.apply(compilePlan(editPlan(context, [solid]), context).batch.operations);
    assert.equal(result.status, "partial");
    assert.equal(result.error?.operationIndex, 0);
    assert.equal(result.error?.partialChanges, true);
    const data = result.data as ResourceData;
    assert.equal(data.completedOperations, 0);
    assert.equal(result.createdLayerIds.length, 1);
    assert.equal(data.createdSourceRefs.solid, f.evaluate("allLayers[0].source.id"));
    assert.equal(data.createdItemIds.length, 2);
    assert.equal(data.createdFolderIds.length, 1);
    assert.equal(f.evaluate("user.selected"), true);
    assert.equal(f.evaluate("groupDepth"), 0);
  });
for (const [label, setup, code] of [
  ["inventory", "app.project.numItems=10001", "LIMIT_EXCEEDED"],
  ["missing null API", "comp.layers.addNull=null", "UNSUPPORTED"],
  ["missing solid API", "comp.layers.addSolid=null", "UNSUPPORTED"]
])
  test("ES3 resource preflight refuses " + label + " before any earlier creation", () => {
    const f = fixture(),
      context = planContext();
    f.evaluate(setup!);
    const result = f.apply(
      compilePlan(editPlan(context, [control, solid]), context).batch.operations
    );
    assert.equal(result.error?.code, code);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
    assert.equal(f.evaluate("allLayers.length"), 1);
  });
test("owned solid layer deletion deliberately preserves its backing project item", () => {
  const f = fixture(),
    context = planContext();
  const result = f.apply(
    compilePlan(editPlan(context, [solid, { op: "delete", layer: { ref: "solid" } }]), context)
      .batch.operations
  );
  assert.equal(result.status, "ok", result.error?.message);
  const data = result.data as ResourceData;
  assert.equal(f.evaluate("allLayers.length"), 1);
  assert.equal(f.evaluate("nativeItems.length"), 3);
  assert.equal(data.createdSourceRefs.solid, f.evaluate("nativeItems[2].id"));
});
for (const [label, patch, code] of [
  ["fractional native pixels", { size: [4.5, 4] }, "INVALID_VALUE"],
  ["minimum native pixels", { size: [3, 4] }, "INVALID_VALUE"],
  ["maximum native pixels", { size: [4, 30001] }, "INVALID_VALUE"],
  ["RGB source bounds", { fill: [0, 0, 1.1] }, "INVALID_VALUE"],
  ["source reuse field", { sourceId: 999 }, "VALIDATION_FAILED"]
] as const)
  test("Node/ES3 raw resource schema parity: " + label, () => {
    const f = fixture(),
      context = planContext();
    const operations = compilePlan(editPlan(context, [control, solid]), context).batch.operations;
    Object.assign(operations[1]!, patch);
    const batch = {
      schemaVersion: 1,
      taskId: "resources",
      summary: "Raw resource parity",
      compId: 12,
      expectRevision: f.call("inspectComp").revision!,
      operations
    };
    assert.equal(batchProblem(batch)?.code, code);
    const result = f.call("applyBatch", { batch });
    assert.equal(result.error?.code, code);
    assert.equal(result.error?.operationIndex, 1);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
  });
for (const setup of ["comp.pixelAspect=NaN", "comp.pixelAspect=100.01", "comp.duration=10801"])
  test("native resource timing/PAR refuses before mutation: " + setup, () => {
    const f = fixture(),
      context = planContext();
    f.evaluate(setup);
    const result = f.apply(
      compilePlan(editPlan(context, [control, solid]), context).batch.operations
    );
    assert.equal(result.error?.code, "INVALID_VALUE");
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
  });
test("source inventory guard does not reject source-free plans in large projects", () => {
  const f = fixture();
  f.evaluate("app.project.numItems=10001");
  assert.equal(f.apply([{ op: "rename", layer: { id: 431 }, name: "Explicit edit" }]).status, "ok");
  assert.equal(BATCH_CONTRACT.limits.sourceInventory, 10000);
});
