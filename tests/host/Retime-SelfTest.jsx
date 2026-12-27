// Trusted compiler data (offsetKeys/scaleKeyTiming) through the built host,
// with independent native readback of every key attribute (Stage 4b).
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @RETIME_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 retime=" + nonce,
    scratch = [],
    scratchIds = [],
    originalIds,
    originalQueue,
    originalActive,
    callbacks = [],
    passed = 0,
    failed = 0,
    lines = [],
    fd,
    i;
  function require(ok, label) {
    if (!ok) throw new Error(label);
  }
  function check(ok, label) {
    if (ok) passed += 1;
    else {
      failed += 1;
      if (lines.length < 80) lines[lines.length] = label;
    }
  }
  function own(o, k) {
    return Object.prototype.hasOwnProperty.call(o, k);
  }
  function ids() {
    var a = [],
      n;
    for (n = 1; n <= app.project.numItems; n += 1) a[a.length] = app.project.item(n).id;
    return a.join(",");
  }
  function selected(comp) {
    var a = [],
      n;
    for (n = 0; n < comp.selectedLayers.length; n += 1) a[a.length] = comp.selectedLayers[n].id;
    return a.join(",");
  }
  function encode(value) {
    var a = [],
      text = "",
      n,
      code,
      hex,
      key;
    if (value === null || value === undefined) return "null";
    if (typeof value === "number") return isFinite(value) ? String(value) : "null";
    if (typeof value === "boolean") return String(value);
    if (typeof value === "string") {
      for (n = 0; n < value.length; n += 1) {
        code = value.charCodeAt(n);
        if (code < 32 || code > 126 || code === 34 || code === 92) {
          hex = code.toString(16);
          while (hex.length < 4) hex = "0" + hex;
          text += "\\u" + hex;
        } else text += value.charAt(n);
      }
      return '"' + text + '"';
    }
    if (value instanceof Array) {
      for (n = 0; n < value.length; n += 1) a[a.length] = encode(value[n]);
      return "[" + a.join(",") + "]";
    }
    for (key in value) if (own(value, key)) a[a.length] = encode(key) + ":" + encode(value[key]);
    return "{" + a.join(",") + "}";
  }
  function copy(value) {
    var result, key, n;
    if (value === null || typeof value !== "object") return value;
    if (value instanceof Array) {
      result = [];
      for (n = 0; n < value.length; n += 1) result[n] = copy(value[n]);
      return result;
    }
    result = {};
    for (key in value) if (own(value, key)) result[key] = copy(value[key]);
    return result;
  }
  function call(method, params) {
    return $.global.AEMotionAgent.execute(
      encode({ schemaVersion: 1, requestId: "retime_native", method: method, params: params })
    );
  }
  function revision(comp) {
    var raw = call("inspectComp", { compId: comp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(raw);
    require(raw.indexOf('"status":"ok"') >= 0 && match, "Native inspection failed: " + raw);
    return match[1];
  }
  function evidence(phase) {
    var file = new File(root + "/.local/stage-4/retime-native.json");
    file.encoding = "UTF-8";
    require(file.open("w"), "Native evidence write refused");
    try {
      file.write(
        encode({
          owner: owner,
          phase: phase,
          originalIds: originalIds || "",
          scratch: scratchIds,
          callbacks: callbacks
        })
      );
    } finally {
      file.close();
    }
  }
  function fixture(name) {
    for (var n = 0; n < fixtures.length; n += 1)
      if (fixtures[n].name === name) return copy(fixtures[n].batch);
    throw new Error("Missing compiled retime fixture " + name);
  }
  // Binds only the compiled comp, revision and inspected layer ID to the scratch fixture.
  function apply(comp, name, layer) {
    var batch = fixture(name),
      raw,
      n;
    batch.compId = comp.id;
    batch.expectRevision = revision(comp);
    for (n = 0; n < batch.operations.length; n += 1) batch.operations[n].layer = { id: layer.id };
    evidence("before-native-call");
    raw = call("applyBatch", { batch: batch });
    callbacks[callbacks.length] = { name: name, layerId: layer.id, raw: raw.substr(0, 400) };
    evidence("after-native-call");
    return raw;
  }
  function write(run) {
    app.beginUndoGroup("Motion MCP retime fixture");
    try {
      return run();
    } finally {
      app.endUndoGroup();
    }
  }
  function round(v) {
    var a = [],
      n;
    if (typeof v === "number") return Math.round(v * 10000) / 10000;
    if (v instanceof Array) {
      for (n = 0; n < v.length; n += 1) a[a.length] = round(v[n]);
      return a;
    }
    return v;
  }
  function spatial(prop) {
    return (
      prop.isSpatial &&
      (prop.propertyValueType === PropertyValueType.TwoD_SPATIAL ||
        prop.propertyValueType === PropertyValueType.ThreeD_SPATIAL)
    );
  }
  function valueText(prop, v) {
    if (prop.propertyValueType === PropertyValueType.SHAPE)
      return encode({
        v: round(v.vertices),
        i: round(v.inTangents),
        o: round(v.outTangents),
        c: v.closed
      });
    if (prop.propertyValueType === PropertyValueType.TEXT_DOCUMENT) return encode({ t: v.text });
    return encode(round(v));
  }
  // AE derives the speed of linear/hold sides (Shape paths read 1); only Bezier
  // side speeds are written and scale by the factor.
  function easeText(list, factor, type) {
    var a = [],
      n;
    for (n = 0; n < list.length; n += 1)
      a[a.length] = [
        type === KeyframeInterpolationType.BEZIER ? round(list[n].speed / factor) : "d",
        round(list[n].influence)
      ];
    return encode(a);
  }
  // Independent description of every key, optionally mapped to its expected state.
  function describe(prop, map, factor) {
    var keys = [],
      text = prop.propertyValueType === PropertyValueType.TEXT_DOCUMENT,
      n,
      d,
      roving,
      automatic;
    for (n = 1; n <= prop.numKeys; n += 1) {
      roving = spatial(prop) && prop.keyRoving(n);
      automatic = !text && prop.keyTemporalAutoBezier(n);
      d = {
        time: roving ? "derived" : Math.round(map(prop.keyTime(n)) / fd),
        value: valueText(prop, prop.keyValue(n)),
        interp: prop.keyInInterpolationType(n) + "/" + prop.keyOutInterpolationType(n),
        selected: prop.keySelected(n),
        label: prop.keyLabel(n)
      };
      if (!text) {
        d.continuity = encode([prop.keyTemporalContinuous(n), automatic]);
        d.ease =
          roving || automatic
            ? "derived"
            : easeText(prop.keyInTemporalEase(n), factor, prop.keyInInterpolationType(n)) +
              easeText(prop.keyOutTemporalEase(n), factor, prop.keyOutInterpolationType(n));
      }
      if (spatial(prop)) {
        d.tangents = encode([
          round(prop.keyInSpatialTangent(n)),
          round(prop.keyOutSpatialTangent(n))
        ]);
        d.spatial = encode([prop.keySpatialContinuous(n), prop.keySpatialAutoBezier(n), roving]);
      }
      keys[keys.length] = d;
    }
    return {
      keys: keys,
      expression: prop.canSetExpression ? prop.expression + "|" + prop.expressionEnabled : ""
    };
  }
  function same(kind, label, expected, actual) {
    var n, field;
    check(expected.keys.length === actual.keys.length, kind + " " + label + " key count");
    check(expected.expression === actual.expression, kind + " " + label + " expression");
    for (n = 0; n < expected.keys.length && n < actual.keys.length; n += 1)
      for (field in expected.keys[n])
        if (own(expected.keys[n], field)) {
          if (expected.keys[n][field] === "derived") continue;
          check(
            String(expected.keys[n][field]) === String(actual.keys[n][field]),
            kind +
              " " +
              label +
              " k" +
              (n + 1) +
              " " +
              field +
              " " +
              expected.keys[n][field] +
              " -> " +
              actual.keys[n][field]
          );
        }
  }
  function frames(f) {
    return f * fd;
  }
  function shape(points) {
    var s = new Shape(),
      zero = [],
      n;
    for (n = 0; n < points.length; n += 1) zero[n] = [0, 0];
    s.vertices = points;
    s.inTangents = zero;
    s.outTangents = zero;
    s.closed = true;
    return s;
  }
  // Keys at 0,10,20,40 with mixed controls; never leaves a Bezier side below 0.1.
  function seed(prop, values) {
    var t = [0, 10, 20, 40],
      n,
      dims,
      a,
      b,
      e;
    for (n = 0; n < 4; n += 1) prop.setValueAtTime(frames(t[n]), values[n]);
    if (prop.propertyValueType === PropertyValueType.TEXT_DOCUMENT) {
      prop.setSelectedAtKey(2, true);
      prop.setLabelAtKey(3, 5);
      return;
    }
    dims = prop.keyInTemporalEase(1).length;
    a = [];
    b = [];
    for (e = 0; e < dims; e += 1) {
      a[a.length] = new KeyframeEase(spatial(prop) ? 120 : 3 + e, 60 - e * 10);
      b[b.length] = new KeyframeEase(spatial(prop) ? 90 : 2 + e, 25 + e * 5);
    }
    prop.setTemporalEaseAtKey(2, a, b);
    prop.setInterpolationTypeAtKey(
      2,
      KeyframeInterpolationType.BEZIER,
      KeyframeInterpolationType.BEZIER
    );
    prop.setTemporalContinuousAtKey(2, true);
    prop.setInterpolationTypeAtKey(
      3,
      KeyframeInterpolationType.HOLD,
      KeyframeInterpolationType.HOLD
    );
    prop.setInterpolationTypeAtKey(
      4,
      KeyframeInterpolationType.BEZIER,
      KeyframeInterpolationType.BEZIER
    );
    prop.setTemporalAutoBezierAtKey(4, true);
    if (spatial(prop)) {
      prop.setSpatialAutoBezierAtKey(2, false);
      prop.setSpatialContinuousAtKey(2, false);
      prop.setSpatialTangentsAtKey(
        2,
        prop.value.length === 3 ? [-30, 10, 0] : [-30, 10],
        prop.value.length === 3 ? [40, -20, 0] : [40, -20]
      );
      prop.setInterpolationTypeAtKey(
        3,
        KeyframeInterpolationType.BEZIER,
        KeyframeInterpolationType.BEZIER
      );
      prop.setRovingAtKey(3, true);
    }
    prop.setLabelAtKey(1, 3);
    prop.setSelectedAtKey(3, true);
  }
  function transform(layer, name) {
    return layer.property("ADBE Transform Group").property(name);
  }
  try {
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    originalActive = app.project.activeItem ? app.project.activeItem.id : null;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    var comp,
      main,
      textLayer,
      remapLayer,
      separated,
      lowInfluence,
      bare,
      sentinel,
      source,
      getters = {},
      kind,
      raw,
      expected,
      before,
      selection;
    write(function () {
      comp = app.project.items.addComp("Motion MCP retime " + nonce, 1920, 1080, 1, 20, 30);
      comp.comment = owner;
      scratch[scratch.length] = comp;
      scratchIds[scratchIds.length] = comp.id;
      source = app.project.items.addComp(
        "Motion MCP retime source " + nonce,
        1920,
        1080,
        1,
        10,
        30
      );
      source.comment = owner;
      scratch[scratch.length] = source;
      scratchIds[scratchIds.length] = source.id;
      fd = comp.frameDuration;
      main = comp.layers.addShape();
      main.comment = owner;
      main.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
      main
        .property("ADBE Root Vectors Group")
        .property(1)
        .property("ADBE Vectors Group")
        .addProperty("ADBE Vector Shape - Rect");
      main
        .property("ADBE Root Vectors Group")
        .property(1)
        .property("ADBE Vectors Group")
        .addProperty("ADBE Vector Shape - Group");
      main
        .property("ADBE Root Vectors Group")
        .property(1)
        .property("ADBE Vectors Group")
        .addProperty("ADBE Vector Graphic - Fill");
      main.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
      main.property("ADBE Effect Parade").addProperty("ADBE Gaussian Blur 2");
      main.property("ADBE Effect Parade").addProperty("ADBE Drop Shadow");
      main.property("ADBE Effect Parade").addProperty("ADBE Checkbox Control");
      function vectors(index) {
        return main
          .property("ADBE Root Vectors Group")
          .property(1)
          .property("ADBE Vectors Group")
          .property(index);
      }
      getters.position = function () {
        return transform(main, "ADBE Position");
      };
      getters.scale = function () {
        return transform(main, "ADBE Scale");
      };
      getters.rotation = function () {
        return transform(main, "ADBE Rotate Z");
      };
      getters.opacity = function () {
        return transform(main, "ADBE Opacity");
      };
      getters.rectSize = function () {
        return vectors(1).property("ADBE Vector Rect Size");
      };
      getters.shapePath = function () {
        return vectors(2).property("ADBE Vector Shape");
      };
      getters.fillColor = function () {
        return vectors(3).property("ADBE Vector Fill Color");
      };
      getters.maskPath = function () {
        return main.property("ADBE Mask Parade").property(1).property("ADBE Mask Shape");
      };
      getters.blur = function () {
        return main
          .property("ADBE Effect Parade")
          .property(1)
          .property("ADBE Gaussian Blur 2-0001");
      };
      getters.shadowColor = function () {
        return main.property("ADBE Effect Parade").property(2).property("ADBE Drop Shadow-0001");
      };
      // Hold-only: AE refuses any ease or Bezier write on these keys.
      getters.checkbox = function () {
        return main
          .property("ADBE Effect Parade")
          .property(3)
          .property("ADBE Checkbox Control-0001");
      };
      getters.checkbox().setValuesAtTimes([frames(10), frames(20), frames(30)], [0, 1, 0]);
      seed(getters.position(), [
        [100, 100],
        [600, 300],
        [900, 700],
        [1500, 500]
      ]);
      seed(getters.scale(), [
        [0, 0, 100],
        [120, 80, 100],
        [100, 100, 100],
        [50, 150, 100]
      ]);
      seed(getters.rotation(), [0, 90, 180, 720]);
      seed(getters.opacity(), [0, 40, 100, 20]);
      seed(getters.rectSize(), [
        [10, 10],
        [200, 100],
        [300, 300],
        [50, 400]
      ]);
      seed(getters.shapePath(), [
        shape([
          [0, 0],
          [100, 0],
          [100, 100]
        ]),
        shape([
          [0, 0],
          [150, 20],
          [80, 160]
        ]),
        shape([
          [10, 10],
          [120, 0],
          [100, 90]
        ]),
        shape([
          [0, 50],
          [100, 0],
          [60, 120]
        ])
      ]);
      seed(getters.fillColor(), [
        [1, 0, 0, 1],
        [0, 1, 0, 1],
        [0, 0, 1, 1],
        [1, 1, 0, 1]
      ]);
      seed(getters.maskPath(), [
        shape([
          [0, 0],
          [400, 0],
          [400, 400],
          [0, 400]
        ]),
        shape([
          [50, 0],
          [450, 50],
          [400, 450],
          [0, 350]
        ]),
        shape([
          [0, 20],
          [380, 0],
          [420, 380],
          [20, 420]
        ]),
        shape([
          [10, 10],
          [390, 10],
          [390, 390],
          [10, 390]
        ])
      ]);
      seed(getters.blur(), [0, 25, 5, 60]);
      seed(getters.shadowColor(), [
        [0, 0, 0, 1],
        [1, 0, 0, 1],
        [0, 0, 1, 1],
        [1, 1, 1, 1]
      ]);
      main.marker.setValueAtTime(frames(15), new MarkerValue("stays"));

      textLayer = comp.layers.addText("A");
      textLayer.comment = owner;
      getters.sourceText = function () {
        return textLayer.property("ADBE Text Properties").property("ADBE Text Document");
      };
      getters.textOpacity = function () {
        return transform(textLayer, "ADBE Opacity");
      };
      seed(getters.sourceText(), [
        new TextDocument("A"),
        new TextDocument("B"),
        new TextDocument("C"),
        new TextDocument("D")
      ]);
      seed(getters.textOpacity(), [10, 50, 90, 30]);
      getters.textOpacity().expression = "value";

      separated = comp.layers.addShape();
      separated.comment = owner;
      transform(separated, "ADBE Position").dimensionsSeparated = true;
      getters.positionX = function () {
        return transform(separated, "ADBE Position_0");
      };
      seed(getters.positionX(), [100, 500, 900, 300]);

      remapLayer = comp.layers.add(source);
      remapLayer.comment = owner;
      remapLayer.timeRemapEnabled = true;
      getters.timeRemap = function () {
        return remapLayer.property("ADBE Time Remapping");
      };
      while (getters.timeRemap().numKeys > 1)
        getters.timeRemap().removeKey(getters.timeRemap().numKeys);
      seed(getters.timeRemap(), [0, 2, 1, 4]);

      // A never-eased linear side converted to Bezier reads influence 0.
      lowInfluence = comp.layers.addShape();
      lowInfluence.comment = owner;
      transform(lowInfluence, "ADBE Opacity").setValueAtTime(0, 0);
      transform(lowInfluence, "ADBE Opacity").setValueAtTime(frames(10), 100);
      transform(lowInfluence, "ADBE Opacity").setInterpolationTypeAtKey(
        1,
        KeyframeInterpolationType.LINEAR,
        KeyframeInterpolationType.BEZIER
      );
      bare = comp.layers.addShape();
      bare.comment = owner;
      sentinel = comp.layers.addShape();
      sentinel.name = "Unowned sentinel";
      sentinel.selected = true;
    });
    var layerOf = {
      position: main,
      scale: main,
      rotation: main,
      opacity: main,
      rectSize: main,
      shapePath: main,
      fillColor: main,
      maskPath: main,
      blur: main,
      shadowColor: main,
      checkbox: main,
      sourceText: textLayer,
      textOpacity: textLayer,
      positionX: separated,
      timeRemap: remapLayer
    };
    var steps = [
      [
        "offsetLater",
        function (t) {
          return t + frames(7);
        },
        1
      ],
      [
        "offsetEarlier",
        function (t) {
          return t - frames(5);
        },
        1
      ],
      [
        "scaleSlower",
        function (t) {
          return Math.round(2 + (t / fd - 2) * 1.5) * fd;
        },
        1.5
      ]
    ];
    var targets = [main, textLayer, separated, remapLayer],
      step,
      t;
    for (step = 0; step < steps.length; step += 1)
      for (t = 0; t < targets.length; t += 1) {
        expected = {};
        for (kind in getters)
          if (own(getters, kind) && layerOf[kind] === targets[t])
            expected[kind] = describe(getters[kind](), steps[step][1], steps[step][2]);
        selection = selected(comp);
        raw = apply(comp, steps[step][0], targets[t]);
        check(
          raw.indexOf('"status":"ok"') >= 0,
          steps[step][0] + " layer " + t + ": " + raw.substr(0, 300)
        );
        check(selected(comp) === selection, steps[step][0] + " selection restored");
        for (kind in expected)
          if (own(expected, kind))
            same(
              kind,
              steps[step][0],
              expected[kind],
              describe(
                getters[kind](),
                function (x) {
                  return x;
                },
                1
              )
            );
      }
    check(Math.round(main.marker.keyTime(1) / fd) === 15, "Layer marker not moved");
    check(remapLayer.timeRemapEnabled === true, "Time Remapping stays enabled");
    check(sentinel.selected === true, "Unowned sentinel stays selected");

    // Refusals before mutation: revision and keys unchanged.
    var refusals = [
      ["offsetLater", lowInfluence, "UNSUPPORTED", "low influence"],
      ["offsetLater", bare, "INVALID_VALUE", "no keys"],
      ["scaleMerge", main, "INVALID_VALUE", "merged keys"]
    ];
    for (i = 0; i < refusals.length; i += 1) {
      before = revision(comp);
      expected = describe(
        transform(refusals[i][1], "ADBE Opacity"),
        function (x) {
          return x;
        },
        1
      );
      raw = apply(comp, refusals[i][0], refusals[i][1]);
      check(
        raw.indexOf('"status":"error"') >= 0 &&
          raw.indexOf('"code":"' + refusals[i][2] + '"') >= 0 &&
          raw.indexOf('"partialChanges":false') >= 0,
        "Refused " + refusals[i][3] + ": " + raw.substr(0, 300)
      );
      check(revision(comp) === before, "Refusal kept revision: " + refusals[i][3]);
      same(
        "opacity",
        "refused " + refusals[i][3],
        expected,
        describe(
          transform(refusals[i][1], "ADBE Opacity"),
          function (x) {
            return x;
          },
          1
        )
      );
    }
  } catch (error) {
    failed += 1;
    lines[lines.length] =
      (error.description || error.message || "Unexpected retime harness error") +
      " line " +
      error.line;
  } finally {
    $.global.AEMotionAgent = priorHost;
    try {
      write(function () {
        for (var q = 0; q < scratch.length; q += 1) {
          require(scratch[q].comment === owner, "Scratch ownership changed; retained");
          scratch[q].remove();
        }
      });
      if (originalIds !== undefined) {
        check(ids() === originalIds, "Original project IDs preserved");
        check(app.project.renderQueue.numItems === originalQueue, "Original queue count preserved");
        check(
          (app.project.activeItem ? app.project.activeItem.id : null) === originalActive,
          "Original active item preserved"
        );
      }
    } catch (cleanupError) {
      failed += 1;
      lines[lines.length] =
        cleanupError.description || "Unsafe retime cleanup refused; resources retained";
    }
  }
  try {
    evidence(failed === 0 ? "native-complete-cleaned" : "native-complete-failed");
  } catch (evidenceError) {
    failed += 1;
    lines[lines.length] = "Final native evidence write failed";
  }
  if (runner)
    runner.report(
      failed === 0,
      passed + " passed, " + failed + " failed; AE " + app.version,
      lines
    );
})();
