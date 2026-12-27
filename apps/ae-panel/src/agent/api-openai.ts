// OpenAI-compatible Chat Completions adapter (Stage 18, D37): talks to any
// OpenAI-compatible /chat/completions endpoint via Node 22 fetch + SSE and
// emits Anthropic-shaped stream events so the panel runner keeps one path.
import { createHash } from "node:crypto";
import {
  isRedirect,
  redirectMessage,
  UNREACHABLE_CUSTOM_HINT,
  type KeyConfig
} from "../../../../scripts/lib/api-providers.mjs";
import {
  interruptedReply,
  isBrokenStream,
  isUnreachable,
  MAX_TOKENS,
  type ContentBlock,
  type MessageParam,
  type ModelApi,
  type ModelRequest,
  type ModelTurn,
  type StoredToolUseBlock
} from "./api-session";
import { readModelCaps, recordModelNoThinking } from "./model-caps";
import { isMagistralModel, thinkingLevelsForModel, type ModelCaps } from "./thinking";

export interface OpenAiApiOptions {
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
  idleTimeoutMs?: number;
  modelCapsFile?: string | null;
}

const ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const BACKOFF_MS = [1000, 3000];
const MAX_RETRIES = 2;
const MAX_RETRY_AFTER_S = 20;
const DEFAULT_IDLE_TIMEOUT_MS = 120_000;
const NO_IMAGE_TOOL_NOTE =
  "(The frame image is not shown: this model cannot see images. Judge the frame from the Check: warnings.)";
// Stand-ins for the assistant message strict providers want after tool results.
export const FRAMES_FOLLOW_TEXT = "(The frames follow.)";
export const NO_REPLY_TEXT = "(This reply was interrupted.)";
// finish_reason values for a reply the provider itself broke off.
const BROKEN_OFF = new Set(["error", "insufficient_system_resource"]);
const NO_IMAGE_USER_NOTE = "(An image was attached, but this model cannot see images.)";

export function redactKey(text: string, key: string): string {
  if (!key) return text;
  return text.split(key).join("[key]");
}

// Deterministic 9-char alphanumeric id: Mistral requires this exact format and
// every other OpenAI-compatible provider accepts it.
export function mapToolCallId(id: string): string {
  const digest = createHash("sha256").update(id).digest();
  let out = "";
  for (let i = 0; i < 9; i++) out += ALNUM[digest[i]! % ALNUM.length]!;
  return out;
}

function mapReasoningEffort(effort: string | null): "low" | "medium" | "high" | null {
  if (effort === "low" || effort === "medium") return effort;
  if (effort === "high" || effort === "xhigh" || effort === "max") return "high";
  return null;
}

function stripTopLevelSchema(schema: Record<string, unknown>): Record<string, unknown> {
  if (!("$schema" in schema)) return schema;
  const { $schema: _ignored, ...rest } = schema;
  return rest;
}

interface ImagePart {
  mediaType: string;
  data: string;
}

function extractBase64Image(block: Record<string, unknown>): ImagePart | null {
  if (block.type !== "image") return null;
  const source = block.source as Record<string, unknown> | undefined;
  if (source?.type !== "base64" || typeof source.data !== "string") return null;
  const mediaType = typeof source.media_type === "string" ? source.media_type : "image/png";
  return { mediaType, data: source.data };
}

function dataUrl(image: ImagePart): string {
  return `data:${image.mediaType};base64,${image.data}`;
}

function toParts(content: string | Record<string, unknown>[]): Record<string, unknown>[] {
  return typeof content === "string" ? [{ type: "text", text: content }] : content;
}

// Strict-alternation providers (Mistral, llama.cpp/vLLM) reject consecutive
// user messages, so coalesce adjacent user turns into one. Several also refuse a
// user message right after a tool message (mistral-common before 1.12, the
// Mistral chat templates of local servers), so an assistant message goes between.
function pushUserMessage(
  out: Record<string, unknown>[],
  content: string | Record<string, unknown>[],
  afterTool = NO_REPLY_TEXT
): void {
  if (out[out.length - 1]?.role === "tool") out.push({ role: "assistant", content: afterTool });
  const prev = out[out.length - 1];
  if (!prev || prev.role !== "user") {
    out.push({ role: "user", content });
    return;
  }
  const prevContent = prev.content as string | Record<string, unknown>[];
  if (typeof prevContent === "string" && typeof content === "string") {
    prev.content = prevContent && content ? `${prevContent}\n\n${content}` : prevContent || content;
    return;
  }
  prev.content = [...toParts(prevContent), ...toParts(content)];
}

export function toChatMessages(
  system: string,
  messages: MessageParam[],
  images: boolean
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [{ role: "system", content: system }];
  for (const msg of messages) {
    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        pushUserMessage(out, msg.content);
        continue;
      }
      const blocks = msg.content as unknown as Record<string, unknown>[];
      const toolResults = blocks.filter((b) => b.type === "tool_result");
      const otherBlocks = blocks.filter((b) => b.type !== "tool_result");

      if (toolResults.length > 0) {
        const pendingImages: ImagePart[] = [];
        for (const tr of toolResults) {
          const texts: string[] = [];
          const resultImages: ImagePart[] = [];
          if (typeof tr.content === "string") {
            texts.push(tr.content);
          } else if (Array.isArray(tr.content)) {
            for (const part of tr.content as Record<string, unknown>[]) {
              if (part.type === "text" && typeof part.text === "string") texts.push(part.text);
              else {
                const img = extractBase64Image(part);
                if (img) resultImages.push(img);
              }
            }
          }
          let text = texts.join("\n");
          if (tr.is_error === true) text = "Error: " + (text || "(no output)");
          if (resultImages.length > 0) {
            if (images) pendingImages.push(...resultImages);
            else text = text ? text + "\n" + NO_IMAGE_TOOL_NOTE : NO_IMAGE_TOOL_NOTE;
          }
          out.push({
            role: "tool",
            tool_call_id: mapToolCallId(String(tr.tool_use_id ?? "")),
            content: text
          });
        }
        if (images && pendingImages.length > 0) {
          pushUserMessage(
            out,
            [
              { type: "text", text: "Frames from the tool results above." },
              ...pendingImages.map((img) => ({
                type: "image_url",
                image_url: { url: dataUrl(img) }
              }))
            ],
            FRAMES_FOLLOW_TEXT
          );
        }
      }

      if (otherBlocks.length > 0) {
        const hasImage = otherBlocks.some((b) => extractBase64Image(b) !== null);
        if (!hasImage) {
          const text = otherBlocks
            .filter((b) => b.type === "text" && typeof b.text === "string")
            .map((b) => b.text as string)
            .join("\n");
          pushUserMessage(out, text);
        } else if (images) {
          const parts: Record<string, unknown>[] = [];
          for (const b of otherBlocks) {
            if (b.type === "text" && typeof b.text === "string")
              parts.push({ type: "text", text: b.text });
            else {
              const img = extractBase64Image(b);
              if (img) parts.push({ type: "image_url", image_url: { url: dataUrl(img) } });
            }
          }
          pushUserMessage(out, parts);
        } else {
          const texts: string[] = [];
          for (const b of otherBlocks) {
            if (b.type === "text" && typeof b.text === "string") texts.push(b.text);
            else if (extractBase64Image(b) !== null) texts.push(NO_IMAGE_USER_NOTE);
          }
          pushUserMessage(out, texts.join("\n"));
        }
      }
    } else if (msg.role === "assistant") {
      if (typeof msg.content === "string") {
        out.push({ role: "assistant", content: msg.content });
        continue;
      }
      const blocks = msg.content as unknown as Record<string, unknown>[];
      const texts: string[] = [];
      const toolCalls: Record<string, unknown>[] = [];
      for (const b of blocks) {
        if (b.type === "thinking" || b.type === "redacted_thinking") continue;
        if (b.type === "text" && typeof b.text === "string") texts.push(b.text);
        else if (b.type === "tool_use") {
          const providerData =
            b.provider_data && typeof b.provider_data === "object"
              ? (b.provider_data as Record<string, unknown>)
              : null;
          toolCalls.push({
            ...(providerData ?? {}),
            id: mapToolCallId(String(b.id ?? "")),
            type: "function",
            function: {
              name: String(b.name ?? ""),
              arguments: JSON.stringify(b.input ?? {})
            }
          });
        }
      }
      // Only thinking (a chat that began on Claude): nothing left to send.
      if (texts.length === 0 && toolCalls.length === 0) continue;
      const assistantMsg: Record<string, unknown> = {
        role: "assistant",
        content: texts.length > 0 ? texts.join("\n") : null
      };
      if (toolCalls.length > 0) assistantMsg.tool_calls = toolCalls;
      out.push(assistantMsg);
    }
  }
  return out;
}

function buildRequestBody(
  config: KeyConfig,
  request: ModelRequest,
  includeReasoningEffort: boolean,
  modelCaps: ModelCaps | null
): Record<string, unknown> {
  const tools = request.tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: stripTopLevelSchema(tool.inputSchema)
    }
  }));
  const body: Record<string, unknown> = {
    model: request.model,
    messages: toChatMessages(request.system, request.messages, config.images),
    ...(tools.length > 0 ? { tools } : {}),
    stream: true
  };
  if (config.streamUsage) body.stream_options = { include_usage: true };
  if (includeReasoningEffort) {
    const levels = thinkingLevelsForModel(config.provider, request.model, modelCaps);
    if (levels.length > 0) {
      if (isMagistralModel(request.model)) {
        if (request.effort === "on") {
          if (config.provider === "mistral") body.prompt_mode = "reasoning";
          else body.reasoning_effort = "medium";
        }
      } else {
        const mapped = mapReasoningEffort(request.effort);
        if (mapped !== null) body.reasoning_effort = mapped;
      }
    }
  }
  if (config.maxTokensField !== null) body[config.maxTokensField] = MAX_TOKENS;
  return body;
}

function retryDelayMs(response: Response, attempt: number): number {
  const header = response.headers.get("retry-after");
  if (header !== null) {
    const seconds = Number(header.trim());
    if (Number.isFinite(seconds) && seconds >= 0)
      return Math.min(seconds, MAX_RETRY_AFTER_S) * 1000;
  }
  return BACKOFF_MS[attempt] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!;
}

async function httpError(response: Response, key: string): Promise<Error> {
  let raw = "";
  try {
    raw = await response.text();
  } catch {
    // Unreadable error body.
  }
  let message = "";
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: unknown }; message?: unknown };
      if (typeof parsed.error?.message === "string") message = parsed.error.message;
      else if (typeof parsed.message === "string") message = parsed.message;
    } catch {
      // Plain text body.
    }
  }
  if (!message) message = raw.trim() || response.statusText || "HTTP " + response.status;
  const sanitized = redactKey(message, key).slice(0, 300);
  return Object.assign(new Error(sanitized), { status: response.status });
}

function streamError(err: unknown, key: string): Error {
  let message = "Provider error";
  let status: number | undefined;
  if (typeof err === "string") {
    message = err;
  } else if (err && typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === "string") message = obj.message;
    else message = JSON.stringify(obj);
    if (typeof obj.status === "number") status = obj.status;
    else if (typeof obj.code === "number") status = obj.code;
  }
  const error = new Error(redactKey(message, key).slice(0, 300));
  if (status !== undefined) return Object.assign(error, { status });
  return error;
}

interface PendingToolCall {
  id: string;
  name: string;
  arguments: string;
  announced: boolean;
  providerData: Record<string, unknown> | null;
}

const KNOWN_TC_KEYS = new Set(["index", "id", "type", "function"]);

function parseToolArgs(raw: string): { input: Record<string, unknown>; invalid: boolean } {
  const trimmed = raw.trim();
  if (trimmed === "") return { input: {}, invalid: false };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed))
      return { input: parsed as Record<string, unknown>, invalid: false };
    return { input: {}, invalid: true };
  } catch {
    return { input: {}, invalid: true };
  }
}

function abortError(): Error {
  const err = new Error("Aborted.");
  err.name = "AbortError";
  return err;
}

async function sleepWithSignal(
  sleep: (ms: number) => Promise<void>,
  ms: number,
  signal?: AbortSignal
): Promise<void> {
  if (!signal) return sleep(ms);
  if (signal.aborted) throw abortError();
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    sleep(ms).then(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

export function createOpenAiApi(config: KeyConfig, options?: OpenAiApiOptions): ModelApi {
  const fetchFn = options?.fetch ?? globalThis.fetch;
  const sleep = options?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const idleTimeoutMs = options?.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const modelCapsFile = options?.modelCapsFile;
  const droppedModels = new Set<string>();

  return {
    provider: config.provider,
    label: config.label,
    defaultModel: config.model,
    async turn(request, emit, signal): Promise<ModelTurn> {
      if (signal?.aborted) throw abortError();
      const url = config.baseUrl + "/chat/completions";
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (config.key) headers.authorization = "Bearer " + config.key;
      const modelCaps = modelCapsFile === null ? null : readModelCaps(modelCapsFile);
      const body = buildRequestBody(config, request, !droppedModels.has(request.model), modelCaps);
      let hasReasoningEffort = "reasoning_effort" in body || "prompt_mode" in body;
      let retriedWithoutReasoning = false;
      let bodyJson = JSON.stringify(body);

      emit({ type: "message_start", message: {} });

      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        if (signal?.aborted) throw abortError();
        let streamedData = false;
        let timedOut = false;
        let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
        const controller = new AbortController();
        const onExternalAbort = () => {
          controller.abort();
          void activeReader?.cancel().catch(() => undefined);
        };
        if (signal) {
          if (signal.aborted) {
            onExternalAbort();
            throw abortError();
          }
          signal.addEventListener("abort", onExternalAbort, { once: true });
        }
        let timer: ReturnType<typeof setTimeout> | null = null;
        const armTimer = () => {
          if (timer !== null) clearTimeout(timer);
          timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
            void activeReader?.cancel().catch(() => undefined);
          }, idleTimeoutMs);
        };
        const clearTimer = () => {
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
        };

        try {
          armTimer();
          let response: Response;
          try {
            response = await fetchFn(url, {
              method: "POST",
              headers,
              body: bodyJson,
              // Never followed: a redirect could carry the key to another
              // server. "manual" (not "error") so it can be named below.
              redirect: "manual",
              signal: controller.signal
            });
          } catch (error) {
            if (signal?.aborted) throw abortError();
            if (timedOut) throw new Error("The provider stopped responding.");
            if (attempt < MAX_RETRIES) {
              clearTimer();
              await sleepWithSignal(sleep, BACKOFF_MS[attempt]!, signal);
              continue;
            }
            if (config.provider === "custom" && isUnreachable(error))
              throw new Error(`Could not reach ${config.label}. ${UNREACHABLE_CUSTOM_HINT}`);
            if (error instanceof Error)
              throw new Error(redactKey(error.message, config.key).slice(0, 300));
            throw error;
          }

          if (signal?.aborted) throw abortError();
          if (isRedirect(response)) throw new Error(redirectMessage(config.provider, config.label));

          if (!response.ok) {
            if (attempt < MAX_RETRIES && RETRY_STATUSES.has(response.status)) {
              const delay = retryDelayMs(response, attempt);
              try {
                await response.body?.cancel();
              } catch {
                // Ignore cancel failure.
              }
              clearTimer();
              await sleepWithSignal(sleep, delay, signal);
              continue;
            }
            const err = await httpError(response, config.key);
            if (
              (response.status === 400 || response.status === 422) &&
              hasReasoningEffort &&
              !retriedWithoutReasoning &&
              /reasoning|effort|prompt_mode|unsupported.*param/i.test(err.message)
            ) {
              droppedModels.add(request.model);
              if (modelCapsFile !== null) {
                try {
                  recordModelNoThinking(config.provider, request.model, modelCapsFile);
                } catch {
                  // Best-effort persistence; the in-memory set still drops it.
                }
              }
              hasReasoningEffort = false;
              retriedWithoutReasoning = true;
              const withoutReasoning = { ...body };
              delete withoutReasoning.reasoning_effort;
              delete withoutReasoning.prompt_mode;
              bodyJson = JSON.stringify(withoutReasoning);
              clearTimer();
              attempt--;
              continue;
            }
            throw err;
          }

          if (!response.body) throw new Error("The provider returned an empty response.");

          let nextBlockIndex = 0;
          let thinkingEmitted = false;
          let textBlockIndex: number | null = null;
          let textAccum = "";
          let sawRefusal = false;
          let finishReason: string | null = null;
          let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null;
          const callsByIndex = new Map<number, PendingToolCall>();
          const indexById = new Map<string, number>();
          const keyByIndex = new Map<number, number>();
          let autoIndex = 0;
          let lastUnindexed: number | null = null;

          const emitThinking = () => {
            if (thinkingEmitted) return;
            thinkingEmitted = true;
            emit({
              type: "content_block_start",
              index: nextBlockIndex++,
              content_block: { type: "thinking" }
            });
          };

          const emitText = (text: string) => {
            if (text.length === 0) return;
            if (textBlockIndex === null) {
              textBlockIndex = nextBlockIndex++;
              emit({
                type: "content_block_start",
                index: textBlockIndex,
                content_block: { type: "text" }
              });
            }
            textAccum += text;
            emit({
              type: "content_block_delta",
              index: textBlockIndex,
              delta: { type: "text_delta", text }
            });
          };

          const processLine = (rawLine: string): boolean => {
            const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
            if (line === "" || line.startsWith(":")) return false;
            if (!line.startsWith("data:")) return false;
            const payload = line.slice(5).trim();
            if (payload === "[DONE]") return true;
            streamedData = true;
            let chunk: Record<string, unknown>;
            try {
              chunk = JSON.parse(payload) as Record<string, unknown>;
            } catch {
              return false;
            }
            if (chunk.error !== undefined && chunk.error !== null)
              throw streamError(chunk.error, config.key);

            if (chunk.usage && typeof chunk.usage === "object") {
              const u = chunk.usage as Record<string, unknown>;
              const prompt = typeof u.prompt_tokens === "number" ? u.prompt_tokens : undefined;
              const completion =
                typeof u.completion_tokens === "number" ? u.completion_tokens : undefined;
              if (prompt !== undefined || completion !== undefined) {
                usage = {
                  ...(prompt !== undefined ? { prompt_tokens: prompt } : {}),
                  ...(completion !== undefined ? { completion_tokens: completion } : {})
                };
              }
            }

            const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
            const choice = choices[0] as Record<string, unknown> | undefined;
            if (!choice) return false;

            if (typeof choice.finish_reason === "string" && choice.finish_reason.length > 0)
              finishReason = choice.finish_reason;

            const delta = choice.delta as Record<string, unknown> | undefined;
            if (!delta || typeof delta !== "object") return false;

            const reasoning =
              typeof delta.reasoning_content === "string"
                ? delta.reasoning_content
                : typeof delta.reasoning === "string"
                  ? delta.reasoning
                  : "";
            if (reasoning.length > 0) emitThinking();

            if (typeof delta.refusal === "string" && delta.refusal.length > 0) sawRefusal = true;

            if (typeof delta.content === "string") {
              emitText(delta.content);
            } else if (Array.isArray(delta.content)) {
              for (const part of delta.content) {
                if (!part || typeof part !== "object") continue;
                const p = part as Record<string, unknown>;
                if (p.type === "thinking") emitThinking();
                else if (p.type === "text" && typeof p.text === "string") emitText(p.text);
              }
            }

            if (Array.isArray(delta.tool_calls)) {
              for (const rawTc of delta.tool_calls as Record<string, unknown>[]) {
                let idx: number;
                const tcId = typeof rawTc.id === "string" && rawTc.id.length > 0 ? rawTc.id : null;
                if (typeof rawTc.index === "number") {
                  idx = keyByIndex.get(rawTc.index) ?? rawTc.index;
                  // Some providers number every whole call 0: a named chunk
                  // with another id is a new call, not more of the old one.
                  const held = callsByIndex.get(idx);
                  const named = (rawTc.function as { name?: unknown } | undefined)?.name;
                  if (held && held.id && held.name && tcId !== null && tcId !== held.id && named) {
                    idx = indexById.get(tcId) ?? Math.max(...callsByIndex.keys()) + 1;
                    keyByIndex.set(rawTc.index, idx);
                  }
                } else if (tcId !== null) {
                  const existing = indexById.get(tcId);
                  if (existing !== undefined) {
                    idx = existing;
                  } else {
                    while (callsByIndex.has(autoIndex)) autoIndex++;
                    idx = autoIndex++;
                  }
                  lastUnindexed = idx;
                } else if (lastUnindexed !== null) {
                  idx = lastUnindexed;
                } else {
                  while (callsByIndex.has(autoIndex)) autoIndex++;
                  idx = autoIndex++;
                  lastUnindexed = idx;
                }
                if (tcId !== null) indexById.set(tcId, idx);
                let call = callsByIndex.get(idx);
                if (!call) {
                  call = { id: "", name: "", arguments: "", announced: false, providerData: null };
                  callsByIndex.set(idx, call);
                }
                if (tcId !== null) call.id = tcId;
                const fn = rawTc.function as Record<string, unknown> | undefined;
                if (fn && typeof fn === "object") {
                  if (typeof fn.name === "string" && fn.name.length > 0) {
                    call.name += fn.name;
                    if (!call.announced) {
                      call.announced = true;
                      emit({
                        type: "content_block_start",
                        index: nextBlockIndex++,
                        content_block: { type: "tool_use", name: call.name }
                      });
                    }
                  }
                  if (typeof fn.arguments === "string") call.arguments += fn.arguments;
                }
                for (const [k, v] of Object.entries(rawTc)) {
                  if (!KNOWN_TC_KEYS.has(k) && v !== undefined && v !== null) {
                    call.providerData = { ...(call.providerData ?? {}), [k]: v };
                  }
                }
              }
            }
            return false;
          };

          const reader = response.body.getReader();
          activeReader = reader;
          const decoder = new TextDecoder("utf-8");
          let buffer = "";
          let rawBody = "";
          const rawBodyCap = 64 * 1024;
          let doneStream = false; // [DONE] was read

          try {
            while (!doneStream) {
              if (signal?.aborted) throw abortError();
              armTimer();
              const { value, done } = await reader.read();
              if (signal?.aborted) throw abortError();
              if (timedOut) throw new Error("The provider stopped responding.");
              if (done) break;
              const chunkText = decoder.decode(value, { stream: true });
              if (!streamedData && rawBody.length < rawBodyCap) rawBody += chunkText;
              buffer += chunkText;
              let nl = buffer.indexOf("\n");
              while (nl >= 0) {
                const line = buffer.slice(0, nl);
                buffer = buffer.slice(nl + 1);
                if (processLine(line)) {
                  doneStream = true;
                  break;
                }
                nl = buffer.indexOf("\n");
              }
            }
            if (!doneStream) {
              const tailText = decoder.decode();
              if (!streamedData && rawBody.length < rawBodyCap) rawBody += tailText;
              buffer += tailText;
              if (buffer.length > 0) {
                for (const line of buffer.split("\n")) {
                  if (processLine(line)) {
                    doneStream = true;
                    break;
                  }
                }
              }
            }
          } catch (error) {
            if (signal?.aborted) throw abortError();
            if (timedOut) throw new Error("The provider stopped responding.");
            if (
              !streamedData &&
              attempt < MAX_RETRIES &&
              !(error as { status?: unknown })?.status
            ) {
              clearTimer();
              await sleepWithSignal(sleep, BACKOFF_MS[attempt]!, signal);
              continue;
            }
            if (isBrokenStream(error)) throw interruptedReply(config.label);
            if (error instanceof Error) {
              const sanitized = redactKey(error.message, config.key).slice(0, 300);
              const status = (error as { status?: unknown }).status;
              const wrapped = new Error(sanitized);
              if (typeof status === "number") Object.assign(wrapped, { status });
              throw wrapped;
            }
            throw error;
          } finally {
            activeReader = null;
            try {
              reader.releaseLock();
            } catch {
              // Ignore release failure.
            }
          }

          if (!streamedData) {
            const trimmed = rawBody.trim();
            if (trimmed.startsWith("{")) {
              let parsed: unknown = null;
              try {
                parsed = JSON.parse(trimmed);
              } catch {
                // Not valid JSON.
              }
              if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
                const obj = parsed as Record<string, unknown>;
                if (obj.error !== undefined && obj.error !== null) {
                  throw streamError(obj.error, config.key);
                }
              }
            }
            throw new Error(`${config.label} sent a reply this panel could not read.`);
          }

          // Providers end with a finish_reason, [DONE] or both. With neither, the
          // connection was cut and even readable tool arguments may be partial.
          if (
            (finishReason === null && !doneStream) ||
            (finishReason !== null && BROKEN_OFF.has(finishReason))
          )
            throw interruptedReply(config.label);

          if (usage !== null) {
            const u = usage as { prompt_tokens?: number; completion_tokens?: number };
            emit({
              type: "message_delta",
              usage: {
                input_tokens: u.prompt_tokens ?? 0,
                output_tokens: u.completion_tokens ?? 0
              }
            });
          }

          const content: ContentBlock[] = [];
          if (textAccum.length > 0) content.push({ type: "text", text: textAccum });
          const invalidToolIds: string[] = [];
          const sortedCalls = [...callsByIndex.entries()].sort((a, b) => a[0] - b[0]);
          for (const [idx, call] of sortedCalls) {
            const callId = call.id || `call_${idx}`;
            const { input, invalid } = parseToolArgs(call.arguments);
            if (invalid) invalidToolIds.push(callId);
            const block: StoredToolUseBlock = {
              type: "tool_use",
              id: callId,
              name: call.name,
              input,
              ...(call.providerData ? { provider_data: call.providerData } : {})
            };
            content.push(block);
          }

          let stopReason: string;
          if (sawRefusal || finishReason === "content_filter") stopReason = "refusal";
          else if (finishReason === "length" || finishReason === "model_length")
            stopReason = "max_tokens";
          else if (finishReason === "tool_calls" || finishReason === "function_call")
            stopReason = "tool_use";
          else if (sortedCalls.length > 0) stopReason = "tool_use";
          else if (finishReason === "stop" || finishReason === null) stopReason = "end_turn";
          else stopReason = finishReason;

          const lastMsg = request.messages[request.messages.length - 1];
          const afterToolCall =
            lastMsg?.role === "user" &&
            Array.isArray(lastMsg.content) &&
            lastMsg.content.some((b) => (b as { type?: unknown }).type === "tool_result");
          if (content.length === 0 && stopReason === "end_turn" && !afterToolCall) {
            throw new Error(`${config.label} sent an empty reply.`);
          }

          return {
            content,
            stopReason,
            ...(invalidToolIds.length > 0 ? { invalidToolIds } : {})
          };
        } finally {
          clearTimer();
          signal?.removeEventListener("abort", onExternalAbort);
        }
      }
      throw new Error("The request failed.");
    }
  };
}
