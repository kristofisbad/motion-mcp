import type { AgentError } from "./index";

export type OwnerActionParamType = "number" | "integer" | "boolean" | "string" | "enum";
export type OwnerActionParamValue = number | boolean | string;

export interface OwnerActionParam {
  name: string;
  type: OwnerActionParamType;
  description: string;
  default: OwnerActionParamValue;
  min?: number;
  max?: number;
  options?: readonly string[];
  maxLength?: number;
}

export interface OwnerActionSource {
  repo: string;
  commit: string;
  files: readonly string[];
}

export interface OwnerAction {
  id: string;
  version: number;
  source: OwnerActionSource;
  description: string;
  params: readonly OwnerActionParam[];
  minTargets: number;
  maxTargets: number;
  // Listed in ae_capabilities and executable only once fake-AE and real-AE coverage exist.
  covered: boolean;
}

export interface OwnerActionBundle {
  id: string;
  repo: string;
  commit: string;
  files: readonly string[];
  ffxFiles?: readonly string[];
}

// Pinned source files bundled into the ES3 host at build time via `git -C <repo> show <commit>:<path>`.
export const OWNER_ACTION_BUNDLES: readonly OwnerActionBundle[] = [
  {
    id: "autocarousel",
    repo: "autocarousel",
    commit: "1306e9d8c42edb022c0cd7f7cb0ce8f91e95d99c",
    files: [
      "AutoCarousel-CEP/js/carouselMath.js",
      "AutoCarousel-CEP/js/carouselSchema.js",
      "AutoCarousel-CEP/jsx/RigStack.jsx",
      "AutoCarousel-CEP/jsx/CarouselShared.jsx",
      "AutoCarousel-CEP/jsx/Carousel2D.jsx",
      "AutoCarousel-CEP/jsx/Carousel3D.jsx"
    ],
    ffxFiles: [
      "AutoCarousel-CEP/ffx/Carousel 2D Ellipse.ffx",
      "AutoCarousel-CEP/ffx/Carousel 2D Line.ffx",
      "AutoCarousel-CEP/ffx/Carousel 2D Path.ffx",
      "AutoCarousel-CEP/ffx/Carousel 3D Ellipse.ffx",
      "AutoCarousel-CEP/ffx/Carousel 3D Line.ffx",
      "AutoCarousel-CEP/ffx/Carousel 3D Path.ffx",
      "AutoCarousel-CEP/ffx/Carousel 3D Sphere.ffx"
    ]
  },
  {
    id: "cascade",
    repo: "cascade",
    commit: "010de35bb6c6b5c650f80da009cb0341b5e6a7ad",
    files: ["Cascade.jsx"]
  },
  {
    id: "proxrig",
    repo: "proxrig",
    commit: "fa4ca2d8678031f7ff478a2b8a23bd8626546a3e",
    files: ["ProxRig.jsx"]
  }
];

export const OWNER_ACTIONS: readonly OwnerAction[] = [
  {
    id: "autocarousel.create",
    version: 1,
    source: {
      repo: "autocarousel",
      commit: "1306e9d8c42edb022c0cd7f7cb0ce8f91e95d99c",
      files: [
        "AutoCarousel-CEP/js/carouselMath.js",
        "AutoCarousel-CEP/js/carouselSchema.js",
        "AutoCarousel-CEP/jsx/RigStack.jsx",
        "AutoCarousel-CEP/jsx/CarouselShared.jsx",
        "AutoCarousel-CEP/jsx/Carousel2D.jsx",
        "AutoCarousel-CEP/jsx/Carousel3D.jsx"
      ]
    },
    description:
      "Build an AutoCarousel 2D or 3D rig on 4 or more visual card layers (creates a controller shape layer with the Carousel effect and card expressions). Use when 4+ card layers should move as a carousel; use stagger for plain timing offsets. Choose every setting here: the rig's controls are a custom effect that later plans cannot edit.",
    params: [
      {
        name: "mode",
        type: "enum",
        description: "Carousel dimension mode.",
        default: "3D",
        options: ["2D", "3D"]
      },
      {
        name: "shape",
        type: "enum",
        description: "Carousel layout shape (sphere is 3D only).",
        default: "ellipse",
        // "path" needs a path layer, which this action cannot pass yet.
        options: ["linear", "ellipse", "sphere"]
      },
      {
        name: "spacing",
        type: "number",
        description: "Card spacing in px (linear and path shapes).",
        default: 470,
        min: -10000,
        max: 10000
      },
      {
        name: "width",
        type: "number",
        description: "Ellipse width in px (ellipse shape).",
        default: 900,
        min: 0,
        max: 10000
      },
      {
        name: "height",
        type: "number",
        description: "2D ellipse height in px (2D ellipse only).",
        default: 400,
        min: -10000,
        max: 10000
      },
      {
        name: "depth",
        type: "number",
        description: "3D ellipse depth in px (3D ellipse only).",
        default: 900,
        min: -10000,
        max: 10000
      },
      {
        name: "arc",
        type: "number",
        description: "Ellipse arc span in degrees (ellipse shape).",
        default: 360,
        min: 0,
        max: 360
      },
      {
        name: "radius",
        type: "number",
        description: "Sphere radius in px (3D sphere only).",
        default: 260,
        min: 0,
        max: 10000
      },
      {
        name: "frontCard",
        type: "number",
        description: "Initial front card index offset.",
        default: 0,
        min: -1000,
        max: 1000
      },
      {
        name: "speed",
        type: "number",
        description: "Automatic card advance speed in cards per second.",
        default: 0,
        min: -100,
        max: 100
      },
      {
        name: "otherScale",
        type: "number",
        description: "Non-front card scale percent.",
        default: 100,
        min: 0,
        max: 500
      },
      {
        name: "otherOpacity",
        type: "number",
        description: "Non-front card opacity percent.",
        default: 100,
        min: 0,
        max: 100
      },
      {
        name: "otherZ",
        type: "number",
        description: "Non-front card Z offset in px (3D only).",
        default: 0,
        min: -10000,
        max: 10000
      },
      {
        name: "range",
        type: "number",
        description: "Falloff distance in card steps for Other Cards settings.",
        default: 1,
        min: 0,
        max: 100
      },
      {
        name: "autoOrient",
        type: "integer",
        description:
          "Card facing (2D: 1=Off, 2=Path; 3D: 1=Off, 2=Camera, 3=Path, 4=Center, 5=Outward). 1=Off keeps cards flat to the viewer; 2=Camera turns them toward an active camera.",
        default: 1,
        min: 1,
        max: 5
      }
    ],
    minTargets: 4,
    maxTargets: 50,
    covered: true
  },
  {
    id: "cascade.create",
    version: 1,
    source: {
      repo: "cascade",
      commit: "010de35bb6c6b5c650f80da009cb0341b5e6a7ad",
      files: ["Cascade.jsx"]
    },
    description:
      "Build a Cascade rig so follower layers copy a leader layer's existing keyed animation with a frame delay (creates a Cascade Controls layer and links/expressions on member layers). Use when followers should copy a leader layer's existing keyed animation with a delay; not for plain timing offsets of independent layers (use stagger), and the leader must already be animated.",
    params: [
      {
        name: "order",
        type: "enum",
        description:
          "Follower stagger order (left, right, center, edges, top, bottom, leader, or random).",
        default: "left",
        options: ["left", "right", "center", "edges", "top", "bottom", "leader", "random"]
      },
      {
        name: "loop",
        type: "enum",
        description: "Loop mode for the cascaded animation (off, wave, or seq).",
        default: "off",
        options: ["off", "wave", "seq"]
      },
      {
        name: "delayFrames",
        type: "number",
        description: "Delay between consecutive follower steps in frames.",
        default: 4,
        min: 0,
        max: 1000
      }
    ],
    minTargets: 2,
    maxTargets: 50,
    covered: true
  },
  {
    id: "proxrig.create",
    version: 1,
    source: {
      repo: "proxrig",
      commit: "fa4ca2d8678031f7ff478a2b8a23bd8626546a3e",
      files: ["ProxRig.jsx"]
    },
    description:
      "Build a ProxRig proximity reaction rig where the first driverCount layers in targets act as drivers and the remaining layers react to the nearest driver's proximity (creates a ProxRig guide controller and reaction expressions). Use when layers should react to a moving driver's proximity; not for plain timing offsets.",
    params: [
      {
        name: "driverCount",
        type: "integer",
        description:
          "Number of leading layers in targets that act as proximity drivers (remaining targets react; must be < targets.length).",
        default: 1,
        min: 1,
        max: 49
      },
      {
        name: "position",
        type: "boolean",
        description: "Enable Move (position) proximity reaction.",
        default: false
      },
      {
        name: "scale",
        type: "boolean",
        description: "Enable Scale proximity reaction.",
        default: true
      },
      {
        name: "rotation",
        type: "boolean",
        description: "Enable Rotate (rotation) proximity reaction.",
        default: false
      },
      {
        name: "opacity",
        type: "boolean",
        description: "Enable Opacity proximity reaction.",
        default: false
      }
    ],
    minTargets: 2,
    maxTargets: 50,
    covered: true
  }
];

export function listCoveredOwnerActions(
  actions: readonly OwnerAction[] = OWNER_ACTIONS
): OwnerAction[] {
  return actions.filter((action) => action.covered);
}

export function findOwnerAction(
  id: string,
  actions: readonly OwnerAction[] = OWNER_ACTIONS
): OwnerAction | null {
  return actions.find((action) => action.id === id) ?? null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function own(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function paramIssue(message: string, operationIndex?: number): AgentError {
  return {
    code: "INVALID_VALUE",
    message,
    retryable: false,
    partialChanges: false,
    hint: "Inspect the owner action's parameter bounds in ae_capabilities and fix the plan.",
    ...(operationIndex === undefined ? {} : { operationIndex })
  };
}

export function ownerActionParamProblem(
  action: OwnerAction,
  param: OwnerActionParam,
  value: unknown,
  operationIndex?: number
): AgentError | null {
  if (param.type === "boolean") {
    if (typeof value !== "boolean")
      return paramIssue(
        `Owner action ${action.id} parameter "${param.name}" must be a boolean.`,
        operationIndex
      );
    return null;
  }
  if (param.type === "integer" || param.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value))
      return paramIssue(
        `Owner action ${action.id} parameter "${param.name}" must be a finite number.`,
        operationIndex
      );
    if (param.type === "integer" && !Number.isSafeInteger(value))
      return paramIssue(
        `Owner action ${action.id} parameter "${param.name}" must be an integer.`,
        operationIndex
      );
    if (param.min !== undefined && value < param.min)
      return paramIssue(
        `Owner action ${action.id} parameter "${param.name}" must be >= ${param.min}.`,
        operationIndex
      );
    if (param.max !== undefined && value > param.max)
      return paramIssue(
        `Owner action ${action.id} parameter "${param.name}" must be <= ${param.max}.`,
        operationIndex
      );
    return null;
  }
  if (param.type === "enum") {
    if (typeof value !== "string" || !param.options?.includes(value))
      return paramIssue(
        `Owner action ${action.id} parameter "${param.name}" must be one of: ${(param.options ?? []).join(", ")}.`,
        operationIndex
      );
    return null;
  }
  if (param.type === "string") {
    const maxLength = param.maxLength ?? 256;
    if (typeof value !== "string" || value.includes("\0") || value.length > maxLength)
      return paramIssue(
        `Owner action ${action.id} parameter "${param.name}" must be a string <= ${maxLength} chars.`,
        operationIndex
      );
    return null;
  }
  return paramIssue(`Unsupported parameter type for ${action.id}.${param.name}.`, operationIndex);
}

export function ownerActionParamsProblem(
  action: OwnerAction,
  params: unknown,
  operationIndex?: number,
  targetCount?: number
): AgentError | null {
  if (!isPlainRecord(params))
    return paramIssue(`Owner action ${action.id} params must be an object.`, operationIndex);
  const byName = new Map(action.params.map((param) => [param.name, param]));
  for (const key of Object.keys(params)) {
    if (!byName.has(key))
      return paramIssue(
        `Unknown parameter "${key}" for owner action ${action.id}.`,
        operationIndex
      );
  }
  for (const param of action.params) {
    if (!own(params, param.name)) continue;
    const problem = ownerActionParamProblem(action, param, params[param.name], operationIndex);
    if (problem) return problem;
  }
  const combination = OWNER_ACTION_COMBINATIONS[action.id]?.(
    normalizeOwnerActionParams(action, params),
    targetCount
  );
  return combination ? paramIssue(combination, operationIndex) : null;
}

// Cross-parameter rules checked before anything runs, so the host never
// refuses a valid-looking combination partway through a plan.
const OWNER_ACTION_COMBINATIONS: Record<
  string,
  (params: Record<string, OwnerActionParamValue>, targetCount?: number) => string | null
> = {
  "autocarousel.create": (params) => {
    if (params.mode === "2D" && params.shape === "sphere")
      return "AutoCarousel sphere shape requires 3D mode.";
    if (params.mode === "2D" && typeof params.autoOrient === "number" && params.autoOrient > 2)
      return "AutoCarousel 2D mode only supports autoOrient 1 (Off) or 2 (Path).";
    return null;
  },
  "proxrig.create": (params, targetCount) => {
    if (
      params.position !== true &&
      params.scale !== true &&
      params.rotation !== true &&
      params.opacity !== true
    )
      return "ProxRig requires at least one reaction (position, scale, rotation, or opacity).";
    if (
      targetCount !== undefined &&
      typeof params.driverCount === "number" &&
      params.driverCount >= targetCount
    )
      return "ProxRig driverCount must be less than the number of targets (at least one reacting target is required).";
    return null;
  }
};

export function normalizeOwnerActionParams(
  action: OwnerAction,
  params: Record<string, unknown> = {}
): Record<string, OwnerActionParamValue> {
  const out: Record<string, OwnerActionParamValue> = {};
  for (const param of action.params) {
    out[param.name] = own(params, param.name)
      ? (params[param.name] as OwnerActionParamValue)
      : param.default;
  }
  return out;
}
