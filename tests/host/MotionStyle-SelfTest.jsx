// Native checks for the read-only motionKeys and sampleProperty host methods, and for the
// recipes of guides/expressions.md in AE's own expression engine.
(function () {
  var runner = $.global.AE_SELFTEST,
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 motionStyle=" + nonce,
    passed = 0,
    failed = 0,
    lines = [],
    requestCounter = 0,
    i,
    comp,
    box,
    ball,
    split,
    back,
    child,
    before,
    recipes,
    data,
    row,
    values,
    peak;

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
  function near(a, b, slack) {
    return typeof a === "number" && Math.abs(a - b) < (slack || 0.01);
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
  function call(method, params) {
    requestCounter += 1;
    return parse(
      $.global.AEMotionAgent.execute(
        '{"schemaVersion":1,"requestId":"style_' +
          requestCounter +
          '","method":"' +
          method +
          '","params":' +
          params +
          "}"
      )
    );
  }
  function sample(target, name, from, to) {
    var reply = call(
      "sampleProperty",
      '{"compId":' +
        comp.id +
        ',"layerId":' +
        target.id +
        ',"property":"' +
        name +
        '"' +
        (typeof from === "number" ? ',"fromFrame":' + from + ',"toFrame":' + to : "") +
        "}"
    );
    require(reply.status === "ok", name + " failed: " + (reply.error && reply.error.message));
    return reply.data;
  }
  function transform(target, name) {
    return target.property("ADBE Transform Group").property(name);
  }
  function shape(name) {
    var made = comp.layers.addShape();
    made.name = name;
    return made;
  }
  // The js blocks of the guide, in order.
  function readRecipes() {
    var file = new File(root + "/guides/expressions.md"),
      parts,
      found = [],
      idx;
    file.encoding = "UTF-8";
    require(file.open("r"), "The guide is readable");
    parts = file.read().replace(/\r\n?/g, "\n").split("```js\n");
    file.close();
    for (idx = 1; idx < parts.length; idx += 1)
      found[found.length] = parts[idx].substr(0, parts[idx].indexOf("\n```"));
    return found;
  }
  function express(property, text) {
    property.expression = text;
    check(property.expressionError === "", property.name + ": " + property.expressionError);
  }

  try {
    require(app.project, "An open AE project is required.");
    require(parseInt(app.version, 10) >= 26 &&
      parseInt(app.version, 10) <= 27, "AE 2026 or 2027 is required.");
    app.beginSuppressDialogs();
    $.evalFile(root + "/dist/ae-panel/jsx/host.jsx");
    require($.global.AEMotionAgent, "Host failed to initialize.");
    recipes = readRecipes();
    require(recipes.length === 4, "Four recipes are expected.");
    app.beginUndoGroup("Motion style scratch");
    comp = app.project.items.addComp("AEMotionAgent_Style_" + nonce, 1920, 1080, 1, 4, 30);
    comp.comment = owner;

    // An eased move, separated position, a time-reversed layer and an audio-free skip.
    box = shape("Box");
    row = transform(box, "ADBE Opacity");
    row.setValueAtTime(0, 0);
    row.setValueAtTime(0.5, 100);
    row.setTemporalEaseAtKey(1, [new KeyframeEase(0, 20)], [new KeyframeEase(0, 60)]);
    row.setTemporalEaseAtKey(2, [new KeyframeEase(0, 80)], [new KeyframeEase(0, 20)]);
    split = shape("Split");
    transform(split, "ADBE Position").dimensionsSeparated = true;
    transform(split, "ADBE Position_0").setValueAtTime(0, 100);
    transform(split, "ADBE Position_0").setValueAtTime(1, 400);
    back = shape("Back");
    row = transform(back, "ADBE Rotate Z");
    row.setValueAtTime(0, 0);
    row.setValueAtTime(1, 90);
    back.stretch = -100;

    // Spring (scale), hops (position), squash (scale) and follow-through (rotation).
    row = transform(box, "ADBE Scale");
    row.setValueAtTime(0, [0, 0]);
    row.setValueAtTime(1, [100, 100]);
    row.setInterpolationTypeAtKey(1, KeyframeInterpolationType.HOLD);
    row.setInterpolationTypeAtKey(2, KeyframeInterpolationType.HOLD);
    express(row, recipes[0]);
    ball = shape("Ball");
    row = transform(ball, "ADBE Position");
    row.setValueAtTime(0, [200, 800]);
    row.setValueAtTime(0.5, [500, 800]);
    row.setValueAtTime(1, [800, 700]);
    row.setValueAtTime(2, [1000, 700]);
    ball.property("ADBE Marker").setValueAtTime(1, new MarkerValue("slide"));
    express(row, recipes[1]);
    express(transform(ball, "ADBE Scale"), recipes[2]);
    child = shape("Child");
    child.parent = split;
    row = transform(split, "ADBE Rotate Z");
    row.setValueAtTime(0, 0);
    row.setValueAtTime(1, 90);
    express(transform(child, "ADBE Rotate Z"), recipes[3]);
    app.endUndoGroup();
    before = app.project.numItems + "|" + comp.numLayers + "|" + comp.time;

    data = call("motionKeys", '{"compIds":[' + comp.id + "]}");
    require(data.status === "ok", "motionKeys failed: " + (data.error && data.error.message));
    check(data.data.truncated === false, "A small comp is read whole");
    data = data.data.comps[0];
    check(data.skipped.expressionDriven === 2, "Keys under an expression are left out");
    values = {};
    for (i = 0; i < data.props.length; i += 1)
      values[data.props[i].layer + "/" + data.props[i].matchName] = data.props[i];
    row = values["Box/ADBE Opacity"];
    check(row && row.keys.length === 2 && row.keys[1][7][0] === 100, "Key values are read");
    check(
      row && row.keys[0][2] === "b" && near(row.keys[0][5], 60) && near(row.keys[1][3], 80),
      "The eases are read on the right side"
    );
    check(
      !values["Split/ADBE Position"] && values["Split/ADBE Position_0"],
      "Separated position is read by dimension"
    );
    row = values["Back/ADBE Rotate Z"];
    check(row && row.reversed === true && row.keys[0][0] < row.keys[1][0], "Reversed keys turn");

    data = sample(box, "ADBE Opacity");
    check(data.frames[0] === 0 && data.frames[data.frames.length - 1] === 15, "The keys' own span");
    check(near(data.values[0][0], 0) && near(data.values[15][0], 100), "The end values");
    data = sample(split, "ADBE Position", 0, 30);
    check(near(data.values[15][0], 250) && data.values[0].length === 2, "Separated position joins");

    data = sample(box, "ADBE Scale");
    check(data.expression === true && data.frames[data.frames.length - 1] === 60, "A spring tail");
    data = sample(box, "ADBE Scale", 30, 90);
    peak = 0;
    for (i = 0; i < data.values.length; i += 1) peak = Math.max(peak, data.values[i][0]);
    check(peak > 100.5 && peak < 101.3, "The morph spring passes by about 1%: " + peak);
    check(near(data.values[60][0], 100), "The spring settles: " + data.values[60][0]);

    data = sample(ball, "ADBE Position", 0, 60);
    check(near(data.values[0][1], 800) && near(data.values[15][1], 800), "The hop lands");
    check(near(data.values[30][0], 800) && near(data.values[30][1], 700), "The next hop lands");
    peak = 9999;
    for (i = 0; i <= 15; i += 1) peak = Math.min(peak, data.values[i][1]);
    check(near(peak, 675, 1), "The hop rises 125 px: " + peak);
    check(near(data.values[45][1], 700) && near(data.values[45][0], 900), "A marked part slides");
    data = sample(ball, "ADBE Scale", 15, 25);
    check(
      near(data.values[0][0], 125, 0.5) && near(data.values[0][1], 80, 0.5),
      "Full squash on contact: " + data.values[0].join(",")
    );
    check(
      near((data.values[8][0] * data.values[8][1]) / 10000, 1, 0.001),
      "The area stays the same"
    );
    data = sample(child, "ADBE Rotate Z", 10, 40);
    check(near(data.values[5][0], -4.32, 0.05), "The child lags: " + data.values[5][0]);
    check(near(data.values[30][0], 0), "The child settles");

    data = call("sampleProperty", '{"compId":' + comp.id + ',"layerId":99999999,"property":"x"}');
    check(data.error && data.error.code === "LAYER_NOT_FOUND", "A missing layer is refused");
    check(
      app.project.numItems + "|" + comp.numLayers + "|" + comp.time === before,
      "Nothing changed"
    );
  } catch (err) {
    failed += 1;
    lines[lines.length] =
      "Exception: " +
      (err && err.description ? err.description : String(err)) +
      " line " +
      err.line;
  } finally {
    $.global.AEMotionAgent = priorHost;
    try {
      if (comp && comp.comment === owner) comp.remove();
    } catch (cleanErr) {
      failed += 1;
      lines[lines.length] = "Cleanup failed: " + String(cleanErr);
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
