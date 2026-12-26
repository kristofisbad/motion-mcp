// Shared API-key agent core (Stage 19, D38): runs inside the panel's CEP Node
// context (in-process, no wsl.exe or separate Node) and also backs the CLI
// entry api-agent.ts. Hosts createAeMcpServer over InMemoryTransport and
// speaks the same stream-json lines as headless Claude Code.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  AeBridgeClient,
  createAuditLog,
  setExpressionsOverride,
  userPaths
} from "@motion-mcp/core";
import type { KeyConfig } from "../../../../scripts/lib/api-providers.mjs";
import { createAeMcpServer, type ApproveProvider } from "../../../mcp-server/src/server";
import { ownBridgeToken, readPairing } from "../bridge/embedded";
import { panelApproval } from "./approval";
import { createAnthropicApi } from "./api-anthropic";
import { createOpenAiApi } from "./api-openai";
import { readUserInstructions } from "./instructions";
import {
  createApiSession,
  describeError,
  readKeyConfig,
  SESSION_ID,
  type ApiSession,
  type ModelApi,
  type ToolHost
} from "./api-session";

export interface CompChoiceMatch {
  id: number;
  name: string;
  width: number;
  height: number;
  frameRate: number;
  durationSeconds: number;
}

export type ResolveComp = (
  compId: number | null
) => CompChoiceMatch | null | Promise<CompChoiceMatch | null>;

export const ASK_COMP_SETTINGS_TOOL = "ask_comp_settings";
/** How long a plan or scene call may wait for the owner's Apply (2 h). */
export const APPROVAL_CALL_TIMEOUT_MS = 2 * 60 * 60 * 1000;
/**
 * The SDK client's default 60 s request timeout would fail a call that waits
 * for the owner's Apply; the two applying tools may wait up to 2 h.
 */
export function callToolOptions(name: string): { timeout: number } | undefined {
  return name === "ae_apply_plan" || name === "ae_build_scene"
    ? { timeout: APPROVAL_CALL_TIMEOUT_MS }
    : undefined;
}
export const ASK_COMP_SETTINGS_REPLY =
  "The panel is showing size, frame rate and length choices. End your turn now without asking again in text; the user's answer arrives as the next message.";
export const ASK_COMP_SETTINGS_DEF = {
  name: ASK_COMP_SETTINGS_TOOL,
  description:
    "Show the user quick choices for a new comp's size, frame rate and length. Pass matchCompId when the user is in an existing comp to offer a 'Same as' shortcut. End your turn after calling this.",
  inputSchema: {
    type: "object",
    properties: {
      matchCompId: {
        type: "integer",
        minimum: 1,
        description: "ID of an existing comp to offer as a 'Same as' shortcut."
      }
    },
    additionalProperties: false
  }
};

export interface ApiAgentOptions {
  keyFile: string;
  tokenSupplier: () => string;
  sessionsDir: string;
  auditDir: string;
  model: string | null;
  effort: string | null;
  resume: string | null;
  userInstructions?: string | null;
  // When defined, overrides process-level expressionsEnabled(); omitted in-panel
  // so expressionsEnabled() reads the process's own setting directly.
  expressions?: boolean;
  // Optional panel-side comp lookup for ask_comp_settings ("Same as ...").
  resolveComp?: ResolveComp | undefined;
  // "Ask before applying" (option 2B): only the panel can show the question.
  approve?: ApproveProvider;
  emit: (line: Record<string, unknown>) => void;
  onError?: (message: string) => void;
  // Test hooks (fakes only).
  fetch?: typeof globalThis.fetch;
  createApi?: (config: KeyConfig) => ModelApi;
  createHost?: (
    auditDir: string,
    auditId: string
  ) => Promise<{ host: ToolHost; close: () => Promise<void> }>;
}

export interface ApiAgentHandle {
  send(text: string): void;
  stop(): Promise<void>;
  readonly ended: Promise<number>;
}

export function parseUserLine(line: string): string {
  try {
    const message = JSON.parse(line) as { type?: string; message?: { content?: unknown } };
    const blocks = Array.isArray(message.message?.content) ? message.message!.content : [];
    if (message.type !== "user") return "";
    return (blocks as { type?: string; text?: unknown }[])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text as string)
      .join("\n")
      .trim();
  } catch {
    return "";
  }
}

async function createDefaultHost(
  tokenSupplier: () => string,
  auditDir: string,
  auditId: string,
  approve: ApproveProvider | undefined
): Promise<{ host: ToolHost; close: () => Promise<void> }> {
  const bridge = new AeBridgeClient({ token: tokenSupplier });
  const audit = createAuditLog(auditDir, auditId);
  const server = createAeMcpServer(bridge, {
    audit: audit.write,
    panelBuild: () => bridge.panelBuild,
    ...(approve === undefined ? {} : { approve })
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const mcp = new Client({ name: "motion-mcp-panel", version: "1" });
  await mcp.connect(clientSide);
  const listed = await mcp.listTools();
  const host: ToolHost = {
    tools: listed.tools.map((tool) => ({
      name: tool.name,
      ...(tool.description ? { description: tool.description } : {}),
      inputSchema: tool.inputSchema as Record<string, unknown>
    })),
    instructions: mcp.getInstructions() ?? "",
    async call(name, input) {
      const reply = await mcp.callTool(
        { name, arguments: input },
        undefined,
        callToolOptions(name)
      );
      return {
        content: Array.isArray(reply.content) ? (reply.content as unknown[]) : [],
        isError: reply.isError === true
      };
    }
  };
  return {
    host,
    async close() {
      await Promise.allSettled([mcp.close(), server.close(), bridge.close()]);
    }
  };
}

export function withPanelLocalTools(
  base: ToolHost,
  emit: (line: Record<string, unknown>) => void,
  resolveComp?: ResolveComp
): ToolHost {
  const hasTool = base.tools.some((tool) => tool.name === ASK_COMP_SETTINGS_TOOL);
  const tools = hasTool ? base.tools : [...base.tools, ASK_COMP_SETTINGS_DEF];
  return {
    tools,
    instructions: base.instructions,
    async call(name, input) {
      if (name === ASK_COMP_SETTINGS_TOOL) {
        const rawId = input?.matchCompId;
        const matchCompId =
          typeof rawId === "number" && Number.isSafeInteger(rawId) && rawId > 0 ? rawId : null;
        let matchComp: CompChoiceMatch | null = null;
        if (resolveComp) {
          try {
            matchComp = (await resolveComp(matchCompId)) ?? null;
          } catch {
            matchComp = null;
          }
        }
        emit({ type: "comp_choices", matchComp });
        return {
          content: [{ type: "text", text: ASK_COMP_SETTINGS_REPLY }],
          isError: false,
          endTurn: true
        };
      }
      return base.call(name, input);
    }
  };
}

export function startApiAgent(options: ApiAgentOptions): ApiAgentHandle {
  const controller = new AbortController();
  let resolveEnded!: (code: number) => void;
  let endedSettled = false;
  const ended = new Promise<number>((resolve) => {
    resolveEnded = (code: number) => {
      if (endedSettled) return;
      endedSettled = true;
      resolve(code);
    };
  });

  if (options.expressions !== undefined) setExpressionsOverride(options.expressions);

  let providerLabel = "The provider";
  const safeEmit = (line: Record<string, unknown>) => {
    if (!controller.signal.aborted) options.emit(line);
  };

  interface ReadyState {
    session: ApiSession;
    close: () => Promise<void>;
  }

  const ready: Promise<ReadyState | null> = (async () => {
    let closeHost: (() => Promise<void>) | null = null;
    try {
      const config = readKeyConfig(options.keyFile);
      providerLabel = config.label;
      let api: ModelApi;
      if (options.createApi) {
        api = options.createApi(config);
      } else if (config.api === "anthropic") {
        // Fixed endpoint and key: env vars cannot redirect or replace the key.
        // dangerouslyAllowBrowser is required in CEP's mixed context (D38); the
        // panel is a local extension and the key goes only to the provider.
        const client = new Anthropic({
          apiKey: config.key,
          authToken: null,
          baseURL: "https://api.anthropic.com",
          dangerouslyAllowBrowser: true
        });
        api = createAnthropicApi(
          { stream: (params, reqOpts) => client.beta.messages.stream(params, reqOpts) },
          { defaultModel: config.model }
        );
      } else {
        api = createOpenAiApi(config, options.fetch ? { fetch: options.fetch } : undefined);
      }
      if (options.resume !== null && !SESSION_ID.test(options.resume))
        throw new Error("Invalid session id.");
      if (controller.signal.aborted) return null;

      const auditId = options.resume ?? randomUUID();
      const created = options.createHost
        ? await options.createHost(options.auditDir, auditId)
        : await createDefaultHost(
            options.tokenSupplier,
            options.auditDir,
            auditId,
            options.approve
          );
      closeHost = created.close;

      if (controller.signal.aborted) {
        await created.close();
        return null;
      }

      const session = createApiSession({
        api,
        host: withPanelLocalTools(created.host, safeEmit, options.resolveComp),
        sessionsDir: options.sessionsDir,
        model: options.model,
        effort: options.effort,
        resume: options.resume,
        userInstructions: options.userInstructions ?? null,
        emit: safeEmit,
        signal: controller.signal
      });
      return { session, close: created.close };
    } catch (error) {
      if (closeHost) await closeHost().catch(() => undefined);
      if (!controller.signal.aborted) {
        const message = describeError(error, providerLabel);
        options.emit({
          type: "result",
          subtype: "error_during_execution",
          is_error: true,
          result: message
        });
        options.onError?.(message);
        resolveEnded(1);
      } else {
        resolveEnded(0);
      }
      return null;
    }
  })();

  let queue = Promise.resolve();
  let stopping: Promise<void> | null = null;

  return {
    send(text: string) {
      if (controller.signal.aborted) return;
      queue = queue
        .then(async () => {
          const state = await ready;
          if (!state || controller.signal.aborted) return;
          await state.session.send(text);
        })
        .catch(() => undefined);
    },
    stop(): Promise<void> {
      if (stopping) return stopping;
      controller.abort();
      stopping = (async () => {
        await queue;
        const state = await ready;
        if (state) await state.close().catch(() => undefined);
        resolveEnded(0);
      })();
      return stopping;
    },
    ended
  };
}

export type InPanelChildOptions = Omit<ApiAgentOptions, "emit" | "onError">;

// ChildProcess-compatible in-process handle so runner.ts keeps one stream-json
// event path for both Claude Code (child process) and the in-panel API agent.
export class InPanelChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;
  private closed = false;
  private readonly handle: ApiAgentHandle;

  constructor(options: InPanelChildOptions) {
    super();
    this.handle = startApiAgent({
      ...options,
      // Startup errors already emit a stream-json `result` error line on stdout;
      // omitting `onError` prevents the runner from reporting the same message
      // a second time via `exit.detail`.
      emit: (line) => {
        if (!this.killed && !this.closed) this.stdout.write(JSON.stringify(line) + "\n");
      }
    });
    const rl = createInterface({ input: this.stdin });
    rl.on("line", (line) => {
      if (this.killed || this.closed) return;
      const text = parseUserLine(line);
      if (text) this.handle.send(text);
    });
    rl.on("close", () => {
      void this.shutdown(false);
    });
    void this.handle.ended.then((code) => {
      this.finish(this.killed ? null : code);
    });
  }

  kill(): boolean {
    if (this.killed) return false;
    this.killed = true;
    void this.shutdown(true);
    return true;
  }

  private async shutdown(fromKill: boolean): Promise<void> {
    await this.handle.stop();
    this.finish(fromKill ? null : 0);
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

export interface InPanelSpawnOptions {
  extensionPath: string;
  // Whether the panel itself runs the bridge; without it no token is sent.
  isBridgeReady: () => boolean;
  model: string | null;
  effort: string | null;
  resume: string | null;
  userInstructions?: string | null;
  resolveComp?: ResolveComp | undefined;
}

export function inPanelSpawn(options: InPanelSpawnOptions): ChildProcessWithoutNullStreams {
  const paths = userPaths();
  return new InPanelChild({
    keyFile: paths.keyFile,
    tokenSupplier: ownBridgeToken(
      () => readPairing(options.extensionPath).token,
      options.isBridgeReady
    ),
    sessionsDir: paths.sessionsDir,
    auditDir: paths.auditDir,
    model: options.model,
    effort: options.effort,
    resume: options.resume,
    userInstructions: options.userInstructions ?? readUserInstructions(paths.instructionsFile),
    resolveComp: options.resolveComp,
    approve: panelApproval
  }) as unknown as ChildProcessWithoutNullStreams;
}
