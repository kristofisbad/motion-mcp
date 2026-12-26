import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EFFECT_CATALOG,
  effectCatalogProblem,
  findCatalogEffect,
  offeredEffects,
  type EffectCatalog
} from "@motion-mcp/contracts/effects";
import {
  BUILT_IN_CATEGORIES,
  EXCLUDED_MATCH_NAMES,
  buildEffectCatalog
} from "../../scripts/lib/effect-catalog.mjs";

test("the tracked catalog is valid, built-in only and captured in AE 26.5", () => {
  assert.equal(effectCatalogProblem(EFFECT_CATALOG), undefined);
  assert.match(EFFECT_CATALOG.aeVersion, /^26\.5/);
  for (const effect of EFFECT_CATALOG.effects) {
    assert.ok(BUILT_IN_CATEGORIES.includes(effect.category), effect.matchName);
    assert.ok(!EXCLUDED_MATCH_NAMES.includes(effect.matchName), effect.matchName);
  }
  assert.ok(EFFECT_CATALOG.effects.some((effect) => effect.params && effect.params.length > 0));
});

const base = (): EffectCatalog => ({
  schemaVersion: 1,
  aeVersion: "26.5x89",
  effects: [
    {
      matchName: "ADBE Glo2",
      displayName: "Glow",
      category: "Stylize",
      params: [
        { matchName: "ADBE Glo2-0002", name: "Glow Threshold", type: "number", keyable: true },
        {
          matchName: "ADBE Glo2-0001",
          name: "Glow Based On",
          type: "dropdown",
          items: ["Alpha Channel", "Color Channels"],
          default: 2,
          keyable: false
        }
      ]
    },
    { matchName: "ADBE Bass/Treble", displayName: "Bass & Treble", category: "Audio", blocked: "x" }
  ]
});
test("catalog validation refuses malformed or ambiguous data", () => {
  assert.equal(effectCatalogProblem(base()), undefined);
  const cases: [string, (catalog: EffectCatalog) => void][] = [
    ["repeats", (c) => c.effects.push({ ...c.effects[0]! })],
    ["exactly one", (c) => (c.effects[1]!.params = [])],
    ["exactly one", (c) => delete c.effects[1]!.blocked],
    ["dropdown items", (c) => delete c.effects[0]!.params![1]!.items],
    ["outside its items", (c) => (c.effects[0]!.params![1]!.default = 3)],
    ["unknown type", (c) => ((c.effects[0]!.params![0] as { type: string }).type = "slider")],
    ["min > max", (c) => Object.assign(c.effects[0]!.params![0]!, { min: 2, max: 1 })],
    ["unknown fields", (c) => Object.assign(c.effects[0]!.params![0]!, { hidden: true })],
    ["repeats parameter", (c) => c.effects[0]!.params!.push({ ...c.effects[0]!.params![0]! })],
    [
      "colour default",
      (c) => Object.assign(c.effects[0]!.params![0]!, { type: "color", default: "#fff" })
    ],
    ["schemaVersion", (c) => ((c as { schemaVersion: number }).schemaVersion = 2)]
  ];
  for (const [message, change] of cases) {
    const catalog = structuredClone(base());
    change(catalog);
    assert.match(effectCatalogProblem(catalog) ?? "", new RegExp(message), message);
  }
});
test("lookup prefers the exact matchName, then a unique display name", () => {
  const catalog = base();
  catalog.effects.push({
    matchName: "CC Glow",
    displayName: "glow",
    category: "Stylize",
    params: []
  });
  assert.equal(
    (findCatalogEffect("ADBE Glo2", catalog) as { effect: { displayName: string } }).effect
      .displayName,
    "Glow"
  );
  assert.deepEqual(findCatalogEffect(" GLOW ", catalog), { ambiguous: ["ADBE Glo2", "CC Glow"] });
  assert.equal(findCatalogEffect("Optical Flares", catalog), undefined);
  assert.deepEqual(
    offeredEffects(new Set(["ADBE Glo2", "ADBE Bass/Treble"]), catalog).map((e) => e.matchName),
    ["ADBE Glo2"]
  );
});

const raw = (params: unknown[]) => [
  { event: "begin", total: 2, aeVersion: "26.5x89" },
  {
    event: "effect",
    index: 1,
    matchName: "Keylight 906",
    displayName: "Keylight (1.2)",
    category: "Keying",
    params
  },
  {
    event: "effect",
    index: 0,
    matchName: "ADBE Bass/Treble",
    displayName: "Bass & Treble",
    category: "Audio",
    blocked: "Cannot be added to a solid layer.\nsecond line"
  },
  { event: "end", captured: 1, blocked: 1 }
];
test("capture conversion derives groups, value kinds, ranges and colours", () => {
  const catalog = buildEffectCatalog(
    raw([
      { matchName: "K-0", name: "", type: "none", keyable: false },
      { matchName: "K-1", name: "About", type: "none", keyable: false },
      { matchName: "K-2", name: "Screen Matte", type: "none", keyable: false },
      { matchName: "K-3", name: "Inner", type: "none", keyable: false },
      {
        matchName: "K-4",
        name: "Clip",
        type: "number",
        keyable: true,
        min: 0,
        max: 100,
        units: "percent",
        defaultValue: 50,
        probe: [0.5, 2.5]
      },
      { matchName: "K-5", name: "", type: "none", keyable: false },
      {
        matchName: "K-6",
        name: "Invert",
        type: "number",
        keyable: true,
        min: 0,
        max: 1,
        defaultValue: 1,
        probe: [1, null]
      },
      { matchName: "K-7", name: "Screen Matte", type: "none", keyable: false },
      {
        matchName: "K-8",
        name: "View",
        type: "number",
        keyable: false,
        min: 1,
        max: 2,
        items: ["Final", "Matte"],
        defaultValue: 1,
        probe: [null, 2]
      },
      {
        matchName: "K-9",
        name: "Count",
        type: "number",
        keyable: true,
        min: -3.4e38,
        max: 3.4e38,
        defaultValue: 3,
        probe: [1, 3]
      },
      {
        matchName: "K-10",
        name: "Colour",
        type: "color",
        keyable: true,
        min: -3921568,
        max: 3921568,
        defaultValue: [1, 0.5, 0, 1]
      },
      { matchName: "K-11", name: "Map", type: "layer", keyable: false, defaultValue: 0 },
      {
        matchName: "K-13",
        name: "Input Color Space",
        type: "number",
        keyable: false,
        min: 1,
        max: 1,
        items: ["None"],
        defaultValue: 80,
        probe: [null, null]
      },
      { matchName: "K-12", name: "Centre", type: "point2", units: "pixels", keyable: true }
    ])
  );
  assert.equal(effectCatalogProblem(catalog), undefined);
  assert.deepEqual(catalog.effects[0], {
    matchName: "ADBE Bass/Treble",
    displayName: "Bass & Treble",
    category: "Audio",
    blocked: "Cannot be added to a solid layer."
  });
  assert.deepEqual(catalog.effects[1]!.params, [
    { matchName: "K-1", name: "About", type: "button", keyable: false },
    {
      matchName: "K-4",
      name: "Clip",
      type: "number",
      group: "Screen Matte / Inner",
      units: "percent",
      min: 0,
      max: 100,
      default: 50,
      keyable: true
    },
    {
      matchName: "K-6",
      name: "Invert",
      type: "checkbox",
      group: "Screen Matte",
      default: true,
      keyable: true
    },
    {
      matchName: "K-8",
      name: "View",
      type: "dropdown",
      items: ["Final", "Matte"],
      default: 1,
      keyable: false
    },
    { matchName: "K-9", name: "Count", type: "number", integer: true, default: 3, keyable: true },
    { matchName: "K-10", name: "Colour", type: "color", default: "#FF8000", keyable: true },
    { matchName: "K-11", name: "Map", type: "layer", keyable: false },
    { matchName: "K-13", name: "Input Color Space", type: "custom", keyable: false },
    { matchName: "K-12", name: "Centre", type: "point2", units: "pixels", keyable: true }
  ]);
});
test("capture conversion refuses incomplete or repeated captures", () => {
  assert.throws(() => buildEffectCatalog(raw([]).slice(0, 3)), /incomplete/);
  const lines = raw([]);
  lines.splice(2, 0, { ...lines[1]! });
  assert.throws(() => buildEffectCatalog(lines), /Duplicate/);
});
