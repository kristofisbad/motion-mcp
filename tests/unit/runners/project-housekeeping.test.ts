import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  BATCH_CONTRACT,
  DETAIL_OPERATIONS,
  LIMITS,
  batchProblem,
  planProblem,
  validateHostRequest,
  type EditPlan,
  type HostBatch,
  type HostResult,
  type JsonValue
} from "@motion-mcp/contracts";
import {
  applyPlan,
  captureProjectContext,
  compilePlan,
  setExpressionsOverride,
  validatePlan
} from "@motion-mcp/core";
import { createAeMcpServer, TOOLS } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";
import { planContext, projectContext } from "../../fixtures/plans";

setExpressionsOverride(false);

const source = hostSource();

function makePlan(
  operations: unknown[],
  target: EditPlan["target"] = { project: true, expectRevision: projectContext().revision }
): EditPlan {
  return {
    schemaVersion: 1,
    target,
    intent: "Project housekeeping test",
    assumptions: [],
    operations: operations as EditPlan["operations"]
  };
}

function makeBatch(operations: unknown[], compId: number | null = null): HostBatch {
  return {
    schemaVersion: 1,
    taskId: "p_housekeeping",
    summary: "Project housekeeping batch",
    compId,
    expectRevision: "r1-test",
    operations: operations as HostBatch["operations"]
  };
}

function es3Host(setup = "") {
  const vm = createContext({});
  runInContext(nativeStub + "\n" + source + "\n" + setup, vm);
  const evaluate = <T>(code: string) => runInContext(code, vm) as T;
  const call = (method: string, params: Record<string, unknown> = {}): HostResult =>
    JSON.parse(
      evaluate<string>(
        `$.global.AEMotionAgent.execute(${JSON.stringify(
          JSON.stringify({ schemaVersion: 1, requestId: "req_1", method, params })
        )})`
      )
    ) as HostResult;
  const revision = () => call("inspectProject", {}).revision!;
  const apply = (operations: unknown[], compId: number | null = null) => {
    const expectRevision = compId === null ? revision() : call("inspectComp", { compId }).revision!;
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "p_housekeeping",
        summary: "Project housekeeping",
        compId,
        expectRevision,
        operations
      }
    });
  };
  return { evaluate, call, revision, apply };
}

async function connectMcp(ae = new FakeAe()) {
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

test("project housekeeping operations are registered in DETAIL_OPERATIONS and ae_list_items stays concise", () => {
  for (const op of ["createFolder", "moveItems", "renameItem"] as const)
    assert.ok(DETAIL_OPERATIONS.includes(op), `expected ${op} in DETAIL_OPERATIONS`);
  const listItemsTool = TOOLS.find((t) => t.name === "ae_list_items");
  assert.ok(listItemsTool, "ae_list_items tool must exist");
  assert.ok(
    listItemsTool.description.length < 260,
    `ae_list_items description must be < 260 chars (got ${listItemsTool.description.length})`
  );
  assert.equal(LIMITS.itemPage, 200);
  assert.equal(BATCH_CONTRACT.limits.createdFolders, 50);
  assert.equal(BATCH_CONTRACT.limits.moveItems, 200);
});

test("validateHostRequest validates listItems parameters including folderId 0 and item types", () => {
  const req = (params: Record<string, unknown>) => ({
    schemaVersion: 1,
    requestId: "r1",
    method: "listItems",
    params
  });
  assert.equal(validateHostRequest(req({})), true);
  assert.equal(
    validateHostRequest(req({ type: "comp", folderId: 0, offset: 0, limit: 200 })),
    true
  );
  for (const type of ["comp", "footage", "folder", "solid"])
    assert.equal(validateHostRequest(req({ type })), true);
  assert.equal(validateHostRequest(req({ type: "precomp" })), false);
  assert.equal(validateHostRequest(req({ folderId: -1 })), false);
  assert.equal(validateHostRequest(req({ limit: 0 })), false);
  assert.equal(validateHostRequest(req({ limit: 201 })), false);
  assert.equal(validateHostRequest(req({ offset: -1 })), false);
  assert.equal(validateHostRequest(req({ query: "abc" })), false);
});

test("plan and batch validation enforce shapes, bounds, project-only target and ref rules", () => {
  const pCtx = projectContext();
  const cCtx = planContext();

  // Valid createFolder (with default parent and explicit parent), moveItems, renameItem.
  const okPlan = makePlan([
    { op: "createFolder", ref: "a", name: "01 Comps" },
    { op: "createFolder", ref: "b", name: "Nested", parent: { ref: "a" } },
    { op: "createFolder", ref: "c", name: "Rooted", parent: { root: true } },
    { op: "createFolder", ref: "d", name: "UnderExisting", parent: { id: 42 } },
    {
      op: "createComp",
      ref: "hero",
      size: [1920, 1080],
      frameRate: 30,
      durationFrames: 30
    },
    { op: "moveItems", items: [{ ref: "hero" }, { id: 12 }], to: { ref: "b" } },
    { op: "renameItem", item: { ref: "hero" }, name: "Hero Main" },
    { op: "renameItem", item: { id: 12 }, name: "a".repeat(255) }
  ]);
  assert.equal(planProblem(okPlan), undefined);
  assert.equal(validatePlan(okPlan, pCtx), undefined);
  const compiled = compilePlan(okPlan, pCtx);
  assert.deepEqual(
    (compiled.batch.operations[0] as { parent: unknown }).parent,
    { root: true },
    "omitted parent normalizes to {root: true}"
  );

  // Project-only refusal on comp-targeted plans.
  for (const op of [
    { op: "createFolder", ref: "f", name: "Folder" },
    { op: "moveItems", items: [{ id: 12 }], to: { root: true } },
    { op: "renameItem", item: { id: 12 }, name: "Renamed" }
  ]) {
    const compTargetPlan = makePlan([op], {
      compId: cCtx.comp.id,
      expectRevision: cCtx.revision
    });
    assert.equal(planProblem(compTargetPlan)?.code, "VALIDATION_FAILED");
    assert.equal(validatePlan(compTargetPlan, cCtx)?.code, "VALIDATION_FAILED");
  }

  // Name bounds: empty, >255, control characters refused.
  for (const badName of ["", "a".repeat(256), "a\nb", "a\tb", "a\x00b", "a\x7fb", "\r"]) {
    assert.equal(
      planProblem(makePlan([{ op: "createFolder", ref: "f", name: badName }]))?.code,
      "INVALID_VALUE",
      `createFolder bad name ${JSON.stringify(badName)}`
    );
    assert.equal(
      planProblem(makePlan([{ op: "renameItem", item: { id: 12 }, name: badName }]))?.code,
      "INVALID_VALUE",
      `renameItem bad name ${JSON.stringify(badName)}`
    );
  }

  // moveItems cardinality & uniqueness: 0, 201, duplicates refused; 200 accepted.
  assert.equal(
    planProblem(makePlan([{ op: "moveItems", items: [], to: { root: true } }]))?.code,
    "INVALID_VALUE"
  );
  const twoHundred = Array.from({ length: 200 }, (_, i) => ({ id: i + 10 }));
  assert.equal(
    planProblem(makePlan([{ op: "moveItems", items: twoHundred, to: { root: true } }])),
    undefined
  );
  const twoHundredOne = Array.from({ length: 201 }, (_, i) => ({ id: i + 10 }));
  assert.equal(
    planProblem(makePlan([{ op: "moveItems", items: twoHundredOne, to: { root: true } }]))?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    planProblem(
      makePlan([{ op: "moveItems", items: [{ id: 12 }, { id: 12 }], to: { root: true } }])
    )?.code,
    "INVALID_VALUE"
  );

  // createFolder limit: 50 allowed, 51 refused LIMIT_EXCEEDED.
  const fifty = Array.from({ length: 50 }, (_, i) => ({
    op: "createFolder",
    ref: "f" + i,
    name: "Folder " + i
  }));
  assert.equal(planProblem(makePlan(fifty)), undefined);
  const fiftyOne = [...fifty, { op: "createFolder", ref: "f50", name: "Folder 50" }];
  assert.equal(planProblem(makePlan(fiftyOne))?.code, "LIMIT_EXCEEDED");

  // Ref ordering, duplicates, comp-as-folder, self-move and same-plan ref cycle.
  const badCases: [string, unknown[], string][] = [
    [
      "self ref parent",
      [{ op: "createFolder", ref: "a", name: "A", parent: { ref: "a" } }],
      "VALIDATION_FAILED"
    ],
    [
      "forward ref parent",
      [
        { op: "createFolder", ref: "a", name: "A", parent: { ref: "b" } },
        { op: "createFolder", ref: "b", name: "B" }
      ],
      "VALIDATION_FAILED"
    ],
    [
      "duplicate folder ref",
      [
        { op: "createFolder", ref: "a", name: "A" },
        { op: "createFolder", ref: "a", name: "A2" }
      ],
      "VALIDATION_FAILED"
    ],
    [
      "comp ref used as folder parent",
      [
        { op: "createComp", ref: "c", size: [100, 100], frameRate: 30, durationFrames: 30 },
        { op: "createFolder", ref: "f", name: "F", parent: { ref: "c" } }
      ],
      "INVALID_VALUE"
    ],
    [
      "comp ref used as moveItems destination",
      [
        { op: "createComp", ref: "c", size: [100, 100], frameRate: 30, durationFrames: 30 },
        { op: "moveItems", items: [{ id: 12 }], to: { ref: "c" } }
      ],
      "INVALID_VALUE"
    ],
    [
      "move folder into itself (id)",
      [{ op: "moveItems", items: [{ id: 50 }], to: { id: 50 } }],
      "INVALID_VALUE"
    ],
    [
      "move folder into itself (ref)",
      [
        { op: "createFolder", ref: "a", name: "A" },
        { op: "moveItems", items: [{ ref: "a" }], to: { ref: "a" } }
      ],
      "INVALID_VALUE"
    ],
    [
      "move folder into same-plan descendant (ref)",
      [
        { op: "createFolder", ref: "a", name: "A" },
        { op: "createFolder", ref: "b", name: "B", parent: { ref: "a" } },
        { op: "moveItems", items: [{ ref: "a" }], to: { ref: "b" } }
      ],
      "INVALID_VALUE"
    ],
    [
      "unknown ref in renameItem",
      [{ op: "renameItem", item: { ref: "missing" }, name: "X" }],
      "VALIDATION_FAILED"
    ],
    [
      "unknown ref in moveItems",
      [{ op: "moveItems", items: [{ ref: "missing" }], to: { root: true } }],
      "VALIDATION_FAILED"
    ]
  ];
  for (const [label, ops, expectedCode] of badCases) {
    const err = planProblem(makePlan(ops));
    assert.equal(err?.code, expectedCode, label);
  }
});

test("Node batchProblem and ES3 validateBatch have exact parity on all refusal classes", () => {
  const h = es3Host();
  const cases: [string, unknown[], number | null][] = [
    [
      "comp batch createFolder",
      [{ op: "createFolder", ref: "f", name: "F", parent: { root: true } }],
      12
    ],
    ["comp batch moveItems", [{ op: "moveItems", items: [{ id: 12 }], to: { root: true } }], 12],
    ["comp batch renameItem", [{ op: "renameItem", item: { id: 12 }, name: "X" }], 12],
    ["empty name", [{ op: "createFolder", ref: "f", name: "", parent: { root: true } }], null],
    ["control char name", [{ op: "renameItem", item: { id: 12 }, name: "bad\nname" }], null],
    [
      "duplicate items",
      [{ op: "moveItems", items: [{ id: 12 }, { id: 12 }], to: { root: true } }],
      null
    ],
    ["self move", [{ op: "moveItems", items: [{ id: 12 }], to: { id: 12 } }], null],
    [
      "ref cycle",
      [
        { op: "createFolder", ref: "a", name: "A", parent: { root: true } },
        { op: "createFolder", ref: "b", name: "B", parent: { ref: "a" } },
        { op: "moveItems", items: [{ ref: "a" }], to: { ref: "b" } }
      ],
      null
    ],
    [
      "51 folders",
      Array.from({ length: 51 }, (_, i) => ({
        op: "createFolder",
        ref: "f" + i,
        name: "F" + i,
        parent: { root: true }
      })),
      null
    ]
  ];
  for (const [label, ops, compId] of cases) {
    h.evaluate("events.length = 0;");
    const nodeErr = batchProblem(makeBatch(ops, compId));
    const es3Res = h.apply(ops, compId);
    assert.ok(nodeErr, `Node must refuse: ${label}`);
    assert.equal(es3Res.status, "error", `ES3 must refuse: ${label}`);
    assert.equal(es3Res.error?.code, nodeErr.code, `Code parity for: ${label}`);
    assert.equal(es3Res.error?.partialChanges, false, `No partial changes: ${label}`);
    assert.equal(h.evaluate<number>("events.length"), 0, `Zero native writes: ${label}`);
  }
});

test("ES3 host listItems, createFolder, moveItems, renameItem work end-to-end (with and without itemByID, rootFolder.id 0 and 1)", () => {
  for (const [label, setup] of [
    ["default itemByID, rootFolder.id=1", ""],
    ["no itemByID fallback scan", "delete app.project.itemByID;"],
    ["rootFolder.id=0 (AE native style)", "rootFolder.id = 0;"]
  ]) {
    const h = es3Host(
      setup +
        `
      var existingFolder = new FolderItem(); existingFolder.id = 200; existingFolder.name = "Existing"; existingFolder.comment = ""; existingFolder.parentFolder = rootFolder;
      var childFolder = new FolderItem(); childFolder.id = 201; childFolder.name = "Child"; childFolder.comment = ""; childFolder.parentFolder = existingFolder;
      var img = new FootageItem(); img.id = 202; img.name = "logo.png"; img.comment = ""; img.parentFolder = rootFolder; img.mainSource = {};
      var solid = new FootageItem(); solid.id = 203; solid.name = "BG Solid"; solid.comment = ""; solid.parentFolder = existingFolder; solid.mainSource = new SolidSource();
      nativeItems.push(existingFolder, childFolder, img, solid);
      app.project.numItems = nativeItems.length;
      `
    );
    const rootId = h.evaluate<number>("rootFolder.id");

    // 1. listItems discovery & filters (read-only).
    const revBefore = h.revision();
    const listedAll = h.call("listItems", {});
    assert.equal(listedAll.status, "ok", label);
    assert.equal(listedAll.revision, revBefore, label);
    const allData = listedAll.data as {
      rootFolderId: number;
      total: number;
      complete: boolean;
      items: { id: number; name: string; type: string; folderId: number }[];
    };
    assert.equal(allData.rootFolderId, rootId, label);
    assert.equal(allData.total, 5, label);
    assert.equal(allData.complete, true, label);
    assert.deepEqual(
      allData.items.map((x) => [x.id, x.type, x.folderId]),
      [
        [12, "comp", rootId],
        [200, "folder", rootId],
        [201, "folder", 200],
        [202, "footage", rootId],
        [203, "solid", 200]
      ],
      label
    );
    // Filter by rootFolderId (tests 0 when rootId===0).
    const rootOnly = h.call("listItems", { folderId: rootId });
    assert.equal(rootOnly.status, "ok", label);
    assert.deepEqual(
      (rootOnly.data as { items: { id: number }[] }).items.map((x) => x.id),
      [12, 200, 202],
      label
    );
    // Filter by type + folderId + pagination.
    const solidsIn200 = h.call("listItems", { type: "solid", folderId: 200 });
    assert.deepEqual(
      (solidsIn200.data as { items: { id: number }[] }).items.map((x) => x.id),
      [203],
      label
    );
    const paged = h.call("listItems", { offset: 1, limit: 2 });
    assert.equal((paged.data as { complete: boolean }).complete, false, label);
    assert.equal((paged.data as { items: unknown[] }).items.length, 2, label);
    // Refusals on bad folderId.
    assert.equal(h.call("listItems", { folderId: 9999 }).error?.code, "COMP_NOT_FOUND", label);
    assert.equal(h.call("listItems", { folderId: 12 }).error?.code, "INVALID_VALUE", label);

    // 2. Apply createFolder + createComp + moveItems (including no-op) + renameItem.
    h.evaluate("events.length = 0;");
    const res = h.apply([
      { op: "createFolder", ref: "top", name: "Top", parent: { root: true } },
      { op: "createFolder", ref: "sub", name: "Sub", parent: { ref: "top" } },
      {
        op: "createComp",
        ref: "c1",
        name: "TempComp",
        size: [640, 360],
        frameRate: 30,
        durationFrames: 30,
        pixelAspect: 1,
        background: [0, 0, 0]
      },
      { op: "moveItems", items: [{ ref: "c1" }, { id: 202 }, { id: 203 }], to: { ref: "sub" } },
      // Already in destination (203 is now in sub; 200 is already in root) -> no-op.
      { op: "moveItems", items: [{ id: 200 }], to: { root: true } },
      { op: "renameItem", item: { ref: "c1" }, name: "FinalComp" },
      { op: "renameItem", item: { id: 202 }, name: "brand.png" },
      { op: "renameItem", item: { id: 203 }, name: "Hero Solid" },
      { op: "renameItem", item: { id: 200 }, name: "Existing Renamed" }
    ]);
    assert.equal(res.status, "ok", label + ": " + JSON.stringify(res.error));
    assert.notEqual(res.revision, revBefore, label + ": projectRevision must change");
    const d = res.data as {
      createdFolderRefs: Record<string, number>;
      createdCompRefs: Record<string, number>;
      createdItemIds: number[];
    };
    assert.ok(d.createdFolderRefs.top! > 0 && d.createdFolderRefs.sub! > 0, label);
    assert.ok(d.createdItemIds.includes(d.createdFolderRefs.top!), label);
    assert.ok(d.createdItemIds.includes(d.createdFolderRefs.sub!), label);
    assert.ok(d.createdItemIds.includes(d.createdCompRefs.c1!), label);
    assert.equal(
      h.evaluate<number>('events.filter(function(e){return e==="begin";}).length'),
      1,
      label + ": one undo group"
    );
    assert.equal(
      h.evaluate<number>('events.filter(function(e){return e==="end";}).length'),
      1,
      label + ": balanced undo group"
    );
    // Verify ownership marker on created folders.
    assert.match(
      h.evaluate<string>(`app.project.item(6).comment`),
      /AEMotionAgent:v1 task=p_housekeeping/,
      label
    );
    assert.match(
      h.evaluate<string>(`app.project.item(7).comment`),
      /AEMotionAgent:v1 task=p_housekeeping/,
      label
    );
    // Verify moved & renamed state via listItems.
    const after = h.call("listItems", {}).data as {
      items: { id: number; name: string; type: string; folderId: number }[];
    };
    const byId = new Map(after.items.map((x) => [x.id, x]));
    assert.equal(byId.get(d.createdFolderRefs.top!)?.folderId, rootId, label);
    assert.equal(byId.get(d.createdFolderRefs.sub!)?.folderId, d.createdFolderRefs.top, label);
    assert.equal(byId.get(d.createdCompRefs.c1!)?.folderId, d.createdFolderRefs.sub, label);
    assert.equal(byId.get(d.createdCompRefs.c1!)?.name, "FinalComp", label);
    assert.equal(byId.get(202)?.folderId, d.createdFolderRefs.sub, label);
    assert.equal(byId.get(202)?.name, "brand.png", label);
    assert.equal(byId.get(203)?.name, "Hero Solid", label);
    assert.equal(byId.get(200)?.name, "Existing Renamed", label);

    // 3. Multi-op reparenting inversion: move childFolder (201) out to root, then existingFolder (200) into 201!
    const invertRes = h.apply([
      { op: "moveItems", items: [{ id: 201 }], to: { root: true } },
      { op: "moveItems", items: [{ id: 200 }], to: { id: 201 } }
    ]);
    assert.equal(invertRes.status, "ok", label);
    assert.equal(h.evaluate<number>("existingFolder.parentFolder.id"), 201, label);
    assert.equal(h.evaluate<number>("childFolder.parentFolder.id"), rootId, label);

    // 4. Native preflight refusals: cycle, root move/rename, non-folder dest/parent, unknown ID, preflight before op 0.
    const refusals: [string, unknown[], string, number][] = [
      [
        "descendant cycle",
        [{ op: "moveItems", items: [{ id: 201 }], to: { id: 200 } }],
        "INVALID_VALUE",
        0
      ],
      [
        "move root",
        [{ op: "moveItems", items: [{ id: rootId }], to: { id: 201 } }],
        "INVALID_VALUE",
        0
      ],
      [
        "rename root",
        [{ op: "renameItem", item: { id: rootId }, name: "Bad" }],
        "INVALID_VALUE",
        0
      ],
      [
        "move to non-folder",
        [{ op: "moveItems", items: [{ id: 200 }], to: { id: 12 } }],
        "INVALID_VALUE",
        0
      ],
      [
        "createFolder under non-folder",
        [{ op: "createFolder", ref: "bad", name: "Bad", parent: { id: 12 } }],
        "INVALID_VALUE",
        0
      ],
      [
        "move unknown item",
        [{ op: "moveItems", items: [{ id: 99999 }], to: { root: true } }],
        "COMP_NOT_FOUND",
        0
      ],
      [
        "move to unknown folder",
        [{ op: "moveItems", items: [{ id: 200 }], to: { id: 99999 } }],
        "COMP_NOT_FOUND",
        0
      ],
      [
        "rename unknown item",
        [{ op: "renameItem", item: { id: 99999 }, name: "Ghost" }],
        "COMP_NOT_FOUND",
        0
      ],
      [
        "op 1 cycle blocks op 0 rename",
        [
          { op: "renameItem", item: { id: 200 }, name: "Must Not Apply" },
          { op: "moveItems", items: [{ id: 201 }], to: { id: 200 } }
        ],
        "INVALID_VALUE",
        1
      ]
    ];
    for (const [rLabel, ops, code, idx] of refusals) {
      h.evaluate("events.length = 0;");
      const r = h.apply(ops);
      assert.equal(r.status, "error", `${label} / ${rLabel}`);
      assert.equal(r.error?.code, code, `${label} / ${rLabel}`);
      assert.equal(r.error?.operationIndex, idx, `${label} / ${rLabel}`);
      assert.equal(r.error?.partialChanges, false, `${label} / ${rLabel}`);
      assert.equal(h.evaluate<number>("events.length"), 0, `${label} / ${rLabel}: zero writes`);
      assert.equal(
        h.evaluate<string>("existingFolder.name"),
        "Existing Renamed",
        `${label} / ${rLabel}: name preserved`
      );
    }
  }
});

test("MCP ae_list_items, ae_apply_plan, ae_capabilities {ops} and executor integrity checks work end-to-end", async () => {
  const ae = new FakeAe();
  const f1 = ae.addFolder("01 Assets");
  const f2 = ae.addFolder("Icons", f1.id);
  const logo = ae.addFootage("logo.png", f1.id, false);
  const bg = ae.addFootage("Background Solid", f2.id, true);
  const { call } = await connectMcp(ae);

  // Capabilities on-demand signatures and notes (no AE call).
  const reqsBefore = ae.requests.length;
  const caps = await call("ae_capabilities", {
    ops: ["createFolder", "moveItems", "renameItem"]
  });
  assert.equal(caps.isError, false);
  assert.equal(ae.requests.length, reqsBefore);
  assert.deepEqual(
    caps.data.ops.map((e: { op: string; signature: string }) => [e.op, e.signature]),
    [
      ["createFolder", '{op: "createFolder", ref: string, name: string, parent?: Folder}'],
      ["moveItems", '{op: "moveItems", items: Item[], to: Folder}'],
      ["renameItem", '{op: "renameItem", item: Item, name: string, expressions?: "keep"}']
    ]
  );
  for (const e of caps.data.ops as { notes: string }[])
    assert.ok(e.notes.includes("Project targets only"));

  // ae_list_items discovery and filters.
  const all = await call("ae_list_items");
  assert.equal(all.isError, false);
  assert.equal(all.data.rootFolderId, ae.rootFolderId);
  assert.equal(all.data.total, 5);
  assert.equal(all.data.complete, true);
  assert.match(all.data.projectRevision, /^r1-/);

  const byType = await call("ae_list_items", { type: "solid" });
  assert.deepEqual(
    byType.data.items.map((x: { id: number }) => x.id),
    [bg.id]
  );

  const byFolder = await call("ae_list_items", { folderId: f1.id });
  assert.deepEqual(
    byFolder.data.items.map((x: { id: number }) => x.id),
    [f2.id, logo.id]
  );

  const byQuery = await call("ae_list_items", { query: "logo|solid" });
  assert.equal(byQuery.data.total, 2);
  assert.equal(byQuery.data.complete, true);
  assert.deepEqual(
    byQuery.data.items.map((x: { id: number }) => x.id),
    [logo.id, bg.id]
  );

  const pagedQuery = await call("ae_list_items", { query: "logo|solid", offset: 0, limit: 1 });
  assert.equal(pagedQuery.data.total, 2);
  assert.equal(pagedQuery.data.complete, false);
  assert.equal(pagedQuery.data.items.length, 1);

  await assert.rejects(call("ae_list_items", { type: "invalid" }));
  await assert.rejects(call("ae_list_items", { limit: 201 }));
  await assert.rejects(call("ae_list_items", { folderId: -1 }));

  // Validation error on detail op appends ae_capabilities hint.
  const badRes = await call("ae_apply_plan", {
    plan: makePlan([{ op: "renameItem", item: { id: 12 }, name: "" }], {
      project: true,
      expectRevision: all.data.projectRevision
    })
  });
  assert.equal(badRes.isError, true);
  assert.match(badRes.data.error.hint, /ae_capabilities \{ops: \["renameItem"\]\}/);

  // Apply full project housekeeping plan via MCP.
  const applied = await call("ae_apply_plan", {
    plan: makePlan(
      [
        { op: "createFolder", ref: "comps", name: "02 Comps" },
        { op: "createFolder", ref: "finals", name: "Finals", parent: { ref: "comps" } },
        { op: "moveItems", items: [{ id: 12 }, { id: logo.id }], to: { ref: "finals" } },
        { op: "moveItems", items: [{ id: f2.id }], to: { root: true } },
        { op: "renameItem", item: { id: 12 }, name: "Main Comp" },
        { op: "renameItem", item: { id: bg.id }, name: "Backdrop Solid" }
      ],
      { project: true, expectRevision: all.data.projectRevision }
    )
  });
  assert.equal(applied.isError, false, JSON.stringify(applied.data));
  assert.notEqual(applied.data.revision, all.data.projectRevision);
  const compsFolderId = applied.data.data.createdFolderRefs.comps as number;
  const finalsFolderId = applied.data.data.createdFolderRefs.finals as number;
  assert.ok(applied.data.data.createdItemIds.includes(compsFolderId));
  assert.ok(applied.data.data.createdItemIds.includes(finalsFolderId));

  // Verify updated tree via ae_list_items.
  const inFinals = await call("ae_list_items", { folderId: finalsFolderId });
  assert.deepEqual(
    inFinals.data.items.map((x: { id: number; name: string }) => [x.id, x.name]),
    [
      [12, "Main Comp"],
      [logo.id, "logo.png"]
    ]
  );

  // Verify executor rejects malformed createdFolderRefs from host.
  const malformedHost = new FakeAe();
  const ctx = await captureProjectContext(malformedHost);
  const corruptHost = {
    async request(req: Parameters<FakeAe["request"]>[0], pin?: string) {
      const reply = await malformedHost.request(req, pin);
      if (req.method === "applyBatch" && reply.result.data && typeof reply.result.data === "object")
        delete (reply.result.data as Record<string, JsonValue>).createdFolderRefs;
      return reply;
    }
  };
  const badExec = await applyPlan(
    corruptHost,
    makePlan([{ op: "createFolder", ref: "x", name: "X" }], {
      project: true,
      expectRevision: ctx.revision
    }),
    ctx,
    { requestId: "req_corrupt" }
  );
  assert.equal(badExec.status, "partial");
  assert.equal(badExec.error?.code, "PROTOCOL_MISMATCH");
});
