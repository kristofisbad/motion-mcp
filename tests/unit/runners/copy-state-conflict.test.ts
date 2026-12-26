import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { batchProblem, validateHostResult, type HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// A copy is preflighted against the native layers, which do not show earlier
// operations of the same batch: both validators refuse where those operations
// change what the copy finds, before anything is written.
function scene() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  const call = (method: string, params: unknown): HostResult => {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "copy_state", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  };
  const batch = (operations: unknown[]) => ({
    schemaVersion: 1,
    taskId: "copy_state",
    summary: "Copy state check",
    compId: 12,
    expectRevision: call("inspectComp", { compId: 12 }).revision!,
    operations
  });
  const apply = (operations: unknown[]) => call("applyBatch", { batch: batch(operations) });
  const made = apply([rect("card-1"), rect("card-2"), rect("card-3")]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const [a, b, c] = made.createdLayerIds as [number, number, number];
  evaluate("app.project.expressionEngine = 'javascript-1.0'; events.length = 0");
  return { evaluate, batch, apply, a, b, c };
}
const rect = (ref: string) => ({
  op: "createShape",
  ref: ref.replace("-", "_"),
  name: ref,
  shape: "rect",
  size: [100, 100],
  fill: [1, 0, 0],
  position: [200, 200]
});
const OPACITY = "ADBE Transform Group/ADBE Opacity";
const VECTORS = "ADBE Root Vectors Group";
const EFFECTS = "ADBE Effect Parade";
const copy = (from: unknown, to: unknown, properties = ["ADBE Transform Group"]) => ({
  op: "copyAnimation",
  from,
  to,
  properties,
  timing: false,
  expressions: false
});
const blur = (layer: unknown) => ({
  op: "addEffect",
  layer,
  effect: "ADBE Gaussian Blur 2",
  effectRef: null,
  name: null,
  params: []
});
const addFill = (layer: unknown) => ({
  op: "addFill",
  layer,
  group: [1],
  index: 1,
  fill: { color: [0, 1, 0], opacity: 100 }
});
const drive = (layer: unknown, expression: string | null = "50") => ({
  op: "setExpression",
  layer,
  effect: null,
  property: OPACITY.split("/"),
  expression
});
const cards = { comps: [12], match: "card-*" };
type Ids = { a: number; b: number; c: number };

const refused: [string, (ids: Ids) => unknown[]][] = [
  [
    "a fill added to the target",
    ({ a, b }) => [addFill({ id: b }), copy({ id: a }, [{ id: b }], [VECTORS])]
  ],
  [
    "a fill added to the source",
    ({ a, b }) => [addFill({ id: a }), copy({ id: a }, [{ id: b }], [VECTORS])]
  ],
  [
    "an effect added to the target",
    ({ a, b }) => [blur({ id: b }), copy({ id: a }, [{ id: b }], [EFFECTS])]
  ],
  [
    "Position separated on the target",
    ({ a, b }) => [
      { op: "setSeparateDimensions", layer: { id: b }, separate: true },
      copy({ id: a }, [{ id: b }])
    ]
  ],
  [
    "Position separated on the source",
    ({ a, b }) => [
      { op: "setSeparateDimensions", layer: { id: a }, separate: true },
      copy({ id: a }, [{ id: b }], ["ADBE Transform Group/ADBE Position"])
    ]
  ],
  [
    "an expression set on the target",
    ({ a, b }) => [drive({ id: b }), copy({ id: a }, [{ id: b }], [OPACITY])]
  ],
  [
    "an expression set on a layer the pattern matches",
    ({ a, b }) => [drive({ id: b }), copy({ id: a }, cards)]
  ],
  [
    "a rename before a name pattern",
    ({ a, b }) => [
      { op: "rename", layer: { id: b }, name: "background" },
      copy({ id: a }, cards, [OPACITY])
    ]
  ],
  [
    "a duplicate the name pattern matches",
    ({ a, b }) => [
      { op: "duplicate", layer: { id: b }, ref: "dup", name: "card-4" },
      copy({ id: a }, cards, [OPACITY])
    ]
  ],
  [
    "a rename before copyEffects by name pattern",
    ({ a, b }) => [
      { op: "rename", layer: { id: b }, name: "background" },
      { op: "copyEffects", from: { id: a }, to: cards, effects: null, keys: true, replace: false }
    ]
  ],
  [
    "a clone of a layer edited before the duplicate",
    ({ a, b }) => [
      addFill({ id: b }),
      { op: "duplicate", layer: { id: b }, ref: "dup", name: "Dup" },
      copy({ ref: "dup" }, [{ id: a }], [VECTORS])
    ]
  ],
  [
    "shape contents of a layer created in the batch",
    ({ a }) => [rect("fresh"), copy({ id: a }, [{ ref: "fresh" }], [VECTORS])]
  ]
];
for (const [name, operations] of refused)
  test("copy preflight refuses " + name + " and changes nothing", () => {
    const f = scene();
    const operationsList = operations(f);
    const result = f.apply(operationsList);
    const index = operationsList.length - 1;
    assert.equal(result.error?.code, "VALIDATION_FAILED", JSON.stringify(result));
    assert.equal(result.error?.operationIndex, index);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
    // Node refuses the same batch with the same words.
    const node = batchProblem(f.batch(operationsList));
    assert.equal(node?.code, "VALIDATION_FAILED");
    assert.equal(node?.message, result.error?.message);
    assert.equal(node?.operationIndex, index);
  });

const allowed: [string, (ids: Ids) => unknown[]][] = [
  [
    "another property of an edited layer",
    ({ a, b }) => [addFill({ id: b }), blur({ id: b }), copy({ id: a }, [{ id: b }])]
  ],
  [
    "an edited layer that is not part of the copy",
    ({ a, b, c }) => [addFill({ id: c }), copy({ id: a }, [{ id: b }], [VECTORS])]
  ],
  [
    "an origin edited only on its clone",
    ({ a, b }) => [
      { op: "duplicate", layer: { id: b }, ref: "dup", name: "Dup" },
      addFill({ ref: "dup" }),
      copy({ id: a }, [{ id: b }], [VECTORS])
    ]
  ],
  [
    "a name pattern no new layer matches",
    ({ a }) => [rect("frame"), copy({ id: a }, cards, [OPACITY])]
  ]
];
for (const [name, operations] of allowed)
  test("copy still runs with " + name, () => {
    const f = scene();
    const operationsList = operations(f);
    assert.equal(batchProblem(f.batch(operationsList)), undefined);
    const result = f.apply(operationsList);
    assert.equal(result.status, "ok", JSON.stringify(result.error));
  });
