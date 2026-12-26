// Startup/reuse pattern adapted from verified figma-to-ae 1e6e178.
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { WebSocket } from "ws";
import {
  BRIDGE_PORT,
  MCP_HTTP_PORT,
  agentError,
  isId,
  isRecord,
  isToken,
  LIMITS
} from "@motion-mcp/contracts";
import {
  AeBridgeClient,
  MotionAgentError,
  TemplateLibraryError,
  createAuditLog,
  readLibraryTemplate,
  sharedVideoExporter,
  startBridge,
  userPaths,
  type BridgeHandle
} from "@motion-mcp/core";
import { previewTemplate, type TemplatePreview } from "../../../mcp-server/src/template-preview";
import { startMcpHttp, type McpHttpHandle } from "./mcp-http";
import { panelApproval } from "../agent/approval";
import { createConnectionLog, type ConnectionLog } from "../ui/connection-log";

export interface Pairing {
  schemaVersion: 1;
  port: number;
  token: string;
}
export interface Startup {
  state: "STARTED" | "OWNED_RUNNING";
  port: number;
}
let owned: BridgeHandle | undefined;
let ownedToken: string | undefined;
let starting: Promise<Startup> | undefined;
// Stage 19: the loopback MCP HTTP endpoint served by the panel itself. Same
// ownership rules as the bridge: one owner per process; a taken port is
// reported, never crashed over and never sent the token.
export interface McpHttpStartup {
  state: "STARTED" | "OWNED_RUNNING";
  port: number;
}
let ownedHttp: McpHttpHandle | undefined;
let ownedHttpToken: string | undefined;
let ownedHttpClient: AeBridgeClient | undefined;
let startingHttp: Promise<McpHttpStartup> | undefined;
const EXPORT_WATCH_MS = 15_000;
let exportWatch: ReturnType<typeof setInterval> | undefined;

// The development installer writes pairing.json into the extension folder,
// and that file wins. A released panel ships without one: its token lives in
// the per-user data folder (Stage 19 packaging), created once on first start
// (exclusive create, owner-only mode) and kept across panel updates.
export function readPairing(
  extensionPath: string,
  userPairingFile: string = userPaths().pairingFile
): Pairing {
  try {
    return parsePairing(readFileSync(join(extensionPath, "pairing.json"), "utf8"));
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  try {
    return parsePairing(readFileSync(userPairingFile, "utf8"), userPairingFile);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  const created: Pairing = {
    schemaVersion: 1,
    port: BRIDGE_PORT,
    token: randomBytes(32).toString("hex")
  };
  mkdirSync(dirname(userPairingFile), { recursive: true });
  try {
    writeFileSync(userPairingFile, JSON.stringify(created) + "\n", { flag: "wx", mode: 0o600 });
  } catch (error) {
    // Another panel instance created it first: use that one.
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      return parsePairing(readFileSync(userPairingFile, "utf8"), userPairingFile);
    throw error;
  }
  return created;
}
function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}
// userFile: the per-user pairing file, which a reinstall does not replace.
function parsePairing(text: string, userFile?: string): Pairing {
  const message =
    userFile === undefined
      ? "The panel is not paired. Reinstall the panel."
      : "The pairing file " + userFile + " is damaged. Delete it and reopen the panel.";
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(message);
  }
  if (
    !isRecord(raw) ||
    raw.schemaVersion !== 1 ||
    raw.port !== BRIDGE_PORT ||
    !isToken(raw.token) ||
    Object.keys(raw).length !== 3
  )
    throw new Error(message);
  return { schemaVersion: 1, port: raw.port, token: raw.token };
}
export function instanceId(): string {
  return randomBytes(16).toString("hex");
}

// The panel's connection log lives in the per-user data folder (never in the
// extension folder, so a panel update keeps it). Built here, in the Node
// bundle: the browser bundle has no node builtins to resolve the folder or
// touch the file. Best effort — the caller falls back to a silent log.
export function openConnectionLog(): ConnectionLog {
  const file = join(userPaths().dir, "logs", "connection.log");
  try {
    mkdirSync(dirname(file), { recursive: true });
  } catch {
    // The log's own writes fail softly too.
  }
  return createConnectionLog({
    file,
    fs: {
      append: (target, text) => appendFileSync(target, text),
      read: (target) => readFileSync(target, "utf8"),
      write: (target, text) => writeFileSync(target, text),
      size: (target) => statSync(target).size
    }
  });
}
export function createSocket(port: number): WebSocket {
  if (port !== BRIDGE_PORT) throw new Error("Invalid receiver port.");
  return new WebSocket("ws://127.0.0.1:" + port, {
    maxPayload: LIMITS.jsonBytes,
    handshakeTimeout: LIMITS.handshakeTimeoutMs
  });
}
export async function ensureBridge(pairing: Pairing): Promise<Startup> {
  if (owned?.isListening()) {
    if (ownedToken !== pairing.token || owned.port !== pairing.port)
      throw new Error("Close the old panel before changing pairing.");
    return { state: "OWNED_RUNNING", port: owned.port };
  }
  if (starting !== undefined) return starting;
  const attempt = startBridge({ port: pairing.port, token: pairing.token })
    .then((handle) => {
      owned = handle;
      ownedToken = pairing.token;
      return { state: "STARTED" as const, port: handle.port };
    })
    .catch((error: unknown) => {
      if (!isRecord(error) || error.code !== "EADDRINUSE") throw error;
      // Never contact whatever holds the port: it may be another program
      // waiting for the token. A second AE could not share the bridge anyway
      // (one panel per bridge), so both are reported alike.
      throw new Error(
        "Port " +
          pairing.port +
          " is in use by another After Effects or app. Close it; the panel retries by itself."
      );
    });
  starting = attempt;
  try {
    return await attempt;
  } finally {
    if (starting === attempt) starting = undefined;
  }
}
// True only while this process itself listens on the bridge port. Everything
// in the panel that sends the token to that port checks it first.
export function ownsBridge(): boolean {
  return owned?.isListening() === true;
}
export async function shutdownOwnedBridge(): Promise<void> {
  const active = owned;
  owned = undefined;
  ownedToken = undefined;
  if (active?.isListening()) await active.close();
}

// The refusal every panel call that needs the bridge gives while it is down.
function bridgeNotRunning(): MotionAgentError {
  return new MotionAgentError(
    agentError("AE_NOT_CONNECTED", "The panel's own bridge is not running.", {
      hint: "Check the panel's status line; another After Effects or app may hold its port."
    })
  );
}
// A token supplier that refuses while the panel's own bridge is not running.
export function ownBridgeToken(read: () => string, ready: () => boolean): () => string {
  return () => {
    if (!ready()) throw bridgeNotRunning();
    return read();
  };
}

// The MCP HTTP endpoint shares one AeBridgeClient to the panel's own bridge
// (loopback, pairing token) and one audit log in the per-user data folder.
export async function ensureMcpHttp(pairing: Pairing): Promise<McpHttpStartup> {
  if (ownedHttp?.isListening()) {
    if (ownedHttpToken !== pairing.token)
      throw new Error("Close the old panel before changing pairing.");
    return { state: "OWNED_RUNNING", port: ownedHttp.port };
  }
  if (startingHttp !== undefined) return startingHttp;
  const client = new AeBridgeClient({
    port: pairing.port,
    token: ownBridgeToken(() => pairing.token, ownsBridge)
  });
  const audit = createAuditLog(userPaths().auditDir, randomUUID());
  const attempt = startMcpHttp({
    port: MCP_HTTP_PORT,
    token: pairing.token,
    host: client,
    audit: audit.write,
    panelBuild: () => client.panelBuild,
    // Only sessions carrying the panel chat header receive it (mcp-http.ts).
    approve: panelApproval
  })
    .then((handle) => {
      ownedHttp = handle;
      ownedHttpToken = pairing.token;
      ownedHttpClient = client;
      // A render outlives the server process that started it (panel reload, an
      // outside client that closed). The panel looks for one now and then, so
      // its video is delivered without anyone asking.
      const watchExport = (): void =>
        void sharedVideoExporter()
          .resume()
          .catch(() => undefined);
      watchExport();
      if (exportWatch !== undefined) clearInterval(exportWatch);
      exportWatch = setInterval(watchExport, EXPORT_WATCH_MS);
      (exportWatch as { unref?: () => void }).unref?.();
      return { state: "STARTED" as const, port: handle.port };
    })
    .catch((error: unknown) => {
      if (!isRecord(error) || error.code !== "EADDRINUSE") throw error;
      // Never send the token to whatever holds the port (it may be another
      // program waiting for it); a second AE or another app is reported alike.
      throw new Error("The MCP HTTP port is in use (another After Effects or app).");
    });
  startingHttp = attempt;
  try {
    return await attempt;
  } finally {
    if (startingHttp === attempt) startingHttp = undefined;
  }
}
export async function shutdownMcpHttp(): Promise<void> {
  const active = ownedHttp;
  const client = ownedHttpClient;
  ownedHttp = undefined;
  ownedHttpToken = undefined;
  ownedHttpClient = undefined;
  if (exportWatch !== undefined) clearInterval(exportWatch);
  exportWatch = undefined;
  if (active?.isListening()) await active.close();
  if (client !== undefined) await client.close();
}

// The Templates page's "Preview in AE" (Stage 3): reads the template fresh,
// builds its demo comp through the same server path, shared client and tool
// gate the HTTP sessions use, then opens the comp in the viewer.
export async function previewTemplateInAe(id: string): Promise<TemplatePreview> {
  if (!ownsBridge()) throw bridgeNotRunning();
  const client = ownedHttpClient;
  const http = ownedHttp;
  if (client === undefined || http === undefined)
    throw new Error("The panel's MCP endpoint is not running; reopen the panel.");
  const template = readLibraryTemplate(id);
  if (template === null) throw new TemplateLibraryError("This template is no longer there.");
  const preview = await previewTemplate(client, template, { toolGate: http.toolGate });
  // selectLayers is marked mutating, so the call pins the host session an
  // inspection just reported; an empty list only opens the comp in the viewer.
  // The comp exists by now, so a busy After Effects here is no failed preview.
  try {
    const seen = await client.call("inspectComp", { compId: preview.compId });
    if (seen.result.status === "ok")
      await client.call(
        "selectLayers",
        { compId: preview.compId, layerIds: [] },
        seen.hostSessionId
      );
  } catch (error) {
    if (!(error instanceof MotionAgentError)) throw error;
  }
  return preview;
}

// Cancel markers (Stage 8b): the host checks for this file between operations.
// CEP Node's tmpdir and ExtendScript's Folder.temp are the same Windows %TEMP%.
const CANCEL_FOLDER = "ae-motion-agent-cancel";
function cancelMarker(requestId: string): string {
  if (!isId(requestId)) throw new Error("Invalid request ID.");
  return join(tmpdir(), CANCEL_FOLDER, requestId);
}
export function requestCancel(requestId: string): void {
  const path = cancelMarker(requestId);
  mkdirSync(join(tmpdir(), CANCEL_FOLDER), { recursive: true });
  writeFileSync(path, "");
}
export function clearCancel(requestId: string): void {
  rmSync(cancelMarker(requestId), { force: true });
}
