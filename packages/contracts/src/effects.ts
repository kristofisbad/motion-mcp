// Stage 9b effect catalog: built-in AE effects captured in real AE 26.5 by
// scripts/ae/capture-effects.mjs. Every effect matchName the product offers comes
// from this data (§6.12); at runtime only entries AE still lists are offered.
import catalogData from "./effect-catalog.json";

export const EFFECT_PARAM_TYPES = [
  "number",
  "checkbox",
  "dropdown",
  "point2",
  "point3",
  "color",
  "layer",
  "mask",
  "custom",
  "button"
] as const;
export type EffectParamType = (typeof EFFECT_PARAM_TYPES)[number];
// CUSTOM_VALUE and NO_VALUE parameters (Curves, Colorama's output cycle,
// buttons) cannot take plan values.
export const UNSETTABLE_PARAM_TYPES: readonly EffectParamType[] = ["custom", "button"];
export interface EffectParam {
  matchName: string;
  name: string;
  type: EffectParamType;
  /** Effect topic or property group, outermost first, joined by " / ". */
  group?: string;
  units?: "pixels" | "degrees" | "percent";
  min?: number;
  max?: number;
  integer?: true;
  /** Dropdown item names; plan values are 1-based indexes or names. */
  items?: string[];
  /** Default on a new 200×200 solid: number, dropdown index, checkbox or #RRGGBB. */
  default?: number | boolean | string;
  keyable: boolean;
}
export interface CatalogEffect {
  matchName: string;
  displayName: string;
  category: string;
  params?: EffectParam[];
  /** Why the capture could not add or read the effect; blocked effects are never offered. */
  blocked?: string;
}
export interface EffectCatalog {
  schemaVersion: 1;
  aeVersion: string;
  effects: CatalogEffect[];
}

const TEXT = /^[^\u0000-\u001f]{1,256}$/;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function keysWithin(value: Record<string, unknown>, allowed: string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}
function paramProblem(param: unknown, where: string): string | undefined {
  if (!record(param)) return where + " is not an object";
  if (
    !keysWithin(param, [
      "matchName",
      "name",
      "type",
      "group",
      "units",
      "min",
      "max",
      "integer",
      "items",
      "default",
      "keyable"
    ])
  )
    return where + " has unknown fields";
  if (typeof param.matchName !== "string" || !TEXT.test(param.matchName))
    return where + " needs a matchName";
  if (typeof param.name !== "string" || param.name.length > 256) return where + " needs a name";
  if (!EFFECT_PARAM_TYPES.includes(param.type as EffectParamType))
    return where + " has an unknown type";
  if (param.group !== undefined && (typeof param.group !== "string" || !TEXT.test(param.group)))
    return where + " has an invalid group";
  if (
    param.units !== undefined &&
    !["pixels", "degrees", "percent"].includes(param.units as string)
  )
    return where + " has unknown units";
  if (typeof param.keyable !== "boolean") return where + " needs keyable";
  for (const key of ["min", "max"] as const)
    if (param[key] !== undefined && (param.type !== "number" || !Number.isFinite(param[key])))
      return where + " has an invalid " + key;
  if (param.integer !== undefined && (param.integer !== true || param.type !== "number"))
    return where + " has an invalid integer flag";
  const min = param.min as number | undefined,
    max = param.max as number | undefined;
  if (min !== undefined && max !== undefined && min > max) return where + " has min > max";
  if (param.type === "dropdown") {
    const items = param.items;
    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      !items.every((item) => typeof item === "string" && item.length <= 256)
    )
      return where + " needs dropdown items";
    if (
      param.default !== undefined &&
      (!Number.isInteger(param.default) ||
        (param.default as number) < 1 ||
        (param.default as number) > items.length)
    )
      return where + " has a default outside its items";
  } else if (param.items !== undefined) return where + " has items but is not a dropdown";
  if (param.default !== undefined) {
    const value = param.default;
    if (param.type === "number" && !Number.isFinite(value))
      return where + " has a non-numeric default";
    if (param.type === "checkbox" && typeof value !== "boolean")
      return where + " has a non-boolean default";
    if (param.type === "color" && (typeof value !== "string" || !/^#[0-9A-F]{6}$/.test(value)))
      return where + " has an invalid colour default";
    if (!["number", "checkbox", "color", "dropdown"].includes(param.type as string))
      return where + " cannot have a default";
  }
  return undefined;
}
/** Structural check of tracked catalog data; returns the first problem or undefined. */
export function effectCatalogProblem(value: unknown): string | undefined {
  if (!record(value) || !keysWithin(value, ["schemaVersion", "aeVersion", "effects"]))
    return "catalog must be an object with schemaVersion, aeVersion and effects";
  if (value.schemaVersion !== 1) return "catalog schemaVersion must be 1";
  if (typeof value.aeVersion !== "string" || !TEXT.test(value.aeVersion))
    return "catalog needs aeVersion";
  if (!Array.isArray(value.effects) || value.effects.length === 0) return "catalog needs effects";
  const seen = new Set<string>();
  for (const [index, effect] of value.effects.entries()) {
    const where = "effects[" + index + "]";
    if (
      !record(effect) ||
      !keysWithin(effect, ["matchName", "displayName", "category", "params", "blocked"])
    )
      return where + " is not a catalog effect";
    if (typeof effect.matchName !== "string" || !TEXT.test(effect.matchName))
      return where + " needs a matchName";
    if (seen.has(effect.matchName)) return where + " repeats " + effect.matchName;
    seen.add(effect.matchName);
    if (typeof effect.displayName !== "string" || !TEXT.test(effect.displayName))
      return where + " needs a displayName";
    if (typeof effect.category !== "string" || effect.category.length > 256)
      return where + " needs a category";
    if ((effect.params === undefined) === (effect.blocked === undefined))
      return where + " needs exactly one of params and blocked";
    if (effect.blocked !== undefined) {
      if (typeof effect.blocked !== "string" || !TEXT.test(effect.blocked))
        return where + " has an invalid blocked reason";
      continue;
    }
    if (!Array.isArray(effect.params)) return where + " params must be an array";
    const params = new Set<string>();
    for (const [i, param] of effect.params.entries()) {
      const problem = paramProblem(param, where + ".params[" + i + "]");
      if (problem) return problem;
      const name = (param as EffectParam).matchName;
      if (params.has(name)) return where + " repeats parameter " + name;
      params.add(name);
    }
  }
  return undefined;
}

const problem = effectCatalogProblem(catalogData);
if (problem) throw new Error("Invalid effect catalog: " + problem);
export const EFFECT_CATALOG = catalogData as EffectCatalog;

const byMatchName = new Map(EFFECT_CATALOG.effects.map((effect) => [effect.matchName, effect]));
/** Exact matchName first, then a unique case-insensitive display name. */
export function findCatalogEffect(
  name: string,
  catalog: EffectCatalog = EFFECT_CATALOG
): { effect: CatalogEffect } | { ambiguous: string[] } | undefined {
  const exact =
    catalog === EFFECT_CATALOG
      ? byMatchName.get(name)
      : catalog.effects.find((effect) => effect.matchName === name);
  if (exact) return { effect: exact };
  const wanted = name.trim().toLowerCase();
  const named = catalog.effects.filter((effect) => effect.displayName.toLowerCase() === wanted);
  if (named.length === 1) return { effect: named[0]! };
  if (named.length > 1) return { ambiguous: named.map((effect) => effect.matchName) };
  return undefined;
}
/** Usable catalog effects: captured (not blocked) and still listed by app.effects. */
export function offeredEffects(
  installed: ReadonlySet<string>,
  catalog: EffectCatalog = EFFECT_CATALOG
): CatalogEffect[] {
  return catalog.effects.filter(
    (effect) => effect.blocked === undefined && installed.has(effect.matchName)
  );
}

export const EFFECT_PAGE = 500;
export const LIST_EFFECTS_SCHEMA = {
  type: "object",
  properties: {
    query: {
      type: "string",
      minLength: 1,
      maxLength: 100,
      description: "Case-insensitive substring of the display name, matchName or category."
    },
    category: {
      type: "string",
      minLength: 1,
      maxLength: 100,
      description: "Exact category, e.g. Blur & Sharpen, Stylize, Generate (case-insensitive)."
    },
    limit: { type: "integer", minimum: 1, maximum: EFFECT_PAGE }
  },
  additionalProperties: false
} as const;
export const DESCRIBE_EFFECT_SCHEMA = {
  type: "object",
  properties: {
    effect: {
      type: "string",
      minLength: 1,
      maxLength: 256,
      description: "matchName from ae_list_effects (preferred) or the exact display name."
    }
  },
  required: ["effect"],
  additionalProperties: false
} as const;
