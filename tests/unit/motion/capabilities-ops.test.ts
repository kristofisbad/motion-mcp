import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DETAIL_OPERATIONS, EDIT_PLAN_SCHEMA, type EditPlan } from "@motion-mcp/contracts";
import { setExpressionsOverride } from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";

setExpressionsOverride(false);

async function connect(ae = new FakeAe()) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
  };
  return { ae, client, call };
}

test("every DETAIL_OPERATIONS entry exists in EDIT_PLAN_SCHEMA and is unique", () => {
  const schemaOps = new Set(
    (EDIT_PLAN_SCHEMA.properties.operations as { items: { oneOf: unknown[] } }).items.oneOf.map(
      (item) => (item as { properties: { op: { const: string } } }).properties.op.const
    )
  );
  assert.equal(new Set(DETAIL_OPERATIONS).size, DETAIL_OPERATIONS.length);
  for (const name of DETAIL_OPERATIONS)
    assert.ok(schemaOps.has(name), `missing in schema: ${name}`);
});

test("ae_apply_plan keeps core signatures only and drops unused detail abbreviations and prose", async () => {
  const { client } = await connect();
  const apply = (await client.listTools()).tools.find((t) => t.name === "ae_apply_plan")!;
  const desc = apply.description!;
  const detailSet = new Set<string>(DETAIL_OPERATIONS);
  const schemaOps = new Set(
    (EDIT_PLAN_SCHEMA.properties.operations as { items: { oneOf: unknown[] } }).items.oneOf.map(
      (item) => (item as { properties: { op: { const: string } } }).properties.op.const
    )
  );
  for (const name of schemaOps) {
    if (detailSet.has(name)) {
      assert.ok(
        !desc.includes(`{op: "${name}"`),
        `detail op signature should not be inline: ${name}`
      );
      if (name === "setExpression") assert.ok(!desc.includes("setExpression"));
      else assert.ok(desc.includes(name), `detail op name should be listed: ${name}`);
    } else {
      assert.ok(desc.includes(`{op: "${name}"`), `core op signature should be inline: ${name}`);
    }
  }
  for (const unused of [
    "MaskSpec",
    "CopyLayer",
    "CopyTo",
    "PctKeys",
    "DegKeys",
    "Markers:",
    "Switches:"
  ])
    assert.ok(!desc.includes(unused), `unused detail text should not be in description: ${unused}`);
  // Core abbreviations and stroke details stay.
  for (const kept of ["ColorKeys =", "Justify =", "lineCap", "dashes"])
    assert.ok(desc.includes(kept), `core text should stay: ${kept}`);
});

test("ae_capabilities {ops} returns exact signatures and moved notes without calling AE", async () => {
  const { ae, call } = await connect();
  const masks = await call("ae_capabilities", {
    ops: ["addMask", "setMask", "setMaskKeys", "removeMask"]
  });
  assert.equal(masks.isError, false);
  assert.deepEqual(
    masks.data.ops.map((entry: { op: string; signature: string }) => [entry.op, entry.signature]),
    [
      ["addMask", '{op: "addMask", layer: Layer, ref?: string, mask: MaskSpec}'],
      ["setMask", '{op: "setMask", layer: Layer, mask: Mask, patch: Partial<MaskSpec>}'],
      [
        "setMaskKeys",
        '{op: "setMaskKeys", layer: Layer, mask: Mask, property: path|feather|opacity|expansion, keys: {frame,value,ease?}[]}'
      ],
      ["removeMask", '{op: "removeMask", layer: Layer, mask: Mask}']
    ]
  );
  for (const entry of masks.data.ops as { notes: string }[]) {
    assert.ok(entry.notes.includes("MaskSpec ="));
    assert.ok(entry.notes.includes("vertex count"));
  }

  const others = await call("ae_capabilities", {
    ops: [
      "addMarkers",
      "setLayerSwitches",
      "setTrimPaths",
      "copyAnimation",
      "setTrackMatte",
      "setBlendMode",
      "setCompSettings"
    ]
  });
  assert.equal(others.isError, false);
  const byOp = Object.fromEntries(
    (others.data.ops as { op: string; signature: string; notes: string }[]).map((e) => [e.op, e])
  );
  assert.ok(byOp.addMarkers!.signature.includes('{op: "addMarkers"'));
  assert.ok(byOp.addMarkers!.notes.includes("Markers:"));
  assert.ok(byOp.setLayerSwitches!.signature.includes('{op: "setLayerSwitches"'));
  assert.ok(byOp.setLayerSwitches!.notes.includes("Switches:"));
  assert.equal(byOp.setTrimPaths!.signature.split("\n").length, 2);
  assert.ok(byOp.setTrimPaths!.notes.includes("PctKeys ="));
  assert.ok(byOp.copyAnimation!.notes.includes("CopyLayer ="));
  assert.equal(byOp.setTrackMatte!.signature.split("\n").length, 2);
  assert.equal(byOp.setBlendMode!.notes, "");
  assert.ok(byOp.setCompSettings!.signature.includes('{op: "setCompSettings"'));
  assert.ok(byOp.setCompSettings!.signature.includes("workArea"));
  assert.ok(byOp.setCompSettings!.notes.includes("Comp settings:"));
  assert.ok(byOp.setCompSettings!.notes.includes("only operation"));

  // Shape modifiers (D29) serve their per-type param table from the contract.
  const modifiers = await call("ae_capabilities", {
    ops: ["addShapeModifier", "setShapeModifier", "removeShapeModifier"]
  });
  assert.equal(modifiers.isError, false);
  const modifierOps = Object.fromEntries(
    (modifiers.data.ops as { op: string; signature: string; notes: string }[]).map((e) => [e.op, e])
  );
  assert.ok(modifierOps.addShapeModifier!.signature.includes("group"));
  assert.ok(modifierOps.setShapeModifier!.signature.includes("type: repeater|offsetPaths"));
  assert.ok(modifierOps.setShapeModifier!.signature.includes("modifier:"));
  assert.ok(modifierOps.removeShapeModifier!.signature.includes('{op: "removeShapeModifier"'));
  for (const entry of Object.values(modifierOps))
    for (const text of [
      "Shape modifiers;",
      "repeater:",
      "copies",
      "excludeIntersections",
      "randomSeed"
    ])
      assert.ok(entry.notes.includes(text), `${text} should be served with the notes`);

  // Core ops are also queryable.
  const core = await call("ae_capabilities", { ops: ["createText"] });
  assert.equal(core.isError, false);
  assert.ok(core.data.ops[0].signature.includes('{op: "createText"'));
  assert.equal(ae.requests.length, 0);
});

test("ae_capabilities {ops} refuses invalid inputs and hides setExpression when expressions are off", async () => {
  const { client } = await connect();
  for (const ops of [
    [],
    "addMask",
    [123],
    ["addMask", "addMask"],
    ["notAnOp"],
    ["setExpression"],
    Array.from({ length: 21 }, (_, i) => DETAIL_OPERATIONS[i]!)
  ]) {
    await assert.rejects(
      client.callTool({ name: "ae_capabilities", arguments: { ops } }),
      /Invalid|Unknown|ops must be/
    );
  }
});

test("setExpression is visible by name and queryable via ae_capabilities {ops} when expressions are on", async () => {
  setExpressionsOverride(true);
  try {
    const { client, call } = await connect();
    const apply = (await client.listTools()).tools.find((t) => t.name === "ae_apply_plan")!;
    assert.ok(!apply.description!.includes('{op: "setExpression"'));
    assert.ok(apply.description!.includes("setExpression"));
    const res = await call("ae_capabilities", { ops: ["setExpression"] });
    assert.equal(res.isError, false);
    assert.equal(res.data.ops.length, 1);
    assert.ok(res.data.ops[0].signature.includes('{op: "setExpression"'));
  } finally {
    setExpressionsOverride(false);
  }
});

test("ae_apply_plan validation errors on detail ops append an ae_capabilities hint", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayer("shape");
  const { call } = await connect(ae);
  const comp = await call("ae_inspect_comp");
  const makePlan = (operations: unknown[]): EditPlan => ({
    schemaVersion: 1,
    target: { compId: comp.data.compId, expectRevision: comp.data.revision },
    intent: "hint test",
    assumptions: [],
    operations: operations as EditPlan["operations"]
  });

  // Structural validation failure on a detail op.
  const detailStructural = await call("ae_apply_plan", {
    plan: makePlan([{ op: "addMask", layer: { id: layer.id } }])
  });
  assert.equal(detailStructural.isError, true);
  assert.ok(
    detailStructural.data.error.hint.includes(
      'Get its signature with ae_capabilities {ops: ["addMask"]}.'
    ),
    detailStructural.data.error.hint
  );

  // Semantic validation failure on a detail op (e.g. non-existent mask index).
  const detailSemantic = await call("ae_apply_plan", {
    plan: makePlan([{ op: "removeMask", layer: { id: layer.id }, mask: { index: 5 } }])
  });
  assert.equal(detailSemantic.isError, true);
  assert.ok(
    detailSemantic.data.error.hint.includes(
      'Get its signature with ae_capabilities {ops: ["removeMask"]}.'
    ),
    detailSemantic.data.error.hint
  );

  // Core op validation failure does not append the detail-op hint.
  const coreErr = await call("ae_apply_plan", {
    plan: makePlan([
      { op: "setProperty", layer: { id: layer.id }, property: "opacity", value: 999 }
    ])
  });
  assert.equal(coreErr.isError, true);
  assert.ok(!coreErr.data.error.hint.includes("ae_capabilities {ops:"));

  // Hidden setExpression when expressions are off does not suggest ae_capabilities {ops: ["setExpression"]}.
  const hiddenExpr = await call("ae_apply_plan", {
    plan: makePlan([
      { op: "setExpression", layer: { id: layer.id }, property: "opacity", expression: "50" }
    ])
  });
  assert.equal(hiddenExpr.isError, true);
  assert.ok(!hiddenExpr.data.error.hint.includes('ae_capabilities {ops: ["setExpression"]}'));
});
