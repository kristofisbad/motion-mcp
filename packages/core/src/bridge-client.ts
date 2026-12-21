import { randomBytes } from "node:crypto";
import { WebSocket } from "ws";
import {
  BRIDGE_PORT,
  BUILD_ID,
  HOST_CONTRACT,
  LIMITS,
  agentError,
  batchProblem,
  isId,
  isRecord,
  frame,
  isToken,
  parseEnvelope,
  validateHostRequest,
  type Envelope,
  type HostMethod,
  type HostParams,
  type HostReply,
  type HostRequest
} from "@motion-mcp/contracts";
import { AE_NOT_CONNECTED_HINT, MISMATCH_HINT, MotionAgentError } from "./errors";

export interface ClientOptions {
  token: string | (() => string);
  port?: number | (() => number);
  timeoutMs?: number;
  handshakeTimeoutMs?: number;
}
interface Pending {
  mutates: boolean;
  timer: ReturnType<typeof setTimeout>;
  resolve(message: Envelope): void;
  reject(error: Error): void;
}
function id(): string {
  return randomBytes(16).toString("hex");
}
function uncertain(error: Error, mutates: boolean): Error {
  if (!mutates || !(error instanceof MotionAgentError)) return error;
  return new MotionAgentError({
    ...error.detail,
    partialChanges: true,
    hint: "The mutation outcome may be unknown. Inspect AE; do not replay."
  });
}

export class AeBridgeClient {
  private socket: WebSocket | undefined;
  private connecting: Promise<void> | undefined;
  private readonly pending = new Map<string, Pending>();
  private readonly options: ClientOptions;
  readonly instanceId = id();
  bridgeId: string | undefined;
  /** Build reported by the connected panel's bridge. */
  panelBuild: string | undefined;

  constructor(options: ClientOptions) {
    if (typeof options.token === "string" && !isToken(options.token))
      throw new Error("Invalid pairing token.");
    if (typeof options.port !== "function") {
      const port = options.port ?? BRIDGE_PORT;
      if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 38421)
        throw new Error("Invalid or reserved bridge port.");
    }
    for (const value of [options.timeoutMs, options.handshakeTimeoutMs]) {
      if (value !== undefined && (!Number.isFinite(value) || value < 1))
        throw new Error("Client timeouts must be positive.");
    }
    this.options = { ...options };
  }
  private resolvePairing(): { token: string; port: number } {
    let token: string;
    let port: number;
    try {
      token = typeof this.options.token === "function" ? this.options.token() : this.options.token;
      port =
        typeof this.options.port === "function"
          ? this.options.port()
          : (this.options.port ?? BRIDGE_PORT);
    } catch (error) {
      if (error instanceof MotionAgentError) throw error;
      throw new MotionAgentError(
        agentError("AUTH_FAILED", "Pairing file could not be read.", {
          hint: "Reinstall the Motion MCP panel and reopen it in After Effects."
        })
      );
    }
    if (!isToken(token))
      throw new MotionAgentError(
        agentError("AUTH_FAILED", "Invalid pairing token.", {
          hint: "Reinstall the Motion MCP panel and reopen it in After Effects."
        })
      );
    if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 38421)
      throw new MotionAgentError(
        agentError("AUTH_FAILED", "Invalid or reserved bridge port.", {
          hint: "Reinstall the Motion MCP panel and reopen it in After Effects."
        })
      );
    return { token, port };
  }
  private connectingMutations = 0;
  private cancelledBeforeDispatch = false;
  private failPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(uncertain(error, pending.mutates));
    }
    this.pending.clear();
  }
  async connect(): Promise<void> {
    if (this.connecting !== undefined) return this.connecting;
    if (this.socket?.readyState === WebSocket.OPEN) return;
    const { token, port } = this.resolvePairing();
    const socket = new WebSocket("ws://127.0.0.1:" + port, {
      handshakeTimeout: this.options.handshakeTimeoutMs ?? LIMITS.handshakeTimeoutMs,
      maxPayload: LIMITS.jsonBytes
    });
    this.socket = socket;
    socket.on("error", () => {
      if (this.socket === socket)
        this.failPending(
          new MotionAgentError(
            agentError(
              "AE_NOT_CONNECTED",
              "The panel's bridge is not running: the Motion MCP panel is closed or reloading, or After Effects restarted.",
              {
                hint: AE_NOT_CONNECTED_HINT
              }
            )
          )
        );
    });
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.bridgeId = undefined;
      this.panelBuild = undefined;
      this.failPending(
        new MotionAgentError(
          agentError("AE_NOT_CONNECTED", "The bridge disconnected; no request was replayed.", {
            hint: AE_NOT_CONNECTED_HINT
          })
        )
      );
    });
    socket.on("message", (raw, binary) => {
      if (this.socket !== socket) return;
      try {
        if (binary) throw new Error("Unexpected binary response.");
        const message = parseEnvelope(raw.toString());
        if (!("replyTo" in message) || message.replyTo === undefined) return;
        const pending = this.pending.get(message.replyTo);
        if (pending === undefined) return;
        this.pending.delete(message.replyTo);
        clearTimeout(pending.timer);
        if (message.kind === "error") pending.reject(new MotionAgentError(message.payload));
        else pending.resolve(message);
      } catch {
        this.failPending(
          new MotionAgentError(
            agentError("PROTOCOL_MISMATCH", "The bridge returned invalid data.", {
              hint: MISMATCH_HINT
            })
          )
        );
        socket.terminate();
      }
    });
    const attempt = (async () => {
      await new Promise<void>((resolve, reject) => {
        const failed = (): void =>
          reject(
            new MotionAgentError(
              agentError("AE_NOT_CONNECTED", "Open the paired Motion MCP panel first.", {
                hint: AE_NOT_CONNECTED_HINT
              })
            )
          );
        socket.once("error", failed);
        socket.once("close", failed);
        socket.once("open", () => {
          socket.removeListener("error", failed);
          socket.removeListener("close", failed);
          resolve();
        });
      });
      const registration = frame("register", id(), {
        role: "client",
        instanceId: this.instanceId,
        token,
        build: BUILD_ID
      });
      const reply = await this.exchange(
        registration,
        this.options.handshakeTimeoutMs ?? LIMITS.handshakeTimeoutMs
      );
      if (reply.kind !== "registered")
        throw new MotionAgentError(
          agentError("PROTOCOL_MISMATCH", "Unexpected bridge registration reply.")
        );
      this.bridgeId = reply.payload.bridgeId;
      this.panelBuild = reply.payload.build;
    })();
    this.connecting = attempt;
    try {
      await attempt;
    } catch (error) {
      if (this.socket === socket) {
        this.socket = undefined;
        this.bridgeId = undefined;
        this.panelBuild = undefined;
      }
      socket.terminate();
      throw error;
    } finally {
      if (this.connecting === attempt) this.connecting = undefined;
    }
  }
  private exchange(message: Envelope, timeoutMs: number): Promise<Envelope> {
    const socket = this.socket;
    if (socket?.readyState !== WebSocket.OPEN)
      return Promise.reject(
        new MotionAgentError(
          agentError("AE_NOT_CONNECTED", "Bridge is disconnected.", {
            hint: AE_NOT_CONNECTED_HINT
          })
        )
      );
    const text = JSON.stringify(message);
    if (Buffer.byteLength(text) > LIMITS.jsonBytes)
      return Promise.reject(
        new MotionAgentError(agentError("LIMIT_EXCEEDED", "Request exceeds the payload limit."))
      );
    if (this.pending.has(message.id))
      return Promise.reject(
        new MotionAgentError(agentError("VALIDATION_FAILED", "Request ID is already in flight."))
      );
    const mutates =
      message.kind === "request" && HOST_CONTRACT.methods[message.payload.request.method].mutates;
    return new Promise<Envelope>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(message.id);
        reject(
          new MotionAgentError(
            agentError("TIMEOUT", "Request timed out; it was not replayed.", {
              partialChanges: mutates,
              hint: mutates
                ? "The mutation outcome may be unknown. Inspect AE; do not replay."
                : "Check the AE panel. Inspect before issuing a new request."
            })
          )
        );
      }, timeoutMs);
      this.pending.set(message.id, { mutates, timer, resolve, reject });
      socket.send(text, (error) => {
        // Node writable callbacks may report success as null or undefined.
        if (error == null) return;
        const pending = this.pending.get(message.id);
        if (pending !== undefined) {
          this.pending.delete(message.id);
          clearTimeout(timer);
          reject(
            uncertain(
              new MotionAgentError(
                agentError("AE_NOT_CONNECTED", "Request could not be sent.", {
                  hint: AE_NOT_CONNECTED_HINT
                })
              ),
              mutates
            )
          );
        }
      });
    });
  }
  async request(
    request: HostRequest,
    hostSessionId?: string,
    timeoutMs?: number
  ): Promise<HostReply> {
    if (isRecord(request) && request.method === "applyBatch" && isRecord(request.params)) {
      const issue = batchProblem(request.params.batch);
      if (issue !== undefined) throw new MotionAgentError(issue);
    }
    if (!validateHostRequest(request))
      throw new MotionAgentError(agentError("VALIDATION_FAILED", "Invalid host request."));
    // Snapshot before the async connection boundary: caller mutation must not
    // change the already validated batch or its request/response correlation.
    const snapshot = JSON.parse(JSON.stringify(request)) as HostRequest;
    const mutates = HOST_CONTRACT.methods[snapshot.method].mutates;
    if ((hostSessionId !== undefined && !isId(hostSessionId)) || (mutates && !isId(hostSessionId)))
      throw new MotionAgentError(
        agentError("STALE_STATE", "Inspect first and pin its host session before mutation.")
      );
    // Reconnect only before a NEW request. No failed/in-flight request is replayed.
    // An abort during the connect phase finds no pending mutation to cancel:
    // remember it and refuse before anything reaches the bridge.
    if (mutates) {
      this.connectingMutations++;
    }
    try {
      await this.connect();
      if (mutates && this.cancelledBeforeDispatch)
        throw new MotionAgentError(
          agentError("CANCELLED", "The plan was cancelled before it reached After Effects.", {
            hint: "Nothing changed. Inspect again before a new plan."
          })
        );
    } finally {
      if (mutates && --this.connectingMutations === 0) this.cancelledBeforeDispatch = false;
    }
    const reply = await this.exchange(
      frame("request", snapshot.requestId, {
        request: snapshot,
        ...(hostSessionId === undefined ? {} : { hostSessionId })
      }),
      timeoutMs ?? this.options.timeoutMs ?? LIMITS.requestTimeoutMs
    );
    if (reply.kind !== "response")
      throw new MotionAgentError(
        agentError("PROTOCOL_MISMATCH", "Unexpected host reply.", { partialChanges: mutates })
      );
    return reply.payload;
  }
  call<M extends HostMethod>(
    method: M,
    params: HostParams[M],
    hostSessionId?: string
  ): Promise<HostReply> {
    return this.request(
      { schemaVersion: 1, requestId: id(), method, params } as HostRequest,
      hostSessionId
    );
  }
  /** Asks the panel to stop the in-flight mutation before its next operation. */
  cancelMutation(): void {
    if (this.connectingMutations > 0) this.cancelledBeforeDispatch = true;
    const socket = this.socket;
    if (socket?.readyState !== WebSocket.OPEN) return;
    for (const [requestId, pending] of this.pending)
      if (pending.mutates) socket.send(JSON.stringify(frame("cancel", id(), { requestId })));
  }
  async close(): Promise<void> {
    const socket = this.socket;
    this.socket = undefined;
    this.bridgeId = undefined;
    this.failPending(
      new MotionAgentError(
        agentError("AE_NOT_CONNECTED", "Client closed; requests were not replayed.", {
          hint: AE_NOT_CONNECTED_HINT
        })
      )
    );
    if (socket !== undefined && socket.readyState !== WebSocket.CLOSED) {
      await new Promise<void>((resolve) => {
        socket.once("close", resolve);
        socket.terminate();
      });
    }
  }
}
