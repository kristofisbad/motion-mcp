// Trusted Node-compiled setCompSettings DATA plus fixed handwritten batches; no AI code.
// Stage 17 item 3 (D24): size, pixelAspect, frameRate, durationFrames, background,
// workArea, motionBlur, shutterAngle, shutterPhase on the plan's target comp,
// with native readback, every refusal and nothing-changed-on-refusal.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @COMP_SETTINGS_PLANS@ */ [],
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 compSettings=" + nonce,
    scratch = [],
    sources = [],
    folders = [],
    observed = [],
    original = {},
    originalIds,
    originalQueue,
    passed = 0,
    failed = 0,
    lines = [],
    comp,
    before,
    raw,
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
      if (Object.prototype.hasOwnProperty.call(value, name))
        values[values.length] = encode(name) + ":" + encode(value[name]);
    return "{" + values.join(",") + "}";
  }
  function call(method, params) {
    return $.global.AEMotionAgent.execute(
      encode({
        schemaVersion: 1,
        requestId: "comp_settings_native",
        method: method,
        params: params
      })
    );
  }
  function revision(targetComp) {
    var out = call("inspectComp", { compId: targetComp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(out);
    require(out.indexOf('"status":"ok"') >= 0 && match, "Native inspect failed: " + out);
    return match[1];
  }
  function apply(targetComp, batch) {
    batch.compId = targetComp.id;
    batch.expectRevision = revision(targetComp);
    return call("applyBatch", { batch: batch });
  }
  function handwritten(targetComp, operations) {
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "comp_settings_existing",
        summary: "Existing-ID setCompSettings check",
        compId: targetComp.id,
        expectRevision: revision(targetComp),
        operations: operations
      }
    });
  }
  function ok(out) {
    return out.indexOf('"status":"ok"') >= 0;
  }
  function numbers(out, field) {
    var match = new RegExp('"' + field + '":\\{([^}]*)\\}').exec(out),
      result = {},
      pattern = /"([A-Za-z][A-Za-z0-9_-]*)":([0-9]+)/g,
      found;
    require(match, "Missing " + field + ": " + out);
    while ((found = pattern.exec(match[1])) !== null) result[found[1]] = Number(found[2]);
    return result;
  }
  function folderIds(out) {
    var match = /"createdFolderIds":\[([0-9,]*)\]/.exec(out),
      parts,
      result = [],
      idx;
    require(match, "Missing created folder IDs: " + out);
    parts = match[1].length > 0 ? match[1].split(",") : [];
    for (idx = 0; idx < parts.length; idx += 1) result[result.length] = Number(parts[idx]);
    return result;
  }
  function item(id) {
    var idx;
    for (idx = 1; idx <= app.project.numItems; idx += 1)
      if (app.project.item(idx).id === id) return app.project.item(idx);
    return null;
  }
  function writeFixture(run) {
    app.beginUndoGroup("Motion MCP compSettings fixture");
    try {
      return run();
    } finally {
      app.endUndoGroup();
    }
  }
  function refused(operations, code, label) {
    var out;
    before = revision(comp);
    out = handwritten(comp, operations);
    check(
      out.indexOf('"code":"' + code + '"') >= 0 &&
        out.indexOf('"partialChanges":false') >= 0 &&
        revision(comp) === before,
      label + " refused before mutation: " + out.substr(0, 300)
    );
  }
  function settings(patch, label, verify) {
    var out = handwritten(comp, [{ op: "setCompSettings", patch: patch }]);
    check(ok(out), label + " applied: " + out.substr(0, 300));
    if (ok(out)) verify(out);
  }
  function errorText(err) {
    if (!err) return "unknown";
    if (typeof err.description === "string" && err.description.length > 0) return err.description;
    if (typeof err.message === "string" && err.message.length > 0) return err.message;
    return String(err);
  }
  function inspectHas(field, value) {
    var out = call("inspectComp", { compId: comp.id });
    return out.indexOf('"' + field + '":' + value) >= 0;
  }
  try {
    require(runner &&
      runner.unattended &&
      app.project &&
      /^2[67]\./.test(app.version), "Guarded existing AE 2026 or 2027 required");
    require(fixtures.length === 2, "Generate the trusted compSettings fixtures first");
    require(app.project.numItems <= 10000, "Bounded harness inventory");
    originalIds = ids();
    originalQueue = app.project.renderQueue.numItems;
    for (i = 1; i <= app.project.numItems; i += 1) {
      var entry = app.project.item(i);
      original["$" + entry.id] = { comment: entry.comment, parentId: entry.parentFolder.id };
    }
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    writeFixture(function () {
      comp = app.project.items.addComp("Motion MCP compSettings " + nonce, 1920, 1080, 1, 2, 30);
      comp.comment = owner;
      scratch[scratch.length] = comp;
    });
    require(comp instanceof CompItem, "Scratch comp created");

    // 1. Compiled mixed fixture: solid + setCompSettings (no timing change) + rename.
    raw = apply(comp, fixtures[0].batch);
    require(ok(raw), "Compiled compSettings mixed fixture applied: " + raw.substr(0, 400));
    // createSolid makes owned solid footage (and maybe a Solids folder): track them for cleanup.
    var sourceRefs = numbers(raw, "createdSourceRefs"),
      newFolders = folderIds(raw),
      key;
    for (key in sourceRefs)
      if (Object.prototype.hasOwnProperty.call(sourceRefs, key)) {
        require(!original["$" + sourceRefs[key]], "Generated source is new");
        sources[sources.length] = item(sourceRefs[key]);
      }
    for (i = 0; i < newFolders.length; i += 1) {
      require(!original["$" + newFolders[i]], "Generated folder is new");
      folders[folders.length] = item(newFolders[i]);
    }
    check(
      comp.bgColor[0] > 0.05 && comp.bgColor[0] < 0.08 && comp.bgColor[2] > 0.11,
      "Mixed fixture set the background natively"
    );
    check(
      comp.motionBlur === true &&
        Math.abs(comp.shutterAngle - 270) < 0.001 &&
        Math.abs(comp.shutterPhase - -45) < 0.001,
      "Mixed fixture set motionBlur/shutter natively"
    );
    check(
      Math.round(comp.workAreaStart * comp.frameRate) === 6 &&
        Math.round((comp.workAreaStart + comp.workAreaDuration) * comp.frameRate) === 48,
      "Mixed fixture set the work area natively"
    );
    check(
      inspectHas("background", '"#101820"') &&
        inspectHas("motionBlur", "true") &&
        inspectHas("shutterAngle", "270") &&
        inspectHas("shutterPhase", "-45") &&
        call("inspectComp", { compId: comp.id }).indexOf(
          '"workArea":{"startFrame":6,"endFrame":48}'
        ) >= 0,
      "Inspection reports background, workArea, motionBlur, shutterAngle, shutterPhase"
    );

    // 2. Compiled timing fixture: frameRate + durationFrames + size, alone in the plan.
    raw = apply(comp, fixtures[1].batch);
    require(ok(raw), "Compiled compSettings timing fixture applied: " + raw.substr(0, 400));
    check(
      Math.abs(comp.frameRate - 24) < 0.000001 &&
        Math.round(comp.duration * comp.frameRate) === 48 &&
        comp.width === 1280 &&
        comp.height === 720,
      "Timing fixture set frameRate 24, 48 frames, 1280x720 natively"
    );

    // 3. Every remaining field round-trips alone.
    settings({ size: [640, 480] }, "size", function () {
      check(comp.width === 640 && comp.height === 480, "size 640x480 native readback");
    });
    settings({ pixelAspect: 2 }, "pixelAspect", function () {
      check(Math.abs(comp.pixelAspect - 2) < 0.000001, "PAR 2 native readback");
    });
    settings({ frameRate: 60 }, "frameRate alone", function () {
      check(
        Math.abs(comp.frameRate - 60) < 0.000001 &&
          Math.abs(comp.frameDuration - 1 / 60) < 0.000001,
        "frameRate 60 updates frameDuration"
      );
    });
    settings({ durationFrames: 90 }, "durationFrames alone", function () {
      check(
        Math.round(comp.duration * comp.frameRate) === 90,
        "durationFrames 90 exact frame count at 60 fps"
      );
    });
    settings({ background: [1, 0.5, 0.25] }, "background", function () {
      check(
        Math.abs(comp.bgColor[0] - 1) < 0.004 &&
          Math.abs(comp.bgColor[1] - 0.5) < 0.004 &&
          Math.abs(comp.bgColor[2] - 0.25) < 0.004 &&
          inspectHas("background", '"#FF8040"'),
        "background #FF8040 native + inspection readback"
      );
    });
    settings({ workArea: { startFrame: 10, endFrame: 80 } }, "workArea", function () {
      check(
        Math.round(comp.workAreaStart * comp.frameRate) === 10 &&
          Math.round((comp.workAreaStart + comp.workAreaDuration) * comp.frameRate) === 80,
        "workArea 10..80 native readback at the post-patch fps"
      );
    });
    settings({ motionBlur: false }, "motionBlur false", function () {
      check(
        comp.motionBlur === false && inspectHas("motionBlur", "false"),
        "motionBlur false readback"
      );
    });
    settings({ shutterAngle: 0 }, "shutterAngle 0", function () {
      check(comp.shutterAngle === 0, "shutterAngle 0 readback");
    });
    settings({ shutterAngle: 720 }, "shutterAngle 720", function () {
      check(comp.shutterAngle === 720, "shutterAngle 720 readback");
    });
    settings({ shutterPhase: -360 }, "shutterPhase -360", function () {
      check(comp.shutterPhase === -360, "shutterPhase -360 readback");
    });
    settings({ shutterPhase: 360 }, "shutterPhase 360", function () {
      check(comp.shutterPhase === 360, "shutterPhase 360 readback");
    });
    // A mixed patch without timing changes may share the batch with layer ops.
    raw = handwritten(comp, [
      {
        op: "createSolid",
        ref: "plate",
        name: "CS plate",
        size: [100, 100],
        fill: [0.2, 0.4, 0.6],
        position: [320, 240]
      },
      { op: "setCompSettings", patch: { size: [800, 600], motionBlur: true } },
      { op: "rename", layer: { ref: "plate" }, name: "CS renamed" }
    ]);
    check(
      ok(raw) && comp.width === 800 && comp.height === 600 && comp.motionBlur === true,
      "Non-timing setCompSettings mixes with layer ops: " + raw.substr(0, 300)
    );
    // This batch's createSolid also makes owned solid footage: track it for cleanup.
    if (ok(raw)) {
      var csSources = numbers(raw, "createdSourceRefs"),
        csFolders = folderIds(raw),
        csKey;
      for (csKey in csSources)
        if (Object.prototype.hasOwnProperty.call(csSources, csKey))
          sources[sources.length] = item(csSources[csKey]);
      for (i = 0; i < csFolders.length; i += 1) folders[folders.length] = item(csFolders[i]);
    }

    // 4. Structural refusals: at most one per batch, timing change must be alone.
    refused(
      [
        { op: "setCompSettings", patch: { motionBlur: true } },
        { op: "setCompSettings", patch: { motionBlur: false } }
      ],
      "VALIDATION_FAILED",
      "Two setCompSettings in one batch"
    );
    refused(
      [
        { op: "setCompSettings", patch: { frameRate: 25 } },
        { op: "rename", layer: { id: comp.layer(1).id }, name: "No" }
      ],
      "VALIDATION_FAILED",
      "frameRate patch with another op"
    );
    refused(
      [
        { op: "rename", layer: { id: comp.layer(1).id }, name: "No" },
        { op: "setCompSettings", patch: { durationFrames: 30 } }
      ],
      "VALIDATION_FAILED",
      "durationFrames patch with another op"
    );
    // Project-scoped batches refuse setCompSettings.
    before = revision(comp);
    raw = call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "comp_settings_project",
        summary: "Project-scoped setCompSettings",
        compId: null,
        expectRevision: revision(comp),
        operations: [{ op: "setCompSettings", patch: { motionBlur: true } }]
      }
    });
    check(
      raw.indexOf('"code":"VALIDATION_FAILED"') >= 0 && revision(comp) === before,
      "Project batch refuses setCompSettings before mutation: " + raw.substr(0, 300)
    );

    // 5. Value refusals: bounds and cross-field rules, all before any write.
    refused([{ op: "setCompSettings", patch: {} }], "INVALID_VALUE", "Empty patch");
    refused(
      [{ op: "setCompSettings", patch: { size: [3, 100] } }],
      "INVALID_VALUE",
      "size below 4"
    );
    refused(
      [{ op: "setCompSettings", patch: { size: [31000, 100] } }],
      "INVALID_VALUE",
      "size above 30000"
    );
    refused(
      [{ op: "setCompSettings", patch: { size: [100.5, 100] } }],
      "INVALID_VALUE",
      "non-integer size"
    );
    refused(
      [{ op: "setCompSettings", patch: { pixelAspect: 0.005 } }],
      "INVALID_VALUE",
      "pixelAspect below 0.01"
    );
    refused(
      [{ op: "setCompSettings", patch: { pixelAspect: 101 } }],
      "INVALID_VALUE",
      "pixelAspect above 100"
    );
    refused(
      [{ op: "setCompSettings", patch: { frameRate: 0.5 } }],
      "INVALID_VALUE",
      "frameRate below 1"
    );
    refused(
      [{ op: "setCompSettings", patch: { frameRate: 1000 } }],
      "INVALID_VALUE",
      "frameRate above 999"
    );
    refused(
      [{ op: "setCompSettings", patch: { durationFrames: 0 } }],
      "INVALID_VALUE",
      "durationFrames 0"
    );
    refused(
      [{ op: "setCompSettings", patch: { durationFrames: 648001 } }],
      "LIMIT_EXCEEDED",
      "duration beyond 10800 s at 60 fps"
    );
    refused(
      [{ op: "setCompSettings", patch: { background: [1.5, 0, 0] } }],
      "INVALID_VALUE",
      "background channel above 1"
    );
    refused(
      [
        {
          op: "setCompSettings",
          patch: { workArea: { startFrame: 10, endFrame: 10 } }
        }
      ],
      "INVALID_VALUE",
      "workArea endFrame == startFrame"
    );
    refused(
      [
        {
          op: "setCompSettings",
          patch: { workArea: { startFrame: -1, endFrame: 5 } }
        }
      ],
      "INVALID_VALUE",
      "workArea startFrame negative"
    );
    refused(
      [
        {
          op: "setCompSettings",
          patch: { workArea: { startFrame: 0, endFrame: 91 }, durationFrames: 90 }
        }
      ],
      "INVALID_VALUE",
      "workArea endFrame beyond the patched durationFrames"
    );
    refused(
      [{ op: "setCompSettings", patch: { workArea: { startFrame: 0, endFrame: 1000 } } }],
      "INVALID_VALUE",
      "workArea endFrame beyond the inspected duration"
    );
    refused(
      [{ op: "setCompSettings", patch: { motionBlur: 1 } }],
      "INVALID_VALUE",
      "motionBlur non-boolean"
    );
    refused(
      [{ op: "setCompSettings", patch: { shutterAngle: -1 } }],
      "INVALID_VALUE",
      "shutterAngle below 0"
    );
    refused(
      [{ op: "setCompSettings", patch: { shutterAngle: 721 } }],
      "INVALID_VALUE",
      "shutterAngle above 720"
    );
    refused(
      [{ op: "setCompSettings", patch: { shutterPhase: -361 } }],
      "INVALID_VALUE",
      "shutterPhase below -360"
    );
    refused(
      [{ op: "setCompSettings", patch: { shutterPhase: 361 } }],
      "INVALID_VALUE",
      "shutterPhase above 360"
    );
    refused(
      [{ op: "setCompSettings", patch: { unknownField: 1 } }],
      "INVALID_VALUE",
      "unknown patch field"
    );

    // 6. Fractional rates and ratios AE reads back rounded (AE 26.5 measured:
    // 29.97 reads back 29.9700012207031, PAR 0.9091 reads back 10/11). The
    // readback check must use the createBatchComp tolerances, not an exact
    // compare; a real change (PAR 1.1 -> 1.09401709401709) must still fail.
    settings({ frameRate: 29.97 }, "frameRate 29.97 alone", function () {
      check(
        Math.abs(comp.frameRate - 29.97) < 0.001,
        "frameRate 29.97 accepted within the readback tolerance (AE reads back 29.9700012207031)"
      );
    });
    settings(
      { frameRate: 23.976, durationFrames: 90 },
      "frameRate 23.976 + 90 frames",
      function () {
        check(
          Math.abs(comp.frameRate - 23.976) < 0.001 &&
            Math.round(comp.duration * comp.frameRate) === 90,
          "frameRate 23.976 with durationFrames keeps the exact frame count"
        );
      }
    );
    settings({ frameRate: 59.94 }, "frameRate 59.94 alone", function () {
      check(
        Math.abs(comp.frameRate - 59.94) < 0.001,
        "frameRate 59.94 accepted within the readback tolerance"
      );
    });
    settings(
      { frameRate: 59.94, durationFrames: 120 },
      "frameRate 59.94 + 120 frames",
      function () {
        check(
          Math.abs(comp.frameRate - 59.94) < 0.001 &&
            Math.round(comp.duration * comp.frameRate) === 120,
          "frameRate 59.94 with durationFrames keeps the exact frame count"
        );
      }
    );
    settings({ pixelAspect: 0.9091 }, "pixelAspect 0.9091", function () {
      check(
        Math.abs(comp.pixelAspect - 0.9091) < 0.0001,
        "pixelAspect 0.9091 accepted (AE reads back 10/11)"
      );
    });
    settings({ pixelAspect: 1.3333 }, "pixelAspect 1.3333", function () {
      check(
        Math.abs(comp.pixelAspect - 1.3333) < 0.0001,
        "pixelAspect 1.3333 accepted (AE reads back 4/3)"
      );
    });
    // PAR 1.1 really changes in AE (reads back 1.09401709401709): the write
    // happens inside the undo group, so the batch reports a partial change.
    raw = handwritten(comp, [{ op: "setCompSettings", patch: { pixelAspect: 1.1 } }]);
    check(
      raw.indexOf('"status":"partial"') >= 0 &&
        raw.indexOf('"code":"INVALID_VALUE"') >= 0 &&
        raw.indexOf('"partialChanges":true') >= 0 &&
        raw.indexOf("pixel aspect") >= 0 &&
        Math.abs(comp.pixelAspect - 1.1) > 0.0001,
      "pixelAspect 1.1 still refused as a real change: " + raw.substr(0, 300)
    );
  } catch (error) {
    failed += 1;
    lines[lines.length] = errorText(error);
  } finally {
    try {
      writeFixture(function () {
        var idx, r;
        for (idx = scratch.length - 1; idx >= 0; idx -= 1) {
          require(scratch[idx].comment === owner &&
            scratch[idx].usedIn.length === 0, "Exact unused scratch comp required for cleanup");
          for (r = 1; r <= app.project.renderQueue.numItems; r += 1)
            require(app.project.renderQueue.item(r).comp.id !==
              scratch[idx].id, "Scratch comp is queued; retained");
          scratch[idx].remove();
        }
        for (idx = sources.length - 1; idx >= 0; idx -= 1) {
          require(sources[idx] &&
            sources[idx].usedIn.length === 0 &&
            /(^|\n)AEMotionAgent:v1 task=/.test(sources[idx].comment), "Unused owned source");
          sources[idx].remove();
        }
        for (idx = folders.length - 1; idx >= 0; idx -= 1) {
          require(folders[idx] && folders[idx].numItems === 0, "Empty generated folder");
          folders[idx].remove();
        }
      });
    } catch (cleanError) {
      failed += 1;
      lines[lines.length] = errorText(cleanError);
    }
    $.global.AEMotionAgent = priorHost;
  }
  if (typeof originalIds === "string") {
    check(
      ids() === originalIds && app.project.renderQueue.numItems === originalQueue,
      "Original project inventory/queue preserved"
    );
    for (i = 1; i <= app.project.numItems; i += 1) {
      var after = app.project.item(i),
        prior = original["$" + after.id];
      check(
        prior && after.comment === prior.comment && after.parentFolder.id === prior.parentId,
        "Original project item metadata preserved " +
          after.id +
          " " +
          after.typeName +
          " " +
          after.name +
          (after instanceof FootageItem
            ? " src=" + after.mainSource.toString() + " used=" + after.usedIn.length
            : "")
      );
    }
  }
  var evidence = new File(
    new File($.fileName).parent.fullName + "/comp-settings-native-readback.txt"
  );
  evidence.encoding = "UTF-8";
  if (evidence.open("w")) {
    evidence.write(observed.concat(lines).join("\n") + "\n");
    evidence.close();
  }
  runner.report(failed === 0, passed + " passed, " + failed + " failed; AE " + app.version, lines);
})();
