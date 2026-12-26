// JSON-RPC lines to an unmodified `codex app-server` over stdio (Stage 2): one
// client for the chat (codex-child.ts) and the account page (codex-account.ts).
// Codex owns its ChatGPT sign-in; no token is ever read or passed on here.
import type { ChildProcessWithoutNullStreams } from "node:child_process";

export const CODEX_CLIENT_INFO = { name: "motion_mcp_panel", title: "Motion MCP" } as const;

export interface CodexNotification {
  method: string;
  params: Record<string, unknown>;
}
export interface CodexRpc {
  request(method: string, params?: unknown): Promise<Record<string, unknown>>;
  /** Sends initialize and initialized; every other request must follow it. */
  initialize(version: string): Promise<void>;
  onNotification(listener: (event: CodexNotification) => void): void;
}

/** Wraps a started app-server. Pending requests reject when the process ends. */
export function codexRpc(child: ChildProcessWithoutNullStreams): CodexRpc {
  let nextId = 1;
  let buffer = "";
  let ended = false;
  const pending = new Map<
    number,
    { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }
  >();
  const listeners: ((event: CodexNotification) => void)[] = [];
  const write = (message: unknown): void => {
    child.stdin.write(JSON.stringify(message) + "\n");
  };
  const end = (message: string): void => {
    if (ended) return;
    ended = true;
    for (const entry of pending.values()) entry.reject(new Error(message));
    pending.clear();
  };
  function handle(line: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    const params =
      message.params && typeof message.params === "object"
        ? (message.params as Record<string, unknown>)
        : {};
    if (typeof message.method === "string") {
      if (message.id !== undefined) {
        // Codex asks for something (run a command, change a file, more rights):
        // the panel only offers the motion-mcp tools, so it never agrees.
        write({ id: message.id, error: { code: -32601, message: "Not available in this panel." } });
        return;
      }
      for (const listener of listeners) listener({ method: message.method, params });
      return;
    }
    const entry = pending.get(message.id as number);
    if (!entry) return;
    pending.delete(message.id as number);
    const error = message.error as { message?: unknown } | undefined;
    if (error)
      entry.reject(
        new Error(typeof error.message === "string" ? error.message.slice(0, 300) : "Codex failed.")
      );
    else entry.resolve((message.result ?? {}) as Record<string, unknown>);
  }
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) handle(line);
      newline = buffer.indexOf("\n");
    }
  });
  child.stdin.on("error", () => undefined);
  child.on("error", (error) => end("Could not start Codex: " + error.message));
  child.on("close", () => end("Codex stopped."));
  const request = (method: string, params?: unknown): Promise<Record<string, unknown>> => {
    if (ended) return Promise.reject(new Error("Codex stopped."));
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      write({ id, method, ...(params === undefined ? {} : { params }) });
    });
  };
  return {
    request,
    async initialize(version) {
      await request("initialize", {
        clientInfo: { ...CODEX_CLIENT_INFO, version },
        capabilities: null
      });
      write({ method: "initialized" });
    },
    onNotification(listener) {
      listeners.push(listener);
    }
  };
}
