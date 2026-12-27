import {
  BATCH_CONTRACT,
  LAYER_STYLE_FIELD_BOUNDS,
  SHAPE_MODIFIER_TYPES,
  TEXT_JUSTIFICATIONS,
  batchProblem,
  contoursProblem,
  gradientPatchProblem,
  shapeGeometryPatchProblem,
  shapeModifierParamsProblem,
  strokeCapJoinMiterProblem,
  maskFieldsValid,
  maskKeyValueValid,
  maskShapeClosed,
  maskShapeVertexCount,
  presetFile,
  propertySpec,
  temporalArray,
  type TextJustification,
  type TrimPatch,
  type TemporalEase,
  type TimingPatch,
  type BatchOperation,
  type BatchKey,
  type HostBatch,
  type LayerTarget,
  type ShapeGeometry,
  type ShapeGeometryPatch,
  type ShapeModifierType,
  type ShapeModifierParams,
  type Pair,
  type Rgb,
  type PropertyValue,
  type PropertyPath,
  type VectorPath,
  type EffectTarget,
  type EffectValue,
  type MarkerTarget,
  type BlendMode,
  type MatteType,
  type CompWorkArea,
  type LayerSwitchesPatch,
  type StrokeDashes,
  type StrokeLineCap,
  type StrokeLineJoin,
  type GradientKind,
  type GradientPatch,
  type LayerStyleName,
  type LayerStyleStrokePosition,
  type LayerStyleParams,
  type ParentKeepMode,
  type CopyLayerTarget,
  type CopyDestinations,
  type FitFontKeepMode,
  type AlignTarget,
  type AlignX,
  type AlignY,
  type LayoutAxis,
  type DistributeBy,
  type MaskKeyProperty,
  type MaskTarget,
  type MaskShape,
  type MaskSpec,
  type MaskPatch,
  type MaskKeyValue,
  type ProjectItemTarget,
  type FolderTarget,
  type SpatialMode,
  type BatchEase,
  type AutoOrientMode,
  type TextSelectorBasedOn,
  type TextSelectorShape,
  type TextStylePatch,
  type TextSelectorPatch,
  type TextSelectorValue,
  type BatchTextStyle,
  type ImportAs,
  pastedImagePath
} from "./batch";
import { LIMITS, type AgentError } from "./index";
import {
  OUTPUT_CYCLE_LIMITS,
  outputCycleProblem,
  generatedPresetFile,
  type OutputCycleStop
} from "./presets";
import { EXPRESSION_CONTRACT } from "./expression";
import { TEMPLATE_ID_PATTERN, TEMPLATE_LIMITS } from "./template";
import {
  OWNER_ACTIONS,
  findOwnerAction,
  normalizeOwnerActionParams,
  ownerActionParamsProblem,
  type OwnerAction,
  type OwnerActionParamValue
} from "./owner-actions";

export const PROPERTY_ALIASES = {
  anchorPoint: BATCH_CONTRACT.properties[0].path,
  position: BATCH_CONTRACT.properties[1].path,
  scale: BATCH_CONTRACT.properties[2].path,
  rotation: BATCH_CONTRACT.properties[3].path,
  opacity: BATCH_CONTRACT.properties[4].path
} as const;
export type PropertyAlias = keyof typeof PROPERTY_ALIASES;
// Stage 17 item 4 (D27): the separated Position X/Y aliases. setProperty,
// setKeyframes, removeKeyframes and setKeyEase accept them only while the
// layer's Position is separated (setSeparateDimensions).
export const SEPARATED_POSITION_ALIASES = {
  positionX: BATCH_CONTRACT.separatedProperties[0].path,
  positionY: BATCH_CONTRACT.separatedProperties[1].path,
  positionZ: BATCH_CONTRACT.separatedProperties[2].path
} as const;
export type SeparatedPositionAlias = keyof typeof SEPARATED_POSITION_ALIASES;
// Only on 3D layers, cameras and lights (rotation is their Z rotation).
export const THREE_D_ALIASES = {
  rotationX: BATCH_CONTRACT.threeDProperties[0].path,
  rotationY: BATCH_CONTRACT.threeDProperties[1].path,
  orientation: BATCH_CONTRACT.threeDProperties[2].path
} as const;
// Camera lens, light and material option aliases, derived from the contract
// table so the served list cannot drift from it. Both path parts decide:
// "ADBE Casts Shadows" exists in the light and the material group.
function optionPath(on: "camera" | "light" | "material", matchName: string) {
  const spec = BATCH_CONTRACT.optionProperties.find(
    (entry) => entry.on === on && entry.path[1] === matchName
  );
  if (!spec) throw new Error("Unknown option " + on + "/" + matchName);
  return spec.path;
}
export const OPTION_ALIASES = {
  // Camera lens options.
  zoom: optionPath("camera", "ADBE Camera Zoom"),
  depthOfField: optionPath("camera", "ADBE Camera Depth of Field"),
  focusDistance: optionPath("camera", "ADBE Camera Focus Distance"),
  aperture: optionPath("camera", "ADBE Camera Aperture"),
  blurLevel: optionPath("camera", "ADBE Camera Blur Level"),
  irisShape: optionPath("camera", "ADBE Iris Shape"),
  irisRotation: optionPath("camera", "ADBE Iris Rotation"),
  irisRoundness: optionPath("camera", "ADBE Iris Roundness"),
  irisAspectRatio: optionPath("camera", "ADBE Iris Aspect Ratio"),
  irisDiffractionFringe: optionPath("camera", "ADBE Iris Diffraction Fringe"),
  highlightGain: optionPath("camera", "ADBE Iris Highlight Gain"),
  highlightThreshold: optionPath("camera", "ADBE Iris Highlight Threshold"),
  highlightSaturation: optionPath("camera", "ADBE Iris Hightlight Saturation"),
  // Light options.
  lightIntensity: optionPath("light", "ADBE Light Intensity"),
  lightColor: optionPath("light", "ADBE Light Color"),
  coneAngle: optionPath("light", "ADBE Light Cone Angle"),
  coneFeather: optionPath("light", "ADBE Light Cone Feather 2"),
  lightFalloff: optionPath("light", "ADBE Light Falloff Type"),
  falloffRadius: optionPath("light", "ADBE Light Falloff Start"),
  falloffDistance: optionPath("light", "ADBE Light Falloff Distance"),
  lightCastsShadows: optionPath("light", "ADBE Casts Shadows"),
  shadowDarkness: optionPath("light", "ADBE Light Shadow Darkness"),
  shadowDiffusion: optionPath("light", "ADBE Light Shadow Diffusion"),
  // Material options (3D AV layers).
  castsShadows: optionPath("material", "ADBE Casts Shadows"),
  acceptsShadows: optionPath("material", "ADBE Accepts Shadows"),
  acceptsLights: optionPath("material", "ADBE Accepts Lights"),
  lightTransmission: optionPath("material", "ADBE Light Transmission"),
  ambient: optionPath("material", "ADBE Ambient Coefficient"),
  diffuse: optionPath("material", "ADBE Diffuse Coefficient"),
  specularIntensity: optionPath("material", "ADBE Specular Coefficient"),
  specularShininess: optionPath("material", "ADBE Shininess Coefficient"),
  metal: optionPath("material", "ADBE Metal Coefficient")
} as const;
export type OptionAlias = keyof typeof OPTION_ALIASES;
export const KEY_PROPERTY_ALIASES = {
  ...PROPERTY_ALIASES,
  ...SEPARATED_POSITION_ALIASES,
  ...THREE_D_ALIASES,
  ...OPTION_ALIASES
} as const;
export type KeyPropertyAlias = keyof typeof KEY_PROPERTY_ALIASES;
export const NAMED_EASE_CLASSES = ["linear", "hold", "ease", "easeIn", "easeOut"] as const;
export const EASE_CLASSES = [...NAMED_EASE_CLASSES, "custom"] as const;
export type EaseClass = (typeof EASE_CLASSES)[number];
export type NamedEaseClass = (typeof NAMED_EASE_CLASSES)[number];
// The plan-level ease vocabulary shared by PlanKey, PlanEffectKey and
// setKeyEase (D27): a named class, or custom with per-side descriptors.
export type PlanEase =
  { ease: NamedEaseClass } | { ease: "custom"; incoming: TemporalEase[]; outgoing: TemporalEase[] };
// setKeyframes keys and setKeyEase may omit the ease on hold-only options
// (depthOfField, irisShape, lightFalloff); it compiles to hold. Any other
// property needs an explicit ease (planProblem refuses the omission).
export type OptionalPlanEase =
  | { ease?: NamedEaseClass }
  | { ease: "custom"; incoming: TemporalEase[]; outgoing: TemporalEase[] };
export const STAGGER_ORDERS = ["given", "topToBottom", "bottomToTop"] as const;
export type StaggerOrder = (typeof STAGGER_ORDERS)[number];
// Macro operations exist only in submitted plans. The core expands them from
// the inspection into ordinary operations before validation and compilation.
export const MACRO_OPERATIONS = ["stagger", "sequenceLayers"] as const;
export type MacroOperation = (typeof MACRO_OPERATIONS)[number];
export const PLAN_LIMITS = {
  ...BATCH_CONTRACT.limits,
  assumptions: 32,
  assumptionLength: 512,
  intentLength: 200,
  fonts: 10000
} as const;
// setStroke-only detail fields, in the order the error messages list them.
const STROKE_DETAIL_FIELDS = ["lineCap", "lineJoin", "miterLimit", "dashes"] as const;
// D27: keys may also carry optional spatial interpolation (position/anchor
// only): "linear" zeroes tangents manually, "bezier" takes inTangent/
// outTangent, "auto"/"continuous" let AE derive them. value is a "#RRGGBB"
// string only for the lightColor option (compiled to [r, g, b] 0-1).
export type PlanKey = {
  frame: number;
  value: PropertyValue | string;
} & OptionalPlanEase & {
    spatial?: SpatialMode;
    inTangent?: Pair | [number, number, number];
    outTangent?: Pair | [number, number, number];
  };
export interface PlanColorKey {
  frame: number;
  value: string;
  ease: NamedEaseClass;
}
export interface PlanFillPatch {
  color?: string;
  colorKeys?: PlanColorKey[];
  opacity?: number;
}
export interface PlanStrokePatch extends PlanFillPatch {
  width?: number;
  lineCap?: StrokeLineCap;
  lineJoin?: StrokeLineJoin;
  miterLimit?: number;
  // null removes every dash/gap/offset property; a pattern replaces the whole set.
  dashes?: StrokeDashes | null;
}
export interface PlanGradientColorStop {
  offset: number;
  color: string;
  opacity?: number;
}
export interface PlanGradientPatch extends GradientPatch {
  // D33: accepted by the schema only to refuse UNSUPPORTED (colour stops are
  // a custom gradient value that scripts cannot set).
  colors?: PlanGradientColorStop[];
}
export interface PlanTrimKey {
  frame: number;
  value: number;
  ease: NamedEaseClass;
}
export interface PlanTrimPatch {
  start?: number | PlanTrimKey[];
  end?: number | PlanTrimKey[];
  offset?: number | PlanTrimKey[];
}
// Stage 17 item 7 (D29): one shape modifier's parameters, named per type in the
// operations contract. Numbers and [x, y] points are static; a keyable numeric
// parameter also takes named-ease keys.
export type PlanShapeModifierValue = number | Pair | string | PlanTrimKey[];
export type PlanShapeModifierParams = Record<string, PlanShapeModifierValue>;
// Effect parameters by matchName or exact name (ae_describe_effect); values as
// in EffectValue, plus dropdown item names. The core resolves names first.
export type PlanEffectParams = Record<string, EffectValue>;
// D27: setEffectKeys accepts the same ease vocabulary as setKeyframes; custom
// eases carry one {speed, influence} descriptor per side (the host replicates
// it across AE's per-key ease-array length).
export type PlanEffectKey = { frame: number; value: EffectValue } & PlanEase;
export interface PlanMaskKey {
  frame: number;
  value: MaskKeyValue;
  ease?: NamedEaseClass;
}
// Stage 17 item 10 (D30): one Time Remapping key. frame is the comp frame of
// the key; sourceFrame is the source time it shows, in comp frames. Remapping
// keys are linear or hold, nothing else.
export interface PlanTimeRemapKey {
  frame: number;
  sourceFrame: number;
  ease?: (typeof BATCH_CONTRACT.timeOps.interpolations)[number];
}
// Stage 17 item 5 (D28): setTextStyle/createText.style also take leading,
// allCaps, smallCaps, baselineShift and the text stroke fields; fill and
// strokeColor are #RRGGBB here and Rgb in the batch.
export interface PlanTextStylePatch {
  font?: string;
  size?: number;
  fill?: string;
  tracking?: number;
  justify?: TextJustification;
  leading?: number;
  allCaps?: boolean;
  smallCaps?: boolean;
  baselineShift?: number;
  applyStroke?: boolean;
  strokeColor?: string;
  strokeWidth?: number;
  strokeOverFill?: boolean;
}
// D28: animator property patch (fillColor #RRGGBB here, Rgb in the batch).
export interface PlanTextAnimatorProperties {
  opacity?: number;
  position?: Pair;
  scale?: Pair;
  rotation?: number;
  blur?: Pair;
  fillColor?: string;
  tracking?: number;
}
export interface PlanTextSelectorKey {
  frame: number;
  value: number;
  ease?: NamedEaseClass;
}
export type PlanTextSelectorValue = number | PlanTextSelectorKey[];
export interface PlanTextSelectorPatch {
  basedOn?: TextSelectorBasedOn;
  shape?: TextSelectorShape;
  start?: PlanTextSelectorValue;
  end?: PlanTextSelectorValue;
  offset?: PlanTextSelectorValue;
}
// An Expression selector instead of the range one; basedOn defaults to characters.
export interface PlanTextExpressionSelector {
  expression: string;
  basedOn?: TextSelectorBasedOn;
}
export type PlanAnimatorTarget = { index: number } | { ref: string };
export interface PlanTextKey {
  frame: number;
  text: string;
}
// Stage 17 item 3 (D24): patch of the plan's target comp settings. background
// is #RRGGBB here and Rgb in the batch; workArea frames are at the post-patch
// frame rate with endFrame <= the (patched) durationFrames.
export interface CompPatch {
  size?: Pair;
  pixelAspect?: number;
  frameRate?: number;
  durationFrames?: number;
  background?: string;
  workArea?: CompWorkArea;
  motionBlur?: boolean;
  shutterAngle?: number;
  shutterPhase?: number;
}
export type PlanOperation =
  | {
      op: "createText";
      ref: string;
      name?: string;
      text: string;
      style: {
        font: string;
        size: number;
        fill: string;
      } & Omit<PlanTextStylePatch, "font" | "size" | "fill">;
      position: Pair;
      // Stage 17 item 5 (D28): box (paragraph) text via layers.addBoxText.
      box?: { width: number; height: number };
    }
  | ({
      op: "createShape";
      ref: string;
      name?: string;
      fill: string;
      position: Pair;
    } & ShapeGeometry)
  | { op: "createNull"; ref: string; name?: string; position: Pair }
  | { op: "createSolid"; ref: string; name?: string; size: Pair; fill: string; position: Pair }
  // Camera and light creation. Defaults keep the Z=0 plane looking unchanged:
  // zoom = comp width * 50 / 36, pointOfInterest = [w/2, h/2, 0], position =
  // [w/2, h/2, -zoom] (camera) resp. [w/2, h/2, -w*25/36] (light), intensity
  // 100, color #FFFFFF. oneNode hides the point of interest; ambient lights
  // have no position or point of interest, point lights no point of interest.
  | {
      op: "createCamera";
      ref: string;
      name?: string;
      position?: [number, number, number];
      pointOfInterest?: [number, number, number];
      zoom?: number;
      oneNode?: boolean;
    }
  | {
      op: "createLight";
      ref: string;
      name?: string;
      type: "parallel" | "spot" | "point" | "ambient";
      position?: [number, number, number];
      pointOfInterest?: [number, number, number];
      intensity?: number;
      color?: string;
    }
  // A PNG/JPEG the user named by absolute local path; size fits it into a box.
  // like matches another layer's transform, parent, timing, blend mode and track matte; position is optional with like.
  | {
      op: "createImage";
      ref: string;
      name?: string;
      file: string;
      position?: Pair;
      size?: Pair;
      like?: CopyLayerTarget;
    }
  // Comp-size adjustment layer, centered and spanning the comp (Stage 9b-4).
  | { op: "createAdjustment"; ref: string; name?: string }
  // Place an existing project comp as a layer in the target comp (D18).
  | {
      op: "placeComp";
      ref: string;
      comp: number;
      name?: string;
      position?: Pair;
      startFrame?: number;
      above?: LayerTarget;
    }
  | {
      op: "setProperty";
      layer: LayerTarget;
      property: KeyPropertyAlias;
      // A "#RRGGBB" string only for the lightColor option.
      value: PropertyValue | string;
    }
  | {
      op: "setKeyframes";
      layer: LayerTarget;
      property: KeyPropertyAlias;
      keys: PlanKey[];
      // D27: replace true removes every existing key of the property first.
      replace?: boolean;
    }
  | {
      op: "removeKeyframes";
      layer: LayerTarget;
      property: KeyPropertyAlias;
      frames: number[];
    }
  // D27: re-ease existing keys in place; frames omitted targets every key.
  // The ease may be omitted on hold-only options (compiles to hold).
  | ({
      op: "setKeyEase";
      layer: LayerTarget;
      property: KeyPropertyAlias;
      frames?: number[];
    } & OptionalPlanEase)
  // D27: separate/join the layer's Position dimensions.
  | { op: "setSeparateDimensions"; layer: LayerTarget; separate: boolean }
  // D27: auto-orientation mode (2D layers only, like every write).
  | { op: "setAutoOrient"; layer: LayerTarget; mode: AutoOrientMode }
  | { op: "setParent"; layer: LayerTarget; parent: LayerTarget | null; keep?: ParentKeepMode }
  | { op: "centerAnchor"; layer: LayerTarget; frame?: number }
  | { op: "delete"; layer: LayerTarget }
  | { op: "setText"; layer: LayerTarget; text: string }
  | { op: "setTextStyle"; layer: LayerTarget; style: PlanTextStylePatch }
  // Field report 2: expressions: "keep" renames anyway; the host preflight
  // refuses (or warns) when expressions quote the old name.
  | { op: "rename"; layer: LayerTarget; name: string; expressions?: "keep" }
  | { op: "setOrder"; layer: LayerTarget; index: number }
  | { op: "setTiming"; layer: LayerTarget; timing: TimingPatch }
  | { op: "duplicate"; layer: LayerTarget; ref: string; name?: string }
  // Patch one inspected solid paint item, or add one at an explicit final index
  // in an inspected group (empty group path: the layer's root contents).
  | { op: "setFill"; layer: LayerTarget; vector: VectorPath; fill: PlanFillPatch }
  | {
      op: "setFill";
      layer: LayerTarget;
      group: VectorPath;
      index: number;
      fill: PlanFillPatch & { color: string };
    }
  | { op: "setStroke"; layer: LayerTarget; vector: VectorPath; stroke: PlanStrokePatch }
  | {
      op: "setStroke";
      layer: LayerTarget;
      group: VectorPath;
      index: number;
      stroke: PlanStrokePatch & { color: string; width: number };
    }
  | { op: "setRoundness"; layer: LayerTarget; vector: VectorPath; roundness: number }
  // Stage 17 item 6 (D32): patch or key rect, ellipse, polystar or path geometry.
  | { op: "setShapeGeometry"; layer: LayerTarget; vector: VectorPath; geometry: ShapeGeometryPatch }
  // Stage 17 item 8 (D33): patch or add shape gradient fills and strokes.
  | { op: "setGradient"; layer: LayerTarget; vector: VectorPath; gradient: PlanGradientPatch }
  | {
      op: "setGradient";
      layer: LayerTarget;
      group: VectorPath;
      index: number;
      kind: GradientKind;
      gradient: PlanGradientPatch;
    }
  | { op: "setTrimPaths"; layer: LayerTarget; vector: VectorPath; trim: PlanTrimPatch }
  | {
      op: "setTrimPaths";
      layer: LayerTarget;
      group: VectorPath;
      index: number;
      trim: PlanTrimPatch;
    }
  // Stage 17 item 7 (D29): shape path modifiers. add appends one filter at the
  // end of a group's contents (default: the layer's root contents), where AE
  // applies it to every path above it in that group.
  | {
      op: "addShapeModifier";
      layer: LayerTarget;
      type: ShapeModifierType;
      params?: PlanShapeModifierParams;
      group?: VectorPath;
    }
  | {
      op: "setShapeModifier";
      layer: LayerTarget;
      modifier: VectorPath;
      type: ShapeModifierType;
      params: PlanShapeModifierParams;
    }
  | { op: "removeShapeModifier"; layer: LayerTarget; modifier: VectorPath }
  // Project plans only. Settings are explicit; PAR defaults to 1, background to black.
  | {
      op: "createComp";
      ref: string;
      name?: string;
      size: Pair;
      frameRate: number;
      durationFrames: number;
      pixelAspect?: number;
      background?: string;
    }
  // Stage 17 item 14: project housekeeping (project-target plans only).
  | { op: "createFolder"; ref: string; name: string; parent?: FolderTarget }
  | { op: "moveItems"; items: ProjectItemTarget[]; to: FolderTarget }
  | { op: "renameItem"; item: ProjectItemTarget; name: string; expressions?: "keep" }
  // Stage 17 item 12 (D34): import and assets.
  | {
      op: "importFile";
      ref: string;
      file: string;
      as?: ImportAs;
      sequence?: boolean;
      frameRate?: number;
      folder?: FolderTarget;
    }
  | {
      op: "placeItem";
      ref: string;
      item: ProjectItemTarget;
      comp?: ProjectItemTarget;
      name?: string;
      position?: Pair;
      startFrame?: number;
      above?: LayerTarget;
    }
  // Field report 2: whole layers with effects, keys, masks and styles into another
  // comp (project plans). The first listed layer ends up on top.
  | { op: "copyLayers"; layers: { compId: number; id: number }[]; comp: ProjectItemTarget }
  // Plan 0.10 feature 3 (project plans): nested defaults to true.
  | { op: "duplicateComp"; ref: string; comp: { id: number }; name?: string; nested?: boolean }
  | { op: "replaceSource"; layer: LayerTarget; item: { id: number } }
  | { op: "replaceFootage"; item: ProjectItemTarget; file: string; sequence?: boolean }
  // Comp-target plans only (D24): patch the plan's target comp settings.
  | { op: "setCompSettings"; patch: CompPatch }
  // Moves all attributes of the listed layers into a new comp. Their native IDs
  // are replaced; ref names the new comp and the precomp layer replacing them.
  // moveAttributes: false (one layer only) leaves them in this comp and makes the
  // layer itself the precomp layer (D30).
  | {
      op: "precompose";
      layers: LayerTarget[];
      ref: string;
      name?: string;
      moveAttributes?: boolean;
    }
  // Retime every keyed property of one inspected layer in place (operations contract).
  | { op: "offsetKeys"; layer: { id: number }; frames: number }
  | { op: "scaleKeyTiming"; layer: { id: number }; factor: number; anchorFrame: number }
  // Stage 17 item 10 (D30): time operations. setTimeRemap switches remapping on
  // or off and replaces its keys; freezeFrame holds one source frame; stretch
  // scales the layer's time by |new| / |old| percent (negative reverses) and
  // refuses a layer that is time-remapped, whose duration comes from its keys;
  // sequenceLayers is a macro.
  | { op: "setTimeRemap"; layer: LayerTarget; enabled: boolean; keys?: PlanTimeRemapKey[] }
  | { op: "freezeFrame"; layer: LayerTarget; frame: number }
  | { op: "setTimeStretch"; layer: LayerTarget; percent: number }
  | {
      op: "sequenceLayers";
      layers: { id: number }[];
      overlapFrames?: number;
      startFrame?: number;
    }
  // Stage 17 item 15 (D35): turn one text layer or one vector footage layer
  // (AI/EPS/PDF/SVG) into an editable shape layer. ref names the new shape layer.
  | { op: "convertToShapes"; layer: LayerTarget; ref?: string }
  // Macro: the first layer in order keeps its visible in-point; each next one
  // moves whole (keys included) to start stepFrames after the previous one.
  | { op: "stagger"; layers: { id: number }[]; stepFrames: number; order: StaggerOrder }
  // Stage 3 (PLAN 4.1): a template use. The core expands it into ordinary
  // operations before validation, so an unexpanded one never reaches the host.
  | {
      op: "applyTemplate";
      template: string;
      layers: { id: number }[];
      params?: Record<string, number | boolean | string>;
      frame?: number;
    }
  // Stage 9b effects (operations contract). effect: catalog matchName or exact display name.
  | {
      op: "addEffect";
      layer: LayerTarget;
      effect: string;
      effectRef?: string;
      name?: string;
      params?: PlanEffectParams;
      // APC Colorama only (D16): bakes the Output Cycle into a generated preset.
      outputCycle?: OutputCycleStop[];
    }
  | { op: "setEffectParams"; layer: LayerTarget; effect: EffectTarget; params: PlanEffectParams }
  | {
      op: "setEffectKeys";
      layer: LayerTarget;
      effect: EffectTarget;
      param: string;
      keys: PlanEffectKey[];
    }
  | { op: "removeEffect"; layer: LayerTarget; effect: EffectTarget }
  | { op: "setEffectEnabled"; layer: LayerTarget; effect: EffectTarget; enabled: boolean }
  | { op: "setEffectOrder"; layer: LayerTarget; effect: EffectTarget; index: number }
  // D16: apply an .ffx from an allowed root; effects outside the catalog are removed and refused.
  | { op: "applyPreset"; layer: LayerTarget; file: string }
  // D15 (off unless enabled): property is a Prop alias, or with effect a parameter name or
  // matchName of that effect, or with vector a field of that shape item (path, end, size...),
  // or with mask one of that mask's path, feather, opacity or expansion.
  // expression null removes the expression.
  | {
      op: "setExpression";
      layer: LayerTarget;
      effect?: EffectTarget;
      vector?: VectorPath;
      mask?: MaskTarget;
      property: string;
      expression: string | null;
    }
  // Stage 9b-4 layer switches (operations contract). matte null removes the layer's track matte.
  | { op: "setBlendMode"; layer: LayerTarget; mode: BlendMode }
  | { op: "setLayerEnabled"; layer: LayerTarget; enabled: boolean }
  | { op: "setGuideLayer"; layer: LayerTarget; guide: boolean }
  | { op: "setLayerSwitches"; layer: LayerTarget; switches: LayerSwitchesPatch }
  | { op: "setTrackMatte"; layer: LayerTarget; matte: LayerTarget; type: MatteType }
  | { op: "setTrackMatte"; layer: LayerTarget; matte: null }
  // Layer styles (ADBE Layer Styles): add/edit/disable. Removing a style = enabled false.
  | {
      op: "setLayerStyle";
      layer: LayerTarget;
      style: "stroke";
      enabled?: boolean;
      size?: number;
      color?: string;
      position?: LayerStyleStrokePosition;
      opacity?: number;
    }
  | {
      op: "setLayerStyle";
      layer: LayerTarget;
      style: "colorOverlay";
      enabled?: boolean;
      color?: string;
      opacity?: number;
    }
  | {
      op: "setLayerStyle";
      layer: LayerTarget;
      style: "dropShadow";
      enabled?: boolean;
      color?: string;
      opacity?: number;
      angle?: number;
      distance?: number;
      size?: number;
    }
  // D31: the remaining Layer > Layer Styles commands.
  | {
      op: "setLayerStyle";
      layer: LayerTarget;
      style: "innerShadow";
      enabled?: boolean;
      color?: string;
      opacity?: number;
      angle?: number;
      distance?: number;
      size?: number;
      choke?: number;
    }
  | {
      op: "setLayerStyle";
      layer: LayerTarget;
      style: "outerGlow";
      enabled?: boolean;
      color?: string;
      opacity?: number;
      size?: number;
      spread?: number;
      noise?: number;
    }
  | {
      op: "setLayerStyle";
      layer: LayerTarget;
      style: "innerGlow";
      enabled?: boolean;
      color?: string;
      opacity?: number;
      size?: number;
      choke?: number;
    }
  | {
      op: "setLayerStyle";
      layer: LayerTarget;
      style: "bevelEmboss";
      enabled?: boolean;
      size?: number;
      depth?: number;
      softness?: number;
      highlightOpacity?: number;
      shadowOpacity?: number;
    }
  | {
      op: "setLayerStyle";
      layer: LayerTarget;
      style: "satin";
      enabled?: boolean;
      color?: string;
      opacity?: number;
      angle?: number;
      distance?: number;
      size?: number;
    }
  | {
      op: "setLayerStyle";
      layer: LayerTarget;
      style: "gradientOverlay";
      enabled?: boolean;
      opacity?: number;
      angle?: number;
      scale?: number;
      reverse?: boolean;
      // Refused with UNSUPPORTED (D31): gradient colour stops are a custom
      // value scripts cannot set.
      colors?: { pos: number; color: string }[];
    }
  // Marker operations (operations contract): comp markers or one layer's.
  | { op: "addMarkers"; target: MarkerTarget; markers: PlanMarker[]; replaceOwned?: boolean }
  | { op: "removeOwnedMarkers"; target: MarkerTarget }
  // Stage 12 owner actions: reviewed core bundled at build, called with params only.
  | {
      op: "ownerAction";
      action: string;
      targets: { id: number }[];
      ref?: string;
      name?: string;
      params?: Record<string, OwnerActionParamValue>;
    }
  // Cross-comp or single-comp animation and effect copying (D11).
  | {
      op: "copyAnimation";
      from: CopyLayerTarget;
      to: CopyDestinations;
      properties?: string[];
      timing?: boolean;
      expressions?: boolean;
    }
  | {
      op: "copyEffects";
      from: CopyLayerTarget;
      to: CopyDestinations;
      effects?: (number | string)[];
      keys?: boolean;
      replace?: boolean;
    }
  // Cross-comp or single-comp palette swap (exact 8-bit hex matches, bounded to 5000 writes).
  | {
      op: "recolor";
      map: Record<string, string>;
      comps?: number[];
      skipComps?: number[];
      layers?: CopyLayerTarget[];
    }
  // Font swap that keeps ink width (default) or size, visual centre, and optional letter-group spacing.
  | {
      op: "fitFont";
      layers: LayerTarget[];
      font: string;
      keep?: FitFontKeepMode;
      respace?: boolean;
      frame?: number;
    }
  // Stage 17 item 13: align/distribute world boxes (D26); frame defaults to 0.
  | {
      op: "align";
      layers: LayerTarget[];
      to: AlignTarget;
      x?: AlignX;
      y?: AlignY;
      frame?: number;
    }
  | { op: "distribute"; layers: LayerTarget[]; axis: LayoutAxis; by?: DistributeBy; frame?: number }
  // Stage 17 item 2: masks on any AV layer.
  | { op: "addMask"; layer: LayerTarget; ref?: string; mask: MaskSpec }
  | { op: "setMask"; layer: LayerTarget; mask: MaskTarget; patch: MaskPatch }
  | {
      op: "setMaskKeys";
      layer: LayerTarget;
      mask: MaskTarget;
      property: MaskKeyProperty;
      keys: PlanMaskKey[];
    }
  | { op: "removeMask"; layer: LayerTarget; mask: MaskTarget }
  // Stage 17 item 5 (D28): text animators, Source Text keys, per-range styles.
  | {
      op: "addTextAnimator";
      layer: LayerTarget;
      ref?: string;
      name?: string;
      properties: PlanTextAnimatorProperties;
      selector?: PlanTextSelectorPatch | PlanTextExpressionSelector;
    }
  | { op: "removeTextAnimator"; layer: LayerTarget; animator: PlanAnimatorTarget }
  | {
      op: "setTextAnimatorSelector";
      layer: LayerTarget;
      animator: PlanAnimatorTarget;
      selector?: number;
      patch: PlanTextSelectorPatch;
    }
  | { op: "setTextKeys"; layer: LayerTarget; keys: PlanTextKey[] }
  | {
      op: "setTextRangeStyle";
      layer: LayerTarget;
      start: number;
      length: number;
      style: PlanTextStylePatch;
    };
// frame: integer comp frame; comment "", duration 0 frames and label 0 by default.
export interface PlanMarker {
  frame: number;
  comment?: string;
  duration?: number;
  label?: number;
}
export type PlanTarget =
  { compId: number; expectRevision: string } | { project: true; expectRevision: string };
export interface EditPlan {
  schemaVersion: 1;
  // A comp target edits layers in that comp; a project target only creates comps.
  target: PlanTarget;
  intent: string;
  assumptions: string[];
  operations: PlanOperation[];
}

// Direct core callers receive the same data-only restrictions as JSON callers.
// Never invoke accessors/toJSON, accept sparse arrays, or serialize a custom prototype.
export function isPlainJson(value: unknown, depth = 0): boolean {
  if (depth > LIMITS.jsonDepth) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null)
    return false;
  const keys = Reflect.ownKeys(value);
  if (array && keys.length !== value.length + 1) return false;
  for (const key of keys) {
    if (array && key === "length") continue;
    if (typeof key !== "string" || ["__proto__", "constructor", "prototype"].includes(key))
      return false;
    if (array && !/^(0|[1-9][0-9]*)$/.test(key)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (
      !("value" in descriptor) ||
      !descriptor.enumerable ||
      !isPlainJson(descriptor.value, depth + 1)
    )
      return false;
  }
  return true;
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function own(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}
function exact(value: Record<string, unknown>, fields: string[], optional: string[] = []): boolean {
  return (
    fields.every((key) => own(value, key)) &&
    Object.keys(value).every((key) => fields.includes(key) || optional.includes(key))
  );
}
function text(value: unknown, max: number): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.length <= max && !value.includes("\0")
  );
}
function issue(code: AgentError["code"], message: string, operationIndex?: number): AgentError {
  return {
    code,
    message,
    retryable: false,
    partialChanges: false,
    hint: "Inspect the target and correct the plan before applying.",
    ...(operationIndex === undefined ? {} : { operationIndex })
  };
}
function number(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}
function integer(value: unknown, min: number): value is number {
  return number(value, min, Number.MAX_SAFE_INTEGER) && Number.isInteger(value);
}
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
// D28: shared plan-level style patch validation (createText.style requires the
// core font/size/fill; setTextStyle/setTextRangeStyle take any nonempty patch).
function planStyleProblem(style: unknown, requireCore: boolean): string | undefined {
  if (!record(style)) return "style must be an object";
  const allowed = [
    "font",
    "size",
    "fill",
    "tracking",
    "justify",
    "leading",
    "allCaps",
    "smallCaps",
    "baselineShift",
    "applyStroke",
    "strokeColor",
    "strokeWidth",
    "strokeOverFill"
  ];
  const keys = Object.keys(style);
  if (keys.length === 0) return "The style patch must not be empty.";
  const unknown = keys.filter((key) => !allowed.includes(key));
  if (unknown.length > 0) return "Unknown style field " + unknown.join(", ") + ".";
  if (requireCore && !(own(style, "font") && own(style, "size") && own(style, "fill")))
    return "createText style needs font, size and fill.";
  const bounds = BATCH_CONTRACT.textStyleBounds;
  if (own(style, "font") && !text(style.font, 256)) return "font is text of 1-256 chars.";
  if (own(style, "size") && !number(style.size, 1, 1296)) return "size is 1-1296.";
  if (own(style, "fill") && (typeof style.fill !== "string" || !HEX_COLOR.test(style.fill)))
    return "fill must be #RRGGBB.";
  if (
    own(style, "tracking") &&
    !number(style.tracking, BATCH_CONTRACT.textTracking.min, BATCH_CONTRACT.textTracking.max)
  )
    return (
      "tracking is " +
      BATCH_CONTRACT.textTracking.min +
      ".." +
      BATCH_CONTRACT.textTracking.max +
      "."
    );
  if (
    own(style, "justify") &&
    !(
      typeof style.justify === "string" &&
      (TEXT_JUSTIFICATIONS as readonly string[]).includes(style.justify)
    )
  )
    return "justify is left, center or right.";
  if (own(style, "leading") && !number(style.leading, 0, bounds.leadingMax))
    return "leading is 0-" + bounds.leadingMax + " (0 is auto).";
  if (own(style, "allCaps") && typeof style.allCaps !== "boolean") return "allCaps is boolean.";
  if (own(style, "smallCaps") && typeof style.smallCaps !== "boolean")
    return "smallCaps is boolean.";
  if (
    own(style, "baselineShift") &&
    !number(style.baselineShift, -bounds.baselineShiftBound, bounds.baselineShiftBound)
  )
    return "baselineShift is within +/-" + bounds.baselineShiftBound + ".";
  if (own(style, "applyStroke") && typeof style.applyStroke !== "boolean")
    return "applyStroke is boolean.";
  if (
    own(style, "strokeColor") &&
    (typeof style.strokeColor !== "string" || !HEX_COLOR.test(style.strokeColor))
  )
    return "strokeColor must be #RRGGBB.";
  if (own(style, "strokeWidth") && !number(style.strokeWidth, 0, bounds.strokeWidthMax))
    return "strokeWidth is 0-" + bounds.strokeWidthMax + ".";
  if (own(style, "strokeOverFill") && typeof style.strokeOverFill !== "boolean")
    return "strokeOverFill is boolean.";
  return undefined;
}
// D28: animator property patch validation at plan level (#RRGGBB fillColor).
function planAnimatorPropertiesProblem(properties: unknown): string | undefined {
  const A = BATCH_CONTRACT.textAnimators;
  if (!record(properties)) return "properties must be an object";
  const keys = Object.keys(properties);
  if (keys.length === 0) return "The animator properties patch must not be empty.";
  const unknown = keys.filter((key) => !own(A.props, key));
  if (unknown.length > 0) return "Unknown animator property " + unknown.join(", ") + ".";
  if (own(properties, "opacity") && !number(properties.opacity, 0, A.opacityMax))
    return "opacity is 0-" + A.opacityMax + ".";
  if (
    own(properties, "position") &&
    !(
      Array.isArray(properties.position) &&
      properties.position.length === 2 &&
      properties.position.every((v) => number(v, -A.positionBound, A.positionBound))
    )
  )
    return "position is [x, y] within +/-" + A.positionBound + ".";
  if (
    own(properties, "scale") &&
    !(
      Array.isArray(properties.scale) &&
      properties.scale.length === 2 &&
      properties.scale.every((v) => number(v, -A.scaleMax, A.scaleMax))
    )
  )
    return "scale is [x, y] percent within +/-" + A.scaleMax + ".";
  if (
    own(properties, "rotation") &&
    !number(properties.rotation, -A.rotationBound, A.rotationBound)
  )
    return "rotation is within +/-" + A.rotationBound + " degrees.";
  if (
    own(properties, "blur") &&
    !(
      Array.isArray(properties.blur) &&
      properties.blur.length === 2 &&
      properties.blur.every((v) => number(v, 0, A.blurMax))
    )
  )
    return "blur is [x, y] within 0-" + A.blurMax + ".";
  if (
    own(properties, "fillColor") &&
    (typeof properties.fillColor !== "string" || !HEX_COLOR.test(properties.fillColor))
  )
    return "fillColor must be #RRGGBB.";
  if (
    own(properties, "tracking") &&
    !number(properties.tracking, -A.trackingBound, A.trackingBound)
  )
    return "tracking is within +/-" + A.trackingBound + ".";
  return undefined;
}
// D28: selector spec/patch validation; a start/end/offset value is a static
// percent or a replacement key list.
function planSelectorProblem(selector: unknown, requireNonEmpty: boolean): string | undefined {
  const A = BATCH_CONTRACT.textAnimators;
  if (!record(selector)) return "selector/patch must be an object";
  const keys = Object.keys(selector);
  if (keys.length === 0 && requireNonEmpty) return "The selector patch must not be empty.";
  const unknown = keys.filter(
    (key) => !["basedOn", "shape", "start", "end", "offset"].includes(key)
  );
  if (unknown.length > 0) return "Unknown selector field " + unknown.join(", ") + ".";
  if (
    own(selector, "basedOn") &&
    !(typeof selector.basedOn === "string" && own(A.basedOnByName, selector.basedOn))
  )
    return "basedOn is " + Object.keys(A.basedOnByName).join(" | ") + ".";
  if (
    own(selector, "shape") &&
    !(typeof selector.shape === "string" && own(A.shapesByName, selector.shape))
  )
    return "shape is " + Object.keys(A.shapesByName).join(" | ") + ".";
  const valueProblem = (v: unknown): string | undefined => {
    if (number(v, -A.percentBound, A.percentBound)) return undefined;
    if (
      Array.isArray(v) &&
      v.length >= 1 &&
      v.length <= PLAN_LIMITS.keys &&
      v.every(
        (key, i) =>
          record(key) &&
          exact(key, ["frame", "value"], ["ease"]) &&
          integer(key.frame, 0) &&
          number(key.value, -A.percentBound, A.percentBound) &&
          (!own(key, "ease") ||
            (typeof key.ease === "string" &&
              (NAMED_EASE_CLASSES as readonly string[]).includes(key.ease))) &&
          (i === 0 || key.frame > v[i - 1].frame)
      )
    )
      return undefined;
    return (
      "a percent within +/-" +
      A.percentBound +
      " or 1-" +
      PLAN_LIMITS.keys +
      " ascending {frame, value, ease?} keys"
    );
  };
  for (const field of ["start", "end", "offset"] as const) {
    if (own(selector, field)) {
      const problem = valueProblem(selector[field]);
      if (problem) return field + " must be " + problem + ".";
    }
  }
  return undefined;
}
function planExpressionSelectorProblem(selector: Record<string, unknown>): string | undefined {
  const A = BATCH_CONTRACT.textAnimators;
  if (!exact(selector, ["expression"], ["basedOn"]))
    return "A selector with expression takes only basedOn next to it, not shape, start, end or offset.";
  if (
    typeof selector.expression !== "string" ||
    selector.expression.length === 0 ||
    selector.expression.length > EXPRESSION_CONTRACT.maxLength
  )
    return "selector expression is text of 1-" + EXPRESSION_CONTRACT.maxLength + " characters.";
  if (
    own(selector, "basedOn") &&
    !(typeof selector.basedOn === "string" && own(A.basedOnByName, selector.basedOn))
  )
    return "basedOn is " + Object.keys(A.basedOnByName).join(" | ") + ".";
  return undefined;
}
export function colorRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255
  ];
}
// D28: plan style patch (#RRGGBB colors) -> batch style patch (Rgb).
function planStyleToBatch(style: PlanTextStylePatch): TextStylePatch {
  return {
    ...(style.font === undefined ? {} : { font: style.font }),
    ...(style.size === undefined ? {} : { size: style.size }),
    ...(style.fill === undefined ? {} : { fill: colorRgb(style.fill) }),
    ...(style.tracking === undefined ? {} : { tracking: style.tracking }),
    ...(style.justify === undefined ? {} : { justify: style.justify }),
    ...(style.leading === undefined ? {} : { leading: style.leading }),
    ...(style.allCaps === undefined ? {} : { allCaps: style.allCaps }),
    ...(style.smallCaps === undefined ? {} : { smallCaps: style.smallCaps }),
    ...(style.baselineShift === undefined ? {} : { baselineShift: style.baselineShift }),
    ...(style.applyStroke === undefined ? {} : { applyStroke: style.applyStroke }),
    ...(style.strokeColor === undefined ? {} : { strokeColor: colorRgb(style.strokeColor) }),
    ...(style.strokeWidth === undefined ? {} : { strokeWidth: style.strokeWidth }),
    ...(style.strokeOverFill === undefined ? {} : { strokeOverFill: style.strokeOverFill })
  };
}
// D28: plan selector patch -> batch selector patch (keys get a default ease).
function planSelectorToBatch(selector: PlanTextSelectorPatch): TextSelectorPatch {
  const value = (v: PlanTextSelectorValue): TextSelectorValue =>
    Array.isArray(v)
      ? v.map((key) => ({
          frame: key.frame,
          value: key.value,
          ease: key.ease ?? "linear"
        }))
      : v;
  return {
    ...(selector.basedOn === undefined ? {} : { basedOn: selector.basedOn }),
    ...(selector.shape === undefined ? {} : { shape: selector.shape }),
    ...(selector.start === undefined ? {} : { start: value(selector.start) }),
    ...(selector.end === undefined ? {} : { end: value(selector.end) }),
    ...(selector.offset === undefined ? {} : { offset: value(selector.offset) })
  };
}
// The plan ease as a batch ease (D27: shared by setKeyframes keys and setKeyEase).
// An omitted ease compiles to hold on hold-only options; planProblem refuses
// the omission everywhere else, so the throw here is unreachable.
export function temporalEase(key: OptionalPlanEase, path: PropertyPath): BatchEase {
  if (key.ease === undefined) {
    const spec = propertySpec(path);
    if (spec !== undefined && "hold" in spec && spec.hold === true)
      return { interpolation: "hold" };
    throw new Error("ease omitted on a property that is not hold-only");
  }
  if (key.ease === "custom")
    return {
      interpolation: "bezier",
      inInterpolation: "bezier",
      outInterpolation: "bezier",
      incoming: key.incoming.map((ease) => ({ ...ease })),
      outgoing: key.outgoing.map((ease) => ({ ...ease }))
    };
  if (key.ease === "linear" || key.ease === "hold") return { interpolation: key.ease };
  // Zero endpoint speed with 1/3 influence is AE's easy ease. Non-eased
  // sides stay truly LINEAR; temporal ease is set before interpolation types.
  const influence = 100 / 3;
  const dimensions = propertySpec(path)!.temporalDimensions; // native ABI, not value dimensions
  return {
    interpolation: "bezier",
    inInterpolation: key.ease === "easeOut" ? "linear" : "bezier",
    outInterpolation: key.ease === "easeIn" ? "linear" : "bezier",
    incoming: Array.from({ length: dimensions }, () => ({ speed: 0, influence })),
    outgoing: Array.from({ length: dimensions }, () => ({ speed: 0, influence }))
  };
}
// A "#RRGGBB" plan value compiles to the batch's [r, g, b] 0-1 (lightColor
// option); planProblem refuses strings on every other property.
function planValue(value: PropertyValue | string): PropertyValue {
  return typeof value === "string" ? colorRgb(value) : value;
}
export function temporalKey(key: PlanKey, path: PropertyPath): BatchKey {
  return {
    frame: key.frame,
    value: planValue(key.value),
    ...temporalEase(key, path),
    ...(key.spatial === undefined
      ? {}
      : {
          spatial: key.spatial,
          ...(key.inTangent === undefined
            ? {}
            : { inTangent: [...key.inTangent] as typeof key.inTangent }),
          ...(key.outTangent === undefined
            ? {}
            : { outTangent: [...key.outTangent] as typeof key.outTangent })
        })
  };
}
// Object key order is the write order (a dropdown can enable later parameters).
function effectParams(params: PlanEffectParams) {
  return Object.entries(params).map(([param, value]) => ({ param, value }));
}
// Catalog defaults of every writable APC Colorama parameter except the
// Output Cycle (native-verified AE 26.5, 2026-11-24: with these, a black to
// white Ramp renders a generated cycle stop for stop).
const COLORAMA_DEFAULTS: PlanEffectParams = {
  "APC Colorama-0002": 1,
  "APC Colorama-0004": null,
  "APC Colorama-0006": 1,
  "APC Colorama-0040": 1,
  "APC Colorama-0008": 0,
  "APC Colorama-0010": 1,
  "APC Colorama-0038": 1,
  "APC Colorama-0014": true,
  "APC Colorama-0016": 1,
  "APC Colorama-0018": true,
  "APC Colorama-0034": false,
  "APC Colorama-0020": "#FF0000",
  "APC Colorama-0022": 0.5,
  "APC Colorama-0024": 0,
  "APC Colorama-0026": 1,
  "APC Colorama-0028": null,
  "APC Colorama-0030": 1,
  "APC Colorama-0032": true,
  "APC Colorama-0036": 0
};
// Why a requested dash set is unusable, or undefined when it is fine. A set is
// replaced wholesale, so every bound is checked before the host removes anything.
function strokeDashesProblem(value: unknown): string | undefined {
  const dashes = BATCH_CONTRACT.strokeDashes;
  const pairs = dashes.pairs.length;
  if (value === null) return undefined;
  if (!record(value) || !exact(value, ["pattern"], ["offset"]))
    return "setStroke dashes is null (no dashes) or {pattern, offset?}.";
  if (!Array.isArray(value.pattern) || value.pattern.length < 1 || value.pattern.length > pairs)
    return "setStroke dashes.pattern needs 1-" + pairs + " {dash, gap} pairs.";
  for (const pair of value.pattern) {
    if (!record(pair) || !exact(pair, ["dash", "gap"]))
      return "Each dashes.pattern pair is {dash, gap}, each a number or 1-60 {frame, value, ease} keys.";
    if (!dashSlotProblem(pair.dash, 0, BATCH_CONTRACT.strokeWidth))
      return (
        "setStroke dash and gap must be numbers 0-" +
        BATCH_CONTRACT.strokeWidth +
        " pixels or 1-" +
        PLAN_LIMITS.keys +
        " named-ease keys within that range."
      );
    if (!dashSlotProblem(pair.gap, 0, BATCH_CONTRACT.strokeWidth))
      return (
        "setStroke dash and gap must be numbers 0-" +
        BATCH_CONTRACT.strokeWidth +
        " pixels or 1-" +
        PLAN_LIMITS.keys +
        " named-ease keys within that range."
      );
  }
  if (
    own(value, "offset") &&
    !dashSlotProblem(value.offset, -dashes.offsetBound, dashes.offsetBound)
  )
    return (
      "setStroke dashes.offset must be a number -" +
      dashes.offsetBound +
      " to " +
      dashes.offsetBound +
      " or 1-" +
      PLAN_LIMITS.keys +
      " named-ease keys within that range."
    );
  return undefined;
}
// One dash, gap or offset slot: a static value or 1-60 named-ease keys with
// strictly increasing frames, the setTrimPaths key format and budget (D20).
function dashSlotProblem(value: unknown, min: number, max: number): boolean {
  if (typeof value === "number") return value >= min && value <= max && Number.isFinite(value);
  if (!Array.isArray(value) || value.length < 1 || value.length > PLAN_LIMITS.keys) return false;
  return value.every(
    (key: unknown, index: number) =>
      record(key) &&
      exact(key, ["frame", "value", "ease"]) &&
      typeof key.frame === "number" &&
      Number.isSafeInteger(key.frame) &&
      key.frame >= 0 &&
      typeof key.value === "number" &&
      Number.isFinite(key.value) &&
      key.value >= min &&
      key.value <= max &&
      typeof key.ease === "string" &&
      (NAMED_EASE_CLASSES as readonly string[]).includes(key.ease) &&
      (index === 0 || key.frame > (value[index - 1] as { frame: number }).frame)
  );
}
// A dash set is copied field by field so no unvalidated key reaches the host.
function dashSlot(slot: number | PlanTrimKey[]): number | PlanTrimKey[] {
  return typeof slot === "number"
    ? slot
    : slot.map((key) => ({ frame: key.frame, value: key.value, ease: key.ease }));
}
function dashSet(dashes: StrokeDashes | null): StrokeDashes | null {
  if (dashes === null) return null;
  return {
    pattern: dashes.pattern.map((pair) => ({ dash: dashSlot(pair.dash), gap: dashSlot(pair.gap) })),
    ...(dashes.offset === undefined ? {} : { offset: dashSlot(dashes.offset) })
  };
}
// Drops the plan's optional-value form: pairs become two-element tuples and
// named-ease keys become the batch key shape.
function shapeModifierParams(params: PlanShapeModifierParams): ShapeModifierParams {
  const out: ShapeModifierParams = {};
  for (const [param, value] of Object.entries(params))
    out[param] = Array.isArray(value)
      ? typeof value[0] === "number"
        ? [(value as number[])[0]!, (value as number[])[1]!]
        : (value as PlanTrimKey[]).map((key) => ({
            frame: key.frame,
            value: key.value,
            ease: key.ease
          }))
      : value;
  return out;
}
// Pure normalization shared by structural validation and the deterministic compiler.
// Call only after planProblem succeeds; no native data or side effects here.
export function planOperations(
  plan: EditPlan,
  ownerActions: readonly OwnerAction[] = OWNER_ACTIONS
): BatchOperation[] {
  return plan.operations.map((op): BatchOperation => {
    if (op.op === "stagger" || op.op === "sequenceLayers" || op.op === "applyTemplate")
      throw new Error("Expand macro and template operations before compiling.");
    if (op.op === "ownerAction") {
      const action = findOwnerAction(op.action, ownerActions);
      return {
        op: op.op,
        action: op.action,
        targets: op.targets,
        ref: op.ref ?? null,
        name: op.name ?? null,
        params: action
          ? normalizeOwnerActionParams(action, op.params ?? {})
          : { ...(op.params ?? {}) }
      };
    }
    if (op.op === "addEffect" && op.outputCycle !== undefined)
      return {
        op: "applyPreset",
        layer: op.layer,
        file: generatedPresetFile(op.outputCycle),
        keep: [op.effect],
        expressions: false,
        effectRef: op.effectRef ?? null,
        name: op.name ?? null,
        // The template's other Colorama settings (phase source, Add Phase
        // layer, palette, matching, masking) are reset to the catalog defaults
        // first, so the effect behaves like a fresh Colorama with the
        // requested cycle; requested params are written after them.
        params: effectParams({ ...COLORAMA_DEFAULTS, ...(op.params ?? {}) })
      };
    if (op.op === "addEffect")
      return {
        op: op.op,
        layer: op.layer,
        effect: op.effect,
        effectRef: op.effectRef ?? null,
        name: op.name ?? null,
        params: effectParams(op.params ?? {})
      };
    if (op.op === "applyPreset")
      return {
        op: op.op,
        layer: op.layer,
        file: op.file,
        keep: null,
        expressions: false,
        effectRef: null,
        name: null,
        params: []
      };
    if (op.op === "setExpression" && op.vector !== undefined)
      return {
        op: "setShapeExpression",
        layer: op.layer,
        vector: op.vector,
        property: op.property,
        expression: op.expression
      };
    if (op.op === "setExpression" && op.mask !== undefined)
      return {
        op: "setMaskExpression",
        layer: op.layer,
        mask: op.mask,
        property: op.property as MaskKeyProperty,
        expression: op.expression
      };
    if (op.op === "setExpression")
      return {
        op: op.op,
        layer: op.layer,
        effect: op.effect ?? null,
        property:
          op.effect === undefined
            ? KEY_PROPERTY_ALIASES[op.property as KeyPropertyAlias]
            : op.property,
        expression: op.expression
      };
    if (op.op === "setEffectParams")
      return { op: op.op, layer: op.layer, effect: op.effect, params: effectParams(op.params) };
    if (
      op.op === "setEffectKeys" ||
      op.op === "removeEffect" ||
      op.op === "setEffectEnabled" ||
      op.op === "setEffectOrder"
    )
      return { ...op } as BatchOperation;
    if (op.op === "createText")
      return {
        op: "createText",
        ref: op.ref,
        name: op.name ?? op.ref,
        text: op.text,
        style: planStyleToBatch(op.style) as BatchTextStyle,
        position: op.position,
        box: op.box === undefined ? null : { width: op.box.width, height: op.box.height }
      };
    if (op.op === "createShape" || op.op === "createSolid")
      return { ...op, name: op.name ?? op.ref, fill: colorRgb(op.fill) };
    if (op.op === "createNull" || op.op === "createAdjustment" || op.op === "duplicate")
      return { ...op, name: op.name ?? op.ref };
    if (op.op === "createCamera")
      return {
        op: "createCamera",
        ref: op.ref,
        name: op.name ?? op.ref,
        position: op.position ?? null,
        pointOfInterest: op.pointOfInterest ?? null,
        zoom: op.zoom ?? null,
        oneNode: op.oneNode ?? null
      };
    if (op.op === "createLight")
      return {
        op: "createLight",
        ref: op.ref,
        name: op.name ?? op.ref,
        type: op.type,
        position: op.position ?? null,
        pointOfInterest: op.pointOfInterest ?? null,
        intensity: op.intensity ?? null,
        color: op.color === undefined ? null : colorRgb(op.color)
      };
    if (op.op === "precompose")
      return {
        op: "precompose",
        layers: op.layers,
        ref: op.ref,
        name: op.name ?? op.ref,
        moveAttributes: op.moveAttributes ?? true
      };
    if (op.op === "setTimeRemap")
      return {
        op: "setTimeRemap",
        layer: op.layer,
        enabled: op.enabled,
        keys:
          op.keys === undefined
            ? null
            : op.keys.map((key) => ({
                frame: key.frame,
                sourceFrame: key.sourceFrame,
                interpolation: key.ease ?? "linear"
              }))
      };
    if (op.op === "freezeFrame" || op.op === "setTimeStretch") return { ...op };
    // Stage 17 item 15 (D35): ref is optional; the batch carries null without it.
    if (op.op === "convertToShapes")
      return { op: "convertToShapes", layer: op.layer, ref: op.ref ?? null };
    if (op.op === "addMarkers")
      return {
        op: op.op,
        target: op.target,
        markers: op.markers.map((marker) => ({
          frame: marker.frame,
          comment: marker.comment ?? "",
          duration: marker.duration ?? 0,
          label: marker.label ?? 0
        })),
        replaceOwned: op.replaceOwned ?? false
      };
    if (op.op === "removeOwnedMarkers") return { op: op.op, target: op.target };
    if (op.op === "setTrackMatte")
      return op.matte === null
        ? { op: op.op, layer: op.layer, matte: null, type: null }
        : { op: op.op, layer: op.layer, matte: op.matte, type: op.type };
    if (op.op === "createImage")
      return {
        op: op.op,
        ref: op.ref,
        name: op.name ?? op.ref,
        file: op.file,
        position: op.position ?? null,
        fit: op.size ?? [0, 0],
        like: op.like ?? null
      };
    if (op.op === "placeComp")
      return {
        op: op.op,
        ref: op.ref,
        comp: op.comp,
        name: op.name ?? null,
        position: op.position ?? null,
        startFrame: op.startFrame ?? 0,
        above: op.above ?? null
      };
    if (op.op === "createComp")
      return {
        ...op,
        name: op.name ?? op.ref,
        pixelAspect: op.pixelAspect ?? 1,
        background: colorRgb(op.background ?? "#000000")
      };
    if (op.op === "createFolder")
      return {
        op: "createFolder",
        ref: op.ref,
        name: op.name,
        parent: op.parent ?? { root: true }
      };
    if (op.op === "moveItems" || op.op === "renameItem") return { ...op };
    if (op.op === "importFile")
      return {
        op: "importFile",
        ref: op.ref,
        file: op.file,
        as: op.as ?? "footage",
        sequence: op.sequence ?? false,
        frameRate: op.frameRate ?? null,
        folder: op.folder ?? null
      };
    if (op.op === "placeItem")
      return {
        op: "placeItem",
        ref: op.ref,
        item: op.item,
        comp: op.comp ?? null,
        name: op.name ?? null,
        position: op.position ?? null,
        startFrame: op.startFrame ?? 0,
        above: op.above ?? null
      };
    if (op.op === "copyLayers") return { op: "copyLayers", layers: op.layers, comp: op.comp };
    if (op.op === "duplicateComp")
      return {
        op: "duplicateComp",
        ref: op.ref,
        comp: op.comp,
        name: op.name ?? null,
        nested: op.nested ?? true
      };
    if (op.op === "replaceSource") return { op: "replaceSource", layer: op.layer, item: op.item };
    if (op.op === "replaceFootage")
      return {
        op: "replaceFootage",
        item: op.item,
        file: op.file,
        sequence: op.sequence ?? false
      };
    if (op.op === "setCompSettings") {
      const patch = op.patch;
      return {
        op: "setCompSettings",
        patch: {
          ...(patch.size === undefined ? {} : { size: [...patch.size] }),
          ...(patch.pixelAspect === undefined ? {} : { pixelAspect: patch.pixelAspect }),
          ...(patch.frameRate === undefined ? {} : { frameRate: patch.frameRate }),
          ...(patch.durationFrames === undefined ? {} : { durationFrames: patch.durationFrames }),
          ...(patch.background === undefined ? {} : { background: colorRgb(patch.background) }),
          ...(patch.workArea === undefined
            ? {}
            : {
                workArea: {
                  startFrame: patch.workArea.startFrame,
                  endFrame: patch.workArea.endFrame
                }
              }),
          ...(patch.motionBlur === undefined ? {} : { motionBlur: patch.motionBlur }),
          ...(patch.shutterAngle === undefined ? {} : { shutterAngle: patch.shutterAngle }),
          ...(patch.shutterPhase === undefined ? {} : { shutterPhase: patch.shutterPhase })
        }
      };
    }
    if (op.op === "setTextStyle")
      return { op: "setTextStyle", layer: op.layer, style: planStyleToBatch(op.style) };
    if (op.op === "setTextRangeStyle")
      return {
        op: "setTextRangeStyle",
        layer: op.layer,
        // The plan start is a 0-based character offset; the batch carries it
        // 1-based and the host converts to native characterRange(start0, end).
        start: op.start + 1,
        length: op.length,
        style: planStyleToBatch(op.style)
      };
    if (op.op === "addTextAnimator")
      return {
        op: "addTextAnimator",
        layer: op.layer,
        ref: op.ref ?? null,
        name: op.name ?? null,
        properties: {
          ...(op.properties.opacity === undefined ? {} : { opacity: op.properties.opacity }),
          ...(op.properties.position === undefined
            ? {}
            : { position: [...op.properties.position] }),
          ...(op.properties.scale === undefined ? {} : { scale: [...op.properties.scale] }),
          ...(op.properties.rotation === undefined ? {} : { rotation: op.properties.rotation }),
          ...(op.properties.blur === undefined ? {} : { blur: [...op.properties.blur] }),
          ...(op.properties.fillColor === undefined
            ? {}
            : { fillColor: colorRgb(op.properties.fillColor) }),
          ...(op.properties.tracking === undefined ? {} : { tracking: op.properties.tracking })
        },
        selector:
          op.selector === undefined
            ? null
            : "expression" in op.selector
              ? {
                  expression: op.selector.expression,
                  basedOn: op.selector.basedOn ?? "characters"
                }
              : planSelectorToBatch(op.selector)
      };
    if (op.op === "removeTextAnimator")
      return { op: "removeTextAnimator", layer: op.layer, animator: op.animator };
    if (op.op === "setTextAnimatorSelector")
      return {
        op: "setTextAnimatorSelector",
        layer: op.layer,
        animator: op.animator,
        selector: op.selector ?? 1,
        patch: planSelectorToBatch(op.patch)
      };
    if (op.op === "setTextKeys")
      return {
        op: "setTextKeys",
        layer: op.layer,
        keys: op.keys.map((key) => ({ frame: key.frame, text: key.text }))
      };
    if (op.op === "addShapeModifier")
      return {
        op: "addShapeModifier",
        layer: op.layer,
        group: op.group ?? [],
        type: op.type,
        params: shapeModifierParams(op.params ?? {})
      };
    if (op.op === "setShapeModifier")
      return {
        op: "setShapeModifier",
        layer: op.layer,
        vector: op.modifier,
        type: op.type,
        params: shapeModifierParams(op.params)
      };
    if (op.op === "removeShapeModifier")
      return { op: "removeShapeModifier", layer: op.layer, vector: op.modifier };
    if (op.op === "setRoundness") return { ...op };
    if (op.op === "setShapeGeometry")
      return { op: "setShapeGeometry", layer: op.layer, vector: op.vector, geometry: op.geometry };
    if (op.op === "setGradient") {
      const gradient = op.gradient as GradientPatch;
      return "vector" in op
        ? { op: "setGradient", layer: op.layer, vector: op.vector, gradient }
        : {
            op: op.kind === "fill" ? "addGradientFill" : "addGradientStroke",
            layer: op.layer,
            group: op.group,
            index: op.index,
            gradient
          };
    }
    if (op.op === "setTrimPaths") {
      const trim = op.trim as TrimPatch;
      return "vector" in op
        ? { op: "setTrimPaths", layer: op.layer, vector: op.vector, trim }
        : { op: "addTrimPaths", layer: op.layer, group: op.group, index: op.index, trim };
    }
    if (op.op === "setFill" || op.op === "setStroke") {
      const style = op.op === "setFill" ? op.fill : op.stroke;
      // An added item writes every supported field; opacity defaults to AE's 100.
      const converted = {
        ...(style.color === undefined ? {} : { color: colorRgb(style.color) }),
        ...(style.colorKeys === undefined
          ? {}
          : {
              colorKeys: style.colorKeys.map((key) => ({
                frame: key.frame,
                value: colorRgb(key.value),
                ease: key.ease
              }))
            }),
        ...(style.opacity !== undefined || "group" in op
          ? { opacity: style.opacity === undefined ? 100 : style.opacity }
          : {}),
        ...(op.op === "setStroke" && op.stroke.width !== undefined
          ? { width: op.stroke.width }
          : {}),
        ...(op.op === "setStroke" && op.stroke.lineCap !== undefined
          ? { lineCap: op.stroke.lineCap }
          : {}),
        ...(op.op === "setStroke" && op.stroke.lineJoin !== undefined
          ? { lineJoin: op.stroke.lineJoin }
          : {}),
        ...(op.op === "setStroke" && op.stroke.miterLimit !== undefined
          ? { miterLimit: op.stroke.miterLimit }
          : {}),
        ...(op.op === "setStroke" && op.stroke.dashes !== undefined
          ? { dashes: dashSet(op.stroke.dashes) }
          : {})
      };
      if ("vector" in op)
        return op.op === "setFill"
          ? { op: "setFill", layer: op.layer, vector: op.vector, fill: converted }
          : { op: "setStroke", layer: op.layer, vector: op.vector, stroke: converted };
      return op.op === "setFill"
        ? {
            op: "addFill",
            layer: op.layer,
            group: op.group,
            index: op.index,
            fill: converted as { color: Rgb; opacity: number }
          }
        : {
            op: "addStroke",
            layer: op.layer,
            group: op.group,
            index: op.index,
            stroke: converted as {
              color: Rgb;
              opacity: number;
              width: number;
              lineCap?: StrokeLineCap;
              lineJoin?: StrokeLineJoin;
              miterLimit?: number;
              dashes?: StrokeDashes | null;
            }
          };
    }
    if (op.op === "setParent")
      return { op: "setParent", layer: op.layer, parent: op.parent, keep: op.keep ?? "values" };
    if (op.op === "centerAnchor")
      return { op: "centerAnchor", layer: op.layer, frame: op.frame ?? 0 };
    if (op.op === "copyAnimation") {
      const rawProps = op.properties ?? ["ADBE Transform Group"];
      const properties = rawProps.map((prop) =>
        own(KEY_PROPERTY_ALIASES, prop)
          ? KEY_PROPERTY_ALIASES[prop as KeyPropertyAlias].join("/")
          : prop
      );
      return {
        op: "copyAnimation",
        from: op.from,
        to: op.to,
        properties,
        timing: op.timing ?? false,
        expressions: op.expressions ?? false
      };
    }
    if (op.op === "copyEffects")
      return {
        op: "copyEffects",
        from: op.from,
        to: op.to,
        effects: op.effects ?? null,
        keys: op.keys ?? true,
        replace: op.replace ?? false
      };
    if (op.op === "recolor")
      return {
        op: "recolor",
        map: Object.entries(op.map).map(([from, to]) => ({
          from: from.toUpperCase(),
          to: to.toUpperCase(),
          rgb: colorRgb(to)
        })),
        comps: op.comps ?? null,
        skipComps: op.skipComps ?? null,
        layers: op.layers ?? null
      };
    if (op.op === "fitFont")
      return {
        op: "fitFont",
        layers: op.layers,
        font: op.font,
        keep: op.keep ?? "width",
        respace: op.respace ?? false,
        frame: op.frame ?? 0
      };
    if (op.op === "align")
      return {
        op: "align",
        layers: op.layers,
        to: op.to,
        x: op.x ?? null,
        y: op.y ?? null,
        frame: op.frame ?? 0
      };
    if (op.op === "distribute")
      return {
        op: "distribute",
        layers: op.layers,
        axis: op.axis,
        by: op.by ?? "centers",
        frame: op.frame ?? 0
      };
    if (op.op === "addMask")
      return {
        op: "addMask",
        layer: op.layer,
        ref: op.ref ?? null,
        mask: {
          shape: op.mask.shape,
          mode: op.mask.mode ?? "add",
          inverted: op.mask.inverted ?? false,
          feather: op.mask.feather ?? [0, 0],
          expansion: op.mask.expansion ?? 0,
          opacity: op.mask.opacity ?? 100,
          ...(op.mask.name === undefined ? {} : { name: op.mask.name })
        }
      };
    if (op.op === "setMask" || op.op === "removeMask") return { ...op } as BatchOperation;
    if (op.op === "setMaskKeys")
      return {
        op: "setMaskKeys",
        layer: op.layer,
        mask: op.mask,
        property: op.property,
        keys: op.keys.map((key) => ({
          frame: key.frame,
          value: key.value,
          ease: key.ease ?? "linear"
        }))
      };
    if (
      op.op === "delete" ||
      op.op === "setText" ||
      op.op === "rename" ||
      op.op === "setOrder" ||
      op.op === "setTiming" ||
      op.op === "offsetKeys" ||
      op.op === "scaleKeyTiming" ||
      op.op === "setBlendMode" ||
      op.op === "setLayerEnabled" ||
      op.op === "setGuideLayer" ||
      op.op === "setLayerSwitches"
    )
      return { ...op };
    if (op.op === "setLayerStyle") {
      const params: LayerStyleParams = {};
      if (op.enabled !== undefined) params.enabled = op.enabled;
      if ("color" in op && op.color !== undefined) params.color = colorRgb(op.color);
      if ("opacity" in op && op.opacity !== undefined) params.opacity = op.opacity;
      if ("size" in op && op.size !== undefined) params.size = op.size;
      if ("position" in op && op.position !== undefined) params.position = op.position;
      if ("angle" in op && op.angle !== undefined) params.angle = op.angle;
      if ("distance" in op && op.distance !== undefined) params.distance = op.distance;
      if ("choke" in op && op.choke !== undefined) params.choke = op.choke;
      if ("spread" in op && op.spread !== undefined) params.spread = op.spread;
      if ("noise" in op && op.noise !== undefined) params.noise = op.noise;
      if ("depth" in op && op.depth !== undefined) params.depth = op.depth;
      if ("softness" in op && op.softness !== undefined) params.softness = op.softness;
      if ("highlightOpacity" in op && op.highlightOpacity !== undefined)
        params.highlightOpacity = op.highlightOpacity;
      if ("shadowOpacity" in op && op.shadowOpacity !== undefined)
        params.shadowOpacity = op.shadowOpacity;
      if ("scale" in op && op.scale !== undefined) params.scale = op.scale;
      if ("reverse" in op && op.reverse !== undefined) params.reverse = op.reverse;
      return { op: "setLayerStyle", layer: op.layer, style: op.style, params };
    }
    // Stage 17 item 4 (D27): layer-level transform control ops pass through.
    if (op.op === "setSeparateDimensions" || op.op === "setAutoOrient") return { ...op };
    if (op.op === "setKeyEase") {
      const path = KEY_PROPERTY_ALIASES[op.property];
      return {
        op: "setKeyEase",
        layer: op.layer,
        path,
        frames: op.frames ?? null,
        ease: temporalEase(op, path)
      };
    }
    const path = KEY_PROPERTY_ALIASES[op.property];
    if (op.op === "setProperty")
      return { op: op.op, layer: op.layer, path, value: planValue(op.value) };
    if (op.op === "removeKeyframes") return { op: op.op, layer: op.layer, path, frames: op.frames };
    return {
      op: op.op,
      layer: op.layer,
      path,
      keys: op.keys.map((key) => temporalKey(key, path)),
      replace: op.replace ?? false
    };
  });
}
const REVISION_PATTERN = /^r1-[A-Za-z0-9_-]{1,240}$/;
function validRevision(value: unknown): value is string {
  return typeof value === "string" && REVISION_PATTERN.test(value);
}
// Names the first wrong header field so the AI fixes it in one retry.
function headerProblem(value: unknown): string {
  if (!record(value)) return "the plan must be an object";
  const keys = ["schemaVersion", "target", "intent", "assumptions", "operations"];
  const missing = keys.filter((key) => !(key in value));
  if (missing.length > 0) return "missing " + missing.join(", ") + " (assumptions may be [])";
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  if (extra.length > 0) return "unknown field " + extra.join(", ");
  if (value.schemaVersion !== 1)
    return typeof value.schemaVersion === "string"
      ? 'schemaVersion must be the number 1, not the text "' +
          value.schemaVersion.slice(0, 20) +
          '" (write "schemaVersion": 1 without quotes)'
      : "schemaVersion must be the number 1";
  if (
    !record(value.target) ||
    !(
      exact(value.target, ["compId", "expectRevision"]) ||
      (exact(value.target, ["project", "expectRevision"]) && value.target.project === true)
    )
  )
    return "target must be {compId, expectRevision} or {project: true, expectRevision}";
  if (!validRevision(value.target.expectRevision))
    return "target.expectRevision must be the revision string from ae_status, ae_list_comps or ae_list_items (project plans) or ae_inspect_comp (comp plans); never a number or a guess";
  if (!text(value.intent, PLAN_LIMITS.intentLength))
    return "intent must be text of 1-" + PLAN_LIMITS.intentLength + " characters";
  if (!Array.isArray(value.operations)) return "operations must be a list";
  return (
    "assumptions must be a list of at most " +
    PLAN_LIMITS.assumptions +
    " texts (" +
    PLAN_LIMITS.assumptionLength +
    " characters each)"
  );
}
// Names the exact fields a model got wrong, so it can fix them in one try.
function fieldProblemText(
  op: Record<string, unknown>,
  required: string[],
  optional: string[]
): string {
  const name = String(op.op);
  const missing = required.filter((key) => !own(op, key));
  const unknown = Object.keys(op).filter(
    (key) => !required.includes(key) && !optional.includes(key)
  );
  const parts: string[] = [];
  if (missing.length > 0) parts.push("missing " + missing.slice(0, 6).join(", "));
  if (unknown.length > 0)
    parts.push(
      "unknown " +
        unknown
          .slice(0, 6)
          .map((key) => key.slice(0, 40))
          .join(", ")
    );
  const allowed = [...required.filter((key) => key !== "op"), ...optional.map((key) => key + "?")];
  return (
    name +
    ": " +
    (parts.length > 0 ? parts.join("; ") : "invalid fields") +
    ". Fields: " +
    allowed.join(", ") +
    "."
  );
}
export function planProblem(
  value: unknown,
  ownerActions: readonly OwnerAction[] = OWNER_ACTIONS
): AgentError | undefined {
  if (!isPlainJson(value))
    return issue("VALIDATION_FAILED", "Plans must contain only dense, finite JSON data.");
  if (new TextEncoder().encode(JSON.stringify(value)).length > LIMITS.jsonBytes)
    return issue("LIMIT_EXCEEDED", "Plan exceeds the payload limit.");
  if (
    !record(value) ||
    !exact(value, ["schemaVersion", "target", "intent", "assumptions", "operations"]) ||
    value.schemaVersion !== 1 ||
    !record(value.target) ||
    !(
      exact(value.target, ["compId", "expectRevision"]) ||
      (exact(value.target, ["project", "expectRevision"]) && value.target.project === true)
    ) ||
    !validRevision(value.target.expectRevision) ||
    !text(value.intent, PLAN_LIMITS.intentLength) ||
    !Array.isArray(value.assumptions) ||
    value.assumptions.length > PLAN_LIMITS.assumptions ||
    !value.assumptions.every((item) => text(item, PLAN_LIMITS.assumptionLength)) ||
    !Array.isArray(value.operations)
  )
    return issue("VALIDATION_FAILED", "Invalid EditPlan header: " + headerProblem(value) + ".");
  for (const [index, op] of value.operations.entries()) {
    if (!record(op) || typeof op.op !== "string")
      return issue("VALIDATION_FAILED", "Invalid plan operation.", index);
    const creation =
      own(BATCH_CONTRACT.layerTypes, op.op) ||
      ["duplicate", "createComp", "precompose"].includes(op.op);
    const fields: Record<string, string[]> = {
      createText: ["ref", "text", "style", "position"],
      createShape: ["ref", "shape", "fill", "position"],
      createNull: ["ref", "position"],
      createSolid: ["ref", "size", "fill", "position"],
      createCamera: ["ref"],
      createLight: ["ref", "type"],
      createImage: own(op, "like") ? ["ref", "file", "like"] : ["ref", "file", "position"],
      createAdjustment: ["ref"],
      placeComp: ["ref", "comp"],
      setProperty: ["layer", "property", "value"],
      setKeyframes: ["layer", "property", "keys"],
      removeKeyframes: ["layer", "property", "frames"],
      // Stage 17 item 4 (D27); the ease is optional on hold-only options.
      setKeyEase: ["layer", "property"],
      setSeparateDimensions: ["layer", "separate"],
      setAutoOrient: ["layer", "mode"],
      setParent: ["layer", "parent"],
      centerAnchor: ["layer"],
      delete: ["layer"],
      setText: ["layer", "text"],
      setTextStyle: ["layer", "style"],
      rename: ["layer", "name"],
      setOrder: ["layer", "index"],
      setTiming: ["layer", "timing"],
      duplicate: ["layer", "ref"],
      createComp: ["ref", "size", "frameRate", "durationFrames"],
      createFolder: ["ref", "name"],
      moveItems: ["items", "to"],
      renameItem: ["item", "name"],
      setCompSettings: ["patch"],
      precompose: ["layers", "ref"],
      stagger: ["layers", "stepFrames", "order"],
      applyTemplate: ["template", "layers"],
      sequenceLayers: ["layers"],
      setTimeRemap: ["layer", "enabled"],
      freezeFrame: ["layer", "frame"],
      setTimeStretch: ["layer", "percent"],
      convertToShapes: ["layer"],
      offsetKeys: ["layer", "frames"],
      scaleKeyTiming: ["layer", "factor", "anchorFrame"],
      setFill: own(op, "group") ? ["layer", "group", "index", "fill"] : ["layer", "vector", "fill"],
      setStroke: own(op, "group")
        ? ["layer", "group", "index", "stroke"]
        : ["layer", "vector", "stroke"],
      setRoundness: ["layer", "vector", "roundness"],
      setShapeGeometry: ["layer", "vector", "geometry"],
      setGradient: own(op, "group")
        ? ["layer", "group", "index", "kind", "gradient"]
        : ["layer", "vector", "gradient"],
      setTrimPaths: own(op, "group")
        ? ["layer", "group", "index", "trim"]
        : ["layer", "vector", "trim"],
      addShapeModifier: ["layer", "type"],
      setShapeModifier: ["layer", "modifier", "type", "params"],
      removeShapeModifier: ["layer", "modifier"],
      addEffect: ["layer", "effect"],
      setEffectParams: ["layer", "effect", "params"],
      setEffectKeys: ["layer", "effect", "param", "keys"],
      removeEffect: ["layer", "effect"],
      setEffectEnabled: ["layer", "effect", "enabled"],
      setEffectOrder: ["layer", "effect", "index"],
      applyPreset: ["layer", "file"],
      setExpression: ["layer", "property", "expression"],
      setBlendMode: ["layer", "mode"],
      setLayerEnabled: ["layer", "enabled"],
      setGuideLayer: ["layer", "guide"],
      setLayerSwitches: ["layer", "switches"],
      setTrackMatte: op.matte === null ? ["layer", "matte"] : ["layer", "matte", "type"],
      setLayerStyle: ["layer", "style"],
      addMarkers: ["target", "markers"],
      removeOwnedMarkers: ["target"],
      ownerAction: ["action", "targets"],
      copyAnimation: ["from", "to"],
      copyEffects: ["from", "to"],
      recolor: ["map"],
      fitFont: ["layers", "font"],
      align: ["layers", "to"],
      distribute: ["layers", "axis"],
      addMask: ["layer", "mask"],
      setMask: ["layer", "mask", "patch"],
      setMaskKeys: ["layer", "mask", "property", "keys"],
      removeMask: ["layer", "mask"],
      addTextAnimator: ["layer", "properties"],
      removeTextAnimator: ["layer", "animator"],
      setTextAnimatorSelector: ["layer", "animator", "patch"],
      setTextKeys: ["layer", "keys"],
      setTextRangeStyle: ["layer", "start", "length", "style"],
      // Stage 17 item 12 (D34): import and assets.
      importFile: ["ref", "file"],
      placeItem: ["ref", "item"],
      copyLayers: ["layers", "comp"],
      duplicateComp: ["ref", "comp"],
      replaceSource: ["layer", "item"],
      replaceFootage: ["item", "file"]
    };
    if (
      own(fields, op.op) &&
      "project" in value.target &&
      !(BATCH_CONTRACT.projectOperations as readonly string[]).includes(op.op)
    )
      return issue(
        "VALIDATION_FAILED",
        op.op +
          " needs a comp-targeted plan: apply createComp in a project plan first, then target {compId, expectRevision} with the new comp's id and its revision from createdCompRevisions.",
        index
      );
    if (
      (op.op === "createImage" || op.op === "importFile" || op.op === "replaceFootage") &&
      pastedImagePath(op.file)
    )
      return issue(
        "INVALID_VALUE",
        "file is a picture pasted into the panel, which is deleted after a day. Ask the user to save it next to the project first, then use that path.",
        index
      );
    if (op.op === "createShape") {
      if (typeof op.shape !== "string" || !own(BATCH_CONTRACT.shapeFields, op.shape))
        return issue("UNSUPPORTED", "Unsupported shape geometry.", index);
      fields.createShape!.push(
        ...Object.keys(
          BATCH_CONTRACT.shapeFields[op.shape as keyof typeof BATCH_CONTRACT.shapeFields]
        )
      );
    }
    if (op.op === "setLayerStyle") {
      if (typeof op.style !== "string" || !own(BATCH_CONTRACT.layerStyles.writable, op.style))
        return issue(
          typeof op.style === "string" ? "UNSUPPORTED" : "INVALID_VALUE",
          "Unsupported layer style.",
          index
        );
    }
    const optional =
      op.op === "align"
        ? ["x", "y", "frame"]
        : op.op === "createText"
          ? ["name", "box"]
          : op.op === "addTextAnimator"
            ? ["ref", "name", "selector"]
            : op.op === "setTextAnimatorSelector"
              ? ["selector"]
              : op.op === "removeTextAnimator" ||
                  op.op === "setTextKeys" ||
                  op.op === "setTextRangeStyle"
                ? []
                : op.op === "distribute"
                  ? ["by", "frame"]
                  : op.op === "createComp"
                    ? ["name", "pixelAspect", "background"]
                    : op.op === "duplicateComp"
                      ? ["name", "nested"]
                      : op.op === "createImage"
                        ? own(op, "like")
                          ? ["name", "position", "size"]
                          : ["name", "size"]
                        : op.op === "createCamera"
                          ? ["name", "position", "pointOfInterest", "zoom", "oneNode"]
                          : op.op === "createLight"
                            ? ["name", "position", "pointOfInterest", "intensity", "color"]
                            : op.op === "placeComp"
                              ? ["name", "position", "startFrame", "above"]
                              : op.op === "createShape" && op.shape === "rect"
                                ? ["name", "roundness"]
                                : op.op === "createShape" && op.shape === "star"
                                  ? ["name", "outerRoundness", "innerRoundness", "rotation"]
                                  : op.op === "createShape" && op.shape === "path"
                                    ? ["name", "geometry", "contours", "fillRule"]
                                    : op.op === "addEffect"
                                      ? ["effectRef", "name", "params", "outputCycle"]
                                      : op.op === "addMarkers"
                                        ? ["replaceOwned"]
                                        : op.op === "ownerAction"
                                          ? ["ref", "name", "params"]
                                          : op.op === "setLayerStyle"
                                            ? [
                                                ...BATCH_CONTRACT.layerStyles.writable[
                                                  op.style as LayerStyleName
                                                ].fields,
                                                ...((
                                                  BATCH_CONTRACT.layerStyles
                                                    .refusedFields as Record<
                                                    string,
                                                    readonly string[]
                                                  >
                                                )[op.style as string] ?? [])
                                              ]
                                            : op.op === "setExpression"
                                              ? ["effect", "vector", "mask"]
                                              : op.op === "setParent"
                                                ? ["keep"]
                                                : op.op === "centerAnchor"
                                                  ? ["frame"]
                                                  : op.op === "copyAnimation"
                                                    ? ["properties", "timing", "expressions"]
                                                    : op.op === "copyEffects"
                                                      ? ["effects", "keys", "replace"]
                                                      : op.op === "recolor"
                                                        ? ["comps", "skipComps", "layers"]
                                                        : op.op === "fitFont"
                                                          ? ["keep", "respace", "frame"]
                                                          : op.op === "addMask"
                                                            ? ["ref"]
                                                            : op.op === "createFolder"
                                                              ? ["parent"]
                                                              : op.op === "setCompSettings"
                                                                ? []
                                                                : op.op === "addShapeModifier"
                                                                  ? ["params", "group"]
                                                                  : op.op === "setKeyframes"
                                                                    ? ["replace"]
                                                                    : op.op === "setKeyEase"
                                                                      ? [
                                                                          "frames",
                                                                          "ease",
                                                                          "incoming",
                                                                          "outgoing"
                                                                        ]
                                                                      : op.op === "precompose"
                                                                        ? ["name", "moveAttributes"]
                                                                        : op.op === "setTimeRemap"
                                                                          ? ["keys"]
                                                                          : op.op ===
                                                                              "sequenceLayers"
                                                                            ? [
                                                                                "overlapFrames",
                                                                                "startFrame"
                                                                              ]
                                                                            : op.op === "importFile"
                                                                              ? [
                                                                                  "as",
                                                                                  "sequence",
                                                                                  "frameRate",
                                                                                  "folder"
                                                                                ]
                                                                              : op.op ===
                                                                                  "placeItem"
                                                                                ? [
                                                                                    "comp",
                                                                                    "name",
                                                                                    "position",
                                                                                    "startFrame",
                                                                                    "above"
                                                                                  ]
                                                                                : op.op ===
                                                                                    "replaceFootage"
                                                                                  ? ["sequence"]
                                                                                  : op.op ===
                                                                                      "convertToShapes"
                                                                                    ? ["ref"]
                                                                                    : op.op ===
                                                                                          "rename" ||
                                                                                        op.op ===
                                                                                          "renameItem"
                                                                                      ? [
                                                                                          "expressions"
                                                                                        ]
                                                                                      : op.op ===
                                                                                          "applyTemplate"
                                                                                        ? [
                                                                                            "params",
                                                                                            "frame"
                                                                                          ]
                                                                                        : ["name"];
    const optionalFields =
      creation ||
      op.op === "addEffect" ||
      op.op === "setExpression" ||
      op.op === "addMarkers" ||
      op.op === "ownerAction" ||
      op.op === "setLayerStyle" ||
      op.op === "setParent" ||
      op.op === "centerAnchor" ||
      op.op === "copyAnimation" ||
      op.op === "copyEffects" ||
      op.op === "recolor" ||
      op.op === "fitFont" ||
      op.op === "align" ||
      op.op === "distribute" ||
      op.op === "addMask" ||
      op.op === "addTextAnimator" ||
      op.op === "setTextAnimatorSelector" ||
      op.op === "createText" ||
      op.op === "createFolder" ||
      op.op === "addShapeModifier" ||
      op.op === "setKeyframes" ||
      op.op === "setKeyEase" ||
      op.op === "setTimeRemap" ||
      op.op === "sequenceLayers" ||
      op.op === "importFile" ||
      op.op === "replaceFootage" ||
      op.op === "duplicateComp" ||
      op.op === "convertToShapes" ||
      op.op === "rename" ||
      op.op === "renameItem" ||
      op.op === "applyTemplate"
        ? optional
        : [];
    if (!own(fields, op.op) || !exact(op, ["op", ...fields[op.op]!], optionalFields))
      return issue(
        "VALIDATION_FAILED",
        op.op === "setTrackMatte"
          ? "setTrackMatte needs a matte layer and type, or matte null alone to remove it."
          : fieldProblemText(op, ["op", ...(fields[op.op] ?? [])], optionalFields),
        index
      );
    if (
      (op.op === "addEffect" || op.op === "setEffectParams") &&
      own(op, "params") &&
      (!record(op.params) ||
        Object.keys(op.params).length > PLAN_LIMITS.effectParams ||
        (op.op === "setEffectParams" && Object.keys(op.params).length === 0))
    )
      return issue("INVALID_VALUE", "Effect params must be an object of parameter values.", index);
    if (op.op === "addEffect" && typeof op.effect !== "string")
      return issue("INVALID_VALUE", "addEffect names one effect by matchName.", index);
    if (op.op === "addEffect" && own(op, "outputCycle")) {
      if (op.effect !== BATCH_CONTRACT.presets.coloramaEffect)
        return issue("INVALID_VALUE", "outputCycle applies to APC Colorama only.", index);
      const cycle = outputCycleProblem(op.outputCycle);
      if (cycle) return issue("INVALID_VALUE", cycle, index);
    }
    if (
      (op.op === "rename" || op.op === "renameItem") &&
      own(op, "expressions") &&
      op.expressions !== "keep"
    )
      return issue(
        "INVALID_VALUE",
        "Invalid expressions for " + op.op + ': the only allowed value is "keep".',
        index
      );
    if (op.op === "setExpression") {
      if (["effect", "vector", "mask"].filter((field) => own(op, field)).length > 1)
        return issue(
          "VALIDATION_FAILED",
          "setExpression takes one of effect, vector or mask, not two of them.",
          index
        );
      if (own(op, "mask")) {
        if (!record(op.mask) || !(exact(op.mask, ["ref"]) || exact(op.mask, ["index"])))
          return issue(
            "INVALID_VALUE",
            "mask must be {ref} from an earlier addMask or a 1-based {index}.",
            index
          );
        if (
          typeof op.property !== "string" ||
          !(BATCH_CONTRACT.masks.keyProperties as readonly string[]).includes(op.property)
        )
          return issue(
            "INVALID_VALUE",
            'setExpression with mask takes the property "path", "feather", "opacity" or "expansion".',
            index
          );
      }
      if (own(op, "vector") && (typeof op.property !== "string" || op.property.length > 64))
        return issue(
          "INVALID_VALUE",
          "setExpression with vector takes one field name of that shape item, such as path or end.",
          index
        );
      if (
        own(op, "effect") || own(op, "vector") || own(op, "mask")
          ? typeof op.property !== "string" || op.property.length === 0 || op.property.length > 256
          : typeof op.property !== "string" || !own(KEY_PROPERTY_ALIASES, op.property)
      )
        return issue(
          own(op, "effect") || own(op, "vector") ? "INVALID_VALUE" : "PROPERTY_NOT_FOUND",
          "setExpression property is a transform alias, with effect a parameter name, with vector a field of that shape item, or with mask one of its values.",
          index
        );
      if (
        op.expression !== null &&
        (typeof op.expression !== "string" ||
          op.expression.length === 0 ||
          op.expression.length > EXPRESSION_CONTRACT.maxLength)
      )
        return issue(
          "INVALID_VALUE",
          "setExpression expression is text of 1-" +
            EXPRESSION_CONTRACT.maxLength +
            " characters, or null to remove it.",
          index
        );
    }
    if (
      op.op === "applyPreset" &&
      typeof op.file === "string" &&
      op.file.startsWith(BATCH_CONTRACT.presets.generated)
    )
      return {
        ...issue(
          "UNSUPPORTED",
          "applyPreset cannot load a generated preset: it holds a whole effect stack, not one Colorama.",
          index
        ),
        hint: 'For a Colorama palette use addEffect "APC Colorama" with outputCycle (guide motion-mcp://guides/effects).'
      };
    if (op.op === "applyPreset" && !presetFile(op.file))
      return issue(
        "INVALID_VALUE",
        "applyPreset file is an absolute .ffx path (C:\\...\\name.ffx or /Applications/.../name.ffx) inside After Effects' Presets folder or the user's Adobe/After Effects <year>/User Presets folder.",
        index
      );
    if (creation && own(op, "name") && !text(op.name, 256))
      return issue("INVALID_VALUE", "Invalid layer name.", index);
    if (
      ["setProperty", "setKeyframes", "removeKeyframes", "setKeyEase"].includes(op.op) &&
      (typeof op.property !== "string" || !own(KEY_PROPERTY_ALIASES, op.property))
    )
      return issue("PROPERTY_NOT_FOUND", "Unsupported property alias.", index);
    if (
      op.op === "setProperty" &&
      typeof op.property === "string" &&
      own(KEY_PROPERTY_ALIASES, op.property)
    ) {
      // lightColor takes "#RRGGBB"; every other property refuses strings.
      const spec = propertySpec(KEY_PROPERTY_ALIASES[op.property as KeyPropertyAlias]);
      const option = spec !== undefined && "on" in spec ? spec : undefined;
      const isColor = option !== undefined && "color" in option && option.color === true;
      if (isColor) {
        if (typeof op.value !== "string" || !HEX_COLOR.test(op.value))
          return issue("INVALID_VALUE", "setProperty value must be #RRGGBB for lightColor.", index);
      } else if (typeof op.value === "string")
        return issue(
          "INVALID_VALUE",
          "setProperty value is a number or vector; only lightColor takes #RRGGBB.",
          index
        );
    }
    const color = op.op === "createText" && record(op.style) ? op.style.fill : op.fill;
    if (
      own(BATCH_CONTRACT.layerTypes, op.op) &&
      op.op !== "createNull" &&
      op.op !== "createImage" &&
      op.op !== "createAdjustment" &&
      op.op !== "placeComp" &&
      op.op !== "placeItem" &&
      op.op !== "createCamera" &&
      op.op !== "createLight" &&
      (typeof color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(color))
    )
      return issue("INVALID_VALUE", "Colors must be #RRGGBB.", index);
    if (
      op.op === "createLight" &&
      own(op, "color") &&
      (typeof op.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(op.color))
    )
      return issue("INVALID_VALUE", "Colors must be #RRGGBB.", index);
    if (op.op === "createLight" && typeof op.type !== "string")
      return issue(
        "INVALID_VALUE",
        "createLight needs a type: parallel, spot, point or ambient.",
        index
      );
    if (
      op.op === "createCamera" &&
      own(op, "oneNode") &&
      op.oneNode === true &&
      own(op, "pointOfInterest")
    )
      return issue(
        "INVALID_VALUE",
        "A one-node camera has no point of interest; omit pointOfInterest or oneNode.",
        index
      );
    if (op.op === "createLight") {
      if (op.type === "ambient" && (own(op, "position") || own(op, "pointOfInterest")))
        return issue(
          "INVALID_VALUE",
          "An ambient light has no position or point of interest; omit both.",
          index
        );
      if (op.type === "point" && own(op, "pointOfInterest"))
        return issue(
          "INVALID_VALUE",
          "A point light has no point of interest; omit pointOfInterest.",
          index
        );
    }
    if (
      op.op === "createComp" &&
      own(op, "background") &&
      (typeof op.background !== "string" || !/^#[0-9a-fA-F]{6}$/.test(op.background))
    )
      return issue("INVALID_VALUE", "Comp backgrounds must be #RRGGBB.", index);
    if (op.op === "createText" || op.op === "setTextStyle" || op.op === "setTextRangeStyle") {
      const styleIssue = planStyleProblem(op.style, op.op === "createText");
      if (styleIssue)
        return issue(
          "INVALID_VALUE",
          op.op === "createText" ? "Invalid text style: " + styleIssue + "." : styleIssue,
          index
        );
    }
    if (op.op === "createText" && own(op, "box")) {
      const box = op.box;
      if (
        !record(box) ||
        !exact(box, ["width", "height"]) ||
        !number(box.width, 1, 30000) ||
        !number(box.height, 1, 30000)
      )
        return issue("INVALID_VALUE", "createText box needs width and height (1-30000 px).", index);
    }
    if (op.op === "addTextAnimator") {
      const propsIssue = planAnimatorPropertiesProblem(op.properties);
      if (propsIssue) return issue("INVALID_VALUE", propsIssue, index);
      if (own(op, "selector")) {
        const selectorIssue =
          record(op.selector) && own(op.selector, "expression")
            ? planExpressionSelectorProblem(op.selector)
            : planSelectorProblem(op.selector, false);
        if (selectorIssue) return issue("INVALID_VALUE", selectorIssue, index);
      }
    }
    if (op.op === "setTextAnimatorSelector") {
      const selectorIssue = planSelectorProblem(op.patch, true);
      if (selectorIssue) return issue("INVALID_VALUE", selectorIssue, index);
      if (own(op, "selector") && !integer(op.selector, 1))
        return issue("INVALID_VALUE", "selector must be a positive integer.", index);
    }
    if (op.op === "removeTextAnimator" || op.op === "setTextAnimatorSelector") {
      if (!record(op.animator) || !(exact(op.animator, ["ref"]) || exact(op.animator, ["index"])))
        return issue(
          "INVALID_VALUE",
          "animator must be {ref} from an earlier addTextAnimator or a 1-based {index}.",
          index
        );
      if (exact(op.animator, ["index"]) && !integer(op.animator.index, 1))
        return issue("INVALID_VALUE", "animator index must be a positive integer.", index);
    }
    if (op.op === "setTextKeys") {
      const keys = op.keys;
      if (
        !Array.isArray(keys) ||
        keys.length === 0 ||
        keys.length > PLAN_LIMITS.keys ||
        !keys.every(
          (key, i) =>
            record(key) &&
            exact(key, ["frame", "text"]) &&
            integer(key.frame, 0) &&
            typeof key.text === "string" &&
            key.text.length <= PLAN_LIMITS.textLength &&
            !key.text.includes("\0") &&
            (i === 0 || key.frame > keys[i - 1].frame)
        )
      )
        return issue(
          "INVALID_VALUE",
          "setTextKeys needs 1-" +
            PLAN_LIMITS.keys +
            " ascending {frame, text} hold keys (text up to " +
            PLAN_LIMITS.textLength +
            " chars).",
          index
        );
    }
    if (op.op === "setTextRangeStyle") {
      if (!integer(op.start, 0) || !integer(op.length, 1))
        return issue(
          "INVALID_VALUE",
          "setTextRangeStyle start must be a nonnegative integer and length a positive integer.",
          index
        );
      if (
        record(op.style) &&
        (own(op.style, "font") || own(op.style, "justify") || own(op.style, "leading"))
      )
        return issue(
          "INVALID_VALUE",
          "setTextRangeStyle styles a character range; font, justify and leading are paragraph-level and refused.",
          index
        );
    }
    if (op.op === "setFill" || op.op === "setStroke") {
      const style = op.op === "setFill" ? op.fill : op.stroke;
      const isAdd = own(op, "group");
      const names =
        op.op === "setFill"
          ? isAdd
            ? ["color", "opacity"]
            : ["color", "colorKeys", "opacity"]
          : isAdd
            ? ["color", "opacity", "width", ...STROKE_DETAIL_FIELDS]
            : ["color", "colorKeys", "opacity", "width", ...STROKE_DETAIL_FIELDS];
      const required = !isAdd ? [] : op.op === "setFill" ? ["color"] : ["color", "width"];
      if (
        !record(style) ||
        Object.keys(style).length === 0 ||
        !exact(style, required, names) ||
        (own(style, "color") && own(style, "colorKeys")) ||
        (own(style, "color") &&
          (typeof style.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(style.color))) ||
        (own(style, "colorKeys") &&
          (!Array.isArray(style.colorKeys) ||
            style.colorKeys.length === 0 ||
            !style.colorKeys.every(
              (key) =>
                record(key) &&
                exact(key, ["frame", "value", "ease"]) &&
                typeof key.value === "string" &&
                /^#[0-9a-fA-F]{6}$/.test(key.value) &&
                typeof key.ease === "string" &&
                (NAMED_EASE_CLASSES as readonly string[]).includes(key.ease)
            )))
      )
        return issue(
          "INVALID_VALUE",
          isAdd
            ? "An added fill needs color; an added stroke needs color and width."
            : "Expected a nonempty " + names.join("/") + " paint patch with #RRGGBB colors.",
          index
        );
    }
    if (op.op === "setStroke" && record(op.stroke)) {
      const stroke = op.stroke;
      // The shared check speaks batch language; plans keep their own hint.
      const capJoinIssue = strokeCapJoinMiterProblem(stroke, "setStroke", index);
      if (capJoinIssue) return issue(capJoinIssue.code, capJoinIssue.message, index);
      if (own(stroke, "dashes")) {
        const dashProblem = strokeDashesProblem(stroke.dashes);
        if (dashProblem) return issue("INVALID_VALUE", dashProblem, index);
      }
    }
    if (op.op === "createShape" && op.shape === "path") {
      if (own(op, "geometry") === own(op, "contours"))
        return issue(
          "INVALID_VALUE",
          "createShape path requires exactly one of geometry or contours.",
          index
        );
      if (own(op, "contours")) {
        const contourIssue = contoursProblem(op.contours, index);
        if (contourIssue) return contourIssue;
      }
    }
    if (op.op === "setShapeGeometry") {
      const geomIssue = shapeGeometryPatchProblem(op.geometry, index);
      if (geomIssue) return geomIssue;
    }
    if (op.op === "setGradient") {
      const isAdd = own(op, "group");
      if (isAdd && op.kind !== "fill" && op.kind !== "stroke")
        return issue("INVALID_VALUE", 'setGradient kind must be "fill" or "stroke".', index);
      const gradIssue = gradientPatchProblem(
        op.gradient,
        isAdd ? (op.kind as GradientKind) : undefined,
        index
      );
      if (gradIssue) return gradIssue;
    }
    if (op.op === "setTrimPaths") {
      if (
        !record(op.trim) ||
        Object.keys(op.trim).length === 0 ||
        !exact(op.trim, [], ["start", "end", "offset"]) ||
        Object.values(op.trim).some(
          (val) =>
            typeof val !== "number" &&
            (!Array.isArray(val) ||
              val.length === 0 ||
              !val.every(
                (key) =>
                  record(key) &&
                  exact(key, ["frame", "value", "ease"]) &&
                  typeof key.ease === "string" &&
                  (NAMED_EASE_CLASSES as readonly string[]).includes(key.ease)
              ))
        )
      )
        return issue("INVALID_VALUE", "Expected a nonempty start/end/offset trim patch.", index);
    }
    if (op.op === "addShapeModifier" || op.op === "setShapeModifier") {
      // Per-type parameter names, kinds and bounds live in the batch contract.
      const problem = shapeModifierParamsProblem(
        op.type,
        op.op === "addShapeModifier" ? (op.params ?? {}) : op.params,
        op.op === "setShapeModifier"
      );
      if (problem) return issue(problem.code, problem.message, index);
    }
    if (op.op === "setLayerSwitches") {
      const sw = op.switches;
      if (
        !record(sw) ||
        Object.keys(sw).length === 0 ||
        !Object.keys(sw).every((key) =>
          (BATCH_CONTRACT.layerSwitches.fields as readonly string[]).includes(key)
        ) ||
        (own(sw, "motionBlur") && typeof sw.motionBlur !== "boolean") ||
        (own(sw, "shy") && typeof sw.shy !== "boolean") ||
        (own(sw, "locked") && typeof sw.locked !== "boolean") ||
        (own(sw, "solo") && typeof sw.solo !== "boolean") ||
        (own(sw, "collapseTransformation") && typeof sw.collapseTransformation !== "boolean") ||
        (own(sw, "adjustmentLayer") && typeof sw.adjustmentLayer !== "boolean") ||
        (own(sw, "threeD") && typeof sw.threeD !== "boolean") ||
        (own(sw, "quality") &&
          !(typeof sw.quality === "string" && own(BATCH_CONTRACT.layerQualities, sw.quality))) ||
        (own(sw, "label") &&
          !(
            typeof sw.label === "number" &&
            Number.isSafeInteger(sw.label) &&
            sw.label >= 0 &&
            sw.label <= BATCH_CONTRACT.layerSwitches.labelMax
          ))
      )
        return issue(
          "INVALID_VALUE",
          "setLayerSwitches switches must be a nonempty patch of motionBlur, shy, locked, solo, collapseTransformation, adjustmentLayer, threeD, quality (best|draft|wireframe) or label (0-16).",
          index
        );
    }
    if (op.op === "setCompSettings") {
      const cs = BATCH_CONTRACT.compSettings;
      const patch = op.patch;
      if (
        !record(patch) ||
        Object.keys(patch).length === 0 ||
        !Object.keys(patch).every((key) => (cs.fields as readonly string[]).includes(key)) ||
        (own(patch, "size") &&
          !(
            Array.isArray(patch.size) &&
            patch.size.length === 2 &&
            patch.size.every(
              (part) =>
                typeof part === "number" &&
                Number.isSafeInteger(part) &&
                part >= cs.sizeMin &&
                part <= cs.sizeMax
            )
          )) ||
        (own(patch, "pixelAspect") &&
          !(
            typeof patch.pixelAspect === "number" &&
            Number.isFinite(patch.pixelAspect) &&
            patch.pixelAspect >= cs.pixelAspectMin &&
            patch.pixelAspect <= cs.pixelAspectMax
          )) ||
        (own(patch, "frameRate") &&
          !(
            typeof patch.frameRate === "number" &&
            Number.isFinite(patch.frameRate) &&
            patch.frameRate >= cs.frameRateMin &&
            patch.frameRate <= cs.frameRateMax
          )) ||
        (own(patch, "durationFrames") &&
          !(
            typeof patch.durationFrames === "number" &&
            Number.isSafeInteger(patch.durationFrames) &&
            patch.durationFrames >= 1
          )) ||
        (own(patch, "background") &&
          (typeof patch.background !== "string" || !/^#[0-9a-fA-F]{6}$/.test(patch.background))) ||
        (own(patch, "workArea") &&
          !(
            record(patch.workArea) &&
            exact(patch.workArea, ["startFrame", "endFrame"]) &&
            typeof patch.workArea.startFrame === "number" &&
            Number.isSafeInteger(patch.workArea.startFrame) &&
            patch.workArea.startFrame >= 0 &&
            typeof patch.workArea.endFrame === "number" &&
            Number.isSafeInteger(patch.workArea.endFrame) &&
            patch.workArea.endFrame > patch.workArea.startFrame &&
            (!own(patch, "durationFrames") ||
              patch.workArea.endFrame <= (patch.durationFrames as number))
          )) ||
        (own(patch, "motionBlur") && typeof patch.motionBlur !== "boolean") ||
        (own(patch, "shutterAngle") &&
          !(
            typeof patch.shutterAngle === "number" &&
            Number.isFinite(patch.shutterAngle) &&
            patch.shutterAngle >= cs.shutterAngleMin &&
            patch.shutterAngle <= cs.shutterAngleMax
          )) ||
        (own(patch, "shutterPhase") &&
          !(
            typeof patch.shutterPhase === "number" &&
            Number.isFinite(patch.shutterPhase) &&
            patch.shutterPhase >= cs.shutterPhaseMin &&
            patch.shutterPhase <= cs.shutterPhaseMax
          ))
      )
        return issue(
          "INVALID_VALUE",
          "setCompSettings patch must be a nonempty subset of size ([int, int] " +
            cs.sizeMin +
            "-" +
            cs.sizeMax +
            "), pixelAspect (" +
            cs.pixelAspectMin +
            "-" +
            cs.pixelAspectMax +
            "), frameRate (" +
            cs.frameRateMin +
            "-" +
            cs.frameRateMax +
            "), durationFrames (int >= 1), background (#RRGGBB), workArea ({startFrame >= 0, endFrame > startFrame, endFrame <= durationFrames}), motionBlur (bool), shutterAngle (" +
            cs.shutterAngleMin +
            "-" +
            cs.shutterAngleMax +
            "), shutterPhase (" +
            cs.shutterPhaseMin +
            "-" +
            cs.shutterPhaseMax +
            ").",
          index
        );
    }
    if (op.op === "setParent" && own(op, "keep") && op.keep !== "world" && op.keep !== "values")
      return issue("INVALID_VALUE", 'setParent keep must be "world" or "values".', index);
    if (
      op.op === "centerAnchor" &&
      own(op, "frame") &&
      !(typeof op.frame === "number" && Number.isSafeInteger(op.frame) && op.frame >= 0)
    )
      return issue("INVALID_VALUE", "centerAnchor frame must be a non-negative integer.", index);
    if (op.op === "copyAnimation") {
      if (own(op, "expressions") && typeof op.expressions !== "boolean")
        return issue("INVALID_VALUE", "copyAnimation expressions must be a boolean.", index);
      if (own(op, "timing") && typeof op.timing !== "boolean")
        return issue("INVALID_VALUE", "copyAnimation timing must be a boolean.", index);
      if (
        own(op, "properties") &&
        (!Array.isArray(op.properties) ||
          op.properties.length === 0 ||
          !op.properties.every((p) => typeof p === "string" && p.length >= 1 && p.length <= 512))
      )
        return issue(
          "INVALID_VALUE",
          "copyAnimation properties must be a nonempty list of matchName paths.",
          index
        );
    }
    if (op.op === "copyEffects") {
      if (own(op, "keys") && typeof op.keys !== "boolean")
        return issue("INVALID_VALUE", "copyEffects keys must be a boolean.", index);
      if (own(op, "replace") && typeof op.replace !== "boolean")
        return issue("INVALID_VALUE", "copyEffects replace must be a boolean.", index);
      if (
        own(op, "effects") &&
        (!Array.isArray(op.effects) ||
          op.effects.length === 0 ||
          !op.effects.every(
            (e) =>
              (typeof e === "number" && Number.isSafeInteger(e) && e >= 1) ||
              (typeof e === "string" && e.length >= 1 && e.length <= 256 && !e.includes("\0"))
          ))
      )
        return issue(
          "INVALID_VALUE",
          "copyEffects effects must be a nonempty list of 1-based indices or matchNames.",
          index
        );
    }
    if (op.op === "recolor") {
      if (!record(op.map))
        return issue(
          "INVALID_VALUE",
          "recolor map must be an object of #RRGGBB -> #RRGGBB.",
          index
        );
      const entries = Object.entries(op.map);
      if (entries.length < 1 || entries.length > BATCH_CONTRACT.recolorLimits.maxPairs)
        return issue(
          "INVALID_VALUE",
          "recolor map must contain 1.." + BATCH_CONTRACT.recolorLimits.maxPairs + " colour pairs.",
          index
        );
      const seenFrom = new Set<string>();
      for (const [from, to] of entries) {
        if (
          !/^#[0-9a-fA-F]{6}$/.test(from) ||
          typeof to !== "string" ||
          !/^#[0-9a-fA-F]{6}$/.test(to)
        )
          return issue("INVALID_VALUE", "recolor map keys and values must be #RRGGBB.", index);
        const upper = from.toUpperCase();
        if (seenFrom.has(upper))
          return issue(
            "INVALID_VALUE",
            "Duplicate colour key in recolor map (case-insensitive).",
            index
          );
        seenFrom.add(upper);
      }
      if (own(op, "comps") && !Array.isArray(op.comps))
        return issue("INVALID_VALUE", "recolor comps must be a nonempty list of comp IDs.", index);
      if (own(op, "skipComps") && !Array.isArray(op.skipComps))
        return issue(
          "INVALID_VALUE",
          "recolor skipComps must be a nonempty list of comp IDs.",
          index
        );
      if (own(op, "layers") && !Array.isArray(op.layers))
        return issue("INVALID_VALUE", "recolor layers must be a nonempty list of targets.", index);
    }
    if (op.op === "fitFont") {
      if (own(op, "keep") && op.keep !== "width" && op.keep !== "size")
        return issue("INVALID_VALUE", 'fitFont keep must be "width" or "size".', index);
      if (own(op, "respace") && typeof op.respace !== "boolean")
        return issue("INVALID_VALUE", "fitFont respace must be a boolean.", index);
      if (
        own(op, "frame") &&
        !(typeof op.frame === "number" && Number.isSafeInteger(op.frame) && op.frame >= 0)
      )
        return issue("INVALID_VALUE", "fitFont frame must be a non-negative integer.", index);
    }
    if (op.op === "align" || op.op === "distribute") {
      const name = op.op;
      const layout = BATCH_CONTRACT.layout;
      const targets = op.layers;
      if (
        !Array.isArray(targets) ||
        targets.length < 1 ||
        targets.length > layout.maxLayers ||
        !targets.every(
          (target) =>
            record(target) &&
            (exact(target, ["id"]) || exact(target, ["ref"])) &&
            (typeof target.id === "number"
              ? Number.isSafeInteger(target.id) && target.id >= 1
              : typeof target.ref === "string" && target.ref.length >= 1)
        ) ||
        new Set(
          targets.map((target) =>
            typeof target.id === "number" ? "id:" + target.id : "ref:" + String(target.ref)
          )
        ).size !== targets.length
      )
        return issue(
          "INVALID_VALUE",
          `${name} layers must be 1-${layout.maxLayers} unique layer targets.`,
          index
        );
      if (
        own(op, "frame") &&
        !(typeof op.frame === "number" && Number.isSafeInteger(op.frame) && op.frame >= 0)
      )
        return issue("INVALID_VALUE", `${name} frame must be a non-negative integer.`, index);
      if (op.op === "align") {
        if (!(layout.alignTargets as readonly unknown[]).includes(op.to))
          return issue("INVALID_VALUE", 'align to must be "comp" or "selection".', index);
        if (own(op, "x") && !(layout.alignX as readonly unknown[]).includes(op.x))
          return issue("INVALID_VALUE", "align x must be left, center or right.", index);
        if (own(op, "y") && !(layout.alignY as readonly unknown[]).includes(op.y))
          return issue("INVALID_VALUE", "align y must be top, center or bottom.", index);
        if (!own(op, "x") && !own(op, "y"))
          return issue("INVALID_VALUE", "align needs x, y or both.", index);
        if (op.to === "selection" && targets.length < layout.minSelection)
          return issue("INVALID_VALUE", "align to selection requires at least 2 layers.", index);
      } else {
        if (!(layout.axes as readonly unknown[]).includes(op.axis))
          return issue("INVALID_VALUE", 'distribute axis must be "x" or "y".', index);
        if (own(op, "by") && !(layout.distributeBy as readonly unknown[]).includes(op.by))
          return issue("INVALID_VALUE", 'distribute by must be "centers" or "gaps".', index);
        if (targets.length < layout.minDistribute)
          return issue("INVALID_VALUE", "distribute requires at least 3 layers.", index);
      }
    }
    if (op.op === "setLayerStyle") {
      const styleFields = BATCH_CONTRACT.layerStyles.writable[op.style as LayerStyleName].fields;
      // D31: gradient colour stops are a custom value scripts cannot set;
      // refuse them explicitly instead of approximating them.
      if (op.style === "gradientOverlay" && own(op, "colors"))
        return issue(
          "UNSUPPORTED",
          "gradientOverlay colour stops (colors) are a custom gradient value that scripts cannot set.",
          index
        );
      if (!styleFields.some((key) => own(op, key)))
        return issue(
          "INVALID_VALUE",
          "setLayerStyle requires enabled or at least one style parameter.",
          index
        );
      if (own(op, "color") && (typeof op.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(op.color)))
        return issue("INVALID_VALUE", "Layer style color must be #RRGGBB.", index);
    }
    if (op.op === "addMarkers") {
      if (
        !Array.isArray(op.markers) ||
        !op.markers.every(
          (marker) => record(marker) && exact(marker, ["frame"], ["comment", "duration", "label"])
        ) ||
        (own(op, "replaceOwned") && typeof op.replaceOwned !== "boolean")
      )
        return issue(
          "INVALID_VALUE",
          "addMarkers needs markers [{frame, comment?, duration?, label?}] and optional replaceOwned boolean.",
          index
        );
    }
    if (op.op === "ownerAction") {
      if (
        !Array.isArray(op.targets) ||
        op.targets.length === 0 ||
        op.targets.length > LIMITS.inspectLayers ||
        !op.targets.every(
          (layer) =>
            record(layer) &&
            exact(layer, ["id"]) &&
            Number.isSafeInteger(layer.id) &&
            (layer.id as number) >= 1
        )
      )
        return issue(
          "INVALID_VALUE",
          "ownerAction targets must be a nonempty list of inspected layer IDs.",
          index
        );
      if (own(op, "params") && !record(op.params))
        return issue("INVALID_VALUE", "ownerAction params must be an object.", index);
      const action =
        typeof op.action === "string" ? findOwnerAction(op.action, ownerActions) : null;
      if (!action || !action.covered)
        return issue("UNSUPPORTED", `Owner action "${String(op.action)}" is not available.`, index);
      if (op.targets.length < action.minTargets || op.targets.length > action.maxTargets)
        return issue(
          "INVALID_VALUE",
          `Owner action ${action.id} requires ${action.minTargets}..${action.maxTargets} target layers.`,
          index
        );
      const paramIssue = ownerActionParamsProblem(
        action,
        op.params ?? {},
        index,
        op.targets.length
      );
      if (paramIssue) return paramIssue;
    }
    if (op.op === "stagger") {
      if (
        !Array.isArray(op.layers) ||
        op.layers.length < 2 ||
        op.layers.length > LIMITS.inspectLayers ||
        !op.layers.every(
          (layer) =>
            record(layer) &&
            exact(layer, ["id"]) &&
            Number.isSafeInteger(layer.id) &&
            (layer.id as number) >= 1
        ) ||
        new Set(op.layers.map((layer) => (layer as { id: number }).id)).size !== op.layers.length
      )
        return issue(
          "INVALID_VALUE",
          "Stagger needs two or more unique inspected layer IDs.",
          index
        );
      if (!Number.isSafeInteger(op.stepFrames))
        return issue("INVALID_VALUE", "Stagger stepFrames must be an integer.", index);
      if (typeof op.order !== "string" || !(STAGGER_ORDERS as readonly string[]).includes(op.order))
        return issue("INVALID_VALUE", "Unknown stagger order.", index);
    }
    if (op.op === "applyTemplate") {
      if (typeof op.template !== "string" || !TEMPLATE_ID_PATTERN.test(op.template))
        return issue(
          "INVALID_VALUE",
          'applyTemplate template is an id like "slide-in" (see ae_list_templates).',
          index
        );
      if (
        !Array.isArray(op.layers) ||
        op.layers.length > LIMITS.inspectLayers ||
        !op.layers.every(
          (layer) =>
            record(layer) &&
            exact(layer, ["id"]) &&
            Number.isSafeInteger(layer.id) &&
            (layer.id as number) >= 1
        ) ||
        new Set(op.layers.map((layer) => (layer as { id: number }).id)).size !== op.layers.length
      )
        return issue(
          "INVALID_VALUE",
          "applyTemplate layers are unique inspected layer IDs of the target comp.",
          index
        );
      if (
        own(op, "params") &&
        (!record(op.params) ||
          Object.keys(op.params).length > TEMPLATE_LIMITS.params ||
          !Object.values(op.params).every(
            (value) =>
              typeof value === "number" || typeof value === "boolean" || typeof value === "string"
          ))
      )
        return issue(
          "INVALID_VALUE",
          "applyTemplate params are an object of at most " +
            TEMPLATE_LIMITS.params +
            " numbers, booleans or strings.",
          index
        );
      if (own(op, "frame") && (!Number.isSafeInteger(op.frame) || (op.frame as number) < 0))
        return issue(
          "INVALID_VALUE",
          "applyTemplate frame is a non-negative integer comp frame.",
          index
        );
    }
    if (op.op === "precompose" && own(op, "moveAttributes")) {
      if (typeof op.moveAttributes !== "boolean")
        return issue("INVALID_VALUE", "precompose moveAttributes must be a boolean.", index);
      if (op.moveAttributes === false) {
        if (!Array.isArray(op.layers) || op.layers.length !== 1)
          return issue(
            "INVALID_VALUE",
            "precompose moveAttributes: false accepts exactly one layer; AE refuses it for more.",
            index
          );
      }
    }
    if (op.op === "setTimeRemap") {
      const interpolations = BATCH_CONTRACT.timeOps.interpolations as readonly string[];
      if (typeof op.enabled !== "boolean")
        return issue("INVALID_VALUE", "setTimeRemap enabled must be a boolean.", index);
      if (own(op, "keys")) {
        const keys = op.keys as { frame: number; sourceFrame: number; ease?: unknown }[];
        if (
          !Array.isArray(op.keys) ||
          op.keys.length === 0 ||
          op.keys.length > PLAN_LIMITS.keys ||
          !keys.every(
            (key, position) =>
              record(key) &&
              exact(key, ["frame", "sourceFrame"], ["ease"]) &&
              Number.isSafeInteger(key.frame) &&
              key.frame >= 0 &&
              Number.isSafeInteger(key.sourceFrame) &&
              key.sourceFrame >= 0 &&
              (!own(key, "ease") ||
                (typeof key.ease === "string" && interpolations.includes(key.ease))) &&
              (position === 0 || key.frame > keys[position - 1]!.frame)
          )
        )
          return issue(
            "INVALID_VALUE",
            "setTimeRemap keys need 1-" +
              PLAN_LIMITS.keys +
              " ascending {frame, sourceFrame} pairs of non-negative integers with an optional ease of linear or hold.",
            index
          );
        if (op.enabled !== true)
          return issue("INVALID_VALUE", "setTimeRemap keys need enabled: true.", index);
      }
    }
    if (
      op.op === "freezeFrame" &&
      !(typeof op.frame === "number" && Number.isSafeInteger(op.frame) && op.frame >= 0)
    )
      return issue("INVALID_VALUE", "freezeFrame frame must be a non-negative integer.", index);
    if (op.op === "setTimeStretch") {
      const stretch = BATCH_CONTRACT.timeOps;
      if (
        typeof op.percent !== "number" ||
        !Number.isFinite(op.percent) ||
        Math.abs(op.percent) < stretch.stretchMin ||
        Math.abs(op.percent) > stretch.stretchMax
      )
        return issue(
          "INVALID_VALUE",
          "setTimeStretch percent must be nonzero with an absolute value of " +
            stretch.stretchMin +
            "-" +
            stretch.stretchMax +
            " (negative reverses the layer).",
          index
        );
    }
    if (op.op === "sequenceLayers") {
      const overlapBound = BATCH_CONTRACT.timeOps.sequenceOverlapBound;
      if (
        !Array.isArray(op.layers) ||
        op.layers.length < 2 ||
        op.layers.length > LIMITS.inspectLayers ||
        !op.layers.every(
          (layer) =>
            record(layer) &&
            exact(layer, ["id"]) &&
            Number.isSafeInteger(layer.id) &&
            (layer.id as number) >= 1
        ) ||
        new Set(op.layers.map((layer) => (layer as { id: number }).id)).size !== op.layers.length
      )
        return issue(
          "INVALID_VALUE",
          "sequenceLayers needs two or more unique inspected layer IDs.",
          index
        );
      if (
        own(op, "overlapFrames") &&
        !(
          Number.isSafeInteger(op.overlapFrames) &&
          Math.abs(op.overlapFrames as number) <= overlapBound
        )
      )
        return issue(
          "INVALID_VALUE",
          "sequenceLayers overlapFrames must be an integer within +/-" + overlapBound + ".",
          index
        );
      if (own(op, "startFrame") && !Number.isSafeInteger(op.startFrame))
        return issue("INVALID_VALUE", "sequenceLayers startFrame must be an integer.", index);
    }
    if (op.op === "addMask" && !maskFieldsValid(op.mask, true))
      return issue(
        "INVALID_VALUE",
        "Invalid mask spec: requires shape (rect, ellipse or path) and optional mode, inverted, feather, expansion, opacity, name.",
        index
      );
    if (op.op === "setMask" && !maskFieldsValid(op.patch, false))
      return issue(
        "INVALID_VALUE",
        "Expected a nonempty mask patch (shape, mode, inverted, feather, expansion, opacity or name).",
        index
      );
    if (op.op === "setMaskKeys") {
      if (
        typeof op.property !== "string" ||
        !(BATCH_CONTRACT.masks.keyProperties as readonly string[]).includes(op.property)
      )
        return issue(
          "INVALID_VALUE",
          'setMaskKeys property must be "path", "feather", "opacity" or "expansion".',
          index
        );
      if (!Array.isArray(op.keys) || op.keys.length === 0)
        return issue("INVALID_VALUE", "Expected nonempty mask keys.", index);
      let expectedVertices = -1;
      let expectedClosed: boolean | undefined;
      for (const [keyIndex, key] of op.keys.entries()) {
        if (!record(key) || !exact(key, ["frame", "value"], ["ease"]))
          return issue(
            "INVALID_VALUE",
            "keys[" + keyIndex + "] needs frame, value and optional ease.",
            index
          );
        if (
          own(key, "ease") &&
          (typeof key.ease !== "string" ||
            !(NAMED_EASE_CLASSES as readonly string[]).includes(key.ease))
        )
          return issue("INVALID_VALUE", "Unknown mask key ease class.", index);
        if (!maskKeyValueValid(op.property, key.value))
          return issue(
            "INVALID_VALUE",
            "Invalid " +
              op.property +
              " value at keys[" +
              keyIndex +
              "]." +
              (op.property === "path"
                ? " A path key takes a mask shape {rect: {x, y, width, height}}, {ellipse: {x, y, width, height}} or {path: {vertices: [[x, y], ...], inTangents: [[x, y], ...], outTangents: [[x, y], ...], closed: bool}}."
                : ""),
            index
          );
        if (op.property === "path") {
          const shape = key.value as MaskShape;
          const count = maskShapeVertexCount(shape);
          const closed = maskShapeClosed(shape);
          if (expectedVertices < 0) {
            expectedVertices = count;
            expectedClosed = closed;
          } else if (count !== expectedVertices || closed !== expectedClosed)
            return issue(
              "INVALID_VALUE",
              "All path keys in one setMaskKeys call must have the same vertex count and closed flag.",
              index
            );
        }
      }
    }
    if (op.op === "setKeyframes") {
      if (!Array.isArray(op.keys) || op.keys.length === 0)
        return issue("INVALID_VALUE", "Expected nonempty keys.", index);
      // D27: spatial key fields are valid only on spatial properties, and
      // tangents only with spatial "bezier".
      const keySpec = propertySpec(KEY_PROPERTY_ALIASES[op.property as KeyPropertyAlias]);
      const keyOption = keySpec !== undefined && "on" in keySpec ? keySpec : undefined;
      const keyColor = keyOption !== undefined && "color" in keyOption && keyOption.color === true;
      const keyHold = keyOption !== undefined && "hold" in keyOption && keyOption.hold === true;
      for (const [keyIndex, key] of op.keys.entries()) {
        if (
          !record(key) ||
          !exact(
            key,
            key.ease === "custom"
              ? ["frame", "value", "ease", "incoming", "outgoing"]
              : key.ease === undefined
                ? ["frame", "value"]
                : ["frame", "value", "ease"],
            ["spatial", "inTangent", "outTangent"]
          )
        )
          return issue(
            "INVALID_VALUE",
            "keys[" +
              keyIndex +
              "] needs exactly frame, value and ease (custom eases also incoming and outgoing, plus optional spatial/inTangent/outTangent; hold-only options may omit the ease).",
            index
          );
        if (
          key.ease !== undefined &&
          (typeof key.ease !== "string" || !(EASE_CLASSES as readonly string[]).includes(key.ease))
        )
          return issue("INVALID_VALUE", "Unknown ease class.", index);
        if (key.ease === undefined && !keyHold)
          return issue(
            "INVALID_VALUE",
            "keys[" +
              keyIndex +
              "] needs an ease class; only hold-only options (depthOfField, irisShape, lightFalloff) may omit it.",
            index
          );
        // lightColor takes "#RRGGBB"; every other property refuses strings.
        if (keyColor) {
          if (typeof key.value !== "string" || !HEX_COLOR.test(key.value))
            return issue(
              "INVALID_VALUE",
              "keys[" + keyIndex + "] value must be #RRGGBB for lightColor.",
              index
            );
        } else if (typeof key.value === "string")
          return issue(
            "INVALID_VALUE",
            "keys[" + keyIndex + "] value is a number or vector; only lightColor takes #RRGGBB.",
            index
          );
        if (key.ease === "custom" && (!temporalArray(key.incoming) || !temporalArray(key.outgoing)))
          return issue("INVALID_VALUE", "Invalid custom temporal easing.", index);
        if (own(key, "spatial")) {
          if (!(BATCH_CONTRACT.spatialModes as readonly string[]).includes(key.spatial as string))
            return issue("INVALID_VALUE", "Unknown spatial mode.", index);
          if (!keySpec?.spatial)
            return issue(
              "INVALID_VALUE",
              "Spatial key fields need a spatial property (position or anchorPoint).",
              index
            );
        }
        if (own(key, "inTangent") || own(key, "outTangent")) {
          if (key.spatial !== "bezier")
            return issue(
              "INVALID_VALUE",
              'Key tangents need spatial: "bezier" (linear zeroes them, auto/continuous derive them).',
              index
            );
          const tangent = (t: unknown) =>
            Array.isArray(t) &&
            (t.length === 2 || t.length === 3) &&
            t.every(
              (part) =>
                typeof part === "number" &&
                Number.isFinite(part) &&
                part >= -100000 &&
                part <= 100000
            );
          if (own(key, "inTangent") && !tangent(key.inTangent))
            return issue(
              "INVALID_VALUE",
              "inTangent must be [x, y] (3D layers also [x, y, z]) within -100000..100000.",
              index
            );
          if (own(key, "outTangent") && !tangent(key.outTangent))
            return issue(
              "INVALID_VALUE",
              "outTangent must be [x, y] (3D layers also [x, y, z]) within -100000..100000.",
              index
            );
        }
      }
    }
    if (op.op === "setKeyEase") {
      const easeSpec = propertySpec(KEY_PROPERTY_ALIASES[op.property as KeyPropertyAlias]);
      const easeOption = easeSpec !== undefined && "on" in easeSpec ? easeSpec : undefined;
      const easeHold = easeOption !== undefined && "hold" in easeOption && easeOption.hold === true;
      if (
        op.ease !== undefined &&
        (typeof op.ease !== "string" ||
          !(EASE_CLASSES as readonly string[]).includes(op.ease as EaseClass))
      )
        return issue("INVALID_VALUE", "Unknown ease class.", index);
      if (op.ease === undefined && !easeHold)
        return issue(
          "INVALID_VALUE",
          "setKeyEase needs an ease class; only hold-only options (depthOfField, irisShape, lightFalloff) may omit it.",
          index
        );
      if (op.ease === "custom" && (!temporalArray(op.incoming) || !temporalArray(op.outgoing)))
        return issue("INVALID_VALUE", "Invalid custom temporal easing.", index);
      if (
        own(op, "frames") &&
        (!Array.isArray(op.frames) ||
          op.frames.length === 0 ||
          op.frames.length > PLAN_LIMITS.keys ||
          !op.frames.every(
            (frame, i) =>
              Number.isSafeInteger(frame) &&
              (frame as number) >= 0 &&
              (i === 0 || (frame as number) > (op.frames as number[])[i - 1]!)
          ))
      )
        return issue(
          "INVALID_VALUE",
          "setKeyEase frames must be a nonempty strictly ascending list of non-negative integers (omit it for every key).",
          index
        );
      // The temporal-ease dimensions are checked against the property in
      // batchProblem; the key-existence and zero-speed rules run in the core
      // validator (inspection) and the native host preflight.
      const keySpec = propertySpec(KEY_PROPERTY_ALIASES[op.property as KeyPropertyAlias]);
      if (
        op.ease === "custom" &&
        keySpec &&
        ((op.incoming as TemporalEase[]).length !== keySpec.temporalDimensions ||
          (op.outgoing as TemporalEase[]).length !== keySpec.temporalDimensions)
      )
        return issue(
          "INVALID_VALUE",
          "Custom eases need " +
            keySpec.temporalDimensions +
            " {speed, influence} entries per side for this property (scale 3, others 1).",
          index
        );
    }
    if (op.op === "setSeparateDimensions" && typeof op.separate !== "boolean")
      return issue("INVALID_VALUE", "setSeparateDimensions separate must be a boolean.", index);
    if (
      op.op === "setAutoOrient" &&
      (typeof op.mode !== "string" || !own(BATCH_CONTRACT.autoOrient, op.mode))
    )
      return issue(
        "INVALID_VALUE",
        'setAutoOrient mode must be "off", "alongPath" or "towardCamera" (3D layers).',
        index
      );
  }
  // Stage 17 item 3 (D24): at most one setCompSettings per plan, and a patch
  // changing frameRate or durationFrames must be the plan's only operation
  // because every other operation's frames depend on them.
  let compSettingsIndex = -1;
  for (const [index, op] of value.operations.entries()) {
    if (!record(op) || op.op !== "setCompSettings") continue;
    if (compSettingsIndex >= 0)
      return issue("VALIDATION_FAILED", "At most one setCompSettings operation per plan.", index);
    compSettingsIndex = index;
  }
  if (compSettingsIndex >= 0) {
    const patch = (value.operations[compSettingsIndex]! as { patch: Record<string, unknown> })
      .patch;
    if ((own(patch, "frameRate") || own(patch, "durationFrames")) && value.operations.length > 1) {
      const alone = issue(
        "VALIDATION_FAILED",
        "setCompSettings that changes frameRate or durationFrames must be the only operation in the plan.",
        compSettingsIndex
      );
      alone.hint = "Change frame rate or duration in its own plan, then inspect again.";
      return alone;
    }
  }
  const plan = value as unknown as EditPlan;
  // Macros and template uses are checked above and expand before validation;
  // the batch check covers the ordinary operations and reports their original
  // plan indices.
  const indices = plan.operations.flatMap((op, index) =>
    (MACRO_OPERATIONS as readonly string[]).includes(op.op) || op.op === "applyTemplate"
      ? []
      : [index]
  );
  const ordinary = indices.map((index) => plan.operations[index]!);
  if (plan.operations.length > PLAN_LIMITS.operations)
    return issue("LIMIT_EXCEEDED", "Too many plan operations.");
  if (ordinary.length === 0 && plan.operations.length > 0) return undefined;
  const batch: HostBatch = {
    schemaVersion: 1,
    taskId: "validate",
    summary: plan.intent,
    compId: "compId" in plan.target ? plan.target.compId : null,
    expectRevision: plan.target.expectRevision,
    operations: planOperations({ ...plan, operations: ordinary }, ownerActions)
  };
  const problem = batchProblem(batch, ownerActions);
  return problem?.operationIndex === undefined
    ? problem
    : planIssue(
        problem,
        plan.operations[indices[problem.operationIndex]!]!,
        batch.operations[problem.operationIndex]!,
        indices[problem.operationIndex]!
      );
}
/**
 * A batch issue reported against its plan operation: the plan index, and the
 * plan's operation name where the batch step differs (addEffect with an
 * outputCycle runs as an internal applyPreset the plan never named).
 */
export function planIssue(
  problem: AgentError,
  planOp: { op: string },
  batchOp: { op: string },
  operationIndex: number
): AgentError {
  const message =
    planOp.op === batchOp.op
      ? problem.message
      : problem.message.replace(new RegExp("\\b(for|in) " + batchOp.op + "\\b"), "$1 " + planOp.op);
  return { ...problem, message, operationIndex };
}
export function validateEditPlan(value: unknown): value is EditPlan {
  return planProblem(value) === undefined;
}

// The future MCP adapter consumes this schema; it must not hand-copy a schema.
// Capability lists and the runtime validator use the same aliases/eases/limits.
const targetSchema = {
  oneOf: [
    objectSchema({ id: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }),
    objectSchema({
      ref: {
        type: "string",
        pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$",
        not: { enum: ["constructor", "prototype", "__proto__"] }
      }
    })
  ]
};
function objectSchema(properties: Record<string, unknown>, optional: string[] = []) {
  return {
    type: "object",
    additionalProperties: false,
    properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key))
  };
}
function stringSchema(maxLength: number) {
  return { type: "string", minLength: 1, maxLength, pattern: "^[^\\u0000]+$" };
}
function vectorSchema(size: number, minimum: number, maximum: number) {
  return {
    type: "array",
    minItems: size,
    maxItems: size,
    items: { type: "number", minimum, maximum }
  };
}
const colorSchema = { type: "string", pattern: "^#[0-9a-fA-F]{6}$" };
const vectorIndexSchema = {
  type: "integer",
  minimum: 1,
  maximum: BATCH_CONTRACT.limits.vectorItems
};
const vectorPathSchema = {
  type: "array",
  minItems: 1,
  maxItems: BATCH_CONTRACT.limits.vectorDepth,
  items: vectorIndexSchema
};
const groupPathSchema = {
  type: "array",
  minItems: 0,
  maxItems: BATCH_CONTRACT.limits.vectorDepth - 1,
  items: vectorIndexSchema
};
const opacitySchema = { type: "number", minimum: 0, maximum: 100 };
const strokeWidthSchema = { type: "number", minimum: 0, maximum: BATCH_CONTRACT.strokeWidth };
const trackingSchema = {
  type: "number",
  minimum: BATCH_CONTRACT.textTracking.min,
  maximum: BATCH_CONTRACT.textTracking.max
};
const justifySchema = { type: "string", enum: [...TEXT_JUSTIFICATIONS] };
const roundnessSchema = { type: "number", minimum: 0, maximum: BATCH_CONTRACT.geometryCoordinate };
function namedKeyArraySchema(valueSchema: Record<string, unknown>) {
  return {
    type: "array",
    minItems: 1,
    maxItems: PLAN_LIMITS.keys,
    items: objectSchema({
      frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      value: valueSchema,
      ease: { enum: NAMED_EASE_CLASSES }
    })
  };
}
const colorKeysSchema = namedKeyArraySchema(colorSchema);
function trimValueSchema(min: number, max: number) {
  const num = { type: "number", minimum: min, maximum: max };
  return { oneOf: [num, namedKeyArraySchema(num)] };
}
const trimPatchSchema = {
  ...objectSchema(
    {
      start: trimValueSchema(0, 100),
      end: trimValueSchema(0, 100),
      offset: trimValueSchema(-BATCH_CONTRACT.trimOffset, BATCH_CONTRACT.trimOffset)
    },
    ["start", "end", "offset"]
  ),
  minProperties: 1
};
// D29: one parameter value, in the plan's optional-value form. Per-type names,
// kinds and bounds are enforced by the shared contract check in planProblem.
const shapeModifierValueSchema = {
  oneOf: [
    { type: "number", minimum: -BATCH_CONTRACT.shapeAngle, maximum: BATCH_CONTRACT.shapeAngle },
    vectorSchema(2, -BATCH_CONTRACT.geometryCoordinate, BATCH_CONTRACT.geometryCoordinate),
    { type: "string", minLength: 1, maxLength: 64 },
    namedKeyArraySchema({
      type: "number",
      minimum: -BATCH_CONTRACT.shapeAngle,
      maximum: BATCH_CONTRACT.shapeAngle
    })
  ]
};
const shapeModifierParamsSchema = {
  type: "object",
  minProperties: 0,
  maxProperties: 16,
  additionalProperties: shapeModifierValueSchema
};
const lineCapSchema = { enum: Object.keys(BATCH_CONTRACT.strokeLineCaps) };
const lineJoinSchema = { enum: Object.keys(BATCH_CONTRACT.strokeLineJoins) };
const miterLimitSchema = {
  type: "number",
  minimum: 1,
  maximum: BATCH_CONTRACT.strokeMiterLimit
};
const dashPatternSchema = {
  type: "array",
  minItems: 1,
  maxItems: BATCH_CONTRACT.strokeDashes.pairs.length,
  items: objectSchema({
    dash: trimValueSchema(0, BATCH_CONTRACT.strokeWidth),
    gap: trimValueSchema(0, BATCH_CONTRACT.strokeWidth)
  })
};
// null removes every dash; a pattern replaces the whole set (keyed slots too).
const dashesSchema = {
  oneOf: [
    { type: "null" },
    objectSchema(
      {
        pattern: dashPatternSchema,
        offset: trimValueSchema(
          -BATCH_CONTRACT.strokeDashes.offsetBound,
          BATCH_CONTRACT.strokeDashes.offsetBound
        )
      },
      ["offset"]
    )
  ]
};
function paintSchemas(op: "setFill" | "setStroke") {
  const key = op === "setFill" ? "fill" : "stroke";
  const patchFields: Record<string, unknown> = {
    color: colorSchema,
    colorKeys: colorKeysSchema,
    opacity: opacitySchema
  };
  const addFields: Record<string, unknown> = { color: colorSchema, opacity: opacitySchema };
  const addOptional = ["opacity"];
  if (op === "setStroke") {
    patchFields.width = strokeWidthSchema;
    addFields.width = strokeWidthSchema;
    patchFields.lineCap = lineCapSchema;
    patchFields.lineJoin = lineJoinSchema;
    patchFields.miterLimit = miterLimitSchema;
    patchFields.dashes = dashesSchema;
    addFields.lineCap = lineCapSchema;
    addFields.lineJoin = lineJoinSchema;
    addFields.miterLimit = miterLimitSchema;
    addFields.dashes = dashesSchema;
    addOptional.push("lineCap", "lineJoin", "miterLimit", "dashes");
  }
  return [
    objectSchema({
      op: { const: op },
      layer: targetSchema,
      vector: vectorPathSchema,
      [key]: { ...objectSchema(patchFields, Object.keys(patchFields)), minProperties: 1 }
    }),
    objectSchema({
      op: { const: op },
      layer: targetSchema,
      group: groupPathSchema,
      index: vectorIndexSchema,
      [key]: objectSchema(addFields, addOptional)
    })
  ];
}
const markerTargetSchema = {
  oneOf: [objectSchema({ comp: { const: true } }), objectSchema({ layer: targetSchema })],
  description: "{comp: true} for comp markers or {layer} for one layer's markers."
};
const markerSchema = objectSchema(
  {
    frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    comment: { type: "string", maxLength: BATCH_CONTRACT.markers.commentLength },
    duration: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    label: { type: "integer", minimum: 0, maximum: BATCH_CONTRACT.markers.labels }
  },
  ["comment", "duration", "label"]
);
const valueSchema = {
  oneOf: [
    { type: "number", minimum: -1000000, maximum: 1000000 },
    vectorSchema(2, -1000000, 1000000),
    // [x, y, z]: 3D layers only (position, anchorPoint, scale, orientation).
    vectorSchema(3, -1000000, 1000000),
    // "#RRGGBB": the lightColor option only (planProblem refuses it elsewhere).
    colorSchema
  ]
};
// D27: setProperty/setKeyframes/removeKeyframes/setKeyEase also accept the
// separated Position X/Y aliases (only while Position is separated).
const keyPropertySchema = { type: "string", enum: Object.keys(KEY_PROPERTY_ALIASES) };
// D27: per-key spatial interpolation fields (position/anchorPoint only).
const spatialKeyFields = {
  spatial: { enum: [...BATCH_CONTRACT.spatialModes] },
  inTangent: { oneOf: [vectorSchema(2, -100000, 100000), vectorSchema(3, -100000, 100000)] },
  outTangent: { oneOf: [vectorSchema(2, -100000, 100000), vectorSchema(3, -100000, 100000)] }
};
const nameSchema = stringSchema(256);
const itemNameSchema = {
  type: "string",
  minLength: 1,
  maxLength: BATCH_CONTRACT.projectHousekeeping.nameMax,
  pattern: "^[^\\u0000-\\u001f\\u007f]+$"
};
const folderTargetSchema = {
  oneOf: [targetSchema.oneOf[0], targetSchema.oneOf[1], objectSchema({ root: { const: true } })]
};
const refSchema = (targetSchema.oneOf[1]!.properties as Record<string, unknown>).ref;
const temporalSchema = {
  type: "array",
  minItems: 1,
  maxItems: 3,
  items: objectSchema({
    speed: {
      type: "number",
      minimum: -BATCH_CONTRACT.easeSpeed,
      maximum: BATCH_CONTRACT.easeSpeed
    },
    influence: { type: "number", minimum: 0.1, maximum: 100 }
  })
};
// Equal array lengths remain a runtime constraint: portable JSON Schema cannot
// compare sibling array lengths. Closed paths publish their three-point minimum.
const pointArraySchema = {
  type: "array",
  minItems: 2,
  maxItems: PLAN_LIMITS.pathVertices,
  items: vectorSchema(2, -BATCH_CONTRACT.geometryCoordinate, BATCH_CONTRACT.geometryCoordinate)
};
const effectTargetSchema = {
  oneOf: [
    objectSchema({ ref: refSchema }),
    objectSchema({
      index: { type: "integer", minimum: 1, maximum: BATCH_CONTRACT.limits.inspectEffects },
      matchName: stringSchema(256)
    })
  ],
  description:
    "{ref} from an earlier addEffect on this layer, or {index, matchName} from inspection."
};
const effectBound = BATCH_CONTRACT.effects.valueBound;
const effectValueSchema = {
  oneOf: [
    { type: "number", minimum: -effectBound, maximum: effectBound },
    { type: "boolean" },
    { type: "string", minLength: 1, maxLength: 256, description: "#RRGGBB or a dropdown item" },
    {
      type: "array",
      minItems: 2,
      maxItems: 3,
      items: { type: "number", minimum: -effectBound, maximum: effectBound }
    },
    targetSchema.oneOf[0],
    targetSchema.oneOf[1],
    {
      type: "object",
      properties: { self: { const: true } },
      required: ["self"],
      additionalProperties: false
    },
    { type: "null" }
  ]
};
const effectParamsSchema = {
  type: "object",
  maxProperties: BATCH_CONTRACT.limits.effectParams,
  additionalProperties: effectValueSchema,
  description: "Parameter matchName or exact name -> value, written in this order."
};
const maskTargetSchema = {
  oneOf: [
    objectSchema({ ref: refSchema }),
    objectSchema({
      index: { type: "integer", minimum: 1, maximum: BATCH_CONTRACT.limits.inspectMasks }
    })
  ],
  description: "{ref} from an earlier addMask on this layer, or 1-based {index} from inspection."
};
const maskCoord = BATCH_CONTRACT.geometryCoordinate;
const maskBoxSchema = objectSchema({
  x: { type: "number", minimum: -maskCoord, maximum: maskCoord },
  y: { type: "number", minimum: -maskCoord, maximum: maskCoord },
  width: { type: "number", exclusiveMinimum: 0, maximum: maskCoord * 2 },
  height: { type: "number", exclusiveMinimum: 0, maximum: maskCoord * 2 }
});
const maskPointArraySchema = {
  type: "array",
  minItems: BATCH_CONTRACT.masks.minVertices,
  maxItems: BATCH_CONTRACT.masks.maxVertices,
  items: vectorSchema(2, -maskCoord, maskCoord)
};
const maskShapeSchema = {
  oneOf: [
    objectSchema({ rect: maskBoxSchema }),
    objectSchema({ ellipse: maskBoxSchema }),
    objectSchema({
      path: objectSchema(
        {
          vertices: maskPointArraySchema,
          inTangents: maskPointArraySchema,
          outTangents: maskPointArraySchema,
          closed: { type: "boolean" }
        },
        ["inTangents", "outTangents"]
      )
    })
  ]
};
const maskModeSchema = {
  type: "string",
  enum: Object.keys(BATCH_CONTRACT.masks.modes)
};
const maskFeatherSchema = vectorSchema(2, 0, BATCH_CONTRACT.masks.featherMax);
const maskExpansionSchema = {
  type: "number",
  minimum: -BATCH_CONTRACT.masks.expansionBound,
  maximum: BATCH_CONTRACT.masks.expansionBound
};
const maskOpacitySchema = { type: "number", minimum: 0, maximum: BATCH_CONTRACT.masks.opacityMax };
const maskSpecFields = {
  shape: maskShapeSchema,
  mode: maskModeSchema,
  inverted: { type: "boolean" },
  feather: maskFeatherSchema,
  expansion: maskExpansionSchema,
  opacity: maskOpacitySchema,
  name: stringSchema(BATCH_CONTRACT.masks.nameMax)
};
const maskSpecSchema = objectSchema(maskSpecFields, [
  "mode",
  "inverted",
  "feather",
  "expansion",
  "opacity",
  "name"
]);
const maskPatchSchema = {
  ...objectSchema(maskSpecFields, [
    "shape",
    "mode",
    "inverted",
    "feather",
    "expansion",
    "opacity",
    "name"
  ]),
  minProperties: 1
};
// D28: TextDocument style extension fields shared by createText.style,
// setTextStyle and setTextRangeStyle.
const textStylePatchFields = {
  font: nameSchema,
  size: { type: "number", minimum: 1, maximum: 1296 },
  fill: colorSchema,
  tracking: trackingSchema,
  justify: justifySchema,
  leading: { type: "number", minimum: 0, maximum: BATCH_CONTRACT.textStyleBounds.leadingMax },
  allCaps: { type: "boolean" },
  smallCaps: { type: "boolean" },
  baselineShift: {
    type: "number",
    minimum: -BATCH_CONTRACT.textStyleBounds.baselineShiftBound,
    maximum: BATCH_CONTRACT.textStyleBounds.baselineShiftBound
  },
  applyStroke: { type: "boolean" },
  strokeColor: colorSchema,
  strokeWidth: {
    type: "number",
    minimum: 0,
    maximum: BATCH_CONTRACT.textStyleBounds.strokeWidthMax
  },
  strokeOverFill: { type: "boolean" }
};
const textStylePatchOptional = Object.keys(textStylePatchFields).filter(
  (key) => !["font", "size", "fill"].includes(key)
);
// D28: animator properties and range selector schemas.
const animatorPropertiesSchema = {
  ...objectSchema(
    {
      opacity: { type: "number", minimum: 0, maximum: BATCH_CONTRACT.textAnimators.opacityMax },
      position: vectorSchema(
        2,
        -BATCH_CONTRACT.textAnimators.positionBound,
        BATCH_CONTRACT.textAnimators.positionBound
      ),
      scale: vectorSchema(
        2,
        -BATCH_CONTRACT.textAnimators.scaleMax,
        BATCH_CONTRACT.textAnimators.scaleMax
      ),
      rotation: {
        type: "number",
        minimum: -BATCH_CONTRACT.textAnimators.rotationBound,
        maximum: BATCH_CONTRACT.textAnimators.rotationBound
      },
      blur: vectorSchema(2, 0, BATCH_CONTRACT.textAnimators.blurMax),
      fillColor: colorSchema,
      tracking: {
        type: "number",
        minimum: -BATCH_CONTRACT.textAnimators.trackingBound,
        maximum: BATCH_CONTRACT.textAnimators.trackingBound
      }
    },
    Object.keys(BATCH_CONTRACT.textAnimators.props)
  ),
  minProperties: 1
};
const selectorValueSchema = {
  oneOf: [
    {
      type: "number",
      minimum: -BATCH_CONTRACT.textAnimators.percentBound,
      maximum: BATCH_CONTRACT.textAnimators.percentBound
    },
    namedKeyArraySchema({
      type: "number",
      minimum: -BATCH_CONTRACT.textAnimators.percentBound,
      maximum: BATCH_CONTRACT.textAnimators.percentBound
    })
  ]
};
const selectorPatchFields = {
  basedOn: { enum: Object.keys(BATCH_CONTRACT.textAnimators.basedOnByName) },
  shape: { enum: Object.keys(BATCH_CONTRACT.textAnimators.shapesByName) },
  start: selectorValueSchema,
  end: selectorValueSchema,
  offset: selectorValueSchema
};
const expressionSelectorFields = {
  expression: stringSchema(EXPRESSION_CONTRACT.maxLength),
  basedOn: selectorPatchFields.basedOn
};
const animatorTargetSchema = {
  oneOf: [
    objectSchema({ ref: refSchema }),
    objectSchema({
      index: {
        type: "integer",
        minimum: 1,
        maximum: BATCH_CONTRACT.limits.inspectTextAnimators
      }
    })
  ],
  description:
    "{ref} from an earlier addTextAnimator on this layer, or 1-based {index} from inspection."
};

const operationSchemas = [
  objectSchema(
    {
      op: { const: "createText" },
      ref: refSchema,
      name: nameSchema,
      text: stringSchema(PLAN_LIMITS.textLength),
      style: objectSchema(textStylePatchFields, textStylePatchOptional),
      position: vectorSchema(2, -100000, 100000),
      box: objectSchema({
        width: { type: "number", minimum: 1, maximum: 30000 },
        height: { type: "number", minimum: 1, maximum: 30000 }
      })
    },
    ["name", "box"]
  ),
  objectSchema(
    {
      op: { const: "createShape" },
      ref: refSchema,
      name: nameSchema,
      shape: { const: "rect" },
      size: vectorSchema(2, 1, 32000),
      roundness: roundnessSchema,
      fill: colorSchema,
      position: vectorSchema(2, -100000, 100000)
    },
    ["name", "roundness"]
  ),
  objectSchema(
    {
      op: { const: "createShape" },
      ref: refSchema,
      name: nameSchema,
      shape: { const: "ellipse" },
      size: vectorSchema(2, 1, 32000),
      fill: colorSchema,
      position: vectorSchema(2, -100000, 100000)
    },
    ["name"]
  ),
  objectSchema(
    {
      op: { const: "createShape" },
      ref: refSchema,
      name: nameSchema,
      shape: { const: "polygon" },
      points: { type: "integer", minimum: 3, maximum: PLAN_LIMITS.polygonPoints },
      radius: { type: "number", minimum: 1, maximum: BATCH_CONTRACT.geometryCoordinate },
      fill: colorSchema,
      position: vectorSchema(2, -100000, 100000)
    },
    ["name"]
  ),
  objectSchema(
    {
      op: { const: "createShape" },
      ref: refSchema,
      name: nameSchema,
      shape: { const: "star" },
      points: { type: "integer", minimum: 3, maximum: PLAN_LIMITS.polygonPoints },
      outerRadius: { type: "number", minimum: 1, maximum: BATCH_CONTRACT.geometryCoordinate },
      innerRadius: { type: "number", minimum: 1, maximum: BATCH_CONTRACT.geometryCoordinate },
      outerRoundness: {
        type: "number",
        minimum: 0,
        maximum: BATCH_CONTRACT.shapeGeometry.roundnessPercentMax
      },
      innerRoundness: {
        type: "number",
        minimum: 0,
        maximum: BATCH_CONTRACT.shapeGeometry.roundnessPercentMax
      },
      rotation: {
        type: "number",
        minimum: -BATCH_CONTRACT.shapeAngle,
        maximum: BATCH_CONTRACT.shapeAngle
      },
      fill: colorSchema,
      position: vectorSchema(2, -100000, 100000)
    },
    ["name", "outerRoundness", "innerRoundness", "rotation"]
  ),
  objectSchema(
    {
      op: { const: "createShape" },
      ref: refSchema,
      name: nameSchema,
      shape: { const: "path" },
      geometry: {
        oneOf: [
          objectSchema({
            vertices: { ...pointArraySchema, minItems: 3 },
            inTangents: { ...pointArraySchema, minItems: 3 },
            outTangents: { ...pointArraySchema, minItems: 3 },
            closed: { const: true }
          }),
          objectSchema({
            vertices: pointArraySchema,
            inTangents: pointArraySchema,
            outTangents: pointArraySchema,
            closed: { const: false }
          })
        ]
      },
      contours: {
        type: "array",
        minItems: BATCH_CONTRACT.limits.pathContoursMin,
        maxItems: BATCH_CONTRACT.limits.pathContoursMax,
        items: { type: "object" }
      },
      fillRule: { type: "string", enum: ["nonZero", "evenOdd"] },
      fill: colorSchema,
      position: vectorSchema(2, -100000, 100000)
    },
    ["name", "geometry", "contours", "fillRule"]
  ),
  objectSchema(
    {
      op: { const: "createNull" },
      ref: refSchema,
      name: nameSchema,
      position: vectorSchema(2, -100000, 100000)
    },
    ["name"]
  ),
  objectSchema(
    {
      op: { const: "createSolid" },
      ref: refSchema,
      name: nameSchema,
      size: {
        ...vectorSchema(2, 4, 30000),
        items: { type: "integer", minimum: 4, maximum: 30000 }
      },
      fill: colorSchema,
      position: vectorSchema(2, -100000, 100000)
    },
    ["name"]
  ),
  objectSchema(
    {
      op: { const: "createImage" },
      ref: refSchema,
      name: nameSchema,
      file: {
        type: "string",
        maxLength: BATCH_CONTRACT.imageFile.maxLength,
        pattern: BATCH_CONTRACT.imageFile.pattern
      },
      position: vectorSchema(2, -100000, 100000),
      size: vectorSchema(2, 1, 32000),
      like: {
        oneOf: [
          ...targetSchema.oneOf,
          objectSchema({
            compId: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
            id: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
          })
        ]
      }
    },
    ["name", "position", "size", "like"]
  ),
  objectSchema({ op: { const: "createAdjustment" }, ref: refSchema, name: nameSchema }, ["name"]),
  objectSchema(
    {
      op: { const: "createCamera" },
      ref: refSchema,
      name: nameSchema,
      position: vectorSchema(3, -100000, 100000),
      pointOfInterest: vectorSchema(3, -100000, 100000),
      zoom: { type: "number", minimum: 1, maximum: 1000000 },
      oneNode: { type: "boolean" }
    },
    ["name", "position", "pointOfInterest", "zoom", "oneNode"]
  ),
  objectSchema(
    {
      op: { const: "createLight" },
      ref: refSchema,
      name: nameSchema,
      type: { enum: Object.keys(BATCH_CONTRACT.lightTypes) },
      position: vectorSchema(3, -100000, 100000),
      pointOfInterest: vectorSchema(3, -100000, 100000),
      intensity: { type: "number", minimum: -100000, maximum: 100000 },
      color: colorSchema
    },
    ["name", "position", "pointOfInterest", "intensity", "color"]
  ),
  objectSchema(
    {
      op: { const: "placeComp" },
      ref: refSchema,
      comp: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      name: nameSchema,
      position: vectorSchema(2, -100000, 100000),
      startFrame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      above: targetSchema
    },
    ["name", "position", "startFrame", "above"]
  ),
  objectSchema({
    op: { const: "setProperty" },
    layer: targetSchema,
    property: keyPropertySchema,
    value: valueSchema
  }),
  objectSchema(
    {
      op: { const: "setKeyframes" },
      layer: targetSchema,
      property: keyPropertySchema,
      keys: {
        type: "array",
        minItems: 1,
        maxItems: PLAN_LIMITS.keys,
        items: {
          oneOf: [
            objectSchema(
              {
                frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
                value: valueSchema,
                ease: { enum: NAMED_EASE_CLASSES },
                ...spatialKeyFields
              },
              // The ease may be omitted on hold-only options (compiles to hold).
              ["ease", "spatial", "inTangent", "outTangent"]
            ),
            objectSchema(
              {
                frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
                value: valueSchema,
                ease: { const: "custom" },
                incoming: temporalSchema,
                outgoing: temporalSchema,
                ...spatialKeyFields
              },
              ["spatial", "inTangent", "outTangent"]
            )
          ]
        }
      },
      replace: { type: "boolean" }
    },
    ["replace"]
  ),
  objectSchema({
    op: { const: "removeKeyframes" },
    layer: targetSchema,
    property: keyPropertySchema,
    frames: {
      type: "array",
      minItems: 1,
      maxItems: PLAN_LIMITS.keys,
      items: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
    }
  }),
  objectSchema(
    {
      op: { const: "setParent" },
      layer: targetSchema,
      parent: { oneOf: [targetSchema, { type: "null" }] },
      keep: { enum: ["world", "values"] }
    },
    ["keep"]
  ),
  objectSchema(
    {
      op: { const: "centerAnchor" },
      layer: targetSchema,
      frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
    },
    ["frame"]
  ),
  objectSchema({ op: { const: "delete" }, layer: targetSchema }),
  objectSchema({
    op: { const: "setText" },
    layer: targetSchema,
    text: { type: "string", maxLength: PLAN_LIMITS.textLength, pattern: "^[^\\u0000]*$" }
  }),
  objectSchema({
    op: { const: "setTextStyle" },
    layer: targetSchema,
    style: {
      ...objectSchema(textStylePatchFields, Object.keys(textStylePatchFields)),
      minProperties: 1
    }
  }),
  objectSchema(
    {
      op: { const: "rename" },
      layer: targetSchema,
      name: nameSchema,
      expressions: { const: "keep" }
    },
    ["expressions"]
  ),
  objectSchema({
    op: { const: "setOrder" },
    layer: targetSchema,
    index: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
  }),
  objectSchema({
    op: { const: "setTiming" },
    layer: targetSchema,
    timing: {
      ...objectSchema(
        Object.fromEntries(
          ["inFrame", "outFrame", "startFrame"].map((key) => [
            key,
            {
              type: "integer",
              minimum: -Number.MAX_SAFE_INTEGER,
              maximum: Number.MAX_SAFE_INTEGER
            }
          ])
        ),
        ["inFrame", "outFrame", "startFrame"]
      ),
      minProperties: 1
    }
  }),
  objectSchema(
    { op: { const: "duplicate" }, layer: targetSchema, ref: refSchema, name: nameSchema },
    ["name"]
  ),
  ...paintSchemas("setFill"),
  ...paintSchemas("setStroke"),
  objectSchema({
    op: { const: "setRoundness" },
    layer: targetSchema,
    vector: vectorPathSchema,
    roundness: roundnessSchema
  }),
  objectSchema({
    op: { const: "setTrimPaths" },
    layer: targetSchema,
    vector: vectorPathSchema,
    trim: trimPatchSchema
  }),
  objectSchema({
    op: { const: "setTrimPaths" },
    layer: targetSchema,
    group: groupPathSchema,
    index: vectorIndexSchema,
    trim: trimPatchSchema
  }),
  objectSchema(
    {
      op: { const: "addShapeModifier" },
      layer: targetSchema,
      type: { type: "string", enum: [...SHAPE_MODIFIER_TYPES] },
      params: shapeModifierParamsSchema,
      group: groupPathSchema
    },
    ["params", "group"]
  ),
  objectSchema({
    op: { const: "setShapeModifier" },
    layer: targetSchema,
    modifier: vectorPathSchema,
    type: { type: "string", enum: [...SHAPE_MODIFIER_TYPES] },
    params: { ...shapeModifierParamsSchema, minProperties: 1 }
  }),
  objectSchema({
    op: { const: "removeShapeModifier" },
    layer: targetSchema,
    modifier: vectorPathSchema
  }),
  objectSchema(
    {
      op: { const: "createComp" },
      ref: refSchema,
      name: nameSchema,
      size: {
        ...vectorSchema(2, 4, 30000),
        items: { type: "integer", minimum: 4, maximum: 30000 }
      },
      frameRate: { type: "number", minimum: 1, maximum: 999 },
      // Runtime also requires durationFrames / frameRate <= 120 seconds.
      durationFrames: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      pixelAspect: { type: "number", minimum: 0.01, maximum: 100 },
      background: colorSchema
    },
    ["name", "pixelAspect", "background"]
  ),
  objectSchema({
    op: { const: "setCompSettings" },
    patch: {
      ...objectSchema(
        {
          size: {
            ...vectorSchema(
              2,
              BATCH_CONTRACT.compSettings.sizeMin,
              BATCH_CONTRACT.compSettings.sizeMax
            ),
            items: {
              type: "integer",
              minimum: BATCH_CONTRACT.compSettings.sizeMin,
              maximum: BATCH_CONTRACT.compSettings.sizeMax
            }
          },
          pixelAspect: {
            type: "number",
            minimum: BATCH_CONTRACT.compSettings.pixelAspectMin,
            maximum: BATCH_CONTRACT.compSettings.pixelAspectMax
          },
          frameRate: {
            type: "number",
            minimum: BATCH_CONTRACT.compSettings.frameRateMin,
            maximum: BATCH_CONTRACT.compSettings.frameRateMax
          },
          // Runtime also requires durationFrames / frameRate <= 10800 seconds.
          durationFrames: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
          background: colorSchema,
          workArea: objectSchema({
            startFrame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
            endFrame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
          }),
          motionBlur: { type: "boolean" },
          shutterAngle: {
            type: "number",
            minimum: BATCH_CONTRACT.compSettings.shutterAngleMin,
            maximum: BATCH_CONTRACT.compSettings.shutterAngleMax
          },
          shutterPhase: {
            type: "number",
            minimum: BATCH_CONTRACT.compSettings.shutterPhaseMin,
            maximum: BATCH_CONTRACT.compSettings.shutterPhaseMax
          }
        },
        [
          "size",
          "pixelAspect",
          "frameRate",
          "durationFrames",
          "background",
          "workArea",
          "motionBlur",
          "shutterAngle",
          "shutterPhase"
        ]
      ),
      minProperties: 1
    }
  }),
  objectSchema(
    {
      op: { const: "precompose" },
      layers: { type: "array", minItems: 1, maxItems: 1000, items: targetSchema },
      ref: refSchema,
      name: nameSchema,
      moveAttributes: { type: "boolean" }
    },
    ["name", "moveAttributes"]
  ),
  objectSchema({
    op: { const: "offsetKeys" },
    layer: targetSchema.oneOf[0],
    frames: {
      type: "integer",
      minimum: -Number.MAX_SAFE_INTEGER,
      maximum: Number.MAX_SAFE_INTEGER,
      not: { const: 0 }
    }
  }),
  objectSchema({
    op: { const: "scaleKeyTiming" },
    layer: targetSchema.oneOf[0],
    factor: {
      type: "number",
      minimum: BATCH_CONTRACT.timeFactor.min,
      maximum: BATCH_CONTRACT.timeFactor.max,
      not: { const: 1 }
    },
    anchorFrame: {
      type: "integer",
      minimum: -Number.MAX_SAFE_INTEGER,
      maximum: Number.MAX_SAFE_INTEGER
    }
  }),
  objectSchema(
    {
      op: { const: "addEffect" },
      layer: targetSchema,
      effect: stringSchema(256),
      effectRef: refSchema,
      name: nameSchema,
      params: effectParamsSchema,
      outputCycle: {
        type: "array",
        minItems: OUTPUT_CYCLE_LIMITS.min,
        maxItems: OUTPUT_CYCLE_LIMITS.max,
        items: objectSchema(
          {
            pos: { type: "number", minimum: 0, maximum: 1 },
            color: colorSchema,
            alpha: { type: "number", minimum: 0, maximum: 1 }
          },
          ["alpha"]
        )
      }
    },
    ["effectRef", "name", "params", "outputCycle"]
  ),
  objectSchema({
    op: { const: "setEffectParams" },
    layer: targetSchema,
    effect: effectTargetSchema,
    params: { ...effectParamsSchema, minProperties: 1 }
  }),
  objectSchema({
    op: { const: "setEffectKeys" },
    layer: targetSchema,
    effect: effectTargetSchema,
    param: stringSchema(256),
    keys: {
      type: "array",
      minItems: 1,
      maxItems: PLAN_LIMITS.keys,
      items: {
        oneOf: [
          objectSchema({
            frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
            value: { oneOf: effectValueSchema.oneOf.slice(0, 4) },
            ease: { enum: NAMED_EASE_CLASSES }
          }),
          // D27: custom eases carry one descriptor per side; the host
          // replicates it across AE's per-key ease-array length.
          objectSchema({
            frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
            value: { oneOf: effectValueSchema.oneOf.slice(0, 4) },
            ease: { const: "custom" },
            incoming: { ...temporalSchema, maxItems: 1 },
            outgoing: { ...temporalSchema, maxItems: 1 }
          })
        ]
      }
    }
  }),
  objectSchema({ op: { const: "removeEffect" }, layer: targetSchema, effect: effectTargetSchema }),
  objectSchema({
    op: { const: "setEffectEnabled" },
    layer: targetSchema,
    effect: effectTargetSchema,
    enabled: { type: "boolean" }
  }),
  objectSchema({
    op: { const: "setEffectOrder" },
    layer: targetSchema,
    effect: effectTargetSchema,
    index: { type: "integer", minimum: 1, maximum: BATCH_CONTRACT.limits.inspectEffects }
  }),
  objectSchema({ op: { const: "applyPreset" }, layer: targetSchema, file: stringSchema(260) }),
  objectSchema(
    {
      op: { const: "setExpression" },
      layer: targetSchema,
      effect: effectTargetSchema,
      vector: vectorPathSchema,
      mask: maskTargetSchema,
      property: stringSchema(256),
      expression: {
        oneOf: [stringSchema(EXPRESSION_CONTRACT.maxLength), { type: "null" }]
      }
    },
    ["effect", "vector", "mask"]
  ),
  objectSchema({
    op: { const: "setBlendMode" },
    layer: targetSchema,
    mode: { type: "string", enum: Object.keys(BATCH_CONTRACT.blendModes) }
  }),
  objectSchema({
    op: { const: "setLayerEnabled" },
    layer: targetSchema,
    enabled: { type: "boolean" }
  }),
  objectSchema({
    op: { const: "setGuideLayer" },
    layer: targetSchema,
    guide: { type: "boolean" }
  }),
  objectSchema({
    op: { const: "setLayerSwitches" },
    layer: targetSchema,
    switches: {
      type: "object",
      minProperties: 1,
      properties: {
        motionBlur: { type: "boolean" },
        shy: { type: "boolean" },
        locked: { type: "boolean" },
        solo: { type: "boolean" },
        collapseTransformation: { type: "boolean" },
        adjustmentLayer: { type: "boolean" },
        threeD: { type: "boolean" },
        quality: { type: "string", enum: Object.keys(BATCH_CONTRACT.layerQualities) },
        label: { type: "integer", minimum: 0, maximum: BATCH_CONTRACT.layerSwitches.labelMax }
      },
      additionalProperties: false
    }
  }),
  objectSchema({
    op: { const: "setTrackMatte" },
    layer: targetSchema,
    matte: targetSchema,
    type: { type: "string", enum: Object.keys(BATCH_CONTRACT.matteTypes) }
  }),
  objectSchema({ op: { const: "setTrackMatte" }, layer: targetSchema, matte: { type: "null" } }),
  objectSchema(
    {
      op: { const: "setLayerStyle" },
      layer: targetSchema,
      style: { type: "string", enum: Object.keys(BATCH_CONTRACT.layerStyles.writable) },
      enabled: { type: "boolean" },
      color: colorSchema,
      position: { type: "string", enum: Object.keys(BATCH_CONTRACT.layerStyles.strokePositions) },
      reverse: { type: "boolean" },
      // D31: one schema covers every style, so numeric params validate against
      // the widest native bounds across styles (LAYER_STYLE_FIELD_BOUNDS); each
      // style's own bounds are enforced per style in the batch validation and
      // the ES3 host (e.g. satin distance 1-250 vs dropShadow 0-30000).
      ...Object.fromEntries(
        Object.entries(LAYER_STYLE_FIELD_BOUNDS).map(([key, bound]) => [
          key,
          { type: "number", minimum: bound.min, maximum: bound.max }
        ])
      ),
      // D31: accepted by the schema only so gradientOverlay can refuse it
      // with UNSUPPORTED; never compiled into a batch.
      colors: { type: "array", maxItems: 64, items: { type: "object" } }
    },
    [
      "enabled",
      "color",
      "opacity",
      "size",
      "position",
      "angle",
      "distance",
      "choke",
      "spread",
      "noise",
      "depth",
      "softness",
      "highlightOpacity",
      "shadowOpacity",
      "scale",
      "reverse",
      "colors"
    ]
  ),
  objectSchema(
    {
      op: { const: "addMarkers" },
      target: markerTargetSchema,
      markers: {
        type: "array",
        minItems: 1,
        maxItems: BATCH_CONTRACT.markers.perOperation,
        items: markerSchema
      },
      replaceOwned: { type: "boolean" }
    },
    ["replaceOwned"]
  ),
  objectSchema({ op: { const: "removeOwnedMarkers" }, target: markerTargetSchema }),
  objectSchema(
    {
      op: { const: "ownerAction" },
      action: { type: "string", minLength: 1, maxLength: 64 },
      targets: {
        type: "array",
        minItems: 1,
        maxItems: 1000,
        items: targetSchema.oneOf[0]
      },
      ref: refSchema,
      name: nameSchema,
      params: {
        type: "object",
        additionalProperties: {
          oneOf: [{ type: "number" }, { type: "boolean" }, { type: "string" }]
        }
      }
    },
    ["ref", "name", "params"]
  ),
  objectSchema(
    {
      op: { const: "copyAnimation" },
      from: {
        oneOf: [
          ...targetSchema.oneOf,
          objectSchema({
            compId: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
            id: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
          })
        ]
      },
      to: {
        oneOf: [
          {
            type: "array",
            minItems: 1,
            maxItems: BATCH_CONTRACT.copyLimits.maxTargets,
            items: {
              oneOf: [
                ...targetSchema.oneOf,
                objectSchema({
                  compId: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
                  id: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
                })
              ]
            }
          },
          objectSchema({
            comps: {
              type: "array",
              minItems: 1,
              maxItems: BATCH_CONTRACT.copyLimits.maxComps,
              items: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
            },
            match: nameSchema
          })
        ]
      },
      properties: {
        type: "array",
        minItems: 1,
        maxItems: BATCH_CONTRACT.copyLimits.maxProperties,
        items: stringSchema(512)
      },
      timing: { type: "boolean" },
      expressions: { type: "boolean" }
    },
    ["properties", "timing", "expressions"]
  ),
  objectSchema(
    {
      op: { const: "copyEffects" },
      from: {
        oneOf: [
          ...targetSchema.oneOf,
          objectSchema({
            compId: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
            id: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
          })
        ]
      },
      to: {
        oneOf: [
          {
            type: "array",
            minItems: 1,
            maxItems: BATCH_CONTRACT.copyLimits.maxTargets,
            items: {
              oneOf: [
                ...targetSchema.oneOf,
                objectSchema({
                  compId: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
                  id: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
                })
              ]
            }
          },
          objectSchema({
            comps: {
              type: "array",
              minItems: 1,
              maxItems: BATCH_CONTRACT.copyLimits.maxComps,
              items: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
            },
            match: nameSchema
          })
        ]
      },
      effects: {
        type: "array",
        minItems: 1,
        maxItems: BATCH_CONTRACT.limits.inspectEffects,
        items: {
          oneOf: [
            { type: "integer", minimum: 1, maximum: BATCH_CONTRACT.limits.inspectEffects },
            nameSchema
          ]
        }
      },
      keys: { type: "boolean" },
      replace: { type: "boolean" }
    },
    ["effects", "keys", "replace"]
  ),
  objectSchema(
    {
      op: { const: "recolor" },
      map: {
        type: "object",
        minProperties: 1,
        maxProperties: BATCH_CONTRACT.recolorLimits.maxPairs,
        additionalProperties: colorSchema
      },
      comps: {
        type: "array",
        minItems: 1,
        maxItems: BATCH_CONTRACT.recolorLimits.maxComps,
        items: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
      },
      skipComps: {
        type: "array",
        minItems: 1,
        maxItems: BATCH_CONTRACT.recolorLimits.maxComps,
        items: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
      },
      layers: {
        type: "array",
        minItems: 1,
        maxItems: BATCH_CONTRACT.recolorLimits.maxLayers,
        items: {
          oneOf: [
            ...targetSchema.oneOf,
            objectSchema({
              compId: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
              id: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
            })
          ]
        }
      }
    },
    ["comps", "skipComps", "layers"]
  ),
  objectSchema(
    {
      op: { const: "fitFont" },
      layers: {
        type: "array",
        minItems: 1,
        maxItems: BATCH_CONTRACT.fitFontLimits.maxLayers,
        items: targetSchema
      },
      font: nameSchema,
      keep: { enum: ["width", "size"] },
      respace: { type: "boolean" },
      frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
    },
    ["keep", "respace", "frame"]
  ),
  objectSchema(
    {
      op: { const: "addMask" },
      layer: targetSchema,
      ref: refSchema,
      mask: maskSpecSchema
    },
    ["ref"]
  ),
  objectSchema({
    op: { const: "setMask" },
    layer: targetSchema,
    mask: maskTargetSchema,
    patch: maskPatchSchema
  }),
  objectSchema({
    op: { const: "setMaskKeys" },
    layer: targetSchema,
    mask: maskTargetSchema,
    property: { type: "string", enum: [...BATCH_CONTRACT.masks.keyProperties] },
    keys: {
      type: "array",
      minItems: 1,
      maxItems: PLAN_LIMITS.keys,
      items: objectSchema(
        {
          frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
          value: {
            oneOf: [maskShapeSchema, maskFeatherSchema, maskExpansionSchema]
          },
          ease: { enum: NAMED_EASE_CLASSES }
        },
        ["ease"]
      )
    }
  }),
  objectSchema({
    op: { const: "removeMask" },
    layer: targetSchema,
    mask: maskTargetSchema
  }),
  objectSchema(
    {
      op: { const: "align" },
      layers: {
        type: "array",
        minItems: 1,
        maxItems: BATCH_CONTRACT.layout.maxLayers,
        items: targetSchema
      },
      to: { enum: [...BATCH_CONTRACT.layout.alignTargets] },
      x: { enum: [...BATCH_CONTRACT.layout.alignX] },
      y: { enum: [...BATCH_CONTRACT.layout.alignY] },
      frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
    },
    ["x", "y", "frame"]
  ),
  objectSchema(
    {
      op: { const: "distribute" },
      layers: {
        type: "array",
        minItems: BATCH_CONTRACT.layout.minDistribute,
        maxItems: BATCH_CONTRACT.layout.maxLayers,
        items: targetSchema
      },
      axis: { enum: [...BATCH_CONTRACT.layout.axes] },
      by: { enum: [...BATCH_CONTRACT.layout.distributeBy] },
      frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
    },
    ["by", "frame"]
  ),
  objectSchema(
    {
      op: { const: "createFolder" },
      ref: refSchema,
      name: itemNameSchema,
      parent: folderTargetSchema
    },
    ["parent"]
  ),
  objectSchema({
    op: { const: "moveItems" },
    items: {
      type: "array",
      minItems: 1,
      maxItems: BATCH_CONTRACT.limits.moveItems,
      items: targetSchema
    },
    to: folderTargetSchema
  }),
  objectSchema(
    {
      op: { const: "renameItem" },
      item: targetSchema,
      name: itemNameSchema,
      expressions: { const: "keep" }
    },
    ["expressions"]
  ),
  // Stage 17 item 4 (D27): transform control. setKeyEase frames omitted = every key.
  objectSchema(
    {
      op: { const: "setKeyEase" },
      layer: targetSchema,
      property: keyPropertySchema,
      frames: {
        type: "array",
        minItems: 1,
        maxItems: PLAN_LIMITS.keys,
        items: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
      },
      ease: { enum: NAMED_EASE_CLASSES }
    },
    // The ease may be omitted on hold-only options (compiles to hold).
    ["frames", "ease"]
  ),
  objectSchema(
    {
      op: { const: "setKeyEase" },
      layer: targetSchema,
      property: keyPropertySchema,
      frames: {
        type: "array",
        minItems: 1,
        maxItems: PLAN_LIMITS.keys,
        items: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
      },
      ease: { const: "custom" },
      incoming: temporalSchema,
      outgoing: temporalSchema
    },
    ["frames"]
  ),
  objectSchema({
    op: { const: "setSeparateDimensions" },
    layer: targetSchema,
    separate: { type: "boolean" }
  }),
  objectSchema({
    op: { const: "setAutoOrient" },
    layer: targetSchema,
    mode: { enum: Object.keys(BATCH_CONTRACT.autoOrient) }
  }),
  // Stage 17 item 5 (D28): text animators, Source Text keys, per-range styles.
  objectSchema(
    {
      op: { const: "addTextAnimator" },
      layer: targetSchema,
      ref: refSchema,
      name: nameSchema,
      properties: animatorPropertiesSchema,
      // The first form is the range selector; the second needs expressions enabled.
      selector: {
        oneOf: [
          objectSchema(selectorPatchFields, Object.keys(selectorPatchFields)),
          objectSchema(expressionSelectorFields, ["basedOn"])
        ]
      }
    },
    ["ref", "name", "selector"]
  ),
  objectSchema({
    op: { const: "removeTextAnimator" },
    layer: targetSchema,
    animator: animatorTargetSchema
  }),
  objectSchema(
    {
      op: { const: "setTextAnimatorSelector" },
      layer: targetSchema,
      animator: animatorTargetSchema,
      selector: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      patch: {
        ...objectSchema(selectorPatchFields, Object.keys(selectorPatchFields)),
        minProperties: 1
      }
    },
    ["selector"]
  ),
  objectSchema({
    op: { const: "setTextKeys" },
    layer: targetSchema,
    keys: {
      type: "array",
      minItems: 1,
      maxItems: PLAN_LIMITS.keys,
      items: objectSchema({
        frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        text: { type: "string", maxLength: PLAN_LIMITS.textLength, pattern: "^[^\\u0000]*$" }
      })
    }
  }),
  objectSchema({
    op: { const: "setTextRangeStyle" },
    layer: targetSchema,
    start: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    length: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    style: {
      ...objectSchema(
        Object.fromEntries(
          Object.entries(textStylePatchFields).filter(
            ([key]) => !["font", "justify", "leading"].includes(key)
          )
        ),
        Object.keys(textStylePatchFields).filter(
          (key) => !["font", "justify", "leading"].includes(key)
        )
      ),
      minProperties: 1
    }
  }),
  objectSchema(
    {
      op: { const: "setTimeRemap" },
      layer: targetSchema,
      enabled: { type: "boolean" },
      keys: {
        type: "array",
        minItems: 1,
        maxItems: PLAN_LIMITS.keys,
        items: objectSchema(
          {
            frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
            sourceFrame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
            ease: { type: "string", enum: [...BATCH_CONTRACT.timeOps.interpolations] }
          },
          ["ease"]
        )
      }
    },
    ["keys"]
  ),
  objectSchema({
    op: { const: "freezeFrame" },
    layer: targetSchema,
    frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
  }),
  objectSchema({
    op: { const: "setTimeStretch" },
    layer: targetSchema,
    percent: {
      type: "number",
      minimum: -BATCH_CONTRACT.timeOps.stretchMax,
      maximum: BATCH_CONTRACT.timeOps.stretchMax
    }
  }),
  // Stage 17 item 12 (D34): import and assets.
  objectSchema(
    {
      op: { const: "importFile" },
      ref: refSchema,
      file: {
        type: "string",
        maxLength: BATCH_CONTRACT.importFile.maxLength,
        pattern: BATCH_CONTRACT.importFile.pattern
      },
      as: { type: "string", enum: [...BATCH_CONTRACT.importFile.asValues] },
      sequence: { type: "boolean" },
      frameRate: {
        type: "number",
        minimum: BATCH_CONTRACT.importFile.frameRateMin,
        maximum: BATCH_CONTRACT.importFile.frameRateMax
      },
      folder: folderTargetSchema
    },
    ["as", "sequence", "frameRate", "folder"]
  ),
  objectSchema(
    {
      op: { const: "placeItem" },
      ref: refSchema,
      item: targetSchema,
      comp: targetSchema,
      name: nameSchema,
      position: vectorSchema(2, -100000, 100000),
      startFrame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      above: targetSchema
    },
    ["comp", "name", "position", "startFrame", "above"]
  ),
  objectSchema({
    op: { const: "copyLayers" },
    layers: {
      type: "array",
      minItems: 1,
      maxItems: BATCH_CONTRACT.copyLimits.maxTargets,
      items: objectSchema({
        compId: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
        id: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
      })
    },
    comp: targetSchema
  }),
  objectSchema(
    {
      op: { const: "duplicateComp" },
      ref: refSchema,
      comp: targetSchema.oneOf[0],
      name: nameSchema,
      nested: { type: "boolean" }
    },
    ["name", "nested"]
  ),
  objectSchema({
    op: { const: "replaceSource" },
    layer: targetSchema,
    item: targetSchema.oneOf[0]
  }),
  objectSchema(
    {
      op: { const: "replaceFootage" },
      item: targetSchema,
      file: {
        type: "string",
        maxLength: BATCH_CONTRACT.importFile.maxLength,
        pattern: BATCH_CONTRACT.importFile.pattern
      },
      sequence: { type: "boolean" }
    },
    ["sequence"]
  ),
  // Stage 17 item 15 (D35): ref is optional and names the created shape layer.
  // Kept before the macro entries so the schema order matches
  // BATCH_CONTRACT.operations keys followed by MACRO_OPERATIONS.
  objectSchema({ op: { const: "convertToShapes" }, layer: targetSchema, ref: refSchema }, ["ref"]),
  objectSchema({
    op: { const: "setShapeGeometry" },
    layer: targetSchema,
    vector: vectorPathSchema,
    geometry: { type: "object", minProperties: 1, additionalProperties: true }
  }),
  objectSchema({
    op: { const: "setGradient" },
    layer: targetSchema,
    vector: vectorPathSchema,
    gradient: { type: "object", minProperties: 1, additionalProperties: true }
  }),
  objectSchema({
    op: { const: "setGradient" },
    layer: targetSchema,
    group: groupPathSchema,
    index: { type: "integer", minimum: 1, maximum: BATCH_CONTRACT.limits.vectorItems },
    kind: { type: "string", enum: ["fill", "stroke"] },
    gradient: { type: "object", minProperties: 1, additionalProperties: true }
  }),
  objectSchema({
    op: { const: "stagger" },
    layers: {
      type: "array",
      minItems: 2,
      maxItems: 1000, // LIMITS.inspectLayers (not yet initialized here)
      items: targetSchema.oneOf[0]
    },
    stepFrames: {
      type: "integer",
      minimum: -Number.MAX_SAFE_INTEGER,
      maximum: Number.MAX_SAFE_INTEGER
    },
    order: { type: "string", enum: [...STAGGER_ORDERS] }
  }),
  objectSchema(
    {
      op: { const: "sequenceLayers" },
      layers: {
        type: "array",
        minItems: 2,
        maxItems: 1000, // LIMITS.inspectLayers (not yet initialized here)
        items: targetSchema.oneOf[0]
      },
      overlapFrames: {
        type: "integer",
        minimum: -BATCH_CONTRACT.timeOps.sequenceOverlapBound,
        maximum: BATCH_CONTRACT.timeOps.sequenceOverlapBound
      },
      startFrame: {
        type: "integer",
        minimum: -Number.MAX_SAFE_INTEGER,
        maximum: Number.MAX_SAFE_INTEGER
      }
    },
    ["overlapFrames", "startFrame"]
  ),
  // Stage 3 (PLAN 4.1): a template use, expanded by the core before validation.
  objectSchema(
    {
      op: { const: "applyTemplate" },
      template: { type: "string", pattern: TEMPLATE_ID_PATTERN.source },
      layers: {
        type: "array",
        minItems: 0,
        maxItems: 1000, // LIMITS.inspectLayers (not yet initialized here)
        items: targetSchema.oneOf[0]
      },
      params: {
        type: "object",
        maxProperties: TEMPLATE_LIMITS.params,
        additionalProperties: { type: ["number", "boolean", "string"] }
      },
      frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
    },
    ["params", "frame"]
  )
];

export const EDIT_PLAN_SCHEMA = objectSchema({
  schemaVersion: { type: "integer", const: 1 },
  target: {
    oneOf: [
      objectSchema({
        compId: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
        expectRevision: { type: "string", pattern: "^r1-[A-Za-z0-9_-]{1,240}$" }
      }),
      objectSchema({
        project: { type: "boolean", const: true },
        expectRevision: { type: "string", pattern: "^r1-[A-Za-z0-9_-]{1,240}$" }
      })
    ]
  },
  intent: stringSchema(PLAN_LIMITS.intentLength),
  assumptions: {
    type: "array",
    maxItems: PLAN_LIMITS.assumptions,
    items: stringSchema(PLAN_LIMITS.assumptionLength)
  },
  operations: {
    type: "array",
    minItems: 1,
    maxItems: PLAN_LIMITS.operations,
    items: { oneOf: operationSchemas }
  }
});
// Operations whose full signatures and rules are fetched on demand via
// ae_capabilities {ops} instead of inline in ae_apply_plan (D23).
// Every other operation in EDIT_PLAN_SCHEMA is core.
export const DETAIL_OPERATIONS = [
  "setBlendMode",
  "setLayerStyle",
  "applyTemplate",
  "createCamera",
  "createLight",
  "addMask",
  "setMask",
  "setMaskKeys",
  "removeMask",
  "addMarkers",
  "removeOwnedMarkers",
  "setLayerSwitches",
  "setTrackMatte",
  "setTrimPaths",
  "setRoundness",
  "copyAnimation",
  "copyEffects",
  "recolor",
  "fitFont",
  "align",
  "distribute",
  "applyPreset",
  "setGuideLayer",
  "setLayerEnabled",
  "offsetKeys",
  "scaleKeyTiming",
  "setEffectOrder",
  "setEffectEnabled",
  "removeEffect",
  "placeComp",
  "centerAnchor",
  "createImage",
  "createFolder",
  "moveItems",
  "renameItem",
  "setExpression",
  "setCompSettings",
  "addShapeModifier",
  "setShapeModifier",
  "removeShapeModifier",
  "setKeyEase",
  "setSeparateDimensions",
  "setAutoOrient",
  "addTextAnimator",
  "removeTextAnimator",
  "setTextAnimatorSelector",
  "setTextKeys",
  "setTextRangeStyle",
  "setTimeRemap",
  "freezeFrame",
  "setTimeStretch",
  "sequenceLayers",
  "importFile",
  "placeItem",
  "copyLayers",
  "duplicateComp",
  "replaceSource",
  "replaceFootage",
  "convertToShapes",
  "setShapeGeometry",
  "setGradient"
] as const;
export type DetailOperation = (typeof DETAIL_OPERATIONS)[number];
