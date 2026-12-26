import { randomUUID } from "node:crypto";
import {
  BATCH_CONTRACT,
  LIMITS,
  OWNER_ACTIONS,
  PLAN_LIMITS,
  TEXT_SELECTORS_LIMIT,
  agentError,
  contextProblem,
  isId,
  isRecord,
  projectContextProblem,
  validateHostResult,
  type AgentError,
  type BatchOperation,
  type HostReply,
  type HostRequest,
  type JsonValue,
  type LayerState,
  type OwnerAction,
  type PlanContext,
  type ProjectContext,
  type ToolResult
} from "@motion-mcp/contracts";
import { compilePlan } from "./plan-compiler";
import { writeGeneratedPresets, type PresetIo } from "./colorama-preset";
import { MotionAgentError } from "./errors";
import {
  describeRevisionMismatch,
  isProjectRevisionForComp,
  PROJECT_REVISION_FOR_COMP_MESSAGE
} from "./stale-state";
import type { CompRead } from "./shown-state";
import {
  checkFrames,
  checkTargets,
  keyFrames,
  opacityKeys,
  placementTargets,
  structuralWarnings
} from "./checks";
import { motionWarnings, type MotionReply } from "./motion-checks";

export interface PlanHost {
  request(request: HostRequest, hostSessionId?: string, timeoutMs?: number): Promise<HostReply>;
  /** Best-effort stop of the in-flight mutation between operations (Stage 8b). */
  cancelMutation?(): void;
}
function fail(code: AgentError["code"], message: string, partialChanges = false): never {
  throw new MotionAgentError(
    agentError(code, message, {
      partialChanges,
      hint: partialChanges
        ? "The mutation outcome may be unknown. Inspect AE; do not replay."
        : "Inspect again before applying a corrected plan."
    })
  );
}
function checked(reply: HostReply, request: HostRequest, pin?: string, mutates = false): HostReply {
  if (
    !isRecord(reply) ||
    !isId(reply.hostSessionId) ||
    !validateHostResult(reply.result) ||
    reply.result.requestId !== request.requestId
  )
    fail("PROTOCOL_MISMATCH", "Uncorrelated or malformed host result.", mutates);
  if (reply.result.status === "partial" && !reply.result.error!.partialChanges)
    fail("PROTOCOL_MISMATCH", "Inconsistent partial result.", mutates);
  if (pin !== undefined && reply.hostSessionId !== pin)
    fail("STALE_STATE", "The inspected host session changed.", mutates);
  return reply;
}
function requireOk(reply: HostReply): void {
  if (reply.result.status !== "ok") throw new MotionAgentError(reply.result.error!);
}
async function read(host: PlanHost, request: HostRequest, pin?: string): Promise<HostReply> {
  const reply = checked(await host.request(request, pin), request, pin);
  requireOk(reply);
  return reply;
}
function record(value: JsonValue, mutates = false): Record<string, JsonValue> {
  if (!isRecord(value))
    fail("PROTOCOL_MISMATCH", "Host returned invalid structured data.", mutates);
  return value as Record<string, JsonValue>;
}
function request(method: "status", params: Record<string, never>): HostRequest;
function request(method: "inspectProject", params: Record<string, never>): HostRequest;
function request(method: "inspectComp", params: { compId: number }): HostRequest;
function request(
  method: "inspectLayers",
  params: { compId: number; layerIds: number[] }
): HostRequest;
function request(method: "listFonts", params: { offset: number; limit: number }): HostRequest;
function request(method: string, params: unknown): HostRequest {
  return { schemaVersion: 1, requestId: randomUUID(), method, params } as HostRequest;
}

export function chunks(ids: number[], size: number = LIMITS.inspectChunk): number[][] {
  const out: number[][] = [];
  for (let index = 0; index < ids.length; index += size) out.push(ids.slice(index, index + size));
  return out;
}
// The most selectors on one text animator, when more than an inspection covers.
function selectorsOverLimit(animators: JsonValue | undefined): number {
  if (!isRecord(animators) || !Array.isArray(animators.items)) return 0;
  const counts = animators.items.map((item) =>
    isRecord(item) && Array.isArray(item.selectors) ? item.selectors.length : 0
  );
  const most = Math.max(0, ...counts);
  return most > TEXT_SELECTORS_LIMIT ? most : 0;
}
// What the inspection left out of a layer, so one heavy layer stops only the
// plans that name it, never every plan on its comp.
function overLimit(layer: Record<string, JsonValue>): Pick<LayerState, "overLimit"> {
  const heavy = (layer.properties as JsonValue[])
    .map((property) => record(property))
    .find((property) => typeof property.keysOmitted === "number");
  const selectors = selectorsOverLimit(layer.textAnimators);
  if (!heavy && selectors === 0) return {};
  return {
    overLimit: {
      name: typeof layer.name === "string" ? layer.name : "",
      ...(heavy
        ? {
            keys: {
              path: (heavy.path as string[]).join("/"),
              count: heavy.keysOmitted as number
            }
          }
        : {}),
      ...(selectors > 0 ? { selectors } : {})
    }
  };
}
// A multi-call read must describe ONE project revision and host session. Full
// comp details are bounded by the inspection limit and read in revision-checked
// chunks; no mixed-revision snapshots. Fonts are exact installed PostScript names.
// onRead receives the raw comp read the context was built from (ShownState).
export async function capturePlanContext(
  host: PlanHost,
  compId: number,
  onRead?: (read: CompRead) => void
): Promise<PlanContext> {
  if (!Number.isSafeInteger(compId) || compId < 1)
    fail("INVALID_VALUE", "Expected a positive comp ID.");
  const first = await read(host, request("inspectComp", { compId }));
  const firstData = record(first.result.data);
  if (
    !Array.isArray(firstData.layers) ||
    !first.result.revision ||
    firstData.layers.length > LIMITS.inspectLayers
  )
    fail("PROTOCOL_MISMATCH", "Missing comp layers or revision.");
  const ids = firstData.layers.map((layer) => record(layer).id);
  if (
    !ids.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0) ||
    new Set(ids).size !== ids.length
  )
    fail("PROTOCOL_MISMATCH", "Invalid inspected layer IDs.");
  // Chunks keep large comps under the payload limit; every chunk must report
  // the summary's revision, so the details still describe one comp state.
  const detailLayers: JsonValue[] = [];
  for (const chunk of chunks(ids as number[])) {
    const details = await read(
      host,
      request("inspectLayers", { compId, layerIds: chunk }),
      first.hostSessionId
    );
    if (details.result.revision !== first.result.revision)
      fail("STALE_STATE", "The comp changed during detailed inspection.");
    const chunkData = record(details.result.data);
    if (
      chunkData.compId !== compId ||
      !Array.isArray(chunkData.layers) ||
      chunkData.layers.length !== chunk.length
    )
      fail("PROTOCOL_MISMATCH", "Incomplete detailed inspection.");
    detailLayers.push(...chunkData.layers);
  }
  const detailData = { layers: detailLayers };
  const fonts: string[] = [];
  let offset = 0,
    total: number | undefined;
  while (true) {
    const page = await read(
      host,
      request("listFonts", { offset, limit: LIMITS.fontPage }),
      first.hostSessionId
    );
    const data = record(page.result.data);
    if (
      !Array.isArray(data.fonts) ||
      !Number.isSafeInteger(data.total) ||
      typeof data.total !== "number" ||
      data.total < 0 ||
      data.offset !== offset ||
      data.fonts.length > LIMITS.fontPage
    )
      fail("PROTOCOL_MISMATCH", "Malformed font page.");
    if (data.total > PLAN_LIMITS.fonts)
      fail("LIMIT_EXCEEDED", "Installed font list exceeds the plan context limit.");
    if (total !== undefined && total !== data.total)
      fail("STALE_STATE", "Installed fonts changed during inspection.");
    total = data.total;
    for (const font of data.fonts) {
      const name = record(font).postScriptName;
      if (typeof name !== "string" || !name || fonts.includes(name))
        fail("PROTOCOL_MISMATCH", "Invalid or duplicate PostScript font.");
      fonts.push(name);
    }
    if (data.nextOffset === null) {
      if (fonts.length !== total) fail("PROTOCOL_MISMATCH", "Incomplete font list.");
      break;
    }
    if (
      data.fonts.length !== LIMITS.fontPage ||
      data.nextOffset !== offset + LIMITS.fontPage ||
      data.nextOffset >= total
    )
      fail("PROTOCOL_MISMATCH", "Font paging did not advance consistently.");
    offset = data.nextOffset;
  }
  const last = await read(host, request("inspectComp", { compId }), first.hostSessionId);
  if (last.result.revision !== first.result.revision)
    fail("STALE_STATE", "The comp changed during inspection.");
  const comp = record(firstData.comp!);
  onRead?.({
    hostSessionId: first.hostSessionId,
    revision: first.result.revision,
    comp,
    order: ids as number[],
    layers: detailLayers
  });
  const layers = detailData.layers.map((layer) => {
    const entry = record(layer);
    if (!Array.isArray(entry.properties)) fail("PROTOCOL_MISMATCH", "Missing property inspection.");
    return {
      id: entry.id,
      parentId: entry.parentId,
      type: entry.type,
      locked: entry.locked,
      threeD: entry.threeD,
      owned: entry.owned,
      lightType:
        entry.lightType === undefined
          ? fail("PROTOCOL_MISMATCH", "Missing light type inspection.")
          : entry.lightType,
      oneNode:
        entry.oneNode === undefined
          ? fail("PROTOCOL_MISMATCH", "Missing camera node inspection.")
          : entry.oneNode,
      ...(entry.markers === undefined
        ? {}
        : { markers: entry.markers, ownedMarkers: entry.ownedMarkers }),
      ...overLimit(entry),
      ...(typeof entry.canSetCollapseTransformation === "boolean"
        ? { canSetCollapseTransformation: entry.canSetCollapseTransformation }
        : {}),
      ...(entry.autoOrient === undefined ? {} : { autoOrient: entry.autoOrient }),
      ...(typeof entry.stretch === "number" ? { stretch: entry.stretch } : {}),
      ...(typeof entry.timeRemap === "boolean" ? { timeRemap: entry.timeRemap } : {}),
      trackMatte:
        entry.trackMatte === undefined
          ? fail("PROTOCOL_MISMATCH", "Missing track matte inspection.")
          : entry.trackMatte,
      timing: {
        startSeconds: entry.startTime,
        inSeconds: entry.inPoint,
        outSeconds: entry.outPoint
      },
      // Keep only identity/paint data; names and enabled flags are display hints.
      vectors: !isRecord(entry.vectors)
        ? entry.vectors === undefined
          ? fail("PROTOCOL_MISMATCH", "Missing vector inspection.")
          : entry.vectors
        : {
            complete: entry.vectors.complete,
            items: Array.isArray(entry.vectors.items)
              ? entry.vectors.items.map((value) => {
                  const item = record(value);
                  const paintKeys = new Set([
                    "color",
                    "opacity",
                    "width",
                    "lineCap",
                    "lineJoin",
                    "miterLimit",
                    "roundness",
                    "size",
                    "position",
                    "points",
                    "rotation",
                    "outerRadius",
                    "innerRadius",
                    "outerRoundness",
                    "innerRoundness",
                    "start",
                    "end",
                    "offset",
                    "type",
                    "highlightLength",
                    "highlightAngle"
                  ]);
                  return Object.fromEntries(
                    [
                      "path",
                      "matchName",
                      "color",
                      "opacity",
                      "fillRule",
                      "width",
                      "lineCap",
                      "lineJoin",
                      "miterLimit",
                      "dashes",
                      "roundness",
                      "size",
                      "position",
                      "starType",
                      "points",
                      "rotation",
                      "outerRadius",
                      "innerRadius",
                      "outerRoundness",
                      "innerRoundness",
                      "shape",
                      "start",
                      "end",
                      "offset",
                      "type",
                      "highlightLength",
                      "highlightAngle",
                      "modifier",
                      "transformExpressions"
                    ]
                      .filter((key) => Object.prototype.hasOwnProperty.call(item, key))
                      .map((key) => {
                        const raw = item[key];
                        if (key === "shape" && isRecord(raw)) {
                          return [
                            key,
                            {
                              vertexCount: raw.vertexCount,
                              closed: raw.closed,
                              keyed: raw.keyed,
                              expressionEnabled: raw.expressionEnabled,
                              ...(raw.keys !== undefined ? { keys: raw.keys } : {}),
                              ...(raw.hash !== undefined ? { hash: raw.hash } : {})
                            }
                          ];
                        }
                        if (paintKeys.has(key) && isRecord(raw)) {
                          return [
                            key,
                            {
                              value: raw.value,
                              keyed: raw.keyed,
                              expressionEnabled: raw.expressionEnabled,
                              ...(raw.keys !== undefined ? { keys: raw.keys } : {})
                            }
                          ];
                        }
                        // A modifier keeps its type and param state (D29): plans
                        // address one by path and name its params.
                        if (key === "modifier" && isRecord(raw)) {
                          const params = isRecord(raw.params) ? raw.params : {};
                          return [
                            key,
                            {
                              type: raw.type,
                              params: Object.fromEntries(
                                Object.entries(params).map(([name, param]) => [
                                  name,
                                  {
                                    value: isRecord(param) ? param.value : null,
                                    keyed: isRecord(param) ? param.keyed === true : false,
                                    expressionEnabled: isRecord(param)
                                      ? param.expressionEnabled === true
                                      : false,
                                    ...(isRecord(param) && param.keys !== undefined
                                      ? { keys: param.keys }
                                      : {})
                                  }
                                ])
                              )
                            }
                          ];
                        }
                        // A dash set keeps its pattern/offset: the AI plans against it.
                        if (key === "dashes" && isRecord(raw))
                          return [
                            key,
                            {
                              pattern: raw.pattern,
                              offset: raw.offset,
                              keyed: raw.keyed,
                              expressionEnabled: raw.expressionEnabled,
                              ...(Array.isArray(raw.expressions)
                                ? { expressions: raw.expressions }
                                : {})
                            }
                          ];
                        return [key, raw];
                      })
                  );
                })
              : entry.vectors.items
          },
      // Effects keep identity and writability only; values and names are for the AI.
      effects: !isRecord(entry.effects)
        ? entry.effects === undefined
          ? fail("PROTOCOL_MISMATCH", "Missing effect inspection.")
          : entry.effects
        : {
            complete: entry.effects.complete,
            items: Array.isArray(entry.effects.items)
              ? entry.effects.items.map((value) => {
                  const item = record(value);
                  return {
                    matchName: item.matchName,
                    params: Array.isArray(item.params)
                      ? item.params.map((param) => {
                          const entry = record(param);
                          return {
                            matchName: entry.matchName,
                            keyed: Array.isArray(entry.keys)
                              ? entry.keys.length > 0 || entry.keysOmitted !== undefined
                              : entry.keys,
                            expressionEnabled: entry.expressionEnabled
                          };
                        })
                      : item.params
                  };
                })
              : entry.effects.items
          },
      // Masks keep identity, mode/inverted and per-property writability/values.
      maskItems: !isRecord(entry.maskItems)
        ? entry.maskItems === undefined
          ? fail("PROTOCOL_MISMATCH", "Missing mask inspection.")
          : entry.maskItems
        : {
            complete: entry.maskItems.complete,
            items: Array.isArray(entry.maskItems.items)
              ? entry.maskItems.items.map((value) => {
                  const item = record(value);
                  const path = isRecord(item.path) ? item.path : null;
                  const propState = (raw: JsonValue | undefined) => {
                    if (!isRecord(raw)) return raw;
                    return {
                      value: raw.value,
                      keyed: raw.keyed,
                      expressionEnabled: raw.expressionEnabled,
                      ...(raw.keys !== undefined ? { keys: raw.keys } : {})
                    };
                  };
                  return {
                    index: item.index,
                    name: item.name,
                    mode: item.mode,
                    inverted: item.inverted,
                    path: path
                      ? {
                          vertices: path.vertices,
                          closed: path.closed,
                          keyed: path.keyed,
                          expressionEnabled: path.expressionEnabled,
                          ...(path.keys !== undefined ? { keys: path.keys } : {}),
                          ...(path.hash !== undefined ? { hash: path.hash } : {})
                        }
                      : item.path,
                    feather: propState(item.feather),
                    opacity: propState(item.opacity),
                    expansion: propState(item.expansion)
                  };
                })
              : entry.maskItems.items
          },
      // Stage 17 item 5 (D28): text animators keep identity and writability.
      textAnimators: !isRecord(entry.textAnimators)
        ? entry.textAnimators === undefined
          ? fail("PROTOCOL_MISMATCH", "Missing text animator inspection.")
          : entry.textAnimators
        : selectorsOverLimit(entry.textAnimators) > 0
          ? { complete: false, items: [] }
          : {
              complete: entry.textAnimators.complete,
              items: Array.isArray(entry.textAnimators.items)
                ? entry.textAnimators.items.map((value) => {
                    const item = record(value);
                    const propState = (raw: JsonValue | undefined) => {
                      if (!isRecord(raw)) return raw;
                      return {
                        value: raw.value,
                        keyed: raw.keyed,
                        expressionEnabled: raw.expressionEnabled,
                        ...(raw.keys !== undefined ? { keys: raw.keys } : {})
                      };
                    };
                    const properties: Record<string, unknown> = {};
                    if (isRecord(item.properties))
                      for (const [key, raw] of Object.entries(item.properties))
                        properties[key] = propState(raw);
                    return {
                      index: item.index,
                      name: item.name,
                      properties,
                      selectors: Array.isArray(item.selectors)
                        ? item.selectors.map((selector) => {
                            const sel = record(selector);
                            return {
                              index: sel.index,
                              basedOn: sel.basedOn,
                              units: sel.units,
                              shape: sel.shape,
                              start: propState(sel.start),
                              end: propState(sel.end),
                              offset: propState(sel.offset)
                            };
                          })
                        : item.selectors
                    };
                  })
                : entry.textAnimators.items
            },
      properties: entry.properties.map((item) => {
        const property = record(item);
        if (!Array.isArray(property.keys)) fail("PROTOCOL_MISMATCH", "Missing key inspection.");
        return {
          path: property.path,
          value: property.value,
          expressionEnabled: property.expressionEnabled,
          dimensionsSeparated: property.dimensionsSeparated,
          canVaryOverTime: property.canVaryOverTime,
          rovingKeys: property.rovingKeys,
          keys: property.keys.map((key) => {
            const entry = record(key);
            return { timeSeconds: entry.timeSeconds, value: entry.value };
          })
        };
      })
    };
  });
  const context = {
    schemaVersion: 1,
    hostSessionId: first.hostSessionId,
    revision: first.result.revision,
    comp: {
      id: comp.id,
      width: comp.width,
      height: comp.height,
      frameRate: comp.frameRate,
      frameDuration: comp.frameDuration,
      durationSeconds: comp.durationSeconds,
      layerCount: comp.layerCount,
      ...(comp.compMarkers === undefined
        ? {}
        : { compMarkers: comp.compMarkers, ownedMarkers: comp.ownedMarkers }),
      // Stage 17 item 3 (D24): comp settings, absent from older hosts.
      ...(typeof comp.background === "string" ? { background: comp.background } : {}),
      ...(comp.workArea !== undefined ? { workArea: comp.workArea } : {}),
      ...(typeof comp.motionBlur === "boolean" ? { motionBlur: comp.motionBlur } : {}),
      ...(typeof comp.shutterAngle === "number" ? { shutterAngle: comp.shutterAngle } : {}),
      ...(typeof comp.shutterPhase === "number" ? { shutterPhase: comp.shutterPhase } : {})
    },
    layers,
    fonts
  };
  const issue = contextProblem(context);
  if (issue) throw new MotionAgentError(issue);
  if (
    context.comp.id !== compId ||
    layers.some((layer) => !ids.includes(layer.id!)) ||
    new Set(layers.map((layer) => layer.id)).size !== ids.length
  )
    fail("PROTOCOL_MISMATCH", "Inspection changed target identity.");
  return context as unknown as PlanContext;
}
// Project-scoped plans (createComp only) are fenced by one project inspection.
export async function captureProjectContext(host: PlanHost): Promise<ProjectContext> {
  const reply = await read(host, request("inspectProject", {}));
  const data = record(reply.result.data);
  const context = {
    schemaVersion: 1,
    hostSessionId: reply.hostSessionId,
    revision: reply.result.revision,
    project: { itemCount: data.itemCount, activeItemId: data.activeItemId }
  };
  const issue = projectContextProblem(context);
  if (issue) throw new MotionAgentError(issue);
  return context as ProjectContext;
}
async function sampleMotion(
  host: PlanHost,
  pin: string | undefined,
  compId: number,
  layerIds: number[],
  fromFrame: number,
  toFrame: number,
  step: number
): Promise<MotionReply> {
  const reply = await read(
    host,
    {
      schemaVersion: 1,
      requestId: randomUUID(),
      method: "sampleMotion",
      params: { compId, layerIds, fromFrame, toFrame, step }
    } as HostRequest,
    pin
  );
  return reply.result.data as unknown as MotionReply;
}
export interface MotionCheckSource {
  compId: number;
  comp: {
    width: number;
    height: number;
    frameRate: number;
    frameDuration: number;
    durationFrames: number;
  };
  operations: BatchOperation[];
  createdRefs: Record<string, number>;
  changedLayerIds: number[];
  converted: { operationIndex: number; createdLayerId: number }[];
  context: PlanContext | null;
}
// Advisory motion checks over an applied plan: step-1 samples around the
// plan's key frames for the changed layers (pops, jitter), and whole-comp
// samples of the text layers (reading time, overlap). Throws on a failed
// call; the caller keeps the outcome advisory.
export async function motionCheckWarnings(
  host: PlanHost,
  pin: string | undefined,
  source: MotionCheckSource
): Promise<string[]> {
  const ids = checkTargets(
    source.operations,
    source.createdRefs,
    source.changedLayerIds,
    source.converted
  );
  const changedIds = new Set(ids);
  const durationFrames = Math.max(1, source.comp.durationFrames);
  let fine: MotionReply | null = null;
  let coarse: MotionReply | null = null;
  const keys = keyFrames(source.operations, durationFrames, source.context);
  let uncheckedFrom: number | null = null;
  if (keys.length > 0 && ids.length > 0) {
    const from = Math.max(0, Math.min(...keys) - 2);
    let to = Math.min(durationFrames - 1, Math.max(...keys) + 2);
    // One sample per frame, capped at the motion sample limit.
    if (to - from + 1 > LIMITS.motionSamples) {
      to = from + LIMITS.motionSamples - 1;
      uncheckedFrom = to + 1;
    }
    fine = await sampleMotion(
      host,
      pin,
      source.compId,
      ids.slice(0, LIMITS.motionLayers),
      from,
      to,
      1
    );
  }
  // Coarse text sampling only when the plan touched text: changed text layers
  // first, then the comp's other text layers known from the plan context.
  const createdText = new Set<number>();
  let textCreated = false;
  for (const op of source.operations) {
    if (op.op !== "createText") continue;
    textCreated = true;
    if (op.ref !== null) {
      const id = source.createdRefs[op.ref];
      if (id !== undefined) createdText.add(id);
    }
  }
  const contextText = new Set(
    (source.context?.layers ?? []).filter((layer) => layer.type === "text").map((layer) => layer.id)
  );
  const isText = (id: number) => createdText.has(id) || contextText.has(id);
  if (textCreated || ids.some(isText)) {
    const textIds: number[] = [];
    const seen = new Set<number>();
    for (const id of ids)
      if (isText(id) && !seen.has(id)) {
        seen.add(id);
        textIds.push(id);
      }
    for (const layer of source.context?.layers ?? [])
      if (layer.type === "text" && !seen.has(layer.id)) {
        seen.add(layer.id);
        textIds.push(layer.id);
      }
    if (textIds.length > 0) {
      // A tenth of a second per sample, never more samples than the limit.
      const step = Math.max(
        1,
        Math.round(source.comp.frameRate / 10),
        Math.ceil(durationFrames / LIMITS.motionSamples)
      );
      coarse = await sampleMotion(
        host,
        pin,
        source.compId,
        textIds.slice(0, LIMITS.motionLayers),
        0,
        durationFrames - 1,
        step
      );
    }
  }
  const warnings = motionWarnings(fine, coarse, changedIds);
  if (fine?.truncated === true || coarse?.truncated === true)
    warnings.push(
      "Check: motion checks were cut short (large plan); review the motion with ae_render_frame."
    );
  if (uncheckedFrom !== null)
    warnings.push(
      "Check: jumps and jitter were not checked from frame " +
        uncheckedFrom +
        " on (long animation); review it with ae_render_frame."
    );
  return warnings;
}
export interface ApplyPlanOptions {
  requestId: string;
  dryRun?: boolean;
  ownerActions?: readonly OwnerAction[];
  // Output Cycle presets (D16): where the template is read and presets written.
  presetIo?: PresetIo;
  // Scene builds run the motion checks themselves once, on the final state.
  motionChecks?: boolean;
}
export async function applyPlan(
  host: PlanHost,
  plan: unknown,
  context: PlanContext | ProjectContext,
  options: ApplyPlanOptions
): Promise<ToolResult> {
  const validRequestId = isId(options?.requestId);
  const requestId = validRequestId ? options.requestId : randomUUID(),
    dryRun = options?.dryRun === true;
  const started = Date.now();
  let mutating = false;
  const base: ToolResult = {
    schemaVersion: 1,
    requestId,
    tool: "ae_apply_plan",
    status: "ok",
    data: null,
    warnings: [],
    createdLayerIds: [],
    changedLayerIds: [],
    durationMs: 0
  };
  try {
    if (!validRequestId) fail("VALIDATION_FAILED", "Expected a valid unique request ID.");
    if (options.dryRun !== undefined && typeof options.dryRun !== "boolean")
      fail("VALIDATION_FAILED", "dryRun must be a boolean.");
    // Compile/snapshot synchronously before any async boundary. Caller changes
    // cannot affect the request, assumptions or session pin already validated.
    const compiled = compilePlan(plan, context, options.ownerActions ?? OWNER_ACTIONS),
      compId = compiled.batch.compId,
      inspectedIds = new Set("layers" in context ? context.layers.map((layer) => layer.id) : []);
    base.hostSessionId = compiled.hostSessionId;
    base.revision = compiled.batch.expectRevision;
    const current = await read(
      host,
      compId === null ? request("inspectProject", {}) : request("inspectComp", { compId }),
      compiled.hostSessionId
    );
    if (current.result.revision !== compiled.batch.expectRevision) {
      if (
        compId !== null &&
        isProjectRevisionForComp(compiled.batch.expectRevision, current.result.revision)
      )
        fail("STALE_STATE", PROJECT_REVISION_FOR_COMP_MESSAGE);
      const diff = describeRevisionMismatch(compiled.batch.expectRevision, current.result.revision);
      fail(
        "STALE_STATE",
        diff
          ? "The inspected comp or project changed before execution (" + diff + " changed)."
          : "The inspected comp or project changed before execution."
      );
    }
    if (dryRun) {
      const dryWarnings = [
        "Dry run only. Native preflight still runs on apply; no layers or keys were changed."
      ];
      // The rename expression guard scans natively in the host, which a dry
      // run never reaches.
      if (compiled.batch.operations.some((op) => op.op === "rename" || op.op === "renameItem"))
        dryWarnings.push(
          "Dry run only: names quoted in expressions are checked by the rename guard only when the plan is applied."
        );
      return {
        ...base,
        data: JSON.parse(
          JSON.stringify({ dryRun: true, batch: compiled.batch, assumptions: compiled.assumptions })
        ) as JsonValue,
        warnings: dryWarnings,
        durationMs: Date.now() - started
      };
    }
    if (compiled.presets.length > 0) {
      const status = await read(host, request("status", {}), compiled.hostSessionId);
      const installPath = record(status.result.data).installPath;
      await writeGeneratedPresets(
        typeof installPath === "string" ? installPath : null,
        compiled.presets,
        options.presetIo
      );
    }
    const mutation: HostRequest = {
      schemaVersion: 1,
      requestId,
      method: "applyBatch",
      params: { batch: compiled.batch }
    };
    mutating = true;
    const reply = checked(
      await host.request(mutation, compiled.hostSessionId),
      mutation,
      compiled.hostSessionId,
      true
    );
    const result = reply.result;
    base.createdLayerIds = [...result.createdLayerIds];
    base.changedLayerIds = [...result.changedLayerIds];
    if (
      result.error &&
      !result.error.partialChanges &&
      (result.createdLayerIds.length > 0 || result.changedLayerIds.length > 0)
    )
      fail("PROTOCOL_MISMATCH", "Host reported changes with an unchanged error.", true);
    if (
      result.error?.operationIndex !== undefined &&
      result.error.operationIndex >= compiled.batch.operations.length
    )
      fail("PROTOCOL_MISMATCH", "Host returned an out-of-range operation index.", true);
    if (result.status === "ok") {
      const data = record(result.data, true);
      if (
        data.compId !== compiled.batch.compId ||
        data.completedOperations !== compiled.batch.operations.length ||
        !isRecord(data.createdRefs) ||
        typeof result.revision !== "string" ||
        !/^r1-[A-Za-z0-9_-]{1,240}$/.test(result.revision)
      )
        fail("PROTOCOL_MISMATCH", "Host success was incomplete.", true);
      // D30: a precompose that leaves attributes keeps its layer (same native ID),
      // so its ref names an existing layer and is checked separately below.
      const keptPrecompose = compiled.batch.operations.filter(
        (op): op is Extract<BatchOperation, { op: "precompose" }> =>
          op.op === "precompose" && op.moveAttributes === false
      );
      const refs = compiled.batch.operations
        .filter(
          (op) =>
            "ref" in op &&
            op.op !== "createComp" &&
            op.op !== "createFolder" &&
            op.op !== "importFile" &&
            op.op !== "duplicateComp" &&
            op.op !== "addMask" &&
            op.op !== "addTextAnimator" &&
            (op.op !== "precompose" || op.moveAttributes !== false) &&
            op.ref !== null
        )
        .map((op) => (op as { ref: string }).ref);
      const createdRefs = data.createdRefs;
      const ownerActionOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter((entry) => entry.op.op === "ownerAction");
      const ownerActionCreatedIds = new Set<number>();
      if (ownerActionOps.length > 0) {
        if (!Array.isArray(data.ownerActions) || data.ownerActions.length !== ownerActionOps.length)
          fail("PROTOCOL_MISMATCH", "Host omitted owner-action results.", true);
        for (const [idx, entry] of data.ownerActions.entries()) {
          const expected = ownerActionOps[idx]!;
          if (
            !isRecord(entry) ||
            entry.operationIndex !== expected.index ||
            entry.action !== (expected.op as { action: string }).action ||
            typeof entry.controlLayerId !== "number" ||
            !Number.isSafeInteger(entry.controlLayerId) ||
            entry.controlLayerId < 1 ||
            inspectedIds.has(entry.controlLayerId) ||
            !result.createdLayerIds.includes(entry.controlLayerId) ||
            !Array.isArray(entry.createdLayerIds) ||
            !entry.createdLayerIds.includes(entry.controlLayerId) ||
            !entry.createdLayerIds.every(
              (id) =>
                typeof id === "number" &&
                Number.isSafeInteger(id) &&
                id > 0 &&
                !inspectedIds.has(id) &&
                result.createdLayerIds.includes(id)
            ) ||
            new Set(entry.createdLayerIds).size !== entry.createdLayerIds.length ||
            !Array.isArray(entry.changedLayerIds) ||
            !entry.changedLayerIds.every(
              (id) =>
                typeof id === "number" &&
                Number.isSafeInteger(id) &&
                id > 0 &&
                result.changedLayerIds.includes(id)
            ) ||
            new Set(entry.changedLayerIds).size !== entry.changedLayerIds.length
          )
            fail("PROTOCOL_MISMATCH", "Owner-action result did not match the plan.", true);
          const ref = (expected.op as { ref: string | null }).ref;
          if (ref !== null && createdRefs[ref] !== entry.controlLayerId)
            fail("PROTOCOL_MISMATCH", "Owner-action control layer ref mismatch.", true);
          for (const id of entry.createdLayerIds as number[]) ownerActionCreatedIds.add(id);
        }
      }
      // D35: every convertToShapes reports {operationIndex, createdLayerId, sourceLayerId}.
      const convertOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter((entry) => entry.op.op === "convertToShapes");
      const convertedCreatedIds: number[] = [];
      if (convertOps.length > 0) {
        if (!Array.isArray(data.converted) || data.converted.length !== convertOps.length)
          fail("PROTOCOL_MISMATCH", "Host omitted convertToShapes results.", true);
        for (const [idx, entry] of data.converted.entries()) {
          const expected = convertOps[idx]!;
          const convertOp = expected.op as Extract<BatchOperation, { op: "convertToShapes" }>;
          const sourceId =
            "id" in convertOp.layer ? convertOp.layer.id : createdRefs[convertOp.layer.ref];
          if (
            !isRecord(entry) ||
            entry.operationIndex !== expected.index ||
            typeof entry.createdLayerId !== "number" ||
            !Number.isSafeInteger(entry.createdLayerId) ||
            entry.createdLayerId < 1 ||
            inspectedIds.has(entry.createdLayerId) ||
            !result.createdLayerIds.includes(entry.createdLayerId) ||
            (convertOp.ref !== null && entry.createdLayerId !== createdRefs[convertOp.ref]) ||
            entry.sourceLayerId !== sourceId
          )
            fail("PROTOCOL_MISMATCH", "convertToShapes result did not match the plan.", true);
          if (convertedCreatedIds.includes(entry.createdLayerId as number))
            fail("PROTOCOL_MISMATCH", "Duplicate convertToShapes createdLayerId.", true);
          convertedCreatedIds.push(entry.createdLayerId as number);
        }
      }
      // copyLayers reports every copy as {compId, sourceId, layerId} in plan order.
      const copyLayerOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter((entry) => entry.op.op === "copyLayers");
      const copiedLayerIds: number[] = [];
      if (copyLayerOps.length > 0) {
        if (!Array.isArray(data.copiedLayers) || data.copiedLayers.length !== copyLayerOps.length)
          fail("PROTOCOL_MISMATCH", "Host omitted copyLayers results.", true);
        for (const [idx, entry] of data.copiedLayers.entries()) {
          const expected = copyLayerOps[idx]!;
          const copyOp = expected.op as Extract<BatchOperation, { op: "copyLayers" }>;
          if (
            !isRecord(entry) ||
            entry.operationIndex !== expected.index ||
            ("id" in copyOp.comp && entry.compId !== copyOp.comp.id) ||
            !Array.isArray(entry.layers) ||
            entry.layers.length !== copyOp.layers.length ||
            !entry.layers.every(
              (copy, position) =>
                isRecord(copy) &&
                copy.sourceId === copyOp.layers[position]!.id &&
                typeof copy.layerId === "number" &&
                Number.isSafeInteger(copy.layerId) &&
                copy.layerId > 0 &&
                result.createdLayerIds.includes(copy.layerId) &&
                !copiedLayerIds.includes(copy.layerId) &&
                copiedLayerIds.push(copy.layerId) > 0
            )
          )
            fail("PROTOCOL_MISMATCH", "copyLayers result did not match the plan.", true);
        }
      }
      const expectedCreated = new Set<number>([
        ...copiedLayerIds,
        ...refs.map((ref) => createdRefs[ref] as number),
        ...ownerActionCreatedIds,
        ...convertedCreatedIds
      ]);
      // The kept layer is the operation's own target: an inspected layer, or one
      // an earlier operation of this plan created (then it is also in the
      // created list, which the next check compares with the plan's refs).
      if (
        keptPrecompose.some((op) => {
          const id = createdRefs[op.ref],
            target = op.layers[0]!;
          return (
            typeof id !== "number" ||
            !Number.isSafeInteger(id) ||
            id < 1 ||
            id !== ("id" in target ? target.id : createdRefs[target.ref]) ||
            !result.changedLayerIds.includes(id)
          );
        })
      )
        fail(
          "PROTOCOL_MISMATCH",
          "A kept-attribute precompose layer did not match the plan.",
          true
        );
      if (
        Object.keys(createdRefs).length !== refs.length + keptPrecompose.length ||
        result.createdLayerIds.length !== expectedCreated.size ||
        new Set(refs.map((ref) => createdRefs[ref])).size !== refs.length ||
        refs.some((ref) => !result.createdLayerIds.includes(createdRefs[ref] as number)) ||
        result.createdLayerIds.some((id) => inspectedIds.has(id) || !expectedCreated.has(id))
      )
        fail("PROTOCOL_MISMATCH", "Created references did not match the compiled plan.", true);
      const sourceRefs = compiled.batch.operations
        .filter(
          (op) =>
            op.op === "createNull" ||
            op.op === "createSolid" ||
            op.op === "createAdjustment" ||
            op.op === "createImage" ||
            (op.op === "importFile" && op.as === "footage")
        )
        .map((op) => (op as { ref: string }).ref);
      if (
        !isRecord(data.createdSourceRefs) ||
        !isRecord(data.createdCompRefs) ||
        !isRecord(data.createdFolderRefs) ||
        !isRecord(data.movedLayerIds) ||
        !Array.isArray(data.createdItemIds) ||
        !Array.isArray(data.createdFolderIds)
      )
        fail("PROTOCOL_MISMATCH", "Host omitted created project-item identities.", true);
      // New comps (createComp, precompose, layered importFile), folders (createFolder) and the moved-layer ID map.
      const compRefs = compiled.batch.operations
        .filter(
          (op) =>
            op.op === "createComp" ||
            op.op === "precompose" ||
            op.op === "duplicateComp" ||
            (op.op === "importFile" && op.as !== "footage")
        )
        .map((op) => (op as { ref: string }).ref);
      const importFileOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter(
          (
            entry
          ): entry is {
            op: Extract<BatchOperation, { op: "importFile" }>;
            index: number;
          } => entry.op.op === "importFile"
        );
      const compImportCount = importFileOps.filter((entry) => entry.op.as !== "footage").length;
      const compIds = Object.values(data.createdCompRefs);
      const createdFolderRefNames = compiled.batch.operations
        .filter((op) => op.op === "createFolder")
        .map((op) => (op as { ref: string }).ref);
      const explicitFolderIds = Object.values(data.createdFolderRefs);
      const movedTargets = compiled.batch.operations.flatMap((op) =>
        op.op === "precompose" && op.moveAttributes !== false ? op.layers : []
      );
      const moved = Object.entries(data.movedLayerIds);
      if (
        Object.keys(data.createdCompRefs).length !== compRefs.length ||
        compRefs.some((ref) => !Object.prototype.hasOwnProperty.call(data.createdCompRefs, ref)) ||
        new Set(compIds).size !== compIds.length ||
        Object.keys(data.createdFolderRefs).length !== createdFolderRefNames.length ||
        createdFolderRefNames.some(
          (ref) => !Object.prototype.hasOwnProperty.call(data.createdFolderRefs, ref)
        ) ||
        new Set(explicitFolderIds).size !== explicitFolderIds.length ||
        moved.length !== movedTargets.length ||
        movedTargets.some(
          (target) =>
            !Object.prototype.hasOwnProperty.call(
              data.movedLayerIds,
              String("id" in target ? target.id : createdRefs[target.ref])
            )
        ) ||
        !moved.every(
          ([, id]) =>
            typeof id === "number" &&
            Number.isSafeInteger(id) &&
            id > 0 &&
            !inspectedIds.has(id) &&
            !result.createdLayerIds.includes(id)
        ) ||
        new Set(moved.map(([, id]) => id)).size !== moved.length
      )
        fail(
          "PROTOCOL_MISMATCH",
          "Created comps, folders or moved layers did not match the plan.",
          true
        );
      const sourceIds = [
        ...Object.values(data.createdSourceRefs),
        ...compIds,
        ...explicitFolderIds
      ];
      const itemIds = data.createdItemIds;
      const folderIds = data.createdFolderIds;
      // duplicateComp also creates the copies of the comps inside, whose number
      // only AE knows: each must be reported with the comp it came from.
      const duplicateOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter((entry) => entry.op.op === "duplicateComp");
      const nestedCopyIds: number[] = [];
      if (duplicateOps.length > 0) {
        if (
          !Array.isArray(data.duplicatedComps) ||
          data.duplicatedComps.length !== duplicateOps.length
        )
          fail("PROTOCOL_MISMATCH", "Host omitted duplicateComp results.", true);
        for (const [idx, entry] of data.duplicatedComps.entries()) {
          const expected = duplicateOps[idx]!;
          const op = expected.op as Extract<BatchOperation, { op: "duplicateComp" }>;
          const comps = isRecord(entry) && Array.isArray(entry.comps) ? entry.comps : [];
          const top = comps[0];
          if (
            !isRecord(entry) ||
            entry.operationIndex !== expected.index ||
            !isRecord(top) ||
            top.sourceId !== op.comp.id ||
            top.compId !== data.createdCompRefs[op.ref] ||
            (!op.nested && comps.length !== 1) ||
            !comps.every(
              (copy) =>
                isRecord(copy) &&
                Number.isSafeInteger(copy.sourceId) &&
                Number.isSafeInteger(copy.compId) &&
                copy.compId !== copy.sourceId &&
                itemIds.includes(copy.compId as number)
            ) ||
            new Set(comps.map((copy) => (copy as { sourceId: number }).sourceId)).size !==
              comps.length
          )
            fail("PROTOCOL_MISMATCH", "duplicateComp result did not match the plan.", true);
          nestedCopyIds.push(...comps.slice(1).map((copy) => (copy as { compId: number }).compId));
        }
        if (nestedCopyIds.some((id) => sourceIds.includes(id)))
          fail("PROTOCOL_MISMATCH", "duplicateComp reported one copy twice.", true);
      }
      // Layered imports (as comp) add AE-made layer sources whose count AE
      // decides (PSD groups become nested comps), so only a superset is
      // required there; the host attributes them by a snapshot taken right
      // before importFile, never by the plan's earlier items (D34).
      if (
        Object.keys(data.createdSourceRefs).length !== sourceRefs.length ||
        sourceRefs.some(
          (ref) => !Object.prototype.hasOwnProperty.call(data.createdSourceRefs, ref)
        ) ||
        ![...sourceIds, ...itemIds, ...folderIds].every(
          (id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0
        ) ||
        new Set(sourceIds).size !==
          sourceRefs.length + compRefs.length + createdFolderRefNames.length ||
        new Set([...sourceIds, ...folderIds]).size !== sourceIds.length + folderIds.length ||
        folderIds.length > sourceRefs.length + compImportCount * 2 ||
        !compIds.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0) ||
        !explicitFolderIds.every(
          (id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0
        ) ||
        (compImportCount === 0
          ? itemIds.length !== sourceIds.length + folderIds.length + nestedCopyIds.length
          : itemIds.length < sourceIds.length + folderIds.length + nestedCopyIds.length) ||
        new Set(itemIds).size !== itemIds.length ||
        [...sourceIds, ...folderIds].some((id) => !itemIds.includes(id))
      )
        fail("PROTOCOL_MISMATCH", "Created project items did not match the compiled plan.", true);
      const allowedChanges = new Set(result.createdLayerIds);
      const copyOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter((entry) => entry.op.op === "copyAnimation" || entry.op.op === "copyEffects");
      if (copyOps.length > 0) {
        if (!Array.isArray(data.copied) || data.copied.length !== copyOps.length)
          fail("PROTOCOL_MISMATCH", "Host omitted copy operation results.", true);
        for (const [idx, entry] of data.copied.entries()) {
          const expected = copyOps[idx]!;
          const copyOp = expected.op as Extract<
            (typeof compiled.batch.operations)[number],
            { op: "copyAnimation" | "copyEffects" }
          >;
          if (
            !isRecord(entry) ||
            entry.operationIndex !== expected.index ||
            entry.op !== copyOp.op ||
            !Array.isArray(entry.targets) ||
            entry.targets.length < 1 ||
            entry.targets.length > BATCH_CONTRACT.copyLimits.maxTargets ||
            (Array.isArray(copyOp.to) && entry.targets.length !== copyOp.to.length)
          )
            fail("PROTOCOL_MISMATCH", "Copy operation result did not match the plan.", true);
          const expectedPairs = new Set<string>();
          if (Array.isArray(copyOp.to)) {
            for (const targetSpec of copyOp.to) {
              const expectedCompId = "compId" in targetSpec ? targetSpec.compId : compId;
              const expectedLayerId =
                "ref" in targetSpec ? createdRefs[targetSpec.ref] : targetSpec.id;
              if (
                typeof expectedCompId !== "number" ||
                !Number.isSafeInteger(expectedCompId) ||
                expectedCompId < 1 ||
                typeof expectedLayerId !== "number" ||
                !Number.isSafeInteger(expectedLayerId) ||
                expectedLayerId < 1
              )
                fail("PROTOCOL_MISMATCH", "Copy target could not be resolved.", true);
              expectedPairs.add(`${expectedCompId}:${expectedLayerId}`);
            }
          }
          const seenTargets = new Set<number>();
          for (const target of entry.targets) {
            if (
              !isRecord(target) ||
              typeof target.compId !== "number" ||
              !Number.isSafeInteger(target.compId) ||
              target.compId < 1 ||
              typeof target.layerId !== "number" ||
              !Number.isSafeInteger(target.layerId) ||
              target.layerId < 1 ||
              seenTargets.has(target.layerId) ||
              !result.changedLayerIds.includes(target.layerId) ||
              (Array.isArray(copyOp.to)
                ? !expectedPairs.has(`${target.compId}:${target.layerId}`)
                : !copyOp.to.comps.includes(target.compId))
            )
              fail("PROTOCOL_MISMATCH", "Copy target result was invalid.", true);
            seenTargets.add(target.layerId);
            allowedChanges.add(target.layerId);
          }
        }
      }
      const presetOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter((entry) => entry.op.op === "applyPreset");
      if (presetOps.length > 0) {
        if (!Array.isArray(data.presets) || data.presets.length !== presetOps.length)
          fail("PROTOCOL_MISMATCH", "Host omitted applyPreset results.", true);
        for (const [idx, entry] of data.presets.entries())
          if (
            !isRecord(entry) ||
            entry.operationIndex !== presetOps[idx]!.index ||
            !Array.isArray(entry.added) ||
            !Array.isArray(entry.removed)
          )
            fail("PROTOCOL_MISMATCH", "applyPreset result did not match the plan.", true);
      }
      const recolorOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter((entry) => entry.op.op === "recolor");
      if (recolorOps.length > 0) {
        if (!Array.isArray(data.recolored) || data.recolored.length !== recolorOps.length)
          fail("PROTOCOL_MISMATCH", "Host omitted recolor results.", true);
        for (const [idx, entry] of data.recolored.entries()) {
          const expected = recolorOps[idx]!;
          const recolorOp = expected.op as Extract<
            (typeof compiled.batch.operations)[number],
            { op: "recolor" }
          >;
          if (
            !isRecord(entry) ||
            entry.operationIndex !== expected.index ||
            typeof entry.totalWrites !== "number" ||
            !Number.isSafeInteger(entry.totalWrites) ||
            entry.totalWrites < 0 ||
            !isRecord(entry.counts) ||
            !Array.isArray(entry.byComp) ||
            !Array.isArray(entry.skipped)
          )
            fail("PROTOCOL_MISMATCH", "recolor result did not match the plan.", true);
          let allowedRecolorPairs: Set<string> | null = null;
          let allowedLayerComps: Set<number> | null = null;
          if (recolorOp.layers !== null) {
            allowedRecolorPairs = new Set<string>();
            allowedLayerComps = new Set<number>();
            for (const targetSpec of recolorOp.layers) {
              const targetCompId = "compId" in targetSpec ? targetSpec.compId : compId;
              const targetLayerId =
                "ref" in targetSpec ? createdRefs[targetSpec.ref] : targetSpec.id;
              if (
                typeof targetCompId !== "number" ||
                !Number.isSafeInteger(targetCompId) ||
                targetCompId < 1 ||
                typeof targetLayerId !== "number" ||
                !Number.isSafeInteger(targetLayerId) ||
                targetLayerId < 1
              )
                fail("PROTOCOL_MISMATCH", "recolor target could not be resolved.", true);
              allowedRecolorPairs.add(`${targetCompId}:${targetLayerId}`);
              allowedLayerComps.add(targetCompId);
            }
          }
          for (const compEntry of entry.byComp) {
            if (
              !isRecord(compEntry) ||
              typeof compEntry.compId !== "number" ||
              !Number.isSafeInteger(compEntry.compId) ||
              compEntry.compId < 1 ||
              typeof compEntry.writes !== "number" ||
              !Number.isSafeInteger(compEntry.writes) ||
              compEntry.writes < 0 ||
              !isRecord(compEntry.counts) ||
              !Array.isArray(compEntry.changedLayerIds)
            )
              fail("PROTOCOL_MISMATCH", "recolor comp result was invalid.", true);
            if (compId !== null && compEntry.compId !== compId)
              fail("PROTOCOL_MISMATCH", "recolor touched a comp outside the plan target.", true);
            if (recolorOp.comps !== null && !recolorOp.comps.includes(compEntry.compId))
              fail("PROTOCOL_MISMATCH", "recolor touched a comp outside its comps filter.", true);
            if (recolorOp.skipComps !== null && recolorOp.skipComps.includes(compEntry.compId))
              fail("PROTOCOL_MISMATCH", "recolor touched a comp in skipComps.", true);
            // Every chosen comp is reported; only comps with changes must hold a listed layer.
            if (
              allowedLayerComps !== null &&
              (compEntry.writes > 0 || compEntry.changedLayerIds.length > 0) &&
              !allowedLayerComps.has(compEntry.compId)
            )
              fail("PROTOCOL_MISMATCH", "recolor touched a comp outside its layers filter.", true);
            for (const layerId of compEntry.changedLayerIds) {
              if (typeof layerId !== "number" || !Number.isSafeInteger(layerId) || layerId < 1)
                fail("PROTOCOL_MISMATCH", "recolor reported an invalid changed layer ID.", true);
              if (
                allowedRecolorPairs !== null &&
                !allowedRecolorPairs.has(`${compEntry.compId}:${layerId}`)
              )
                fail(
                  "PROTOCOL_MISMATCH",
                  "recolor changed a layer outside its explicit layers filter.",
                  true
                );
              allowedChanges.add(layerId);
            }
          }
        }
      }
      const fitFontOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter((entry) => entry.op.op === "fitFont");
      if (fitFontOps.length > 0) {
        if (!Array.isArray(data.fitFonts) || data.fitFonts.length !== fitFontOps.length)
          fail("PROTOCOL_MISMATCH", "Host omitted fitFont results.", true);
        for (const [idx, entry] of data.fitFonts.entries()) {
          const expected = fitFontOps[idx]!;
          const fitOp = expected.op as Extract<
            (typeof compiled.batch.operations)[number],
            { op: "fitFont" }
          >;
          if (
            !isRecord(entry) ||
            entry.operationIndex !== expected.index ||
            !Array.isArray(entry.layers) ||
            entry.layers.length !== fitOp.layers.length
          )
            fail("PROTOCOL_MISMATCH", "fitFont result did not match the plan.", true);
          for (const item of entry.layers) {
            if (
              !isRecord(item) ||
              typeof item.layerId !== "number" ||
              !Number.isSafeInteger(item.layerId) ||
              item.layerId < 1 ||
              typeof item.oldSize !== "number" ||
              typeof item.newSize !== "number" ||
              typeof item.oldWidth !== "number" ||
              typeof item.newWidth !== "number"
            )
              fail("PROTOCOL_MISMATCH", "fitFont layer result was invalid.", true);
          }
        }
      }
      if (importFileOps.length > 0) {
        if (
          !Array.isArray(data.importedItems) ||
          data.importedItems.length !== importFileOps.length
        )
          fail("PROTOCOL_MISMATCH", "Host omitted importFile results.", true);
        for (const [idx, entry] of data.importedItems.entries()) {
          const expected = importFileOps[idx]!;
          const expectKind = expected.op.as === "footage" ? "footage" : "comp";
          const expectId =
            expectKind === "footage"
              ? data.createdSourceRefs[expected.op.ref]
              : data.createdCompRefs[expected.op.ref];
          if (
            !isRecord(entry) ||
            entry.operationIndex !== expected.index ||
            entry.ref !== expected.op.ref ||
            entry.kind !== expectKind ||
            entry.itemId !== expectId ||
            (expectKind === "comp"
              ? typeof entry.layerCount !== "number" ||
                !Number.isSafeInteger(entry.layerCount) ||
                entry.layerCount < 0
              : entry.layerCount !== null) ||
            (entry.layersFolderId !== null &&
              (typeof entry.layersFolderId !== "number" ||
                !Number.isSafeInteger(entry.layersFolderId) ||
                entry.layersFolderId < 1)) ||
            typeof entry.folderId !== "number" ||
            !Number.isSafeInteger(entry.folderId) ||
            entry.folderId < 0
          )
            fail("PROTOCOL_MISMATCH", "importFile result did not match the plan.", true);
        }
      }
      const replaceFootageOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter(
          (
            entry
          ): entry is {
            op: Extract<BatchOperation, { op: "replaceFootage" }>;
            index: number;
          } => entry.op.op === "replaceFootage"
        );
      if (replaceFootageOps.length > 0) {
        if (
          !Array.isArray(data.replacedFootage) ||
          data.replacedFootage.length !== replaceFootageOps.length
        )
          fail("PROTOCOL_MISMATCH", "Host omitted replaceFootage results.", true);
        for (const [idx, entry] of data.replacedFootage.entries()) {
          const expected = replaceFootageOps[idx]!;
          const expectedId =
            "ref" in expected.op.item
              ? data.createdSourceRefs[expected.op.item.ref]
              : expected.op.item.id;
          if (
            !isRecord(entry) ||
            entry.operationIndex !== expected.index ||
            entry.itemId !== expectedId ||
            !Array.isArray(entry.usedIn) ||
            entry.usedIn.length > 100 ||
            !entry.usedIn.every(
              (id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0
            )
          )
            fail("PROTOCOL_MISMATCH", "replaceFootage result did not match the plan.", true);
        }
      }
      const imageLikeOps = compiled.batch.operations
        .map((op, index) => ({ op, index }))
        .filter((entry) => entry.op.op === "createImage" && entry.op.like !== null);
      if (imageLikeOps.length > 0) {
        if (!Array.isArray(data.createdImages) || data.createdImages.length !== imageLikeOps.length)
          fail("PROTOCOL_MISMATCH", "Host omitted createImage like results.", true);
        for (const [idx, entry] of data.createdImages.entries()) {
          const expected = imageLikeOps[idx]!;
          const imgOp = expected.op as Extract<
            (typeof compiled.batch.operations)[number],
            { op: "createImage" }
          >;
          if (
            !isRecord(entry) ||
            entry.operationIndex !== expected.index ||
            entry.ref !== imgOp.ref ||
            typeof entry.compId !== "number" ||
            !Number.isSafeInteger(entry.compId) ||
            entry.compId < 1 ||
            entry.layerId !== createdRefs[imgOp.ref] ||
            typeof entry.likeLayerId !== "number" ||
            !Number.isSafeInteger(entry.likeLayerId) ||
            entry.likeLayerId < 1 ||
            !Array.isArray(entry.scale) ||
            entry.scale.length !== 2 ||
            typeof entry.scale[0] !== "number" ||
            !Number.isFinite(entry.scale[0]) ||
            typeof entry.scale[1] !== "number" ||
            !Number.isFinite(entry.scale[1]) ||
            (entry.coverFactor !== null &&
              (typeof entry.coverFactor !== "number" ||
                !Number.isFinite(entry.coverFactor) ||
                entry.coverFactor <= 0))
          )
            fail("PROTOCOL_MISMATCH", "createImage like result did not match the plan.", true);
        }
      }
      for (const op of compiled.batch.operations) {
        if ("layer" in op && op.op !== "duplicate" && "id" in op.layer)
          allowedChanges.add(op.layer.id);
        if (
          op.op === "precompose" ||
          op.op === "fitFont" ||
          op.op === "align" ||
          op.op === "distribute"
        )
          for (const target of op.layers) if ("id" in target) allowedChanges.add(target.id);
        if (
          (op.op === "addMarkers" || op.op === "removeOwnedMarkers") &&
          "layer" in op.target &&
          "id" in op.target.layer
        )
          allowedChanges.add(op.target.layer.id);
        // Linking a matte also turns the matte layer's video off.
        if (op.op === "setTrackMatte" && op.matte !== null && "id" in op.matte)
          allowedChanges.add(op.matte.id);
        if (op.op === "ownerAction")
          for (const target of op.targets) if ("id" in target) allowedChanges.add(target.id);
      }
      if (
        result.changedLayerIds.length !== allowedChanges.size ||
        result.changedLayerIds.some((id) => !allowedChanges.has(id))
      )
        fail("PROTOCOL_MISMATCH", "Host changes did not match explicit plan targets.", true);
    }
    const checks: string[] = [];
    if (result.status === "ok" && compId !== null) {
      const comp = (current.result.data as { comp?: Record<string, number> }).comp ?? {};
      // Advisory only: a failed check never changes the applied outcome.
      try {
        const ids = placementTargets(
          compiled.batch.operations,
          (result.data as { createdRefs?: Record<string, number> } | null)?.createdRefs ?? {},
          result.changedLayerIds,
          Array.isArray((result.data as { converted?: unknown }).converted)
            ? (result.data as { converted: { operationIndex: number; createdLayerId: number }[] })
                .converted
            : []
        );
        if (ids.length > 0) {
          const frames = checkFrames(
            compiled.batch.operations,
            comp.durationFrames ?? 1,
            Math.round((comp.timeSeconds ?? 0) / (comp.frameDuration ?? 1)),
            "layers" in context ? context : null
          );
          const check = await read(
            host,
            {
              schemaVersion: 1,
              requestId: randomUUID(),
              method: "checkLayers",
              params: { compId, layerIds: ids, frames }
            } as HostRequest,
            reply.hostSessionId
          );
          checks.push(
            ...structuralWarnings(
              check.result.data,
              opacityKeys(
                "layers" in context ? context : null,
                compiled.batch.operations,
                (result.data as { createdRefs?: Record<string, number> } | null)?.createdRefs ?? {}
              )
            )
          );
        }
      } catch {
        checks.push("Check: structural check unavailable; render frames to verify.");
      }
      // Motion checks sit in their own fence: a failure adds nothing and
      // never removes the structural warnings above.
      try {
        if (options.motionChecks !== false)
          checks.push(
            ...(await motionCheckWarnings(host, reply.hostSessionId, {
              compId,
              comp: {
                width: comp.width ?? 0,
                height: comp.height ?? 0,
                frameRate: comp.frameRate ?? 1 / (comp.frameDuration ?? 1),
                frameDuration: comp.frameDuration ?? 1,
                durationFrames: comp.durationFrames ?? 1
              },
              operations: compiled.batch.operations,
              createdRefs:
                (result.data as { createdRefs?: Record<string, number> } | null)?.createdRefs ?? {},
              changedLayerIds: result.changedLayerIds,
              converted: Array.isArray((result.data as { converted?: unknown }).converted)
                ? (
                    result.data as {
                      converted: { operationIndex: number; createdLayerId: number }[];
                    }
                  ).converted
                : [],
              context: "layers" in context ? context : null
            }))
          );
      } catch {
        // Advisory only: a failed motion check adds no warning.
      }
    }
    let resultData: JsonValue = result.data;
    if (
      result.status === "ok" &&
      compId === null &&
      isRecord(result.data) &&
      isRecord(result.data.createdCompRefs)
    ) {
      const allCreatedIds = [
        ...new Set(
          Object.values(result.data.createdCompRefs).filter(
            (id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0
          )
        )
      ];
      if (allCreatedIds.length > 0) {
        const createdCompRevisions: Record<string, string> = {};
        for (const id of allCreatedIds.slice(0, 8)) {
          try {
            const inspected = await read(
              host,
              request("inspectComp", { compId: id }),
              reply.hostSessionId
            );
            if (typeof inspected.result.revision === "string" && inspected.result.revision)
              createdCompRevisions[String(id)] = inspected.result.revision;
            else checks.push("Call ae_inspect_comp for comp " + id + " before planning in it.");
          } catch {
            checks.push("Call ae_inspect_comp for comp " + id + " before planning in it.");
          }
        }
        for (const id of allCreatedIds.slice(8))
          checks.push("Call ae_inspect_comp for comp " + id + " before planning in it.");
        resultData = { ...result.data, createdCompRevisions };
      }
    }
    return {
      ...result,
      tool: base.tool,
      hostSessionId: reply.hostSessionId,
      status: result.error?.partialChanges ? "partial" : result.status,
      durationMs: Date.now() - started,
      data: resultData,
      warnings: [...result.warnings, ...compiled.assumptions, ...checks]
    };
  } catch (error) {
    const detail =
      error instanceof MotionAgentError
        ? error.detail
        : agentError(
            "HOST_EXCEPTION",
            mutating
              ? "Unexpected executor failure; mutation outcome may be unknown."
              : "Unexpected executor failure before mutation.",
            {
              partialChanges: mutating,
              hint: mutating ? "Inspect AE; do not replay." : "Inspect and correct the plan."
            }
          );
    delete base.revision;
    return {
      ...base,
      status: detail.partialChanges ? "partial" : "error",
      error: detail,
      durationMs: Date.now() - started
    };
  }
}
