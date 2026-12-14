// Per-model thinking levels (Stage 19): pure data + lookup shared by the
// agent (node16) and the panel UI (chrome99). No Node APIs here.
export type ThinkingLevel = "low" | "medium" | "high" | "xhigh" | "max" | "on" | "off";

export const THINKING_LABELS: Record<ThinkingLevel, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
  on: "On",
  off: "Off"
};

export const ALL_THINKING_LEVELS: readonly ThinkingLevel[] = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "on",
  "off"
];

export const ANTHROPIC_THINKING_LEVELS: readonly ThinkingLevel[] = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max"
];

export const OPENAI_THINKING_LEVELS: readonly ThinkingLevel[] = ["low", "medium", "high"];
export const MAGISTRAL_THINKING_LEVELS: readonly ThinkingLevel[] = ["on", "off"];

export type ModelCaps = Record<string, Record<string, "none">>;

const NON_THINKING_FAMILY =
  /^(?:gpt-[34]|chatgpt-4o|mistral|codestral|ministral|pixtral|devstral|open-mistral|open-mixtral|gemini-(?:1\.|2\.0)|deepseek-(?:chat|v2|v3|coder)|llama|meta-llama|command|sonar|grok-[12])/i;

export function isMagistralModel(model: string | null): boolean {
  if (!model) return false;
  const base = model.includes("/") ? model.slice(model.lastIndexOf("/") + 1) : model;
  return /^magistral/i.test(base);
}

/**
 * Returns the thinking levels supported by `provider` + `model`.
 * Unknown models offer low/medium/high once until a 400 rejection records
 * `"none"` in `modelCaps` (`model-caps.json`).
 */
export function thinkingLevelsForModel(
  provider: string | null,
  model: string | null,
  modelCaps?: ModelCaps | null
): readonly ThinkingLevel[] {
  if (provider === null || provider === "subscription" || provider === "anthropic") {
    return ANTHROPIC_THINKING_LEVELS;
  }
  if (!model) return [];
  const base = model.includes("/") ? model.slice(model.lastIndexOf("/") + 1) : model;
  if (/^claude-/i.test(base)) return OPENAI_THINKING_LEVELS;
  if (/^(?:o\d|gpt-5)/i.test(base)) return OPENAI_THINKING_LEVELS;
  if (/^gemini-(?:2\.5|3)/i.test(base)) return OPENAI_THINKING_LEVELS;
  if (/^magistral/i.test(base)) return MAGISTRAL_THINKING_LEVELS;
  if (/^deepseek-(?:reasoner|r1)/i.test(base)) return OPENAI_THINKING_LEVELS;
  if (NON_THINKING_FAMILY.test(base)) return [];
  if (modelCaps?.[provider]?.[model] === "none") return [];
  return OPENAI_THINKING_LEVELS;
}
