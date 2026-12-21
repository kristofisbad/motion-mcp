// Trusted Node-compiled recolor/fitFont DATA plus native checks; no AI code.
// Covers: recolor across two comps with a skipped comp (shape fill keyed, stroke,
// effect colour, text fill + source text key, layer style stroke, a solid used only
// inside, a solid shared with the skipped comp, a property with an expression left
// alone, exact counts); fitFont with a wider font keeping width within 1% and centre
// within 0.5 px, respace keeping gaps within 0.5 px, keyed positions shifted
// consistently; one undo group per plan, selection restored, exact scratch cleanup.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @RECOLOR_FIT_FONT_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 recolorFitFont=" + nonce,
    scratch = [],
    createdSolids = [],
    originalSet = {},
    originalIds,
    originalQueue,
    origBeginUndo = app.beginUndoGroup,
    origEndUndo = app.endUndoGroup,
    undoBegins = 0,
    undoEnds = 0,
    undoHooked = false,
    passed = 0,
    failed = 0,
    lines = [],
    compA,
    compB,
    compSkip,
    sentinelA,
    sentinelB,
    sentinelSkip,
    shapeA,
    fillProp,
    strokeProp,
    exprFillProp,
    textA,
    fxLayerB,
    solidInsideB,
    solidSharedB,
    solidSharedSkip,
    skippedShape,
    textFit1,
    textFit2,
    textPos1,
    narrowFont,
    wideFont,
    raw,
    batch;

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
  function closeRgb(actual, expected, tol) {
    return (
      actual &&
      actual.length >= 3 &&
      close(actual[0], expected[0], tol) &&
      close(actual[1], expected[1], tol) &&
      close(actual[2], expected[2], tol)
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
      encode({ schemaVersion: 1, requestId: "recolor_fit_native", method: method, params: params })
    );
  }
  function projectRev() {
    var out = call("inspectProject", {}),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(out);
    require(out.indexOf('"status":"ok"') >= 0 && match, "inspectProject failed: " + out);
    return match[1];
  }
  function compRev(c) {
    var out = call("inspectComp", { compId: c.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(out);
    require(out.indexOf('"status":"ok"') >= 0 && match, "inspectComp failed: " + out);
    return match[1];
  }
  function findFixture(name) {
    var k;
    for (k = 0; k < fixtures.length; k += 1)
      if (fixtures[k].name === name) return fixtures[k].batch;
    throw new Error("Missing fixture " + name);
  }
  function resetSelections() {
    var k;
    for (k = 1; k <= compA.numLayers; k += 1) compA.layer(k).selected = false;
    for (k = 1; k <= compB.numLayers; k += 1) compB.layer(k).selected = false;
    for (k = 1; k <= compSkip.numLayers; k += 1) compSkip.layer(k).selected = false;
    sentinelA.selected = true;
    sentinelB.selected = true;
    sentinelSkip.selected = true;
  }
  function findInstalledFont(candidates) {
    var groups = app.fonts.allFonts,
      c,
      g,
      f;
    for (c = 0; c < candidates.length; c += 1) {
      for (g = 0; g < groups.length; g += 1) {
        for (f = 0; f < groups[g].length; f += 1) {
          if (groups[g][f].postScriptName === candidates[c]) return groups[g][f];
        }
      }
    }
    return null;
  }
  function worldBox(c, lyr) {
    var out = call("inspectLayers", { compId: c.id, layerIds: [lyr.id], measureFrame: 0 }),
      m = /"world":\{"box":\[([^\]]+)\]/.exec(out),
      parts;
    require(m, "inspectLayers measureFrame failed: " + out);
    parts = m[1].split(",");
    return [parseFloat(parts[0]), parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])];
  }

  try {
    require(runner && typeof runner.report === "function", "AE_SELFTEST runner required.");
    require(app.project, "Open project required.");
    originalIds = ids();
    for (var oi = 1; oi <= app.project.numItems; oi += 1)
      originalSet["$" + app.project.item(oi).id] = true;
    originalQueue = app.project.renderQueue.numItems;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    require($.global.AEMotionAgent && $.global.AEMotionAgent.execute, "Host failed to load.");
    try {
      app.beginUndoGroup = function (label) {
        undoBegins += 1;
        return origBeginUndo.call(app, label);
      };
      app.endUndoGroup = function () {
        undoEnds += 1;
        return origEndUndo.call(app);
      };
      // Native AE may ignore assignments to app methods; count only when hooked.
      undoHooked = app.beginUndoGroup !== origBeginUndo;
    } catch (hookErr) {
      undoHooked = false;
    }

    var red = [218 / 255, 55 / 255, 67 / 255]; // #DA3743
    var blue = [30 / 255, 107 / 255, 255 / 255]; // #1E6BFF
    var black = [0, 0, 0];

    compA = app.project.items.addComp("AEMA Recolor A " + nonce, 1280, 720, 1, 2, 30);
    compA.comment = owner;
    scratch[scratch.length] = compA;
    compB = app.project.items.addComp("AEMA Recolor B " + nonce, 1280, 720, 1, 2, 30);
    compB.comment = owner;
    scratch[scratch.length] = compB;
    compSkip = app.project.items.addComp("AEMA Recolor Skip " + nonce, 1280, 720, 1, 2, 30);
    compSkip.comment = owner;
    scratch[scratch.length] = compSkip;

    sentinelA = compA.layers.addShape();
    sentinelA.name = "SentinelA";
    sentinelB = compB.layers.addShape();
    sentinelB.name = "SentinelB";
    sentinelSkip = compSkip.layers.addShape();
    sentinelSkip.name = "SentinelSkip";

    // Comp A: shape with keyed fill, static stroke, expression fill
    shapeA = compA.layers.addShape();
    shapeA.name = "RecolorShape";
    var rootGrp = shapeA.property("ADBE Root Vectors Group");
    var grpIdx = rootGrp.addProperty("ADBE Vector Group").propertyIndex;
    var contents = rootGrp.property(grpIdx).property("ADBE Vectors Group");
    contents
      .addProperty("ADBE Vector Shape - Rect")
      .property("ADBE Vector Rect Size")
      .setValue([200, 100]);
    contents = rootGrp.property(grpIdx).property("ADBE Vectors Group");
    var fillGrp = contents.addProperty("ADBE Vector Graphic - Fill");
    fillGrp.property("ADBE Vector Fill Color").setValueAtTime(0, [red[0], red[1], red[2], 1]);
    fillGrp.property("ADBE Vector Fill Color").setValueAtTime(0.5, [0, 0, 0, 1]);
    contents = rootGrp.property(grpIdx).property("ADBE Vectors Group");
    var strokeGrp = contents.addProperty("ADBE Vector Graphic - Stroke");
    strokeGrp.property("ADBE Vector Stroke Color").setValue([red[0], red[1], red[2], 1]);
    strokeGrp.property("ADBE Vector Stroke Width").setValue(4);
    contents = rootGrp.property(grpIdx).property("ADBE Vectors Group");
    var exprFillGrp = contents.addProperty("ADBE Vector Graphic - Fill");
    exprFillGrp.property("ADBE Vector Fill Color").setValue([red[0], red[1], red[2], 1]);
    exprFillGrp.property("ADBE Vector Fill Color").expression = "[218/255, 55/255, 67/255, 1]";

    // Comp A: text with Source Text key + fill + stroke + layer style stroke
    textA = compA.layers.addText("HELLO");
    textA.name = "RecolorText";
    var srcText = textA.property("ADBE Text Properties").property("ADBE Text Document");
    var doc1 = srcText.value;
    doc1.applyFill = true;
    doc1.fillColor = red;
    doc1.applyStroke = true;
    doc1.strokeColor = red;
    doc1.strokeWidth = 2;
    srcText.setValueAtTime(0, doc1);
    var doc2 = srcText.keyValue(1);
    doc2.text = "WORLD";
    doc2.fillColor = red;
    doc2.applyStroke = false;
    srcText.setValueAtTime(0.5, doc2);

    // Add Layer Style Stroke on textA via host setLayerStyle (opens compA in active viewer)
    compA.openInViewer();
    var styleBatch = findFixture("addStyle");
    styleBatch.compId = compA.id;
    styleBatch.expectRevision = compRev(compA);
    styleBatch.operations[0].layer = { id: textA.id };
    raw = call("applyBatch", { batch: styleBatch });
    require(raw.indexOf('"status":"ok"') >= 0, "addStyle failed: " + raw);

    // Comp B: effect color (ADBE Fill), solid used only inside, solid shared with compSkip
    fxLayerB = compB.layers.addShape();
    fxLayerB.name = "FxLayerB";
    var fx = fxLayerB.property("ADBE Effect Parade").addProperty("ADBE Fill");
    fx.property("ADBE Fill-0002").setValue([red[0], red[1], red[2], 1]);

    solidInsideB = compB.layers.addSolid(red, "InsideSolid_" + nonce, 100, 100, 1);
    createdSolids[createdSolids.length] = solidInsideB.source;
    solidSharedB = compB.layers.addSolid(red, "SharedSolid_" + nonce, 100, 100, 1);
    createdSolids[createdSolids.length] = solidSharedB.source;
    solidSharedSkip = compSkip.layers.add(solidSharedB.source);

    // Comp Skip: shape with red fill
    skippedShape = compSkip.layers.addShape();
    skippedShape.name = "SkippedShape";
    var sRoot = skippedShape.property("ADBE Root Vectors Group");
    var sGrpIdx = sRoot.addProperty("ADBE Vector Group").propertyIndex;
    var sContents = sRoot.property(sGrpIdx).property("ADBE Vectors Group");
    sContents
      .addProperty("ADBE Vector Shape - Rect")
      .property("ADBE Vector Rect Size")
      .setValue([100, 100]);
    sContents = sRoot.property(sGrpIdx).property("ADBE Vectors Group");
    sContents
      .addProperty("ADBE Vector Graphic - Fill")
      .property("ADBE Vector Fill Color")
      .setValue([red[0], red[1], red[2], 1]);

    // 1. Run cross-comp recolor (project plan)
    resetSelections();
    undoBegins = 0;
    undoEnds = 0;
    batch = findFixture("recolorProject");
    batch.expectRevision = projectRev();
    batch.operations[0].comps = [compA.id, compB.id, compSkip.id];
    batch.operations[0].skipComps = [compSkip.id];
    raw = call("applyBatch", { batch: batch });
    check(raw.indexOf('"status":"ok"') >= 0, "recolorProject status ok: " + raw);
    if (undoHooked) check(undoBegins === 1 && undoEnds === 1, "recolor one undo group");
    check(
      compA.selectedLayers.length === 1 && compA.selectedLayers[0].id === sentinelA.id,
      "recolor restored compA selection"
    );
    check(
      compB.selectedLayers.length === 1 && compB.selectedLayers[0].id === sentinelB.id,
      "recolor restored compB selection"
    );
    // Exact counts: shapes=2 (keyed fill + static stroke), effects=1, text=3 (key1 fill+stroke, key2 fill), layerStyles=1, solids=1 -> total=8
    check(
      raw.indexOf('"totalWrites":8') >= 0 &&
        raw.indexOf('"shapes":2') >= 0 &&
        raw.indexOf('"effects":1') >= 0 &&
        raw.indexOf('"text":3') >= 0 &&
        raw.indexOf('"layerStyles":1') >= 0 &&
        raw.indexOf('"solids":1') >= 0,
      "recolor exact counts: " + raw
    );
    check(raw.indexOf('"reason":"expression"') >= 0, "recolor reported skipped expression");
    check(
      raw.indexOf('"reason":"sharedOutsideScope"') >= 0,
      "recolor reported skipped shared solid"
    );

    // Re-read properties to verify exact native writes
    contents = shapeA
      .property("ADBE Root Vectors Group")
      .property(1)
      .property("ADBE Vectors Group");
    fillProp = contents.property(2).property("ADBE Vector Fill Color");
    strokeProp = contents.property(3).property("ADBE Vector Stroke Color");
    exprFillProp = contents.property(4).property("ADBE Vector Fill Color");
    check(closeRgb(fillProp.keyValue(1), blue, 0.01), "recolor updated keyed shape fill");
    check(closeRgb(fillProp.keyValue(2), black, 0.01), "recolor left non-matching key alone");
    check(closeRgb(strokeProp.value, blue, 0.01), "recolor updated shape stroke");
    check(
      closeRgb(exprFillProp.valueAtTime(0, true), red, 0.01),
      "recolor left expression fill alone"
    );
    check(
      closeRgb(
        fxLayerB.property("ADBE Effect Parade").property(1).property("ADBE Fill-0002").value,
        blue,
        0.01
      ),
      "recolor updated effect color"
    );
    check(
      closeRgb(solidInsideB.source.mainSource.color, blue, 0.01),
      "recolor updated inside solid"
    );
    check(
      closeRgb(solidSharedB.source.mainSource.color, red, 0.01),
      "recolor left shared solid alone"
    );
    check(
      closeRgb(
        skippedShape
          .property("ADBE Root Vectors Group")
          .property(1)
          .property("ADBE Vectors Group")
          .property(2)
          .property("ADBE Vector Fill Color").value,
        red,
        0.01
      ),
      "recolor left skipped comp untouched"
    );

    // 1b. Mixed-colour text (AE 26.5 measured): doc.fillColor of a mixed text is
    // the FIRST character's colour and a whole-document write paints EVERY
    // character, so the host must walk per-character runs and write only the
    // runs whose colour is in the map. Green is not used elsewhere in compA.
    var green = [0, 1, 0]; // #00FF00
    var mixText = compA.layers.addText("AB");
    mixText.name = "MixText";
    var mixSrc = mixText.property("ADBE Text Properties").property("ADBE Text Document");
    var mixDoc = mixSrc.value;
    mixDoc.applyFill = true;
    mixDoc.fillColor = red;
    mixSrc.setValue(mixDoc);
    mixDoc.characterRange(1, 2).fillColor = blue;
    mixSrc.setValue(mixDoc);
    raw = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "recolor_mixed_static",
        summary: "Mixed static text recolor",
        compId: compA.id,
        expectRevision: compRev(compA),
        operations: [
          {
            op: "recolor",
            comps: [compA.id],
            skipComps: null,
            layers: null,
            map: [{ from: "#DA3743", to: "#00FF00", rgb: green }]
          }
        ]
      }
    });
    check(raw.indexOf('"status":"ok"') >= 0, "mixed static recolor status ok: " + raw);
    check(raw.indexOf('"text":1') >= 0, "mixed static recolor counts one text write: " + raw);
    mixDoc = mixSrc.value;
    check(
      closeRgb(mixDoc.characterRange(0, 1).fillColor, green, 0.01),
      "mixed static recolor wrote the matching run"
    );
    check(
      closeRgb(mixDoc.characterRange(1, 2).fillColor, blue, 0.01),
      "mixed static recolor left the non-matching character alone"
    );

    // A stroke on the second character only, on a layer of its own.
    var lateText = compA.layers.addText("GH");
    lateText.name = "LateStroke";
    var lateSrc = lateText.property("ADBE Text Properties").property("ADBE Text Document");
    var lateDoc = lateSrc.value;
    lateDoc.applyFill = true;
    lateDoc.fillColor = blue;
    lateDoc.applyStroke = false;
    lateSrc.setValue(lateDoc);
    lateDoc = lateSrc.value;
    lateDoc.characterRange(1, 2).applyStroke = true;
    lateDoc.characterRange(1, 2).strokeColor = red;
    lateSrc.setValue(lateDoc);
    lines[lines.length] = "NOTE late stroke doc.applyStroke=" + lateSrc.value.applyStroke;
    raw = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "recolor_late_stroke",
        summary: "Stroke after the first character",
        compId: compA.id,
        expectRevision: compRev(compA),
        operations: [
          {
            op: "recolor",
            comps: [compA.id],
            skipComps: null,
            layers: [{ compId: compA.id, id: lateText.id }],
            map: [{ from: "#DA3743", to: "#00FF00", rgb: green }]
          }
        ]
      }
    });
    check(raw.indexOf('"status":"ok"') >= 0, "late stroke recolor status ok: " + raw);
    lateDoc = lateSrc.value;
    check(
      lateDoc.characterRange(0, 1).applyStroke === false &&
        lateDoc.characterRange(1, 2).applyStroke === true &&
        closeRgb(lateDoc.characterRange(1, 2).strokeColor, green, 0.01) &&
        closeRgb(lateDoc.characterRange(0, 2).fillColor, blue, 0.01),
      "late stroke recolor wrote only the stroked character"
    );

    // Mixed keyed Source Text: every key is walked, one write per key.
    var mixKeyed = compA.layers.addText("CD");
    mixKeyed.name = "MixKeyed";
    var mkSrc = mixKeyed.property("ADBE Text Properties").property("ADBE Text Document");
    var kd1 = mkSrc.value;
    kd1.applyFill = true;
    kd1.fillColor = red;
    mkSrc.setValueAtTime(0, kd1);
    var kd1mix = mkSrc.keyValue(1);
    kd1mix.characterRange(1, 2).fillColor = blue;
    mkSrc.setValueAtKey(1, kd1mix);
    var kd2 = mkSrc.keyValue(1);
    kd2.text = "EF";
    kd2.characterRange(0, 1).fillColor = blue;
    kd2.characterRange(1, 2).fillColor = red;
    mkSrc.setValueAtTime(0.5, kd2);
    raw = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "recolor_mixed_keyed",
        summary: "Mixed keyed text recolor",
        compId: compA.id,
        expectRevision: compRev(compA),
        operations: [
          {
            op: "recolor",
            comps: [compA.id],
            skipComps: null,
            layers: null,
            map: [{ from: "#DA3743", to: "#00FF00", rgb: green }]
          }
        ]
      }
    });
    check(raw.indexOf('"status":"ok"') >= 0, "mixed keyed recolor status ok: " + raw);
    check(raw.indexOf('"text":2') >= 0, "mixed keyed recolor counts one write per key: " + raw);
    var mkDoc1 = mkSrc.keyValue(1);
    var mkDoc2 = mkSrc.keyValue(2);
    check(
      closeRgb(mkDoc1.characterRange(0, 1).fillColor, green, 0.01) &&
        closeRgb(mkDoc1.characterRange(1, 2).fillColor, blue, 0.01),
      "mixed keyed recolor wrote key 1 runs only"
    );
    check(
      closeRgb(mkDoc2.characterRange(0, 1).fillColor, blue, 0.01) &&
        closeRgb(mkDoc2.characterRange(1, 2).fillColor, green, 0.01),
      "mixed keyed recolor wrote key 2 runs only"
    );

    // 2. Run fitFont with a wider font + respace + keyed positions
    narrowFont = findInstalledFont(["ArialMT", "SegoeUI", "Calibri", "Tahoma"]);
    wideFont = findInstalledFont(["Verdana", "CourierNewPSMT", "Georgia", "Arial-Black"]);
    require(narrowFont &&
      wideFont &&
      narrowFont.postScriptName !== wideFont.postScriptName, "Need two installed fonts");

    textFit1 = compA.layers.addText("OPEN");
    textFit1.name = "Fit1";
    var d1 = textFit1.property("ADBE Text Properties").property("ADBE Text Document").value;
    d1.fontObject = narrowFont;
    d1.fontSize = 80;
    d1.tracking = 40;
    textFit1.property("ADBE Text Properties").property("ADBE Text Document").setValue(d1);
    textPos1 = textFit1.property("ADBE Transform Group").property("ADBE Position");
    textPos1.setValueAtTime(0, [260, 400]);
    textPos1.setValueAtTime(0.5, [260, 320]);

    textFit2 = compA.layers.addText("TABLE");
    textFit2.name = "Fit2";
    var d2 = textFit2.property("ADBE Text Properties").property("ADBE Text Document").value;
    d2.fontObject = narrowFont;
    d2.fontSize = 80;
    d2.tracking = 40;
    textFit2.property("ADBE Text Properties").property("ADBE Text Document").setValue(d2);
    textFit2.property("ADBE Transform Group").property("ADBE Position").setValue([560, 400]);

    var oldBox1 = worldBox(compA, textFit1);
    var oldBox2 = worldBox(compA, textFit2);
    var oldGap = oldBox2[0] - (oldBox1[0] + oldBox1[2]);
    var oldCenter1X = oldBox1[0] + oldBox1[2] / 2;
    var oldCenter1Y = oldBox1[1] + oldBox1[3] / 2;
    var oldKeyDeltaY = textPos1.keyValue(1)[1] - textPos1.keyValue(2)[1];

    resetSelections();
    undoBegins = 0;
    undoEnds = 0;
    batch = findFixture("fitFontRespace");
    batch.compId = compA.id;
    batch.expectRevision = compRev(compA);
    batch.operations[0].layers = [{ id: textFit1.id }, { id: textFit2.id }];
    batch.operations[0].font = wideFont.postScriptName;
    raw = call("applyBatch", { batch: batch });
    check(raw.indexOf('"status":"ok"') >= 0, "fitFontRespace status ok: " + raw);
    if (undoHooked) check(undoBegins === 1 && undoEnds === 1, "fitFont one undo group");
    check(
      compA.selectedLayers.length === 1 && compA.selectedLayers[0].id === sentinelA.id,
      "fitFont restored compA selection"
    );

    var newBox1 = worldBox(compA, textFit1);
    var newBox2 = worldBox(compA, textFit2);
    var newGap = newBox2[0] - (newBox1[0] + newBox1[2]);
    var newCenter1X = newBox1[0] + newBox1[2] / 2;
    var newCenter1Y = newBox1[1] + newBox1[3] / 2;
    var newKeyDeltaY = textPos1.keyValue(1)[1] - textPos1.keyValue(2)[1];
    var newKeyDeltaX = textPos1.keyValue(1)[0] - textPos1.keyValue(2)[0];

    check(
      Math.abs(newBox1[2] - oldBox1[2]) / oldBox1[2] <= 0.01,
      "fitFont kept width within 1% (" + oldBox1[2] + " -> " + newBox1[2] + ")"
    );
    check(
      close(newCenter1X, oldCenter1X, 0.5) && close(newCenter1Y, oldCenter1Y, 0.5),
      "fitFont kept centre within 0.5 px (" +
        oldCenter1X +
        "," +
        oldCenter1Y +
        " -> " +
        newCenter1X +
        "," +
        newCenter1Y +
        ")"
    );
    check(
      close(newGap, oldGap, 0.5),
      "fitFont respace kept gap within 0.5 px (" + oldGap + " -> " + newGap + ")"
    );
    check(
      close(newKeyDeltaY, oldKeyDeltaY, 0.01) && close(newKeyDeltaX, 0, 0.01),
      "fitFont shifted keyed positions consistently"
    );
  } catch (error) {
    failed += 1;
    lines[lines.length] = "Exception: " + error.message;
  } finally {
    if (undoHooked) {
      try {
        app.beginUndoGroup = origBeginUndo;
        app.endUndoGroup = origEndUndo;
      } catch (restoreErr) {}
    }
    for (var s = scratch.length - 1; s >= 0; s -= 1) {
      try {
        if (scratch[s] && scratch[s].comment === owner) scratch[s].remove();
      } catch (rmErr) {}
    }
    // Remove the solids this harness created, then any new folder they lived in once it is
    // empty (AE names it per preferences, e.g. "Solids" or "05_Solids").
    var solidFolders = [];
    for (var c = createdSolids.length - 1; c >= 0; c -= 1) {
      try {
        if (createdSolids[c]) {
          if (
            createdSolids[c].parentFolder !== app.project.rootFolder &&
            !originalSet["$" + createdSolids[c].parentFolder.id]
          )
            solidFolders[solidFolders.length] = createdSolids[c].parentFolder;
          createdSolids[c].remove();
        }
      } catch (rmSolidErr) {}
    }
    for (var f = 0; f < solidFolders.length; f += 1) {
      try {
        if (solidFolders[f].numItems === 0) solidFolders[f].remove();
      } catch (folderErr) {}
    }
    $.global.AEMotionAgent = priorHost;
    check(ids() === originalIds, "exact project cleanup");
    check(app.project.renderQueue.numItems === originalQueue, "render queue unchanged");
    runner.report(
      failed === 0 && passed > 0,
      passed + " passed, " + failed + " failed; AE " + app.version,
      lines
    );
  }
})();
