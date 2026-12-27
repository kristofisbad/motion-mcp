// Panel chat (Stage 10c): renders the agent runner's events in the approved
// design (ae-motion-contracts panel.md). Model and AE text is set only through textContent;
// markup comes only from the constant icons in ./icons. Images are PNG data
// from ae_render_frame and ae_compare_frames.
import type * as RunnerModule from "../agent/runner";
import type { AgentEvent } from "../agent/runner";
import {
  ALL_THINKING_LEVELS,
  THINKING_LABELS,
  thinkingLevelsForModel,
  type ModelCaps,
  type ThinkingLevel
} from "../agent/thinking";
import { sameServer, validModelId } from "../../../../scripts/lib/api-providers.mjs";
import {
  CLAUDE_MODELS,
  CREDITS_CLAUDE_MODEL,
  EARLIER_CLAUDE_MODELS,
  knownClaudeModel
} from "../../../../scripts/lib/claude-models.mjs";
import { icon, type IconName } from "./icons";

export interface CompEntry {
  id: number;
  name: string;
  width: number;
  height: number;
  frameRate: number;
  durationFrames: number;
  layerCount: number;
  active: boolean;
}
export interface PanelContext {
  comp: {
    id: number;
    name: string;
    currentFrame: number;
    selectedLayers: { id: number; name: string }[];
    selectedCount: number;
  } | null;
  // "javascript-1.0" or "extendscript"; null or absent when AE does not report it.
  expressionEngine?: string | null;
}
export interface ChatHost {
  // Read-only host calls; null while a bridge request is in flight or AE is unavailable.
  listComps(): Promise<CompEntry[] | null>;
  panelContext(compId: number | null): Promise<PanelContext | null>;
  // Opens a file picker; `done` gets the path, and is not called on cancel.
  pickImage(done: (path: string) => void): void;
  pickTemplate(done: (path: string) => void): void;
  // CEP save dialog; null when cancelled or unavailable.
  // pickTemplateTarget's name is the template id; the dialog suggests <id>.json.
  pickTemplateTarget(name: string): string | null;
  // Builds the template's preview comp in AE and opens it in the viewer.
  previewTemplate(id: string): Promise<{ compId: number; plans: number }>;
  // Layer names by ID for the "Changed:" line; null while AE is busy.
  layerNames(compId: number, layerIds: number[]): Promise<Record<number, string> | null>;
  // Opens the comp and selects exactly these layers; false when AE is busy.
  selectLayers(compId: number, layerIds: number[]): Promise<boolean>;
  // Saves a pasted or dropped image to a temp file; its Windows path, or null.
  saveImage(bytes: Uint8Array, extension: "png" | "jpg"): string | null;
}
export interface ChatOptions {
  host: ChatHost;
  storage?: Pick<Storage, "getItem" | "setItem"> | undefined;
  isMcpHttpReady?: (() => boolean) | undefined;
  isBridgeReady?: (() => boolean) | undefined;
  // Opens a URL in the user's own browser (Codex's sign-in page).
  openUrl?: ((url: string) => void) | undefined;
}
export interface Chat {
  // Connection result from the bridge status line ("ok", "error" or "idle").
  connection(kind: string): void;
}

const TOOL_LABELS: Record<string, string> = {
  ae_status: "Checked AE",
  ae_capabilities: "Read capabilities",
  ae_list_comps: "Listed comps",
  ae_list_items: "Listed project items",
  ae_inspect_comp: "Inspected the comp",
  ae_explain_comp: "Read the comp",
  ae_inspect_layers: "Inspected layers",
  ae_list_fonts: "Looked up fonts",
  ae_list_effects: "Looked up effects",
  ae_describe_effect: "Read an effect",
  ae_build_scene: "Built a scene",
  ae_render_frame: "Rendered frames",
  ae_compare_frames: "Compared with the reference",
  ae_motion_graph: "Checked the motion curve",
  ae_analyze_motion: "Measured the motion style",
  ae_undo_last: "Looked up undo",
  ae_read_skill: "Read skill",
  ae_list_templates: "List templates",
  ae_save_template: "Save template",
  ae_export_video: "Export video",
  ae_checkpoint: "Checkpoint",
  ae_check_project: "Checked the project",
  ask_comp_settings: "Asked for comp settings"
};
// Live status while a tool call is written and while it runs.
const RUNNING_LABELS: Record<string, [string, string]> = {
  ae_status: ["Checking AE", "Checking AE"],
  ae_capabilities: ["Reading capabilities", "Reading capabilities"],
  ae_list_comps: ["Listing comps", "Listing comps"],
  ae_list_items: ["Listing project items", "Listing project items"],
  ae_inspect_comp: ["Inspecting the comp", "Inspecting the comp"],
  ae_explain_comp: ["Reading the comp", "Reading the comp"],
  ae_inspect_layers: ["Inspecting layers", "Inspecting layers"],
  ae_list_fonts: ["Looking up fonts", "Looking up fonts"],
  ae_list_effects: ["Looking up effects", "Looking up effects"],
  ae_describe_effect: ["Reading an effect", "Reading an effect"],
  ae_apply_plan: ["Writing the plan", "Applying in After Effects"],
  ae_build_scene: ["Writing the scene", "Building in After Effects"],
  ae_render_frame: ["Choosing frames", "Rendering frames"],
  ae_compare_frames: ["Preparing the comparison", "Comparing with the reference"],
  ae_motion_graph: ["Choosing a curve", "Checking the motion curve"],
  ae_analyze_motion: ["Choosing comps", "Measuring the motion style"],
  ae_undo_last: ["Looking up undo", "Looking up undo"],
  ae_read_skill: ["Reading a skill", "Reading a skill"],
  ae_list_templates: ["Looking at templates", "Looking at templates"],
  ae_save_template: ["Saving the template", "Saving the template"],
  ae_export_video: ["Starting the export", "Exporting the video"],
  ae_checkpoint: ["Preparing a checkpoint", "Copying the project file"],
  ae_check_project: ["Preparing the check", "Checking the project"],
  ask_comp_settings: ["Preparing comp choices", "Preparing comp choices"]
};
// [id, name] of every accepted Claude model; the menu offers CLAUDE_MODELS.
const MODELS: [string, string][] = [...CLAUDE_MODELS, ...EARLIER_CLAUDE_MODELS];
// From this conversation size on, every message costs noticeably more.
const LONG_CHAT_TOKENS = 40000;
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
// [id, name]
const EFFORTS: [ThinkingLevel, string][] = ALL_THINKING_LEVELS.map((id) => [
  id,
  THINKING_LABELS[id]
]);
const FIXED_KEY_MASK = "••••••••••••••••••••";
const MAX_INSTRUCTIONS_CHARS = 4000;
// More models than this get a search field.
const SEARCH_FROM = 8;
const BACKENDS: [string, string][] = [
  ["subscription", "Claude plan"],
  ["chatgpt", "ChatGPT plan"],
  ["api", "API key"]
];
const INSPECT_TOOLS = new Set([
  "ae_status",
  "ae_capabilities",
  "ae_list_comps",
  "ae_list_items",
  "ae_inspect_comp",
  "ae_explain_comp",
  "ae_inspect_layers",
  "ae_list_fonts",
  "ae_list_effects",
  "ae_describe_effect",
  "ae_check_project"
]);
const LONG_LABEL = "New chat (long chat: each message costs more)";
const MODEL_KEY = "ae-motion-agent.model";
// The ChatGPT backend's model is remembered apart from the Claude one.
const CODEX_MODEL_KEY = "ae-motion-agent.codexModel";
const EFFORT_KEY = "ae-motion-agent.effort";
const BACKEND_KEY = "ae-motion-agent.backend";
// The API-key model is remembered per provider (Stage 18).
const API_MODEL_KEY = "ae-motion-agent.apiModel.";

type Attachment = { key: string; label: string; context: string; thumb?: string | undefined };
type Item = HTMLElement;
// One row of the panel's template library, as the runner reports it.
type TemplateEntry = ReturnType<(typeof RunnerModule)["readTemplates"]>[number];

// User-facing reasons for common plan failure codes.
export const ERROR_REASONS: Record<string, string> = {
  STALE_STATE: "AE changed since the last look.",
  FONT_MISSING: "That font is not installed under that name.",
  LAYER_NOT_FOUND: "A layer it named no longer exists.",
  LAYER_LOCKED: "That layer is locked.",
  VALIDATION_FAILED: "The plan had an invalid setting.",
  INVALID_VALUE: "A value in the plan was out of range.",
  COMP_NOT_FOUND: "That composition no longer exists.",
  NO_ACTIVE_COMP: "No composition is open in After Effects.",
  NO_PROJECT: "No project is open in After Effects.",
  AE_BUSY: "After Effects was busy.",
  AE_NOT_CONNECTED: "After Effects is not connected.",
  PROPERTY_NOT_FOUND: "That property was not found on the layer.",
  PROPERTY_NOT_ANIMATABLE: "That property cannot be animated.",
  TIMEOUT: "After Effects took too long to respond.",
  CANCELLED: "Cancelled before it finished.",
  UNSUPPORTED: "After Effects does not support that change."
};

// Specific reasons for messages a model commonly triggers, before the
// generic per-code reason.
const MESSAGE_REASONS: [RegExp, string][] = [
  [/needs a comp-targeted plan/, "The comp has to exist before layers can go in it."],
  [/project revision; comp plans need/, "It used the project's version instead of the comp's."],
  [/schemaVersion must be the number 1/, "The plan's version number was written as text."],
  [/expectRevision must be the revision string/, "The plan guessed AE's version number."]
];
const COMP_SIZES: { label: string; value: string; custom?: boolean }[] = [
  { label: "1920×1080", value: "1920×1080" },
  { label: "1080×1920 vertical", value: "1080×1920" },
  { label: "1080×1080", value: "1080×1080" },
  { label: "3840×2160", value: "3840×2160" },
  { label: "Custom…", value: "custom", custom: true }
];
const COMP_FPS = ["24 fps", "25 fps", "30 fps", "60 fps"];
const COMP_LENGTHS = ["5 s", "10 s", "15 s", "30 s"];

function validCustomDim(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 4 && n <= 30000 ? n : null;
}

function fmtCompNum(n: number): string {
  return String(Math.round(n * 100) / 100);
}

const MAX_REASON_CHARS = 160;
const MAX_TURN_ERROR_CHARS = 300;

// Extract a safe first sentence from an error message; returns "" when empty,
// raw JSON, or containing something that looks like a file path or API key.
function safeFirstSentence(message?: string | null): string {
  if (typeof message !== "string") return "";
  const trimmed = message.trim();
  if (!trimmed || trimmed.startsWith("{") || trimmed.startsWith("[")) return "";
  const firstLine =
    trimmed
      .split(/\r?\n/)
      .find((l) => l.trim().length > 0)
      ?.trim() ?? "";
  if (!firstLine) return "";
  const sentenceMatch = /^(.+?[.!?])(?:\s|$)/.exec(firstLine);
  const first = sentenceMatch ? sentenceMatch[1]! : firstLine;
  const unsafe =
    /\bsk-[A-Za-z0-9_-]+/.test(first) ||
    /\bBearer\s+\S+/i.test(first) ||
    /\b(?:api[_-]?key|token)\s*[:=]\s*\S+/i.test(first) ||
    /[A-Za-z]:[\\/]/.test(first) ||
    /\\\\\S+/.test(first) ||
    /(?:^|\s)\/(?:home|Users|tmp|var|etc|mnt|usr)\//.test(first) ||
    /"[A-Za-z0-9_]+"\s*:/.test(first);
  return unsafe ? "" : first;
}

function maskKeyError(msg: string, typedKey: string): string {
  const out = typedKey ? msg.split(typedKey).join("[key]") : msg;
  return out.replace(/\bsk-[A-Za-z0-9_-]+/g, "[key]").replace(/\bBearer\s+\S+/gi, "Bearer [key]");
}

function capTurnError(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "The assistant stopped.";
  return trimmed.length > MAX_TURN_ERROR_CHARS
    ? trimmed.slice(0, MAX_TURN_ERROR_CHARS - 1).trimEnd() + "…"
    : trimmed;
}

// Short, user-readable reason for a failed step; never exposes keys,
// paths or raw JSON.
export function formatFailureReason(
  code?: string | null,
  message?: string | null,
  partialChanges?: boolean | null
): string {
  let reason = "";
  for (const [pattern, text] of MESSAGE_REASONS)
    if (typeof message === "string" && pattern.test(message)) {
      reason = text;
      break;
    }
  if (!reason) {
    const generic = code && code in ERROR_REASONS ? ERROR_REASONS[code]! : "";
    const detail = safeFirstSentence(message);
    if (generic && detail) {
      const same =
        generic.replace(/[.!?]+$/, "").toLowerCase() ===
        detail.replace(/[.!?]+$/, "").toLowerCase();
      reason = same ? generic : generic + " " + detail;
    } else {
      reason = generic || detail;
    }
    if (reason.length > MAX_REASON_CHARS) {
      reason = reason.slice(0, MAX_REASON_CHARS - 1).trimEnd() + "…";
    }
  }
  if (partialChanges === false) {
    if (!reason) return "Nothing changed.";
    const punctuated = /[.!?…]$/.test(reason) ? reason : reason + ".";
    return punctuated + " Nothing changed.";
  }
  return reason;
}

// The panel shows plain text: drop Markdown bold and list markers the model
// may still write, keeping the words.
export function plain(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^[ \t]*[-*] +/gm, "");
}
function byId(id: string): Item | null {
  return document.querySelector<HTMLElement>("#" + id);
}
function make(tag: string, className = "", text = ""): Item {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
function withIcon(node: Item, name: IconName): Item {
  node.insertAdjacentHTML("afterbegin", icon(name));
  return node;
}
export function startChat(
  requireNode: (name: string) => unknown,
  extensionPath: string,
  options: ChatOptions
): Chat {
  const ids = [
    "comp-button",
    "comp-label",
    "comp-menu",
    "more-button",
    "more-menu",
    "new-chat",
    "start",
    "headline",
    "thread",
    "composer",
    "approval",
    "approval-text",
    "approval-skip",
    "approval-apply",
    "popup",
    "chat-note",
    "attachments",
    "prompt",
    "plus-button",
    "settings-button",
    "settings-label",
    "settings-key",
    "stop",
    "send"
  ] as const;
  const el = {} as Record<(typeof ids)[number], Item>;
  for (const id of ids) {
    const found = byId(id);
    if (!found) return { connection() {} };
    el[id] = found;
  }
  const input = el.prompt as HTMLTextAreaElement;
  const { host } = options;

  withIcon(el["comp-button"], "comp").insertAdjacentHTML("beforeend", icon("caret"));
  withIcon(el["more-button"], "menu");
  withIcon(el["new-chat"], "newChat");
  withIcon(el["plus-button"], "plus");
  withIcon(el["settings-button"], "model");
  withIcon(el["settings-key"], "key");
  withIcon(el.send, "send");

  // ---- Comps: the pill, the start screen and the request's comp context.
  let comps: CompEntry[] = [];
  let targetId: number | null = null;
  function target(): CompEntry | null {
    return comps.find((comp) => (targetId === null ? comp.active : comp.id === targetId)) ?? null;
  }
  function showComp(): void {
    const comp = target();
    el["comp-label"].textContent = comp?.name ?? "Active comp";
    el.headline.textContent = comp ? "What should move in " + comp.name + "?" : "What should move?";
  }
  async function refreshComps(): Promise<void> {
    const list = await host.listComps();
    if (list === null) return;
    comps = list;
    if (targetId !== null && !comps.some((comp) => comp.id === targetId)) targetId = null;
    showComp();
  }
  async function resolveComp(compId: number | null): Promise<RunnerModule.CompChoiceMatch | null> {
    const pick = (): CompEntry | null =>
      compId !== null ? (comps.find((comp) => comp.id === compId) ?? null) : target();
    let found = pick();
    if (!found) {
      await refreshComps();
      found = pick();
    }
    if (!found || found.frameRate <= 0) return null;
    const durationSeconds = Math.round((found.durationFrames / found.frameRate) * 100) / 100;
    return {
      id: found.id,
      name: found.name,
      width: found.width,
      height: found.height,
      frameRate: found.frameRate,
      durationSeconds: durationSeconds > 0 ? durationSeconds : 1
    };
  }

  // ---- Menus: one open at a time; Escape and outside clicks close it.
  let open: { button: Item; panel: Item } | null = null;
  let menuToken = 0;
  let openPage: string | null = null;
  let slashOpen = false;
  let slashIndex = 0;
  let slashActions: { node: Item; run: () => void }[] = [];
  function closeMenu(): void {
    menuToken++;
    openPage = null;
    if (!open) return;
    open.panel.hidden = true;
    open.button.setAttribute("aria-expanded", "false");
    open.button.classList.remove("strong");
    open = null;
    slashOpen = false;
    slashIndex = 0;
    slashActions = [];
  }
  function item(iconName: IconName | null, label: string, hint = ""): Item {
    const button = make("button", "item") as HTMLButtonElement;
    button.type = "button";
    button.setAttribute("role", "menuitem");
    if (iconName) withIcon(button, iconName);
    button.appendChild(make("span", "label", label));
    if (hint) button.appendChild(make("span", "hint", hint));
    return button;
  }
  function drillRow(label: string, value: string, disabled = false): Item {
    const button = item(null, label, value) as HTMLButtonElement;
    button.insertAdjacentHTML("beforeend", icon("caret"));
    button.classList.add("drill");
    button.disabled = disabled;
    return button;
  }
  // A label with a quiet second line under it.
  function words(label: string, about: string, warn = false): Item {
    const node = make("span", "words");
    node.appendChild(make("span", "label", label));
    node.appendChild(make("span", warn ? "about warn" : "about", about));
    return node;
  }
  // One choice of a list; the chosen one carries a tick.
  function radio(node: Item, on: boolean, disabled = false): HTMLButtonElement {
    const button = node as HTMLButtonElement;
    button.setAttribute("role", "menuitemradio");
    button.setAttribute("aria-checked", String(on));
    if (on) {
      button.classList.add("on");
      button.insertAdjacentHTML("beforeend", icon("check"));
    }
    button.disabled = disabled;
    return button;
  }
  // An on/off choice, switched in place while the menu stays open.
  function switchRow(label: string, on: boolean, run: () => void, blocked = ""): Item {
    const button = make("button", "item switch-row") as HTMLButtonElement;
    button.type = "button";
    button.setAttribute("role", "menuitemcheckbox");
    button.setAttribute("aria-checked", String(on));
    button.appendChild(blocked ? words(label, blocked) : make("span", "label", label));
    button.appendChild(make("span", "switch"));
    button.disabled = blocked !== "";
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!button.disabled) run();
    });
    return button;
  }
  function backRow(title: string, onBack: () => void, rightText = ""): Item {
    const top = make("div", "menu-row");
    const back = withIcon(make("button", "pill icon-only back"), "caret") as HTMLButtonElement;
    back.type = "button";
    back.setAttribute("aria-label", "Back");
    back.addEventListener("click", (event) => {
      event.stopPropagation();
      onBack();
    });
    top.appendChild(back);
    top.appendChild(make("span", "menu-title", title));
    if (rightText) {
      top.appendChild(make("span", "spacer"));
      top.appendChild(make("span", "hint", rightText));
    }
    return top;
  }
  function openMenu(
    button: Item,
    panel: Item,
    fill: (panel: Item) => void,
    strong = true,
    replace = false
  ): void {
    const same = open?.button === button;
    closeMenu();
    if (same && !replace) return;
    menuToken++;
    openPage = null;
    panel.replaceChildren();
    fill(panel);
    panel.hidden = false;
    button.setAttribute("aria-expanded", "true");
    if (strong) button.classList.add("strong");
    open = { button, panel };
    placeMenu(panel);
  }
  function openSubmenu(panel: Item, fill: (panel: Item) => void): void {
    menuToken++;
    openPage = null;
    panel.replaceChildren();
    fill(panel);
    panel.scrollTop = 0;
    placeMenu(panel);
  }
  // The same page again after a change: the scroll position and the keyboard
  // focus stay where they were.
  function refill(panel: Item, fill: (panel: Item) => void): void {
    const controls = (): HTMLInputElement[] =>
      Array.from(panel.querySelectorAll<HTMLInputElement>("button, input, textarea"));
    const focused = controls().findIndex((node) => node === document.activeElement);
    const listTop = panel.querySelector(".models")?.scrollTop ?? 0;
    const top = panel.scrollTop;
    openSubmenu(panel, fill);
    const list = panel.querySelector(".models");
    if (list) list.scrollTop = listTop;
    panel.scrollTop = top;
    if (focused < 0) return;
    const now = controls();
    const usable = (node?: HTMLInputElement): boolean =>
      node !== undefined && !node.disabled && !node.hidden;
    (now.slice(focused).find(usable) ?? now.find(usable))?.focus();
  }
  // Composer menus end below the top edge of the panel and scroll. In a low
  // panel they may cover the text field, never the buttons under it.
  function placeMenu(panel: Item): void {
    if (panel === el.popup) {
      const card = el.composer.getBoundingClientRect();
      const buttons = el["plus-button"].getBoundingClientRect();
      const over = card.top < 140 && !slashOpen;
      panel.style.bottom = over ? card.bottom - buttons.top + 6 + "px" : "";
      panel.style.maxHeight =
        Math.max(40, Math.min(320, (over ? buttons.top : card.top) - 12)) + "px";
    }
    panel.querySelector(".models .on")?.scrollIntoView({ block: "nearest" });
  }
  window.addEventListener?.("resize", () => {
    if (open) placeMenu(open.panel);
  });
  function choose(panel: Item, node: Item, action: () => void): void {
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      closeMenu();
      action();
    });
    panel.appendChild(node);
  }
  document.addEventListener("click", (event) => {
    if (!open) return;
    const target = event.target as Node | null;
    if (target && (open.panel.contains(target) || open.button.contains(target))) return;
    closeMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open) {
      const button = open.button;
      closeMenu();
      button.focus();
    }
  });

  el["comp-button"].addEventListener("click", () => {
    openMenu(
      el["comp-button"],
      el["comp-menu"],
      (panel) => {
        const active = comps.find((comp) => comp.active);
        const auto = item(null, "Active comp", active?.name ?? "none");
        if (targetId === null) auto.classList.add("on");
        choose(panel, auto, () => {
          targetId = null;
          showComp();
        });
        for (const comp of comps) {
          const node = item(null, comp.name, comp.width + "×" + comp.height);
          if (comp.id === targetId) node.classList.add("on");
          choose(panel, node, () => {
            targetId = comp.id;
            showComp();
          });
        }
        void refreshComps();
      },
      false
    );
  });
  el["new-chat"].addEventListener("click", (event) => {
    event.stopPropagation();
    closeMenu();
    newConversation();
  });
  function modelRow(list: Item, id: string, label: string, locked: boolean, hint = ""): Item {
    const node = radio(item(null, label, hint), agent?.model === id, locked);
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      setModel(id);
      refill(el.popup, openModelMenu);
    });
    list.appendChild(node);
    return node;
  }
  // The four Claude models, for the subscription and for an Anthropic key.
  function appendClaudeModels(list: Item, locked: boolean): void {
    // An API key pays per use anyway: only the subscription needs credits.
    const plan = (agent?.backend ?? "subscription") !== "api";
    for (const [id, label] of CLAUDE_MODELS) {
      const credits = plan && id === CREDITS_CLAUDE_MODEL;
      const node = modelRow(list, id, label, locked, credits ? "Uses credits" : "");
      if (credits) node.classList.add("dim");
    }
  }
  function appendInfo(list: Item, text: string): void {
    const info = item(null, text) as HTMLButtonElement;
    info.disabled = true;
    list.appendChild(info);
  }
  // One item per model the provider listed, the key-file model first; the
  // chosen one is on. Loading, error and empty states are one disabled item.
  function appendApiModels(list: Item, locked: boolean): void {
    if (modelList === null) {
      ensureModels();
      appendInfo(list, modelsLoading ? "Loading models…" : "No model configured");
      return;
    }
    if (modelList.provider === "anthropic") {
      appendClaudeModels(list, locked);
      return;
    }
    const { defaultModel, models, error } = modelList;
    const ordered =
      defaultModel !== null && models.includes(defaultModel)
        ? [defaultModel, ...models.filter((id) => id !== defaultModel)]
        : models;
    for (const id of ordered) modelRow(list, id, id, locked);
    if (error) appendInfo(list, "Could not list models: " + maskKeyError(error, ""));
    else if (ordered.length === 0) appendInfo(list, "No model configured");
  }
  // One row per Codex model with its own name, the default first; loading,
  // error and empty states are one disabled row, like the API list.
  function appendCodexModels(list: Item, locked: boolean): void {
    if (codexModelList === null) {
      ensureCodexModels();
      appendInfo(list, codexModelsLoading ? "Loading models…" : "No model configured");
      return;
    }
    const { models, error } = codexModelList;
    const standard = models.find((model) => model.isDefault);
    const ordered = standard ? [standard, ...models.filter((model) => model !== standard)] : models;
    for (const model of ordered) modelRow(list, model.id, model.name, locked);
    if (error) appendInfo(list, "Could not list models: " + error);
    else if (ordered.length === 0) appendInfo(list, "No model configured");
  }
  function readKeyStatusSafe(): RunnerModule.KeyStatus {
    if (runner?.readKeyStatus) return runner.readKeyStatus();
    return {
      hasKey: true,
      provider: (modelList?.provider as RunnerModule.ProviderId | null) ?? null,
      label: modelList?.label ?? null,
      baseUrl: null,
      model: modelList?.defaultModel ?? null
    };
  }
  function readInstructionsSafe(): string {
    return runner?.readInstructions ? runner.readInstructions() : "";
  }
  function saveInstructionsSafe(text: string): string {
    return runner?.saveInstructions ? runner.saveInstructions(text) : "";
  }
  function readExpressionsSafe(): boolean {
    return runner?.readExpressions ? runner.readExpressions() : false;
  }
  function readAskSafe(): boolean {
    return runner?.readAskBeforeApplying ? runner.readAskBeforeApplying() : false;
  }
  function saveAskSafe(on: boolean): void {
    runner?.saveAskBeforeApplying?.(on);
    showAsk();
  }
  // A settings write throws when settings.json is damaged. Re-render the page
  // either way, so the switch shows its real (unchanged) state, and name the
  // problem instead of failing silently.
  function saveSwitch(panel: Item, fill: (panel: Item) => void, save: () => void): void {
    let failure: string | null = null;
    try {
      save();
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    refill(panel, fill);
    if (failure !== null) panel.appendChild(make("p", "menu-note warn", failure));
  }
  // How the panel runs Codex for this configuration, when it can at all.
  function codexModeOf(): "native" | "wsl" | null {
    const mode = runner?.codexMode;
    if (!mode || agentConfig === null) return null;
    return mode(agentConfig);
  }
  // The current backend runs in WSL: its MCP server sits outside the panel and
  // cannot ask before applying.
  function wslSubscription(): boolean {
    const backend = agent?.backend ?? "subscription";
    if (backend === "api" || agentConfig === null) return false;
    if (backend === "chatgpt") return codexModeOf() === "wsl";
    if (typeof agentConfig.nativeClaude === "string" && agentConfig.nativeClaude) return false;
    return runner?.hasSubscriptionBackend?.(agentConfig) === true;
  }
  // What the disabled Ask row says it needs.
  function wslNote(): string {
    if (!wslSubscription()) return "";
    return (agent?.backend ?? "subscription") === "chatgpt"
      ? "Needs Codex on Windows"
      : "Needs Claude Code on Windows";
  }
  function readSkillsSafe(): ReturnType<(typeof RunnerModule)["readSkills"]> {
    return runner?.readSkills ? runner.readSkills() : [];
  }
  function skillsHint(): string {
    const on = readSkillsSafe().filter((skill) => skill.on).length;
    return on > 0 ? on + " on" : "Off";
  }
  function readTemplatesSafe(): TemplateEntry[] {
    return runner?.readTemplates ? runner.readTemplates() : [];
  }
  // The menu row counts the templates the AI can use: approved and readable.
  function templatesHint(): string {
    const usable = readTemplatesSafe().filter(
      (template) => template.problem === null && template.status === "approved"
    ).length;
    return usable > 0 ? String(usable) : "None";
  }
  function readModelCapsSafe(): ModelCaps {
    return runner?.getModelCaps ? runner.getModelCaps() : {};
  }
  function currentProvider(): string | null {
    const backend = agent?.backend ?? "subscription";
    if (backend === "chatgpt") return "chatgpt";
    if (backend !== "api") return "subscription";
    return modelList?.provider ?? readKeyStatusSafe().provider ?? "anthropic";
  }
  function currentThinkingLevels(): readonly ThinkingLevel[] {
    const backend = agent?.backend ?? "subscription";
    if (backend === "chatgpt") return codexThinkingLevels();
    const provider = currentProvider();
    const model = agent?.model ?? reported;
    if (backend === "api" && !readKeyStatusSafe().hasKey) return [];
    return thinkingLevelsForModel(provider, model, readModelCapsSafe());
  }
  // The ChatGPT backend's levels are the chosen model's efforts (the default
  // model's when none is chosen); nothing is known until the list has loaded.
  function codexThinkingLevels(): readonly ThinkingLevel[] {
    const list = codexModelList;
    if (list === null || list.error) return [];
    const chosen = agent?.model ?? reported;
    const entry =
      list.models.find((model) => model.id === chosen) ??
      list.models.find((model) => model.isDefault) ??
      null;
    if (entry === null) return [];
    return entry.efforts.filter((effort): effort is ThinkingLevel =>
      (ALL_THINKING_LEVELS as readonly string[]).includes(effort)
    );
  }
  function modelDisplayName(): string {
    const backend = agent?.backend ?? "subscription";
    if (backend === "api" && !readKeyStatusSafe().hasKey) return "No key";
    const model = agent?.model ?? reported;
    if (backend === "chatgpt") {
      // The list's own names, else the short id; "Default" before either.
      const entry = codexModelList?.models.find((item) => item.id === model);
      return entry ? entry.name : model === null ? "Default" : shortModelId(model);
    }
    const is = ([id]: [string, string]): boolean => model !== null && model.startsWith(id);
    // An earlier model is not in the menu: its full name says it is still in use.
    const earlier = EARLIER_CLAUDE_MODELS.find(is);
    const known = CLAUDE_MODELS.find(is);
    return earlier
      ? earlier[1]
      : known
        ? known[1].split(" ")[0]!
        : model === null
          ? "Default"
          : backend === "api"
            ? shortModelId(model)
            : model;
  }
  function providerLabel(id: string | null): string {
    const map = runner?.PROVIDERS;
    if (id && map && id in map) return map[id as RunnerModule.ProviderId].label;
    return "Mistral";
  }
  function providerListEntries(): [
    RunnerModule.ProviderId,
    { label: string; baseUrl: string | null; keyOptional: boolean }
  ][] {
    const map = runner?.PROVIDERS;
    if (map) {
      return Object.entries(map) as [
        RunnerModule.ProviderId,
        { label: string; baseUrl: string | null; keyOptional: boolean }
      ][];
    }
    return [
      ["mistral", { label: "Mistral", baseUrl: "https://api.mistral.ai/v1", keyOptional: false }]
    ];
  }
  function openProvidersPage(
    panel: Item,
    current: RunnerModule.ProviderId,
    onPick: (id: RunnerModule.ProviderId) => void
  ): void {
    panel.replaceChildren();
    for (const [id, preset] of providerListEntries()) {
      const node = radio(item(null, preset.label), id === current);
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        onPick(id);
      });
      panel.appendChild(node);
    }
  }
  function buildKeyForm(
    container: Item,
    opts: {
      initialProvider: RunnerModule.ProviderId;
      initialUrl: string;
      hasSavedKey: boolean;
      canRemove: boolean;
      onOpenProviders: (
        current: RunnerModule.ProviderId,
        onPick: (id: RunnerModule.ProviderId) => void
      ) => void;
      onSaved: () => void;
      onRemoved?: () => void;
    }
  ): void {
    let selectedProvider = opts.initialProvider;
    let draftUrl = opts.initialUrl;
    let keyEdited = false;
    let draftKey = "";
    let errorText = "";
    let saving = false;
    let confirmingRemove = false;

    const isBusy = (): boolean => Boolean(agent?.busy);
    const render = (): void => {
      container.replaceChildren();
      const locked = saving || isBusy();
      // The saved key goes only to the server it was typed for: another custom
      // server URL needs its own key.
      const saved = readKeyStatusSafe();
      const keepsSavedKey = (): boolean =>
        opts.hasSavedKey &&
        saved.provider === selectedProvider &&
        (selectedProvider !== "custom" || sameServer(draftUrl, saved.baseUrl ?? ""));
      const provBtn = item(null, providerLabel(selectedProvider)) as HTMLButtonElement;
      provBtn.classList.add("select-btn");
      provBtn.insertAdjacentHTML("beforeend", icon("caret"));
      provBtn.disabled = locked;
      provBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (saving || isBusy()) return;
        opts.onOpenProviders(selectedProvider, (chosen) => {
          if (chosen !== selectedProvider) {
            selectedProvider = chosen;
            draftUrl = chosen === "custom" ? opts.initialUrl : "";
            keyEdited = false;
            draftKey = "";
            errorText = "";
          }
          render();
        });
      });
      container.appendChild(provBtn);

      let urlInput: HTMLInputElement | null = null;
      if (selectedProvider === "custom") {
        urlInput = make("input", "field") as HTMLInputElement;
        urlInput.type = "text";
        urlInput.placeholder = "Server URL";
        urlInput.value = draftUrl;
        urlInput.disabled = locked;
        urlInput.addEventListener("input", () => {
          draftUrl = urlInput!.value;
          if (keyEdited) return;
          keyInput.value = keepsSavedKey() ? FIXED_KEY_MASK : "";
          keyInput.placeholder = keepsSavedKey() ? "" : "Key";
        });
        container.appendChild(urlInput);
      }

      const keyInput = make("input", "field") as HTMLInputElement;
      keyInput.type = "password";
      keyInput.autocomplete = "off";
      keyInput.disabled = locked;
      if (keyEdited) {
        keyInput.placeholder = "Key";
        keyInput.value = draftKey;
      } else if (keepsSavedKey()) {
        keyInput.placeholder = "";
        keyInput.value = FIXED_KEY_MASK;
      } else {
        keyInput.placeholder = "Key";
        keyInput.value = "";
      }
      keyInput.addEventListener("focus", () => {
        if (!keyEdited && keyInput.value === FIXED_KEY_MASK) {
          keyInput.value = "";
          keyInput.placeholder = "Key";
        }
      });
      keyInput.addEventListener("blur", () => {
        if (!keyEdited && keyInput.value === "" && keepsSavedKey()) {
          keyInput.value = FIXED_KEY_MASK;
          keyInput.placeholder = "";
        }
      });
      keyInput.addEventListener("input", () => {
        keyEdited = true;
        draftKey = keyInput.value;
      });
      container.appendChild(keyInput);

      if (errorText) {
        container.appendChild(make("p", "form-error", errorText));
      }

      const actions = make("div", "menu-row actions");
      if (confirmingRemove) {
        actions.appendChild(make("span", "confirm-text", "Remove key?"));
        actions.appendChild(make("span", "spacer"));
        const cancelBtn = make("button", "pill", "Cancel") as HTMLButtonElement;
        cancelBtn.type = "button";
        cancelBtn.disabled = isBusy();
        cancelBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          if (isBusy()) return;
          confirmingRemove = false;
          render();
        });
        const confirmBtn = make("button", "pill danger", "Remove") as HTMLButtonElement;
        confirmBtn.type = "button";
        confirmBtn.disabled = isBusy();
        confirmBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          if (isBusy()) return;
          runner?.removeKeyFile?.();
          modelList = null;
          confirmingRemove = false;
          showModel();
          syncStartScreen();
          opts.onRemoved?.();
        });
        actions.appendChild(cancelBtn);
        actions.appendChild(confirmBtn);
      } else {
        if (opts.canRemove) {
          const removeBtn = make("button", "pill danger", "Remove") as HTMLButtonElement;
          removeBtn.type = "button";
          removeBtn.disabled = locked;
          removeBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            if (saving || isBusy()) return;
            confirmingRemove = true;
            render();
          });
          actions.appendChild(removeBtn);
        }
        actions.appendChild(make("span", "spacer"));
        const saveBtn = make(
          "button",
          "pill save",
          saving ? "Saving…" : "Save"
        ) as HTMLButtonElement;
        saveBtn.type = "button";
        saveBtn.disabled = locked;
        saveBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          if (saving || isBusy() || !runner?.saveKeyFile) return;
          saving = true;
          errorText = "";
          const typedKey = keyEdited ? keyInput.value.trim() : "";
          const baseUrl = urlInput ? urlInput.value.trim() : null;
          // Snapshot the prior key file only for this save so a failed check rolls back.
          const hasSnapshot =
            typeof runner.readKeyFileBytes === "function" &&
            typeof runner.restoreKeyFileBytes === "function";
          const previousBytes = hasSnapshot ? runner.readKeyFileBytes() : null;
          const rollback = (): void => {
            if (!hasSnapshot) return;
            try {
              runner?.restoreKeyFileBytes(previousBytes);
            } catch {
              // Best-effort rollback; keep the error visible.
            }
          };
          render();
          try {
            runner.saveKeyFile({
              provider: selectedProvider,
              baseUrl,
              key: typedKey,
              keepExistingKey: !keyEdited && keepsSavedKey()
            });
          } catch (error) {
            saving = false;
            const msg = error instanceof Error ? error.message : "Could not save the key.";
            errorText = maskKeyError(msg, typedKey);
            render();
            return;
          }
          void runner
            .listModels()
            .then((list) => {
              saving = false;
              if (list.error) {
                rollback();
                errorText = maskKeyError(list.error, typedKey);
                render();
                return;
              }
              modelList = list;
              // The model last reported may belong to the provider before.
              reported = null;
              applyStoredApiModel();
              showModel();
              syncStartScreen();
              opts.onSaved();
            })
            .catch((error: unknown) => {
              saving = false;
              rollback();
              const msg = error instanceof Error ? error.message : "Could not list models.";
              errorText = maskKeyError(msg, typedKey);
              render();
            });
        });
        actions.appendChild(saveBtn);
      }
      container.appendChild(actions);
    };
    render();
  }
  // ---- The model pill's menu: the models, then how long they think.
  let modelQuery = "";
  function openModelMenu(panel: Item): void {
    openPage = "model";
    const locked = !agent || agent.busy;
    const backend = agent?.backend ?? "subscription";
    const api = backend === "api";
    const chatgpt = backend === "chatgpt";
    if (api && !readKeyStatusSafe().hasKey) {
      const add = drillRow("Add an API key", "");
      add.addEventListener("click", (event) => {
        event.stopPropagation();
        openMore(openKeyPage);
      });
      panel.appendChild(add);
      return;
    }
    const list = make("div", "models");
    if (api) appendApiModels(list, locked);
    else if (chatgpt) appendCodexModels(list, locked);
    else appendClaudeModels(list, locked);
    if (list.children.length > SEARCH_FROM) panel.appendChild(modelSearch(list));
    panel.appendChild(list);
    // Without a model (the list is loading or failed) nothing is known yet.
    if (api && (agent?.model ?? reported) === null) return;
    if (chatgpt && (codexModelList === null || codexModelList.error)) return;
    panel.appendChild(rule());
    appendThinking(panel, locked);
  }
  function modelSearch(list: Item): Item {
    const rows = Array.from(list.children) as HTMLButtonElement[];
    const none = make("p", "menu-note", "No model found.");
    list.appendChild(none);
    const field = make("input", "field find") as HTMLInputElement;
    field.type = "text";
    field.placeholder = "Find a model";
    field.setAttribute("aria-label", "Find a model");
    field.value = modelQuery;
    const filter = (): void => {
      modelQuery = field.value;
      const query = modelQuery.trim().toLowerCase();
      for (const row of rows) row.hidden = !(row.textContent ?? "").toLowerCase().includes(query);
      none.hidden = rows.some((row) => !row.hidden);
    };
    field.addEventListener("input", filter);
    // Enter would send the composer's text: it picks the first match instead.
    field.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (modelQuery.trim()) rows.find((row) => !row.hidden && !row.disabled)?.click();
    });
    filter();
    return field;
  }
  function appendThinking(panel: Item, locked: boolean): void {
    const levels = currentThinkingLevels();
    const chosen = levels.find((lv) => lv === agent?.effort);
    const block = make("div", "think");
    const head = make("div", "think-head");
    head.appendChild(make("span", "label", "Thinking"));
    const value = chosen ? THINKING_LABELS[chosen] : "Default";
    head.appendChild(
      make("span", "hint", levels.length === 0 ? "Not supported by this model" : value)
    );
    block.appendChild(head);
    panel.appendChild(block);
    if (levels.length === 0) return;
    const pick = (node: Item, level: ThinkingLevel | null): void => {
      (node as HTMLButtonElement).type = "button";
      (node as HTMLButtonElement).disabled = locked;
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        setEffort(level);
        refill(el.popup, openModelMenu);
      });
    };
    const reset = make("button", "link", "Reset");
    reset.title = "Back to the model's default";
    reset.hidden = chosen === undefined;
    pick(reset, null);
    head.appendChild(reset);
    // On/Off models get two named buttons; levels fill a bar up to the chosen one.
    const named = levels.includes("on");
    const group = make("div", named ? "seg" : "bars");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Thinking level");
    const at = chosen ? levels.indexOf(chosen) : -1;
    levels.forEach((level, index) => {
      const label = THINKING_LABELS[level];
      const on = named ? index === at : index <= at;
      const node = make("button", on ? "on" : "", named ? label : "");
      node.title = label;
      node.setAttribute("aria-label", label);
      node.setAttribute("role", "menuitemradio");
      node.setAttribute("aria-checked", String(index === at));
      pick(node, level);
      group.appendChild(node);
    });
    block.appendChild(group);
  }

  // ---- The "⋯" menu: what is set once.
  function openMore(fill: (panel: Item) => void): void {
    openMenu(el["more-button"], el["more-menu"], fill, false, true);
  }
  // A quiet dot on "⋯" while the panel asks before it applies.
  function showAsk(): void {
    const on = !wslSubscription() && readAskSafe();
    if (on) el["more-button"].classList.add("asks");
    else el["more-button"].classList.remove("asks");
    const label = on ? "Settings (asks before applying)" : "Settings";
    el["more-button"].title = label;
    el["more-button"].setAttribute("aria-label", label);
  }
  // The legacy ExtendScript engine refuses expressions whatever the switch says
  // (D15/D40); a change of the switch reaches the agent with the next message.
  let legacyExpressions = false;
  let expressionsChanged = false;
  function openMoreMenu(panel: Item): void {
    openPage = "more";
    panel.appendChild(
      switchRow(
        "Ask before applying",
        !wslSubscription() && readAskSafe(),
        () => saveSwitch(panel, openMoreMenu, () => saveAskSafe(!readAskSafe())),
        wslNote()
      )
    );
    const expressions = readExpressionsSafe();
    const expressionsRow = switchRow("Allow expressions", expressions, () =>
      saveSwitch(panel, openMoreMenu, () => {
        runner?.saveExpressions?.(!expressions);
        expressionsChanged = true;
      })
    ) as HTMLButtonElement;
    expressionsRow.disabled = !runner?.saveExpressions;
    panel.appendChild(expressionsRow);
    if (expressionsChanged)
      panel.appendChild(make("p", "menu-note", "Applies from your next message."));
    if (legacyExpressions)
      panel.appendChild(
        make(
          "p",
          "menu-note warn",
          "This project uses the legacy expression engine, so expressions are refused here."
        )
      );
    panel.appendChild(rule());
    const drill = (label: string, value: string, page: (panel: Item) => void): void => {
      const row = drillRow(label, value);
      row.addEventListener("click", (event) => {
        event.stopPropagation();
        openSubmenu(panel, page);
      });
      panel.appendChild(row);
    };
    drill("Instructions", readInstructionsSafe() ? "On" : "Off", openInstructionsPage);
    drill("Skills", skillsHint(), openSkillsPage);
    drill("Templates", templatesHint(), openTemplatesPage);
    panel.appendChild(rule());
    drill("Account", accountName(), openAccountPage);
  }
  function openSettings(): void {
    expressionsChanged = false;
    openMore(openMoreMenu);
    void host.panelContext(null).then((context) => {
      if (!context) return;
      const legacy = context.expressionEngine === "extendscript";
      if (legacy === legacyExpressions) return;
      legacyExpressions = legacy;
      if (openPage === "more") refill(el["more-menu"], openMoreMenu);
    });
  }
  function accountName(): string {
    const backend = agent?.backend ?? "subscription";
    if (backend === "chatgpt") return "ChatGPT plan";
    if (backend !== "api") return "Claude plan";
    const status = readKeyStatusSafe();
    return status.hasKey && status.label ? status.label + " key" : "API key";
  }
  // ---- The Account page (Stage 2): Claude plan, ChatGPT plan, API key.
  // The last ChatGPT account answer, kept on screen while a fresh read runs.
  // A sign-in or sign-out invalidates reads still in flight (generation), so a
  // stale answer cannot overwrite the newer state.
  let codexAccountCache: RunnerModule.CodexAccount | null = null;
  let codexAccountGeneration = 0;
  let codexAccountRead: {
    promise: Promise<RunnerModule.CodexAccount | null>;
    generation: number;
  } | null = null;
  function invalidateCodexAccount(): void {
    codexAccountGeneration++;
    codexAccountRead = null;
  }
  function refreshCodexAccount(): Promise<RunnerModule.CodexAccount | null> {
    const read = runner?.codexAccount;
    if (!read || agentConfig === null || codexModeOf() === null)
      return Promise.resolve(codexAccountCache);
    if (codexAccountRead !== null && codexAccountRead.generation === codexAccountGeneration)
      return codexAccountRead.promise;
    const generation = codexAccountGeneration;
    const mine = read(agentConfig).then(
      (account) => {
        if (generation === codexAccountGeneration) codexAccountCache = account;
        return account;
      },
      (error: unknown) => {
        const failed: RunnerModule.CodexAccount = {
          signedIn: false,
          plan: null,
          error: error instanceof Error ? error.message : "Could not read the account."
        };
        if (generation === codexAccountGeneration) codexAccountCache = failed;
        return failed;
      }
    );
    codexAccountRead = { promise: mine, generation };
    void mine.then(() => {
      if (codexAccountRead?.promise === mine) codexAccountRead = null;
    });
    return mine;
  }
  function codexSignedIn(): boolean {
    const account = codexAccountCache;
    return (
      codexModeOf() !== null && account !== null && account.signedIn && account.error === undefined
    );
  }
  // The ChatGPT row's second line and whether it shows as a warning.
  function codexAbout(): { text: string; warn: boolean } {
    if (codexModeOf() === null) return { text: "Not installed", warn: false };
    const account = codexAccountCache;
    if (account === null) return { text: "Checking…", warn: false };
    if (account.error) return { text: account.error, warn: true };
    if (!account.signedIn) return { text: "Not signed in", warn: false };
    return {
      text: account.plan ? capitalized(account.plan) + ", through Codex" : "Through Codex",
      warn: false
    };
  }
  function capitalized(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  function openAccountPage(panel: Item, refresh = true): void {
    const pageToken = menuToken;
    const here = (): boolean => open?.panel === panel && menuToken === pageToken;
    const locked = !agent || agent.busy;
    const backend = agent?.backend ?? "subscription";
    const claudeAvailable =
      agentConfig !== null && runner !== null && runner.hasSubscriptionBackend(agentConfig);
    const codexInstalled = codexModeOf() !== null;
    const signedIn = codexSignedIn();
    const about = codexAbout();
    panel.appendChild(backRow("Account", () => openSubmenu(panel, openMoreMenu)));
    // One row per account: the chosen one carries the tick, a row that opens
    // a page the caret of a drill row, a row that switches directly no icon.
    const row = (
      label: string,
      aboutText: string,
      on: boolean,
      options: { warn?: boolean; page?: boolean; disabled?: boolean } = {}
    ): HTMLButtonElement => {
      const node = make("button", "item") as HTMLButtonElement;
      node.type = "button";
      node.appendChild(words(label, aboutText, options.warn ?? false));
      if (on) {
        node.setAttribute("role", "menuitemradio");
        node.setAttribute("aria-checked", "true");
        node.classList.add("on");
        node.insertAdjacentHTML("beforeend", icon("check"));
      } else if (options.page) {
        node.setAttribute("role", "menuitem");
        node.classList.add("drill");
        node.insertAdjacentHTML("beforeend", icon("caret"));
      } else {
        node.setAttribute("role", "menuitemradio");
        node.setAttribute("aria-checked", "false");
      }
      node.disabled = options.disabled ?? false;
      panel.appendChild(node);
      return node;
    };
    const claude = row(
      "Claude plan",
      claudeAvailable ? "Through Claude Code" : "Not installed",
      backend === "subscription",
      { page: !claudeAvailable, disabled: claudeAvailable && locked }
    );
    claude.addEventListener("click", (event) => {
      event.stopPropagation();
      // Pages stay reachable while a reply runs; switching does not.
      if (!claudeAvailable) {
        openSubmenu(panel, openClaudeInstallPage);
        return;
      }
      if (locked) return;
      setBackend("subscription");
      refill(panel, (page) => openAccountPage(page, false));
    });
    const chatgpt = row("ChatGPT plan", about.text, backend === "chatgpt", {
      warn: about.warn,
      page: !codexInstalled || !signedIn,
      disabled: codexInstalled && signedIn && locked
    });
    chatgpt.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!codexInstalled) {
        openSubmenu(panel, openCodexInstallPage);
        return;
      }
      if (!signedIn) {
        openSubmenu(panel, openSignInPage);
        return;
      }
      if (locked) return;
      setBackend("chatgpt");
      refill(panel, (page) => openAccountPage(page, false));
    });
    const status = readKeyStatusSafe();
    const api = backend === "api";
    // The key page stays reachable while a reply runs; its controls are locked.
    const key = row(
      "API key",
      (status.hasKey && status.label) || "Any provider, paid per use",
      api,
      { page: !api, disabled: locked && !api }
    );
    key.addEventListener("click", (event) => {
      event.stopPropagation();
      if (locked && !api) return;
      setBackend("api");
      // Without a key the start screen shows the form: one form is enough.
      if (showingKeyCard) closeMenu();
      else openSubmenu(panel, openKeyPage);
    });
    panel.appendChild(make("p", "menu-note", "Switching starts a new chat."));
    if (signedIn) {
      const actions = make("div", "menu-row actions page-actions");
      const signOut = make("button", "pill", "Sign out of ChatGPT") as HTMLButtonElement;
      signOut.type = "button";
      // Signing out of the running ChatGPT chat would switch the backend,
      // which stays locked while a reply runs.
      signOut.disabled = locked && backend === "chatgpt";
      signOut.addEventListener("click", (event) => {
        event.stopPropagation();
        const logout = runner?.codexLogout;
        if (signOut.disabled || !logout || agentConfig === null) return;
        signOut.disabled = true;
        void logout(agentConfig).then((result) => {
          if (!result.ok) {
            signOut.disabled = false;
            flash(result.error ?? "Could not sign out of ChatGPT.");
            return;
          }
          invalidateCodexAccount();
          codexAccountCache = { signedIn: false, plan: null };
          // The model list is loaded once per sign-in.
          codexModelList = null;
          if ((agent?.backend ?? "subscription") === "chatgpt")
            setBackend(claudeAvailable ? "subscription" : "api");
          if (here()) refill(panel, (page) => openAccountPage(page, false));
        });
      });
      actions.appendChild(signOut);
      panel.appendChild(actions);
    }
    // The account is read when the page opens; the last answer stays meanwhile.
    if (refresh && codexInstalled) {
      void refreshCodexAccount().then(() => {
        if (here()) refill(panel, (page) => openAccountPage(page, false));
      });
    }
  }
  // ---- Install pages (Stage 2): the command to paste, Copy and Check again.
  // The shell the panel's own OS uses; CEP Node reports the platform.
  function shellName(): string {
    try {
      const proc = requireNode("process") as { platform?: string } | undefined;
      return proc?.platform === "darwin" ? "Terminal" : "PowerShell";
    } catch {
      return "PowerShell";
    }
  }
  function openClaudeInstallPage(panel: Item): void {
    openInstallPage(panel, "claude");
  }
  function openCodexInstallPage(panel: Item): void {
    openInstallPage(panel, "codex");
  }
  function openInstallPage(panel: Item, kind: "claude" | "codex"): void {
    const pageToken = menuToken;
    const here = (): boolean => open?.panel === panel && menuToken === pageToken;
    const claude = kind === "claude";
    const terminal = shellName() === "Terminal";
    const shell = terminal ? "Terminal" : "PowerShell";
    const command = claude
      ? terminal
        ? "curl -fsSL https://claude.ai/install.sh | bash"
        : "irm https://claude.ai/install.ps1 | iex"
      : terminal
        ? "curl -fsSL https://chatgpt.com/codex/install.sh | sh"
        : 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"';
    panel.appendChild(
      backRow(claude ? "Claude plan" : "ChatGPT plan", () => openSubmenu(panel, openAccountPage))
    );
    // Both instructions are rendered; a narrow panel shows the short one.
    panel.appendChild(installText(claude, shell, false));
    panel.appendChild(installText(claude, shell, true));
    panel.appendChild(make("div", "command wide-only", command));
    const actions = make("div", "menu-row actions page-actions");
    const copyBtn = make("button", "pill white", "Copy") as HTMLButtonElement;
    copyBtn.type = "button";
    copyBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      // A hidden textarea and execCommand: CEP's Chromium has no async clipboard.
      const area = make("textarea") as HTMLTextAreaElement;
      area.value = command;
      area.style.position = "fixed";
      area.style.opacity = "0";
      panel.appendChild(area);
      area.select?.();
      document.execCommand?.("copy");
      area.remove();
      copyBtn.textContent = "Copied";
      const timer = setTimeout(() => {
        copyBtn.textContent = "Copy";
      }, 2000);
      (timer as unknown as { unref?: () => void }).unref?.();
    });
    const notFound = make("p", "menu-note", "Not found yet.");
    notFound.hidden = true;
    const checkBtn = make("button", "pill", "Check again") as HTMLButtonElement;
    checkBtn.type = "button";
    checkBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      const found = claude
        ? (runner?.detectNativeClaude?.() ?? null)
        : (runner?.detectNativeCodex?.() ?? null);
      if (found === null) {
        notFound.hidden = false;
        return;
      }
      if (agentConfig !== null)
        agentConfig = claude
          ? { ...agentConfig, nativeClaude: found }
          : { ...agentConfig, nativeCodex: found };
      agent?.addDetected?.(claude ? { nativeClaude: found } : { nativeCodex: found });
      if (claude) {
        openSubmenu(panel, openAccountPage);
        return;
      }
      // Codex: the sign-in page, or the Account page when already signed in.
      void refreshCodexAccount().then(() => {
        if (!here()) return;
        if (codexSignedIn()) openSubmenu(panel, openAccountPage);
        else openSubmenu(panel, openSignInPage);
      });
    });
    actions.appendChild(copyBtn);
    actions.appendChild(checkBtn);
    panel.appendChild(actions);
    panel.appendChild(notFound);
  }
  // The install page's instruction; "claude" stays bold as in the mock-up.
  function installText(claude: boolean, shell: string, narrow: boolean): Item {
    const node = make("p", narrow ? "page-text narrow-only" : "page-text wide-only");
    const add = (text: string): void => {
      node.appendChild(make("span", "", text));
    };
    if (claude) {
      add("Needs Claude Code. ");
      add((narrow ? "Copy the command into " : "Paste this in ") + shell + ", then run ");
      node.appendChild(make("b", "", "claude"));
      add(narrow ? " once to sign in." : " once to sign in:");
    } else {
      add("Needs Codex, OpenAI's free app. ");
      add(narrow ? "Copy the command into " + shell + "." : "Paste this in " + shell + ":");
    }
    return node;
  }
  // ---- The ChatGPT sign-in page (Stage 2): Codex owns the browser login. A
  // login still waiting keeps running when its page is left or the menu closes;
  // opening the page again shows the waiting state.
  let pendingLogin: RunnerModule.CodexLogin | null = null;
  let loginError: string | null = null;
  function openSignInPage(panel: Item): void {
    openPage = "signin";
    // A live check, not the token of the render that started the login:
    // clicking Sign in re-renders this page into its waiting state.
    const onPage = (): boolean => open?.panel === panel && openPage === "signin";
    panel.appendChild(backRow("ChatGPT plan", () => openSubmenu(panel, openAccountPage)));
    if (pendingLogin !== null) {
      panel.appendChild(make("p", "page-text", "Continue in your browser."));
      const actions = make("div", "menu-row actions page-actions");
      const cancelBtn = make("button", "pill", "Cancel") as HTMLButtonElement;
      cancelBtn.type = "button";
      cancelBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        pendingLogin?.cancel();
        pendingLogin = null;
        if (onPage()) openSubmenu(panel, openSignInPage);
      });
      actions.appendChild(cancelBtn);
      panel.appendChild(actions);
      return;
    }
    panel.appendChild(make("p", "page-text", "Uses your own ChatGPT account through Codex."));
    if (loginError !== null) panel.appendChild(make("p", "menu-note warn", loginError));
    const actions = make("div", "menu-row actions page-actions");
    const signInBtn = make("button", "pill white", "Sign in") as HTMLButtonElement;
    signInBtn.type = "button";
    signInBtn.disabled = !runner?.codexLogin || agentConfig === null;
    signInBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      const start = runner?.codexLogin;
      if (!start || agentConfig === null || pendingLogin !== null) return;
      loginError = null;
      const login = start(agentConfig, options.openUrl ?? (() => undefined));
      pendingLogin = login;
      if (onPage()) openSubmenu(panel, openSignInPage);
      void login.done.then(
        (result) => {
          if (pendingLogin === login) pendingLogin = null;
          if (result.ok) {
            // Remember the sign-in; the next account read names the plan.
            invalidateCodexAccount();
            codexAccountCache = { signedIn: true, plan: null };
            codexModelList = null;
            loginError = null;
            if (!(agent?.busy ?? false)) setBackend("chatgpt");
            if (onPage()) openSubmenu(panel, openAccountPage);
          } else {
            // No reason: the user cancelled, which is not a failure.
            loginError = result.error ?? null;
            if (onPage()) openSubmenu(panel, openSignInPage);
          }
        },
        () => {
          if (pendingLogin === login) pendingLogin = null;
          loginError = "Could not sign in.";
          if (onPage()) openSubmenu(panel, openSignInPage);
        }
      );
    });
    actions.appendChild(signInBtn);
    panel.appendChild(actions);
  }
  function openKeyPage(panel: Item): void {
    const pageToken = menuToken;
    const here = (): boolean => open?.panel === panel && menuToken === pageToken;
    const back = backRow("API key", () => openSubmenu(panel, openAccountPage));
    const formWrap = make("div");
    panel.appendChild(back);
    // Reached with /key on the Claude plan: a saved key would do nothing there.
    const switches = (agent?.backend ?? "subscription") !== "api";
    const note = make("p", "menu-note", "Saving switches to this key and starts a new chat.");
    note.hidden = !switches;
    panel.appendChild(note);
    panel.appendChild(formWrap);
    const keyStatus = readKeyStatusSafe();
    buildKeyForm(formWrap, {
      initialProvider: keyStatus.provider ?? "mistral",
      initialUrl: keyStatus.provider === "custom" ? (keyStatus.baseUrl ?? "") : "",
      hasSavedKey: keyStatus.hasKey,
      canRemove: keyStatus.hasKey,
      onOpenProviders: (current, onPick) =>
        openProvidersPage(panel, current, (chosen) => {
          panel.replaceChildren(back, note, formWrap);
          onPick(chosen);
        }),
      onSaved: () => {
        const stayed = here();
        if (switches) setBackend("api", true);
        // A reply that started meanwhile blocks the switch; its reason is shown.
        if (stayed && agent?.backend === "api")
          openMenu(el["settings-button"], el.popup, openModelMenu, false, true);
      },
      onRemoved: () => {
        if (here()) closeMenu();
      }
    });
  }
  function openInstructionsPage(panel: Item): void {
    const current = readInstructionsSafe();
    const top = backRow(
      "Instructions",
      () => openSubmenu(panel, openMoreMenu),
      current.length + " / " + MAX_INSTRUCTIONS_CHARS
    );
    const counter = top.children[top.children.length - 1]!;
    panel.appendChild(top);
    const area = make("textarea", "field area") as HTMLTextAreaElement;
    area.rows = 6;
    area.maxLength = MAX_INSTRUCTIONS_CHARS;
    area.placeholder = "Add instructions for every new chat…";
    area.value = current;
    area.addEventListener("input", () => {
      counter.textContent = area.value.length + " / " + MAX_INSTRUCTIONS_CHARS;
    });
    panel.appendChild(area);
    const actions = make("div", "menu-row actions");
    const clearBtn = make("button", "pill", "Clear") as HTMLButtonElement;
    clearBtn.type = "button";
    clearBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      area.value = "";
      counter.textContent = "0 / " + MAX_INSTRUCTIONS_CHARS;
      saveInstructionsSafe("");
      openSubmenu(panel, openMoreMenu);
    });
    const saveBtn = make("button", "pill save", "Save") as HTMLButtonElement;
    saveBtn.type = "button";
    saveBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      saveInstructionsSafe(area.value);
      closeMenu();
    });
    actions.appendChild(clearBtn);
    actions.appendChild(make("span", "spacer"));
    actions.appendChild(saveBtn);
    panel.appendChild(actions);
  }
  // User skills (Stage 21, owner-approved option A, 2026-12-21).
  function openSkillsPage(panel: Item): void {
    openPage = "skills";
    panel.appendChild(backRow("Skills", () => openSubmenu(panel, openMoreMenu)));
    const skills = readSkillsSafe();
    if (skills.length === 0) panel.appendChild(make("p", "skills-empty", "No skills yet"));
    for (const skill of skills) {
      const node = make("button", "item skill") as HTMLButtonElement;
      node.type = "button";
      node.setAttribute("role", "menuitemcheckbox");
      node.setAttribute("aria-checked", String(skill.on));
      node.title = skill.problem ?? skill.description;
      node.appendChild(
        words(skill.name, skill.problem ?? skill.description, skill.problem !== null)
      );
      node.appendChild(make("span", "switch"));
      if (skill.problem) node.setAttribute("aria-disabled", "true");
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        if (skill.problem) return;
        saveSwitch(panel, openSkillsPage, () => runner?.saveSkillOn(skill.file, !skill.on));
      });
      panel.appendChild(node);
    }
    panel.appendChild(make("div", "hr"));
    const actions = make("div", "menu-row");
    const folder = make("button", "pill", "Open folder") as HTMLButtonElement;
    folder.type = "button";
    folder.disabled = !runner?.openSkillsFolder;
    folder.addEventListener("click", (event) => {
      event.stopPropagation();
      runner?.openSkillsFolder();
      openSubmenu(panel, openSkillsPage);
    });
    actions.appendChild(folder);
    panel.appendChild(actions);
  }
  // Back from the folder: show what changed there.
  window.addEventListener?.("focus", () => {
    if (openPage === "skills") refill(el["more-menu"], openSkillsPage);
    if (openPage === "templates") refill(el["more-menu"], openTemplatesPage);
  });
  // User templates (Stage 3): the owner's own files, drafts until approved in
  // the panel. A preview unlocks Approve for the file it ran on this session.
  let previewBusy = false;
  const previewedFiles = new Set<string>();
  // Re-renders whichever templates page is open, for a preview that ended
  // after the user left the page it started on.
  let refreshTemplatesPage: (() => void) | null = null;
  function templatesBusy(): boolean {
    return (agent?.busy ?? false) || previewBusy;
  }
  // The result of an action, as a status line on the page.
  function note(panel: Item, text: string): void {
    const node = make("p", "menu-note", text);
    node.setAttribute("role", "status");
    panel.appendChild(node);
    reveal(node);
  }
  // A low panel shows only a few lines: bring what just appeared into view.
  function reveal(node: Item | null): void {
    node?.scrollIntoView?.({ block: "nearest" });
  }
  // "<prefix><reason>" with exactly one full stop at the end.
  function reasonNote(prefix: string, error: unknown): string {
    const reason = (error instanceof Error ? error.message : String(error)).trim();
    return /[.!?…]$/.test(reason) ? prefix + reason : prefix + reason + ".";
  }
  // Library refusals are written for the user; anything else gets a prefix.
  function failureText(prefix: string, error: unknown): string {
    if (error instanceof Error && error.name === "TemplateLibraryError") return error.message;
    return reasonNote(prefix, error);
  }
  function draftLine(template: TemplateEntry): string {
    const second = "Preview it, then approve it so the AI can use it.";
    const origin = template.origin;
    if (origin?.kind === "measured")
      return (
        "Measured from " +
        origin.layers +
        (origin.layers === 1 ? " layer in " : " layers in ") +
        origin.comp +
        ". " +
        second
      );
    if (origin?.kind === "imported") return "Imported from a file. " + second;
    return second;
  }
  function focusTemplateRow(panel: Item, file: string): void {
    const row = Array.from(panel.querySelectorAll("button")).find(
      (node) => node.getAttribute("data-template") === file
    );
    row?.focus();
  }
  function openTemplatesPage(panel: Item): void {
    openPage = "templates";
    const back = backRow("Templates", () => openSubmenu(panel, openMoreMenu));
    panel.appendChild(back);
    // Drafts wait at the top, then everything by name.
    const rank = (entry: TemplateEntry): number => (entry.status === "draft" ? 0 : 1);
    const templates = readTemplatesSafe()
      .slice()
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "en"));
    if (templates.length === 0) {
      panel.appendChild(make("p", "skills-empty", "No templates yet"));
      panel.appendChild(
        make("p", "skills-empty", "Select an animated layer and ask me to save it as a template.")
      );
    }
    for (const template of templates) {
      // The second line is the file's problem, a draft's waiting note or the summary.
      const draft = template.status === "draft";
      const line = template.problem ?? (draft ? "To approve" : template.summary);
      const node = make("button", "item template") as HTMLButtonElement;
      node.type = "button";
      node.setAttribute("role", "menuitem");
      node.setAttribute("data-template", template.file);
      node.title = line ? template.name + "\n" + line : template.name;
      node.appendChild(words(template.name, line, template.problem !== null || draft));
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        openSubmenu(panel, () => openTemplatePage(panel, template.id));
      });
      panel.appendChild(node);
    }
    panel.appendChild(rule());
    const actions = make("div", "menu-row");
    const importBtn = make("button", "pill", "Import…") as HTMLButtonElement;
    importBtn.type = "button";
    importBtn.disabled = templatesBusy() || !runner?.importTemplateFile;
    importBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      if (importBtn.disabled) return;
      host.pickTemplate((path) => importFrom(path));
    });
    const importFrom = (path: string): void => {
      let failure: string | null = null;
      try {
        const imported = runner?.importTemplateFile(path);
        // A new file under an old name has not been previewed.
        if (imported) previewedFiles.delete(imported.id + ".json");
      } catch (error) {
        failure = failureText("Could not import: ", error);
      }
      // The picker does not block the panel, so the page may have changed.
      if (openPage !== "templates") {
        if (failure !== null) flash(failure);
        return;
      }
      refill(panel, openTemplatesPage);
      if (failure !== null) note(panel, failure);
    };
    actions.appendChild(importBtn);
    panel.appendChild(actions);
    refreshTemplatesPage = () => refill(panel, openTemplatesPage);
    back.querySelector("button")?.focus();
  }
  function openTemplatePage(panel: Item, id: string, confirming = false, status = ""): void {
    const template = readTemplatesSafe().find((entry) => entry.id === id);
    if (template === undefined) {
      // Deleted or renamed while the page was open: back to the list.
      openTemplatesPage(panel);
      note(panel, "This template is no longer there.");
      return;
    }
    openPage = "template";
    const back = backRow(template.name, () => {
      openSubmenu(panel, openTemplatesPage);
      focusTemplateRow(panel, template.file);
    });
    panel.appendChild(back);
    if (template.problem !== null) {
      panel.appendChild(make("p", "menu-note warn", template.problem));
    } else {
      panel.appendChild(make("p", "page-text", template.summary));
      if (template.status === "draft")
        panel.appendChild(make("p", "page-text", draftLine(template)));
    }
    const expressionsOff =
      template.problem === null && template.usesExpressions && !readExpressionsSafe();
    if (expressionsOff) note(panel, "Turn on Allow expressions to use this template.");
    if (status) note(panel, status);
    const actions = make("div", "template-actions");
    const button = (label: string, className = "pill"): HTMLButtonElement => {
      const node = make("button", className, label) as HTMLButtonElement;
      node.type = "button";
      actions.appendChild(node);
      return node;
    };
    if (confirming) {
      panel.appendChild(make("p", "page-text", "Delete this template?"));
      const confirmBtn = button("Delete", "pill danger");
      confirmBtn.disabled = templatesBusy();
      confirmBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (confirmBtn.disabled) return;
        let failure: string | null = null;
        try {
          runner?.deleteTemplateFile(template.file);
          previewedFiles.delete(template.file);
        } catch (error) {
          failure = error instanceof Error ? error.message : String(error);
        }
        if (failure === null) {
          openSubmenu(panel, openTemplatesPage);
          return;
        }
        refill(panel, () => openTemplatePage(panel, template.id, true));
        note(panel, failure);
      });
      const cancelBtn = button("Cancel");
      cancelBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        openSubmenu(panel, () => openTemplatePage(panel, template.id));
      });
      panel.appendChild(actions);
      refreshTemplatesPage = () => refill(panel, () => openTemplatePage(panel, id, true));
      back.querySelector("button")?.focus();
      return;
    }
    const busy = templatesBusy();
    const draft = template.status === "draft";
    const previewed = previewedFiles.has(template.file);
    if (template.problem === null) {
      // A draft's Preview is the blue button until a preview ran, then Approve is.
      const previewBtn = button("Preview in AE", draft && previewed ? "pill" : "pill save");
      previewBtn.disabled = busy || expressionsOff;
      previewBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (previewBtn.disabled || previewBusy) return;
        previewBusy = true;
        refill(panel, () => openTemplatePage(panel, template.id, false, "Making preview…"));
        const token = menuToken;
        void host
          .previewTemplate(template.id)
          .then(
            (preview) => {
              previewedFiles.add(template.file);
              return preview.plans === 1
                ? "Preview comp opened. Ctrl+Z removes it."
                : "Preview comp opened. Ctrl+Z ×" + preview.plans + " removes it.";
            },
            (error: unknown) => reasonNote("Could not make the preview: ", error)
          )
          .then((text) => {
            previewBusy = false;
            if (menuToken !== token) {
              // The page changed mid-preview: refresh its buttons, write no result.
              if (openPage === "templates" || openPage === "template") refreshTemplatesPage?.();
              return;
            }
            refill(panel, () => openTemplatePage(panel, template.id, false, text));
            reveal(panel.querySelector(".template-actions"));
          });
      });
      if (draft) {
        const approveBtn = button("Approve", previewed ? "pill save" : "pill");
        approveBtn.disabled = busy || expressionsOff || !previewed;
        approveBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          if (approveBtn.disabled) return;
          let failure: string | null = null;
          try {
            runner?.approveTemplateFile(template.id);
          } catch (error) {
            failure = error instanceof Error ? error.message : String(error);
          }
          refill(panel, () => openTemplatePage(panel, template.id));
          if (failure !== null) note(panel, failure);
        });
      } else {
        const exportBtn = button("Export…");
        exportBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          const path = host.pickTemplateTarget(template.id);
          if (path === null) return;
          let failure: string | null = null;
          try {
            runner?.exportTemplateFile(template.id, path);
          } catch (error) {
            failure = reasonNote("Could not export: ", error);
          }
          note(panel, failure ?? "Exported.");
        });
      }
    }
    const deleteBtn = button("Delete", "pill danger");
    deleteBtn.disabled = busy;
    deleteBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      if (deleteBtn.disabled) return;
      openSubmenu(panel, () => openTemplatePage(panel, template.id, true));
      reveal(panel.querySelector(".template-actions"));
    });
    panel.appendChild(actions);
    refreshTemplatesPage = () => refill(panel, () => openTemplatePage(panel, id));
    back.querySelector("button")?.focus();
  }
  function openModels(): void {
    modelQuery = "";
    openMenu(el["settings-button"], el.popup, openModelMenu, false);
  }
  el["settings-button"].addEventListener("click", openModels);
  el["more-button"].addEventListener("click", () => {
    if (open?.button === el["more-button"]) closeMenu();
    else openSettings();
  });
  function openPlusMenu(panel: Item): void {
    choose(panel, item("image", "Reference image"), attachReference);
    choose(panel, item("render", "Current frame"), () => void attachContext("frame"));
    choose(panel, item("layers", "Selected layers"), () => void attachContext("layers"));
  }
  el["plus-button"].addEventListener("click", () =>
    openMenu(el["plus-button"], el.popup, openPlusMenu, false)
  );
  function rule(): Item {
    const node = make("div", "hr");
    node.setAttribute("role", "separator");
    return node;
  }
  // ---- Attachments: chips in the composer, context lines in the request text.
  let attachments: Attachment[] = [];
  function showAttachments(): void {
    el.attachments.replaceChildren();
    for (const attachment of attachments) {
      const chip = make("span", "chip");
      if (attachment.thumb) {
        const thumb = document.createElement("img");
        thumb.alt = "";
        thumb.src = attachment.thumb;
        chip.appendChild(thumb);
      }
      chip.appendChild(make("span", "text", attachment.label));
      const remove = withIcon(make("button"), "close") as HTMLButtonElement;
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove " + attachment.label);
      remove.addEventListener("click", () => {
        attachments = attachments.filter((other) => other !== attachment);
        showAttachments();
      });
      chip.appendChild(remove);
      el.attachments.appendChild(chip);
    }
    el.attachments.hidden = attachments.length === 0;
  }
  function attach(attachment: Attachment): void {
    attachments = attachments.filter((other) => other.key !== attachment.key).concat(attachment);
    showAttachments();
    input.focus();
  }
  function attachReference(): void {
    host.pickImage((path) =>
      attach({
        key: "reference",
        label: "Reference · " + path.replace(/^.*[\\/]/, ""),
        context: "Reference image (Windows path for ae_compare_frames): " + path
      })
    );
  }
  // Pasted or dropped images become the reference, saved to a temp file whose
  // Windows path ae_compare_frames can read.
  function attachImage(file: File | null): void {
    if (!file) return;
    const extension = file.type === "image/png" ? "png" : file.type === "image/jpeg" ? "jpg" : null;
    if (extension === null) return flash("Paste or drop a PNG or JPEG image.");
    if (file.size > MAX_IMAGE_BYTES) return flash("That image is larger than 50 MB.");
    const mine = nameGeneration;
    void file
      .arrayBuffer()
      .then((buffer) => {
        if (mine !== nameGeneration) return;
        const path = host.saveImage(new Uint8Array(buffer), extension);
        if (path === null) return flash("Could not save the image.");
        const reader = new FileReader();
        reader.onload = () => {
          if (mine !== nameGeneration) return;
          attach({
            key: "reference",
            label: file.name && file.name !== "image." + extension ? file.name : "Pasted image",
            context: "Reference image (Windows path for ae_compare_frames): " + path,
            thumb: typeof reader.result === "string" ? reader.result : undefined
          });
        };
        reader.onerror = () => {
          if (mine === nameGeneration) flash("Could not read the image.");
        };
        reader.readAsDataURL(file);
      })
      .catch(() => {
        if (mine === nameGeneration) flash("Could not read the image.");
      });
  }
  input.addEventListener("paste", (event) => {
    const list = (event as ClipboardEvent).clipboardData?.items;
    const items: DataTransferItem[] = [];
    for (let i = 0; list && i < list.length; i++) items.push(list[i]!);
    const image = items.find((entry) => entry.kind === "file" && entry.type.startsWith("image/"));
    if (!image) return;
    event.preventDefault();
    attachImage(image.getAsFile());
  });
  el.composer.addEventListener("dragover", (event) => {
    event.preventDefault();
    el.composer.classList.add("drop");
  });
  el.composer.addEventListener("dragleave", () => el.composer.classList.remove("drop"));
  el.composer.addEventListener("drop", (event) => {
    event.preventDefault();
    el.composer.classList.remove("drop");
    attachImage((event as DragEvent).dataTransfer?.files?.[0] ?? null);
  });
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  function flash(text: string): void {
    el["chat-note"].textContent = text;
    el["chat-note"].hidden = false;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      if (el["chat-note"].textContent === text && !chatOff) el["chat-note"].hidden = true;
    }, 4000);
  }
  async function attachContext(kind: "frame" | "layers"): Promise<void> {
    const mine = nameGeneration;
    const context = await host.panelContext(targetId);
    if (mine !== nameGeneration) return;
    if (context === null) return flash("After Effects is busy; try again in a moment.");
    const comp = context.comp;
    if (comp === null) return flash("Open a comp in After Effects first.");
    const where = 'comp "' + comp.name + '" (id ' + comp.id + ")";
    if (kind === "frame")
      return attach({
        key: "frame",
        label: "Frame " + comp.currentFrame,
        context: "Current frame: " + comp.currentFrame + " in " + where + "."
      });
    if (comp.selectedLayers.length === 0) return flash("Select layers in the timeline first.");
    const names = comp.selectedLayers.map((layer) => layer.name);
    attach({
      key: "layers",
      label: comp.selectedCount === 1 ? names[0]! : comp.selectedCount + " layers",
      context:
        "Selected layers in " +
        where +
        ", in click order: " +
        comp.selectedLayers
          .map((layer) => JSON.stringify(layer.name) + " (id " + layer.id + ")")
          .join(", ") +
        (comp.selectedCount > comp.selectedLayers.length
          ? " and " + (comp.selectedCount - comp.selectedLayers.length) + " more."
          : ".")
    });
  }

  // ---- Conversation rendering.
  interface Step {
    name: string;
    label: string;
    intent: string;
    state: "running" | "done" | "failed" | "retried" | "declined";
    reason: string;
    warnings: string[];
    images: string[];
    // Text the model wrote just before this call: shown with the step only.
    note: string;
    // A successful test run: it changed nothing in After Effects.
    dryRun?: boolean;
  }
  interface Change {
    compId: number;
    created: number[];
    changed: number[];
  }
  interface Footer {
    node: Item;
    changes: Change[];
    undo: number;
  }
  interface Turn {
    body: Item;
    activity: Item | null;
    steps: Step[];
    changes: Change[];
    undo: number;
    // Reply lines since the last tool call; a tool call turns them into its note.
    said: Item[];
    stopped: boolean;
  }
  let turn: Turn | null = null;
  let activeCompCard: { node: Item; setDisabled: (disabled: boolean) => void } | null = null;
  function retireCompCard(): void {
    if (!activeCompCard) return;
    activeCompCard.node.remove();
    activeCompCard = null;
  }
  function keepCompCardLast(t: Turn): void {
    if (activeCompCard && activeCompCard.node.parentNode === t.body)
      t.body.appendChild(activeCompCard.node);
  }
  function showCompChoices(matchComp: RunnerModule.CompChoiceMatch | null): void {
    retireCompCard();
    const t = currentTurn();
    const card = make("div", "comp-card");
    card.setAttribute("role", "region");
    card.setAttribute("aria-label", "New comp settings");

    let cardDisabled = (agent?.busy ?? false) || needsFirstKey();
    let chosenSize: string | null = null;
    let chosenFps: string | null = null;
    let chosenLength: string | null = null;
    const controls: (HTMLButtonElement | HTMLInputElement)[] = [];

    if (matchComp !== null) {
      const spec =
        matchComp.width +
        "×" +
        matchComp.height +
        ", " +
        fmtCompNum(matchComp.frameRate) +
        " fps, " +
        fmtCompNum(matchComp.durationSeconds) +
        " s";
      const sameLink = make(
        "button",
        "link same-link",
        "Same as " + matchComp.name + " (" + spec + ")"
      ) as HTMLButtonElement;
      sameLink.type = "button";
      sameLink.addEventListener("click", () => {
        if (sameLink.disabled) return;
        sendText("New comp: same as " + matchComp.name + " (" + spec + ")", false);
      });
      controls.push(sameLink);
      card.appendChild(sameLink);
    }

    const customBox = make("div", "comp-custom");
    customBox.hidden = true;
    const wInput = make("input", "field") as HTMLInputElement;
    wInput.type = "number";
    wInput.min = "4";
    wInput.max = "30000";
    wInput.step = "1";
    wInput.placeholder = "W";
    wInput.setAttribute("aria-label", "Width");
    const hInput = make("input", "field") as HTMLInputElement;
    hInput.type = "number";
    hInput.min = "4";
    hInput.max = "30000";
    hInput.step = "1";
    hInput.placeholder = "H";
    hInput.setAttribute("aria-label", "Height");
    customBox.appendChild(wInput);
    customBox.appendChild(make("span", "sep", "×"));
    customBox.appendChild(hInput);
    controls.push(wInput, hInput);

    const createBtn = make("button", "pill save create-btn", "Create comp") as HTMLButtonElement;
    createBtn.type = "button";
    createBtn.disabled = true;

    const syncCreate = (): void => {
      const customOk =
        chosenSize !== "custom" ||
        (validCustomDim(wInput.value) !== null && validCustomDim(hInput.value) !== null);
      createBtn.disabled =
        cardDisabled ||
        chosenSize === null ||
        chosenFps === null ||
        chosenLength === null ||
        !customOk;
    };

    wInput.addEventListener("input", syncCreate);
    hInput.addEventListener("input", syncCreate);

    const addRow = (
      title: string,
      entries: { label: string; value: string }[],
      onPick: (value: string) => void
    ): Item => {
      const row = make("div", "comp-row");
      row.appendChild(make("span", "comp-row-label", title));
      const group = make("div", "comp-pills");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", title);
      const buttons: HTMLButtonElement[] = [];
      for (const entry of entries) {
        const btn = make("button", "pill comp-pill", entry.label) as HTMLButtonElement;
        btn.type = "button";
        btn.setAttribute("aria-pressed", "false");
        btn.addEventListener("click", () => {
          if (btn.disabled) return;
          for (const other of buttons) {
            const on = other === btn;
            if (on) other.classList.add("on");
            else other.classList.remove("on");
            other.setAttribute("aria-pressed", String(on));
          }
          onPick(entry.value);
          syncCreate();
        });
        buttons.push(btn);
        controls.push(btn);
        group.appendChild(btn);
      }
      row.appendChild(group);
      card.appendChild(row);
      return row;
    };

    const sizeRow = addRow("Size", COMP_SIZES, (value) => {
      chosenSize = value;
      customBox.hidden = value !== "custom";
    });
    sizeRow.appendChild(customBox);

    addRow(
      "Frame rate",
      COMP_FPS.map((v) => ({ label: v, value: v })),
      (value) => {
        chosenFps = value;
      }
    );
    addRow(
      "Length",
      COMP_LENGTHS.map((v) => ({ label: v, value: v })),
      (value) => {
        chosenLength = value;
      }
    );

    const foot = make("div", "comp-foot");
    foot.appendChild(make("span", "hint", "Or type your own below"));
    foot.appendChild(make("span", "spacer"));
    createBtn.addEventListener("click", () => {
      if (createBtn.disabled) return;
      const sizeText =
        chosenSize === "custom"
          ? validCustomDim(wInput.value) + "×" + validCustomDim(hInput.value)
          : chosenSize!;
      sendText("New comp: " + sizeText + ", " + chosenFps + ", " + chosenLength, false);
    });
    foot.appendChild(createBtn);
    card.appendChild(foot);

    const setDisabled = (disabled: boolean): void => {
      cardDisabled = disabled;
      for (const control of controls) control.disabled = disabled;
      syncCreate();
    };
    setDisabled(cardDisabled);

    t.body.appendChild(card);
    activeCompCard = { node: card, setDisabled };
    scroll();
  }
  // Footers waiting for layer names, filled in when AE is idle.
  let footers: Footer[] = [];
  let contextTokens = 0;
  let live: Item | null = null;
  const pending = new Map<string, Step>();
  function scroll(): void {
    el.thread.scrollTop = el.thread.scrollHeight;
  }
  function showThread(): void {
    el.start.hidden = true;
    el.thread.hidden = false;
  }
  function chip(state: string, text: string): Item {
    const node = make("span", "chip " + state);
    node.appendChild(make("span", "text", text));
    return node;
  }
  function currentTurn(): Turn {
    if (turn) return turn;
    const li = make("li", "ai");
    const body = make("div", "ai-body");
    li.appendChild(body);
    el.thread.appendChild(li);
    turn = { body, activity: null, steps: [], changes: [], undo: 0, said: [], stopped: false };
    return turn;
  }
  function line(className: string, text: string): Item {
    const node = make("p", className, text);
    currentTurn().body.appendChild(node);
    scroll();
    return node;
  }
  // One activity line at the top of the turn: the live status with the elapsed
  // time, so a long think or a large plan never looks like a crash.
  let status: { text: Item; label: string; since: number } | null = null;
  let ticker: ReturnType<typeof setInterval> | null = null;
  function paintStatus(): void {
    if (!status) return;
    const seconds = Math.floor((Date.now() - status.since) / 1000);
    status.text.textContent = status.label + "…" + (seconds >= 3 ? " " + seconds + " s" : "");
  }
  function showStatus(label: string): void {
    const t = currentTurn();
    if (!status || !t.activity) {
      const row = make("p", "act");
      row.setAttribute("role", "status");
      row.appendChild(make("span", "dot"));
      const text = make("span", "text");
      row.appendChild(text);
      t.activity = make("div", "activity");
      t.activity.appendChild(row);
      t.body.appendChild(t.activity);
      status = { text, label, since: Date.now() };
    } else if (status.label !== label) {
      status.label = label;
      status.since = Date.now();
    }
    paintStatus();
    if (ticker === null) {
      ticker = setInterval(paintStatus, 1000);
      // DOM-stub tests run in Node; never keep the process alive.
      (ticker as unknown as { unref?: () => void }).unref?.();
    }
    scroll();
  }
  function stopStatus(): void {
    status = null;
    if (ticker !== null) clearInterval(ticker);
    ticker = null;
  }
  // "Inspected, applied 1 plan, checked 1 frame" from the turn's finished steps.
  function summary(steps: Step[]): string {
    const groups = new Map<string, number>();
    const add = (key: string, n = 1) => groups.set(key, (groups.get(key) ?? 0) + n);
    for (const step of steps) {
      if (step.state === "failed" || step.state === "retried") continue;
      // A declined plan is not an applied plan; it is named as not applied.
      if (step.state === "declined") {
        add("not applied");
        continue;
      }
      if (step.dryRun) add("dry run");
      else if (INSPECT_TOOLS.has(step.name)) add("inspect");
      else if (step.name === "ae_apply_plan") add("plan");
      else if (step.name === "ae_build_scene") add("scene");
      else if (step.name === "ae_render_frame" || step.name === "ae_compare_frames")
        add("frames", Math.max(step.images.length, 1));
      else if (step.name === "ae_read_skill" && step.intent !== "plan") add("used " + step.intent);
      else add(step.name, 0);
    }
    const parts: string[] = [];
    groups.forEach((n, key) => {
      if (key === "inspect") parts.push("inspected");
      else if (key === "plan") parts.push("applied " + n + (n === 1 ? " plan" : " plans"));
      else if (key === "dry run")
        parts.push(n === 1 ? "checked a plan" : "checked " + n + " plans");
      else if (key === "not applied") parts.push(n === 1 ? "not applied" : n + " not applied");
      else if (key === "scene") parts.push(n === 1 ? "built a scene" : "built " + n + " scenes");
      else if (key === "frames") parts.push("checked " + n + (n === 1 ? " frame" : " frames"));
      else if (key.startsWith("used ")) parts.push(key);
      else parts.push((TOOL_LABELS[key] ?? key).toLowerCase());
    });
    const text = parts.join(", ");
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  function stepNode(step: Step): Item {
    const node = make("div", "step " + step.state);
    const iconName: IconName =
      step.state === "failed"
        ? "warning"
        : step.state === "retried"
          ? "retry"
          : step.state === "declined"
            ? "close"
            : "check";
    const head = withIcon(make("div", "s"), iconName);
    head.appendChild(make("span", "text", step.label));
    node.appendChild(head);
    if (step.reason) node.appendChild(make("p", "r", step.reason));
    if (step.note) node.appendChild(make("p", "n", step.note));
    for (const warning of step.warnings) node.appendChild(make("p", "w", warning));
    for (const data of step.images) {
      const image = document.createElement("img");
      image.alt = "Rendered frame";
      image.src = "data:image/png;base64," + data;
      node.appendChild(image);
    }
    return node;
  }
  // The finished turn: a collapsed summary that expands to the steps.
  function finishActivity(t: Turn): void {
    const wrap = t.activity;
    t.activity = null;
    if (!wrap) return;
    if (t.steps.length === 0) {
      wrap.remove();
      return;
    }
    const failed = t.steps.find((step) => step.state === "failed");
    const retriedCount = t.steps.filter((step) => step.state === "retried").length;
    const text = failed ? failed.label : summary(t.steps);
    const toggle = make("button", "toggle") as HTMLButtonElement;
    toggle.type = "button";
    withIcon(toggle, failed ? "warning" : "check");
    toggle.appendChild(make("span", "text", text));
    if (!failed && retriedCount > 0)
      toggle.appendChild(make("span", "fixed", " · " + retriedCount + " fixed"));
    toggle.insertAdjacentHTML("beforeend", icon("caret"));
    const list = make("div", "steps");
    for (const step of t.steps) list.appendChild(stepNode(step));
    const show = (expanded: boolean): void => {
      toggle.setAttribute("aria-expanded", String(expanded));
      list.hidden = !expanded;
    };
    show(failed !== undefined);
    toggle.addEventListener("click", () => {
      show(toggle.getAttribute("aria-expanded") !== "true");
    });
    const row = make("p", failed ? "act failed" : "act done");
    row.appendChild(toggle);
    wrap.replaceChildren(row, list);
  }
  function endTurn(): void {
    stopStatus();
    const t = turn;
    turn = null;
    live = null;
    if (!t) return;
    finishActivity(t);
    keepCompCardLast(t);
    if (t.changes.length === 0 && t.undo === 0) return;
    const footer = { node: make("p", "foot"), changes: t.changes, undo: t.undo };
    t.body.appendChild(footer.node);
    paintFooter(footer, null);
    if (t.changes.length > 0) footers.push(footer);
  }
  type Named = { compId: number; id: number; name: string; created: boolean };
  // "Changed <names> · Ctrl+Z to undo"; a layer count while names are unknown.
  function paintFooter(footer: Footer, names: Named[] | null): void {
    const node = footer.node;
    node.replaceChildren();
    const span = (text: string) => node.appendChild(make("span", "", text));
    if (footer.changes.length > 0) {
      span("Changed ");
      if (names === null) {
        const count = new Set(
          footer.changes.flatMap((c) =>
            [...c.created, ...c.changed].map((id) => c.compId + ":" + id)
          )
        ).size;
        span(count + (count === 1 ? " layer" : " layers"));
      } else {
        names.slice(0, 5).forEach((entry, index) => {
          if (index > 0) span(", ");
          const link = make("button", "link", entry.name) as HTMLButtonElement;
          link.type = "button";
          link.title = "Select in After Effects";
          link.addEventListener("click", () => {
            void host.selectLayers(entry.compId, [entry.id]).then((ok) => {
              if (!ok) flash("After Effects is busy; try again in a moment.");
            });
          });
          node.appendChild(link);
          if (entry.created) span(" (new)");
        });
        if (names.length > 5) span(" +" + (names.length - 5) + " more");
      }
    }
    if (footer.undo > 0) {
      if (footer.changes.length > 0) span(" · ");
      span(footer.undo === 1 ? "Ctrl+Z to undo" : "Ctrl+Z ×" + footer.undo + " to undo");
    }
  }
  // Names as links that select the layer in AE.
  // Bumped by a new chat: lookups still running for the old thread are dropped.
  let nameGeneration = 0;
  async function nameChanges(): Promise<void> {
    const mine = nameGeneration;
    const waiting = footers;
    footers = [];
    for (const footer of waiting) {
      const names: Named[] = [];
      let busy = false;
      for (const change of footer.changes) {
        const all = [
          ...change.created,
          ...change.changed.filter((id) => !change.created.includes(id))
        ];
        const found = await host.layerNames(change.compId, all);
        if (mine !== nameGeneration) return;
        if (found === null) {
          busy = true;
          break;
        }
        for (const id of all)
          if (
            found[id] !== undefined &&
            !names.some((n) => n.compId === change.compId && n.id === id)
          )
            names.push({
              compId: change.compId,
              id,
              name: found[id]!,
              created: change.created.includes(id)
            });
      }
      // AE is busy: keep the footer for the next turn end.
      if (busy) footers.push(footer);
      else if (names.length > 0) paintFooter(footer, names);
    }
  }
  // From this size on, every message costs noticeably more: an amber dot on New chat.
  function showSize(): void {
    const long = contextTokens >= LONG_CHAT_TOKENS;
    if (long) el["new-chat"].classList.add("long-chat");
    else el["new-chat"].classList.remove("long-chat");
    const label = long ? LONG_LABEL : "New chat";
    el["new-chat"].setAttribute("aria-label", label);
    el["new-chat"].title = label;
  }
  let generation = 0;
  function onEvent(event: AgentEvent): void {
    if (event.type === "usage") {
      contextTokens = event.context;
      showSize();
    } else if (event.type === "activity") {
      if (event.kind === "thinking") showStatus("Thinking");
      else if (event.kind === "writing") showStatus("Writing");
      else showStatus(RUNNING_LABELS[event.tool ?? ""]?.[0] ?? "Preparing a step");
    } else if (event.type === "text-delta") {
      showStatus("Writing");
      if (!live) {
        live = line("reply", "");
        currentTurn().said.push(live);
        keepCompCardLast(currentTurn());
      }
      live.textContent += event.text;
      scroll();
    } else if (event.type === "assistant-text") {
      if (live) live.textContent = plain(event.text);
      else {
        currentTurn().said.push(line("reply", plain(event.text)));
        keepCompCardLast(currentTurn());
      }
      live = null;
    } else if (event.type === "comp-choices") {
      showCompChoices(event.matchComp);
    } else if (event.type === "tool-start") {
      live = null;
      // Text right before a tool call is progress, not the answer: keep it
      // with the step and out of the reply.
      const t = currentTurn();
      const note = t.said
        .map((node) => node.textContent ?? "")
        .join(" ")
        .trim();
      for (const node of t.said) node.remove();
      t.said = [];
      const intent = event.intent ?? "plan";
      const step: Step = {
        name: event.name,
        intent,
        label:
          event.name === "ae_apply_plan"
            ? "Applying · " + intent
            : event.name === "ae_read_skill" && event.intent
              ? "Read skill: " + event.intent
              : (TOOL_LABELS[event.name] ?? event.name),
        state: "running",
        reason: "",
        warnings: [],
        images: [],
        note
      };
      t.steps.push(step);
      pending.set(event.id, step);
      showStatus(RUNNING_LABELS[event.name]?.[1] ?? "Working");
    } else if (event.type === "tool-result") {
      const t = currentTurn();
      let step = pending.get(event.id);
      if (!step) {
        step = {
          name: event.name,
          intent: "plan",
          label: TOOL_LABELS[event.name] ?? event.name,
          state: "running",
          reason: "",
          warnings: [],
          images: [],
          note: ""
        };
        t.steps.push(step);
      }
      pending.delete(event.id);
      if (event.name === "ae_apply_plan") {
        const outcome = event.status;
        const declined = outcome === "declined";
        // The server sends a partial plan as an error too, but part of it is in the comp.
        const partial = outcome === "partial" && event.partialChanges !== false;
        const failed =
          !declined && !partial && (event.isError || (outcome !== null && outcome !== "ok"));
        step.dryRun = event.dryRun === true && !failed && !declined;
        step.state = declined ? "declined" : failed ? "failed" : "done";
        step.label =
          (declined
            ? "Not applied · "
            : failed
              ? "Not applied (" + (outcome ?? "error") + ") · "
              : partial
                ? "Partly applied · "
                : step.dryRun
                  ? "Checked · "
                  : "Applied · ") + step.intent;
        if (failed || (partial && event.isError)) {
          step.reason = formatFailureReason(
            event.errorCode,
            event.errorMessage,
            event.partialChanges
          );
        } else if (!declined && event.undoSteps > 0) {
          // A later successful apply in the same turn turns earlier failed
          // apply steps into retried steps (dry runs have undoSteps === 0).
          for (const earlier of t.steps) {
            if (
              earlier !== step &&
              earlier.name === "ae_apply_plan" &&
              earlier.state === "failed"
            ) {
              earlier.state = "retried";
              earlier.label = "Not applied · " + earlier.intent;
            }
          }
        }
        step.warnings = event.warnings
          .filter((warning) => warning.startsWith("Check:"))
          .map((warning) => warning.replace(/^Check: /, ""));
      } else {
        const declined = event.status === "declined";
        step.state = declined ? "declined" : event.isError ? "failed" : "done";
        if (declined) {
          // Skipped at the owner's Ask bar: not an error, nothing applied.
          step.label = "Not applied · " + step.intent;
        } else if (event.isError) {
          step.label = "Failed · " + step.label;
          step.reason = formatFailureReason(
            event.errorCode,
            event.errorMessage,
            event.partialChanges
          );
        } else if (event.dryRun === true) {
          step.dryRun = true;
          step.label = "Checked · " + step.label;
        } else {
          // A later successful call of the same tool in the same turn turns
          // earlier failed steps of that tool into retried steps.
          for (const earlier of t.steps) {
            if (earlier !== step && earlier.name === step.name && earlier.state === "failed") {
              earlier.state = "retried";
            }
          }
        }
      }
      step.images = event.images;
      t.undo += event.undoSteps;
      if (
        event.compId !== null &&
        new Set([...event.createdLayerIds, ...event.changedLayerIds]).size > 0
      )
        t.changes.push({
          compId: event.compId,
          created: event.createdLayerIds,
          changed: event.changedLayerIds
        });
      showStatus("Thinking");
      scroll();
    } else if (event.type === "turn-end") {
      if (!event.ok && !turn?.stopped) line("error", capTurnError(event.error ?? ""));
      // Steps that never got a result (Stop, crash) must not spin forever.
      // A plan may still have finished in AE, so say "not finished", not "failed".
      for (const step of pending.values()) {
        step.state = "failed";
        step.label = "Not finished · " + (step.name === "ae_apply_plan" ? step.intent : step.label);
      }
      pending.clear();
      endTurn();
      setBusy(false);
      if (applyModelAfterTurn) {
        applyStoredApiModel();
        showModel();
      }
      void refreshComps().then(nameChanges);
    } else if (event.type === "exit" && event.code !== 0 && event.code !== null && event.detail)
      line("error", "The assistant exited: " + event.detail.slice(-300));
  }

  // ---- Ask before applying (option 2B): the pending Apply/Skip bar on the
  // composer card. The queue lives in the runner module (approval.ts).
  let approvalId: string | null = null;
  let approvalTool: string | null = null;
  function approvalQuestion(request: RunnerModule.ApprovalRequest): string {
    const n = request.changes;
    if (request.tool === "ae_build_scene")
      return n === 1 ? "Build 1 element?" : "Build " + n + " elements?";
    return n === 1 ? "Apply 1 change?" : "Apply " + n + " changes?";
  }
  function showApproval(pending: RunnerModule.PendingApproval | null): void {
    if (pending === null) {
      approvalId = null;
      approvalTool = null;
      el.approval.hidden = true;
      return;
    }
    if (approvalId !== pending.id) {
      // A new request: the plan's intent as a normal text line in the turn.
      approvalId = pending.id;
      approvalTool = pending.request.tool;
      line("reply", pending.request.intent);
    }
    el["approval-text"].textContent = approvalQuestion(pending.request);
    el.approval.hidden = false;
    showStatus("Waiting for you");
    // Focus Apply only when nothing else in the panel has focus.
    const active = document.activeElement as Node | null | undefined;
    if (active === null || active === undefined || active === document.body)
      (el["approval-apply"] as HTMLButtonElement).focus();
    scroll();
  }
  function answerCurrent(apply: boolean): void {
    const id = approvalId;
    if (id === null) return;
    if (apply && approvalTool !== null) showStatus(RUNNING_LABELS[approvalTool]?.[1] ?? "Working");
    runner?.answerApproval?.(id, apply);
  }
  el["approval-skip"].addEventListener("click", () => answerCurrent(false));
  el["approval-apply"].addEventListener("click", () => answerCurrent(true));

  // ---- Agent lifecycle.
  let runner: typeof RunnerModule | null = null;
  let agent: RunnerModule.Agent | null = null;
  let chatOff = false;
  let reported: string | null = null;
  function stored(key: string, allowed: [string, ...string[]][]): string | null {
    try {
      const value = options.storage?.getItem(key) ?? null;
      return allowed.some(([id]) => id === value) ? value : null;
    } catch {
      return null;
    }
  }
  function storedAny(key: string): string | null {
    try {
      return options.storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }
  function remember(key: string, value: string | null): void {
    try {
      options.storage?.setItem(key, value ?? "");
    } catch {
      // Not remembered for the next panel session.
    }
  }
  // The provider's model list for this panel session (Stage 18): fetched once
  // per session and again after a switch to the API key backend.
  let modelList: RunnerModule.ModelList | null = null;
  let modelsLoading = false;
  // The ChatGPT model list (Stage 2): loaded once per sign-in, never for
  // another backend.
  let codexModelList: RunnerModule.CodexModelList | null = null;
  let codexModelsLoading = false;
  function refreshOpenModelMenu(): void {
    const backend = agent?.backend ?? "subscription";
    if (
      open?.panel === el.popup &&
      openPage === "model" &&
      (backend === "api" || backend === "chatgpt")
    ) {
      refill(el.popup, openModelMenu);
    }
  }
  function ensureModels(): void {
    if (modelList !== null || modelsLoading) return;
    if (!runner || agentConfig === null) return;
    if ((agent?.backend ?? "subscription") !== "api") return;
    modelsLoading = true;
    runner
      .listModels()
      .then((list) => {
        modelsLoading = false;
        modelList = list;
        applyStoredApiModel();
        showModel();
        refreshOpenModelMenu();
      })
      .catch(() => {
        modelsLoading = false;
        modelList = {
          provider: null,
          label: null,
          models: [],
          defaultModel: null,
          images: false,
          error: "Could not list the models."
        };
        showModel();
        refreshOpenModelMenu();
      });
  }
  // The provider of the list, else of the key file (no list yet, or it failed).
  function apiProvider(): string | null {
    return modelList?.provider ?? readKeyStatusSafe().provider;
  }
  // The remembered ChatGPT model, while it still looks like a model id.
  function storedCodexModel(): string | null {
    const saved = storedAny(CODEX_MODEL_KEY);
    return saved !== null && validModelId(saved) ? saved : null;
  }
  function ensureCodexModels(): void {
    if (codexModelList !== null || codexModelsLoading) return;
    const list = runner?.codexModels;
    if (!list || agentConfig === null) return;
    if ((agent?.backend ?? "subscription") !== "chatgpt") return;
    codexModelsLoading = true;
    list(agentConfig)
      .then((result) => {
        codexModelsLoading = false;
        codexModelList = result;
        applyStoredCodexModel();
        showModel();
        refreshOpenModelMenu();
      })
      .catch(() => {
        codexModelsLoading = false;
        codexModelList = { models: [], error: "Could not list the models." };
        showModel();
        refreshOpenModelMenu();
      });
  }
  // The remembered API model for a provider. Only a list that loaded can say the
  // provider no longer has it (Anthropic: whether it still accepts it).
  function storedApiModel(provider: string): string | null {
    const saved = storedAny(API_MODEL_KEY + provider);
    if (saved === null || !validModelId(saved)) return null;
    if (provider === "anthropic") return knownClaudeModel(saved) ? saved : null;
    if (modelList === null || modelList.error) return saved;
    return modelList.models.includes(saved) ? saved : null;
  }
  // The API model is remembered per provider; without one the key-file default
  // applies, never the model of the provider before.
  let applyModelAfterTurn = false;
  function applyStoredApiModel(): void {
    applyModelAfterTurn = false;
    if ((agent?.backend ?? "subscription") !== "api") return;
    const provider = apiProvider();
    if (provider === null) return;
    try {
      agent?.setModel(storedApiModel(provider) ?? modelList?.defaultModel ?? null);
    } catch {
      // Busy: tried again when the reply ends.
      applyModelAfterTurn = true;
    }
    if (modelList !== null) reconcileEffort();
  }
  // The remembered ChatGPT model applies before the list arrives; once the
  // list has loaded, an unknown one is dropped for the default model.
  function applyStoredCodexModel(): void {
    if ((agent?.backend ?? "subscription") !== "chatgpt") return;
    const saved = storedCodexModel();
    const list = codexModelList;
    let next = saved;
    if (list !== null && !list.error) {
      const known = saved !== null && list.models.some((model) => model.id === saved);
      if (!known) next = list.models.find((model) => model.isDefault)?.id ?? null;
    }
    if (next !== (agent?.model ?? null)) {
      try {
        agent?.setModel(next);
      } catch {
        // Busy: the choice stays remembered and applies next time.
      }
    }
    // Only a dropped choice is forgotten; the default is not remembered.
    if (next !== saved && saved !== null) remember(CODEX_MODEL_KEY, next);
    reconcileEffort();
  }
  // Other providers' ids on the pill: the part after the last "/", cut short.
  function shortModelId(id: string): string {
    const base = id.split("/").pop() ?? id;
    return base.length > 24 ? base.slice(0, 24) + "…" : base;
  }
  // "Model · Level": the chosen model, else the one the assistant reported.
  function showModel(): void {
    const backend = agent?.backend ?? "subscription";
    const name = modelDisplayName();
    const levels = currentThinkingLevels();
    const level = EFFORTS.find(([id]) => id === agent?.effort && levels.includes(id));
    // The level is its own part: a narrow panel shows only the model's name.
    el["settings-label"].textContent = name;
    if (level) el["settings-label"].appendChild(make("span", "level", " · " + level[1]));
    el["settings-key"].hidden = backend !== "api";
    el["settings-button"].title =
      "Model: " +
      name +
      (level ? ", thinking: " + level[1] : "") +
      (backend === "api" ? ", API key" : "");
    showAsk();
  }
  function needsFirstKey(): boolean {
    if (chatOff) return false;
    const backend = agent?.backend ?? "subscription";
    return backend === "api" && !readKeyStatusSafe().hasKey;
  }
  let showingKeyCard = false;
  function syncStartScreen(): void {
    const first = needsFirstKey();
    if (first && el.thread.hidden) {
      showingKeyCard = true;
      el.start.replaceChildren();
      const card = make("div", "start-card");
      const title = make("h1", "", "Add an API key");
      card.appendChild(title);
      const wrap = make("div");
      card.appendChild(wrap);
      el.start.appendChild(card);
      buildKeyForm(wrap, {
        initialProvider: "mistral",
        initialUrl: "",
        hasSavedKey: false,
        canRemove: false,
        // The list replaces the form inside the card, as on the settings
        // key page, instead of the composer menu covering the form.
        onOpenProviders: (current, onPick) => {
          const list = make("div", "provider-list");
          openProvidersPage(list, current, (chosen) => {
            card.replaceChildren(title, wrap);
            onPick(chosen);
          });
          card.replaceChildren(title, list);
        },
        onSaved: () => syncStartScreen()
      });
      (el.send as HTMLButtonElement).disabled = true;
      input.disabled = true;
    } else {
      if (showingKeyCard) {
        showingKeyCard = false;
        el.start.replaceChildren();
        const h1 = make("h1", "", "");
        h1.id = "headline";
        el.start.appendChild(h1);
        el.headline = h1;
      }
      showComp();
      if (!chatOff && !(agent?.busy ?? false) && !first) {
        (el.send as HTMLButtonElement).disabled = false;
        input.disabled = false;
      } else if (first) {
        (el.send as HTMLButtonElement).disabled = true;
        input.disabled = true;
      }
    }
  }
  let agentConfig: ReturnType<typeof RunnerModule.readAgentConfig> | null = null;
  function createAgent(): void {
    const mine = ++generation;
    let config: RunnerModule.AgentConfig;
    try {
      config = runner!.readAgentConfig(extensionPath);
    } catch {
      // Missing, unreadable or invalid agent.json: fall back to API-key-only
      // mode (subscription backend disabled).
      config = { schemaVersion: 1, model: null };
    }
    const nativeClaude = runner!.detectNativeClaude?.() ?? null;
    const nativeCodex = runner!.detectNativeCodex?.() ?? null;
    agentConfig = {
      ...config,
      extensionPath,
      ...(nativeClaude ? { nativeClaude } : {}),
      ...(nativeCodex ? { nativeCodex } : {})
    };
    const subscriptionAvailable = runner!.hasSubscriptionBackend(agentConfig);
    const model = stored(MODEL_KEY, MODELS),
      effort = stored(EFFORT_KEY, EFFORTS),
      // stored() only answers with an id of BACKENDS.
      remembered = stored(BACKEND_KEY, BACKENDS) as RunnerModule.Backend | null;
    // A remembered plan whose client is missing falls back like today; the
    // ChatGPT plan needs Codex.
    const backend: RunnerModule.Backend | null =
      remembered === "chatgpt" && codexModeOf() === null
        ? null
        : remembered === "subscription" && !subscriptionAvailable
          ? null
          : remembered;
    const active: RunnerModule.Backend =
      backend ?? (subscriptionAvailable ? "subscription" : "api");
    const api = active === "api";
    const chatgpt = active === "chatgpt";
    // The API backend starts on the remembered (or default) model of the
    // current provider, also before its list has arrived.
    const provider = api ? apiProvider() : null;
    const apiModel =
      provider !== null
        ? (storedApiModel(provider) ?? modelList?.defaultModel ?? undefined)
        : undefined;
    const codexModel = chatgpt ? storedCodexModel() : null;
    agent = runner!.createAgent(
      {
        ...agentConfig,
        ...(model === null ? {} : { model }),
        ...(effort === null ? {} : { effort }),
        ...(active === "subscription" ? {} : { backend: active }),
        ...(apiModel == null ? {} : { apiModel }),
        ...(codexModel === null ? {} : { codexModel })
      },
      (event) => {
        if (mine !== generation) return;
        if (event.type === "started") {
          reported = event.model;
          showModel();
        } else onEvent(event);
      },
      undefined,
      undefined,
      {
        ...(options.isMcpHttpReady ? { isMcpHttpReady: options.isMcpHttpReady } : {}),
        ...(options.isBridgeReady ? { isBridgeReady: options.isBridgeReady } : {}),
        resolveComp
      }
    );
    if (!api || modelList !== null) reconcileEffort();
    showModel();
    syncStartScreen();
    if (api) ensureModels();
    else if (chatgpt) ensureCodexModels();
  }
  function reconcileEffort(): void {
    // The ChatGPT levels come from the model list: there is nothing to
    // reconcile against until it has loaded without an error.
    if (
      (agent?.backend ?? "subscription") === "chatgpt" &&
      (codexModelList === null || codexModelList.error)
    )
      return;
    const levels = currentThinkingLevels();
    const current = agent?.effort ?? null;
    if (current !== null && !levels.includes(current as ThinkingLevel)) {
      try {
        agent?.setEffort(null);
        remember(EFFORT_KEY, null);
      } catch {
        // Busy: keep going; UI and request still gate on levels.
      }
    }
  }
  function setModel(model: string): void {
    try {
      agent?.setModel(model);
      const backend = agent?.backend ?? "subscription";
      if (backend === "api") {
        const provider = apiProvider();
        if (provider !== null) remember(API_MODEL_KEY + provider, model);
      } else if (backend === "chatgpt") remember(CODEX_MODEL_KEY, model);
      else remember(MODEL_KEY, model);
      reconcileEffort();
    } catch (error) {
      flash(error instanceof Error ? error.message : "Could not change the model.");
    }
    showModel();
  }
  function setEffort(effort: string | null): void {
    try {
      agent?.setEffort(effort);
      remember(EFFORT_KEY, effort);
    } catch (error) {
      flash(error instanceof Error ? error.message : "Could not change thinking.");
    }
    showModel();
  }
  // A new backend cannot read the other's conversation: the thread starts over.
  // A list that was just fetched to check a new key is not fetched again.
  function setBackend(backend: string, freshList = false): void {
    if (backend === (agent?.backend ?? "subscription")) return;
    try {
      agent?.setBackend(backend as RunnerModule.Backend);
      remember(BACKEND_KEY, backend);
    } catch (error) {
      flash(error instanceof Error ? error.message : "Could not switch the account.");
      return;
    }
    reported = null;
    if (el.thread.children.length > 0) resetThread();
    // A fresh list on every switch to API key: the key file may have changed
    // (npm run panel:api-key) or the last attempt failed.
    if (backend === "api" && !modelsLoading && !freshList) modelList = null;
    if (backend === "api") applyStoredApiModel();
    else if (backend === "chatgpt") {
      // A list that failed is asked for again on the next switch.
      if (codexModelList?.error) codexModelList = null;
      applyStoredCodexModel();
      ensureCodexModels();
    } else reconcileEffort();
    showModel();
    syncStartScreen();
    if (backend === "api") ensureModels();
  }
  function setBusy(busy: boolean): void {
    el.send.hidden = busy;
    el.stop.hidden = !busy;
    input.disabled = busy || needsFirstKey();
    activeCompCard?.setDisabled(busy || needsFirstKey());
    // The Templates pages disable their buttons while the AI replies.
    if (openPage === "templates" || openPage === "template") refreshTemplatesPage?.();
    const active = (document.activeElement as Node | null | undefined) ?? null;
    const inPopup =
      open !== null ||
      (active !== null &&
        [el.popup, el["comp-menu"], el["more-menu"]].some((menu) => menu.contains(active)));
    if (!busy && !input.disabled && !inPopup) input.focus();
  }
  function resetThread(): void {
    // A waiting Apply/Skip settles as skipped and the bar disappears.
    if (runner?.answerApproval) answerCurrent(false);
    else showApproval(null);
    nameGeneration++;
    pending.clear();
    stopStatus();
    retireCompCard();
    footers = [];
    contextTokens = 0;
    showSize();
    turn = null;
    live = null;
    el.thread.replaceChildren();
    el.thread.hidden = true;
    el.start.hidden = false;
    attachments = [];
    showAttachments();
    setBusy(false);
    void refreshComps();
  }
  function newConversation(): void {
    if (chatOff) return;
    agent?.dispose();
    resetThread();
    createAgent();
  }
  function sendText(rawText: string, fromComposer = false): void {
    const text = rawText.trim();
    if (!text || !agent || agent.busy || needsFirstKey()) return;
    closeMenu();
    retireCompCard();
    const context: string[] = [];
    if (fromComposer) {
      const comp = target();
      if (targetId !== null && comp)
        context.push('Target comp: "' + comp.name + '" (id ' + comp.id + ").");
      for (const attachment of attachments) context.push(attachment.context);
    }
    showThread();
    endTurn();
    const bubble = make("li", "me", text);
    if (fromComposer && attachments.length > 0) {
      const chips = make("div", "chips");
      for (const attachment of attachments) chips.appendChild(chip("", attachment.label));
      bubble.appendChild(chips);
    }
    el.thread.appendChild(bubble);
    scroll();
    if (fromComposer) {
      input.value = "";
      attachments = [];
      showAttachments();
    }
    setBusy(true);
    showStatus("Starting");
    try {
      agent.send(context.length > 0 ? text + "\n\n" + context.join("\n") : text);
    } catch (error) {
      line("error", error instanceof Error ? error.message : "Could not send the message.");
      endTurn();
      setBusy(false);
    }
  }
  function submit(): void {
    sendText(input.value, true);
  }
  // ---- Slash commands.
  // Quiet ones have a place in the menus: a bare "/" leaves them out, typing
  // their name still finds them.
  interface SlashCmd {
    cmd: string;
    hint: () => string;
    run: () => void;
    quiet?: boolean;
  }
  const SLASH_COMMANDS: SlashCmd[] = [
    { cmd: "/model", hint: modelDisplayName, run: openModels },
    {
      cmd: "/thinking",
      hint: () => {
        const levels = currentThinkingLevels();
        if (levels.length === 0) return "Not supported by this model";
        const active = EFFORTS.find(([id]) => id === agent?.effort && levels.includes(id));
        return active ? active[1] : "Default";
      },
      run: openModels
    },
    {
      cmd: "/ask",
      hint: () => wslNote() || (readAskSafe() ? "On" : "Off"),
      run: () => {
        if (wslSubscription()) return;
        try {
          saveAskSafe(!readAskSafe());
        } catch (error) {
          flash(error instanceof Error ? error.message : String(error));
        }
      }
    },
    { cmd: "/frame", hint: () => "", run: () => void attachContext("frame") },
    { cmd: "/layers", hint: () => "", run: () => void attachContext("layers") },
    {
      cmd: "/comp",
      hint: () => target()?.name ?? "Active comp",
      run: () => el["comp-button"].click()
    },
    { cmd: "/new", hint: () => "", run: newConversation },
    { cmd: "/settings", hint: () => "", run: openSettings },
    { cmd: "/account", hint: accountName, run: () => openMore(openAccountPage), quiet: true },
    { cmd: "/backend", hint: accountName, run: () => openMore(openAccountPage), quiet: true },
    {
      cmd: "/key",
      hint: () => {
        const ks = readKeyStatusSafe();
        return ks.hasKey && ks.label ? ks.label : "No key";
      },
      run: () => openMore(openKeyPage),
      quiet: true
    },
    {
      cmd: "/instructions",
      hint: () => (readInstructionsSafe() ? "On" : "Off"),
      run: () => openMore(openInstructionsPage),
      quiet: true
    },
    { cmd: "/skills", hint: skillsHint, run: () => openMore(openSkillsPage), quiet: true },
    {
      cmd: "/templates",
      hint: templatesHint,
      run: () => openMore(openTemplatesPage),
      quiet: true
    },
    {
      cmd: "/expressions",
      hint: () => (readExpressionsSafe() ? "On" : "Off"),
      run: openSettings,
      quiet: true
    }
  ];
  function highlightSlash(index: number): void {
    if (slashActions.length === 0) return;
    slashIndex = ((index % slashActions.length) + slashActions.length) % slashActions.length;
    slashActions.forEach((entry, i) => {
      if (i === slashIndex) entry.node.classList.add("on");
      else entry.node.classList.remove("on");
    });
  }
  function updateSlashPopup(): void {
    const raw = input.value;
    if (!raw.startsWith("/") || input.disabled) {
      if (slashOpen) closeMenu();
      return;
    }
    const lower = raw.toLowerCase();
    // "/thinking " or "/thinking <prefix>" shows the model's levels directly.
    if (lower.startsWith("/thinking ")) {
      const arg = lower.slice("/thinking ".length).trim();
      const levels = currentThinkingLevels();
      const matching = levels.filter(
        (lv) => !arg || THINKING_LABELS[lv].toLowerCase().startsWith(arg) || lv.startsWith(arg)
      );
      if (matching.length === 0) {
        if (slashOpen) closeMenu();
        return;
      }
      openMenu(
        el["settings-button"],
        el.popup,
        (panel) => {
          slashActions = matching.map((lv) => {
            const node = item(null, THINKING_LABELS[lv]);
            const run = () => setEffort(lv);
            node.addEventListener("click", (event) => {
              event.stopPropagation();
              input.value = "";
              closeMenu();
              run();
            });
            panel.appendChild(node);
            return { node, run };
          });
          slashOpen = true;
          const activeIdx = matching.findIndex((lv) => lv === agent?.effort);
          highlightSlash(activeIdx >= 0 ? activeIdx : 0);
        },
        false,
        true
      );
      return;
    }
    if (raw.includes(" ") || raw.includes("\n")) {
      if (slashOpen) closeMenu();
      return;
    }
    const matching = SLASH_COMMANDS.filter(
      (c) => c.cmd.startsWith(lower) && (lower !== "/" || !c.quiet)
    );
    if (matching.length === 0) {
      if (slashOpen) closeMenu();
      return;
    }
    openMenu(
      el["settings-button"],
      el.popup,
      (panel) => {
        slashActions = matching.map((c) => {
          const btn = make("button", "item cmd") as HTMLButtonElement;
          btn.type = "button";
          btn.setAttribute("role", "menuitem");
          btn.appendChild(make("span", "cmd-name", c.cmd));
          btn.appendChild(make("span", "label", ""));
          const h = c.hint();
          if (h) btn.appendChild(make("span", "hint", h));
          const run = () => c.run();
          btn.addEventListener("click", (event) => {
            event.stopPropagation();
            input.value = "";
            closeMenu();
            run();
          });
          panel.appendChild(btn);
          return { node: btn, run };
        });
        slashOpen = true;
        highlightSlash(0);
      },
      false,
      true
    );
  }
  input.addEventListener("input", updateSlashPopup);
  el.composer.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });
  input.addEventListener("keydown", (event) => {
    if (slashOpen && slashActions.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        highlightSlash(slashIndex + 1);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        highlightSlash(slashIndex - 1);
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        const chosen = slashActions[slashIndex];
        input.value = "";
        closeMenu();
        chosen?.run();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu();
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  });
  el.stop.addEventListener("click", () => {
    const t = currentTurn();
    if (t.stopped) return;
    t.stopped = true;
    // A waiting Apply/Skip settles as skipped and the bar disappears.
    if (runner?.answerApproval) answerCurrent(false);
    else showApproval(null);
    agent?.cancel();
    line("stopped", "Stopped. A plan already sent to After Effects still completes there.");
  });
  window.addEventListener("beforeunload", () => agent?.dispose());

  showComp();
  try {
    runner = requireNode(extensionPath + "/agent/runner.cjs") as typeof RunnerModule;
    // The shared approval queue (approval.ts): show the Apply/Skip bar.
    runner.onApproval?.(showApproval);
    createAgent();
  } catch (error) {
    chatOff = true;
    el["chat-note"].textContent =
      "Chat is off: " + (error instanceof Error ? error.message : "the agent could not start.");
    el["chat-note"].hidden = false;
    for (const id of ["send", "plus-button", "settings-button", "more-button"] as const)
      (el[id] as HTMLButtonElement).disabled = true;
    input.disabled = true;
  }
  return {
    connection(kind) {
      if (kind !== "ok" && kind !== "error") return;
      void refreshComps();
    }
  };
}
