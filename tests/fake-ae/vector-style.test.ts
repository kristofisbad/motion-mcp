import assert from "node:assert/strict";
import { test } from "node:test";
import { BATCH_CONTRACT, validateToolResult, type PlanOperation } from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext } from "@motion-mcp/core";
import { editPlan, vectorStylePlans } from "../fixtures/plans";
import { FakeAe, fakePaint, type FakeLayer, type FakeVectorNode } from "./fake-ae";

const S = BATCH_CONTRACT.shapes;
type PaintData = { createdRefs: Record<string, number>; completedOperations: number };
function userShape(ae: FakeAe): FakeLayer {
  const layer = ae.addLayer("shape", "User shape comment");
  ae.edit(layer, (shape) => {
    const keyed = fakePaint("fill", [1, 0, 0]);
    keyed.color!.keyed = true;
    const expression = fakePaint("stroke", [0, 0, 0], { width: 4 });
    expression.width!.expressionEnabled = true;
    shape.vectors = [
      {
        matchName: S.group,
        name: "Card",
        enabled: true,
        children: [
          { matchName: S.rect, name: "Rectangle Path 1", enabled: true },
          fakePaint("stroke", [1, 1, 1]),
          { ...fakePaint("fill", [0, 0, 1]), enabled: false }
        ]
      },
      { matchName: S.gradientFill, name: "Gradient Fill 1", enabled: true },
      keyed,
      expression
    ];
  });
  return layer;
}
const names = (nodes: FakeVectorNode[]) => nodes.map((node) => node.matchName.slice(12)).join(",");
for (const fps of [24, 30, 30000 / 1001])
  for (const name of ["paintEdits", "paintCopies"])
    test("independent fake paint fixture " + name + " at " + fps, async () => {
      const ae = new FakeAe(fps),
        user = userShape(ae);
      user.selected = true;
      const before = structuredClone(user),
        context = await capturePlanContext(ae, 12),
        plan = vectorStylePlans(context)[name]!,
        result = await applyPlan(ae, plan, context, { requestId: "paint_" + name });
      assert.ok(validateToolResult(result));
      assert.equal(result.status, "ok", result.error?.message);
      const refs = (result.data as PaintData).createdRefs,
        layer = (ref: string) => ae.comps.get(12)!.layers.find((l) => l.id === refs[ref])!,
        contents = (ref: string) => (layer(ref).vectors as FakeVectorNode[])[0]!.children!;
      if (name === "paintEdits") {
        assert.equal(names(contents("card")), "Shape - Rect,Graphic - Stroke,Graphic - Fill");
        assert.deepEqual(contents("card")[1]!.color!.value, [1, 1, 1]);
        assert.equal(contents("card")[1]!.opacity!.value, 50);
        assert.equal(contents("card")[1]!.width!.value, 12.5);
        assert.deepEqual(contents("card")[2]!.color!.value, [0x11 / 255, 0x22 / 255, 0x33 / 255]);
        assert.equal(contents("card")[2]!.opacity!.value, 60);
        assert.equal(names(layer("ring").vectors as FakeVectorNode[]), "Group,Graphic - Fill");
        assert.equal(names(contents("ring")), "Shape - Ellipse,Graphic - Fill,Graphic - Stroke");
        assert.equal(contents("ring")[2]!.width!.value, 0);
      } else {
        assert.equal(names(contents("polygon")), "Shape - Star,Graphic - Stroke,Graphic - Fill");
        assert.deepEqual(contents("polygon")[1]!.color!.value, [1, 1, 0]);
        assert.deepEqual(contents("polygon")[2]!.color!.value, [0, 1, 1]);
        assert.equal(
          names(contents("badgeCopy")),
          "Graphic - Fill,Shape - Star,Graphic - Stroke,Graphic - Fill"
        );
        assert.deepEqual(contents("badgeCopy")[2]!.color!.value, [1, 0, 0]);
        assert.deepEqual(contents("badgeCopy")[3]!.color!.value, [18 / 255, 171 / 255, 52 / 255]);
      }
      assert.deepEqual(user, before, "inspected user artwork is untouched");
      assert.deepEqual(
        ae.comps
          .get(12)!
          .layers.filter((l) => l.selected)
          .map((l) => l.id),
        [user.id]
      );
    });
test("explicit existing-ID paint edits change only requested fields and items", async () => {
  const ae = new FakeAe(),
    user = userShape(ae),
    context = await capturePlanContext(ae, 12);
  assert.deepEqual(
    context.layers[0]!.vectors!.items.map((item) => item.path.join(".")),
    ["1", "1.1", "1.2", "1.3", "2", "3", "4"]
  );
  assert.equal(
    Object.keys(context.layers[0]!.vectors!.items[3]!).includes("enabled"),
    false,
    "display hints stay out of the normalized context"
  );
  const target = { id: user.id };
  const result = await applyPlan(
    ae,
    editPlan(context, [
      { op: "setFill", layer: target, vector: [1, 3], fill: { color: "#FF5A36" } },
      { op: "setFill", layer: target, vector: [3], fill: { opacity: 25 } },
      { op: "setStroke", layer: target, vector: [4], stroke: { color: "#00FF00" } },
      {
        op: "setStroke",
        layer: target,
        group: [1],
        index: 2,
        stroke: { color: "#000000", width: 1 }
      },
      { op: "setStroke", layer: target, vector: [1, 3], stroke: { width: 7 } }
    ]),
    context,
    { requestId: "paint_existing" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(result.changedLayerIds, [user.id]);
  const vectors = user.vectors as FakeVectorNode[],
    group = vectors[0]!.children!;
  assert.equal(names(group), "Shape - Rect,Graphic - Stroke,Graphic - Stroke,Graphic - Fill");
  assert.deepEqual(group[3]!.color!.value, [1, 90 / 255, 54 / 255]);
  assert.equal(group[3]!.enabled, false);
  assert.equal(group[3]!.opacity!.value, 100);
  assert.equal(group[2]!.width!.value, 7);
  assert.deepEqual(group[2]!.color!.value, [1, 1, 1]);
  assert.equal(vectors[2]!.opacity!.value, 25);
  assert.deepEqual(vectors[2]!.color!.value, [1, 0, 0]);
  assert.equal(vectors[3]!.width!.value, 4);
  assert.equal(user.comment, "User shape comment");
});
for (const [label, operations, code] of [
  ["gradient", [{ op: "setFill", vector: [2], fill: { opacity: 1 } }], "UNSUPPORTED"],
  ["keyed color", [{ op: "setFill", vector: [3], fill: { color: "#000000" } }], "INVALID_VALUE"],
  ["expression width", [{ op: "setStroke", vector: [4], stroke: { width: 1 } }], "UNSUPPORTED"],
  ["wrong kind", [{ op: "setFill", vector: [1, 2], fill: { opacity: 1 } }], "INVALID_VALUE"],
  ["missing item", [{ op: "setFill", vector: [1, 9], fill: { opacity: 1 } }], "PROPERTY_NOT_FOUND"],
  [
    "index past end",
    [{ op: "setFill", group: [1], index: 5, fill: { color: "#000000" } }],
    "INVALID_VALUE"
  ]
] as const)
  test("core refuses " + label + " paint edits before any fake dispatch", async () => {
    const ae = new FakeAe(),
      user = userShape(ae),
      before = structuredClone(user),
      context = await capturePlanContext(ae, 12),
      requests = ae.requests.length;
    const result = await applyPlan(
      ae,
      editPlan(
        context,
        operations.map((op) => ({ ...op, layer: { id: user.id } }) as unknown as PlanOperation)
      ),
      context,
      { requestId: "paint_refusal" }
    );
    assert.equal(result.status, "error");
    assert.equal(result.error?.code, code);
    assert.equal(result.error?.partialChanges, false);
    assert.equal(ae.requests.length, requests, "semantic refusal sends nothing");
    assert.deepEqual(user, before);
  });
test("fake host independently refuses a stale paint target after core validation", async () => {
  const ae = new FakeAe(),
    user = userShape(ae),
    context = await capturePlanContext(ae, 12);
  // Native contents change without a revision bump would be an AE bug; the fake
  // host still revalidates its own state rather than trusting core preflight.
  (user.vectors as FakeVectorNode[])[0]!.children!.splice(1, 1);
  const result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: { id: user.id },
        group: [1],
        index: 1,
        stroke: { color: "#000000", width: 1 }
      },
      { op: "setStroke", layer: { id: user.id }, vector: [1, 3], stroke: { width: 3 } }
    ]),
    context,
    { requestId: "paint_stale_native" }
  );
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "INVALID_VALUE");
  assert.equal(result.error?.operationIndex, 1);
  assert.equal(result.error?.partialChanges, false);
  assert.equal(
    names((user.vectors as FakeVectorNode[])[0]!.children!),
    "Shape - Rect,Graphic - Fill"
  );
});
test("incomplete fake contents refuse paint but keep other edits available", async () => {
  const ae = new FakeAe(),
    user = ae.addLayer("shape");
  ae.edit(user, (layer) => (layer.vectors = "incomplete"));
  const context = await capturePlanContext(ae, 12);
  assert.deepEqual(context.layers[0]!.vectors, { complete: false, items: [] });
  const refused = await applyPlan(
    ae,
    editPlan(context, [
      { op: "setFill", layer: { id: user.id }, group: [], index: 1, fill: { color: "#000000" } }
    ]),
    context,
    { requestId: "paint_incomplete" }
  );
  assert.equal(refused.error?.code, "LIMIT_EXCEEDED");
  const renamed = await applyPlan(
    ae,
    editPlan(context, [{ op: "rename", layer: { id: user.id }, name: "Renamed" }]),
    context,
    { requestId: "paint_incomplete_rename" }
  );
  assert.equal(renamed.status, "ok");
});
test("fake stroke details patch, add, replace and clear dashes with inspection readback", async () => {
  const ae = new FakeAe(),
    user = userShape(ae),
    target = { id: user.id };
  let context = await capturePlanContext(ae, 12);
  let result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: target,
        vector: [1, 2],
        stroke: { lineCap: "round", lineJoin: "miter", miterLimit: 8 }
      }
    ]),
    context,
    { requestId: "stroke_details_patch" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  const patchGroup = (user.vectors as FakeVectorNode[])[0]!.children!;
  const dashSet = () => (patchGroup[1] as FakeVectorNode).dashes;
  assert.equal(patchGroup[1]!.lineCap!.value, 2);
  assert.equal(patchGroup[1]!.lineJoin!.value, 1);
  assert.equal(patchGroup[1]!.miterLimit!.value, 8);
  // Unrequested paint stays untouched.
  assert.deepEqual(patchGroup[1]!.color!.value, [1, 1, 1]);
  assert.equal(patchGroup[1]!.width!.value, 2);
  assert.equal(dashSet(), null);
  // The normalized context reports the named values and the empty dash set.
  context = await capturePlanContext(ae, 12);
  const stroke = context.layers[0]!.vectors!.items.find((item) => item.path.join(".") === "1.2")!;
  assert.deepEqual(stroke.lineCap, { value: "round", keyed: false, expressionEnabled: false });
  assert.deepEqual(stroke.lineJoin, { value: "miter", keyed: false, expressionEnabled: false });
  assert.deepEqual(stroke.miterLimit, { value: 8, keyed: false, expressionEnabled: false });
  assert.equal(stroke.dashes, null);
  // A dash set replaces the whole group, then a second set replaces the first.
  result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: target,
        vector: [1, 2],
        stroke: {
          dashes: {
            pattern: [
              { dash: 10, gap: 4 },
              { dash: 2, gap: 6 }
            ],
            offset: 5
          }
        }
      }
    ]),
    context,
    { requestId: "stroke_details_dashes" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(dashSet(), {
    pattern: [
      { dash: 10, gap: 4 },
      { dash: 2, gap: 6 }
    ],
    offset: 5,
    keyed: false,
    expressionEnabled: false
  });
  context = await capturePlanContext(ae, 12);
  assert.deepEqual(
    context.layers[0]!.vectors!.items.find((item) => item.path.join(".") === "1.2")!.dashes,
    {
      pattern: [
        { dash: 10, gap: 4 },
        { dash: 2, gap: 6 }
      ],
      offset: 5,
      keyed: false,
      expressionEnabled: false
    }
  );
  result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: target,
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: 3, gap: 3 }] } }
      }
    ]),
    context,
    { requestId: "stroke_details_replace" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(dashSet()!.pattern, [{ dash: 3, gap: 3 }]);
  assert.equal(dashSet()!.offset, null);
  // dashes null removes the set and inspection reports null again.
  context = await capturePlanContext(ae, 12);
  result = await applyPlan(
    ae,
    editPlan(context, [
      { op: "setStroke", layer: target, vector: [1, 2], stroke: { dashes: null } }
    ]),
    context,
    { requestId: "stroke_details_clear" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(dashSet(), null);
  context = await capturePlanContext(ae, 12);
  assert.equal(
    context.layers[0]!.vectors!.items.find((item) => item.path.join(".") === "1.2")!.dashes,
    null
  );
  // Additions with miterLimit and no lineJoin default to miter and write the limit.
  result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: target,
        group: [1],
        index: 2,
        stroke: {
          color: "#000000",
          width: 3,
          lineCap: "projecting",
          miterLimit: 2,
          dashes: { pattern: [{ dash: 1, gap: 2 }] }
        }
      }
    ]),
    context,
    { requestId: "stroke_details_add" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  const added = patchGroup[1]!;
  assert.equal(added.lineCap!.value, 3);
  assert.equal(added.lineJoin!.value, 1);
  assert.equal(added.miterLimit!.value, 2);
  assert.equal(added.width!.value, 3);
  assert.deepEqual(dashSet()!.pattern, [{ dash: 1, gap: 2 }]);
  assert.equal(dashSet()!.offset, null);
  assert.equal(added.opacity!.value, 100);
  assert.equal(user.comment, "User shape comment");
});
test("fake keyed dash slots rewrite, replace with static values and clear like trim keys", async () => {
  const ae = new FakeAe(),
    user = userShape(ae),
    target = { id: user.id },
    dashSet = () => ((user.vectors as FakeVectorNode[])[0]!.children![1] as FakeVectorNode).dashes;
  let context = await capturePlanContext(ae, 12);
  // A keyed offset plus a keyed dash slot: the set is keyed, values read the
  // first key (AE's value at the comp's first frame).
  let result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: target,
        vector: [1, 2],
        stroke: {
          dashes: {
            pattern: [
              {
                dash: [
                  { frame: 0, value: 6, ease: "linear" },
                  { frame: 20, value: 18, ease: "easeOut" }
                ],
                gap: 4
              }
            ],
            offset: [
              { frame: 0, value: 0, ease: "hold" },
              { frame: 30, value: 20, ease: "ease" }
            ]
          }
        }
      }
    ]),
    context,
    { requestId: "dash_keys_write" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(dashSet(), {
    pattern: [{ dash: 6, gap: 4 }],
    offset: 0,
    keyed: true,
    expressionEnabled: false
  });
  context = await capturePlanContext(ae, 12);
  assert.equal(
    context.layers[0]!.vectors!.items.find((item) => item.path.join(".") === "1.2")!.dashes?.keyed,
    true
  );
  // A static set replaces the keyed slots: the model reports them unkeyed.
  result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: target,
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: 9, gap: 3 }] } }
      }
    ]),
    context,
    { requestId: "dash_keys_static" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.deepEqual(dashSet(), {
    pattern: [{ dash: 9, gap: 3 }],
    offset: null,
    keyed: false,
    expressionEnabled: false
  });
  // dashes null clears a keyed set too.
  context = await capturePlanContext(ae, 12);
  result = await applyPlan(
    ae,
    editPlan(context, [
      { op: "setStroke", layer: target, vector: [1, 2], stroke: { dashes: null } }
    ]),
    context,
    { requestId: "dash_keys_clear" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(dashSet(), null);
  // An expression-driven slot still refuses the whole set.
  ae.edit(user, (shape) => {
    const node = (shape.vectors as FakeVectorNode[])[0]!.children![1] as FakeVectorNode;
    node.dashes = {
      pattern: [{ dash: 4, gap: 2 }],
      offset: 3,
      keyed: false,
      expressionEnabled: true
    };
  });
  context = await capturePlanContext(ae, 12);
  result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: target,
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: 1, gap: 1 }] } }
      }
    ]),
    context,
    { requestId: "dash_keys_expression" }
  );
  assert.equal(result.error?.code, "UNSUPPORTED");
  // A key beyond the comp duration refuses before any write.
  context = await capturePlanContext(ae, 12);
  ae.edit(user, (shape) => {
    const node = (shape.vectors as FakeVectorNode[])[0]!.children![1] as FakeVectorNode;
    node.dashes = null;
  });
  context = await capturePlanContext(ae, 12);
  result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: target,
        vector: [1, 2],
        stroke: {
          dashes: {
            pattern: [
              {
                dash: [
                  { frame: 0, value: 4, ease: "linear" },
                  { frame: 100000, value: 8, ease: "linear" }
                ],
                gap: 4
              }
            ]
          }
        }
      }
    ]),
    context,
    { requestId: "dash_keys_beyond" }
  );
  assert.equal(result.error?.code, "INVALID_VALUE");
});

test("fake stroke miterLimit enforces miter join, resets on non-miter joins and accepts switch-to-miter", async () => {
  const ae = new FakeAe(),
    user = userShape(ae),
    target = { id: user.id };
  let context = await capturePlanContext(ae, 12);
  const before = structuredClone(user);
  // Refused before running: bevel join paired with miterLimit.
  let result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: target,
        vector: [1, 2],
        stroke: { lineJoin: "bevel", miterLimit: 8 }
      }
    ]),
    context,
    { requestId: "stroke_miter_bevel_refuse" }
  );
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "INVALID_VALUE");
  assert.equal(result.error?.operationIndex, 0);
  assert.deepEqual(user, before);

  // Set miterLimit to 8 under miter, then switch to round -> resets miterLimit to 4.
  result = await applyPlan(
    ae,
    editPlan(context, [
      { op: "setStroke", layer: target, vector: [1, 2], stroke: { miterLimit: 8 } },
      { op: "setStroke", layer: target, vector: [1, 2], stroke: { lineJoin: "round" } }
    ]),
    context,
    { requestId: "stroke_miter_reset" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  const strokeNode = (user.vectors as FakeVectorNode[])[0]!.children![1]!;
  assert.equal(strokeNode.lineJoin!.value, 2);
  assert.equal(strokeNode.miterLimit!.value, 4);

  // Inspected join is round: patching miterLimit without lineJoin is refused.
  context = await capturePlanContext(ae, 12);
  result = await applyPlan(
    ae,
    editPlan(context, [
      { op: "setStroke", layer: target, vector: [1, 2], stroke: { miterLimit: 8 } }
    ]),
    context,
    { requestId: "stroke_miter_on_round" }
  );
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "INVALID_VALUE");
  assert.equal(result.error?.operationIndex, 0);

  // Switch to bevel, then switch back to miter + set miterLimit in one op (independent of key order).
  result = await applyPlan(
    ae,
    editPlan(context, [
      { op: "setStroke", layer: target, vector: [1, 2], stroke: { lineJoin: "bevel" } }
    ]),
    context,
    { requestId: "stroke_to_bevel" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  context = await capturePlanContext(ae, 12);
  result = await applyPlan(
    ae,
    editPlan(context, [
      {
        op: "setStroke",
        layer: target,
        vector: [1, 2],
        stroke: { miterLimit: 8, lineJoin: "miter" }
      }
    ]),
    context,
    { requestId: "stroke_bevel_to_miter" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(strokeNode.lineJoin!.value, 1);
  assert.equal(strokeNode.miterLimit!.value, 8);
  context = await capturePlanContext(ae, 12);
  const inspected = context.layers[0]!.vectors!.items.find(
    (item) => item.path.join(".") === "1.2"
  )!;
  assert.deepEqual(inspected.lineJoin, { value: "miter", keyed: false, expressionEnabled: false });
  assert.deepEqual(inspected.miterLimit, { value: 8, keyed: false, expressionEnabled: false });

  // Fixture plans strokeDetails and strokeJoins both apply cleanly.
  for (const name of ["strokeDetails", "strokeJoins"] as const) {
    const fresh = new FakeAe();
    const freshContext = await capturePlanContext(fresh, 12);
    const applied = await applyPlan(fresh, vectorStylePlans(freshContext)[name]!, freshContext, {
      requestId: "fixture_" + name
    });
    assert.equal(applied.status, "ok", name + ": " + applied.error?.message);
  }
});
test("fake partial paint failure keeps the created shape and earlier addition", async () => {
  const ae = new FakeAe(),
    context = await capturePlanContext(ae, 12);
  ae.failOperation = 2;
  const result = await applyPlan(ae, vectorStylePlans(context).paintPartial!, context, {
    requestId: "paint_partial"
  });
  assert.equal(result.status, "partial");
  assert.equal(result.error?.operationIndex, 2);
  assert.equal(result.createdLayerIds.length, 1);
  const card = ae.comps.get(12)!.layers[0]!;
  assert.equal(
    names((card.vectors as FakeVectorNode[])[0]!.children!),
    "Shape - Rect,Graphic - Stroke,Graphic - Fill"
  );
  assert.equal(ae.undoDepth, 0);
});
