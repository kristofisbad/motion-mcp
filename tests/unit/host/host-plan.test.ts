import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  batchProblem,
  temporalKey,
  validateHostResult,
  type BatchOperation,
  type HostBatch,
  type HostResult,
  type PropertyAlias,
  PROPERTY_ALIASES,
  NAMED_EASE_CLASSES
} from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";
const position = PROPERTY_ALIASES.position;
function fixture() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const evaluate = (source: string): unknown => runInContext(source, context) as unknown;
  const call = (method: string, params: unknown = {}): HostResult => {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "plan-host", method, params });
    const result: unknown = JSON.parse(
      evaluate("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")") as string
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  };
  const batch = (operations: BatchOperation[]): HostBatch => ({
    schemaVersion: 1,
    taskId: "plan_host",
    summary: "Plan boundary check",
    compId: 12,
    expectRevision: call("inspectComp").revision!,
    operations
  });
  const apply = (operations: BatchOperation[]) => call("applyBatch", { batch: batch(operations) });
  return { evaluate, call, batch, apply };
}
const create: BatchOperation = {
  op: "createShape",
  ref: "card",
  name: "Card",
  shape: "rect",
  size: [100, 100],
  fill: [0, 0, 1],
  position: [300, 400]
};
for (const property of Object.keys(PROPERTY_ALIASES) as PropertyAlias[])
  for (const ease of NAMED_EASE_CLASSES.slice(2))
    test(
      "ES3 host applies " + property + "/" + ease + " with correct native ease dimensions",
      () => {
        const f = fixture(),
          path = PROPERTY_ALIASES[property],
          value =
            property === "opacity" || property === "rotation"
              ? 50
              : ([100, 200] as [number, number]);
        const result = f.apply([
          {
            op: "setKeyframes",
            layer: { id: 431 },
            path,
            keys: [temporalKey({ frame: 0, value, ease }, path)]
          }
        ]);
        assert.equal(result.status, "ok", result.error?.message);
        assert.equal(f.evaluate("groupDepth"), 0);
        const label = JSON.stringify(path[1]);
        assert.equal(
          f.evaluate("user.transforms[" + label + "].keys[0].incoming"),
          ease === "easeOut" ? "linear" : "bezier"
        );
        assert.equal(
          f.evaluate("user.transforms[" + label + "].keys[0].outgoing"),
          ease === "easeIn" ? "linear" : "bezier"
        );
        assert.equal(
          f.evaluate("user.transforms[" + label + "].keys[0].incomingEase.length"),
          property === "scale" ? 3 : 1
        );
        assert.equal(f.evaluate("user.transforms[" + label + "].keys[0].incomingEase[0].speed"), 0);
        assert.equal(
          f.evaluate("user.transforms[" + label + "].keys[0].incomingEase[0].influence"),
          100 / 3
        );
        assert.equal(f.evaluate("user.transforms[" + label + "].keys[0].autoBezier"), false);
        assert.equal(f.evaluate("user.transforms[" + label + "].keys[0].continuous"), false);
      }
    );
test("local-preserving parenting and detaching do not rewrite native transform values or user comments", () => {
  const f = fixture(),
    before = f.evaluate("JSON.stringify(user.transforms['ADBE Position'].value)");
  const result = f.apply([
    create,
    { op: "setParent", layer: { id: 431 }, parent: { ref: "card" }, keep: "values" }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("user.parent.id"), result.createdLayerIds[0]);
  assert.equal(f.evaluate("JSON.stringify(user.transforms['ADBE Position'].value)"), before);
  assert.equal(f.evaluate("user.comment"), "Never change this");
  assert.equal(f.evaluate("user.selected"), true);
  assert.equal(
    f.apply([{ op: "setParent", layer: { id: 431 }, parent: null, keep: "values" }]).status,
    "ok"
  );
  assert.equal(f.evaluate("user.parent"), null);
});
for (const comment of [
  "Never change this",
  "MY_AEMotionAgent:v1 task=other",
  "AEMotionAgent:v0 task=old",
  "AEMotionAgent:v1 task=owned suffix"
])
  test("native deletion refuses non-exact ownership " + comment, () => {
    const f = fixture();
    f.evaluate("user.comment=" + JSON.stringify(comment));
    const result = f.apply([create, { op: "delete", layer: { id: 431 } }]);
    assert.equal(result.error?.code, "UNSUPPORTED");
    assert.equal(result.error?.operationIndex, 1);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
    assert.equal(f.evaluate("allLayers.length"), 1);
  });
for (const label of ["order:before", "delete"])
  test(
    "partial failure before a planned deletion restores every actually surviving selected ID: " +
      label,
    () => {
      const f = fixture();
      f.evaluate("user.comment='AEMotionAgent:v1 task=owned';failAt=" + JSON.stringify(label));
      const result = f.apply([
        create,
        { op: "setOrder", layer: { id: 431 }, index: 1 },
        { op: "delete", layer: { id: 431 } }
      ]);
      assert.equal(result.status, "partial");
      assert.equal(result.error?.operationIndex, label === "delete" ? 2 : 1);
      assert.equal(f.evaluate("app.project.layerByID(431) === user"), true);
      assert.equal(f.evaluate("user.selected"), true);
      assert.equal(f.evaluate("comp.selectedLayers.length"), 1);
      assert.equal(f.evaluate("groupDepth"), 0);
    }
  );
for (const operation of [
  { op: "setProperty", layer: { id: 431 }, path: PROPERTY_ALIASES.rotation, value: 45 },
  {
    op: "setKeyframes",
    layer: { id: 431 },
    path: PROPERTY_ALIASES.rotation,
    keys: [{ frame: 0, value: 45, interpolation: "linear" }]
  },
  { op: "removeKeyframes", layer: { id: 431 }, path: PROPERTY_ALIASES.rotation, frames: [0] },
  { op: "setText", layer: { id: 431 }, text: "Static text" },
  { op: "setTextStyle", layer: { id: 431 }, style: { size: 96 } },
  { op: "rename", layer: { id: 431 }, name: "Renamed target" },
  { op: "setParent", layer: { id: 431 }, parent: null, keep: "values" }
] as BatchOperation[])
  for (const fail of [false, true])
    test(
      "native edit-only selection side effect restores captured IDs within one group: " +
        operation.op +
        (fail ? " / partial" : ""),
      () => {
        const f = fixture();
        f.evaluate(
          "var other=makeLayer('shape');allLayers.unshift(other);other.selected=true;user.selected=false;function nativeSelect(){other.selected=false;user.selected=true;}"
        );
        let label: string;
        if (operation.op === "rename") {
          label = "rename";
          f.evaluate(
            "var oldName=user.name;Object.defineProperty(user,'name',{get:function(){return oldName;},set:function(value){nativeSelect();write('rename');oldName=value;}});"
          );
        } else {
          let object: string, method: string;
          if (operation.op === "setParent") {
            object = "user";
            method = "setParentWithJump";
            label = "parent";
          } else if (operation.op === "setText" || operation.op === "setTextStyle") {
            object = "user.sourceText";
            method = "setValue";
            label = "text:value";
          } else {
            object = "user.transforms['ADBE Rotate Z']";
            method =
              operation.op === "setKeyframes"
                ? "setValueAtTime"
                : operation.op === "removeKeyframes"
                  ? "removeKey"
                  : "setValue";
            label =
              "rotation:" +
              (operation.op === "setKeyframes"
                ? "key"
                : operation.op === "removeKeyframes"
                  ? "remove"
                  : "value");
            if (operation.op === "removeKeyframes")
              f.evaluate(object + ".keys=[{time:0,value:45}]");
          }
          f.evaluate(
            "var originalEdit=" +
              object +
              "." +
              method +
              ";" +
              object +
              "." +
              method +
              "=function(){nativeSelect();return originalEdit.apply(this,arguments);};"
          );
        }
        if (fail) f.evaluate("failAt=" + JSON.stringify(label));
        const result = f.apply([operation]);
        assert.equal(result.status, fail ? "partial" : "ok", result.error?.message);
        if (fail) {
          assert.equal(result.error?.operationIndex, 0);
          assert.equal(result.error?.partialChanges, true);
        }
        assert.deepEqual(result.changedLayerIds, [431]);
        assert.equal(f.evaluate("user.selected"), false);
        assert.equal(
          f.evaluate("comp.selectedLayers.length===1&&comp.selectedLayers[0].id===other.id"),
          true
        );
        assert.equal(f.evaluate("user.comment"), "Never change this");
        assert.equal(f.evaluate("other.comment"), "Native default comment");
        assert.equal(f.evaluate("events.filter(function(e){return e==='begin';}).length"), 1);
        assert.equal(f.evaluate("events.filter(function(e){return e==='end';}).length"), 1);
        assert.equal(f.evaluate("groupDepth"), 0);
      }
    );
test("owned selected deletion is explicit, undoable, and does not restore a deleted selection ID", () => {
  const f = fixture();
  f.evaluate("user.comment='Owner note\\nAEMotionAgent:v1 task=owned'");
  const result = f.apply([{ op: "delete", layer: { id: 431 } }]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(result.changedLayerIds, [431]);
  assert.equal(f.evaluate("allLayers.length"), 0);
  assert.equal(f.evaluate("groupDepth"), 0);
  assert.equal(f.evaluate("events.join(',')"), "begin,delete,end");
});
for (const [operations, code, index] of [
  [
    [
      create,
      { op: "setParent", layer: { id: 431 }, parent: { ref: "card" }, keep: "world" },
      { op: "setParent", layer: { ref: "card" }, parent: { id: 431 }, keep: "world" }
    ],
    "INVALID_VALUE",
    2
  ],
  [
    [
      create,
      { op: "setParent", layer: { id: 431 }, parent: { ref: "card" }, keep: "world" },
      { op: "delete", layer: { ref: "card" } }
    ],
    "INVALID_VALUE",
    2
  ],
  [
    [
      create,
      { op: "delete", layer: { ref: "card" } },
      { op: "setProperty", layer: { ref: "card" }, path: position, value: [1, 2] }
    ],
    "LAYER_NOT_FOUND",
    2
  ],
  [
    [
      create,
      { op: "delete", layer: { ref: "card" } },
      { op: "setParent", layer: { id: 431 }, parent: { ref: "card" }, keep: "world" }
    ],
    "LAYER_NOT_FOUND",
    2
  ],
  [
    [create, { op: "setParent", layer: { id: 431 }, parent: { id: 999 }, keep: "world" }],
    "LAYER_NOT_FOUND",
    1
  ]
] as const)
  test("native graph preflight refuses " + code + " at " + index + " before creation", () => {
    const f = fixture(),
      result = f.apply(structuredClone([...operations]) as BatchOperation[]);
    assert.equal(result.error?.code, code);
    assert.equal(result.error?.operationIndex, index);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
  });
for (const setup of [
  "delete user.setParentWithJump",
  "delete user.transforms['ADBE Position'].setTemporalEaseAtKey",
  "delete user.transforms['ADBE Position'].setTemporalContinuousAtKey",
  "KeyframeEase=undefined"
])
  test("native required capability refusal: " + setup, () => {
    const f = fixture();
    f.evaluate(setup);
    const op: BatchOperation = setup.includes("Parent")
      ? { op: "setParent", layer: { id: 431 }, parent: { ref: "card" }, keep: "values" }
      : {
          op: "setKeyframes",
          layer: { id: 431 },
          path: position,
          keys: [temporalKey({ frame: 0, value: [1, 2], ease: "ease" }, position)]
        };
    const result = f.apply([create, op]);
    assert.equal(result.error?.code, "UNSUPPORTED");
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
  });
for (const label of ["parent", "delete", "position:ease"])
  test("forced new native " + label + " failure balances group and reports partial", () => {
    const f = fixture();
    f.evaluate("user.comment='AEMotionAgent:v1 task=owned';failAt=" + JSON.stringify(label));
    const op: BatchOperation =
      label === "parent"
        ? { op: "setParent", layer: { id: 431 }, parent: { ref: "card" }, keep: "values" }
        : label === "delete"
          ? { op: "delete", layer: { id: 431 } }
          : {
              op: "setKeyframes",
              layer: { id: 431 },
              path: position,
              keys: [temporalKey({ frame: 0, value: [1, 2], ease: "ease" }, position)]
            };
    const result = f.apply([create, op]);
    assert.equal(result.status, "partial");
    assert.equal(result.error?.operationIndex, 1);
    assert.equal(result.error?.partialChanges, true);
    assert.equal(f.evaluate("groupDepth"), 0);
    assert.match(result.error!.hint, /do not replay/);
  });
test("static text edits preserve unrelated native styles, names, comments and transforms", () => {
  const f = fixture();
  f.evaluate(
    "user.sourceText.value.tracking=77;user.sourceText.value.applyStroke=true;user.sourceText.value.strokeWidth=3"
  );
  const before = f.evaluate("JSON.stringify(user.transforms)");
  const result = f.apply([
    { op: "setText", layer: { id: 431 }, text: "WELCOME ✓ 日本" },
    { op: "setTextStyle", layer: { id: 431 }, style: { size: 96, fill: [1, 0.5, 0] } }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(result.changedLayerIds, [431]);
  assert.deepEqual(result.createdLayerIds, []);
  assert.equal(f.evaluate("user.sourceText.value.text"), "WELCOME ✓ 日本");
  assert.equal(f.evaluate("user.sourceText.value.fontSize"), 96);
  assert.equal(f.evaluate("user.sourceText.value.font"), "ArialMT");
  assert.equal(f.evaluate("user.sourceText.value.tracking"), 77);
  assert.equal(f.evaluate("user.sourceText.value.applyStroke"), true);
  assert.equal(f.evaluate("user.sourceText.value.strokeWidth"), 3);
  assert.equal(f.evaluate("user.sourceText.value.applyFill"), true);
  assert.equal(f.evaluate("JSON.stringify(user.sourceText.value.fillColor)"), "[1,0.5,0]");
  assert.equal(f.evaluate("user.name"), "User artwork");
  assert.equal(f.evaluate("user.comment"), "Never change this");
  assert.equal(f.evaluate("user.selected"), true);
  assert.equal(f.evaluate("JSON.stringify(user.transforms)"), before);
  assert.equal(f.evaluate("events.filter(function(e) {return e==='begin';}).length"), 1);
  assert.equal(f.evaluate("groupDepth"), 0);
});
test("text editing restores an implicitly changed native display name without rewriting the comment", () => {
  const f = fixture();
  f.evaluate(
    "var originalTextWrite=user.sourceText.setValue;user.sourceText.setValue=function(doc){originalTextWrite(doc);user.name=doc.text;}"
  );
  assert.equal(f.apply([{ op: "setText", layer: { id: 431 }, text: "" }]).status, "ok");
  assert.equal(f.evaluate("user.sourceText.value.text"), "");
  assert.equal(f.evaluate("user.name"), "User artwork");
  assert.equal(f.evaluate("user.comment"), "Never change this");
});
test("native font patch uses the installed FontObject without resetting fill or stroke", () => {
  const f = fixture();
  f.evaluate(
    "app.fonts.allFonts[0].push({postScriptName:'Verified-Test',isSubstitute:false});user.sourceText.value.applyFill=false;user.sourceText.value.applyStroke=true"
  );
  const result = f.apply([
    { op: "setTextStyle", layer: { id: 431 }, style: { font: "Verified-Test" } }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("user.sourceText.value.font"), "Verified-Test");
  assert.equal(f.evaluate("user.sourceText.value.applyFill"), false);
  assert.equal(f.evaluate("user.sourceText.value.applyStroke"), true);
});
for (const [setup, code] of [
  ["user.sourceText.expressionEnabled=true", "UNSUPPORTED"],
  ["user.sourceText.keys=[{time:0,value:user.sourceText.value}]", "INVALID_VALUE"],
  ["delete user.sourceText.setValue", "PROPERTY_NOT_FOUND"],
  ["user.sourceText.value={text:42}", "INVALID_VALUE"],
  ["user.locked=true", "LAYER_LOCKED"],
  ["app.fonts.allFonts=[[{postScriptName:'ArialMT',isSubstitute:true}]]", "FONT_MISSING"]
] as const)
  test("native static text preflight refuses " + setup + " before any creation", () => {
    const f = fixture();
    f.evaluate(setup);
    const result = f.apply([
      create,
      { op: "setTextStyle", layer: { id: 431 }, style: { font: "ArialMT" } }
    ]);
    assert.equal(result.error?.code, code, result.error?.message);
    assert.equal(result.error?.operationIndex, 1);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
  });
test("native text type preflight also checks newly created refs before writes", () => {
  const f = fixture();
  const result = f.apply([create, { op: "setText", layer: { ref: "card" }, text: "Wrong type" }]);
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(result.error?.operationIndex, 1);
  assert.equal(f.evaluate("events.length"), 0);
});
test("native order is a final one-based index, preserving IDs, properties and selection", () => {
  const f = fixture();
  const before = f.evaluate("JSON.stringify(user.transforms)");
  const result = f.apply([
    create,
    { ...create, ref: "second", name: "Second" },
    { op: "rename", layer: { id: 431 }, name: "Owner title" },
    { op: "setOrder", layer: { id: 431 }, index: 1 },
    { op: "setOrder", layer: { ref: "second" }, index: 3 }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("user.index"), 1);
  assert.equal(f.evaluate("comp.layer(2).id"), result.createdLayerIds[0]);
  assert.equal(f.evaluate("comp.layer(3).id"), result.createdLayerIds[1]);
  assert.equal(f.evaluate("user.name"), "Owner title");
  assert.equal(f.evaluate("user.comment"), "Never change this");
  assert.equal(f.evaluate("user.selected"), true);
  assert.equal(f.evaluate("JSON.stringify(user.transforms)"), before);
  assert.equal(f.evaluate("groupDepth"), 0);
});
test("order-only batches restore captured selection if the native move changes it", () => {
  const f = fixture();
  f.evaluate(
    "allLayers.unshift(makeLayer('shape'));allLayers[0].selected=false;var originalMove=user.moveBefore;user.moveBefore=function(other){originalMove(other);user.selected=false;}"
  );
  const result = f.apply([{ op: "setOrder", layer: { id: 431 }, index: 1 }]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("user.index"), 1);
  assert.equal(f.evaluate("user.selected"), true);
  assert.equal(f.evaluate("groupDepth"), 0);
});
for (const operations of [
  [{ op: "setOrder", layer: { id: 431 }, index: 2 }, create],
  [
    create,
    { op: "delete", layer: { ref: "card" } },
    { op: "setOrder", layer: { id: 431 }, index: 2 }
  ]
] as BatchOperation[][])
  test("native order validates the live stack at each operation", () => {
    const f = fixture();
    const result = f.apply(operations);
    assert.equal(result.error?.code, "INVALID_VALUE");
    assert.equal(result.error?.operationIndex, operations.length === 2 ? 0 : 2);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
  });
for (const operation of [
  { op: "setText", layer: { id: 431 }, text: "New text" },
  { op: "setTextStyle", layer: { id: 431 }, style: { size: 96 } },
  { op: "rename", layer: { id: 431 }, name: "New name" },
  { op: "setOrder", layer: { id: 431 }, index: 1 }
] as BatchOperation[])
  test("forced native edit failure is indexed and balances the undo group: " + operation.op, () => {
    const f = fixture();
    if (operation.op === "rename")
      f.evaluate(
        "var userName=user.name;Object.defineProperty(user,'name',{get:function(){return userName;},set:function(value){write('rename');userName=value;}});failAt='rename'"
      );
    else
      f.evaluate(
        "failAt=" + JSON.stringify(operation.op === "setOrder" ? "order:before" : "text:value")
      );
    const result = f.apply([create, operation]);
    assert.equal(result.status, "partial", result.error?.message);
    assert.equal(result.error?.operationIndex, 1);
    assert.equal(result.error?.partialChanges, true);
    assert.equal(result.createdLayerIds.length, 1);
    assert.equal(f.evaluate("groupDepth"), 0);
  });
for (const [path, incoming, outgoing] of [
  [PROPERTY_ALIASES.position, [{ speed: 12, influence: 20 }], [{ speed: 7, influence: 80 }]],
  [
    PROPERTY_ALIASES.scale,
    [
      { speed: 12, influence: 20 },
      { speed: 24, influence: 30 },
      { speed: 0, influence: 40 }
    ],
    [
      { speed: 7, influence: 80 },
      { speed: 14, influence: 70 },
      { speed: 0, influence: 60 }
    ]
  ]
] as const)
  test("ES3 host preserves all explicit custom temporal descriptors for " + path[1], () => {
    const f = fixture();
    const result = f.apply([
      {
        op: "setKeyframes",
        layer: { id: 431 },
        path,
        keys: [
          { frame: 0, value: [0, 0], interpolation: "linear" },
          temporalKey(
            {
              frame: 15,
              value: [50, 50],
              ease: "custom",
              incoming: [...incoming],
              outgoing: [...outgoing]
            },
            path
          ),
          { frame: 30, value: [100, 100], interpolation: "linear" }
        ]
      }
    ]);
    assert.equal(result.status, "ok", result.error?.message);
    const expression = "user.transforms[" + JSON.stringify(path[1]) + "].keys[1]";
    assert.equal(
      f.evaluate("JSON.stringify(" + expression + ".incomingEase)"),
      JSON.stringify(incoming)
    );
    assert.equal(
      f.evaluate("JSON.stringify(" + expression + ".outgoingEase)"),
      JSON.stringify(outgoing)
    );
    assert.equal(f.evaluate(expression + ".incoming"), "bezier");
    assert.equal(f.evaluate(expression + ".outgoing"), "bezier");
  });
test("all requested Scale values exist before the first native temporal-ease call", () => {
  const f = fixture();
  f.evaluate(
    "var scaleProperty=user.transforms['ADBE Scale'],originalScaleEase=scaleProperty.setTemporalEaseAtKey;scaleProperty.setTemporalEaseAtKey=function(index,incoming,outgoing){if(scaleProperty.numKeys!==2)throw {description:'Easing before complete value merge'};originalScaleEase(index,incoming,outgoing);}"
  );
  const zero = Array.from({ length: 3 }, () => ({ speed: 0, influence: 33 }));
  const nonzero = Array.from({ length: 3 }, () => ({ speed: 12, influence: 50 }));
  const result = f.apply([
    {
      op: "setKeyframes",
      layer: { id: 431 },
      path: PROPERTY_ALIASES.scale,
      keys: [
        temporalKey(
          { frame: 5, value: [50, 50], ease: "custom", incoming: zero, outgoing: nonzero },
          PROPERTY_ALIASES.scale
        ),
        temporalKey(
          { frame: 15, value: [60, 70], ease: "custom", incoming: nonzero, outgoing: zero },
          PROPERTY_ALIASES.scale
        )
      ]
    }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("scaleProperty.keys[0].outgoingEase[0].speed"), 12);
  assert.equal(f.evaluate("scaleProperty.keys[1].incomingEase[0].speed"), 12);
  assert.equal(f.evaluate("groupDepth"), 0);
});
test("native merge/remove restores unrequested manual ease after API reparameterization", () => {
  const f = fixture();
  const zero = Array.from({ length: 3 }, () => ({ speed: 0, influence: 20 }));
  const nonzero = Array.from({ length: 3 }, () => ({ speed: 12, influence: 80 }));
  assert.equal(
    f.apply([
      {
        op: "setKeyframes",
        layer: { id: 431 },
        path: PROPERTY_ALIASES.scale,
        keys: [
          temporalKey(
            { frame: 5, value: [50, 50], ease: "custom", incoming: zero, outgoing: nonzero },
            PROPERTY_ALIASES.scale
          ),
          temporalKey(
            { frame: 15, value: [60, 70], ease: "custom", incoming: nonzero, outgoing: zero },
            PROPERTY_ALIASES.scale
          )
        ]
      }
    ]).status,
    "ok"
  );
  const before = f.evaluate("JSON.stringify(user.transforms['ADBE Scale'].keys)");
  f.evaluate(
    "var s=user.transforms['ADBE Scale'],put=s.setValueAtTime,remove=s.removeKey;function reparameterize(){s.keys.forEach(function(key){[key.incomingEase,key.outgoingEase].forEach(function(values){if(values)values.forEach(function(ease){ease.influence=40;});});});}s.setValueAtTime=function(time,value){put(time,value);reparameterize();};s.removeKey=function(index){remove(index);reparameterize();};"
  );
  const merge = f.apply([
    {
      op: "setKeyframes",
      layer: { id: 431 },
      path: PROPERTY_ALIASES.scale,
      keys: [{ frame: 10, value: [55, 60], interpolation: "linear" }]
    }
  ]);
  assert.equal(merge.status, "ok", merge.error?.message);
  assert.equal(f.evaluate("JSON.stringify([s.keys[0],s.keys[2]])"), before);
  const removal = f.apply([
    { op: "removeKeyframes", layer: { id: 431 }, path: PROPERTY_ALIASES.scale, frames: [10] }
  ]);
  assert.equal(removal.status, "ok", removal.error?.message);
  assert.equal(f.evaluate("JSON.stringify(s.keys)"), before);
  const refusal = f.apply([
    { op: "removeKeyframes", layer: { id: 431 }, path: PROPERTY_ALIASES.scale, frames: [15] }
  ]);
  assert.equal(refusal.error?.code, "INVALID_VALUE");
  assert.equal(refusal.error?.partialChanges, false);
  assert.equal(f.evaluate("JSON.stringify(s.keys)"), before);
});
for (const mode of ["autoBezier", "continuous", "spatialAuto"])
  test("native preflight refuses unrequested " + mode + " but permits an explicit rewrite", () => {
    const f = fixture();
    const path = mode === "spatialAuto" ? PROPERTY_ALIASES.position : PROPERTY_ALIASES.scale;
    const dimensions = mode === "spatialAuto" ? 1 : 3;
    const zero = Array.from({ length: dimensions }, () => ({ speed: 0, influence: 33 }));
    const keys = [5, 15].map((frame) =>
      temporalKey({ frame, value: [50, 50], ease: "custom", incoming: zero, outgoing: zero }, path)
    );
    assert.equal(f.apply([{ op: "setKeyframes", layer: { id: 431 }, path, keys }]).status, "ok");
    const expression = "user.transforms[" + JSON.stringify(path[1]) + "]";
    f.evaluate(
      expression +
        ".isSpatial=" +
        (mode === "spatialAuto") +
        ";" +
        expression +
        ".keys[0][" +
        JSON.stringify(mode) +
        "]=true;events=[];"
    );
    const result = f.apply([
      create,
      {
        op: "setKeyframes",
        layer: { id: 431 },
        path,
        keys: [{ frame: 10, value: [55, 60], interpolation: "linear" }]
      }
    ]);
    assert.equal(result.error?.code, "UNSUPPORTED");
    assert.equal(result.error?.operationIndex, 1);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(f.evaluate("events.length"), 0);
    assert.equal(f.apply([{ op: "setKeyframes", layer: { id: 431 }, path, keys }]).status, "ok");
    if (mode === "spatialAuto") {
      assert.equal(
        f.evaluate(expression + ".keys[0].spatialAuto"),
        true,
        "existing spatial controls are retained on explicit temporal/value writes"
      );
      const later = f.apply([
        { op: "setKeyframes", layer: { id: 431 }, path, keys },
        {
          op: "setKeyframes",
          layer: { id: 431 },
          path,
          keys: [{ frame: 10, value: [55, 60], interpolation: "linear" }]
        }
      ]);
      assert.equal(later.error?.code, "UNSUPPORTED");
      assert.equal(later.error?.operationIndex, 1);
      assert.equal(later.error?.partialChanges, false);
    } else assert.equal(f.evaluate(expression + ".keys[0][" + JSON.stringify(mode) + "]"), false);
  });
test("new spatial keys have deterministic straight controls; existing keyed controls survive updates", () => {
  const f = fixture();
  f.evaluate("user.transforms['ADBE Position'].isSpatial=true");
  assert.equal(
    f.apply([
      {
        op: "setKeyframes",
        layer: { id: 431 },
        path: PROPERTY_ALIASES.position,
        keys: [{ frame: 0, value: [50, 50], interpolation: "hold" }]
      }
    ]).status,
    "ok"
  );
  assert.equal(
    f.evaluate("JSON.stringify(user.transforms['ADBE Position'].keys[0].spatialIncoming)"),
    "[0,0,0]"
  );
  assert.equal(f.evaluate("user.transforms['ADBE Position'].keys[0].spatialAuto"), false);
  f.evaluate(
    "user.transforms['ADBE Position'].keys[0].spatialOutgoing=[10,20,0];user.transforms['ADBE Position'].keys[0].spatialContinuous=true"
  );
  assert.equal(
    f.apply([
      {
        op: "setKeyframes",
        layer: { id: 431 },
        path: PROPERTY_ALIASES.position,
        keys: [{ frame: 0, value: [60, 60], interpolation: "linear" }]
      }
    ]).status,
    "ok"
  );
  assert.equal(
    f.evaluate("JSON.stringify(user.transforms['ADBE Position'].keys[0].spatialOutgoing)"),
    "[10,20,0]"
  );
  assert.equal(f.evaluate("user.transforms['ADBE Position'].keys[0].spatialContinuous"), true);
});
for (const side of ["incoming", "outgoing"] as const)
  test(
    "native temporal preflight refuses a nonzero unused " + side + " speed before any creation",
    () => {
      const f = fixture();
      const key = temporalKey(
        {
          frame: 15,
          value: 50,
          ease: "custom",
          incoming: [{ speed: 0, influence: 20 }],
          outgoing: [{ speed: 0, influence: 80 }]
        },
        PROPERTY_ALIASES.opacity
      );
      if (key.interpolation !== "bezier") throw new Error("Expected custom key");
      key[side][0]!.speed = 12;
      const result = f.apply([
        create,
        { op: "setKeyframes", layer: { ref: "card" }, path: PROPERTY_ALIASES.opacity, keys: [key] }
      ]);
      assert.equal(result.error?.code, "INVALID_VALUE");
      assert.equal(result.error?.operationIndex, 1);
      assert.equal(result.error?.partialChanges, false);
      assert.equal(f.evaluate("events.length"), 0);
    }
  );
test("Node and ES3 agree on malformed edit descriptors", () => {
  for (const operation of [
    { op: "setText", layer: { id: 431 }, text: "x", code: "evil" },
    { op: "setText", layer: { id: 431 }, text: "\0" },
    { op: "setTextStyle", layer: { id: 431 }, style: {} },
    { op: "setTextStyle", layer: { id: 431 }, style: { font: "ArialMT", bold: true } },
    { op: "setTextStyle", layer: { id: 431 }, style: { size: 0 } },
    { op: "setTextStyle", layer: { id: 431 }, style: { fill: [1, 1] } },
    { op: "rename", layer: { id: 431 }, name: "" },
    { op: "setOrder", layer: { id: 431 }, index: 0 }
  ]) {
    const f = fixture();
    const batch = f.batch([operation as BatchOperation]);
    const issue = batchProblem(batch);
    assert.ok(issue);
    const result = f.call("applyBatch", { batch });
    assert.equal(result.error?.code, issue.code);
    assert.equal(result.error?.operationIndex, issue.operationIndex);
    assert.equal(f.evaluate("events.length"), 0);
  }
});
test("Node and ES3 agree on malformed temporal descriptors", () => {
  for (const patch of [
    { incoming: [] },
    { incoming: [{ speed: NaN, influence: 33 }] },
    { incoming: [{ speed: 0, influence: 0 }] },
    { incoming: [{ speed: -1000001, influence: 33 }] },
    // Speed along a path is never negative.
    { incoming: [{ speed: -1, influence: 33 }] },
    { outgoing: [{ speed: 0, influence: 101 }] },
    { inInterpolation: ["linear"] },
    { inInterpolation: "hold" },
    {
      incoming: [
        { speed: 0, influence: 33 },
        { speed: 0, influence: 33 }
      ]
    },
    { outgoing: [{ speed: 0, influence: 33, code: "evil" }] }
  ]) {
    const f = fixture(),
      key = { ...temporalKey({ frame: 0, value: [1, 2], ease: "ease" }, position), ...patch };
    const batch = f.batch([
      { op: "setKeyframes", layer: { id: 431 }, path: position, keys: [key] } as BatchOperation
    ]);
    const wire: unknown = JSON.parse(JSON.stringify(batch));
    const issue = batchProblem(wire);
    assert.ok(issue);
    const result = f.call("applyBatch", { batch: wire });
    assert.equal(result.error?.code, issue.code);
    assert.equal(result.error?.operationIndex, issue.operationIndex);
    assert.equal(f.evaluate("events.length"), 0);
  }
});
