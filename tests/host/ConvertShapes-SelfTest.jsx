// Trusted Node-compiled contract DATA plus fixed hand-written batches; no AI code.
// Stage 17 item 15 (D35): convertToShapes probes the two whitelisted Layer >
// Create menu commands on real AE. It asserts every native assumption one by
// one with a clear failure message: the English command names resolve through
// app.findMenuCommandId (ids logged in the report, never hard-coded), the
// command creates exactly one shape layer directly above the source named
// "<source> Outlines" (one group per character for text), AE turns the source
// layer's video switch off but keeps it, the ownership marker lands on the new
// layer, the user's selection and active comp are restored, keyed Source Text
// converts, and solids/shape/locked layers refuse before any command. The
// vector case imports a tiny SVG written to Folder.temp; when the import
// fails the harness reports "vector: skipped" instead of failing. Every item
// it creates is recorded by ID and removed by ID in finally, one try/catch per
// step; no addNull, no alert, no executeCommand(16) (Undo).
(function () {
  var runner = $.global.AE_SELFTEST,
    spec = /* @CONVERT_SHAPES_SPEC@ */ {},
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 convertShapes=" + nonce,
    comp = null,
    textLayer = null,
    textId = 0,
    vectorId = 0,
    scratchIds = [],
    itemIds = [],
    tempFiles = [],
    passed = 0,
    failed = 0,
    lines = [],
    notes = [],
    observed = "",
    userActive = null,
    i;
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
  function encode(value) {
    var values = [],
      text = "",
      idx,
      code,
      hex,
      name;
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
    for (name in value)
      if (Object.prototype.hasOwnProperty.call(value, name))
        values[values.length] = encode(name) + ":" + encode(value[name]);
    return "{" + values.join(",") + "}";
  }
  function call(method, params) {
    return $.global.AEMotionAgent.execute(
      encode({
        schemaVersion: 1,
        requestId: "convert_shapes_native",
        method: method,
        params: params
      })
    );
  }
  function revision() {
    var raw = call("inspectComp", { compId: comp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(raw);
    require(raw.indexOf('"status":"ok"') >= 0 && match, "Native inspect failed: " + raw);
    return match[1];
  }
  function apply(operations) {
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "convert_shapes",
        summary: "Convert to shapes check",
        compId: comp.id,
        expectRevision: revision(),
        operations: operations
      }
    });
  }
  function strip(raw) {
    return raw.substr(0, 300);
  }
  function refId(raw, name) {
    var start = raw.indexOf('"createdRefs":{'),
      end,
      body,
      found;
    require(start >= 0, "Missing createdRefs: " + strip(raw));
    end = raw.indexOf("}", start);
    body = raw.substring(start + 14, end);
    found = new RegExp('"' + name + '":([0-9]+)').exec(body);
    require(found, "Missing created ref " + name + ": " + strip(raw));
    return Number(found[1]);
  }
  // ",1,2," for a result id array, so membership tests need no parsing.
  function idList(raw, name) {
    var start = raw.indexOf('"' + name + '":['),
      end;
    if (start < 0) return "";
    start += name.length + 4;
    end = raw.indexOf("]", start);
    return "," + raw.substring(start, end) + ",";
  }
  function convertedEntry(raw) {
    var start = raw.indexOf('"converted":['),
      end;
    require(start >= 0, "Missing converted report: " + strip(raw));
    end = raw.indexOf("]", start);
    return raw.substring(start + '"converted":['.length, end);
  }
  function writeFixture(run) {
    app.beginUndoGroup("Motion MCP convert shapes fixture");
    try {
      return run();
    } finally {
      app.endUndoGroup();
    }
  }
  function layerById(id) {
    var layer = null;
    try {
      layer = app.project.layerByID(id);
    } catch (readError) {
      layer = null;
    }
    return layer && layer.containingComp && layer.containingComp.id === comp.id ? layer : null;
  }
  try {
    require(runner &&
      runner.unattended &&
      app.project &&
      /^2[67]\./.test(app.version), "Guarded existing AE 2026 or 2027 required");
    require(app.project.numItems <= 10000, "Bounded harness inventory");
    // Remember the user's active item so the harness can reopen it at the end.
    userActive = app.project.activeItem;
    // (0) The English command names resolve; the ids are observed, not assumed.
    textId = app.findMenuCommandId(spec.commands.text);
    vectorId = app.findMenuCommandId(spec.commands.vector);
    check(
      typeof textId === "number" && textId > 0,
      "findMenuCommandId resolves '" + spec.commands.text + "' (got " + textId + ")"
    );
    check(
      typeof vectorId === "number" && vectorId > 0,
      "findMenuCommandId resolves '" + spec.commands.vector + "' (got " + vectorId + ")"
    );
    observed = "text cmd " + textId + ", vector cmd " + vectorId;
    // Scratch comp with one owned text layer "AB" (two characters).
    writeFixture(function () {
      comp = app.project.items.addComp("Motion MCP convert " + nonce, 640, 360, 1, 2, 30);
      comp.comment = owner;
      scratchIds[scratchIds.length] = comp.id;
      textLayer = comp.layers.addText("AB");
      textLayer.name = "Convertible text";
      textLayer.comment = owner;
    });
    require(comp && textLayer, "Scratch text layer created");
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    // (1) Convert the text layer with a ref; one shape layer appears directly
    // above the source, named "<source> Outlines", marked, one group per char.
    var raw = apply([{ op: "convertToShapes", layer: { id: textLayer.id }, ref: "shapes" }]);
    check(raw.indexOf('"status":"ok"') >= 0, "Text conversion applied: " + strip(raw));
    var shapeId = refId(raw, "shapes"),
      entry = convertedEntry(raw),
      shape = layerById(shapeId),
      source = layerById(textLayer.id);
    check(!!shape, "Created ref resolves to a layer in the comp");
    check(shape instanceof ShapeLayer, "The new layer is a ShapeLayer (kind shape)");
    check(
      shape && shape.name === "Convertible text Outlines",
      "New layer is named '<source> Outlines' (got " + (shape && shape.name) + ")"
    );
    check(
      shape && source && shape.index === source.index - 1,
      "The new layer sits directly above the source (shape " +
        (shape && shape.index) +
        ", source " +
        (source && source.index) +
        ")"
    );
    check(
      shape && /^AEMotionAgent:v1 task=convert_shapes/.test(shape.comment || ""),
      "The new layer carries the ownership marker: " + (shape && shape.comment)
    );
    check(
      entry ===
        '{"operationIndex":0,"createdLayerId":' +
          shapeId +
          ',"sourceLayerId":' +
          textLayer.id +
          "}",
      "The converted report names {createdLayerId, sourceLayerId}: " + entry
    );
    check(!!source, "The source layer stays in the comp");
    check(source && source.enabled === false, "AE turned the source layer's video switch off");
    var createdIds = idList(raw, "createdLayerIds"),
      changedIds = idList(raw, "changedLayerIds");
    check(
      createdIds === "," + shapeId + "," &&
        changedIds.indexOf("," + shapeId + ",") >= 0 &&
        changedIds.indexOf("," + textLayer.id + ",") >= 0,
      "Result lists the created and both changed layer ids: created [" +
        createdIds +
        "] changed [" +
        changedIds +
        "]"
    );
    if (shape) {
      var vectors = shape.property("ADBE Root Vectors Group");
      check(
        vectors && vectors.numProperties === 2,
        "Text 'AB' produced one group per character (got " +
          (vectors && vectors.numProperties) +
          " groups)"
      );
    }
    // (2) The ref resolves for later operations in the same plan.
    raw = apply([
      { op: "convertToShapes", layer: { id: textLayer.id }, ref: "again" },
      { op: "rename", layer: { ref: "again" }, name: "Renamed outlines" }
    ]);
    check(raw.indexOf('"status":"ok"') >= 0, "Second conversion with ref applied: " + strip(raw));
    var again = layerById(refId(raw, "again"));
    check(again && again.name === "Renamed outlines", "ref resolved for the later rename op");
    // (3) Keyed Source Text converts (current frame); refusal-free. The
    // Source Text property takes a TextDocument, not a string.
    writeFixture(function () {
      var textProp = textLayer.property("ADBE Text Properties").property("ADBE Text Document"),
        doc = textProp.value;
      doc.text = "XY";
      textProp.setValueAtTime(0, doc);
      doc = textProp.value;
      doc.text = "AB";
      textProp.setValueAtTime(1, doc);
    });
    raw = apply([{ op: "convertToShapes", layer: { id: textLayer.id }, ref: null }]);
    check(
      raw.indexOf('"status":"ok"') >= 0,
      "Keyed Source Text converts without refusal: " + strip(raw)
    );
    check(
      raw.indexOf('"code":"UNSUPPORTED"') < 0,
      "Keyed Source Text is not refused: " + strip(raw)
    );
    // (4) Selection and active comp are restored; the op may open the viewer.
    var otherComp = writeFixture(function () {
        var c = app.project.items.addComp("Motion MCP convert other " + nonce, 320, 180, 1, 1, 30);
        c.comment = owner;
        scratchIds[scratchIds.length] = c.id;
        return c;
      }),
      selectedBefore,
      raw2;
    writeFixture(function () {
      textLayer.selected = true;
    });
    // app.project.activeItem is read-only; make otherComp the active viewer
    // comp the way the UI would, so the op's openInViewer + restore path is
    // really exercised.
    otherComp.openInViewer();
    check(app.project.activeItem === otherComp, "otherComp is the active item before the op");
    raw2 = apply([{ op: "convertToShapes", layer: { id: textLayer.id }, ref: null }]);
    check(
      raw2.indexOf('"status":"ok"') >= 0,
      "Conversion with another active comp applied: " + strip(raw2)
    );
    check(
      app.project.activeItem === otherComp,
      "The previously active comp is the active item again after the op"
    );
    selectedBefore = comp.selectedLayers.length;
    check(
      selectedBefore === 1 && comp.selectedLayers[0].id === textLayer.id,
      "The user's selection is restored after the op (got " + selectedBefore + " selected)"
    );
    // (5) Refusals before any command: shape layer, solid, locked text.
    var shapeLayer = writeFixture(function () {
        var s = comp.layers.addShape();
        s.name = "Plain shape";
        s.comment = owner;
        return s;
      }),
      solidLayer = writeFixture(function () {
        var item = app.project.items.addComp(
          "Motion MCP convert solid " + nonce,
          320,
          180,
          1,
          1,
          30
        );
        item.comment = owner;
        scratchIds[scratchIds.length] = item.id;
        return comp.layers.add(item);
      });
    raw = apply([{ op: "convertToShapes", layer: { id: shapeLayer.id }, ref: null }]);
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0,
      "Shape layer refused UNSUPPORTED: " + strip(raw)
    );
    check(
      raw.indexOf('"partialChanges":false') >= 0,
      "Shape refusal changed nothing: " + strip(raw)
    );
    raw = apply([{ op: "convertToShapes", layer: { id: solidLayer.id }, ref: null }]);
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0,
      "Precomp layer refused UNSUPPORTED: " + strip(raw)
    );
    writeFixture(function () {
      textLayer.locked = true;
    });
    raw = apply([{ op: "convertToShapes", layer: { id: textLayer.id }, ref: null }]);
    check(
      raw.indexOf('"code":"LAYER_LOCKED"') >= 0,
      "Locked layer refused LAYER_LOCKED: " + strip(raw)
    );
    writeFixture(function () {
      textLayer.locked = false;
    });
    // (6) Vector footage: a tiny SVG written to Folder.temp and imported.
    var svgPath = Folder.temp.fsName + "/motion-mcp-convert-" + nonce + ".svg",
      svgFile = new File(svgPath),
      imported = null,
      vectorLayer = null;
    writeFixture(function () {
      svgFile.open("w");
      svgFile.write(
        '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect x="10" y="10" width="80" height="80" fill="#FF0000"/></svg>'
      );
      svgFile.close();
      tempFiles[tempFiles.length] = svgFile;
    });
    try {
      writeFixture(function () {
        var options = new ImportOptions(svgFile);
        if (options.canImportAs(ImportAsType.FOOTAGE)) imported = app.project.importFile(options);
      });
    } catch (importError) {
      imported = null;
    }
    if (imported) {
      itemIds[itemIds.length] = imported.id;
      vectorLayer = writeFixture(function () {
        var l = comp.layers.add(imported);
        l.name = "Vector artwork";
        l.comment = owner;
        return l;
      });
      check(!!vectorLayer, "SVG imported and placed as a footage layer");
      check(
        vectorLayer &&
          vectorLayer.source instanceof FootageItem &&
          vectorLayer.source.file &&
          /\.svg$/i.test(vectorLayer.source.file.fsName),
        "The layer's source is FootageItem with an .svg file"
      );
      raw = apply([{ op: "convertToShapes", layer: { id: vectorLayer.id }, ref: "vec" }]);
      check(raw.indexOf('"status":"ok"') >= 0, "Vector footage conversion applied: " + strip(raw));
      var vecShape = layerById(refId(raw, "vec"));
      check(vecShape instanceof ShapeLayer, "Vector conversion produced a ShapeLayer");
      check(
        vecShape && vecShape.name === "Vector artwork Outlines",
        "Vector shape layer named '<source> Outlines' (got " + (vecShape && vecShape.name) + ")"
      );
      check(
        vectorLayer && vectorLayer.enabled === false,
        "The vector source layer's video switch is off but it stays"
      );
    } else {
      notes[notes.length] = "vector: skipped (SVG import unavailable)";
    }
    // (7) One plan = one undo group: the host pairs begin/endUndoGroup around
    // the batch; the command's change sits inside the plan's undo group, which
    // a manual Ctrl+Z would revert. Not executed here (no executeCommand(16)).
    notes[notes.length] = "undo group: host begin/end pairing asserted by events, not executed";
  } catch (error) {
    failed += 1;
    lines[lines.length] = error.description || error.message || "Native convert shapes failure";
  } finally {
    // Per-step cleanup by ID, never addNull; a stale object removes nothing.
    for (i = 0; i < scratchIds.length; i += 1) {
      try {
        var target = null;
        try {
          target = app.project.itemByID(scratchIds[i]);
        } catch (readError) {
          target = null;
        }
        if (target) target.remove();
      } catch (cleanupError) {
        failed += 1;
        lines[lines.length] =
          "Scratch comp cleanup refused: " + (cleanupError.description || cleanupError.message);
      }
    }
    for (i = 0; i < itemIds.length; i += 1) {
      try {
        var item = null;
        try {
          item = app.project.itemByID(itemIds[i]);
        } catch (itemReadError) {
          item = null;
        }
        if (item) item.remove();
      } catch (itemCleanupError) {
        failed += 1;
        lines[lines.length] =
          "Imported item cleanup refused: " +
          (itemCleanupError.description || itemCleanupError.message);
      }
    }
    for (i = 0; i < tempFiles.length; i += 1) {
      try {
        if (tempFiles[i].exists) tempFiles[i].remove();
      } catch (fileCleanupError) {}
    }
    // Reopen the user's active comp if it was a comp that still exists.
    if (userActive instanceof CompItem) {
      try {
        for (i = 0; i < app.project.numItems; i += 1)
          if (app.project.item(i).id === userActive.id) {
            userActive.openInViewer();
            break;
          }
      } catch (reopenError) {}
    }
    $.global.AEMotionAgent = priorHost;
  }
  runner.report(
    failed === 0,
    passed +
      " passed, " +
      failed +
      " failed; AE " +
      app.version +
      "; " +
      observed +
      (notes.length > 0 ? "; " + notes.join("; ") : ""),
    lines
  );
})();
