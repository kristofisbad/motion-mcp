// Native checks for checkProject (plan 0.10 feature 4); no AI code, no compiled fixtures.
// Covers: an expression broken by a rename (AE reports it only once evaluated), one that
// fails only late in the layer, a healthy and a switched-off one, names in expressions,
// a deleted file, a placeholder, an unused solid and folder, a font that is not
// installed, equal layer names, resuming inside a comp, an unchanged project revision
// and exact cleanup.
(function () {
  var runner = $.global.AE_SELFTEST,
    priorHost = $.global.AEMotionAgent,
    root = new File($.fileName).parent.parent.parent.fullName,
    nonce =
      new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 2147483647).toString(36),
    originalIds = {},
    passed = 0,
    failed = 0,
    lines = [],
    T = "ADBE Transform Group",
    begins = 0,
    png = null,
    // Valid 2x2 RGB PNG (77 bytes).
    pngBytes = [
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0,
      0, 0, 253, 212, 154, 115, 0, 0, 0, 20, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 192, 0,
      194, 12, 255, 255, 255, 103, 0, 0, 30, 239, 4, 252, 163, 200, 180, 247, 0, 0, 0, 0, 73, 69,
      78, 68, 174, 66, 96, 130
    ],
    comp,
    a,
    b,
    late,
    twin,
    text,
    doc,
    image,
    placeholder,
    solid,
    unusedSolid,
    folder,
    facts,
    entry,
    reply,
    revision,
    i;
  function check(ok, label) {
    if (ok) passed += 1;
    else {
      failed += 1;
      lines[lines.length] = label;
    }
  }
  function parse(text) {
    var at = 0;
    function value() {
      var out, key, end, token;
      token = text.charAt(at);
      if (token === "{") {
        out = {};
        at += 1;
        while (text.charAt(at) !== "}") {
          if (text.charAt(at) === ",") at += 1;
          key = value();
          at += 1;
          out[key] = value();
        }
        at += 1;
        return out;
      }
      if (token === "[") {
        out = [];
        at += 1;
        while (text.charAt(at) !== "]") {
          if (text.charAt(at) === ",") at += 1;
          out[out.length] = value();
        }
        at += 1;
        return out;
      }
      if (token === '"') {
        end = at + 1;
        while (text.charAt(end) !== '"') end += text.charAt(end) === "\\" ? 2 : 1;
        out = text.substring(at + 1, end);
        at = end + 1;
        return out;
      }
      end = at;
      while (end < text.length && ",]}".indexOf(text.charAt(end)) < 0) end += 1;
      token = text.substring(at, end);
      at = end;
      if (token === "true") return true;
      if (token === "false") return false;
      if (token === "null") return null;
      return Number(token);
    }
    return value();
  }
  function page(offset, layerOffset) {
    var raw = $.global.AEMotionAgent.execute(
      '{"schemaVersion":1,"requestId":"pc_1","method":"checkProject","params":{"offset":' +
        offset +
        ',"layerOffset":' +
        layerOffset +
        "}}"
    );
    return parse(raw);
  }
  // Every page from the first item on; returns the entries of this harness.
  function readAll() {
    var next = { offset: 0, layerOffset: 0 },
      out = { items: {}, comp: null, fonts: null, pages: 0 },
      result,
      k;
    while (next && out.pages < 200) {
      result = page(next.offset, next.layerOffset);
      if (result.status !== "ok") throw new Error("checkProject: " + result.error.message);
      out.pages += 1;
      if (out.pages === 1) out.fonts = result.data.missingFonts;
      for (k = 0; k < result.data.items.length; k += 1)
        out.items["$" + result.data.items[k].id] = result.data.items[k];
      for (k = 0; k < result.data.comps.length; k += 1)
        if (result.data.comps[k].id === comp.id && !out.comp) out.comp = result.data.comps[k];
      next = result.data.next;
    }
    return out;
  }
  function expressionOf(layer, path) {
    var k;
    for (k = 0; k < facts.comp.expressions.length; k += 1)
      if (
        facts.comp.expressions[k].layerId === layer.id &&
        facts.comp.expressions[k].path.indexOf(path) >= 0
      )
        return facts.comp.expressions[k];
    return null;
  }
  function transform(layer, name) {
    return layer.property(T).property(name);
  }
  app.beginSuppressDialogs();
  try {
    begins = app.project.numItems;
    for (i = 1; i <= begins; i += 1) originalIds["$" + app.project.item(i).id] = true;
    $.evalFile(new File(root + "/dist/ae-panel/jsx/host.jsx"));
    comp = app.project.items.addComp("PC main " + nonce, 400, 400, 1, 4, 25);
    a = comp.layers.addNull();
    a.name = "Lead";
    solid = a.source;
    b = comp.layers.addNull();
    b.name = "Follow";
    transform(b, "ADBE Opacity").expression = 'thisComp.layer("Lead").transform.opacity';
    transform(b, "ADBE Rotate Z").expression = 'thisComp.layer("Twin").transform.rotation';
    late = comp.layers.addNull();
    late.name = "Late";
    transform(late, "ADBE Opacity").expression = "if (time > 3.5) nosuch; else 50";
    transform(late, "ADBE Rotate Z").expression = 'comp("PC gone").duration';
    transform(late, "ADBE Rotate Z").expressionEnabled = false;
    for (i = 0; i < 2; i += 1) {
      twin = comp.layers.addNull();
      twin.name = "Twin";
    }
    a.name = "Renamed";
    text = comp.layers.addText("Hi");
    doc = text.property("ADBE Text Properties").property("ADBE Text Document").value;
    doc.font = "PCNoSuchFont-Bold";
    text.property("ADBE Text Properties").property("ADBE Text Document").setValue(doc);
    png = new File(Folder.temp.fsName + "\\motion-mcp-pc-" + nonce + ".png");
    png.encoding = "BINARY";
    png.open("w");
    for (i = 0; i < pngBytes.length; i += 1) png.write(String.fromCharCode(pngBytes[i]));
    png.close();
    image = app.project.importFile(new ImportOptions(png));
    comp.layers.add(image);
    check(png.remove() && !png.exists, "the test image is deleted from disk");
    placeholder = app.project.importPlaceholder("PC later " + nonce, 100, 100, 25, 2);
    unusedSolid = comp.layers.addSolid([1, 0, 0], "PC unused " + nonce, 50, 50, 1);
    entry = unusedSolid.source;
    unusedSolid.remove();
    unusedSolid = entry;
    folder = app.project.items.addFolder("PC empty " + nonce);

    revision = app.project.revision;
    facts = readAll();
    check(app.project.revision === revision, "the check changes nothing");
    check(facts.comp !== null && facts.comp.layerCount === comp.numLayers, "the comp is reported");
    check(facts.comp.layers.length === comp.numLayers, "every layer name is listed");
    check(facts.comp.expressionCount === 4, "four expressions: " + facts.comp.expressionCount);
    check(facts.comp.cutLayers === 0, "every layer is read fully");
    entry = expressionOf(b, "Opacity");
    check(
      entry && entry.error && entry.error.indexOf("Lead") > 0 && entry.layers[0] === "Lead",
      "a rename broke this expression: " + (entry ? entry.error : "no entry")
    );
    entry = expressionOf(b, "Rotation");
    check(entry && !entry.error && entry.layers[0] === "Twin", "a healthy one has only its name");
    entry = expressionOf(late, "Opacity");
    check(entry && entry.error, "an error late in the layer is found");
    entry = expressionOf(late, "Rotation");
    check(
      entry && entry.off === true && !entry.error && entry.comps[0] === "PC gone",
      "a switched-off expression is marked and still names its comp"
    );
    entry = facts.items["$" + image.id];
    check(
      entry &&
        entry.missing === "missing" &&
        entry.used === 1 &&
        entry.compIds[0] === comp.id &&
        String(entry.file).indexOf("motion-mcp-pc-" + nonce) > 0,
      "a deleted file is missing, with its path and comp: " + (entry ? entry.file : "no entry")
    );
    entry = facts.items["$" + placeholder.id];
    check(
      entry && entry.missing === "placeholder" && entry.used === 0,
      "a placeholder is reported"
    );
    entry = facts.items["$" + unusedSolid.id];
    check(entry && entry.type === "solid" && entry.used === 0, "an unused solid has no uses");
    entry = facts.items["$" + solid.id];
    check(entry && entry.used === 1, "a used solid has one comp");
    entry = facts.items["$" + folder.id];
    check(entry && entry.type === "folder" && entry.used === 0, "an empty folder is reported");
    entry = null;
    for (i = 0; facts.fonts && i < facts.fonts.length; i += 1)
      if (facts.fonts[i].font === "PCNoSuchFont-Bold") entry = facts.fonts[i];
    check(
      entry && entry.layerCount === 1 && entry.layerIds[0] === text.id,
      "a font that is not installed is listed with its layer"
    );

    // Resuming inside the comp reads only the remaining layers.
    for (i = 1; i <= app.project.numItems; i += 1)
      if (app.project.item(i).id === comp.id) reply = page(i - 1, comp.numLayers - 2);
    check(
      reply.status === "ok" &&
        reply.data.comps[0].id === comp.id &&
        reply.data.comps[0].layers.length === 2 &&
        typeof reply.data.missingFonts === "undefined",
      "a page can start inside a comp"
    );
    check(typeof reply.revision === "string", "a page carries the project revision");
  } catch (error) {
    failed += 1;
    lines[lines.length] = "THROW " + error.toString() + " line " + error.line;
  }
  // Only items this harness made: anything that was not in the project before.
  try {
    for (i = app.project.numItems; i >= 1; i -= 1)
      if (app.project.item(i) instanceof CompItem && !originalIds["$" + app.project.item(i).id])
        app.project.item(i).remove();
    for (i = app.project.numItems; i >= 1; i -= 1)
      if (
        i <= app.project.numItems &&
        !originalIds["$" + app.project.item(i).id] &&
        (app.project.item(i) instanceof FootageItem || app.project.item(i).numItems === 0)
      )
        app.project.item(i).remove();
    check(app.project.numItems === begins, "exact cleanup");
    if (png && png.exists) png.remove();
  } catch (cleanupError) {
    failed += 1;
    lines[lines.length] = "Cleanup: " + cleanupError.toString();
  }
  app.endSuppressDialogs(false);
  $.global.AEMotionAgent = priorHost;
  runner.report(failed === 0, passed + " passed, " + failed + " failed; AE " + app.version, lines);
})();
