// Trusted Node-compiled setExpression/applyPreset/Colorama Output Cycle DATA plus native
// checks; no AI code. Covers (D15/D16): a valid expression on a transform property and an
// effect parameter applies, evaluates and is reported by inspection; an erroring expression
// is removed and fails the operation; a blocked identifier is refused before AE changes
// anything; the legacy expression engine is refused; expressions are removed again; an AE
// built-in preset (CD Back) applies, adds only catalog effects and loses its expressions
// (outside roots and missing files refuse); the four mask values take, evaluate and lose an
// expression, and one with the wrong result type or bad syntax is removed again; the Colorama Output Cycle written into a copy
// of the template preset is read back through Colorama's own output (sampled pixels).
// Every plan is one undo group, selection is restored and scratch comps are removed.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @EXPRESSIONS_PRESETS_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 expressionsPresets=" + nonce,
    origBeginUndo = app.beginUndoGroup,
    origEndUndo = app.endUndoGroup,
    undoBegins = 0,
    undoEnds = 0,
    undoHooked = false,
    scratch = [],
    originalIds,
    originalQueue,
    originalEngine = null,
    sandbox,
    sandboxValue,
    engineChanged = false,
    passed = 0,
    failed = 0,
    lines = [],
    i,
    comp,
    sentinel,
    raw,
    dotId,
    dot,
    fx,
    slider,
    rotation,
    gradId,
    grad,
    cycleFile,
    probe,
    masked,
    maskedId,
    maskAtom,
    maskProps,
    revBefore,
    originalSet = {},
    ownedSources = [],
    ownedFolders = [];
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
  function note(label) {
    lines[lines.length] = "NOTE " + label;
  }
  function close(actual, expected, tol) {
    return typeof actual === "number" && isFinite(actual) && Math.abs(actual - expected) <= tol;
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
      encode({ schemaVersion: 1, requestId: "exp_native", method: method, params: params })
    );
  }
  function revision(targetComp) {
    var out = call("inspectComp", { compId: targetComp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(out);
    require(out.indexOf('"status":"ok"') >= 0 && match, "Native inspect failed: " + out);
    return match[1];
  }
  function apply(targetComp, payload) {
    payload.compId = targetComp.id;
    payload.expectRevision = revision(targetComp);
    undoBegins = 0;
    undoEnds = 0;
    return call("applyBatch", { batch: payload });
  }
  function refId(response, name) {
    var match = new RegExp('"' + name + '":(\\d+)').exec(response);
    require(match, "Missing created ref " + name + " in " + response);
    return parseInt(match[1], 10);
  }
  function fixture(name) {
    var k;
    for (k = 0; k < fixtures.length; k += 1) if (fixtures[k].name === name) return fixtures[k];
    throw new Error("Missing fixture " + name);
  }
  // Compiled plans address the fixture layer id 431; point them at the real layer.
  function retarget(batch, layerId) {
    var k;
    for (k = 0; k < batch.operations.length; k += 1)
      if (batch.operations[k].layer && batch.operations[k].layer.id === 431)
        batch.operations[k].layer = { id: layerId };
    return batch;
  }
  function oneGroup() {
    return !undoHooked || (undoBegins === 1 && undoEnds === 1);
  }
  function resetSelection() {
    var k;
    for (k = 1; k <= comp.numLayers; k += 1) comp.layer(k).selected = false;
    sentinel.selected = true;
  }
  function selectionRestored() {
    return comp.selectedLayers.length === 1 && comp.selectedLayers[0].id === sentinel.id;
  }
  function transform(layer, matchName) {
    return layer.property("ADBE Transform Group").property(matchName);
  }
  function effectsOf(layer) {
    var parade = layer.property("ADBE Effect Parade"),
      names = [],
      k;
    for (k = 1; k <= parade.numProperties; k += 1)
      names[names.length] = parade.property(k).matchName;
    return names;
  }
  // Number of properties under the layer's effects that carry an expression.
  function effectExpressions(group) {
    var count = 0,
      k,
      child;
    for (k = 1; k <= group.numProperties; k += 1) {
      child = group.property(k);
      if (child.propertyType === PropertyType.PROPERTY) {
        if (child.expressionEnabled) count += 1;
      } else count += effectExpressions(child);
    }
    return count;
  }
  // ---- Colorama template patch (harness-side, binary ES3 mirror of colorama-preset.ts) ----
  function u32(data, at) {
    return (
      data.charCodeAt(at) * 16777216 +
      data.charCodeAt(at + 1) * 65536 +
      data.charCodeAt(at + 2) * 256 +
      data.charCodeAt(at + 3)
    );
  }
  function chunksOf(data, start, end) {
    var out = [],
      offset = start,
      id,
      size,
      chunk;
    while (offset + 8 <= end) {
      id = data.substr(offset, 4);
      size = u32(data, offset + 4);
      require(offset + 8 + size <= end, "Preset chunk overruns its parent.");
      chunk = {
        id: id,
        type: null,
        dataStart: offset + 8,
        dataEnd: offset + 8 + size,
        children: []
      };
      if (id === "LIST") {
        chunk.type = data.substr(offset + 8, 4);
        chunk.children = chunksOf(data, offset + 12, offset + 8 + size);
      }
      out[out.length] = chunk;
      offset = offset + 8 + size + (size % 2);
    }
    return out;
  }
  function cycleChunks(data, list, found) {
    var k, j, name, values;
    for (k = 0; k < list.length; k += 1) {
      if (list[k].id === "tdmn") {
        name = data.substring(list[k].dataStart, list[k].dataEnd);
        // Trim trailing NULs without a \0 regex (unreliable in ExtendScript).
        while (name.length > 0 && name.charCodeAt(name.length - 1) === 0)
          name = name.substr(0, name.length - 1);
        if (
          name === "APC Colorama-0012" &&
          list[k + 1] &&
          list[k + 1].type === "tdbs" &&
          list[k + 2] &&
          list[k + 2].type === "aRbs"
        ) {
          values = [];
          for (j = 0; j < list[k + 2].children.length; j += 1)
            if (list[k + 2].children[j].id === "aRbp")
              values[values.length] = list[k + 2].children[j];
          if (values.length === 1) found[found.length] = values[0];
        }
      }
      if (list[k].children.length > 0) cycleChunks(data, list[k].children, found);
    }
  }
  function byte4(value) {
    return String.fromCharCode(
      Math.floor(value / 16777216) % 256,
      Math.floor(value / 65536) % 256,
      Math.floor(value / 256) % 256,
      value % 256
    );
  }
  function hexByte(text, from) {
    return parseInt(text.substr(from, 2), 16);
  }
  function writeGeneratedPreset(cycle, token) {
    var template = new File(Folder.appPackage.fsName + "/Presets/Synthetics/CD Back.ffx"),
      data,
      found = [],
      value = "",
      folder,
      out,
      k,
      stop,
      at,
      patched;
    require(template.exists, "The Colorama template preset is missing: " + template.fsName);
    template.encoding = "BINARY";
    require(template.open("r"), "Cannot read the template preset.");
    data = template.read();
    template.close();
    require(data.substr(0, 4) === "RIFX" &&
      data.substr(8, 4) === "FaFX", "Template is not RIFX/FaFX.");
    cycleChunks(data, chunksOf(data, 12, 8 + u32(data, 4)), found);
    require(found.length === 1, "Expected one Output Cycle value, found " + found.length);
    require(found[0].dataEnd - found[0].dataStart === 520, "Output Cycle value is not 520 bytes.");
    for (k = 0; k < 64; k += 1) {
      if (k < cycle.length) {
        stop = cycle[k];
        value +=
          byte4(Math.round(stop.pos * 65535)) +
          String.fromCharCode(
            Math.round((stop.alpha === undefined ? 1 : stop.alpha) * 255),
            hexByte(stop.color, 1),
            hexByte(stop.color, 3),
            hexByte(stop.color, 5)
          );
      } else value += byte4(0) + byte4(0);
    }
    value += byte4(cycle.length) + byte4(0);
    at = found[0].dataStart;
    patched = data.substr(0, at) + value + data.substr(at + 520);
    require(patched.length === data.length, "Patched preset changed size.");
    folder = new Folder($.getenv("LOCALAPPDATA") + "/ae-motion-agent/presets");
    if (!folder.exists) require(folder.create(), "Cannot create the generated preset folder.");
    out = new File(folder.fsName + "/colorama-" + token.substr("generated:".length) + ".ffx");
    out.encoding = "BINARY";
    require(out.open("w"), "Cannot write the generated preset.");
    out.write(patched);
    out.close();
    require(out.length === data.length, "Generated preset has the wrong size.");
    return out;
  }
  // One Slider per channel; a non-finite sample (transparent pixel) reads as -1.
  function sample(layer, x) {
    var out = [],
      c,
      prop;
    for (c = 0; c < 4; c += 1) {
      prop = probe.property("ADBE Effect Parade").property(1).property("ADBE Slider Control-0001");
      prop.expression =
        "var s = thisComp.layer(" +
        layer.index +
        ").sampleImage([" +
        x +
        ", 540], [0.5, 0.5], true, 0); isFinite(s[" +
        c +
        "]) ? s[" +
        c +
        "] : -1";
      out[c] = prop.valueAtTime(0, false);
      if (prop.expressionError) out[c] = "error: " + prop.expressionError;
    }
    prop.expression = "";
    return out;
  }
  // Plain numeric tests: ExtendScript threw "invalid numeric result" on `array && a[0] > x`.
  function rgbIs(rgba, channel) {
    var c;
    for (c = 0; c < 3; c += 1) {
      if (typeof rgba[c] !== "number") return false;
      if (c === channel && !(rgba[c] > 0.6)) return false;
      if (c !== channel && !(rgba[c] < 0.35)) return false;
    }
    return true;
  }
  try {
    require(app.project, "An open AE project is required.");
    require(parseInt(app.version, 10) >= 26 &&
      parseInt(app.version, 10) <= 27, "AE 2026 or 2027 is required.");
    originalIds = ids();
    for (i = 1; i <= app.project.numItems; i += 1) originalSet["$" + app.project.item(i).id] = true;
    originalQueue = app.project.renderQueue.numItems;
    app.beginSuppressDialogs();
    $.evalFile(root + "/dist/ae-panel/jsx/host.jsx");
    require($.global.AEMotionAgent, "Host failed to initialize.");
    originalEngine = app.project.expressionEngine;
    check(
      originalEngine === "javascript-1.0",
      "The project uses the JavaScript expression engine (found " + originalEngine + ")"
    );

    comp = app.project.items.addComp("AEMotionAgent_EXPR_" + nonce, 1920, 1080, 1, 3, 30);
    comp.comment = owner;
    scratch[scratch.length] = comp;
    sentinel = comp.layers.addShape();
    sentinel.name = "Sentinel";
    sentinel.selected = true;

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

    // 1. A valid expression on a transform property and on an effect parameter.
    resetSelection();
    raw = apply(comp, fixture("expressions").batch);
    check(raw.indexOf('"status":"ok"') >= 0, "Expression plan ok: " + raw);
    check(oneGroup(), "Expression plan used exactly one undo group");
    dotId = refId(raw, "dot");
    for (i = 1; i <= comp.numLayers; i += 1) if (comp.layer(i).id === dotId) dot = comp.layer(i);
    require(dot, "The created Dot layer is missing.");
    rotation = transform(dot, "ADBE Rotate Z");
    fx = dot.property("ADBE Effect Parade").property(1);
    slider = fx.property("ADBE Slider Control-0001");
    check(fx.name === "Radius", "Slider Control is named Radius");
    check(
      rotation.expressionEnabled && rotation.expression === 'effect("Radius")("Slider") * 2',
      "Rotation carries the planned expression"
    );
    check(
      slider.expressionEnabled && slider.expression === "Math.sin(time * 2) * 50",
      "Slider parameter carries the planned expression"
    );
    check(
      rotation.expressionError === "" && slider.expressionError === "",
      "Neither expression reports an error"
    );
    check(
      close(rotation.valueAtTime(1, false), 2 * Math.sin(2) * 50, 0.5),
      "Rotation evaluates the slider expression at 1 s (" + rotation.valueAtTime(1, false) + ")"
    );
    resetSelection();
    check(selectionRestored(), "Selection can be restored after the expression plan");
    raw = call("inspectLayers", { compId: comp.id, layerIds: [dotId] });
    check(
      raw.indexOf('"expressionText":"effect(\\"Radius\\")(\\"Slider\\") * 2"') >= 0 &&
        raw.indexOf('"expressionLength":' + rotation.expression.length + ",") >= 0 &&
        raw.indexOf('"expression":true') >= 0,
      "Inspection reports the expression, its text and length: " + raw.substr(0, 400)
    );

    // 2. An erroring expression is removed again and fails the operation.
    revBefore = revision(comp);
    raw = apply(comp, retarget(fixture("badExpression").batch, dotId));
    check(
      raw.indexOf('"status":"partial"') >= 0 || raw.indexOf('"status":"error"') >= 0,
      "Erroring expression fails: " + raw
    );
    check(raw.indexOf('"code":"INVALID_VALUE"') >= 0, "Erroring expression reports INVALID_VALUE");
    check(raw.indexOf("operationIndex") >= 0, "Erroring expression names the operation index");
    check(
      !transform(dot, "ADBE Opacity").expressionEnabled &&
        transform(dot, "ADBE Opacity").expression === "",
      "The erroring expression was removed again"
    );
    check(oneGroup(), "The failed plan still used one undo group");

    // 3. A blocked identifier is refused before AE changes anything.
    revBefore = revision(comp);
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "exp_blocked",
      summary: "Blocked identifier",
      compId: comp.id,
      expectRevision: "",
      operations: [
        {
          op: "setExpression",
          layer: { id: dotId },
          effect: null,
          property: ["ADBE Transform Group", "ADBE Opacity"],
          expression: 'system.callSystem("calc")'
        }
      ]
    });
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0,
      "Blocked identifier refused UNSUPPORTED: " + raw
    );
    check(raw.indexOf('"partialChanges":false') >= 0, "Blocked identifier changed nothing");
    check(
      !transform(dot, "ADBE Opacity").expressionEnabled && revision(comp) === revBefore,
      "Blocked identifier left the property and the revision untouched"
    );

    // 4. The legacy expression engine is refused before any write.
    try {
      app.project.expressionEngine = "extendscript";
      engineChanged = app.project.expressionEngine === "extendscript";
    } catch (engineError) {
      engineChanged = false;
    }
    if (engineChanged) {
      raw = apply(comp, retarget(fixture("badExpression").batch, dotId));
      check(
        raw.indexOf('"code":"UNSUPPORTED"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
        "Legacy ExtendScript engine refused before any write: " + raw
      );
      app.project.expressionEngine = originalEngine;
      engineChanged = false;
    } else
      note("The expression engine could not be switched; the engine refusal was not exercised.");
    check(app.project.expressionEngine === originalEngine, "Expression engine setting restored");

    // 5. Both expressions are removed again with one plan.
    raw = apply(comp, retarget(fixture("removeExpressions").batch, dotId));
    check(raw.indexOf('"status":"ok"') >= 0, "Expression removal plan ok: " + raw);
    check(oneGroup(), "Expression removal used one undo group");
    check(!rotation.expressionEnabled && !slider.expressionEnabled, "Both expressions are removed");

    // 5b. The four values of a mask.
    resetSelection();
    raw = apply(comp, fixture("maskExpressions").batch);
    check(raw.indexOf('"status":"ok"') >= 0, "Mask expression plan ok: " + raw);
    check(oneGroup(), "Mask expression plan used exactly one undo group");
    if (raw.indexOf('"status":"ok"') >= 0) {
      maskedId = refId(raw, "masked");
      for (i = 1; i <= comp.numLayers; i += 1)
        if (comp.layer(i).id === maskedId) masked = comp.layer(i);
      require(masked, "The created Masked layer is missing.");
      maskAtom = masked.property("ADBE Mask Parade").property(1);
      maskProps = [
        maskAtom.property("ADBE Mask Shape"),
        maskAtom.property("ADBE Mask Feather"),
        maskAtom.property("ADBE Mask Opacity"),
        maskAtom.property("ADBE Mask Offset")
      ];
      for (i = 0; i < maskProps.length; i += 1)
        check(
          maskProps[i].expressionEnabled && maskProps[i].expressionError === "",
          maskProps[i].matchName + " carries a working expression " + maskProps[i].expressionError
        );
      sandboxValue = maskProps[0].valueAtTime(1, false);
      check(
        sandboxValue.vertices.length === 3 && close(sandboxValue.vertices[1][0], 200, 0.5),
        "The mask path evaluates to 3 points, the second at x 200 at 1 s (" +
          sandboxValue.vertices.length +
          ", " +
          sandboxValue.vertices[1][0] +
          ")"
      );
      sandboxValue = maskProps[1].valueAtTime(1, false);
      check(
        close(sandboxValue[0], 10, 0.1) && close(sandboxValue[1], 20, 0.1),
        "The mask feather evaluates to 10, 20 at 1 s (" + sandboxValue.join(", ") + ")"
      );
      sandboxValue = maskProps[2].valueAtTime(1, false);
      check(close(sandboxValue, 50, 0.1), "The mask opacity is 50 at 1 s (" + sandboxValue + ")");
      sandboxValue = maskProps[3].valueAtTime(1, false);
      check(close(sandboxValue, 4, 0.1), "The mask expansion is 4 at 1 s (" + sandboxValue + ")");
      raw = apply(comp, {
        schemaVersion: 1,
        taskId: "exp_mask_driven",
        summary: "Static write on a driven mask value",
        operations: [
          { op: "setMask", layer: { id: maskedId }, mask: { index: 1 }, patch: { opacity: 10 } }
        ]
      });
      check(
        raw.indexOf('"code":"UNSUPPORTED"') >= 0 && raw.indexOf('"partialChanges":false') >= 0,
        "A static write on a driven mask value is refused: " + raw
      );
      raw = apply(comp, retarget(fixture("removeMaskExpressions").batch, maskedId));
      check(raw.indexOf('"status":"ok"') >= 0, "Mask expression removal ok: " + raw);
      for (i = 0; i < maskProps.length; i += 1)
        check(
          !maskProps[i].expressionEnabled && maskProps[i].expression === "",
          maskProps[i].matchName + " lost its expression"
        );
      raw = apply(comp, retarget(fixture("maskWrongType").batch, maskedId));
      check(
        raw.indexOf('"code":"INVALID_VALUE"') >= 0,
        "A mask path expression returning a number fails: " + raw
      );
      check(
        !maskProps[0].expressionEnabled && maskProps[0].expression === "",
        "The wrong mask path expression was removed again"
      );
      raw = apply(comp, retarget(fixture("maskBadSyntax").batch, maskedId));
      check(
        raw.indexOf('"code":"INVALID_VALUE"') >= 0,
        "A mask opacity expression with bad syntax fails: " + raw
      );
      check(
        !maskProps[2].expressionEnabled && maskProps[2].expression === "",
        "The bad mask opacity expression was removed again"
      );
    }

    // 6. An AE built-in preset: only catalog effects, expressions removed, reports the effects.
    resetSelection();
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "exp_preset_roots",
      summary: "Preset outside the allowed roots",
      compId: comp.id,
      expectRevision: "",
      operations: [
        {
          op: "applyPreset",
          layer: { id: dotId },
          file: "C:\\Windows\\Temp\\Evil.ffx",
          keep: null,
          expressions: false,
          effectRef: null,
          name: null,
          params: []
        }
      ]
    });
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0,
      "Preset outside the allowed roots refused: " + raw
    );
    raw = apply(comp, {
      schemaVersion: 1,
      taskId: "exp_preset_missing",
      summary: "Missing preset",
      compId: comp.id,
      expectRevision: "",
      operations: [
        {
          op: "applyPreset",
          layer: { id: dotId },
          file: Folder.appPackage.fsName + "\\Presets\\Synthetics\\Nope " + nonce + ".ffx",
          keep: null,
          expressions: false,
          effectRef: null,
          name: null,
          params: []
        }
      ]
    });
    check(raw.indexOf('"code":"PROPERTY_NOT_FOUND"') >= 0, "Missing preset file refused: " + raw);
    check(effectsOf(dot).length === 1, "Refused presets added no effects");
    fx = fixture("applyPreset").batch;
    retarget(fx, dotId);
    fx.operations[0].file = Folder.appPackage.fsName + "\\Presets\\Synthetics\\CD Back.ffx";
    resetSelection();
    raw = apply(comp, fx);
    check(raw.indexOf('"status":"ok"') >= 0, "CD Back preset applied: " + raw.substr(0, 600));
    check(oneGroup(), "Preset plan used exactly one undo group");
    check(
      raw.indexOf('"matchName":"APC Colorama"') >= 0 && raw.indexOf('"added":[{"index":2') >= 0,
      "Preset reports the added effects by index and matchName"
    );
    check(
      /"expressionsRemoved":[1-9]/.test(raw),
      "Preset expressions were counted as removed (expressions off)"
    );
    check(effectsOf(dot).length > 1, "Preset added effects (" + effectsOf(dot).join(",") + ")");
    check(
      effectExpressions(dot.property("ADBE Effect Parade")) === 0,
      "No effect parameter keeps an expression the preset brought"
    );
    resetSelection();
    check(selectionRestored(), "Selection can be restored after the preset plan");

    // 7. Colorama Output Cycle read back through Colorama's own output.
    fx = fixture("colorama");
    for (i = 0; i < fx.batch.operations.length; i += 1)
      if (fx.batch.operations[i].op === "applyPreset") {
        cycleFile = writeGeneratedPreset(fx.cycle, fx.batch.operations[i].file);
        check(
          fx.batch.operations[i].keep.length === 1 &&
            fx.batch.operations[i].keep[0] === "APC Colorama" &&
            fx.batch.operations[i].expressions === false,
          "Compiled Colorama plan keeps exactly Colorama and strips preset expressions"
        );
      }
    require(cycleFile, "The compiled Colorama plan has no applyPreset.");
    resetSelection();
    raw = apply(comp, fx.batch);
    check(raw.indexOf('"status":"ok"') >= 0, "Colorama outputCycle plan ok: " + raw.substr(0, 600));
    check(oneGroup(), "Colorama outputCycle plan used exactly one undo group");
    gradId = refId(raw, "grad");
    for (i = 1; i <= comp.numLayers; i += 1) if (comp.layer(i).id === gradId) grad = comp.layer(i);
    require(grad, "The Gradient layer is missing.");
    // createSolid made a solid source (and maybe the Solids folder): remove them in cleanup.
    if (grad.source && !originalSet["$" + grad.source.id]) {
      ownedSources[ownedSources.length] = grad.source;
      if (
        grad.source.parentFolder !== app.project.rootFolder &&
        !originalSet["$" + grad.source.parentFolder.id]
      )
        ownedFolders[ownedFolders.length] = grad.source.parentFolder;
    }
    check(
      effectsOf(grad).join(",") === "ADBE Ramp,APC Colorama",
      "Gradient holds exactly Ramp and Colorama (" + effectsOf(grad).join(",") + ")"
    );
    fx = grad.property("ADBE Effect Parade").property(2);
    check(fx.name === "Cycle", "Colorama is named Cycle");
    check(
      effectExpressions(grad.property("ADBE Effect Parade")) === 0,
      "Colorama keeps no template expression"
    );
    check(
      fx.property("APC Colorama-0008").value === 0 && fx.property("APC Colorama-0038").value === 1,
      "Requested Colorama parameters are written"
    );
    resetSelection();
    check(selectionRestored(), "Selection can be restored after the Colorama plan");
    probe = comp.layers.addShape();
    probe.name = "Probe";
    probe.property("ADBE Effect Parade").addProperty("ADBE Slider Control");
    resetSelection();
    // D15 engine gate: the scanner reads text only, so a key built at run time
    // can reach the Function constructor. On the JavaScript engine that must
    // still find no system object (system.callSystem runs OS commands).
    sandbox = probe.property("ADBE Effect Parade").property(1).property("ADBE Slider Control-0001");
    sandbox.expression =
      'var F = (function () {}).constructor; (typeof system === "undefined" ? 1 : 0) + (F("return typeof system")() === "undefined" ? 2 : 0)';
    sandboxValue = sandbox.valueAtTime(0, false);
    check(
      !sandbox.expressionError && sandboxValue === 3,
      "JavaScript engine expressions see no system object, also through Function (got " +
        sandboxValue +
        (sandbox.expressionError ? ", " + sandbox.expressionError : "") +
        ")"
    );
    sandbox.expression = "";
    revBefore = sample(grad, 8);
    check(
      rgbIs(revBefore, 0),
      "Left edge of the ramp renders the cycle's first stop (red): " + revBefore.join(",")
    );
    revBefore = sample(grad, 960);
    check(
      rgbIs(revBefore, 1),
      "Middle of the ramp renders the cycle's middle stop (green): " + revBefore.join(",")
    );
    revBefore = sample(grad, 1912);
    check(
      rgbIs(revBefore, 2),
      "Right edge of the ramp renders the cycle's last stop (blue): " + revBefore.join(",")
    );
  } catch (err) {
    failed += 1;
    lines[lines.length] =
      "Exception: " +
      (err && err.description ? err.description : String(err)) +
      (err && err.line ? " (harness line " + err.line + ")" : "");
  } finally {
    app.beginUndoGroup = origBeginUndo;
    app.endUndoGroup = origEndUndo;
    try {
      if (engineChanged && originalEngine) app.project.expressionEngine = originalEngine;
    } catch (restoreError) {
      failed += 1;
      lines[lines.length] = "Expression engine restore failed: " + String(restoreError);
    }
    $.global.AEMotionAgent = priorHost;
    for (i = scratch.length - 1; i >= 0; i -= 1) {
      try {
        if (scratch[i] && scratch[i].comment === owner) scratch[i].remove();
      } catch (cleanErr) {
        failed += 1;
        lines[lines.length] = "Cleanup failed: " + String(cleanErr);
      }
    }
    for (i = 0; i < ownedSources.length; i += 1) {
      try {
        if (ownedSources[i].usedIn.length === 0) ownedSources[i].remove();
        else {
          failed += 1;
          lines[lines.length] = "Generated solid is still used; retained";
        }
      } catch (sourceErr) {
        failed += 1;
        lines[lines.length] = "Solid cleanup failed: " + String(sourceErr);
      }
    }
    for (i = 0; i < ownedFolders.length; i += 1) {
      try {
        if (ownedFolders[i].numItems === 0) ownedFolders[i].remove();
      } catch (folderErr) {
        failed += 1;
        lines[lines.length] = "Folder cleanup failed: " + String(folderErr);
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
