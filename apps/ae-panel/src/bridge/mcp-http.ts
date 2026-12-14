// Stage 19: the panel serves the same MCP tools on loopback HTTP
// (http://127.0.0.1:<MCP_HTTP_PORT>/mcp) so other apps connect by URL, with no
// separate Node process. The SDK's StreamableHTTPServerTransport needs
// @hono/node-server (Node 18+); CEP is Node 17.7.2 with Chromium 99, so this
// adapts Node's http server to the web-standard transport
// (WebStandardStreamableHTTPServerTransport uses only Request/Response/
// ReadableStream/TextEncoder/crypto.randomUUID, all present in Chromium 99).
// Stateless (no sessionIdGenerator): the SDK requires a fresh transport per
// request, so each request gets its own MCP Server over one shared PlanHost.
import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { BRIDGE_PORT, LIMITS, isToken } from "@motion-mcp/contracts";
import type { AuditSink, PlanHost } from "@motion-mcp/core";
import { createAeMcpServer } from "../../../mcp-server/src/server";

export const MCP_PATH = "/mcp";
const ALLOWED_METHODS = ["POST", "GET", "DELETE"] as const;

export interface McpHttpOptions {
  /** Loopback port; 0 lets the OS pick (tests). */
  port: number;
  /** The pairing token; required as `Authorization: Bearer <token>` per request. */
  token: string;
  /** Shared host: the panel's own AeBridgeClient (a fake in tests). */
  host: PlanHost;
  audit?: AuditSink;
  panelBuild?: () => string | undefined;
}
export interface McpHttpHandle {
  port: number;
  isListening(): boolean;
  close(): Promise<void>;
}

// Fixed bodies: errors never echo request content or name the token.
function plain(res: ServerResponse, status: number, message: string, headers = {}): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", ...headers });
  res.end(message + "\n");
}
function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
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
    res.end();
    return;
  }
  // Stream SSE and JSON bodies through unchanged, with backpressure.
  const reader = body.getReader();
  const cancel = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  res.on("close", cancel);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || res.destroyed) break;
      if (!res.write(Buffer.from(value))) await once(res, "drain");
    }
  } catch {
    // The client went away mid-stream; the transport cleanup still runs.
  } finally {
    res.off("close", cancel);
    if (!res.writableEnded) res.end();
  }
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
  const transports = new Set<WebStandardStreamableHTTPServerTransport>();
  const sockets = new Set<Socket>();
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
      let body: Buffer | undefined;
      if (method === "POST") {
        body = await readBody(req, LIMITS.jsonBytes);
        if (body === undefined) {
          plain(res, 413, "Payload too large");
          return;
        }
      }
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined) continue;
        headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      }
      const request = new Request("http://127.0.0.1:" + boundPort + MCP_PATH, {
        method,
        headers,
        ...(body === undefined ? {} : { body: new Uint8Array(body) })
      });
      // Stateless mode: one fresh MCP server + transport per request, all over
      // the one shared host and audit sink.
      const server = createAeMcpServer(options.host, {
        ...(options.audit === undefined ? {} : { audit: options.audit }),
        ...(options.panelBuild === undefined ? {} : { panelBuild: options.panelBuild })
      });
      const transport = new WebStandardStreamableHTTPServerTransport({
        maxRequestBodySize: LIMITS.jsonBytes
      });
      // Never log request content or the token; a fixed line only.
      transport.onerror = () => process.stderr.write("MCP HTTP transport error.\n");
      server.onerror = () => process.stderr.write("MCP server error.\n");
      transports.add(transport);
      try {
        await server.connect(transport);
        const response = await transport.handleRequest(request);
        await writeResponse(res, response);
      } catch {
        if (!res.headersSent) plain(res, 500, "Internal error");
        else res.destroy();
      } finally {
        transports.delete(transport);
        await transport.close().catch(() => undefined);
        await server.close().catch(() => undefined);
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
  // A later error (never EADDRINUSE at listen time) must not crash the panel.
  httpServer.on("error", () => process.stderr.write("MCP HTTP server error.\n"));
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    httpServer.once("error", onError);
    httpServer.listen(options.port, "127.0.0.1", () => {
      httpServer.off("error", onError);
      boundPort = (httpServer.address() as AddressInfo).port;
      resolve();
    });
  });
  return {
    port: boundPort,
    isListening: () => httpServer.listening,
    close: async () => {
      for (const transport of transports) await transport.close().catch(() => undefined);
      transports.clear();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      for (const socket of sockets) socket.destroy();
      sockets.clear();
    }
  };
}
