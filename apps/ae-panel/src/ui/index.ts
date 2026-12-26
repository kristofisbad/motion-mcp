import type { WebSocket } from "ws";
import {
  callHost,
  hostReloadScript,
  isHostNotLoaded,
  type CepHost
} from "@motion-mcp/core/host-call";
import {
  BUILD_ID,
  LIMITS,
  VERSION,
  agentError,
  frame,
  parseEnvelope,
  type HostRequest,
  type HostResult
} from "@motion-mcp/contracts";
import type * as BridgeModule from "../bridge/embedded";
import { cepExtensionPath, cepPickedImagePath } from "./cep-path";
import { createProbeGate } from "./connect-probe";
import { sanitizeDetail, type ConnectionLog } from "./connection-log";
import { blockFileDrops } from "./drop-guard";
import { createBusyFlag } from "./host-busy";
import { createMcpHttpRetry, type McpHttpRetry } from "./mcp-http-retry";
import { startChat, type Chat, type CompEntry, type PanelContext } from "./chat";

// The page's own file picker. CEP's showOpenDialogEx is not used: in After
// Effects 26.5.4 it crashes the panel's renderer as soon as a file is chosen
// (2026-12-26). CEP's Chromium adds the real path to a picked File. Nothing is
// called on cancel. Kept in a variable so an open picker is not collected.
let picker: HTMLInputElement | null = null;
function pickFile(accept: string, done: (path: string) => void): void {
  const input = document.createElement("input");
  picker = input;
  input.type = "file";
  input.accept = accept;
  input.addEventListener("change", () => {
    if (picker === input) picker = null;
    const path = (input.files?.[0] as (File & { path?: string }) | undefined)?.path;
    if (path) done(cepPickedImagePath(path));
  });
  input.click();
}

declare global {
  interface Window {
    __adobe_cep__?: CepHost & { getSystemPath(name: string): string };
    require?: (name: string) => unknown;
    cep_node?: { require(name: string): unknown };
    cep?: {
      fs?: {
        showSaveDialogEx(
          title: string,
          initialPath: string,
          fileTypes: string[],
          defaultName: string,
          friendlyFilePrefix: string,
          prompt: string,
          nameFieldLabel: string
        ): { err: number; data: string };
      };
      util?: {
        openURLInDefaultBrowser(url: string): void;
      };
    };
  }
}
blockFileDrops(window);
const statusNode = document.querySelector<HTMLElement>("#status");
const taskNode = document.querySelector<HTMLElement>("#task");
const cancelNode = document.querySelector<HTMLButtonElement>("#cancel");
let bridge: typeof BridgeModule | undefined;
let socket: WebSocket | undefined;
let disposed = false;
let busy = false;
let applying: string | undefined;
let attempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let chat: Chat | undefined;
let reads = 0;
let mcpHttpReady = false;
let mcpHttpDetail = "MCP HTTP not started";
let pairing: ReturnType<typeof BridgeModule.readPairing> | undefined;
let reloadAttempted = false;
let finishing = false;
let lastStatus = { text: "", kind: "idle", detail: "" };

// The connection log: one line per event in the per-user data folder, so a
// loss keeps its cause. It is opened by the bridge bundle (the browser bundle
// has no node builtins); without it the panel connects exactly as before.
let connectionLog: ConnectionLog = { log: () => undefined };
let logOpened = false;
function ensureConnectionLog(): void {
  if (logOpened || bridge === undefined) return;
  logOpened = true;
  try {
    connectionLog = bridge.openConnectionLog();
    connectionLog.log("panel started");
  } catch {
    // Best effort: the connection works without the log.
  }
}

// The status probe is the panel's only host call with a time limit: a hung
// After Effects must not pin the panel on "Connecting…" forever. After the
// limit the next reconnect asks again; a late answer still connects at once.
const PROBE_TIMEOUT_MS = 20_000;
const probeGate = createProbeGate({
  timeoutMs: PROBE_TIMEOUT_MS,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle),
  onTimeout: () => {
    connectionLog.log("probe timed out");
    status("● Waiting for After Effects…", "idle");
    scheduleReconnect();
  },
  onAnswer: (result) => onProbeAnswer(result)
});

// A busy MCP HTTP port is retried in the background while the panel is
// connected; the bridge connection is never touched.
const mcpRetry: McpHttpRetry = createMcpHttpRetry({
  firstDelayMs: 10_000,
  maxDelayMs: 60_000,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle),
  attempt: () => retryMcpHttp()
});

function status(text: string, kind = "idle", detail = text): void {
  lastStatus = { text, kind, detail };
  if (statusNode !== null) {
    statusNode.textContent = text;
    statusNode.dataset.kind = kind;
    statusNode.title = detail;
  }
  chat?.connection(kind);
}
// Re-show the current status with a new detail (the MCP HTTP endpoint came up).
function refreshStatusDetail(): void {
  if (lastStatus.kind === "ok")
    status(lastStatus.text, lastStatus.kind, "Build " + BUILD_ID + " · " + mcpHttpDetail);
}
// The chat's own read-only host calls, skipped while a bridge request is in flight.
async function readHost(
  method: "listComps" | "panelContext" | "inspectComp" | "selectLayers",
  params: { compId?: number; limit?: number; layerIds?: number[] }
): Promise<unknown> {
  const host = window.__adobe_cep__;
  if (busy || host === undefined) return null;
  const result = await callPanelHost(host, {
    schemaVersion: 1,
    requestId: "panel_read_" + Date.now().toString(36) + "_" + reads++,
    method,
    params
  } as HostRequest);
  return result.status === "ok" ? result.data : null;
}
function requireNode(name: string): unknown {
  const require = window.cep_node?.require ?? window.require;
  if (require === undefined) throw new Error("CEP Node is unavailable.");
  return require(name);
}
// Field report 2: the single place host calls are evaluated. While a call
// runs, the panel keeps <tmpdir>/motion-mcp-busy.json so a one-off JSX runner
// can wait instead of timing out (CEP Node's tmpdir and ExtendScript's
// Folder.temp are the same Windows %TEMP%, like the ae-motion-agent-cancel
// markers). Best effort only: a write failure never affects the host call,
// the file never carries request content, and overlapping calls keep it
// until the last one settles.
const BUSY_FILE = "motion-mcp-busy.json";
const busyFlag = createBusyFlag(
  (text) => {
    const fs = requireNode("fs") as typeof import("node:fs");
    fs.writeFileSync(busyFilePath(), text);
  },
  () => {
    const fs = requireNode("fs") as typeof import("node:fs");
    fs.rmSync(busyFilePath(), { force: true });
  },
  () => {
    const proc = requireNode("process") as { pid?: number };
    return proc.pid ?? 0;
  }
);
function busyFilePath(): string {
  const os = requireNode("os") as typeof import("node:os");
  const path = requireNode("path") as typeof import("node:path");
  return path.join(os.tmpdir(), BUSY_FILE);
}
async function callPanelHost(host: CepHost, request: HostRequest): Promise<HostResult> {
  busyFlag.begin(request.method);
  try {
    return await callHost(host, request);
  } finally {
    busyFlag.end();
  }
}
function extensionPath(): string {
  const raw = window.__adobe_cep__?.getSystemPath("extension");
  if (raw === undefined) throw new Error("CEP host API is unavailable.");
  return cepExtensionPath(raw);
}
function send(target: WebSocket, message: Parameters<typeof JSON.stringify>[0]): void {
  if (!disposed && target === socket && target.readyState === 1)
    target.send(JSON.stringify(message));
}
// Best-effort: the host stops before its next operation and reports partial.
function cancelApply(requestId: string): void {
  if (applying !== requestId) return;
  try {
    bridge?.requestCancel(requestId);
    if (taskNode !== null) taskNode.textContent = "Cancelling…";
    if (cancelNode !== null) cancelNode.disabled = true;
  } catch {
    if (taskNode !== null) taskNode.textContent = "Cancel failed; the plan continues.";
  }
}
function scheduleReconnect(): void {
  if (disposed || reconnectTimer !== undefined) return;
  const delay = Math.min(1000 * Math.pow(2, attempt++), 10_000);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    void connect();
  }, delay);
}
async function dispatch(target: WebSocket, sessionId: string, request: HostRequest): Promise<void> {
  if (busy) {
    send(
      target,
      frame(
        "error",
        bridge!.instanceId(),
        agentError("AE_BUSY", "The previous host call is still in flight."),
        request.requestId
      )
    );
    return;
  }
  const host = window.__adobe_cep__;
  if (host === undefined) {
    send(
      target,
      frame(
        "error",
        bridge!.instanceId(),
        agentError("UNSUPPORTED", "CEP host API is unavailable."),
        request.requestId
      )
    );
    return;
  }
  busy = true;
  if (request.method === "applyBatch") {
    applying = request.requestId;
    if (cancelNode !== null) {
      cancelNode.hidden = false;
      cancelNode.disabled = false;
    }
  }
  if (taskNode !== null)
    taskNode.textContent = request.method === "applyBatch" ? "Applying…" : "Inspecting…";
  const result = await callPanelHost(host, request);
  // The fence is released only by AE's actual callback, not a client timeout.
  busy = false;
  if (applying === request.requestId) {
    applying = undefined;
    if (cancelNode !== null) cancelNode.hidden = true;
    try {
      bridge?.clearCancel(request.requestId);
    } catch {
      // A leftover marker names a finished request; npm run logs:clean removes it.
    }
  }
  send(
    target,
    frame("response", bridge!.instanceId(), { hostSessionId: sessionId, result }, request.requestId)
  );
  if (taskNode !== null)
    taskNode.textContent =
      result.status === "ok"
        ? request.method === "applyBatch"
          ? "Last task: " + request.params.batch.summary + "."
          : "Last task: " + request.method + "."
        : (result.error?.message ?? "Host call failed.");
}
// Starts the read-only status probe. The gate refuses a second probe while an
// earlier one is unanswered; connect() checks the gate before calling here.
function startProbe(host: CepHost): void {
  if (bridge === undefined) return;
  const request = {
    schemaVersion: 1,
    requestId: bridge.instanceId(),
    method: "status",
    params: {}
  } as HostRequest;
  probeGate.start(callPanelHost(host, request).catch(() => undefined));
}

// Reloads the installed host file once per connect() after a not-loaded
// answer: a fixed evalScript on <extension>/jsx/host.jsx (the CEP manifest's
// ScriptPath). Nothing received is evaluated. CEP runs evalScript calls in
// order, so the probe sent right after it sees the result, and the probe's time
// limit also covers a reload that never answers.
function reloadHost(host: CepHost): void {
  try {
    host.evalScript(hostReloadScript(extensionPath() + "/jsx/host.jsx"), (raw) =>
      connectionLog.log(/^EvalScript error/i.test(raw) ? "host reload failed" : "host reloaded")
    );
  } catch {
    // The probe that follows reports the state.
  }
}

function onProbeAnswer(result: HostResult | undefined): void {
  if (disposed) return;
  const host = window.__adobe_cep__;
  if (result !== undefined && result.status === "ok") {
    void finishConnect();
    return;
  }
  if (result !== undefined && host !== undefined && isHostNotLoaded(result) && !reloadAttempted) {
    reloadAttempted = true;
    reloadHost(host);
    startProbe(host);
    return;
  }
  status("● Error — " + (result?.error?.message ?? "The status probe could not run."), "error");
  scheduleReconnect();
}

// One background attempt at the MCP HTTP endpoint. Success updates the ready
// flag and the status tooltip; any failure keeps the retry loop alive.
async function retryMcpHttp(): Promise<boolean> {
  if (disposed || bridge === undefined || pairing === undefined || socket === undefined)
    return true;
  try {
    const http = await bridge.ensureMcpHttp(pairing);
    mcpHttpReady = true;
    mcpHttpDetail = "MCP HTTP http://127.0.0.1:" + http.port + "/mcp";
    refreshStatusDetail();
    return true;
  } catch {
    return false;
  }
}

async function connect(): Promise<void> {
  // A late probe answer may have connected while the reconnect timer ran.
  if (disposed || finishing || socket !== undefined || probeGate.inFlight) return;
  try {
    status("Connecting…");
    bridge ??= requireNode(extensionPath() + "/bridge/embedded.cjs") as typeof BridgeModule;
    ensureConnectionLog();
    pairing = bridge.readPairing(extensionPath());
    const host = window.__adobe_cep__;
    if (host === undefined) throw new Error("CEP host API is unavailable.");
    reloadAttempted = false;
    startProbe(host);
  } catch (error) {
    status(
      "● Error — " + (error instanceof Error ? error.message : "Panel startup failed."),
      "error"
    );
    scheduleReconnect();
  }
}

// Everything after an answered probe: the bridge, the MCP HTTP endpoint (with
// its background retry) and the socket itself. One run and one socket at a time.
async function finishConnect(): Promise<void> {
  if (finishing || socket !== undefined) return;
  finishing = true;
  if (reconnectTimer !== undefined) {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  }
  try {
    await openConnection();
  } finally {
    finishing = false;
  }
}
async function openConnection(): Promise<void> {
  let opened: WebSocket | undefined;
  try {
    if (disposed || bridge === undefined || pairing === undefined) return;
    const active = pairing;
    await bridge.ensureBridge(active);
    // Stage 19: also serve the MCP tools on loopback HTTP. A failure here never
    // breaks the chat or bridge; the status line says so and a background
    // retry takes over once the panel is connected.
    mcpHttpDetail = "MCP HTTP not started";
    try {
      const http = await bridge.ensureMcpHttp(active);
      mcpHttpReady = true;
      mcpHttpDetail = "MCP HTTP http://127.0.0.1:" + http.port + "/mcp";
      mcpRetry.stop();
    } catch (error) {
      mcpHttpReady = false;
      mcpHttpDetail =
        "MCP HTTP unavailable (" + (error instanceof Error ? error.message : "unknown") + ")";
    }
    if (disposed) {
      mcpHttpReady = false;
      await bridge.shutdownOwnedBridge();
      await bridge.shutdownMcpHttp();
      return;
    }
    const sessionId = bridge.instanceId();
    const registrationId = bridge.instanceId();
    opened = bridge.createSocket(active.port);
    socket = opened;
    const current = opened;
    const handshake = setTimeout(() => {
      status("● Error — pairing timed out", "error");
      current.terminate();
    }, LIMITS.handshakeTimeoutMs);
    current.on("open", () =>
      send(
        current,
        frame("register", registrationId, {
          role: "panel",
          instanceId: sessionId,
          token: active.token,
          build: BUILD_ID
        })
      )
    );
    current.on("message", (raw, binary) => {
      if (disposed || socket !== current) return;
      try {
        if (binary) throw new Error("Unexpected binary message.");
        const message = parseEnvelope(raw.toString());
        if (message.kind === "registered" && message.replyTo === registrationId) {
          clearTimeout(handshake);
          attempt = 0;
          connectionLog.log("connected");
          status("● Connected · v" + VERSION, "ok", "Build " + BUILD_ID + " · " + mcpHttpDetail);
          if (!mcpHttpReady) mcpRetry.start();
        } else if (message.kind === "request") {
          void dispatch(current, sessionId, message.payload.request);
        } else if (message.kind === "cancel") {
          cancelApply(message.payload.requestId);
        } else if (message.kind === "error") {
          status("● Error — " + message.payload.message, "error", message.payload.hint);
        }
      } catch {
        status("● Error — incompatible bridge", "error");
        current.terminate();
      }
    });
    current.on("error", () => {
      status("● Error — bridge unavailable", "error");
    });
    current.on("close", (code, reason) => {
      clearTimeout(handshake);
      if (socket === current) {
        socket = undefined;
        mcpRetry.stop();
        const detail =
          typeof reason === "string"
            ? reason
            : ((reason as { toString?: () => string } | undefined)?.toString?.() ?? "");
        connectionLog.log(
          "disconnected code=" + code + (detail === "" ? "" : " reason=" + sanitizeDetail(detail))
        );
        status("● Disconnected", "error");
        scheduleReconnect();
      }
    });
  } catch (error) {
    opened?.terminate();
    status(
      "● Error — " + (error instanceof Error ? error.message : "Panel startup failed."),
      "error"
    );
    scheduleReconnect();
  }
}
window.addEventListener("beforeunload", () => {
  disposed = true;
  mcpHttpReady = false;
  connectionLog.log("page unloading");
  probeGate.cancel();
  mcpRetry.stop();
  if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
  socket?.terminate();
  void bridge?.shutdownOwnedBridge();
  void bridge?.shutdownMcpHttp();
});
cancelNode?.addEventListener("click", () => {
  if (applying !== undefined) cancelApply(applying);
});
try {
  let storage: Storage | undefined;
  try {
    storage = window.localStorage;
  } catch {
    // The model choice is then not remembered.
  }
  chat = startChat(requireNode, extensionPath(), {
    storage,
    isMcpHttpReady: () => mcpHttpReady,
    isBridgeReady: () => bridge?.ownsBridge() === true,
    // Codex's sign-in page opens in the user's own browser.
    openUrl: (url) => window.cep?.util?.openURLInDefaultBrowser(url),
    host: {
      async listComps() {
        const data = (await readHost("listComps", { limit: LIMITS.compPage })) as {
          comps: CompEntry[];
        } | null;
        return data?.comps ?? null;
      },
      async panelContext(compId) {
        return (await readHost(
          "panelContext",
          compId === null ? {} : { compId }
        )) as PanelContext | null;
      },
      pickImage: (done) => pickFile(".png,.jpg,.jpeg", done),
      pickTemplate: (done) => pickFile(".json", done),
      pickTemplateTarget(name) {
        // The exported file keeps the template's id as its name, so the library
        // accepts it back on import.
        const result = window.cep?.fs?.showSaveDialogEx(
          "Export template",
          "",
          ["json"],
          name + ".json",
          "",
          "",
          ""
        );
        const path = result && result.err === 0 ? result.data : undefined;
        return path ? cepPickedImagePath(path) : null;
      },
      async previewTemplate(id) {
        if (bridge === undefined) throw new Error("The panel's own bridge is not running.");
        return bridge.previewTemplateInAe(id);
      },
      async layerNames(compId, layerIds) {
        const data = (await readHost("inspectComp", { compId })) as {
          layers: { id: number; name: string }[];
        } | null;
        if (data === null) return null;
        const names: Record<number, string> = {};
        for (const layer of data.layers)
          if (layerIds.includes(layer.id)) names[layer.id] = layer.name;
        return names;
      },
      async selectLayers(compId, layerIds) {
        return (await readHost("selectLayers", { compId, layerIds })) !== null;
      },
      saveImage(bytes, extension) {
        try {
          const fs = requireNode("fs") as typeof import("node:fs");
          const os = requireNode("os") as typeof import("node:os");
          const path = requireNode("path") as typeof import("node:path");
          const folder = path.join(os.tmpdir(), "ae-motion-agent-refs");
          fs.mkdirSync(folder, { recursive: true });
          // Pasted references are temporary: drop the ones older than a day.
          for (const name of fs.readdirSync(folder)) {
            const file = path.join(folder, name);
            if (Date.now() - fs.statSync(file).mtimeMs > 86_400_000)
              fs.rmSync(file, { force: true });
          }
          const file = path.join(folder, "ref-" + Date.now().toString(36) + "." + extension);
          fs.writeFileSync(file, bytes);
          return file;
        } catch {
          return null;
        }
      }
    }
  });
} catch {
  // The connection status still works without the chat.
}
void connect();
