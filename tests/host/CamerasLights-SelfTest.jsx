// Trusted Node-compiled camera/light DATA through the built host: createCamera
// and createLight with their defaults, lens, light and material options, keys
// on refs created in the same plan, the refusals and the inspection readback.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @CAMERAS_LIGHTS_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 camerasLights=" + nonce,
    scratch = [],
    originalIds,
    originalQueue,
    passed = 0,
    failed = 0,
    lines = [],
    comp,
    existingLight,
    existingSolid,
    plainSolid,
    cam,
    one,
    par,
    spot,
    point,
    amb,
    copied,
    originalRenderer,
    solidsFolder;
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
        requestId: "cameras_lights_native",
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
    throw new Error("Missing compiled cameras/lights fixture " + name);
  }
  // Binds the compiled batch to the scratch comp and, for the plans that
  // target inspected layers, rebinds the fixture context ids 431 (existing
  // light) and 432 (existing solid) to the native scratch layers.
  function apply(name, bind) {
    var batch = fixture(name),
      raw,
      n,
      op,
      id;
    batch.compId = comp.id;
    batch.expectRevision = revision(comp);
    if (bind)
      for (n = 0; n < batch.operations.length; n += 1) {
        op = batch.operations[n];
        if (op.layer && typeof op.layer.id === "number") {
          id = 0;
          if (op.layer.id === 431) id = bind.light;
          if (op.layer.id === 432) id = bind.solid;
          if (id) op.layer = { id: id };
        }
      }
    raw = call("applyBatch", { batch: batch });
    return raw;
  }
  function handwritten(operations) {
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "cameras_lights_handwritten",
        summary: "Cameras and lights handwritten check",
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
  function option(layer, group, name) {
    return layer.property(group).property(name);
  }
  function near(a, b) {
    return Math.abs(a - b) < 0.0001;
  }
  function vecNear(a, b) {
    var n;
    // Native spatial and color values read back as arrays with extra
    // components (Z, alpha); compare the planned components only.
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
    app.beginUndoGroup("Motion MCP cameras/lights fixture");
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
  // A refusal writes nothing: the error code, no partial changes and the comp
  // revision unchanged.
  function refused(label, code, operation) {
    var before = revision(comp),
      answer = handwritten([operation]);
    check(
      answer.indexOf('"code":"' + code + '"') >= 0 &&
        answer.indexOf('"partialChanges":false') >= 0 &&
        revision(comp) === before,
      label + ": " + errPart(answer)
    );
  }
  try {
    require(runner &&
      runner.unattended &&
      app.project &&
      /^2[67]\./.test(app.version), "Guarded existing AE 2026 or 2027 required");
    require(fixtures.length === 8, "Generate the eight trusted cameras/lights fixtures first");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    write(function () {
      comp = app.project.items.addComp("Motion MCP cameras lights " + nonce, 1920, 1080, 1, 20, 30);
      comp.comment = owner;
      scratch[scratch.length] = comp;
      // An existing spot light whose Falloff is None, and two existing solids.
      existingLight = comp.layers.addLight("Existing spot", [960, 540]);
      existingLight.comment = owner;
      existingLight.lightType = LightType.SPOT;
      option(existingLight, "ADBE Light Options Group", "ADBE Light Falloff Type").setValue(1);
      existingSolid = comp.layers.addSolid([0.5, 0.5, 0.5], "Existing solid", 1920, 1080, 1);
      existingSolid.comment = owner;
      plainSolid = comp.layers.addSolid([0.2, 0.2, 0.2], "Plain solid", 1920, 1080, 1);
      plainSolid.comment = owner;
      // Removed after the comp, which uses them.
      existingSolid.source.comment = owner;
      plainSolid.source.comment = owner;
      scratch[scratch.length] = existingSolid.source;
      scratch[scratch.length] = plainSolid.source;
      solidsFolder = existingSolid.source.parentFolder;
    });
    require(comp instanceof CompItem &&
      existingLight instanceof LightLayer &&
      existingSolid instanceof AVLayer, "Scratch comp/layers created");

    // 1. createCamera defaults: zoom, position, point of interest, depth of field.
    var raw = apply("cameraDefaults"),
      zoom = (1920 * 50) / 36,
      zoomProp,
      focusProp,
      dofProp,
      intensityProp,
      colorProp,
      keyedCam,
      keyedLight,
      exprLight,
      material;
    check(ok(raw), "cameraDefaults applied: " + errPart(raw));
    cam = comp.layer("Default cam");
    require(cam instanceof CameraLayer, "Default camera created");
    zoomProp = option(cam, "ADBE Camera Options Group", "ADBE Camera Zoom");
    check(near(zoomProp.value, zoom), "default zoom is width*50/36, got " + zoomProp.value);
    check(
      vecNear(transform(cam, "ADBE Position").value, [960, 540, -zoom]),
      "default position is the centre at -zoom, got " +
        transform(cam, "ADBE Position").value.join(",")
    );
    check(
      vecNear(transform(cam, "ADBE Anchor Point").value, [960, 540, 0]),
      "default point of interest is the centre, got " +
        transform(cam, "ADBE Anchor Point").value.join(",")
    );
    dofProp = option(cam, "ADBE Camera Options Group", "ADBE Camera Depth of Field");
    focusProp = option(cam, "ADBE Camera Options Group", "ADBE Camera Focus Distance");
    check(near(dofProp.value, 0), "depth of field defaults to 0, got " + dofProp.value);
    check(
      near(focusProp.value, zoom),
      "focus distance defaults to the zoom, got " + focusProp.value
    );

    // 2. A one-node camera with its own position and zoom.
    raw = apply("oneNodeCamera");
    check(ok(raw), "oneNodeCamera applied: " + errPart(raw));
    one = comp.layer("One node");
    require(one instanceof CameraLayer, "One-node camera created");
    check(
      one.autoOrient === AutoOrientType.NO_AUTO_ORIENT,
      "one-node camera has auto-orientation off"
    );
    check(
      vecNear(transform(one, "ADBE Position").value, [300, 200, -1500]) &&
        near(option(one, "ADBE Camera Options Group", "ADBE Camera Zoom").value, 1200),
      "one-node camera keeps its own position and zoom"
    );

    // 3. All four light types with intensity and color.
    raw = apply("lightTypes");
    check(ok(raw), "lightTypes applied: " + errPart(raw));
    par = comp.layer("Parallel");
    spot = comp.layer("Spot");
    point = comp.layer("Point");
    amb = comp.layer("Ambient");
    require(par instanceof LightLayer &&
      spot instanceof LightLayer &&
      point instanceof LightLayer &&
      amb instanceof LightLayer, "Four lights created");
    check(
      par.lightType === LightType.PARALLEL &&
        near(option(par, "ADBE Light Options Group", "ADBE Light Intensity").value, 80) &&
        vecNear(option(par, "ADBE Light Options Group", "ADBE Light Color").value, [1, 0, 0]) &&
        vecNear(transform(par, "ADBE Position").value, [960, 540, (-1920 * 25) / 36]),
      "parallel light type, intensity, color and default position"
    );
    check(
      spot.lightType === LightType.SPOT &&
        near(option(spot, "ADBE Light Options Group", "ADBE Light Intensity").value, 120) &&
        vecNear(option(spot, "ADBE Light Options Group", "ADBE Light Color").value, [0, 1, 0]) &&
        vecNear(transform(spot, "ADBE Position").value, [300, 400, -500]) &&
        vecNear(transform(spot, "ADBE Anchor Point").value, [960, 540, 0]),
      "spot light type, intensity, color, position and point of interest"
    );
    check(
      point.lightType === LightType.POINT &&
        near(option(point, "ADBE Light Options Group", "ADBE Light Intensity").value, 60) &&
        vecNear(option(point, "ADBE Light Options Group", "ADBE Light Color").value, [0, 0, 1]),
      "point light type, intensity and color"
    );
    check(
      amb.lightType === LightType.AMBIENT &&
        near(option(amb, "ADBE Light Options Group", "ADBE Light Intensity").value, 50) &&
        vecNear(option(amb, "ADBE Light Options Group", "ADBE Light Color").value, [1, 1, 0]),
      "ambient light type, intensity and color"
    );

    // 4. Refusals write nothing (the existing light still has Falloff None).
    refused("material option on a 2D solid", "UNSUPPORTED", {
      op: "setProperty",
      layer: { id: plainSolid.id },
      path: ["ADBE Material Options Group", "ADBE Casts Shadows"],
      value: 1
    });
    refused("falloffRadius while Falloff is None", "INVALID_VALUE", {
      op: "setProperty",
      layer: { id: existingLight.id },
      path: ["ADBE Light Options Group", "ADBE Light Falloff Start"],
      value: 300
    });
    refused("position on an ambient light", "UNSUPPORTED", {
      op: "setProperty",
      layer: { id: amb.id },
      path: ["ADBE Transform Group", "ADBE Position"],
      value: [1, 2, 3]
    });
    refused("point of interest on a point light", "UNSUPPORTED", {
      op: "setProperty",
      layer: { id: point.id },
      path: ["ADBE Transform Group", "ADBE Anchor Point"],
      value: [960, 540, 0]
    });
    refused("coneAngle on a point light", "UNSUPPORTED", {
      op: "setProperty",
      layer: { id: point.id },
      path: ["ADBE Light Options Group", "ADBE Light Cone Angle"],
      value: 45
    });
    refused("keys on lightCastsShadows", "UNSUPPORTED", {
      op: "setKeyframes",
      layer: { id: existingLight.id },
      path: ["ADBE Light Options Group", "ADBE Casts Shadows"],
      keys: [{ frame: 0, value: 1, interpolation: "hold" }],
      replace: false
    });

    // 5. Falloff options on the existing light, Falloff turned on in the plan.
    raw = apply("existingLightFalloff", { light: existingLight.id, solid: existingSolid.id });
    check(ok(raw), "existingLightFalloff applied: " + errPart(raw));
    check(
      near(option(existingLight, "ADBE Light Options Group", "ADBE Light Falloff Type").value, 2) &&
        near(
          option(existingLight, "ADBE Light Options Group", "ADBE Light Falloff Start").value,
          300
        ) &&
        near(
          option(existingLight, "ADBE Light Options Group", "ADBE Light Falloff Distance").value,
          700
        ),
      "falloff type, radius and distance readback on the existing light"
    );

    // 6. Material options on the existing solid, switched to 3D in the plan.
    raw = apply("existingSolidMaterial", { light: existingLight.id, solid: existingSolid.id });
    check(ok(raw), "existingSolidMaterial applied: " + errPart(raw));
    check(existingSolid.threeDLayer === true, "the existing solid is 3D after the plan");
    material = existingSolid.property("ADBE Material Options Group");
    check(
      near(material.property("ADBE Casts Shadows").value, 1) &&
        near(material.property("ADBE Accepts Shadows").value, 1) &&
        near(material.property("ADBE Ambient Coefficient").value, 40) &&
        near(material.property("ADBE Metal Coefficient").value, 60),
      "material options readback on the existing solid"
    );

    // 7. Keys on lens and light options, on refs created in the same plan.
    raw = apply("optionKeys");
    check(ok(raw), "optionKeys applied: " + errPart(raw));
    keyedCam = comp.layer("Keyed cam");
    keyedLight = comp.layer("Keyed light");
    require(keyedCam instanceof CameraLayer &&
      keyedLight instanceof LightLayer, "Keyed refs created");
    zoomProp = option(keyedCam, "ADBE Camera Options Group", "ADBE Camera Zoom");
    check(
      zoomProp.numKeys === 2 &&
        near(zoomProp.keyValue(1), 2000) &&
        near(zoomProp.keyValue(2), 3000),
      "zoom keys readback, got " + zoomProp.numKeys + " keys"
    );
    check(
      zoomProp.keyOutInterpolationType(1) === KeyframeInterpolationType.BEZIER &&
        zoomProp.keyInInterpolationType(2) === KeyframeInterpolationType.BEZIER,
      "zoom keys keep their eases"
    );
    focusProp = option(keyedCam, "ADBE Camera Options Group", "ADBE Camera Focus Distance");
    check(
      focusProp.numKeys === 2 &&
        near(focusProp.keyValue(2), 2600) &&
        focusProp.keyOutInterpolationType(1) === KeyframeInterpolationType.LINEAR,
      "focusDistance keys readback, linear"
    );
    dofProp = option(keyedCam, "ADBE Camera Options Group", "ADBE Camera Depth of Field");
    check(
      dofProp.numKeys === 2 &&
        near(dofProp.keyValue(2), 1) &&
        dofProp.keyOutInterpolationType(1) === KeyframeInterpolationType.HOLD,
      "depthOfField keeps hold keys only"
    );
    intensityProp = option(keyedLight, "ADBE Light Options Group", "ADBE Light Intensity");
    check(
      intensityProp.numKeys === 2 &&
        near(intensityProp.keyValue(1), 100) &&
        near(intensityProp.keyValue(2), 250),
      "lightIntensity keys readback"
    );
    colorProp = option(keyedLight, "ADBE Light Options Group", "ADBE Light Color");
    check(
      colorProp.numKeys === 2 &&
        vecNear(colorProp.keyValue(1), [1, 0, 0]) &&
        vecNear(colorProp.keyValue(2), [0, 0, 1]),
      "lightColor keys readback"
    );
    raw = handwritten([
      {
        op: "setKeyframes",
        layer: { id: keyedLight.id },
        path: ["ADBE Light Options Group", "ADBE Light Color"],
        keys: [{ frame: 90, value: [0, 1, 0], interpolation: "linear" }],
        replace: false
      }
    ]);
    check(ok(raw), "a new key on existing lightColor keys: " + errPart(raw));
    raw = handwritten([{ op: "offsetKeys", layer: { id: keyedLight.id }, frames: 5 }]);
    check(
      ok(raw) &&
        colorProp.numKeys === 3 &&
        vecNear(colorProp.keyValue(1), [1, 0, 0]) &&
        vecNear(colorProp.keyValue(3), [0, 1, 0]) &&
        near(colorProp.keyTime(3), 95 / 30),
      "existing lightColor keys shift: " + errPart(raw)
    );

    // An align after a createCamera of the same plan measures through it: the
    // solid's edge lands on the comp's although the new camera is closer.
    raw = handwritten([
      {
        op: "createCamera",
        ref: "near",
        name: "Near cam",
        position: [960, 540, -900],
        pointOfInterest: [960, 540, 0],
        zoom: 1800,
        oneNode: null
      },
      {
        op: "align",
        layers: [{ id: existingSolid.id }],
        to: "comp",
        x: "left",
        y: "center",
        frame: 0
      }
    ]);
    check(ok(raw), "createCamera then align applied: " + errPart(raw));
    comp.time = 0;
    check(
      comp.activeCamera.name === "Near cam" &&
        Math.abs(existingSolid.sourcePointToComp([0, 540])[0]) < 0.01,
      "the align uses the new camera, left edge at " + existingSolid.sourcePointToComp([0, 540])[0]
    );

    // 8. A duplicate of a created light keeps its type and values.
    raw = apply("duplicateLight");
    check(ok(raw), "duplicateLight applied: " + errPart(raw));
    copied = comp.layer("Copied light");
    require(copied instanceof LightLayer, "Copied light created");
    check(
      copied.lightType === LightType.POINT &&
        near(option(copied, "ADBE Light Options Group", "ADBE Light Intensity").value, 75) &&
        vecNear(
          option(copied, "ADBE Light Options Group", "ADBE Light Color").value,
          [0.2, 0.8, 1]
        ) &&
        vecNear(transform(copied, "ADBE Position").value, [400, 300, -600]),
      "the duplicate keeps type, intensity, color and position"
    );

    // 9. An expression on a light option (the project uses the JavaScript engine).
    check(
      app.project.expressionEngine === "javascript-1.0",
      "JavaScript expression engine for the lightIntensity expression (found " +
        app.project.expressionEngine +
        ")"
    );
    raw = apply("lightIntensityExpression");
    check(ok(raw), "lightIntensityExpression applied: " + errPart(raw));
    exprLight = comp.layer("Expression light");
    require(exprLight instanceof LightLayer, "Expression light created");
    intensityProp = option(exprLight, "ADBE Light Options Group", "ADBE Light Intensity");
    check(
      intensityProp.expressionEnabled === true &&
        intensityProp.expression === "100 + 50 * Math.sin(time * 2)" &&
        Math.abs(intensityProp.valueAtTime(0.5, false) - (100 + 50 * Math.sin(1))) < 0.01,
      "lightIntensity expression readback and evaluation, got " +
        intensityProp.valueAtTime(0.5, false)
    );

    // 10. A renderer-hidden option refuses in the host; the renderer is restored.
    // Not ADBE Ernst: without Cinema 4D installed AE opens a modal warning.
    write(function () {
      originalRenderer = comp.renderer;
      comp.renderer = "ADBE Calder";
    });
    refused("blurLevel with the ADBE Calder renderer", "UNSUPPORTED", {
      op: "setProperty",
      layer: { id: cam.id },
      path: ["ADBE Camera Options Group", "ADBE Camera Blur Level"],
      value: 50
    });
    write(function () {
      comp.renderer = originalRenderer;
    });
    check(comp.renderer === originalRenderer, "renderer restored");

    // 11. Inspection through the host: light types, the one-node flag, light
    // color as #RRGGBB and material options only when not default.
    raw = call("inspectLayers", { compId: comp.id, layerIds: [cam.id, one.id] });
    check(ok(raw), "camera inspection answered: " + errPart(raw));
    check(
      raw.indexOf('"oneNode":true') >= 0 && raw.indexOf('"oneNode":false') >= 0,
      "inspection reports the one-node flag: " + raw.substr(0, 200)
    );
    raw = call("inspectLayers", {
      compId: comp.id,
      layerIds: [par.id, spot.id, point.id, amb.id, copied.id]
    });
    check(ok(raw), "light inspection answered: " + errPart(raw));
    check(
      raw.indexOf('"lightType":"parallel"') >= 0 &&
        raw.indexOf('"lightType":"spot"') >= 0 &&
        raw.indexOf('"lightType":"point"') >= 0 &&
        raw.indexOf('"lightType":"ambient"') >= 0,
      "inspection reports every light type: " + raw.substr(0, 200)
    );
    check(
      raw.indexOf('"ADBE Light Color"') >= 0 && raw.indexOf('"#33CCFF"') >= 0,
      "inspection reports lightColor as #RRGGBB"
    );
    raw = call("inspectLayers", { compId: comp.id, layerIds: [keyedCam.id, keyedLight.id] });
    check(
      ok(raw) && raw.indexOf('"value":"#FF0000"') >= 0 && raw.indexOf('"value":"#00FF00"') >= 0,
      "inspection reports keyed lightColor values: " + errPart(raw)
    );
    raw = call("inspectLayers", { compId: comp.id, layerIds: [existingSolid.id] });
    check(ok(raw), "solid inspection answered: " + errPart(raw));
    check(
      raw.split('"ADBE Material Options Group"').length === 4 &&
        raw.indexOf('"ADBE Casts Shadows"') >= 0 &&
        raw.indexOf('"ADBE Ambient Coefficient"') >= 0 &&
        raw.indexOf('"ADBE Metal Coefficient"') >= 0 &&
        raw.indexOf('"ADBE Diffuse Coefficient"') < 0 &&
        raw.indexOf('"ADBE Accepts Shadows"') < 0,
      "inspection lists only the non-default material options: " + raw.substr(0, 300)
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
        // AE made this folder for the solids unless the project had one.
        if (
          solidsFolder &&
          solidsFolder.numItems === 0 &&
          ("," + originalIds + ",").indexOf("," + solidsFolder.id + ",") < 0
        )
          solidsFolder.remove();
      });
      if (originalIds !== undefined) {
        check(ids() === originalIds, "Original project IDs preserved");
        check(app.project.renderQueue.numItems === originalQueue, "Original queue count preserved");
      }
    } catch (cleanupError) {
      failed += 1;
      lines[lines.length] = "Unsafe cameras/lights cleanup refused; resources retained";
    }
  }
  var evidence = new File(
    new File($.fileName).parent.fullName + "/cameras-lights-native-readback.txt"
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
