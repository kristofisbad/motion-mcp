import { BATCH_CONTRACT, SHAPE_MODIFIER_TYPES } from "@motion-mcp/contracts";
// D29: the shape modifier table the stub builds its nodes from.
function shapeModifierStub() {
  const types = BATCH_CONTRACT.shapeModifiers.types;
  return Object.fromEntries(
    SHAPE_MODIFIER_TYPES.map((type) => [types[type].matchName, { params: types[type].params }])
  );
}

// Native enums keyed like AE's (Stage 9b-4); numeric values are arbitrary.
const nativeEnum = (keys: string[]) =>
  JSON.stringify(Object.fromEntries(keys.map((key, index) => [key, 5000 + index])));
// D28: default values for the seven animator properties, keyed by the contract
// matchName so the stub cannot drift from what the host resolves.
function animatorStubDefaults() {
  const props = BATCH_CONTRACT.textAnimators.props;
  const defaults: Record<string, unknown> = {
    opacity: 100,
    position: [0, 0, 0],
    scale: [100, 100, 100],
    rotation: 0,
    blur: [0, 0],
    // AE colour values read back [r, g, b, a].
    fillColor: [1, 1, 1, 1],
    tracking: 0
  };
  const entries = Object.entries(props).map(([key, matchName]) => {
    if (!(key in defaults)) throw new Error("Missing stub default for animator property " + key);
    return [matchName, defaults[key]];
  });
  return Object.fromEntries(entries);
}

// Native-API boundary stub for ES3 host unit tests, not the Stage 2 fake-AE engine.
export const nativeStub = `
var stubModifierSpecs = ${JSON.stringify(shapeModifierStub())};
var stubModifierNames = [
  ${SHAPE_MODIFIER_TYPES.map((type) => JSON.stringify(BATCH_CONTRACT.shapeModifiers.types[type].matchName)).join(",\n  ")}
];
var BlendingMode = ${nativeEnum(Object.values(BATCH_CONTRACT.blendModes))};
var TrackMatteType = ${nativeEnum([...Object.values(BATCH_CONTRACT.matteTypes), "NO_TRACK_MATTE"])};
var LayerQuality = ${nativeEnum(Object.values(BATCH_CONTRACT.layerQualities))};
var MaskMode = { NONE: 6812, ADD: 6813, SUBTRACT: 6814, INTERSECT: 6815, LIGHTEN: 6816, DARKEN: 6817, DIFFERENCE: 6818 };
var ParagraphJustification = { LEFT_JUSTIFY: 1, CENTER_JUSTIFY: 2, RIGHT_JUSTIFY: 3, FULL_JUSTIFY_LASTLINE_LEFT: 4 };
// AE 24.0+: the one writable caps state; TextDocument allCaps/smallCaps are read-only.
var FontCapsOption = { FONT_NORMAL_CAPS: 8001, FONT_SMALL_CAPS: 8002, FONT_ALL_CAPS: 8003, FONT_ALL_SMALL_CAPS: 8004 };
var events = [], groupDepth = 0, nextLayerId = 100, failAt = "", menuLookups = [];
// Test hook (like failAt): when true, inPoint writes are silently dropped so a
// host timing readback can be exercised.
var timingWriteRefused = false;
function CompItem() {}
function TextLayer() {}
function ShapeLayer() {}
function Shape() { this.vertices = []; this.inTangents = []; this.outTangents = []; this.closed = false; }
function AVLayer() {}
function FootageItem() {}
function FolderItem() {}
var renders = [];
// Keep a File the test context already provides (read-only suite fixtures).
// stubFiles[path] = {length, width, height, importable} models files on disk;
// stubFolders[path] a folder. Like AE, File and Folder both report either as
// existing, and a File for a folder has length -1.
var stubFiles = {}, stubFolders = {};
var File = typeof File === "function" ? File : function (path) { var known = stubFiles[path]; this.fsName = path; this.name = encodeURI(String(path).split("\\\\").pop()); this.exists = !!known || !!stubFolders[path]; this.length = known ? known.length : -1; this.remove = function () { return true; }; };
function Folder(path) { this.fsName = path; this.exists = !!stubFolders[path] || !!stubFiles[path]; this.create = function () { return true; }; }
Folder.temp = new Folder("/stub/temp");
var ImportAsType = { FOOTAGE: "footage", COMP: "comp", COMP_CROPPED_LAYERS: "compCroppedLayers" };
function ImportOptions(file) {
  this.file = file;
  this.importAs = ImportAsType.FOOTAGE;
  this.sequence = false;
  this.forceAlphabetical = false;
  this.canImportAs = function (asType) {
    var known = stubFiles[file.fsName];
    if (!known || known.importable === false) return false;
    if (asType === ImportAsType.COMP || asType === ImportAsType.COMP_CROPPED_LAYERS)
      return known.canImportAsComp !== false;
    return true;
  };
}
function SolidSource() {}
// Vector footage extensions the host's sourceItemIsVector accepts (D32); AE
// keeps Collapse Transformation settable on these files.
var stubVectorExtensions = ${JSON.stringify(BATCH_CONTRACT.convertToShapes.vectorExtensions)};
function stubVectorSource(source) {
  var path = source && source.file && source.file.fsName ? source.file.fsName : source && source.name, dot, ext, k;
  if (!path) return false;
  dot = path.lastIndexOf(".");
  if (dot < 0) return false;
  ext = path.substr(dot + 1).toLowerCase();
  for (k = 0; k < stubVectorExtensions.length; k += 1)
    if (stubVectorExtensions[k] === ext) return true;
  return false;
}
function FileSource() {}
function PlaceholderSource() {}
function CameraLayer() {}
function LightLayer() {}
var KeyframeInterpolationType = { LINEAR: "linear", HOLD: "hold", BEZIER: "bezier" };
// Stage 17 item 4 (D27): auto-orientation enum, keyed like AE's AutoOrientType
// (native numbers probed on AE 26.5: NO_AUTO_ORIENT 4212, ALONG_PATH 4213; the
// towardCamera value is arbitrary here, like the other stub enum numbers).
var AutoOrientType = { NO_AUTO_ORIENT: 4212, ALONG_PATH: 4213, CAMERA_OR_POINT_OF_INTEREST: 4214 };
var PropertyType = { PROPERTY: "property", INDEXED_GROUP: "indexed", NAMED_GROUP: "named" };
var PropertyValueType = { OneD: "1d", TwoD: "2d", TwoD_SPATIAL: "2ds", ThreeD: "3d", ThreeD_SPATIAL: "3ds", COLOR: "color", SHAPE: "shape", TEXT_DOCUMENT: "text", CUSTOM_VALUE: "custom", NO_VALUE: "none", LAYER_INDEX: "layer", MASK_INDEX: "mask" };
// MarkerValue as AE exposes it: copyable parameters, seconds duration, label colour.
function MarkerValue(comment) { var parameters = {}; this.comment = comment; this.duration = 0; this.label = 0; this.setParameters = function (value) { parameters = JSON.parse(JSON.stringify(value)); }; this.getParameters = function () { return JSON.parse(JSON.stringify(parameters)); }; }
function KeyframeEase(speed, influence) {
  // AE 26.5 accepts influence 0.1-100 only (probe 2026-12-27). Test setups
  // that need an illegal state use plain {speed, influence} literals instead.
  if (!(influence >= 0.1 && influence <= 100)) throw { description: "Value out of range" };
  this.speed = speed;
  this.influence = influence;
}
var comp = new CompItem();
comp.id = 12; comp.name = "Test comp"; comp.width = 3840; comp.height = 2160;
comp.frameRate = 30; comp.frameDuration = 1 / 30; comp.duration = 2; comp.time = 0; comp.pixelAspect = 1; comp.usedIn = [];
comp.displayStartTime = 0;
comp.bgColor = [0.1, 0.2, 0.3]; comp.saveFrameToPng = function (time, file) { renders.push({ time: time, path: file.fsName }); };
comp.markerProperty = null;
// Stage 17 item 3 (D24): comp settings with write tracking like AE's CompItem.
(function () {
  var widthVal = comp.width, heightVal = comp.height, parVal = comp.pixelAspect,
    fpsVal = comp.frameRate, frameDurationVal = comp.frameDuration, durationVal = comp.duration,
    bgVal = comp.bgColor, waStartVal = 0, waDurationVal = 2, mbVal = false, shutterAngleVal = 180, shutterPhaseVal = 0;
  function track(obj, name, get, set, label) {
    Object.defineProperty(obj, name, { get: get, set: function (value) { if (groupDepth > 0) write(label); set(value); } });
  }
  track(comp, "width", function () { return widthVal; }, function (v) { widthVal = v; }, "comp:width");
  track(comp, "height", function () { return heightVal; }, function (v) { heightVal = v; }, "comp:height");
  track(comp, "pixelAspect", function () { return parVal; }, function (v) { parVal = v; }, "comp:pixelAspect");
  track(comp, "frameRate", function () { return fpsVal; }, function (v) {
    // AE reads fractional frame rates back rounded (measured AE 26.5: 29.97
    // comes back 29.9700012207031); the stub models the rounding with
    // Math.fround, so the host's readback check needs the createBatchComp
    // tolerance, not an exact compare.
    fpsVal = Math.fround(v); frameDurationVal = 1 / fpsVal;
  }, "comp:frameRate");
  // Derived in AE, but tests poke it directly to simulate a comp.
  Object.defineProperty(comp, "frameDuration", { get: function () { return frameDurationVal; }, set: function (v) { frameDurationVal = v; } });
  track(comp, "duration", function () { return durationVal; }, function (v) { durationVal = v; }, "comp:duration");
  track(comp, "bgColor", function () { return bgVal; }, function (v) { bgVal = v; }, "comp:bgColor");
  track(comp, "workAreaStart", function () { return waStartVal; }, function (v) { waStartVal = v; }, "comp:workAreaStart");
  track(comp, "workAreaDuration", function () { return waDurationVal; }, function (v) { waDurationVal = v; }, "comp:workAreaDuration");
  track(comp, "motionBlur", function () { return mbVal; }, function (v) { mbVal = !!v; }, "comp:motionBlur");
  track(comp, "shutterAngle", function () { return shutterAngleVal; }, function (v) { shutterAngleVal = v; }, "comp:shutterAngle");
  track(comp, "shutterPhase", function () { return shutterPhaseVal; }, function (v) { shutterPhaseVal = v; }, "comp:shutterPhase");
})();
var nativeItems = [comp], nextItemId = 1000, solidFolder = null;
var rootFolder = new FolderItem(); rootFolder.id = 1; rootFolder.comment = 'Owner root';
comp.parentFolder = rootFolder;
var app = { version: "27.0-stub", project: { revision: 1, numItems: 1, rootFolder: rootFolder, dirty: false, file: null, activeItem: comp, renderQueue: { numItems: 0 }, item: function (i) { return nativeItems[i-1]; }, itemByID: function (id) { for (var i = 0; i < nativeItems.length; i++) if (nativeItems[i].id === id) return nativeItems[i]; return null; }, layerByID: function (id) { var every = allLayers.concat(otherLayers); for (var i = 0; i < every.length; i++) if (every[i].id === id) return every[i]; return null; } },
  fonts: { allFonts: [[{ postScriptName: "ArialMT", isSubstitute: false }]] },
  effects: [{ matchName: "ADBE Gaussian Blur 2", displayName: "Gaussian Blur", category: "Blur & Sharpen" }, { matchName: "ADBE Ramp", displayName: "Gradient Ramp", category: "Generate" }, { matchName: "ADBE Displacement Map", displayName: "Displacement Map", category: "Distort" }],
  beginUndoGroup: function () { if (failAt === "begin") throw { description: "Begin failed" }; events.push("begin"); groupDepth++; },
  endUndoGroup: function () { events.push("end"); groupDepth--; if (failAt === "end") throw { description: "End failed" }; }
};
// Non-solid file footage (importFile's shape) for replaceSource fixtures.
function nativeFootage(name, fileName, isStill) {
  var item = new FootageItem();
  item.id = nextItemId++;
  item.name = name;
  item.width = 100;
  item.height = 100;
  item.hasVideo = true;
  item.hasAudio = false;
  item.frameRate = 30;
  item.frameDuration = 1 / 30;
  item.duration = isStill ? 0 : 2;
  item.comment = "";
  item.usedIn = [];
  item.footageMissing = false;
  item.parentFolder = rootFolder;
  item.file = new File(fileName);
  var src = new FileSource();
  src.file = item.file;
  src.isStill = !!isStill;
  item.mainSource = src;
  nativeItems.push(item);
  app.project.numItems = nativeItems.length;
  return item;
}
function nativeSource(name, size, fill, pixelAspect) {
  if (!solidFolder) {
    solidFolder = new FolderItem(); solidFolder.id = nextItemId++; solidFolder.name = 'Solids'; solidFolder.parentFolder = rootFolder;
    var folderComment = 'Native folder comment';
    Object.defineProperty(solidFolder, 'comment', {get: function() {return folderComment;}, set: function(value) {write('folder:comment'); folderComment = value;}});
    nativeItems.push(solidFolder);
  }
  var source = new FootageItem(); source.id = nextItemId++; source.name = name;
  source.width = size[0]; source.height = size[1]; source.pixelAspect = pixelAspect;
  source.duration = 0; source.parentFolder = solidFolder; source.mainSource = new SolidSource(); source.mainSource.color = fill;
  var comment = 'Native source comment';
  Object.defineProperty(source, 'comment', {get: function() {return comment;}, set: function(value) {write('source:comment'); comment = value;}});
  nativeItems.push(source); app.project.numItems = nativeItems.length; return source;
}
function write(label) {
  if (groupDepth !== 1) throw { description: "Mutation outside one group" };
  events.push(label); app.project.revision++; app.project.dirty = true;
  if (failAt === label) throw { description: "Forced " + label, toString: function () { throw new Error("Unsafe coercion"); } };
}
function nativeProperty(initial, label) {
  // D27: native spatial values are always 3-element arrays, also on 2D layers
  // (AE 26.5 reads [x, y, 0] back from a 2-element write); pad plan writes.
  function padSpatial(value) {
    if (!p.isSpatial || !Array.isArray(value)) return value;
    var out = value.slice(0);
    while (out.length < 3) out.push(0);
    return out;
  }
  var storedExpression = "";
  var p = { value: initial, keys: [], canVaryOverTime: true, expressionEnabled: false, isSpatial: false,
    // Hold-only properties (keyed checkbox controls, camera Depth of Field):
    // AE 26.5 allows HOLD interpolation only and refuses every ease write.
    holdOnly: false,
    propertyType: PropertyType.PROPERTY, matchName: "Stub " + label, name: label, canSetExpression: true, expressionError: "",
    get expression() { return storedExpression; },
    // A text with BOOM stands for one AE's engine rejects.
    set expression(text) { storedExpression = text; p.expressionEnabled = text !== ""; p.expressionError = text.indexOf("BOOM") >= 0 ? "Error: BOOM" : ""; },
    propertyValueType: label === "text" ? PropertyValueType.TEXT_DOCUMENT : label === "path" ? PropertyValueType.SHAPE : /^(fill|stroke)$/.test(label) ? PropertyValueType.COLOR : Array.isArray(initial) ? PropertyValueType.ThreeD : PropertyValueType.OneD,
    keySelected: function(i) { return !!p.keys[i-1].selected; }, setSelectedAtKey: function(i, value) { write(label + ":selected"); p.keys[i-1].selected = value; },
    keyLabel: function(i) { return p.keys[i-1].label || 0; }, setLabelAtKey: function(i, value) { write(label + ":label"); p.keys[i-1].label = value; },
    setRovingAtKey: function(i, value) { write(label + ":roving"); p.keys[i-1].roving = value; },
    setValue: function (value) { write(label + ":value"); if (p.keys.length) throw { description: "Static write over keys" }; p.value = padSpatial(value); },
    setValueAtKey: function (i, value) { write(label + ":key"); p.keys[i-1].value = padSpatial(value); },
    setValueAtTime: function (time, value) { write(label + ":key"); value = padSpatial(value); var index = p.keys.findIndex(function (key) { return Math.abs(key.time - time) < 0.0000001; }); if (index >= 0) p.keys[index].value = value; else p.keys.push({time: time, value: value}); p.keys.sort(function(a,b) {return a.time-b.time}); },
    nearestKeyIndex: function (time) { var best = 0; for (var i = 1; i < p.keys.length; i++) if (Math.abs(p.keys[i].time-time) < Math.abs(p.keys[best].time-time)) best = i; return best+1; },
    keyTime: function (i) { return p.keys[i-1].time; }, keyValue: function (i) { return p.keys[i-1].value; },
    valueAtTime: function (time) { var value = p.value; p.keys.forEach(function (key) { if (key.time <= time + 0.0000001) value = key.value; }); return value; },
    keyInInterpolationType: function(i) { return p.keys[i-1].incoming || 'linear'; }, keyOutInterpolationType: function(i) { return p.keys[i-1].outgoing || 'linear'; },
    isInterpolationTypeValid: function(type) { return !p.holdOnly || type === KeyframeInterpolationType.HOLD; },
    keyInTemporalEase: function(i) { return p.keys[i-1].incomingEase || Array.from({length: label === 'scale' ? 3 : 1}, function() {return new KeyframeEase(0,33);}); },
    keyOutTemporalEase: function(i) { return p.keys[i-1].outgoingEase || Array.from({length: label === 'scale' ? 3 : 1}, function() {return new KeyframeEase(0,33);}); },
    keyTemporalAutoBezier: function(i) { return !!p.keys[i-1].autoBezier; }, keyTemporalContinuous: function(i) { return !!p.keys[i-1].continuous; },
    keySpatialAutoBezier: function(i) { return !!p.keys[i-1].spatialAuto; }, keySpatialContinuous: function(i) { return !!p.keys[i-1].spatialContinuous; },
    keyInSpatialTangent: function(i) { return p.keys[i-1].spatialIncoming || [0,0,0]; }, keyOutSpatialTangent: function(i) { return p.keys[i-1].spatialOutgoing || [0,0,0]; },
    setSpatialAutoBezierAtKey: function(i, value) {write(label + ':spatialAuto'); p.keys[i-1].spatialAuto = value;},
    setSpatialContinuousAtKey: function(i, value) {write(label + ':spatialContinuous'); p.keys[i-1].spatialContinuous = value;},
    setSpatialTangentsAtKey: function(i, incoming, outgoing) {write(label + ':spatialTangents'); if (!incoming || incoming.length !== 3 || !outgoing || outgoing.length !== 3) throw {description: "Value array does not have 3 elements."}; p.keys[i-1].spatialIncoming = incoming.slice(); p.keys[i-1].spatialOutgoing = outgoing.slice();},
    setInterpolationTypeAtKey: function(i, incoming, outgoing) {
      write(label + ":interpolation");
      if (!p.isInterpolationTypeValid(incoming) || !p.isInterpolationTypeValid(outgoing))
        throw { description: "Interpolation type is not valid for this property" };
      p.keys[i-1].incoming = incoming;
      p.keys[i-1].outgoing = outgoing;
    },
    setTemporalEaseAtKey: function(i, incoming, outgoing) {
      write(label + ":ease");
      // AE 26.5 (probe 2026-12-27): hold-only properties refuse every ease write.
      if (p.holdOnly)
        throw { description: "BEZIER interpolation required for ease, but not permitted for this property" };
      var dimensions = label === "scale" ? 3 : 1;
      if (incoming.length !== dimensions || outgoing.length !== dimensions)
        throw { description: "Wrong temporal ease dimensions" };
      p.keys[i-1].incomingEase = incoming;
      p.keys[i-1].outgoingEase = outgoing;
      // AE 26.5 (probe 2026-12-27): writing an ease turns linear/hold sides
      // Bezier, so hosts write the interpolation types back after the ease.
      if (p.keys[i-1].incoming !== 'bezier') p.keys[i-1].incoming = 'bezier';
      if (p.keys[i-1].outgoing !== 'bezier') p.keys[i-1].outgoing = 'bezier';
    },
    setTemporalAutoBezierAtKey: function(i, enabled) { write(label + ":autoBezier"); p.keys[i-1].autoBezier = enabled; },
    setTemporalContinuousAtKey: function(i, enabled) { write(label + ":continuous"); p.keys[i-1].continuous = enabled; },
    removeKey: function(i) { write(label + ":remove"); p.keys.splice(i-1,1); }, keyRoving: function (i) { return !!p.keys[i-1].roving; }
  };
  p.fixtureClone = function() {
    var copy = nativeProperty(JSON.parse(JSON.stringify(p.value)), label);
    Object.keys(p).forEach(function(key) {if(typeof p[key] !== 'function' && key !== 'value')copy[key]=JSON.parse(JSON.stringify(p[key]));});
    if (label === 'text') { Object.defineProperty(copy.value, 'fontObject', {get:function(){return {postScriptName:copy.value.font};},set:function(font){copy.value.font=font.postScriptName;}}); wireTextBreaks(copy.value); }
    return copy;
  };
  Object.defineProperty(p, "numKeys", { get: function () { return p.keys.length; } }); return p;
}
var verifiedVectors = ["ADBE Vector Group", "ADBE Vector Shape - Rect", "ADBE Vector Shape - Ellipse", "ADBE Vector Graphic - Fill", "ADBE Vector Graphic - Stroke", "ADBE Vector Graphic - G-Fill", "ADBE Vector Graphic - G-Stroke", "ADBE Vector Shape - Star", "ADBE Vector Shape - Group", "ADBE Vector Filter - Trim"].concat(stubModifierNames);
// Shape modifiers come from the one contract table (D29), so the stub cannot
// drift from what the host resolves.
function stubModifierNode(node, name) {
  var spec = stubModifierSpecs[name], key, param, property, group;
  for (key in spec.params)
    if (Object.prototype.hasOwnProperty.call(spec.params, key)) {
      param = spec.params[key];
      property = nativeProperty(
        param.default instanceof Array ? param.default.slice(0) : param.default,
        name + ":" + key
      );
      property.matchName = param.prop[param.prop.length - 1];
      if (param.kind === "enum") {
        property.value = param.values[param.default];
        property.stubEnum = param.values;
        // Native enum writes take the item's number, like AE's popup menu.
        property.setValue = (function (p, values) {
          return function (value) {
            var known = false, key;
            write(p.name + ":value");
            for (key in values)
              if (Object.prototype.hasOwnProperty.call(values, key) && values[key] === value)
                known = true;
            if (!known) throw {description: "Not an enum item"};
            p.value = value;
          };
        })(property, param.values);
      }
      if (param.prop.length > 1) {
        node.groups = node.groups || {};
        group = node.groups[param.prop[0]];
        if (!group) {
          group = {};
          node.groups[param.prop[0]] = group;
        }
        group[property.matchName] = property;
      } else node.properties[property.matchName] = property;
    }
}
// A modifier's optional group level (Repeater Transform) answers like a group.
function stubModifierGroup(name, map) {
  return {
    matchName: name,
    numProperties: Object.keys(map).length,
    property: function (key) { return map[key] || null; }
  };
}

var dashProperties = ["ADBE Vector Stroke Dash 1", "ADBE Vector Stroke Gap 1", "ADBE Vector Stroke Dash 2", "ADBE Vector Stroke Gap 2", "ADBE Vector Stroke Dash 3", "ADBE Vector Stroke Gap 3", "ADBE Vector Stroke Offset"];
function dashSlot(name, node) {
  var p = nativeProperty(name === "ADBE Vector Stroke Offset" ? 0 : 10, "dash:" + name);
  p.matchName = name;
  p.active = false;
  var baseSetValue = p.setValue;
  p.setValue = function (value) {
    if (!p.active) throw {description: "property is hidden"};
    baseSetValue(value);
  };
  // An inactive slot accepts no key writes either (AE 26.5: the property is
  // hidden). Active slots take keys like any OneD property (D20).
  var keyWrites = ["setValueAtTime", "setValueAtKey", "removeKey", "setInterpolationTypeAtKey", "setTemporalEaseAtKey", "setTemporalAutoBezierAtKey", "setTemporalContinuousAtKey"];
  keyWrites.forEach(function (method) {
    var base = p[method];
    p[method] = function () {
      if (!p.active) throw {description: "property is hidden"};
      return base.apply(p, arguments);
    };
  });
  p.remove = function () {
    if (!p.active) return;
    write("dash:remove");
    p.active = false;
    // A removed slot is gone with its keys; re-adding gives a fresh property.
    p.keys = [];
    if (node) node.generation++;
  };
  Object.defineProperty(p, "canSetExpression", {
    configurable: true,
    get: function () { return !!p.active; }
  });
  var baseClone = p.fixtureClone;
  p.fixtureClone = function (targetNode) {
    var copy = dashSlot(name, targetNode);
    var raw = baseClone();
    Object.keys(raw).forEach(function (key) {
      if (typeof raw[key] !== "function" && key !== "canSetExpression") copy[key] = raw[key];
    });
    copy.active = !!p.active;
    return copy;
  };
  return p;
}
function wireStrokeMiter(node) {
  var join = node.properties["ADBE Vector Stroke Line Join"];
  var miter = node.properties["ADBE Vector Stroke Miter Limit"];
  var joinValue = join.value;
  if (joinValue !== 1) miter.value = 4;
  Object.defineProperty(join, "value", {
    enumerable: true,
    configurable: true,
    get: function () { return joinValue; },
    set: function (value) { joinValue = value; if (value !== 1) miter.value = 4; }
  });
  var baseSetValue = miter.setValue;
  miter.setValue = function (value) {
    if (join.value !== 1) throw {description: "property is hidden"};
    baseSetValue(value);
  };
  Object.defineProperty(miter, "canSetExpression", {
    enumerable: true,
    configurable: true,
    get: function () { return join.value === 1; }
  });
}
function vectorNode(name) {
  var node = {name: name, label: name.replace("ADBE Vector ", ""), enabled: true, generation: 0, properties: {}, groups: null, children: null};
  if (Object.prototype.hasOwnProperty.call(stubModifierSpecs, name)) {
    stubModifierNode(node, name);
    return node;
  }
  if (name === "ADBE Vector Group") {
    node.children = [];
    // A group's seven transform values under their child group (AE 2026: all
    // seven take expressions), reachable by matchName like AE's named groups.
    // Kept off node.groups so modifier-group facts stay distinguishable.
    var tgDefaults = {
      "ADBE Vector Anchor": [0, 0],
      "ADBE Vector Position": [0, 0],
      "ADBE Vector Scale": [100, 100],
      "ADBE Vector Skew": 0,
      "ADBE Vector Skew Axis": 0,
      "ADBE Vector Rotation": 0,
      "ADBE Vector Group Opacity": 100
    };
    node.transformGroup = {};
    for (var tgName in tgDefaults)
      if (Object.prototype.hasOwnProperty.call(tgDefaults, tgName)) {
        var tgProp = nativeProperty(tgDefaults[tgName], "groupTransform:" + tgName);
        tgProp.matchName = tgName;
        node.transformGroup[tgName] = tgProp;
      }
  } else if (name === "ADBE Vector Graphic - Fill") {
    node.properties["ADBE Vector Fill Color"] = nativeProperty([1,1,1,1], "fill");
    node.properties["ADBE Vector Fill Opacity"] = nativeProperty(100, "fill:opacity");
    node.properties["ADBE Vector Fill Rule"] = nativeProperty(1, "fill:rule");
  } else if (name === "ADBE Vector Graphic - Stroke") {
    node.properties["ADBE Vector Stroke Color"] = nativeProperty([1,1,1,1], "stroke");
    node.properties["ADBE Vector Stroke Opacity"] = nativeProperty(100, "stroke:opacity");
    node.properties["ADBE Vector Stroke Width"] = nativeProperty(2, "stroke:width");
    node.properties["ADBE Vector Stroke Line Cap"] = nativeProperty(1, "stroke:cap");
    node.properties["ADBE Vector Stroke Line Join"] = nativeProperty(1, "stroke:join");
    node.properties["ADBE Vector Stroke Miter Limit"] = nativeProperty(4, "stroke:miter");
    // AE keeps Miter Limit only under Line Join = Miter (1); other joins hide and reset it to 4 (AE 26.5).
    wireStrokeMiter(node);
    // A stroke's dashes group always holds seven fixed slots, all inactive initially (AE 26.5).
    node.dashes = dashProperties.map(function (slotName) { return dashSlot(slotName, node); });
  } else if (name === "ADBE Vector Graphic - G-Fill" || name === "ADBE Vector Graphic - G-Stroke") {
    node.properties["ADBE Vector Grad Type"] = nativeProperty(1, "gradient:type");
    node.properties["ADBE Vector Grad Start Pt"] = nativeProperty([0,0], "gradient:start");
    node.properties["ADBE Vector Grad End Pt"] = nativeProperty([100,0], "gradient:end");
    // Gradient points are spatial in AE (keyed points bend the path between
    // keys while spatial auto-bezier is on), so the host writes straight
    // segments; inspection still slices their values to 2 elements.
    ["ADBE Vector Grad Start Pt", "ADBE Vector Grad End Pt"].forEach(function (key) {
      node.properties[key].isSpatial = true;
      node.properties[key].propertyValueType = PropertyValueType.TwoD_SPATIAL;
    });
    node.properties["ADBE Vector Grad HiLite Length"] = nativeProperty(0, "gradient:highlightLength");
    node.properties["ADBE Vector Grad HiLite Angle"] = nativeProperty(0, "gradient:highlightAngle");
    node.properties["ADBE Vector Grad Colors"] = nativeProperty(null, "gradient:colors");
    if (name === "ADBE Vector Graphic - G-Fill") {
      node.properties["ADBE Vector Fill Opacity"] = nativeProperty(100, "gradient:opacity");
    } else {
      node.properties["ADBE Vector Stroke Opacity"] = nativeProperty(100, "gradient:opacity");
      node.properties["ADBE Vector Stroke Width"] = nativeProperty(2, "gradient:width");
      node.properties["ADBE Vector Stroke Line Cap"] = nativeProperty(1, "gradient:cap");
      node.properties["ADBE Vector Stroke Line Join"] = nativeProperty(1, "gradient:join");
      node.properties["ADBE Vector Stroke Miter Limit"] = nativeProperty(4, "gradient:miter");
      wireStrokeMiter(node);
    }
  } else if (name === "ADBE Vector Shape - Group") node.properties["ADBE Vector Shape"] = nativeProperty(new Shape(), "path");
  else if (name === "ADBE Vector Shape - Star") {
    node.properties["ADBE Vector Star Type"] = nativeProperty(1, "polygon:type");
    node.properties["ADBE Vector Star Points"] = nativeProperty(5, "polygon:points");
    node.properties["ADBE Vector Star Outer Radius"] = nativeProperty(100, "polygon:radius");
    node.properties["ADBE Vector Star Inner Radius"] = nativeProperty(50, "star:innerRadius");
    node.properties["ADBE Vector Star Position"] = nativeProperty([0,0], "polygon:position");
    node.properties["ADBE Vector Star Rotation"] = nativeProperty(0, "polygon:rotation");
    node.properties["ADBE Vector Star Outer Roundess"] = nativeProperty(0, "polygon:roundness");
    node.properties["ADBE Vector Star Inner Roundess"] = nativeProperty(0, "star:innerRoundness");
  } else if (name === "ADBE Vector Filter - Trim") {
    node.properties["ADBE Vector Trim Start"] = nativeProperty(0, "trim:start");
    node.properties["ADBE Vector Trim End"] = nativeProperty(100, "trim:end");
    node.properties["ADBE Vector Trim Offset"] = nativeProperty(0, "trim:offset");
  } else if (name === "ADBE Vector Shape - Rect") {
    node.properties["ADBE Vector Rect Size"] = nativeProperty([100,100], "size");
    node.properties["ADBE Vector Rect Position"] = nativeProperty([0,0], "rect:position");
    node.properties["ADBE Vector Rect Roundness"] = nativeProperty(0, "rect:roundness");
  } else {
    node.properties["ADBE Vector Ellipse Size"] = nativeProperty([100,100], "size");
    node.properties["ADBE Vector Ellipse Position"] = nativeProperty([0,0], "ellipse:position");
  }
  return node;
}
// Item wrappers and Contents wrappers go stale when their list changes, like AE.
// The root wrapper stays usable after its own addition (verified native usage).
// The dashes group always holds seven fixed slots (Dash 1, Gap 1 .. Gap 3, Offset);
// addProperty activates a slot, remove() deactivates it, and both invalidate wrappers like AE.
function dashesGroup(node) {
  var captured = node.generation, list = node.dashes, wrapper;
  function live() { if (captured !== node.generation) throw {description: "Stale dashes wrapper"}; }
  function find(key) {
    if (typeof key === "number") return list[key - 1] || null;
    for (var i = 0; i < list.length; i++) if (list[i].matchName === key) return list[i];
    return null;
  }
  wrapper = {matchName: "ADBE Vector Stroke Dashes",
    property: function (key) { live(); return find(key); },
    canAddProperty: function (name) { return dashProperties.indexOf(name) >= 0; },
    addProperty: function (name) {
      live();
      if (dashProperties.indexOf(name) < 0) throw {description: "Unverified dash matchName"};
      write("dash:" + name);
      var slot = find(name);
      slot.active = true;
      node.generation++;
      return slot;
    }};
  Object.defineProperty(wrapper, "numProperties", {get: function () { live(); return list.length; }});
  return wrapper;
}
function vectorItem(owner, list, node) {
  var captured = owner.generation, wrapper;
  function live() { if (captured !== owner.generation) throw {description: "Stale indexed-group wrapper"}; }
  // AE items are groups: their child properties enumerate by index too, which
  // the host's generic keyed-property walk needs (a stroke's Dashes group, a
  // group's Contents). Order: plain properties, then Contents or Dashes.
  function children() {
    var out = [], key;
    for (key in node.properties) if (Object.prototype.hasOwnProperty.call(node.properties, key)) out.push({ prop: node.properties[key] });
    if (node.children) out.push({ contents: true });
    if (node.dashes) out.push({ dashes: true });
    return out;
  }
  wrapper = {matchName: node.name, name: node.label, enabled: node.enabled, propertyIndex: list.indexOf(node) + 1,
    property: function (key) {
      live();
      if (typeof key === "number") {
        var child = children()[key - 1];
        if (!child) return null;
        if (child.contents) return vectorList(node, node.children, true);
        if (child.dashes) return dashesGroup(node);
        return child.prop;
      }
      if (node.groups && node.groups[key]) return stubModifierGroup(key, node.groups[key]); if (node.transformGroup && key === "ADBE Vector Transform Group") return stubModifierGroup(key, node.transformGroup); if (node.children && key === "ADBE Vectors Group") return vectorList(node, node.children, true); if (node.dashes && key === "ADBE Vector Stroke Dashes") return dashesGroup(node); return node.properties[key] || null;
    },
    moveTo: function (index) { live(); if (index < 1 || index > list.length) throw {description: "Move outside group"}; write("shape:move"); owner.generation++; list.splice(list.indexOf(node), 1); list.splice(index - 1, 0, node); },
    remove: function () { live(); if (list.indexOf(node) < 0) throw {description: "Item already removed"}; write("shape:remove"); owner.generation++; list.splice(list.indexOf(node), 1); }
  };
  Object.defineProperty(wrapper, "numProperties", {get: function () { live(); return children().length; }});
  return wrapper;
}
function vectorList(owner, list, staleable) {
  var captured = owner.generation, wrapper;
  function live() { if (staleable && captured !== owner.generation) throw {description: "Stale indexed-group wrapper"}; }
  // A contents group reports AE's own matchName so the host's keyed walk keeps
  // native matchName paths; the layer root overrides it with the root name.
  wrapper = {groups: list, matchName: "ADBE Vectors Group",
    property: function (index) { live(); return list[index - 1] ? vectorItem(owner, list, list[index - 1]) : null; },
    canAddProperty: function (name) { return verifiedVectors.indexOf(name) >= 0; },
    addProperty: function (name) {
      live();
      if (verifiedVectors.indexOf(name) < 0) throw {description: "Unverified matchName"};
      write(name === "ADBE Vector Group" ? "shape:group" : "shape:" + name); owner.generation++;
      var node = vectorNode(name); list.push(node); return vectorItem(owner, list, node);
    }};
  Object.defineProperty(wrapper, "numProperties", {get: function () { live(); return list.length; }});
  return wrapper;
}
function shapeRoot(layer) { var root = vectorList({generation: 0}, [], false); root.matchName = "ADBE Root Vectors Group"; return root; }
function eachVectorProperty(nodes, run) {
  nodes.forEach(function (node) { Object.values(node.properties).forEach(run); if (node.dashes) node.dashes.forEach(run); if (node.children) eachVectorProperty(node.children, run); });
}
function copyVectorNodes(nodes) {
  return nodes.map(function (node) {
    var copy = {name: node.name, label: node.label, enabled: node.enabled, generation: 0, properties: {}, children: node.children ? copyVectorNodes(node.children) : null};
    if (node.dashes) copy.dashes = node.dashes.map(function (p) { return p.fixtureClone(copy); });
    if (node.transformGroup) {
      copy.transformGroup = {};
      Object.keys(node.transformGroup).forEach(function (key) {
        copy.transformGroup[key] = node.transformGroup[key].fixtureClone();
      });
    }
    if (node.groups) {
      copy.groups = {};
      Object.keys(node.groups).forEach(function (name) {
        copy.groups[name] = {};
        Object.keys(node.groups[name]).forEach(function (key) {
          copy.groups[name][key] = node.groups[name][key].fixtureClone();
        });
      });
    }
    Object.keys(node.properties).forEach(function (key) { copy.properties[key] = node.properties[key].fixtureClone(); });
    if (copy.name === "ADBE Vector Graphic - Stroke") wireStrokeMiter(copy);
    return copy;
  });
}
// Effects: a few catalog effects with typed params. Effect wrappers go stale
// when the parade changes (add/remove/move), like vector items; the parade
// root stays usable.
var stubEffectParams = {
  "ADBE Gaussian Blur 2": [["ADBE Gaussian Blur 2-0001", "Blurriness", "OneD", 0, 0, 30000], ["ADBE Gaussian Blur 2-0003", "Repeat Edge Pixels", "OneD", 0, 0, 1]],
  "ADBE Ramp": [["ADBE Ramp-0001", "Start of Ramp", "TwoD", [0, 0]], ["ADBE Ramp-0002", "Start Color", "COLOR", [0, 0, 0, 1]], ["ADBE Ramp-0004", "End Color", "COLOR", [1, 1, 1, 1]]],
  "ADBE Displacement Map": [["ADBE Displacement Map-0001", "Displacement Map Layer", "LAYER_INDEX", 0], ["ADBE Displacement Map-0002", "Use For Horizontal Displacement", "dropdown", 1, 1, 11]]
};
function effectNode(matchName) {
  var node = {matchName: matchName, name: matchName.replace("ADBE ", ""), enabled: true, params: []};
  (stubEffectParams[matchName] || []).forEach(function (spec) {
    var p = nativeProperty(JSON.parse(JSON.stringify(spec[3])), "effect:" + spec[1]);
    p.matchName = spec[0]; p.name = spec[1];
    p.propertyValueType = spec[2] === "dropdown" ? PropertyValueType.OneD : PropertyValueType[spec[2]];
    p.isDropdownEffect = spec[2] === "dropdown"; p.isSpatial = /^TwoD/.test(spec[2]);
    if (spec[2] === "TwoD") p.setSpatialTangentsAtKey = p.setSpatialAutoBezierAtKey = p.setSpatialContinuousAtKey = function () { throw {description: "This property does not have a spatial PropertyValueType"}; };
    if (spec[2] === "LAYER_INDEX") p.canVaryOverTime = false;
    if (spec.length > 4) { p.hasMin = true; p.minValue = spec[4]; p.hasMax = true; p.maxValue = spec[5]; }
    node.params.push(p);
  });
  return node;
}
function effectParade(layer) {
  var owner = {generation: 0}, list = [];
  function wrap(node) {
    var captured = owner.generation, w;
    function live() { if (captured !== owner.generation) throw {description: "Stale effect wrapper"}; }
    w = {matchName: node.matchName, propertyType: PropertyType.NAMED_GROUP,
      property: function (key) { live(); if (typeof key === "number") return node.params[key - 1] || null; for (var i = 0; i < node.params.length; i++) if (node.params[i].matchName === key) return node.params[i]; return null; },
      remove: function () { live(); write("effect:remove"); owner.generation++; list.splice(list.indexOf(node), 1); },
      moveTo: function (index) { live(); if (index < 1 || index > list.length) throw {description: "Move outside parade"}; write("effect:move"); owner.generation++; list.splice(list.indexOf(node), 1); list.splice(index - 1, 0, node); }};
    Object.defineProperty(w, "numProperties", {get: function () { live(); return node.params.length; }});
    Object.defineProperty(w, "name", {get: function () { return node.name; }, set: function (value) { live(); write("effect:name"); node.name = value; }});
    Object.defineProperty(w, "enabled", {get: function () { return node.enabled; }, set: function (value) { live(); write("effect:enabled"); node.enabled = value; }});
    return w;
  }
  var parade = {nodes: list, matchName: "ADBE Effect Parade",
    property: function (index) { return list[index - 1] ? wrap(list[index - 1]) : null; },
    canAddProperty: function (name) { return !!stubEffectParams[name]; },
    addProperty: function (name) { if (!stubEffectParams[name]) throw {description: "Unverified effect matchName"}; write("effect:add"); owner.generation++; var node = effectNode(name); list.push(node); return wrap(node); }};
  Object.defineProperty(parade, "numProperties", {get: function () { return list.length; }});
  return parade;
}
function maskNode(index) {
  var shape = nativeProperty(new Shape(), "mask:path");
  shape.matchName = "ADBE Mask Shape"; shape.propertyValueType = PropertyValueType.SHAPE;
  var feather = nativeProperty([0, 0], "mask:feather");
  feather.matchName = "ADBE Mask Feather"; feather.propertyValueType = PropertyValueType.TwoD;
  var opacity = nativeProperty(100, "mask:opacity");
  opacity.matchName = "ADBE Mask Opacity"; opacity.propertyValueType = PropertyValueType.OneD;
  var expansion = nativeProperty(0, "mask:expansion");
  expansion.matchName = "ADBE Mask Offset"; expansion.propertyValueType = PropertyValueType.OneD;
  return {
    name: "Mask " + index,
    maskMode: MaskMode.ADD,
    inverted: false,
    locked: false,
    props: {
      "ADBE Mask Shape": shape,
      "ADBE Mask Feather": feather,
      "ADBE Mask Opacity": opacity,
      "ADBE Mask Offset": expansion
    }
  };
}
function copyMaskNode(node) {
  var copy = {
    name: node.name,
    maskMode: node.maskMode,
    inverted: node.inverted,
    locked: node.locked,
    props: {}
  };
  Object.keys(node.props).forEach(function (k) { copy.props[k] = node.props[k].fixtureClone(); });
  return copy;
}
function maskParade(layer) {
  var owner = {generation: 0}, list = [];
  function wrap(node) {
    var captured = owner.generation, w;
    function live() { if (captured !== owner.generation) throw {description: "Stale mask wrapper"}; }
    var ordered = [node.props["ADBE Mask Shape"], node.props["ADBE Mask Feather"], node.props["ADBE Mask Opacity"], node.props["ADBE Mask Offset"]];
    w = {matchName: "ADBE Mask Atom", propertyType: PropertyType.NAMED_GROUP, propertyIndex: list.indexOf(node) + 1,
      property: function (key) { live(); if (typeof key === "number") return ordered[key - 1] || null; return node.props[key] || null; },
      remove: function () { live(); write("mask:remove"); owner.generation++; list.splice(list.indexOf(node), 1); }};
    Object.defineProperty(w, "numProperties", {get: function () { live(); return ordered.length; }});
    Object.defineProperty(w, "name", {get: function () { return node.name; }, set: function (value) { live(); write("mask:name"); node.name = value; }});
    Object.defineProperty(w, "maskMode", {get: function () { return node.maskMode; }, set: function (value) { live(); write("mask:mode"); node.maskMode = value; }});
    Object.defineProperty(w, "inverted", {get: function () { return node.inverted; }, set: function (value) { live(); write("mask:inverted"); node.inverted = !!value; }});
    Object.defineProperty(w, "locked", {get: function () { return node.locked; }, set: function (value) { node.locked = !!value; }});
    return w;
  }
  var parade = {nodes: list, matchName: "ADBE Mask Parade", propertyType: PropertyType.INDEXED_GROUP,
    property: function (index) { return list[index - 1] ? wrap(list[index - 1]) : null; },
    canAddProperty: function (name) { return name === "ADBE Mask Atom"; },
    addProperty: function (name) { if (name !== "ADBE Mask Atom") throw {description: "Unverified mask matchName"}; write("mask:add"); owner.generation++; var node = maskNode(list.length + 1); list.push(node); return wrap(node); }};
  Object.defineProperty(parade, "numProperties", {get: function () { return list.length; }});
  return parade;
}
// Stage 17 item 5 (D28): text animator parade for text layers. The matchNames
// and enum tables come from the one contract (like the D29 modifiers), so the
// stub cannot drift from what the host resolves. Native facts modelled here
// (probed AE 26.5.4): the properties group ALWAYS enumerates 103 children
// (every possible animator property exists, hidden; addProperty activates one
// instead of appending, and invalidates earlier references), a new animator
// has 0 selectors, and a range selector carries BOTH a Percent and an Index
// Start/End/Offset family — the family not matching "ADBE Text Range Units"
// (1 percentage / 2 index) is hidden and refuses setValue/setValueAtTime.
var animatorContract = ${JSON.stringify(BATCH_CONTRACT.textAnimators)};
var animatorPropDefaults = ${JSON.stringify(animatorStubDefaults())};
var animatorFillerNames = (function () {
  var list = ["ADBE Text Anchor Point 3D"], i;
  for (i = 1; i <= 95; i += 1) list[list.length] = "ADBE Text Animator Hidden " + i;
  return list;
})();
var animatorHiddenError = "Can not set value with this property, because the property or a parent property is hidden.";
var animatorHiddenKeyError = "Can not set value at time with this property, because the property or a parent property is hidden.";
function animatorPropWrapper(prop, hidden) {
  prop.hidden = !!hidden;
  // AE has no "hidden" attribute: a dormant animator property reports
  // canSetExpression false, an added one true (AE 26.5.4 probed).
  Object.defineProperty(prop, "canSetExpression", {configurable: true, get: function () { return !prop.hidden; }});
  var baseSetValue = prop.setValue, baseSetValueAtTime = prop.setValueAtTime;
  // A colour write of [r, g, b] reads back [r, g, b, 1] (AE colour value).
  function colour(value) {
    return prop.matchName === animatorContract.props.fillColor && Array.isArray(value) && value.length === 3
      ? value.concat([1])
      : value;
  }
  prop.setValue = function (value) {
    if (prop.hidden) throw { description: animatorHiddenError };
    baseSetValue(colour(value));
  };
  prop.setValueAtTime = function (time, value) {
    if (prop.hidden) throw { description: animatorHiddenKeyError };
    baseSetValueAtTime(time, value);
  };
  return prop;
}
function animatorPropEntry(matchName, defaultValue) {
  var prop = nativeProperty(JSON.parse(JSON.stringify(defaultValue)), "animator:" + matchName);
  prop.matchName = matchName;
  return { matchName: matchName, prop: animatorPropWrapper(prop, true) };
}
function animatorEntries() {
  var entries = [], i, name;
  for (i = 0; i < animatorFillerNames.length; i += 1)
    entries[entries.length] = animatorPropEntry(animatorFillerNames[i], 0);
  for (name in animatorPropDefaults)
    if (Object.prototype.hasOwnProperty.call(animatorPropDefaults, name))
      entries[entries.length] = animatorPropEntry(name, animatorPropDefaults[name]);
  return entries;
}
function copyAnimatorEntries(entries) {
  return entries.map(function (entry) {
    var copy = entry.prop.fixtureClone();
    copy.matchName = entry.matchName;
    return { matchName: entry.matchName, prop: animatorPropWrapper(copy, entry.prop.hidden) };
  });
}
// Native enum property with a hard range (AE throws "Value x out of range a to b").
function rangeGuard(p, min, max) {
  var baseSetValue = p.setValue;
  p.setValue = function (value) {
    if (typeof value !== "number" || !isFinite(value) || value < min || value > max)
      throw { description: "Value " + value + " out of range " + min + " to " + max + "." };
    baseSetValue(value);
  };
  return p;
}
function rangedEnumProp(label, initial, min, max, canVary) {
  var p = nativeProperty(initial, label);
  p.canVaryOverTime = !!canVary;
  return rangeGuard(p, min, max);
}
function cloneRangedEnumProp(p, min, max) {
  return rangeGuard(p.fixtureClone(), min, max);
}
function guardSelectorProp(node, prop, unitsValue) {
  var baseSetValue = prop.setValue, baseSetValueAtTime = prop.setValueAtTime;
  prop.setValue = function (value) {
    if (node.units.value !== unitsValue) throw { description: animatorHiddenError };
    baseSetValue(value);
  };
  prop.setValueAtTime = function (time, value) {
    if (node.units.value !== unitsValue) throw { description: animatorHiddenKeyError };
    baseSetValueAtTime(time, value);
  };
}
function guardSelectorFamilies(node) {
  var families = [[1, node.percent], [2, node.index]], f, key;
  for (f = 0; f < families.length; f += 1)
    for (key in families[f][1])
      if (Object.prototype.hasOwnProperty.call(families[f][1], key))
        guardSelectorProp(node, families[f][1][key], families[f][0]);
}
function animatorSelectorNode() {
  var node = {
    percent: {
      start: nativeProperty(0, "selstart"),
      end: nativeProperty(100, "selend"),
      offset: nativeProperty(0, "seloffset")
    },
    index: {
      start: nativeProperty(0, "selindexstart"),
      end: nativeProperty(0, "selindexend"),
      offset: nativeProperty(0, "selindexoffset")
    }
  };
  node.percent.start.matchName = animatorContract.start;
  node.percent.end.matchName = animatorContract.end;
  node.percent.offset.matchName = animatorContract.offset;
  node.index.start.matchName = animatorContract.indexStart;
  node.index.end.matchName = animatorContract.indexEnd;
  node.index.offset.matchName = animatorContract.indexOffset;
  node.units = rangedEnumProp("selunits", 1, 1, 2, false);
  node.type2 = rangedEnumProp("seltype", 1, 1, 4, false);
  node.shape = rangedEnumProp("selshape", 1, 1, 6, false);
  node.units.matchName = animatorContract.units;
  node.type2.matchName = animatorContract.type;
  node.shape.matchName = animatorContract.shape;
  node.advanced = {
    propertyType: PropertyType.NAMED_GROUP,
    numProperties: 3,
    property: function (key) {
      if (key === animatorContract.units) return node.units;
      if (key === animatorContract.type) return node.type2;
      if (key === animatorContract.shape) return node.shape;
      return null;
    }
  };
  guardSelectorFamilies(node);
  return node;
}
function copyAnimatorSelector(node) {
  var copy, field;
  if (node.amount) {
    copy = expressionSelectorNode();
    copy.type2 = cloneRangedEnumProp(node.type2, 1, 4);
    copy.amount = node.amount.fixtureClone();
    return copy;
  }
  copy = animatorSelectorNode();
  for (field = 0; field < 3; field += 1) {
    var name = ["start", "end", "offset"][field];
    copy.percent[name] = node.percent[name].fixtureClone();
    copy.percent[name].matchName = node.percent[name].matchName;
    copy.index[name] = node.index[name].fixtureClone();
    copy.index[name].matchName = node.index[name].matchName;
  }
  copy.units = cloneRangedEnumProp(node.units, 1, 2);
  copy.type2 = cloneRangedEnumProp(node.type2, 1, 4);
  copy.shape = cloneRangedEnumProp(node.shape, 1, 6);
  copy.units.matchName = animatorContract.units;
  copy.type2.matchName = animatorContract.type;
  copy.shape.matchName = animatorContract.shape;
  guardSelectorFamilies(copy);
  return copy;
}
// An Expression selector: only Based On and Amount, both directly on it
// (contract leads, not yet probed in AE).
function expressionSelectorNode() {
  var node = {
    matchName: animatorContract.expressionSelector,
    type2: rangedEnumProp("seltype", 1, 1, 4, false),
    amount: nativeProperty([100, 100, 100], "selamount")
  };
  node.type2.matchName = animatorContract.type;
  node.amount.matchName = animatorContract.expressionAmount;
  return node;
}
function animatorNode(name) {
  return {name: name, propEntries: animatorEntries(), selectors: []};
}
function animatorParade(layer) {
  var owner = {generation: 0}, list = [];
  function wrapSelector(node, captured) {
    if (node.amount)
      return {
        matchName: node.matchName,
        propertyType: PropertyType.NAMED_GROUP,
        numProperties: 2,
        property: function (key) {
          if (captured !== owner.generation) throw {description: "Stale selector wrapper"};
          if (typeof key === "number") return [node.type2, node.amount][key - 1] || null;
          if (key === animatorContract.type) return node.type2;
          if (key === animatorContract.expressionAmount) return node.amount;
          return null;
        }
      };
    return {
      // A test may set node.matchName to model an Expression or Wiggly selector.
      matchName: node.matchName || "ADBE Text Selector",
      propertyType: PropertyType.PROPERTY,
      property: function (key) {
        if (captured !== owner.generation) throw {description: "Stale selector wrapper"};
        if (key === animatorContract.start) return node.percent.start;
        if (key === animatorContract.end) return node.percent.end;
        if (key === animatorContract.offset) return node.percent.offset;
        if (key === animatorContract.indexStart) return node.index.start;
        if (key === animatorContract.indexEnd) return node.index.end;
        if (key === animatorContract.indexOffset) return node.index.offset;
        if (key === animatorContract.advanced) return node.advanced;
        return null;
      },
      numProperties: 7
    };
  }
  function wrapAtom(node) {
    var captured = owner.generation;
    var propsGroup = {
      matchName: "ADBE Text Animator Properties",
      propertyType: PropertyType.INDEXED_GROUP,
      canAddProperty: function (name) { return Object.prototype.hasOwnProperty.call(animatorPropDefaults, name); },
      addProperty: function (name) {
        if (captured !== owner.generation) throw {description: "Stale props wrapper"};
        if (!Object.prototype.hasOwnProperty.call(animatorPropDefaults, name)) throw {description: "Unverified animator property matchName"};
        write("animator:addprop");
        owner.generation++;
        var entry = null, i;
        for (i = 0; i < node.propEntries.length; i += 1)
          if (node.propEntries[i].matchName === name) entry = node.propEntries[i];
        entry.prop.hidden = false;
        return entry.prop;
      },
      property: function (key) {
        if (captured !== owner.generation) throw {description: "Stale props wrapper"};
        var i;
        if (typeof key === "number")
          return key >= 1 && key <= node.propEntries.length ? node.propEntries[key - 1].prop : null;
        for (i = 0; i < node.propEntries.length; i += 1)
          if (node.propEntries[i].matchName === key) return node.propEntries[i].prop;
        return null;
      }
    };
    // AE 26.5.4: always 103 children, hidden until addProperty activates them.
    Object.defineProperty(propsGroup, "numProperties", {get: function () { if (captured !== owner.generation) throw {description: "Stale props wrapper"}; return node.propEntries.length; }});
    var selectorsGroup = {
      matchName: "ADBE Text Selectors",
      propertyType: PropertyType.INDEXED_GROUP,
      canAddProperty: function (name) { return name === "ADBE Text Selector" || (name === animatorContract.expressionSelector && !parade.noExpressionSelector); },
      addProperty: function (name) {
        if (!selectorsGroup.canAddProperty(name)) throw {description: "Unverified selector matchName"};
        write("animator:addselector");
        owner.generation++;
        var sel = name === animatorContract.expressionSelector ? expressionSelectorNode() : animatorSelectorNode();
        node.selectors.push(sel);
        return wrapSelector(sel, owner.generation);
      },
      property: function (key) {
        if (captured !== owner.generation) throw {description: "Stale selectors wrapper"};
        if (typeof key === "number") { var sel = node.selectors[key - 1]; return sel ? wrapSelector(sel, captured) : null; }
        return null;
      }
    };
    Object.defineProperty(selectorsGroup, "numProperties", {get: function () { if (captured !== owner.generation) throw {description: "Stale selectors wrapper"}; return node.selectors.length; }});
    var w = {
      matchName: "ADBE Text Animator",
      propertyType: PropertyType.NAMED_GROUP,
      propertyIndex: list.indexOf(node) + 1,
      property: function (key) {
        if (captured !== owner.generation) throw {description: "Stale animator wrapper"};
        if (typeof key === "number") return [propsGroup, selectorsGroup][key - 1] || null;
        if (key === "ADBE Text Animator Properties") return propsGroup;
        if (key === "ADBE Text Selectors") return selectorsGroup;
        return null;
      },
      numProperties: 2,
      remove: function () { if (captured !== owner.generation) throw {description: "Stale animator wrapper"}; write("animator:remove"); owner.generation++; list.splice(list.indexOf(node), 1); }
    };
    Object.defineProperty(w, "name", {get: function () { if (captured !== owner.generation) throw {description: "Stale animator wrapper"}; return node.name; }, set: function (value) { if (captured !== owner.generation) throw {description: "Stale animator wrapper"}; write("animator:name"); node.name = value; }});
    return w;
  }
  var parade = {
    nodes: list,
    matchName: "ADBE Text Animators",
    propertyType: PropertyType.INDEXED_GROUP,
    property: function (index) { return list[index - 1] ? wrapAtom(list[index - 1]) : null; },
    canAddProperty: function (name) { return name === "ADBE Text Animator"; },
    addProperty: function (name) {
      if (name !== "ADBE Text Animator") throw {description: "Unverified animator matchName"};
      write("animator:add");
      owner.generation++;
      var node = animatorNode("Animator " + (list.length + 1));
      list.push(node);
      return wrapAtom(node);
    }
  };
  Object.defineProperty(parade, "numProperties", {get: function () { return list.length; }});
  return parade;
}
function copyAnimatorNodesForClone(list) {
  return list.map(function (node) {
    var copy = animatorNode(node.name);
    copy.propEntries = copyAnimatorEntries(node.propEntries);
    copy.selectors = node.selectors.map(copyAnimatorSelector);
    return copy;
  });
}
var allLayers = [], otherLayers = [];
function nativeComp(name, width, height, pixelAspect, duration, frameRate) {
  if (width < 4 || width > 30000 || height < 4 || height > 30000 || pixelAspect < 0.01 || pixelAspect > 100 || !(duration > 0) || duration > 10800 || frameRate < 1 || frameRate > 999) throw {description: "Native addComp range"};
  var created = new CompItem(), layers = [];
  created.id = nextItemId++; created.name = name; created.comment = ""; created.width = width; created.height = height;
  created.pixelAspect = pixelAspect; created.frameRate = Math.fround(frameRate); created.frameDuration = 1 / created.frameRate; created.duration = duration;
  created.bgColor = [0, 0, 0]; created.parentFolder = rootFolder; created.nativeLayers = layers; created.usedIn = [];
  created.layer = function (i) { return layers[i - 1]; };
  created.layers = {
    add: function (item) {
      write("create:footage");
      var layer = makeLayer(item instanceof CompItem ? "precomp" : "footage");
      layer.source = item;
      layer.containingComp = created;
      if (item instanceof CompItem || item.hasVideo !== false)
        layer.transforms["ADBE Anchor Point"].value = [(item.width || 0) / 2, (item.height || 0) / 2, 0];
      // D34: item.usedIn tracks the comps using the item, like AE.
      if (item.usedIn && item.usedIn.indexOf(created) < 0) item.usedIn.push(created);
      layers.unshift(layer);
      otherLayers.push(layer);
      return layer;
    }
  };
  Object.defineProperty(created, "selectedLayers", { configurable: true, get: function () { return layers.filter(function (l) { return l.selected; }); } });
  Object.defineProperty(created, "numLayers", {get: function () { return layers.length; }});
  nativeItems.push(created); app.project.numItems = nativeItems.length; return created;
}
// AE stores line breaks as CR (probed 26.5.4): a text write normalizes CRLF
// and LF to CR, so reads never see the written break sequence back.
function wireTextBreaks(doc) {
  var stored = doc.text;
  Object.defineProperty(doc, "text", {
    enumerable: true,
    configurable: true,
    get: function () {
      return stored;
    },
    set: function (value) {
      stored = String(value).replace(/\\r\\n/g, "\\r").replace(/\\n/g, "\\r");
    }
  });
}
function makeLayer(type) {
  var isCamOrLight = type === "camera" || type === "light";
  var layer = type === "text" ? new TextLayer() : type === "shape" ? new ShapeLayer() : type === "camera" ? new CameraLayer() : type === "light" ? new LightLayer() : new AVLayer();
  layer.nullLayer = type === 'null';
  layer.id = nextLayerId++; layer.name = "New"; layer.comment = "Native default comment"; layer.containingComp = comp;
  var startTime = 0, inPoint = 0, outPoint = comp.duration;
  layer.fixtureTiming = function(start, incoming, outgoing) {startTime=start;inPoint=incoming;outPoint=outgoing;};
  Object.defineProperty(layer, 'startTime', {get: function() {return startTime;}, set: function(value) {
    write('timing:start'); var delta = value - startTime; startTime = value; inPoint += delta; outPoint += delta;
    Object.values(layer.transforms).concat([layer.sourceText, marker]).forEach(function(p) {p.keys.forEach(function(k) {k.time += delta;});});
    eachVectorProperty(layer.root.groups, function(p) {p.keys.forEach(function(k) {k.time += delta;});});
  }});
  Object.defineProperty(layer, 'inPoint', {get: function() {return inPoint;}, set: function(value) {write('timing:in'); if (timingWriteRefused) return; inPoint=value; if(outPoint<inPoint)outPoint=inPoint;}});
  Object.defineProperty(layer, 'outPoint', {get: function() {return outPoint;}, set: function(value) {write('timing:out'); if(value<inPoint){outPoint=inPoint;inPoint=value;}else outPoint=value;}});
  var lockedVal = false, selectedVal = true, shyVal = false, labelVal = 0;
  function assertUnlocked() { if (groupDepth > 0 && lockedVal) throw { description: "After Effects error: Layer is locked." }; }
  Object.defineProperty(layer, "locked", {get: function () { return lockedVal; }, set: function (value) { if (groupDepth > 0) write("switch:locked"); lockedVal = !!value; if (lockedVal) selectedVal = false; }});
  Object.defineProperty(layer, "selected", {get: function () { return selectedVal; }, set: function (value) { selectedVal = !!value; }});
  Object.defineProperty(layer, "shy", {get: function () { return shyVal; }, set: function (value) { assertUnlocked(); if (groupDepth > 0) write("switch:shy"); shyVal = !!value; }});
  Object.defineProperty(layer, "label", {get: function () { return labelVal; }, set: function (value) { assertUnlocked(); if (groupDepth > 0) write("switch:label"); labelVal = value; }});
  layer.enabled = true; layer.threeDLayer = isCamOrLight;
  // AE read-only: false while the layer name follows its source item's name.
  // The stub defaults to an own name; fixtures set false to model implicit names.
  layer.isNameSet = true;
  if (layer instanceof AVLayer && !layer.nullLayer) {
    layer.replaceSource = function (newSource) {
      write("replaceSource");
      layer.source = newSource;
      layer.fixtureType = newSource instanceof CompItem ? "precomp" : "footage";
      layer.canSetTimeRemapEnabled =
        newSource instanceof CompItem ||
        (newSource instanceof FootageItem &&
          newSource.hasVideo === true &&
          !!newSource.mainSource &&
          newSource.mainSource.isStill === false &&
          newSource.duration > 0);
      // AE keeps Collapse Transformation settable for vector files (ai, eps,
      // pdf, svg), not only comps and solids (probed 26.5.4).
      layer.canSetCollapseTransformation =
        newSource instanceof CompItem ||
        (newSource instanceof FootageItem &&
          newSource.hasVideo === true &&
          (newSource.mainSource instanceof SolidSource || stubVectorSource(newSource)));
    };
  }
  // Fixture-only type tag: the stub cannot ask AE's classes for a source kind.
  layer.fixtureType = type;
  // Stage 17 item 10 (D30): the stub rescales the bar around the layer's start
  // by the signed new / old percent (real AE 26.5.4: a 0.5 s bar starting at 0
  // read back in 0, out -2 s after 25% -> -100%); the host then shifts the
  // start so the bar keeps its earlier edge.
  var stretchVal = 100;
  Object.defineProperty(layer, "stretch", {
    get: function () { return stretchVal; },
    set: function (value) {
      if (value === 0) throw { description: "Stretch must be nonzero" };
      var from = stretchVal;
      if (groupDepth > 0) write("timing:stretch");
      stretchVal = value;
      inPoint = startTime + (inPoint - startTime) * (value / from);
      outPoint = startTime + (outPoint - startTime) * (value / from);
    }
  });
  // Time Remapping is one PROPERTY directly on the layer (AE 26.5), the same
  // object layer.timeRemap returns; there is no ADBE Time Remap child and no
  // group. AE offers it only where the source has duration: a comp layer (or
  // timed footage, which comp.layers.add enables below); solids, stills and
  // adjustment layers have a single-frame source and cannot remap.
  var remapEnabled = false;
  var remapProperty = nativeProperty(0, "remap");
  remapProperty.matchName = "ADBE Time Remapping";
  remapProperty.name = "Time Remapping";
  remapProperty.propertyValueType = PropertyValueType.OneD;
  layer.canSetTimeRemapEnabled = type === "precomp";
  // Scripting hands out a wrapper per access, and a wrapper resolved while the
  // switch was off stays hidden: AE then reports no keys and refuses
  // setValueAtTime with "the property or a parent property is hidden" (real AE
  // 26.5), so the host has to resolve the property again after switching on.
  function remapView() {
    var view = {}, key, hidden = !remapEnabled;
    for (key in remapProperty)
      if (Object.prototype.hasOwnProperty.call(remapProperty, key))
        view[key] = remapProperty[key];
    Object.defineProperty(view, "numKeys", {
      get: function () { return hidden ? 0 : remapProperty.numKeys; }
    });
    view.setValueAtTime = function (time, propertyValue) {
      if (hidden)
        throw {
          description:
            "After Effects error: Can not \u201cset value at time\u201d with this property, because the property or a parent property is hidden."
        };
      remapProperty.setValueAtTime(time, propertyValue);
    };
    // Removing the last Time Remapping key switches remapping off and hides the
    // property again (real AE 26.5.4).
    view.removeKey = function (index) {
      remapProperty.removeKey(index);
      if (remapProperty.numKeys === 0) {
        remapEnabled = false;
        hidden = true;
      }
    };
    return view;
  }
  Object.defineProperty(layer, "timeRemap", {
    get: function () { return layer.canSetTimeRemapEnabled ? remapView() : null; }
  });
  Object.defineProperty(layer, "timeRemapEnabled", {
    get: function () { return remapEnabled; },
    set: function (value) {
      if (groupDepth > 0) write("timing:remap");
      remapEnabled = !!value;
      if (groupDepth > 0) {
        // Switching remapping on makes AE create two keys over the visible bar;
        // switching it off drops the property's keys.
        while (remapProperty.numKeys > 0) remapProperty.removeKey(remapProperty.numKeys);
        if (remapEnabled) {
          remapProperty.setValueAtTime(inPoint, 0);
          remapProperty.setValueAtTime(outPoint, outPoint - inPoint);
        }
      }
    }
  });
  var parentLayer = null;
  Object.defineProperty(layer, "parent", {get: function () { return parentLayer; }, set: function (value) { if (groupDepth > 0 || failAt === "parent") write("parent"); parentLayer = value; }});
  if (!isCamOrLight) {
    var blending = BlendingMode.NORMAL, adjustment = false, soloVal = false, motionBlurVal = false, collapseVal = false, qualityVal = LayerQuality.BEST;
    Object.defineProperty(layer, "blendingMode", {get: function () { return blending; }, set: function (value) { assertUnlocked(); write("blend"); blending = value; }});
    Object.defineProperty(layer, "adjustmentLayer", {get: function () { return adjustment; }, set: function (value) { assertUnlocked(); write("adjustment"); adjustment = !!value; }});
    Object.defineProperty(layer, "solo", {get: function () { return soloVal; }, set: function (value) { assertUnlocked(); if (groupDepth > 0) write("switch:solo"); soloVal = !!value; }});
    Object.defineProperty(layer, "motionBlur", {get: function () { return motionBlurVal; }, set: function (value) { assertUnlocked(); if (groupDepth > 0) write("switch:motionBlur"); motionBlurVal = !!value; }});
    Object.defineProperty(layer, "collapseTransformation", {get: function () { return collapseVal; }, set: function (value) { assertUnlocked(); if (groupDepth > 0) write("switch:collapse"); collapseVal = !!value; }});
    Object.defineProperty(layer, "quality", {get: function () { return qualityVal; }, set: function (value) { assertUnlocked(); if (groupDepth > 0) write("switch:quality"); qualityVal = value; }});
    // AE 26.5: text and shape layers always collapse and cannot switch it.
    layer.canSetCollapseTransformation = type === "precomp";
    if (type === "shape" || type === "text") collapseVal = true;
  }
  layer.hasTrackMatte = false; layer.isTrackMatte = false; layer.trackMatteLayer = null; layer.trackMatteType = TrackMatteType.NO_TRACK_MATTE;
  layer.setTrackMatte = function (matte, type) { write("matte:set"); layer.hasTrackMatte = true; layer.trackMatteLayer = matte; layer.trackMatteType = type; matte.isTrackMatte = true; matte.enabled = false; };
  layer.removeTrackMatte = function () { write("matte:remove"); layer.hasTrackMatte = false; layer.trackMatteLayer = null; layer.trackMatteType = TrackMatteType.NO_TRACK_MATTE; };
  layer.transforms = { "ADBE Anchor Point": nativeProperty([0,0,0], "anchor"), "ADBE Position": nativeProperty([0,0,0], "position"), "ADBE Scale": nativeProperty([100,100,100], "scale"), "ADBE Rotate Z": nativeProperty(0, "rotation"), "ADBE Opacity": nativeProperty(100, "opacity") };
  // Field report 2: transform properties report their real matchNames so a
  // generic property walk builds the same matchName paths setExpression uses.
  Object.keys(layer.transforms).forEach(function (key) { layer.transforms[key].matchName = key; });
  // D27: Position/Anchor Point are spatial; Position is the separation leader and
  // gains/loses its X/Y children when dimensionsSeparated flips.
  ["ADBE Anchor Point", "ADBE Position"].forEach(function (name) {
    layer.transforms[name].isSpatial = true;
    layer.transforms[name].propertyValueType = PropertyValueType.TwoD_SPATIAL;
  });
  (function () {
    var posProp = layer.transforms["ADBE Position"], separated = false;
    posProp.isSeparationLeader = true;
    Object.defineProperty(posProp, "dimensionsSeparated", {
      get: function () { return separated; },
      set: function (value) {
        if (groupDepth > 0) write("position:separate");
        separated = !!value;
        var px = layer.transforms["ADBE Position_0"], py = layer.transforms["ADBE Position_1"];
        if (separated) {
          if (!px) {
            px = nativeProperty(0, "positionX"); py = nativeProperty(0, "positionY");
            px.matchName = "ADBE Position_0"; py.matchName = "ADBE Position_1";
            px.isSpatial = true; py.isSpatial = true;
            px.propertyValueType = PropertyValueType.TwoD_SPATIAL;
            py.propertyValueType = PropertyValueType.TwoD_SPATIAL;
            layer.transforms["ADBE Position_0"] = px;
            layer.transforms["ADBE Position_1"] = py;
          }
          // D27 native fact (AE 26.5): separating migrates the leader's keys
          // onto the X/Y children; joining merges them back onto the leader.
          px.keys = posProp.keys.map(function (k) {
            return Object.assign({}, k, { value: Array.isArray(k.value) ? k.value[0] : k.value });
          });
          py.keys = posProp.keys.map(function (k) {
            return Object.assign({}, k, { value: Array.isArray(k.value) ? k.value[1] : k.value });
          });
          px.value = Array.isArray(posProp.value) ? posProp.value[0] : posProp.value;
          py.value = Array.isArray(posProp.value) ? posProp.value[1] : posProp.value;
          posProp.keys = [];
        } else {
          if (px && py) {
            posProp.keys = px.keys.map(function (k, i) {
              return Object.assign({}, k, { value: [k.value, py.keys[i] ? py.keys[i].value : 0, 0] });
            });
            posProp.keys.sort(function (a, b) { return a.time - b.time; });
            posProp.value = [px.value, py.value, 0];
          }
          delete layer.transforms["ADBE Position_0"];
          delete layer.transforms["ADBE Position_1"];
        }
      }
    });
  })();
  var autoOrientVal = AutoOrientType.NO_AUTO_ORIENT;
  Object.defineProperty(layer, "autoOrient", {
    get: function () { return autoOrientVal; },
    set: function (value) { if (groupDepth > 0) write("switch:autoOrient"); autoOrientVal = value; }
  });
  var doc = {text: "", font: "ArialMT", fontSize: 12, tracking: 0, justification: 1};
  wireTextBreaks(doc);
  // AE 26.5 per-character text colours (recolor review finding): while doc.chars
  // is set — one {fill, stroke} entry per character, null = attribute not applied
  // there — the document-level colour reads the FIRST character's colour, a
  // whole-document colour write paints EVERY character (flattening mixed text),
  // and characterRange reads a colour only when its characters agree and writes
  // exactly its own characters. Null keeps the legacy whole-document model.
  var docFill = [1, 1, 1], docApplyFill = true, docStroke = [1, 1, 1], docApplyStroke = false;
  doc.chars = null;
  function charsSame(a, b) {
    var i;
    if (a === null || b === null) return a === b;
    if (a.length !== b.length) return false;
    for (i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
    return true;
  }
  function charsSpan(start, end, key) {
    var first = doc.chars[start] ? doc.chars[start][key] : null, i, v;
    for (i = start; i < end; i += 1) {
      v = doc.chars[i] ? doc.chars[i][key] : null;
      if (!charsSame(v, first)) return { color: undefined, applied: undefined };
    }
    return { color: first === null ? undefined : first.slice(0), applied: first !== null };
  }
  function charsApplied(key) {
    return !!(doc.chars[0] && doc.chars[0][key] !== null);
  }
  function charsFirst(key) {
    return doc.chars.length && doc.chars[0] && doc.chars[0][key] !== null
      ? doc.chars[0][key].slice(0)
      : undefined;
  }
  function charsPaint(start, end, key, v) {
    for (var i = start; i < end; i += 1)
      if (doc.chars[i]) doc.chars[i][key] = v ? v.slice(0) : null;
  }
  function charsApply(start, end, key, v) {
    for (var i = start; i < end; i += 1)
      if (doc.chars[i]) doc.chars[i][key] = v ? (doc.chars[i][key] || [1, 1, 1]).slice(0) : null;
  }
  Object.defineProperty(doc, "applyFill", { enumerable: true, configurable: true,
    get: function () { return doc.chars ? charsApplied("fill") : docApplyFill; },
    set: function (v) {
      if (doc.chars) { charsApply(0, doc.chars.length, "fill", v); return; }
      docApplyFill = !!v;
    } });
  Object.defineProperty(doc, "fillColor", { enumerable: true, configurable: true,
    get: function () { return doc.chars ? charsFirst("fill") : docFill; },
    set: function (v) {
      if (doc.chars) { charsPaint(0, doc.chars.length, "fill", v); return; }
      docFill = v;
    } });
  Object.defineProperty(doc, "applyStroke", { enumerable: true, configurable: true,
    get: function () { return doc.chars ? charsApplied("stroke") : docApplyStroke; },
    set: function (v) {
      if (doc.chars) { charsApply(0, doc.chars.length, "stroke", v); return; }
      docApplyStroke = !!v;
    } });
  Object.defineProperty(doc, "strokeColor", { enumerable: true, configurable: true,
    get: function () { return doc.chars ? charsFirst("stroke") : docStroke; },
    set: function (v) {
      if (doc.chars) { charsPaint(0, doc.chars.length, "stroke", v); return; }
      docStroke = v;
    } });
  function charsRangeAttrs(range, start, end) {
    var keys = ["fill", "stroke"], ki, k, cap;
    for (ki = 0; ki < keys.length; ki += 1) {
      k = keys[ki];
      cap = k.charAt(0).toUpperCase() + k.slice(1);
      (function (key, name) {
        Object.defineProperty(range, key + "Color", { enumerable: true, configurable: true,
          get: function () { return charsSpan(start, end, key).color; },
          set: function (v) { charsPaint(start, end, key, v); } });
        Object.defineProperty(range, "apply" + name, { enumerable: true, configurable: true,
          get: function () { return charsSpan(start, end, key).applied; },
          set: function (v) { charsApply(start, end, key, v); } });
      })(k, cap);
    }
  }
  Object.defineProperty(doc, "fontObject", {get: function () {return {postScriptName: doc.font};}, set: function(font) {doc.font = font.postScriptName;}});
  // Native TextDocument caps (documented, AE 24.0+): allCaps/smallCaps are
  // read-only views of fontCapsOption; writing them throws.
  var docCaps = FontCapsOption.FONT_NORMAL_CAPS;
  Object.defineProperty(doc, "fontCapsOption", {get: function () { return docCaps; }, set: function (value) { docCaps = value; }});
  Object.defineProperty(doc, "allCaps", {get: function () { return docCaps === FontCapsOption.FONT_ALL_CAPS; }, set: function () { throw {description: "allCaps is read-only."}; }});
  Object.defineProperty(doc, "smallCaps", {get: function () { return docCaps === FontCapsOption.FONT_SMALL_CAPS; }, set: function () { throw {description: "smallCaps is read-only."}; }});
  // Native characterRange(start, end): 0-based start, exclusive end; a span
  // past the text throws (AE 26.5.4). Patched ranges are recorded on the doc.
  // With doc.chars set, a range reads a colour only when every character in it
  // agrees (undefined when mixed or absent) and writes exactly its characters.
  doc.ranges = [];
  doc.characterRange = function (start, end) {
    if (end === undefined) end = start + 1;
    if (typeof start !== "number" || start < 0 || end < start || end > doc.text.length)
      throw {description: "Character index range is outside of TextDocument bounds."};
    var range = {characterStart: start, characterEnd: end, fontCapsOption: docCaps};
    if (doc.chars) {
      charsRangeAttrs(range, start, end);
    } else {
      range.fillColor = doc.fillColor;
      range.applyFill = doc.applyFill;
      range.strokeColor = doc.strokeColor;
      range.applyStroke = doc.applyStroke;
    }
    doc.ranges.push(range);
    return range;
  };
  // leading reads 0 while autoLeading is on; a leading write turns auto leading off.
  var docAutoLeading = true, docLeading = 0;
  Object.defineProperty(doc, "autoLeading", {get: function () { return docAutoLeading; }, set: function (value) { docAutoLeading = !!value; }});
  Object.defineProperty(doc, "leading", {get: function () { return docAutoLeading ? 0 : docLeading; }, set: function (value) { docLeading = value; docAutoLeading = false; }});
  layer.sourceText = nativeProperty(doc, "text"); layer.root = shapeRoot(layer); layer.effects = effectParade(layer); layer.masks = maskParade(layer);
  // Stage 17 item 5 (D28): text layers carry an animator parade under ADBE Text Properties.
  if (layer instanceof TextLayer) layer.animators = animatorParade(layer);
  // Generic enumeration for key retiming: Marker, Transform, Text. Shape
  // contents enumerate as an empty group here; native suites cover them.
  function group(type, members, name, matchName) { var g = {propertyType: type, name: name, numProperties: members.length, property: function(i) { return members[i-1]; }}; if (matchName) g.matchName = matchName; return g; }
  var marker = nativeProperty(0, "marker"); marker.matchName = "ADBE Marker";
  // Animators enumerate only once an Expression selector exists: the range
  // selector stub is not walkable.
  function expressionAnimators() { return layer.animators ? layer.animators.nodes.filter(function (node) { return node.selectors.some(function (sel) { return !!sel.amount; }); }) : []; }
  function topLevel() { var list = [marker, group(PropertyType.NAMED_GROUP, Object.values(layer.transforms), "Transform", "ADBE Transform Group")]; if (layer instanceof TextLayer) list.push(group(PropertyType.NAMED_GROUP, expressionAnimators().length ? [layer.sourceText, layer.animators] : [layer.sourceText], "Text", "ADBE Text Properties")); if (layer.masks.nodes.length) list.push(layer.masks); list.push(group(PropertyType.INDEXED_GROUP, [], "Contents", "ADBE Root Vectors Group")); if (layer.effects.nodes.length) list.push(layer.effects); return list; }
  Object.defineProperty(layer, "numProperties", {get: function() { return topLevel().length; }});
  layer.marker = marker;
  layer.property = function(name) { if (typeof name === "number") return topLevel()[name-1] || null; if (name === "ADBE Marker") return marker; if (name === "ADBE Time Remapping") return layer.canSetTimeRemapEnabled ? remapView() : null; if (name === "ADBE Transform Group") return {property: function(key) {return layer.transforms[key] || null;}}; if (name === "ADBE Text Properties") return {property: function(key) { if (key === "ADBE Text Document") return layer.sourceText; if (key === "ADBE Text Animators") return layer.animators || null; return null; }}; if (name === "ADBE Root Vectors Group") return layer.root; if (name === "ADBE Effect Parade") return layer.effects; if (name === "ADBE Mask Parade") return layer.masks; return null; };
  layer.sourceRectAtTime = function () { return {left:0, top:0, width:100, height:100}; };
  layer.setParentWithJump = function (parent) { write("parent"); parentLayer = parent; };
  layer.remove = function () { write("delete"); allLayers.splice(allLayers.indexOf(layer), 1); };
  layer.moveBefore = function (other) { write("order:before"); allLayers.splice(allLayers.indexOf(layer), 1); allLayers.splice(allLayers.indexOf(other), 0, layer); };
  layer.moveAfter = function (other) { write("order:after"); allLayers.splice(allLayers.indexOf(layer), 1); allLayers.splice(allLayers.indexOf(other) + 1, 0, layer); };
  layer.duplicate = function() {
    write('duplicate'); var copy=makeLayer(type), name=layer.name, comment=layer.comment;
    ['enabled','parent','threeDLayer','nullLayer','stretch','source','isNameSet'].forEach(function(key){if(key in layer)copy[key]=layer[key];});
    if (layer.locked) copy.locked = true;
    copy.fixtureTiming(layer.startTime,layer.inPoint,layer.outPoint);
    Object.keys(layer.transforms).forEach(function(key){copy.transforms[key]=layer.transforms[key].fixtureClone();});
    copy.sourceText=layer.sourceText.fixtureClone();
    copyVectorNodes(layer.root.groups).forEach(function(node){copy.root.groups.push(node);});
    layer.masks.nodes.forEach(function(node){copy.masks.nodes.push(copyMaskNode(node));});
    if (layer.animators && copy.animators) copyAnimatorNodesForClone(layer.animators.nodes).forEach(function(node){copy.animators.nodes.push(node);});
    Object.defineProperty(copy,'name',{get:function(){return name;},set:function(value){write('duplicate:name');name=value;}});
    Object.defineProperty(copy,'comment',{get:function(){return comment;},set:function(value){write('duplicate:comment');comment=value;}});
    allLayers.forEach(function(other){other.selected=false;});copy.selected=true;
    allLayers.splice(allLayers.indexOf(layer),0,copy);return copy;
  };
  Object.defineProperty(layer, "index", {configurable: true, get: function() {return allLayers.indexOf(layer)+1;}});
  return layer;
}
comp.layers = {addBoxText: function (box, text) {write("create:boxtext"); var layer = makeLayer("text"); layer.sourceText.value.text = text === undefined ? "" : text; layer.boxSize = box.slice(0); allLayers.forEach(function(l) {l.selected=false;}); allLayers.unshift(layer); return layer;}, addText: function (text) {write("create:text"); var layer = makeLayer("text"); layer.sourceText.value.text = text; allLayers.forEach(function(l) {l.selected=false;}); allLayers.unshift(layer); return layer;}, addShape: function () {write("create:shape"); var layer=makeLayer("shape"); allLayers.forEach(function(l) {l.selected=false;}); allLayers.unshift(layer); return layer;}};
comp.layers.addNull = function(duration) {
  write('create:null'); var layer = makeLayer('null'); layer.source = nativeSource('Null', [100,100], [1,0,0], comp.pixelAspect);
  layer.transforms['ADBE Opacity'].value = 0; layer.outPoint = duration;
  allLayers.forEach(function(l) {l.selected=false;}); allLayers.unshift(layer); return layer;
};
comp.layers.addSolid = function(fill, name, width, height, pixelAspect, duration) {
  write('create:solid'); var layer = makeLayer('footage'); layer.source = nativeSource(name, [width,height], fill, pixelAspect);
  layer.canSetCollapseTransformation = true;
  layer.transforms['ADBE Anchor Point'].value = [width/2,height/2,0]; layer.outPoint = duration;
  allLayers.forEach(function(l) {l.selected=false;}); allLayers.unshift(layer); return layer;
};
comp.layer = function (i) {return allLayers[i-1];};
app.project.items = {addComp: function (name, width, height, pixelAspect, duration, frameRate) { write("addComp"); return nativeComp(name, width, height, pixelAspect, duration, frameRate); },
  addFolder: function (name) { write("addFolder"); var folder = new FolderItem(); folder.id = nextItemId++; folder.name = name; folder.comment = ""; folder.parentFolder = rootFolder; nativeItems.push(folder); app.project.numItems = nativeItems.length; return folder; }};
app.project.importFile = function (options) {
  write("import");
  var known = stubFiles[options.file.fsName] || {};
  var baseName = options.file.fsName.split("\\\\").pop();
  if (
    options.importAs === ImportAsType.COMP ||
    options.importAs === ImportAsType.COMP_CROPPED_LAYERS
  ) {
    var impComp = nativeComp(
      baseName.replace(/\\.[^.]+$/, ""),
      known.width || 1920,
      known.height || 1080,
      1,
      known.duration || 10,
      known.frameRate || 30
    );
    var auxFolder = new FolderItem();
    auxFolder.id = nextItemId++;
    auxFolder.name = impComp.name + " Layers";
    auxFolder.comment = "";
    var auxFolderParent = rootFolder;
    Object.defineProperty(auxFolder, "parentFolder", {
      get: function () {
        return auxFolderParent;
      },
      set: function (value) {
        auxFolderParent = value;
        if (known.reorderOnReparent) {
          var idx = nativeItems.indexOf(auxFolder);
          if (idx >= 0) {
            nativeItems.splice(idx, 1);
            nativeItems.push(auxFolder);
          }
        }
      }
    });
    nativeItems.push(auxFolder);
    var itemParent = auxFolder;
    if (known.nestedFolder) {
      var subFolder = new FolderItem();
      subFolder.id = nextItemId++;
      subFolder.name = known.nestedFolder;
      subFolder.comment = "";
      subFolder.parentFolder = auxFolder;
      nativeItems.push(subFolder);
      itemParent = subFolder;
    }
    var auxItem = new FootageItem();
    auxItem.id = nextItemId++;
    auxItem.name = "Layer 1";
    auxItem.width = known.width || 1920;
    auxItem.height = known.height || 1080;
    auxItem.hasVideo = true;
    auxItem.hasAudio = false;
    auxItem.frameRate = 0;
    auxItem.frameDuration = 0;
    auxItem.duration = 0;
    auxItem.comment = "";
    auxItem.parentFolder = itemParent;
    auxItem.mainSource = new FileSource();
    auxItem.mainSource.file = options.file;
    auxItem.mainSource.isStill = true;
    nativeItems.push(auxItem);
    var lyr = makeLayer("footage");
    lyr.source = auxItem;
    lyr.containingComp = impComp;
    impComp.nativeLayers.push(lyr);
    otherLayers.push(lyr);
    app.project.numItems = nativeItems.length;
    return impComp;
  }
  var item = new FootageItem();
  item.id = nextItemId++;
  item.name = baseName;
  item.width = known.width !== undefined ? known.width : 1920;
  item.height = known.height !== undefined ? known.height : 1080;
  item.hasVideo = known.hasVideo !== undefined ? known.hasVideo : true;
  item.hasAudio = known.hasAudio !== undefined ? known.hasAudio : false;
  item.frameRate = options.sequence ? (known.frameRate || 30) : (known.frameRate || 0);
  item.frameDuration = item.frameRate > 0 ? 1 / item.frameRate : 0;
  item.duration = options.sequence ? (known.duration || 3 / (item.frameRate || 30)) : (known.duration || 0);
  item.comment = "";
  item.usedIn = [];
  item.footageMissing = false;
  item.parentFolder = rootFolder;
  // D35: keep the file so the host can read the source extension (vector footage).
  item.file = options.file;
  var src = new FileSource();
  src.file = options.file;
  src.isStill = options.sequence ? false : (known.isStill !== undefined ? known.isStill : item.duration === 0);
  src.conformFrameRate = item.frameRate;
  item.mainSource = src;
  item.replace = function (newFile) {
    write("replaceFootage");
    var repl = stubFiles[newFile.fsName] || {};
    // AE 26.5 probe: replace renames the item only while it still carries its
    // file's name; an item with a custom name keeps it.
    if (item.name === decodeURI(item.mainSource.file.name)) item.name = decodeURI(newFile.name);
    item.mainSource.file = newFile;
    if (repl.width !== undefined) item.width = repl.width;
    if (repl.height !== undefined) item.height = repl.height;
    if (repl.hasVideo !== undefined) item.hasVideo = repl.hasVideo;
    if (repl.hasAudio !== undefined) item.hasAudio = repl.hasAudio;
    item.mainSource.isStill = repl.isStill !== undefined ? repl.isStill : true;
  };
  item.replaceWithSequence = function (newFile) {
    write("replaceFootageSequence");
    if (item.name === decodeURI(item.mainSource.file.name)) item.name = decodeURI(newFile.name);
    item.mainSource.file = newFile;
    item.mainSource.isStill = false;
  };
  nativeItems.push(item);
  app.project.numItems = nativeItems.length;
  return item;
};
// D35: the two whitelisted Layer > Create commands. Ids match what AE 26.5
// reports in the wild (logged via menuLookups for the tests); any other name
// returns 0 like a localized AE.
app.findMenuCommandId = function (name) {
  menuLookups.push(name);
  if (name === "Create Shapes from Text") return 3781;
  if (name === "Create Shapes from Vector Layer") return 3973;
  return 0;
};
app.activeViewer = { setActive: function () { write("viewer:setActive"); } };
// Acts on the selected layers of the active viewer's comp, like AE's menu
// commands: the convert commands insert one shape layer directly above each
// selected text/vector-footage layer, named "<source> Outlines", and turn the
// source's video switch off.
app.executeCommand = function (id) {
  write("command:" + id);
  if (id !== 3781 && id !== 3973) throw { description: "Unknown command " + id };
  var active = app.project.activeItem, layers, selected, i, layer, out;
  if (!active || !(active instanceof CompItem)) throw { description: "No active comp viewer" };
  layers = active.nativeLayers ? active.nativeLayers : allLayers;
  selected = active.selectedLayers.slice(0);
  for (i = 0; i < selected.length; i += 1) {
    layer = selected[i];
    if (!(layer instanceof TextLayer) && !(layer.source instanceof FootageItem)) continue;
    out = makeLayer("shape");
    out.name = layer.name + " Outlines";
    out.comment = "";
    out.containingComp = active;
    layers.splice(layers.indexOf(layer), 0, out);
    layer.enabled = false;
  }
  active.selectedLayers.forEach(function (l) { l.selected = false; });
};
comp.layers.add = function (item) {
  write("create:footage");
  var layer = makeLayer(item instanceof CompItem ? "precomp" : "footage");
  layer.source = item;
  if (!(item instanceof CompItem) && item.duration > 0) layer.canSetTimeRemapEnabled = true;
  if (item instanceof CompItem || item.hasVideo !== false)
    layer.transforms["ADBE Anchor Point"].value = [(item.width || 0) / 2, (item.height || 0) / 2, 0];
  // D34: item.usedIn tracks the comps using the item, like AE.
  if (item.usedIn && item.usedIn.indexOf(comp) < 0) item.usedIn.push(comp);
  allLayers.forEach(function (l) { l.selected = false; });
  allLayers.unshift(layer);
  return layer;
};
// Moves all attributes: same objects, new native IDs, stack order kept.
comp.layers.precompose = function (indices, name, moveAll) {
  write("precompose");
  if (moveAll !== true) {
    // Leave all attributes: the single layer stays and becomes the precomp layer
    // of a new comp holding a plain copy of its source (AE 26.5 semantics).
    if (indices.length !== 1) throw {description: "Leave attributes requires one layer"};
    var kept = allLayers[indices[0] - 1];
    if (!kept || (kept.fixtureType !== "footage" && kept.fixtureType !== "precomp"))
      throw {description: "Leave attributes requires a layer source"};
    var keptNested = nativeComp(name, comp.width, comp.height, comp.pixelAspect, comp.duration, comp.frameRate);
    keptNested.comment = comp.comment || "";
    var innerCopy = makeLayer(kept.fixtureType);
    innerCopy.source = kept.source;
    innerCopy.containingComp = keptNested;
    keptNested.nativeLayers.push(innerCopy);
    otherLayers.push(innerCopy);
    kept.source = keptNested;
    kept.fixtureType = "precomp";
    // The kept layer is a comp layer now, so AE offers Time Remapping on it.
    kept.canSetTimeRemapEnabled = true;
    return keptNested;
  }
  var moved = indices.map(function (i) { return allLayers[i - 1]; }), at = Math.min.apply(null, indices) - 1;
  var nested = nativeComp(name, comp.width, comp.height, comp.pixelAspect, comp.duration, comp.frameRate);
  nested.comment = comp.comment || ""; // AE copies the original comp comment (probe-verified).
  moved.forEach(function (layer) { allLayers.splice(allLayers.indexOf(layer), 1); layer.id = nextLayerId++; layer.containingComp = nested; nested.nativeLayers.push(layer); otherLayers.push(layer); });
  var container = makeLayer("precomp"); container.source = nested; container.name = name; container.comment = "";
  container.transforms["ADBE Anchor Point"].value = [comp.width / 2, comp.height / 2, 0];
  container.transforms["ADBE Position"].value = [comp.width / 2, comp.height / 2, 0];
  allLayers.forEach(function (l) { l.selected = false; }); container.selected = true; allLayers.splice(at, 0, container);
  return nested;
};
Object.defineProperty(comp, "numLayers", {get: function() {return allLayers.length;}});
comp.openInViewer = function () { app.project.activeItem = comp; return null; };
Object.defineProperty(comp, "selectedLayers", {get: function() {return allLayers.filter(function(l) {return l.selected;});}});
var user = makeLayer("text"); user.name="User artwork"; user.comment="Never change this"; user.id = 431; allLayers.push(user);
comp.markerProperty = nativeProperty(0, "compmarker"); comp.markerProperty.matchName = "ADBE Marker";
var $ = {global:{}};
`;
