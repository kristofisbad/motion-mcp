import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlanOperation } from "@motion-mcp/contracts";
import {
  applyPlan,
  capturePlanContext,
  captureProjectContext,
  setExpressionsOverride
} from "@motion-mcp/core";
import { editPlan } from "../fixtures/plans";
import { FakeAe } from "./fake-ae";

// Field report 2: the independent fake mirrors the host rename guard — a
// rename whose old name is quoted in an expression refuses unless the op
// carries expressions: "keep", which applies and warns with the places.
setExpressionsOverride(true);

function quoteOpacity(ae: FakeAe, layerId: number, text: string): void {
  const layer = ae.comps.get(12)!.layers.find((entry) => entry.id === layerId)!;
  const opacity = layer.properties.find((property) => property.path[1] === "ADBE Opacity")!;
  opacity.expression = text;
  opacity.expressionEnabled = true;
}

test("fake preflight refuses a rename whose old name an expression quotes", async () => {
  const ae = new FakeAe();
  const logo = ae.addLayer("text");
  logo.name = "Logo";
  quoteOpacity(ae, logo.id, 'layer("Logo").opacity');
  const context = await capturePlanContext(ae, 12);
  const plan = editPlan(context, [{ op: "rename", layer: { id: logo.id }, name: "Logo final" }]);
  const result = await applyPlan(ae, plan, context, { requestId: "guard_refuse" });
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(result.error?.operationIndex, 0);
  assert.match(
    result.error?.message ?? "",
    /would break 1 expression that quote the old name "Logo"/
  );
  assert.match(result.error?.message ?? "", /expressions: "keep"/);
  assert.equal(logo.name, "Logo");
  assert.equal(ae.undoGroups, 0);
});

test("fake preflight applies expressions: keep and warns with the places", async () => {
  const ae = new FakeAe();
  const logo = ae.addLayer("text");
  logo.name = "Logo";
  quoteOpacity(ae, logo.id, "layer( 'Logo' ).opacity");
  const context = await capturePlanContext(ae, 12);
  const plan = editPlan(context, [
    { op: "rename", layer: { id: logo.id }, name: "Logo final", expressions: "keep" }
  ]);
  const result = await applyPlan(ae, plan, context, { requestId: "guard_keep" });
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(logo.name, "Logo final");
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0]!, /ran with expressions: "keep"/);
  assert.match(
    result.warnings[0]!,
    /comp ".*" > layer "Logo" > ADBE Transform Group\/ADBE Opacity/
  );
});

test("fake guard matches the exact name only and skips same-plan created layers", async () => {
  const ae = new FakeAe();
  const logo = ae.addLayer("text");
  logo.name = "Logo";
  logo.text!.text = "Logo text";
  quoteOpacity(ae, logo.id, 'layer("Logo 2").opacity');
  const context = await capturePlanContext(ae, 12);
  const plan = editPlan(context, [
    { op: "rename", layer: { id: logo.id }, name: "Logo final" },
    {
      op: "createText",
      ref: "title",
      name: "Title",
      text: "hi",
      style: { font: "ArialMT", size: 12, fill: "#FFFFFF" },
      position: [960, 540]
    },
    { op: "rename", layer: { ref: "title" }, name: "Title final" }
  ]);
  const result = await applyPlan(ae, plan, context, { requestId: "guard_exact" });
  assert.equal(result.status, "ok", result.error?.message);
  // No guard warning: "Logo 2" is a different name and {ref} targets skip.
  assert.equal(result.warnings.filter((w) => w.includes("old name")).length, 0);
});

test("fake guard reads other comps only through comp(<this comp>) + layer(<old>)", async () => {
  const ae = new FakeAe();
  ae.comps.get(12)!.name = "Main";
  const logo = ae.addLayer("text");
  logo.name = "Logo";
  const other = ae.addComp(77, "Other");
  const otherLayer = ae.addLayer("text");
  otherLayer.name = "Other layer";
  // Move the layer into the other comp's stack.
  ae.comps.get(12)!.layers.splice(ae.comps.get(12)!.layers.indexOf(otherLayer), 1);
  other.layers.unshift(otherLayer);
  const opacity = otherLayer.properties.find((property) => property.path[1] === "ADBE Opacity")!;
  opacity.expression = 'comp("Main").layer("Logo").opacity';
  opacity.expressionEnabled = true;
  const context = await capturePlanContext(ae, 12);
  const plan = editPlan(context, [{ op: "rename", layer: { id: logo.id }, name: "Logo final" }]);
  const result = await applyPlan(ae, plan, context, { requestId: "guard_other" });
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.match(result.error?.message ?? "", /comp "Other" > layer "Other layer"/);
});

test("fake guard skips a rename when a same-name layer sits above the target", async () => {
  const ae = new FakeAe();
  const lower = ae.addLayer("text");
  lower.name = "Dup";
  lower.text!.text = "lower";
  const upper = ae.addLayer("text");
  upper.name = "Dup";
  upper.text!.text = "upper";
  quoteOpacity(ae, lower.id, 'layer("Dup").opacity');
  // addLayer unshifts: upper is above lower in the stack.
  const context = await capturePlanContext(ae, 12);
  const safe = await applyPlan(
    ae,
    editPlan(context, [{ op: "rename", layer: { id: lower.id }, name: "Dup lower" }]),
    context,
    { requestId: "guard_dup_safe" }
  );
  assert.equal(safe.status, "ok", safe.error?.message);
  assert.equal(safe.warnings.filter((w) => w.includes("old name")).length, 0);
  // The first plan mutated the project: inspect again for a fresh revision.
  const context2 = await capturePlanContext(ae, 12);
  const refused = await applyPlan(
    ae,
    editPlan(context2, [{ op: "rename", layer: { id: upper.id }, name: "Dup upper" }]),
    context2,
    { requestId: "guard_dup_refused" }
  );
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "UNSUPPORTED");
});

test("fake guard ignores an expression removed by an earlier setExpression", async () => {
  const ae = new FakeAe();
  const logo = ae.addLayer("text");
  logo.name = "Logo";
  logo.text!.text = "Logo text";
  quoteOpacity(ae, logo.id, 'layer("Logo").opacity');
  const context = await capturePlanContext(ae, 12);
  const operations: PlanOperation[] = [
    { op: "setExpression", layer: { id: logo.id }, property: "opacity", expression: null },
    { op: "rename", layer: { id: logo.id }, name: "Logo final" }
  ];
  const result = await applyPlan(ae, editPlan(context, operations), context, {
    requestId: "guard_removed"
  });
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal(result.warnings.filter((w) => w.includes("old name")).length, 0);
});

test("the plan validator refuses expressions values other than keep", async () => {
  const ae = new FakeAe();
  const logo = ae.addLayer("text");
  logo.name = "Logo";
  const context = await capturePlanContext(ae, 12);
  const plan = editPlan(context, [
    { op: "rename", layer: { id: logo.id }, name: "Logo final", expressions: "drop" as "keep" }
  ]);
  const result = await applyPlan(ae, plan, context, { requestId: "guard_bad_value" });
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "INVALID_VALUE");
  assert.match(result.error?.message ?? "", /the only allowed value is "keep"/);
  assert.equal(ae.undoGroups, 0);
});

test("fake project preflight refuses renameItem when comp(...) or footage(...) quotes the old name", async () => {
  const ae = new FakeAe();
  ae.comps.get(12)!.name = "Main";
  const logo = ae.addLayer("text");
  logo.name = "Logo";
  quoteOpacity(ae, logo.id, 'comp("Main").layer("Logo").opacity');
  const project = await captureProjectContext(ae);
  const plan = {
    schemaVersion: 1,
    target: { project: true, expectRevision: project.revision },
    intent: "Rename guard project plan",
    assumptions: [],
    operations: [{ op: "renameItem", item: { id: 12 }, name: "Main final" }]
  } as const;
  const refused = await applyPlan(ae, plan, project, { requestId: "guard_item_comp" });
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.match(refused.error?.message ?? "", /Renaming this comp would break 1 expression/);

  // A footage item matches footage("old") only.
  const clip = ae.addFootage("Clip");
  quoteOpacity(ae, logo.id, 'footage("Clip").width');
  const project2 = await captureProjectContext(ae);
  const kept = await applyPlan(
    ae,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: project2.revision },
      intent: "Rename guard project plan",
      assumptions: [],
      operations: [
        { op: "renameItem", item: { id: clip.id }, name: "Clip final", expressions: "keep" }
      ]
    } as const,
    project2,
    { requestId: "guard_item_footage" }
  );
  assert.equal(kept.status, "ok", kept.error?.message);
  assert.equal(kept.warnings.length, 1);
  assert.match(kept.warnings[0]!, /Renaming this footage item ran with expressions: "keep"/);
});

// Field report host-b 2 (AE 26.5 probe): replaceFootage renames an item that
// still carries its file's name, so the same expression guard applies; an
// item with a custom name keeps it and skips the guard.
test("fake project preflight refuses replaceFootage when an expression quotes the file name", async () => {
  const ae = new FakeAe();
  const clip = ae.addFootage("logo_v1.png");
  Object.assign(clip, { filePath: "C:\\assets\\logo_v1.png" });
  const logo = ae.addLayer("text");
  quoteOpacity(ae, logo.id, 'footage("logo_v1.png").width');
  const project = await captureProjectContext(ae);
  const refused = await applyPlan(
    ae,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: project.revision },
      intent: "Replace guard project plan",
      assumptions: [],
      operations: [{ op: "replaceFootage", item: { id: clip.id }, file: "C:\\assets\\logo_v2.png" }]
    } as const,
    project,
    { requestId: "guard_replace" }
  );
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "UNSUPPORTED");
  assert.equal(refused.error?.operationIndex, 0);
  assert.match(
    refused.error?.message ?? "",
    /Replacing this footage item's file would break 1 expression that quote the old name "logo_v1\.png"/
  );
  assert.match(refused.error?.message ?? "", /set the new expression text in an earlier plan/);
  assert.equal(clip.name, "logo_v1.png");

  // A custom name is kept (probe), so the guard skips the item.
  const ae2 = new FakeAe();
  const clip2 = ae2.addFootage("My logo");
  Object.assign(clip2, { filePath: "C:\\assets\\logo_v1.png" });
  const logo2 = ae2.addLayer("text");
  quoteOpacity(ae2, logo2.id, 'footage("My logo").width');
  const project2 = await captureProjectContext(ae2);
  const kept = await applyPlan(
    ae2,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: project2.revision },
      intent: "Replace guard project plan",
      assumptions: [],
      operations: [
        { op: "replaceFootage", item: { id: clip2.id }, file: "C:\\assets\\logo_v2.png" }
      ]
    } as const,
    project2,
    { requestId: "guard_replace_custom" }
  );
  assert.equal(kept.status, "ok", kept.error?.message);
  assert.equal(clip2.name, "My logo");
});
