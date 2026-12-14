// Trusted Node-compiled gradient DATA plus fixed hand-written refusal
// batches; no AI code. Probes every unverified D33 native assumption
// (G-Fill / G-Stroke child matchNames, Grad Type 1/2, highlight writability
// for linear and radial, start/end 2D points, opacity, stroke width/cap/join/
// miter/dashes, inspection readback, keyed properties, refusals, and an
// informational probe on ADBE Vector Grad Colors).
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @GRADIENT_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 gradients=" + nonce,
    shapes = {
      root: "ADBE Root Vectors Group",
      group: "ADBE Vector Group",
      contents: "ADBE Vectors Group",
      rect: "ADBE Vector Shape - Rect",
      gradientFill: "ADBE Vector Graphic - G-Fill",
      gradientStroke: "ADBE Vector Graphic - G-Stroke",
      gradientType: "ADBE Vector Grad Type",
      gradientStart: "ADBE Vector Grad Start Pt",
      gradientEnd: "ADBE Vector Grad End Pt",
      gradientHighlightLength: "ADBE Vector Grad HiLite Length",
      gradientHighlightAngle: "ADBE Vector Grad HiLite Angle",
      gradientColors: "ADBE Vector Grad Colors",
      fillOpacity: "ADBE Vector Fill Opacity",
      strokeOpacity: "ADBE Vector Stroke Opacity",
      strokeWidth: "ADBE Vector Stroke Width",
      strokeLineCap: "ADBE Vector Stroke Line Cap",
      strokeLineJoin: "ADBE Vector Stroke Line Join",
      strokeMiterLimit: "ADBE Vector Stroke Miter Limit",
      strokeDashes: "ADBE Vector Stroke Dashes"
    },
    comp = null,
    passed = 0,
    failed = 0,
    lines = [],
    infoLines = [],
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
    return Math.abs(a - b) <= 0.01;
  }
  function nearPair(a, b) {
    return a && b && a.length >= 2 && b.length >= 2 && near(a[0], b[0]) && near(a[1], b[1]);
  }
  function interpName(value) {
    if (value === KeyframeInterpolationType.LINEAR) return "linear";
    if (value === KeyframeInterpolationType.HOLD) return "hold";
    if (value === KeyframeInterpolationType.BEZIER) return "bezier";
    return String(value);
  }
  function at(layer, path) {
    var group = layer.property(shapes.root),
      item = null,
      k;
    for (k = 0; k < path.length; k += 1) {
      if (k > 0) group = item.property(shapes.contents);
      item = group.property(path[k]);
    }
    return item;
  }
  function encode(value) {
    var out, key, k, first;
    if (value === null || value === undefined) return "null";
    if (typeof value === "boolean" || typeof value === "number") return String(value);
    if (typeof value === "string")
      return (
        '"' +
        value
          .replace(/\\/g, "\\\\")
          .replace(/"/g, '\\"')
          .replace(/\r/g, "\\r")
          .replace(/\n/g, "\\n")
          .replace(/\t/g, "\\t") +
        '"'
      );
    if (value instanceof Array) {
      out = "[";
      for (k = 0; k < value.length; k += 1) {
        if (k > 0) out += ",";
        out += encode(value[k]);
      }
      return out + "]";
    }
    out = "{";
    first = true;
    for (key in value)
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        if (!first) out += ",";
        first = false;
        out += encode(key) + ":" + encode(value[key]);
      }
    return out + "}";
  }
  function callHost(method, params) {
    var req = {
      schemaVersion: 1,
      requestId: "grad_" + passed + "_" + failed,
      method: method,
      params: params || {}
    };
    return $.global.AEMotionAgent.execute(encode(req));
  }
  function revision() {
    var raw = callHost("inspectComp", { compId: comp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(raw);
    require(raw.indexOf('"status":"ok"') >= 0 && match, "inspectComp failed: " + raw);
    return match[1];
  }
  function refId(raw, refName) {
    var match = new RegExp('"' + refName + '":([0-9]+)').exec(raw);
    require(!!match, "Missing created ref " + refName + " in " + raw);
    return Number(match[1]);
  }
  function applyBatch(batch) {
    batch.compId = comp.id;
    batch.expectRevision = revision();
    return callHost("applyBatch", { batch: batch });
  }
  try {
    require(fixtures.length > 0, "Expected compiled gradient fixtures.");
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    require($.global.AEMotionAgent &&
      typeof $.global.AEMotionAgent.execute === "function", "Host missing.");
    comp = app.project.items.addComp("AEMotionAgent Gradients " + nonce, 1920, 1080, 1, 2, 30);
    comp.comment = owner;

    // 1. Direct native probes for every unverified D33 assumption.
    app.beginUndoGroup("Gradients Native Probe");
    try {
      var probeLayer = comp.layers.addShape();
      probeLayer.name = "Gradient Probe";
      var rootGroup = probeLayer.property(shapes.root);
      require(rootGroup &&
        typeof rootGroup.canAddProperty === "function", "probe: root group missing");
      require(rootGroup.canAddProperty(shapes.group), "probe: cannot add vector group");
      var g = rootGroup.addProperty(shapes.group);
      var gc = g.property(shapes.contents);
      require(gc && gc.canAddProperty(shapes.rect), "probe: cannot add rect");
      gc.addProperty(shapes.rect);

      // Probe G-Fill
      check(gc.canAddProperty(shapes.gradientFill), "probe: canAddProperty G-Fill");
      if (gc.canAddProperty(shapes.gradientFill)) {
        gc.addProperty(shapes.gradientFill);
        gc = probeLayer.property(shapes.root).property(1).property(shapes.contents);
        var gFill = gc.property(gc.numProperties);
        check(gFill && gFill.matchName === shapes.gradientFill, "probe: G-Fill matchName");
        var gfType = gFill.property(shapes.gradientType);
        var gfStart = gFill.property(shapes.gradientStart);
        var gfEnd = gFill.property(shapes.gradientEnd);
        var gfHLen = gFill.property(shapes.gradientHighlightLength);
        var gfHAng = gFill.property(shapes.gradientHighlightAngle);
        var gfColors = gFill.property(shapes.gradientColors);
        var gfOp = gFill.property(shapes.fillOpacity);
        check(!!gfType, "probe: G-Fill Grad Type exists");
        check(!!gfStart, "probe: G-Fill Grad Start Pt exists");
        check(!!gfEnd, "probe: G-Fill Grad End Pt exists");
        check(!!gfHLen, "probe: G-Fill Grad HiLite Length exists");
        check(!!gfHAng, "probe: G-Fill Grad HiLite Angle exists");
        check(!!gfColors, "probe: G-Fill Grad Colors exists");
        check(!!gfOp, "probe: G-Fill Fill Opacity exists");
        if (gfType) {
          check(gfType.value === 1, "probe: a new G-Fill starts linear (Grad Type 1)");
          gfType.setValue(1);
          check(gfType.value === 1, "probe: G-Fill Grad Type 1 (linear) reads back 1");
          // AE 26.5 hides Highlight Length/Angle on linear gradients: setValue
          // throws "property or a parent property is hidden" (D33 refusal).
          if (gfHLen) {
            var hiddenThrew = false;
            try {
              gfHLen.setValue(25);
            } catch (hiddenErr) {
              hiddenThrew = /hidden/i.test(String(hiddenErr));
            }
            check(hiddenThrew, "probe: G-Fill HiLite Length is hidden (unwritable) under linear");
          }
          gfType.setValue(2);
          check(gfType.value === 2, "probe: G-Fill Grad Type 2 (radial) reads back 2");
          if (gfHLen) {
            gfHLen.setValue(-50);
            check(near(gfHLen.value, -50), "probe: G-Fill HiLite Length -50 under radial");
          }
          if (gfHAng) {
            gfHAng.setValue(45);
            check(near(gfHAng.value, 45), "probe: G-Fill HiLite Angle writable under radial");
          }
        }
        // Informational probe on ADBE Vector Grad Colors (NOT a failure).
        if (gfColors) {
          var pvt = "unknown",
            canVary = false,
            canExpr = false,
            setThrew = "not-tried";
          try {
            pvt = String(gfColors.propertyValueType);
          } catch (e1) {}
          try {
            canVary = !!gfColors.canVaryOverTime;
          } catch (e2) {}
          try {
            canExpr = !!gfColors.canSetExpression;
          } catch (e3) {}
          try {
            gfColors.setValue([0, 1, 0, 0, 1, 0, 0, 1]);
            setThrew = "no-throw";
          } catch (e4) {
            setThrew = "threw:" + String(e4 && e4.message ? e4.message : e4);
          }
          infoLines[infoLines.length] =
            "INFO GradColors: valueType=" +
            pvt +
            " canVaryOverTime=" +
            canVary +
            " canSetExpression=" +
            canExpr +
            " setValue=" +
            setThrew;
        }
      }

      // Probe G-Stroke
      gc = probeLayer.property(shapes.root).property(1).property(shapes.contents);
      check(gc.canAddProperty(shapes.gradientStroke), "probe: canAddProperty G-Stroke");
      if (gc.canAddProperty(shapes.gradientStroke)) {
        gc.addProperty(shapes.gradientStroke);
        gc = probeLayer.property(shapes.root).property(1).property(shapes.contents);
        var gStroke = gc.property(gc.numProperties);
        check(gStroke && gStroke.matchName === shapes.gradientStroke, "probe: G-Stroke matchName");
        check(!!gStroke.property(shapes.gradientType), "probe: G-Stroke Grad Type exists");
        check(!!gStroke.property(shapes.gradientStart), "probe: G-Stroke Grad Start Pt exists");
        check(!!gStroke.property(shapes.gradientEnd), "probe: G-Stroke Grad End Pt exists");
        check(
          !!gStroke.property(shapes.gradientHighlightLength),
          "probe: G-Stroke HiLite Length exists"
        );
        check(
          !!gStroke.property(shapes.gradientHighlightAngle),
          "probe: G-Stroke HiLite Angle exists"
        );
        check(!!gStroke.property(shapes.gradientColors), "probe: G-Stroke Grad Colors exists");
        check(!!gStroke.property(shapes.strokeOpacity), "probe: G-Stroke Stroke Opacity exists");
        check(!!gStroke.property(shapes.strokeWidth), "probe: G-Stroke Stroke Width exists");
        check(!!gStroke.property(shapes.strokeLineCap), "probe: G-Stroke Line Cap exists");
        check(!!gStroke.property(shapes.strokeLineJoin), "probe: G-Stroke Line Join exists");
        check(!!gStroke.property(shapes.strokeMiterLimit), "probe: G-Stroke Miter Limit exists");
        check(!!gStroke.property(shapes.strokeDashes), "probe: G-Stroke Dashes exists");
      }
      probeLayer.remove();
    } finally {
      app.endUndoGroup();
    }

    // 2. Run compiled plan fixture: add + same-plan patch + keyed gradient fill & stroke.
    var planRaw = applyBatch(fixtures[0].batch);
    check(
      planRaw.indexOf('"status":"ok"') >= 0,
      "compiled gradientFillAndStroke batch ok: " + planRaw
    );
    if (planRaw.indexOf('"status":"ok"') >= 0) {
      var fillLayerId = refId(planRaw, "gFillShape");
      var strokeLayerId = refId(planRaw, "gStrokeShape");
      var fillLayer = app.project.layerByID(fillLayerId);
      var strokeLayer = app.project.layerByID(strokeLayerId);
      require(fillLayer && strokeLayer, "created gradient layers missing");

      var gfItem = at(fillLayer, [1, 2]);
      check(gfItem && gfItem.matchName === shapes.gradientFill, "G-Fill placed at [1,2]");
      check(gfItem.property(shapes.gradientType).value === 2, "G-Fill type radial (2)");
      check(
        near(gfItem.property(shapes.gradientHighlightLength).value, 45),
        "G-Fill highlightLength 45"
      );
      check(
        near(gfItem.property(shapes.gradientHighlightAngle).value, 30),
        "G-Fill highlightAngle 30"
      );
      check(near(gfItem.property(shapes.fillOpacity).value, 85), "G-Fill opacity 85");
      var startProp = gfItem.property(shapes.gradientStart);
      check(startProp.numKeys === 2, "G-Fill start has 2 keys");
      check(nearPair(startProp.keyValue(1), [-100, -20]), "G-Fill start key 1 value");
      check(nearPair(startProp.keyValue(2), [60, 40]), "G-Fill start key 2 value");
      check(
        interpName(startProp.keyOutInterpolationType(1)) === "linear",
        "G-Fill start key 1 linear"
      );
      // Key 2 is easeOut: linear in, bezier out (easeEffectKey).
      check(
        interpName(startProp.keyInInterpolationType(2)) === "linear",
        "G-Fill start key 2 easeOut linear in"
      );
      check(
        interpName(startProp.keyOutInterpolationType(2)) === "bezier",
        "G-Fill start key 2 easeOut bezier out"
      );

      var gsItem = at(strokeLayer, [1, 2]);
      check(gsItem && gsItem.matchName === shapes.gradientStroke, "G-Stroke placed at [1,2]");
      check(gsItem.property(shapes.gradientType).value === 1, "G-Stroke type linear (1)");
      check(nearPair(gsItem.property(shapes.gradientStart).value, [0, -140]), "G-Stroke start");
      check(nearPair(gsItem.property(shapes.gradientEnd).value, [0, 140]), "G-Stroke end");
      check(gsItem.property(shapes.strokeOpacity).numKeys === 2, "G-Stroke opacity 2 keys");
      check(gsItem.property(shapes.strokeWidth).numKeys === 2, "G-Stroke width 2 keys");
      check(gsItem.property(shapes.strokeLineCap).value === 2, "G-Stroke lineCap round (2)");
      check(gsItem.property(shapes.strokeLineJoin).value === 1, "G-Stroke lineJoin miter (1)");
      check(near(gsItem.property(shapes.strokeMiterLimit).value, 12), "G-Stroke miterLimit 12");

      // 3. Inspection readback check
      var insFillRaw = callHost("inspectLayers", { compId: comp.id, layerIds: [fillLayerId] });
      check(insFillRaw.indexOf('"status":"ok"') >= 0, "inspect G-Fill ok");
      check(
        insFillRaw.indexOf('"matchName":"ADBE Vector Graphic - G-Fill"') >= 0,
        "inspect G-Fill matchName"
      );
      check(insFillRaw.indexOf('"type":{"value":"radial"') >= 0, "inspect G-Fill type radial");
      check(
        insFillRaw.indexOf('"highlightLength":{"value":45') >= 0,
        "inspect G-Fill highlightLength 45"
      );

      var insStrokeRaw = callHost("inspectLayers", { compId: comp.id, layerIds: [strokeLayerId] });
      check(insStrokeRaw.indexOf('"status":"ok"') >= 0, "inspect G-Stroke ok");
      check(
        insStrokeRaw.indexOf('"matchName":"ADBE Vector Graphic - G-Stroke"') >= 0,
        "inspect G-Stroke matchName"
      );
      check(insStrokeRaw.indexOf('"type":{"value":"linear"') >= 0, "inspect G-Stroke type linear");
      check(
        insStrokeRaw.indexOf('"lineCap":{"value":"round"') >= 0,
        "inspect G-Stroke lineCap round"
      );
      check(
        insStrokeRaw.indexOf('"lineJoin":{"value":"miter"') >= 0,
        "inspect G-Stroke lineJoin miter"
      );
      check(
        insStrokeRaw.indexOf('"miterLimit":{"value":12') >= 0,
        "inspect G-Stroke miterLimit 12"
      );

      // 4. Refusals
      var refSetFill = applyBatch({
        schemaVersion: 1,
        taskId: "grad-ref-setfill",
        summary: "setFill refuses G-Fill",
        operations: [
          { op: "setFill", layer: { id: fillLayerId }, vector: [1, 2], fill: { opacity: 50 } }
        ]
      });
      check(
        refSetFill.indexOf('"status":"error"') >= 0 &&
          refSetFill.indexOf('"code":"UNSUPPORTED"') >= 0,
        "setFill refuses G-Fill UNSUPPORTED"
      );

      var refSetStroke = applyBatch({
        schemaVersion: 1,
        taskId: "grad-ref-setstroke",
        summary: "setStroke refuses G-Stroke",
        operations: [
          { op: "setStroke", layer: { id: strokeLayerId }, vector: [1, 2], stroke: { opacity: 50 } }
        ]
      });
      check(
        refSetStroke.indexOf('"status":"error"') >= 0 &&
          refSetStroke.indexOf('"code":"UNSUPPORTED"') >= 0,
        "setStroke refuses G-Stroke UNSUPPORTED"
      );

      var refColors = applyBatch({
        schemaVersion: 1,
        taskId: "grad-ref-colors",
        summary: "colors refuses UNSUPPORTED",
        operations: [
          {
            op: "setGradient",
            layer: { id: fillLayerId },
            vector: [1, 2],
            gradient: {
              colors: [
                { offset: 0, color: "#FF0000" },
                { offset: 100, color: "#0000FF" }
              ]
            }
          }
        ]
      });
      check(
        refColors.indexOf('"status":"error"') >= 0 &&
          refColors.indexOf('"code":"UNSUPPORTED"') >= 0,
        "setGradient colors refuses UNSUPPORTED"
      );

      var refStrokeOnFill = applyBatch({
        schemaVersion: 1,
        taskId: "grad-ref-strokeonfill",
        summary: "stroke field on G-Fill refuses",
        operations: [
          {
            op: "setGradient",
            layer: { id: fillLayerId },
            vector: [1, 2],
            gradient: { width: 10 }
          }
        ]
      });
      check(
        refStrokeOnFill.indexOf('"status":"error"') >= 0 &&
          refStrokeOnFill.indexOf('"code":"INVALID_VALUE"') >= 0,
        "width on G-Fill refuses INVALID_VALUE"
      );

      var refStaticOnKeyed = applyBatch({
        schemaVersion: 1,
        taskId: "grad-ref-statickey",
        summary: "static write on keyed start refuses",
        operations: [
          {
            op: "setGradient",
            layer: { id: fillLayerId },
            vector: [1, 2],
            gradient: { start: [0, 0] }
          }
        ]
      });
      check(
        refStaticOnKeyed.indexOf('"status":"error"') >= 0 &&
          refStaticOnKeyed.indexOf('"code":"INVALID_VALUE"') >= 0,
        "static on keyed start refuses INVALID_VALUE"
      );
    }
  } catch (err) {
    failed += 1;
    lines[lines.length] = "exception: " + String(err && err.message ? err.message : err);
  } finally {
    try {
      if (comp) comp.remove();
    } catch (cleanupErr) {}
    $.global.AEMotionAgent = priorHost;
  }
  var summary = passed + " passed, " + failed + " failed; AE " + app.version;
  if (infoLines.length > 0) summary += " | " + infoLines.join("; ");
  if (lines.length > 0) summary += " | FAILURES: " + lines.join("; ");
  if (runner && typeof runner.report === "function") runner.report(failed === 0, summary);
})();
