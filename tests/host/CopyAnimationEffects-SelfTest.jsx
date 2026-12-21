// Trusted Node-compiled copyAnimation/copyEffects DATA plus native checks; no AI code.
// Covers: cross-comp copyAnimation and copyEffects across two 30 fps comps and one 24 fps
// comp; spatial bezier + roving position, eased 3D scale, keyed effect param, layer-type
// effect param mapped by layer name across comps, keyed shape rect Size, replace: true,
// timing: true and false, 24 fps frame conversion and >0.01 sub-frame refusal, one undo
// group per plan, selection restored across comps, and exact scratch cleanup.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @COPY_ANIMATION_EFFECTS_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 copyAnimationEffects=" + nonce,
    scratch = [],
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
    i,
    compA,
    compB,
    compC,
    sentinelA,
    sentinelB,
    sentinelC,
    mapA,
    fillerB,
    mapB,
    srcLayer,
    dstA,
    dstB1,
    dstB2,
    dstC,
    badSrc,
    batch,
    raw,
    targets,
    tIdx;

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
  function closeArray(a, b, tol) {
    var k;
    if (!a || !b || a.length !== b.length) return false;
    for (k = 0; k < a.length; k += 1) if (!close(a[k], b[k], tol)) return false;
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
      encode({ schemaVersion: 1, requestId: "copy_native", method: method, params: params })
    );
  }
  function projectRev() {
    var out = call("inspectProject", {}),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(out);
    require(out.indexOf('"status":"ok"') >= 0 && match, "inspectProject failed: " + out);
    return match[1];
  }
  function resetSelections() {
    var k;
    for (k = 1; k <= compA.numLayers; k += 1) compA.layer(k).selected = false;
    for (k = 1; k <= compB.numLayers; k += 1) compB.layer(k).selected = false;
    for (k = 1; k <= compC.numLayers; k += 1) compC.layer(k).selected = false;
    sentinelA.selected = true;
    sentinelB.selected = true;
    sentinelC.selected = true;
  }
  function buildRectShape(targetComp, layerName, sizeValue) {
    var lyr = targetComp.layers.addShape(),
      rootGroup,
      grpIdx,
      contents,
      rectProp;
    lyr.name = layerName;
    rootGroup = lyr.property("ADBE Root Vectors Group");
    grpIdx = rootGroup.addProperty("ADBE Vector Group").propertyIndex;
    contents = rootGroup.property(grpIdx).property("ADBE Vectors Group");
    rectProp = contents.addProperty("ADBE Vector Shape - Rect");
    rectProp.property("ADBE Vector Rect Size").setValue(sizeValue);
    contents = rootGroup.property(grpIdx).property("ADBE Vectors Group");
    contents
      .addProperty("ADBE Vector Graphic - Fill")
      .property("ADBE Vector Fill Color")
      .setValue([0.2, 0.5, 0.8, 1]);
    return lyr;
  }
  function rectSizeProp(lyr) {
    return lyr
      .property("ADBE Root Vectors Group")
      .property(1)
      .property("ADBE Vectors Group")
      .property(1)
      .property("ADBE Vector Rect Size");
  }
  function makeEaseArray(dims, speed, influence) {
    var arr = [],
      d;
    for (d = 0; d < dims; d += 1) arr[arr.length] = new KeyframeEase(speed, influence);
    return arr;
  }
  function setTwoKeyBezier(prop, t1, v1, outInf, t2, v2, inInf) {
    var dims;
    prop.setValueAtTime(t1, v1);
    prop.setValueAtTime(t2, v2);
    dims = prop.keyInTemporalEase(1).length;
    prop.setInterpolationTypeAtKey(
      1,
      KeyframeInterpolationType.BEZIER,
      KeyframeInterpolationType.BEZIER
    );
    prop.setTemporalEaseAtKey(1, makeEaseArray(dims, 0, 33), makeEaseArray(dims, 0, outInf));
    prop.setInterpolationTypeAtKey(
      2,
      KeyframeInterpolationType.BEZIER,
      KeyframeInterpolationType.BEZIER
    );
    prop.setTemporalEaseAtKey(2, makeEaseArray(dims, 0, inInf), makeEaseArray(dims, 0, 33));
  }
  function sameEases(a, b) {
    var d;
    if (!a || !b || a.length !== b.length) return false;
    for (d = 0; d < a.length; d += 1)
      if (!close(a[d].speed, b[d].speed, 0.05) || !close(a[d].influence, b[d].influence, 0.05))
        return false;
    return true;
  }
  function verifyKeysMatch(srcProp, dstProp, label) {
    var k;
    check(dstProp.numKeys === srcProp.numKeys, label + " key count matches");
    if (dstProp.numKeys !== srcProp.numKeys) return;
    for (k = 1; k <= srcProp.numKeys; k += 1) {
      check(close(dstProp.keyTime(k), srcProp.keyTime(k), 0.0005), label + " key " + k + " time");
      if (srcProp.keyValue(k) instanceof Array)
        check(
          closeArray(dstProp.keyValue(k), srcProp.keyValue(k), 0.05),
          label + " key " + k + " array value"
        );
      else
        check(
          close(dstProp.keyValue(k), srcProp.keyValue(k), 0.05),
          label + " key " + k + " scalar value"
        );
      check(
        dstProp.keyInInterpolationType(k) === srcProp.keyInInterpolationType(k) &&
          dstProp.keyOutInterpolationType(k) === srcProp.keyOutInterpolationType(k),
        label + " key " + k + " interpolation"
      );
      check(
        sameEases(dstProp.keyInTemporalEase(k), srcProp.keyInTemporalEase(k)) &&
          sameEases(dstProp.keyOutTemporalEase(k), srcProp.keyOutTemporalEase(k)),
        label + " key " + k + " temporal ease"
      );
    }
  }

  try {
    require(app.project, "An open AE project is required.");
    require(parseInt(app.version, 10) >= 26 &&
      parseInt(app.version, 10) <= 27, "AE 2026 or 2027 is required.");
    require(fixtures.length === 1, "Expected one compiled cross-comp fixture.");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    app.beginSuppressDialogs();
    $.evalFile(root + "/dist/ae-panel/jsx/host.jsx");
    require($.global.AEMotionAgent, "Host failed to initialize.");

    compA = app.project.items.addComp("AEMotionAgent_CopyA_" + nonce, 1920, 1080, 1, 4, 30);
    compA.comment = owner;
    scratch[scratch.length] = compA;

    compB = app.project.items.addComp("AEMotionAgent_CopyB_" + nonce, 1920, 1080, 1, 4, 30);
    compB.comment = owner;
    scratch[scratch.length] = compB;

    compC = app.project.items.addComp("AEMotionAgent_CopyC_" + nonce, 1920, 1080, 1, 4, 24);
    compC.comment = owner;
    scratch[scratch.length] = compC;

    sentinelA = compA.layers.addShape();
    sentinelA.name = "SentinelA";
    sentinelB = compB.layers.addShape();
    sentinelB.name = "SentinelB";
    sentinelC = compC.layers.addShape();
    sentinelC.name = "SentinelC";

    // Depth-map layers at different layer indices in compA and compB.
    mapA = buildRectShape(compA, "depth-map", [400, 400]);
    fillerB = buildRectShape(compB, "filler", [100, 100]);
    require(fillerB !== null, "fillerB created");
    mapB = buildRectShape(compB, "depth-map", [400, 400]);

    // Source layer restaurant-1 in compA: timing + spatial bezier/roving Position + eased Scale +
    // keyed Rect Size + Gaussian Blur (keyed) + Displacement Map (layer link to depth-map).
    srcLayer = buildRectShape(compA, "restaurant-1", [200, 100]);
    srcLayer.startTime = 5 / 30;
    srcLayer.inPoint = 10 / 30;
    srcLayer.outPoint = 90 / 30;

    (function () {
      var tf = srcLayer.property("ADBE Transform Group"),
        pos = tf.property("ADBE Position"),
        sc = tf.property("ADBE Scale"),
        rs = rectSizeProp(srcLayer),
        parade = srcLayer.property("ADBE Effect Parade"),
        blurFx,
        blurParam,
        dispFx,
        tDim,
        inTan,
        outTan;

      pos.setValueAtTime(5 / 30, [300, 540]);
      pos.setValueAtTime(20 / 30, [600, 340]);
      pos.setValueAtTime(35 / 30, [960, 540]);
      for (i = 1; i <= 3; i += 1)
        pos.setInterpolationTypeAtKey(
          i,
          KeyframeInterpolationType.BEZIER,
          KeyframeInterpolationType.BEZIER
        );
      pos.setTemporalEaseAtKey(
        1,
        makeEaseArray(pos.keyInTemporalEase(1).length, 0, 33),
        makeEaseArray(pos.keyOutTemporalEase(1).length, 0, 70)
      );
      pos.setTemporalEaseAtKey(
        3,
        makeEaseArray(pos.keyInTemporalEase(3).length, 0, 80),
        makeEaseArray(pos.keyOutTemporalEase(3).length, 0, 33)
      );
      tDim = pos.keyInSpatialTangent(2).length;
      inTan = tDim === 2 ? [-80, 0] : [-80, 0, 0];
      outTan = tDim === 2 ? [80, 0] : [80, 0, 0];
      pos.setSpatialContinuousAtKey(2, true);
      pos.setSpatialTangentsAtKey(2, inTan, outTan);
      pos.setRovingAtKey(2, true);

      setTwoKeyBezier(sc, 5 / 30, [50, 50, 100], 75, 35 / 30, [100, 100, 100], 80);
      setTwoKeyBezier(rs, 5 / 30, [200, 100], 70, 35 / 30, [400, 240], 85);

      blurFx = parade.addProperty("ADBE Gaussian Blur 2");
      blurParam = blurFx.property("ADBE Gaussian Blur 2-0001");
      setTwoKeyBezier(blurParam, 5 / 30, 0, 65, 35 / 30, 24, 85);

      parade = srcLayer.property("ADBE Effect Parade");
      dispFx = parade.addProperty("ADBE Displacement Map");
      dispFx.property("ADBE Displacement Map-0001").setValue(mapA.index);
    })();

    // Three pattern targets across compA and compB; dstA starts with a Blur effect that replace: true removes.
    dstA = buildRectShape(compA, "restaurant-2", [120, 80]);
    dstA.property("ADBE Effect Parade").addProperty("ADBE Gaussian Blur 2");
    dstB1 = buildRectShape(compB, "restaurant-3", [120, 80]);
    dstB2 = buildRectShape(compB, "restaurant-4", [120, 80]);
    dstC = buildRectShape(compC, "restaurant-24", [120, 80]);

    app.beginUndoGroup = function (name) {
      undoBegins += 1;
      return origBeginUndo.call(app, name);
    };
    app.endUndoGroup = function () {
      undoEnds += 1;
      return origEndUndo.call(app);
    };
    // Native AE may ignore assignments to app methods; count only when hooked.
    undoHooked = app.beginUndoGroup !== origBeginUndo;

    // 1. Cross-comp pattern copy across compA and compB (3 targets) in one undo group.
    resetSelections();
    undoBegins = 0;
    undoEnds = 0;
    batch = fixtures[0].batch;
    batch.expectRevision = projectRev();
    batch.operations[0].from = { compId: compA.id, id: srcLayer.id };
    batch.operations[0].to = { comps: [compA.id, compB.id], match: "restaurant-*" };
    batch.operations[1].from = { compId: compA.id, id: srcLayer.id };
    batch.operations[1].to = { comps: [compA.id, compB.id], match: "restaurant-*" };
    raw = call("applyBatch", { batch: batch });

    check(raw.indexOf('"status":"ok"') >= 0, "Cross-comp batch ok: " + raw);
    check(
      !undoHooked || (undoBegins === 1 && undoEnds === 1),
      "Cross-comp batch used exactly one undo group"
    );
    check(
      compA.selectedLayers.length === 1 && compA.selectedLayers[0].id === sentinelA.id,
      "Selection restored in compA"
    );
    check(
      compB.selectedLayers.length === 1 && compB.selectedLayers[0].id === sentinelB.id,
      "Selection restored in compB"
    );

    targets = [dstA, dstB1, dstB2];
    for (tIdx = 0; tIdx < targets.length; tIdx += 1) {
      (function () {
        var dst = targets[tIdx],
          tag = dst.name,
          srcTf = srcLayer.property("ADBE Transform Group"),
          dstTf = dst.property("ADBE Transform Group"),
          srcPos = srcTf.property("ADBE Position"),
          dstPos = dstTf.property("ADBE Position"),
          dstParade = dst.property("ADBE Effect Parade"),
          expectedMapIndex = dst.containingComp.id === compA.id ? mapA.index : mapB.index;

        check(
          close(dst.startTime, srcLayer.startTime, 0.0005) &&
            close(dst.inPoint, srcLayer.inPoint, 0.0005) &&
            close(dst.outPoint, srcLayer.outPoint, 0.0005),
          tag + " timing (start/in/out) copied"
        );
        verifyKeysMatch(srcPos, dstPos, tag + " Position");
        check(
          dstPos.keyRoving(2) === true &&
            dstPos.keySpatialContinuous(2) === true &&
            closeArray(dstPos.keyInSpatialTangent(2), srcPos.keyInSpatialTangent(2), 0.1) &&
            closeArray(dstPos.keyOutSpatialTangent(2), srcPos.keyOutSpatialTangent(2), 0.1),
          tag + " Position spatial tangents and roving"
        );
        verifyKeysMatch(srcTf.property("ADBE Scale"), dstTf.property("ADBE Scale"), tag + " Scale");
        verifyKeysMatch(rectSizeProp(srcLayer), rectSizeProp(dst), tag + " Rect Size");

        check(dstParade.numProperties === 2, tag + " has 2 effects after replace");
        if (dstParade.numProperties === 2) {
          verifyKeysMatch(
            srcLayer
              .property("ADBE Effect Parade")
              .property(1)
              .property("ADBE Gaussian Blur 2-0001"),
            dstParade.property(1).property("ADBE Gaussian Blur 2-0001"),
            tag + " Blur effect keys"
          );
          check(
            dstParade.property(2).property("ADBE Displacement Map-0001").value === expectedMapIndex,
            tag + " Displacement Map layer param mapped by name"
          );
        }
      })();
    }

    // 2. 24 fps refusal when key lands > 0.01 frames off an integer frame (frame 4 @ 30fps = 3.2f @ 24fps).
    badSrc = buildRectShape(compA, "bad-fps-src", [100, 100]);
    badSrc.property("ADBE Transform Group").property("ADBE Opacity").setValueAtTime(0, 0);
    badSrc
      .property("ADBE Transform Group")
      .property("ADBE Opacity")
      .setValueAtTime(4 / 30, 100);
    resetSelections();
    undoBegins = 0;
    undoEnds = 0;
    raw = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "copy_24_refuse",
        summary: "Refuse misaligned 30->24 fps key",
        compId: null,
        expectRevision: projectRev(),
        operations: [
          {
            op: "copyAnimation",
            from: { compId: compA.id, id: badSrc.id },
            to: [{ compId: compC.id, id: dstC.id }],
            properties: ["ADBE Transform Group/ADBE Opacity"],
            timing: false,
            expressions: false
          }
        ]
      }
    });
    check(
      raw.indexOf('"code":"INVALID_VALUE"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
      "Misaligned 30->24 fps key refused before mutation: " + raw
    );
    check(undoBegins === 0 && undoEnds === 0, "Refused batch opened zero undo groups");

    // 3. 24 fps aligned conversion (timing: false keeps dstC startTime = 0; 0s and 1s -> frames 0 and 24).
    resetSelections();
    undoBegins = 0;
    undoEnds = 0;
    raw = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "copy_24_ok",
        summary: "Convert aligned 30->24 fps keys",
        compId: null,
        expectRevision: projectRev(),
        operations: [
          {
            op: "copyAnimation",
            from: { compId: compA.id, id: srcLayer.id },
            to: [{ compId: compC.id, id: dstC.id }],
            properties: ["ADBE Transform Group", "ADBE Root Vectors Group"],
            timing: false,
            expressions: false
          }
        ]
      }
    });
    check(raw.indexOf('"status":"ok"') >= 0, "Aligned 30->24 fps copy ok: " + raw);
    check(!undoHooked || (undoBegins === 1 && undoEnds === 1), "24 fps copy used one undo group");
    check(
      compC.selectedLayers.length === 1 && compC.selectedLayers[0].id === sentinelC.id,
      "Selection restored in compC"
    );
    check(close(dstC.startTime, 0, 0.0005), "timing:false preserved dstC startTime = 0");
    check(
      close(
        dstC.property("ADBE Transform Group").property("ADBE Scale").keyTime(1) * 24,
        0,
        0.01
      ) &&
        close(
          dstC.property("ADBE Transform Group").property("ADBE Scale").keyTime(2) * 24,
          24,
          0.01
        ),
      "30->24 fps Scale keys converted to frames 0 and 24"
    );

    // 4. Same-named shape groups and effects: every sibling is copied once,
    // also when a second request path overlaps the first.
    function buildSiblings(layerName, keyed) {
      var lyr = compA.layers.addShape(),
        n,
        prop;
      lyr.name = layerName;
      for (n = 1; n <= 3; n += 1)
        lyr.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
      for (n = 1; n <= 2; n += 1)
        lyr.property("ADBE Effect Parade").addProperty("ADBE Slider Control");
      if (!keyed) return lyr;
      for (n = 1; n <= 3; n += 1) {
        prop = siblingOpacity(lyr, n);
        prop.setValueAtTime(0, n * 10);
        prop.setValueAtTime(1, n * 10 + 5);
      }
      for (n = 1; n <= 2; n += 1) {
        prop = lyr.property("ADBE Effect Parade").property(n).property(1);
        prop.setValueAtTime(0, n);
        prop.setValueAtTime(1, n + 50);
      }
      return lyr;
    }
    function siblingOpacity(lyr, n) {
      return lyr
        .property("ADBE Root Vectors Group")
        .property(n)
        .property("ADBE Vector Transform Group")
        .property("ADBE Vector Group Opacity");
    }
    var sibSrc = buildSiblings("SiblingSrc", true),
      sibDst = buildSiblings("SiblingDst", false),
      sibProp,
      sib;
    raw = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "copy_siblings",
        summary: "Copy every same-named sibling",
        compId: null,
        expectRevision: projectRev(),
        operations: [
          {
            op: "copyAnimation",
            from: { compId: compA.id, id: sibSrc.id },
            to: [{ compId: compA.id, id: sibDst.id }],
            properties: [
              "ADBE Root Vectors Group",
              "ADBE Root Vectors Group/2/ADBE Vector Transform Group/ADBE Vector Group Opacity",
              "ADBE Root Vectors Group/3",
              "ADBE Effect Parade",
              "ADBE Effect Parade/2"
            ],
            timing: false,
            expressions: false
          }
        ]
      }
    });
    check(raw.indexOf('"status":"ok"') >= 0, "Sibling copy ok: " + raw.substr(0, 600));
    check(
      raw.indexOf('"keyedProperties":5') >= 0 && raw.indexOf('"keys":10') >= 0,
      "Sibling copy counts each property once: " + raw.substr(0, 600)
    );
    for (sib = 1; sib <= 5; sib += 1) {
      sibProp =
        sib <= 3
          ? siblingOpacity(sibDst, sib)
          : sibDst
              .property("ADBE Effect Parade")
              .property(sib - 3)
              .property(1);
      check(
        sibProp.numKeys === 2 &&
          close(sibProp.keyValue(1), sib <= 3 ? sib * 10 : sib - 3, 0.001) &&
          close(sibProp.keyValue(2), sib <= 3 ? sib * 10 + 5 : sib + 47, 0.001),
        "Sibling " + sib + " received its own keys: " + sibProp.numKeys
      );
    }
  } catch (err) {
    failed += 1;
    lines[lines.length] = "Exception: " + (err && err.description ? err.description : String(err));
  } finally {
    app.beginUndoGroup = origBeginUndo;
    app.endUndoGroup = origEndUndo;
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
