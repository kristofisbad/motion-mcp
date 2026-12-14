// Trusted Node-compiled shape geometry DATA plus fixed hand-written refusal
// batches; no AI code. Probes every unverified D32 native assumption (polystar
// matchNames including "Roundess", fill rule, Shape keying, readback within
// 0.01, eases, and refusals).
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @SHAPE_GEOMETRY_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 shape-geometry=" + nonce,
    shapes = {
      root: "ADBE Root Vectors Group",
      group: "ADBE Vector Group",
      contents: "ADBE Vectors Group",
      rect: "ADBE Vector Shape - Rect",
      rectSize: "ADBE Vector Rect Size",
      rectPosition: "ADBE Vector Rect Position",
      rectRoundness: "ADBE Vector Rect Roundness",
      ellipse: "ADBE Vector Shape - Ellipse",
      ellipseSize: "ADBE Vector Ellipse Size",
      ellipsePosition: "ADBE Vector Ellipse Position",
      polygon: "ADBE Vector Shape - Star",
      starType: "ADBE Vector Star Type",
      starPoints: "ADBE Vector Star Points",
      starPosition: "ADBE Vector Star Position",
      starRotation: "ADBE Vector Star Rotation",
      starOuterRadius: "ADBE Vector Star Outer Radius",
      starInnerRadius: "ADBE Vector Star Inner Radius",
      starOuterRoundness: "ADBE Vector Star Outer Roundess",
      starInnerRoundness: "ADBE Vector Star Inner Roundess",
      pathGroup: "ADBE Vector Shape - Group",
      pathValue: "ADBE Vector Shape",
      fill: "ADBE Vector Graphic - Fill",
      fillRule: "ADBE Vector Fill Rule"
    },
    comp = null,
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
  function clone(value) {
    var out, key, k;
    if (value === null || typeof value !== "object") return value;
    if (value instanceof Array) {
      out = [];
      for (k = 0; k < value.length; k += 1) out[k] = clone(value[k]);
      return out;
    }
    out = {};
    for (key in value)
      if (Object.prototype.hasOwnProperty.call(value, key)) out[key] = clone(value[key]);
    return out;
  }
  function callHost(method, params) {
    var req = {
      schemaVersion: 1,
      requestId: "sg_" + passed + "_" + failed,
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
  function findFixture(name) {
    var k;
    for (k = 0; k < fixtures.length; k += 1)
      if (fixtures[k].name === name) return fixtures[k].batch;
    throw new Error("Missing compiled fixture: " + name);
  }
  function applyCompiled(name) {
    var copy = clone(findFixture(name));
    copy.compId = comp.id;
    copy.expectRevision = revision();
    return callHost("applyBatch", { batch: copy });
  }
  function applyRaw(operations) {
    return callHost("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "sg_raw",
        summary: "Shape geometry refusal check",
        compId: comp.id,
        expectRevision: revision(),
        operations: operations
      }
    });
  }
  function writeFixture(fn) {
    app.beginUndoGroup("Motion MCP ShapeGeometry SelfTest");
    try {
      fn();
    } finally {
      app.endUndoGroup();
    }
  }
  function checkKeyEase(prop, keyIndex, expectIn, expectOut, label) {
    check(
      interpName(prop.keyInInterpolationType(keyIndex)) === expectIn &&
        interpName(prop.keyOutInterpolationType(keyIndex)) === expectOut,
      label +
        " ease expected " +
        expectIn +
        "/" +
        expectOut +
        " got " +
        interpName(prop.keyInInterpolationType(keyIndex)) +
        "/" +
        interpName(prop.keyOutInterpolationType(keyIndex))
    );
  }
  try {
    require(runner && typeof runner.report === "function", "Missing AE_SELFTEST runner");
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    require($.global.AEMotionAgent &&
      typeof $.global.AEMotionAgent.execute ===
        "function", "Built host.jsx did not register AEMotionAgent.execute");
    writeFixture(function () {
      comp = app.project.items.addComp("MotionMCP_ShapeGeometry_" + nonce, 1920, 1080, 1, 3, 30);
      comp.comment = owner;
    });

    // 1. Probe native matchNames and assumptions directly on a scratch shape layer.
    var probeLayer = null;
    writeFixture(function () {
      probeLayer = comp.layers.addShape();
      probeLayer.name = "Probe";
      var rootG = probeLayer.property(shapes.root);
      check(rootG.canAddProperty(shapes.group) === true, "canAddProperty ADBE Vector Group");
      var gIdx = rootG.addProperty(shapes.group).propertyIndex;
      var c = rootG.property(gIdx).property(shapes.contents);
      check(c.canAddProperty(shapes.polygon) === true, "canAddProperty ADBE Vector Shape - Star");
      var star = c.addProperty(shapes.polygon);
      check(!!star.property(shapes.starType), "ADBE Vector Star Type exists");
      star.property(shapes.starType).setValue(1);
      check(star.property(shapes.starType).value === 1, "Star Type 1 = star");
      check(!!star.property(shapes.starPoints), "ADBE Vector Star Points exists");
      check(!!star.property(shapes.starPosition), "ADBE Vector Star Position exists");
      check(!!star.property(shapes.starRotation), "ADBE Vector Star Rotation exists");
      check(!!star.property(shapes.starOuterRadius), "ADBE Vector Star Outer Radius exists");
      check(!!star.property(shapes.starInnerRadius), "ADBE Vector Star Inner Radius exists");
      check(
        !!star.property(shapes.starOuterRoundness),
        "ADBE Vector Star Outer Roundess (AE misspelling) exists"
      );
      check(
        !!star.property(shapes.starInnerRoundness),
        "ADBE Vector Star Inner Roundess (AE misspelling) exists"
      );
      c = rootG.property(gIdx).property(shapes.contents);
      check(c.canAddProperty(shapes.fill) === true, "canAddProperty ADBE Vector Graphic - Fill");
      var fill = c.addProperty(shapes.fill);
      check(!!fill.property(shapes.fillRule), "ADBE Vector Fill Rule exists");
      fill.property(shapes.fillRule).setValue(2);
      check(fill.property(shapes.fillRule).value === 2, "Fill Rule 2 = even-odd");
      fill.property(shapes.fillRule).setValue(1);
      check(fill.property(shapes.fillRule).value === 1, "Fill Rule 1 = non-zero");
      probeLayer.remove();
    });

    // 2. Compiled fixture: star + two-contour path with even-odd fill.
    var r1 = applyCompiled("starAndContours");
    require(r1.indexOf('"status":"ok"') >= 0, "starAndContours failed: " + r1);
    var starLayer = app.project.layerByID(refId(r1, "star"));
    var donutLayer = app.project.layerByID(refId(r1, "donut"));
    require(!!starLayer && !!donutLayer, "Created star and donut layers exist");

    var starGeom = at(starLayer, [1, 1]);
    check(starGeom.matchName === shapes.polygon, "Star item is ADBE Vector Shape - Star");
    check(starGeom.property(shapes.starType).value === 1, "Star mode is 1");
    check(near(starGeom.property(shapes.starPoints).value, 5), "Star points = 5");
    check(near(starGeom.property(shapes.starOuterRadius).value, 160), "Star outerRadius = 160");
    check(near(starGeom.property(shapes.starInnerRadius).value, 70), "Star innerRadius = 70");
    check(near(starGeom.property(shapes.starOuterRoundness).value, 15), "Star outerRoundness = 15");
    check(near(starGeom.property(shapes.starInnerRoundness).value, 10), "Star innerRoundness = 10");
    check(near(starGeom.property(shapes.starRotation).value, 18), "Star rotation = 18");
    check(nearPair(starGeom.property(shapes.starPosition).value, [0, 0]), "Star centered at [0,0]");

    var donutContents = donutLayer.property(shapes.root).property(1).property(shapes.contents);
    check(donutContents.numProperties === 3, "Two contours + one fill in one group (3 items)");
    check(donutContents.property(1).matchName === shapes.pathGroup, "Contour 1 is pathGroup");
    check(donutContents.property(2).matchName === shapes.pathGroup, "Contour 2 is pathGroup");
    check(donutContents.property(3).matchName === shapes.fill, "Item 3 is Fill");
    check(
      donutContents.property(3).property(shapes.fillRule).value === 2,
      "Default contours fillRule = evenOdd (2)"
    );
    check(
      donutContents.property(1).property(shapes.pathValue).value.vertices.length === 4 &&
        donutContents.property(2).property(shapes.pathValue).value.vertices.length === 4,
      "Both contours have 4 vertices"
    );

    // Inspection readback for star + donut.
    var ins1 = callHost("inspectLayers", {
      compId: comp.id,
      layerIds: [starLayer.id, donutLayer.id]
    });
    require(ins1.indexOf('"status":"ok"') >= 0, "inspectLayers on star + donut failed: " + ins1);
    check(ins1.indexOf('"starType":"star"') >= 0, "Inspection reports starType=star");
    check(ins1.indexOf('"innerRadius":{"value":70,') >= 0, "Inspection reports star innerRadius");
    check(
      ins1.indexOf('"shape":{"vertexCount":4,"closed":true,') >= 0,
      "Inspection reports path vertexCount and closed"
    );
    check(ins1.indexOf('"fillRule":"evenOdd"') >= 0, "Inspection reports fillRule=evenOdd");

    // 3. Compiled fixture: keyed rect, ellipse, polygon, star and 3-key path morph.
    var r2 = applyCompiled("animatedGeometries");
    require(r2.indexOf('"status":"ok"') >= 0, "animatedGeometries failed: " + r2);
    var boxL = app.project.layerByID(refId(r2, "box"));
    var ovalL = app.project.layerByID(refId(r2, "oval"));
    var polyL = app.project.layerByID(refId(r2, "poly"));
    var starAnimL = app.project.layerByID(refId(r2, "starAnim"));
    var morphL = app.project.layerByID(refId(r2, "morph"));

    var rectSizeP = at(boxL, [1, 1]).property(shapes.rectSize);
    check(rectSizeP.numKeys === 2, "Rect size has 2 keys");
    check(nearPair(rectSizeP.keyValue(1), [200, 120]), "Rect size key 1 = [200, 120]");
    check(nearPair(rectSizeP.keyValue(2), [360, 180]), "Rect size key 2 = [360, 180]");
    checkKeyEase(rectSizeP, 1, "linear", "bezier", "Rect size key 1 easeOut");
    checkKeyEase(rectSizeP, 2, "bezier", "linear", "Rect size key 2 easeIn");

    var rectRoundP = at(boxL, [1, 1]).property(shapes.rectRoundness);
    check(
      rectRoundP.numKeys === 2 && near(rectRoundP.keyValue(2), 40),
      "Rect roundness keyed to 40"
    );
    checkKeyEase(rectRoundP, 1, "linear", "linear", "Rect roundness key 1 linear");
    checkKeyEase(rectRoundP, 2, "bezier", "bezier", "Rect roundness key 2 ease");

    var ovalSizeP = at(ovalL, [1, 1]).property(shapes.ellipseSize);
    check(
      ovalSizeP.numKeys === 2 && nearPair(ovalSizeP.keyValue(2), [240, 100]),
      "Ellipse size keyed"
    );
    checkKeyEase(ovalSizeP, 2, "hold", "hold", "Ellipse size key 2 hold");

    var polyRadP = at(polyL, [1, 1]).property(shapes.starOuterRadius);
    check(polyRadP.numKeys === 2 && near(polyRadP.keyValue(2), 180), "Polygon outerRadius keyed");

    var starOutP = at(starAnimL, [1, 1]).property(shapes.starOuterRadius);
    var starInP = at(starAnimL, [1, 1]).property(shapes.starInnerRadius);
    check(starOutP.numKeys === 2 && near(starOutP.keyValue(2), 210), "Star outerRadius keyed");
    check(starInP.numKeys === 2 && near(starInP.keyValue(2), 110), "Star innerRadius keyed");

    var morphP = at(morphL, [1, 1]).property(shapes.pathValue);
    check(morphP.numKeys === 3, "Path morph has 3 keys");
    check(
      nearPair(morphP.keyValue(1).vertices[0], [-120, -120]) &&
        nearPair(morphP.keyValue(2).vertices[0], [0, -140]) &&
        nearPair(morphP.keyValue(3).vertices[0], [0, -100]),
      "Path morph key vertices match within 0.01"
    );
    checkKeyEase(morphP, 1, "linear", "bezier", "Path morph key 1 easeOut");
    checkKeyEase(morphP, 2, "bezier", "bezier", "Path morph key 2 ease");
    checkKeyEase(morphP, 3, "bezier", "linear", "Path morph key 3 easeIn");

    // 4. Refusals.
    var badStatic = applyRaw([
      {
        op: "setShapeGeometry",
        layer: { id: boxL.id },
        vector: [1, 1],
        geometry: { size: [100, 100] }
      }
    ]);
    check(
      badStatic.indexOf('"status":"error"') >= 0 &&
        badStatic.indexOf('"code":"INVALID_VALUE"') >= 0,
      "Static write on keyed rect size refuses INVALID_VALUE"
    );

    var badPolyInner = applyRaw([
      {
        op: "setShapeGeometry",
        layer: { id: polyL.id },
        vector: [1, 1],
        geometry: { innerRadius: 50 }
      }
    ]);
    check(
      badPolyInner.indexOf('"status":"error"') >= 0 &&
        badPolyInner.indexOf('"code":"INVALID_VALUE"') >= 0,
      "innerRadius on polygon refuses INVALID_VALUE"
    );

    var badField = applyRaw([
      {
        op: "setShapeGeometry",
        layer: { id: ovalL.id },
        vector: [1, 1],
        geometry: { roundness: 10 }
      }
    ]);
    check(
      badField.indexOf('"status":"error"') >= 0 && badField.indexOf('"code":"INVALID_VALUE"') >= 0,
      "roundness on ellipse refuses INVALID_VALUE"
    );

    var badMissing = applyRaw([
      {
        op: "setShapeGeometry",
        layer: { id: ovalL.id },
        vector: [1, 9],
        geometry: { size: [50, 50] }
      }
    ]);
    check(
      badMissing.indexOf('"status":"error"') >= 0 &&
        badMissing.indexOf('"code":"PROPERTY_NOT_FOUND"') >= 0,
      "Missing vector item refuses PROPERTY_NOT_FOUND"
    );

    // Expression-driven refusal.
    writeFixture(function () {
      at(polyL, [1, 1]).property(shapes.starRotation).expression = "time * 30";
    });
    var badExpr = applyRaw([
      {
        op: "setShapeGeometry",
        layer: { id: polyL.id },
        vector: [1, 1],
        geometry: { rotation: 45 }
      }
    ]);
    check(
      badExpr.indexOf('"status":"error"') >= 0 && badExpr.indexOf('"code":"UNSUPPORTED"') >= 0,
      "Expression-driven rotation refuses UNSUPPORTED"
    );
  } catch (error) {
    failed += 1;
    lines[lines.length] = error.description || error.message || "Native shape geometry failure";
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
