import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  batchProblem,
  planProblem,
  type EditPlan,
  type HostResult
} from "@motion-mcp/contracts";
import { applyPlan, captureProjectContext, type PlanHost } from "@motion-mcp/core";
import { FakeAe } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// Comp.duplicate as AE 26.5.4 does it: new layers that still use the original
// inner comps; a layer without its own name follows its source's name.
const duplicating = `
function followSource(layer) {
  var replace = layer.replaceSource;
  layer.replaceSource = function (item) {
    replace(item);
    if (!layer.isNameSet) layer.name = item.name;
  };
}
function duplicating(item) {
  item.duplicate = function () {
    var number = 2, copy;
    while (nativeItems.some(function (other) { return other.name === item.name + " " + number; })) number += 1;
    copy = nativeComp(item.name + " " + number, item.width, item.height, 1, item.duration, 25);
    copy.comment = item.comment;
    copy.parentFolder = item.parentFolder;
    item.nativeLayers.forEach(function (layer) {
      var made = makeLayer(layer.fixtureType), key;
      made.name = layer.name; made.isNameSet = layer.isNameSet; made.source = layer.source;
      made.containingComp = copy; made.locked = layer.locked;
      for (key in layer.transforms)
        if (layer.transforms[key].expression) {
          made.transforms[key].expression = layer.transforms[key].expression;
          made.transforms[key].expressionEnabled = layer.transforms[key].expressionEnabled;
        }
      followSource(made);
      copy.nativeLayers.push(made); otherLayers.push(made);
    });
    return duplicating(copy);
  };
  return item;
}
groupDepth = 1;
var inner = duplicating(nativeComp("Inner", 200, 200, 1, 2, 25));
var mid = duplicating(nativeComp("Mid", 200, 200, 1, 2, 25));
var main = duplicating(nativeComp("Main", 200, 200, 1, 2, 25));
var l1 = mid.layers.add(inner), l2 = main.layers.add(mid), l3 = main.layers.add(inner);
l1.isNameSet = l2.isNameSet = false; l1.name = "Inner"; l2.name = "Mid"; l3.name = "Logo";
l2.locked = true; main.comment = "my note";
groupDepth = 0;
function opacity(layer) { return layer.transforms["ADBE Opacity"]; }
`;
function es3Host() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  runInContext(duplicating, vm);
  const get = <T>(code: string): T => runInContext(code, vm) as T;
  const call = (method: string, params: Record<string, unknown> = {}): HostResult =>
    JSON.parse(
      get<string>(
        `$.global.AEMotionAgent.execute(${JSON.stringify(
          JSON.stringify({ schemaVersion: 1, requestId: "dc", method, params })
        )})`
      )
    ) as HostResult;
  const apply = (operations: unknown[], compId: number | null = null) =>
    call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "p_dc",
        summary: "Duplicate",
        compId,
        expectRevision: call(compId === null ? "inspectProject" : "inspectComp").revision,
        operations
      }
    });
  return { get, apply };
}
const op = (id: number, fields: Record<string, unknown> = {}) => ({
  op: "duplicateComp",
  ref: "copy",
  comp: { id },
  name: null,
  nested: true,
  ...fields
});
interface Report {
  comps: { sourceId: number; compId: number; name: string }[];
  relinkedLayers: number;
  expressionsUpdated?: number;
  expressionsOnOriginal?: number;
}
const report = (result: HostResult, at = 0): Report => {
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  return (result.data as unknown as { duplicatedComps: Report[] }).duplicatedComps[at]!;
};

test("ES3 host copies every inner comp once and links the copies to each other", () => {
  const f = es3Host();
  const items = f.get<number>("nativeItems.length");
  const result = f.apply([op(f.get("main.id"))]);
  const made = report(result);
  assert.deepEqual(
    made.comps.map((comp) => comp.name),
    ["Main 2", "Inner 2", "Mid 2"]
  );
  assert.equal(made.relinkedLayers, 3);
  assert.equal(f.get("nativeItems.length"), items + 3);
  f.get("var a = nativeItems.slice(-3), M = a[0], I = a[1], N = a[2]; 0");
  const byName = (name: string) =>
    `nativeItems.find(function(i){return i.name===${JSON.stringify(name)};})`;
  f.get(`M = ${byName("Main 2")}; I = ${byName("Mid 2")}; N = ${byName("Inner 2")}; 0`);
  assert.equal(
    f.get("M.layer(1).source === N && M.layer(2).source === I && I.layer(1).source === N"),
    true
  );
  assert.equal(f.get("l1.source === inner && l2.source === mid && l3.source === inner"), true);
  assert.deepEqual(
    f.get("[M.layer(1).name, M.layer(2).name, I.layer(1).name].join()"),
    "Logo,Mid,Inner"
  );
  assert.equal(f.get("M.layer(2).locked"), true);
  assert.equal(f.get("M.comment"), "my note\nAEMotionAgent:v1 task=p_dc");
  assert.equal(f.get("main.comment"), "my note");
  assert.equal(f.get("groupDepth"), 0);
});

test("comp() expressions in the copies read the copies; failing ones are put back", () => {
  const f = es3Host();
  const both = `comp("Inner").layer("a").opacity + comp( 'Inner' ).duration + comp("Other").time`;
  f.get(`opacity(l1).expression = ${JSON.stringify(both)}; 0`);
  f.get(`opacity(l2).expression = 'thisComp.layer("Logo").opacity'; 0`);
  f.get(`opacity(l3).expression = 'comp("Main").duration'; 0`);
  let made = report(f.apply([op(f.get("main.id"), { name: `It's "new"` })]));
  assert.equal(made.expressionsUpdated, 2);
  assert.equal(made.expressionsOnOriginal, undefined);
  const text = (name: string, layer: number) =>
    f.get<string>(
      `opacity(nativeItems.find(function(i){return i.name===${JSON.stringify(name)};}).layer(${layer})).expression`
    );
  assert.equal(
    text("Mid 2", 1),
    `comp("Inner 2").layer("a").opacity + comp( 'Inner 2' ).duration + comp("Other").time`
  );
  assert.equal(text(`It's "new"`, 1), `comp("It's \\"new\\"").duration`);
  assert.equal(f.get("opacity(l1).expression"), both, "the original is unchanged");
  // The stub's expression engine fails on BOOM: the old text comes back.
  const failed = f.apply([op(f.get("main.id"), { name: "BOOM" })]);
  made = report(failed);
  assert.equal(made.expressionsOnOriginal, 1);
  assert.equal(text("BOOM", 1), 'comp("Main").duration');
  assert.match(failed.warnings.join(), /still read an original comp/);
  // Two comps with one name: AE cannot tell them apart, so nothing is rewritten.
  f.get('nativeComp("Inner", 200, 200, 1, 2, 25); 0');
  made = report(f.apply([op(f.get("mid.id"))]));
  assert.equal(made.expressionsOnOriginal, 2);
  assert.equal(made.expressionsUpdated, undefined);
});

test("nested false copies one comp; a cycle through the shared inner comp refuses", () => {
  const f = es3Host();
  const id = f.get<number>("main.id");
  const made = report(f.apply([op(id, { nested: false, name: "Flat" })]));
  assert.equal(made.comps.length, 1);
  assert.equal(made.relinkedLayers, 0);
  const place = {
    op: "placeItem",
    ref: "p",
    item: { ref: "copy" },
    comp: { id: f.get("inner.id") },
    name: null,
    position: null,
    startFrame: 0,
    above: null
  };
  const cycle = f.apply([op(id, { nested: false }), place]);
  assert.equal(cycle.error?.code, "INVALID_VALUE");
  assert.match(cycle.error!.message, /cycle/);
});

test("limits and refusals match in Node and the ES3 host, before any change", () => {
  const f = es3Host();
  const items = f.get<number>("nativeItems.length");
  const main = f.get<number>("main.id");
  const cases: [unknown[], number | null, string][] = [
    [[op(main)], 12, "VALIDATION_FAILED"],
    [[op(main), op(main)], null, "VALIDATION_FAILED"],
    [[op(main, { nested: "yes" })], null, "INVALID_VALUE"],
    [[op(main, { comp: { ref: "copy" } })], null, "INVALID_VALUE"]
  ];
  for (const [operations, compId, code] of cases) {
    const batch = {
      schemaVersion: 1,
      taskId: "p_dc",
      summary: "x",
      compId,
      expectRevision: "r1-test",
      operations
    };
    assert.equal(batchProblem(batch)?.code, code, JSON.stringify(operations));
    assert.equal(f.apply(operations, compId).error?.code, code, JSON.stringify(operations));
  }
  assert.equal(f.apply([op(424242)]).error?.code, "COMP_NOT_FOUND");
  f.get(
    `groupDepth = 1; for (var n = 0; n < ${BATCH_CONTRACT.duplicateComp.maxComps}; n++) main.layers.add(nativeComp("C" + n, 10, 10, 1, 1, 25)); groupDepth = 0`
  );
  const before = f.get<number>("nativeItems.length");
  assert.equal(f.apply([op(main)]).error?.code, "LIMIT_EXCEEDED");
  assert.equal(f.get("nativeItems.length"), before);
  assert.ok(before > items);
});

const plan = (expectRevision: string, operations: unknown[]): EditPlan =>
  ({
    schemaVersion: 1,
    target: { project: true, expectRevision },
    intent: "Duplicate a comp",
    assumptions: [],
    operations
  }) as unknown as EditPlan;
async function nestedFake() {
  const ae = new FakeAe();
  const context = await captureProjectContext(ae);
  const comp = (ref: string) => ({
    op: "createComp",
    ref,
    name: ref,
    size: [100, 100],
    frameRate: 25,
    durationFrames: 50
  });
  const made = await applyPlan(
    ae,
    plan(context.revision, [
      comp("Main"),
      comp("Inner"),
      { op: "placeItem", ref: "i", item: { ref: "Inner" }, comp: { ref: "Main" } }
    ]),
    context,
    { requestId: randomUUID() }
  );
  assert.equal(made.status, "ok", JSON.stringify(made.error));
  const ids = (made.data as unknown as { createdCompRefs: Record<string, number> }).createdCompRefs;
  return { ae, main: ids.Main!, inner: ids.Inner! };
}
const duplicate = async (ae: PlanHost, id: number, extra: object = {}) => {
  const context = await captureProjectContext(ae);
  return applyPlan(
    ae,
    plan(context.revision, [
      { op: "duplicateComp", ref: "v2", comp: { id }, ...extra },
      { op: "renameItem", item: { ref: "v2" }, name: "Main DE" }
    ]),
    context,
    { requestId: randomUUID() }
  );
};

test("a plan duplicates nested comps by default and can go on with the new ref", async () => {
  const { ae, main, inner } = await nestedFake();
  const result = await duplicate(ae, main);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  const data = result.data as unknown as {
    createdCompRefs: Record<string, number>;
    createdCompRevisions: Record<string, string>;
    duplicatedComps: Report[];
  };
  const copy = ae.comps.get(data.createdCompRefs.v2!)!;
  assert.equal(copy.name, "Main DE");
  assert.notEqual(copy.layers[0]!.sourceId, inner);
  assert.equal(copy.layers[0]!.sourceId, data.duplicatedComps[0]!.comps[1]!.compId);
  assert.equal(ae.comps.get(main)!.layers[0]!.sourceId, inner);
  assert.ok(data.createdCompRevisions[String(copy.id)], "the copy can be edited right away");
});

test("a host report that does not match the plan is refused", async () => {
  for (const damage of [
    (entry: Report) => (entry.comps[0]!.sourceId += 1),
    (entry: Report) => entry.comps.pop(),
    (entry: Report) => (entry.comps[1]!.compId = entry.comps[0]!.compId)
  ]) {
    const { ae, main } = await nestedFake();
    const host: PlanHost = {
      request: async (request, sessionId) => {
        const reply = await ae.request(request, sessionId);
        const data = reply.result.data as unknown as { duplicatedComps?: Report[] } | undefined;
        if (data?.duplicatedComps) damage(data.duplicatedComps[0]!);
        return reply;
      }
    };
    const result = await duplicate(host, main).catch((error: unknown) => ({
      status: "error",
      error: (error as { detail?: { code: string } }).detail
    }));
    assert.equal(result.error?.code, "PROTOCOL_MISMATCH", JSON.stringify(result));
  }
});

test("plans refuse unknown fields and comp targets", () => {
  const base = { op: "duplicateComp", ref: "v2", comp: { id: 5 } };
  assert.equal(planProblem(plan("r1-x", [base])), undefined);
  assert.equal(planProblem(plan("r1-x", [{ ...base, folder: 3 }]))?.code, "VALIDATION_FAILED");
  assert.ok(planProblem(plan("r1-x", [{ op: "duplicateComp", comp: { id: 5 } }])));
});
