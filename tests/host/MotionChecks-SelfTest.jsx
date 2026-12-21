// Native checks for the read-only sampleMotion host method (motion checks over time).
// One scratch comp holds a planted one-frame jump, an eased move, a hold cut on a parent,
// a rotated and scaled child, a wiggle, a matte pair and texts; a second one is heavy and
// proves the time budget. The analysis of the samples is unit-tested in Node.
(function () {
  var runner = $.global.AE_SELFTEST,
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 motionChecks=" + nonce,
    scratch = [],
    originalIds,
    passed = 0,
    failed = 0,
    lines = [],
    requestCounter = 0,
    i,
    comp,
    heavy,
    layer,
    pop,
    smooth,
    parent,
    child,
    wiggle,
    matte,
    fill,
    title,
    counter,
    before,
    started,
    data,
    row,
    heavyIds;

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
    return typeof a === "number" && Math.abs(a - b) < 0.01;
  }
  function ids() {
    var values = [],
      idx;
    for (idx = 1; idx <= app.project.numItems; idx += 1)
      values[values.length] = app.project.item(idx).id;
    return values.join(",");
  }
  // Reads one JSON value of the host's own reply; native JSON and eval are off limits.
  function parse(text) {
    var at = 0;
    function value() {
      var out, key, end, token;
      token = text.charAt(at);
      if (token === "{") {
        out = {};
        at += 1;
        while (text.charAt(at) !== "}") {
          if (text.charAt(at) === ",") at += 1;
          key = value();
          at += 1;
          out[key] = value();
        }
        at += 1;
        return out;
      }
      if (token === "[") {
        out = [];
        at += 1;
        while (text.charAt(at) !== "]") {
          if (text.charAt(at) === ",") at += 1;
          out[out.length] = value();
        }
        at += 1;
        return out;
      }
      if (token === '"') {
        end = at + 1;
        while (text.charAt(end) !== '"') end += text.charAt(end) === "\\" ? 2 : 1;
        out = text.substring(at + 1, end);
        at = end + 1;
        return out;
      }
      end = at;
      while (end < text.length && ",]}".indexOf(text.charAt(end)) < 0) end += 1;
      token = text.substring(at, end);
      at = end;
      if (token === "true") return true;
      if (token === "false") return false;
      if (token === "null") return null;
      return Number(token);
    }
    return value();
  }
  function call(compId, layerIds, from, to, step) {
    requestCounter += 1;
    return parse(
      $.global.AEMotionAgent.execute(
        '{"schemaVersion":1,"requestId":"motion_native_' +
          requestCounter +
          '","method":"sampleMotion","params":{"compId":' +
          compId +
          ',"layerIds":[' +
          layerIds.join(",") +
          '],"fromFrame":' +
          from +
          ',"toFrame":' +
          to +
          ',"step":' +
          step +
          "}}"
      )
    );
  }
  // A shape, not a solid: it adds no footage item to the project.
  function box(name) {
    var made = comp.layers.addShape(),
      group = made.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group"),
      contents;
    made.name = name;
    contents = group.property("ADBE Vectors Group");
    contents
      .addProperty("ADBE Vector Shape - Rect")
      .property("ADBE Vector Rect Size")
      .setValue([100, 100]);
    contents.addProperty("ADBE Vector Graphic - Fill");
    return made;
  }
  function find(reply, target) {
    var idx;
    for (idx = 0; idx < reply.data.layers.length; idx += 1)
      if (reply.data.layers[idx].id === target.id) return reply.data.layers[idx];
    throw new Error("Layer missing from the reply: " + target.name);
  }
  function transform(target, name) {
    return target.property("ADBE Transform Group").property(name);
  }

  try {
    require(app.project, "An open AE project is required.");
    require(parseInt(app.version, 10) >= 26 &&
      parseInt(app.version, 10) <= 27, "AE 2026 or 2027 is required.");
    app.beginSuppressDialogs();
    $.evalFile(root + "/dist/ae-panel/jsx/host.jsx");
    require($.global.AEMotionAgent, "Host failed to initialize.");
    app.beginUndoGroup("Motion checks scratch");
    originalIds = ids();
    comp = app.project.items.addComp("AEMotionAgent_Motion_" + nonce, 1280, 720, 1, 4, 30);
    comp.comment = owner;
    scratch[scratch.length] = comp;

    pop = box("Pop");
    layer = transform(pop, "ADBE Position");
    layer.setValueAtTime(10 / 30, [100, 100]);
    layer.setValueAtTime(11 / 30, [900, 100]);
    pop.inPoint = 5 / 30;
    smooth = box("Smooth");
    layer = transform(smooth, "ADBE Position");
    layer.dimensionsSeparated = true;
    transform(smooth, "ADBE Position_0").setValueAtTime(0, 100);
    transform(smooth, "ADBE Position_0").setValueAtTime(1, 400);
    parent = box("Parent");
    layer = transform(parent, "ADBE Position");
    layer.setValueAtTime(0, [200, 200]);
    layer.setValueAtTime(1, [600, 200]);
    layer.setInterpolationTypeAtKey(1, KeyframeInterpolationType.HOLD);
    child = box("Child");
    child.parent = parent;
    transform(child, "ADBE Position").setValue([50, 50]);
    transform(child, "ADBE Scale").setValue([50, 50]);
    transform(child, "ADBE Rotate Z").setValue(90);
    wiggle = box("Wiggle");
    transform(wiggle, "ADBE Position").expression = "wiggle(8, 20)";
    fill = box("Fill");
    matte = box("Matte");
    fill.setTrackMatte(matte, TrackMatteType.ALPHA);
    title = comp.layers.addText("Hello motion checks");
    title.name = "Title";
    transform(title, "ADBE Position").setValue([400, 400]);
    counter = comp.layers.addText("1");
    counter.name = "Counter";
    layer = counter.property("ADBE Text Properties").property("ADBE Text Document");
    layer.setValueAtTime(0, new TextDocument("1"));
    layer.setValueAtTime(1, new TextDocument("2"));
    app.endUndoGroup();

    before = ids() + "|" + comp.numLayers + "|" + comp.time;
    data = call(
      comp.id,
      [pop.id, smooth.id, parent.id, child.id, wiggle.id, fill.id, matte.id, title.id, counter.id],
      0,
      40,
      1
    );
    require(data.status === "ok", "sampleMotion failed: " + (data.error && data.error.message));
    check(typeof data.revision === "string" && data.revision !== "", "The reply has a revision");
    check(data.data.truncated === false, "A small comp is not cut short");
    check(data.data.frameRate === 30 && data.data.width === 1280, "Comp facts");

    row = find(data, pop);
    check(row.samples.length === 41, "One sample per frame");
    check(row.samples[4] === null && row.samples[5] !== null, "Null before the in point");
    check(near(row.samples[10][0], 100) && near(row.samples[11][0], 900), "The jump is sampled");
    check(row.holdFrames.length === 0, "A linear jump is no hold frame");
    check(row.type !== "text" && row.text === null, "A shape has no text");
    row = find(data, smooth);
    check(near(row.samples[15][0], 250), "Separated position is sampled");
    row = find(data, child);
    check(
      near(row.samples[0][0], 250) && near(row.samples[0][1], 250),
      "A child is sampled in comp space"
    );
    check(near(row.samples[30][0], 650), "The parent's jump moves the child");
    check(near(row.samples[0][2], 0.5), "Scale comes from the matrix");
    check(
      near(row.samples[0][6] - row.samples[0][4], 50) && near(row.samples[0][4], 225),
      "The rotated, scaled box is right: " + row.samples[0].join(",")
    );
    check(
      row.holdFrames.join(",") === "30",
      "The parent's hold cut is reported: " + row.holdFrames.join(",")
    );
    check(row.transformExpression === false, "No expression on the child");
    check(find(data, wiggle).transformExpression === true, "The wiggle is reported");
    check(find(data, matte).isMatte === true, "The matte layer is reported");
    check(find(data, fill).isMatte === false, "The matted layer is not a matte");
    row = find(data, title);
    check(
      row.type === "text" && row.text.text === "Hello motion checks" && row.text.animated === false,
      "Static text"
    );
    check(row.samples[0][6] - row.samples[0][4] > 20, "Text has an ink box");
    check(find(data, counter).text.animated === true, "Keyed text is animated");
    check(ids() + "|" + comp.numLayers + "|" + comp.time === before, "Nothing changed");

    data = call(comp.id, [title.id, 99999999], 0, 119, 3);
    check(data.status === "ok" && data.data.layers[0].samples.length === 40, "Stepped sampling");
    check(data.data.layers[1].missing === true, "A missing layer is reported");
    data = call(comp.id, [title.id], 0, 120, 3);
    check(data.status === "error" && data.error.code === "INVALID_VALUE", "Past the comp end");
    data = call(comp.id, [title.id], 0, 119, 0);
    check(data.status === "error" && data.error.code === "VALIDATION_FAILED", "Step 0 is refused");

    // 40 keyed texts over 300 frames: the budget must hold whatever the machine does.
    app.beginUndoGroup("Motion checks heavy scratch");
    heavy = app.project.items.addComp("AEMotionAgent_MotionHeavy_" + nonce, 1920, 1080, 1, 10, 30);
    heavy.comment = owner;
    scratch[scratch.length] = heavy;
    heavyIds = [];
    for (i = 0; i < 40; i += 1) {
      layer = heavy.layers.addText("Heavy text layer " + i);
      transform(layer, "ADBE Position").setValueAtTime(0, [0, i * 20]);
      transform(layer, "ADBE Position").setValueAtTime(9, [1000, i * 20]);
      heavyIds[heavyIds.length] = layer.id;
    }
    app.endUndoGroup();
    started = new Date().getTime();
    data = call(heavy.id, heavyIds, 0, 299, 1);
    started = new Date().getTime() - started;
    check(data.status === "ok", "The heavy comp answers");
    check(started < 6000, "The budget holds: " + started + " ms");
    check(
      data.data.truncated === true || data.data.layers.length === 40,
      "Only a cut-short reply leaves layers out"
    );
    lines[lines.length] =
      "INFO heavy: " +
      started +
      " ms, " +
      data.data.layers.length +
      " of 40 layers, truncated " +
      data.data.truncated;
  } catch (err) {
    failed += 1;
    lines[lines.length] =
      "Exception: " +
      (err && err.description ? err.description : String(err)) +
      " line " +
      err.line;
  } finally {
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
    if (runner)
      runner.report(
        failed === 0 && passed > 0,
        passed + " passed, " + failed + " failed; AE " + app.version,
        lines
      );
  }
})();
