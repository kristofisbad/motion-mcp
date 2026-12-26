import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  validateHostResult,
  type BatchOperation,
  type HostBatch,
  type HostResult
} from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// Stage 17 (D20 extension): keyed dash, gap and offset slots. The ES3 host
// writes named-ease keys into an active slot, clears the old keys of every slot
// it writes, and a replacement deactivates the keyed slots it drops.
const SPEC = BATCH_CONTRACT.strokeDashes;
const DASH_1 = SPEC.pairs[0]![0];
const GAP_1 = SPEC.pairs[0]![1];
const OFFSET = SPEC.offsetProperty;
const GROUP_PATH =
  'shape.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(2)';
const dashesPath = GROUP_PATH + '.property("' + SPEC.group + '")';
const slotPath = (name: string) => dashesPath + '.property("' + name + '")';
type VectorItem = {
  path: number[];
  matchName: string;
  dashes?: {
    pattern: { dash: number | null; gap: number | null }[];
    offset: number | null;
    keyed: boolean;
    expressionEnabled: boolean;
  };
};
type Inspected = {
  complete: boolean;
  items: VectorItem[];
  keyed?: {
    path: string[];
    vectorPath: number[];
    keys: { value: number; inInterpolation: string; planEase: { ease: string } | null }[];
  }[];
};
function fixture() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  // One shape layer: root group [1] holds a rect and a solid stroke at [1, 2].
  runInContext(
    `var shape = makeLayer("shape"); shape.id = 500; shape.name = "User shape"; shape.selected = false; allLayers.push(shape);
    var g = vectorNode("ADBE Vector Group");
    g.children.push(vectorNode("ADBE Vector Shape - Rect"), vectorNode("ADBE Vector Graphic - Stroke"));
    shape.root.groups.push(g);`,
    vm
  );
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "dash_keys", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  function apply(operations: BatchOperation[]): HostResult {
    const batch = {
      schemaVersion: 1,
      taskId: "dash_keys",
      summary: "Dash keys",
      compId: 12,
      expectRevision: call("inspectComp").revision!,
      operations
    } as HostBatch;
    evaluate("events.length = 0");
    return call("applyBatch", { batch });
  }
  // The seven native slots in native order, always reacquired from the layer root.
  const slots = () =>
    JSON.parse(
      evaluate<string>(
        "(function () { var d = " +
          dashesPath +
          "; var out = []; for (var i = 1; i <= d.numProperties; i += 1) { var s = d.property(i); out.push({ matchName: s.matchName, active: s.canSetExpression === true, value: s.value, numKeys: s.numKeys, times: [], values: [] }); for (var k = 1; k <= s.numKeys; k += 1) { out[out.length - 1].times.push(s.keyTime(k)); out[out.length - 1].values.push(s.keyValue(k)); } } return JSON.stringify(out); })()"
      )
    ) as {
      matchName: string;
      active: boolean;
      value: number;
      numKeys: number;
      times: number[];
      values: number[];
    }[];
  const slot = (name: string) => slots().find((entry) => entry.matchName === name)!;
  const interpolations = (name: string) =>
    evaluate<string>(
      "(function () { var p = " +
        slotPath(name) +
        '; var out = []; for (var i = 1; i <= p.numKeys; i += 1) out.push(p.keyInInterpolationType(i) + "/" + p.keyOutInterpolationType(i)); return out.join(","); })()'
    );
  const inspection = () =>
    call("inspectLayers", { compId: 12, layerIds: [500] }).data as {
      layers: { vectors: Inspected }[];
    };
  const vectors = () => inspection().layers[0]!.vectors;
  const stroke = () => vectors().items.find((item) => item.path.join() === "1,2")!;
  return { evaluate, call, apply, slots, slot, interpolations, vectors, stroke };
}
const patch = (dashes: unknown): BatchOperation =>
  ({ op: "setStroke", layer: { id: 500 }, vector: [1, 2], stroke: { dashes } }) as BatchOperation;
const keys = (values: [number, number, string][]) =>
  values.map(([frame, value, ease]) => ({ frame, value, ease }));

test("ES3 host writes keyed offset and pattern slots and inspection reads them back", () => {
  const f = fixture();
  const result = f.apply([
    patch({
      pattern: [
        {
          dash: keys([
            [0, 6, "linear"],
            [20, 18, "easeOut"]
          ]),
          gap: 4
        }
      ],
      offset: keys([
        [0, 0, "hold"],
        [30, 20, "ease"]
      ])
    })
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  // One undo group around the whole write.
  const events = f.evaluate<string>("events.join()").split(",");
  assert.equal(events[0], "begin");
  assert.equal(events.at(-1), "end");
  // Key count, key times and key values per slot, at the comp's real frame rate.
  const dash = f.slot(DASH_1);
  assert.equal(dash.active, true);
  assert.equal(dash.numKeys, 2);
  assert.deepEqual(dash.times, [0, 20 / 30]);
  assert.deepEqual(dash.values, [6, 18]);
  assert.equal(f.slot(GAP_1).numKeys, 0);
  assert.equal(f.slot(GAP_1).value, 4);
  assert.equal(f.slot(OFFSET).numKeys, 2);
  assert.deepEqual(f.slot(OFFSET).values, [0, 20]);
  // The named eases land on native interpolation types.
  assert.equal(f.interpolations(DASH_1), "linear/linear,linear/bezier");
  assert.equal(f.interpolations(OFFSET), "hold/hold,bezier/bezier");
  // Inspection reports the set as keyed; the stub reads a slot's value as its
  // last static write, so only the unkeyed gap is asserted numerically here.
  const stroke = f.stroke();
  assert.equal(stroke.dashes?.keyed, true);
  assert.equal(stroke.dashes?.expressionEnabled, false);
  assert.equal(typeof stroke.dashes?.pattern[0]!.dash, "number");
  assert.equal(stroke.dashes?.pattern[0]!.gap, 4);
  const keyed = f.vectors().keyed ?? [];
  const keyedPaths = keyed.map((entry) => entry.path.join("/"));
  const shapes = BATCH_CONTRACT.shapes;
  const dashPath: string[] = [
    shapes.root,
    shapes.group,
    shapes.contents,
    shapes.stroke,
    SPEC.group
  ];
  const dashSlotPath = (name: string) => dashPath.concat([name]).join("/");
  assert.ok(keyedPaths.includes(dashSlotPath(DASH_1)), JSON.stringify(keyedPaths));
  assert.ok(keyedPaths.includes(dashSlotPath(OFFSET)), JSON.stringify(keyedPaths));
  const offsetEntry = keyed.find((entry) => entry.path.join("/") === dashSlotPath(OFFSET))!;
  assert.equal(offsetEntry.vectorPath.join(), "1,2");
  assert.deepEqual(
    offsetEntry.keys.map((entry) => entry.value),
    [0, 20]
  );
  assert.deepEqual(
    offsetEntry.keys.map((entry) => entry.planEase?.ease),
    ["hold", "custom"]
  );
});

test("ES3 host replaces keyed dash slots: static values and null clear the old keys", () => {
  const f = fixture();
  let result = f.apply([
    patch({
      pattern: [{ dash: keys([[0, 6, "linear"]]), gap: keys([[0, 2, "linear"]]) }],
      offset: keys([[0, 1, "linear"]])
    })
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.slot(DASH_1).numKeys, 1);
  // A static set: every keyed slot it writes loses its keys first.
  result = f.apply([patch({ pattern: [{ dash: 9, gap: 3 }] })]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.slot(DASH_1).numKeys, 0);
  assert.equal(f.slot(DASH_1).value, 9);
  assert.equal(f.slot(GAP_1).numKeys, 0);
  assert.equal(f.slot(GAP_1).value, 3);
  // The dropped offset slot is inactive and has no keys left.
  assert.equal(f.slot(OFFSET).active, false);
  assert.equal(f.slot(OFFSET).numKeys, 0);
  // A new keyed set replaces the keys wholesale rather than appending.
  result = f.apply([
    patch({
      pattern: [
        {
          dash: keys([
            [0, 4, "ease"],
            [10, 8, "hold"],
            [40, 12, "easeIn"]
          ]),
          gap: 5
        }
      ]
    })
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const dash = f.slot(DASH_1);
  assert.equal(dash.numKeys, 3);
  assert.deepEqual(dash.values, [4, 8, 12]);
  assert.equal(f.interpolations(DASH_1), "bezier/bezier,hold/hold,bezier/linear");
  assert.equal(f.stroke().dashes?.keyed, true);
  assert.equal(f.stroke().dashes?.offset, null);
  // dashes null clears the keyed slots: all seven inactive, no keys anywhere.
  result = f.apply([patch(null)]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(
    f.slots().every((entry) => !entry.active && entry.numKeys === 0),
    true
  );
  assert.equal(f.stroke().dashes, null);
});

test("ES3 host writes keyed dashes onto an added stroke and bounds their frames", () => {
  const f = fixture();
  // A stroke addition carries the same keyed slots as a patch (D20).
  let result = f.apply([
    {
      op: "addStroke",
      layer: { id: 500 },
      group: [1],
      index: 2,
      stroke: {
        color: [0, 0, 0],
        opacity: 100,
        width: 2,
        dashes: {
          pattern: [
            {
              dash: [
                { frame: 0, value: 3, ease: "linear" },
                { frame: 12, value: 9, ease: "ease" }
              ],
              gap: 3
            }
          ]
        }
      }
    } as BatchOperation
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const added =
    '(function () { var p = shape.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(2).property("' +
    SPEC.group +
    '").property("' +
    DASH_1 +
    '"); return p.numKeys + ":" + p.keyValue(2); })()';
  assert.equal(f.evaluate<string>(added), "2:9");
  // An out-of-comp key on the addition refuses before the stroke is created.
  const before = f.call("inspectComp").revision;
  result = f.apply([
    {
      op: "addStroke",
      layer: { id: 500 },
      group: [1],
      index: 2,
      stroke: {
        color: [0, 0, 0],
        opacity: 100,
        width: 2,
        dashes: {
          pattern: [
            {
              dash: [
                { frame: 0, value: 3, ease: "linear" },
                { frame: 90, value: 9, ease: "linear" }
              ],
              gap: 3
            }
          ]
        }
      }
    } as BatchOperation
  ]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "INVALID_VALUE");
  assert.equal(result.error?.partialChanges, false);
  assert.equal(f.call("inspectComp").revision, before);
  assert.equal(f.evaluate<number>("events.length"), 0);
});

test("ES3 host refuses expression-driven and out-of-comp dash keys before any write", () => {
  const f = fixture();
  // A slot the plan does not touch still refuses the whole set when an
  // expression drives it (the set replaces every slot).
  f.evaluate(
    'app.beginUndoGroup("fixture"); ' +
      dashesPath +
      '.addProperty("' +
      OFFSET +
      '"); ' +
      slotPath(OFFSET) +
      ".expressionEnabled = true; app.endUndoGroup();"
  );
  let revision = f.call("inspectComp").revision;
  let result = f.apply([patch({ pattern: [{ dash: 4, gap: 4 }] })]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(result.error?.partialChanges, false);
  // apply() clears the write log, so an empty log is a pre-mutation refusal.
  assert.equal(f.evaluate<number>("events.length"), 0);
  assert.equal(f.call("inspectComp").revision, revision);
  // A key frame beyond the comp duration refuses before mutation.
  f.evaluate("(function () { " + slotPath(OFFSET) + ".expressionEnabled = false; })()");
  revision = f.call("inspectComp").revision;
  result = f.apply([
    patch({
      pattern: [
        {
          dash: keys([
            [0, 4, "linear"],
            [90, 8, "linear"]
          ]),
          gap: 4
        }
      ]
    })
  ]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "INVALID_VALUE");
  assert.equal(result.error?.partialChanges, false);
  assert.equal(f.evaluate<number>("events.length"), 0);
  assert.equal(f.call("inspectComp").revision, revision);
  // Too many keys for one slot is a structural refusal at the batch boundary.
  result = f.apply([
    patch({
      pattern: [
        {
          dash: Array.from({ length: BATCH_CONTRACT.limits.keys + 1 }, (_, index) => ({
            frame: index,
            value: 4,
            ease: "linear"
          })),
          gap: 4
        }
      ]
    })
  ]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "INVALID_VALUE");
});

// Regression (batch review 2, 3): every paint field of a created stroke has its
// own preflight flags, and a duplicate's vector model is a deep copy.
const colorKeys = [
  { frame: 0, value: [1, 0, 0], ease: "linear" },
  { frame: 10, value: [0, 0, 1], ease: "linear" }
];
test("ES3 host keys a created stroke's color without marking its other fields keyed", () => {
  const f = fixture();
  const result = f.apply([
    {
      op: "addStroke",
      layer: { id: 500 },
      group: [1],
      index: 3,
      stroke: { color: [0, 0, 0], opacity: 100, width: 2 }
    },
    { op: "setStroke", layer: { id: 500 }, vector: [1, 3], stroke: { colorKeys } },
    { op: "setStroke", layer: { id: 500 }, vector: [1, 3], stroke: { opacity: 50, width: 4 } }
  ] as BatchOperation[]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
});

test("ES3 host keeps a duplicate's paint flags apart from its original's", () => {
  const f = fixture();
  const result = f.apply([
    { op: "setStroke", layer: { id: 500 }, vector: [1, 2], stroke: { opacity: 80 } },
    { op: "duplicate", layer: { id: 500 }, ref: "copy", name: "Copy" },
    { op: "setStroke", layer: { ref: "copy" }, vector: [1, 2], stroke: { colorKeys } },
    { op: "setStroke", layer: { id: 500 }, vector: [1, 2], stroke: { color: [0, 1, 0] } }
  ] as BatchOperation[]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
});
