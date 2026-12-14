// Trusted Node-compiled importFile, placeItem, replaceSource and replaceFootage DATA; no AI code.
// Stage 17 item 12 (D34): runtime temp fixtures (PNG, 3-frame PNG sequence, WAV, SVG),
// native readback, listItems metadata, every refusal and full cleanup.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @IMPORT_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 import=" + nonce,
    // Valid 2x2 RGB PNG (77 bytes).
    pngBytes = [
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0,
      0, 0, 253, 212, 154, 115, 0, 0, 0, 20, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 192, 0,
      194, 12, 255, 255, 255, 103, 0, 0, 30, 239, 4, 252, 163, 200, 180, 247, 0, 0, 0, 0, 73, 69,
      78, 68, 174, 66, 96, 130
    ],
    scratch = [],
    createdItems = [],
    createdFolders = [],
    tempFiles = [],
    originalIds,
    originalQueue,
    passed = 0,
    failed = 0,
    lines = [],
    i,
    compA,
    compParent,
    sentinelA,
    solidLayer,
    textLayer,
    shapeLayer,
    customFolder,
    pngA,
    pngB,
    seq1,
    seq2,
    seq3,
    wavFile,
    svgFile,
    batch,
    raw,
    beforeRev,
    stillId,
    audioId,
    seqId,
    vecId,
    stillLayerId,
    audioLayerId,
    swapLayerId,
    stillItem,
    audioItem,
    seqItem,
    stillLayer,
    audioLayer,
    swapLayer,
    listed,
    svgIo,
    svgSupported,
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
    return Math.abs(a - b) < 0.05;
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
        requestId: "imp_" + nonce + "_" + Math.floor(Math.random() * 1000000),
        method: method,
        params: params
      })
    );
  }
  function readString(json, key) {
    var m = new RegExp('"' + key + '":"([^"]+)"').exec(json);
    return m ? m[1] : "";
  }
  function readRefMap(json, field, refName) {
    var m = new RegExp('"' + field + '":\\{[^}]*"' + refName + '":([0-9]+)').exec(json);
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
  function findItem(id) {
    var idx;
    for (idx = 1; idx <= app.project.numItems; idx += 1)
      if (app.project.item(idx).id === id) return app.project.item(idx);
    return null;
  }
  function findFixture(name) {
    var idx;
    for (idx = 0; idx < fixtures.length; idx += 1)
      if (fixtures[idx].name === name) return clone(fixtures[idx].batch);
    throw new Error("Missing fixture " + name);
  }
  function projRevision() {
    var out = call("inspectProject", {});
    require(readString(out, "status") === "ok", "inspectProject failed: " + out);
    return readString(out, "revision");
  }
  function compRevision(targetComp) {
    var out = call("inspectComp", { compId: targetComp.id });
    require(readString(out, "status") === "ok", "inspectComp failed: " + out);
    return readString(out, "revision");
  }
  function writeBinaryFile(filePath, bytes) {
    var file = new File(filePath),
      str = "",
      idx;
    for (idx = 0; idx < bytes.length; idx += 1) str += String.fromCharCode(bytes[idx] & 255);
    file.encoding = "BINARY";
    require(file.open("w"), "open binary temp file: " + filePath);
    file.write(str);
    file.close();
    tempFiles[tempFiles.length] = file;
    return file;
  }
  function writeTextFile(filePath, text) {
    var file = new File(filePath);
    file.encoding = "UTF-8";
    require(file.open("w"), "open text temp file: " + filePath);
    file.write(text);
    file.close();
    tempFiles[tempFiles.length] = file;
    return file;
  }
  // Write a valid 8-bit mono 8000 Hz PCM WAV file with 0.5 s of silence (4000 samples).
  function writeTestWav(filePath) {
    var dataSize = 4000,
      riffSize = 36 + dataSize,
      bytes = [
        82,
        73,
        70,
        70, // "RIFF"
        riffSize & 255,
        (riffSize >> 8) & 255,
        (riffSize >> 16) & 255,
        (riffSize >> 24) & 255,
        87,
        65,
        86,
        69, // "WAVE"
        102,
        109,
        116,
        32, // "fmt "
        16,
        0,
        0,
        0, // PCM chunk size 16
        1,
        0, // AudioFormat = 1 (PCM)
        1,
        0, // NumChannels = 1
        64,
        31,
        0,
        0, // SampleRate = 8000 (0x1F40)
        64,
        31,
        0,
        0, // ByteRate = 8000
        1,
        0, // BlockAlign = 1
        8,
        0, // BitsPerSample = 8
        100,
        97,
        116,
        97, // "data"
        dataSize & 255,
        (dataSize >> 8) & 255,
        (dataSize >> 16) & 255,
        (dataSize >> 24) & 255
      ],
      idx;
    for (idx = 0; idx < dataSize; idx += 1) bytes[bytes.length] = 128;
    return writeBinaryFile(filePath, bytes);
  }
  function selectOnly(targetComp, targetLayer) {
    var idx;
    for (idx = 1; idx <= targetComp.numLayers; idx += 1) targetComp.layer(idx).selected = false;
    targetLayer.selected = true;
  }
  function selectedIds(targetComp) {
    var out = [],
      idx;
    for (idx = 0; idx < targetComp.selectedLayers.length; idx += 1)
      out[out.length] = targetComp.selectedLayers[idx].id;
    return out.join(",");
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

    // 0. Assert native ImportOptions / ImportAsType enums exist.
    check(typeof ImportOptions === "function", "ImportOptions constructor exists");
    check(
      typeof ImportAsType !== "undefined" && typeof ImportAsType.FOOTAGE !== "undefined",
      "ImportAsType.FOOTAGE exists"
    );
    check(
      typeof ImportAsType !== "undefined" && typeof ImportAsType.COMP !== "undefined",
      "ImportAsType.COMP exists"
    );
    check(
      typeof ImportAsType !== "undefined" &&
        typeof ImportAsType.COMP_CROPPED_LAYERS !== "undefined",
      "ImportAsType.COMP_CROPPED_LAYERS exists"
    );

    // Write runtime temp fixtures into Folder.temp.
    pngA = writeBinaryFile(Folder.temp.fsName + "\\motion-mcp-imp-" + nonce + "-a.png", pngBytes);
    pngB = writeBinaryFile(Folder.temp.fsName + "\\motion-mcp-imp-" + nonce + "-b.png", pngBytes);
    seq1 = writeBinaryFile(
      Folder.temp.fsName + "\\motion-mcp-imp-" + nonce + "-seq_001.png",
      pngBytes
    );
    seq2 = writeBinaryFile(
      Folder.temp.fsName + "\\motion-mcp-imp-" + nonce + "-seq_002.png",
      pngBytes
    );
    seq3 = writeBinaryFile(
      Folder.temp.fsName + "\\motion-mcp-imp-" + nonce + "-seq_003.png",
      pngBytes
    );
    wavFile = writeTestWav(Folder.temp.fsName + "\\motion-mcp-imp-" + nonce + ".wav");
    svgFile = writeTextFile(
      Folder.temp.fsName + "\\motion-mcp-imp-" + nonce + ".svg",
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#ff0000"/></svg>'
    );
    require(pngA.exists &&
      pngB.exists &&
      seq1.exists &&
      seq2.exists &&
      seq3.exists &&
      wavFile.exists &&
      svgFile.exists, "All temp fixtures written");

    app.beginUndoGroup("Motion MCP Import Test Setup");
    try {
      compA = app.project.items.addComp("ImportTest A " + nonce, 1280, 720, 1, 3, 30);
      compA.comment = owner;
      scratch[scratch.length] = compA;
      sentinelA = compA.layers.addText("Sentinel");
      sentinelA.name = "SentinelA";
      textLayer = compA.layers.addText("TextTarget");
      textLayer.name = "TextTarget";
      shapeLayer = compA.layers.addShape();
      shapeLayer.name = "ShapeTarget";
      solidLayer = compA.layers.addSolid([0.2, 0.3, 0.4], "SolidTarget", 200, 200, 1, 3);
      createdItems[createdItems.length] = solidLayer.source.id;
      if (
        solidLayer.source.parentFolder &&
        solidLayer.source.parentFolder !== app.project.rootFolder
      )
        createdFolders[createdFolders.length] = solidLayer.source.parentFolder.id;

      // Parent comp containing compA, for replaceSource cycle refusal test.
      compParent = app.project.items.addComp("ImportTest Parent " + nonce, 1280, 720, 1, 3, 30);
      compParent.comment = owner;
      scratch[scratch.length] = compParent;
      compParent.layers.add(compA);

      customFolder = app.project.items.addFolder("ImportCustom " + nonce);
      customFolder.comment = owner;
      createdFolders[createdFolders.length] = customFolder.id;
    } finally {
      app.endUndoGroup();
    }

    // 1. Project plan: import still PNG, audio WAV, 3-frame PNG sequence (24 fps)
    //    and place still + audio into compA in one plan step.
    selectOnly(compA, sentinelA);
    batch = findFixture("importAndPlace");
    batch.expectRevision = projRevision();
    batch.operations[0].file = pngA.fsName;
    batch.operations[1].file = wavFile.fsName;
    batch.operations[2].file = seq1.fsName;
    batch.operations[3].comp = { id: compA.id };
    batch.operations[4].comp = { id: compA.id };
    raw = call("applyBatch", { batch: batch });
    recordCreated(raw);
    check(readString(raw, "status") === "ok", "importAndPlace ok: " + raw);
    stillId = readRefMap(raw, "createdSourceRefs", "still");
    audioId = readRefMap(raw, "createdSourceRefs", "audio");
    seqId = readRefMap(raw, "createdSourceRefs", "seq");
    stillLayerId = readRefMap(raw, "createdRefs", "lStill");
    audioLayerId = readRefMap(raw, "createdRefs", "lAudio");
    check(stillId > 0 && audioId > 0 && seqId > 0, "imported 3 source IDs");
    check(stillLayerId > 0 && audioLayerId > 0, "placed 2 layer IDs");
    check(raw.indexOf('"importedItems":[') >= 0, "reported importedItems");

    stillItem = findItem(stillId);
    audioItem = findItem(audioId);
    seqItem = findItem(seqId);
    check(
      !!stillItem && stillItem instanceof FootageItem && stillItem.mainSource.isStill === true,
      "still PNG imported as still FootageItem"
    );
    if (stillItem) {
      check(stillItem.width === 2 && stillItem.height === 2, "still PNG dimensions 2x2");
      check(
        stillItem.parentFolder && stillItem.parentFolder.name === "Motion MCP Assets",
        "still PNG placed in Motion MCP Assets folder"
      );
      check(stillItem.comment.indexOf("AEMotionAgent:v1") >= 0, "still PNG carries owned marker");
    }
    check(
      !!audioItem &&
        audioItem instanceof FootageItem &&
        audioItem.hasVideo === false &&
        audioItem.hasAudio === true,
      "WAV imported as audio-only FootageItem"
    );
    check(
      !!seqItem &&
        seqItem instanceof FootageItem &&
        seqItem.mainSource.isStill === false &&
        near(seqItem.mainSource.conformFrameRate, 24) &&
        near(seqItem.frameRate, 24),
      "PNG sequence imported as non-still with conformFrameRate 24"
    );

    stillLayer = app.project.layerByID(stillLayerId);
    audioLayer = app.project.layerByID(audioLayerId);
    check(!!stillLayer && stillLayer.source.id === stillId, "placed still layer references still");
    if (stillLayer) {
      check(stillLayer.comment.indexOf("AEMotionAgent:v1") >= 0, "placed still layer owned");
      check(
        near(stillLayer.property("ADBE Transform Group").property("ADBE Position").value[0], 640),
        "placed still X=640"
      );
    }
    check(
      !!audioLayer &&
        audioLayer.source.id === audioId &&
        audioLayer.hasVideo === false &&
        audioLayer.hasAudio === true,
      "placed audio layer hasVideo=false, hasAudio=true"
    );
    if (audioLayer) {
      check(near(audioLayer.startTime, 5 / 30), "placed audio startFrame=5");
      check(audioLayer.comment.indexOf("AEMotionAgent:v1") >= 0, "placed audio layer owned");
    }
    check(
      selectedIds(compA) === String(sentinelA.id),
      "selection restored after project placeItem"
    );

    // 2. listItems reports footageKind, durationFrames, frameRate, hasVideo, hasAudio, width, height.
    listed = call("listItems", { type: "footage" });
    check(readString(listed, "status") === "ok", "listItems footage ok");
    check(listed.indexOf('"footageKind":"still"') >= 0, "listItems reports still footageKind");
    check(listed.indexOf('"footageKind":"audio"') >= 0, "listItems reports audio footageKind");
    check(
      listed.indexOf('"footageKind":"sequence"') >= 0,
      "listItems reports sequence footageKind"
    );
    check(listed.indexOf('"hasAudio":true') >= 0, "listItems reports hasAudio");

    // 3. SVG import: probe canImportAs first so builds without SVG import verify UNSUPPORTED refusal.
    svgIo = new ImportOptions(svgFile);
    svgSupported =
      typeof svgIo.canImportAs === "function" && svgIo.canImportAs(ImportAsType.FOOTAGE);
    batch = findFixture("importSvg");
    batch.expectRevision = projRevision();
    batch.operations[0].file = svgFile.fsName;
    batch.operations[0].folder = { id: customFolder.id };
    raw = call("applyBatch", { batch: batch });
    if (svgSupported) {
      recordCreated(raw);
      check(readString(raw, "status") === "ok", "SVG import ok when canImportAs true: " + raw);
      vecId = readRefMap(raw, "createdSourceRefs", "vec");
      check(
        vecId > 0 && findItem(vecId) && findItem(vecId).parentFolder.id === customFolder.id,
        "SVG landed in explicit custom folder"
      );
      listed = call("listItems", { type: "footage", folderId: customFolder.id });
      check(listed.indexOf('"footageKind":"vector"') >= 0, "listItems reports SVG as vector");
    } else {
      check(
        readString(raw, "code") === "UNSUPPORTED" && raw.indexOf('"partialChanges":false') >= 0,
        "SVG refused UNSUPPORTED cleanly on build without SVG import: " + raw
      );
    }

    // 4. Explicit skipped notes for formats without trivially writable runtime fixtures.
    lines[lines.length] = "SKIPPED video: no trivially writable video fixture in pure ExtendScript";
    lines[lines.length] =
      "SKIPPED psd/ai layered comp: no trivially writable layered PSD/AI fixture in pure ExtendScript";

    // 5. Comp-targeted placeItem + replaceSource (swap stillId -> seqId).
    selectOnly(compA, sentinelA);
    batch = findFixture("placeAndSwap");
    batch.compId = compA.id;
    batch.expectRevision = compRevision(compA);
    batch.operations[0].item = { id: stillId };
    batch.operations[1].item = { id: seqId };
    raw = call("applyBatch", { batch: batch });
    check(readString(raw, "status") === "ok", "placeAndSwap ok: " + raw);
    swapLayerId = readRefMap(raw, "createdRefs", "clip");
    swapLayer = app.project.layerByID(swapLayerId);
    check(!!swapLayer && swapLayer.source.id === seqId, "replaceSource swapped source to seqId");
    check(selectedIds(compA) === String(sentinelA.id), "selection restored after placeAndSwap");

    // 6. replaceSource refusals (solid, text, shape, self comp, parent cycle) + audio placeItem with position.
    beforeRev = compRevision(compA);
    refused = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "imp_refuse_audio_pos",
        summary: "Refuse audio position",
        compId: compA.id,
        expectRevision: beforeRev,
        operations: [
          {
            op: "placeItem",
            ref: "badAud",
            item: { id: audioId },
            comp: null,
            name: null,
            position: [100, 100],
            startFrame: 0,
            above: null
          }
        ]
      }
    });
    check(
      readString(refused, "code") === "INVALID_VALUE" &&
        refused.indexOf('"partialChanges":false') >= 0 &&
        compRevision(compA) === beforeRev,
      "audio placeItem with position refused INVALID_VALUE"
    );

    beforeRev = compRevision(compA);
    refused = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "imp_refuse_solid_swap",
        summary: "Refuse solid replaceSource",
        compId: compA.id,
        expectRevision: beforeRev,
        operations: [{ op: "replaceSource", layer: { id: solidLayer.id }, item: { id: stillId } }]
      }
    });
    check(
      readString(refused, "code") === "UNSUPPORTED" &&
        refused.indexOf('"partialChanges":false') >= 0 &&
        compRevision(compA) === beforeRev,
      "replaceSource on solid refused UNSUPPORTED"
    );

    beforeRev = compRevision(compA);
    refused = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "imp_refuse_text_swap",
        summary: "Refuse text replaceSource",
        compId: compA.id,
        expectRevision: beforeRev,
        operations: [{ op: "replaceSource", layer: { id: textLayer.id }, item: { id: stillId } }]
      }
    });
    check(
      readString(refused, "code") === "UNSUPPORTED" &&
        refused.indexOf('"partialChanges":false') >= 0,
      "replaceSource on text refused UNSUPPORTED"
    );

    beforeRev = compRevision(compA);
    refused = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "imp_refuse_shape_swap",
        summary: "Refuse shape replaceSource",
        compId: compA.id,
        expectRevision: beforeRev,
        operations: [{ op: "replaceSource", layer: { id: shapeLayer.id }, item: { id: stillId } }]
      }
    });
    check(
      readString(refused, "code") === "UNSUPPORTED" &&
        refused.indexOf('"partialChanges":false') >= 0,
      "replaceSource on shape refused UNSUPPORTED"
    );

    beforeRev = compRevision(compA);
    refused = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "imp_refuse_self_cycle",
        summary: "Refuse own comp cycle",
        compId: compA.id,
        expectRevision: beforeRev,
        operations: [{ op: "replaceSource", layer: { id: swapLayerId }, item: { id: compA.id } }]
      }
    });
    check(
      readString(refused, "code") === "UNSUPPORTED" &&
        refused.indexOf('"partialChanges":false') >= 0,
      "replaceSource with own comp refused UNSUPPORTED"
    );

    beforeRev = compRevision(compA);
    refused = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "imp_refuse_parent_cycle",
        summary: "Refuse parent comp cycle",
        compId: compA.id,
        expectRevision: beforeRev,
        operations: [
          { op: "replaceSource", layer: { id: swapLayerId }, item: { id: compParent.id } }
        ]
      }
    });
    check(
      readString(refused, "code") === "UNSUPPORTED" &&
        refused.indexOf('"partialChanges":false') >= 0,
      "replaceSource with containing parent comp refused UNSUPPORTED"
    );

    // 7. replaceFootage: file replace and sequence replace.
    batch = findFixture("replaceFootageFile");
    batch.expectRevision = projRevision();
    batch.operations[0].item = { id: stillId };
    batch.operations[0].file = pngB.fsName;
    raw = call("applyBatch", { batch: batch });
    check(readString(raw, "status") === "ok", "replaceFootage file ok: " + raw);
    check(
      findItem(stillId).mainSource.file.name.indexOf("-b.png") >= 0,
      "replaceFootage updated file to pngB"
    );

    batch = findFixture("replaceFootageSeq");
    batch.expectRevision = projRevision();
    batch.operations[0].item = { id: stillId };
    batch.operations[0].file = seq1.fsName;
    raw = call("applyBatch", { batch: batch });
    check(readString(raw, "status") === "ok", "replaceFootage sequence ok: " + raw);
    check(
      findItem(stillId).mainSource.isStill === false,
      "replaceFootage sequence turned still into sequence"
    );

    // D34 review: replaceFootage result reports the comps using the item (usedIn ids).
    check(
      raw.indexOf('"usedIn":[' + stillLayer.containingComp.id + "]") >= 0,
      "replaceFootage reports usedIn comp id: " + raw
    );

    // D34 review: a same-plan placeItem cycle refuses INVALID_VALUE at its index,
    // before any mutation (native fact probed: preflight runs pre-undo-group).
    beforeRev = projRevision();
    refused = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "imp_refuse_place_cycle",
        summary: "Refuse same-plan placeItem cycle",
        compId: null,
        expectRevision: beforeRev,
        operations: [
          {
            op: "createComp",
            ref: "cyA",
            name: "CY A " + nonce,
            size: [640, 480],
            frameRate: 30,
            durationFrames: 30,
            pixelAspect: 1,
            background: [0, 0, 0]
          },
          {
            op: "createComp",
            ref: "cyB",
            name: "CY B " + nonce,
            size: [640, 480],
            frameRate: 30,
            durationFrames: 30,
            pixelAspect: 1,
            background: [0, 0, 0]
          },
          {
            op: "placeItem",
            ref: "cl1",
            item: { ref: "cyA" },
            comp: { ref: "cyB" },
            name: null,
            position: null,
            startFrame: 0,
            above: null
          },
          {
            op: "placeItem",
            ref: "cl2",
            item: { ref: "cyB" },
            comp: { ref: "cyA" },
            name: null,
            position: null,
            startFrame: 0,
            above: null
          }
        ]
      }
    });
    check(
      readString(refused, "code") === "INVALID_VALUE" &&
        refused.indexOf('"operationIndex":3') >= 0 &&
        refused.indexOf('"partialChanges":false') >= 0 &&
        projRevision() === beforeRev,
      "same-plan placeItem cycle refused INVALID_VALUE at index 3: " + refused
    );

    // 8. replaceFootage refusals: comp, solid, missing file.
    beforeRev = projRevision();
    refused = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "imp_refuse_repl_comp",
        summary: "Refuse replaceFootage comp",
        compId: null,
        expectRevision: beforeRev,
        operations: [
          { op: "replaceFootage", item: { id: compA.id }, file: pngB.fsName, sequence: false }
        ]
      }
    });
    check(
      readString(refused, "code") === "UNSUPPORTED" &&
        refused.indexOf('"partialChanges":false') >= 0 &&
        projRevision() === beforeRev,
      "replaceFootage on comp refused UNSUPPORTED"
    );

    beforeRev = projRevision();
    refused = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "imp_refuse_repl_solid",
        summary: "Refuse replaceFootage solid",
        compId: null,
        expectRevision: beforeRev,
        operations: [
          {
            op: "replaceFootage",
            item: { id: solidLayer.source.id },
            file: pngB.fsName,
            sequence: false
          }
        ]
      }
    });
    check(
      readString(refused, "code") === "UNSUPPORTED" &&
        refused.indexOf('"partialChanges":false') >= 0,
      "replaceFootage on solid refused UNSUPPORTED"
    );

    beforeRev = projRevision();
    refused = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "imp_refuse_missing_file",
        summary: "Refuse importFile missing file",
        compId: null,
        expectRevision: beforeRev,
        operations: [
          {
            op: "importFile",
            ref: "miss",
            file: Folder.temp.fsName + "\\motion-mcp-imp-missing-" + nonce + ".png",
            as: "footage",
            sequence: false,
            frameRate: null,
            folder: null
          }
        ]
      }
    });
    check(
      readString(refused, "code") === "INVALID_VALUE" &&
        refused.indexOf('"partialChanges":false') >= 0,
      "importFile missing file refused INVALID_VALUE"
    );
  } catch (error) {
    failed += 1;
    lines[lines.length] = "Exception: " + String(error);
  } finally {
    try {
      app.beginUndoGroup("Motion MCP Import Test Cleanup");
      try {
        for (i = scratch.length - 1; i >= 0; i -= 1) {
          try {
            if (scratch[i] && scratch[i].comment === owner) scratch[i].remove();
          } catch (e1) {
            lines[lines.length] = "Cleanup comp error: " + String(e1);
          }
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
          if (matched && it instanceof FootageItem && it.usedIn.length === 0) {
            try {
              it.remove();
            } catch (e2) {
              lines[lines.length] = "Cleanup footage error: " + String(e2);
            }
          }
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
          if (matchedF && fl instanceof FolderItem && fl.numItems === 0) {
            try {
              fl.remove();
            } catch (e3) {
              lines[lines.length] = "Cleanup folder error: " + String(e3);
            }
          }
        }
      } finally {
        app.endUndoGroup();
      }
      for (i = tempFiles.length - 1; i >= 0; i -= 1) {
        try {
          if (tempFiles[i] && tempFiles[i].exists) tempFiles[i].remove();
        } catch (e4) {
          lines[lines.length] = "Cleanup temp file error: " + String(e4);
        }
      }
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
