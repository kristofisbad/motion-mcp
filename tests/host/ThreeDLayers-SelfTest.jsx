// Trusted Node-compiled 3D-layer DATA through the built host: the edits that
// need no 2D geometry, [x, y, z] Position (static and keyed) and the refusals.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @THREE_D_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 threeDLayers=" + nonce,
    scratch = [],
    originalIds,
    originalQueue,
    passed = 0,
    failed = 0,
    lines = [],
    comp,
    main,
    plain,
    camera,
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
        requestId: "three_d_layers_native",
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
    throw new Error("Missing compiled 3D layer fixture " + name);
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
        taskId: "three_d_layers_handwritten",
        summary: "3D layer handwritten check",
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
    app.beginUndoGroup("Motion MCP 3D layer fixture");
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
    require(fixtures.length === 2, "Generate the two trusted 3D layer fixtures first");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    write(function () {
      comp = app.project.items.addComp("Motion MCP 3D layers " + nonce, 1920, 1080, 1, 20, 30);
      comp.comment = owner;
      scratch[scratch.length] = comp;
      fd = comp.frameDuration;
      main = comp.layers.addShape();
      main.comment = owner;
      main.threeDLayer = true;
      transform(main, "ADBE Position").setValue([10, 20, 30]);
      plain = comp.layers.addShape();
      plain.comment = owner;
      camera = comp.layers.addCamera("3D fixture camera", [960, 540]);
      camera.comment = owner;
    });
    require(comp instanceof CompItem && main instanceof ShapeLayer, "Scratch comp/layers created");

    // 1. Geometry-free edits and a static [x, y, z] Position on a 3D layer.
    var raw = apply("threeDStatic", main),
      pos = transform(main, "ADBE Position"),
      before,
      n;
    check(ok(raw), "threeDStatic applied: " + errPart(raw));
    check(main.threeDLayer === true, "the layer stays 3D");
    check(main.name === "Depth card", "3D rename readback");
    check(main.blendingMode === BlendingMode.SCREEN, "3D blend mode readback");
    check(main.enabled === false && main.guideLayer === true, "3D enabled/guide readback");
    check(near(main.inPoint, 5 * fd) && near(main.outPoint, 50 * fd), "3D trim readback");
    check(
      pos.value.length === 3 && vecNear(pos.value, [300, 200, -450]),
      "static Position reads [300,200,-450], got " + pos.value.join(",")
    );
    check(near(transform(main, "ADBE Opacity").value, 60), "3D opacity readback");
    check(
      main.property("ADBE Effect Parade").numProperties === 1 &&
        near(main.property("ADBE Effect Parade").property(1).property(1).value, 7),
      "effect added to the 3D layer with its value"
    );

    // 2. An Output Cycle's internal preset step leaves the 3D transform alone.
    raw = handwritten([
      {
        op: "applyPreset",
        layer: { id: main.id },
        file: Folder.appPackage.fsName + "\\Presets\\Synthetics\\CD Back.ffx",
        keep: ["APC Colorama"],
        expressions: false,
        effectRef: null,
        name: null,
        params: []
      }
    ]);
    check(ok(raw), "kept-effect preset applied to the 3D layer: " + errPart(raw));
    check(
      main.threeDLayer === true &&
        vecNear(transform(main, "ADBE Position").value, [300, 200, -450]) &&
        main.property("ADBE Effect Parade").numProperties === 2,
      "the preset step added one effect and kept 3D and Position"
    );

    // 3. Keyed Position: Z interpolates, removal and re-ease keep it.
    raw = apply("threeDKeys", main);
    check(ok(raw), "threeDKeys applied: " + errPart(raw));
    pos = transform(main, "ADBE Position");
    check(pos.numKeys === 2, "two Position keys remain, got " + pos.numKeys);
    check(
      vecNear(pos.keyValue(1), [0, 0, 900]) && vecNear(pos.keyValue(2), [100, 50, 0]),
      "keyed [x, y, z] values readback"
    );
    n = pos.valueAtTime(10 * fd, true);
    check(n[2] > 0 && n[2] < 900, "Z interpolates between the keys, got " + n.join(","));
    check(
      vecNear(pos.keyInSpatialTangent(2), [0, 0, 0]) && pos.keyInSpatialTangent(2).length === 3,
      "new 3D keys have zero 3-element tangents"
    );
    check(
      pos.keyInInterpolationType(2) === KeyframeInterpolationType.BEZIER &&
        pos.keyOutInterpolationType(2) === KeyframeInterpolationType.BEZIER,
      "setKeyEase on a 3D key"
    );

    // 4. Refusals write nothing.
    before = revision(comp);
    function refused(label, code, operation) {
      var answer = handwritten([operation]);
      check(
        answer.indexOf('"code":"' + code + '"') >= 0 &&
          answer.indexOf('"partialChanges":false') >= 0 &&
          revision(comp) === before,
        label + ": " + errPart(answer)
      );
    }
    refused("[x, y] key on a 3D layer", "INVALID_VALUE", {
      op: "setKeyframes",
      layer: { id: main.id },
      path: ["ADBE Transform Group", "ADBE Position"],
      keys: [{ frame: 40, value: [1, 2], interpolation: "linear" }],
      replace: false
    });
    refused("[x, y, z] on a 2D layer", "INVALID_VALUE", {
      op: "setProperty",
      layer: { id: plain.id },
      path: ["ADBE Transform Group", "ADBE Position"],
      value: [1, 2, 3]
    });
    refused("3D rotation", "UNSUPPORTED", {
      op: "setProperty",
      layer: { id: main.id },
      path: ["ADBE Transform Group", "ADBE Rotate Z"],
      value: 10
    });
    refused("3D separate dimensions", "UNSUPPORTED", {
      op: "setSeparateDimensions",
      layer: { id: main.id },
      separate: true
    });
    refused("a user preset on a 3D layer", "UNSUPPORTED", {
      op: "applyPreset",
      layer: { id: main.id },
      file: Folder.appPackage.fsName + "\\Presets\\Synthetics\\CD Back.ffx",
      keep: null,
      expressions: false,
      effectRef: null,
      name: null,
      params: []
    });
    refused("camera rename", "UNSUPPORTED", {
      op: "rename",
      layer: { id: camera.id },
      name: "No"
    });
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
      lines[lines.length] = "Unsafe 3D layer cleanup refused; resources retained";
    }
  }
  var evidence = new File(
    new File($.fileName).parent.fullName + "/three-d-layers-native-readback.txt"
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
