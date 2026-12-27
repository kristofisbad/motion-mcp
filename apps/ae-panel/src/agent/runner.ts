// Panel agent runner (Stage 6, D7; Stage 19, D38): drives headless Claude Code
// in WSL on the subscription backend and the in-panel API agent on the API-key
// backend, turning their stream-json output into events. Loaded by the panel
// UI through CEP Node (mixed context); bundled for node16.
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { listCoveredOwnerActions, type TemplateFile } from "@motion-mcp/contracts";
import {
  askBeforeApplying,
  approveTemplate,
  deleteTemplate,
  enabledSkills,
  ensureSkillsFolder,
  exportTemplate,
  expressionsEnabled,
  importTemplate,
  listLibraryTemplates,
  listSkills,
  readLibraryTemplate,
  setSkillOn,
  userPaths,
  writeAskSetting,
  writeExpressionsSetting,
  wslExe,
  type LibraryTemplate,
  type SkillPaths,
  type TemplatePaths,
  type UserSkill
} from "@motion-mcp/core";
import { writeKeyFileAtomically } from "../../../../scripts/lib/api-key-path.mjs";
import { CLAUDE_MODELS, knownClaudeModel } from "../../../../scripts/lib/claude-models.mjs";
// Pure data plus function bodies at load (no Node 17+ API runs at import), so
// the CEP node16 bundle can share the model-id rule with the agent process.
import {
  PROVIDERS,
  normalizeBaseUrl,
  parseKeyFile,
  sameServer,
  serializeKeyFile,
  validKey,
  validModelId,
  type KeyConfig,
  type ProviderId
} from "../../../../scripts/lib/api-providers.mjs";
import { readPairing } from "../bridge/embedded";
import { openApprovalTurn } from "./approval";
import {
  inPanelSpawn,
  type CompChoiceMatch,
  type InPanelSpawnOptions,
  type ResolveComp
} from "./api-host";
import { listModelsForKeyFile } from "./api-session";
import {
  buildNativeMcpConfig,
  detectNativeClaude,
  isValidNativeClaudePath,
  prepareNativeClaudeFiles,
  type DetectOptions,
  type NativePrepFs
} from "./claude-detect";
import {
  formatUserInstructions,
  readUserInstructions,
  writeUserInstructions
} from "./instructions";
import {
  codexAccount as codexAccountOf,
  codexLogin as codexLoginOf,
  codexLogout as codexLogoutOf,
  codexMode,
  codexModels as codexModelsOf,
  codexServer,
  CODEX_CLIENT_VERSION,
  type CodexAccount,
  type CodexLogin,
  type CodexModelList
} from "./codex-backend";
import { codexChild } from "./codex-child";
import { detectNativeCodex } from "./codex-detect";
import { readModelCaps } from "./model-caps";
import {
  ALL_THINKING_LEVELS,
  ANTHROPIC_THINKING_LEVELS,
  type ModelCaps,
  type ThinkingLevel
} from "./thinking";

export {
  PROVIDERS,
  buildNativeMcpConfig,
  codexMode,
  detectNativeClaude,
  detectNativeCodex,
  isValidNativeClaudePath,
  normalizeBaseUrl,
  prepareNativeClaudeFiles,
  validKey,
  type CodexAccount,
  type CodexLogin,
  type CodexModelList,
  type CompChoiceMatch,
  type DetectOptions,
  type NativePrepFs,
  type ProviderId,
  type ResolveComp
};
// The panel UI reaches the shared approval queue through this module (the UI
// bundle and the Node bundles are separate files with separate module copies;
// approval.ts keeps one state on globalThis for the whole panel process).
export {
  answerApproval,
  onApproval,
  type ApprovalListener,
  type ApprovalRequest,
  type PendingApproval
} from "./approval";

export interface AgentConfig {
  schemaVersion: 1;
  // Panel extension folder (to read pairing.json for the in-panel API agent).
  extensionPath?: string;
  // Detected native Claude Code binary (Windows/macOS); chosen at chat start,
  // never stored in agent.json.
  nativeClaude?: string;
  // WSL paths written by the panel installer for Claude Code; absent in
  // standalone installs, which offer only the API-key backend (unless native
  // Claude Code is detected).
  claude?: string;
  mcpConfig?: string;
  workdir?: string;
  // Codex for the ChatGPT backend (Stage 2): the detected native binary
  // (never stored in agent.json), or the WSL paths written by the installer.
  nativeCodex?: string;
  codex?: string;
  codexHome?: string;
  // The ChatGPT backend's chosen model, chosen in the panel like apiModel.
  codexModel?: string | null;
  model: string | null;
  // API-key backend's chosen model (Stage 18): any valid model id, kept apart
  // from the subscription model so switching backends keeps each choice.
  // Chosen in the panel, never stored in agent.json.
  apiModel?: string | null;
  // Claude Code --effort (thinking); absent in older agent.json files.
  effort?: string | null;
  // Unused legacy fields from older agent.json files (accepted on read).
  node?: string;
  apiAgent?: string;
  // Chosen in the panel, never stored in agent.json.
  backend?: Backend;
}
// subscription: Claude Code; chatgpt: Codex; api: the in-panel API-key agent.
export type Backend = "subscription" | "chatgpt" | "api";
export type AgentEvent =
  // model: the model Claude Code reports for the session, when it does;
  // provider: the key file's provider id (system/init), when it sends one.
  | {
      type: "started";
      sessionId: string;
      model: string | null;
      provider: string | null;
    }
  // What the model is doing right now, so the panel never looks stalled:
  // thinking (also while waiting for the model), writing a reply, or writing
  // a tool call (tool names the tool before its input finishes streaming).
  | { type: "activity"; kind: "thinking" | "writing" | "tool"; tool: string | null }
  // Tokens the model read for this request: how big the conversation is.
  | { type: "usage"; context: number }
  | { type: "text-delta"; text: string }
  | { type: "assistant-text"; text: string }
  | { type: "tool-start"; id: string; name: string; intent: string | null }
  | {
      type: "tool-result";
      id: string;
      name: string;
      isError: boolean;
      status: string | null;
      warnings: string[];
      images: string[];
      // Plan and scene results: the comp, layers made or changed, undo steps.
      compId: number | null;
      createdLayerIds: number[];
      changedLayerIds: number[];
      undoSteps: number;
      // A test run of a plan or scene: nothing changed in After Effects.
      dryRun?: boolean;
      // Bounded error details from result.error (or plain text on error).
      errorCode?: string | null;
      errorMessage?: string | null;
      partialChanges?: boolean | null;
    }
  | { type: "comp-choices"; matchComp: CompChoiceMatch | null }
  | { type: "turn-end"; ok: boolean; error: string | null }
  | { type: "exit"; code: number | null; detail: string };
export type Spawn = (
  command: string,
  args: string[],
  options: { windowsHide: boolean; cwd?: string; env?: Record<string, string | undefined> }
) => ChildProcessWithoutNullStreams;
export type ApiSpawn = (options: InPanelSpawnOptions) => ChildProcessWithoutNullStreams;
export type SubscriptionMode = "native" | "wsl" | null;
export interface NativeClaudeOptions {
  isMcpHttpReady?: () => boolean;
  isBridgeReady?: () => boolean;
  readToken?: (extensionPath: string) => string;
  userDataDir?: string;
  fs?: NativePrepFs;
  resolveComp?: ResolveComp | undefined;
  skills?: SkillPaths;
}

export const TOOL_PREFIX = "mcp__motion-mcp__";
// Claude Code's own MCP tool timeout would fail a call that waits for the
// owner's Apply (option 2B); native runs may wait up to 2 h.
export const NATIVE_MCP_TOOL_TIMEOUT_MS = 2 * 60 * 60 * 1000;
// Covered owner actions, generated from the contracts so the prompt cannot
// drift: "id (targets min-max): param a|b=default, ...". The model needs no
// ae_capabilities round trip for them (Checkpoint 12 token study).
export function ownerActionsLine(): string {
  return listCoveredOwnerActions()
    .map(
      (action) =>
        `${action.id} (targets ${action.minTargets}-${action.maxTargets}): ` +
        action.params
          .map(
            (param) =>
              param.name +
              (param.options ? " " + param.options.join("|") : "") +
              "=" +
              String(param.default)
          )
          .join(", ")
    )
    .join("; ");
}
const COMP_ASK_TEXT =
  "Before creating a new comp, ask the user for its resolution, frame rate and duration in one short question unless the request already states them or says to match an existing comp; never pick them yourself. ";
const COMP_ASK_TOOL =
  "Before creating a new comp, call ask_comp_settings (with matchCompId when the user is in a comp) and end your turn unless the request already states its resolution, frame rate and duration or says to match an existing comp; never pick them yourself. ";
// The whole system prompt (Stage 10): it replaces Claude Code's coding-agent
// prompt, which the panel never needs. The MCP server's instructions and tool
// descriptions still reach the model.
export function panelPrompt(hasCompChoices = false): string {
  return (
    "You are Motion MCP's assistant inside an Adobe After Effects panel. You change the user's open project only through the motion-mcp tools; you cannot run scripts, read files or browse, and never claim to. " +
    "Replies appear in a narrow panel as plain text: short sentences, no Markdown (no bold, bullets, tables or headings). Answer in the user's language. " +
    "Do not narrate tool calls: the panel shows each step. " +
    "Inspect before changing anything. Prefer one plan per request; for a follow-up plan in the same comp use the revision the last result returned, or data.createdCompRevisions[compId] after createComp. " +
    "If a tool fails, read its hint and fix the cause; never repeat the same failing call. " +
    "Apply plans directly: ae_apply_plan validates before it changes anything, so do not dry-run first. " +
    (hasCompChoices ? COMP_ASK_TOOL : COMP_ASK_TEXT) +
    "Make a new comp in two plans: first a project plan with createComp only, then a plan targeting {compId, expectRevision} from data.createdCompRevisions that adds its layers. " +
    "When layers should follow a leader's animation (cascade), react to a moving layer, such as growing, fading or turning when another layer passes near (proxrig), or move as a carousel, use that owner action in one ownerAction operation; never key it by hand. Covered owner actions: " +
    ownerActionsLine() +
    ". Cascade picks the animated leader itself; in proxrig the first driverCount targets drive and the rest react; autoOrient 1 keeps cards flat to the viewer (3D: 2 Camera, 3 Path, 4 Center, 5 Outward). Choose every setting in params: later plans cannot edit a rig's controls. " +
    "After visual changes follow the self-check guide: read Check warnings, render only the frames you need, fix at most twice, then stop. After an owner action with no Check warnings, skip the render unless the user asks to see it. " +
    "Common effect recipes: ADBE Glo2, ADBE Drop Shadow, ADBE Ramp, ADBE 4ColorGradient, ADBE Displacement Map, APC Colorama, ADBE Motion Blur, CC Light Sweep, ADBE Linear Wipe (use ae_describe_effect for params). " +
    "The panel shows which layers changed and how to undo, so never mention Ctrl+Z or undo steps, even where tool instructions say to tell the user."
  );
}
export const PANEL_PROMPT = panelPrompt(false);

export function readAgentConfig(extensionPath: string): AgentConfig {
  const raw = JSON.parse(readFileSync(join(extensionPath, "agent.json"), "utf8")) as Record<
    string,
    unknown
  >;
  const path = (value: unknown) => typeof value === "string" && /^\/[^\0\r\n]*$/.test(value);
  if (
    raw.schemaVersion !== 1 ||
    !path(raw.workdir) ||
    // Claude Code, Codex or both.
    (raw.claude === undefined && raw.codex === undefined) ||
    (raw.claude !== undefined && !(path(raw.claude) && path(raw.mcpConfig))) ||
    (raw.codex !== undefined && !(path(raw.codex) && path(raw.codexHome))) ||
    !(
      raw.model === null ||
      (typeof raw.model === "string" && /^[a-z0-9.-]{1,64}$/.test(raw.model))
    ) ||
    !(
      raw.effort === undefined ||
      raw.effort === null ||
      PANEL_EFFORTS.includes(raw.effort as string)
    ) ||
    (raw.node !== undefined && !path(raw.node)) ||
    (raw.apiAgent !== undefined && !path(raw.apiAgent)) ||
    raw.backend !== undefined ||
    // Like backend: chosen in the panel, never read from agent.json.
    raw.apiModel !== undefined ||
    raw.codexModel !== undefined ||
    raw.nativeClaude !== undefined ||
    raw.nativeCodex !== undefined
  )
    throw new Error(
      "The panel agent is not configured (agent.json is invalid). Reinstall the panel."
    );
  return raw as unknown as AgentConfig;
}
export function subscriptionMode(config: AgentConfig): SubscriptionMode {
  if (typeof config.nativeClaude === "string" && config.nativeClaude.length > 0) return "native";
  if (
    typeof config.claude === "string" &&
    typeof config.mcpConfig === "string" &&
    typeof config.workdir === "string"
  )
    return "wsl";
  return null;
}
export function hasSubscriptionBackend(config: AgentConfig): boolean {
  return subscriptionMode(config) !== null;
}
// The Account page's ChatGPT rows (Stage 2). Each call runs a short-lived
// Codex of its own; signing in or out restarts a running ChatGPT chat.
const spawnNode = nodeSpawn as unknown as Spawn;
export function codexAccount(config: AgentConfig, spawn: Spawn = spawnNode): Promise<CodexAccount> {
  return codexAccountOf(config, spawn);
}
export function codexModels(
  config: AgentConfig,
  spawn: Spawn = spawnNode
): Promise<CodexModelList> {
  return codexModelsOf(config, spawn);
}
export function codexLogin(
  config: AgentConfig,
  openUrl: (url: string) => void,
  spawn: Spawn = spawnNode
): CodexLogin {
  const login = codexLoginOf(config, openUrl, spawn);
  void login.done.then((result) => {
    if (result.ok) notifyConfigChange("chatgpt");
  });
  return login;
}
export async function codexLogout(
  config: AgentConfig,
  spawn: Spawn = spawnNode
): Promise<{ ok: boolean; error?: string }> {
  const result = await codexLogoutOf(config, spawn);
  if (result.ok) notifyConfigChange("chatgpt");
  return result;
}
function claudeCommonArgs(
  config: AgentConfig,
  mcpConfig: string,
  sessionId: string | null,
  userInstructions?: string | null
): string[] {
  const effort =
    config.effort && ANTHROPIC_THINKING_LEVELS.includes(config.effort as ThinkingLevel)
      ? config.effort
      : null;
  const appended = formatUserInstructions(userInstructions);
  return [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--tools",
    "",
    "--strict-mcp-config",
    "--mcp-config",
    mcpConfig,
    "--allowedTools",
    TOOL_PREFIX + "*",
    "--permission-mode",
    "dontAsk",
    // No user settings, memory or skills. "project" loads only the working
    // directory's .claude/settings.json, which excludes every CLAUDE.md
    // (parent folders' .claude/CLAUDE.md would load otherwise).
    "--setting-sources",
    "project",
    "--disable-slash-commands",
    "--system-prompt",
    PANEL_PROMPT,
    ...(appended ? ["--append-system-prompt", appended] : []),
    ...(config.model === null ? [] : ["--model", config.model]),
    ...(effort ? ["--effort", effort] : []),
    ...(sessionId === null ? [] : ["--resume", sessionId])
  ];
}
export function claudeArgs(
  config: AgentConfig,
  sessionId: string | null,
  userInstructions?: string | null
): string[] {
  if (
    typeof config.claude !== "string" ||
    typeof config.mcpConfig !== "string" ||
    typeof config.workdir !== "string"
  )
    throw new Error("Claude Code subscription is not configured.");
  return [
    "--cd",
    config.workdir,
    "-e",
    config.claude,
    ...claudeCommonArgs(config, config.mcpConfig, sessionId, userInstructions)
  ];
}
export function nativeClaudeArgs(
  config: AgentConfig,
  mcpConfig: string,
  sessionId: string | null,
  userInstructions?: string | null
): string[] {
  if (typeof config.nativeClaude !== "string" || !config.nativeClaude)
    throw new Error("Native Claude Code is not configured.");
  return claudeCommonArgs(config, mcpConfig, sessionId, userInstructions);
}
// Provider's tool-capable models for the settings menu, key-file model first,
// plus what the provider takes (images) or an error.
export interface ModelList {
  provider: string | null;
  label: string | null;
  models: string[];
  defaultModel: string | null;
  images: boolean;
  error?: string | undefined;
}
export interface KeyStatus {
  hasKey: boolean;
  provider: ProviderId | null;
  label: string | null;
  baseUrl: string | null;
  model: string | null;
}
export function readKeyStatus(keyFile: string = userPaths().keyFile): KeyStatus {
  try {
    const config = parseKeyFile(readFileSync(keyFile, "utf8"));
    return {
      hasKey: true,
      provider: config.provider,
      label: config.label,
      baseUrl: config.baseUrl,
      model: config.model
    };
  } catch {
    return { hasKey: false, provider: null, label: null, baseUrl: null, model: null };
  }
}
type ConfigChangeKind = "key" | "chatgpt" | "instructions" | "expressions";
const configChangeListeners = new Set<(kind: ConfigChangeKind) => void>();
function notifyConfigChange(kind: ConfigChangeKind): void {
  for (const listener of configChangeListeners) listener(kind);
}

export function saveKeyFile(
  input: {
    provider: ProviderId;
    baseUrl?: string | null;
    key?: string | null;
    keepExistingKey?: boolean;
    model?: string | null;
  },
  keyFile: string = userPaths().keyFile
): KeyStatus {
  const preset = PROVIDERS[input.provider];
  if (!preset) throw new Error("Unknown provider.");
  const baseUrl = preset.baseUrl ?? normalizeBaseUrl(input.baseUrl ?? "");
  let key = input.key ?? "";
  if (input.keepExistingKey && !key) {
    let existing: KeyConfig | null = null;
    try {
      existing = parseKeyFile(readFileSync(keyFile, "utf8"));
    } catch {
      // No existing key to keep.
    }
    if (existing?.provider === input.provider && existing.key) {
      // The saved key belongs to the server it was typed for.
      if (!sameServer(existing.baseUrl, baseUrl))
        throw new Error("The server changed. Type the key for the new server.");
      key = existing.key;
    }
  }
  if (!validKey(input.provider, key)) {
    throw new Error(`That does not look like a valid ${preset.label} API key.`);
  }
  const serialized = serializeKeyFile({
    provider: input.provider,
    baseUrl,
    key,
    model: input.model ?? null
  });
  writeKeyFileAtomically(serialized, keyFile, null);
  notifyConfigChange("key");
  return {
    hasKey: true,
    provider: input.provider,
    label: preset.label,
    baseUrl,
    model: input.model ?? null
  };
}
export function readKeyFileBytes(keyFile: string = userPaths().keyFile): Buffer | null {
  try {
    return readFileSync(keyFile);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}
export function restoreKeyFileBytes(
  bytes: Buffer | Uint8Array | null,
  keyFile: string = userPaths().keyFile
): void {
  if (bytes === null) {
    rmSync(keyFile, { force: true });
    notifyConfigChange("key");
    return;
  }
  writeKeyFileAtomically(bytes, keyFile, null);
  notifyConfigChange("key");
}
export function removeKeyFile(keyFile: string = userPaths().keyFile): void {
  rmSync(keyFile, { force: true });
  notifyConfigChange("key");
}
export function readInstructions(filePath: string = userPaths().instructionsFile): string {
  return readUserInstructions(filePath);
}
export function saveInstructions(
  text: string,
  filePath: string = userPaths().instructionsFile
): string {
  const saved = writeUserInstructions(text, filePath);
  notifyConfigChange("instructions");
  return saved;
}
// The Expressions settings page (D15): the effective state and the owner's switch.
export function readExpressions(file: string = userPaths().settingsFile): boolean {
  return expressionsEnabled(process.env, file);
}
export function saveExpressions(on: boolean, file: string = userPaths().settingsFile): boolean {
  const effective = writeExpressionsSetting(on, file);
  notifyConfigChange("expressions");
  return effective;
}
// "Ask before applying" (option 2B): read at each plan, so a flip counts at
// once. Unlike expressions it never notifies a config change: the running
// agent must not restart, and other MCP clients are never asked anyway.
export function readAskBeforeApplying(file: string = userPaths().settingsFile): boolean {
  return askBeforeApplying(file);
}
export function saveAskBeforeApplying(
  on: boolean,
  file: string = userPaths().settingsFile
): boolean {
  writeAskSetting(on, file);
  return askBeforeApplying(file);
}
// The Skills page (Stage 21). Skills are read from disk each time: the user
// edits them in a text editor while the panel is open.
export function readSkills(paths?: SkillPaths): UserSkill[] {
  return listSkills(paths);
}
export function saveSkillOn(file: string, on: boolean, paths?: SkillPaths): void {
  setSkillOn(file, on, paths);
}
export function openSkillsFolder(paths?: SkillPaths, spawn: Spawn = nodeSpawn as unknown as Spawn) {
  const dir = ensureSkillsFolder(paths);
  // Full path on Windows: a bare name could start another program on PATH.
  const command =
    process.platform === "win32"
      ? (process.env.SystemRoot || process.env.windir || "C:\\Windows") + "\\explorer.exe"
      : "open";
  spawn(command, [dir], { windowsHide: false }).on("error", () => undefined);
}
// The Templates page (Stage 3). Like skills, the user's own template files are
// read from disk each time; only the panel approves, imports, exports or
// deletes them, never the model.
export function readTemplates(paths?: TemplatePaths): LibraryTemplate[] {
  return listLibraryTemplates(paths);
}
export function approveTemplateFile(id: string, paths?: TemplatePaths): void {
  approveTemplate(id, paths);
}
export function deleteTemplateFile(file: string, paths?: TemplatePaths): void {
  deleteTemplate(file, paths);
}
export function importTemplateFile(path: string, paths?: TemplatePaths): TemplateFile {
  return importTemplate(path, paths);
}
export function exportTemplateFile(id: string, path: string, paths?: TemplatePaths): void {
  exportTemplate(id, path, paths);
}
export function readTemplate(id: string, paths?: TemplatePaths): TemplateFile | null {
  return readLibraryTemplate(id, paths);
}
export function getModelCaps(filePath: string = userPaths().modelCapsFile): ModelCaps {
  return readModelCaps(filePath);
}
export interface ListModelsOptions {
  keyFile?: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}
export const LIST_MODELS_TIMEOUT_MS = 20000;
const MAX_LISTED_MODELS = 200;
function badModelList(error: string): ModelList {
  return {
    provider: null,
    label: null,
    models: [],
    defaultModel: null,
    images: false,
    error
  };
}
function sanitizeModelList(raw: unknown): ModelList {
  if (raw === null || typeof raw !== "object")
    return badModelList("The model list was unreadable.");
  const event = raw as Record<string, unknown>;
  const name = (value: unknown): string | null | undefined =>
    typeof value === "string" ? value.slice(0, 64) : value === null ? null : undefined;
  const provider = name(event.provider);
  const label = name(event.label);
  if (provider === undefined || label === undefined)
    return badModelList("The model list was unreadable.");
  if (!Array.isArray(event.models)) return badModelList("The model list was unreadable.");
  if (typeof event.images !== "boolean") return badModelList("The model list was unreadable.");
  const models = event.models
    .filter((id): id is string => validModelId(id))
    .slice(0, MAX_LISTED_MODELS);
  const defaultModel =
    typeof event.defaultModel === "string" && validModelId(event.defaultModel)
      ? event.defaultModel
      : null;
  return {
    provider,
    label,
    models,
    defaultModel,
    images: event.images,
    ...(typeof event.error === "string" ? { error: event.error.slice(0, 300) } : {})
  };
}
// Lists the provider's models in-process from the per-user key file with a
// 20 s AbortController timeout (CEP Chromium 99 has no AbortSignal.timeout).
export async function listModels(options: ListModelsOptions = {}): Promise<ModelList> {
  const keyFile = options.keyFile ?? userPaths().keyFile;
  const fetchFn = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? LIST_MODELS_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ModelList>((resolve) => {
    timer = setTimeout(() => {
      // Resolve before aborting so the timeout message wins Promise.race.
      resolve(badModelList("Listing the models took too long."));
      controller.abort();
    }, timeoutMs);
    (timer as unknown as { unref?: () => void }).unref?.();
  });
  // Disable fetchModels's inner 15 s timer so this 20 s timeout is the one that fires.
  const work = listModelsForKeyFile(keyFile, fetchFn, controller.signal, 0)
    .then((raw) => sanitizeModelList(raw))
    .catch((error: unknown) =>
      badModelList(
        "Could not list the models: " +
          (error instanceof Error ? error.message.slice(0, 200) : "unknown error")
      )
    );
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
interface ToolResultBlock {
  type: "tool_result";
  tool_use_id: string;
  is_error?: boolean;
  content?: unknown;
}
// Our tools return JSON text (status, warnings) and, for renders, PNG images.
function toolResult(block: ToolResultBlock, name: string): AgentEvent {
  const parts = Array.isArray(block.content)
    ? (block.content as Record<string, unknown>[])
    : [{ type: "text", text: String(block.content ?? "") }];
  let status: string | null = null,
    warnings: string[] = [],
    compId: number | null = null,
    created: number[] = [],
    changed: number[] = [],
    undoSteps = 0,
    dryRun = false,
    errorCode: string | null | undefined,
    errorMessage: string | null | undefined,
    partialChanges: boolean | null | undefined;
  const ids = (value: unknown) =>
    Array.isArray(value) ? value.filter((id): id is number => Number.isSafeInteger(id)) : [];
  const images: string[] = [];
  for (const part of parts) {
    if (part.type === "image") {
      const source = part.source as { data?: unknown } | undefined;
      const data = source?.data ?? part.data;
      if (typeof data === "string") images.push(data);
    } else if (part.type === "text" && typeof part.text === "string" && status === null) {
      try {
        const body = JSON.parse(part.text) as Record<string, unknown>;
        if (typeof body.status === "string") status = body.status;
        if (Array.isArray(body.warnings))
          warnings = body.warnings.filter((item): item is string => typeof item === "string");
        const data = body.data as { compId?: unknown } | null | undefined;
        const comp = data?.compId ?? body.compId;
        dryRun = body.dryRun === true || (data as { dryRun?: unknown } | null)?.dryRun === true;
        if (Number.isSafeInteger(comp)) compId = comp as number;
        created = ids(body.createdLayerIds);
        changed = ids(body.changedLayerIds);
        const err =
          body.error && typeof body.error === "object"
            ? (body.error as { code?: unknown; message?: unknown; partialChanges?: unknown })
            : null;
        if (err) {
          errorCode = typeof err.code === "string" ? err.code.slice(0, 64) : null;
          errorMessage = typeof err.message === "string" ? err.message.slice(0, 300) : null;
          partialChanges = typeof err.partialChanges === "boolean" ? err.partialChanges : null;
        }
        // An applied (or partial) plan is one undo step; a scene reports its plans.
        if (Number.isSafeInteger(body.plansApplied)) undoSteps = body.plansApplied as number;
        else if (name === "ae_apply_plan" && (status === "ok" || status === "partial")) {
          const counts = status === "ok" || err?.partialChanges === true;
          undoSteps = !counts || dryRun ? 0 : 1;
        }
        if (name === "ae_build_scene" && body.layers && typeof body.layers === "object")
          created = ids(Object.values(body.layers as Record<string, unknown>));
      } catch {
        // Plain text result.
        if (block.is_error === true && errorMessage === undefined) {
          const plainText = part.text.trim();
          if (plainText) {
            errorCode = null;
            errorMessage = plainText.slice(0, 300);
            partialChanges = null;
          }
        }
      }
    }
  }
  return {
    type: "tool-result",
    id: block.tool_use_id,
    name,
    isError: block.is_error === true,
    status,
    warnings,
    images,
    compId,
    createdLayerIds: created,
    changedLayerIds: changed,
    undoSteps,
    ...(dryRun ? { dryRun } : {}),
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(errorMessage !== undefined ? { errorMessage } : {}),
    ...(partialChanges !== undefined ? { partialChanges } : {})
  };
}
export interface Agent {
  readonly busy: boolean;
  readonly sessionId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly backend: Backend;
  send(text: string): void;
  // Both apply from the next message: the idle process ends and the next one
  // resumes the same session with the new model or effort.
  setModel(model: string | null): void;
  setEffort(effort: string | null): void;
  // A new backend cannot read the other's conversation: it starts a new one.
  setBackend(backend: Backend): void;
  // A client installed while the panel is open (Check again): it becomes
  // available without touching the running conversation.
  addDetected(found: { nativeClaude?: string; nativeCodex?: string }): void;
  cancel(): void;
  dispose(): void;
}
export const PANEL_MODELS = CLAUDE_MODELS.map(([id]) => id);
export const PANEL_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export function createAgent(
  initial: AgentConfig,
  onEvent: (event: AgentEvent) => void,
  spawn: Spawn = nodeSpawn as unknown as Spawn,
  apiSpawn: ApiSpawn = inPanelSpawn,
  nativeOptions?: NativeClaudeOptions
): Agent {
  let config = initial;
  const activeBackend = (): Backend =>
    config.backend ?? (hasSubscriptionBackend(config) ? "subscription" : "api");
  let child: ChildProcessWithoutNullStreams | null = null;
  let sessionId: string | null = null;
  let busy = false;
  // The approval turn of the running message (approval.ts): open while busy
  // and closed wherever busy is cleared, so Stop, New chat, dispose or a dead
  // client process settles its Apply bar as skipped instead of leaving it
  // behind. Both backends share the one turn on globalThis.
  let closeTurn: (() => void) | null = null;
  const endTurn = (): void => {
    const close = closeTurn;
    closeTurn = null;
    close?.();
  };
  let pendingRestart = false;
  // Names and descriptions the running process was started with: it lists
  // tools once, so a changed set needs a restart (same session).
  const skillSet = () => JSON.stringify(enabledSkills(nativeOptions?.skills));
  let startedSkills = "[]";
  // Processes dropped on purpose (model change, dispose): their output and
  // exit must not touch the current turn.
  const retired = new WeakSet<object>();
  const tools = new Map<string, string>();
  // Context size already reported: message_delta repeats (part of) the
  // message_start usage on some providers, so emit the larger value, never a
  // sum of both events. Reset when a new conversation starts.
  let usageContext = 0;
  function reportUsage(usage: Record<string, unknown>): void {
    const count = (key: string) => (typeof usage[key] === "number" ? (usage[key] as number) : 0);
    const total =
      count("input_tokens") +
      count("cache_read_input_tokens") +
      count("cache_creation_input_tokens");
    if (total <= 0) return;
    usageContext = Math.max(usageContext, total);
    onEvent({ type: "usage", context: usageContext });
  }
  function handle(line: string): void {
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (
      event.type === "system" &&
      event.subtype === "init" &&
      typeof event.session_id === "string"
    ) {
      sessionId = event.session_id;
      onEvent({
        type: "started",
        sessionId,
        model: typeof event.model === "string" ? event.model.slice(0, 64) : null,
        provider: typeof event.provider === "string" ? event.provider.slice(0, 32) : null
      });
      return;
    }
    if (event.type === "comp_choices") {
      const raw = event.matchComp as Record<string, unknown> | null | undefined;
      let matchComp: CompChoiceMatch | null = null;
      if (
        raw &&
        typeof raw === "object" &&
        typeof raw.id === "number" &&
        Number.isSafeInteger(raw.id) &&
        typeof raw.name === "string" &&
        typeof raw.width === "number" &&
        Number.isFinite(raw.width) &&
        raw.width > 0 &&
        typeof raw.height === "number" &&
        Number.isFinite(raw.height) &&
        raw.height > 0 &&
        typeof raw.frameRate === "number" &&
        Number.isFinite(raw.frameRate) &&
        raw.frameRate > 0 &&
        typeof raw.durationSeconds === "number" &&
        Number.isFinite(raw.durationSeconds) &&
        raw.durationSeconds > 0
      ) {
        matchComp = {
          id: raw.id,
          name: raw.name.slice(0, 120),
          width: raw.width,
          height: raw.height,
          frameRate: raw.frameRate,
          durationSeconds: raw.durationSeconds
        };
      }
      onEvent({ type: "comp-choices", matchComp });
      return;
    }
    if (event.type === "stream_event") {
      const inner = event.event as {
        type?: string;
        delta?: { type?: string; text?: string };
        content_block?: { type?: string; name?: unknown };
      };
      if (inner?.type === "content_block_delta" && inner.delta?.type === "text_delta")
        onEvent({ type: "text-delta", text: inner.delta.text ?? "" });
      else if (inner?.type === "message_start") {
        onEvent({ type: "activity", kind: "thinking", tool: null });
        const usage = (inner as { message?: { usage?: Record<string, unknown> } }).message?.usage;
        if (usage) reportUsage(usage);
      } else if (inner?.type === "message_delta") {
        // OpenAI-compatible providers report usage only here, at the end.
        const usage = (inner as { usage?: Record<string, unknown> }).usage;
        if (usage) reportUsage(usage);
      } else if (inner?.type === "content_block_start") {
        const block = inner.content_block?.type;
        if (block === "thinking" || block === "redacted_thinking")
          onEvent({ type: "activity", kind: "thinking", tool: null });
        else if (block === "text") onEvent({ type: "activity", kind: "writing", tool: null });
        else if (block === "tool_use")
          onEvent({
            type: "activity",
            kind: "tool",
            tool: String(inner.content_block?.name ?? "").replace(TOOL_PREFIX, "")
          });
      }
      return;
    }
    const message = event.message as { content?: unknown } | undefined;
    const blocks = Array.isArray(message?.content)
      ? (message!.content as Record<string, unknown>[])
      : [];
    if (event.type === "assistant")
      for (const block of blocks) {
        if (block.type === "text" && typeof block.text === "string")
          onEvent({ type: "assistant-text", text: block.text });
        if (block.type === "tool_use" && typeof block.id === "string") {
          const name = String(block.name ?? "").replace(TOOL_PREFIX, "");
          tools.set(block.id, name);
          const input = block.input as
            | {
                plan?: { intent?: unknown };
                name?: unknown;
                scene?: { comp?: { name?: unknown } };
              }
            | undefined;
          // ae_read_skill: the skill it reads; ae_build_scene: the comp it
          // builds; ae_apply_plan: the plan's intent — for the panel's steps.
          const intent =
            name === "ae_read_skill"
              ? input?.name
              : (input?.plan?.intent ??
                (name === "ae_build_scene" && typeof input?.scene?.comp?.name === "string"
                  ? "Build scene " + input.scene.comp.name
                  : undefined));
          onEvent({
            type: "tool-start",
            id: block.id,
            name,
            intent: typeof intent === "string" ? intent.slice(0, 200) : null
          });
        }
      }
    if (event.type === "user")
      for (const block of blocks)
        if (block.type === "tool_result")
          onEvent(
            toolResult(
              block as unknown as ToolResultBlock,
              tools.get(String(block.tool_use_id)) ?? "unknown"
            )
          );
    if (event.type === "result") {
      busy = false;
      // The result event follows every tool result, so the last tool call has
      // finished before the turn closes.
      endTurn();
      const ok = event.subtype === "success" && event.is_error !== true;
      onEvent({
        type: "turn-end",
        ok,
        error: ok ? null : typeof event.result === "string" ? event.result : "The turn failed."
      });
      if (pendingRestart && !busy) {
        pendingRestart = false;
        restartWith(config);
      }
    }
  }
  function restartWith(next: AgentConfig): void {
    if (busy) throw new Error("Change this after the current reply.");
    pendingRestart = false;
    config = next;
    const current = child;
    child = null;
    if (current) retired.add(current);
    current?.stdin.end();
    current?.kill();
  }
  const onConfigChange = (kind: ConfigChangeKind): void => {
    if (kind === "key" && activeBackend() !== "api") return;
    if (kind === "chatgpt" && activeBackend() !== "chatgpt") return;
    if (busy) {
      pendingRestart = true;
      return;
    }
    if (child !== null) restartWith(config);
  };
  configChangeListeners.add(onConfigChange);
  // Native clients reach After Effects through the panel's own MCP endpoint.
  function endpointToken(): string {
    if (!nativeOptions?.isMcpHttpReady?.())
      throw new Error(
        "The panel's local MCP endpoint is not running (port 38423 may be in use). Switch to the API key backend or close the other app."
      );
    const readToken = nativeOptions.readToken ?? ((ext: string) => readPairing(ext).token);
    return readToken(config.extensionPath ?? "");
  }
  function start(): ChildProcessWithoutNullStreams {
    const userInstructions = readUserInstructions();
    startedSkills = skillSet();
    let process: ChildProcessWithoutNullStreams;
    if (activeBackend() === "api") {
      process = apiSpawn({
        extensionPath: config.extensionPath ?? "",
        isBridgeReady: () => nativeOptions?.isBridgeReady?.() === true,
        model: config.apiModel ?? null,
        effort: config.effort ?? null,
        resume: sessionId,
        ...(userInstructions ? { userInstructions } : {}),
        ...(nativeOptions?.resolveComp ? { resolveComp: nativeOptions.resolveComp } : {})
      });
    } else if (activeBackend() === "chatgpt") {
      const server = codexServer(config, spawn, {
        ...(codexMode(config) === "native" ? { token: endpointToken() } : {}),
        ...(nativeOptions?.userDataDir ? { userDataDir: nativeOptions.userDataDir } : {}),
        ...(nativeOptions?.fs ? { fs: nativeOptions.fs } : {})
      });
      const appended = formatUserInstructions(userInstructions);
      process = codexChild({
        spawnServer: server.spawnServer,
        version: CODEX_CLIENT_VERSION,
        model: config.codexModel ?? null,
        effort: config.effort ?? null,
        resume: sessionId,
        instructions: PANEL_PROMPT + (appended ? "\n\n" + appended : ""),
        workdir: server.workdir
      });
    } else if (subscriptionMode(config) === "native") {
      const token = endpointToken();
      const { workdir, mcpConfig } = prepareNativeClaudeFiles({
        ...(nativeOptions?.userDataDir ? { userDataDir: nativeOptions.userDataDir } : {}),
        token,
        ...(nativeOptions?.fs ? { fs: nativeOptions.fs } : {})
      });
      process = spawn(
        config.nativeClaude!,
        nativeClaudeArgs(config, mcpConfig, sessionId, userInstructions),
        {
          cwd: workdir,
          windowsHide: true,
          // globalThis.process: the local `process` is the child being spawned.
          env: {
            ...globalThis.process.env,
            MCP_TOOL_TIMEOUT: String(NATIVE_MCP_TOOL_TIMEOUT_MS)
          }
        }
      );
    } else {
      process = spawn(wslExe(), claudeArgs(config, sessionId, userInstructions), {
        windowsHide: true
      });
    }
    let buffer = "";
    let stderr = "";
    process.stdout.setEncoding("utf8");
    process.stderr.setEncoding("utf8");
    process.stdin.on("error", () => {
      // Ignore EPIPE / ERR_STREAM_DESTROYED when the child exits before a write/end.
    });
    process.stdout.on("data", (chunk: string) => {
      if (retired.has(process)) return;
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) handle(line);
        newline = buffer.indexOf("\n");
      }
    });
    process.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    process.on("error", (error) => {
      if (child === process) child = null;
      if (busy && !retired.has(process)) {
        busy = false;
        endTurn();
        onEvent({
          type: "turn-end",
          ok: false,
          error: "Could not start the assistant: " + error.message
        });
      }
    });
    process.on("close", (code) => {
      if (child === process) child = null;
      if (busy && !retired.has(process)) {
        busy = false;
        endTurn();
        onEvent({ type: "turn-end", ok: false, error: "The assistant stopped before finishing." });
      }
      if (!retired.has(process)) {
        onEvent({ type: "exit", code, detail: stderr.trim() });
      }
    });
    return process;
  }
  const currentModel = (): string | null => {
    const backend = activeBackend();
    if (backend === "api") return config.apiModel ?? null;
    return backend === "chatgpt" ? (config.codexModel ?? null) : config.model;
  };
  return {
    get busy() {
      return busy;
    },
    get sessionId() {
      return sessionId;
    },
    get model() {
      return currentModel();
    },
    get effort() {
      return config.effort ?? null;
    },
    get backend() {
      return activeBackend();
    },
    send(text: string) {
      const message = text.trim();
      if (busy) throw new Error("The assistant is still working on the last message.");
      if (!message) return;
      if (pendingRestart || (child !== null && skillSet() !== startedSkills)) {
        pendingRestart = false;
        restartWith(config);
      }
      child ??= start();
      busy = true;
      closeTurn = openApprovalTurn();
      child.stdin.write(
        JSON.stringify({
          type: "user",
          message: { role: "user", content: [{ type: "text", text: message }] }
        }) + "\n"
      );
    },
    setModel(model: string | null) {
      const backend = activeBackend();
      if (model === currentModel()) return;
      if (backend !== "subscription") {
        // Any model id the provider accepts (the model-id rule of
        // scripts/lib/api-providers.mjs), not only the four Claude models.
        if (model !== null && !validModelId(model)) throw new Error("Unknown model.");
        restartWith({ ...config, [backend === "api" ? "apiModel" : "codexModel"]: model });
      } else {
        if (model !== null && !knownClaudeModel(model)) throw new Error("Unknown model.");
        restartWith({ ...config, model });
      }
    },
    setEffort(effort: string | null) {
      if (effort === (config.effort ?? null)) return;
      if (effort !== null && !ALL_THINKING_LEVELS.includes(effort as ThinkingLevel))
        throw new Error("Unknown effort.");
      restartWith({ ...config, effort });
    },
    setBackend(backend: Backend) {
      if (backend === activeBackend()) return;
      if (backend === "subscription" && !hasSubscriptionBackend(config))
        throw new Error("Claude Code subscription is not configured.");
      if (backend === "chatgpt" && codexMode(config) === null)
        throw new Error("Codex was not found.");
      restartWith({ ...config, backend });
      sessionId = null;
      usageContext = 0;
    },
    addDetected(found) {
      const backend = activeBackend();
      const next = { ...config, backend };
      if (found.nativeClaude && !hasSubscriptionBackend(config))
        next.nativeClaude = found.nativeClaude;
      if (found.nativeCodex && codexMode(config) === null) next.nativeCodex = found.nativeCodex;
      config = next;
    },
    // Stops the current turn; a plan already sent to AE still completes there.
    cancel() {
      // Close the approval turn at once, before the kill lands: a dry run
      // still finishing for the stopped message must not put up an Apply bar.
      endTurn();
      child?.kill();
    },
    dispose() {
      configChangeListeners.delete(onConfigChange);
      pendingRestart = false;
      const current = child;
      child = null;
      busy = false;
      endTurn();
      if (current) retired.add(current);
      current?.stdin.end();
      current?.kill();
    }
  };
}
