// Handwritten ES3. Build joins the private batch fragment and data-only contract.
// No eval, executable request content, automatic rollback, or undo commands.
(function (contract) {
  if (!contract || contract.schemaVersion !== 1) throw new Error("Build the host contract first.");
  var readPaths = [],
    readPathIndex;
  for (readPathIndex = 0; readPathIndex < contract.batch.properties.length; readPathIndex += 1)
    readPaths[readPaths.length] = contract.batch.properties[readPathIndex].path;
  function own(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }
  // A refusal is a plain object, so it has no Error.line. hostStack names the
  // host functions that led to it, which tells an agent where it was refused.
  function fail(code, message) {
    throw { agentCode: code, description: message, hostStack: hostStack() };
  }
  function hostStack() {
    var lines,
      names = [],
      i,
      name;
    if (typeof $ === "undefined" || typeof $.stack !== "string") return "";
    lines = $.stack.split("\n");
    for (i = 0; i < lines.length; i += 1) {
      name = lines[i].replace(/\(.*$/, "").replace(/^\s+|\s+$/g, "");
      if (name && name !== "fail" && name !== "hostStack" && name.charAt(0) !== "[")
        names[names.length] = name;
    }
    return names.join(" > ").substr(0, 512);
  }
  // AE rejects a nested beginUndoGroup ("Undo group mismatch"). The owner
  // tools (Cascade, ProxRig, AutoCarousel) share this depth on $.global, so
  // only the outermost begin/end pair reaches AE. Idea from meszmate/rebound (MIT).
  function undoBegin(name) {
    var depth = $.global.__aeUndoDepth || 0;
    if (depth === 0) app.beginUndoGroup(name);
    $.global.__aeUndoDepth = depth + 1;
  }
  function undoEnd() {
    var depth = ($.global.__aeUndoDepth || 1) - 1;
    $.global.__aeUndoDepth = depth;
    if (depth === 0) app.endUndoGroup();
  }
  function byteLength(text) {
    var length = 0,
      i,
      code;
    for (i = 0; i < text.length; i += 1) {
      code = text.charCodeAt(i);
      if (code < 128) length += 1;
      else if (code < 2048) length += 2;
      else if (
        code >= 55296 &&
        code <= 56319 &&
        i + 1 < text.length &&
        text.charCodeAt(i + 1) >= 56320 &&
        text.charCodeAt(i + 1) <= 57343
      ) {
        length += 4;
        i += 1;
      } else length += 3;
    }
    return length;
  }
  function parseJson(text) {
    var at = 0;
    function bad() {
      fail("VALIDATION_FAILED", "Malformed JSON request.");
    }
    function isDigit(character) {
      return character.length === 1 && character >= "0" && character <= "9";
    }
    function whitespace() {
      while (at < text.length && /[\x20\x09\x0a\x0d]/.test(text.charAt(at))) at += 1;
    }
    function string() {
      var result = "",
        character,
        escape,
        hex;
      if (text.charAt(at) !== '"') bad();
      at += 1;
      while (at < text.length) {
        character = text.charAt(at);
        at += 1;
        if (character === '"') return result;
        if (character.charCodeAt(0) < 32) bad();
        if (character !== "\\") {
          result += character;
          continue;
        }
        escape = text.charAt(at);
        at += 1;
        if (escape === '"' || escape === "\\" || escape === "/") result += escape;
        else if (escape === "b") result += "\b";
        else if (escape === "f") result += "\f";
        else if (escape === "n") result += "\n";
        else if (escape === "r") result += "\r";
        else if (escape === "t") result += "\t";
        else if (escape === "u") {
          hex = text.substr(at, 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) bad();
          result += String.fromCharCode(parseInt(hex, 16));
          at += 4;
        } else bad();
      }
      bad();
    }
    function value(depth) {
      var character, result, key, start, mark, number;
      if (depth > contract.limits.jsonDepth)
        fail("LIMIT_EXCEEDED", "JSON nesting exceeds the limit.");
      whitespace();
      character = text.charAt(at);
      if (character === '"') return string();
      if (character === "{") {
        result = {};
        at += 1;
        whitespace();
        if (text.charAt(at) === "}") {
          at += 1;
          return result;
        }
        while (at < text.length) {
          whitespace();
          key = string();
          whitespace();
          if (
            key === "__proto__" ||
            key === "constructor" ||
            key === "prototype" ||
            own(result, key)
          )
            bad();
          if (text.charAt(at) !== ":") bad();
          at += 1;
          result[key] = value(depth + 1);
          whitespace();
          character = text.charAt(at);
          at += 1;
          if (character === "}") return result;
          if (character !== ",") bad();
        }
        bad();
      }
      if (character === "[") {
        result = [];
        at += 1;
        whitespace();
        if (text.charAt(at) === "]") {
          at += 1;
          return result;
        }
        while (at < text.length) {
          result[result.length] = value(depth + 1);
          whitespace();
          character = text.charAt(at);
          at += 1;
          if (character === "]") return result;
          if (character !== ",") bad();
        }
        bad();
      }
      if (text.substr(at, 4) === "true") {
        at += 4;
        return true;
      }
      if (text.substr(at, 5) === "false") {
        at += 5;
        return false;
      }
      if (text.substr(at, 4) === "null") {
        at += 4;
        return null;
      }
      start = at;
      if (text.charAt(at) === "-") at += 1;
      if (text.charAt(at) === "0") at += 1;
      else if (isDigit(text.charAt(at))) while (isDigit(text.charAt(at))) at += 1;
      else bad();
      if (text.charAt(at) === "." && isDigit(text.charAt(at + 1))) {
        at += 1;
        while (isDigit(text.charAt(at))) at += 1;
      }
      if (text.charAt(at) === "e" || text.charAt(at) === "E") {
        mark = at + 1;
        if (text.charAt(mark) === "+" || text.charAt(mark) === "-") mark += 1;
        if (isDigit(text.charAt(mark))) {
          at = mark;
          while (isDigit(text.charAt(at))) at += 1;
        }
      }
      number = Number(text.substring(start, at));
      if (!isFinite(number)) bad();
      return number;
    }
    var result = value(0);
    whitespace();
    if (at !== text.length) bad();
    return result;
  }
  function quote(text) {
    var result = '"',
      i,
      code,
      character,
      hex;
    for (i = 0; i < text.length; i += 1) {
      character = text.charAt(i);
      code = text.charCodeAt(i);
      if (character === '"' || character === "\\") result += "\\" + character;
      else if (code < 32 || code > 126) {
        hex = code.toString(16);
        while (hex.length < 4) hex = "0" + hex;
        result += "\\u" + hex;
      } else result += character;
    }
    return result + '"';
  }
  function stringify(value) {
    var parts = [],
      key,
      i;
    if (value === null || typeof value === "undefined") return "null";
    if (typeof value === "string") return quote(value);
    if (typeof value === "number") return isFinite(value) ? String(value) : "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (value instanceof Array) {
      for (i = 0; i < value.length; i += 1) parts[parts.length] = stringify(value[i]);
      return "[" + parts.join(",") + "]";
    }
    for (key in value)
      if (own(value, key)) parts[parts.length] = quote(key) + ":" + stringify(value[key]);
    return "{" + parts.join(",") + "}";
  }
  function record(value) {
    return value !== null && typeof value === "object" && !(value instanceof Array);
  }
  function integer(value, min, max) {
    return (
      typeof value === "number" &&
      isFinite(value) &&
      Math.floor(value) === value &&
      value >= min &&
      value <= (typeof max === "number" ? max : 9007199254740991)
    );
  }
  function id(value) {
    return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(value);
  }
  function validate(request) {
    var key, schema, value, spec, i, seen;
    if (
      !record(request) ||
      request.schemaVersion !== 1 ||
      !id(request.requestId) ||
      typeof request.method !== "string" ||
      !own(contract.methods, request.method) ||
      !record(request.params)
    )
      fail("VALIDATION_FAILED", "Invalid or unwhitelisted host request.");
    for (key in request)
      if (
        own(request, key) &&
        key !== "schemaVersion" &&
        key !== "requestId" &&
        key !== "method" &&
        key !== "params"
      )
        fail("VALIDATION_FAILED", "Unexpected request field.");
    schema = contract.methods[request.method].params;
    for (key in schema)
      if (own(schema, key) && schema[key].required && !own(request.params, key))
        fail("VALIDATION_FAILED", "Missing method parameter.");
    for (key in request.params)
      if (own(request.params, key)) {
        if (!own(schema, key)) fail("VALIDATION_FAILED", "Unexpected method parameter.");
        spec = schema[key];
        value = request.params[key];
        if (spec.type === "batch") validateBatch(value);
        if (spec.type === "id" && !integer(value, 1))
          fail("VALIDATION_FAILED", "Expected a positive native ID.");
        if (spec.type === "folderId" && !integer(value, 0))
          fail("VALIDATION_FAILED", "Expected a non-negative folder ID.");
        if (spec.type === "itemType") {
          seen = false;
          for (i = 0; i < contract.batch.projectHousekeeping.itemTypes.length; i += 1)
            if (value === contract.batch.projectHousekeeping.itemTypes[i]) seen = true;
          if (!seen)
            fail("VALIDATION_FAILED", "Expected item type comp, footage, folder or solid.");
        }
        if (spec.type === "offset" && !integer(value, 0))
          fail("VALIDATION_FAILED", "Expected a non-negative integer offset.");
        if (spec.type === "frame" && !integer(value, 0))
          fail("VALIDATION_FAILED", "Expected a non-negative integer frame.");
        if (
          spec.type === "propertyName" &&
          (typeof value !== "string" || !/^[^\u0000]{1,120}$/.test(value))
        )
          fail("VALIDATION_FAILED", "Expected a property name.");
        if (spec.type === "flag" && value !== true)
          fail("VALIDATION_FAILED", "Expected true or no value.");
        if (spec.type === "limit" && !integer(value, 1, spec.max))
          fail("VALIDATION_FAILED", "Invalid page limit.");
        if (spec.type === "frames") {
          if (!(value instanceof Array) || value.length < 1 || value.length > spec.max)
            fail("VALIDATION_FAILED", "Expected 1-" + spec.max + " frames.");
          seen = {};
          for (i = 0; i < value.length; i += 1) {
            if (!integer(value[i], 0) || own(seen, "$" + value[i]))
              fail("VALIDATION_FAILED", "Frames must be unique non-negative integers.");
            seen["$" + value[i]] = true;
          }
        }
        if (spec.type === "overrides") validatePreviewOverrides(value, spec.max);
        if (spec.type === "ids") {
          if (!(value instanceof Array) || value.length > spec.max)
            fail("VALIDATION_FAILED", "Invalid layer ID array.");
          seen = {};
          for (i = 0; i < value.length; i += 1) {
            if (!integer(value[i], 1) || own(seen, "$" + value[i]))
              fail("VALIDATION_FAILED", "Layer IDs must be positive and unique.");
            seen["$" + value[i]] = true;
          }
        }
      }
    if (request.method === "sampleMotion") {
      if (request.params.step < 1 || request.params.toFrame < request.params.fromFrame)
        fail("VALIDATION_FAILED", "Invalid motion sample range.");
      if (
        Math.floor((request.params.toFrame - request.params.fromFrame) / request.params.step) + 1 >
        contract.limits.motionSamples
      )
        fail("VALIDATION_FAILED", "Too many motion samples.");
    }
  }
  function project() {
    if (!app.project) fail("NO_PROJECT", "Open a project in AE.");
    return app.project;
  }
  function getComp(compId) {
    var p = project(),
      i,
      item;
    if (typeof compId === "number") {
      for (i = 1; i <= p.numItems; i += 1) {
        item = p.item(i);
        if (item.id === compId && item instanceof CompItem) return item;
      }
      fail("COMP_NOT_FOUND", "The requested comp no longer exists.");
    }
    if (!(p.activeItem instanceof CompItem)) fail("NO_ACTIVE_COMP", "Open a composition in AE.");
    return p.activeItem;
  }
  function kind(layer) {
    if (layer instanceof TextLayer) return "text";
    if (layer instanceof ShapeLayer) return "shape";
    if (layer instanceof CameraLayer) return "camera";
    if (layer instanceof LightLayer) return "light";
    if (layer.nullLayer) return "null";
    if (layer.source instanceof CompItem) return "precomp";
    return "footage";
  }
  function isAvLayer(layer) {
    if (layer instanceof CameraLayer || layer instanceof LightLayer) return false;
    if (
      layer instanceof TextLayer ||
      layer instanceof ShapeLayer ||
      (typeof AVLayer !== "undefined" && layer instanceof AVLayer)
    )
      return true;
    return false;
  }
  // Plan name for a native enum value (BlendingMode, TrackMatteType), else null.
  function enumName(names, values, value) {
    var key;
    for (key in names) if (own(names, key) && values[names[key]] === value) return key;
    return null;
  }
  function trackMatteState(layer) {
    if (!layer.hasTrackMatte || !layer.trackMatteLayer || typeof TrackMatteType === "undefined")
      return null;
    return {
      layerId: layer.trackMatteLayer.id,
      type: enumName(contract.batch.matteTypes, TrackMatteType, layer.trackMatteType)
    };
  }
  function layerSourceSummary(layer) {
    var source = layer.source,
      entry;
    if (!source) return null;
    entry = {
      name: source.name,
      width: source.width,
      height: source.height,
      kind: "other"
    };
    if (source instanceof CompItem) {
      entry.kind = "comp";
      entry.compId = source.id;
    } else if (typeof SolidSource !== "undefined" && source.mainSource instanceof SolidSource) {
      entry.kind = "solid";
    } else if (typeof FileSource !== "undefined" && source.mainSource instanceof FileSource) {
      entry.kind = "file";
    }
    return entry;
  }
  function layerSummary(layer) {
    var blendMode = null,
      quality = null,
      av = isAvLayer(layer),
      summary,
      src;
    if (typeof layer.blendingMode !== "undefined" && typeof BlendingMode !== "undefined")
      blendMode = enumName(contract.batch.blendModes, BlendingMode, layer.blendingMode);
    if (av && typeof layer.quality !== "undefined" && typeof LayerQuality !== "undefined")
      quality = enumName(contract.batch.layerQualities, LayerQuality, layer.quality);
    summary = {
      id: layer.id,
      index: layer.index,
      name: layer.name,
      type: kind(layer),
      parentId: layer.parent ? layer.parent.id : null,
      locked: !!layer.locked,
      enabled: !!layer.enabled,
      selected: !!layer.selected,
      threeD: !!layer.threeDLayer,
      inPoint: layer.inPoint,
      outPoint: layer.outPoint,
      startTime: layer.startTime,
      owned: ownedLayer(layer),
      adjustment: !!layer.adjustmentLayer,
      blendMode: blendMode,
      trackMatte: trackMatteState(layer),
      shy: !!layer.shy,
      solo: av ? !!layer.solo : false,
      motionBlur: av ? !!layer.motionBlur : false,
      collapseTransformation: av ? !!layer.collapseTransformation : false,
      quality: quality,
      label: typeof layer.label === "number" ? layer.label : 0
    };
    if (layer.guideLayer) summary.guide = true;
    src = layerSourceSummary(layer);
    if (src) summary.source = src;
    return summary;
  }
  function compSummary(comp) {
    var summary = {
      id: comp.id,
      name: comp.name,
      width: comp.width,
      height: comp.height,
      frameRate: comp.frameRate,
      frameDuration: comp.frameDuration,
      durationSeconds: comp.duration,
      durationFrames: Math.round(comp.duration / comp.frameDuration),
      timeSeconds: comp.time,
      layerCount: comp.numLayers
    };
    // Stage 17 item 3 (D24): comp settings, fenced into the revision when the
    // native comp reports them (minimal stubs omit them).
    if (comp.bgColor) summary.background = hexColor(comp.bgColor);
    if (typeof comp.workAreaStart === "number" && typeof comp.workAreaDuration === "number")
      summary.workArea = {
        startFrame: Math.round(comp.workAreaStart / comp.frameDuration),
        endFrame: Math.round((comp.workAreaStart + comp.workAreaDuration) / comp.frameDuration)
      };
    if (typeof comp.motionBlur === "boolean") summary.motionBlur = comp.motionBlur;
    if (typeof comp.shutterAngle === "number") summary.shutterAngle = comp.shutterAngle;
    if (typeof comp.shutterPhase === "number") summary.shutterPhase = comp.shutterPhase;
    return summary;
  }
  function propertyValue(value, dimensions) {
    var result, i;
    if (value instanceof Array) {
      result = [];
      for (i = 0; i < Math.min(value.length, dimensions || value.length); i += 1)
        result[result.length] = value[i];
      return result;
    }
    if (value && typeof value.text === "string") return value.text;
    if (typeof value === "number" || typeof value === "string" || typeof value === "boolean")
      return value;
    return null;
  }
  function interpolationName(type) {
    if (type === KeyframeInterpolationType.HOLD) return "hold";
    if (type === KeyframeInterpolationType.BEZIER) return "bezier";
    return "linear";
  }
  function easeList(eases) {
    var list = [],
      i;
    for (i = 0; i < eases.length; i += 1)
      list[list.length] = { speed: eases[i].speed, influence: eases[i].influence };
    return list;
  }
  // Native easing per key, plus planEase: the setKeyframes ease that rewrites
  // this key with the same curve, or null when no plan ease reproduces it.
  function keyEasing(property, index, key) {
    var incoming, outgoing, i, exact;
    if (typeof property.keyInInterpolationType !== "function") return key;
    incoming = interpolationName(property.keyInInterpolationType(index));
    outgoing = interpolationName(property.keyOutInterpolationType(index));
    key.inInterpolation = incoming;
    key.outInterpolation = outgoing;
    key.incoming = easeList(property.keyInTemporalEase(index));
    key.outgoing = easeList(property.keyOutTemporalEase(index));
    key.temporalAutoBezier = !!property.keyTemporalAutoBezier(index);
    key.temporalContinuous = !!property.keyTemporalContinuous(index);
    key.planEase = null;
    if (incoming === "hold" && outgoing === "hold") key.planEase = { ease: "hold" };
    else if (incoming === "linear" && outgoing === "linear") key.planEase = { ease: "linear" };
    else if (
      incoming === "bezier" &&
      outgoing === "bezier" &&
      !key.temporalAutoBezier &&
      !key.temporalContinuous
    ) {
      exact = true;
      for (i = 0; i < key.incoming.length; i += 1)
        if (key.incoming[i].influence < 0.1) exact = false;
      for (i = 0; i < key.outgoing.length; i += 1)
        if (key.outgoing[i].influence < 0.1) exact = false;
      if (exact) key.planEase = { ease: "custom", incoming: key.incoming, outgoing: key.outgoing };
    }
    return key;
  }
  function expressionMeta(property, comp, target, formatValue) {
    if (property.expressionEnabled) {
      target.expression = true;
      try {
        if (typeof property.expression === "string") {
          target.expressionText = property.expression.substr(
            0,
            contract.batch.expressions.inspectText
          );
          target.expressionLength = property.expression.length;
        }
      } catch (textError) {
        target.expressionLength = 0;
      }
      try {
        target.preExpressionValue = formatValue(property.valueAtTime(comp.time, true));
      } catch (preError) {
        target.preExpressionValue = null;
      }
    }
    if (typeof property.expressionError === "string" && property.expressionError.length > 0)
      target.expressionError = property.expressionError.substr(0, 500);
  }
  // A property with more keys than one inspection lists reports no keys and
  // their count instead, so one heavy layer never hides the rest of its comp.
  function keysOmitted(property) {
    return property.numKeys > contract.limits.inspectKeys ? property.numKeys : 0;
  }
  // Whether spatial tangents bend the path between two keys. A tangent along
  // the straight line changes nothing, so only its distance from it counts.
  function bendsAway(tangent, from, to) {
    var line = 0,
      along = 0,
      size = 0,
      i,
      step;
    for (i = 0; i < tangent.length; i += 1) {
      step = to[i] - from[i];
      line += step * step;
      along += step * tangent[i];
      size += tangent[i] * tangent[i];
    }
    if (line > 0) size -= (along * along) / line;
    return size > 0.0025;
  }
  function curvedPath(property) {
    var i, from, to;
    for (i = 1; i < property.numKeys; i += 1) {
      from = property.keyValue(i);
      to = property.keyValue(i + 1);
      if (
        bendsAway(property.keyOutSpatialTangent(i), from, to) ||
        bendsAway(property.keyInSpatialTangent(i + 1), from, to)
      )
        return true;
    }
    return false;
  }
  function propertySnapshot(layer, path, comp) {
    var property = layer,
      i,
      keys = [],
      value,
      roving = false,
      omitted,
      dimensions,
      snap;
    for (i = 0; i < path.length && property; i += 1) property = property.property(path[i]);
    if (!property) return null;
    omitted = keysOmitted(property);
    // AE's ES3 parser rejects the unparenthesized nested ternary emitted by
    // formatters here. Use explicit branches rather than relying on parentheses.
    dimensions = 0;
    if (
      path[path.length - 1] === "ADBE Position" ||
      path[path.length - 1] === "ADBE Anchor Point" ||
      path[path.length - 1] === "ADBE Scale"
    ) {
      dimensions = 2;
      if (spatialLayer(layer)) dimensions = 3;
    }
    if (path[path.length - 1] === "ADBE Orientation") dimensions = 3;
    try {
      value = propertyValue(property.value, dimensions);
    } catch (readError) {
      value = null;
    }
    for (i = 1; omitted === 0 && i <= property.numKeys; i += 1) {
      if (spatialValue(property) && property.keyRoving(i)) roving = true;
      keys[keys.length] = keyEasing(property, i, {
        timeSeconds: property.keyTime(i),
        frame: property.keyTime(i) / comp.frameDuration,
        value: propertyValue(property.keyValue(i), dimensions)
      });
    }
    snap = {
      path: path,
      value: value,
      keys: keys,
      expressionEnabled: !!property.expressionEnabled,
      canVaryOverTime: !!property.canVaryOverTime,
      rovingKeys: roving,
      dimensionsSeparated: !!(property.isSeparationLeader && property.dimensionsSeparated)
    };
    if (omitted > 0) snap.keysOmitted = omitted;
    if (path[path.length - 1] === "ADBE Position" && keys.length > 1 && curvedPath(property))
      snap.curvedPath = true;
    expressionMeta(property, comp, snap, function (v) {
      return propertyValue(v, dimensions);
    });
    return snap;
  }
  // One camera/light/material option snapshot, or null when the native
  // property is missing or hidden. For properties that can vary,
  // canSetExpression false means hidden (renderer or light type); static
  // options always report false, so the contract flag decides for them.
  // lightColor reads as 4 native numbers and reports as "#RRGGBB".
  function optionSnapshot(layer, spec, comp) {
    var group = layer.property(spec.path[0]),
      property = group ? group.property(spec.path[1]) : null,
      snap,
      i;
    if (!property) return null;
    if (!(own(spec, "static") && spec["static"] === true) && property.canSetExpression === false)
      return null;
    snap = propertySnapshot(layer, spec.path, comp);
    if (!snap) return null;
    if (own(spec, "color") && spec.color === true) {
      snap.value = snap.value instanceof Array ? hexColor(snap.value) : null;
      for (i = 0; i < snap.keys.length; i += 1)
        snap.keys[i].value =
          snap.keys[i].value instanceof Array ? hexColor(snap.keys[i].value) : null;
    }
    return snap;
  }
  function paintSnapshot(item, name, dimensions, comp) {
    var property = item.property(name),
      value,
      snap;
    if (!property) return null;
    value = propertyValue(property.value, dimensions);
    if (dimensions === 3 && !(value instanceof Array && value.length === 3)) return null;
    if (dimensions === 2 && !(value instanceof Array && value.length === 2)) return null;
    if (dimensions === 0 && (typeof value !== "number" || !isFinite(value))) return null;
    snap = {
      value: value,
      keyed: property.numKeys > 0,
      expressionEnabled: !!property.expressionEnabled
    };
    if (property.numKeys > 0) snap.keys = property.numKeys;
    expressionMeta(property, comp, snap, function (v) {
      return propertyValue(v, dimensions);
    });
    return snap;
  }
  // Native caps and joins are numbers; plans and inspection name them.
  function strokeName(map, value) {
    var key;
    for (key in map) if (own(map, key) && map[key] === value) return key;
    return null;
  }
  function enumSnapshot(item, name, map, comp) {
    var snap = paintSnapshot(item, name, 0, comp),
      label;
    if (!snap) return null;
    label = strokeName(map, snap.value);
    if (!label) return null;
    snap.value = label;
    return snap;
  }
  // The dashes group always holds seven slots; a slot is active (drawn and
  // writable) only when canSetExpression is true (AE 26.5). The pattern runs to
  // the highest active pair (empty when only Offset is active), an inactive dash,
  // gap or Offset reads null, and no active slot at all reports null.
  function dashesSnapshot(item, comp) {
    var dashes = contract.batch.strokeDashes,
      group = item.property(dashes.group),
      pattern = [],
      flags = { keyed: false, expressionEnabled: false },
      offset = null,
      last = -1,
      values = [],
      driven = [],
      fields = {},
      out,
      i,
      k,
      child,
      snap;
    if (!group) return false;
    for (k = 0; k < dashes.slots.length; k += 1) fields[dashes.slots[k][1]] = dashes.slots[k][0];
    for (k = 0; k < dashes.pairs.length; k += 1) {
      values[k] = [null, null];
      for (i = 0; i < 2; i += 1) {
        child = group.property(dashes.pairs[k][i]);
        if (!child) return false;
        if (child.canSetExpression !== true) continue;
        snap = paintSnapshot(group, dashes.pairs[k][i], 0, comp);
        if (!snap) return false;
        if (snap.keyed) flags.keyed = true;
        if (snap.expressionEnabled) {
          flags.expressionEnabled = true;
          driven[driven.length] = fields[dashes.pairs[k][i]];
        }
        values[k][i] = snap.value;
        last = k;
      }
    }
    child = group.property(dashes.offsetProperty);
    if (!child) return false;
    if (child.canSetExpression === true) {
      snap = paintSnapshot(group, dashes.offsetProperty, 0, comp);
      if (!snap) return false;
      if (snap.keyed) flags.keyed = true;
      if (snap.expressionEnabled) {
        flags.expressionEnabled = true;
        driven[driven.length] = fields[dashes.offsetProperty];
      }
      offset = snap.value;
    }
    if (last < 0 && offset === null) return null;
    for (k = 0; k <= last; k += 1)
      pattern[pattern.length] = { dash: values[k][0], gap: values[k][1] };
    out = {
      pattern: pattern,
      offset: offset,
      keyed: flags.keyed,
      expressionEnabled: flags.expressionEnabled
    };
    // The driven slots by field name, listed only while at least one is driven.
    if (driven.length > 0) out.expressions = driven;
    return out;
  }
  function shapePropertyValue(property, raw) {
    if (raw && typeof raw === "object" && raw.vertices instanceof Array)
      return { vertices: raw.vertices.length, closed: !!raw.closed };
    if (
      typeof PropertyValueType !== "undefined" &&
      property.propertyValueType === PropertyValueType.COLOR
    )
      return propertyValue(raw, 3);
    return propertyValue(raw, 0);
  }
  // Stage 17 item 7 (D29): the shape modifier a native filter matchName stands
  // for, or null. One table drives plans, batches and this inspection.
  function shapeModifier(matchName) {
    var types = contract.batch.shapeModifiers.types,
      key,
      entry;
    for (key in types)
      if (own(types, key) && types[key].matchName === matchName) {
        entry = { type: key, spec: types[key] };
        return entry;
      }
    return null;
  }
  // Every param the inspection can read; a missing or unreadable param is left
  // out (an enum whose number is unknown reports null), never guessed.
  function modifierSnapshot(item, modifier, comp) {
    var spec = modifier.spec.params,
      params = {},
      key,
      owner,
      property,
      snapshot,
      label,
      read;
    for (key in spec)
      if (own(spec, key)) {
        owner = item;
        read = spec[key].prop;
        if (read.length > 1) {
          owner = item.property(read[0]);
          if (!owner) continue;
        }
        property = owner.property(read[read.length - 1]);
        if (!property) continue;
        snapshot = null;
        try {
          snapshot = paintSnapshot(
            owner,
            read[read.length - 1],
            spec[key].kind === "pair" ? 2 : 0,
            comp
          );
        } catch (readError) {
          snapshot = null;
        }
        if (!snapshot) continue;
        if (spec[key].kind === "enum") {
          label = strokeName(spec[key].values, snapshot.value);
          snapshot.value = label === null ? null : label;
        }
        params[key] = snapshot;
      }
    return { type: modifier.type, params: params };
  }
  // A deterministic checksum of a static path's geometry: two modular
  // accumulators over the 1e-4-rounded coordinates, so a moved vertex or
  // tangent changes it. Every intermediate stays an exact integer below 2^53
  // (accumulator * 65599 < 2^47), no bit operators; lower-case hex, at most
  // 16 characters.
  function pathGeometryHash(shape) {
    var moduli = [2147483647, 2147483629],
      acc = [0, 0],
      lists = [shape.vertices, shape.inTangents, shape.outTangents],
      i,
      j;
    function feed(value) {
      var n = typeof value === "number" && isFinite(value) ? Math.round(value * 10000) : 0,
        m;
      if (n === 0) n = 0; // -0 hashes as 0
      for (m = 0; m < 2; m += 1)
        acc[m] = (acc[m] * 65599 + (((n % moduli[m]) + moduli[m]) % moduli[m])) % moduli[m];
    }
    function hex(value) {
      var out = "",
        digits = "0123456789abcdef";
      do {
        out = digits.charAt(value % 16) + out;
        value = Math.floor(value / 16);
      } while (value > 0);
      return out;
    }
    feed(shape.closed ? 1 : 0);
    for (i = 0; i < lists.length; i += 1) {
      if (!lists[i] || typeof lists[i].length !== "number") continue;
      feed(lists[i].length);
      for (j = 0; j < lists[i].length; j += 1) {
        feed(lists[i][j] && lists[i][j][0]);
        feed(lists[i][j] && lists[i][j][1]);
      }
    }
    return hex(acc[0]) + hex(acc[1]);
  }
  function pathSummarySnapshot(item, comp) {
    var shapes = contract.batch.shapes,
      prop = item.property(shapes.pathValue),
      raw,
      verts = 0,
      closed = false,
      out;
    if (!prop) return null;
    try {
      raw = prop.value;
    } catch (readErr) {
      return null;
    }
    if (raw && raw.vertices && typeof raw.vertices.length === "number") verts = raw.vertices.length;
    if (raw && raw.closed) closed = true;
    out = {
      vertexCount: verts,
      closed: closed,
      keyed: prop.numKeys > 0,
      expressionEnabled: !!prop.expressionEnabled
    };
    if (prop.numKeys > 0) out.keys = prop.numKeys;
    // Only a static, expression-free path carries the hash: a keyed or driven
    // path reads at the current time, which the shown state already follows.
    if (raw && prop.numKeys === 0 && !prop.expressionEnabled) out.hash = pathGeometryHash(raw);
    expressionMeta(prop, comp, out, function (v) {
      return shapePropertyValue(prop, v);
    });
    return out;
  }
  // Bounded pre-order shape contents. Native indices address items; names and
  // enabled flags are hints only. Unreadable/oversized contents report incomplete.
  function vectorSnapshot(layer, comp) {
    var shapes = contract.batch.shapes,
      limits = contract.batch.limits,
      items = [],
      keyed = [],
      keyedTruncated = false,
      complete = true,
      out;
    function visit(group, path) {
      var i,
        item,
        itemPath,
        entry,
        color,
        opacity,
        width,
        dashes,
        size,
        pos,
        contents,
        modifier,
        fillRuleProp,
        fillRuleLabel,
        transformSpec,
        transformGroup,
        transformKey,
        transformProp,
        transformDriven;
      for (i = 1; i <= group.numProperties && complete; i += 1) {
        if (items.length >= limits.vectorItems) {
          complete = false;
          return;
        }
        item = group.property(i);
        itemPath = path.concat([i]);
        entry = {
          path: itemPath,
          matchName: item.matchName,
          name: item.name,
          enabled: !!item.enabled
        };
        if (item.matchName === shapes.fill || item.matchName === shapes.stroke) {
          if (item.matchName === shapes.fill) {
            color = paintSnapshot(item, shapes.fillColor, 3, comp);
            opacity = paintSnapshot(item, shapes.fillOpacity, 0, comp);
            width = true;
          } else {
            color = paintSnapshot(item, shapes.strokeColor, 3, comp);
            opacity = paintSnapshot(item, shapes.strokeOpacity, 0, comp);
            width = paintSnapshot(item, shapes.strokeWidth, 0, comp);
            entry.width = width;
            entry.lineCap = enumSnapshot(
              item,
              shapes.strokeLineCap,
              contract.batch.strokeLineCaps,
              comp
            );
            entry.lineJoin = enumSnapshot(
              item,
              shapes.strokeLineJoin,
              contract.batch.strokeLineJoins,
              comp
            );
            entry.miterLimit = paintSnapshot(item, shapes.strokeMiterLimit, 0, comp);
            dashes = dashesSnapshot(item, comp);
            entry.dashes = dashes;
            if (!entry.lineCap || !entry.lineJoin || !entry.miterLimit || dashes === false) {
              complete = false;
              return;
            }
          }
          if (!color || !opacity || !width) {
            complete = false;
            return;
          }
          entry.color = color;
          entry.opacity = opacity;
          // D32: the fill rule follows color/opacity so the existing field
          // order of a fill item stays as it was before D32.
          if (item.matchName === shapes.fill) {
            fillRuleProp = item.property(shapes.fillRule);
            if (fillRuleProp) {
              fillRuleLabel = strokeName(contract.batch.fillRules, fillRuleProp.value);
              if (fillRuleLabel !== null) entry.fillRule = fillRuleLabel;
            }
          }
        } else if (
          item.matchName === shapes.gradientFill ||
          item.matchName === shapes.gradientStroke
        ) {
          var isGradStroke = item.matchName === shapes.gradientStroke,
            gSnap;
          gSnap = enumSnapshot(item, shapes.gradientType, contract.batch.gradientTypes, comp);
          if (gSnap) entry.type = gSnap;
          gSnap = paintSnapshot(item, shapes.gradientStart, 2, comp);
          if (gSnap) entry.start = gSnap;
          gSnap = paintSnapshot(item, shapes.gradientEnd, 2, comp);
          if (gSnap) entry.end = gSnap;
          gSnap = paintSnapshot(item, shapes.gradientHighlightLength, 0, comp);
          if (gSnap) entry.highlightLength = gSnap;
          gSnap = paintSnapshot(item, shapes.gradientHighlightAngle, 0, comp);
          if (gSnap) entry.highlightAngle = gSnap;
          gSnap = paintSnapshot(
            item,
            isGradStroke ? shapes.strokeOpacity : shapes.fillOpacity,
            0,
            comp
          );
          if (gSnap) entry.opacity = gSnap;
          if (isGradStroke) {
            gSnap = paintSnapshot(item, shapes.strokeWidth, 0, comp);
            if (gSnap) entry.width = gSnap;
            gSnap = enumSnapshot(item, shapes.strokeLineCap, contract.batch.strokeLineCaps, comp);
            if (gSnap) entry.lineCap = gSnap;
            gSnap = enumSnapshot(item, shapes.strokeLineJoin, contract.batch.strokeLineJoins, comp);
            if (gSnap) entry.lineJoin = gSnap;
            gSnap = paintSnapshot(item, shapes.strokeMiterLimit, 0, comp);
            if (gSnap) entry.miterLimit = gSnap;
          }
        } else if (item.matchName === shapes.rect) {
          color = paintSnapshot(item, shapes.rectRoundness, 0, comp);
          if (!color) {
            complete = false;
            return;
          }
          entry.roundness = color;
          size = paintSnapshot(item, shapes.rectSize, 2, comp);
          if (size) entry.size = size;
          pos = paintSnapshot(item, shapes.rectPosition, 2, comp);
          if (pos) entry.position = pos;
        } else if (item.matchName === shapes.ellipse) {
          size = paintSnapshot(item, shapes.ellipseSize, 2, comp);
          if (size) entry.size = size;
          pos = paintSnapshot(item, shapes.ellipsePosition, 2, comp);
          if (pos) entry.position = pos;
        } else if (item.matchName === shapes.polygon) {
          var starTypeProp = item.property(shapes.polygonType),
            starTypeLabel = starTypeProp
              ? strokeName(contract.batch.starTypes, starTypeProp.value)
              : null,
            snap;
          if (starTypeLabel !== null) entry.starType = starTypeLabel;
          snap = paintSnapshot(item, shapes.polygonPoints, 0, comp);
          if (snap) entry.points = snap;
          snap = paintSnapshot(item, shapes.polygonPosition, 2, comp);
          if (snap) entry.position = snap;
          snap = paintSnapshot(item, shapes.polygonRotation, 0, comp);
          if (snap) entry.rotation = snap;
          snap = paintSnapshot(item, shapes.polygonRadius, 0, comp);
          if (snap) entry.outerRadius = snap;
          snap = paintSnapshot(item, shapes.polygonRoundness, 0, comp);
          if (snap) entry.outerRoundness = snap;
          if (starTypeLabel === "star") {
            snap = paintSnapshot(item, shapes.starInnerRadius, 0, comp);
            if (snap) entry.innerRadius = snap;
            snap = paintSnapshot(item, shapes.starInnerRoundness, 0, comp);
            if (snap) entry.innerRoundness = snap;
          }
        } else if (item.matchName === shapes.pathGroup) {
          var pathSnap = pathSummarySnapshot(item, comp);
          if (pathSnap) entry.shape = pathSnap;
        } else if (item.matchName === shapes.trimPaths) {
          color = paintSnapshot(item, shapes.trimPathsStart, 0, comp);
          opacity = paintSnapshot(item, shapes.trimPathsEnd, 0, comp);
          width = paintSnapshot(item, shapes.trimPathsOffset, 0, comp);
          if (!color || !opacity || !width) {
            complete = false;
            return;
          }
          entry.start = color;
          entry.end = opacity;
          entry.offset = width;
        } else if (item.matchName === shapes.group) {
          // The group's driven transform fields, listed only while at least
          // one is driven (all seven take expressions, AE 2026).
          transformSpec = contract.batch.shapeGroupTransform;
          transformGroup = item.property(transformSpec.group);
          transformDriven = [];
          if (transformGroup)
            for (transformKey in transformSpec.fields)
              if (own(transformSpec.fields, transformKey)) {
                transformProp = transformGroup.property(transformSpec.fields[transformKey]);
                if (transformProp && transformProp.expressionEnabled)
                  transformDriven[transformDriven.length] = transformKey;
              }
          if (transformDriven.length > 0) entry.transformExpressions = transformDriven;
        } else {
          modifier = shapeModifier(item.matchName);
          if (modifier) entry.modifier = modifierSnapshot(item, modifier, comp);
        }
        items[items.length] = entry;
        if (item.matchName === shapes.group) {
          contents = item.property(shapes.contents);
          if (!contents || (itemPath.length >= limits.vectorDepth && contents.numProperties > 0)) {
            complete = false;
            return;
          }
          visit(contents, itemPath);
        }
      }
    }
    function visitKeyed(group, matchPath, itemPath, depth) {
      var i, j, prop, nextMatch, nextItem, propKeys, kEntry, rawVal;
      if (depth > limits.vectorDepth + 4 || keyedTruncated) return;
      for (i = 1; i <= group.numProperties; i += 1) {
        prop = group.property(i);
        if (!prop) continue;
        nextMatch = matchPath.concat([prop.matchName]);
        if (group.matchName === shapes.root || group.matchName === shapes.contents)
          nextItem = itemPath.concat([i]);
        else nextItem = itemPath;
        if (typeof PropertyType !== "undefined" && prop.propertyType === PropertyType.PROPERTY) {
          if (prop.numKeys > 0) {
            if (keyed.length >= contract.limits.inspectVectorKeyed) {
              keyedTruncated = true;
              return;
            }
            propKeys = [];
            for (j = 1; keysOmitted(prop) === 0 && j <= prop.numKeys; j += 1) {
              propKeys[propKeys.length] = keyEasing(prop, j, {
                timeSeconds: prop.keyTime(j),
                frame: prop.keyTime(j) / comp.frameDuration,
                value: shapePropertyValue(prop, prop.keyValue(j))
              });
            }
            try {
              rawVal = shapePropertyValue(prop, prop.value);
            } catch (valErr) {
              rawVal = null;
            }
            kEntry = {
              path: nextMatch,
              vectorPath: nextItem,
              name: prop.name,
              value: rawVal,
              keys: propKeys,
              expressionEnabled: !!prop.expressionEnabled
            };
            if (keysOmitted(prop) > 0) kEntry.keysOmitted = prop.numKeys;
            expressionMeta(prop, comp, kEntry, function (v) {
              return shapePropertyValue(prop, v);
            });
            keyed[keyed.length] = kEntry;
          }
        } else if (prop.numProperties > 0) {
          visitKeyed(prop, nextMatch, nextItem, depth + 1);
        }
      }
    }
    try {
      var rootGroup = layer.property(shapes.root);
      visit(rootGroup, []);
      if (complete && rootGroup) visitKeyed(rootGroup, [shapes.root], [], 0);
    } catch (vectorError) {
      if (vectorError && vectorError.agentCode === "LIMIT_EXCEEDED") throw vectorError;
      complete = false;
    }
    if (!complete) {
      items = [];
      keyed = [];
      keyedTruncated = false;
    }
    out = { complete: complete, items: items };
    if (keyed.length > 0) out.keyed = keyed;
    if (keyedTruncated) out.keyedTruncated = true;
    return out;
  }
  function hexColor(value) {
    var text = "#",
      i,
      part;
    for (i = 0; i < 3; i += 1) {
      part = Math.round(Math.max(0, Math.min(1, value[i])) * 255)
        .toString(16)
        .toUpperCase();
      if (part.length < 2) part = "0" + part;
      text += part;
    }
    return text;
  }
  // Effect values in their plan form (#RRGGBB, points, {id} or null for layers).
  function effectParamValue(property, value, comp) {
    var type = property.propertyValueType;
    if (type === PropertyValueType.COLOR) return hexColor(value);
    if (type === PropertyValueType.LAYER_INDEX) {
      if (!value || value < 1 || value > comp.numLayers) return null;
      return { id: comp.layer(value).id };
    }
    return propertyValue(value, 0);
  }
  function settableEffectParam(property) {
    var type = property.propertyValueType;
    return (
      type === PropertyValueType.OneD ||
      type === PropertyValueType.TwoD ||
      type === PropertyValueType.TwoD_SPATIAL ||
      type === PropertyValueType.ThreeD ||
      type === PropertyValueType.ThreeD_SPATIAL ||
      type === PropertyValueType.COLOR ||
      type === PropertyValueType.LAYER_INDEX
    );
  }
  function effectParams(group, comp, out) {
    var i, j, property, entry;
    for (i = 1; i <= group.numProperties; i += 1) {
      property = group.property(i);
      if (listed(contract.batch.effects.skippedGroups, property.matchName)) continue;
      if (property.propertyType !== PropertyType.PROPERTY) {
        effectParams(property, comp, out);
        continue;
      }
      if (!settableEffectParam(property)) continue;
      if (out.length >= contract.batch.limits.effectParams)
        fail("LIMIT_EXCEEDED", "An effect has too many parameters for inspection.");
      entry = {
        matchName: property.matchName,
        name: property.name,
        value: null,
        expressionEnabled: !!property.expressionEnabled,
        keys: []
      };
      try {
        entry.value = effectParamValue(property, property.value, comp);
      } catch (readError) {
        entry.value = null;
      }
      expressionMeta(property, comp, entry, function (v) {
        return effectParamValue(property, v, comp);
      });
      if (keysOmitted(property) > 0) entry.keysOmitted = property.numKeys;
      for (j = 1; keysOmitted(property) === 0 && j <= property.numKeys; j += 1)
        entry.keys[entry.keys.length] = keyEasing(property, j, {
          timeSeconds: property.keyTime(j),
          frame: property.keyTime(j) / comp.frameDuration,
          value: effectParamValue(property, property.keyValue(j), comp)
        });
      out[out.length] = entry;
    }
  }
  // Effects in native order; params only for allowlisted (catalog) effects.
  function effectSnapshot(layer, comp) {
    var parade,
      items = [],
      i,
      effect,
      params;
    if (layer instanceof CameraLayer || layer instanceof LightLayer) return null;
    parade = layer.property(contract.batch.effects.parade);
    if (!parade) return { complete: true, items: [] };
    if (parade.numProperties > contract.batch.limits.inspectEffects)
      return { complete: false, items: [] };
    for (i = 1; i <= parade.numProperties; i += 1) {
      effect = parade.property(i);
      params = null;
      if (listed(contract.batch.effects.matchNames, effect.matchName)) {
        params = [];
        effectParams(effect, comp, params);
      }
      items[items.length] = {
        index: i,
        matchName: effect.matchName,
        name: effect.name,
        enabled: !!effect.enabled,
        params: params
      };
    }
    return { complete: true, items: items };
  }
  function maskModeName(value) {
    var modes = contract.batch.masks.modes,
      key;
    for (key in modes) if (own(modes, key) && modes[key] === value) return key;
    return null;
  }
  function maskPathSnapshot(atom, comp) {
    var masks = contract.batch.masks,
      property = atom.property(masks.shape),
      shape,
      verts,
      snap;
    if (!property) return null;
    try {
      shape = property.value;
    } catch (shapeError) {
      shape = null;
    }
    verts = 0;
    if (shape && shape.vertices && typeof shape.vertices.length === "number")
      verts = shape.vertices.length;
    snap = {
      vertices: verts,
      closed: !!(shape && shape.closed),
      keyed: property.numKeys > 0,
      expressionEnabled: !!property.expressionEnabled
    };
    if (property.numKeys > 0) snap.keys = property.numKeys;
    if (shape && property.numKeys === 0 && !property.expressionEnabled)
      snap.hash = pathGeometryHash(shape);
    expressionMeta(property, comp, snap, function (v) {
      return shapePropertyValue(property, v);
    });
    return snap;
  }
  // Masks in native 1-based order; beyond inspectMasks, complete is false.
  function maskSnapshot(layer, comp) {
    var masks = contract.batch.masks,
      parade,
      items = [],
      i,
      atom;
    if (layer instanceof CameraLayer || layer instanceof LightLayer) return null;
    parade = layer.property(masks.parade);
    if (!parade) return { complete: true, items: [] };
    if (parade.numProperties > contract.batch.limits.inspectMasks)
      return { complete: false, items: [] };
    for (i = 1; i <= parade.numProperties; i += 1) {
      atom = parade.property(i);
      items[items.length] = {
        index: i,
        name: atom.name,
        mode: maskModeName(atom.maskMode),
        inverted: !!atom.inverted,
        path: maskPathSnapshot(atom, comp),
        feather: paintSnapshot(atom, masks.feather, 2, comp),
        opacity: paintSnapshot(atom, masks.opacity, 0, comp),
        expansion: paintSnapshot(atom, masks.expansion, 0, comp)
      };
    }
    return { complete: true, items: items };
  }
  function textJustification(value) {
    if (typeof ParagraphJustification === "undefined") return null;
    if (value === ParagraphJustification.LEFT_JUSTIFY) return "left";
    if (value === ParagraphJustification.CENTER_JUSTIFY) return "center";
    if (value === ParagraphJustification.RIGHT_JUSTIFY) return "right";
    return null;
  }
  function textDocSnapshot(doc) {
    var stroke = null;
    if (doc.applyStroke)
      stroke = {
        color: propertyValue(doc.strokeColor, 3),
        width:
          typeof doc.strokeWidth === "number" && isFinite(doc.strokeWidth) ? doc.strokeWidth : 0,
        overFill: !!doc.strokeOverFill
      };
    return {
      text: doc.text,
      font: doc.font,
      size: doc.fontSize,
      fill: doc.applyFill ? propertyValue(doc.fillColor, 3) : null,
      stroke: stroke,
      tracking: typeof doc.tracking === "number" && isFinite(doc.tracking) ? doc.tracking : null,
      justify: textJustification(doc.justification),
      leading: typeof doc.leading === "number" && isFinite(doc.leading) ? doc.leading : null,
      allCaps: !!doc.allCaps,
      smallCaps: !!doc.smallCaps,
      baselineShift:
        typeof doc.baselineShift === "number" && isFinite(doc.baselineShift)
          ? doc.baselineShift
          : null,
      applyStroke: !!doc.applyStroke
    };
  }
  // Stage 17 item 5 (D28): inspected text animators in native 1-based order.
  function propStateSnapshot(prop) {
    var value, numKeys, snap;
    if (!prop) return { value: null, keyed: false, expressionEnabled: false };
    try {
      value = prop.value;
      numKeys = typeof prop.numKeys === "number" ? prop.numKeys : 0;
      snap = {
        value: value instanceof Array ? value.slice(0) : value,
        keyed: numKeys > 0,
        expressionEnabled: !!prop.expressionEnabled
      };
      if (numKeys > 0) snap.keys = numKeys;
      return snap;
    } catch (error) {
      return { value: null, keyed: false, expressionEnabled: false };
    }
  }
  function enumNameOf(map, value) {
    var key;
    for (key in map) if (own(map, key) && map[key] === value) return key;
    return null;
  }
  // What an Expression selector has instead of Start/End/Offset: its own Based
  // On and the expression on its Amount, bounded like expressionMeta's text.
  function expressionSelectorSnapshot(sel, target) {
    var A = contract.batch.textAnimators,
      type,
      amount;
    try {
      type = sel.property(A.type);
      if (type) target.basedOn = enumNameOf(A.basedOnByName, type.value);
    } catch (typeError) {}
    try {
      amount = sel.property(A.expressionAmount);
      if (amount && amount.expressionEnabled && typeof amount.expression === "string") {
        target.expressionText = amount.expression.substr(0, contract.batch.expressions.inspectText);
        target.expressionLength = amount.expression.length;
      }
      if (amount && typeof amount.expressionError === "string" && amount.expressionError !== "")
        target.expressionError = amount.expressionError.substr(0, 500);
    } catch (amountError) {}
  }
  function textAnimatorsSnapshot(layer) {
    var A = contract.batch.textAnimators,
      group = layer.property(A.textGroup),
      parade = group ? group.property(A.parade) : null,
      items = [],
      i,
      j,
      atom,
      sels,
      sel,
      advanced,
      props,
      prop,
      properties,
      selectors,
      propKey,
      basedOn,
      units,
      shape,
      useIndex,
      startKey,
      endKey,
      offsetKey;
    if (!parade) return { complete: true, items: [] };
    if (parade.numProperties > contract.batch.limits.inspectTextAnimators)
      return { complete: false, items: [] };
    for (i = 1; i <= parade.numProperties; i += 1) {
      atom = parade.property(i);
      properties = {};
      props = atom ? atom.property(A.propsGroup) : null;
      if (props)
        for (j = 1; j <= props.numProperties; j += 1) {
          prop = props.property(j);
          for (propKey in A.props)
            // Every possible animator property exists natively; only an
            // added one can take an expression (AE 26.5.4 probed).
            if (
              own(A.props, propKey) &&
              A.props[propKey] === prop.matchName &&
              prop.canSetExpression === true
            ) {
              properties[propKey] = propStateSnapshot(prop);
              // Fill Color is an AE colour value [r, g, b, a]; report RGB.
              if (
                propKey === "fillColor" &&
                properties[propKey].value instanceof Array &&
                properties[propKey].value.length > 3
              )
                properties[propKey].value = properties[propKey].value.slice(0, 3);
            }
        }
      selectors = [];
      sels = atom ? atom.property(A.selectors) : null;
      if (sels)
        for (j = 1; j <= sels.numProperties; j += 1) {
          sel = sels.property(j);
          advanced = sel ? sel.property(A.advanced) : null;
          basedOn = null;
          units = null;
          shape = null;
          if (advanced) {
            try {
              basedOn = enumNameOf(A.basedOnByName, advanced.property(A.type).value);
            } catch (eType) {}
            try {
              units = enumNameOf(A.unitsByName, advanced.property(A.units).value);
            } catch (eUnits) {}
            try {
              shape = enumNameOf(A.shapesByName, advanced.property(A.shape).value);
            } catch (eShape) {}
          }
          useIndex = units === "index";
          startKey = useIndex ? A.indexStart : A.start;
          endKey = useIndex ? A.indexEnd : A.end;
          offsetKey = useIndex ? A.indexOffset : A.offset;
          selectors[selectors.length] = {
            index: j,
            // Based On is "ADBE Text Range Type2" (1-4); Units (1 percentage /
            // 2 index) decides which Start/End/Offset family is hidden.
            basedOn: basedOn,
            units: units,
            shape: shape,
            start: propStateSnapshot(sel ? sel.property(startKey) : null),
            end: propStateSnapshot(sel ? sel.property(endKey) : null),
            offset: propStateSnapshot(sel ? sel.property(offsetKey) : null)
          };
          if (sel && sel.matchName === A.expressionSelector)
            expressionSelectorSnapshot(sel, selectors[selectors.length - 1]);
        }
      items[items.length] = {
        index: i,
        name: atom ? atom.name : "",
        properties: properties,
        selectors: selectors
      };
    }
    return { complete: true, items: items };
  }
  function strokePositionName(value) {
    var positions = contract.batch.layerStyles.strokePositions,
      key;
    for (key in positions) if (own(positions, key) && positions[key] === value) return key;
    return null;
  }
  // Text of a style property value for the animation digest below.
  function styleValueText(value) {
    var parts, i;
    if (value instanceof Array) {
      parts = [];
      for (i = 0; i < value.length; i += 1) parts[parts.length] = styleValueText(value[i]);
      return "[" + parts.join(",") + "]";
    }
    return String(value);
  }
  // A string digest of a style property's key times+values, or of its
  // expression text: the shown state compares this instead of the value read
  // at the current time, so moving the playhead is not a change.
  function stylePropDigest(prop) {
    var text = "",
      k,
      keys = prop.numKeys;
    for (k = 1; k <= keys; k += 1)
      text += prop.keyTime(k) + "=" + styleValueText(prop.keyValue(k)) + ";";
    if (prop.expressionEnabled) {
      try {
        text += "expr:" + String(prop.expression);
      } catch (expressionError) {
        text += "expr:?";
      }
    }
    return revisionHash(text);
  }
  // Compact summary of enabled layer styles under "ADBE Layer Styles".
  function layerStylesSnapshot(layer) {
    var ls = contract.batch.layerStyles,
      group,
      styles = {},
      count = 0,
      styleKey,
      spec,
      styleGroup,
      entry,
      propKey,
      propSpec,
      prop,
      val;
    if (layer instanceof CameraLayer || layer instanceof LightLayer) return null;
    try {
      group = layer.property(ls.group);
    } catch (groupError) {
      return null;
    }
    if (!group) return null;
    for (styleKey in ls.inspect) {
      if (!own(ls.inspect, styleKey)) continue;
      spec = ls.inspect[styleKey];
      try {
        styleGroup = group.property(spec.matchName);
      } catch (styleErr) {
        styleGroup = null;
      }
      if (!styleGroup || !styleGroup.canSetEnabled || !styleGroup.enabled) continue;
      entry = { enabled: true };
      for (propKey in spec.props) {
        if (!own(spec.props, propKey)) continue;
        propSpec = spec.props[propKey];
        try {
          prop = styleGroup.property(propSpec.matchName);
          if (!prop) continue;
          val = prop.value;
          if (propSpec.type === "color") entry[propKey] = hexColor(val);
          else if (propSpec.type === "strokePosition") entry[propKey] = strokePositionName(val);
          // Boolean-style flags are native OneD 0/1 numbers (D31, AE 26.5).
          else if (propSpec.type === "boolean") entry[propKey] = val === 1 || val === true;
          else entry[propKey] = propertyValue(val, 0);
          // A keyed or expression-driven property reads at the current time;
          // its animation digest travels with the entry instead.
          if (prop.numKeys > 0 || prop.expressionEnabled) {
            if (!entry.animated) entry.animated = {};
            entry.animated[propKey] = stylePropDigest(prop);
          }
        } catch (propErr) {
          entry[propKey] = null;
        }
      }
      styles[styleKey] = entry;
      count += 1;
    }
    if (count === 0) return null;
    return styles;
  }
  function layerDetail(layer, comp) {
    var result = layerSummary(layer),
      properties = [],
      counts,
      i,
      k,
      maxTextKeys,
      keyTime,
      keySnap,
      snapshot,
      source,
      doc,
      bounds,
      styles,
      optSpec,
      lightTypeName;
    for (i = 0; i < readPaths.length; i += 1) {
      snapshot = propertySnapshot(layer, readPaths[i], comp);
      if (!snapshot) continue;
      properties[properties.length] = snapshot;
      // D27: while Position is separated its X/Y children (and Z on 3D
      // layers, cameras and lights) are real properties; inspect them so
      // their values and keys are seen.
      if (snapshot.path[1] === "ADBE Position" && snapshot.dimensionsSeparated)
        for (k = 0; k < contract.batch.separatedProperties.length; k += 1) {
          if (k === 2 && !spatialLayer(layer)) continue;
          snapshot = propertySnapshot(layer, contract.batch.separatedProperties[k].path, comp);
          if (snapshot) properties[properties.length] = snapshot;
        }
    }
    // AE keeps these on 2D layers too, but hidden and unwritable.
    if (spatialLayer(layer))
      for (i = 0; i < contract.batch.threeDProperties.length; i += 1) {
        snapshot = propertySnapshot(layer, contract.batch.threeDProperties[i].path, comp);
        if (snapshot) properties[properties.length] = snapshot;
      }
    // The light type name (environment lights inspect but cannot be created).
    lightTypeName = null;
    if (layer instanceof LightLayer && typeof LightType !== "undefined") {
      lightTypeName = enumName(contract.batch.lightTypes, LightType, layer.lightType);
      if (
        lightTypeName === null &&
        typeof LightType.ENVIRONMENT !== "undefined" &&
        layer.lightType === LightType.ENVIRONMENT
      )
        lightTypeName = "environment";
    }
    result.lightType = layer instanceof LightLayer ? lightTypeName : null;
    if (layer instanceof CameraLayer) {
      result.oneNode = false;
      if (typeof AutoOrientType !== "undefined" && typeof layer.autoOrient !== "undefined")
        result.oneNode = layer.autoOrient === AutoOrientType[contract.batch.autoOrient.off];
    } else result.oneNode = null;
    // Camera and light options list every visible one; material options on 3D
    // AV layers list only when they differ from the default, are keyed or
    // carry an expression (core treats an absent one as the default, unkeyed).
    if (layer instanceof CameraLayer || layer instanceof LightLayer) {
      for (i = 0; i < contract.batch.optionProperties.length; i += 1) {
        optSpec = contract.batch.optionProperties[i];
        if (optSpec.on === "material") continue;
        if (optSpec.on === "camera" && !(layer instanceof CameraLayer)) continue;
        if (optSpec.on === "light" && !(layer instanceof LightLayer)) continue;
        if (own(optSpec, "lights") && !listed(optSpec.lights, lightTypeName)) continue;
        snapshot = optionSnapshot(layer, optSpec, comp);
        if (snapshot) properties[properties.length] = snapshot;
      }
    } else if (isAvLayer(layer) && layer.threeDLayer) {
      for (i = 0; i < contract.batch.optionProperties.length; i += 1) {
        optSpec = contract.batch.optionProperties[i];
        if (optSpec.on !== "material") continue;
        snapshot = optionSnapshot(layer, optSpec, comp);
        if (!snapshot) continue;
        if (
          snapshot.value === optSpec["default"] &&
          snapshot.keys.length === 0 &&
          !own(snapshot, "keysOmitted") &&
          !snapshot.expressionEnabled
        )
          continue;
        properties[properties.length] = snapshot;
      }
    }
    if (layer instanceof TextLayer || layer instanceof ShapeLayer) {
      try {
        bounds = layer.sourceRectAtTime(comp.time, false);
        result.sourceRect = {
          left: bounds.left,
          top: bounds.top,
          width: bounds.width,
          height: bounds.height
        };
      } catch (boundsError) {
        bounds = null;
        result.sourceRect = null;
      }
    }
    if (layer instanceof TextLayer) {
      source = layer.property("ADBE Text Properties").property("ADBE Text Document");
      doc = source.value;
      result.text = textDocSnapshot(doc);
      result.text.inkWidth = bounds ? bounds.width : null;
      result.text.inkHeight = bounds ? bounds.height : null;
      expressionMeta(source, comp, result.text, function (v) {
        return propertyValue(v, 0);
      });
      if (source.numKeys > 0) {
        maxTextKeys = contract.limits.inspectTextKeys;
        result.text.keys = [];
        for (k = 1; k <= source.numKeys && k <= maxTextKeys; k += 1) {
          keyTime = source.keyTime(k);
          keySnap = textDocSnapshot(source.keyValue(k));
          keySnap.timeSeconds = keyTime;
          keySnap.frame = keyTime / comp.frameDuration;
          result.text.keys[result.text.keys.length] = keySnap;
        }
        if (source.numKeys > maxTextKeys) result.text.keysTruncated = true;
      }
      properties[properties.length] = propertySnapshot(
        layer,
        ["ADBE Text Properties", "ADBE Text Document"],
        comp
      );
    }
    result.properties = properties;
    counts = markerCounts(layer.property("ADBE Marker"));
    result.markers = counts.total;
    result.ownedMarkers = counts.owned;
    result.vectors = null;
    if (layer instanceof ShapeLayer) result.vectors = vectorSnapshot(layer, comp);
    result.effects = effectSnapshot(layer, comp);
    result.maskItems = maskSnapshot(layer, comp);
    // Stage 17 item 5 (D28): text layers only; null for every other type.
    result.textAnimators = layer instanceof TextLayer ? textAnimatorsSnapshot(layer) : null;
    styles = layerStylesSnapshot(layer);
    if (styles) result.styles = styles;
    if (isAvLayer(layer) && typeof layer.canSetCollapseTransformation === "boolean")
      result.canSetCollapseTransformation = layer.canSetCollapseTransformation;
    // Native switches the plan operations address (D27, D30): auto-orient by
    // contract name (null when the layer cannot report it), stretch percent
    // and the Time Remap switch.
    result.autoOrient =
      typeof AutoOrientType !== "undefined" && typeof layer.autoOrient !== "undefined"
        ? enumName(contract.batch.autoOrient, AutoOrientType, layer.autoOrient)
        : null;
    result.stretch = typeof layer.stretch === "number" ? layer.stretch : 100;
    result.timeRemap = typeof layer.timeRemapEnabled === "boolean" ? layer.timeRemapEnabled : false;
    return result;
  }
  function status() {
    // While a project closes or opens, AE invalidates wrappers mid-read
    // ("Object is invalid"). Every live read is guarded, so status answers
    // anyway: what cannot be read reports null, or false/0 for a flag or
    // count, instead of throwing HOST_EXCEPTION.
    var methods = [],
      installPath = null,
      key;
    function guarded(fallback, readValue) {
      try {
        var value = readValue();
        return value === undefined || value === null ? fallback : value;
      } catch (readError) {
        return fallback;
      }
    }
    var p = guarded(null, function () {
      return app.project;
    });
    try {
      if (Folder.appPackage && Folder.appPackage.fsName) {
        installPath = Folder.appPackage.fsName;
        if (
          /\.app$/i.test(installPath) &&
          Folder.appPackage.parent &&
          Folder.appPackage.parent.fsName
        )
          installPath = Folder.appPackage.parent.fsName;
      }
    } catch (installError) {
      installPath = null;
    }
    for (key in contract.methods) if (own(contract.methods, key)) methods[methods.length] = key;
    return {
      aeVersion: guarded(null, function () {
        return app.version;
      }),
      projectOpen: !!p,
      projectItems: guarded(0, function () {
        return p ? p.numItems : 0;
      }),
      renderQueueItems: guarded(0, function () {
        return p ? p.renderQueue.numItems : 0;
      }),
      unsavedChanges: guarded(false, function () {
        return p ? !!p.dirty : false;
      }),
      projectFilePresent: guarded(false, function () {
        return p ? !!p.file : false;
      }),
      projectRevision: guarded(null, function () {
        return p && integer(p.revision, 0) ? p.revision : null;
      }),
      expressionEngine: expressionEngineName(p),
      installPath: installPath,
      activeComp: guarded(null, function () {
        var item = p ? p.activeItem : null;
        return item instanceof CompItem ? compSummary(item) : null;
      }),
      hostMethods: methods
    };
  }
  function inspectProject() {
    var p = project();
    return { itemCount: p.numItems, activeItemId: p.activeItem ? p.activeItem.id : null };
  }
  function inspectComp(params) {
    var comp = getComp(params.compId),
      layers = [],
      summary,
      counts,
      i;
    if (comp.numLayers > contract.limits.inspectLayers)
      fail("LIMIT_EXCEEDED", "Comp exceeds the current inspection limit.");
    for (i = 1; i <= comp.numLayers; i += 1) layers[layers.length] = layerSummary(comp.layer(i));
    summary = compSummary(comp);
    // Counts only; kept out of compSummary so the revision signature ignores them.
    counts = markerCounts(comp.markerProperty);
    summary.compMarkers = counts.total;
    summary.ownedMarkers = counts.owned;
    // Same reason as the counts: pixelAspect stays out of compSummary, so the
    // revision signature is unchanged.
    if (typeof comp.pixelAspect === "number") summary.pixelAspect = comp.pixelAspect;
    return { comp: summary, layers: layers };
  }
  // Checkpoints (0.10): the saved file and whether the project moved on since.
  function projectFile() {
    var p = project();
    return { projectPath: p.file ? p.file.fsName : null, unsavedChanges: !!p.dirty };
  }
  // Video export (0.10): what aerender needs, read-only; compId optional like
  // inspectComp (the active comp). sameNameComps counts the comps with exactly
  // this name: aerender finds comps by name only, so 1 means unique.
  function exportInfo(params) {
    var comp = getComp(params.compId),
      p = project(),
      same = 0,
      i,
      item;
    for (i = 1; i <= p.numItems; i += 1) {
      item = p.item(i);
      if (item instanceof CompItem && item.name === comp.name) same += 1;
    }
    return {
      projectPath: p.file ? p.file.fsName : null,
      unsavedChanges: !!p.dirty,
      comp: {
        id: comp.id,
        name: comp.name,
        width: comp.width,
        height: comp.height,
        frameRate: comp.frameRate,
        durationFrames: Math.round(comp.duration / comp.frameDuration)
      },
      // Minimal stubs omit displayStartTime; AE always reports it.
      displayStartFrame:
        typeof comp.displayStartTime === "number"
          ? Math.round(comp.displayStartTime / comp.frameDuration)
          : 0,
      sameNameComps: same
    };
  }
  function inspectLayers(params) {
    var comp = getComp(params.compId),
      layers = [],
      ids = params.layerIds,
      hasMeasure = own(params, "measureFrame"),
      measureTime = 0,
      i,
      layer,
      detail,
      selected;
    if (typeof project().layerByID !== "function")
      fail("UNSUPPORTED", "Native layer ID lookup is unavailable.");
    if (hasMeasure) {
      measureTime = params.measureFrame * comp.frameDuration;
      if (measureTime >= comp.duration - 0.0000001)
        fail("INVALID_VALUE", "Measure frame must be inside the comp duration.");
    }
    if (typeof ids === "undefined") {
      ids = [];
      selected = comp.selectedLayers;
      for (i = 0; i < selected.length; i += 1) ids[ids.length] = selected[i].id;
    }
    if (ids.length > contract.limits.inspectLayers)
      fail("LIMIT_EXCEEDED", "Too many layers for detailed inspection.");
    for (i = 0; i < ids.length; i += 1) {
      layer = project().layerByID(ids[i]);
      if (!layer || !layer.containingComp || layer.containingComp.id !== comp.id)
        fail("LAYER_NOT_FOUND", "A requested layer is missing from the target comp.");
      try {
        detail = layerDetail(layer, comp);
      } catch (detailError) {
        // A refusal names its layer: the request may list a thousand of them.
        if (detailError && detailError.agentCode === "LIMIT_EXCEEDED")
          detailError.description += " Layer " + layer.id + ' ("' + layer.name + '").';
        throw detailError;
      }
      if (hasMeasure) detail.world = measureLayerWorld(layer, measureTime);
      if (params.pathPoints === true) detail.paths = pathPointsSnapshot(layer, comp);
      layers[layers.length] = detail;
    }
    return { compId: comp.id, layers: layers };
  }
  function roundedPoints(points) {
    var out = [],
      i;
    for (i = 0; i < points.length; i += 1)
      out[i] = [Math.round(points[i][0] * 10000) / 10000, Math.round(points[i][1] * 10000) / 10000];
    return out;
  }
  // The geometry setShapeGeometry, createShape and mask paths take.
  function pathGeometry(shape) {
    return {
      vertices: roundedPoints(shape.vertices),
      inTangents: roundedPoints(shape.inTangents),
      outTangents: roundedPoints(shape.outTangents),
      closed: !!shape.closed
    };
  }
  // Points of every shape path and mask path of a layer, in stacking order.
  // A path past the per-layer point budget keeps its entry with omitted: true.
  function pathPointsSnapshot(layer, comp) {
    var shapes = contract.batch.shapes,
      masks = contract.batch.masks,
      limits = contract.batch.limits,
      budget = limits.pathPoints,
      visited = 0,
      out = { complete: true, items: [] },
      parade,
      i;
    function add(property, entry) {
      var values = [],
        total = 0,
        k;
      out.items[out.items.length] = entry;
      entry.expressionEnabled = !!property.expressionEnabled;
      try {
        if (property.numKeys > 0) {
          for (k = 1; k <= property.numKeys && total <= budget; k += 1) {
            values[values.length] = property.keyValue(k);
            total += values[values.length - 1].vertices.length;
          }
        } else {
          values[0] = property.value;
          total = values[0].vertices.length;
        }
        if (total <= budget) {
          for (k = 0; k < values.length; k += 1) values[k] = pathGeometry(values[k]);
          if (property.numKeys > 0) {
            entry.keys = [];
            for (k = 0; k < values.length; k += 1)
              entry.keys[k] = {
                frame: Math.round((property.keyTime(k + 1) / comp.frameDuration) * 1000) / 1000,
                value: values[k]
              };
          } else entry.value = values[0];
          budget -= total;
          return;
        }
      } catch (readError) {
        entry.unreadable = true;
      }
      entry.omitted = true;
      out.complete = false;
    }
    function visit(group, path) {
      var j, item, contents, property;
      for (j = 1; j <= group.numProperties; j += 1) {
        visited += 1;
        if (visited > limits.vectorItems || path.length >= limits.vectorDepth) {
          out.complete = false;
          return;
        }
        item = group.property(j);
        if (item.matchName === shapes.pathGroup) {
          property = item.property(shapes.pathValue);
          if (property) add(property, { vector: path.concat([j]) });
        } else if (item.matchName === shapes.group) {
          contents = item.property(shapes.contents);
          if (contents) visit(contents, path.concat([j]));
        }
      }
    }
    if (layer instanceof ShapeLayer) visit(layer.property(shapes.root), []);
    parade = layer.property(masks.parade);
    if (parade)
      for (i = 1; i <= parade.numProperties; i += 1)
        add(parade.property(i).property(masks.shape), { mask: i });
    return out;
  }
  // Read-only structure for ae_explain_comp: everything a plan cannot see in
  // inspectLayers, bounded per layer. Display names are hints; matchNames identify.
  function explainProperties(group, path, out) {
    var limits = contract.limits,
      i,
      property,
      name,
      text;
    for (i = 1; i <= group.numProperties; i += 1) {
      try {
        property = group.property(i);
      } catch (readError) {
        out.incomplete = true;
        continue;
      }
      if (!property) continue;
      name = path.concat([property.name]);
      if (property.propertyType === PropertyType.PROPERTY) {
        if (property.matchName === "ADBE Marker") continue;
        if (property.numKeys > 0) {
          if (out.keyed.length < limits.explainKeyed)
            out.keyed[out.keyed.length] = {
              path: name,
              matchName: property.matchName,
              keys: property.numKeys
            };
          else out.truncated = true;
        }
        if (property.canSetExpression && property.expressionEnabled) {
          text = String(property.expression);
          if (out.expressions.length < limits.explainExpressions)
            out.expressions[out.expressions.length] = {
              path: name,
              matchName: property.matchName,
              expression: text.substr(0, limits.explainExpressionText),
              expressionTruncated: text.length > limits.explainExpressionText
            };
          else out.truncated = true;
        }
      } else if (property.numProperties > 0) explainProperties(property, name, out);
    }
  }
  function explainLayer(layer, comp) {
    var result = layerSummary(layer),
      walk = { keyed: [], expressions: [], truncated: false, incomplete: false },
      effects = [],
      counts,
      group,
      source,
      i;
    result.inFrame = layer.inPoint / comp.frameDuration;
    result.outFrame = layer.outPoint / comp.frameDuration;
    result.startFrame = layer.startTime / comp.frameDuration;
    result.flags = {
      guide: !!layer.guideLayer,
      shy: !!layer.shy,
      solo: !!layer.solo,
      stretch: typeof layer.stretch === "number" ? layer.stretch : 100,
      timeRemap: !!layer.timeRemapEnabled,
      collapse: !!layer.collapseTransformation,
      motionBlur: !!layer.motionBlur
    };
    result.source = null;
    source = layer.source;
    if (source) {
      result.source = { id: source.id, name: source.name, kind: "footage" };
      if (source instanceof CompItem) {
        result.source.kind = "comp";
        result.source.layerCount = source.numLayers;
      } else if (source.mainSource instanceof SolidSource) result.source.kind = "solid";
    }
    group = layer.property("ADBE Effect Parade");
    if (group)
      for (i = 1; i <= group.numProperties; i += 1)
        effects[effects.length] = {
          index: i,
          matchName: group.property(i).matchName,
          name: group.property(i).name,
          enabled: !!group.property(i).enabled
        };
    result.effects = effects;
    group = layer.property("ADBE Mask Parade");
    result.masks = group ? group.numProperties : 0;
    counts = markerCounts(layer.property("ADBE Marker"));
    result.markers = counts.total;
    result.ownedMarkers = counts.owned;
    explainProperties(layer, [], walk);
    result.keyed = walk.keyed;
    result.expressions = walk.expressions;
    result.truncated = walk.truncated;
    result.incomplete = walk.incomplete;
    return result;
  }
  function explainLayers(params) {
    var comp = getComp(params.compId),
      offset = params.offset || 0,
      limit = params.limit || contract.limits.explainPage,
      layers = [],
      i;
    if (comp.numLayers > contract.limits.inspectLayers)
      fail("LIMIT_EXCEEDED", "Comp exceeds the current inspection limit.");
    for (i = offset + 1; i <= comp.numLayers && layers.length < limit; i += 1)
      layers[layers.length] = explainLayer(comp.layer(i), comp);
    return { compId: comp.id, layerCount: comp.numLayers, offset: offset, layers: layers };
  }
  // 2D affine [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f.
  function multiply(m, n) {
    return [
      m[0] * n[0] + m[2] * n[1],
      m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3],
      m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4],
      m[1] * n[4] + m[3] * n[5] + m[5]
    ];
  }
  function evaluated(group, name, time) {
    var property = group.property(name);
    return property ? property.valueAtTime(time, false) : null;
  }
  // AE turns an auto-orient-along-path layer along its motion path only while
  // its Position moves (keyed or expression-driven, X/Y also when separated).
  // The static 2D matrix below ignores that rotation, so such a link has no
  // matrix; callers fall back to the native projection or report null.
  function turnsAlongPath(layer) {
    var group, pos, px, py;
    if (typeof AutoOrientType === "undefined" || typeof layer.autoOrient === "undefined")
      return false;
    if (layer.autoOrient !== AutoOrientType[contract.batch.autoOrient.alongPath]) return false;
    group = layer.property("ADBE Transform Group");
    pos = group ? group.property("ADBE Position") : null;
    if (!pos) return false;
    if (pos.numKeys > 0 || pos.expressionEnabled) return true;
    if (pos.dimensionsSeparated) {
      px = group.property("ADBE Position_0");
      py = group.property("ADBE Position_1");
      if (px && (px.numKeys > 0 || px.expressionEnabled)) return true;
      if (py && (py.numKeys > 0 || py.expressionEnabled)) return true;
    }
    return false;
  }
  // Layer space -> comp space through the parent chain; null for 3D links.
  function layerMatrix(layer, time, depth) {
    var group = layer.property("ADBE Transform Group"),
      anchor,
      position,
      scale,
      angle,
      cos,
      sin,
      sx,
      sy,
      local;
    if (layer.threeDLayer || depth > contract.limits.inspectLayers) return null;
    if (turnsAlongPath(layer)) return null;
    if (!group) return null;
    anchor = evaluated(group, "ADBE Anchor Point", time);
    position = group.property("ADBE Position");
    if (!position) return null;
    if (position.dimensionsSeparated)
      position = [
        evaluated(group, "ADBE Position_0", time),
        evaluated(group, "ADBE Position_1", time)
      ];
    else position = position.valueAtTime(time, false);
    scale = evaluated(group, "ADBE Scale", time);
    angle = evaluated(group, "ADBE Rotate Z", time);
    // Cameras and lights lack Anchor Point/Scale: no 2D matrix, so no bounds.
    if (!anchor || !position || !scale || angle === null || angle === undefined) return null;
    if (
      position[0] === null ||
      position[0] === undefined ||
      position[1] === null ||
      position[1] === undefined
    )
      return null;
    angle = (angle * Math.PI) / 180;
    cos = Math.cos(angle);
    sin = Math.sin(angle);
    sx = scale[0] / 100;
    sy = scale[1] / 100;
    local = multiply(
      [cos, sin, -sin, cos, position[0], position[1]],
      [sx, 0, 0, sy, -anchor[0] * sx, -anchor[1] * sy]
    );
    if (!layer.parent) return local;
    group = layerMatrix(layer.parent, time, depth + 1);
    return group ? multiply(group, local) : null;
  }
  function layerRect(layer, time) {
    var rect;
    if (layer instanceof TextLayer || layer instanceof ShapeLayer) {
      rect = layer.sourceRectAtTime(time, false);
      return [rect.left, rect.top, rect.left + rect.width, rect.top + rect.height];
    }
    if (layer.nullLayer || !layer.source) return null;
    return [0, 0, layer.source.width, layer.source.height];
  }
  function layerInkRect(layer, time) {
    var rect;
    if (
      layer.nullLayer ||
      !(layer instanceof AVLayer || layer instanceof TextLayer || layer instanceof ShapeLayer)
    )
      return null;
    if (typeof layer.sourceRectAtTime === "function") {
      try {
        rect = layer.sourceRectAtTime(time, false);
        if (rect && typeof rect.left === "number" && typeof rect.width === "number")
          return [rect.left, rect.top, rect.left + rect.width, rect.top + rect.height];
      } catch (rectErr) {}
    }
    if (!layer.source) return null;
    return [0, 0, layer.source.width, layer.source.height];
  }
  function layerWorldAnchor(layer, time) {
    var matrix = layerMatrix(layer, time, 0),
      group,
      anchor;
    if (!matrix) return null;
    group = layer.property("ADBE Transform Group");
    if (!group) return null;
    anchor = evaluated(group, "ADBE Anchor Point", time);
    if (!anchor || anchor.length < 2) return null;
    return [
      matrix[0] * anchor[0] + matrix[2] * anchor[1] + matrix[4],
      matrix[1] * anchor[0] + matrix[3] * anchor[1] + matrix[5]
    ];
  }
  // Comp-space corner box of a layer-space rect through a 2D matrix:
  // [left, top, right, bottom].
  function cornerBox(matrix, rect) {
    var corners = [rect[0], rect[1], rect[2], rect[1], rect[2], rect[3], rect[0], rect[3]],
      box = null,
      k,
      x,
      y;
    for (k = 0; k < 8; k += 2) {
      x = matrix[0] * corners[k] + matrix[2] * corners[k + 1] + matrix[4];
      y = matrix[1] * corners[k] + matrix[3] * corners[k + 1] + matrix[5];
      if (!box) box = [x, y, x, y];
      else
        box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    }
    return box;
  }
  function measureLayerWorld(layer, time) {
    var matrix, rect, group, anchor, box;
    matrix = layerMatrix(layer, time, 0);
    if (!matrix) return null;
    rect = layerInkRect(layer, time);
    if (!rect) return null;
    group = layer.property("ADBE Transform Group");
    if (!group) return null;
    anchor = evaluated(group, "ADBE Anchor Point", time);
    if (!anchor || anchor.length < 2) return null;
    box = cornerBox(matrix, rect);
    return {
      box: [box[0], box[1], box[2] - box[0], box[3] - box[1]],
      anchor: [
        matrix[0] * anchor[0] + matrix[2] * anchor[1] + matrix[4],
        matrix[1] * anchor[0] + matrix[3] * anchor[1] + matrix[5]
      ]
    };
  }
  // Read-only geometry/visibility per layer and frame for post-apply checks.
  function checkLayers(params) {
    var comp = getComp(params.compId),
      layers = [],
      i,
      j,
      layer,
      frames,
      time,
      matrix,
      rect,
      box,
      source,
      inStart,
      inEnd,
      fileFootage,
      maxScale,
      drawn;
    for (i = 0; i < params.frames.length; i += 1)
      if (params.frames[i] * comp.frameDuration >= comp.duration - 0.0000001)
        fail("INVALID_VALUE", "Check frames must be inside the comp duration.");
    for (i = 0; i < params.layerIds.length; i += 1) {
      layer = project().layerByID(params.layerIds[i]);
      if (!layer || !layer.containingComp || layer.containingComp.id !== comp.id) {
        layers[layers.length] = { id: params.layerIds[i], missing: true };
        continue;
      }
      frames = [];
      inStart = Math.min(layer.inPoint, layer.outPoint);
      inEnd = Math.max(layer.inPoint, layer.outPoint);
      // Drawn scale is measured for file footage only: solids, comps,
      // placeholders and collapse-transformed layers scale cleanly.
      fileFootage =
        layer instanceof AVLayer &&
        layer.source &&
        typeof FileSource !== "undefined" &&
        layer.source.mainSource instanceof FileSource &&
        !layer.collapseTransformation;
      maxScale = null;
      for (j = 0; j < params.frames.length; j += 1) {
        time = params.frames[j] * comp.frameDuration;
        box = null;
        if (layer instanceof AVLayer || layer instanceof TextLayer || layer instanceof ShapeLayer) {
          matrix = layerMatrix(layer, time, 0);
          rect = layerRect(layer, time);
          if (matrix && rect) box = cornerBox(matrix, rect);
          if (fileFootage && matrix && time >= inStart && time < inEnd) {
            // The 2D matrix column lengths are the drawn scale over source pixels.
            drawn = Math.max(
              Math.sqrt(matrix[0] * matrix[0] + matrix[1] * matrix[1]),
              Math.sqrt(matrix[2] * matrix[2] + matrix[3] * matrix[3])
            );
            if (maxScale === null || drawn > maxScale) maxScale = drawn;
          }
        }
        frames[frames.length] = {
          frame: params.frames[j],
          inRange: time >= inStart && time < inEnd,
          opacity: evaluated(layer.property("ADBE Transform Group"), "ADBE Opacity", time),
          bounds: box
        };
        if (layer instanceof TextLayer) {
          source = layer.property("ADBE Text Properties").property("ADBE Text Document");
          frames[frames.length - 1].emptyText = !/\S/.test(source.valueAtTime(time, false).text);
        }
      }
      layers[layers.length] = {
        id: layer.id,
        name: layer.name,
        type: kind(layer),
        enabled: !!layer.enabled,
        threeD: !!layer.threeDLayer,
        maxScale: maxScale,
        frames: frames
      };
    }
    return { compId: comp.id, width: comp.width, height: comp.height, layers: layers };
  }
  // Transform properties whose hold keys and expressions move a layer.
  var MOTION_TRANSFORM_PROPS = [
    "ADBE Anchor Point",
    "ADBE Position",
    "ADBE Position_0",
    "ADBE Position_1",
    "ADBE Scale",
    "ADBE Rotate Z",
    "ADBE Opacity"
  ];
  // Motion sampling stops after this budget; unfinished layers are dropped.
  var MOTION_BUDGET_MS = 3000;
  function round3(value) {
    return typeof value === "number" ? Math.round(value * 1000) / 1000 : null;
  }
  // Read-only per-frame motion samples over a frame range (post-apply checks).
  function sampleMotion(params) {
    var comp = getComp(params.compId),
      started = new Date().getTime(),
      layers = [],
      truncated = false,
      i,
      j,
      k,
      layer,
      chain,
      group,
      property,
      name,
      keys,
      frame,
      time,
      matrix,
      rect,
      box,
      anchor,
      opacity,
      det,
      sample,
      samples,
      inStart,
      inEnd,
      count,
      holdFrames,
      seen,
      hold,
      expression,
      matte,
      text,
      source,
      doc,
      animated,
      depth,
      moving,
      rectEvery,
      rectAge;
    if (params.toFrame * comp.frameDuration >= comp.duration - 0.0000001)
      fail("INVALID_VALUE", "Motion sample frames must be inside the comp duration.");
    for (i = 0; i < params.layerIds.length; i += 1) {
      if (new Date().getTime() - started > MOTION_BUDGET_MS) {
        truncated = true;
        break;
      }
      layer = project().layerByID(params.layerIds[i]);
      if (!layer || !layer.containingComp || layer.containingComp.id !== comp.id) {
        layers[layers.length] = { id: params.layerIds[i], missing: true };
        continue;
      }
      // Hold jumps and expressions anywhere in the parent chain move the layer.
      holdFrames = [];
      seen = {};
      expression = false;
      moving = false;
      chain = layer;
      depth = 0;
      while (chain && depth <= contract.limits.inspectLayers) {
        group = chain.property("ADBE Transform Group");
        if (group) {
          for (j = 0; j < MOTION_TRANSFORM_PROPS.length; j += 1) {
            name = MOTION_TRANSFORM_PROPS[j];
            property = group.property(name);
            if (!property) continue;
            keys = property.numKeys;
            if (keys > 0 && name !== "ADBE Opacity") moving = true;
            if (typeof KeyframeInterpolationType !== "undefined") {
              for (k = 2; k <= keys; k += 1) {
                try {
                  if (property.keyOutInterpolationType(k - 1) === KeyframeInterpolationType.HOLD) {
                    hold = Math.round(property.keyTime(k) / comp.frameDuration);
                    if (!own(seen, "$" + hold)) {
                      seen["$" + hold] = true;
                      holdFrames[holdFrames.length] = hold;
                    }
                  }
                } catch (keyError) {}
              }
            }
            try {
              if (
                property.expressionEnabled &&
                typeof property.expression === "string" &&
                property.expression !== ""
              )
                expression = true;
            } catch (expressionError) {}
          }
        }
        chain = chain.parent;
        depth += 1;
      }
      holdFrames.sort(function (a, b) {
        return a - b;
      });
      matte = false;
      try {
        if (typeof layer.isTrackMatte === "boolean") matte = layer.isTrackMatte;
      } catch (matteError) {}
      text = null;
      if (layer instanceof TextLayer) {
        source = layer.property("ADBE Text Properties");
        source = source ? source.property("ADBE Text Document") : null;
        if (source) {
          try {
            doc = source.value;
            animated = source.numKeys > 0;
            if (!animated) {
              try {
                animated = !!(source.expressionEnabled && source.expression);
              } catch (textExpressionError) {}
            }
            text = {
              text: doc && typeof doc.text === "string" ? doc.text.substr(0, 400) : "",
              animated: !!animated
            };
          } catch (textError) {}
        }
      }
      // Measuring is slow, so only what can change is measured again. The box of
      // a shape only decides whether it is on screen: every tenth sample will do.
      rectEvery = 0;
      if (layer instanceof ShapeLayer) rectEvery = 10;
      else if (layer instanceof TextLayer) {
        rectEvery = 1;
        source = layer.property("ADBE Text Properties");
        source = source ? source.property("ADBE Text Animators") : null;
        if (text && !text.animated && source && source.numProperties === 0) rectEvery = 0;
      }
      matrix = null;
      rect = null;
      rectAge = 0;
      samples = [];
      inStart = Math.min(layer.inPoint, layer.outPoint);
      inEnd = Math.max(layer.inPoint, layer.outPoint);
      count = Math.floor((params.toFrame - params.fromFrame) / params.step) + 1;
      for (j = 0; j < count; j += 1) {
        if (new Date().getTime() - started > MOTION_BUDGET_MS) {
          truncated = true;
          break;
        }
        frame = params.fromFrame + j * params.step;
        time = frame * comp.frameDuration;
        sample = null;
        if (time >= inStart && time < inEnd) {
          if (!matrix || moving || expression) matrix = layerMatrix(layer, time, 0);
          if (matrix) {
            group = layer.property("ADBE Transform Group");
            anchor = group ? evaluated(group, "ADBE Anchor Point", time) : null;
            opacity = group ? evaluated(group, "ADBE Opacity", time) : null;
            if (anchor && anchor.length >= 2 && typeof opacity === "number") {
              det = matrix[0] * matrix[3] - matrix[1] * matrix[2];
              if (!rect || (rectEvery > 0 && rectAge >= rectEvery)) {
                rect = layerRect(layer, time);
                rectAge = 0;
              }
              rectAge += 1;
              box = rect ? cornerBox(matrix, rect) : null;
              sample = [
                round3(matrix[0] * anchor[0] + matrix[2] * anchor[1] + matrix[4]),
                round3(matrix[1] * anchor[0] + matrix[3] * anchor[1] + matrix[5]),
                round3(Math.sqrt(Math.abs(det))),
                round3(opacity),
                box ? round3(box[0]) : null,
                box ? round3(box[1]) : null,
                box ? round3(box[2]) : null,
                box ? round3(box[3]) : null
              ];
            }
          }
        }
        samples[samples.length] = sample;
      }
      if (truncated) break;
      layers[layers.length] = {
        id: layer.id,
        name: layer.name,
        type: kind(layer),
        enabled: !!layer.enabled,
        threeD: !!layer.threeDLayer,
        isMatte: matte,
        transformExpression: expression,
        holdFrames: holdFrames,
        text: text,
        samples: samples
      };
    }
    return {
      compId: comp.id,
      width: comp.width,
      height: comp.height,
      frameRate: comp.frameRate,
      fromFrame: params.fromFrame,
      step: params.step,
      truncated: truncated,
      layers: layers
    };
  }
  // Writes PNGs under names the host chooses; saveFrameToPng finishes
  // asynchronously, so the caller waits for complete files (D4).
  function renderFrame(params, requestId) {
    var comp = getComp(params.compId),
      folder = new Folder(Folder.temp.fsName + "/ae-motion-agent-renders"),
      files = [],
      i,
      time,
      file;
    if (typeof comp.saveFrameToPng !== "function")
      fail("UNSUPPORTED", "Native frame rendering is unavailable.");
    if (!folder.exists && !folder.create())
      fail("RENDER_FAILED", "The render folder could not be created.");
    for (i = 0; i < params.frames.length; i += 1) {
      time = params.frames[i] * comp.frameDuration;
      if (time >= comp.duration - 0.0000001)
        fail("INVALID_VALUE", "Render frames must be inside the comp duration.");
    }
    for (i = 0; i < params.frames.length; i += 1) {
      file = new File(folder.fsName + "/" + requestId + "-" + i + ".png");
      if (file.exists && !file.remove())
        fail("RENDER_FAILED", "A stale render file could not be replaced.");
      comp.saveFrameToPng(params.frames[i] * comp.frameDuration, file);
      files[files.length] = { frame: params.frames[i], path: file.fsName };
    }
    return {
      compId: comp.id,
      width: comp.width,
      height: comp.height,
      background: propertyValue(comp.bgColor, 3),
      files: files
    };
  }
  // Retiming and mixing, not motion; markers are not keyed values.
  var STYLE_SKIP = {
    "ADBE Time Remapping": true,
    "ADBE Audio Group": true,
    "ADBE Audio Levels": true,
    "ADBE Marker": true
  };
  function round4(value) {
    return Math.round(value * 10000) / 10000;
  }
  // A property value as 1-4 finite numbers, or null (path, text, marker).
  function numericValue(value) {
    var list = [],
      i;
    if (typeof value === "number") return isFinite(value) ? [round4(value)] : null;
    if (!(value instanceof Array) || value.length < 1 || value.length > 4) return null;
    for (i = 0; i < value.length; i += 1) {
      if (typeof value[i] !== "number" || !isFinite(value[i])) return null;
      list[i] = round4(value[i]);
    }
    return list;
  }
  function interpolationLetter(type) {
    if (type === KeyframeInterpolationType.HOLD) return "h";
    if (type === KeyframeInterpolationType.LINEAR) return "l";
    return "b";
  }
  // One key: [time, in, out, inInfluence, inSpeed, outInfluence, outSpeed, value];
  // the first ease entry of each side stands for all dimensions.
  function styleKey(property, index) {
    var incoming = null,
      outgoing = null,
      value = null;
    try {
      incoming = property.keyInTemporalEase(index)[0];
      outgoing = property.keyOutTemporalEase(index)[0];
    } catch (easeError) {}
    try {
      value = numericValue(property.keyValue(index));
    } catch (valueError) {}
    return [
      Math.round(property.keyTime(index) * 100000) / 100000,
      interpolationLetter(property.keyInInterpolationType(index)),
      interpolationLetter(property.keyOutInterpolationType(index)),
      incoming ? round4(incoming.influence) : null,
      incoming ? round4(incoming.speed) : null,
      outgoing ? round4(outgoing.influence) : null,
      outgoing ? round4(outgoing.speed) : null,
      value
    ];
  }
  function collectStyleKeys(group, names, layer, state) {
    var count = 0,
      property,
      path,
      total,
      expression,
      keys,
      reversed,
      swapped,
      i,
      k;
    try {
      count = group.numProperties;
    } catch (countError) {}
    for (i = 1; i <= count; i += 1) {
      property = null;
      try {
        property = group.property(i);
      } catch (propertyError) {}
      if (!property) continue;
      if (own(STYLE_SKIP, property.matchName)) {
        if (property.matchName !== "ADBE Marker" && property.numKeys > 0)
          state.skipped.notMotion += 1;
        continue;
      }
      path = names.concat([String(property.name)]);
      if (property.propertyType !== PropertyType.PROPERTY) {
        collectStyleKeys(property, path, layer, state);
        continue;
      }
      // Separated dimensions carry the keys; the leader is not what plays.
      if (property.matchName === "ADBE Position" && property.dimensionsSeparated) continue;
      total = property.numKeys;
      if (!total) continue;
      expression = false;
      try {
        expression = !!property.expressionEnabled && !!property.expression;
      } catch (expressionError) {}
      if (expression) {
        state.skipped.expressionDriven += 1;
        continue;
      }
      // A property that does not fit is counted, never read in part.
      if (
        state.read + total > contract.limits.motionKeys ||
        new Date().getTime() - state.started > STYLE_BUDGET_MS
      ) {
        state.truncated = true;
        state.keysNotRead += total;
        state.propsNotRead += 1;
        continue;
      }
      keys = [];
      for (k = 1; k <= total; k += 1) keys[keys.length] = styleKey(property, k);
      state.read += total;
      // A time-reversed layer lists its keys backwards in comp time: turn the
      // order and each key's sides around.
      reversed = keys.length > 1 && keys[0][0] > keys[keys.length - 1][0];
      if (reversed) {
        keys.reverse();
        for (k = 0; k < keys.length; k += 1) {
          swapped = keys[k];
          keys[k] = [
            swapped[0],
            swapped[2],
            swapped[1],
            swapped[5],
            swapped[6],
            swapped[3],
            swapped[4],
            swapped[7]
          ];
        }
      }
      state.props[state.props.length] = {
        layerId: layer.id,
        layer: layer.name,
        path: path.join(" > "),
        matchName: property.matchName,
        reversed: reversed,
        inPoint: Math.min(layer.inPoint, layer.outPoint),
        outPoint: Math.max(layer.inPoint, layer.outPoint),
        keys: keys
      };
    }
  }
  var STYLE_BUDGET_MS = 10000;
  // Read-only raw keys of whole comps for ae_analyze_motion.
  function motionKeys(params) {
    var comps = [],
      out = [],
      state = {
        started: new Date().getTime(),
        read: 0,
        truncated: false,
        keysNotRead: 0,
        propsNotRead: 0
      },
      i,
      j;
    // Every comp is resolved before any is read, so a bad id costs nothing.
    if (params.compIds && params.compIds.length)
      for (i = 0; i < params.compIds.length; i += 1) comps[i] = getComp(params.compIds[i]);
    else comps[0] = getComp();
    for (i = 0; i < comps.length; i += 1) {
      state.props = [];
      state.skipped = { notMotion: 0, expressionDriven: 0 };
      for (j = 1; j <= comps[i].numLayers; j += 1)
        collectStyleKeys(comps[i].layer(j), [], comps[i].layer(j), state);
      out[i] = {
        id: comps[i].id,
        name: comps[i].name,
        frameRate: comps[i].frameRate,
        duration: comps[i].duration,
        numLayers: comps[i].numLayers,
        props: state.props,
        skipped: state.skipped
      };
    }
    return {
      comps: out,
      keysRead: state.read,
      maxKeys: contract.limits.motionKeys,
      truncated: state.truncated,
      keysNotRead: state.keysNotRead,
      propsNotRead: state.propsNotRead
    };
  }
  // Read-only values of one property over a frame range, expressions included.
  function sampleProperty(params) {
    var comp = getComp(params.compId),
      layer = project().layerByID(params.layerId),
      started = new Date().getTime(),
      last = Math.round(comp.duration / comp.frameDuration) - 1,
      from = params.fromFrame,
      to = params.toFrame,
      group,
      property,
      tracks,
      seen = {},
      keyFrames = [],
      frames = [],
      values = [],
      expression = false,
      truncated = false,
      step,
      frame,
      value,
      i,
      j;
    if (!layer || !layer.containingComp || layer.containingComp.id !== comp.id)
      fail("LAYER_NOT_FOUND", "Layer " + params.layerId + " is not in this comp.");
    if (params.effectIndex) {
      group = layer.property("ADBE Effect Parade");
      if (!group || params.effectIndex > group.numProperties)
        fail("PROPERTY_NOT_FOUND", "The layer has no effect " + params.effectIndex + ".");
      group = group.property(params.effectIndex);
    } else group = layer.property("ADBE Transform Group");
    property = group ? group.property(params.property) : null;
    if (!property || property.propertyType !== PropertyType.PROPERTY)
      fail("PROPERTY_NOT_FOUND", "The layer has no property " + params.property + ".");
    tracks = [property];
    if (property.matchName === "ADBE Position" && property.dimensionsSeparated) {
      tracks = [group.property("ADBE Position_0"), group.property("ADBE Position_1")];
      if (layer.threeDLayer) tracks[2] = group.property("ADBE Position_2");
    }
    for (i = 0; i < tracks.length; i += 1) {
      for (j = 1; j <= tracks[i].numKeys; j += 1) {
        frame = Math.round(tracks[i].keyTime(j) / comp.frameDuration);
        if (own(seen, "$" + frame)) continue;
        seen["$" + frame] = true;
        keyFrames[keyFrames.length] = frame;
      }
      try {
        if (tracks[i].expressionEnabled && tracks[i].expression) expression = true;
      } catch (expressionError) {}
    }
    keyFrames.sort(function (a, b) {
      return a - b;
    });
    if (typeof from !== "number" || typeof to !== "number") {
      if (!keyFrames.length)
        fail("INVALID_VALUE", "This property has no keys: pass fromFrame and toFrame.");
      if (typeof from !== "number") from = Math.max(0, keyFrames[0]);
      if (typeof to !== "number") {
        to = keyFrames[keyFrames.length - 1];
        // An expression (a spring) can still move after the last key.
        if (expression) to += Math.round(1 / comp.frameDuration);
      }
    }
    if (to > last) to = last;
    if (to <= from)
      fail("INVALID_VALUE", "Nothing to graph: the range needs two frames inside the comp.");
    step = Math.ceil((to - from) / (contract.limits.motionSamples - 1));
    for (frame = from; frame <= to; frame += step) {
      if (new Date().getTime() - started > MOTION_BUDGET_MS) {
        truncated = true;
        break;
      }
      value = [];
      for (i = 0; i < tracks.length; i += 1)
        value = value.concat(tracks[i].valueAtTime(frame * comp.frameDuration, false));
      value = numericValue(value);
      if (!value) fail("UNSUPPORTED", "Only properties with number values can be graphed.");
      frames[frames.length] = frame;
      values[values.length] = value;
    }
    return {
      compId: comp.id,
      layerId: layer.id,
      layer: layer.name,
      property: property.name,
      frameRate: comp.frameRate,
      frames: frames,
      values: values,
      keyFrames: keyFrames.slice(0, contract.limits.motionSamples),
      expression: expression,
      truncated: truncated
    };
  }
  // Preview with overrides (D12): a temporary duplicate comp carries the
  // overrides and is rendered; the original comp is never touched. The caller
  // removes the copy (removePreview) once the PNG files are complete (D4).
  var PREVIEW_MARKER = "AEMotionAgent:preview:v1";
  var PREVIEW_PREFIX = "AEMotionAgent preview ";
  var previewSelection = [];
  function validatePreviewOverrides(value, max) {
    var i, j, entry, path, spec, seen, key, ok, bound;
    if (!(value instanceof Array) || value.length < 1 || value.length > max)
      fail("VALIDATION_FAILED", "Expected 1-" + max + " overrides.");
    bound = contract.batch.effects.valueBound;
    seen = {};
    for (i = 0; i < value.length; i += 1) {
      entry = value[i];
      path = record(entry) ? entry.property : null;
      if (
        !record(entry) ||
        !own(entry, "layer") ||
        !own(entry, "property") ||
        !own(entry, "value") ||
        !integer(entry.layer, 1) ||
        !(path instanceof Array) ||
        path.length < 2 ||
        path.length > 3
      )
        fail("VALIDATION_FAILED", "Invalid preview override.");
      for (key in entry)
        if (own(entry, key) && key !== "layer" && key !== "property" && key !== "value")
          fail("VALIDATION_FAILED", "Unexpected override field.");
      for (j = 0; j < path.length; j += 1)
        if (typeof path[j] !== "string" || !/^[^\u0000]{1,120}$/.test(path[j]))
          fail("VALIDATION_FAILED", "Invalid override property path.");
      spec = null;
      if (path.length === 2) {
        spec = writeSpec(path);
        // The separated X/Y/Z children have no preview form.
        for (j = 0; j < contract.batch.separatedProperties.length; j += 1)
          if (contract.batch.separatedProperties[j].path[1] === path[1]) spec = null;
      }
      ok = false;
      if (spec) ok = writeValueMatches(entry.value, spec);
      else if (path.length === 3 && path[0] === contract.batch.effects.parade)
        ok =
          /^[1-9][0-9]?$/.test(path[1]) &&
          (typeof entry.value === "boolean" ||
            boundedNumber(entry.value, -bound, bound) ||
            (typeof entry.value === "string" && /^#[0-9A-Fa-f]{6}$/.test(entry.value)) ||
            (entry.value instanceof Array &&
              (entry.value.length === 2 || entry.value.length === 3) &&
              vectorMatches(entry.value, entry.value.length, -bound, bound)));
      if (!ok) fail("VALIDATION_FAILED", "Unsupported override property or value.");
      key = entry.layer + "|" + path.join("/");
      if (own(seen, "$" + key))
        fail("VALIDATION_FAILED", "Each layer property may be overridden once.");
      seen["$" + key] = true;
    }
  }
  function clearPropertyKeys(property) {
    var i;
    for (i = property.numKeys; i >= 1; i -= 1) property.removeKey(i);
  }
  // Static override on the copy only: existing keys are dropped from the copy.
  function applyPreviewOverride(layer, comp, entry) {
    var path = entry.property,
      property,
      effect;
    if (path.length === 2) {
      property = targetProperty(layer, path, false);
      clearPropertyKeys(property);
      property.setValue(entry.value);
      return;
    }
    effect = effectParade(layer);
    if (Number(path[1]) > effect.numProperties)
      fail("PROPERTY_NOT_FOUND", "The layer has no effect at that index.");
    effect = effect.property(Number(path[1]));
    property = findEffectParam(effect, path[2]);
    if (!property) fail("PROPERTY_NOT_FOUND", "The effect has no such parameter.");
    checkEffectValue(property, entry.value, false);
    clearEffectKeys(property);
    property.setValue(nativeEffectValue(entry.value, comp, null, layer));
  }
  function isPreviewComp(item) {
    return (
      item instanceof CompItem &&
      item.comment === PREVIEW_MARKER &&
      item.name.substr(0, PREVIEW_PREFIX.length) === PREVIEW_PREFIX
    );
  }
  function restoreProjectSelection(p, ids) {
    var i, item;
    for (i = 1; i <= p.numItems; i += 1) {
      item = p.item(i);
      item.selected = false;
    }
    for (i = 1; i <= p.numItems; i += 1) {
      item = p.item(i);
      if (listedId(ids, item.id)) item.selected = true;
    }
  }
  function renderPreview(params, requestId) {
    var comp = getComp(params.compId),
      p = project(),
      selected = [],
      dup = null,
      stale = [],
      data,
      layer,
      i;
    // Every override is checked on the original before anything is created.
    for (i = 0; i < params.overrides.length; i += 1) {
      layer = p.layerByID(params.overrides[i].layer);
      if (!layer || !layer.containingComp || layer.containingComp.id !== comp.id)
        fail("LAYER_NOT_FOUND", "An override names a layer outside the comp.");
      if (params.overrides[i].property.length === 2) {
        if (
          cameraOrLight(layer) &&
          listed(contract.batch.cameraLight.hiddenProperties, params.overrides[i].property[1])
        )
          fail("UNSUPPORTED", "Cameras and lights have no scale or opacity.");
        requireThreeDPath(params.overrides[i].property, spatialLayer(layer));
        checkValueLength(
          {
            op: "setProperty",
            path: params.overrides[i].property,
            value: params.overrides[i].value
          },
          spatialLayer(layer)
        );
      }
    }
    for (i = 0; i < params.frames.length; i += 1) {
      if (params.frames[i] * comp.frameDuration >= comp.duration - 0.0000001)
        fail("INVALID_VALUE", "Render frames must be inside the comp duration.");
    }
    if (typeof comp.duplicate !== "function")
      fail("UNSUPPORTED", "Duplicating comps is unavailable; preview needs it.");
    for (i = 0; i < p.selection.length; i += 1) selected[selected.length] = p.selection[i].id;
    for (i = 1; i <= p.numItems; i += 1)
      if (isPreviewComp(p.item(i))) stale[stale.length] = p.item(i);
    undoBegin("Motion MCP: preview");
    try {
      try {
        for (i = 0; i < stale.length; i += 1) stale[i].remove();
        dup = comp.duplicate();
        dup.name = PREVIEW_PREFIX + requestId;
        dup.comment = PREVIEW_MARKER;
        for (i = 0; i < params.overrides.length; i += 1) {
          layer = dup.layer(p.layerByID(params.overrides[i].layer).index);
          layer.locked = false;
          applyPreviewOverride(layer, dup, params.overrides[i]);
        }
        data = renderFrame({ compId: dup.id, frames: params.frames }, requestId);
        data.previewCompId = dup.id;
        previewSelection = selected;
        return data;
      } catch (error) {
        if (dup) {
          try {
            dup.remove();
          } catch (removeError) {
            error.partialChanges = true;
          }
        }
        try {
          restoreProjectSelection(p, selected);
        } catch (selError) {}
        throw error;
      }
    } finally {
      undoEnd();
    }
  }
  function removePreview(params) {
    var comp = getComp(params.compId),
      p = project(),
      ids = previewSelection;
    if (!isPreviewComp(comp)) fail("INVALID_VALUE", "That comp is not a preview copy.");
    undoBegin("Motion MCP: remove preview");
    try {
      comp.remove();
      restoreProjectSelection(p, ids);
    } finally {
      undoEnd();
    }
    previewSelection = [];
    return { removed: true };
  }
  function listedId(ids, id) {
    var i;
    for (i = 0; i < ids.length; i += 1) if (ids[i] === id) return true;
    return false;
  }
  function folderPath(item) {
    var names = [],
      folder = item.parentFolder,
      depth = 0;
    while (folder && folder !== app.project.rootFolder && depth < 32) {
      names.unshift(folder.name);
      folder = folder.parentFolder;
      depth += 1;
    }
    return names.join("/");
  }
  function findProjectItem(targetId) {
    var p = project(),
      i,
      item,
      found;
    if (p.rootFolder && p.rootFolder.id === targetId) return p.rootFolder;
    if (typeof p.itemByID === "function") {
      // AE 26.5 throws "Item Not Found" for a missing id instead of returning null.
      try {
        found = p.itemByID(targetId);
      } catch (missing) {
        return null;
      }
      return found ? found : null;
    }
    for (i = 1; i <= p.numItems; i += 1) {
      item = p.item(i);
      if (item.id === targetId) return item;
    }
    return null;
  }
  function projectItemType(item) {
    if (item instanceof CompItem) return "comp";
    if (item instanceof FolderItem) return "folder";
    if (item instanceof FootageItem && item.mainSource instanceof SolidSource) return "solid";
    return "footage";
  }
  // Classify a non-solid FootageItem into video, audio, still, sequence,
  // vector, missing or placeholder. Missing files and placeholders classify
  // from the source itself; an animated GIF is video; audio-only items are
  // audio regardless of extension.
  function footageKindOf(item) {
    var src = item.mainSource,
      ext = "",
      name,
      dot;
    if (typeof PlaceholderSource !== "undefined" && src instanceof PlaceholderSource)
      return "placeholder";
    if (item.footageMissing === true) return "missing";
    if (!src || !src.file || !src.file.exists) return "missing";
    if (!item.hasVideo && item.hasAudio) return "audio";
    if (typeof src.file.name === "string") {
      name = src.file.name;
      dot = name.lastIndexOf(".");
      if (dot >= 0) ext = name.substr(dot + 1).toLowerCase();
    }
    if (src.isStill) {
      if (listed(contract.batch.importFile.extensions.vector, ext)) return "vector";
      return "still";
    }
    if (ext === "gif") return "video";
    if (listed(contract.batch.importFile.extensions.image, ext)) return "sequence";
    return "video";
  }
  // Read-only project item inventory in project order (comps, footage, folders, solids).
  function listItems(params) {
    var p = project(),
      rootId = p.rootFolder ? p.rootFolder.id : 0,
      offset = params.offset || 0,
      limit = params.limit || contract.limits.itemPage,
      filterType = own(params, "type") ? params.type : null,
      filterFolder = own(params, "folderId") ? params.folderId : null,
      folderObj,
      maxScan = contract.batch.limits.sourceInventory,
      scanCount = p.numItems,
      truncated = false,
      items = [],
      total = 0,
      i,
      item,
      itemType,
      parentId,
      entry;
    if (filterFolder !== null) {
      folderObj = findProjectItem(filterFolder);
      if (!folderObj) fail("COMP_NOT_FOUND", "Folder " + filterFolder + " does not exist.");
      if (!(folderObj instanceof FolderItem))
        fail("INVALID_VALUE", "Item " + filterFolder + " is not a folder.");
    }
    if (scanCount > maxScan) {
      scanCount = maxScan;
      truncated = true;
    }
    for (i = 1; i <= scanCount; i += 1) {
      item = p.item(i);
      itemType = projectItemType(item);
      parentId = item.parentFolder ? item.parentFolder.id : rootId;
      if (filterType !== null && itemType !== filterType) continue;
      if (filterFolder !== null && parentId !== filterFolder) continue;
      if (total >= offset && items.length < limit) {
        entry = {
          id: item.id,
          name: item.name,
          type: itemType,
          folderId: parentId
        };
        if (itemType === "footage") {
          entry.footageKind = footageKindOf(item);
          if (entry.footageKind === "audio") {
            // Audio-only items have no comp-relative rate of their own:
            // durationFrames uses the comp-independent rate 1/frameDuration
            // only when frameDuration > 0, otherwise report durationSeconds
            // and a null frameRate.
            if (typeof item.frameDuration === "number" && item.frameDuration > 0) {
              entry.durationFrames =
                typeof item.duration === "number"
                  ? Math.round(item.duration / item.frameDuration)
                  : 0;
              entry.frameRate = 1 / item.frameDuration;
            } else {
              entry.durationFrames = null;
              entry.durationSeconds = typeof item.duration === "number" ? item.duration : 0;
              entry.frameRate = null;
            }
          } else {
            entry.durationFrames =
              typeof item.frameDuration === "number" &&
              item.frameDuration > 0 &&
              typeof item.duration === "number" &&
              item.duration > 0
                ? Math.round(item.duration / item.frameDuration)
                : 0;
            entry.frameRate = typeof item.frameRate === "number" ? item.frameRate : 0;
          }
          entry.hasVideo = Boolean(item.hasVideo);
          entry.hasAudio = Boolean(item.hasAudio);
          entry.width = typeof item.width === "number" ? item.width : 0;
          entry.height = typeof item.height === "number" ? item.height : 0;
        }
        items[items.length] = entry;
      }
      total += 1;
    }
    return {
      rootFolderId: rootId,
      total: total,
      offset: offset,
      complete: !truncated && offset + items.length >= total,
      items: items
    };
  }
  // Read-only comp inventory in project order; usedIn 0 marks top-level comps.
  function listComps(params) {
    var p = project(),
      offset = params.offset || 0,
      limit = params.limit || contract.limits.compPage,
      comps = [],
      total = 0,
      i,
      item;
    for (i = 1; i <= p.numItems; i += 1) {
      item = p.item(i);
      if (!(item instanceof CompItem)) continue;
      if (total >= offset && comps.length < limit)
        comps[comps.length] = {
          id: item.id,
          name: item.name,
          folder: folderPath(item),
          width: item.width,
          height: item.height,
          frameRate: item.frameRate,
          durationFrames: Math.round(item.duration / item.frameDuration),
          layerCount: item.numLayers,
          usedIn: item.usedIn.length,
          active: p.activeItem === item
        };
      total += 1;
    }
    return { total: total, offset: offset, comps: comps };
  }
  // ae_check_project: one page of raw project facts, in project order from item
  // `offset` (and, inside that comp, layer `layerOffset`). A page ends on a full
  // count or after its time budget; core turns the pages into the report.
  function checkProject(params) {
    var p = project(),
      limits = contract.limits,
      started = new Date().getTime(),
      page = {
        itemCount: p.numItems,
        items: [],
        comps: [],
        next: null
      },
      used = { layers: 0, expressions: 0 },
      i = params.offset || 0,
      layerOffset = params.layerOffset || 0,
      item,
      reached;
    if (i === 0 && layerOffset === 0) page.missingFonts = missingFonts(p);
    function spent(ms) {
      return new Date().getTime() - started > ms;
    }
    function full() {
      return (
        page.items.length + page.comps.length >= limits.itemPage ||
        used.layers >= limits.checkProjectLayers ||
        used.expressions >= limits.checkProjectExpressions ||
        spent(limits.checkProjectMs)
      );
    }
    // Each page reads at least one item or layer, so the caller always advances.
    for (; i < p.numItems; i += 1) {
      if ((page.items.length > 0 || page.comps.length > 0) && full()) {
        page.next = { offset: i, layerOffset: 0 };
        return page;
      }
      item = p.item(i + 1);
      if (!(item instanceof CompItem)) {
        page.items[page.items.length] = checkedItem(item);
        continue;
      }
      reached = checkComp(item, layerOffset, page, used, full, spent);
      if (reached < item.numLayers) {
        page.next = { offset: i, layerOffset: reached };
        return page;
      }
      layerOffset = 0;
    }
    return page;
  }
  // Fonts the project uses that are not installed; null when this After Effects
  // cannot list the project's fonts (added in 24.5).
  function missingFonts(p) {
    var out = [],
      fonts,
      i,
      j,
      seen,
      entry;
    try {
      fonts = p.usedFonts;
      if (!fonts || typeof fonts.length !== "number") return null;
      for (i = 0; i < fonts.length; i += 1) {
        if (!fonts[i].font.isSubstitute) continue;
        entry = { font: String(fonts[i].font.postScriptName), layerIds: [], layerCount: 0 };
        seen = {};
        for (j = 0; j < fonts[i].usedAt.length; j += 1) {
          if (own(seen, "$" + fonts[i].usedAt[j].layerID)) continue;
          seen["$" + fonts[i].usedAt[j].layerID] = true;
          entry.layerCount += 1;
          if (entry.layerIds.length < contract.limits.checkProjectPlaces)
            entry.layerIds[entry.layerIds.length] = fonts[i].usedAt[j].layerID;
        }
        out[out.length] = entry;
      }
    } catch (fontError) {
      return null;
    }
    return out;
  }
  function checkedItem(item) {
    var type = projectItemType(item),
      entry = { id: item.id, name: checkedName(item.name), type: type },
      kind,
      source,
      i;
    if (type === "folder") {
      entry.used = item.numItems;
      return entry;
    }
    entry.used = item.usedIn.length;
    if (type !== "footage") return entry;
    kind = footageKindOf(item);
    if (kind !== "missing" && kind !== "placeholder") return entry;
    entry.missing = kind;
    entry.compIds = [];
    for (i = 0; i < item.usedIn.length && i < contract.limits.checkProjectPlaces; i += 1)
      entry.compIds[i] = item.usedIn[i].id;
    source = item.mainSource;
    try {
      if (typeof source.missingFootagePath === "string" && source.missingFootagePath !== "")
        entry.file = source.missingFootagePath;
      else if (source.file) entry.file = source.file.fsName;
    } catch (pathError) {
      // A placeholder has no file.
    }
    return entry;
  }
  function checkedName(name) {
    return String(name).substr(0, 255);
  }
  // Reads the comp's layers from `first` on and returns how many are done.
  function checkComp(comp, first, page, used, full, spent) {
    var entry = {
        id: comp.id,
        name: checkedName(comp.name),
        used: comp.usedIn.length,
        layerCount: comp.numLayers,
        layers: [],
        expressionCount: 0,
        expressions: [],
        cutLayers: 0
      },
      i,
      layer;
    page.comps[page.comps.length] = entry;
    for (i = first; i < comp.numLayers; i += 1) {
      if (i > first && full()) return i;
      layer = comp.layer(i + 1);
      entry.layers[entry.layers.length] = [layer.id, checkedName(layer.name)];
      used.layers += 1;
      if (!checkLayerExpressions(layer, comp, entry, used, spent)) entry.cutLayers += 1;
    }
    return comp.numLayers;
  }
  // AE only fills expressionError once the expression was evaluated, so each one
  // is evaluated at the layer's first, middle and last visible frame. Reading a
  // value changes neither the project nor its revision. False: not read fully.
  function checkLayerExpressions(layer, comp, entry, used, spent) {
    var limits = contract.limits,
      first = Math.max(0, Math.min(layer.inPoint, layer.outPoint)),
      last = Math.min(comp.duration, Math.max(layer.inPoint, layer.outPoint)) - comp.frameDuration,
      found = 0,
      whole = true,
      times;
    if (last < first) last = first;
    times = [first, first + (last - first) / 2, last];
    function evaluate(property) {
      var error = "",
        i;
      for (i = 0; i < times.length && error === ""; i += 1) {
        if (spent(limits.checkProjectStopMs)) {
          whole = false;
          return error;
        }
        try {
          property.valueAtTime(times[i], false);
          error = expressionErrorText(property, null);
        } catch (evaluationError) {
          error = expressionErrorText(property, evaluationError);
        }
      }
      return error;
    }
    function add(property, path) {
      var text = "",
        names = { layers: [], comps: [], footages: [] },
        row = { layerId: layer.id, path: path },
        error,
        key,
        useful = false;
      try {
        if (property.expressionEnabled || property.canSetExpression)
          text = String(property.expression);
      } catch (textError) {
        text = "";
      }
      if (text === "") return false;
      entry.expressionCount += 1;
      if (property.expressionEnabled) error = evaluate(property);
      else {
        // Switched off by the user, or by After Effects after an error.
        row.off = true;
        error = expressionErrorText(property, null);
      }
      if (error !== "") {
        row.error = error;
        useful = true;
      }
      expressionCallNames(text, "layer", names.layers);
      expressionCallNames(text, "comp", names.comps);
      expressionCallNames(text, "footage", names.footages);
      for (key in names)
        if (own(names, key) && names[key].length > 0) {
          row[key] = distinctNames(names[key]);
          useful = true;
        }
      if (!useful) return false;
      entry.expressions[entry.expressions.length] = row;
      used.expressions += 1;
      return true;
    }
    function walk(group, path, depth) {
      var i, child;
      if (depth > 12) {
        whole = false;
        return;
      }
      for (i = 1; i <= group.numProperties; i += 1) {
        if (found >= limits.checkProjectExpressions || spent(limits.checkProjectStopMs)) {
          whole = false;
          return;
        }
        try {
          child = group.property(i);
        } catch (readError) {
          whole = false;
          continue;
        }
        if (!child || child.matchName === "ADBE Marker") continue;
        if (child.propertyType === PropertyType.PROPERTY) {
          if (add(child, path + child.name)) found += 1;
        } else if (child.numProperties > 0) walk(child, path + child.name + " > ", depth + 1);
      }
    }
    walk(layer, "", 0);
    return whole;
  }
  function distinctNames(names) {
    var seen = {},
      out = [],
      i;
    for (i = 0; i < names.length && out.length < contract.limits.checkProjectPlaces; i += 1) {
      if (own(seen, "$" + names[i])) continue;
      seen["$" + names[i]] = true;
      out[out.length] = checkedName(names[i]);
    }
    return out;
  }
  // Read-only context for the chat panel: the comp's current frame and its
  // selected layers in click order (names are bounded display hints).
  // "javascript-1.0" or "extendscript"; null when this AE does not report it.
  function expressionEngineName(p) {
    try {
      return p && typeof p.expressionEngine === "string" ? p.expressionEngine : null;
    } catch (engineError) {
      return null;
    }
  }
  function panelContext(params) {
    var p = project(),
      comp,
      selected,
      layers = [],
      i;
    if (typeof params.compId === "undefined") {
      if (!(p.activeItem instanceof CompItem))
        return { comp: null, expressionEngine: expressionEngineName(p) };
      comp = p.activeItem;
    } else comp = getComp(params.compId);
    selected = comp.selectedLayers;
    for (i = 0; i < selected.length && i < contract.limits.inspectLayers; i += 1)
      layers[layers.length] = { id: selected[i].id, name: String(selected[i].name).substr(0, 200) };
    return {
      comp: {
        id: comp.id,
        name: String(comp.name).substr(0, 200),
        currentFrame: Math.round(comp.time / comp.frameDuration),
        selectedLayers: layers,
        selectedCount: selected.length
      },
      expressionEngine: expressionEngineName(p)
    };
  }
  // The chat's "Changed:" links: show the comp and select exactly the live
  // layers asked for (missing ones are skipped). Selection only; no undo group.
  function selectLayers(params) {
    var comp = getComp(params.compId),
      wanted = {},
      layer,
      selected = 0,
      i;
    for (i = 0; i < params.layerIds.length; i += 1) wanted["$" + params.layerIds[i]] = true;
    if (project().activeItem !== comp) comp.openInViewer();
    for (i = 1; i <= comp.numLayers; i += 1) {
      layer = comp.layer(i);
      if (own(wanted, "$" + layer.id)) {
        layer.selected = true;
        selected += 1;
      } else if (layer.selected) layer.selected = false;
    }
    return { compId: comp.id, selected: selected };
  }
  function listFonts(params) {
    var groups,
      fonts = [],
      seen = {},
      g,
      f,
      font,
      key,
      offset = params.offset || 0,
      limit = params.limit || 100;
    if (!app.fonts || !app.fonts.allFonts)
      fail("UNSUPPORTED", "Installed font enumeration is unavailable.");
    groups = app.fonts.allFonts;
    for (g = 0; g < groups.length; g += 1)
      for (f = 0; f < groups[g].length; f += 1) {
        font = groups[g][f];
        if (font.isSubstitute || typeof font.postScriptName !== "string") continue;
        key = "$" + font.postScriptName;
        if (own(seen, key)) continue;
        seen[key] = true;
        fonts[fonts.length] = {
          postScriptName: font.postScriptName,
          familyName: font.familyName || "",
          styleName: font.styleName || ""
        };
      }
    fonts.sort(function (a, b) {
      if (a.postScriptName < b.postScriptName) return -1;
      if (a.postScriptName > b.postScriptName) return 1;
      return 0;
    });
    return {
      fonts: fonts.slice(offset, offset + limit),
      total: fonts.length,
      offset: offset,
      nextOffset: offset + limit < fonts.length ? offset + limit : null
    };
  }
  // Installed effect matchNames; the server offers only catalog entries listed here.
  function listEffects() {
    var effects = app.effects,
      names = [],
      i;
    if (!effects || typeof effects.length !== "number")
      fail("UNSUPPORTED", "Installed effect enumeration is unavailable.");
    for (i = 0; i < effects.length; i += 1)
      if (typeof effects[i].matchName === "string") names[names.length] = effects[i].matchName;
    return { matchNames: names };
  }
  // AutoCarousel's presets ship in the panel's ffx/ folder. A host loaded with
  // $.evalFile knows its own file; the manifest's ScriptPath load leaves
  // $.fileName empty, so then look in the installer's CEP folders (user, then
  // all users). A folder counts only if it holds a known preset.
  var AC_FFX_ROOT = (function () {
    var candidates = [],
      jsxFile,
      folder,
      i;
    try {
      if (typeof $.fileName === "string" && $.fileName) {
        jsxFile = new File($.fileName);
        if (jsxFile.parent && jsxFile.parent.parent)
          candidates[candidates.length] = jsxFile.parent.parent.fsName + "/ffx";
      }
    } catch (fileNameError) {}
    try {
      candidates[candidates.length] =
        Folder.userData.fsName + "/Adobe/CEP/extensions/local.ae-motion-agent/ffx";
    } catch (userDataError) {}
    try {
      candidates[candidates.length] =
        Folder.commonFiles.fsName + "/Adobe/CEP/extensions/local.ae-motion-agent/ffx";
    } catch (commonFilesError) {}
    for (i = 0; i < candidates.length; i += 1) {
      folder = new Folder(candidates[i]);
      if (folder.exists && new File(candidates[i] + "/Carousel 3D Ellipse.ffx").exists)
        return folder.fsName;
    }
    return "";
  })();
  var CASCADE_LIBRARY = {};
  var PROXRIG_LIBRARY = {};
  /* @OWNER_ACTIONS@ */
  /* @BATCH_ENGINE@ */
  function execute(json) {
    var start = new Date().getTime(),
      request,
      data,
      result,
      encoded,
      detail,
      mutated;
    result = {
      schemaVersion: 1,
      requestId: "unknown",
      status: "ok",
      data: null,
      warnings: [],
      createdLayerIds: [],
      changedLayerIds: [],
      durationMs: 0
    };
    try {
      if (typeof json !== "string") fail("VALIDATION_FAILED", "Host request must be JSON text.");
      if (byteLength(json) > contract.limits.jsonBytes)
        fail("LIMIT_EXCEEDED", "Host request exceeds the payload limit.");
      request = parseJson(json);
      if (record(request) && id(request.requestId)) result.requestId = request.requestId;
      validate(request);
      if (request.method === "status") data = status();
      else if (request.method === "inspectProject") data = inspectProject();
      else if (request.method === "inspectComp") data = inspectComp(request.params);
      else if (request.method === "exportInfo") data = exportInfo(request.params);
      else if (request.method === "projectFile") data = projectFile();
      else if (request.method === "inspectLayers") data = inspectLayers(request.params);
      else if (request.method === "listFonts") data = listFonts(request.params);
      else if (request.method === "explainLayers") data = explainLayers(request.params);
      else if (request.method === "listComps") data = listComps(request.params);
      else if (request.method === "listItems") data = listItems(request.params);
      else if (request.method === "checkProject") data = checkProject(request.params);
      else if (request.method === "listEffects") data = listEffects();
      else if (request.method === "panelContext") data = panelContext(request.params);
      else if (request.method === "selectLayers") data = selectLayers(request.params);
      else if (request.method === "checkLayers") data = checkLayers(request.params);
      else if (request.method === "sampleMotion") data = sampleMotion(request.params);
      else if (request.method === "motionKeys") data = motionKeys(request.params);
      else if (request.method === "sampleProperty") data = sampleProperty(request.params);
      else if (request.method === "renderFrame")
        data = renderFrame(request.params, request.requestId);
      else if (request.method === "renderPreview")
        data = renderPreview(request.params, request.requestId);
      else if (request.method === "removePreview") data = removePreview(request.params);
      else if (request.method === "applyBatch") data = applyBatch(request.params.batch, result);
      else fail("VALIDATION_FAILED", "Unwhitelisted host method.");
      result.data = data;
      if (
        request.method === "inspectProject" ||
        request.method === "listComps" ||
        request.method === "listItems" ||
        request.method === "checkProject"
      )
        result.revision = projectRevision();
      if (request.method === "inspectComp") result.revision = stateRevision(getComp(data.comp.id));
      if (
        request.method === "inspectLayers" ||
        request.method === "explainLayers" ||
        request.method === "checkLayers" ||
        request.method === "sampleMotion" ||
        request.method === "sampleProperty"
      )
        result.revision = stateRevision(getComp(data.compId));
    } catch (error) {
      detail =
        error && typeof error.description === "string"
          ? error.description
          : "Unexpected AE host failure.";
      result.status = "error";
      if (error && error.partialChanges) result.status = "partial";
      result.error = {
        code: error && error.agentCode ? error.agentCode : "HOST_EXCEPTION",
        message: detail.substr(0, 4096),
        retryable: false,
        partialChanges: !!(error && error.partialChanges),
        hint: "Inspect AE and correct the target before issuing a new request."
      };
      if (result.error.partialChanges)
        result.error.hint =
          "The batch may be partially applied. Inspect AE; do not replay. One manual Ctrl+Z can revert its undo group.";
      else if (/Object is invalid/.test(detail))
        result.error.hint =
          "AE invalidated an object this panel still held (AE restart or project reopen). Retry once; if it fails again, close and reopen the Motion MCP panel (Window > Extensions).";
      if (error && integer(error.operationIndex, 0))
        result.error.operationIndex = error.operationIndex;
      if (error && typeof error.line === "number")
        result.error.aeDetail =
          "Host line " +
          error.line +
          (error.fileName ? " in " + String(error.fileName).replace(/^.*[\\\/]/, "") : "");
      else if (error && error.hostStack) result.error.aeDetail = "Refused in " + error.hostStack;
    }
    result.durationMs = new Date().getTime() - start;
    encoded = stringify(result);
    if (byteLength(encoded) > contract.limits.jsonBytes) {
      mutated =
        result.status === "partial" ||
        result.createdLayerIds.length > 0 ||
        result.changedLayerIds.length > 0 ||
        (result.status === "ok" &&
          request &&
          (request.method === "applyBatch" ||
            request.method === "renderPreview" ||
            request.method === "removePreview" ||
            request.method === "selectLayers"));
      result.status = mutated ? "partial" : "error";
      result.data = null;
      result.error = {
        code: "LIMIT_EXCEEDED",
        message: "Host response exceeds the payload limit.",
        retryable: false,
        partialChanges: mutated,
        hint: "Inspect fewer layers or request a smaller font page; never replay a mutation."
      };
      encoded = stringify(result);
    }
    return encoded;
  }
  $.global.AEMotionAgent = { execute: execute };
})(/* @HOST_CONTRACT@ */ {});
