// Routing/authentication pattern adapted from verified figma-to-ae 1e6e178.
// No scene transfers, asset channels, plan interpretation, or mutation retries.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import {
  BRIDGE_HOST,
  BRIDGE_PORT,
  BUILD_ID,
  HOST_CONTRACT,
  LIMITS,
  agentError,
  frame,
  isToken,
  parseEnvelope,
  type AgentError,
  type Envelope,
  type HostRequest
} from "@motion-mcp/contracts";
import { AE_NOT_CONNECTED_HINT, MISMATCH_HINT } from "./errors";

export interface BridgeOptions {
  host?: "127.0.0.1";
  port?: number;
  token: string;
  requestTimeoutMs?: number;
  handshakeTimeoutMs?: number;
  heartbeatMs?: number;
}
export interface BridgeHandle {
  port: number;
  bridgeId: string;
  isListening(): boolean;
  peerCount(): number;
  close(): Promise<void>;
}
interface Peer {
  socket: WebSocket;
  role: "client" | "panel";
  instanceId: string;
  alive: boolean;
  // Consecutive heartbeats without a pong; the peer is dropped at HEARTBEAT_MISSES.
  missed: number;
}
// A peer is dropped only after this many silent heartbeats in a row, and a
// heartbeat that itself ran late (the event loop stalled, for example while
// CEP was busy) counts no miss: a pong queued behind the stall arrives after
// the timer callback. A single late pong used to drop a live panel.
export const HEARTBEAT_MISSES = 3;
interface ActiveRequest {
  message: Extract<Envelope, { kind: "request" }>;
  client: Peer;
  panel: Peer;
  timer: ReturnType<typeof setTimeout>;
  timedOut: boolean;
  startedAt: number;
}
// A fast, retryable answer for any request that arrives while a host call runs.
function busyError(active: ActiveRequest): AgentError {
  const method = active.message.payload.request.method;
  const seconds = Math.floor((Date.now() - active.startedAt) / 1000);
  const rendering = method === "renderFrame" || method === "renderPreview";
  return agentError(
    "AE_BUSY",
    "After Effects is " +
      (rendering ? "rendering" : "busy (" + method + ")") +
      " (" +
      seconds +
      " s so far); try again or cancel",
    {
      retryable: true,
      hint: "Retry in a few seconds. A host call cannot be interrupted inside ExtendScript; do not replay it. If AE_BUSY persists after a timeout, close and reopen the Motion MCP panel.",
      busy: { method, seconds }
    }
  );
}
function id(): string {
  return randomBytes(16).toString("hex");
}
function send(socket: WebSocket, message: Envelope): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}
function safeTokenMatch(actual: string, expected: string): boolean {
  return isToken(actual) && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}
function failure(code: AgentError["code"], message: string, request?: HostRequest): AgentError {
  const mayMutate = request !== undefined && HOST_CONTRACT.methods[request.method].mutates;
  return agentError(code, message, {
    partialChanges: mayMutate,
    hint: mayMutate
      ? "The outcome may be unknown. Inspect AE; do not replay the mutation."
      : code === "AE_NOT_CONNECTED"
        ? AE_NOT_CONNECTED_HINT
        : "Check the Motion MCP panel and issue a new read-only request."
  });
}
// BUILD_ID is <version>+<digest of the protocol and host contract>. The digest
// alone does not order two builds; only the version prefix does.
function versionPrefix(build: string): [number, number, number] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)\+/.exec(build);
  return match === null ? undefined : [Number(match[1]), Number(match[2]), Number(match[3])];
}
// Names the side to update: the older one. When the version prefixes differ it
// says which side is older; equal prefixes leave the digests unorderable.
function olderSideNote(ownBuild: string, peerBuild: string, peerRole: string): string {
  const own = versionPrefix(ownBuild);
  const peer = versionPrefix(peerBuild);
  if (own === undefined || peer === undefined)
    return "The ids alone do not show which side is older; update the older side.";
  for (let index = 0; index < 3; index++) {
    if (own[index] !== peer[index])
      return (
        (own[index]! < peer[index]! ? "The AE panel" : "The " + peerRole) +
        " runs the older build; update that side."
      );
  }
  return (
    "Both run version " +
    own.join(".") +
    ", so the ids alone do not show which side is older; update the older side."
  );
}

export async function startBridge(options: BridgeOptions): Promise<BridgeHandle> {
  if (options.host !== undefined && options.host !== BRIDGE_HOST)
    throw new Error("Bridge must bind to 127.0.0.1 only.");
  if (!isToken(options.token))
    throw new Error("Pairing token must be 64 lowercase hex characters.");
  const port = options.port ?? BRIDGE_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535 || port === 38421)
    throw new Error("Invalid or reserved bridge port.");
  for (const value of [options.requestTimeoutMs, options.handshakeTimeoutMs, options.heartbeatMs]) {
    if (value !== undefined && (!Number.isFinite(value) || value < 1))
      throw new Error("Bridge timeouts must be positive.");
  }
  const bridgeId = id();
  const peers = new Map<WebSocket, Peer>();
  const seen = new Set<string>();
  const seenReads = new Set<string>();
  let panel: Peer | undefined;
  let active: ActiveRequest | undefined;
  let closing: Promise<void> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  // Why and when the panel was last lost, for the AE_NOT_CONNECTED message.
  let panelLoss: { reason: string; at: number } | undefined;
  const server = new WebSocketServer({ host: BRIDGE_HOST, port, maxPayload: LIMITS.jsonBytes });

  function error(socket: WebSocket, detail: AgentError, replyTo?: string): void {
    send(socket, frame("error", id(), detail, replyTo));
  }
  function clearActive(): void {
    if (active !== undefined) clearTimeout(active.timer);
    active = undefined;
  }
  function remove(peer: Peer, reason: string): void {
    peers.delete(peer.socket);
    if (panel === peer) {
      panel = undefined;
      panelLoss = { reason, at: Date.now() };
      if (active !== undefined) {
        error(
          active.client.socket,
          failure(
            "AE_NOT_CONNECTED",
            "The AE panel disconnected while a request was in flight (" + reason + ").",
            active.message.payload.request
          ),
          active.message.id
        );
        clearActive();
      }
    }
    // A disconnected requester does not cancel an already dispatched host call.
    // Keep the busy fence until its real reply or the panel disconnects.
  }
  function isReplay(requestId: string): AgentError | undefined {
    if (seen.has(requestId) || seenReads.has(requestId))
      return agentError("VALIDATION_FAILED", "Duplicate request ID; requests are never replayed.");
    return undefined;
  }
  // Called only once a request is about to be dispatched, so requests rejected
  // before dispatch (not connected, stale session, busy) never use a slot and
  // may be retried with the same ID.
  function remember(requestId: string, mutates: boolean): AgentError | undefined {
    if (!mutates) {
      // Replaying a read is harmless, so read IDs roll over instead of filling
      // the fence and blocking a long session.
      if (seenReads.size >= 8192) seenReads.delete(seenReads.values().next().value as string);
      seenReads.add(requestId);
      return undefined;
    }
    // Never evict a mutation ID and accidentally permit its replay later.
    if (seen.size >= 8192)
      return agentError(
        "LIMIT_EXCEEDED",
        "Bridge request-ID capacity reached. Restart the owning bridge, reopen the panel and inspect the new session."
      );
    seen.add(requestId);
    return undefined;
  }

  server.on("connection", (socket, request) => {
    // First: a refused socket is still read until it has closed, and an error
    // without a listener would end the process.
    socket.on("error", (cause) => {
      const peer = peers.get(socket);
      if (peer !== undefined) remove(peer, "socket error: " + cause.message);
    });
    // CEP uses bundled Node ws; browser-origin requests are never necessary.
    if (request.headers.origin !== undefined || server.clients.size > LIMITS.connections) {
      socket.close(1008, "Connection refused");
      return;
    }
    const registration = setTimeout(
      () => socket.terminate(),
      options.handshakeTimeoutMs ?? LIMITS.handshakeTimeoutMs
    );
    registration.unref();
    socket.on("close", (code) => {
      clearTimeout(registration);
      const peer = peers.get(socket);
      if (peer !== undefined) remove(peer, "connection closed, code " + code);
    });
    socket.on("pong", () => {
      const peer = peers.get(socket);
      if (peer !== undefined) peer.alive = true;
    });
    socket.on("message", (raw, binary) => {
      if (binary) {
        socket.close(1008, "JSON messages only");
        return;
      }
      let message: Envelope;
      try {
        message = parseEnvelope(raw.toString());
      } catch {
        error(
          socket,
          agentError("PROTOCOL_MISMATCH", "Invalid or incompatible bridge message.", {
            hint: MISMATCH_HINT
          })
        );
        socket.close(1008, "Invalid message");
        return;
      }
      let peer = peers.get(socket);
      if (message.kind === "register") {
        if (peer !== undefined) {
          error(
            socket,
            agentError("VALIDATION_FAILED", "Socket is already registered."),
            message.id
          );
          return;
        }
        if (!safeTokenMatch(message.payload.token, options.token)) {
          error(
            socket,
            agentError("AUTH_FAILED", "Local pairing failed.", {
              hint: "Close the old panel and install the matching paired build."
            }),
            message.id
          );
          socket.close(1008, "Pairing failed");
          return;
        }
        if (message.payload.build !== BUILD_ID) {
          error(
            socket,
            agentError(
              "PROTOCOL_MISMATCH",
              "Build mismatch: the AE panel runs " +
                BUILD_ID +
                ", the " +
                message.payload.role +
                " runs " +
                message.payload.build +
                ". " +
                olderSideNote(BUILD_ID, message.payload.build, message.payload.role),
              { hint: MISMATCH_HINT }
            ),
            message.id
          );
          socket.close(1008, "Build mismatch");
          return;
        }
        if ([...peers.values()].some((item) => item.instanceId === message.payload.instanceId)) {
          error(socket, agentError("AE_BUSY", "That instance is already connected."), message.id);
          socket.close(1008, "Duplicate instance");
          return;
        }
        if (message.payload.role === "panel" && panel !== undefined) {
          error(
            socket,
            agentError("AE_BUSY", "Another AE panel already owns this bridge.", {
              hint: "Close the other Motion MCP panel; no host is selected by guessing."
            }),
            message.id
          );
          socket.close(1008, "AE already connected");
          return;
        }
        peer = {
          socket,
          role: message.payload.role,
          instanceId: message.payload.instanceId,
          alive: true,
          missed: 0
        };
        peers.set(socket, peer);
        if (peer.role === "panel") panel = peer;
        clearTimeout(registration);
        send(socket, frame("registered", id(), { bridgeId, build: BUILD_ID }, message.id));
        return;
      }
      if (peer === undefined) {
        error(socket, agentError("AUTH_FAILED", "Register before sending requests."), message.id);
        socket.close(1008, "Not paired");
        return;
      }
      peer.alive = true;
      if (message.kind === "ping") {
        send(socket, frame("pong", id(), {}, message.id));
        return;
      }
      if (message.kind === "request" && peer.role === "client") {
        const duplicate = isReplay(message.id);
        if (duplicate !== undefined) {
          error(socket, duplicate, message.id);
          return;
        }
        if (panel === undefined) {
          error(
            socket,
            failure(
              "AE_NOT_CONNECTED",
              panelLoss === undefined
                ? "Open the Motion MCP panel in AE."
                : "The Motion MCP panel disconnected " +
                    Math.round((Date.now() - panelLoss.at) / 1000) +
                    " s ago (" +
                    panelLoss.reason +
                    ") and has not reconnected yet."
            ),
            message.id
          );
          return;
        }
        if (
          message.payload.hostSessionId !== undefined &&
          message.payload.hostSessionId !== panel.instanceId
        ) {
          error(
            socket,
            agentError("STALE_STATE", "The AE host session changed.", {
              hint: "Inspect the new session; discard previous layer IDs and revisions."
            }),
            message.id
          );
          return;
        }
        if (active !== undefined) {
          error(socket, busyError(active), message.id);
          return;
        }
        const exhausted = remember(
          message.id,
          HOST_CONTRACT.methods[message.payload.request.method].mutates
        );
        if (exhausted !== undefined) {
          error(socket, exhausted, message.id);
          return;
        }
        const target = panel;
        // Renders enforce their own budget in the client; the bridge only guards the maximum.
        const renders =
          message.payload.request.method === "renderFrame" ||
          message.payload.request.method === "renderPreview";
        const timer = setTimeout(
          () => {
            if (active?.message.id !== message.id) return;
            active.timedOut = true;
            error(
              peer.socket,
              failure(
                "TIMEOUT",
                "AE did not complete the request before the timeout.",
                message.payload.request
              ),
              message.id
            );
            // Do not free the busy fence or resend a request on an uncertain timeout.
          },
          options.requestTimeoutMs ?? (renders ? LIMITS.renderBudgetMaxMs : LIMITS.requestTimeoutMs)
        );
        timer.unref();
        active = {
          message,
          client: peer,
          panel: target,
          timer,
          timedOut: false,
          startedAt: Date.now()
        };
        send(target.socket, message);
        return;
      }
      if (message.kind === "cancel" && peer.role === "client") {
        // Only the requester may cancel, only its in-flight mutation; anything
        // else is a no-op because the request already finished or never ran.
        if (
          active !== undefined &&
          active.client === peer &&
          active.message.id === message.payload.requestId &&
          HOST_CONTRACT.methods[active.message.payload.request.method].mutates
        )
          send(active.panel.socket, message);
        return;
      }
      if (message.kind === "response" && peer.role === "panel") {
        const pending = active;
        if (
          pending === undefined ||
          pending.panel !== peer ||
          message.replyTo !== pending.message.id ||
          message.payload.hostSessionId !== peer.instanceId
        ) {
          error(
            socket,
            agentError("VALIDATION_FAILED", "Host reply does not match the in-flight request."),
            message.id
          );
          return;
        }
        if (!pending.timedOut) send(pending.client.socket, message);
        clearActive();
        return;
      }
      if (
        message.kind === "error" &&
        peer.role === "panel" &&
        active !== undefined &&
        message.replyTo === active.message.id
      ) {
        if (!active.timedOut) send(active.client.socket, message);
        clearActive();
        return;
      }
      error(
        socket,
        agentError("VALIDATION_FAILED", "Message is not allowed for this peer role."),
        message.id
      );
    });
  });
  await new Promise<void>((resolve, reject) => {
    const failed = (error: Error): void => {
      server.removeListener("listening", ready);
      reject(error);
    };
    const ready = (): void => {
      server.removeListener("error", failed);
      resolve();
    };
    server.once("error", failed);
    server.once("listening", ready);
  });
  const heartbeatMs = options.heartbeatMs ?? 5000;
  let lastBeat = Date.now();
  heartbeat = setInterval(() => {
    const now = Date.now();
    const stalled = now - lastBeat > heartbeatMs * 2;
    lastBeat = now;
    for (const peer of peers.values()) {
      if (peer.alive) peer.missed = 0;
      else if (!stalled) peer.missed += 1;
      if (peer.missed >= HEARTBEAT_MISSES) {
        remove(peer, "no heartbeat reply for " + HEARTBEAT_MISSES + " checks");
        peer.socket.terminate();
        continue;
      }
      peer.alive = false;
      peer.socket.ping();
    }
  }, heartbeatMs);
  heartbeat.unref();
  server.on("error", () => {
    void close();
  });
  async function close(): Promise<void> {
    if (closing !== undefined) return closing;
    if (heartbeat !== undefined) clearInterval(heartbeat);
    clearActive();
    for (const socket of server.clients) socket.terminate();
    peers.clear();
    panel = undefined;
    closing = new Promise<void>((resolve, reject) =>
      server.close((error) => (error === undefined ? resolve() : reject(error)))
    );
    return closing;
  }
  const address = server.address();
  if (address === null || typeof address === "string") {
    await close();
    throw new Error("Bridge has no loopback address.");
  }
  return {
    port: address.port,
    bridgeId,
    isListening: () => server.address() !== null,
    peerCount: () => peers.size,
    close
  };
}
