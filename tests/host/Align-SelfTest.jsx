// Trusted Node-compiled align/distribute DATA plus fixed existing-ID batches; no AI code.
// Stage 17 item 13 (D26): world-box align to comp/selection, distribute by centers/gaps,
// keyed Position, rotated+scaled layers, same-plan refs, zero-delta no-op, and every refusal
// leaving the comp untouched (locked, 3D, parented, null, expression, separated Position).
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @ALIGN_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 align=" + nonce,
    scratch = [],
    original = {},
    originalIds,
    originalQueue,
    passed = 0,
    failed = 0,
    lines = [],
    comp,
    sentinel,
    raw,
    refs,
    a,
    b,
    c,
    before,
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
  function near(actual, expected, label) {
    check(
      typeof actual === "number" && Math.abs(actual - expected) <= 0.5,
      label + ": expected " + expected + ", got " + actual
    );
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
      encode({
        schemaVersion: 1,
        requestId: "align_native",
        method: method,
        params: params
      })
    );
  }
  function revision(targetComp) {
    var out = call("inspectComp", { compId: targetComp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(out);
    require(out.indexOf('"status":"ok"') >= 0 && match, "Native inspect failed: " + out);
    return match[1];
  }
  function apply(targetComp, batch) {
    batch.compId = targetComp.id;
    batch.expectRevision = revision(targetComp);
    return call("applyBatch", { batch: batch });
  }
  function handwritten(operations) {
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "align_existing",
        summary: "Existing-ID align/distribute check",
        compId: comp.id,
        expectRevision: revision(comp),
        operations: operations
      }
    });
  }
  function ok(out) {
    return out.indexOf('"status":"ok"') >= 0;
  }
  function numbers(out, field) {
    var match = new RegExp('"' + field + '":\\{([^}]*)\\}').exec(out),
      result = {},
      pattern = /"([A-Za-z][A-Za-z0-9_-]*)":([0-9]+)/g,
      found;
    require(match, "Missing " + field + ": " + out);
    while ((found = pattern.exec(match[1])) !== null) result[found[1]] = Number(found[2]);
    return result;
  }
  function parseNumbers(csv) {
    var parts = csv.split(","),
      out = [],
      k;
    for (k = 0; k < parts.length; k += 1) out[out.length] = parseFloat(parts[k]);
    return out;
  }
  // World box [left, top, width, height] at a frame, from the host's own measurement.
  function boxOf(layer, frame) {
    var out = call("inspectLayers", {
        compId: comp.id,
        layerIds: [layer.id],
        measureFrame: frame || 0
      }),
      match = /"world":\{"box":\[([^\]]+)\],"anchor":\[([^\]]+)\]\}/.exec(out);
    require(ok(out) && match, "world box missing: " + out.substr(0, 300));
    return parseNumbers(match[1]);
  }
  function posOf(layer) {
    var value = layer.property("ADBE Transform Group").property("ADBE Position").value;
    return [value[0], value[1]];
  }
  function writeFixture(run) {
    app.beginUndoGroup("Motion MCP align fixture");
    try {
      return run();
    } finally {
      app.endUndoGroup();
    }
  }
  function setPos(layer, x, y) {
    var out = handwritten([
      {
        op: "setProperty",
        layer: { id: layer.id },
        path: ["ADBE Transform Group", "ADBE Position"],
        value: [x, y]
      }
    ]);
    require(ok(out), "setProperty position failed: " + out.substr(0, 300));
  }
  function layoutOp(kind, list, rest) {
    var op = { op: kind, layers: [], frame: 0 },
      idx,
      key;
    for (idx = 0; idx < list.length; idx += 1) op.layers[idx] = { id: list[idx].id };
    for (key in rest) if (Object.prototype.hasOwnProperty.call(rest, key)) op[key] = rest[key];
    return op;
  }
  function align(list, to, x, y) {
    return layoutOp("align", list, { to: to, x: x, y: y });
  }
  function distribute(list, axis, by) {
    return layoutOp("distribute", list, { axis: axis, by: by });
  }
  function samePositions(left, right) {
    var idx;
    for (idx = 0; idx < left.length; idx += 1)
      if (left[idx][0] !== right[idx][0] || left[idx][1] !== right[idx][1]) return false;
    return true;
  }
  function snapshot(list) {
    var out = [],
      idx;
    for (idx = 0; idx < list.length; idx += 1) out[idx] = posOf(list[idx]);
    return out;
  }
  function refused(operations, code, label, watched) {
    var out,
      selectedBefore = selectionKey(),
      positions = snapshot(watched || []);
    before = revision(comp);
    out = handwritten(operations);
    check(
      out.indexOf('"code":"' + code + '"') >= 0 &&
        out.indexOf('"partialChanges":false') >= 0 &&
        revision(comp) === before &&
        samePositions(positions, snapshot(watched || [])),
      label + " refused before mutation: " + out.substr(0, 300)
    );
    check(selectionKey() === selectedBefore, label + " refusal left the selection unchanged");
  }
  function errorText(err) {
    if (!err) return "unknown";
    if (typeof err.description === "string" && err.description.length > 0) return err.description;
    if (typeof err.message === "string" && err.message.length > 0) return err.message;
    return String(err);
  }
  function selectionKey() {
    var keys = [],
      i;
    for (i = 0; i < comp.selectedLayers.length; i += 1)
      keys[keys.length] = comp.selectedLayers[i].id;
    return keys.join(",");
  }
  // Native dimension toggles select the layer in AE; put the sentinel selection back.
  function selectOnlySentinel() {
    var i;
    for (i = 1; i <= comp.numLayers; i += 1)
      comp.layer(i).selected = comp.layer(i).id === sentinel.id;
  }
  function resetRow() {
    setPos(a, 200, 300);
    setPos(b, 700, 600);
    setPos(c, 1500, 200);
  }
  try {
    require(runner &&
      runner.unattended &&
      app.project &&
      /^2[67]\./.test(app.version), "Guarded existing AE 2026 or 2027 required");
    require(fixtures.length === 1, "Generate the trusted align fixture first");
    require(app.project.numItems <= 10000, "Bounded harness inventory");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    for (i = 1; i <= app.project.numItems; i += 1) {
      var entry = app.project.item(i);
      original["$" + entry.id] = { comment: entry.comment, parentId: entry.parentFolder.id };
    }
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    writeFixture(function () {
      comp = app.project.items.addComp("Motion MCP align " + nonce, 1920, 1080, 1, 2, 30);
      comp.comment = owner;
      scratch[scratch.length] = comp;
      sentinel = comp.layers.addShape();
      sentinel.name = "Scratch sentinel";
      sentinel.comment = "Scratch user comment";
      sentinel.selected = true;
    });

    // 1. Compiled fixture: three rects, distribute x by gaps, then align y center to the comp.
    raw = apply(comp, fixtures[0].batch);
    require(ok(raw), "Compiled align fixture applied: " + raw.substr(0, 400));
    refs = numbers(raw, "createdRefs");
    a = app.project.layerByID(refs.a);
    b = app.project.layerByID(refs.b);
    c = app.project.layerByID(refs.c);
    var ba = boxOf(a),
      bb = boxOf(b),
      bc = boxOf(c);
    near(ba[0], 150, "Fixture outer layer a stayed (left)");
    near(bc[0] + bc[2], 1530, "Fixture outer layer c stayed (right)");
    near(bb[0] - (ba[0] + ba[2]), bc[0] - (bb[0] + bb[2]), "Fixture gaps are equal");
    near(ba[1] + ba[3] / 2, 540, "Fixture a centred vertically");
    near(bb[1] + bb[3] / 2, 540, "Fixture b centred vertically");
    near(bc[1] + bc[3] / 2, 540, "Fixture c centred vertically");
    check(
      comp.selectedLayers.length === 1 && comp.selectedLayers[0].id === sentinel.id,
      "Selection restored after the compiled plan"
    );

    // 2. Align to comp: left+top, then right+bottom, then centre x only (y untouched).
    resetRow();
    raw = handwritten([align([a, b, c], "comp", "left", "top")]);
    check(ok(raw), "align comp left/top ok: " + raw.substr(0, 200));
    ba = boxOf(a);
    bb = boxOf(b);
    bc = boxOf(c);
    near(ba[0], 0, "a left 0");
    near(bb[0], 0, "b left 0");
    near(bc[0], 0, "c left 0");
    near(ba[1], 0, "a top 0");
    near(bb[1], 0, "b top 0");
    near(bc[1], 0, "c top 0");
    resetRow();
    raw = handwritten([align([a, b, c], "comp", "right", "bottom")]);
    check(ok(raw), "align comp right/bottom ok: " + raw.substr(0, 200));
    ba = boxOf(a);
    bb = boxOf(b);
    bc = boxOf(c);
    near(ba[0] + ba[2], 1920, "a right 1920");
    near(bb[0] + bb[2], 1920, "b right 1920");
    near(bc[0] + bc[2], 1920, "c right 1920");
    near(ba[1] + ba[3], 1080, "a bottom 1080");
    near(bb[1] + bb[3], 1080, "b bottom 1080");
    near(bc[1] + bc[3], 1080, "c bottom 1080");
    resetRow();
    raw = handwritten([align([a, b, c], "comp", "center", null)]);
    check(ok(raw), "align comp center x ok: " + raw.substr(0, 200));
    ba = boxOf(a);
    bb = boxOf(b);
    bc = boxOf(c);
    near(ba[0] + ba[2] / 2, 960, "a centre x 960");
    near(bb[0] + bb[2] / 2, 960, "b centre x 960");
    near(bc[0] + bc[2] / 2, 960, "c centre x 960");
    near(posOf(a)[1], 300, "a y untouched when y is null");
    near(posOf(c)[1], 200, "c y untouched when y is null");

    // 3. Align to selection: the union box of the listed layers (c is not listed).
    resetRow();
    ba = boxOf(a);
    bb = boxOf(b);
    raw = handwritten([align([a, b], "selection", "right", "center")]);
    check(ok(raw), "align selection right/center ok: " + raw.substr(0, 200));
    var unionRight = Math.max(ba[0] + ba[2], bb[0] + bb[2]),
      unionCentre = (Math.min(ba[1], bb[1]) + Math.max(ba[1] + ba[3], bb[1] + bb[3])) / 2;
    ba = boxOf(a);
    bb = boxOf(b);
    near(ba[0] + ba[2], unionRight, "a right on the union right");
    near(bb[0] + bb[2], unionRight, "b right on the union right");
    near(ba[1] + ba[3] / 2, unionCentre, "a centre on the union centre");
    near(bb[1] + bb[3] / 2, unionCentre, "b centre on the union centre");
    near(posOf(c)[0], 1500, "c outside the selection did not move");

    // 4. Distribute x by centers: outer a and c stay, b lands on the middle.
    resetRow();
    setPos(b, 300, 600);
    raw = handwritten([distribute([c, a, b], "x", "centers")]);
    check(ok(raw), "distribute x centers ok: " + raw.substr(0, 200));
    near(posOf(a)[0], 200, "a (outermost) stayed");
    near(posOf(c)[0], 1500, "c (outermost) stayed");
    near(posOf(b)[0], 850, "b on the centre midpoint");
    near(posOf(b)[1], 600, "b y untouched by an x distribution");

    // 5. Distribute y by gaps: equal gaps between boxes, outer boxes stay.
    resetRow();
    setPos(a, 300, 100);
    setPos(b, 300, 200);
    setPos(c, 300, 900);
    raw = handwritten([distribute([a, b, c], "y", "gaps")]);
    check(ok(raw), "distribute y gaps ok: " + raw.substr(0, 200));
    ba = boxOf(a);
    bb = boxOf(b);
    bc = boxOf(c);
    near(ba[1], 50, "a top stayed");
    near(bc[1] + bc[3], 980, "c bottom stayed");
    near(bb[1] - (ba[1] + ba[3]), bc[1] - (bb[1] + bb[3]), "Vertical gaps are equal");

    // 6. Keyed Position: every key moves by the same delta and the animation shape is kept.
    resetRow();
    raw = handwritten([
      {
        op: "setKeyframes",
        layer: { id: b.id },
        path: ["ADBE Transform Group", "ADBE Position"],
        keys: [
          { frame: 0, value: [700, 600], interpolation: "linear" },
          { frame: 30, value: [900, 700], interpolation: "linear" }
        ]
      }
    ]);
    require(ok(raw), "Position keys written: " + raw.substr(0, 300));
    var posProp = b.property("ADBE Transform Group").property("ADBE Position"),
      key1 = posProp.keyValue(1),
      key2 = posProp.keyValue(2),
      keyedBox = boxOf(b, 0);
    raw = handwritten([align([b], "comp", "left", "top")]);
    check(ok(raw), "align on keyed Position ok: " + raw.substr(0, 200));
    near(posProp.numKeys, 2, "Key count kept");
    near(posProp.keyValue(1)[0], key1[0] - keyedBox[0], "Key 1 x shifted by the box delta");
    near(posProp.keyValue(1)[1], key1[1] - keyedBox[1], "Key 1 y shifted by the box delta");
    near(posProp.keyValue(2)[0] - posProp.keyValue(1)[0], key2[0] - key1[0], "Key spacing x kept");
    near(posProp.keyValue(2)[1] - posProp.keyValue(1)[1], key2[1] - key1[1], "Key spacing y kept");
    near(boxOf(b, 0)[0], 0, "Keyed layer box left on the comp at frame 0");
    near(boxOf(b, 0)[1], 0, "Keyed layer box top on the comp at frame 0");
    // Remove the keys so later checks see a static Position again.
    raw = handwritten([
      {
        op: "removeKeyframes",
        layer: { id: b.id },
        path: ["ADBE Transform Group", "ADBE Position"],
        frames: [0, 30]
      }
    ]);
    require(ok(raw), "Position keys removed: " + raw.substr(0, 300));
    resetRow();

    // 7. A scaled and rotated layer aligns by its world box, not its anchor.
    raw = handwritten([
      {
        op: "setProperty",
        layer: { id: a.id },
        path: ["ADBE Transform Group", "ADBE Scale"],
        value: [50, 200]
      },
      {
        op: "setProperty",
        layer: { id: a.id },
        path: ["ADBE Transform Group", "ADBE Rotate Z"],
        value: 30
      }
    ]);
    require(ok(raw), "Scale and rotation written: " + raw.substr(0, 300));
    raw = handwritten([align([a], "comp", "left", "bottom")]);
    check(ok(raw), "align rotated layer ok: " + raw.substr(0, 200));
    ba = boxOf(a);
    near(ba[0], 0, "Rotated layer world left on 0");
    near(ba[1] + ba[3], 1080, "Rotated layer world bottom on 1080");
    raw = handwritten([
      {
        op: "setProperty",
        layer: { id: a.id },
        path: ["ADBE Transform Group", "ADBE Scale"],
        value: [100, 100]
      },
      {
        op: "setProperty",
        layer: { id: a.id },
        path: ["ADBE Transform Group", "ADBE Rotate Z"],
        value: 0
      }
    ]);
    require(ok(raw), "Scale and rotation reset: " + raw.substr(0, 300));
    resetRow();

    // 8. A layer created earlier in the same batch is allowed ({ref}).
    var layerCount = comp.numLayers;
    raw = handwritten([
      {
        op: "createShape",
        ref: "extra",
        name: "Extra",
        shape: "rect",
        size: [80, 40],
        fill: [1, 0.5, 0],
        position: [900, 500]
      },
      {
        op: "align",
        layers: [{ ref: "extra" }, { id: a.id }],
        to: "comp",
        x: "left",
        y: "top",
        frame: 0
      }
    ]);
    check(ok(raw) && comp.numLayers === layerCount + 1, "align with a same-batch ref ok");
    if (ok(raw)) {
      var extra = app.project.layerByID(numbers(raw, "createdRefs").extra);
      near(boxOf(extra)[0], 0, "Created layer left on 0");
      near(boxOf(extra)[1], 0, "Created layer top on 0");
      writeFixture(function () {
        extra.remove();
      });
    }
    resetRow();

    // 9. Zero delta is a no-op: aligning twice leaves positions as they were.
    handwritten([align([a, b, c], "comp", "left", null)]);
    var settled = snapshot([a, b, c]);
    raw = handwritten([align([a, b, c], "comp", "left", null)]);
    check(ok(raw) && samePositions(settled, snapshot([a, b, c])), "Second align is a no-op");
    resetRow();

    // 10. Operation-shape refusals (nothing changes).
    refused(
      [layoutOp("align", [a, b], { to: "comp", x: null, y: null })],
      "INVALID_VALUE",
      "align without x or y",
      [a, b]
    );
    refused(
      [align([a], "selection", "left", null)],
      "INVALID_VALUE",
      "align selection with one layer",
      [a]
    );
    refused([distribute([a, b], "x", "centers")], "INVALID_VALUE", "distribute two layers", [a, b]);
    refused(
      [layoutOp("align", [a, b], { to: "comp", x: "left", y: null, frame: 200 })],
      "INVALID_VALUE",
      "align frame outside the comp",
      [a, b]
    );
    refused(
      [layoutOp("align", [a, a], { to: "comp", x: "left", y: null })],
      "INVALID_VALUE",
      "align duplicate layer",
      [a]
    );
    refused(
      [layoutOp("align", [a, b], { to: "page", x: "left", y: null })],
      "INVALID_VALUE",
      "align unknown target",
      [a, b]
    );

    // 11. Native-state refusals: a good layer listed first must stay untouched too.
    writeFixture(function () {
      b.locked = true;
    });
    refused([align([a, b], "comp", "left", "top")], "LAYER_LOCKED", "locked layer", [a, b]);
    writeFixture(function () {
      b.locked = false;
    });
    writeFixture(function () {
      c.parent = a;
    });
    refused([align([a, c], "comp", "left", "top")], "UNSUPPORTED", "parented layer", [a, c]);
    writeFixture(function () {
      c.parent = null;
    });
    resetRow();
    var exprProp = b.property("ADBE Transform Group").property("ADBE Position");
    writeFixture(function () {
      exprProp.expression = "value";
    });
    refused([align([a, b], "comp", "left", "top")], "UNSUPPORTED", "expression-driven Position", [
      a,
      b
    ]);
    writeFixture(function () {
      exprProp.expression = "";
    });
    writeFixture(function () {
      exprProp.dimensionsSeparated = true;
      selectOnlySentinel();
    });
    refused([align([a, b], "comp", "left", "top")], "UNSUPPORTED", "separated Position", [a, b]);
    writeFixture(function () {
      exprProp.dimensionsSeparated = false;
      selectOnlySentinel();
    });
    layerCount = comp.numLayers;
    refused(
      [
        { op: "createNull", ref: "n", name: "Align null", position: [100, 100] },
        {
          op: "align",
          layers: [{ ref: "n" }, { id: a.id }],
          to: "comp",
          x: "left",
          y: null,
          frame: 0
        }
      ],
      "UNSUPPORTED",
      "null layer (no measurable box)",
      [a]
    );
    check(comp.numLayers === layerCount, "Refused null batch created no layer");
    resetRow();

    // 12. After all refusals the layers still align normally.
    raw = handwritten([align([a, b, c], "comp", "center", "center")]);
    check(ok(raw), "align works again after the refusals: " + raw.substr(0, 200));
    near(boxOf(a)[0] + boxOf(a)[2] / 2, 960, "a centred after refusals");
    near(boxOf(c)[1] + boxOf(c)[3] / 2, 540, "c centred after refusals");
    check(
      comp.selectedLayers.length === 1 && comp.selectedLayers[0].id === sentinel.id,
      "Selection restored after align and refusals"
    );
  } catch (error) {
    failed += 1;
    lines[lines.length] = errorText(error);
  } finally {
    try {
      writeFixture(function () {
        var idx, r;
        for (idx = scratch.length - 1; idx >= 0; idx -= 1) {
          require(scratch[idx].comment === owner &&
            scratch[idx].usedIn.length === 0, "Exact unused scratch comp required for cleanup");
          for (r = 1; r <= app.project.renderQueue.numItems; r += 1)
            require(app.project.renderQueue.item(r).comp.id !==
              scratch[idx].id, "Scratch comp is queued; retained");
          scratch[idx].remove();
        }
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
        "Original project item metadata preserved " + after.id
      );
    }
  }
  runner.report(failed === 0, passed + " passed, " + failed + " failed; AE " + app.version, lines);
})();
