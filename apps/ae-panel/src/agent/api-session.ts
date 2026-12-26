// API-key backend (Stage 11-1, Stage 18 D37, Stage 19 D38): a tool loop over
// this project's MCP tools that talks to one ModelApi adapter (Anthropic
// Messages or OpenAI-compatible Chat Completions) and speaks the same
// stream-json lines as headless Claude Code, so the panel runner handles both
// backends alike. Runs in-process inside the panel's CEP Node context (and
// backs the api-agent CLI); the key never reaches this module.
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import {
  fetchModels,
  parseKeyFile,
  validModelId,
  type KeyConfig
} from "../../../../scripts/lib/api-providers.mjs";
import { DEFAULT_CLAUDE_MODEL, knownClaudeModel } from "../../../../scripts/lib/claude-models.mjs";
import { formatUserInstructions } from "./instructions";
import { PANEL_MODELS, panelPrompt } from "./runner";
import { ALL_THINKING_LEVELS, type ThinkingLevel } from "./thinking";

export type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
export type ContentBlock = Anthropic.Beta.Messages.BetaContentBlockParam;
export type ToolResult = Anthropic.Beta.Messages.BetaToolResultBlockParam;
export type StoredToolUseBlock = Anthropic.Beta.Messages.BetaToolUseBlockParam & {
  provider_data?: Record<string, unknown>;
};

export interface ModelRequest {
  model: string;
  system: string; // PANEL_PROMPT + server instructions
  tools: { name: string; description: string; inputSchema: Record<string, unknown> }[];
  messages: MessageParam[]; // stored history, Anthropic-shaped schema 1
  effort: string | null; // panel level: low | medium | high | xhigh | max
}
export interface ModelTurn {
  content: ContentBlock[]; // assistant blocks to store (text, tool_use, thinking from Anthropic)
  stopReason: string; // "end_turn" | "tool_use" | "max_tokens" | "refusal" | "stop_sequence" | other
  invalidToolIds?: readonly string[];
}
export interface ModelApi {
  readonly provider: string; // key file provider id
  readonly label: string; // for error text, e.g. "Mistral"
  readonly defaultModel: string | null;
  turn(
    request: ModelRequest,
    emit: (event: Record<string, unknown>) => void,
    signal?: AbortSignal
  ): Promise<ModelTurn>;
}

/** The slice of the MCP client the loop uses. */
export interface ToolHost {
  tools: { name: string; description?: string; inputSchema: Record<string, unknown> }[];
  instructions: string;
  call(
    name: string,
    input: Record<string, unknown>
  ): Promise<{ content: unknown[]; isError: boolean; endTurn?: boolean }>;
}
export interface ApiSessionOptions {
  api: ModelApi;
  host: ToolHost;
  sessionsDir: string;
  model: string | null;
  effort: string | null;
  resume: string | null;
  userInstructions?: string | null;
  emit: (line: Record<string, unknown>) => void;
  signal?: AbortSignal | undefined;
  now?: () => number;
}

export const DEFAULT_API_MODEL = DEFAULT_CLAUDE_MODEL;
export const MAX_TOKENS = 32000;
// Tool rounds per request: a runaway loop stops instead of spending the key.
export const MAX_ROUNDS = 40;
// The same tool error this many times in one request means the model is
// stuck: stop instead of spending the rest of MAX_ROUNDS on it.
export const MAX_SAME_ERROR = 3;
export const EMPTY_TURN_TEXT = "(Waiting for the user's answer.)";
export const SAME_ERROR_STOP =
  "Stopped: the model sent the same failing request " +
  MAX_SAME_ERROR +
  " times. Nothing more was changed. Try again, rephrase the request or pick a stronger model.";
// Tool name + error code + message, without per-call ids, or null when the
// result is not an error.
export function toolErrorSignature(name: string, result: ToolResult): string | null {
  const blocks = Array.isArray(result.content) ? result.content : [];
  const text =
    typeof result.content === "string"
      ? result.content
      : blocks
          .map((block) =>
            (block as { type?: string; text?: unknown }).type === "text"
              ? String((block as { text?: unknown }).text)
              : ""
          )
          .join("\n");
  try {
    const body = JSON.parse(text) as { error?: { code?: unknown; message?: unknown } | null };
    if (body && typeof body === "object" && body.error && typeof body.error === "object")
      return name + "|" + String(body.error.code) + "|" + String(body.error.message).slice(0, 300);
  } catch {
    // Plain text result.
  }
  return result.is_error === true ? name + "|" + text.slice(0, 300) : null;
}
export const SESSION_TTL_MS = 14 * 24 * 3600 * 1000;
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const STOPPED =
  "Stopped before this call returned. If it was a plan it may still have applied: inspect again before relying on state.";
export const NOT_RUN = "This call was cut off before its input was complete and was not run.";
export const INVALID_JSON_ARGS = "The call's arguments were not valid JSON; it was not run.";
export const MAX_HISTORY_IMAGE_RESULTS = 2;
// Claude chats let frames pile up to this many before going back to the newest
// two. Dropping one changes the history from there on: the rest is resent at
// 1.25x the input price and its thinking is lost, while keeping a frame (about
// 450 tokens at 768 px) costs 0.1x or less per request. Counting both, 10 to 14
// is cheapest. 12 also fits two results of the render tool's 6 images and stays
// under the 20 images from which Claude limits image size more strictly.
export const MAX_CLAUDE_HISTORY_IMAGES = 12;
export const PRUNED_IMAGE_NOTE =
  "[Earlier rendered frame removed to save tokens; render again if needed.]";

// Older image parts become a short text note so long sessions do not resend
// every past render on every round. Once the images kept so far pass
// `maxImages`, only the newest `keepNewest` tool results keep theirs (with 0:
// on every render). Replayed from the start, so the same history always gives
// the same result. Does not mutate `messages`.
export function pruneToolResultImages(
  messages: MessageParam[],
  keepNewest = MAX_HISTORY_IMAGE_RESULTS,
  maxImages = 0
): MessageParam[] {
  const pruned: { msgIdx: number; blockIdx: number }[] = [];
  const kept: { msgIdx: number; blockIdx: number; images: number }[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx]!;
    if (msg.role !== "user" || !Array.isArray(msg.content)) continue;
    for (let blockIdx = 0; blockIdx < msg.content.length; blockIdx++) {
      const block = msg.content[blockIdx] as unknown as Record<string, unknown>;
      if (block.type !== "tool_result" || !Array.isArray(block.content)) continue;
      const images = (block.content as Record<string, unknown>[]).filter(
        (part) => part.type === "image"
      ).length;
      if (images === 0) continue;
      kept.push({ msgIdx, blockIdx, images });
      if (kept.reduce((sum, entry) => sum + entry.images, 0) > maxImages)
        pruned.push(...kept.splice(0, Math.max(0, kept.length - keepNewest)));
    }
  }
  if (pruned.length === 0) return messages;
  const pruneByMsg = new Map<number, Set<number>>();
  for (const loc of pruned) {
    let set = pruneByMsg.get(loc.msgIdx);
    if (!set) {
      set = new Set<number>();
      pruneByMsg.set(loc.msgIdx, set);
    }
    set.add(loc.blockIdx);
  }
  return messages.map((msg, msgIdx) => {
    const blockSet = pruneByMsg.get(msgIdx);
    if (msg.role !== "user" || !blockSet || !Array.isArray(msg.content)) return msg;
    const nextContent = msg.content.map((block, blockIdx) => {
      if (!blockSet.has(blockIdx)) return block;
      const tr = block as unknown as ToolResult;
      if (!Array.isArray(tr.content)) return block;
      const prunedParts = tr.content.map((part) =>
        (part as { type?: unknown }).type === "image"
          ? { type: "text" as const, text: PRUNED_IMAGE_NOTE }
          : part
      );
      return { ...tr, content: prunedParts } as unknown as ContentBlock;
    });
    return { ...msg, content: nextContent } as MessageParam;
  });
}

interface Stored {
  schemaVersion: 1;
  messages: MessageParam[];
}
function sessionPath(dir: string, id: string): string {
  if (!SESSION_ID.test(id)) throw new Error("Invalid session id.");
  return join(dir, id + ".json");
}
// Older sessions are deleted on start; conversations are not kept forever.
export function pruneSessions(dir: string, now: number): void {
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names)
    if (/\.json$/.test(name))
      try {
        if (now - statSync(join(dir, name)).mtimeMs > SESSION_TTL_MS) rmSync(join(dir, name));
      } catch {
        // Already gone.
      }
}
// A process stopped mid-call leaves tool_use blocks without results; answer
// them right after the call, wherever it is, so the history stays valid and the
// model knows to inspect again. Returns `messages` itself when nothing is missing.
export function repairHistory(messages: MessageParam[], reason = STOPPED): MessageParam[] {
  const out: MessageParam[] = [];
  let repaired = false;
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]!;
    out.push(message);
    if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
    const next = messages[i + 1];
    const answers =
      next?.role === "user" && Array.isArray(next.content)
        ? next.content.filter((block): block is ToolResult => block.type === "tool_result")
        : [];
    const missing = message.content
      .filter(
        (block): block is Anthropic.Beta.Messages.BetaToolUseBlockParam =>
          block.type === "tool_use" && !answers.some((answer) => answer.tool_use_id === block.id)
      )
      .map((block): ToolResult => ({
        type: "tool_result",
        tool_use_id: block.id,
        is_error: true,
        content: reason
      }));
    if (missing.length === 0) continue;
    repaired = true;
    if (answers.length === 0) out.push({ role: "user", content: missing });
    else {
      // All results of one assistant message belong in one user message.
      out.push({ role: "user", content: [...missing, ...(next!.content as ContentBlock[])] });
      i++;
    }
  }
  return repaired ? out : messages;
}
// MCP tool content -> stored tool_result content (text and PNG/JPEG renders).
type ResultBlocks = Exclude<ToolResult["content"], string | undefined>;
export function toResultContent(content: unknown[]): ResultBlocks {
  const blocks: ResultBlocks = [];
  for (const part of content as Record<string, unknown>[]) {
    if (part.type === "text" && typeof part.text === "string")
      blocks.push({ type: "text", text: part.text });
    else if (part.type === "image" && typeof part.data === "string") {
      const media = part.mimeType === "image/jpeg" ? "image/jpeg" : "image/png";
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: media, data: part.data }
      });
    }
  }
  return blocks.length > 0 ? blocks : [{ type: "text", text: "(no output)" }];
}

function resolveModel(api: ModelApi, requested: string | null): string {
  if (api.provider === "anthropic") {
    const model = requested ?? api.defaultModel ?? DEFAULT_API_MODEL;
    if (!knownClaudeModel(model)) throw new Error("Unknown model.");
    return model;
  }
  const model = requested ?? api.defaultModel;
  if (model === null) throw new Error("No model is configured for this API key.");
  if (!validModelId(model)) throw new Error("Unknown model.");
  return model;
}

export interface ApiSession {
  readonly id: string;
  readonly model: string;
  send(text: string): Promise<void>;
}
export function createApiSession(options: ApiSessionOptions): ApiSession {
  const now = options.now ?? Date.now;
  const model = resolveModel(options.api, options.model);
  if (options.effort !== null && !ALL_THINKING_LEVELS.includes(options.effort as ThinkingLevel))
    throw new Error("Unknown effort.");
  mkdirSync(options.sessionsDir, { recursive: true });
  pruneSessions(options.sessionsDir, now());
  let id: string = randomUUID();
  let messages: MessageParam[] = [];
  if (options.resume !== null) {
    const path = sessionPath(options.sessionsDir, options.resume);
    id = options.resume;
    // A process stopped before its first save leaves no file: start empty.
    if (existsSync(path)) {
      const stored = JSON.parse(readFileSync(path, "utf8")) as Stored;
      if (stored.schemaVersion !== 1 || !Array.isArray(stored.messages))
        throw new Error("Unreadable conversation; start a new chat.");
      messages = repairHistory(stored.messages);
    }
  }
  function save(): void {
    const path = sessionPath(options.sessionsDir, id);
    const body: Stored = { schemaVersion: 1, messages };
    writeFileSync(path + ".tmp", JSON.stringify(body));
    renameSync(path + ".tmp", path);
  }
  const tools = options.host.tools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema
  }));
  const hasCompChoices = tools.some((tool) => tool.name === "ask_comp_settings");
  const userInst = formatUserInstructions(options.userInstructions);
  const system =
    panelPrompt(hasCompChoices) +
    (options.host.instructions ? "\n\n" + options.host.instructions : "") +
    (userInst ? "\n\n" + userInst : "");
  const finish = (error: string | null) =>
    options.emit({
      type: "result",
      subtype: error === null ? "success" : "error_during_execution",
      is_error: error !== null,
      session_id: id,
      ...(error === null ? {} : { result: error })
    });
  // Saved before init names the id, so a resume always finds the file.
  save();
  options.emit({
    type: "system",
    subtype: "init",
    session_id: id,
    model,
    provider: options.api.provider
  });
  const signal = options.signal;
  // Race an in-flight tool call against the stop signal so Stop ends the turn
  // at once while any plan already sent to AE still finishes there.
  function raceAbort<T>(promise: Promise<T>): Promise<T | null> {
    if (!signal) return promise;
    if (signal.aborted) {
      void promise.catch(() => undefined);
      return Promise.resolve(null);
    }
    return new Promise<T | null>((resolve, reject) => {
      const onAbort = () => {
        void promise.catch(() => undefined);
        resolve(null);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      promise.then(
        (value) => {
          signal.removeEventListener("abort", onAbort);
          resolve(signal.aborted ? null : value);
        },
        (error) => {
          signal.removeEventListener("abort", onAbort);
          if (signal.aborted) resolve(null);
          else reject(error);
        }
      );
    });
  }
  return {
    get id() {
      return id;
    },
    model,
    async send(text: string) {
      if (signal?.aborted) return;
      try {
        messages.push({ role: "user", content: [{ type: "text", text }] });
        save();
        const errorCounts = new Map<string, number>();
        for (let round = 0; round < MAX_ROUNDS; round++) {
          if (signal?.aborted) {
            save();
            return;
          }
          const turn = await options.api.turn(
            {
              model,
              system,
              tools,
              messages:
                options.api.provider === "anthropic"
                  ? pruneToolResultImages(
                      messages,
                      MAX_HISTORY_IMAGE_RESULTS,
                      MAX_CLAUDE_HISTORY_IMAGES
                    )
                  : pruneToolResultImages(messages),
              effort: options.effort
            },
            (event) => {
              if (!signal?.aborted) options.emit({ type: "stream_event", session_id: id, event });
            },
            signal
          );
          if (signal?.aborted) {
            messages = repairHistory(messages);
            save();
            return;
          }
          const content = turn.content;
          // An empty assistant turn (refusal before output) is not resendable.
          if (content.length > 0) messages.push({ role: "assistant", content });
          else if (turn.stopReason === "end_turn" && messages[messages.length - 1]?.role === "user")
            // A silent end after a tool result (ask_comp_settings): keep roles
            // alternating so strict providers accept the user's next message.
            messages.push({
              role: "assistant",
              content: [{ type: "text", text: EMPTY_TURN_TEXT }]
            });
          options.emit({
            type: "assistant",
            session_id: id,
            message: { role: "assistant", content }
          });
          const calls = content.filter(
            (block): block is Anthropic.Beta.Messages.BetaToolUseBlockParam =>
              block.type === "tool_use"
          );
          if (turn.stopReason === "refusal") {
            messages = repairHistory(messages);
            save();
            return finish("The model declined this request.");
          }
          if (calls.length === 0 || turn.stopReason !== "tool_use") {
            // A cut-off tool call is answered, never run.
            messages = repairHistory(messages, NOT_RUN);
            save();
            const reason = turn.stopReason;
            if (reason === "end_turn" || reason === "stop_sequence") return finish(null);
            return finish(
              reason === "max_tokens"
                ? "The reply hit the output limit."
                : "The reply stopped early (" + String(reason) + ")."
            );
          }
          save();
          const invalidIds = new Set(turn.invalidToolIds ?? []);
          const results: ToolResult[] = [];
          let endTurn = false;
          for (const call of calls) {
            if (signal?.aborted) {
              messages = repairHistory(messages);
              save();
              return;
            }
            if (invalidIds.has(call.id)) {
              results.push({
                type: "tool_result",
                tool_use_id: call.id,
                is_error: true,
                content: INVALID_JSON_ARGS
              });
              continue;
            }
            let result: ToolResult;
            try {
              const reply = await raceAbort(
                options.host.call(call.name, call.input as Record<string, unknown>)
              );
              if (reply === null || signal?.aborted) {
                messages = repairHistory(messages);
                save();
                return;
              }
              result = {
                type: "tool_result",
                tool_use_id: call.id,
                is_error: reply.isError,
                content: toResultContent(reply.content)
              };
              if (reply.endTurn === true && !reply.isError) endTurn = true;
            } catch (error) {
              if (signal?.aborted) {
                messages = repairHistory(messages);
                save();
                return;
              }
              result = {
                type: "tool_result",
                tool_use_id: call.id,
                is_error: true,
                content: error instanceof Error ? error.message.slice(0, 300) : "The tool failed."
              };
            }
            results.push(result);
          }
          if (signal?.aborted) {
            messages = repairHistory(messages);
            save();
            return;
          }
          messages.push({ role: "user", content: results });
          save();
          options.emit({
            type: "user",
            session_id: id,
            message: { role: "user", content: results }
          });
          let stuck = false;
          results.forEach((result, index) => {
            const call = calls[index];
            const signature = call ? toolErrorSignature(call.name, result) : null;
            if (signature === null) return;
            const count = (errorCounts.get(signature) ?? 0) + 1;
            errorCounts.set(signature, count);
            if (count >= MAX_SAME_ERROR) stuck = true;
          });
          if (stuck) return finish(SAME_ERROR_STOP);
          // A panel-local question (ask_comp_settings) waits for the user: end
          // the turn here instead of trusting the model to stop (weaker models
          // call it again and again).
          if (endTurn) {
            messages.push({
              role: "assistant",
              content: [{ type: "text", text: EMPTY_TURN_TEXT }]
            });
            save();
            return finish(null);
          }
        }
        return finish("Stopped after " + MAX_ROUNDS + " tool calls in one request.");
      } catch (error) {
        messages = repairHistory(messages);
        try {
          save();
        } catch {
          // The reply below still ends the turn.
        }
        if (signal?.aborted) return;
        return finish(describeError(error, options.api.label));
      }
    }
  };
}
// A reply whose stream ended before the provider said it was finished.
export function interruptedReply(label: string): Error {
  return new Error(
    `The reply from ${label} was cut off before it was complete, so nothing from it was run. Try again.`
  );
}
// The connection was lost while a reply streamed, in the words of undici,
// Chromium and the Anthropic SDK (a stream without its last event).
export function isBrokenStream(error: unknown): boolean {
  return (
    error instanceof Error &&
    /^(terminated|network error)$|^(request|stream) ended without /i.test(error.message)
  );
}
// No answer at all, in the words of Node, undici, Chromium and the SDK.
export function isUnreachable(error: unknown): boolean {
  return (
    error instanceof Error &&
    /connect|network|ENOTFOUND|ECONNRE|ETIMEDOUT|fetch failed|failed to fetch/i.test(error.message)
  );
}
// Error text for the panel. Errors carry the HTTP status and the provider's
// message, never request headers or the API key.
export function describeError(error: unknown, label = "The provider"): string {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 401 || status === 403)
    return `${label} refused the key. Update the API key for the panel.`;
  if (status === 402) return `${label} needs credit or a paid plan for this request.`;
  if (status === 404) return `${label} does not offer this model or endpoint.`;
  if (status === 429) return `${label} rate limit was reached. Try again in a moment.`;
  if (status === 529 || (typeof status === "number" && status >= 500))
    return `${label} is overloaded or unavailable. Try again in a moment.`;
  if (typeof status === "number")
    return `${label} returned ${status}: ${String((error as Error).message).slice(0, 300)}`;
  if (isUnreachable(error)) return `Could not reach ${label}.`;
  return error instanceof Error ? error.message.slice(0, 300) : "The request failed.";
}

export interface ModelsListLine {
  type: "models";
  provider: string | null;
  label: string | null;
  models: string[];
  defaultModel: string | null;
  images: boolean;
  error?: string;
}

export function readKeyConfig(path: string): KeyConfig {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new Error("No API key. Add an API key for the panel.");
  }
  return parseKeyFile(raw);
}

export async function listModelsForKeyFile(
  keyFile: string | null,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
  signal?: AbortSignal,
  timeoutMs?: number
): Promise<ModelsListLine> {
  if (!keyFile) {
    return {
      type: "models",
      provider: null,
      label: null,
      models: [],
      defaultModel: null,
      images: false,
      error: "No API key. Add an API key for the panel."
    };
  }
  let config: KeyConfig;
  try {
    config = readKeyConfig(keyFile);
  } catch (error) {
    return {
      type: "models",
      provider: null,
      label: null,
      models: [],
      defaultModel: null,
      images: false,
      error: error instanceof Error ? error.message.slice(0, 300) : "Could not read the API key."
    };
  }
  if (config.provider === "anthropic") {
    return {
      type: "models",
      provider: config.provider,
      label: config.label,
      models: [...PANEL_MODELS],
      defaultModel: config.model ?? DEFAULT_API_MODEL,
      images: config.images
    };
  }
  try {
    const fetched = await fetchModels({
      fetch: fetchFn,
      baseUrl: config.baseUrl,
      key: config.key,
      provider: config.provider,
      ...(signal ? { signal } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {})
    });
    const models = config.model
      ? [config.model, ...fetched.filter((m) => m !== config.model)]
      : fetched;
    return {
      type: "models",
      provider: config.provider,
      label: config.label,
      models,
      defaultModel: config.model,
      images: config.images
    };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : "Could not list models.";
    const safeMsg = (config.key ? rawMsg.split(config.key).join("[key]") : rawMsg).slice(0, 300);
    return {
      type: "models",
      provider: config.provider,
      label: config.label,
      models: config.model ? [config.model] : [],
      defaultModel: config.model,
      images: config.images,
      error: safeMsg
    };
  }
}
