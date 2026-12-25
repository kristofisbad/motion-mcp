// Trusted Node-compiled text DATA plus fixed handwritten batches; no AI code.
// Stage 17 item 5 (D28): every matchName and native assumption the D28 host code
// uses, verified in real AE by writing and reading back: the animator parade
// under "ADBE Text Properties", the animator atom, its properties group (always
// 103 children, hidden until addProperty activates one — never counted) and all
// seven animator property matchNames, the selector parade (a new animator has 0
// selectors), the range selector with BOTH percent and index Start/End/Offset
// families, the advanced group with the real enum numbers (Units 1-2, Based On
// "ADBE Text Range Type2" 1-4, Shape 1-6) and the hidden-family rule (the family
// not matching Units refuses setValue/setValueAtTime), hold keys on Source
// Text, every TextDocument style field (leading, allCaps, smallCaps,
// baselineShift, applyStroke, strokeColor, strokeWidth, strokeOverFill), box
// text via addBoxText and a characterRange patch; plus each refusal with
// nothing changed on refusal. Stage 3b probes the Expression selector's names,
// enum numbers and evaluation, then the host's own build, failure and removal.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @TEXT_ANIMATOR_PLANS@ */ [],
    specs = /* @TEXT_ANIMATOR_SPECS@ */ {},
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 textAnimators=" + nonce,
    A = specs.textAnimators,
    docPath = specs.textDocumentPath,
    scratch = [],
    layers = [],
    observed = [],
    original = {},
    originalIds,
    passed = 0,
    failed = 0,
    lines = [],
    comp,
    stage = "setup",
    i;
  function own(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }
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
    observed[observed.length] = label;
  }
  function ids() {
    var values = [],
      idx;
    for (idx = 1; idx <= app.project.numItems; idx += 1)
      values[values.length] = app.project.item(idx).id;
    return values.join(",");
  }
  // Never stringifies a native array: elements are encoded one by one.
  function encode(value) {
    var values = [],
      text = "",
      idx,
      code,
      hex,
      name;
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
    for (name in value)
      if (own(value, name)) values[values.length] = encode(name) + ":" + encode(value[name]);
    return "{" + values.join(",") + "}";
  }
  function call(method, params) {
    return $.global.AEMotionAgent.execute(
      encode({
        schemaVersion: 1,
        requestId: "text_animators_native",
        method: method,
        params: params
      })
    );
  }
  function ok(out) {
    return out.indexOf('"status":"ok"') >= 0;
  }
  function code(out) {
    var match = /"code":"([A-Z_]+)"/.exec(out);
    return match ? match[1] : "";
  }
  // The host "error" text of a failed result, unescaped; falls back to the
  // first chars of the raw result when there is no error field.
  function errorOf(out) {
    var match = /"error":"((?:[^"\\]|\\.)*)"/.exec(out),
      text = "",
      at,
      i,
      code;
    // A partial or failed batch reports "error" as an object
    // ({code, message, operationIndex, ...}); print that object.
    if (!match) {
      at = out.indexOf('"error":{');
      return at >= 0 ? out.substr(at, 600) : out.substr(0, 400);
    }
    for (i = 0; i < match[1].length; i += 1) {
      if (match[1].charAt(i) === "\\" && i + 1 < match[1].length) {
        code = match[1].charCodeAt(i + 1);
        if (code === 117 && i + 5 < match[1].length) {
          text += String.fromCharCode(parseInt(match[1].substr(i + 2, 4), 16));
          i += 5;
        } else {
          text += match[1].charAt(i + 1);
          i += 1;
        }
      } else text += match[1].charAt(i);
    }
    return text;
  }
  // The textAnimators fragment of an inspection result (or a note that the
  // key is absent, followed by the start of the result).
  function inspectionFragment(out) {
    var at = out.indexOf('"textAnimators":');
    if (at < 0) return "textAnimators absent: " + out.substr(0, 300);
    return out.substr(at, 900);
  }
  // True when the native property group resolves the property and it was
  // added: AE has no "hidden" attribute (reads undefined); dormant animator
  // properties report canSetExpression false, added ones true (AE 26.5.4).
  function propActive(group, matchName) {
    var prop = group ? group.property(matchName) : null;
    return !!prop && prop.canSetExpression === true;
  }
  function valueMatches(readBack, wanted) {
    var i;
    if (wanted instanceof Array) {
      if (!(readBack instanceof Array) || readBack.length !== wanted.length) return false;
      for (i = 0; i < wanted.length; i += 1) if (!near(readBack[i], wanted[i])) return false;
      return true;
    }
    return near(readBack, wanted);
  }
  function revision(targetComp) {
    var out = call("inspectComp", { compId: targetComp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(out);
    require(ok(out) && match, "Native inspect failed: " + out);
    return match[1];
  }
  function createdId(out, ref) {
    var match = new RegExp('"' + ref + '":([0-9]+)').exec(out);
    require(match, "Missing created layer id for " + ref + ": " + out);
    return Number(match[1]);
  }
  function apply(targetComp, batch) {
    batch.compId = targetComp.id;
    batch.expectRevision = revision(targetComp);
    return call("applyBatch", { batch: batch });
  }
  function handwritten(targetComp, operations) {
    return apply(targetComp, {
      schemaVersion: 1,
      taskId: "text_animators_handwritten",
      summary: "Handwritten text animator check",
      operations: operations
    });
  }
  function layerById(id) {
    var idx;
    for (idx = 1; idx <= comp.numLayers; idx += 1)
      if (comp.layer(idx).id === id) return comp.layer(idx);
    return null;
  }
  function sourceOf(layer) {
    return layer.property(docPath[0]).property(docPath[1]);
  }
  function errorText(err) {
    if (!err) return "unknown";
    if (typeof err.description === "string" && err.description.length > 0) return err.description;
    if (typeof err.message === "string" && err.message.length > 0) return err.message;
    return String(err);
  }
  function cleanupLayers() {
    var idx, layer;
    for (idx = layers.length - 1; idx >= 0; idx -= 1) {
      layer = layers[idx];
      try {
        if (layer && layer.containingComp === comp) layer.remove();
      } catch (layerError) {
        failed += 1;
        lines[lines.length] = "Layer cleanup failed: " + errorText(layerError);
      }
    }
  }
  function cleanupScratch() {
    var idx, item;
    for (idx = scratch.length - 1; idx >= 0; idx -= 1) {
      item = scratch[idx];
      try {
        if (item.comment !== owner || item.usedIn.length !== 0) {
          failed += 1;
          lines[lines.length] = "Scratch comp is not the unused owned item: " + item.name;
          continue;
        }
        item.remove();
      } catch (compError) {
        failed += 1;
        lines[lines.length] = "Scratch comp cleanup failed: " + errorText(compError);
      }
    }
  }
  function dumpChildren(item, label) {
    var names = [],
      idx,
      child;
    for (idx = 1; idx <= item.numProperties; idx += 1) {
      child = item.property(idx);
      names[names.length] = child && child.matchName ? child.matchName : "?";
    }
    note(label + " children: " + names.join(", "));
  }
  function refusal(targetComp, operations, expected, label, before) {
    var out = handwritten(targetComp, operations);
    check(
      code(out) === expected &&
        out.indexOf('"partialChanges":false') >= 0 &&
        revision(targetComp) === before,
      label + " refused " + expected + " before mutation: " + errorOf(out)
    );
  }
  function near(a, b) {
    return typeof a === "number" && Math.abs(a - b) < 0.01;
  }
  function tripleNear(v, r, g, b) {
    return v instanceof Array && v.length >= 3 && near(v[0], r) && near(v[1], g) && near(v[2], b);
  }
  function pairNear(v, x, y) {
    return v instanceof Array && v.length === 2 && near(v[0], x) && near(v[1], y);
  }
  function tripleValue(v) {
    return v instanceof Array
      ? "[" + encode(v[0]) + "," + encode(v[1]) + "," + encode(v[2]) + "]"
      : encode(v);
  }
  try {
    require(runner &&
      runner.unattended &&
      app.project &&
      /^2[67]\./.test(app.version), "Guarded existing AE 2026 or 2027 required");
    require(fixtures.length === 3, "Generate the trusted text animator fixtures first");
    require(A &&
      A.parade === "ADBE Text Animators" &&
      docPath.length === 2, "Generate the trusted text animator specs first");
    require(app.project.numItems <= 10000, "Bounded harness inventory");
    originalIds = ids();
    for (i = 1; i <= app.project.numItems; i += 1)
      original["$" + app.project.item(i).id] = app.project.item(i).comment;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    app.beginUndoGroup("Motion MCP text animator scratch comp");
    try {
      comp = app.project.items.addComp("Motion MCP textAnimators " + nonce, 1920, 1080, 1, 3, 30);
      comp.comment = owner;
      scratch[scratch.length] = comp;
    } finally {
      app.endUndoGroup();
    }
    require(comp instanceof CompItem, "Scratch comp created");
    var fontsRaw = call("listFonts", {}),
      fontMatch = /"postScriptName":"([^"]+)"/.exec(fontsRaw),
      installed = fontMatch ? fontMatch[1] : null;
    require(installed, "An installed PostScript font is required.");

    stage = "1 native matchNames";
    // 1. Native matchNames on a directly created point text layer.
    var probe = comp.layers.addText("PROBE");
    probe.comment = owner;
    layers[layers.length] = probe;
    var group = probe.property(A.textGroup);
    check(
      !!group && group.matchName === A.textGroup,
      "A text layer has the " + A.textGroup + " group"
    );
    var source = group ? group.property(docPath[1]) : null;
    check(
      !!source && source.matchName === docPath[1] && typeof source.setValue === "function",
      "Source Text resolves at " + docPath[0] + " > " + docPath[1]
    );
    var probeDoc = source ? source.value : null;
    check(!!probeDoc && probeDoc.text === "PROBE", "Source Text value reads back the layer text");
    check(probeDoc && probeDoc.boxText === false, "addText creates point text (boxText false)");
    check(
      probeDoc && typeof probeDoc.characterRange === "function",
      "TextDocument.characterRange exists (AE 24.3+)"
    );
    var boxNative = comp.layers.addBoxText([320, 120], "BOX");
    boxNative.comment = owner;
    layers[layers.length] = boxNative;
    var boxDoc = sourceOf(boxNative).value;
    check(
      !!boxDoc && boxDoc.boxText === true && boxDoc.text === "BOX",
      "addBoxText([width, height], text) creates paragraph text readable as boxText true"
    );
    probe.selected = false;
    boxNative.selected = false;
    var parade = group ? group.property(A.parade) : null;
    check(
      !!parade && parade.matchName === A.parade && typeof parade.addProperty === "function",
      "The " + A.parade + " parade hangs off " + A.textGroup
    );
    check(!!parade && parade.canAddProperty(A.atom) === true, "canAddProperty(" + A.atom + ")");
    check(!!parade && parade.numProperties === 0, "A fresh text layer has zero animators");
    var atom = null;
    app.beginUndoGroup("Motion MCP text animator probe");
    try {
      atom = parade.addProperty(A.atom);
    } catch (addError) {
      note("addProperty(atom) threw: " + errorText(addError));
    } finally {
      app.endUndoGroup();
    }
    check(
      !!atom && atom.matchName === A.atom && atom.propertyIndex === 1,
      "addProperty(" + A.atom + ") binds at parade index 1"
    );
    parade = group.property(A.parade);
    check(
      parade.numProperties === 1 && parade.property(1).matchName === A.atom,
      "The reacquired parade shows the atom at index 1"
    );
    if (atom) {
      atom.name = "Probe";
      check(atom.name === "Probe", "The animator name is writable and reads back");
      dumpChildren(atom, "animator atom");
      var props = atom.property(A.propsGroup);
      check(
        !!props && props.matchName === A.propsGroup && typeof props.addProperty === "function",
        "The atom has the " + A.propsGroup + " group"
      );
      var wanted = {
        opacity: 35,
        position: [10, 20, 0],
        scale: [50, 60, 100],
        rotation: 45,
        blur: [4, 6],
        fillColor: [1, 0, 0],
        tracking: 120
      };
      var dormant = props.property(A.props.opacity);
      check(
        !!dormant && dormant.canSetExpression === false && typeof dormant.hidden === "undefined",
        "A dormant animator property reports canSetExpression false and has no hidden attribute"
      );
      var propKey;
      for (propKey in A.props)
        if (own(A.props, propKey)) {
          app.beginUndoGroup("Motion MCP animator property probe");
          try {
            var added = props.addProperty(A.props[propKey]);
            check(
              !!added && added.matchName === A.props[propKey],
              propKey + " addProperty(" + A.props[propKey] + ") resolves with that matchName"
            );
            if (added) {
              added.setValue(wanted[propKey]);
              var readBack = added.value;
              if (propKey === "position" || propKey === "scale")
                check(
                  readBack instanceof Array &&
                    readBack.length === 3 &&
                    near(readBack[0], wanted[propKey][0]) &&
                    near(readBack[1], wanted[propKey][1]) &&
                    near(readBack[2], wanted[propKey][2]),
                  propKey +
                    " writes and reads back [" +
                    wanted[propKey][0] +
                    "," +
                    wanted[propKey][1] +
                    "," +
                    wanted[propKey][2] +
                    "] (got " +
                    tripleValue(readBack) +
                    ")"
                );
              else if (propKey === "blur")
                check(
                  pairNear(readBack, 4, 6),
                  propKey + " writes and reads back [4,6] (got " + encode(readBack) + ")"
                );
              else if (propKey === "fillColor")
                check(
                  tripleNear(readBack, 1, 0, 0),
                  propKey + " writes and reads back [1,0,0] (got " + tripleValue(readBack) + ")"
                );
              else
                check(
                  near(readBack, wanted[propKey]),
                  propKey + " writes and reads back " + wanted[propKey] + " (got " + readBack + ")"
                );
            }
          } catch (propError) {
            check(false, propKey + " add/set threw: " + errorText(propError));
          } finally {
            app.endUndoGroup();
          }
        }
      props = atom.property(A.propsGroup);
      check(
        props.numProperties === A.propsChildren,
        "The properties group always enumerates " +
          A.propsChildren +
          " children, added or not (got " +
          props.numProperties +
          ")"
      );
      var allSevenReadBack = true,
        allSevenActive = true,
        readBackReport = "",
        activeReport = "",
        key2,
        p2;
      // Reacquire after the adds: addProperty invalidates earlier references.
      props = probe.property(A.textGroup).property(A.parade).property(1).property(A.propsGroup);
      for (key2 in A.props)
        if (own(A.props, key2)) {
          p2 = props.property(A.props[key2]);
          // Fill Color is an AE colour value and reads back [r, g, b, a].
          if (
            !p2 ||
            !(key2 === "fillColor"
              ? tripleNear(p2.value, 1, 0, 0)
              : valueMatches(p2.value, wanted[key2]))
          ) {
            allSevenReadBack = false;
            readBackReport += " " + key2 + "=" + (p2 ? encode(p2.value) : "missing");
          }
          if (!p2 || p2.canSetExpression !== true) {
            allSevenActive = false;
            activeReport +=
              " " + key2 + ".canSetExpression=" + (p2 ? String(p2.canSetExpression) : "missing");
          }
        }
      check(
        allSevenReadBack,
        "All seven animator properties were added and read back individually" + readBackReport
      );
      check(
        allSevenActive,
        "All seven added animator properties are active (canSetExpression true)" + activeReport
      );
      var sels = atom.property(A.selectors);
      check(
        !!sels && sels.matchName === A.selectors && typeof sels.addProperty === "function",
        "The atom has the " + A.selectors + " parade"
      );
      check(!!sels && sels.numProperties === 0, "A new animator has zero selectors");
      var sel = sels ? sels.addProperty(A.selector) : null;
      check(
        !!sel && sel.matchName === A.selector,
        "addProperty(" + A.selector + ") binds a range selector"
      );
      if (sel) {
        dumpChildren(sel, "range selector");
        var startProp = sel.property(A.start),
          endProp = sel.property(A.end),
          offsetProp = sel.property(A.offset);
        check(
          !!startProp && startProp.matchName === A.start,
          "selector start resolves to " + A.start
        );
        check(!!endProp && endProp.matchName === A.end, "selector end resolves to " + A.end);
        check(
          !!offsetProp && offsetProp.matchName === A.offset,
          "selector offset resolves to " + A.offset
        );
        check(
          !!sel.property(A.indexStart) &&
            sel.property(A.indexStart).matchName === A.indexStart &&
            !!sel.property(A.indexEnd) &&
            sel.property(A.indexEnd).matchName === A.indexEnd &&
            !!sel.property(A.indexOffset) &&
            sel.property(A.indexOffset).matchName === A.indexOffset,
          "selector index family resolves to " +
            A.indexStart +
            " / " +
            A.indexEnd +
            " / " +
            A.indexOffset
        );
        check(
          !!startProp &&
            startProp.canVaryOverTime === true &&
            !!endProp &&
            endProp.canVaryOverTime === true &&
            !!offsetProp &&
            offsetProp.canVaryOverTime === true,
          "Start/End/Offset are animatable (canVaryOverTime)"
        );
        check(
          !!startProp &&
            near(startProp.value, 0) &&
            !!endProp &&
            near(endProp.value, 100) &&
            !!offsetProp &&
            near(offsetProp.value, 0),
          "A fresh range selector defaults to Start 0 / End 100 / Offset 0"
        );
        var advanced = sel.property(A.advanced);
        check(
          !!advanced && advanced.matchName === A.advanced,
          "The selector has the " + A.advanced + " group"
        );
        var unitsProp = advanced ? advanced.property(A.units) : null,
          typeProp = advanced ? advanced.property(A.type) : null,
          shapeProp = advanced ? advanced.property(A.shape) : null;
        check(
          !!unitsProp && unitsProp.matchName === A.units,
          "advanced units resolves to " + A.units
        );
        check(!!typeProp && typeProp.matchName === A.type, "advanced type resolves to " + A.type);
        check(
          !!shapeProp && shapeProp.matchName === A.shape,
          "advanced shape resolves to " + A.shape
        );
        note(
          "Range Type2 (" + A.type + ") default value: " + (typeProp ? encode(typeProp.value) : "?")
        );
        var enumName;
        for (enumName in A.unitsByName)
          if (own(A.unitsByName, enumName)) {
            app.beginUndoGroup("Motion MCP range units probe");
            try {
              unitsProp.setValue(A.unitsByName[enumName]);
              check(
                unitsProp.value === A.unitsByName[enumName],
                "Range Units " + enumName + " writes and reads back " + A.unitsByName[enumName]
              );
            } catch (unitsError) {
              check(false, "Range Units " + enumName + " threw: " + errorText(unitsError));
            } finally {
              app.endUndoGroup();
            }
          }
        // Based On is "ADBE Text Range Type2" (1-4), NOT the units property.
        for (enumName in A.basedOnByName)
          if (own(A.basedOnByName, enumName)) {
            app.beginUndoGroup("Motion MCP based on probe");
            try {
              typeProp.setValue(A.basedOnByName[enumName]);
              check(
                typeProp.value === A.basedOnByName[enumName],
                "Range Based On " +
                  enumName +
                  " writes and reads back " +
                  A.basedOnByName[enumName] +
                  " on " +
                  A.type
              );
            } catch (typeError) {
              check(false, "Range Based On " + enumName + " threw: " + errorText(typeError));
            } finally {
              app.endUndoGroup();
            }
          }
        check(
          unitsProp.canVaryOverTime === false &&
            typeProp.canVaryOverTime === false &&
            shapeProp.canVaryOverTime === false,
          "Units, Based On and Shape cannot vary over time (canVaryOverTime false)"
        );
        // The hidden-family rule: with Units = index the percent family must
        // refuse writes and the index family must accept them.
        app.beginUndoGroup("Motion MCP hidden family probe");
        try {
          unitsProp.setValue(A.unitsByName.index);
          check(
            unitsProp.value === A.unitsByName.index,
            "Range Units index (" + A.unitsByName.index + ") set for the hidden-family probe"
          );
          var hiddenThrew = false;
          try {
            startProp.setValue(5);
          } catch (hiddenError) {
            hiddenThrew = true;
          }
          check(hiddenThrew, "Percent Start refuses setValue while Units = index (hidden)");
          var hiddenKeyThrew = false;
          try {
            startProp.setValueAtTime(0, 5);
          } catch (hiddenKeyError) {
            hiddenKeyThrew = true;
          }
          check(
            hiddenKeyThrew,
            "Percent Start refuses setValueAtTime while Units = index (hidden)"
          );
          var indexWrote = false;
          try {
            sel.property(A.indexStart).setValue(3);
            indexWrote = sel.property(A.indexStart).value === 3;
          } catch (indexError) {
            indexWrote = false;
          }
          check(indexWrote, "Index Start accepts setValue while Units = index");
        } catch (familyError) {
          check(false, "Hidden family probe threw: " + errorText(familyError));
        } finally {
          app.endUndoGroup();
        }
        // The plan's start/end/offset are percentages: pin Units = percentage
        // before writing or keying the percent family.
        app.beginUndoGroup("Motion MCP units pin probe");
        try {
          unitsProp.setValue(A.unitsByName.percentage);
          check(
            unitsProp.value === A.unitsByName.percentage,
            "Range Units percentage (" + A.unitsByName.percentage + ") pinned before percent writes"
          );
          var percentWrote = false;
          try {
            startProp.setValue(7);
            percentWrote = near(startProp.value, 7);
          } catch (percentError) {
            percentWrote = false;
          }
          check(percentWrote, "Percent Start accepts setValue again while Units = percentage");
          startProp.setValue(0);
        } catch (pinError) {
          check(false, "Range Units percentage pin threw: " + errorText(pinError));
        } finally {
          app.endUndoGroup();
        }
        for (enumName in A.shapesByName)
          if (own(A.shapesByName, enumName)) {
            app.beginUndoGroup("Motion MCP range shape probe");
            try {
              shapeProp.setValue(A.shapesByName[enumName]);
              check(
                shapeProp.value === A.shapesByName[enumName],
                "Range Shape " + enumName + " writes and reads back " + A.shapesByName[enumName]
              );
            } catch (shapeError) {
              check(false, "Range Shape " + enumName + " threw: " + errorText(shapeError));
            } finally {
              app.endUndoGroup();
            }
          }
        app.beginUndoGroup("Motion MCP selector key probe");
        try {
          startProp.setValueAtTime(0, 10);
          startProp.setValueAtTime(1, 90);
          check(
            startProp.numKeys === 2 &&
              near(startProp.keyValue(1), 10) &&
              near(startProp.keyValue(2), 90),
            "Selector Start keys natively (2 keys, 10 then 90)"
          );
        } catch (keyError) {
          check(false, "Selector Start keying threw: " + errorText(keyError));
        } finally {
          app.endUndoGroup();
        }
        atom.remove();
        parade = group.property(A.parade);
        check(parade.numProperties === 0, "atom.remove() empties the parade again");
      }
    }

    stage = "2 typewriter fixture";
    // 2. The compiled typewriter fixture: animator with keyed offset, a
    // selector patch and hold keys on Source Text.
    var typeBatch = fixtures[0].batch;
    for (i = 0; i < typeBatch.operations.length; i += 1)
      if (typeBatch.operations[i].op === "createText")
        typeBatch.operations[i].style.font = installed;
    var typed = apply(comp, typeBatch);
    require(ok(typed), "Compiled typewriter fixture applied: " + errorOf(typed));
    var titleLayer = layerById(createdId(typed, "title"));
    require(titleLayer, "Typewriter title layer exists");
    var titleSource = sourceOf(titleLayer);
    check(titleSource.numKeys === 2, "Source Text holds 2 keys (got " + titleSource.numKeys + ")");
    check(
      near(titleSource.keyTime(1), 0) && near(titleSource.keyTime(2), 1),
      "Source Text key times land at frames 0 and 30 (30 fps)"
    );
    check(
      titleSource.keyValue(1) &&
        titleSource.keyValue(1).text === "HELLO" &&
        titleSource.keyValue(2) &&
        titleSource.keyValue(2).text === "HELLO WORLD",
      "Source Text key values read back HELLO then HELLO WORLD"
    );
    check(
      titleSource.keyInInterpolationType(1) === KeyframeInterpolationType.HOLD &&
        titleSource.keyOutInterpolationType(1) === KeyframeInterpolationType.HOLD &&
        titleSource.keyInInterpolationType(2) === KeyframeInterpolationType.HOLD,
      "Source Text keys are HOLD interpolation"
    );
    var titleParade = titleLayer.property(A.textGroup).property(A.parade);
    check(titleParade.numProperties === 1, "The title has exactly one animator");
    var titleAtom = titleParade.property(1);
    check(
      titleAtom.matchName === A.atom && titleAtom.name === "Typewriter",
      "The animator is an " + A.atom + " named Typewriter"
    );
    var titleProps = titleAtom.property(A.propsGroup);
    check(
      titleProps.numProperties === A.propsChildren,
      "The title animator properties group still enumerates " +
        A.propsChildren +
        " children (got " +
        titleProps.numProperties +
        ")"
    );
    check(
      propActive(titleProps, A.props.opacity) &&
        near(titleProps.property(A.props.opacity).value, 0) &&
        propActive(titleProps, A.props.position) &&
        tripleNear(titleProps.property(A.props.position).value, 0, -40, 0),
      "Animator Opacity 0 and Position [0,-40,0] read back on the specific properties (opacity got " +
        encode(titleProps.property(A.props.opacity).value) +
        " added " +
        String(titleProps.property(A.props.opacity).canSetExpression) +
        ", position got " +
        tripleValue(titleProps.property(A.props.position).value) +
        " added " +
        String(titleProps.property(A.props.position).canSetExpression) +
        ")"
    );
    var titleSel = titleAtom.property(A.selectors).property(1);
    var titleAdvanced = titleSel.property(A.advanced);
    check(
      titleAdvanced.property(A.type).value === A.basedOnByName.characters &&
        titleAdvanced.property(A.units).value === A.unitsByName.percentage,
      "Selector Based On reads back characters (Type2 " +
        A.basedOnByName.characters +
        ") with Units percentage (" +
        A.unitsByName.percentage +
        ")"
    );
    check(
      titleAdvanced.property(A.shape).value === A.shapesByName.rampUp,
      "The selector patch set Shape rampUp (" + A.shapesByName.rampUp + ")"
    );
    var endProp2 = titleSel.property(A.end),
      startProp2 = titleSel.property(A.start),
      offsetProp2 = titleSel.property(A.offset);
    check(
      near(endProp2.value, 80) && near(startProp2.value, 0),
      "The selector patch set End 80, Start stayed 0"
    );
    check(
      offsetProp2.numKeys === 2 &&
        near(offsetProp2.keyValue(1), 100) &&
        near(offsetProp2.keyValue(2), 0) &&
        near(offsetProp2.keyTime(2), 24 / 30),
      "Selector Offset keyed 100 -> 0 with the last key at frame 24"
    );
    var typedInspection = call("inspectLayers", { compId: comp.id, layerIds: [titleLayer.id] });
    var inspectParts = [
        '"textAnimators":{"complete":true',
        '"name":"Typewriter"',
        '"basedOn":"characters"',
        '"units":"percentage"',
        '"shape":"rampUp"',
        '"value":80',
        '"keyed":true',
        '"keys":2'
      ],
      inspectReport = "",
      partIdx;
    for (partIdx = 0; partIdx < inspectParts.length; partIdx += 1)
      inspectReport +=
        (typedInspection.indexOf(inspectParts[partIdx]) >= 0 ? "+" : "-") +
        inspectParts[partIdx] +
        " ";
    var titleFragment = inspectionFragment(typedInspection);
    check(
      titleFragment.indexOf('"scale":{') < 0 && titleFragment.indexOf('"opacity":{') >= 0,
      "Inspection lists only the added animator properties (opacity, position): " + titleFragment
    );
    check(
      inspectReport.indexOf("-") < 0,
      "Inspection reports the animator name, enums, patched end and keyed offset [" +
        inspectReport +
        "]: " +
        inspectionFragment(typedInspection)
    );

    stage = "3 word reveal fixture";
    // 3. The compiled word-reveal fixture: box text with the style extensions,
    // a setTextStyle patch, a words animator and a characterRange patch, then
    // a removed animator.
    var wordBatch = fixtures[1].batch;
    for (i = 0; i < wordBatch.operations.length; i += 1)
      if (wordBatch.operations[i].op === "createText")
        wordBatch.operations[i].style.font = installed;
    var worded = apply(comp, wordBatch);
    require(ok(worded), "Compiled word reveal fixture applied: " + errorOf(worded));
    var boxLayer = layerById(createdId(worded, "box"));
    require(boxLayer, "Box text layer exists");
    var boxSource = sourceOf(boxLayer),
      boxText = boxSource.value;
    check(boxText.boxText === true, "The box fixture layer is paragraph text (boxText true)");
    check(near(boxText.leading, 100), "leading reads back 100 (got " + boxText.leading + ")");
    // Doc-level character fields reflect the FIRST character (AE 26.5.4), and
    // the range patch covers characters 0-3: read doc-wide fields past it.
    var tail = boxText.characterRange(5, 6);
    check(tail.allCaps === true, "allCaps reads back true (past the range patch)");
    check(tail.smallCaps === false, "doc-level smallCaps stays false (past the range patch)");
    check(near(boxText.baselineShift, 4), "baselineShift reads back 4");
    check(boxText.applyStroke === true, "applyStroke reads back true (explicit patch)");
    check(
      tripleNear(boxText.strokeColor, 32 / 255, 32 / 255, 32 / 255),
      "strokeColor reads back #202020 (got " + tripleValue(boxText.strokeColor) + ")"
    );
    check(near(boxText.strokeWidth, 3), "strokeWidth reads back 3");
    check(boxText.strokeOverFill === true, "strokeOverFill patched to true");
    check(
      tripleNear(tail.fillColor, 1, 224 / 255, 102 / 255),
      "fillColor reads back #FFE066 past the range patch (got " + tripleValue(tail.fillColor) + ")"
    );
    check(
      typeof boxText.characterRange === "function",
      "characterRange is available for the range readback"
    );
    // Native characterRange(start, end): 0-based start, exclusive end.
    var range = boxText.characterRange(0, 4);
    check(
      !!range && tripleNear(range.fillColor, 1, 90 / 255, 54 / 255) && range.smallCaps === true,
      "characterRange(0, 4) carries the patched fill #FF5A36 and smallCaps (fill got " +
        (range ? tripleValue(range.fillColor) : "?") +
        ")"
    );
    var outsideRange = boxText.characterRange(5, 6);
    check(
      !!outsideRange &&
        outsideRange.smallCaps === false &&
        tripleNear(outsideRange.fillColor, 1, 224 / 255, 102 / 255),
      "characterRange(5, 6) outside the patch keeps the doc fill and smallCaps false"
    );
    var wordParade = boxLayer.property(A.textGroup).property(A.parade);
    check(
      wordParade.numProperties === 1,
      "The removed ghost animator is gone (1 animator left, got " + wordParade.numProperties + ")"
    );
    var wordAtom = wordParade.property(1);
    check(wordAtom.name === "Word reveal", "The remaining animator is named Word reveal");
    var wordProps = wordAtom.property(A.propsGroup);
    check(
      propActive(wordProps, A.props.opacity) &&
        near(wordProps.property(A.props.opacity).value, 0) &&
        propActive(wordProps, A.props.scale) &&
        tripleNear(wordProps.property(A.props.scale).value, 100, 100, 100) &&
        propActive(wordProps, A.props.fillColor) &&
        tripleNear(wordProps.property(A.props.fillColor).value, 51 / 255, 194 / 255, 1) &&
        propActive(wordProps, A.props.tracking) &&
        near(wordProps.property(A.props.tracking).value, 20),
      "Animator opacity/scale/fillColor/tracking read back on the specific properties (fill got " +
        tripleValue(wordProps.property(A.props.fillColor).value) +
        ")"
    );
    var wordSel = wordAtom.property(A.selectors).property(1),
      wordAdvanced = wordSel.property(A.advanced);
    check(
      wordAdvanced.property(A.type).value === A.basedOnByName.words &&
        wordAdvanced.property(A.units).value === A.unitsByName.percentage &&
        wordAdvanced.property(A.shape).value === A.shapesByName.rampDown,
      "Selector Based On words (Type2 " +
        A.basedOnByName.words +
        ") with Units percentage, Shape rampDown (" +
        A.shapesByName.rampDown +
        ")"
    );
    check(
      near(wordSel.property(A.start).value, 0) &&
        near(wordSel.property(A.end).value, 100) &&
        near(wordSel.property(A.offset).value, 0),
      "Selector Start/End/Offset read back 0/100/0"
    );
    var wordInspection = call("inspectLayers", { compId: comp.id, layerIds: [boxLayer.id] });
    check(
      wordInspection.indexOf('"name":"Word reveal"') >= 0 &&
        wordInspection.indexOf('"basedOn":"words"') >= 0 &&
        wordInspection.indexOf('"units":"percentage"') >= 0 &&
        wordInspection.indexOf('"shape":"rampDown"') >= 0 &&
        wordInspection.indexOf('"Ghost"') === -1,
      "Inspection reports the words animator (units percentage) and not the removed one: " +
        wordInspection.substr(0, 600)
    );

    stage = "3b expression selector";
    // 3b. First the native facts on their own, then the compiled fixture.
    check(
      app.project.expressionEngine === "javascript-1.0",
      "The project uses the JavaScript expression engine (" + app.project.expressionEngine + ")"
    );
    var exprParade = probe.property(A.textGroup).property(A.parade),
      exprSels,
      exprSel,
      exprType,
      exprAmount,
      enumIdx;
    app.beginUndoGroup("Motion MCP expression selector probe");
    try {
      exprParade.addProperty(A.atom);
      exprSels = probe.property(A.textGroup).property(A.parade).property(1).property(A.selectors);
      check(
        exprSels.canAddProperty(A.expressionSelector) === true,
        "canAddProperty(" + A.expressionSelector + ")"
      );
      exprSels.addProperty(A.expressionSelector);
      exprSels = probe.property(A.textGroup).property(A.parade).property(1).property(A.selectors);
      exprSel = exprSels.property(exprSels.numProperties);
      check(
        exprSels.numProperties === 1 && exprSel.matchName === A.expressionSelector,
        "The Expression selector is the only selector (" + exprSel.matchName + ")"
      );
      dumpChildren(exprSel, "expression selector");
      exprType = exprSel.property(A.type);
      exprAmount = exprSel.property(A.expressionAmount);
      check(!!exprType, "Based On resolves directly on the selector at " + A.type);
      check(
        !!exprAmount && exprAmount.canSetExpression === true,
        "Amount resolves at " + A.expressionAmount + " and takes an expression"
      );
      if (exprType) {
        note(
          "Based On default " +
            exprType.value +
            ", range " +
            (exprType.hasMin ? exprType.minValue : "?") +
            "-" +
            (exprType.hasMax ? exprType.maxValue : "?")
        );
        for (enumIdx = 1; enumIdx <= 4; enumIdx += 1) {
          exprType.setValue(enumIdx);
          check(exprType.value === enumIdx, "Based On takes the enum number " + enumIdx);
        }
      }
      if (exprAmount) {
        note(
          "Amount default value " +
            encode(exprAmount.value) +
            ", expression " +
            encode(exprAmount.expression) +
            ", enabled " +
            exprAmount.expressionEnabled
        );
        exprAmount.expression = "selectorValue * textIndex / textTotal";
        note(
          "Amount with textIndex/textTotal/selectorValue reads " +
            encode(exprAmount.valueAtTime(0, false)) +
            ", error " +
            encode(exprAmount.expressionError)
        );
        check(
          exprAmount.expressionError === "",
          "textIndex, textTotal and selectorValue evaluate on Amount without an error"
        );
      }
    } catch (exprError) {
      check(false, "Expression selector probe threw: " + errorText(exprError));
    } finally {
      app.endUndoGroup();
    }
    exprParade = probe.property(A.textGroup).property(A.parade);
    if (exprParade.numProperties > 0) exprParade.property(1).remove();

    var waveBatch = fixtures[2].batch;
    for (i = 0; i < waveBatch.operations.length; i += 1)
      if (waveBatch.operations[i].op === "createText")
        waveBatch.operations[i].style.font = installed;
    var waved = apply(comp, waveBatch);
    check(ok(waved), "Compiled expression selector fixture applied: " + errorOf(waved));
    if (ok(waved)) {
      var waveLayer = layerById(createdId(waved, "wave"));
      require(waveLayer, "Expression wave layer exists");
      var waveParade = waveLayer.property(A.textGroup).property(A.parade);
      check(waveParade.numProperties === 2, "The wave layer has two animators");
      var timedSels = waveParade.property(1).property(A.selectors),
        timedAmount = timedSels.property(1).property(A.expressionAmount);
      check(
        timedSels.numProperties === 1 && timedSels.property(1).matchName === A.expressionSelector,
        "The animator has one Expression selector and no range selector"
      );
      check(
        timedSels.property(1).property(A.type).value === A.basedOnByName.characters &&
          waveParade.property(2).property(A.selectors).property(1).property(A.type).value ===
            A.basedOnByName.words,
        "Based On reads back characters by default and words when asked"
      );
      // AE evaluates Amount per unit while drawing: a script always reads the
      // value under the expression (100), so its effect is measured below.
      check(
        timedAmount.expression === "time * 50" &&
          timedAmount.expressionEnabled &&
          timedAmount.expressionError === "",
        "Amount holds its expression without an error: " + timedAmount.expressionError
      );
      // Only the first word moves up 200 px, so the text's own box grows when
      // the per-word selector is on.
      var perWord = waveParade.property(2),
        rectOn = waveLayer.sourceRectAtTime(0, false),
        rectOff;
      perWord.enabled = false;
      rectOff = waveLayer.sourceRectAtTime(0, false);
      perWord.enabled = true;
      check(
        near(rectOn.height - rectOff.height, 200),
        "Only the first word moves up 200 px: text height " +
          rectOff.height +
          " off, " +
          rectOn.height +
          " on"
      );
      var waveInspection = inspectionFragment(
        call("inspectLayers", { compId: comp.id, layerIds: [waveLayer.id] })
      );
      check(
        waveInspection.indexOf('"expressionText":"time * 50"') >= 0,
        "Inspection reports the Amount expression: " + waveInspection
      );
      refusal(
        comp,
        [
          {
            op: "setTextAnimatorSelector",
            layer: { id: waveLayer.id },
            animator: { index: 1 },
            selector: 1,
            patch: { basedOn: "words" }
          }
        ],
        "UNSUPPORTED",
        "Range patch on an Expression selector",
        revision(comp)
      );
      var badWave = handwritten(comp, [
        {
          op: "addTextAnimator",
          layer: { id: waveLayer.id },
          ref: null,
          name: "Broken",
          properties: { opacity: 0 },
          selector: { expression: "nope(", basedOn: "characters" }
        }
      ]);
      check(
        code(badWave) === "INVALID_VALUE",
        "A bad selector expression fails: " + errorOf(badWave)
      );
      waveParade = waveLayer.property(A.textGroup).property(A.parade);
      check(
        waveParade.numProperties === 2,
        "The failed animator is gone again (" + waveParade.numProperties + " left)"
      );
      var unwaved = handwritten(comp, [
        { op: "removeTextAnimator", layer: { id: waveLayer.id }, animator: { index: 1 } }
      ]);
      waveParade = waveLayer.property(A.textGroup).property(A.parade);
      check(
        ok(unwaved) && waveParade.numProperties === 1 && waveParade.property(1).name === "Per word",
        "removeTextAnimator removes the expression animator: " + errorOf(unwaved)
      );
    }

    stage = "4 refusals";
    // 4. Refusals: every one before mutation, with the native state unchanged.
    var shapeLayer = comp.layers.addShape();
    shapeLayer.comment = owner;
    layers[layers.length] = shapeLayer;
    shapeLayer.selected = false;
    var before = revision(comp),
      titleAnimatorCount = titleParade.numProperties,
      titleKeyCount = titleSource.numKeys,
      boxAnimatorCount = wordParade.numProperties,
      boxLeading = boxText.leading;
    refusal(
      comp,
      [
        {
          op: "addTextAnimator",
          layer: { id: shapeLayer.id },
          ref: null,
          name: null,
          properties: { opacity: 0 },
          selector: null
        }
      ],
      "UNSUPPORTED",
      "Animator on a shape layer",
      before
    );
    refusal(
      comp,
      [
        {
          op: "addTextAnimator",
          layer: { id: titleLayer.id },
          ref: "dup",
          name: null,
          properties: { opacity: 0 },
          selector: null
        },
        {
          op: "addTextAnimator",
          layer: { id: titleLayer.id },
          ref: "dup",
          name: null,
          properties: { opacity: 50 },
          selector: null
        }
      ],
      "VALIDATION_FAILED",
      "Duplicate animator ref",
      before
    );
    refusal(
      comp,
      [
        {
          op: "addTextAnimator",
          layer: { id: titleLayer.id },
          ref: "temp",
          name: null,
          properties: { opacity: 0 },
          selector: null
        },
        { op: "removeTextAnimator", layer: { id: titleLayer.id }, animator: { ref: "temp" } },
        { op: "removeTextAnimator", layer: { id: titleLayer.id }, animator: { ref: "temp" } }
      ],
      "PROPERTY_NOT_FOUND",
      "Remove an animator twice",
      before
    );
    refusal(
      comp,
      [
        {
          op: "setTextAnimatorSelector",
          layer: { id: titleLayer.id },
          animator: { index: 1 },
          selector: 2,
          patch: { start: 10 }
        }
      ],
      "PROPERTY_NOT_FOUND",
      "Selector index past the selector count",
      before
    );
    refusal(
      comp,
      [
        {
          op: "setTextAnimatorSelector",
          layer: { id: titleLayer.id },
          animator: { index: 1 },
          selector: 1,
          patch: { offset: 0 }
        }
      ],
      "INVALID_VALUE",
      "Static write over the keyed selector offset",
      before
    );
    refusal(
      comp,
      [
        {
          op: "setTextKeys",
          layer: { id: boxLayer.id },
          keys: [
            { frame: 9, text: "b" },
            { frame: 2, text: "a" }
          ]
        }
      ],
      "INVALID_VALUE",
      "Descending Source Text keys",
      before
    );
    refusal(
      comp,
      [{ op: "setText", layer: { id: titleLayer.id }, text: "X" }],
      "INVALID_VALUE",
      "Static setText over keyed Source Text",
      before
    );
    refusal(
      comp,
      [
        {
          op: "setTextRangeStyle",
          layer: { id: titleLayer.id },
          start: 1,
          length: 1,
          style: { fill: [1, 1, 1] }
        }
      ],
      "INVALID_VALUE",
      "Range style over keyed Source Text",
      before
    );
    refusal(
      comp,
      [
        {
          op: "setTextRangeStyle",
          layer: { id: boxLayer.id },
          start: 1,
          length: 50,
          style: { fill: [1, 1, 1] }
        }
      ],
      "INVALID_VALUE",
      "Range style past the end of the text",
      before
    );
    refusal(
      comp,
      [
        {
          op: "addTextAnimator",
          layer: { id: titleLayer.id },
          ref: null,
          name: null,
          properties: { skew: 5 },
          selector: null
        }
      ],
      "INVALID_VALUE",
      "Unknown animator property",
      before
    );
    refusal(
      comp,
      [
        {
          op: "createText",
          ref: "badbox",
          text: "X",
          style: { font: installed, size: 60, fill: [1, 1, 1] },
          position: [100, 100],
          box: { width: 0, height: 10 }
        }
      ],
      "INVALID_VALUE",
      "Zero-width box text",
      before
    );
    check(
      titleParade.numProperties === titleAnimatorCount &&
        titleSource.numKeys === titleKeyCount &&
        wordParade.numProperties === boxAnimatorCount &&
        near(boxText.leading, boxLeading),
      "Refusals left animator counts, Source Text keys and doc leading unchanged"
    );

    stage = "5 selection";
    // 5. Selection restored to nothing selected by the harness layers.
    var selectedCount = 0,
      selIdx;
    for (selIdx = 1; selIdx <= comp.selectedLayers.length; selIdx += 1)
      if (comp.selectedLayers[selIdx - 1].comment === owner) selectedCount += 1;
    check(selectedCount === 0, "No harness layer stayed selected");
  } catch (error) {
    failed += 1;
    lines[lines.length] = "Uncaught in stage " + stage + ": " + errorText(error);
  } finally {
    try {
      app.beginUndoGroup("Motion MCP text animator cleanup");
      try {
        cleanupLayers();
        cleanupScratch();
      } finally {
        app.endUndoGroup();
      }
    } catch (cleanError) {
      failed += 1;
      lines[lines.length] = "Cleanup failed: " + errorText(cleanError);
    } finally {
      $.global.AEMotionAgent = priorHost;
    }
  }
  if (typeof originalIds === "string") {
    check(ids() === originalIds, "Original project inventory preserved");
    for (i = 1; i <= app.project.numItems; i += 1) {
      var after = app.project.item(i);
      check(
        original["$" + after.id] === after.comment,
        "Original project item comment preserved " + after.id + " " + after.name
      );
    }
  }
  var evidence = new File(
    new File($.fileName).parent.fullName + "/text-animators-native-readback.txt"
  );
  evidence.encoding = "UTF-8";
  if (evidence.open("w")) {
    evidence.write(observed.concat(lines).join("\n") + "\n");
    evidence.close();
  }
  runner.report(failed === 0, passed + " passed, " + failed + " failed; AE " + app.version, lines);
})();
