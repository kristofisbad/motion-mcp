import { BATCH_CONTRACT, batchProblem, type HostBatch } from "./batch";
import { OWNER_ACTIONS, type OwnerAction } from "./owner-actions";
export * from "./batch";
export * from "./plan";
export * from "./inspection";
export * from "./owner-actions";
export * from "./tool-result";
export * from "./scene";
export * from "./signature";
export * from "./expression";
export * from "./presets";
export * from "./template-formula";
export * from "./template";

export const SCHEMA_VERSION = 1;
// Mutations require the session-pinned protocol; refuse older read-only bridges.
export const PROTOCOL = "ae-motion-agent/3";
// Release version; tests keep it equal to the root package.json version.
export const VERSION = "0.10.0";
export const BRIDGE_HOST = "127.0.0.1";
export const BRIDGE_PORT = 38422;
// Loopback MCP endpoint the panel serves for other apps (Stage 19); figma-to-ae
// uses 38421.
export const MCP_HTTP_PORT = 38423;
export const CEP_BUNDLE_ID = "local.ae-motion-agent";
export const LIMITS = {
  jsonBytes: 2 * 1024 * 1024,
  jsonDepth: 32,
  requestTimeoutMs: 30_000,
  handshakeTimeoutMs: 3_000,
  connections: 8,
  inspectLayers: 1000,
  // Detailed layer inspection is requested in chunks under one revision.
  inspectChunk: 100,
  inspectKeys: 2000,
  inspectTextKeys: 60,
  inspectVectorKeyed: 100,
  fontPage: 500,
  compPage: 500,
  itemPage: 200,
  // ae_render_frame: frames per call and the PNG wait budget (render timeout).
  renderFrames: 6,
  renderTimeoutMs: 120_000,
  // ae_render_frame total budget (default/max), comps per call, preview overrides,
  // contact-sheet tiles per call, and how long a tool call waits for a running one
  // before AE_BUSY.
  renderBudgetMs: 90_000,
  renderBudgetMaxMs: 300_000,
  renderComps: 8,
  renderOverrides: 20,
  sheetFrames: 16,
  busyWaitMs: 2000,
  // Post-apply structural checks: layers per check (frames share renderFrames).
  checkLayers: 100,
  // Post-apply motion checks: layers per sampleMotion call and sampled frames.
  motionLayers: 40,
  motionSamples: 300,
  // ae_analyze_motion: comps per call and keys read across them.
  motionComps: 8,
  motionKeys: 4000,
  // ae_motion_graph: properties per call.
  graphProperties: 4,
  // ae_explain_comp: layers per page, and per-layer entry/text bounds.
  explainPage: 50,
  explainKeyed: 100,
  explainExpressions: 50,
  explainExpressionText: 160,
  // ae_check_project: per host page, layers and reported expressions, the time
  // after which it ends, and the hard stop inside one heavy layer; ids or names
  // listed per entry; the whole call's default budget and entries per list.
  checkProjectLayers: 300,
  checkProjectExpressions: 400,
  checkProjectMs: 3000,
  checkProjectStopMs: 12_000,
  checkProjectPlaces: 20,
  checkProjectBudgetMs: 50_000,
  checkProjectList: 20,
  checkProjectListMax: 200
} as const;

export const ERROR_CODES = [
  "AE_NOT_CONNECTED",
  "AE_BUSY",
  "AUTH_FAILED",
  "PROTOCOL_MISMATCH",
  "NO_PROJECT",
  "NO_ACTIVE_COMP",
  "COMP_NOT_FOUND",
  "LAYER_NOT_FOUND",
  "LAYER_LOCKED",
  "PROPERTY_NOT_FOUND",
  "PROPERTY_NOT_ANIMATABLE",
  "INVALID_VALUE",
  "FONT_MISSING",
  "STALE_STATE",
  "LIMIT_EXCEEDED",
  "VALIDATION_FAILED",
  "HOST_EXCEPTION",
  "TIMEOUT",
  "RENDER_FAILED",
  "UNSUPPORTED",
  "CANCELLED"
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export interface AgentError {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  partialChanges: boolean;
  hint: string;
  operationIndex?: number;
  aeDetail?: string;
  /** AE_BUSY: the host call still running. */
  busy?: { method: string; seconds: number };
}

// Data-only descriptors are also embedded in the handwritten ES3 host by the build.
// The same operation descriptors/properties drive both Node and ES3 validation.
export const HOST_CONTRACT = {
  schemaVersion: SCHEMA_VERSION,
  limits: LIMITS,
  batch: BATCH_CONTRACT,
  ownerActions: OWNER_ACTIONS,
  methods: {
    status: { mutates: false, params: {} },
    inspectProject: { mutates: false, params: {} },
    inspectComp: { mutates: false, params: { compId: { type: "id" } } },
    // Video export (0.10): the saved project path, unsaved changes and the
    // comp facts aerender needs. Read-only; compId optional like inspectComp.
    exportInfo: { mutates: false, params: { compId: { type: "id" } } },
    // Checkpoints (0.10): where the project is saved, without needing a comp.
    projectFile: { mutates: false, params: {} },
    inspectLayers: {
      mutates: false,
      params: {
        compId: { type: "id" },
        layerIds: { type: "ids", max: 1000 },
        measureFrame: { type: "frame" },
        pathPoints: { type: "flag" }
      }
    },
    listFonts: {
      mutates: false,
      params: { offset: { type: "offset" }, limit: { type: "limit", max: LIMITS.fontPage } }
    },
    renderFrame: {
      mutates: false,
      params: {
        compId: { type: "id" },
        frames: { type: "frames", max: LIMITS.renderFrames, required: true }
      }
    },
    // Preview with overrides: renders a temporary duplicate comp that carries the
    // overrides (the original is never touched); removePreview deletes the copy
    // after the PNG files are complete (D4).
    renderPreview: {
      mutates: true,
      params: {
        compId: { type: "id" },
        frames: { type: "frames", max: LIMITS.renderFrames, required: true },
        overrides: { type: "overrides", max: LIMITS.renderOverrides, required: true }
      }
    },
    removePreview: { mutates: true, params: { compId: { type: "id", required: true } } },
    checkLayers: {
      mutates: false,
      params: {
        compId: { type: "id", required: true },
        layerIds: { type: "ids", max: LIMITS.checkLayers, required: true },
        frames: { type: "frames", max: LIMITS.renderFrames, required: true }
      }
    },
    // Post-apply motion checks: per-frame transform samples over a frame range.
    sampleMotion: {
      mutates: false,
      params: {
        compId: { type: "id", required: true },
        layerIds: { type: "ids", max: LIMITS.motionLayers, required: true },
        fromFrame: { type: "frame", required: true },
        toFrame: { type: "frame", required: true },
        step: { type: "frame", required: true }
      }
    },
    // ae_analyze_motion: raw keys (time, interpolation, ease, value) of whole comps.
    motionKeys: {
      mutates: false,
      params: { compIds: { type: "ids", max: LIMITS.motionComps } }
    },
    // ae_motion_graph: one property's values (expressions included) over a range;
    // without a range, from its first key to its last.
    sampleProperty: {
      mutates: false,
      params: {
        compId: { type: "id" },
        layerId: { type: "id", required: true },
        property: { type: "propertyName", required: true },
        effectIndex: { type: "id" },
        fromFrame: { type: "frame" },
        toFrame: { type: "frame" }
      }
    },
    listComps: {
      mutates: false,
      params: { offset: { type: "offset" }, limit: { type: "limit", max: LIMITS.compPage } }
    },
    listItems: {
      mutates: false,
      params: {
        type: { type: "itemType" },
        folderId: { type: "folderId" },
        offset: { type: "offset" },
        limit: { type: "limit", max: LIMITS.itemPage }
      }
    },
    // ae_check_project (0.10): one page of names, uses, missing files and
    // evaluated expressions, from an item (and a layer inside that comp) on.
    checkProject: {
      mutates: false,
      params: { offset: { type: "offset" }, layerOffset: { type: "offset" } }
    },
    listEffects: { mutates: false, params: {} },
    // Stage 10c: the chat panel's + menu (current frame, selected layers).
    panelContext: { mutates: false, params: { compId: { type: "id" } } },
    // Stage 11: the chat's "Changed:" links. Opens the comp and selects exactly
    // these layers; no undo group, no project data change. Marked mutating so
    // the read-only ae:query client can never call it.
    selectLayers: {
      mutates: true,
      params: {
        compId: { type: "id", required: true },
        layerIds: { type: "ids", max: LIMITS.inspectLayers, required: true }
      }
    },
    explainLayers: {
      mutates: false,
      params: {
        compId: { type: "id" },
        offset: { type: "offset" },
        limit: { type: "limit", max: LIMITS.explainPage }
      }
    },
    applyBatch: { mutates: true, params: { batch: { type: "batch", required: true } } }
  }
} as const;
export type HostMethod = keyof typeof HOST_CONTRACT.methods;
// Panel and MCP server must run the same build: same version, protocol and host
// contract. FNV-1a keeps the digest browser-safe and deterministic.
function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
export const BUILD_ID = VERSION + "+" + digest(PROTOCOL + JSON.stringify(HOST_CONTRACT));
export function isBuildId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]+\.[0-9]+\.[0-9]+\+[0-9a-f]{8}$/.test(value);
}
export interface HostParams {
  status: Record<string, never>;
  inspectProject: Record<string, never>;
  inspectComp: { compId?: number };
  exportInfo: { compId?: number };
  projectFile: Record<string, never>;
  inspectLayers: {
    compId?: number;
    layerIds?: number[];
    measureFrame?: number;
    pathPoints?: true;
  };
  listFonts: { offset?: number; limit?: number };
  explainLayers: { compId?: number; offset?: number; limit?: number };
  listComps: { offset?: number; limit?: number };
  listItems: {
    type?: "comp" | "footage" | "folder" | "solid";
    folderId?: number;
    offset?: number;
    limit?: number;
  };
  checkProject: { offset?: number; layerOffset?: number };
  listEffects: Record<string, never>;
  panelContext: { compId?: number };
  selectLayers: { compId: number; layerIds: number[] };
  renderFrame: { compId?: number; frames: number[] };
  renderPreview: { compId?: number; frames: number[]; overrides: PreviewOverride[] };
  removePreview: { compId: number };
  checkLayers: { compId: number; layerIds: number[]; frames: number[] };
  sampleMotion: {
    compId: number;
    layerIds: number[];
    fromFrame: number;
    toFrame: number;
    step: number;
  };
  motionKeys: { compIds?: number[] };
  sampleProperty: {
    compId?: number;
    layerId: number;
    property: string;
    effectIndex?: number;
    fromFrame?: number;
    toFrame?: number;
  };
  applyBatch: { batch: HostBatch };
}
export type HostRequest = {
  [M in HostMethod]: { schemaVersion: 1; requestId: string; method: M; params: HostParams[M] };
}[HostMethod];
export interface HostResult {
  schemaVersion: 1;
  requestId: string;
  status: "ok" | "error" | "partial";
  data: JsonValue;
  warnings: string[];
  createdLayerIds: number[];
  changedLayerIds: number[];
  durationMs: number;
  revision?: string;
  error?: AgentError;
}
export interface HostReply {
  hostSessionId: string;
  result: HostResult;
}

type Frame<K extends string, P> = {
  schemaVersion: 1;
  protocol: typeof PROTOCOL;
  kind: K;
  id: string;
  payload: P;
};
export type Envelope =
  | Frame<
      "register",
      { role: "client" | "panel"; instanceId: string; token: string; build: string }
    >
  | (Frame<"registered", { bridgeId: string; build: string }> & { replyTo: string })
  | Frame<"request", { request: HostRequest; hostSessionId?: string }>
  // Best-effort stop of the in-flight mutation between host operations.
  | Frame<"cancel", { requestId: string }>
  | (Frame<"response", HostReply> & { replyTo: string })
  | (Frame<"error", AgentError> & { replyTo?: string })
  | Frame<"ping", Record<string, never>>
  | (Frame<"pong", Record<string, never>> & { replyTo: string });

export function frame<K extends Envelope["kind"]>(
  kind: K,
  id: string,
  payload: Extract<Envelope, { kind: K }>["payload"],
  replyTo?: string
): Extract<Envelope, { kind: K }> {
  return {
    schemaVersion: SCHEMA_VERSION,
    protocol: PROTOCOL,
    kind,
    id,
    payload,
    ...(replyTo === undefined ? {} : { replyTo })
  } as Extract<Envelope, { kind: K }>;
}
export function agentError(
  code: ErrorCode,
  message: string,
  options: Partial<Omit<AgentError, "code" | "message">> = {}
): AgentError {
  return {
    code,
    message,
    retryable: false,
    partialChanges: false,
    hint: "Inspect AE before trying again.",
    ...options
  };
}
export function errorResult(requestId: string, error: AgentError): HostResult {
  return {
    schemaVersion: 1,
    requestId,
    status: "error",
    data: null,
    warnings: [],
    createdLayerIds: [],
    changedLayerIds: [],
    durationMs: 0,
    error
  };
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function own(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}
export function isId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(value);
}
export function isToken(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}
function exact(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = []
): boolean {
  return (
    required.every((key) => own(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key))
  );
}
function ids(value: unknown, max: number = LIMITS.inspectLayers): value is number[] {
  return (
    Array.isArray(value) &&
    value.length <= max &&
    Array.from(value).every((id) => integer(id, 1)) &&
    new Set(value).size === value.length
  );
}
export function isJsonValue(value: unknown, depth = 0): value is JsonValue {
  if (depth > LIMITS.jsonDepth) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return Array.from(value).every((item) => isJsonValue(item, depth + 1));
  return (
    isRecord(value) &&
    Object.entries(value).every(
      ([key, item]) =>
        !["__proto__", "constructor", "prototype"].includes(key) && isJsonValue(item, depth + 1)
    )
  );
}
// ae_render_frame overrides: static values for a transform property (the writable
// list in BATCH_CONTRACT.properties) or an effect parameter, addressed
// ["ADBE Effect Parade", "<1-based effect index>", "<parameter matchName>"].
export type PreviewValue = number | boolean | string | number[];
export interface PreviewOverride {
  layer: number;
  property: string[];
  value: PreviewValue;
}
function finiteIn(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}
export function previewOverridesProblem(
  value: unknown,
  max: number = LIMITS.renderOverrides
): string | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > max)
    return "overrides must hold 1-" + max + " entries.";
  const seen = new Set<string>();
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      !exact(entry, ["layer", "property", "value"]) ||
      !integer(entry.layer, 1) ||
      !Array.isArray(entry.property) ||
      !entry.property.every((part) => typeof part === "string" && /^[^\u0000]{1,120}$/.test(part))
    )
      return "Each override needs layer (id), property (matchName path) and value.";
    const path = entry.property as string[];
    const spec = [...BATCH_CONTRACT.properties, ...BATCH_CONTRACT.threeDProperties].find(
      (item) => path.length === 2 && item.path[0] === path[0] && item.path[1] === path[1]
    );
    const bound = BATCH_CONTRACT.effects.valueBound;
    const point = (limit: number, sizes: number[]): boolean =>
      Array.isArray(entry.value) &&
      sizes.includes(entry.value.length) &&
      entry.value.every((part) => finiteIn(part, -limit, limit));
    let ok: boolean;
    if (spec !== undefined)
      ok =
        spec.dimensions === 1
          ? finiteIn(entry.value, spec.min, spec.max)
          : point(spec.max, "threeDDimensions" in spec ? [2, 3] : [spec.dimensions]);
    else if (path.length === 3 && path[0] === BATCH_CONTRACT.effects.parade)
      ok =
        /^[1-9][0-9]?$/.test(path[1]!) &&
        (typeof entry.value === "boolean" ||
          finiteIn(entry.value, -bound, bound) ||
          (typeof entry.value === "string" && /^#[0-9A-Fa-f]{6}$/.test(entry.value)) ||
          point(bound, [2, 3]));
    else ok = false;
    if (!ok) return "An override names an unsupported property or a value outside its range.";
    const key = entry.layer + "|" + path.join("/");
    if (seen.has(key)) return "Each layer property may be overridden once.";
    seen.add(key);
  }
  return undefined;
}
export function validateHostRequest(
  value: unknown,
  ownerActions: readonly OwnerAction[] = OWNER_ACTIONS
): value is HostRequest {
  if (
    !isRecord(value) ||
    !exact(value, ["schemaVersion", "requestId", "method", "params"]) ||
    value.schemaVersion !== 1 ||
    !isId(value.requestId) ||
    typeof value.method !== "string" ||
    !own(HOST_CONTRACT.methods, value.method) ||
    !isRecord(value.params)
  )
    return false;
  const schema = HOST_CONTRACT.methods[value.method as HostMethod].params as Record<
    string,
    { type: string; max?: number; required?: boolean }
  >;
  if (
    !exact(
      value.params,
      Object.keys(schema).filter((key) => schema[key]?.required),
      Object.keys(schema)
    )
  )
    return false;
  for (const [key, item] of Object.entries(value.params)) {
    const spec = schema[key];
    if (spec === undefined) return false;
    if (spec.type === "id" && !integer(item, 1)) return false;
    if (spec.type === "folderId" && !integer(item, 0)) return false;
    if (
      spec.type === "itemType" &&
      (typeof item !== "string" ||
        !(BATCH_CONTRACT.projectHousekeeping.itemTypes as readonly string[]).includes(item))
    )
      return false;
    if (spec.type === "ids" && !ids(item, spec.max)) return false;
    if (spec.type === "offset" && !integer(item, 0)) return false;
    if (spec.type === "frame" && !integer(item, 0)) return false;
    if (spec.type === "flag" && item !== true) return false;
    if (
      spec.type === "propertyName" &&
      (typeof item !== "string" || !/^[^\u0000]{1,120}$/.test(item))
    )
      return false;
    if (spec.type === "limit" && !integer(item, 1, spec.max)) return false;
    if (
      spec.type === "frames" &&
      !(
        Array.isArray(item) &&
        item.length >= 1 &&
        item.length <= (spec.max ?? 0) &&
        item.every((frame) => integer(frame, 0)) &&
        new Set(item).size === item.length
      )
    )
      return false;
    if (spec.type === "batch" && batchProblem(item, ownerActions) !== undefined) return false;
    if (spec.type === "overrides" && previewOverridesProblem(item, spec.max) !== undefined)
      return false;
  }
  if (value.method === "sampleMotion") {
    const params = value.params as { fromFrame: number; toFrame: number; step: number };
    if (params.step < 1 || params.toFrame < params.fromFrame) return false;
    if (Math.floor((params.toFrame - params.fromFrame) / params.step) + 1 > LIMITS.motionSamples)
      return false;
  }
  return isJsonValue(value.params);
}
export function validateAgentError(value: unknown): value is AgentError {
  return (
    isRecord(value) &&
    exact(
      value,
      ["code", "message", "retryable", "partialChanges", "hint"],
      ["operationIndex", "aeDetail", "busy"]
    ) &&
    typeof value.code === "string" &&
    (ERROR_CODES as readonly string[]).includes(value.code) &&
    typeof value.message === "string" &&
    value.message.length <= 4096 &&
    typeof value.retryable === "boolean" &&
    typeof value.partialChanges === "boolean" &&
    typeof value.hint === "string" &&
    (!own(value, "operationIndex") || integer(value.operationIndex, 0)) &&
    (!own(value, "aeDetail") || typeof value.aeDetail === "string") &&
    (!own(value, "busy") ||
      (isRecord(value.busy) &&
        exact(value.busy, ["method", "seconds"]) &&
        typeof value.busy.method === "string" &&
        value.busy.method.length <= 64 &&
        integer(value.busy.seconds, 0)))
  );
}
export function validateHostResult(value: unknown): value is HostResult {
  if (
    !isRecord(value) ||
    !exact(
      value,
      [
        "schemaVersion",
        "requestId",
        "status",
        "data",
        "warnings",
        "createdLayerIds",
        "changedLayerIds",
        "durationMs"
      ],
      ["revision", "error"]
    ) ||
    value.schemaVersion !== 1 ||
    !isId(value.requestId)
  )
    return false;
  if (
    !["ok", "error", "partial"].includes(String(value.status)) ||
    !isJsonValue(value.data) ||
    !Array.isArray(value.warnings) ||
    !value.warnings.every((item) => typeof item === "string") ||
    !ids(value.createdLayerIds) ||
    !ids(value.changedLayerIds) ||
    typeof value.durationMs !== "number" ||
    !Number.isFinite(value.durationMs) ||
    value.durationMs < 0 ||
    (own(value, "revision") && typeof value.revision !== "string")
  )
    return false;
  return value.status === "ok" ? !own(value, "error") : validateAgentError(value.error);
}
export function validateEnvelope(value: unknown): value is Envelope {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    value.protocol !== PROTOCOL ||
    !isId(value.id) ||
    typeof value.kind !== "string" ||
    !isRecord(value.payload) ||
    !exact(value, ["schemaVersion", "protocol", "kind", "id", "payload"], ["replyTo"]) ||
    (own(value, "replyTo") && !isId(value.replyTo))
  )
    return false;
  const p = value.payload;
  switch (value.kind) {
    case "register":
      return (
        !own(value, "replyTo") &&
        exact(p, ["role", "instanceId", "token", "build"]) &&
        ["client", "panel"].includes(String(p.role)) &&
        isId(p.instanceId) &&
        isToken(p.token) &&
        isBuildId(p.build)
      );
    case "registered":
      return (
        isId(value.replyTo) &&
        exact(p, ["bridgeId", "build"]) &&
        isId(p.bridgeId) &&
        isBuildId(p.build)
      );
    case "request":
      return (
        !own(value, "replyTo") &&
        exact(p, ["request"], ["hostSessionId"]) &&
        validateHostRequest(p.request) &&
        p.request.requestId === value.id &&
        (!own(p, "hostSessionId") || isId(p.hostSessionId)) &&
        (!HOST_CONTRACT.methods[p.request.method].mutates || isId(p.hostSessionId))
      );
    case "response":
      return (
        isId(value.replyTo) &&
        exact(p, ["hostSessionId", "result"]) &&
        isId(p.hostSessionId) &&
        validateHostResult(p.result) &&
        p.result.requestId === value.replyTo
      );
    case "error":
      return validateAgentError(p);
    case "cancel":
      return !own(value, "replyTo") && exact(p, ["requestId"]) && isId(p.requestId);
    case "ping":
      return !own(value, "replyTo") && exact(p, []);
    case "pong":
      return isId(value.replyTo) && exact(p, []);
    default:
      return false;
  }
}
export function parseEnvelope(text: string): Envelope {
  if (new TextEncoder().encode(text).byteLength > LIMITS.jsonBytes)
    throw new Error("Bridge message exceeds the payload limit.");
  const value: unknown = JSON.parse(text);
  if (!validateEnvelope(value)) throw new Error("Invalid Motion MCP bridge envelope.");
  return value;
}
