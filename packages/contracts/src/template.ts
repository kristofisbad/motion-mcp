// Template v2 (PLAN 4.1, Stage 3): templates are data (JSON), validated in full
// on load. This module owns the file format, the name scopes of the formula
// language and templateProblem, the static check every bundled, imported or
// injected template must pass before the core expands it.
import { isPlainJson } from "./plan";
import { FormulaError, formulaNames, parseFormula, type FormulaAst } from "./template-formula";

export const TEMPLATE_CATEGORIES = [
  "entrance",
  "exit",
  "emphasis",
  "loop",
  "text",
  "rig",
  "layout"
] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];
export const TEMPLATE_ANCHORS = ["in", "out", "none"] as const;
export type TemplateAnchor = (typeof TEMPLATE_ANCHORS)[number];
export const TEMPLATE_TARGET_TYPES = ["any", "text", "shape"] as const;
export type TemplateTargetType = (typeof TEMPLATE_TARGET_TYPES)[number];
export const TEMPLATE_PARAM_TYPES = [
  "number",
  "frames",
  "boolean",
  "choice",
  "color",
  "text"
] as const;
export type TemplateParamType = (typeof TEMPLATE_PARAM_TYPES)[number];

// Operations a template may hold (PLAN 4.1). place exists only inside
// templates; the core expands it into one setProperty. Never deletes, files,
// imports, project items, owner actions or another template.
export const TEMPLATE_OPERATIONS = [
  "setProperty",
  "setKeyframes",
  "setKeyEase",
  "createText",
  "createShape",
  "createSolid",
  "createNull",
  "createAdjustment",
  "setParent",
  "setOrder",
  "setTiming",
  "setTextKeys",
  "addTextAnimator",
  "addEffect",
  "setEffectParams",
  "setEffectKeys",
  "setExpression",
  "addMask",
  "setMaskKeys",
  "setTrackMatte",
  "setBlendMode",
  "setLayerSwitches",
  "setAutoOrient",
  "place"
] as const;
export type TemplateOperationName = (typeof TEMPLATE_OPERATIONS)[number];

export const TEMPLATE_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/;
const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export const TEMPLATE_LIMITS = {
  characters: 64 * 1024,
  nameChars: 40,
  summaryChars: 60,
  descriptionChars: 300,
  paramDescriptionChars: 200,
  textParamChars: 200,
  params: 16,
  lets: 24,
  steps: 16,
  operations: 100,
  choiceOptions: 16,
  choiceNumbers: 16,
  targetsMax: 100,
  repeatMax: 100
} as const;

// Formula name scopes (PLAN 4.1). Aggregates over all targets are global: they
// hold one value per template use, computed from every target's measured box.
// first, topmost and lowest are global too: one value per template use, read
// from the targets' anchor frames and inspected stack positions.
export const GLOBAL_BUILT_IN_NAMES = [
  "W",
  "H",
  "fps",
  "uid",
  "first",
  "topmost",
  "lowest",
  "gx",
  "gy",
  "gw",
  "gh",
  "maxw",
  "maxh",
  "sumw",
  "sumh"
] as const;
export const REPEAT_BUILT_IN_NAMES = ["i", "n"] as const;
export const TARGET_BUILT_IN_NAMES = [
  "in",
  "out",
  "x",
  "y",
  "z",
  "sx",
  "sy",
  "r",
  "o",
  "w",
  "h",
  "cx",
  "cy",
  "beforew",
  "beforeh"
] as const;
// Names that need a measured box; t joins them through the anchor frame.
export const MEASURED_NAMES = [
  "w",
  "h",
  "cx",
  "cy",
  "gx",
  "gy",
  "gw",
  "gh",
  "maxw",
  "maxh",
  "sumw",
  "sumh",
  "beforew",
  "beforeh"
] as const;
export const BUILT_IN_NAMES = [
  ...GLOBAL_BUILT_IN_NAMES,
  ...REPEAT_BUILT_IN_NAMES,
  ...TARGET_BUILT_IN_NAMES,
  "t"
] as const;

// t is the caller's frame (global) only while the anchor is none; with anchor
// in/out it is derived per target.
export function tNameScope(anchor: TemplateAnchor): "global" | "target" {
  return anchor === "none" ? "global" : "target";
}

export type TemplateLetKind = "global" | "repeat" | "target";

export interface TemplateParam {
  name: string;
  type: TemplateParamType;
  description: string;
  default?: number | boolean | string;
  min?: number;
  max?: number;
  options?: Record<string, Record<string, number>>;
}
export interface TemplateStep {
  repeat?: string;
  when?: string;
  do: Record<string, unknown>[];
}
export interface TemplateFile {
  template: 1;
  id: string;
  version: number;
  name: string;
  category: TemplateCategory;
  summary: string;
  description: string;
  targets: { type: TemplateTargetType; min: number; max: number };
  anchor: TemplateAnchor;
  params: TemplateParam[];
  let: [string, string][];
  steps: TemplateStep[];
  status: "draft" | "approved";
  approvedAt?: string;
  /** Where a personal template came from; shown to the user, never used to expand. */
  origin?: TemplateOrigin;
}
export type TemplateOrigin =
  { kind: "measured"; layers: number; comp: string } | { kind: "imported" };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function own(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}
function exact(value: Record<string, unknown>, fields: string[], optional: string[] = []): boolean {
  return (
    fields.every((key) => own(value, key)) &&
    Object.keys(value).every((key) => fields.includes(key) || optional.includes(key))
  );
}
function isText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}
function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validOrigin(value: unknown): boolean {
  if (!record(value)) return false;
  if (value.kind === "imported") return exact(value, ["kind"]);
  return (
    value.kind === "measured" &&
    exact(value, ["kind", "layers", "comp"]) &&
    Number.isSafeInteger(value.layers) &&
    (value.layers as number) >= 1 &&
    isText(value.comp, 255)
  );
}

interface Scope {
  // Numeric names a formula may use here.
  names: Set<string>;
  // Names {{name}} may substitute as text (params of every type).
  strings: Set<string>;
}

interface LetInfo {
  name: string;
  source: string;
  ast: FormulaAst;
  kind: TemplateLetKind;
}

// Parses and classifies the let list: a let that uses a per-target name (or a
// per-target let) is itself per-target; one using only i/n or repeat lets is a
// repeat let; the rest are global. Later lets may use earlier ones. formulaUsable
// holds the numeric names a let formula may use; taken holds every name a let
// may not reuse (params, choice numbers, earlier lets).
function readLets(
  entries: unknown,
  formulaUsable: Set<string>,
  taken: Set<string>,
  anchor: TemplateAnchor
): { lets: LetInfo[]; problem: string | undefined } {
  if (!Array.isArray(entries) || entries.length > TEMPLATE_LIMITS.lets)
    return { lets: [], problem: "let is an array of at most " + TEMPLATE_LIMITS.lets + " pairs." };
  const lets: LetInfo[] = [];
  const usable = new Set(formulaUsable);
  for (const name of REPEAT_BUILT_IN_NAMES) usable.add(name);
  for (const name of TARGET_BUILT_IN_NAMES) usable.add(name);
  if (tNameScope(anchor) === "target") usable.add("t");
  for (const [index, entry] of entries.entries()) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      typeof entry[0] !== "string" ||
      typeof entry[1] !== "string"
    )
      return { lets, problem: "let entry " + index + " is a [name, formula] pair of strings." };
    const [name, source] = entry as [string, string];
    if (!NAME_PATTERN.test(name))
      return { lets, problem: 'let name "' + name + '" is not an identifier.' };
    if ((BUILT_IN_NAMES as readonly string[]).includes(name))
      return { lets, problem: 'let name "' + name + '" reuses a built-in name.' };
    if (taken.has(name)) return { lets, problem: 'let name "' + name + '" is already used.' };
    let ast: FormulaAst;
    try {
      ast = parseFormula(source);
    } catch (error) {
      return {
        lets,
        problem: error instanceof FormulaError ? error.message : "let formula does not parse."
      };
    }
    const used = formulaNames(ast);
    const unknown = used.find((used2) => !usable.has(used2));
    if (unknown)
      return { lets, problem: 'let "' + name + '" uses unknown name "' + unknown + '".' };
    const targetLet = lets.some((let2) => let2.kind === "target" && used.includes(let2.name));
    const repeatLet = lets.some((let2) => let2.kind === "repeat" && used.includes(let2.name));
    const usesTarget =
      targetLet ||
      used.some(
        (used2) =>
          (TARGET_BUILT_IN_NAMES as readonly string[]).includes(used2) ||
          (used2 === "t" && tNameScope(anchor) === "target")
      );
    const usesRepeat =
      repeatLet ||
      used.some((used2) => (REPEAT_BUILT_IN_NAMES as readonly string[]).includes(used2));
    const kind: TemplateLetKind = usesTarget ? "target" : usesRepeat ? "repeat" : "global";
    lets.push({ name, source, ast, kind });
    usable.add(name);
    taken.add(name);
  }
  return { lets, problem: undefined };
}

// The let kinds of a validated template, for the expander's per-context
// evaluation. Call only after templateProblem passed.
export function classifyLets(template: TemplateFile): TemplateLetKind[] {
  const base = new Set<string>(GLOBAL_BUILT_IN_NAMES);
  if (tNameScope(template.anchor) === "global") base.add("t");
  const taken = new Set<string>(BUILT_IN_NAMES);
  for (const param of template.params) {
    taken.add(param.name);
    if (param.type === "number" || param.type === "frames" || param.type === "boolean")
      base.add(param.name);
    if (param.type === "choice")
      for (const option of Object.values(param.options ?? {})) {
        for (const name of Object.keys(option)) {
          base.add(name);
          taken.add(name);
        }
      }
  }
  return readLets(template.let, base, taken, template.anchor).lets.map((let2) => let2.kind);
}

function scanFormula(
  source: string,
  scope: Scope,
  where: string
): { ast: FormulaAst | undefined; problem: string | undefined } {
  let ast: FormulaAst;
  try {
    ast = parseFormula(source);
  } catch (error) {
    return {
      ast: undefined,
      problem:
        where + ": " + (error instanceof FormulaError ? error.message : "formula does not parse.")
    };
  }
  const unknown = formulaNames(ast).find((name) => !scope.names.has(name));
  if (unknown) return { ast: undefined, problem: where + ' uses unknown name "' + unknown + '".' };
  return { ast, problem: undefined };
}

const SUBSTITUTION = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g;

// Walks one operation's values: "=formula" strings parse and use only the
// scope's names, {{name}} substitutes known names, "target" as a layer value
// needs a targets repeat, and text params never enter expression text.
function scanValue(
  value: unknown,
  field: string | null,
  scope: Scope,
  inTargetsStep: boolean,
  textParams: Set<string>,
  where: string
): string | undefined {
  if (typeof value === "string") {
    if (field === "expression") {
      for (const match of value.matchAll(SUBSTITUTION)) {
        const name = match[1]!;
        if (textParams.has(name))
          return where + ': a text param ("' + name + '") cannot stand inside expression text.';
        if (!scope.names.has(name) && !scope.strings.has(name))
          return where + ' substitutes unknown name "' + name + '".';
      }
      return undefined;
    }
    if (value.startsWith("="))
      return scanFormula(value.slice(1), scope, where + ' formula "' + value.slice(1) + '"')
        .problem;
    if (value === "target" && field === "layer" && !inTargetsStep)
      return where + ': "layer": "target" exists only inside a repeat: "targets" step.';
    for (const match of value.matchAll(SUBSTITUTION)) {
      const name = match[1]!;
      if (!scope.names.has(name) && !scope.strings.has(name))
        return where + ' substitutes unknown name "' + name + '".';
    }
    return undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const problem = scanValue(item, field, scope, inTargetsStep, textParams, where);
      if (problem) return problem;
    }
    return undefined;
  }
  if (record(value)) {
    for (const [key, item] of Object.entries(value)) {
      const problem = scanValue(item, key, scope, inTargetsStep, textParams, where);
      if (problem) return problem;
    }
  }
  return undefined;
}

// The full static check of a template file. Returns the first problem as
// readable text, undefined when the template is valid.
export function templateProblem(value: unknown): string | undefined {
  if (!isPlainJson(value)) return "Template must contain only plain JSON data.";
  if (JSON.stringify(value).length > TEMPLATE_LIMITS.characters)
    return "Template exceeds the " + TEMPLATE_LIMITS.characters + " character limit.";
  if (!record(value)) return "Template must be an object.";
  const required = [
    "template",
    "id",
    "version",
    "name",
    "category",
    "summary",
    "description",
    "targets",
    "anchor",
    "params",
    "let",
    "steps",
    "status"
  ];
  if (!exact(value, required, ["approvedAt", "origin"]))
    return (
      "Template fields are " +
      required.join(", ") +
      " (approvedAt only when approved, origin optional)."
    );
  if (value.template !== 1) return "template is the format version, 1.";
  if (typeof value.id !== "string" || !TEMPLATE_ID_PATTERN.test(value.id))
    return "id matches " + TEMPLATE_ID_PATTERN.source + " and equals the file name.";
  if (!Number.isSafeInteger(value.version) || (value.version as number) < 1)
    return "version is an integer >= 1.";
  if (!isText(value.name, TEMPLATE_LIMITS.nameChars))
    return "name is 1-" + TEMPLATE_LIMITS.nameChars + " characters.";
  if (
    !isText(value.summary, TEMPLATE_LIMITS.summaryChars) ||
    value.summary.includes("\n") ||
    value.summary.includes("\r")
  )
    return "summary is 1-" + TEMPLATE_LIMITS.summaryChars + " characters on one line.";
  if (
    typeof value.category !== "string" ||
    !(TEMPLATE_CATEGORIES as readonly string[]).includes(value.category)
  )
    return "category is " + TEMPLATE_CATEGORIES.join(" | ") + ".";
  if (!isText(value.description, TEMPLATE_LIMITS.descriptionChars))
    return "description is 1-" + TEMPLATE_LIMITS.descriptionChars + " characters.";
  if (!record(value.targets) || !exact(value.targets, ["type", "min", "max"]))
    return "targets is {type, min, max}.";
  if (
    typeof value.targets.type !== "string" ||
    !(TEMPLATE_TARGET_TYPES as readonly string[]).includes(value.targets.type)
  )
    return "targets.type is " + TEMPLATE_TARGET_TYPES.join(" | ") + ".";
  if (
    !Number.isSafeInteger(value.targets.min) ||
    !Number.isSafeInteger(value.targets.max) ||
    (value.targets.min as number) < 0 ||
    (value.targets.max as number) > TEMPLATE_LIMITS.targetsMax ||
    (value.targets.min as number) > (value.targets.max as number)
  )
    return "targets.min/max are integers 0-" + TEMPLATE_LIMITS.targetsMax + ", min <= max.";
  if (
    typeof value.anchor !== "string" ||
    !(TEMPLATE_ANCHORS as readonly string[]).includes(value.anchor)
  )
    return "anchor is " + TEMPLATE_ANCHORS.join(" | ") + ".";
  const anchor = value.anchor as TemplateAnchor;
  if (value.status !== "draft" && value.status !== "approved")
    return "status is draft or approved.";
  if (value.status === "approved") {
    if (typeof value.approvedAt !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value.approvedAt))
      return "an approved template carries approvedAt as an ISO date.";
  } else if (own(value, "approvedAt")) return "approvedAt exists only on an approved template.";
  if (own(value, "origin") && !validOrigin(value.origin))
    return 'origin is {kind: "measured", layers, comp} or {kind: "imported"}.';

  // Params.
  if (!Array.isArray(value.params) || value.params.length > TEMPLATE_LIMITS.params)
    return "params is an array of at most " + TEMPLATE_LIMITS.params + ".";
  const paramNames = new Set<string>();
  const numericNames = new Set<string>(GLOBAL_BUILT_IN_NAMES);
  if (tNameScope(anchor) === "global") numericNames.add("t");
  const stringNames = new Set<string>();
  const textParams = new Set<string>();
  const choiceNumbers = new Set<string>();
  for (const [index, param] of value.params.entries()) {
    const where = "param " + index;
    if (!record(param)) return where + " is an object.";
    if (typeof param.name !== "string" || !NAME_PATTERN.test(param.name))
      return where + " name is an identifier.";
    if ((BUILT_IN_NAMES as readonly string[]).includes(param.name))
      return where + ' name "' + param.name + '" reuses a built-in name.';
    if (paramNames.has(param.name) || choiceNumbers.has(param.name))
      return where + ' name "' + param.name + '" is already used.';
    if (
      typeof param.type !== "string" ||
      !(TEMPLATE_PARAM_TYPES as readonly string[]).includes(param.type)
    )
      return where + " type is " + TEMPLATE_PARAM_TYPES.join(" | ") + ".";
    if (!isText(param.description, TEMPLATE_LIMITS.paramDescriptionChars))
      return where + " description is 1-" + TEMPLATE_LIMITS.paramDescriptionChars + " characters.";
    const type = param.type as TemplateParamType;
    const optional = type === "number" || type === "frames" ? ["min", "max"] : [];
    const required =
      type === "choice"
        ? ["name", "type", "description", "default", "options"]
        : ["name", "type", "description", "default"];
    if (!exact(param, required, optional))
      return (
        where +
        " fields are " +
        [...required, ...optional].join(", ") +
        (type === "choice" ? " (options required)" : "") +
        "."
      );
    if (own(param, "min") && !isNumber(param.min)) return where + " min is a number.";
    if (own(param, "max") && !isNumber(param.max)) return where + " max is a number.";
    if (own(param, "min") && own(param, "max") && (param.min as number) > (param.max as number))
      return where + " min is over max.";
    if (type === "number" || type === "frames") {
      if (!isNumber(param.default)) return where + " default is a number.";
      if (type === "frames") {
        for (const key of ["default", "min", "max"] as const)
          if (own(param, key) && (param[key] as number) < 0)
            return where + " " + key + " is seconds, 0 or more.";
      }
      if (own(param, "min") && (param.default as number) < (param.min as number))
        return where + " default is below its minimum " + param.min + ".";
      if (own(param, "max") && (param.default as number) > (param.max as number))
        return where + " default is above its maximum " + param.max + ".";
      numericNames.add(param.name);
    } else if (type === "boolean") {
      if (typeof param.default !== "boolean") return where + " default is a boolean.";
      numericNames.add(param.name);
    } else if (type === "choice") {
      if (!record(param.options) || Object.keys(param.options).length === 0)
        return where + " options is a nonempty object of option name to named numbers.";
      const entries = Object.entries(param.options);
      if (entries.length > TEMPLATE_LIMITS.choiceOptions)
        return where + " has over " + TEMPLATE_LIMITS.choiceOptions + " options.";
      // Every option gives the same named numbers, which become variables.
      let names: string[] | undefined;
      for (const [option, numbers] of entries) {
        if (!NAME_PATTERN.test(option))
          return where + ' option "' + option + '" is not an identifier.';
        if (!record(numbers))
          return where + ' option "' + option + '" is an object of named numbers.';
        const keys = Object.keys(numbers);
        if (keys.length === 0 || keys.length > TEMPLATE_LIMITS.choiceNumbers)
          return (
            where +
            ' option "' +
            option +
            '" gives 1-' +
            TEMPLATE_LIMITS.choiceNumbers +
            " numbers."
          );
        if (names === undefined) names = [...keys].sort();
        else if ([...keys].sort().join(",") !== names.join(","))
          return where + " options must all give the same named numbers.";
        for (const value of Object.values(numbers))
          if (!isNumber(value)) return where + ' option "' + option + '" gives a finite number.';
      }
      for (const name of names!) {
        if (!NAME_PATTERN.test(name))
          return where + ' number name "' + name + '" is not an identifier.';
        if ((BUILT_IN_NAMES as readonly string[]).includes(name))
          return where + ' number name "' + name + '" reuses a built-in name.';
        if (paramNames.has(name) || choiceNumbers.has(name) || numericNames.has(name))
          return where + ' number name "' + name + '" is already used.';
        choiceNumbers.add(name);
        numericNames.add(name);
      }
      if (typeof param.default !== "string" || !own(param.options, param.default))
        return where + " default is one of its option names.";
      stringNames.add(param.name);
    } else if (type === "color") {
      if (typeof param.default !== "string" || !HEX_COLOR.test(param.default))
        return where + " default is #RRGGBB.";
      stringNames.add(param.name);
    } else {
      if (!isText(param.default, TEMPLATE_LIMITS.textParamChars))
        return where + " default is 1-" + TEMPLATE_LIMITS.textParamChars + " characters.";
      stringNames.add(param.name);
      textParams.add(param.name);
    }
    paramNames.add(param.name);
  }

  // Lets, then the three step scopes.
  const base = new Set(numericNames);
  const taken = new Set<string>([...paramNames, ...choiceNumbers]);
  const read = readLets(value.let, base, taken, anchor);
  if (read.problem) return read.problem;
  const lets = read.lets;
  const once: Scope = { names: new Set(base), strings: new Set(stringNames) };
  for (const let2 of lets) if (let2.kind === "global") once.names.add(let2.name);
  const repeat: Scope = {
    names: new Set(once.names),
    strings: new Set(once.strings)
  };
  for (const name of REPEAT_BUILT_IN_NAMES) repeat.names.add(name);
  for (const let2 of lets) if (let2.kind === "repeat") repeat.names.add(let2.name);
  const targets: Scope = { names: new Set(repeat.names), strings: new Set(repeat.strings) };
  for (const name of TARGET_BUILT_IN_NAMES) targets.names.add(name);
  if (tNameScope(anchor) === "target") targets.names.add("t");
  for (const let2 of lets) if (let2.kind === "target") targets.names.add(let2.name);

  // Steps.
  if (!Array.isArray(value.steps) || value.steps.length > TEMPLATE_LIMITS.steps)
    return "steps is an array of at most " + TEMPLATE_LIMITS.steps + ".";
  let operations = 0;
  for (const [index, step] of value.steps.entries()) {
    const where = "step " + index;
    if (!record(step) || !exact(step, ["do"], ["repeat", "when"]))
      return where + " is {repeat?, when?, do}.";
    if (!Array.isArray(step.do)) return where + " do is an array of operations.";
    operations += step.do.length;
    if (operations > TEMPLATE_LIMITS.operations)
      return "steps hold over " + TEMPLATE_LIMITS.operations + " operations in total.";
    let scope = once;
    let inTargetsStep = false;
    if (own(step, "repeat")) {
      if (typeof step.repeat !== "string") return where + ' repeat is "targets" or a formula.';
      if (step.repeat === "targets") {
        scope = targets;
        inTargetsStep = true;
      } else {
        const checked = scanFormula(step.repeat, once, where + " repeat");
        if (checked.problem) return checked.problem;
        scope = repeat;
      }
    }
    if (own(step, "when")) {
      if (typeof step.when !== "string") return where + " when is a formula.";
      const checked = scanFormula(step.when, scope, where + " when");
      if (checked.problem) return checked.problem;
    }
    for (const [opIndex, op] of step.do.entries()) {
      const opWhere = where + " operation " + opIndex;
      if (!record(op) || typeof op.op !== "string")
        return opWhere + " is an object with an op name.";
      if (!(TEMPLATE_OPERATIONS as readonly string[]).includes(op.op))
        return opWhere + ' op "' + op.op + '" is not available in templates.';
      if (op.op === "setKeyframes" && op.replace === true)
        return opWhere + ": templates never replace existing keys.";
      const problem = scanValue(op, null, scope, inTargetsStep, textParams, opWhere);
      if (problem) return problem;
    }
  }
  return undefined;
}
