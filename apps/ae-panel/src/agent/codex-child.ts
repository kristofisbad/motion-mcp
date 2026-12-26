// Chat adapter (Stage 2): wraps the user's own `codex app-server` (JSON-RPC
// lines on stdio) as a ChildProcess-compatible handle that speaks Claude
// Code's stream-json subset, so runner.ts keeps one event path for every
// backend. Codex owns the ChatGPT sign-in; no token is read or passed on here.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { codexRpc, type CodexRpc } from "./codex-rpc";

export interface CodexChildOptions {
  spawnServer: () => ChildProcessWithoutNullStreams; // starts `codex app-server`
  version: string; // client version for rpc.initialize
  model: string | null; // null = Codex default
  effort: string | null; // low|medium|high|xhigh|max, null = model default
  resume: string | null; // thread id
  instructions: string; // whole system prompt (baseInstructions)
  workdir?: string; // thread cwd when known
}

const SIGN_IN_ERROR = "Codex is not signed in. Sign in under ⋯ → Account.";
const LIMIT_ERROR =
  "Your ChatGPT plan's limit is reached. Try again later or switch to an API key.";
const REACH_ERROR = "Could not reach ChatGPT. Try again.";
const NO_TOOLS_ERROR = "Codex could not connect to the After Effects tools. Try again.";
const FORBIDDEN_TOOL_ERROR = "Codex tried to use a tool this panel does not allow.";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "";
}

/** The codexErrorInfo variant name, whether it is a plain string or an object. */
function errorVariant(info: unknown): string | null {
  if (typeof info === "string") return info;
  if (info !== null && typeof info === "object") {
    const key = Object.keys(info)[0];
    return typeof key === "string" ? key : null;
  }
  return null;
}

/** First sentence of a message, never JSON, at most 300 characters. */
function firstSentence(message: string): string {
  let text = message.replace(/\s+/g, " ").trim();
  if (text.startsWith("{") || text.startsWith("[")) {
    // Server errors sometimes arrive as JSON; only a message field is useful.
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      text = typeof parsed.message === "string" ? parsed.message : "";
    } catch {
      text = "";
    }
  }
  const end = text.search(/[.!?](\s|$)/);
  const sentence = (end >= 0 ? text.slice(0, end + 1) : text).slice(0, 300).trim();
  return sentence || "Codex failed.";
}

/** Short plain-English text for a Codex error (a turn error or a failed request). */
export function codexErrorText(message: string, info: unknown = null): string {
  const variant = errorVariant(info);
  if (
    variant === "unauthorized" ||
    /unauthori[sz]ed|not signed in|authentication|auth token|sign in/i.test(message)
  ) {
    return SIGN_IN_ERROR;
  }
  if (
    variant === "usageLimitExceeded" ||
    variant === "rateLimitExceeded" ||
    variant === "sessionBudgetExceeded" ||
    /usage limit|rate limit|quota|too many requests|limit (is |was )?reached/i.test(message)
  ) {
    return LIMIT_ERROR;
  }
  if (
    variant === "serverOverloaded" ||
    variant === "httpConnectionFailed" ||
    variant === "responseStreamConnectionFailed" ||
    variant === "responseStreamDisconnected" ||
    variant === "responseTooManyFailedAttempts" ||
    /overloaded|connect|network|timed? ?out|fetch failed/i.test(message)
  ) {
    return REACH_ERROR;
  }
  return firstSentence(message);
}

/** A resumed thread that is gone (new chat, deleted rollout) starts fresh. */
function isMissingThread(error: unknown): boolean {
  return /no rollout|not found|no such|unknown|missing|gone|deleted/i.test(errorMessage(error));
}

/** The text of a Claude Code stream-json user line, or "" when it carries none. */
function userLineText(line: string): string {
  try {
    const message = JSON.parse(line) as { type?: unknown; message?: { content?: unknown } };
    if (message.type !== "user") return "";
    const blocks = Array.isArray(message.message?.content) ? message.message.content : [];
    return (blocks as Record<string, unknown>[])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text as string)
      .join("\n")
      .trim();
  } catch {
    return "";
  }
}

interface TurnState {
  // Null until the turn/start answer names the turn.
  id: string | null;
  // Notifications before that answer: the turn's first ones, even its end, or
  // leftovers of an older turn (a resumed chat repeats its last usage).
  early: { method: string; params: Record<string, unknown> }[];
  resultEmitted: boolean;
  notifyDone: () => void;
  done: Promise<void>;
}

// ChildProcess-compatible like InPanelChild: stdin/stdout/stderr streams,
// kill(), killed and close/error events, so the runner needs no new event path.
class CodexChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;
  private closed = false;
  private endStarted = false;
  private readonly options: CodexChildOptions;
  private readonly server: ChildProcessWithoutNullStreams;
  private readonly rpc: CodexRpc;
  private threadId: string | null = null;
  private readonly started: Promise<void>;
  private startError: { message: string } | null = null;
  private queue: Promise<void> = Promise.resolve();
  private turn: TurnState | null = null;
  private turnErrorMessage: string | null = null;
  private turnErrorInfo: unknown = null;
  private readonly thinkingShown = new Set<string>();
  private readonly textShown = new Set<string>();
  private toolsFailed = false;

  constructor(options: CodexChildOptions) {
    super();
    this.options = options;
    this.server = options.spawnServer();
    this.rpc = codexRpc(this.server);
    // The runner tails the child's stderr for the exit detail.
    this.server.stderr.on("data", (chunk: Buffer) => {
      if (!this.closed) this.stderr.write(chunk);
    });
    this.server.on("error", (error: Error) => {
      // A spawn failure must reach the runner as the child's own error event.
      // It is the whole report: nothing may follow it on stdout.
      this.closed = true;
      if (this.listenerCount("error") > 0) this.emit("error", error);
    });
    this.server.on("close", (code: number | null) => this.finish(code));
    this.rpc.onNotification((event) => this.onNotification(event.method, event.params));
    const lines = createInterface({ input: this.stdin });
    lines.on("line", (line) => this.onUserLine(line));
    lines.on("close", () => this.onStdinEnd());
    this.started = this.start();
  }

  kill(): boolean {
    if (this.killed) return false;
    this.killed = true;
    const state = this.turn;
    const threadId = this.threadId;
    if (state !== null && !state.resultEmitted && threadId !== null) this.interrupt(state);
    this.endServer();
    return true;
  }

  private async start(): Promise<void> {
    try {
      await this.rpc.initialize(this.options.version);
      const overrides: Record<string, unknown> = {
        approvalPolicy: "never",
        sandbox: "read-only",
        baseInstructions: this.options.instructions
      };
      if (this.options.model !== null) overrides.model = this.options.model;
      if (this.options.workdir !== undefined) overrides.cwd = this.options.workdir;
      let response: Record<string, unknown>;
      if (this.options.resume !== null) {
        try {
          response = await this.rpc.request("thread/resume", {
            threadId: this.options.resume,
            ...overrides
          });
        } catch (error) {
          if (!isMissingThread(error)) throw error;
          response = await this.rpc.request("thread/start", overrides);
        }
      } else {
        response = await this.rpc.request("thread/start", overrides);
      }
      const thread = response.thread as { id?: unknown } | undefined;
      if (!thread || typeof thread.id !== "string") throw new Error("Codex returned no thread.");
      this.threadId = thread.id;
      const model = typeof response.model === "string" ? response.model : this.options.model;
      this.emitLine({
        type: "system",
        subtype: "init",
        session_id: thread.id,
        model,
        provider: "chatgpt"
      });
    } catch (error) {
      this.startError = { message: errorMessage(error) };
    }
  }

  private onUserLine(line: string): void {
    const text = userLineText(line);
    if (!text) return;
    // One turn at a time: a line that arrives during a turn waits for it.
    this.queue = this.queue.then(() => this.runUserLine(text)).catch(() => undefined);
  }

  private async runUserLine(text: string): Promise<void> {
    await this.started;
    if (this.closed || this.killed) return;
    if (this.startError !== null) {
      this.emitLine({
        type: "result",
        subtype: "error",
        is_error: true,
        result: codexErrorText(this.startError.message)
      });
      this.endServer();
      return;
    }
    const threadId = this.threadId;
    if (threadId === null) return;
    this.turnErrorMessage = null;
    this.turnErrorInfo = null;
    if (this.toolsFailed) {
      this.emitLine({ type: "result", subtype: "error", is_error: true, result: NO_TOOLS_ERROR });
      this.endServer();
      return;
    }
    let notifyDone: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      notifyDone = resolve;
    });
    const state: TurnState = { id: null, early: [], resultEmitted: false, notifyDone, done };
    this.turn = state;
    try {
      const params: Record<string, unknown> = {
        threadId,
        input: [{ type: "text", text, text_elements: [] }]
      };
      if (this.options.effort !== null) params.effort = this.options.effort;
      const response = await this.rpc.request("turn/start", params);
      const turn = response.turn as { id?: unknown } | undefined;
      if (typeof turn?.id !== "string") throw new Error("Codex did not start a turn.");
      state.id = turn.id;
      for (const note of state.early.splice(0)) this.onNotification(note.method, note.params);
      await done;
    } catch (error) {
      this.finishTurn(state, {
        type: "result",
        subtype: "error",
        is_error: true,
        result: codexErrorText(errorMessage(error))
      });
    }
    this.turn = null;
  }

  private interrupt(state: TurnState): void {
    if (this.threadId === null || state.id === null) return;
    // Best effort: the server may already be gone.
    void this.rpc
      .request("turn/interrupt", { threadId: this.threadId, turnId: state.id })
      .catch(() => undefined);
  }

  private onNotification(method: string, params: Record<string, unknown>): void {
    const threadId = typeof params.threadId === "string" ? params.threadId : null;
    if (threadId === null || this.threadId === null || threadId !== this.threadId) return;
    if (this.closed || this.killed) return;
    const state = this.turn;
    const named = (params.turn as { id?: unknown } | undefined)?.id ?? params.turnId;
    const turnId = typeof named === "string" ? named : null;
    if (state !== null && state.id === null) {
      state.early.push({ method, params });
      return;
    }
    // Another turn's late notification must not touch the current one.
    if (turnId !== null && state?.id !== turnId) return;
    switch (method) {
      case "turn/started": {
        if (turnId !== null) this.showThinking(turnId);
        return;
      }
      case "item/started":
      case "item/completed": {
        const item = params.item as Record<string, unknown> | undefined;
        if (!item || typeof item !== "object") return;
        const type = typeof item.type === "string" ? item.type : "";
        if (type === "commandExecution" || type === "fileChange") {
          // The panel offers no shell or file tools; such an item must never run.
          this.stopTurn(state, FORBIDDEN_TOOL_ERROR);
          return;
        }
        if (method === "item/started") this.onItemStarted(item);
        else this.onItemCompleted(item);
        return;
      }
      case "item/agentMessage/delta": {
        const itemId = typeof params.itemId === "string" ? params.itemId : "";
        const delta = typeof params.delta === "string" ? params.delta : "";
        this.showText(itemId);
        this.emitLine({
          type: "stream_event",
          event: { type: "content_block_delta", delta: { type: "text_delta", text: delta } }
        });
        return;
      }
      case "item/reasoning/textDelta":
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/summaryPartAdded": {
        if (typeof params.itemId === "string") this.showThinking(params.itemId);
        return;
      }
      case "thread/tokenUsage/updated": {
        const usage = params.tokenUsage as { last?: { inputTokens?: unknown } } | undefined;
        const input = usage?.last?.inputTokens;
        // last.inputTokens already includes cached tokens; never add them again.
        if (typeof input === "number") {
          this.emitLine({
            type: "stream_event",
            event: { type: "message_delta", usage: { input_tokens: input } }
          });
        }
        return;
      }
      case "error": {
        if (params.willRetry === true) return;
        const error = params.error as { message?: unknown; codexErrorInfo?: unknown } | undefined;
        // The last non-retry message is kept for the turn's error.
        this.turnErrorMessage = typeof error?.message === "string" ? error.message : "";
        this.turnErrorInfo = error?.codexErrorInfo ?? null;
        return;
      }
      case "mcpServer/startupStatus/updated": {
        // Without its tools the model could only talk: say so instead.
        if (params.name !== "motion-mcp" || params.status !== "failed") return;
        this.toolsFailed = true;
        this.stopTurn(state, NO_TOOLS_ERROR);
        return;
      }
      case "turn/completed": {
        this.onTurnCompleted(params.turn);
        return;
      }
      default:
        return;
    }
  }

  private onItemStarted(item: Record<string, unknown>): void {
    const type = typeof item.type === "string" ? item.type : "";
    const id = typeof item.id === "string" ? item.id : "";
    if (type === "reasoning") {
      this.showThinking(id);
      return;
    }
    if (type === "agentMessage") {
      this.showText(id);
      return;
    }
    if (type === "mcpToolCall") {
      const server = typeof item.server === "string" ? item.server : "motion-mcp";
      const tool = typeof item.tool === "string" ? item.tool : "";
      const name = "mcp__" + server + "__" + tool;
      const args = item.arguments;
      const input = args !== null && typeof args === "object" && !Array.isArray(args) ? args : {};
      this.emitLine({
        type: "stream_event",
        event: {
          type: "content_block_start",
          content_block: { type: "tool_use", id, name, input }
        }
      });
      this.emitLine({
        type: "assistant",
        message: { content: [{ type: "tool_use", id, name, input }] }
      });
    }
  }

  private onItemCompleted(item: Record<string, unknown>): void {
    const type = typeof item.type === "string" ? item.type : "";
    const id = typeof item.id === "string" ? item.id : "";
    if (type === "agentMessage") {
      const text = typeof item.text === "string" ? item.text : "";
      if (text) {
        this.emitLine({ type: "assistant", message: { content: [{ type: "text", text }] } });
      }
      return;
    }
    if (type === "mcpToolCall") {
      this.emitLine({
        type: "user",
        message: { content: [this.toolResultBlock(item, id)] }
      });
    }
  }

  private toolResultBlock(item: Record<string, unknown>, id: string): Record<string, unknown> {
    const error = item.error as { message?: unknown } | null | undefined;
    const result = item.result as { content?: unknown; isError?: unknown } | null | undefined;
    const status = typeof item.status === "string" ? item.status : "";
    let isError = status === "failed";
    let content: unknown = [];
    if (error && typeof error.message === "string") {
      isError = true;
      content = [{ type: "text", text: error.message }];
    } else if (result && Array.isArray(result.content)) {
      content = result.content;
      if (result.isError === true) isError = true;
      for (const part of result.content as unknown[]) {
        if (part === null || typeof part !== "object") continue;
        const block = part as Record<string, unknown>;
        if (block.type !== "text" || typeof block.text !== "string") continue;
        // Our tools answer failures as JSON text with status "error".
        try {
          const body = JSON.parse(block.text) as Record<string, unknown>;
          if (body !== null && typeof body === "object" && body.status === "error") isError = true;
        } catch {
          // Plain text result.
        }
      }
    }
    return { type: "tool_result", tool_use_id: id, is_error: isError, content };
  }

  private onTurnCompleted(raw: unknown): void {
    const state = this.turn;
    if (raw === null || typeof raw !== "object") return;
    const turn = raw as Record<string, unknown>;
    if (state === null) return;
    const status = typeof turn.status === "string" ? turn.status : "";
    if (status === "completed") {
      this.finishTurn(state, { type: "result", subtype: "success", is_error: false });
      return;
    }
    if (status === "interrupted" || status === "failed") {
      this.finishTurn(state, {
        type: "result",
        subtype: "error",
        is_error: true,
        result: this.turnErrorText(turn, status)
      });
    }
  }

  private turnErrorText(turn: Record<string, unknown>, status: string): string {
    const error = turn.error as { message?: unknown; codexErrorInfo?: unknown } | null | undefined;
    if (error && typeof error.message === "string" && error.message) {
      return codexErrorText(error.message, error.codexErrorInfo ?? null);
    }
    if (this.turnErrorMessage) return codexErrorText(this.turnErrorMessage, this.turnErrorInfo);
    return status === "failed" ? "The turn failed." : "The turn was interrupted.";
  }

  private stopTurn(state: TurnState | null, reason: string): void {
    if (state === null || state.resultEmitted) return;
    this.interrupt(state);
    this.finishTurn(state, { type: "result", subtype: "error", is_error: true, result: reason });
  }

  private finishTurn(state: TurnState, line: Record<string, unknown>): void {
    if (state.resultEmitted) return;
    state.resultEmitted = true;
    this.emitLine(line);
    state.notifyDone();
  }

  private showThinking(id: string): void {
    if (this.thinkingShown.has(id)) return;
    this.thinkingShown.add(id);
    this.emitLine({
      type: "stream_event",
      event: { type: "content_block_start", content_block: { type: "thinking" } }
    });
  }

  private showText(id: string): void {
    if (this.textShown.has(id)) return;
    this.textShown.add(id);
    this.emitLine({
      type: "stream_event",
      event: { type: "content_block_start", content_block: { type: "text" } }
    });
  }

  private emitLine(line: Record<string, unknown>): void {
    if (this.killed || this.closed) return;
    this.stdout.write(JSON.stringify(line) + "\n");
  }

  private onStdinEnd(): void {
    if (this.killed || this.closed) return;
    this.endServer();
  }

  private endServer(): void {
    if (this.endStarted) return;
    this.endStarted = true;
    try {
      this.server.stdin.end();
    } catch {
      // Already ended.
    }
    this.server.kill();
  }

  private finish(code: number | null): void {
    if (this.closed) return;
    this.closed = true;
    this.stdout.end();
    this.stderr.end();
    // Deliver close after any queued stdout data listeners run.
    setImmediate(() => this.emit("close", code));
  }
}

export function codexChild(options: CodexChildOptions): ChildProcessWithoutNullStreams {
  return new CodexChild(options) as unknown as ChildProcessWithoutNullStreams;
}
