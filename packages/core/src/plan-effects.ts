// Stage 9b: resolve effect and parameter names against the captured catalog
// and check plan values by parameter type before the structural plan check.
// Plan-local only; the inspection-dependent checks live in the validator.
import {
  agentError,
  isPlainJson,
  planProblem,
  type AgentError,
  type OwnerAction
} from "@motion-mcp/contracts";
import {
  findCatalogEffect,
  type CatalogEffect,
  type EffectParam
} from "@motion-mcp/contracts/effects";
import { MotionAgentError } from "./errors";

const EFFECT_OPS = [
  "addEffect",
  "setEffectParams",
  "setEffectKeys",
  "removeEffect",
  "setEffectEnabled",
  "setEffectOrder",
  "setExpression",
  "copyEffects"
];
const LISTED_HINT = "Use ae_list_effects and ae_describe_effect for matchNames, types and ranges.";
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function reject(code: AgentError["code"], message: string): never {
  throw new MotionAgentError(agentError(code, message, { hint: LISTED_HINT }));
}
function exactEffect(matchName: string): CatalogEffect | undefined {
  const found = findCatalogEffect(matchName);
  return found && "effect" in found && found.effect.matchName === matchName
    ? found.effect
    : undefined;
}
export function catalogEffect(name: string): CatalogEffect {
  const found = findCatalogEffect(name);
  if (!found)
    reject("UNSUPPORTED", "'" + name + "' is not a built-in effect in the captured catalog.");
  if ("ambiguous" in found)
    reject(
      "INVALID_VALUE",
      "'" + name + "' names several effects; use a matchName: " + found.ambiguous.join(", ") + "."
    );
  if (found.effect.blocked !== undefined)
    reject("UNSUPPORTED", found.effect.matchName + " cannot be added: " + found.effect.blocked);
  return found.effect;
}
/** Exact parameter matchName first, then a unique case-insensitive name. */
export function catalogParam(effect: CatalogEffect, name: string): EffectParam {
  const params = effect.params ?? [];
  const exact = params.find((param) => param.matchName === name);
  if (exact) return exact;
  const wanted = name.trim().toLowerCase();
  const named = params.filter((param) => param.name.toLowerCase() === wanted);
  if (named.length === 1) return named[0]!;
  if (named.length > 1)
    reject(
      "INVALID_VALUE",
      effect.displayName +
        " has several '" +
        name +
        "' parameters; use a matchName: " +
        named.map((param) => param.matchName).join(", ") +
        "."
    );
  return reject("PROPERTY_NOT_FOUND", effect.displayName + " has no parameter '" + name + "'.");
}
function numberIn(value: unknown, param: EffectParam): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    (param.min === undefined || value >= param.min) &&
    (param.max === undefined || value <= param.max) &&
    (param.integer !== true || Number.isInteger(value))
  );
}
/** One plan value in its batch form, checked against the parameter's captured type. */
export function effectParamValue(param: EffectParam, value: unknown): unknown {
  const label = param.name + " (" + param.matchName + ")";
  switch (param.type) {
    case "number":
      if (!numberIn(value, param))
        reject(
          "INVALID_VALUE",
          label +
            " needs a " +
            (param.integer ? "whole " : "") +
            "number" +
            (param.min === undefined && param.max === undefined
              ? ""
              : " from " + (param.min ?? "-inf") + " to " + (param.max ?? "inf")) +
            "."
        );
      return value;
    case "checkbox":
      if (value === true || value === 1) return true;
      if (value === false || value === 0) return false;
      return reject("INVALID_VALUE", label + " is a checkbox: true or false.");
    case "dropdown": {
      const items = param.items!;
      if (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= items.length)
        return value;
      if (typeof value === "string") {
        const wanted = value.trim().toLowerCase();
        const matches = items.flatMap((item, index) =>
          item.toLowerCase() === wanted ? [index + 1] : []
        );
        if (matches.length === 1) return matches[0];
      }
      return reject(
        "INVALID_VALUE",
        label + " needs a 1-based item index or one of: " + items.join(", ") + "."
      );
    }
    case "point2":
    case "point3": {
      const size = param.type === "point2" ? 2 : 3;
      if (
        !Array.isArray(value) ||
        value.length !== size ||
        !value.every((part) => typeof part === "number" && Number.isFinite(part))
      )
        reject("INVALID_VALUE", label + " needs a point of " + size + " numbers in layer pixels.");
      return value;
    }
    case "color":
      if (typeof value !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(value))
        reject("INVALID_VALUE", label + " needs a #RRGGBB color.");
      return value.toUpperCase();
    case "layer":
      if (
        value === null ||
        (record(value) &&
          ((Object.keys(value).length === 1 && Number.isSafeInteger(value.id)) ||
            (Object.keys(value).length === 1 && typeof value.ref === "string") ||
            (Object.keys(value).length === 1 && value.self === true)))
      )
        return value;
      return reject(
        "INVALID_VALUE",
        label + " needs a layer in this comp ({id}, {ref}, or {self: true}) or null."
      );
    default:
      return reject(
        "UNSUPPORTED",
        label + " is a " + param.type + " parameter; plans cannot set it."
      );
  }
}
function resolveParams(effect: CatalogEffect, params: unknown): unknown {
  if (!record(params)) return params;
  const resolved: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(params)) {
    const param = catalogParam(effect, name);
    if (Object.prototype.hasOwnProperty.call(resolved, param.matchName))
      reject("INVALID_VALUE", "One operation sets " + param.matchName + " twice.");
    resolved[param.matchName] = effectParamValue(param, value);
  }
  return resolved;
}
function resolveKeys(effect: CatalogEffect, op: Record<string, unknown>): Record<string, unknown> {
  if (typeof op.param !== "string") return op;
  const param = catalogParam(effect, op.param);
  if (!param.keyable)
    reject("PROPERTY_NOT_ANIMATABLE", param.name + " (" + param.matchName + ") cannot be keyed.");
  const discrete = param.type === "checkbox" || param.type === "dropdown";
  const keys = Array.isArray(op.keys)
    ? op.keys.map((key: unknown) => {
        if (!record(key)) return key;
        if (discrete && key.ease !== "hold")
          reject("INVALID_VALUE", param.name + " is a " + param.type + "; its keys use ease hold.");
        return { ...key, value: effectParamValue(param, key.value) };
      })
    : op.keys;
  return { ...op, param: param.matchName, keys };
}
/**
 * Rewrite effect operations to catalog matchNames and batch-form values, in
 * plan order (effect refs resolve to the effect their addEffect named).
 * Malformed input is returned unchanged for the structural check to refuse.
 */
export function resolvePlanEffects(plan: unknown): unknown {
  if (!isPlainJson(plan) || !record(plan) || !Array.isArray(plan.operations)) return plan;
  if (!plan.operations.some((op) => record(op) && EFFECT_OPS.includes(op.op as string)))
    return plan;
  const refs = new Map<string, CatalogEffect>();
  const operations = plan.operations.map((op: unknown, operationIndex: number) => {
    if (!record(op) || !EFFECT_OPS.includes(op.op as string)) return op;
    try {
      if (op.op === "copyEffects") {
        if (!Array.isArray(op.effects)) return op;
        return {
          ...op,
          effects: op.effects.map((item: unknown) =>
            typeof item === "string" && item.length >= 1 && item.length <= 256
              ? catalogEffect(item).matchName
              : item
          )
        };
      }
      if (op.op === "addEffect") {
        if (typeof op.effect !== "string") return op;
        const effect = catalogEffect(op.effect);
        if (typeof op.effectRef === "string") refs.set(op.effectRef, effect);
        const resolved: Record<string, unknown> = { ...op, effect: effect.matchName };
        if ("params" in op) resolved.params = resolveParams(effect, op.params);
        return resolved;
      }
      if (op.op === "setExpression" && (!("effect" in op) || "vector" in op)) return op;
      if (op.op !== "setEffectParams" && op.op !== "setEffectKeys" && op.op !== "setExpression")
        return op;
      const target = record(op.effect) ? op.effect : {};
      let effect: CatalogEffect | undefined;
      if (typeof target.ref === "string") effect = refs.get(target.ref);
      else if (typeof target.matchName === "string") {
        effect = exactEffect(target.matchName);
        if (!effect || effect.blocked !== undefined)
          reject(
            "UNSUPPORTED",
            "Parameters of " + target.matchName + " are not in the captured catalog."
          );
      }
      if (!effect) return op; // Unknown ref: the structural check refuses it.
      if (op.op === "setExpression") {
        if (typeof op.property !== "string") return op;
        const param = catalogParam(effect, op.property);
        if (param.type === "custom" || param.type === "button" || param.type === "layer")
          reject(
            "UNSUPPORTED",
            param.name +
              " (" +
              param.matchName +
              ") is a " +
              param.type +
              " parameter; it takes no expression."
          );
        return { ...op, property: param.matchName };
      }
      return op.op === "setEffectParams"
        ? { ...op, params: resolveParams(effect, op.params) }
        : resolveKeys(effect, op);
    } catch (error) {
      if (error instanceof MotionAgentError)
        throw new MotionAgentError({ ...error.detail, operationIndex });
      throw error;
    }
  });
  return { ...plan, operations };
}
/**
 * The plan's structural problem after effect and parameter names resolve, so
 * dropdown item names, parameter names and effect names reach the batch check
 * in their batch form (a raw string there read "Invalid params for addEffect").
 */
export function resolvedPlanProblem(
  plan: unknown,
  ownerActions?: readonly OwnerAction[]
): AgentError | undefined {
  let resolved: unknown;
  try {
    resolved = resolvePlanEffects(plan);
  } catch (error) {
    if (!(error instanceof MotionAgentError)) throw error;
    return error.detail;
  }
  return ownerActions === undefined ? planProblem(resolved) : planProblem(resolved, ownerActions);
}
