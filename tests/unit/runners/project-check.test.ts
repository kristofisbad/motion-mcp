import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  HOST_CONTRACT,
  LIMITS,
  validateHostRequest,
  validateHostResult,
  type HostResult
} from "@motion-mcp/contracts";
import {
  projectReport,
  readProjectFacts,
  type CheckedComp,
  type CheckedExpression,
  type CheckedItem,
  type ProjectCheckPage,
  type ProjectFacts
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

interface Report {
  projectRevision: string | null;
  complete: boolean;
  checked: Record<string, number>;
  counts: Record<string, number | null>;
  notes?: string[];
  [list: string]: unknown;
}
const comp = (
  id: number,
  name: string,
  layers: [number, string][],
  expressions: CheckedExpression[] = [],
  more: Partial<CheckedComp> = {}
): CheckedComp => ({
  id,
  name,
  used: 0,
  layerCount: layers.length,
  layers,
  expressionCount: expressions.length,
  expressions,
  cutLayers: 0,
  ...more
});
const facts = (
  comps: CheckedComp[],
  items: CheckedItem[] = [],
  more: Partial<ProjectFacts> = {}
): ProjectFacts => ({
  itemCount: comps.length + items.length,
  items,
  comps,
  missingFonts: [],
  complete: true,
  ...more
});
const report = (value: ProjectFacts, limit?: number) =>
  projectReport(value, "r1-test", limit) as unknown as Report;

test("a clean project reports zero counts, no lists and only its top-level comps", () => {
  const result = report(
    facts([comp(1, "Main", [[10, "Title"]])], [{ id: 2, name: "a.png", type: "footage", used: 1 }])
  );
  assert.equal(result.complete, true);
  assert.deepEqual(result.checked, { items: 1, comps: 1, layers: 1, expressions: 0 });
  assert.deepEqual(result.counts, {
    expressionErrors: 0,
    missingFiles: 0,
    missingFonts: 0,
    unusedItems: 0,
    duplicateLayerNames: 0,
    namesInExpressions: 0,
    topLevelComps: 1
  });
  assert.deepEqual(result.topLevelComps, [{ id: 1, name: "Main" }]);
  for (const list of ["expressionErrors", "missingFiles", "unusedItems", "notes"])
    assert.ok(!(list in result), list);
});

test("expression errors name the comp, layer and property on one line", () => {
  const result = report(
    facts([
      comp(
        1,
        "Main",
        [[10, "Title"]],
        [
          {
            layerId: 10,
            path: "Transform > Opacity",
            error: "Error at line 1\r\n\tnosuch  is bad"
          },
          { layerId: 10, path: "Transform > Scale", error: "off too", off: true }
        ]
      )
    ])
  );
  assert.deepEqual(result.expressionErrors, [
    {
      compId: 1,
      comp: "Main",
      layerId: 10,
      layer: "Title",
      property: "Transform > Opacity",
      error: "Error at line 1 nosuch is bad"
    },
    {
      compId: 1,
      comp: "Main",
      layerId: 10,
      layer: "Title",
      property: "Transform > Scale",
      off: true,
      error: "off too"
    }
  ]);
});

test("missing files, placeholders and fonts say where they are used", () => {
  const result = report(
    facts(
      [comp(1, "Main", [[10, "Title"]])],
      [
        {
          id: 2,
          name: "a.png",
          type: "footage",
          used: 1,
          missing: "missing",
          file: "C:\\art\\a.png",
          compIds: [1]
        },
        { id: 3, name: "later", type: "footage", used: 0, missing: "placeholder", compIds: [] }
      ],
      { missingFonts: [{ font: "Lost-Bold", layerIds: [10, 99], layerCount: 2 }] }
    )
  );
  assert.deepEqual(result.missingFiles, [
    { id: 2, name: "a.png", file: "C:\\art\\a.png", usedInComps: 1, compIds: [1] },
    { id: 3, name: "later", placeholder: true, usedInComps: 0, compIds: [] }
  ]);
  assert.deepEqual(result.missingFonts, [
    {
      font: "Lost-Bold",
      layers: 2,
      usedBy: [{ layerId: 10, layer: "Title", compId: 1, comp: "Main" }, { layerId: 99 }]
    }
  ]);
  const unknown = report(facts([], [], { missingFonts: null }));
  assert.equal(unknown.counts.missingFonts, null);
  assert.match(unknown.notes![0]!, /fonts were not checked/);
});

test("unused items flag footage that an expression still reads", () => {
  const result = report(
    facts(
      [
        comp(
          1,
          "Main",
          [[10, "Title"]],
          [{ layerId: 10, path: "Text > Source Text", footages: ["data.json"], comps: ["Setup"] }]
        ),
        comp(5, "Setup", []),
        comp(6, "Inner", [[60, "x"]], [], { used: 1 })
      ],
      [
        { id: 2, name: "data.json", type: "footage", used: 0 },
        { id: 3, name: "Red Solid", type: "solid", used: 0 },
        { id: 4, name: "Old", type: "folder", used: 0 },
        { id: 7, name: "Full", type: "folder", used: 3 }
      ]
    )
  );
  assert.deepEqual(result.unusedItems, [
    { id: 2, name: "data.json", type: "footage", inExpressions: 1 },
    { id: 3, name: "Red Solid", type: "solid" },
    { id: 4, name: "Old", type: "folder" }
  ]);
  assert.deepEqual(result.topLevelComps, [
    { id: 1, name: "Main" },
    { id: 5, name: "Setup", empty: true, inExpressions: 1 }
  ]);
});

test("names in expressions are looked up in the named comp first; unknown and shared ones lead", () => {
  const result = report(
    facts([
      comp(
        1,
        "Main",
        [
          [10, "Ctrl"],
          [11, "Twin"],
          [12, "Twin"],
          [13, "Free"],
          [14, "Free"]
        ],
        [
          { layerId: 10, path: "A", layers: ["Ctrl"], comps: ["Rig"] },
          { layerId: 11, path: "B", layers: ["Ctrl", "Twin", "Gone"] },
          { layerId: 12, path: "C", layers: ["Ctrl"] }
        ]
      ),
      comp(2, "Rig", [[20, "Ctrl"]], [], { used: 1 })
    ])
  );
  const names = result.namesInExpressions as Record<string, unknown>[];
  assert.deepEqual(names[0], {
    kind: "layer",
    name: "Gone",
    compId: 1,
    comp: "Main",
    found: false,
    uses: 1,
    usedBy: ['comp "Main" > layer "Twin" > B']
  });
  assert.equal(names[1]!.name, "Twin");
  assert.equal(names[1]!.sameName, 2);
  assert.deepEqual(
    names.slice(2).map((use) => [use.kind, use.name, use.comp, use.uses]),
    [
      ["layer", "Ctrl", "Main", 2],
      ["comp", "Rig", undefined, 1],
      ["layer", "Ctrl", "Rig", 1]
    ]
  );
  // The duplicate an expression looks up comes before the harmless one.
  assert.deepEqual(result.duplicateLayerNames, [
    { compId: 1, comp: "Main", name: "Twin", layers: 2, layerIds: [11, 12], inExpressions: 1 },
    { compId: 1, comp: "Main", name: "Free", layers: 2, layerIds: [13, 14] }
  ]);
});

test("the limit cuts lists, never counts; unread parts make the report incomplete", () => {
  const items: CheckedItem[] = Array.from({ length: 30 }, (_, index) => ({
    id: index + 2,
    name: "s" + index,
    type: "solid",
    used: 0
  }));
  const byDefault = report(facts([], items));
  assert.equal(byDefault.counts.unusedItems, 30);
  assert.equal((byDefault.unusedItems as unknown[]).length, LIMITS.checkProjectList);
  assert.equal((report(facts([], items), 3).unusedItems as unknown[]).length, 3);
  const cut = report(facts([comp(1, "Main", [], [], { cutLayers: 1 })]));
  assert.equal(cut.complete, false);
  assert.match(cut.notes![0]!, /1 very large layers/);
});

const emptyPage: ProjectCheckPage = { itemCount: 2, items: [], comps: [], next: null };

test("pages merge a comp split between them, and a changed project refuses", async () => {
  const pages: ProjectCheckPage[] = [
    {
      ...emptyPage,
      missingFonts: [],
      comps: [comp(1, "Main", [[10, "A"]], [{ layerId: 10, path: "p", error: "e" }])],
      next: { offset: 0, layerOffset: 1 }
    },
    {
      ...emptyPage,
      comps: [comp(1, "Main", [[11, "B"]], [], { expressionCount: 4, cutLayers: 1 })],
      items: [{ id: 2, name: "a", type: "solid", used: 1 }]
    }
  ];
  const asked: unknown[] = [];
  const read = (revisions: string[]) => async (cursor: { offset: number; layerOffset: number }) => {
    asked.push(cursor);
    return { page: structuredClone(pages[cursor.layerOffset]!), revision: revisions.shift() };
  };
  const { facts: merged, revision } = await readProjectFacts(read(["r1", "r1"]));
  assert.equal(revision, "r1");
  assert.deepEqual(asked, [
    { offset: 0, layerOffset: 0 },
    { offset: 0, layerOffset: 1 }
  ]);
  assert.equal(merged.comps.length, 1);
  assert.deepEqual(merged.comps[0]!.layers, [
    [10, "A"],
    [11, "B"]
  ]);
  assert.equal(merged.comps[0]!.expressionCount, 5);
  assert.equal(merged.comps[0]!.cutLayers, 1);
  assert.deepEqual(merged.missingFonts, []);
  await assert.rejects(readProjectFacts(read(["r1", "r2"])), /changed while it was checked/);
});

test("the time budget ends between pages and says what is unchecked", async () => {
  let clock = 0;
  const { facts: partial, revision } = await readProjectFacts(
    async ({ offset }) => {
      clock += 600;
      return {
        page: {
          ...emptyPage,
          itemCount: 9,
          missingFonts: [],
          items: [{ id: offset + 1, name: "i", type: "solid", used: 1 }],
          next: { offset: offset + 1, layerOffset: 0 }
        },
        revision: "r1"
      };
    },
    { budgetMs: 1000, now: () => clock }
  );
  assert.equal(partial.complete, false);
  const result = projectReport(partial, revision) as unknown as Report;
  assert.equal(result.complete, false);
  assert.match(result.notes![0]!, /after 2 of 9 project items/);
});

test("ae_check_project reads all pages under one session and refuses bad input", async () => {
  const ae = new FakeAe();
  ae.projectCheckPages = [
    {
      ...emptyPage,
      missingFonts: [],
      comps: [comp(12, "Main", [[10, "A"]], [{ layerId: 10, path: "p", layers: ["Gone"] }])],
      next: { offset: 1, layerOffset: 0 }
    },
    { ...emptyPage, items: [{ id: 2, name: "a.png", type: "footage", used: 0 }] }
  ];
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "check-test", version: "0.0.0" });
  await client.connect(clientSide);
  const call = async (args: Record<string, unknown>) =>
    (await client.callTool({ name: "ae_check_project", arguments: args })) as {
      content: { text: string }[];
      isError?: boolean;
    };
  const reply = await call({});
  assert.ok(!reply.isError, reply.content[0]!.text);
  const data = JSON.parse(reply.content[0]!.text) as Report;
  assert.deepEqual(data.checked, { items: 1, comps: 1, layers: 1, expressions: 1 });
  assert.equal(data.counts.unusedItems, 1);
  assert.equal(data.counts.namesInExpressions, 1);
  assert.equal(typeof data.projectRevision, "string");
  assert.equal(ae.requests.filter((request) => request.method === "checkProject").length, 2);
  for (const bad of [{ limit: 0 }, { limit: 201 }, { timeoutMs: 10 }, { compId: 1 }])
    await assert.rejects(call(bad), JSON.stringify(bad));
});

// ---- the ES3 host on the native stub ----
const source = hostSource();
function host(setup: string) {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(source, context);
  runInContext(
    `
    var evaluated = [];
    function prop(name, text, enabled, errorAt) {
      return { name: name, matchName: "ADBE " + name, propertyType: PropertyType.PROPERTY,
        canSetExpression: true, expression: text, expressionEnabled: enabled, expressionError: "",
        valueAtTime: function (time) {
          evaluated.push(name + "@" + Math.round(time * 1000) / 1000);
          if (errorAt !== null && time >= errorAt) this.expressionError = "Error at line 1";
          return 0;
        } };
    }
    function group(name, children) {
      return { name: name, matchName: "ADBE " + name, propertyType: PropertyType.NAMED_GROUP,
        numProperties: children.length, property: function (i) { return children[i - 1]; } };
    }
    function layer(id, name, children, inPoint, outPoint) {
      var made = group(name, children);
      made.id = id; made.inPoint = inPoint || 0; made.outPoint = outPoint || 2;
      return made;
    }
    function addItem(item, id, name, users) {
      item.id = id; item.name = name; item.usedIn = users; item.parentFolder = rootFolder;
      nativeItems.push(item); app.project.numItems = nativeItems.length; return item;
    }
    function addComp(id, name, list) {
      var made = addItem(new CompItem(), id, name, []);
      made.numLayers = list.length; made.duration = 2; made.frameDuration = 0.04;
      made.layer = function (i) { return list[i - 1]; };
      return made;
    }
    nativeItems.length = 0; app.project.numItems = 0;
    ` + setup,
    context
  );
  const call = (params: Record<string, unknown> = {}): HostResult => {
    const request = { schemaVersion: 1, requestId: "req", method: "checkProject", params };
    assert.ok(validateHostRequest(request));
    const json = JSON.stringify(JSON.stringify(request));
    const result: unknown = JSON.parse(
      runInContext("$.global.AEMotionAgent.execute(" + json + ")", context) as string
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  };
  const page = (params?: Record<string, unknown>) => {
    const result = call(params);
    assert.equal(result.status, "ok", result.error?.message);
    return result.data as unknown as ProjectCheckPage;
  };
  return { call, page, evaluate: (code: string) => runInContext(code, context) as unknown };
}

test("ES3 host: evaluates at the first, middle and last frame and reports names and errors", () => {
  const f = host(`
    addComp(1, "Main", [
      layer(10, "A", [group("Transform", [
        prop("Opacity", 'thisComp.layer("B").x + layer("B").y + comp("Rig").layer("C")', true, null),
        prop("Rotation", "time > 1 ? nosuch : 0", true, 1.5),
        prop("Scale", "wiggle(1, 2)", true, null),
        prop("Position", "", false, null),
        prop("Off", 'footage("d.json")', false, 0)
      ]), { name: "Marker", matchName: "ADBE Marker", propertyType: PropertyType.PROPERTY }], 0.4, 5)
    ]);
  `);
  const result = f.page();
  assert.deepEqual(result.comps, [
    {
      id: 1,
      name: "Main",
      used: 0,
      layerCount: 1,
      layers: [[10, "A"]],
      expressionCount: 4,
      expressions: [
        { layerId: 10, path: "Transform > Opacity", layers: ["B", "C"], comps: ["Rig"] },
        { layerId: 10, path: "Transform > Rotation", error: "Error at line 1" },
        { layerId: 10, path: "Transform > Off", off: true, footages: ["d.json"] }
      ],
      cutLayers: 0
    }
  ]);
  assert.deepEqual(
    [...(f.evaluate("evaluated") as string[])].filter((entry) => entry.startsWith("Opacity")),
    ["Opacity@0.4", "Opacity@1.18", "Opacity@1.96"]
  );
  assert.ok(!(f.evaluate("evaluated") as string[]).some((entry) => entry.startsWith("Off")));
  // The stub, like After Effects before 24.5, has no usedFonts.
  assert.equal(result.missingFonts, null);
  assert.equal(result.next, null);
  assert.equal(HOST_CONTRACT.methods.checkProject.mutates, false);
});

test("ES3 host: items carry uses, missing files and substituted fonts", () => {
  const f = host(`
    var main = addComp(1, "Main", []);
    var lost = addItem(new FootageItem(), 2, "a.png", [main]);
    lost.footageMissing = true; lost.mainSource = new FileSource();
    lost.mainSource.missingFootagePath = "C:/art/a.png";
    var ph = addItem(new FootageItem(), 3, "later", []);
    ph.footageMissing = true; ph.mainSource = new PlaceholderSource();
    addItem(new FootageItem(), 4, "Red", []).mainSource = new SolidSource();
    addItem(new FolderItem(), 5, "Old", undefined).numItems = 0;
    app.project.usedFonts = [
      { font: { postScriptName: "ArialMT", isSubstitute: false }, usedAt: [{ layerID: 1 }] },
      { font: { postScriptName: "Lost-Bold", isSubstitute: true },
        usedAt: [{ layerID: 7 }, { layerID: 7 }, { layerID: 8 }] }
    ];
  `);
  const result = f.page();
  assert.deepEqual(result.items, [
    {
      id: 2,
      name: "a.png",
      type: "footage",
      used: 1,
      missing: "missing",
      compIds: [1],
      file: "C:/art/a.png"
    },
    { id: 3, name: "later", type: "footage", used: 0, missing: "placeholder", compIds: [] },
    { id: 4, name: "Red", type: "solid", used: 0 },
    { id: 5, name: "Old", type: "folder", used: 0 }
  ]);
  assert.deepEqual(result.missingFonts, [{ font: "Lost-Bold", layerIds: [7, 8], layerCount: 2 }]);
});

test("ES3 host: pages split inside a large comp and together cover every layer once", () => {
  const f = host(`
    var many = [];
    for (var n = 0; n < 700; n += 1) many.push(layer(1000 + n, "L" + n, []));
    addItem(new FolderItem(), 9, "F", undefined).numItems = 1;
    addComp(1, "Big", many);
    addComp(2, "Small", [layer(1, "x", [])]);
  `);
  const ids: number[] = [];
  const cursors: unknown[] = [];
  let next: ProjectCheckPage["next"] = { offset: 0, layerOffset: 0 };
  while (next !== null) {
    cursors.push(next);
    const result: ProjectCheckPage = f.page({ ...next });
    for (const entry of result.comps) ids.push(...entry.layers.map(([id]) => id));
    assert.equal(result.missingFonts === undefined, cursors.length > 1);
    next = result.next;
  }
  assert.deepEqual(cursors, [
    { offset: 0, layerOffset: 0 },
    { offset: 1, layerOffset: 300 },
    { offset: 1, layerOffset: 600 }
  ]);
  assert.equal(ids.length, 701);
  assert.equal(new Set(ids).size, 701);
});

test("ES3 host: a layer too heavy for the hard stop is marked, not hidden", () => {
  const f = host(`
    var clock = 0;
    Date = function () { this.getTime = function () { return clock; }; };
    var slow = prop("Slow", "x", true, null);
    slow.valueAtTime = function () { clock += 13000; return 0; };
    addComp(1, "Main", [layer(10, "A", [slow, prop("Next", 'layer("Z")', true, null)]), layer(11, "B", [])]);
  `);
  const first = f.page();
  assert.equal(first.comps[0]!.cutLayers, 1);
  assert.deepEqual(first.comps[0]!.layers, [[10, "A"]]);
  assert.deepEqual(first.next, { offset: 0, layerOffset: 1 });
  assert.deepEqual(f.page({ offset: 0, layerOffset: 1 }).comps[0]!.layers, [[11, "B"]]);
});
