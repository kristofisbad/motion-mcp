// Node inserts trusted compiler DATA into this fixed ES3 harness. No AI code.
// One owner-ready session; scratch only, no empty/unsaved-project gate.
(function () {
  var runner = $.global.AE_SELFTEST,
    fixtures = /* @COMPILED_PLANS@ */ [],
    originalHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    owner = "AEMotionAgentTest:v1 stage2=" + nonce,
    scratch = [],
    passed = 0,
    failed = 0,
    lines = [],
    originalItems,
    originalQueue,
    i,
    j,
    entry,
    comp,
    batch,
    raw,
    refs,
    layer,
    op,
    property,
    time,
    keyIndex,
    incoming,
    outgoing;
  function require(condition, label) {
    if (!condition) throw new Error(label);
  }
  function check(condition, label) {
    if (condition) passed += 1;
    else {
      failed += 1;
      lines[lines.length] = label;
    }
  }
  function near(a, b) {
    return Math.abs(a - b) < 0.00001;
  }
  function same(value, expected) {
    var i;
    if (expected instanceof Array) {
      if (!(value instanceof Array) || value.length < expected.length) return false;
      for (i = 0; i < expected.length; i += 1) if (!near(value[i], expected[i])) return false;
      return true;
    }
    return near(value, expected);
  }
  function ids() {
    var result = [],
      i;
    for (i = 1; i <= app.project.numItems; i += 1) result[result.length] = app.project.item(i).id;
    return result.join(",");
  }
  function encode(value) {
    var result = [],
      i,
      key,
      text = "",
      code,
      hex;
    if (value === null) return "null";
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (typeof value === "string") {
      for (i = 0; i < value.length; i += 1) {
        code = value.charCodeAt(i);
        if (code < 32 || code > 126 || code === 34 || code === 92) {
          hex = code.toString(16);
          while (hex.length < 4) hex = "0" + hex;
          text += "\\u" + hex;
        } else text += value.charAt(i);
      }
      return '"' + text + '"';
    }
    if (value instanceof Array) {
      for (i = 0; i < value.length; i += 1) result[result.length] = encode(value[i]);
      return "[" + result.join(",") + "]";
    }
    for (key in value)
      if (Object.prototype.hasOwnProperty.call(value, key))
        result[result.length] = encode(key) + ":" + encode(value[key]);
    return "{" + result.join(",") + "}";
  }
  function call(method, params) {
    return $.global.AEMotionAgent.execute(
      encode({ schemaVersion: 1, requestId: "stage2_native", method: method, params: params })
    );
  }
  function revision(comp) {
    var raw = call("inspectComp", { compId: comp.id }),
      match = /"revision":"(r1-[A-Za-z0-9_-]+)"/.exec(raw);
    require(raw.indexOf('"status":"ok"') >= 0 && match, "Inspect/revision failed: " + raw);
    return match[1];
  }
  function createdRefs(raw) {
    var match = /"createdRefs":\{([^}]+)\}/.exec(raw),
      refs = {},
      pattern = /"([A-Za-z][A-Za-z0-9_-]*)":([0-9]+)/g,
      entry;
    require(match, "Missing created native refs: " + raw);
    while ((entry = pattern.exec(match[1])) !== null) refs[entry[1]] = Number(entry[2]);
    return refs;
  }
  function temporalState(property, time) {
    var index = property.nearestKeyIndex(time),
      incoming = property.keyInTemporalEase(index),
      outgoing = property.keyOutTemporalEase(index),
      result = [
        property.keyTime(index),
        property.keyValue(index),
        String(property.keyInInterpolationType(index)),
        String(property.keyOutInterpolationType(index)),
        property.keyTemporalAutoBezier(index),
        property.keyTemporalContinuous(index)
      ],
      i;
    for (i = 0; i < incoming.length; i += 1)
      result[result.length] = [incoming[i].speed, incoming[i].influence];
    for (i = 0; i < outgoing.length; i += 1)
      result[result.length] = [outgoing[i].speed, outgoing[i].influence];
    if (property.isSpatial) {
      result[result.length] = property.keySpatialAutoBezier(index);
      result[result.length] = property.keySpatialContinuous(index);
      result[result.length] = property.keyInSpatialTangent(index);
      result[result.length] = property.keyOutSpatialTangent(index);
    }
    return result;
  }
  function sameState(a, b) {
    var i;
    if (typeof a !== typeof b) return false;
    if (typeof a === "number") return near(a, b);
    if (typeof a !== "object") return a === b;
    if (a.length !== b.length) return false;
    for (i = 0; i < a.length; i += 1) if (!sameState(a[i], b[i])) return false;
    return true;
  }
  function target(refs, target, comp) {
    var id = target.id,
      layer;
    if (typeof id === "undefined") id = refs[target.ref];
    layer = app.project.layerByID(id);
    require(layer && layer.containingComp.id === comp.id, "Native created layer ID disappeared.");
    return layer;
  }
  function fixtureWrite(run) {
    app.beginUndoGroup("Motion MCP plan fixture");
    try {
      return run();
    } finally {
      app.endUndoGroup();
    }
  }
  function createComp(label) {
    return fixtureWrite(function () {
      var comp = app.project.items.addComp(
        "Motion MCP plan " + label + " " + nonce,
        1920,
        1080,
        1,
        2,
        30
      );
      scratch[scratch.length] = comp;
      comp.comment = owner;
      return comp;
    });
  }
  function apply(comp, batch) {
    // Bind only the target fence to the fresh isolated native comp. Operation
    // data are byte-for-byte compiler output; no JSX-side plan compilation.
    batch.compId = comp.id;
    batch.expectRevision = revision(comp);
    return call("applyBatch", { batch: batch });
  }
  function removeScratch(comp) {
    var i, item;
    require(comp.comment === owner &&
      comp.width === 1920 &&
      comp.height === 1080 &&
      near(comp.frameRate, 30) &&
      near(comp.duration, 2), "Scratch ownership/settings changed; retained.");
    for (i = 1; i <= app.project.renderQueue.numItems; i += 1)
      require(app.project.renderQueue.item(i).comp.id !==
        comp.id, "Scratch comp is queued; retained.");
    for (i = 1; i <= app.project.numItems; i += 1) {
      item = app.project.item(i);
      if (item instanceof CompItem && item.id !== comp.id)
        for (var j = 1; j <= item.numLayers; j += 1)
          require(!item.layer(j).source ||
            item.layer(j).source.id !== comp.id, "Scratch comp has external use; retained.");
    }
    comp.remove();
  }
  try {
    require(app.project &&
      /^2[67]\./.test(
        app.version
      ), "Exactly one existing AE 2026 or 2027 project API is required.");
    require(fixtures.length === 7, "Generate the seven trusted compiled fixtures first.");
    originalItems = ids();
    originalQueue = app.project.renderQueue.numItems;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    for (i = 0; i < fixtures.length; i += 1) {
      entry = fixtures[i];
      comp = createComp(entry.name);
      batch = entry.batch;
      raw = apply(comp, batch);
      require(raw.indexOf('"status":"ok"') >= 0, entry.name + " apply failed: " + raw);
      refs = createdRefs(raw);
      check(
        raw.indexOf('"completedOperations":' + batch.operations.length) >= 0,
        entry.name + " completion count"
      );
      if (entry.name === "textEdits") {
        layer = target(refs, { ref: "title" }, comp);
        property = layer.property("ADBE Text Properties").property("ADBE Text Document");
        check(
          property.numKeys === 0 && !property.expressionEnabled,
          "Static Source Text stays unkeyed and expression-free"
        );
        check(property.value.text === "WELCOME \u2713 \u65e5\u672c", "Unicode replacement text");
        check(
          near(property.value.fontSize, 96) &&
            property.value.font === batch.operations[0].style.font,
          "Patched exact font and size"
        );
        check(
          same(property.value.fillColor, [1, 128 / 255, 0]) &&
            property.value.applyFill &&
            !property.value.applyStroke,
          "Fill patch and unrequested stroke preserved"
        );
        check(layer.name === "Welcome title", "Explicit native rename");
        check(
          layer.comment.indexOf("AEMotionAgent:v1 task=" + batch.taskId) >= 0,
          "Text edits preserve ownership comment"
        );
        check(
          same(layer.property("ADBE Transform Group").property("ADBE Position").value, [960, 700]),
          "Text edits preserve position"
        );
        check(
          layer.index === 1 && comp.layer(2).id === refs.card && comp.numLayers === 2,
          "Final one-based order after creation and deletion"
        );
        check(!app.project.layerByID(refs.temporary), "Deleted temporary ID stays absent");
        check(comp.selectedLayers.length === 0, "Creation/order preserve original empty selection");
        continue;
      }
      for (j = 0; j < batch.operations.length; j += 1) {
        op = batch.operations[j];
        if (op.op === "createText" || op.op === "createShape") {
          layer = target(refs, { ref: op.ref }, comp);
          check(
            layer.comment.indexOf("AEMotionAgent:v1 task=" + batch.taskId) >= 0,
            entry.name + " ownership " + op.ref
          );
          check(layer.name === op.name, entry.name + " name " + op.ref);
          if (op.op === "createText") {
            property = layer.property("ADBE Text Properties").property("ADBE Text Document").value;
            check(
              property.text === op.text &&
                property.font === op.style.font &&
                near(property.fontSize, op.style.size),
              entry.name + " text/style"
            );
            check(same(property.fillColor, op.style.fill), entry.name + " text fill");
          }
        } else if (op.op === "setParent") {
          layer = target(refs, op.layer, comp);
          check(
            layer.parent && layer.parent.id === refs[op.parent.ref],
            entry.name + " native parent ID"
          );
          check(
            same(layer.property("ADBE Transform Group").property("ADBE Position").value, [60, 50]),
            entry.name + " local position preserved"
          );
        } else {
          layer = target(refs, op.layer, comp);
          property = layer.property(op.path[0]).property(op.path[1]);
          if (op.op === "setProperty")
            check(same(property.value, op.value), entry.name + " static " + op.path[1]);
          else if (op.op === "setKeyframes") {
            check(property.numKeys === op.keys.length, entry.name + " key count " + op.path[1]);
            for (var k = 0; k < op.keys.length; k += 1) {
              time = op.keys[k].frame * comp.frameDuration;
              keyIndex = property.nearestKeyIndex(time);
              check(
                near(property.keyTime(keyIndex), time) &&
                  same(property.keyValue(keyIndex), op.keys[k].value),
                entry.name + " frame/value " + op.keys[k].frame
              );
              incoming = KeyframeInterpolationType.LINEAR;
              outgoing = incoming;
              if (op.keys[k].interpolation === "hold") {
                incoming = KeyframeInterpolationType.HOLD;
                outgoing = incoming;
              }
              if (op.keys[k].interpolation === "bezier") {
                if (op.keys[k].inInterpolation === "bezier")
                  incoming = KeyframeInterpolationType.BEZIER;
                if (op.keys[k].outInterpolation === "bezier")
                  outgoing = KeyframeInterpolationType.BEZIER;
                check(
                  property.keyInTemporalEase(keyIndex).length === op.keys[k].incoming.length &&
                    property.keyOutTemporalEase(keyIndex).length === op.keys[k].outgoing.length,
                  entry.name + " temporal ease dimensions"
                );
                if (incoming === KeyframeInterpolationType.BEZIER)
                  for (var d = 0; d < op.keys[k].incoming.length; d += 1)
                    check(
                      near(
                        property.keyInTemporalEase(keyIndex)[d].influence,
                        op.keys[k].incoming[d].influence
                      ) &&
                        near(
                          property.keyInTemporalEase(keyIndex)[d].speed,
                          op.keys[k].incoming[d].speed
                        ),
                      entry.name +
                        " " +
                        op.path[1] +
                        " frame " +
                        op.keys[k].frame +
                        " incoming dimension " +
                        d +
                        " expected " +
                        op.keys[k].incoming[d].speed +
                        "/" +
                        op.keys[k].incoming[d].influence +
                        " got " +
                        property.keyInTemporalEase(keyIndex)[d].speed +
                        "/" +
                        property.keyInTemporalEase(keyIndex)[d].influence
                    );
                if (outgoing === KeyframeInterpolationType.BEZIER)
                  for (var e = 0; e < op.keys[k].outgoing.length; e += 1)
                    check(
                      near(
                        property.keyOutTemporalEase(keyIndex)[e].influence,
                        op.keys[k].outgoing[e].influence
                      ) &&
                        near(
                          property.keyOutTemporalEase(keyIndex)[e].speed,
                          op.keys[k].outgoing[e].speed
                        ),
                      entry.name +
                        " " +
                        op.path[1] +
                        " frame " +
                        op.keys[k].frame +
                        " outgoing dimension " +
                        e +
                        " expected " +
                        op.keys[k].outgoing[e].speed +
                        "/" +
                        op.keys[k].outgoing[e].influence +
                        " got " +
                        property.keyOutTemporalEase(keyIndex)[e].speed +
                        "/" +
                        property.keyOutTemporalEase(keyIndex)[e].influence
                    );
              }
              check(
                property.keyInInterpolationType(keyIndex) === incoming &&
                  property.keyOutInterpolationType(keyIndex) === outgoing,
                entry.name + " native interpolation"
              );
            }
          }
        }
      }
      raw = call("inspectLayers", { compId: comp.id, layerIds: [comp.layer(1).id] });
      check(
        raw.indexOf('"status":"ok"') >= 0 &&
          raw.indexOf('"rovingKeys":false') >= 0 &&
          raw.indexOf('"canVaryOverTime":true') >= 0,
        entry.name + " detailed compiler capabilities"
      );
    }
    // Merge/remove an interior key while preserving the unrequested manual
    // temporal controls and, for spatial properties, hand-shaped tangents.
    comp = scratch[6];
    layer = comp.layer(1);
    var mergePaths = [
        "ADBE Anchor Point",
        "ADBE Position",
        "ADBE Scale",
        "ADBE Rotate Z",
        "ADBE Opacity"
      ],
      beforeFirst,
      beforeLast,
      after,
      tangentIn,
      tangentOut;
    for (var mergeIndex = 0; mergeIndex < mergePaths.length; mergeIndex += 1) {
      property = layer.property("ADBE Transform Group").property(mergePaths[mergeIndex]);
      if (property.isSpatial)
        fixtureWrite(function () {
          tangentIn = property.keyInSpatialTangent(1);
          tangentOut = property.keyOutSpatialTangent(1);
          tangentOut[0] = 20;
          tangentOut[1] = -10;
          property.setSpatialAutoBezierAtKey(1, false);
          property.setSpatialContinuousAtKey(1, false);
          property.setSpatialTangentsAtKey(1, tangentIn, tangentOut);
          tangentIn = property.keyInSpatialTangent(2);
          tangentOut = property.keyOutSpatialTangent(2);
          tangentIn[0] = -15;
          tangentIn[1] = 25;
          property.setSpatialAutoBezierAtKey(2, false);
          property.setSpatialContinuousAtKey(2, false);
          property.setSpatialTangentsAtKey(2, tangentIn, tangentOut);
        });
      beforeFirst = temporalState(property, 5 * comp.frameDuration);
      beforeLast = temporalState(property, 15 * comp.frameDuration);
      batch = {
        schemaVersion: 1,
        taskId: "merge_controls",
        summary: "Preserve unrequested key controls",
        compId: comp.id,
        expectRevision: revision(comp),
        operations: [
          {
            op: "setKeyframes",
            layer: { id: layer.id },
            path: ["ADBE Transform Group", mergePaths[mergeIndex]],
            keys: [{ frame: 10, value: [55, 60], interpolation: "linear" }]
          }
        ]
      };
      if (mergeIndex > 2) batch.operations[0].keys[0].value = 60;
      raw = apply(comp, batch);
      require(raw.indexOf('"status":"ok"') >= 0, "Interior merge failed " +
        mergePaths[mergeIndex] +
        ": " +
        raw);
      after = temporalState(property, 5 * comp.frameDuration);
      check(
        sameState(after, beforeFirst),
        mergePaths[mergeIndex] +
          " merge preserves first key: before " +
          encode(beforeFirst) +
          " after " +
          encode(after)
      );
      after = temporalState(property, 15 * comp.frameDuration);
      check(
        sameState(after, beforeLast),
        mergePaths[mergeIndex] +
          " merge preserves last key: before " +
          encode(beforeLast) +
          " after " +
          encode(after)
      );
      batch.expectRevision = revision(comp);
      batch.operations = [
        {
          op: "removeKeyframes",
          layer: { id: layer.id },
          path: ["ADBE Transform Group", mergePaths[mergeIndex]],
          frames: [10]
        }
      ];
      raw = apply(comp, batch);
      require(raw.indexOf('"status":"ok"') >= 0, "Interior removal failed " +
        mergePaths[mergeIndex] +
        ": " +
        raw);
      check(
        sameState(temporalState(property, 5 * comp.frameDuration), beforeFirst),
        mergePaths[mergeIndex] + " removal preserves first key"
      );
      check(
        sameState(temporalState(property, 15 * comp.frameDuration), beforeLast),
        mergePaths[mergeIndex] + " removal preserves last key"
      );
    }
    // Refuse unrequested automatic controls instead of freezing or silently
    // recomputing their handles when neighbors change.
    for (var mode = 0; mode < 3; mode += 1) {
      property = layer.property("ADBE Transform Group").property("ADBE Scale");
      if (mode === 0)
        fixtureWrite(function () {
          property.setTemporalAutoBezierAtKey(1, true);
        });
      else if (mode === 1)
        fixtureWrite(function () {
          property.setTemporalContinuousAtKey(1, true);
        });
      else {
        property = layer.property("ADBE Transform Group").property("ADBE Position");
        fixtureWrite(function () {
          property.setSpatialAutoBezierAtKey(1, true);
        });
      }
      batch = {
        schemaVersion: 1,
        taskId: "automatic_refusal",
        summary: "Refuse unrequested automatic controls",
        compId: comp.id,
        expectRevision: revision(comp),
        operations: [
          {
            op: "createShape",
            ref: "extra",
            name: "Extra",
            shape: "rect",
            size: [100, 100],
            fill: [0, 0, 1],
            position: [0, 0]
          },
          {
            op: "setKeyframes",
            layer: { id: layer.id },
            path: ["ADBE Transform Group", "ADBE Scale"],
            keys: [{ frame: 10, value: [55, 60], interpolation: "linear" }]
          }
        ]
      };
      if (mode === 2) batch.operations[1].path[1] = "ADBE Position";
      raw = apply(comp, batch);
      check(
        raw.indexOf('"code":"UNSUPPORTED"') >= 0 &&
          raw.indexOf('"operationIndex":1') >= 0 &&
          raw.indexOf('"partialChanges":false') >= 0 &&
          comp.numLayers === 1,
        "Unrequested automatic mode refuses before creation " + mode
      );
      var zeroIncoming = [],
        zeroOutgoing = [],
        easeDimensions = 3;
      if (mode === 2) easeDimensions = 1;
      for (var zeroIndex = 0; zeroIndex < easeDimensions; zeroIndex += 1) {
        zeroIncoming[zeroIndex] = { speed: 0, influence: 33 };
        zeroOutgoing[zeroIndex] = { speed: 0, influence: 33 };
      }
      batch.expectRevision = revision(comp);
      batch.operations = [
        {
          op: "setKeyframes",
          layer: { id: layer.id },
          path: batch.operations[1].path,
          keys: [
            {
              frame: 5,
              value: [50, 50],
              interpolation: "bezier",
              inInterpolation: "bezier",
              outInterpolation: "bezier",
              incoming: zeroIncoming,
              outgoing: zeroOutgoing
            },
            {
              frame: 15,
              value: [60, 70],
              interpolation: "bezier",
              inInterpolation: "bezier",
              outInterpolation: "bezier",
              incoming: zeroIncoming,
              outgoing: zeroOutgoing
            }
          ]
        }
      ];
      raw = apply(comp, batch);
      check(
        raw.indexOf('"status":"ok"') >= 0 &&
          !property.keyTemporalAutoBezier(1) &&
          !property.keyTemporalContinuous(1),
        "Explicit automatic key rewrite uses requested manual temporal controls " + mode
      );
      if (mode === 2) {
        var spatialBefore = temporalState(property, 5 * comp.frameDuration);
        batch.expectRevision = revision(comp);
        batch.operations = [
          {
            op: "setKeyframes",
            layer: { id: layer.id },
            path: ["ADBE Transform Group", "ADBE Position"],
            keys: [{ frame: 5, value: [150, 250], interpolation: "linear" }]
          },
          {
            op: "setKeyframes",
            layer: { id: layer.id },
            path: ["ADBE Transform Group", "ADBE Position"],
            keys: [{ frame: 10, value: [55, 60], interpolation: "linear" }]
          }
        ];
        raw = apply(comp, batch);
        check(
          property.keySpatialAutoBezier(1) &&
            raw.indexOf('"code":"UNSUPPORTED"') >= 0 &&
            raw.indexOf('"operationIndex":1') >= 0 &&
            raw.indexOf('"partialChanges":false') >= 0 &&
            sameState(temporalState(property, 5 * comp.frameDuration), spatialBefore),
          "Spatial automatic mode survives explicit writes and is simulated for later operations before mutation"
        );
      }
      fixtureWrite(function () {
        if (mode === 2) property.setSpatialAutoBezierAtKey(1, false);
        else {
          property.setTemporalAutoBezierAtKey(1, false);
          property.setTemporalContinuousAtKey(1, false);
        }
      });
    }
    // Removing an adjacent key must not discard a surviving custom speed.
    property = layer.property("ADBE Transform Group").property("ADBE Opacity");
    for (var removedNeighbor = 0; removedNeighbor < 2; removedNeighbor += 1) {
      batch = {
        schemaVersion: 1,
        taskId: "neighbor_removal",
        summary: "Preserve surviving custom speed",
        compId: comp.id,
        expectRevision: revision(comp),
        operations: [
          {
            op: "createShape",
            ref: "extra",
            name: "Extra",
            shape: "rect",
            size: [100, 100],
            fill: [0, 0, 1],
            position: [0, 0]
          },
          {
            op: "removeKeyframes",
            layer: { id: layer.id },
            path: ["ADBE Transform Group", "ADBE Opacity"],
            frames: [5]
          }
        ]
      };
      if (removedNeighbor === 1) batch.operations[1].frames[0] = 15;
      raw = apply(comp, batch);
      check(
        raw.indexOf('"code":"INVALID_VALUE"') >= 0 &&
          raw.indexOf('"operationIndex":1') >= 0 &&
          raw.indexOf('"partialChanges":false') >= 0 &&
          comp.numLayers === 1 &&
          property.numKeys === 2,
        "Neighbor removal refuses before creation " + removedNeighbor
      );
    }
    // Hold keys still receive deterministic straight spatial defaults.
    comp = createComp("spatialHold");
    batch = {
      schemaVersion: 1,
      taskId: "spatial_hold",
      summary: "Deterministic new spatial Hold keys",
      compId: comp.id,
      expectRevision: revision(comp),
      operations: [
        {
          op: "createShape",
          ref: "card",
          name: "Card",
          shape: "rect",
          size: [100, 100],
          fill: [0, 0, 1],
          position: [0, 0]
        },
        {
          op: "setKeyframes",
          layer: { ref: "card" },
          path: ["ADBE Transform Group", "ADBE Position"],
          keys: [
            { frame: 5, value: [50, 50], interpolation: "hold" },
            { frame: 15, value: [60, 70], interpolation: "hold" }
          ]
        }
      ]
    };
    raw = apply(comp, batch);
    require(raw.indexOf('"status":"ok"') >= 0, "Spatial Hold creation failed: " + raw);
    property = comp.layer(1).property("ADBE Transform Group").property("ADBE Position");
    var straight = true;
    for (var holdKey = 1; holdKey <= property.numKeys; holdKey += 1) {
      if (property.keySpatialAutoBezier(holdKey) || property.keySpatialContinuous(holdKey))
        straight = false;
      tangentIn = property.keyInSpatialTangent(holdKey);
      tangentOut = property.keyOutSpatialTangent(holdKey);
      for (var holdDimension = 0; holdDimension < tangentIn.length; holdDimension += 1)
        if (!near(tangentIn[holdDimension], 0) || !near(tangentOut[holdDimension], 0))
          straight = false;
    }
    check(straight, "New spatial Hold keys have zero tangents and manual spatial flags");
    // The native host must refuse nonzero speeds on unused endpoint sides,
    // before creating any of the earlier operations' scratch artwork.
    for (var endpoint = 0; endpoint < 2; endpoint += 1) {
      comp = createComp("endpointRefusal");
      batch = {
        schemaVersion: 1,
        taskId: "endpoint_refusal",
        summary: "Refuse unused temporal speed",
        compId: comp.id,
        expectRevision: revision(comp),
        operations: [
          {
            op: "createShape",
            ref: "card",
            name: "Card",
            shape: "rect",
            size: [100, 100],
            fill: [0, 0, 1],
            position: [0, 0]
          },
          {
            op: "setKeyframes",
            layer: { ref: "card" },
            path: ["ADBE Transform Group", "ADBE Opacity"],
            keys: [
              {
                frame: 5,
                value: 50,
                interpolation: "bezier",
                inInterpolation: "bezier",
                outInterpolation: "bezier",
                incoming: [{ speed: 0, influence: 20 }],
                outgoing: [{ speed: 0, influence: 80 }]
              }
            ]
          }
        ]
      };
      if (endpoint === 0) batch.operations[1].keys[0].incoming[0].speed = 12;
      else batch.operations[1].keys[0].outgoing[0].speed = 7;
      raw = apply(comp, batch);
      check(
        raw.indexOf('"code":"INVALID_VALUE"') >= 0 &&
          raw.indexOf('"operationIndex":1') >= 0 &&
          raw.indexOf('"partialChanges":false') >= 0 &&
          comp.numLayers === 0,
        "Unused endpoint speed refuses before creation " + endpoint
      );
    }
    // Native key writes/removals can select an existing unselected target.
    // A key-only batch must restore selection without a create/delete/order op.
    comp = createComp("keyOnlySelection");
    var selectionSentinel;
    layer = fixtureWrite(function () {
      var writable = comp.layers.addShape();
      writable.comment = "Scratch writable target";
      selectionSentinel = comp.layers.addShape();
      selectionSentinel.comment = "Scratch selection sentinel";
      writable.selected = false;
      selectionSentinel.selected = true;
      return writable;
    });
    for (var selectionPath = 0; selectionPath < mergePaths.length; selectionPath += 1) {
      var firstValue = [50, 60],
        lastValue = [70, 80],
        staticValue = [100, 110];
      if (selectionPath > 2) {
        firstValue = 20;
        lastValue = 30;
        staticValue = 40;
      }
      property = layer.property("ADBE Transform Group").property(mergePaths[selectionPath]);
      batch = {
        schemaVersion: 1,
        taskId: "key_only_selection",
        summary: "Preserve selection for existing native keys",
        compId: comp.id,
        expectRevision: revision(comp),
        operations: [
          {
            op: "setKeyframes",
            layer: { id: layer.id },
            path: ["ADBE Transform Group", mergePaths[selectionPath]],
            keys: [
              { frame: 0, value: firstValue, interpolation: "linear" },
              { frame: 15, value: lastValue, interpolation: "linear" }
            ]
          }
        ]
      };
      raw = apply(comp, batch);
      require(raw.indexOf('"status":"ok"') >= 0, "Key-only selection write failed: " + raw);
      check(
        property.numKeys === 2 &&
          same(property.keyValue(1), firstValue) &&
          same(property.keyValue(2), lastValue),
        "Key-only native values " + mergePaths[selectionPath]
      );
      check(
        comp.selectedLayers.length === 1 &&
          comp.selectedLayers[0].id === selectionSentinel.id &&
          !layer.selected,
        "Key-only writes restore exact selection " + mergePaths[selectionPath]
      );
      batch.operations = [
        {
          op: "removeKeyframes",
          layer: { id: layer.id },
          path: ["ADBE Transform Group", mergePaths[selectionPath]],
          frames: [0, 15]
        },
        {
          op: "setProperty",
          layer: { id: layer.id },
          path: ["ADBE Transform Group", mergePaths[selectionPath]],
          value: staticValue
        }
      ];
      raw = apply(comp, batch);
      require(raw.indexOf('"status":"ok"') >= 0, "Key-only removal selection failed: " + raw);
      check(
        property.numKeys === 0 && same(property.value, staticValue),
        "Key-only removal/static values " + mergePaths[selectionPath]
      );
      check(
        comp.selectedLayers.length === 1 &&
          comp.selectedLayers[0].id === selectionSentinel.id &&
          !layer.selected,
        "Key-only removals restore exact selection " + mergePaths[selectionPath]
      );
    }
    $.evalFile(new File(root + "/.local/stage-2/ResourceFaultHost.jsx"));
    batch.operations = [
      {
        op: "setKeyframes",
        layer: { id: layer.id },
        path: ["ADBE Transform Group", "ADBE Rotate Z"],
        keys: [{ frame: 0, value: 25, interpolation: "linear" }]
      },
      { op: "rename", layer: { id: layer.id }, name: "Never reached" }
    ];
    raw = apply(comp, batch);
    check(
      raw.indexOf('"status":"partial"') >= 0 &&
        raw.indexOf('"operationIndex":1') >= 0 &&
        raw.indexOf('"partialChanges":true') >= 0,
      "Key-only indexed native partial failure"
    );
    check(
      comp.selectedLayers.length === 1 &&
        comp.selectedLayers[0].id === selectionSentinel.id &&
        !layer.selected,
      "Key-only partial failure restores exact selection"
    );
    check(
      layer.comment === "Scratch writable target" &&
        selectionSentinel.comment === "Scratch selection sentinel",
      "Key-only writes/failure preserve unowned scratch comments"
    );
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    // An implicitly named unowned scratch text proves edits do not take over
    // ownership, silently rename, or reset unspecified document styles.
    comp = createComp("implicitText");
    layer = fixtureWrite(function () {
      var layer = comp.layers.addText("Native initial"),
        source = layer.property("ADBE Text Properties").property("ADBE Text Document"),
        doc = source.value;
      layer.comment = "Scratch unowned text sentinel";
      doc.tracking = 77;
      doc.applyFill = false;
      doc.applyStroke = true;
      doc.strokeWidth = 3;
      source.setValue(doc);
      return layer;
    });
    var preservedName = layer.name,
      preservedFont = layer.property("ADBE Text Properties").property("ADBE Text Document")
        .value.font;
    batch = {
      schemaVersion: 1,
      taskId: "implicit_text",
      summary: "Preserve unrequested text state",
      compId: comp.id,
      expectRevision: revision(comp),
      operations: [
        { op: "setText", layer: { id: layer.id }, text: "Native replacement" },
        { op: "setTextStyle", layer: { id: layer.id }, style: { size: 72 } }
      ]
    };
    raw = apply(comp, batch);
    require(raw.indexOf('"status":"ok"') >= 0, "Implicit text edit failed: " + raw);
    property = layer.property("ADBE Text Properties").property("ADBE Text Document");
    check(
      layer.name === preservedName && layer.comment === "Scratch unowned text sentinel",
      "Unowned implicit name/comment preserved"
    );
    check(
      property.value.text === "Native replacement" && near(property.value.fontSize, 72),
      "Unowned explicit text/style edit"
    );
    check(
      property.value.font === preservedFont && near(property.value.tracking, 77),
      "Unrequested native font/tracking preserved"
    );
    check(
      !property.value.applyFill &&
        property.value.applyStroke &&
        near(property.value.strokeWidth, 3),
      "Unrequested fill/stroke state preserved"
    );
    batch.operations = [
      { op: "setTextStyle", layer: { id: layer.id }, style: { fill: [1, 0, 0] } }
    ];
    raw = apply(comp, batch);
    require(raw.indexOf('"status":"ok"') >= 0, "Fill-only text patch failed: " + raw);
    check(
      property.value.applyFill &&
        same(property.value.fillColor, [1, 0, 0]) &&
        property.value.applyStroke &&
        near(property.value.strokeWidth, 3),
      "Fill patch enables fill without removing stroke"
    );
    // Exercise new refusal paths against only this run's scratch text/shape.
    comp = scratch[5];
    layer = comp.layer(1);
    fixtureWrite(function () {
      comp.layer(2).selected = true;
      layer.selected = true;
    });
    var selectedFirst = comp.selectedLayers[0].id,
      selectedSecond = comp.selectedLayers[1].id;
    batch = {
      schemaVersion: 1,
      taskId: "order_selection",
      summary: "Order preserves selected IDs",
      compId: comp.id,
      expectRevision: revision(comp),
      operations: [{ op: "setOrder", layer: { id: layer.id }, index: 2 }]
    };
    raw = apply(comp, batch);
    require(raw.indexOf('"status":"ok"') >= 0, "Selected order failed: " + raw);
    check(
      layer.index === 2 &&
        comp.selectedLayers.length === 2 &&
        comp.selectedLayers[0].id === selectedFirst &&
        comp.selectedLayers[1].id === selectedSecond,
      "Reorder preserves captured selected IDs/order"
    );
    batch.operations = [{ op: "setOrder", layer: { id: layer.id }, index: 1 }];
    raw = apply(comp, batch);
    require(raw.indexOf('"status":"ok"') >= 0 &&
      layer.index === 1, "Restore fixture order failed: " + raw);
    property = layer.property("ADBE Text Properties").property("ADBE Text Document");
    fixtureWrite(function () {
      property.expression = "value";
      property.expressionEnabled = true;
    });
    batch = {
      schemaVersion: 1,
      taskId: "text_refusal",
      summary: "Static text refusal check",
      compId: comp.id,
      expectRevision: revision(comp),
      operations: [{ op: "setText", layer: { id: layer.id }, text: "Refused" }]
    };
    raw = apply(comp, batch);
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 &&
        property.expressionEnabled &&
        property.value.text === "WELCOME \u2713 \u65e5\u672c",
      "Expression-driven text refuses without disabling expression"
    );
    fixtureWrite(function () {
      property.expression = "";
      property.setValueAtTime(0, property.value);
    });
    batch.operations = [{ op: "setTextStyle", layer: { id: layer.id }, style: { size: 72 } }];
    raw = apply(comp, batch);
    check(
      raw.indexOf('"code":"INVALID_VALUE"') >= 0 &&
        property.numKeys === 1 &&
        near(property.keyValue(1).fontSize, 96),
      "Keyed Source Text style refusal preserves keys"
    );
    batch.operations = [{ op: "setText", layer: { id: comp.layer(2).id }, text: "Wrong type" }];
    raw = apply(comp, batch);
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 && comp.numLayers === 2,
      "Shape text edit refuses"
    );
    batch.operations = [{ op: "setOrder", layer: { id: layer.id }, index: 3 }];
    raw = apply(comp, batch);
    check(
      raw.indexOf('"code":"INVALID_VALUE"') >= 0 && layer.index === 1,
      "Out-of-range order refuses before moving layers"
    );
    // Prove ownership enforcement and selected deletion using only new scratch
    // artwork. A scratch comment deliberately stands in for unowned content.
    comp = scratch[0];
    layer = comp.layer(1);
    fixtureWrite(function () {
      layer.comment = "Scratch unowned deletion sentinel";
    });
    batch = {
      schemaVersion: 1,
      taskId: "delete_test",
      summary: "Owned delete check",
      compId: comp.id,
      expectRevision: revision(comp),
      operations: [{ op: "delete", layer: { id: layer.id } }]
    };
    raw = apply(comp, batch);
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 && comp.numLayers === 1,
      "Unowned deletion refused"
    );
    fixtureWrite(function () {
      layer.comment = "Scratch note\nAEMotionAgent:v1 task=delete_test";
      layer.selected = true;
    });
    raw = apply(comp, batch);
    check(raw.indexOf('"status":"ok"') >= 0 && comp.numLayers === 0, "Owned selected deletion");
    // Field report 2: a scripted rename does not rewrite layer("old") in
    // expressions. The host preflight refuses the rename (UNSUPPORTED, with
    // the quoting places) unless the op carries expressions: "keep", which
    // applies and warns with the same places.
    comp = createComp("renameGuard");
    var guardTarget, guardWriter;
    fixtureWrite(function () {
      guardTarget = comp.layers.addText("Guard target");
      guardWriter = comp.layers.addText("Guard writer");
      guardTarget.comment = owner;
      guardWriter.comment = owner;
    });
    batch = {
      schemaVersion: 1,
      taskId: "rename_guard_names",
      summary: "Name the guard scratch layers",
      compId: comp.id,
      expectRevision: revision(comp),
      operations: [
        { op: "rename", layer: { id: guardTarget.id }, name: "GuardTarget" + nonce },
        { op: "rename", layer: { id: guardWriter.id }, name: "GuardWriter" + nonce }
      ]
    };
    raw = apply(comp, batch);
    require(raw.indexOf('"status":"ok"') >= 0, "Guard scratch naming failed: " + raw);
    layer = guardTarget;
    property = guardWriter.property("ADBE Transform Group").property("ADBE Opacity");
    fixtureWrite(function () {
      property.expression = 'layer("GuardTarget' + nonce + '").opacity';
      property.expressionEnabled = true;
    });
    batch = {
      schemaVersion: 1,
      taskId: "rename_guard_refuse",
      summary: "Rename guarded by an expression",
      compId: comp.id,
      expectRevision: revision(comp),
      operations: [{ op: "rename", layer: { id: layer.id }, name: "GuardRenamed" + nonce }]
    };
    raw = apply(comp, batch);
    check(
      raw.indexOf('"code":"UNSUPPORTED"') >= 0 &&
        raw.indexOf('"operationIndex":0') >= 0 &&
        raw.indexOf("GuardTarget" + nonce) >= 0 &&
        raw.indexOf('expressions: \\"keep\\"') >= 0 &&
        layer.name === "GuardTarget" + nonce,
      "Rename quoting an expression refuses with places and the keep hint"
    );
    batch.operations = [
      {
        op: "rename",
        layer: { id: layer.id },
        name: "GuardRenamed" + nonce,
        expressions: "keep"
      }
    ];
    raw = apply(comp, batch);
    check(
      raw.indexOf('"status":"ok"') >= 0 &&
        raw.indexOf('"warnings":[') >= 0 &&
        raw.indexOf("GuardTarget" + nonce) >= 0 &&
        layer.name === "GuardRenamed" + nonce,
      "expressions: keep renames and warns with the quoting places"
    );
    // An expression removed by an earlier setExpression in the same plan no
    // longer quotes the old name, so the rename is allowed.
    fixtureWrite(function () {
      property.expression = 'layer("GuardRenamed' + nonce + '").opacity';
    });
    batch = {
      schemaVersion: 1,
      taskId: "rename_guard_removed",
      summary: "Removed expression does not guard",
      compId: comp.id,
      expectRevision: revision(comp),
      operations: [
        {
          op: "setExpression",
          layer: { id: guardWriter.id },
          effect: null,
          property: ["ADBE Transform Group", "ADBE Opacity"],
          expression: null
        },
        { op: "rename", layer: { id: layer.id }, name: "GuardAgain" + nonce }
      ]
    };
    raw = apply(comp, batch);
    check(
      raw.indexOf('"status":"ok"') >= 0 && layer.name === "GuardAgain" + nonce,
      "Expression removed earlier in the plan does not refuse the rename"
    );
    // Exact name match: quoting a longer name does not guard the rename.
    fixtureWrite(function () {
      property.expression = 'layer("GuardAgain' + nonce + ' 2").opacity';
      property.expressionEnabled = true;
    });
    batch = {
      schemaVersion: 1,
      taskId: "rename_guard_exact",
      summary: "Exact name match only",
      compId: comp.id,
      expectRevision: revision(comp),
      operations: [{ op: "rename", layer: { id: layer.id }, name: "GuardFinal" + nonce }]
    };
    raw = apply(comp, batch);
    check(
      raw.indexOf('"status":"ok"') >= 0 &&
        raw.indexOf('"warnings":[]') >= 0 &&
        layer.name === "GuardFinal" + nonce,
      "A longer quoted name does not guard the rename"
    );
  } catch (error) {
    failed += 1;
    lines[lines.length] = error.description || "Unexpected native plan test failure.";
  } finally {
    // Restore the panel's prior module, never leave test host code adopted by a
    // live panel. Its old revision was invalidated by the scratch project edits.
    $.global.AEMotionAgent = originalHost;
    try {
      if (scratch.length > 0)
        fixtureWrite(function () {
          for (var i = scratch.length - 1; i >= 0; i -= 1) removeScratch(scratch[i]);
        });
      if (typeof originalItems === "string")
        check(
          ids() === originalItems && app.project.renderQueue.numItems === originalQueue,
          "Original item IDs and render queue preserved"
        );
    } catch (cleanupError) {
      failed += 1;
      lines[lines.length] = cleanupError.description || "Scratch cleanup refused; retained.";
    }
  }
  if (runner)
    runner.report(
      failed === 0,
      passed + " passed, " + failed + " failed; AE " + app.version,
      lines
    );
})();
