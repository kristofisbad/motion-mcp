// Trusted compiled data; independent native clone/content/source readback.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @DUPLICATE_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 duplicate=" + nonce,
    scratch = [],
    original = {},
    originalIds,
    originalQueue,
    originalActive,
    sources = {},
    folders = {},
    callbacks = [],
    passed = 0,
    failed = 0,
    lines = [],
    i,
    j;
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
  function own(o, k) {
    return Object.prototype.hasOwnProperty.call(o, k);
  }
  function near(a, b) {
    return Math.abs(a - b) < 0.0000001;
  }
  function encode(value) {
    var out = [],
      text = "",
      i,
      code,
      hex,
      key;
    if (value === null) return "null";
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (typeof value === "string") {
      for (i = 0; i < value.length; i += 1) {
        code = value.charCodeAt(i);
        if (code < 32 || code > 126 || code === 34 || code === 92) {
          hex = code.toString(16);
          while (hex.length < 4) hex = "0" + hex;
          text += "\\u" + hex;
        } else text += value.charAt(i);
      }
      return '"' + text + '"';
    }
    if (value instanceof Array) {
      for (i = 0; i < value.length; i += 1) out[out.length] = encode(value[i]);
      return "[" + out.join(",") + "]";
    }
    for (key in value)
      if (own(value, key)) out[out.length] = encode(key) + ":" + encode(value[key]);
    return "{" + out.join(",") + "}";
  }
  function write(run) {
    app.beginUndoGroup("Motion MCP duplicate fixture");
    try {
      return run();
    } finally {
      app.endUndoGroup();
    }
  }
  function ids() {
    var out = [];
    for (var i = 1; i <= app.project.numItems; i += 1) out[out.length] = app.project.item(i).id;
    return out.join(",");
  }
  function selected(comp) {
    var out = [];
    for (var i = 0; i < comp.selectedLayers.length; i += 1)
      out[out.length] = comp.selectedLayers[i].id;
    return out.join(",");
  }
  function call(method, params) {
    return $.global.AEMotionAgent.execute(
      encode({ schemaVersion: 1, requestId: "duplicate_native", method: method, params: params })
    );
  }
  function revision(comp) {
    var raw = call("inspectComp", { compId: comp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(raw);
    require(raw.indexOf('"status":"ok"') >= 0 && match, "Native revision inspection failed");
    return match[1];
  }
  function refs(raw, field) {
    var match = new RegExp('"' + field + '":\\{([^}]*)\\}').exec(raw),
      out = {},
      pattern = /"([A-Za-z][A-Za-z0-9_-]*)":([0-9]+)/g,
      entry;
    require(match, "Missing " + field);
    while ((entry = pattern.exec(match[1])) !== null) out[entry[1]] = Number(entry[2]);
    return out;
  }
  function numbers(raw, field) {
    var match = new RegExp('"' + field + '":\\[([^\\]]*)\\]').exec(raw),
      out = [],
      parts,
      i;
    require(match, "Missing " + field);
    if (!match[1]) return out;
    parts = match[1].split(",");
    for (i = 0; i < parts.length; i += 1) out[out.length] = Number(parts[i]);
    return out;
  }
  function lookup(id) {
    for (var i = 1; i <= app.project.numItems; i += 1)
      if (app.project.item(i).id === id) return app.project.item(i);
    return null;
  }
  function remember(record, id) {
    for (var i = 0; i < record.layerIds.length; i += 1) if (record.layerIds[i] === id) return;
    record.layerIds[record.layerIds.length] = id;
  }
  function evidence(phase) {
    var file = new File(root + "/.local/stage-2/duplicate-native-resources.json"),
      records = [];
    for (var i = 0; i < scratch.length; i += 1)
      records[records.length] = {
        compId: scratch[i].compId,
        layerIds: scratch[i].layerIds,
        settings: scratch[i].settings
      };
    file.encoding = "UTF-8";
    require(file.open("w"), "Native resource evidence write refused");
    try {
      file.write(
        encode({
          owner: owner,
          phase: phase,
          originalIds: originalIds || "",
          original: original,
          originalQueue: originalQueue || 0,
          originalActive: originalActive || null,
          records: records,
          sources: sources,
          folders: folders,
          callbacks: callbacks
        })
      );
    } finally {
      file.close();
    }
  }
  function sourceState(item) {
    return {
      id: item.id,
      comment: item.comment,
      parentId: item.parentFolder.id,
      width: item.width,
      height: item.height,
      pixelAspect: item.pixelAspect,
      duration: item.duration,
      color: item.mainSource.color
    };
  }
  function apply(record, batch) {
    batch.compId = record.comp.id;
    batch.expectRevision = revision(record.comp);
    evidence("before-native-call");
    var raw = call("applyBatch", { batch: batch });
    callbacks[callbacks.length] = { compId: record.comp.id, raw: raw };
    var map = {},
      key,
      newSources = {},
      newFolders = [];
    if (raw.indexOf('"createdRefs":{') >= 0) {
      map = refs(raw, "createdRefs");
      newSources = refs(raw, "createdSourceRefs");
      newFolders = numbers(raw, "createdFolderIds");
    }
    for (key in map) if (own(map, key)) remember(record, map[key]);
    for (key in newSources)
      if (own(newSources, key)) {
        var item = lookup(newSources[key]);
        require(item && !own(original, "$" + item.id), "Only newly created native sources");
        sources["$" + item.id] = sourceState(item);
      }
    for (var i = 0; i < newFolders.length; i += 1) {
      var folder = lookup(newFolders[i]);
      require(folder && !own(original, "$" + folder.id), "Only newly created native folders");
      folders["$" + folder.id] = {
        id: folder.id,
        comment: folder.comment,
        parentId: folder.parentFolder.id
      };
    }
    evidence("native-call-complete");
    return raw;
  }
  function batch(operations) {
    return {
      schemaVersion: 1,
      taskId: "duplicate_" + nonce,
      summary: "Guarded native duplication",
      compId: 1,
      expectRevision: "r1-rebind",
      operations: operations
    };
  }
  function fixture(name, fps) {
    return write(function () {
      var comp = app.project.items.addComp(
          "Motion MCP duplicate " + name + " " + nonce,
          1920,
          1080,
          1.5,
          2,
          fps
        ),
        record = {
          comp: comp,
          compId: comp.id,
          layerIds: [],
          settings: { fps: comp.frameRate, duration: comp.duration }
        },
        sentinel;
      scratch[scratch.length] = record;
      comp.comment = owner;
      sentinel = comp.layers.addShape();
      sentinel.name = "Scratch sentinel";
      sentinel.comment = "Scratch user comment";
      sentinel.property("ADBE Transform Group").property("ADBE Position").setValue([20, 30]);
      sentinel.selected = true;
      record.sentinel = sentinel;
      remember(record, sentinel.id);
      return record;
    });
  }
  function property(layer, index) {
    return layer
      .property("ADBE Transform Group")
      .property(
        ["ADBE Anchor Point", "ADBE Position", "ADBE Scale", "ADBE Rotate Z", "ADBE Opacity"][index]
      );
  }
  function layer(id, comp) {
    var value = app.project.layerByID(id);
    require(value &&
      value.containingComp.id === comp.id, "Actual returned clone ID resolves in scratch comp");
    return value;
  }
  function selection(record) {
    check(
      selected(record.comp) === String(record.sentinel.id) &&
        record.sentinel.comment === "Scratch user comment" &&
        record.sentinel.name === "Scratch sentinel",
      "Complete sentinel selection/name/comment preserved"
    );
  }
  function keyControls(p, index) {
    var inc = [],
      out = [],
      i,
      spatial = null;
    for (i = 0; i < p.keyInTemporalEase(index).length; i += 1) {
      inc[inc.length] = {
        speed: p.keyInTemporalEase(index)[i].speed,
        influence: p.keyInTemporalEase(index)[i].influence
      };
      out[out.length] = {
        speed: p.keyOutTemporalEase(index)[i].speed,
        influence: p.keyOutTemporalEase(index)[i].influence
      };
    }
    if (p.isSpatial)
      spatial = {
        incoming: p.keyInSpatialTangent(index),
        outgoing: p.keyOutSpatialTangent(index),
        auto: p.keySpatialAutoBezier(index),
        continuous: p.keySpatialContinuous(index),
        roving: p.keyRoving(index)
      };
    return {
      incoming: inc,
      outgoing: out,
      inType: String(p.keyInInterpolationType(index)),
      outType: String(p.keyOutInterpolationType(index)),
      auto: p.keyTemporalAutoBezier(index),
      continuous: p.keyTemporalContinuous(index),
      spatial: spatial
    };
  }
  function snapshot(value) {
    var state = {
        name: value.name,
        comment: value.comment,
        timing: [value.startTime, value.inPoint, value.outPoint, value.stretch],
        parentId: value.parent ? value.parent.id : null,
        sourceId: value.source ? value.source.id : null,
        properties: []
      },
      p;
    for (var i = 0; i < 5; i += 1) {
      p = property(value, i);
      var data = {
        value: p.value,
        expression: p.expression,
        enabled: p.expressionEnabled,
        keys: []
      };
      for (var k = 1; k <= p.numKeys; k += 1)
        data.keys[data.keys.length] = {
          time: p.keyTime(k),
          value: p.keyValue(k),
          controls: keyControls(p, k)
        };
      state.properties[state.properties.length] = data;
    }
    if (value instanceof TextLayer) {
      p = value.property("ADBE Text Properties").property("ADBE Text Document");
      var doc = p.value,
        data = {
          text: doc.text,
          font: doc.font,
          size: doc.fontSize,
          fill: doc.applyFill ? doc.fillColor : null,
          stroke: doc.applyStroke ? doc.strokeColor : null,
          applyFill: doc.applyFill,
          applyStroke: doc.applyStroke,
          strokeWidth: doc.strokeWidth,
          tracking: doc.tracking,
          expression: p.expression,
          enabled: p.expressionEnabled,
          keys: []
        };
      for (var k = 1; k <= p.numKeys; k += 1)
        data.keys[data.keys.length] = { time: p.keyTime(k), text: p.keyValue(k).text };
      state.text = data;
    }
    return state;
  }
  function cleanup() {
    // Validate every comp before removing anything; no recovery by names or IDs from another project.
    for (var i = 0; i < scratch.length; i += 1) {
      var record = scratch[i],
        comp = record.comp,
        count = 0;
      require(comp.comment === owner &&
        comp.width === 1920 &&
        comp.height === 1080 &&
        comp.pixelAspect === 1.5 &&
        near(comp.frameRate, record.settings.fps) &&
        near(
          comp.duration,
          record.settings.duration
        ), "Scratch ownership/settings changed; retained");
      for (var j = 0; j < record.layerIds.length; j += 1) {
        var found = app.project.layerByID(record.layerIds[j]);
        if (found && found.containingComp.id === comp.id) count += 1;
      }
      require(count === comp.numLayers, "Scratch membership changed; retained");
      for (var j = 1; j <= comp.numLayers; j += 1) {
        var known = false;
        for (var k = 0; k < record.layerIds.length; k += 1)
          if (record.layerIds[k] === comp.layer(j).id) known = true;
        require(known, "Unknown scratch layer; retained");
      }
      require(comp.usedIn.length === 0, "Scratch comp externally used; retained");
      for (var q = 1; q <= app.project.renderQueue.numItems; q += 1)
        require(app.project.renderQueue.item(q).comp.id !== comp.id, "Scratch queued; retained");
      require(record.sentinel.comment === "Scratch user comment" &&
        record.sentinel.name === "Scratch sentinel" &&
        record.sentinel.property("ADBE Effect Parade").numProperties === 0 &&
        record.sentinel.property("ADBE Marker").numKeys ===
          0, "Scratch sentinel content changed; retained");
    }
    for (var key in sources)
      if (own(sources, key)) {
        var expected = sources[key],
          item = lookup(expected.id);
        require(item &&
          item instanceof FootageItem &&
          item.mainSource instanceof SolidSource &&
          encode(sourceState(item)) ===
            encode(expected), "Scratch source metadata/content changed; retained");
        for (var u = 0; u < item.usedIn.length; u += 1) {
          var known = false;
          for (var i = 0; i < scratch.length; i += 1)
            if (item.usedIn[u].id === scratch[i].comp.id) known = true;
          require(known, "Scratch source externally used; retained");
        }
      }
    for (var key in folders)
      if (own(folders, key)) {
        var expected = folders[key],
          folder = lookup(expected.id);
        require(folder &&
          folder instanceof FolderItem &&
          folder.comment === expected.comment &&
          folder.parentFolder.id ===
            expected.parentId, "Scratch folder ownership changed; retained");
        for (var i = 1; i <= folder.numItems; i += 1)
          require(own(
            sources,
            "$" + folder.item(i).id
          ), "New folder contains a foreign item; retained");
      }
    write(function () {
      for (var i = scratch.length - 1; i >= 0; i -= 1) scratch[i].comp.remove();
      for (var key in sources)
        if (own(sources, key)) {
          var item = lookup(sources[key].id);
          require(item.usedIn.length === 0, "Source still in use; retained");
          item.remove();
        }
      for (var key in folders)
        if (own(folders, key)) {
          var folder = lookup(folders[key].id);
          require(folder.numItems === 0, "Folder is nonempty; retained");
          folder.remove();
        }
    });
  }
  try {
    require(runner &&
      runner.unattended &&
      app.project &&
      /^2[67]\./.test(app.version), "Guarded existing AE 2026 or 2027 required");
    require(fixtures.length === 3, "Compile three trusted duplicate fixtures first");
    require(app.project.numItems <= 10000, "Bounded original inventory");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    originalActive = app.project.activeItem ? app.project.activeItem.id : null;
    for (i = 1; i <= app.project.numItems; i += 1) {
      var item = app.project.item(i);
      original["$" + item.id] = {
        comment: item.comment,
        parentId: item.parentFolder.id,
        selected: !!item.selected,
        layers: item instanceof CompItem ? selected(item) : null
      };
    }
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    for (i = 0; i < fixtures.length; i += 1) {
      var entry = fixtures[i],
        record = fixture(entry.name, 30000 / 1001),
        comp = record.comp,
        raw,
        r;
      if (entry.name === "duplicatePartial")
        $.evalFile(new File(root + "/.local/stage-2/DuplicateFaultHost.jsx"));
      raw = apply(record, entry.batch);
      r = refs(raw, "createdRefs");
      if (entry.name === "duplicatePartial") {
        check(
          raw.indexOf('"status":"partial"') >= 0 &&
            raw.indexOf('"operationIndex":2') >= 0 &&
            raw.indexOf('"completedOperations":2') >= 0,
          "Indexed duplicate partial failure"
        );
        check(
          typeof r.title === "number" &&
            typeof r.copy === "number" &&
            !own(r, "second") &&
            comp.numLayers === 3,
          "Only completed creation/clone IDs retained"
        );
        var title = layer(r.title, comp),
          copy = layer(r.copy, comp);
        check(
          title.id !== copy.id && copy.index + 1 === title.index,
          "Actual partial clone identity/order"
        );
        check(
          copy.property("ADBE Text Properties").property("ADBE Text Document").value.text ===
            title.property("ADBE Text Properties").property("ADBE Text Document").value.text &&
            copy.name === "copy",
          "Partial clone preserved text/name; later edit did not run"
        );
        $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
      } else {
        require(raw.indexOf('"status":"ok"') >= 0, "Compiled duplicate fixture failed: " + raw);
        check(
          raw.indexOf('"completedOperations":' + entry.batch.operations.length) >= 0,
          "Compiled duplicate completion count"
        );
        if (entry.name === "duplicateMotion") {
          var parent = layer(r.parent, comp),
            copy = layer(r.copy, comp),
            second = layer(r.second, comp);
          check(
            !app.project.layerByID(r.card) && copy.id !== second.id,
            "Source deletion keeps distinct copies"
          );
          check(
            copy.parent.id === parent.id &&
              second.parent.id === parent.id &&
              parent.parent === null,
            "Inherited parent graph; no implicit child clone"
          );
          check(
            second.index === 1 && second.name === "Second copy" && copy.name === "copy",
            "Final one-based order and explicit/default names"
          );
          check(
            near(copy.startTime, 20 * comp.frameDuration) &&
              near(second.startTime, 10 * comp.frameDuration),
            "Independent copy-of-copy timing"
          );
          for (j = 0; j < 5; j += 1) {
            var p = property(copy, j),
              q = property(second, j);
            if (j === 3) {
              check(
                p.numKeys === 0 && q.numKeys === 0 && near(p.value, 45) && near(q.value, 45),
                "Earlier cloned key removal/static value copied"
              );
              continue;
            }
            check(
              p.numKeys === 2 &&
                near(p.keyTime(1), 20 * comp.frameDuration) &&
                near(p.keyTime(2), 35 * comp.frameDuration),
              "Retimed first copy keys " + j
            );
            if (j === 4) {
              check(
                q.numKeys === 0 && near(q.value, 55),
                "Second clone independent key removal/static opacity"
              );
              continue;
            }
            check(
              q.numKeys === 2 &&
                near(q.keyTime(1), 10 * comp.frameDuration) &&
                near(q.keyTime(2), 25 * comp.frameDuration),
              "Second clone ignores later source/first-copy offsets " + j
            );
            check(
              near(q.keyValue(1)[0], 10) &&
                near(q.keyValue(1)[1], 20) &&
                near(q.keyValue(2)[0], 70) &&
                near(q.keyValue(2)[1], 80),
              "Independent cloned key values " + j
            );
            check(
              q.keyInTemporalEase(1).length === (j === 2 ? 3 : 1) &&
                near(q.keyOutTemporalEase(1)[0].speed, 12) &&
                near(q.keyInTemporalEase(2)[0].speed, 8) &&
                near(q.keyOutTemporalEase(1)[0].influence, 60),
              "Copied native custom ease ABI/handles " + j
            );
          }
          var contents = copy
              .property("ADBE Root Vectors Group")
              .property(1)
              .property("ADBE Vectors Group"),
            rect = contents
              .property("ADBE Vector Shape - Rect")
              .property("ADBE Vector Rect Size").value,
            fill = contents
              .property("ADBE Vector Graphic - Fill")
              .property("ADBE Vector Fill Color").value;
          check(
            near(rect[0], 300) &&
              near(rect[1], 200) &&
              near(fill[0], 0) &&
              near(fill[1], 128 / 255) &&
              near(fill[2], 1),
            "Native rectangle geometry/fill copied"
          );
          check(
            raw.indexOf('"createdSourceRefs":{}') >= 0 && raw.indexOf('"createdItemIds":[]') >= 0,
            "Source-free clone results"
          );
        } else {
          var controller = layer(r.controller, comp),
            solid = layer(r.solid, comp),
            copy = layer(r.solidCopy, comp),
            second = layer(r.secondSolid, comp),
            nullCopy = layer(r.nullCopy, comp),
            sourceRefs = refs(raw, "createdSourceRefs");
          check(
            copy.source.id === solid.source.id &&
              second.source.id === solid.source.id &&
              nullCopy.source.id === controller.source.id,
            "Exact native footage shared across copies"
          );
          check(
            sourceRefs.controller === controller.source.id &&
              sourceRefs.solid === solid.source.id &&
              !own(sourceRefs, "solidCopy") &&
              !own(sourceRefs, "nullCopy") &&
              !own(sourceRefs, "secondSolid"),
            "Only actual source creations returned as new resources"
          );
          check(
            copy.parent.id === controller.id &&
              second.parent.id === controller.id &&
              nullCopy.parent === null,
            "Parent cloned without children/reparenting"
          );
          check(
            near(property(nullCopy, 4).value, 0) &&
              near(property(copy, 0).value[0], 32) &&
              near(property(copy, 0).value[1], 24),
            "Native null opacity/solid anchor copied"
          );
          check(
            property(solid, 4).numKeys === 0 &&
              property(second, 4).numKeys === 0 &&
              property(copy, 4).numKeys === 2,
            "Shared footage does not share layer animation"
          );
          check(
            near(property(copy, 4).keyTime(2), 15 * comp.frameDuration) &&
              property(copy, 4).keyInInterpolationType(2) === KeyframeInterpolationType.BEZIER,
            "Clone fractional-fps animation"
          );
          check(
            near(solid.source.mainSource.color[0], 18 / 255) &&
              near(solid.source.mainSource.color[1], 52 / 255) &&
              near(solid.source.mainSource.color[2], 86 / 255) &&
              solid.source.pixelAspect === 1.5,
            "Source color/PAR untouched"
          );
        }
      }
      for (var key in r)
        if (own(r, key)) {
          var created = app.project.layerByID(r[key]);
          if (created)
            check(
              created.comment.indexOf("AEMotionAgent:v1 task=" + entry.batch.taskId) >= 0,
              "Current exact clone/creation ownership " + key
            );
        }
      selection(record);
    }
    // Existing unowned source, native manual handles, expression and trim at multiple fps.
    for (var f = 0; f < 3; f += 1) {
      var record = fixture("existing", [24, 60, 30000 / 1001][f]),
        comp = record.comp,
        originalLayer,
        parent;
      write(function () {
        parent = comp.layers.addShape();
        parent.comment = owner + "\nAEMotionAgent:v1 task=parentOwner";
        remember(record, parent.id);
        originalLayer = comp.layers.addText("Original text");
        remember(record, originalLayer.id);
        originalLayer.comment = "User\nAEMotionAgent:v1 task=previous tpl=old\nTail";
        originalLayer.name = "Original name";
        var text = originalLayer.property("ADBE Text Properties").property("ADBE Text Document"),
          doc = text.value;
        doc.fontSize = 72;
        doc.tracking = 77;
        doc.applyStroke = true;
        doc.strokeWidth = 3;
        doc.strokeColor = [0, 1, 0];
        text.setValue(doc);
        originalLayer.setParentWithJump(parent);
        originalLayer.startTime = 10 * comp.frameDuration;
        originalLayer.inPoint = 15 * comp.frameDuration;
        originalLayer.outPoint = 50 * comp.frameDuration;
        for (var j = 0; j < 5; j += 1) {
          var p = property(originalLayer, j);
          p.setValueAtTime(10 * comp.frameDuration, j < 3 ? [10, 20] : 10);
          p.setValueAtTime(25 * comp.frameDuration, j < 3 ? [70, 80] : 70);
          for (var k = 1; k <= 2; k += 1) {
            p.setInterpolationTypeAtKey(
              k,
              KeyframeInterpolationType.BEZIER,
              KeyframeInterpolationType.BEZIER
            );
            p.setTemporalAutoBezierAtKey(k, false);
            p.setTemporalContinuousAtKey(k, false);
            var inc = [],
              out = [];
            for (var n = 0; n < (j === 2 ? 3 : 1); n += 1) {
              inc[inc.length] = new KeyframeEase(k === 1 ? 0 : 8, 40);
              out[out.length] = new KeyframeEase(k === 1 ? 12 : 0, 60);
            }
            p.setTemporalEaseAtKey(k, inc, out);
          }
        }
        var position = property(originalLayer, 1);
        position.setSpatialAutoBezierAtKey(1, false);
        position.setSpatialContinuousAtKey(1, false);
        var incoming = position.keyInSpatialTangent(1).slice(0),
          outgoing = position.keyOutSpatialTangent(1).slice(0);
        for (var tangentIndex = 0; tangentIndex < incoming.length; tangentIndex += 1) {
          incoming[tangentIndex] = 0;
          outgoing[tangentIndex] = 0;
        }
        incoming[0] = 2;
        incoming[1] = 3;
        outgoing[0] = 4;
        outgoing[1] = 5;
        position.setSpatialTangentsAtKey(1, incoming, outgoing);
        for (var j = 1; j <= comp.numLayers; j += 1) comp.layer(j).selected = false;
        record.sentinel.selected = true;
      });
      var before = encode(snapshot(originalLayer)),
        raw = apply(
          record,
          batch([
            { op: "duplicate", layer: { id: originalLayer.id }, ref: "copy", name: "Existing copy" }
          ])
        ),
        r = refs(raw, "createdRefs"),
        copy = layer(r.copy, comp);
      require(raw.indexOf('"status":"ok"') >= 0, "Existing native duplicate failed");
      check(
        encode(snapshot(originalLayer)) === before,
        "Original exact native content/name/comment/timing/controls preserved " + f
      );
      var copied = snapshot(copy),
        expected = snapshot(originalLayer);
      copied.name = expected.name;
      copied.comment = expected.comment;
      check(
        encode(copied) === encode(expected),
        "Clone retains actual temporal/spatial controls and text " + f
      );
      check(
        copy.index + 1 === originalLayer.index && copy.parent.id === parent.id,
        "Existing direct-above order/parent " + f
      );
      check(
        copy.comment === "User\nTail\nAEMotionAgent:v1 task=duplicate_" + nonce,
        "Only complete owned line replaced; user comment retained " + f
      );
      selection(record);
      var refused = apply(record, batch([{ op: "delete", layer: { id: parent.id } }]));
      check(
        refused.indexOf('"code":"INVALID_VALUE"') >= 0,
        "Parent deletion refuses inherited live children " + f
      );
      // Native preflight snapshots uncached copy properties at the copy's own offset.
      raw = apply(
        record,
        batch([
          { op: "setTiming", layer: { id: originalLayer.id }, timing: { startFrame: 20 } },
          {
            op: "duplicate",
            layer: { id: originalLayer.id },
            ref: "shifted",
            name: "Shifted copy"
          },
          { op: "setTiming", layer: { id: originalLayer.id }, timing: { startFrame: 30 } },
          {
            op: "removeKeyframes",
            layer: { ref: "shifted" },
            path: ["ADBE Transform Group", "ADBE Rotate Z"],
            frames: [20, 35]
          },
          {
            op: "setProperty",
            layer: { ref: "shifted" },
            path: ["ADBE Transform Group", "ADBE Rotate Z"],
            value: 45
          }
        ])
      );
      require(raw.indexOf('"status":"ok"') >= 0, "Ordered native copy offset/removal failed: " +
        raw);
      r = refs(raw, "createdRefs");
      var shifted = layer(r.shifted, comp);
      check(
        near(shifted.startTime, 20 * comp.frameDuration) &&
          near(originalLayer.startTime, 30 * comp.frameDuration) &&
          property(shifted, 3).numKeys === 0 &&
          near(property(shifted, 3).value, 45),
        "Uncached cloned keys ignore subsequent source offset " + f
      );
      selection(record);
      var rev = revision(comp),
        count = comp.numLayers;
      for (var mode = 0; mode < 4; mode += 1) {
        var op = { op: "duplicate", layer: { id: 2147483647 }, ref: "missing", name: "Missing" };
        if (mode === 1)
          op = { op: "duplicate", layer: { ref: "future" }, ref: "missing", name: "Missing" };
        if (mode === 2) op = { op: "duplicate", layer: { id: copy.id }, ref: "bad", name: "" };
        if (mode === 3)
          op = {
            op: "duplicate",
            layer: { id: copy.id },
            ref: "bad",
            name: "Bad",
            copySource: true
          };
        refused = apply(
          record,
          batch([{ op: "rename", layer: { id: originalLayer.id }, name: "Must not run" }, op])
        );
        check(
          refused.indexOf('"status":"error"') >= 0 &&
            refused.indexOf('"operationIndex":1') >= 0 &&
            refused.indexOf('"partialChanges":false') >= 0 &&
            comp.numLayers === count &&
            revision(comp) === rev &&
            originalLayer.name === "Original name",
          "Late malformed/missing clone refuses before earlier edit " + f + "/" + mode
        );
      }
    }
    // A pure clone does not rewrite separated/roving/expression/Source Text state.
    var record = fixture("native-modes", 30000 / 1001),
      comp = record.comp,
      source,
      position,
      text,
      slider,
      markers,
      verifiedSlider = false;
    for (var effectIndex = 0; effectIndex < app.effects.length; effectIndex += 1)
      if (app.effects[effectIndex].matchName === "ADBE Slider Control") verifiedSlider = true;
    require(verifiedSlider &&
      typeof MarkerValue === "function", "Verify native slider/marker APIs before creation");
    write(function () {
      source = comp.layers.addText("First");
      source.comment = "User modes";
      source.name = "Native modes";
      remember(record, source.id);
      text = source.property("ADBE Text Properties").property("ADBE Text Document");
      var doc = text.value;
      text.setValueAtTime(0, doc);
      doc = text.value;
      doc.text = "Second";
      text.setValueAtTime(15 * comp.frameDuration, doc);
      position = property(source, 1);
      position.setValueAtTime(0, [0, 0]);
      position.setValueAtTime(15 * comp.frameDuration, [100, 100]);
      position.setValueAtTime(30 * comp.frameDuration, [200, 0]);
      position.setRovingAtKey(2, true);
      property(source, 4).expression = "47";
      slider = source.property("ADBE Effect Parade").addProperty("ADBE Slider Control").property(1);
      slider.setValueAtTime(0, 10);
      slider.setValueAtTime(15 * comp.frameDuration, 20);
      markers = source.property("ADBE Marker");
      markers.setValueAtTime(0, new MarkerValue("Scratch marker"));
      markers.setValueAtTime(15 * comp.frameDuration, new MarkerValue("Second marker"));
      source.selected = false;
      record.sentinel.selected = true;
    });
    var before = encode(snapshot(source)),
      raw = apply(
        record,
        batch([{ op: "duplicate", layer: { id: source.id }, ref: "modes", name: "Copied modes" }])
      ),
      r = refs(raw, "createdRefs"),
      copy = layer(r.modes, comp);
    require(raw.indexOf('"status":"ok"') >= 0, "Pure native mode clone failed");
    check(
      encode(snapshot(source)) === before &&
        property(copy, 1).keyRoving(2) &&
        property(copy, 4).expression === "47" &&
        property(copy, 4).expressionEnabled,
      "Clone preserves original/roving/expression without rewrite"
    );
    var copiedSlider = copy.property("ADBE Effect Parade").property(1).property(1),
      copiedMarkers = copy.property("ADBE Marker");
    check(
      copiedSlider.numKeys === 2 &&
        near(copiedSlider.keyTime(2), slider.keyTime(2)) &&
        copiedSlider.keyValue(2) === slider.keyValue(2) &&
        copiedMarkers.numKeys === 2 &&
        copiedMarkers.keyValue(1).comment === "Scratch marker" &&
        copiedMarkers.keyValue(2).comment === "Second marker",
      "Native effect/marker keys and comments copied"
    );
    var copiedText = copy.property("ADBE Text Properties").property("ADBE Text Document");
    check(
      copiedText.numKeys === 2 &&
        copiedText.keyValue(1).text === text.keyValue(1).text &&
        copiedText.keyValue(2).text === text.keyValue(2).text,
      "Native keyed Source Text copied"
    );
    selection(record);
    var beforeRevision = revision(comp),
      beforeCount = comp.numLayers,
      refused = apply(
        record,
        batch([
          { op: "duplicate", layer: { id: source.id }, ref: "mustNotCopy", name: "Must not copy" },
          { op: "setText", layer: { ref: "mustNotCopy" }, text: "Refused keyed rewrite" }
        ])
      );
    check(
      refused.indexOf('"code":"INVALID_VALUE"') >= 0 &&
        refused.indexOf('"operationIndex":1') >= 0 &&
        comp.numLayers === beforeCount &&
        revision(comp) === beforeRevision,
      "Cloned keyed-text edit refuses before duplication"
    );
    var separated;
    write(function () {
      separated = comp.layers.addShape();
      separated.comment = "Separated source";
      remember(record, separated.id);
      var position = property(separated, 1);
      position.dimensionsSeparated = true;
      property(separated, 1);
      separated.property("ADBE Transform Group").property("ADBE Position_0").setValueAtTime(0, 20);
      separated
        .property("ADBE Transform Group")
        .property("ADBE Position_0")
        .setValueAtTime(15 * comp.frameDuration, 40);
      separated.selected = false;
      record.sentinel.selected = true;
    });
    raw = apply(
      record,
      batch([
        { op: "duplicate", layer: { id: separated.id }, ref: "separated", name: "Separated copy" }
      ])
    );
    require(raw.indexOf('"status":"ok"') >= 0, "Separated native duplicate failed");
    r = refs(raw, "createdRefs");
    copy = layer(r.separated, comp);
    var originalX = separated.property("ADBE Transform Group").property("ADBE Position_0"),
      copiedX = copy.property("ADBE Transform Group").property("ADBE Position_0");
    check(
      property(copy, 1).dimensionsSeparated &&
        copiedX.numKeys === originalX.numKeys &&
        near(copiedX.keyValue(2), originalX.keyValue(2)) &&
        near(copiedX.keyTime(2), originalX.keyTime(2)),
      "Native separated followers/keys preserved"
    );
    selection(record);
    for (var mode = 0; mode < 1; mode += 1) {
      write(function () {
        separated.locked = true;
      });
      try {
        var count = comp.numLayers,
          rev = revision(comp),
          raw = apply(
            record,
            batch([
              {
                op: "createShape",
                ref: "mustNotCreate",
                name: "Must not create",
                shape: "rect",
                size: [10, 10],
                fill: [1, 0, 0],
                position: [10, 10]
              },
              { op: "duplicate", layer: { id: separated.id }, ref: "guarded", name: "Guarded copy" }
            ])
          );
        check(
          raw.indexOf('"status":"error"') >= 0 &&
            raw.indexOf('"operationIndex":1') >= 0 &&
            raw.indexOf('"partialChanges":false') >= 0 &&
            comp.numLayers === count &&
            revision(comp) === rev,
          "Locked source refusal prevents earlier creation " + mode
        );
      } finally {
        write(function () {
          separated.locked = false;
        });
      }
    }
    var operations = [],
      count = comp.numLayers,
      rev = revision(comp);
    for (var duplicateIndex = 0; duplicateIndex < 101; duplicateIndex += 1)
      operations[operations.length] = {
        op: "duplicate",
        layer: { id: separated.id },
        ref: "copy" + duplicateIndex,
        name: "Budget copy"
      };
    var raw = apply(record, batch(operations));
    check(
      raw.indexOf('"code":"LIMIT_EXCEEDED"') >= 0 &&
        comp.numLayers === count &&
        revision(comp) === rev,
      "All clones count against the native creation budget before mutation"
    );
    for (var reverse = 0; reverse < 2; reverse += 1) {
      var record = fixture("reverse-and-geometry", 30000 / 1001),
        comp = record.comp,
        source;
      if (reverse === 0) {
        write(function () {
          source = comp.layers.addShape();
          source.comment = "Reverse source";
          source.stretch = -100;
          remember(record, source.id);
          property(source, 3).setValueAtTime(0, 10);
          property(source, 3).setValueAtTime(15 * comp.frameDuration, 70);
          source.selected = false;
          record.sentinel.selected = true;
        });
        var before = encode(snapshot(source)),
          raw = apply(
            record,
            batch([
              { op: "duplicate", layer: { id: source.id }, ref: "reverse", name: "Reverse copy" }
            ])
          );
        require(raw.indexOf('"status":"ok"') >= 0, "Reverse native duplicate failed");
        var r = refs(raw, "createdRefs"),
          copy = layer(r.reverse, comp),
          state = snapshot(copy),
          expected = snapshot(source);
        state.name = expected.name;
        state.comment = expected.comment;
        check(
          encode(snapshot(source)) === before &&
            encode(state) === encode(expected) &&
            copy.stretch === -100 &&
            copy.inPoint > copy.outPoint,
          "Actual native reverse endpoints/stretch/keys copied without guesses"
        );
        selection(record);
      } else {
        var geometry = {
          vertices: [
            [-50, -20],
            [50, -20],
            [50, 20]
          ],
          inTangents: [
            [2, 3],
            [-10, 0],
            [0, -10]
          ],
          outTangents: [
            [10, 0],
            [0, 10],
            [7, 8]
          ],
          closed: false
        };
        var raw = apply(
          record,
          batch([
            {
              op: "createShape",
              ref: "path",
              name: "Path",
              shape: "path",
              geometry: geometry,
              fill: [0, 0.5, 1],
              position: [100, 200]
            },
            { op: "duplicate", layer: { ref: "path" }, ref: "pathCopy", name: "Path copy" },
            {
              op: "createShape",
              ref: "polygon",
              name: "Polygon",
              shape: "polygon",
              points: 7,
              radius: 64.5,
              fill: [1, 0, 0],
              position: [300, 400]
            },
            { op: "duplicate", layer: { ref: "polygon" }, ref: "polygonCopy", name: "Polygon copy" }
          ])
        );
        require(raw.indexOf('"status":"ok"') >= 0, "Native geometry duplication failed");
        var r = refs(raw, "createdRefs"),
          source = layer(r.path, comp),
          copy = layer(r.pathCopy, comp),
          a = source
            .property("ADBE Root Vectors Group")
            .property(1)
            .property("ADBE Vectors Group")
            .property("ADBE Vector Shape - Group")
            .property("ADBE Vector Shape").value,
          b = copy
            .property("ADBE Root Vectors Group")
            .property(1)
            .property("ADBE Vectors Group")
            .property("ADBE Vector Shape - Group")
            .property("ADBE Vector Shape").value;
        check(
          encode({
            vertices: a.vertices,
            inTangents: a.inTangents,
            outTangents: a.outTangents,
            closed: a.closed
          }) ===
            encode({
              vertices: b.vertices,
              inTangents: b.inTangents,
              outTangents: b.outTangents,
              closed: b.closed
            }),
          "Editable path vertices/relative handles/open endpoints copied exactly"
        );
        var polygon = layer(r.polygonCopy, comp)
          .property("ADBE Root Vectors Group")
          .property(1)
          .property("ADBE Vectors Group")
          .property("ADBE Vector Shape - Star");
        check(
          polygon.property("ADBE Vector Star Type").value === 2 &&
            polygon.property("ADBE Vector Star Points").value === 7 &&
            near(polygon.property("ADBE Vector Star Outer Radius").value, 64.5),
          "Native polygon mode/point count/fractional radius copied"
        );
        selection(record);
      }
    }
  } catch (error) {
    failed += 1;
    lines[lines.length] =
      error.description || error.message || "Unexpected duplication harness failure";
  } finally {
    $.global.AEMotionAgent = priorHost;
    try {
      cleanup();
      if (originalIds !== undefined) {
        check(ids() === originalIds, "Original project IDs preserved");
        check(app.project.renderQueue.numItems === originalQueue, "Original queue preserved");
        check(
          (app.project.activeItem ? app.project.activeItem.id : null) === originalActive,
          "Original active item preserved"
        );
        for (var i = 1; i <= app.project.numItems; i += 1) {
          var item = app.project.item(i),
            before = original["$" + item.id];
          check(
            before &&
              before.comment === item.comment &&
              before.parentId === item.parentFolder.id &&
              before.selected === !!item.selected &&
              (!(item instanceof CompItem) || before.layers === selected(item)),
            "Original comments/folders/selection preserved"
          );
        }
      }
    } catch (error) {
      failed += 1;
      lines[lines.length] =
        error.description ||
        error.message ||
        "Unsafe duplicate cleanup refused; resources retained";
    }
    if (originalIds !== undefined)
      try {
        evidence(failed === 0 ? "native-complete-cleaned" : "native-complete-failed");
      } catch (error) {
        failed += 1;
        lines[lines.length] = "Final duplicate evidence write failed";
      }
  }
  if (runner)
    runner.report(
      failed === 0,
      passed + " passed, " + failed + " failed; AE " + app.version,
      lines
    );
})();
