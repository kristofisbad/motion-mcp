// Run via File > Scripts > Run Script File...
// Or place in Support Files/Scripts/ScriptUI Panels and restart After Effects.
// Cascade v9

(function Cascade(thisObj) {

    // ========== CONSTANTS ==========

    var PANEL_NAME = "Cascade";
    var EXPRESSION_PREFIX = "// Cascade:v9:";
    var HOLD_LINE = "// hold";
    var RIG_LINE_PREFIX = "CascadeRig:v9;";
    var OLD_RIG_LINE_PREFIX = "CascadeRig:";
    var OLD_EXPRESSION_PREFIX = "// Cascade:";
    var CONTROL_NAME = "Cascade Controls";
    var LINK_NAME = "Cascade Link";
    var DELAY_NAME = "Delay";
    var LEADER_NAME = "Leader";
    var LAYOUT_NAME = "Start at layout";
    var DEFAULT_DELAY_FRAMES = 4;
    var MAX_BAKE_SAMPLES = 20000;
    var KIND_ADD = 0;
    var KIND_SCALE = 1;
    var KIND_EXACT = 2;
    var SEPARATOR = " \u203A ";
    var instanceCounter = 0;

    var ORDER_DEFS = [
        { id: "left", label: "Left" },
        { id: "right", label: "Right" },
        { id: "center", label: "Center" },
        { id: "edges", label: "Edges" },
        { id: "top", label: "Top" },
        { id: "bottom", label: "Bottom" },
        { id: "leader", label: "Leader" },
        { id: "random", label: "Random" }
    ];

    var LOOP_DEFS = [
        { id: "off", label: "Off" },
        { id: "wave", label: "Wave" },
        { id: "seq", label: "Seq" }
    ];

    var CONTROLLER_EFFECTS = [
        { name: DELAY_NAME, matchName: "ADBE Slider Control" },
        { name: LEADER_NAME, matchName: "ADBE Layer Control" },
        { name: LAYOUT_NAME, matchName: "ADBE Checkbox Control" }
    ];

    // Proportional copying keeps fades and scale-ups relative to each
    // follower's own value.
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

    var UNCOPIED_MATCH_NAMES = ["ADBE Time Remapping", "ADBE Marker"];

    // ========== GENERAL HELPERS ==========

    function errorText(error) {
        if (!error) return "Unknown error.";
        try {
            if (error.description) return String(error.description);
        } catch (descriptionError) {}
        return String(error);
    }

    // An expected refusal: a short status plus details for the tooltip.
    function refusal(shortText, detailText) {
        var error = new Error(detailText || shortText);
        error.cascadeShort = shortText;
        return error;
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

    function copyArray(array) {
        var result = [];
        for (var i = 0; i < array.length; i++) result.push(array[i]);
        return result;
    }

    function copyValue(value) {
        if (!(value instanceof Array)) return value;
        return copyArray(value);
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

    function countText(count, noun, plural) {
        return count + " " + (count === 1 ? noun : plural || noun + "s");
    }

    function propertyCountText(count) {
        return countText(count, "property", "properties");
    }

    function defIndex(defs, id) {
        for (var i = 0; i < defs.length; i++) {
            if (defs[i].id === id) return i;
        }
        return -1;
    }

    function validateDefId(defs, id, what) {
        if (defIndex(defs, id) === -1) throw new Error("Choose a valid Cascade " + what + ".");
    }

    function sameLayer(first, second) {
        try {
            return first.index === second.index &&
                first.containingComp.id === second.containingComp.id;
        } catch (error) {
            return false;
        }
    }

    function layerInList(layers, layer) {
        for (var i = 0; i < layers.length; i++) {
            if (sameLayer(layers[i], layer)) return i;
        }
        return -1;
    }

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
        if (data.order !== undefined) line += "order=" + data.order + ";";
        if (data.loop !== undefined) line += "loop=" + data.loop + ";";
        if (data.wired !== undefined) line += "wired=" + data.wired + ";";
        if (data.step !== undefined) line += "step=" + data.step + ";";
        if (data.link) line += "link=" + data.link + ";";
        return line;
    }

    function rigComment(comment, data) {
        var userComment = stripRigLine(comment);
        var line = buildRigLine(data);
        return userComment === "" ? line : userComment + "\n" + line;
    }

    function expressionFirstLine(expression) {
        var text = String(expression || "");
        var newline = text.indexOf("\n");
        return newline === -1 ? text : text.substring(0, newline);
    }

    function expressionInstanceId(expression) {
        var first = expressionFirstLine(expression);
        if (first.indexOf(EXPRESSION_PREFIX) !== 0) return "";
        var rest = first.substring(EXPRESSION_PREFIX.length);
        var colon = rest.indexOf(":");
        return colon === -1 ? "" : rest.substring(0, colon);
    }

    function expressionOwnedBy(expression, instanceId) {
        return instanceId !== "" && expressionInstanceId(expression) === instanceId;
    }

    function expressionIsHold(expression) {
        var lines = splitCommentLines(expression);
        return lines.length > 1 && lines[1] === HOLD_LINE;
    }

    function isOldCascadeExpression(expression) {
        var text = String(expression || "");
        if (text.indexOf("StaggeredWaveAnimator") !== -1) return true;
        return text.indexOf(OLD_EXPRESSION_PREFIX) === 0 && text.indexOf(EXPRESSION_PREFIX) !== 0;
    }

    function isOldRigComment(comment) {
        var lines = splitCommentLines(comment);
        for (var i = 0; i < lines.length; i++) {
            if (lines[i].indexOf(OLD_RIG_LINE_PREFIX) === 0 && lines[i].indexOf(RIG_LINE_PREFIX) !== 0) return true;
            if (lines[i].indexOf("StaggeredWaveAnimator") !== -1) return true;
        }
        return false;
    }

    // Old rigs are detected only to refuse mutation. Every Cascade version
    // before v9 kept its expressions on transform properties.
    function hasOldCascade(layer) {
        try {
            if (isOldRigComment(layer.comment)) return true;
        } catch (commentError) {}
        var transform = transformGroup(layer);
        if (!transform) return false;
        for (var i = 1; i <= transform.numProperties; i++) {
            try {
                if (isOldCascadeExpression(transform.property(i).expression)) return true;
            } catch (propertyError) {}
        }
        return false;
    }

    function instanceExists(comp, id) {
        for (var i = 1; i <= comp.numLayers; i++) {
            var data = parseRigLine(comp.layer(i).comment);
            if (data && data.id === id) return true;
        }
        return false;
    }

    function newInstanceId(comp) {
        var id;
        do {
            instanceCounter++;
            id = "cascade_" + new Date().getTime() + "_" + instanceCounter;
        } while (instanceExists(comp, id));
        return id;
    }

    // ========== PROPERTY TREE ==========

    function transformGroup(layer) {
        try { return layer.property("ADBE Transform Group"); } catch (error) { return null; }
    }

    function effectsGroup(layer) {
        try { return layer.property("ADBE Effect Parade"); } catch (error) { return null; }
    }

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

    // Follower lookup: the same name and match name, otherwise the same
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

    // ========== PROPERTY ENGINE ==========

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

    // Leader properties that the separation state hides from the timeline.
    function hiddenBySeparation(property) {
        try {
            if (property.isSeparationLeader && property.dimensionsSeparated) return true;
            if (property.isSeparationFollower && !property.separationLeader.dimensionsSeparated) return true;
        } catch (error) {}
        return false;
    }

    function sourceRefusal(property, instanceId) {
        var matchName = "";
        try { matchName = property.matchName; } catch (nameError) {}
        if (arrayIndexOf(UNCOPIED_MATCH_NAMES, matchName) !== -1) return "not copied";
        var type = null;
        try { type = property.propertyValueType; } catch (typeError) {}
        if (!supportedValueType(type)) return "not copied";
        if (!property.canSetExpression) return "cannot take an expression";
        var expression = String(property.expression || "");
        if (isOldCascadeExpression(expression) ||
                (expressionInstanceId(expression) !== "" && !expressionOwnedBy(expression, instanceId))) {
            return "belongs to another Cascade";
        }
        return "";
    }

    function makeSource(layer, property, path, segments, instanceId) {
        var matchName = property.matchName;
        var type = property.propertyValueType;
        // AE keys checkboxes with Hold only; other Hold keys keep their kind.
        var checkbox = type === PropertyValueType.OneD && segments[0].matchName === "ADBE Effect Parade" &&
            allKeysHold(property);
        var hold = isDropdown(property) || checkbox;
        var kind = KIND_ADD;
        if (type === PropertyValueType.COLOR || hold) kind = KIND_EXACT;
        else if (arrayIndexOf(PROPORTIONAL_MATCH_NAMES, matchName) !== -1) kind = KIND_SCALE;
        var expression = String(property.expression || "");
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
            // foreignExpression: any non-Cascade expression, enabled or not;
            // Cascade never writes over it. userExpression: it is also live.
            foreignExpression: expression !== "" && !expressionOwnedBy(expression, instanceId),
            userExpression: expression !== "" && !expressionOwnedBy(expression, instanceId) &&
                property.expressionEnabled,
            separated: inTransform ? separatedComponent(property) : -1,
            combinedPosition: inTransform && matchName === "ADBE Position",
            dimensions: layerDimensions(layer)
        };
    }

    // Wired properties: keyed (2+ keys) leader properties that AE lets
    // Cascade drive with an expression.
    function scanLeader(layer, instanceId) {
        var sources = [];
        var skipped = [];
        var keyed = 0;
        walkProperties(layer, [], [], function (property, path, segments) {
            var keys = 0;
            try { keys = property.numKeys; } catch (keyError) {}
            if (keys < 2 || hiddenBySeparation(property)) return;
            keyed++;
            var reason = sourceRefusal(property, instanceId);
            if (reason) {
                skipped.push(layer.name + SEPARATOR + segmentLabel(segments) + ": " + reason + ".");
                return;
            }
            sources.push(makeSource(layer, property, path, segments, instanceId));
        });
        return { sources: sources, skipped: skipped, keyed: keyed };
    }

    // Maps one leader source onto a follower: [{ property, path, src, dst }],
    // where src/dst pick a component (-1 is the whole value). An empty list
    // means the source does not apply (Z on a 2D layer); null means no match.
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

    function targetRefusal(property, source, part, instanceId) {
        if (!property.canSetExpression) return "cannot take an expression";
        var type = null;
        try { type = property.propertyValueType; } catch (typeError) {}
        if (!supportedValueType(type)) return "has a different type";
        if (part.src < 0 && part.dst < 0 && isColorType(type) !== isColorType(source.valueType)) {
            return "has a different type";
        }
        var expression = String(property.expression || "");
        if (expression !== "" && !expressionOwnedBy(expression, instanceId)) return "has its own expression";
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
                var reason = targetRefusal(mapped[m].property, source, part, instanceId);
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
                        parts: []
                    };
                    targets.push(target);
                }
                target.parts.push(part);
            }
        }
        return { targets: targets, skipped: skipped };
    }

    function leaderTargets(sources) {
        var targets = [];
        for (var s = 0; s < sources.length; s++) {
            if (sources[s].foreignExpression) continue;
            targets.push({ path: sources[s].path, key: sources[s].key, parts: [], leaderSource: s });
        }
        return targets;
    }

    // The loop range is shared by every wired property.
    function sourceRange(leader, sources) {
        var range = [1000000000, -1000000000];
        for (var s = 0; s < sources.length; s++) {
            var property = propertyAtPath(leader, sources[s].path);
            range[0] = Math.min(range[0], property.keyTime(1));
            range[1] = Math.max(range[1], property.keyTime(property.numKeys));
        }
        return range;
    }

    function valuesNear(first, second) {
        return Math.abs(first - second) <= 0.001 * Math.max(1, Math.abs(first), Math.abs(second));
    }

    function componentOf(value, index) {
        if (!(value instanceof Array)) return index <= 0 ? value : undefined;
        return index < 0 ? value[0] : value[index];
    }

    // Each follower component that equals the leader's first or last key
    // votes for that end of the animation. Ties keep the intro default.
    function detectStartAtLayout(comp, leader, sources, entries, range) {
        var startVotes = 0;
        var endVotes = 0;
        function vote(own, first, last) {
            if (typeof own !== "number" || typeof first !== "number" || typeof last !== "number") return;
            var atFirst = valuesNear(own, first);
            var atLast = valuesNear(own, last);
            if (atFirst && !atLast) startVotes++;
            else if (atLast && !atFirst) endVotes++;
        }
        for (var e = 0; e < entries.length; e++) {
            for (var t = 0; t < entries[e].targets.length; t++) {
                var target = entries[e].targets[t];
                if (target.leaderSource !== undefined) continue;
                var own = propertyAtPath(entries[e].layer, target.path).valueAtTime(comp.time, true);
                for (var p = 0; p < target.parts.length; p++) {
                    var part = target.parts[p];
                    var source = sources[part.source];
                    if (source.kind === KIND_EXACT) continue;
                    var leaderProperty = propertyAtPath(leader, source.path);
                    var first = leaderProperty.valueAtTime(range[0], true);
                    var last = leaderProperty.valueAtTime(range[1], true);
                    if (part.dst >= 0 || part.src >= 0 || !(own instanceof Array)) {
                        vote(part.dst >= 0 ? own[part.dst] : componentOf(own, -1),
                            componentOf(first, part.src), componentOf(last, part.src));
                    } else {
                        var count = Math.min(own.length, first instanceof Array ? first.length : 1);
                        for (var c = 0; c < count; c++) {
                            vote(own[c], componentOf(first, c), componentOf(last, c));
                        }
                    }
                }
            }
        }
        return startVotes > endVotes;
    }

    // ========== EXPRESSION GENERATION ==========

    var EXPRESSION_HELPERS =
        "function cascadeCopy(v) {\n" +
        "  if (typeof v == \"number\") return v;\n" +
        "  var o = [];\n" +
        "  for (var i = 0; i < v.length; i++) o.push(v[i]);\n" +
        "  return o;\n" +
        "}\n" +
        "function cascadeMix(own, cur, rest, kind) {\n" +
        "  if (kind == 2) return cur;\n" +
        "  if (kind == 1 && Math.abs(rest) > 0.000001) return own * cur / rest;\n" +
        "  return own + cur - rest;\n" +
        "}\n" +
        "function cascadeMixAll(own, cur, rest, kind) {\n" +
        "  if (typeof cur == \"number\") cur = [cur];\n" +
        "  if (typeof rest == \"number\") rest = [rest];\n" +
        "  if (typeof own == \"number\") return cascadeMix(own, cur[0], rest[0], kind);\n" +
        "  var o = [];\n" +
        "  for (var i = 0; i < own.length; i++) {\n" +
        "    o.push(i < cur.length ? cascadeMix(own[i], cur[i], rest[i], kind) : own[i]);\n" +
        "  }\n" +
        "  return o;\n" +
        "}\n" +
        "function cascadePart(v, i) {\n" +
        "  return i < 0 || typeof v == \"number\" ? v : v[i];\n" +
        "}\n";

    function rangeFunctionSource(accessors) {
        var text = "function cascadeRange(L) {\n" +
            "  var r = [1000000000, -1000000000];\n" +
            "  var p = null;\n";
        for (var i = 0; i < accessors.length; i++) {
            text += "  try { p = L" + accessors[i] + "; if (p.numKeys > 0) { " +
                "r[0] = Math.min(r[0], p.key(1).time); " +
                "r[1] = Math.max(r[1], p.key(p.numKeys).time); } } catch (rangeError" + i + ") {}\n";
        }
        return text + "  return r;\n}\n";
    }

    // Maps comp time to leader time for a layer at step s. Each layer is
    // offset by (s - leaderStep) * delay; the leader's own keys play on
    // [r0, r0 + p] unchanged in every mode.
    function mapFunctionSource(loopId, leaderStep, maxStep) {
        var ls = numberLiteral(leaderStep);
        var text = "function cascadeMap(t, s, r0, p, d) {\n";
        if (loopId === "wave") {
            text += "  var x = (t - (s - " + ls + ") * d - r0) % p;\n" +
                "  if (x < 0) x += p;\n" +
                "  return r0 + x;\n";
        } else if (loopId === "seq") {
            text += "  var c = p + (" + numberLiteral(maxStep) + " + 1) * d;\n" +
                "  var y = (t - r0 + " + ls + " * d) % c;\n" +
                "  if (y < 0) y += c;\n" +
                "  return r0 + Math.max(0, Math.min(p, y - s * d));\n";
        } else {
            text += "  return t - (s - " + ls + ") * d;\n";
        }
        return text + "}\n";
    }

    function expressionHeader(instanceId, key, hold) {
        return EXPRESSION_PREFIX + instanceId + ":" + key + "\n" + (hold ? HOLD_LINE + "\n" : "");
    }

    function controlRead(name) {
        return "cascadeCtl.effect(\"" + escapeExpressionString(name) + "\")(1)";
    }

    function rangeAccessors(sources) {
        var accessors = [];
        for (var i = 0; i < sources.length; i++) accessors.push(sources[i].accessor);
        return accessors;
    }

    function partCode(part, source, index) {
        var current = "cascadeCur" + index;
        var rest = "cascadeRest" + index;
        // A leader property Cascade may not loop (any foreign expression,
        // even a disabled one) is followed once, like the leader itself.
        var sampleTime = source.foreignExpression ? "cascadeShiftTime" : "cascadeLoopTime";
        var kind = String(source.kind);
        var code = "        var cascadeSrc" + index + " = cascadeLeader" + source.accessor + ";\n" +
            "        var " + current + " = cascadeSrc" + index + ".valueAtTime(" + sampleTime + ");\n" +
            "        var " + rest + " = cascadeSrc" + index + ".valueAtTime(cascadeRestTime);\n";
        if (part.dst >= 0) {
            code += "        cascadeResult[" + part.dst + "] = cascadeMix(cascadeResult[" + part.dst + "], " +
                "cascadePart(" + current + ", " + part.src + "), cascadePart(" + rest + ", " + part.src + "), " + kind + ");\n";
        } else if (part.src >= 0) {
            code += "        cascadeResult = cascadeMix(cascadeResult, cascadePart(" + current + ", " + part.src + "), " +
                "cascadePart(" + rest + ", " + part.src + "), " + kind + ");\n";
        } else {
            code += "        cascadeResult = cascadeMixAll(cascadeResult, " + current + ", " + rest + ", " + kind + ");\n";
        }
        return code;
    }

    // config: instanceId, key, linkName, step, leaderStep, maxStep, loopId,
    // sources (all wired leader sources), parts.
    function buildFollowerExpression(config) {
        var hold = true;
        var partsCode = "";
        for (var p = 0; p < config.parts.length; p++) {
            var source = config.sources[config.parts[p].source];
            if (!source.hold) hold = false;
            partsCode += partCode(config.parts[p], source, p);
        }
        var step = numberLiteral(config.step);
        return expressionHeader(config.instanceId, config.key, hold) +
            "var cascadeOut = value;\n" +
            EXPRESSION_HELPERS +
            rangeFunctionSource(rangeAccessors(config.sources)) +
            mapFunctionSource(config.loopId, config.leaderStep, config.maxStep) +
            "try {\n" +
            "  var cascadeCtl = effect(\"" + escapeExpressionString(config.linkName) + "\")(1);\n" +
            "  if (cascadeCtl.index != thisLayer.index) {\n" +
            "    var cascadeLeader = " + controlRead(LEADER_NAME) + ";\n" +
            "    if (cascadeLeader.index != cascadeCtl.index && cascadeLeader.index != thisLayer.index) {\n" +
            "      var cascadeR = cascadeRange(cascadeLeader);\n" +
            "      if (cascadeR[1] >= cascadeR[0]) {\n" +
            "        var cascadeD = Math.max(0, " + controlRead(DELAY_NAME) + ".value) * thisComp.frameDuration;\n" +
            "        var cascadeP = Math.max(thisComp.frameDuration, cascadeR[1] - cascadeR[0]);\n" +
            "        var cascadeRestTime = " + controlRead(LAYOUT_NAME) + ".value > 0.5 ? cascadeR[0] : cascadeR[1];\n" +
            "        var cascadeLoopTime = cascadeMap(time, " + step + ", cascadeR[0], cascadeP, cascadeD);\n" +
            "        var cascadeShiftTime = time - (" + step + " - " + numberLiteral(config.leaderStep) + ") * cascadeD;\n" +
            "        var cascadeResult = cascadeCopy(value);\n" +
            partsCode +
            "        cascadeOut = cascadeResult;\n" +
            "      }\n" +
            "    }\n" +
            "  }\n" +
            "} catch (cascadeError) { cascadeOut = value; }\n" +
            "cascadeOut;";
    }

    // The leader loops only outside its own key range, so followers that
    // sample it inside the range always read its real keys.
    function buildLeaderExpression(config) {
        return expressionHeader(config.instanceId, config.key, config.hold) +
            "var cascadeOut = value;\n" +
            rangeFunctionSource(rangeAccessors(config.sources)) +
            mapFunctionSource(config.loopId, config.leaderStep, config.maxStep) +
            "try {\n" +
            "  var cascadeCtl = effect(\"" + escapeExpressionString(config.linkName) + "\")(1);\n" +
            "  if (cascadeCtl.index != thisLayer.index) {\n" +
            "    var cascadeR = cascadeRange(thisLayer);\n" +
            "    if (cascadeR[1] > cascadeR[0] && (time < cascadeR[0] - 0.000001 || time > cascadeR[1] + 0.000001)) {\n" +
            "      var cascadeD = Math.max(0, " + controlRead(DELAY_NAME) + ".value) * thisComp.frameDuration;\n" +
            "      cascadeOut = valueAtTime(cascadeMap(time, " + numberLiteral(config.leaderStep) +
            ", cascadeR[0], cascadeR[1] - cascadeR[0], cascadeD));\n" +
            "    }\n" +
            "  }\n" +
            "} catch (cascadeError) { cascadeOut = value; }\n" +
            "cascadeOut;";
    }

    function linkNameFromExpression(expression) {
        var text = String(expression || "");
        var token = "effect(\"";
        var start = text.indexOf(token);
        if (start === -1) return "";
        start += token.length;
        var end = text.indexOf("\")", start);
        return end > start ? text.substring(start, end).replace(/\\\"/g, "\"").replace(/\\\\/g, "\\") : "";
    }

    // ========== ORDERING ==========

    function finitePoint(point) {
        return point && point.length >= 2 && isFinite(point[0]) && isFinite(point[1]);
    }

    function layerPositionPoint(layer, compTime) {
        try {
            var position = transformGroup(layer).property("ADBE Position");
            if (position.isSeparationLeader && position.dimensionsSeparated) {
                return [
                    position.getSeparationFollower(0).valueAtTime(compTime, false),
                    position.getSeparationFollower(1).valueAtTime(compTime, false)
                ];
            }
            var value = position.valueAtTime(compTime, false);
            return [value[0], value[1]];
        } catch (error) {
            return [0, 0];
        }
    }

    function layerVisualCenter(comp, layer) {
        var compTime = comp.time;
        var localPoint = null;
        try {
            var includeExtents = layer.matchName === "ADBE Vector Layer";
            var rect = layer.sourceRectAtTime(compTime, includeExtents);
            if (rect && isFinite(rect.left) && isFinite(rect.top) &&
                    isFinite(rect.width) && isFinite(rect.height)) {
                localPoint = [rect.left + rect.width / 2, rect.top + rect.height / 2];
            }
        } catch (rectError) {}
        if (!localPoint) {
            try {
                var anchor = transformGroup(layer).property("ADBE Anchor Point").valueAtTime(compTime, false);
                localPoint = [anchor[0], anchor[1]];
            } catch (anchorError) {
                localPoint = [0, 0];
            }
        }
        try {
            var compPoint = layer.sourcePointToComp(localPoint);
            if (finitePoint(compPoint)) return [compPoint[0], compPoint[1]];
        } catch (compPointError) {}
        return layerPositionPoint(layer, compTime);
    }

    function pointEntryIndex(entry) {
        try { return entry.layer.index; } catch (error) { return 0; }
    }

    function pointBoundsCenter(entries) {
        if (entries.length === 0) return [0, 0];
        var minimumX = entries[0].x;
        var maximumX = entries[0].x;
        var minimumY = entries[0].y;
        var maximumY = entries[0].y;
        for (var i = 1; i < entries.length; i++) {
            minimumX = Math.min(minimumX, entries[i].x);
            maximumX = Math.max(maximumX, entries[i].x);
            minimumY = Math.min(minimumY, entries[i].y);
            maximumY = Math.max(maximumY, entries[i].y);
        }
        return [(minimumX + maximumX) / 2, (minimumY + maximumY) / 2];
    }

    function pointDistanceSquared(entry, center) {
        var x = entry.x - center[0];
        var y = entry.y - center[1];
        return x * x + y * y;
    }

    function pointTieBreak(first, second) {
        var difference = first.x - second.x;
        if (Math.abs(difference) > 0.0001) return difference;
        difference = first.y - second.y;
        if (Math.abs(difference) > 0.0001) return difference;
        return pointEntryIndex(first) - pointEntryIndex(second);
    }

    // origin is the leader's point for the "leader" order.
    function sortPointEntries(entries, orderId, origin) {
        var sorted = copyArray(entries);
        var center = orderId === "leader" && origin ? origin : pointBoundsCenter(sorted);
        sorted.sort(function (first, second) {
            var difference;
            if (orderId === "random") return pointEntryIndex(first) - pointEntryIndex(second);
            if (orderId === "center" || orderId === "edges" || orderId === "leader") {
                difference = pointDistanceSquared(first, center) - pointDistanceSquared(second, center);
                if (orderId === "edges") difference = -difference;
            } else if (orderId === "top" || orderId === "bottom") {
                difference = first.y - second.y;
                if (orderId === "bottom") difference = -difference;
            } else {
                difference = first.x - second.x;
                if (orderId === "right") difference = -difference;
            }
            if (Math.abs(difference) > 0.0001) return difference;
            return pointTieBreak(first, second);
        });
        return sorted;
    }

    function shuffled(values) {
        var result = copyArray(values);
        for (var i = result.length - 1; i > 0; i--) {
            var randomIndex = Math.floor(Math.random() * (i + 1));
            var temporary = result[i];
            result[i] = result[randomIndex];
            result[randomIndex] = temporary;
        }
        return result;
    }

    // Returns one unique step per layer, aligned with layers. preserved maps
    // a layer index to its previous Random step; new layers go last.
    function assignSteps(comp, layers, orderId, leader, preserved) {
        var steps = [];
        var sequence = [];
        var i;
        if (orderId === "random") {
            var kept = [];
            var fresh = [];
            var seen = {};
            for (i = 0; i < layers.length; i++) {
                var old = preserved ? preserved[String(layers[i].index)] : undefined;
                if (old !== undefined && !isNaN(old) && !seen[String(old)]) {
                    kept.push({ index: i, step: old });
                    seen[String(old)] = true;
                } else {
                    fresh.push(i);
                }
            }
            kept.sort(function (first, second) { return first.step - second.step; });
            for (i = 0; i < kept.length; i++) sequence.push(kept[i].index);
            sequence = sequence.concat(shuffled(fresh));
        } else {
            var entries = [];
            for (i = 0; i < layers.length; i++) {
                var point = layerVisualCenter(comp, layers[i]);
                entries.push({ layer: layers[i], x: point[0], y: point[1], position: i });
            }
            var origin = null;
            if (leader) {
                var leaderPoint = layerVisualCenter(comp, leader);
                origin = [leaderPoint[0], leaderPoint[1]];
            }
            var sorted = sortPointEntries(entries, orderId, origin);
            for (i = 0; i < sorted.length; i++) sequence.push(sorted[i].position);
        }
        for (i = 0; i < sequence.length; i++) steps[sequence[i]] = i;
        return steps;
    }

    // ========== RIG DISCOVERY ==========

    function layerRigId(layer) {
        var data = parseRigLine(layer ? layer.comment : "");
        return data ? data.id : "";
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

    function layerHasOwnedExpression(layer, instanceId) {
        var found = false;
        walkOwnedExpressions(layer, instanceId, function () { found = true; });
        return found;
    }

    // deep also finds layers whose rig line was edited away but that still
    // hold this instance's expressions.
    function findRigMembers(comp, instanceId, deep) {
        var members = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            var data = parseRigLine(layer.comment);
            if (data && data.id === instanceId) {
                if (data.role === "member") members.push(layer);
            } else if (deep && layerHasOwnedExpression(layer, instanceId)) {
                members.push(layer);
            }
        }
        return members;
    }

    function walkOwnedExpressions(layer, instanceId, visit) {
        walkProperties(layer, [], [], function (property, path) {
            var expression = "";
            try { expression = String(property.expression || ""); } catch (error) { return; }
            if (expressionOwnedBy(expression, instanceId)) visit(property, path, expression);
        });
    }

    function layerControlIndex(property) {
        var value = property.value;
        return value && value.index ? value.index : Number(value);
    }

    function controllerLeader(comp, controller) {
        var leaderEffect = findUniqueEffect(controller, LEADER_NAME, "ADBE Layer Control");
        if (!leaderEffect) return null;
        var index = layerControlIndex(leaderEffect.property(1));
        if (!(index >= 1 && index <= comp.numLayers) || index === controller.index) return null;
        return comp.layer(index);
    }

    function selectionContext(comp) {
        if (!comp || !(comp instanceof CompItem)) return { mode: "none", count: 0 };
        var selected = comp.selectedLayers;
        var ids = [];
        var extras = [];
        for (var i = 0; i < selected.length; i++) {
            if (hasOldCascade(selected[i])) return { mode: "old", count: selected.length };
            var id = layerRigId(selected[i]);
            if (id) {
                if (arrayIndexOf(ids, id) === -1) ids.push(id);
            } else {
                extras.push(selected[i]);
            }
        }
        if (ids.length > 1) return { mode: "mixed", count: selected.length };
        if (ids.length === 1) {
            return { mode: "rig", count: selected.length, instanceId: ids[0], extras: extras };
        }
        return { mode: "new", count: selected.length, layers: selected };
    }

    function contextSignature(comp, context) {
        var text = comp && comp instanceof CompItem ? String(comp.id) : "none";
        text += "|" + context.mode + "|" + (context.instanceId || "") + "|";
        if (comp && comp instanceof CompItem) {
            var selected = comp.selectedLayers;
            for (var i = 0; i < selected.length; i++) text += selected[i].index + ",";
            text += "|" + comp.numLayers;
        }
        return text;
    }

    // ========== EFFECTS AND CONTROLS ==========

    function effectMatches(effect, matchName) {
        try { return effect && effect.matchName === matchName; } catch (error) { return false; }
    }

    function findEffect(layer, name, matchName) {
        var effects = effectsGroup(layer);
        if (!effects) return null;
        for (var i = 1; i <= effects.numProperties; i++) {
            var effect = effects.property(i);
            if (effect.name === name && (!matchName || effectMatches(effect, matchName))) return effect;
        }
        return null;
    }

    function effectMatchCount(layer, name, matchName) {
        var effects = effectsGroup(layer);
        if (!effects || !name) return 0;
        var count = 0;
        for (var i = 1; i <= effects.numProperties; i++) {
            var effect = effects.property(i);
            if (effect.name === name && (!matchName || effectMatches(effect, matchName))) count++;
        }
        return count;
    }

    function findUniqueEffect(layer, name, matchName) {
        if (effectMatchCount(layer, name, null) !== 1) return null;
        return findEffect(layer, name, matchName);
    }

    function uniqueEffectName(layer, baseName) {
        var name = baseName;
        var suffix = 2;
        while (findEffect(layer, name, null)) {
            name = baseName + " " + suffix;
            suffix++;
        }
        return name;
    }

    function uniqueControlName(comp) {
        var name = CONTROL_NAME;
        var suffix = 2;
        var taken = true;
        while (taken) {
            taken = false;
            for (var i = 1; i <= comp.numLayers; i++) {
                if (comp.layer(i).name === name) taken = true;
            }
            if (taken) {
                name = CONTROL_NAME + " " + suffix;
                suffix++;
            }
        }
        return name;
    }

    function removeEffect(effect) {
        try { if (effect) effect.remove(); } catch (error) {}
    }

    function addNamedEffect(layer, matchName, name, journal) {
        var effects = effectsGroup(layer);
        if (!effects || !effects.canAddProperty(matchName)) {
            throw refusal(layer.name + " cannot hold Cascade controls.");
        }
        var effect = effects.addProperty(matchName);
        effect.name = name;
        journal.push(function () { removeEffect(findEffect(layer, name, matchName)); });
        return findEffect(layer, name, matchName);
    }

    function propertyIsAnimated(property) {
        try {
            if (property.numKeys > 0) return true;
            if (property.canSetExpression && String(property.expression || "") !== "") return true;
        } catch (error) {}
        return false;
    }

    function isGeneratedControllerEffect(effect) {
        for (var i = 0; i < CONTROLLER_EFFECTS.length; i++) {
            if (effect.name === CONTROLLER_EFFECTS[i].name) return effectMatches(effect, CONTROLLER_EFFECTS[i].matchName);
        }
        return false;
    }

    function propertyTreeHasUserAnimation(group) {
        var found = false;
        walkProperties(group, [], [], function (property) {
            if (propertyIsAnimated(property)) found = true;
        });
        return found;
    }

    // Controls stops being disposable once the user adds content to it.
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
        var effects = effectsGroup(controller);
        var seenNames = {};
        if (effects) {
            for (var i = 1; i <= effects.numProperties; i++) {
                var effect = effects.property(i);
                if (!isGeneratedControllerEffect(effect) || seenNames[effect.name]) return true;
                seenNames[effect.name] = true;
                var property = null;
                try { property = effect.property(1); } catch (propertyError) {}
                if (property && propertyIsAnimated(property)) return true;
            }
        }
        return propertyTreeHasUserAnimation(transformGroup(controller));
    }

    function setPropertyValue(property, value, journal) {
        var before = property.value;
        property.setValue(value);
        journal.push(function () { try { property.setValue(before); } catch (error) {} });
    }

    function createController(comp, instanceId, journal) {
        var controller = comp.layers.addShape();
        journal.push(function () { try { controller.remove(); } catch (error) {} });
        controller.name = uniqueControlName(comp);
        controller.guideLayer = true;
        controller.label = 14;
        controller.comment = buildRigLine({ id: instanceId, role: "controller" });
        return controller;
    }

    function ensureControllerEffects(controller, journal) {
        for (var i = 0; i < CONTROLLER_EFFECTS.length; i++) {
            var definition = CONTROLLER_EFFECTS[i];
            if (findEffect(controller, definition.name, definition.matchName)) continue;
            var effect = addNamedEffect(controller, definition.matchName, definition.name, journal);
            if (definition.name === DELAY_NAME) effect.property(1).setValue(DEFAULT_DELAY_FRAMES);
        }
        for (i = 0; i < CONTROLLER_EFFECTS.length; i++) {
            var ordered = findEffect(controller, CONTROLLER_EFFECTS[i].name, CONTROLLER_EFFECTS[i].matchName);
            if (ordered && ordered.propertyIndex !== i + 1) ordered.moveTo(i + 1);
        }
    }

    function linkTargetsController(effect, controller) {
        var property = effect.property(1);
        if (property.numKeys > 0 || String(property.expression || "") !== "") return false;
        return layerControlIndex(property) === controller.index;
    }

    // ========== VALIDATION ==========

    function layerRefusal(layer) {
        try {
            if ((typeof CameraLayer !== "undefined" && layer instanceof CameraLayer) ||
                    (typeof LightLayer !== "undefined" && layer instanceof LightLayer)) {
                return refusal("Cameras and lights cannot join.", layer.name + " is a camera or light.");
            }
        } catch (typeError) {}
        if (layer.locked) return refusal(layer.name + " is locked.");
        var effects = effectsGroup(layer);
        if (!effects || !effects.canAddProperty("ADBE Layer Control")) {
            return refusal(layer.name + " cannot hold Cascade controls.");
        }
        if (hasOldCascade(layer)) return refusal("Old Cascade found.", layer.name + " belongs to an older Cascade.");
        if (layerRigId(layer)) return refusal("Select one Cascade.", layer.name + " already belongs to Cascade.");
        return null;
    }

    function validateNewLayers(layers) {
        for (var i = 0; i < layers.length; i++) {
            var problem = layerRefusal(layers[i]);
            if (problem) throw problem;
        }
    }

    // The leader is the first-clicked selected layer with a wired property.
    function chooseLeader(layers) {
        var keyedSkips = null;
        for (var i = 0; i < layers.length; i++) {
            var scan = scanLeader(layers[i], "");
            if (scan.sources.length > 0) return { layer: layers[i], scan: scan };
            if (scan.keyed > 0 && !keyedSkips) keyedSkips = scan.skipped;
        }
        if (keyedSkips) throw refusal("No supported properties.", keyedSkips.join("\n"));
        throw refusal("Animate one layer first.", "Key any property on one layer, then select it with the others.");
    }

    function validateRig(comp, instanceId, requireLinks) {
        var controllers = findControllers(comp, instanceId);
        if (controllers.length !== 1) {
            throw refusal("Rig is incomplete.", controllers.length > 1 ?
                "This Cascade has duplicate Controls layers. Use Remove to detach them safely." :
                "Cascade Controls is missing. Use Remove to clean up.");
        }
        var controller = controllers[0];
        for (var e = 0; e < CONTROLLER_EFFECTS.length; e++) {
            var definition = CONTROLLER_EFFECTS[e];
            var count = effectMatchCount(controller, definition.name, null);
            if (count > 1) {
                throw refusal("Rig is incomplete.", "Cascade Controls has duplicate \"" + definition.name +
                    "\" controls. Rename the extra control.");
            }
            if (requireLinks && !findUniqueEffect(controller, definition.name, definition.matchName)) {
                throw refusal("Rig is incomplete.", "Cascade Controls is missing \"" + definition.name + "\".");
            }
        }
        var leader = controllerLeader(comp, controller);
        if (!leader) throw refusal("Rig is incomplete.", "The Leader layer is missing. Choose one on Cascade Controls.");
        var members = findRigMembers(comp, instanceId, false);
        for (var i = 0; i < members.length; i++) {
            var data = parseRigLine(members[i].comment);
            var linkName = data.link || LINK_NAME;
            var linkCount = effectMatchCount(members[i], linkName, null);
            if (linkCount > 1) {
                throw refusal("Rig is incomplete.", members[i].name + " has duplicate Cascade Links.");
            }
            var link = findUniqueEffect(members[i], linkName, "ADBE Layer Control");
            if (linkCount === 1 && (!link || !linkTargetsController(link, controller))) {
                throw refusal("Rig is incomplete.", members[i].name + " has an edited Cascade Link.");
            }
            if (linkCount === 0 && requireLinks) {
                throw refusal("Rig is incomplete.", members[i].name + " is missing its Cascade Link.");
            }
        }
        return { controller: controller, members: members, leader: leader };
    }

    // ========== CREATE AND UPDATE ==========

    // Planning reads the project only. It returns everything apply needs:
    // the wired sources, each layer's targets and step, and the layout pose.
    function planRig(comp, leader, layers, orderId, loopId, preserved, instanceId, scan) {
        if (!scan) scan = scanLeader(leader, instanceId);
        if (scan.sources.length === 0) {
            if (scan.keyed > 0) throw refusal("No supported properties.", scan.skipped.join("\n"));
            throw refusal("Animate one layer first.", leader.name + " has no keyframes.");
        }
        var sources = scan.sources;
        var skipped = copyArray(scan.skipped);
        var steps = assignSteps(comp, layers, orderId, leader, preserved);
        var leaderIndex = layerInList(layers, leader);
        var entries = [];
        var followerTargets = 0;
        for (var i = 0; i < layers.length; i++) {
            var targets;
            if (i === leaderIndex) {
                targets = loopId === "off" ? [] : leaderTargets(sources);
            } else {
                var matched = matchFollower(layers[i], sources, instanceId);
                targets = matched.targets;
                skipped = skipped.concat(matched.skipped);
                followerTargets += targets.length;
            }
            entries.push({ layer: layers[i], step: steps[i], targets: targets });
        }
        if (followerTargets === 0) {
            throw refusal("No supported properties.", "No other layer has a matching property.\n" + skipped.join("\n"));
        }
        var range = sourceRange(leader, sources);
        for (i = 0; i < sources.length; i++) {
            if (sources[i].foreignExpression) {
                skipped.push(leader.name + SEPARATOR + sources[i].label +
                    ": has its own expression, copied without Cascade looping.");
            }
        }
        return {
            leader: leader,
            leaderStep: steps[leaderIndex],
            maxStep: layers.length - 1,
            sources: sources,
            entries: entries,
            skipped: skipped,
            range: range,
            startAtLayout: detectStartAtLayout(comp, leader, sources, entries, range),
            orderId: orderId,
            loopId: loopId
        };
    }

    function targetExpression(plan, entry, target, instanceId, linkName) {
        if (target.leaderSource !== undefined) {
            return buildLeaderExpression({
                instanceId: instanceId,
                key: target.key,
                hold: plan.sources[target.leaderSource].hold,
                linkName: linkName,
                leaderStep: plan.leaderStep,
                maxStep: plan.maxStep,
                loopId: plan.loopId,
                sources: plan.sources
            });
        }
        return buildFollowerExpression({
            instanceId: instanceId,
            key: target.key,
            linkName: linkName,
            step: entry.step,
            leaderStep: plan.leaderStep,
            maxStep: plan.maxStep,
            loopId: plan.loopId,
            sources: plan.sources,
            parts: target.parts
        });
    }

    function setExpressionJournaled(layer, path, expression, journal) {
        var property = propertyAtPath(layer, path);
        var before = String(property.expression || "");
        var enabled = property.expressionEnabled;
        journal.push(function () {
            try {
                var current = propertyAtPath(layer, path);
                current.expression = before;
                if (before !== "") current.expressionEnabled = enabled;
            } catch (error) {}
        });
        property.expression = expression;
        if (expression !== "") property.expressionEnabled = true;
        return property;
    }

    function setCommentJournaled(layer, comment, journal) {
        var before = String(layer.comment || "");
        journal.push(function () { try { layer.comment = before; } catch (error) {} });
        layer.comment = comment;
    }

    function ensureLink(layer, controller, journal) {
        var data = parseRigLine(layer.comment);
        var name = data && data.link ? data.link : "";
        if (name && findEffect(layer, name, "ADBE Layer Control")) return name;
        name = uniqueEffectName(layer, LINK_NAME);
        var effect = addNamedEffect(layer, "ADBE Layer Control", name, journal);
        effect.property(1).setValue(controller.index);
        return name;
    }

    // Applies a plan. Every change is journaled first, so a failure anywhere
    // restores the project exactly.
    function applyPlanCore(comp, plan, instanceId, existingController, undoName, preserveSelection) {
        var journal = [];
        var controller = existingController;
        var skipped = copyArray(plan.skipped);
        var previousSelection = preserveSelection && comp && comp.selectedLayers ?
            copyArray(comp.selectedLayers) : [];
        var lockStates = [];
        try {
            if (controller && controller.locked) {
                lockStates.push(controller);
                controller.locked = false;
            }
            if (!controller) controller = createController(comp, instanceId, journal);
            ensureControllerEffects(controller, journal);
            setPropertyValue(findEffect(controller, LEADER_NAME, "ADBE Layer Control").property(1),
                plan.leader.index, journal);
            var layout = findEffect(controller, LAYOUT_NAME, "ADBE Checkbox Control").property(1);
            if (!propertyIsAnimated(layout)) setPropertyValue(layout, plan.startAtLayout ? 1 : 0, journal);
            var linkNames = [];
            var e;
            for (e = 0; e < plan.entries.length; e++) {
                linkNames.push(ensureLink(plan.entries[e].layer, controller, journal));
            }
            for (e = 0; e < plan.entries.length; e++) {
                var entry = plan.entries[e];
                var wanted = {};
                for (var t = 0; t < entry.targets.length; t++) wanted[pathText(entry.targets[t].path)] = true;
                var stale = [];
                walkOwnedExpressions(entry.layer, instanceId, function (property, path) {
                    if (!wanted[pathText(path)]) stale.push(path);
                });
                for (var s = 0; s < stale.length; s++) setExpressionJournaled(entry.layer, stale[s], "", journal);
                for (t = 0; t < entry.targets.length; t++) {
                    var target = entry.targets[t];
                    var expression = targetExpression(plan, entry, target, instanceId, linkNames[e]);
                    var property = setExpressionJournaled(entry.layer, target.path, expression, journal);
                    var problem = "";
                    try { problem = String(property.expressionError || ""); } catch (errorReadError) {}
                    if (problem !== "") {
                        journal.pop()();
                        skipped.push(entry.layer.name + SEPARATOR + property.name + ": " + problem);
                    }
                }
                setCommentJournaled(entry.layer, rigComment(entry.layer.comment, {
                    id: instanceId,
                    role: "member",
                    step: entry.step,
                    link: linkNames[e]
                }), journal);
            }
            setCommentJournaled(controller, rigComment(controller.comment, {
                id: instanceId,
                role: "controller",
                order: plan.orderId,
                loop: plan.loopId,
                wired: plan.sources.length
            }), journal);
            // The self-test forces a failure here to prove full rollback.
            if (typeof $ !== "undefined" && $.global && $.global.__CASCADE_TEST_FAIL__ === undoName) {
                throw new Error("Forced test failure.");
            }
            if (!preserveSelection) selectLayers(comp, [controller]);
        } catch (error) {
            for (var j = journal.length - 1; j >= 0; j--) {
                try { journal[j](); } catch (rollbackError) {}
            }
            if (!existingController) controller = null;
            throw error;
        } finally {
            for (var l = 0; l < lockStates.length; l++) {
                try { lockStates[l].locked = true; } catch (lockError) {}
            }
            if (preserveSelection) selectLayers(comp, previousSelection);
        }
        return { controller: controller, skipped: skipped };
    }

    function applyPlan(comp, plan, instanceId, existingController, undoName) {
        return withUndoGroup(undoName, function () {
            return applyPlanCore(comp, plan, instanceId, existingController, undoName, false);
        });
    }

    function selectLayers(comp, layers) {
        try {
            for (var i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
            for (i = 0; i < layers.length; i++) layers[i].selected = true;
        } catch (error) {}
    }

    function createRigWithMode(comp, layers, orderId, loopId, useUndoGroup, preserveSelection) {
        validateDefId(ORDER_DEFS, orderId, "order");
        validateDefId(LOOP_DEFS, loopId, "loop");
        if (!layers || layers.length < 2) throw refusal("Select 2+ layers.");
        layers = copyArray(layers);
        validateNewLayers(layers);
        var chosen = chooseLeader(layers);
        var instanceId = newInstanceId(comp);
        var plan = planRig(comp, chosen.layer, layers, orderId, loopId, null, instanceId, chosen.scan);
        var applied = useUndoGroup ?
            applyPlan(comp, plan, instanceId, null, "Create Cascade") :
            applyPlanCore(comp, plan, instanceId, null, "Create Cascade", preserveSelection);
        return {
            instanceId: instanceId,
            controller: applied.controller,
            leader: plan.leader,
            layers: layers,
            count: layers.length,
            wired: plan.sources.length,
            skipped: applied.skipped,
            startAtLayout: plan.startAtLayout
        };
    }

    function createRigCore(comp, layers, orderId, loopId) {
        return createRigWithMode(comp, layers, orderId, loopId, false, true);
    }

    function createRig(comp, layers, orderId, loopId) {
        return createRigWithMode(comp, layers, orderId, loopId, true, false);
    }

    // Update rescans the leader, rewires, applies From and Loop, re-detects
    // the layout pose, and adds the extra layers.
    function updateRig(comp, instanceId, orderId, loopId, extraLayers) {
        validateDefId(ORDER_DEFS, orderId, "order");
        validateDefId(LOOP_DEFS, loopId, "loop");
        var rig = validateRig(comp, instanceId, false);
        var members = copyArray(rig.members);
        var extras = extraLayers ? copyArray(extraLayers) : [];
        if (layerInList(members, rig.leader) === -1 && layerInList(extras, rig.leader) === -1) {
            extras.push(rig.leader);
        }
        for (var i = 0; i < members.length; i++) {
            if (members[i].locked) throw refusal(members[i].name + " is locked.");
        }
        validateNewLayers(extras);
        var layers = members.concat(extras);
        if (layers.length < 2) throw refusal("Rig is incomplete.", "This Cascade has fewer than 2 layers.");
        var controllerData = parseRigLine(rig.controller.comment) || {};
        var preserved = null;
        if (orderId === "random" && controllerData.order === "random") {
            preserved = {};
            for (i = 0; i < members.length; i++) {
                var data = parseRigLine(members[i].comment);
                if (data && data.step !== undefined) preserved[String(members[i].index)] = Number(data.step);
            }
        }
        var plan = planRig(comp, rig.leader, layers, orderId, loopId, preserved, instanceId, null);
        var applied = applyPlan(comp, plan, instanceId, rig.controller, "Update Cascade");
        return {
            controller: applied.controller,
            leader: plan.leader,
            count: layers.length,
            wired: plan.sources.length,
            skipped: applied.skipped,
            startAtLayout: plan.startAtLayout
        };
    }

    // ========== REMOVE ==========

    function removeOwnedLink(layer, name, controller) {
        if (!name) return 0;
        var matchCount = effectMatchCount(layer, name, null);
        if (matchCount === 0) return 0;
        if (matchCount !== 1 || !controller) return 1;
        var effect = findUniqueEffect(layer, name, "ADBE Layer Control");
        if (!effect || !linkTargetsController(effect, controller)) return 1;
        try {
            effect.remove();
            return 0;
        } catch (removeError) {}
        return 1;
    }

    function clearOwnedExpressions(layer, instanceId) {
        var paths = [];
        var linkName = "";
        walkOwnedExpressions(layer, instanceId, function (property, path, expression) {
            paths.push(path);
            if (!linkName) linkName = linkNameFromExpression(expression);
        });
        for (var i = 0; i < paths.length; i++) propertyAtPath(layer, paths[i]).expression = "";
        return { count: paths.length, linkName: linkName };
    }

    // Remove clears only this instance's expressions, links, and metadata,
    // and keeps Controls when the user has added content to it.
    function removeRig(comp, instanceId) {
        var controllers = findControllers(comp, instanceId);
        var controller = controllers.length === 1 ? controllers[0] : null;
        var members = findRigMembers(comp, instanceId, true);
        var removed = 0;
        var linksKept = 0;
        for (var i = 0; i < members.length; i++) {
            var wasLocked = members[i].locked;
            try {
                if (wasLocked) members[i].locked = false;
                var data = parseRigLine(members[i].comment);
                var cleared = clearOwnedExpressions(members[i], instanceId);
                removed += cleared.count;
                linksKept += removeOwnedLink(members[i], data && data.id === instanceId && data.link ?
                    data.link : cleared.linkName, controller);
                if (data && data.id === instanceId) members[i].comment = stripRigLine(members[i].comment);
            } finally {
                try { if (wasLocked) members[i].locked = true; } catch (lockError) {}
            }
        }
        var controlsKept = 0;
        for (var c = 0; c < controllers.length; c++) {
            var current = controllers[c];
            var controllerLocked = current.locked;
            var kept = false;
            try {
                if (controllerLocked) current.locked = false;
                if (controllers.length > 1 || controllerHasUserContent(current)) {
                    current.comment = stripRigLine(current.comment);
                    kept = true;
                } else {
                    current.remove();
                }
            } catch (controllerError) {
                try { current.comment = stripRigLine(current.comment); } catch (detachError) {}
                kept = true;
            } finally {
                if (kept) {
                    controlsKept++;
                    try { current.locked = controllerLocked; } catch (lockError) {}
                }
            }
        }
        if (members.length > 0) selectLayers(comp, members);
        return {
            layers: members.length,
            expressions: removed,
            members: members,
            controlsKept: controlsKept,
            linksKept: linksKept
        };
    }

    // ========== BAKE ==========

    function valueDistance(first, second) {
        if (first instanceof Array) {
            if (!(second instanceof Array)) return 1000000000;
            var sum = 0;
            var count = Math.min(first.length, second.length);
            for (var i = 0; i < count; i++) {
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

    function reducedSampleIndexes(times, values, tolerance) {
        if (values.length <= 1) return [0];
        var isStatic = true;
        for (var i = 1; i < values.length; i++) {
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
                var expected = interpolateValue(values[start], values[end], fraction);
                var error = valueDistance(values[sample], expected);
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

    // Hold properties change in steps, so keep one key per change.
    function changeSampleIndexes(values) {
        var indexes = [0];
        for (var i = 1; i < values.length; i++) {
            if (valueDistance(values[i], values[i - 1]) > 0.000001) indexes.push(i);
        }
        return indexes;
    }

    function workAreaTimes(comp) {
        var start = comp.workAreaStart;
        var end = start + comp.workAreaDuration;
        var times = [];
        var frame = comp.frameDuration;
        if (!(frame > 0)) frame = 1 / 30;
        var count = Math.max(1, Math.floor((end - start) / frame + 0.0001));
        if (count + 1 > MAX_BAKE_SAMPLES) {
            throw refusal("Work area is too long.", "The work area is too long to bake safely. Shorten it and try again.");
        }
        for (var i = 0; i <= count; i++) times.push(start + i * frame);
        if (times[times.length - 1] < end - 0.0001) times.push(end);
        return times;
    }

    function keyIndexAtTime(property, time) {
        if (property.numKeys < 1) return 0;
        var index = property.nearestKeyIndex(time);
        return Math.abs(property.keyTime(index) - time) <= 0.0001 ? index : 0;
    }

    function removeKeysInRange(property, start, end) {
        for (var i = property.numKeys; i >= 1; i--) {
            var time = property.keyTime(i);
            if (time >= start - 0.0001 && time <= end + 0.0001) property.removeKey(i);
        }
    }

    function snapshotKeys(property, start, end) {
        var keys = [];
        for (var i = 1; i <= property.numKeys; i++) {
            var time = property.keyTime(i);
            if (time < start - 0.0001 || time > end + 0.0001) continue;
            var key = { time: time, value: copyValue(property.keyValue(i)) };
            try {
                key.inType = property.keyInInterpolationType(i);
                key.outType = property.keyOutInterpolationType(i);
                key.inEase = property.keyInTemporalEase(i);
                key.outEase = property.keyOutTemporalEase(i);
                key.temporalContinuous = property.keyTemporalContinuous(i);
                key.temporalAutoBezier = property.keyTemporalAutoBezier(i);
            } catch (temporalError) {}
            if (property.isSpatial) {
                try {
                    key.inTangent = property.keyInSpatialTangent(i);
                    key.outTangent = property.keyOutSpatialTangent(i);
                    key.spatialContinuous = property.keySpatialContinuous(i);
                    key.spatialAutoBezier = property.keySpatialAutoBezier(i);
                    key.roving = property.keyRoving(i);
                } catch (spatialError) {}
            }
            keys.push(key);
        }
        return keys;
    }

    function restoreKeys(property, keys) {
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            property.setValueAtTime(key.time, key.value);
            var index = keyIndexAtTime(property, key.time);
            if (!index) continue;
            try { if (key.inType !== undefined) property.setInterpolationTypeAtKey(index, key.inType, key.outType); } catch (typeError) {}
            try { if (key.inEase) property.setTemporalEaseAtKey(index, key.inEase, key.outEase); } catch (easeError) {}
            try { if (key.temporalContinuous !== undefined) property.setTemporalContinuousAtKey(index, key.temporalContinuous); } catch (continuousError) {}
            try { if (key.temporalAutoBezier !== undefined) property.setTemporalAutoBezierAtKey(index, key.temporalAutoBezier); } catch (autoError) {}
            if (key.inTangent) {
                try { property.setSpatialContinuousAtKey(index, key.spatialContinuous); } catch (spatialContinuousError) {}
                try { property.setSpatialAutoBezierAtKey(index, key.spatialAutoBezier); } catch (spatialAutoError) {}
                try { property.setSpatialTangentsAtKey(index, key.inTangent, key.outTangent); } catch (tangentError) {}
                try { property.setRovingAtKey(index, key.roving); } catch (rovingError) {}
            }
        }
    }

    function bakeTolerance(property) {
        try {
            if (property.propertyValueType === PropertyValueType.COLOR) return 0.001;
        } catch (error) {}
        return 0.01;
    }

    function bakeCandidate(layer, property, path, expression, times) {
        var start = times[0];
        var end = times[times.length - 1];
        var values = [];
        for (var i = 0; i < times.length; i++) values.push(copyValue(property.valueAtTime(times[i], false)));
        return {
            layer: layer,
            path: path,
            property: property,
            times: times,
            values: values,
            hold: expressionIsHold(expression) || isDropdown(property),
            tolerance: bakeTolerance(property),
            expression: expression,
            expressionEnabled: property.expressionEnabled,
            originalValue: copyValue(property.valueAtTime(start, true)),
            keys: snapshotKeys(property, start, end)
        };
    }

    // Samples every owned property before anything changes, because
    // followers read the leader.
    function bakePlansForRig(comp, instanceId, times) {
        // validateRig checks the rig; the sampled layers are the deep set that
        // bakeRig and removeRig clear, including layers with an edited comment.
        validateRig(comp, instanceId, true);
        var members = findRigMembers(comp, instanceId, true);
        var plans = [];
        for (var i = 0; i < members.length; i++) {
            var layer = members[i];
            walkOwnedExpressions(layer, instanceId, function (property, path, expression) {
                plans.push(bakeCandidate(layer, property, path, expression, times));
            });
        }
        if (plans.length === 0) throw refusal("Rig is incomplete.", "No live Cascade properties were found.");
        return plans;
    }

    function configureBakedKeys(property, times, values, hold) {
        for (var i = 0; i < times.length; i++) {
            var index = keyIndexAtTime(property, times[i]);
            if (!index) continue;
            var type = hold ? KeyframeInterpolationType.HOLD : KeyframeInterpolationType.LINEAR;
            property.setInterpolationTypeAtKey(index, type, type);
            if (!hold && property.isSpatial && values[i] instanceof Array) {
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

    function writeBakeCandidate(plan, dense) {
        var property = plan.property;
        var times = plan.times;
        property.expression = "";
        removeKeysInRange(property, times[0], times[times.length - 1]);
        var indexes;
        if (dense) {
            indexes = [];
            for (var d = 0; d < times.length; d++) indexes.push(d);
        } else {
            indexes = plan.hold ? changeSampleIndexes(plan.values) :
                reducedSampleIndexes(times, plan.values, plan.tolerance);
        }
        if (indexes.length === 1 && property.numKeys === 0) {
            property.setValue(plan.values[0]);
            return 0;
        }
        if (indexes.length === 1 && !plan.hold) indexes = [0, times.length - 1];
        var sampleTimes = [];
        var sampleValues = [];
        for (var i = 0; i < indexes.length; i++) {
            sampleTimes.push(times[indexes[i]]);
            sampleValues.push(plan.values[indexes[i]]);
        }
        property.setValuesAtTimes(sampleTimes, sampleValues);
        configureBakedKeys(property, sampleTimes, sampleValues, plan.hold);
        return sampleTimes.length;
    }

    function bakedValuesMatch(plan) {
        for (var i = 0; i < plan.times.length; i++) {
            if (valueDistance(plan.property.valueAtTime(plan.times[i], false), plan.values[i]) >
                    plan.tolerance + 0.05) return false;
        }
        return true;
    }

    function restoreBakeCandidate(plan) {
        var property = plan.property;
        removeKeysInRange(property, plan.times[0], plan.times[plan.times.length - 1]);
        restoreKeys(property, plan.keys);
        if (property.numKeys === 0) {
            try { property.setValue(plan.originalValue); } catch (valueError) {}
        }
        property.expression = plan.expression;
        property.expressionEnabled = plan.expressionEnabled;
    }

    function bakePlans(plans) {
        var applied = [];
        var keys = 0;
        try {
            for (var i = 0; i < plans.length; i++) {
                applied.push(plans[i]);
                var written = writeBakeCandidate(plans[i], false);
                if (!bakedValuesMatch(plans[i])) {
                    written = writeBakeCandidate(plans[i], true);
                    if (!bakedValuesMatch(plans[i])) {
                        throw new Error(plans[i].layer.name + SEPARATOR + plans[i].property.name +
                            ": After Effects could not reproduce the motion safely.");
                    }
                }
                keys += written;
            }
        } catch (error) {
            for (var r = applied.length - 1; r >= 0; r--) {
                try { restoreBakeCandidate(applied[r]); } catch (restoreError) {}
            }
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

    function bakeRig(comp, instanceId) {
        var times = workAreaTimes(comp);
        var plans = bakePlansForRig(comp, instanceId, times);
        var members = findRigMembers(comp, instanceId, true);
        var result = { layers: members.length, keys: 0, cleanup: null };
        withUndoGroup("Bake Cascade", function () {
            withLayersUnlocked(members, function () {
                result.keys = bakePlans(plans);
                result.cleanup = removeRig(comp, instanceId);
            });
        });
        return result;
    }

    // ========== SCRIPTUI ==========

    function buildPanel(win) {
        win.orientation = "column";
        win.alignChildren = ["fill", "top"];
        win.margins = 8;
        win.spacing = 6;

        function addChoiceRow(label, defs, selectedIndex, tip) {
            var row = win.add("group");
            row.orientation = "row";
            row.alignment = ["fill", "top"];
            row.alignChildren = ["left", "center"];
            row.spacing = 8;
            var text = row.add("statictext", undefined, label);
            text.preferredSize.width = 34;
            var labels = [];
            for (var i = 0; i < defs.length; i++) labels.push(defs[i].label);
            var dropdown = row.add("dropdownlist", undefined, labels);
            dropdown.alignment = ["fill", "center"];
            dropdown.minimumSize.width = 90;
            dropdown.selection = selectedIndex;
            dropdown.helpTip = tip;
            return dropdown;
        }

        var orderDropdown = addChoiceRow("From", ORDER_DEFS, defIndex(ORDER_DEFS, "center"),
            "Where the motion starts. Leader spreads outward from the leader layer.");
        var loopDropdown = addChoiceRow("Loop", LOOP_DEFS, defIndex(LOOP_DEFS, "off"),
            "Off plays once. Wave repeats each layer. Seq repeats the whole sequence.");

        var actionButton = win.add("button", undefined, "Create");
        actionButton.alignment = ["fill", "top"];

        var finishRow = win.add("group");
        finishRow.orientation = "row";
        finishRow.alignChildren = ["fill", "center"];
        finishRow.alignment = ["fill", "top"];
        finishRow.spacing = 6;
        var bakeButton = finishRow.add("button", undefined, "Bake");
        var removeButton = finishRow.add("button", undefined, "Remove");
        bakeButton.alignment = ["fill", "center"];
        removeButton.alignment = ["fill", "center"];

        var divider = win.add("panel");
        divider.alignment = ["fill", "top"];
        divider.preferredSize.height = 2;

        var statusGroup = win.add("group");
        statusGroup.orientation = "column";
        statusGroup.alignment = ["fill", "top"];
        statusGroup.alignChildren = ["fill", "top"];
        statusGroup.spacing = 2;
        var statusLeader = statusGroup.add("statictext", undefined, "Select 2+ layers.");
        var statusCounts = statusGroup.add("statictext", undefined, "");
        statusLeader.preferredSize.height = 16;
        statusCounts.preferredSize.height = 16;

        var lastContextSignature = "";
        var labelAtMousedown = null;

        function setStatus(first, second, detail) {
            statusLeader.text = first;
            statusCounts.text = second || "";
            var tip = detail || (second ? first + "\n" + second : first);
            statusLeader.helpTip = tip;
            statusCounts.helpTip = tip;
        }

        function currentComp() {
            var item = app.project ? app.project.activeItem : null;
            return item && item instanceof CompItem ? item : null;
        }

        function selectedId(dropdown, defs) {
            return defs[dropdown.selection ? dropdown.selection.index : 0].id;
        }

        function actionLabel(context) {
            return context.mode === "rig" ? "Update" : "Create";
        }

        function skippedText(skipped) {
            return skipped.length > 0 ? " " + skipped.length + " skipped." : "";
        }

        function leaderLine(layer) {
            return "Leader: " + layer.name;
        }

        function applyRigStateToUI(comp, instanceId) {
            var controller = findController(comp, instanceId);
            var data = controller ? parseRigLine(controller.comment) : null;
            if (!data) return;
            if (defIndex(ORDER_DEFS, data.order) !== -1) orderDropdown.selection = defIndex(ORDER_DEFS, data.order);
            if (defIndex(LOOP_DEFS, data.loop) !== -1) loopDropdown.selection = defIndex(LOOP_DEFS, data.loop);
        }

        function refreshStatus(comp, context) {
            if (context.mode === "none") {
                setStatus("Open a comp.", "", "Open a composition and select 2 or more layers.");
            } else if (context.mode === "old") {
                setStatus("Old Cascade found.", "", "Older Cascade rigs are left unchanged. Use the earlier script to edit them.");
            } else if (context.mode === "mixed") {
                setStatus("Select one Cascade.", "", "Select unrigged layers or one Cascade rig, not a mixture.");
            } else if (context.mode === "rig") {
                try {
                    var rig = validateRig(comp, context.instanceId, true);
                    var data = parseRigLine(rig.controller.comment) || {};
                    var counts = propertyCountText(Number(data.wired) || 0) +
                        " \u00B7 " + countText(rig.members.length, "layer");
                    if (context.extras.length > 0) counts += " \u00B7 " + context.extras.length + " to add";
                    setStatus(leaderLine(rig.leader), counts + ".");
                } catch (rigError) {
                    setStatus(rigError.cascadeShort || "Rig is incomplete.", "",
                        errorText(rigError) + "\nUpdate may repair it; Remove is always safe.");
                }
            } else if (context.count < 2) {
                setStatus("Select 2+ layers.", "", "Select the animated leader and the layers that follow it.");
            } else {
                try {
                    validateNewLayers(context.layers);
                    var chosen = chooseLeader(context.layers);
                    setStatus(leaderLine(chosen.layer),
                        propertyCountText(chosen.scan.sources.length) +
                        " \u00B7 " + countText(context.count, "layer") + " ready.");
                } catch (newError) {
                    setStatus(newError.cascadeShort || "Cascade was not changed.", "", errorText(newError));
                }
            }
        }

        // Refresh never disables a button: a click on a disabled ScriptUI
        // button fires no mousedown, so a stale refresh would swallow the
        // user's first click. Every handler revalidates and reports refusals.
        function refreshUI(force, preserveChoices) {
            var comp = currentComp();
            var context = selectionContext(comp);
            var signature = contextSignature(comp, context);
            if (!force && signature === lastContextSignature) return;
            lastContextSignature = signature;
            if (context.mode === "rig" && !preserveChoices) applyRigStateToUI(comp, context.instanceId);
            actionButton.text = actionLabel(context);
            refreshStatus(comp, context);
            try { win.layout.layout(true); } catch (layoutError) {}
        }

        function reportError(error) {
            if (error && error.cascadeShort) {
                setStatus(error.cascadeShort, "", errorText(error));
            } else {
                setStatus("Cascade was not changed.", "", errorText(error));
                alert(errorText(error));
            }
        }

        function finish(first, second, detail) {
            lastContextSignature = "";
            refreshUI(true);
            setStatus(first, second, detail);
        }

        actionButton.onClick = function () {
            try {
                var comp = currentComp();
                if (!comp) throw refusal("Open a comp.");
                var context = selectionContext(comp);
                var clickedLabel = labelAtMousedown;
                labelAtMousedown = null;
                if (clickedLabel && clickedLabel !== actionLabel(context)) {
                    lastContextSignature = "";
                    refreshUI(true);
                    setStatus("Selection changed.", "Click " + actionLabel(context) + " to continue.");
                    return;
                }
                var orderId = selectedId(orderDropdown, ORDER_DEFS);
                var loopId = selectedId(loopDropdown, LOOP_DEFS);
                var result;
                var verb;
                if (context.mode === "rig") {
                    result = updateRig(comp, context.instanceId, orderId, loopId, context.extras);
                    verb = " updated.";
                } else if (context.mode === "new") {
                    result = createRig(comp, context.layers, orderId, loopId);
                    verb = " created.";
                } else if (context.mode === "old") {
                    throw refusal("Old Cascade found.");
                } else {
                    throw refusal("Select one Cascade.");
                }
                finish(leaderLine(result.leader), countText(result.count, "layer") + verb + skippedText(result.skipped),
                    result.skipped.length > 0 ? "Skipped:\n" + result.skipped.join("\n") : "");
            } catch (error) {
                reportError(error);
            }
        };

        removeButton.onClick = function () {
            try {
                var comp = currentComp();
                if (!comp) throw refusal("Open a comp.");
                var context = selectionContext(comp);
                if (context.mode !== "rig") throw refusal(context.mode === "old" ? "Old Cascade found." : "Select one Cascade.");
                var result;
                withUndoGroup("Remove Cascade", function () {
                    result = removeRig(comp, context.instanceId);
                });
                var detail = countText(result.layers, "layer") + " removed.";
                if (result.controlsKept > 0) detail += " Controls was kept because it has your content.";
                if (result.linksKept > 0) detail += " Edited links were left in place.";
                finish(countText(result.layers, "layer") + " removed.", "", detail);
            } catch (error) {
                reportError(error);
            }
        };

        bakeButton.onClick = function () {
            try {
                var comp = currentComp();
                if (!comp) throw refusal("Open a comp.");
                var context = selectionContext(comp);
                if (context.mode !== "rig") throw refusal(context.mode === "old" ? "Old Cascade found." : "Select one Cascade.");
                workAreaTimes(comp);
                validateRig(comp, context.instanceId, true);
                if (!confirm("Bake the work area and remove the live rig?")) {
                    setStatus("Bake cancelled.");
                    return;
                }
                var result = bakeRig(comp, context.instanceId);
                var detail = result.keys + " keyframes written.";
                if (result.cleanup && result.cleanup.controlsKept > 0) detail += " Controls was kept because it has your content.";
                finish(countText(result.layers, "layer") + " baked.", "", detail);
            } catch (error) {
                reportError(error);
            }
        };

        orderDropdown.onChange = loopDropdown.onChange = function () {
            lastContextSignature = "";
            refreshUI(true, true);
        };

        win.addEventListener("mousedown", function () {
            labelAtMousedown = actionButton.text;
            try { refreshUI(false); } catch (refreshError) {}
        }, true);
        win.onResizing = win.onResize = function () { this.layout.resize(); };
        refreshUI(true);

        return {
            orderDropdown: orderDropdown,
            loopDropdown: loopDropdown,
            actionButton: actionButton,
            bakeButton: bakeButton,
            removeButton: removeButton,
            statusLeader: statusLeader,
            statusCounts: statusCounts,
            refresh: function () { refreshUI(true); }
        };
    }

    if (typeof $ !== "undefined" && $.global && $.global.__CASCADE_TEST_MODE__) {
        $.global.__CASCADE_TEST_API__ = {
            createRig: createRig,
            updateRig: updateRig,
            removeRig: removeRig,
            bakeRig: bakeRig,
            bakePlansForRig: bakePlansForRig,
            bakePlans: bakePlans,
            workAreaTimes: workAreaTimes,
            validateRig: validateRig,
            findController: findController,
            findControllers: findControllers,
            findRigMembers: findRigMembers,
            findEffect: findEffect,
            parseRigLine: parseRigLine,
            layerRigId: layerRigId,
            selectionContext: selectionContext,
            scanLeader: scanLeader,
            matchFollower: matchFollower,
            expressionOwnedBy: expressionOwnedBy,
            walkOwnedExpressions: walkOwnedExpressions,
            controllerHasUserContent: controllerHasUserContent,
            layerVisualCenter: layerVisualCenter,
            assignSteps: assignSteps,
            buildPanel: buildPanel
        };
        return;
    }

    if (typeof CASCADE_LIBRARY === "object" && CASCADE_LIBRARY !== null) {
        CASCADE_LIBRARY.version = 9;
        CASCADE_LIBRARY.createRigCore = createRigCore;
        CASCADE_LIBRARY.validateRig = validateRig;
        CASCADE_LIBRARY.findController = findController;
        CASCADE_LIBRARY.findControllers = findControllers;
        CASCADE_LIBRARY.findRigMembers = findRigMembers;
        CASCADE_LIBRARY.parseRigLine = parseRigLine;
        CASCADE_LIBRARY.layerRigId = layerRigId;
        CASCADE_LIBRARY.expressionOwnedBy = expressionOwnedBy;
        return;
    }

    try {
        var win = thisObj instanceof Panel ?
            thisObj : new Window("palette", PANEL_NAME, undefined, { resizeable: true });
        buildPanel(win);
        if (win instanceof Window) {
            win.minimumSize = [180, 200];
            win.layout.layout(true);
            win.layout.resize();
            win.center();
            win.show();
        } else {
            win.layout.layout(true);
            win.layout.resize();
        }
    } catch (error) {
        alert(errorText(error));
    }
})(this);
