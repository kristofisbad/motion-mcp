// Startup/reuse pattern adapted from verified figma-to-ae 1e6e178.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { WebSocket } from "ws";
import { BRIDGE_PORT, MCP_HTTP_PORT, isId, isRecord, isToken, LIMITS } from "@motion-mcp/contracts";
import {
  AeBridgeClient,
  createAuditLog,
  startBridge,
  userPaths,
  type BridgeHandle
} from "@motion-mcp/core";
import { startMcpHttp, type McpHttpHandle } from "./mcp-http";

export interface Pairing {
  schemaVersion: 1;
  port: number;
  token: string;
}
export interface Startup {
  state: "STARTED" | "OWNED_RUNNING" | "EXISTING_INSTANCE";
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
    .catch(async (error: unknown) => {
      if (!isRecord(error) || error.code !== "EADDRINUSE") throw error;
      // A bound port is not proof of compatibility. Authenticate as a non-host.
      const probe = new AeBridgeClient({ port: pairing.port, token: pairing.token });
      try {
        await probe.connect();
      } finally {
        await probe.close();
      }
      return { state: "EXISTING_INSTANCE" as const, port: pairing.port };
    });
  starting = attempt;
  try {
    return await attempt;
  } finally {
    if (starting === attempt) starting = undefined;
  }
}
export async function shutdownOwnedBridge(): Promise<void> {
  const active = owned;
  owned = undefined;
  ownedToken = undefined;
  if (active?.isListening()) await active.close();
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
  const client = new AeBridgeClient({ port: pairing.port, token: pairing.token });
  const audit = createAuditLog(userPaths().auditDir, randomUUID());
  const attempt = startMcpHttp({
    port: MCP_HTTP_PORT,
    token: pairing.token,
    host: client,
    audit: audit.write,
    panelBuild: () => client.panelBuild
  })
    .then((handle) => {
      ownedHttp = handle;
      ownedHttpToken = pairing.token;
      ownedHttpClient = client;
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
  if (active?.isListening()) await active.close();
  if (client !== undefined) await client.close();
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
