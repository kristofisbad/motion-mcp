// Stage 19: the panel serves the same MCP tools on loopback HTTP
// (http://127.0.0.1:<MCP_HTTP_PORT>/mcp) so other apps connect by URL, with no
// separate Node process. The SDK's StreamableHTTPServerTransport needs
// @hono/node-server (Node 18+); CEP is Node 17.7.2 with Chromium 99, so this
// adapts Node's http server to WebStandardStreamableHTTPServerTransport.
// Chromium 99 has Response/ReadableStream/TextEncoder/crypto.randomUUID/Headers
// and Request without Request.prototype.body (Chrome 105+), so POST JSON is
// buffered and parsed here and passed as parsedBody.
// Stateful sessions (sessionIdGenerator) keep per-session state (ae_undo_last,
// fromLastPlan, render dedup) while sharing one PlanHost and one toolGate.
import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { BRIDGE_PORT, LIMITS, isRecord, isToken } from "@motion-mcp/contracts";
import type { AuditSink, PlanHost } from "@motion-mcp/core";
import {
  createAeMcpServer,
  createToolGate,
  type ApproveProvider,
  type ToolGate
} from "../../../mcp-server/src/server";
import { PANEL_CHAT_HEADER, PANEL_CHAT_HEADER_VALUE } from "../agent/approval";

export const MCP_PATH = "/mcp";
export const MAX_SESSIONS = 8;
export const SESSION_IDLE_MS = 30 * 60 * 1000;
const ALLOWED_METHODS = ["POST", "GET", "DELETE"] as const;
const FORWARDED_HEADERS = [
  "accept",
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id"
] as const;

export interface McpHttpOptions {
  /** Loopback port; 0 lets the OS pick (tests). */
  port: number;
  /** The pairing token; required as `Authorization: Bearer <token>` per request. */
  token: string;
  /** Shared host: the panel's own AeBridgeClient (a fake in tests). */
  host: PlanHost;
  audit?: AuditSink;
  panelBuild?: () => string | undefined;
  /** Override 30-minute idle timeout (tests). */
  sessionIdleMs?: number;
  /**
   * "Ask before applying" (option 2B): given only to sessions whose initialize
   * request carries the panel chat header; every other client is never asked.
   */
  approve?: ApproveProvider;
}
export interface McpHttpHandle {
  port: number;
  isListening(): boolean;
  close(): Promise<void>;
  /** The gate every session's tool calls share; the panel's own preview uses it too. */
  toolGate: ToolGate;
}

// Fixed bodies: errors never echo request content or name the token.
function plain(res: ServerResponse, status: number, message: string, headers = {}): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", ...headers });
  res.end(message + "\n");
}
function jsonError(res: ServerResponse, status: number, code: number, message: string): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }));
}
function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
function isInitMessage(value: unknown): boolean {
  return isRecord(value) && value.method === "initialize";
}
function isInitPayload(parsed: unknown): boolean {
  return Array.isArray(parsed) ? parsed.some(isInitMessage) : isInitMessage(parsed);
}
function buildHeaders(raw: IncomingMessage["headers"]): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const entry = raw[name];
    if (entry === undefined) continue;
    const value = Array.isArray(entry) ? entry.join(", ") : entry;
    try {
      headers.set(name, value);
    } catch {
      // Drop values WHATWG Headers rejects instead of throwing 500.
    }
  }
  return headers;
}
// Reads the body up to the bridge's JSON payload limit; undefined means over.
async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | undefined> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part = chunk as Buffer;
    size += part.length;
    if (size > limit) return undefined;
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}
function waitForDrain(res: ServerResponse): Promise<boolean> {
  if (res.destroyed || res.writableEnded) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const cleanup = (): void => {
      res.off("drain", onDrain);
      res.off("close", onClosed);
      res.off("error", onClosed);
    };
    const onDrain = (): void => {
      cleanup();
      resolve(true);
    };
    const onClosed = (): void => {
      cleanup();
      resolve(false);
    };
    res.on("drain", onDrain);
    res.on("close", onClosed);
    res.on("error", onClosed);
  });
}
async function writeResponse(res: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  res.writeHead(response.status, response.statusText, headers);
  // Node buffers headers until the first write; an SSE stream must announce
  // itself immediately, before the first event (or 15 s keep-alive) arrives.
  res.flushHeaders();
  const body = response.body;
  if (body === null) {
    if (!res.writableEnded && !res.destroyed) res.end();
    return;
  }
  // Stream SSE and JSON bodies through unchanged, with backpressure.
  const reader = body.getReader();
  const cancel = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  if (res.destroyed || res.writableEnded) {
    cancel();
    return;
  }
  res.on("close", cancel);
  res.on("error", cancel);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || res.destroyed || res.writableEnded) break;
      if (!res.write(Buffer.from(value))) {
        const canContinue = await waitForDrain(res);
        if (!canContinue) break;
      }
    }
  } catch {
    // The client went away mid-stream; the transport cleanup still runs.
  } finally {
    res.off("close", cancel);
    res.off("error", cancel);
    cancel();
    if (!res.writableEnded && !res.destroyed) res.end();
  }
}

interface SessionEntry {
  id: string;
  server: Server;
  transport: WebStandardStreamableHTTPServerTransport;
  lastActivity: number;
  activePosts: number;
  openGets: number;
}

export async function startMcpHttp(options: McpHttpOptions): Promise<McpHttpHandle> {
  if (!isToken(options.token))
    throw new Error("Pairing token must be 64 lowercase hex characters.");
  if (
    !Number.isInteger(options.port) ||
    options.port < 0 ||
    options.port > 65535 ||
    options.port === 38421 ||
    options.port === BRIDGE_PORT
  )
    throw new Error("Invalid or reserved MCP HTTP port.");
  let boundPort = options.port;
  const toolGate = createToolGate();
  const sessions = new Map<string, SessionEntry>();
  const sockets = new Set<Socket>();
  let pendingInits = 0;
  let closing: Promise<void> | undefined;

  const closeSession = async (entry: SessionEntry): Promise<void> => {
    if (!sessions.delete(entry.id)) return;
    await entry.transport.close().catch(() => undefined);
    await entry.server.close().catch(() => undefined);
  };

  // At the cap a new initialize evicts one idle session instead of locking the
  // endpoint: prefer sessions with no open GET (SSE) stream, longest idle
  // first, then sessions with an open stream, longest idle first. The victim
  // is removed from the map synchronously so two concurrent initializes
  // never pick the same session or exceed the cap; a session with an active
  // POST is never evicted.
  const evictOne = (): SessionEntry | undefined => {
    let withoutStream: SessionEntry | undefined;
    let withStream: SessionEntry | undefined;
    for (const entry of sessions.values()) {
      if (entry.activePosts > 0) continue;
      if (entry.openGets === 0) {
        if (withoutStream === undefined || entry.lastActivity < withoutStream.lastActivity)
          withoutStream = entry;
      } else if (withStream === undefined || entry.lastActivity < withStream.lastActivity) {
        withStream = entry;
      }
    }
    const victim = withoutStream ?? withStream;
    if (victim !== undefined) sessions.delete(victim.id);
    return victim;
  };
  const closeEvicted = (entry: SessionEntry): void => {
    void (async () => {
      await entry.transport.close().catch(() => undefined);
      await entry.server.close().catch(() => undefined);
    })();
  };

  const idleMs = options.sessionIdleMs ?? SESSION_IDLE_MS;
  const sweepEvery = Math.max(10, Math.min(idleMs, 60_000));
  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const entry of sessions.values()) {
      if (entry.activePosts === 0 && now - entry.lastActivity >= idleMs) void closeSession(entry);
    }
  }, sweepEvery);
  sweepTimer.unref();

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1:" + boundPort);
      if (url.pathname !== MCP_PATH) {
        plain(res, 404, "Not found");
        return;
      }
      const method = req.method ?? "";
      if (!(ALLOWED_METHODS as readonly string[]).includes(method)) {
        plain(res, 405, "Method not allowed", { allow: ALLOWED_METHODS.join(", ") });
        return;
      }
      // DNS-rebinding defence: only our own host names, and no foreign Origin.
      const host = req.headers.host;
      if (host !== "127.0.0.1:" + boundPort && host !== "localhost:" + boundPort) {
        plain(res, 403, "Forbidden");
        return;
      }
      const origin = req.headers.origin;
      if (
        typeof origin === "string" &&
        origin !== "http://127.0.0.1:" + boundPort &&
        origin !== "http://localhost:" + boundPort
      ) {
        plain(res, 403, "Forbidden");
        return;
      }
      const authorization = req.headers.authorization;
      const bearer =
        typeof authorization === "string" && authorization.startsWith("Bearer ")
          ? authorization.slice("Bearer ".length)
          : undefined;
      if (bearer === undefined || !tokenMatches(bearer, options.token)) {
        plain(res, 401, "Unauthorized");
        return;
      }
      let parsedBody: unknown;
      if (method === "POST") {
        const body = await readBody(req, LIMITS.jsonBytes);
        if (body === undefined) {
          res.writeHead(413, {
            "content-type": "text/plain; charset=utf-8",
            connection: "close"
          });
          res.end("Payload too large\n", () => {
            req.destroy();
          });
          return;
        }
        try {
          parsedBody = JSON.parse(body.toString("utf8")) as unknown;
        } catch {
          jsonError(res, 400, -32700, "Parse error");
          return;
        }
      }
      const headers = buildHeaders(req.headers);
      // Omit body from Request: Chromium 99 lacks Request.prototype.body.
      const request = new Request("http://127.0.0.1:" + boundPort + MCP_PATH, {
        method,
        headers
      });
      const sessionIdHeader = req.headers["mcp-session-id"];
      const sessionId = typeof sessionIdHeader === "string" ? sessionIdHeader : undefined;
      if (sessionId !== undefined) {
        const session = sessions.get(sessionId);
        if (session === undefined) {
          jsonError(res, 404, -32001, "Session not found");
          return;
        }
        session.lastActivity = Date.now();
        if (method === "POST") session.activePosts++;
        if (method === "GET") session.openGets++;
        try {
          const response = await session.transport.handleRequest(
            request,
            parsedBody === undefined ? undefined : { parsedBody }
          );
          await writeResponse(res, response);
        } finally {
          if (method === "POST") session.activePosts = Math.max(0, session.activePosts - 1);
          if (method === "GET") session.openGets = Math.max(0, session.openGets - 1);
          session.lastActivity = Date.now();
        }
        return;
      }
      if (method !== "POST" || !isInitPayload(parsedBody)) {
        jsonError(res, 400, -32000, "Bad Request: Mcp-Session-Id header is required");
        return;
      }
      if (closing !== undefined) {
        jsonError(res, 404, -32001, "Session not found");
        return;
      }
      if (sessions.size + pendingInits >= MAX_SESSIONS) {
        const victim = evictOne();
        if (victim === undefined) {
          plain(
            res,
            503,
            "Too many sessions: all " +
              MAX_SESSIONS +
              " sessions are running a request; retry when one finishes."
          );
          return;
        }
        closeEvicted(victim);
      }
      pendingInits++;
      let initPending = true;
      const finishInit = (): void => {
        if (!initPending) return;
        initPending = false;
        pendingInits--;
      };
      let entry: SessionEntry | undefined;
      // Only the panel's own chat (its mcp.json carries the header) may ask the
      // owner before applying; external sessions keep their own prompts.
      const panelChat = req.headers[PANEL_CHAT_HEADER.toLowerCase()] === PANEL_CHAT_HEADER_VALUE;
      const server = createAeMcpServer(options.host, {
        toolGate,
        ...(options.audit === undefined ? {} : { audit: options.audit }),
        ...(options.panelBuild === undefined ? {} : { panelBuild: options.panelBuild }),
        ...(panelChat && options.approve !== undefined ? { approve: options.approve } : {})
      });
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        maxRequestBodySize: LIMITS.jsonBytes,
        onsessioninitialized: (id) => {
          entry = {
            id,
            server,
            transport,
            lastActivity: Date.now(),
            activePosts: 1,
            openGets: 0
          };
          sessions.set(id, entry);
        },
        onsessionclosed: (id) => {
          const existing = sessions.get(id);
          if (existing !== undefined) void closeSession(existing);
        }
      });
      // Never log request content or the token; a fixed line only.
      transport.onerror = () => process.stderr.write("MCP HTTP transport error.\n");
      server.onerror = () => process.stderr.write("MCP server error.\n");
      transport.onclose = () => {
        if (entry !== undefined) void closeSession(entry);
      };
      try {
        await server.connect(transport);
        const response = await transport.handleRequest(request, { parsedBody });
        finishInit();
        await writeResponse(res, response);
      } catch (error) {
        finishInit();
        if (entry !== undefined) await closeSession(entry);
        throw error;
      } finally {
        finishInit();
        if (entry !== undefined) {
          entry.activePosts = Math.max(0, entry.activePosts - 1);
          entry.lastActivity = Date.now();
        } else {
          await transport.close().catch(() => undefined);
          await server.close().catch(() => undefined);
        }
      }
    } catch {
      if (!res.headersSent) plain(res, 500, "Internal error");
      else res.destroy();
    }
  };
  const httpServer = createServer((req, res) => void handle(req, res));
  httpServer.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    httpServer.once("error", onError);
    httpServer.listen(options.port, "127.0.0.1", () => {
      httpServer.off("error", onError);
      // A later error (never EADDRINUSE at listen time) must not crash the panel.
      httpServer.on("error", () => process.stderr.write("MCP HTTP server error.\n"));
      boundPort = (httpServer.address() as AddressInfo).port;
      resolve();
    });
  });
  const close = (): Promise<void> => {
    if (closing !== undefined) return closing;
    closing = (async () => {
      clearInterval(sweepTimer);
      const closePromise = new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      const activeSessions = [...sessions.values()];
      sessions.clear();
      await Promise.all(
        activeSessions.map(async (session) => {
          await session.transport.close().catch(() => undefined);
          await session.server.close().catch(() => undefined);
        })
      );
      await closePromise;
    })();
    return closing;
  };
  return {
    port: boundPort,
    isListening: () => httpServer.listening,
    close,
    toolGate
  };
}
