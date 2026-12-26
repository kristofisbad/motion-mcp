import {
  MACRO_OPERATIONS,
  agentError,
  type EditPlan,
  type LayerState,
  type PlanContext,
  type PlanOperation
} from "@motion-mcp/contracts";
import { MotionAgentError } from "./errors";

export interface PlanExpansion {
  plan: EditPlan;
  // Caller-facing notes mapping each macro to its expanded operation indices.
  notes: string[];
}
// Inspected seconds come from native frame times; anything farther than this
// from a whole frame is real sub-frame timing that setTiming cannot keep.
const FRAME_TOLERANCE = 0.001;

function wholeFrame(seconds: number, context: PlanContext): number | undefined {
  const frames = seconds / context.comp.frameDuration;
  const rounded = Math.round(frames);
  return Math.abs(frames - rounded) <= FRAME_TOLERANCE ? rounded : undefined;
}
// Rewrites macro operations (stagger, sequenceLayers) into ordinary operations
// from the inspected state. Call after the plan's structure, comp and revision
// checks pass. The expanded plan is what validation, compilation and result
// indices refer to.
export function expandPlan(plan: EditPlan, context: PlanContext): PlanExpansion {
  // Stage 3: template uses expand in the server (they need measured boxes);
  // reaching the macro expander with one is a caller bug, refused not crashed.
  const templateIndex = plan.operations.findIndex((op) => op.op === "applyTemplate");
  if (templateIndex >= 0)
    throw new MotionAgentError(
      agentError(
        "UNSUPPORTED",
        "applyTemplate must be expanded first: apply the plan through ae_apply_plan, which expands templates before validating.",
        { operationIndex: templateIndex }
      )
    );
  if (!plan.operations.some((op) => (MACRO_OPERATIONS as readonly string[]).includes(op.op)))
    return { plan, notes: [] };
  // Context layers are in stack order (index 1 first).
  const states = new Map(context.layers.map((state, stack) => [state.id, { state, stack }]));
  const operations: PlanOperation[] = [];
  const notes: string[] = [];
  for (const [operationIndex, op] of plan.operations.entries()) {
    if (op.op !== "stagger" && op.op !== "sequenceLayers") {
      operations.push(op);
      continue;
    }
    const name = op.op === "stagger" ? "Stagger" : "sequenceLayers";
    const reject = (code: Parameters<typeof agentError>[0], message: string): never => {
      throw new MotionAgentError(agentError(code, message, { operationIndex }));
    };
    const ids = new Set(op.layers.map((layer) => layer.id));
    const timingOnly = name + " reads inspected timing; place it before other timing edits.";
    // Expansion reads inspected timing and stack order, so no earlier operation
    // may already have changed them for these layers.
    for (const earlier of plan.operations.slice(0, operationIndex)) {
      if (earlier.op === "copyAnimation" && earlier.timing === true) {
        if (
          !Array.isArray(earlier.to) ||
          earlier.to.some((target) => "id" in target && ids.has(target.id))
        )
          reject("UNSUPPORTED", timingOnly);
      }
      const targets =
        earlier.op === "precompose" || earlier.op === "stagger" || earlier.op === "sequenceLayers"
          ? earlier.layers
          : "layer" in earlier &&
              ["setTiming", "setOrder", "delete", "setTimeStretch"].includes(earlier.op)
            ? [earlier.layer]
            : [];
      if (targets.some((target) => "id" in target && ids.has(target.id)))
        reject("UNSUPPORTED", timingOnly);
    }
    const ordered = op.layers.map((layer) => {
      const entry = states.get(layer.id);
      if (!entry)
        return reject("LAYER_NOT_FOUND", "A " + name + " layer is not in the inspection.");
      return entry;
    });
    if (op.op === "stagger" && op.order !== "given") {
      ordered.sort((a, b) => a.stack - b.stack);
      if (op.order === "bottomToTop") ordered.reverse();
    }
    // Whole comp frames for the layer's start and its visible bar.
    const frames = ordered.map(({ state }: { state: LayerState }) => {
      const start = wholeFrame(state.timing.startSeconds, context);
      const visible = wholeFrame(
        Math.min(state.timing.inSeconds, state.timing.outSeconds),
        context
      );
      const from = wholeFrame(state.timing.inSeconds, context);
      const to = wholeFrame(state.timing.outSeconds, context);
      if (start === undefined || visible === undefined)
        return reject("UNSUPPORTED", name + " needs layer timing on whole comp frames.");
      // Sequencing also needs the layer's length, so both trim points must be whole.
      if (op.op === "sequenceLayers" && (from === undefined || to === undefined))
        return reject(
          "UNSUPPORTED",
          "sequenceLayers needs both layer trim points on whole comp frames."
        );
      return {
        id: state.id,
        start,
        visible,
        duration: from === undefined || to === undefined ? 0 : Math.abs(to - from)
      };
    });
    const first = frames[0]!;
    const from = operations.length;
    let cursor = 0;
    for (const [position, layer] of frames.entries()) {
      if (op.op === "stagger") {
        // The first layer keeps its visible in-point; each next one starts
        // stepFrames after the previous visible in-point.
        if (position === 0) continue;
        cursor = first.visible + position * op.stepFrames;
      } else {
        // The first layer begins at startFrame (default 0); each next one starts
        // where the previous visible bar ends, minus the overlap.
        cursor = position === 0 ? (op.startFrame ?? 0) : cursor - (op.overlapFrames ?? 0);
      }
      const startFrame = layer.start + cursor - layer.visible;
      if (!Number.isSafeInteger(startFrame))
        reject("INVALID_VALUE", name + " moves a layer outside native timing bounds.");
      // Stagger writes every layer after the first; a sequence always writes
      // each next layer too, so re-running one stays a single valid plan. Only a
      // first layer already at startFrame is left alone.
      if (op.op === "stagger" || position > 0 || startFrame !== layer.start)
        operations.push({ op: "setTiming", layer: { id: layer.id }, timing: { startFrame } });
      if (op.op === "sequenceLayers") cursor += layer.duration;
    }
    if (operations.length > from)
      notes.push(
        "Operation " +
          operationIndex +
          " (" +
          op.op +
          (op.op === "stagger"
            ? " " + op.order + ", " + op.stepFrames + " frames, layer " + first.id + " stays"
            : " " +
              (op.overlapFrames ?? 0) +
              " frames of overlap from frame " +
              (op.startFrame ?? 0)) +
          ") became setTiming operations " +
          from +
          "-" +
          (operations.length - 1) +
          "; result indices refer to the expanded plan."
      );
  }
  return { plan: { ...plan, operations }, notes };
}
