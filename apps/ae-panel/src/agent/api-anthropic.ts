// Anthropic Messages adapter (Stage 18, D37): wraps the Anthropic beta
// Messages stream behind ModelApi with the same wire format shipped in Stage 11.
import type Anthropic from "@anthropic-ai/sdk";
import {
  interruptedReply,
  isBrokenStream,
  MAX_TOKENS,
  type ContentBlock,
  type MessageParam,
  type ModelApi
} from "./api-session";
import { thinkingLevelsForModel, type ThinkingLevel } from "./thinking";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

// Server-side refusal fallback where the model supports it (not Haiku).
const fallbackSupported = (model: string): boolean => !model.startsWith("claude-haiku-");
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
// These models tie each thinking block to everything before it, and the 5.6 and
// Fable 5.2 models answer 400 when that changed. It does change here: older
// rendered frames become a note (pruneToolResultImages), and a resumed chat can
// meet new tools or instructions. "drop_block" leaves out the affected thinking.
const THINKING_BETA = "thinking-binding-controls-2026-08-01";

/** The slice of the SDK the adapter uses; tests pass a fake. */
export interface MessagesApi {
  stream(
    params: Params,
    options?: { signal?: AbortSignal }
  ): AsyncIterable<unknown> & {
    finalMessage(): Promise<Anthropic.Beta.Messages.BetaMessage>;
    abort?: () => void;
  };
}

// Other providers (e.g. Gemini thought signatures) attach provider_data to
// stored tool_use blocks; Anthropic rejects unknown fields on tool_use.
export function stripProviderData(messages: MessageParam[]): MessageParam[] {
  return messages.map((message) => {
    if (message.role !== "assistant" || !Array.isArray(message.content)) return message;
    let changed = false;
    const content = message.content.map((block) => {
      if (block.type === "tool_use" && "provider_data" in block) {
        changed = true;
        const { provider_data: _ignored, ...rest } = block as unknown as Record<string, unknown>;
        return rest as unknown as ContentBlock;
      }
      return block;
    });
    return changed ? { ...message, content } : message;
  });
}

export function createAnthropicApi(
  client: MessagesApi,
  options?: { defaultModel?: string | null }
): ModelApi {
  return {
    provider: "anthropic",
    label: "Anthropic",
    defaultModel: options?.defaultModel ?? null,
    async turn(request, emit, signal) {
      if (signal?.aborted) {
        const err = new Error("Aborted.");
        err.name = "AbortError";
        throw err;
      }
      const fallback = fallbackSupported(request.model);
      // Stable prefix (tools, then system) with a cache breakpoint at its end;
      // the top-level breakpoint caches the conversation so far.
      const tools: Anthropic.Beta.Messages.BetaTool[] = request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema
      }));
      const system: Anthropic.Beta.Messages.BetaTextBlockParam[] = [
        {
          type: "text",
          text: request.system,
          cache_control: { type: "ephemeral" }
        }
      ];
      const levels = thinkingLevelsForModel("anthropic", request.model);
      const effort =
        request.effort && levels.includes(request.effort as ThinkingLevel)
          ? (request.effort as "low")
          : null;
      const params: Params = {
        model: request.model,
        max_tokens: MAX_TOKENS,
        system,
        tools,
        messages: stripProviderData(request.messages),
        cache_control: { type: "ephemeral" },
        ...(effort ? { output_config: { effort } } : {}),
        thinking: {
          type: "adaptive",
          block_binding: { prefix_mismatch_behavior: "drop_block" }
        },
        betas: fallback ? [THINKING_BETA, FALLBACK_BETA] : [THINKING_BETA],
        ...(fallback ? { fallbacks: "default" as const } : {})
      };
      const stream = client.stream(params, signal ? { signal } : undefined);
      const onAbort = () => {
        stream.abort?.();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        for await (const event of stream) {
          if (signal?.aborted) {
            const err = new Error("Aborted.");
            err.name = "AbortError";
            throw err;
          }
          emit(event as Record<string, unknown>);
        }
        if (signal?.aborted) {
          const err = new Error("Aborted.");
          err.name = "AbortError";
          throw err;
        }
        const message = await stream.finalMessage();
        // The SDK hands back a half message without an error when the stream
        // ends early; only a finished one carries a stop reason.
        if (!message.stop_reason) throw interruptedReply("Anthropic");
        return {
          content: message.content as unknown as ContentBlock[],
          stopReason: message.stop_reason
        };
      } catch (error) {
        if (!signal?.aborted && isBrokenStream(error)) throw interruptedReply("Anthropic");
        throw error;
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    }
  };
}
