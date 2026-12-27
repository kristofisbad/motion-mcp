// AutoCarousel v11 shared host code (ExtendScript ES3): ownership, metadata,
// and the rig lifecycle. Expressions live in Carousel3D.jsx and
// Carousel2D.jsx; the math in js/carouselMath.js; the effect schema in
// js/carouselSchema.js.
var AC_VERSION = 11;
var AC_META_PREFIX = "AC11|";
var AC_META_END = "|END";
var AC_EXPR_PREFIX = "// AutoCarousel:v11:id=";
var AC_MARKER_PREFIX = "AC11:";
var AC_INSTANCE_COUNTER = 0;
var AC_MIN_CARDS = 4;
var AC_BAKE_POSITION_TOLERANCE = 0.5;
var AC_BAKE_VALUE_TOLERANCE = 0.1;
// AE rejects a nested beginUndoGroup ("Undo group mismatch"). One depth
// counter on $.global is shared by every script in this engine, so only the
// outermost begin/end pair reaches AE, even when a Motion MCP batch already
// holds a group. Idea from meszmate/rebound (MIT).
function acUndoBegin(name) {
    var depth = $.global.__aeUndoDepth || 0;
    if (depth === 0) app.beginUndoGroup(name);
    $.global.__aeUndoDepth = depth + 1;
}

function acUndoEnd() {
    var depth = ($.global.__aeUndoDepth || 1) - 1;
    $.global.__aeUndoDepth = depth;
    if (depth === 0) app.endUndoGroup();
}

function acTrim(value) {
    return String(value === undefined || value === null ? "" : value).replace(/^\s+|\s+$/g, "");
}

function acEscExpr(value) {
    return String(value).replace(/\\/g, "\\\\").replace(/\"/g, "\\\"").replace(/[\r\n]/g, " ");
}

function acNumber(value, fallback, minimum, maximum) {
    var parsed = value === "" || value === null || value === undefined ? fallback : Number(value);
    if (isNaN(parsed) || !isFinite(parsed)) parsed = fallback;
    if (minimum !== undefined && parsed < minimum) parsed = minimum;
    if (maximum !== undefined && parsed > maximum) parsed = maximum;
    return parsed;
}

// ---------------------------------------------------------------------------
// Metadata stored in layer comments: AC11|key=value|...|sum=N|END

function acEncodeMetadata(value) {
    var text = String(value === undefined || value === null ? "" : value);
    var result = "";
    for (var i = 0; i < text.length; i++) {
        var code = text.charCodeAt(i);
        var charValue = text.charAt(i);
        if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) ||
                (code >= 97 && code <= 122) || charValue === "_" ||
                charValue === "-" || charValue === ".") {
            result += charValue;
        } else {
            var hex = code.toString(16).toUpperCase();
            while (hex.length < 4) hex = "0" + hex;
            result += "%" + hex;
        }
    }
    return result;
}

function acDecodeMetadata(value) {
    return String(value || "").replace(/%([0-9A-Fa-f]{4})/g, function (match, hex) {
        return String.fromCharCode(parseInt(hex, 16));
    });
}

function acMetadataChecksum(value) {
    var hash = 5381;
    for (var i = 0; i < value.length; i++) hash = ((hash * 33) + value.charCodeAt(i)) % 2147483647;
    return String(hash);
}

function acValidateInstanceId(value) {
    var id = String(value || "");
    if (!/^ac_[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid AutoCarousel instance ID.");
    return id;
}

function acBuildManagedComment(instanceId, mode, shape, role, details) {
    var id = acValidateInstanceId(instanceId);
    var data = details || {};
    var fields = [
        "id=" + acEncodeMetadata(id),
        "mode=" + acEncodeMetadata(mode),
        "shape=" + acEncodeMetadata(shape),
        "role=" + acEncodeMetadata(role)
    ];
    var optional = ["slot", "seed", "original3D"];
    for (var i = 0; i < optional.length; i++) {
        if (data[optional[i]] !== undefined) fields.push(optional[i] + "=" + acEncodeMetadata(data[optional[i]]));
    }
    var body = fields.join("|");
    return AC_META_PREFIX + body + "|sum=" + acMetadataChecksum(body) + AC_META_END;
}

function acMetadataBounds(comment) {
    var text = String(comment || "");
    var starts = [];
    var offset = 0;
    while (offset < text.length) {
        var start = text.indexOf(AC_META_PREFIX, offset);
        if (start === -1) break;
        var before = start === 0 ? " " : text.charAt(start - 1);
        if (/\s/.test(before)) starts.push(start);
        offset = start + AC_META_PREFIX.length;
    }
    if (starts.length !== 1) return {present: starts.length > 0, duplicate: starts.length > 1};
    var end = text.indexOf(AC_META_END, starts[0]);
    if (end === -1) return {present: true, valid: false};
    return {present: true, valid: true, start: starts[0], end: end + AC_META_END.length};
}

function acReadMetadata(comment) {
    var bounds = acMetadataBounds(comment);
    if (!bounds.present || !bounds.valid || bounds.duplicate) return {present: !!bounds.present, valid: false, duplicate: !!bounds.duplicate, data: {}};
    var token = String(comment).substring(bounds.start + AC_META_PREFIX.length, bounds.end - AC_META_END.length);
    var pieces = token.split("|");
    var data = {};
    var bodyParts = [];
    var checksum = "";
    for (var i = 0; i < pieces.length; i++) {
        var equals = pieces[i].indexOf("=");
        if (equals < 1) return {present: true, valid: false, data: {}};
        var key = pieces[i].substring(0, equals);
        var value = pieces[i].substring(equals + 1);
        if (key === "sum") checksum = value;
        else {
            if (data[key] !== undefined) return {present: true, valid: false, data: {}};
            data[key] = acDecodeMetadata(value);
            bodyParts.push(pieces[i]);
        }
    }
    var valid = checksum === acMetadataChecksum(bodyParts.join("|")) &&
        /^ac_[A-Za-z0-9_-]+$/.test(data.id || "") &&
        (data.mode === "3D" || data.mode === "2D") &&
        acContains(AC_SHAPES[data.mode], data.shape) &&
        (data.role === "Controller" || (data.role === "Card" && /^[0-9]+$/.test(data.slot || "") && /^[0-9]+$/.test(data.seed || "")));
    return {present: true, valid: valid, duplicate: false, data: data, start: bounds.start, end: bounds.end};
}

function acAppendMetadata(comment, token) {
    var text = acTrim(comment || "");
    return text ? text + " " + token : token;
}

function acRemoveMetadata(comment, expectedInstanceId) {
    var text = String(comment || "");
    var info = acReadMetadata(text);
    if (!info.valid || (expectedInstanceId && info.data.id !== expectedInstanceId)) return text;
    var start = info.start;
    var end = info.end;
    if (start > 0 && /\s/.test(text.charAt(start - 1))) start--;
    else if (end < text.length && /\s/.test(text.charAt(end))) end++;
    return text.substring(0, start) + text.substring(end);
}

function acReplaceMetadata(layer, token) {
    var info = acReadMetadata(layer.comment);
    var stripped = info.valid ? acRemoveMetadata(layer.comment, info.data.id) : layer.comment;
    layer.comment = acAppendMetadata(stripped, token);
}

// ---------------------------------------------------------------------------
// Ownership: expression tag, controller marker, and lookups.

function acExpressionTag(instanceId) {
    return AC_EXPR_PREFIX + acValidateInstanceId(instanceId);
}

function acIsOwnedExpression(expression, instanceId) {
    if (!expression) return false;
    if (!/^ac_[A-Za-z0-9_-]+$/.test(String(instanceId || ""))) return false;
    var parsed = rigStackParse(expression);
    if (!parsed) return false;
    var expected = acExpressionTag(instanceId) + " begin";
    for (var i = 0; i < parsed.blocks.length; i++) {
        if (parsed.blocks[i].owner === "AutoCarousel" && parsed.blocks[i].header === expected) return true;
    }
    return false;
}

function acIsProxRigOnlyStack(expression) {
    if (!expression) return false;
    var parsed = rigStackParse(expression);
    if (!parsed || parsed.blocks.length === 0) return false;
    for (var i = 0; i < parsed.blocks.length; i++) {
        if (parsed.blocks[i].owner !== "ProxRig") return false;
    }
    return true;
}

function acCardHasProxRig(layer, mode) {
    var names = mode === "3D" ?
        ["ADBE Position", "ADBE Orientation", "ADBE Rotate Z", "ADBE Scale", "ADBE Opacity"] :
        ["ADBE Position", "ADBE Rotate Z", "ADBE Scale", "ADBE Opacity"];
    for (var i = 0; i < names.length; i++) {
        var property = acLayerTransformProperty(layer, names[i]);
        if (!property || !property.expression) continue;
        var parsed = rigStackParse(property.expression);
        if (!parsed) continue;
        for (var b = 0; b < parsed.blocks.length; b++) {
            if (parsed.blocks[b].owner === "ProxRig") return true;
        }
    }
    return false;
}

function acControllerMarker(instanceId) {
    return AC_MARKER_PREFIX + acValidateInstanceId(instanceId) + ":Controller";
}

function acMarkerProperty(layer) {
    try { return layer.property("ADBE Marker"); } catch (error) { return null; }
}

function acSetControllerMarker(layer, instanceId) {
    var markers = acMarkerProperty(layer);
    if (!markers) throw new Error("The controller cannot store ownership markers.");
    var marker = new MarkerValue("");
    marker.setParameters({AutoCarousel: acControllerMarker(instanceId)});
    markers.setValueAtTime(0, marker);
}

function acIsControllerMarkerValue(markerValue, expected) {
    if (!markerValue) return false;
    try {
        var params = markerValue.getParameters();
        if (params && params.AutoCarousel === expected) return true;
    } catch (error) {}
    return markerValue.comment === expected;
}

function acHasControllerMarker(layer, instanceId) {
    var markers = acMarkerProperty(layer);
    if (!markers) return false;
    var expected = acControllerMarker(instanceId);
    for (var i = 1; i <= markers.numKeys; i++) {
        try { if (acIsControllerMarkerValue(markers.keyValue(i), expected)) return true; } catch (error) {}
    }
    return false;
}

function acClearControllerMarker(layer, instanceId) {
    var markers = acMarkerProperty(layer);
    if (!markers) return;
    var expected = acControllerMarker(instanceId);
    for (var i = markers.numKeys; i >= 1; i--) {
        try { if (acIsControllerMarkerValue(markers.keyValue(i), expected)) markers.removeKey(i); } catch (error) {}
    }
}

// Finds the controller by its marker; tries the index it had when the
// expression was written first, then scans the comp.
function acBuildControllerLookup(instanceId, indexHint) {
    var marker = acEscExpr(acControllerMarker(instanceId));
    return "function acIsCtrl(l) {\n" +
        "    for (var k = 1; k <= l.marker.numKeys; k++) {\n" +
        "        var m = l.marker.key(k);\n" +
        "        try { if (m.parameters[\"AutoCarousel\"] == \"" + marker + "\") return true; } catch (e) {}\n" +
        "        if (m.comment == \"" + marker + "\") return true;\n" +
        "    }\n" +
        "    return false;\n" +
        "}\n" +
        "var ctrl = null;\n" +
        "try { var acHint = thisComp.layer(" + Math.max(1, Math.round(acNumber(indexHint, 1))) + "); if (acIsCtrl(acHint)) ctrl = acHint; } catch (acHintError) {}\n" +
        "for (var aci = 1; aci <= thisComp.numLayers && ctrl === null; aci++) if (acIsCtrl(thisComp.layer(aci))) ctrl = thisComp.layer(aci);\n" +
        "if (ctrl === null) throw new Error(\"AutoCarousel controller missing\");\n";
}

// Source of the shared math. Each card expression embeds only the functions
// it uses (and what they call), which keeps expressions small: AE stores,
// compiles, and rereads every expression's text.
var AC_MATH_DEPENDENCIES = {
    acmSlot: [], acmWeight: [], acmRandom: [], acmAdd: [], acmSub: [], acmMul: [], acmDot: [], acmCross: [],
    acmNorm: [], acmRotate: [], acmEuler: [], acmBlend: [], acmEdgeFade: [], acmRandomScale: ["acmRandom"],
    acmShape: ["acmSlot", "acmNorm"],
    acmPathTable: ["acmAdd", "acmMul", "acmSub", "acmDot"],
    acmPathAt: ["acmAdd", "acmSub", "acmMul", "acmNorm"],
    acmFrame: ["acmNorm", "acmDot", "acmSub", "acmMul", "acmCross"],
    acmCameraFrame: ["acmNorm", "acmSub", "acmDot", "acmCross"],
    acmFaceEye: ["acmDot", "acmMul", "acmSub"],
    acmToParent: ["acmNorm", "acmSub", "acmMul", "acmDot", "acmCross"]
};
function acMathFunction(name) {
    var functions = {acmSlot: acmSlot, acmWeight: acmWeight, acmRandom: acmRandom, acmAdd: acmAdd, acmSub: acmSub, acmMul: acmMul, acmDot: acmDot, acmCross: acmCross, acmNorm: acmNorm, acmRotate: acmRotate, acmShape: acmShape, acmPathTable: acmPathTable, acmPathAt: acmPathAt, acmFrame: acmFrame, acmCameraFrame: acmCameraFrame, acmFaceEye: acmFaceEye, acmToParent: acmToParent, acmEuler: acmEuler, acmBlend: acmBlend, acmEdgeFade: acmEdgeFade, acmRandomScale: acmRandomScale};
    if (typeof functions[name] !== "function") throw new Error("Carousel math is missing " + name + ".");
    return functions[name];
}
// Function source without comment lines and indentation (the math has no
// multi-line strings), so it costs less text in every expression.
function acCompactSource(fn) {
    return fn.toString().replace(/\n[ \t]*\/\/[^\n]*/g, "").replace(/\n[ \t]+/g, "\n");
}
function acMathSource(names) {
    var included = {};
    var order = [];
    function include(name) {
        if (included[name]) return;
        included[name] = true;
        var deps = AC_MATH_DEPENDENCIES[name];
        if (!deps) throw new Error("Unknown carousel math function " + name + ".");
        for (var i = 0; i < deps.length; i++) include(deps[i]);
        order.push(acCompactSource(acMathFunction(name)));
    }
    for (var n = 0; n < names.length; n++) include(names[n]);
    return order.join("\n");
}

// After Effects refuses to change a locked layer's comment or order, or to
// remove it. Actions on a rig unlock its layers and lock them again after.
function acUnlockLayers(layers) {
    var unlocked = [];
    for (var i = 0; i < layers.length; i++) {
        if (!layers[i].locked) continue;
        layers[i].locked = false;
        unlocked.push(layers[i]);
    }
    return unlocked;
}

function acLockLayers(layers) {
    for (var i = 0; i < layers.length; i++) try { layers[i].locked = true; } catch (removedError) {}
}

function acLayerTransformProperty(layer, matchName) {
    try {
        var transform = layer.property("ADBE Transform Group");
        return transform ? transform.property(matchName) : null;
    } catch (error) { return null; }
}

function acEffects(layer) {
    try { return layer.property("ADBE Effect Parade"); } catch (error) { return null; }
}

function acRigEffect(controller, mode, shape) {
    var effects = acEffects(controller);
    if (!effects) return null;
    var expected = acEffectMatchName(mode, shape);
    var found = null;
    for (var i = 1; i <= effects.numProperties; i++) {
        if (effects.property(i).matchName === expected) {
            if (found) return null;
            found = effects.property(i);
        }
    }
    return found;
}

function acGenerateInstanceId(comp) {
    var id;
    do {
        AC_INSTANCE_COUNTER++;
        id = "ac_" + new Date().getTime() + "_" + AC_INSTANCE_COUNTER;
    } while (comp && acFindControllerById(comp, id));
    return id;
}

function acFindControllerById(comp, instanceId) {
    if (!comp) return null;
    for (var i = 1; i <= comp.numLayers; i++) {
        var layer = comp.layer(i);
        var info = acReadMetadata(layer.comment);
        if (info.valid && info.data.id === instanceId && info.data.role === "Controller" && acHasControllerMarker(layer, instanceId)) return layer;
    }
    return null;
}

// Owned cards in carousel order (by slot).
function acOwnedCards(comp, instanceId) {
    var cards = [];
    for (var i = 1; i <= comp.numLayers; i++) {
        var info = acReadMetadata(comp.layer(i).comment);
        if (info.valid && info.data.id === instanceId && info.data.role === "Card") cards.push({layer: comp.layer(i), slot: Number(info.data.slot)});
    }
    cards.sort(function (a, b) { return a.slot - b.slot; });
    var layers = [];
    for (var j = 0; j < cards.length; j++) layers.push(cards[j].layer);
    return layers;
}

function acControllerIdentityCounts(comp, instanceId) {
    var metadataCount = 0;
    var markerCount = 0;
    for (var i = 1; i <= comp.numLayers; i++) {
        var layer = comp.layer(i);
        var metadata = acReadMetadata(layer.comment);
        if (metadata.valid && metadata.data.id === instanceId && metadata.data.role === "Controller") metadataCount++;
        if (acHasControllerMarker(layer, instanceId)) markerCount++;
    }
    return {metadata: metadataCount, markers: markerCount};
}

// 3D cards keep their own X/Y/Z Rotation; the rig's card rotation is folded
// into Orientation.
function acControlledProperties(layer, mode) {
    var names = mode === "3D" ?
        ["ADBE Position", "ADBE Orientation", "ADBE Scale", "ADBE Opacity"] :
        ["ADBE Position", "ADBE Rotate Z", "ADBE Scale", "ADBE Opacity"];
    var result = [];
    for (var i = 0; i < names.length; i++) {
        var property = acLayerTransformProperty(layer, names[i]);
        if (property) result.push(property);
    }
    return result;
}

function acCardsAreLive(cards, instanceId, mode, shape) {
    if (cards.length < AC_MIN_CARDS) return false;
    for (var i = 0; i < cards.length; i++) {
        var metadata = acReadMetadata(cards[i].comment);
        if (!metadata.valid || metadata.data.mode !== mode || metadata.data.shape !== shape || Number(metadata.data.slot) !== i) return false;
        if (mode === "3D" && !cards[i].threeDLayer) return false;
        var properties = acControlledProperties(cards[i], mode);
        if (properties.length !== 4) return false;
        for (var p = 0; p < properties.length; p++) {
            if (!acIsOwnedExpression(properties[p].expression, instanceId) || properties[p].expressionEnabled === false) return false;
        }
    }
    return true;
}

function acRigIsHealthy(comp, controller, data, cards) {
    var identity = acControllerIdentityCounts(comp, data.id);
    var effect = acRigEffect(controller, data.mode, data.shape);
    return identity.metadata === 1 && identity.markers === 1 && acHasControllerMarker(controller, data.id) &&
        effect !== null && effect.numProperties === acSchema(data.mode, data.shape).length + 1 &&
        acCardsAreLive(cards, data.id, data.mode, data.shape);
}

// Every v11 rig in the comp, for the panel. One pass over the layers (the
// panel asks on every click); mutations still run the full acRigIsHealthy.
function acFindManagedCarousels(comp) {
    var result = [];
    if (!comp) return result;
    var controllers = [];
    var cardsById = {};
    var controllerCount = {};
    for (var i = 1; i <= comp.numLayers; i++) {
        var layer = comp.layer(i);
        var info = acReadMetadata(layer.comment);
        if (!info.valid) continue;
        var id = info.data.id;
        if (info.data.role === "Controller") {
            controllers.push({layer: layer, data: info.data});
            controllerCount[id] = (controllerCount[id] || 0) + 1;
        } else {
            if (!cardsById[id]) cardsById[id] = [];
            cardsById[id].push({layer: layer, slot: Number(info.data.slot)});
        }
    }
    for (var c = 0; c < controllers.length; c++) {
        var controller = controllers[c].layer;
        var data = controllers[c].data;
        var entries = cardsById[data.id] || [];
        entries.sort(function (x, y) { return x.slot - y.slot; });
        var cards = [];
        var list = [];
        var proxRigCards = 0;
        for (var e = 0; e < entries.length; e++) {
            cards.push(entries[e].layer);
            list.push({layerId: entries[e].layer.id, name: entries[e].layer.name});
            if (acCardHasProxRig(entries[e].layer, data.mode)) proxRigCards++;
        }
        var effect = acRigEffect(controller, data.mode, data.shape);
        var healthy = controllerCount[data.id] === 1 && acHasControllerMarker(controller, data.id) &&
            effect !== null && effect.numProperties === acSchema(data.mode, data.shape).length + 1 &&
            acCardsAreLive(cards, data.id, data.mode, data.shape);
        result.push({id: data.id, name: controller.name, mode: data.mode, shape: data.shape, healthy: healthy, cardCount: cards.length, proxRigCards: proxRigCards, cards: list, index: controller.index});
    }
    return result;
}

function acResolveInstance(comp, instanceId) {
    var matches = [];
    for (var i = 1; i <= comp.numLayers; i++) {
        var info = acReadMetadata(comp.layer(i).comment);
        if (info.valid && info.data.id === instanceId && info.data.role === "Controller") matches.push(comp.layer(i));
    }
    if (matches.length !== 1) throw new Error(matches.length ? "Ownership is ambiguous; the rig cannot be changed safely." : "The carousel no longer exists in this composition.");
    var controller = matches[0];
    var meta = acReadMetadata(controller.comment).data;
    var cards = acOwnedCards(comp, instanceId);
    if (!acRigIsHealthy(comp, controller, meta, cards)) throw new Error("This carousel is incomplete and cannot be changed safely.");
    return {id: instanceId, controller: controller, mode: meta.mode, shape: meta.shape, cards: cards, effect: acRigEffect(controller, meta.mode, meta.shape)};
}

// ---------------------------------------------------------------------------
// Context and validation.

function acActiveComp() {
    var comp = app.project ? app.project.activeItem : null;
    if (!comp || !(comp instanceof CompItem)) throw new Error("Open an active composition first.");
    return comp;
}

function acRequireJavaScriptEngine() {
    var engine = "";
    try { engine = String(app.project.expressionEngine); } catch (error) {}
    if (engine.toLowerCase().indexOf("javascript") === -1) throw new Error("Set File > Project Settings > Expressions to JavaScript.");
}

function acIsVisualLayer(layer) {
    if (!layer || layer.locked) return false;
    try { if (layer.nullLayer || layer.adjustmentLayer) return false; } catch (error) {}
    try { if (layer.matchName === "ADBE Camera Layer" || layer.matchName === "ADBE Light Layer") return false; } catch (error2) {}
    var comment = String(layer.comment || "");
    if (acReadMetadata(comment).present || comment.indexOf("AC_META:") !== -1 || /(^|\s)AC[0-9]+\|/.test(comment)) return false;
    var names = ["ADBE Position", "ADBE Orientation", "ADBE Rotate Z", "ADBE Scale", "ADBE Opacity"];
    for (var i = 0; i < names.length; i++) {
        var property = acLayerTransformProperty(layer, names[i]);
        if (property && property.expression) {
            if (property.expression.indexOf("// AutoCarousel:") === 0) return false;
            var parsed = rigStackParse(property.expression);
            if (parsed) {
                for (var b = 0; b < parsed.blocks.length; b++) {
                    if (parsed.blocks[b].owner === "AutoCarousel") return false;
                }
            }
        }
    }
    return true;
}

function acSelectedCards(comp, mode) {
    var selected = comp.selectedLayers || [];
    var cards = [];
    for (var i = 0; i < selected.length; i++) {
        if (!acIsVisualLayer(selected[i])) continue;
        if (mode === "2D" && selected[i].threeDLayer) continue;
        cards.push(selected[i]);
    }
    return cards;
}

function acCaptureSelection(comp) {
    var indexes = [];
    for (var i = 1; i <= comp.numLayers; i++) if (comp.layer(i).selected) indexes.push(comp.layer(i).index);
    return indexes;
}

function acRestoreSelection(comp, indexes) {
    for (var i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
    for (var j = 0; j < indexes.length; j++) if (indexes[j] <= comp.numLayers) comp.layer(indexes[j]).selected = true;
}

function acSameSelection(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

function acSelectOnly(comp, layer) {
    for (var i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
    layer.selected = true;
}

function acUniqueControllerName(comp) {
    var number = 1;
    var used = true;
    while (used) {
        used = false;
        for (var i = 1; i <= comp.numLayers; i++) if (comp.layer(i).name === "Carousel " + number) used = true;
        if (used) number++;
    }
    return "Carousel " + number;
}

// Checks that the transform properties a card needs can take expressions.
function acValidateCardsForExpressions(cards, mode) {
    for (var i = 0; i < cards.length; i++) {
        var names = mode === "3D" ? ["ADBE Position", "ADBE Scale", "ADBE Opacity"] : ["ADBE Position", "ADBE Rotate Z", "ADBE Scale", "ADBE Opacity"];
        if (mode === "3D" && cards[i].threeDLayer) names.push("ADBE Orientation");
        for (var p = 0; p < names.length; p++) {
            var property = acLayerTransformProperty(cards[i], names[p]);
            if (!property) throw new Error("Layer \"" + cards[i].name + "\" lacks a required transform property.");
            if (property.dimensionsSeparated) throw new Error("Layer \"" + cards[i].name + "\" has separated Position dimensions. Turn off Separate Dimensions and try again. Nothing was changed.");
            if (!property.canSetExpression) throw new Error("Layer \"" + cards[i].name + "\" cannot receive expressions.");
            if (property.expression && !acIsProxRigOnlyStack(property.expression)) throw new Error("Layer \"" + cards[i].name + "\" already has a transform expression. Nothing was changed.");
        }
    }
}

function acSetOwnedExpression(property, expression, label, instanceId) {
    if (!property || !property.canSetExpression) throw new Error(label + " cannot receive an expression.");
    if (property.expression && !acIsOwnedExpression(property.expression, instanceId) && !acIsProxRigOnlyStack(property.expression)) throw new Error(label + " already has an expression; AutoCarousel did not overwrite it.");
    var parsed = rigStackParse(expression);
    if (!parsed || parsed.blocks.length !== 1 || parsed.blocks[0].owner !== "AutoCarousel") throw new Error(label + " generated an invalid AutoCarousel expression.");
    var combined = rigStackWith(property.expression, parsed.blocks[0].text);
    if (!combined) throw new Error(label + " already has an expression; AutoCarousel did not overwrite it.");
    property.expression = combined;
    try { property.expressionEnabled = true; } catch (enableError) {}
    if (property.expressionError) {
        var expressionError = property.expressionError;
        throw new Error(label + " expression failed: " + expressionError);
    }
}

// ---------------------------------------------------------------------------
// The effect: applied from the bundled .ffx, then filled with values.

function acFfxFolder() {
    if (typeof AC_FFX_ROOT === "string" && AC_FFX_ROOT) return new Folder(AC_FFX_ROOT);
    if (typeof AC_HOST_FOLDER !== "undefined" && AC_HOST_FOLDER) return new Folder(AC_HOST_FOLDER.parent.fsName + "/ffx");
    return null;
}

function acFfxFile(mode, shape) {
    var folder = acFfxFolder();
    var file = folder ? new File(folder.fsName + "/" + acFfxFileName(mode, shape)) : null;
    if (!file || !file.exists) throw new Error("AutoCarousel is missing its effect file. Reinstall the extension.");
    return file;
}

// Clamps panel values to the schema. Unknown keys and types are refused.
function acCleanValues(mode, shape, values) {
    var schema = acSchema(mode, shape);
    var input = values || {};
    var clean = {};
    for (var key in input) {
        if (!input.hasOwnProperty(key)) continue;
        var param = null;
        for (var i = 0; i < schema.length; i++) if (schema[i].key === key) param = schema[i];
        if (!param || param.type === "layer") throw new Error("Unknown setting: " + key + ".");
        var value = input[key];
        if (param.type === "slider") clean[key] = acNumber(value, param["default"], param.min, param.max);
        else if (param.type === "angle") clean[key] = acNumber(value, 0, -100000, 100000);
        else if (param.type === "popup") clean[key] = Math.round(acNumber(value, 1, 1, param.options.length));
        else if (param.type === "point" || param.type === "point3d") {
            if (!(value instanceof Array) || value.length !== (param.type === "point" ? 2 : 3)) throw new Error("Invalid value for " + param.name + ".");
            clean[key] = [];
            for (var d = 0; d < value.length; d++) clean[key].push(acNumber(value[d], 0, -100000, 100000));
        }
    }
    return clean;
}

function acApplyEffect(controller, mode, shape) {
    var comp = controller.containingComp;
    var selection = acCaptureSelection(comp);
    acSelectOnly(comp, controller);
    try {
        var before = acEffects(controller).numProperties;
        controller.applyPreset(acFfxFile(mode, shape));
        var effects = acEffects(controller);
        if (effects.numProperties !== before + 1) throw new Error("The carousel effect could not be applied.");
        var effect = acRigEffect(controller, mode, shape);
        if (!effect || effect.numProperties !== acSchema(mode, shape).length + 1) throw new Error("The carousel effect does not match this version.");
        return effect;
    } finally {
        acRestoreSelection(comp, selection);
    }
}

function acSetEffectValues(controller, mode, shape, values) {
    var effect = acRigEffect(controller, mode, shape);
    var index = acSchemaIndex(mode, shape);
    for (var key in values) if (values.hasOwnProperty(key)) effect.property(index[key]).setValue(values[key]);
}

// The controller layer's own transform moves, scales, turns, and fades the
// whole carousel. A preset may set it: {position: offset from the comp
// center, rotation: [x, y, z] (3D) or degrees (2D), scale: percent}.
function acCleanTransform(mode, transform) {
    var input = transform || {};
    var size = mode === "3D" ? 3 : 2;
    var clean = {position: mode === "3D" ? [0, 0, 0] : [0, 0], rotation: mode === "3D" ? [0, 0, 0] : 0, scale: 100};
    for (var key in input) {
        if (!input.hasOwnProperty(key)) continue;
        var value = input[key];
        var isVector = key === "position" || (key === "rotation" && mode === "3D");
        if (key === "scale") clean.scale = acNumber(value, 100, 1, 100000);
        else if (key === "rotation" && !isVector && !(value instanceof Array)) clean.rotation = acNumber(value, 0, -100000, 100000);
        else if (isVector && value instanceof Array && value.length === size) {
            for (var d = 0; d < size; d++) clean[key][d] = acNumber(value[d], 0, -100000, 100000);
        } else throw new Error("Invalid carousel transform: " + key + ".");
    }
    return clean;
}

function acSetControllerTransform(controller, mode, transform) {
    var comp = controller.containingComp;
    var p = transform.position;
    acLayerTransformProperty(controller, "ADBE Position").setValue(mode === "3D" ? [comp.width / 2 + p[0], comp.height / 2 + p[1], p[2]] : [comp.width / 2 + p[0], comp.height / 2 + p[1]]);
    acLayerTransformProperty(controller, "ADBE Scale").setValue(mode === "3D" ? [transform.scale, transform.scale, transform.scale] : [transform.scale, transform.scale]);
    if (mode === "3D") {
        acLayerTransformProperty(controller, "ADBE Rotate X").setValue(transform.rotation[0]);
        acLayerTransformProperty(controller, "ADBE Rotate Y").setValue(transform.rotation[1]);
        acLayerTransformProperty(controller, "ADBE Rotate Z").setValue(transform.rotation[2]);
    } else acLayerTransformProperty(controller, "ADBE Rotate Z").setValue(transform.rotation);
}

// ---------------------------------------------------------------------------
// Cards.

function acNewCardSeed() {
    return Math.floor(Math.random() * 90000) + 10000;
}

function acStoreCardMetadata(layer, instanceId, mode, shape, slot, seed, original3D) {
    acReplaceMetadata(layer, acBuildManagedComment(instanceId, mode, shape, "Card", {slot: String(slot), seed: String(seed), original3D: original3D ? "1" : "0"}));
}

function acRestoreCardMetadata(layer, instanceId, restore3D) {
    var info = acReadMetadata(layer.comment);
    if (!info.valid || info.data.id !== instanceId || info.data.role !== "Card") return;
    if (restore3D && info.data.original3D !== undefined) layer.threeDLayer = info.data.original3D === "1";
    layer.comment = acRemoveMetadata(layer.comment, instanceId);
}

function acCardSeed(layer) {
    return Number(acReadMetadata(layer.comment).data.seed);
}

function acBuildCardExpressions(mode, shape, instanceId, slot, count, seed, controllerIndex) {
    var blocks = mode === "3D" ?
        ac3DCardExpressions(shape, instanceId, slot, count, seed, controllerIndex) :
        ac2DCardExpressions(shape, instanceId, slot, count, seed, controllerIndex);
    var wrapped = {};
    for (var matchName in blocks) {
        if (!blocks.hasOwnProperty(matchName)) continue;
        wrapped[matchName] = rigStackWith("", blocks[matchName]);
    }
    return wrapped;
}

// Writes the owned expressions of one card (replacing only owned ones).
function acWriteCard(layer, mode, shape, instanceId, slot, count, seed, controllerIndex) {
    var expressions = acBuildCardExpressions(mode, shape, instanceId, slot, count, seed, controllerIndex);
    for (var matchName in expressions) {
        if (!expressions.hasOwnProperty(matchName)) continue;
        acSetOwnedExpression(acLayerTransformProperty(layer, matchName), expressions[matchName], layer.name, instanceId);
    }
}

// Clears this rig's owned expressions from every transform property (also
// the X/Y/Z Rotation an earlier build used), leaving any other expression.
function acClearOwnedExpressions(layer, mode, instanceId) {
    var names = ["ADBE Position", "ADBE Orientation", "ADBE Rotate X", "ADBE Rotate Y", "ADBE Rotate Z", "ADBE Scale", "ADBE Opacity"];
    var cleared = 0;
    for (var i = 0; i < names.length; i++) {
        var property = acLayerTransformProperty(layer, names[i]);
        if (property && acIsOwnedExpression(property.expression, instanceId)) {
            property.expression = rigStackWithout(property.expression, "AutoCarousel");
            cleared++;
        }
    }
    return cleared;
}

// Rewrites every card for its slot; the effect, settings, and keys stay.
// Atomic: when a write fails, the previous slots (info.cards) are written
// back and the original error is rethrown, never masked by the restore.
function acWriteCardSlots(info, cards) {
    for (var i = 0; i < cards.length; i++) {
        var meta = acReadMetadata(cards[i].comment).data;
        acStoreCardMetadata(cards[i], info.id, info.mode, info.shape, i, Number(meta.seed), meta.original3D === "1");
        acWriteCard(cards[i], info.mode, info.shape, info.id, i, cards.length, Number(meta.seed), info.controller.index);
    }
}

function acRewriteCards(info, cards) {
    try {
        acWriteCardSlots(info, cards);
    } catch (error) {
        try { acWriteCardSlots(info, info.cards); } catch (restoreError) {}
        throw error;
    }
}

// ---------------------------------------------------------------------------
// Create.

// Undo-free core create for callers that manage their own undo group and
// explicit card layer targets. Does not read comp.selectedLayers or leave
// layer selection changed.
// options: {mode, shape, values, transform, instanceId}
function acCreateCarouselCore(comp, cards, options) {
    if (!comp || !(comp instanceof CompItem)) throw new Error("Open an active composition first.");
    var opts = options || {};
    var mode = opts.mode === "2D" ? "2D" : "3D";
    var shape = String(opts.shape || "linear");
    if (!acContains(AC_SHAPES[mode], shape)) throw new Error("Choose a shape for " + mode + ".");
    acRequireJavaScriptEngine();
    var values = acCleanValues(mode, shape, opts.values);
    var transform = acCleanTransform(mode, opts.transform);
    if (!(cards instanceof Array) || cards.length < AC_MIN_CARDS) {
        throw new Error(mode === "2D" ? "Select at least four unlocked 2D visual layers." : "Select at least four unlocked visual layers.");
    }
    for (var v = 0; v < cards.length; v++) {
        if (!acIsVisualLayer(cards[v]) || (mode === "2D" && cards[v].threeDLayer)) {
            throw new Error(mode === "2D" ? "Select at least four unlocked 2D visual layers." : "Select at least four unlocked visual layers.");
        }
        for (var d = 0; d < v; d++) {
            if (cards[d] === cards[v]) throw new Error(mode === "2D" ? "Select at least four unlocked 2D visual layers." : "Select at least four unlocked visual layers.");
        }
    }
    acValidateCardsForExpressions(cards, mode);
    acFfxFile(mode, shape);
    var instanceId = opts.instanceId ? acValidateInstanceId(opts.instanceId) : acGenerateInstanceId(comp);
    if (acFindControllerById(comp, instanceId)) throw new Error("That carousel ID already exists.");
    var controller = null;
    var applied = [];
    try {
        controller = comp.layers.addShape();
        controller.name = acUniqueControllerName(comp);
        controller.threeDLayer = mode === "3D";
        acSetControllerTransform(controller, mode, transform);
        controller.comment = acAppendMetadata(controller.comment, acBuildManagedComment(instanceId, mode, shape, "Controller"));
        acSetControllerMarker(controller, instanceId);
        acApplyEffect(controller, mode, shape);
        acSetEffectValues(controller, mode, shape, values);
        for (var i = 0; i < cards.length; i++) {
            var original3D = cards[i].threeDLayer;
            acStoreCardMetadata(cards[i], instanceId, mode, shape, i, acNewCardSeed(), original3D);
            applied.push(cards[i]);
            if (mode === "3D") cards[i].threeDLayer = true;
        }
        for (var c = 0; c < cards.length; c++) acWriteCard(cards[c], mode, shape, instanceId, c, cards.length, acCardSeed(cards[c]), controller.index);
        if (mode === "2D") acStackCards(acResolveInstance(comp, instanceId), comp.time);
    } catch (error) {
        for (var r = 0; r < applied.length; r++) {
            acClearOwnedExpressions(applied[r], mode, instanceId);
            acRestoreCardMetadata(applied[r], instanceId, true);
        }
        if (controller) try { controller.remove(); } catch (removeError) {}
        throw error;
    }
    return {id: instanceId, name: controller.name, mode: mode, shape: shape, cards: cards.length, controller: controller, cardLayers: cards.slice()};
}

// options: {mode, shape, values, transform, instanceId}
function acCreateCarousel(options) {
    var opts = options || {};
    var mode = opts.mode === "2D" ? "2D" : "3D";
    var comp = acActiveComp();
    var cards = acSelectedCards(comp, mode);
    var selection = acCaptureSelection(comp);
    var result;
    acUndoBegin("AutoCarousel Create");
    try {
        result = acCreateCarouselCore(comp, cards, opts);
        acSelectOnly(comp, result.controller);
    } catch (error) {
        // Restore only when the selection changed: re-selecting by index loses
        // the user's selection order, which sets the card order of a retry.
        if (!acSameSelection(acCaptureSelection(comp), selection)) acRestoreSelection(comp, selection);
        throw error;
    } finally {
        acUndoEnd();
    }
    return {id: result.id, name: result.name, mode: result.mode, shape: result.shape, cards: result.cards};
}

// ---------------------------------------------------------------------------
// Card list edits: reorder, release, add. Settings and keys stay untouched.

function acCardByLayerId(cards, layerId) {
    for (var i = 0; i < cards.length; i++) if (String(cards[i].id) === String(layerId)) return cards[i];
    return null;
}

function acReorderCards(instanceId, layerIds) {
    var comp = acActiveComp();
    var info = acResolveInstance(comp, instanceId);
    if (!(layerIds instanceof Array) || layerIds.length !== info.cards.length) throw new Error("The card list changed. Choose the carousel again.");
    var ordered = [];
    for (var i = 0; i < layerIds.length; i++) {
        var card = acCardByLayerId(info.cards, layerIds[i]);
        for (var j = 0; j < ordered.length; j++) if (ordered[j] === card) card = null;
        if (!card) throw new Error("The card list changed. Choose the carousel again.");
        ordered.push(card);
    }
    acUndoBegin("AutoCarousel Reorder Cards");
    var locked = [];
    try {
        locked = acUnlockLayers(info.cards);
        acRewriteCards(info, ordered);
    } finally {
        acLockLayers(locked);
        acUndoEnd();
    }
    return {cards: ordered.length};
}

function acReleaseCard(instanceId, layerId) {
    var comp = acActiveComp();
    var info = acResolveInstance(comp, instanceId);
    var card = acCardByLayerId(info.cards, layerId);
    if (!card) throw new Error("That card is not in this carousel.");
    if (info.cards.length - 1 < AC_MIN_CARDS) throw new Error("A carousel needs at least four cards.");
    var rest = [];
    for (var i = 0; i < info.cards.length; i++) if (info.cards[i] !== card) rest.push(info.cards[i]);
    acUndoBegin("AutoCarousel Release Card");
    var locked = [];
    try {
        locked = acUnlockLayers(info.cards);
        // Rewrite first: its rollback needs the released card's metadata.
        acRewriteCards(info, rest);
        acClearOwnedExpressions(card, info.mode, instanceId);
        acRestoreCardMetadata(card, instanceId, info.mode === "3D");
    } finally {
        acLockLayers(locked);
        acUndoEnd();
    }
    return {name: card.name, cards: rest.length};
}

function acAddSelectedCards(instanceId) {
    var comp = acActiveComp();
    var info = acResolveInstance(comp, instanceId);
    var added = acSelectedCards(comp, info.mode);
    var fresh = [];
    for (var i = 0; i < added.length; i++) if (added[i] !== info.controller) fresh.push(added[i]);
    if (!fresh.length) throw new Error(info.mode === "2D" ? "Select unlocked 2D layers that are not in a carousel." : "Select unlocked layers that are not in a carousel.");
    acValidateCardsForExpressions(fresh, info.mode);
    var all = info.cards.concat(fresh);
    var selection = acCaptureSelection(comp);
    acUndoBegin("AutoCarousel Add Cards");
    var locked = [];
    try {
        locked = acUnlockLayers(info.cards);
        for (var j = 0; j < fresh.length; j++) {
            acStoreCardMetadata(fresh[j], instanceId, info.mode, info.shape, info.cards.length + j, acNewCardSeed(), fresh[j].threeDLayer);
            if (info.mode === "3D") fresh[j].threeDLayer = true;
        }
        acRewriteCards(info, all);
    } catch (error) {
        for (var r = 0; r < fresh.length; r++) {
            try {
                acClearOwnedExpressions(fresh[r], info.mode, instanceId);
                acRestoreCardMetadata(fresh[r], instanceId, true);
            } catch (cleanupError) {}
        }
        throw error;
    } finally {
        acLockLayers(locked);
        acRestoreSelection(comp, selection);
        acUndoEnd();
    }
    return {added: fresh.length, cards: all.length};
}

// ---------------------------------------------------------------------------
// Bake and Remove.

function acCopyValue(value) {
    if (value instanceof Array) {
        var copy = [];
        for (var i = 0; i < value.length; i++) copy.push(value[i]);
        return copy;
    }
    return value;
}

function acValueDistance(a, b) {
    if (a instanceof Array && b instanceof Array) {
        var total = 0;
        for (var i = 0; i < Math.min(a.length, b.length); i++) total += Math.pow(a[i] - b[i], 2);
        return Math.sqrt(total);
    }
    return Math.abs(a - b);
}

function acReducedBakeIndexes(times, values, tolerance) {
    if (values.length <= 1) return [0];
    if (values.length === 2) return acValueDistance(values[0], values[1]) <= tolerance ? [0] : [0, 1];
    var allEqual = true;
    for (var equalIndex = 1; equalIndex < values.length; equalIndex++) {
        if (acValueDistance(values[0], values[equalIndex]) > tolerance) {
            allEqual = false;
            break;
        }
    }
    if (allEqual) return [0];
    // Forward pass, error-bounded against the keys actually kept. Each segment
    // grows by doubling and is then narrowed by bisection, so a long hold
    // costs about its own length instead of its square. Every kept segment
    // was checked in full, whatever the search skipped.
    var last = values.length - 1;
    var keep = [0];
    var from = 0;
    while (from < last) {
        var end = from + 1;
        var step = 1;
        var failed = -1;
        while (end < last) {
            var candidate = Math.min(last, end + step);
            if (!acBakeSegmentFits(times, values, from, candidate, tolerance)) {
                failed = candidate;
                break;
            }
            end = candidate;
            step *= 2;
        }
        while (failed - end > 1) {
            var middle = Math.floor((end + failed) / 2);
            if (acBakeSegmentFits(times, values, from, middle, tolerance)) end = middle;
            else failed = middle;
        }
        keep.push(end);
        from = end;
    }
    return keep;
}

// True when every sample strictly between from and to is within tolerance of
// the linear interpolation (by time) between values[from] and values[to].
function acBakeSegmentFits(times, values, from, to, tolerance) {
    var span = times[to] - times[from];
    for (var i = from + 1; i < to; i++) {
        var amount = span === 0 ? 0 : (times[i] - times[from]) / span;
        var a = values[from];
        var b = values[to];
        var interpolated;
        if (a instanceof Array) {
            interpolated = [];
            for (var d = 0; d < a.length; d++) interpolated.push(a[d] + (b[d] - a[d]) * amount);
        } else interpolated = a + (b - a) * amount;
        if (acValueDistance(values[i], interpolated) > tolerance) return false;
    }
    return true;
}

function acBakeTimes(comp, kind) {
    if (kind === "frame") return [comp.time];
    var start = comp.workAreaStart;
    var end = start + comp.workAreaDuration;
    if (end <= start) throw new Error("The work area must have a positive duration.");
    var step = comp.frameDuration;
    var count = Math.floor((end - start) / step + 0.5);
    if (count > 10000) throw new Error("The work area is too long to bake safely.");
    var times = [];
    for (var i = 0; i <= count; i++) times.push(Math.min(end, start + i * step));
    if (times[times.length - 1] < end - 0.000001) times.push(end);
    return times;
}

function acPropertyHasKeyInRange(property, start, end) {
    for (var i = 1; i <= property.numKeys; i++) {
        var time = property.keyTime(i);
        if (time >= start - 0.000001 && time <= end + 0.000001) return true;
    }
    return false;
}

// Keys inside the bake range (and the static value) before a plan writes.
function acBakeSnapshot(property, start, end) {
    var snap = {keys: [], value: null};
    try { if (property.numKeys === 0) snap.value = acCopyValue(property.value); } catch (valueError) {}
    for (var i = 1; i <= property.numKeys; i++) {
        var time = property.keyTime(i);
        if (time >= start - 0.000001 && time <= end + 0.000001) {
            var entry = {time: time, value: acCopyValue(property.keyValue(i)), inType: null, outType: null};
            try { entry.inType = property.keyInInterpolationType(i); entry.outType = property.keyOutInterpolationType(i); } catch (typeError) {}
            snap.keys.push(entry);
        }
    }
    return snap;
}

function acBakeRestore(property, snap, start, end) {
    for (var key = property.numKeys; key >= 1; key--) {
        var keyTime = property.keyTime(key);
        if (keyTime >= start - 0.000001 && keyTime <= end + 0.000001) property.removeKey(key);
    }
    if (snap.value !== null && property.numKeys === 0 && snap.keys.length === 0) property.setValue(snap.value);
    for (var i = 0; i < snap.keys.length; i++) {
        property.setValueAtTime(snap.keys[i].time, snap.keys[i].value);
        if (snap.keys[i].inType !== null) {
            try { property.setInterpolationTypeAtKey(property.nearestKeyIndex(snap.keys[i].time), snap.keys[i].inType, snap.keys[i].outType); } catch (typeError) {}
        }
    }
}

// New Position keys can get curved paths (After Effects' default), but the
// kept keys were chosen for straight lines between them.
function acStraightenBakedPath(property, times, values, indexes) {
    if (!property.isSpatial) return;
    for (var k = 0; k < indexes.length; k++) {
        var value = values[indexes[k]];
        var before = k > 0 ? values[indexes[k - 1]] : value;
        var after = k < indexes.length - 1 ? values[indexes[k + 1]] : value;
        var incoming = [];
        var outgoing = [];
        for (var d = 0; d < value.length; d++) {
            incoming.push((before[d] - value[d]) / 3);
            outgoing.push((after[d] - value[d]) / 3);
        }
        var key = property.nearestKeyIndex(times[indexes[k]]);
        property.setSpatialContinuousAtKey(key, false);
        property.setSpatialAutoBezierAtKey(key, false);
        property.setSpatialTangentsAtKey(key, incoming, outgoing);
    }
}

function acBakeCarouselInstance(instanceId, kind) {
    var comp = acActiveComp();
    var info = acResolveInstance(comp, instanceId);
    if (kind !== "frame" && kind !== "workArea") throw new Error("Choose Frame or Work area.");
    var times = acBakeTimes(comp, kind);
    var plans = [];
    var AC_BAKE_MAX_SAMPLES = 200000;
    for (var i = 0; i < info.cards.length; i++) {
        var properties = acControlledProperties(info.cards[i], info.mode);
        for (var p = 0; p < properties.length; p++) {
            var property = properties[p];
            if (!acIsOwnedExpression(property.expression, instanceId)) continue;
            if (kind === "frame" && property.numKeys > 0) throw new Error("Frame Bake cannot replace existing keyframes on \"" + info.cards[i].name + "\".");
            if (kind === "workArea" && acPropertyHasKeyInRange(property, times[0], times[times.length - 1])) throw new Error("Work area Bake cannot replace existing keyframes on \"" + info.cards[i].name + "\".");
            var originalExpr = property.expression;
            plans.push({
                property: property,
                originalExpr: originalExpr,
                acOnlyExpr: rigStackWithout(originalExpr, "ProxRig"),
                remainingExpr: rigStackWithout(originalExpr, "AutoCarousel"),
                values: []
            });
        }
    }
    if (times.length * plans.length > AC_BAKE_MAX_SAMPLES) throw new Error("Baking would sample " + (times.length * plans.length) + " values (" + times.length + " frames x " + plans.length + " properties across " + info.cards.length + " cards); the limit is " + AC_BAKE_MAX_SAMPLES + ". Shorten the work area or bake in parts.");
    acUndoBegin(kind === "frame" ? "AutoCarousel Bake Frame" : "AutoCarousel Bake Work Area");
    // Plans before "written" hold their baked keys and only the remaining
    // (ProxRig) blocks; a failure restores the failed plan and every later
    // one (keys snapshotted before they are touched), so no property gets
    // both its baked keys and the carousel block.
    var written = 0;
    var snapshots = [];
    var locked = [];
    try {
        locked = acUnlockLayers(info.cards.concat([info.controller]));
        for (var s = 0; s < plans.length; s++) {
            var samplePlan = plans[s];
            if (samplePlan.acOnlyExpr !== samplePlan.originalExpr) {
                samplePlan.property.expression = samplePlan.acOnlyExpr;
                try { samplePlan.property.expressionEnabled = true; } catch (enableError) {}
            }
            for (var t = 0; t < times.length; t++) samplePlan.values.push(acCopyValue(samplePlan.property.valueAtTime(times[t], false)));
        }
        for (var j = 0; j < plans.length; j++) {
            var plan = plans[j];
            snapshots[j] = acBakeSnapshot(plan.property, times[0], times[times.length - 1]);
            plan.property.expression = "";
            if (kind === "frame") plan.property.setValue(plan.values[0]);
            else {
                var start = times[0];
                var end = times[times.length - 1];
                for (var key = plan.property.numKeys; key >= 1; key--) {
                    var keyTime = plan.property.keyTime(key);
                    if (keyTime >= start - 0.000001 && keyTime <= end + 0.000001) plan.property.removeKey(key);
                }
                var tolerance = plan.values[0] instanceof Array ? AC_BAKE_POSITION_TOLERANCE : AC_BAKE_VALUE_TOLERANCE;
                var indexes = acReducedBakeIndexes(times, plan.values, tolerance);
                if (indexes.length === 1 && plan.property.numKeys === 0) plan.property.setValue(plan.values[0]);
                else {
                    if (indexes.length === 1) indexes.push(times.length - 1);
                    for (var k = 0; k < indexes.length; k++) {
                        plan.property.setValueAtTime(times[indexes[k]], plan.values[indexes[k]]);
                        try {
                            var generatedKey = plan.property.nearestKeyIndex(times[indexes[k]]);
                            plan.property.setInterpolationTypeAtKey(generatedKey, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
                        } catch (interpolationError) {}
                    }
                    acStraightenBakedPath(plan.property, times, plan.values, indexes);
                }
            }
            if (plan.remainingExpr) {
                plan.property.expression = plan.remainingExpr;
                try { plan.property.expressionEnabled = true; } catch (remainingEnableError) {}
            }
            written = j + 1;
        }
        for (var c = 0; c < info.cards.length; c++) acRestoreCardMetadata(info.cards[c], instanceId, false);
        acRemoveOrDetachController(info.controller, instanceId);
    } catch (error) {
        for (var r = written; r < plans.length; r++) {
            try { plans[r].property.expression = ""; } catch (clearError) {}
            if (snapshots[r]) { try { acBakeRestore(plans[r].property, snapshots[r], times[0], times[times.length - 1]); } catch (keyError) {} }
            try { plans[r].property.expression = plans[r].originalExpr; } catch (restoreError) {}
        }
        throw error;
    } finally {
        acLockLayers(locked);
        acUndoEnd();
    }
    return {cards: info.cards.length, properties: plans.length, kind: kind};
}

// A controller the user added effects, content, markers, keys, expressions,
// or comment text to is detached instead of deleted.
function acControllerHasUserContent(controller, data) {
    var effects = acEffects(controller);
    if (!effects || effects.numProperties !== 1) return true;
    if (acTrim(acRemoveMetadata(controller.comment, data.id))) return true;
    var markers = acMarkerProperty(controller);
    if (markers && markers.numKeys > 1) return true;
    var transformNames = ["ADBE Position", "ADBE Anchor Point", "ADBE Scale", "ADBE Rotate Z", "ADBE Orientation", "ADBE Rotate X", "ADBE Rotate Y", "ADBE Opacity"];
    for (var i = 0; i < transformNames.length; i++) {
        var transformProperty = acLayerTransformProperty(controller, transformNames[i]);
        if (transformProperty && (transformProperty.expression || transformProperty.numKeys > 0)) return true;
    }
    try {
        var contents = controller.property("ADBE Root Vectors Group");
        if (contents && contents.numProperties > 0) return true;
    } catch (error) {}
    return false;
}

function acRemoveOrDetachController(controller, instanceId) {
    var info = acReadMetadata(controller.comment);
    if (!info.valid || info.data.id !== instanceId) return;
    if (acControllerHasUserContent(controller, info.data)) {
        var effect = acRigEffect(controller, info.data.mode, info.data.shape);
        if (effect) effect.remove();
        acClearControllerMarker(controller, instanceId);
        controller.comment = acRemoveMetadata(controller.comment, instanceId);
    } else controller.remove();
}

// Remove works on incomplete rigs too (a deleted card, an edited
// expression, a duplicated controller): it only touches resources tagged
// with this rig's ID, so cleaning them up is always safe.
function acRemoveCarouselInstance(instanceId) {
    var id = acValidateInstanceId(instanceId);
    var comp = acActiveComp();
    var controllers = [];
    var cards = [];
    var tagged = [];
    for (var i = 1; i <= comp.numLayers; i++) {
        var layer = comp.layer(i);
        var info = acReadMetadata(layer.comment);
        if (info.valid && info.data.id === id) {
            if (info.data.role === "Controller") controllers.push(layer);
            else cards.push(layer);
        } else tagged.push(layer);
    }
    var strays = [];
    for (var t = 0; t < tagged.length; t++) {
        var props = acControlledProperties(tagged[t], tagged[t].threeDLayer ? "3D" : "2D");
        for (var p = 0; p < props.length; p++) if (acIsOwnedExpression(props[p].expression, id)) { strays.push(tagged[t]); break; }
    }
    if (!controllers.length && !cards.length && !strays.length) throw new Error("The carousel no longer exists in this composition.");
    acUndoBegin("AutoCarousel Remove");
    var locked = [];
    try {
        locked = acUnlockLayers(cards.concat(strays, controllers));
        for (var c = 0; c < cards.length; c++) {
            var mode = acReadMetadata(cards[c].comment).data.mode;
            acClearOwnedExpressions(cards[c], mode, id);
            acRestoreCardMetadata(cards[c], id, mode === "3D");
        }
        for (var s = 0; s < strays.length; s++) acClearOwnedExpressions(strays[s], strays[s].threeDLayer ? "3D" : "2D", id);
        for (var k = 0; k < controllers.length; k++) acRemoveOrDetachController(controllers[k], id);
    } finally {
        acLockLayers(locked);
        acUndoEnd();
    }
    return {cards: cards.length};
}

function acSelectController(instanceId) {
    var comp = acActiveComp();
    var matches = [];
    for (var m = 1; m <= comp.numLayers; m++) {
        var metadata = acReadMetadata(comp.layer(m).comment);
        if (metadata.valid && metadata.data.id === instanceId && metadata.data.role === "Controller") matches.push(comp.layer(m));
    }
    if (matches.length !== 1) throw new Error("The controller cannot be selected safely because ownership is ambiguous.");
    acSelectOnly(comp, matches[0]);
    return matches[0].name;
}

function acSelectCard(instanceId, layerId) {
    var comp = acActiveComp();
    var card = acCardByLayerId(acOwnedCards(comp, instanceId), layerId);
    if (!card) throw new Error("That card is not in this carousel.");
    acSelectOnly(comp, card);
    return card.name;
}

// Front-card distance (card steps) of each card at a time, from the effect.
function acCardDistances(info, time) {
    var index = acSchemaIndex(info.mode, info.shape);
    var motion = info.effect.property(index.frontCard).valueAtTime(time, false) + time * info.effect.property(index.speed).valueAtTime(time, false);
    var oneSided = index.sides ? Math.round(info.effect.property(index.sides).valueAtTime(time, false)) === 2 : false;
    var distances = [];
    for (var i = 0; i < info.cards.length; i++) distances.push(Math.abs(acmSlot(i, motion, info.cards.length, oneSided)));
    return distances;
}

// ---------------------------------------------------------------------------
// The shape settings as an expression object literal for acmShape.
function acShapeConfig(mode, shape) {
    var index = acSchemaIndex(mode, shape);
    var cfg = ["shape: \"" + (shape === "path" ? "linear" : shape) + "\"", "dim: \"" + mode + "\""];
    var keys = ["spacing", "width", "height", "depth", "arc", "rise", "radius"];
    for (var k = 0; k < keys.length; k++) if (index[keys[k]]) cfg.push(keys[k] + ": acv(" + index[keys[k]] + ")");
    var popups = ["sides", "direction"];
    for (var q = 0; q < popups.length; q++) if (index[popups[q]]) cfg.push(popups[q] + ": Math.round(acv(" + index[popups[q]] + "))");
    return "{" + cfg.join(", ") + "}";
}

// Card expression prelude. Every expression starts with the ownership tag,
// then the math it uses, then reads the effect by parameter index (each
// distinct read costs time, so an expression reads only what it needs).
// geometry "slot": acSlot() returns {distance, side} from the card's slot
// (Sphere: from its spot on the sphere), read only when an expression needs
// it; "full": g = {p, t, distance, side} in carousel space (Path reads its
// layer here). acWeight(info) reads Range and returns the Other Cards weight.

function acCardPrelude(mode, shape, instanceId, slot, count, seed, controllerIndex, geometry, functions) {
    var index = acSchemaIndex(mode, shape);
    var wantsGeometry = false;
    var requested = [];
    for (var r = 0; r < (functions || []).length; r++) {
        if (functions[r] === "acGeometry") wantsGeometry = true;
        else requested.push(functions[r]);
    }
    var full = geometry === "full" || wantsGeometry;
    var names = requested.concat(["acmSlot", "acmWeight"]);
    if (full || (geometry === "slot" && shape === "sphere")) names.push("acmShape");
    if (full && shape === "path") names = names.concat(["acmPathTable", "acmPathAt"]);
    var text = acExpressionTag(instanceId) + " begin\nrigStackValue = (function (value) {\n" + acMathSource(names) + "\n";
    if (full && shape === "path") {
        // matchName is undefined in expressions, so items are probed by
        // match-name lookups (a miss throws; exceptions are cheap here).
        text += "function acFindPath(group, depth) {\n" +
            "    for (var i = 1; i <= group.numProperties; i++) {\n" +
            "        var item = group(i);\n" +
            "        try { var path = item(\"ADBE Vector Shape\"); if (path.points().length > 1) return path; } catch (e) {}\n" +
            "        if (depth < 4) { try { var inner = acFindPath(item(\"ADBE Vectors Group\"), depth + 1); if (inner !== null) return inner; } catch (e2) {} }\n" +
            "    }\n" +
            "    return null;\n" +
            "}\n" +
            "function acTo3(v) { return [v[0], v[1], v.length > 2 ? v[2] : 0]; }\n";
    }
    text += "try {\n" + acBuildControllerLookup(instanceId, controllerIndex) +
        "var fx = ctrl.effect(\"" + acEffectName(mode) + "\");\n" +
        "function acv(i) { return fx(i).value; }\n" +
        "var n = " + count + "; var ci = " + slot + "; var cs = " + seed + ";\n";
    if (!geometry || geometry === "none") return text;
    text += "function acWeight(info) { return acmWeight(info.distance, acv(" + index.range + ")); }\n";
    if (geometry === "slot") {
        text += "function acMotion() { return acv(" + index.frontCard + ") + time * acv(" + index.speed + "); }\n";
        if (shape === "sphere") text += "function acSlot() { return acmShape(" + acShapeConfig(mode, shape) + ", ci, n, acMotion()); }\n";
        else text += "function acSlot() { var s = acmSlot(ci, acMotion(), n" + (index.sides ? ", Math.round(acv(" + index.sides + ")) === 2" : "") + "); return {distance: Math.abs(s), side: s < 0 ? -1 : 1}; }\n";
        if (!wantsGeometry) return text;
    }
    // acGeometry(): g = {p, t, distance, side} in carousel space.
    text += "function acGeometry() {\n" +
        "var m = acv(" + index.frontCard + ") + time * acv(" + index.speed + ");\n" +
        "var cfg = " + acShapeConfig(mode, shape) + ";\n" + "var g = null;\n";
    if (shape === "path") {
        // Path vertices go path layer -> world -> controller through two
        // affine maps built from 7 transform calls (not 6 per vertex).
        text += "var acPL = null;\n" +
            "try { acPL = fx(" + index.pathLayer + "); } catch (acPathError) { acPL = null; }\n" +
            "if (acPL && acPL.index !== ctrl.index) {\n" +
            "    var acPath = null;\n" +
            "    try { acPath = acFindPath(acPL(\"ADBE Root Vectors Group\"), 0); } catch (acFindError) { acPath = null; }\n" +
            "    if (acPath !== null) {\n" +
            "        var aO = acTo3(acPL.toWorld([0, 0, 0])), aX = acTo3(acPL.toWorldVec([1, 0, 0])), aY = acTo3(acPL.toWorldVec([0, 1, 0]));\n" +
            "        var bO = acTo3(ctrl.fromWorld([0, 0, 0])), bX = acTo3(ctrl.fromWorldVec([1, 0, 0])), bY = acTo3(ctrl.fromWorldVec([0, 1, 0])), bZ = acTo3(ctrl.fromWorldVec([0, 0, 1]));\n" +
            "        function acMap(q, point) {\n" +
            "            var wx = aX[0] * q[0] + aY[0] * q[1] + (point ? aO[0] : 0), wy = aX[1] * q[0] + aY[1] * q[1] + (point ? aO[1] : 0), wz = aX[2] * q[0] + aY[2] * q[1] + (point ? aO[2] : 0);\n" +
            "            return [bX[0] * wx + bY[0] * wy + bZ[0] * wz + (point ? bO[0] : 0), bX[1] * wx + bY[1] * wy + bZ[1] * wz + (point ? bO[1] : 0), bX[2] * wx + bY[2] * wy + bZ[2] * wz + (point ? bO[2] : 0)];\n" +
            "        }\n" +
            "        var acPts = acPath.points(), acIn = acPath.inTangents(), acOut = acPath.outTangents();\n" +
            "        var cPts = [], cIn = [], cOut = [];\n" +
            "        for (var pi = 0; pi < acPts.length; pi++) { cPts.push(acMap(acPts[pi], true)); cIn.push(acMap(acIn[pi], false)); cOut.push(acMap(acOut[pi], false)); }\n" +
            "        var acTable = acmPathTable(cPts, cIn, cOut, acPath.isClosed());\n" +
            "        if (acTable.total > 0) {\n" +
            "            var acS = acmSlot(ci, m, n);\n" +
            "            var acAt = acmPathAt(acTable, acTable.total / 2 + acS * cfg.spacing);\n" +
            "            g = {p: acAt.p, t: acAt.t, distance: Math.abs(acS), side: acS < 0 ? -1 : 1};\n" +
            "        }\n" +
            "    }\n" +
            "}\n";
    }
    text += "if (g === null) g = acmShape(cfg, ci, n, m);\n" +
        "return g;\n}\n";
    if (geometry === "full") text += "var g = acGeometry();\n";
    return text;
}

// The Opacity expression body shared by both dimensions: the controller's
// own Opacity fades the carousel; open shapes (Line, Path, Ellipse with Arc
// under 360) fade cards at the wrap.
function acOpacityBody(mode, shape) {
    var index = acSchemaIndex(mode, shape);
    var open = shape === "linear" || shape === "path" ? "true" : (shape === "ellipse" ? "acv(" + index.arc + ") < 359.999" + (index.rise ? " || acv(" + index.rise + ") !== 0" : "") : "false");
    var oneSided = index.sides ? "Math.round(acv(" + index.sides + ")) === 2" : "false";
    return "var acOO = acv(" + index.otherOpacity + ");\n" +
        "var acOpen = " + open + ";\n" +
        "var acI = acOO !== 100 || acOpen ? acSlot() : null;\n" +
        "return value * ctrl.transform.opacity.value / 100 * (acOO === 100 ? 1 : acmBlend(1, acOO / 100, acWeight(acI))) * (acOpen ? acmEdgeFade(acI.side * acI.distance, n, true, " + oneSided + ") : 1);";
}

// acSF: the card's Other Cards and Random size factor (both dimensions).
function acScaleFactors(index) {
    return "var acOS = acv(" + index.otherScale + "), acRSc = acv(" + index.randScale + ");\n" +
        "var acSF = (acOS === 100 ? 1 : acmBlend(1, acOS / 100, acWeight(acSlot()))) * (acRSc === 0 ? 1 : acmRandomScale(acv(" + index.seed + "), cs, acRSc));\n";
}

var AC_EXPRESSION_END = "\n} catch (acError) { return value; }\n})(rigStackValue);\n// AutoCarousel:v11 end";
