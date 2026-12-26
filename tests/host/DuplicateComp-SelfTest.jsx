// Native checks for duplicateComp (plan 0.10 feature 3); no AI code, no compiled fixtures.
// Covers: every inner comp copied once at any depth and linked to the copies, shared
// footage, untouched originals, own and followed layer names, locked layers, time remap,
// parents, mattes, effect layer links, comp("...") expressions pointed at the copies
// (single and double quotes, a disabled one, a shared name that must stay), nested
// false, use of the new ref in the same plan, a project plan refusal and exact cleanup.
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
    begins = 0,
    folder,
    inner,
    mid,
    main,
    twinA,
    twinB,
    solidLayer,
    midLayer,
    innerLayer,
    ctl,
    fx,
    top,
    copyMid,
    copyInner,
    out,
    before,
    items,
    i;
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
      encode({ schemaVersion: 1, requestId: "dc_" + counter, method: method, params: params })
    );
  }
  function apply(operations, compId) {
    var state = compId ? call("inspectComp", { compId: compId }) : call("inspectProject", {}),
      match = /"revision":"([^"]+)"/.exec(state);
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "p_duplicatecomp",
        summary: "Duplicate comp",
        compId: compId || null,
        expectRevision: match ? match[1] : "",
        operations: operations
      }
    });
  }
  function ok(text) {
    return text.indexOf('"status":"ok"') >= 0;
  }
  function copyOf(source) {
    var match = new RegExp('"sourceId":' + source.id + ',"compId":([0-9]+)').exec(out),
      k;
    for (k = 1; match && k <= app.project.numItems; k += 1)
      if (app.project.item(k).id === parseInt(match[1], 10)) return app.project.item(k);
    return null;
  }
  function state(comp) {
    var parts = [comp.name, comp.comment, comp.numLayers],
      k,
      l;
    for (k = 1; k <= comp.numLayers; k += 1) {
      l = comp.layer(k);
      parts[parts.length] = [
        l.id,
        l.name,
        l.comment,
        l.locked,
        l.enabled,
        l.source ? l.source.id : 0,
        l.parent ? l.parent.id : 0,
        l.property(T).property("ADBE Opacity").expression
      ].join(":");
    }
    return parts.join("|");
  }
  function opacity(layer) {
    return layer.property(T).property("ADBE Opacity");
  }
  app.beginSuppressDialogs();
  try {
    begins = app.project.numItems;
    for (i = 1; i <= begins; i += 1) originalIds["$" + app.project.item(i).id] = true;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    folder = app.project.items.addFolder("DC_F_" + nonce);
    inner = app.project.items.addComp("DC in " + nonce, 200, 200, 1, 4, 25);
    solidLayer = inner.layers.addSolid([1, 0, 0], "DC_S_" + nonce, 50, 50, 1);
    solidLayer.name = "Sq";
    opacity(solidLayer).setValue(40);
    mid = app.project.items.addComp("DC mid " + nonce, 400, 400, 1, 4, 25);
    mid.layers.add(inner);
    opacity(mid.layer(1)).expression = 'comp("DC in ' + nonce + '").layer("Sq").transform.opacity';
    main = app.project.items.addComp("DC main " + nonce, 800, 600, 1, 4, 25);
    main.parentFolder = folder;
    main.comment = "my note";
    midLayer = main.layers.add(mid);
    innerLayer = main.layers.add(inner);
    innerLayer.name = "Logo";
    innerLayer.parent = midLayer;
    midLayer.timeRemapEnabled = true;
    midLayer.property("ADBE Time Remapping").setValueAtTime(1, 0.5);
    fx = main.layers.addSolid([0, 1, 0], "DC_X_" + nonce, 100, 100, 1);
    fx.name = "Fx";
    fx.setTrackMatte(innerLayer, TrackMatteType.ALPHA);
    fx.property("ADBE Effect Parade")
      .addProperty("ADBE Set Matte3")
      .property(1)
      .setValue(midLayer.index);
    opacity(fx).expression = "comp('DC in " + nonce + '\').layer("Sq").transform.opacity';
    ctl = main.layers.addNull();
    ctl.name = "Ctl";
    ctl.property(T).property("ADBE Position").expression =
      'thisComp.layer("DC mid ' + nonce + '").transform.position';
    opacity(ctl).expression = 'comp("DC main ' + nonce + '").layer("Fx").transform.opacity';
    ctl.property(T).property("ADBE Rotate Z").expression =
      'comp("DC in ' + nonce + '").layer("Sq").transform.rotation';
    ctl.property(T).property("ADBE Rotate Z").expressionEnabled = false;
    midLayer.locked = true;
    before = state(main) + state(mid) + state(inner);
    items = app.project.numItems;

    out = apply([
      { op: "duplicateComp", ref: "v2", comp: { id: main.id }, name: null, nested: true }
    ]);
    check(ok(out), "a nested comp duplicates: " + out);
    check(out.indexOf('"warnings":[]') > 0, "a clean copy has no warnings: " + out);
    check(state(main) + state(mid) + state(inner) === before, "the originals are unchanged");
    top = copyOf(main);
    copyMid = copyOf(mid);
    copyInner = copyOf(inner);
    check(top && copyMid && copyInner, "every comp is reported: " + out);
    if (top && copyMid && copyInner) {
      check(
        app.project.numItems === items + 3,
        "three comps are new, footage is shared: " + app.project.numItems + " from " + items
      );
      check(
        top.parentFolder.id === folder.id && copyMid.parentFolder.id === mid.parentFolder.id,
        "copies land in the originals' folders"
      );
      check(
        top.comment.indexOf("my note") === 0 && top.comment.indexOf("task=p_duplicatecomp") > 0,
        "the copy keeps the note and carries the marker"
      );
      check(
        top.layer(4).source.id === copyMid.id &&
          top.layer(3).source.id === copyInner.id &&
          copyMid.layer(1).source.id === copyInner.id,
        "the copies use each other; the inner comp is copied once"
      );
      check(top.layer(2).source.id === fx.source.id, "solids are shared");
      check(
        top.layer(4).name === midLayer.name && top.layer(3).name === "Logo",
        "layer names stay: " + top.layer(4).name
      );
      check(top.layer(4).locked && !top.layer(3).locked, "locks stay");
      check(
        top.layer(4).timeRemapEnabled && top.layer(4).property("ADBE Time Remapping").numKeys === 3,
        "time remap keys stay"
      );
      check(top.layer(3).parent && top.layer(3).parent.index === 4, "the parent link stays");
      check(
        top.layer(2).trackMatteLayer &&
          top.layer(2).trackMatteLayer.index === 3 &&
          top.layer(2).property("ADBE Effect Parade").property(1).property(1).value === 4,
        "matte and effect layer link stay"
      );
      check(
        opacity(top.layer(2)).expression ===
          "comp('" + copyInner.name + '\').layer("Sq").transform.opacity' &&
          opacity(top.layer(1)).expression ===
            'comp("' + top.name + '").layer("Fx").transform.opacity' &&
          opacity(copyMid.layer(1)).expression ===
            'comp("' + copyInner.name + '").layer("Sq").transform.opacity',
        "expressions read the copies: " + opacity(top.layer(2)).expression
      );
      check(
        top.layer(1).property(T).property("ADBE Rotate Z").expression.indexOf(copyInner.name) > 0 &&
          !top.layer(1).property(T).property("ADBE Rotate Z").expressionEnabled,
        "a switched-off expression is updated and stays off"
      );
      opacity(copyInner.layer(1)).setValue(75);
      check(
        Math.abs(opacity(top.layer(2)).valueAtTime(1, false) - 75) < 0.01 &&
          Math.abs(opacity(fx).valueAtTime(1, false) - 40) < 0.01,
        "changing a copy changes only the copy"
      );
      check(
        top.layer(1).property(T).property("ADBE Position").valueAtTime(1, false)[0] === 400 &&
          top.layer(1).property(T).property("ADBE Position").expressionError === "",
        "an expression that names an unnamed precomp layer still works"
      );
      check(out.indexOf('"expressionsUpdated":4') > 0, "four expressions are reported: " + out);
    }

    before = app.project.numItems;
    out = apply([
      {
        op: "duplicateComp",
        ref: "flat",
        comp: { id: main.id },
        name: 'DC "flat" ' + nonce,
        nested: false
      },
      { op: "createFolder", ref: "box", name: "DC_G_" + nonce, parent: { root: true } },
      { op: "moveItems", items: [{ ref: "flat" }], to: { ref: "box" } }
    ]);
    top = copyOf(main);
    check(ok(out) && top !== null, "nested false applies: " + out);
    check(
      top &&
        app.project.numItems === before + 2 &&
        top.layer(4).source.id === mid.id &&
        top.parentFolder.name === "DC_G_" + nonce,
      "only the comp itself is copied, and the new ref works in the plan"
    );
    check(
      top &&
        opacity(top.layer(1)).expression ===
          'comp("DC \\"flat\\" ' + nonce + '").layer("Fx").transform.opacity' &&
        opacity(top.layer(1)).expressionError === "" &&
        opacity(top.layer(2)).expression === opacity(fx).expression,
      "a quoted new name works and shared inner comps are still read: " +
        (top ? opacity(top.layer(1)).expression : "")
    );

    twinA = app.project.items.addComp("DC twin " + nonce, 100, 100, 1, 1, 25);
    twinA.layers.addNull().name = "N";
    opacity(twinA.layer(1)).expression = 'comp("DC twin ' + nonce + '").duration * 10';
    twinB = app.project.items.addComp("DC twin " + nonce, 100, 100, 1, 1, 25);
    out = apply([
      { op: "duplicateComp", ref: "t", comp: { id: twinA.id }, name: null, nested: true }
    ]);
    top = copyOf(twinA);
    check(
      ok(out) &&
        top &&
        twinB &&
        out.indexOf('"expressionsOnOriginal":1') > 0 &&
        out.indexOf("two comps share a name") > 0 &&
        opacity(top.layer(1)).expression === opacity(twinA.layer(1)).expression,
      "a name two comps share is left alone and reported: " + out
    );

    out = apply(
      [{ op: "duplicateComp", ref: "x", comp: { id: main.id }, name: null, nested: true }],
      main.id
    );
    check(!ok(out) && out.indexOf("VALIDATION_FAILED") > 0, "a comp plan refuses: " + out);
    out = apply([
      { op: "duplicateComp", ref: "x", comp: { id: folder.id }, name: null, nested: true }
    ]);
    check(!ok(out) && out.indexOf("COMP_NOT_FOUND") > 0, "a folder refuses: " + out);
  } catch (error) {
    failed += 1;
    lines[lines.length] = "THROW " + error.toString() + " line " + error.line;
  }
  // Only items this harness made: anything that was not in the project before.
  try {
    for (i = app.project.numItems; i >= 1; i -= 1)
      if (app.project.item(i) instanceof CompItem && !originalIds["$" + app.project.item(i).id])
        app.project.item(i).remove();
    for (i = app.project.numItems; i >= 1; i -= 1)
      if (
        i <= app.project.numItems &&
        !originalIds["$" + app.project.item(i).id] &&
        (app.project.item(i) instanceof FootageItem || app.project.item(i).numItems === 0)
      )
        app.project.item(i).remove();
    check(app.project.numItems === begins, "exact cleanup");
  } catch (cleanupError) {
    failed += 1;
    lines[lines.length] = "Cleanup: " + cleanupError.toString();
  }
  app.endSuppressDialogs(false);
  $.global.AEMotionAgent = priorHost;
  runner.report(failed === 0, passed + " passed, " + failed + " failed; AE " + app.version, lines);
})();
