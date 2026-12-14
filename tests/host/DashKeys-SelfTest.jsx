// Trusted Node-compiled dash DATA plus fixed hand-written batches; no AI code.
// Probes the seven native dash slots for keys (D20 extension): setValueAtTime,
// removeKey, setInterpolationTypeAtKey and the inspection walk of nested slots.
(function () {
  var runner = $.global.AE_SELFTEST,
    spec = /* @DASH_SPEC@ */ {},
    keyBudget = /* @DASH_KEY_BUDGET@ */ 60,
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 dash-keys=" + nonce,
    shapes = {
      root: "ADBE Root Vectors Group",
      group: "ADBE Vector Group",
      contents: "ADBE Vectors Group",
      rect: "ADBE Vector Shape - Rect",
      stroke: "ADBE Vector Graphic - Stroke"
    },
    comp = null,
    layer = null,
    strokePath = [1, 2],
    passed = 0,
    failed = 0,
    lines = [],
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
  function near(a, b) {
    return Math.abs(a - b) < 0.00001;
  }
  function at(target, path) {
    var group = target.property(shapes.root),
      item = null,
      i;
    for (i = 0; i < path.length; i += 1) {
      if (i > 0) group = item.property(shapes.contents);
      item = group.property(path[i]);
    }
    return item;
  }
  function dashes() {
    return at(layer, strokePath).property(spec.group);
  }
  function slot(name) {
    var property = dashes().property(name);
    require(property, "Missing native dash slot " + name);
    return property;
  }
  function active(name) {
    return slot(name).canSetExpression === true;
  }
  function interpName(value) {
    if (value === KeyframeInterpolationType.LINEAR) return "linear";
    if (value === KeyframeInterpolationType.HOLD) return "hold";
    if (value === KeyframeInterpolationType.BEZIER) return "bezier";
    return String(value);
  }
  // "frame:value:in/out" per key, in native order.
  function keyState(name) {
    var property = slot(name),
      out = [],
      i;
    for (i = 1; i <= property.numKeys; i += 1)
      out[out.length] =
        Math.round(property.keyTime(i) / comp.frameDuration) +
        ":" +
        property.keyValue(i) +
        ":" +
        interpName(property.keyInInterpolationType(i)) +
        "/" +
        interpName(property.keyOutInterpolationType(i));
    return out.join(",");
  }
  function activeCount() {
    var count = 0,
      i;
    for (i = 1; i <= dashes().numProperties; i += 1)
      if (dashes().property(i).canSetExpression === true) count += 1;
    return count;
  }
  function encode(value) {
    var values = [],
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
      for (i = 0; i < value.length; i += 1) values[values.length] = encode(value[i]);
      return "[" + values.join(",") + "]";
    }
    for (key in value)
      if (Object.prototype.hasOwnProperty.call(value, key))
        values[values.length] = encode(key) + ":" + encode(value[key]);
    return "{" + values.join(",") + "}";
  }
  function call(method, params) {
    return $.global.AEMotionAgent.execute(
      encode({ schemaVersion: 1, requestId: "dash_native", method: method, params: params })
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
        taskId: "dash_keys",
        summary: "Dash key check",
        compId: comp.id,
        expectRevision: revision(),
        operations: operations
      }
    });
  }
  function dashPatch(dashesValue) {
    return {
      op: "setStroke",
      layer: { id: layer.id },
      vector: strokePath,
      stroke: { dashes: dashesValue }
    };
  }
  function strip(raw) {
    return raw.substr(0, 260);
  }
  function createdId(raw, name) {
    var match = /"createdRefs":\{[^}]*\}/.exec(raw),
      found;
    require(match && raw.indexOf('"createdRefs":{}') < 0, "Missing created refs: " + raw);
    found = new RegExp('"' + name + '":([0-9]+)').exec(match[0]);
    require(found, "Missing created ref " + name + ": " + raw);
    return Number(found[1]);
  }
  function writeFixture(run) {
    app.beginUndoGroup("Motion MCP dash keys fixture");
    try {
      return run();
    } finally {
      app.endUndoGroup();
    }
  }
  try {
    require(runner &&
      runner.unattended &&
      app.project &&
      /^2[67]\./.test(app.version), "Guarded existing AE 2026 or 2027 required");
    require(app.project.numItems <= 10000, "Bounded harness inventory");
    // One scratch comp with one shape layer carrying a rect and a solid stroke.
    writeFixture(function () {
      comp = app.project.items.addComp(
        "Motion MCP dash keys " + nonce,
        1920,
        1080,
        1,
        4,
        30000 / 1001
      );
      comp.comment = owner;
      layer = comp.layers.addShape();
      layer.name = "Dash keys artwork";
      layer.comment = owner;
    });
    require(comp && layer, "Scratch artwork created");
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    writeFixture(function () {
      var group = layer.property(shapes.root);
      require(group.canAddProperty(shapes.group), "Verified vector group matchName");
      group.addProperty(shapes.group);
      require(at(layer, [1])
        .property(shapes.contents)
        .canAddProperty(shapes.rect), "Verified rect matchName");
      at(layer, [1]).property(shapes.contents).addProperty(shapes.rect);
      require(at(layer, [1])
        .property(shapes.contents)
        .canAddProperty(shapes.stroke), "Verified stroke matchName");
      at(layer, [1]).property(shapes.contents).addProperty(shapes.stroke);
    });
    // (1) The dashes group holds seven fixed slots in the contract's order and
    // every slot starts inactive (AE 26.5: a fresh stroke has no dashes).
    check(dashes().numProperties === 7, "Dashes group holds seven slots");
    for (i = 0; i < spec.pairs.length; i += 1)
      check(
        dashes().property(i * 2 + 1).matchName === spec.pairs[i][0] &&
          dashes().property(i * 2 + 2).matchName === spec.pairs[i][1],
        "Dash/Gap " + (i + 1) + " matchNames match the contract"
      );
    check(
      dashes().property(7).matchName === spec.offsetProperty,
      "Offset matchName matches the contract"
    );
    check(activeCount() === 0, "A fresh stroke has no active dash slot");
    check(
      slot(spec.pairs[0][0]).propertyValueType === PropertyValueType.OneD,
      "A dash slot is a OneD property"
    );
    check(slot(spec.pairs[0][0]).canVaryOverTime === true, "A dash slot can vary over time");
    // (2) Keyed dash, gap and offset slots through the host.
    var raw = apply([
      dashPatch({
        pattern: [
          {
            dash: [
              { frame: 0, value: 6, ease: "linear" },
              { frame: 20, value: 18, ease: "easeOut" }
            ],
            gap: 4
          }
        ],
        offset: [
          { frame: 0, value: 0, ease: "hold" },
          { frame: 30, value: 20, ease: "ease" }
        ]
      })
    ]);
    check(raw.indexOf('"status":"ok"') >= 0, "Keyed dash set applied: " + strip(raw));
    check(
      keyState(spec.pairs[0][0]) === "0:6:linear/linear,20:18:linear/bezier",
      "Dash keys land with their named eases: " + keyState(spec.pairs[0][0])
    );
    check(keyState(spec.pairs[0][1]) === "", "A static gap slot stays unkeyed");
    check(near(slot(spec.pairs[0][1]).value, 4), "A static gap slot takes its value");
    check(
      keyState(spec.offsetProperty) === "0:0:hold/hold,30:20:bezier/bezier",
      "Offset keys land with their named eases: " + keyState(spec.offsetProperty)
    );
    check(
      activeCount() === 3,
      "Two dash slots plus the offset are active, the other four stay inactive"
    );
    check(
      near(slot(spec.offsetProperty).value, 0),
      "A keyed slot's value reads the key at the comp's first frame"
    );
    // (3) Inspection reports the keys of the nested dash slots.
    raw = call("inspectLayers", { compId: comp.id, layerIds: [layer.id] });
    check(
      raw.indexOf('"keyed":true,"expressionEnabled":false}') >= 0 &&
        raw.indexOf('"pattern":[{"dash":6,"gap":4}],"offset":0,"keyed":true') >= 0,
      "Inspection reports the dash set as keyed: " + strip(raw)
    );
    check(
      raw.indexOf(
        '"path":["' +
          shapes.root +
          '","' +
          shapes.group +
          '","' +
          shapes.contents +
          '","' +
          shapes.stroke +
          '","' +
          spec.group +
          '","' +
          spec.offsetProperty +
          '"]'
      ) >= 0 && raw.indexOf('"planEase":{"ease":"hold"}') >= 0,
      "vectors.keyed lists the keyed offset slot with its eases"
    );
    check(
      raw.indexOf(
        '"path":["' +
          shapes.root +
          '","' +
          shapes.group +
          '","' +
          shapes.contents +
          '","' +
          shapes.stroke +
          '","' +
          spec.group +
          '","' +
          spec.pairs[0][0] +
          '"]'
      ) >= 0,
      "vectors.keyed lists the keyed dash slot"
    );
    // (4) A static set clears the keys of every slot it writes.
    raw = apply([dashPatch({ pattern: [{ dash: 9, gap: 3 }] })]);
    check(raw.indexOf('"status":"ok"') >= 0, "Static set applied: " + strip(raw));
    check(
      keyState(spec.pairs[0][0]) === "" && near(slot(spec.pairs[0][0]).value, 9),
      "A static dash write removes the old keys and takes the value"
    );
    check(keyState(spec.pairs[0][1]) === "", "A static gap write removes the old keys");
    check(
      !active(spec.offsetProperty) && keyState(spec.offsetProperty) === "",
      "The dropped keyed offset slot is inactive and has no keys (active " +
        active(spec.offsetProperty) +
        ", keys '" +
        keyState(spec.offsetProperty) +
        "')"
    );
    // (5) A new keyed set replaces the keys wholesale.
    raw = apply([
      dashPatch({
        pattern: [
          {
            dash: [
              { frame: 0, value: 4, ease: "ease" },
              { frame: 10, value: 8, ease: "hold" },
              { frame: 40, value: 12, ease: "easeIn" }
            ],
            gap: 5
          }
        ]
      })
    ]);
    check(raw.indexOf('"status":"ok"') >= 0, "Second keyed set applied: " + strip(raw));
    check(
      keyState(spec.pairs[0][0]) === "0:4:bezier/bezier,10:8:hold/hold,40:12:bezier/linear",
      "A keyed replacement replaces the keys: " + keyState(spec.pairs[0][0])
    );
    // (6) Re-adding a removed slot gives a fresh keyless property.
    raw = apply([dashPatch(null)]);
    check(raw.indexOf('"status":"ok"') >= 0, "dashes null applied: " + strip(raw));
    check(activeCount() === 0, "dashes null deactivates every slot");
    raw = apply([dashPatch({ pattern: [{ dash: 2, gap: 2 }] })]);
    check(
      raw.indexOf('"status":"ok"') >= 0 &&
        keyState(spec.pairs[0][0]) === "" &&
        near(slot(spec.pairs[0][0]).value, 2),
      "A reactivated keyed slot comes back without keys: " + strip(raw)
    );
    // (7) Expression-driven slots refuse the whole set before any write.
    writeFixture(function () {
      require(dashes().canAddProperty(spec.offsetProperty), "Verified offset slot matchName");
      dashes().addProperty(spec.offsetProperty);
      slot(spec.offsetProperty).expression = "value";
    });
    var before = revision(),
      writes = dashes().property(spec.offsetProperty).numKeys;
    raw = apply([dashPatch({ pattern: [{ dash: 4, gap: 4 }] })]);
    check(raw.indexOf('"code":"UNSUPPORTED"') >= 0, "Expression-driven set refused: " + strip(raw));
    check(
      revision() === before && dashes().property(spec.offsetProperty).numKeys === writes,
      "Expression refusal is pre-mutation"
    );
    writeFixture(function () {
      slot(spec.offsetProperty).expression = "";
      slot(spec.offsetProperty).remove();
    });
    // (8) Out-of-comp key frames and an over-budget key list refuse.
    raw = apply([
      dashPatch({
        pattern: [
          {
            dash: [
              { frame: 0, value: 4, ease: "linear" },
              {
                frame: Math.round(comp.duration / comp.frameDuration) + 10,
                value: 8,
                ease: "linear"
              }
            ],
            gap: 4
          }
        ]
      })
    ]);
    check(
      raw.indexOf('"code":"INVALID_VALUE"') >= 0,
      "Out-of-comp key frame refused: " + strip(raw)
    );
    var many = [],
      k;
    for (k = 0; k <= keyBudget; k += 1) many[many.length] = { frame: k, value: 4, ease: "linear" };
    raw = apply([dashPatch({ pattern: [{ dash: many, gap: 4 }] })]);
    check(
      raw.indexOf('"code":"INVALID_VALUE"') >= 0,
      "More keys than the budget refused: " + strip(raw)
    );
    // (9) A duplicate keeps its own copy of the keyed dash slots.
    raw = apply([dashPatch({ pattern: [{ dash: 7, gap: 7 }], offset: 6 })]);
    check(raw.indexOf('"status":"ok"') >= 0, "Pre-duplicate set applied: " + strip(raw));
    raw = apply([
      { op: "duplicate", layer: { id: layer.id }, ref: "copy", name: "Dash keys copy" }
    ]);
    check(raw.indexOf('"status":"ok"') >= 0, "Duplicate applied: " + strip(raw));
    var copy = app.project.layerByID(createdId(raw, "copy"));
    check(copy && copy.id !== layer.id, "The duplicate is a distinct layer");
    check(
      copy
        .property(shapes.root)
        .property(1)
        .property(shapes.contents)
        .property(2)
        .property(spec.group)
        .property(spec.pairs[0][0]).numKeys === 0 &&
        near(
          copy
            .property(shapes.root)
            .property(1)
            .property(shapes.contents)
            .property(2)
            .property(spec.group)
            .property(spec.pairs[0][0]).value,
          7
        ),
      "The copy carries the dash set and its own (unkeyed) slots"
    );
    check(
      active(spec.pairs[0][0]) && keyState(spec.pairs[0][0]) === "",
      "The original keeps its set"
    );
  } catch (error) {
    failed += 1;
    lines[lines.length] = error.description || error.message || "Native dash keys failure";
  } finally {
    if (comp) {
      try {
        writeFixture(function () {
          require(comp.comment === owner, "Scratch comp ownership changed; retained");
          comp.remove();
        });
      } catch (cleanupError) {
        failed += 1;
        lines[lines.length] =
          cleanupError.description || cleanupError.message || "Scratch comp cleanup refused";
      }
    }
    $.global.AEMotionAgent = priorHost;
  }
  runner.report(failed === 0, passed + " passed, " + failed + " failed; AE " + app.version, lines);
})();
