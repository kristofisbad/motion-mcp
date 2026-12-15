// Trusted Node-compiled time-op DATA plus fixed handwritten batches; no AI code.
// Stage 17 item 10 (D30): Time Remapping (keys, freeze frame), stretch and
// reverse, sequenced placement and precompose that leaves attributes, each with
// native readback, every refusal and nothing-changed-on-refusal. AE remaps only
// a source with duration, so the remapped, frozen, stretched and kept layers are
// placed comp layers of one owned source comp this harness creates and removes;
// a solid is refused, which the contract needs. The harness also asserts the
// native facts the contracts rely on: Time Remapping is one property on the
// layer, which kinds allow it, AE's default two keys, the bar rule under stretch
// (the visible interval times |new| / |old|), that a remapped layer cannot be
// stretched, and whether precompose that leaves attributes keeps the layer's
// native ID (reported in `movedLayerIds` when it does not). Every item it creates
// is recorded by ID and removed by ID in `finally`, one try/catch per step, so a
// single stale object can never leave anything in the owner's project.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @TIME_OPS_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce = new Date().getTime().toString(36) + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 timeOps=" + nonce,
    scratchIds = [],
    layers = [],
    sourceCompIds = [],
    sourceIds = [],
    observed = [],
    original = {},
    originalIds,
    originalQueue,
    passed = 0,
    failed = 0,
    lines = [],
    compId,
    sourceCompId,
    before,
    raw,
    stage = "setup",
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
  function near(actual, expected, tolerance) {
    return typeof actual === "number" && Math.abs(actual - expected) <= tolerance;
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
      encode({ schemaVersion: 1, requestId: "time_ops_native", method: method, params: params })
    );
  }
  // Every read goes through the native project by ID: precompose and plan edits
  // can invalidate an object this harness still holds.
  function itemById(id) {
    var found = null;
    try {
      found = app.project.itemByID(id);
    } catch (readError) {
      found = null;
    }
    return found;
  }
  function layerById(expectedCompId, id) {
    var layer = null;
    try {
      layer = app.project.layerByID(id);
    } catch (readError) {
      layer = null;
    }
    if (!layer || !layer.containingComp || layer.containingComp.id !== expectedCompId) return null;
    return layer;
  }
  function scratch() {
    var target = itemById(compId);
    require(target instanceof CompItem, "Scratch comp is gone");
    return target;
  }
  function isQueued(id) {
    var idx,
      item = null,
      queued = false;
    try {
      for (idx = 1; idx <= app.project.renderQueue.numItems; idx += 1) {
        item = app.project.renderQueue.item(idx);
        if (item && item.comp && item.comp.id === id) queued = true;
      }
    } catch (queueError) {
      return true;
    }
    return queued;
  }
  function removeItem(id, label) {
    try {
      var target = itemById(id);
      if (!target) return;
      if (target instanceof FolderItem) {
        if (target.numItems > 0) {
          failed += 1;
          lines[lines.length] = label + " still holds items: " + id;
          return;
        }
      } else if (target.usedIn && target.usedIn.length > 0) {
        failed += 1;
        lines[lines.length] = label + " is still used: " + id;
        return;
      }
      if (isQueued(id)) {
        failed += 1;
        lines[lines.length] = label + " is queued; retained: " + id;
        return;
      }
      target.remove();
      if (itemById(id)) {
        failed += 1;
        lines[lines.length] = label + " survived removal: " + id;
      }
    } catch (removeError) {
      failed += 1;
      lines[lines.length] = label + " removal failed: " + id + ": " + errorText(removeError);
    }
  }
  function removeOwnedComp(id, label) {
    try {
      var target = itemById(id);
      if (!target) return;
      if (target.comment !== owner) {
        failed += 1;
        lines[lines.length] = label + " lost its test comment: " + id;
        return;
      }
      removeItem(id, label);
    } catch (removeError) {
      failed += 1;
      lines[lines.length] = label + " removal failed: " + errorText(removeError);
    }
  }
  function removeLayer(expectedCompId, id) {
    try {
      var target = layerById(expectedCompId, id);
      if (target) target.remove();
    } catch (removeError) {
      failed += 1;
      lines[lines.length] = "Layer " + id + " removal failed: " + errorText(removeError);
    }
  }
  function snapshotIds() {
    var values = [],
      idx;
    for (idx = 1; idx <= app.project.numItems; idx += 1)
      values[values.length] = app.project.item(idx).id;
    return values;
  }
  function revision(targetId) {
    var out = call("inspectComp", { compId: targetId }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(out);
    require(out.indexOf('"status":"ok"') >= 0 && match, "Native inspect failed: " + out);
    return match[1];
  }
  function apply(targetId, batch) {
    batch.compId = targetId;
    batch.expectRevision = revision(targetId);
    return call("applyBatch", { batch: batch });
  }
  function handwritten(targetId, operations) {
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "time_ops_existing",
        summary: "Existing-ID time-op check",
        compId: targetId,
        expectRevision: revision(targetId),
        operations: operations
      }
    });
  }
  function ok(out) {
    return out.indexOf('"status":"ok"') >= 0;
  }
  // The host's own error object, not the first characters of the whole reply.
  function hostError(out) {
    var match = /"error":\{[^}]*\}/.exec(out);
    return match ? match[0] : "no error object in " + out.substr(0, 200);
  }
  function numericObject(out, field) {
    var match = new RegExp('"' + field + '":\\{([^}]*)\\}').exec(out),
      result = {},
      pattern = /"([A-Za-z][A-Za-z0-9_-]*)":([0-9]+)/g,
      found;
    require(match, "Missing " + field + ": " + out);
    while ((found = pattern.exec(match[1])) !== null) result[found[1]] = Number(found[2]);
    return result;
  }
  // movedLayerIds keys are native layer IDs, so they start with a digit.
  function movedObject(out, field) {
    var match = new RegExp('"' + field + '":\\{([^}]*)\\}').exec(out),
      result = {},
      pattern = /"([0-9]+)":([0-9]+)/g,
      found;
    require(match, "Missing " + field + ": " + out);
    while ((found = pattern.exec(match[1])) !== null) result[found[1]] = Number(found[2]);
    return result;
  }
  function countKeys(value) {
    var key,
      total = 0;
    for (key in value) if (Object.prototype.hasOwnProperty.call(value, key)) total += 1;
    return total;
  }
  function movedText(value) {
    var key,
      text = "";
    for (key in value)
      if (Object.prototype.hasOwnProperty.call(value, key)) text += key + "->" + value[key] + " ";
    return text;
  }
  function idList(out, field) {
    var match = new RegExp('"' + field + '":\\[([0-9,]*)\\]').exec(out),
      parts,
      result = [],
      idx;
    require(match, "Missing " + field + ": " + out);
    parts = match[1].length > 0 ? match[1].split(",") : [];
    for (idx = 0; idx < parts.length; idx += 1) result[result.length] = Number(parts[idx]);
    return result;
  }
  function writeFixture(run) {
    app.beginUndoGroup("Motion MCP timeOps fixture");
    try {
      return run();
    } finally {
      app.endUndoGroup();
    }
  }
  // The harness's own plates own their footage without the plan ownership
  // marker, so record that footage ID at creation: cleanup removes it by ID even
  // when an assertion throws before the plate is removed.
  function ownSolid(fill, name) {
    var target = scratch(),
      plate = target.layers.addSolid(fill, name, 160, 90, 1, target.duration);
    if (plate.source) sourceIds[sourceIds.length] = plate.source.id;
    layers[layers.length] = { comp: compId, layer: plate.id };
    return plate;
  }
  // A handwritten layer is tracked by its own ID: no cleanup step holds a layer
  // object a later edit can invalidate.
  function track(layer) {
    layers[layers.length] = { comp: compId, layer: layer.id };
    return layer;
  }
  function refused(operations, code, label) {
    var out;
    before = revision(compId);
    out = handwritten(compId, operations);
    check(
      out.indexOf('"code":"' + code + '"') >= 0 &&
        out.indexOf('"partialChanges":false') >= 0 &&
        revision(compId) === before,
      label + " refused before mutation: " + hostError(out)
    );
  }
  function errorText(err) {
    if (!err) return "unknown";
    if (typeof err.description === "string" && err.description.length > 0) return err.description;
    if (typeof err.message === "string" && err.message.length > 0) return err.message;
    return String(err);
  }
  function fixture(name) {
    var idx;
    for (idx = 0; idx < fixtures.length; idx += 1)
      if (fixtures[idx].name === name) return fixtures[idx];
    throw new Error("Missing fixture " + name);
  }
  // The compiled plans carry a placeholder source comp id: bind the owned source
  // comp this harness created before applying them (the sequence fixture places
  // no comp).
  function bindSource(name) {
    var operations = fixture(name).batch.operations,
      idx;
    for (idx = 0; idx < operations.length; idx += 1)
      if (operations[idx].op === "placeComp") operations[idx].comp = sourceCompId;
    return fixture(name);
  }
  function run(name) {
    var out = apply(compId, bindSource(name).batch),
      created = ok(out) ? idList(out, "createdLayerIds") : [];
    check(ok(out), "Fixture " + name + " applied: " + hostError(out));
    observed[observed.length] = name + " created " + created.join(",");
    return { out: out, created: created };
  }
  // Time Remapping is one property directly on the layer (AE 26.5: matchName
  // "ADBE Time Remapping", the same property layer.timeRemap returns); there is
  // no ADBE Time Remap child and no group.
  function remap(layer) {
    var property = layer ? remapPropertyOf(layer) : null;
    return property && property.canVaryOverTime === true ? property : null;
  }
  function remapPropertyOf(layer, name) {
    var property = null;
    try {
      property = layer.property(name === undefined ? "ADBE Time Remapping" : name);
    } catch (readError) {
      property = null;
    }
    if (!property && (name === undefined || name === "ADBE Time Remapping") && layer.timeRemap)
      property = layer.timeRemap;
    return property;
  }
  function hold(property, index) {
    return (
      property.keyOutInterpolationType(index) === KeyframeInterpolationType.HOLD &&
      property.keyInInterpolationType(index) === KeyframeInterpolationType.HOLD
    );
  }
  // Cleanup: every step stands alone, every recorded item is re-resolved by ID
  // and nothing aborts the rest. Comps go before the comps and footage they use.
  function cleanupStep(run) {
    try {
      run();
    } catch (stepError) {
      failed += 1;
      lines[lines.length] = "Cleanup step failed: " + errorText(stepError);
    }
  }
  function cleanup() {
    var idx, list, left;
    cleanupStep(function () {
      for (idx = layers.length - 1; idx >= 0; idx -= 1)
        removeLayer(layers[idx].comp, layers[idx].layer);
    });
    cleanupStep(function () {
      for (idx = scratchIds.length - 1; idx >= 0; idx -= 1)
        removeOwnedComp(scratchIds[idx], "Scratch comp");
    });
    // Comps the plans created carry the plan ownership marker and are unused
    // once the comp holding their layers is gone.
    cleanupStep(function () {
      list = snapshotIds();
      for (idx = list.length - 1; idx >= 0; idx -= 1) {
        left = itemById(list[idx]);
        if (
          left &&
          left instanceof CompItem &&
          !original["$" + left.id] &&
          /(^|\n)AEMotionAgent:v1 task=/.test(left.comment)
        )
          removeItem(left.id, "Plan comp");
      }
    });
    // The harness's own source comps carry its test comment, not the plan marker.
    cleanupStep(function () {
      for (idx = sourceCompIds.length - 1; idx >= 0; idx -= 1)
        removeOwnedComp(sourceCompIds[idx], "Harness source comp");
    });
    // Every solid the harness created itself: its footage has no ownership marker.
    cleanupStep(function () {
      for (idx = sourceIds.length - 1; idx >= 0; idx -= 1)
        removeItem(sourceIds[idx], "Harness solid footage");
    });
    // Plan-created solid footage carries the ownership marker and is unused now.
    cleanupStep(function () {
      list = snapshotIds();
      for (idx = list.length - 1; idx >= 0; idx -= 1) {
        left = itemById(list[idx]);
        if (
          left &&
          left instanceof FootageItem &&
          !original["$" + left.id] &&
          /(^|\n)AEMotionAgent:v1 task=/.test(left.comment)
        )
          removeItem(left.id, "Plan footage");
      }
    });
    // Any folder that did not exist at start and is empty again: AE creates its
    // Solids folder on demand for the harness's own plates.
    cleanupStep(function () {
      list = snapshotIds();
      for (idx = list.length - 1; idx >= 0; idx -= 1) {
        left = itemById(list[idx]);
        if (left && left instanceof FolderItem && left.numItems === 0 && !original["$" + left.id])
          removeItem(left.id, "Folder");
      }
    });
  }
  try {
    require(runner &&
      runner.unattended &&
      app.project &&
      /^2[67]\./.test(app.version), "Guarded existing AE 2026 or 2027 required");
    require(fixtures.length >= 5, "Generate the trusted time-op fixtures first");
    require(app.project.numItems <= 10000, "Bounded harness inventory");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    for (i = 1; i <= app.project.numItems; i += 1) {
      var entry = app.project.item(i);
      original["$" + entry.id] = { comment: entry.comment, parentId: entry.parentFolder.id };
    }
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));

    // Scratch comp: 1920x1080, 30 fps, 2 s (60 frames), plus the owned source
    // comp the time-op fixtures place (same 30 fps and length, one shape layer,
    // so it creates no additional project items).
    writeFixture(function () {
      var target = app.project.items.addComp("Motion MCP timeOps " + nonce, 1920, 1080, 1, 2, 30),
        source = app.project.items.addComp(
          "Motion MCP timeOps source " + nonce,
          640,
          360,
          1,
          2,
          30
        );
      target.comment = owner;
      compId = target.id;
      scratchIds[scratchIds.length] = target.id;
      source.comment = owner;
      source.layers.addShape();
      sourceCompId = source.id;
      sourceCompIds[sourceCompIds.length] = source.id;
    });
    require(itemById(compId) instanceof CompItem, "Scratch comp created");
    require(itemById(sourceCompId) instanceof CompItem, "Source comp created");

    stage = "1 native facts";
    // 1. Native facts the contracts rely on: the remapping property and kinds.
    writeFixture(function () {
      var target = scratch(),
        plate = ownSolid([0.2, 0.3, 0.4], "Facts plate"),
        label = target.layers.addText("Facts"),
        shape = target.layers.addShape(),
        placed = track(target.layers.add(itemById(sourceCompId))),
        solidProperty = remapPropertyOf(plate),
        property = remapPropertyOf(placed),
        child = remapPropertyOf(placed, "ADBE Time Remap"),
        ownProperty = false;
      // layer.timeRemap is that same property; read it while the switch is on so
      // the comparison never depends on a disabled property. Scripting may hand
      // out a fresh wrapper per access, so compare matchNames, not identity.
      placed.timeRemapEnabled = true;
      ownProperty = !!placed.timeRemap && placed.timeRemap.matchName === "ADBE Time Remapping";
      placed.timeRemapEnabled = false;
      observed[observed.length] =
        "facts canSet solid=" +
        plate.canSetTimeRemapEnabled +
        " precomp=" +
        placed.canSetTimeRemapEnabled +
        " text=" +
        label.canSetTimeRemapEnabled +
        " shape=" +
        shape.canSetTimeRemapEnabled +
        " solidProperty=" +
        (solidProperty ? solidProperty.matchName : "none") +
        " property=" +
        (property ? property.matchName : "none") +
        " type=" +
        (property ? property.propertyType : -1) +
        " child=" +
        (child ? child.matchName : "none") +
        " ownProperty=" +
        ownProperty +
        " stretch=" +
        placed.stretch +
        " remap=" +
        placed.timeRemapEnabled;
      // AE remaps only a source with duration: a solid's source is one frame.
      check(plate.canSetTimeRemapEnabled === false, "A solid layer cannot be time-remapped");
      check(placed.canSetTimeRemapEnabled === true, "A comp layer can be time-remapped");
      check(label.canSetTimeRemapEnabled === false, "A text layer cannot be time-remapped");
      check(shape.canSetTimeRemapEnabled === false, "A shape layer cannot be time-remapped");
      check(!!property, 'layer.property("ADBE Time Remapping") resolves on a comp layer');
      check(
        property && property.matchName === "ADBE Time Remapping",
        "Remapping property matchName"
      );
      check(
        property && property.propertyType === PropertyType.PROPERTY,
        "Time Remapping is a property, not a group"
      );
      check(ownProperty, "layer.timeRemap is the Time Remapping property");
      check(child === null, "There is no ADBE Time Remap child group");
      check(property && property.canVaryOverTime === true, "The remapping property is keyable");
      check(placed.stretch === 100, "AE's default stretch is 100%");
      check(placed.timeRemapEnabled === false, "Remapping starts switched off");
    });

    stage = "1b stretch rule and precompose ID probe";
    // 1b. Native rules the contract states: how the bar moves under stretch, that
    // a remapped layer refuses a stretch, and whether precompose that leaves
    // attributes keeps the layer's native ID.
    writeFixture(function () {
      var target = scratch(),
        probeOut = handwritten(compId, [
          {
            op: "placeComp",
            ref: "bar",
            comp: sourceCompId,
            name: "Bar probe",
            position: [960, 540],
            startFrame: 0,
            above: null
          }
        ]),
        barLayer = ok(probeOut) ? layerById(compId, idList(probeOut, "createdLayerIds")[0]) : null,
        bar = barLayer ? barLayer.outPoint - barLayer.inPoint : 0,
        frame = target.frameDuration;
      check(
        ok(probeOut) && barLayer !== null,
        "Stretch probe layer placed: " + hostError(probeOut)
      );
      if (barLayer) {
        var halfBar, quarterBar, reversedBar, restoredBar;
        // Every step stays at or below the comp duration, so a native clamp of a
        // layer's bar to the comp end cannot hide the stretch rule.
        barLayer.stretch = 50;
        halfBar = barLayer.outPoint - barLayer.inPoint;
        check(
          near(halfBar, bar * 0.5, frame * 0.5) && near(barLayer.inPoint, 0, frame * 0.5),
          "50% stretch halves the bar and keeps the in-point (AE's |new| / |old| rule)"
        );
        barLayer.stretch = 25;
        quarterBar = barLayer.outPoint - barLayer.inPoint;
        check(near(quarterBar, halfBar * 0.5, frame * 0.5), "50% to 25% halves the bar again");
        barLayer.stretch = -100;
        // Raw native stretch: a negative percent reads back reversed (in > out)
        // and the length scales by |new| / |old|. Where AE anchors the rescale
        // is only recorded here; the host shifts the start so the bar keeps its
        // earlier edge, which section 4 asserts.
        reversedBar = barLayer.outPoint - barLayer.inPoint;
        observed[observed.length] =
          "raw -100 start " +
          barLayer.startTime +
          " in " +
          barLayer.inPoint +
          " out " +
          barLayer.outPoint;
        check(
          near(reversedBar, -bar, frame * 0.5),
          "25% to -100% reverses (in > out) and quadruples the 25% bar"
        );
        barLayer.stretch = 100;
        restoredBar = barLayer.outPoint - barLayer.inPoint;
        observed[observed.length] =
          "raw 100 start " +
          barLayer.startTime +
          " in " +
          barLayer.inPoint +
          " out " +
          barLayer.outPoint;
        check(near(restoredBar, bar, frame * 0.5), "100% restores the source bar");
        observed[observed.length] =
          "stretch rule bar " +
          bar +
          " at 50% " +
          halfBar +
          " at 25% " +
          quarterBar +
          " at -100% " +
          reversedBar +
          " at 100% " +
          restoredBar;
        // Two facts this harness only records, never asserts: what AE does to a
        // bar past the comp end, and what a raw stretch does to a remapped layer.
        try {
          barLayer.stretch = 200;
          observed[observed.length] =
            "stretch past comp end bar " +
            (barLayer.outPoint - barLayer.inPoint) +
            " comp " +
            target.duration;
          barLayer.stretch = 100;
          barLayer.timeRemapEnabled = true;
          barLayer.stretch = 50;
          observed[observed.length] =
            "remapped stretch bar " +
            (barLayer.outPoint - barLayer.inPoint) +
            " in " +
            barLayer.inPoint;
          barLayer.stretch = 100;
          barLayer.timeRemapEnabled = false;
        } catch (probeError) {
          observed[observed.length] = "stretch probe failed: " + errorText(probeError);
          try {
            barLayer.timeRemapEnabled = false;
          } catch (resetError) {
            observed[observed.length] += "; reset failed: " + errorText(resetError);
          }
        }
        refused(
          [
            { op: "setTimeRemap", layer: { id: barLayer.id }, enabled: true, keys: null },
            { op: "setTimeStretch", layer: { id: barLayer.id }, percent: 50 }
          ],
          "UNSUPPORTED",
          "Stretching a remapped layer in one batch"
        );
        refused(
          [
            { op: "freezeFrame", layer: { id: barLayer.id }, frame: 3 },
            { op: "setTimeStretch", layer: { id: barLayer.id }, percent: 50 }
          ],
          "UNSUPPORTED",
          "Stretching a frozen layer in one batch"
        );
      } else failed += 1;
      // Does "leave all attributes" keep the layer's native ID? Ask AE through
      // the host: place one comp layer, precompose exactly that layer and read the
      // ref plus movedLayerIds back.
      var idOut = handwritten(compId, [
        {
          op: "placeComp",
          ref: "idProbe",
          comp: sourceCompId,
          name: "ID probe",
          position: [960, 540],
          startFrame: 0,
          above: null
        },
        {
          op: "precompose",
          layers: [{ ref: "idProbe" }],
          ref: "idProbeKept",
          name: "ID probe comp",
          moveAttributes: false
        }
      ]);
      if (ok(idOut)) {
        var placedId = idList(idOut, "createdLayerIds")[0],
          keptRefs = numericObject(idOut, "createdRefs"),
          keptMoved = movedObject(idOut, "movedLayerIds"),
          keptLayer = keptRefs.idProbeKept ? layerById(compId, keptRefs.idProbeKept) : null,
          sameId = countKeys(keptMoved) === 0;
        observed[observed.length] =
          "precompose keep ID placed " +
          placedId +
          " ref " +
          keptRefs.idProbeKept +
          " moved " +
          movedText(keptMoved) +
          " oldResolves " +
          (layerById(compId, placedId) !== null);
        check(keptLayer !== null, "A kept layer resolves by the ID the host reports");
        check(
          sameId
            ? keptRefs.idProbeKept === placedId
            : keptMoved[String(placedId)] === keptRefs.idProbeKept,
          sameId
            ? "Leave-attributes keeps the layer's native ID"
            : "Leave-attributes replaces the native ID and reports it in movedLayerIds"
        );
        check(
          (layerById(compId, placedId) !== null) === sameId,
          sameId
            ? "The former native ID still resolves after leave-attributes"
            : "The former native ID no longer resolves after leave-attributes"
        );
      } else check(false, "ID probe precompose applied: " + hostError(idOut));
    });

    stage = "2 remap keys";
    // 2. Compiled plan: keys replace AE's default two keys, hold on the middle.
    raw = run("timeRemapKeys");
    if (raw.created.length > 0) {
      var remapped = layerById(compId, raw.created[0]),
        keys = remap(remapped);
      check(
        remapped !== null && remapped.source instanceof CompItem,
        "The remapped layer's source is the placed comp"
      );
      check(
        remapped !== null && remapped.timeRemapEnabled === true,
        "Remapping is enabled after setTimeRemap"
      );
      check(keys && keys.numKeys === 3, "The three requested keys replace AE's default two");
      if (keys && keys.numKeys === 3) {
        observed[observed.length] =
          "remap keys " +
          keys.keyTime(1) +
          " " +
          keys.keyTime(2) +
          " " +
          keys.keyTime(3) +
          " values " +
          keys.keyValue(1) +
          " " +
          keys.keyValue(2) +
          " " +
          keys.keyValue(3);
        check(near(keys.keyTime(1), 0, 0.0001), "First remap key at comp frame 0");
        check(near(keys.keyTime(2), 20 / 30, 0.0001), "Second remap key at comp frame 20");
        check(near(keys.keyTime(3), 50 / 30, 0.0001), "Third remap key at comp frame 50");
        check(near(keys.keyValue(1), 6 / 30, 0.0001), "First key shows source frame 6");
        check(near(keys.keyValue(2), 1, 0.0001), "Second key shows source frame 30");
        check(near(keys.keyValue(3), 12 / 30, 0.0001), "Third key shows source frame 12");
        check(hold(keys, 2), "The hold key is native hold on both sides");
        check(
          keys.keyOutInterpolationType(1) === KeyframeInterpolationType.LINEAR,
          "A linear key stays linear"
        );
      }
      var remapId = raw.created[0],
        cycled = handwritten(compId, [
          { op: "setTimeRemap", layer: { id: remapId }, enabled: false, keys: null },
          { op: "setTimeRemap", layer: { id: remapId }, enabled: true, keys: null }
        ]);
      check(ok(cycled), "Disable then enable remapping applies: " + hostError(cycled));
      remapped = layerById(compId, remapId);
      keys = remap(remapped);
      observed[observed.length] = "default keys " + (keys ? keys.numKeys : -1);
      check(keys && keys.numKeys === 2, "Enabling remapping makes AE create two default keys");
      check(
        ok(
          handwritten(compId, [
            { op: "setTimeRemap", layer: { id: remapId }, enabled: false, keys: null }
          ])
        ),
        "Disabling remapping applies"
      );
      remapped = layerById(compId, remapId);
      check(
        remapped !== null && remapped.timeRemapEnabled === false,
        "Remapping is off after enabled: false"
      );
    } else failed += 1;

    stage = "3 freeze frame";
    // 3. Compiled plan: freeze frame leaves one hold key at the in-point.
    raw = run("freezeFrame");
    if (raw.created.length > 0) {
      var frozen = layerById(compId, raw.created[0]);
      keys = remap(frozen);
      check(frozen !== null && frozen.timeRemapEnabled === true, "Freeze frame enables remapping");
      check(keys && keys.numKeys === 1, "Freeze frame leaves exactly one key");
      if (frozen && keys && keys.numKeys === 1) {
        observed[observed.length] =
          "freeze key " + keys.keyTime(1) + " value " + keys.keyValue(1) + " in " + frozen.inPoint;
        check(near(keys.keyTime(1), frozen.inPoint, 0.0001), "The frozen key sits at the in-point");
        check(near(keys.keyValue(1), 12 / 30, 0.0001), "The frozen key shows source frame 12");
        check(hold(keys, 1), "The frozen key is a native hold key");
      }
      check(
        ok(handwritten(compId, [{ op: "freezeFrame", layer: { id: raw.created[0] }, frame: 3 }])),
        "Re-freezing applies"
      );
      frozen = layerById(compId, raw.created[0]);
      keys = remap(frozen);
      check(keys && keys.numKeys === 1, "Re-freezing replaces the keys, leaving one");
      check(keys && near(keys.keyValue(1), 0.1, 0.0001), "The re-frozen key shows source frame 3");
    } else failed += 1;

    stage = "4 stretch plan";
    // 4. Compiled plan: stretch keeps the in-point and rescales the bar by
    // |new| / |old| percent, so 50% halves the 2 s bar to 1 s.
    raw = run("timeStretch");
    if (raw.created.length > 0) {
      var stretched = layerById(compId, raw.created[0]);
      observed[observed.length] =
        "stretch " +
        (stretched ? stretched.stretch : -1) +
        " in " +
        (stretched ? stretched.inPoint : -1) +
        " out " +
        (stretched ? stretched.outPoint : -1) +
        " comp " +
        scratch().duration;
      check(
        stretched !== null && near(stretched.stretch, 50, 0.0001),
        "The layer reads back 50% stretch"
      );
      check(stretched !== null && near(stretched.inPoint, 0, 0.0001), "Stretch keeps the in-point");
      check(
        stretched !== null && near(stretched.outPoint, 1, 0.01),
        "50% halves the 2 s bar to 1 s"
      );
      check(
        ok(
          handwritten(compId, [
            { op: "setTimeStretch", layer: { id: raw.created[0] }, percent: -100 }
          ])
        ),
        "Negative stretch applies"
      );
      stretched = layerById(compId, raw.created[0]);
      observed[observed.length] =
        "reversed stretch " +
        stretched.stretch +
        " in " +
        stretched.inPoint +
        " out " +
        stretched.outPoint;
      check(near(stretched.stretch, -100, 0.0001), "The layer reads back -100% stretch");
      check(
        near(stretched.inPoint, 2, 0.01) && near(stretched.outPoint, 0, 0.01),
        "Reversing 50% to -100% keeps the earlier edge at 0 and doubles the bar back to 2 s (in 2 > out 0)"
      );
      // 25% (from -100%) quarters the 2 s bar to 0.5 s: a step that stays far
      // inside the comp duration, so a native clamp to the comp end cannot pass
      // for the rule.
      check(
        ok(
          handwritten(compId, [
            { op: "setTimeStretch", layer: { id: raw.created[0] }, percent: 25 }
          ])
        ),
        "25% stretch applies"
      );
      stretched = layerById(compId, raw.created[0]);
      observed[observed.length] =
        "25% start " +
        stretched.startTime +
        " in " +
        stretched.inPoint +
        " out " +
        stretched.outPoint;
      check(
        near(stretched.inPoint, 0, 0.01) && near(stretched.outPoint, 0.5, 0.01),
        "-100% to 25% keeps the earlier edge and quarters the 2 s bar to 0.5 s"
      );
      refused(
        [{ op: "offsetKeys", layer: { id: raw.created[0] }, frames: 2 }],
        "UNSUPPORTED",
        "Key retiming on a stretched layer"
      );
      check(
        ok(
          handwritten(compId, [
            { op: "setTimeStretch", layer: { id: raw.created[0] }, percent: 100 }
          ])
        ),
        "Resetting the stretch applies"
      );
      stretched = layerById(compId, raw.created[0]);
      check(
        near(stretched.inPoint, 0, 0.01) && near(stretched.outPoint, 2, 0.01),
        "100% returns the 2 s bar"
      );
      check(near(stretched.startTime, 0, 0.01), "The start is back at 0 after 100%");
      // Key retiming needs keys: key opacity, then move them by two frames.
      check(
        ok(
          handwritten(compId, [
            {
              op: "setKeyframes",
              layer: { id: raw.created[0] },
              path: ["ADBE Transform Group", "ADBE Opacity"],
              keys: [
                { frame: 0, value: 100, interpolation: "linear" },
                { frame: 30, value: 40, interpolation: "linear" }
              ]
            }
          ])
        ),
        "Keying the stretched layer applies"
      );
      check(
        ok(handwritten(compId, [{ op: "offsetKeys", layer: { id: raw.created[0] }, frames: 2 }])),
        "Key retiming works again once the stretch is reset"
      );
      stretched = layerById(compId, raw.created[0]);
      var opacityKeys = stretched.property("ADBE Transform Group").property("ADBE Opacity");
      observed[observed.length] =
        "retimed opacity keys " + opacityKeys.keyTime(1) + " " + opacityKeys.keyTime(2);
      check(
        opacityKeys.numKeys === 2 && near(opacityKeys.keyTime(1), 2 / 30, 0.0001),
        "Offset keys moved the first opacity key by two frames"
      );
    } else failed += 1;

    stage = "5 sequence";
    // 5. The bars a sequence places: 0..10 then 9..14 for one frame of overlap.
    raw = run("sequenceSteps");
    if (raw.created.length > 1) {
      var firstBar = layerById(compId, raw.created[0]),
        secondBar = layerById(compId, raw.created[1]);
      observed[observed.length] =
        "sequence bars " +
        firstBar.inPoint +
        "/" +
        firstBar.outPoint +
        " " +
        secondBar.inPoint +
        "/" +
        secondBar.outPoint;
      check(near(firstBar.inPoint, 0, 0.0001), "The first bar starts at frame 0");
      check(near(firstBar.outPoint, 10 / 30, 0.0001), "The first bar ends at frame 10");
      check(
        near(secondBar.inPoint, 9 / 30, 0.0001),
        "The second bar starts where the first ends, minus one frame of overlap"
      );
      check(
        near(secondBar.outPoint, 14 / 30, 0.0001),
        "The second bar keeps its own 5-frame length"
      );
    } else failed += 1;

    stage = "6 precompose keep";
    // 6. Precompose that leaves attributes keeps the layer, reports its ID and its
    // keys. The host resolves the layer again after the native call, so a changed
    // native ID arrives in movedLayerIds instead of a stale object.
    raw = run("precomposeKept");
    var keptRefs = ok(raw.out) ? numericObject(raw.out, "createdRefs") : {},
      keptComps = ok(raw.out) ? numericObject(raw.out, "createdCompRefs") : {},
      keptMoved = ok(raw.out) ? movedObject(raw.out, "movedLayerIds") : {},
      keptLayer = keptRefs.kept ? layerById(compId, keptRefs.kept) : null,
      keptComp = keptComps.kept ? itemById(keptComps.kept) : null;
    observed[observed.length] =
      "kept layer " +
      keptRefs.kept +
      " comp " +
      keptComps.kept +
      " moved " +
      movedText(keptMoved) +
      " error " +
      (ok(raw.out) ? "none" : hostError(raw.out));
    check(keptLayer !== null, "The kept layer still resolves by its ID");
    check(keptComp instanceof CompItem, "A new comp was created for the kept layer");
    // The placed layer's own ID is reported as created; leave-attributes either
    // keeps it or replaces it, and movedLayerIds must say which.
    var keptSameId = countKeys(keptMoved) === 0;
    check(
      ok(raw.out) &&
        raw.created.length === 1 &&
        (keptSameId
          ? keptRefs.kept === raw.created[0]
          : keptMoved[String(raw.created[0])] === keptRefs.kept),
      "The kept layer's reported ID matches the native ID mapping: " + movedText(keptMoved)
    );
    if (keptLayer && keptComp) {
      check(keptLayer.source instanceof CompItem, "The kept layer's source is now a comp");
      check(keptLayer.source && keptLayer.source.id === keptComp.id, "It points at the new comp");
      check(keptLayer.name === "Kept and renamed", "A later operation in the plan edited it");
      check(keptLayer.timeRemapEnabled === true, "Leave-attributes keeps Time Remapping on");
      var keptKeys = remap(keptLayer);
      observed[observed.length] =
        "kept bar " +
        keptLayer.inPoint +
        "/" +
        keptLayer.outPoint +
        " keys " +
        (keptKeys ? keptKeys.numKeys : -1);
      check(keptKeys && keptKeys.numKeys === 2, "Leave-attributes keeps its remapping keys");
      check(
        keptLayer.outPoint - keptLayer.inPoint >= 40 / 30 - 0.01,
        "Leave-attributes keeps the layer's bar past its last remap key"
      );
      check(keptComp.numLayers === 1, "The new comp holds one layer");
      check(
        ok(
          handwritten(compId, [
            {
              op: "setKeyframes",
              layer: { id: keptLayer.id },
              path: ["ADBE Transform Group", "ADBE Opacity"],
              keys: [{ frame: 0, value: 100, interpolation: "linear" }]
            }
          ])
        ),
        "The kept layer still takes later edits"
      );
    } else failed += 1;

    stage = "7 refusals";
    // 7. Refusals: each leaves the comp's revision unchanged and writes nothing.
    // AE remaps only a layer whose source has duration, so a solid is refused
    // natively; the frame-bound refusals need a layer that could be remapped.
    writeFixture(function () {
      var target = scratch(),
        plate = ownSolid([0.3, 0.3, 0.6], "Refusal plate"),
        second = ownSolid([0.6, 0.3, 0.3], "Refusal plate 2"),
        screen = track(target.layers.add(itemById(sourceCompId))),
        screenId = screen.id,
        label = track(target.layers.addText("No remap")),
        shape = track(target.layers.addShape()),
        locked = ownSolid([0.3, 0.6, 0.3], "Locked plate"),
        threeD = ownSolid([0.5, 0.5, 0.5], "3D plate");
      threeD.threeDLayer = true;
      refused(
        [{ op: "setTimeRemap", layer: { id: plate.id }, enabled: true, keys: null }],
        "UNSUPPORTED",
        "Remapping a solid layer"
      );
      refused(
        [{ op: "freezeFrame", layer: { id: second.id }, frame: 3 }],
        "UNSUPPORTED",
        "Freezing a solid layer"
      );
      refused(
        [{ op: "setTimeRemap", layer: { id: label.id }, enabled: true, keys: null }],
        "UNSUPPORTED",
        "Remapping a text layer"
      );
      refused(
        [{ op: "setTimeRemap", layer: { id: shape.id }, enabled: true, keys: null }],
        "UNSUPPORTED",
        "Remapping a shape layer"
      );
      // No null-layer case here: `nullLayer` is read-only in scripting and
      // addNull() creates a "Null 1" solid item of its own, so a native null
      // cannot be made without leaving project items. A null's source is a
      // solid, which the solid cases above already cover natively; the host
      // refuses every layer whose canSetTimeRemapEnabled is false.
      refused(
        [{ op: "freezeFrame", layer: { id: threeD.id }, frame: 3 }],
        "UNSUPPORTED",
        "Freezing a 3D layer"
      );
      refused(
        [
          {
            op: "setTimeRemap",
            layer: { id: screenId },
            enabled: false,
            keys: [{ frame: 0, sourceFrame: 0, interpolation: "linear" }]
          }
        ],
        "INVALID_VALUE",
        "Remapping keys while disabled"
      );
      // frame is a source frame, bounded natively (10800 s), not by this comp.
      refused(
        [{ op: "freezeFrame", layer: { id: screenId }, frame: 10800 * 30 + 1 }],
        "INVALID_VALUE",
        "Freezing a source frame past the native bound"
      );
      refused(
        [
          {
            op: "setTimeRemap",
            layer: { id: screenId },
            enabled: true,
            keys: [{ frame: 0, sourceFrame: 10800 * 30 + 1, interpolation: "linear" }]
          }
        ],
        "INVALID_VALUE",
        "A source frame beyond 10800 seconds"
      );
      refused(
        [{ op: "setTimeStretch", layer: { id: plate.id }, percent: 0 }],
        "INVALID_VALUE",
        "A zero stretch"
      );
      refused(
        [
          {
            op: "precompose",
            layers: [{ id: plate.id }, { id: second.id }],
            ref: "keptBoth",
            name: "Kept both",
            moveAttributes: false
          }
        ],
        "INVALID_VALUE",
        "Leaving attributes on two layers"
      );
      refused(
        [
          {
            op: "precompose",
            layers: [{ id: label.id }],
            ref: "keptText",
            name: "Kept text",
            moveAttributes: false
          }
        ],
        "UNSUPPORTED",
        "Leaving attributes on a text layer"
      );
      refused(
        [
          {
            op: "precompose",
            layers: [{ id: shape.id }],
            ref: "keptShape",
            name: "Kept shape",
            moveAttributes: false
          }
        ],
        "UNSUPPORTED",
        "Leaving attributes on a shape layer"
      );
      locked.locked = true;
      refused(
        [{ op: "setTimeStretch", layer: { id: locked.id }, percent: 50 }],
        "LAYER_LOCKED",
        "Stretching a locked layer"
      );
      locked.locked = false;
      // Where AE anchors a stretch is not modelled, so a later timing edit of the
      // same layer in one batch refuses before anything changes.
      refused(
        [
          { op: "setTimeStretch", layer: { id: screenId }, percent: 50 },
          { op: "setTiming", layer: { id: screenId }, timing: { startFrame: 3 } }
        ],
        "UNSUPPORTED",
        "Retiming a layer stretched in the same batch"
      );
      // The same operations work on the placed comp layer once they are valid:
      // stretch first, then remapping, then the freeze frame.
      var fine = handwritten(compId, [
        { op: "setTimeStretch", layer: { id: screenId }, percent: 50 },
        { op: "setTimeRemap", layer: { id: screenId }, enabled: true, keys: null },
        { op: "freezeFrame", layer: { id: screenId }, frame: 4 }
      ]);
      check(ok(fine), "Stretch, remap and freeze together in one batch: " + hostError(fine));
      screen = layerById(compId, screenId);
      observed[observed.length] =
        "combined batch stretch " +
        (screen ? screen.stretch : -1) +
        " in " +
        (screen ? screen.inPoint : -1) +
        " out " +
        (screen ? screen.outPoint : -1) +
        " remap " +
        (screen ? screen.timeRemapEnabled : "none");
      var screenKeys = remap(screen);
      check(screenKeys && screenKeys.numKeys === 1, "The freeze frame won after the remap enable");
      // A remapped layer cannot be stretched: AE takes its duration from the keys.
      refused(
        [{ op: "setTimeStretch", layer: { id: screenId }, percent: 50 }],
        "UNSUPPORTED",
        "Stretching a remapped layer"
      );
    });
  } catch (error) {
    failed += 1;
    lines[lines.length] = "Stage " + stage + " threw: " + errorText(error);
  } finally {
    try {
      writeFixture(function () {
        cleanup();
      });
    } catch (cleanError) {
      failed += 1;
      lines[lines.length] = errorText(cleanError);
    }
    $.global.AEMotionAgent = priorHost;
  }
  if (typeof originalIds === "string") {
    check(
      ids() === originalIds && app.project.renderQueue.numItems === originalQueue,
      "Original project inventory/queue preserved"
    );
    for (i = 1; i <= app.project.numItems; i += 1) {
      var after = app.project.item(i),
        prior = original["$" + after.id];
      check(
        prior && after.comment === prior.comment && after.parentFolder.id === prior.parentId,
        "Original project item metadata preserved " +
          after.id +
          " " +
          after.typeName +
          " " +
          after.name
      );
    }
  }
  var evidence = new File(new File($.fileName).parent.fullName + "/time-ops-native-readback.txt");
  evidence.encoding = "UTF-8";
  if (evidence.open("w")) {
    evidence.write(observed.concat(lines).join("\n") + "\n");
    evidence.close();
  }
  runner.report(failed === 0, passed + " passed, " + failed + " failed; AE " + app.version, lines);
})();
