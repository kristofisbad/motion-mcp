// The Claude models the panel offers: the one list for the panel UI, the
// agent runner, the API-key backend and `npm run panel:api-key`. Data only, so
// the browser bundle can import it.

// [id, menu name], in menu order.
export const CLAUDE_MODELS = [
  ["claude-haiku-5-5", "Haiku 5.5"],
  ["claude-sonnet-5-6", "Sonnet 5.6"],
  ["claude-opus-5-6", "Opus 5.6"],
  ["claude-fable-5-2", "Fable 5.2"]
];
// No longer in the menus, but a remembered choice or a key file may still name
// one: it keeps working until the user picks another model.
export const EARLIER_CLAUDE_MODELS = [
  ["claude-sonnet-5-5", "Sonnet 5.5"],
  ["claude-opus-5-5", "Opus 5.5"],
  ["claude-fable-5-1", "Fable 5.1"]
];
export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-6";
// Needs usage credits on a Claude subscription: dimmed in the menu.
export const CREDITS_CLAUDE_MODEL = "claude-fable-5-2";

export function knownClaudeModel(id) {
  return [...CLAUDE_MODELS, ...EARLIER_CLAUDE_MODELS].some(([known]) => known === id);
}
