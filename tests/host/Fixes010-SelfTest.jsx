// Native checks for the version 0.10 fixes; raw batches, no compiled fixtures.
// Covers: anchor and font operations on layers that turn along a moving path,
// copyAnimation onto a same-plan duplicate and into another frame rate, centring
// after the keys were removed, straight gradient point paths, line breaks in text
// keys, layer names that follow a source, soft footage and the added layer fields.
(function () {
  var runner = $.global.AE_SELFTEST,
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    originalIds = {},
    passed = 0,
    failed = 0,
    lines = [],
    counter = 0,
    T = "ADBE Transform Group",
    P = "ADBE Position",
    S = "ADBE Scale",
    PNG,
    begins = 0,
    a,
    b,
    clip,
    solid,
    still,
    layer,
    user,
    text,
    copy,
    pngFile = null,
    out,
    before,
    after,
    point,
    contents,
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
      key,
      k;
    if (value === null) return "null";
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (typeof value === "string")
      return '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n") + '"';
    if (value instanceof Array) {
      for (k = 0; k < value.length; k += 1) values[k] = encode(value[k]);
      return "[" + values.join(",") + "]";
    }
    for (key in value)
      if (Object.prototype.hasOwnProperty.call(value, key))
        values[values.length] = encode(key) + ":" + encode(value[key]);
    return "{" + values.join(",") + "}";
  }
  function call(method, params) {
    counter += 1;
    return $.global.AEMotionAgent.execute(
      encode({ schemaVersion: 1, requestId: "fx10_" + counter, method: method, params: params })
    );
  }
  function apply(compId, operations) {
    var state =
        compId === null ? call("inspectProject", {}) : call("inspectComp", { compId: compId }),
      match = /"revision":"([^"]+)"/.exec(state);
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "p_fixes010",
        summary: "Fixes 0.10",
        compId: compId,
        expectRevision: match ? match[1] : "",
        operations: operations
      }
    });
  }
  function ok(result) {
    return result.indexOf('"status":"ok"') >= 0;
  }
  // Refused in preflight: the error names the code and nothing was written.
  function refused(result, code) {
    return (
      !ok(result) &&
      result.indexOf('"code":"' + code + '"') > 0 &&
      result.indexOf('"partialChanges":true') < 0
    );
  }
  function tf(target, name) {
    return target.property(T).property(name);
  }
  function near(x, y, tolerance) {
    return Math.abs(x - y) <= tolerance;
  }
  // Where a layer point is drawn, with the layer's real rotation.
  function drawn(target, x, y, time) {
    var result;
    a.time = time;
    result = target.sourcePointToComp([x, y]);
    return [result[0], result[1]];
  }
  function moving(target) {
    tf(target, P).setValueAtTime(0, [100, 100]);
    tf(target, P).setValueAtTime(2, [300, 300]);
  }
  function named(name) {
    var k;
    for (k = 1; k <= a.numLayers; k += 1) if (a.layer(k).name === name) return a.layer(k);
    return null;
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
    return file;
  }
  try {
    require(app.project, "An open AE project is required.");
    for (i = 1; i <= app.project.numItems; i += 1) originalIds["$" + app.project.item(i).id] = true;
    begins = app.project.numItems;
    app.beginSuppressDialogs();
    $.evalFile(root + "/dist/ae-panel/jsx/host.jsx");
    require($.global.AEMotionAgent, "Host failed to initialize.");
    a = app.project.items.addComp("FX10_A_" + nonce, 1000, 1000, 1, 4, 25);
    b = app.project.items.addComp("FX10_B_" + nonce, 500, 500, 1, 4, 23.976);
    clip = app.project.items.addComp("FX10_clip_" + nonce, 100, 100, 1, 4, 25);

    // 1. A layer that turns along its moving path.
    solid = a.layers.addSolid([1, 0, 0], "FX10_solid", 100, 60, 1, 4);
    solid.autoOrient = AutoOrientType.ALONG_PATH;
    tf(solid, P).setValue([300, 300]);
    out = call("inspectLayers", { compId: a.id, layerIds: [solid.id], measureFrame: 25 });
    check(out.indexOf('"autoOrient":"alongPath"') > 0, "autoOrient is inspected: " + out);
    before = drawn(solid, 0, 0, 1);
    out = apply(a.id, [{ op: "centerAnchor", layer: { id: solid.id }, frame: 0 }]);
    after = drawn(solid, 0, 0, 1);
    check(
      ok(out) && near(before[0], after[0], 0.01) && near(before[1], after[1], 0.01),
      "a still along-path layer centres without a jump: " + out
    );
    moving(solid);
    out = apply(a.id, [{ op: "centerAnchor", layer: { id: solid.id }, frame: 0 }]);
    check(refused(out, "UNSUPPORTED"), "a moving along-path layer refuses centerAnchor: " + out);
    out = apply(a.id, [
      { op: "duplicate", layer: { id: solid.id }, ref: "copy", name: "FX10_turning" },
      { op: "centerAnchor", layer: { ref: "copy" }, frame: 0 }
    ]);
    check(refused(out, "UNSUPPORTED"), "its same-plan duplicate refuses too: " + out);
    tf(solid, P).expression = "value";
    out = apply(a.id, [
      { op: "removeKeyframes", layer: { id: solid.id }, path: [T, P], frames: [0, 50] },
      { op: "centerAnchor", layer: { id: solid.id }, frame: 0 }
    ]);
    check(!ok(out) && tf(solid, P).numKeys === 2, "an expression still counts as moving: " + out);
    tf(solid, P).expression = "";
    out = call("checkLayers", { compId: a.id, layerIds: [solid.id], frames: [25] });
    check(out.indexOf('"bounds":null') > 0, "no unrotated box is reported for it: " + out);
    solid.autoOrient = AutoOrientType.NO_AUTO_ORIENT;
    out = call("checkLayers", { compId: a.id, layerIds: [solid.id], frames: [25] });
    check(out.indexOf('"bounds":[') > 0, "the same layer without it has a box: " + out);

    // 2. Removed keys: the static value counts, in the same plan.
    tf(solid, S).setValueAtTime(0, [50, 50]);
    tf(solid, S).setValueAtTime(1, [80, 80]);
    out = apply(a.id, [
      { op: "removeKeyframes", layer: { id: solid.id }, path: [T, S], frames: [0, 25] },
      { op: "centerAnchor", layer: { id: solid.id }, frame: 0 }
    ]);
    check(ok(out) && tf(solid, S).numKeys === 0, "centerAnchor after removing Scale keys: " + out);

    // 3. copyAnimation onto a duplicate made by the same plan, and its timing
    // into a comp with another frame rate.
    user = a.layers.addSolid([0, 0, 1], "FX10_user", 80, 80, 1, 4);
    tf(user, "ADBE Rotate Z").setValueAtTime(0, 0);
    tf(user, "ADBE Rotate Z").setValueAtTime(1, 90);
    out = apply(a.id, [
      { op: "duplicate", layer: { id: solid.id }, ref: "copy", name: "FX10_copy" },
      {
        op: "copyAnimation",
        from: { id: user.id },
        to: [{ ref: "copy" }],
        properties: ["ADBE Transform Group/ADBE Rotate Z"],
        timing: false,
        expressions: false
      }
    ]);
    copy = named("FX10_copy");
    check(
      ok(out) && copy && tf(copy, "ADBE Rotate Z").numKeys === 2,
      "copyAnimation writes a same-plan duplicate: " + out
    );
    tf(solid, "ADBE Rotate Z").expression = "time";
    out = apply(a.id, [
      { op: "duplicate", layer: { id: solid.id }, ref: "bad", name: "FX10_bad" },
      {
        op: "copyAnimation",
        from: { id: user.id },
        to: [{ ref: "bad" }],
        properties: ["ADBE Transform Group/ADBE Rotate Z"],
        timing: false,
        expressions: false
      }
    ]);
    check(
      refused(out, "UNSUPPORTED") && named("FX10_bad") === null,
      "a driven property refuses before the duplicate is made: " + out
    );
    tf(solid, "ADBE Rotate Z").expression = "";
    layer = b.layers.addSolid([0, 1, 0], "FX10_target", 50, 50, 1, 4);
    copy = b.layers.addSolid([0, 1, 1], "FX10_source", 50, 50, 1, 4);
    copy.startTime = 7 * b.frameDuration;
    copy.inPoint = 11 * b.frameDuration;
    copy.outPoint = 61 * b.frameDuration;
    out = apply(b.id, [
      {
        op: "copyAnimation",
        from: { id: copy.id },
        to: [{ id: layer.id }],
        properties: ["ADBE Transform Group/ADBE Opacity"],
        timing: true,
        expressions: false
      }
    ]);
    check(
      ok(out) && near(layer.outPoint, copy.outPoint, 0.000001),
      "timing on the 23.976 fps grid passes its readback: " + out
    );
    user.startTime = 0.4;
    user.inPoint = 0.52;
    user.outPoint = 2.76;
    out = apply(null, [
      {
        op: "copyAnimation",
        from: { compId: a.id, id: user.id },
        to: [{ compId: b.id, id: layer.id }],
        properties: ["ADBE Transform Group/ADBE Opacity"],
        timing: true,
        expressions: false
      }
    ]);
    // Off-grid times either land exactly or refuse before writing; never partial.
    check(
      ok(out) || out.indexOf('"partialChanges":true') < 0,
      "timing into 23.976 fps is never half applied: " + out
    );
    lines[lines.length] = "info: 25 -> 23.976 timing " + (ok(out) ? "applied" : "refused");

    // 4. Gradient points move on straight lines.
    layer = a.layers.addShape();
    layer.name = "FX10_gradient";
    contents = layer
      .property("ADBE Root Vectors Group")
      .addProperty("ADBE Vector Group")
      .property("ADBE Vectors Group");
    contents.addProperty("ADBE Vector Shape - Rect");
    contents.addProperty("ADBE Vector Graphic - G-Fill");
    out = apply(a.id, [
      {
        op: "setGradient",
        layer: { id: layer.id },
        vector: [1, 2],
        gradient: {
          start: [
            { frame: 0, value: [0, 0], ease: "linear" },
            { frame: 25, value: [100, 0], ease: "linear" },
            { frame: 50, value: [100, 100], ease: "linear" }
          ]
        }
      }
    ]);
    point = contents.property(2).property("ADBE Vector Grad Start Pt");
    check(
      ok(out) &&
        point.numKeys === 3 &&
        !point.keySpatialAutoBezier(2) &&
        near(point.valueAtTime(0.5, true)[1], 0, 0.001),
      "gradient points take the straight way: " + out
    );

    // 5. Line breaks in text keys.
    text = a.layers.addText("x");
    text.name = "FX10_text";
    out = apply(a.id, [
      {
        op: "setTextKeys",
        layer: { id: text.id },
        keys: [
          { frame: 0, text: "one\ntwo" },
          { frame: 25, text: "three\nfour" }
        ]
      }
    ]);
    check(
      ok(out) &&
        text.property("ADBE Text Properties").property("ADBE Text Document").keyValue(2).text ===
          "three\rfour",
      "multi-line text keys apply: " + out
    );

    // 6. A layer without its own name follows its source's name.
    layer = a.layers.add(clip);
    require(layer.isNameSet === false, "The clip layer must follow its source name.");
    tf(user, "ADBE Opacity").expression = 'thisComp.layer("' + clip.name + '").index * 0 + 40';
    before = clip.name;
    out = apply(null, [{ op: "renameItem", item: { id: clip.id }, name: "FX10_new_" + nonce }]);
    check(
      refused(out, "UNSUPPORTED") && clip.name === before,
      "renaming its source refuses while an expression quotes it: " + out
    );
    out = apply(a.id, [{ op: "replaceSource", layer: { id: layer.id }, item: { id: b.id } }]);
    check(
      refused(out, "UNSUPPORTED") && layer.source.id === clip.id,
      "replacing its source refuses too: " + out
    );
    tf(user, "ADBE Opacity").expression = "";
    out = apply(a.id, [{ op: "replaceSource", layer: { id: layer.id }, item: { id: b.id } }]);
    check(ok(out) && layer.source.id === b.id, "without the quote it replaces: " + out);

    // 7. Footage drawn above its own pixels, and the switches in the inspection.
    PNG = [
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0,
      0, 0, 253, 212, 154, 115, 0, 0, 0, 20, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 192, 0,
      194, 12, 255, 255, 255, 103, 0, 0, 30, 239, 4, 252, 163, 200, 180, 247, 0, 0, 0, 0, 73, 69,
      78, 68, 174, 66, 96, 130
    ];
    pngFile = writeBinaryFile(Folder.temp.fsName + "\\motion-mcp-fx10-" + nonce + ".png", PNG);
    still = app.project.importFile(new ImportOptions(pngFile));
    layer = a.layers.add(still);
    tf(layer, S).setValue([180, 180]);
    out = call("checkLayers", { compId: a.id, layerIds: [layer.id, solid.id], frames: [0] });
    check(
      /"maxScale":1\.8/.test(out) && out.indexOf('"maxScale":null') > 0,
      "drawn scale is measured for file footage only: " + out
    );
    solid.stretch = 150;
    out = call("inspectLayers", { compId: a.id, layerIds: [solid.id] });
    check(out.indexOf('"stretch":150') > 0, "stretch is inspected: " + out);
  } catch (error) {
    failed += 1;
    lines[lines.length] = "THROW " + error.toString() + " line " + error.line;
  }
  // Only items this harness made: anything that was not in the project before.
  try {
    for (i = app.project.numItems; i >= 1; i -= 1)
      if (
        app.project.item(i) instanceof CompItem &&
        app.project.item(i).name.indexOf(nonce) > 0 &&
        !originalIds["$" + app.project.item(i).id]
      )
        app.project.item(i).remove();
    for (i = app.project.numItems; i >= 1; i -= 1)
      if (
        i <= app.project.numItems &&
        !originalIds["$" + app.project.item(i).id] &&
        (app.project.item(i) instanceof FootageItem || app.project.item(i).numItems === 0)
      )
        app.project.item(i).remove();
    if (pngFile) pngFile.remove();
    check(app.project.numItems === begins, "exact cleanup");
  } catch (cleanupError) {
    failed += 1;
    lines[lines.length] = "Cleanup: " + cleanupError.toString();
  }
  app.endSuppressDialogs(false);
  $.global.AEMotionAgent = priorHost;
  runner.report(failed === 0, passed + " passed, " + failed + " failed; AE " + app.version, lines);
})();
