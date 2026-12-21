// Trusted Node-compiled comp/precompose DATA plus fixed existing-ID batches; no AI code.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @COMPOSITION_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 composition=" + nonce,
    scratch = [],
    settings = {},
    owned = [],
    resources = [],
    original = {},
    originalIds,
    originalQueue,
    activeBefore,
    passed = 0,
    failed = 0,
    lines = [],
    i,
    j,
    comp,
    sentinel,
    batch,
    raw,
    refs,
    comps,
    moved,
    entry;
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
  function near(a, b, tolerance) {
    return Math.abs(a - b) < (tolerance || 0.00001);
  }
  function ids() {
    var values = [],
      k;
    for (k = 1; k <= app.project.numItems; k += 1) values[values.length] = app.project.item(k).id;
    return values.join(",");
  }
  function item(id) {
    for (var k = 1; k <= app.project.numItems; k += 1)
      if (app.project.item(k).id === id) return app.project.item(k);
    return null;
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
      encode({ schemaVersion: 1, requestId: "composition_native", method: method, params: params })
    );
  }
  function revision(target) {
    var raw = target ? call("inspectComp", { compId: target.id }) : call("inspectProject", {}),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(raw);
    require(raw.indexOf('"status":"ok"') >= 0 && match, "Native inspect failed: " + raw);
    return match[1];
  }
  function apply(target, batch) {
    // Rebind only the fresh fixture's fence; operation data remain compiler output.
    if (target) batch.compId = target.id;
    batch.expectRevision = revision(target);
    return call("applyBatch", { batch: batch });
  }
  function handwritten(target, operations) {
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "composition_existing",
        summary: "Existing-ID composition check",
        compId: target ? target.id : null,
        expectRevision: revision(target),
        operations: operations
      }
    });
  }
  function pairs(raw, key, numericKeys) {
    var match = new RegExp('"' + key + '":\\{([^}]*)\\}').exec(raw),
      result = {},
      pattern = numericKeys ? /"([0-9]+)":([0-9]+)/g : /"([A-Za-z][A-Za-z0-9_-]*)":([0-9]+)/g,
      found;
    require(match, "Missing " + key + ": " + raw.substr(0, 300));
    while ((found = pattern.exec(match[1])) !== null) result[found[1]] = Number(found[2]);
    return result;
  }
  function count(map) {
    var n = 0,
      key;
    for (key in map) if (Object.prototype.hasOwnProperty.call(map, key)) n += 1;
    return n;
  }
  // Precomposed comps inherit the scratch comp comment, then get our marker.
  function remember(map, task, inherited) {
    var key,
      marker = "AEMotionAgent:v1 task=" + task;
    if (inherited) marker = inherited + "\n" + marker;
    for (key in map)
      if (Object.prototype.hasOwnProperty.call(map, key))
        owned[owned.length] = { id: map[key], marker: marker };
  }
  function list(raw, key) {
    var match = new RegExp('"' + key + '":\\[([0-9,]*)\\]').exec(raw),
      values = [],
      parts,
      k;
    require(match, "Missing " + key);
    parts = match[1].length ? match[1].split(",") : [];
    for (k = 0; k < parts.length; k += 1) values[values.length] = Number(parts[k]);
    return values;
  }
  // Created null/solid sources and folders are removed after the comps using them.
  function rememberResources(raw, map, task) {
    var created = list(raw, "createdItemIds"),
      k,
      key,
      isComp;
    for (k = 0; k < created.length; k += 1) {
      isComp = false;
      for (key in map)
        if (Object.prototype.hasOwnProperty.call(map, key) && map[key] === created[k])
          isComp = true;
      if (!isComp)
        resources[resources.length] = { id: created[k], marker: "AEMotionAgent:v1 task=" + task };
    }
  }
  function removeResource(record) {
    var target = item(record.id);
    require(target && target.comment === record.marker, "Created resource changed; retained " +
      record.id);
    if (target instanceof FootageItem)
      require(target.usedIn.length === 0, "Created source still used; retained");
    else
      require(target instanceof FolderItem &&
        target.numItems === 0, "Created folder not empty; retained");
    target.remove();
  }
  function writeFixture(run) {
    app.beginUndoGroup("Motion MCP composition fixture");
    try {
      return run();
    } finally {
      app.endUndoGroup();
    }
  }
  function fixture(label) {
    return writeFixture(function () {
      var comp = app.project.items.addComp(
          "Motion MCP composition " + label + " " + nonce,
          1920,
          1080,
          1,
          4,
          30000 / 1001
        ),
        sentinel;
      scratch[scratch.length] = comp;
      settings["$" + comp.id] = { fps: comp.frameRate, duration: comp.duration };
      comp.comment = owner;
      sentinel = comp.layers.addShape();
      sentinel.name = "Scratch sentinel";
      sentinel.comment = "Scratch user comment";
      sentinel.selected = true;
      return { comp: comp, sentinel: sentinel };
    });
  }
  function sentinelPreserved(comp, sentinel) {
    return (
      comp.selectedLayers.length === 1 &&
      comp.selectedLayers[0].id === sentinel.id &&
      sentinel.comment === "Scratch user comment" &&
      sentinel.name === "Scratch sentinel"
    );
  }
  function sameSettings(a, b) {
    return (
      a.width === b.width &&
      a.height === b.height &&
      near(a.pixelAspect, b.pixelAspect, 0.0001) &&
      near(a.frameRate, b.frameRate, 0.001) &&
      near(a.duration, b.duration, 0.0001)
    );
  }
  function removeScratch(comp) {
    var expected = settings["$" + comp.id],
      k;
    require(comp.comment === owner &&
      expected &&
      near(comp.frameRate, expected.fps) &&
      near(comp.duration, expected.duration) &&
      comp.usedIn.length === 0, "Scratch identity/settings/use changed; retained");
    for (k = 1; k <= app.project.renderQueue.numItems; k += 1)
      require(app.project.renderQueue.item(k).comp.id !==
        comp.id, "Scratch comp is queued; retained");
    comp.remove();
  }
  function removeOwned(record) {
    var target = item(record.id),
      k;
    require(target instanceof CompItem &&
      target.comment === record.marker &&
      target.usedIn.length === 0, "Created comp ownership/use changed; retained " + record.id);
    for (k = 1; k <= app.project.renderQueue.numItems; k += 1)
      require(app.project.renderQueue.item(k).comp.id !==
        target.id, "Created comp queued; retained");
    target.remove();
  }
  function compOp(ref, extra) {
    var op = {
        op: "createComp",
        ref: ref,
        name: ref,
        size: [640, 360],
        frameRate: 30,
        durationFrames: 30,
        pixelAspect: 1,
        background: [0, 0, 0]
      },
      key;
    for (key in extra) if (Object.prototype.hasOwnProperty.call(extra, key)) op[key] = extra[key];
    return op;
  }
  try {
    require(runner &&
      runner.unattended &&
      app.project &&
      /^2[67]\./.test(app.version), "Guarded existing AE 2026 or 2027 required");
    require(fixtures.length === 6, "Generate six trusted composition fixtures first");
    require(app.project.numItems <= 10000, "Bounded harness inventory");
    require(typeof TrackMatteType !== "undefined", "Native track matte API required");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    activeBefore = app.project.activeItem ? app.project.activeItem.id : null;
    for (i = 1; i <= app.project.numItems; i += 1) {
      var originalItem = app.project.item(i);
      original["$" + originalItem.id] = {
        comment: originalItem.comment,
        parentId: originalItem.parentFolder.id
      };
    }
    lines[lines.length] =
      "Project items before project-scoped fixtures: " +
      app.project.numItems +
      " (empty-project creation when 0)";
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    // Project-scoped fixtures run first, before any scratch item exists.
    for (i = 0; i < fixtures.length; i += 1) {
      entry = fixtures[i];
      if (entry.batch.compId !== null) continue;
      batch = entry.batch;
      if (entry.name === "compPartial")
        $.evalFile(new File(root + "/.local/stage-2/CompositionFaultHost.jsx"));
      var itemsBefore = app.project.numItems;
      raw = apply(null, batch);
      comps = pairs(raw, "createdCompRefs", false);
      remember(comps, batch.taskId);
      if (entry.name === "compPartial") {
        $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
        check(
          raw.indexOf('"status":"partial"') >= 0 &&
            raw.indexOf('"operationIndex":2') >= 0 &&
            raw.indexOf('"completedOperations":2') >= 0 &&
            count(comps) === 2 &&
            app.project.numItems === itemsBefore + 2,
          "Indexed project partial keeps exactly the completed comps"
        );
        continue;
      }
      require(raw.indexOf('"status":"ok"') >= 0, entry.name + " apply failed: " + raw);
      check(
        raw.indexOf('"compId":null') >= 0 && raw.indexOf('"createdLayerIds":[]') >= 0,
        entry.name + " project-scoped result"
      );
      for (j = 0; j < batch.operations.length; j += 1) {
        var op = batch.operations[j],
          created = item(comps[op.ref]);
        require(created instanceof CompItem, "Created comp identity " + op.ref);
        check(
          created.name === op.name && created.comment === "AEMotionAgent:v1 task=" + batch.taskId,
          op.ref + " name/ownership"
        );
        check(created.width === op.size[0] && created.height === op.size[1], op.ref + " size");
        check(near(created.pixelAspect, op.pixelAspect, 0.0001), op.ref + " pixel aspect");
        check(near(created.frameRate, op.frameRate, 0.001), op.ref + " frame rate");
        check(
          Math.round(created.duration / created.frameDuration) === op.durationFrames,
          op.ref + " exact frame count"
        );
        check(
          near(created.bgColor[0], op.background[0], 0.002) &&
            near(created.bgColor[1], op.background[1], 0.002) &&
            near(created.bgColor[2], op.background[2], 0.002),
          op.ref + " background"
        );
        check(
          created.numLayers === 0 && created.parentFolder.id === app.project.rootFolder.id,
          op.ref + " empty comp in the root folder"
        );
      }
      check(
        (app.project.activeItem ? app.project.activeItem.id : null) === activeBefore,
        entry.name + " active item unchanged"
      );
    }
    // Project-scoped refusals change nothing.
    var projectRefusals = [
      [[compOp("bad", { size: [3, 100] })], "INVALID_VALUE"],
      [[compOp("bad", { size: [100, 30001] })], "INVALID_VALUE"],
      [[compOp("bad", { frameRate: 1000 })], "INVALID_VALUE"],
      [[compOp("bad", { durationFrames: 0 })], "INVALID_VALUE"],
      [[compOp("bad", { durationFrames: 3601 })], "LIMIT_EXCEEDED"],
      [[compOp("bad", { pixelAspect: 101 })], "INVALID_VALUE"],
      [[compOp("bad", { background: [2, 0, 0] })], "INVALID_VALUE"],
      [[compOp("bad", { folder: "Renders" })], "VALIDATION_FAILED"],
      [[{ op: "createNull", ref: "n", name: "n", position: [0, 0] }], "VALIDATION_FAILED"]
    ];
    for (i = 0; i < projectRefusals.length; i += 1) {
      var projectBefore = revision(null),
        countBefore = app.project.numItems;
      raw = handwritten(null, [compOp("earlier", {}), projectRefusals[i][0][0]]);
      check(
        raw.indexOf('"code":"' + projectRefusals[i][1] + '"') >= 0 &&
          raw.indexOf('"operationIndex":1') >= 0 &&
          raw.indexOf('"partialChanges":false') >= 0 &&
          app.project.numItems === countBefore &&
          revision(null) === projectBefore,
        "Project refusal is pre-mutation " + i + ": " + raw.substr(0, 160)
      );
    }
    var staleProject = revision(null);
    raw = handwritten(null, [compOp("fresh", {})]);
    remember(pairs(raw, "createdCompRefs", false), "composition_existing");
    var countStale = app.project.numItems;
    raw = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "composition_stale",
        summary: "Stale project",
        compId: null,
        expectRevision: staleProject,
        operations: [compOp("stale", {})]
      }
    });
    check(
      raw.indexOf('"code":"STALE_STATE"') >= 0 && app.project.numItems === countStale,
      "Stale project revision refuses creation"
    );
    // Comp-scoped precompose fixtures in marked scratch comps.
    for (i = 0; i < fixtures.length; i += 1) {
      entry = fixtures[i];
      if (entry.batch.compId === null) continue;
      var context = fixture(entry.name);
      comp = context.comp;
      sentinel = context.sentinel;
      batch = entry.batch;
      if (entry.name === "precomposePartial")
        $.evalFile(new File(root + "/.local/stage-2/CompositionFaultHost.jsx"));
      raw = apply(comp, batch);
      refs = pairs(raw, "createdRefs", false);
      comps = pairs(raw, "createdCompRefs", false);
      moved = pairs(raw, "movedLayerIds", true);
      remember(comps, batch.taskId, owner);
      rememberResources(raw, comps, batch.taskId);
      if (entry.name === "precomposePartial") {
        $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
        var solo = app.project.layerByID(refs.solo);
        check(
          raw.indexOf('"status":"partial"') >= 0 &&
            raw.indexOf('"operationIndex":2') >= 0 &&
            raw.indexOf('"completedOperations":2') >= 0 &&
            count(moved) === 1 &&
            solo &&
            solo.source.id === comps.solo &&
            near(solo.property("ADBE Transform Group").property("ADBE Rotate Z").value, 0),
          "Indexed precompose partial keeps actual moved/created identities"
        );
      } else {
        require(raw.indexOf('"status":"ok"') >= 0, entry.name + " apply failed: " + raw);
        for (var key in moved)
          if (Object.prototype.hasOwnProperty.call(moved, key))
            check(
              app.project.layerByID(Number(key)) === null &&
                app.project.layerByID(moved[key]) !== null,
              entry.name + " moved ID " + key + " replaced"
            );
      }
      if (entry.name === "precomposeMotion") {
        var group = app.project.layerByID(refs.group),
          nested = item(comps.group);
        check(
          group.index === 1 &&
            group.source.id === nested.id &&
            group.comment === "AEMotionAgent:v1 task=" + batch.taskId,
          "Owned precomp layer ordered first"
        );
        check(
          nested.comment === owner + "\nAEMotionAgent:v1 task=" + batch.taskId,
          "Nested comp keeps the inherited comment and replaces ownership"
        );
        check(
          sameSettings(nested, comp) && nested.parentFolder.id === comp.parentFolder.id,
          "Nested comp settings/folder follow the original comp"
        );
        check(
          nested.numLayers === 2 &&
            nested.layer(1).id === moved[refs.title] &&
            nested.layer(1).name === "title" &&
            nested.layer(2).id === moved[refs.card] &&
            nested.layer(2).name === "card",
          "Moved layers keep stack order with mapped IDs"
        );
        check(
          nested.layer(1).parent && nested.layer(1).parent.id === moved[refs.card],
          "Inner parenting preserved"
        );
        check(
          nested.layer(1).property("ADBE Transform Group").property("ADBE Position").numKeys === 2,
          "Moved keys preserved"
        );
        check(
          group.property("ADBE Transform Group").property("ADBE Opacity").numKeys === 2,
          "Precomp layer animated in the same plan"
        );
        check(
          near(
            group.property("ADBE Transform Group").property("ADBE Anchor Point").value[0],
            960
          ) &&
            near(group.property("ADBE Transform Group").property("ADBE Position").value[1], 540) &&
            near(group.inPoint, 0) &&
            near(group.outPoint, comp.duration),
          "Precomp layer centered and spanning the comp"
        );
      }
      if (entry.name === "precomposeNested") {
        var outer = item(comps.outer),
          inner = item(comps.inner),
          outerLayer = app.project.layerByID(refs.outer);
        check(
          outerLayer.index === 1 && outerLayer.name === "Outer group" && comp.numLayers === 2,
          "Nested result replaces all moved layers"
        );
        check(
          outer.numLayers === 2 &&
            outer.layer(1).source &&
            outer.layer(1).source.id === inner.id &&
            outer.layer(1).id === moved[refs.inner],
          "Inner precomp layer moved with a mapped ID"
        );
        check(
          inner.numLayers === 2 &&
            inner.layer(2).parent &&
            inner.layer(2).parent.id === inner.layer(1).id,
          "Innermost parenting preserved"
        );
        check(count(moved) === 4, "Four moved identities across two precomposes");
      }
      check(sentinelPreserved(comp, sentinel), entry.name + " scratch artwork/selection preserved");
    }
    // Existing-ID user artwork in a scratch comp.
    var existing = fixture("existing");
    comp = existing.comp;
    sentinel = existing.sentinel;
    var users = writeFixture(function () {
      var made = {},
        names = ["Parent", "Child", "Lone", "Matte", "Matted", "Locked", "Depth"],
        k,
        layer;
      for (k = 0; k < names.length; k += 1) {
        layer = comp.layers.addShape();
        layer.name = names[k];
        layer.comment = names[k] + " comment";
        made[names[k]] = layer;
      }
      made.Child.setParentWithJump(made.Parent);
      made.Parent.property("ADBE Transform Group")
        .property("ADBE Position")
        .setValueAtTime(0, [10, 10]);
      made.Parent.property("ADBE Transform Group")
        .property("ADBE Position")
        .setValueAtTime(1, [90, 90]);
      made.Matted.setTrackMatte(made.Matte, TrackMatteType.ALPHA);
      made.Depth.threeDLayer = true;
      for (k = 1; k <= comp.numLayers; k += 1) comp.layer(k).selected = false;
      sentinel.selected = true;
      made.Locked.locked = true;
      return made;
    });
    check(
      users.Matted.hasTrackMatte && users.Matte.isTrackMatte,
      "Prepared native track matte link"
    );
    var refusals = [
      [[{ id: users.Child.id }], "UNSUPPORTED"],
      [[{ id: users.Parent.id }], "UNSUPPORTED"],
      [[{ id: users.Matted.id }], "UNSUPPORTED"],
      [[{ id: users.Matte.id }], "UNSUPPORTED"],
      [[{ id: users.Locked.id }], "LAYER_LOCKED"],
      [[{ id: 2147483646 }], "LAYER_NOT_FOUND"],
      [[{ id: users.Lone.id }, { id: users.Lone.id }], "INVALID_VALUE"]
    ];
    for (i = 0; i < refusals.length; i += 1) {
      var before = revision(comp),
        layersBefore = comp.numLayers;
      raw = handwritten(comp, [
        { op: "rename", layer: { id: users.Lone.id }, name: "Must not rename" },
        { op: "precompose", layers: refusals[i][0], ref: "g", name: "g" }
      ]);
      check(
        raw.indexOf('"code":"' + refusals[i][1] + '"') >= 0 &&
          raw.indexOf('"operationIndex":1') >= 0 &&
          raw.indexOf('"partialChanges":false') >= 0 &&
          revision(comp) === before &&
          comp.numLayers === layersBefore &&
          users.Lone.name === "Lone",
        "Precompose refusal is pre-mutation " + i + ": " + raw.substr(0, 160)
      );
    }
    before = revision(comp);
    raw = handwritten(comp, [
      { op: "precompose", layers: [{ id: users.Lone.id }], ref: "g", name: "g" },
      { op: "rename", layer: { id: users.Lone.id }, name: "Moved" }
    ]);
    check(
      raw.indexOf('"code":"LAYER_NOT_FOUND"') >= 0 &&
        raw.indexOf('"operationIndex":1') >= 0 &&
        revision(comp) === before,
      "Moved target cannot be reused in the same plan"
    );
    var parentId = users.Parent.id,
      childId = users.Child.id,
      loneId = users.Lone.id;
    raw = handwritten(comp, [
      {
        op: "precompose",
        layers: [{ id: childId }, { id: parentId }],
        ref: "users",
        name: "User group"
      }
    ]);
    require(raw.indexOf('"status":"ok"') >= 0, "Existing precompose failed: " + raw);
    refs = pairs(raw, "createdRefs", false);
    comps = pairs(raw, "createdCompRefs", false);
    moved = pairs(raw, "movedLayerIds", true);
    remember(comps, "composition_existing", owner);
    var userComp = item(comps.users),
      newParent = app.project.layerByID(moved[parentId]),
      newChild = app.project.layerByID(moved[childId]);
    check(
      app.project.layerByID(parentId) === null &&
        app.project.layerByID(childId) === null &&
        newParent.containingComp.id === userComp.id &&
        newChild.parent.id === newParent.id,
      "Existing hierarchy moved together with new IDs"
    );
    check(
      newParent.comment === "Parent comment" &&
        newChild.comment === "Child comment" &&
        newParent.property("ADBE Transform Group").property("ADBE Position").numKeys === 2,
      "User comments and keys preserved"
    );
    check(
      raw.indexOf('"changedLayerIds":[') >= 0 &&
        raw.indexOf(String(parentId)) >= 0 &&
        app.project.layerByID(loneId).name === "Lone" &&
        users.Matted.hasTrackMatte,
      "Unmoved user artwork untouched"
    );
    check(sentinelPreserved(comp, sentinel), "Existing precompose restores scratch selection");
    // A comp batch can never create comps.
    raw = handwritten(comp, [compOp("inside", {})]);
    check(raw.indexOf('"code":"VALIDATION_FAILED"') >= 0, "Comp-scoped createComp refused");
  } catch (error) {
    failed += 1;
    lines[lines.length] = error.description || error.message || "Native composition failure";
  } finally {
    try {
      writeFixture(function () {
        var k;
        for (k = scratch.length - 1; k >= 0; k -= 1) removeScratch(scratch[k]);
        // Created comps in reverse creation order: outer precomps before inner ones.
        for (k = owned.length - 1; k >= 0; k -= 1) removeOwned(owned[k]);
        // Footage before folders.
        for (k = 0; k < resources.length; k += 1)
          if (item(resources[k].id) instanceof FootageItem) removeResource(resources[k]);
        for (k = 0; k < resources.length; k += 1)
          if (item(resources[k].id)) removeResource(resources[k]);
      });
    } catch (cleanupError) {
      failed += 1;
      lines[lines.length] =
        cleanupError.description || cleanupError.message || "Exact composition cleanup refused";
    }
    $.global.AEMotionAgent = priorHost;
  }
  if (typeof originalIds === "string") {
    check(
      ids() === originalIds && app.project.renderQueue.numItems === originalQueue,
      "Original project inventory/queue preserved"
    );
    check(
      (app.project.activeItem ? app.project.activeItem.id : null) === activeBefore,
      "Active item preserved"
    );
    for (i = 1; i <= app.project.numItems; i += 1) {
      var finalItem = app.project.item(i),
        expected = original["$" + finalItem.id];
      check(
        expected &&
          finalItem.comment === expected.comment &&
          finalItem.parentFolder.id === expected.parentId,
        "Original project item metadata preserved " + finalItem.id
      );
    }
  }
  var evidence = new File(
    new File($.fileName).parent.fullName + "/composition-native-readback.txt"
  );
  evidence.encoding = "UTF-8";
  if (evidence.open("w")) {
    evidence.write(lines.join("\n") + "\n");
    evidence.close();
  }
  runner.report(failed === 0, passed + " passed, " + failed + " failed; AE " + app.version, lines);
})();
