// AutoCarousel v11 2D card expressions and Order (ExtendScript ES3).

function ac2DCardExpressions(shape, instanceId, slot, count, seed, controllerIndex) {
    var index = acSchemaIndex("2D", shape);
    var expressions = {};
    expressions["ADBE Position"] = acCardPrelude("2D", shape, instanceId, slot, count, seed, controllerIndex, "full", ["acmRandom"]) +
        "var acRP = acv(" + index.randPos + ");\n" +
        "var acP = [g.p[0], g.p[1]];\n" +
        "if (acRP !== 0) { var rs = acv(" + index.seed + "); acP = [acP[0] + (acmRandom(rs, cs, 1) * 2 - 1) * acRP, acP[1] + (acmRandom(rs, cs, 2) * 2 - 1) * acRP]; }\n" +
        "var acWorld = ctrl.toWorld(acP);\n" +
        "var acT = thisLayer.hasParent ? thisLayer.parent.fromWorld(acWorld) : acWorld;\n" +
        "return [acT[0], acT[1]];" + AC_EXPRESSION_END;
    // The card's x axis in world space, then in the parent's space (solving
    // the parent's 2x2 basis keeps rotated or non-uniformly scaled parents
    // right). The shape's direction is computed only for Facing Path.
    expressions["ADBE Rotate Z"] = acCardPrelude("2D", shape, instanceId, slot, count, seed, controllerIndex, "slot", ["acmRandom", "acGeometry"]) +
        "var acAlong = Math.round(acv(" + index.autoOrient + ")) === 2;\n" +
        "var acG = acAlong ? acGeometry() : null;\n" +
        "var acA = acAlong ? Math.atan2(acG.t[1], acG.t[0]) : 0;\n" +
        "var acWD = ctrl.toWorldVec([Math.cos(acA), Math.sin(acA), 0]);\n" +
        "var acLX = acWD[0], acLY = acWD[1];\n" +
        "if (thisLayer.hasParent) {\n" +
        "    var acBX = thisLayer.parent.toWorldVec([1, 0, 0]);\n" +
        "    var acBY = thisLayer.parent.toWorldVec([0, 1, 0]);\n" +
        "    var acDet = acBX[0] * acBY[1] - acBX[1] * acBY[0];\n" +
        "    if (Math.abs(acDet) < 0.000001) throw new Error(\"Non-invertible parent basis\");\n" +
        "    acLX = (acWD[0] * acBY[1] - acWD[1] * acBY[0]) / acDet;\n" +
        "    acLY = (acWD[1] * acBX[0] - acWD[0] * acBX[1]) / acDet;\n" +
        "}\n" +
        "var acAdd = 0;\n" +
        "var acOR = acv(" + index.otherRot + ");\n" +
        "if (acOR !== 0) { var acI = " + "acSlot()" + "; acAdd += acI.side * acWeight(acI) * acOR; }\n" +
        "var acRR = acv(" + index.randRot + ");\n" +
        "if (acRR !== 0) acAdd += (acmRandom(acv(" + index.seed + "), cs, 4) * 2 - 1) * acRR;\n" +
        "return value + Math.atan2(acLY, acLX) * 180 / Math.PI + acAdd;" + AC_EXPRESSION_END;
    expressions["ADBE Scale"] = acCardPrelude("2D", shape, instanceId, slot, count, seed, controllerIndex, "slot", ["acmBlend", "acmRandomScale"]) +
        acScaleFactors(index) +
        // toWorldVec scales by the inverse of the layer's Scale, so the
        // controller's size comes from two points.
        "var acA = ctrl.toWorld([1, 0]), acB = ctrl.toWorld([0, 0]);\n" +
        "var acK = acSF * Math.sqrt((acA[0] - acB[0]) * (acA[0] - acB[0]) + (acA[1] - acB[1]) * (acA[1] - acB[1]));\n" +
        "return [value[0] * acK, value[1] * acK];" + AC_EXPRESSION_END;
    expressions["ADBE Opacity"] = acCardPrelude("2D", shape, instanceId, slot, count, seed, controllerIndex, "slot", ["acmBlend", "acmEdgeFade"]) +
        acOpacityBody("2D", shape) + AC_EXPRESSION_END;
    return expressions;
}

// Stacks 2D cards so the card nearest the front card is on top, as a
// snapshot at a time. Create runs it once; Order runs it at the playhead.
function acStackCards(info, time) {
    var distances = acCardDistances(info, time);
    var sortable = [];
    for (var i = 0; i < info.cards.length; i++) sortable.push({layer: info.cards[i], distance: distances[i], slot: i});
    sortable.sort(function (a, b) { return a.distance - b.distance || a.slot - b.slot; });
    for (var j = 1; j < sortable.length; j++) sortable[j].layer.moveAfter(sortable[j - 1].layer);
    return sortable.length;
}

function acOrderCarousel(instanceId) {
    var comp = acActiveComp();
    var info = acResolveInstance(comp, instanceId);
    if (info.mode !== "2D") throw new Error("Order is available only for 2D carousels.");
    var count;
    acUndoBegin("AutoCarousel Order");
    var locked = [];
    try {
        locked = acUnlockLayers(info.cards);
        count = acStackCards(info, comp.time);
    } finally {
        acLockLayers(locked);
        acUndoEnd();
    }
    return {cards: count};
}
