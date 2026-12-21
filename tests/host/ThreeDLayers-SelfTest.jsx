// Trusted Node-compiled 3D-layer DATA through the built host: [x, y, z] values,
// the 3D switch and rotations, geometry through a camera, cameras and lights,
// and the refusals.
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
    light,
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
    require(fixtures.length === 4, "Generate the four trusted 3D layer fixtures first");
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
    refused("Y rotation on a 2D layer", "UNSUPPORTED", {
      op: "setProperty",
      layer: { id: plain.id },
      path: ["ADBE Transform Group", "ADBE Rotate Y"],
      value: 10
    });
    // AE answers this one with a modal; the host must refuse it first.
    refused("towardCamera on a 2D layer", "UNSUPPORTED", {
      op: "setAutoOrient",
      layer: { id: plain.id },
      mode: "towardCamera"
    });
    refused("camera opacity", "UNSUPPORTED", {
      op: "setProperty",
      layer: { id: camera.id },
      path: ["ADBE Transform Group", "ADBE Opacity"],
      value: 10
    });
    refused("camera 3D switch", "UNSUPPORTED", {
      op: "setLayerSwitches",
      layer: { id: camera.id },
      switches: { threeD: true }
    });

    // 5. Every transform value on a 3D layer, with [x, y, z] key tangents.
    write(function () {
      while (pos.numKeys > 0) pos.removeKey(1);
    });
    raw = apply("threeDTransform", main);
    check(ok(raw), "threeDTransform applied: " + errPart(raw));
    check(
      vecNear(transform(main, "ADBE Anchor Point").value, [10, 20, 30]) &&
        vecNear(transform(main, "ADBE Scale").value, [50, 60, 70]) &&
        near(transform(main, "ADBE Rotate Z").value, 15) &&
        near(transform(main, "ADBE Rotate X").value, -20) &&
        vecNear(transform(main, "ADBE Orientation").value, [10, 20, 30]),
      "3D anchor, scale, rotations and orientation readback"
    );
    check(
      pos.numKeys === 2 && vecNear(pos.keyOutSpatialTangent(1), [50, 0, -40]),
      "[x, y, z] key tangent readback"
    );

    // 6. One plan switches a 2D layer to 3D, flips it and faces the camera.
    raw = apply("threeDFlip", plain);
    check(ok(raw), "threeDFlip applied: " + errPart(raw));
    check(
      plain.threeDLayer === true &&
        transform(plain, "ADBE Rotate Y").numKeys === 2 &&
        near(transform(plain, "ADBE Rotate Y").keyValue(2), 180) &&
        vecNear(transform(plain, "ADBE Anchor Point").value, [0, 0, 5]) &&
        plain.autoOrient === AutoOrientType.CAMERA_OR_POINT_OF_INTEREST,
      "switch, flip keys, anchor Z and camera orientation readback"
    );
    raw = handwritten([
      { op: "setLayerSwitches", layer: { id: plain.id }, switches: { threeD: false } }
    ]);
    check(ok(raw) && plain.threeDLayer === false, "3D switched off: " + errPart(raw));

    // 7. Geometry through the camera.
    var tilted, title, box, center, moved, time, k;
    function corners(layer, atTime) {
      var rect = layer.sourceRectAtTime(atTime, false),
        list = [
          [rect.left, rect.top],
          [rect.left + rect.width, rect.top],
          [rect.left + rect.width, rect.top + rect.height],
          [rect.left, rect.top + rect.height]
        ],
        was = comp.time,
        out = [],
        q;
      comp.time = atTime;
      for (q = 0; q < 4; q += 1) out[q] = layer.sourcePointToComp(list[q]);
      comp.time = was;
      return out;
    }
    function bounds(layer, atTime) {
      var points = corners(layer, atTime),
        out = [points[0][0], points[0][1], points[0][0], points[0][1]],
        q;
      for (q = 1; q < 4; q += 1) {
        out[0] = Math.min(out[0], points[q][0]);
        out[1] = Math.min(out[1], points[q][1]);
        out[2] = Math.max(out[2], points[q][0]);
        out[3] = Math.max(out[3], points[q][1]);
      }
      return out;
    }
    function drift(a, b) {
      var worst = 0,
        q;
      for (q = 0; q < 4; q += 1)
        worst = Math.max(worst, Math.abs(a[q][0] - b[q][0]), Math.abs(a[q][1] - b[q][1]));
      return worst;
    }
    write(function () {
      var group, rectangle;
      transform(camera, "ADBE Position").setValue([1300, 200, -2000]);
      tilted = comp.layers.addShape();
      tilted.comment = owner;
      group = tilted.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
      rectangle = group.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
      rectangle.property("ADBE Vector Rect Size").setValue([300, 160]);
      rectangle.property("ADBE Vector Rect Position").setValue([90, 40]);
      group.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
      tilted.threeDLayer = true;
      transform(tilted, "ADBE Position").setValueAtTime(0, [700, 400, 500]);
      transform(tilted, "ADBE Position").setValueAtTime(20 * fd, [900, 500, 100]);
      transform(tilted, "ADBE Scale").setValue([120, 80, 100]);
      transform(tilted, "ADBE Rotate X").setValue(15);
      transform(tilted, "ADBE Rotate Y").setValue(35);
      transform(tilted, "ADBE Rotate Z").setValue(10);
      transform(tilted, "ADBE Orientation").setValue([20, 340, 30]);
    });
    time = 10 * fd;
    k = comp.time;
    before = corners(tilted, time);
    moved = tilted.sourceRectAtTime(time, false);
    check(near(moved.width, 300) && near(moved.height, 160), "the tilted shape has a real box");
    raw = handwritten([{ op: "centerAnchor", layer: { id: tilted.id }, frame: 10 }]);
    check(ok(raw), "3D centerAnchor applied: " + errPart(raw));
    moved = drift(before, corners(tilted, time));
    check(moved < 0.01, "3D centerAnchor keeps the layer in place, drift " + moved);
    check(
      vecNear(transform(tilted, "ADBE Anchor Point").value, [90, 40, 0]),
      "3D anchor is the content centre"
    );
    raw = handwritten([
      {
        op: "align",
        layers: [{ id: tilted.id }],
        to: "comp",
        x: "right",
        y: "center",
        frame: 10
      }
    ]);
    check(ok(raw), "3D align applied: " + errPart(raw));
    box = bounds(tilted, time);
    center = (box[1] + box[3]) / 2;
    check(
      Math.abs(box[2] - 1920) < 0.05 && Math.abs(center - 540) < 0.05,
      "projected right edge and centre aligned, got " + box.join(",")
    );
    check(
      near(
        transform(tilted, "ADBE Position").keyValue(1)[2] -
          transform(tilted, "ADBE Position").keyValue(2)[2],
        400
      ),
      "align keeps the Z animation"
    );
    check(near(comp.time, k), "comp time restored");
    // 8. fitFont on a rotated 3D text layer keeps its on-screen centre.
    write(function () {
      title = comp.layers.addText("Depth title");
      title.comment = owner;
      title.threeDLayer = true;
      transform(title, "ADBE Position").setValue([800, 600, 300]);
      transform(title, "ADBE Rotate Y").setValue(30);
      transform(title, "ADBE Rotate X").setValue(-10);
    });
    function middle(layer) {
      var rect = layer.sourceRectAtTime(0, false),
        was = comp.time,
        point;
      comp.time = 0;
      point = layer.sourcePointToComp([rect.left + rect.width / 2, rect.top + rect.height / 2]);
      comp.time = was;
      return point;
    }
    before = middle(title);
    raw = handwritten([
      {
        op: "fitFont",
        layers: [{ id: title.id }],
        font: "Arial-BoldMT",
        keep: "size",
        respace: false,
        frame: 0
      }
    ]);
    check(ok(raw), "3D fitFont applied: " + errPart(raw));
    moved = middle(title);
    check(
      Math.abs(moved[0] - before[0]) < 0.05 && Math.abs(moved[1] - before[1]) < 0.05,
      "3D fitFont keeps the centre, " + before.join(",") + " -> " + moved.join(",")
    );

    // 9. Separated Z, its expression, and copies between 3D layers.
    raw = handwritten([{ op: "setSeparateDimensions", layer: { id: title.id }, separate: true }]);
    check(ok(raw), "3D separation applied: " + errPart(raw));
    raw = handwritten([
      {
        op: "setKeyframes",
        layer: { id: title.id },
        path: ["ADBE Transform Group", "ADBE Position_2"],
        keys: [
          { frame: 0, value: 300, interpolation: "linear" },
          { frame: 20, value: -200, interpolation: "linear" }
        ],
        replace: false
      },
      {
        op: "setExpression",
        layer: { id: title.id },
        effect: null,
        property: ["ADBE Transform Group", "ADBE Position_0"],
        expression: "value + 5"
      }
    ]);
    check(ok(raw), "separated Z keys and X expression applied: " + errPart(raw));
    check(
      transform(title, "ADBE Position_2").numKeys === 2 &&
        near(transform(title, "ADBE Position_2").keyValue(2), -200) &&
        near(
          transform(title, "ADBE Position_0").valueAtTime(0, false),
          transform(title, "ADBE Position_0").valueAtTime(0, true) + 5
        ),
      "separated Z keys and X expression readback"
    );
    raw = handwritten([
      {
        op: "copyAnimation",
        from: { id: tilted.id },
        to: [{ id: main.id }],
        properties: ["ADBE Transform Group"],
        timing: false,
        expressions: false
      }
    ]);
    check(ok(raw), "3D transform copy applied: " + errPart(raw));
    check(
      near(transform(main, "ADBE Rotate Y").value, 35) &&
        vecNear(transform(main, "ADBE Orientation").value, [20, 340, 30]) &&
        near(
          transform(main, "ADBE Position").keyValue(2)[2],
          transform(tilted, "ADBE Position").keyValue(2)[2]
        ),
      "copied 3D rotations and Z readback"
    );
    before = revision(comp);
    refused("transform copy from 3D to 2D", "UNSUPPORTED", {
      op: "copyAnimation",
      from: { id: tilted.id },
      to: [{ id: plain.id }],
      properties: ["ADBE Transform Group/ADBE Position"],
      timing: false,
      expressions: false
    });

    // 10. Existing cameras and lights.
    write(function () {
      light = comp.layers.addLight("3D fixture light", [960, 540]);
      light.comment = owner;
      light.lightType = LightType.POINT;
    });
    raw = handwritten([
      { op: "rename", layer: { id: camera.id }, name: "Main camera" },
      {
        op: "setKeyframes",
        layer: { id: camera.id },
        path: ["ADBE Transform Group", "ADBE Position"],
        keys: [
          { frame: 0, value: [960, 540, -2000], interpolation: "linear" },
          { frame: 30, value: [1200, 540, -1200], interpolation: "linear" }
        ],
        replace: false
      },
      {
        op: "setProperty",
        layer: { id: camera.id },
        path: ["ADBE Transform Group", "ADBE Anchor Point"],
        value: [960, 500, 20]
      },
      {
        op: "setProperty",
        layer: { id: camera.id },
        path: ["ADBE Transform Group", "ADBE Rotate Y"],
        value: 4
      },
      {
        op: "setProperty",
        layer: { id: light.id },
        path: ["ADBE Transform Group", "ADBE Position"],
        value: [100, 200, -300]
      },
      { op: "setParent", layer: { id: light.id }, parent: { id: camera.id }, keep: "world" },
      { op: "duplicate", layer: { id: camera.id }, ref: "spare", name: "Spare camera" },
      { op: "setLayerEnabled", layer: { ref: "spare" }, enabled: false },
      { op: "setOrder", layer: { id: light.id }, index: 1 }
    ]);
    check(ok(raw), "camera and light edits applied: " + errPart(raw));
    check(
      camera.name === "Main camera" &&
        transform(camera, "ADBE Position").numKeys === 2 &&
        near(transform(camera, "ADBE Position").keyValue(2)[2], -1200) &&
        vecNear(transform(camera, "ADBE Anchor Point").value, [960, 500, 20]) &&
        near(transform(camera, "ADBE Rotate Y").value, 4),
      "camera readback"
    );
    check(
      light.parent !== null &&
        light.parent.id === camera.id &&
        light.index === 1 &&
        comp.layer("Spare camera") instanceof CameraLayer &&
        comp.layer("Spare camera").enabled === false,
      "light parent and order, duplicated camera readback"
    );
    write(function () {
      light.parent = null;
      light.lightType = LightType.AMBIENT;
    });
    before = revision(comp);
    refused("position of an ambient light", "UNSUPPORTED", {
      op: "setProperty",
      layer: { id: light.id },
      path: ["ADBE Transform Group", "ADBE Position"],
      value: [1, 2, 3]
    });
    raw = handwritten([
      { op: "duplicate", layer: { id: plain.id }, ref: "holder", name: "Holder" },
      { op: "setLayerSwitches", layer: { ref: "holder" }, switches: { threeD: true } },
      { op: "setParent", layer: { id: title.id }, parent: { ref: "holder" }, keep: "world" },
      { op: "setParent", layer: { id: title.id }, parent: null, keep: "world" },
      { op: "delete", layer: { ref: "holder" } }
    ]);
    check(ok(raw), "a new copy switched to 3D, parented and removed: " + errPart(raw));
    raw = handwritten([
      { op: "precompose", layers: [{ id: title.id }], ref: "group", name: "Depth group" }
    ]);
    check(ok(raw), "3D precompose applied: " + errPart(raw));
    write(function () {
      var source = comp.layer("Depth group").source;
      check(source.layer(1).threeDLayer === true, "the precomposed layer stays 3D");
      source.comment = owner;
      scratch[scratch.length] = source;
    });
    raw = call("inspectLayers", { compId: comp.id, layerIds: [camera.id, tilted.id] });
    check(
      ok(raw) &&
        raw.split('"ADBE Orientation"').length === 3 &&
        raw.split('"ADBE Rotate X"').length === 3,
      "inspection reports the 3D properties: " + raw.substr(0, 200)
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
