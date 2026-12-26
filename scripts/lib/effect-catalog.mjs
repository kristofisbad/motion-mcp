// Capture policy and conversion of capture JSON lines into the tracked effect
// catalog (packages/contracts/src/effect-catalog.json).

// Adobe's own Effects menu categories. Plugins that add their own category
// (Boris FX Mocha, Cinema 4D, third-party vendors) are never added in AE.
export const BUILT_IN_CATEGORIES = [
  "3D Channel",
  "Audio",
  "Blur & Sharpen",
  "Channel",
  "Color Correction",
  "Distort",
  "Expression Controls",
  "Generate",
  "Immersive Video",
  "Keying",
  "Matte",
  "Noise & Grain",
  "Obsolete",
  "_Obsolete",
  "Perspective",
  "Simulation",
  "Stylize",
  "Text",
  "Time",
  "Transition",
  "Utility"
];
// Partner plugins filed under an Adobe category.
export const EXCLUDED_MATCH_NAMES = ["ISL MochaShapeImporter"];

// AE reports ±FLT_MAX for unbounded parameters.
const UNBOUNDED = 1e30;
function hex(color) {
  return (
    "#" +
    color
      .slice(0, 3)
      .map((channel) =>
        Math.round(Math.min(1, Math.max(0, channel)) * 255)
          .toString(16)
          .padStart(2, "0")
      )
      .join("")
      .toUpperCase()
  );
}
function bounded(value) {
  return typeof value === "number" && Math.abs(value) < UNBOUNDED;
}

// Topic markers are NO_VALUE parameters: a named one opens a topic, and an
// unnamed one or one repeating an open topic's name (Keylight) closes it. A
// named one without a closing marker is a button; a stray unnamed one is dropped.
function normalizeParams(raw) {
  const closes = new Map(),
    open = [];
  raw.forEach((param, index) => {
    if (param.type !== "none") return;
    const same = open.findLastIndex((opener) => raw[opener].name === param.name);
    if (param.name !== "" && same >= 0) closes.set(open.splice(same, 1)[0], index);
    else if (param.name !== "") open.push(index);
    else if (open.length > 0) closes.set(open.pop(), index);
  });
  const openers = new Map([...closes].map(([opener, closer]) => [closer, opener]));
  const params = [],
    stack = [];
  raw.forEach((param, index) => {
    if (closes.has(index)) {
      stack.push(index);
      return;
    }
    if (openers.has(index)) {
      stack.splice(stack.lastIndexOf(openers.get(index)), 1);
      return;
    }
    if (param.type === "none" && param.name === "") return; // Stray topic end.
    const group = [param.group, ...stack.map((opener) => raw[opener].name)]
      .filter((name) => name)
      .join(" / ");
    const out = { matchName: param.matchName, name: param.name };
    let type = param.type;
    // Popups filled at runtime (OCIO colour spaces) report a placeholder item
    // list and a default outside it; plans cannot address those items.
    if (type === "number" && Array.isArray(param.items) && param.items.length > 0)
      type =
        Number.isInteger(param.defaultValue) &&
        param.defaultValue >= 1 &&
        param.defaultValue <= param.items.length
          ? "dropdown"
          : "custom";
    else if (
      type === "number" &&
      param.min === 0 &&
      param.max === 1 &&
      Array.isArray(param.probe) &&
      (param.probe[0] === 0 || param.probe[0] === 1)
    )
      type = "checkbox";
    else if (type === "none") type = "button";
    out.type = type;
    if (group) out.group = group;
    if (type === "number") {
      if (param.units) out.units = param.units;
      if (bounded(param.min)) out.min = param.min;
      if (bounded(param.max)) out.max = param.max;
      if (
        Array.isArray(param.probe) &&
        param.probe.every((value) => value === null || Number.isInteger(value)) &&
        param.probe.some((value) => value !== null)
      )
        out.integer = true;
      if (typeof param.defaultValue === "number") out.default = param.defaultValue;
    } else if (type === "dropdown") {
      out.items = param.items;
      if (typeof param.defaultValue === "number") out.default = param.defaultValue;
    } else if (type === "checkbox") out.default = param.defaultValue === 1;
    else if (type === "color" && Array.isArray(param.defaultValue))
      out.default = hex(param.defaultValue);
    else if (type === "point2" || type === "point3") {
      if (param.units) out.units = param.units;
    }
    out.keyable = param.keyable === true;
    params.push(out);
  });
  return params;
}

export function buildEffectCatalog(lines) {
  const begin = lines.find((line) => line.event === "begin");
  if (!begin || !lines.some((line) => line.event === "end"))
    throw new Error("The capture is incomplete; rerun it.");
  const captured = new Map();
  for (const line of lines)
    if (line.event === "effect") {
      if (captured.has(line.matchName)) throw new Error("Duplicate capture of " + line.matchName);
      captured.set(line.matchName, line);
    }
  const effects = [...captured.values()]
    .map((line) => {
      const effect = {
        matchName: line.matchName,
        displayName: line.displayName,
        category: line.category
      };
      if (line.blocked) effect.blocked = line.blocked.split("\n")[0].slice(0, 300);
      else effect.params = normalizeParams(line.params);
      return effect;
    })
    .sort(
      (a, b) =>
        a.category.localeCompare(b.category, "en") ||
        a.displayName.localeCompare(b.displayName, "en") ||
        a.matchName.localeCompare(b.matchName, "en")
    );
  return { schemaVersion: 1, aeVersion: begin.aeVersion, effects };
}
/** Unblocked catalog matchNames: the host's add allowlist (effect-names.json). */
export function effectMatchNames(catalog) {
  return catalog.effects.filter((effect) => !effect.blocked).map((effect) => effect.matchName);
}
