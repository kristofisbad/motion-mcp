// Trusted Node-compiled transform-control DATA (Stage 17 item 4, D27) through
// the built host, with independent native readback of every key attribute.
// Native facts probed on AE 26.5 and asserted here: separation migrates the
// leader's keys onto ADBE Position_0/_1 (and join merges them back), spatial
// tangents and spatial values are always 3-element arrays also on 2D layers
// (write [x, y, 0], read the first two), and auto-orientation uses the
// AutoOrientType enum (NO_AUTO_ORIENT 4212, ALONG_PATH 4213).
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @TRANSFORM_CONTROL_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 transformControl=" + nonce,
    scratch = [],
    originalIds,
    originalQueue,
    passed = 0,
    failed = 0,
    lines = [],
    comp,
    main,
    plain,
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
      encode({
        schemaVersion: 1,
        requestId: "transform_control_native",
        method: method,
        params: params
      })
    );
  }
  function revision(targetComp) {
    var raw = call("inspectComp", { compId: targetComp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(raw);
    require(raw.indexOf('"status":"ok"') >= 0 && match, "Native inspection failed: " + raw);
    return match[1];
  }
  function fixture(name) {
    var n;
    for (n = 0; n < fixtures.length; n += 1)
      if (fixtures[n].name === name) return copy(fixtures[n].batch);
    throw new Error("Missing compiled transform control fixture " + name);
  }
  // Binds the compiled batch to the scratch comp/layer, like Retime-SelfTest.
  function apply(name, layer) {
    var batch = fixture(name),
      raw,
      n;
    batch.compId = comp.id;
    batch.expectRevision = revision(comp);
    for (n = 0; n < batch.operations.length; n += 1)
      if (batch.operations[n].layer) batch.operations[n].layer = { id: layer.id };
    raw = call("applyBatch", { batch: batch });
    return raw;
  }
  function handwritten(operations) {
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "transform_control_handwritten",
        summary: "Transform control handwritten check",
        compId: comp.id,
        expectRevision: revision(comp),
        operations: operations
      }
    });
  }
  function ok(raw) {
    return raw.indexOf('"status":"ok"') >= 0;
  }
  function transform(layer, name) {
    return layer.property("ADBE Transform Group").property(name);
  }
  function near(a, b) {
    return Math.abs(a - b) < 0.0001;
  }
  function vecNear(a, b) {
    var n;
    // Native spatial values/tangents read back as 3-element arrays, also on
    // 2D layers; compare the plan's components (the first b.length) only.
    if (!(a instanceof Array) || a.length < b.length) return false;
    for (n = 0; n < b.length; n += 1) if (!near(a[n], b[n])) return false;
    return true;
  }
  // Host errors are long JSON; report the "error" part, not the first 300 chars.
  function errPart(raw) {
    var at = raw.indexOf('"error"');
    return at >= 0 ? raw.substr(at, 500) : raw.substr(0, 300);
  }
  function write(run) {
    app.beginUndoGroup("Motion MCP transform control fixture");
    try {
      return run();
    } finally {
      app.endUndoGroup();
    }
  }
  function errorText(err) {
    if (!err) return "unknown";
    if (typeof err.description === "string" && err.description.length > 0) return err.description;
    if (typeof err.message === "string" && err.message.length > 0) return err.message;
    return String(err);
  }
  try {
    require(runner &&
      runner.unattended &&
      app.project &&
      /^2[67]\./.test(app.version), "Guarded existing AE 2026 or 2027 required");
    require(fixtures.length === 7, "Generate the seven trusted transform control fixtures first");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    write(function () {
      comp = app.project.items.addComp("Motion MCP transform " + nonce, 1920, 1080, 1, 20, 30);
      comp.comment = owner;
      scratch[scratch.length] = comp;
      fd = comp.frameDuration;
      main = comp.layers.addShape();
      main.comment = owner;
      plain = comp.layers.addShape();
      plain.comment = owner;
    });
    require(comp instanceof CompItem && main instanceof ShapeLayer, "Scratch comp/layers created");

    // 1. setKeyframes replace: two keys, then replace with two, then remove one.
    var raw = apply("keyframesReplace", main);
    check(ok(raw), "keyframesReplace applied: " + errPart(raw));
    var pos = transform(main, "ADBE Position");
    check(pos.numKeys === 1, "replace left exactly one Position key, got " + pos.numKeys);
    var kept = pos.keyValue(1);
    check(
      near(pos.keyTime(1), 25 * fd) && vecNear(kept, [500, 400]),
      "replace kept only the new key at frame 25 with value [500,400] (time=" +
        pos.keyTime(1) +
        " value=" +
        kept[0] +
        "," +
        kept[1] +
        ")"
    );
    check(
      pos.keyInInterpolationType(1) === KeyframeInterpolationType.BEZIER &&
        pos.keyOutInterpolationType(1) === KeyframeInterpolationType.BEZIER,
      "replaced key carries the plan ease (bezier/bezier)"
    );

    // 2. setKeyEase in place: all keys re-eased, then frame 10 custom.
    raw = apply("keyEaseInPlace", main);
    check(ok(raw), "keyEaseInPlace applied: " + errPart(raw));
    var rot = transform(main, "ADBE Rotate Z");
    check(rot.numKeys === 3, "setKeyEase kept three rotation keys, got " + rot.numKeys);
    check(
      near(rot.keyTime(1), 0) && near(rot.keyTime(2), 10 * fd) && near(rot.keyTime(3), 20 * fd),
      "setKeyEase did not move key times"
    );
    check(
      near(rot.keyValue(1), 0) && near(rot.keyValue(2), 90) && near(rot.keyValue(3), 180),
      "setKeyEase did not change key values"
    );
    check(
      rot.keyInInterpolationType(1) === KeyframeInterpolationType.LINEAR &&
        rot.keyOutInterpolationType(1) === KeyframeInterpolationType.BEZIER,
      "easeOut reads linear-in/bezier-out on key 1"
    );
    check(
      near(rot.keyInTemporalEase(2)[0].speed, 12) &&
        near(rot.keyInTemporalEase(2)[0].influence, 40),
      "custom setKeyEase frame 10 incoming speed/influence readback"
    );
    check(
      near(rot.keyOutTemporalEase(2)[0].speed, 0) &&
        near(rot.keyOutTemporalEase(2)[0].influence, 40),
      "custom setKeyEase frame 10 outgoing speed/influence readback"
    );
    check(
      rot.keyInInterpolationType(3) === KeyframeInterpolationType.LINEAR &&
        rot.keyOutInterpolationType(3) === KeyframeInterpolationType.BEZIER,
      "easeOut reads linear-in/bezier-out on key 3"
    );

    // 3. Spatial keys on Position.
    raw = apply("spatialKeys", main);
    check(ok(raw), "spatialKeys applied: " + errPart(raw));
    pos = transform(main, "ADBE Position");
    check(pos.numKeys === 4, "spatialKeys wrote four Position keys, got " + pos.numKeys);
    check(
      pos.keySpatialAutoBezier(1) === false && pos.keySpatialContinuous(1) === false,
      "spatial linear key 1 flags"
    );
    check(
      vecNear(pos.keyInSpatialTangent(2), [-20, 0]) &&
        vecNear(pos.keyOutSpatialTangent(2), [20, 0]),
      "spatial bezier key 2 tangents readback"
    );
    check(
      // AE 26.5 reports an auto-Bezier spatial key as continuous once its
      // neighbours are set; only the auto flag is the contract.
      pos.keySpatialAutoBezier(3) === true,
      "spatial auto key 3 flags"
    );
    check(
      pos.keySpatialAutoBezier(4) === true && pos.keySpatialContinuous(4) === true,
      "spatial continuous key 4 flags"
    );

    // 4. Separate dimensions: native migration of leader keys to the children.
    raw = apply("separateDimensions", main);
    check(ok(raw), "separateDimensions applied: " + errPart(raw));
    pos = transform(main, "ADBE Position");
    check(pos.dimensionsSeparated === true, "dimensionsSeparated reads true after separation");
    var posX = transform(main, "ADBE Position_0"),
      posY = transform(main, "ADBE Position_1");
    check(!!posX && !!posY, "Position_0/Position_1 exist while separated");
    check(
      posX.numKeys === 4 && posY.numKeys === 4 && pos.numKeys === 0,
      "native key migration moved the four keys onto the X/Y children (leader has " +
        pos.numKeys +
        ")"
    );
    check(
      vecNear([posX.keyValue(2), posY.keyValue(2)], [100, 0]),
      "migrated key 2 values [100,0] on X/Y"
    );
    // Inspection lists the separated children with their values and keys.
    var inspected = call("inspectLayers", { compId: comp.id, layerIds: [main.id] });
    check(
      inspected.indexOf('"ADBE Position_0"') >= 0 && inspected.indexOf('"ADBE Position_1"') >= 0,
      "inspectLayers lists the separated X/Y children"
    );
    check(
      inspected.indexOf('"ADBE Position_2"') < 0,
      "inspectLayers lists no Z child on the 2D layer"
    );
    var xAt = inspected.indexOf('"ADBE Position_0"'),
      xNext = inspected.indexOf('"path":', xAt + 1),
      xBlock = xAt >= 0 && xNext > xAt ? inspected.substring(xAt, xNext) : "",
      xKeyCount = xBlock.split('"frame":').length - 1;
    check(
      xKeyCount === posX.numKeys,
      "inspectLayers lists the X child's keys (" +
        posX.numKeys +
        " native, " +
        xKeyCount +
        " inspected)"
    );
    // positionX/positionY are writable while separated; the leader is refused.
    // Native fact: separation migrated the leader's keys onto X/Y, so a static
    // write to the keyed X must remove those keys first (shipped rule).
    var xFrames = [],
      xn,
      xOps = [];
    for (xn = 1; xn <= posX.numKeys; xn += 1)
      xFrames[xFrames.length] = Math.round(posX.keyTime(xn) / fd);
    if (xFrames.length > 0)
      xOps[xOps.length] = {
        op: "removeKeyframes",
        layer: { id: main.id },
        path: ["ADBE Transform Group", "ADBE Position_0"],
        frames: xFrames
      };
    xOps[xOps.length] = {
      op: "setProperty",
      layer: { id: main.id },
      path: ["ADBE Transform Group", "ADBE Position_0"],
      value: 42
    };
    raw = handwritten(xOps);
    check(
      ok(raw) && near(posX.value, 42),
      "positionX setProperty while separated after removing its migrated keys: " + errPart(raw)
    );
    raw = handwritten([
      {
        op: "setProperty",
        layer: { id: main.id },
        path: ["ADBE Transform Group", "ADBE Position"],
        value: [1, 2]
      }
    ]);
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
      "separated leader refused: " + errPart(raw)
    );
    raw = handwritten([
      {
        op: "setProperty",
        layer: { id: plain.id },
        path: ["ADBE Transform Group", "ADBE Position_0"],
        value: 9
      }
    ]);
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
      "positionX refused while unseparated: " + errPart(raw)
    );
    // Position edits in the same batch as the separation are refused.
    raw = handwritten([
      { op: "setSeparateDimensions", layer: { id: plain.id }, separate: true },
      {
        op: "setProperty",
        layer: { id: plain.id },
        path: ["ADBE Transform Group", "ADBE Position_0"],
        value: 5
      }
    ]);
    check(
      raw.indexOf('"code":"VALIDATION_FAILED"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
      "same-batch separation + positionX refused: " + errPart(raw)
    );
    check(transform(plain, "ADBE Position").dimensionsSeparated === false, "refusal wrote nothing");

    // 5. Join dimensions back. Joining migrates the X/Y keys back onto the
    // leader, so the leader is keyed again; remove them before a static write.
    raw = apply("joinDimensions", main);
    check(ok(raw), "joinDimensions applied: " + errPart(raw));
    pos = transform(main, "ADBE Position");
    check(pos.dimensionsSeparated === false, "dimensionsSeparated reads false after join");
    inspected = call("inspectLayers", { compId: comp.id, layerIds: [main.id] });
    check(
      inspected.indexOf('"ADBE Position_0"') < 0 && inspected.indexOf('"ADBE Position_1"') < 0,
      "inspectLayers lists no separated children after the join"
    );
    var lFrames = [],
      ln,
      lOps = [];
    for (ln = 1; ln <= pos.numKeys; ln += 1)
      lFrames[lFrames.length] = Math.round(pos.keyTime(ln) / fd);
    if (lFrames.length > 0)
      lOps[lOps.length] = {
        op: "removeKeyframes",
        layer: { id: main.id },
        path: ["ADBE Transform Group", "ADBE Position"],
        frames: lFrames
      };
    lOps[lOps.length] = {
      op: "setProperty",
      layer: { id: main.id },
      path: ["ADBE Transform Group", "ADBE Position"],
      value: [7, 8]
    };
    raw = handwritten(lOps);
    check(
      ok(raw) && vecNear(pos.value, [7, 8]),
      "leader writable again after join once its migrated keys are removed: " + errPart(raw)
    );

    // 6. Auto-orient: the native enum is AutoOrientType (NO_AUTO_ORIENT 4212,
    // ALONG_PATH 4213), verified by probe on AE 26.5.
    raw = apply("autoOrientAlongPath", main);
    check(ok(raw), "autoOrientAlongPath applied: " + errPart(raw));
    check(
      main.autoOrient === AutoOrientType.ALONG_PATH,
      "layer.autoOrient reads AutoOrientType.ALONG_PATH (enum + setter)"
    );
    raw = handwritten([{ op: "setAutoOrient", layer: { id: main.id }, mode: "off" }]);
    check(
      ok(raw) && main.autoOrient === AutoOrientType.NO_AUTO_ORIENT,
      "setAutoOrient off reads AutoOrientType.NO_AUTO_ORIENT: " + errPart(raw)
    );

    // 7. setEffectKeys with a custom ease.
    raw = apply("effectKeysCustom", main);
    check(ok(raw), "effectKeysCustom applied: " + errPart(raw));
    var blur = main
      .property("ADBE Effect Parade")
      .property(1)
      .property("ADBE Gaussian Blur 2-0001");
    check(blur.numKeys === 2, "effect param got two keys, got " + blur.numKeys);
    check(
      blur.keyInInterpolationType(1) === KeyframeInterpolationType.BEZIER &&
        near(blur.keyInTemporalEase(1)[0].influence, 50) &&
        near(blur.keyOutTemporalEase(1)[0].speed, 20) &&
        near(blur.keyOutTemporalEase(1)[0].influence, 50),
      "custom effect key 1 ease readback"
    );
    check(
      blur.keyInInterpolationType(2) === KeyframeInterpolationType.LINEAR &&
        blur.keyOutInterpolationType(2) === KeyframeInterpolationType.BEZIER,
      "easeOut effect key 2 interpolation readback"
    );

    // 8. Refusals before mutation keep the revision.
    var before = revision(comp);
    raw = handwritten([
      {
        op: "setKeyEase",
        layer: { id: main.id },
        path: ["ADBE Transform Group", "ADBE Rotate Z"],
        frames: [7],
        ease: { interpolation: "hold" }
      }
    ]);
    check(
      raw.indexOf('"code":"INVALID_VALUE"') >= 0 &&
        raw.indexOf('"partialChanges":false') >= 0 &&
        revision(comp) === before,
      "setKeyEase unknown frame refused before mutation: " + errPart(raw)
    );
    raw = handwritten([
      {
        op: "setKeyEase",
        layer: { id: plain.id },
        path: ["ADBE Transform Group", "ADBE Rotate Z"],
        frames: null,
        ease: { interpolation: "hold" }
      }
    ]);
    check(
      raw.indexOf('"code":"INVALID_VALUE"') >= 0 && revision(comp) === before,
      "setKeyEase on a keyless property refused: " + errPart(raw)
    );
  } catch (error) {
    failed += 1;
    lines[lines.length] = errorText(error) + (error.line ? " line " + error.line : "");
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
      }
    } catch (cleanupError) {
      failed += 1;
      lines[lines.length] = "Unsafe transform control cleanup refused; resources retained";
    }
  }
  var evidence = new File(
    new File($.fileName).parent.fullName + "/transform-control-native-readback.txt"
  );
  evidence.encoding = "UTF-8";
  if (evidence.open("w")) {
    evidence.write(lines.join("\n") + "\n");
    evidence.close();
  }
  if (runner)
    runner.report(
      failed === 0,
      passed + " passed, " + failed + " failed; AE " + app.version,
      lines
    );
})();
