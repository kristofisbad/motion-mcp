// ProxRig: make layers react to the nearest driver.
// Run via File > Scripts > Run Script File, or place in
// Support Files/Scripts/ScriptUI Panels and restart After Effects.

(function ProxRig(thisObj) {

    // ========== CONSTANTS ==========

    var PANEL_NAME = "ProxRig";
    var EXPRESSION_PREFIX = "// ProxRig:";
    var EXPRESSION_TAG = "// ProxRig:v10";
    var OLD_EXPRESSION_PREFIX = "// ProximityField:";
    var OLD_CONTROL_PREFIX = "ProxRig Controls:";
    var OLD_FIELD_CONTROL_PREFIX = "ProximityField Controls:";
    var RIG_LINE_PREFIX = "ProxRig:v10;";
    var CONTROL_NAME = "ProxRig";
    var LINK_NAME = "ProxRig";
    var RANGE_NAME = "Range";
    var POSE_NAME = "Pose";
    var DEFAULT_RANGE = 500;
    var DRIVER_PREFIX = "Driver ";
    var SLIDER = "ADBE Slider Control";
    var LAYER_CONTROL = "ADBE Layer Control";
    var MAX_BAKE_SAMPLES = 20000;
    var KIND_ADD = 0;
    var KIND_SCALE = 1;
    var KIND_EXACT = 2;
    var KIND_COLOR = 3;
    var SEPARATOR = " \u203A ";

    var PROPORTIONAL_MATCH_NAMES = [
        "ADBE Scale",
        "ADBE Opacity",
        "ADBE Vector Rect Size",
        "ADBE Vector Ellipse Size",
        "ADBE Vector Scale",
        "ADBE Vector Group Opacity",
        "ADBE Vector Fill Opacity",
        "ADBE Vector Stroke Opacity"
    ];
    var UNCOPIED_MATCH_NAMES = ["ADBE Marker"];

    // Optional guide controls. Their defaults leave the reaction unchanged,
    // and a missing one reads as its default, so rigs made before they
    // existed stay complete until Update adds them.
    var OPTION_DEFS = [
        { name: "Inner Range", matchName: SLIDER, defaultValue: 0 },
        { name: "Delay", matchName: SLIDER, defaultValue: 0 },
        { name: "Variation", matchName: SLIDER, defaultValue: 0 },
        { name: "Combine", matchName: "ADBE Checkbox Control", defaultValue: 0 }
    ];
    var instanceCounter = 0;
    var testFault = "";

    var PROPERTY_DEFS = [
        {
            id: "position",
            label: "Move",
            effectName: "Move",
            effectMatchName: SLIDER,
            propertyMatchName: "ADBE Position",
            defaultAmount: 50,
            tolerance: 0.1,
            helpTip: "Moves targets toward the nearest driver. Negative values push away."
        },
        {
            id: "scale",
            label: "Scale",
            effectName: "Scale",
            effectMatchName: SLIDER,
            propertyMatchName: "ADBE Scale",
            defaultAmount: 30,
            tolerance: 0.05,
            helpTip: "Adds a percentage of each target's Scale near a driver."
        },
        {
            id: "rotation",
            label: "Rotate",
            effectName: "Rotate",
            effectMatchName: "ADBE Angle Control",
            propertyMatchName: "ADBE Rotate Z",
            defaultAmount: 15,
            tolerance: 0.1,
            helpTip: "Adds degrees of rotation near a driver."
        },
        {
            id: "opacity",
            label: "Opacity",
            effectName: "Opacity",
            effectMatchName: SLIDER,
            propertyMatchName: "ADBE Opacity",
            defaultAmount: -50,
            tolerance: 0.05,
            helpTip: "Adds to each target's Opacity near a driver. Negative values fade out."
        }
    ];

    // ========== GENERAL HELPERS ==========

    // An expected refusal: the panel shows its message in the status line
    // without a dialog. Any other error is unexpected and gets an alert.
    function refuse(message) {
        var error = new Error(message);
        error.proxRigRefusal = true;
        return error;
    }

    // Test-only seam for forcing a mid-operation failure.
    function faultPoint(name) {
        if (testFault === name) throw new Error("Forced test failure at " + name + ".");
    }

    function errorText(error) {
        if (!error) return "Unknown error.";
        try {
            if (error.description) return String(error.description);
        } catch (descriptionError) {}
        return String(error);
    }

    // AE rejects a nested beginUndoGroup ("Undo group mismatch"). One depth
    // counter on $.global is shared by every script in this engine, so only the
    // outermost begin/end pair reaches AE, even when another tool (or a Motion
    // MCP batch) already holds a group. Idea from meszmate/rebound (MIT).
    function withUndoGroup(name, callback) {
        var depth = $.global.__aeUndoDepth || 0;
        if (depth === 0) app.beginUndoGroup(name);
        $.global.__aeUndoDepth = depth + 1;
        try {
            return callback();
        } finally {
            $.global.__aeUndoDepth = depth;
            if (depth === 0) app.endUndoGroup();
        }
    }

    function arrayIndexOf(array, value) {
        for (var i = 0; i < array.length; i++) {
            if (array[i] === value) return i;
        }
        return -1;
    }

    function copyValue(value) {
        if (!(value instanceof Array)) return value;
        var result = [];
        for (var i = 0; i < value.length; i++) result.push(value[i]);
        return result;
    }

    function countText(count, word) {
        return count + " " + word + (count === 1 ? "" : "s");
    }

    function numberLiteral(value) {
        if (Math.abs(value) < 0.0000001) value = 0;
        return String(Math.round(value * 1000000) / 1000000);
    }

    function escapeExpressionString(value) {
        return String(value)
            .replace(/\\/g, "\\\\")
            .replace(/\"/g, "\\\"")
            .replace(/\r/g, "\\r")
            .replace(/\n/g, "\\n");
    }

    function activeComp() {
        var item = app.project.activeItem;
        return item && item instanceof CompItem ? item : null;
    }

    function selectedLayersCopy(comp) {
        var result = [];
        var selected = null;
        try { selected = comp.selectedLayers; } catch (error) {}
        if (!selected) return result;
        for (var i = 0; i < selected.length; i++) result.push(selected[i]);
        return result;
    }

    function sameLayer(first, second) {
        if (!first || !second) return false;
        try {
            return first.containingComp.id === second.containingComp.id && first.index === second.index;
        } catch (error) {
            return false;
        }
    }

    function layerInArray(layers, layer) {
        for (var i = 0; i < layers.length; i++) {
            if (sameLayer(layers[i], layer)) return true;
        }
        return false;
    }

    function propertyDef(id) {
        for (var i = 0; i < PROPERTY_DEFS.length; i++) {
            if (PROPERTY_DEFS[i].id === id) return PROPERTY_DEFS[i];
        }
        return null;
    }

    function transformProperty(layer, matchName) {
        try {
            var transform = layer.property("ADBE Transform Group");
            return transform ? transform.property(matchName) : null;
        } catch (error) {
            return null;
        }
    }

    function targetProperty(layer, id) {
        var definition = propertyDef(id);
        if (!definition) return null;
        return transformProperty(layer, definition.propertyMatchName);
    }

    function isCameraOrLight(layer) {
        try {
            return layer instanceof CameraLayer || layer instanceof LightLayer;
        } catch (error) {
            return false;
        }
    }

    function is3DLayer(layer) {
        try {
            return !!layer.threeDLayer;
        } catch (error) {
            return false;
        }
    }

    function forEachProperty(group, callback) {
        var count = 0;
        try { count = group.numProperties; } catch (error) { return; }
        for (var i = 1; i <= count; i++) {
            var property = null;
            try { property = group.property(i); } catch (propertyError) {}
            if (!property) continue;
            if (property.propertyType === PropertyType.PROPERTY) callback(property);
            else forEachProperty(property, callback);
        }
    }

    // ---- RigStack v1 (shared with AutoCarousel) ----

    function rigStackParse(expression) {
        var text = String(expression || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
        while (text.length > 0 && text.charAt(text.length - 1) === "\n") {
            text = text.substring(0, text.length - 1);
        }
        if (text === "") return null;
        var lines = text.split("\n");
        if (lines.length < 3 || lines[0] !== "// RigStack:v1" ||
                lines[1] !== "var rigStackValue = value;" ||
                lines[lines.length - 1] !== "rigStackValue;") {
            return null;
        }
        var blocks = [];
        for (var i = 2; i < lines.length - 1; i++) {
            var line = lines[i];
            if (line === "") continue;
            var owner = "";
            var endMarker = "";
            if (line.indexOf("// AutoCarousel:v11:") === 0 && line.length > 26 &&
                    line.substring(line.length - 6) === " begin") {
                owner = "AutoCarousel";
                endMarker = "// AutoCarousel:v11 end";
            } else if (line.indexOf("// ProxRig:v10:") === 0 && line.length > 21 &&
                    line.substring(line.length - 6) === " begin") {
                owner = "ProxRig";
                endMarker = "// ProxRig:v10 end";
            } else {
                return null;
            }
            var endIndex = -1;
            for (var j = i + 1; j < lines.length - 1; j++) {
                if (lines[j] === endMarker) {
                    endIndex = j;
                    break;
                }
                if (lines[j].indexOf("// AutoCarousel:") === 0 || lines[j].indexOf("// ProxRig:") === 0) {
                    return null;
                }
            }
            if (endIndex < 0) return null;
            blocks.push({
                owner: owner,
                header: line,
                text: lines.slice(i, endIndex + 1).join("\n")
            });
            i = endIndex;
        }
        return { blocks: blocks };
    }

    function rigStackBuild(blocks) {
        if (!blocks || blocks.length === 0) return "";
        var ac = [];
        var pr = [];
        for (var i = 0; i < blocks.length; i++) {
            if (blocks[i].owner === "AutoCarousel") ac.push(blocks[i].text);
            else if (blocks[i].owner === "ProxRig") pr.push(blocks[i].text);
        }
        var ordered = ac.concat(pr);
        if (ordered.length === 0) return "";
        return "// RigStack:v1\nvar rigStackValue = value;\n" + ordered.join("\n") + "\nrigStackValue;";
    }

    function rigStackWithout(expression, ownerPrefix) {
        var parsed = rigStackParse(expression);
        if (!parsed) return String(expression || "");
        var kept = [];
        for (var i = 0; i < parsed.blocks.length; i++) {
            var block = parsed.blocks[i];
            var match = block.owner === ownerPrefix ||
                block.header.indexOf(ownerPrefix) === 0 ||
                block.header.indexOf("// " + ownerPrefix) === 0;
            if (!match) kept.push(block);
        }
        return rigStackBuild(kept);
    }

    function rigStackWith(expression, blockText) {
        var block = String(blockText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
        while (block.length > 0 && block.charAt(block.length - 1) === "\n") {
            block = block.substring(0, block.length - 1);
        }
        var blockLines = block.split("\n");
        var header = blockLines.length > 0 ? blockLines[0] : "";
        var footer = blockLines.length > 1 ? blockLines[blockLines.length - 1] : "";
        var owner = "";
        if (header.indexOf("// AutoCarousel:v11:") === 0 && header.length > 26 &&
                header.substring(header.length - 6) === " begin" &&
                footer === "// AutoCarousel:v11 end") {
            owner = "AutoCarousel";
        } else if (header.indexOf("// ProxRig:v10:") === 0 && header.length > 21 &&
                header.substring(header.length - 6) === " begin" &&
                footer === "// ProxRig:v10 end") {
            owner = "ProxRig";
        } else {
            return null;
        }
        var existing = String(expression || "");
        if (existing === "") {
            return rigStackBuild([{ owner: owner, header: header, text: block }]);
        }
        var parsed = rigStackParse(existing);
        if (!parsed) return null;
        var kept = [];
        for (var i = 0; i < parsed.blocks.length; i++) {
            if (parsed.blocks[i].owner !== owner) kept.push(parsed.blocks[i]);
        }
        kept.push({ owner: owner, header: header, text: block });
        return rigStackBuild(kept);
    }

    // ---- end of RigStack v1 ----

    // ========== OWNERSHIP METADATA ==========

    function splitCommentLines(comment) {
        return String(comment || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    }

    function stripRigLine(comment) {
        var lines = splitCommentLines(comment);
        var kept = [];
        for (var i = 0; i < lines.length; i++) {
            if (lines[i].indexOf(RIG_LINE_PREFIX) !== 0) kept.push(lines[i]);
        }
        return kept.join("\n");
    }

    function parseRigLine(comment) {
        var lines = splitCommentLines(comment);
        var line = "";
        for (var i = 0; i < lines.length; i++) {
            if (lines[i].indexOf(RIG_LINE_PREFIX) === 0) {
                line = lines[i];
                break;
            }
        }
        if (line === "") return null;
        var data = {};
        var parts = line.substring(RIG_LINE_PREFIX.length).split(";");
        for (i = 0; i < parts.length; i++) {
            var equal = parts[i].indexOf("=");
            if (equal > 0) data[parts[i].substring(0, equal)] = parts[i].substring(equal + 1);
        }
        if (!data.id || !data.role) return null;
        return data;
    }

    function buildRigLine(data) {
        var line = RIG_LINE_PREFIX + "id=" + data.id + ";role=" + data.role + ";";
        if (data.linkName) line += "link=" + data.linkName + ";";
        if (data.props) line += "props=" + data.props.join(",") + ";";
        if (data.offset) line += "offset=" + data.offset.join(",") + ";";
        if (data.lag !== undefined) line += "lag=" + data.lag + ";";
        if (data.seed !== undefined) line += "seed=" + data.seed + ";";
        return line;
    }

    function writeRigData(layer, data) {
        var userComment = stripRigLine(layer.comment);
        var line = buildRigLine(data);
        layer.comment = userComment === "" ? line : userComment + "\n" + line;
    }

    function clearRigData(layer) {
        layer.comment = stripRigLine(layer.comment);
    }

    function propertyIdsFromData(data) {
        if (!data || !data.props) return [];
        var raw = data.props.split(",");
        var result = [];
        for (var i = 0; i < raw.length; i++) {
            if (propertyDef(raw[i]) || raw[i] === "pose") result.push(raw[i]);
        }
        return result;
    }

    // Splits a RigStack ProxRig block header "// ProxRig:v10:<id>:<kind> begin" into [id, kind], or null.
    function expressionOwner(expression) {
        var parsed = rigStackParse(expression);
        if (!parsed) return null;
        var header = "";
        for (var i = 0; i < parsed.blocks.length; i++) {
            if (parsed.blocks[i].owner === "ProxRig") {
                header = parsed.blocks[i].header;
                break;
            }
        }
        if (!header) return null;
        var prefix = EXPRESSION_TAG + ":";
        var suffix = " begin";
        if (header.indexOf(prefix) !== 0 || header.substring(header.length - suffix.length) !== suffix) return null;
        var rest = header.substring(prefix.length, header.length - suffix.length);
        var colon = rest.indexOf(":");
        return colon === -1 ? null : [rest.substring(0, colon), rest.substring(colon + 1)];
    }

    function expressionIsOurs(property) {
        try {
            return expressionOwner(property.expression) !== null;
        } catch (error) {
            return false;
        }
    }

    function expressionOwnedBy(expression, instanceId, kind) {
        var owner = expressionOwner(expression);
        return !!owner && owner[0] === instanceId && (kind === undefined || owner[1] === kind);
    }

    function isShareableNewExpression(expression) {
        var text = String(expression || "");
        if (text === "") return true;
        var parsed = rigStackParse(text);
        if (!parsed) return false;
        for (var i = 0; i < parsed.blocks.length; i++) {
            if (parsed.blocks[i].owner === "ProxRig") return false;
        }
        return true;
    }

    function hasAutoCarouselBlock(expression) {
        var parsed = rigStackParse(expression);
        if (!parsed) return false;
        for (var i = 0; i < parsed.blocks.length; i++) {
            if (parsed.blocks[i].owner === "AutoCarousel") return true;
        }
        return false;
    }

    function forEachOwnedExpression(layer, instanceId, callback) {
        forEachProperty(layer, function (property) {
            var owner = null;
            try { owner = expressionOwner(property.expression); } catch (error) {}
            if (owner && owner[0] === instanceId) callback(property, owner[1]);
        });
    }

    function layerRigId(layer) {
        var data = parseRigLine(layer.comment);
        if (data) return data.id;
        // Metadata was removed by hand: fall back to the owned expressions.
        var found = "";
        var conflict = false;
        forEachProperty(layer, function (property) {
            if (conflict) return;
            var owner = null;
            try { owner = expressionOwner(property.expression); } catch (error) {}
            if (!owner) return;
            if (found && found !== owner[0]) {
                conflict = true;
                return;
            }
            found = owner[0];
        });
        return conflict ? "" : found;
    }

    function findControllers(comp, instanceId) {
        var controllers = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var data = parseRigLine(comp.layer(i).comment);
            if (data && data.id === instanceId && data.role === "controller") controllers.push(comp.layer(i));
        }
        return controllers;
    }

    function findController(comp, instanceId) {
        var controllers = findControllers(comp, instanceId);
        return controllers.length === 1 ? controllers[0] : null;
    }

    function findRigMembers(comp, instanceId) {
        var members = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            var data = parseRigLine(layer.comment);
            if (data && data.id === instanceId && data.role === "target") members.push(layer);
            else if (!data && layerRigId(layer) === instanceId) members.push(layer);
        }
        return members;
    }

    function instanceExists(comp, instanceId) {
        return findControllers(comp, instanceId).length > 0 || findRigMembers(comp, instanceId).length > 0;
    }

    function newInstanceId(comp) {
        var base = "pr_" + new Date().getTime();
        var candidate;
        do {
            instanceCounter++;
            candidate = base + "_" + instanceCounter;
        } while (instanceExists(comp, candidate));
        return candidate;
    }

    // `lookup` defaults to layerRigId; the panel passes a cached reader.
    function selectionRigIds(layers, lookup) {
        var read = lookup || layerRigId;
        var ids = [];
        for (var i = 0; i < layers.length; i++) {
            var id = read(layers[i]);
            if (id && arrayIndexOf(ids, id) === -1) ids.push(id);
        }
        return ids;
    }

    function layerHasOldReaction(layer) {
        var found = false;
        forEachProperty(layer, function (property) {
            var expression = String(property.expression || "");
            if ((expression.indexOf(EXPRESSION_PREFIX) === 0 &&
                    expression.indexOf(EXPRESSION_TAG + ":") !== 0) ||
                    expression.indexOf(OLD_EXPRESSION_PREFIX) === 0) {
                found = true;
            }
        });
        var lines = splitCommentLines(layer.comment);
        for (var i = 0; i < lines.length; i++) {
            if ((lines[i].indexOf("ProxRig:v") === 0 && lines[i].indexOf(RIG_LINE_PREFIX) !== 0) ||
                    lines[i].indexOf(OLD_CONTROL_PREFIX) === 0 ||
                    lines[i].indexOf(OLD_FIELD_CONTROL_PREFIX) === 0) {
                found = true;
            }
        }
        return found;
    }

    function layerHasConflictingOwnedExpression(layer, instanceId) {
        var conflict = false;
        forEachProperty(layer, function (property) {
            if (conflict) return;
            var owner = null;
            try { owner = expressionOwner(property.expression); } catch (error) {}
            if (owner && owner[0] !== instanceId) conflict = true;
        });
        if (conflict) return true;
        for (var i = 0; i < PROPERTY_DEFS.length; i++) {
            var property = targetProperty(layer, PROPERTY_DEFS[i].id);
            if (property && expressionIsOurs(property)) {
                var propOwner = expressionOwner(property.expression);
                if (!propOwner || propOwner[0] !== instanceId ||
                        (propOwner[1] !== PROPERTY_DEFS[i].id && propOwner[1].indexOf("pose:") !== 0)) {
                    return true;
                }
            }
        }
        return false;
    }

    // mode: "rig" (one v10 reaction), "old", "mixed", or "new".
    function selectionContext(comp, layers, lookup) {
        var ids = selectionRigIds(layers, lookup);
        var old = false;
        for (var i = 0; i < layers.length; i++) {
            if (layerHasOldReaction(layers[i])) old = true;
        }
        if (ids.length === 1 && !old) return { mode: "rig", id: ids[0] };
        if (ids.length === 0 && old) return { mode: "old", id: "" };
        if (ids.length > 1 || (ids.length > 0 && old)) return { mode: "mixed", id: "" };
        return { mode: "new", id: "" };
    }

    // ========== EFFECT HELPERS ==========

    function effectParade(layer) {
        try { return layer.property("ADBE Effect Parade"); } catch (error) { return null; }
    }

    function findEffect(layer, name, matchName) {
        var parade = effectParade(layer);
        if (!parade) return null;
        for (var i = 1; i <= parade.numProperties; i++) {
            var effect = parade.property(i);
            if (effect.name === name && (!matchName || effect.matchName === matchName)) return effect;
        }
        return null;
    }

    function effectMatchCount(layer, name, matchName) {
        var parade = effectParade(layer);
        if (!parade || !name) return 0;
        var count = 0;
        for (var i = 1; i <= parade.numProperties; i++) {
            var effect = parade.property(i);
            if (effect.name === name && (!matchName || effect.matchName === matchName)) count++;
        }
        return count;
    }

    function findUniqueEffect(layer, name, matchName) {
        if (effectMatchCount(layer, name, matchName) !== 1) return null;
        return findEffect(layer, name, matchName);
    }

    function removeEffect(effect) {
        if (!effect) return;
        try { effect.remove(); } catch (error) {}
    }

    function propertyIsAnimated(property) {
        try {
            if (property.canSetExpression && String(property.expression || "") !== "") return true;
        } catch (expressionError) {}
        try { if (property.numKeys > 0) return true; } catch (keyError) {}
        return false;
    }

    function effectIsAnimated(effect) {
        var property = null;
        try { property = effect.property(1); } catch (error) {}
        return !!property && propertyIsAnimated(property);
    }

    function propertyTreeHasUserAnimation(group) {
        if (!group) return false;
        var count = 0;
        try { count = group.numProperties; } catch (countError) { return false; }
        for (var i = 1; i <= count; i++) {
            var property = null;
            try { property = group.property(i); } catch (propertyError) {}
            if (!property) continue;
            if (propertyIsAnimated(property) || propertyTreeHasUserAnimation(property)) return true;
        }
        return false;
    }

    // Returns N for a "Driver N" Layer Control, otherwise 0.
    function driverNumber(effect) {
        if (!effect || effect.matchName !== LAYER_CONTROL || effect.name.indexOf(DRIVER_PREFIX) !== 0) return 0;
        var suffix = effect.name.substring(DRIVER_PREFIX.length);
        var number = parseInt(suffix, 10);
        return number > 0 && String(number) === suffix ? number : 0;
    }

    // Driver 1, Driver 2, ... up to the first gap.
    function driverEffects(controller) {
        var effects = [];
        for (var i = 1; ; i++) {
            var effect = findEffect(controller, DRIVER_PREFIX + i, LAYER_CONTROL);
            if (!effect) break;
            effects.push(effect);
        }
        return effects;
    }

    function generatedControllerEffectKind(effect) {
        if (!effect) return "";
        if (effect.name === RANGE_NAME && effect.matchName === SLIDER) return RANGE_NAME;
        for (var o = 0; o < OPTION_DEFS.length; o++) {
            if (effect.name === OPTION_DEFS[o].name && effect.matchName === OPTION_DEFS[o].matchName) return effect.name;
        }
        for (var i = 0; i < PROPERTY_DEFS.length; i++) {
            if (effect.name === PROPERTY_DEFS[i].effectName &&
                    effect.matchName === PROPERTY_DEFS[i].effectMatchName) {
                return effect.name;
            }
        }
        if (effect.name === POSE_NAME && effect.matchName === LAYER_CONTROL) return POSE_NAME;
        return driverNumber(effect) > 0 ? effect.name : "";
    }

    // True when Driver controls run 1..N with no gaps or duplicates.
    function driverControlSequenceIsSafe(controller) {
        var effects = effectParade(controller);
        if (!effects) return true;
        var counts = [];
        var maximum = 0;
        for (var i = 1; i <= effects.numProperties; i++) {
            var number = driverNumber(effects.property(i));
            if (number > 0) {
                counts[number] = (counts[number] || 0) + 1;
                maximum = Math.max(maximum, number);
            }
        }
        for (var slot = 1; slot <= maximum; slot++) {
            if (counts[slot] !== 1) return false;
        }
        return true;
    }

    function controllerHasUserContent(controller) {
        if (!controller) return false;
        if (stripRigLine(controller.comment).replace(/^\s+|\s+$/g, "") !== "") return true;
        try {
            var markers = controller.property("ADBE Marker");
            if (markers && markers.numKeys > 0) return true;
        } catch (markerError) {}
        try {
            var vectors = controller.property("ADBE Root Vectors Group");
            if (vectors && vectors.numProperties > 0) return true;
        } catch (vectorError) {}
        try {
            var masks = controller.property("ADBE Mask Parade");
            if (masks && masks.numProperties > 0) return true;
        } catch (maskError) {}
        var effects = effectParade(controller);
        if (effects) {
            if (!driverControlSequenceIsSafe(controller)) return true;
            var seenKinds = {};
            for (var i = 1; i <= effects.numProperties; i++) {
                var effect = effects.property(i);
                var kind = generatedControllerEffectKind(effect);
                if (!kind || seenKinds[kind] || effectIsAnimated(effect)) return true;
                seenKinds[kind] = true;
            }
        }
        return propertyTreeHasUserAnimation(controller.property("ADBE Transform Group"));
    }

    function uniqueLayerName(comp, base) {
        var candidate = base;
        var suffix = 2;
        var collision = true;
        while (collision) {
            collision = false;
            for (var i = 1; i <= comp.numLayers; i++) {
                if (comp.layer(i).name === candidate) {
                    collision = true;
                    break;
                }
            }
            if (collision) {
                candidate = base + " " + suffix;
                suffix++;
            }
        }
        return candidate;
    }

    function uniqueEffectName(layer, base) {
        var candidate = base;
        var suffix = 2;
        while (findEffect(layer, candidate, null)) {
            candidate = base + " " + suffix;
            suffix++;
        }
        return candidate;
    }

    function addNamedEffect(layer, matchName, name) {
        var parade = effectParade(layer);
        if (!parade) throw refuse(layer.name + " can't hold ProxRig controls.");
        var effect = parade.addProperty(matchName);
        effect.name = name;
        return effect;
    }

    function ensureEffect(layer, name, matchName, defaultValue, addedNames) {
        var effect = findEffect(layer, name, matchName);
        if (!effect && findEffect(layer, name, null)) {
            throw refuse("The guide has an incompatible \"" + name + "\" control.");
        }
        if (!effect) {
            effect = addNamedEffect(layer, matchName, name);
            if (addedNames) addedNames.push(name);
            if (defaultValue !== undefined) effect.property(1).setValue(defaultValue);
        }
        return effect;
    }

    function validateDriverControls(controller) {
        if (!driverControlSequenceIsSafe(controller)) {
            throw refuse("The guide has duplicate or missing Driver controls.");
        }
        var effects = driverEffects(controller);
        for (var i = 0; i < effects.length; i++) {
            if (effectIsAnimated(effects[i])) throw refuse("The guide's Driver controls are animated.");
        }
    }

    function validateUpdateControlIdentity(controller, members, instanceId) {
        var names = [RANGE_NAME, POSE_NAME];
        for (var o = 0; o < OPTION_DEFS.length; o++) names.push(OPTION_DEFS[o].name);
        for (var p = 0; p < PROPERTY_DEFS.length; p++) names.push(PROPERTY_DEFS[p].effectName);
        for (var n = 0; n < names.length; n++) {
            if (effectMatchCount(controller, names[n], null) > 1) {
                throw refuse("The guide has duplicate \"" + names[n] + "\" controls.");
            }
        }
        for (var i = 0; i < members.length; i++) {
            if (effectMatchCount(members[i], targetLinkName(members[i], instanceId), LAYER_CONTROL) > 1) {
                throw refuse(members[i].name + " has duplicate ProxRig links.");
            }
        }
    }

    function setLayerControl(effect, layer) {
        effect.property(1).setValue(layer.index);
    }

    function layerFromControl(effect, comp) {
        if (!effect) return null;
        try {
            var value = effect.property(1).value;
            if (value && value.index) return value;
            if (typeof value === "number" && value >= 1 && value <= comp.numLayers) return comp.layer(value);
        } catch (error) {}
        return null;
    }

    // AE 26.5 re-points a Layer Control to its own layer when the linked
    // layer is deleted, so a self-reference means "deleted".
    function controllerDrivers(controller, comp) {
        var effects = driverEffects(controller);
        var drivers = [];
        for (var i = 0; i < effects.length; i++) {
            var layer = layerFromControl(effects[i], comp);
            if (layer && !isCameraOrLight(layer) && !sameLayer(layer, controller)) drivers.push(layer);
        }
        return drivers;
    }

    function controllerPoseLayer(controller, comp) {
        var effect = findUniqueEffect(controller, POSE_NAME, LAYER_CONTROL);
        if (!effect) return null;
        var layer = layerFromControl(effect, comp);
        return layer && !sameLayer(layer, controller) ? layer : null;
    }

    function driverControlSnapshot(controller) {
        var effects = driverEffects(controller);
        var snapshot = [];
        for (var i = 0; i < effects.length; i++) {
            snapshot.push({ name: effects[i].name, value: effects[i].property(1).value });
        }
        return snapshot;
    }

    // Removes Driver controls numbered from `first` upward. References are
    // reacquired by name because removal invalidates held effect objects.
    function removeDriverControlsFrom(controller, first) {
        for (var i = first; ; i++) {
            var effect = findEffect(controller, DRIVER_PREFIX + i, LAYER_CONTROL);
            if (!effect) break;
            effect.remove();
        }
    }

    function restoreDriverControls(controller, snapshot) {
        removeDriverControlsFrom(controller, 1);
        for (var i = 0; i < snapshot.length; i++) {
            var restored = addNamedEffect(controller, LAYER_CONTROL, snapshot[i].name);
            restored.property(1).setValue(snapshot[i].value);
        }
    }

    function effectOrderSnapshot(controller) {
        var effects = effectParade(controller);
        var snapshot = [];
        if (!effects) return snapshot;
        for (var i = 1; i <= effects.numProperties; i++) {
            var effect = effects.property(i);
            var occurrence = 1;
            for (var previous = 1; previous < i; previous++) {
                var earlier = effects.property(previous);
                if (earlier.name === effect.name && earlier.matchName === effect.matchName) occurrence++;
            }
            snapshot.push({ name: effect.name, matchName: effect.matchName, occurrence: occurrence });
        }
        return snapshot;
    }

    function findEffectOccurrence(layer, name, matchName, occurrence) {
        var effects = effectParade(layer);
        if (!effects) return null;
        var seen = 0;
        for (var i = 1; i <= effects.numProperties; i++) {
            var effect = effects.property(i);
            if (effect.name === name && effect.matchName === matchName) {
                seen++;
                if (seen === occurrence) return effect;
            }
        }
        return null;
    }

    function restoreEffectOrder(controller, snapshot) {
        for (var i = snapshot.length - 1; i >= 0; i--) {
            var effect = findEffectOccurrence(controller, snapshot[i].name,
                snapshot[i].matchName, snapshot[i].occurrence);
            if (effect) effect.moveTo(1);
        }
    }

    function orderControllerEffects(controller, propertyIds, driverCount) {
        var ordered = [{ name: RANGE_NAME, matchName: SLIDER }];
        var i;
        for (i = 0; i < OPTION_DEFS.length; i++) {
            ordered.push({ name: OPTION_DEFS[i].name, matchName: OPTION_DEFS[i].matchName });
        }
        for (i = 0; i < propertyIds.length; i++) {
            var definition = propertyDef(propertyIds[i]);
            if (definition) ordered.push({ name: definition.effectName, matchName: definition.effectMatchName });
        }
        if (arrayIndexOf(propertyIds, "pose") !== -1) {
            ordered.push({ name: POSE_NAME, matchName: LAYER_CONTROL });
        }
        for (i = 1; i <= driverCount; i++) ordered.push({ name: DRIVER_PREFIX + i, matchName: LAYER_CONTROL });
        // Move each control to the top in reverse order, reacquiring every
        // reference because moveTo invalidates the others.
        for (i = ordered.length - 1; i >= 0; i--) {
            try {
                findEffect(controller, ordered[i].name, ordered[i].matchName).moveTo(1);
            } catch (error) {
                throw new Error("After Effects could not order the guide controls.");
            }
        }
    }

    function ensureControllerEffects(controller, drivers, propertyIds, addedNames, poseLayer) {
        ensureEffect(controller, RANGE_NAME, SLIDER, DEFAULT_RANGE, addedNames);
        var i;
        for (i = 0; i < OPTION_DEFS.length; i++) {
            ensureEffect(controller, OPTION_DEFS[i].name, OPTION_DEFS[i].matchName, OPTION_DEFS[i].defaultValue, addedNames);
        }
        for (i = 0; i < propertyIds.length; i++) {
            var definition = propertyDef(propertyIds[i]);
            if (definition) {
                ensureEffect(controller, definition.effectName, definition.effectMatchName,
                    definition.defaultAmount, addedNames);
            }
        }
        if (arrayIndexOf(propertyIds, "pose") !== -1 && poseLayer) {
            setLayerControl(ensureEffect(controller, POSE_NAME, LAYER_CONTROL, undefined, addedNames), poseLayer);
        }
        for (i = 0; i < drivers.length; i++) {
            setLayerControl(ensureEffect(controller, DRIVER_PREFIX + (i + 1), LAYER_CONTROL, undefined, addedNames),
                drivers[i]);
        }
        removeDriverControlsFrom(controller, drivers.length + 1);
        orderControllerEffects(controller, propertyIds, drivers.length);
    }

    // The target's link name from metadata, or from its owned expression when
    // the metadata was removed by hand.
    function targetLinkName(layer, instanceId) {
        var data = parseRigLine(layer.comment);
        if (data && data.link) return data.link;
        var found = "";
        forEachOwnedExpression(layer, instanceId, function (property) {
            if (found) return;
            var parsed = rigStackParse(property.expression);
            if (!parsed) return;
            var blockText = "";
            for (var b = 0; b < parsed.blocks.length; b++) {
                if (parsed.blocks[b].owner === "ProxRig") {
                    blockText = parsed.blocks[b].text;
                    break;
                }
            }
            var token = 'effect("';
            var start = blockText.indexOf(token);
            if (start === -1) return;
            start += token.length;
            var end = blockText.indexOf('")(1)', start);
            if (end > start) found = blockText.substring(start, end);
        });
        return found;
    }

    function ensureTargetLink(layer, controller, name, addedLinks) {
        var effect = name ? findEffect(layer, name, LAYER_CONTROL) : null;
        if (!effect) {
            name = uniqueEffectName(layer, LINK_NAME);
            effect = addNamedEffect(layer, LAYER_CONTROL, name);
            addedLinks.push({ layer: layer, name: name });
        } else {
            if (effectIsAnimated(effect)) throw refuse(layer.name + " has an animated ProxRig link.");
            if (!sameLayer(layerFromControl(effect, layer.containingComp), controller)) {
                throw refuse(layer.name + " has a changed ProxRig link.");
            }
        }
        setLayerControl(effect, controller);
        return name;
    }

    // ========== VISIBLE CENTER ==========

    // Capture a stable 2D source-bounds center at Create/Update time. Keeping
    // this offset fixed avoids Scale/Rotation expression cycles. Raster-effect
    // halos are intentionally outside sourceRectAtTime and are not included.
    function twoDVisibleCenterOffset(layer, time) {
        if (is3DLayer(layer)) return [0, 0, 0];
        var rect;
        try { rect = layer.sourceRectAtTime(time, false); } catch (error) { return [0, 0, 0]; }
        if (!rect) return [0, 0, 0];
        var anchor = transformProperty(layer, "ADBE Anchor Point").valueAtTime(time, true);
        var scale = transformProperty(layer, "ADBE Scale").valueAtTime(time, true);
        var rotation = transformProperty(layer, "ADBE Rotate Z").valueAtTime(time, true);
        var dx = rect.left + rect.width / 2 - anchor[0];
        var dy = rect.top + rect.height / 2 - anchor[1];
        var sx = scale[0] / 100;
        var sy = scale[1] / 100;
        var radians = rotation * Math.PI / 180;
        var cosine = Math.cos(radians);
        var sine = Math.sin(radians);
        return [
            dx * sx * cosine - dy * sy * sine,
            dx * sx * sine + dy * sy * cosine,
            0
        ];
    }

    function parentScaleIsInvertible(layer, time) {
        var parent = null;
        try { parent = layer.parent; } catch (error) {}
        while (parent) {
            var scale = transformProperty(parent, "ADBE Scale");
            if (!scale) return false;
            var value = scale.valueAtTime(time, false);
            if (Math.abs(value[0]) < 0.0001 || Math.abs(value[1]) < 0.0001 ||
                    (is3DLayer(layer) && value.length > 2 && Math.abs(value[2]) < 0.0001)) return false;
            try { parent = parent.parent; } catch (parentError) { parent = null; }
        }
        return true;
    }

    // ---- Ported from cascade/Cascade.jsx 1d4b2a6 ----

    function isIndexedGroup(group) {
        try { return group.propertyType === PropertyType.INDEXED_GROUP; } catch (error) { return false; }
    }

    function isLeafProperty(property) {
        try { return property.propertyType === PropertyType.PROPERTY; } catch (error) { return false; }
    }

    // One step of a property path. Children of indexed groups (effects,
    // shape groups, masks, text animators) are named by the user, so they
    // are identified by name and by their position among same-type siblings.
    function childSegments(group) {
        var count = 0;
        try { count = group.numProperties; } catch (countError) { return []; }
        var indexed = isIndexedGroup(group);
        var children = [];
        var i;
        for (i = 1; i <= count; i++) {
            var child = null;
            try { child = group.property(i); } catch (childError) {}
            var matchName = "";
            var name = "";
            try { matchName = child.matchName; name = child.name; } catch (nameError) {}
            children.push({ property: child, index: i, matchName: matchName, name: name });
        }
        var segments = [];
        for (i = 0; i < children.length; i++) {
            var ordinal = 0;
            var sameName = 0;
            for (var j = 0; j < children.length; j++) {
                if (matchKey(children[j].matchName) === matchKey(children[i].matchName) && j <= i) ordinal++;
                if (children[j].name === children[i].name) sameName++;
            }
            segments.push({
                property: children[i].property,
                index: children[i].index,
                matchName: children[i].matchName,
                name: children[i].name,
                ordinal: ordinal,
                indexed: indexed,
                nameUnique: sameName === 1
            });
        }
        return segments;
    }

    function walkProperties(group, path, segments, visit) {
        var children = childSegments(group);
        for (var i = 0; i < children.length; i++) {
            var child = children[i];
            if (!child.property) continue;
            var childPath = path.concat([child.index]);
            var childSegs = segments.concat([{
                matchName: child.matchName,
                name: child.name,
                index: child.index,
                ordinal: child.ordinal,
                indexed: child.indexed,
                nameUnique: child.nameUnique
            }]);
            if (isLeafProperty(child.property)) visit(child.property, childPath, childSegs);
            else walkProperties(child.property, childPath, childSegs, visit);
        }
    }

    function propertyAtPath(layer, path) {
        var current = layer;
        for (var i = 0; i < path.length; i++) {
            current = current.property(path[i]);
            if (!current) return null;
        }
        return current;
    }

    function pathText(path) {
        return path.join(".");
    }

    // Pseudo effects (Dropdown Menu Control) get a unique match name per
    // instance, so they are compared without that unique part.
    function matchKey(matchName) {
        return String(matchName).replace(/^Pseudo\/@@[A-Za-z0-9+\/=]*/, "Pseudo/@@");
    }

    function isPseudo(matchName) {
        return String(matchName).indexOf("Pseudo/") === 0;
    }

    function accessorCode(segments) {
        var code = "";
        for (var i = 0; i < segments.length; i++) {
            var segment = segments[i];
            if (!segment.indexed && isPseudo(segment.matchName)) code += "(" + segment.index + ")";
            else if (!segment.indexed) code += "(\"" + escapeExpressionString(segment.matchName) + "\")";
            else if (segment.nameUnique) code += "(\"" + escapeExpressionString(segment.name) + "\")";
            else code += "(" + segment.index + ")";
        }
        return code;
    }

    function segmentKey(segments) {
        var parts = [];
        for (var i = 0; i < segments.length; i++) {
            parts.push(matchKey(segments[i].matchName) + (segments[i].indexed ? "#" + segments[i].ordinal : ""));
        }
        return parts.join("/").replace(/[\r\n]/g, " ");
    }

    function segmentLabel(segments) {
        var names = [];
        for (var i = 0; i < segments.length; i++) names.push(segments[i].name);
        return names.join(SEPARATOR);
    }

    // Target lookup: the same name and match name, otherwise the same
    // match name at the same position among same-type siblings.
    function resolveSegments(layer, segments) {
        var group = layer;
        var path = [];
        for (var i = 0; i < segments.length; i++) {
            var segment = segments[i];
            var children = childSegments(group);
            var found = null;
            var c;
            if (!segment.indexed) {
                for (c = 0; c < children.length; c++) {
                    if (matchKey(children[c].matchName) === matchKey(segment.matchName)) { found = children[c]; break; }
                }
            } else {
                for (c = 0; c < children.length; c++) {
                    if (matchKey(children[c].matchName) === matchKey(segment.matchName) &&
                            children[c].name === segment.name && children[c].nameUnique) {
                        found = children[c];
                        break;
                    }
                }
                if (!found) {
                    for (c = 0; c < children.length; c++) {
                        if (matchKey(children[c].matchName) === matchKey(segment.matchName) &&
                                children[c].ordinal === segment.ordinal) {
                            found = children[c];
                            break;
                        }
                    }
                }
            }
            if (!found || !found.property) return null;
            path.push(found.index);
            group = found.property;
        }
        return isLeafProperty(group) ? { property: group, path: path } : null;
    }

    function transformGroup(layer) {
        try { return layer.property("ADBE Transform Group"); } catch (error) { return null; }
    }

    function transformChild(layer, matchName) {
        var transform = transformGroup(layer);
        if (!transform) return null;
        var property = null;
        try { property = transform.property(matchName); } catch (error) {}
        if (!property) return null;
        return { property: property, path: [transform.propertyIndex, property.propertyIndex] };
    }

    function layerDimensions(layer) {
        try { return layer.threeDLayer ? 3 : 2; } catch (error) { return 2; }
    }

    function supportedValueType(type) {
        return type === PropertyValueType.OneD ||
            type === PropertyValueType.TwoD ||
            type === PropertyValueType.ThreeD ||
            type === PropertyValueType.TwoD_SPATIAL ||
            type === PropertyValueType.ThreeD_SPATIAL ||
            type === PropertyValueType.COLOR;
    }

    function separatedComponent(property) {
        var matchName = "";
        try { matchName = property.matchName; } catch (error) {}
        var match = /^ADBE Position_([012])$/.exec(matchName);
        return match ? Number(match[1]) : -1;
    }

    function allKeysHold(property) {
        try {
            for (var i = 1; i <= property.numKeys; i++) {
                if (property.keyInInterpolationType(i) !== KeyframeInterpolationType.HOLD ||
                        property.keyOutInterpolationType(i) !== KeyframeInterpolationType.HOLD) {
                    return false;
                }
            }
            return true;
        } catch (error) {
            return false;
        }
    }

    function isDropdown(property) {
        try { return property.isDropdownEffect === true; } catch (error) { return false; }
    }

    // Pose properties that the separation state hides from the timeline.
    function hiddenBySeparation(property) {
        try {
            if (property.isSeparationLeader && property.dimensionsSeparated) return true;
            if (property.isSeparationFollower && !property.separationLeader.dimensionsSeparated) return true;
        } catch (error) {}
        return false;
    }

    function sourceRefusal(property) {
        var matchName = "";
        try { matchName = property.matchName; } catch (nameError) {}
        if (arrayIndexOf(UNCOPIED_MATCH_NAMES, matchName) !== -1) return "not copied";
        var type = null;
        try { type = property.propertyValueType; } catch (typeError) {}
        if (!supportedValueType(type)) return "not copied";
        if (!property.canSetExpression) return "cannot take an expression";
        return "";
    }

    function makeSource(layer, property, path, segments) {
        var matchName = property.matchName;
        var type = property.propertyValueType;
        var checkbox = type === PropertyValueType.OneD && segments[0].matchName === "ADBE Effect Parade" &&
            allKeysHold(property);
        var hold = isDropdown(property) || checkbox;
        var kind = KIND_ADD;
        if (hold) kind = KIND_EXACT;
        else if (type === PropertyValueType.COLOR) kind = KIND_COLOR;
        else if (arrayIndexOf(PROPORTIONAL_MATCH_NAMES, matchName) !== -1) kind = KIND_SCALE;
        var inTransform = segments.length === 2 && segments[0].matchName === "ADBE Transform Group";
        return {
            key: segmentKey(segments),
            accessor: accessorCode(segments),
            label: segmentLabel(segments),
            path: path,
            segments: segments,
            matchName: matchName,
            valueType: type,
            kind: kind,
            hold: hold,
            separated: inTransform ? separatedComponent(property) : -1,
            combinedPosition: inTransform && matchName === "ADBE Position",
            dimensions: layerDimensions(layer)
        };
    }

    function scanPoseLayer(layer) {
        var sources = [];
        var skipped = [];
        var keyed = 0;
        walkProperties(layer, [], [], function (property, path, segments) {
            var keys = 0;
            try { keys = property.numKeys; } catch (keyError) {}
            if (keys < 2 || hiddenBySeparation(property)) return;
            keyed++;
            var reason = sourceRefusal(property);
            if (reason) {
                skipped.push(layer.name + SEPARATOR + segmentLabel(segments) + ": " + reason + ".");
                return;
            }
            sources.push(makeSource(layer, property, path, segments));
        });
        return { sources: sources, skipped: skipped, keyed: keyed };
    }

    function mapSource(follower, source) {
        var position;
        var followerDims = layerDimensions(follower);
        if (source.separated >= 0) {
            if (source.separated >= followerDims) return [];
            position = transformChild(follower, "ADBE Position");
            if (!position) return null;
            if (position.property.dimensionsSeparated) {
                var component = transformChild(follower, "ADBE Position_" + source.separated);
                return component ? [{ property: component.property, path: component.path, src: -1, dst: -1 }] : null;
            }
            return [{ property: position.property, path: position.path, src: -1, dst: source.separated }];
        }
        if (source.combinedPosition) {
            position = transformChild(follower, "ADBE Position");
            if (!position) return null;
            if (!position.property.dimensionsSeparated) {
                return [{ property: position.property, path: position.path, src: -1, dst: -1 }];
            }
            var mapped = [];
            var count = Math.min(source.dimensions, followerDims);
            for (var k = 0; k < count; k++) {
                var separated = transformChild(follower, "ADBE Position_" + k);
                if (separated) mapped.push({ property: separated.property, path: separated.path, src: k, dst: -1 });
            }
            return mapped.length > 0 ? mapped : null;
        }
        var resolved = resolveSegments(follower, source.segments);
        return resolved ? [{ property: resolved.property, path: resolved.path, src: -1, dst: -1 }] : null;
    }

    function isColorType(type) {
        return type === PropertyValueType.COLOR;
    }

    function targetRefusal(property, source, part, instanceId, targetLayer) {
        if (!property.canSetExpression) return "cannot take an expression";
        if (property.matchName === "ADBE Time Remapping" && targetLayer && targetLayer.timeRemapEnabled === false) {
            return "Time Remap is not enabled";
        }
        var type = null;
        try { type = property.propertyValueType; } catch (typeError) {}
        if (!supportedValueType(type)) return "has a different type";
        if (part.src < 0 && part.dst < 0 && isColorType(type) !== isColorType(source.valueType)) {
            return "has a different type";
        }
        var expression = String(property.expression || "");
        if (expression !== "" && !expressionOwnedBy(expression, instanceId) && !isShareableNewExpression(expression)) {
            return "has its own expression";
        }
        return "";
    }

    function matchFollower(follower, sources, instanceId) {
        var targets = [];
        var skipped = [];
        for (var s = 0; s < sources.length; s++) {
            var source = sources[s];
            var mapped = mapSource(follower, source);
            if (mapped === null) {
                skipped.push(follower.name + SEPARATOR + source.label + ": no match.");
                continue;
            }
            for (var m = 0; m < mapped.length; m++) {
                var part = { source: s, src: mapped[m].src, dst: mapped[m].dst };
                var reason = targetRefusal(mapped[m].property, source, part, instanceId, follower);
                if (reason) {
                    skipped.push(follower.name + SEPARATOR + source.label + ": " + reason + ".");
                    continue;
                }
                var target = null;
                for (var t = 0; t < targets.length; t++) {
                    if (pathText(targets[t].path) === pathText(mapped[m].path)) target = targets[t];
                }
                if (!target) {
                    target = {
                        path: mapped[m].path,
                        key: source.separated >= 0 || source.combinedPosition ?
                            "ADBE Transform Group/" + mapped[m].property.matchName : source.key,
                        label: source.label,
                        parts: []
                    };
                    targets.push(target);
                }
                target.parts.push(part);
            }
        }
        return { targets: targets, skipped: skipped };
    }

    // ---- end of port ----

    // ========== EXPRESSION BUILDER ==========

    // Shared expression helpers. center(L,t) is a driver's world center at
    // time t: the visible-bounds center for 2D layers, the anchor for 3D.
    var EXPRESSION_HELPERS = [
        "function cl(v,a,b){return Math.max(a,Math.min(b,v));}",
        "function xyz(v){return [v[0],v[1],v.length>2?v[2]:0];}",
        "function ds(a,b){var x=a[0]-b[0],y=a[1]-b[1],z=a[2]-b[2];return Math.sqrt(x*x+y*y+z*z);}",
        "function center(L,t){try{if(!L.hasVideo)return null;var a=L.anchorPoint.valueAtTime(t);if(a.length>2)return xyz(L.toWorld(a,t));var r=L.sourceRectAtTime(t,false);return xyz(L.toWorld([r.left+r.width/2,r.top+r.height/2,0],t));}catch(e){return null;}}"
    ];

    var POSE_EXPRESSION_HELPERS = [
        "function pcopy(v){if(typeof v==\"number\")return v;var o=[];for(var i=0;i<v.length;i++)o.push(v[i]);return o;}",
        "function ppart(v,i){return i<0||typeof v==\"number\"?v:v[i];}",
        "function pmix(own,full,rest,kind,s){if(kind==2)return s>=0.5?full:own;if(kind==3)return own+s*(full-own);if(kind==1&&Math.abs(rest)>0.000001)return own*(1+s*(full/rest-1));return own+s*(full-rest);}",
        "function pmixAll(own,full,rest,kind,s){if(typeof full==\"number\")full=[full];if(typeof rest==\"number\")rest=[rest];if(typeof own==\"number\")return pmix(own,full[0],rest[0],kind,s);var o=[];for(var i=0;i<own.length;i++)o.push(i<full.length?pmix(own[i],full[i],rest[i],kind,s):own[i]);return o;}"
    ];

    function wrapRigStackBlock(instanceId, kind, innerLines, existingExpression) {
        var header = EXPRESSION_TAG + ":" + instanceId + ":" + kind + " begin";
        var block = [header, "rigStackValue = (function (value) {", "try {"]
            .concat(innerLines)
            .concat(["return react(value);", "} catch (e) { return value; }", "})(rigStackValue);", EXPRESSION_TAG + " end"]);
        return rigStackWith(existingExpression || "", block.join("\n"));
    }

    function reactPreambleLines(config, unmove, isPosition) {
        var lines = [];
        // Read .value explicitly: a Property object is always truthy.
        lines.push("function opt(n){try{var p=C.effect(n)(1),v=p&&p.value!==undefined?p.value:p;return isFinite(v)?+v:0;}catch(e){return 0;}}");
        lines.push('var I=cl(opt("Inner Range"),0,R),K=opt("Combine")?1:0,vf=1+opt("Variation")/100*' +
            numberLiteral(config.seed || 0) + ";");
        lines.push('var td=time-Math.max(0,opt("Delay"))*cl(' + numberLiteral(config.lag || 0) + "/R,0,1);");
        // Strength: 1 inside Inner Range, easing out (1-u^2) to 0 at Range.
        lines.push("function fall(d){if(d<=I)return 1;var w=R-I;if(w<0.001)return 0;var u=cl((d-I)/w,0,1);return 1-u*u;}");
        // [strength, pull vector]. Nearest: the nearest driver only. Combine:
        // strengths add up to 1 and pulls add up to length 1.
        lines.push("function field(q,pts){var s=0,v=[0,0,0],bd=1e100;for(var n=0;n<pts.length;n++){var x=pts[n][0]-q[0],y=pts[n][1]-q[1],z=pts[n][2]-q[2],d=Math.sqrt(x*x+y*y+z*z),w=fall(d),u=d>0.000001?[x/d*w,y/d*w,z/d*w]:[0,0,0];if(K){s+=w;v=[v[0]+u[0],v[1]+u[1],v[2]+u[2]];}else if(d<bd){bd=d;s=w;v=u;}}if(K){s=Math.min(1,s);var m=Math.sqrt(v[0]*v[0]+v[1]*v[1]+v[2]*v[2]);if(m>1)v=[v[0]/m,v[1]/m,v[2]/m];}return [s,v[0],v[1],v[2]];}");
        if (unmove) {
            lines.push("function unmove(q,pts,a){if(!q||!pts.length||Math.abs(a)<0.000001)return q;" +
                "var dq=[],reach=R+Math.abs(a),inReach=false;for(var n=0;n<pts.length;n++){dq.push(ds(pts[n],q));if(dq[n]<reach)inReach=true;}if(!inReach)return q;" +
                "function fwd(g){var f=field(g,pts);return [g[0]+f[1]*a,g[1]+f[2]*a,g[2]+f[3]*a];}" +
                "function solve(pp){var g=[q[0],q[1],q[2]];for(var k=0;k<20;k++){var f=field(g,pp),ng=[q[0]-f[1]*a,q[1]-f[2]*a,q[2]-f[3]*a],ch=ds(ng,g);g=ng;if(ch<0.01)break;}return g;}" +
                "if(K){var g=solve(pts);return ds(fwd(g),q)<0.05?g:q;}" +
                "var tried=[];for(var t=0;t<pts.length;t++){var j=-1;for(n=0;n<pts.length;n++)if(!tried[n]&&dq[n]<reach&&(j<0||dq[n]<dq[j]))j=n;if(j<0)break;tried[j]=true;" +
                "var c=solve([pts[j]]),bi=0;for(n=1;n<pts.length;n++)if(ds(pts[n],c)<ds(pts[bi],c))bi=n;if(bi===j&&ds(fwd(c),q)<0.05)return c;}return q;}");
        }
        if (config.separatedAxis >= 0) {
            var ax = config.separatedAxis;
            lines.push("var P=[0,0,0];try{P[0]=" + (ax === 0 ? "base" : 'thisLayer.transform("ADBE Position_0").value') + ";}catch(e){}" +
                "try{P[1]=" + (ax === 1 ? "base" : 'thisLayer.transform("ADBE Position_1").value') + ";}catch(e){}" +
                "try{P[2]=" + (ax === 2 ? "base" : '(thisLayer.threeDLayer?thisLayer.transform("ADBE Position_2").value:0)') + ";}catch(e){}" +
                "var anchor=thisLayer.hasParent?xyz(thisLayer.parent.toWorld(P)):xyz(P);");
        } else if (isPosition) {
            lines.push("var anchor=thisLayer.hasParent?xyz(thisLayer.parent.toWorld(base)):xyz(base);");
        } else {
            // The anchor sits at Position in parent space. Reading Position
            // directly avoids thisLayer.toWorld, which would also evaluate this
            // layer's other reaction expressions every frame.
            lines.push("var anchor=null;try{var P=thisLayer.transform.position.value;anchor=thisLayer.hasParent?xyz(thisLayer.parent.toWorld(P)):xyz(P);}catch(e){}");
        }
        lines.push("var off=[" + numberLiteral(config.offset[0]) + "," + numberLiteral(config.offset[1]) + "," + numberLiteral(config.offset[2]) + "];");
        lines.push("var ov=off;try{if(thisLayer.hasParent)ov=xyz(thisLayer.parent.toWorldVec(off));}catch(e){}");
        lines.push("var me=anchor?[anchor[0]+ov[0],anchor[1]+ov[1],anchor[2]+ov[2]]:null;");
        lines.push("var pts=[];for(var i=1;i<=" + config.driverCount + ";i++){try{var L=C.effect(\"" + DRIVER_PREFIX + "\"+i)(1);if(L&&!L.toWorld)L=thisComp.layer(L);if(L.index===C.index)continue;var p=center(L,td);if(p)pts.push(p);}catch(e){}}");
        if (unmove) lines.push('try{me=unmove(me,pts,opt("Move")*vf);}catch(e){}');
        lines.push("if(!me||!pts.length)return base;");
        lines.push("var f=field(me,pts),strength=f[0];");
        return lines;
    }

    // Distance is true XYZ distance. A 2D point is deliberately padded with
    // Z=0, while 3D targets use their anchor point rather than source bounds.
    // Any missing guide, Range, amount, or driver returns the underlying
    // value; a missing option control reads as its neutral default.
    //
    // Per target, `lag` (px, measured at Create/Update) and `seed` (-1..1)
    // are fixed literals: Delay reads the drivers `Delay * lag / Range`
    // seconds earlier, and Variation scales the amount by 1 + Variation% * seed.
    function buildExpression(config) {
        var unmove = config.kind !== "position" && config.hasMove;
        var lines = [].concat(EXPRESSION_HELPERS);
        lines.push("function react(base){");
        lines.push('var C=null;try{C=effect("' + escapeExpressionString(config.linkName) + '")(1);if(C&&!C.effect)C=thisComp.layer(C);}catch(e){C=null;}');
        // A deleted guide or driver reads as the control's own layer.
        lines.push("if(!C||C.index===thisLayer.index)return base;");
        lines.push('var R,amt;try{R=Math.max(0.001,C.effect("' + RANGE_NAME + '")(1));amt=C.effect("' +
            escapeExpressionString(config.amountName) + '")(1);}catch(e){return base;}');
        lines = lines.concat(reactPreambleLines(config, unmove, config.kind === "position"));
        lines.push("amt*=vf;");
        if (config.kind === "position") {
            lines.push("var world=[anchor[0]+f[1]*amt,anchor[1]+f[2]*amt,anchor[2]+f[3]*amt];");
            lines.push("var local=thisLayer.hasParent?thisLayer.parent.fromWorld(world):world;");
            lines.push(config.dimensions === 3 ? "return local;" : "return [local[0],local[1]];");
        } else if (config.kind === "scale") {
            lines.push("var factor=1+strength*amt/100,out=[];for(var s=0;s<base.length;s++)out.push(base[s]*factor);return out;");
        } else if (config.kind === "opacity") {
            lines.push("return cl(base+strength*amt,0,100);");
        } else {
            lines.push("return base+strength*amt;");
        }
        lines.push("}");
        return wrapRigStackBlock(config.instanceId, config.kind, lines, config.existingExpression);
    }

    function buildPoseExpression(config) {
        var unmove = !!config.hasMove;
        var lines = [].concat(EXPRESSION_HELPERS).concat(POSE_EXPRESSION_HELPERS);
        lines.push("function react(base){");
        lines.push('var C=null;try{C=effect("' + escapeExpressionString(config.linkName) + '")(1);if(C&&!C.effect)C=thisComp.layer(C);}catch(e){C=null;}');
        lines.push("if(!C||C.index===thisLayer.index)return base;");
        lines.push('var R,PL=null;try{R=Math.max(0.001,C.effect("' + RANGE_NAME + '")(1));PL=C.effect("' + POSE_NAME + '")(1);if(PL&&!PL.effect)PL=thisComp.layer(PL);}catch(e){return base;}');
        lines.push("if(!PL||PL.index===C.index)return base;");
        lines = lines.concat(reactPreambleLines(config, unmove, !!config.isPosition));
        lines.push("var s=strength*vf,out=pcopy(base);");
        for (var i = 0; i < config.parts.length; i++) {
            var part = config.parts[i];
            lines.push("try{var sp=PL" + part.accessor + ";if(sp&&sp.numKeys>=2){var r0=sp.key(1).value,r1=sp.key(sp.numKeys).value;");
            if (part.dst >= 0) {
                lines.push("out[" + part.dst + "]=pmix(out[" + part.dst + "],ppart(r1," + part.src + "),ppart(r0," + part.src + ")," + part.kind + ",s);");
            } else if (part.src >= 0) {
                lines.push("out=pmix(out,ppart(r1," + part.src + "),ppart(r0," + part.src + ")," + part.kind + ",s);");
            } else {
                lines.push("out=pmixAll(out,r1,r0," + part.kind + ",s);");
            }
            lines.push("}}catch(e){}");
        }
        lines.push("return out;");
        lines.push("}");
        return wrapRigStackBlock(config.instanceId, config.kind, lines, config.existingExpression);
    }

    function setAndValidateExpression(property, expression) {
        property.expression = expression;
        property.expressionEnabled = true;
        var error = "";
        try { error = property.expressionError; } catch (readError) {}
        if (error) throw new Error(error);
    }

    // `target` carries the per-target literals: offset, lag, seed.
    function applyReaction(property, id, instanceId, linkName, propertyIds, driverCount, target) {
        var definition = propertyDef(id);
        setAndValidateExpression(property, buildExpression({
            instanceId: instanceId,
            kind: id,
            linkName: linkName,
            amountName: definition.effectName,
            hasMove: arrayIndexOf(propertyIds, "position") !== -1,
            driverCount: driverCount,
            dimensions: property.value.length === 3 ? 3 : 2,
            offset: target.offset,
            lag: target.lag,
            seed: target.seed,
            existingExpression: String(property.expression || "")
        }));
    }

    function newSeed() {
        return Math.round((Math.random() * 2 - 1) * 1000) / 1000;
    }

    // Measures each target's distance (px) from its pre-Move center to the
    // nearest driver at `time`. Scripts have no toWorld, so a temporary
    // expression on a slider on the guide does the math and is then removed.
    // Owned ProxRig blocks on Position are stripped while measuring so any
    // AutoCarousel blocks stay active; they are restored afterwards.
    function measureLags(controller, targets, offsets, drivers, time) {
        var lags = [];
        var probeName = uniqueEffectName(controller, "ProxRig measure");
        addNamedEffect(controller, SLIDER, probeName);
        var savedPositions = [];
        try {
            var driverIndexes = [];
            for (var d = 0; d < drivers.length; d++) driverIndexes.push(drivers[d].index);
            var posMatchNames = ["ADBE Position", "ADBE Position_0", "ADBE Position_1", "ADBE Position_2"];
            for (var i = 0; i < targets.length; i++) {
                var targetSaved = [];
                for (var pm = 0; pm < posMatchNames.length; pm++) {
                    var posProp = transformProperty(targets[i], posMatchNames[pm]);
                    if (posProp && expressionIsOurs(posProp)) {
                        var origExpr = String(posProp.expression || "");
                        targetSaved.push({ property: posProp, expression: origExpr, enabled: posProp.expressionEnabled });
                        savedPositions.push(targetSaved[targetSaved.length - 1]);
                        var stripped = rigStackWithout(origExpr, "ProxRig");
                        posProp.expression = stripped;
                        if (stripped) posProp.expressionEnabled = true;
                    }
                }
                var slider = findEffect(controller, probeName, SLIDER).property(1);
                slider.expression = EXPRESSION_HELPERS.join("\n") + "\n" +
                    "var T=thisComp.layer(" + targets[i].index + "),P=T.transform.position.value;" +
                    "var a=T.hasParent?xyz(T.parent.toWorld(P)):xyz(P),off=[" + offsets[i].join(",") + "],ov=off;" +
                    "try{if(T.hasParent)ov=xyz(T.parent.toWorldVec(off));}catch(e){}" +
                    "var me=[a[0]+ov[0],a[1]+ov[1],a[2]+ov[2]],best=1e100,ix=[" + driverIndexes.join(",") + "];" +
                    "for(var n=0;n<ix.length;n++){var p=center(thisComp.layer(ix[n]),time);if(p)best=Math.min(best,ds(p,me));}" +
                    "best<1e99?best:0;";
                var lag = 0;
                try {
                    if (!slider.expressionError) lag = slider.valueAtTime(time, false);
                } catch (readError) {}
                lags.push(isFinite(lag) && lag > 0 ? Math.round(lag * 1000) / 1000 : 0);
                for (var s = 0; s < targetSaved.length; s++) restorePropertySnapshot(targetSaved[s]);
            }
        } finally {
            for (var r = savedPositions.length - 1; r >= 0; r--) restorePropertySnapshot(savedPositions[r]);
            removeEffect(findEffect(controller, probeName, SLIDER));
        }
        return lags;
    }

    // ========== VALIDATION ==========

    function validateDrivers(comp, drivers) {
        if (!drivers || drivers.length === 0) throw refuse("Set drivers first.");
        for (var i = 0; i < drivers.length; i++) {
            var inComp = false;
            try { inComp = drivers[i].containingComp.id === comp.id; } catch (compError) {}
            if (!inComp) throw refuse("A driver was deleted. Set drivers again.");
            if (isCameraOrLight(drivers[i])) throw refuse(drivers[i].name + " can't be a driver.");
            var data = parseRigLine(drivers[i].comment);
            if (data && data.role === "controller") throw refuse("A ProxRig guide can't be a driver.");
        }
    }

    var BUILTIN_POSE_CONFLICTS = [
        { id: "position", label: "Move", keys: ["ADBE Transform Group/ADBE Position", "ADBE Transform Group/ADBE Position_0", "ADBE Transform Group/ADBE Position_1", "ADBE Transform Group/ADBE Position_2"] },
        { id: "scale", label: "Scale", keys: ["ADBE Transform Group/ADBE Scale"] },
        { id: "rotation", label: "Rotate", keys: ["ADBE Transform Group/ADBE Rotate Z"] },
        { id: "opacity", label: "Opacity", keys: ["ADBE Transform Group/ADBE Opacity"] }
    ];

    function validatePoseLayer(comp, poseLayer, propertyIds) {
        if (!poseLayer) throw refuse("Set a pose layer.");
        var inComp = false;
        try { inComp = poseLayer.containingComp.id === comp.id; } catch (compError) {}
        if (!inComp) throw refuse("Set a pose layer.");
        var scan = scanPoseLayer(poseLayer);
        if (scan.sources.length === 0) throw refuse("The pose layer has no keyed properties.");
        for (var c = 0; c < BUILTIN_POSE_CONFLICTS.length; c++) {
            var conflict = BUILTIN_POSE_CONFLICTS[c];
            if (arrayIndexOf(propertyIds, conflict.id) === -1) continue;
            for (var s = 0; s < scan.sources.length; s++) {
                if (arrayIndexOf(conflict.keys, scan.sources[s].key) !== -1) {
                    throw refuse("Pose and " + conflict.label + " both change " + conflict.label + ".");
                }
            }
        }
        return scan;
    }

    function validateTarget(layer, drivers, propertyIds, instanceId, time, poseLayer) {
        if (layer.locked) throw refuse(layer.name + " is locked.");
        if (isCameraOrLight(layer)) throw refuse(layer.name + " can't be a target.");
        if (layerInArray(drivers, layer)) throw refuse(layer.name + " is a driver and a target.");
        if (poseLayer && sameLayer(layer, poseLayer)) throw refuse("The pose layer can't be a target.");
        var existingId = layerRigId(layer);
        if (existingId && existingId !== instanceId) throw refuse(layer.name + " belongs to another reaction.");
        if (layerHasConflictingOwnedExpression(layer, instanceId)) throw refuse(layer.name + " has a damaged reaction.");
        if (layerHasOldReaction(layer)) throw refuse(layer.name + " has an old reaction.");
        var parade = effectParade(layer);
        var canAdd = false;
        try { canAdd = parade && parade.canAddProperty(LAYER_CONTROL); } catch (error) {}
        var data = parseRigLine(layer.comment);
        var link = data && data.link ? findEffect(layer, data.link, LAYER_CONTROL) : null;
        if (!link && !canAdd) throw refuse(layer.name + " can't hold the ProxRig link.");
        for (var i = 0; i < propertyIds.length; i++) {
            var definition = propertyDef(propertyIds[i]);
            if (!definition) continue;
            var label = definition.label;
            var property = targetProperty(layer, propertyIds[i]);
            if (!property || !property.canSetExpression) throw refuse(layer.name + " can't react with " + label + ".");
            if (propertyIds[i] === "position" && property.dimensionsSeparated) {
                throw refuse(layer.name + " has separated Position.");
            }
            var expression = String(property.expression || "");
            var owner = expression ? expressionOwner(expression) : null;
            var ownedBySameRigPose = !!owner && owner[0] === instanceId && owner[1].indexOf("pose:") === 0;
            if (expression && !expressionOwnedBy(expression, instanceId, propertyIds[i]) &&
                    !ownedBySameRigPose && !isShareableNewExpression(expression)) {
                throw refuse(layer.name + " has a " + label + " expression.");
            }
        }
        if (arrayIndexOf(propertyIds, "position") !== -1 && !parentScaleIsInvertible(layer, time)) {
            throw refuse(layer.name + " has a parent at 0% Scale.");
        }
    }

    function snapshotProperty(property) {
        if (!property) return null;
        return {
            property: property,
            expression: String(property.expression || ""),
            enabled: property.expressionEnabled
        };
    }

    function propertySnapshot(layer, id) {
        return snapshotProperty(targetProperty(layer, id));
    }

    // Adding or removing an effect invalidates references to the layer's
    // other effect parameters, so a pose property is looked up again by path.
    function snapshotAtPath(layer, path) {
        var snapshot = snapshotProperty(propertyAtPath(layer, path));
        if (snapshot) {
            snapshot.layer = layer;
            snapshot.path = path;
        }
        return snapshot;
    }

    function restorePropertySnapshot(snapshot) {
        if (!snapshot) return;
        try {
            var property = snapshot.path ? propertyAtPath(snapshot.layer, snapshot.path) : snapshot.property;
            property.expression = snapshot.expression;
            property.expressionEnabled = snapshot.enabled;
        } catch (error) {}
    }

    function selectLayers(comp, layers) {
        for (var i = 1; i <= comp.numLayers; i++) {
            try { comp.layer(i).selected = false; } catch (deselectError) {}
        }
        for (i = 0; i < layers.length; i++) {
            try { layers[i].selected = true; } catch (error) {}
        }
    }

    function clearOwnedPoseExpressions(layer, instanceId) {
        forEachOwnedExpression(layer, instanceId, function (property, kind) {
            if (kind.indexOf("pose:") === 0) {
                property.expression = rigStackWithout(property.expression, "ProxRig");
            }
        });
    }

    function applyPoseReactions(layer, poseTargets, poseSources, instanceId, linkName, propertyIds, driverCount, target, skipped) {
        var applied = 0;
        var hasMove = arrayIndexOf(propertyIds, "position") !== -1;
        for (var t = 0; t < poseTargets.length; t++) {
            var poseTarget = poseTargets[t];
            var property = propertyAtPath(layer, poseTarget.path);
            if (!property) continue;
            var snap = snapshotProperty(property);
            var parts = [];
            for (var p = 0; p < poseTarget.parts.length; p++) {
                var part = poseTarget.parts[p];
                var source = poseSources[part.source];
                parts.push({
                    accessor: source.accessor,
                    kind: source.kind,
                    src: part.src,
                    dst: part.dst
                });
            }
            // Paths hold property indexes, so Position is recognised by its
            // match names.
            var poseMatchName = "";
            var inTransform = false;
            try { poseMatchName = property.matchName; } catch (matchError) {}
            try { inTransform = property.parentProperty.matchName === "ADBE Transform Group"; } catch (parentError) {}
            var isPos = inTransform && poseMatchName === "ADBE Position";
            var sepMatch = inTransform ? /^ADBE Position_([012])$/.exec(poseMatchName) : null;
            var expr = buildPoseExpression({
                instanceId: instanceId,
                kind: "pose:" + t,
                linkName: linkName,
                hasMove: hasMove,
                isPosition: isPos,
                separatedAxis: sepMatch ? parseInt(sepMatch[1], 10) : -1,
                driverCount: driverCount,
                offset: target.offset,
                lag: target.lag,
                seed: target.seed,
                parts: parts,
                existingExpression: snap.expression
            });
            try {
                setAndValidateExpression(property, expr);
                applied++;
            } catch (error) {
                restorePropertySnapshot(snap);
                skipped.push(layer.name + SEPARATOR + poseTarget.label + ": expression error.");
            }
        }
        return applied;
    }

    // ========== CREATE / UPDATE ==========

    function prepareCreateRig(comp, drivers, targets, propertyIds, poseLayer) {
        validateDrivers(comp, drivers);
        if (!targets || targets.length === 0) throw refuse("Select targets.");
        if (!propertyIds || propertyIds.length === 0) throw refuse("Choose at least one reaction.");
        var hasPose = arrayIndexOf(propertyIds, "pose") !== -1;
        var poseScan = hasPose ? validatePoseLayer(comp, poseLayer, propertyIds) : null;
        var poseSources = poseScan ? poseScan.sources : [];
        var skipped = poseScan ? [].concat(poseScan.skipped) : [];
        var instanceId = newInstanceId(comp);
        var i;
        var p;
        for (i = 0; i < targets.length; i++) {
            validateTarget(targets[i], drivers, propertyIds, instanceId, comp.time, hasPose ? poseLayer : null);
        }
        var matchedPose = [];
        var totalPoseMatches = 0;
        if (hasPose) {
            for (i = 0; i < targets.length; i++) {
                var match = matchFollower(targets[i], poseSources, instanceId);
                matchedPose.push(match.targets);
                totalPoseMatches += match.targets.length;
                skipped = skipped.concat(match.skipped);
            }
            if (propertyIds.length === 1 && totalPoseMatches === 0) {
                throw refuse("No matching pose properties on targets.");
            }
        }
        var snapshots = [];
        var originalComments = [];
        for (i = 0; i < targets.length; i++) {
            originalComments.push({ layer: targets[i], comment: String(targets[i].comment || "") });
            for (p = 0; p < propertyIds.length; p++) {
                if (propertyIds[p] !== "pose") snapshots.push(propertySnapshot(targets[i], propertyIds[p]));
            }
            if (hasPose) {
                for (var t = 0; t < matchedPose[i].length; t++) {
                    snapshots.push(snapshotAtPath(targets[i], matchedPose[i][t].path));
                }
            }
        }
        return {
            comp: comp,
            drivers: drivers,
            targets: targets,
            propertyIds: propertyIds,
            poseLayer: poseLayer,
            hasPose: hasPose,
            poseSources: poseSources,
            skipped: skipped,
            instanceId: instanceId,
            matchedPose: matchedPose,
            snapshots: snapshots,
            originalComments: originalComments
        };
    }

    function executeCreateRig(plan, selectController) {
        var comp = plan.comp;
        var drivers = plan.drivers;
        var targets = plan.targets;
        var propertyIds = plan.propertyIds;
        var poseLayer = plan.poseLayer;
        var hasPose = plan.hasPose;
        var poseSources = plan.poseSources;
        var skipped = [].concat(plan.skipped);
        var instanceId = plan.instanceId;
        var matchedPose = plan.matchedPose;
        var snapshots = plan.snapshots;
        var originalComments = plan.originalComments;
        var prevSelection = selectController ? null : selectedLayersCopy(comp);
        var controller = null;
        var addedLinks = [];
        var i;
        var p;
        try {
            controller = comp.layers.addShape();
            controller.name = uniqueLayerName(comp, CONTROL_NAME);
            controller.guideLayer = true;
            controller.comment = buildRigLine({ id: instanceId, role: "controller", props: propertyIds });
            ensureControllerEffects(controller, drivers, propertyIds, null, poseLayer);
            var offsets = [];
            var links = [];
            for (i = 0; i < targets.length; i++) {
                offsets.push(twoDVisibleCenterOffset(targets[i], comp.time));
                links.push(ensureTargetLink(targets[i], controller, "", addedLinks));
            }
            var lags = measureLags(controller, targets, offsets, drivers, comp.time);
            for (i = 0; i < targets.length; i++) {
                var target = { offset: offsets[i], lag: lags[i], seed: newSeed() };
                for (p = 0; p < propertyIds.length; p++) {
                    if (propertyIds[p] !== "pose") {
                        applyReaction(targetProperty(targets[i], propertyIds[p]), propertyIds[p],
                            instanceId, links[i], propertyIds, drivers.length, target);
                    }
                }
                if (hasPose) {
                    applyPoseReactions(targets[i], matchedPose[i], poseSources, instanceId,
                        links[i], propertyIds, drivers.length, target, skipped);
                }
                writeTargetData(targets[i], instanceId, links[i], propertyIds, target);
                faultPoint("create");
            }
            if (selectController) selectLayers(comp, [controller]);
        } catch (error) {
            for (var s = snapshots.length - 1; s >= 0; s--) restorePropertySnapshot(snapshots[s]);
            for (var c = 0; c < originalComments.length; c++) {
                try { originalComments[c].layer.comment = originalComments[c].comment; } catch (commentError) {}
            }
            for (var a = 0; a < addedLinks.length; a++) {
                removeEffect(findEffect(addedLinks[a].layer, addedLinks[a].name, LAYER_CONTROL));
            }
            try { if (controller) controller.remove(); } catch (controllerError) {}
            throw error;
        } finally {
            if (!selectController) selectLayers(comp, prevSelection);
        }
        return {
            id: instanceId,
            controller: controller,
            targets: [].concat(targets),
            count: targets.length,
            skipped: skipped
        };
    }

    function createRigCore(comp, drivers, targets, propertyIds, poseLayer) {
        var plan = prepareCreateRig(comp, drivers, targets, propertyIds, poseLayer);
        return executeCreateRig(plan, false);
    }

    function createRig(comp, drivers, targets, propertyIds, poseLayer) {
        var plan = prepareCreateRig(comp, drivers, targets, propertyIds, poseLayer);
        var result = null;
        withUndoGroup("Create ProxRig reaction", function () {
            result = executeCreateRig(plan, true);
        });
        return result;
    }

    function writeTargetData(layer, instanceId, linkName, propertyIds, target) {
        writeRigData(layer, {
            id: instanceId,
            role: "target",
            linkName: linkName,
            props: propertyIds,
            offset: target.offset,
            lag: target.lag,
            seed: target.seed
        });
    }

    // Rebuilds one rig with `drivers` and `propertyIds`. `additions` are new
    // target layers joining the rig; existing targets keep their seed.
    function updateRig(comp, instanceId, drivers, propertyIds, additions, poseLayer) {
        var controllers = findControllers(comp, instanceId);
        if (controllers.length > 1) throw refuse("This reaction has duplicate guides. Use Remove.");
        if (controllers.length === 0) throw refuse("The guide is missing. Use Remove.");
        var controller = controllers[0];
        var members = findRigMembers(comp, instanceId);
        if (members.length === 0) throw refuse("No targets remain. Use Remove.");
        var existingCount = members.length;
        for (var n = 0; additions && n < additions.length; n++) {
            if (!layerInArray(members, additions[n])) members.push(additions[n]);
        }
        validateDrivers(comp, drivers);
        validateDriverControls(controller);
        validateUpdateControlIdentity(controller, members, instanceId);
        if (!propertyIds || propertyIds.length === 0) throw refuse("Choose at least one reaction.");
        var hasPose = arrayIndexOf(propertyIds, "pose") !== -1;
        var resolvedPose = hasPose ? (poseLayer || controllerPoseLayer(controller, comp)) : null;
        var poseScan = hasPose ? validatePoseLayer(comp, resolvedPose, propertyIds) : null;
        var poseSources = poseScan ? poseScan.sources : [];
        var skipped = poseScan ? [].concat(poseScan.skipped) : [];
        var i;
        var p;
        for (i = 0; i < members.length; i++) {
            validateTarget(members[i], drivers, propertyIds, instanceId, comp.time, resolvedPose);
        }
        var matchedPose = [];
        var totalPoseMatches = 0;
        if (hasPose) {
            for (i = 0; i < members.length; i++) {
                var match = matchFollower(members[i], poseSources, instanceId);
                matchedPose.push(match.targets);
                totalPoseMatches += match.targets.length;
                skipped = skipped.concat(match.skipped);
            }
            if (propertyIds.length === 1 && totalPoseMatches === 0) {
                throw refuse("No matching pose properties on targets.");
            }
        }
        var snapshots = [];
        var originalComments = [];
        var addedLinks = [];
        var addedControls = [];
        var controllerComment = String(controller.comment || "");
        var oldDriverControls = driverControlSnapshot(controller);
        var oldPoseControl = findEffect(controller, POSE_NAME, LAYER_CONTROL);
        var oldPoseValue = oldPoseControl ? oldPoseControl.property(1).value : null;
        var oldEffectOrder = effectOrderSnapshot(controller);
        for (i = 0; i < members.length; i++) {
            originalComments.push({ layer: members[i], comment: String(members[i].comment || "") });
            for (p = 0; p < PROPERTY_DEFS.length; p++) snapshots.push(propertySnapshot(members[i], PROPERTY_DEFS[p].id));
            forEachOwnedExpression(members[i], instanceId, function (property, kind) {
                if (kind.indexOf("pose:") === 0) snapshots.push(snapshotProperty(property));
            });
            if (hasPose) {
                for (var t = 0; t < matchedPose[i].length; t++) {
                    snapshots.push(snapshotAtPath(members[i], matchedPose[i][t].path));
                }
            }
        }
        withUndoGroup("Update ProxRig reaction", function () {
            var wasLocked = controller.locked;
            try {
                if (wasLocked) controller.locked = false;
                ensureControllerEffects(controller, drivers, propertyIds, addedControls, resolvedPose);
                var offsets = [];
                var links = [];
                var seeds = [];
                for (i = 0; i < members.length; i++) {
                    var data = parseRigLine(members[i].comment);
                    var seed = data && data.seed !== undefined ? parseFloat(data.seed) : NaN;
                    seeds.push(isFinite(seed) ? seed : newSeed());
                    offsets.push(twoDVisibleCenterOffset(members[i], comp.time));
                    links.push(ensureTargetLink(members[i], controller, targetLinkName(members[i], instanceId), addedLinks));
                }
                var lags = measureLags(controller, members, offsets, drivers, comp.time);
                for (i = 0; i < members.length; i++) {
                    var target = { offset: offsets[i], lag: lags[i], seed: seeds[i] };
                    clearOwnedPoseExpressions(members[i], instanceId);
                    for (p = 0; p < PROPERTY_DEFS.length; p++) {
                        var id = PROPERTY_DEFS[p].id;
                        var property = targetProperty(members[i], id);
                        if (!property) continue;
                        if (arrayIndexOf(propertyIds, id) !== -1) {
                            applyReaction(property, id, instanceId, links[i], propertyIds, drivers.length, target);
                        } else if (expressionOwnedBy(property.expression, instanceId, id)) {
                            property.expression = rigStackWithout(property.expression, "ProxRig");
                        }
                    }
                    if (hasPose) {
                        applyPoseReactions(members[i], matchedPose[i], poseSources, instanceId,
                            links[i], propertyIds, drivers.length, target, skipped);
                    }
                    writeTargetData(members[i], instanceId, links[i], propertyIds, target);
                    faultPoint("update");
                }
                writeRigData(controller, { id: instanceId, role: "controller", props: propertyIds });
                for (p = 0; p < PROPERTY_DEFS.length; p++) {
                    if (arrayIndexOf(propertyIds, PROPERTY_DEFS[p].id) === -1) {
                        removeEffect(findEffect(controller, PROPERTY_DEFS[p].effectName, PROPERTY_DEFS[p].effectMatchName));
                    }
                }
                if (!hasPose) removeEffect(findEffect(controller, POSE_NAME, LAYER_CONTROL));
                selectLayers(comp, [controller]);
            } catch (error) {
                for (var s = snapshots.length - 1; s >= 0; s--) restorePropertySnapshot(snapshots[s]);
                for (var c = 0; c < originalComments.length; c++) {
                    try { originalComments[c].layer.comment = originalComments[c].comment; } catch (commentError) {}
                }
                try { controller.comment = controllerComment; } catch (controllerCommentError) {}
                for (var a = 0; a < addedLinks.length; a++) {
                    removeEffect(findEffect(addedLinks[a].layer, addedLinks[a].name, LAYER_CONTROL));
                }
                for (a = 0; a < addedControls.length; a++) removeEffect(findEffect(controller, addedControls[a], null));
                try { restoreDriverControls(controller, oldDriverControls); } catch (driverRestoreError) {}
                if (oldPoseValue !== null) {
                    try {
                        var poseCtrl = findEffect(controller, POSE_NAME, LAYER_CONTROL);
                        if (poseCtrl) poseCtrl.property(1).setValue(oldPoseValue);
                    } catch (poseRestoreError) {}
                }
                try { restoreEffectOrder(controller, oldEffectOrder); } catch (orderRestoreError) {}
                throw error;
            } finally {
                try { controller.locked = wasLocked; } catch (lockError) {}
            }
        });
        return { controller: controller, count: members.length, added: members.length - existingCount, skipped: skipped };
    }

    // ========== REMOVE ==========

    function clearOwnedExpressions(layer, instanceId) {
        var removed = 0;
        forEachOwnedExpression(layer, instanceId, function (property) {
            property.expression = rigStackWithout(property.expression, "ProxRig");
            removed++;
        });
        return removed;
    }

    // Deletes the target's link when it is unambiguous, unanimated, and points
    // to the guide, to no layer, or to the target itself (AE's reading of a
    // deleted guide). Returns 1 when it is kept.
    function removeOwnedLink(layer, name, controller) {
        if (!name) return 0;
        var count = effectMatchCount(layer, name, LAYER_CONTROL);
        if (count === 0) return 0;
        var effect = count === 1 ? findEffect(layer, name, LAYER_CONTROL) : null;
        if (!effect || effectIsAnimated(effect)) return 1;
        var linked = layerFromControl(effect, layer.containingComp);
        if (linked && !sameLayer(linked, controller) && !sameLayer(linked, layer)) return 1;
        try {
            effect.remove();
            return 0;
        } catch (removeError) {}
        return 1;
    }

    // Works on complete and damaged rigs. With `onlyTargets`, removes just
    // those targets and keeps the guide, unless they are all of its targets.
    // Duplicate guides and guides with user content are detached, not deleted.
    function removeRig(comp, instanceId, onlyTargets) {
        var controllers = findControllers(comp, instanceId);
        var controller = controllers.length === 1 ? controllers[0] : null;
        var members = findRigMembers(comp, instanceId);
        var partial = false;
        if (onlyTargets) {
            var chosen = [];
            for (var m = 0; m < members.length; m++) {
                if (layerInArray(onlyTargets, members[m])) chosen.push(members[m]);
            }
            partial = chosen.length < members.length;
            members = chosen;
        }
        if (partial) controllers = [];
        var removed = 0;
        var linksKept = 0;
        for (var i = 0; i < members.length; i++) {
            var wasLocked = members[i].locked;
            try {
                if (wasLocked) members[i].locked = false;
                var linkName = targetLinkName(members[i], instanceId);
                removed += clearOwnedExpressions(members[i], instanceId);
                linksKept += removeOwnedLink(members[i], linkName, controller);
                clearRigData(members[i]);
            } finally {
                try { members[i].locked = wasLocked; } catch (lockError) {}
            }
        }
        var controlsKept = 0;
        for (var c = 0; c < controllers.length; c++) {
            var guide = controllers[c];
            var guideLocked = guide.locked;
            var kept = false;
            try {
                if (guideLocked) guide.locked = false;
                if (controllers.length > 1 || controllerHasUserContent(guide)) {
                    clearRigData(guide);
                    kept = true;
                } else {
                    guide.remove();
                }
            } catch (guideError) {
                try { clearRigData(guide); } catch (detachError) {}
                kept = true;
            } finally {
                if (kept) {
                    controlsKept++;
                    try { guide.locked = guideLocked; } catch (lockError) {}
                }
            }
        }
        if (members.length > 0) selectLayers(comp, members);
        return {
            layers: members.length,
            partial: partial,
            expressions: removed,
            controlsKept: controlsKept,
            linksKept: linksKept
        };
    }

    // ========== BAKE ==========

    function valueDistance(first, second) {
        if (first instanceof Array) {
            if (!(second instanceof Array) || first.length !== second.length) return 1000000000;
            var sum = 0;
            for (var i = 0; i < first.length; i++) {
                var difference = first[i] - second[i];
                sum += difference * difference;
            }
            return Math.sqrt(sum);
        }
        return Math.abs(first - second);
    }

    function interpolateValue(first, second, amount) {
        if (!(first instanceof Array)) return first + (second - first) * amount;
        var value = [];
        for (var i = 0; i < first.length; i++) value.push(first[i] + (second[i] - first[i]) * amount);
        return value;
    }

    // Ramer-Douglas-Peucker over time: keeps the samples needed to reproduce
    // the curve within tolerance with linear keys. Static curves keep one.
    function reducedSampleIndexes(times, values, tolerance) {
        if (values.length <= 1) return [0];
        var isStatic = true;
        var i;
        for (i = 1; i < values.length; i++) {
            if (valueDistance(values[0], values[i]) > tolerance) {
                isStatic = false;
                break;
            }
        }
        if (isStatic) return [0];
        var keep = [];
        for (i = 0; i < values.length; i++) keep.push(false);
        keep[0] = true;
        keep[values.length - 1] = true;
        var stack = [[0, values.length - 1]];
        while (stack.length > 0) {
            var range = stack.pop();
            var start = range[0];
            var end = range[1];
            var duration = times[end] - times[start];
            var largestError = -1;
            var largestIndex = -1;
            for (var sample = start + 1; sample < end; sample++) {
                var fraction = duration <= 0 ? 0 : (times[sample] - times[start]) / duration;
                var error = valueDistance(values[sample], interpolateValue(values[start], values[end], fraction));
                if (error > largestError) {
                    largestError = error;
                    largestIndex = sample;
                }
            }
            if (largestIndex >= 0 && largestError > tolerance) {
                keep[largestIndex] = true;
                stack.push([start, largestIndex]);
                stack.push([largestIndex, end]);
            }
        }
        var indexes = [];
        for (i = 0; i < keep.length; i++) if (keep[i]) indexes.push(i);
        return indexes;
    }

    // Checkboxes and dropdowns only hold: one key at the start and one per change.
    function changedSampleIndexes(values) {
        var indexes = [0];
        for (var i = 1; i < values.length; i++) {
            if (valueDistance(values[i - 1], values[i]) > 0) indexes.push(i);
        }
        return indexes;
    }

    function propertyHasKeyInRange(property, start, end) {
        for (var i = 1; i <= property.numKeys; i++) {
            var time = property.keyTime(i);
            if (time >= start - 0.0001 && time <= end + 0.0001) return true;
        }
        return false;
    }

    function workAreaTimes(comp) {
        var start = comp.workAreaStart;
        var end = start + comp.workAreaDuration;
        var times = [];
        var frame = comp.frameDuration;
        if (!(frame > 0)) frame = 1 / 30;
        var count = Math.max(1, Math.floor((end - start) / frame + 0.0001));
        if (count + 1 > MAX_BAKE_SAMPLES) throw refuse("The work area is too long to bake.");
        for (var i = 0; i <= count; i++) times.push(start + i * frame);
        if (times[times.length - 1] < end - 0.0001) times.push(end);
        return times;
    }

    function posePropertyTolerance(property) {
        try {
            if (property.propertyValueType === PropertyValueType.COLOR) return 0.005;
            if (property.matchName === "ADBE Time Remapping") return 0.002;
        } catch (error) {}
        return 0.05;
    }

    function bakeCandidate(property, id, times) {
        var definition = propertyDef(id);
        var label = definition ? definition.label : (property.name || "Pose");
        var tolerance = definition ? definition.tolerance : posePropertyTolerance(property);
        if (propertyHasKeyInRange(property, times[0], times[times.length - 1])) {
            throw refuse(label + " has keys in the work area.");
        }
        var values = [];
        for (var i = 0; i < times.length; i++) values.push(copyValue(property.valueAtTime(times[i], false)));
        return {
            property: property,
            times: times,
            values: values,
            tolerance: tolerance,
            hold: !property.isInterpolationTypeValid(KeyframeInterpolationType.LINEAR),
            expression: String(property.expression || ""),
            expressionEnabled: property.expressionEnabled,
            originalValue: copyValue(property.valueAtTime(times[0], true)),
            originalKeyCount: property.numKeys
        };
    }

    function removeKeysInRange(property, start, end) {
        for (var i = property.numKeys; i >= 1; i--) {
            var time = property.keyTime(i);
            if (time >= start - 0.0001 && time <= end + 0.0001) property.removeKey(i);
        }
    }

    function keyIndexAtTime(property, time) {
        if (property.numKeys < 1) return 0;
        var index = property.nearestKeyIndex(time);
        return Math.abs(property.keyTime(index) - time) <= 0.0001 ? index : 0;
    }

    function configureBakedKeys(property, times, values, hold) {
        for (var i = 0; i < times.length; i++) {
            var index = keyIndexAtTime(property, times[i]);
            if (!index) continue;
            if (hold) {
                property.setInterpolationTypeAtKey(index, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD);
                continue;
            }
            property.setInterpolationTypeAtKey(index, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
            if (property.isSpatial && values[i] instanceof Array) {
                var incoming = [];
                var outgoing = [];
                for (var d = 0; d < values[i].length; d++) {
                    incoming.push(i > 0 ? (values[i - 1][d] - values[i][d]) / 3 : 0);
                    outgoing.push(i < values.length - 1 ? (values[i + 1][d] - values[i][d]) / 3 : 0);
                }
                try {
                    property.setSpatialContinuousAtKey(index, false);
                    property.setSpatialAutoBezierAtKey(index, false);
                    property.setSpatialTangentsAtKey(index, incoming, outgoing);
                } catch (spatialError) {}
            }
        }
    }

    function writeBakeCandidate(plan, indexes) {
        var property = plan.property;
        property.expression = "";
        if (indexes.length === 1 && plan.originalKeyCount === 0) {
            property.setValue(plan.values[indexes[0]]);
            return 0;
        }
        if (indexes.length === 1) indexes = [0, plan.times.length - 1];
        var times = [];
        var values = [];
        for (var i = 0; i < indexes.length; i++) {
            times.push(plan.times[indexes[i]]);
            values.push(plan.values[indexes[i]]);
        }
        property.setValuesAtTimes(times, values);
        configureBakedKeys(property, times, values, plan.hold);
        return times.length;
    }

    function bakedValuesMatch(plan) {
        for (var i = 0; i < plan.times.length; i++) {
            if (valueDistance(plan.property.valueAtTime(plan.times[i], false), plan.values[i]) > plan.tolerance + 0.05) return false;
        }
        return true;
    }

    function restoreBakeCandidate(plan) {
        removeKeysInRange(plan.property, plan.times[0], plan.times[plan.times.length - 1]);
        if (plan.originalKeyCount === 0) {
            try { plan.property.setValue(plan.originalValue); } catch (valueError) {}
        }
        plan.property.expression = plan.expression;
        plan.property.expressionEnabled = plan.expressionEnabled;
    }

    function bakePlansForRig(comp, instanceId, times) {
        var members = findRigMembers(comp, instanceId);
        var plans = [];
        for (var i = 0; i < members.length; i++) {
            forEachOwnedExpression(members[i], instanceId, function (property, kind) {
                if (hasAutoCarouselBlock(property.expression)) {
                    throw refuse("Bake the carousel first.");
                }
                plans.push(bakeCandidate(property, kind, times));
            });
        }
        if (plans.length === 0) throw refuse("No live reactions found.");
        return plans;
    }

    function bakePlans(plans) {
        var applied = [];
        var keys = 0;
        try {
            for (var i = 0; i < plans.length; i++) {
                var plan = plans[i];
                applied.push(plan);
                var reduced = plan.hold ? changedSampleIndexes(plan.values) :
                    reducedSampleIndexes(plan.times, plan.values, plan.tolerance);
                var written = writeBakeCandidate(plan, reduced);
                keys += written;
                if (!bakedValuesMatch(plan)) {
                    // The reduced keys drifted: fall back to one key per frame.
                    removeKeysInRange(plan.property, plan.times[0], plan.times[plan.times.length - 1]);
                    if (plan.originalKeyCount === 0) plan.property.setValue(plan.originalValue);
                    var dense = [];
                    for (var d = 0; d < plan.times.length; d++) dense.push(d);
                    keys += writeBakeCandidate(plan, dense) - written;
                    if (!bakedValuesMatch(plan)) throw new Error("After Effects could not reproduce the reaction.");
                }
                faultPoint("bake");
            }
        } catch (error) {
            for (var r = applied.length - 1; r >= 0; r--) restoreBakeCandidate(applied[r]);
            throw error;
        }
        return keys;
    }

    function withLayersUnlocked(layers, callback) {
        var states = [];
        for (var i = 0; i < layers.length; i++) {
            states.push({ layer: layers[i], locked: layers[i].locked });
            if (layers[i].locked) layers[i].locked = false;
        }
        try {
            return callback();
        } finally {
            for (i = 0; i < states.length; i++) {
                try { states[i].layer.locked = states[i].locked; } catch (lockError) {}
            }
        }
    }

    // Bakes one complete rig over the work area and detaches it. Validation
    // and sampling happen before the undo group; the caller confirms first.
    function bakeRig(comp, instanceId, plans) {
        var result = { keys: 0, properties: plans.length, cleanup: null };
        withUndoGroup("Bake ProxRig reaction", function () {
            withLayersUnlocked(findRigMembers(comp, instanceId), function () {
                result.keys = bakePlans(plans);
                result.cleanup = removeRig(comp, instanceId);
            });
        });
        return result;
    }

    function samePropertyIds(first, second) {
        if (first.length !== second.length) return false;
        for (var i = 0; i < first.length; i++) {
            if (first[i] !== second[i]) return false;
        }
        return true;
    }

    function rigStructureIsComplete(comp, instanceId) {
        var controllers = findControllers(comp, instanceId);
        var members = findRigMembers(comp, instanceId);
        if (controllers.length !== 1 || members.length === 0) return false;
        var controller = controllers[0];
        var propertyIds = propertyIdsFromData(parseRigLine(controller.comment));
        if (propertyIds.length === 0 || !driverControlSequenceIsSafe(controller) ||
                driverEffects(controller).length === 0) return false;
        if (effectMatchCount(controller, RANGE_NAME, SLIDER) !== 1) return false;
        var i;
        var p;
        for (i = 0; i < OPTION_DEFS.length; i++) {
            if (effectMatchCount(controller, OPTION_DEFS[i].name, null) > 1) return false;
        }
        for (p = 0; p < propertyIds.length; p++) {
            if (propertyIds[p] === "pose") {
                var poseControl = findUniqueEffect(controller, POSE_NAME, LAYER_CONTROL);
                if (!poseControl || effectIsAnimated(poseControl)) return false;
            } else {
                var definition = propertyDef(propertyIds[p]);
                if (effectMatchCount(controller, definition.effectName, definition.effectMatchName) !== 1) return false;
            }
        }
        var hasPose = arrayIndexOf(propertyIds, "pose") !== -1;
        for (i = 0; i < members.length; i++) {
            var data = parseRigLine(members[i].comment);
            if (!data || data.id !== instanceId || data.role !== "target" ||
                    !samePropertyIds(propertyIdsFromData(data), propertyIds)) return false;
            var link = data.link ? findUniqueEffect(members[i], data.link, LAYER_CONTROL) : null;
            if (!link || effectIsAnimated(link) || !sameLayer(layerFromControl(link, comp), controller)) return false;
            for (p = 0; p < PROPERTY_DEFS.length; p++) {
                var property = targetProperty(members[i], PROPERTY_DEFS[p].id);
                var expected = arrayIndexOf(propertyIds, PROPERTY_DEFS[p].id) !== -1;
                var owned = property && expressionOwnedBy(property.expression, instanceId, PROPERTY_DEFS[p].id);
                if (expected !== !!owned) return false;
            }
            if (!hasPose) {
                var unexpectedPose = false;
                forEachOwnedExpression(members[i], instanceId, function (prop, kind) {
                    if (kind.indexOf("pose:") === 0) unexpectedPose = true;
                });
                if (unexpectedPose) return false;
            }
        }
        return true;
    }

    // ========== PANEL ==========

    // Builds the panel into `win` (a docked Panel or a Window). `host` supplies
    // alert and confirm so the self-test can drive the real UI unattended.
    function buildPanel(win, host) {
        win.orientation = "column";
        win.alignChildren = ["fill", "top"];
        win.margins = 8;
        win.spacing = 6;

        var setupRow = win.add("group");
        setupRow.orientation = "row";
        setupRow.alignChildren = ["fill", "center"];
        setupRow.alignment = ["fill", "top"];
        setupRow.spacing = 6;
        var setDriversButton = setupRow.add("button", undefined, "Set drivers");
        var setPoseButton = setupRow.add("button", undefined, "Set pose");
        setDriversButton.alignment = ["fill", "center"];
        setPoseButton.alignment = ["fill", "center"];
        setDriversButton.helpTip = "Stores the selected layers as drivers.";
        setPoseButton.helpTip = "Stores the selected layer as the pose layer.";

        // Two columns (Move/Rotate/Pose, Scale/Opacity) so the checkboxes align.
        var reactionGroup = win.add("group");
        reactionGroup.orientation = "row";
        reactionGroup.alignChildren = ["left", "top"];
        reactionGroup.spacing = 10;
        var reactionColumns = [reactionGroup.add("group"), reactionGroup.add("group")];
        for (var columnIndex = 0; columnIndex < reactionColumns.length; columnIndex++) {
            reactionColumns[columnIndex].orientation = "column";
            reactionColumns[columnIndex].alignChildren = ["left", "center"];
            reactionColumns[columnIndex].spacing = 3;
        }
        var propertyChecks = [];
        for (var p = 0; p < PROPERTY_DEFS.length; p++) {
            var check = reactionColumns[p % 2].add("checkbox", undefined, PROPERTY_DEFS[p].label);
            check.value = PROPERTY_DEFS[p].id === "scale";
            check.helpTip = PROPERTY_DEFS[p].helpTip;
            propertyChecks.push(check);
        }
        var poseCheck = reactionColumns[0].add("checkbox", undefined, POSE_NAME);
        poseCheck.value = false;
        poseCheck.helpTip = "Moves targets toward the pose layer's keyed properties.";

        var applyButton = win.add("button", undefined, "Create");
        var secondaryRow = win.add("group");
        secondaryRow.orientation = "row";
        secondaryRow.alignChildren = ["fill", "center"];
        secondaryRow.alignment = ["fill", "top"];
        secondaryRow.spacing = 6;
        var bakeButton = secondaryRow.add("button", undefined, "Bake");
        var removeButton = secondaryRow.add("button", undefined, "Remove");
        bakeButton.alignment = ["fill", "center"];
        removeButton.alignment = ["fill", "center"];
        bakeButton.helpTip = "Replaces the reaction with keyframes over the work area.";
        removeButton.helpTip = "Removes the selected targets, or the whole reaction when its guide is selected, " +
            "and restores the original values.";

        var status = win.add("statictext", undefined, "");
        status.alignment = ["fill", "top"];

        // Drivers and pose change only through Set drivers / Set pose.
        var storedDrivers = [];
        var driversPending = false;
        var storedPose = null;
        var posePending = false;
        var storedCompId = "";
        var contextSignature = "";
        // Rig ids for the current selection; see rigIdSignature().
        var rigIdCache = {};
        var rigIdCacheSignature = "";

        var labelAtMousedown = null;

        function setStatus(message, details) {
            status.text = message;
            status.helpTip = details || message;
        }

        function showError(error) {
            if (error && error.proxRigRefusal) {
                setStatus(errorText(error));
            } else {
                setStatus("After Effects error.", errorText(error));
                host.alert(PANEL_NAME + ": " + errorText(error));
            }
        }

        function layerNames(layers) {
            var names = [];
            for (var i = 0; i < layers.length; i++) names.push(layers[i].name);
            return names.join(", ");
        }

        // Buttons are never disabled: a click on a disabled ScriptUI button
        // fires no mousedown, so a stale refresh would swallow the user's
        // first click. Every handler revalidates and reports refusals.
        function setSecondaryState(visible) {
            var changed = secondaryRow.visible !== visible;
            secondaryRow.visible = visible;
            if (changed) {
                win.layout.layout(true);
                win.layout.resize();
            }
        }

        function selectedPropertyIds() {
            var ids = [];
            for (var i = 0; i < propertyChecks.length; i++) {
                if (propertyChecks[i].value) ids.push(PROPERTY_DEFS[i].id);
            }
            if (poseCheck.value) ids.push("pose");
            return ids;
        }

        function validStoredPose(comp) {
            if (!storedPose) return null;
            try {
                if (storedPose.containingComp.id === comp.id) return storedPose;
            } catch (error) {}
            return null;
        }

        function requiredStoredPose(comp) {
            var pose = validStoredPose(comp);
            if (!pose) throw refuse("Set a pose layer.");
            return pose;
        }

        function validStoredDrivers(comp) {
            var result = [];
            for (var i = 0; i < storedDrivers.length; i++) {
                try {
                    if (storedDrivers[i].containingComp.id === comp.id) result.push(storedDrivers[i]);
                } catch (error) {}
            }
            return result;
        }

        function requiredStoredDrivers(comp) {
            var valid = validStoredDrivers(comp);
            if (valid.length !== storedDrivers.length) throw refuse("A driver was deleted. Set drivers again.");
            return valid;
        }

        function selectedTargets(comp, drivers) {
            var selected = selectedLayersCopy(comp);
            var result = [];
            for (var i = 0; i < selected.length; i++) {
                if (!layerInArray(drivers, selected[i])) result.push(selected[i]);
            }
            return result;
        }

        // layerRigId walks every property of a layer whose comment carries no
        // rig metadata, and the capture-phase mousedown refresh asked for it
        // twice per selected layer on every click. Keep the answers per
        // layer.id. The cache resets when the selection signature (comp id
        // plus each selected layer's id and comment) changes, or when an
        // action forces a refresh, so no rig id outlives a ProxRig mutation.
        function rigIdSignature(comp, layers) {
            var key = String(comp.id) + ":";
            for (var i = 0; i < layers.length; i++) {
                key += layers[i].id + "|" + String(layers[i].comment || "") + ";";
            }
            return key;
        }

        // `force` drops the cache even when the signature matches.
        function primeRigIdCache(comp, layers, force) {
            var key = rigIdSignature(comp, layers);
            if (force || key !== rigIdCacheSignature) {
                rigIdCache = {};
                rigIdCacheSignature = key;
            }
        }

        function cachedLayerRigId(layer) {
            var key = "";
            try { key = String(layer.id); } catch (error) {}
            if (key !== "" && rigIdCache.hasOwnProperty(key)) return rigIdCache[key];
            var id = layerRigId(layer);
            if (key !== "") rigIdCache[key] = id;
            return id;
        }

        // Cheap signature of what the panel shows, so a refresh that changes
        // nothing does not re-sync the checkboxes over the user's click.
        function contextKey(comp, layers) {
            var pose = validStoredPose(comp);
            var key = String(comp.id) + ":p=" + (pose ? pose.index + "," + pose.name : "0") + ":";
            for (var i = 0; i < layers.length; i++) key += layers[i].index + "," + cachedLayerRigId(layers[i]) + ";";
            var ids = selectionRigIds(layers, cachedLayerRigId);
            if (ids.length === 1) {
                var controller = findController(comp, ids[0]);
                key += controller ? "guide:" + controller.index + ":" + effectParade(controller).numProperties : "guide:none";
                if (controller) {
                    var effects = driverEffects(controller);
                    for (i = 0; i < effects.length; i++) {
                        var driver = layerFromControl(effects[i], comp);
                        key += ":d" + (i + 1) + "=" + (driver ? driver.index : 0);
                    }
                    var rigPose = controllerPoseLayer(controller, comp);
                    key += ":rp=" + (rigPose ? rigPose.index : 0);
                }
            }
            return key;
        }

        function syncChecksFromRig(controller) {
            var ids = propertyIdsFromData(parseRigLine(controller.comment));
            for (var i = 0; i < PROPERTY_DEFS.length; i++) {
                propertyChecks[i].value = arrayIndexOf(ids, PROPERTY_DEFS[i].id) !== -1;
            }
            poseCheck.value = arrayIndexOf(ids, "pose") !== -1;
        }

        // Selected layers outside any reaction join the selected rig on Update.
        function rigAdditions(layers, drivers) {
            var result = [];
            for (var i = 0; i < layers.length; i++) {
                if (!cachedLayerRigId(layers[i]) && !layerInArray(drivers, layers[i])) result.push(layers[i]);
            }
            return result;
        }

        function selectionHasGuide(layers, instanceId) {
            for (var i = 0; i < layers.length; i++) {
                var data = parseRigLine(layers[i].comment);
                if (data && data.role === "controller" && data.id === instanceId) return true;
            }
            return false;
        }

        function showRig(comp, instanceId, layers) {
            applyButton.text = "Update";
            if (!rigStructureIsComplete(comp, instanceId)) {
                setSecondaryState(true);
                setStatus("Damaged reaction selected.",
                    "This reaction is incomplete or ambiguous. Remove detaches it safely; Update and Bake are off.");
                return;
            }
            setSecondaryState(true);
            var controller = findController(comp, instanceId);
            syncChecksFromRig(controller);
            var rigDrivers = controllerDrivers(controller, comp);
            var driverCount = driverEffects(controller).length;
            var members = findRigMembers(comp, instanceId);
            var rigPose = posePending ? validStoredPose(comp) : controllerPoseLayer(controller, comp);
            var poseText = rigPose ? " Pose: " + rigPose.name + "." : "";
            var poseDetail = rigPose ? " Pose layer: " + rigPose.name + "." : "";
            var details = "Targets: " + layerNames(members) + ". Drivers: " +
                (rigDrivers.length > 0 ? layerNames(rigDrivers) : "none linked") + "." + poseDetail;
            if (!driversPending && rigDrivers.length !== driverCount) {
                setStatus("A driver is missing.", details + " Re-point the Driver control, or set drivers and Update.");
                return;
            }
            var drivers = driversPending ? validStoredDrivers(comp) : rigDrivers;
            var additions = rigAdditions(layers, drivers);
            var changes = [];
            if (driversPending) {
                changes.push("to " + countText(drivers.length, "driver"));
                details += " Update replaces the drivers with " + layerNames(drivers) + ".";
            }
            if (additions.length > 0) {
                changes.push("adds " + countText(additions.length, "target"));
                details += " Update adds " + layerNames(additions) + ".";
            }
            setStatus((changes.length > 0 ? "Update " + changes.join(", ") + "." :
                countText(driverCount, "driver") + " \u00b7 " + countText(members.length, "target") + ".") + poseText, details);
        }

        function showNew(comp) {
            applyButton.text = "Create";
            setSecondaryState(false);
            var drivers = validStoredDrivers(comp);
            var targets = selectedTargets(comp, drivers);
            var pose = validStoredPose(comp);
            var poseText = pose ? " Pose: " + pose.name + "." : "";
            var poseDetail = pose ? " Pose layer: " + pose.name + "." : "";
            if (drivers.length === 0) {
                setStatus("Select drivers." + poseText,
                    "Select one or more layers, then click Set drivers." + poseDetail);
            } else if (targets.length === 0) {
                setStatus(countText(drivers.length, "driver") + " set." + poseText,
                    "Drivers: " + layerNames(drivers) + "." + poseDetail + " Select the target layers next.");
            } else {
                setStatus(countText(drivers.length, "driver") + " \u00b7 " + countText(targets.length, "target") + " ready." + poseText,
                    "Drivers: " + layerNames(drivers) + ". Targets: " + layerNames(targets) + "." + poseDetail);
            }
        }

        function refreshContext(force) {
            var comp = activeComp();
            if (!comp) {
                contextSignature = "none";
                applyButton.text = "Create";
                setSecondaryState(false);
                setStatus("Open a comp.", "Open a composition, then select one or more drivers.");
                return;
            }
            var compId = String(comp.id);
            if (storedCompId !== compId) {
                storedDrivers = [];
                driversPending = false;
                storedPose = null;
                posePending = false;
                storedCompId = compId;
            }
            var layers = selectedLayersCopy(comp);
            primeRigIdCache(comp, layers, force);
            var signature = contextKey(comp, layers);
            if (!force && signature === contextSignature) return;
            contextSignature = signature;
            var context = selectionContext(comp, layers, cachedLayerRigId);
            if (context.mode === "rig") {
                showRig(comp, context.id, layers);
            } else if (context.mode === "old") {
                applyButton.text = "Create";
                setSecondaryState(false);
                setStatus("Old reaction found.", "Reactions made by older ProxRig versions are left untouched.");
            } else if (context.mode === "mixed") {
                applyButton.text = "Update";
                setSecondaryState(false);
                setStatus("Mixed reactions selected.", "Select layers from one reaction only.");
            } else {
                showNew(comp);
            }
        }

        // Runs a button action: refresh first, report the result, and never
        // let an error escape into ScriptUI. It classifies the selection from
        // fresh reads (forced cache reset) and ends in refreshContext(true),
        // so a mutation never leaves a stale rig id behind.
        function runAction(action) {
            try {
                var comp = activeComp();
                if (!comp) throw refuse("Open a comp.");
                var layers = selectedLayersCopy(comp);
                primeRigIdCache(comp, layers, true);
                var outcome = action(comp, selectionContext(comp, layers, cachedLayerRigId));
                refreshContext(true);
                if (outcome) setStatus(outcome[0], outcome[1]);
            } catch (error) {
                try { refreshContext(true); } catch (refreshError) {}
                showError(error);
            }
        }

        function cleanupDetails(cleanup) {
            var details = "";
            if (cleanup.controlsKept > 0) {
                details += " " + countText(cleanup.controlsKept, "edited guide") +
                    (cleanup.controlsKept === 1 ? " was" : " were") + " detached.";
            }
            if (cleanup.linksKept > 0) {
                details += " " + countText(cleanup.linksKept, "edited link") +
                    (cleanup.linksKept === 1 ? " remains." : " remain.");
            }
            return details;
        }

        setDriversButton.onClick = function () {
            runAction(function (comp) {
                var selected = selectedLayersCopy(comp);
                if (selected.length === 0) throw refuse("Select one or more drivers.");
                validateDrivers(comp, selected);
                storedDrivers = selected;
                driversPending = true;
                return null;
            });
        };

        setPoseButton.onClick = function () {
            runAction(function (comp) {
                var selected = selectedLayersCopy(comp);
                if (selected.length !== 1) throw refuse("Select one pose layer.");
                var data = parseRigLine(selected[0].comment);
                if (data && data.role === "controller") throw refuse("A ProxRig guide can't be a pose layer.");
                storedPose = selected[0];
                posePending = true;
                poseCheck.value = true;
                return null;
            });
        };

        applyButton.onClick = function () {
            var clickedLabel = labelAtMousedown;
            labelAtMousedown = null;
            runAction(function (comp, context) {
                // The mousedown refresh can relabel Create/Update under the
                // cursor; never run the other action for that click.
                var expected = context.mode === "rig" || context.mode === "mixed" ?
                    "Update" : "Create";
                if (clickedLabel && clickedLabel !== expected) {
                    throw refuse("Selection changed. Click " + expected + " to continue.");
                }
                var ids = selectedPropertyIds();
                var hasPose = arrayIndexOf(ids, "pose") !== -1;
                var result;
                var skippedNote = "";
                if (context.mode === "rig") {
                    if (!rigStructureIsComplete(comp, context.id)) throw refuse("Damaged reaction selected.");
                    var controller = findController(comp, context.id);
                    var drivers;
                    if (driversPending) {
                        drivers = requiredStoredDrivers(comp);
                    } else {
                        drivers = controllerDrivers(controller, comp);
                        if (drivers.length !== driverEffects(controller).length) throw refuse("A driver is missing.");
                    }
                    var updatePose = hasPose ? (posePending ? requiredStoredPose(comp) :
                        (controllerPoseLayer(controller, comp) || validStoredPose(comp))) : null;
                    result = updateRig(comp, context.id, drivers, ids,
                        rigAdditions(selectedLayersCopy(comp), drivers), updatePose);
                    driversPending = false;
                    posePending = false;
                    skippedNote = result.skipped && result.skipped.length > 0 ?
                        " Skipped: " + result.skipped.join(" ") : "";
                    return ["Reaction updated.", countText(result.count, "target") + " updated with " +
                        countText(drivers.length, "driver") + "." +
                        (result.added > 0 ? " " + countText(result.added, "target") + " added." : "") + skippedNote];
                }
                if (context.mode === "old") throw refuse("Old reaction found.");
                if (context.mode === "mixed") throw refuse("Mixed reactions selected.");
                var createDrivers = requiredStoredDrivers(comp);
                var createPose = hasPose ? requiredStoredPose(comp) : null;
                result = createRig(comp, createDrivers, selectedTargets(comp, createDrivers), ids, createPose);
                driversPending = false;
                posePending = false;
                skippedNote = result.skipped && result.skipped.length > 0 ?
                    " Skipped: " + result.skipped.join(" ") : "";
                return ["Reaction created.", countText(result.count, "target") + " connected to " +
                    countText(createDrivers.length, "driver") + "." + skippedNote];
            });
        };

        bakeButton.onClick = function () {
            runAction(function (comp, context) {
                if (context.mode !== "rig" || !rigStructureIsComplete(comp, context.id)) {
                    throw refuse("Select one complete reaction.");
                }
                var plans = bakePlansForRig(comp, context.id, workAreaTimes(comp));
                if (!host.confirm("Bake this reaction over the work area?")) return ["Bake cancelled."];
                var result = bakeRig(comp, context.id, plans);
                return ["Reaction baked.", result.properties + (result.properties === 1 ? " property" : " properties") +
                    " with " + countText(result.keys, "keyframe") + "." + cleanupDetails(result.cleanup)];
            });
        };

        removeButton.onClick = function () {
            runAction(function (comp, context) {
                if (context.mode !== "rig") throw refuse("Select a reaction.");
                // Selected targets only, or the whole reaction when its guide
                // is selected.
                var selected = selectedLayersCopy(comp);
                var whole = selectionHasGuide(selected, context.id);
                var result = null;
                withUndoGroup("Remove ProxRig reaction", function () {
                    result = removeRig(comp, context.id, whole ? null : selected);
                });
                var details = countText(result.expressions, "expression") + " removed from " +
                    countText(result.layers, "target") + "." + cleanupDetails(result);
                if (result.partial) {
                    return [countText(result.layers, "target") + " removed.", details + " The rest of the reaction stays."];
                }
                return ["Reaction removed.", details];
            });
        };

        // A capture-phase mousedown refresh runs before the clicked control
        // updates. Never poll or listen to mouseover/mousemove.
        try {
            win.addEventListener("mousedown", function () {
                labelAtMousedown = applyButton.text;
                try { refreshContext(false); } catch (error) {}
            }, true);
        } catch (listenerError) {}

        win.onResizing = win.onResize = function () {
            try { this.layout.resize(); } catch (error) {}
        };

        win.minimumSize = [190, 180];
        refreshContext(true);
        win.layout.layout(true);
        win.layout.resize();

        return {
            win: win,
            setDriversButton: setDriversButton,
            setPoseButton: setPoseButton,
            propertyChecks: propertyChecks,
            poseCheck: poseCheck,
            applyButton: applyButton,
            secondaryRow: secondaryRow,
            bakeButton: bakeButton,
            removeButton: removeButton,
            status: status,
            refresh: refreshContext
        };
    }

    // ========== ENTRY POINT ==========

    if (typeof $ !== "undefined" && $.global && $.global.__PROXRIG_TEST_MODE__) {
        $.global.__PROXRIG_TEST_API__ = {
            createRig: createRig,
            createRigCore: createRigCore,
            updateRig: updateRig,
            removeRig: removeRig,
            bakeRig: bakeRig,
            buildPanel: buildPanel,
            findController: findController,
            findRigMembers: findRigMembers,
            layerRigId: layerRigId,
            parseRigLine: parseRigLine,
            buildRigLine: buildRigLine,
            writeRigData: writeRigData,
            clearRigData: clearRigData,
            selectionContext: selectionContext,
            rigStructureIsComplete: rigStructureIsComplete,
            controllerDrivers: controllerDrivers,
            controllerPoseLayer: controllerPoseLayer,
            targetProperty: targetProperty,
            findEffect: findEffect,
            workAreaTimes: workAreaTimes,
            bakePlansForRig: bakePlansForRig,
            reducedSampleIndexes: reducedSampleIndexes,
            buildExpression: buildExpression,
            buildPoseExpression: buildPoseExpression,
            expressionOwnedBy: expressionOwnedBy,
            expressionIsOurs: expressionIsOurs,
            rigStackParse: rigStackParse,
            rigStackBuild: rigStackBuild,
            rigStackWithout: rigStackWithout,
            rigStackWith: rigStackWith,
            scanPoseLayer: scanPoseLayer,
            matchFollower: matchFollower,
            validatePoseLayer: validatePoseLayer,
            validateTarget: validateTarget,
            layerHasConflictingOwnedExpression: layerHasConflictingOwnedExpression,
            withUndoGroup: withUndoGroup,
            setFault: function (name) { testFault = name || ""; }
        };
        return;
    }

    if (typeof PROXRIG_LIBRARY === "object" && PROXRIG_LIBRARY !== null) {
        PROXRIG_LIBRARY.version = 10;
        PROXRIG_LIBRARY.createRigCore = createRigCore;
        PROXRIG_LIBRARY.findController = findController;
        PROXRIG_LIBRARY.findControllers = findControllers;
        PROXRIG_LIBRARY.findRigMembers = findRigMembers;
        PROXRIG_LIBRARY.layerRigId = layerRigId;
        PROXRIG_LIBRARY.parseRigLine = parseRigLine;
        PROXRIG_LIBRARY.selectionContext = selectionContext;
        PROXRIG_LIBRARY.rigStructureIsComplete = rigStructureIsComplete;
        PROXRIG_LIBRARY.controllerDrivers = controllerDrivers;
        PROXRIG_LIBRARY.controllerPoseLayer = controllerPoseLayer;
        PROXRIG_LIBRARY.targetProperty = targetProperty;
        PROXRIG_LIBRARY.findEffect = findEffect;
        PROXRIG_LIBRARY.expressionOwnedBy = expressionOwnedBy;
        PROXRIG_LIBRARY.expressionIsOurs = expressionIsOurs;
        PROXRIG_LIBRARY.setFault = function (name) { testFault = name || ""; };
        return;
    }

    try {
        var panelWindow = thisObj instanceof Panel ? thisObj :
            new Window("palette", PANEL_NAME, undefined, { resizeable: true });
        buildPanel(panelWindow, {
            alert: function (message) { alert(message); },
            confirm: function (message) { return confirm(message); }
        });
        if (!(panelWindow instanceof Panel)) {
            panelWindow.center();
            panelWindow.show();
        }
    } catch (uiError) {
        alert(PANEL_NAME + ": " + errorText(uiError));
    }

})(this);
