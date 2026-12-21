// Native checks for the field report 2 operations; no AI code, no compiled fixtures.
// Covers: expressions on shape values (path, trim, colour, modifier, radial highlight),
// expressions on stroke dash slots and group transforms (per-slot state, inactive
// refusals, the driven-set rule, inspection lists), a failing one removed again,
// clearing; path points read back exactly (static, keyed,
// mask, over budget) and usable by setShapeGeometry; copyLayers with keys, effects,
// masks, parents, mattes, effect layer links, locked/hidden state, stacking, untouched
// sources, restored selection, its refusals and exact cleanup.
(function () {
  var runner = $.global.AE_SELFTEST,
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    scratch = [],
    originalIds = {},
    passed = 0,
    failed = 0,
    lines = [],
    counter = 0,
    T = "ADBE Transform Group",
    P = "ADBE Position",
    begins = 0,
    a,
    b,
    c,
    shape,
    contents,
    out,
    before,
    parentLayer,
    card,
    matte,
    box,
    copy,
    pathProperty,
    big,
    dashGroup,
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
      encode({ schemaVersion: 1, requestId: "fr2_" + counter, method: method, params: params })
    );
  }
  function revision(text) {
    var match = /"revision":"([^"]+)"/.exec(text);
    return match ? match[1] : "";
  }
  function apply(compId, operations) {
    var state =
      compId === null ? call("inspectProject", {}) : call("inspectComp", { compId: compId });
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "p_fieldreport2",
        summary: "Field report 2",
        compId: compId,
        expectRevision: revision(state),
        operations: operations
      }
    });
  }
  function ok(text) {
    return text.indexOf('"status":"ok"') >= 0;
  }
  function expr(vector, property, expression) {
    return {
      op: "setShapeExpression",
      layer: { id: shape.id },
      vector: vector,
      property: property,
      expression: expression
    };
  }
  function layerState(comp) {
    var parts = [],
      k,
      l,
      p;
    for (k = 1; k <= comp.numLayers; k += 1) {
      l = comp.layer(k);
      p = l.property(T).property(P);
      parts[parts.length] = [
        l.id,
        l.name,
        l.comment,
        l.locked,
        l.enabled,
        l.selected,
        l.parent ? l.parent.id : 0,
        p.numKeys,
        p.valueAtTime(0.6, true).join("/")
      ].join(":");
    }
    return parts.join("|");
  }
  function copied(sourceId) {
    var match = new RegExp('"sourceId":' + sourceId + ',"layerId":([0-9]+)').exec(out);
    return match ? app.project.layerByID(parseInt(match[1], 10)) : null;
  }
  function geometry(points) {
    var s = new Shape(),
      zero = [],
      k;
    for (k = 0; k < points.length; k += 1) zero[k] = [0, 0];
    s.vertices = points;
    s.inTangents = zero;
    s.outTangents = zero;
    s.closed = false;
    return s;
  }
  try {
    require(app.project, "An open AE project is required.");
    for (i = 1; i <= app.project.numItems; i += 1) originalIds["$" + app.project.item(i).id] = true;
    begins = app.project.numItems;
    app.beginSuppressDialogs();
    $.evalFile(root + "/dist/ae-panel/jsx/host.jsx");
    require($.global.AEMotionAgent, "Host failed to initialize.");
    a = app.project.items.addComp("FR2_A_" + nonce, 1000, 1000, 1, 4, 25);
    b = app.project.items.addComp("FR2_B_" + nonce, 500, 500, 1, 4, 25);
    scratch = [a, b];

    // 1. Expressions on shape values.
    shape = a.layers.addShape();
    shape.name = "Route";
    contents = shape
      .property("ADBE Root Vectors Group")
      .addProperty("ADBE Vector Group")
      .property("ADBE Vectors Group");
    contents.addProperty("ADBE Vector Shape - Group");
    contents.addProperty("ADBE Vector Graphic - Stroke");
    contents.addProperty("ADBE Vector Filter - Trim");
    contents.addProperty("ADBE Vector Filter - RC");
    contents.addProperty("ADBE Vector Graphic - G-Fill");
    pathProperty = contents.property(1).property("ADBE Vector Shape");
    pathProperty.setValue(
      (function () {
        var s = geometry([
          [0, 0],
          [100.1234, 0],
          [100, 80]
        ]);
        s.outTangents = [
          [25, -12.5],
          [0, 0],
          [0, 0]
        ];
        s.inTangents = [
          [0, 0],
          [-25, -10],
          [0, 0]
        ];
        return s;
      })()
    );
    out = apply(a.id, [
      expr([1, 1], "path", "createPath([[0, 0], [time * 10, 20]], [], [], false)"),
      expr([1, 2], "color", "[1, 0, 0, 1]"),
      expr([1, 2], "width", "time * 4"),
      expr([1, 3], "end", "time * 25"),
      expr([1, 4], "radius", "7")
    ]);
    check(ok(out), "shape expressions apply: " + out);
    check(
      contents.property(1).property("ADBE Vector Shape").valueAtTime(2, false).vertices[1][0] ===
        20,
      "path expression drives the path"
    );
    check(
      contents.property(3).property("ADBE Vector Trim End").valueAtTime(2, false) === 50,
      "trim expression drives End"
    );
    check(
      contents.property(4).property("ADBE Vector RoundCorner Radius").valueAtTime(0, false) === 7,
      "modifier expression drives Radius"
    );
    out = apply(a.id, [
      {
        op: "setTrimPaths",
        layer: { id: shape.id },
        vector: [1, 3],
        trim: { end: 10 }
      }
    ]);
    check(!ok(out) && out.indexOf("UNSUPPORTED") > 0, "a driven value refuses writes: " + out);
    out = apply(a.id, [expr([1, 1], "path", "5")]);
    check(!ok(out) && out.indexOf("expression error") > 0, "a non-path result fails: " + out);
    check(
      !contents.property(1).property("ADBE Vector Shape").expressionEnabled,
      "the failing path expression is removed"
    );
    out = apply(a.id, [expr([1, 5], "highlightAngle", "5")]);
    check(!ok(out) && out.indexOf("radial") > 0, "linear gradient refuses highlight: " + out);
    out = apply(a.id, [expr([1, 2], "lineCap", "2")]);
    check(!ok(out) && out.indexOf("PROPERTY_NOT_FOUND") > 0, "an enum refuses: " + out);
    out = apply(a.id, [
      expr([1, 3], "end", null),
      {
        op: "setTrimPaths",
        layer: { id: shape.id },
        vector: [1, 3],
        trim: { end: 60 }
      }
    ]);
    check(ok(out), "clearing then writing in one plan: " + out);
    check(
      contents.property(3).property("ADBE Vector Trim End").value === 60 &&
        !contents.property(3).property("ADBE Vector Trim End").expressionEnabled,
      "the cleared value takes the static write"
    );
    out = apply(a.id, [expr([1, 3], "end", null)]);
    check(!ok(out) && out.indexOf("INVALID_VALUE") > 0, "clearing nothing refuses: " + out);

    // 1b. Expressions on stroke dash slots and group transforms.
    out = apply(a.id, [expr([1, 2], "dash1", "5")]);
    check(
      !ok(out) && out.indexOf("PROPERTY_NOT_FOUND") > 0 && out.indexOf("setStroke") > 0,
      "an inactive dash slot refuses with the setStroke hint: " + out
    );
    out = apply(a.id, [
      {
        op: "setStroke",
        layer: { id: shape.id },
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: 12, gap: 8 }], offset: 5 } }
      },
      expr([1, 2], "dash1", "10 + time"),
      expr([1, 2], "dashOffset", "time * -60"),
      expr([1], "rotation", "time * 45")
    ]);
    check(ok(out), "dash, offset and group rotation expressions apply: " + out);
    dashGroup = contents.property(2).property("ADBE Vector Stroke Dashes");
    check(
      dashGroup.property("ADBE Vector Stroke Dash 1").expressionEnabled &&
        dashGroup.property("ADBE Vector Stroke Offset").expressionEnabled &&
        !dashGroup.property("ADBE Vector Stroke Gap 1").expressionEnabled,
      "each driven slot keeps its own expression"
    );
    check(
      shape
        .property("ADBE Root Vectors Group")
        .property(1)
        .property("ADBE Vector Transform Group")
        .property("ADBE Vector Rotation")
        .valueAtTime(2, false) === 90,
      "the group rotation follows its expression"
    );
    out = call("inspectLayers", { compId: a.id, layerIds: [shape.id] });
    check(
      out.indexOf('"expressions":["dash1","dashOffset"]') > 0,
      "the dashes snapshot lists the driven slots: " + out
    );
    check(
      out.indexOf('"transformExpressions":["rotation"]') > 0,
      "the group lists its driven transform: " + out
    );
    out = apply(a.id, [
      {
        op: "setStroke",
        layer: { id: shape.id },
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: 3, gap: 3 }] } }
      }
    ]);
    check(
      !ok(out) && out.indexOf("UNSUPPORTED") > 0,
      "a driven slot refuses a dashes write: " + out
    );
    out = apply(a.id, [
      expr([1, 2], "dash1", null),
      {
        op: "setStroke",
        layer: { id: shape.id },
        vector: [1, 2],
        stroke: { dashes: null }
      }
    ]);
    check(
      !ok(out) && out.indexOf("UNSUPPORTED") > 0,
      "clearing one of two driven slots does not free the set: " + out
    );
    out = apply(a.id, [
      expr([1, 2], "dash1", null),
      expr([1, 2], "dashOffset", null),
      {
        op: "setStroke",
        layer: { id: shape.id },
        vector: [1, 2],
        stroke: { dashes: { pattern: [{ dash: 3, gap: 3 }] } }
      }
    ]);
    check(ok(out), "clearing both driven slots frees the dashes write: " + out);
    out = apply(a.id, [expr([1, 2], "gap1", null)]);
    check(
      !ok(out) && out.indexOf("INVALID_VALUE") > 0,
      "removing a slot without an expression refuses: " + out
    );
    out = call("inspectLayers", { compId: a.id, layerIds: [shape.id] });
    check(
      out.indexOf('"expressions"') < 0 && out.indexOf('"transformExpressions":["rotation"]') > 0,
      "the dash list disappears when nothing is driven: " + out
    );

    // 2. Path points: only when asked, exact, and in the format plans take.
    before = revision(call("inspectComp", { compId: a.id }));
    out = call("inspectLayers", { compId: a.id, layerIds: [shape.id] });
    check(ok(out) && out.indexOf('"paths"') < 0, "no points unless asked");
    out = call("inspectLayers", { compId: a.id, layerIds: [shape.id], pathPoints: true });
    check(
      out.indexOf(
        '"value":{"vertices":[[0,0],[100.1234,0],[100,80]],"inTangents":[[0,0],[-25,-10],[0,0]],"outTangents":[[25,-12.5],[0,0],[0,0]],"closed":false}'
      ) > 0 && out.indexOf('"vector":[1,1]') > 0,
      "static points read back exactly: " + out
    );
    check(
      revision(call("inspectComp", { compId: a.id })) === before,
      "reading points changes nothing"
    );
    out = apply(a.id, [
      {
        op: "setShapeGeometry",
        layer: { id: shape.id },
        vector: [1, 1],
        geometry: {
          path: {
            vertices: [
              [0, 0],
              [100.1234, 0],
              [100, 90]
            ],
            inTangents: [
              [0, 0],
              [-25, -10],
              [0, 0]
            ],
            outTangents: [
              [25, -12.5],
              [0, 0],
              [0, 0]
            ],
            closed: false
          }
        }
      }
    ]);
    check(ok(out), "read points write back: " + out);
    pathProperty = contents.property(1).property("ADBE Vector Shape");
    pathProperty.setValueAtTime(
      0,
      geometry([
        [0, 0],
        [10, 0]
      ])
    );
    pathProperty.setValueAtTime(
      1,
      geometry([
        [0, 0],
        [30, 5]
      ])
    );
    shape.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    out = call("inspectLayers", { compId: a.id, layerIds: [shape.id], pathPoints: true });
    check(
      out.indexOf('"frame":25,"value":{"vertices":[[0,0],[30,5]]') > 0,
      "keyed points carry their frames: " + out
    );
    check(out.indexOf('"mask":1') > 0, "mask paths are listed");
    big = [];
    for (i = 0; i < 600; i += 1) big[i] = [i, i % 7];
    while (pathProperty.numKeys > 0) pathProperty.removeKey(1);
    pathProperty.setValue(geometry(big));
    out = call("inspectLayers", { compId: a.id, layerIds: [shape.id], pathPoints: true });
    check(
      out.indexOf('"omitted":true') > 0 && out.indexOf('"paths":{"complete":false') > 0,
      "a path over the budget is omitted, not cut"
    );

    // 3. copyLayers.
    parentLayer = a.layers.addNull();
    parentLayer.name = "Rig";
    parentLayer.property(T).property(P).setValue([200, 200]);
    parentLayer.property(T).property("ADBE Rotate Z").setValue(30);
    matte = a.layers.addSolid([0, 1, 0], "Matte", 100, 100, 1);
    card = a.layers.addSolid([1, 0, 0], "Card", 100, 100, 1);
    card.parent = parentLayer;
    card.property(T).property(P).setValueAtTime(0.4, [100, 100]);
    card.property(T).property(P).setValueAtTime(1.2, [300, 100]);
    card.property("ADBE Effect Parade").addProperty("ADBE Gaussian Blur 2").property(1).setValue(7);
    card
      .property("ADBE Effect Parade")
      .addProperty("ADBE Set Matte3")
      .property(1)
      .setValue(matte.index);
    card.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    card.comment = "my note";
    card.setTrackMatte(matte, TrackMatteType.LUMA);
    card.locked = true;
    b.layers.addNull().name = "Existing";
    b.layer(1).selected = true;
    before = layerState(a);
    out = apply(null, [
      {
        op: "copyLayers",
        layers: [
          { compId: a.id, id: card.id },
          { compId: a.id, id: matte.id },
          { compId: a.id, id: parentLayer.id }
        ],
        comp: { id: b.id }
      }
    ]);
    check(ok(out), "copyLayers applies: " + out);
    check(out.indexOf('"warnings":[]') > 0, "a complete copy has no warnings: " + out);
    check(layerState(a) === before, "the source comp is unchanged");
    check(
      b.numLayers === 4 &&
        b.layer(1).name === "Card" &&
        b.layer(2).name === "Matte" &&
        b.layer(3).name === "Rig" &&
        b.layer(4).name === "Existing",
      "copies land on top in listed order"
    );
    check(b.selectedLayers.length === 1 && b.layer(4).selected, "selection is restored");
    copy = copied(card.id);
    require(copy, "The copied card is reported.");
    check(copy.parent && copy.parent.id === b.layer(3).id, "the parent link follows the copy");
    check(
      copy.property(T).property(P).numKeys === 2 &&
        copy.property(T).property(P).keyValue(2)[0] ===
          card.property(T).property(P).keyValue(2)[0] &&
        Math.abs(copy.property(T).property(P).keyTime(2) - 1.2) < 0.0001,
      "keys keep value and time"
    );
    check(
      copy.property("ADBE Effect Parade").property(1).property(1).value === 7 &&
        copy.property("ADBE Effect Parade").property(2).property(1).value === b.layer(2).index,
      "effects and their layer link follow"
    );
    check(copy.property("ADBE Mask Parade").numProperties === 1, "masks follow");
    check(
      copy.trackMatteLayer &&
        copy.trackMatteLayer.id === b.layer(2).id &&
        copy.trackMatteType === TrackMatteType.LUMA,
      "the track matte follows"
    );
    check(copy.locked && b.layer(2).enabled === matte.enabled, "lock and video state match");
    check(
      copy.comment.indexOf("my note") === 0 &&
        copy.comment.indexOf("AEMotionAgent:v1 task=p_fieldreport2") > 0,
      "copies keep the note and carry the marker"
    );
    card.locked = false;
    card.property(T).property("ADBE Opacity").expression = 'thisComp.layer("Route").index * 10';
    out = apply(null, [
      {
        op: "createComp",
        ref: "fresh",
        name: "FR2_C_" + nonce,
        size: [400, 400],
        pixelAspect: 1,
        frameRate: 30,
        durationFrames: 60,
        background: [0, 0, 0]
      },
      { op: "copyLayers", layers: [{ compId: a.id, id: card.id }], comp: { ref: "fresh" } }
    ]);
    for (i = 1; i <= app.project.numItems; i += 1)
      if (app.project.item(i).name === "FR2_C_" + nonce) c = app.project.item(i);
    check(ok(out) && c && c.numLayers === 1, "copies into a comp of the same plan: " + out);
    check(
      out.indexOf('"parentDropped":true') > 0 &&
        out.indexOf('"matteDropped":true') > 0 &&
        out.indexOf('"layerLinksDropped":1') > 0 &&
        out.indexOf('"expressionErrors":1') > 0 &&
        out.indexOf("different frame rates") > 0,
      "every lost link is reported: " + out
    );
    check(
      c &&
        c.layer(1).property(T).property(P).keyValue(1)[0] ===
          card.property(T).property(P).keyValue(1)[0],
      "an unparented copy keeps its own values"
    );
    box = b.layers.add(a);
    out = apply(null, [
      { op: "copyLayers", layers: [{ compId: b.id, id: box.id }], comp: { id: a.id } }
    ]);
    check(!ok(out) && out.indexOf("UNSUPPORTED") > 0, "a comp cycle refuses: " + out);
    out = apply(null, [
      { op: "copyLayers", layers: [{ compId: a.id, id: card.id }], comp: { id: a.id } }
    ]);
    check(!ok(out) && out.indexOf("INVALID_VALUE") > 0, "the same comp refuses: " + out);
    out = apply(null, [
      { op: "copyLayers", layers: [{ compId: b.id, id: card.id }], comp: { id: a.id } }
    ]);
    check(!ok(out) && out.indexOf("LAYER_NOT_FOUND") > 0, "a wrong comp refuses: " + out);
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
    check(app.project.numItems === begins, "exact cleanup");
  } catch (cleanupError) {
    failed += 1;
    lines[lines.length] = "Cleanup: " + cleanupError.toString();
  }
  app.endSuppressDialogs(false);
  $.global.AEMotionAgent = priorHost;
  runner.report(failed === 0, passed + " passed, " + failed + " failed; AE " + app.version, lines);
})();
