import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  validateHostResult,
  type BatchOperation,
  type HostBatch,
  type HostResult
} from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// Field report 2: the host preflight refuses renames that would break
// expressions quoting the old name, unless the op carries expressions: "keep".
const source = hostSource();

function fixture(globals: Record<string, unknown> = {}) {
  const context = createContext(globals);
  runInContext(nativeStub, context);
  runInContext(source, context);
  function evaluate<T = unknown>(code: string): T {
    return runInContext(code, context) as T;
  }
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "req", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  function apply(operations: BatchOperation[], compId: number | null = 12): HostResult {
    const expectRevision =
      compId === null
        ? call("inspectProject").revision!
        : call("inspectComp", { compId }).revision!;
    const batch: HostBatch = {
      schemaVersion: 1,
      taskId: "test",
      summary: "Rename guard test",
      compId,
      expectRevision,
      operations
    };
    return call("applyBatch", { batch });
  }
  return { context, evaluate, call, apply };
}

// An expression on the user layer's (id 431) opacity quoting the given text.
function quoteExpression(f: ReturnType<typeof fixture>, text: string, prop = "ADBE Opacity"): void {
  f.evaluate(
    "allLayers[0].transforms[" +
      JSON.stringify(prop) +
      "].expression = " +
      JSON.stringify(text) +
      "; allLayers[0].transforms[" +
      JSON.stringify(prop) +
      "].expressionEnabled = true;"
  );
}

const renameUser: BatchOperation = { op: "rename", layer: { id: 431 }, name: "Renamed artwork" };

test("rename refuses UNSUPPORTED when a same-comp expression quotes the old name", () => {
  const f = fixture();
  quoteExpression(f, 'layer("User artwork").opacity');
  const result = f.apply([renameUser]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(result.error?.operationIndex, 0);
  const message = result.error?.message ?? "";
  assert.match(message, /would break 1 expression that quote the old name "User artwork"/);
  assert.match(message, /operation 0/);
  assert.match(
    message,
    /comp "Test comp" > layer "User artwork" > ADBE Transform Group\/ADBE Opacity/
  );
  assert.match(message, /expressions: "keep"/);
  assert.match(message, /or keep the old name/);
  // Nothing was mutated.
  assert.equal(f.evaluate("allLayers[0].name"), "User artwork");
});

test("rename with expressions: keep applies and warns with the same places", () => {
  const f = fixture();
  quoteExpression(f, 'layer("User artwork").opacity');
  const result = f.apply([{ ...renameUser, expressions: "keep" }]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("allLayers[0].name"), "Renamed artwork");
  assert.equal(result.warnings.length, 1);
  const warning = result.warnings[0]!;
  assert.match(warning, /ran with expressions: "keep"/);
  assert.match(warning, /1 expression still quotes the old name "User artwork"/);
  assert.match(
    warning,
    /comp "Test comp" > layer "User artwork" > ADBE Transform Group\/ADBE Opacity/
  );
  assert.match(warning, /Set the new expression text to repair them/);
});

test('the name must match exactly: layer("User artwork 2") does not count', () => {
  const f = fixture();
  quoteExpression(f, 'layer("User artwork 2").opacity');
  const result = f.apply([renameUser]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(result.warnings.length, 0);
});

test("single quotes and whitespace inside the parentheses count", () => {
  const f = fixture();
  quoteExpression(f, "layer( 'User artwork' ).opacity");
  const result = f.apply([renameUser]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "UNSUPPORTED");
});

test("escaped quotes and backslashes in the name match", () => {
  const f = fixture();
  // The layer is renamed first so its name carries a quote and a backslash.
  f.evaluate('allLayers[0].name = "Art \\"quoted\\" \\\\ tail"');
  quoteExpression(f, 'layer("Art \\"quoted\\" \\\\ tail").opacity');
  const result = f.apply([{ op: "rename", layer: { id: 431 }, name: "Plain" }]);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.ok((result.error?.message ?? "").includes('old name "Art "quoted" \\ tail"'));
});

test("an expression in another comp counts only with comp(<this comp>) and layer(<old>)", () => {
  const f = fixture();
  f.evaluate(
    "var other = nativeComp('Other comp', 1920, 1080, 1, 2, 30);" +
      "var otherLayer = makeLayer('text'); otherLayer.name = 'Other layer';" +
      "otherLayer.containingComp = other; other.nativeLayers.push(otherLayer); otherLayers.push(otherLayer);"
  );
  // With comp("Test comp") the expression reaches into the renamed layer's comp.
  f.evaluate(
    "otherLayer.transforms['ADBE Opacity'].expression =" +
      ' \'comp("Test comp").layer("User artwork").opacity\';' +
      "otherLayer.transforms['ADBE Opacity'].expressionEnabled = true;"
  );
  const refused = f.apply([renameUser]);
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.match(
    refused.error?.message ?? "",
    /comp "Other comp" > layer "Other layer" > ADBE Transform Group\/ADBE Opacity/
  );
  // Without comp("Test comp") the reference points into the other comp itself.
  f.evaluate(
    "otherLayer.transforms['ADBE Opacity'].expression = 'layer(\"User artwork\").opacity';"
  );
  const safe = f.apply([renameUser]);
  assert.equal(safe.status, "ok", safe.error?.message);
});

test("a same-name layer above the target means expressions resolve there, so the rename is safe", () => {
  const f = fixture();
  const created = f.apply([
    {
      op: "createText",
      ref: "lower",
      name: "Dup",
      text: "lower",
      style: { font: "ArialMT", size: 12, fill: [1, 1, 1] },
      position: [0, 0],
      box: null
    },
    {
      op: "createText",
      ref: "upper",
      name: "Dup",
      text: "upper",
      style: { font: "ArialMT", size: 12, fill: [1, 1, 1] },
      position: [0, 0],
      box: null
    }
  ]);
  assert.equal(created.status, "ok", created.error?.message);
  const [lowerId, upperId] = created.createdLayerIds as [number, number];
  quoteExpression(f, 'layer("Dup").opacity', "ADBE Rotate Z");
  // The lower "Dup" has a same-name layer above it: expressions point there.
  const safe = f.apply([{ op: "rename", layer: { id: lowerId }, name: "Dup lower" }]);
  assert.equal(safe.status, "ok", safe.error?.message);
  assert.equal(safe.warnings.length, 0);
  // The upper "Dup" is the one expressions resolve to: renaming it refuses.
  const refused = f.apply([{ op: "rename", layer: { id: upperId }, name: "Dup upper" }]);
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "UNSUPPORTED");
});

test("an expression removed by an earlier setExpression in the plan causes no refusal", () => {
  const f = fixture();
  quoteExpression(f, 'layer("User artwork").opacity');
  const result = f.apply([
    {
      op: "setExpression",
      layer: { id: 431 },
      effect: null,
      property: ["ADBE Transform Group", "ADBE Opacity"],
      expression: null
    },
    renameUser
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(result.warnings.length, 0);
});

test("renameItem refuses when an expression quotes the old comp name", () => {
  const f = fixture();
  quoteExpression(f, 'comp("Test comp").layer("User artwork").opacity');
  const result = f.apply([{ op: "renameItem", item: { id: 12 }, name: "Renamed comp" }], null);
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(result.error?.operationIndex, 0);
  assert.match(result.error?.message ?? "", /Renaming this comp would break 1 expression/);
  assert.match(result.error?.message ?? "", /expressions: "keep"/);
});

test("renameItem with expressions: keep warns; a footage item matches footage(...) only", () => {
  const f = fixture();
  const clipId = f.evaluate<number>(
    "var clip = nativeSource('Clip', [100, 100], [1, 0, 0], 1); clip.id"
  );
  quoteExpression(f, 'footage("Clip").width');
  const kept = f.apply(
    [{ op: "renameItem", item: { id: clipId }, name: "Renamed clip", expressions: "keep" }],
    null
  );
  assert.equal(kept.status, "ok", kept.error?.message);
  assert.equal(kept.warnings.length, 1);
  assert.match(kept.warnings[0]!, /Renaming this footage item ran with expressions: "keep"/);
  // A comp("Clip") reference does not count for a footage item.
  quoteExpression(f, 'comp("Clip").width', "ADBE Rotate Z");
  const safe = f.apply([{ op: "renameItem", item: { id: clipId }, name: "Again" }], null);
  assert.equal(safe.status, "ok", safe.error?.message);
});

test("renameItem never scans folders and skips a no-op name", () => {
  const f = fixture();
  f.evaluate(
    "var fold = new FolderItem(); fold.id = 98765; fold.name = 'Fold';" +
      "fold.parentFolder = rootFolder; nativeItems.push(fold); app.project.numItems = nativeItems.length;"
  );
  quoteExpression(f, 'comp("Fold").layer("User artwork").opacity');
  const folder = f.apply([{ op: "renameItem", item: { id: 98765 }, name: "Renamed fold" }], null);
  assert.equal(folder.status, "ok", folder.error?.message);
  assert.equal(folder.warnings.length, 0);
  // Renaming a comp to its own name is a no-op and skips the scan.
  quoteExpression(f, 'comp("Test comp").layer("User artwork").opacity', "ADBE Rotate Z");
  const noop = f.apply([{ op: "renameItem", item: { id: 12 }, name: "Test comp" }], null);
  assert.equal(noop.status, "ok", noop.error?.message);
  assert.equal(noop.warnings.length, 0);
});

test("renaming a layer to its own name skips the guard", () => {
  const f = fixture();
  quoteExpression(f, 'layer("User artwork").opacity');
  const result = f.apply([{ op: "rename", layer: { id: 431 }, name: "User artwork" }]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(result.warnings.length, 0);
});

test("layers created by the same plan ({ref} targets) are not scanned", () => {
  const f = fixture();
  quoteExpression(f, 'layer("Title").opacity');
  const result = f.apply([
    {
      op: "createText",
      ref: "title",
      name: "Title",
      text: "hi",
      style: { font: "ArialMT", size: 12, fill: [1, 1, 1] },
      position: [0, 0],
      box: null
    },
    { op: "rename", layer: { ref: "title" }, name: "Renamed title" }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(result.warnings.length, 0);
});

test("the scan budget ends the walk with a warning instead of a refusal", () => {
  // A Date that advances 20 s per read: the 12 s scan budget ends at the
  // first property, so no expression is seen and nothing is refused.
  let calls = 0;
  function FakeDate() {}
  FakeDate.prototype.getTime = function (): number {
    calls += 1;
    return calls * 20000;
  };
  const f = fixture({ Date: FakeDate });
  quoteExpression(f, 'layer("User artwork").opacity');
  const result = f.apply([renameUser]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(f.evaluate("allLayers[0].name"), "Renamed artwork");
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0]!, /scan reached its 12 s budget/);
  assert.match(result.warnings[0]!, /were not checked/);
});

test("no rename in the batch means no expression scan at all", () => {
  // A Date that throws once the execute call's own two reads are done: any
  // scan would read the clock again and fail the batch.
  let calls = 0;
  let limit = Infinity;
  function FakeDate() {}
  FakeDate.prototype.getTime = function (): number {
    calls += 1;
    if (calls > limit) throw new Error("clock read outside execute");
    return 1000 + calls;
  };
  const f = fixture({ Date: FakeDate });
  quoteExpression(f, 'layer("User artwork").opacity', "ADBE Rotate Z");
  // apply() reads the clock for inspectComp and applyBatch (two reads each);
  // any scan would read it again and fail the batch.
  limit = calls + 4;
  const result = f.apply([
    {
      op: "setProperty",
      layer: { id: 431 },
      path: ["ADBE Transform Group", "ADBE Opacity"],
      value: 50
    }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(result.warnings.length, 0);
});

test("batch validation accepts expressions: keep and refuses other values", () => {
  const f = fixture();
  const bad = f.apply([{ ...renameUser, expressions: "drop" as "keep" }]);
  assert.equal(bad.status, "error");
  assert.equal(bad.error?.code, "INVALID_VALUE");
  assert.match(bad.error?.message ?? "", /the only allowed value is "keep"/);
  const good = f.apply([{ ...renameUser, expressions: "keep" }]);
  assert.equal(good.status, "ok", good.error?.message);
  // The same field check applies to project-scoped renameItem batches.
  const badItem = f.apply(
    [{ op: "renameItem", item: { id: 12 }, name: "Renamed comp", expressions: "drop" as "keep" }],
    null
  );
  assert.equal(badItem.status, "error");
  assert.equal(badItem.error?.code, "INVALID_VALUE");
  assert.match(badItem.error?.message ?? "", /the only allowed value is "keep"/);
});

// Field report 3: an effect expression replaced or removed earlier in the plan
// no longer refuses the rename; the scan looks the model up by effect index.
test("FR4a: an effect expression replaced earlier in the plan no longer refuses the rename", () => {
  const setup =
    "app.project.expressionEngine = 'javascript-1.0';" +
    "user.effects.nodes.push(effectNode('ADBE Gaussian Blur 2'), effectNode('ADBE Gaussian Blur 2'));" +
    "user.effects.nodes[0].params[0].expression = 'layer(\"User artwork\").opacity';" +
    "user.effects.nodes[1].params[0].expression = 'layer(\"User artwork\").opacity';";
  // Both same-type effects quote the old name; replacing only the first must
  // not be confused with the second (index tokens, not matchName paths).
  const f = fixture();
  f.evaluate(setup);
  const replaced = f.apply([
    {
      op: "setExpression",
      layer: { id: 431 },
      effect: { index: 1, matchName: "ADBE Gaussian Blur 2" },
      property: "ADBE Gaussian Blur 2-0001",
      expression: "time"
    },
    renameUser
  ]);
  // The second effect still quotes the old name: the rename still refuses.
  assert.equal(replaced.status, "error", JSON.stringify(replaced));
  assert.equal(replaced.error?.code, "UNSUPPORTED");
  assert.match(replaced.error?.message ?? "", /would break 1 expression/);
  // Replacing both expressions clears the refusal.
  const f2 = fixture();
  f2.evaluate(setup);
  const cleared = f2.apply([
    {
      op: "setExpression",
      layer: { id: 431 },
      effect: { index: 1, matchName: "ADBE Gaussian Blur 2" },
      property: "ADBE Gaussian Blur 2-0001",
      expression: "time"
    },
    {
      op: "setExpression",
      layer: { id: 431 },
      effect: { index: 2, matchName: "ADBE Gaussian Blur 2" },
      property: "ADBE Gaussian Blur 2-0001",
      expression: null
    },
    renameUser
  ]);
  assert.equal(cleared.status, "ok", JSON.stringify(cleared.error));
  assert.equal(f2.evaluate("allLayers[0].name"), "Renamed artwork");
  // Control: untouched effect expressions still refuse the rename.
  const f3 = fixture();
  f3.evaluate(setup);
  const refused = f3.apply([renameUser]);
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.match(refused.error?.message ?? "", /would break 2 expressions/);
});

// Field report 3: renameItem also renames layers that follow the item's name.
test("FR4b: renameItem refuses when an implicit-named source layer's name is quoted", () => {
  const f = fixture();
  const clipId = f.evaluate<number>(
    "var clip = nativeSource('Clip', [100, 100], [1, 0, 0], 1);" +
      "var lay = makeLayer('footage'); lay.name = 'Clip'; lay.source = clip; lay.isNameSet = false;" +
      "lay.id = 557; allLayers.unshift(lay); clip.id"
  );
  // An expression in the same comp quotes the implicit layer name.
  f.evaluate(
    "allLayers[1].transforms['ADBE Opacity'].expression = 'layer(\"Clip\").width';" +
      "allLayers[1].transforms['ADBE Opacity'].expressionEnabled = true;"
  );
  const refused = f.apply([{ op: "renameItem", item: { id: clipId }, name: "Renamed clip" }], null);
  assert.equal(refused.status, "error", JSON.stringify(refused));
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.match(refused.error?.message ?? "", /Renaming this footage item would break 1 expression/);
  // A layer with its own name is not renamed with the item: no refusal.
  const f2 = fixture();
  const clipId2 = f2.evaluate<number>(
    "var clip = nativeSource('Clip', [100, 100], [1, 0, 0], 1);" +
      "var lay = makeLayer('footage'); lay.name = 'Clip'; lay.source = clip; lay.isNameSet = true;" +
      "lay.id = 557; allLayers.unshift(lay); clip.id"
  );
  f2.evaluate(
    "allLayers[1].transforms['ADBE Opacity'].expression = 'layer(\"Clip\").width';" +
      "allLayers[1].transforms['ADBE Opacity'].expressionEnabled = true;"
  );
  const safe = f2.apply([{ op: "renameItem", item: { id: clipId2 }, name: "Renamed clip" }], null);
  assert.equal(safe.status, "ok", JSON.stringify(safe.error));
  // A same-name layer above that is not renamed with the item wins the name.
  const f3 = fixture();
  const clipId3 = f3.evaluate<number>(
    "var clip = nativeSource('Clip', [100, 100], [1, 0, 0], 1);" +
      "var lower = makeLayer('footage'); lower.name = 'Clip'; lower.source = clip; lower.isNameSet = false;" +
      "lower.id = 557; allLayers.unshift(lower);" +
      "var upper = makeLayer('text'); upper.name = 'Clip'; upper.isNameSet = true; upper.id = 558;" +
      "allLayers.unshift(upper); clip.id"
  );
  f3.evaluate(
    "allLayers[2].transforms['ADBE Opacity'].expression = 'layer(\"Clip\").width';" +
      "allLayers[2].transforms['ADBE Opacity'].expressionEnabled = true;"
  );
  const safeAbove = f3.apply(
    [{ op: "renameItem", item: { id: clipId3 }, name: "Renamed clip" }],
    null
  );
  assert.equal(safeAbove.status, "ok", JSON.stringify(safeAbove.error));
});

test("renameItem counts an expression once when two unnamed layers follow the item", () => {
  const f = fixture();
  const clipId = f.evaluate<number>(
    "var clip = nativeSource('Clip', [100, 100], [1, 0, 0], 1), n, lay;" +
      "for (n = 0; n < 2; n += 1) { lay = makeLayer('footage'); lay.name = 'Clip';" +
      " lay.source = clip; lay.isNameSet = false; lay.id = 557 + n; allLayers.unshift(lay); }" +
      "allLayers[2].transforms['ADBE Opacity'].expression = 'layer(\"Clip\").width';" +
      "allLayers[2].transforms['ADBE Opacity'].expressionEnabled = true; clip.id"
  );
  const refused = f.apply([{ op: "renameItem", item: { id: clipId }, name: "New clip" }], null);
  assert.match(refused.error?.message ?? "", /would break 1 expression that/);
});

// Field report 3: replaceSource on an unnamed layer renames it, so the same
// guard applies.
test("FR4c: replaceSource on an implicit-named layer guards the layer name quotes", () => {
  const f = fixture();
  const clipId = f.evaluate<number>(
    "var clip = nativeFootage('Clip', 'C:\\\\media\\\\clip.mov', false);" +
      "var other = nativeFootage('Other', 'C:\\\\media\\\\other.mov', false);" +
      "var lay = makeLayer('footage'); lay.name = 'Clip'; lay.source = clip; lay.isNameSet = false;" +
      "lay.id = 557; allLayers.unshift(lay); other.id"
  );
  f.evaluate(
    "allLayers[1].transforms['ADBE Opacity'].expression = 'layer(\"Clip\").width';" +
      "allLayers[1].transforms['ADBE Opacity'].expressionEnabled = true;"
  );
  const refused = f.apply([{ op: "replaceSource", layer: { id: 557 }, item: { id: clipId } }]);
  assert.equal(refused.status, "error", JSON.stringify(refused));
  assert.match(refused.error?.message ?? "", /rename it or set the new expression text first/);
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.match(refused.error?.message ?? "", /This replaceSource would break 1 expression/);
  assert.equal(refused.error?.partialChanges, false);
  // A layer with its own name keeps it: no refusal.
  const f2 = fixture();
  const clipId2 = f2.evaluate<number>(
    "var clip = nativeFootage('Clip', 'C:\\\\media\\\\clip.mov', false);" +
      "var other = nativeFootage('Other', 'C:\\\\media\\\\other.mov', false);" +
      "var lay = makeLayer('footage'); lay.name = 'Mine'; lay.source = clip; lay.isNameSet = true;" +
      "lay.id = 557; allLayers.unshift(lay); other.id"
  );
  f2.evaluate(
    "allLayers[1].transforms['ADBE Opacity'].expression = 'layer(\"Clip\").width';" +
      "allLayers[1].transforms['ADBE Opacity'].expressionEnabled = true;"
  );
  const safe = f2.apply([{ op: "replaceSource", layer: { id: 557 }, item: { id: clipId2 } }]);
  assert.equal(safe.status, "ok", JSON.stringify(safe.error));
});

// Field report host-b 2 (AE 26.5 probe): FootageItem.replace renames an item
// that still carries its file's name, and layers that follow the item name
// change too, so replaceFootage runs the same expression guard as renameItem.
function importFootage(f: ReturnType<typeof fixture>, file: string): number {
  f.evaluate(
    "stubFiles[" +
      JSON.stringify(file) +
      "] = { length: 100, width: 200, height: 200, isStill: true };"
  );
  const imp = f.apply(
    [
      {
        op: "importFile",
        ref: "v",
        file,
        as: "footage",
        sequence: false,
        frameRate: null,
        folder: null
      }
    ],
    null
  );
  assert.equal(imp.status, "ok", JSON.stringify(imp.error));
  return (imp.data as { createdSourceRefs: Record<string, number> }).createdSourceRefs.v!;
}

function itemName(f: ReturnType<typeof fixture>, id: number): string {
  return f.evaluate<string>(
    "(function(){ for (var i = 0; i < nativeItems.length; i += 1) if (nativeItems[i].id === " +
      id +
      ") return nativeItems[i].name; return null; })()"
  );
}

function stubReplacement(f: ReturnType<typeof fixture>, file: string): void {
  f.evaluate(
    "stubFiles[" +
      JSON.stringify(file) +
      "] = { length: 100, width: 200, height: 200, isStill: true };"
  );
}

test("replaceFootage refuses when an expression quotes the item's file name", () => {
  const f = fixture();
  const v1 = "C:\\media\\logo_v1.png";
  const v2 = "C:\\media\\logo_v2.png";
  const id = importFootage(f, v1);
  stubReplacement(f, v2);
  assert.equal(itemName(f, id), "logo_v1.png");
  quoteExpression(f, 'footage("logo_v1.png").width');
  const refused = f.apply(
    [{ op: "replaceFootage", item: { id }, file: v2, sequence: false }],
    null
  );
  assert.equal(refused.status, "error", JSON.stringify(refused));
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.equal(refused.error?.operationIndex, 0);
  const message = refused.error?.message ?? "";
  assert.match(
    message,
    /Replacing this footage item's file would break 1 expression that quote the old name "logo_v1\.png"/
  );
  assert.match(message, /operation 0/);
  assert.match(message, /set the new expression text in an earlier plan/);
  // Nothing was mutated.
  assert.equal(itemName(f, id), "logo_v1.png");
});

test("replaceFootage refuses when a layer following the item name is quoted", () => {
  const f = fixture();
  const v1 = "C:\\media\\logo_v1.png";
  const v2 = "C:\\media\\logo_v2.png";
  const id = importFootage(f, v1);
  stubReplacement(f, v2);
  // A layer that uses the item as source without a name of its own follows
  // the item name (AE 26.5 probe), so its layer("...") quotes break too.
  f.evaluate(
    "(function(){ var item = null; for (var i = 0; i < nativeItems.length; i += 1) if (nativeItems[i].id === " +
      id +
      ") item = nativeItems[i];" +
      " var lay = makeLayer('footage'); lay.name = 'logo_v1.png'; lay.source = item; lay.isNameSet = false;" +
      " lay.id = 557; allLayers.unshift(lay); })()"
  );
  f.evaluate(
    "allLayers[1].transforms['ADBE Opacity'].expression = 'layer(\"logo_v1.png\").width';" +
      "allLayers[1].transforms['ADBE Opacity'].expressionEnabled = true;"
  );
  const refused = f.apply(
    [{ op: "replaceFootage", item: { id }, file: v2, sequence: false }],
    null
  );
  assert.equal(refused.status, "error", JSON.stringify(refused));
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.match(
    refused.error?.message ?? "",
    /Replacing this footage item's file would break 1 expression/
  );
});

test("replaceFootage skips the guard for a custom item name and for the same file name", () => {
  const f = fixture();
  const v1 = "C:\\media\\logo_v1.png";
  const v2 = "C:\\media\\logo_v2.png";
  const id = importFootage(f, v1);
  stubReplacement(f, v2);
  // An item with a custom name keeps it (AE 26.5 probe): no rename, no refusal.
  f.evaluate(
    "(function(){ for (var i = 0; i < nativeItems.length; i += 1) if (nativeItems[i].id === " +
      id +
      ") nativeItems[i].name = 'My logo'; })()"
  );
  quoteExpression(f, 'footage("My logo").width');
  const custom = f.apply([{ op: "replaceFootage", item: { id }, file: v2, sequence: false }], null);
  assert.equal(custom.status, "ok", JSON.stringify(custom.error));
  assert.equal(itemName(f, id), "My logo");
  // The same leaf name in another folder renames nothing: no refusal either.
  const f2 = fixture();
  const same = "D:\\other\\logo_v1.png";
  const id2 = importFootage(f2, v1);
  stubReplacement(f2, same);
  quoteExpression(f2, 'footage("logo_v1.png").width');
  const sameName = f2.apply(
    [{ op: "replaceFootage", item: { id: id2 }, file: same, sequence: false }],
    null
  );
  assert.equal(sameName.status, "ok", JSON.stringify(sameName.error));
  assert.equal(itemName(f2, id2), "logo_v1.png");
});

test("replaceFootage guards a file name with spaces, which File.name gives encoded", () => {
  const f = fixture();
  const v2 = "C:\\media\\my logo v2.png";
  const id = importFootage(f, "C:\\media\\my logo v1.png");
  stubReplacement(f, v2);
  quoteExpression(f, 'footage("my logo v1.png").width');
  const refused = f.apply(
    [{ op: "replaceFootage", item: { id }, file: v2, sequence: false }],
    null
  );
  assert.equal(refused.error?.code, "UNSUPPORTED", JSON.stringify(refused));
  assert.match(refused.error?.message ?? "", /the old name "my logo v1\.png"/);
});
