import assert from "node:assert/strict";
import { test } from "node:test";
import {
  batchProblem,
  planProblem,
  type BatchOperation,
  type PlanContext,
  type PlanOperation
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { convertShapesPlans, editPlan, planContext } from "../../fixtures/plans";

// Stage 17 item 15 (D35) at the plan level: structure, compilation and the
// inspection-based refusals. The fixture comp holds one text layer (431);
// other kinds are staged by cloning that layer's state.
function contextWith(layer: Partial<PlanContext["layers"][number]>): PlanContext {
  const context = planContext();
  context.layers = [{ ...context.layers[0]!, ...layer }];
  context.comp.layerCount = context.layers.length;
  return context;
}
function issue(operations: PlanOperation[], context = planContext()) {
  return planProblem(editPlan(context, operations));
}

test("plan structure accepts convertToShapes with and without ref", () => {
  assert.equal(issue([{ op: "convertToShapes", layer: { id: 431 } }]), undefined);
  assert.equal(issue([{ op: "convertToShapes", layer: { id: 431 }, ref: "shapes" }]), undefined);
  // A same-plan created layer can be the source too.
  assert.equal(
    issue([
      {
        op: "createText",
        ref: "title",
        text: "HELLO",
        style: { font: "ArialMT", size: 120, fill: "#FFFFFF" },
        position: [960, 700]
      },
      { op: "convertToShapes", layer: { ref: "title" }, ref: "shapes" }
    ]),
    undefined
  );
});

test("plan structure refuses malformed convertToShapes", () => {
  const cases: [unknown, string][] = [
    [{ op: "convertToShapes" }, "VALIDATION_FAILED"],
    [{ op: "convertToShapes", layer: { id: 431 }, ref: 5 }, "INVALID_VALUE"],
    [{ op: "convertToShapes", layer: { id: 431 }, extra: true }, "VALIDATION_FAILED"],
    [{ op: "convertToShapes", layer: { id: "431" } }, "INVALID_VALUE"]
  ];
  for (const [operation, code] of cases)
    assert.equal(issue([operation as PlanOperation])?.code, code, JSON.stringify(operation));
});

test("compilePlan maps convertToShapes to the batch op, ref null when omitted", () => {
  const context = planContext();
  const plans = convertShapesPlans(context);
  const withRef = compilePlan(editPlan(context, plans.convertTextWithRef!.operations), context);
  assert.deepEqual(withRef.batch.operations[0]!, {
    op: "convertToShapes",
    layer: { id: 431 },
    ref: "shapes"
  });
  const noRef = compilePlan(editPlan(context, plans.convertTextNoRef!.operations), context);
  assert.deepEqual(noRef.batch.operations[0]!, {
    op: "convertToShapes",
    layer: { id: 431 },
    ref: null
  });
});

test("validatePlan accepts a text layer and resolves ref for later operations", () => {
  const context = planContext();
  const plans = convertShapesPlans(context);
  assert.equal(
    validatePlan(editPlan(context, plans.convertTextWithRef!.operations), context),
    undefined
  );
});

test("validatePlan allows inspected footage layers; the host owns the vector check", () => {
  const context = contextWith({ id: 501, type: "footage", textAnimators: null });
  assert.equal(
    validatePlan(editPlan(context, [{ op: "convertToShapes", layer: { id: 501 } }]), context),
    undefined
  );
});

test("validatePlan refuses other layer kinds and locked layers", () => {
  for (const type of ["shape", "null", "precomp", "camera", "light"] as const) {
    const av = type !== "camera" && type !== "light";
    const context = contextWith({
      type,
      lightType: type === "light" ? "spot" : null,
      oneNode: type === "camera" ? false : null,
      textAnimators: null,
      vectors: type === "shape" ? { complete: true, items: [] } : null,
      effects: av ? { complete: true, items: [] } : null,
      maskItems: av ? { complete: true, items: [] } : null
    });
    const problem = validatePlan(
      editPlan(context, [{ op: "convertToShapes", layer: { id: context.layers[0]!.id } }]),
      context
    );
    assert.equal(problem?.code, "UNSUPPORTED", type);
  }
  const locked = contextWith({ locked: true });
  assert.equal(
    validatePlan(editPlan(locked, [{ op: "convertToShapes", layer: { id: 431 } }]), locked)?.code,
    "LAYER_LOCKED"
  );
  const threeD = contextWith({ threeD: true });
  assert.equal(
    validatePlan(editPlan(threeD, [{ op: "convertToShapes", layer: { id: 431 } }]), threeD),
    undefined
  );
});

test("validatePlan refuses a missing layer; compilation refuses duplicate refs", () => {
  const context = planContext();
  assert.equal(
    validatePlan(editPlan(context, [{ op: "convertToShapes", layer: { id: 999 } }]), context)?.code,
    "LAYER_NOT_FOUND"
  );
  assert.throws(
    () =>
      compilePlan(
        editPlan(context, [
          { op: "convertToShapes", layer: { id: 431 }, ref: "a" },
          { op: "convertToShapes", layer: { id: 431 }, ref: "a" }
        ]),
        context
      ),
    /Duplicate created-layer reference/
  );
});

// Regression (review item 1): a same-plan ref source has no inspected native
// state; only a createText ref converts. Other created kinds - including a
// createImage ref, which is raster, never vector - refuse UNSUPPORTED.
test("validatePlan allows a createText ref source and refuses other created refs", () => {
  const context = planContext();
  assert.equal(
    validatePlan(
      editPlan(context, [
        {
          op: "createText",
          ref: "title",
          text: "HELLO",
          style: { font: "ArialMT", size: 120, fill: "#FFFFFF" },
          position: [960, 700]
        },
        { op: "convertToShapes", layer: { ref: "title" }, ref: "shapes" }
      ]),
      context
    ),
    undefined
  );
  const onShape = validatePlan(
    editPlan(context, [
      {
        op: "createShape",
        ref: "card",
        shape: "rect",
        size: [300, 200],
        fill: "#0080FF",
        position: [960, 540]
      },
      { op: "convertToShapes", layer: { ref: "card" } }
    ]),
    context
  );
  assert.equal(onShape?.code, "UNSUPPORTED");
  assert.match(onShape?.message ?? "", /createText/);
});

// Regression (review item 4): every convertToShapes - ref or not - counts
// against limits.createdLayers, in batchProblem and in the host validateBatch
// identically.
test("batchProblem counts every ref-less convertToShapes against limits.createdLayers", () => {
  const operations: BatchOperation[] = [];
  for (let k = 0; k < 100; k += 1)
    operations.push({ op: "convertToShapes", layer: { id: 431 }, ref: null });
  const wire = (ops: BatchOperation[]) => ({
    schemaVersion: 1,
    taskId: "t",
    summary: "s",
    compId: 12,
    expectRevision: "r1-test",
    operations: ops
  });
  assert.equal(batchProblem(wire(operations)), undefined);
  operations.push({ op: "convertToShapes", layer: { id: 431 }, ref: null });
  const problem = batchProblem(wire(operations));
  assert.equal(problem?.code, "LIMIT_EXCEEDED");
  assert.match(problem?.message ?? "", /Too many layers or comps/);
});
