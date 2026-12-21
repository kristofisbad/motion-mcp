// Trusted Node-compiled layer-info DATA plus existing-ID checks; no AI code.
// Covers setGuideLayer (one undo group, inspect before/after), footage source
// fields (solid and comp sources), and Gradient Wipe with {"self": true}.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @BATCH_A_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 batchA=" + nonce,
    scratch = [],
    sources = [],
    folders = [],
    originalIds,
    originalQueue,
    passed = 0,
    failed = 0,
    lines = [],
    i,
    comp,
    nestedComp,
    sentinel,
    solidLayer,
    precompLayer,
    raw,
    sourceMatch,
    sourceId,
    sourceItem,
    solidFolder,
    inspected,
    effect;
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
      idx;
    for (idx = 1; idx <= app.project.numItems; idx += 1)
      values[values.length] = app.project.item(idx).id;
    return values.join(",");
  }
  function encode(value) {
    var values = [],
      text = "",
      idx,
      code,
      hex,
      key;
    if (value === null) return "null";
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (typeof value === "string") {
      for (idx = 0; idx < value.length; idx += 1) {
        code = value.charCodeAt(idx);
        if (code < 32 || code > 126 || code === 34 || code === 92) {
          hex = code.toString(16);
          while (hex.length < 4) hex = "0" + hex;
          text += "\\u" + hex;
        } else text += value.charAt(idx);
      }
      return '"' + text + '"';
    }
    if (value instanceof Array) {
      for (idx = 0; idx < value.length; idx += 1) values[values.length] = encode(value[idx]);
      return "[" + values.join(",") + "]";
    }
    for (key in value)
      if (Object.prototype.hasOwnProperty.call(value, key))
        values[values.length] = encode(key) + ":" + encode(value[key]);
    return "{" + values.join(",") + "}";
  }
  function call(method, params) {
    return $.global.AEMotionAgent.execute(
      encode({ schemaVersion: 1, requestId: "batch_a_native", method: method, params: params })
    );
  }
  function revision(targetComp) {
    var out = call("inspectComp", { compId: targetComp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(out);
    require(out.indexOf('"status":"ok"') >= 0 && match, "Native inspect failed: " + out);
    return match[1];
  }
  function apply(targetComp, payload) {
    payload.compId = targetComp.id;
    payload.expectRevision = revision(targetComp);
    return call("applyBatch", { batch: payload });
  }
  try {
    require(app.project, "An open AE project is required.");
    require(parseInt(app.version, 10) >= 26 &&
      parseInt(app.version, 10) <= 27, "AE 2026 or 2027 is required.");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    app.beginSuppressDialogs();
    $.evalFile(root + "/dist/ae-panel/jsx/host.jsx");
    require($.global.AEMotionAgent, "Host failed to initialize.");

    comp = app.project.items.addComp("AEMotionAgent_LayerInfo_" + nonce, 1920, 1080, 1, 3, 30);
    comp.comment = owner;
    scratch[scratch.length] = comp;

    nestedComp = app.project.items.addComp(
      "AEMotionAgent_LayerInfo_Nested_" + nonce,
      640,
      360,
      1,
      3,
      30
    );
    nestedComp.comment = owner;
    scratch[scratch.length] = nestedComp;

    sentinel = comp.layers.addShape();
    sentinel.name = "Sentinel";
    sentinel.selected = true;

    precompLayer = comp.layers.add(nestedComp);
    precompLayer.name = "NestedPrecomp";
    precompLayer.selected = false;
    sentinel.selected = true;

    // 1. Compiled layer-info plan: createSolid, setGuideLayer(true), addEffect Gradient Wipe with {"self": true}.
    raw = apply(comp, fixtures[0].batch);
    check(raw.indexOf('"status":"ok"') >= 0, "LayerInfo create+guide+self batch ok: " + raw);
    var solidMatch = /"card":(\d+)/.exec(raw);
    require(solidMatch, "Created solid ref missing: " + raw);
    solidLayer = app.project.layerByID(parseInt(solidMatch[1], 10));
    require(solidLayer, "Created solid layer missing.");
    sourceMatch = /"createdSourceRefs":\{"card":(\d+)\}/.exec(raw);
    if (sourceMatch) {
      sourceId = parseInt(sourceMatch[1], 10);
      for (i = 1; i <= app.project.numItems; i += 1) {
        if (app.project.item(i).id === sourceId) {
          sourceItem = app.project.item(i);
          sources[sources.length] = sourceItem;
          if (
            sourceItem.parentFolder &&
            sourceItem.parentFolder !== app.project.rootFolder &&
            sourceItem.parentFolder.numItems === 1 &&
            // Only a folder this run created; never an owner's pre-existing one.
            ("," + originalIds + ",").indexOf("," + sourceItem.parentFolder.id + ",") < 0
          ) {
            solidFolder = sourceItem.parentFolder;
            folders[folders.length] = solidFolder;
          }
          break;
        }
      }
    }

    check(solidLayer.guideLayer === true, "setGuideLayer(true) enabled guideLayer");
    effect = solidLayer.property("ADBE Effect Parade").property(1);
    require(effect && effect.matchName === "ADBE Gradient Wipe", "Gradient Wipe added");
    check(
      effect.property("ADBE Gradient Wipe-0003").value === solidLayer.index,
      "Gradient Wipe Gradient Layer {self: true} points to own layer index"
    );

    // 2. Inspect comp & inspect layers report guide: true and footage source fields.
    inspected = call("inspectComp", { compId: comp.id });
    check(inspected.indexOf('"guide":true') >= 0, "inspectComp reports guide: true");
    check(inspected.indexOf('"kind":"solid"') >= 0, "inspectComp reports solid source kind");
    check(inspected.indexOf('"width":800') >= 0, "inspectComp reports solid source width");
    check(inspected.indexOf('"kind":"comp"') >= 0, "inspectComp reports comp source kind");
    check(
      inspected.indexOf('"compId":' + nestedComp.id) >= 0,
      "inspectComp reports comp source compId"
    );

    inspected = call("inspectLayers", {
      compId: comp.id,
      layerIds: [solidLayer.id, precompLayer.id]
    });
    check(inspected.indexOf('"guide":true') >= 0, "inspectLayers reports guide: true");
    check(inspected.indexOf('"kind":"solid"') >= 0, "inspectLayers reports solid source");
    check(inspected.indexOf('"kind":"comp"') >= 0, "inspectLayers reports comp source");

    // 3. Turn guideLayer off in one batch and verify guide is omitted from inspection.
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "batch_a_guide_off",
      summary: "Disable guide layer",
      compId: comp.id,
      expectRevision: "",
      operations: [{ op: "setGuideLayer", layer: { id: solidLayer.id }, guide: false }]
    });
    check(raw.indexOf('"status":"ok"') >= 0, "setGuideLayer(false) ok: " + raw);
    check(solidLayer.guideLayer === false, "setGuideLayer(false) cleared guideLayer");
    inspected = call("inspectLayers", { compId: comp.id, layerIds: [solidLayer.id] });
    check(inspected.indexOf('"guide":') < 0, "inspectLayers omits guide when false");

    // 4. Selection restored to sentinel only.
    check(
      comp.selectedLayers.length === 1 && comp.selectedLayers[0].id === sentinel.id,
      "Selection restored to sentinel"
    );

    // 5. A static mask path carries a geometry hash that follows its points
    // and disappears once the path is keyed (the shown-state change detector).
    var maskAtom = sentinel.property("ADBE Mask Parade").addProperty("ADBE Mask Atom"),
      maskShapeProp = maskAtom.property("ADBE Mask Shape"),
      maskShape = new Shape();
    maskShape.vertices = [
      [0, 0],
      [100, 0],
      [100, 100]
    ];
    maskShape.inTangents = [
      [0, 0],
      [0, 0],
      [0, 0]
    ];
    maskShape.outTangents = [
      [0, 0],
      [0, 0],
      [0, 0]
    ];
    maskShape.closed = true;
    maskShapeProp.setValue(maskShape);
    inspected = call("inspectLayers", { compId: comp.id, layerIds: [sentinel.id] });
    var hashMatch = /"hash":"([0-9a-f]{1,16})"/.exec(inspected),
      firstHash = hashMatch ? hashMatch[1] : "";
    check(
      hashMatch !== null,
      "static mask path carries a geometry hash: " + inspected.substr(0, 200)
    );
    inspected = call("inspectLayers", { compId: comp.id, layerIds: [sentinel.id] });
    hashMatch = /"hash":"([0-9a-f]{1,16})"/.exec(inspected);
    check(hashMatch !== null && hashMatch[1] === firstHash, "the hash is stable across reads");
    var movedShape = new Shape();
    movedShape.vertices = [
      [5, 0],
      [100, 0],
      [100, 100]
    ];
    movedShape.inTangents = [
      [0, 0],
      [0, 0],
      [0, 0]
    ];
    movedShape.outTangents = [
      [0, 0],
      [0, 0],
      [0, 0]
    ];
    movedShape.closed = true;
    maskShapeProp.setValue(movedShape);
    inspected = call("inspectLayers", { compId: comp.id, layerIds: [sentinel.id] });
    hashMatch = /"hash":"([0-9a-f]{1,16})"/.exec(inspected);
    check(hashMatch !== null && hashMatch[1] !== firstHash, "a moved vertex changes the hash");
    maskShapeProp.setValueAtTime(comp.frameDuration, movedShape);
    inspected = call("inspectLayers", { compId: comp.id, layerIds: [sentinel.id] });
    check(
      inspected.indexOf('"hash"') < 0 && inspected.indexOf('"keys":1') >= 0,
      "a keyed mask path carries no hash"
    );
  } catch (err) {
    failed += 1;
    lines[lines.length] = "Exception: " + (err && err.description ? err.description : String(err));
  } finally {
    $.global.AEMotionAgent = priorHost;
    for (i = scratch.length - 1; i >= 0; i -= 1) {
      try {
        if (scratch[i] && scratch[i].comment === owner) scratch[i].remove();
      } catch (cleanErr) {
        failed += 1;
        lines[lines.length] = "Cleanup failed: " + String(cleanErr);
      }
    }
    for (i = sources.length - 1; i >= 0; i -= 1) {
      try {
        if (sources[i]) sources[i].remove();
      } catch (srcErr) {
        failed += 1;
        lines[lines.length] = "Source cleanup failed: " + String(srcErr);
      }
    }
    for (i = folders.length - 1; i >= 0; i -= 1) {
      try {
        if (folders[i] && folders[i].numItems === 0) folders[i].remove();
      } catch (folderErr) {}
    }
    try {
      app.endSuppressDialogs(false);
    } catch (dialogErr) {}
    if (originalIds !== undefined) {
      check(ids() === originalIds, "Project items restored (" + originalIds + " -> " + ids() + ")");
      check(app.project.renderQueue.numItems === originalQueue, "Render queue unchanged");
    }
    if (runner)
      runner.report(
        failed === 0 && passed > 0,
        passed + " passed, " + failed + " failed; AE " + app.version,
        lines
      );
  }
})();
