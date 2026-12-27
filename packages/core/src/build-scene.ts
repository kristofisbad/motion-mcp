import { randomUUID } from "node:crypto";
import {
  LIMITS,
  agentError,
  isRecord,
  type AgentError,
  type EditPlan,
  type HostRequest,
  type JsonValue,
  type Pair,
  type PlanContext,
  type PlanOperation,
  type ProjectContext,
  type SceneSpec,
  type ToolResult
} from "@motion-mcp/contracts";
import { MotionAgentError } from "./errors";
import { compilePlan } from "./plan-compiler";
import {
  applyPlan,
  capturePlanContext,
  captureProjectContext,
  motionCheckWarnings,
  type PlanHost
} from "./plan-executor";
import { compileScene, type CompiledScene, type SceneTextFit } from "./scene";
import { structuralWarnings } from "./checks";

export interface SceneBuild {
  status: "ok" | "partial" | "error";
  compId: number | null;
  layers: Record<string, number>;
  style: string;
  fonts: Record<string, string>;
  plansApplied: number;
  fitted: { id: string; size?: number; moved?: boolean }[];
  // Elements that carry recreation confidence or fallback, in spec order.
  recreation?: { id: string; confidence?: string; fallback?: string }[];
  warnings: string[];
  error?: ToolResult["error"];
}
async function hostRead(host: PlanHost, method: string, params: unknown, pin?: string) {
  const reply = await host.request(
    { schemaVersion: 1, requestId: randomUUID(), method, params } as HostRequest,
    pin
  );
  if (reply.result.status !== "ok") throw new MotionAgentError(reply.result.error!);
  return reply;
}
export async function installedFonts(host: PlanHost): Promise<string[]> {
  const fonts: string[] = [];
  for (let offset = 0; offset < 20000;) {
    const page = (await hostRead(host, "listFonts", { offset, limit: LIMITS.fontPage })).result
      .data as { fonts: { postScriptName: string }[]; nextOffset: number | null };
    if (
      !isRecord(page) ||
      !Array.isArray(page.fonts) ||
      (page.nextOffset !== null &&
        (!Number.isInteger(page.nextOffset) || page.nextOffset <= offset))
    )
      throw new MotionAgentError(agentError("HOST_EXCEPTION", "AE returned an invalid font page."));
    fonts.push(...page.fonts.map((font) => font.postScriptName));
    if (page.nextOffset === null) break;
    offset = page.nextOffset;
  }
  return fonts;
}
function plan(target: EditPlan["target"], intent: string, operations: PlanOperation[]): EditPlan {
  return { schemaVersion: 1, target, intent: intent.slice(0, 200), assumptions: [], operations };
}
// The value of one animation at a frame: linear between keys (a hold key holds
// until the next key), the end value before the first and after the last key.
type SceneKey = { frame: number; value: unknown; ease?: unknown };
function keyValueAt(keys: readonly SceneKey[], frame: number): unknown {
  const sorted = [...keys].sort((a, b) => a.frame - b.frame);
  const first = sorted[0]!,
    last = sorted[sorted.length - 1]!;
  if (frame <= first.frame) return first.value;
  if (frame >= last.frame) return last.value;
  const next = sorted.findIndex((key) => key.frame > frame);
  const a = sorted[next - 1]!,
    b = sorted[next]!;
  if (a.ease === "hold") return a.value;
  const t = (frame - a.frame) / (b.frame - a.frame);
  const mix = (x: number, y: number): number => x + (y - x) * t;
  return Array.isArray(a.value)
    ? (a.value as number[]).map((value, index) => mix(value, (b.value as number[])[index]!))
    : mix(a.value as number, b.value as number);
}
// Whether the text is actually visible at a frame: its own scale times every
// ancestor's scale is at least 1% on both axes (absolute values) and its
// opacity is above 0. Scale stays on each element and multiplies through the
// parent chain. A group, null or rig fade is compiled onto its visible
// descendants (scene.ts sceneTracks), so only the text's own opacity keys and
// fades on those ancestors count; a shape's or solid's opacity never reaches a
// child in AE. A rig's static scale is baked into its geometry, not inherited.
function textVisibleAt(spec: SceneSpec, chain: string[], frame: number): boolean {
  const elements = new Map(spec.elements.map((element) => [element.id, element]));
  let scaleX = 1,
    scaleY = 1;
  for (const id of chain) {
    const animation = spec.animations.find(
      (entry) => entry.target === id && entry.property === "scale"
    );
    const value = animation ? keyValueAt(animation.keys, frame) : [100, 100];
    const pair = (Array.isArray(value) ? value : [value, value]) as unknown[];
    scaleX *= Number(pair[0] ?? 100) / 100;
    scaleY *= Number(pair[1] ?? pair[0] ?? 100) / 100;
  }
  if (Math.abs(scaleX) < 0.01 || Math.abs(scaleY) < 0.01) return false;
  for (const animation of spec.animations) {
    if (animation.property !== "opacity") continue;
    const target = elements.get(animation.target);
    const reaches =
      animation.target === chain[0] ||
      (target !== undefined &&
        chain.includes(animation.target) &&
        (target.type === "null" || target.type === "group" || target.type === "rig"));
    if (reaches && !(Number(keyValueAt(animation.keys, frame)) > 0)) return false;
  }
  return true;
}
// Frame where a text has settled: the last key frame (frame 0 also counts) at
// which the text is actually visible, so a pop that exits again is measured at
// full size instead of at the zero-size end of the exit. When no candidate is
// visible the old rule (the last key frame) applies, so a scene without exits
// picks exactly the same frame as before.
function settledFrame(spec: SceneSpec, id: string): number {
  const chain: string[] = [];
  for (let at: string | undefined = id; at !== undefined && !chain.includes(at);) {
    chain.push(at);
    at = spec.elements.find((element) => element.id === at)?.parent;
  }
  const last = spec.comp.durationFrames - 1;
  const clamp = (frame: number): number => Math.min(Math.max(frame, 0), last);
  const frames = spec.animations
    .filter((animation) => chain.includes(animation.target))
    .flatMap((animation) => animation.keys.map((key) => key.frame));
  const today = frames.length ? clamp(Math.max(...frames)) : 0;
  const candidates = [...new Set([0, ...frames.map(clamp)])].sort((a, b) => a - b);
  const visible = candidates.filter((frame) => textVisibleAt(spec, chain, frame));
  return visible.length ? visible[visible.length - 1]! : today;
}
// Measured box -> size and (static) position corrections. `bounds` is the
// comp-space box at the settled frame; parented text also needs `rect`, its
// layer-space box, because its parent may have moved by then.
export function fitText(
  text: SceneTextFit,
  bounds: number[],
  position: Pair,
  safe: CompiledScene["safe"],
  compSize: Pair,
  rect?: number[]
): { size?: number; position?: Pair } {
  const [left, top, right, bottom] = bounds as [number, number, number, number];
  const width = right - left;
  const fix: { size?: number; position?: Pair } = {};
  let k = 1;
  if (width > text.maxWidth + 0.5) {
    const size = Math.max(1, Math.floor(text.size * (text.maxWidth / width) * 0.98 * 10) / 10);
    k = size / text.size;
    fix.size = size;
  }
  if (text.positionKeyed || (text.parent !== null && !rect)) return fix;
  // Text scales around its origin (the baseline point). A parented text is
  // aligned relative to its own origin, as if placed where it was created.
  const origin = text.parent === null ? position : text.origin;
  const [l, t, r, b] = (
    text.parent === null
      ? [left, top, right, bottom]
      : rect!.map((value, index) => value + origin[index % 2]!)
  ) as [number, number, number, number];
  const box = [
    origin[0] + (l - origin[0]) * k,
    origin[1] + (t - origin[1]) * k,
    origin[0] + (r - origin[0]) * k,
    origin[1] + (b - origin[1]) * k
  ] as [number, number, number, number];
  const w = box[2] - box[0],
    h = box[3] - box[1];
  const align = text.align;
  const cx = !align
    ? text.center[0]
    : align.h === "left"
      ? safe.left + w / 2 + text.offset[0]
      : align.h === "right"
        ? safe.right - w / 2 + text.offset[0]
        : compSize[0] / 2 + text.offset[0];
  const cy = !align
    ? text.center[1]
    : align.v === "top"
      ? safe.top + h / 2 + text.offset[1]
      : align.v === "bottom"
        ? safe.bottom - h / 2 + text.offset[1]
        : compSize[1] / 2 + text.offset[1];
  const dx = cx - (box[0] + box[2]) / 2,
    dy = cy - (box[1] + box[3]) / 2;
  if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)
    fix.position = [
      Math.round((position[0] + dx) * 100) / 100,
      Math.round((position[1] + dy) * 100) / 100
    ];
  return fix;
}
// The context of the scene's comp while it has no layers, without an inspection.
function emptyCompContext(
  comp: SceneSpec["comp"],
  id: number,
  hostSessionId: string,
  revision: string,
  fonts: string[]
): PlanContext {
  const frameDuration = 1 / comp.frameRate;
  return {
    schemaVersion: 1,
    hostSessionId,
    revision,
    comp: {
      id,
      width: comp.size[0],
      height: comp.size[1],
      frameRate: comp.frameRate,
      frameDuration,
      durationSeconds: comp.durationFrames * frameDuration,
      layerCount: 0
    },
    layers: [],
    fonts
  };
}
function compPlan(scene: SceneSpec, compiled: CompiledScene, revision: string): EditPlan {
  return plan({ project: true, expectRevision: revision }, "Scene comp: " + scene.comp.name, [
    compiled.comp
  ]);
}
function layerPlan(scene: SceneSpec, compiled: CompiledScene, context: PlanContext): EditPlan {
  return plan(
    { compId: context.comp.id, expectRevision: context.revision },
    "Build scene: " + scene.comp.name,
    compiled.operations
  );
}
function nameFailingElement(result: SceneBuild, compiled: CompiledScene, error?: AgentError): void {
  const owner =
    error?.operationIndex === undefined ? undefined : compiled.owners[error.operationIndex];
  if (owner) result.warnings.push("The failing operation belongs to element " + owner + ".");
}
export interface PreparedScene {
  scene: SceneSpec;
  compiled: CompiledScene;
  fonts: string[];
  project: ProjectContext;
  // Status "error" when a plan does not validate; otherwise "ok" with nothing applied yet.
  result: SceneBuild;
}
// Compiles a scene and validates both of its plans. It only reads from AE, so a
// refused scene never leaves an empty comp behind.
export async function prepareScene(host: PlanHost, spec: unknown): Promise<PreparedScene> {
  const fonts = await installedFonts(host);
  const compiled = compileScene(spec, fonts);
  const scene = spec as SceneSpec;
  const result: SceneBuild = {
    status: "ok",
    compId: null,
    layers: {},
    style: compiled.style,
    fonts: compiled.fonts,
    plansApplied: 0,
    fitted: [],
    warnings: []
  };
  const recreation = scene.elements
    .filter((element) => element.confidence !== undefined || element.fallback !== undefined)
    .map(({ id, confidence, fallback }) => ({
      id,
      ...(confidence === undefined ? {} : { confidence }),
      ...(fallback === undefined ? {} : { fallback })
    }));
  if (recreation.length > 0) result.recreation = recreation;
  const project = await captureProjectContext(host);
  const refuse = (error: unknown): void => {
    if (!(error instanceof MotionAgentError)) throw error;
    result.status = "error";
    result.error = error.detail;
  };
  try {
    compilePlan(compPlan(scene, compiled, project.revision), project);
  } catch (error) {
    refuse(error);
    return { scene, compiled, fonts, project, result };
  }
  // The comp does not exist yet: 1 stands in for its id. A fractional rate may
  // differ slightly from AE's own (29.97 is 30000/1001 there), which is safe
  // here because frames are compared with a duration from the same rate.
  const context = emptyCompContext(scene.comp, 1, project.hostSessionId, project.revision, fonts);
  try {
    compilePlan(layerPlan(scene, compiled, context), context);
  } catch (error) {
    refuse(error);
    nameFailingElement(result, compiled, result.error);
  }
  return { scene, compiled, fonts, project, result };
}
export async function buildScene(
  host: PlanHost,
  spec: unknown,
  requestId: string
): Promise<SceneBuild> {
  const { scene, compiled, fonts, project, result } = await prepareScene(host, spec);
  if (result.status !== "ok") return result;
  // The fit plan has no keys, so its checks would judge frame 0 (mid-entrance);
  // the layer plan already checked every layer at the scene's key frames.
  const finish = (applied: ToolResult, checks = true) => {
    result.warnings.push(
      ...applied.warnings.filter(
        (warning) =>
          !/^One Ctrl\+Z/.test(warning) &&
          // Scene children are created at their parent-space values on purpose,
          // so the keep="values" jump the host warns about is the intended
          // placement, not a moved layer.
          !warning.startsWith('Check: setParent keep="values" moved layer') &&
          (checks || !warning.startsWith("Check:"))
      )
    );
    if (applied.status !== "ok") {
      result.status =
        result.plansApplied > 0 || applied.error?.partialChanges ? "partial" : "error";
      if (applied.error) result.error = applied.error;
      return false;
    }
    result.plansApplied++;
    return true;
  };
  // A plan is already applied when these inspections run: a failure must not
  // hide the changes, so it becomes a partial result.
  const inspectAfterApply = async <T>(
    run: () => Promise<T>
  ): Promise<{ context: T } | { failed: AgentError }> => {
    try {
      return { context: await run() };
    } catch (error) {
      return {
        failed:
          error instanceof MotionAgentError
            ? error.detail
            : agentError("HOST_EXCEPTION", error instanceof Error ? error.message : String(error))
      };
    }
  };
  const partialFailure = (detail: AgentError): typeof result => {
    result.status = "partial";
    result.error = { ...detail, partialChanges: true };
    return result;
  };
  const comp = await applyPlan(host, compPlan(scene, compiled, project.revision), project, {
    requestId: requestId + "-comp",
    motionChecks: false
  });
  if (!finish(comp)) return result;
  result.compId = (comp.data as { createdCompRefs: Record<string, number> }).createdCompRefs.scene!;
  const createdRevision =
    isRecord(comp.data) && isRecord(comp.data.createdCompRevisions)
      ? comp.data.createdCompRevisions[String(result.compId)]
      : undefined;
  let context: PlanContext;
  // Reuse the revision only for whole frame rates: AE stores NTSC rates such as
  // 29.97 as 30000/1001, so a hand-built context would drift by a frame.
  if (
    typeof createdRevision === "string" &&
    typeof comp.hostSessionId === "string" &&
    Number.isInteger(scene.comp.frameRate)
  ) {
    context = emptyCompContext(
      scene.comp,
      result.compId,
      comp.hostSessionId,
      createdRevision,
      fonts
    );
  } else {
    const inspected = await inspectAfterApply(() => capturePlanContext(host, result.compId!));
    if ("failed" in inspected) return partialFailure(inspected.failed);
    context = inspected.context;
  }
  const layersPlan = layerPlan(scene, compiled, context);
  const layersContext = context;
  const layers = await applyPlan(host, layersPlan, layersContext, {
    requestId: requestId + "-layers",
    motionChecks: false
  });
  if (!finish(layers)) {
    nameFailingElement(result, compiled, layers.error);
    return result;
  }
  result.layers = (layers.data as { createdRefs: Record<string, number> }).createdRefs;
  // Fit pass: measure every text at its settled frame and correct it once.
  const fixes: PlanOperation[] = [];
  for (const text of compiled.texts) {
    const id = result.layers[text.id];
    if (id === undefined) continue;
    try {
      const frame = settledFrame(scene, text.id);
      const check = await hostRead(host, "checkLayers", {
        compId: result.compId,
        layerIds: [id],
        frames: [frame]
      });
      const layer = (check.result.data as { layers: { frames?: { bounds: number[] | null }[] }[] })
        .layers[0];
      const bounds = layer?.frames?.[0]?.bounds;
      if (!bounds) continue;
      const [left, top, right, bottom] = bounds as [number, number, number, number];
      if (right - left < 0.5 || bottom - top < 0.5) {
        // A zero-size box (the end of a scale exit) would misplace the text and
        // never shrink it: leave it alone and say so.
        result.warnings.push(
          "Text " +
            text.id +
            " could not be measured (its box is under 0.5 px at frame " +
            frame +
            "); left unchanged."
        );
        continue;
      }
      const created = compiled.operations.find(
        (op) => op.op === "createText" && op.ref === text.id
      ) as { position: Pair } | undefined;
      let rect: number[] | undefined;
      if (text.parent !== null && !text.positionKeyed) {
        const detail = await hostRead(host, "inspectLayers", {
          compId: result.compId,
          layerIds: [id]
        });
        const source = (
          detail.result.data as {
            layers: { sourceRect?: { left: number; top: number; width: number; height: number } }[];
          }
        ).layers[0]?.sourceRect;
        if (source)
          rect = [source.left, source.top, source.left + source.width, source.top + source.height];
      }
      const fix = fitText(text, bounds, created!.position, compiled.safe, scene.comp.size, rect);
      if (fix.size !== undefined)
        fixes.push({ op: "setTextStyle", layer: { id }, style: { size: fix.size } });
      if (fix.position)
        fixes.push({ op: "setProperty", layer: { id }, property: "position", value: fix.position });
      if (fix.size !== undefined || fix.position)
        result.fitted.push({
          id: text.id,
          ...(fix.size !== undefined ? { size: fix.size } : {}),
          ...(fix.position ? { moved: true } : {})
        });
    } catch {
      result.warnings.push("Could not measure text " + text.id + "; check it in a render.");
    }
  }
  if (fixes.length > 0) {
    const again = await inspectAfterApply(() => capturePlanContext(host, result.compId!));
    if ("failed" in again) {
      result.fitted = [];
      return partialFailure(again.failed);
    }
    context = again.context;
    const fit = await applyPlan(
      host,
      plan(
        { compId: result.compId, expectRevision: context.revision },
        "Fit scene text: " + scene.comp.name,
        fixes
      ),
      context,
      { requestId: requestId + "-fit", motionChecks: false }
    );
    if (finish(fit, false)) {
      // Earlier warnings about fitted texts describe the pre-fit size: replace
      // them with a fresh check at each text's settled frame.
      const fittedIds = result.fitted.map((entry) => result.layers[entry.id]!);
      result.warnings = result.warnings.filter(
        (warning) => !fittedIds.some((id) => warning.includes("(" + id + ")"))
      );
      for (const entry of result.fitted)
        try {
          const check = await hostRead(host, "checkLayers", {
            compId: result.compId,
            layerIds: [result.layers[entry.id]],
            frames: [settledFrame(scene, entry.id)]
          });
          result.warnings.push(...structuralWarnings(check.result.data));
        } catch {
          result.warnings.push("Could not re-check text " + entry.id + "; check it in a render.");
        }
    }
  }
  // Motion checks run once here, on the final state: every applied plan ran
  // with motionChecks off, so no stale or duplicate warnings survive the fit.
  const finalCompId = result.compId;
  if (result.status === "ok" && finalCompId !== null)
    try {
      result.warnings.push(
        ...(await motionCheckWarnings(host, context.hostSessionId, {
          compId: finalCompId,
          comp: {
            width: context.comp.width,
            height: context.comp.height,
            frameRate: context.comp.frameRate,
            frameDuration: context.comp.frameDuration,
            durationFrames: Math.max(
              1,
              Math.round(context.comp.durationSeconds / context.comp.frameDuration)
            )
          },
          operations: compilePlan(layersPlan, layersContext).batch.operations,
          createdRefs: result.layers,
          changedLayerIds: layers.changedLayerIds,
          converted: Array.isArray((layers.data as { converted?: unknown } | null)?.converted)
            ? (layers.data as { converted: { operationIndex: number; createdLayerId: number }[] })
                .converted
            : [],
          context
        }))
      );
    } catch {
      // Advisory only: a failed motion check adds no warning.
    }
  return result;
}
export function sceneSummary(build: SceneBuild): JsonValue {
  return {
    ...build,
    undo:
      build.plansApplied === 0
        ? "Nothing was changed."
        : build.plansApplied +
          " Ctrl+Z in After Effects revert" +
          (build.plansApplied === 1 ? "s" : "") +
          " the scene (" +
          ["comp", "layers and animation", "text fit"].slice(0, build.plansApplied).join(", ") +
          ")."
  } as unknown as JsonValue;
}
