// Handwritten ES3 fragment inserted inside host.jsx's private closure, not evaluated.
var revisionNonce =
  new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36);
var revisionProject = null,
  revisionEpoch = 0,
  mutationSerial = 0;
function revisionHash(signature) {
  var hash = 2166136261,
    i;
  for (i = 0; i < signature.length; i += 1) {
    hash ^= signature.charCodeAt(i);
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return (hash >>> 0).toString(36);
}
// After AE closes the project this engine last saw (an AE restart with the
// panel's engine kept, or a project reopen), comparing with that dead wrapper
// throws "Object is invalid": treat it as an unfamiliar project, never as an
// error that blocks every request until the panel is reopened.
function sameRevisionProject(p) {
  try {
    return p === revisionProject;
  } catch (invalidProject) {
    return false;
  }
}
function revisionProjectFor() {
  var p = project();
  // Conservative wrapper comparison: an unfamiliar project always invalidates IDs.
  // Real-AE checkpoint must verify stable repeated app.project access and revision.
  if (!sameRevisionProject(p)) {
    revisionProject = p;
    revisionEpoch += 1;
  }
  if (!integer(p.revision, 0)) fail("UNSUPPORTED", "Native project revision is unavailable.");
  return p;
}
// Project-scoped fence for createComp plans; any native project edit changes it.
function projectRevision() {
  var p = revisionProjectFor(),
    active = "none";
  if (p.activeItem) active = p.activeItem.id;
  return (
    "r1-" +
    revisionNonce +
    "_" +
    revisionEpoch +
    "_" +
    p.revision +
    "_" +
    mutationSerial +
    "_p_" +
    revisionHash(p.numItems + ":" + active)
  );
}
function stateRevision(comp) {
  var p = revisionProjectFor(),
    signature,
    i,
    layer;
  if (comp.numLayers > contract.limits.inspectLayers)
    fail("LIMIT_EXCEEDED", "Comp exceeds the current state-fencing limit.");
  // D8: comp time and layer selection stay out, so scrubbing or clicking
  // layers never makes a plan stale. Execution captures the live selection.
  signature = compSummary(comp);
  signature.timeSeconds = null;
  signature = stringify(signature);
  for (i = 1; i <= comp.numLayers; i += 1) {
    layer = comp.layer(i);
    signature += "|" + layer.id + ":" + layer.index;
  }
  return (
    "r1-" +
    revisionNonce +
    "_" +
    revisionEpoch +
    "_" +
    p.revision +
    "_" +
    mutationSerial +
    "_" +
    comp.id +
    "_" +
    revisionHash(signature)
  );
}
function batchFail(code, message, index) {
  throw { agentCode: code, description: message, operationIndex: index };
}
function exactFields(value, names, optional) {
  var key, i, found;
  if (!record(value)) return false;
  for (i = 0; i < names.length; i += 1) if (!own(value, names[i])) return false;
  for (key in value)
    if (own(value, key)) {
      found = false;
      for (i = 0; i < names.length; i += 1) if (key === names[i]) found = true;
      if (!found && optional) {
        for (i = 0; i < optional.length; i += 1) if (key === optional[i]) found = true;
      }
      if (!found) return false;
    }
  return true;
}
function boundedNumber(value, min, max) {
  return typeof value === "number" && isFinite(value) && value >= min && value <= max;
}
function vectorMatches(value, dimensions, min, max) {
  var i;
  if (!(value instanceof Array) || value.length !== dimensions) return false;
  for (i = 0; i < value.length; i += 1) if (!boundedNumber(value[i], min, max)) return false;
  return true;
}
function boundedText(value, max) {
  return (
    typeof value === "string" && value.length >= 1 && value.length <= max && !/[\x00]/.test(value)
  );
}
function validItemName(value) {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= contract.batch.projectHousekeeping.nameMax &&
    !/[\x00-\x1f\x7f]/.test(value)
  );
}
function batchRef(value) {
  return (
    typeof value === "string" &&
    /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value) &&
    value !== "constructor" &&
    value !== "prototype" &&
    value !== "__proto__"
  );
}
// "generated:<hash>" or an absolute Windows/macOS path to a .ffx without "." / ".." parts.
function validPresetFile(value) {
  var presets = contract.batch.presets,
    parts,
    i,
    rest;
  if (typeof value !== "string" || value.length === 0 || value.indexOf("\0") !== -1) return false;
  if (value.substr(0, presets.generated.length) === presets.generated)
    return new RegExp(presets.generatedPattern).test(value);
  if (
    value.length > presets.maxPath ||
    value.substr(value.length - presets.extension.length).toLowerCase() !== presets.extension
  )
    return false;
  if (/^[A-Za-z]:[\\\/]/.test(value)) {
    rest = value.substr(2);
    if (/[<>"|?*%\u0000-\u001f]/.test(rest) || rest.indexOf(":") !== -1) return false;
    parts = rest.split(/[\\\/]/);
    for (i = 0; i < parts.length; i += 1) if (parts[i] === ".." || parts[i] === ".") return false;
    return true;
  }
  if (value.charAt(0) === "/") {
    if (value.indexOf("//") !== -1 || /[\\%\u0000-\u001f]/.test(value)) return false;
    parts = value.split("/");
    for (i = 0; i < parts.length; i += 1) if (parts[i] === ".." || parts[i] === ".") return false;
    return true;
  }
  return false;
}
function writeSpec(path) {
  var i, spec;
  if (!(path instanceof Array) || path.length !== 2) return null;
  for (i = 0; i < contract.batch.properties.length; i += 1) {
    spec = contract.batch.properties[i];
    if (path[0] === spec.path[0] && path[1] === spec.path[1]) return spec;
  }
  // D27: the separated Position X/Y children are valid paths too.
  for (i = 0; i < contract.batch.separatedProperties.length; i += 1) {
    spec = contract.batch.separatedProperties[i];
    if (path[0] === spec.path[0] && path[1] === spec.path[1]) return spec;
  }
  for (i = 0; i < contract.batch.threeDProperties.length; i += 1) {
    spec = contract.batch.threeDProperties[i];
    if (path[0] === spec.path[0] && path[1] === spec.path[1]) return spec;
  }
  for (i = 0; i < contract.batch.optionProperties.length; i += 1) {
    spec = contract.batch.optionProperties[i];
    if (path[0] === spec.path[0] && path[1] === spec.path[1]) return spec;
  }
  return null;
}
// The option table entry for a matchName path, when it is one. Both path
// parts compare: "ADBE Casts Shadows" exists in two groups.
function optionSpec(path) {
  var spec = writeSpec(path);
  return spec !== null && own(spec, "on") ? spec : null;
}
function writeValueMatches(value, spec) {
  if (spec.dimensions === 1) return boundedNumber(value, spec.min, spec.max);
  return (
    vectorMatches(value, spec.dimensions, spec.min, spec.max) ||
    (own(spec, "threeDDimensions") &&
      vectorMatches(value, spec.threeDDimensions, spec.min, spec.max))
  );
}
function cameraOrLight(layer) {
  return layer instanceof CameraLayer || layer instanceof LightLayer;
}
// 3D transforms: values are [x, y, z] and the X/Y rotations exist.
function spatialLayer(layer) {
  return !!layer.threeDLayer || cameraOrLight(layer);
}
// Whether an operation may edit a camera or light (contract.batch.cameraLight).
// Option paths pass only for camera/light options; the camera-vs-light kind
// check runs in preflight where the layer kind is known.
function cameraLightEditAllowed(op) {
  var rules = contract.batch.cameraLight,
    path = op.path,
    spec;
  if (listed(rules.operations, op.op)) return true;
  if (op.op === "setExpression") {
    if (op.effect !== null) return false;
    path = op.property;
  }
  if (!listed(rules.propertyOperations, op.op)) return false;
  if (listed(rules.hiddenProperties, path[1])) return false;
  spec = writeSpec(path);
  if (spec === null) return false;
  return !own(spec, "on") || spec.on === "camera" || spec.on === "light";
}
// Transform properties AE only offers on 3D layers, cameras and lights.
function threeDOnly(path) {
  var i;
  if (path[1] === "ADBE Position_2") return true;
  for (i = 0; i < contract.batch.threeDProperties.length; i += 1)
    if (contract.batch.threeDProperties[i].path[1] === path[1]) return true;
  return false;
}
function requireThreeDPath(path, threeD) {
  if (!threeD && threeDOnly(path))
    fail(
      "UNSUPPORTED",
      "This property needs a 3D layer; switch threeD on with setLayerSwitches first."
    );
}
// A 2-element write on a 3D layer would silently reset its Z.
function checkValueLength(op, threeD) {
  var spec = writeSpec(op.path),
    size,
    i;
  if (!own(spec, "threeDDimensions")) return;
  size = threeD ? spec.threeDDimensions : spec.dimensions;
  if (op.op === "setProperty") {
    if (op.value.length === size) return;
  } else if (op.op === "setKeyframes") {
    for (i = 0; i < op.keys.length && op.keys[i].value.length === size; i += 1);
    if (i === op.keys.length) {
      if (threeD) return;
      for (i = 0; i < op.keys.length; i += 1)
        if (
          (own(op.keys[i], "inTangent") && op.keys[i].inTangent.length !== 2) ||
          (own(op.keys[i], "outTangent") && op.keys[i].outTangent.length !== 2)
        )
          fail("INVALID_VALUE", "The layer is 2D: its key tangents are [x, y].");
      return;
    }
  } else return;
  fail(
    "INVALID_VALUE",
    threeD
      ? "The layer is 3D: these values are [x, y, z]."
      : "The layer is 2D: these values are [x, y]."
  );
}
// Stage 9b effect values: number, checkbox boolean, "#RRGGBB", 2D/3D point,
// same-comp layer target or null. The native parameter type is checked in AE.
function effectValue(value) {
  var bound = contract.batch.effects.valueBound;
  return (
    value === null ||
    typeof value === "boolean" ||
    boundedNumber(value, -bound, bound) ||
    (typeof value === "string" && /^#[0-9A-Fa-f]{6}$/.test(value)) ||
    (value instanceof Array &&
      (value.length === 2 || value.length === 3) &&
      vectorMatches(value, value.length, -bound, bound)) ||
    (exactFields(value, ["self"]) && value.self === true) ||
    batchField(value, "layer")
  );
}
// D15: mirror of packages/contracts/src/expression.ts expressionTextProblem. The
// text is data for AE's expression engine; this scanner is belt-and-braces. It
// refuses what it cannot classify with certainty (regex and template literals,
// backslash escapes outside strings, \u and \x anywhere) instead of guessing.
function exprLineTerminator(code) {
  return code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
}
function exprInBracketIndexValue(delims) {
  var k, d;
  for (k = delims.length - 1; k >= 0; k -= 1) {
    d = delims[k];
    if (d.kind === "[" && d.indexing) return true;
    if ((d.kind === "(" && d.call) || d.kind === "{") return false;
  }
  return false;
}
function exprInAnyBracketIndex(delims) {
  var k;
  for (k = delims.length - 1; k >= 0; k -= 1) {
    if (delims[k].kind === "[" && delims[k].indexing) return true;
  }
  return false;
}
function expressionTextProblem(source) {
  var limits = contract.batch.expressions,
    n = source.length,
    i = 0,
    prev = "none",
    prevWord = "",
    delims = [],
    closedCondition = false,
    prevString = false,
    prevPlus = false,
    c,
    s,
    text,
    next,
    end,
    j,
    word,
    division,
    escaped,
    condition,
    grouping,
    top,
    keepThis,
    keepPlus;
  if (typeof source !== "string" || n === 0 || n > limits.maxLength)
    return "Expressions are 1-" + limits.maxLength + " characters.";
  if (source.indexOf("\0") !== -1) return "Expressions cannot contain NUL characters.";
  while (i < n) {
    c = source.charAt(i);
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i += 1;
      continue;
    }
    if (c === "/") {
      next = source.charAt(i + 1);
      if (next === "/") {
        // A line comment ends at any JS line terminator (LF, CR, U+2028, U+2029).
        i += 2;
        while (i < n && !exprLineTerminator(source.charCodeAt(i))) i += 1;
        continue;
      }
      if (next === "*") {
        end = source.indexOf("*/", i + 2);
        if (end < 0) return "Unterminated comment.";
        i = end + 2;
        continue;
      }
      division = prev === "value" && !closedCondition;
      if (prev === "keyword" && !listed(limits.regexKeywords, prevWord)) division = true;
      if (!division)
        return "Regular expression literals are not supported; use plain string and math code.";
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'") {
      text = "";
      i += 1;
      for (;;) {
        if (i >= n || source.charAt(i) === "\n" || source.charAt(i) === "\r")
          return "Unterminated string.";
        s = source.charAt(i);
        if (s === c) break;
        if (s === "\\") {
          escaped = source.charAt(i + 1);
          if (escaped === "") return "Unterminated string.";
          if (escaped === "u" || escaped === "x" || escaped === "U" || escaped === "X")
            return "Backslash-u and backslash-x escapes are not supported.";
          if (escaped >= "0" && escaped <= "7") return "Octal string escapes are not supported.";
          if (exprLineTerminator(source.charCodeAt(i + 1))) {
            if (escaped === "\r" && source.charAt(i + 2) === "\n") i += 3;
            else i += 2;
            continue;
          }
          if (escaped === "n") text += "\n";
          else if (escaped === "r") text += "\r";
          else if (escaped === "t") text += "\t";
          else if (escaped === "b") text += "\b";
          else if (escaped === "f") text += "\f";
          else if (escaped === "v") text += "\v";
          else text += escaped;
          i += 2;
          continue;
        }
        text += s;
        i += 1;
      }
      if (listed(limits.blockedStrings, text))
        return "'" + text + "' is not allowed in expressions.";
      if (exprInBracketIndexValue(delims) || (exprInAnyBracketIndex(delims) && prevPlus))
        return "String indexing is not allowed in expressions.";
      i += 1;
      prev = "value";
      prevWord = "";
      closedCondition = false;
      prevString = true;
      prevPlus = false;
      continue;
    }
    if (source.charCodeAt(i) > 126)
      return "Use plain ASCII outside strings and comments (no other spaces or line separators).";
    if (c === "`") return "Template literals are not supported.";
    if (c === "\\") return "Backslash escapes outside strings are not supported.";
    if (c === "#" || c === "@")
      return "Directives (#include, @include, @target) are not supported.";
    // V8 reads <!-- as a line comment anywhere and --> at a line start, so the
    // scanner and the engine would disagree about what is code.
    if (c === "<" && source.substr(i, 4) === "<!--")
      return "HTML-like comment openers (<!--) are not supported in expressions.";
    if (c === "-" && source.substr(i, 3) === "-->")
      return "HTML-like comment closers (-->) are not supported in expressions; write a space, for example n-- > 0.";
    if (/[A-Za-z_$]/.test(c)) {
      j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(source.charAt(j))) j += 1;
      word = source.substring(i, j);
      if (listed(limits.blocked, word)) return "'" + word + "' is not allowed in expressions.";
      prevWord = word;
      prev = "value";
      if (listed(limits.regexKeywords, word) || listed(limits.conditionKeywords, word))
        prev = "keyword";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      // Scan the literal only, so a name chained on it (1..constructor) is checked.
      j =
        i +
        /^(?:0[xX][0-9A-Fa-f]+|[0-9]+(?:\.[0-9]*)?(?:[eE][+-]?[0-9]+)?)/.exec(source.substr(i))[0]
          .length;
      if (j < n && /[A-Za-z0-9_$]/.test(source.charAt(j)))
        return "Numbers must be followed by an operator or space.";
      prev = "value";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
      i = j;
      continue;
    }
    if (c === "(") {
      delims[delims.length] = {
        kind: "(",
        condition: prev === "keyword" && listed(limits.conditionKeywords, prevWord),
        call: prev === "value" && !closedCondition,
        indexing: false
      };
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
    } else if (c === ")") {
      condition = false;
      grouping = false;
      if (delims.length > 0 && delims[delims.length - 1].kind === "(") {
        top = delims.pop();
        condition = top.condition;
        grouping = !top.call && !top.condition;
      }
      keepThis = grouping && prev === "value" && prevWord === "this";
      prev = "value";
      prevWord = keepThis ? "this" : "";
      closedCondition = condition;
      prevString = false;
      prevPlus = false;
    } else if (c === "[") {
      if (prev === "value" && !closedCondition && prevWord === "this")
        return "'this[' is not allowed in expressions.";
      delims[delims.length] = {
        kind: "[",
        condition: false,
        call: false,
        indexing: (prev === "value" && !closedCondition) || prev === "brace"
      };
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
    } else if (c === "]") {
      if (delims.length > 0 && delims[delims.length - 1].kind === "[") delims.pop();
      prev = "value";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
    } else if (c === "{") {
      delims[delims.length] = { kind: "{", condition: false, call: false, indexing: false };
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
    } else if (c === "}") {
      if (delims.length > 0 && delims[delims.length - 1].kind === "{") delims.pop();
      prev = "brace";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
    } else if (c === "+") {
      if (exprInAnyBracketIndex(delims) && prevString)
        return "String indexing is not allowed in expressions.";
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = true;
    } else {
      keepPlus = prevPlus && c === "=" && i > 0 && source.charAt(i - 1) === "+";
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = keepPlus;
    }
    i += 1;
  }
  return "";
}
function effectEase(value) {
  return (
    value === "linear" ||
    value === "hold" ||
    value === "ease" ||
    value === "easeIn" ||
    value === "easeOut"
  );
}
function anyNonzeroSpeed(eases) {
  var i;
  for (i = 0; i < eases.length; i += 1) if (eases[i].speed !== 0) return true;
  return false;
}
// D27: effect keys also accept custom eases with one descriptor per side.
function effectEaseSpec(key) {
  if (key.ease === "custom")
    return (
      validTemporalArray(key.incoming) &&
      validTemporalArray(key.outgoing) &&
      key.incoming.length === 1 &&
      key.outgoing.length === 1
    );
  return effectEase(key.ease);
}
function effectField(value, type) {
  var i, seen;
  if (type === "boolean") return typeof value === "boolean";
  if (type === "effectMatchName")
    return typeof value === "string" && listed(contract.batch.effects.matchNames, value);
  if (type === "effectRef") return value === null || batchRef(value);
  if (type === "effectName") return value === null || boundedText(value, 256);
  if (type === "paramMatchName") return boundedText(value, 256);
  if (type === "effectTarget")
    return (
      (exactFields(value, ["ref"]) && batchRef(value.ref)) ||
      (exactFields(value, ["index", "matchName"]) &&
        integer(value.index, 1, contract.batch.limits.inspectEffects) &&
        boundedText(value.matchName, 256))
    );
  if (type === "effectParams" || type === "effectParamPatch") {
    if (
      !(value instanceof Array) ||
      value.length > contract.batch.limits.effectParams ||
      (type === "effectParamPatch" && value.length < 1)
    )
      return false;
    seen = {};
    for (i = 0; i < value.length; i += 1) {
      if (
        !exactFields(value[i], ["param", "value"]) ||
        !boundedText(value[i].param, 256) ||
        !effectValue(value[i].value) ||
        own(seen, "$" + value[i].param)
      )
        return false;
      seen["$" + value[i].param] = true;
    }
    return true;
  }
  if (type === "effectKeys") {
    if (!(value instanceof Array) || value.length < 1 || value.length > contract.batch.limits.keys)
      return false;
    for (i = 0; i < value.length; i += 1) {
      // D27: custom eases also carry one incoming/outgoing descriptor per
      // side; the first key's incoming and the last key's outgoing speed
      // must be zero (AE reports zero speed there natively).
      if (
        !record(value[i]) ||
        !exactFields(
          value[i],
          value[i].ease === "custom"
            ? ["frame", "value", "ease", "incoming", "outgoing"]
            : ["frame", "value", "ease"]
        ) ||
        !integer(value[i].frame, 0) ||
        !effectValue(value[i].value) ||
        value[i].value === null ||
        record(value[i].value) ||
        !effectEaseSpec(value[i]) ||
        (value[i].ease === "custom" &&
          ((i === 0 && anyNonzeroSpeed(value[i].incoming)) ||
            (i === value.length - 1 && anyNonzeroSpeed(value[i].outgoing)))) ||
        (i > 0 && value[i].frame <= value[i - 1].frame)
      )
        return false;
    }
    return true;
  }
  return false;
}
function batchField(value, type) {
  var i, key, seen;
  if (
    type === "boolean" ||
    type === "effectMatchName" ||
    type === "effectRef" ||
    type === "effectName" ||
    type === "paramMatchName" ||
    type === "effectTarget" ||
    type === "effectParams" ||
    type === "effectParamPatch" ||
    type === "effectKeys"
  )
    return effectField(value, type);
  if (type === "ref") return batchRef(value);
  if (type === "presetFile") return validPresetFile(value);
  if (type === "presetKeep") {
    if (value === null) return true;
    if (
      !(value instanceof Array) ||
      value.length < 1 ||
      value.length > contract.batch.presets.maxKeep
    )
      return false;
    seen = {};
    for (i = 0; i < value.length; i += 1) {
      if (
        typeof value[i] !== "string" ||
        !listed(contract.batch.effects.matchNames, value[i]) ||
        own(seen, "$" + value[i])
      )
        return false;
      seen["$" + value[i]] = true;
    }
    return true;
  }
  if (type === "expressionEffect") return value === null || effectField(value, "effectTarget");
  if (type === "sourceLayers") return sourceLayersField(value);
  if (type === "shapeField") return boundedText(value, 64);
  if (type === "expressionProperty") return boundedText(value, 256) || !!writeSpec(value);
  if (type === "expressionText")
    return (
      value === null ||
      (typeof value === "string" &&
        value.length >= 1 &&
        value.length <= contract.batch.expressions.maxLength)
    );
  if (type === "markerTarget")
    return (
      (exactFields(value, ["comp"]) && value.comp === true) ||
      (exactFields(value, ["layer"]) && batchField(value.layer, "layer"))
    );
  if (type === "markers") {
    if (
      !(value instanceof Array) ||
      value.length < 1 ||
      value.length > contract.batch.markers.perOperation
    )
      return false;
    for (i = 0; i < value.length; i += 1)
      if (
        !exactFields(value[i], ["frame", "comment", "duration", "label"]) ||
        !integer(value[i].frame, 0) ||
        typeof value[i].comment !== "string" ||
        value[i].comment.length > contract.batch.markers.commentLength ||
        /[\x00]/.test(value[i].comment) ||
        !integer(value[i].duration, 0) ||
        !integer(value[i].label, 0, contract.batch.markers.labels)
      )
        return false;
    return true;
  }
  if (type === "name") return boundedText(value, 256);
  if (type === "optionalName") return value === null || boundedText(value, 256);
  // rename/renameItem expressions: absent, or the only allowed value "keep".
  if (type === "optionalExpressionsKeep") return value === undefined || value === "keep";
  if (type === "blendMode")
    return typeof value === "string" && own(contract.batch.blendModes, value);
  if (type === "matteType")
    return value === null || (typeof value === "string" && own(contract.batch.matteTypes, value));
  if (type === "layerSwitches") return validLayerSwitches(value);
  if (type === "text") return boundedText(value, contract.batch.limits.textLength);
  if (type === "replacementText")
    return (
      typeof value === "string" &&
      value.length <= contract.batch.limits.textLength &&
      !/[\x00]/.test(value)
    );
  if (type === "index") return integer(value, 1);
  if (type === "pair") return vectorMatches(value, 2, -100000, 100000);
  if (type === "optionalPair") return value === null || vectorMatches(value, 2, -100000, 100000);
  if (type === "optionalVector3") return value === null || vectorMatches(value, 3, -100000, 100000);
  if (type === "optionalCameraZoom") return value === null || boundedNumber(value, 1, 1000000);
  if (type === "optionalBoolean") return value === null || typeof value === "boolean";
  if (type === "lightType")
    return typeof value === "string" && own(contract.batch.lightTypes, value);
  if (type === "optionalIntensity") return value === null || boundedNumber(value, -100000, 100000);
  if (type === "optionalRgb") return value === null || vectorMatches(value, 3, 0, 1);
  if (type === "optionalCopyLayer") return value === null || batchField(value, "copyLayer");
  if (type === "optionalLayer") return value === null || batchField(value, "layer");
  if (type === "size") return vectorMatches(value, 2, 1, 32000);
  if (type === "solidSize")
    return vectorMatches(value, 2, 4, 30000) && integer(value[0], 4) && integer(value[1], 4);
  if (type === "rgb") return vectorMatches(value, 3, 0, 1);
  if (type === "shape") return typeof value === "string" && own(contract.batch.shapeFields, value);
  if (type === "polygonPoints")
    return integer(value, 3) && value <= contract.batch.limits.polygonPoints;
  if (type === "radius") return boundedNumber(value, 1, contract.batch.geometryCoordinate);
  if (type === "starRoundness")
    return boundedNumber(value, 0, contract.batch.shapeGeometry.roundnessPercentMax);
  if (type === "shapeAngle")
    return boundedNumber(value, -contract.batch.shapeAngle, contract.batch.shapeAngle);
  if (type === "fillRule") return typeof value === "string" && own(contract.batch.fillRules, value);
  if (type === "shapeGeometryPatch") return record(value) && objectHasAnyKey(value);
  if (type === "gradientPatch") return record(value) && objectHasAnyKey(value);
  if (type === "geometry") return validShapeGeometry(value);
  if (type === "style") return validTextStyle(value, true);
  if (type === "roundness") return boundedNumber(value, 0, contract.batch.geometryCoordinate);
  if (type === "trimPatch") return validTrimPatch(value);
  if (type === "shapeModifierType")
    return typeof value === "string" && own(contract.batch.shapeModifiers.types, value);
  if (type === "shapeModifierParams") return validShapeModifierParams(value);
  if (type === "imageFile") return validImageFile(value);
  if (type === "importFile") return validImportFile(value);
  if (type === "importAs")
    return typeof value === "string" && listed(contract.batch.importFile.asValues, value);
  if (type === "importFrameRate")
    return (
      value === null ||
      boundedNumber(
        value,
        contract.batch.importFile.frameRateMin,
        contract.batch.importFile.frameRateMax
      )
    );
  if (type === "optionalFolderTarget") return value === null || batchField(value, "folderTarget");
  if (type === "optionalProjectItem") return value === null || batchField(value, "projectItem");
  if (type === "optionalPosition") return value === null || batchField(value, "pair");
  if (type === "projectItemId") return exactFields(value, ["id"]) && integer(value.id, 1);
  if (type === "fitSize")
    return vectorMatches(value, 2, 0, 32000) && (value[0] === 0) === (value[1] === 0);
  if (type === "frameOffset") return integer(value, -9007199254740991) && value !== 0;
  if (type === "signedFrame") return integer(value, -9007199254740991);
  if (type === "timeFactor")
    return (
      boundedNumber(value, contract.batch.timeFactor.min, contract.batch.timeFactor.max) &&
      value !== 1
    );
  if (type === "timingPatch") {
    if (!record(value)) return false;
    i = 0;
    for (key in value)
      if (own(value, key)) {
        if (key !== "inFrame" && key !== "outFrame" && key !== "startFrame") return false;
        if (!integer(value[key], -9007199254740991)) return false;
        i += 1;
      }
    return i > 0;
  }
  if (type === "compSize")
    return vectorMatches(value, 2, 4, 30000) && integer(value[0], 4) && integer(value[1], 4);
  if (type === "compPatch") return validCompPatch(value);
  if (type === "frameRate") return boundedNumber(value, 1, 999);
  if (type === "pixelAspect") return boundedNumber(value, 0.01, 100);
  if (type === "actionId")
    return typeof value === "string" && /^[a-z][a-z0-9_.-]{0,63}$/.test(value);
  if (type === "optionalRef") return value === null || batchRef(value);
  if (type === "ownerActionParams") {
    if (!record(value)) return false;
    i = 0;
    for (key in value)
      if (own(value, key)) {
        i += 1;
        if (i > 32) return false;
        if (typeof value[key] === "number") {
          if (!isFinite(value[key])) return false;
        } else if (typeof value[key] === "boolean") {
          // valid
        } else if (typeof value[key] === "string") {
          if (value[key].indexOf("\0") !== -1 || value[key].length > 256) return false;
        } else return false;
      }
    return true;
  }
  if (type === "layers") {
    if (
      !(value instanceof Array) ||
      value.length < 1 ||
      value.length > contract.limits.inspectLayers
    )
      return false;
    key = {};
    for (i = 0; i < value.length; i += 1) {
      if (!batchField(value[i], "layer") || own(key, targetIdentity(value[i]))) return false;
      key[targetIdentity(value[i])] = true;
    }
    return true;
  }
  if (type === "vectorPath" || type === "groupPath") {
    i = 0;
    if (type === "groupPath") i = 1;
    if (
      !(value instanceof Array) ||
      value.length < 1 - i ||
      value.length > contract.batch.limits.vectorDepth - i
    )
      return false;
    for (i = 0; i < value.length; i += 1)
      if (!integer(value[i], 1, contract.batch.limits.vectorItems)) return false;
    return true;
  }
  if (
    type === "fillPatch" ||
    type === "strokePatch" ||
    type === "fillStyle" ||
    type === "strokeStyle"
  )
    return validPaint(value, type);
  if (type === "stylePatch") return validTextStyle(value, false);
  if (type === "layer" || type === "projectItem")
    return (
      (exactFields(value, ["id"]) && integer(value.id, 1)) ||
      (exactFields(value, ["ref"]) && batchRef(value.ref))
    );
  if (type === "itemName") return validItemName(value);
  if (type === "folderTarget")
    return (
      batchField(value, "projectItem") || (exactFields(value, ["root"]) && value.root === true)
    );
  if (type === "projectItems") {
    if (
      !(value instanceof Array) ||
      value.length < 1 ||
      value.length > contract.batch.limits.moveItems
    )
      return false;
    for (i = 0; i < value.length; i += 1) if (!batchField(value[i], "projectItem")) return false;
    return true;
  }
  if (type === "parent") return value === null || batchField(value, "layer");
  if (type === "path") return !!writeSpec(value);
  if (type === "value")
    return (
      boundedNumber(value, -1000000, 1000000) ||
      vectorMatches(value, 2, -1000000, 1000000) ||
      vectorMatches(value, 3, -1000000, 1000000)
    );
  if (type === "keys" || type === "frames") {
    if (!(value instanceof Array) || value.length < 1 || value.length > contract.batch.limits.keys)
      return false;
    for (i = 0; i < value.length; i += 1) {
      key = value[i];
      if (type === "frames") {
        if (!integer(key, 0) || (i > 0 && key <= value[i - 1])) return false;
      } else if (
        !validBatchKeyFields(key) ||
        !integer(key.frame, 0) ||
        !batchField(key.value, "value") ||
        (key.interpolation !== "linear" &&
          key.interpolation !== "hold" &&
          key.interpolation !== "bezier") ||
        (i > 0 && key.frame <= value[i - 1].frame)
      )
        return false;
    }
    return true;
  }
  if (type === "frame") return integer(value, 0);
  // D27: setKeyEase payload - null (every key) or a frames list; the ease
  // itself is validated with "batchEase".
  if (type === "keyEaseFrames") return value === null || batchField(value, "frames");
  if (type === "batchEase") return validBatchEaseFields(value);
  if (type === "autoOrientMode")
    return typeof value === "string" && own(contract.batch.autoOrient, value);
  if (type === "timeStretch")
    return (
      boundedNumber(value, contract.batch.timeOps.stretchMin, contract.batch.timeOps.stretchMax) ||
      boundedNumber(value, -contract.batch.timeOps.stretchMax, -contract.batch.timeOps.stretchMin)
    );
  if (type === "timeRemapKeys") {
    if (value === null) return true;
    if (!(value instanceof Array) || value.length < 1 || value.length > contract.batch.limits.keys)
      return false;
    for (i = 0; i < value.length; i += 1) {
      key = value[i];
      if (
        !exactFields(key, ["frame", "sourceFrame", "interpolation"]) ||
        !integer(key.frame, 0) ||
        !integer(key.sourceFrame, 0) ||
        !listed(contract.batch.timeOps.interpolations, key.interpolation) ||
        (i > 0 && key.frame <= value[i - 1].frame)
      )
        return false;
    }
    return true;
  }
  if (type === "parentKeep") return value === "world" || value === "values";
  if (type === "layerStyleName")
    return typeof value === "string" && own(contract.batch.layerStyles.writable, value);
  if (type === "layerStyleParams") {
    if (!record(value)) return false;
    for (i in value) if (own(value, i)) return true;
    return false;
  }
  if (type === "copyLayer") return validCopyLayer(value);
  if (type === "copyTargets") return validCopyTargets(value);
  if (type === "copyProperties") return validCopyProperties(value);
  if (type === "copyEffectSelectors") return validCopyEffectSelectors(value);
  if (type === "recolorMap") return validRecolorMap(value);
  if (type === "optionalCompIds") return validOptionalCompIds(value);
  if (type === "optionalRecolorLayers") return validOptionalRecolorLayers(value);
  if (type === "fitFontLayers") return validFitFontLayers(value);
  if (type === "fitFontKeep") return value === "width" || value === "size";
  if (type === "layoutLayers") return validLayoutLayers(value);
  if (type === "alignTarget") return listed(contract.batch.layout.alignTargets, value);
  if (type === "alignX") return value === null || listed(contract.batch.layout.alignX, value);
  if (type === "alignY") return value === null || listed(contract.batch.layout.alignY, value);
  if (type === "layoutAxis") return listed(contract.batch.layout.axes, value);
  if (type === "distributeBy") return listed(contract.batch.layout.distributeBy, value);
  if (
    type === "maskTarget" ||
    type === "maskSpec" ||
    type === "maskPatch" ||
    type === "maskKeyProperty" ||
    type === "maskKeys"
  )
    return maskField(value, type);
  if (
    type === "optionalBox" ||
    type === "textAnimatorProperties" ||
    type === "optionalTextSelector" ||
    type === "textSelectorPatch" ||
    type === "animatorTarget" ||
    type === "textKeys"
  )
    return textAnimatorField(value, type);
  return false;
}
// Stage 17 item 5 (D28): text animator batch fields, mirroring batch.ts.
function textAnimatorField(value, type) {
  var A = contract.batch.textAnimators,
    i,
    key,
    count = 0;
  if (type === "optionalBox")
    return (
      value === null ||
      value === undefined ||
      (record(value) &&
        exactFields(value, ["width", "height"]) &&
        boundedNumber(value.width, 1, 30000) &&
        boundedNumber(value.height, 1, 30000))
    );
  if (type === "textAnimatorProperties") {
    if (!record(value)) return false;
    for (key in value)
      if (own(value, key)) {
        if (!own(A.props, key)) return false;
        count += 1;
      }
    if (count === 0) return false;
    return (
      (!own(value, "opacity") || boundedNumber(value.opacity, 0, A.opacityMax)) &&
      (!own(value, "position") ||
        vectorMatches(value.position, 2, -A.positionBound, A.positionBound)) &&
      (!own(value, "scale") || vectorMatches(value.scale, 2, -A.scaleMax, A.scaleMax)) &&
      (!own(value, "rotation") ||
        boundedNumber(value.rotation, -A.rotationBound, A.rotationBound)) &&
      (!own(value, "blur") || vectorMatches(value.blur, 2, 0, A.blurMax)) &&
      (!own(value, "fillColor") || vectorMatches(value.fillColor, 3, 0, 1)) &&
      (!own(value, "tracking") || boundedNumber(value.tracking, -A.trackingBound, A.trackingBound))
    );
  }
  if (type === "optionalTextSelector")
    return value === null || validExpressionSelector(value) || validSelectorPatch(value, false);
  if (type === "textSelectorPatch") return validSelectorPatch(value, true);
  if (type === "animatorTarget")
    return (
      record(value) &&
      ((exactFields(value, ["ref"]) && batchRef(value.ref)) ||
        (exactFields(value, ["index"]) &&
          integer(value.index, 1) &&
          value.index <= contract.batch.limits.inspectTextAnimators))
    );
  if (type === "textKeys") {
    if (!(value instanceof Array) || value.length < 1 || value.length > contract.batch.limits.keys)
      return false;
    for (i = 0; i < value.length; i += 1) {
      key = value[i];
      if (
        !exactFields(key, ["frame", "text"]) ||
        !integer(key.frame, 0) ||
        typeof key.text !== "string" ||
        key.text.length > contract.batch.limits.textLength ||
        key.text.indexOf("\0") >= 0 ||
        (i > 0 && key.frame <= value[i - 1].frame)
      )
        return false;
    }
    return true;
  }
  return false;
}
function validSelectorValue(value) {
  var A = contract.batch.textAnimators,
    i;
  if (boundedNumber(value, -A.percentBound, A.percentBound)) return true;
  if (!(value instanceof Array) || value.length < 1 || value.length > contract.batch.limits.keys)
    return false;
  for (i = 0; i < value.length; i += 1) {
    var key = value[i];
    if (
      !exactFields(key, ["frame", "value", "ease"]) ||
      !integer(key.frame, 0) ||
      !boundedNumber(key.value, -A.percentBound, A.percentBound) ||
      !effectEase(key.ease) ||
      (i > 0 && key.frame <= value[i - 1].frame)
    )
      return false;
  }
  return true;
}
// The Expression selector form of addTextAnimator, exclusive with the range fields.
function validExpressionSelector(value) {
  return (
    exactFields(value, ["expression", "basedOn"]) &&
    typeof value.expression === "string" &&
    value.expression.length >= 1 &&
    value.expression.length <= contract.batch.expressions.maxLength &&
    typeof value.basedOn === "string" &&
    own(contract.batch.textAnimators.basedOnByName, value.basedOn)
  );
}
function validSelectorPatch(value, nonEmpty) {
  var A = contract.batch.textAnimators,
    key,
    count = 0;
  if (!record(value)) return false;
  for (key in value)
    if (own(value, key)) {
      if (
        key !== "basedOn" &&
        key !== "shape" &&
        key !== "start" &&
        key !== "end" &&
        key !== "offset"
      )
        return false;
      count += 1;
    }
  if (nonEmpty && count === 0) return false;
  return (
    (!own(value, "basedOn") ||
      (typeof value.basedOn === "string" && own(A.basedOnByName, value.basedOn))) &&
    (!own(value, "shape") ||
      (typeof value.shape === "string" && own(A.shapesByName, value.shape))) &&
    (!own(value, "start") || validSelectorValue(value.start)) &&
    (!own(value, "end") || validSelectorValue(value.end)) &&
    (!own(value, "offset") || validSelectorValue(value.offset))
  );
}
function printableText(value, max) {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= max &&
    !/[\x00-\x1f\x7f-\x9f]/.test(value)
  );
}
function validMaskBox(value) {
  var g = contract.batch.geometryCoordinate;
  return (
    exactFields(value, ["x", "y", "width", "height"]) &&
    boundedNumber(value.x, -g, g) &&
    boundedNumber(value.y, -g, g) &&
    typeof value.width === "number" &&
    isFinite(value.width) &&
    value.width > 0 &&
    value.width <= g * 2 &&
    value.x + value.width <= g &&
    typeof value.height === "number" &&
    isFinite(value.height) &&
    value.height > 0 &&
    value.height <= g * 2 &&
    value.y + value.height <= g
  );
}
function validMaskPoints(points, expectedLength) {
  var g = contract.batch.geometryCoordinate,
    i;
  if (!(points instanceof Array) || points.length !== expectedLength) return false;
  for (i = 0; i < points.length; i += 1) if (!vectorMatches(points[i], 2, -g, g)) return false;
  return true;
}
function validMaskPath(value) {
  var masks = contract.batch.masks,
    key,
    count;
  if (!record(value) || !own(value, "vertices") || !own(value, "closed")) return false;
  for (key in value)
    if (
      own(value, key) &&
      key !== "vertices" &&
      key !== "closed" &&
      key !== "inTangents" &&
      key !== "outTangents"
    )
      return false;
  if (typeof value.closed !== "boolean") return false;
  if (
    !(value.vertices instanceof Array) ||
    value.vertices.length < masks.minVertices ||
    value.vertices.length > masks.maxVertices
  )
    return false;
  count = value.vertices.length;
  if (!validMaskPoints(value.vertices, count)) return false;
  if (own(value, "inTangents") && !validMaskPoints(value.inTangents, count)) return false;
  if (own(value, "outTangents") && !validMaskPoints(value.outTangents, count)) return false;
  return true;
}
function validMaskShape(value) {
  var key,
    count = 0;
  if (!record(value)) return false;
  for (key in value) if (own(value, key)) count += 1;
  if (count !== 1) return false;
  if (own(value, "rect")) return validMaskBox(value.rect);
  if (own(value, "ellipse")) return validMaskBox(value.ellipse);
  if (own(value, "path")) return validMaskPath(value.path);
  return false;
}
function maskShapeVertexCount(shape) {
  if (own(shape, "path")) return shape.path.vertices.length;
  return 4;
}
function maskShapeClosed(shape) {
  if (own(shape, "path")) return !!shape.path.closed;
  return true;
}
function validMaskKeyValue(property, value) {
  var masks = contract.batch.masks;
  if (property === "path") return validMaskShape(value);
  if (property === "feather") return vectorMatches(value, 2, 0, masks.featherMax);
  if (property === "opacity") return boundedNumber(value, 0, masks.opacityMax);
  if (property === "expansion")
    return boundedNumber(value, -masks.expansionBound, masks.expansionBound);
  return false;
}
function validMaskFields(value, requireShape) {
  var masks = contract.batch.masks,
    allowed = ["shape", "mode", "inverted", "feather", "expansion", "opacity", "name"],
    key,
    count = 0;
  if (!record(value)) return false;
  for (key in value) {
    if (!own(value, key)) continue;
    if (!listed(allowed, key)) return false;
    count += 1;
  }
  if (requireShape && !own(value, "shape")) return false;
  if (!requireShape && count === 0) return false;
  if (own(value, "shape") && !validMaskShape(value.shape)) return false;
  if (own(value, "mode") && !(typeof value.mode === "string" && own(masks.modes, value.mode)))
    return false;
  if (own(value, "inverted") && typeof value.inverted !== "boolean") return false;
  if (own(value, "feather") && !vectorMatches(value.feather, 2, 0, masks.featherMax)) return false;
  if (
    own(value, "expansion") &&
    !boundedNumber(value.expansion, -masks.expansionBound, masks.expansionBound)
  )
    return false;
  if (own(value, "opacity") && !boundedNumber(value.opacity, 0, masks.opacityMax)) return false;
  if (own(value, "name") && !printableText(value.name, masks.nameMax)) return false;
  return true;
}
function maskField(value, type) {
  var i, key;
  if (type === "maskTarget")
    return (
      record(value) &&
      ((exactFields(value, ["ref"]) && batchRef(value.ref)) ||
        (exactFields(value, ["index"]) &&
          integer(value.index, 1) &&
          value.index <= contract.batch.limits.inspectMasks))
    );
  if (type === "maskSpec") return validMaskFields(value, true);
  if (type === "maskPatch") return validMaskFields(value, false);
  if (type === "maskKeyProperty")
    return typeof value === "string" && listed(contract.batch.masks.keyProperties, value);
  if (type === "maskKeys") {
    if (!(value instanceof Array) || value.length < 1 || value.length > contract.batch.limits.keys)
      return false;
    for (i = 0; i < value.length; i += 1) {
      key = value[i];
      if (
        !exactFields(key, ["frame", "value", "ease"]) ||
        !integer(key.frame, 0) ||
        !effectEase(key.ease) ||
        (i > 0 && key.frame <= value[i - 1].frame)
      )
        return false;
    }
    return true;
  }
  return false;
}
function validateMaskOperation(op, maskRefs, index) {
  var identity = "$ref:" + op.layer.ref,
    i,
    expectedVertices,
    expectedClosed,
    count,
    closed;
  if (own(op.layer, "id")) identity = "$id:" + op.layer.id;
  if (op.op === "addMask") {
    if (op.ref === null) return;
    if (own(maskRefs, "$" + op.ref))
      batchFail("VALIDATION_FAILED", "Duplicate mask reference.", index);
    maskRefs["$" + op.ref] = identity;
    return;
  }
  if (own(op.mask, "ref")) {
    if (maskRefs["$" + op.mask.ref] !== identity)
      batchFail(
        "VALIDATION_FAILED",
        "Mask references must name an earlier addMask on the same layer.",
        index
      );
  } else if (!own(op.layer, "id"))
    batchFail(
      "VALIDATION_FAILED",
      "Inspected mask indices address inspected layer IDs; use mask refs on created layers.",
      index
    );
  if (op.op === "setMaskKeys") {
    expectedVertices = -1;
    expectedClosed = false;
    for (i = 0; i < op.keys.length; i += 1) {
      if (!validMaskKeyValue(op.property, op.keys[i].value))
        batchFail("INVALID_VALUE", "Invalid " + op.property + " key value for setMaskKeys.", index);
      if (op.property === "path") {
        count = maskShapeVertexCount(op.keys[i].value);
        closed = maskShapeClosed(op.keys[i].value);
        if (expectedVertices < 0) {
          expectedVertices = count;
          expectedClosed = closed;
        } else if (count !== expectedVertices || closed !== expectedClosed)
          batchFail(
            "INVALID_VALUE",
            "All path keys in one setMaskKeys call must have the same vertex count and closed flag.",
            index
          );
      }
    }
  }
}
function validRecolorMap(value) {
  var seen = {},
    i,
    entry,
    re = /^#[0-9A-F]{6}$/;
  if (
    !(value instanceof Array) ||
    value.length < 1 ||
    value.length > contract.batch.recolorLimits.maxPairs
  )
    return false;
  for (i = 0; i < value.length; i += 1) {
    entry = value[i];
    if (
      !exactFields(entry, ["from", "to", "rgb"]) ||
      typeof entry.from !== "string" ||
      !re.test(entry.from) ||
      typeof entry.to !== "string" ||
      !re.test(entry.to) ||
      !vectorMatches(entry.rgb, 3, 0, 1) ||
      own(seen, "$" + entry.from)
    )
      return false;
    seen["$" + entry.from] = true;
  }
  return true;
}
function validOptionalCompIds(value) {
  var seen = {},
    i;
  if (value === null) return true;
  if (
    !(value instanceof Array) ||
    value.length < 1 ||
    value.length > contract.batch.recolorLimits.maxComps
  )
    return false;
  for (i = 0; i < value.length; i += 1) {
    if (!integer(value[i], 1) || own(seen, "$" + value[i])) return false;
    seen["$" + value[i]] = true;
  }
  return true;
}
function validOptionalRecolorLayers(value) {
  var seen = {},
    i,
    key;
  if (value === null) return true;
  if (
    !(value instanceof Array) ||
    value.length < 1 ||
    value.length > contract.batch.recolorLimits.maxLayers
  )
    return false;
  for (i = 0; i < value.length; i += 1) {
    if (!validCopyLayer(value[i])) return false;
    key = copyLayerKey(value[i]);
    if (own(seen, key)) return false;
    seen[key] = true;
  }
  return true;
}
function validLayoutLayers(value) {
  var seen = {},
    i,
    key;
  if (
    !(value instanceof Array) ||
    value.length < 1 ||
    value.length > contract.batch.layout.maxLayers
  )
    return false;
  for (i = 0; i < value.length; i += 1) {
    if (!batchField(value[i], "layer")) return false;
    key = "$ref:" + value[i].ref;
    if (own(value[i], "id")) key = "$id:" + value[i].id;
    if (own(seen, key)) return false;
    seen[key] = true;
  }
  return true;
}
function validFitFontLayers(value) {
  var seen = {},
    i,
    key;
  if (
    !(value instanceof Array) ||
    value.length < 1 ||
    value.length > contract.batch.fitFontLimits.maxLayers
  )
    return false;
  for (i = 0; i < value.length; i += 1) {
    if (!batchField(value[i], "layer")) return false;
    key = "$ref:" + value[i].ref;
    if (own(value[i], "id")) key = "$id:" + value[i].id;
    if (own(seen, key)) return false;
    seen[key] = true;
  }
  return true;
}
function validateRecolorOperation(op, compId, refs, index) {
  var i,
    skipSet = {},
    compSet = null,
    seen = {},
    allSkipped,
    target,
    targetComp,
    key;
  if (compId !== null) {
    if (op.comps !== null)
      for (i = 0; i < op.comps.length; i += 1)
        if (op.comps[i] !== compId)
          batchFail(
            "VALIDATION_FAILED",
            "Cross-comp recolor requires a project-targeted plan ({project: true, expectRevision}).",
            index
          );
    if (op.skipComps !== null)
      for (i = 0; i < op.skipComps.length; i += 1)
        if (op.skipComps[i] === compId)
          batchFail("INVALID_VALUE", "skipComps cannot exclude the plan's target comp.", index);
  }
  if (op.skipComps !== null)
    for (i = 0; i < op.skipComps.length; i += 1) skipSet["$" + op.skipComps[i]] = true;
  if (op.comps !== null) {
    compSet = {};
    allSkipped = true;
    for (i = 0; i < op.comps.length; i += 1) {
      compSet["$" + op.comps[i]] = true;
      if (!own(skipSet, "$" + op.comps[i])) allSkipped = false;
    }
    if (op.skipComps !== null && allSkipped)
      batchFail("INVALID_VALUE", "No comps left to recolor after skipComps.", index);
  }
  if (op.layers !== null) {
    for (i = 0; i < op.layers.length; i += 1) {
      target = op.layers[i];
      if (compId === null) {
        if (!own(target, "compId"))
          batchFail(
            "VALIDATION_FAILED",
            "Project-targeted recolor layers must be addressed as {compId, id}.",
            index
          );
      } else {
        if (own(target, "compId") && target.compId !== compId)
          batchFail(
            "VALIDATION_FAILED",
            "Cross-comp recolor requires a project-targeted plan ({project: true, expectRevision}).",
            index
          );
        if (own(target, "ref") && !own(refs, "$" + target.ref))
          batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", index);
      }
      targetComp = compId;
      if (own(target, "compId")) targetComp = target.compId;
      if (targetComp !== null) {
        if (own(skipSet, "$" + targetComp))
          batchFail("INVALID_VALUE", "recolor layer belongs to a comp listed in skipComps.", index);
        if (compSet !== null && !own(compSet, "$" + targetComp))
          batchFail("INVALID_VALUE", "recolor layer belongs to a comp outside comps.", index);
      }
      key = "$ref:" + target.ref;
      if (own(target, "id")) key = "$comp:" + targetComp + ":id:" + target.id;
      if (own(seen, key)) batchFail("INVALID_VALUE", "Duplicate layer in recolor.", index);
      seen[key] = true;
    }
  }
}
function wildcardMatches(pattern, name) {
  var p = 0,
    n = 0,
    starIdx = -1,
    matchIdx = 0;
  while (n < name.length) {
    if (p < pattern.length && pattern.charAt(p) === name.charAt(n)) {
      p += 1;
      n += 1;
    } else if (p < pattern.length && pattern.charAt(p) === "*") {
      starIdx = p;
      matchIdx = n;
      p += 1;
    } else if (starIdx !== -1) {
      p = starIdx + 1;
      matchIdx += 1;
      n = matchIdx;
    } else return false;
  }
  while (p < pattern.length && pattern.charAt(p) === "*") p += 1;
  return p === pattern.length;
}
function wildcardCount(pattern) {
  var count = 0,
    i;
  for (i = 0; i < pattern.length; i += 1) if (pattern.charAt(i) === "*") count += 1;
  return count;
}
function copyLayerKey(target, fallbackCompId) {
  var cid = fallbackCompId;
  if (own(target, "compId")) cid = target.compId;
  if (own(target, "ref")) return "$ref:" + target.ref;
  if (cid === null || typeof cid === "undefined") return "$id:" + target.id;
  return "$comp:" + cid + ":id:" + target.id;
}
function validCopyLayer(value) {
  return (
    (exactFields(value, ["id"]) && integer(value.id, 1)) ||
    (exactFields(value, ["ref"]) && batchRef(value.ref)) ||
    (exactFields(value, ["compId", "id"]) && integer(value.compId, 1) && integer(value.id, 1))
  );
}
function validCopyTargets(value) {
  var i, seen, k;
  if (value instanceof Array) {
    if (value.length < 1) return false;
    seen = {};
    for (i = 0; i < value.length; i += 1) {
      if (!validCopyLayer(value[i])) return false;
      k = copyLayerKey(value[i], null);
      if (own(seen, k)) return false;
      seen[k] = true;
    }
    return true;
  }
  if (!exactFields(value, ["comps", "match"])) return false;
  if (!(value.comps instanceof Array) || value.comps.length < 1 || !boundedText(value.match, 256))
    return false;
  seen = {};
  for (i = 0; i < value.comps.length; i += 1) {
    if (!integer(value.comps[i], 1)) return false;
    k = "$" + value.comps[i];
    if (own(seen, k)) return false;
    seen[k] = true;
  }
  return true;
}
function validCopyPropertyPath(value) {
  var parts, i;
  if (!boundedText(value, 512)) return false;
  parts = value.split("/");
  if (parts.length < 1 || parts.length > contract.batch.copyLimits.maxPathSegments) return false;
  for (i = 0; i < parts.length; i += 1) {
    if (
      parts[i].length < 1 ||
      parts[i].length > 256 ||
      parts[i] === "__proto__" ||
      parts[i] === "constructor" ||
      parts[i] === "prototype"
    )
      return false;
  }
  return true;
}
function validCopyProperties(value) {
  var i, seen;
  if (!(value instanceof Array) || value.length < 1) return false;
  seen = {};
  for (i = 0; i < value.length; i += 1) {
    if (!validCopyPropertyPath(value[i]) || own(seen, "$" + value[i])) return false;
    seen["$" + value[i]] = true;
  }
  return true;
}
function validCopyEffectSelectors(value) {
  var i, seen, k;
  if (value === null) return true;
  if (!(value instanceof Array) || value.length < 1) return false;
  seen = {};
  for (i = 0; i < value.length; i += 1) {
    if (typeof value[i] === "number") {
      if (!integer(value[i], 1, contract.batch.limits.inspectEffects)) return false;
      k = "$i:" + value[i];
    } else if (typeof value[i] === "string") {
      if (!boundedText(value[i], 256)) return false;
      k = "$m:" + value[i];
    } else return false;
    if (own(seen, k)) return false;
    seen[k] = true;
  }
  return true;
}
function copyRootAllowed(roots, name) {
  var r;
  for (r = 0; r < roots.length; r += 1) if (roots[r] === name) return true;
  return false;
}
function validateCopyOperation(op, compId, refs, index) {
  var limits = contract.batch.copyLimits,
    fromKey,
    seen = {},
    comps = {},
    compCount = 0,
    i,
    tKey,
    cid;
  function checkScope(target) {
    if (compId === null) {
      if (!own(target, "compId"))
        batchFail(
          "VALIDATION_FAILED",
          "Project-targeted copy operations must address layers as {compId, id}.",
          index
        );
      return;
    }
    if (own(target, "compId") && target.compId !== compId)
      batchFail(
        "VALIDATION_FAILED",
        "Cross-comp copy requires a project-targeted plan ({project: true, expectRevision}).",
        index
      );
    if (own(target, "ref") && !own(refs, "$" + target.ref))
      batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", index);
  }
  checkScope(op.from);
  fromKey = copyLayerKey(op.from, compId);
  if (op.to instanceof Array) {
    if (op.to.length > limits.maxTargets)
      batchFail(
        "LIMIT_EXCEEDED",
        "Copy operations accept at most " + limits.maxTargets + " target layers.",
        index
      );
    for (i = 0; i < op.to.length; i += 1) {
      checkScope(op.to[i]);
      tKey = copyLayerKey(op.to[i], compId);
      if (tKey === fromKey)
        batchFail("INVALID_VALUE", "Target layer cannot be the source layer itself.", index);
      if (own(seen, tKey))
        batchFail("INVALID_VALUE", "Duplicate target layer in copy operation.", index);
      seen[tKey] = true;
      cid = compId;
      if (own(op.to[i], "compId")) cid = op.to[i].compId;
      if (cid !== null && !own(comps, "$" + cid)) {
        comps["$" + cid] = true;
        compCount += 1;
      }
    }
    if (compCount > limits.maxComps)
      batchFail(
        "LIMIT_EXCEEDED",
        "Copy operations accept at most " + limits.maxComps + " target comps.",
        index
      );
  } else {
    if (op.to.comps.length > limits.maxComps)
      batchFail(
        "LIMIT_EXCEEDED",
        "Copy operations accept at most " + limits.maxComps + " target comps.",
        index
      );
    if (wildcardCount(op.to.match) > limits.maxWildcards)
      batchFail(
        "LIMIT_EXCEEDED",
        "Wildcard pattern accepts at most " + limits.maxWildcards + " * wildcards.",
        index
      );
    if (compId !== null)
      for (i = 0; i < op.to.comps.length; i += 1)
        if (op.to.comps[i] !== compId)
          batchFail(
            "VALIDATION_FAILED",
            "Cross-comp copy requires a project-targeted plan ({project: true, expectRevision}).",
            index
          );
  }
  if (op.op === "copyAnimation") {
    if (op.properties.length > limits.maxProperties)
      batchFail(
        "LIMIT_EXCEEDED",
        "copyAnimation accepts at most " + limits.maxProperties + " property paths.",
        index
      );
    for (i = 0; i < op.properties.length; i += 1) {
      // Lens, light and material options are not copyable (UNSUPPORTED).
      if (optionSpec(op.properties[i].split("/")) !== null)
        batchFail(
          "UNSUPPORTED",
          "copyAnimation refuses camera, light and material options; set them on the target directly.",
          index
        );
      if (!copyRootAllowed(limits.roots, op.properties[i].split("/")[0]))
        batchFail(
          "INVALID_VALUE",
          "copyAnimation property paths start at " + limits.roots.join(", ") + ".",
          index
        );
    }
  } else if (op.effects !== null) {
    if (op.effects.length > contract.batch.limits.inspectEffects)
      batchFail("LIMIT_EXCEEDED", "Too many effect selectors in copyEffects.", index);
    for (i = 0; i < op.effects.length; i += 1)
      if (
        typeof op.effects[i] === "string" &&
        !listed(contract.batch.effects.matchNames, op.effects[i])
      )
        batchFail(
          "UNSUPPORTED",
          'Effect "' + op.effects[i] + '" is not a supported catalog effect.',
          index
        );
  }
}
function validLayerSwitches(value) {
  var cfg = contract.batch.layerSwitches,
    key,
    count = 0;
  if (!record(value)) return false;
  for (key in value) {
    if (!own(value, key)) continue;
    if (!listed(cfg.fields, key)) return false;
    count += 1;
  }
  if (count === 0) return false;
  if (own(value, "motionBlur") && typeof value.motionBlur !== "boolean") return false;
  if (own(value, "shy") && typeof value.shy !== "boolean") return false;
  if (own(value, "locked") && typeof value.locked !== "boolean") return false;
  if (own(value, "solo") && typeof value.solo !== "boolean") return false;
  if (own(value, "collapseTransformation") && typeof value.collapseTransformation !== "boolean")
    return false;
  if (own(value, "adjustmentLayer") && typeof value.adjustmentLayer !== "boolean") return false;
  if (own(value, "threeD") && typeof value.threeD !== "boolean") return false;
  if (
    own(value, "quality") &&
    (typeof value.quality !== "string" || !own(contract.batch.layerQualities, value.quality))
  )
    return false;
  if (own(value, "label") && !integer(value.label, 0, cfg.labelMax)) return false;
  return true;
}
// Stage 17 item 3 (D24): nonempty comp settings patch. The workArea <=
// durationFrames cross-check runs here when the patch carries its own
// durationFrames, and in the native preflight otherwise.
function validCompPatch(value) {
  var cs = contract.batch.compSettings,
    key,
    count = 0,
    area;
  if (!record(value)) return false;
  for (key in value) {
    if (!own(value, key)) continue;
    if (!listed(cs.fields, key)) return false;
    count += 1;
  }
  if (count === 0) return false;
  if (own(value, "size")) {
    if (!vectorMatches(value.size, 2, cs.sizeMin, cs.sizeMax)) return false;
    if (!integer(value.size[0], cs.sizeMin) || !integer(value.size[1], cs.sizeMin)) return false;
    if (value.size[0] > cs.sizeMax || value.size[1] > cs.sizeMax) return false;
  }
  if (
    own(value, "pixelAspect") &&
    !boundedNumber(value.pixelAspect, cs.pixelAspectMin, cs.pixelAspectMax)
  )
    return false;
  if (own(value, "frameRate") && !boundedNumber(value.frameRate, cs.frameRateMin, cs.frameRateMax))
    return false;
  if (own(value, "durationFrames") && !integer(value.durationFrames, 1)) return false;
  if (own(value, "background") && !vectorMatches(value.background, 3, 0, 1)) return false;
  if (own(value, "workArea")) {
    area = value.workArea;
    if (
      !record(area) ||
      !exactFields(area, ["startFrame", "endFrame"]) ||
      !integer(area.startFrame, 0) ||
      !integer(area.endFrame, 0) ||
      area.endFrame <= area.startFrame ||
      (own(value, "durationFrames") && area.endFrame > value.durationFrames)
    )
      return false;
  }
  if (own(value, "motionBlur") && typeof value.motionBlur !== "boolean") return false;
  if (
    own(value, "shutterAngle") &&
    !boundedNumber(value.shutterAngle, cs.shutterAngleMin, cs.shutterAngleMax)
  )
    return false;
  if (
    own(value, "shutterPhase") &&
    !boundedNumber(value.shutterPhase, cs.shutterPhaseMin, cs.shutterPhaseMax)
  )
    return false;
  return true;
}
function validLayerStyleParams(style, params) {
  var ls = contract.batch.layerStyles,
    spec = ls.writable[style],
    allowed = spec.fields,
    // Each style validates against its own native bounds (D31, probed on AE
    // 26.5), e.g. satin distance 1-250 vs dropShadow 0-30000.
    bounds = spec.bounds,
    key,
    count = 0,
    bound;
  if (!record(params)) return false;
  for (key in params) {
    if (!own(params, key)) continue;
    if (!listed(allowed, key)) return false;
    count += 1;
  }
  if (count === 0) return false;
  if (own(params, "enabled") && typeof params.enabled !== "boolean") return false;
  if (own(params, "color") && !vectorMatches(params.color, 3, 0, 1)) return false;
  if (
    own(params, "position") &&
    (typeof params.position !== "string" || !own(ls.strokePositions, params.position))
  )
    return false;
  if (own(params, "reverse") && typeof params.reverse !== "boolean") return false;
  for (key in bounds) {
    if (!own(bounds, key) || !own(params, key)) continue;
    bound = bounds[key];
    if (!boundedNumber(params[key], bound[0], bound[1])) return false;
  }
  return true;
}
// Absolute local path to a PNG/JPEG (the contract pattern), no "." or "..".
function validImageFile(value) {
  var parts, i;
  if (
    typeof value !== "string" ||
    value.length > contract.batch.imageFile.maxLength ||
    !new RegExp(contract.batch.imageFile.pattern, "i").test(value)
  )
    return false;
  parts = value.split(/[\\\/]/);
  for (i = 0; i < parts.length; i += 1) if (parts[i] === ".." || parts[i] === ".") return false;
  return true;
}
// Native preflight: an existing, bounded file AE can import as footage.
function preflightImage(op) {
  var file = new File(op.file);
  if (typeof ImportOptions !== "function" || typeof project().importFile !== "function")
    fail("UNSUPPORTED", "Native image import is unavailable.");
  // AE reports a folder path as existing in both File and Folder; only a
  // File for a folder has length -1.
  if (!file.exists || file.length < 0) fail("INVALID_VALUE", "The image file does not exist.");
  if (!(file.length > 0) || file.length > contract.batch.imageFile.maxBytes)
    fail("LIMIT_EXCEEDED", "The image file is empty or larger than the import limit.");
  if (!new ImportOptions(file).canImportAs(ImportAsType.FOOTAGE))
    fail("UNSUPPORTED", "After Effects cannot import this file as footage.");
}
function ownedComment(comment) {
  return /(^|\r?\n)AEMotionAgent:v1 task=[A-Za-z0-9_-]+( tpl=[A-Za-z0-9_-]+)?(\r?\n|$)/.test(
    comment
  );
}
function ownedItem(item) {
  return ownedComment(item.comment || "");
}
// Imports into one owned assets folder (reused, created when missing).
function importBatchImage(comp, op, taskId, context, sourceRefs, itemIds, folderIds) {
  var p = project(),
    item,
    folder = null,
    i,
    candidate,
    layer;
  for (i = 1; i <= p.numItems; i += 1) {
    candidate = p.item(i);
    if (
      candidate instanceof FolderItem &&
      candidate.name === "Motion MCP Assets" &&
      candidate.parentFolder === p.rootFolder &&
      ownedItem(candidate)
    ) {
      folder = candidate;
      break;
    }
  }
  item = p.importFile(new ImportOptions(new File(op.file)));
  if (!(item instanceof FootageItem) || own(context.originalItems, "$" + item.id))
    fail("HOST_EXCEPTION", "Native import did not return new footage.");
  sourceRefs[op.ref] = item.id;
  uniqueId(itemIds, item.id);
  if (!folder) {
    folder = p.items.addFolder("Motion MCP Assets");
    uniqueId(itemIds, folder.id);
    uniqueId(folderIds, folder.id);
    markCreated(folder, taskId);
  }
  item.parentFolder = folder;
  markCreated(item, taskId);
  layer = comp.layers.add(item);
  return layer;
}
// Field report 2: the createShape path geometry refusal states the expected
// form and, when easy to tell, the part that failed. Mirrors shapeGeometryProblem
// in packages/contracts/src/batch.ts exactly; both read the same contract bounds.
function shapeGeometryProblemText(value) {
  var bound = contract.batch.geometryCoordinate,
    max = contract.batch.limits.pathVertices,
    prefix = "Invalid geometry for createShape. ",
    expected =
      "Expected {vertices, inTangents, outTangents, closed} with 2-" +
      max +
      " numeric [x, y] points (at least 3 when closed), inTangents and outTangents " +
      "arrays as long as vertices, and coordinates within +/-" +
      bound,
    vertices,
    min,
    keys,
    key,
    points,
    i,
    j;
  if (!record(value) || !exactFields(value, ["vertices", "inTangents", "outTangents", "closed"]))
    return prefix + expected + "; the value is not an object with exactly those four fields";
  if (typeof value.closed !== "boolean") return prefix + expected + "; closed is not true or false";
  vertices = value.vertices;
  min = value.closed ? 3 : 2;
  if (!(vertices instanceof Array)) return prefix + expected + "; vertices is not an array";
  if (vertices.length < min)
    return (
      prefix +
      expected +
      "; vertices has " +
      vertices.length +
      " points, at least " +
      min +
      " required"
    );
  if (vertices.length > max)
    return (
      prefix +
      expected +
      "; vertices has " +
      vertices.length +
      " points, at most " +
      max +
      " allowed"
    );
  keys = ["inTangents", "outTangents"];
  for (i = 0; i < keys.length; i += 1) {
    key = keys[i];
    points = value[key];
    if (!(points instanceof Array) || points.length !== vertices.length)
      return (
        prefix +
        expected +
        "; " +
        key +
        " has " +
        (points instanceof Array ? points.length : "no") +
        " points but vertices has " +
        vertices.length
      );
  }
  keys = ["vertices", "inTangents", "outTangents"];
  for (i = 0; i < keys.length; i += 1) {
    key = keys[i];
    points = value[key];
    for (j = 0; j < points.length; j += 1)
      if (!vectorMatches(points[j], 2, -bound, bound))
        return (
          prefix + expected + "; " + key + "[" + j + "] is not a numeric [x, y] within +/-" + bound
        );
  }
  return null;
}
function validShapeGeometry(value) {
  return shapeGeometryProblemText(value) === null;
}
function validNamedKeys(value, checkValue) {
  var i, key;
  if (!(value instanceof Array) || value.length < 1 || value.length > contract.batch.limits.keys)
    return false;
  for (i = 0; i < value.length; i += 1) {
    key = value[i];
    if (
      !exactFields(key, ["frame", "value", "ease"]) ||
      !integer(key.frame, 0) ||
      !checkValue(key.value) ||
      !effectEase(key.ease) ||
      (i > 0 && key.frame <= value[i - 1].frame)
    )
      return false;
  }
  return true;
}
function validRgb(value) {
  return vectorMatches(value, 3, 0, 1);
}
function validTrimField(value, min, max) {
  if (boundedNumber(value, min, max)) return true;
  return validNamedKeys(value, function (v) {
    return boundedNumber(v, min, max);
  });
}
function validTrimPatch(value) {
  var key, count;
  if (!record(value)) return false;
  count = 0;
  for (key in value)
    if (own(value, key)) {
      if (key !== "start" && key !== "end" && key !== "offset") return false;
      count += 1;
    }
  if (count === 0) return false;
  return (
    (!own(value, "start") || validTrimField(value.start, 0, 100)) &&
    (!own(value, "end") || validTrimField(value.end, 0, 100)) &&
    (!own(value, "offset") ||
      validTrimField(value.offset, -contract.batch.trimOffset, contract.batch.trimOffset))
  );
}
// Stage 17 item 7 (D29): structural gate for a modifier patch; the per-type
// names, kinds and bounds are checked in preflightShapeModifier.
function validShapeModifierKeys(value) {
  var i;
  if (!(value instanceof Array) || value.length < 1) return false;
  if (value.length > contract.batch.limits.keys) return false;
  for (i = 0; i < value.length; i += 1) {
    if (!exactFields(value[i], ["frame", "value", "ease"])) return false;
    if (!integer(value[i].frame, 0)) return false;
    if (!boundedNumber(value[i].value, -contract.batch.shapeAngle, contract.batch.shapeAngle))
      return false;
    if (!effectEase(value[i].ease)) return false;
    if (i > 0 && value[i].frame <= value[i - 1].frame) return false;
  }
  return true;
}
function validShapeModifierParams(value) {
  var key;
  if (!record(value)) return false;
  for (key in value)
    if (own(value, key)) {
      if (typeof value[key] === "number") {
        if (!isFinite(value[key])) return false;
      } else if (typeof value[key] === "string") {
        if (value[key].length < 1 || value[key].length > 64) return false;
      } else if (value[key] instanceof Array) {
        if (!validShapeModifierKeys(value[key])) {
          if (value[key].length !== 2) return false;
          if (
            !boundedNumber(
              value[key][0],
              -contract.batch.geometryCoordinate,
              contract.batch.geometryCoordinate
            )
          )
            return false;
          if (
            !boundedNumber(
              value[key][1],
              -contract.batch.geometryCoordinate,
              contract.batch.geometryCoordinate
            )
          )
            return false;
        }
      } else return false;
    }
  return true;
}
// A dash, gap or offset slot is a static value or named-ease keys (D20), the
// same format and 1-60 key budget as a trim property.
function validStrokeDashes(value) {
  var dashes = contract.batch.strokeDashes,
    key,
    i,
    pair;
  if (value === null) return true;
  if (!record(value)) return false;
  for (key in value) if (own(value, key) && key !== "pattern" && key !== "offset") return false;
  if (!own(value, "pattern") || !(value.pattern instanceof Array)) return false;
  if (value.pattern.length < 1 || value.pattern.length > dashes.pairs.length) return false;
  for (i = 0; i < value.pattern.length; i += 1) {
    pair = value.pattern[i];
    if (!exactFields(pair, ["dash", "gap"])) return false;
    if (!validTrimField(pair.dash, 0, contract.batch.strokeWidth)) return false;
    if (!validTrimField(pair.gap, 0, contract.batch.strokeWidth)) return false;
  }
  return (
    !own(value, "offset") || validTrimField(value.offset, -dashes.offsetBound, dashes.offsetBound)
  );
}
// Every key of a dash set's keyed slots, for frame bounds and key counts.
function dashSetKeys(dashes) {
  var keys = [],
    slots,
    i,
    j;
  if (!dashes) return keys;
  for (i = 0; i < dashes.pattern.length; i += 1) {
    slots = [dashes.pattern[i].dash, dashes.pattern[i].gap];
    for (j = 0; j < 2; j += 1) if (slots[j] instanceof Array) keys = keys.concat(slots[j]);
  }
  if (dashes.offset instanceof Array) keys = keys.concat(dashes.offset);
  return keys;
}
// Shared stroke cap/join/miter validator reused by setStroke and setGradient (D20, D33).
function validStrokeCapJoinMiter(value) {
  var caps = contract.batch.strokeLineCaps,
    joins = contract.batch.strokeLineJoins;
  // AE keeps a miter limit only under a Miter join.
  if (own(value, "miterLimit") && own(value, "lineJoin") && value.lineJoin !== "miter")
    return false;
  return (
    (!own(value, "lineCap") || (typeof value.lineCap === "string" && own(caps, value.lineCap))) &&
    (!own(value, "lineJoin") ||
      (typeof value.lineJoin === "string" && own(joins, value.lineJoin))) &&
    (!own(value, "miterLimit") ||
      boundedNumber(value.miterLimit, 1, contract.batch.strokeMiterLimit))
  );
}
function validPaint(value, type) {
  var isStroke = type === "strokePatch" || type === "strokeStyle",
    isPatch = type === "fillPatch" || type === "strokePatch",
    names = ["color", "opacity"],
    required = ["color", "opacity"],
    key,
    i,
    count = 0,
    found;
  if (isPatch) names[names.length] = "colorKeys";
  if (isStroke) {
    names[names.length] = "width";
    names[names.length] = "lineCap";
    names[names.length] = "lineJoin";
    names[names.length] = "miterLimit";
    names[names.length] = "dashes";
    required[required.length] = "width";
  }
  if (!record(value)) return false;
  for (key in value)
    if (own(value, key)) {
      found = false;
      for (i = 0; i < names.length; i += 1) if (key === names[i]) found = true;
      if (!found) return false;
      count += 1;
    }
  if (!isPatch) {
    // Additions write color, opacity and width; stroke details stay optional.
    for (i = 0; i < required.length; i += 1) if (!own(value, required[i])) return false;
  } else if (count === 0) return false;
  if (isPatch && own(value, "color") && own(value, "colorKeys")) return false;
  if (isStroke && !validStrokeCapJoinMiter(value)) return false;
  return (
    (!own(value, "color") || vectorMatches(value.color, 3, 0, 1)) &&
    (!own(value, "colorKeys") || validNamedKeys(value.colorKeys, validRgb)) &&
    (!own(value, "opacity") || boundedNumber(value.opacity, 0, 100)) &&
    (!own(value, "width") || boundedNumber(value.width, 0, contract.batch.strokeWidth)) &&
    (!own(value, "dashes") || validStrokeDashes(value.dashes))
  );
}
function validTextStyle(value, create) {
  var key,
    count = 0,
    bounds = contract.batch.textStyleBounds;
  if (!record(value)) return false;
  for (key in value)
    if (own(value, key)) {
      if (
        key !== "font" &&
        key !== "size" &&
        key !== "fill" &&
        key !== "tracking" &&
        key !== "justify" &&
        key !== "leading" &&
        key !== "allCaps" &&
        key !== "smallCaps" &&
        key !== "baselineShift" &&
        key !== "applyStroke" &&
        key !== "strokeColor" &&
        key !== "strokeWidth" &&
        key !== "strokeOverFill"
      )
        return false;
      count += 1;
    }
  if (create) {
    if (!own(value, "font") || !own(value, "size") || !own(value, "fill")) return false;
  } else if (count === 0) return false;
  return (
    (!own(value, "font") || boundedText(value.font, 256)) &&
    (!own(value, "size") || boundedNumber(value.size, 1, 1296)) &&
    (!own(value, "fill") || vectorMatches(value.fill, 3, 0, 1)) &&
    (!own(value, "tracking") ||
      boundedNumber(
        value.tracking,
        contract.batch.textTracking.min,
        contract.batch.textTracking.max
      )) &&
    (!own(value, "justify") ||
      value.justify === "left" ||
      value.justify === "center" ||
      value.justify === "right") &&
    (!own(value, "leading") || boundedNumber(value.leading, 0, bounds.leadingMax)) &&
    (!own(value, "allCaps") || typeof value.allCaps === "boolean") &&
    (!own(value, "smallCaps") || typeof value.smallCaps === "boolean") &&
    (!own(value, "baselineShift") ||
      boundedNumber(value.baselineShift, -bounds.baselineShiftBound, bounds.baselineShiftBound)) &&
    (!own(value, "applyStroke") || typeof value.applyStroke === "boolean") &&
    (!own(value, "strokeColor") || vectorMatches(value.strokeColor, 3, 0, 1)) &&
    (!own(value, "strokeWidth") || boundedNumber(value.strokeWidth, 0, bounds.strokeWidthMax)) &&
    (!own(value, "strokeOverFill") || typeof value.strokeOverFill === "boolean")
  );
}
// Speed along a path has no direction, so it is never negative.
var FALLING_PATH = "Position and anchorPoint speeds run along the path and cannot be negative.";
function fallingPath(ease, spec) {
  var sides = ease.incoming.concat(ease.outgoing),
    i;
  if (!spec.spatial) return false;
  for (i = 0; i < sides.length; i += 1) if (sides[i].speed < 0) return true;
  return false;
}
function validTemporalArray(value) {
  var i, ease;
  if (!(value instanceof Array) || value.length < 1 || value.length > 3) return false;
  for (i = 0; i < value.length; i += 1) {
    ease = value[i];
    if (
      !exactFields(ease, ["speed", "influence"]) ||
      !boundedNumber(ease.speed, -contract.batch.easeSpeed, contract.batch.easeSpeed) ||
      !boundedNumber(ease.influence, 0.1, 100)
    )
      return false;
  }
  return true;
}
function validBatchKeyFields(key) {
  // D27: keys may also carry optional spatial/inTangent/outTangent fields.
  var spatialOptional = ["spatial", "inTangent", "outTangent"];
  if (record(key) && key.interpolation === "bezier")
    return (
      exactFields(
        key,
        [
          "frame",
          "value",
          "interpolation",
          "inInterpolation",
          "outInterpolation",
          "incoming",
          "outgoing"
        ],
        spatialOptional
      ) &&
      (key.inInterpolation === "linear" || key.inInterpolation === "bezier") &&
      (key.outInterpolation === "linear" || key.outInterpolation === "bezier") &&
      validTemporalArray(key.incoming) &&
      validTemporalArray(key.outgoing)
    );
  return exactFields(key, ["frame", "value", "interpolation"], spatialOptional);
}
// D27: one key's ease without frame/value (the setKeyEase payload).
function validBatchEaseFields(ease) {
  if (!record(ease)) return false;
  if (ease.interpolation === "linear" || ease.interpolation === "hold")
    return exactFields(ease, ["interpolation"]);
  return (
    ease.interpolation === "bezier" &&
    exactFields(ease, [
      "interpolation",
      "inInterpolation",
      "outInterpolation",
      "incoming",
      "outgoing"
    ]) &&
    (ease.inInterpolation === "linear" || ease.inInterpolation === "bezier") &&
    (ease.outInterpolation === "linear" || ease.outInterpolation === "bezier") &&
    validTemporalArray(ease.incoming) &&
    validTemporalArray(ease.outgoing)
  );
}
// D27: spatial mode validity for a key, checked against the property spec.
function tangentMatches(value, spec) {
  return vectorMatches(value, 2, spec.min, spec.max) || vectorMatches(value, 3, spec.min, spec.max);
}
function spatialProblem(key, spec) {
  if (!own(key, "spatial") && !own(key, "inTangent") && !own(key, "outTangent")) return "";
  if (!spec.spatial) return "Spatial key fields need a spatial property (position or anchorPoint).";
  if (own(key, "spatial") && !listed(contract.batch.spatialModes, key.spatial))
    return "Unknown spatial mode.";
  if (own(key, "inTangent") || own(key, "outTangent")) {
    if (key.spatial !== "bezier")
      return 'Key tangents need spatial: "bezier" (linear zeroes them, auto/continuous derive them).';
    if (own(key, "inTangent") && !tangentMatches(key.inTangent, spec))
      return "inTangent must be [x, y] (3D layers also [x, y, z]) within the property range.";
    if (own(key, "outTangent") && !tangentMatches(key.outTangent, spec))
      return "outTangent must be [x, y] (3D layers also [x, y, z]) within the property range.";
  }
  return "";
}
// Effect refs name an earlier addEffect on the same layer; inspected indices
// address inspected layer IDs only. Layer parameter refs must already exist.
function validateEffectOperation(op, refs, effectRefs, index) {
  var identity = targetIdentity(op.layer),
    values = [],
    i;
  if (op.op === "setEffectKeys")
    for (i = 0; i < op.keys.length; i += 1) values[values.length] = op.keys[i].value;
  if (op.op === "addEffect" || op.op === "setEffectParams" || op.op === "applyPreset")
    for (i = 0; i < op.params.length; i += 1) values[values.length] = op.params[i].value;
  for (i = 0; i < values.length; i += 1)
    if (record(values[i]) && own(values[i], "ref") && !own(refs, "$" + values[i].ref))
      batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", index);
  if (op.op === "addEffect" || op.op === "applyPreset") {
    if (op.effectRef === null) return;
    if (own(effectRefs, "$" + op.effectRef))
      batchFail(
        "VALIDATION_FAILED",
        'Duplicate effect reference "' +
          op.effectRef +
          '": every effectRef must be unique in the whole plan, also across layers.',
        index
      );
    effectRefs["$" + op.effectRef] = identity;
    return;
  }
  if (own(op.effect, "ref")) {
    if (!own(effectRefs, "$" + op.effect.ref) || effectRefs["$" + op.effect.ref] !== identity)
      batchFail(
        "VALIDATION_FAILED",
        "Effect references must name an earlier addEffect on the same layer.",
        index
      );
  } else if (!own(op.layer, "id"))
    batchFail(
      "VALIDATION_FAILED",
      "Inspected effect indices address inspected layer IDs; use effect refs on created layers.",
      index
    );
}
var ownerActionHandlers = {};
var AC_FFX_MISSING =
  "AutoCarousel's preset folder (the panel's ffx folder) was not found; reinstall the Motion MCP panel.";
// Why a target cannot be an AutoCarousel card, or "". The pinned core only
// says "Select at least four unlocked visual layers" for every cause.
function carouselCardProblem(layer, mode) {
  if (layer.locked) return "is locked";
  if (layer.nullLayer)
    return "is a null; nulls are not accepted as cards (their opacity does not reach parented layers), so use one visual layer or precomp per card";
  if (layer.adjustmentLayer) return "is an adjustment layer";
  if (layer.matchName === "ADBE Camera Layer" || layer.matchName === "ADBE Light Layer")
    return "is a camera or light";
  if (mode === "2D" && layer.threeDLayer) return "is a 3D layer; 2D carousels take 2D layers";
  if (!acIsVisualLayer(layer)) return "already belongs to a carousel";
  return "";
}
ownerActionHandlers["autocarousel.create"] = function (comp, targets, op) {
  var params = op.params || {},
    mode = params.mode === "2D" ? "2D" : "3D",
    shape = String(params.shape || "ellipse"),
    schema,
    byKey = {},
    values = {},
    i,
    key,
    created,
    problem,
    errMessage;
  if (mode === "2D" && shape === "sphere")
    fail("INVALID_VALUE", "AutoCarousel sphere shape requires 3D mode.");
  if (mode === "2D" && typeof params.autoOrient === "number" && params.autoOrient > 2)
    fail("INVALID_VALUE", "AutoCarousel 2D mode only supports autoOrient 1 (Off) or 2 (Path).");
  if (!AC_FFX_ROOT) fail("UNSUPPORTED", AC_FFX_MISSING);
  for (i = 0; i < targets.length; i += 1) {
    problem = carouselCardProblem(targets[i], mode);
    if (problem !== "")
      fail("UNSUPPORTED", "Card " + (i + 1) + ' ("' + targets[i].name + '") ' + problem + ".");
  }
  schema = acSchema(mode, shape);
  for (i = 0; i < schema.length; i += 1) if (schema[i].key) byKey[schema[i].key] = schema[i].type;
  for (key in params) {
    if (!own(params, key) || key === "mode" || key === "shape") continue;
    if (own(byKey, key) && byKey[key] !== "layer") values[key] = params[key];
  }
  try {
    created = acCreateCarouselCore(comp, targets, {
      mode: mode,
      shape: shape,
      values: values
    });
  } catch (error) {
    if (error && typeof error.description === "string") errMessage = error.description;
    else if (error && typeof error.message === "string") errMessage = error.message;
    else errMessage = "AutoCarousel create failed.";
    fail(error && error.agentCode ? error.agentCode : "HOST_EXCEPTION", errMessage);
  }
  if (op.name !== null && op.name !== "") created.controller.name = op.name;
  return {
    controlLayer: created.controller,
    changedLayers: created.cardLayers
  };
};
ownerActionHandlers["cascade.create"] = function (comp, targets, op) {
  var params = op.params || {},
    orderId = typeof params.order === "string" ? params.order : "left",
    loopId = typeof params.loop === "string" ? params.loop : "off",
    delayFrames = typeof params.delayFrames === "number" ? params.delayFrames : 4,
    created,
    delayEffect,
    errMessage;
  try {
    created = CASCADE_LIBRARY.createRigCore(comp, targets, orderId, loopId);
  } catch (error) {
    if (error && typeof error.description === "string") errMessage = error.description;
    else if (error && typeof error.message === "string") errMessage = error.message;
    else errMessage = "Cascade create failed.";
    fail(error && error.agentCode ? error.agentCode : "HOST_EXCEPTION", errMessage);
  }
  delayEffect = created.controller.property("ADBE Effect Parade").property("Delay");
  if (delayEffect && delayEffect.property(1)) delayEffect.property(1).setValue(delayFrames);
  if (op.name !== null && op.name !== "") created.controller.name = op.name;
  return {
    controlLayer: created.controller,
    changedLayers: created.layers
  };
};
ownerActionHandlers["proxrig.create"] = function (comp, targets, op) {
  var params = op.params || {},
    driverCount = typeof params.driverCount === "number" ? params.driverCount : 1,
    propertyIds = [],
    drivers,
    reactTargets,
    created,
    errMessage;
  if (driverCount < 1 || driverCount >= targets.length)
    fail(
      "INVALID_VALUE",
      "ProxRig driverCount must be less than the number of targets (at least one reacting target is required)."
    );
  if (params.position === true) propertyIds[propertyIds.length] = "position";
  if (params.scale === true || !own(params, "scale")) propertyIds[propertyIds.length] = "scale";
  if (params.rotation === true) propertyIds[propertyIds.length] = "rotation";
  if (params.opacity === true) propertyIds[propertyIds.length] = "opacity";
  if (propertyIds.length === 0)
    fail(
      "INVALID_VALUE",
      "ProxRig requires at least one reaction (position, scale, rotation, or opacity)."
    );
  drivers = targets.slice(0, driverCount);
  reactTargets = targets.slice(driverCount);
  if (
    typeof $ !== "undefined" &&
    $.global &&
    $.global.AE_SELFTEST &&
    typeof $.global.__PROXRIG_TEST_FAIL__ === "string" &&
    $.global.__PROXRIG_TEST_FAIL__
  )
    PROXRIG_LIBRARY.setFault($.global.__PROXRIG_TEST_FAIL__);
  try {
    created = PROXRIG_LIBRARY.createRigCore(comp, drivers, reactTargets, propertyIds, null);
  } catch (error) {
    if (error && typeof error.description === "string") errMessage = error.description;
    else if (error && typeof error.message === "string") errMessage = error.message;
    else errMessage = "ProxRig create failed.";
    fail(error && error.agentCode ? error.agentCode : "HOST_EXCEPTION", errMessage);
  } finally {
    PROXRIG_LIBRARY.setFault("");
  }
  if (op.name !== null && op.name !== "") created.controller.name = op.name;
  return {
    controlLayer: created.controller,
    changedLayers: created.targets
  };
};
function findContractOwnerAction(id) {
  var list = contract.ownerActions,
    i;
  if (!(list instanceof Array)) return null;
  for (i = 0; i < list.length; i += 1) if (list[i].id === id) return list[i];
  return null;
}
function validateOwnerAction(op, refs, index) {
  var i,
    j,
    action,
    byName = {},
    key,
    param,
    val,
    maxLength,
    found;
  for (i = 0; i < op.targets.length; i += 1)
    if (own(op.targets[i], "ref") && !own(refs, "$" + op.targets[i].ref))
      batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", index);
  if (op.ref !== null) {
    if (own(refs, "$" + op.ref))
      batchFail("VALIDATION_FAILED", "Duplicate created-layer reference.", index);
    refs["$" + op.ref] = true;
  }
  action = findContractOwnerAction(op.action);
  if (!action || !action.covered)
    batchFail("UNSUPPORTED", 'Owner action "' + op.action + '" is not available.', index);
  if (op.targets.length < action.minTargets || op.targets.length > action.maxTargets)
    batchFail(
      "INVALID_VALUE",
      "Owner action " +
        action.id +
        " requires " +
        action.minTargets +
        ".." +
        action.maxTargets +
        " target layers.",
      index
    );
  for (i = 0; i < action.params.length; i += 1)
    byName["$" + action.params[i].name] = action.params[i];
  for (key in op.params)
    if (own(op.params, key) && !own(byName, "$" + key))
      batchFail(
        "INVALID_VALUE",
        'Unknown parameter "' + key + '" for owner action ' + action.id + ".",
        index
      );
  for (i = 0; i < action.params.length; i += 1) {
    param = action.params[i];
    if (!own(op.params, param.name)) continue;
    val = op.params[param.name];
    if (param.type === "boolean") {
      if (typeof val !== "boolean")
        batchFail(
          "INVALID_VALUE",
          "Owner action " + action.id + ' parameter "' + param.name + '" must be a boolean.',
          index
        );
    } else if (param.type === "integer" || param.type === "number") {
      if (typeof val !== "number" || !isFinite(val))
        batchFail(
          "INVALID_VALUE",
          "Owner action " + action.id + ' parameter "' + param.name + '" must be a finite number.',
          index
        );
      if (param.type === "integer" && Math.floor(val) !== val)
        batchFail(
          "INVALID_VALUE",
          "Owner action " + action.id + ' parameter "' + param.name + '" must be an integer.',
          index
        );
      if (typeof param.min === "number" && val < param.min)
        batchFail(
          "INVALID_VALUE",
          "Owner action " +
            action.id +
            ' parameter "' +
            param.name +
            '" must be >= ' +
            param.min +
            ".",
          index
        );
      if (typeof param.max === "number" && val > param.max)
        batchFail(
          "INVALID_VALUE",
          "Owner action " +
            action.id +
            ' parameter "' +
            param.name +
            '" must be <= ' +
            param.max +
            ".",
          index
        );
    } else if (param.type === "enum") {
      found = false;
      if (typeof val === "string" && param.options instanceof Array)
        for (j = 0; j < param.options.length; j += 1)
          if (param.options[j] === val) {
            found = true;
            break;
          }
      if (!found)
        batchFail(
          "INVALID_VALUE",
          "Owner action " + action.id + ' parameter "' + param.name + '" has an invalid option.',
          index
        );
    } else if (param.type === "string") {
      maxLength = typeof param.maxLength === "number" ? param.maxLength : 256;
      if (typeof val !== "string" || val.indexOf("\0") !== -1 || val.length > maxLength)
        batchFail(
          "INVALID_VALUE",
          "Owner action " +
            action.id +
            ' parameter "' +
            param.name +
            '" must be a string <= ' +
            maxLength +
            " chars.",
          index
        );
    } else
      batchFail(
        "INVALID_VALUE",
        "Unsupported parameter type for " + action.id + "." + param.name + ".",
        index
      );
  }
  if (action.id === "autocarousel.create") {
    val = own(op.params, "mode") ? op.params.mode : "3D";
    if (val === "2D" && (own(op.params, "shape") ? op.params.shape : "ellipse") === "sphere")
      batchFail("INVALID_VALUE", "AutoCarousel sphere shape requires 3D mode.", index);
    if (val === "2D" && own(op.params, "autoOrient") && op.params.autoOrient > 2)
      batchFail(
        "INVALID_VALUE",
        "AutoCarousel 2D mode only supports autoOrient 1 (Off) or 2 (Path).",
        index
      );
  } else if (action.id === "proxrig.create") {
    val = own(op.params, "driverCount") ? op.params.driverCount : 1;
    if (val >= op.targets.length)
      batchFail(
        "INVALID_VALUE",
        "ProxRig driverCount must be less than the number of targets (at least one reacting target is required).",
        index
      );
    if (
      (own(op.params, "position") ? op.params.position : false) !== true &&
      (own(op.params, "scale") ? op.params.scale : true) !== true &&
      (own(op.params, "rotation") ? op.params.rotation : false) !== true &&
      (own(op.params, "opacity") ? op.params.opacity : false) !== true
    )
      batchFail(
        "INVALID_VALUE",
        "ProxRig requires at least one reaction (position, scale, rotation, or opacity).",
        index
      );
  }
}
function validateBatch(batch) {
  var refs = {},
    itemRefKinds = {},
    folderParents = {},
    effectRefs = {},
    maskRefs = {},
    animatorRefs = {},
    effectOperations = 0,
    masksAdded = 0,
    animatorsAdded = 0,
    shapeModifiersAdded = 0,
    createdFolders = 0,
    importsAdded = 0,
    importExt,
    compSettingsSeen = false,
    budgets = {},
    created = 0,
    i,
    j,
    op,
    fields,
    names,
    key,
    spec,
    option,
    identity,
    easeDimensions,
    count,
    destKey,
    seenItems,
    itemKey,
    cursor,
    depth,
    spatialIssue;
  if (
    !exactFields(batch, [
      "schemaVersion",
      "taskId",
      "summary",
      "compId",
      "expectRevision",
      "operations"
    ]) ||
    batch.schemaVersion !== 1 ||
    !batchRef(batch.taskId) ||
    !boundedText(batch.summary, 200) ||
    !(batch.compId === null || integer(batch.compId, 1)) ||
    typeof batch.expectRevision !== "string" ||
    !/^r1-[A-Za-z0-9_-]{1,240}$/.test(batch.expectRevision) ||
    !(batch.operations instanceof Array) ||
    batch.operations.length === 0
  )
    fail("VALIDATION_FAILED", "Invalid batch header or empty operations.");
  if (batch.operations.length > contract.batch.limits.operations)
    fail("LIMIT_EXCEEDED", "Too many batch operations.");
  for (i = 0; i < batch.operations.length; i += 1) {
    op = batch.operations[i];
    if (!record(op) || typeof op.op !== "string" || !own(contract.batch.operations, op.op))
      batchFail("VALIDATION_FAILED", "Unwhitelisted batch operation.", i);
    fields = {};
    for (key in contract.batch.operations[op.op])
      if (own(contract.batch.operations[op.op], key))
        fields[key] = contract.batch.operations[op.op][key];
    if (
      op.op === "createShape" &&
      typeof op.shape === "string" &&
      own(contract.batch.shapeFields, op.shape)
    )
      for (key in contract.batch.shapeFields[op.shape])
        if (own(contract.batch.shapeFields[op.shape], key))
          fields[key] = contract.batch.shapeFields[op.shape][key];
    if (op.op === "createComp" && batch.compId !== null)
      batchFail("VALIDATION_FAILED", "Comp batches cannot create comps.", i);
    if (
      (op.op === "createFolder" ||
        op.op === "moveItems" ||
        op.op === "renameItem" ||
        op.op === "importFile" ||
        op.op === "replaceFootage" ||
        op.op === "duplicateComp") &&
      batch.compId !== null
    )
      batchFail(
        "VALIDATION_FAILED",
        op.op === "importFile" || op.op === "replaceFootage" || op.op === "duplicateComp"
          ? op.op + " requires a project-targeted plan ({project: true, expectRevision})."
          : "Project housekeeping operations require a project-targeted plan ({project: true, expectRevision}).",
        i
      );
    if (batch.compId === null && !listed(contract.batch.projectOperations, op.op))
      batchFail(
        "VALIDATION_FAILED",
        "Project-scoped batches contain only createComp, createFolder, moveItems, renameItem, importFile, placeItem, replaceFootage, copyLayers, duplicateComp, copyAnimation, copyEffects, recolor or createImage (with like).",
        i
      );
    names = ["op"];
    for (key in fields) if (own(fields, key)) names[names.length] = key;
    if (op.op === "createShape" && op.shape === "rect" && own(op, "roundness")) {
      names[names.length] = "roundness";
      if (!batchField(op.roundness, "roundness"))
        batchFail("INVALID_VALUE", "Invalid roundness for createShape.", i);
    }
    if (op.op === "createShape" && op.shape === "star") {
      if (own(op, "outerRoundness")) {
        names[names.length] = "outerRoundness";
        if (!batchField(op.outerRoundness, "starRoundness"))
          batchFail("INVALID_VALUE", "Invalid outerRoundness for createShape.", i);
      }
      if (own(op, "innerRoundness")) {
        names[names.length] = "innerRoundness";
        if (!batchField(op.innerRoundness, "starRoundness"))
          batchFail("INVALID_VALUE", "Invalid innerRoundness for createShape.", i);
      }
      if (own(op, "rotation")) {
        names[names.length] = "rotation";
        if (!batchField(op.rotation, "shapeAngle"))
          batchFail("INVALID_VALUE", "Invalid rotation for createShape.", i);
      }
    }
    if (op.op === "createShape" && op.shape === "path") {
      if (own(op, "geometry")) names[names.length] = "geometry";
      if (own(op, "contours")) names[names.length] = "contours";
      if (own(op, "fillRule")) names[names.length] = "fillRule";
    }
    // D27: setKeyframes may carry replace: boolean (planOperations always sets it).
    if (op.op === "setKeyframes" && own(op, "replace")) {
      names[names.length] = "replace";
      if (typeof op.replace !== "boolean")
        batchFail("INVALID_VALUE", "setKeyframes replace must be a boolean.", i);
    }
    // Stage 17 item 5 (D28): createText box is optional (point text when absent).
    if (op.op === "createText") {
      if (own(op, "box")) {
        if (!batchField(op.box, "optionalBox"))
          batchFail("INVALID_VALUE", "Invalid box for createText.", i);
      } else for (j = 0; j < names.length; j += 1) if (names[j] === "box") names.splice(j, 1);
    }
    // Omitted moveAttributes means AE's default: move all attributes.
    if (op.op === "precompose" && own(op, "moveAttributes")) {
      names[names.length] = "moveAttributes";
      if (!batchField(op.moveAttributes, "boolean"))
        batchFail("INVALID_VALUE", "Invalid moveAttributes for precompose.", i);
    }
    // Field report 2: rename/renameItem may carry expressions: "keep" (the
    // field list names it, so it leaves names again when absent).
    if (op.op === "rename" || op.op === "renameItem") {
      if (own(op, "expressions")) {
        if (op.expressions !== "keep")
          batchFail(
            "INVALID_VALUE",
            "Invalid expressions for " + op.op + ': the only allowed value is "keep".',
            i
          );
      } else
        for (j = 0; j < names.length; j += 1) if (names[j] === "expressions") names.splice(j, 1);
    }
    if (!exactFields(op, names))
      batchFail("VALIDATION_FAILED", "Missing or unexpected operation field.", i);
    for (key in fields)
      if (own(fields, key) && !batchField(op[key], fields[key])) {
        if (fields[key] === "path")
          batchFail("PROPERTY_NOT_FOUND", "Unsupported property path.", i);
        if (fields[key] === "layerStyleName" && typeof op[key] === "string")
          batchFail("UNSUPPORTED", "Unsupported layer style.", i);
        batchFail("INVALID_VALUE", "Invalid " + key + " for " + op.op + ".", i);
      }
    if (op.op === "createShape" && op.shape === "star") {
      if (op.innerRadius > op.outerRadius)
        batchFail("INVALID_VALUE", "createShape star innerRadius cannot exceed outerRadius.", i);
    }
    if (op.op === "createShape" && op.shape === "path") {
      if (own(op, "geometry") === own(op, "contours"))
        batchFail(
          "INVALID_VALUE",
          "createShape path requires exactly one of geometry or contours.",
          i
        );
      if (own(op, "geometry")) {
        var geometryIssue = shapeGeometryProblemText(op.geometry);
        if (geometryIssue !== null) batchFail("INVALID_VALUE", geometryIssue, i);
      }
      if (own(op, "contours")) validateContours(op.contours, i);
      if (own(op, "fillRule") && !batchField(op.fillRule, "fillRule"))
        batchFail("INVALID_VALUE", "Invalid fillRule for createShape.", i);
    }
    if (op.op === "setShapeGeometry") validateShapeGeometryPatch(op.geometry, i);
    if (op.op === "setGradient" || op.op === "addGradientFill" || op.op === "addGradientStroke")
      validateGradientPatch(op.gradient, gradientAddKind(op.op), i);
    if (
      (op.op === "setShapeExpression" || op.op === "setMaskExpression") &&
      typeof op.expression === "string"
    )
      if (expressionTextProblem(op.expression) !== "")
        batchFail("UNSUPPORTED", "setExpression: " + expressionTextProblem(op.expression), i);
    if (op.op === "addTextAnimator" && op.selector !== null && own(op.selector, "expression"))
      if (expressionTextProblem(op.selector.expression) !== "")
        batchFail(
          "UNSUPPORTED",
          "addTextAnimator: " + expressionTextProblem(op.selector.expression),
          i
        );
    if (op.op === "setExpression") {
      if ((op.effect === null) !== op.property instanceof Array)
        batchFail(
          "INVALID_VALUE",
          "setExpression takes a transform property path, or an effect with a parameter name.",
          i
        );
      if (op.effect === null) {
        // Static options take no expression (their canSetExpression is always
        // false, so the contract flag decides, not the native test).
        option = optionSpec(op.property);
        if (option !== null && own(option, "static") && option["static"] === true)
          batchFail("UNSUPPORTED", "This option takes no expression; set it as a static value.", i);
      }
      if (typeof op.expression === "string" && expressionTextProblem(op.expression) !== "")
        batchFail("UNSUPPORTED", "setExpression: " + expressionTextProblem(op.expression), i);
    }
    if (op.op === "applyPreset") {
      if (
        (op.effectRef !== null || op.name !== null || op.params.length > 0) &&
        (op.keep === null || op.keep.length !== 1)
      )
        batchFail(
          "INVALID_VALUE",
          "applyPreset names, refs or sets params of one kept effect: keep must list exactly one matchName.",
          i
        );
      if (
        op.file.substr(0, contract.batch.presets.generated.length) ===
          contract.batch.presets.generated &&
        (op.keep === null ||
          op.keep.length !== 1 ||
          op.keep[0] !== contract.batch.presets.generatedKeep)
      )
        batchFail(
          "UNSUPPORTED",
          'A generated preset holds a whole effect stack: apply it only with keep ["APC Colorama"].',
          i
        );
    }
    if (op.op === "setLayerStyle" && !validLayerStyleParams(op.style, op.params))
      batchFail("INVALID_VALUE", "Invalid layer style parameters for " + op.style + ".", i);
    if (
      op.op === "createComp" &&
      op.durationFrames / op.frameRate > contract.batch.createdCompSeconds
    )
      batchFail("LIMIT_EXCEEDED", "Created comps are limited to 120 seconds.", i);
    if (op.op === "precompose") {
      for (j = 0; j < op.layers.length; j += 1)
        if (own(op.layers[j], "ref") && !own(refs, "$" + op.layers[j].ref))
          batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", i);
      // AE leaves the attributes in the containing comp for exactly one layer.
      if (op.moveAttributes === false && op.layers.length !== 1)
        batchFail(
          "INVALID_VALUE",
          "precompose moveAttributes: false accepts exactly one layer.",
          i
        );
    }
    if (op.op === "setTimeRemap" && op.keys !== null && op.enabled !== true)
      batchFail("INVALID_VALUE", "setTimeRemap keys need enabled: true.", i);
    if (op.op === "ownerAction") {
      validateOwnerAction(op, refs, i);
      created += 1;
      if (created > contract.batch.limits.createdLayers)
        batchFail("LIMIT_EXCEEDED", "Too many layers or comps created by one batch.", i);
      continue;
    }
    if (
      own(contract.batch.layerTypes, op.op) ||
      op.op === "duplicate" ||
      op.op === "createComp" ||
      op.op === "precompose"
    ) {
      if (op.op === "duplicate" && own(op.layer, "ref") && !own(refs, "$" + op.layer.ref))
        batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", i);
      if (op.op === "createCamera") {
        // A one-node camera has no point of interest (AE hides it).
        if (op.oneNode === true && op.pointOfInterest !== null)
          batchFail(
            "INVALID_VALUE",
            "A one-node camera has no point of interest; omit pointOfInterest or oneNode.",
            i
          );
      }
      if (op.op === "createLight") {
        // AE hides Position and the point of interest on ambient lights, and
        // the point of interest on point lights; writing them throws.
        if (op.type === "ambient" && (op.position !== null || op.pointOfInterest !== null))
          batchFail(
            "INVALID_VALUE",
            "An ambient light has no position or point of interest; omit both.",
            i
          );
        if (op.type === "point" && op.pointOfInterest !== null)
          batchFail(
            "INVALID_VALUE",
            "A point light has no point of interest; omit pointOfInterest.",
            i
          );
      }
      if (
        op.op === "placeComp" &&
        op.above !== null &&
        own(op.above, "ref") &&
        !own(refs, "$" + op.above.ref)
      )
        batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", i);
      if (op.op === "placeItem") {
        if (batch.compId === null) {
          if (op.comp === null)
            batchFail(
              "VALIDATION_FAILED",
              "Project-targeted placeItem requires comp as {id} or {ref}.",
              i
            );
          if (op.above !== null)
            batchFail("VALIDATION_FAILED", "Project-targeted placeItem does not support above.", i);
          if (own(op.comp, "ref")) {
            if (!own(itemRefKinds, "$" + op.comp.ref))
              batchFail("VALIDATION_FAILED", "Comp reference must be created before use.", i);
            if (itemRefKinds["$" + op.comp.ref] !== "comp")
              batchFail("INVALID_VALUE", "placeItem comp must be a composition.", i);
          }
          if (own(op.item, "ref")) {
            if (!own(itemRefKinds, "$" + op.item.ref))
              batchFail("VALIDATION_FAILED", "Item reference must be created before use.", i);
            if (itemRefKinds["$" + op.item.ref] === "folder")
              batchFail(
                "INVALID_VALUE",
                "placeItem item must be footage or a composition, not a folder.",
                i
              );
          }
          if (
            (own(op.item, "id") && own(op.comp, "id") && op.item.id === op.comp.id) ||
            (own(op.item, "ref") && own(op.comp, "ref") && op.item.ref === op.comp.ref)
          )
            batchFail("UNSUPPORTED", "Cannot place a composition inside itself.", i);
        } else {
          if (op.comp !== null && (own(op.comp, "ref") || op.comp.id !== batch.compId))
            batchFail(
              "VALIDATION_FAILED",
              "Cross-comp placeItem requires a project-targeted plan ({project: true, expectRevision}).",
              i
            );
          if (own(op.item, "ref"))
            batchFail("VALIDATION_FAILED", "Item reference must be created before use.", i);
          if (op.above !== null && own(op.above, "ref") && !own(refs, "$" + op.above.ref))
            batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", i);
        }
      }
      if (op.op === "createImage") {
        if (op.position === null && op.like === null)
          batchFail("VALIDATION_FAILED", "createImage requires position unless like is given.", i);
        if (batch.compId === null) {
          if (op.like === null || !own(op.like, "compId"))
            batchFail(
              "VALIDATION_FAILED",
              "Project-targeted createImage requires like as {compId, id}.",
              i
            );
        } else if (op.like !== null) {
          if (own(op.like, "compId") && op.like.compId !== batch.compId)
            batchFail(
              "VALIDATION_FAILED",
              "Cross-comp createImage requires a project-targeted plan ({project: true, expectRevision}).",
              i
            );
          if (own(op.like, "ref") && !own(refs, "$" + op.like.ref))
            batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", i);
        }
      }
      if (own(refs, "$" + op.ref))
        batchFail("VALIDATION_FAILED", "Duplicate created-layer reference.", i);
      refs["$" + op.ref] = true;
      if (op.op === "createComp") itemRefKinds["$" + op.ref] = "comp";
      created += 1;
      if (created > contract.batch.limits.createdLayers)
        batchFail("LIMIT_EXCEEDED", "Too many layers or comps created by one batch.", i);
    } else {
      if (op.op === "createFolder") {
        if (own(op.parent, "ref")) {
          if (!own(itemRefKinds, "$" + op.parent.ref))
            batchFail("VALIDATION_FAILED", "Folder reference must be created before use.", i);
          if (itemRefKinds["$" + op.parent.ref] !== "folder")
            batchFail("INVALID_VALUE", "Parent folder must be a folder, not a comp.", i);
        }
        if (own(refs, "$" + op.ref))
          batchFail("VALIDATION_FAILED", "Duplicate created-item reference.", i);
        createdFolders += 1;
        if (createdFolders > contract.batch.limits.createdFolders)
          batchFail(
            "LIMIT_EXCEEDED",
            "At most " + contract.batch.limits.createdFolders + " folders may be created per plan.",
            i
          );
        refs["$" + op.ref] = true;
        itemRefKinds["$" + op.ref] = "folder";
        if (own(op.parent, "root")) folderParents["$ref:" + op.ref] = "$root";
        else if (own(op.parent, "ref")) folderParents["$ref:" + op.ref] = "$ref:" + op.parent.ref;
        else folderParents["$ref:" + op.ref] = "$id:" + op.parent.id;
        continue;
      }
      if (op.op === "moveItems") {
        if (own(op.to, "ref")) {
          if (!own(itemRefKinds, "$" + op.to.ref))
            batchFail(
              "VALIDATION_FAILED",
              "Destination folder reference must be created before use.",
              i
            );
          if (itemRefKinds["$" + op.to.ref] !== "folder")
            batchFail("INVALID_VALUE", "Destination must be a folder, not a comp.", i);
        }
        if (own(op.to, "root")) destKey = "$root";
        else if (own(op.to, "ref")) destKey = "$ref:" + op.to.ref;
        else destKey = "$id:" + op.to.id;
        seenItems = {};
        for (j = 0; j < op.items.length; j += 1) {
          if (own(op.items[j], "ref") && !own(itemRefKinds, "$" + op.items[j].ref))
            batchFail("VALIDATION_FAILED", "Item reference must be created before use.", i);
          itemKey = own(op.items[j], "ref") ? "$ref:" + op.items[j].ref : "$id:" + op.items[j].id;
          if (own(seenItems, itemKey))
            batchFail("INVALID_VALUE", "Duplicate item in moveItems.", i);
          seenItems[itemKey] = true;
          if (itemKey === destKey)
            batchFail("INVALID_VALUE", "Cannot move a folder into itself.", i);
          cursor = destKey;
          depth = 0;
          while (cursor && cursor !== "$root" && depth < 256) {
            if (cursor === itemKey)
              batchFail("INVALID_VALUE", "Cannot move a folder into one of its descendants.", i);
            cursor = own(folderParents, cursor) ? folderParents[cursor] : "";
            depth += 1;
          }
        }
        for (itemKey in seenItems) if (own(seenItems, itemKey)) folderParents[itemKey] = destKey;
        continue;
      }
      if (op.op === "renameItem") {
        if (own(op.item, "ref") && !own(itemRefKinds, "$" + op.item.ref))
          batchFail("VALIDATION_FAILED", "Item reference must be created before use.", i);
        continue;
      }
      if (op.op === "importFile") {
        importExt = importFileExt(op.file);
        if (op.as !== "footage" && !listed(contract.batch.importFile.layeredExtensions, importExt))
          batchFail(
            "INVALID_VALUE",
            "importFile as '" + op.as + "' is only supported for PSD and AI files.",
            i
          );
        if (op.sequence === true) {
          if (op.as !== "footage")
            batchFail(
              "INVALID_VALUE",
              "importFile sequence cannot be combined with as '" + op.as + "'.",
              i
            );
          if (!listed(contract.batch.importFile.extensions.image, importExt))
            batchFail(
              "INVALID_VALUE",
              "importFile sequence is only supported for image extensions.",
              i
            );
        }
        if (op.frameRate !== null && op.sequence !== true)
          batchFail(
            "INVALID_VALUE",
            "importFile frameRate is only allowed when sequence is true.",
            i
          );
        if (op.folder !== null && own(op.folder, "ref")) {
          if (!own(itemRefKinds, "$" + op.folder.ref))
            batchFail("VALIDATION_FAILED", "Folder reference must be created before use.", i);
          if (itemRefKinds["$" + op.folder.ref] !== "folder")
            batchFail("INVALID_VALUE", "importFile folder must be a folder.", i);
        }
        if (own(refs, "$" + op.ref))
          batchFail("VALIDATION_FAILED", "Duplicate created-item reference.", i);
        importsAdded += 1;
        if (importsAdded > contract.batch.importFile.maxImportsPerPlan)
          batchFail(
            "LIMIT_EXCEEDED",
            "At most " +
              contract.batch.importFile.maxImportsPerPlan +
              " files may be imported per plan.",
            i
          );
        refs["$" + op.ref] = true;
        itemRefKinds["$" + op.ref] = op.as === "footage" ? "footage" : "comp";
        if (op.folder !== null) {
          if (own(op.folder, "root")) folderParents["$ref:" + op.ref] = "$root";
          else if (own(op.folder, "ref")) folderParents["$ref:" + op.ref] = "$ref:" + op.folder.ref;
          else folderParents["$ref:" + op.ref] = "$id:" + op.folder.id;
        }
        continue;
      }
      if (op.op === "replaceFootage") {
        importExt = importFileExt(op.file);
        if (own(op.item, "ref")) {
          if (!own(itemRefKinds, "$" + op.item.ref))
            batchFail("VALIDATION_FAILED", "Item reference must be created before use.", i);
          if (itemRefKinds["$" + op.item.ref] !== "footage")
            batchFail(
              "UNSUPPORTED",
              "replaceFootage requires a footage item, not a comp or folder.",
              i
            );
        }
        if (op.sequence === true && !listed(contract.batch.importFile.extensions.image, importExt))
          batchFail(
            "INVALID_VALUE",
            "replaceFootage sequence is only supported for image extensions.",
            i
          );
        continue;
      }
      if (op.op === "addMarkers" || op.op === "removeOwnedMarkers") {
        if (
          own(op.target, "layer") &&
          own(op.target.layer, "ref") &&
          !own(refs, "$" + op.target.layer.ref)
        )
          batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", i);
        if (op.op === "addMarkers") {
          names = {};
          for (j = 0; j < op.markers.length; j += 1) {
            if (own(names, "$" + op.markers[j].frame))
              batchFail("INVALID_VALUE", "Two markers in one operation share a frame.", i);
            names["$" + op.markers[j].frame] = true;
          }
        }
        continue;
      }
      if (op.op === "duplicateComp") {
        if (own(refs, "$" + op.ref))
          batchFail("VALIDATION_FAILED", "Duplicate created-item reference.", i);
        refs["$" + op.ref] = true;
        itemRefKinds["$" + op.ref] = "comp";
        created += 1;
        if (created > contract.batch.limits.createdLayers)
          batchFail("LIMIT_EXCEEDED", "Too many layers or comps created by one batch.", i);
        continue;
      }
      if (op.op === "copyLayers") {
        if (batch.compId !== null)
          batchFail(
            "VALIDATION_FAILED",
            "copyLayers requires a project-targeted plan ({project: true, expectRevision}); use duplicate inside one comp.",
            i
          );
        if (own(op.comp, "ref")) {
          if (!own(itemRefKinds, "$" + op.comp.ref))
            batchFail("VALIDATION_FAILED", "Comp reference must be created before use.", i);
          if (itemRefKinds["$" + op.comp.ref] !== "comp")
            batchFail("INVALID_VALUE", "copyLayers comp must be a composition.", i);
        }
        for (j = 0; j < op.layers.length; j += 1)
          if (own(op.comp, "id") && op.layers[j].compId === op.comp.id)
            batchFail(
              "INVALID_VALUE",
              "copyLayers needs another comp; use duplicate inside one comp.",
              i
            );
        continue;
      }
      if (op.op === "copyAnimation" || op.op === "copyEffects") {
        validateCopyOperation(op, batch.compId, refs, i);
        continue;
      }
      if (op.op === "recolor") {
        validateRecolorOperation(op, batch.compId, refs, i);
        continue;
      }
      if (op.op === "align" || op.op === "distribute") {
        for (j = 0; j < op.layers.length; j += 1)
          if (own(op.layers[j], "ref") && !own(refs, "$" + op.layers[j].ref))
            batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", i);
        if (op.op === "align" && op.x === null && op.y === null)
          batchFail("INVALID_VALUE", "align needs x, y or both.", i);
        if (
          op.op === "align" &&
          op.to === "selection" &&
          op.layers.length < contract.batch.layout.minSelection
        )
          batchFail("INVALID_VALUE", "align to selection requires at least 2 layers.", i);
        if (op.op === "distribute" && op.layers.length < contract.batch.layout.minDistribute)
          batchFail("INVALID_VALUE", "distribute requires at least 3 layers.", i);
        continue;
      }
      if (op.op === "fitFont") {
        for (j = 0; j < op.layers.length; j += 1)
          if (own(op.layers[j], "ref") && !own(refs, "$" + op.layers[j].ref))
            batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", i);
        if (op.respace === true && op.layers.length < 2)
          batchFail("INVALID_VALUE", "fitFont with respace: true requires at least 2 layers.", i);
        continue;
      }
      if (op.op === "setCompSettings") {
        // Comp-target batches only: project batches refuse it above. At most
        // one per batch, and a frameRate/durationFrames change must be alone.
        if (compSettingsSeen)
          batchFail("VALIDATION_FAILED", "At most one setCompSettings per batch.", i);
        compSettingsSeen = true;
        if (
          (own(op.patch, "frameRate") || own(op.patch, "durationFrames")) &&
          batch.operations.length > 1
        )
          batchFail(
            "VALIDATION_FAILED",
            "setCompSettings that changes frameRate or durationFrames must be the only operation in the batch.",
            i
          );
        continue;
      }
      if (own(op.layer, "ref") && !own(refs, "$" + op.layer.ref))
        batchFail("VALIDATION_FAILED", "Layer reference must be created before use.", i);
      if (op.op === "setParent") {
        if (op.parent !== null && own(op.parent, "ref") && !own(refs, "$" + op.parent.ref))
          batchFail("VALIDATION_FAILED", "Parent reference must be created before use.", i);
        continue;
      }
      if (op.op === "setTrackMatte") {
        if ((op.matte === null) !== (op.type === null))
          batchFail(
            "INVALID_VALUE",
            "A track matte needs a type; removing one (matte null) takes none.",
            i
          );
        if (op.matte !== null && own(op.matte, "ref") && !own(refs, "$" + op.matte.ref))
          batchFail("VALIDATION_FAILED", "Matte reference must be created before use.", i);
        continue;
      }
      if (op.op === "createShape" && op.shape === "star") {
        if (op.innerRadius > op.outerRadius)
          batchFail("INVALID_VALUE", "createShape star innerRadius cannot exceed outerRadius.", i);
      }
      if (op.op === "createShape" && op.shape === "path") {
        if (own(op, "geometry") === own(op, "contours"))
          batchFail(
            "INVALID_VALUE",
            "createShape path requires exactly one of geometry or contours.",
            i
          );
        if (own(op, "geometry")) {
          var geometryIssue = shapeGeometryProblemText(op.geometry);
          if (geometryIssue !== null) batchFail("INVALID_VALUE", geometryIssue, i);
        }
        if (own(op, "contours")) validateContours(op.contours, i);
        if (own(op, "fillRule") && !batchField(op.fillRule, "fillRule"))
          batchFail("INVALID_VALUE", "Invalid fillRule for createShape.", i);
      }
      if (op.op === "setShapeGeometry") validateShapeGeometryPatch(op.geometry, i);
      if (op.op === "setGradient" || op.op === "addGradientFill" || op.op === "addGradientStroke")
        validateGradientPatch(op.gradient, gradientAddKind(op.op), i);
      if (op.op === "setExpression") {
        if (op.effect !== null) validateEffectOperation(op, refs, effectRefs, i);
        continue;
      }
      if (listed(contract.batch.effectOperations, op.op)) {
        validateEffectOperation(op, refs, effectRefs, i);
        effectOperations += 1;
        if (effectOperations > contract.batch.limits.effectOperations)
          batchFail("LIMIT_EXCEEDED", "Too many effect operations in one batch.", i);
        continue;
      }
      if (listed(contract.batch.maskOperations, op.op)) {
        validateMaskOperation(op, maskRefs, i);
        if (op.op === "addMask") {
          masksAdded += 1;
          if (masksAdded > contract.batch.limits.masksAdded)
            batchFail("LIMIT_EXCEEDED", "Too many masks added in one batch.", i);
        }
        continue;
      }
      if (listed(contract.batch.textAnimatorOperations, op.op)) {
        validateTextAnimatorOperation(op, animatorRefs, i);
        if (op.op === "addTextAnimator") {
          animatorsAdded += 1;
          if (animatorsAdded > contract.batch.limits.textAnimatorsAdded)
            batchFail("LIMIT_EXCEEDED", "Too many text animators added in one batch.", i);
        }
        continue;
      }
      if (op.op === "offsetKeys" || op.op === "scaleKeyTiming") {
        if (!own(op.layer, "id"))
          batchFail("VALIDATION_FAILED", "Key retiming targets an inspected layer ID.", i);
        continue;
      }
      if (op.op === "convertToShapes") {
        // D35: every conversion creates one shape layer, ref or not; an
        // optional ref names it for later operations.
        if (op.ref !== null) {
          if (own(refs, "$" + op.ref))
            batchFail("VALIDATION_FAILED", "Duplicate created-layer reference.", i);
          refs["$" + op.ref] = true;
        }
        created += 1;
        if (created > contract.batch.limits.createdLayers)
          batchFail("LIMIT_EXCEEDED", "Too many layers or comps created by one batch.", i);
        continue;
      }
      if (op.op === "addShapeModifier") {
        shapeModifiersAdded += 1;
        if (shapeModifiersAdded > contract.batch.limits.shapeModifiersAdded)
          batchFail("LIMIT_EXCEEDED", "Too many shape modifiers added in one batch.", i);
      }
      if (
        op.op === "delete" ||
        op.op === "setText" ||
        op.op === "setTextStyle" ||
        op.op === "setTextKeys" ||
        op.op === "setTextRangeStyle" ||
        op.op === "rename" ||
        op.op === "setOrder" ||
        op.op === "setTiming" ||
        op.op === "setFill" ||
        op.op === "addFill" ||
        op.op === "setStroke" ||
        op.op === "addStroke" ||
        op.op === "setRoundness" ||
        op.op === "setShapeGeometry" ||
        op.op === "setShapeExpression" ||
        op.op === "setGradient" ||
        op.op === "addGradientFill" ||
        op.op === "addGradientStroke" ||
        op.op === "setTrimPaths" ||
        op.op === "addTrimPaths" ||
        op.op === "addShapeModifier" ||
        op.op === "setShapeModifier" ||
        op.op === "removeShapeModifier" ||
        op.op === "setBlendMode" ||
        op.op === "setLayerEnabled" ||
        op.op === "setGuideLayer" ||
        op.op === "setLayerSwitches" ||
        op.op === "setLayerStyle" ||
        op.op === "centerAnchor" ||
        // D27: layer-level transform control; the layer ref check ran above.
        op.op === "setSeparateDimensions" ||
        op.op === "setAutoOrient"
      )
        continue;
      spec = writeSpec(op.path);
      option = optionSpec(op.path);
      if (option !== null) {
        // Static options take no keys or key ease; hold-only options accept
        // only HOLD interpolation; integer options refuse fractions.
        if (
          own(option, "static") &&
          option["static"] === true &&
          (op.op === "setKeyframes" || op.op === "removeKeyframes" || op.op === "setKeyEase")
        )
          batchFail("UNSUPPORTED", "This option cannot be keyframed; set it as a static value.", i);
        if (own(option, "hold") && option.hold === true) {
          if (op.op === "setKeyframes")
            for (j = 0; j < op.keys.length; j += 1)
              if (op.keys[j].interpolation !== "hold")
                batchFail(
                  "INVALID_VALUE",
                  'This option keeps only hold keys; omit the ease or use "hold".',
                  i
                );
          if (op.op === "setKeyEase" && op.ease.interpolation !== "hold")
            batchFail("INVALID_VALUE", 'This option keeps only hold keys; use ease "hold".', i);
        }
        if (own(option, "integer") && option.integer === true) {
          if (op.op === "setProperty") {
            if (typeof op.value !== "number" || op.value % 1 !== 0)
              batchFail("INVALID_VALUE", "This option takes whole numbers only.", i);
          } else if (op.op === "setKeyframes")
            for (j = 0; j < op.keys.length; j += 1)
              if (typeof op.keys[j].value !== "number" || op.keys[j].value % 1 !== 0)
                batchFail("INVALID_VALUE", "This option takes whole numbers only.", i);
        }
      }
      if (op.op === "setProperty" && !writeValueMatches(op.value, spec))
        batchFail("INVALID_VALUE", "Value does not match the property dimensions or range.", i);
      if (op.op === "setKeyframes" || op.op === "setKeyEase") {
        // D27: spatial key fields only on spatial properties, tangents only
        // with spatial "bezier".
        if (op.op === "setKeyframes")
          for (j = 0; j < op.keys.length; j += 1) {
            spatialIssue = spatialProblem(op.keys[j], spec);
            if (spatialIssue !== "") batchFail("INVALID_VALUE", spatialIssue, i);
          }
        easeDimensions = spec.temporalDimensions;
        if (op.op === "setKeyframes") {
          for (j = 0; j < op.keys.length; j += 1)
            if (!writeValueMatches(op.keys[j].value, spec))
              batchFail(
                "INVALID_VALUE",
                "Key value does not match the property dimensions or range.",
                i
              );
          for (j = 0; j < op.keys.length; j += 1)
            if (
              op.keys[j].interpolation === "bezier" &&
              (op.keys[j].incoming.length !== easeDimensions ||
                op.keys[j].outgoing.length !== easeDimensions)
            )
              batchFail("INVALID_VALUE", "Temporal ease dimensions do not match the property.", i);
          for (j = 0; j < op.keys.length; j += 1)
            if (op.keys[j].interpolation === "bezier" && fallingPath(op.keys[j], spec))
              batchFail("INVALID_VALUE", FALLING_PATH, i);
          identity = "$ref:" + op.layer.ref;
          if (own(op.layer, "id")) identity = "$id:" + op.layer.id;
          identity += "/" + spec.path.join("/");
          // replace true removes every existing key first, so the budget restarts.
          count = (op.replace === true ? 0 : budgets[identity] || 0) + op.keys.length;
          budgets[identity] = count;
          if (count > contract.batch.limits.keys)
            batchFail("LIMIT_EXCEEDED", "Too many keys for one property in this batch.", i);
        } else if (
          op.ease.interpolation === "bezier" &&
          (op.ease.incoming.length !== easeDimensions || op.ease.outgoing.length !== easeDimensions)
        )
          batchFail("INVALID_VALUE", "Temporal ease dimensions do not match the property.", i);
        else if (op.ease.interpolation === "bezier" && fallingPath(op.ease, spec))
          batchFail("INVALID_VALUE", FALLING_PATH, i);
      }
    }
  }
  validateKeyRetimeConflicts(batch.operations);
  validateCopyState(batch.operations);
}
function listed(list, value) {
  var i;
  for (i = 0; i < list.length; i += 1) if (list[i] === value) return true;
  return false;
}
// A retimed layer is exclusive to its key operation within one batch.
function validateKeyRetimeConflicts(operations) {
  var retimed = {},
    seen = {},
    any = false,
    i,
    j,
    op,
    targets,
    key;
  for (i = 0; i < operations.length; i += 1)
    if (listed(contract.batch.keyRetimeOperations, operations[i].op)) {
      retimed["$" + operations[i].layer.id] = true;
      any = true;
    }
  if (!any) return;
  for (i = 0; i < operations.length; i += 1) {
    op = operations[i];
    if (!listed(contract.batch.keyRetimeConflicts, op.op)) continue;
    // Trim-only timing never moves keys, so it may accompany a retime.
    if (op.op === "setTiming" && !own(op.timing, "startFrame")) continue;
    if (op.op === "setFill" && !own(op.fill, "colorKeys")) continue;
    if (
      op.op === "setStroke" &&
      !own(op.stroke, "colorKeys") &&
      dashSetKeys(op.stroke.dashes).length === 0
    )
      continue;
    // A stroke addition writes keys only through keyed dash slots (D20).
    if (op.op === "addStroke" && dashSetKeys(op.stroke.dashes).length === 0) continue;
    // Enabling or disabling remapping writes no keys; its keys are keys.
    if (op.op === "setTimeRemap" && op.keys === null) continue;
    if (
      (op.op === "setTrimPaths" || op.op === "addTrimPaths") &&
      !(op["trim"].start instanceof Array) &&
      !(op["trim"].end instanceof Array) &&
      !(op["trim"].offset instanceof Array)
    )
      continue;
    if (
      (op.op === "setShapeModifier" || op.op === "addShapeModifier") &&
      !hasKeyedModifierParam(op.params)
    )
      continue;
    if (op.op === "addTextAnimator" && !hasKeyedSelector(op.selector)) continue;
    if (op.op === "setShapeGeometry" && !hasKeyedShapeGeometry(op.geometry)) continue;
    if (
      (op.op === "setGradient" || op.op === "addGradientFill" || op.op === "addGradientStroke") &&
      !hasKeyedGradientPatch(op.gradient)
    )
      continue;
    if ((op.op === "copyAnimation" || op.op === "copyEffects") && !(op.to instanceof Array))
      batchFail(
        "VALIDATION_FAILED",
        "Wildcard copy operations cannot share a batch with key retiming.",
        i
      );
    targets = [op.layer];
    if (
      op.op === "precompose" ||
      op.op === "fitFont" ||
      op.op === "align" ||
      op.op === "distribute"
    )
      targets = op.layers;
    if (op.op === "copyAnimation" || op.op === "copyEffects") targets = op.to;
    for (j = 0; j < targets.length; j += 1) {
      if (!own(targets[j], "id")) continue;
      key = "$" + targets[j].id;
      if (!own(retimed, key)) continue;
      if (!listed(contract.batch.keyRetimeOperations, op.op) || own(seen, key))
        batchFail(
          "VALIDATION_FAILED",
          "A retimed layer cannot be keyed, re-timed, duplicated, deleted, precomposed or retimed again in the same batch.",
          i
        );
      seen[key] = true;
    }
  }
}
// Mirrors copyStateConflict: a copy is preflighted against the native layers,
// which do not show the earlier operations of the same batch.
function copyPathUnder(copy, root) {
  var i;
  for (i = 0; i < copy.properties.length; i += 1)
    if (copy.properties[i] === root || copy.properties[i].indexOf(root + "/") === 0) return true;
  return false;
}
function copyStateIdentity(target, kept) {
  if (own(target, "id")) return "$id:" + target.id;
  if (own(kept, "$ref:" + target.ref)) return kept["$ref:" + target.ref];
  return "$ref:" + target.ref;
}
// Whether an operation edits the layer; a clone also carries what its origin was
// given before the duplicate. null (a name pattern) means any layer.
function copyStateEdits(op, at, layer, kept, clones) {
  var targets = [],
    before = at + 1,
    i;
  if (layer === null) return true;
  if (own(op, "layer")) targets = [op.layer];
  else if (op.op === "copyEffects") targets = op.to;
  if (!(targets instanceof Array)) return true;
  while (true) {
    if (at < before)
      for (i = 0; i < targets.length; i += 1)
        if (copyStateIdentity(targets[i], kept) === layer) return true;
    if (!own(clones, layer)) return false;
    before = Math.min(before, clones[layer].index);
    layer = clones[layer].origin;
  }
}
function copyStateChanges(copy, op, isTarget) {
  var structure = contract.batch.copyStructure,
    vectors = copyPathUnder(copy, contract.batch.shapes.root),
    effects = copyPathUnder(copy, contract.batch.effects.parade),
    driven,
    i;
  if (op.op === "setSeparateDimensions") {
    for (i = 0; i < copy.properties.length; i += 1)
      if (
        copy.properties[i] === "ADBE Transform Group" ||
        copy.properties[i].indexOf("ADBE Transform Group/ADBE Position") === 0
      )
        return true;
    return false;
  }
  // An expression locks the target property; on the source it is read as is.
  if (op.op === "setShapeExpression") return isTarget && op.expression !== null && vectors;
  if (op.op === "setExpression") {
    if (!isTarget || op.expression === null) return false;
    if (!(op.property instanceof Array)) return effects;
    driven = op.property.join("/");
    if (copyPathUnder(copy, driven)) return true;
    for (i = 0; i < copy.properties.length; i += 1)
      if (driven.indexOf(copy.properties[i] + "/") === 0) return true;
    return false;
  }
  if (op.op === "applyPreset" && isTarget) return true;
  if (op.op === "setStroke" && !own(op.stroke, "dashes")) return false;
  if (op.op === "setGradient" && !own(op.gradient, "type")) return false;
  return (
    (vectors && listed(structure.vectorOperations, op.op)) ||
    (effects && listed(structure.effectOperations, op.op))
  );
}
// Names a name pattern would see differently than the preflight does.
function copyPatternChanged(op, pattern) {
  if (op.op === "rename" || op.op === "convertToShapes" || op.op === "ownerAction") return true;
  if (op.op === "copyLayers") return own(op.comp, "ref") || listed(pattern.comps, op.comp.id);
  if (!own(op, "ref") || !own(op, "name") || op.op === "addTextAnimator") return false;
  if (op.op === "createComp" || op.op === "createFolder" || op.op === "duplicateComp") return false;
  if (
    op.op === "placeItem" &&
    op.comp !== null &&
    own(op.comp, "id") &&
    !listed(pattern.comps, op.comp.id)
  )
    return false;
  return typeof op.name !== "string" || wildcardMatches(pattern.match, op.name);
}
function validateCopyState(operations) {
  var kept = {},
    created = {},
    clones = {},
    i,
    j,
    k,
    op,
    ends;
  for (i = 0; i < operations.length; i += 1) {
    op = operations[i];
    if (op.op === "precompose" && op.moveAttributes === false)
      kept["$ref:" + op.ref] = copyStateIdentity(op.layers[0], kept);
    else if (op.op === "duplicate")
      clones["$ref:" + op.ref] = { origin: copyStateIdentity(op.layer, kept), index: i };
    else if (own(op, "ref") && op.op !== "addMask" && op.op !== "addTextAnimator")
      created["$ref:" + op.ref] = true;
    if (op.op !== "copyAnimation" && op.op !== "copyEffects") continue;
    ends = [copyStateIdentity(op.from, kept)];
    if (op.to instanceof Array)
      for (j = 0; j < op.to.length; j += 1) ends[ends.length] = copyStateIdentity(op.to[j], kept);
    else {
      ends[1] = null;
      for (j = 0; j < i; j += 1)
        if (copyPatternChanged(operations[j], op.to))
          batchFail(
            "VALIDATION_FAILED",
            "An earlier operation of this plan renames or creates layers this name pattern can match; list the target layers, or copy in a later plan.",
            i
          );
    }
    if (op.op !== "copyAnimation") continue;
    for (k = 0; k < ends.length; k += 1) {
      if (
        ends[k] !== null &&
        own(created, ends[k]) &&
        (copyPathUnder(op, contract.batch.shapes.root) ||
          copyPathUnder(op, contract.batch.effects.parade))
      )
        batchFail(
          "VALIDATION_FAILED",
          "copyAnimation cannot check the shape contents or effects of a layer created in the same plan; copy in a later plan.",
          i
        );
      for (j = 0; j < i; j += 1)
        if (
          copyStateChanges(op, operations[j], k > 0) &&
          copyStateEdits(operations[j], j, ends[k], kept, clones)
        )
          batchFail(
            "VALIDATION_FAILED",
            "An earlier operation of this plan changes the structure, separation or expressions of a copied property; copy in a later plan.",
            i
          );
    }
  }
}
function installedFont(name) {
  var groups, g, f, font;
  if (!app.fonts || !app.fonts.allFonts)
    fail("UNSUPPORTED", "Installed font enumeration is unavailable.");
  groups = app.fonts.allFonts;
  for (g = 0; g < groups.length; g += 1)
    for (f = 0; f < groups[g].length; f += 1) {
      font = groups[g][f];
      if (!font.isSubstitute && font.postScriptName === name) return font;
    }
  fail("FONT_MISSING", "The requested PostScript font is not installed.");
}
// anyKind: true also accepts cameras and lights.
function targetLayer(comp, target, anyKind, ignoreLock) {
  var layer;
  if (typeof project().layerByID !== "function")
    fail("UNSUPPORTED", "Native layer ID lookup is unavailable.");
  layer = project().layerByID(target.id);
  if (!layer || !layer.containingComp || layer.containingComp.id !== comp.id)
    fail("LAYER_NOT_FOUND", "A target layer is missing from the requested comp.");
  if (!ignoreLock && layer.locked) fail("LAYER_LOCKED", "The target layer is locked.");
  if (anyKind !== true && cameraOrLight(layer))
    fail("UNSUPPORTED", "Cameras and lights do not support this operation.");
  return layer;
}
// Markers. The ownership parameter is the only thing that identifies the
// agent's own markers; user and other tools' markers never carry it.
function markerValueOwned(value) {
  var parameters;
  try {
    parameters = value.getParameters();
  } catch (readError) {
    return false;
  }
  return (
    !!parameters &&
    parameters[contract.batch.markers.ownerKey] === contract.batch.markers.ownerValue
  );
}
function markerProperty(comp, layer) {
  var property;
  if (layer) property = layer.property("ADBE Marker");
  else property = comp.markerProperty;
  if (!property || typeof property.setValueAtTime !== "function")
    fail("UNSUPPORTED", "Native markers are unavailable on this target.");
  return property;
}
// {total, owned} counts for inspection; read-only.
function markerCounts(property) {
  var total = 0,
    owned = 0,
    i;
  if (property && typeof property.numKeys === "number") {
    total = property.numKeys;
    for (i = 1; i <= total; i += 1) if (markerValueOwned(property.keyValue(i))) owned += 1;
  }
  return { total: total, owned: owned };
}
// Ordered preflight model of one target's markers: [{time, owned}] in comp seconds.
function nativeMarkerModel(property, shift) {
  var list = [],
    i;
  if (property.numKeys > contract.batch.markers.preflightMarkers)
    fail("LIMIT_EXCEEDED", "The target has too many markers for safe preflight.");
  for (i = 1; i <= property.numKeys; i += 1)
    list[list.length] = {
      time: property.keyTime(i) + shift,
      owned: markerValueOwned(property.keyValue(i))
    };
  return list;
}
function copyMarkerModel(model) {
  var copy = [],
    i;
  for (i = 0; i < model.length; i += 1)
    copy[copy.length] = { time: model[i].time, owned: model[i].owned };
  return copy;
}
function markerIndexAt(model, time) {
  var i;
  for (i = 0; i < model.length; i += 1) if (Math.abs(model[i].time - time) < 0.0000001) return i;
  return -1;
}
function dropOwnedMarkers(model) {
  var kept = [],
    i;
  for (i = 0; i < model.length; i += 1) if (!model[i].owned) kept[kept.length] = model[i];
  model.length = 0;
  for (i = 0; i < kept.length; i += 1) model[model.length] = kept[i];
}
function preflightMarkerSupport(op) {
  var probe,
    duration = false,
    label = false,
    i;
  if (typeof MarkerValue !== "function")
    fail("UNSUPPORTED", "Native marker values are unavailable.");
  probe = new MarkerValue("");
  if (typeof probe.getParameters !== "function")
    fail("UNSUPPORTED", "Native marker parameters are unavailable.");
  if (op.op === "removeOwnedMarkers") return;
  if (typeof probe.setParameters !== "function")
    fail("UNSUPPORTED", "Native marker parameters are unavailable.");
  for (i = 0; i < op.markers.length; i += 1) {
    if (op.markers[i].duration > 0) duration = true;
    if (op.markers[i].label > 0) label = true;
  }
  if (duration && typeof probe.duration !== "number")
    fail("UNSUPPORTED", "Native marker durations are unavailable.");
  if (label && typeof probe.label !== "number")
    fail("UNSUPPORTED", "Native marker labels are unavailable.");
}
// Mutates the target's model like the real write would; refuses before any write.
function preflightMarkerOperation(op, comp, model) {
  var frames = Math.round(comp.duration / comp.frameDuration),
    i,
    marker,
    time;
  preflightMarkerSupport(op);
  if (op.op === "removeOwnedMarkers" || op.replaceOwned) dropOwnedMarkers(model);
  if (op.op === "removeOwnedMarkers") return;
  for (i = 0; i < op.markers.length; i += 1) {
    marker = op.markers[i];
    if (marker.frame >= frames)
      fail("INVALID_VALUE", "Marker frame must fall inside the target composition.");
    if (marker.frame + marker.duration > frames)
      fail("INVALID_VALUE", "A marker must end inside the target composition.");
    time = marker.frame * comp.frameDuration;
    if (markerIndexAt(model, time) >= 0)
      fail(
        "INVALID_VALUE",
        "A marker already exists at frame " +
          marker.frame +
          " of the target; replaceOwned removes only the agent's own markers."
      );
    model[model.length] = { time: time, owned: true };
  }
  if (model.length > contract.batch.markers.preflightMarkers)
    fail("LIMIT_EXCEEDED", "The target would hold too many markers.");
}
function applyMarkerOperation(op, layer, comp) {
  var property = markerProperty(comp, layer),
    parameters = {},
    i,
    marker,
    time,
    value,
    index;
  if (op.op === "removeOwnedMarkers" || op.replaceOwned)
    for (i = property.numKeys; i >= 1; i -= 1)
      if (markerValueOwned(property.keyValue(i))) property.removeKey(i);
  if (op.op === "removeOwnedMarkers") return;
  parameters[contract.batch.markers.ownerKey] = contract.batch.markers.ownerValue;
  for (i = 0; i < op.markers.length; i += 1) {
    marker = op.markers[i];
    // Layer property key times are comp time, like every other key written here.
    time = marker.frame * comp.frameDuration;
    value = new MarkerValue(marker.comment);
    if (marker.duration > 0) value.duration = marker.duration * comp.frameDuration;
    if (marker.label > 0) value.label = marker.label;
    value.setParameters(parameters);
    property.setValueAtTime(time, value);
    index = property.nearestKeyIndex(time);
    if (
      Math.abs(property.keyTime(index) - time) >= 0.0000001 ||
      !markerValueOwned(property.keyValue(index))
    )
      fail("HOST_EXCEPTION", "Native marker readback did not match the requested marker.");
  }
}
// expressionCleared: a setExpression earlier in the batch removed the
// property's expression, so its native expression no longer counts.
// shownInPlan: an earlier operation makes a natively hidden option visible.
function targetProperty(layer, path, animated, expressionCleared, shownInPlan) {
  var property = layer,
    i,
    spec = writeSpec(path),
    value,
    leader;
  // D27: the separated X/Y children are writable only while Position is
  // separated; check before resolving, because the children do not exist as
  // native properties while joined.
  if (
    path[1] === "ADBE Position_0" ||
    path[1] === "ADBE Position_1" ||
    path[1] === "ADBE Position_2"
  ) {
    leader = layer.property(path[0]);
    if (leader) leader = leader.property("ADBE Position");
    if (!leader || !leader.isSeparationLeader || !leader.dimensionsSeparated)
      fail(
        "UNSUPPORTED",
        "Position is not separated on this layer; separate it with setSeparateDimensions first."
      );
  }
  for (i = 0; i < path.length && property; i += 1) property = property.property(path[i]);
  if (!property) fail("PROPERTY_NOT_FOUND", "The target property does not exist.");
  if (property.isSeparationLeader && property.dimensionsSeparated)
    fail("UNSUPPORTED", "Separated Position is unsupported; use positionX/positionY/positionZ.");
  if (property.expressionEnabled && expressionCleared !== true)
    fail("UNSUPPORTED", "Expression-driven properties are not writable.");
  if (typeof property.setValue !== "function")
    fail("PROPERTY_NOT_FOUND", "The target property is not writable.");
  // canSetExpression false means hidden, for example the Position of an
  // ambient light or an option the renderer lacks. Static options always
  // report false, and an earlier operation may show the property first.
  if (
    shownInPlan !== true &&
    property.canSetExpression === false &&
    (cameraOrLight(layer) || own(spec, "on")) &&
    !own(spec, "static")
  )
    fail("UNSUPPORTED", "After Effects hides this property on this layer, light type or renderer.");
  if (animated && !property.canVaryOverTime)
    fail("PROPERTY_NOT_ANIMATABLE", "The target property cannot be animated.");
  value = propertyValue(property.value, spec.dimensions);
  if (spec.dimensions === 1) {
    if (typeof value !== "number" || !isFinite(value))
      fail("INVALID_VALUE", "Native property has an unexpected value type.");
  } else if (!vectorMatches(value, spec.dimensions, -9007199254740991, 9007199254740991))
    fail("INVALID_VALUE", "Native property has an unexpected value type.");
  return property;
}
function targetText(layer) {
  var path = contract.batch.textDocumentPath,
    source;
  if (!(layer instanceof TextLayer)) fail("UNSUPPORTED", "Text edits require a text layer.");
  source = layer.property(path[0]);
  if (source) source = source.property(path[1]);
  if (!source || typeof source.setValue !== "function")
    fail("PROPERTY_NOT_FOUND", "Source Text is unavailable.");
  if (source.expressionEnabled)
    fail("UNSUPPORTED", "Expression-driven Source Text is not writable.");
  if (source.numKeys > 0) fail("INVALID_VALUE", "Static text edits refuse keyed Source Text.");
  if (!source.value || typeof source.value.text !== "string")
    fail("INVALID_VALUE", "Source Text has an unexpected value type.");
  return source;
}
function timeIndex(times, time) {
  var i;
  for (i = 0; i < times.length; i += 1) if (Math.abs(times[i] - time) < 0.0000001) return i;
  return -1;
}
function easeData(nativeValues) {
  var values = [],
    i;
  for (i = 0; i < nativeValues.length; i += 1)
    values[values.length] = { speed: nativeValues[i].speed, influence: nativeValues[i].influence };
  return values;
}
function nativeKeyState(property, index) {
  var incoming = property.keyInInterpolationType(index),
    outgoing = property.keyOutInterpolationType(index),
    bezier =
      incoming === KeyframeInterpolationType.BEZIER ||
      outgoing === KeyframeInterpolationType.BEZIER,
    state;
  if (!bezier && !property.isSpatial) return null;
  state = {
    time: property.keyTime(index),
    interpolation: "linear",
    inInterpolation: "linear",
    outInterpolation: "linear",
    nativeIncoming: incoming,
    nativeOutgoing: outgoing,
    incoming: [],
    outgoing: [],
    automatic: false,
    spatial: spatialValue(property),
    spatialAuto: false,
    spatialContinuous: false,
    spatialIncoming: [],
    spatialOutgoing: []
  };
  if (bezier) {
    state.interpolation = "bezier";
    if (incoming === KeyframeInterpolationType.BEZIER) state.inInterpolation = "bezier";
    if (outgoing === KeyframeInterpolationType.BEZIER) state.outInterpolation = "bezier";
    state.incoming = easeData(property.keyInTemporalEase(index));
    state.outgoing = easeData(property.keyOutTemporalEase(index));
    state.automatic =
      property.keyTemporalAutoBezier(index) || property.keyTemporalContinuous(index);
  }
  if (state.spatial) {
    state.spatialAuto = property.keySpatialAutoBezier(index);
    state.spatialContinuous = property.keySpatialContinuous(index);
    state.spatialIncoming = property.keyInSpatialTangent(index).slice(0);
    state.spatialOutgoing = property.keyOutSpatialTangent(index).slice(0);
  }
  return state;
}
function keyWritten(op, comp, time) {
  var i;
  if (op.op === "setKeyframes") {
    // D27: replace removes every existing key, so all count as written.
    if (op.replace === true) return true;
    for (i = 0; i < op.keys.length; i += 1)
      if (Math.abs(frameTime(comp, op.keys[i].frame) - time) < 0.0000001) return true;
  } else if (op.op === "setKeyEase") {
    // D27: frames null targets every key.
    if (op.frames === null) return true;
    for (i = 0; i < op.frames.length; i += 1)
      if (Math.abs(frameTime(comp, op.frames[i]) - time) < 0.0000001) return true;
  } else {
    for (i = 0; i < op.frames.length; i += 1)
      if (Math.abs(frameTime(comp, op.frames[i]) - time) < 0.0000001) return true;
  }
  return false;
}
function updateKeyStates(states, op, comp, times) {
  var i,
    j,
    key,
    state,
    replaced = [];
  for (i = states.length - 1; i >= 0; i -= 1)
    if (keyWritten(op, comp, states[i].time)) {
      replaced[replaced.length] = states[i];
      states.splice(i, 1);
    }
  for (i = 0; i < states.length; i += 1) {
    state = states[i];
    if (state.automatic || state.spatialAuto)
      fail(
        "UNSUPPORTED",
        "Explicitly target automatic/continuous temporal or automatic spatial keys; untouched automatic controls cannot be preserved."
      );
    validateTemporalSpeedNeighbors(times, state.time, state);
  }
  if (op.op === "setKeyframes")
    for (i = 0; i < op.keys.length; i += 1) {
      key = op.keys[i];
      state = {
        time: frameTime(comp, key.frame),
        interpolation: key.interpolation,
        inInterpolation: key.inInterpolation,
        outInterpolation: key.outInterpolation,
        incoming: key.incoming,
        outgoing: key.outgoing,
        automatic: false,
        spatialAuto: false
      };
      if (own(key, "spatial")) {
        state.spatialAuto = key.spatial === "auto" || key.spatial === "continuous";
      } else if (op.replace !== true) {
        // Value/temporal writes do not disable spatial automatic controls on existing keys.
        for (j = 0; j < replaced.length; j += 1)
          if (Math.abs(replaced[j].time - state.time) < 0.0000001 && replaced[j].spatialAuto)
            state.spatialAuto = true;
      }
      if (key.interpolation === "bezier" || state.spatialAuto) states[states.length] = state;
    }
  // D27: setKeyEase rewrites the temporal ease of the targeted existing keys.
  if (op.op === "setKeyEase")
    for (i = 0; i < times.length; i += 1) {
      if (!keyWritten(op, comp, times[i])) continue;
      state = {
        time: times[i],
        interpolation: op.ease.interpolation,
        inInterpolation: op.ease.inInterpolation,
        outInterpolation: op.ease.outInterpolation,
        incoming: op.ease.incoming,
        outgoing: op.ease.outgoing,
        automatic: false,
        spatialAuto: false
      };
      for (j = 0; j < replaced.length; j += 1)
        if (Math.abs(replaced[j].time - state.time) < 0.0000001 && replaced[j].spatialAuto)
          state.spatialAuto = true;
      if (state.interpolation === "bezier" || state.spatialAuto) states[states.length] = state;
    }
}
function captureUntouchedKeys(property, op, comp) {
  var states = [],
    i,
    state;
  for (i = 1; i <= property.numKeys; i += 1)
    if (!keyWritten(op, comp, property.keyTime(i))) {
      state = nativeKeyState(property, i);
      if (state && (state.automatic || state.spatialAuto))
        fail("UNSUPPORTED", "An unrequested automatic key changed after preflight.");
      if (state) states[states.length] = state;
    }
  return states;
}
// D27: native spatial tangents are always 3-element arrays, also on 2D layers
// (AE 26.5 refuses a 2-element write); plan tangents are [x, y] pairs, so the
// z component is padded with 0 on write and ignored on read.
// Spatial tangents must have the property's own native length: Position is
// 3 elements even on 2D layers, effect Points are 2 (AE 26.5 refuses any
// other length), so pad/trim to the length AE reports for this key.
function spatialTangentFor(property, index, tangent) {
  var size = property.keyInSpatialTangent(index).length,
    out = [],
    i;
  for (i = 0; i < size; i += 1) out[out.length] = i < tangent.length ? tangent[i] : 0;
  return out;
}
function linearSpatialKey(property, index) {
  var tangent = property.keyInSpatialTangent(index),
    i;
  for (i = 0; i < tangent.length; i += 1) tangent[i] = 0;
  property.setSpatialAutoBezierAtKey(index, false);
  property.setSpatialContinuousAtKey(index, false);
  property.setSpatialTangentsAtKey(
    index,
    spatialTangentFor(property, index, tangent),
    spatialTangentFor(property, index, tangent)
  );
}
function sameNativeNumbers(a, b) {
  var i;
  if (a.length !== b.length) return false;
  for (i = 0; i < a.length; i += 1) if (Math.abs(a[i] - b[i]) > 0.0000001) return false;
  return true;
}
function sameNativeEase(a, b) {
  var i;
  if (a.length !== b.length) return false;
  for (i = 0; i < a.length; i += 1)
    if (
      Math.abs(a[i].speed - b[i].speed) > 0.0000001 ||
      Math.abs(a[i].influence - b[i].influence) > 0.0000001
    )
      return false;
  return true;
}
function restoreUntouchedKeys(property, states) {
  var i, state, current, index;
  for (i = 0; i < states.length; i += 1) {
    state = states[i];
    index = property.nearestKeyIndex(state.time);
    if (Math.abs(property.keyTime(index) - state.time) >= 0.0000001)
      fail("INVALID_VALUE", "An unrequested key disappeared during execution.");
    current = nativeKeyState(property, index);
    if (!current)
      fail("INVALID_VALUE", "An unrequested key's interpolation changed during execution.");
    if (
      state.spatial &&
      (!sameNativeNumbers(state.spatialIncoming, current.spatialIncoming) ||
        !sameNativeNumbers(state.spatialOutgoing, current.spatialOutgoing) ||
        state.spatialAuto !== current.spatialAuto ||
        state.spatialContinuous !== current.spatialContinuous)
    ) {
      property.setSpatialAutoBezierAtKey(index, state.spatialAuto);
      property.setSpatialContinuousAtKey(index, state.spatialContinuous);
      property.setSpatialTangentsAtKey(
        index,
        spatialTangentFor(property, index, state.spatialIncoming),
        spatialTangentFor(property, index, state.spatialOutgoing)
      );
    }
    if (
      state.interpolation === "bezier" &&
      (!sameNativeEase(state.incoming, current.incoming) ||
        !sameNativeEase(state.outgoing, current.outgoing) ||
        current.automatic)
    ) {
      property.setInterpolationTypeAtKey(
        index,
        KeyframeInterpolationType.BEZIER,
        KeyframeInterpolationType.BEZIER
      );
      property.setTemporalAutoBezierAtKey(index, false);
      property.setTemporalContinuousAtKey(index, false);
      property.setTemporalEaseAtKey(
        index,
        retimeEase(state.incoming, 1),
        retimeEase(state.outgoing, 1)
      );
      property.setInterpolationTypeAtKey(index, state.nativeIncoming, state.nativeOutgoing);
    }
  }
}
function validateTemporalSpeedNeighbors(times, time, key) {
  var i,
    earlier = false,
    later = false;
  if (key.interpolation !== "bezier") return;
  for (i = 0; i < times.length; i += 1) {
    if (times[i] < time - 0.0000001) earlier = true;
    if (times[i] > time + 0.0000001) later = true;
  }
  for (i = 0; i < key.incoming.length; i += 1)
    if (key.inInterpolation === "bezier" && !earlier && key.incoming[i].speed !== 0)
      fail("INVALID_VALUE", "Nonzero incoming speed requires an earlier key at this operation.");
  for (i = 0; i < key.outgoing.length; i += 1)
    if (key.outInterpolation === "bezier" && !later && key.outgoing[i].speed !== 0)
      fail("INVALID_VALUE", "Nonzero outgoing speed requires a later key at this operation.");
}
function frameTime(comp, frame) {
  var time = frame * comp.frameDuration;
  if (!isFinite(time) || time >= comp.duration - 0.0000001)
    fail("INVALID_VALUE", "Key frame must fall inside the target composition.");
  return time;
}
// A precompose moveAttributes: false ref names the kept layer itself, so its
// identity resolves to the kept layer's identity, in preflight and execution.
var batchRefAliases = {};
function targetIdentity(target) {
  if (own(target, "id")) return "$id:" + target.id;
  if (own(batchRefAliases, "$ref:" + target.ref)) return batchRefAliases["$ref:" + target.ref];
  return "$ref:" + target.ref;
}
// Inspected indices address only layers named by a native ID.
function inspectedIdentity(identity) {
  return identity.indexOf("$id:") === 0;
}
function ownedLayer(layer) {
  return ownedComment(layer.comment || "");
}
// A precomp layer is only as deletable as its contents: precompose may move user
// layers, and deleting their owned container would remove them from the comp.
function compHoldsUserLayers(sourceComp, seen) {
  var i, inner;
  if (!(sourceComp instanceof CompItem)) return false;
  seen = seen || {};
  if (own(seen, "$" + sourceComp.id)) return false;
  seen["$" + sourceComp.id] = true;
  for (i = 1; i <= sourceComp.numLayers; i += 1) {
    inner = sourceComp.layer(i);
    if (!ownedLayer(inner) || holdsUserLayers(inner, seen)) return true;
  }
  return false;
}
function holdsUserLayers(layer, seen) {
  return compHoldsUserLayers(layer ? layer.source : null, seen);
}
function findProjectItemById(itemId) {
  var p = project(),
    i,
    item;
  for (i = 1; i <= p.numItems; i += 1) {
    item = p.item(i);
    if (item && item.id === itemId) return item;
  }
  return null;
}
function compContainsComp(rootComp, targetCompId) {
  var maxDepth = contract.batch.limits.compNestDepth,
    maxComps = contract.batch.limits.compNestComps,
    visited = {},
    visitedCount = 0;
  function walk(current, depth) {
    var i, layer, src;
    if (current.id === targetCompId) return true;
    if (own(visited, "$" + current.id)) return false;
    if (depth > maxDepth)
      fail("LIMIT_EXCEEDED", "Composition nesting exceeds the safe cycle-check depth limit.");
    visitedCount += 1;
    if (visitedCount > maxComps)
      fail("LIMIT_EXCEEDED", "Composition nesting exceeds the safe cycle-check item limit.");
    visited["$" + current.id] = true;
    for (i = 1; i <= current.numLayers; i += 1) {
      layer = current.layer(i);
      src = layer ? layer.source : null;
      if (src instanceof CompItem && walk(src, depth + 1)) return true;
    }
    return false;
  }
  return walk(rootComp, 0);
}
function nextBatchTiming(previous, patch, comp) {
  var start = previous.startTime,
    incoming,
    outgoing,
    delta,
    reversed = previous.inPoint > previous.outPoint;
  if (previous.stretched === true)
    fail(
      "UNSUPPORTED",
      "Timing of a layer stretched earlier in the same batch is unsupported; change it in a separate plan."
    );
  if (reversed && (own(patch, "inFrame") || own(patch, "outFrame")))
    fail("UNSUPPORTED", "Reverse-time trim is unsupported; native start-only offsets are allowed.");
  if (own(patch, "startFrame")) start = patch.startFrame * comp.frameDuration;
  delta = start - previous.startTime;
  incoming = previous.inPoint + delta;
  outgoing = previous.outPoint + delta;
  if (own(patch, "inFrame")) incoming = patch.inFrame * comp.frameDuration;
  if (own(patch, "outFrame")) outgoing = patch.outFrame * comp.frameDuration;
  if (
    !boundedNumber(start, -contract.batch.timingSeconds, contract.batch.timingSeconds) ||
    !boundedNumber(incoming, -contract.batch.timingSeconds, contract.batch.timingSeconds) ||
    !boundedNumber(outgoing, -contract.batch.timingSeconds, contract.batch.timingSeconds) ||
    (reversed ? incoming <= outgoing : incoming >= outgoing)
  )
    fail(
      "INVALID_VALUE",
      "Timing requires a nonempty interval within native +/-10800-second bounds."
    );
  return { startTime: start, inPoint: incoming, outPoint: outgoing, delta: delta };
}
// The readback setTiming and copyAnimation timing share: AE must hold the
// requested interval within one frame-time epsilon.
function checkTimingReadback(layer, timing) {
  if (
    Math.abs(layer.startTime - timing.startTime) > 0.0000001 ||
    Math.abs(layer.inPoint - timing.inPoint) > 0.0000001 ||
    Math.abs(layer.outPoint - timing.outPoint) > 0.0000001
  )
    fail("HOST_EXCEPTION", "Native timing readback did not match the requested interval.");
}
function editBatchTiming(layer, patch, comp) {
  var timing = nextBatchTiming(layer, patch, comp);
  if (own(patch, "startFrame")) layer.startTime = timing.startTime;
  if (own(patch, "inFrame") || own(patch, "outFrame")) {
    // AE swaps an interval when outPoint is set before an earlier inPoint.
    // Widen first, move the leading edge, then set the requested trailing edge.
    if (layer.outPoint <= timing.inPoint) layer.outPoint = timing.outPoint;
    layer.inPoint = timing.inPoint;
    layer.outPoint = timing.outPoint;
  }
  checkTimingReadback(layer, timing);
}
function copyBatchKeyStates(states) {
  var copied = [],
    i,
    key,
    state;
  for (i = 0; i < states.length; i += 1) {
    state = {};
    for (key in states[i])
      if (own(states[i], key)) {
        state[key] = states[i][key];
        if (state[key] instanceof Array) state[key] = state[key].slice(0);
      }
    copied[copied.length] = state;
  }
  return copied;
}
// Each paint field gets its own flags record: preflight marks fields keyed
// one by one.
function paintVectorNode(matchName, style) {
  function flags() {
    return { keyed: false, expressionEnabled: false };
  }
  var node = { matchName: matchName, children: null, paint: { color: flags(), opacity: flags() } };
  if (matchName === contract.batch.shapes.stroke) {
    node.paint.width = flags();
    node.paint.lineCap = flags();
    node.paint.lineJoin = flags();
    node.paint.miterLimit = flags();
    // A fresh stroke's dash slots activate only from its own set.
    node.paint.dashes = dashesFromSet(style && own(style, "dashes") ? style.dashes : null);
    node.lineJoinValue =
      style && own(style, "lineJoin")
        ? contract.batch.strokeLineJoins[style.lineJoin]
        : contract.batch.strokeLineJoins.miter;
  }
  return node;
}
function trimVectorNode(trim) {
  var sKeyed = trim && trim.start instanceof Array,
    eKeyed = trim && trim.end instanceof Array,
    oKeyed = trim && trim.offset instanceof Array;
  return {
    matchName: contract.batch.shapes.trimPaths,
    children: null,
    paint: {
      start: { keyed: sKeyed, expressionEnabled: false },
      end: { keyed: eKeyed, expressionEnabled: false },
      offset: { keyed: oKeyed, expressionEnabled: false }
    }
  };
}
function createdVectorNodes(op) {
  var shapes = contract.batch.shapes,
    children = [],
    k,
    node;
  if (op.op !== "createShape") return null;
  if (op.shape === "path" && own(op, "contours")) {
    for (k = 0; k < op.contours.length; k += 1)
      children[children.length] = {
        matchName: shapes.pathGroup,
        children: null,
        paint: { path: { keyed: false, expressionEnabled: false } }
      };
  } else {
    node = { matchName: shapes.rect, children: null, paint: null };
    if (op.shape === "rect")
      node.paint = {
        size: { keyed: false, expressionEnabled: false },
        position: { keyed: false, expressionEnabled: false },
        roundness: { keyed: false, expressionEnabled: false }
      };
    else if (op.shape === "ellipse") {
      node.matchName = shapes.ellipse;
      node.paint = {
        size: { keyed: false, expressionEnabled: false },
        position: { keyed: false, expressionEnabled: false }
      };
    } else if (op.shape === "polygon") {
      node.matchName = shapes.polygon;
      node.starType = "polygon";
      node.paint = {
        points: { keyed: false, expressionEnabled: false },
        position: { keyed: false, expressionEnabled: false },
        rotation: { keyed: false, expressionEnabled: false },
        outerRadius: { keyed: false, expressionEnabled: false },
        outerRoundness: { keyed: false, expressionEnabled: false }
      };
    } else if (op.shape === "star") {
      node.matchName = shapes.polygon;
      node.starType = "star";
      node.paint = {
        points: { keyed: false, expressionEnabled: false },
        position: { keyed: false, expressionEnabled: false },
        rotation: { keyed: false, expressionEnabled: false },
        outerRadius: { keyed: false, expressionEnabled: false },
        innerRadius: { keyed: false, expressionEnabled: false },
        outerRoundness: { keyed: false, expressionEnabled: false },
        innerRoundness: { keyed: false, expressionEnabled: false }
      };
    } else if (op.shape === "path") {
      node.matchName = shapes.pathGroup;
      node.paint = { path: { keyed: false, expressionEnabled: false } };
    }
    children[children.length] = node;
  }
  children[children.length] = paintVectorNode(shapes.fill);
  return [
    {
      matchName: shapes.group,
      children: children,
      paint: null,
      transform: freshGroupTransform()
    }
  ];
}
// A clone's vector model is an independent deep copy (paint and modifier
// flags, gradient type, line join, star type, children): preflight mutates
// the flags of one layer without touching the other.
function copyVectorNodes(value) {
  var copied, key, i;
  if (value instanceof Array) {
    copied = [];
    for (i = 0; i < value.length; i += 1) copied[i] = copyVectorNodes(value[i]);
    return copied;
  }
  if (value === null || typeof value !== "object") return value;
  copied = {};
  for (key in value) if (own(value, key)) copied[key] = copyVectorNodes(value[key]);
  return copied;
}
// Bounded native model of a layer's current shape contents for ordered preflight.
function nativeVectorNodes(layer) {
  var shapes = contract.batch.shapes,
    limits = contract.batch.limits,
    count = 0;
  function flags(item, name) {
    var property = item.property(name);
    if (!property) return null;
    return { keyed: property.numKeys > 0, expressionEnabled: !!property.expressionEnabled };
  }
  // Any expression-driven dash, gap or offset refuses the whole set; keyed
  // slots are rewritable and report their keys in the aggregate flag (D20).
  // Per-slot state is the source of truth: a slot is active only while
  // canSetExpression is true, and each slot carries its own expression.
  function dashesFlags(item) {
    var spec = contract.batch.strokeDashes,
      group = item.property(spec.group),
      flagsOut = { keyed: false, expressionEnabled: false, slots: {} },
      i,
      child,
      field;
    if (!group) return null;
    for (i = 1; i <= group.numProperties; i += 1) {
      child = group.property(i);
      if (!child) return null;
      if (child.numKeys > 0) flagsOut.keyed = true;
    }
    for (i = 0; i < spec.slots.length; i += 1) {
      field = spec.slots[i][0];
      child = group.property(spec.slots[i][1]);
      if (!child) return null;
      flagsOut.slots[field] = {
        active: child.canSetExpression === true,
        expressionEnabled: !!child.expressionEnabled
      };
    }
    recomputeDashesExpression(flagsOut);
    return flagsOut;
  }
  function read(group, depth) {
    var nodes = [],
      i,
      item,
      node,
      contents;
    for (i = 1; i <= group.numProperties; i += 1) {
      count += 1;
      if (count > limits.vectorItems)
        fail("LIMIT_EXCEEDED", "The shape contents exceed the inspected vector bound.");
      item = group.property(i);
      node = { matchName: item.matchName, children: null, paint: null };
      if (item.matchName === shapes.fill)
        node.paint = {
          color: flags(item, shapes.fillColor),
          opacity: flags(item, shapes.fillOpacity)
        };
      if (item.matchName === shapes.stroke) {
        var strokeJoinProp = item.property(shapes.strokeLineJoin);
        node.paint = {
          color: flags(item, shapes.strokeColor),
          opacity: flags(item, shapes.strokeOpacity),
          width: flags(item, shapes.strokeWidth),
          lineCap: flags(item, shapes.strokeLineCap),
          lineJoin: flags(item, shapes.strokeLineJoin),
          miterLimit: flags(item, shapes.strokeMiterLimit),
          dashes: dashesFlags(item)
        };
        node.lineJoinValue =
          strokeJoinProp && typeof strokeJoinProp.value === "number" ? strokeJoinProp.value : null;
      }
      if (item.matchName === shapes.gradientFill || item.matchName === shapes.gradientStroke) {
        var isGStroke = item.matchName === shapes.gradientStroke,
          joinProp,
          typeProp = item.property(shapes.gradientType);
        node.paint = {
          type: flags(item, shapes.gradientType),
          start: flags(item, shapes.gradientStart),
          end: flags(item, shapes.gradientEnd),
          highlightLength: flags(item, shapes.gradientHighlightLength),
          highlightAngle: flags(item, shapes.gradientHighlightAngle),
          opacity: flags(item, isGStroke ? shapes.strokeOpacity : shapes.fillOpacity)
        };
        // D33: AE hides the highlight properties unless the type is radial.
        node.gradientTypeValue =
          typeProp && typeProp.numKeys === 0 && !typeProp.expressionEnabled ? typeProp.value : null;
        if (isGStroke) {
          node.paint.width = flags(item, shapes.strokeWidth);
          node.paint.lineCap = flags(item, shapes.strokeLineCap);
          node.paint.lineJoin = flags(item, shapes.strokeLineJoin);
          node.paint.miterLimit = flags(item, shapes.strokeMiterLimit);
          joinProp = item.property(shapes.strokeLineJoin);
          node.lineJoinValue =
            joinProp && typeof joinProp.value === "number" ? joinProp.value : null;
        }
      }
      if (item.matchName === shapes.rect)
        node.paint = {
          roundness: flags(item, shapes.rectRoundness),
          size: flags(item, shapes.rectSize),
          position: flags(item, shapes.rectPosition)
        };
      if (item.matchName === shapes.ellipse)
        node.paint = {
          size: flags(item, shapes.ellipseSize),
          position: flags(item, shapes.ellipsePosition)
        };
      if (item.matchName === shapes.polygon) {
        node.starType = nativeStarType(item);
        node.paint = {
          points: flags(item, shapes.polygonPoints),
          position: flags(item, shapes.polygonPosition),
          rotation: flags(item, shapes.polygonRotation),
          outerRadius: flags(item, shapes.polygonRadius),
          outerRoundness: flags(item, shapes.polygonRoundness)
        };
        if (node.starType === "star") {
          node.paint.innerRadius = flags(item, shapes.starInnerRadius);
          node.paint.innerRoundness = flags(item, shapes.starInnerRoundness);
        }
      }
      if (item.matchName === shapes.pathGroup) node.paint = { path: flags(item, shapes.pathValue) };
      if (item.matchName === shapes.trimPaths)
        node.paint = {
          start: flags(item, shapes.trimPathsStart),
          end: flags(item, shapes.trimPathsEnd),
          offset: flags(item, shapes.trimPathsOffset)
        };
      if (modifierType(item.matchName) !== null)
        node.modifier = modifierFlags(item, modifierType(item.matchName));
      if (item.matchName === shapes.group) {
        var tgSpec = contract.batch.shapeGroupTransform,
          tg = item.property(tgSpec.group),
          tgKey,
          tgProp;
        // A group always has its seven transform values; only their driven
        // state is modeled (all seven take expressions, AE 2026).
        node.transform = {};
        for (tgKey in tgSpec.fields)
          if (own(tgSpec.fields, tgKey)) {
            tgProp = tg ? tg.property(tgSpec.fields[tgKey]) : null;
            node.transform[tgKey] = {
              expressionEnabled: !!(tgProp && tgProp.expressionEnabled)
            };
          }
        contents = item.property(shapes.contents);
        if (!contents) fail("PROPERTY_NOT_FOUND", "A vector group has no contents.");
        if (depth >= limits.vectorDepth && contents.numProperties > 0)
          fail("LIMIT_EXCEEDED", "The shape contents exceed the inspected vector depth.");
        node.children = read(contents, depth + 1);
      }
      nodes[nodes.length] = node;
    }
    return nodes;
  }
  if (!(layer instanceof ShapeLayer))
    fail("UNSUPPORTED", "Fill and stroke edits require a shape layer.");
  return read(layer.property(shapes.root), 1);
}
function vectorGroupNodes(nodes, path) {
  var i, node;
  for (i = 0; i < path.length; i += 1) {
    node = nodes[path[i] - 1];
    if (!node || node.children === null)
      fail("PROPERTY_NOT_FOUND", "The vector group path does not exist.");
    nodes = node.children;
  }
  return nodes;
}
// Stage 17 item 7 (D29): the modifier type a native filter matchName stands for.
function modifierType(matchName) {
  var types = contract.batch.shapeModifiers.types,
    key;
  for (key in types) if (own(types, key) && types[key].matchName === matchName) return key;
  return null;
}
// One shaped property of a modifier: an optional group level, then the property.
function modifierProperty(item, path) {
  var owner = item,
    i;
  for (i = 0; i < path.length - 1; i += 1) {
    owner = item.property(path[i]);
    if (!owner) fail("UNSUPPORTED", "The " + path[i] + " modifier group is unavailable.");
  }
  var property = owner.property(path[path.length - 1]);
  if (!property)
    fail("UNSUPPORTED", "The " + path[path.length - 1] + " modifier property is unavailable.");
  return property;
}
// Ordered preflight state: every param's keyed/expression flags, plus the native
// value of an enum param (the miter limit rule reads the line join).
function modifierFlags(item, type) {
  var spec = contract.batch.shapeModifiers.types[type],
    params = {},
    key,
    property,
    flagsOut;
  for (key in spec.params)
    if (own(spec.params, key)) {
      property = modifierProperty(item, spec.params[key].prop);
      flagsOut = { keyed: property.numKeys > 0, expressionEnabled: !!property.expressionEnabled };
      if (spec.params[key].kind === "enum") {
        try {
          flagsOut.value = property.value;
        } catch (readError) {
          flagsOut.value = null;
        }
      }
      params[key] = flagsOut;
    }
  return { type: type, params: params };
}
// A freshly added modifier reports AE's defaults: unkeyed, and a Miter line join
// for Offset Paths (the only modifier whose params depend on another param).
function addedModifierFlags(type, params) {
  var spec = contract.batch.shapeModifiers.types[type],
    flagsOut = { type: type, params: {} },
    key,
    value;
  for (key in spec.params)
    if (own(spec.params, key)) {
      flagsOut.params[key] = { keyed: false, expressionEnabled: false };
      value = spec.params[key].default;
      if (spec.params[key].kind === "enum")
        flagsOut.params[key].value = own(params, key)
          ? spec.params[key].values[params[key]]
          : spec.params[key].values[value];
    }
  for (key in params)
    if (own(params, key) && params[key] instanceof Array && typeof params[key][0] === "object")
      flagsOut.params[key].keyed = true;
  return flagsOut;
}
// AE hides Miter Limit under a Round or Bevel line join, so a limit needs a
// resulting Miter join (the patch's own join, or the one already in place).
function modifierMiterProblem(params, currentJoin) {
  if (!own(params, "miterLimit")) return null;
  if (own(params, "lineJoin"))
    return params.lineJoin === "miter" ? null : "miterLimit needs lineJoin miter.";
  // An unreadable join proves nothing, so the patch has to name the join.
  if (currentJoin === null) return "miterLimit needs lineJoin miter.";
  return currentJoin === contract.batch.strokeLineJoins.miter
    ? null
    : "miterLimit needs a Miter line join.";
}
// A param's value against its contract spec (the host's last gate before AE).
function modifierParamProblem(param, value) {
  var i;
  if (value instanceof Array && typeof value[0] === "object") {
    if (param.keyable !== true) return "a static value is required.";
    for (i = 0; i < value.length; i += 1)
      if (
        !boundedNumber(value[i].value, param.min, param.max) ||
        (param.kind === "integer" && value[i].value !== Math.floor(value[i].value))
      )
        return (
          "key values must be " +
          (param.kind === "integer" ? "whole numbers " : "") +
          "within " +
          param.min +
          ".." +
          param.max +
          "."
        );
    return null;
  }
  if (param.kind === "enum")
    return typeof value === "string" && own(param.values, value)
      ? null
      : "one of " + modifierEnumNames(param.values) + " is required.";
  if (param.kind === "pair") {
    if (!(value instanceof Array) || value.length !== 2) return "a [x, y] point is required.";
    for (i = 0; i < 2; i += 1)
      if (!boundedNumber(value[i], param.min, param.max))
        return "a point within " + param.min + ".." + param.max + " is required.";
    return null;
  }
  if (!boundedNumber(value, param.min, param.max))
    return "a number within " + param.min + ".." + param.max + " is required.";
  if (param.kind === "integer" && value !== Math.floor(value)) return "a whole number is required.";
  return null;
}
function modifierEnumNames(values) {
  var names = [],
    key;
  for (key in values) if (own(values, key)) names[names.length] = key;
  return names.join(", ");
}
function hasKeyedSelector(selector) {
  return (
    selector !== null &&
    (selector.start instanceof Array ||
      selector.end instanceof Array ||
      selector.offset instanceof Array)
  );
}
function hasKeyedModifierParam(params) {
  var key;
  for (key in params)
    if (own(params, key) && params[key] instanceof Array && typeof params[key][0] === "object")
      return true;
  return false;
}
function preflightShapeModifier(nodes, op, comp) {
  var spec = contract.batch.shapeModifiers.types[op.type],
    params = op.params,
    group,
    node,
    key,
    flags,
    problem,
    i;
  if (op.op !== "removeShapeModifier" && !spec)
    fail("UNSUPPORTED", "Unsupported shape modifier type.");
  if (spec)
    for (key in params)
      if (own(params, key)) {
        if (!own(spec.params, key))
          fail("UNSUPPORTED", "Unknown " + op.type + " parameter " + key + ".");
        problem = modifierParamProblem(spec.params[key], params[key]);
        if (problem) fail("INVALID_VALUE", key + ": " + problem);
        if (params[key] instanceof Array && typeof params[key][0] === "object")
          for (i = 0; i < params[key].length; i += 1) frameTime(comp, params[key][i].frame);
      }
  if (op.op === "addShapeModifier") {
    if (!spec) fail("UNSUPPORTED", "Unsupported shape modifier type.");
    problem = modifierMiterProblem(params, contract.batch.strokeLineJoins.miter);
    if (problem) fail("INVALID_VALUE", problem);
    group = vectorGroupNodes(nodes, op.group);
    group[group.length] = {
      matchName: spec.matchName,
      children: null,
      paint: null,
      modifier: addedModifierFlags(op.type, params)
    };
    return;
  }
  group = vectorGroupNodes(nodes, op.vector.slice(0, op.vector.length - 1));
  node = group[op.vector[op.vector.length - 1] - 1];
  if (!node) fail("PROPERTY_NOT_FOUND", "The vector item does not exist.");
  if (!node.modifier) fail("INVALID_VALUE", "The addressed vector item is not a shape modifier.");
  if (op.op === "removeShapeModifier") {
    group.splice(op.vector[op.vector.length - 1] - 1, 1);
    return;
  }
  if (node.modifier.type !== op.type)
    fail("INVALID_VALUE", "The addressed vector item is not the named shape modifier.");
  for (key in params)
    if (own(params, key)) {
      flags = node.modifier.params[key];
      if (!flags) fail("PROPERTY_NOT_FOUND", "The " + key + " modifier param is unavailable.");
      if (flags.expressionEnabled)
        fail("UNSUPPORTED", "Expression-driven modifier params are not writable.");
      if (params[key] instanceof Array && typeof params[key][0] === "object") flags.keyed = true;
      else if (flags.keyed) fail("INVALID_VALUE", "Static modifier edits refuse keyed params.");
    }
  flags = node.modifier.params.lineJoin;
  problem = modifierMiterProblem(
    params,
    flags && typeof flags.value === "number" ? flags.value : null
  );
  if (problem) fail("INVALID_VALUE", problem);
  if (flags && own(params, "lineJoin")) flags.value = spec.params.lineJoin.values[params.lineJoin];
}
function preflightPaint(nodes, op, comp) {
  var shapes = contract.batch.shapes,
    kind = "fill",
    gradient = shapes.gradientFill,
    style = op.fill,
    group,
    node,
    key,
    paintKey,
    keyed,
    miterErr,
    i;
  if (op.op === "setStroke" || op.op === "addStroke") {
    kind = "stroke";
    gradient = shapes.gradientStroke;
    style = op.stroke;
  }
  if (op.op === "addFill" || op.op === "addStroke") {
    group = vectorGroupNodes(nodes, op.group);
    if (op.index > group.length + 1)
      fail("INVALID_VALUE", "The added item's index exceeds the group's item count.");
    if (kind === "stroke") {
      miterErr = modifierMiterProblem(style, contract.batch.strokeLineJoins.miter);
      if (miterErr) fail("INVALID_VALUE", miterErr);
    }
    // A fresh stroke's dash slots accept keys too: bound their frames (D20).
    keyed = kind === "stroke" ? dashSetKeys(style.dashes) : [];
    for (i = 0; i < keyed.length; i += 1) frameTime(comp, keyed[i].frame);
    group.splice(op.index - 1, 0, paintVectorNode(shapes[kind], style));
    return;
  }
  group = vectorGroupNodes(nodes, op.vector.slice(0, op.vector.length - 1));
  node = group[op.vector[op.vector.length - 1] - 1];
  if (!node) fail("PROPERTY_NOT_FOUND", "The vector item does not exist.");
  if (node.matchName === gradient)
    fail("UNSUPPORTED", "Gradient paint is not writable with " + op.op + "; use setGradient.");
  if (node.matchName !== shapes[kind])
    fail("INVALID_VALUE", "The addressed vector item is not a solid " + kind + ".");
  if (kind === "stroke" && own(style, "miterLimit")) {
    miterErr = modifierMiterProblem(style, own(node, "lineJoinValue") ? node.lineJoinValue : null);
    if (miterErr) fail("INVALID_VALUE", miterErr);
  }
  for (key in style)
    if (own(style, key)) {
      paintKey = key === "colorKeys" ? "color" : key;
      if (!node.paint[paintKey]) fail("PROPERTY_NOT_FOUND", "The paint property is unavailable.");
      if (node.paint[paintKey].expressionEnabled)
        fail("UNSUPPORTED", "Expression-driven paint properties are not writable.");
      if (key === "colorKeys") {
        for (i = 0; i < style.colorKeys.length; i += 1) frameTime(comp, style.colorKeys[i].frame);
        node.paint[paintKey].keyed = true;
      } else if (key === "dashes") {
        // A dash set replaces all seven slots, so keyed slots are rewritable:
        // their keys are removed before the write (D20). The aggregate check
        // above refused while any slot was driven, so none stays driven.
        keyed = dashSetKeys(style.dashes);
        for (i = 0; i < keyed.length; i += 1) frameTime(comp, keyed[i].frame);
        node.paint.dashes = dashesFromSet(style.dashes);
      } else if (node.paint[paintKey].keyed)
        fail("INVALID_VALUE", "Static paint edits refuse keyed paint properties.");
    }
  if (kind === "stroke" && own(style, "lineJoin"))
    node.lineJoinValue = contract.batch.strokeLineJoins[style.lineJoin];
}
function preflightRoundness(nodes, op) {
  var shapes = contract.batch.shapes,
    group = vectorGroupNodes(nodes, op.vector.slice(0, op.vector.length - 1)),
    node = group[op.vector[op.vector.length - 1] - 1];
  if (!node) fail("PROPERTY_NOT_FOUND", "The vector item does not exist.");
  if (node.matchName !== shapes.rect)
    fail("INVALID_VALUE", "The addressed vector item is not a rectangle.");
  if (!node.paint || !node.paint.roundness)
    fail("PROPERTY_NOT_FOUND", "The roundness property is unavailable.");
  if (node.paint.roundness.expressionEnabled)
    fail("UNSUPPORTED", "Expression-driven roundness is not writable.");
  if (node.paint.roundness.keyed)
    fail("INVALID_VALUE", "Static roundness edits refuse keyed roundness.");
}
function preflightTrim(nodes, op, comp) {
  var shapes = contract.batch.shapes,
    trimPatch = op["trim"],
    group,
    node,
    key,
    i;
  for (key in trimPatch)
    if (own(trimPatch, key) && trimPatch[key] instanceof Array)
      for (i = 0; i < trimPatch[key].length; i += 1) frameTime(comp, trimPatch[key][i].frame);
  if (op.op === "addTrimPaths") {
    group = vectorGroupNodes(nodes, op.group);
    if (op.index > group.length + 1)
      fail("INVALID_VALUE", "The added item's index exceeds the group's item count.");
    group.splice(op.index - 1, 0, trimVectorNode(trimPatch));
    return;
  }
  group = vectorGroupNodes(nodes, op.vector.slice(0, op.vector.length - 1));
  node = group[op.vector[op.vector.length - 1] - 1];
  if (!node) fail("PROPERTY_NOT_FOUND", "The vector item does not exist.");
  if (node.matchName !== shapes.trimPaths)
    fail("INVALID_VALUE", "The addressed vector item is not Trim Paths.");
  for (key in trimPatch)
    if (own(trimPatch, key)) {
      if (!node.paint || !node.paint[key])
        fail("PROPERTY_NOT_FOUND", "The trim property is unavailable.");
      if (node.paint[key].expressionEnabled)
        fail("UNSUPPORTED", "Expression-driven trim properties are not writable.");
      if (trimPatch[key] instanceof Array) node.paint[key].keyed = true;
      else if (node.paint[key].keyed)
        fail("INVALID_VALUE", "Static trim edits refuse keyed trim properties.");
    }
}
// In-place key retiming (Stage 4a probe contract). Value types AE scripting
// can read and write back exactly; everything else refuses before mutation.
function retimableValueType(type) {
  return (
    type === PropertyValueType.OneD ||
    type === PropertyValueType.TwoD ||
    type === PropertyValueType.TwoD_SPATIAL ||
    type === PropertyValueType.ThreeD ||
    type === PropertyValueType.ThreeD_SPATIAL ||
    type === PropertyValueType.COLOR ||
    type === PropertyValueType.SHAPE ||
    type === PropertyValueType.TEXT_DOCUMENT
  );
}
// Shape and color properties report isSpatial but refuse spatial key APIs.
function spatialValue(property) {
  return (
    property.isSpatial &&
    (property.propertyValueType === PropertyValueType.TwoD_SPATIAL ||
      property.propertyValueType === PropertyValueType.ThreeD_SPATIAL)
  );
}
function keyedProperties(group, list) {
  var i, property;
  for (i = 1; i <= group.numProperties; i += 1) {
    property = group.property(i);
    if (!property) continue;
    if (property.propertyType === PropertyType.PROPERTY) {
      if (property.matchName !== "ADBE Marker" && property.numKeys > 0)
        list[list.length] = property;
    } else if (property.numProperties > 0) keyedProperties(property, list);
  }
  return list;
}
function retimeMap(op, comp) {
  var frame = comp.frameDuration;
  if (op.op === "offsetKeys")
    return function (time) {
      return time + op.frames * frame;
    };
  return function (time) {
    return Math.round(op.anchorFrame + (time / frame - op.anchorFrame) * op.factor) * frame;
  };
}
function lowInfluence(eases) {
  var i;
  for (i = 0; i < eases.length; i += 1) if (eases[i].influence < 0.1) return true;
  return false;
}
// Native preflight: every keyed property must be rewritable exactly.
function retimeTargets(layer, op, comp) {
  var list,
    map = retimeMap(op, comp),
    total = 0,
    i,
    j,
    property,
    time,
    previous,
    roving,
    automatic;
  if (layer.stretch !== 100) fail("UNSUPPORTED", "Key retiming refuses time-stretched layers.");
  if (typeof KeyframeEase !== "function")
    fail("UNSUPPORTED", "Native temporal easing is unavailable.");
  list = keyedProperties(layer, []);
  if (list.length === 0) fail("INVALID_VALUE", "The layer has no keyframes to retime.");
  for (i = 0; i < list.length; i += 1) {
    property = list[i];
    if (!retimableValueType(property.propertyValueType))
      fail("UNSUPPORTED", "The layer has keys of a type AE scripting cannot rewrite exactly.");
    total += property.numKeys;
    if (total > contract.limits.inspectKeys)
      fail("LIMIT_EXCEEDED", "The layer has too many keys for safe retiming.");
    previous = null;
    for (j = 1; j <= property.numKeys; j += 1) {
      time = map(property.keyTime(j));
      if (!isFinite(time) || Math.abs(time) > contract.batch.timingSeconds)
        fail("INVALID_VALUE", "Retimed keys would leave native +/-10800-second bounds.");
      if (previous !== null && time <= previous + 0.0000001)
        fail("INVALID_VALUE", "Retiming would merge keys of one property onto one frame.");
      previous = time;
      if (property.propertyValueType === PropertyValueType.TEXT_DOCUMENT) continue;
      roving = spatialValue(property) && property.keyRoving(j);
      automatic = property.keyTemporalAutoBezier(j);
      if (
        !roving &&
        !automatic &&
        ((property.keyInInterpolationType(j) === KeyframeInterpolationType.BEZIER &&
          lowInfluence(property.keyInTemporalEase(j))) ||
          (property.keyOutInterpolationType(j) === KeyframeInterpolationType.BEZIER &&
            lowInfluence(property.keyOutTemporalEase(j))))
      )
        fail(
          "UNSUPPORTED",
          "A Bezier key side has influence below 0.1, which AE scripting cannot write back."
        );
    }
  }
  return list;
}
function retimeEase(eases, factor) {
  var copy = [],
    i;
  // Linear/hold sides can read 0; AE accepts 0.1-100 and reads them back unchanged.
  for (i = 0; i < eases.length; i += 1)
    copy[copy.length] = new KeyframeEase(
      eases[i].speed / factor,
      Math.max(eases[i].influence, 0.1)
    );
  return copy;
}
function retimeKeyState(property, index, spatial) {
  var text = property.propertyValueType === PropertyValueType.TEXT_DOCUMENT,
    state = {
      time: property.keyTime(index),
      value: property.keyValue(index),
      inType: property.keyInInterpolationType(index),
      outType: property.keyOutInterpolationType(index),
      text: text,
      selected: property.keySelected(index),
      label: null,
      roving: false
    };
  if (typeof property.keyLabel === "function") state.label = property.keyLabel(index);
  if (!text) {
    state.inEase = property.keyInTemporalEase(index);
    state.outEase = property.keyOutTemporalEase(index);
    state.continuous = property.keyTemporalContinuous(index);
    state.automatic = property.keyTemporalAutoBezier(index);
  }
  if (spatial) {
    state.inTangent = property.keyInSpatialTangent(index);
    state.outTangent = property.keyOutSpatialTangent(index);
    state.spatialContinuous = property.keySpatialContinuous(index);
    state.spatialAuto = property.keySpatialAutoBezier(index);
    state.roving = property.keyRoving(index);
  }
  return state;
}
function keyIndexAt(property, time) {
  var i;
  for (i = 1; i <= property.numKeys; i += 1)
    if (Math.abs(property.keyTime(i) - time) < 0.0000001) return i;
  fail("INVALID_VALUE", "A key changed during retiming.");
}
function retimeProperty(property, map, factor) {
  var spatial = spatialValue(property),
    // Hold-only properties (keyed checkbox controls, camera Depth of Field)
    // refuse Bezier and any ease write; their keys stay Hold.
    bezierValid = property.isInterpolationTypeValid(KeyframeInterpolationType.BEZIER),
    states = [],
    order = [],
    later = [],
    i,
    state,
    target;
  for (i = 1; i <= property.numKeys; i += 1)
    states[states.length] = retimeKeyState(property, i, spatial);
  // Frozen (non-roving) keys keep their times while neighbors move.
  for (i = 0; i < states.length; i += 1)
    if (states[i].roving) property.setRovingAtKey(i + 1, false);
  // Strictly increasing maps processed outward from fixed points never collide,
  // and the property never loses its last key (Time Remapping stays enabled).
  for (i = 0; i < states.length; i += 1) {
    target = map(states[i].time);
    if (target < states[i].time - 0.0000001) order[order.length] = i;
    else if (target > states[i].time + 0.0000001) later[later.length] = i;
  }
  for (i = later.length - 1; i >= 0; i -= 1) order[order.length] = later[i];
  for (i = 0; i < order.length; i += 1) {
    state = states[order[i]];
    property.setValueAtTime(map(state.time), state.value);
    property.removeKey(keyIndexAt(property, state.time));
  }
  for (i = 0; i < states.length; i += 1) {
    state = states[i];
    // Ease first: writing an ease converts linear/hold sides to Bezier, so the
    // types are written after it and every key keeps its own type. AE derives
    // the ease of temporal auto-Bezier and roving keys itself, and properties
    // that allow no Bezier refuse ease, continuity and auto-Bezier writes.
    if (!state.text && bezierValid && !state.automatic && !state.roving)
      property.setTemporalEaseAtKey(
        i + 1,
        retimeEase(state.inEase, factor),
        retimeEase(state.outEase, factor)
      );
    property.setInterpolationTypeAtKey(i + 1, state.inType, state.outType);
    if (!state.text && bezierValid) {
      property.setTemporalContinuousAtKey(i + 1, state.continuous);
      property.setTemporalAutoBezierAtKey(i + 1, state.automatic);
    }
    if (spatial) {
      property.setSpatialTangentsAtKey(
        i + 1,
        spatialTangentFor(property, i + 1, state.inTangent),
        spatialTangentFor(property, i + 1, state.outTangent)
      );
      property.setSpatialContinuousAtKey(i + 1, state.spatialContinuous);
      property.setSpatialAutoBezierAtKey(i + 1, state.spatialAuto);
    }
    if (state.label !== null) property.setLabelAtKey(i + 1, state.label);
    property.setSelectedAtKey(i + 1, state.selected);
  }
  for (i = 0; i < states.length; i += 1) if (states[i].roving) property.setRovingAtKey(i + 1, true);
}
function retimeLayerKeys(layer, op, comp) {
  var list = retimeTargets(layer, op, comp),
    map = retimeMap(op, comp),
    factor = 1,
    i;
  if (op.op === "scaleKeyTiming") factor = op.factor;
  for (i = 0; i < list.length; i += 1) retimeProperty(list[i], map, factor);
}
var SKIPPED_COPY_GROUPS = [
  "ADBE Effect Built In Params",
  "ADBE Effect Mask Parade",
  "ADBE Layer Styles",
  "ADBE Mask Parade",
  "ADBE Audio Group",
  "ADBE Material Options Group",
  "ADBE Plane Options Group",
  "ADBE Extrsn Options Group"
];
// ---- copyLayers (field report 2) ----
function sourceLayersField(value) {
  var seen = {},
    i;
  if (!(value instanceof Array) || value.length < 1) return false;
  if (value.length > contract.batch.copyLimits.maxTargets) return false;
  for (i = 0; i < value.length; i += 1) {
    if (!validCopyLayer(value[i]) || !own(value[i], "compId")) return false;
    if (own(seen, "$" + value[i].id)) return false;
    seen["$" + value[i].id] = true;
  }
  return true;
}
function copySourceLayer(target) {
  var comp = getComp(target.compId),
    layer;
  if (typeof project().layerByID !== "function")
    fail("UNSUPPORTED", "Native layer ID lookup is unavailable.");
  layer = project().layerByID(target.id);
  if (!layer || !layer.containingComp || layer.containingComp.id !== comp.id)
    fail("LAYER_NOT_FOUND", "Source layer is missing from comp " + comp.id + ".");
  return layer;
}
// AE refuses copyToComp on a parented layer while an undo group is open, so a
// parented source copies through a temporary unparented duplicate: the source
// itself is never written. copyToComp returns nothing and inserts above the
// selected layer, so the copy is found by its new id and moved to the top.
function copyLayerInto(source, comp) {
  var before = {},
    carrier = source,
    copy = null,
    i;
  for (i = 1; i <= comp.numLayers; i += 1) before["$" + comp.layer(i).id] = true;
  try {
    if (source.parent) {
      carrier = source.duplicate();
      carrier.locked = false;
      carrier.setParentWithJump(null);
    }
    carrier.copyToComp(comp);
  } finally {
    if (carrier !== source) {
      carrier.locked = false;
      carrier.remove();
    }
  }
  for (i = 1; i <= comp.numLayers && copy === null; i += 1)
    if (!own(before, "$" + comp.layer(i).id)) copy = comp.layer(i);
  if (copy === null) fail("HOST_EXCEPTION", "After Effects did not add the copied layer.");
  return copy;
}
// AE resets layer parameters on a copy (0 = none). Links to layers copied by the
// same operation are set again; the number of the others is returned.
function relinkLayerParams(from, to, sourceComp, copies) {
  var dropped = 0,
    i,
    a,
    b,
    value,
    linked;
  for (i = 1; i <= from.numProperties; i += 1) {
    a = from.property(i);
    b = to.property(i);
    if (!a || !b || a.matchName !== b.matchName) continue;
    if (a.propertyType !== PropertyType.PROPERTY) {
      dropped += relinkLayerParams(a, b, sourceComp, copies);
      continue;
    }
    if (a.propertyValueType !== PropertyValueType.LAYER_INDEX) continue;
    value = a.value;
    if (!integer(value, 1) || value > sourceComp.numLayers) continue;
    linked = "$" + sourceComp.layer(value).id;
    if (own(copies, linked)) b.setValue(copies[linked].index);
    else dropped += 1;
  }
  return dropped;
}
function copiedExpressionErrors(layer, comp) {
  var scan = scanLayerExpressions(layer, null),
    count = 0,
    i;
  for (i = 0; i < scan.length; i += 1) {
    try {
      scan[i].property.valueAtTime(Math.min(Math.max(layer.inPoint, 0), comp.duration), false);
    } catch (evaluationError) {
      // expressionError below carries the reason.
    }
    if (expressionErrorText(scan[i].property, null) !== "") count += 1;
  }
  return count;
}
function applyCopyLayers(op, comp, taskId, result) {
  var sources = [],
    layers = [],
    copies = {},
    report = [],
    names = {},
    sharedNames = [],
    lost = { parents: 0, mattes: 0, links: 0, expressions: 0 },
    rates = false,
    i,
    source,
    copy,
    entry,
    count;
  for (i = 1; i <= comp.numLayers; i += 1) names["$" + comp.layer(i).name] = true;
  for (i = op.layers.length - 1; i >= 0; i -= 1) {
    source = copySourceLayer(op.layers[i]);
    copy = copyLayerInto(source, comp);
    uniqueId(result.createdLayerIds, copy.id);
    uniqueId(result.changedLayerIds, copy.id);
    copy.locked = false;
    copy.moveToBeginning();
    if (copy.name !== source.name) copy.name = source.name;
    replaceOwnership(copy, taskId);
    if (own(names, "$" + source.name) && sharedNames.length < 10)
      sharedNames[sharedNames.length] = source.name;
    if (Math.abs(source.containingComp.frameRate - comp.frameRate) > 0.001) rates = true;
    sources[i] = source;
    layers[i] = copy;
    copies["$" + source.id] = copy;
  }
  for (i = 0; i < layers.length; i += 1) {
    source = sources[i];
    copy = layers[i];
    entry = { compId: source.containingComp.id, sourceId: source.id, layerId: copy.id };
    if (source.parent) {
      if (own(copies, "$" + source.parent.id))
        copy.setParentWithJump(copies["$" + source.parent.id]);
      else {
        entry.parentDropped = true;
        lost.parents += 1;
      }
    }
    if (!cameraOrLight(source)) {
      if (source.hasTrackMatte && source.trackMatteLayer) {
        if (own(copies, "$" + source.trackMatteLayer.id))
          copy.setTrackMatte(copies["$" + source.trackMatteLayer.id], source.trackMatteType);
        else {
          entry.matteDropped = true;
          lost.mattes += 1;
        }
      }
      if (effectParade(source)) {
        count = relinkLayerParams(
          effectParade(source),
          effectParade(copy),
          source.containingComp,
          copies
        );
        if (count > 0) entry.layerLinksDropped = count;
        lost.links += count;
      }
    }
    report[i] = entry;
  }
  // Linking a matte switches its video off; every copy ends like its source.
  for (i = 0; i < layers.length; i += 1) {
    count = copiedExpressionErrors(layers[i], comp);
    if (count > 0) report[i].expressionErrors = count;
    lost.expressions += count;
    layers[i].enabled = sources[i].enabled;
    layers[i].shy = sources[i].shy;
    layers[i].locked = sources[i].locked;
  }
  function warn(text) {
    result.warnings[result.warnings.length] = "copyLayers: " + text;
  }
  if (lost.parents > 0)
    warn(
      lost.parents +
        " copied layers lost their parent and keep their own values; copy the parent in the same operation to keep the link."
    );
  if (lost.mattes > 0)
    warn(lost.mattes + " copied layers lost their track matte; copy the matte layer with them.");
  if (lost.links > 0)
    warn(lost.links + " effect layer links are empty because their layer was not copied.");
  if (lost.expressions > 0)
    warn(
      lost.expressions + " copied expressions fail in the new comp; After Effects disabled them."
    );
  if (sharedNames.length > 0)
    warn(
      "the comp already had layers named " +
        sharedNames.join(", ") +
        "; expressions that look a layer up by that name now find the copy."
    );
  if (rates) warn("the comps have different frame rates; keys keep their time in seconds.");
  return report;
}
// ---- duplicateComp (plan 0.10 feature 3) ----
// The comp and, when nested, every comp inside it at any depth, each once.
function compsToDuplicate(root, nested) {
  var limits = contract.batch.duplicateComp,
    list = [root],
    seen = {},
    layers = 0,
    i,
    j,
    source;
  seen["$" + root.id] = true;
  for (i = 0; i < list.length; i += 1) {
    layers += list[i].numLayers;
    if (layers > limits.maxLayers)
      fail(
        "LIMIT_EXCEEDED",
        "duplicateComp copies at most " + limits.maxLayers + " layers; this comp holds more."
      );
    for (j = 1; nested && j <= list[i].numLayers; j += 1) {
      source = list[i].layer(j).source;
      if (!(source instanceof CompItem) || own(seen, "$" + source.id)) continue;
      if (list.length >= limits.maxComps)
        fail(
          "LIMIT_EXCEEDED",
          "duplicateComp copies at most " + limits.maxComps + " comps; this comp holds more."
        );
      seen["$" + source.id] = true;
      list[list.length] = source;
    }
  }
  return list;
}
// The text with comp("old") pointing at the copies; kept counts names that
// cannot be redirected safely (two comps share the old or the new name).
function redirectCompNames(text, names, tally) {
  var found = [],
    spans = [],
    i,
    to,
    quote;
  expressionCallNames(text, "comp", found, spans);
  for (i = found.length - 1; i >= 0; i -= 1) {
    if (!own(names, "$" + found[i])) continue;
    to = names["$" + found[i]];
    if (to === null) {
      tally.kept += 1;
      continue;
    }
    quote = spans[i].quote;
    to = to.replace(/\\/g, "\\\\");
    to = to.split(quote).join("\\" + quote);
    text = text.substr(0, spans[i].start) + to + text.substr(spans[i].end);
  }
  return text;
}
function expressionFails(property, layer, comp) {
  try {
    property.valueAtTime(Math.min(Math.max(layer.inPoint, 0), comp.duration), false);
  } catch (evaluationError) {
    // expressionError below carries the reason.
  }
  return expressionErrorText(property, null) !== "";
}
// False when the time budget ended before the whole layer was read.
function redirectLayerExpressions(group, layer, comp, names, tally, deadline, depth) {
  var i, child, text, next, enabled;
  if (depth > 12) return true;
  for (i = 1; i <= group.numProperties; i += 1) {
    if (new Date().getTime() > deadline) return false;
    try {
      child = group.property(i);
    } catch (readError) {
      continue;
    }
    if (!child) continue;
    if (child.propertyType !== PropertyType.PROPERTY) {
      if (
        child.numProperties > 0 &&
        !redirectLayerExpressions(child, layer, comp, names, tally, deadline, depth + 1)
      )
        return false;
      continue;
    }
    if (child.matchName === "ADBE Marker") continue;
    text = "";
    try {
      if (child.expressionEnabled || child.canSetExpression) text = String(child.expression);
    } catch (expressionReadError) {
      text = "";
    }
    if (text.indexOf("comp") < 0) continue;
    next = redirectCompNames(text, names, tally);
    if (next === text) continue;
    enabled = child.expressionEnabled;
    child.expression = next;
    if (!enabled) child.expressionEnabled = false;
    else if (expressionFails(child, layer, comp)) {
      // Back to the text that was there; it still reads the original comp.
      child.expression = text;
      tally.kept += 1;
      continue;
    }
    tally.updated += 1;
  }
  return true;
}
function compNameCounts() {
  var p = project(),
    counts = {},
    i,
    key;
  for (i = 1; i <= p.numItems; i += 1) {
    if (!(p.item(i) instanceof CompItem)) continue;
    key = "$" + p.item(i).name;
    counts[key] = own(counts, key) ? counts[key] + 1 : 1;
  }
  return counts;
}
// AE's own duplicate keeps layers, links, effects and settings, but its layers
// still use the original inner comps. Every inner comp is duplicated once and
// the copies' layers are pointed at the copies; the originals are never written.
function applyDuplicateComp(op, index, taskId, result, compRefs, itemIds, projectItemRefs) {
  var sources = compsToDuplicate(getComp(op.comp.id), op.nested),
    copies = {},
    list = [],
    names = {},
    counts,
    tally = { updated: 0, kept: 0 },
    unchecked = 0,
    relinked = 0,
    deadline,
    done,
    report = [],
    entry,
    i,
    j,
    copy,
    layer,
    name,
    locked,
    inner;
  for (i = 0; i < sources.length; i += 1) {
    copy = sources[i].duplicate();
    if (!(copy instanceof CompItem) || copy.id === sources[i].id)
      fail("HOST_EXCEPTION", "Native comp duplication did not return a new comp.");
    // Record the identity before any later write can fail.
    uniqueId(itemIds, copy.id);
    if (i === 0) {
      compRefs[op.ref] = copy.id;
      projectItemRefs["$" + op.ref] = copy;
      if (op.name !== null) copy.name = op.name;
    }
    replaceOwnership(copy, taskId);
    copies["$" + sources[i].id] = copy;
    list[i] = copy;
  }
  for (i = 0; op.nested && i < list.length; i += 1)
    for (j = 1; j <= list[i].numLayers; j += 1) {
      layer = list[i].layer(j);
      inner = layer.source;
      if (!(inner instanceof CompItem) || !own(copies, "$" + inner.id)) continue;
      name = layer.name;
      layer.replaceSource(copies["$" + inner.id], false);
      if (!layer.source || layer.source.id !== copies["$" + inner.id].id)
        fail("HOST_EXCEPTION", "After Effects did not link a copied layer to the copied comp.");
      // A layer without a name of its own takes the new comp's, which would
      // break layer("...") in expressions. AE refuses names on locked layers.
      if (layer.name !== name) {
        locked = layer.locked;
        if (locked) layer.locked = false;
        layer.name = name;
        if (locked) layer.locked = true;
      }
      relinked += 1;
    }
  counts = compNameCounts();
  for (i = 0; i < list.length; i += 1) {
    names["$" + sources[i].name] =
      counts["$" + sources[i].name] === 1 && counts["$" + list[i].name] === 1
        ? String(list[i].name)
        : null;
    report[i] = { sourceId: sources[i].id, compId: list[i].id, name: String(list[i].name) };
  }
  deadline = new Date().getTime() + contract.batch.renameGuard.scanBudgetMs;
  for (i = 0; i < list.length; i += 1) {
    done = true;
    for (j = 1; done && j <= list[i].numLayers; j += 1)
      done = redirectLayerExpressions(
        list[i].layer(j),
        list[i].layer(j),
        list[i],
        names,
        tally,
        deadline,
        0
      );
    if (!done) unchecked += 1;
  }
  entry = { operationIndex: index, comps: report, relinkedLayers: relinked };
  if (tally.updated > 0) entry.expressionsUpdated = tally.updated;
  if (tally.kept > 0) {
    entry.expressionsOnOriginal = tally.kept;
    result.warnings[result.warnings.length] =
      "duplicateComp: " +
      tally.kept +
      " expression links in the copies still read an original comp, because two comps share a name or the changed expression failed.";
  }
  if (unchecked > 0) {
    entry.uncheckedComps = unchecked;
    result.warnings[result.warnings.length] =
      "duplicateComp: the expressions of " +
      unchecked +
      ' copied comps were not all checked in time; a comp("name") in them may still read the original.';
  }
  return entry;
}
function captureCompSelection(comp, compSelections) {
  var key = "$" + comp.id,
    ids = [],
    i;
  if (own(compSelections, key)) return;
  for (i = 0; i < comp.selectedLayers.length; i += 1) ids[ids.length] = comp.selectedLayers[i].id;
  compSelections[key] = { comp: comp, ids: ids };
}
function resolveCopySource(from, defaultComp, targetsMap, originsMap, deletedMap, compSelections) {
  var srcComp = defaultComp,
    ident,
    layer = null;
  if (typeof project().layerByID !== "function")
    fail("UNSUPPORTED", "Native layer ID lookup is unavailable.");
  if (own(from, "compId")) srcComp = getComp(from.compId);
  if (!srcComp) fail("COMP_NOT_FOUND", "Source composition is unavailable.");
  captureCompSelection(srcComp, compSelections);
  if (own(from, "ref")) {
    var fromOrigin = false;
    ident = targetIdentity(from);
    if (own(deletedMap, ident))
      fail("LAYER_NOT_FOUND", "Source layer was deleted or precomposed earlier in this batch.");
    if (!own(targetsMap, ident)) fail("LAYER_NOT_FOUND", "Unknown source layer reference.");
    layer = targetsMap[ident];
    if (!layer && originsMap && own(originsMap, ident)) {
      layer = originsMap[ident];
      fromOrigin = true;
    }
    return { comp: srcComp, layer: layer, refIdentity: ident, fromOrigin: fromOrigin };
  }
  if (defaultComp && srcComp.id === defaultComp.id && own(deletedMap, "$id:" + from.id))
    fail("LAYER_NOT_FOUND", "Source layer was deleted or precomposed earlier in this batch.");
  layer = project().layerByID(from.id);
  if (!layer || !layer.containingComp || layer.containingComp.id !== srcComp.id)
    fail("LAYER_NOT_FOUND", "Source layer is missing from comp " + srcComp.id + ".");
  if (cameraOrLight(layer)) fail("UNSUPPORTED", "Copy operations refuse cameras and lights.");
  return { comp: srcComp, layer: layer, refIdentity: null, fromOrigin: false };
}
function resolveCopyTargets(
  to,
  srcInfo,
  defaultComp,
  targetsMap,
  deletedMap,
  compSelections,
  lockedMap
) {
  var resolved = [],
    srcId = srcInfo.layer && !srcInfo.fromOrigin ? srcInfo.layer.id : 0,
    hasWildcard,
    i,
    j,
    item,
    dstComp,
    dstLayer,
    ident,
    matches,
    candidate,
    candLocked;
  if (to instanceof Array) {
    for (i = 0; i < to.length; i += 1) {
      item = to[i];
      dstComp = defaultComp;
      if (own(item, "compId")) dstComp = getComp(item.compId);
      if (!dstComp) fail("COMP_NOT_FOUND", "Target composition is unavailable.");
      captureCompSelection(dstComp, compSelections);
      if (own(item, "ref")) {
        ident = targetIdentity(item);
        if (own(deletedMap, ident))
          fail("LAYER_NOT_FOUND", "Target layer was deleted or precomposed earlier in this batch.");
        if (!own(targetsMap, ident)) fail("LAYER_NOT_FOUND", "Unknown target layer reference.");
        if (lockedMap && own(lockedMap, ident) && lockedMap[ident])
          fail("LAYER_LOCKED", "The target layer is locked.");
        dstLayer = targetsMap[ident];
        if (
          (srcInfo.refIdentity && srcInfo.refIdentity === ident) ||
          (srcId && dstLayer && dstLayer.id === srcId)
        )
          fail("INVALID_VALUE", "Target layer cannot be the source layer itself.");
        resolved[resolved.length] = { comp: dstComp, layer: dstLayer, refIdentity: ident };
      } else {
        ident = "$id:" + item.id;
        if (defaultComp && dstComp.id === defaultComp.id && own(deletedMap, ident))
          fail("LAYER_NOT_FOUND", "Target layer was deleted or precomposed earlier in this batch.");
        dstLayer = targetLayer(
          dstComp,
          { id: item.id },
          false,
          !!(lockedMap && defaultComp && dstComp.id === defaultComp.id && own(lockedMap, ident))
        );
        if (lockedMap && defaultComp && dstComp.id === defaultComp.id && own(lockedMap, ident)) {
          if (lockedMap[ident]) fail("LAYER_LOCKED", "The target layer is locked.");
        }
        if (srcId && dstLayer.id === srcId)
          fail("INVALID_VALUE", "Target layer cannot be the source layer itself.");
        targetsMap["$id:" + dstLayer.id] = dstLayer;
        resolved[resolved.length] = { comp: dstComp, layer: dstLayer, refIdentity: null };
      }
    }
    return resolved;
  }
  hasWildcard = to.match.indexOf("*") !== -1;
  for (i = 0; i < to.comps.length; i += 1) {
    dstComp = getComp(to.comps[i]);
    captureCompSelection(dstComp, compSelections);
    matches = [];
    for (j = 1; j <= dstComp.numLayers; j += 1) {
      candidate = dstComp.layer(j);
      if (srcId && candidate.id === srcId) continue;
      if (defaultComp && dstComp.id === defaultComp.id && own(deletedMap, "$id:" + candidate.id))
        continue;
      if (wildcardMatches(to.match, candidate.name)) matches[matches.length] = candidate;
    }
    if (matches.length === 0)
      fail(
        "INVALID_VALUE",
        'Pattern "' +
          to.match +
          '" matched 0 layers in comp "' +
          dstComp.name +
          '" (' +
          dstComp.id +
          ")."
      );
    if (matches.length > 1 && !hasWildcard)
      fail(
        "INVALID_VALUE",
        'Pattern "' +
          to.match +
          '" matched ' +
          matches.length +
          ' layers in comp "' +
          dstComp.name +
          '" (' +
          dstComp.id +
          "); a * wildcard is required for multiple matches."
      );
    for (j = 0; j < matches.length; j += 1) {
      candidate = matches[j];
      candLocked = !!candidate.locked;
      if (
        lockedMap &&
        defaultComp &&
        dstComp.id === defaultComp.id &&
        own(lockedMap, "$id:" + candidate.id)
      )
        candLocked = !!lockedMap["$id:" + candidate.id];
      if (candLocked)
        fail("LAYER_LOCKED", 'Matched target layer "' + candidate.name + '" is locked.');
      if (cameraOrLight(candidate))
        fail("UNSUPPORTED", "Copy operations refuse cameras and lights.");
      if (defaultComp && dstComp.id === defaultComp.id)
        targetsMap["$id:" + candidate.id] = candidate;
      resolved[resolved.length] = { comp: dstComp, layer: candidate, refIdentity: null };
      if (resolved.length > contract.batch.copyLimits.maxTargets)
        fail(
          "LIMIT_EXCEEDED",
          "Pattern matched more than " + contract.batch.copyLimits.maxTargets + " target layers."
        );
    }
  }
  return resolved;
}
// Identity segment for a child reached from its parent: the matchName plus its
// 1-based position among the siblings when the parent enumerates them, so
// same-named siblings (every shape group is "ADBE Vector Group", two effects
// can share one matchName) stay distinct; the plain matchName when the parent
// cannot enumerate its children. resolvePropertyNode and the copy walk use the
// same rule, so one property keeps one identity across request paths.
function childIdentityName(parent, child, nameSeg) {
  var k, c, name;
  name = child && child.matchName ? child.matchName : nameSeg;
  if (parent && typeof parent.property === "function" && typeof parent.numProperties === "number") {
    for (k = 1; k <= parent.numProperties; k += 1) {
      c = parent.property(k);
      if (
        c &&
        (c === child ||
          (child && child.matchName && c.matchName === child.matchName) ||
          c.matchName === nameSeg)
      )
        return name + "#" + k;
    }
  }
  return name;
}
function resolvePropertyNode(root, pathString, identityOut) {
  var parts = pathString.split("/"),
    current = root,
    identity = "",
    i,
    k,
    seg,
    idx,
    found,
    count,
    foundIndex,
    child;
  for (i = 0; i < parts.length; i += 1) {
    if (!current || typeof current.property !== "function")
      fail("PROPERTY_NOT_FOUND", 'Property path "' + pathString + '" does not exist.');
    seg = parts[i];
    if (/^[1-9][0-9]*$/.test(seg)) {
      idx = parseInt(seg, 10);
      if (typeof current.numProperties === "number" && (idx < 1 || idx > current.numProperties))
        fail("PROPERTY_NOT_FOUND", 'Property path "' + pathString + '" does not exist.');
      child = current.property(idx);
      if (!child) fail("PROPERTY_NOT_FOUND", 'Property path "' + pathString + '" does not exist.');
      current = child;
      identity += "/" + (child.matchName || seg) + "#" + idx;
    } else if (
      i > 0 &&
      typeof PropertyType !== "undefined" &&
      current.propertyType === PropertyType.INDEXED_GROUP &&
      typeof current.numProperties === "number"
    ) {
      found = null;
      count = 0;
      foundIndex = 0;
      for (k = 1; k <= current.numProperties; k += 1) {
        child = current.property(k);
        if (child && child.matchName === seg) {
          found = child;
          count += 1;
          foundIndex = k;
        }
      }
      if (count === 0)
        fail("PROPERTY_NOT_FOUND", 'Property path "' + pathString + '" does not exist.');
      if (count > 1)
        fail(
          "INVALID_VALUE",
          'Ambiguous matchName "' + seg + '" in "' + pathString + '"; use a 1-based index.'
        );
      current = found;
      identity += "/" + seg + "#" + foundIndex;
    } else {
      found = current.property(seg);
      if (
        found &&
        found.matchName &&
        found.matchName !== seg &&
        found.matchName.indexOf("Stub ") !== 0
      )
        found = null;
      if (!found && typeof current.numProperties === "number") {
        for (k = 1; k <= current.numProperties; k += 1) {
          child = current.property(k);
          if (child && child.matchName === seg) {
            found = child;
            break;
          }
        }
      }
      if (!found) fail("PROPERTY_NOT_FOUND", 'Property path "' + pathString + '" does not exist.');
      identity += "/" + childIdentityName(current, found, seg);
      current = found;
    }
  }
  if (identityOut) identityOut.value = identity.substr(1);
  return current;
}
function stubShapePropertyNames(matchName) {
  var s = contract.batch.shapes;
  if (matchName === s.rect) return [s.rectSize, s.rectRoundness, s.rectPosition];
  if (matchName === s.ellipse) return [s.ellipseSize, s.ellipsePosition];
  if (matchName === s.fill) return [s.fillColor, s.fillOpacity];
  if (matchName === s.stroke)
    return [
      s.strokeColor,
      s.strokeOpacity,
      s.strokeWidth,
      s.strokeLineCap,
      s.strokeLineJoin,
      s.strokeMiterLimit
    ];
  if (matchName === s.trimPaths) return [s.trimPathsStart, s.trimPathsEnd, s.trimPathsOffset];
  if (matchName === s.pathGroup) return [s.pathValue];
  if (matchName === s.polygon)
    return [
      s.polygonType,
      s.polygonPoints,
      s.polygonRadius,
      s.polygonPosition,
      s.polygonRotation,
      s.polygonRoundness
    ];
  return [];
}
function collectCopyPairs(srcLayer, dstLayer, pathString, out) {
  var srcTf,
    dstTf,
    srcPos,
    dstPos,
    srcSep,
    dstSep,
    tfNames,
    tfIdentity,
    i,
    sNode,
    dNode,
    threeDSpec,
    parts,
    idOut;
  parts = pathString.split("/");
  threeDSpec = writeSpec(parts);
  if (!!srcLayer.threeDLayer !== !!dstLayer.threeDLayer) {
    if (
      pathString === "ADBE Transform Group" ||
      (threeDSpec && (own(threeDSpec, "threeDDimensions") || threeDOnly(parts)))
    )
      fail(
        "UNSUPPORTED",
        "Copying these transforms between a 2D and a 3D layer would lose or reset Z."
      );
  } else if (threeDSpec) requireThreeDPath(parts, !!srcLayer.threeDLayer);
  if (pathString === "ADBE Transform Group") {
    srcTf = srcLayer.property("ADBE Transform Group");
    dstTf = dstLayer.property("ADBE Transform Group");
    if (!srcTf || !dstTf) fail("PROPERTY_NOT_FOUND", "Transform group is unavailable.");
    srcPos = srcTf.property("ADBE Position");
    dstPos = dstTf.property("ADBE Position");
    srcSep = !!(srcPos && srcPos.isSeparationLeader && srcPos.dimensionsSeparated);
    dstSep = !!(dstPos && dstPos.isSeparationLeader && dstPos.dimensionsSeparated);
    if (srcSep !== dstSep)
      fail("UNSUPPORTED", "Position separated-dimensions state differs between source and target.");
    if (srcSep)
      tfNames = [
        "ADBE Anchor Point",
        "ADBE Position_0",
        "ADBE Position_1",
        "ADBE Scale",
        "ADBE Rotate Z",
        "ADBE Opacity"
      ];
    else
      tfNames = [
        "ADBE Anchor Point",
        "ADBE Position",
        "ADBE Scale",
        "ADBE Rotate Z",
        "ADBE Opacity"
      ];
    if (srcLayer.threeDLayer) {
      tfNames = tfNames.concat(["ADBE Rotate X", "ADBE Rotate Y", "ADBE Orientation"]);
      if (srcSep) tfNames[tfNames.length] = "ADBE Position_2";
    }
    tfIdentity = childIdentityName(srcLayer, srcTf, "ADBE Transform Group");
    for (i = 0; i < tfNames.length; i += 1) {
      sNode = srcTf.property(tfNames[i]);
      dNode = dstTf.property(tfNames[i]);
      if (!sNode || !dNode)
        fail("PROPERTY_NOT_FOUND", "Transform property is unavailable: " + tfNames[i]);
      out[out.length] = {
        src: sNode,
        dst: dNode,
        path: "ADBE Transform Group/" + tfNames[i],
        identity: tfIdentity + "/" + childIdentityName(srcTf, sNode, tfNames[i]),
        explicit: false
      };
    }
    return;
  }
  idOut = {};
  sNode = resolvePropertyNode(srcLayer, pathString, idOut);
  dNode = resolvePropertyNode(dstLayer, pathString);
  function walk(sGroup, dGroup, curPath, curIdentity, isExplicit) {
    var k, sChild, dChild, names;
    if (sGroup.propertyType === PropertyType.PROPERTY) {
      if (dGroup.propertyType !== PropertyType.PROPERTY)
        fail("PROPERTY_NOT_FOUND", 'Target property kind mismatch at "' + curPath + '".');
      out[out.length] = {
        src: sGroup,
        dst: dGroup,
        path: curPath,
        identity: curIdentity,
        explicit: isExplicit
      };
      return;
    }
    if (dGroup.propertyType === PropertyType.PROPERTY)
      fail("PROPERTY_NOT_FOUND", 'Target property kind mismatch at "' + curPath + '".');
    if (sGroup.matchName && dGroup.matchName && sGroup.matchName !== dGroup.matchName)
      fail("PROPERTY_NOT_FOUND", 'Target layer lacks matching structure at "' + curPath + '".');
    if (sGroup.matchName && listed(SKIPPED_COPY_GROUPS, sGroup.matchName)) return;
    if (typeof sGroup.numProperties === "number") {
      if (typeof dGroup.numProperties !== "number" || sGroup.numProperties !== dGroup.numProperties)
        fail("PROPERTY_NOT_FOUND", 'Target layer lacks matching structure at "' + curPath + '".');
      for (k = 1; k <= sGroup.numProperties; k += 1) {
        sChild = sGroup.property(k);
        dChild = dGroup.property(k);
        if (!sChild || !dChild || sChild.matchName !== dChild.matchName)
          fail("PROPERTY_NOT_FOUND", 'Target layer lacks matching structure at "' + curPath + '".');
        walk(
          sChild,
          dChild,
          curPath + "/" + sChild.matchName,
          curIdentity + "/" + sChild.matchName + "#" + k,
          false
        );
      }
      return;
    }
    // Stub shape groups in unit tests expose named properties without numProperties.
    if (sGroup.matchName === contract.batch.shapes.group) {
      sChild = sGroup.property(contract.batch.shapes.contents);
      dChild = dGroup.property(contract.batch.shapes.contents);
      if (!sChild || !dChild)
        fail("PROPERTY_NOT_FOUND", 'Target vector group lacks contents at "' + curPath + '".');
      walk(
        sChild,
        dChild,
        curPath + "/" + contract.batch.shapes.contents,
        curIdentity + "/" + contract.batch.shapes.contents,
        false
      );
      return;
    }
    names = stubShapePropertyNames(sGroup.matchName);
    for (k = 0; k < names.length; k += 1) {
      sChild = sGroup.property(names[k]);
      dChild = dGroup.property(names[k]);
      if (sChild && dChild)
        walk(
          sChild,
          dChild,
          curPath + "/" + names[k],
          curIdentity + "/" + (sChild.matchName || names[k]),
          false
        );
    }
  }
  walk(sNode, dNode, pathString, idOut.value, true);
}
function convertTimingValue(seconds, dstComp, label) {
  var rawFrame = seconds / dstComp.frameDuration,
    rounded = Math.round(rawFrame),
    converted;
  if (Math.abs(rawFrame - rounded) > contract.batch.copyLimits.frameTolerance)
    fail(
      "INVALID_VALUE",
      "Source " +
        label +
        " does not align to a whole frame in comp " +
        dstComp.id +
        " (" +
        dstComp.frameRate +
        " fps)."
    );
  converted = rounded * dstComp.frameDuration;
  if (!boundedNumber(converted, -contract.batch.timingSeconds, contract.batch.timingSeconds))
    fail("INVALID_VALUE", "Copied timing exceeds native +/-10800-second bounds.");
  return converted;
}
function computeTargetTiming(srcLayer, dstComp) {
  var newStart = convertTimingValue(srcLayer.startTime, dstComp, "startTime"),
    newIn = convertTimingValue(srcLayer.inPoint, dstComp, "inPoint"),
    newOut = convertTimingValue(srcLayer.outPoint, dstComp, "outPoint");
  if (newIn >= newOut)
    fail("UNSUPPORTED", "Copying reversed or empty layer timing intervals is unsupported.");
  return { startTime: newStart, inPoint: newIn, outPoint: newOut };
}
function mapCopiedKeyTime(srcTime, srcStart, dstStart, dstComp, isRoving) {
  var rawTime = dstStart + (srcTime - srcStart),
    rawFrame = rawTime / dstComp.frameDuration,
    rounded = Math.round(rawFrame),
    mapped;
  if (!isRoving && Math.abs(rawFrame - rounded) > contract.batch.copyLimits.frameTolerance)
    fail(
      "INVALID_VALUE",
      "Key at source time " +
        Math.round(srcTime * 1000) / 1000 +
        "s lands at frame " +
        Math.round(rawFrame * 1000) / 1000 +
        " in comp " +
        dstComp.id +
        " (more than 0.01 frame between frames)."
    );
  mapped = isRoving ? rawTime : rounded * dstComp.frameDuration;
  if (!boundedNumber(mapped, -contract.batch.timingSeconds, contract.batch.timingSeconds))
    fail("INVALID_VALUE", "Copied key time exceeds native +/-10800-second bounds.");
  return mapped;
}
function cloneNativeValue(val) {
  if (val instanceof Array) return val.slice(0);
  return val;
}
function sameCopyValue(a, b) {
  var i;
  if (a instanceof Array) {
    if (!(b instanceof Array) || a.length !== b.length) return false;
    for (i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
    return true;
  }
  return (typeof a === "number" || typeof a === "boolean") && a === b;
}
function readStaticPropValue(prop) {
  if (prop.expressionEnabled && typeof prop.valueAtTime === "function")
    return cloneNativeValue(prop.valueAtTime(0, true));
  return cloneNativeValue(prop.value);
}
function snapshotKeyedProp(srcProp) {
  var spatial = spatialValue(srcProp),
    isText = srcProp.propertyValueType === PropertyValueType.TEXT_DOCUMENT,
    keys = [],
    k,
    roving,
    autoBez,
    inType,
    outType,
    inEase = null,
    outEase = null,
    entry;
  for (k = 1; k <= srcProp.numKeys; k += 1) {
    roving = spatial && !!srcProp.keyRoving(k);
    inType = srcProp.keyInInterpolationType(k);
    outType = srcProp.keyOutInterpolationType(k);
    autoBez = false;
    if (!isText) {
      autoBez = !!srcProp.keyTemporalAutoBezier(k);
      inEase = easeData(srcProp.keyInTemporalEase(k));
      outEase = easeData(srcProp.keyOutTemporalEase(k));
      if (
        !roving &&
        !autoBez &&
        ((inType === KeyframeInterpolationType.BEZIER && lowInfluence(inEase)) ||
          (outType === KeyframeInterpolationType.BEZIER && lowInfluence(outEase)))
      )
        fail(
          "UNSUPPORTED",
          "A Bezier key side has influence below 0.1, which AE scripting cannot write back."
        );
    }
    entry = {
      srcTime: srcProp.keyTime(k),
      value: cloneNativeValue(srcProp.keyValue(k)),
      inType: inType,
      outType: outType,
      isText: isText,
      inEase: inEase,
      outEase: outEase,
      continuous: isText ? false : !!srcProp.keyTemporalContinuous(k),
      automatic: autoBez,
      spatial: spatial,
      roving: roving,
      inTangent: spatial ? srcProp.keyInSpatialTangent(k).slice(0) : null,
      outTangent: spatial ? srcProp.keyOutSpatialTangent(k).slice(0) : null,
      spatialContinuous: spatial ? !!srcProp.keySpatialContinuous(k) : false,
      spatialAuto: spatial ? !!srcProp.keySpatialAutoBezier(k) : false
    };
    keys[keys.length] = entry;
  }
  return keys;
}
function writeCopiedKeys(dstProp, keySnapshots, targetTimes) {
  var spatial = spatialValue(dstProp),
    k,
    idx,
    snap;
  for (k = dstProp.numKeys; k >= 1; k -= 1) dstProp.removeKey(k);
  for (k = 0; k < keySnapshots.length; k += 1)
    dstProp.setValueAtTime(targetTimes[k], cloneNativeValue(keySnapshots[k].value));
  for (k = 0; k < keySnapshots.length; k += 1) {
    idx = k + 1;
    snap = keySnapshots[k];
    if (!snap.isText) {
      if (
        !snap.automatic &&
        !snap.roving &&
        (snap.inType === KeyframeInterpolationType.BEZIER ||
          snap.outType === KeyframeInterpolationType.BEZIER)
      ) {
        dstProp.setInterpolationTypeAtKey(
          idx,
          KeyframeInterpolationType.BEZIER,
          KeyframeInterpolationType.BEZIER
        );
        dstProp.setTemporalAutoBezierAtKey(idx, false);
        dstProp.setTemporalContinuousAtKey(idx, false);
        dstProp.setTemporalEaseAtKey(idx, retimeEase(snap.inEase, 1), retimeEase(snap.outEase, 1));
      }
      dstProp.setInterpolationTypeAtKey(idx, snap.inType, snap.outType);
      dstProp.setTemporalContinuousAtKey(idx, snap.continuous);
      dstProp.setTemporalAutoBezierAtKey(idx, snap.automatic);
    }
    if (spatial) {
      dstProp.setSpatialTangentsAtKey(
        idx,
        spatialTangentFor(dstProp, idx, snap.inTangent),
        spatialTangentFor(dstProp, idx, snap.outTangent)
      );
      dstProp.setSpatialContinuousAtKey(idx, snap.spatialContinuous);
      dstProp.setSpatialAutoBezierAtKey(idx, snap.spatialAuto);
    }
  }
  if (spatial) {
    for (k = 0; k < keySnapshots.length; k += 1)
      if (keySnapshots[k].roving) dstProp.setRovingAtKey(k + 1, true);
  }
}
function checkAndPrepareCopyPair(pair, srcStart, dstStart, dstComp, dstLayerKey, keyBudgets) {
  var srcProp = pair.src,
    dstProp = pair.dst,
    sVal,
    dVal,
    canRead = true,
    snapshots,
    times,
    k,
    prevTime,
    mapped,
    budgetKey,
    totalKeys;
  if (!pair.explicit) {
    if (srcProp.matchName === "ADBE Marker") return null;
    if (srcProp.isSeparationLeader && srcProp.dimensionsSeparated) return null;
    if (!retimableValueType(srcProp.propertyValueType)) {
      if (srcProp.numKeys > 0)
        fail("UNSUPPORTED", 'Property "' + pair.path + '" has keys of an unsupported type.');
      return null;
    }
    if (srcProp.numKeys === 0) {
      if (srcProp.enabled === false || dstProp.enabled === false) return null;
      if (typeof dstProp.setValue !== "function") return null;
      try {
        sVal = readStaticPropValue(srcProp);
        dVal = dstProp.value;
      } catch (readErr) {
        canRead = false;
      }
      if (!canRead) return null;
    }
  } else {
    if (!retimableValueType(srcProp.propertyValueType))
      fail("UNSUPPORTED", 'Property "' + pair.path + '" has an unsupported value type.');
    if (srcProp.isSeparationLeader && srcProp.dimensionsSeparated)
      fail("UNSUPPORTED", "Separated Position must be addressed via Transform Group or X/Y.");
    if (typeof dstProp.setValue !== "function" || dstProp.enabled === false)
      fail("UNSUPPORTED", 'Target property "' + pair.path + '" is not writable.');
  }
  if (dstProp.expressionEnabled)
    fail("UNSUPPORTED", 'Expression-driven target property "' + pair.path + '" is not writable.');
  if (dstProp.isSeparationLeader && dstProp.dimensionsSeparated)
    fail("UNSUPPORTED", 'Target property "' + pair.path + '" has separated dimensions.');
  if (srcProp.propertyValueType !== dstProp.propertyValueType)
    fail("INVALID_VALUE", 'Property value type mismatch at "' + pair.path + '".');
  sVal = srcProp.numKeys > 0 ? srcProp.keyValue(1) : readStaticPropValue(srcProp);
  dVal = dstProp.numKeys > 0 ? dstProp.keyValue(1) : dstProp.value;
  if (
    sVal instanceof Array !== dVal instanceof Array ||
    (sVal instanceof Array && sVal.length !== dVal.length)
  )
    fail("INVALID_VALUE", 'Value dimensions differ at "' + pair.path + '".');
  // An unkeyed target that already holds the value needs no write. This also
  // keeps group copies off UI-hidden properties (3D materials, unused
  // options), which AE refuses to set (native-verified AE 26.5).
  if (srcProp.numKeys === 0 && dstProp.numKeys === 0 && sameCopyValue(sVal, dVal)) return null;
  if (srcProp.numKeys === 0)
    return { pair: pair, keyed: false, staticValue: sVal, keys: null, times: null };
  if (!dstProp.canVaryOverTime)
    fail("PROPERTY_NOT_ANIMATABLE", 'Target property "' + pair.path + '" cannot be animated.');
  if (typeof KeyframeEase !== "function")
    fail("UNSUPPORTED", "Native temporal easing is unavailable.");
  // Siblings share a plain matchName path, so the per-property key budget
  // keys on the identity (matchName#position per segment), not the path.
  budgetKey = dstLayerKey + "|" + pair.identity;
  totalKeys = (keyBudgets[budgetKey] || 0) + srcProp.numKeys;
  if (totalKeys > contract.batch.limits.keys)
    fail("LIMIT_EXCEEDED", "Too many keys for one property in this batch.");
  keyBudgets[budgetKey] = totalKeys;
  snapshots = snapshotKeyedProp(srcProp);
  times = [];
  prevTime = null;
  for (k = 0; k < snapshots.length; k += 1) {
    mapped = mapCopiedKeyTime(
      snapshots[k].srcTime,
      srcStart,
      dstStart,
      dstComp,
      snapshots[k].roving
    );
    if (prevTime !== null && mapped <= prevTime + 0.0000001)
      fail("INVALID_VALUE", "Copied keys would collide on one frame in comp " + dstComp.id + ".");
    prevTime = mapped;
    times[times.length] = mapped;
  }
  return { pair: pair, keyed: true, staticValue: null, keys: snapshots, times: times };
}
function hasCopiedProp(copiedProps, layerKey, propPath) {
  var prefix = layerKey + "/",
    key,
    rec;
  if (!copiedProps) return false;
  if (own(copiedProps, prefix + propPath)) return true;
  for (key in copiedProps) {
    if (!own(copiedProps, key) || key.indexOf(prefix) !== 0) continue;
    rec = key.substr(prefix.length);
    if (propPath.indexOf(rec + "/") === 0 || rec.indexOf(propPath + "/") === 0) return true;
  }
  return false;
}
// fitFont and centerAnchor read or write only these transform properties.
var PLACEMENT_PATHS = [
  "ADBE Transform Group/ADBE Anchor Point",
  "ADBE Transform Group/ADBE Position",
  "ADBE Transform Group/ADBE Position_0",
  "ADBE Transform Group/ADBE Position_1",
  "ADBE Transform Group/ADBE Position_2",
  "ADBE Transform Group/ADBE Scale",
  "ADBE Transform Group/ADBE Rotate Z",
  "ADBE Transform Group/ADBE Rotate X",
  "ADBE Transform Group/ADBE Rotate Y",
  "ADBE Transform Group/ADBE Orientation"
];
function hasCopiedPlacement(copiedProps, layerKey) {
  var k;
  for (k = 0; k < PLACEMENT_PATHS.length; k += 1)
    if (hasCopiedProp(copiedProps, layerKey, PLACEMENT_PATHS[k])) return true;
  return false;
}
function hasCopiedLayer(copiedProps, layerKey) {
  var key;
  if (!copiedProps) return false;
  for (key in copiedProps)
    if (own(copiedProps, key) && key.indexOf(layerKey + "/") === 0) return true;
  return false;
}
// A native start change moves a layer's markers and keys along, so the
// preflight models shift by the same delta (setTiming's branch does this
// inline). Used when copyAnimation timing moves a target layer's start.
function shiftCopiedTimingModels(identity, delta, markerModels, models, keyStates) {
  var j, propertyIdentity;
  if (!delta) return;
  if (markerModels && own(markerModels, identity))
    for (j = 0; j < markerModels[identity].length; j += 1) markerModels[identity][j].time += delta;
  if (!models) return;
  for (propertyIdentity in models)
    if (own(models, propertyIdentity) && propertyIdentity.indexOf(identity + "/") === 0) {
      for (j = 0; j < models[propertyIdentity].length; j += 1) models[propertyIdentity][j] += delta;
      for (j = 0; j < keyStates[propertyIdentity].length; j += 1)
        keyStates[propertyIdentity][j].time += delta;
    }
}
function runCopyAnimation(
  op,
  defaultComp,
  targetsMap,
  originsMap,
  deletedMap,
  compSelections,
  timingModels,
  keyBudgets,
  copiedProps,
  mutate,
  lockedMap,
  markerModels,
  models,
  keyStates
) {
  var srcInfo = resolveCopySource(
      op.from,
      defaultComp,
      targetsMap,
      originsMap,
      deletedMap,
      compSelections
    ),
    dstList = resolveCopyTargets(
      op.to,
      srcInfo,
      defaultComp,
      targetsMap,
      deletedMap,
      compSelections,
      lockedMap
    ),
    plans = [],
    reports = [],
    i,
    j,
    p,
    dst,
    dstLayer,
    dstTiming,
    dstStart,
    srcStart,
    pairs,
    seenPaths,
    prepared,
    item,
    keyedCount,
    staticCount,
    keyTotal,
    exprItems,
    dstKey,
    copiedLayerKey,
    copiedBefore,
    key;
  // An earlier setTiming of the plan has already moved the models by its shift.
  var srcTimingKey,
    srcTimingSource,
    priorShift = 0;
  // The same-plan refusal compares against what EARLIER operations copied, not
  // this operation's own recordings: same-named siblings and overlapping
  // request paths of one copyAnimation must not trip over each other, while an
  // earlier copyAnimation of the plan is still refused as today.
  if (!mutate && copiedProps) {
    copiedBefore = {};
    for (key in copiedProps) if (own(copiedProps, key)) copiedBefore[key] = true;
  }
  if (!srcInfo.layer) {
    for (i = 0; i < dstList.length; i += 1) {
      dst = dstList[i];
      if (defaultComp && dst.comp.id === defaultComp.id) {
        copiedLayerKey = dst.refIdentity ? dst.refIdentity : "$id:" + dst.layer.id;
      } else {
        copiedLayerKey =
          "$comp:" + dst.comp.id + ":id:" + (dst.layer ? dst.layer.id : dst.refIdentity);
      }
      if (op.timing) {
        if (dst.layer && dst.layer.inPoint >= dst.layer.outPoint)
          fail(
            "UNSUPPORTED",
            "Copying timing onto a layer with reversed or empty timing is unsupported."
          );
        if (
          srcInfo.refIdentity &&
          timingModels &&
          own(timingModels, srcInfo.refIdentity) &&
          defaultComp &&
          dst.comp.id === defaultComp.id
        ) {
          dstTiming = computeTargetTiming(timingModels[srcInfo.refIdentity], dst.comp);
          dstKey = dst.refIdentity ? dst.refIdentity : "$id:" + dst.layer.id;
          priorShift = own(timingModels, dstKey) ? timingModels[dstKey].shift : 0;
          timingModels[dstKey] = {
            startTime: dstTiming.startTime,
            inPoint: dstTiming.inPoint,
            outPoint: dstTiming.outPoint,
            shift: dst.layer ? dstTiming.startTime - dst.layer.startTime : 0
          };
          shiftCopiedTimingModels(
            dstKey,
            timingModels[dstKey].shift - priorShift,
            markerModels,
            models,
            keyStates
          );
        }
      }
      if (!mutate && copiedProps) {
        for (p = 0; p < op.properties.length; p += 1) {
          if (hasCopiedProp(copiedBefore, copiedLayerKey, op.properties[p]))
            fail(
              "VALIDATION_FAILED",
              "Cannot write to a property copied earlier in this plan; split into a later plan."
            );
          copiedProps[copiedLayerKey + "/" + op.properties[p]] = true;
        }
      }
    }
    return [];
  }
  srcTimingKey = srcInfo.refIdentity ? srcInfo.refIdentity : "$id:" + srcInfo.layer.id;
  srcTimingSource = srcInfo.layer;
  if (
    !mutate &&
    defaultComp &&
    srcInfo.comp &&
    srcInfo.comp.id === defaultComp.id &&
    timingModels &&
    own(timingModels, srcTimingKey)
  )
    srcTimingSource = timingModels[srcTimingKey];
  srcStart = srcTimingSource.startTime;
  for (i = 0; i < dstList.length; i += 1) {
    dst = dstList[i];
    if (defaultComp && dst.comp.id === defaultComp.id) {
      copiedLayerKey = dst.refIdentity ? dst.refIdentity : "$id:" + dst.layer.id;
    } else {
      copiedLayerKey =
        "$comp:" + dst.comp.id + ":id:" + (dst.layer ? dst.layer.id : dst.refIdentity);
    }
    // A same-plan duplicate has no native layer yet in preflight: its native
    // origin stands in for the structure checks (the clone equals its origin,
    // and clone-of-clone origins are already flattened into originsMap). The
    // clone's own identity still keys copiedProps, timing models and key
    // budgets. Refs without a native origin keep today's skip.
    dstLayer = dst.layer;
    if (!mutate && !dstLayer && dst.refIdentity && originsMap && own(originsMap, dst.refIdentity))
      dstLayer = originsMap[dst.refIdentity];
    if (!dstLayer) {
      if (op.timing && dst.refIdentity && timingModels) {
        dstTiming = computeTargetTiming(srcTimingSource, dst.comp);
        timingModels[dst.refIdentity] = {
          startTime: dstTiming.startTime,
          inPoint: dstTiming.inPoint,
          outPoint: dstTiming.outPoint,
          shift: 0
        };
      }
      if (!mutate && copiedProps) {
        for (p = 0; p < op.properties.length; p += 1) {
          if (hasCopiedProp(copiedBefore, copiedLayerKey, op.properties[p]))
            fail(
              "VALIDATION_FAILED",
              "Cannot write to a property copied earlier in this plan; split into a later plan."
            );
          copiedProps[copiedLayerKey + "/" + op.properties[p]] = true;
        }
      }
      continue;
    }
    dstTiming = null;
    if (op.timing) {
      if (dstLayer.inPoint >= dstLayer.outPoint)
        fail(
          "UNSUPPORTED",
          "Copying timing onto a layer with reversed or empty timing is unsupported."
        );
      dstTiming = computeTargetTiming(srcTimingSource, dst.comp);
      dstStart = dstTiming.startTime;
      if (defaultComp && dst.comp.id === defaultComp.id && timingModels) {
        dstKey = dst.refIdentity ? dst.refIdentity : "$id:" + dstLayer.id;
        priorShift = own(timingModels, dstKey) ? timingModels[dstKey].shift : 0;
        timingModels[dstKey] = {
          startTime: dstTiming.startTime,
          inPoint: dstTiming.inPoint,
          outPoint: dstTiming.outPoint,
          shift: dstTiming.startTime - dstLayer.startTime
        };
        shiftCopiedTimingModels(
          dstKey,
          timingModels[dstKey].shift - priorShift,
          markerModels,
          models,
          keyStates
        );
      }
    } else {
      dstStart = dstLayer.startTime;
      dstKey = dst.refIdentity ? dst.refIdentity : "$id:" + dstLayer.id;
      if (
        defaultComp &&
        dst.comp.id === defaultComp.id &&
        timingModels &&
        own(timingModels, dstKey)
      )
        dstStart = timingModels[dstKey].startTime;
    }
    pairs = [];
    for (p = 0; p < op.properties.length; p += 1)
      collectCopyPairs(srcInfo.layer, dstLayer, op.properties[p], pairs);
    seenPaths = {};
    prepared = [];
    dstKey =
      !dst.layer && dst.refIdentity
        ? "$comp:" + dst.comp.id + ":ref:" + dst.refIdentity
        : "$comp:" + dst.comp.id + ":id:" + dstLayer.id;
    for (j = 0; j < pairs.length; j += 1) {
      if (own(seenPaths, "$" + pairs[j].identity)) continue;
      seenPaths["$" + pairs[j].identity] = true;
      if (!mutate && copiedProps) {
        if (hasCopiedProp(copiedBefore, copiedLayerKey, pairs[j].path))
          fail(
            "VALIDATION_FAILED",
            "Cannot write to a property copied earlier in this plan; split into a later plan."
          );
        copiedProps[copiedLayerKey + "/" + pairs[j].path] = true;
      }
      item = checkAndPrepareCopyPair(pairs[j], srcStart, dstStart, dst.comp, dstKey, keyBudgets);
      if (item) prepared[prepared.length] = item;
    }
    exprItems = [];
    if (op.expressions) {
      seenPaths = {};
      for (j = 0; j < pairs.length; j += 1) {
        if (own(seenPaths, "$" + pairs[j].identity) || !pairs[j].src.expressionEnabled) continue;
        seenPaths["$" + pairs[j].identity] = true;
        item = expressionTextProblem(pairs[j].src.expression);
        if (item !== "")
          fail("UNSUPPORTED", 'The expression on "' + pairs[j].path + '" is refused: ' + item);
        if (!pairs[j].dst.canSetExpression)
          fail("UNSUPPORTED", 'Target property "' + pairs[j].path + '" cannot take an expression.');
        exprItems[exprItems.length] = pairs[j];
      }
      if (exprItems.length > 0) requireExpressionEngine();
    }
    plans[plans.length] = {
      dst: dst,
      dstTiming: dstTiming,
      prepared: prepared,
      expressions: exprItems
    };
  }
  if (!mutate) return [];
  for (i = 0; i < plans.length; i += 1) {
    dst = plans[i].dst;
    dstTiming = plans[i].dstTiming;
    prepared = plans[i].prepared;
    if (dstTiming) {
      dst.layer.startTime = dstTiming.startTime;
      if (dst.layer.outPoint <= dstTiming.inPoint) dst.layer.outPoint = dstTiming.outPoint;
      dst.layer.inPoint = dstTiming.inPoint;
      dst.layer.outPoint = dstTiming.outPoint;
      checkTimingReadback(dst.layer, dstTiming);
    }
    keyedCount = 0;
    staticCount = 0;
    keyTotal = 0;
    exprItems = plans[i].expressions;
    for (j = 0; j < prepared.length; j += 1) {
      item = prepared[j];
      if (item.keyed) {
        writeCopiedKeys(item.pair.dst, item.keys, item.times);
        keyedCount += 1;
        keyTotal += item.keys.length;
      } else {
        for (p = item.pair.dst.numKeys; p >= 1; p -= 1) item.pair.dst.removeKey(p);
        item.pair.dst.setValue(cloneNativeValue(item.staticValue));
        staticCount += 1;
      }
    }
    for (j = 0; j < exprItems.length; j += 1) {
      exprItems[j].dst.expression = exprItems[j].src.expression;
      evaluateExpressionOrRemove(exprItems[j].dst, dst.layer, dst.comp, "copyAnimation");
    }
    reports[reports.length] = {
      compId: dst.comp.id,
      layerId: dst.layer.id,
      keyedProperties: keyedCount,
      staticProperties: staticCount,
      keys: keyTotal,
      expressions: exprItems.length,
      timing: !!op.timing
    };
  }
  return reports;
}
function snapshotSourceEffectParams(group, srcLayer, srcComp, copyKeys, out) {
  var i, prop, vType, layerRef, srcIdx, refLayer, keys, staticVal, readable;
  for (i = 1; i <= group.numProperties; i += 1) {
    prop = group.property(i);
    if (!prop) continue;
    if (listed(contract.batch.effects.skippedGroups, prop.matchName)) continue;
    if (prop.propertyType !== PropertyType.PROPERTY) {
      snapshotSourceEffectParams(prop, srcLayer, srcComp, copyKeys, out);
      continue;
    }
    vType = prop.propertyValueType;
    if (!settableEffectParam(prop)) {
      if (copyKeys && prop.numKeys > 0)
        fail(
          "UNSUPPORTED",
          'Effect parameter "' + prop.name + '" has keyframes of an unsupported type.'
        );
      continue;
    }
    layerRef = null;
    keys = null;
    staticVal = null;
    readable = true;
    if (vType === PropertyValueType.LAYER_INDEX) {
      srcIdx = prop.value;
      if (typeof srcIdx === "number" && srcIdx >= 1 && srcIdx <= srcComp.numLayers) {
        refLayer = srcComp.layer(srcIdx);
        if (refLayer.id === srcLayer.id) layerRef = { self: true };
        else layerRef = { name: refLayer.name };
      } else {
        staticVal = 0;
      }
    } else if (copyKeys && prop.numKeys > 0) {
      if (typeof KeyframeEase !== "function")
        fail("UNSUPPORTED", "Native temporal easing is unavailable.");
      keys = snapshotKeyedProp(prop);
    } else {
      try {
        // A keyed parameter read statically (keys: false) must not depend on
        // where the time indicator sits: read it at the source layer's inPoint,
        // before expressions, like the keyed snapshot's fixed frame.
        staticVal =
          prop.numKeys > 0 && typeof prop.valueAtTime === "function"
            ? cloneNativeValue(prop.valueAtTime(srcLayer.inPoint, true))
            : readStaticPropValue(prop);
      } catch (readErr) {
        readable = false;
      }
      if (!readable) continue;
    }
    out[out.length] = {
      matchName: prop.matchName,
      name: prop.name,
      valueType: vType,
      enabled: prop.enabled !== false,
      layerRef: layerRef,
      staticValue: staticVal,
      keys: keys
    };
  }
}
function snapshotSourceEffects(srcLayer, srcComp, op, installed) {
  var parade = effectParade(srcLayer),
    indices = [],
    seenIdx = {},
    snapshots = [],
    i,
    j,
    sel,
    fx,
    matched,
    params;
  if (op.effects === null) {
    if (parade.numProperties === 0) fail("INVALID_VALUE", "Source layer has no effects to copy.");
    for (i = 1; i <= parade.numProperties; i += 1) indices[indices.length] = i;
  } else {
    for (i = 0; i < op.effects.length; i += 1) {
      sel = op.effects[i];
      if (typeof sel === "number") {
        if (sel < 1 || sel > parade.numProperties)
          fail("PROPERTY_NOT_FOUND", "Source effect index " + sel + " does not exist.");
        if (own(seenIdx, "$" + sel))
          fail("INVALID_VALUE", "Duplicate source effect selected in copyEffects.");
        seenIdx["$" + sel] = true;
        indices[indices.length] = sel;
      } else {
        matched = 0;
        for (j = 1; j <= parade.numProperties; j += 1) {
          fx = parade.property(j);
          if (fx.matchName !== sel) continue;
          if (own(seenIdx, "$" + j))
            fail("INVALID_VALUE", "Duplicate source effect selected in copyEffects.");
          seenIdx["$" + j] = true;
          indices[indices.length] = j;
          matched += 1;
        }
        if (matched === 0) fail("PROPERTY_NOT_FOUND", 'Source layer has no effect "' + sel + '".');
      }
    }
  }
  for (i = 0; i < indices.length; i += 1) {
    fx = parade.property(indices[i]);
    if (!listed(contract.batch.effects.matchNames, fx.matchName))
      fail(
        "UNSUPPORTED",
        'Effect "' + fx.matchName + '" is outside the supported catalog and cannot be copied.'
      );
    if (!own(installed, "$" + fx.matchName))
      fail("UNSUPPORTED", 'After Effects no longer lists effect "' + fx.matchName + '".');
    params = [];
    snapshotSourceEffectParams(fx, srcLayer, srcComp, op.keys !== false, params);
    snapshots[snapshots.length] = {
      matchName: fx.matchName,
      name: fx.name,
      enabled: !!fx.enabled,
      params: params
    };
  }
  return snapshots;
}
function resolveNamedLayerIndex(comp, layerName, paramName, deletedMap, isDefaultComp) {
  var matches = [],
    i,
    candidate;
  for (i = 1; i <= comp.numLayers; i += 1) {
    candidate = comp.layer(i);
    if (isDefaultComp && own(deletedMap, "$id:" + candidate.id)) continue;
    if (candidate.name === layerName) matches[matches.length] = candidate;
  }
  if (matches.length === 0)
    fail(
      "INVALID_VALUE",
      'Effect layer parameter "' +
        paramName +
        '" references layer "' +
        layerName +
        '", which was not found in comp "' +
        comp.name +
        '" (' +
        comp.id +
        ")."
    );
  if (matches.length > 1)
    fail(
      "INVALID_VALUE",
      'Effect layer parameter "' +
        paramName +
        '" is ambiguous: multiple layers named "' +
        layerName +
        '" exist in comp "' +
        comp.name +
        '" (' +
        comp.id +
        ")."
    );
  return matches[0].index;
}
function runCopyEffects(
  op,
  defaultComp,
  targetsMap,
  originsMap,
  deletedMap,
  compSelections,
  effectModels,
  effectTokens,
  timingModels,
  keyBudgets,
  effectOpsState,
  installed,
  copiedEffects,
  mutate,
  lockedMap
) {
  var srcInfo = resolveCopySource(
      op.from,
      defaultComp,
      targetsMap,
      originsMap,
      deletedMap,
      compSelections
    ),
    dstList = resolveCopyTargets(
      op.to,
      srcInfo,
      defaultComp,
      targetsMap,
      deletedMap,
      compSelections,
      lockedMap
    ),
    fxSnapshots,
    replaceNames = {},
    targetPlans = [],
    reports = [],
    srcStart,
    srcIdent,
    srcEffectKey,
    dstEffectKey,
    dstCount,
    i,
    j,
    p,
    k,
    dst,
    dstParade,
    dstIdent,
    slots,
    survivingCount,
    dstStart,
    fxSnap,
    pSnap,
    preparedFx,
    preparedParams,
    resolvedLayerIdx,
    times,
    prevTime,
    mapped,
    budgetKey,
    totalKeys,
    removedCount,
    addedIndex,
    addedFx,
    dstProp,
    paramCount,
    keyCount,
    tokens;
  if (!mutate && defaultComp && srcInfo.comp && srcInfo.comp.id === defaultComp.id) {
    srcIdent = srcInfo.refIdentity ? srcInfo.refIdentity : "$id:" + srcInfo.layer.id;
    if (effectModels && own(effectModels, srcIdent) && effectModels[srcIdent].sealed)
      fail("UNSUPPORTED", sealedEffectsMessage());
  }
  if (!mutate && copiedEffects && srcInfo.comp) {
    if (defaultComp && srcInfo.comp.id === defaultComp.id) {
      srcEffectKey = srcInfo.refIdentity ? srcInfo.refIdentity : "$id:" + srcInfo.layer.id;
    } else {
      srcEffectKey =
        "$comp:" +
        srcInfo.comp.id +
        ":id:" +
        (srcInfo.layer ? srcInfo.layer.id : srcInfo.refIdentity);
    }
    if (own(copiedEffects, srcEffectKey))
      fail(
        "VALIDATION_FAILED",
        "Cannot copy effects from a layer written by copyEffects in the same plan; split into a later plan."
      );
  }
  if (!srcInfo.layer) {
    if (
      !mutate &&
      defaultComp &&
      srcInfo.comp &&
      srcInfo.comp.id === defaultComp.id &&
      srcInfo.refIdentity &&
      effectModels &&
      own(effectModels, srcInfo.refIdentity)
    ) {
      if (typeof effectModels[srcInfo.refIdentity] === "string")
        fail(
          "UNSUPPORTED",
          "The effects of this layer are not modelled; inspect it after the plan."
        );
      if (op.effects === null && effectModels[srcInfo.refIdentity].length === 0)
        fail("INVALID_VALUE", "Source layer has no effects to copy.");
    }
    for (i = 0; i < dstList.length; i += 1) {
      dst = dstList[i];
      dstIdent = dst.refIdentity ? dst.refIdentity : "$id:" + dst.layer.id;
      if (
        !mutate &&
        defaultComp &&
        dst.comp.id === defaultComp.id &&
        effectModels &&
        own(effectModels, dstIdent)
      ) {
        if (effectModels[dstIdent].sealed) fail("UNSUPPORTED", sealedEffectsMessage());
        if (typeof effectModels[dstIdent] === "string")
          fail(
            "UNSUPPORTED",
            "The effects of this layer are not modelled; inspect it after the plan."
          );
      }
      // The source's effects exist only in the model: bound the copy by all of
      // them plus the target's current effects (replace may free some), so the
      // 16-effect cap refuses here instead of midway.
      if (
        !mutate &&
        effectModels &&
        srcInfo.refIdentity &&
        own(effectModels, srcInfo.refIdentity) &&
        effectModels[srcInfo.refIdentity] instanceof Array
      ) {
        if (own(effectModels, dstIdent) && effectModels[dstIdent] instanceof Array)
          dstCount = effectModels[dstIdent].length;
        else dstCount = dst.layer ? effectParade(dst.layer).numProperties : 0;
        if (
          dstCount + effectModels[srcInfo.refIdentity].length >
          contract.batch.limits.effectsPerLayer
        )
          fail(
            "LIMIT_EXCEEDED",
            "A layer holds at most 16 effects after copyEffects; copying from a layer created in this plan counts all its effects, so split it into a later plan."
          );
      }
      if (!mutate && copiedEffects) {
        if (defaultComp && dst.comp.id === defaultComp.id) dstEffectKey = dstIdent;
        else
          dstEffectKey =
            "$comp:" + dst.comp.id + ":id:" + (dst.layer ? dst.layer.id : dst.refIdentity);
        if (own(copiedEffects, dstEffectKey))
          fail(
            "VALIDATION_FAILED",
            "Cannot edit effects on a layer written by copyEffects in the same plan; split into a later plan."
          );
        copiedEffects[dstEffectKey] = true;
      }
    }
    return [];
  }
  fxSnapshots = snapshotSourceEffects(srcInfo.layer, srcInfo.comp, op, installed);
  effectOpsState.count += dstList.length * fxSnapshots.length;
  if (effectOpsState.count > contract.batch.limits.effectOperations)
    fail("LIMIT_EXCEEDED", "Too many effect operations in one batch.");
  for (i = 0; i < fxSnapshots.length; i += 1) replaceNames["$" + fxSnapshots[i].matchName] = true;
  srcIdent = srcInfo.refIdentity ? srcInfo.refIdentity : "$id:" + srcInfo.layer.id;
  srcStart = srcInfo.layer.startTime;
  if (
    !mutate &&
    defaultComp &&
    srcInfo.comp &&
    srcInfo.comp.id === defaultComp.id &&
    timingModels &&
    own(timingModels, srcIdent)
  )
    srcStart = timingModels[srcIdent].startTime;
  for (i = 0; i < dstList.length; i += 1) {
    dst = dstList[i];
    dstIdent = dst.refIdentity ? dst.refIdentity : "$id:" + dst.layer.id;
    if (!mutate && defaultComp && dst.comp.id === defaultComp.id) {
      if (effectModels && own(effectModels, dstIdent) && effectModels[dstIdent].sealed)
        fail("UNSUPPORTED", sealedEffectsMessage());
    }
    if (!mutate && copiedEffects) {
      if (defaultComp && dst.comp.id === defaultComp.id) {
        dstEffectKey = dstIdent;
      } else {
        dstEffectKey =
          "$comp:" + dst.comp.id + ":id:" + (dst.layer ? dst.layer.id : dst.refIdentity);
      }
      if (own(copiedEffects, dstEffectKey))
        fail(
          "VALIDATION_FAILED",
          "Cannot edit effects on a layer written by copyEffects in the same plan; split into a later plan."
        );
      copiedEffects[dstEffectKey] = true;
    }
    if (!dst.layer) {
      if (effectModels && own(effectModels, dstIdent) && effectModels[dstIdent] instanceof Array) {
        slots = effectModels[dstIdent];
        if (op.replace) {
          for (j = slots.length - 1; j >= 0; j -= 1)
            if (own(replaceNames, "$" + slots[j].matchName)) slots.splice(j, 1);
        }
        if (slots.length + fxSnapshots.length > contract.batch.limits.effectsPerLayer)
          fail("LIMIT_EXCEEDED", "A layer holds at most 16 effects after copyEffects.");
        for (j = 0; j < fxSnapshots.length; j += 1)
          slots[slots.length] = { token: "-", matchName: fxSnapshots[j].matchName, nativeIndex: 0 };
      } else if (effectModels && typeof effectModels[dstIdent] === "string") {
        fail(
          "UNSUPPORTED",
          "The effects of this layer are not modelled; inspect it after the plan."
        );
      } else if (fxSnapshots.length > contract.batch.limits.effectsPerLayer) {
        // A same-plan layer without a slot model starts with no effects.
        fail("LIMIT_EXCEEDED", "A layer holds at most 16 effects after copyEffects.");
      }
      continue;
    }
    dstParade = effectParade(dst.layer);
    if (dstParade.numProperties > contract.batch.limits.inspectEffects)
      fail("LIMIT_EXCEEDED", "Target layer exceeds the inspected effect bound.");
    for (j = 0; j < fxSnapshots.length; j += 1)
      if (!dstParade.canAddProperty(fxSnapshots[j].matchName))
        fail("UNSUPPORTED", "Target layer cannot hold effect " + fxSnapshots[j].matchName + ".");
    if (!mutate && defaultComp && dst.comp.id === defaultComp.id && effectModels) {
      if (!own(effectModels, dstIdent)) effectModels[dstIdent] = nativeEffectSlots(dst.layer);
      slots = effectModels[dstIdent];
      if (op.replace) {
        for (j = slots.length - 1; j >= 0; j -= 1)
          if (own(replaceNames, "$" + slots[j].matchName)) slots.splice(j, 1);
      }
      survivingCount = slots.length;
      for (j = 0; j < fxSnapshots.length; j += 1)
        slots[slots.length] = { token: "-", matchName: fxSnapshots[j].matchName, nativeIndex: 0 };
    } else {
      survivingCount = 0;
      for (j = 1; j <= dstParade.numProperties; j += 1) {
        if (op.replace && own(replaceNames, "$" + dstParade.property(j).matchName)) continue;
        survivingCount += 1;
      }
    }
    if (survivingCount + fxSnapshots.length > contract.batch.limits.effectsPerLayer)
      fail("LIMIT_EXCEEDED", "A layer holds at most 16 effects after copyEffects.");
    dstStart = dst.layer.startTime;
    if (
      defaultComp &&
      dst.comp.id === defaultComp.id &&
      timingModels &&
      own(timingModels, dstIdent)
    )
      dstStart = timingModels[dstIdent].startTime;
    preparedFx = [];
    for (j = 0; j < fxSnapshots.length; j += 1) {
      fxSnap = fxSnapshots[j];
      preparedParams = [];
      for (p = 0; p < fxSnap.params.length; p += 1) {
        pSnap = fxSnap.params[p];
        resolvedLayerIdx = null;
        times = null;
        if (pSnap.layerRef !== null) {
          if (pSnap.layerRef.self === true) resolvedLayerIdx = -1;
          else
            resolvedLayerIdx = resolveNamedLayerIndex(
              dst.comp,
              pSnap.layerRef.name,
              pSnap.name,
              deletedMap,
              !!(defaultComp && dst.comp.id === defaultComp.id)
            );
        } else if (pSnap.keys !== null) {
          budgetKey =
            "$comp:" + dst.comp.id + ":id:" + dst.layer.id + "|fx:" + j + ":" + pSnap.matchName;
          totalKeys = (keyBudgets[budgetKey] || 0) + pSnap.keys.length;
          if (totalKeys > contract.batch.limits.keys)
            fail("LIMIT_EXCEEDED", "Too many keys for one property in this batch.");
          keyBudgets[budgetKey] = totalKeys;
          times = [];
          prevTime = null;
          for (k = 0; k < pSnap.keys.length; k += 1) {
            mapped = mapCopiedKeyTime(
              pSnap.keys[k].srcTime,
              srcStart,
              dstStart,
              dst.comp,
              pSnap.keys[k].roving
            );
            if (prevTime !== null && mapped <= prevTime + 0.0000001)
              fail(
                "INVALID_VALUE",
                "Copied effect keys would collide on one frame in comp " + dst.comp.id + "."
              );
            prevTime = mapped;
            times[times.length] = mapped;
          }
        }
        preparedParams[preparedParams.length] = {
          snap: pSnap,
          resolvedLayerIdx: resolvedLayerIdx,
          times: times
        };
      }
      preparedFx[preparedFx.length] = { fx: fxSnap, params: preparedParams };
    }
    targetPlans[targetPlans.length] = { dst: dst, dstIdent: dstIdent, effects: preparedFx };
  }
  if (!mutate) return [];
  for (i = 0; i < targetPlans.length; i += 1) {
    dst = targetPlans[i].dst;
    dstIdent = targetPlans[i].dstIdent;
    preparedFx = targetPlans[i].effects;
    tokens = null;
    if (defaultComp && dst.comp.id === defaultComp.id && effectTokens) {
      if (!own(effectTokens, dstIdent)) {
        effectTokens[dstIdent] = [];
        for (j = 1; j <= effectParade(dst.layer).numProperties; j += 1)
          effectTokens[dstIdent][j - 1] = inspectedIdentity(dstIdent) ? "i:" + j : "-";
      }
      tokens = effectTokens[dstIdent];
    }
    removedCount = 0;
    if (op.replace) {
      for (j = effectParade(dst.layer).numProperties; j >= 1; j -= 1) {
        if (own(replaceNames, "$" + effectParade(dst.layer).property(j).matchName)) {
          effectParade(dst.layer).property(j).remove();
          if (tokens) tokens.splice(j - 1, 1);
          removedCount += 1;
        }
      }
    }
    paramCount = 0;
    keyCount = 0;
    for (j = 0; j < preparedFx.length; j += 1) {
      fxSnap = preparedFx[j].fx;
      preparedParams = preparedFx[j].params;
      effectParade(dst.layer).addProperty(fxSnap.matchName);
      addedIndex = effectParade(dst.layer).numProperties;
      if (fxSnap.name) effectParade(dst.layer).property(addedIndex).name = fxSnap.name;
      effectParade(dst.layer).property(addedIndex).enabled = fxSnap.enabled;
      if (tokens) tokens[tokens.length] = "-";
      for (p = 0; p < preparedParams.length; p += 1) {
        addedFx = effectParade(dst.layer).property(addedIndex);
        pSnap = preparedParams[p].snap;
        dstProp = findEffectParam(addedFx, pSnap.matchName);
        if (!dstProp) continue;
        if (preparedParams[p].resolvedLayerIdx !== null) {
          dstProp.setValue(
            preparedParams[p].resolvedLayerIdx === -1
              ? dst.layer.index
              : preparedParams[p].resolvedLayerIdx
          );
          paramCount += 1;
        } else if (pSnap.keys !== null) {
          writeCopiedKeys(dstProp, pSnap.keys, preparedParams[p].times);
          paramCount += 1;
          keyCount += pSnap.keys.length;
        } else {
          if (!pSnap.enabled && dstProp.enabled === false) continue;
          dstProp.setValue(cloneNativeValue(pSnap.staticValue));
          paramCount += 1;
        }
      }
    }
    reports[reports.length] = {
      compId: dst.comp.id,
      layerId: dst.layer.id,
      effects: preparedFx.length,
      removedEffects: removedCount,
      params: paramCount,
      keys: keyCount
    };
  }
  return reports;
}
// ---- Stage 17 item 4 (D27): transform control ----
// setSeparateDimensions toggles the Position leader's separated X/Y
// dimensions (positionX/positionY become addressable); setAutoOrient sets
// the layer's auto-orientation; setKeyEase re-eases existing keys in place.
function positionLeader(layer) {
  var group = layer.property("ADBE Transform Group"),
    pos;
  if (group) pos = group.property("ADBE Position");
  if (!pos || !pos.isSeparationLeader)
    fail("UNSUPPORTED", "This layer's Position cannot be separated.");
  return pos;
}
function preflightSeparateDimensions(op, layer, identity, separatedInPlan) {
  var pos,
    j,
    child,
    separatedNow = false;
  if (layer) {
    pos = positionLeader(layer);
    if (pos.expressionEnabled) fail("UNSUPPORTED", "Expression-driven Position is not separable.");
    if (pos.isSpatial)
      for (j = 1; j <= pos.numKeys; j += 1)
        if (pos.keyRoving(j)) fail("UNSUPPORTED", "Roving keys are unsupported.");
    separatedNow = !!pos.dimensionsSeparated;
    // While separated, the X/Y children carry their own expressions.
    if (separatedNow)
      for (j = 0; j < 3; j += 1) {
        child = layer.property("ADBE Transform Group").property("ADBE Position_" + j);
        if (child && child.expressionEnabled)
          fail("UNSUPPORTED", "Expression-driven Position is not separable.");
      }
  }
  // Any change of a natively separated Position keeps later Position edits
  // for a later plan: the native X/Y children are gone after a join.
  if (op.separate || separatedNow) separatedInPlan[identity] = true;
  else delete separatedInPlan[identity];
}
function applySetSeparateDimensions(layer, op) {
  var pos = positionLeader(layer);
  if (pos.expressionEnabled) fail("UNSUPPORTED", "Expression-driven Position is not separable.");
  pos.dimensionsSeparated = op.separate;
  if (!!pos.dimensionsSeparated !== !!op.separate)
    fail("HOST_EXCEPTION", "Native separated-dimensions readback did not match the request.");
}
function preflightAutoOrient(op, threeD) {
  // On a 2D layer AE opens a modal warning instead of throwing.
  if (op.mode === "towardCamera" && !threeD)
    fail("UNSUPPORTED", "Auto-orient towardCamera needs a 3D layer.");
  if (typeof AutoOrientType === "undefined")
    fail("UNSUPPORTED", "Native auto-orientation is unavailable in this build.");
  if (typeof AutoOrientType[contract.batch.autoOrient[op.mode]] === "undefined")
    fail("UNSUPPORTED", "This After Effects build lacks the requested auto-orientation mode.");
}
function applySetAutoOrient(layer, op) {
  var mode = AutoOrientType[contract.batch.autoOrient[op.mode]];
  if (typeof mode === "undefined")
    fail("UNSUPPORTED", "This After Effects build lacks the requested auto-orientation mode.");
  layer.autoOrient = mode;
  if (layer.autoOrient !== mode)
    fail("HOST_EXCEPTION", "Native auto-orientation readback did not match the request.");
}
// D27: per-key spatial interpolation for setKeyframes keys (position/anchor
// only). "linear" zeroes tangents manually, "bezier" takes the given tangents,
// "auto"/"continuous" let AE derive them.
function applyKeySpatial(property, index, key) {
  var zero = [0, 0, 0],
    inTangent,
    outTangent;
  if (key.spatial === "auto" || key.spatial === "continuous") {
    property.setSpatialAutoBezierAtKey(index, true);
    property.setSpatialContinuousAtKey(index, key.spatial === "continuous");
    return;
  }
  property.setSpatialAutoBezierAtKey(index, false);
  property.setSpatialContinuousAtKey(index, false);
  inTangent = own(key, "inTangent") ? key.inTangent : zero;
  outTangent = own(key, "outTangent") ? key.outTangent : zero;
  property.setSpatialTangentsAtKey(
    index,
    spatialTangentFor(property, index, inTangent),
    spatialTangentFor(property, index, outTangent)
  );
}
// D27: the temporal interpolation/ease write shared by setKeyframes keys and
// setKeyEase. Values are written before this runs (Scale speeds reset).
function applyKeyEaseAtKey(property, index, key) {
  var interpolation = KeyframeInterpolationType.LINEAR,
    time = KeyframeInterpolationType.LINEAR;
  if (key.interpolation === "hold") interpolation = KeyframeInterpolationType.HOLD;
  if (key.interpolation === "bezier") {
    // Establish both Bezier sides before touching flags/ease; AE only
    // applies temporal-auto/continuous controls to Bezier keys.
    property.setInterpolationTypeAtKey(
      index,
      KeyframeInterpolationType.BEZIER,
      KeyframeInterpolationType.BEZIER
    );
    property.setTemporalAutoBezierAtKey(index, false);
    property.setTemporalContinuousAtKey(index, false);
    property.setTemporalEaseAtKey(index, nativeEase(key.incoming), nativeEase(key.outgoing));
    interpolation = KeyframeInterpolationType.LINEAR;
    if (key.inInterpolation === "bezier") interpolation = KeyframeInterpolationType.BEZIER;
    time = KeyframeInterpolationType.LINEAR;
    if (key.outInterpolation === "bezier") time = KeyframeInterpolationType.BEZIER;
    property.setInterpolationTypeAtKey(index, interpolation, time);
  } else property.setInterpolationTypeAtKey(index, interpolation, interpolation);
}
// D27: setKeyEase applies op.ease to the targeted existing keys, in place.
function applyKeyEaseOp(property, op, comp) {
  var j,
    time,
    index,
    frameTimes = [];
  if (op.frames !== null)
    for (j = 0; j < op.frames.length; j += 1)
      frameTimes[frameTimes.length] = frameTime(comp, op.frames[j]);
  for (j = 1; j <= property.numKeys; j += 1) {
    time = property.keyTime(j);
    if (op.frames !== null && timeIndex(frameTimes, time) < 0) continue;
    applyKeyEaseAtKey(property, j, op.ease);
  }
}
function preflightBatch(batch) {
  var comp = getComp(batch.compId),
    targets = {},
    origins = {},
    originalLayers = {},
    fonts = {},
    placedComps = {},
    placedTimed = {},
    placedItems = {},
    replaceSourceItems = {},
    replacedSources = {},
    createdTypes = {},
    textLengths = {},
    models = {},
    keyStates = {},
    textKeyed = {},
    timingModels = {},
    remapOn = {},
    vectorModels = {},
    effectModels = {},
    maskModels = {},
    animatorModels = {},
    expressionModels = {},
    markerModels = {},
    compSelections = {},
    copyKeyBudgets = {},
    copiedProps = {},
    copiedEffects = {},
    effectOpsState = { count: 0 },
    // Distinct layers a recolor would change, counted across the whole batch
    // so an over-large plan is refused in preflight, before any write.
    recolorChangedIds = [],
    installed = null,
    graph = {},
    mattes = {},
    deleted = {},
    lockedState = {},
    lockedInPlan = {},
    userContent = {},
    selections = [],
    originalItems = null,
    simContains = {},
    // Stage 17 item 15 (D35): layer identity -> resolved whitelisted command.
    convertCommands = {},
    keptPrecomps = {},
    layerCount = comp.numLayers,
    i,
    j,
    op,
    identity,
    likeIdent,
    sourceItem,
    aboveIdent,
    aboveLayer,
    layer,
    parent,
    ancestor,
    property,
    option,
    times,
    states,
    state,
    time,
    timing,
    propertyIdentity,
    cloneIdentity,
    index,
    moved,
    key,
    // D27: layers whose Position was separated/joined earlier in this batch.
    separatedInPlan = {},
    // Field report 2: rename expression guard state (lazy scan, modeled names,
    // result warnings).
    renameGuard = { scan: null, names: {}, warnings: [], budgetWarned: false },
    // Layers whose 3D switch this batch changes or defines: identity -> boolean.
    threeDState = {},
    threeDSwitched = {},
    // Created lights' types and cameras' one-node flag: identity -> value.
    createdLightTypes = {},
    createdOneNode = {},
    // Falloff state per light identity: {on: boolean} - whether Falloff is not
    // None (a keyed falloff counts when any key is above 1).
    falloffState = {},
    copyEnds,
    // Lights whose Falloff this batch writes: identity -> true.
    falloffWritten = {},
    // Layers whose auto-orientation this batch sets: identity -> toward camera.
    cameraFacing = {},
    // Layers whose auto-orientation mode this batch sets: identity -> mode.
    autoOrientModes = {};
  batchRefAliases = {};
  if (stateRevision(comp) !== batch.expectRevision)
    fail("STALE_STATE", "The project or comp changed since inspection. Inspect again.");
  if (
    !boundedNumber(comp.frameDuration, 0.000001, 1000) ||
    !boundedNumber(comp.duration, 0.000001, 10000000)
  )
    fail("INVALID_VALUE", "Invalid native composition timing.");
  for (i = 0; i < comp.selectedLayers.length; i += 1)
    selections[selections.length] = comp.selectedLayers[i].id;
  for (i = 1; i <= comp.numLayers; i += 1) {
    layer = comp.layer(i);
    originalLayers["$" + layer.id] = true;
    graph["$id:" + layer.id] = layer.parent ? "$id:" + layer.parent.id : null;
    // Track matte links: layer -> its matte layer ("$native" when AE names none).
    if (layer.hasTrackMatte)
      mattes["$id:" + layer.id] = layer.trackMatteLayer
        ? "$id:" + layer.trackMatteLayer.id
        : "$native";
  }
  function isLayerLocked(identity, layer) {
    if (own(lockedState, identity)) return !!lockedState[identity];
    return !!(layer && layer.locked);
  }
  // A ref's native layer: a clone's origin, or the native layer a precompose
  // moveAttributes: false ref aliases (its identity is the kept "$id:").
  function refLayer(identity) {
    if (origins[identity]) return origins[identity];
    if (identity.indexOf("$id:") === 0 && targets[identity]) return targets[identity];
    return null;
  }
  function isThreeD(identity, layer) {
    if (own(threeDState, identity)) return threeDState[identity];
    return !!layer && spatialLayer(layer);
  }
  // Facing the camera, AE turns the layer itself, so the pivot offset that
  // centerAnchor and fitFont compute from the rotations would be wrong.
  function refuseCameraFacing(target, name) {
    var identity = targetIdentity(target),
      layer = own(target, "id") ? project().layerByID(target.id) : null,
      facing = false;
    if (own(cameraFacing, identity)) facing = cameraFacing[identity];
    else {
      // A same-plan duplicate inherits its origin's facing: read the origin
      // natively. A setAutoOrient on the origin before the duplicate was
      // copied into cameraFacing; one after it must not reach the clone.
      if (!layer && own(origins, identity)) layer = origins[identity];
      if (layer && layer.threeDLayer && typeof AutoOrientType !== "undefined")
        facing =
          layer.autoOrient === AutoOrientType[contract.batch.autoOrient.towardCamera] &&
          typeof layer.autoOrient !== "undefined";
    }
    if (facing) fail("UNSUPPORTED", name + " refuses layers auto-oriented toward the camera.");
  }
  // AE turns an alongPath layer along its motion path only while its Position
  // moves (keyed or expression-driven, X/Y also when separated). centerAnchor
  // and fitFont compensate with Rotate Z alone, so the layer would jump.
  function refuseAlongPath(target, name, models, expressionModels) {
    var identity = targetIdentity(target),
      layer = own(target, "id") ? project().layerByID(target.id) : null,
      mode = null,
      key,
      paths = [
        "ADBE Transform Group/ADBE Position",
        "ADBE Transform Group/ADBE Position_0",
        "ADBE Transform Group/ADBE Position_1",
        "ADBE Transform Group/ADBE Position_2"
      ],
      k,
      mkey,
      group,
      prop,
      moving = false;
    if (own(autoOrientModes, identity)) mode = autoOrientModes[identity];
    else {
      if (!layer && own(origins, identity)) layer = origins[identity];
      if (layer && typeof AutoOrientType !== "undefined" && typeof layer.autoOrient !== "undefined")
        for (key in contract.batch.autoOrient)
          if (
            own(contract.batch.autoOrient, key) &&
            AutoOrientType[contract.batch.autoOrient[key]] === layer.autoOrient
          )
            mode = key;
    }
    if (mode !== "alongPath") return;
    for (k = 0; k < paths.length && !moving; k += 1) {
      mkey = identity + "/" + paths[k];
      // The plan's own state wins, keys and expression each on their own: an
      // earlier removeKeyframes leaves an empty list, an earlier setExpression
      // replaces the native expression.
      prop = null;
      if (layer) {
        group = layer.property("ADBE Transform Group");
        prop = group ? group.property(paths[k].split("/")[1]) : null;
      }
      if (own(models, mkey)) moving = models[mkey].length > 0;
      else moving = !!prop && prop.numKeys > 0;
      if (!moving) {
        if (expressionModels && own(expressionModels, mkey))
          moving = expressionModels[mkey] === true;
        else moving = !!prop && prop.expressionEnabled;
      }
    }
    if (moving) fail("UNSUPPORTED", name + " refuses layers that auto-orient along a moving path.");
  }
  function refuseSwitchedCopy(target) {
    if (own(target, "compId") && target.compId !== comp.id) return;
    if (own(threeDSwitched, targetIdentity(target)))
      fail(
        "VALIDATION_FAILED",
        "The 3D switch changed earlier in this plan; copyAnimation this layer in a later plan."
      );
  }
  // The layer kind an option check needs: native cameras/lights, created
  // refs by their creation op, everything else an AV layer.
  function layerKindOf(identity, layer) {
    if (layer) {
      if (layer instanceof CameraLayer) return "camera";
      if (layer instanceof LightLayer) return "light";
      return "av";
    }
    if (createdTypes[identity] === "createCamera") return "camera";
    if (createdTypes[identity] === "createLight") return "light";
    return "av";
  }
  // The light type name of a native or same-plan created light.
  function lightTypeOf(identity, layer) {
    var key;
    if (own(createdLightTypes, identity)) return createdLightTypes[identity];
    if (layer && layer instanceof LightLayer && typeof LightType !== "undefined") {
      for (key in contract.batch.lightTypes)
        if (
          own(contract.batch.lightTypes, key) &&
          LightType[contract.batch.lightTypes[key]] === layer.lightType
        )
          return key;
    }
    return null;
  }
  // Whether Falloff is not None on this light: the native value and keys, or
  // the state same-plan writes left (a keyed falloff counts when any key is
  // above 1). Reading a hidden property's value is safe; the light-type check
  // refuses ambient lights before this runs.
  function falloffIsOn(identity, layer) {
    var state, group, prop, k, v;
    if (own(falloffState, identity)) return falloffState[identity].on;
    state = { on: false };
    if (layer) {
      group = layer.property("ADBE Light Options Group");
      prop = group ? group.property("ADBE Light Falloff Type") : null;
      if (prop) {
        try {
          v = prop.value;
          if (typeof v === "number" && v > 1) state.on = true;
          for (k = 1; k <= prop.numKeys; k += 1) {
            v = prop.keyValue(k);
            if (typeof v === "number" && v > 1) state.on = true;
          }
        } catch (readError) {
          state.on = false;
        }
      }
    }
    falloffState[identity] = state;
    return state.on;
  }
  // Whether an earlier operation shows an option that is still hidden natively:
  // a material option after the 3D switch, or falloff options after Falloff.
  function optionShownInPlan(spec, identity, layer) {
    if (spec.on === "material") return !!layer && !spatialLayer(layer);
    return own(spec, "needsFalloff") && own(falloffWritten, identity);
  }
  // Refuses the transforms AE hides on a light type or a one-node camera.
  function checkTransformShown(path, identity, layer) {
    var kind = layerKindOf(identity, layer),
      name = null;
    if (kind === "light") name = lightTypeOf(identity, layer);
    else if (kind === "camera") {
      if (own(createdOneNode, identity)) name = createdOneNode[identity] ? "oneNode" : null;
      else if (layer && layer.autoOrient === AutoOrientType[contract.batch.autoOrient.off])
        name = "oneNode";
    }
    if (
      name !== null &&
      own(contract.batch.hiddenTransforms, name) &&
      listed(contract.batch.hiddenTransforms[name], path[1])
    )
      fail(
        "UNSUPPORTED",
        path[1] +
          " is hidden on this " +
          (name === "oneNode" ? "one-node camera." : name + " light.")
      );
  }
  // Lens, light and material option rules, before any write: the option must
  // belong to the target's kind, the light type must show it, falloff options
  // need Falloff not None, and static options take no keys.
  function preflightOption(op, spec, identity, layer) {
    var kind = layerKindOf(identity, layer),
      lightType,
      k;
    if (spec.on === "camera" && kind !== "camera")
      fail(
        "UNSUPPORTED",
        op.op + " " + spec.path[1] + " is a camera option; target a camera layer."
      );
    if (spec.on === "light" && kind !== "light")
      fail("UNSUPPORTED", op.op + " " + spec.path[1] + " is a light option; target a light layer.");
    if (spec.on === "material") {
      if (kind !== "av")
        fail("UNSUPPORTED", spec.path[1] + " is a material option for 3D AV layers.");
      if (!isThreeD(identity, layer))
        fail(
          "UNSUPPORTED",
          spec.path[1] + " needs a 3D layer; switch threeD on with setLayerSwitches first."
        );
    }
    if (spec.on === "light" && own(spec, "lights")) {
      lightType = lightTypeOf(identity, layer);
      if (!listed(spec.lights, lightType))
        fail(
          "UNSUPPORTED",
          spec.path[1] + " is hidden on a " + (lightType === null ? "this" : lightType) + " light."
        );
    }
    if (rendererHides(comp, spec.on === "light" ? lightTypeOf(identity, layer) : spec.on, spec))
      fail("UNSUPPORTED", spec.path[1] + " is not available with this composition's 3D renderer.");
    if (own(spec, "needsFalloff") && spec.needsFalloff === true && !falloffIsOn(identity, layer))
      fail(
        "INVALID_VALUE",
        spec.path[1] +
          " is hidden while Falloff is None; set lightFalloff to 2 (smooth) or 3 (inverse square) first, in this plan or an earlier one."
      );
    if (own(spec, "static") && spec["static"] === true)
      if (op.op === "setKeyframes" || op.op === "removeKeyframes" || op.op === "setKeyEase")
        fail("UNSUPPORTED", spec.path[1] + " cannot be keyframed; set it as a static value.");
    if (own(spec, "hold") && spec.hold === true) {
      if (op.op === "setKeyframes")
        for (k = 0; k < op.keys.length; k += 1)
          if (op.keys[k].interpolation !== "hold")
            fail("INVALID_VALUE", spec.path[1] + ' keeps only hold keys; use "hold".');
      if (op.op === "setKeyEase" && op.ease.interpolation !== "hold")
        fail("INVALID_VALUE", spec.path[1] + ' keeps only hold keys; use "hold".');
    }
  }
  function resolve(target, anyKind) {
    var identity = targetIdentity(target),
      layer = null;
    if (own(deleted, identity))
      fail("LAYER_NOT_FOUND", "A layer was deleted or precomposed earlier in this batch.");
    if (own(target, "id")) {
      layer = targetLayer(comp, target, anyKind, true);
      targets[identity] = layer;
    } else {
      if (!own(targets, identity)) fail("LAYER_NOT_FOUND", "Unknown created-layer reference.");
      // A clone's native origin supplies unchanged capabilities and uncached
      // property snapshots. Ordered times/controls are independently copied below.
      layer = refLayer(identity);
      if (anyKind !== true && layerKindOf(identity, layer) !== "av")
        fail("UNSUPPORTED", "Cameras and lights do not support this operation.");
    }
    if (own(lockedInPlan, identity) || isLayerLocked(identity, layer))
      fail("LAYER_LOCKED", "The target layer is locked.");
    return layer;
  }
  // D34 review: simulated contains-edges (contained comp key -> container comp
  // key) for comp placements made inside this batch, so a cycle the plan itself
  // creates is refused here, before any mutation.
  function addSimContains(containerKey, containedKey) {
    var cursor = containerKey,
      depth = 0;
    while (cursor && depth < 256) {
      if (cursor === containedKey)
        fail("INVALID_VALUE", "This operation would create a composition cycle within this plan.");
      cursor = own(simContains, cursor) ? simContains[cursor] : "";
      depth += 1;
    }
    simContains[containedKey] = containerKey;
  }
  for (i = 0; i < batch.operations.length; i += 1) {
    op = batch.operations[i];
    try {
      if (own(contract.batch.layerTypes, op.op)) {
        if (
          op.op === "createShape" &&
          (typeof comp.layers.addShape !== "function" ||
            (op.shape === "path" && typeof Shape !== "function"))
        )
          fail("UNSUPPORTED", "Native shape creation is unavailable.");
        if (op.op === "createImage") {
          preflightImage(op);
          if (op.like !== null) {
            layer = preflightImageLike(op, comp, targets, origins, deleted, compSelections).layer;
            if (op.ref !== null)
              threeDState["$ref:" + op.ref] = isThreeD(targetIdentity(op.like), layer);
          }
        }
        if (op.op === "placeComp") {
          if (typeof comp.layers.add !== "function")
            fail("UNSUPPORTED", "Native comp placement is unavailable.");
          sourceItem = findProjectItemById(op.comp);
          if (!sourceItem) fail("COMP_NOT_FOUND", "The requested source comp does not exist.");
          if (!(sourceItem instanceof CompItem))
            fail("INVALID_VALUE", "placeComp target item is not a composition.");
          if (sourceItem.id === comp.id)
            fail("UNSUPPORTED", "Cannot place a composition inside itself.");
          if (compContainsComp(sourceItem, comp.id))
            fail("UNSUPPORTED", "Cannot place a composition that contains the target composition.");
          addSimContains("$id:" + comp.id, "$id:" + sourceItem.id);
          if (op.startFrame * comp.frameDuration >= comp.duration - 0.0000001)
            fail("INVALID_VALUE", "placeComp startFrame must be inside the comp duration.");
          if (op.above !== null) {
            aboveIdent = targetIdentity(op.above);
            if (own(deleted, aboveIdent))
              fail(
                "LAYER_NOT_FOUND",
                "The above layer was deleted or precomposed earlier in this batch."
              );
            if (own(op.above, "id")) {
              aboveLayer = project().layerByID(op.above.id);
              if (
                !aboveLayer ||
                !aboveLayer.containingComp ||
                aboveLayer.containingComp.id !== comp.id
              )
                fail("LAYER_NOT_FOUND", "The above layer is not in the target comp.");
              targets[aboveIdent] = aboveLayer;
            } else if (!own(targets, aboveIdent)) {
              fail("VALIDATION_FAILED", "Layer reference must be created before use.");
            }
          }
          placedComps["$" + op.ref] = sourceItem;
          if (compHoldsUserLayers(sourceItem)) userContent["$ref:" + op.ref] = true;
        }
        if (op.op === "placeItem") {
          if (typeof comp.layers.add !== "function")
            fail("UNSUPPORTED", "Native item placement is unavailable.");
          sourceItem = findProjectItemById(op.item.id);
          if (!sourceItem) fail("COMP_NOT_FOUND", "The requested project item does not exist.");
          if (sourceItem instanceof FolderItem)
            fail("INVALID_VALUE", "placeItem item must be footage or a composition, not a folder.");
          if (sourceItem instanceof CompItem) {
            if (sourceItem.id === comp.id)
              fail("UNSUPPORTED", "Cannot place a composition inside itself.");
            if (compContainsComp(sourceItem, comp.id))
              fail(
                "UNSUPPORTED",
                "Cannot place a composition that contains the target composition."
              );
            addSimContains("$id:" + comp.id, "$id:" + sourceItem.id);
          } else if (
            sourceItem instanceof FootageItem &&
            !sourceItem.hasVideo &&
            sourceItem.hasAudio &&
            op.position !== null
          ) {
            fail("INVALID_VALUE", "Audio-only items do not have a visual position.");
          }
          // A later setTimeRemap/freezeFrame needs a source with duration: a
          // comp or moving footage (stills and solids are single frames).
          placedTimed["$ref:" + op.ref] = sourceItemHasDuration(sourceItem);
          if (op.startFrame * comp.frameDuration >= comp.duration - 0.0000001)
            fail("INVALID_VALUE", "placeItem startFrame must be inside the comp duration.");
          if (op.above !== null) {
            aboveIdent = targetIdentity(op.above);
            if (own(deleted, aboveIdent))
              fail(
                "LAYER_NOT_FOUND",
                "The above layer was deleted or precomposed earlier in this batch."
              );
            if (own(op.above, "id")) {
              aboveLayer = project().layerByID(op.above.id);
              if (
                !aboveLayer ||
                !aboveLayer.containingComp ||
                aboveLayer.containingComp.id !== comp.id
              )
                fail("LAYER_NOT_FOUND", "The above layer is not in the target comp.");
              targets[aboveIdent] = aboveLayer;
            } else if (!own(targets, aboveIdent)) {
              fail("VALIDATION_FAILED", "Layer reference must be created before use.");
            }
          }
          placedItems["$" + op.ref] = sourceItem;
          if (sourceItem instanceof CompItem && compHoldsUserLayers(sourceItem))
            userContent["$ref:" + op.ref] = true;
        }
        if (
          op.op === "createNull" ||
          op.op === "createSolid" ||
          op.op === "createAdjustment" ||
          op.op === "createImage"
        ) {
          if (
            !boundedNumber(comp.pixelAspect, 0.01, 100) ||
            !boundedNumber(comp.duration, 0.000001, 10800)
          )
            fail("INVALID_VALUE", "Invalid native null/solid timing or pixel aspect.");
          if (
            (op.op === "createNull" && typeof comp.layers.addNull !== "function") ||
            ((op.op === "createSolid" || op.op === "createAdjustment") &&
              typeof comp.layers.addSolid !== "function")
          )
            fail("UNSUPPORTED", "Native null/solid creation is unavailable.");
          if (!originalItems) {
            if (project().numItems > contract.batch.limits.sourceInventory)
              fail("LIMIT_EXCEEDED", "Project exceeds the safe source-creation inventory limit.");
            originalItems = {};
            originalItems["$" + project().rootFolder.id] = true;
            for (j = 1; j <= project().numItems; j += 1)
              originalItems["$" + project().item(j).id] = true;
          }
        }
        if (op.op === "createCamera" || op.op === "createLight") {
          if (
            (op.op === "createCamera" && typeof comp.layers.addCamera !== "function") ||
            (op.op === "createLight" && typeof comp.layers.addLight !== "function")
          )
            fail("UNSUPPORTED", "Native camera/light creation is unavailable.");
          if (
            op.op === "createLight" &&
            (typeof LightType === "undefined" ||
              typeof LightType[contract.batch.lightTypes[op.type]] === "undefined")
          )
            fail("UNSUPPORTED", "This After Effects build lacks the requested light type.");
          if (
            op.op === "createCamera" &&
            op.oneNode === true &&
            (typeof AutoOrientType === "undefined" ||
              typeof AutoOrientType[contract.batch.autoOrient.off] === "undefined")
          )
            fail("UNSUPPORTED", "This After Effects build lacks one-node cameras.");
          // Cameras and lights are spatial layers: their transforms take
          // [x, y, z] and the 3D rotations exist.
          threeDState["$ref:" + op.ref] = true;
          // Option state later operations in this batch read: the light type,
          // the one-node flag and the falloff state (None until written).
          if (op.op === "createLight") {
            createdLightTypes["$ref:" + op.ref] = op.type;
            falloffState["$ref:" + op.ref] = { on: false };
          }
          if (op.op === "createCamera") {
            createdOneNode["$ref:" + op.ref] = op.oneNode === true;
          }
        }
        layerCount += 1;
        if (layerCount > contract.limits.inspectLayers)
          fail("LIMIT_EXCEEDED", "Created layers would exceed the comp state-fencing limit.");
        targets["$ref:" + op.ref] = null;
        if (op.op === "createImage" && op.like !== null) {
          likeIdent = targetIdentity(op.like);
          graph["$ref:" + op.ref] = own(graph, likeIdent) ? graph[likeIdent] : null;
          if (own(mattes, likeIdent)) mattes["$ref:" + op.ref] = mattes[likeIdent];
        } else {
          graph["$ref:" + op.ref] = null;
        }
        createdTypes["$ref:" + op.ref] = op.op;
        if (op.op === "createText") textLengths["$ref:" + op.ref] = op.text.length;
        vectorModels["$ref:" + op.ref] = createdVectorNodes(op);
        effectModels["$ref:" + op.ref] = [];
        maskModels["$ref:" + op.ref] = [];
        animatorModels["$ref:" + op.ref] = op.op === "createText" ? [] : null;
        if (op.op === "placeComp" || op.op === "placeItem") {
          var placedStart = op.startFrame * comp.frameDuration,
            placedDuration =
              sourceItem && typeof sourceItem.duration === "number" && sourceItem.duration > 0
                ? sourceItem.duration
                : comp.duration;
          timingModels["$ref:" + op.ref] = {
            startTime: placedStart,
            inPoint: placedStart,
            outPoint: placedStart + placedDuration,
            shift: 0
          };
        } else {
          timingModels["$ref:" + op.ref] = {
            startTime: 0,
            inPoint: 0,
            outPoint: comp.duration,
            shift: 0
          };
        }
        if (op.op === "createText") {
          fonts["$" + op.ref] = installedFont(op.style.font);
          if (own(op.style, "justify")) justifyEnum(op.style.justify);
        }
        continue;
      }
      if (op.op === "ownerAction") {
        if (!own(ownerActionHandlers, op.action))
          fail("UNSUPPORTED", 'Owner action "' + op.action + '" has no host handler.');
        // Checked before any write: a missing folder at execute time left
        // the plan's earlier operations applied.
        if (op.action === "autocarousel.create" && !AC_FFX_ROOT)
          fail("UNSUPPORTED", AC_FFX_MISSING);
        for (j = 0; j < op.targets.length; j += 1) {
          layer = resolve(op.targets[j]);
          // A 3D carousel switches its cards to 3D.
          identity = targetIdentity(op.targets[j]);
          if (
            op.action === "autocarousel.create" &&
            !(op.params && op.params.mode === "2D") &&
            !isThreeD(identity, layer)
          ) {
            threeDState[identity] = true;
            threeDSwitched[identity] = true;
          }
        }
        layerCount += 1;
        if (layerCount > contract.limits.inspectLayers)
          fail("LIMIT_EXCEEDED", "Created layers would exceed the comp state-fencing limit.");
        if (op.ref !== null) {
          targets["$ref:" + op.ref] = null;
          graph["$ref:" + op.ref] = null;
          createdTypes["$ref:" + op.ref] = "ownerAction";
          vectorModels["$ref:" + op.ref] = null;
          effectModels["$ref:" + op.ref] = "incomplete";
          maskModels["$ref:" + op.ref] = "incomplete";
          animatorModels["$ref:" + op.ref] = null;
          timingModels["$ref:" + op.ref] = {
            startTime: 0,
            inPoint: 0,
            outPoint: comp.duration,
            shift: 0
          };
        }
        continue;
      }
      if (op.op === "precompose") {
        if (typeof comp.layers.precompose !== "function")
          fail("UNSUPPORTED", "Native precompose is unavailable.");
        moved = {};
        for (j = 0; j < op.layers.length; j += 1) {
          layer = resolve(op.layers[j]);
          moved[targetIdentity(op.layers[j])] = true;
          if (
            own(userContent, targetIdentity(op.layers[j])) ||
            (targetIdentity(op.layers[j]).indexOf("$id:") === 0 &&
              layer &&
              (!ownedLayer(layer) || holdsUserLayers(layer)))
          )
            userContent["$ref:" + op.ref] = true;
        }
        for (key in mattes)
          if (
            own(mattes, key) &&
            !own(deleted, key) &&
            mattes[key] !== null &&
            (own(moved, key) || own(moved, mattes[key]))
          )
            fail(
              "UNSUPPORTED",
              "Precompose refuses layers with track matte links; remove the matte first."
            );
        // AE rewrites parent links crossing the moved set; require them to move together.
        for (key in graph)
          if (
            own(graph, key) &&
            !own(deleted, key) &&
            graph[key] !== null &&
            own(moved, key) !== own(moved, graph[key])
          )
            fail(
              "UNSUPPORTED",
              "Precompose would break a parent link with the remaining comp; detach it first."
            );
        if (op.moveAttributes === false) {
          // Leave all attributes: the single layer stays, keeps its ID and keys,
          // and becomes the precomp layer of the new comp. AE needs a layer with
          // its own source: text, shape and null layers have none.
          if (layer) {
            if (
              !layer.source ||
              layer.nullLayer === true ||
              (typeof TextLayer === "function" && layer instanceof TextLayer) ||
              (typeof ShapeLayer === "function" && layer instanceof ShapeLayer)
            )
              fail(
                "UNSUPPORTED",
                "precompose moveAttributes: false needs one layer with its own source."
              );
          } else if (!createdKindHasSource(createdTypes[targetIdentity(op.layers[0])]))
            fail(
              "UNSUPPORTED",
              "precompose moveAttributes: false needs one layer with its own source."
            );
          targets["$ref:" + op.ref] = layer;
          graph["$ref:" + op.ref] = graph[targetIdentity(op.layers[0])];
          createdTypes["$ref:" + op.ref] = "precompose";
          // The ref names the same native layer as the kept target: later
          // operations on it share the target's batch state.
          batchRefAliases["$ref:" + op.ref] = targetIdentity(op.layers[0]);
          // From here on the kept layer is a precomp layer, whatever it was.
          keptPrecomps[targetIdentity(op.layers[0])] = true;
          continue;
        }
        for (key in moved) if (own(moved, key)) deleted[key] = true;
        layerCount += 1 - op.layers.length;
        targets["$ref:" + op.ref] = null;
        graph["$ref:" + op.ref] = null;
        createdTypes["$ref:" + op.ref] = "precompose";
        vectorModels["$ref:" + op.ref] = null;
        effectModels["$ref:" + op.ref] = [];
        maskModels["$ref:" + op.ref] = [];
        animatorModels["$ref:" + op.ref] = null;
        timingModels["$ref:" + op.ref] = {
          startTime: 0,
          inPoint: 0,
          outPoint: comp.duration,
          shift: 0
        };
        continue;
      }
      if (op.op === "setLayerSwitches") {
        identity = targetIdentity(op.layer);
        if (own(deleted, identity))
          fail("LAYER_NOT_FOUND", "A layer was deleted or precomposed earlier in this batch.");
        if (own(op.layer, "id")) {
          layer = targetLayer(comp, op.layer, true, true);
          targets[identity] = layer;
        } else {
          if (!own(targets, identity)) fail("LAYER_NOT_FOUND", "Unknown created-layer reference.");
          layer = refLayer(identity);
        }
        if (own(lockedInPlan, identity))
          fail(
            "LAYER_LOCKED",
            "Setting locked: true must be the last operation on that layer in the plan."
          );
        if (isLayerLocked(identity, layer) && op.switches.locked !== false)
          fail(
            "LAYER_LOCKED",
            "The target layer is locked; unlock it with locked: false before editing."
          );
        if (layerKindOf(identity, layer) !== "av") {
          for (j = 0; j < contract.batch.layerSwitches.avOnly.length; j += 1)
            if (own(op.switches, contract.batch.layerSwitches.avOnly[j]))
              fail(
                "UNSUPPORTED",
                "motionBlur, collapseTransformation, adjustmentLayer, quality, solo and threeD require an AV layer."
              );
        }
        if (own(op.switches, "threeD")) {
          if (layer && layer.hasVideo === false)
            fail("UNSUPPORTED", "Audio-only layers have no 3D switch.");
          if (isThreeD(identity, layer) !== op.switches.threeD) {
            threeDSwitched[identity] = true;
            // AE resets auto-orientation when the switch goes off.
            if (!op.switches.threeD) {
              cameraFacing[identity] = false;
              autoOrientModes[identity] = "off";
            }
          }
          threeDState[identity] = op.switches.threeD;
        }
        if (
          own(op.switches, "quality") &&
          (typeof LayerQuality === "undefined" ||
            typeof LayerQuality[contract.batch.layerQualities[op.switches.quality]] ===
              "undefined" ||
            (layer && typeof layer.quality === "undefined"))
        )
          fail("UNSUPPORTED", "This After Effects build lacks the requested layer quality.");
        if (own(op.switches, "collapseTransformation")) {
          if (own(replacedSources, identity)) {
            if (!sourceItemCanCollapse(replacedSources[identity]))
              fail("UNSUPPORTED", "This layer does not support collapseTransformation.");
          } else if (layer) {
            if (typeof layer.canSetCollapseTransformation === "boolean") {
              if (!layer.canSetCollapseTransformation)
                fail("UNSUPPORTED", "This layer does not support collapseTransformation.");
            } else if (!(
              (layer.source && layer.source instanceof CompItem) ||
              (layer.source &&
                typeof SolidSource !== "undefined" &&
                layer.source.mainSource instanceof SolidSource &&
                !layer.nullLayer)
            ))
              fail("UNSUPPORTED", "This layer does not support collapseTransformation.");
          } else if (
            createdTypes[identity] === "createText" ||
            createdTypes[identity] === "createShape" ||
            createdTypes[identity] === "createImage" ||
            createdTypes[identity] === "createNull"
          ) {
            // AE 26.5: text/shape layers always collapse (canSet false); images
            // and nulls cannot; created solids and adjustment layers can.
            fail("UNSUPPORTED", "This layer does not support collapseTransformation.");
          } else if (createdTypes[identity] === "placeItem") {
            var placedSrc = own(placedItems, "$" + identity.substr(5))
              ? placedItems["$" + identity.substr(5)]
              : null;
            if (!sourceItemCanCollapse(placedSrc))
              fail("UNSUPPORTED", "This layer does not support collapseTransformation.");
          }
        }
        if (own(op.switches, "locked")) {
          if (op.switches.locked === false) lockedState[identity] = false;
          else if (op.switches.locked === true) {
            lockedState[identity] = true;
            lockedInPlan[identity] = true;
          }
        }
        continue;
      }
      if (op.op === "setCompSettings") {
        preflightCompSettings(comp, op);
        continue;
      }
      if (op.op === "replaceSource") {
        identity = targetIdentity(op.layer);
        layer = resolve(op.layer, true);
        replaceSourceItems["$" + i] = preflightReplaceSource(
          layer,
          op,
          comp,
          createdTypes[identity]
        );
        replacedSources[identity] = replaceSourceItems["$" + i];
        // A layer without its own name follows its new source's name, so the
        // replace renames it: guard the layer("old") quotes like a rename.
        if (
          layer &&
          layer.isNameSet === false &&
          !own(renameGuard.names, identity) &&
          String(layer.name) !== String(replaceSourceItems["$" + i].name)
        )
          checkRenameExpressions(
            renameGuard,
            { layer: op.layer, name: String(replaceSourceItems["$" + i].name) },
            i,
            identity,
            layer,
            comp,
            expressionModels,
            deleted,
            "This replaceSource"
          );
        placedTimed[identity] = sourceItemHasDuration(replaceSourceItems["$" + i]);
        if (replaceSourceItems["$" + i] instanceof CompItem) {
          addSimContains("$id:" + comp.id, "$id:" + replaceSourceItems["$" + i].id);
          if (compHoldsUserLayers(replaceSourceItems["$" + i])) userContent[identity] = true;
        }
        continue;
      }
      if (op.op === "addMarkers" || op.op === "removeOwnedMarkers") {
        if (own(op.target, "comp")) {
          identity = "$comp";
          layer = null;
        } else {
          identity = targetIdentity(op.target.layer);
          layer = resolve(op.target.layer, true);
        }
        if (!own(markerModels, identity)) {
          markerModels[identity] = [];
          if (own(op.target, "comp"))
            markerModels[identity] = nativeMarkerModel(markerProperty(comp, null), 0);
          else if (layer) {
            property = 0;
            if (own(timingModels, identity)) property = timingModels[identity].shift;
            markerModels[identity] = nativeMarkerModel(markerProperty(comp, layer), property);
          }
        }
        // Marker key times on stretched layers are not modelled: refuse them,
        // also on a clone and after a stretch earlier in this batch.
        if (own(op.target, "layer")) {
          if (!layer) layer = refLayer(identity);
          if (
            (layer && layer.stretch !== 100) ||
            (own(timingModels, identity) &&
              timingModels[identity].stretched === true &&
              timingModels[identity].stretch !== 100)
          )
            fail("UNSUPPORTED", "Markers on time-stretched layers are unsupported.");
        }
        preflightMarkerOperation(op, comp, markerModels[identity]);
        continue;
      }
      // Created refs have no native layer yet for the copy preflights to test.
      if (op.op === "copyAnimation" || op.op === "copyEffects") {
        copyEnds = [op.from].concat(op.to);
        for (j = 0; j < copyEnds.length; j += 1)
          if (
            own(copyEnds[j], "ref") &&
            layerKindOf(targetIdentity(copyEnds[j]), refLayer(targetIdentity(copyEnds[j]))) !== "av"
          )
            fail("UNSUPPORTED", "Copy operations refuse cameras and lights.");
      }
      if (op.op === "copyAnimation") {
        refuseSwitchedCopy(op.from);
        if (op.to instanceof Array)
          for (j = 0; j < op.to.length; j += 1) refuseSwitchedCopy(op.to[j]);
        else
          for (key in threeDSwitched)
            if (own(threeDSwitched, key))
              fail(
                "VALIDATION_FAILED",
                "The 3D switch changed earlier in this plan; copyAnimation by name pattern in a later plan."
              );
        runCopyAnimation(
          op,
          comp,
          targets,
          origins,
          deleted,
          compSelections,
          timingModels,
          copyKeyBudgets,
          copiedProps,
          false,
          lockedState,
          markerModels,
          models,
          keyStates
        );
        continue;
      }
      if (op.op === "copyEffects") {
        if (installed === null) installed = installedEffects();
        runCopyEffects(
          op,
          comp,
          targets,
          origins,
          deleted,
          compSelections,
          effectModels,
          null,
          timingModels,
          copyKeyBudgets,
          effectOpsState,
          installed,
          copiedEffects,
          false,
          lockedState
        );
        continue;
      }
      if (op.op === "recolor") {
        runRecolor(
          op,
          comp,
          targets,
          deleted,
          compSelections,
          recolorChangedIds,
          false,
          lockedState
        );
        continue;
      }
      if (op.op === "align" || op.op === "distribute") {
        if (op.frame * comp.frameDuration >= comp.duration - 0.0000001)
          fail("INVALID_VALUE", op.op + " frame must be inside the comp duration.");
        for (j = 0; j < op.layers.length; j += 1) {
          if (hasCopiedPlacement(copiedProps, targetIdentity(op.layers[j])))
            fail(
              "VALIDATION_FAILED",
              "Cannot run " +
                op.op +
                " on a layer written by copyAnimation in the same plan; split into a later plan."
            );
        }
        for (j = 0; j < op.layers.length; j += 1)
          if (own(separatedInPlan, targetIdentity(op.layers[j])))
            fail(
              "VALIDATION_FAILED",
              "Position separation changed earlier in this plan; " +
                op.op +
                " it in a later plan after inspecting again."
            );
        preflightLayout(op, comp, resolve, graph, createdTypes, origins, expressionModels);
        continue;
      }
      if (op.op === "fitFont") {
        if (op.frame * comp.frameDuration >= comp.duration - 0.0000001)
          fail("INVALID_VALUE", "fitFont frame must be inside the comp duration.");
        fonts["$op:" + i] = installedFont(op.font);
        for (j = 0; j < op.layers.length; j += 1) {
          refuseCameraFacing(op.layers[j], "fitFont");
          refuseAlongPath(op.layers[j], "fitFont", models, expressionModels);
          if (hasCopiedPlacement(copiedProps, targetIdentity(op.layers[j])))
            fail(
              "VALIDATION_FAILED",
              "Cannot run fitFont on a layer written by copyAnimation in the same plan; split into a later plan."
            );
        }
        preflightFitFont(
          op,
          comp,
          targets,
          createdTypes,
          deleted,
          models,
          expressionModels,
          lockedState
        );
        continue;
      }
      identity = targetIdentity(op.layer);
      layer = resolve(op.layer, cameraLightEditAllowed(op));
      if (op.op === "offsetKeys" || op.op === "scaleKeyTiming") {
        if (op.properties && op.properties.length > 0) {
          for (j = 0; j < op.properties.length; j += 1) {
            if (hasCopiedProp(copiedProps, identity, op.properties[j].join("/")))
              fail(
                "VALIDATION_FAILED",
                "Cannot retime a property written by copyAnimation in the same plan; split into a later plan."
              );
          }
        } else if (hasCopiedLayer(copiedProps, identity)) {
          fail(
            "VALIDATION_FAILED",
            "Cannot retime a layer written by copyAnimation in the same plan; split into a later plan."
          );
        }
        retimeTargets(layer, op, comp);
        continue;
      }
      if (op.op === "setTimeRemap" || op.op === "freezeFrame") {
        preflightTimeRemap(
          layer,
          op,
          comp,
          createdTypes[identity],
          placedTimed[identity] === true,
          own(replacedSources, identity)
        );
        // A later stretch in the same batch must know AE derives a remapped
        // layer's duration from its keys.
        remapOn[identity] = op.op === "freezeFrame" || op.enabled === true;
        continue;
      }
      if (op.op === "setTimeStretch") {
        var stretchModel = timingModels[identity],
          stretchFrom = 100,
          stretchBar;
        if (stretchModel && typeof stretchModel.stretch === "number")
          stretchFrom = stretchModel.stretch;
        else if (layer && typeof layer.stretch === "number") stretchFrom = layer.stretch;
        // A same-plan setTimeRemap/freezeFrame decides the remap state.
        if (
          own(remapOn, identity)
            ? remapOn[identity] === true
            : !!(layer && layer.timeRemapEnabled === true)
        )
          fail(
            "UNSUPPORTED",
            "A time-remapped layer cannot be stretched: AE takes its duration from the remap keys. Reset Time Remapping first."
          );
        if (!stretchModel)
          stretchModel = {
            startTime: layer ? layer.startTime : 0,
            inPoint: layer ? layer.inPoint : 0,
            outPoint: layer ? layer.outPoint : comp.duration,
            shift: 0
          };
        if (!stretchFrom)
          fail("UNSUPPORTED", "Native layer stretch is 0, which AE cannot rescale from.");
        // Native stretch moves existing keys, so key models built earlier in this
        // batch would go stale.
        for (propertyIdentity in models)
          if (
            own(models, propertyIdentity) &&
            propertyIdentity.indexOf(identity + "/") === 0 &&
            models[propertyIdentity].length > 0
          )
            fail(
              "UNSUPPORTED",
              "Stretch a layer before editing its keys in the same batch, or use separate plans."
            );
        // The bar keeps its earlier edge and scales by |new| / |old|; the native
        // start AE ends at is not modelled, so later timing edits of this layer
        // in the same batch refuse (nextBatchTiming).
        stretchBar = stretchedBar(
          stretchModel.inPoint,
          stretchModel.outPoint,
          stretchFrom,
          op.percent
        );
        timingModels[identity] = {
          startTime: stretchModel.startTime,
          inPoint: stretchBar.inPoint,
          outPoint: stretchBar.outPoint,
          shift: stretchModel.shift,
          stretch: op.percent,
          stretched: true
        };
        continue;
      }
      if (op.op === "convertToShapes") {
        // D35: resolve the one whitelisted command now; 0 (not found, e.g. a
        // localized AE) refuses UNSUPPORTED before any mutation.
        if (own(keptPrecomps, identity))
          fail(
            "UNSUPPORTED",
            "convertToShapes cannot convert a layer an earlier precompose (moveAttributes: false) turned into a precomp layer."
          );
        preflightConvertToShapes(
          layer,
          op,
          comp,
          identity,
          i,
          createdTypes,
          convertCommands,
          replacedSources,
          placedItems
        );
        layerCount += 1;
        if (layerCount > contract.limits.inspectLayers)
          fail("LIMIT_EXCEEDED", "Created layers would exceed the comp state-fencing limit.");
        if (op.ref !== null) {
          // The new shape layer has no native object yet and is not the
          // source layer: model it like the core does (source timing, no
          // effects/masks/animators, unknown vector contents).
          timing = timingModels[identity];
          if (!timing)
            timing = layer
              ? { startTime: layer.startTime, inPoint: layer.inPoint, outPoint: layer.outPoint }
              : { startTime: 0, inPoint: 0, outPoint: comp.duration };
          targets["$ref:" + op.ref] = null;
          origins["$ref:" + op.ref] = null;
          lockedState["$ref:" + op.ref] = false;
          graph["$ref:" + op.ref] = graph[identity];
          createdTypes["$ref:" + op.ref] = "createShape";
          threeDState["$ref:" + op.ref] = isThreeD(identity, layer);
          vectorModels["$ref:" + op.ref] = null;
          effectModels["$ref:" + op.ref] = [];
          maskModels["$ref:" + op.ref] = [];
          animatorModels["$ref:" + op.ref] = null;
          timingModels["$ref:" + op.ref] = {
            startTime: timing.startTime,
            inPoint: timing.inPoint,
            outPoint: timing.outPoint,
            shift: 0
          };
        }
        continue;
      }
      if (op.op === "createShape" && op.shape === "star") {
        if (op.innerRadius > op.outerRadius)
          batchFail("INVALID_VALUE", "createShape star innerRadius cannot exceed outerRadius.", i);
      }
      if (op.op === "createShape" && op.shape === "path") {
        if (own(op, "geometry") === own(op, "contours"))
          batchFail(
            "INVALID_VALUE",
            "createShape path requires exactly one of geometry or contours.",
            i
          );
        if (own(op, "geometry")) {
          var geometryIssue = shapeGeometryProblemText(op.geometry);
          if (geometryIssue !== null) batchFail("INVALID_VALUE", geometryIssue, i);
        }
        if (own(op, "contours")) validateContours(op.contours, i);
        if (own(op, "fillRule") && !batchField(op.fillRule, "fillRule"))
          batchFail("INVALID_VALUE", "Invalid fillRule for createShape.", i);
      }
      if (op.op === "setShapeGeometry") validateShapeGeometryPatch(op.geometry, i);
      if (op.op === "setGradient" || op.op === "addGradientFill" || op.op === "addGradientStroke")
        validateGradientPatch(op.gradient, gradientAddKind(op.op), i);
      if (op.op === "setExpression") {
        if (op.effect === null && hasCopiedProp(copiedProps, identity, op.property.join("/")))
          fail(
            "VALIDATION_FAILED",
            "Cannot edit a property written by copyAnimation in the same plan; split into a later plan."
          );
        if (op.effect === null) {
          // Option expressions: static options take none; kind and light-type
          // visibility refuse like the property operations.
          option = optionSpec(op.property);
          if (option !== null) {
            if (own(option, "static") && option["static"] === true)
              fail(
                "UNSUPPORTED",
                option.path[1] + " takes no expression; set it as a static value."
              );
            preflightOption(op, option, identity, layer);
          } else checkTransformShown(op.property, identity, layer);
        }
        if (op.effect !== null) {
          if (own(copiedEffects, identity))
            fail(
              "VALIDATION_FAILED",
              "Cannot edit effects on a layer written by copyEffects in the same plan; split into a later plan."
            );
          effectModels[identity] = ensureEffectModel(effectModels, identity, layer);
          if (typeof effectModels[identity] === "string")
            fail(
              "UNSUPPORTED",
              "The effects of this layer are not modelled; inspect it after the plan."
            );
        }
        preflightExpression(
          op,
          // A same-plan duplicate reads its unchanged native origin, like other models.
          !layer && op.effect === null && own(origins, identity) ? origins[identity] : layer,
          op.effect === null ? null : effectModels[identity],
          expressionModels,
          identity,
          isThreeD(identity, layer),
          op.effect === null && option !== null && optionShownInPlan(option, identity, layer)
        );
        continue;
      }
      if (listed(contract.batch.effectOperations, op.op)) {
        if (own(copiedEffects, identity))
          fail(
            "VALIDATION_FAILED",
            "Cannot edit effects on a layer written by copyEffects in the same plan; split into a later plan."
          );
        effectOpsState.count += 1;
        if (effectOpsState.count > contract.batch.limits.effectOperations)
          fail("LIMIT_EXCEEDED", "Too many effect operations in one batch.");
        effectModels[identity] = ensureEffectModel(effectModels, identity, layer);
        if (
          installed === null &&
          (op.op === "addEffect" || (op.op === "applyPreset" && op.keep !== null))
        )
          installed = installedEffects();
        preflightEffect(
          op,
          effectModels[identity],
          layer,
          comp,
          { targets: targets },
          deleted,
          installed,
          expressionModels,
          identity
        );
        continue;
      }
      if (listed(contract.batch.maskOperations, op.op)) {
        maskModels[identity] = ensureMaskModel(maskModels, identity, op, layer, origins);
        preflightMask(op, maskModels[identity], layer, comp);
        continue;
      }
      if (listed(contract.batch.textAnimatorOperations, op.op)) {
        animatorModels[identity] = ensureAnimatorModel(
          animatorModels,
          identity,
          op,
          layer,
          origins
        );
        preflightTextAnimator(op, animatorModels[identity], layer, comp);
        continue;
      }
      if (op.op === "duplicate") {
        if (layer && typeof layer.duplicate !== "function")
          fail("UNSUPPORTED", "Native layer duplication is unavailable.");
        layerCount += 1;
        if (layerCount > contract.limits.inspectLayers)
          fail("LIMIT_EXCEEDED", "Created layers would exceed the comp state-fencing limit.");
        cloneIdentity = "$ref:" + op.ref;
        targets[cloneIdentity] = null;
        origins[cloneIdentity] = layer;
        lockedState[cloneIdentity] = false;
        if (
          own(userContent, identity) ||
          (identity.indexOf("$id:") === 0 && holdsUserLayers(layer))
        )
          userContent[cloneIdentity] = true;
        graph[cloneIdentity] = graph[identity];
        if (own(mattes, identity)) mattes[cloneIdentity] = mattes[identity];
        createdTypes[cloneIdentity] = createdTypes[identity];
        threeDState[cloneIdentity] = isThreeD(identity, layer);
        if (own(threeDSwitched, identity)) threeDSwitched[cloneIdentity] = true;
        if (own(cameraFacing, identity)) cameraFacing[cloneIdentity] = cameraFacing[identity];
        if (own(autoOrientModes, identity))
          autoOrientModes[cloneIdentity] = autoOrientModes[identity];
        if (own(createdLightTypes, identity))
          createdLightTypes[cloneIdentity] = createdLightTypes[identity];
        if (own(createdOneNode, identity)) createdOneNode[cloneIdentity] = createdOneNode[identity];
        if (own(falloffState, identity))
          falloffState[cloneIdentity] = { on: falloffState[identity].on };
        if (own(falloffWritten, identity)) falloffWritten[cloneIdentity] = true;
        if (layer instanceof TextLayer) createdTypes[cloneIdentity] = "createText";
        if (own(textLengths, identity)) textLengths[cloneIdentity] = textLengths[identity];
        if (own(textKeyed, identity)) textKeyed[cloneIdentity] = true;
        if (own(separatedInPlan, identity)) separatedInPlan[cloneIdentity] = true;
        if (own(remapOn, identity)) remapOn[cloneIdentity] = remapOn[identity];
        if (own(placedTimed, identity)) placedTimed[cloneIdentity] = placedTimed[identity];
        if (own(replacedSources, identity))
          replacedSources[cloneIdentity] = replacedSources[identity];
        if (own(keptPrecomps, identity)) keptPrecomps[cloneIdentity] = true;
        if (own(copiedEffects, identity)) copiedEffects[cloneIdentity] = true;
        for (key in copiedProps)
          if (own(copiedProps, key) && key.indexOf(identity + "/") === 0)
            copiedProps[cloneIdentity + key.substr(identity.length)] = true;
        // Without an ordered model, the clone reads its unchanged native origin.
        for (key in expressionModels)
          if (own(expressionModels, key) && key.indexOf(identity + "/") === 0)
            expressionModels[cloneIdentity + key.substr(identity.length)] = expressionModels[key];
        if (own(vectorModels, identity))
          vectorModels[cloneIdentity] = copyVectorNodes(vectorModels[identity]);
        if (own(markerModels, identity))
          markerModels[cloneIdentity] = copyMarkerModel(markerModels[identity]);
        // Copied effects are addressable by later addEffect refs only.
        // An unmodelled ("incomplete") or preset-sealed stack stays so on the clone.
        if (own(effectModels, identity) && typeof effectModels[identity] === "string")
          effectModels[cloneIdentity] = effectModels[identity];
        else if (own(effectModels, identity)) {
          effectModels[cloneIdentity] = [];
          for (j = 0; j < effectModels[identity].length; j += 1)
            effectModels[cloneIdentity][j] = {
              token: "-",
              matchName: effectModels[identity][j].matchName,
              nativeIndex: 0
            };
          if (effectModels[identity].sealed) effectModels[cloneIdentity].sealed = true;
        }
        // Copied masks are addressable by later addMask refs only.
        if (own(maskModels, identity)) {
          if (typeof maskModels[identity] === "string" || maskModels[identity] === null)
            maskModels[cloneIdentity] = maskModels[identity];
          else maskModels[cloneIdentity] = copyMaskSlotsForClone(maskModels[identity]);
        }
        // Copied animators are addressable by later addTextAnimator refs only.
        if (own(animatorModels, identity)) {
          if (typeof animatorModels[identity] === "string" || animatorModels[identity] === null)
            animatorModels[cloneIdentity] = animatorModels[identity];
          else animatorModels[cloneIdentity] = copyAnimatorSlotsForClone(animatorModels[identity]);
        }
        timing = timingModels[identity];
        if (!timing)
          timing = {
            startTime: layer.startTime,
            inPoint: layer.inPoint,
            outPoint: layer.outPoint,
            shift: 0
          };
        timingModels[cloneIdentity] = {
          startTime: timing.startTime,
          inPoint: timing.inPoint,
          outPoint: timing.outPoint,
          shift: timing.shift
        };
        if (typeof timing.stretch === "number")
          timingModels[cloneIdentity].stretch = timing.stretch;
        if (timing.stretched === true) timingModels[cloneIdentity].stretched = true;
        for (propertyIdentity in models)
          if (own(models, propertyIdentity) && propertyIdentity.indexOf(identity + "/") === 0) {
            key = cloneIdentity + propertyIdentity.substr(identity.length);
            models[key] = models[propertyIdentity].slice(0);
            keyStates[key] = copyBatchKeyStates(keyStates[propertyIdentity]);
          }
        continue;
      }
      if (op.op === "setParent") {
        if (op.keep === "values" && layer && typeof layer.setParentWithJump !== "function")
          fail("UNSUPPORTED", "Native local-preserving parenting is unavailable.");
        parent = null;
        if (op.parent !== null) {
          resolve(op.parent, true);
          parent = targetIdentity(op.parent);
        }
        ancestor = parent;
        for (j = 0; ancestor !== null; j += 1) {
          if (ancestor === identity || j > contract.limits.inspectLayers)
            fail("INVALID_VALUE", "Parenting would create a cycle.");
          if (!own(graph, ancestor))
            fail("LAYER_NOT_FOUND", "Parent hierarchy is missing from the comp.");
          ancestor = graph[ancestor];
        }
        graph[identity] = parent;
        continue;
      }
      if (op.op === "centerAnchor") {
        if (op.frame * comp.frameDuration >= comp.duration - 0.0000001)
          fail("INVALID_VALUE", "centerAnchor frame must be inside the comp duration.");
        if (hasCopiedPlacement(copiedProps, identity))
          fail(
            "VALIDATION_FAILED",
            "Cannot run centerAnchor on a layer written by copyAnimation in the same plan; split into a later plan."
          );
        refuseCameraFacing(op.layer, "centerAnchor");
        refuseAlongPath(op.layer, "centerAnchor", models, expressionModels);
        preflightCenterAnchor(layer, identity, models, expressionModels);
        continue;
      }
      if (op.op === "delete") {
        if (identity.indexOf("$id:") === 0 && layer && !ownedLayer(layer))
          fail("UNSUPPORTED", "Delete requires a complete current-version ownership marker.");
        if (
          own(userContent, identity) ||
          (identity.indexOf("$id:") === 0 && holdsUserLayers(layer))
        )
          fail("UNSUPPORTED", "Delete refuses a precomp layer whose comp holds user layers.");
        if (layer && typeof layer.remove !== "function")
          fail("UNSUPPORTED", "Layer deletion is unavailable.");
        for (key in graph)
          if (own(graph, key) && !own(deleted, key) && graph[key] === identity)
            fail(
              "INVALID_VALUE",
              "Explicitly detach or delete children before deleting their parent."
            );
        for (key in mattes)
          if (own(mattes, key) && !own(deleted, key) && mattes[key] === identity)
            fail(
              "INVALID_VALUE",
              "Remove the track matte from layers using this one before deleting it."
            );
        deleted[identity] = true;
        layerCount -= 1;
        continue;
      }
      if (op.op === "setTiming") {
        if (!own(timingModels, identity))
          timingModels[identity] = {
            startTime: layer.startTime,
            inPoint: layer.inPoint,
            outPoint: layer.outPoint,
            shift: 0
          };
        timing = nextBatchTiming(timingModels[identity], op.timing, comp);
        timing.shift = timingModels[identity].shift + timing.delta;
        timingModels[identity] = timing;
        // Native start changes move layer markers along with the keys.
        if (own(markerModels, identity))
          for (j = 0; j < markerModels[identity].length; j += 1)
            markerModels[identity][j].time += timing.delta;
        for (propertyIdentity in models)
          if (own(models, propertyIdentity) && propertyIdentity.indexOf(identity + "/") === 0) {
            for (j = 0; j < models[propertyIdentity].length; j += 1)
              models[propertyIdentity][j] += timing.delta;
            for (j = 0; j < keyStates[propertyIdentity].length; j += 1)
              keyStates[propertyIdentity][j].time += timing.delta;
          }
        continue;
      }
      if (op.op === "rename") {
        checkRenameExpressions(
          renameGuard,
          op,
          i,
          identity,
          layer,
          comp,
          expressionModels,
          deleted
        );
        continue;
      }
      if (op.op === "setLayerEnabled" || op.op === "setGuideLayer") continue;
      if (op.op === "setLayerStyle") {
        preflightLayerStyle(layer, op);
        continue;
      }
      if (op.op === "setBlendMode") {
        if (
          typeof BlendingMode === "undefined" ||
          typeof BlendingMode[contract.batch.blendModes[op.mode]] === "undefined" ||
          (layer && typeof layer.blendingMode === "undefined")
        )
          fail("UNSUPPORTED", "This After Effects build lacks the requested blending mode.");
        continue;
      }
      if (op.op === "setTrackMatte") {
        if (
          typeof TrackMatteType === "undefined" ||
          (layer &&
            (typeof layer.setTrackMatte !== "function" ||
              typeof layer.removeTrackMatte !== "function"))
        )
          fail("UNSUPPORTED", "Native track matte links are unavailable.");
        parent = null;
        if (op.matte !== null) {
          if (typeof TrackMatteType[contract.batch.matteTypes[op.type]] === "undefined")
            fail("UNSUPPORTED", "This After Effects build lacks the requested matte type.");
          resolve(op.matte);
          parent = targetIdentity(op.matte);
          ancestor = parent;
          for (j = 0; ancestor !== null; j += 1) {
            if (ancestor === identity || j > contract.limits.inspectLayers)
              fail("INVALID_VALUE", "Track mattes would form a cycle.");
            ancestor = own(mattes, ancestor) ? mattes[ancestor] : null;
          }
        }
        mattes[identity] = parent;
        continue;
      }
      if (
        op.op === "setFill" ||
        op.op === "addFill" ||
        op.op === "setStroke" ||
        op.op === "addStroke" ||
        op.op === "setRoundness" ||
        op.op === "setShapeGeometry" ||
        op.op === "setShapeExpression" ||
        op.op === "setGradient" ||
        op.op === "addGradientFill" ||
        op.op === "addGradientStroke" ||
        op.op === "setTrimPaths" ||
        op.op === "addTrimPaths" ||
        op.op === "addShapeModifier" ||
        op.op === "setShapeModifier" ||
        op.op === "removeShapeModifier"
      ) {
        if (!own(vectorModels, identity)) {
          if (!layer) fail("UNSUPPORTED", "Vector edits require a shape layer.");
          vectorModels[identity] = nativeVectorNodes(layer);
        }
        if (vectorModels[identity] === null)
          fail("UNSUPPORTED", "Vector edits require a shape layer.");
        if (op.op === "setRoundness") preflightRoundness(vectorModels[identity], op);
        else if (op.op === "setShapeGeometry")
          preflightShapeGeometry(vectorModels[identity], op, comp);
        else if (op.op === "setShapeExpression")
          preflightShapeExpression(vectorModels[identity], op);
        else if (
          op.op === "setGradient" ||
          op.op === "addGradientFill" ||
          op.op === "addGradientStroke"
        )
          preflightGradient(vectorModels[identity], op, comp);
        else if (op.op === "setTrimPaths" || op.op === "addTrimPaths")
          preflightTrim(vectorModels[identity], op, comp);
        else if (listed(contract.batch.shapeModifierOperations, op.op))
          preflightShapeModifier(vectorModels[identity], op, comp);
        else preflightPaint(vectorModels[identity], op, comp);
        continue;
      }
      if (op.op === "setOrder") {
        if (op.index > layerCount)
          fail("INVALID_VALUE", "Order index exceeds the live layer count at this operation.");
        if (
          layer &&
          (typeof layer.moveBefore !== "function" || typeof layer.moveAfter !== "function")
        )
          fail("UNSUPPORTED", "Native layer reordering is unavailable.");
        continue;
      }
      if (
        op.op === "setText" ||
        op.op === "setTextStyle" ||
        op.op === "setTextKeys" ||
        op.op === "setTextRangeStyle"
      ) {
        if (layer) {
          if (op.op === "setTextKeys") targetTextSource(layer);
          else targetText(layer);
        } else if (createdTypes[identity] !== "createText")
          fail("UNSUPPORTED", "Text edits require a text layer.");
        // Source Text keyed earlier in this batch refuses static edits like
        // natively keyed Source Text does.
        if (op.op === "setTextKeys") textKeyed[identity] = true;
        else if (own(textKeyed, identity))
          fail("INVALID_VALUE", "Static text edits refuse keyed Source Text.");
        if (op.op === "setTextStyle" || op.op === "setTextRangeStyle") {
          if (own(op.style, "font")) fonts["$op:" + i] = installedFont(op.style.font);
          if (own(op.style, "justify")) justifyEnum(op.style.justify);
        }
        if (op.op === "setTextKeys")
          for (j = 0; j < op.keys.length; j += 1) frameTime(comp, op.keys[j].frame);
        if (op.op === "setText") textLengths[identity] = op.text.length;
        if (op.op === "setTextRangeStyle") {
          if (!own(textLengths, identity) && layer)
            textLengths[identity] = targetText(layer).value.text.length;
          if (own(textLengths, identity)) textRangeBounds(op, textLengths[identity]);
        }
        continue;
      }
      // Stage 17 item 4 (D27): layer-level transform control.
      if (op.op === "setSeparateDimensions") {
        checkTransformShown(["ADBE Transform Group", "ADBE Position"], identity, layer);
        preflightSeparateDimensions(op, layer, identity, separatedInPlan);
        continue;
      }
      if (op.op === "setAutoOrient") {
        preflightAutoOrient(op, isThreeD(identity, layer));
        cameraFacing[identity] = op.mode === "towardCamera";
        autoOrientModes[identity] = op.mode;
        continue;
      }
      property = null;
      // D27: after an in-batch separation, Position edits need a later plan
      // (native key migration across dimensions is not modelled).
      if (
        own(separatedInPlan, identity) &&
        (op.path[1] === "ADBE Position" ||
          op.path[1] === "ADBE Position_0" ||
          op.path[1] === "ADBE Position_1" ||
          op.path[1] === "ADBE Position_2")
      )
        fail(
          "VALIDATION_FAILED",
          "Position separation changed earlier in this plan; edit Position in a later plan after inspecting again."
        );
      if (hasCopiedProp(copiedProps, identity, op.path.join("/")))
        fail(
          "VALIDATION_FAILED",
          "Cannot edit a property written by copyAnimation in the same plan; split into a later plan."
        );
      if (own(expressionModels, identity + "/" + op.path.join("/")))
        if (expressionModels[identity + "/" + op.path.join("/")])
          fail("UNSUPPORTED", "Expression-driven properties are not writable.");
      requireThreeDPath(op.path, isThreeD(identity, layer));
      option = optionSpec(op.path);
      if (option !== null) preflightOption(op, option, identity, layer);
      else checkTransformShown(op.path, identity, layer);
      if (layer)
        property = targetProperty(
          layer,
          op.path,
          op.op !== "setProperty",
          expressionModels[identity + "/" + op.path.join("/")] === false,
          option !== null && optionShownInPlan(option, identity, layer)
        );
      checkValueLength(op, isThreeD(identity, layer));
      // Same-plan falloff writes update the modeled state for later falloff
      // option checks (a keyed falloff counts when any key is above 1).
      if (option !== null && option.path[1] === "ADBE Light Falloff Type") {
        if (!own(falloffState, identity))
          falloffState[identity] = { on: falloffIsOn(identity, layer) };
        if (op.op === "setProperty") falloffState[identity].on = op.value > 1;
        // AE keeps the value at the current time when the last key goes, which
        // is not modelled: refuse the falloff options until the next write.
        else if (op.op === "removeKeyframes") falloffState[identity].on = false;
        else if (op.op === "setKeyframes") {
          if (op.replace === true) falloffState[identity].on = false;
          for (j = 0; j < op.keys.length; j += 1)
            if (op.keys[j].value > 1) falloffState[identity].on = true;
        }
        falloffWritten[identity] = true;
      }
      timing = timingModels[identity];
      identity += "/" + op.path.join("/");
      if (!own(models, identity)) {
        times = [];
        states = [];
        if (property) {
          if (property.numKeys > contract.limits.inspectKeys)
            fail("LIMIT_EXCEEDED", "Property has too many keys for safe preflight.");
          if (timing && timing.stretched === true && property.numKeys > 0)
            fail(
              "UNSUPPORTED",
              "Keys of a layer stretched earlier in the same batch are unsupported; edit them in a separate plan."
            );
          for (j = 1; j <= property.numKeys; j += 1) {
            if (spatialValue(property) && property.keyRoving(j))
              fail("UNSUPPORTED", "Roving keys are unsupported.");
            time = 0;
            if (timing) time = timing.shift;
            times[times.length] = property.keyTime(j) + time;
            state = nativeKeyState(property, j);
            if (state) {
              state.time += time;
              states[states.length] = state;
            }
          }
        }
        models[identity] = times;
        keyStates[identity] = states;
      }
      times = models[identity];
      if (op.op === "setProperty" && times.length > 0)
        fail("INVALID_VALUE", "Explicitly remove existing keys before assigning a static value.");
      if (op.op === "setKeyframes") {
        // D27: replace removes every existing key before the new keys land.
        if (op.replace === true) {
          times.length = 0;
          keyStates[identity] = [];
        }
        for (j = 0; j < op.keys.length; j += 1) {
          if (
            op.keys[j].interpolation === "bezier" &&
            (typeof KeyframeEase !== "function" ||
              (property &&
                (typeof property.setTemporalEaseAtKey !== "function" ||
                  typeof property.setTemporalAutoBezierAtKey !== "function" ||
                  typeof property.setTemporalContinuousAtKey !== "function")))
          )
            fail("UNSUPPORTED", "Native temporal easing is unavailable.");
          time = frameTime(comp, op.keys[j].frame);
          if (timeIndex(times, time) < 0) times[times.length] = time;
          if (times.length > contract.limits.inspectKeys)
            fail("LIMIT_EXCEEDED", "Resulting property exceeds the key inspection limit.");
        }
        for (j = 0; j < op.keys.length; j += 1)
          validateTemporalSpeedNeighbors(times, frameTime(comp, op.keys[j].frame), op.keys[j]);
      }
      if (op.op === "removeKeyframes")
        for (j = 0; j < op.frames.length; j += 1) {
          time = frameTime(comp, op.frames[j]);
          index = timeIndex(times, time);
          if (index < 0) fail("INVALID_VALUE", "No key exists at a requested removal frame.");
          times.splice(index, 1);
        }
      // D27: setKeyEase re-eases existing keys; every named frame must have a key.
      if (op.op === "setKeyEase") {
        if (times.length === 0) fail("INVALID_VALUE", "The property has no keys to re-ease.");
        if (op.frames !== null)
          for (j = 0; j < op.frames.length; j += 1) {
            time = frameTime(comp, op.frames[j]);
            if (timeIndex(times, time) < 0)
              fail("INVALID_VALUE", "No key exists at a requested setKeyEase frame.");
          }
        if (
          op.ease.interpolation === "bezier" &&
          (typeof KeyframeEase !== "function" ||
            (property &&
              (typeof property.setTemporalEaseAtKey !== "function" ||
                typeof property.setTemporalAutoBezierAtKey !== "function" ||
                typeof property.setTemporalContinuousAtKey !== "function")))
        )
          fail("UNSUPPORTED", "Native temporal easing is unavailable.");
        for (j = 0; j < times.length; j += 1)
          if (keyWritten(op, comp, times[j]))
            validateTemporalSpeedNeighbors(times, times[j], op.ease);
      }
      if (op.op === "setKeyframes" || op.op === "removeKeyframes" || op.op === "setKeyEase")
        updateKeyStates(keyStates[identity], op, comp, times);
    } catch (error) {
      error.operationIndex = i;
      throw error;
    }
  }
  // Keep every original selection ID until execution finishes. A scheduled
  // delete may never run after a partial failure; filter actual survivors then.
  return {
    comp: comp,
    targets: targets,
    originalLayers: originalLayers,
    fonts: fonts,
    placedComps: placedComps,
    placedItems: placedItems,
    replaceSourceItems: replaceSourceItems,
    selections: selections,
    compSelections: compSelections,
    installed: installed,
    originalItems: originalItems,
    convertCommands: convertCommands,
    renameWarnings: renameGuard.warnings
  };
}
function preflightProject(batch) {
  var compSelections = {},
    targets = {},
    copyKeyBudgets = {},
    copiedProps = {},
    copiedEffects = {},
    effectOpsState = { count: 0 },
    // Distinct layers a recolor would change, counted across the whole batch
    // so an over-large plan is refused in preflight, before any write.
    recolorChangedIds = [],
    installed = null,
    originalItems = null,
    compLayerCounts = {},
    simParent = {},
    simFolderRefs = {},
    simCompRefs = {},
    simFootageRefs = {},
    simFootageExt = {},
    simContains = {},
    simCompDurations = {},
    p = project(),
    likeInfo,
    targetComp,
    sourceItem,
    compKey,
    destKey,
    movedKeys,
    entry,
    found,
    itemKey,
    isFolder,
    cursor,
    depth,
    i,
    j,
    op,
    // Field report 2: rename expression guard state (lazy scan, warnings).
    renameGuard = { scan: null, names: {}, warnings: [], budgetWarned: false };
  function resolveSimFolder(target) {
    var folder;
    if (own(target, "root")) return "$root";
    if (own(target, "ref")) {
      if (!own(simFolderRefs, "$" + target.ref))
        fail("INVALID_VALUE", "Destination must be a folder, not a comp.");
      return "$ref:" + target.ref;
    }
    folder = findProjectItem(target.id);
    if (!folder) fail("COMP_NOT_FOUND", "Folder " + target.id + " does not exist.");
    if (!(folder instanceof FolderItem))
      fail("INVALID_VALUE", "Item " + target.id + " is not a folder.");
    if (folder === p.rootFolder) return "$root";
    return "$id:" + folder.id;
  }
  function simParentOf(key) {
    var item;
    if (own(simParent, key)) return simParent[key];
    if (key.substr(0, 4) === "$id:") {
      item = findProjectItem(Number(key.substr(4)));
      if (!item || !item.parentFolder || item.parentFolder === p.rootFolder) return "$root";
      return "$id:" + item.parentFolder.id;
    }
    return "$root";
  }
  // D34 review: simulated contains-edges (container comp key -> the comp keys
  // placed into it) for comp placements made inside this plan. addSimContains
  // refuses a cycle the plan would create, through any mix of plan edges and
  // native nesting (placeItem A into B, then B into A; or B natively holds A,
  // then B into C and C into A).
  function simReaches(fromKey, toKey) {
    var stack = [fromKey],
      visited = {},
      count = 0,
      key,
      item,
      layer,
      j;
    while (stack.length > 0) {
      key = stack.pop();
      if (key === toKey) return true;
      if (own(visited, key)) continue;
      visited[key] = true;
      count += 1;
      if (count > contract.batch.limits.compNestComps)
        fail("LIMIT_EXCEEDED", "Composition nesting exceeds the safe cycle-check item limit.");
      if (own(simContains, key))
        for (j = 0; j < simContains[key].length; j += 1) stack[stack.length] = simContains[key][j];
      if (key.indexOf("$id:") === 0) {
        item = findProjectItem(Number(key.substr(4)));
        if (item instanceof CompItem)
          for (j = 1; j <= item.numLayers; j += 1) {
            layer = item.layer(j);
            if (layer && layer.source instanceof CompItem)
              stack[stack.length] = "$id:" + layer.source.id;
          }
      }
    }
    return false;
  }
  function addSimContains(containerKey, containedKey) {
    if (simReaches(containedKey, containerKey))
      fail("INVALID_VALUE", "Placing this item would create a composition cycle within this plan.");
    if (!own(simContains, containerKey)) simContains[containerKey] = [];
    simContains[containerKey][simContains[containerKey].length] = containedKey;
  }
  if (projectRevision() !== batch.expectRevision)
    fail("STALE_STATE", "The project changed since inspection. Inspect again.");
  for (i = 0; i < batch.operations.length; i += 1) {
    op = batch.operations[i];
    try {
      if (op.op === "createComp") {
        if (typeof project().items.addComp !== "function")
          fail("UNSUPPORTED", "Native comp creation is unavailable.");
        simParent["$ref:" + op.ref] = "$root";
        simCompRefs["$" + op.ref] = true;
        simCompDurations["$" + op.ref] = op.durationFrames;
      } else if (op.op === "createFolder") {
        if (typeof p.items.addFolder !== "function")
          fail("UNSUPPORTED", "Native folder creation is unavailable.");
        destKey = resolveSimFolder(op.parent);
        simFolderRefs["$" + op.ref] = true;
        simParent["$ref:" + op.ref] = destKey;
      } else if (op.op === "moveItems") {
        destKey = resolveSimFolder(op.to);
        movedKeys = [];
        for (j = 0; j < op.items.length; j += 1) {
          entry = op.items[j];
          if (own(entry, "ref")) {
            itemKey = "$ref:" + entry.ref;
            isFolder = own(simFolderRefs, "$" + entry.ref);
          } else {
            found = findProjectItem(entry.id);
            if (!found) fail("COMP_NOT_FOUND", "Project item " + entry.id + " does not exist.");
            if (found === p.rootFolder) fail("INVALID_VALUE", "Cannot move the root folder.");
            itemKey = "$id:" + found.id;
            isFolder = found instanceof FolderItem;
          }
          if (isFolder) {
            cursor = destKey;
            depth = 0;
            while (cursor && cursor !== "$root" && depth < 256) {
              if (cursor === itemKey)
                fail(
                  "INVALID_VALUE",
                  "Cannot move a folder into itself or one of its descendants."
                );
              cursor = simParentOf(cursor);
              depth += 1;
            }
            if (depth >= 256)
              fail("LIMIT_EXCEEDED", "Folder hierarchy exceeds maximum safe depth.");
          }
          movedKeys[movedKeys.length] = itemKey;
        }
        for (j = 0; j < movedKeys.length; j += 1) simParent[movedKeys[j]] = destKey;
      } else if (op.op === "renameItem") {
        if (own(op.item, "id")) {
          found = findProjectItem(op.item.id);
          if (!found) fail("COMP_NOT_FOUND", "Project item " + op.item.id + " does not exist.");
          if (found === p.rootFolder) fail("INVALID_VALUE", "Cannot rename the root folder.");
          checkRenameItemExpressions(renameGuard, op, i, found);
        }
      } else if (op.op === "importFile") {
        preflightImportFile(op);
        if (op.folder !== null) destKey = resolveSimFolder(op.folder);
        else destKey = "$root";
        if (op.as === "footage") {
          simFootageRefs["$" + op.ref] = true;
          simFootageExt["$" + op.ref] = importFileExt(op.file);
        } else simCompRefs["$" + op.ref] = true;
        simParent["$ref:" + op.ref] = destKey;
        if (!originalItems) {
          if (p.numItems > contract.batch.limits.sourceInventory)
            fail("LIMIT_EXCEEDED", "Project exceeds the safe source-creation inventory limit.");
          originalItems = {};
          originalItems["$" + p.rootFolder.id] = true;
          for (j = 1; j <= p.numItems; j += 1) originalItems["$" + p.item(j).id] = true;
        }
      } else if (op.op === "placeItem") {
        if (own(op.comp, "id")) {
          targetComp = findProjectItem(op.comp.id);
          if (!targetComp) fail("COMP_NOT_FOUND", "Comp " + op.comp.id + " does not exist.");
          if (!(targetComp instanceof CompItem))
            fail("INVALID_VALUE", "placeItem comp must be a composition.");
          if (typeof targetComp.layers.add !== "function")
            fail("UNSUPPORTED", "Native item placement is unavailable.");
          if (op.startFrame * targetComp.frameDuration >= targetComp.duration - 0.0000001)
            fail("INVALID_VALUE", "placeItem startFrame must be inside the comp duration.");
          compKey = "$" + targetComp.id;
          captureCompSelection(targetComp, compSelections);
          if (!own(compLayerCounts, compKey)) compLayerCounts[compKey] = targetComp.numLayers;
          compLayerCounts[compKey] += 1;
          if (compLayerCounts[compKey] > contract.limits.inspectLayers)
            fail("LIMIT_EXCEEDED", "Created layers would exceed the comp state-fencing limit.");
        } else {
          if (!own(simCompRefs, "$" + op.comp.ref))
            fail("INVALID_VALUE", "placeItem comp must be a composition.");
          if (
            own(simCompDurations, "$" + op.comp.ref) &&
            op.startFrame >= simCompDurations["$" + op.comp.ref]
          )
            fail("INVALID_VALUE", "placeItem startFrame must be inside the comp duration.");
          targetComp = null;
        }
        if (own(op.item, "id")) {
          sourceItem = findProjectItem(op.item.id);
          if (!sourceItem)
            fail("COMP_NOT_FOUND", "Project item " + op.item.id + " does not exist.");
          if (sourceItem instanceof FolderItem)
            fail("INVALID_VALUE", "placeItem item must be footage or a composition, not a folder.");
          if (sourceItem instanceof CompItem && targetComp) {
            if (sourceItem.id === targetComp.id)
              fail("UNSUPPORTED", "Cannot place a composition inside itself.");
            if (compContainsComp(sourceItem, targetComp.id))
              fail(
                "UNSUPPORTED",
                "Cannot place a composition that contains the target composition."
              );
          }
          if (
            sourceItem instanceof FootageItem &&
            !sourceItem.hasVideo &&
            sourceItem.hasAudio &&
            op.position !== null
          )
            fail("INVALID_VALUE", "Audio-only items do not have a visual position.");
          // D34 review: simulated contains-edge for same-plan placements.
          if (sourceItem instanceof CompItem)
            addSimContains(
              own(op.comp, "id") ? "$id:" + targetComp.id : "$ref:" + op.comp.ref,
              "$id:" + sourceItem.id
            );
        } else if (
          !own(simFootageRefs, "$" + op.item.ref) &&
          !own(simCompRefs, "$" + op.item.ref)
        ) {
          fail("INVALID_VALUE", "placeItem item must be footage or a composition, not a folder.");
        } else if (
          own(simFootageRefs, "$" + op.item.ref) &&
          importExtClass(simFootageExt["$" + op.item.ref]) === "audio" &&
          op.position !== null
        ) {
          // A same-plan import is not imported yet: its audio extension stands
          // in for the native audio-only check placeItem runs when it executes.
          fail("INVALID_VALUE", "Audio-only items do not have a visual position.");
        } else if (own(simCompRefs, "$" + op.item.ref)) {
          addSimContains(
            own(op.comp, "id") ? "$id:" + targetComp.id : "$ref:" + op.comp.ref,
            "$ref:" + op.item.ref
          );
        }
      } else if (op.op === "duplicateComp") {
        found = getComp(op.comp.id);
        if (typeof found.duplicate !== "function")
          fail("UNSUPPORTED", "Native comp duplication is unavailable.");
        compsToDuplicate(found, op.nested);
        itemKey = "$ref:" + op.ref;
        simParent[itemKey] = simParentOf("$id:" + found.id);
        simCompRefs["$" + op.ref] = true;
        simCompDurations["$" + op.ref] = Math.round(found.duration / found.frameDuration);
        // Without its inner comps the copy still holds the original ones.
        if (!op.nested)
          for (j = 1; j <= found.numLayers; j += 1)
            if (found.layer(j).source instanceof CompItem)
              addSimContains(itemKey, "$id:" + found.layer(j).source.id);
      } else if (op.op === "copyLayers") {
        targetComp = null;
        if (own(op.comp, "id")) {
          targetComp = getComp(op.comp.id);
          captureCompSelection(targetComp, compSelections);
          compKey = "$" + targetComp.id;
          if (!own(compLayerCounts, compKey)) compLayerCounts[compKey] = targetComp.numLayers;
          compLayerCounts[compKey] += op.layers.length;
          if (compLayerCounts[compKey] > contract.limits.inspectLayers)
            fail("LIMIT_EXCEEDED", "Created layers would exceed the comp state-fencing limit.");
        }
        for (j = 0; j < op.layers.length; j += 1) {
          found = copySourceLayer(op.layers[j]);
          captureCompSelection(found.containingComp, compSelections);
          if (typeof found.copyToComp !== "function")
            fail("UNSUPPORTED", "Native layer copying is unavailable.");
          if (cameraOrLight(found) || !(found.source instanceof CompItem)) continue;
          if (targetComp && compContainsComp(found.source, targetComp.id))
            fail("UNSUPPORTED", "Cannot copy a precomp layer into a comp it contains.");
          addSimContains(
            targetComp ? "$id:" + targetComp.id : "$ref:" + op.comp.ref,
            "$id:" + found.source.id
          );
        }
      } else if (op.op === "replaceFootage") {
        preflightReplaceFootage(op, simFootageRefs, simFootageExt, renameGuard, i);
      } else if (op.op === "createImage") {
        preflightImage(op);
        likeInfo = preflightImageLike(op, null, targets, null, {}, compSelections);
        if (
          !boundedNumber(likeInfo.comp.pixelAspect, 0.01, 100) ||
          !boundedNumber(likeInfo.comp.duration, 0.000001, 10800)
        )
          fail("INVALID_VALUE", "Invalid native comp timing or pixel aspect.");
        compKey = "$" + likeInfo.comp.id;
        if (!own(compLayerCounts, compKey)) compLayerCounts[compKey] = likeInfo.comp.numLayers;
        compLayerCounts[compKey] += 1;
        if (compLayerCounts[compKey] > contract.limits.inspectLayers)
          fail("LIMIT_EXCEEDED", "Created layers would exceed the comp state-fencing limit.");
        if (!originalItems) {
          if (project().numItems > contract.batch.limits.sourceInventory)
            fail("LIMIT_EXCEEDED", "Project exceeds the safe source-creation inventory limit.");
          originalItems = {};
          originalItems["$" + project().rootFolder.id] = true;
          for (j = 1; j <= project().numItems; j += 1)
            originalItems["$" + project().item(j).id] = true;
        }
      } else if (op.op === "copyAnimation") {
        runCopyAnimation(
          op,
          null,
          targets,
          null,
          {},
          compSelections,
          null,
          copyKeyBudgets,
          copiedProps,
          false,
          null,
          null,
          null,
          null
        );
      } else if (op.op === "copyEffects") {
        if (installed === null) installed = installedEffects();
        runCopyEffects(
          op,
          null,
          targets,
          null,
          {},
          compSelections,
          null,
          null,
          null,
          copyKeyBudgets,
          effectOpsState,
          installed,
          copiedEffects,
          false
        );
      } else if (op.op === "recolor") {
        runRecolor(op, null, targets, {}, compSelections, recolorChangedIds, false);
      }
    } catch (error) {
      error.operationIndex = i;
      throw error;
    }
  }
  return {
    comp: null,
    targets: targets,
    originalLayers: {},
    fonts: {},
    selections: [],
    compSelections: compSelections,
    installed: installed,
    originalItems: originalItems,
    renameWarnings: renameGuard.warnings
  };
}
function createBatchComp(op, batch, compRefs, itemIds) {
  var comp = project().items.addComp(
    op.name,
    op.size[0],
    op.size[1],
    op.pixelAspect,
    op.durationFrames / op.frameRate,
    op.frameRate
  );
  if (!(comp instanceof CompItem) || !integer(comp.id, 1))
    fail("HOST_EXCEPTION", "Native comp creation did not return a comp.");
  // Record the identity before metadata/configuration writes can fail.
  compRefs[op.ref] = comp.id;
  uniqueId(itemIds, comp.id);
  markCreated(comp, batch.taskId);
  comp.bgColor = op.background;
  if (
    comp.width !== op.size[0] ||
    comp.height !== op.size[1] ||
    Math.abs(comp.pixelAspect - op.pixelAspect) >
      contract.batch.compSettings.pixelAspectTolerance ||
    Math.abs(comp.frameRate - op.frameRate) > contract.batch.compSettings.frameRateTolerance ||
    Math.abs(comp.duration / comp.frameDuration - op.durationFrames) > 0.001
  )
    fail("HOST_EXCEPTION", "Native comp settings did not match the requested comp.");
  return comp;
}
function resolveBatchProjectItem(target, projectItemRefs) {
  var found;
  if (own(target, "ref")) {
    if (!own(projectItemRefs, "$" + target.ref))
      fail("HOST_EXCEPTION", "Project item reference is missing.");
    return projectItemRefs["$" + target.ref];
  }
  found = findProjectItem(target.id);
  if (!found) fail("COMP_NOT_FOUND", "Project item " + target.id + " does not exist.");
  return found;
}
function resolveBatchFolder(target, projectItemRefs) {
  if (own(target, "root")) return project().rootFolder;
  return resolveBatchProjectItem(target, projectItemRefs);
}
function createBatchFolder(op, batch, folderRefs, itemIds, projectItemRefs) {
  var p = project(),
    parentFolder = resolveBatchFolder(op.parent, projectItemRefs),
    folder = p.items.addFolder(op.name);
  if (!(folder instanceof FolderItem) || !integer(folder.id, 1))
    fail("HOST_EXCEPTION", "Native folder creation did not return a folder.");
  // Record the identity before metadata/parent writes can fail.
  folderRefs[op.ref] = folder.id;
  uniqueId(itemIds, folder.id);
  markCreated(folder, batch.taskId);
  if (parentFolder && (!folder.parentFolder || folder.parentFolder.id !== parentFolder.id))
    folder.parentFolder = parentFolder;
  return folder;
}
function applyBatchMoveItems(op, projectItemRefs) {
  var dest = resolveBatchFolder(op.to, projectItemRefs),
    j,
    item;
  for (j = 0; j < op.items.length; j += 1) {
    item = resolveBatchProjectItem(op.items[j], projectItemRefs);
    if (!item.parentFolder || item.parentFolder.id !== dest.id) item.parentFolder = dest;
  }
}
function precomposeBatchLayers(op, batch, context, result, refs, compRefs, movedIds, itemIds) {
  var comp = context.comp,
    layers = [],
    oldIds = [],
    indices = [],
    nested,
    container = null,
    layer,
    i,
    j,
    keptIdentity;
  for (i = 0; i < op.layers.length; i += 1) {
    layer = context.targets[targetIdentity(op.layers[i])];
    for (j = layers.length; j > 0 && layers[j - 1].index > layer.index; j -= 1)
      layers[j] = layers[j - 1];
    layers[j] = layer;
  }
  for (i = 0; i < layers.length; i += 1) {
    oldIds[oldIds.length] = layers[i].id;
    indices[indices.length] = layers[i].index;
    uniqueId(result.changedLayerIds, layers[i].id);
  }
  nested = comp.layers.precompose(indices, op.name, op.moveAttributes !== false);
  if (!(nested instanceof CompItem) || nested.id === comp.id)
    fail("HOST_EXCEPTION", "Native precompose did not return a new comp.");
  compRefs[op.ref] = nested.id;
  uniqueId(itemIds, nested.id);
  if (op.moveAttributes === false) {
    // The layer stays in this comp with the new comp as its source. Native
    // precompose can invalidate the wrapper handed to it ("Object is invalid" on
    // any later read, real AE 26.5), so resolve the layer again by ID and fall
    // back to a fresh comp scan: a changed native ID is reported, not assumed.
    container = keptPrecomposedLayer(comp, oldIds[0], nested.id);
    if (nested.numLayers !== 1)
      fail("HOST_EXCEPTION", "Native precompose left an unexpected inner layer count.");
    if (container.id !== oldIds[0]) {
      movedIds[String(oldIds[0])] = container.id;
      replaceChangedId(result.changedLayerIds, oldIds[0], container.id);
      delete context.targets["$id:" + oldIds[0]];
    }
    refs[op.ref] = container.id;
    // One identity for the ref and the kept target, as in preflight: both must
    // read the same effect, mask and animator order and the live wrapper.
    keptIdentity = targetIdentity(op.layers[0]);
    batchRefAliases["$ref:" + op.ref] = keptIdentity;
    context.targets[keptIdentity] = container;
    context.targets["$id:" + container.id] = container;
    context.targets["$ref:" + op.ref] = container;
    uniqueId(result.changedLayerIds, container.id);
    replaceOwnership(nested, batch.taskId);
    return;
  }
  container = precomposeContainer(comp, nested.id);
  if (!container || own(context.originalLayers, "$" + container.id))
    fail("HOST_EXCEPTION", "Native precompose did not create one new comp layer.");
  uniqueId(result.createdLayerIds, container.id);
  uniqueId(result.changedLayerIds, container.id);
  refs[op.ref] = container.id;
  context.targets["$ref:" + op.ref] = container;
  context.targets["$id:" + container.id] = container;
  // Moved layers keep their stack order inside the new comp, with new IDs.
  if (nested.numLayers !== layers.length)
    fail("HOST_EXCEPTION", "Native precompose moved an unexpected layer count.");
  for (i = 0; i < oldIds.length; i += 1) movedIds[String(oldIds[i])] = nested.layer(i + 1).id;
  for (i = 0; i < oldIds.length; i += 1)
    if (project().layerByID(oldIds[i]))
      fail("HOST_EXCEPTION", "A precomposed layer kept its former native ID.");
  // AE copies the original comp's comment into the precomposed comp.
  replaceOwnership(nested, batch.taskId);
  markCreated(container, batch.taskId);
}
// The layer holding the precomposed comp, resolved freshly: precompose may
// invalidate the wrappers it was given.
function precomposeContainer(comp, sourceId) {
  var container = null,
    layer,
    i;
  for (i = 1; i <= comp.numLayers; i += 1) {
    layer = comp.layer(i);
    if (layer.source && layer.source.id === sourceId) {
      if (container) fail("HOST_EXCEPTION", "Native precompose left an ambiguous comp layer.");
      container = layer;
    }
  }
  return container;
}
// Leave all attributes: the layer stays, so it is found by its former ID first
// (AE keeps that ID) and by the new comp as its source otherwise.
function keptPrecomposedLayer(comp, oldId, sourceId) {
  var container = null;
  if (typeof project().layerByID === "function") {
    container = project().layerByID(oldId);
    if (
      !container ||
      !container.containingComp ||
      container.containingComp.id !== comp.id ||
      !container.source ||
      container.source.id !== sourceId
    )
      container = null;
  }
  if (!container) container = precomposeContainer(comp, sourceId);
  if (
    !container ||
    !container.containingComp ||
    container.containingComp.id !== comp.id ||
    !container.source ||
    container.source.id !== sourceId
  )
    fail("HOST_EXCEPTION", "Native precompose did not leave the layer in place.");
  return container;
}
function replaceChangedId(ids, from, to) {
  var i;
  for (i = 0; i < ids.length; i += 1) if (ids[i] === from) ids[i] = to;
}
function uniqueId(ids, value) {
  var i;
  for (i = 0; i < ids.length; i += 1) if (ids[i] === value) return;
  ids[ids.length] = value;
}
function markCreated(layer, taskId) {
  var comment = layer.comment || "";
  if (comment.length > 0) comment += "\n";
  layer.comment = comment + "AEMotionAgent:v1 task=" + taskId;
}
// Copies (duplicates, precomposed comps) inherit native comments. Keep every
// other line but replace complete current-version ownership lines with ours.
function replaceOwnership(target, taskId) {
  var lines = (target.comment || "").split("\n"),
    kept = [],
    i;
  for (i = 0; i < lines.length; i += 1)
    if (!/^AEMotionAgent:v1 task=[A-Za-z0-9_-]+( tpl=[A-Za-z0-9_-]+)?\r?$/.test(lines[i]))
      kept[kept.length] = lines[i];
  target.comment = kept.join("\n");
  markCreated(target, taskId);
}
function duplicateBatchLayer(source, op, batch, context, result, refs) {
  var layer, i;
  if (typeof source.duplicate !== "function")
    fail("UNSUPPORTED", "Native layer duplication is unavailable.");
  layer = source.duplicate();
  if (
    !layer ||
    !integer(layer.id, 1) ||
    !layer.containingComp ||
    layer.containingComp.id !== context.comp.id ||
    layer.id === source.id ||
    own(context.originalLayers, "$" + layer.id)
  )
    fail("HOST_EXCEPTION", "Native duplication did not return a new layer in the target comp.");
  for (i = 0; i < result.createdLayerIds.length; i += 1)
    if (result.createdLayerIds[i] === layer.id)
      fail("HOST_EXCEPTION", "Native duplication reused an earlier created layer ID.");
  // Preserve actual identity even if the following metadata writes fail.
  uniqueId(result.createdLayerIds, layer.id);
  uniqueId(result.changedLayerIds, layer.id);
  refs[op.ref] = layer.id;
  context.targets["$ref:" + op.ref] = layer;
  replaceOwnership(layer, batch.taskId);
  layer.name = op.name;
  return layer;
}
function recordBatchSource(layer, op, taskId, context, sourceRefs, itemIds, folderIds) {
  var source = layer.source,
    folder,
    newFolder = false,
    i;
  if (
    !(source instanceof FootageItem) ||
    !(source.mainSource instanceof SolidSource) ||
    own(context.originalItems, "$" + source.id)
  )
    fail("HOST_EXCEPTION", "Native creation did not return new solid-source footage.");
  // Record every native identity before comment/configuration writes can fail.
  sourceRefs[op.ref] = source.id;
  uniqueId(itemIds, source.id);
  folder = source.parentFolder;
  if (folder instanceof FolderItem && !own(context.originalItems, "$" + folder.id)) {
    newFolder = true;
    for (i = 0; i < folderIds.length; i += 1) if (folderIds[i] === folder.id) newFolder = false;
    uniqueId(itemIds, folder.id);
    uniqueId(folderIds, folder.id);
  }
  markCreated(source, taskId);
  if (newFolder) markCreated(folder, taskId);
}
function justifyEnum(name) {
  if (typeof ParagraphJustification === "undefined")
    fail("UNSUPPORTED", "Text justification is unavailable in this AE build.");
  if (name === "left") return ParagraphJustification.LEFT_JUSTIFY;
  if (name === "center") return ParagraphJustification.CENTER_JUSTIFY;
  if (name === "right") return ParagraphJustification.RIGHT_JUSTIFY;
  fail("INVALID_VALUE", "Unsupported text justification.");
}
// Whether the comp's 3D renderer hides an option; kind is camera, material or
// the light type.
function rendererHides(comp, kind, spec) {
  var hidden = contract.batch.rendererHidden;
  if (kind === null || !own(hidden, comp.renderer)) return false;
  hidden = hidden[comp.renderer];
  return own(hidden, kind) && listed(hidden[kind], spec.path[1]);
}
// Writes an option a renderer or light type may hide.
function setShownOption(options, name, value) {
  var property = options.property(name);
  if (property && property.canSetExpression) property.setValue(value);
}
// Camera creation (AE 26.5): addCamera puts the camera at [0, 0, -zoom] with
// the point of interest at the centre argument, and its defaults depend on
// its last dialog, so zoom, position and the point of interest are written
// explicitly. A one-node camera (auto-orient off) hides the point of interest.
function applyCreateCamera(comp, op) {
  var zoom = op.zoom !== null ? op.zoom : (comp.width * 50) / 36,
    center = [comp.width / 2, comp.height / 2],
    position = op.position !== null ? op.position : [comp.width / 2, comp.height / 2, -zoom],
    pointOfInterest =
      op.pointOfInterest !== null ? op.pointOfInterest : [comp.width / 2, comp.height / 2, 0],
    layer = comp.layers.addCamera(op.name, center),
    group = layer.property("ADBE Transform Group"),
    options = layer.property("ADBE Camera Options Group");
  options.property("ADBE Camera Zoom").setValue(zoom);
  setShownOption(options, "ADBE Camera Depth of Field", 0);
  setShownOption(options, "ADBE Camera Focus Distance", zoom);
  setShownOption(options, "ADBE Camera Aperture", comp.width * contract.batch.cameraAperture);
  setShownOption(options, "ADBE Camera Blur Level", 100);
  group.property("ADBE Position").setValue(position);
  if (op.oneNode === true) layer.autoOrient = AutoOrientType[contract.batch.autoOrient.off];
  else group.property("ADBE Anchor Point").setValue(pointOfInterest);
  return layer;
}
// Light creation (AE 26.5): addLight makes a spot at [0, 0, -width*25/36].
// The type is set first because it decides which properties are visible;
// only visible properties are written (AE hides the rest and refuses writes).
function applyCreateLight(comp, op) {
  var center = [comp.width / 2, comp.height / 2],
    position =
      op.position !== null
        ? op.position
        : [comp.width / 2, comp.height / 2, (-comp.width * 25) / 36],
    pointOfInterest =
      op.pointOfInterest !== null ? op.pointOfInterest : [comp.width / 2, comp.height / 2, 0],
    layer = comp.layers.addLight(op.name, center),
    group,
    options;
  layer.lightType = LightType[contract.batch.lightTypes[op.type]];
  group = layer.property("ADBE Transform Group");
  options = layer.property("ADBE Light Options Group");
  if (op.type !== "ambient") group.property("ADBE Position").setValue(position);
  if (op.type !== "ambient" && op.type !== "point")
    group.property("ADBE Anchor Point").setValue(pointOfInterest);
  options.property("ADBE Light Intensity").setValue(op.intensity !== null ? op.intensity : 100);
  options.property("ADBE Light Color").setValue(op.color !== null ? op.color : [1, 1, 1]);
  setShownOption(options, "ADBE Light Falloff Type", 1);
  setShownOption(options, "ADBE Light Cone Angle", 90);
  setShownOption(options, "ADBE Light Cone Feather 2", 50);
  setShownOption(options, "ADBE Light Shadow Darkness", 100);
  setShownOption(options, "ADBE Light Shadow Diffusion", 0);
  // Cannot vary, so canSetExpression says nothing about it.
  if (
    op.type !== "ambient" &&
    !rendererHides(comp, op.type, optionSpec(["ADBE Light Options Group", "ADBE Casts Shadows"]))
  )
    options.property("ADBE Casts Shadows").setValue(0);
  return layer;
}
function configureBatchLayer(layer, op, font) {
  var source,
    doc,
    root,
    groupIndex,
    contents,
    geometry,
    sizeName,
    path,
    shapes = contract.batch.shapes;
  layer.name = op.name;
  if (op.op === "createText") {
    source = layer.property("ADBE Text Properties").property("ADBE Text Document");
    doc = source.value;
    doc.fontObject = font;
    doc.fontSize = op.style.size;
    doc.applyFill = true;
    doc.fillColor = op.style.fill;
    doc.applyStroke = false;
    applyDocStyle(doc, op.style);
    source.setValue(doc);
  } else if (op.op === "createShape") {
    root = layer.property(shapes.root);
    if (typeof root.canAddProperty === "function" && !root.canAddProperty(shapes.group))
      fail("UNSUPPORTED", "The shape layer cannot hold a vector group.");
    groupIndex = root.addProperty(shapes.group).propertyIndex;
    contents = root.property(groupIndex).property(shapes.contents);
    if (op.shape === "path") {
      var contourList = own(op, "contours") ? op.contours : [op.geometry],
        contourIdx;
      for (contourIdx = 0; contourIdx < contourList.length; contourIdx += 1) {
        contents = root.property(groupIndex).property(shapes.contents);
        if (
          typeof contents.canAddProperty === "function" &&
          !contents.canAddProperty(shapes.pathGroup)
        )
          fail("UNSUPPORTED", "The vector group cannot hold a path.");
        path = contents.addProperty(shapes.pathGroup).property(shapes.pathValue);
        path.setValue(makeNativeShape(contourList[contourIdx]));
      }
    } else if (op.shape === "polygon" || op.shape === "star") {
      if (typeof contents.canAddProperty === "function" && !contents.canAddProperty(shapes.polygon))
        fail("UNSUPPORTED", "The vector group cannot hold a polystar.");
      path = contents.addProperty(shapes.polygon);
      if (op.shape === "star") {
        path.property(shapes.polygonType).setValue(contract.batch.starTypes.star);
        path.property(shapes.polygonPoints).setValue(op.points);
        path.property(shapes.polygonRadius).setValue(op.outerRadius);
        path.property(shapes.starInnerRadius).setValue(op.innerRadius);
        path.property(shapes.polygonPosition).setValue([0, 0]);
        path.property(shapes.polygonRotation).setValue(own(op, "rotation") ? op.rotation : 0);
        path
          .property(shapes.polygonRoundness)
          .setValue(own(op, "outerRoundness") ? op.outerRoundness : 0);
        path
          .property(shapes.starInnerRoundness)
          .setValue(own(op, "innerRoundness") ? op.innerRoundness : 0);
      } else {
        path.property(shapes.polygonType).setValue(contract.batch.starTypes.polygon);
        path.property(shapes.polygonPoints).setValue(op.points);
        path.property(shapes.polygonRadius).setValue(op.radius);
        path.property(shapes.polygonPosition).setValue([0, 0]);
        path.property(shapes.polygonRotation).setValue(0);
        path.property(shapes.polygonRoundness).setValue(0);
      }
    } else {
      geometry = shapes.rect;
      sizeName = shapes.rectSize;
      if (op.shape === "ellipse") {
        geometry = shapes.ellipse;
        sizeName = shapes.ellipseSize;
      }
      if (typeof contents.canAddProperty === "function" && !contents.canAddProperty(geometry))
        fail("UNSUPPORTED", "The vector group cannot hold this shape.");
      path = contents.addProperty(geometry);
      path.property(sizeName).setValue(op.size);
      if (op.shape === "rect" && own(op, "roundness"))
        path.property(shapes.rectRoundness).setValue(op.roundness);
    }
    // Adding to an indexed group invalidates held wrappers: reacquire every time.
    contents = root.property(groupIndex).property(shapes.contents);
    if (typeof contents.canAddProperty === "function" && !contents.canAddProperty(shapes.fill))
      fail("UNSUPPORTED", "The vector group cannot hold a fill.");
    var addedFill = contents.addProperty(shapes.fill);
    addedFill.property(shapes.fillColor).setValue(op.fill);
    if (op.shape === "path" && (own(op, "fillRule") || own(op, "contours"))) {
      var ruleName = own(op, "fillRule") ? op.fillRule : "evenOdd";
      var ruleProp = addedFill.property(shapes.fillRule);
      if (!ruleProp) fail("PROPERTY_NOT_FOUND", "The fill rule property is unavailable.");
      ruleProp.setValue(contract.batch.fillRules[ruleName]);
    }
  }
  if (op.op === "createImage" && op.fit[0] > 0)
    layer
      .property("ADBE Transform Group")
      .property("ADBE Scale")
      .setValue([
        Math.min(op.fit[0] / layer.source.width, op.fit[1] / layer.source.height) * 100,
        Math.min(op.fit[0] / layer.source.width, op.fit[1] / layer.source.height) * 100
      ]);
  if (
    op.op === "createNull" ||
    op.op === "createSolid" ||
    op.op === "createAdjustment" ||
    op.op === "createImage"
  ) {
    layer.startTime = 0;
    layer.inPoint = 0;
    layer.outPoint = layer.containingComp.duration;
  }
  // addSolid centers the comp-size adjustment solid; it has no plan position.
  if (op.op === "createAdjustment") layer.adjustmentLayer = true;
  else layer.property("ADBE Transform Group").property("ADBE Position").setValue(op.position);
}
function preflightImageLike(op, defaultComp, targetsMap, originsMap, deletedMap, compSelections) {
  var info = resolveCopySource(
      op.like,
      defaultComp,
      targetsMap,
      originsMap,
      deletedMap,
      compSelections
    ),
    src = info.layer,
    tf,
    pos,
    names,
    i,
    prop;
  if (!src) return info;
  if (src.inPoint >= src.outPoint)
    fail("UNSUPPORTED", "createImage like refuses reversed or empty layer timing intervals.");
  if (typeof src.stretch === "number" && src.stretch < 0)
    fail("UNSUPPORTED", "createImage like refuses negative layer stretch.");
  tf = src.property("ADBE Transform Group");
  if (!tf) fail("PROPERTY_NOT_FOUND", "The like layer has no Transform Group.");
  names = ["ADBE Anchor Point", "ADBE Scale", "ADBE Rotate Z", "ADBE Opacity"];
  if (src.threeDLayer) names = names.concat(["ADBE Rotate X", "ADBE Rotate Y", "ADBE Orientation"]);
  if (op.position === null) {
    pos = tf.property("ADBE Position");
    if (pos && pos.dimensionsSeparated) {
      names[names.length] = "ADBE Position_0";
      names[names.length] = "ADBE Position_1";
      if (src.threeDLayer) names[names.length] = "ADBE Position_2";
    } else {
      names[names.length] = "ADBE Position";
    }
  }
  for (i = 0; i < names.length; i += 1) {
    if (names[i] === "ADBE Scale" && op.fit[0] > 0) continue;
    prop = tf.property(names[i]);
    if (prop && prop.numKeys > 0) {
      if (typeof KeyframeEase !== "function")
        fail("UNSUPPORTED", "Native temporal easing is unavailable.");
      snapshotKeyedProp(prop);
    }
  }
  return info;
}
function scaleEaseData(eases, factor) {
  var out = [],
    i;
  if (!eases) return null;
  for (i = 0; i < eases.length; i += 1)
    out[out.length] = { speed: eases[i].speed * factor, influence: eases[i].influence };
  return out;
}
function scaleVectorXY(arr, mul) {
  var out = arr.slice(0);
  if (out.length >= 1) out[0] = out[0] * mul;
  if (out.length >= 2) out[1] = out[1] * mul;
  return out;
}
function scaleVectorAll(arr, mul) {
  var out = [],
    i;
  for (i = 0; i < arr.length; i += 1) out[out.length] = arr[i] * mul;
  return out;
}
function mapAnchorVector(arr, anchorInfo) {
  var out = arr.slice(0);
  if (out.length >= 1)
    out[0] = anchorInfo.newCx + (out[0] - anchorInfo.likeCx) * anchorInfo.invFactor;
  if (out.length >= 2)
    out[1] = anchorInfo.newCy + (out[1] - anchorInfo.likeCy) * anchorInfo.invFactor;
  return out;
}
function copyLikeTransformProp(srcProp, dstProp, scaleMul, anchorInfo) {
  var val, snaps, times, k;
  if (!srcProp || !dstProp) return;
  if (srcProp.numKeys === 0) {
    val = readStaticPropValue(srcProp);
    if (scaleMul !== null && val instanceof Array) {
      val = scaleVectorXY(val, scaleMul);
    } else if (anchorInfo !== null && val instanceof Array) {
      val = mapAnchorVector(val, anchorInfo);
    }
    dstProp.setValue(val);
    return;
  }
  snaps = snapshotKeyedProp(srcProp);
  times = [];
  for (k = 0; k < snaps.length; k += 1) {
    times[times.length] = snaps[k].srcTime;
    if (scaleMul !== null && snaps[k].value instanceof Array) {
      snaps[k].value = scaleVectorXY(snaps[k].value, scaleMul);
      snaps[k].inEase = scaleEaseData(snaps[k].inEase, scaleMul);
      snaps[k].outEase = scaleEaseData(snaps[k].outEase, scaleMul);
    } else if (anchorInfo !== null && snaps[k].value instanceof Array) {
      snaps[k].value = mapAnchorVector(snaps[k].value, anchorInfo);
      if (snaps[k].inTangent) {
        snaps[k].inTangent = scaleVectorAll(snaps[k].inTangent, anchorInfo.invFactor);
      }
      if (snaps[k].outTangent) {
        snaps[k].outTangent = scaleVectorAll(snaps[k].outTangent, anchorInfo.invFactor);
      }
      snaps[k].inEase = scaleEaseData(snaps[k].inEase, anchorInfo.invFactor);
      snaps[k].outEase = scaleEaseData(snaps[k].outEase, anchorInfo.invFactor);
    }
  }
  writeCopiedKeys(dstProp, snaps, times);
}
function configureBatchImageLike(layer, likeLayer, op, opIndex) {
  var srcTf = likeLayer.property("ADBE Transform Group"),
    dstTf = layer.property("ADBE Transform Group"),
    srcPos = srcTf.property("ADBE Position"),
    dstPos = dstTf.property("ADBE Position"),
    likeIsFootage =
      likeLayer.source &&
      likeLayer.source instanceof FootageItem &&
      !(likeLayer.source.mainSource instanceof SolidSource) &&
      likeLayer.source.width > 0 &&
      likeLayer.source.height > 0 &&
      layer.source &&
      layer.source.width > 0 &&
      layer.source.height > 0,
    coverFactor = null,
    fitScale,
    anchorInfo = null,
    scaleProp,
    reportedScale;
  layer.name = op.name;
  layer.moveBefore(likeLayer);
  layer.startTime = likeLayer.startTime;
  if (layer.outPoint <= likeLayer.inPoint) layer.outPoint = likeLayer.outPoint;
  layer.inPoint = likeLayer.inPoint;
  layer.outPoint = likeLayer.outPoint;
  if (likeLayer.parent) layer.parent = likeLayer.parent;
  layer.blendingMode = likeLayer.blendingMode;
  if (
    likeLayer.hasTrackMatte &&
    likeLayer.trackMatteLayer &&
    likeLayer.trackMatteType !== TrackMatteType.NO_TRACK_MATTE &&
    typeof layer.setTrackMatte === "function"
  ) {
    layer.setTrackMatte(likeLayer.trackMatteLayer, likeLayer.trackMatteType);
  }
  if (likeIsFootage) {
    if (op.fit[0] === 0)
      coverFactor = Math.max(
        likeLayer.source.width / layer.source.width,
        likeLayer.source.height / layer.source.height
      );
    // Map the like layer's anchor into the new image's pixels in both cases:
    // a centred anchor stays centred and others keep their relative place in
    // the picture. Without a fit box the new image is cover-scaled to the
    // like layer's size; with one the ratio is the fit factor.
    anchorInfo = {
      newCx: layer.source.width / 2,
      newCy: layer.source.height / 2,
      likeCx: likeLayer.source.width / 2,
      likeCy: likeLayer.source.height / 2,
      invFactor:
        op.fit[0] === 0
          ? 1 / coverFactor
          : Math.min(
              layer.source.width / likeLayer.source.width,
              layer.source.height / likeLayer.source.height
            )
    };
  }
  if (likeLayer.threeDLayer) layer.threeDLayer = true;
  copyLikeTransformProp(
    srcTf.property("ADBE Anchor Point"),
    dstTf.property("ADBE Anchor Point"),
    null,
    anchorInfo
  );
  if (op.position !== null) {
    // A 3D like layer keeps its Z: position sets X and Y.
    if (likeLayer.threeDLayer)
      dstPos.setValue([
        op.position[0],
        op.position[1],
        srcPos.dimensionsSeparated ? srcTf.property("ADBE Position_2").value : srcPos.value[2]
      ]);
    else dstPos.setValue(op.position);
  } else if (srcPos && srcPos.dimensionsSeparated) {
    dstPos.dimensionsSeparated = true;
    copyLikeTransformProp(
      srcTf.property("ADBE Position_0"),
      dstTf.property("ADBE Position_0"),
      null,
      null
    );
    copyLikeTransformProp(
      srcTf.property("ADBE Position_1"),
      dstTf.property("ADBE Position_1"),
      null,
      null
    );
    if (likeLayer.threeDLayer)
      copyLikeTransformProp(
        srcTf.property("ADBE Position_2"),
        dstTf.property("ADBE Position_2"),
        null,
        null
      );
  } else {
    copyLikeTransformProp(srcPos, dstPos, null, null);
  }
  if (op.fit[0] > 0) {
    fitScale = Math.min(op.fit[0] / layer.source.width, op.fit[1] / layer.source.height) * 100;
    dstTf
      .property("ADBE Scale")
      .setValue(layer.threeDLayer ? [fitScale, fitScale, 100] : [fitScale, fitScale]);
  } else if (coverFactor !== null) {
    copyLikeTransformProp(
      srcTf.property("ADBE Scale"),
      dstTf.property("ADBE Scale"),
      coverFactor,
      null
    );
  } else {
    copyLikeTransformProp(srcTf.property("ADBE Scale"), dstTf.property("ADBE Scale"), null, null);
  }
  copyLikeTransformProp(
    srcTf.property("ADBE Rotate Z"),
    dstTf.property("ADBE Rotate Z"),
    null,
    null
  );
  if (likeLayer.threeDLayer) {
    copyLikeTransformProp(
      srcTf.property("ADBE Rotate X"),
      dstTf.property("ADBE Rotate X"),
      null,
      null
    );
    copyLikeTransformProp(
      srcTf.property("ADBE Rotate Y"),
      dstTf.property("ADBE Rotate Y"),
      null,
      null
    );
    copyLikeTransformProp(
      srcTf.property("ADBE Orientation"),
      dstTf.property("ADBE Orientation"),
      null,
      null
    );
  }
  copyLikeTransformProp(srcTf.property("ADBE Opacity"), dstTf.property("ADBE Opacity"), null, null);
  scaleProp = dstTf.property("ADBE Scale");
  reportedScale = scaleProp.numKeys > 0 ? scaleProp.keyValue(1) : scaleProp.value;
  return {
    operationIndex: opIndex,
    ref: op.ref,
    compId: layer.containingComp.id,
    layerId: layer.id,
    likeLayerId: likeLayer.id,
    scale: [reportedScale[0], reportedScale[1]],
    coverFactor: coverFactor
  };
}
function editBatchText(layer, op, font) {
  var source = targetText(layer),
    doc = source.value,
    name = layer.name;
  if (op.op === "setText") doc.text = op.text;
  else {
    if (own(op.style, "font")) doc.fontObject = font;
    applyDocStyle(doc, op.style);
  }
  source.setValue(doc);
  // AE may rename implicitly named text when content changes. Text edits do
  // not grant rename permission; preserve the visible name in the same group.
  if (layer.name !== name) layer.name = name;
}
function vectorContents(layer, path) {
  var shapes = contract.batch.shapes,
    group = layer.property(shapes.root),
    item,
    i;
  for (i = 0; i < path.length; i += 1) {
    if (!group || path[i] > group.numProperties)
      fail("PROPERTY_NOT_FOUND", "A vector group changed after preflight.");
    item = group.property(path[i]);
    if (item.matchName !== shapes.group)
      fail("PROPERTY_NOT_FOUND", "A vector group changed after preflight.");
    group = item.property(shapes.contents);
  }
  if (!group) fail("PROPERTY_NOT_FOUND", "A vector group changed after preflight.");
  return group;
}
function vectorItem(layer, path, matchName) {
  var group = vectorContents(layer, path.slice(0, path.length - 1)),
    index = path[path.length - 1],
    item;
  if (index > group.numProperties)
    fail("PROPERTY_NOT_FOUND", "A vector item changed after preflight.");
  item = group.property(index);
  if (item.matchName !== matchName) fail("INVALID_VALUE", "A vector item changed after preflight.");
  return item;
}
function writeNamedKeys(property, keys, comp) {
  var i,
    time,
    keyIndex,
    spatial = spatialValue(property);
  clearEffectKeys(property);
  for (i = 0; i < keys.length; i += 1)
    property.setValueAtTime(frameTime(comp, keys[i].frame), keys[i].value);
  for (i = 0; i < keys.length; i += 1) {
    time = frameTime(comp, keys[i].frame);
    keyIndex = property.nearestKeyIndex(time);
    easeEffectKey(property, keyIndex, keys[i]);
    // Spatial properties (gradient points, shape and repeater positions) bend
    // the path between keys while spatial auto-bezier is on; write straight
    // segments like applyKeySpatial "linear", after the temporal ease.
    if (spatial) linearSpatialKey(property, keyIndex);
  }
}
function editBatchPaint(layer, op, comp) {
  var shapes = contract.batch.shapes,
    name = shapes.fill,
    style = op.fill,
    color = shapes.fillColor,
    opacity = shapes.fillOpacity,
    path = op.vector,
    group,
    count;
  if (op.op === "setStroke" || op.op === "addStroke") {
    name = shapes.stroke;
    style = op.stroke;
    color = shapes.strokeColor;
    opacity = shapes.strokeOpacity;
  }
  if (op.op === "addFill" || op.op === "addStroke") {
    group = vectorContents(layer, op.group);
    if (typeof group.canAddProperty !== "function" || !group.canAddProperty(name))
      fail("UNSUPPORTED", "The target vector group cannot hold this paint item.");
    count = group.numProperties;
    group.addProperty(name);
    // Additions/moves invalidate held indexed wrappers: reacquire every time.
    group = vectorContents(layer, op.group);
    if (group.numProperties !== count + 1 || group.property(count + 1).matchName !== name)
      fail("HOST_EXCEPTION", "Native paint addition did not append exactly one item.");
    if (op.index !== count + 1) group.property(count + 1).moveTo(op.index);
    path = op.group.concat([op.index]);
  }
  // Static writes: only requested fields; AE keeps the unrequested alpha/modes.
  if (own(style, "color")) vectorItem(layer, path, name).property(color).setValue(style.color);
  if (own(style, "colorKeys"))
    writeNamedKeys(vectorItem(layer, path, name).property(color), style.colorKeys, comp);
  if (own(style, "opacity"))
    vectorItem(layer, path, name).property(opacity).setValue(style.opacity);
  if (own(style, "width"))
    vectorItem(layer, path, name).property(shapes.strokeWidth).setValue(style.width);
  writeStrokeCapJoinMiter(layer, path, name, style);
  if (own(style, "dashes")) setStrokeDashes(layer, path, style.dashes, comp);
}
// Shared stroke cap/join/miter writer reused by setStroke and setGradient (D20, D33).
function writeStrokeCapJoinMiter(layer, path, name, style) {
  var shapes = contract.batch.shapes;
  if (own(style, "lineCap"))
    vectorItem(layer, path, name)
      .property(shapes.strokeLineCap)
      .setValue(contract.batch.strokeLineCaps[style.lineCap]);
  if (own(style, "lineJoin"))
    vectorItem(layer, path, name)
      .property(shapes.strokeLineJoin)
      .setValue(contract.batch.strokeLineJoins[style.lineJoin]);
  // AE keeps Miter Limit only under a Miter join: another join hides it (setValue
  // throws) and resets it to 4 (verified AE 26.5), so a limit needs a Miter join.
  if (own(style, "miterLimit")) {
    if (
      vectorItem(layer, path, name).property(shapes.strokeLineJoin).value !==
      contract.batch.strokeLineJoins.miter
    )
      fail("INVALID_VALUE", "A miter limit needs a Miter line join.");
    vectorItem(layer, path, name).property(shapes.strokeMiterLimit).setValue(style.miterLimit);
  }
}
// The dashes group always holds seven slots (Dash 1, Gap 1 .. Gap 3, Offset);
// addProperty activates a slot, remove() deactivates it, and only an active
// slot accepts values or expressions (AE 26.5). Wrappers may go stale on every
// activation, so each step reacquires the group from the layer root.
function strokeDashesGroup(layer, path) {
  var shapes = contract.batch.shapes,
    spec = contract.batch.strokeDashes,
    item = vectorItem(layer, path, shapes.stroke),
    group = item.property(spec.group);
  if (!group) fail("PROPERTY_NOT_FOUND", "The stroke has no dashes group.");
  return group;
}
function strokeDashSlots() {
  var spec = contract.batch.strokeDashes,
    names = [],
    i;
  for (i = 0; i < spec.pairs.length; i += 1) {
    names[names.length] = spec.pairs[i][0];
    names[names.length] = spec.pairs[i][1];
  }
  names[names.length] = spec.offsetProperty;
  return names;
}
function strokeDashSlot(layer, path, name) {
  var slot = strokeDashesGroup(layer, path).property(name);
  if (!slot) fail("UNSUPPORTED", "The stroke's dashes group lacks a native slot.");
  return slot;
}
function setStrokeDashes(layer, path, dashes, comp) {
  var spec = contract.batch.strokeDashes,
    names = strokeDashSlots(),
    wanted = {},
    values = {},
    i,
    name,
    slot;
  if (dashes !== null) {
    for (i = 0; i < dashes.pattern.length; i += 1) {
      wanted[spec.pairs[i][0]] = true;
      values[spec.pairs[i][0]] = dashes.pattern[i].dash;
      wanted[spec.pairs[i][1]] = true;
      values[spec.pairs[i][1]] = dashes.pattern[i].gap;
    }
    if (own(dashes, "offset")) {
      wanted[spec.offsetProperty] = true;
      values[spec.offsetProperty] = dashes.offset;
    }
  }
  // Deactivate unwanted slots first so a replacement never merges. AE 26.5 can
  // keep a removed keyed slot's keys on the inactive slot, so keys go first.
  for (i = 0; i < names.length; i += 1) {
    name = names[i];
    if (!wanted[name] && strokeDashSlot(layer, path, name).canSetExpression === true) {
      clearEffectKeys(strokeDashSlot(layer, path, name));
      strokeDashSlot(layer, path, name).remove();
      if (strokeDashSlot(layer, path, name).canSetExpression === true)
        fail("HOST_EXCEPTION", "Native dash removal left the slot active.");
    }
  }
  for (i = 0; i < names.length; i += 1) {
    name = names[i];
    if (!wanted[name]) continue;
    if (strokeDashSlot(layer, path, name).canSetExpression !== true) {
      strokeDashesGroup(layer, path).addProperty(name);
      if (strokeDashSlot(layer, path, name).canSetExpression !== true)
        fail("HOST_EXCEPTION", "Native dash addition did not activate the slot.");
    }
    slot = strokeDashSlot(layer, path, name);
    // A set replaces every slot it writes: old keys go before the new value or
    // keys, so a static write never leaves stale keys behind (D20).
    if (values[name] instanceof Array) writeNamedKeys(slot, values[name], comp);
    else {
      clearEffectKeys(slot);
      slot.setValue(values[name]);
    }
  }
}
function editBatchRoundness(layer, op) {
  var shapes = contract.batch.shapes;
  vectorItem(layer, op.vector, shapes.rect).property(shapes.rectRoundness).setValue(op.roundness);
}
// --- Stage 17 item 6 (D32): shape geometry and keys ---
function objectHasAnyKey(value) {
  var k;
  for (k in value) if (own(value, k)) return true;
  return false;
}
function makeNativeShape(geom) {
  var shape = new Shape();
  shape.vertices = geom.vertices;
  shape.inTangents = geom.inTangents;
  shape.outTangents = geom.outTangents;
  shape.closed = geom.closed;
  return shape;
}
// A missing or unknown Star Type reports null: polygon mode hides the inner
// radius and roundness, so guessing polygon would silently mis-address a star.
function nativeStarType(item) {
  var prop = item.property(contract.batch.shapes.polygonType),
    types = contract.batch.starTypes,
    k;
  if (!prop) return null;
  for (k in types) if (own(types, k) && types[k] === prop.value) return k;
  return null;
}
// The polystar geometry fields that exist only in star mode.
function starOnlyGeometryField(key) {
  var fields = contract.batch.shapeGeometry.fields;
  return listed(fields.star, key) && !listed(fields.polygon, key);
}
function isShapeGeomKeyArray(field, value) {
  var isPair = field === "size" || field === "position";
  if (!(value instanceof Array)) return false;
  if (!isPair) return true;
  if (value.length === 0) return true;
  return typeof value[0] !== "number";
}
function hasKeyedShapeGeometry(geom) {
  var k;
  for (k in geom) if (own(geom, k) && isShapeGeomKeyArray(k, geom[k])) return true;
  return false;
}
function validateContours(contours, opIndex) {
  var limits = contract.batch.limits,
    total = 0,
    k;
  if (
    !(contours instanceof Array) ||
    contours.length < limits.pathContoursMin ||
    contours.length > limits.pathContoursMax
  )
    batchFail(
      "INVALID_VALUE",
      "createShape path contours must contain " +
        limits.pathContoursMin +
        "-" +
        limits.pathContoursMax +
        " path geometries.",
      opIndex
    );
  for (k = 0; k < contours.length; k += 1) {
    if (!batchField(contours[k], "geometry"))
      batchFail("INVALID_VALUE", "Invalid contour geometry for createShape.", opIndex);
    total += contours[k].vertices.length;
    if (total > limits.pathTotalVertices)
      batchFail(
        "LIMIT_EXCEEDED",
        "createShape path contours exceed " + limits.pathTotalVertices + " total vertices.",
        opIndex
      );
  }
}
function validShapeGeometryValue(name, value) {
  if (name === "size") return batchField(value, "size");
  if (name === "position")
    return vectorMatches(
      value,
      2,
      -contract.batch.geometryCoordinate,
      contract.batch.geometryCoordinate
    );
  if (name === "roundness") return batchField(value, "roundness");
  if (name === "points") return batchField(value, "polygonPoints");
  if (name === "rotation") return batchField(value, "shapeAngle");
  if (name === "outerRadius" || name === "innerRadius") return batchField(value, "radius");
  if (name === "outerRoundness" || name === "innerRoundness")
    return batchField(value, "starRoundness");
  if (name === "path") return batchField(value, "geometry");
  return false;
}
function validateShapeGeometryPatch(geom, opIndex) {
  var allowed = contract.batch.shapeGeometry.allFields,
    eases = ["linear", "hold", "ease", "easeIn", "easeOut"],
    key,
    raw,
    k,
    entry,
    prevFrame,
    firstVerts,
    firstClosed;
  if (!record(geom) || !objectHasAnyKey(geom))
    batchFail("INVALID_VALUE", "setShapeGeometry geometry must be a nonempty patch.", opIndex);
  for (key in geom)
    if (own(geom, key)) {
      if (!listed(allowed, key))
        batchFail("INVALID_VALUE", "Unknown setShapeGeometry field '" + key + "'.", opIndex);
      raw = geom[key];
      if (!isShapeGeomKeyArray(key, raw)) {
        if (!validShapeGeometryValue(key, raw))
          batchFail("INVALID_VALUE", "Invalid " + key + " for setShapeGeometry.", opIndex);
        continue;
      }
      if (raw.length < 1 || raw.length > contract.batch.limits.keys)
        batchFail(
          "INVALID_VALUE",
          "setShapeGeometry " +
            key +
            " keys must contain 1-" +
            contract.batch.limits.keys +
            " keys.",
          opIndex
        );
      prevFrame = -1;
      firstVerts = -1;
      firstClosed = false;
      for (k = 0; k < raw.length; k += 1) {
        entry = raw[k];
        if (
          !record(entry) ||
          !exactFields(entry, ["frame", "value", "ease"]) ||
          !integer(entry.frame, 0) ||
          entry.frame <= prevFrame ||
          typeof entry.ease !== "string" ||
          !listed(eases, entry.ease) ||
          !validShapeGeometryValue(key, entry.value)
        )
          batchFail(
            "INVALID_VALUE",
            "Invalid key " + k + " for setShapeGeometry " + key + ".",
            opIndex
          );
        prevFrame = entry.frame;
        if (key === "path") {
          if (k === 0) {
            firstVerts = entry.value.vertices.length;
            firstClosed = entry.value.closed;
          } else if (
            entry.value.vertices.length !== firstVerts ||
            entry.value.closed !== firstClosed
          ) {
            batchFail(
              "INVALID_VALUE",
              "Path morph keys must all have the same vertex count and closed flag.",
              opIndex
            );
          }
        }
      }
    }
  if (
    typeof geom.innerRadius === "number" &&
    typeof geom.outerRadius === "number" &&
    geom.innerRadius > geom.outerRadius
  )
    batchFail(
      "INVALID_VALUE",
      "setShapeGeometry star innerRadius cannot exceed outerRadius.",
      opIndex
    );
}
function preflightShapeGeometry(nodes, op, comp) {
  var shapes = contract.batch.shapes,
    geom = op.geometry,
    group = vectorGroupNodes(nodes, op.vector.slice(0, op.vector.length - 1)),
    node = group[op.vector[op.vector.length - 1] - 1],
    kind = null,
    unreadableStar = false,
    allowed,
    key,
    val,
    k,
    propState;
  for (key in geom)
    if (own(geom, key) && isShapeGeomKeyArray(key, geom[key]))
      for (k = 0; k < geom[key].length; k += 1) frameTime(comp, geom[key][k].frame);
  if (own(geom, "path") && typeof Shape !== "function")
    fail("UNSUPPORTED", "Native Shape construction is unavailable.");
  if (!node) fail("PROPERTY_NOT_FOUND", "The vector item does not exist.");
  if (node.matchName === shapes.rect) kind = "rect";
  else if (node.matchName === shapes.ellipse) kind = "ellipse";
  else if (node.matchName === shapes.polygon) {
    if (!node.starType) unreadableStar = true;
    kind = node.starType === "star" ? "star" : "polygon";
  } else if (node.matchName === shapes.pathGroup) kind = "path";
  if (kind === null)
    fail("INVALID_VALUE", "The addressed vector item is not a rect, ellipse, polystar, or path.");
  allowed = contract.batch.shapeGeometry.fields[kind];
  for (key in geom)
    if (own(geom, key)) {
      if (unreadableStar && starOnlyGeometryField(key))
        fail(
          "UNSUPPORTED",
          "Unreadable star type: inner radius and inner roundness are not writable."
        );
      if (!listed(allowed, key))
        fail("INVALID_VALUE", "Field '" + key + "' does not apply to a " + kind + " shape.");
      if (!node.paint || !node.paint[key])
        fail("PROPERTY_NOT_FOUND", "The geometry property '" + key + "' is unavailable.");
      propState = node.paint[key];
      if (propState.expressionEnabled)
        fail("UNSUPPORTED", "Expression-driven geometry properties are not writable.");
      val = geom[key];
      if (isShapeGeomKeyArray(key, val)) propState.keyed = true;
      else if (propState.keyed)
        fail("INVALID_VALUE", "Static geometry edits refuse keyed properties.");
    }
}
function shapeGeometryPropName(matchName, field) {
  var shapes = contract.batch.shapes;
  if (matchName === shapes.rect) {
    if (field === "size") return shapes.rectSize;
    if (field === "position") return shapes.rectPosition;
    if (field === "roundness") return shapes.rectRoundness;
  } else if (matchName === shapes.ellipse) {
    if (field === "size") return shapes.ellipseSize;
    if (field === "position") return shapes.ellipsePosition;
  } else if (matchName === shapes.polygon) {
    if (field === "points") return shapes.polygonPoints;
    if (field === "position") return shapes.polygonPosition;
    if (field === "rotation") return shapes.polygonRotation;
    if (field === "outerRadius") return shapes.polygonRadius;
    if (field === "innerRadius") return shapes.starInnerRadius;
    if (field === "outerRoundness") return shapes.polygonRoundness;
    if (field === "innerRoundness") return shapes.starInnerRoundness;
  } else if (matchName === shapes.pathGroup) {
    if (field === "path") return shapes.pathValue;
  }
  return null;
}
function writePathMorphKeys(property, keys, comp) {
  var i, time, keyIndex;
  clearEffectKeys(property);
  for (i = 0; i < keys.length; i += 1)
    property.setValueAtTime(frameTime(comp, keys[i].frame), makeNativeShape(keys[i].value));
  for (i = 0; i < keys.length; i += 1) {
    time = frameTime(comp, keys[i].frame);
    keyIndex = property.nearestKeyIndex(time);
    easeEffectKey(property, keyIndex, keys[i]);
  }
}
function editBatchShapeGeometry(layer, op, comp) {
  var group = vectorContents(layer, op.vector.slice(0, op.vector.length - 1)),
    index = op.vector[op.vector.length - 1],
    item,
    geom = op.geometry,
    key,
    propName,
    prop,
    val;
  if (index > group.numProperties)
    fail("PROPERTY_NOT_FOUND", "A vector item changed after preflight.");
  item = group.property(index);
  if (!item) fail("PROPERTY_NOT_FOUND", "A vector item changed after preflight.");
  for (key in geom)
    if (own(geom, key)) {
      propName = shapeGeometryPropName(item.matchName, key);
      if (!propName) fail("INVALID_VALUE", "A vector item changed after preflight.");
      prop = item.property(propName);
      if (!prop) fail("PROPERTY_NOT_FOUND", "The geometry property '" + key + "' is unavailable.");
      val = geom[key];
      if (key === "path") {
        if (isShapeGeomKeyArray(key, val)) writePathMorphKeys(prop, val, comp);
        else prop.setValue(makeNativeShape(val));
      } else if (isShapeGeomKeyArray(key, val)) {
        writeNamedKeys(prop, val, comp);
      } else {
        prop.setValue(val);
      }
    }
}
// --- End Stage 17 item 6 (D32) ---
// --- Stage 17 item 8 (D33): gradient fills and strokes ---
function gradientAddKind(opName) {
  if (opName === "addGradientFill") return "fill";
  if (opName === "addGradientStroke") return "stroke";
  return null;
}
function isGradientKeyArray(key, val) {
  if (!(val instanceof Array)) return false;
  if (key === "start" || key === "end") return val.length === 0 || typeof val[0] !== "number";
  return true;
}
function hasKeyedGradientPatch(patch) {
  var key;
  for (key in patch) if (own(patch, key) && isGradientKeyArray(key, patch[key])) return true;
  return false;
}
function gradientValueValid(key, value) {
  var G = contract.batch.gradient;
  if (key === "start" || key === "end")
    return vectorMatches(
      value,
      2,
      -contract.batch.geometryCoordinate,
      contract.batch.geometryCoordinate
    );
  if (key === "highlightLength")
    return boundedNumber(value, G.highlightLengthMin, G.highlightLengthMax);
  if (key === "highlightAngle")
    return boundedNumber(value, -G.highlightAngleBound, G.highlightAngleBound);
  if (key === "opacity") return boundedNumber(value, 0, 100);
  if (key === "width") return boundedNumber(value, 0, contract.batch.strokeWidth);
  return false;
}
function validateGradientPatch(patch, kind, opIndex) {
  var G = contract.batch.gradient,
    allowed = kind === "fill" ? G.fillFields : G.strokeFields,
    eases = ["linear", "hold", "ease", "easeIn", "easeOut"],
    key,
    val,
    k,
    entry,
    prevFrame;
  if (record(patch) && own(patch, "colors"))
    batchFail(
      "UNSUPPORTED",
      "Shape gradient colour stops (colors) are a custom gradient value that scripts cannot set.",
      opIndex
    );
  if (!record(patch) || !objectHasAnyKey(patch))
    batchFail("INVALID_VALUE", "setGradient gradient must be a nonempty patch.", opIndex);
  for (key in patch)
    if (own(patch, key)) {
      if (!listed(allowed, key)) {
        if (kind === "fill" && listed(G.strokeOnlyFields, key))
          batchFail(
            "INVALID_VALUE",
            "Stroke field '" + key + "' does not apply to a gradient fill.",
            opIndex
          );
        batchFail("INVALID_VALUE", "Unknown setGradient field '" + key + "'.", opIndex);
      }
      if (key === "lineCap" || key === "lineJoin" || key === "miterLimit") continue;
      val = patch[key];
      if (key === "type") {
        if (!(typeof val === "string" && own(contract.batch.gradientTypes, val)))
          batchFail("INVALID_VALUE", 'setGradient type must be "linear" or "radial".', opIndex);
        continue;
      }
      if (!isGradientKeyArray(key, val)) {
        if (!gradientValueValid(key, val))
          batchFail("INVALID_VALUE", "Invalid " + key + " for setGradient.", opIndex);
        continue;
      }
      if (val.length < 1 || val.length > contract.batch.limits.keys)
        batchFail(
          "INVALID_VALUE",
          "setGradient " + key + " keys must contain 1-" + contract.batch.limits.keys + " keys.",
          opIndex
        );
      prevFrame = -1;
      for (k = 0; k < val.length; k += 1) {
        entry = val[k];
        if (
          !record(entry) ||
          !exactFields(entry, ["frame", "value", "ease"]) ||
          !integer(entry.frame, 0) ||
          entry.frame <= prevFrame ||
          typeof entry.ease !== "string" ||
          !listed(eases, entry.ease) ||
          !gradientValueValid(key, entry.value)
        )
          batchFail("INVALID_VALUE", "Invalid key " + k + " for setGradient " + key + ".", opIndex);
        prevFrame = entry.frame;
      }
    }
  if (!validStrokeCapJoinMiter(patch))
    batchFail("INVALID_VALUE", "Invalid stroke cap/join/miterLimit for setGradient.", opIndex);
}
function gradientVectorNode(kind, patch) {
  var shapes = contract.batch.shapes,
    matchName = kind === "stroke" ? shapes.gradientStroke : shapes.gradientFill,
    node = {
      matchName: matchName,
      children: null,
      paint: {
        type: { keyed: false, expressionEnabled: false },
        start: { keyed: isGradientKeyArray("start", patch.start), expressionEnabled: false },
        end: { keyed: isGradientKeyArray("end", patch.end), expressionEnabled: false },
        highlightLength: {
          keyed: isGradientKeyArray("highlightLength", patch.highlightLength),
          expressionEnabled: false
        },
        highlightAngle: {
          keyed: isGradientKeyArray("highlightAngle", patch.highlightAngle),
          expressionEnabled: false
        },
        opacity: { keyed: isGradientKeyArray("opacity", patch.opacity), expressionEnabled: false }
      }
    };
  if (kind === "stroke") {
    node.paint.width = {
      keyed: isGradientKeyArray("width", patch.width),
      expressionEnabled: false
    };
    node.paint.lineCap = { keyed: false, expressionEnabled: false };
    node.paint.lineJoin = { keyed: false, expressionEnabled: false };
    node.paint.miterLimit = { keyed: false, expressionEnabled: false };
    node.lineJoinValue = own(patch, "lineJoin")
      ? contract.batch.strokeLineJoins[patch.lineJoin]
      : contract.batch.strokeLineJoins.miter;
  }
  node.gradientTypeValue = own(patch, "type")
    ? contract.batch.gradientTypes[patch.type]
    : contract.batch.gradientTypes.linear;
  return node;
}
// D33: After Effects hides Highlight Length/Angle unless the gradient type is
// radial ("property or a parent property is hidden"), so a highlight write needs
// the type radial after the patch: set in it, or already static radial.
function gradientHighlightProblem(grad, typeValue) {
  var effective = own(grad, "type") ? contract.batch.gradientTypes[grad.type] : typeValue;
  if (!own(grad, "highlightLength") && !own(grad, "highlightAngle")) return null;
  if (effective === contract.batch.gradientTypes.radial) return null;
  return 'highlightLength and highlightAngle apply only to radial gradients; After Effects hides them on linear ones. Set type "radial" in the same patch.';
}
function preflightGradient(nodes, op, comp) {
  var shapes = contract.batch.shapes,
    G = contract.batch.gradient,
    grad = op.gradient,
    group,
    node,
    isFill,
    isStroke,
    key,
    val,
    k,
    propState,
    miterErr,
    highlightErr;
  for (key in grad)
    if (own(grad, key) && isGradientKeyArray(key, grad[key]))
      for (k = 0; k < grad[key].length; k += 1) frameTime(comp, grad[key][k].frame);
  if (op.op === "addGradientFill" || op.op === "addGradientStroke") {
    group = vectorGroupNodes(nodes, op.group);
    if (op.index > group.length + 1)
      fail("INVALID_VALUE", "The added item's index exceeds the group's item count.");
    highlightErr = gradientHighlightProblem(grad, contract.batch.gradientTypes.linear);
    if (highlightErr) fail("UNSUPPORTED", highlightErr);
    group.splice(op.index - 1, 0, gradientVectorNode(gradientAddKind(op.op), grad));
    return;
  }
  group = vectorGroupNodes(nodes, op.vector.slice(0, op.vector.length - 1));
  node = group[op.vector[op.vector.length - 1] - 1];
  if (!node) fail("PROPERTY_NOT_FOUND", "The vector item does not exist.");
  isFill = node.matchName === shapes.gradientFill;
  isStroke = node.matchName === shapes.gradientStroke;
  if (!isFill && !isStroke)
    fail("INVALID_VALUE", "The addressed vector item is not a gradient fill or stroke.");
  highlightErr = gradientHighlightProblem(
    grad,
    own(node, "gradientTypeValue") ? node.gradientTypeValue : null
  );
  if (highlightErr) fail("UNSUPPORTED", highlightErr);
  if (own(grad, "type")) node.gradientTypeValue = contract.batch.gradientTypes[grad.type];
  if (isFill) {
    for (key in grad)
      if (own(grad, key) && listed(G.strokeOnlyFields, key))
        fail("INVALID_VALUE", "Stroke field '" + key + "' does not apply to a gradient fill.");
  } else if (own(grad, "miterLimit")) {
    miterErr = modifierMiterProblem(grad, own(node, "lineJoinValue") ? node.lineJoinValue : null);
    if (miterErr) fail("INVALID_VALUE", miterErr);
    if (
      !own(grad, "lineJoin") &&
      (!node.paint.lineJoin || node.paint.lineJoin.keyed || node.paint.lineJoin.expressionEnabled)
    )
      fail("INVALID_VALUE", "miterLimit needs a static miter lineJoin.");
  }
  for (key in grad)
    if (own(grad, key)) {
      if (!node.paint || !node.paint[key])
        fail("PROPERTY_NOT_FOUND", "The gradient property '" + key + "' is unavailable.");
      propState = node.paint[key];
      if (propState.expressionEnabled)
        fail("UNSUPPORTED", "Expression-driven gradient properties are not writable.");
      val = grad[key];
      if (isGradientKeyArray(key, val)) propState.keyed = true;
      else if (propState.keyed)
        fail("INVALID_VALUE", "Static gradient edits refuse keyed gradient properties.");
    }
  if (isStroke && own(grad, "lineJoin"))
    node.lineJoinValue = contract.batch.strokeLineJoins[grad.lineJoin];
}
function editBatchGradient(layer, op, comp) {
  var shapes = contract.batch.shapes,
    grad = op.gradient,
    path = op.vector,
    name = null,
    group,
    count,
    item,
    isStroke,
    opacityName,
    prop;
  if (op.op === "addGradientFill" || op.op === "addGradientStroke") {
    name = op.op === "addGradientStroke" ? shapes.gradientStroke : shapes.gradientFill;
    group = vectorContents(layer, op.group);
    if (typeof group.canAddProperty !== "function" || !group.canAddProperty(name))
      fail("UNSUPPORTED", "The target vector group cannot hold this gradient item.");
    count = group.numProperties;
    group.addProperty(name);
    group = vectorContents(layer, op.group);
    if (group.numProperties !== count + 1 || group.property(count + 1).matchName !== name)
      fail("HOST_EXCEPTION", "Native gradient addition did not append exactly one item.");
    if (op.index !== count + 1) group.property(count + 1).moveTo(op.index);
    path = op.group.concat([op.index]);
  } else {
    group = vectorContents(layer, path.slice(0, path.length - 1));
    if (path[path.length - 1] > group.numProperties)
      fail("PROPERTY_NOT_FOUND", "A vector item changed after preflight.");
    item = group.property(path[path.length - 1]);
    if (
      !item ||
      (item.matchName !== shapes.gradientFill && item.matchName !== shapes.gradientStroke)
    )
      fail("INVALID_VALUE", "A vector item changed after preflight.");
    name = item.matchName;
  }
  isStroke = name === shapes.gradientStroke;
  opacityName = isStroke ? shapes.strokeOpacity : shapes.fillOpacity;
  if (own(grad, "type"))
    vectorItem(layer, path, name)
      .property(shapes.gradientType)
      .setValue(contract.batch.gradientTypes[grad.type]);
  if (own(grad, "start")) {
    prop = vectorItem(layer, path, name).property(shapes.gradientStart);
    if (isGradientKeyArray("start", grad.start)) writeNamedKeys(prop, grad.start, comp);
    else prop.setValue(grad.start);
  }
  if (own(grad, "end")) {
    prop = vectorItem(layer, path, name).property(shapes.gradientEnd);
    if (isGradientKeyArray("end", grad.end)) writeNamedKeys(prop, grad.end, comp);
    else prop.setValue(grad.end);
  }
  if (own(grad, "highlightLength")) {
    prop = vectorItem(layer, path, name).property(shapes.gradientHighlightLength);
    if (isGradientKeyArray("highlightLength", grad.highlightLength))
      writeNamedKeys(prop, grad.highlightLength, comp);
    else prop.setValue(grad.highlightLength);
  }
  if (own(grad, "highlightAngle")) {
    prop = vectorItem(layer, path, name).property(shapes.gradientHighlightAngle);
    if (isGradientKeyArray("highlightAngle", grad.highlightAngle))
      writeNamedKeys(prop, grad.highlightAngle, comp);
    else prop.setValue(grad.highlightAngle);
  }
  if (own(grad, "opacity")) {
    prop = vectorItem(layer, path, name).property(opacityName);
    if (isGradientKeyArray("opacity", grad.opacity)) writeNamedKeys(prop, grad.opacity, comp);
    else prop.setValue(grad.opacity);
  }
  if (isStroke) {
    if (own(grad, "width")) {
      prop = vectorItem(layer, path, name).property(shapes.strokeWidth);
      if (isGradientKeyArray("width", grad.width)) writeNamedKeys(prop, grad.width, comp);
      else prop.setValue(grad.width);
    }
    writeStrokeCapJoinMiter(layer, path, name, grad);
  }
}
// --- End Stage 17 item 8 (D33) ---
function editBatchTrim(layer, op, comp) {
  var shapes = contract.batch.shapes,
    trimPatch = op["trim"],
    path = op.vector,
    group,
    count,
    item,
    writeField = function (propName, val) {
      var prop = item.property(propName);
      if (val instanceof Array) writeNamedKeys(prop, val, comp);
      else prop.setValue(val);
    };
  if (op.op === "addTrimPaths") {
    group = vectorContents(layer, op.group);
    if (typeof group.canAddProperty !== "function" || !group.canAddProperty(shapes.trimPaths))
      fail("UNSUPPORTED", "The target vector group cannot hold Trim Paths.");
    count = group.numProperties;
    group.addProperty(shapes.trimPaths);
    group = vectorContents(layer, op.group);
    if (
      group.numProperties !== count + 1 ||
      group.property(count + 1).matchName !== shapes.trimPaths
    )
      fail("HOST_EXCEPTION", "Native Trim Paths addition did not append exactly one item.");
    if (op.index !== count + 1) group.property(count + 1).moveTo(op.index);
    path = op.group.concat([op.index]);
  }
  item = vectorItem(layer, path, shapes.trimPaths);
  if (own(trimPatch, "start")) writeField(shapes.trimPathsStart, trimPatch.start);
  if (own(trimPatch, "end")) writeField(shapes.trimPathsEnd, trimPatch.end);
  if (own(trimPatch, "offset")) writeField(shapes.trimPathsOffset, trimPatch.offset);
}
// Stage 17 item 7 (D29): one shape modifier addressed by its inspected path.
// With a type the item must be that modifier; without one (remove) it must be
// one of the supported modifiers.
function vectorModifierItem(layer, path, type) {
  var group = vectorContents(layer, path.slice(0, path.length - 1)),
    index = path[path.length - 1],
    item;
  if (index > group.numProperties)
    fail("PROPERTY_NOT_FOUND", "A vector item changed after preflight.");
  item = group.property(index);
  if (!item) fail("PROPERTY_NOT_FOUND", "A vector item changed after preflight.");
  if (type === null) {
    if (modifierType(item.matchName) === null)
      fail("INVALID_VALUE", "The addressed vector item is not a shape modifier.");
    return item;
  }
  if (item.matchName !== contract.batch.shapeModifiers.types[type].matchName)
    fail("INVALID_VALUE", "A vector item changed after preflight.");
  return item;
}
// Static values, [x, y] points, named enums and named-ease keys on keyable
// params. A line join is written before the Miter Limit it governs.
function writeShapeModifierParams(item, type, params, comp) {
  var spec = contract.batch.shapeModifiers.types[type],
    key,
    param,
    property,
    value;
  for (key in spec.params)
    if (own(spec.params, key) && key !== "miterLimit" && own(params, key)) {
      param = spec.params[key];
      value = params[key];
      property = modifierProperty(item, param.prop);
      if (value instanceof Array && typeof value[0] === "object")
        writeNamedKeys(property, value, comp);
      else if (param.kind === "enum") property.setValue(param.values[value]);
      else property.setValue(value);
    }
  if (own(params, "miterLimit"))
    modifierProperty(item, spec.params.miterLimit.prop).setValue(params.miterLimit);
}
function editBatchShapeModifier(layer, op, comp) {
  var spec = contract.batch.shapeModifiers.types[op.type],
    group,
    count,
    item;
  if (op.op === "addShapeModifier") {
    if (!spec) fail("UNSUPPORTED", "Unsupported shape modifier type.");
    group = vectorContents(layer, op.group);
    if (typeof group.canAddProperty !== "function" || !group.canAddProperty(spec.matchName))
      fail("UNSUPPORTED", "The target vector group cannot hold this shape modifier.");
    count = group.numProperties;
    group.addProperty(spec.matchName);
    // Additions invalidate held indexed wrappers: reacquire from the layer root.
    group = vectorContents(layer, op.group);
    if (group.numProperties !== count + 1 || group.property(count + 1).matchName !== spec.matchName)
      fail("HOST_EXCEPTION", "Native shape modifier addition did not append exactly one item.");
    writeShapeModifierParams(group.property(count + 1), op.type, op.params, comp);
    return;
  }
  item = vectorModifierItem(layer, op.vector, op.op === "removeShapeModifier" ? null : op.type);
  if (op.op === "removeShapeModifier") {
    item.remove();
    return;
  }
  writeShapeModifierParams(item, op.type, op.params, comp);
}
function preflightLayerStyle(layer, op) {
  var ls = contract.batch.layerStyles,
    spec = ls.writable[op.style],
    inspectSpec = ls.inspect[op.style],
    stylesGroup,
    styleGroup,
    present = false,
    paramKey,
    propSpec,
    prop;
  if (layer) {
    try {
      stylesGroup = layer.property(ls.group);
    } catch (groupErr) {
      stylesGroup = null;
    }
    if (!stylesGroup) fail("UNSUPPORTED", "This layer cannot hold layer styles.");
    try {
      styleGroup = stylesGroup.property(spec.matchName);
    } catch (styleErr) {
      styleGroup = null;
    }
    present = !!(styleGroup && styleGroup.canSetEnabled);
  }
  if (!present && op.params.enabled !== false) {
    if (typeof app.executeCommand !== "function" || !app.activeViewer)
      fail("UNSUPPORTED", "Adding a layer style needs After Effects' comp viewer.");
  }
  if (present) {
    for (paramKey in op.params) {
      if (!own(op.params, paramKey) || paramKey === "enabled") continue;
      propSpec = inspectSpec.props[paramKey];
      if (!propSpec) continue;
      prop = styleGroup.property(propSpec.matchName);
      if (!prop) fail("PROPERTY_NOT_FOUND", "Layer style property is unavailable: " + paramKey);
      if (prop.expressionEnabled)
        fail("UNSUPPORTED", "Expression-driven layer style property is not writable: " + paramKey);
      if (prop.numKeys > 0)
        fail("INVALID_VALUE", "Static layer style edit refuses keyed property: " + paramKey);
    }
  }
}
// In a freshly started AE the Layer > Layer Styles commands do nothing until
// any Effect menu command has run once in the session (native-verified on AE
// 26.5, 2026-11-24). Prime once per host load: apply Effect > Generate >
// Stroke to the selected target layer and remove exactly that effect again,
// inside the plan's undo group, so the layer ends unchanged.
var layerStyleCommandsPrimed = false;
function primeLayerStyleCommands(layer) {
  var parade, before, added, id;
  if (layerStyleCommandsPrimed) return;
  id = typeof app.findMenuCommandId === "function" ? app.findMenuCommandId("Stroke") : 0;
  parade = layer.property("ADBE Effect Parade");
  if (!id || !parade) return;
  before = parade.numProperties;
  app.executeCommand(id);
  if (parade.numProperties === before + 1) {
    added = parade.property(parade.numProperties);
    if (added && added.matchName === "ADBE Stroke") added.remove();
    else fail("HOST_EXCEPTION", "Priming layer style commands added an unexpected effect.");
    // Removing the applied effect leaves no layer selected for the next
    // command; select the target again (native-verified AE 26.5).
    layer.selected = false;
    layer.selected = true;
    layerStyleCommandsPrimed = true;
  } else if (parade.numProperties !== before)
    fail("HOST_EXCEPTION", "Priming layer style commands changed the effect stack.");
}
function applyLayerStyle(comp, layer, op) {
  var ls = contract.batch.layerStyles,
    spec = ls.writable[op.style],
    inspectSpec = ls.inspect[op.style],
    stylesGroup = layer.property(ls.group),
    styleGroup,
    present,
    previous,
    selected,
    k,
    paramKey,
    propSpec,
    prop,
    val;
  if (!stylesGroup) fail("UNSUPPORTED", "This layer cannot hold layer styles.");
  styleGroup = stylesGroup.property(spec.matchName);
  present = !!(styleGroup && styleGroup.canSetEnabled);
  if (!present) {
    if (op.params.enabled === false) return;
    // The command acts on the selected layers of the comp in the active
    // viewer; a comp created in the same script needs setActive() as well.
    previous = project().activeItem;
    try {
      comp.openInViewer();
      if (app.activeViewer) app.activeViewer.setActive();
      selected = comp.selectedLayers;
      for (k = 0; k < selected.length; k += 1) selected[k].selected = false;
      layer.selected = true;
      primeLayerStyleCommands(layer);
      app.executeCommand(spec.command);
    } finally {
      if (previous instanceof CompItem && previous !== comp) previous.openInViewer();
    }
    stylesGroup = layer.property(ls.group);
    styleGroup = stylesGroup ? stylesGroup.property(spec.matchName) : null;
    if (!styleGroup || !styleGroup.canSetEnabled)
      fail(
        "UNSUPPORTED",
        "After Effects did not add the requested layer style (its Layer Styles commands may be unavailable in this AE session)."
      );
  }
  for (paramKey in op.params) {
    if (!own(op.params, paramKey) || paramKey === "enabled") continue;
    propSpec = inspectSpec.props[paramKey];
    if (!propSpec) continue;
    prop = styleGroup.property(propSpec.matchName);
    if (!prop) fail("PROPERTY_NOT_FOUND", "Layer style property is unavailable: " + paramKey);
    val = op.params[paramKey];
    if (propSpec.type === "strokePosition") val = ls.strokePositions[val];
    // Boolean-style flags are native OneD 0/1 numbers (D31, AE 26.5): write
    // 1/0, inspection reports them back as booleans.
    else if (propSpec.type === "boolean") val = val ? 1 : 0;
    prop.setValue(val);
  }
  styleGroup.enabled = op.params.enabled !== false;
}
// ---------------------------------------------------------------------------
// Stage 17 item 15 (D35): convertToShapes runs exactly ONE whitelisted menu
// command per layer kind - "Create Shapes from Text" on a text layer,
// "Create Shapes from Vector Layer" on a vector footage layer (an AI/EPS/PDF/
// SVG source). Command ids are resolved natively with app.findMenuCommandId
// because a localized AE returns 0; 0 refuses UNSUPPORTED before any write,
// and no other command is ever executed. The command acts on the selected
// layers of the comp in the active viewer, so the op saves the selection,
// makes the target comp the active viewer when needed (its only UI side
// effect), selects only the target, runs the command and restores both.
// Exactly one new shape layer must exist afterwards; anything else fails as a
// partial change ("outcome unknown" style). The new layer gets the ownership
// marker and ref; the source layer STAYS in the comp (AE turns its video
// switch off) and is never deleted. Keyed/expression Source Text converts as
// it stands on the current frame.
function sourceItemIsVector(source) {
  var file, path, dot, ext, k;
  if (
    !source ||
    typeof FootageItem !== "function" ||
    typeof SolidSource !== "function" ||
    !(source instanceof FootageItem)
  )
    return false;
  if (source.mainSource instanceof SolidSource) return false;
  file = source.file;
  path = file && file.fsName ? file.fsName : source.name;
  if (!path) return false;
  dot = path.lastIndexOf(".");
  if (dot < 0) return false;
  ext = path.substr(dot + 1).toLowerCase();
  for (k = 0; k < contract.batch.convertToShapes.vectorExtensions.length; k += 1)
    if (contract.batch.convertToShapes.vectorExtensions[k] === ext) return true;
  return false;
}
function sourceItemHasDuration(sourceItem) {
  return (
    sourceItem instanceof CompItem ||
    (sourceItem instanceof FootageItem &&
      sourceItem.hasVideo === true &&
      !!sourceItem.mainSource &&
      sourceItem.mainSource.isStill === false &&
      sourceItem.duration > 0)
  );
}
function sourceItemCanCollapse(source) {
  if (!source) return false;
  if (source instanceof CompItem) return true;
  if (!(source instanceof FootageItem)) return false;
  if (!source.hasVideo) return false;
  if (typeof SolidSource !== "undefined" && source.mainSource instanceof SolidSource) return true;
  return sourceItemIsVector(source);
}
function convertShapesKind(layer) {
  if (typeof TextLayer === "function" && layer instanceof TextLayer) return "text";
  if (sourceItemIsVector(layer.source)) return "vector";
  return null;
}
function preflightConvertToShapes(
  layer,
  op,
  comp,
  identity,
  index,
  createdTypes,
  commandMap,
  replacedSources,
  placedItems
) {
  var kind = layer ? convertShapesKind(layer) : null,
    name,
    id;
  if (replacedSources && own(replacedSources, identity)) {
    kind = sourceItemIsVector(replacedSources[identity]) ? "vector" : null;
  } else if (
    !kind &&
    !layer &&
    own(createdTypes, identity) &&
    createdTypes[identity] === "createText"
  ) {
    kind = "text";
  } else if (
    !kind &&
    !layer &&
    own(createdTypes, identity) &&
    createdTypes[identity] === "placeItem" &&
    placedItems &&
    own(placedItems, "$" + identity.substr(5))
  ) {
    kind = sourceItemIsVector(placedItems["$" + identity.substr(5)]) ? "vector" : null;
  }
  if (!kind)
    fail(
      "UNSUPPORTED",
      "convertToShapes needs a text layer or a vector footage (AI/EPS/PDF/SVG) layer; this layer is neither."
    );
  if (typeof app.findMenuCommandId !== "function" || typeof app.executeCommand !== "function")
    fail("UNSUPPORTED", "Menu commands are unavailable in this After Effects session.");
  if (typeof comp.openInViewer !== "function")
    fail("UNSUPPORTED", "This comp cannot be opened in a viewer.");
  name =
    kind === "text"
      ? contract.batch.convertToShapes.commands.text
      : contract.batch.convertToShapes.commands.vector;
  id = app.findMenuCommandId(name);
  if (!id)
    fail(
      "UNSUPPORTED",
      'After Effects reports no menu command "' +
        name +
        '" (localized build?); convertToShapes refuses instead of guessing an id.'
    );
  // Keyed by operation index: the command belongs to this one operation.
  commandMap["$op:" + index] = { kind: kind, name: name, id: id };
}
function applyConvertToShapes(comp, layer, op, index, batch, context, result, refs, converted) {
  var spec = context.convertCommands["$op:" + index],
    before = {},
    savedIds = [],
    newLayers = [],
    shapeLayers = [],
    previous,
    selected,
    newLayer,
    candidate,
    i,
    k;
  if (!spec) fail("HOST_EXCEPTION", "convertToShapes preflight did not record its command.");
  for (i = 1; i <= comp.numLayers; i += 1) before["$" + comp.layer(i).id] = true;
  previous = project().activeItem;
  selected = comp.selectedLayers;
  for (k = 0; k < selected.length; k += 1) savedIds[savedIds.length] = selected[k].id;
  try {
    if (!(previous instanceof CompItem) || previous.id !== comp.id) {
      comp.openInViewer();
      if (app.activeViewer && typeof app.activeViewer.setActive === "function")
        app.activeViewer.setActive();
    }
    // comp.selectedLayers is a fresh array on every read: deselect through the
    // snapshot, or deselecting while re-reading it skips every other layer.
    for (k = 0; k < selected.length; k += 1) selected[k].selected = false;
    layer.selected = true;
    app.executeCommand(spec.id);
  } finally {
    try {
      restoreBatchSelection(comp, savedIds);
    } catch (selectionError) {}
    if (previous instanceof CompItem && previous !== comp && previous.id !== comp.id) {
      try {
        previous.openInViewer();
      } catch (viewerError) {}
    }
  }
  for (i = 1; i <= comp.numLayers; i += 1) {
    candidate = comp.layer(i);
    if (!own(before, "$" + candidate.id)) newLayers[newLayers.length] = candidate;
  }
  for (i = 0; i < newLayers.length; i += 1)
    if (
      typeof ShapeLayer === "function" &&
      newLayers[i] instanceof ShapeLayer &&
      newLayers[i].containingComp &&
      newLayers[i].containingComp.id === comp.id
    )
      shapeLayers[shapeLayers.length] = newLayers[i];
  if (newLayers.length !== 1 || shapeLayers.length !== 1)
    fail(
      "HOST_EXCEPTION",
      'The "' +
        spec.name +
        '" command did not leave exactly one new shape layer; inspect AE and do not replay this plan (one manual Ctrl+Z reverts its undo group).'
    );
  newLayer = shapeLayers[0];
  uniqueId(result.createdLayerIds, newLayer.id);
  uniqueId(result.changedLayerIds, newLayer.id);
  // AE turns the source layer's video switch off; the layer itself stays.
  uniqueId(result.changedLayerIds, layer.id);
  markCreated(newLayer, batch.taskId);
  if (op.ref !== null) {
    refs[op.ref] = newLayer.id;
    context.targets["$ref:" + op.ref] = newLayer;
  }
  converted[converted.length] = {
    operationIndex: index,
    createdLayerId: newLayer.id,
    sourceLayerId: layer.id
  };
}
// ---------------------------------------------------------------------------
function restoreBatchSelection(comp, ids) {
  var i,
    layer,
    surviving = [],
    current = comp.selectedLayers,
    unchanged;
  for (i = 0; i < ids.length; i += 1) {
    layer = project().layerByID(ids[i]);
    if (layer && layer.containingComp && layer.containingComp.id === comp.id)
      surviving[surviving.length] = ids[i];
  }
  ids = surviving;
  unchanged = current.length === ids.length;
  if (unchanged)
    for (i = 0; i < ids.length; i += 1) if (current[i].id !== ids[i]) unchanged = false;
  if (unchanged) return;
  for (i = 0; i < current.length; i += 1) current[i].selected = false;
  // Restore captured click order, not comp index order; never infer by name.
  for (i = 0; i < ids.length; i += 1) {
    layer = project().layerByID(ids[i]);
    if (!layer || !layer.containingComp || layer.containingComp.id !== comp.id)
      fail("LAYER_NOT_FOUND", "A selected layer disappeared during the batch.");
    layer.selected = true;
  }
}
// Stage 9b effects. Effects have no native IDs: a batch tracks each layer's
// effects as ordered tokens ("i:<n>" inspected index, "r:<ref>" addEffect
// ref, "-" otherwise) and reacquires wrappers by index after every change.
function effectParade(layer) {
  var parade = layer.property(contract.batch.effects.parade);
  if (!parade || typeof parade.addProperty !== "function")
    fail("UNSUPPORTED", "This layer type cannot hold effects.");
  return parade;
}
function effectToken(target) {
  if (own(target, "ref")) return "r:" + target.ref;
  return "i:" + target.index;
}
// Parameters can sit inside native property groups; built-in params and the
// effect's mask list are never parameters.
function findEffectParam(group, matchName) {
  var i, property, found;
  for (i = 1; i <= group.numProperties; i += 1) {
    property = group.property(i);
    if (listed(contract.batch.effects.skippedGroups, property.matchName)) continue;
    if (property.propertyType === PropertyType.PROPERTY) {
      if (property.matchName === matchName) return property;
    } else {
      found = findEffectParam(property, matchName);
      if (found) return found;
    }
  }
  return null;
}
function installedEffects() {
  var names = {},
    i;
  if (!app.effects || typeof app.effects.length !== "number")
    fail("UNSUPPORTED", "Installed effect enumeration is unavailable.");
  for (i = 0; i < app.effects.length; i += 1) names["$" + app.effects[i].matchName] = true;
  return names;
}
function ensureEffectModel(effectModels, identity, layer) {
  var j;
  if (own(effectModels, identity)) return effectModels[identity];
  if (!layer) fail("UNSUPPORTED", "This layer type cannot hold effects.");
  effectModels[identity] = nativeEffectSlots(layer);
  if (!inspectedIdentity(identity))
    for (j = 0; j < effectModels[identity].length; j += 1) {
      effectModels[identity][j].token = "-";
      effectModels[identity][j].nativeIndex = 0;
    }
  return effectModels[identity];
}
function effectTokensFor(effectTokens, op, layer) {
  var identity = targetIdentity(op.layer),
    j;
  if (!own(effectTokens, identity)) {
    effectTokens[identity] = [];
    for (j = 1; j <= effectParade(layer).numProperties; j += 1)
      effectTokens[identity][j - 1] = inspectedIdentity(identity) ? "i:" + j : "-";
  }
  return effectTokens[identity];
}
function nativeEffectSlots(layer) {
  var parade = effectParade(layer),
    slots = [],
    i;
  for (i = 1; i <= parade.numProperties; i += 1)
    slots[slots.length] = {
      token: "i:" + i,
      matchName: parade.property(i).matchName,
      nativeIndex: i
    };
  return slots;
}
function effectSlotIndex(slots, op) {
  var token = effectToken(op.effect),
    i;
  for (i = 0; i < slots.length; i += 1)
    if (slots[i].token === token) {
      if (own(op.effect, "matchName") && slots[i].matchName !== op.effect.matchName)
        fail("PROPERTY_NOT_FOUND", "The inspected effect index names another effect.");
      return i;
    }
  fail("PROPERTY_NOT_FOUND", "The effect does not exist or was removed earlier in this batch.");
}
// Native authority over parameter type and range for a self-describing value.
function checkEffectValue(property, value, keyed, exprCleared) {
  var type = property.propertyValueType,
    wanted = null;
  if (!exprCleared && property.expressionEnabled)
    fail("UNSUPPORTED", "Expression-driven effect parameters are not writable.");
  if (typeof property.setValue !== "function")
    fail("PROPERTY_NOT_FOUND", "The effect parameter is not writable.");
  if (keyed && !property.canVaryOverTime)
    fail("PROPERTY_NOT_ANIMATABLE", "The effect parameter cannot be animated.");
  if (typeof value === "boolean" || typeof value === "number") wanted = PropertyValueType.OneD;
  else if (typeof value === "string") wanted = PropertyValueType.COLOR;
  else if (value === null || record(value)) wanted = PropertyValueType.LAYER_INDEX;
  else if (value.length === 2) {
    wanted = PropertyValueType.TwoD;
    if (type === PropertyValueType.TwoD_SPATIAL) wanted = type;
  } else {
    wanted = PropertyValueType.ThreeD;
    if (type === PropertyValueType.ThreeD_SPATIAL) wanted = type;
  }
  if (type !== wanted) fail("INVALID_VALUE", "The value does not match the effect parameter type.");
  if (typeof value === "number") {
    if (
      (property.hasMin && value < property.minValue) ||
      (property.hasMax && value > property.maxValue)
    )
      fail("INVALID_VALUE", "The value is outside the effect parameter's native range.");
    if (property.isDropdownEffect && Math.floor(value) !== value)
      fail("INVALID_VALUE", "Dropdown values are 1-based item indexes.");
  }
}
function nativeEffectValue(value, comp, context, selfLayer) {
  var layer;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string")
    return [
      parseInt(value.substr(1, 2), 16) / 255,
      parseInt(value.substr(3, 2), 16) / 255,
      parseInt(value.substr(5, 2), 16) / 255,
      1
    ];
  if (value === null) return 0;
  if (record(value)) {
    if (own(value, "self") && value.self === true) return selfLayer.index;
    layer = context.targets[targetIdentity(value)];
    if (!layer || !layer.containingComp || layer.containingComp.id !== comp.id)
      fail("LAYER_NOT_FOUND", "A layer parameter names a missing layer.");
    return layer.index;
  }
  return value;
}
// Layer parameters may name any live layer of the comp, locked or not, or {self: true}.
function preflightEffectLink(value, comp, context, deleted) {
  var identity, layer;
  if (!record(value)) return;
  if (own(value, "self") && value.self === true) return;
  identity = targetIdentity(value);
  if (own(deleted, identity))
    fail("LAYER_NOT_FOUND", "A layer parameter names a deleted or precomposed layer.");
  if (own(value, "ref")) {
    if (!own(context.targets, identity))
      fail("LAYER_NOT_FOUND", "A layer parameter names an unknown layer reference.");
    return;
  }
  layer = project().layerByID(value.id);
  if (!layer || !layer.containingComp || layer.containingComp.id !== comp.id)
    fail("LAYER_NOT_FOUND", "A layer parameter names a layer outside the comp.");
  context.targets[identity] = layer;
}
function preflightEffect(
  op,
  slots,
  layer,
  comp,
  context,
  deleted,
  installed,
  expressionModels,
  identity
) {
  var i, index, slot, values, property, effect, keyed, exprKey, exprCleared;
  if (typeof slots === "string")
    fail("UNSUPPORTED", "The effects of this layer are not modelled; inspect it after the plan.");
  if (op.op === "applyPreset") {
    preflightPreset(op, layer, slots, comp, context, deleted, installed);
    return;
  }
  if (slots.sealed) fail("UNSUPPORTED", sealedEffectsMessage());
  if (op.op === "addEffect") {
    if (!own(installed, "$" + op.effect))
      fail("UNSUPPORTED", "After Effects no longer lists this effect.");
    if (layer && !effectParade(layer).canAddProperty(op.effect))
      fail("UNSUPPORTED", "This layer cannot hold the requested effect.");
    if (slots.length >= contract.batch.limits.effectsPerLayer)
      fail("LIMIT_EXCEEDED", "A layer holds at most 16 effects after an add.");
    for (i = 0; i < op.params.length; i += 1)
      preflightEffectLink(op.params[i].value, comp, context, deleted);
    slot = { token: "-", matchName: op.effect, nativeIndex: 0 };
    if (op.effectRef !== null) slot.token = "r:" + op.effectRef;
    slots[slots.length] = slot;
    return;
  }
  index = effectSlotIndex(slots, op);
  slot = slots[index];
  if (op.op === "removeEffect") slots.splice(index, 1);
  else if (op.op === "setEffectOrder") {
    if (op.index > slots.length)
      fail("INVALID_VALUE", "Effect index exceeds the layer's effect count at this operation.");
    slots.splice(index, 1);
    slots.splice(op.index - 1, 0, slot);
  } else if (op.op === "setEffectParams" || op.op === "setEffectKeys") {
    if (!listed(contract.batch.effects.matchNames, slot.matchName))
      fail("UNSUPPORTED", "Parameters of effects outside the catalog are not writable.");
    values = [];
    keyed = op.op === "setEffectKeys";
    if (keyed) {
      for (i = 0; i < op.keys.length; i += 1) {
        frameTime(comp, op.keys[i].frame);
        values[values.length] = { param: op.param, value: op.keys[i].value };
        // D27: custom eases need native temporal easing on the parameter.
        if (op.keys[i].ease === "custom" && typeof KeyframeEase !== "function")
          fail("UNSUPPORTED", "Native temporal easing is unavailable.");
      }
    } else values = op.params;
    for (i = 0; i < values.length; i += 1) {
      preflightEffectLink(values[i].value, comp, context, deleted);
      exprCleared = false;
      if (expressionModels && identity) {
        exprKey = identity + "/effect:" + slot.token + "/" + values[i].param;
        if (own(expressionModels, exprKey)) {
          if (expressionModels[exprKey] === true)
            fail("UNSUPPORTED", "Expression-driven effect parameters are not writable.");
          exprCleared = true;
        }
      }
      // Native checks need the unchanged native effect; added effects are
      // checked by the core against the catalog captured in real AE.
      if (slot.nativeIndex > 0 && layer) {
        effect = effectParade(layer).property(slot.nativeIndex);
        property = findEffectParam(effect, values[i].param);
        if (!property) fail("PROPERTY_NOT_FOUND", "The effect has no such parameter.");
        checkEffectValue(property, values[i].value, keyed, exprCleared);
      }
    }
  }
}
function clearEffectKeys(property) {
  var i;
  for (i = property.numKeys; i >= 1; i -= 1) property.removeKey(i);
}
// Named easing as in setKeyframes; ease arrays take AE's own length per key.
function easeEffectKey(property, index, key) {
  var count,
    eases,
    i,
    incoming,
    outgoing,
    ease = key.ease;
  // D27: custom eases carry one {speed, influence} descriptor per side,
  // replicated across AE's own per-key ease-array length.
  if (ease === "custom") {
    var inArr = [],
      outArr = [];
    property.setInterpolationTypeAtKey(
      index,
      KeyframeInterpolationType.BEZIER,
      KeyframeInterpolationType.BEZIER
    );
    property.setTemporalAutoBezierAtKey(index, false);
    property.setTemporalContinuousAtKey(index, false);
    count = property.keyInTemporalEase(index).length;
    for (i = 0; i < count; i += 1) {
      inArr[inArr.length] = new KeyframeEase(key.incoming[0].speed, key.incoming[0].influence);
      outArr[outArr.length] = new KeyframeEase(key.outgoing[0].speed, key.outgoing[0].influence);
    }
    property.setTemporalEaseAtKey(index, inArr, outArr);
    return;
  }
  if (ease === "hold") {
    property.setInterpolationTypeAtKey(
      index,
      KeyframeInterpolationType.HOLD,
      KeyframeInterpolationType.HOLD
    );
    return;
  }
  if (ease === "linear") {
    property.setInterpolationTypeAtKey(
      index,
      KeyframeInterpolationType.LINEAR,
      KeyframeInterpolationType.LINEAR
    );
    return;
  }
  property.setInterpolationTypeAtKey(
    index,
    KeyframeInterpolationType.BEZIER,
    KeyframeInterpolationType.BEZIER
  );
  property.setTemporalAutoBezierAtKey(index, false);
  property.setTemporalContinuousAtKey(index, false);
  count = property.keyInTemporalEase(index).length;
  eases = [];
  for (i = 0; i < count; i += 1) eases[eases.length] = new KeyframeEase(0, 100 / 3);
  property.setTemporalEaseAtKey(index, eases, eases);
  incoming = KeyframeInterpolationType.BEZIER;
  outgoing = KeyframeInterpolationType.BEZIER;
  if (ease === "easeOut") incoming = KeyframeInterpolationType.LINEAR;
  if (ease === "easeIn") outgoing = KeyframeInterpolationType.LINEAR;
  property.setInterpolationTypeAtKey(index, incoming, outgoing);
}
function applyEffect(op, layer, tokens, comp, context) {
  var parade = effectParade(layer),
    index,
    effect,
    property,
    i,
    key,
    time;
  if (op.op === "applyPreset") return applyPresetOperation(op, layer, tokens, comp, context);
  if (op.op === "addEffect") {
    parade.addProperty(op.effect);
    index = effectParade(layer).numProperties;
    if (op.name !== null) effectParade(layer).property(index).name = op.name;
    effect = effectParade(layer).property(index);
    for (i = 0; i < op.params.length; i += 1) {
      property = findEffectParam(effect, op.params[i].param);
      if (!property) fail("PROPERTY_NOT_FOUND", "The added effect has no such parameter.");
      checkEffectValue(property, op.params[i].value, false);
      property.setValue(nativeEffectValue(op.params[i].value, comp, context, layer));
    }
    tokens[tokens.length] = "-";
    if (op.effectRef !== null) tokens[tokens.length - 1] = "r:" + op.effectRef;
    return;
  }
  key = effectToken(op.effect);
  index = -1;
  for (i = 0; i < tokens.length; i += 1) if (tokens[i] === key) index = i;
  if (index < 0) fail("PROPERTY_NOT_FOUND", "The effect changed after preflight.");
  effect = parade.property(index + 1);
  if (own(op.effect, "matchName") && effect.matchName !== op.effect.matchName)
    fail("PROPERTY_NOT_FOUND", "The effect changed after preflight.");
  if (op.op === "removeEffect") {
    effect.remove();
    tokens.splice(index, 1);
  } else if (op.op === "setEffectEnabled") effect.enabled = op.enabled;
  else if (op.op === "setEffectOrder") {
    effect.moveTo(op.index);
    tokens.splice(index, 1);
    tokens.splice(op.index - 1, 0, key);
  } else if (op.op === "setEffectParams")
    for (i = 0; i < op.params.length; i += 1) {
      property = findEffectParam(effectParade(layer).property(index + 1), op.params[i].param);
      if (!property) fail("PROPERTY_NOT_FOUND", "The effect has no such parameter.");
      checkEffectValue(property, op.params[i].value, false);
      // A static value replaces the parameter's keys (operations contract).
      clearEffectKeys(property);
      property.setValue(nativeEffectValue(op.params[i].value, comp, context, layer));
    }
  else {
    property = findEffectParam(effect, op.param);
    if (!property) fail("PROPERTY_NOT_FOUND", "The effect has no such parameter.");
    for (i = 0; i < op.keys.length; i += 1) checkEffectValue(property, op.keys[i].value, true);
    // The key list replaces every existing key; values first, then easing.
    clearEffectKeys(property);
    for (i = 0; i < op.keys.length; i += 1)
      property.setValueAtTime(
        frameTime(comp, op.keys[i].frame),
        nativeEffectValue(op.keys[i].value, comp, context)
      );
    for (i = 0; i < op.keys.length; i += 1) {
      time = frameTime(comp, op.keys[i].frame);
      key = property.nearestKeyIndex(time);
      easeEffectKey(property, key, op.keys[i]);
      // Effect points can report isSpatial with a non-spatial TwoD value type
      // (Gradient Ramp, AE 26.5); only spatial value types take tangents.
      if (
        property.propertyValueType === PropertyValueType.TwoD_SPATIAL ||
        property.propertyValueType === PropertyValueType.ThreeD_SPATIAL
      )
        linearSpatialKey(property, key);
    }
  }
}
// ---- Stage 17 item 2 masks ----
function maskParade(layer) {
  var parade = layer.property(contract.batch.masks.parade);
  if (!parade || typeof parade.addProperty !== "function")
    fail("UNSUPPORTED", "This layer type cannot hold masks.");
  return parade;
}
function maskToken(target) {
  if (own(target, "ref")) return "r:" + target.ref;
  return "i:" + target.index;
}
function maskPropState(atom, matchName) {
  var prop = atom.property(matchName);
  return {
    keyed: prop ? prop.numKeys > 0 : false,
    expressionEnabled: prop ? !!prop.expressionEnabled : false
  };
}
function nativeMaskSlots(layer) {
  var M = contract.batch.masks,
    parade = maskParade(layer),
    slots = [],
    i,
    atom;
  if (parade.numProperties > contract.batch.limits.inspectMasks) return "incomplete";
  for (i = 1; i <= parade.numProperties; i += 1) {
    atom = parade.property(i);
    slots[slots.length] = {
      token: "i:" + i,
      nativeIndex: i,
      locked: !!atom.locked,
      path: maskPropState(atom, M.shape),
      feather: maskPropState(atom, M.feather),
      opacity: maskPropState(atom, M.opacity),
      expansion: maskPropState(atom, M.expansion)
    };
  }
  return slots;
}
function copyMaskSlotsForClone(slots) {
  var out = [],
    i,
    s;
  for (i = 0; i < slots.length; i += 1) {
    s = slots[i];
    out[out.length] = {
      token: "-",
      nativeIndex: 0,
      locked: s.locked,
      path: { keyed: s.path.keyed, expressionEnabled: s.path.expressionEnabled },
      feather: { keyed: s.feather.keyed, expressionEnabled: s.feather.expressionEnabled },
      opacity: { keyed: s.opacity.keyed, expressionEnabled: s.opacity.expressionEnabled },
      expansion: { keyed: s.expansion.keyed, expressionEnabled: s.expansion.expressionEnabled }
    };
  }
  return out;
}
function ensureMaskModel(maskModels, identity, op, layer, origins) {
  var sourceSlots;
  if (own(maskModels, identity)) return maskModels[identity];
  if (!layer) {
    if (own(origins, identity) && origins[identity]) {
      sourceSlots = nativeMaskSlots(origins[identity]);
      if (typeof sourceSlots === "string") maskModels[identity] = sourceSlots;
      else maskModels[identity] = copyMaskSlotsForClone(sourceSlots);
      return maskModels[identity];
    }
    fail("UNSUPPORTED", "This layer type cannot hold masks.");
  }
  maskModels[identity] = nativeMaskSlots(layer);
  if (!inspectedIdentity(identity) && typeof maskModels[identity] !== "string")
    maskModels[identity] = copyMaskSlotsForClone(maskModels[identity]);
  return maskModels[identity];
}
function maskSlotIndex(slots, op) {
  var token = maskToken(op.mask),
    i;
  for (i = 0; i < slots.length; i += 1) if (slots[i].token === token) return i;
  fail("PROPERTY_NOT_FOUND", "The mask does not exist or was removed earlier in this batch.");
}
function maskKeyMatchName(property) {
  var M = contract.batch.masks;
  if (property === "path") return M.shape;
  if (property === "feather") return M.feather;
  if (property === "opacity") return M.opacity;
  return M.expansion;
}
function preflightMask(op, slots, layer, comp) {
  var i, index, slot, prop, checkKeyed;
  if (slots === null) fail("UNSUPPORTED", "This layer type cannot hold masks.");
  if (typeof slots === "string")
    fail("LIMIT_EXCEEDED", "The layer has more masks than the inspected bound.");
  if (op.op === "addMask") {
    if (typeof Shape !== "function")
      fail("UNSUPPORTED", "Native Shape constructor is unavailable.");
    if (layer && !maskParade(layer).canAddProperty(contract.batch.masks.atom))
      fail("UNSUPPORTED", "This layer cannot hold masks.");
    if (slots.length >= contract.batch.limits.inspectMasks)
      fail("LIMIT_EXCEEDED", "Resulting layer would exceed the mask inspection limit.");
    slot = {
      token: "-",
      nativeIndex: 0,
      locked: false,
      path: { keyed: false, expressionEnabled: false },
      feather: { keyed: false, expressionEnabled: false },
      opacity: { keyed: false, expressionEnabled: false },
      expansion: { keyed: false, expressionEnabled: false }
    };
    if (op.ref !== null) slot.token = "r:" + op.ref;
    slots[slots.length] = slot;
    return;
  }
  index = maskSlotIndex(slots, op);
  slot = slots[index];
  if (slot.locked) fail("LAYER_LOCKED", "The mask is locked.");
  if (op.op === "removeMask") {
    slots.splice(index, 1);
    return;
  }
  if (op.op === "setMask") {
    if (own(op.patch, "shape") && typeof Shape !== "function")
      fail("UNSUPPORTED", "Native Shape constructor is unavailable.");
    checkKeyed = function (name) {
      if (slot[name].expressionEnabled)
        fail("UNSUPPORTED", "Expression-driven mask properties are not writable.");
      if (slot[name].keyed) fail("INVALID_VALUE", "Remove keys before setting a static value.");
    };
    if (own(op.patch, "shape")) checkKeyed("path");
    if (own(op.patch, "feather")) checkKeyed("feather");
    if (own(op.patch, "opacity")) checkKeyed("opacity");
    if (own(op.patch, "expansion")) checkKeyed("expansion");
    return;
  }
  if (op.op === "setMaskExpression") {
    if (op.expression !== null) requireExpressionEngine();
    if (slot.nativeIndex > 0 && layer)
      checkExpressionTarget(
        maskParade(layer).property(slot.nativeIndex).property(maskKeyMatchName(op.property))
      );
    if (op.expression === null && !slot[op.property].expressionEnabled)
      fail("INVALID_VALUE", "The property has no expression to remove.");
    slot[op.property].expressionEnabled = op.expression !== null;
    return;
  }
  if (op.property === "path" && typeof Shape !== "function")
    fail("UNSUPPORTED", "Native Shape constructor is unavailable.");
  if (slot[op.property].expressionEnabled)
    fail("UNSUPPORTED", "Expression-driven mask properties are not writable.");
  if (slot.nativeIndex > 0 && layer) {
    prop = maskParade(layer).property(slot.nativeIndex).property(maskKeyMatchName(op.property));
    if (!prop) fail("PROPERTY_NOT_FOUND", "The mask property is unavailable.");
    if (!prop.canVaryOverTime)
      fail("PROPERTY_NOT_ANIMATABLE", "The mask property cannot be animated.");
  }
  for (i = 0; i < op.keys.length; i += 1) frameTime(comp, op.keys[i].frame);
  slot[op.property].keyed = true;
}
function buildMaskShape(spec) {
  var shape = new Shape(),
    b,
    cx,
    cy,
    rx,
    ry,
    kx,
    ky,
    k,
    i,
    zeros;
  if (own(spec, "rect")) {
    b = spec.rect;
    shape.vertices = [
      [b.x, b.y],
      [b.x + b.width, b.y],
      [b.x + b.width, b.y + b.height],
      [b.x, b.y + b.height]
    ];
    shape.inTangents = [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0]
    ];
    shape.outTangents = [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0]
    ];
    shape.closed = true;
    return shape;
  }
  if (own(spec, "ellipse")) {
    b = spec.ellipse;
    k = contract.batch.masks.ellipseKappa;
    rx = b.width / 2;
    ry = b.height / 2;
    cx = b.x + rx;
    cy = b.y + ry;
    kx = rx * k;
    ky = ry * k;
    shape.vertices = [
      [cx, b.y],
      [b.x + b.width, cy],
      [cx, b.y + b.height],
      [b.x, cy]
    ];
    shape.inTangents = [
      [-kx, 0],
      [0, -ky],
      [kx, 0],
      [0, ky]
    ];
    shape.outTangents = [
      [kx, 0],
      [0, ky],
      [-kx, 0],
      [0, -ky]
    ];
    shape.closed = true;
    return shape;
  }
  b = spec.path;
  shape.vertices = b.vertices;
  zeros = [];
  if (!own(b, "inTangents") || !own(b, "outTangents"))
    for (i = 0; i < b.vertices.length; i += 1) zeros[zeros.length] = [0, 0];
  shape.inTangents = own(b, "inTangents") ? b.inTangents : zeros;
  shape.outTangents = own(b, "outTangents") ? b.outTangents : zeros;
  shape.closed = b.closed;
  return shape;
}
function maskTokensFor(maskTokens, op, layer) {
  var identity = targetIdentity(op.layer),
    j;
  if (!own(maskTokens, identity)) {
    maskTokens[identity] = [];
    for (j = 1; j <= maskParade(layer).numProperties; j += 1)
      maskTokens[identity][j - 1] = inspectedIdentity(identity) ? "i:" + j : "-";
  }
  return maskTokens[identity];
}
function applyMask(op, layer, tokens, comp) {
  var M = contract.batch.masks,
    parade = maskParade(layer),
    added,
    index,
    atom,
    prop,
    key,
    i,
    time,
    kIdx,
    modeName,
    invVal,
    featherVal,
    opacityVal,
    expansionVal,
    val;
  if (op.op === "addMask") {
    added = parade.addProperty(M.atom);
    parade = maskParade(layer);
    if (
      !added ||
      typeof added.propertyIndex !== "number" ||
      added.propertyIndex !== parade.numProperties
    )
      fail("HOST_EXCEPTION", "Added mask did not bind to the end of ADBE Mask Parade.");
    index = added.propertyIndex;
    atom = parade.property(index);
    if (!atom) fail("HOST_EXCEPTION", "Added mask could not be reacquired from ADBE Mask Parade.");
    atom.property(M.shape).setValue(buildMaskShape(op.mask.shape));
    modeName = "add";
    if (own(op.mask, "mode")) modeName = op.mask.mode;
    atom.maskMode = M.modes[modeName];
    invVal = false;
    if (own(op.mask, "inverted")) invVal = !!op.mask.inverted;
    atom.inverted = invVal;
    featherVal = [0, 0];
    if (own(op.mask, "feather")) featherVal = op.mask.feather;
    atom.property(M.feather).setValue(featherVal);
    opacityVal = 100;
    if (own(op.mask, "opacity")) opacityVal = op.mask.opacity;
    atom.property(M.opacity).setValue(opacityVal);
    expansionVal = 0;
    if (own(op.mask, "expansion")) expansionVal = op.mask.expansion;
    atom.property(M.expansion).setValue(expansionVal);
    if (own(op.mask, "name")) atom.name = op.mask.name;
    tokens[tokens.length] = "-";
    if (op.ref !== null) tokens[tokens.length - 1] = "r:" + op.ref;
    return;
  }
  key = maskToken(op.mask);
  index = -1;
  for (i = 0; i < tokens.length; i += 1) if (tokens[i] === key) index = i;
  if (index < 0) fail("PROPERTY_NOT_FOUND", "The mask changed after preflight.");
  atom = maskParade(layer).property(index + 1);
  if (!atom) fail("PROPERTY_NOT_FOUND", "The mask changed after preflight.");
  if (op.op === "removeMask") {
    atom.remove();
    tokens.splice(index, 1);
    return;
  }
  if (op.op === "setMask") {
    if (own(op.patch, "shape")) atom.property(M.shape).setValue(buildMaskShape(op.patch.shape));
    if (own(op.patch, "mode")) atom.maskMode = M.modes[op.patch.mode];
    if (own(op.patch, "inverted")) atom.inverted = !!op.patch.inverted;
    if (own(op.patch, "feather")) atom.property(M.feather).setValue(op.patch.feather);
    if (own(op.patch, "opacity")) atom.property(M.opacity).setValue(op.patch.opacity);
    if (own(op.patch, "expansion")) atom.property(M.expansion).setValue(op.patch.expansion);
    if (own(op.patch, "name")) atom.name = op.patch.name;
    return;
  }
  prop = atom.property(maskKeyMatchName(op.property));
  if (op.op === "setMaskExpression") {
    writeExpression(prop, op.expression, layer, comp);
    return;
  }
  if (!prop) fail("PROPERTY_NOT_FOUND", "The mask property is unavailable.");
  clearEffectKeys(prop);
  for (i = 0; i < op.keys.length; i += 1) {
    val = op.keys[i].value;
    if (op.property === "path") val = buildMaskShape(val);
    prop.setValueAtTime(frameTime(comp, op.keys[i].frame), val);
  }
  for (i = 0; i < op.keys.length; i += 1) {
    time = frameTime(comp, op.keys[i].frame);
    kIdx = prop.nearestKeyIndex(time);
    easeEffectKey(prop, kIdx, op.keys[i]);
  }
}
// ---- Stage 17 item 5 (D28): text animators, Source Text keys, range styles ----
// Like targetText but allows keyed Source Text (setTextKeys replaces the keys).
function targetTextSource(layer) {
  var path = contract.batch.textDocumentPath,
    source;
  if (!(layer instanceof TextLayer)) fail("UNSUPPORTED", "Text edits require a text layer.");
  source = layer.property(path[0]);
  if (source) source = source.property(path[1]);
  if (!source || typeof source.setValue !== "function")
    fail("PROPERTY_NOT_FOUND", "Source Text is unavailable.");
  if (source.expressionEnabled)
    fail("UNSUPPORTED", "Expression-driven Source Text is not writable.");
  if (!source.value || typeof source.value.text !== "string")
    fail("INVALID_VALUE", "Source Text has an unexpected value type.");
  return source;
}
function animatorParade(layer) {
  var A = contract.batch.textAnimators,
    group = layer.property(A.textGroup),
    parade = group ? group.property(A.parade) : null;
  if (!parade || typeof parade.addProperty !== "function")
    fail("UNSUPPORTED", "This layer cannot hold text animators.");
  return parade;
}
function animatorToken(target) {
  if (own(target, "ref")) return "r:" + target.ref;
  return "i:" + target.index;
}
function animatorPropState(holder, matchName) {
  var prop = holder.property(matchName);
  return {
    keyed: prop ? prop.numKeys > 0 : false,
    expressionEnabled: prop ? !!prop.expressionEnabled : false
  };
}
function nativeAnimatorSlots(layer) {
  var A = contract.batch.textAnimators,
    parade = animatorParade(layer),
    slots = [],
    i,
    j,
    atom,
    sels,
    sel;
  if (parade.numProperties > contract.batch.limits.inspectTextAnimators) return "incomplete";
  for (i = 1; i <= parade.numProperties; i += 1) {
    atom = parade.property(i);
    var selectors = [];
    sels = atom ? atom.property(A.selectors) : null;
    if (sels)
      for (j = 1; j <= sels.numProperties; j += 1) {
        sel = sels.property(j);
        selectors[selectors.length] = {
          matchName: sel.matchName,
          start: animatorPropState(sel, A.start),
          end: animatorPropState(sel, A.end),
          offset: animatorPropState(sel, A.offset)
        };
      }
    slots[slots.length] = {
      token: "i:" + i,
      nativeIndex: i,
      name: atom ? atom.name : "",
      selectors: selectors
    };
  }
  return slots;
}
function copyAnimatorSlotsForClone(slots) {
  var out = [],
    i,
    s;
  for (i = 0; i < slots.length; i += 1) {
    s = slots[i];
    out[out.length] = {
      token: "-",
      nativeIndex: 0,
      name: s.name,
      selectors: s.selectors
    };
  }
  return out;
}
function ensureAnimatorModel(animatorModels, identity, op, layer, origins) {
  var sourceSlots;
  if (own(animatorModels, identity)) return animatorModels[identity];
  if (!layer) {
    if (own(origins, identity) && origins[identity]) {
      sourceSlots = nativeAnimatorSlots(origins[identity]);
      if (typeof sourceSlots === "string") animatorModels[identity] = sourceSlots;
      else animatorModels[identity] = copyAnimatorSlotsForClone(sourceSlots);
      return animatorModels[identity];
    }
    fail("UNSUPPORTED", "This layer cannot hold text animators.");
  }
  if (!(layer instanceof TextLayer))
    fail("UNSUPPORTED", "Text animator edits require a text layer.");
  animatorModels[identity] = nativeAnimatorSlots(layer);
  if (!inspectedIdentity(identity) && typeof animatorModels[identity] !== "string")
    animatorModels[identity] = copyAnimatorSlotsForClone(animatorModels[identity]);
  return animatorModels[identity];
}
function animatorSlotIndex(slots, op) {
  var token = animatorToken(op.animator),
    i;
  for (i = 0; i < slots.length; i += 1) if (slots[i].token === token) return i;
  fail("PROPERTY_NOT_FOUND", "The animator does not exist or was removed earlier in this batch.");
}
function selectorFieldCheck(selector, field, value, comp) {
  var i;
  // Keys under an expression would be overridden by it: refuse both writes.
  if (selector[field].expressionEnabled)
    fail("UNSUPPORTED", "Expression-driven selector properties are not writable.");
  if (typeof value === "number") {
    if (selector[field].keyed)
      fail("INVALID_VALUE", "Remove keys before setting a static selector value.");
    return;
  }
  for (i = 0; i < value.length; i += 1) frameTime(comp, value[i].frame);
  selector[field].keyed = true;
}
function preflightTextAnimator(op, slots, layer, comp) {
  var index,
    slot,
    selectorIndex,
    selector,
    fields = ["start", "end", "offset"],
    f;
  if (slots === null) fail("UNSUPPORTED", "This layer type cannot hold text animators.");
  if (typeof slots === "string")
    fail("LIMIT_EXCEEDED", "The layer has more animators than the inspected bound.");
  if (op.op === "addTextAnimator") {
    if (layer && !animatorParade(layer).canAddProperty(contract.batch.textAnimators.atom))
      fail("UNSUPPORTED", "This layer cannot hold text animators.");
    if (slots.length >= contract.batch.limits.inspectTextAnimators)
      fail("LIMIT_EXCEEDED", "Resulting layer would exceed the animator inspection limit.");
    slot = {
      token: "-",
      nativeIndex: 0,
      name: "",
      selectors: [
        {
          start: { keyed: false, expressionEnabled: false },
          end: { keyed: false, expressionEnabled: false },
          offset: { keyed: false, expressionEnabled: false }
        }
      ]
    };
    if (op.ref !== null) slot.token = "r:" + op.ref;
    if (op.selector !== null && own(op.selector, "expression")) {
      requireExpressionEngine();
      slot.selectors[0].matchName = contract.batch.textAnimators.expressionSelector;
    }
    slots[slots.length] = slot;
    if (op.selector !== null)
      for (f = 0; f < fields.length; f += 1)
        if (own(op.selector, fields[f]) && op.selector[fields[f]] instanceof Array)
          selectorFieldCheck(slot.selectors[0], fields[f], op.selector[fields[f]], comp);
    return;
  }
  index = animatorSlotIndex(slots, op);
  slot = slots[index];
  if (op.op === "removeTextAnimator") {
    slots.splice(index, 1);
    return;
  }
  selectorIndex = op.selector;
  if (selectorIndex > slot.selectors.length)
    fail("PROPERTY_NOT_FOUND", "The animator has no selector at that index.");
  selector = slot.selectors[selectorIndex - 1];
  // Only Range selectors carry the patched properties; an Expression or
  // Wiggly selector refuses before any write.
  if (own(selector, "matchName") && selector.matchName !== contract.batch.textAnimators.selector)
    fail("UNSUPPORTED", "Only Range selectors are writable; this selector is another kind.");
  for (f = 0; f < fields.length; f += 1)
    if (own(op.patch, fields[f]))
      selectorFieldCheck(selector, fields[f], op.patch[fields[f]], comp);
}
function animatorTokensFor(animatorTokens, op, layer) {
  var identity = targetIdentity(op.layer),
    j;
  if (!own(animatorTokens, identity)) {
    animatorTokens[identity] = [];
    for (j = 1; j <= animatorParade(layer).numProperties; j += 1)
      animatorTokens[identity][j - 1] = inspectedIdentity(identity) ? "i:" + j : "-";
  }
  return animatorTokens[identity];
}
function animatorPropertyValue(key, value) {
  if (key === "position") return [value[0], value[1], 0];
  if (key === "scale") return [value[0], value[1], 100];
  return value;
}
// Read-back comparison for one added animator property (the properties group
// always enumerates propsChildren children, so never count them).
function animatorValueMatches(key, readBack, wanted) {
  var expected = animatorPropertyValue(key, wanted),
    i;
  if (expected instanceof Array) {
    // Fill Color reads back as [r, g, b, a] (AE colour value): compare only
    // the requested components; other arrays must match in length.
    if (!(readBack instanceof Array)) return false;
    if (key === "fillColor" ? readBack.length < 3 : readBack.length !== expected.length)
      return false;
    for (i = 0; i < expected.length; i += 1)
      if (typeof readBack[i] !== "number" || Math.abs(readBack[i] - expected[i]) > 0.0001)
        return false;
    return true;
  }
  return typeof readBack === "number" && Math.abs(readBack - expected) <= 0.0001;
}
function applySelectorPatch(sel, patch, comp) {
  var A = contract.batch.textAnimators,
    advanced = sel.property(A.advanced),
    fields = ["start", "end", "offset"],
    names = [A.start, A.end, A.offset],
    i,
    j,
    prop,
    value,
    time,
    kIdx;
  if (!advanced) fail("PROPERTY_NOT_FOUND", "The selector advanced group is unavailable.");
  // The plan's start/end/offset are percentages: a patch with one of them pins
  // Units to percentage (1) first; any other patch leaves Units alone. With
  // Units = index (2) the Percent family is hidden and refuses
  // setValue/setValueAtTime; AE 26.5.4 probed. Based On is NOT the units
  // property; it is "ADBE Text Range Type2" (1-4).
  if (own(patch, "start") || own(patch, "end") || own(patch, "offset"))
    advanced.property(A.units).setValue(A.unitsByName.percentage);
  if (own(patch, "basedOn")) advanced.property(A.type).setValue(A.basedOnByName[patch.basedOn]);
  if (own(patch, "shape")) advanced.property(A.shape).setValue(A.shapesByName[patch.shape]);
  for (i = 0; i < fields.length; i += 1) {
    if (!own(patch, fields[i])) continue;
    prop = sel.property(names[i]);
    if (!prop) fail("PROPERTY_NOT_FOUND", "The selector property is unavailable.");
    if (!prop.canVaryOverTime && patch[fields[i]] instanceof Array)
      fail("PROPERTY_NOT_ANIMATABLE", "The selector property cannot be animated.");
    value = patch[fields[i]];
    if (typeof value === "number") prop.setValue(value);
    else {
      clearEffectKeys(prop);
      for (j = 0; j < value.length; j += 1)
        prop.setValueAtTime(frameTime(comp, value[j].frame), value[j].value);
      for (j = 0; j < value.length; j += 1) {
        time = frameTime(comp, value[j].frame);
        kIdx = prop.nearestKeyIndex(time);
        easeEffectKey(prop, kIdx, value[j]);
      }
    }
  }
}
// The Expression selector's own Based On and Amount, looked up on the selector
// itself: either one missing refuses instead of guessing another property.
function applyExpressionSelector(sel, spec, layer, comp) {
  var A = contract.batch.textAnimators,
    type = sel.property(A.type),
    amount = sel.property(A.expressionAmount);
  if (!type)
    fail("UNSUPPORTED", "This Expression selector has no Based On property (" + A.type + ").");
  if (!amount || !amount.canSetExpression)
    fail(
      "UNSUPPORTED",
      "This Expression selector has no Amount that takes an expression (" +
        A.expressionAmount +
        ")."
    );
  type.setValue(A.basedOnByName[spec.basedOn]);
  if (type.value !== A.basedOnByName[spec.basedOn])
    fail("HOST_EXCEPTION", "The Expression selector's Based On did not read back.");
  requireExpressionEngine();
  amount.expression = spec.expression;
  evaluateExpressionOrRemove(amount, layer, comp, "addTextAnimator");
}
// Fills the animator just added at index: its properties, one selector, its name.
function buildTextAnimator(op, layer, index, comp) {
  var A = contract.batch.textAnimators,
    expressive = op.selector !== null && own(op.selector, "expression"),
    selectorName = expressive ? A.expressionSelector : A.selector,
    parade,
    added,
    atom,
    props,
    sels,
    sel,
    propKey,
    prop;
  // addProperty invalidates earlier references (AE 26.5.4 probed): re-fetch
  // the atom and the properties group before every add and after every add.
  // The group always enumerates propsChildren children (hidden until
  // activated), so verify each added property itself by reading it back,
  // never the child count.
  for (propKey in A.props)
    if (own(A.props, propKey) && own(op.properties, propKey)) {
      parade = animatorParade(layer);
      atom = parade.property(index);
      if (!atom) fail("HOST_EXCEPTION", "Added animator could not be reacquired.");
      props = atom.property(A.propsGroup);
      if (!props || typeof props.addProperty !== "function")
        fail("HOST_EXCEPTION", "ADBE Text Animator Properties is unavailable.");
      added = props.addProperty(A.props[propKey]);
      if (!added) fail("HOST_EXCEPTION", "Animator property " + propKey + " could not be added.");
      added.setValue(animatorPropertyValue(propKey, op.properties[propKey]));
      parade = animatorParade(layer);
      atom = parade.property(index);
      prop = atom ? atom.property(A.propsGroup).property(A.props[propKey]) : null;
      // canSetExpression is the native "added" marker: false on the
      // dormant children, true once addProperty activated it.
      if (
        !prop ||
        prop.canSetExpression !== true ||
        !animatorValueMatches(propKey, prop.value, op.properties[propKey])
      )
        fail(
          "HOST_EXCEPTION",
          "Animator property " + propKey + " did not read back after being added."
        );
    }
  parade = animatorParade(layer);
  atom = parade.property(index);
  sels = atom ? atom.property(A.selectors) : null;
  if (!sels || typeof sels.addProperty !== "function")
    fail("HOST_EXCEPTION", "ADBE Text Selectors is unavailable.");
  if (expressive && !sels.canAddProperty(selectorName))
    fail(
      "UNSUPPORTED",
      "This After Effects cannot add an Expression selector (" + selectorName + ")."
    );
  sel = sels.addProperty(selectorName);
  if (!sel) fail("HOST_EXCEPTION", "The text selector could not be added.");
  parade = animatorParade(layer);
  atom = parade.property(index);
  sels = atom ? atom.property(A.selectors) : null;
  sel = sels ? sels.property(sels.numProperties) : null;
  if (!sel || sel.matchName !== selectorName)
    fail("HOST_EXCEPTION", "The added text selector could not be reacquired.");
  if (expressive) applyExpressionSelector(sel, op.selector, layer, comp);
  else if (op.selector !== null) applySelectorPatch(sel, op.selector, comp);
  if (op.name !== null) atom.name = op.name;
}
function applyTextAnimator(op, layer, tokens, comp) {
  var A = contract.batch.textAnimators,
    parade = animatorParade(layer),
    added,
    index,
    atom,
    sels,
    sel,
    key,
    i;
  if (op.op === "addTextAnimator") {
    added = parade.addProperty(A.atom);
    parade = animatorParade(layer);
    if (
      !added ||
      typeof added.propertyIndex !== "number" ||
      added.propertyIndex !== parade.numProperties
    )
      fail("HOST_EXCEPTION", "Added animator did not bind to the end of the animator parade.");
    index = added.propertyIndex;
    // A failed operation leaves no half-built animator behind.
    try {
      buildTextAnimator(op, layer, index, comp);
    } catch (buildError) {
      try {
        animatorParade(layer).property(index).remove();
      } catch (removeError) {
        fail(
          "HOST_EXCEPTION",
          "The text animator failed and could not be removed: " +
            String(buildError.description || buildError.message || buildError)
        );
      }
      throw buildError;
    }
    tokens[tokens.length] = "-";
    if (op.ref !== null) tokens[tokens.length - 1] = "r:" + op.ref;
    return;
  }
  key = animatorToken(op.animator);
  index = -1;
  for (i = 0; i < tokens.length; i += 1) if (tokens[i] === key) index = i;
  if (index < 0) fail("PROPERTY_NOT_FOUND", "The animator changed after preflight.");
  atom = animatorParade(layer).property(index + 1);
  if (!atom) fail("PROPERTY_NOT_FOUND", "The animator changed after preflight.");
  if (op.op === "removeTextAnimator") {
    atom.remove();
    tokens.splice(index, 1);
    return;
  }
  sels = atom.property(A.selectors);
  sel = sels ? sels.property(op.selector) : null;
  if (!sel) fail("PROPERTY_NOT_FOUND", "The selector changed after preflight.");
  applySelectorPatch(sel, op.patch, comp);
}
function validateTextAnimatorOperation(op, animatorRefs, index) {
  var identity = own(op.layer, "id") ? "$id:" + op.layer.id : "$ref:" + op.layer.ref;
  if (op.op === "addTextAnimator") {
    if (op.ref === null) return;
    if (own(animatorRefs, "$" + op.ref))
      batchFail("VALIDATION_FAILED", "Duplicate text animator reference.", index);
    animatorRefs["$" + op.ref] = identity;
    return;
  }
  if (own(op.animator, "ref")) {
    if (animatorRefs["$" + op.animator.ref] !== identity)
      batchFail(
        "VALIDATION_FAILED",
        "Animator references must name an earlier addTextAnimator on the same layer.",
        index
      );
  } else if (!own(op.layer, "id"))
    batchFail(
      "VALIDATION_FAILED",
      "Inspected animator indices address inspected layer IDs; use animator refs on created layers.",
      index
    );
  if (
    op.op === "setTextAnimatorSelector" &&
    !(
      typeof op.selector === "number" &&
      isFinite(op.selector) &&
      Math.floor(op.selector) === op.selector &&
      op.selector >= 1
    )
  )
    batchFail("INVALID_VALUE", "The selector index must be a positive integer.", index);
}
// Hold keys on Source Text; replaces every existing key.
// AE stores line breaks as \r, so text reads compare with breaks normalized:
// \r\n, \n and \r are the same break.
function textBreaksNormalized(text) {
  return String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}
function applyTextKeys(layer, op, comp) {
  var source = targetTextSource(layer),
    name = layer.name,
    i,
    time,
    kIdx,
    doc,
    value;
  clearEffectKeys(source);
  for (i = 0; i < op.keys.length; i += 1) {
    doc = source.value;
    doc.text = op.keys[i].text;
    source.setValueAtTime(frameTime(comp, op.keys[i].frame), doc);
  }
  for (i = 0; i < op.keys.length; i += 1) {
    time = frameTime(comp, op.keys[i].frame);
    kIdx = source.nearestKeyIndex(time);
    if (Math.abs(source.keyTime(kIdx) - time) >= 0.0000001)
      fail("HOST_EXCEPTION", "A Source Text key did not land at the requested frame.");
    source.setInterpolationTypeAtKey(
      kIdx,
      KeyframeInterpolationType.HOLD,
      KeyframeInterpolationType.HOLD
    );
  }
  if (source.numKeys !== op.keys.length)
    fail("HOST_EXCEPTION", "Source Text key count did not match the request.");
  for (i = 1; i <= source.numKeys; i += 1) {
    value = source.keyValue(i);
    if (!value || textBreaksNormalized(value.text) !== textBreaksNormalized(op.keys[i - 1].text))
      fail("HOST_EXCEPTION", "A Source Text key did not read back with its requested text.");
  }
  // Like editBatchText: AE may rename implicitly named text when its content
  // changes; text keys do not grant rename permission.
  if (layer.name !== name) layer.name = name;
}
// Shared TextDocument style writer for setTextStyle, createText.style and
// setTextRangeStyle. Setting any stroke field implies applyStroke true unless
// the same patch sets applyStroke explicitly.
function applyDocStyle(doc, style) {
  if (own(style, "size")) doc.fontSize = style.size;
  if (own(style, "fill")) {
    doc.applyFill = true;
    doc.fillColor = style.fill;
  }
  if (own(style, "tracking")) doc.tracking = style.tracking;
  if (own(style, "justify")) doc.justification = justifyEnum(style.justify);
  // Leading 0 means auto leading; any other value turns auto leading off.
  if (own(style, "leading")) {
    if (style.leading === 0) doc.autoLeading = true;
    else {
      doc.autoLeading = false;
      doc.leading = style.leading;
    }
  }
  if (own(style, "allCaps") || own(style, "smallCaps")) applyDocCaps(doc, style);
  if (own(style, "baselineShift")) doc.baselineShift = style.baselineShift;
  if (own(style, "applyStroke")) doc.applyStroke = !!style.applyStroke;
  else if (own(style, "strokeColor") || own(style, "strokeWidth") || own(style, "strokeOverFill"))
    doc.applyStroke = true;
  if (own(style, "strokeColor")) doc.strokeColor = style.strokeColor;
  if (own(style, "strokeWidth")) doc.strokeWidth = style.strokeWidth;
  if (own(style, "strokeOverFill")) doc.strokeOverFill = !!style.strokeOverFill;
}
// TextDocument/CharacterRange allCaps and smallCaps are read-only; the one
// writable caps state is fontCapsOption (AE 24.0+), a single enum, so caps
// are one of normal / small / all. A true field selects its state (allCaps
// wins when both are true); a false field clears only its own state.
function applyDocCaps(doc, style) {
  var caps;
  if (typeof FontCapsOption === "undefined")
    fail("UNSUPPORTED", "Setting allCaps or smallCaps needs AE 24.0 or newer.");
  caps = doc.fontCapsOption;
  if (own(style, "smallCaps")) {
    if (style.smallCaps) caps = FontCapsOption.FONT_SMALL_CAPS;
    else if (caps === FontCapsOption.FONT_SMALL_CAPS) caps = FontCapsOption.FONT_NORMAL_CAPS;
  }
  if (own(style, "allCaps")) {
    if (style.allCaps) caps = FontCapsOption.FONT_ALL_CAPS;
    else if (caps === FontCapsOption.FONT_ALL_CAPS) caps = FontCapsOption.FONT_NORMAL_CAPS;
  }
  doc.fontCapsOption = caps;
}
// The batch carries a 1-based start; native characterRange(start, end) takes a
// 0-based start and an exclusive end (AE 26.5.4 verified) and throws
// "Character index range is outside of TextDocument bounds" past the text.
function textRangeBounds(op, textLength) {
  var start = op.start - 1,
    end = start + op.length;
  if (start < 0 || end > textLength)
    fail("INVALID_VALUE", "The character range is outside the layer text.");
  return [start, end];
}
// Per-character range patch via TextDocument.characterRange (AE 24.3+).
function applyTextRangeStyle(layer, op) {
  var source = targetText(layer),
    doc = source.value,
    bounds,
    range;
  if (typeof doc.characterRange !== "function")
    fail("UNSUPPORTED", "Per-character ranges need AE 24.3 or newer.");
  bounds = textRangeBounds(op, doc.text.length);
  range = doc.characterRange(bounds[0], bounds[1]);
  if (!range) fail("HOST_EXCEPTION", "characterRange returned no range.");
  // Paragraph-level fields are not character-range writable.
  if (own(op.style, "font") || own(op.style, "justify") || own(op.style, "leading"))
    fail("UNSUPPORTED", "setTextRangeStyle cannot change font, justify or leading of a range.");
  applyDocStyle(range, op.style);
  source.setValue(doc);
}
// ---- D15 expressions and D16 presets ----
// Only the JavaScript engine: the legacy ExtendScript engine exposes
// system.callSystem, which a key built at run time can reach past the scanner.
function expressionEngineAllowed() {
  var engine = null;
  try {
    engine = project().expressionEngine;
  } catch (engineError) {
    engine = null;
  }
  return engine === contract.batch.expressions.engine;
}
function requireExpressionEngine() {
  if (!expressionEngineAllowed())
    fail(
      "UNSUPPORTED",
      "Expressions need the JavaScript expression engine (Project Settings > Expressions); the legacy ExtendScript engine is refused."
    );
}
// The transform property or effect parameter a setExpression names; null when absent.
// tokens: the layer's effect tokens (effect targets only).
function expressionTarget(op, layer, tokens) {
  var property = layer,
    token,
    effect = null,
    i;
  if (op.effect === null) {
    for (i = 0; i < op.property.length && property; i += 1)
      property = property.property(op.property[i]);
    return property;
  }
  token = effectToken(op.effect);
  for (i = 0; i < tokens.length; i += 1)
    if (tokens[i] === token) effect = effectParade(layer).property(i + 1);
  if (!effect) return null;
  if (own(op.effect, "matchName") && effect.matchName !== op.effect.matchName) return null;
  return findEffectParam(effect, op.property);
}
function checkExpressionTarget(property) {
  if (!property) fail("PROPERTY_NOT_FOUND", "The expression target property does not exist.");
  if (property.isSeparationLeader && property.dimensionsSeparated)
    fail("UNSUPPORTED", "Separated Position takes expressions on positionX/positionY/positionZ.");
  if (!property.canSetExpression) fail("UNSUPPORTED", "The property cannot take an expression.");
}
function expressionErrorText(property, thrown) {
  var text = "";
  try {
    if (typeof property.expressionError === "string") text = property.expressionError;
  } catch (readError) {
    text = "";
  }
  if (text === "" && thrown) text = String(thrown.description || thrown.message || thrown);
  return text.substr(0, contract.batch.expressions.errorText);
}
// Forces evaluation at the layer's in point and the comp middle, then reads
// AE's own error text. A failing expression is removed again.
function evaluateExpressionOrRemove(property, layer, comp, label) {
  var times = [layer.inPoint, comp.duration / 2],
    thrown = null,
    message,
    i;
  for (i = 0; i < times.length; i += 1) {
    try {
      property.valueAtTime(times[i], false);
    } catch (evalError) {
      thrown = evalError;
    }
  }
  message = expressionErrorText(property, thrown);
  if (message === "" && !property.expressionEnabled)
    message = "After Effects disabled the expression.";
  if (message !== "") {
    try {
      property.expression = "";
    } catch (removeError) {
      fail("HOST_EXCEPTION", "The expression failed and could not be removed: " + message);
    }
    fail("INVALID_VALUE", label + " expression error: " + message);
  }
}
// Sets, or with null removes, the expression of one resolved property.
function writeExpression(property, expression, layer, comp) {
  checkExpressionTarget(property);
  if (expression === null) {
    property.expression = "";
    return;
  }
  requireExpressionEngine();
  property.expression = expression;
  evaluateExpressionOrRemove(property, layer, comp, "setExpression");
}
function applySetExpression(op, layer, tokens, comp) {
  writeExpression(expressionTarget(op, layer, tokens), op.expression, layer, comp);
}
function preflightExpression(op, layer, slots, expressionModels, identity, threeD, shownInPlan) {
  var key, property, index, slot, effect, model;
  if (op.expression !== null) requireExpressionEngine();
  if (op.effect === null) {
    key = identity + "/" + op.property.join("/");
    requireThreeDPath(op.property, threeD);
    if (layer) {
      property = expressionTarget(op, layer, null);
      // Still hidden natively when this batch switches the layer to 3D first.
      if (shownInPlan !== true && (!threeDOnly(op.property) || spatialLayer(layer)))
        checkExpressionTarget(property);
    }
  } else {
    if (slots.sealed) fail("UNSUPPORTED", sealedEffectsMessage());
    index = effectSlotIndex(slots, op);
    slot = slots[index];
    if (!listed(contract.batch.effects.matchNames, slot.matchName))
      fail("UNSUPPORTED", "Parameters of effects outside the catalog take no expressions.");
    key = identity + "/effect:" + slot.token + "/" + op.property;
    if (slot.nativeIndex > 0 && layer) {
      effect = effectParade(layer).property(slot.nativeIndex);
      property = findEffectParam(effect, op.property);
      checkExpressionTarget(property);
    }
  }
  if (!own(expressionModels, key)) {
    model = false;
    if (property) model = !!property.expressionEnabled;
    expressionModels[key] = model;
  }
  if (op.expression === null && !expressionModels[key])
    fail("INVALID_VALUE", "The property has no expression to remove.");
  expressionModels[key] = op.expression !== null;
}
// The matchName path of one shape value that takes an expression, or null.
// A table entry is a matchName string or a matchName path (group transforms
// and stroke dashes live under a child group).
function shapeExpressionPath(matchName, field) {
  var spec = contract.batch.shapeExpressions,
    type,
    entry;
  if (own(spec, matchName)) {
    if (!own(spec[matchName], field)) return null;
    entry = spec[matchName][field];
    return typeof entry === "string" ? [entry] : entry;
  }
  type = modifierType(matchName);
  if (type === null) return null;
  spec = contract.batch.shapeModifiers.types[type].params;
  if (!own(spec, field) || spec[field].kind === "enum") return null;
  return spec[field].prop;
}
// The dash slot field name for a setExpression property, or null.
function dashSlotField(property) {
  var slots = contract.batch.strokeDashes.slots,
    i;
  for (i = 0; i < slots.length; i += 1) if (slots[i][0] === property) return property;
  return null;
}
// Fresh per-slot dash state: every slot inactive and undriven; a set activates
// pair n's dash and gap, and the offset only when the set names it.
function dashSlotsFromSet(dashes) {
  var spec = contract.batch.strokeDashes,
    slots = {},
    i,
    field;
  for (i = 0; i < spec.slots.length; i += 1) {
    field = spec.slots[i][0];
    slots[field] = { active: false, expressionEnabled: false };
  }
  if (dashes) {
    for (i = 0; i < dashes.pattern.length; i += 1) {
      slots[spec.slots[i * 2][0]].active = true;
      slots[spec.slots[i * 2 + 1][0]].active = true;
    }
    if (own(dashes, "offset")) slots[spec.slots[spec.slots.length - 1][0]].active = true;
  }
  return slots;
}
// The aggregate flag recomputed from the per-slot state.
function recomputeDashesExpression(dashes) {
  var key;
  dashes.expressionEnabled = false;
  for (key in dashes.slots)
    if (own(dashes.slots, key) && dashes.slots[key].expressionEnabled)
      dashes.expressionEnabled = true;
}
// A fresh dashes model entry for a set; none driven (a set is refused while
// any slot is driven, checked by the caller against the aggregate flag).
function dashesFromSet(dashes) {
  var out = { keyed: false, expressionEnabled: false, slots: dashSlotsFromSet(dashes) };
  if (dashes) out.keyed = dashSetKeys(dashes).length > 0;
  return out;
}
// A group's seven transform values, none driven (a native group always has them).
function freshGroupTransform() {
  var fields = contract.batch.shapeGroupTransform.fields,
    out = {},
    key;
  for (key in fields) if (own(fields, key)) out[key] = { expressionEnabled: false };
  return out;
}
function preflightShapeExpression(nodes, op) {
  var group = vectorGroupNodes(nodes, op.vector.slice(0, op.vector.length - 1)),
    node = group[op.vector[op.vector.length - 1] - 1],
    flags = null,
    dashes = null,
    slot = null;
  if (op.expression !== null) requireExpressionEngine();
  if (!node) fail("PROPERTY_NOT_FOUND", "The vector item does not exist.");
  if (shapeExpressionPath(node.matchName, op.property) === null)
    fail("PROPERTY_NOT_FOUND", "The shape item has no field that takes this expression.");
  if (
    (op.property === "highlightLength" || op.property === "highlightAngle") &&
    node.gradientTypeValue !== contract.batch.gradientTypes.radial
  )
    fail("UNSUPPORTED", "Highlight values exist only on a radial gradient.");
  if (node.matchName === contract.batch.shapes.stroke && dashSlotField(op.property) !== null) {
    // A dash slot takes an expression only while active (AE 2026); each active
    // slot carries its own expression.
    dashes = node.paint ? node.paint.dashes : null;
    slot = dashes ? dashes.slots[op.property] : null;
    if (!slot || !slot.active)
      fail(
        "PROPERTY_NOT_FOUND",
        "This dash slot is inactive; add the dashes with setStroke first (dashOffset needs an offset value)."
      );
    flags = slot;
  } else if (
    node.matchName === contract.batch.shapes.group &&
    own(contract.batch.shapeGroupTransform.fields, op.property)
  ) {
    flags = node.transform ? node.transform[op.property] : null;
    if (!flags) fail("PROPERTY_NOT_FOUND", "The shape property is unavailable.");
  } else {
    if (node.modifier) flags = node.modifier.params[op.property];
    else if (node.paint) flags = node.paint[op.property];
    if (!flags) fail("PROPERTY_NOT_FOUND", "The shape property is unavailable.");
  }
  if (op.expression === null && !flags.expressionEnabled)
    fail("INVALID_VALUE", "The property has no expression to remove.");
  flags.expressionEnabled = op.expression !== null;
  if (dashes) recomputeDashesExpression(dashes);
}
function applyShapeExpression(op, layer, comp) {
  var group = vectorContents(layer, op.vector.slice(0, op.vector.length - 1)),
    index = op.vector[op.vector.length - 1],
    item = index <= group.numProperties ? group.property(index) : null,
    path = item ? shapeExpressionPath(item.matchName, op.property) : null,
    property = item,
    i;
  if (path === null) fail("PROPERTY_NOT_FOUND", "A vector item changed after preflight.");
  for (i = 0; i < path.length && property; i += 1) property = property.property(path[i]);
  writeExpression(property, op.expression, layer, comp);
}
function sealedEffectsMessage() {
  return "applyPreset adds effects this plan cannot address; apply it last on the layer and inspect it again before editing its effects.";
}
// ---- presets ----
function generatedPresetBase() {
  var base;
  if ($.os && $.os.indexOf("Mac") !== -1) {
    if (Folder.userData && Folder.userData.fsName) return Folder.userData.fsName;
    base = $.getenv("HOME");
    return base ? base + "/Library/Application Support" : "";
  }
  base = $.getenv("LOCALAPPDATA");
  return base || "";
}
function presetRoots() {
  var presets = contract.batch.presets,
    roots = [],
    year = 2000 + parseInt(String(app.version), 10),
    base;
  try {
    base = Folder.appPackage.fsName;
    if (base && /\.app$/i.test(base) && Folder.appPackage.parent && Folder.appPackage.parent.fsName)
      base = Folder.appPackage.parent.fsName;
    if (base) roots[roots.length] = normalizeRoot(base + "/" + presets.installFolder);
  } catch (installError) {
    base = null;
  }
  try {
    base = Folder.myDocuments.fsName;
    if (base && isFinite(year))
      roots[roots.length] = normalizeRoot(
        base + "/Adobe/After Effects " + year + "/" + presets.userFolder
      );
  } catch (documentsError) {
    base = null;
  }
  base = generatedPresetBase();
  if (base) roots[roots.length] = normalizeRoot(base + "/" + presets.generatedFolder);
  return roots;
}
function normalizeRoot(path) {
  return String(path).replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/$/, "");
}
function pathInsideRoots(path, roots) {
  var lower = normalizeRoot(path).toLowerCase(),
    i;
  for (i = 0; i < roots.length; i += 1)
    if (lower.substr(0, roots[i].length + 1) === roots[i].toLowerCase() + "/") return true;
  return false;
}
// The File for a preset reference: "generated:<hash>" or an allowed absolute path.
function resolvePresetFile(reference) {
  var presets = contract.batch.presets,
    roots = presetRoots(),
    folder,
    path,
    file;
  if (reference.substr(0, presets.generated.length) === presets.generated) {
    folder = generatedPresetBase();
    if (!folder) fail("UNSUPPORTED", "The generated preset folder is unavailable.");
    path =
      normalizeRoot(folder + "/" + presets.generatedFolder) +
      "/colorama-" +
      reference.substr(presets.generated.length) +
      presets.extension;
  } else path = normalizeRoot(reference);
  if (!pathInsideRoots(path, roots))
    fail(
      "UNSUPPORTED",
      "Presets load only from After Effects' own Presets folder, the user's Adobe/After Effects <year>/User Presets folder or the generated preset folder."
    );
  file = new File(path);
  if (!file.fsName || !pathInsideRoots(file.fsName, roots))
    fail(
      "UNSUPPORTED",
      "Presets load only from After Effects' own Presets folder, the user's Adobe/After Effects <year>/User Presets folder or the generated preset folder."
    );
  if (!file.exists) fail("PROPERTY_NOT_FOUND", "The preset file does not exist.");
  if (file.alias) fail("UNSUPPORTED", "Preset links and aliases are refused.");
  if (!(file.length > 12) || file.length > 20 * 1024 * 1024)
    fail("INVALID_VALUE", "The preset file is empty or too large.");
  return file;
}
function checkPresetHeader(file) {
  var head = "";
  try {
    file.encoding = "BINARY";
    if (file.open("r")) {
      head = file.read(12);
      file.close();
    }
  } catch (readError) {
    head = "";
  }
  if (head.substr(0, 4) !== "RIFX" || head.substr(8, 4) !== "FaFX")
    fail("INVALID_VALUE", "The file is not an After Effects preset (.ffx).");
}
function preflightPreset(op, layer, slots, comp, context, deleted, installed) {
  var i, slot;
  if (slots.sealed) fail("UNSUPPORTED", sealedEffectsMessage());
  if (layer && typeof layer.applyPreset !== "function")
    fail("UNSUPPORTED", "Native preset application is unavailable.");
  checkPresetHeader(resolvePresetFile(op.file));
  for (i = 0; i < op.params.length; i += 1)
    preflightEffectLink(op.params[i].value, comp, context, deleted);
  if (op.keep === null) {
    slots.sealed = true;
    return;
  }
  if (!own(installed, "$" + op.keep[0]))
    fail("UNSUPPORTED", "After Effects no longer lists this effect.");
  if (slots.length >= contract.batch.limits.effectsPerLayer)
    fail("LIMIT_EXCEEDED", "A layer holds at most 16 effects after an add.");
  slot = { token: "-", matchName: op.keep[0], nativeIndex: 0 };
  if (op.effectRef !== null) slot.token = "r:" + op.effectRef;
  slots[slots.length] = slot;
}
// Expression-driven properties of the layer by matchName path (effects by their
// original position), bounded. block {start, count} marks the preset's effects.
function scanLayerExpressions(layer, block) {
  var found = [],
    state = { nodes: 0 };
  function walk(group, prefix, depth, isParade, inBlock) {
    var i, child, origin, added, key;
    if (depth > 12) fail("LIMIT_EXCEEDED", "The layer's property tree is too deep to scan.");
    for (i = 1; i <= group.numProperties; i += 1) {
      state.nodes += 1;
      if (state.nodes > 6000) fail("LIMIT_EXCEEDED", "The layer has too many properties to scan.");
      child = group.property(i);
      origin = i;
      added = inBlock;
      if (isParade && block) {
        if (i > block.start && i <= block.start + block.count) added = true;
        else if (i > block.start) origin = i - block.count;
      }
      key = prefix + "/" + child.matchName + "#" + origin;
      if (child.propertyType === PropertyType.PROPERTY) {
        // A preset's expressions may not report expressionEnabled until AE
        // evaluates them, so non-empty expression text counts too.
        if (child.expressionEnabled || (child.canSetExpression && child.expression !== ""))
          found[found.length] = { key: key, property: child, added: added };
      } else if (child.numProperties > 0)
        walk(child, key, depth + 1, child.matchName === contract.batch.effects.parade, added);
    }
  }
  walk(layer, "", 0, false, false);
  return found;
}
// ---- rename expression guard (field report 2) ----
// A scripted rename does not rewrite layer("old name") in expressions, so
// before any mutation the preflight scans expression texts once per batch and
// refuses a rename/renameItem that would break them, unless the op carries
// expressions: "keep" (the applied result then warns with the same places).
// The unescaped string arguments of every fn("...") / fn('...') call in text.
// Accepts single or double quotes, whitespace inside the parentheses and
// escaped quotes/backslashes in the name; the name must match exactly.
// spans, when given, receives where each name stands between its quotes.
function expressionCallNames(text, fn, out, spans) {
  var i = 0,
    n = text.length,
    start,
    j,
    k,
    ch,
    next,
    quote,
    first,
    arg;
  while (i < n) {
    start = text.indexOf(fn, i);
    if (start < 0) return;
    i = start + fn.length;
    if (start > 0) {
      ch = text.charAt(start - 1);
      if (
        (ch >= "a" && ch <= "z") ||
        (ch >= "A" && ch <= "Z") ||
        (ch >= "0" && ch <= "9") ||
        ch === "_" ||
        ch === "$"
      )
        continue;
    }
    j = i;
    while (j < n && /\s/.test(text.charAt(j))) j += 1;
    if (text.charAt(j) !== "(") continue;
    j += 1;
    while (j < n && /\s/.test(text.charAt(j))) j += 1;
    quote = text.charAt(j);
    if (quote !== '"' && quote !== "'") continue;
    j += 1;
    first = j;
    arg = "";
    while (j < n) {
      ch = text.charAt(j);
      if (ch === "\\") {
        next = text.charAt(j + 1);
        if (next === '"' || next === "'" || next === "\\") {
          arg += next;
          j += 2;
          continue;
        }
        arg += ch;
        j += 1;
        continue;
      }
      if (ch === quote) break;
      arg += ch;
      j += 1;
    }
    if (j >= n) return;
    k = j + 1;
    while (k < n && /\s/.test(text.charAt(k))) k += 1;
    if (text.charAt(k) === ")") {
      out[out.length] = arg;
      if (spans) spans[spans.length] = { start: first, end: j, quote: quote };
    }
    i = j + 1;
  }
}
// Every expression text in the project, collected once per batch: the own
// comp first, then the other comps, bounded by the scan budget. Each entry
// carries the layer/comp/footage names quoted in its text. When the budget
// ends the walk stops; unscanned counts the comps not fully read.
function collectRenameExpressions(firstComp) {
  var guard = contract.batch.renameGuard,
    started = new Date().getTime(),
    list = [],
    layers = [],
    scanned = {},
    p = project(),
    i,
    item,
    unscanned = 0;
  function outOfBudget() {
    return new Date().getTime() - started > guard.scanBudgetMs;
  }
  function walk(group, comp, layer, prefix, depth, effectIndex) {
    var i, child, text, entry, key, childEffectIndex;
    if (depth > 12) return true;
    for (i = 1; i <= group.numProperties; i += 1) {
      if (outOfBudget()) return false;
      try {
        child = group.property(i);
      } catch (readError) {
        continue;
      }
      if (!child) continue;
      if (child.propertyType === PropertyType.PROPERTY) {
        if (child.matchName === "ADBE Marker") continue;
        text = "";
        try {
          // Disabled expressions count too: non-empty text counts, like the
          // preset scan (expressionEnabled may lag until AE evaluates).
          if (child.expressionEnabled || child.canSetExpression) text = String(child.expression);
        } catch (readError) {
          text = "";
        }
        if (text === "") continue;
        key = prefix + child.matchName;
        entry = {
          compId: comp.id,
          compName: String(comp.name),
          layerId: layer.id,
          layerName: String(layer.name),
          matchPath: key,
          // Effect parameters key their expression model by the inspected
          // index token, not by this matchName path (two effects of one type
          // must not be confused).
          effectIndex: effectIndex,
          paramName: effectIndex > 0 ? String(child.matchName) : "",
          place: 'comp "' + String(comp.name) + '" > layer "' + String(layer.name) + '" > ' + key,
          layers: [],
          comps: [],
          footages: []
        };
        expressionCallNames(text, "layer", entry.layers);
        expressionCallNames(text, "comp", entry.comps);
        expressionCallNames(text, "footage", entry.footages);
        if (entry.layers.length > 0 || entry.comps.length > 0 || entry.footages.length > 0)
          list[list.length] = entry;
      } else if (child.numProperties > 0) {
        // Inside the effect parade, each child group is one effect: record its
        // native position so the expression model lookup can use "i:<index>".
        childEffectIndex = group.matchName === contract.batch.effects.parade ? i : effectIndex;
        if (!walk(child, comp, layer, prefix + child.matchName + "/", depth + 1, childEffectIndex))
          return false;
      }
    }
    return true;
  }
  function walkComp(c) {
    var j, layer, source;
    for (j = 1; j <= c.numLayers; j += 1) {
      if (outOfBudget()) return false;
      try {
        layer = c.layer(j);
      } catch (readError) {
        continue;
      }
      if (!layer) continue;
      // Layers without their own name follow their source item's name: a
      // renameItem on that source renames them too, so record nameSet and
      // the source id for the renameItem guard.
      try {
        source = layer.source;
      } catch (readError) {
        source = null;
      }
      layers[layers.length] = {
        compId: c.id,
        compName: String(c.name),
        layerId: layer.id,
        index: j,
        name: String(layer.name),
        nameSet: layer.isNameSet !== false,
        sourceId: source && typeof source.id === "number" ? source.id : 0
      };
      if (!walk(layer, c, layer, "", 0, 0)) return false;
    }
    scanned["$" + c.id] = true;
    return true;
  }
  if (firstComp) walkComp(firstComp);
  for (i = 1; i <= p.numItems; i += 1) {
    try {
      item = p.item(i);
    } catch (readError) {
      continue;
    }
    if (!item || !(item instanceof CompItem)) continue;
    if (own(scanned, "$" + item.id)) continue;
    if (!walkComp(item)) break;
  }
  for (i = 1; i <= p.numItems; i += 1) {
    try {
      item = p.item(i);
    } catch (readError) {
      continue;
    }
    if (item && item instanceof CompItem && !own(scanned, "$" + item.id)) unscanned += 1;
  }
  return { list: list, unscanned: unscanned, layers: layers };
}
// The scan, run lazily on the first rename operation of the batch.
function renameGuardScan(state, firstComp) {
  if (state.scan === null) state.scan = collectRenameExpressions(firstComp);
  return state.scan;
}
function renameGuardBudgetWarning(state, scan) {
  if (state.budgetWarned || scan.unscanned === 0) return;
  state.budgetWarned = true;
  state.warnings[state.warnings.length] =
    "The rename expression scan reached its " +
    contract.batch.renameGuard.scanBudgetMs / 1000 +
    " s budget: expressions in " +
    scan.unscanned +
    " comp" +
    (scan.unscanned === 1 ? "" : "s") +
    " were not checked.";
}
// Refuse (or warn, with expressions: "keep") for one rename operation whose
// old name is quoted by total expressions; places holds up to maxPlaces.
function renameGuardReport(state, op, index, what, oldName, places, total) {
  var shown = places.length < total ? places.length : total,
    text = "",
    advice,
    i;
  for (i = 0; i < shown; i += 1) text += (i === 0 ? "" : "; ") + places[i];
  if (total > shown) text += "; and " + (total - shown) + " more";
  if (op.expressions === "keep") {
    state.warnings[state.warnings.length] =
      what +
      ' ran with expressions: "keep", but ' +
      total +
      " expression" +
      (total === 1 ? "" : "s") +
      " still quote" +
      (total === 1 ? "s" : "") +
      ' the old name "' +
      oldName +
      '" (operation ' +
      index +
      "): " +
      text +
      ". Set the new expression text to repair them.";
    return;
  }
  if (what === "This replaceSource")
    advice =
      ". The layer has no name of its own and takes the new source's; rename it or set the new expression text first.";
  else if (what === "Replacing this footage item's file")
    advice =
      ". The item takes the new file's name; set the new expression text in an earlier plan.";
  else
    advice =
      '. Rename with expressions: "keep" and set the new expression text afterwards, or keep the old name.';
  batchFail(
    "UNSUPPORTED",
    what +
      " would break " +
      total +
      " expression" +
      (total === 1 ? "" : "s") +
      ' that quote the old name "' +
      oldName +
      '" (operation ' +
      index +
      "): " +
      text +
      advice,
    index
  );
}
// Comp-batch rename: expressions in the same comp quoting layer("old"), or in
// another comp quoting both comp("this comp") and layer("old"). Layers created
// by the same plan ({ref} targets) are not scanned; a same-name layer above
// the target means AE resolves the name to that one, so the rename is safe.
function checkRenameExpressions(
  state,
  op,
  index,
  identity,
  layer,
  comp,
  expressionModels,
  deleted,
  what
) {
  var guard = contract.batch.renameGuard,
    scan,
    oldName,
    above,
    aboveName,
    i,
    entry,
    places = [],
    total = 0;
  if (!what) what = "This rename";
  if (!own(op.layer, "id")) {
    if (layer) state.names[identity] = op.name;
    return;
  }
  if (!layer) return;
  oldName = own(state.names, identity) ? state.names[identity] : String(layer.name);
  state.names[identity] = op.name;
  if (op.name === oldName) return;
  for (i = 1; i <= comp.numLayers; i += 1) {
    above = comp.layer(i);
    if (!above) continue;
    if (above.id === layer.id) break;
    if (deleted && own(deleted, "$id:" + above.id)) continue;
    aboveName = own(state.names, "$id:" + above.id)
      ? state.names["$id:" + above.id]
      : String(above.name);
    if (aboveName === oldName) return;
  }
  scan = renameGuardScan(state, comp);
  for (i = 0; i < scan.list.length; i += 1) {
    entry = scan.list[i];
    if (deleted && own(deleted, "$id:" + entry.layerId)) continue;
    // An expression removed or replaced by an earlier setExpression in this
    // plan no longer holds the scanned text. Effect parameters key their
    // model by the inspected index token, not by the scan's matchName path.
    if (entry.effectIndex > 0) {
      if (
        own(
          expressionModels,
          "$id:" + entry.layerId + "/effect:i:" + entry.effectIndex + "/" + entry.paramName
        )
      )
        continue;
    } else if (own(expressionModels, "$id:" + entry.layerId + "/" + entry.matchPath)) continue;
    if (entry.compId === comp.id) {
      if (!listed(entry.layers, oldName)) continue;
    } else {
      if (!listed(entry.comps, String(comp.name))) continue;
      if (!listed(entry.layers, oldName)) continue;
    }
    total += 1;
    if (places.length < guard.maxPlaces) places[places.length] = entry.place;
  }
  if (total > 0) renameGuardReport(state, op, index, what, oldName, places, total);
  renameGuardBudgetWarning(state, scan);
}
// Project-batch renameItem: comp("old") when the item is a comp, footage("old")
// when it is footage; folders are never scanned, and a no-op name is skipped.
// Renaming a comp or footage also renames every layer that uses it as source
// without its own name (AE follows the source name), so layer("old") quotes
// break too, with the same rules as the comp-batch rename guard.
function checkRenameItemExpressions(state, op, index, item, what) {
  var guard = contract.batch.renameGuard,
    scan,
    oldName,
    quoted,
    i,
    j,
    entry,
    lay,
    above,
    aboveName,
    layerOldName,
    safe,
    counted = {},
    places = [],
    total = 0;
  if (!own(op.item, "id")) return;
  if (!item || item instanceof FolderItem) return;
  oldName = String(item.name);
  if (op.name === oldName) return;
  if (item instanceof CompItem) {
    quoted = "comps";
    if (!what) what = "Renaming this comp";
  } else {
    quoted = "footages";
    if (!what) what = "Renaming this footage item";
  }
  scan = renameGuardScan(state, null);
  // Each expression counts once, however many of its names break.
  for (i = 0; i < scan.list.length; i += 1) {
    entry = scan.list[i];
    if (!listed(entry[quoted], oldName)) continue;
    counted["$" + i] = true;
    total += 1;
    if (places.length < guard.maxPlaces) places[places.length] = entry.place;
  }
  // Layers that follow this item's name: their layer("old") quotes break too.
  for (i = 0; i < scan.layers.length; i += 1) {
    lay = scan.layers[i];
    if (lay.sourceId !== item.id || lay.nameSet) continue;
    // A layer renamed earlier in this plan keeps its own name now.
    if (own(state.names, "$id:" + lay.layerId)) continue;
    layerOldName = lay.name;
    // A same-name layer above that is NOT renamed with this item wins the
    // name resolution, so this layer's rename is safe.
    safe = false;
    for (j = 0; j < scan.layers.length; j += 1) {
      above = scan.layers[j];
      if (above.compId !== lay.compId || above.index >= lay.index) continue;
      // An above layer renamed with this item (same implicit source) does not
      // win the name: both become the new name and the quote still breaks.
      if (above.sourceId === item.id && !above.nameSet && !own(state.names, "$id:" + above.layerId))
        continue;
      aboveName = own(state.names, "$id:" + above.layerId)
        ? state.names["$id:" + above.layerId]
        : above.name;
      if (aboveName === layerOldName) {
        safe = true;
        break;
      }
    }
    if (safe) continue;
    for (j = 0; j < scan.list.length; j += 1) {
      if (own(counted, "$" + j)) continue;
      entry = scan.list[j];
      if (entry.compId === lay.compId) {
        if (!listed(entry.layers, layerOldName)) continue;
      } else {
        if (!listed(entry.comps, lay.compName)) continue;
        if (!listed(entry.layers, layerOldName)) continue;
      }
      counted["$" + j] = true;
      total += 1;
      if (places.length < guard.maxPlaces) places[places.length] = entry.place;
    }
  }
  if (total > 0) renameGuardReport(state, op, index, what, oldName, places, total);
  renameGuardBudgetWarning(state, scan);
}
function effectMatchNames(layer) {
  var parade = effectParade(layer),
    names = [],
    i;
  for (i = 1; i <= parade.numProperties; i += 1) names[names.length] = parade.property(i).matchName;
  return names;
}
// Where the preset's effects sit: after the old stack (the usual) or before it.
function presetBlockStart(before, after) {
  var delta = after.length - before.length,
    starts = [before.length, 0],
    s,
    i,
    ok;
  if (delta < 0) return -1;
  for (s = 0; s < starts.length; s += 1) {
    ok = true;
    for (i = 0; i < before.length && ok; i += 1)
      if (after[i < starts[s] ? i : i + delta] !== before[i]) ok = false;
    if (ok) return starts[s];
  }
  return -1;
}
function removeAddedEffects(layer, start, count, keepIndexes) {
  var parade = effectParade(layer),
    removed = [],
    i;
  for (i = start + count; i > start; i -= 1)
    if (!own(keepIndexes, "$" + i)) {
      removed[removed.length] = parade.property(i).matchName;
      parade.property(i).remove();
    }
  return removed;
}
// layer.applyPreset(file) with readback: the preset's effects must be catalog
// effects (or exactly the kept one); expressions the preset brought are removed
// unless op.expressions. Returns the report data.
function applyPresetOperation(op, layer, tokens, comp, context) {
  var beforeNames = effectMatchNames(layer),
    beforeExpr = {},
    scan,
    keepPresetExpressions,
    file,
    afterNames,
    start,
    count,
    keepIndexes = {},
    kept = [],
    removed = [],
    foreign = [],
    report = { file: op.file, added: [], removed: [], expressionsRemoved: 0, expressionsKept: 0 },
    parade,
    effect,
    property,
    selected,
    i,
    j,
    mn;
  // An expression the preset brought: on a new property, on one without an
  // expression before, or replacing the text an expression had before.
  function presetExpression(entry) {
    return (
      entry.added ||
      !own(beforeExpr, "$" + entry.key) ||
      entry.property.expression !== beforeExpr["$" + entry.key]
    );
  }
  // Removes a preset expression; one that replaced an earlier expression gets
  // that earlier text back.
  function dropPresetExpression(entry) {
    if (!entry.added && own(beforeExpr, "$" + entry.key))
      entry.property.expression = beforeExpr["$" + entry.key];
    else entry.property.expression = "";
  }
  function stripPresetExpressions(block) {
    var exprScan, idx;
    if (op.expressions) return;
    exprScan = scanLayerExpressions(layer, block);
    for (idx = 0; idx < exprScan.length; idx += 1)
      if (presetExpression(exprScan[idx])) dropPresetExpression(exprScan[idx]);
  }
  file = resolvePresetFile(op.file);
  checkPresetHeader(file);
  scan = scanLayerExpressions(layer, null);
  for (i = 0; i < scan.length; i += 1) beforeExpr["$" + scan[i].key] = scan[i].property.expression;
  // AE applies a preset to the comp's selected layers, not to the layer it is
  // called on (native-verified AE 26.5, 2026-11-24): select only the target.
  // The batch restores the user's selection afterwards.
  selected = comp.selectedLayers;
  for (i = 0; i < selected.length; i += 1) selected[i].selected = false;
  layer.selected = true;
  layer.applyPreset(file);
  afterNames = effectMatchNames(layer);
  if (afterNames.length === beforeNames.length) {
    stripPresetExpressions(null);
    fail("UNSUPPORTED", "The preset added no effects to the layer.");
  }
  start = presetBlockStart(beforeNames, afterNames);
  if (start < 0) {
    stripPresetExpressions(null);
    fail(
      "UNSUPPORTED",
      "The preset changed the existing effect stack; inspect the layer and undo."
    );
  }
  count = afterNames.length - beforeNames.length;
  for (i = 1; i <= count; i += 1) {
    mn = afterNames[start + i - 1];
    if (!listed(contract.batch.effects.matchNames, mn)) foreign[foreign.length] = mn;
    if (op.keep !== null && listed(op.keep, mn)) kept[kept.length] = start + i;
  }
  if (op.keep === null && foreign.length > 0) {
    removeAddedEffects(layer, start, count, {});
    stripPresetExpressions(null);
    fail(
      "UNSUPPORTED",
      "The preset adds effects outside the supported catalog (" +
        foreign.join(", ") +
        "); its effects were removed again."
    );
  }
  if (op.keep !== null) {
    if (kept.length !== 1) {
      removeAddedEffects(layer, start, count, {});
      stripPresetExpressions(null);
      fail(
        "UNSUPPORTED",
        "The preset does not hold exactly one " +
          op.keep[0] +
          " effect; its effects were removed again."
      );
    }
    keepIndexes["$" + kept[0]] = true;
    removed = removeAddedEffects(layer, start, count, keepIndexes);
    count = 1;
  }
  report.removed = removed;
  // Expressions the preset brought (new properties; its effects counted as new).
  // On the legacy engine they are removed even with expressions on (D15).
  scan = scanLayerExpressions(layer, { start: start, count: count });
  keepPresetExpressions = op.expressions && expressionEngineAllowed();
  for (i = 0; i < scan.length; i += 1)
    if (presetExpression(scan[i])) {
      if (keepPresetExpressions) report.expressionsKept += 1;
      else {
        dropPresetExpression(scan[i]);
        report.expressionsRemoved += 1;
      }
    }
  parade = effectParade(layer);
  if (op.keep !== null) {
    effect = parade.property(start + 1);
    if (op.name !== null) {
      effect.name = op.name;
      parade = effectParade(layer);
      effect = parade.property(start + 1);
    }
    for (i = 0; i < op.params.length; i += 1) {
      property = findEffectParam(effect, op.params[i].param);
      if (!property) fail("PROPERTY_NOT_FOUND", "The preset effect has no such parameter.");
      checkEffectValue(property, op.params[i].value, false);
      clearEffectKeys(property);
      property.setValue(nativeEffectValue(op.params[i].value, comp, context, layer));
    }
    for (j = 0; j < 1; j += 1)
      tokens.splice(start, 0, op.effectRef === null ? "-" : "r:" + op.effectRef);
  } else for (j = 0; j < count; j += 1) tokens.splice(start + j, 0, "-");
  for (i = 1; i <= count; i += 1)
    report.added[report.added.length] = {
      index: start + i,
      matchName: parade.property(start + i).matchName
    };
  return report;
}
function nativeEase(descriptors) {
  var result = [],
    i;
  for (i = 0; i < descriptors.length; i += 1)
    result[result.length] = new KeyframeEase(descriptors[i].speed, descriptors[i].influence);
  return result;
}
// Cancel (Stage 8b): the panel's Node side writes this marker while the batch
// runs; checking it between operations is the only safe stopping point.
function cancelRequested(requestId) {
  return new File(Folder.temp.fsName + "/ae-motion-agent-cancel/" + requestId).exists;
}
var THREE_D_ROTATION_PATHS = [
  "ADBE Transform Group/ADBE Rotate X",
  "ADBE Transform Group/ADBE Rotate Y",
  "ADBE Transform Group/ADBE Orientation"
];
// The plan's own key list wins when it exists: an earlier removeKeyframes
// leaves an empty list and the native keys are gone by apply time, so the
// native count must not refuse. Native expressions still refuse.
function modelKeyed(models, mkey, property) {
  if (models && own(models, mkey)) return models[mkey].length > 0;
  return property.numKeys > 0;
}
function refuseAnimatedThreeDRotation(layer, group, name, models, identity) {
  var i, property;
  if (!layer.threeDLayer) return;
  for (i = 0; i < contract.batch.threeDProperties.length; i += 1) {
    property = group.property(contract.batch.threeDProperties[i].path[1]);
    if (
      property &&
      (property.expressionEnabled ||
        modelKeyed(
          models,
          identity + "/" + contract.batch.threeDProperties[i].path.join("/"),
          property
        ))
    )
      fail("UNSUPPORTED", name + " refuses keyed or expression-driven 3D rotation.");
  }
}
function expressionDrivenZ(layer, group) {
  var pz = layer.threeDLayer ? group.property("ADBE Position_2") : null;
  return !!(pz && pz.expressionEnabled);
}
// Turns [x, y, z] about one axis (0 x, 1 y, 2 z) by degrees.
function rotateAbout(vector, axis, degrees) {
  var rad = (degrees * Math.PI) / 180,
    cos = Math.cos(rad),
    sin = Math.sin(rad),
    a = (axis + 1) % 3,
    b = (axis + 2) % 3,
    out = vector.slice(0);
  out[a] = cos * vector[a] - sin * vector[b];
  out[b] = sin * vector[a] + cos * vector[b];
  return out;
}
// A layer-space offset through the layer's scale and rotations, in its parent's
// space. AE 26.5: orientation X*Y*Z, then rotation X*Y*Z (Z acts first).
function rotatedOffset(layer, dx, dy) {
  var group = layer.property("ADBE Transform Group"),
    scale = group.property("ADBE Scale").value,
    out = [dx * (scale[0] / 100), dy * (scale[1] / 100), 0],
    orientation;
  out = rotateAbout(out, 2, group.property("ADBE Rotate Z").value);
  if (!layer.threeDLayer) return out;
  out = rotateAbout(out, 1, group.property("ADBE Rotate Y").value);
  out = rotateAbout(out, 0, group.property("ADBE Rotate X").value);
  orientation = group.property("ADBE Orientation").value;
  out = rotateAbout(out, 2, orientation[2]);
  out = rotateAbout(out, 1, orientation[1]);
  return rotateAbout(out, 0, orientation[0]);
}
function preflightCenterAnchor(layer, identity, models, expressionModels) {
  var group,
    anchorProp,
    posProp,
    scaleProp,
    rotProp,
    px,
    py,
    checkPaths = [
      "ADBE Transform Group/ADBE Anchor Point",
      "ADBE Transform Group/ADBE Scale",
      "ADBE Transform Group/ADBE Rotate Z"
    ].concat(THREE_D_ROTATION_PATHS),
    exprPaths = [
      "ADBE Transform Group/ADBE Anchor Point",
      "ADBE Transform Group/ADBE Scale",
      "ADBE Transform Group/ADBE Rotate Z",
      "ADBE Transform Group/ADBE Position",
      "ADBE Transform Group/ADBE Position_0",
      "ADBE Transform Group/ADBE Position_1",
      "ADBE Transform Group/ADBE Position_2"
    ].concat(THREE_D_ROTATION_PATHS),
    k,
    mkey;
  for (k = 0; k < checkPaths.length; k += 1) {
    mkey = identity + "/" + checkPaths[k];
    if (own(models, mkey) && models[mkey].length > 0)
      fail("UNSUPPORTED", "centerAnchor refuses keyed Anchor Point, Scale or Rotation.");
  }
  if (expressionModels) {
    for (k = 0; k < exprPaths.length; k += 1) {
      if (own(expressionModels, identity + "/" + exprPaths[k]))
        fail(
          "UNSUPPORTED",
          "centerAnchor refuses layers whose transform expressions changed earlier in this plan."
        );
    }
  }
  if (!layer) return;
  group = layer.property("ADBE Transform Group");
  if (!group) fail("PROPERTY_NOT_FOUND", "Required 2D transform group is unavailable.");
  anchorProp = group.property("ADBE Anchor Point");
  posProp = group.property("ADBE Position");
  scaleProp = group.property("ADBE Scale");
  rotProp = group.property("ADBE Rotate Z");
  if (!anchorProp || !posProp || !scaleProp || !rotProp)
    fail("PROPERTY_NOT_FOUND", "Required 2D transform property is unavailable.");
  if (
    modelKeyed(models, identity + "/ADBE Transform Group/ADBE Anchor Point", anchorProp) ||
    anchorProp.expressionEnabled
  )
    fail("UNSUPPORTED", "centerAnchor refuses keyed or expression-driven Anchor Point.");
  if (
    modelKeyed(models, identity + "/ADBE Transform Group/ADBE Scale", scaleProp) ||
    scaleProp.expressionEnabled
  )
    fail("UNSUPPORTED", "centerAnchor refuses keyed or expression-driven Scale.");
  if (
    modelKeyed(models, identity + "/ADBE Transform Group/ADBE Rotate Z", rotProp) ||
    rotProp.expressionEnabled
  )
    fail("UNSUPPORTED", "centerAnchor refuses keyed or expression-driven Rotation.");
  refuseAnimatedThreeDRotation(layer, group, "centerAnchor", models, identity);
  if (posProp.dimensionsSeparated) {
    px = group.property("ADBE Position_0");
    py = group.property("ADBE Position_1");
    if (!px || !py) fail("PROPERTY_NOT_FOUND", "Separated Position properties are unavailable.");
    if (px.expressionEnabled || py.expressionEnabled || expressionDrivenZ(layer, group))
      fail("UNSUPPORTED", "centerAnchor refuses expression-driven Position.");
  } else if (posProp.expressionEnabled) {
    fail("UNSUPPORTED", "centerAnchor refuses expression-driven Position.");
  }
}
function applySetParent(layer, op, context, result) {
  var parent = null,
    beforePos,
    afterPos,
    dx,
    dy,
    dist;
  if (op.parent !== null) parent = context.targets[targetIdentity(op.parent)];
  if (op.keep === "values") {
    beforePos = layerWorldAnchor(layer, 0);
    layer.setParentWithJump(parent);
    afterPos = layerWorldAnchor(layer, 0);
    if (beforePos && afterPos) {
      dx = afterPos[0] - beforePos[0];
      dy = afterPos[1] - beforePos[1];
      dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > 50)
        result.warnings[result.warnings.length] =
          'Check: setParent keep="values" moved layer "' +
          layer.name +
          '" (' +
          layer.id +
          ") by " +
          Math.round(dist) +
          " px at frame 0.";
    }
  } else {
    layer.parent = parent;
  }
}
function shiftPropertyValues(property, offset) {
  var k;
  function moved(value) {
    var out, i;
    if (!(value instanceof Array)) return value + offset[0];
    out = value.slice(0);
    for (i = 0; i < out.length; i += 1) out[i] += offset[i];
    return out;
  }
  if (property.numKeys > 0)
    for (k = 1; k <= property.numKeys; k += 1)
      property.setValueAtKey(k, moved(property.keyValue(k)));
  else property.setValue(moved(property.value));
}
// dz only moves 3D layers.
function shiftLayerPosition(layer, dx, dy, dz) {
  var group = layer.property("ADBE Transform Group"),
    posProp = group.property("ADBE Position"),
    depth = layer.threeDLayer && dz ? dz : 0;
  if (posProp.dimensionsSeparated) {
    shiftPropertyValues(group.property("ADBE Position_0"), [dx]);
    shiftPropertyValues(group.property("ADBE Position_1"), [dy]);
    if (depth !== 0) shiftPropertyValues(group.property("ADBE Position_2"), [depth]);
  } else shiftPropertyValues(posProp, [dx, dy, depth]);
}
// 3D layers (or 2D layers under a 3D parent) as seen in the comp, through the
// active camera. AE projects only at the current comp time, so it moves there
// and back.
function projectedBox(layer, comp, time) {
  var rect = layerInkRect(layer, time),
    before = comp.time,
    box = null,
    corners,
    k,
    point;
  if (!rect || typeof layer.sourcePointToComp !== "function") return null;
  corners = [rect[0], rect[1], rect[2], rect[1], rect[2], rect[3], rect[0], rect[3]];
  try {
    if (before !== time) comp.time = time;
    for (k = 0; k < 8; k += 2) {
      point = layer.sourcePointToComp([corners[k], corners[k + 1]]);
      if (!point || !isFinite(point[0]) || !isFinite(point[1])) return null;
      if (!box) box = [point[0], point[1], point[0], point[1]];
      else
        box = [
          Math.min(box[0], point[0]),
          Math.min(box[1], point[1]),
          Math.max(box[2], point[0]),
          Math.max(box[3], point[1])
        ];
    }
  } finally {
    if (comp.time !== before) comp.time = before;
  }
  return [box[0], box[1], box[2] - box[0], box[3] - box[1]];
}
// Whether the layer or a parent is 3D or turns along a moving path: its comp
// box needs the native projection (layerMatrix returns null for such links).
function hasThreeDLink(layer) {
  var cursor = layer,
    depth = 0;
  while (cursor && depth <= contract.limits.inspectLayers) {
    if (spatialLayer(cursor) || turnsAlongPath(cursor)) return true;
    cursor = cursor.parent;
    depth += 1;
  }
  return false;
}
function layerCompBox(layer, comp, time) {
  var world;
  if (hasThreeDLink(layer)) return projectedBox(layer, comp, time);
  world = measureLayerWorld(layer, time);
  return world ? world.box : null;
}
// Preflight form of layerCompBox: never moves the comp time.
function measurableLayer(layer, time) {
  if (hasThreeDLink(layer))
    return layerInkRect(layer, time) !== null && typeof layer.sourcePointToComp === "function";
  return measureLayerWorld(layer, time) !== null;
}
// Moves a projected layer by [dx, dy] comp pixels in its parent's X/Y plane, Z
// kept. edges: which part of the box travels exactly that far, per axis (0 the
// left/top edge, 0.5 the centre, 1 the right/bottom edge). Perspective makes
// the move nonlinear, so it is measured and corrected.
function moveProjectedLayer(layer, comp, time, dx, dy, edges, name) {
  var box = projectedBox(layer, comp, time),
    goal,
    here,
    alongX,
    alongY,
    errorX,
    errorY,
    det,
    step;
  function spot() {
    var b = projectedBox(layer, comp, time);
    if (!b) fail("UNSUPPORTED", name + " cannot measure this 3D layer through the camera.");
    return [b[0] + b[2] * edges[0], b[1] + b[3] * edges[1]];
  }
  if (!box) fail("UNSUPPORTED", name + " cannot measure this 3D layer through the camera.");
  goal = [box[0] + box[2] * edges[0] + dx, box[1] + box[3] * edges[1] + dy];
  for (step = 0; step < 12; step += 1) {
    here = spot();
    errorX = goal[0] - here[0];
    errorY = goal[1] - here[1];
    if (Math.abs(errorX) < 0.005 && Math.abs(errorY) < 0.005) return;
    shiftLayerPosition(layer, 1, 0);
    alongX = spot();
    shiftLayerPosition(layer, -1, 1);
    alongY = spot();
    shiftLayerPosition(layer, 0, -1);
    alongX = [alongX[0] - here[0], alongX[1] - here[1]];
    alongY = [alongY[0] - here[0], alongY[1] - here[1]];
    det = alongX[0] * alongY[1] - alongY[0] * alongX[1];
    if (Math.abs(det) < 0.000001) break;
    shiftLayerPosition(
      layer,
      (errorX * alongY[1] - errorY * alongY[0]) / det,
      (errorY * alongX[0] - errorX * alongX[1]) / det
    );
  }
  fail(
    "UNSUPPORTED",
    name + ' cannot place 3D layer "' + layer.name + '" exactly in this camera view.'
  );
}
// Align and distribute (D26). layoutDeltas is the one copy of the math in the
// host; packages/core/src/geometry.ts (alignDeltas, distributeDeltas) mirrors it.
// boxes are comp-space [left, top, width, height]; the result is [dx, dy] per box.
function layoutSnap(value) {
  return Math.abs(value) < 0.000000001 ? 0 : value;
}
function layoutDeltas(op, boxes, comp) {
  var deltas = [],
    i,
    box,
    ref,
    left,
    top,
    right,
    bottom,
    dx,
    dy,
    order,
    pos,
    lo,
    size,
    first,
    last,
    widths,
    gap,
    step,
    edge,
    rank,
    move,
    firstCentre;
  function centre(b) {
    return b[lo] + b[size] / 2;
  }
  if (op.op === "align") {
    ref = [0, 0, comp.width, comp.height];
    if (op.to === "selection") {
      left = boxes[0][0];
      top = boxes[0][1];
      right = left + boxes[0][2];
      bottom = top + boxes[0][3];
      for (i = 1; i < boxes.length; i += 1) {
        left = Math.min(left, boxes[i][0]);
        top = Math.min(top, boxes[i][1]);
        right = Math.max(right, boxes[i][0] + boxes[i][2]);
        bottom = Math.max(bottom, boxes[i][1] + boxes[i][3]);
      }
      ref = [left, top, right - left, bottom - top];
    }
    for (i = 0; i < boxes.length; i += 1) {
      box = boxes[i];
      dx = 0;
      dy = 0;
      if (op.x === "left") dx = ref[0] - box[0];
      else if (op.x === "center") dx = ref[0] + ref[2] / 2 - (box[0] + box[2] / 2);
      else if (op.x === "right") dx = ref[0] + ref[2] - (box[0] + box[2]);
      if (op.y === "top") dy = ref[1] - box[1];
      else if (op.y === "center") dy = ref[1] + ref[3] / 2 - (box[1] + box[3] / 2);
      else if (op.y === "bottom") dy = ref[1] + ref[3] - (box[1] + box[3]);
      deltas[i] = [layoutSnap(dx), layoutSnap(dy)];
    }
    return deltas;
  }
  lo = op.axis === "x" ? 0 : 1;
  size = lo + 2;
  order = [];
  for (i = 0; i < boxes.length; i += 1) {
    // Insertion sort by centre; equal centres keep the given order.
    pos = order.length;
    while (pos > 0 && centre(boxes[order[pos - 1]]) > centre(boxes[i])) {
      order[pos] = order[pos - 1];
      pos -= 1;
    }
    order[pos] = i;
    deltas[i] = [0, 0];
  }
  if (order.length < 3) return deltas;
  first = boxes[order[0]];
  last = boxes[order[order.length - 1]];
  widths = 0;
  for (i = 0; i < order.length; i += 1) widths += boxes[order[i]][size];
  gap = (last[lo] + last[size] - first[lo] - widths) / (order.length - 1);
  step = (centre(last) - centre(first)) / (order.length - 1);
  firstCentre = centre(first);
  edge = first[lo];
  for (rank = 1; rank < order.length - 1; rank += 1) {
    box = boxes[order[rank]];
    if (op.by === "centers") move = firstCentre + step * rank - centre(box);
    else {
      edge += boxes[order[rank - 1]][size] + gap;
      move = edge - box[lo];
    }
    deltas[order[rank]][lo] = layoutSnap(move);
  }
  return deltas;
}
function preflightLayout(op, comp, resolve, graph, createdTypes, origins, expressionModels) {
  var time = op.frame * comp.frameDuration,
    positionPaths = [
      "ADBE Transform Group/ADBE Position",
      "ADBE Transform Group/ADBE Position_0",
      "ADBE Transform Group/ADBE Position_1",
      "ADBE Transform Group/ADBE Position_2"
    ],
    i,
    k,
    target,
    ident,
    layer,
    existing,
    group,
    posProp;
  for (i = 0; i < op.layers.length; i += 1) {
    target = op.layers[i];
    ident = targetIdentity(target);
    layer = resolve(target);
    if (own(graph, ident) && graph[ident] !== null)
      fail("UNSUPPORTED", op.op + " refuses parented layers (v1); unparent them first.");
    for (k = 0; k < positionPaths.length; k += 1)
      if (own(expressionModels, ident + "/" + positionPaths[k]))
        fail(
          "UNSUPPORTED",
          op.op + " refuses layers whose Position expression changed earlier in this plan."
        );
    existing = layer || (own(origins, ident) ? origins[ident] : null);
    if (!existing) {
      if (createdTypes[ident] === "createNull" || createdTypes[ident] === "ownerAction")
        fail("UNSUPPORTED", op.op + " refuses layers without a measurable box (null).");
      continue;
    }
    if (existing.nullLayer)
      fail("UNSUPPORTED", op.op + " refuses layers without a measurable box (null).");
    // The graph holds the plan's parent links (a same-plan setParent included).
    if (!own(graph, ident) && existing.parent)
      fail("UNSUPPORTED", op.op + " refuses parented layers (v1).");
    group = existing.property("ADBE Transform Group");
    posProp = group ? group.property("ADBE Position") : null;
    if (!posProp) fail("PROPERTY_NOT_FOUND", "Required 2D transform property is unavailable.");
    if (posProp.dimensionsSeparated)
      fail("UNSUPPORTED", op.op + " refuses separated Position dimensions.");
    if (posProp.expressionEnabled)
      fail("UNSUPPORTED", op.op + " refuses expression-driven Position.");
    if (layer && !measurableLayer(layer, time))
      fail("UNSUPPORTED", op.op + " refuses layers without a measurable box.");
  }
}
function applyLayout(op, comp, targetsMap, changedLayerIds) {
  var time = op.frame * comp.frameDuration,
    layers = [],
    boxes = [],
    i,
    layer,
    edges = [0.5, 0.5],
    deltas;
  for (i = 0; i < op.layers.length; i += 1) {
    layer = targetsMap[targetIdentity(op.layers[i])];
    if (!layer) fail("LAYER_NOT_FOUND", "A layout target is missing.");
    layers[i] = layer;
    boxes[i] = layerCompBox(layer, comp, time);
    if (!boxes[i]) fail("UNSUPPORTED", op.op + " refuses layers without a measurable box.");
  }
  if (op.op === "align") {
    if (op.x === "left") edges[0] = 0;
    else if (op.x === "right") edges[0] = 1;
    if (op.y === "top") edges[1] = 0;
    else if (op.y === "bottom") edges[1] = 1;
  } else if (op.by !== "centers") edges[op.axis === "x" ? 0 : 1] = 0;
  deltas = layoutDeltas(op, boxes, comp);
  for (i = 0; i < layers.length; i += 1) {
    uniqueId(changedLayerIds, layers[i].id);
    if (deltas[i][0] === 0 && deltas[i][1] === 0) continue;
    if (hasThreeDLink(layers[i]))
      moveProjectedLayer(layers[i], comp, time, deltas[i][0], deltas[i][1], edges, op.op);
    else shiftLayerPosition(layers[i], deltas[i][0], deltas[i][1]);
  }
}
function applyCenterAnchor(layer, op, comp) {
  var time = op.frame * comp.frameDuration,
    anchorProp = layer.property("ADBE Transform Group").property("ADBE Anchor Point"),
    rect,
    oldAnchor,
    newAnchor,
    offset;
  if (typeof layer.sourceRectAtTime === "function") rect = layer.sourceRectAtTime(time, false);
  else if (layer.source)
    rect = { left: 0, top: 0, width: layer.source.width, height: layer.source.height };
  else fail("UNSUPPORTED", "Layer has no measurable source rectangle.");
  oldAnchor = anchorProp.value;
  newAnchor = [rect.left + rect.width / 2, rect.top + rect.height / 2];
  offset = rotatedOffset(layer, newAnchor[0] - oldAnchor[0], newAnchor[1] - oldAnchor[1]);
  if (layer.threeDLayer) newAnchor[2] = oldAnchor[2];
  anchorProp.setValue(newAnchor);
  shiftLayerPosition(layer, offset[0], offset[1], offset[2]);
}
function hexByte8(n) {
  var digits = "0123456789ABCDEF";
  return digits.charAt((n >> 4) & 15) + digits.charAt(n & 15);
}
function rgbToHex8(rgb) {
  var r, g, b;
  if (!rgb || rgb.length < 3) return null;
  if (typeof rgb[0] !== "number" || typeof rgb[1] !== "number" || typeof rgb[2] !== "number")
    return null;
  if (!isFinite(rgb[0]) || !isFinite(rgb[1]) || !isFinite(rgb[2])) return null;
  if (
    rgb[0] < -0.002 ||
    rgb[0] > 1.002 ||
    rgb[1] < -0.002 ||
    rgb[1] > 1.002 ||
    rgb[2] < -0.002 ||
    rgb[2] > 1.002
  )
    return null;
  r = Math.max(0, Math.min(255, Math.round(rgb[0] * 255)));
  g = Math.max(0, Math.min(255, Math.round(rgb[1] * 255)));
  b = Math.max(0, Math.min(255, Math.round(rgb[2] * 255)));
  return "#" + hexByte8(r) + hexByte8(g) + hexByte8(b);
}
function colorWithAlpha(oldVal, newRgb) {
  if (oldVal && oldVal.length >= 4 && typeof oldVal[3] === "number" && isFinite(oldVal[3]))
    return [newRgb[0], newRgb[1], newRgb[2], oldVal[3]];
  return [newRgb[0], newRgb[1], newRgb[2]];
}
function emptyRecolorCounts() {
  return { shapes: 0, effects: 0, text: 0, layerStyles: 0, solids: 0 };
}
function runRecolor(
  op,
  defaultComp,
  targetsMap,
  deletedMap,
  compSelections,
  changedLayerIds,
  doWrite,
  lockedMap
) {
  var colorMap = {},
    skipSet = {},
    chosenComps = [],
    chosenCompSet = {},
    compById = {},
    changedByComp = {},
    explicitByComp = null,
    explicitLayerSet = null,
    totalWrites = 0,
    counts = emptyRecolorCounts(),
    byComp = [],
    skipped = [],
    skippedTruncated = false,
    handledSolids = {},
    maxWrites = contract.batch.recolorLimits.maxWrites,
    maxSkipped = contract.batch.recolorLimits.maxSkipped,
    p = project(),
    i,
    j,
    item,
    comp,
    compCounts,
    compWrites,
    layersList,
    layer,
    target,
    ident,
    layerCompId,
    k;
  // While writing, the list stops at the reply's cap: with other operations of
  // the plan it could pass it, and a longer reply would be refused.
  function recordChanged(id) {
    if (changedLayerIds && (!doWrite || changedLayerIds.length < contract.limits.inspectLayers))
      uniqueId(changedLayerIds, id);
  }
  function recordCompChanged(cId, lId) {
    if (own(changedByComp, "$" + cId)) uniqueId(changedByComp["$" + cId], lId);
  }
  function recordSkip(cId, lId, category, propName, reason) {
    var entry;
    if (skipped.length >= maxSkipped) {
      skippedTruncated = true;
      return;
    }
    entry = { compId: cId, layerId: lId, category: category, reason: reason };
    if (propName) entry.property = propName;
    skipped[skipped.length] = entry;
  }
  function countWrite(category, layerObj) {
    totalWrites += 1;
    if (totalWrites > maxWrites)
      fail("LIMIT_EXCEEDED", "recolor exceeds the " + maxWrites + "-write limit.");
    counts[category] += 1;
    compCounts[category] += 1;
    compWrites += 1;
    if (layerObj) {
      // Recorded in both passes so preflight refuses a recolor that would
      // overflow the reply's layer list before anything is written.
      recordChanged(layerObj.id);
      if (doWrite && comp) recordCompChanged(comp.id, layerObj.id);
    }
  }
  function recolorColorProp(prop, cId, lId, category, propLabel, layerObj) {
    var hex, entry, oldVal, kIdx, val;
    if (!prop) return;
    if (prop.expressionEnabled) {
      recordSkip(cId, lId, category, propLabel, "expression");
      return;
    }
    if (prop.numKeys > 0) {
      for (kIdx = 1; kIdx <= prop.numKeys; kIdx += 1) {
        try {
          oldVal = prop.keyValue(kIdx);
        } catch (readKeyErr) {
          continue;
        }
        hex = rgbToHex8(oldVal);
        if (hex && own(colorMap, "$" + hex)) {
          entry = colorMap["$" + hex];
          if (entry.to === hex) continue;
          countWrite(category, layerObj);
          if (doWrite) {
            val = colorWithAlpha(oldVal, entry.rgb);
            prop.setValueAtKey(kIdx, val);
          }
        }
      }
    } else {
      try {
        oldVal = prop.value;
      } catch (readValErr) {
        return;
      }
      hex = rgbToHex8(oldVal);
      if (hex && own(colorMap, "$" + hex)) {
        entry = colorMap["$" + hex];
        if (entry.to === hex) return;
        countWrite(category, layerObj);
        if (doWrite) {
          val = colorWithAlpha(oldVal, entry.rgb);
          prop.setValue(val);
        }
      }
    }
  }
  function walkShapeGroup(group, depth, cId, lId, layerObj) {
    var idx,
      child,
      sub,
      colorProp,
      shapes = contract.batch.shapes;
    if (!group || depth > contract.batch.limits.vectorDepth) return;
    for (idx = 1; idx <= group.numProperties; idx += 1) {
      child = group.property(idx);
      if (!child) continue;
      if (child.matchName === shapes.group) {
        sub = child.property(shapes.contents);
        if (sub) walkShapeGroup(sub, depth + 1, cId, lId, layerObj);
      } else if (child.matchName === shapes.fill) {
        colorProp = child.property(shapes.fillColor);
        recolorColorProp(colorProp, cId, lId, "shapes", shapes.fillColor, layerObj);
      } else if (child.matchName === shapes.stroke) {
        colorProp = child.property(shapes.strokeColor);
        recolorColorProp(colorProp, cId, lId, "shapes", shapes.strokeColor, layerObj);
      } else if (
        child.matchName === shapes.gradientFill ||
        child.matchName === shapes.gradientStroke
      ) {
        recordSkip(cId, lId, "shapes", child.matchName, "gradient");
      }
    }
  }
  function walkEffectGroup(group, effectMatch, depth, cId, lId, layerObj) {
    var idx, child;
    if (!group || depth > 8) return;
    for (idx = 1; idx <= group.numProperties; idx += 1) {
      child = group.property(idx);
      if (!child) continue;
      if (listed(contract.batch.effects.skippedGroups, child.matchName)) continue;
      if (child.propertyType === PropertyType.PROPERTY) {
        if (child.propertyValueType === PropertyValueType.COLOR)
          recolorColorProp(
            child,
            cId,
            lId,
            "effects",
            effectMatch + "/" + child.matchName,
            layerObj
          );
      } else if (child.numProperties > 0) {
        walkEffectGroup(child, effectMatch, depth + 1, cId, lId, layerObj);
      }
    }
  }
  // One text attribute (fill or stroke) of one text document. A document whose
  // whole range has one colour and one apply flag keeps today's whole-document
  // write; a mixed one (AE 24.3+ characterRange) is walked per character, grouped
  // by equal colour and apply flag, and only runs whose colour is in the map
  // are written - all runs decided from the original document before any
  // write, so swaps stay simultaneous and characters without an applied
  // attribute are left alone. Counts one write per document and attribute in
  // the preflight and the write pass alike. Returns true when a write is due.
  function recolorTextAttr(doc, layerObj, cId, propLabel, isFill) {
    var colorField = isFill ? "fillColor" : "strokeColor",
      applyField = isFill ? "applyFill" : "applyStroke",
      len = doc.text && typeof doc.text.length === "number" ? doc.text.length : 0,
      full,
      hex,
      entry,
      i,
      start,
      runHex,
      runApplied,
      range,
      runs = [],
      changed = false;
    if (typeof doc.characterRange === "function" && len > 0) {
      // doc.applyFill/applyStroke can describe the first character only, so the
      // full range decides whether no character has the attribute.
      full = doc.characterRange(0, len);
      if (full && full[applyField] === false) return false;
      if (full && full[colorField] !== undefined && full[applyField] !== undefined) {
        hex = rgbToHex8(doc[colorField]);
        if (hex && own(colorMap, "$" + hex) && colorMap["$" + hex].to !== hex) {
          entry = colorMap["$" + hex];
          countWrite("text", layerObj);
          changed = true;
          if (doWrite) doc[colorField] = [entry.rgb[0], entry.rgb[1], entry.rgb[2]];
        }
        return changed;
      }
      // Mixed colours: bounded per-character walk; above the text length limit
      // the document is skipped instead of guessed.
      if (len > contract.batch.limits.textLength) {
        recordSkip(cId, layerObj.id, "text", propLabel, "mixedColors");
        return false;
      }
      i = 0;
      while (i < len) {
        range = doc.characterRange(i, i + 1);
        runApplied = range ? range[applyField] : undefined;
        runHex = runApplied === true && range ? rgbToHex8(range[colorField]) : null;
        start = i;
        i += 1;
        while (i < len) {
          range = doc.characterRange(i, i + 1);
          if (!range || range[applyField] !== runApplied) break;
          if ((range[applyField] === true ? rgbToHex8(range[colorField]) : null) !== runHex) break;
          i += 1;
        }
        if (runHex && own(colorMap, "$" + runHex) && colorMap["$" + runHex].to !== runHex)
          runs[runs.length] = { start: start, end: i, rgb: colorMap["$" + runHex].rgb };
      }
      if (runs.length === 0) return false;
      countWrite("text", layerObj);
      changed = true;
      if (doWrite)
        for (i = 0; i < runs.length; i += 1) {
          range = doc.characterRange(runs[i].start, runs[i].end);
          if (range) range[colorField] = [runs[i].rgb[0], runs[i].rgb[1], runs[i].rgb[2]];
        }
      return changed;
    }
    // AE before 24.3 (no characterRange) or empty text: whole-document write.
    if (!doc[applyField]) return false;
    hex = rgbToHex8(doc[colorField]);
    if (hex && own(colorMap, "$" + hex) && colorMap["$" + hex].to !== hex) {
      entry = colorMap["$" + hex];
      countWrite("text", layerObj);
      changed = true;
      if (doWrite) doc[colorField] = [entry.rgb[0], entry.rgb[1], entry.rgb[2]];
    }
    return changed;
  }
  function recolorTextLayer(layerObj, cId) {
    var path = contract.batch.textDocumentPath,
      source = layerObj.property(path[0]),
      doc,
      kIdx,
      changedDoc,
      origName;
    if (source) source = source.property(path[1]);
    if (!source) return;
    if (source.expressionEnabled) {
      recordSkip(cId, layerObj.id, "text", path[1], "expression");
      return;
    }
    origName = layerObj.name;
    if (source.numKeys > 0) {
      for (kIdx = 1; kIdx <= source.numKeys; kIdx += 1) {
        doc = source.keyValue(kIdx);
        changedDoc = recolorTextAttr(doc, layerObj, cId, path[1], true);
        if (recolorTextAttr(doc, layerObj, cId, path[1], false)) changedDoc = true;
        if (doWrite && changedDoc) {
          source.setValueAtKey(kIdx, doc);
          if (layerObj.name !== origName) layerObj.name = origName;
        }
      }
    } else {
      doc = source.value;
      changedDoc = recolorTextAttr(doc, layerObj, cId, path[1], true);
      if (recolorTextAttr(doc, layerObj, cId, path[1], false)) changedDoc = true;
      if (doWrite && changedDoc) {
        source.setValue(doc);
        if (layerObj.name !== origName) layerObj.name = origName;
      }
    }
  }
  function recolorLayerStyles(layerObj, cId) {
    var ls = contract.batch.layerStyles,
      group,
      styleKey,
      spec,
      styleGroup,
      propKey,
      propSpec,
      prop;
    if (layerObj instanceof CameraLayer || layerObj instanceof LightLayer) return;
    try {
      group = layerObj.property(ls.group);
    } catch (lsErr) {
      return;
    }
    if (!group) return;
    for (styleKey in ls.inspect) {
      if (!own(ls.inspect, styleKey)) continue;
      spec = ls.inspect[styleKey];
      try {
        styleGroup = group.property(spec.matchName);
      } catch (stErr) {
        styleGroup = null;
      }
      if (!styleGroup || !styleGroup.canSetEnabled || !styleGroup.enabled) continue;
      for (propKey in spec.props) {
        if (!own(spec.props, propKey)) continue;
        propSpec = spec.props[propKey];
        if (propSpec.type !== "color") continue;
        try {
          prop = styleGroup.property(propSpec.matchName);
        } catch (pErr) {
          prop = null;
        }
        if (prop)
          recolorColorProp(prop, cId, layerObj.id, "layerStyles", propSpec.matchName, layerObj);
      }
    }
  }
  function recolorSolidSource(layerObj, cId) {
    var src,
      mainSrc,
      hex,
      entry,
      used,
      uIdx,
      uComp,
      lIdx,
      otherLayer,
      allInside = true,
      hasLocked = false;
    if (
      layerObj instanceof TextLayer ||
      layerObj instanceof ShapeLayer ||
      layerObj instanceof CameraLayer ||
      layerObj instanceof LightLayer ||
      layerObj.nullLayer
    )
      return;
    src = layerObj.source;
    if (!src || !(src instanceof FootageItem)) return;
    mainSrc = src.mainSource;
    if (!mainSrc || !(mainSrc instanceof SolidSource)) return;
    hex = rgbToHex8(mainSrc.color);
    if (!hex || !own(colorMap, "$" + hex) || colorMap["$" + hex].to === hex) return;
    if (own(handledSolids, "$" + src.id)) return;
    handledSolids["$" + src.id] = true;
    used = src.usedIn;
    if (used && used.length > 0) {
      for (uIdx = 0; uIdx < used.length; uIdx += 1) {
        uComp = used[uIdx];
        if (!own(chosenCompSet, "$" + uComp.id)) {
          allInside = false;
          continue;
        }
        for (lIdx = 1; lIdx <= uComp.numLayers; lIdx += 1) {
          otherLayer = uComp.layer(lIdx);
          if (otherLayer.source && otherLayer.source.id === src.id) {
            if (
              deletedMap &&
              defaultComp &&
              uComp.id === defaultComp.id &&
              own(deletedMap, "$id:" + otherLayer.id)
            )
              continue;
            var otherLocked =
              lockedMap &&
              defaultComp &&
              uComp.id === defaultComp.id &&
              own(lockedMap, "$id:" + otherLayer.id)
                ? lockedMap["$id:" + otherLayer.id]
                : otherLayer.locked;
            if (otherLocked) hasLocked = true;
            if (
              explicitLayerSet !== null &&
              !own(explicitLayerSet, "$" + uComp.id + ":" + otherLayer.id)
            )
              allInside = false;
          }
        }
      }
    }
    if (hasLocked) {
      recordSkip(cId, layerObj.id, "solids", src.name, "locked");
      return;
    }
    if (!allInside) {
      recordSkip(cId, layerObj.id, "solids", src.name, "sharedOutsideScope");
      return;
    }
    entry = colorMap["$" + hex];
    countWrite("solids", layerObj);
    if (doWrite) mainSrc.color = [entry.rgb[0], entry.rgb[1], entry.rgb[2]];
    // Also record every other matching layer in the chosen comps that uses this
    // solid; counted in both passes so preflight refuses a too-large recolor
    // before anything is written.
    if (used) {
      for (uIdx = 0; uIdx < used.length; uIdx += 1) {
        uComp = used[uIdx];
        for (lIdx = 1; lIdx <= uComp.numLayers; lIdx += 1) {
          otherLayer = uComp.layer(lIdx);
          if (otherLayer.source && otherLayer.source.id === src.id) {
            recordChanged(otherLayer.id);
            if (doWrite) recordCompChanged(uComp.id, otherLayer.id);
          }
        }
      }
    }
  }
  for (i = 0; i < op["map"].length; i += 1) colorMap["$" + op["map"][i].from] = op["map"][i];
  if (op.skipComps !== null) {
    for (i = 0; i < op.skipComps.length; i += 1) {
      getComp(op.skipComps[i]);
      skipSet["$" + op.skipComps[i]] = true;
    }
  }
  if (defaultComp !== null) {
    chosenComps[0] = defaultComp;
    chosenCompSet["$" + defaultComp.id] = true;
    compById["$" + defaultComp.id] = defaultComp;
  } else if (op.comps !== null) {
    for (i = 0; i < op.comps.length; i += 1) {
      comp = getComp(op.comps[i]);
      if (!own(skipSet, "$" + comp.id)) {
        chosenComps[chosenComps.length] = comp;
        chosenCompSet["$" + comp.id] = true;
        compById["$" + comp.id] = comp;
      }
    }
  } else if (op.layers !== null) {
    for (i = 0; i < op.layers.length; i += 1) {
      layerCompId = op.layers[i].compId;
      if (!own(chosenCompSet, "$" + layerCompId)) {
        comp = getComp(layerCompId);
        chosenComps[chosenComps.length] = comp;
        chosenCompSet["$" + comp.id] = true;
        compById["$" + comp.id] = comp;
      }
    }
  } else {
    for (i = 1; i <= p.numItems; i += 1) {
      item = p.item(i);
      if (item instanceof CompItem && !own(skipSet, "$" + item.id)) {
        chosenComps[chosenComps.length] = item;
        chosenCompSet["$" + item.id] = true;
        compById["$" + item.id] = item;
      }
    }
  }
  if (chosenComps.length === 0) fail("INVALID_VALUE", "No comps left to recolor.");
  if (op.layers !== null) {
    explicitByComp = {};
    explicitLayerSet = {};
    for (i = 0; i < op.layers.length; i += 1) {
      target = op.layers[i];
      if (own(target, "ref")) {
        ident = targetIdentity(target);
        if (deletedMap && own(deletedMap, ident))
          fail("LAYER_NOT_FOUND", "Target layer was deleted earlier in the batch.");
        layer = targetsMap ? targetsMap[ident] : null;
        if (doWrite && !layer) fail("LAYER_NOT_FOUND", "Target layer reference is missing.");
        if (layer) {
          if (lockedMap && own(lockedMap, ident) ? lockedMap[ident] : layer.locked)
            fail("LAYER_LOCKED", "Target layer is locked.");
          layerCompId = defaultComp.id;
          if (!own(explicitByComp, "$" + layerCompId)) explicitByComp["$" + layerCompId] = [];
          explicitByComp["$" + layerCompId][explicitByComp["$" + layerCompId].length] = layer;
          explicitLayerSet["$" + layerCompId + ":" + layer.id] = true;
        } else if (lockedMap && own(lockedMap, ident) && lockedMap[ident]) {
          fail("LAYER_LOCKED", "Target layer is locked.");
        }
      } else {
        layerCompId = own(target, "compId") ? target.compId : defaultComp.id;
        if (deletedMap && own(deletedMap, "$id:" + target.id))
          fail("LAYER_NOT_FOUND", "Target layer was deleted earlier in the batch.");
        layer = p.layerByID(target.id);
        if (!layer || !layer.containingComp || layer.containingComp.id !== layerCompId)
          fail("LAYER_NOT_FOUND", "Target layer is missing from comp " + layerCompId + ".");
        if (
          lockedMap &&
          defaultComp &&
          layerCompId === defaultComp.id &&
          own(lockedMap, "$id:" + target.id)
        ) {
          if (lockedMap["$id:" + target.id]) fail("LAYER_LOCKED", "Target layer is locked.");
        } else if (layer.locked) fail("LAYER_LOCKED", "Target layer is locked.");
        if (!own(explicitByComp, "$" + layerCompId)) explicitByComp["$" + layerCompId] = [];
        explicitByComp["$" + layerCompId][explicitByComp["$" + layerCompId].length] = layer;
        explicitLayerSet["$" + layerCompId + ":" + layer.id] = true;
      }
    }
  }
  for (i = 0; i < chosenComps.length; i += 1) changedByComp["$" + chosenComps[i].id] = [];
  for (i = 0; i < chosenComps.length; i += 1) {
    comp = chosenComps[i];
    captureCompSelection(comp, compSelections);
    compCounts = emptyRecolorCounts();
    compWrites = 0;
    if (explicitByComp !== null) {
      layersList = own(explicitByComp, "$" + comp.id) ? explicitByComp["$" + comp.id] : [];
    } else {
      layersList = [];
      for (j = 1; j <= comp.numLayers; j += 1) {
        layer = comp.layer(j);
        if (
          deletedMap &&
          defaultComp &&
          comp.id === defaultComp.id &&
          own(deletedMap, "$id:" + layer.id)
        )
          continue;
        layersList[layersList.length] = layer;
      }
    }
    for (j = 0; j < layersList.length; j += 1) {
      layer = layersList[j];
      if (!layer) continue;
      if (
        lockedMap &&
        defaultComp &&
        comp.id === defaultComp.id &&
        own(lockedMap, "$id:" + layer.id)
      ) {
        if (lockedMap["$id:" + layer.id]) {
          recordSkip(comp.id, layer.id, "layer", null, "locked");
          continue;
        }
      } else if (layer.locked) {
        recordSkip(comp.id, layer.id, "layer", null, "locked");
        continue;
      }
      if (layer instanceof ShapeLayer) {
        walkShapeGroup(layer.property(contract.batch.shapes.root), 0, comp.id, layer.id, layer);
      }
      if (layer instanceof TextLayer) {
        recolorTextLayer(layer, comp.id);
      }
      if (!(layer instanceof CameraLayer || layer instanceof LightLayer)) {
        item = layer.property(contract.batch.effects.parade);
        if (item) {
          for (k = 1; k <= item.numProperties; k += 1)
            walkEffectGroup(
              item.property(k),
              item.property(k).matchName,
              0,
              comp.id,
              layer.id,
              layer
            );
        }
        recolorLayerStyles(layer, comp.id);
        recolorSolidSource(layer, comp.id);
      }
    }
    byComp[byComp.length] = {
      compId: comp.id,
      writes: compWrites,
      counts: compCounts,
      changedLayerIds: changedByComp["$" + comp.id]
    };
  }
  item = {
    totalWrites: totalWrites,
    counts: counts,
    byComp: byComp,
    skipped: skipped
  };
  if (skippedTruncated) item.skippedTruncated = true;
  // The reply's layer lists are capped, so a plan that would change more
  // layers than fit is refused in preflight, never after a write.
  if (!doWrite && changedLayerIds && changedLayerIds.length > contract.limits.inspectLayers)
    fail(
      "LIMIT_EXCEEDED",
      "This plan would change more than " +
        contract.limits.inspectLayers +
        " different layers; a result lists at most " +
        contract.limits.inspectLayers +
        ". Split the work into one plan per comp."
    );
  return item;
}
function textDocHasMultipleStyles(doc) {
  var len, full, i, first, cur, ch;
  if (!doc || typeof doc.text !== "string") return false;
  len = doc.text.length;
  if (len <= 1 || typeof doc.characterRange !== "function") return false;
  try {
    full = doc.characterRange(0, len);
    if (full) {
      if (typeof full.font === "undefined" || full.font === null) return true;
      if (typeof full.fontSize === "undefined" || full.fontSize === null) return true;
    }
  } catch (rangeErr) {
    return true;
  }
  try {
    first = null;
    for (i = 0; i < len && i < 256; i += 1) {
      ch = doc.text.charAt(i);
      if (ch === " " || ch === "\r" || ch === "\n" || ch === "\t") continue;
      cur = doc.characterRange(i, i + 1);
      if (!cur) continue;
      if (first === null) {
        first = { font: cur.font, size: cur.fontSize };
      } else if (cur.font !== first.font || Math.abs(cur.fontSize - first.size) > 0.01) {
        return true;
      }
    }
  } catch (charErr) {}
  return false;
}
function preflightFitFont(
  op,
  comp,
  targetsMap,
  createdTypes,
  deletedMap,
  models,
  expressionModels,
  lockedMap
) {
  var path = contract.batch.textDocumentPath,
    time = op.frame * comp.frameDuration,
    i,
    target,
    ident,
    layer,
    source,
    k,
    group,
    scaleProp,
    rotProp,
    posProp,
    px,
    py,
    checkPaths = ["ADBE Transform Group/ADBE Scale", "ADBE Transform Group/ADBE Rotate Z"].concat(
      THREE_D_ROTATION_PATHS
    ),
    exprPaths = [
      "ADBE Transform Group/ADBE Anchor Point",
      "ADBE Transform Group/ADBE Scale",
      "ADBE Transform Group/ADBE Rotate Z",
      "ADBE Transform Group/ADBE Position",
      "ADBE Transform Group/ADBE Position_0",
      "ADBE Transform Group/ADBE Position_1",
      "ADBE Transform Group/ADBE Position_2"
    ].concat(THREE_D_ROTATION_PATHS),
    mkey;
  if (op.respace === true && op.layers.length < 2)
    fail("INVALID_VALUE", "fitFont with respace: true requires at least 2 layers.");
  for (i = 0; i < op.layers.length; i += 1) {
    target = op.layers[i];
    if (own(target, "ref"))
      fail("UNSUPPORTED", "fitFont refuses same-plan layer refs; apply fitFont in a later plan.");
    ident = targetIdentity(target);
    if (own(deletedMap, ident))
      fail("LAYER_NOT_FOUND", "Target layer was deleted earlier in the batch.");
    layer = own(targetsMap, ident) ? targetsMap[ident] : null;
    if (own(target, "id") && !layer) {
      layer = targetLayer(comp, target, false, !!(lockedMap && own(lockedMap, ident)));
      targetsMap[ident] = layer;
    }
    for (k = 0; k < checkPaths.length; k += 1) {
      mkey = ident + "/" + checkPaths[k];
      if (own(models, mkey) && models[mkey].length > 0)
        fail("UNSUPPORTED", "fitFont refuses keyed Scale or Rotation.");
    }
    if (expressionModels) {
      for (k = 0; k < exprPaths.length; k += 1) {
        if (own(expressionModels, ident + "/" + exprPaths[k]))
          fail(
            "UNSUPPORTED",
            "fitFont refuses layers whose transform expressions changed earlier in this plan."
          );
      }
    }
    if (!layer) {
      if (createdTypes[ident] !== "createText")
        fail("UNSUPPORTED", "fitFont requires text layers.");
      continue;
    }
    if (!(layer instanceof TextLayer)) fail("UNSUPPORTED", "fitFont requires text layers.");
    if (lockedMap && own(lockedMap, ident)) {
      if (lockedMap[ident]) fail("LAYER_LOCKED", "Target layer is locked.");
    } else if (layer.locked) fail("LAYER_LOCKED", "Target layer is locked.");
    source = layer.property(path[0]);
    if (source) source = source.property(path[1]);
    if (!source || typeof source.setValue !== "function")
      fail("PROPERTY_NOT_FOUND", "Source Text is unavailable.");
    if (source.expressionEnabled)
      fail("UNSUPPORTED", "Expression-driven Source Text is not writable.");
    if (source.numKeys > 0) {
      for (k = 1; k <= source.numKeys; k += 1)
        if (textDocHasMultipleStyles(source.keyValue(k)))
          fail("UNSUPPORTED", "fitFont refuses text documents with multiple styles.");
    } else if (textDocHasMultipleStyles(source.value)) {
      fail("UNSUPPORTED", "fitFont refuses text documents with multiple styles.");
    }
    group = layer.property("ADBE Transform Group");
    if (!group) fail("PROPERTY_NOT_FOUND", "Required 2D transform group is unavailable.");
    scaleProp = group.property("ADBE Scale");
    rotProp = group.property("ADBE Rotate Z");
    posProp = group.property("ADBE Position");
    if (!scaleProp || !rotProp || !posProp)
      fail("PROPERTY_NOT_FOUND", "Required 2D transform property is unavailable.");
    if (
      modelKeyed(models, ident + "/ADBE Transform Group/ADBE Scale", scaleProp) ||
      scaleProp.expressionEnabled
    )
      fail("UNSUPPORTED", "fitFont refuses keyed or expression-driven Scale.");
    if (
      modelKeyed(models, ident + "/ADBE Transform Group/ADBE Rotate Z", rotProp) ||
      rotProp.expressionEnabled
    )
      fail("UNSUPPORTED", "fitFont refuses keyed or expression-driven Rotation.");
    refuseAnimatedThreeDRotation(layer, group, "fitFont", models, ident);
    if (posProp.dimensionsSeparated) {
      px = group.property("ADBE Position_0");
      py = group.property("ADBE Position_1");
      if (!px || !py) fail("PROPERTY_NOT_FOUND", "Separated Position properties are unavailable.");
      if (px.expressionEnabled || py.expressionEnabled || expressionDrivenZ(layer, group))
        fail("UNSUPPORTED", "fitFont refuses expression-driven Position.");
    } else if (posProp.expressionEnabled) {
      fail("UNSUPPORTED", "fitFont refuses expression-driven Position.");
    }
    if (!measurableLayer(layer, time))
      fail("UNSUPPORTED", "fitFont refuses layers without a measurable box.");
  }
}
function applyFitFont(op, comp, targetsMap, fontObj, changedLayerIds) {
  var path = contract.batch.textDocumentPath,
    time = op.frame * comp.frameDuration,
    minSize = contract.batch.fitFontLimits.minSize,
    maxSize = contract.batch.fitFontLimits.maxSize,
    layers = [],
    states = [],
    oldGaps = [],
    i,
    k,
    layer,
    source,
    origName,
    oldRect,
    oldBox,
    origSizes,
    oldSize,
    ratio1,
    ratio2,
    rect1,
    rect2,
    newRect,
    dLocalX,
    dLocalY,
    offset,
    dx,
    curBoxes,
    shifts,
    oldGroupCenter,
    newGroupCenter,
    groupOffset,
    parentMat,
    det,
    localDx,
    localDy,
    reportLayers = [];
  function clampSize(val) {
    if (val < minSize) return minSize;
    if (val > maxSize) return maxSize;
    return val;
  }
  function writeFontScaled(layerObj, srcProp, baseSizes, ratio, nameBackup) {
    var doc, kIdx;
    if (srcProp.numKeys > 0) {
      for (kIdx = 1; kIdx <= srcProp.numKeys; kIdx += 1) {
        doc = srcProp.keyValue(kIdx);
        doc.fontObject = fontObj;
        if (ratio !== null) doc.fontSize = clampSize(baseSizes[kIdx - 1] * ratio);
        srcProp.setValueAtKey(kIdx, doc);
      }
    } else {
      doc = srcProp.value;
      doc.fontObject = fontObj;
      if (ratio !== null) doc.fontSize = clampSize(baseSizes[0] * ratio);
      srcProp.setValue(doc);
    }
    if (layerObj.name !== nameBackup) layerObj.name = nameBackup;
  }
  // 1. Capture pre-swap metrics for all layers
  for (i = 0; i < op.layers.length; i += 1) {
    layer = targetsMap[targetIdentity(op.layers[i])];
    layers[i] = layer;
    source = layer.property(path[0]).property(path[1]);
    origName = layer.name;
    oldRect = layer.sourceRectAtTime(time, false);
    oldBox = layerCompBox(layer, comp, time);
    if (!oldBox) fail("UNSUPPORTED", "fitFont refuses layers without a measurable box.");
    origSizes = [];
    if (source.numKeys > 0) {
      for (k = 1; k <= source.numKeys; k += 1) origSizes[k - 1] = source.keyValue(k).fontSize;
      oldSize = source.valueAtTime(time, true).fontSize;
    } else {
      origSizes[0] = source.value.fontSize;
      oldSize = origSizes[0];
    }
    states[i] = {
      layer: layer,
      source: source,
      origName: origName,
      oldRect: oldRect,
      oldBox: oldBox,
      origSizes: origSizes,
      oldSize: oldSize
    };
  }
  if (op.respace) {
    for (i = 1; i < states.length; i += 1) {
      oldGaps[i] = states[i].oldBox[0] - (states[i - 1].oldBox[0] + states[i - 1].oldBox[2]);
    }
  }
  // 2. Swap font, fit width (2 iterations if keep === "width"), and compensate visual centre
  for (i = 0; i < states.length; i += 1) {
    layer = states[i].layer;
    source = states[i].source;
    origName = states[i].origName;
    oldRect = states[i].oldRect;
    origSizes = states[i].origSizes;
    uniqueId(changedLayerIds, layer.id);
    if (op.keep === "size") {
      writeFontScaled(layer, source, origSizes, null, origName);
    } else {
      writeFontScaled(layer, source, origSizes, 1, origName);
      rect1 = layer.sourceRectAtTime(time, false);
      if (oldRect.width > 0.001 && rect1.width > 0.001) {
        ratio1 = oldRect.width / rect1.width;
        writeFontScaled(layer, source, origSizes, ratio1, origName);
        rect2 = layer.sourceRectAtTime(time, false);
        if (rect2.width > 0.001) {
          ratio2 = ratio1 * (oldRect.width / rect2.width);
          writeFontScaled(layer, source, origSizes, ratio2, origName);
        }
      }
    }
    newRect = layer.sourceRectAtTime(time, false);
    dLocalX = newRect.left + newRect.width / 2 - (oldRect.left + oldRect.width / 2);
    dLocalY = newRect.top + newRect.height / 2 - (oldRect.top + oldRect.height / 2);
    offset = rotatedOffset(layer, -dLocalX, -dLocalY);
    if (
      Math.abs(offset[0]) > 0.000001 ||
      Math.abs(offset[1]) > 0.000001 ||
      Math.abs(offset[2]) > 0.000001
    )
      shiftLayerPosition(layer, offset[0], offset[1], offset[2]);
    states[i].newRect = newRect;
    states[i].newSize =
      source.numKeys > 0 ? source.valueAtTime(time, true).fontSize : source.value.fontSize;
  }
  // 3. Optional respace: preserve horizontal gaps between consecutive world ink boxes
  if (op.respace) {
    curBoxes = [];
    shifts = [];
    for (i = 0; i < states.length; i += 1) {
      curBoxes[i] = layerCompBox(states[i].layer, comp, time);
      if (!curBoxes[i]) fail("UNSUPPORTED", "fitFont cannot measure the respaced layers.");
      shifts[i] = 0;
    }
    for (i = 1; i < states.length; i += 1) {
      shifts[i] =
        curBoxes[i - 1][0] + curBoxes[i - 1][2] + shifts[i - 1] + oldGaps[i] - curBoxes[i][0];
    }
    oldGroupCenter =
      (states[0].oldBox[0] +
        (states[states.length - 1].oldBox[0] + states[states.length - 1].oldBox[2])) /
      2;
    newGroupCenter =
      (curBoxes[0][0] +
        shifts[0] +
        (curBoxes[states.length - 1][0] +
          curBoxes[states.length - 1][2] +
          shifts[states.length - 1])) /
      2;
    groupOffset = newGroupCenter - oldGroupCenter;
    for (i = 0; i < states.length; i += 1) {
      dx = shifts[i] - groupOffset;
      if (Math.abs(dx) <= 0.000001) continue;
      layer = states[i].layer;
      if (hasThreeDLink(layer)) {
        moveProjectedLayer(layer, comp, time, dx, 0, [0, 0.5], "fitFont");
      } else if (!layer.parent) {
        shiftLayerPosition(layer, dx, 0);
      } else {
        parentMat = layerMatrix(layer.parent, time, 0);
        if (!parentMat) fail("UNSUPPORTED", "fitFont requires 2D parent hierarchy.");
        det = parentMat[0] * parentMat[3] - parentMat[1] * parentMat[2];
        if (Math.abs(det) < 0.000000001) fail("UNSUPPORTED", "Parent transform is singular.");
        localDx = (parentMat[3] * dx) / det;
        localDy = (-parentMat[1] * dx) / det;
        shiftLayerPosition(layer, localDx, localDy);
      }
    }
  }
  for (i = 0; i < states.length; i += 1) {
    reportLayers[reportLayers.length] = {
      layerId: states[i].layer.id,
      oldSize: states[i].oldSize,
      newSize: states[i].newSize,
      oldWidth: states[i].oldRect.width,
      newWidth: states[i].newRect.width
    };
  }
  return {
    font: op.font,
    keep: op.keep,
    respace: op.respace,
    frame: op.frame,
    layers: reportLayers
  };
}
// Stage 17 item 3 (D24): validate the patch against the live comp before any
// write. Structural rules (at most one per batch, alone for frameRate /
// durationFrames) already ran in validateBatch.
function preflightCompSettings(comp, op) {
  var cs = contract.batch.compSettings,
    patch = op.patch,
    fps = comp.frameRate,
    durationFrames;
  if (own(patch, "frameRate")) fps = patch.frameRate;
  if (own(patch, "durationFrames")) durationFrames = patch.durationFrames;
  else durationFrames = Math.round(comp.duration * fps);
  if (own(patch, "durationFrames") && patch.durationFrames / fps > cs.durationSeconds)
    fail(
      "LIMIT_EXCEEDED",
      "setCompSettings duration is limited to " +
        cs.durationSeconds +
        " seconds of frames at the resulting frame rate."
    );
  if (own(patch, "workArea") && patch.workArea.endFrame > durationFrames)
    fail(
      "INVALID_VALUE",
      "workArea endFrame must be at most the comp duration in frames (" +
        durationFrames +
        " at the resulting frame rate)."
    );
}
// Stage 17 item 3 (D24): write the comp settings in the fixed order, then
// verify natively. AE throwing on an out-of-range value or clamping one fails
// the plan with INVALID_VALUE and the AE value. Size changes do not move or
// scale layers (native AE behaviour).
function applyCompSettings(comp, op) {
  var patch = op.patch,
    beforeDuration = comp.duration,
    fps,
    expectedFrames,
    writeError,
    message,
    i;
  try {
    if (own(patch, "frameRate")) comp.frameRate = patch.frameRate;
    fps = comp.frameRate;
    if (own(patch, "durationFrames")) comp.duration = patch.durationFrames / fps;
    if (own(patch, "size")) {
      comp.width = patch.size[0];
      comp.height = patch.size[1];
    }
    if (own(patch, "pixelAspect")) comp.pixelAspect = patch.pixelAspect;
    if (own(patch, "background")) comp.bgColor = patch.background;
    if (own(patch, "workArea")) {
      comp.workAreaStart = patch.workArea.startFrame / fps;
      comp.workAreaDuration = (patch.workArea.endFrame - patch.workArea.startFrame) / fps;
    }
    if (own(patch, "motionBlur")) comp.motionBlur = patch.motionBlur;
    if (own(patch, "shutterAngle")) comp.shutterAngle = patch.shutterAngle;
    if (own(patch, "shutterPhase")) comp.shutterPhase = patch.shutterPhase;
  } catch (writeError) {
    if (writeError && typeof writeError.description === "string") message = writeError.description;
    else if (writeError && typeof writeError.message === "string") message = writeError.message;
    else message = "AE refused the write.";
    fail(
      "INVALID_VALUE",
      "AE refused a comp setting (" +
        message +
        "). AE values: " +
        comp.width +
        "x" +
        comp.height +
        ", " +
        comp.frameRate +
        " fps, " +
        comp.duration +
        " s, PAR " +
        comp.pixelAspect +
        "."
    );
  }
  fps = comp.frameRate;
  expectedFrames = own(patch, "durationFrames")
    ? patch.durationFrames
    : Math.round(beforeDuration * fps);
  if (Math.round(comp.duration * fps) !== expectedFrames)
    fail(
      "INVALID_VALUE",
      "AE clamped the comp duration: AE value " +
        Math.round(comp.duration * fps) +
        " frames, requested " +
        expectedFrames +
        "."
    );
  if (own(patch, "size") && (comp.width !== patch.size[0] || comp.height !== patch.size[1]))
    fail(
      "INVALID_VALUE",
      "AE clamped the comp size: AE value " + comp.width + "x" + comp.height + "."
    );
  if (
    own(patch, "frameRate") &&
    Math.abs(comp.frameRate - patch.frameRate) > contract.batch.compSettings.frameRateTolerance
  )
    fail("INVALID_VALUE", "AE clamped the frame rate: AE value " + comp.frameRate + ".");
  if (
    own(patch, "workArea") &&
    (Math.round(comp.workAreaStart * fps) !== patch.workArea.startFrame ||
      Math.round((comp.workAreaStart + comp.workAreaDuration) * fps) !== patch.workArea.endFrame)
  )
    fail(
      "INVALID_VALUE",
      "AE clamped the work area: AE value frames " +
        Math.round(comp.workAreaStart * fps) +
        ".." +
        Math.round((comp.workAreaStart + comp.workAreaDuration) * fps) +
        "."
    );
  if (
    own(patch, "pixelAspect") &&
    Math.abs(comp.pixelAspect - patch.pixelAspect) >
      contract.batch.compSettings.pixelAspectTolerance
  )
    fail("INVALID_VALUE", "AE clamped the pixel aspect ratio: AE value " + comp.pixelAspect + ".");
  if (own(patch, "background")) {
    for (i = 0; i < 3; i += 1)
      if (Math.abs(comp.bgColor[i] - patch.background[i]) > 0.004)
        fail(
          "INVALID_VALUE",
          "AE clamped the background color: AE value [" +
            comp.bgColor[0] +
            ", " +
            comp.bgColor[1] +
            ", " +
            comp.bgColor[2] +
            "]."
        );
  }
  if (own(patch, "motionBlur") && !!comp.motionBlur !== patch.motionBlur)
    fail("INVALID_VALUE", "AE clamped the motion blur switch: AE value " + !!comp.motionBlur + ".");
  if (own(patch, "shutterAngle") && Math.abs(comp.shutterAngle - patch.shutterAngle) > 0.000001)
    fail("INVALID_VALUE", "AE clamped the shutter angle: AE value " + comp.shutterAngle + ".");
  if (own(patch, "shutterPhase") && Math.abs(comp.shutterPhase - patch.shutterPhase) > 0.000001)
    fail("INVALID_VALUE", "AE clamped the shutter phase: AE value " + comp.shutterPhase + ".");
}
function applyLayerSwitches(layer, op) {
  var sw = op.switches;
  // Refuse before any write so an unsupported collapse never leaves a partial op.
  if (
    own(sw, "collapseTransformation") &&
    typeof layer.canSetCollapseTransformation === "boolean" &&
    !layer.canSetCollapseTransformation
  )
    fail("UNSUPPORTED", "This layer does not support collapseTransformation.");
  // Unlock first so other switches in the same operation can write cleanly.
  if (own(sw, "locked") && sw.locked === false) layer.locked = false;
  if (own(sw, "threeD")) {
    layer.threeDLayer = sw.threeD;
    if (layer.threeDLayer !== sw.threeD)
      fail("HOST_EXCEPTION", "After Effects did not change the 3D switch.");
  }
  if (own(sw, "shy")) layer.shy = sw.shy;
  if (own(sw, "label")) layer.label = sw.label;
  if (own(sw, "solo")) layer.solo = sw.solo;
  if (own(sw, "motionBlur")) layer.motionBlur = sw.motionBlur;
  if (own(sw, "collapseTransformation")) layer.collapseTransformation = sw.collapseTransformation;
  if (own(sw, "adjustmentLayer")) layer.adjustmentLayer = sw.adjustmentLayer;
  if (own(sw, "quality")) layer.quality = LayerQuality[contract.batch.layerQualities[sw.quality]];
  // Lock last so earlier switches in the same operation succeed before locking.
  if (own(sw, "locked") && sw.locked === true) layer.locked = true;
}
// ---------------------------------------------------------------------------
// Stage 17 item 10 (D30): time remapping, freeze frame and stretch.
// Time Remapping is a single property directly on layers whose source can be
// remapped (AE 26.5: matchName "ADBE Time Remapping", the same object as
// layer.timeRemap); it is not a group, so no child lookup. AE creates two
// default keys when remapping is switched on; requested keys replace them. Keys
// are comp frames with a source time in seconds.
// ---------------------------------------------------------------------------
function timeRemapProperty(layer) {
  var property = null;
  if (!layer || layer.canSetTimeRemapEnabled !== true) return null;
  if (typeof layer.property === "function")
    property = layer.property(contract.batch.timeOps.remapProperty);
  if (!property && layer.timeRemap) property = layer.timeRemap;
  if (!property || property.canVaryOverTime !== true) return null;
  return property;
}
function remapSourceTime(comp, sourceFrame) {
  var seconds = sourceFrame * comp.frameDuration;
  if (!boundedNumber(seconds, 0, contract.batch.timingSeconds))
    fail("INVALID_VALUE", "A Time Remapping source frame must stay within native bounds.");
  return seconds;
}
// A same-plan layer has no native object during preflight. AE remaps only a
// source with duration (a comp layer or timed footage), so of the created kinds
// just a placed comp layer or a placeItem of a comp or moving footage
// qualifies: solids, still images and adjustment layers have a single-frame
// source and refuse natively.
function createdKindHasDuration(kind, timed) {
  return kind === "placeComp" || (kind === "placeItem" && timed === true);
}
// precompose moveAttributes: false needs a layer with a source at all, which
// solids, adjustment layers, images and comps all have.
function createdKindHasSource(kind) {
  return (
    kind === "createSolid" ||
    kind === "createAdjustment" ||
    kind === "createImage" ||
    kind === "placeComp" ||
    kind === "placeItem"
  );
}
function preflightTimeRemap(layer, op, comp, createdKind, timed, hasReplacedSource) {
  var i, available;
  if (hasReplacedSource) available = timed;
  else if (layer) available = !!timeRemapProperty(layer);
  else available = createdKindHasDuration(createdKind, timed);
  if (!available)
    fail(
      "UNSUPPORTED",
      "Time remapping needs a layer whose source has duration (a precomp or timed footage); solids, stills, adjustment, text, shape and null layers cannot be time-remapped."
    );
  if (op.op === "freezeFrame") {
    // op.frame is a source frame (the key sits at the layer's in-point), so it
    // may lie past the target comp's end; only the native bound applies.
    remapSourceTime(comp, op.frame);
    return;
  }
  if (op.keys === null) return;
  for (i = 0; i < op.keys.length; i += 1) {
    frameTime(comp, op.keys[i].frame);
    remapSourceTime(comp, op.keys[i].sourceFrame);
  }
}
function remapInterpolation(name) {
  if (name === "hold") return KeyframeInterpolationType.HOLD;
  return KeyframeInterpolationType.LINEAR;
}
// AE keeps the Time Remapping property hidden while its switch is off, and a
// wrapper resolved from the hidden property refuses setValueAtTime with "the
// property or a parent property is hidden" (real AE 26.5), so every write path
// resolves the property again after switching remapping on.
function liveTimeRemap(layer) {
  var property = timeRemapProperty(layer);
  if (!property) fail("HOST_EXCEPTION", "AE did not expose Time Remapping after switching it on.");
  return property;
}
function enableTimeRemap(layer) {
  if (layer.timeRemapEnabled !== true) layer.timeRemapEnabled = true;
  return liveTimeRemap(layer);
}
// Removing the last Time Remapping key switches remapping off and hides the
// property again (real AE 26.5.4: the next setValueAtTime refused "the property
// or a parent property is hidden"), so the requested keys are written first and
// only then every other key is removed; at least one key always stays.
function keepOnlyRemapKeys(property, times) {
  var index, j, wanted;
  for (index = property.numKeys; index >= 1; index -= 1) {
    wanted = false;
    for (j = 0; j < times.length; j += 1)
      if (Math.abs(property.keyTime(index) - times[j]) <= 0.0000001) wanted = true;
    if (!wanted) property.removeKey(index);
  }
}
function writeRemapKeys(layer, keys, comp) {
  var i,
    time,
    index,
    times = [],
    property = liveTimeRemap(layer);
  for (i = 0; i < keys.length; i += 1) {
    // A freeze frame passes the native in-point as `time` (seconds).
    if (typeof keys[i].time === "number") times[times.length] = keys[i].time;
    else times[times.length] = frameTime(comp, keys[i].frame);
    property.setValueAtTime(times[i], remapSourceTime(comp, keys[i].sourceFrame));
  }
  keepOnlyRemapKeys(property, times);
  if (layer.timeRemapEnabled !== true)
    fail("HOST_EXCEPTION", "AE switched time remapping off while writing its keys.");
  property = liveTimeRemap(layer);
  if (property.numKeys !== keys.length)
    fail("HOST_EXCEPTION", "AE kept other Time Remapping keys than the requested ones.");
  for (i = 0; i < keys.length; i += 1) {
    time = times[i];
    index = property.nearestKeyIndex(time);
    if (Math.abs(property.keyTime(index) - time) > 0.0000001)
      fail("HOST_EXCEPTION", "AE did not keep the requested Time Remapping key time.");
    property.setInterpolationTypeAtKey(
      index,
      remapInterpolation(keys[i].interpolation),
      remapInterpolation(keys[i].interpolation)
    );
    if (Math.abs(property.keyValue(index) - remapSourceTime(comp, keys[i].sourceFrame)) > 0.0000001)
      fail("HOST_EXCEPTION", "AE did not keep the requested Time Remapping key value.");
  }
}
function applyTimeRemap(layer, op, comp) {
  var property;
  if (!timeRemapProperty(layer))
    fail("UNSUPPORTED", "Time remapping is unavailable on this layer.");
  if (op.op === "freezeFrame") {
    // One hold key at the visible in-point shows the frozen source frame for
    // the whole layer.
    enableTimeRemap(layer);
    writeRemapKeys(
      layer,
      [{ time: layer.inPoint, sourceFrame: op.frame, interpolation: "hold" }],
      comp
    );
    property = liveTimeRemap(layer);
    if (property.numKeys !== 1)
      fail("HOST_EXCEPTION", "AE kept more than the frozen Time Remapping key.");
    if (Math.abs(property.keyTime(1) - layer.inPoint) > 0.0000001)
      fail("HOST_EXCEPTION", "AE moved the frozen Time Remapping key off the layer's in-point.");
    return;
  }
  if (op.enabled === false) {
    if (layer.timeRemapEnabled === true) layer.timeRemapEnabled = false;
    return;
  }
  // Without keys AE's own two default keys stay; requested keys replace them.
  enableTimeRemap(layer);
  if (op.keys === null) return;
  writeRemapKeys(layer, op.keys, comp);
}
// Native stretch keeps startTime and rescales in/out around it by the signed
// new / old ratio (real AE 26.5.4; a negative percent also lands one tick before
// the start), so a reversed bar would run before the layer's start. The host
// does not rely on that anchor: it records the bar's earlier edge, sets the stretch and
// then shifts the native start so that edge stays where it was: the bar keeps
// its earlier edge, its length becomes |old length| x |new| / |old| and a
// negative percent reads back reversed (native in > out), like AE's own
// "hold in place: layer in-point".
function stretchedBar(inPoint, outPoint, from, percent) {
  var earlier = Math.min(inPoint, outPoint),
    length = Math.abs(outPoint - inPoint) * Math.abs(percent / from);
  if (percent < 0) return { inPoint: earlier + length, outPoint: earlier };
  return { inPoint: earlier, outPoint: earlier + length };
}
function applyTimeStretch(layer, op, comp) {
  var from = layer.stretch,
    inPoint = layer.inPoint,
    outPoint = layer.outPoint,
    expected,
    shift;
  if (typeof from !== "number") fail("UNSUPPORTED", "Native layer stretch is unavailable.");
  if (!from) fail("UNSUPPORTED", "Native layer stretch is 0, which AE cannot rescale from.");
  // AE derives a remapped layer's duration from its remap keys instead of the
  // source, so the out-point rule below cannot be stated exactly for it.
  if (layer.timeRemapEnabled === true)
    fail(
      "UNSUPPORTED",
      "A time-remapped layer cannot be stretched: AE takes its duration from the remap keys. Reset Time Remapping first."
    );
  expected = stretchedBar(inPoint, outPoint, from, op.percent);
  layer.stretch = op.percent;
  if (Math.abs(layer.stretch - op.percent) > 0.0000001)
    fail(
      "HOST_EXCEPTION",
      "AE did not store the requested time stretch: AE value " + layer.stretch + "."
    );
  shift = Math.min(inPoint, outPoint) - Math.min(layer.inPoint, layer.outPoint);
  if (Math.abs(shift) > 0.0000001) layer.startTime = layer.startTime + shift;
  if (
    Math.abs(layer.inPoint - expected.inPoint) > comp.frameDuration * 0.5 ||
    Math.abs(layer.outPoint - expected.outPoint) > comp.frameDuration * 0.5
  )
    fail(
      "HOST_EXCEPTION",
      "AE put the stretched bar at in " +
        layer.inPoint / comp.frameDuration +
        " / out " +
        layer.outPoint / comp.frameDuration +
        " frames instead of in " +
        expected.inPoint / comp.frameDuration +
        " / out " +
        expected.outPoint / comp.frameDuration +
        " frames."
    );
}
// ---- Stage 17 item 12 (D34): import and assets ----
function validImportFile(value) {
  var parts, i;
  if (
    typeof value !== "string" ||
    value.length > contract.batch.importFile.maxLength ||
    !new RegExp(contract.batch.importFile.pattern, "i").test(value)
  )
    return false;
  parts = value.split(/[\\\/]/);
  for (i = 0; i < parts.length; i += 1) if (parts[i] === ".." || parts[i] === ".") return false;
  return true;
}
function importFileExt(filePath) {
  var dot = filePath.lastIndexOf(".");
  if (dot < 0) return "";
  return filePath.substr(dot + 1).toLowerCase();
}
function importAsEnum(asMode) {
  if (typeof ImportAsType === "undefined") return null;
  if (asMode === "comp") return typeof ImportAsType.COMP !== "undefined" ? ImportAsType.COMP : null;
  if (asMode === "compCroppedLayers")
    return typeof ImportAsType.COMP_CROPPED_LAYERS !== "undefined"
      ? ImportAsType.COMP_CROPPED_LAYERS
      : null;
  return typeof ImportAsType.FOOTAGE !== "undefined" ? ImportAsType.FOOTAGE : null;
}
function preflightImportFile(op) {
  var file = new File(op.file),
    io,
    asEnum;
  if (typeof ImportOptions !== "function" || typeof project().importFile !== "function")
    fail("UNSUPPORTED", "Native file import is unavailable.");
  if (!file.exists || file.length < 0) fail("INVALID_VALUE", "The import file does not exist.");
  if (!(file.length > 0) || file.length > contract.batch.importFile.maxBytes)
    fail("LIMIT_EXCEEDED", "The import file is empty or larger than the import limit.");
  asEnum = importAsEnum(op.as);
  if (asEnum === null)
    fail("UNSUPPORTED", "This After Effects build lacks the requested import mode.");
  io = new ImportOptions(file);
  if (typeof io.canImportAs !== "function" || !io.canImportAs(asEnum))
    fail("UNSUPPORTED", "After Effects cannot import this file as " + op.as + ".");
}
function findOrCreateAssetsFolder(p, taskId, itemIds, folderIds) {
  var i,
    candidate,
    folder = null;
  for (i = 1; i <= p.numItems; i += 1) {
    candidate = p.item(i);
    if (
      candidate instanceof FolderItem &&
      candidate.name === "Motion MCP Assets" &&
      candidate.parentFolder === p.rootFolder &&
      ownedItem(candidate)
    ) {
      folder = candidate;
      break;
    }
  }
  if (!folder) {
    folder = p.items.addFolder("Motion MCP Assets");
    uniqueId(itemIds, folder.id);
    uniqueId(folderIds, folder.id);
    markCreated(folder, taskId);
  }
  return folder;
}
function executeImportFile(
  op,
  opIndex,
  taskId,
  context,
  sourceRefs,
  compRefs,
  itemIds,
  folderIds,
  projectItemRefs,
  importedItems
) {
  var p = project(),
    io = new ImportOptions(new File(op.file)),
    asEnum = importAsEnum(op.as),
    folder,
    item,
    beforeImport = null,
    layersFolderId = null,
    i,
    candidate;
  if (op.folder !== null) folder = resolveBatchFolder(op.folder, projectItemRefs);
  else {
    folder = findOrCreateAssetsFolder(p, taskId, itemIds, folderIds);
    context.originalItems["$" + folder.id] = true;
  }
  io.importAs = asEnum;
  if (op.sequence === true) {
    io.sequence = true;
    io.forceAlphabetical = false;
  }
  // Snapshot the project item ids immediately before the import: only items
  // missing from this snapshot were created by THIS import. The preflight
  // snapshot (context.originalItems) is older and also misses items created
  // earlier in the same plan (createBatchComp, createBatchFolder, earlier
  // imports), which must never be re-marked or moved here.
  beforeImport = {};
  for (i = 1; i <= p.numItems; i += 1) beforeImport["$" + p.item(i).id] = true;
  item = p.importFile(io);
  if (op.as === "footage") {
    if (!(item instanceof FootageItem) || own(beforeImport, "$" + item.id))
      fail("HOST_EXCEPTION", "Native import did not return new footage.");
    sourceRefs[op.ref] = item.id;
  } else {
    if (!(item instanceof CompItem) || own(beforeImport, "$" + item.id))
      fail("HOST_EXCEPTION", "Native import did not return a new composition.");
    compRefs[op.ref] = item.id;
  }
  projectItemRefs["$" + op.ref] = item;
  uniqueId(itemIds, item.id);
  context.originalItems["$" + item.id] = true;
  if (op.sequence === true && op.frameRate !== null && item.mainSource)
    item.mainSource.conformFrameRate = op.frameRate;
  if (folder && (!item.parentFolder || item.parentFolder.id !== folder.id))
    item.parentFolder = folder;
  markCreated(item, taskId);
  if (op.as !== "footage") {
    var newItems = [],
      isTopLevelFolder;
    for (i = 1; i <= p.numItems; i += 1) {
      candidate = p.item(i);
      if (own(beforeImport, "$" + candidate.id)) continue;
      if (own(context.originalItems, "$" + candidate.id)) continue;
      if (folder && candidate.id === folder.id) continue;
      newItems[newItems.length] = candidate;
    }
    for (i = 0; i < newItems.length; i += 1) {
      candidate = newItems[i];
      context.originalItems["$" + candidate.id] = true;
      uniqueId(itemIds, candidate.id);
      if (candidate instanceof FolderItem) {
        uniqueId(folderIds, candidate.id);
        isTopLevelFolder =
          !candidate.parentFolder ||
          candidate.parentFolder.id === p.rootFolder.id ||
          own(beforeImport, "$" + candidate.parentFolder.id);
        if (isTopLevelFolder) {
          if (layersFolderId === null) layersFolderId = candidate.id;
          if (folder && (!candidate.parentFolder || candidate.parentFolder.id !== folder.id))
            candidate.parentFolder = folder;
        }
      }
      markCreated(candidate, taskId);
    }
  }
  importedItems[importedItems.length] = {
    operationIndex: opIndex,
    ref: op.ref,
    itemId: item.id,
    kind: op.as === "footage" ? "footage" : "comp",
    layerCount: op.as === "footage" ? null : item.numLayers,
    layersFolderId: layersFolderId,
    folderId: item.parentFolder ? item.parentFolder.id : p.rootFolder.id
  };
}
function preflightReplaceSource(layer, op, comp, createdKind) {
  var sourceItem;
  if (!layer) {
    if (createdKind !== "createImage" && createdKind !== "placeComp" && createdKind !== "placeItem")
      fail(
        "UNSUPPORTED",
        "replaceSource requires a footage or precomp layer (not text, shape, null, solid, adjustment, camera or light)."
      );
  } else {
    if (
      !(layer instanceof AVLayer) ||
      (typeof TextLayer !== "undefined" && layer instanceof TextLayer) ||
      (typeof ShapeLayer !== "undefined" && layer instanceof ShapeLayer) ||
      (typeof CameraLayer !== "undefined" && layer instanceof CameraLayer) ||
      (typeof LightLayer !== "undefined" && layer instanceof LightLayer) ||
      layer.nullLayer ||
      layer.adjustmentLayer
    )
      fail(
        "UNSUPPORTED",
        "replaceSource requires a footage or precomp layer (not text, shape, null, solid, adjustment, camera or light)."
      );
    if (
      !layer.source ||
      (!(layer.source instanceof CompItem) && !(layer.source instanceof FootageItem)) ||
      (layer.source instanceof FootageItem &&
        typeof SolidSource !== "undefined" &&
        layer.source.mainSource instanceof SolidSource)
    )
      fail("UNSUPPORTED", "replaceSource refuses solid, null and non-footage layers.");
    if (typeof layer.replaceSource !== "function")
      fail("UNSUPPORTED", "Native AVLayer.replaceSource is unavailable.");
  }
  sourceItem = findProjectItemById(op.item.id);
  if (!sourceItem) fail("COMP_NOT_FOUND", "Project item " + op.item.id + " does not exist.");
  if (sourceItem instanceof FolderItem)
    fail("INVALID_VALUE", "replaceSource item must be footage or a composition, not a folder.");
  if (sourceItem instanceof CompItem) {
    if (sourceItem.id === comp.id)
      fail("UNSUPPORTED", "Cannot replace a layer's source with its own composition.");
    if (compContainsComp(sourceItem, comp.id))
      fail(
        "UNSUPPORTED",
        "Cannot replace a layer's source with a composition that contains this composition."
      );
  }
  return sourceItem;
}
function importExtClass(ext) {
  if (listed(contract.batch.importFile.extensions.video, ext)) return "video";
  if (listed(contract.batch.importFile.extensions.audio, ext)) return "audio";
  if (listed(contract.batch.importFile.extensions.image, ext)) return "image";
  if (listed(contract.batch.importFile.extensions.vector, ext)) return "vector";
  return "";
}
// D34 review: a replacement may not change the footage kind: a video item
// refuses an audio-only file and vice versa, a still/sequence refuses a video.
function kindChangeRefused(beforeExt, afterExt) {
  var before = importExtClass(beforeExt),
    after = importExtClass(afterExt);
  if (before === "video" && after === "audio") return true;
  if (before === "audio" && after === "video") return true;
  if (before === "image" && after === "video") return true;
  return false;
}
// File.name is URI-encoded in ExtendScript ("my%20logo.png"); item names are not.
function decodedFileName(file) {
  try {
    return decodeURI(file.name);
  } catch (error) {
    return String(file.name);
  }
}
function preflightReplaceFootage(op, simFootageRefs, simFootageExts, renameGuard, opIndex) {
  var file = new File(op.file),
    item,
    asEnum,
    currentExt = null;
  if (own(op.item, "id")) {
    item = findProjectItem(op.item.id);
    if (!item) fail("COMP_NOT_FOUND", "Project item " + op.item.id + " does not exist.");
    if (!(item instanceof FootageItem))
      fail(
        "UNSUPPORTED",
        "replaceFootage requires a file-based footage item, not a comp or folder."
      );
    if (typeof SolidSource !== "undefined" && item.mainSource instanceof SolidSource)
      fail("UNSUPPORTED", "replaceFootage refuses solid footage items.");
    if (typeof PlaceholderSource !== "undefined" && item.mainSource instanceof PlaceholderSource)
      fail("UNSUPPORTED", "replaceFootage refuses placeholder footage items.");
    if (typeof FileSource !== "undefined" && !(item.mainSource instanceof FileSource))
      fail("UNSUPPORTED", "replaceFootage requires a file-based footage item.");
    if (op.sequence === true) {
      if (typeof item.replaceWithSequence !== "function")
        fail("UNSUPPORTED", "Native FootageItem.replaceWithSequence is unavailable.");
    } else if (typeof item.replace !== "function") {
      fail("UNSUPPORTED", "Native FootageItem.replace is unavailable.");
    }
    if (item.mainSource && item.mainSource.file && typeof item.mainSource.file.name === "string") {
      currentExt = importFileExt(item.mainSource.file.name);
      // Probe 2026-12-27: FootageItem.replace renames an item that still
      // carries its file's name (layers following the item name change too),
      // so expressions quoting the old name break like a renameItem would.
      if (
        String(item.name) === decodedFileName(item.mainSource.file) &&
        decodedFileName(file) !== String(item.name)
      )
        checkRenameItemExpressions(
          renameGuard,
          { item: op.item, name: decodedFileName(file) },
          opIndex,
          item,
          "Replacing this footage item's file"
        );
    }
  } else if (!own(simFootageRefs, "$" + op.item.ref)) {
    fail("UNSUPPORTED", "replaceFootage requires a footage item, not a comp or folder.");
  } else {
    currentExt = own(simFootageExts, "$" + op.item.ref) ? simFootageExts["$" + op.item.ref] : null;
  }
  if (currentExt !== null && kindChangeRefused(currentExt, importFileExt(op.file)))
    fail(
      "INVALID_VALUE",
      "replaceFootage cannot change the footage kind (video, audio or still) of the item."
    );
  if (typeof ImportOptions !== "function")
    fail("UNSUPPORTED", "Native file import is unavailable.");
  if (!file.exists || file.length < 0)
    fail("INVALID_VALUE", "The replacement file does not exist.");
  if (!(file.length > 0) || file.length > contract.batch.importFile.maxBytes)
    fail("LIMIT_EXCEEDED", "The replacement file is empty or larger than the import limit.");
  asEnum = importAsEnum("footage");
  if (asEnum === null || !new ImportOptions(file).canImportAs(asEnum))
    fail("UNSUPPORTED", "After Effects cannot import this replacement file as footage.");
}
function executeReplaceFootage(op, opIndex, projectItemRefs, replacedFootage) {
  var item = resolveBatchProjectItem(op.item, projectItemRefs),
    file = new File(op.file),
    usedIn = [],
    i;
  if (op.sequence === true) item.replaceWithSequence(file, false);
  else item.replace(file);
  // D34 review: report the comps using the item (item.usedIn), bounded, so the
  // caller can tell the user exactly what changed.
  if (item.usedIn) {
    for (i = 0; i < item.usedIn.length && usedIn.length < 100; i += 1)
      if (item.usedIn[i] && integer(item.usedIn[i].id, 1))
        usedIn[usedIn.length] = item.usedIn[i].id;
  }
  replacedFootage[replacedFootage.length] = {
    operationIndex: opIndex,
    itemId: item.id,
    usedIn: usedIn
  };
}
function applyBatch(batch, result) {
  var context,
    comp,
    refs = {},
    compRefs = {},
    folderRefs = {},
    projectItemRefs = {},
    movedIds = {},
    sourceRefs = {},
    itemIds = [],
    folderIds = [],
    ownerActions = [],
    copied = [],
    presets = [],
    recolored = [],
    fitFonts = [],
    createdImages = [],
    importedItems = [],
    copiedLayers = [],
    duplicatedComps = [],
    replacedFootage = [],
    // Stage 17 item 15 (D35): the {operationIndex, createdLayerId, sourceLayerId}
    // report per convertToShapes (the resolved commands travel in the context).
    converted = [],
    likeTargetComp,
    placeTargetComp,
    placeSourceItem,
    likeSourceLayer,
    aboveTargetLayer,
    copyTargetsReport,
    applyDeleted = {},
    compSelKey,
    ownerResult,
    ownerTargets,
    ownerCreatedIds,
    ownerChangedIds,
    opened = false,
    attempted = false,
    i = 0,
    j,
    op,
    layer,
    property,
    time,
    keyIndex,
    interpolation,
    untouched,
    originalTimes,
    caught = null,
    unchangedAtFailure = false,
    revisionAtStart = -1,
    effectTokens = {},
    maskTokens = {},
    animatorTokens = {},
    completed = 0;
  if (batch.compId === null) context = preflightProject(batch);
  else {
    try {
      context = preflightBatch(batch);
    } finally {
      batchRefAliases = {};
    }
  }
  comp = context.comp;
  // Field report 2: rename guard warnings (expressions: "keep" places, or an
  // ended scan budget) ride along on the applied result.
  if (context.renameWarnings)
    for (j = 0; j < context.renameWarnings.length; j += 1)
      result.warnings[result.warnings.length] = context.renameWarnings[j];
  try {
    undoBegin("Motion MCP: " + batch.summary.substr(0, 80));
    opened = true;
    revisionAtStart = project().revision;
    for (i = 0; i < batch.operations.length; i += 1) {
      op = batch.operations[i];
      if (cancelRequested(result.requestId))
        batchFail("CANCELLED", "The plan was cancelled before operation " + i + ".", i);
      attempted = true;
      /* @HOST_TEST_OPERATION_BOUNDARY@ */
      if (op.op === "createComp") {
        projectItemRefs["$" + op.ref] = createBatchComp(op, batch, compRefs, itemIds);
        completed += 1;
        continue;
      }
      if (op.op === "createFolder") {
        projectItemRefs["$" + op.ref] = createBatchFolder(
          op,
          batch,
          folderRefs,
          itemIds,
          projectItemRefs
        );
        completed += 1;
        continue;
      }
      if (op.op === "moveItems") {
        applyBatchMoveItems(op, projectItemRefs);
        completed += 1;
        continue;
      }
      if (op.op === "renameItem") {
        resolveBatchProjectItem(op.item, projectItemRefs).name = op.name;
        completed += 1;
        continue;
      }
      if (op.op === "importFile") {
        executeImportFile(
          op,
          i,
          batch.taskId,
          context,
          sourceRefs,
          compRefs,
          itemIds,
          folderIds,
          projectItemRefs,
          importedItems
        );
        completed += 1;
        continue;
      }
      if (op.op === "duplicateComp") {
        duplicatedComps[duplicatedComps.length] = applyDuplicateComp(
          op,
          i,
          batch.taskId,
          result,
          compRefs,
          itemIds,
          projectItemRefs
        );
        completed += 1;
        continue;
      }
      if (op.op === "copyLayers") {
        placeTargetComp = resolveBatchProjectItem(op.comp, projectItemRefs);
        copiedLayers[copiedLayers.length] = {
          operationIndex: i,
          compId: placeTargetComp.id,
          layers: applyCopyLayers(op, placeTargetComp, batch.taskId, result)
        };
        completed += 1;
        continue;
      }
      if (op.op === "replaceFootage") {
        executeReplaceFootage(op, i, projectItemRefs, replacedFootage);
        completed += 1;
        continue;
      }
      if (op.op === "setCompSettings") {
        applyCompSettings(comp, op);
        completed += 1;
        continue;
      }
      if (op.op === "precompose") {
        if (op.moveAttributes !== false)
          for (j = 0; j < op.layers.length; j += 1)
            applyDeleted[targetIdentity(op.layers[j])] = true;
        precomposeBatchLayers(op, batch, context, result, refs, compRefs, movedIds, itemIds);
        completed += 1;
        continue;
      }
      if (op.op === "copyAnimation" || op.op === "copyEffects") {
        if (op.op === "copyAnimation")
          copyTargetsReport = runCopyAnimation(
            op,
            comp,
            context.targets,
            null,
            applyDeleted,
            context.compSelections,
            null,
            {},
            null,
            true,
            null,
            null,
            null,
            null
          );
        else
          copyTargetsReport = runCopyEffects(
            op,
            comp,
            context.targets,
            null,
            applyDeleted,
            context.compSelections,
            null,
            effectTokens,
            null,
            {},
            { count: 0 },
            context.installed || installedEffects(),
            null,
            true
          );
        for (j = 0; j < copyTargetsReport.length; j += 1)
          uniqueId(result.changedLayerIds, copyTargetsReport[j].layerId);
        copied[copied.length] = {
          operationIndex: i,
          op: op.op,
          targets: copyTargetsReport
        };
        completed += 1;
        continue;
      }
      if (op.op === "recolor") {
        copyTargetsReport = runRecolor(
          op,
          comp,
          context.targets,
          applyDeleted,
          context.compSelections,
          result.changedLayerIds,
          true
        );
        copyTargetsReport.operationIndex = i;
        recolored[recolored.length] = copyTargetsReport;
        completed += 1;
        continue;
      }
      if (op.op === "align" || op.op === "distribute") {
        applyLayout(op, comp, context.targets, result.changedLayerIds);
        completed += 1;
        continue;
      }
      if (op.op === "fitFont") {
        copyTargetsReport = applyFitFont(
          op,
          comp,
          context.targets,
          context.fonts["$op:" + i],
          result.changedLayerIds
        );
        copyTargetsReport.operationIndex = i;
        fitFonts[fitFonts.length] = copyTargetsReport;
        completed += 1;
        continue;
      }
      if (op.op === "ownerAction") {
        ownerTargets = [];
        for (j = 0; j < op.targets.length; j += 1)
          ownerTargets[ownerTargets.length] = context.targets[targetIdentity(op.targets[j])];
        ownerResult = ownerActionHandlers[op.action](comp, ownerTargets, op, batch.taskId);
        ownerCreatedIds = [];
        ownerChangedIds = [];
        if (ownerResult && ownerResult.controlLayer) {
          uniqueId(result.createdLayerIds, ownerResult.controlLayer.id);
          uniqueId(result.changedLayerIds, ownerResult.controlLayer.id);
          uniqueId(ownerCreatedIds, ownerResult.controlLayer.id);
          uniqueId(ownerChangedIds, ownerResult.controlLayer.id);
          markCreated(ownerResult.controlLayer, batch.taskId);
          if (op.ref !== null) {
            refs[op.ref] = ownerResult.controlLayer.id;
            context.targets["$ref:" + op.ref] = ownerResult.controlLayer;
          }
        }
        if (ownerResult && ownerResult.createdLayers)
          for (j = 0; j < ownerResult.createdLayers.length; j += 1) {
            uniqueId(result.createdLayerIds, ownerResult.createdLayers[j].id);
            uniqueId(result.changedLayerIds, ownerResult.createdLayers[j].id);
            uniqueId(ownerCreatedIds, ownerResult.createdLayers[j].id);
            uniqueId(ownerChangedIds, ownerResult.createdLayers[j].id);
            markCreated(ownerResult.createdLayers[j], batch.taskId);
          }
        if (ownerResult && ownerResult.changedLayers)
          for (j = 0; j < ownerResult.changedLayers.length; j += 1) {
            uniqueId(result.changedLayerIds, ownerResult.changedLayers[j].id);
            uniqueId(ownerChangedIds, ownerResult.changedLayers[j].id);
          }
        for (j = 0; j < ownerTargets.length; j += 1) {
          uniqueId(result.changedLayerIds, ownerTargets[j].id);
          uniqueId(ownerChangedIds, ownerTargets[j].id);
        }
        ownerActions[ownerActions.length] = {
          operationIndex: i,
          action: op.action,
          controlLayerId: ownerResult && ownerResult.controlLayer ? ownerResult.controlLayer.id : 0,
          createdLayerIds: ownerCreatedIds,
          changedLayerIds: ownerChangedIds
        };
        completed += 1;
        continue;
      }
      if (op.op === "addMarkers" || op.op === "removeOwnedMarkers") {
        layer = null;
        if (own(op.target, "layer")) {
          layer = context.targets[targetIdentity(op.target.layer)];
          uniqueId(result.changedLayerIds, layer.id);
        }
        applyMarkerOperation(op, layer, comp);
        completed += 1;
        continue;
      }
      if (own(contract.batch.layerTypes, op.op)) {
        if (op.op === "createText")
          layer =
            op.box !== null && op.box !== undefined
              ? comp.layers.addBoxText([op.box.width, op.box.height], op.text)
              : comp.layers.addText(op.text);
        else if (op.op === "createShape") layer = comp.layers.addShape();
        else if (op.op === "createNull") layer = comp.layers.addNull(comp.duration);
        else if (op.op === "createCamera") layer = applyCreateCamera(comp, op);
        else if (op.op === "createLight") layer = applyCreateLight(comp, op);
        else if (op.op === "createImage") {
          likeTargetComp = comp;
          if (!likeTargetComp && op.like !== null && own(op.like, "compId"))
            likeTargetComp = getComp(op.like.compId);
          layer = importBatchImage(
            likeTargetComp,
            op,
            batch.taskId,
            context,
            sourceRefs,
            itemIds,
            folderIds
          );
        } else if (op.op === "createAdjustment")
          layer = comp.layers.addSolid(
            [1, 1, 1],
            op.name,
            comp.width,
            comp.height,
            comp.pixelAspect,
            comp.duration
          );
        else if (op.op === "placeComp") layer = comp.layers.add(context.placedComps["$" + op.ref]);
        else if (op.op === "placeItem") {
          placeTargetComp = comp ? comp : resolveBatchProjectItem(op.comp, projectItemRefs);
          placeSourceItem = comp
            ? context.placedItems["$" + op.ref]
            : resolveBatchProjectItem(op.item, projectItemRefs);
          if (
            !comp &&
            op.startFrame * placeTargetComp.frameDuration >= placeTargetComp.duration - 0.0000001
          )
            fail("INVALID_VALUE", "placeItem startFrame must be inside the comp duration.");
          if (
            !comp &&
            placeSourceItem instanceof FootageItem &&
            !placeSourceItem.hasVideo &&
            placeSourceItem.hasAudio &&
            op.position !== null
          )
            fail("INVALID_VALUE", "Audio-only items do not have a visual position.");
          layer = placeTargetComp.layers.add(placeSourceItem);
        } else
          layer = comp.layers.addSolid(
            op.fill,
            op.name,
            op.size[0],
            op.size[1],
            comp.pixelAspect,
            comp.duration
          );
        uniqueId(result.createdLayerIds, layer.id);
        uniqueId(result.changedLayerIds, layer.id);
        refs[op.ref] = layer.id;
        if (comp) context.targets["$ref:" + op.ref] = layer;
        if (op.op === "createNull" || op.op === "createSolid" || op.op === "createAdjustment")
          recordBatchSource(layer, op, batch.taskId, context, sourceRefs, itemIds, folderIds);
        markCreated(layer, batch.taskId);
        if (op.op === "placeComp") {
          if (op.name !== null) layer.name = op.name;
          layer
            .property("ADBE Transform Group")
            .property("ADBE Position")
            .setValue(op.position !== null ? op.position : [comp.width / 2, comp.height / 2]);
          layer.startTime = op.startFrame * comp.frameDuration;
          if (op.above !== null) {
            aboveTargetLayer = context.targets[targetIdentity(op.above)];
            if (!aboveTargetLayer) fail("LAYER_NOT_FOUND", "The above layer is missing.");
            layer.moveBefore(aboveTargetLayer);
          }
        } else if (op.op === "placeItem") {
          if (op.name !== null) layer.name = op.name;
          if (placeSourceItem instanceof CompItem || placeSourceItem.hasVideo) {
            layer
              .property("ADBE Transform Group")
              .property("ADBE Position")
              .setValue(
                op.position !== null
                  ? op.position
                  : [placeTargetComp.width / 2, placeTargetComp.height / 2]
              );
          }
          layer.startTime = op.startFrame * placeTargetComp.frameDuration;
          if (op.above !== null) {
            aboveTargetLayer = context.targets[targetIdentity(op.above)];
            if (!aboveTargetLayer) fail("LAYER_NOT_FOUND", "The above layer is missing.");
            layer.moveBefore(aboveTargetLayer);
          }
        } else if (op.op === "createImage" && op.like !== null) {
          // Preflight resolves {id}/{compId, id} sources without caching them in targets.
          if (own(op.like, "ref")) likeSourceLayer = context.targets[targetIdentity(op.like)];
          else likeSourceLayer = project().layerByID(op.like.id);
          if (!likeSourceLayer) fail("LAYER_NOT_FOUND", "The like layer is missing.");
          createdImages[createdImages.length] = configureBatchImageLike(
            layer,
            likeSourceLayer,
            op,
            i
          );
        } else if (op.op === "createCamera" || op.op === "createLight") {
          // applyCreateCamera/applyCreateLight set the name and transform.
        } else configureBatchLayer(layer, op, context.fonts["$" + op.ref]);
      } else {
        layer = context.targets["$ref:" + op.layer.ref];
        if (own(op.layer, "id")) layer = context.targets["$id:" + op.layer.id];
        if (op.op === "duplicate") {
          duplicateBatchLayer(layer, op, batch, context, result, refs);
          completed += 1;
          continue;
        }
        if (op.op === "replaceSource") {
          layer.replaceSource(context.replaceSourceItems["$" + i], false);
          uniqueId(result.changedLayerIds, layer.id);
          completed += 1;
          continue;
        }
        uniqueId(result.changedLayerIds, layer.id);
        if (op.op === "setParent") applySetParent(layer, op, context, result);
        else if (op.op === "centerAnchor") applyCenterAnchor(layer, op, comp);
        else if (op.op === "delete") {
          applyDeleted[targetIdentity(op.layer)] = true;
          layer.remove();
        } else if (op.op === "setTiming") editBatchTiming(layer, op.timing, comp);
        else if (op.op === "offsetKeys" || op.op === "scaleKeyTiming")
          retimeLayerKeys(layer, op, comp);
        else if (op.op === "setTimeRemap" || op.op === "freezeFrame")
          applyTimeRemap(layer, op, comp);
        else if (op.op === "setTimeStretch") applyTimeStretch(layer, op, comp);
        else if (op.op === "rename") layer.name = op.name;
        else if (op.op === "setBlendMode")
          layer.blendingMode = BlendingMode[contract.batch.blendModes[op.mode]];
        else if (op.op === "setLayerEnabled") layer.enabled = op.enabled;
        else if (op.op === "setGuideLayer") layer.guideLayer = op.guide;
        else if (op.op === "setLayerSwitches") applyLayerSwitches(layer, op);
        else if (op.op === "setLayerStyle") applyLayerStyle(comp, layer, op);
        else if (op.op === "convertToShapes")
          applyConvertToShapes(comp, layer, op, i, batch, context, result, refs, converted);
        else if (op.op === "setTrackMatte") {
          if (op.matte === null) layer.removeTrackMatte();
          else {
            // AE 26.5 turns the matte layer's video off when linking it.
            property = context.targets[targetIdentity(op.matte)];
            uniqueId(result.changedLayerIds, property.id);
            layer.setTrackMatte(property, TrackMatteType[contract.batch.matteTypes[op.type]]);
          }
        } else if (op.op === "setExpression") {
          property = null;
          if (op.effect !== null) property = effectTokensFor(effectTokens, op, layer);
          applySetExpression(op, layer, property, comp);
        } else if (listed(contract.batch.effectOperations, op.op)) {
          property = applyEffect(
            op,
            layer,
            effectTokensFor(effectTokens, op, layer),
            comp,
            context
          );
          if (op.op === "applyPreset") {
            property.operationIndex = i;
            presets[presets.length] = property;
          }
        } else if (listed(contract.batch.maskOperations, op.op))
          applyMask(op, layer, maskTokensFor(maskTokens, op, layer), comp);
        else if (listed(contract.batch.textAnimatorOperations, op.op))
          applyTextAnimator(op, layer, animatorTokensFor(animatorTokens, op, layer), comp);
        else if (
          op.op === "setFill" ||
          op.op === "addFill" ||
          op.op === "setStroke" ||
          op.op === "addStroke"
        )
          editBatchPaint(layer, op, comp);
        else if (op.op === "setRoundness") editBatchRoundness(layer, op);
        else if (op.op === "setShapeGeometry") editBatchShapeGeometry(layer, op, comp);
        else if (op.op === "setShapeExpression") applyShapeExpression(op, layer, comp);
        else if (
          op.op === "setGradient" ||
          op.op === "addGradientFill" ||
          op.op === "addGradientStroke"
        )
          editBatchGradient(layer, op, comp);
        else if (op.op === "setTrimPaths" || op.op === "addTrimPaths")
          editBatchTrim(layer, op, comp);
        else if (listed(contract.batch.shapeModifierOperations, op.op))
          editBatchShapeModifier(layer, op, comp);
        else if (op.op === "setOrder") {
          if (layer.index > op.index) layer.moveBefore(comp.layer(op.index));
          else if (layer.index < op.index) layer.moveAfter(comp.layer(op.index));
        } else if (op.op === "setText" || op.op === "setTextStyle")
          editBatchText(layer, op, context.fonts["$op:" + i]);
        else if (op.op === "setSeparateDimensions") applySetSeparateDimensions(layer, op);
        else if (op.op === "setAutoOrient") applySetAutoOrient(layer, op);
        else if (op.op === "setTextKeys") applyTextKeys(layer, op, comp);
        else if (op.op === "setTextRangeStyle") applyTextRangeStyle(layer, op);
        else {
          property = targetProperty(layer, op.path, op.op !== "setProperty");
          if (op.op === "setKeyframes" || op.op === "removeKeyframes" || op.op === "setKeyEase")
            untouched = captureUntouchedKeys(property, op, comp);
          if (op.op === "setProperty") property.setValue(op.value);
          else if (op.op === "setKeyframes") {
            // D27: replace removes every existing key before the new keys land.
            if (op.replace === true)
              for (j = property.numKeys; j >= 1; j -= 1) property.removeKey(j);
            originalTimes = [];
            for (j = 1; j <= property.numKeys; j += 1)
              originalTimes[originalTimes.length] = property.keyTime(j);
            // AE can reset earlier Scale speeds when a later key value is
            // inserted. Establish the entire operation's values before easing.
            for (j = 0; j < op.keys.length; j += 1)
              property.setValueAtTime(frameTime(comp, op.keys[j].frame), op.keys[j].value);
            for (j = 0; j < op.keys.length; j += 1) {
              time = frameTime(comp, op.keys[j].frame);
              keyIndex = property.nearestKeyIndex(time);
              applyKeyEaseAtKey(property, keyIndex, op.keys[j]);
              // Deterministic straight spatial segments for new keys, independent
              // of owner preferences. Existing keys retain their spatial
              // controls; an explicit spatial field overrides them (D27).
              if (spatialValue(property)) {
                if (own(op.keys[j], "spatial")) applyKeySpatial(property, keyIndex, op.keys[j]);
                else if (timeIndex(originalTimes, time) < 0) linearSpatialKey(property, keyIndex);
              }
            }
          } else if (op.op === "removeKeyframes")
            for (j = op.frames.length - 1; j >= 0; j -= 1) {
              time = frameTime(comp, op.frames[j]);
              keyIndex = property.nearestKeyIndex(time);
              if (Math.abs(property.keyTime(keyIndex) - time) >= 0.0000001)
                fail("INVALID_VALUE", "The removal key changed after preflight.");
              property.removeKey(keyIndex);
            }
          else if (op.op === "setKeyEase") {
            // D27: re-ease the targeted keys in place; values and times stay.
            for (j = 1; j <= property.numKeys; j += 1) {
              time = property.keyTime(j);
              if (keyWritten(op, comp, time)) applyKeyEaseAtKey(property, j, op.ease);
            }
          }
          if (op.op === "setKeyframes" || op.op === "removeKeyframes" || op.op === "setKeyEase")
            restoreUntouchedKeys(property, untouched);
        }
      }
      completed += 1;
    }
  } catch (error) {
    caught = error;
    // An operation that refused before its first native write (an owner
    // action's own checks) left the project revision as it was: report a
    // clean error instead of a partial result with nothing changed.
    try {
      unchangedAtFailure =
        completed === 0 &&
        result.createdLayerIds.length === 0 &&
        result.changedLayerIds.length === 0 &&
        itemIds.length === 0 &&
        project().revision === revisionAtStart;
    } catch (revisionReadError) {
      unchangedAtFailure = false;
    }
  } finally {
    if (opened) {
      try {
        // Native key/property writes can select an existing target too. Restore
        // after every attempted batch, not just creation/deletion/reordering.
        if (attempted && comp) restoreBatchSelection(comp, context.selections);
        if (attempted && context.compSelections) {
          for (compSelKey in context.compSelections)
            if (
              own(context.compSelections, compSelKey) &&
              (!comp || context.compSelections[compSelKey].comp.id !== comp.id)
            )
              restoreBatchSelection(
                context.compSelections[compSelKey].comp,
                context.compSelections[compSelKey].ids
              );
        }
      } catch (selectionError) {
        if (!caught) caught = selectionError;
      } finally {
        batchRefAliases = {};
        try {
          undoEnd();
        } catch (undoError) {
          if (!caught) caught = undoError;
        }
      }
    }
  }
  if (attempted && !unchangedAtFailure) mutationSerial += 1;
  result.data = {
    compId: comp ? comp.id : null,
    completedOperations: completed,
    createdRefs: refs,
    createdSourceRefs: sourceRefs,
    createdItemIds: itemIds,
    createdFolderIds: folderIds,
    createdCompRefs: compRefs,
    createdFolderRefs: folderRefs,
    movedLayerIds: movedIds,
    ownerActions: ownerActions
  };
  if (copied.length > 0) result.data.copied = copied;
  if (presets.length > 0) result.data.presets = presets;
  if (recolored.length > 0) result.data.recolored = recolored;
  if (fitFonts.length > 0) result.data.fitFonts = fitFonts;
  if (createdImages.length > 0) result.data.createdImages = createdImages;
  if (importedItems.length > 0) result.data.importedItems = importedItems;
  if (copiedLayers.length > 0) result.data.copiedLayers = copiedLayers;
  if (duplicatedComps.length > 0) result.data.duplicatedComps = duplicatedComps;
  if (replacedFootage.length > 0) result.data.replacedFootage = replacedFootage;
  if (converted.length > 0) result.data.converted = converted;
  try {
    if (comp) result.revision = stateRevision(comp);
    else result.revision = projectRevision();
  } catch (revisionError) {
    if (!caught) caught = revisionError;
  }
  if (caught) {
    caught.operationIndex = Math.min(i, batch.operations.length - 1);
    caught.partialChanges = attempted && !unchangedAtFailure;
    throw caught;
  }
  return result.data;
}
