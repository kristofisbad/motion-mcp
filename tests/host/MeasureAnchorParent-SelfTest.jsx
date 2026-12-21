// Trusted Node-compiled measure/centerAnchor/setParent DATA plus native checks; no AI code.
// Covers: inspectLayers(measureFrame) on rotated/scaled/parented chain, text and 3D (null),
// centerAnchor on text & shape with static and keyed position (world box within 0.5 px at
// two frames), centerAnchor refusals, and setParent in both "world" and "values" modes.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @MEASURE_ANCHOR_PARENT_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 measureAnchorParent=" + nonce,
    scratch = [],
    originalIds,
    originalQueue,
    passed = 0,
    failed = 0,
    lines = [],
    i,
    comp,
    sentinel,
    raw,
    revBefore,
    revAfter,
    gpId,
    leafId,
    textStaticId,
    textKeyedId,
    shapeKeyedId,
    threeDLayer,
    parentId,
    childWorldId,
    childValuesId,
    wGp,
    wLeaf,
    wTextBefore,
    wKeyedText0Before,
    wKeyedText15Before,
    wKeyedShape0Before,
    wKeyedShape15Before,
    wTextAfter,
    wKeyedText0After,
    wKeyedText15After,
    wKeyedShape0After,
    wKeyedShape15After,
    wChildWorld,
    wChildValues,
    refuseLayer,
    tf;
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
  function close(actual, expected, tol) {
    return typeof actual === "number" && isFinite(actual) && Math.abs(actual - expected) <= tol;
  }
  function closeBox(a, b, tol) {
    var k;
    if (!a || !b || a.length !== 4 || b.length !== 4) return false;
    for (k = 0; k < 4; k += 1) if (!close(a[k], b[k], tol)) return false;
    return true;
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
      encode({ schemaVersion: 1, requestId: "map_native", method: method, params: params })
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
  function refId(response, name) {
    var match = new RegExp('"' + name + '":(\\d+)').exec(response);
    require(match, "Missing created ref " + name + " in " + response);
    return parseInt(match[1], 10);
  }
  function parseNumbers(csv) {
    var parts = csv.split(","),
      out = [],
      k;
    for (k = 0; k < parts.length; k += 1) out[out.length] = parseFloat(parts[k]);
    return out;
  }
  function measureOne(targetComp, layerId, frame) {
    var out = call("inspectLayers", {
        compId: targetComp.id,
        layerIds: [layerId],
        measureFrame: frame
      }),
      match;
    require(out.indexOf('"status":"ok"') >= 0, "measure inspectLayers failed: " + out);
    if (out.indexOf('"world":null') >= 0) return null;
    match = /"world":\{"box":\[([^\]]+)\],"anchor":\[([^\]]+)\]\}/.exec(out);
    require(match, "world field missing in " + out);
    return { box: parseNumbers(match[1]), anchor: parseNumbers(match[2]) };
  }
  function firstInstalledFont() {
    var groups = app.fonts.allFonts,
      g,
      f,
      font;
    for (g = 0; g < groups.length; g += 1)
      for (f = 0; f < groups[g].length; f += 1) {
        font = groups[g][f];
        if (!font.isSubstitute && typeof font.postScriptName === "string" && font.postScriptName)
          return font.postScriptName;
      }
    throw new Error("No installed font found.");
  }
  function replaceFont(batch, fontName) {
    var k;
    for (k = 0; k < batch.operations.length; k += 1)
      if (batch.operations[k].op === "createText" && batch.operations[k].style)
        batch.operations[k].style.font = fontName;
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

    comp = app.project.items.addComp("AEMotionAgent_MAP_" + nonce, 1920, 1080, 1, 3, 30);
    comp.comment = owner;
    scratch[scratch.length] = comp;

    sentinel = comp.layers.addShape();
    sentinel.name = "Sentinel";
    sentinel.selected = true;

    // 1. Setup parent chain + rotated/scaled shapes + static/keyed text + keyed shape.
    replaceFont(fixtures[0].batch, firstInstalledFont());
    raw = apply(comp, fixtures[0].batch);
    check(raw.indexOf('"status":"ok"') >= 0, "Setup batch ok: " + raw);
    gpId = refId(raw, "gp");
    leafId = refId(raw, "leaf");
    textStaticId = refId(raw, "textStatic");
    textKeyedId = refId(raw, "textKeyed");
    shapeKeyedId = refId(raw, "shapeKeyed");
    parentId = refId(raw, "parentBox");
    childWorldId = refId(raw, "childWorld");
    childValuesId = refId(raw, "childValues");

    // 2. Measure (read-only): check known transforms + 3D null + unchanged revision.
    revBefore = revision(comp);
    wGp = measureOne(comp, gpId, 0);
    wLeaf = measureOne(comp, leafId, 0);
    wTextBefore = measureOne(comp, textStaticId, 0);
    wKeyedText0Before = measureOne(comp, textKeyedId, 0);
    wKeyedText15Before = measureOne(comp, textKeyedId, 15);
    wKeyedShape0Before = measureOne(comp, shapeKeyedId, 0);
    wKeyedShape15Before = measureOne(comp, shapeKeyedId, 15);
    revAfter = revision(comp);
    check(revBefore === revAfter, "inspectLayers(measureFrame) leaves revision unchanged");
    check(
      wGp !== null &&
        close(wGp.anchor[0], 500, 0.5) &&
        close(wGp.anchor[1], 400, 0.5) &&
        closeBox(wGp.box, [475, 350, 50, 100], 0.5),
      "Grandparent rotated 90 + scaled 50% world measure matches"
    );
    check(
      wLeaf !== null &&
        close(wLeaf.anchor[0], 520, 0.5) &&
        close(wLeaf.anchor[1], 480, 0.5) &&
        closeBox(wLeaf.box, [510, 470, 40, 20], 0.5),
      "Parent chain of two world measure matches"
    );
    check(
      wTextBefore !== null && wTextBefore.box[2] > 10 && wTextBefore.box[3] > 10,
      "Text layer world measure returns positive box"
    );

    threeDLayer = comp.layers.addShape();
    threeDLayer.name = "ThreeDProbe";
    threeDLayer.threeDLayer = true;
    // AE selects harness-created layers; keep the plan-restored selection under test.
    threeDLayer.selected = false;
    sentinel.selected = true;
    check(measureOne(comp, threeDLayer.id, 0) === null, "3D layer reports world: null");

    // 3. centerAnchor on static text (scaled+rotated), keyed text, and keyed shape.
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "map_center_anchor",
      summary: "Center anchor on text and keyed shape",
      compId: comp.id,
      expectRevision: "",
      operations: [
        { op: "centerAnchor", layer: { id: textStaticId }, frame: 0 },
        { op: "centerAnchor", layer: { id: textKeyedId }, frame: 0 },
        { op: "centerAnchor", layer: { id: shapeKeyedId }, frame: 0 }
      ]
    });
    check(raw.indexOf('"status":"ok"') >= 0, "centerAnchor batch ok: " + raw);
    check(
      comp.selectedLayers.length === 1 && comp.selectedLayers[0].id === sentinel.id,
      "Selection restored after centerAnchor"
    );

    wTextAfter = measureOne(comp, textStaticId, 0);
    wKeyedText0After = measureOne(comp, textKeyedId, 0);
    wKeyedText15After = measureOne(comp, textKeyedId, 15);
    wKeyedShape0After = measureOne(comp, shapeKeyedId, 0);
    wKeyedShape15After = measureOne(comp, shapeKeyedId, 15);
    check(
      closeBox(wTextAfter.box, wTextBefore.box, 0.5),
      "Static scaled+rotated text world box unchanged within 0.5 px"
    );
    check(
      closeBox(wKeyedText0After.box, wKeyedText0Before.box, 0.5) &&
        closeBox(wKeyedText15After.box, wKeyedText15Before.box, 0.5),
      "Keyed text world box unchanged within 0.5 px at frames 0 and 15"
    );
    check(
      closeBox(wKeyedShape0After.box, wKeyedShape0Before.box, 0.5) &&
        closeBox(wKeyedShape15After.box, wKeyedShape15Before.box, 0.5),
      "Keyed shape world box unchanged within 0.5 px at frames 0 and 15"
    );

    // 4. centerAnchor refusals: keyed 3D rotation, keyed anchor, expression anchor, keyed scale, keyed rotation.
    threeDLayer.property("ADBE Transform Group").property("ADBE Rotate Y").setValueAtTime(0, 10);
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "map_refuse_3d",
      summary: "Refuse keyed 3D rotation",
      compId: comp.id,
      expectRevision: "",
      operations: [{ op: "centerAnchor", layer: { id: threeDLayer.id }, frame: 0 }]
    });
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
      "centerAnchor refuses keyed 3D rotation"
    );

    refuseLayer = comp.layers.addShape();
    refuseLayer.name = "RefuseProbe";
    refuseLayer.selected = false;
    sentinel.selected = true;
    tf = refuseLayer.property("ADBE Transform Group");
    tf.property("ADBE Anchor Point").setValueAtTime(0, [0, 0]);
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "map_refuse_keyed_anchor",
      summary: "Refuse keyed anchor",
      compId: comp.id,
      expectRevision: "",
      operations: [{ op: "centerAnchor", layer: { id: refuseLayer.id }, frame: 0 }]
    });
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
      "centerAnchor refuses keyed Anchor Point"
    );
    tf.property("ADBE Anchor Point").removeKey(1);

    tf.property("ADBE Anchor Point").expression = "[0, 0]";
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "map_refuse_expr_anchor",
      summary: "Refuse expression anchor",
      compId: comp.id,
      expectRevision: "",
      operations: [{ op: "centerAnchor", layer: { id: refuseLayer.id }, frame: 0 }]
    });
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
      "centerAnchor refuses expression Anchor Point"
    );
    tf.property("ADBE Anchor Point").expression = "";

    tf.property("ADBE Scale").setValueAtTime(0, [100, 100]);
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "map_refuse_keyed_scale",
      summary: "Refuse keyed scale",
      compId: comp.id,
      expectRevision: "",
      operations: [{ op: "centerAnchor", layer: { id: refuseLayer.id }, frame: 0 }]
    });
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
      "centerAnchor refuses keyed Scale"
    );
    tf.property("ADBE Scale").removeKey(1);

    tf.property("ADBE Rotate Z").setValueAtTime(0, 0);
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "map_refuse_keyed_rot",
      summary: "Refuse keyed rotation",
      compId: comp.id,
      expectRevision: "",
      operations: [{ op: "centerAnchor", layer: { id: refuseLayer.id }, frame: 0 }]
    });
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
      "centerAnchor refuses keyed Rotation"
    );

    // 5. setParent both modes: "world" keeps on-screen position, "values" keeps values & warns > 50 px.
    // Harness-set keys above select their layers in AE; reset to the sentinel so
    // the final check covers only the plans' selection restore.
    for (var s = 1; s <= comp.numLayers; s += 1) comp.layer(s).selected = false;
    sentinel.selected = true;
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "map_parent_world",
      summary: "Parent in world mode",
      compId: comp.id,
      expectRevision: "",
      operations: [
        { op: "setParent", layer: { id: childWorldId }, parent: { id: parentId }, keep: "world" }
      ]
    });
    check(raw.indexOf('"status":"ok"') >= 0, "setParent world mode ok: " + raw);
    check(
      raw.indexOf('setParent keep=\\"values\\"') < 0,
      "setParent world mode emits no values jump warning"
    );
    wChildWorld = measureOne(comp, childWorldId, 0);
    check(
      wChildWorld !== null &&
        close(wChildWorld.anchor[0], 400, 0.5) &&
        close(wChildWorld.anchor[1], 300, 0.5),
      "setParent world mode keeps child at [400, 300] on screen"
    );

    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "map_parent_values",
      summary: "Parent in values mode",
      compId: comp.id,
      expectRevision: "",
      operations: [
        { op: "setParent", layer: { id: childValuesId }, parent: { id: parentId }, keep: "values" }
      ]
    });
    check(raw.indexOf('"status":"ok"') >= 0, "setParent values mode ok: " + raw);
    check(
      raw.indexOf("Check: setParent keep=") >= 0,
      "setParent values mode emits Check jump warning when moved > 50 px"
    );
    wChildValues = measureOne(comp, childValuesId, 0);
    check(
      wChildValues !== null &&
        close(wChildValues.anchor[0], 1300, 0.5) &&
        close(wChildValues.anchor[1], 800, 0.5),
      "setParent values mode keeps local [400, 300] under parent [900, 500] -> world [1300, 800]"
    );

    check(
      comp.selectedLayers.length === 1 && comp.selectedLayers[0].id === sentinel.id,
      "Selection restored to sentinel at end"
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
