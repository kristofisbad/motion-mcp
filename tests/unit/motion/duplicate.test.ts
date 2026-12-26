import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  EDIT_PLAN_SCHEMA,
  PROPERTY_ALIASES,
  batchProblem,
  planProblem,
  type BatchOperation,
  type HostResult,
  type PlanOperation,
  validateHostResult
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { card, editPlan, planContext } from "../../fixtures/plans";
import { nativeStub } from "../../fixtures/native-stub";
import { hostSource } from "../../fixtures/host-source";
const copy: PlanOperation = { op: "duplicate", layer: { id: 431 }, ref: "copy" };
function native() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const evaluate = (source: string): unknown => runInContext(source, vm) as unknown;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({
      schemaVersion: 1,
      requestId: "duplicate_native",
      method,
      params
    });
    const result: unknown = JSON.parse(
      evaluate("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")") as string
    );
    assert.ok(validateHostResult(result));
    return result;
  }
  const apply = (operations: BatchOperation[]) =>
    call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "duplicate_check",
        summary: "Duplication check",
        compId: 12,
        expectRevision: call("inspectComp").revision!,
        operations
      }
    });
  return { evaluate, apply };
}
for (const name of [undefined, "Explicit copy ✓ 日本"])
  test("duplication compiles one operation with exact/default clone name: " + String(name), () => {
    const context = planContext(),
      before = structuredClone(context),
      plan = editPlan(context, [{ ...copy, ...(name === undefined ? {} : { name }) }]);
    const compiled = compilePlan(plan, context);
    assert.deepEqual(compiled.batch.operations, [{ ...copy, name: name ?? "copy" }]);
    assert.equal(JSON.stringify(compilePlan(plan, context).batch), JSON.stringify(compiled.batch));
    assert.deepEqual(context, before);
  });
for (const [label, operation] of [
  ["missing source", { op: "duplicate", ref: "copy" }],
  ["missing ref", { op: "duplicate", layer: { id: 431 } }],
  ["ambiguous source", { ...copy, layer: { id: 431, ref: "card" } }],
  ["name lookup", { ...copy, layer: { name: "User artwork" } }],
  ["unsafe ref", { ...copy, ref: "constructor" }],
  ["empty name", { ...copy, name: "" }],
  ["unexpected metadata", { ...copy, comment: "override" }],
  ["source-copy option", { ...copy, copySource: true }],
  ["self ref", { ...copy, layer: { ref: "copy" } }],
  ["future ref", { ...copy, layer: { ref: "future" } }]
] as const)
  test("structural duplication refuses " + label + " before dispatch", () => {
    const context = planContext(),
      issue = planProblem({ ...editPlan(context), operations: [operation] });
    assert.ok(issue);
    assert.equal(issue.operationIndex, 0);
    assert.equal(issue.partialChanges, false);
  });
for (const operations of [
  [card, { ...copy, ref: "card" }],
  [copy, copy],
  [copy, { ...card, ref: "copy" }],
  [card, { ...copy, ref: "next", layer: { ref: "next" } }]
] as PlanOperation[][])
  test(
    "created refs remain unique and defined before clone source use: " + JSON.stringify(operations),
    () => {
      assert.equal(planProblem(editPlan(planContext(), operations))?.operationIndex, 1);
    }
  );
test("duplication is published by the shared schema and counts against creation budget", () => {
  const schemas = EDIT_PLAN_SCHEMA.properties.operations as {
    items: {
      oneOf: {
        properties: Record<string, unknown> & { op: { const: string } };
        required: string[];
      }[];
    };
  };
  const schema = schemas.items.oneOf.find((entry) => entry.properties.op.const === "duplicate")!;
  assert.ok(schema);
  assert.deepEqual(schema.required, ["op", "layer", "ref"]);
  const operations = Array.from({ length: BATCH_CONTRACT.limits.createdLayers + 1 }, (_, i) => ({
    ...copy,
    ref: "copy" + i
  }));
  const issue = planProblem(editPlan(planContext(), operations));
  assert.equal(issue?.code, "LIMIT_EXCEEDED");
  assert.equal(issue?.operationIndex, 100);
  assert.equal(
    batchProblem({
      schemaVersion: 1,
      taskId: "budget",
      summary: "Budget",
      compId: 12,
      expectRevision: "r1-before",
      operations: operations.map((op) => ({ ...op, name: op.ref }))
    })?.operationIndex,
    100
  );
});
test("semantic/native duplication refuses a locked source", () => {
  const context = planContext();
  context.layers[0]!.locked = true;
  const issue = validatePlan(editPlan(context, [card, copy]), context);
  assert.equal(issue?.code, "LAYER_LOCKED");
  assert.equal(issue?.operationIndex, 1);
  const f = native();
  f.evaluate("user.locked=true");
  const result = f.apply([
    { op: "rename", layer: { id: 431 }, name: "Must not run" },
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy" }
  ]);
  assert.equal(result.error?.code, "LAYER_LOCKED");
  assert.equal(f.evaluate("events.length"), 0);
});
for (const type of ["camera", "light"] as const)
  test("semantic/native duplication copies a " + type + " but refuses its opacity", () => {
    const context = planContext();
    Object.assign(context.layers[0]!, {
      type,
      lightType: type === "light" ? "spot" : null,
      oneNode: type === "camera" ? false : null,
      effects: null,
      maskItems: null,
      textAnimators: null
    });
    assert.equal(validatePlan(editPlan(context, [copy]), context), undefined);
    const opacity = { op: "setProperty", layer: { id: 431 }, property: "opacity", value: 1 };
    assert.equal(validatePlan(editPlan(context, [opacity as never]), context)?.code, "UNSUPPORTED");
    const f = native();
    f.evaluate(
      `Object.setPrototypeOf(user,${type === "camera" ? "CameraLayer" : "LightLayer"}.prototype)`
    );
    const refused = f.apply([
      {
        op: "setProperty",
        layer: { id: 431 },
        path: ["ADBE Transform Group", "ADBE Opacity"],
        value: 1
      }
    ]);
    assert.equal(refused.error?.code, "UNSUPPORTED");
    assert.equal(f.evaluate("events.length"), 0);
    const result = f.apply([{ op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy" }]);
    assert.equal(result.status, "ok", result.error?.message);
  });
for (const feature of ["expressionEnabled", "dimensionsSeparated", "rovingKeys"] as const)
  test("copy preserves inspected " + feature + " but later property edits still refuse", () => {
    const context = planContext();
    context.layers[0]!.properties[1]![feature] = true;
    assert.equal(validatePlan(editPlan(context, [copy]), context), undefined);
    const issue = validatePlan(
      editPlan(context, [
        copy,
        { op: "setProperty", layer: { ref: "copy" }, property: "position", value: [1, 2] }
      ]),
      context
    );
    assert.equal(issue?.code, "UNSUPPORTED");
    assert.equal(issue?.operationIndex, 1);
  });
test("copy inherits keyed Source Text rather than treating it as empty static text", () => {
  const context = planContext();
  context.layers[0]!.properties.at(-1)!.keys = [{ timeSeconds: 0, value: "First" }];
  assert.equal(validatePlan(editPlan(context, [copy]), context), undefined);
  assert.equal(
    validatePlan(
      editPlan(context, [copy, { op: "setText", layer: { ref: "copy" }, text: "Must refuse" }]),
      context
    )?.operationIndex,
    1
  );
  const f = native();
  f.evaluate("user.sourceText.keys=[{time:0,value:user.sourceText.value}]");
  const result = f.apply([
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy" },
    { op: "setText", layer: { ref: "copy" }, text: "Must refuse" }
  ]);
  assert.equal(result.error?.code, "INVALID_VALUE");
  assert.equal(f.evaluate("events.length"), 0);
});
for (const comment of [
  "User comment",
  "User\nAEMotionAgent:v1 task=prior tpl=old\nTail",
  "AEMotionAgent:v1 task=a\nAEMotionAgent:v1 task=b",
  "User\r\nAEMotionAgent:v1 task=prior\r\nTail",
  "AEMotionAgent:v0 task=old\nMY_AEMotionAgent:v1 task=not_owned\nAEMotionAgent:v1 task=x suffix"
])
  test(
    "native clone reowns only complete current-version lines: " + JSON.stringify(comment),
    () => {
      const f = native();
      f.evaluate("user.comment=" + JSON.stringify(comment));
      const result = f.apply([
        { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy ✓ 日本" }
      ]);
      assert.equal(result.status, "ok", result.error?.message);
      assert.equal(result.createdLayerIds.length, 1);
      assert.deepEqual(result.changedLayerIds, result.createdLayerIds);
      assert.equal(f.evaluate("user.comment"), comment);
      assert.equal(f.evaluate("user.name"), "User artwork");
      assert.equal(f.evaluate("allLayers[0].name"), "Copy ✓ 日本");
      assert.equal(f.evaluate("allLayers[0].id!==user.id"), true);
      const cloned = f.evaluate("allLayers[0].comment") as string;
      const retained = comment
        .split("\n")
        .filter(
          (line) => !/^AEMotionAgent:v1 task=[A-Za-z0-9_-]+( tpl=[A-Za-z0-9_-]+)?\r?$/.test(line)
        )
        .join("\n");
      assert.equal(
        cloned,
        (retained ? retained + "\n" : "") + "AEMotionAgent:v1 task=duplicate_check"
      );
      assert.equal(
        f.evaluate("comp.selectedLayers.length===1&&comp.selectedLayers[0].id===user.id"),
        true
      );
      assert.equal(f.evaluate("groupDepth"), 0);
      assert.deepEqual((result.data as Record<string, unknown>).createdSourceRefs, {});
      assert.deepEqual((result.data as Record<string, unknown>).createdItemIds, []);
    }
  );
test("native copy snapshots keys/timing independently of later source and earlier clone changes", () => {
  const f = native();
  f.evaluate("user.transforms['ADBE Rotate Z'].keys=[{time:0,value:10},{time:0.5,value:70}]");
  const operations: BatchOperation[] = [
    { op: "setTiming", layer: { id: 431 }, timing: { startFrame: 10 } },
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy" },
    { op: "setTiming", layer: { id: 431 }, timing: { startFrame: 40 } },
    { op: "setTiming", layer: { ref: "copy" }, timing: { startFrame: 20 } },
    { op: "duplicate", layer: { ref: "copy" }, ref: "second", name: "Second" },
    { op: "setTiming", layer: { ref: "copy" }, timing: { startFrame: 30 } },
    {
      op: "removeKeyframes",
      layer: { ref: "second" },
      path: PROPERTY_ALIASES.rotation,
      frames: [20, 35]
    },
    { op: "setProperty", layer: { ref: "second" }, path: PROPERTY_ALIASES.rotation, value: 45 }
  ];
  const result = f.apply(operations);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("user.transforms['ADBE Rotate Z'].keyTime(1)"), 40 / 30);
  assert.equal(f.evaluate("allLayers[0].transforms['ADBE Rotate Z'].numKeys"), 0);
  assert.equal(f.evaluate("allLayers[0].transforms['ADBE Rotate Z'].value"), 45);
  assert.equal(f.evaluate("allLayers[1].transforms['ADBE Rotate Z'].keyTime(1)"), 1);
});
test("native cached key snapshots include earlier edits, not later edits to the source", () => {
  const f = native();
  const result = f.apply([
    {
      op: "setKeyframes",
      layer: { id: 431 },
      path: PROPERTY_ALIASES.rotation,
      keys: [
        { frame: 0, value: 10, interpolation: "linear" },
        { frame: 15, value: 70, interpolation: "hold" }
      ]
    },
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy" },
    { op: "removeKeyframes", layer: { id: 431 }, path: PROPERTY_ALIASES.rotation, frames: [0, 15] },
    {
      op: "removeKeyframes",
      layer: { ref: "copy" },
      path: PROPERTY_ALIASES.rotation,
      frames: [0, 15]
    },
    { op: "setProperty", layer: { ref: "copy" }, path: PROPERTY_ALIASES.rotation, value: 45 }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("allLayers[0].transforms['ADBE Rotate Z'].value"), 45);
});
test("cloned custom-speed state remains independent and refuses loss of a copied neighbor", () => {
  const context = planContext(),
    source = { ref: "card" },
    copy = { ref: "copy" };
  const issue = validatePlan(
    editPlan(context, [
      card,
      {
        op: "setKeyframes",
        layer: source,
        property: "rotation",
        keys: [
          {
            frame: 0,
            value: 10,
            ease: "custom",
            incoming: [{ speed: 0, influence: 40 }],
            outgoing: [{ speed: 12, influence: 60 }]
          },
          { frame: 15, value: 70, ease: "linear" }
        ]
      },
      { op: "duplicate", layer: source, ref: "copy" },
      { op: "removeKeyframes", layer: source, property: "rotation", frames: [0, 15] },
      { op: "setTiming", layer: copy, timing: { startFrame: 10 } },
      { op: "removeKeyframes", layer: copy, property: "rotation", frames: [25] }
    ]),
    context
  );
  assert.equal(issue?.code, "INVALID_VALUE");
  assert.equal(issue?.operationIndex, 5);
  assert.match(issue!.message, /outgoing speed/);
});
test("copy inherits parent but not children and deletion/parent cycles use the cloned graph", () => {
  const context = planContext(),
    source = { id: 431 };
  const issue = validatePlan(
    editPlan(context, [
      card,
      { op: "setParent", layer: source, parent: { ref: "card" } },
      copy,
      { op: "delete", layer: { ref: "card" } }
    ]),
    context
  );
  assert.equal(issue?.operationIndex, 3);
  assert.equal(issue?.code, "INVALID_VALUE");
  assert.equal(
    validatePlan(
      editPlan(context, [
        card,
        { op: "setParent", layer: source, parent: { ref: "card" } },
        copy,
        { op: "setParent", layer: { ref: "card" }, parent: { ref: "copy" } }
      ]),
      context
    )?.operationIndex,
    3
  );
});
test("owned original deletion after copying leaves a valid independent ref", () => {
  const context = planContext();
  context.layers[0]!.owned = true;
  assert.equal(
    validatePlan(
      editPlan(context, [
        copy,
        { op: "delete", layer: { id: 431 } },
        { op: "setTiming", layer: { ref: "copy" }, timing: { startFrame: 10 } }
      ]),
      context
    ),
    undefined
  );
  const f = native();
  f.evaluate("user.comment='AEMotionAgent:v1 task=prior'");
  assert.equal(
    f.apply([
      { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy" },
      { op: "delete", layer: { id: 431 } },
      { op: "setTiming", layer: { ref: "copy" }, timing: { startFrame: 10 } }
    ]).status,
    "ok"
  );
  assert.equal(f.evaluate("app.project.layerByID(431)"), null);
});
for (const label of ["duplicate", "duplicate:comment", "duplicate:name"])
  test(
    "native duplicate failure records actual clone IDs before metadata and closes the group: " +
      label,
    () => {
      const f = native();
      f.evaluate("failAt=" + JSON.stringify(label));
      const result = f.apply([
        { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy" },
        { op: "rename", layer: { id: 431 }, name: "Must not run" }
      ]);
      assert.equal(result.status, "partial");
      assert.equal(result.error?.operationIndex, 0);
      assert.equal(result.error?.partialChanges, true);
      assert.equal(result.createdLayerIds.length, label === "duplicate" ? 0 : 1);
      assert.equal(f.evaluate("user.name"), "User artwork");
      assert.equal(f.evaluate("user.comment"), "Never change this");
      assert.equal(
        f.evaluate("comp.selectedLayers.length===1&&comp.selectedLayers[0].id===user.id"),
        true
      );
      assert.equal(f.evaluate("groupDepth"), 0);
    }
  );
for (const returned of [
  "user",
  "null",
  "Object.assign(makeLayer('shape'),{containingComp:{id:99}})"
])
  test("malformed native duplicate identity never reowns an existing layer: " + returned, () => {
    const f = native();
    f.evaluate("user.duplicate=function(){write('duplicate');return " + returned + ";}");
    const result = f.apply([{ op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy" }]);
    assert.equal(result.error?.code, "HOST_EXCEPTION");
    assert.equal(result.status, "partial");
    assert.deepEqual(result.createdLayerIds, []);
    assert.equal(f.evaluate("user.comment"), "Never change this");
    assert.equal(f.evaluate("user.name"), "User artwork");
  });
test("missing existing native duplication API refuses before earlier mutation", () => {
  const f = native();
  f.evaluate("delete user.duplicate");
  const result = f.apply([
    { op: "rename", layer: { id: 431 }, name: "Must not run" },
    { op: "duplicate", layer: { id: 431 }, ref: "copy", name: "Copy" }
  ]);
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(result.error?.operationIndex, 1);
  assert.equal(f.evaluate("events.length"), 0);
});
test("duplication shares native footage without inventorying or retagging it", () => {
  const f = native();
  const created = f.apply([
    {
      op: "createSolid",
      ref: "solid",
      name: "Original",
      size: [64, 48],
      fill: [0.1, 0.2, 0.3],
      position: [10, 20]
    }
  ]);
  const id = created.createdLayerIds[0]!;
  f.evaluate("var sourceBefore=allLayers[0].source.comment;app.project.numItems=10001");
  const result = f.apply([{ op: "duplicate", layer: { id }, ref: "copy", name: "Copy" }]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("allLayers[0].source.id===allLayers[1].source.id"), true);
  assert.equal(f.evaluate("allLayers[0].source.comment===sourceBefore"), true);
  assert.deepEqual((result.data as Record<string, unknown>).createdItemIds, []);
});
