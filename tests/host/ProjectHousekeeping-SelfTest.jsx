// Trusted Node-compiled project housekeeping DATA plus fixed existing-ID batches; no AI code.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @PROJECT_HOUSEKEEPING_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 projectHousekeeping=" + nonce,
    original = {},
    originalIds,
    originalQueue,
    activeBefore,
    createdIds = [],
    passed = 0,
    failed = 0,
    lines = [],
    i,
    raw,
    rev1,
    rev2,
    rev3,
    rootFolderId,
    folderRefs,
    compRefs,
    rootA,
    subB,
    hero,
    solidLayer,
    solidSource,
    solidParentBefore,
    createdSolidsFolder = null,
    beforeRev,
    beforeCount,
    beforeName,
    beforeParent,
    longName;
  function require(ok, label) {
    if (!ok) throw new Error(label);
  }
  function check(ok, label) {
    if (ok) passed += 1;
    else {
      failed += 1;
      lines[lines.length] = label;
    }
  }
  function ids() {
    var values = [],
      k;
    for (k = 1; k <= app.project.numItems; k += 1) values[values.length] = app.project.item(k).id;
    return values.join(",");
  }
  function findItem(id) {
    var k;
    for (k = 1; k <= app.project.numItems; k += 1)
      if (app.project.item(k).id === id) return app.project.item(k);
    return null;
  }
  function remember(id) {
    var k;
    for (k = 0; k < createdIds.length; k += 1) if (createdIds[k] === id) return;
    createdIds[createdIds.length] = id;
  }
  function encode(value) {
    var values = [],
      text = "",
      k,
      code,
      hex,
      key;
    if (value === null) return "null";
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (typeof value === "string") {
      for (k = 0; k < value.length; k += 1) {
        code = value.charCodeAt(k);
        if (code < 32 || code > 126 || code === 34 || code === 92) {
          hex = code.toString(16);
          while (hex.length < 4) hex = "0" + hex;
          text += "\\u" + hex;
        } else text += value.charAt(k);
      }
      return '"' + text + '"';
    }
    if (value instanceof Array) {
      for (k = 0; k < value.length; k += 1) values[values.length] = encode(value[k]);
      return "[" + values.join(",") + "]";
    }
    for (key in value)
      if (Object.prototype.hasOwnProperty.call(value, key))
        values[values.length] = encode(key) + ":" + encode(value[key]);
    return "{" + values.join(",") + "}";
  }
  function call(method, params) {
    return $.global.AEMotionAgent.execute(
      encode({
        schemaVersion: 1,
        requestId: "project_housekeeping_native",
        method: method,
        params: params
      })
    );
  }
  function projectRev() {
    var res = call("inspectProject", {}),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(res);
    require(res.indexOf('"status":"ok"') >= 0 && match, "inspectProject failed: " + res);
    return match[1];
  }
  function applyProject(batch) {
    batch.expectRevision = projectRev();
    return call("applyBatch", { batch: batch });
  }
  function runOps(operations, compId) {
    var targetRev =
      compId === null
        ? projectRev()
        : (function () {
            var res = call("inspectComp", { compId: compId }),
              match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(res);
            require(res.indexOf('"status":"ok"') >= 0 && match, "inspectComp failed: " + res);
            return match[1];
          })();
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "project_housekeeping_ops",
        summary: "Project housekeeping check",
        compId: compId,
        expectRevision: targetRev,
        operations: operations
      }
    });
  }
  function pairs(rawText, key) {
    var match = new RegExp('"' + key + '":\\{([^}]*)\\}').exec(rawText),
      result = {},
      pattern = /"([A-Za-z][A-Za-z0-9_-]*)":([0-9]+)/g,
      found;
    require(match, "Missing " + key + ": " + rawText.substr(0, 300));
    while ((found = pattern.exec(match[1])) !== null) result[found[1]] = Number(found[2]);
    return result;
  }
  function assertRefusal(label, res, expectedCode, expectedIndex) {
    check(res.indexOf('"status":"error"') >= 0, label + " returns error");
    check(res.indexOf('"code":"' + expectedCode + '"') >= 0, label + " code " + expectedCode);
    check(res.indexOf('"partialChanges":false') >= 0, label + " partialChanges false");
    if (typeof expectedIndex === "number")
      check(
        res.indexOf('"operationIndex":' + expectedIndex) >= 0,
        label + " operationIndex " + expectedIndex
      );
    check(app.project.revision === beforeRev, label + " leaves project.revision unchanged");
    check(app.project.numItems === beforeCount, label + " leaves project.numItems unchanged");
    check(rootA.name === beforeName, label + " leaves rootA name unchanged");
    check(rootA.parentFolder.id === beforeParent, label + " leaves rootA parent unchanged");
  }
  try {
    require(/^2[67]\./.test(app.version), "Supported AE 2026 or 2027 required; found " +
      app.version);
    require(app.project, "Open project required.");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    activeBefore = app.project.activeItem;
    rootFolderId = app.project.rootFolder.id;
    for (i = 1; i <= app.project.numItems; i += 1) original["$" + app.project.item(i).id] = true;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    require($.global.AEMotionAgent &&
      typeof $.global.AEMotionAgent.execute === "function", "Built host did not register.");
    require(fixtures.length === 1, "Expected 1 compiled project housekeeping fixture.");

    // 1. Compiled plan: createFolder (root + nested), createComp, moveItems, renameItem.
    rev1 = projectRev();
    raw = applyProject(fixtures[0].batch);
    check(raw.indexOf('"status":"ok"') >= 0, "createAndOrganize succeeded");
    folderRefs = pairs(raw, "createdFolderRefs");
    compRefs = pairs(raw, "createdCompRefs");
    check(folderRefs.rootA > 0 && folderRefs.subB > 0, "createdFolderRefs reports both folders");
    check(compRefs.hero > 0, "createdCompRefs reports hero comp");
    check(
      raw.indexOf('"createdItemIds":') >= 0 &&
        raw.indexOf(String(folderRefs.rootA)) >= 0 &&
        raw.indexOf(String(folderRefs.subB)) >= 0 &&
        raw.indexOf(String(compRefs.hero)) >= 0,
      "createdItemIds includes created folders and comp"
    );
    remember(compRefs.hero);
    remember(folderRefs.subB);
    remember(folderRefs.rootA);
    rootA = findItem(folderRefs.rootA);
    subB = findItem(folderRefs.subB);
    hero = findItem(compRefs.hero);
    require(rootA && subB && hero, "Created items exist in project");
    check(rootA instanceof FolderItem, "rootA is FolderItem");
    check(subB instanceof FolderItem, "subB is FolderItem");
    check(hero instanceof CompItem, "hero is CompItem");
    check(rootA.parentFolder.id === rootFolderId, "rootA defaults to root folder");
    check(subB.parentFolder.id === rootA.id, "subB created inside rootA");
    check(hero.parentFolder.id === subB.id, "hero moved into subB");
    check(hero.name === "Hero Final", "hero renamed via ref");
    check(subB.name === "Sub Comps", "subB renamed via ref");
    check(rootA.comment.indexOf("AEMotionAgent:v1 task=") >= 0, "rootA carries ownership marker");
    check(subB.comment.indexOf("AEMotionAgent:v1 task=") >= 0, "subB carries ownership marker");
    rev2 = projectRev();
    check(rev2 !== rev1, "projectRevision changed after createFolder/moveItems/renameItem");

    // 2. Create a scratch solid inside hero so we can verify solid discovery, move and rename.
    app.beginUndoGroup("Motion MCP Test: scratch solid");
    try {
      solidLayer = hero.layers.addSolid([0.2, 0.4, 0.8], "Scratch Solid", 100, 100, 1, 1);
      solidSource = solidLayer.source;
      solidSource.comment = owner;
      remember(solidSource.id);
      solidParentBefore = solidSource.parentFolder;
      if (
        solidParentBefore &&
        solidParentBefore.id !== rootFolderId &&
        !original["$" + solidParentBefore.id]
      ) {
        createdSolidsFolder = solidParentBefore;
        createdSolidsFolder.comment = owner;
        remember(createdSolidsFolder.id);
      }
    } finally {
      app.endUndoGroup();
    }

    // 3. Read-only listItems queries and filters.
    beforeRev = app.project.revision;
    rev2 = projectRev();
    raw = call("listItems", {});
    check(raw.indexOf('"status":"ok"') >= 0, "listItems ok");
    check(raw.indexOf('"rootFolderId":' + rootFolderId) >= 0, "listItems reports rootFolderId");
    check(raw.indexOf('"id":' + rootA.id) >= 0, "listItems finds rootA");
    check(raw.indexOf('"type":"folder"') >= 0, "listItems classifies folder");
    check(raw.indexOf('"type":"comp"') >= 0, "listItems classifies comp");
    check(raw.indexOf('"type":"solid"') >= 0, "listItems classifies solid");
    check(
      app.project.revision === beforeRev && projectRev() === rev2,
      "listItems is strictly read-only"
    );

    raw = call("listItems", { type: "folder", folderId: rootA.id });
    check(raw.indexOf('"status":"ok"') >= 0, "listItems folder+type filter ok");
    check(raw.indexOf('"id":' + subB.id) >= 0, "listItems folder+type includes subB");
    check(raw.indexOf('"id":' + hero.id) < 0, "listItems folder+type excludes hero comp");
    check(raw.indexOf('"complete":true') >= 0, "listItems single-page complete true");

    raw = call("listItems", { type: "comp", folderId: subB.id });
    check(raw.indexOf('"id":' + hero.id) >= 0, "listItems comp in subB finds hero");

    raw = call("listItems", { type: "solid" });
    check(raw.indexOf('"id":' + solidSource.id) >= 0, "listItems type solid finds scratch solid");

    raw = call("listItems", { limit: 1, offset: 0 });
    check(raw.indexOf('"complete":false') >= 0, "listItems paginated limit=1 complete false");

    raw = call("listItems", { folderId: 999999999 });
    check(raw.indexOf('"code":"COMP_NOT_FOUND"') >= 0, "listItems unknown folderId refuses");

    raw = call("listItems", { folderId: hero.id });
    check(raw.indexOf('"code":"INVALID_VALUE"') >= 0, "listItems non-folder folderId refuses");

    // 4. Existing-ID moveItems (including already-in-dest no-op) and renameItem on comp, folder, solid.
    rev2 = projectRev();
    raw = runOps(
      [
        { op: "moveItems", items: [{ id: hero.id }, { id: solidSource.id }], to: { id: rootA.id } },
        { op: "moveItems", items: [{ id: hero.id }], to: { id: rootA.id } },
        { op: "renameItem", item: { id: solidSource.id }, name: "Renamed Solid" },
        { op: "renameItem", item: { id: hero.id }, name: "Renamed Hero" },
        { op: "renameItem", item: { id: rootA.id }, name: "01 Renamed" }
      ],
      null
    );
    check(raw.indexOf('"status":"ok"') >= 0, "existing-ID move + no-op + rename succeeded");
    check(hero.parentFolder.id === rootA.id, "hero moved to rootA");
    check(solidSource.parentFolder.id === rootA.id, "solid moved to rootA");
    check(solidSource.name === "Renamed Solid", "solid renamed");
    check(hero.name === "Renamed Hero", "hero renamed");
    check(rootA.name === "01 Renamed", "rootA renamed");
    rev3 = projectRev();
    check(rev3 !== rev2, "projectRevision changed after existing-ID move/rename");

    // 5. Same-plan reparenting order: move subB to root, then move rootA into subB (legal!).
    raw = runOps(
      [
        { op: "moveItems", items: [{ id: subB.id }], to: { root: true } },
        { op: "moveItems", items: [{ id: rootA.id }], to: { id: subB.id } }
      ],
      null
    );
    check(raw.indexOf('"status":"ok"') >= 0, "reparenting out then inverting hierarchy succeeded");
    check(subB.parentFolder.id === rootFolderId, "subB moved to root");
    check(rootA.parentFolder.id === subB.id, "rootA moved into subB");

    // 6. Refusals & nothing-changed invariant.
    beforeRev = app.project.revision;
    beforeCount = app.project.numItems;
    beforeName = rootA.name;
    beforeParent = rootA.parentFolder.id;

    assertRefusal(
      "move folder into itself",
      runOps([{ op: "moveItems", items: [{ id: subB.id }], to: { id: subB.id } }], null),
      "INVALID_VALUE",
      0
    );
    assertRefusal(
      "move folder into descendant",
      runOps([{ op: "moveItems", items: [{ id: subB.id }], to: { id: rootA.id } }], null),
      "INVALID_VALUE",
      0
    );
    assertRefusal(
      "move root folder",
      runOps([{ op: "moveItems", items: [{ id: rootFolderId }], to: { id: subB.id } }], null),
      "INVALID_VALUE",
      0
    );
    assertRefusal(
      "rename root folder",
      runOps([{ op: "renameItem", item: { id: rootFolderId }, name: "Bad Root" }], null),
      "INVALID_VALUE",
      0
    );
    assertRefusal(
      "move into non-folder",
      runOps([{ op: "moveItems", items: [{ id: rootA.id }], to: { id: hero.id } }], null),
      "INVALID_VALUE",
      0
    );
    assertRefusal(
      "createFolder under non-folder",
      runOps([{ op: "createFolder", ref: "bad", name: "Bad", parent: { id: hero.id } }], null),
      "INVALID_VALUE",
      0
    );
    assertRefusal(
      "move unknown id",
      runOps([{ op: "moveItems", items: [{ id: 999999999 }], to: { root: true } }], null),
      "COMP_NOT_FOUND",
      0
    );
    assertRefusal(
      "rename unknown id",
      runOps([{ op: "renameItem", item: { id: 999999999 }, name: "Ghost" }], null),
      "COMP_NOT_FOUND",
      0
    );
    assertRefusal(
      "createFolder unknown parent id",
      runOps([{ op: "createFolder", ref: "bad2", name: "Bad2", parent: { id: 999999999 } }], null),
      "COMP_NOT_FOUND",
      0
    );
    assertRefusal(
      "rename control char",
      runOps([{ op: "renameItem", item: { id: rootA.id }, name: "Line1\nLine2" }], null),
      "INVALID_VALUE",
      0
    );
    longName = "";
    for (i = 0; i < 256; i += 1) longName += "a";
    assertRefusal(
      "rename > 255 chars",
      runOps([{ op: "renameItem", item: { id: rootA.id }, name: longName }], null),
      "INVALID_VALUE",
      0
    );
    assertRefusal(
      "duplicate item in moveItems",
      runOps(
        [{ op: "moveItems", items: [{ id: hero.id }, { id: hero.id }], to: { root: true } }],
        null
      ),
      "INVALID_VALUE",
      0
    );
    assertRefusal(
      "comp-targeted batch refuses createFolder",
      runOps([{ op: "createFolder", ref: "nope", name: "Nope", parent: { root: true } }], hero.id),
      "VALIDATION_FAILED",
      0
    );
    assertRefusal(
      "preflight blocks op 0 when op 1 has cycle",
      runOps(
        [
          { op: "renameItem", item: { id: rootA.id }, name: "Should Not Apply" },
          { op: "moveItems", items: [{ id: subB.id }], to: { id: rootA.id } }
        ],
        null
      ),
      "INVALID_VALUE",
      1
    );

    // Field report 2: a scripted renameItem does not rewrite comp("old") /
    // footage("old") in expressions. The host preflight refuses (UNSUPPORTED,
    // with the quoting places) unless the op carries expressions: "keep",
    // which applies and warns with the same places.
    app.beginUndoGroup("Motion MCP Test: rename guard scratch");
    try {
      hero = app.project.items.addComp("GuardComp" + nonce, 320, 240, 1, 2, 30);
      hero.comment = owner;
      remember(hero.id);
      solidLayer = hero.layers.addSolid([0.2, 0.4, 0.8], "GuardSolid" + nonce, 100, 100, 1, 1);
      solidSource = solidLayer.source;
      solidSource.name = "GuardSolid" + nonce;
      solidSource.comment = owner;
      remember(solidSource.id);
      solidLayer.property("ADBE Transform Group").property("ADBE Opacity").expression =
        'comp("GuardComp' + nonce + '").layer("GuardSolid' + nonce + '").opacity';
      solidLayer.property("ADBE Transform Group").property("ADBE Opacity").expressionEnabled = true;
    } finally {
      app.endUndoGroup();
    }
    beforeRev = app.project.revision;
    beforeCount = app.project.numItems;
    beforeName = rootA.name;
    beforeParent = rootA.parentFolder.id;
    assertRefusal(
      "renameItem quoted by comp(...)",
      runOps([{ op: "renameItem", item: { id: hero.id }, name: "GuardRenamed" + nonce }], null),
      "UNSUPPORTED",
      0
    );
    raw = runOps(
      [
        {
          op: "renameItem",
          item: { id: hero.id },
          name: "GuardRenamed" + nonce,
          expressions: "keep"
        }
      ],
      null
    );
    check(
      raw.indexOf('"status":"ok"') >= 0 &&
        raw.indexOf('"warnings":[') >= 0 &&
        raw.indexOf("GuardComp" + nonce) >= 0 &&
        hero.name === "GuardRenamed" + nonce,
      "renameItem expressions: keep renames and warns with the places"
    );
    // A footage item matches footage("old") only.
    app.beginUndoGroup("Motion MCP Test: rename guard footage expression");
    try {
      solidLayer.property("ADBE Transform Group").property("ADBE Opacity").expression =
        'footage("GuardSolid' + nonce + '").width';
    } finally {
      app.endUndoGroup();
    }
    beforeRev = app.project.revision;
    beforeCount = app.project.numItems;
    assertRefusal(
      "renameItem quoted by footage(...)",
      runOps([{ op: "renameItem", item: { id: solidSource.id }, name: "GuardClip" + nonce }], null),
      "UNSUPPORTED",
      0
    );
    raw = runOps(
      [
        {
          op: "renameItem",
          item: { id: solidSource.id },
          name: "GuardClip" + nonce,
          expressions: "keep"
        }
      ],
      null
    );
    check(
      raw.indexOf('"status":"ok"') >= 0 &&
        raw.indexOf('"warnings":[') >= 0 &&
        solidSource.name === "GuardClip" + nonce,
      "renameItem footage expressions: keep renames and warns"
    );
    // A rename no expression quotes applies without a warning.
    app.beginUndoGroup("Motion MCP Test: rename guard clear expression");
    try {
      solidLayer.property("ADBE Transform Group").property("ADBE Opacity").expression = "value";
    } finally {
      app.endUndoGroup();
    }
    raw = runOps(
      [{ op: "renameItem", item: { id: solidSource.id }, name: "GuardClipFinal" + nonce }],
      null
    );
    check(
      raw.indexOf('"status":"ok"') >= 0 &&
        raw.indexOf('"warnings":[]') >= 0 &&
        solidSource.name === "GuardClipFinal" + nonce,
      "renameItem without a quoting expression applies cleanly"
    );
  } catch (error) {
    failed += 1;
    lines[lines.length] = String(error);
  } finally {
    $.global.AEMotionAgent = priorHost;
    if (createdIds.length > 0) {
      app.beginUndoGroup("Motion MCP Test: cleanup project housekeeping");
      try {
        // Remove comps first, then footage, then folders (child before parent).
        for (i = 0; i < createdIds.length; i += 1) {
          hero = findItem(createdIds[i]);
          if (hero && hero instanceof CompItem && !original["$" + hero.id]) hero.remove();
        }
        for (i = 0; i < createdIds.length; i += 1) {
          solidSource = findItem(createdIds[i]);
          if (solidSource && solidSource instanceof FootageItem && !original["$" + solidSource.id])
            solidSource.remove();
        }
        for (beforeCount = 0; beforeCount < createdIds.length; beforeCount += 1)
          for (i = 0; i < createdIds.length; i += 1) {
            rootA = findItem(createdIds[i]);
            if (
              rootA &&
              rootA instanceof FolderItem &&
              !original["$" + rootA.id] &&
              rootA.numItems === 0
            )
              rootA.remove();
          }
      } finally {
        app.endUndoGroup();
      }
    }
    check(ids() === originalIds, "original project item IDs preserved");
    check(app.project.renderQueue.numItems === originalQueue, "render queue unchanged");
    check(app.project.activeItem === activeBefore, "active item unchanged");
  }
  if (runner && typeof runner.report === "function")
    runner.report(
      failed === 0 && passed > 0,
      passed +
        " passed, " +
        failed +
        " failed; AE " +
        app.version +
        (lines.length ? " | " + lines.join("; ") : "")
    );
})();
