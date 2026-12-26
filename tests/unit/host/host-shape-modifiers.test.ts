import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  batchProblem,
  validateHostResult,
  type BatchOperation,
  type HostBatch,
  type HostResult
} from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// Stage 17 item 7 (D29): the ES3 host adds, patches and removes shape path
// modifiers against the native stub, and inspection reports their params.
const TYPES = BATCH_CONTRACT.shapeModifiers.types;
type VectorItem = {
  path: number[];
  matchName: string;
  modifier?: { type: string; params: Record<string, { value: unknown; keyed: boolean }> };
};
function fixture() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const evaluate = <T = unknown>(source: string): T => runInContext(source, context) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "sm", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  function revision() {
    const result = call("inspectComp", { compId: 12 });
    assert.equal(result.status, "ok");
    return result.revision!;
  }
  function apply(operations: BatchOperation[]): HostResult {
    const batch: HostBatch = {
      schemaVersion: 1,
      taskId: "shape_modifiers",
      summary: "Shape modifiers",
      compId: 12,
      expectRevision: revision(),
      operations
    };
    evaluate("events.length = 0");
    return call("applyBatch", { batch });
  }
  // A created layer's ref lives in its own batch only; later batches address it by id.
  function setup(): number {
    const result = apply([
      {
        op: "createShape",
        ref: "shape",
        name: "Shape",
        shape: "rect",
        size: [200, 120],
        fill: [1, 1, 1],
        position: [300, 300]
      }
    ]);
    assert.equal(result.status, "ok", JSON.stringify(result.error));
    return result.createdLayerIds![0]!;
  }
  function items(id: number): VectorItem[] {
    const result = call("inspectLayers", { compId: 12, layerIds: [id] });
    assert.equal(result.status, "ok", JSON.stringify(result.error));
    const data = result.data as {
      layers: { vectors: { items: VectorItem[]; complete: boolean } }[];
    };
    assert.equal(data.layers[0]!.vectors.complete, true);
    return data.layers[0]!.vectors.items;
  }
  return { evaluate, call, apply, setup, items, revision };
}

const modifier = (
  id: number,
  type: string,
  params: Record<string, unknown>,
  group: number[] = []
): BatchOperation =>
  ({ op: "addShapeModifier", layer: { id }, group, type, params }) as BatchOperation;
const patch = (
  id: number,
  vector: number[],
  type: string,
  params: Record<string, unknown>
): BatchOperation =>
  ({ op: "setShapeModifier", layer: { id }, vector, type, params }) as BatchOperation;
const drop = (id: number, vector: number[]): BatchOperation =>
  ({ op: "removeShapeModifier", layer: { id }, vector }) as BatchOperation;

test("ES3 host appends a modifier at the end of the group and inspects it back", () => {
  const f = fixture();
  const id = f.setup();
  const result = f.apply([
    modifier(id, "repeater", {
      copies: 5,
      offset: 25,
      composite: "above",
      rotation: 45,
      startOpacity: 80
    })
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  // One undo group, closed again.
  const events = f.evaluate<string>("events.join()").split(",");
  assert.equal(events[0], "begin");
  assert.equal(events.at(-1), "end");
  assert.equal(f.evaluate("groupDepth"), 0);
  // Appended at the end of the layer's root contents (group [1] holds the rect + fill).
  const items = f.items(id);
  assert.equal(items.length, 4);
  const added = items[3]!;
  assert.deepEqual(added.path, [2]);
  assert.equal(added.matchName, TYPES.repeater.matchName);
  assert.equal(added.modifier?.type, "repeater");
  assert.equal(added.modifier?.params.copies?.value, 5);
  assert.equal(added.modifier?.params.offset?.value, 25);
  assert.equal(added.modifier?.params.composite?.value, "above");
  assert.equal(added.modifier?.params.rotation?.value, 45);
  assert.equal(added.modifier?.params.startOpacity?.value, 80);
  // Untouched params report AE's defaults, nested ones included.
  assert.deepEqual(added.modifier?.params.scale?.value, [100, 100]);
  assert.equal(added.modifier?.params.endOpacity?.value, 100);
});

test("ES3 host refuses a group path that is not a vector group", () => {
  const f = fixture();
  const id = f.setup();
  const before = f.revision();
  // [1, 1] is the rect geometry, not a group.
  const result = f.apply([modifier(id, "repeater", { copies: 2 }, [1, 1])]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "PROPERTY_NOT_FOUND");
  assert.equal(result.error?.operationIndex, 0);
  assert.equal(result.error?.partialChanges, false);
  assert.equal(f.revision(), before);
});

test("ES3 host patches static params, writes keys and refuses static writes over keys", () => {
  const f = fixture();
  const id = f.setup();
  assert.equal(f.apply([modifier(id, "twist", {}, [1])]).status, "ok");
  const twistPath = f.items(id).at(-1)!.path;
  assert.deepEqual(twistPath, [1, 3]);
  assert.equal(
    f.apply([
      patch(id, twistPath, "twist", {
        angle: [
          { frame: 0, value: 0, ease: "easeOut" },
          { frame: 15, value: 180, ease: "easeIn" }
        ],
        center: [10, -20]
      })
    ]).status,
    "ok"
  );
  const item = f.items(id).at(-1)!;
  assert.equal(item.modifier?.params.angle?.keyed, true);
  assert.deepEqual(item.modifier?.params.center?.value, [10, -20]);
  assert.equal(f.evaluate("allLayers[0].root.groups[0].groups === null"), true);
  const before = f.revision();
  const refused = f.apply([patch(id, twistPath, "twist", { angle: 90 })]);
  assert.equal(refused.error?.code, "INVALID_VALUE");
  assert.equal(f.revision(), before);
});

test("ES3 host removes a modifier and refuses a wrong type or a non-modifier", () => {
  const f = fixture();
  const id = f.setup();
  assert.equal(f.apply([modifier(id, "repeater", { copies: 2 })]).status, "ok");
  const path = f.items(id).at(-1)!.path;
  assert.equal(f.apply([patch(id, path, "twist", { angle: 5 })]).error?.code, "INVALID_VALUE");
  // [1] is the shape group, not a modifier.
  assert.equal(f.apply([drop(id, [1])]).error?.code, "INVALID_VALUE");
  assert.equal(f.apply([drop(id, path)]).status, "ok");
  assert.equal(f.items(id).length, 3);
});

test("ES3 host applies the miter limit rule on Offset Paths", () => {
  const f = fixture();
  const id = f.setup();
  const before = f.revision();
  assert.equal(
    f.apply([modifier(id, "offsetPaths", { amount: 12, lineJoin: "round", miterLimit: 6 })]).error
      ?.code,
    "INVALID_VALUE"
  );
  assert.equal(f.revision(), before);
  assert.equal(
    f.apply([modifier(id, "offsetPaths", { amount: 12, lineJoin: "miter", miterLimit: 6 })]).status,
    "ok"
  );
  const path = f.items(id).at(-1)!.path;
  const item = f.items(id).at(-1)!;
  assert.equal(item.modifier?.params.lineJoin?.value, "miter");
  assert.equal(item.modifier?.params.miterLimit?.value, 6);
  // The known miter join allows a later limit alone...
  assert.equal(f.apply([patch(id, path, "offsetPaths", { miterLimit: 9 })]).status, "ok");
  // ...but not after switching to a non-miter join in the same patch.
  assert.equal(
    f.apply([patch(id, path, "offsetPaths", { lineJoin: "bevel", miterLimit: 9 })]).error?.code,
    "INVALID_VALUE"
  );
});

test("ES3 host refuses unknown, malformed and out-of-range modifier params before mutating", () => {
  const f = fixture();
  const id = f.setup();
  const before = f.revision();
  const cases: [BatchOperation, string][] = [
    [modifier(id, "repeater", { radius: 4 }), "UNSUPPORTED"],
    [modifier(id, "repeater", { copies: -1 }), "INVALID_VALUE"],
    [modifier(id, "repeater", { copies: 2.5 }), "INVALID_VALUE"],
    // Keyed integer params take whole-number key values too (batch review 24).
    [
      modifier(id, "repeater", {
        copies: [
          { frame: 0, value: 2.5, ease: "linear" },
          { frame: 10, value: 4, ease: "linear" }
        ]
      }),
      "INVALID_VALUE"
    ],
    [modifier(id, "repeater", { composite: "sideways" }), "INVALID_VALUE"],
    [modifier(id, "repeater", { position: [0, 0, 0] }), "INVALID_VALUE"],
    [modifier(id, "wigglePaths", { points: "sharp" }), "INVALID_VALUE"],
    // The batch gate names an unknown type before the host preflight sees it.
    [modifier(id, "unknownType", {}), "INVALID_VALUE"]
  ];
  for (const [operation, code] of cases) {
    const result = f.apply([operation]);
    assert.equal(result.status, "error", JSON.stringify(operation));
    assert.equal(
      result.error?.code,
      code,
      JSON.stringify(operation) + " -> " + JSON.stringify(result.error)
    );
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.revision(), before);
  }
});

test("ES3 host refuses an expression-driven or keyed param for a static write", () => {
  const f = fixture();
  const id = f.setup();
  assert.equal(f.apply([modifier(id, "repeater", { copies: 2 })]).status, "ok");
  const path = f.items(id).at(-1)!.path;
  const which: string = "allLayers[0].root.groups[1].properties['ADBE Vector Repeater Copies']";
  f.evaluate(which + ".keys=[{time:0,value:2}]");
  assert.equal(f.apply([patch(id, path, "repeater", { copies: 4 })]).error?.code, "INVALID_VALUE");
  f.evaluate(which + ".keys=[]");
  f.evaluate(which + ".expressionEnabled=true");
  assert.equal(f.apply([patch(id, path, "repeater", { copies: 4 })]).error?.code, "UNSUPPORTED");
});

test("ES3 host adds every supported type with AE's own defaults", () => {
  for (const type of Object.keys(TYPES) as (keyof typeof TYPES)[]) {
    const f = fixture();
    const id = f.setup();
    const result = f.apply([modifier(id, type, {})]);
    assert.equal(result.status, "ok", type + ": " + JSON.stringify(result.error));
    const item = f.items(id).at(-1)!;
    assert.equal(item.matchName, TYPES[type].matchName);
    assert.equal(item.modifier?.type, type);
    for (const [name, param] of Object.entries(TYPES[type].params)) {
      const paramState: { value: unknown; keyed: boolean } | undefined =
        item.modifier?.params[name];
      assert.ok(paramState, type + "." + name + " should be reported");
      assert.equal(paramState.keyed, false);
      if (param.kind === "enum") assert.equal(paramState.value, param.default);
      else assert.deepEqual(paramState.value, param.default);
    }
  }
});

test("ES3 host and Node both cap shape modifiers added by one batch", () => {
  const f = fixture();
  const id = f.setup();
  const before = f.revision();
  const operations = Array.from({ length: BATCH_CONTRACT.limits.shapeModifiersAdded + 1 }, () =>
    modifier(id, "repeater", { copies: 2 })
  );
  const node = batchProblem({
    schemaVersion: 1,
    taskId: "shape_modifiers",
    summary: "Shape modifiers",
    compId: 12,
    expectRevision: before,
    operations
  } as HostBatch);
  assert.equal(node?.code, "LIMIT_EXCEEDED");
  const result = f.apply(operations);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "LIMIT_EXCEEDED", JSON.stringify(result.error));
  assert.equal(result.error?.operationIndex, node?.operationIndex);
  assert.equal(f.revision(), before);
});
