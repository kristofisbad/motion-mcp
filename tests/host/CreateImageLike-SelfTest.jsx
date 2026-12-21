// Trusted Node-compiled createImage like DATA (comp + cross-comp project); no AI code.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @CREATE_IMAGE_LIKE_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 create-image-like=" + nonce,
    pngBytes = [
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0,
      0, 0, 253, 212, 154, 115, 0, 0, 0, 20, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 192, 0,
      194, 12, 255, 255, 255, 103, 0, 0, 30, 239, 4, 252, 163, 200, 180, 247, 0, 0, 0, 0, 73, 69,
      78, 68, 174, 66, 96, 130
    ],
    scratch = [],
    createdItems = [],
    createdFolders = [],
    tempPng = null,
    originalIds,
    originalQueue,
    passed = 0,
    failed = 0,
    lines = [],
    i,
    compA,
    compB,
    sentinelA,
    sentinelB,
    parentLayer,
    matteLayer,
    targetSolid,
    threeDSolid,
    targetSolidB,
    batch,
    raw,
    refs,
    imgLayer,
    imgLayerB,
    posProp,
    tf,
    refused;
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
  function near(a, b) {
    return Math.abs(a - b) < 0.01;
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
      key,
      ch,
      code,
      hex;
    if (value === null) return "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") return String(value);
    if (typeof value === "string") {
      for (idx = 0; idx < value.length; idx += 1) {
        ch = value.charAt(idx);
        code = value.charCodeAt(idx);
        if (ch === '"' || ch === "\\") text += "\\" + ch;
        else if (code === 10) text += "\\n";
        else if (code === 13) text += "\\r";
        else if (code === 9) text += "\\t";
        else if (code < 32) {
          hex = code.toString(16);
          while (hex.length < 4) hex = "0" + hex;
          text += "\\u" + hex;
        } else text += ch;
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
  function clone(value) {
    var copy, idx, key;
    if (value === null || typeof value !== "object") return value;
    if (value instanceof Array) {
      copy = [];
      for (idx = 0; idx < value.length; idx += 1) copy[idx] = clone(value[idx]);
      return copy;
    }
    copy = {};
    for (key in value)
      if (Object.prototype.hasOwnProperty.call(value, key)) copy[key] = clone(value[key]);
    return copy;
  }
  function call(method, params) {
    return $.global.AEMotionAgent.execute(
      encode({
        schemaVersion: 1,
        requestId: "r_" + nonce + "_" + Math.floor(Math.random() * 1000000),
        method: method,
        params: params
      })
    );
  }
  function readString(json, key) {
    var m = new RegExp('"' + key + '":"([^"]+)"').exec(json);
    return m ? m[1] : "";
  }
  function readNumber(json, key) {
    var m = new RegExp('"' + key + '":(-?[0-9]+(?:\\.[0-9]+)?)').exec(json);
    return m ? Number(m[1]) : NaN;
  }
  function readRef(json, refName) {
    var m = new RegExp('"createdRefs":\\{[^}]*"' + refName + '":([0-9]+)').exec(json);
    return m ? Number(m[1]) : 0;
  }
  function readIdArray(json, key) {
    var m = new RegExp('"' + key + '":\\[([0-9,]*)\\]').exec(json),
      parts,
      out = [],
      idx;
    if (!m || !m[1]) return out;
    parts = m[1].split(",");
    for (idx = 0; idx < parts.length; idx += 1) out[out.length] = Number(parts[idx]);
    return out;
  }
  function recordCreated(json) {
    var items = readIdArray(json, "createdItemIds"),
      folders = readIdArray(json, "createdFolderIds"),
      idx;
    for (idx = 0; idx < items.length; idx += 1) createdItems[createdItems.length] = items[idx];
    for (idx = 0; idx < folders.length; idx += 1)
      createdFolders[createdFolders.length] = folders[idx];
  }
  function selectOnly(comp, target) {
    var idx;
    for (idx = 1; idx <= comp.numLayers; idx += 1) comp.layer(idx).selected = false;
    target.selected = true;
  }
  function selectedIds(comp) {
    var out = [],
      idx;
    for (idx = 0; idx < comp.selectedLayers.length; idx += 1)
      out[out.length] = comp.selectedLayers[idx].id;
    return out.join(",");
  }
  function writeTestPng() {
    var file = new File(Folder.temp.fsName + "\\motion-mcp-like-" + nonce + ".png"),
      str = "",
      idx;
    for (idx = 0; idx < pngBytes.length; idx += 1) str += String.fromCharCode(pngBytes[idx]);
    file.encoding = "BINARY";
    require(file.open("w"), "open temp PNG");
    file.write(str);
    file.close();
    return file;
  }
  function addRectShape(comp, name, pos) {
    var layer = comp.layers.addShape(),
      grp,
      contents,
      rect,
      fill;
    layer.name = name;
    grp = layer.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    contents = grp.property("ADBE Vectors Group");
    rect = contents.addProperty("ADBE Vector Shape - Rect");
    rect.property("ADBE Vector Rect Size").setValue([200, 200]);
    contents = layer.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group");
    fill = contents.addProperty("ADBE Vector Graphic - Fill");
    fill.property("ADBE Vector Fill Color").setValue([1, 1, 1]);
    layer.property("ADBE Transform Group").property("ADBE Position").setValue(pos);
    return layer;
  }
  function findFixture(name) {
    var idx;
    for (idx = 0; idx < fixtures.length; idx += 1)
      if (fixtures[idx].name === name) return clone(fixtures[idx].batch);
    throw new Error("Missing fixture " + name);
  }
  try {
    require(runner && typeof runner.report === "function", "Missing AE_SELFTEST runner");
    require(app.version.indexOf("26.") === 0 ||
      app.version.indexOf("27.") === 0, "Expected AE 2026 or 2027, got " + app.version);
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    require($.global.AEMotionAgent &&
      typeof $.global.AEMotionAgent.execute === "function", "Host did not load");
    tempPng = writeTestPng();
    require(tempPng.exists && tempPng.length === pngBytes.length, "Temp PNG written");

    app.beginUndoGroup("Motion MCP Test Setup");
    try {
      compA = app.project.items.addComp("CreateImageLike A " + nonce, 1920, 1080, 1, 3, 30);
      compA.comment = owner;
      scratch[scratch.length] = compA;
      sentinelA = addRectShape(compA, "SentinelA", [100, 100]);
      parentLayer = addRectShape(compA, "ParentShape", [200, 150]);
      matteLayer = addRectShape(compA, "MatteShape", [960, 540]);
      targetSolid = compA.layers.addSolid([0.2, 0.4, 0.7], "TargetSolid", 400, 300, 1, 3);
      createdItems[createdItems.length] = targetSolid.source.id;
      if (
        targetSolid.source.parentFolder &&
        targetSolid.source.parentFolder !== app.project.rootFolder &&
        // A solids folder that existed before this run is not ours to remove.
        ("," + originalIds + ",").indexOf("," + targetSolid.source.parentFolder.id + ",") < 0
      )
        createdFolders[createdFolders.length] = targetSolid.source.parentFolder.id;
      targetSolid.startTime = 5 / 30;
      targetSolid.inPoint = 10 / 30;
      targetSolid.outPoint = 50 / 30;
      targetSolid.parent = parentLayer;
      targetSolid.blendingMode = BlendingMode.MULTIPLY;
      targetSolid.setTrackMatte(matteLayer, TrackMatteType.ALPHA);
      tf = targetSolid.property("ADBE Transform Group");
      tf.property("ADBE Scale").setValue([75, 85]);
      tf.property("ADBE Rotate Z").setValue(18);
      tf.property("ADBE Opacity").setValue(80);
      posProp = tf.property("ADBE Position");
      posProp.setValueAtTime(10 / 30, [320, 240]);
      posProp.setValueAtTime(30 / 30, [520, 360]);
      posProp.setTemporalEaseAtKey(1, [new KeyframeEase(0, 33)], [new KeyframeEase(0, 60)]);
      posProp.setTemporalEaseAtKey(2, [new KeyframeEase(0, 60)], [new KeyframeEase(0, 33)]);
      threeDSolid = compA.layers.addSolid([0.5, 0.2, 0.2], "ThreeDSolid", 200, 200, 1, 3);
      threeDSolid.threeDLayer = true;
      threeDSolid
        .property("ADBE Transform Group")
        .property("ADBE Position")
        .setValue([200, 150, -250]);
      threeDSolid.property("ADBE Transform Group").property("ADBE Rotate Y").setValue(25);
      threeDSolid
        .property("ADBE Transform Group")
        .property("ADBE Orientation")
        .setValue([5, 10, 15]);
      createdItems[createdItems.length] = threeDSolid.source.id;

      compB = app.project.items.addComp("CreateImageLike B " + nonce, 1280, 720, 1, 2, 30);
      compB.comment = owner;
      scratch[scratch.length] = compB;
      sentinelB = addRectShape(compB, "SentinelB", [80, 80]);
      targetSolidB = compB.layers.addSolid([0.1, 0.6, 0.4], "TargetSolidB", 300, 200, 1, 2);
      createdItems[createdItems.length] = targetSolidB.source.id;
      targetSolidB.startTime = 2 / 30;
      targetSolidB.inPoint = 4 / 30;
      targetSolidB.outPoint = 40 / 30;
      targetSolidB.blendingMode = BlendingMode.SCREEN;
      targetSolidB.property("ADBE Transform Group").property("ADBE Position").setValue([640, 360]);
      targetSolidB.property("ADBE Transform Group").property("ADBE Scale").setValue([120, 120]);
    } finally {
      app.endUndoGroup();
    }

    // 1. Comp-targeted createImage like (static + keyed transform, parent, matte, blend, timing)
    selectOnly(compA, sentinelA);
    raw = call("inspectComp", { compId: compA.id });
    require(readString(raw, "status") === "ok", "inspectComp A");
    batch = findFixture("compLike");
    batch.compId = compA.id;
    batch.expectRevision = readString(raw, "revision");
    batch.operations[0].file = tempPng.fsName;
    batch.operations[0].like = { id: targetSolid.id };
    raw = call("applyBatch", { batch: batch });
    recordCreated(raw);
    check(readString(raw, "status") === "ok", "comp createImage like ok: " + raw);
    refs = readRef(raw, "depthA");
    check(refs > 0, "comp createImage like returned ref id");
    imgLayer = app.project.layerByID(refs);
    check(!!imgLayer, "created image layer exists");
    if (imgLayer) {
      check(imgLayer.index === targetSolid.index - 1, "placed directly above like");
      check(imgLayer.parent === parentLayer, "copied parent");
      check(imgLayer.blendingMode === BlendingMode.MULTIPLY, "copied blend mode");
      check(
        imgLayer.hasTrackMatte &&
          imgLayer.trackMatteLayer === matteLayer &&
          imgLayer.trackMatteType === TrackMatteType.ALPHA,
        "copied track matte"
      );
      check(near(imgLayer.startTime, targetSolid.startTime), "copied startTime");
      check(near(imgLayer.inPoint, targetSolid.inPoint), "copied inPoint");
      check(near(imgLayer.outPoint, targetSolid.outPoint), "copied outPoint");
      tf = imgLayer.property("ADBE Transform Group");
      check(near(tf.property("ADBE Scale").value[0], 75), "copied scale X");
      check(near(tf.property("ADBE Scale").value[1], 85), "copied scale Y");
      check(near(tf.property("ADBE Rotate Z").value, 18), "copied rotation");
      check(near(tf.property("ADBE Opacity").value, 80), "copied opacity");
      posProp = tf.property("ADBE Position");
      check(posProp.numKeys === 2, "copied 2 position keys");
      if (posProp.numKeys === 2) {
        check(near(posProp.keyTime(1), 10 / 30), "key 1 time");
        check(near(posProp.keyTime(2), 30 / 30), "key 2 time");
        check(near(posProp.keyValue(1)[0], 320), "key 1 X");
        check(near(posProp.keyValue(2)[0], 520), "key 2 X");
        check(near(posProp.keyOutTemporalEase(1)[0].influence, 60), "key 1 out influence");
        check(near(posProp.keyInTemporalEase(2)[0].influence, 60), "key 2 in influence");
      }
      check(raw.indexOf('"createdImages":[') >= 0, "reported createdImages");
    }
    check(selectedIds(compA) === String(sentinelA.id), "selection restored in comp A");

    // 2. Comp-targeted createImage like on a 3D layer keeps the 3D switch, Z and rotations
    raw = call("inspectComp", { compId: compA.id });
    batch = findFixture("compLike");
    batch.compId = compA.id;
    batch.expectRevision = readString(raw, "revision");
    batch.operations[0].file = tempPng.fsName;
    batch.operations[0].like = { id: threeDSolid.id };
    raw = call("applyBatch", { batch: batch });
    recordCreated(raw);
    check(readString(raw, "status") === "ok", "3D like applied: " + raw);
    imgLayer = app.project.layerByID(readRef(raw, "depthA"));
    check(
      !!imgLayer &&
        imgLayer.threeDLayer === true &&
        imgLayer.property("ADBE Transform Group").property("ADBE Position").value.join(",") ===
          "200,150,-250" &&
        near(imgLayer.property("ADBE Transform Group").property("ADBE Rotate Y").value, 25) &&
        near(imgLayer.property("ADBE Transform Group").property("ADBE Orientation").value[2], 15),
      "3D like copied Z and rotations"
    );

    // 3. Project-targeted createImage like: {compId, id} across comp B
    selectOnly(compB, sentinelB);
    raw = call("inspectProject", {});
    require(readString(raw, "status") === "ok", "inspectProject");
    batch = findFixture("projectLike");
    batch.expectRevision = readString(raw, "revision");
    batch.operations[0].file = tempPng.fsName;
    batch.operations[0].like = { compId: compB.id, id: targetSolidB.id };
    raw = call("applyBatch", { batch: batch });
    recordCreated(raw);
    check(readString(raw, "status") === "ok", "project createImage like ok: " + raw);
    refs = readRef(raw, "depthB");
    imgLayerB = app.project.layerByID(refs);
    check(!!imgLayerB && imgLayerB.containingComp.id === compB.id, "project image in comp B");
    if (imgLayerB) {
      check(imgLayerB.index === targetSolidB.index - 1, "project image directly above like");
      check(imgLayerB.blendingMode === BlendingMode.SCREEN, "project image blend mode");
      check(near(imgLayerB.startTime, targetSolidB.startTime), "project image startTime");
      check(
        near(imgLayerB.property("ADBE Transform Group").property("ADBE Scale").value[0], 120),
        "project image scale"
      );
    }
    check(selectedIds(compB) === String(sentinelB.id), "selection restored in comp B");
  } catch (error) {
    failed += 1;
    lines[lines.length] = "Exception: " + String(error);
  } finally {
    try {
      app.beginUndoGroup("Motion MCP Test Cleanup");
      try {
        for (i = scratch.length - 1; i >= 0; i -= 1) {
          if (scratch[i] && scratch[i].comment === owner) scratch[i].remove();
        }
        for (i = app.project.numItems; i >= 1; i -= 1) {
          var it = app.project.item(i),
            j,
            matched = false;
          for (j = 0; j < createdItems.length; j += 1)
            if (it.id === createdItems[j]) {
              matched = true;
              break;
            }
          if (matched && it instanceof FootageItem && it.usedIn.length === 0) it.remove();
        }
        for (i = app.project.numItems; i >= 1; i -= 1) {
          var fl = app.project.item(i),
            k,
            matchedF = false;
          for (k = 0; k < createdFolders.length; k += 1)
            if (fl.id === createdFolders[k]) {
              matchedF = true;
              break;
            }
          if (matchedF && fl instanceof FolderItem && fl.numItems === 0) fl.remove();
        }
      } finally {
        app.endUndoGroup();
      }
      if (tempPng && tempPng.exists) tempPng.remove();
    } catch (cleanErr) {
      failed += 1;
      lines[lines.length] = "Cleanup error: " + String(cleanErr);
    }
    $.global.AEMotionAgent = priorHost;
    check(ids() === originalIds, "exact project items restored");
    check(app.project.renderQueue.numItems === originalQueue, "render queue unchanged");
    if (runner && typeof runner.report === "function")
      runner.report(
        failed === 0 && passed > 0,
        passed + " passed, " + failed + " failed; AE " + app.version,
        lines
      );
  }
})();
