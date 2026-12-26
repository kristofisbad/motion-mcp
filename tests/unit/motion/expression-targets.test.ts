// Expressions on an Expression selector's Amount (addTextAnimator) and on mask
// values (setExpression with mask): plan forms, the owner switch, the fake AE
// and the ES3 host.
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  BATCH_CONTRACT,
  batchProblem,
  planProblem,
  validateHostResult,
  type BatchOperation,
  type EditPlan,
  type HostResult
} from "@motion-mcp/contracts";
import {
  applyPlan,
  capturePlanContext,
  compilePlan,
  setExpressionsOverride,
  validatePlan
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe, fakeEffect } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

setExpressionsOverride(true);
const A = BATCH_CONTRACT.textAnimators;
const M = BATCH_CONTRACT.masks;
const AMOUNT = "100 * Math.max(0, 1 - time * 4 + textIndex)";
const RECT = { rect: { x: 0, y: 0, width: 100, height: 100 } };
const MASK_PATH = "createPath([[0,0],[100,0],[100,100]], [], [], true)";

function planOf(operations: unknown[], revision = "r1-fixture"): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId: 12, expectRevision: revision },
    intent: "Expression targets",
    assumptions: [],
    operations
  } as unknown as EditPlan;
}
async function run(ae: FakeAe, operations: unknown[]): Promise<HostResult> {
  const context = await capturePlanContext(ae, 12);
  return applyPlan(ae, planOf(operations, context.revision), context, { requestId: randomUUID() });
}
async function problemOf(ae: FakeAe, operations: unknown[]) {
  const context = await capturePlanContext(ae, 12);
  return validatePlan(planOf(operations, context.revision), context);
}
const animator = (layer: unknown, selector?: unknown, extra: Record<string, unknown> = {}) => ({
  op: "addTextAnimator",
  layer,
  properties: { opacity: 0 },
  ...(selector === undefined ? {} : { selector }),
  ...extra
});
const maskExpression = (
  layer: unknown,
  mask: unknown,
  property: string,
  expression: string | null
) => ({ op: "setExpression", layer, mask, property, expression });

// The ES3 host against the native stub, with a text layer and a shape layer.
function es3() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const evaluate = <T = unknown>(code: string): T => runInContext(code, context) as T;
  evaluate(
    'app.project.expressionEngine = "javascript-1.0"; var textLayer = makeLayer("text"); textLayer.name = "Line"; allLayers.push(textLayer); var boxLayer = makeLayer("shape"); boxLayer.name = "Box"; allLayers.push(boxLayer);'
  );
  function call(method: string, params: unknown): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "req", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const revision = () => call("inspectComp", { compId: 12 }).revision!;
  const batch = (operations: unknown[]) => ({
    schemaVersion: 1,
    taskId: "targets",
    summary: "Expression targets",
    compId: 12,
    expectRevision: revision(),
    operations: operations as BatchOperation[]
  });
  return {
    evaluate,
    call,
    revision,
    batch,
    apply: (operations: unknown[]) => call("applyBatch", { batch: batch(operations) }),
    text: { id: evaluate<number>("textLayer.id") },
    box: { id: evaluate<number>("boxLayer.id") }
  };
}
const batchAnimator = (layer: unknown, selector: unknown, ref: string | null = null) => ({
  op: "addTextAnimator",
  layer,
  ref,
  name: "Wave",
  properties: { opacity: 0 },
  selector
});
const batchMask = (layer: unknown, ref: string | null = null) => ({
  op: "addMask",
  layer,
  ref,
  mask: {
    shape: RECT,
    mode: "add",
    inverted: false,
    feather: [0, 0],
    expansion: 0,
    opacity: 100
  }
});
const batchMaskExpression = (
  layer: unknown,
  mask: unknown,
  property: string,
  expression: string | null
) => ({ op: "setMaskExpression", layer, mask, property, expression });

// ---- plan and batch forms ----
test("the expression selector is an exclusive form of addTextAnimator's selector", () => {
  const layer = { id: 1 };
  for (const selector of [
    { expression: AMOUNT },
    ...Object.keys(A.basedOnByName).map((basedOn) => ({ expression: AMOUNT, basedOn })),
    { basedOn: "words", start: 0 },
    {}
  ])
    assert.equal(
      planProblem(planOf([animator(layer, selector)])),
      undefined,
      JSON.stringify(selector)
    );
  for (const selector of [
    { expression: AMOUNT, shape: "smooth" },
    { expression: AMOUNT, start: 0 },
    { expression: AMOUNT, end: 50 },
    { expression: AMOUNT, offset: [{ frame: 0, value: 0 }] },
    { expression: AMOUNT, basedOn: "paragraphs" },
    { expression: "" },
    { expression: "x".repeat(4001) },
    { expression: null }
  ]) {
    const problem = planProblem(planOf([animator(layer, selector)]));
    assert.equal(problem?.code, "INVALID_VALUE", JSON.stringify(selector));
    assert.equal(problem?.operationIndex, 0);
  }
  // The patch operation keeps the range form only.
  assert.equal(
    planProblem(
      planOf([
        {
          op: "setTextAnimatorSelector",
          layer,
          animator: { index: 1 },
          patch: { expression: AMOUNT }
        }
      ])
    )?.code,
    "INVALID_VALUE"
  );
});

test("setExpression takes one of effect, vector or mask and the four mask values", () => {
  const layer = { id: 1 };
  for (const property of M.keyProperties)
    for (const mask of [{ ref: "m" }, { index: 1 }])
      assert.equal(
        planProblem(
          planOf([
            { op: "addMask", layer, ref: "m", mask: { shape: RECT } },
            maskExpression(layer, mask, property, "value")
          ])
        ),
        undefined
      );
  const base = maskExpression(layer, { index: 1 }, "opacity", "50");
  const refused: [unknown, string][] = [
    [{ ...base, vector: [1] }, "VALIDATION_FAILED"],
    [{ ...base, effect: { ref: "x" } }, "VALIDATION_FAILED"],
    [{ ...base, property: "rotation" }, "INVALID_VALUE"],
    [{ ...base, property: "mode" }, "INVALID_VALUE"],
    [{ ...base, mask: 1 }, "INVALID_VALUE"],
    [{ ...base, mask: { ref: "m", index: 1 } }, "INVALID_VALUE"],
    [{ ...base, expression: "" }, "INVALID_VALUE"]
  ];
  for (const [op, code] of refused)
    assert.equal(planProblem(planOf([op]))?.code, code, JSON.stringify(op));
});

test("both forms compile to their batch operations", async () => {
  const ae = new FakeAe();
  const line = { id: ae.addLayerTo(12, "text", "Line").id };
  const box = { id: ae.addLayerTo(12, "shape", "Box").id };
  const context = await capturePlanContext(ae, 12);
  const { batch } = compilePlan(
    planOf(
      [
        animator(line, { expression: AMOUNT }),
        animator(line, { expression: AMOUNT, basedOn: "lines" }),
        { op: "addMask", layer: box, ref: "m", mask: { shape: RECT } },
        maskExpression(box, { ref: "m" }, "feather", "[time, time]")
      ],
      context.revision
    ),
    context
  );
  assert.deepEqual((batch.operations[0] as { selector: unknown }).selector, {
    expression: AMOUNT,
    basedOn: "characters"
  });
  assert.deepEqual((batch.operations[1] as { selector: unknown }).selector, {
    expression: AMOUNT,
    basedOn: "lines"
  });
  assert.deepEqual(
    batch.operations[3],
    batchMaskExpression(box, { ref: "m" }, "feather", "[time, time]")
  );
  assert.equal(batchProblem(batch), undefined);
});

// ---- the owner switch ----
test("while expressions are off both forms refuse and the AI is not told about them", async () => {
  const ae = new FakeAe();
  const line = { id: ae.addLayerTo(12, "text", "Line").id };
  const describe = async () => {
    const server = createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const reply = (await client.callTool({
      name: "ae_capabilities",
      arguments: { ops: ["addTextAnimator"] }
    })) as { content: { text: string }[] };
    await client.close();
    return reply.content[0]!.text;
  };
  const on = await describe();
  assert.match(on, /expression: string/);
  assert.match(on, /textIndex/);
  setExpressionsOverride(false);
  try {
    const off = await describe();
    assert.doesNotMatch(off, /expression/i);
    assert.match(off, /rampUp/);
    const refused = await problemOf(ae, [animator(line, { expression: AMOUNT })]);
    assert.equal(refused?.code, "UNSUPPORTED");
    assert.match(refused?.message ?? "", /expression selector is off/);
    assert.match(refused?.hint ?? "", /Only the owner can turn them on/);
    assert.equal(await problemOf(ae, [animator(line, { basedOn: "words" })]), undefined);
    const mask = await problemOf(ae, [maskExpression(line, { index: 1 }, "opacity", "50")]);
    assert.match(mask?.message ?? "", /setExpression is off/);
  } finally {
    setExpressionsOverride(true);
  }
});

// ---- core and fake AE ----
test("fake AE: an expression selector applies, inspects, refuses edits and is removable", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "text", "Line");
  const line = { id: layer.id };
  const same = await problemOf(ae, [
    animator(line, { expression: AMOUNT }, { ref: "wave" }),
    {
      op: "setTextAnimatorSelector",
      layer: line,
      animator: { ref: "wave" },
      patch: { basedOn: "words" }
    }
  ]);
  assert.equal(same?.code, "UNSUPPORTED");
  assert.equal(same?.operationIndex, 1);
  const made = await run(ae, [animator(line, { expression: AMOUNT, basedOn: "words" })]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  assert.equal(layer.animators?.[0]?.selectors[0]?.expression, AMOUNT);
  assert.equal(layer.animators?.[0]?.selectors[0]?.basedOn, "words");
  // Capturing the context proves the inspected selector passes the contract.
  const later = await problemOf(ae, [
    { op: "setTextAnimatorSelector", layer: line, animator: { index: 1 }, patch: { start: 5 } }
  ]);
  assert.equal(later?.code, "UNSUPPORTED");
  const removed = await run(ae, [
    { op: "removeTextAnimator", layer: line, animator: { index: 1 } }
  ]);
  assert.equal(removed.status, "ok", JSON.stringify(removed.error));
  assert.equal(layer.animators?.length, 0);
});

test("fake AE: a bad selector expression, blocked text and the legacy engine leave no animator", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "text", "Line");
  const line = { id: layer.id };
  const blocked = await problemOf(ae, [animator(line, { expression: "app.quit()" })]);
  assert.equal(blocked?.code, "UNSUPPORTED");
  assert.match(blocked?.message ?? "", /^addTextAnimator: /);
  ae.expressionEnv.evaluate = () => "ReferenceError: nope is not defined";
  const bad = await run(ae, [animator(line, { expression: "nope" })]);
  assert.equal(bad.error?.code, "INVALID_VALUE");
  assert.match(bad.error?.message ?? "", /addTextAnimator expression error: ReferenceError/);
  ae.expressionEnv.evaluate = () => null;
  ae.expressionEnv.engine = "extendscript";
  const legacy = await run(ae, [animator(line, { expression: "50" })]);
  assert.equal(legacy.error?.code, "UNSUPPORTED");
  assert.equal(legacy.error?.partialChanges, false);
  assert.equal(layer.animators?.length ?? 0, 0);
});

test("fake AE: a mask expression drives, protects and frees its value", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Box");
  const box = { id: layer.id };
  const made = await run(ae, [
    { op: "addMask", layer: box, ref: "m", mask: { shape: RECT } },
    maskExpression(box, { ref: "m" }, "path", MASK_PATH),
    maskExpression(box, { ref: "m" }, "opacity", "time * 50")
  ]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  assert.equal(layer.maskList?.[0]?.path.expression, MASK_PATH);
  assert.equal(layer.maskList?.[0]?.opacity.expression, "time * 50");
  const mask = { index: 1 };
  const keys = { op: "setMaskKeys", layer: box, mask, property: "opacity" };
  const writes: [unknown, string | undefined][] = [
    [{ op: "setMask", layer: box, mask, patch: { opacity: 10 } }, "UNSUPPORTED"],
    [{ op: "setMask", layer: box, mask, patch: { shape: RECT } }, "UNSUPPORTED"],
    [{ ...keys, keys: [{ frame: 0, value: 0 }] }, "UNSUPPORTED"],
    // Values without an expression stay writable.
    [{ op: "setMask", layer: box, mask, patch: { feather: [5, 5] } }, undefined]
  ];
  for (const [op, code] of writes)
    assert.equal((await problemOf(ae, [op]))?.code, code, JSON.stringify(op));
  const freed = await run(ae, [
    maskExpression(box, mask, "opacity", null),
    { op: "setMask", layer: box, mask, patch: { opacity: 10 } }
  ]);
  assert.equal(freed.status, "ok", JSON.stringify(freed.error));
  assert.equal(layer.maskList?.[0]?.opacity.value, 10);
});

test("mask expressions refuse in plan order like the other mask operations", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Box");
  const box = { id: layer.id };
  const add = { op: "addMask", layer: box, ref: "m", mask: { shape: RECT } };
  const m = { ref: "m" };
  const drive = maskExpression(box, m, "expansion", "time");
  const cases: [unknown[], string, number][] = [
    [
      [add, drive, { op: "setMask", layer: box, mask: m, patch: { expansion: 3 } }],
      "UNSUPPORTED",
      2
    ],
    [[add, maskExpression(box, m, "expansion", null)], "INVALID_VALUE", 1],
    [[add, { op: "removeMask", layer: box, mask: m }, drive], "PROPERTY_NOT_FOUND", 2],
    [[maskExpression(box, { index: 1 }, "path", MASK_PATH)], "PROPERTY_NOT_FOUND", 0],
    [[add, maskExpression(box, m, "path", "app.quit()")], "UNSUPPORTED", 1]
  ];
  for (const [operations, code, index] of cases) {
    const problem = await problemOf(ae, operations);
    assert.equal(problem?.code, code, JSON.stringify(operations));
    assert.equal(problem?.operationIndex, index, JSON.stringify(operations));
  }
  const camera = { id: ae.addLayerTo(12, "camera", "Cam").id };
  assert.equal(
    (await problemOf(ae, [maskExpression(camera, { index: 1 }, "opacity", "50")]))?.code,
    "UNSUPPORTED"
  );
  // AE's evaluation error (a path expression returning a number) removes it again.
  assert.equal((await run(ae, [add])).status, "ok");
  ae.expressionEnv.evaluate = () => "expression result must be a path";
  const wrong = await run(ae, [maskExpression(box, { index: 1 }, "path", "5")]);
  assert.equal(wrong.error?.code, "INVALID_VALUE");
  assert.equal(layer.maskList?.[0]?.path.expressionEnabled, false);
  assert.equal(layer.maskList?.[0]?.path.expression, undefined);
  ae.expressionEnv.evaluate = () => null;
  layer.maskList![0]!.locked = true;
  const locked = await run(ae, [maskExpression(box, { index: 1 }, "opacity", "50")]);
  assert.equal(locked.error?.code, "LAYER_LOCKED");
});

test("fake AE and ES3 rename guards read mask and selector expressions", async () => {
  const quote = 'thisComp.layer("Target").transform.opacity';
  const ae = new FakeAe();
  const target = { id: ae.addLayerTo(12, "shape", "Target").id };
  const line = { id: ae.addLayerTo(12, "text", "Line").id };
  const made = await run(ae, [
    animator(line, { expression: quote }),
    { op: "addMask", layer: line, ref: "m", mask: { shape: RECT } },
    maskExpression(line, { ref: "m" }, "opacity", quote)
  ]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const f = es3();
  const native = f.apply([
    batchAnimator(f.text, { expression: 'thisComp.layer("Box").index', basedOn: "words" }),
    batchMask(f.text, "m"),
    batchMaskExpression(f.text, { ref: "m" }, "opacity", 'thisComp.layer("Box").index')
  ]);
  assert.equal(native.status, "ok", JSON.stringify(native.error));
  for (const result of [
    await run(ae, [{ op: "rename", layer: target, name: "New" }]),
    f.apply([{ op: "rename", layer: f.box, name: "New" }])
  ]) {
    assert.equal(result.error?.code, "UNSUPPORTED", JSON.stringify(result));
    assert.match(result.error!.message, /would break 2 expressions/);
    assert.ok(result.error!.message.includes(M.parade + "/" + M.atom + "/" + M.opacity));
    assert.ok(result.error!.message.includes(A.expressionSelector + "/" + A.expressionAmount));
  }
});

test("fake AE and ES3 rename guards tell same-type effects apart by index", async () => {
  // Field report 3: an effect expression replaced earlier in the plan no
  // longer refuses the rename, and two effects of the same type must not be
  // confused. Both sides key the replaced slot by effect index.
  const blur = "ADBE Gaussian Blur 2";
  const blurriness = "ADBE Gaussian Blur 2-0001";
  const quote = 'layer("Target").opacity';
  const setFirst = (layer: unknown) => ({
    op: "setExpression",
    layer,
    effect: { index: 1, matchName: blur },
    property: blurriness,
    expression: "time"
  });
  const rename = (layer: unknown) => ({ op: "rename", layer, name: "New" });

  // Fake AE side.
  const ae = new FakeAe();
  const target = ae.addLayerTo(12, "shape", "Target");
  target.effects = [fakeEffect(blur), fakeEffect(blur)];
  for (const effect of target.effects) effect.params![0]!.expression = quote;
  const fakeResult = await run(ae, [setFirst({ id: target.id }), rename({ id: target.id })]);
  assert.equal(fakeResult.error?.code, "UNSUPPORTED", JSON.stringify(fakeResult));
  assert.match(fakeResult.error!.message, /would break 1 expression/);

  // ES3 host side, same scenario.
  const f = es3();
  f.evaluate(
    'var targetLayer = makeLayer("shape"); targetLayer.name = "Target"; allLayers.push(targetLayer);' +
      "targetLayer.effects.nodes.push(effectNode('" +
      blur +
      "'), effectNode('" +
      blur +
      "'));" +
      "targetLayer.effects.nodes[0].params[0].expression = '" +
      quote +
      "';" +
      "targetLayer.effects.nodes[1].params[0].expression = '" +
      quote +
      "';"
  );
  const targetId = f.evaluate<number>("targetLayer.id");
  const hostResult = f.apply([setFirst({ id: targetId }), rename({ id: targetId })]);
  assert.equal(hostResult.error?.code, "UNSUPPORTED", JSON.stringify(hostResult));
  assert.match(hostResult.error!.message, /would break 1 expression/);
});

// ---- ES3 host ----
test("ES3 host builds an expression selector instead of the range one and reports it", () => {
  const f = es3();
  const made = f.apply([batchAnimator(f.text, { expression: AMOUNT, basedOn: "words" })]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const node = "textLayer.animators.nodes[0]";
  assert.equal(f.evaluate(node + ".selectors.length"), 1);
  assert.equal(f.evaluate(node + ".selectors[0].matchName"), A.expressionSelector);
  assert.equal(f.evaluate(node + ".selectors[0].type2.value"), A.basedOnByName.words);
  assert.equal(f.evaluate(node + ".selectors[0].amount.expression"), AMOUNT);
  assert.equal(f.evaluate(node + ".name"), "Wave");
  const inspected = f.call("inspectLayers", { compId: 12, layerIds: [f.text.id] }).data as {
    layers: { textAnimators: { items: { selectors: unknown[] }[] } }[];
  };
  const absent = { value: null, keyed: false, expressionEnabled: false };
  assert.deepEqual(inspected.layers[0]!.textAnimators.items[0]!.selectors, [
    {
      index: 1,
      basedOn: "words",
      units: null,
      shape: null,
      start: absent,
      end: absent,
      offset: absent,
      expressionText: AMOUNT,
      expressionLength: AMOUNT.length
    }
  ]);
  const patch = {
    op: "setTextAnimatorSelector",
    layer: f.text,
    animator: { index: 1 },
    selector: 1,
    patch: { basedOn: "lines" }
  };
  const before = f.revision();
  const refused = f.apply([patch]);
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.equal(f.revision(), before);
  const same = f.apply([
    batchAnimator(f.text, { expression: "50", basedOn: "words" }, "a"),
    { ...patch, animator: { ref: "a" } }
  ]);
  assert.equal(same.error?.code, "UNSUPPORTED");
  assert.equal(same.error?.partialChanges, false);
  const removed = f.apply([{ op: "removeTextAnimator", layer: f.text, animator: { index: 1 } }]);
  assert.equal(removed.status, "ok", JSON.stringify(removed.error));
  assert.equal(f.evaluate("textLayer.animators.nodes.length"), 0);
});

test("ES3 host leaves no half-built animator when the expression or a native name fails", () => {
  const spec = { expression: AMOUNT, basedOn: "characters" };
  const cases: [string, unknown, string, RegExp][] = [
    ["", { ...spec, expression: "BOOM" }, "INVALID_VALUE", /expression error: Error: BOOM/],
    [
      "canAdd = false;",
      spec,
      "UNSUPPORTED",
      /cannot add an Expression selector \(ADBE Text Expressible Selector\)/
    ],
    [
      'animatorContract.expressionAmount = "gone";',
      spec,
      "UNSUPPORTED",
      /no Amount that takes an expression/
    ],
    ['animatorContract.type = "gone";', spec, "UNSUPPORTED", /no Based On property/]
  ];
  for (const [setup, selector, code, message] of cases) {
    const f = es3();
    // The stub reads its own copy of the names, so changing it models an AE
    // whose selector lacks that property.
    f.evaluate(
      "var canAdd = true; Object.defineProperty(textLayer.animators, 'noExpressionSelector', {get: function () { return !canAdd; }});" +
        setup
    );
    const result = f.apply([batchAnimator(f.text, null), batchAnimator(f.text, selector)]);
    assert.equal(result.status, "partial", JSON.stringify(result));
    assert.equal(result.error?.code, code, JSON.stringify(result.error));
    assert.equal(result.error?.operationIndex, 1);
    assert.match(result.error?.message ?? "", message);
    // The earlier animator stays; the failed one is gone.
    assert.equal(f.evaluate("textLayer.animators.nodes.length"), 1, message.source);
  }
});

test("ES3 host refuses the legacy engine and blocked text before any write", () => {
  const f = es3();
  assert.equal(f.apply([batchMask(f.box)]).status, "ok");
  const before = f.revision();
  const blocked = [
    batchAnimator(f.text, { expression: "app.quit()", basedOn: "words" }),
    batchMaskExpression(f.box, { index: 1 }, "opacity", "app.quit()")
  ];
  for (const op of blocked) {
    const node = batchProblem(f.batch([op]));
    const host = f.apply([op]);
    assert.equal(node?.code, "UNSUPPORTED");
    assert.equal(host.error?.code, "UNSUPPORTED");
    assert.equal(host.error?.message, node?.message);
  }
  f.evaluate('app.project.expressionEngine = "extendscript"');
  for (const op of [
    batchAnimator(f.text, { expression: "50", basedOn: "words" }),
    batchMaskExpression(f.box, { index: 1 }, "opacity", "50")
  ]) {
    const legacy = f.apply([op]);
    assert.equal(legacy.error?.code, "UNSUPPORTED");
    assert.match(legacy.error?.message ?? "", /JavaScript expression engine/);
    assert.equal(legacy.error?.partialChanges, false);
  }
  assert.equal(f.revision(), before);
});

test("Node and ES3 agree on the batch forms", () => {
  const f = es3();
  assert.equal(f.apply([batchMask(f.box)]).status, "ok");
  const cases: unknown[] = [
    batchAnimator(f.text, { expression: "50" }),
    batchAnimator(f.text, { expression: "50", basedOn: "x" }),
    batchAnimator(f.text, { expression: "50", basedOn: "words", start: 0 }),
    batchAnimator(f.text, { expression: "", basedOn: "words" }),
    batchAnimator(f.text, { expression: "x".repeat(4001), basedOn: "words" }),
    batchMaskExpression(f.box, { index: 1 }, "mode", "50"),
    batchMaskExpression(f.box, { index: 0 }, "opacity", "50"),
    batchMaskExpression(f.box, { ref: "missing" }, "opacity", "50"),
    batchMaskExpression({ ref: "nope" }, { index: 1 }, "opacity", "50"),
    { ...batchMaskExpression(f.box, { index: 1 }, "opacity", "50"), vector: [1] },
    batchMaskExpression(f.box, { index: 1 }, "opacity", "")
  ];
  for (const op of cases) {
    const node = batchProblem(f.batch([op]));
    const host = f.apply([op]);
    assert.ok(node, JSON.stringify(op));
    assert.equal(host.error?.code, node.code, JSON.stringify(op));
    assert.equal(host.error?.partialChanges, false, JSON.stringify(op));
  }
});

test("ES3 host drives, protects and frees mask values", () => {
  const f = es3();
  const made = f.apply([
    batchMask(f.box, "m"),
    batchMaskExpression(f.box, { ref: "m" }, "path", MASK_PATH),
    batchMaskExpression(f.box, { ref: "m" }, "feather", "[time, time]")
  ]);
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const prop = (name: string) => `boxLayer.masks.nodes[0].props[${JSON.stringify(name)}]`;
  assert.equal(f.evaluate(prop(M.shape) + ".expression"), MASK_PATH);
  assert.equal(f.evaluate(prop(M.feather) + ".expression"), "[time, time]");
  const mask = { index: 1 };
  const on = (property: string, expression: string | null) =>
    batchMaskExpression(f.box, mask, property, expression);
  const setMask = (patch: unknown) => ({ op: "setMask", layer: f.box, mask, patch });
  const keys = {
    op: "setMaskKeys",
    layer: f.box,
    mask,
    property: "opacity",
    keys: [{ frame: 0, value: 0, ease: "linear" }]
  };
  const refusals: [unknown[], string][] = [
    [[setMask({ feather: [1, 1] })], "UNSUPPORTED"],
    [[on("opacity", "50"), setMask({ opacity: 5 })], "UNSUPPORTED"],
    [[on("opacity", "50"), keys], "UNSUPPORTED"],
    [[on("opacity", null)], "INVALID_VALUE"],
    [[on("feather", null), on("feather", null)], "INVALID_VALUE"],
    [[{ op: "removeMask", layer: f.box, mask }, on("opacity", "50")], "PROPERTY_NOT_FOUND"]
  ];
  for (const [operations, code] of refusals) {
    const result = f.apply(operations);
    assert.equal(result.error?.code, code, JSON.stringify(operations));
    assert.equal(result.error?.partialChanges, false, JSON.stringify(operations));
  }
  const freed = f.apply([on("feather", null), setMask({ feather: [4, 4] })]);
  assert.equal(freed.status, "ok", JSON.stringify(freed.error));
  assert.deepEqual([...f.evaluate<number[]>(prop(M.feather) + ".value")], [4, 4]);
  // AE's error text removes the expression again.
  const bad = f.apply([on("opacity", "BOOM")]);
  assert.equal(bad.error?.code, "INVALID_VALUE");
  assert.match(bad.error?.message ?? "", /setExpression expression error: Error: BOOM/);
  assert.equal(f.evaluate(prop(M.opacity) + ".expression"), "");
  assert.equal(f.evaluate(prop(M.opacity) + ".expressionEnabled"), false);
  // Locked masks and layers refuse like the other mask operations.
  f.evaluate("boxLayer.masks.nodes[0].locked = true");
  assert.equal(f.apply([on("opacity", "50")]).error?.code, "LAYER_LOCKED");
  f.evaluate("boxLayer.masks.nodes[0].locked = false; boxLayer.locked = true");
  assert.equal(f.apply([on("opacity", "50")]).error?.code, "LAYER_LOCKED");
});

test("an expression selector has no keys, so the layer can be retimed in the same batch", () => {
  const f = es3();
  const operations = [
    batchAnimator(f.text, { expression: "50", basedOn: "words" }),
    { op: "offsetKeys", layer: f.text, frames: 2 }
  ];
  assert.equal(batchProblem(f.batch(operations)), undefined);
  assert.notEqual(f.apply(operations).error?.code, "VALIDATION_FAILED");
});
