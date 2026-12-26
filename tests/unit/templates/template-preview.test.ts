import assert from "node:assert/strict";
import { test } from "node:test";
import type { TemplateFile } from "@motion-mcp/contracts";
import { setExpressionsOverride, type PlanHost } from "@motion-mcp/core";
import { previewTemplate } from "../../../apps/mcp-server/src/template-preview";
import { FakeAe } from "../../fake-ae/fake-ae";
import slideInJson from "../../fixtures/templates/slide-in.json";
import floatRigJson from "../../fixtures/templates/float-rig.json";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);

function asTemplate(json: Record<string, unknown>): TemplateFile {
  return json as unknown as TemplateFile;
}

test("preview builds one demo comp through ordinary plans and counts them", async () => {
  const ae = new FakeAe(30);
  const preview = await previewTemplate(ae, asTemplate(slideInJson));
  // One plan for the comp, one for the demo layers, one for the template.
  assert.equal(preview.plans, 3);
  const comp = ae.comps.get(preview.compId)!;
  assert.equal(comp.name, "Preview: Slide in");
  assert.equal(comp.durationSeconds, 4);
  // The demo layers carry the template's keys.
  const layer = comp.layers[0]!;
  const opacity = layer.properties.find((property) => property.path[1] === "ADBE Opacity")!;
  assert.equal(opacity.keys.length, 2);
});

test("preview retries with a longer comp when the template does not fit", async () => {
  const ae = new FakeAe(30);
  const longFade = {
    template: 1,
    id: "long-fade",
    version: 1,
    name: "Long fade",
    category: "entrance",
    summary: "A fade longer than four seconds",
    description: "A test template whose last key lies ten seconds in.",
    targets: { type: "any", min: 1, max: 50 },
    anchor: "in",
    params: [],
    let: [],
    steps: [
      {
        repeat: "targets",
        do: [
          {
            op: "setKeyframes",
            layer: "target",
            property: "opacity",
            keys: [
              { frame: "=t", value: 0, ease: "linear" },
              { frame: "=t + 300", value: "=o", ease: "linear" }
            ]
          }
        ]
      }
    ],
    status: "draft"
  } as unknown as TemplateFile;
  const preview = await previewTemplate(ae, longFade);
  // Comp, layers, then the retry: a longer comp, retimed layers, the template.
  assert.equal(preview.plans, 5);
  assert.equal(ae.comps.get(preview.compId)!.durationSeconds, 15);
});

test("preview refuses with the plan's own reason", async () => {
  const ae = new FakeAe(30);
  // float-rig writes an expression, and expressions are off in these tests.
  await assert.rejects(previewTemplate(ae, asTemplate(floatRigJson)), /setExpression is off/);
  // A host that is not connected refuses with the connection's reason.
  const broken: PlanHost = { request: () => Promise.reject(new Error("no AE")) };
  await assert.rejects(previewTemplate(broken, asTemplate(slideInJson)));
});
