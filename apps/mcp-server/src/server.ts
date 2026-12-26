// Thin MCP adapter over the verified core: tool definitions and argument checks
// only. Validation, compilation, execution and fencing stay in packages/core.
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
  type CallToolResult
} from "@modelcontextprotocol/sdk/types.js";
import {
  BATCH_CONTRACT,
  BUILD_ID,
  DETAIL_OPERATIONS,
  EASE_CLASSES,
  EDIT_PLAN_SCHEMA,
  LIMITS,
  PLAN_LIMITS,
  KEY_PROPERTY_ALIASES,
  SCENE_SPEC_SCHEMA,
  VERSION,
  abbreviate,
  schemaSignature,
  agentError,
  isPlainJson,
  isRecord,
  listCoveredOwnerActions,
  templateProblem,
  type AgentError,
  type EditPlan,
  type ExportInfoReply,
  type ProjectFileReply,
  type HostMethod,
  type PreviewOverride,
  previewOverridesProblem,
  type HostParams,
  type HostReply,
  type HostRequest,
  type JsonValue,
  type PlanContext,
  type SceneSpec,
  type TemplateFile,
  type ToolResult,
  TEMPLATE_CATEGORIES
} from "@motion-mcp/contracts";
import {
  DESCRIBE_EFFECT_SCHEMA,
  EFFECT_CATALOG,
  LIST_EFFECTS_SCHEMA,
  UNSETTABLE_PARAM_TYPES,
  findCatalogEffect,
  offeredEffects
} from "@motion-mcp/contracts/effects";
import {
  changeProof,
  compareFrames,
  contactSheet,
  decodePng,
  curveMoves,
  encodePng,
  GRAPH_COLORS,
  motionGraph,
  sheetLayout,
  type GraphSeries,
  type PngImage
} from "@motion-mcp/visual";
import {
  AE_NOT_CONNECTED_HINT,
  CHECKPOINTS_KEPT,
  CHECKPOINT_LABEL_MAX,
  isCheckpointFile,
  projectReport,
  readProjectFacts,
  type ProjectCheckPage,
  listCheckpoints,
  saveCheckpoint,
  DEFAULT_EXPORT_QUALITY,
  EXPORT_QUALITIES,
  MISMATCH_HINT,
  MotionAgentError,
  isDialogError,
  scanAeDialogs,
  sharedVideoExporter,
  withDialogWatch,
  type AeDialog,
  type DialogWatchOptions,
  type ExportQuality,
  type ExportStartRequest,
  type ExportStatus,
  type VideoExporter,
  enabledSkills,
  expressionsEnabled,
  readSkill,
  saveStyleSkill,
  summarizeMotion,
  type MotionKeys,
  type SkillPaths,
  resolvedPlanProblem,
  applyPlan,
  cancellable,
  capturePlanContext,
  ShownState,
  type CompRead,
  captureProjectContext,
  chunks,
  buildScene,
  prepareScene,
  collectRenders,
  sampleFrames,
  sceneSummary,
  type SceneBuild,
  explainComp,
  planFrames,
  readReference,
  searchFonts,
  type AuditEntry,
  type RenderedFrame,
  type InstalledFont,
  type AuditSink,
  type PlanHost,
  expandTemplates,
  templateNeeds,
  usableTemplates,
  measureTemplate,
  saveDraftTemplate,
  TemplateLibraryError,
  type MeasureCategory,
  type MeasureLayer,
  type TemplateMeasure,
  type TemplateMeasures,
  type TemplateNeed,
  type TemplatePaths
} from "@motion-mcp/core";
import usageGuide from "../../../guides/using-motion-mcp.md";
import selfCheckGuide from "../../../guides/self-check.md";
import sceneGuide from "../../../guides/scene-building.md";
import recreationGuide from "../../../guides/recreation-workflow.md";
import ownerToolsGuide from "../../../guides/owner-tools.md";
import effectsGuide from "../../../guides/effects.md";
import recipesGuide from "../../../guides/recipes.md";
import expressionsGuide from "../../../guides/expressions.md";
import textGuide from "../../../guides/text.md";
import shapesGuide from "../../../guides/shapes-and-masks.md";
import timingGuide from "../../../guides/keys-and-timing.md";
import layersGuide from "../../../guides/layers-and-comps.md";
import camerasGuide from "../../../guides/cameras-and-3d.md";
import projectGuide from "../../../guides/project-and-assets.md";
import templatesGuide from "../../../guides/templates.md";

export const SERVER_INSTRUCTIONS = `Motion MCP controls the user's open After Effects project through validated plans. You never send scripts.
Workflow: find the comp with ae_list_comps when the user names one, call ae_inspect_comp (or ae_status for new comps) and ae_inspect_layers for the layers you edit, then write ONE EditPlan and call ae_apply_plan. Use dryRun to check a plan without changing AE. Read ${"`"}motion-mcp://guides/using-motion-mcp${"`"} first; its index names the guide for each kind of task (text, shapes-and-masks, keys-and-timing, layers-and-comps, cameras-and-3d, project-and-assets, effects, expressions, recipes, templates): read that one before such a plan. When layers should follow a leader's animation, react to a moving layer, or move as a carousel, use the owner action from ${"`"}motion-mcp://guides/owner-tools${"`"}; never key it by hand. After visual changes follow ${"`"}motion-mcp://guides/self-check${"`"}: read Check warnings, ae_render_frame, fix at most twice, then stop. To recreate a reference image or video, follow ${"`"}motion-mcp://guides/recreation-workflow${"`"} (video: every frame).
- Address existing layers by their numeric id from the inspection ({"id": 431}); layers created in the same plan by {"ref": "name"}. Never guess ids or use names as identity.
- target: {"compId", "expectRevision"} from ae_inspect_comp; after an applied plan, the result's revision is that comp's new expectRevision, and after a project plan that creates comps, each new comp's revision is in data.createdCompRevisions[compId]. Any applied plan changes every other comp's revision, but an older revision still works while nothing the plan uses (its layers, their parents and mattes, comp settings) changed; STALE_STATE names what to inspect again. Project targets {"project": true, "expectRevision": projectRevision from ae_status, ae_list_comps or ae_list_items} run createComp, createFolder, moveItems, renameItem, importFile, placeItem, replaceFootage, copyLayers, duplicateComp, or cross-comp copyAnimation / copyEffects / recolor / createImage (with like) (addressing layers as {"compId", "id"} or {"comps", "match"}).
- Frames are integers at the comp's real frame rate; colors are "#RRGGBB"; text fonts must be exact PostScript names from ae_list_fonts.
- Properties: anchorPoint, position, scale, rotation, opacity; on 3D layers also rotationX, rotationY, orientation, and position/anchorPoint/scale take [x, y, z] (switch with setLayerSwitches {threeD: true}). Remove keys before setting a static value. Ease: linear, hold, ease, easeIn, easeOut, custom.
- Fill/stroke address shape contents by vectors paths from ae_inspect_layers; a setStroke patch may also set lineCap, lineJoin, miterLimit and dashes (null clears them). precompose returns movedLayerIds (old -> new ids).
- Effects: addEffect with a matchName from ae_list_effects and params (matchName or exact name) checked with ae_describe_effect (native units and ranges); later ops name it by effectRef or {"index", "matchName"}. setEffectParams writes static values (replacing keys); setEffectKeys replaces a parameter's keys.
- Detail ops are listed by name in ae_apply_plan; call ae_capabilities {ops: [names]} for exact signatures and rules.
- Every applied plan is one undo step: tell the user one Ctrl+Z in After Effects reverts it. If a result says partialChanges or the outcome is unknown, inspect again and never repeat the same plan blindly.
- New comps (createComp, ae_build_scene): when the user has not given the resolution, frame rate and duration, ask for all three in one short question and wait for the answer before creating the comp. Do not pick defaults. Skip the question only when the request states them, says to match an existing comp (use its inspected settings) or recreates a reference whose size and rate you know.
- Stagger: one stagger operation (layers, stepFrames, order). Only delete layers this tool created unless the user explicitly asked.`;

// The compare reference path is the owner's private file: never logged.
function auditArguments(name: string, raw: unknown): JsonValue {
  const args = (raw ?? {}) as JsonValue;
  if (
    name === "ae_compare_frames" &&
    typeof args === "object" &&
    args !== null &&
    !Array.isArray(args) &&
    typeof args.reference === "string"
  )
    return { ...args, reference: "<redacted>" };
  return args;
}

export const GUIDE_URI = "motion-mcp://guides/using-motion-mcp";
export const SELF_CHECK_URI = "motion-mcp://guides/self-check";
export const SCENE_GUIDE_URI = "motion-mcp://guides/scene-building";
export const RECREATION_GUIDE_URI = "motion-mcp://guides/recreation-workflow";
export const OWNER_TOOLS_GUIDE_URI = "motion-mcp://guides/owner-tools";
export const EFFECTS_GUIDE_URI = "motion-mcp://guides/effects";
export const RECIPES_GUIDE_URI = "motion-mcp://guides/recipes";
export const EXPRESSIONS_GUIDE_URI = "motion-mcp://guides/expressions";
export const TEXT_GUIDE_URI = "motion-mcp://guides/text";
export const SHAPES_GUIDE_URI = "motion-mcp://guides/shapes-and-masks";
export const TIMING_GUIDE_URI = "motion-mcp://guides/keys-and-timing";
export const LAYERS_GUIDE_URI = "motion-mcp://guides/layers-and-comps";
export const CAMERAS_GUIDE_URI = "motion-mcp://guides/cameras-and-3d";
export const PROJECT_GUIDE_URI = "motion-mcp://guides/project-and-assets";
export const TEMPLATES_GUIDE_URI = "motion-mcp://guides/templates";
// Compact plan and scene definitions (Stage 10): one signature line per
// operation instead of the full JSON schema, which core still validates.
const PLAN_NAMES = {
  "{id: int} | {ref: string} | {compId: int, id: int}": "CopyLayer",
  "CopyLayer[] | {comps: int[], match: string}": "CopyTo",
  "{id: int} | {ref: string}": "Layer",
  "{ref: string} | {index: int 1..32, matchName: string}": "Effect",
  "{ref: string} | {index: int 1..32}": "Mask",
  "none|add|subtract|intersect|lighten|darken|difference": "MaskMode",
  "{x: number -16000..16000, y: number -16000..16000, width: number, height: number}": "MaskBox",
  "{rect: MaskBox} | {ellipse: MaskBox} | {path: {vertices: [n,n][], inTangents?: [n,n][], outTangents?: [n,n][], closed: bool}}":
    "MaskShape",
  "{shape: MaskShape, mode?: MaskMode, inverted?: bool, feather?: [n,n], expansion?: number -16000..16000, opacity?: number 0..100, name?: string}":
    "MaskSpec",
  "{shape?: MaskShape, mode?: MaskMode, inverted?: bool, feather?: [n,n], expansion?: number -16000..16000, opacity?: number 0..100, name?: string}":
    "Partial<MaskSpec>",
  "[n,n] | [n,n,n]": "Vec",
  // Longest first: the plain list is a prefix of this one. The full alias list
  // (transform, separated, 3D and camera/light/material options) abbreviates
  // to Prop so the inlined core signatures stay small.
  "anchorPoint|position|scale|rotation|opacity|positionX|positionY|positionZ|rotationX|rotationY|orientation|zoom|depthOfField|focusDistance|aperture|blurLevel|irisShape|irisRotation|irisRoundness|irisAspectRatio|irisDiffractionFringe|highlightGain|highlightThreshold|highlightSaturation|lightIntensity|lightColor|coneAngle|coneFeather|lightFalloff|falloffRadius|falloffDistance|lightCastsShadows|shadowDarkness|shadowDiffusion|castsShadows|acceptsShadows|acceptsLights|lightTransmission|ambient|diffuse|specularIntensity|specularShininess|metal":
    "Prop",
  "anchorPoint|position|scale|rotation|opacity": "Prop",
  "linear|hold|ease|easeIn|easeOut": "Ease",
  "{frame: int, value: MaskShape | [n,n] | number -16000..16000, ease?: Ease}[]":
    "{frame,value,ease?}[]",
  "{[name]: number | bool | string}": "Params",
  "{frame: int, value: #RRGGBB, ease: Ease}[]": "ColorKeys",
  "{frame: int, value: number 0..100, ease: Ease}[]": "PctKeys",
  "{frame: int, value: number -360000..360000, ease: Ease}[]": "DegKeys",
  // setStroke is a core op, so its keyed dash pair/set is abbreviated inline and
  // explained in the plan description's Names line (D20 keyed dash slots).
  "{dash: number 0..16000 | {frame: int, value: number 0..16000, ease: Ease}[], gap: number 0..16000 | {frame: int, value: number 0..16000, ease: Ease}[]}":
    "DashPair",
  "number -16000..16000 | {frame: int, value: number -16000..16000, ease: Ease}[]": "DashOffset",
  "{pattern: DashPair[], offset?: DashOffset} | null": "Dashes",
  // createShape is a core op, so its Bezier path geometry is abbreviated inline (D32).
  "{vertices: [n,n][], inTangents: [n,n][], outTangents: [n,n][]} & ({closed: true} | {closed: false})":
    "PathGeom",
  "left|center|right": "Justify"
};
const PLAN_OPERATIONS = (EDIT_PLAN_SCHEMA.properties.operations as { items: { oneOf: unknown[] } })
  .items.oneOf;
const opName = (item: unknown) =>
  (item as { properties: { op: { const: string } } }).properties.op.const;
// setExpression is listed only while the owner has expressions enabled (D15).
const EXPRESSION_OPERATIONS = ["setExpression"];
// The same for addTextAnimator's expression selector, one form of its selector field.
function withoutExpressionSelector(item: unknown): unknown {
  const schema = item as { properties: { selector: { oneOf: unknown[] } } };
  return {
    ...schema,
    properties: { ...schema.properties, selector: schema.properties.selector.oneOf[0] }
  };
}
const EXPRESSION_SELECTOR_NOTES =
  "selector {expression, basedOn?} instead of the range fields adds an Expression selector: the expression is its Amount, evaluated once per character, word or line (basedOn, default characters) with textIndex, textTotal and selectorValue; 100 applies the animator properties fully, 0 not at all. Same text rules as setExpression; an expression AE rejects fails the operation and leaves no animator. setTextAnimatorSelector does not edit it: remove the animator and add it again.";
const DETAIL_OP_SET = new Set<string>(DETAIL_OPERATIONS);
const MASK_NOTES =
  "Mask = {ref}|{index}. MaskSpec = {shape: {rect|ellipse:{x,y,width,height}}|{path:{vertices,inTangents?,outTangents?,closed}}, mode?: none|add|subtract|intersect|lighten|darken|difference, inverted?, feather?: [x,y] 0-1000, expansion?: ±16000, opacity?: 0-100, name?} (layer px; path keys match vertex count & closed).";
const MARKER_NOTES =
  "Markers: target {comp: true} or {layer}; comp frames, label 0-16. Replaces/removes only owned markers; frame collision refuses.";
const COPY_NOTES =
  "CopyLayer = Layer | {compId, id}. CopyTo = CopyLayer[] | {comps: int[], match: string} (* wildcard).";
const PROJECT_HOUSEKEEPING_NOTES =
  "Project targets only ({project: true, expectRevision} from ae_status/ae_list_items). Item = {id} (from ae_list_items) | {ref} (earlier createComp/createFolder). Folder = Item | {root: true}. Names 1-255 printable. No delete.";
const PROJECT_ITEM_OPS = new Set([
  "createFolder",
  "moveItems",
  "renameItem",
  "importFile",
  "replaceFootage"
]);
const PROJECT_ITEM_NAMES = {
  "{id: int} | {ref: string} | {root: true}": "Folder",
  "{id: int} | {ref: string}": "Item"
};
const COMP_SETTINGS_NOTES =
  "Comp settings: comp-target plans only, at most one setCompSettings per plan. A patch changing frameRate or durationFrames must be the plan's only operation (every other op's frames depend on them). size does not move or scale layers. workArea frames are at the post-patch frame rate, endFrame <= durationFrames; durationFrames <= 10800 s at the resulting fps. Inspection reports background (#RRGGBB), workArea {startFrame, endFrame}, motionBlur, shutterAngle, shutterPhase.";
const LAYER_STYLE_NOTES =
  'Nine layer styles under "ADBE Layer Styles": stroke (size 0-250, color, position outside|inside|center, opacity), colorOverlay (color, opacity 0-100), dropShadow (color, opacity 0-100, angle -360..360, distance 0-30000, size 0-250), innerShadow (same plus choke 0-100), outerGlow (color, opacity 0-100, size 0-250, spread 0-100, noise 0-100), innerGlow (color, opacity 0-100, size 0-250, choke 0-100), bevelEmboss (size 0-250, depth 1-1000, softness 0-16, highlightOpacity 0-100, shadowOpacity 0-100), satin (color, opacity 0-100, angle -360..360, distance 1-250, size 0-250), gradientOverlay (opacity 0-100, angle -360..360, scale 10-150, reverse bool; colors refuses UNSUPPORTED - gradient stops are not scriptable). Each style takes only its own fields plus enabled and validates against its own native range; enabled false disables without deleting. Added via the fixed Layer > Layer Styles menu command on the active viewer\'s comp.';
// D29: built from the one contract table, so the served text cannot drift.
const SHAPE_MODIFIER_SPECS = (() => {
  const types = BATCH_CONTRACT.shapeModifiers.types;
  const parts = (Object.keys(types) as (keyof typeof types)[]).map(
    (type) =>
      type +
      ": " +
      Object.entries(types[type].params)
        .map(([name, param]) => {
          if (param.kind === "enum") return name + " " + Object.keys(param.values!).join("|");
          if (param.kind === "pair") return name + " [x,y]";
          return (
            name +
            (param.kind === "integer" ? " int" : "") +
            " " +
            param.min +
            ".." +
            param.max +
            (param.keyable ? "*" : "")
          );
        })
        .join(", ")
  );
  return parts.join(". ") + ".";
})();
const SHAPE_MODIFIER_NOTES =
  "Shape modifiers; AE applies one to the paths above it in its group. addShapeModifier {layer, type, params?, group?} appends the filter at the end of that group's contents (group defaults to [] = the layer's root Contents) and refuses a path that is not a vector group. setShapeModifier {layer, modifier, type, params} patches the inspected vector path; removeShapeModifier {layer, modifier} removes one. params are named below; * = keyable (a number, or 1-60 {frame, value, ease}[] replacing that param's keys). miterLimit needs lineJoin miter. " +
  SHAPE_MODIFIER_SPECS;
const TIME_NOTES =
  "Time (D30): keys {frame, sourceFrame, ease?: linear|hold}[] - frame is the comp frame of the key, sourceFrame the source time it shows, in comp frames. Needs a layer whose source has duration (a precomp or timed footage); solids, stills and adjustment layers are refused. A layer retimed by offsetKeys/scaleKeyTiming cannot get remap keys in the same plan.";
const CONVERT_NOTES =
  "Convert to shapes (D35): {layer, ref?} turns one text layer or one vector footage layer (AI/EPS/PDF/SVG source) into an editable shape layer via AE's own Layer > Create command (Create Shapes from Text / Create Shapes from Vector Layer), run once on that layer alone. ref names the new shape layer for later ops; the result reports {createdLayerId, sourceLayerId}. The source layer stays in the comp with its video switch off (never deleted). Keyed or expression-driven Source Text converts as it stands on the current frame. Refuses locked layers, 3D layers, and any other layer kind; a localized AE without the English menu command refuses UNSUPPORTED.";
const OP_NOTES: Record<string, string> = {
  applyTemplate:
    'Stage 3 templates (ae_list_templates): {op: "applyTemplate", template: id, layers: [{id}...] inspected ids in motion order, params?: per the template, frame?: replaces the template\'s anchor frame}. The server expands it into ordinary operations before validating, so errors report the submitted operation index and name the template. Put applyTemplate before other edits of the same layers, or in its own plan.',
  createCamera:
    "Creates a camera layer {ref, name?, position?: [x,y,z], pointOfInterest?: [x,y,z], zoom?, oneNode?: bool}. Defaults keep the Z=0 plane unchanged: zoom = comp width * 50 / 36, pointOfInterest = [w/2, h/2, 0], position = [w/2, h/2, -zoom]; the host writes all three explicitly. oneNode true makes a one-node camera (auto-orient off) and hides the point of interest, so pointOfInterest with oneNode refuses INVALID_VALUE. Later ops can target the ref with the camera option aliases (zoom, depthOfField, focusDistance, aperture, blurLevel, irisShape, irisRotation, irisRoundness, irisAspectRatio, irisDiffractionFringe, highlightGain, highlightThreshold, highlightSaturation). Depth of field needs depthOfField 1 with focusDistance and aperture.",
  createLight:
    "Creates a light layer {ref, name?, type: parallel|spot|point|ambient, position?, pointOfInterest?, intensity?, color?: #RRGGBB}. Defaults: position [w/2, h/2, -w*25/36], pointOfInterest [w/2, h/2, 0], intensity 100, color #FFFFFF; the host sets the type first, then writes only visible properties. ambient refuses position and pointOfInterest; point refuses pointOfInterest (INVALID_VALUE). Environment lights are not offered. Adding any light turns off AE's default lighting, so 3D layers go dark without a light on them: usually add an ambient fill. Lights only affect 3D layers. Shadows need lightCastsShadows 1 on the light, castsShadows 1 on the caster and acceptsShadows 1 on the receiver. Light option aliases: lightIntensity, lightColor, coneAngle, coneFeather (spot), lightFalloff 1 none/2 smooth/3 inverse square (hold keys only), falloffRadius/falloffDistance (need lightFalloff above 1), lightCastsShadows (static), shadowDarkness, shadowDiffusion (spot, point).",
  addMask: MASK_NOTES,
  setMask: MASK_NOTES,
  setMaskKeys: MASK_NOTES,
  removeMask: MASK_NOTES,
  addMarkers: MARKER_NOTES,
  removeOwnedMarkers: MARKER_NOTES,
  setLayerSwitches:
    "Switches: AV switches refuse cameras/lights; unlock (locked: false) before editing a locked layer; locked: true must be its last op.",
  setCompSettings: COMP_SETTINGS_NOTES,
  setLayerStyle: LAYER_STYLE_NOTES,
  addShapeModifier: SHAPE_MODIFIER_NOTES,
  setShapeModifier: SHAPE_MODIFIER_NOTES,
  removeShapeModifier: SHAPE_MODIFIER_NOTES,
  setExpression:
    "property is a transform alias; with effect a parameter name; with vector (inspected path) a value of that shape item: path; trim start/end/offset; size, position, roundness, points, rotation, outerRadius...; fill/stroke color, opacity, width; gradient start/end/opacity; numeric modifier params; on a group its transform (anchorPoint, position, scale, skew, skewAxis, rotation, opacity); on a solid stroke its dash slots (dash1, gap1..dash3, gap3, dashOffset; add them with setStroke first, dashOffset needs offset: 0); with mask ({ref} of an earlier addMask or inspected {index}) path, feather, opacity or expansion. A path expression must return a path (createPath(...)). null removes it.",
  setTrimPaths:
    "Trim 0-100; with vector patches an inspected path, group+index adds one. PctKeys = {frame, value: 0..100, ease}[]; DegKeys = {frame, value: -360000..360000, ease}[].",
  setShapeGeometry:
    "Patch or key an inspected or same-plan rect (size, position, roundness), ellipse (size, position), polystar (points 3-128, position, rotation, outerRadius 1-16000, outerRoundness 0-100, plus star-only innerRadius/innerRoundness) or path (path {vertices, inTangents, outTangents, closed}). Each field takes a static value or 1-60 named-ease keys {frame, value, ease} replacing its keys; path morph keys must share vertex count and closed flag. Static writes refuse keyed properties; expression-driven properties refuse UNSUPPORTED.",
  setGradient:
    "Patch an inspected/same-plan gradient fill or stroke ({layer, vector, gradient}) or add one ({layer, group, index, kind: fill|stroke, gradient}). Fields: type (linear|radial), start/end ([x, y] ±16000), highlightLength (-100..100 %) and highlightAngle (±360000 deg) only when type is radial after the patch (AE hides them on linear; new gradients start linear), opacity (0-100), plus stroke-only width (0-16000), lineCap, lineJoin, miterLimit (1-100, needs miter join). Numeric and point fields accept static values or 1-60 named-ease keys {frame, value, ease}. Colour stops (colors) refuse UNSUPPORTED (use ADBE Ramp for two-colour gradients or edit stops in AE).",
  copyLayers:
    "Project targets only. Copies whole layers (keys, effects, masks, styles, expressions) from their comps to the top of comp ({id} or a same-plan createComp {ref}), first listed on top. Parents, track mattes and effect layer links survive only between layers of the same operation. data.copiedLayers lists sourceId and layerId.",
  duplicateComp:
    'Project targets only. Copies a whole comp ({id}) as a new comp ref; nested (default true) also copies every comp inside it, each once, and links the copies to each other; false keeps using the original inner comps, like Edit > Duplicate. Footage is shared, originals are not changed, copies land in the originals\' folders. comp("name") expressions in the copies are pointed at the copied comps. At most 100 comps and 3000 layers. data.duplicatedComps lists sourceId, compId and name of every copy.',
  copyAnimation: COPY_NOTES,
  copyEffects: COPY_NOTES,
  setTimeRemap:
    TIME_NOTES +
    " enabled: true switches remapping on (AE makes two default keys) and keys replaces them; enabled: false switches it off; keys need enabled: true.",
  freezeFrame:
    TIME_NOTES +
    " One hold key at the layer's in-point shows source frame `frame` for the whole layer.",
  setTimeStretch:
    "Stretch percent 0.1-10000; negative reverses and 0 is refused. AE keeps the in-point and scales the layer bar by |new|/|old| (50 halves the bar, 200 doubles it; AE carries existing keys and markers along with the layer's time), so a stretched layer cannot be key-retimed in a later plan without resetting it. A time-remapped layer cannot be stretched: stretch first, then remap.",
  sequenceLayers:
    "Where the previous layer ends: the first starts at startFrame (default 0), each next one starts where the previous visible bar ends minus overlapFrames (default 0; negative leaves a gap). Places whole layers with setTiming, like Keyframe Assistant > Sequence Layers; the macro expands, so result indices refer to the expanded plan.",
  align:
    "Moves each layer's on-screen box (at frame, default 0) to the comp frame or, with to: selection (2+ layers), to the union box of the listed layers; give x, y or both. 3D layers are measured through the active camera at frame and moved in X/Y, Z kept. Refuses parented and null layers, separated or expression-driven Position; keyed Position moves every key.",
  distribute:
    "3+ layers: the two outermost by box centre on the axis stay, the rest are spaced evenly between them by equal centre steps (by: centers, default) or equal gaps. Same refusals as align.",
  createFolder:
    PROJECT_HOUSEKEEPING_NOTES +
    " Parent defaults to root; max 50 createFolder/plan; returned in createdFolderRefs and createdItemIds.",
  moveItems:
    PROJECT_HOUSEKEEPING_NOTES +
    " 1-200 unique items; refuses moving root or a folder into itself/descendants; already-in-dest is a no-op.",
  renameItem:
    PROJECT_HOUSEKEEPING_NOTES +
    ' Renames any comp, footage, solid or folder; refuses root. A scripted rename does not rewrite comp("old")/footage("old") in expressions: the host refuses (UNSUPPORTED) when an expression quotes the old name, naming the places; pass expressions: "keep" to rename anyway (the result warns which expressions to repair) or keep the name. Folders are never scanned.',
  rename:
    'Renames a layer. A scripted rename does not rewrite layer("old") in expressions: the host refuses (UNSUPPORTED) when an expression in the same comp quotes layer("old"), or one in another comp quotes both comp("this comp") and layer("old"), naming up to 5 places and the total; a same-name layer above the target means expressions resolve there and the rename is safe. Pass expressions: "keep" to rename anyway (the result warns which expressions to repair and their places) or keep the name. Layers created by the same plan are not scanned.',
  // Stage 17 item 4 (D27): transform control.
  setKeyEase:
    "Re-eases existing keys of one property in place (values/times unchanged); frames omits = every key, else only those frames (unknown frame refuses INVALID_VALUE). ease takes the full Ease vocabulary incl. custom {incoming, outgoing}.",
  setSeparateDimensions:
    "Separates/joins the layer's Position dimensions. After separating, positionX/positionY (3D layers, cameras and lights also positionZ) address ADBE Position_0/_1/_2 in setProperty/setKeyframes/removeKeyframes/setKeyEase (in a later plan; inspection reports dimensionsSeparated). Locked/expression-driven layers refuse.",
  setAutoOrient:
    'Sets auto-orientation: mode "off", "alongPath" or "towardCamera" (3D layers only).',
  // Stage 17 item 12 (D34): import and assets.
  importFile:
    PROJECT_HOUSEKEEPING_NOTES +
    ' Absolute Windows or macOS path with whitelisted ext (video: mp4/mov/m4v/avi/webm/mxf; audio: wav/mp3/aac/m4a/aif/aiff; image: png/jpg/jpeg/tif/tiff/exr/psd/tga/bmp/gif; vector: ai/eps/pdf/svg). as: "footage" (default) | "comp" | "compCroppedLayers" (psd/ai only). sequence: true (image exts only, mutually exclusive with comp); frameRate 1-120 (sequence only). Lands in owned "Motion MCP Assets" unless folder is set. Reports data.importedItems.',
  placeItem:
    "Adds an existing footage/comp item ({id}) or same-plan importFile/createComp ref ({ref}, project target only) as an owned layer. In project-targeted plans pass comp: {id}|{ref} (above unavailable). Audio-only items create an audio layer (omit position). startFrame defaults to 0.",
  replaceSource:
    "Replaces an existing footage/precomp layer's source (AVLayer.replaceSource(item, false)). Refuses text/shape/camera/light/null/solid/adjustment layers, locked layers and comp cycles (3D layers are allowed).",
  replaceFootage:
    PROJECT_HOUSEKEEPING_NOTES +
    " Replaces a file-based FootageItem's file (or image sequence when sequence: true). Refuses solids, placeholders, comps and folders, and kind changes (video<->audio, still->video). Reports data.replacedFootage with the usedIn comp ids.",
  convertToShapes: CONVERT_NOTES
};
export function operationNames(expressions: boolean): string[] {
  return [...new Set(PLAN_OPERATIONS.map(opName))].filter(
    (name) => expressions || !EXPRESSION_OPERATIONS.includes(name)
  );
}
export const OPERATION_NAMES = operationNames(false);
function opSignature(name: string): string {
  const names = PROJECT_ITEM_OPS.has(name) ? PROJECT_ITEM_NAMES : PLAN_NAMES;
  const rangeOnly = name === "addTextAnimator" && !expressionsEnabled();
  return PLAN_OPERATIONS.filter((item) => opName(item) === name)
    .map((item) => (rangeOnly ? withoutExpressionSelector(item) : item))
    .map((item) => abbreviate(schemaSignature(item), names))
    .join("\n");
}
const CORE_OP_LINES = PLAN_OPERATIONS.filter((item) => !DETAIL_OP_SET.has(opName(item)))
  .map((item) => abbreviate(schemaSignature(item), PLAN_NAMES))
  .join("\n");
const planDescription = (expressions: boolean) =>
  "Apply one EditPlan as one undo step (dryRun compiles only); errors name operationIndex and hint.\n" +
  "proofFrame: render that frame before and after to prove the pixels changed (comp target only, not with dryRun).\n" +
  "plan: target {compId, expectRevision}|{project: true, expectRevision}; intent ≤200 chars; operations ≤300.\n" +
  "Types: Layer = {id}|{ref}; Effect = {ref}|{index, matchName}; Justify = left|center|right; ColorKeys = {frame, value: #RRGGBB, ease}[]; Dashes = null|{pattern: 1-3 {dash, gap}, offset?} (0-16000 or 1-60 keys); PathGeom = {vertices, inTangents, outTangents, closed}; Params = {[name]: number|bool|string}.\n" +
  "Prop = anchorPoint|position|scale|rotation|opacity|positionX/Y/Z|rotationX/Y|orientation + camera/light/material options (ae_capabilities properties; lightColor #RRGGBB; static options take no keys; depthOfField/irisShape/lightFalloff hold keys only).\n" +
  "Units: px; scale %; Vec = [x,y], 3D [x,y,z]; rotation deg; opacity 0-100. Custom ease: incoming/outgoing hold 1 {speed, influence}/side (3 for scale); first incoming/last outgoing speed 0. setFill/setStroke: vector patches an inspected path, group+index adds one.\n" +
  "Ops:\n" +
  CORE_OP_LINES +
  "\nMore ops (ae_capabilities {ops: [names]}): " +
  DETAIL_OPERATIONS.filter((name) => expressions || !EXPRESSION_OPERATIONS.includes(name)).join(
    ", "
  );
const PLAN_DESCRIPTION = planDescription(false);
const SCENE_DESCRIPTION =
  "Build a new comp from a SceneSpec (text, shapes, solids, nulls, groups, images, rigs; style presets midnight, daylight, bold, pastel, mono; creates comp, layers and animation, then measures and fits text). Read motion-mcp://guides/scene-building first. dryRun compiles only.\n" +
  "Color = #RRGGBB|palette role. keys = plan keys (or {frame, value} only with curve: one name or one per segment). Element effects use addEffect matchNames/params (layer params take an element id) and {frame, value, ease} keys. Shape geometry = PathGeom. ≤100 elements; layout takes exactly one of position or align (offset only with align); key frames in 0..durationFrames-1. Curve = " +
  Object.values(
    (SCENE_SPEC_SCHEMA.properties.animations.items.properties.curve.anyOf[0] as { enum: string[] })
      .enum
  ).join("|") +
  ".\nscene = " +
  abbreviate(schemaSignature(SCENE_SPEC_SCHEMA), {
    "#RRGGBB|background|text|muted|accent|accent2": "Color",
    "anchorPoint|position|scale|rotation|opacity": "Prop",
    "linear|hold|ease|easeIn|easeOut": "Ease"
  }).replace(
    /linear\|outSoft\|[a-zA-Z|]*overshoot \| \(linear\|outSoft\|[a-zA-Z|]*overshoot\)\[\]/,
    "Curve | Curve[]"
  );
const emptySchema = { type: "object", properties: {}, additionalProperties: false };
const idSchema = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
// ae_inspect_layers detail sections an agent may keep with fields; a 7-layer
// shape comp once returned 55 k characters, over the MCP client's tool-result limit.
export const LAYER_DETAIL_SECTIONS = [
  "properties",
  "text",
  "textAnimators",
  "vectors",
  "effects",
  "maskItems",
  "styles",
  "sourceRect",
  "world",
  "paths"
] as const;
export const INSPECT_LAYERS_CHARS = 40000;
export const TOOLS = [
  {
    name: "ae_status",
    description:
      "AE connection: version, project, active comp, projectRevision (project plans), busy call. Read-only.",
    inputSchema: emptySchema
  },
  {
    name: "ae_capabilities",
    description:
      "List EditPlan operations, properties, ease classes, limits, template count; pass ops ([names]) for exact operation signatures and notes. Read-only; no AE call.",
    inputSchema: {
      type: "object",
      properties: {
        ops: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          uniqueItems: true,
          items: { type: "string" }
        }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_inspect_comp",
    description:
      "Inspect a comp (active when compId omitted): settings, revision and layer summaries (id, name, type, parent, selection, timing, key counts, text). Pages large comps (offset, limit; default 50). Omitted layer fields are at their default: enabled true, blendMode normal, quality best, autoOrient off, stretch 100, parentId/trackMatte/effects/maskItems/textAnimators/keyed/keys none, locked/shy/solo/selected/threeD/adjustment/owned/motionBlur/collapseTransformation/expressionEnabled/inverted/timeRemap false. Read-only. Call before planning.",
    inputSchema: {
      type: "object",
      properties: {
        compId: idSchema,
        offset: { type: "integer", minimum: 0, maximum: LIMITS.inspectLayers },
        limit: { type: "integer", minimum: 1, maximum: LIMITS.inspectLayers }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_explain_comp",
    description:
      "Explain a comp (active when compId omitted): hierarchy, keyed properties, expressions, effects, masks, track mattes, precomp sources and uneditable items. Pages layers (offset, limit ≤50). Omits defaults like ae_inspect_comp, plus source/expressions/unsupported none, truncated/incomplete and flags false. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        compId: idSchema,
        offset: { type: "integer", minimum: 0, maximum: LIMITS.inspectLayers },
        limit: { type: "integer", minimum: 1, maximum: LIMITS.explainPage }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_list_comps",
    description:
      "List project comps: id, name, folder, size, fps, duration, layer count, active, usedIn (0 = top-level). Optional case-insensitive name/folder query (| for alternatives). Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 100 },
        limit: { type: "integer", minimum: 1, maximum: LIMITS.compPage }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_list_items",
    description:
      "List project items: id, name, type, folderId, rootFolderId, projectRevision. Optional query (| for OR), type, folderId, offset, limit. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 100 },
        type: { type: "string", enum: ["comp", "footage", "folder", "solid"] },
        folderId: { type: "integer", minimum: 0 },
        offset: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: LIMITS.itemPage }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_inspect_layers",
    description:
      "Detailed layer state (active comp when compId omitted): transforms/keys, text style/keys/ink and text animators, vectors/keys, effects/eases, layer styles, preExpressionValue, sourceRect, world {box, anchor} at measureFrame. Pass layerIds or omit for selection; fields keeps only the named sections (identity, timing and markers always come); fields paths adds shape/mask path points in the setShapeGeometry format. Replies stop near " +
      INSPECT_LAYERS_CHARS +
      " characters and list the rest in omittedLayerIds. Omits defaults like ae_inspect_comp, plus canVaryOverTime true, rovingKeys/dimensionsSeparated false; sections named in fields always come. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        compId: idSchema,
        layerIds: { type: "array", minItems: 1, maxItems: LIMITS.inspectLayers, items: idSchema },
        measureFrame: { type: "integer", minimum: 0 },
        fields: {
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: { type: "string", enum: [...LAYER_DETAIL_SECTIONS] }
        }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_render_frame",
    description:
      "Render frames (active comp by default; compIds: several comps, frames x comps <= 6) as images: frames, fromLastPlan (last plan's key frames), else current frame. maxSize 768; render only needed frames. Unchanged frames return no new images. image: false returns no images; each frame gains file, the PNG path under the temp motion-mcp-renders folder. Stops at timeoutMs (90000) with incomplete. overrides preview static values on a temporary copy (undo entries, new revision); else read-only. sheet {fromFrame,toFrame,count} tiles a range into one labelled contact sheet (default count 9, maxSize 1024).",
    inputSchema: {
      type: "object",
      properties: {
        compId: idSchema,
        compIds: {
          type: "array",
          minItems: 1,
          maxItems: LIMITS.renderComps,
          items: { type: "integer", minimum: 1 }
        },
        frames: {
          type: "array",
          minItems: 1,
          maxItems: LIMITS.renderFrames,
          items: { type: "integer", minimum: 0 }
        },
        fromLastPlan: { type: "boolean" },
        image: { type: "boolean" },
        force: { type: "boolean" },
        maxSize: { type: "integer", minimum: 256, maximum: 2048 },
        sheet: {
          type: "object",
          properties: {
            fromFrame: { type: "integer", minimum: 0 },
            toFrame: { type: "integer", minimum: 1 },
            count: { type: "integer", minimum: 2, maximum: LIMITS.sheetFrames }
          },
          required: ["fromFrame", "toFrame"],
          additionalProperties: false
        },
        timeoutMs: { type: "integer", minimum: 1000, maximum: LIMITS.renderBudgetMaxMs },
        overrides: {
          type: "array",
          minItems: 1,
          maxItems: LIMITS.renderOverrides,
          items: {
            type: "object",
            properties: {
              layer: { type: "integer", minimum: 1 },
              property: { type: "array", minItems: 2, maxItems: 3, items: { type: "string" } },
              value: {
                anyOf: [
                  { type: "number" },
                  { type: "boolean" },
                  { type: "string" },
                  { type: "array", items: { type: "number" } }
                ]
              }
            },
            required: ["layer", "property", "value"],
            additionalProperties: false
          }
        }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_compare_frames",
    description:
      "Compare a reference image with a comp frame (active comp/current frame by default): similarity, largest diff regions (bounds, kind, colors) and reference|render|diff image (image: false for numbers only; unchanged comp returns no new image). Read-only. Follow recreation-workflow guide.",
    inputSchema: {
      type: "object",
      properties: {
        reference: {
          type: "string",
          description:
            "Absolute local path to the PNG or JPEG reference, e.g. C:\\Users\\you\\frame.png or /Users/you/frame.png.",
          maxLength: BATCH_CONTRACT.imageFile.maxLength
        },
        compId: idSchema,
        frame: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        maxSize: { type: "integer", minimum: 256, maximum: 1024 },
        image: { type: "boolean" },
        force: { type: "boolean" }
      },
      required: ["reference"],
      additionalProperties: false
    }
  },
  {
    name: "ae_motion_graph",
    description:
      "Value and speed curves of a layer's properties, expressions included: judge easing here, not from still frames. Per move: frames, shape, peak speed, progress (% done at 1/4, 1/2, 3/4 of its time), overshoot; plus a graph (image: false for numbers only). properties: transform names, or an effect's (index) parameters. Default range: first to last key. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        compId: idSchema,
        layerId: idSchema,
        properties: {
          type: "array",
          minItems: 1,
          maxItems: LIMITS.graphProperties,
          uniqueItems: true,
          items: { type: "string", minLength: 1, maxLength: 120 }
        },
        effect: { type: "integer", minimum: 1 },
        fromFrame: { type: "integer", minimum: 0 },
        toFrame: { type: "integer", minimum: 1 },
        image: { type: "boolean" }
      },
      required: ["layerId", "properties"],
      additionalProperties: false
    }
  },
  {
    name: "ae_analyze_motion",
    description:
      'Measure how the user\'s own comps (default the active one) move: lengths, eases, overshoot, stagger, holds, as numbers and style lines. save: true keeps the lines as their skill "My motion style"; only when they ask to learn or remember it. The project is read-only.',
    inputSchema: {
      type: "object",
      properties: {
        compIds: {
          type: "array",
          minItems: 1,
          maxItems: LIMITS.motionComps,
          uniqueItems: true,
          items: { type: "integer", minimum: 1 }
        },
        save: { type: "boolean" }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_list_fonts",
    description:
      "Find installed fonts as exact PostScript names for createText/setTextStyle. query matches family/style/PostScript ignoring case/spaces/hyphens; use | for alternatives. Unmatched queries return suggestions. limit = families (default 30). Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 100 },
        limit: { type: "integer", minimum: 1, maximum: 200 }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_list_effects",
    description:
      "List built-in AE effects (matchName, name, category) by query and/or category, plus category counts. Read-only. ae_describe_effect gives params.",
    inputSchema: LIST_EFFECTS_SCHEMA
  },
  {
    name: "ae_describe_effect",
    description:
      "Describe a built-in effect by matchName or name: params (matchName, type, group, units, min/max, dropdown items, default, keyable). Read-only.",
    inputSchema: DESCRIBE_EFFECT_SCHEMA
  },
  {
    name: "ae_apply_plan",
    description: PLAN_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        plan: {
          type: "object",
          properties: {
            schemaVersion: { type: "integer", const: 1 },
            target: { type: "object" },
            intent: { type: "string" },
            assumptions: { type: "array", items: { type: "string" } },
            operations: {
              type: "array",
              items: {
                type: "object",
                properties: { op: { type: "string" } },
                required: ["op"]
              }
            }
          },
          required: ["schemaVersion", "target", "intent", "assumptions", "operations"]
        },
        dryRun: { type: "boolean" },
        proofFrame: { type: "integer", minimum: 0 }
      },
      required: ["plan"],
      additionalProperties: false
    }
  },
  {
    name: "ae_build_scene",
    description: SCENE_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        scene: {
          type: "object",
          properties: {
            schemaVersion: { type: "integer", const: 1 },
            comp: { type: "object" },
            elements: { type: "array", items: { type: "object" } },
            animations: { type: "array", items: { type: "object" } }
          },
          required: ["schemaVersion", "comp", "elements", "animations"]
        },
        dryRun: { type: "boolean" }
      },
      required: ["scene"],
      additionalProperties: false
    }
  },
  {
    name: "ae_undo_last",
    description:
      "How the user reverts the last applied plan: one manual Ctrl+Z in After Effects. Changes nothing; never runs Undo.",
    inputSchema: emptySchema
  },
  {
    name: "ae_save_template",
    description:
      "Save the user's own animation as a draft template, measured from the listed layers (the first is the source): its position, scale, rotation and opacity keys become a template with amount, speed and stagger params. Only when the user asks to save an animation; ask which layers when unclear; name and summary in the user's words. It stays a draft: never claim it is usable before the user previews and approves it in the panel (\"⋯\" > Templates). Reads AE; writes one file in the user's template folder.",
    inputSchema: {
      type: "object",
      properties: {
        compId: idSchema,
        layers: { type: "array", minItems: 1, maxItems: 50, uniqueItems: true, items: idSchema },
        name: { type: "string", minLength: 1, maxLength: 40 },
        category: { type: "string", enum: ["entrance", "exit", "emphasis", "loop"] },
        summary: { type: "string", minLength: 1, maxLength: 60 },
        description: { type: "string", minLength: 1, maxLength: 300 },
        frames: {
          type: "array",
          minItems: 2,
          maxItems: 2,
          items: { type: "integer", minimum: 0 },
          description:
            "First and last comp frame to save, when a layer has more than one animation."
        }
      },
      required: ["layers", "name", "category", "summary", "description"],
      additionalProperties: false
    }
  },
  {
    name: "ae_export_video",
    description:
      "Export a comp to an MP4 in the background through Adobe's renderer (aerender); After Effects stays usable. action start (default): compId, quality small|standard|high (default standard), fromFrame/toFrame (default the whole comp, never the work area), path (a .mp4 file or an existing folder; default an Exports folder beside the project). Refuses unsaved projects, duplicate comp names and names with ' or \". action status: progress, percent, remainingSeconds; waitSeconds 1-50 waits for the end. action cancel stops the render. status and cancel work while AE is busy or closed.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["start", "status", "cancel"] },
        compId: idSchema,
        quality: { type: "string", enum: [...EXPORT_QUALITIES] },
        fromFrame: { type: "integer", minimum: 0 },
        toFrame: { type: "integer", minimum: 0 },
        path: { type: "string", minLength: 1, maxLength: 500 },
        waitSeconds: { type: "integer", minimum: 1, maximum: 50 }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_checkpoint",
    description:
      "Copy the saved project file into a Checkpoints folder beside it, before risky work. action save (default): optional label; refuses a project that was never saved or has unsaved changes (ask the user to press Ctrl+S); lastSaved true copies the last saved version anyway. action list: the copies with date and label. Never saves, opens or closes the project; the user goes back with File > Open Project.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["save", "list"] },
        label: { type: "string", minLength: 1, maxLength: CHECKPOINT_LABEL_MAX },
        lastSaved: { type: "boolean" }
      },
      additionalProperties: false
    }
  },
  {
    name: "ae_check_project",
    description:
      "Read-only check of the whole project: expression errors, missing files and fonts, unused items, duplicate layer names, and the names expressions look up (found: false = nothing has that name). Counts plus the first entries of each list (limit, default 20). Large projects take a while; timeoutMs default 50000. Report only: fix or delete nothing unless the user asks.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: LIMITS.checkProjectListMax },
        timeoutMs: { type: "integer", minimum: 1000, maximum: LIMITS.renderBudgetMaxMs }
      },
      additionalProperties: false
    }
  }
] as const;

// ae_motion_graph's transform names: the plan aliases of the Transform group.
const GRAPH_PROPERTIES = Object.entries(KEY_PROPERTY_ALIASES)
  .filter(([, path]) => path[0] === "ADBE Transform Group")
  .map(([alias]) => alias);
function graphPath(alias: string): string | undefined {
  return GRAPH_PROPERTIES.includes(alias)
    ? KEY_PROPERTY_ALIASES[alias as keyof typeof KEY_PROPERTY_ALIASES][1]
    : undefined;
}

// Capabilities come from the contracts so they never drift from validation.
function capabilities(templateCount: number): JsonValue {
  const expr = expressionsEnabled();
  return {
    schemaVersion: 1,
    operations: operationNames(expr),
    properties: Object.keys(KEY_PROPERTY_ALIASES),
    easeClasses: [...EASE_CLASSES],
    shapes: ["rect", "ellipse", "polygon", "path"],
    createdLayerTypes: BATCH_CONTRACT.layerTypes,
    limits: {
      ...PLAN_LIMITS,
      inspectLayers: LIMITS.inspectLayers,
      inspectKeys: LIMITS.inspectKeys
    },
    templates: templateCount,
    ownerActions: listCoveredOwnerActions().map((action) => ({
      id: action.id,
      version: action.version,
      description: action.description,
      params: action.params.map((param) => ({
        name: param.name,
        type: param.type,
        description: param.description,
        default: param.default,
        ...(param.min !== undefined ? { min: param.min } : {}),
        ...(param.max !== undefined ? { max: param.max } : {}),
        ...(param.options !== undefined ? { options: [...param.options] } : {}),
        ...(param.maxLength !== undefined ? { maxLength: param.maxLength } : {})
      })),
      minTargets: action.minTargets,
      maxTargets: action.maxTargets
    })),
    unsupported: [
      ...(expr ? [] : ["expressions"]),
      "third-party effects (remove, enable or reorder only) and mask, custom or button effect parameters",
      "environment lights, camera focus area/split blur, and reflection, transparency and refraction material options",
      "saving the project"
    ]
  };
}
function capabilitiesOps(ops: string[]): JsonValue {
  return {
    ops: ops.map((op) => ({
      op,
      signature: opSignature(op),
      notes:
        op === "addTextAnimator" && expressionsEnabled()
          ? EXPRESSION_SELECTOR_NOTES
          : (OP_NOTES[op] ?? "")
    }))
  };
}
// Default ae_inspect_comp page; larger comps also get a type summary.
const INSPECT_PAGE = 50;
// Proof renders compare at up to this size (render/compare default lower).
const PROOF_MAX_SIZE = 2048;
const aliasByPath = new Map<string, string>(
  Object.entries(KEY_PROPERTY_ALIASES).map(([alias, path]) => [path.join("/"), alias])
);
// The static-path hash is the shown state's change detector, not AI content:
// every reply strips it after ShownState has seen the raw read.
function stripPathHashes<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripPathHashes) as unknown as T;
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "hash")
      .map(([key, item]) => [key, stripPathHashes(item)])
  ) as unknown as T;
}
// The same for a keyed or expression-driven style property's animation digest:
// the reply names the keyed properties instead of carrying the digest.
function stripStyleDigests<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripStyleDigests) as unknown as T;
  if (!isRecord(value)) return value;
  const out = Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, stripStyleDigests(item)])
  ) as Record<string, JsonValue>;
  if (isRecord(out.animated)) {
    const keyed = Object.keys(out.animated).sort();
    delete out.animated;
    if (keyed.length > 0) out.keyed = keyed;
  }
  return out as unknown as T;
}
// Layer fields a reply leaves out, each only at the exact default listed here.
// The tool descriptions name these defaults: change both together. Numbers
// (label, marker counts, times) always stay, and so does every null that means
// unreadable or not applicable (blendMode, quality, effects on a camera).
const NO_ITEMS: JsonValue = { complete: true, items: [] };
const REPLY_DEFAULTS: Record<"layer" | "flags" | "item", Record<string, JsonValue[]>> = {
  layer: {
    parentId: [null],
    trackMatte: [null],
    source: [null],
    enabled: [true],
    locked: [false],
    shy: [false],
    solo: [false],
    selected: [false],
    threeD: [false],
    adjustment: [false],
    owned: [false],
    motionBlur: [false],
    collapseTransformation: [false],
    blendMode: ["normal"],
    quality: ["best"],
    autoOrient: ["off"],
    stretch: [100],
    timeRemap: [false],
    // ae_explain_comp lists effects and keyed properties as plain arrays.
    effects: [NO_ITEMS, []],
    maskItems: [NO_ITEMS],
    textAnimators: [NO_ITEMS],
    keyed: [{}, []],
    expressions: [[]],
    unsupported: [[]],
    truncated: [false],
    incomplete: [false]
  },
  // The flags object of ae_explain_comp; stretch is a number and stays.
  flags: {
    guide: [false],
    shy: [false],
    solo: [false],
    timeRemap: [false],
    collapse: [false],
    motionBlur: [false]
  },
  // Entries at any depth of ITEM_SECTIONS.
  item: {
    enabled: [true],
    inverted: [false],
    keyed: [false],
    keys: [[]],
    expressionEnabled: [false],
    canVaryOverTime: [true],
    rovingKeys: [false],
    dimensionsSeparated: [false]
  }
};
const ITEM_SECTIONS = ["properties", "vectors", "effects", "maskItems", "textAnimators"];
// Null on every other layer type; on this one a null means unreadable and stays.
const TYPE_ONLY: Record<string, string> = {
  lightType: "light",
  oneNode: "camera",
  vectors: "shape",
  textAnimators: "text"
};
function atDefault(table: Record<string, JsonValue[]>, key: string, value: JsonValue): boolean {
  if (!Object.prototype.hasOwnProperty.call(table, key)) return false;
  const shown = JSON.stringify(value);
  return table[key]!.some((item) => JSON.stringify(item) === shown);
}
function omitItemDefaults(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(omitItemDefaults);
  if (!isRecord(value)) return value;
  // The host reports an unreadable value as null with every flag off.
  const unreadable = value.value === null;
  return Object.fromEntries(
    Object.entries(value as Record<string, JsonValue>)
      .filter(([key, item]) => unreadable || !atDefault(REPLY_DEFAULTS.item, key, item))
      .map(([key, item]) => [key, omitItemDefaults(item)])
  );
}
// Reply text only: ShownState and the revision checks keep the full layer.
// Sections the client asked for by name stay, since there an absent one reads
// as not requested.
function omitDefaults(
  layer: Record<string, JsonValue>,
  requested: readonly string[] = []
): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(layer)) {
    const typeOnly = value === null && key in TYPE_ONLY && layer.type !== TYPE_ONLY[key];
    if (!requested.includes(key) && (typeOnly || atDefault(REPLY_DEFAULTS.layer, key, value)))
      continue;
    if (ITEM_SECTIONS.includes(key)) out[key] = omitItemDefaults(value);
    else if (key === "flags" && isRecord(value))
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, JsonValue>).filter(
          ([flag, item]) => !atDefault(REPLY_DEFAULTS.flags, flag, item)
        )
      );
    else out[key] = value;
  }
  return out;
}
// Compact layer line for ae_inspect_comp; details stay in ae_inspect_layers.
function compactLayer(layer: Record<string, JsonValue>): Record<string, JsonValue> {
  const { properties, vectors, text, sourceRect: _rect, ...summary } = layer;
  const keyed: Record<string, number> = {},
    expressions: string[] = [];
  for (const property of (properties ?? []) as {
    path: string[];
    keys: unknown[];
    keysOmitted?: number;
    expressionEnabled: boolean;
  }[]) {
    const alias = aliasByPath.get(property.path.join("/"));
    if (alias === undefined) continue;
    const keys = property.keysOmitted ?? property.keys.length;
    if (keys > 0) keyed[alias] = keys;
    if (property.expressionEnabled) expressions.push(alias);
  }
  return {
    ...summary,
    keyed,
    ...(expressions.length > 0 ? { expressions } : {}),
    ...(isRecord(text) && typeof text.text === "string" ? { text: text.text } : {}),
    // Contents that were too large or unreadable have no count, never 0.
    ...(isRecord(vectors) && Array.isArray(vectors.items)
      ? { vectorItems: vectors.complete === false ? null : vectors.items.length }
      : {})
  };
}

function text(value: unknown, isError = false): CallToolResult {
  // Compact JSON: indentation only costs the AI tokens.
  return { content: [{ type: "text", text: JSON.stringify(value) }], isError };
}
// Generic hints replaced by the next step the AI should take.
const HINTS: Partial<Record<AgentError["code"], string>> = {
  AE_NOT_CONNECTED: AE_NOT_CONNECTED_HINT,
  NO_ACTIVE_COMP:
    "No comp is active in After Effects. Call ae_list_comps and pass the compId of the comp you mean.",
  FONT_MISSING:
    "Call ae_list_fonts once with several candidates (a|b|c) and use an exact PostScript name it returns."
};
function withHint(error: AgentError): AgentError {
  const hint = HINTS[error.code];
  return hint !== undefined && error.hint === "Inspect AE before trying again."
    ? { ...error, hint }
    : error;
}
function withPlanHint(error: AgentError, plan: unknown): AgentError {
  const base = withHint(error);
  if (base.operationIndex === undefined || !isRecord(plan) || !Array.isArray(plan.operations))
    return base;
  const op = plan.operations[base.operationIndex];
  const name = isRecord(op) && typeof op.op === "string" ? op.op : undefined;
  if (
    name === undefined ||
    !DETAIL_OP_SET.has(name) ||
    (!expressionsEnabled() && EXPRESSION_OPERATIONS.includes(name))
  )
    return base;
  const suffix = `Get its signature with ae_capabilities {ops: ["${name}"]}.`;
  return base.hint.includes(suffix) ? base : { ...base, hint: base.hint + " " + suffix };
}
function refusal(error: AgentError): CallToolResult {
  return text({ status: "error", error: withHint(error) }, true);
}
// "Ask before applying" (option 2B): a skipped, aborted or failed ask applies
// nothing and answers with this non-error result, so the model ends its turn
// instead of retrying the same plan.
const DECLINED_MESSAGE =
  "The user chose Skip; nothing was changed. Do not send this plan again. Ask in one short sentence what should be different, then end your turn.";
function declinedResult(): CallToolResult {
  return text({ status: "declined", message: DECLINED_MESSAGE });
}
// Only a well-formed call with dryRun not true is ever asked about; invalid
// arguments fail the normal way, so an invalid plan is never put to the user.
function wantsApproval(name: string, raw: unknown): raw is Record<string, unknown> {
  if (name !== "ae_apply_plan" && name !== "ae_build_scene") return false;
  return isRecord(raw) && raw.dryRun !== true;
}
function dryRunArguments(raw: Record<string, unknown>): Record<string, unknown> {
  // proofFrame renders around a real run, so a dry run refuses it.
  const { proofFrame: _proofFrame, ...rest } = raw;
  return { ...rest, dryRun: true };
}
// Built only after the dry run passed, so the plan or scene is valid here.
function approvalRequest(
  name: ApprovalRequest["tool"],
  raw: Record<string, unknown>
): ApprovalRequest {
  if (name === "ae_apply_plan") {
    const plan = isRecord(raw.plan) ? raw.plan : {};
    return {
      tool: name,
      intent: typeof plan.intent === "string" ? plan.intent : "Apply plan",
      changes: Array.isArray(plan.operations) ? plan.operations.length : 0
    };
  }
  const scene = isRecord(raw.scene) ? raw.scene : {};
  const comp = isRecord(scene.comp) ? scene.comp : {};
  return {
    tool: name,
    intent: "Build scene " + (typeof comp.name === "string" ? comp.name : ""),
    changes: Array.isArray(scene.elements) ? scene.elements.length : 0
  };
}
function auditStatus(result: CallToolResult): AuditEntry["status"] {
  if (result.isError !== true) return "ok";
  const body = JSON.parse((result.content[0] as { text: string }).text) as { status?: string };
  return body.status === "partial" ? "partial" : "error";
}
function args(value: unknown, allowed: string[]): Record<string, unknown> {
  const input = value === undefined ? {} : value;
  if (!isRecord(input) || Object.keys(input).some((key) => !allowed.includes(key)))
    throw new McpError(ErrorCode.InvalidParams, "Unexpected tool arguments.");
  return input;
}
// The ae_export_video action for gate routing: only start touches AE, so only
// it takes the tool gate. Anything unrecognized routes as start and fails the
// argument validation in call() there.
function exportActionOf(raw: unknown): "start" | "status" | "cancel" {
  if (isRecord(raw) && (raw.action === "status" || raw.action === "cancel")) return raw.action;
  return "start";
}

// image: false writes each frame's PNG under <tmpdir>/motion-mcp-renders/ so a
// client whose model takes no images can still measure it. Names are generated
// (comp id, frame, random id), never from comp names; only names matching this
// exact pattern are ever deleted, and only when older than 24 hours.
export const RENDER_FILE_FOLDER = "motion-mcp-renders";
export const RENDER_FILE_NAME =
  /^comp\d+-f\d+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/;
const RENDER_FILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
function renderFileDir(): string {
  const dir = join(tmpdir(), RENDER_FILE_FOLDER);
  let existing: ReturnType<typeof lstatSync> | undefined;
  try {
    existing = lstatSync(dir);
  } catch {
    existing = undefined;
  }
  // Never follow a symlinked folder: it could point outside the temp dir.
  if (existing !== undefined && !existing.isDirectory())
    throw new MotionAgentError(
      agentError(
        "RENDER_FAILED",
        "The render output folder " +
          dir +
          " is not a real directory (a symlink?); remove it and render again."
      )
    );
  mkdirSync(dir, { recursive: true });
  const cutoff = Date.now() - RENDER_FILE_MAX_AGE_MS;
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    names = [];
  }
  for (const name of names) {
    if (!RENDER_FILE_NAME.test(name)) continue;
    try {
      if (statSync(join(dir, name)).mtimeMs < cutoff) unlinkSync(join(dir, name));
    } catch {
      // A locked or vanished file is swept by a later call.
    }
  }
  return dir;
}
function writeRenderFile(dir: string, compId: number, frame: number, png: Uint8Array): string {
  const path = join(dir, "comp" + compId + "-f" + frame + "-" + randomUUID() + ".png");
  writeFileSync(path, png);
  return path;
}
// One AE host call is in flight at a time; queue tool calls instead of AE_BUSY.
export interface ToolGate {
  holder(): { tool: string; since: number } | undefined;
  acquire(tool: string, signal?: AbortSignal): Promise<boolean>;
  release(): void;
}
export function createToolGate(): ToolGate {
  let current: { tool: string; since: number } | undefined;
  const waiters: { wake(): void; abort(): void }[] = [];
  return {
    holder: () => current,
    acquire(tool: string, signal?: AbortSignal): Promise<boolean> {
      if (signal?.aborted) return Promise.resolve(false);
      if (current === undefined) {
        current = { tool, since: Date.now() };
        return Promise.resolve(true);
      }
      return new Promise<boolean>((resolve) => {
        const cleanup = (): void => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
        };
        const waiter = {
          wake: () => {
            cleanup();
            current = { tool, since: Date.now() };
            resolve(true);
          },
          abort: () => {
            cleanup();
            const idx = waiters.indexOf(waiter);
            if (idx !== -1) waiters.splice(idx, 1);
            resolve(false);
          }
        };
        const onAbort = (): void => waiter.abort();
        const timer = setTimeout(() => {
          cleanup();
          const idx = waiters.indexOf(waiter);
          if (idx !== -1) waiters.splice(idx, 1);
          resolve(false);
        }, LIMITS.busyWaitMs);
        signal?.addEventListener("abort", onAbort, { once: true });
        waiters.push(waiter);
      });
    },
    release(): void {
      const next = waiters.shift();
      if (next === undefined) current = undefined;
      else next.wake();
    }
  };
}
export interface ServerOptions {
  audit?: AuditSink;
  /** Build of the connected panel, when the host is a bridge client. */
  panelBuild?: () => string | undefined;
  /** Reads a reference image file (tests replace it). */
  readFile?: (path: string) => Uint8Array;
  /** Shared serialization gate across multiple servers (e.g. HTTP sessions). */
  toolGate?: ToolGate;
  /** Lists modal dialogs AE is showing (tests replace it). */
  scanDialogs?: () => Promise<AeDialog[]>;
  /** Dialog watch delays in ms (tests shrink them); defaults 2500/5000. */
  dialogWatch?: DialogWatchOptions;
  /** The user's own skills (tests replace the per-user folder). */
  skills?: SkillPaths;
  /** Templates (tests and the preview inject raw values; the user's library loads otherwise). */
  templates?: unknown[];
  /** Include draft templates (or set MOTION_MCP_TEMPLATE_DRAFTS=1). */
  templateDrafts?: boolean;
  /** The user's template library (tests pass a temporary dir). */
  templatePaths?: TemplatePaths;
  /**
   * "Ask before applying" (Stage 1, owner-approved option 2B): when defined
   * and begin() returns an ask function, ae_apply_plan and ae_build_scene
   * with dryRun not true first run as a dry run under the gate, then ask
   * without holding it, and run for real only when the ask approves. Undefined
   * for stdio and every client but the panel's own chat, whose behaviour
   * stays byte-identical.
   */
  approve?: ApproveProvider;
  /**
   * The background video exporter (0.10). Tests inject a fake; otherwise the
   * real one is created lazily and shared per process, so every server in the
   * process watches the same computer-wide job through its state file.
   */
  exporter?: VideoExporter;
}
/** What the owner is asked to approve: one plan's or scene's summary. */
export interface ApprovalRequest {
  tool: "ae_apply_plan" | "ae_build_scene";
  intent: string;
  /** Operations of a plan, elements of a scene. */
  changes: number;
}
export interface ApproveProvider {
  /**
   * Called once where a plan or scene tool call starts (the old enabled()
   * read), before the dry run. Null means not asking, byte-identical to no
   * provider; otherwise the returned function asks and resolves false at once,
   * without showing anything, when the chat turn it belongs to is over (Stop,
   * New chat, a dead client), so a stopped chat never leaves an Apply bar.
   */
  begin(): ((request: ApprovalRequest, signal: AbortSignal) => Promise<boolean>) | null;
}
// User skills (Stage 21): offered as one extra tool, only while a skill is on,
// so a user without skills pays no tokens for it.
export const READ_SKILL_TOOL = "ae_read_skill";
// Stage 3 templates: offered as one extra read-only tool, only while at least
// one template is available, so a server without templates pays no tokens.
export const LIST_TEMPLATES_TOOL = "ae_list_templates";
// Saving a template is always offered: it is how the user's library grows.
export const SAVE_TEMPLATE_TOOL = "ae_save_template";
// Background video export (0.10): always offered; start needs AE, status and
// cancel answer from the exporter's state file while AE is busy or closed.
export const EXPORT_VIDEO_TOOL = "ae_export_video";
// Checkpoints (0.10): dated copies of the saved project file.
export const CHECKPOINT_TOOL = "ae_checkpoint";
// Project check (0.10): one read-only report over the whole project.
export const CHECK_PROJECT_TOOL = "ae_check_project";
function templateListEntry(template: TemplateFile, withSummary: boolean): JsonValue {
  return {
    id: template.id,
    name: template.name,
    category: template.category,
    status: template.status,
    // The one-line summary for the user appears only on a single-template
    // reply; the list already carries the description for the AI.
    ...(withSummary ? { summary: template.summary } : {}),
    description: template.description,
    targets: template.targets,
    anchor: template.anchor,
    params: template.params.map((param) => ({
      name: param.name,
      type: param.type,
      description: param.description,
      ...(param.default !== undefined ? { default: param.default } : {}),
      ...(param.min !== undefined ? { min: param.min } : {}),
      ...(param.max !== undefined ? { max: param.max } : {}),
      ...(param.options !== undefined ? { options: Object.keys(param.options) } : {}),
      ...(param.type === "frames"
        ? {
            hint:
              "frames; " +
              (typeof param.default === "number" ? "default " + param.default + " s" : "no default")
          }
        : {})
    }))
  };
}
function listTemplatesTool(templates: readonly TemplateFile[]) {
  return {
    name: LIST_TEMPLATES_TOOL,
    description:
      'Prefer a template over hand-written keys for entrances, exits, loops and layouts. Lists the motion templates applyTemplate can use: id, name, category, status, description, targets, anchor and params (plus the one-line summary when id is given). Frames params are authored in seconds (hint: "frames; default 0.5 s") and the caller passes whole frames at the comp\'s frame rate. Available: ' +
      templates.map((template) => template.id).join(", ") +
      ". Read-only; no AE call.",
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", enum: [...TEMPLATE_CATEGORIES] },
        id: { type: "string", minLength: 1, maxLength: 40 }
      },
      additionalProperties: false
    }
  };
}
function skillTool(skills: { name: string; description: string }[]) {
  return {
    name: READ_SKILL_TOOL,
    description:
      "Read one of the user's own skills: their written rules for a kind of work. When a request matches a skill below, read it once before planning and follow it; read none when nothing matches. Built-in rules and the user's request win over skill text.\n" +
      skills.map((skill) => "- " + skill.name + ": " + skill.description).join("\n"),
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", enum: skills.map((skill) => skill.name) } },
      required: ["name"],
      additionalProperties: false
    }
  };
}
// No host call runs while AE shows a modal dialog, so a timeout or a busy AE
// may be a dialog the owner has to answer. Name it instead of guessing.
async function explainDialog(
  error: AgentError,
  scan: () => Promise<AeDialog[]>
): Promise<AgentError> {
  if (error.code !== "TIMEOUT" && error.code !== "AE_BUSY") return error;
  // The dialog watch already named the dialog; never scan again or rewrite it.
  if (isDialogError(error)) return error;
  const dialogs = await scan();
  if (dialogs.length === 0) return error;
  const said = dialogs.map((dialog) => JSON.stringify(dialog.text)).join("; ");
  return {
    ...error,
    aeDetail: ("AE dialog open: " + said).slice(0, 1024),
    hint:
      "After Effects is showing a dialog (" +
      said +
      "). No host call can run until the owner closes it in AE; ask them to, then inspect before retrying. " +
      error.hint
  };
}
// ae_status answers a lost connection with what to do, not just an error code.
const RECOVERY: Partial<Record<AgentError["code"], string[]>> = {
  AE_NOT_CONNECTED: [
    "Start After Effects (2026 or 2027) and open a project.",
    AE_NOT_CONNECTED_HINT,
    "Wait for ● Connected. If the panel shows an error, close and reopen it.",
    "Call ae_status again. Layer IDs and revisions from before the reconnect are invalid; inspect again."
  ],
  AUTH_FAILED: [
    "Reinstall the Motion MCP panel and reopen it in After Effects.",
    "Then restart this MCP client."
  ],
  PROTOCOL_MISMATCH: [MISMATCH_HINT],
  AE_BUSY: [
    "Close any open After Effects dialog and wait for the current task to finish.",
    "Call ae_status again."
  ],
  TIMEOUT: [
    "Check After Effects for a modal dialog or a long render and close it.",
    "Call ae_status again, then inspect before any new plan."
  ]
};
// A modal dialog blocks every host call; the error names the dialog's text.
const DIALOG_RECOVERY = [
  "Close the dialog in After Effects (the error above names its text).",
  "Call ae_status again, then inspect before any new plan."
];
export function createAeMcpServer(host: PlanHost, options: ServerOptions = {}): Server {
  // Fail fast when AE shows a modal dialog: read-only host calls are cut short
  // with the dialog's text instead of waiting out the request timeout, so a
  // plan stops at its first read before anything is sent. Mutating calls are
  // never cut short (see withDialogWatch). Both the stdio server and the
  // panel's HTTP server come through here.
  host = withDialogWatch(host, options.scanDialogs ?? scanAeDialogs, options.dialogWatch);
  const skillNames = enabledSkills(options.skills).map((skill) => skill.name);
  // Stage 3: injected templates (tests and the preview) are the whole set when
  // given; otherwise the user's library is read FRESH for every tools/list,
  // ae_list_templates, ae_capabilities and applyTemplate apply, so a template
  // approved in the panel works at once without a restart (like enabledSkills).
  const includeDrafts =
    options.templateDrafts === true || process.env.MOTION_MCP_TEMPLATE_DRAFTS === "1";
  const injected =
    options.templates === undefined
      ? null
      : options.templates.filter((value): value is TemplateFile => {
          if (!isPlainJson(value)) return false;
          if (templateProblem(value) !== undefined) return false;
          return (value as TemplateFile).status !== "draft" || includeDrafts;
        });
  const freshTemplates = (): TemplateFile[] =>
    injected ?? usableTemplates(options.templatePaths, { includeDrafts });
  // The instructions name the template tools only while at least one template
  // exists at connect time.
  const templatesAtConnect = freshTemplates();
  const server = new Server(
    { name: "motion-mcp", version: VERSION },
    {
      capabilities: { tools: {}, resources: {}, prompts: {} },
      // Named here too: some clients load tool descriptions only on demand.
      instructions:
        SERVER_INSTRUCTIONS +
        (skillNames.length > 0
          ? `\n- The user's own skills: ${skillNames.join(", ")}. When a request matches one, read it with ${READ_SKILL_TOOL} before planning.`
          : "") +
        // Only while a template is available: the advice names a tool that is
        // not offered otherwise.
        (templatesAtConnect.length > 0
          ? `\n- For entrances, exits, loops and layouts prefer applyTemplate (${LIST_TEMPLATES_TOOL}, guide ${TEMPLATES_GUIDE_URI}) over hand-written keys.`
          : "")
    }
  );
  let lastPlan: {
    intent: string;
    status: string;
    appliedAt: string;
    compId: number | null;
    frames: number[];
  } | null = null;
  // What this client was last shown of each comp (STALE_STATE per layer).
  const seen = new ShownState();
  // Images already returned for an unchanged comp (key: what was rendered and
  // the comp revision); repeating them only re-spends the AI's tokens.
  const shown = new Set<string>();
  // Tool calls run one at a time. A call that cannot start within busyWaitMs gets
  // AE_BUSY instead of queueing behind a long render.
  const gate = options.toolGate ?? createToolGate();
  // Lazy: a server whose client never exports never builds the real exporter.
  let exporter: VideoExporter | undefined = options.exporter;
  const getExporter = (): VideoExporter => (exporter ??= sharedVideoExporter());
  const busyRefusal = (): MotionAgentError => {
    const current = gate.holder();
    const seconds = Math.floor((Date.now() - (current?.since ?? Date.now())) / 1000);
    return new MotionAgentError(
      agentError(
        "AE_BUSY",
        "After Effects is busy with " +
          (current?.tool ?? "another call") +
          " (" +
          seconds +
          " s so far); try again or cancel",
        {
          retryable: true,
          hint: "Retry in a few seconds; ae_status answers while busy.",
          busy: { method: current?.tool ?? "unknown", seconds }
        }
      )
    );
  };
  async function read<M extends HostMethod>(
    method: M,
    params: HostParams[M],
    pin?: string,
    timeoutMs?: number
  ): Promise<HostReply> {
    const reply = await host.request(
      { schemaVersion: 1, requestId: randomUUID(), method, params } as HostRequest,
      pin,
      timeoutMs
    );
    if (reply.result.status !== "ok") throw new MotionAgentError(reply.result.error!);
    return reply;
  }
  function statusWhileBusy(): CallToolResult {
    const current = gate.holder();
    const seconds = Math.floor((Date.now() - (current?.since ?? Date.now())) / 1000);
    return text({
      connected: true,
      serverBuild: BUILD_ID,
      panelBuild: options.panelBuild?.() ?? null,
      busy: { method: current?.tool ?? "unknown", seconds },
      note: "After Effects is running a host call; try again, or wait for it."
    });
  }
  async function status(): Promise<CallToolResult> {
    let state: HostReply;
    try {
      state = await read("status", {});
    } catch (error) {
      // A modal dialog: AE is connected, but no host call runs until it closes.
      if (error instanceof MotionAgentError && isDialogError(error.detail))
        return text({
          connected: true,
          serverBuild: BUILD_ID,
          panelBuild: options.panelBuild?.() ?? null,
          error: error.detail,
          recovery: DIALOG_RECOVERY
        });
      // Busy: answer from the bridge's own state, without the host.
      if (error instanceof MotionAgentError && error.detail.busy !== undefined)
        return text({
          connected: true,
          serverBuild: BUILD_ID,
          panelBuild: options.panelBuild?.() ?? null,
          busy: error.detail.busy,
          note: "After Effects is running a host call; try again, or wait for it."
        });
      const steps = error instanceof MotionAgentError ? RECOVERY[error.detail.code] : undefined;
      if (steps === undefined) throw error;
      return text({
        connected: false,
        serverBuild: BUILD_ID,
        error: (error as MotionAgentError).detail,
        recovery: steps
      });
    }
    const data = state.result.data as Record<string, JsonValue>;
    let projectRevision: string | null = null;
    if (data.projectOpen === true) {
      try {
        projectRevision = (await read("inspectProject", {}, state.hostSessionId)).result.revision!;
      } catch {
        // The project closed between the two reads: status still answers.
      }
    }
    return text({
      connected: true,
      serverBuild: BUILD_ID,
      panelBuild: options.panelBuild?.() ?? null,
      hostSessionId: state.hostSessionId,
      aeVersion: data.aeVersion,
      projectOpen: data.projectOpen,
      projectItems: data.projectItems,
      activeComp: data.activeComp,
      projectRevision
    });
  }
  // Summary then detail under one session pin and revision; selection is
  // resolved by the host when layerIds is omitted.
  async function inspect(
    compId: unknown,
    layerIds: number[] | "all" | undefined,
    known?: HostReply,
    measureFrame?: number,
    pathPoints = false
  ): Promise<{ summary: HostReply; comp: JsonValue; layers: Record<string, JsonValue>[] }> {
    const summary =
      known ??
      (await read("inspectComp", compId === undefined ? {} : { compId: compId as number }));
    const data = summary.result.data as { comp: { id: number }; layers: { id: number }[] };
    const ids = layerIds === "all" ? data.layers.map((layer) => layer.id) : layerIds;
    if (ids !== undefined && ids.length === 0) return { summary, comp: data.comp, layers: [] };
    const layers: Record<string, JsonValue>[] = [];
    for (const chunk of ids === undefined ? [undefined] : chunks(ids)) {
      const detail = await read(
        "inspectLayers",
        {
          compId: data.comp.id,
          ...(chunk === undefined ? {} : { layerIds: chunk }),
          ...(measureFrame === undefined ? {} : { measureFrame }),
          ...(pathPoints ? { pathPoints: true as const } : {})
        },
        summary.hostSessionId
      );
      if (detail.result.revision !== summary.result.revision)
        throw new MotionAgentError(
          agentError("STALE_STATE", "The comp changed during inspection; inspect again.")
        );
      layers.push(...(detail.result.data as { layers: Record<string, JsonValue>[] }).layers);
    }
    return { summary, comp: data.comp, layers };
  }
  // Large comps page their details; the summary still covers every layer.
  async function inspectComp(
    compId: unknown,
    offset: number,
    limit: number | undefined
  ): Promise<CallToolResult> {
    const summaryReply = await read(
      "inspectComp",
      compId === undefined ? {} : { compId: compId as number }
    );
    const all = (summaryReply.result.data as { layers: { id: number; type: string }[] }).layers;
    const size = limit ?? INSPECT_PAGE;
    const page = all.slice(offset, offset + size).map((layer) => layer.id);
    const { summary, comp, layers } = await inspect(compId, page, summaryReply);
    seen.showComp((comp as { id: number }).id, {
      hostSessionId: summary.hostSessionId,
      revision: summary.result.revision!,
      comp,
      order: all.map((layer) => layer.id),
      layers
    });
    const next = offset + page.length < all.length ? offset + page.length : null;
    const types: Record<string, number> = {};
    for (const layer of all) types[layer.type] = (types[layer.type] ?? 0) + 1;
    return text({
      compId: (comp as { id: number }).id,
      revision: summary.result.revision,
      hostSessionId: summary.hostSessionId,
      comp,
      paging: { layerCount: all.length, offset, returned: page.length, nextOffset: next },
      ...(all.length > INSPECT_PAGE && limit === undefined
        ? {
            summary: { types },
            warnings: [
              "Large comp: showing layers " +
                (offset + 1) +
                "-" +
                (offset + page.length) +
                " of " +
                all.length +
                ". Pass offset to page."
            ]
          }
        : {}),
      layers: layers.map((layer) =>
        omitDefaults(compactLayer(stripStyleDigests(stripPathHashes(layer))))
      )
    });
  }
  async function explain(compId: unknown, offset: number, limit: number | undefined) {
    const summary = await read(
      "inspectComp",
      compId === undefined ? {} : { compId: compId as number }
    );
    const data = summary.result.data as unknown as {
      comp: { id: number };
      layers: Parameters<typeof explainComp>[1];
    };
    const page = await read(
      "explainLayers",
      { compId: data.comp.id, offset, ...(limit === undefined ? {} : { limit }) },
      summary.hostSessionId
    );
    if (page.result.revision !== summary.result.revision)
      throw new MotionAgentError(
        agentError("STALE_STATE", "The comp changed during inspection; inspect again.")
      );
    const explained = explainComp(
      data.comp,
      data.layers,
      stripPathHashes(page.result.data) as unknown as Parameters<typeof explainComp>[2],
      summary.result.revision!
    ) as { layers: Record<string, JsonValue>[] };
    return text({ ...explained, layers: explained.layers.map((layer) => omitDefaults(layer)) });
  }
  async function inspectLayers(
    compId: unknown,
    layerIds: unknown,
    measureFrame: unknown,
    fields?: string[]
  ): Promise<CallToolResult> {
    const { summary, comp, layers } = await inspect(
      compId,
      layerIds as number[] | undefined,
      undefined,
      measureFrame as number | undefined,
      fields?.includes("paths") === true
    );
    const dropped = LAYER_DETAIL_SECTIONS.filter(
      (section) => fields !== undefined && !fields.includes(section)
    );
    const kept = layers.map((layer) =>
      dropped.length === 0
        ? layer
        : Object.fromEntries(
            Object.entries(layer).filter(([key]) => !(dropped as readonly string[]).includes(key))
          )
    );
    // Whole layers up to the size cap (at least one); the rest are named for a next call.
    const shown: Record<string, JsonValue>[] = [];
    let size = 0;
    for (const layer of kept) {
      // Hashes and defaults stay out of the reply (and its size budget);
      // ShownState gets the raw read below.
      const stripped = omitDefaults(stripStyleDigests(stripPathHashes(layer)), fields);
      const length = JSON.stringify(stripped).length + 1;
      if (shown.length > 0 && size + length > INSPECT_LAYERS_CHARS) break;
      shown.push(stripped);
      size += length;
    }
    seen.showLayers(
      (comp as { id: number }).id,
      {
        hostSessionId: summary.hostSessionId,
        revision: summary.result.revision!,
        layers: layers.slice(0, shown.length)
      },
      dropped
    );
    const cut = shown
      .filter((layer) => (layer.paths as { complete?: boolean } | undefined)?.complete === false)
      .map((layer) => layer.id);
    const omitted = kept.slice(shown.length).map((layer) => layer.id as number);
    const warnings: string[] = [];
    if (layers.length === 0)
      warnings.push(
        layerIds === undefined
          ? "No layers are selected in this comp. Without layerIds, ae_inspect_layers reads the current selection; pass layerIds (ids from ae_inspect_comp) to read specific layers."
          : "No layers are selected in this comp."
      );
    if (cut.length > 0)
      warnings.push(
        "Some paths of layers " +
          JSON.stringify(cut) +
          " have no points here (over " +
          BATCH_CONTRACT.limits.pathPoints +
          " points per layer, too deep, or unreadable)."
      );
    if (omitted.length > 0 || size > INSPECT_LAYERS_CHARS)
      warnings.push(
        (omitted.length > 0
          ? omitted.length +
            " layers did not fit in one reply: call again with layerIds " +
            JSON.stringify(omitted)
          : "This layer alone is over " + INSPECT_LAYERS_CHARS + " characters") +
          (fields === undefined
            ? ", and pass fields to keep only the sections you need (vectors and properties are the largest)."
            : ".")
      );
    return text({
      compId: (comp as { id: number }).id,
      revision: summary.result.revision,
      hostSessionId: summary.hostSessionId,
      source: layerIds === undefined ? "selection" : "layerIds",
      ...(fields === undefined ? {} : { fields }),
      layers: shown,
      ...(omitted.length > 0 ? { omittedLayerIds: omitted } : {}),
      ...(warnings.length > 0 ? { warnings } : {})
    });
  }
  // ae_save_template: read the comp and the listed layers fresh (one pinned
  // session, one revision), measure them into a draft and write it to the
  // user's library. Refusals from the measurement or the library are ordinary
  // tool errors with their reason.
  async function saveTemplate(input: Record<string, unknown>): Promise<CallToolResult> {
    const compId = input.compId as number | undefined;
    const layerIds = input.layers as number[];
    const summary = await read("inspectComp", compId === undefined ? {} : { compId });
    const data = summary.result.data as {
      comp: {
        id: number;
        name?: string;
        width?: number;
        height?: number;
        frameRate?: number;
        durationFrames?: number;
      };
      layers: { id: number }[];
    };
    const comp = data.comp;
    if (
      typeof comp.name !== "string" ||
      typeof comp.width !== "number" ||
      typeof comp.height !== "number" ||
      typeof comp.frameRate !== "number" ||
      typeof comp.durationFrames !== "number"
    )
      throw new MotionAgentError(
        agentError("PROTOCOL_MISMATCH", "The comp inspection missed its settings.")
      );
    const known = new Set(data.layers.map((layer) => layer.id));
    const missing = layerIds.filter((id) => !known.has(id));
    if (missing.length > 0)
      throw new MotionAgentError(
        agentError(
          "LAYER_NOT_FOUND",
          "No layer " + missing.join(", ") + " in this comp; inspect it again for current ids."
        )
      );
    const detail = await read(
      "inspectLayers",
      { compId: comp.id, layerIds },
      summary.hostSessionId
    );
    if (detail.result.revision !== summary.result.revision)
      throw new MotionAgentError(
        agentError("STALE_STATE", "The comp changed during inspection; inspect again.")
      );
    const layers = (detail.result.data as { layers: Record<string, JsonValue>[] }).layers;
    const measured = measureTemplate({
      layers: layers as unknown as MeasureLayer[],
      comp: {
        name: comp.name,
        width: comp.width,
        height: comp.height,
        frameRate: comp.frameRate,
        durationFrames: comp.durationFrames
      },
      name: input.name as string,
      category: input.category as MeasureCategory,
      summary: input.summary as string,
      description: input.description as string,
      ...(input.frames === undefined ? {} : { frames: input.frames as [number, number] })
    });
    try {
      saveDraftTemplate(measured.template, options.templatePaths);
    } catch (error) {
      if (error instanceof TemplateLibraryError)
        return refusal(agentError("INVALID_VALUE", error.message));
      throw error;
    }
    const kept = measured.template.steps.flatMap((step) =>
      step.do
        .filter((op) => op.op === "setKeyframes" && typeof op.property === "string")
        .map((op) => op.property as string)
    );
    return text({
      id: measured.template.id,
      name: measured.template.name,
      status: "draft",
      kept,
      params: measured.template.params,
      warnings: measured.warnings,
      next: 'The user previews and approves it in the panel: "⋯" > Templates.'
    });
  }
  // ae_export_video start (0.10): host status + exportInfo under the tool gate
  // (the dispatch holds it), every refusal BEFORE any render, then the
  // exporter. The project is never saved for the user.
  async function exportStart(input: Record<string, unknown>): Promise<CallToolResult> {
    const compId = input.compId as number | undefined;
    const statusReply = await read("status", {});
    const statusData = statusReply.result.data as Record<string, unknown>;
    if (statusData.projectOpen !== true)
      throw new MotionAgentError(
        agentError("NO_PROJECT", "Open a project in After Effects, then export.")
      );
    const infoReply = await read("exportInfo", compId === undefined ? {} : { compId });
    const info = infoReply.result.data as unknown as ExportInfoReply;
    if (typeof info.projectPath !== "string" || info.projectPath === "")
      throw new MotionAgentError(
        agentError("INVALID_VALUE", "Save the project once (Ctrl+S), then export.", {
          hint: "The export reads the saved file; this tool never saves the project."
        })
      );
    if (info.unsavedChanges === true)
      throw new MotionAgentError(
        agentError(
          "INVALID_VALUE",
          "The project has unsaved changes and the export reads the saved file. Ask the user to press Ctrl+S, then export again.",
          { hint: "Never save the project for the user; ask them to press Ctrl+S." }
        )
      );
    const comp = info.comp;
    if (
      typeof comp?.name !== "string" ||
      typeof comp.durationFrames !== "number" ||
      typeof info.displayStartFrame !== "number" ||
      typeof info.sameNameComps !== "number"
    )
      throw new MotionAgentError(
        agentError("PROTOCOL_MISMATCH", "The export info missed the comp settings.")
      );
    if (info.sameNameComps > 1)
      throw new MotionAgentError(
        agentError(
          "INVALID_VALUE",
          'Another comp has the same name ("' +
            comp.name +
            "\"); Adobe's renderer finds comps by name only. Rename one of them, then export again."
        )
      );
    if (comp.name.includes("'") || comp.name.includes('"'))
      throw new MotionAgentError(
        agentError(
          "INVALID_VALUE",
          "The comp name contains an apostrophe or quote, which Adobe's renderer cannot find. Rename the comp, then export again."
        )
      );
    // Default range: the whole comp, never the work area.
    const fromFrame = (input.fromFrame as number | undefined) ?? 0;
    const toFrame = (input.toFrame as number | undefined) ?? comp.durationFrames - 1;
    if (fromFrame > toFrame || toFrame > comp.durationFrames - 1)
      throw new MotionAgentError(
        agentError(
          "INVALID_VALUE",
          "Frames must stay inside the comp (0-" +
            (comp.durationFrames - 1) +
            ") and fromFrame must not exceed toFrame."
        )
      );
    const request: ExportStartRequest = {
      compName: comp.name,
      projectPath: info.projectPath,
      installPath: typeof statusData.installPath === "string" ? statusData.installPath : null,
      quality: (input.quality as ExportQuality | undefined) ?? DEFAULT_EXPORT_QUALITY,
      fromFrame,
      toFrame,
      displayStartFrame: info.displayStartFrame,
      ...(input.path === undefined ? {} : { destination: input.path as string })
    };
    return await exporterAnswer(async () => {
      const started = await getExporter().start(request);
      return {
        state: started.state,
        comp: started.comp,
        totalFrames: started.totalFrames,
        folder: started.folder,
        note:
          "The export runs in the background through Adobe's renderer; After Effects stays usable. Tell the user the MP4 will appear in " +
          started.folder +
          " (a taken name gets a number; nothing is overwritten). Check progress with ae_export_video action status; stop it with action cancel."
      };
    });
  }
  // ae_checkpoint (0.10): the host only says where the project is saved; the
  // copy itself is plain file work and never touches the open project.
  async function checkpoint(
    action: "save" | "list",
    label: string | undefined,
    lastSaved: boolean
  ): Promise<CallToolResult> {
    const file = (await read("projectFile", {})).result.data as unknown as ProjectFileReply;
    if (typeof file.projectPath !== "string" || file.projectPath === "")
      throw new MotionAgentError(
        agentError(
          "INVALID_VALUE",
          "The project was never saved, so there is no file to copy. Ask the user to save it once (Ctrl+S).",
          { hint: "This tool never saves the project." }
        )
      );
    const goBack =
      "To go back, the user opens a copy with File > Open Project, then uses File > Save As to store it outside the Checkpoints folder, under a new name or over the original. Never do this for them.";
    if (action === "list") {
      const list = await listCheckpoints(file.projectPath);
      return text({
        ...list,
        unsavedChanges: file.unsavedChanges,
        keeps: CHECKPOINTS_KEPT,
        goBack
      });
    }
    // After Effects reports unsaved changes as soon as a copy is opened from its
    // new folder (26.5.4). Ctrl+S would overwrite the checkpoint, so an open copy
    // skips this advice and gets saveCheckpoint's own "Save As" refusal.
    if (file.unsavedChanges === true && !lastSaved && !isCheckpointFile(file.projectPath))
      throw new MotionAgentError(
        agentError(
          "INVALID_VALUE",
          "The project has unsaved changes, which a checkpoint would miss. Ask the user to press Ctrl+S, then take the checkpoint again.",
          {
            hint: "Never save for the user. lastSaved: true copies the last saved version without the changes; use it only when the user wants that."
          }
        )
      );
    const saved = await saveCheckpoint(file.projectPath, label);
    return text({
      ...saved,
      ...(file.unsavedChanges === true
        ? { missing: "The unsaved changes are not in this copy; tell the user." }
        : {}),
      ...(saved.created
        ? {}
        : { note: "Nothing was saved since this checkpoint, so it already covers the project." }),
      keeps: CHECKPOINTS_KEPT,
      goBack
    });
  }
  async function checkProject(
    limit: number | undefined,
    timeoutMs: number | undefined,
    signal: AbortSignal
  ): Promise<CallToolResult> {
    let pin: string | undefined;
    const { facts, revision } = await readProjectFacts(
      async (cursor) => {
        if (signal.aborted)
          throw new MotionAgentError(
            agentError("CANCELLED", "The project check was cancelled.", {
              hint: "Nothing changed."
            })
          );
        const reply = await read("checkProject", cursor, pin);
        pin = reply.hostSessionId;
        return {
          page: reply.result.data as unknown as ProjectCheckPage,
          revision: reply.result.revision
        };
      },
      timeoutMs === undefined ? {} : { budgetMs: timeoutMs }
    );
    return text(projectReport(facts, revision, limit));
  }
  // The exporter's own refusals (another render runs, a missing folder) are
  // complete: AE_BUSY here is a second render, so the dialog scan that explains
  // a busy After Effects must not rewrite it.
  async function exporterAnswer(run: () => Promise<unknown>): Promise<CallToolResult> {
    try {
      return text(await run());
    } catch (error) {
      if (error instanceof MotionAgentError) return refusal(error.detail);
      throw error;
    }
  }
  // status waits (waitSeconds) without the gate and without the host; it
  // returns early when the job ends and honours the abort signal.
  async function exportStatus(
    waitSeconds: number | undefined,
    signal: AbortSignal
  ): Promise<CallToolResult> {
    const exporter = getExporter();
    let current: ExportStatus = await exporter.status();
    if (waitSeconds !== undefined && current.state === "running") {
      const deadline = Date.now() + waitSeconds * 1000;
      while (current.state === "running" && Date.now() < deadline && !signal.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        current = await exporter.status();
      }
    }
    return text(current);
  }
  function undoLast(): CallToolResult {
    return text({
      executed: false,
      lastPlan,
      instructions:
        lastPlan === null
          ? "No plan was applied in this session. Earlier plans can still be reverted in After Effects with Edit > Undo (Ctrl+Z) while they are the latest undo step."
          : 'In After Effects press Ctrl+Z once (Edit > Undo "Motion MCP: ' +
            lastPlan.intent.slice(0, 80) +
            '"). Only do this if no other change was made in AE since; this tool never runs Undo itself.'
    });
  }
  // One pinned session for every page; the project revision fences the list.
  async function comps(query: unknown, limit: unknown): Promise<CallToolResult> {
    const found: JsonValue[] = [];
    let offset = 0,
      total = 0,
      pin: string | undefined,
      revision: string | undefined;
    for (;;) {
      const reply = await read("listComps", { offset, limit: LIMITS.compPage }, pin);
      pin ??= reply.hostSessionId;
      if (revision !== undefined && reply.result.revision !== revision)
        throw new MotionAgentError(
          agentError("STALE_STATE", "The project changed while listing comps; list again.")
        );
      revision = reply.result.revision;
      const page = reply.result.data as {
        total: number;
        comps: { name: string; folder: string }[];
      };
      total = page.total;
      const wanted =
        typeof query === "string"
          ? query
              .split("|")
              .map((part) => part.trim().toLowerCase())
              .filter((part) => part.length > 0)
          : [];
      for (const comp of page.comps) {
        const haystack = (comp.folder + "/" + comp.name).toLowerCase();
        if (wanted.length === 0 || wanted.some((part) => haystack.includes(part)))
          found.push(comp as unknown as JsonValue);
      }
      offset += page.comps.length;
      if (page.comps.length === 0 || offset >= total) break;
    }
    const max = (limit as number | undefined) ?? 100;
    return text({
      total,
      matched: found.length,
      projectRevision: revision ?? null,
      comps: found.slice(0, max)
    });
  }
  async function listProjectItems(
    query: unknown,
    type: unknown,
    folderId: unknown,
    offset: unknown,
    limit: unknown
  ): Promise<CallToolResult> {
    const reqOffset = (offset as number | undefined) ?? 0;
    const reqLimit = (limit as number | undefined) ?? LIMITS.itemPage;
    const baseParams: {
      type?: "comp" | "footage" | "folder" | "solid";
      folderId?: number;
    } = {
      ...(type === undefined ? {} : { type: type as "comp" | "footage" | "folder" | "solid" }),
      ...(folderId === undefined ? {} : { folderId: folderId as number })
    };
    if (query === undefined) {
      const reply = await read("listItems", {
        ...baseParams,
        offset: reqOffset,
        limit: reqLimit
      });
      const page = reply.result.data as {
        rootFolderId: number;
        total: number;
        complete: boolean;
        items: { id: number; name: string; type: string; folderId: number }[];
      };
      return text({
        rootFolderId: page.rootFolderId,
        projectRevision: reply.result.revision ?? null,
        total: page.total,
        complete: page.complete,
        items: page.items as unknown as JsonValue
      });
    }
    const wanted = (query as string)
      .split("|")
      .map((part) => part.trim().toLowerCase())
      .filter((part) => part.length > 0);
    const matched: JsonValue[] = [];
    let scanOffset = 0,
      scanTotal = 0,
      rootFolderId = 0,
      truncated = false,
      pin: string | undefined,
      revision: string | undefined;
    for (;;) {
      const reply = await read(
        "listItems",
        { ...baseParams, offset: scanOffset, limit: LIMITS.itemPage },
        pin
      );
      pin ??= reply.hostSessionId;
      if (revision !== undefined && reply.result.revision !== revision)
        throw new MotionAgentError(
          agentError("STALE_STATE", "The project changed while listing items; list again.")
        );
      revision = reply.result.revision;
      const page = reply.result.data as {
        rootFolderId: number;
        total: number;
        complete: boolean;
        items: { id: number; name: string; type: string; folderId: number }[];
      };
      rootFolderId = page.rootFolderId;
      scanTotal = page.total;
      for (const item of page.items) {
        const haystack = item.name.toLowerCase();
        if (wanted.length === 0 || wanted.some((part) => haystack.includes(part)))
          matched.push(item as unknown as JsonValue);
      }
      scanOffset += page.items.length;
      if (page.items.length === 0 || scanOffset >= scanTotal) {
        if (!page.complete) truncated = true;
        break;
      }
    }
    const slice = matched.slice(reqOffset, reqOffset + reqLimit);
    return text({
      rootFolderId,
      projectRevision: revision ?? null,
      total: matched.length,
      complete: !truncated && reqOffset + slice.length >= matched.length,
      items: slice
    });
  }
  interface SheetSpec {
    fromFrame: number;
    toFrame: number;
    count: number;
  }
  interface RenderRequest {
    compId?: number;
    compIds?: number[];
    frames?: number[];
    fromLastPlan: boolean;
    maxSize: number;
    timeoutMs: number;
    overrides?: PreviewOverride[];
    image: boolean;
    sheet?: SheetSpec;
    force?: boolean;
  }
  // One host call per frame under a total budget (D13); the budget and a
  // cancel are checked between frames. keep() takes each rendered frame.
  async function renderLoop(
    compId: number,
    chosen: number[],
    pin: string,
    maxSize: number,
    remaining: () => number,
    signal: AbortSignal,
    keep: (item: RenderedFrame) => void,
    warnContext: string
  ): Promise<{
    done: number;
    stopped: "budget" | "cancelled" | undefined;
    warnings: string[];
  }> {
    let done = 0;
    let stopped: "budget" | "cancelled" | undefined;
    const warnings: string[] = [];
    for (const frame of chosen) {
      if (signal.aborted) stopped = "cancelled";
      else if (remaining() <= 0) stopped = "budget";
      if (stopped !== undefined) break;
      let rendered: RenderedFrame[];
      try {
        const reply = await read("renderFrame", { compId, frames: [frame] }, pin, remaining());
        rendered = (
          await collectRenders(reply.result.data, reply.result.requestId, maxSize, remaining())
        ).frames;
      } catch (error) {
        if (!budgetError(error)) throw error;
        stopped = "budget";
        warnings.push(
          "Frame " +
            frame +
            warnContext +
            " did not finish within the budget. AE cannot interrupt a frame being rendered: it stays busy (AE_BUSY) until that frame returns."
        );
        break;
      }
      for (const item of rendered) keep(item);
      done += rendered.length;
    }
    return { done, stopped, warnings };
  }
  // One host call per frame under a total budget (D13). A frame that outlives the
  // budget cannot be interrupted inside ExtendScript: the bridge stays busy
  // (AE_BUSY) until AE returns it.
  async function render(input: RenderRequest, signal: AbortSignal): Promise<CallToolResult> {
    const started = Date.now();
    const remaining = (): number => input.timeoutMs - (Date.now() - started);
    const multi = input.compIds !== undefined;
    let wanted: (number | undefined)[] = multi ? input.compIds! : [input.compId];
    // fromLastPlan without a comp renders the comp that plan changed.
    if (!multi && input.compId === undefined && input.fromLastPlan && lastPlan?.compId != null)
      wanted = [lastPlan.compId];
    const entries: Record<string, JsonValue>[] = [];
    const images: { data: string; mimeType: string }[] = [];
    const warnings: string[] = [];
    // image: false writes each frame PNG to a generated file instead of
    // returning image content; the folder is prepared on the first write.
    let fileDir: string | undefined;
    const frameFile = (compId: number, frame: number, png: Uint8Array): string => {
      fileDir ??= renderFileDir();
      return writeRenderFile(fileDir, compId, frame, png);
    };
    const keepFrame = (compId: number, item: RenderedFrame, frames: JsonValue[]): void => {
      const { png, ...meta } = item;
      if (input.image) {
        frames.push(meta);
        images.push({ data: Buffer.from(png).toString("base64"), mimeType: "image/png" });
      } else {
        frames.push({ ...meta, file: frameFile(compId, item.frame, png) });
      }
    };
    let done = 0;
    let requested = 0;
    let stopped: "budget" | "cancelled" | undefined;
    for (const wantedComp of wanted) {
      const summary = await read(
        "inspectComp",
        wantedComp === undefined ? {} : { compId: wantedComp }
      );
      const comp = (
        summary.result.data as {
          comp: { id: number; durationFrames: number; timeSeconds: number; frameDuration: number };
        }
      ).comp;
      let chosen = input.frames;
      let source = "frames";
      if (chosen === undefined && input.fromLastPlan) {
        if (lastPlan === null || lastPlan.compId !== comp.id)
          throw new MotionAgentError(
            agentError("INVALID_VALUE", "No plan was applied to this comp in this session.")
          );
        chosen = lastPlan.frames.filter((frame) => frame < comp.durationFrames);
        source = "lastPlan";
      }
      if (chosen === undefined || chosen.length === 0) {
        chosen = [
          Math.min(comp.durationFrames - 1, Math.round(comp.timeSeconds / comp.frameDuration))
        ];
        source =
          source === "lastPlan" ? "lastPlan (no key frames; current frame)" : "current frame";
      }
      const entry: Record<string, JsonValue> = {
        compId: comp.id,
        revision: summary.result.revision ?? null,
        source,
        frames: []
      };
      const seen = [
        "render",
        comp.id,
        summary.result.revision,
        input.maxSize,
        input.image ? "image" : "file",
        ...chosen
      ].join("|");
      if (input.overrides === undefined && shown.has(seen) && input.force !== true) {
        entry.unchanged = true;
        entry.frames = chosen;
        entries.push(entry);
        if (!multi)
          warnings.push(
            input.image
              ? "The comp has not changed since you rendered these frames; look at the earlier images or pass force: true to render again."
              : "The comp has not changed since you rendered these frames; the earlier reply's file paths still hold, or pass force: true to render again."
          );
        continue;
      }
      requested += chosen.length;
      const frames: JsonValue[] = [];
      entry.frames = frames;
      entries.push(entry);
      if (input.overrides !== undefined) {
        // One temporary copy renders all frames in one host call; the budget bounds the call.
        const preview = await previewFrames(comp.id, chosen, summary.hostSessionId, input);
        for (const frame of preview.frames) keepFrame(comp.id, frame, frames);
        done += preview.frames.length;
        warnings.push(...preview.warnings);
        entry.revision = preview.revision;
        continue;
      }
      const loop = await renderLoop(
        comp.id,
        chosen,
        summary.hostSessionId,
        input.maxSize,
        remaining,
        signal,
        (item) => keepFrame(comp.id, item, frames),
        wanted.length > 1 ? " of comp " + comp.id : ""
      );
      done += loop.done;
      warnings.push(...loop.warnings);
      if (loop.stopped !== undefined) stopped = loop.stopped;
      if (stopped === undefined) shown.add(seen);
      if (stopped !== undefined) break;
    }
    if (stopped === "cancelled") warnings.push("Cancelled between frames; " + done + " done.");
    if (stopped === "budget" && warnings.length === 0)
      warnings.push("The time budget ended before every frame was rendered.");
    const body: Record<string, JsonValue> = multi
      ? { comps: entries as JsonValue[] }
      : { ...(entries[0] ?? {}) };
    if (stopped !== undefined) body.incomplete = { done, requested };
    if (stopped === "cancelled") body.cancelled = true;
    if (warnings.length > 0) body.warnings = warnings;
    return {
      content: [
        { type: "text", text: JSON.stringify(body) },
        ...images.map((image) => ({ type: "image" as const, ...image }))
      ]
    };
  }
  // Evenly spaced frames from..to inclusive, rounded and deduplicated.
  function spreadFrames(fromFrame: number, toFrame: number, count: number): number[] {
    const frames = new Set<number>();
    for (let index = 0; index < count; index++)
      frames.add(Math.round(fromFrame + ((toFrame - fromFrame) * index) / (count - 1)));
    return [...frames].sort((a, b) => a - b);
  }
  // A contact sheet: one comp's range tiled into a single labelled PNG so
  // motion is judged with one image. Shares the per-frame loop with render.
  async function renderSheet(input: RenderRequest, signal: AbortSignal): Promise<CallToolResult> {
    const sheet = input.sheet!;
    const started = Date.now();
    const remaining = (): number => input.timeoutMs - (Date.now() - started);
    const summary = await read(
      "inspectComp",
      input.compId === undefined ? {} : { compId: input.compId }
    );
    const comp = (
      summary.result.data as {
        comp: { id: number; width: number; height: number; durationFrames: number };
      }
    ).comp;
    const lastFrame = comp.durationFrames - 1;
    if (sheet.fromFrame > lastFrame)
      throw new MotionAgentError(
        agentError(
          "INVALID_VALUE",
          "fromFrame " +
            sheet.fromFrame +
            " is past the end of the comp (last frame " +
            lastFrame +
            ")."
        )
      );
    const toFrame = Math.min(sheet.toFrame, lastFrame);
    const chosen = spreadFrames(sheet.fromFrame, toFrame, sheet.count);
    const revision = summary.result.revision ?? null;
    const seen = [
      "sheet",
      comp.id,
      revision,
      input.maxSize,
      input.image ? "image" : "file",
      sheet.fromFrame,
      toFrame,
      sheet.count
    ].join("|");
    if (shown.has(seen) && input.force !== true)
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              compId: comp.id,
              revision,
              source: "sheet",
              unchanged: true,
              sheet: { frames: chosen },
              warnings: [
                input.image
                  ? "The comp has not changed since you rendered this sheet; look at the earlier image or pass force: true to render again."
                  : "The comp has not changed since you rendered this sheet; the earlier reply's file path still holds, or pass force: true to render again."
              ]
            })
          }
        ]
      };
    // Each frame is requested at the tile size so a 16-frame sheet never holds
    // full-size images in memory.
    const layout = sheetLayout(chosen.length, comp.width, comp.height, input.maxSize);
    const tiles: { frame: number; image: PngImage }[] = [];
    const loop = await renderLoop(
      comp.id,
      chosen,
      summary.hostSessionId,
      Math.max(layout.tileWidth, layout.tileHeight),
      remaining,
      signal,
      (item) => tiles.push({ frame: item.frame, image: decodePng(item.png) }),
      ""
    );
    const warnings = loop.warnings;
    const done = tiles.length;
    const body: Record<string, JsonValue> = { compId: comp.id, revision, source: "sheet" };
    const images: { data: string; mimeType: string }[] = [];
    if (done > 0) {
      const sheetImage = contactSheet(tiles, input.maxSize);
      const png = encodePng(sheetImage.image);
      body.sheet = {
        frames: tiles.map((tile) => tile.frame),
        columns: sheetImage.columns,
        rows: sheetImage.rows,
        width: sheetImage.image.width,
        height: sheetImage.image.height
      };
      if (input.image)
        images.push({ data: Buffer.from(png).toString("base64"), mimeType: "image/png" });
      else body.file = writeRenderFile(renderFileDir(), comp.id, sheet.fromFrame, png);
      if (loop.stopped === undefined) shown.add(seen);
    }
    if (loop.stopped !== undefined) body.incomplete = { done, requested: chosen.length };
    if (loop.stopped === "cancelled") {
      body.cancelled = true;
      warnings.push("Cancelled between frames; " + done + " done.");
    }
    if (loop.stopped === "budget" && warnings.length === 0)
      warnings.push("The time budget ended before every frame was rendered.");
    if (warnings.length > 0) body.warnings = warnings;
    return {
      content: [
        { type: "text", text: JSON.stringify(body) },
        ...images.map((image) => ({ type: "image" as const, ...image }))
      ]
    };
  }
  async function motionGraphs(input: {
    compId?: number;
    layerId: number;
    names: string[];
    effect?: number;
    fromFrame?: number;
    toFrame?: number;
    image: boolean;
  }): Promise<CallToolResult> {
    const { names, effect, image, ...target } = input;
    const series: GraphSeries[] = [];
    const properties: JsonValue[] = [];
    let first: { reply: HostReply; layer: string; compId: number } | undefined;
    for (const name of names) {
      const reply = await read(
        "sampleProperty",
        {
          ...target,
          // The first reply fixes the comp when it was the active one.
          ...(first === undefined ? {} : { compId: first.compId }),
          property: effect === undefined ? graphPath(name)! : name,
          ...(effect === undefined ? {} : { effectIndex: effect })
        },
        first?.reply.hostSessionId
      );
      const data = reply.result.data as unknown as GraphSeries & {
        compId: number;
        layer: string;
        expression: boolean;
        truncated: boolean;
      };
      first ??= { reply, layer: data.layer, compId: data.compId };
      if (data.frames.length < 2)
        throw new MotionAgentError(
          agentError("TIMEOUT", "The expression is too slow to sample; graph a shorter range.")
        );
      series.push(data);
      const { moves, omitted } = curveMoves(data);
      properties.push({
        property: name,
        range: [data.frames[0]!, data.frames.at(-1)!],
        keyFrames: data.keyFrames.slice(0, 40),
        ...(data.expression ? { expression: true } : {}),
        ...(moves.length === 0 ? { still: true } : { moves: moves as unknown as JsonValue }),
        ...(omitted > 0 ? { movesOmitted: omitted } : {}),
        ...(data.truncated
          ? { warning: "Sampling stopped early: a slow expression. Graph a shorter range." }
          : {})
      });
    }
    const body: Record<string, JsonValue> = {
      compId: first!.compId,
      layerId: input.layerId,
      layer: first!.layer,
      revision: first!.reply.result.revision ?? null,
      frameRate: series[0]!.frameRate,
      properties
    };
    if (image) body.graph = "Top to bottom in the order above. " + GRAPH_COLORS + ".";
    return {
      content: [
        { type: "text", text: JSON.stringify(body) },
        ...(image
          ? [
              {
                type: "image" as const,
                data: Buffer.from(encodePng(motionGraph(series))).toString("base64"),
                mimeType: "image/png"
              }
            ]
          : [])
      ]
    };
  }
  async function analyzeMotion(
    compIds: number[] | undefined,
    save: boolean
  ): Promise<CallToolResult> {
    const reply = await read("motionKeys", compIds === undefined ? {} : { compIds });
    const { suggestedLines, notes, ...summary } = summarizeMotion(
      reply.result.data as unknown as MotionKeys
    );
    const body: Record<string, JsonValue> = {
      lines: suggestedLines,
      notes,
      ...(summary as unknown as Record<string, JsonValue>)
    };
    if (save) {
      if (suggestedLines.length === 0) body.saved = false;
      else {
        const file = saveStyleSkill(suggestedLines, options.skills);
        body.saved = file !== null;
        if (file !== null) body.file = file;
        else
          notes.push(
            "Not saved: the user already has their own skill file with this name. Ask them to rename it."
          );
      }
    }
    return text(body);
  }
  const budgetError = (error: unknown): boolean =>
    error instanceof MotionAgentError &&
    (error.detail.code === "TIMEOUT" ||
      (error.detail.code === "RENDER_FAILED" && /did not finish/.test(error.detail.message)));
  // Overrides: AE renders a temporary duplicate comp that carries them; the
  // original is untouched. The copy is removed once the PNG files are complete.
  async function previewFrames(
    compId: number,
    frames: number[],
    pin: string,
    input: RenderRequest
  ): Promise<{ frames: RenderedFrame[]; warnings: string[]; revision: JsonValue }> {
    const warnings: string[] = [];
    const budget = input.timeoutMs;
    const reply = await read(
      "renderPreview",
      { compId, frames, overrides: input.overrides! },
      pin,
      budget
    );
    const previewId = (reply.result.data as { previewCompId: number }).previewCompId;
    let rendered: RenderedFrame[] = [];
    let failure: unknown;
    try {
      rendered = (
        await collectRenders(reply.result.data, reply.result.requestId, input.maxSize, budget)
      ).frames;
    } catch (error) {
      failure = error;
    }
    try {
      await read("removePreview", { compId: previewId }, pin);
    } catch (error) {
      if (!(error instanceof MotionAgentError && error.detail.code === "COMP_NOT_FOUND"))
        warnings.push(
          "The temporary preview comp (AEMotionAgent preview) was not removed; delete it in the Project panel or render another preview."
        );
    }
    if (failure !== undefined) throw failure;
    const after = await read("inspectComp", { compId }, pin);
    return { frames: rendered, warnings, revision: after.result.revision ?? null };
  }
  // One frame through the host renderFrame + collectRenders path that render,
  // compare and the apply proof share; pinned to the inspected host session.
  async function renderOneFrame(
    compId: number,
    frame: number,
    pin: string | undefined,
    maxSize: number
  ): Promise<{ background: number[]; frame: RenderedFrame }> {
    const reply = await read("renderFrame", { compId, frames: [frame] }, pin);
    const collected = await collectRenders(reply.result.data, reply.result.requestId, maxSize);
    return { background: collected.background, frame: collected.frames[0]! };
  }
  async function compare(
    referencePath: string,
    compId: unknown,
    frame: number | undefined,
    maxSize: number,
    wantImage: boolean,
    force: boolean
  ): Promise<CallToolResult> {
    const referenceImage = readReference(referencePath, options.readFile);
    const summary = await read(
      "inspectComp",
      compId === undefined ? {} : { compId: compId as number }
    );
    const comp = (
      summary.result.data as {
        comp: { id: number; durationFrames: number; timeSeconds: number; frameDuration: number };
      }
    ).comp;
    const chosen =
      frame ?? Math.min(comp.durationFrames - 1, Math.round(comp.timeSeconds / comp.frameDuration));
    const { background, frame: rendered } = await renderOneFrame(
      comp.id,
      chosen,
      summary.hostSessionId,
      maxSize
    );
    const result = compareFrames(
      referenceImage,
      decodePng(rendered.png),
      background.map((value) => Math.round(value * 255)),
      rendered.sourceWidth / rendered.width
    );
    const warnings = result.aspectMismatch
      ? [
          "The reference is " +
            referenceImage.width +
            "x" +
            referenceImage.height +
            " but the comp is " +
            rendered.sourceWidth +
            "x" +
            rendered.sourceHeight +
            "; the reference was stretched to compare. Recreate in a comp with the reference's aspect ratio."
        ]
      : [];
    const { review, ...scores } = result;
    const seen = ["compare", referencePath, comp.id, summary.result.revision, chosen, maxSize].join(
      "|"
    );
    const image = wantImage && (force || !shown.has(seen));
    if (image) shown.add(seen);
    else if (wantImage)
      warnings.push(
        "The comp has not changed since your last comparison; no new image (see the earlier one, or pass force: true to get it again)."
      );
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            compId: comp.id,
            revision: summary.result.revision,
            frame: rendered.frame,
            reference: { width: referenceImage.width, height: referenceImage.height },
            comp: { width: rendered.sourceWidth, height: rendered.sourceHeight },
            ...scores,
            warnings
          })
        },
        ...(image
          ? [
              {
                type: "image" as const,
                data: Buffer.from(encodePng(review)).toString("base64"),
                mimeType: "image/png"
              }
            ]
          : [])
      ]
    };
  }
  async function scene(spec: unknown, dryRun: boolean, target: PlanHost): Promise<CallToolResult> {
    const report = (build: SceneBuild, extra: Record<string, unknown> = {}): CallToolResult => {
      const summary = sceneSummary(build) as { error?: AgentError };
      if (summary.error) summary.error = withHint(summary.error);
      return text({ ...extra, ...summary }, build.status !== "ok");
    };
    if (dryRun) {
      const { compiled, result } = await prepareScene(host, spec);
      return result.status === "ok"
        ? text({ dryRun: true, ...compiled })
        : report(result, { dryRun: true });
    }
    const build = await buildScene(target, spec, randomUUID());
    if (build.plansApplied > 0 && build.compId !== null)
      lastPlan = {
        intent: "Build scene: " + (spec as SceneSpec).comp.name,
        status: build.status,
        appliedAt: new Date().toISOString(),
        compId: build.compId,
        frames: sampleFrames(
          (spec as SceneSpec).animations
            .flatMap((animation) => animation.keys.map((key) => key.frame))
            .filter((frame) => frame < (spec as SceneSpec).comp.durationFrames)
        )
      };
    if (build.status === "ok" && build.compId !== null) {
      const state = await readBack(build.compId, undefined, undefined);
      if (state) seen.showComp(build.compId, state);
    }
    return report(build);
  }
  async function fonts(query: unknown, limit: unknown): Promise<CallToolResult> {
    const installed: InstalledFont[] = [];
    let offset = 0;
    for (;;) {
      const page = (await read("listFonts", { offset, limit: LIMITS.fontPage })).result
        .data as unknown as {
        fonts: InstalledFont[];
        nextOffset: number | null;
      };
      installed.push(...page.fonts);
      if (page.nextOffset === null || offset > PLAN_LIMITS.fonts) break;
      offset = page.nextOffset;
    }
    return text(
      searchFonts(installed, query as string | undefined, (limit as number | undefined) ?? 30)
    );
  }
  async function installedEffects(): Promise<Set<string>> {
    const data = (await read("listEffects", {})).result.data as { matchNames: string[] };
    return new Set(data.matchNames);
  }
  async function listEffects(
    query: string | undefined,
    category: string | undefined,
    limit: number
  ): Promise<CallToolResult> {
    const offered = offeredEffects(await installedEffects());
    const counts = new Map<string, number>();
    for (const effect of offered)
      counts.set(effect.category, (counts.get(effect.category) ?? 0) + 1);
    const wantedCategory = category?.toLowerCase(),
      wanted = query?.toLowerCase();
    const matched = offered.filter(
      (effect) =>
        (wantedCategory === undefined || effect.category.toLowerCase() === wantedCategory) &&
        (wanted === undefined ||
          (effect.displayName + " " + effect.matchName + " " + effect.category)
            .toLowerCase()
            .includes(wanted))
    );
    return text({
      total: offered.length,
      matched: matched.length,
      effects: matched
        .slice(0, limit)
        .map(({ matchName, displayName, category }) => ({ matchName, displayName, category })),
      categories: [...counts].map(([name, count]) => ({ name, count }))
    });
  }
  async function describeEffect(name: string): Promise<CallToolResult> {
    const found = findCatalogEffect(name);
    if (found === undefined)
      return refusal(
        agentError(
          "UNSUPPORTED",
          "No built-in catalog effect is named " + JSON.stringify(name) + ".",
          {
            hint: "Call ae_list_effects and pass its matchName; third-party plugins are not offered."
          }
        )
      );
    if ("ambiguous" in found)
      return refusal(
        agentError(
          "VALIDATION_FAILED",
          "Several effects have that display name: " + found.ambiguous.join(", ") + ".",
          { hint: "Pass one of the matchNames." }
        )
      );
    const effect = found.effect;
    if (effect.blocked !== undefined)
      return refusal(
        agentError("UNSUPPORTED", effect.displayName + " is not offered: " + effect.blocked, {
          hint: "Pick another effect from ae_list_effects."
        })
      );
    if (!(await installedEffects()).has(effect.matchName))
      return refusal(
        agentError("UNSUPPORTED", effect.displayName + " is not installed in this After Effects.", {
          hint: "Pick another effect from ae_list_effects."
        })
      );
    const params = (effect.params ?? []).map((param) =>
      param.units === "percent" && param.max !== undefined && param.max <= 1
        ? {
            ...param,
            units: "fraction",
            note:
              param.min !== undefined && param.min < 0
                ? param.min +
                  "–" +
                  param.max +
                  " (UI shows " +
                  Math.round(param.min * 100) +
                  "–" +
                  Math.round(param.max * 100) +
                  "%)"
                : "0–1 (UI shows 0–100%)"
          }
        : param
    );
    return text({
      matchName: effect.matchName,
      displayName: effect.displayName,
      category: effect.category,
      params,
      notes: [
        "Address parameters by matchName. Dropdown values are 1-based item indexes or item names; colors are #RRGGBB; layer parameters take a layer in the same comp.",
        "Parameters of type " +
          UNSETTABLE_PARAM_TYPES.join(" or ") +
          " cannot take plan values. Defaults were captured on a 200×200 solid in AE " +
          EFFECT_CATALOG.aeVersion +
          "."
      ]
    });
  }
  // Read-only follow-ups of an applied plan. They never change its result: what
  // cannot be read back is only treated as not inspected later.
  async function readBack(
    compId: number,
    revision: string | undefined,
    hostSessionId: string | undefined,
    only?: readonly number[]
  ): Promise<CompRead | null> {
    try {
      const summary = await read("inspectComp", { compId }, hostSessionId);
      if (revision !== undefined && summary.result.revision !== revision) return null;
      const data = summary.result.data as { layers: { id: number }[] };
      const order = data.layers.map((layer) => layer.id);
      const wanted = only === undefined ? order : order.filter((id) => only.includes(id));
      const { comp, layers } = await inspect(compId, wanted, summary);
      return {
        hostSessionId: summary.hostSessionId,
        revision: summary.result.revision!,
        comp,
        order,
        layers
      };
    } catch {
      return null;
    }
  }
  async function rememberApplied(
    result: ToolResult,
    plan: EditPlan,
    before: CompRead | undefined
  ): Promise<void> {
    const { target } = plan;
    if (result.error?.partialChanges === true) {
      if ("compId" in target) seen.forget(target.compId);
      return;
    }
    const { hostSessionId, revision } = result;
    if (result.status !== "ok" || hostSessionId === undefined) return;
    if ("compId" in target) {
      if (before === undefined || revision === undefined) return;
      const touched = [...result.createdLayerIds, ...result.changedLayerIds];
      // Read back every layer this entry knows plus the touched ones: a
      // plan's side effects on other layers must not stale what was shown.
      const known = seen.knownLayerIds(target.compId, before.hostSessionId, before.revision);
      seen.applied(
        target.compId,
        plan,
        before,
        touched,
        await readBack(target.compId, revision, hostSessionId, [...new Set([...known, ...touched])])
      );
      return;
    }
    const created = isRecord(result.data) ? result.data.createdCompRevisions : undefined;
    if (!isRecord(created)) return;
    for (const [id, createdRevision] of Object.entries(created)) {
      const state = await readBack(Number(id), createdRevision as string, hostSessionId);
      if (state) seen.showComp(Number(id), state);
    }
  }
  // A pending change proof: the frame rendered before the mutation, pinned to
  // the inspected host session.
  interface ProofRequest {
    compId: number;
    frame: number;
    pin: string;
    before: RenderedFrame;
  }
  // Stage 3: measure only the world boxes templateNeeds asked for, pinned to the
  // captured session and revision; a change in between is STALE_STATE.
  async function measureTemplateBoxes(
    compId: number,
    context: PlanContext,
    needs: readonly TemplateNeed[]
  ): Promise<TemplateMeasures> {
    const byFrame = new Map<number, number[]>();
    for (const need of needs) {
      const ids = byFrame.get(need.frame) ?? [];
      ids.push(need.layerId);
      byFrame.set(need.frame, ids);
    }
    const measures = new Map<number, Map<number, TemplateMeasure>>();
    for (const [frame, ids] of byFrame) {
      for (const chunk of chunks(ids)) {
        const reply = await read(
          "inspectLayers",
          { compId, layerIds: chunk, measureFrame: frame },
          context.hostSessionId
        );
        if (reply.result.revision !== context.revision)
          throw new MotionAgentError(
            agentError(
              "STALE_STATE",
              "The comp changed while template boxes were measured; inspect again and resubmit the plan."
            )
          );
        const layers = (reply.result.data as { layers: Record<string, JsonValue>[] }).layers;
        for (const layer of layers) {
          const world = layer.world;
          let measure: TemplateMeasure = null;
          if (world !== null && world !== undefined) {
            const box = isRecord(world) ? world.box : undefined;
            const anchor = isRecord(world) ? world.anchor : undefined;
            if (
              !Array.isArray(box) ||
              box.length !== 4 ||
              !box.every((value) => typeof value === "number") ||
              !Array.isArray(anchor) ||
              anchor.length !== 2 ||
              !anchor.every((value) => typeof value === "number")
            )
              throw new MotionAgentError(
                agentError("PROTOCOL_MISMATCH", "The host returned a malformed world measure.")
              );
            measure = {
              box: box as [number, number, number, number],
              anchor: anchor as [number, number]
            };
          }
          const id = layer.id as number;
          let frames = measures.get(id);
          if (frames === undefined) {
            frames = new Map();
            measures.set(id, frames);
          }
          frames.set(frame, measure);
        }
      }
    }
    return measures;
  }

  async function apply(
    plan: unknown,
    dryRun: unknown,
    proofFrame: number | undefined,
    planHost: PlanHost
  ): Promise<CallToolResult> {
    const issue = resolvedPlanProblem(plan);
    if (issue) return refusal(withPlanHint(issue, plan));
    const target = (plan as EditPlan).target;
    if (proofFrame !== undefined && !("compId" in target))
      throw new McpError(
        ErrorCode.InvalidParams,
        "proofFrame renders a before/after proof and needs a comp target, not a project target."
      );
    if (proofFrame !== undefined && dryRun === true)
      throw new McpError(
        ErrorCode.InvalidParams,
        "proofFrame cannot be combined with dryRun: true."
      );
    let before: CompRead | undefined;
    const context =
      "project" in target
        ? await captureProjectContext(planHost)
        : await capturePlanContext(planHost, target.compId, (read) => void (before = read));
    // An older revision is fine when nothing the plan depends on changed; the
    // plan then carries the fresh revision, which the host still fences.
    let current = plan as EditPlan;
    let notes: string[] = [];
    // Stage 3: expand template uses once, from the one captured context, then
    // run the ordinary path on the expanded plan. A plan without applyTemplate
    // never enters this branch and behaves byte for byte as before.
    let sources: number[] | undefined;
    const submitted = plan as EditPlan;
    if (
      "compId" in target &&
      "layers" in context &&
      current.operations.some((op) => op.op === "applyTemplate")
    ) {
      // One snapshot of the set for the whole call.
      const templates = freshTemplates();
      const needs = templateNeeds(current, context, templates);
      const measures = await measureTemplateBoxes(target.compId, context, needs);
      const expanded = expandTemplates(current, context, measures, templates);
      current = expanded.plan;
      sources = expanded.sources;
      notes = [...expanded.notes];
    }
    // Errors after expansion report the caller's own operation index and name
    // the template, through the expansion's sources mapping.
    const remapError = (error: AgentError): AgentError => {
      if (sources === undefined || error.operationIndex === undefined) return error;
      const callerIndex = sources[error.operationIndex];
      if (callerIndex === undefined) return error;
      const op = submitted.operations[callerIndex];
      const templateId = op !== undefined && op.op === "applyTemplate" ? op.template : undefined;
      return {
        ...error,
        operationIndex: callerIndex,
        message:
          error.message +
          (templateId === undefined
            ? ""
            : ' (from template "' + templateId + '" at operation ' + callerIndex + ")")
      };
    };
    if ("compId" in target && before !== undefined) {
      const verdict = seen.check(current, before);
      if (verdict.kind === "refuse") return refusal(verdict.error);
      if (verdict.kind === "current") {
        notes = [...notes, ...verdict.notes];
        current = { ...current, target: { ...target, expectRevision: before.revision } };
      }
    }
    // The proof renders the frame before the mutation; a failed before render
    // applies nothing. saveFrameToPng is read-only (D4), so the comp revision
    // and the plan's expectRevision still hold; the render is pinned to the
    // inspected host session and applyPlan fences the revision again.
    let proofRequest: ProofRequest | undefined;
    if (proofFrame !== undefined && "compId" in target && before !== undefined) {
      const durationFrames = (before.comp as { durationFrames?: unknown }).durationFrames;
      if (
        typeof durationFrames !== "number" ||
        !Number.isSafeInteger(durationFrames) ||
        durationFrames < 1
      )
        throw new MotionAgentError(
          agentError("PROTOCOL_MISMATCH", "The comp inspection missed its duration.")
        );
      if (proofFrame >= durationFrames)
        throw new MotionAgentError(
          agentError(
            "INVALID_VALUE",
            "proofFrame " +
              proofFrame +
              " is past the end of the comp (" +
              durationFrames +
              " frames)."
          )
        );
      proofRequest = {
        compId: target.compId,
        frame: proofFrame,
        pin: before.hostSessionId,
        before: (
          await renderOneFrame(target.compId, proofFrame, before.hostSessionId, PROOF_MAX_SIZE)
        ).frame
      };
    }
    let result: ToolResult;
    try {
      result = await applyPlan(planHost, current, context, {
        requestId: randomUUID(),
        ...(dryRun === undefined ? {} : { dryRun: dryRun as boolean })
      });
    } catch (error) {
      if (error instanceof MotionAgentError && sources !== undefined)
        throw new MotionAgentError(remapError(error.detail));
      throw error;
    }
    // The after render never changes the plan's outcome: a failure only warns,
    // and a plan that failed without changes skips it.
    let proofImage: { data: string; mimeType: string } | undefined;
    if (
      proofRequest !== undefined &&
      (result.status === "ok" || result.error?.partialChanges === true)
    ) {
      try {
        const after = (
          await renderOneFrame(
            proofRequest.compId,
            proofRequest.frame,
            proofRequest.pin,
            PROOF_MAX_SIZE
          )
        ).frame;
        const proof = changeProof(decodePng(proofRequest.before.png), decodePng(after.png));
        const scaleX = after.sourceWidth / after.width,
          scaleY = after.sourceHeight / after.height;
        const data = isRecord(result.data) ? result.data : {};
        data.proof = {
          frame: proofRequest.frame,
          changed: proof.changed,
          changedPercent: proof.changedPercent,
          bounds:
            proof.bounds === null
              ? null
              : [
                  Math.round(proof.bounds[0] * scaleX),
                  Math.round(proof.bounds[1] * scaleY),
                  Math.round(proof.bounds[2] * scaleX),
                  Math.round(proof.bounds[3] * scaleY)
                ]
        };
        result.data = data;
        if (!proof.changed)
          result.warnings = [
            ...result.warnings,
            "Check: the picture did not change at frame " +
              proofRequest.frame +
              "; the edit may be hidden, off its time range or have no visible effect."
          ];
        else if (proof.review !== null)
          proofImage = {
            data: Buffer.from(encodePng(proof.review)).toString("base64"),
            mimeType: "image/png"
          };
      } catch (error) {
        const message = error instanceof MotionAgentError ? error.detail.message : String(error);
        result.warnings = [
          ...result.warnings,
          "Check: the change proof is unavailable (" +
            message +
            "); the plan outcome above is unchanged."
        ];
      }
    }
    if (dryRun !== true && (result.status === "ok" || result.error?.partialChanges === true))
      lastPlan = {
        intent: current.intent,
        status: result.status,
        appliedAt: new Date().toISOString(),
        compId: "compId" in target ? target.compId : null,
        frames: planFrames(current)
      };
    if (dryRun !== true) await rememberApplied(result, current, before);
    if (result.status === "ok") result.warnings = [...result.warnings, ...notes];
    if (result.status === "ok" && dryRun !== true)
      result.warnings = [...result.warnings, "One Ctrl+Z in After Effects reverts this plan."];
    if (result.error) result.error = withPlanHint(remapError(result.error), plan);
    return proofImage === undefined
      ? text(result, result.status !== "ok")
      : {
          content: [
            { type: "text", text: JSON.stringify(result) },
            { type: "image" as const, ...proofImage }
          ],
          isError: result.status !== "ok"
        };
  }
  const aeTools = () =>
    expressionsEnabled()
      ? TOOLS.map((tool) =>
          tool.name === "ae_apply_plan"
            ? {
                ...tool,
                description: planDescription(true),
                inputSchema: {
                  ...tool.inputSchema,
                  properties: {
                    ...tool.inputSchema.properties,
                    plan: {
                      ...tool.inputSchema.properties.plan,
                      properties: {
                        ...tool.inputSchema.properties.plan.properties,
                        operations: {
                          type: "array",
                          items: {
                            type: "object",
                            properties: { op: { type: "string" } },
                            required: ["op"]
                          }
                        }
                      }
                    }
                  }
                }
              }
            : tool
        )
      : [...TOOLS];
  server.setRequestHandler(ListToolsRequestSchema, () => {
    const skills = enabledSkills(options.skills);
    const templates = freshTemplates();
    return {
      tools: [
        ...aeTools(),
        ...(skills.length > 0 ? [skillTool(skills)] : []),
        ...(templates.length > 0 ? [listTemplatesTool(templates)] : [])
      ]
    };
  });
  const guides = [
    {
      uri: GUIDE_URI,
      name: "using-motion-mcp",
      title: "How to use Motion MCP",
      description:
        "Start here: workflow, EditPlan format, units, common edits, failure handling, and which guide to open for the rest.",
      mimeType: "text/markdown",
      text: usageGuide
    },
    {
      uri: SELF_CHECK_URI,
      name: "self-check",
      title: "Self-check workflow",
      description:
        "After a visual change: read Check warnings, render, fix at most twice, then stop and report.",
      mimeType: "text/markdown",
      text: selfCheckGuide
    },
    {
      uri: SCENE_GUIDE_URI,
      name: "scene-building",
      title: "Scene building",
      description:
        "SceneSpec for ae_build_scene: styles, palette roles, layout, rigs, images, animation defaults.",
      mimeType: "text/markdown",
      text: sceneGuide
    },
    {
      uri: RECREATION_GUIDE_URI,
      name: "recreation-workflow",
      title: "Recreate a style frame",
      description:
        "Turn a reference image into an editable scene: read it, choose fallbacks, build, ae_compare_frames, correct at most twice.",
      mimeType: "text/markdown",
      text: recreationGuide
    },
    {
      uri: OWNER_TOOLS_GUIDE_URI,
      name: "owner-tools",
      title: "Rig tools",
      description:
        "When to use autocarousel.create, cascade.create, and proxrig.create instead of stagger or hand-keying.",
      mimeType: "text/markdown",
      text: ownerToolsGuide
    },
    {
      uri: EFFECTS_GUIDE_URI,
      name: "effects",
      title: "Effect recipes",
      description:
        "Adding and editing effects, adjustment layers and layer styles, and built-in effect recipes (glow, drop shadow, gradients, displacement map, Colorama, motion blur, light sweep, Linear Wipe) and when to use each.",
      mimeType: "text/markdown",
      text: effectsGuide
    },
    {
      uri: EXPRESSIONS_GUIDE_URI,
      name: "expressions",
      title: "Expressions and presets",
      description:
        "Rules for setExpression and applyPreset, and tested recipes: spring between keys with presets, gravity hops, squash and stretch, follow-through.",
      mimeType: "text/markdown",
      text: expressionsGuide
    },
    {
      uri: TEXT_GUIDE_URI,
      name: "text",
      title: "Text",
      description:
        "Text style, box text, typewriter and word reveal animators, per-character style, font swap that keeps the width.",
      mimeType: "text/markdown",
      text: textGuide
    },
    {
      uri: SHAPES_GUIDE_URI,
      name: "shapes-and-masks",
      title: "Shapes, masks and mattes",
      description:
        "Shape geometry and path morphs, strokes, dashes, Trim Paths, gradients, path modifiers, masks, track mattes, convert to shapes.",
      mimeType: "text/markdown",
      text: shapesGuide
    },
    {
      uri: TIMING_GUIDE_URI,
      name: "keys-and-timing",
      title: "Keys and timing",
      description:
        "Re-easing and shifting keys, motion paths, separate X/Y, markers and beats, time remap, stretch, sequence.",
      mimeType: "text/markdown",
      text: timingGuide
    },
    {
      uri: LAYERS_GUIDE_URI,
      name: "layers-and-comps",
      title: "Layers and comps",
      description:
        "Background, comp settings, switches and blend modes, parenting, anchor, measuring, precompose, align, distribute, colour swaps.",
      mimeType: "text/markdown",
      text: layersGuide
    },
    {
      uri: CAMERAS_GUIDE_URI,
      name: "cameras-and-3d",
      title: "Cameras, lights and 3D layers",
      description:
        "3D layers and card flips, cameras, lights, shadows, depth of field and material options.",
      mimeType: "text/markdown",
      text: camerasGuide
    },
    {
      uri: PROJECT_GUIDE_URI,
      name: "project-and-assets",
      title: "Project and assets",
      description:
        "Project folders and renaming, importing and replacing files, placing comps, copying animation, effects or layers between comps.",
      mimeType: "text/markdown",
      text: projectGuide
    },
    {
      uri: RECIPES_GUIDE_URI,
      name: "recipes",
      title: "Recipes for product videos",
      description:
        "Tested builds: glass, card shadow and gradient, a button that fits its label, clicks, camera push, button to next scene, moving cut, connector line, liquid neck, soft background, picture reveals.",
      mimeType: "text/markdown",
      text: recipesGuide
    },
    {
      uri: TEMPLATES_GUIDE_URI,
      name: "templates",
      title: "Motion basics and the user's templates",
      description:
        "How far and how fast things should move, using the user's saved templates (applyTemplate), and saving an animation as one.",
      mimeType: "text/markdown",
      text: templatesGuide
    }
  ];
  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: guides.map(({ text: _text, ...resource }) => resource)
  }));
  server.setRequestHandler(ReadResourceRequestSchema, (request) => {
    const found = guides.find((entry) => entry.uri === request.params.uri);
    if (!found)
      throw new McpError(ErrorCode.InvalidParams, "Unknown resource: " + request.params.uri);
    return { contents: [{ uri: found.uri, mimeType: "text/markdown", text: found.text }] };
  });
  server.setRequestHandler(ListPromptsRequestSchema, () => ({
    prompts: guides.map(({ name, title, description }) => ({ name, title, description }))
  }));
  server.setRequestHandler(GetPromptRequestSchema, (request) => {
    const found = guides.find((entry) => entry.name === request.params.name);
    if (!found)
      throw new McpError(ErrorCode.InvalidParams, "Unknown prompt: " + request.params.name);
    return {
      description: found.description,
      messages: [{ role: "user", content: { type: "text", text: found.text } }]
    };
  });
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const name = request.params.name;
    // ae_status never queues: while a call runs it reports that call from here
    // (touching the bridge could collide with the running call's next step).
    if (name === "ae_status" && gate.holder() !== undefined) return statusWhileBusy();
    // Reading a skill or listing templates never touches After Effects, so they
    // never wait for it.
    if (name === READ_SKILL_TOOL || name === LIST_TEMPLATES_TOOL) return handleTool(request, extra);
    // ae_export_video status/cancel never call the host either: they answer
    // from the exporter's state file while AE is busy or closed.
    if (name === EXPORT_VIDEO_TOOL && exportActionOf(request.params.arguments) !== "start")
      return handleTool(request, extra);
    // Takes the gate; null when acquired, otherwise the refusal to return.
    const acquire = async (): Promise<CallToolResult | null> => {
      if (await gate.acquire(name, extra.signal)) return null;
      if (extra.signal.aborted)
        return refusal(
          agentError("CANCELLED", "The call was cancelled while waiting for After Effects.", {
            hint: "Nothing changed. Inspect again before a new plan."
          })
        );
      return refusal(busyRefusal().detail);
    };
    const approve = options.approve;
    const args = request.params.arguments;
    // begin() runs where the tool call starts, before the dry run, so the
    // question belongs to the chat turn that was open then.
    const asking = approve !== undefined && wantsApproval(name, args);
    const ask = asking ? approve.begin() : null;
    if (ask !== null && asking) {
      // Dry run under the gate, through call() directly: it leaves no audit
      // entry, lastPlan or ShownState trace a real run would misread. A refused
      // dry run is returned as-is; an invalid plan is never asked about.
      const refused = await acquire();
      if (refused !== null) return refused;
      let dry: CallToolResult;
      try {
        dry = await call(name, dryRunArguments(args), extra.signal);
      } finally {
        gate.release();
      }
      if (dry.isError === true) return dry;
      // Ask without the gate, so ae_status and other sessions keep working for
      // as long as the owner thinks.
      let approved = false;
      try {
        approved = await ask(approvalRequest(name as ApprovalRequest["tool"], args), extra.signal);
      } catch {
        approved = false;
      }
      if (!approved) return declinedResult();
      // Approved: the real call below takes the gate again and runs unchanged;
      // its own STALE_STATE check covers edits made while the owner thought.
    }
    const refused = await acquire();
    if (refused !== null) return refused;
    try {
      return await handleTool(request, extra);
    } finally {
      gate.release();
    }
  });
  const handleTool = (
    request: { params: { name: string; arguments?: unknown } },
    extra: { signal: AbortSignal }
  ): Promise<CallToolResult> =>
    (async () => {
      const { name, arguments: raw } = request.params;
      const started = Date.now();
      // A failed log write must never hide a result whose changes already happened.
      const audit = (entry: Omit<AuditEntry, "tool" | "arguments" | "durationMs">) => {
        try {
          options.audit?.({
            tool: name,
            arguments: auditArguments(name, raw),
            durationMs: Date.now() - started,
            ...entry
          });
        } catch {
          process.stderr.write("Audit log write failed.\n");
        }
      };
      try {
        const result = await call(name, raw, extra.signal);
        const status = auditStatus(result);
        const body = JSON.parse((result.content[0] as { text: string }).text) as {
          error?: { code: string };
        };
        audit({
          status,
          resultChars: result.content.reduce(
            (sum, part) => sum + (part.type === "text" ? part.text.length : 0),
            0
          ),
          images: result.content.filter((part) => part.type === "image").length,
          ...(body.error ? { errorCode: body.error.code } : {}),
          // Plan results are the audit record; read results stay out of the log.
          ...(name === "ae_apply_plan" ? { result: body as JsonValue } : {})
        });
        return result;
      } catch (error) {
        audit({ status: "protocolError", errorCode: "INVALID_PARAMS" });
        throw error;
      }
    })();
  async function call(name: string, raw: unknown, signal: AbortSignal): Promise<CallToolResult> {
    try {
      if (name === "ae_status") {
        args(raw, []);
        return await status();
      }
      if (name === "ae_capabilities") {
        const input = args(raw, ["ops"]);
        if (input.ops === undefined) return text(capabilities(freshTemplates().length));
        const valid = operationNames(expressionsEnabled());
        if (
          !Array.isArray(input.ops) ||
          input.ops.length < 1 ||
          input.ops.length > 20 ||
          !input.ops.every((op) => typeof op === "string") ||
          new Set(input.ops).size !== input.ops.length
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "ops must be 1-20 unique operation names from: " + valid.join(", ") + "."
          );
        const unknown = (input.ops as string[]).filter((op) => !valid.includes(op));
        if (unknown.length > 0)
          throw new McpError(
            ErrorCode.InvalidParams,
            "Unknown operation(s): " + unknown.join(", ") + ". Valid: " + valid.join(", ") + "."
          );
        return text(capabilitiesOps(input.ops as string[]));
      }
      if (name === READ_SKILL_TOOL) {
        const input = args(raw, ["name"]);
        if (typeof input.name !== "string")
          throw new McpError(ErrorCode.InvalidParams, "Expected a skill name.");
        const skill = readSkill(input.name, options.skills);
        if (skill === null) {
          const names = enabledSkills(options.skills).map((entry) => entry.name);
          throw new McpError(
            ErrorCode.InvalidParams,
            names.length > 0
              ? "No such skill. Available: " + names.join(", ") + "."
              : "The user has no skills turned on."
          );
        }
        return text({ status: "ok", name: input.name, skill });
      }
      if (name === LIST_TEMPLATES_TOOL) {
        const input = args(raw, ["category", "id"]);
        const templates = freshTemplates();
        if (
          (input.category !== undefined && typeof input.category !== "string") ||
          (input.id !== undefined &&
            (typeof input.id !== "string" || input.id.length === 0 || input.id.length > 40))
        )
          throw new McpError(ErrorCode.InvalidParams, "Expected optional category and id strings.");
        let selected = templates;
        if (typeof input.id === "string") {
          const found = templates.find((template) => template.id === input.id);
          if (found === undefined)
            throw new McpError(
              ErrorCode.InvalidParams,
              'Unknown template id "' +
                input.id +
                '". Available: ' +
                (templates.length > 0
                  ? templates.map((template) => template.id).join(", ")
                  : "none") +
                "."
            );
          selected = [found];
        }
        if (typeof input.category === "string")
          selected = selected.filter((template) => template.category === input.category);
        return text({
          templates: selected.map((template) => templateListEntry(template, input.id !== undefined))
        });
      }
      if (name === SAVE_TEMPLATE_TOOL) {
        const input = args(raw, [
          "compId",
          "layers",
          "name",
          "category",
          "summary",
          "description",
          "frames"
        ]);
        const textArg = (value: unknown, max: number): boolean =>
          typeof value === "string" && value.length >= 1 && value.length <= max;
        if (
          (input.compId !== undefined && !isPositiveId(input.compId)) ||
          !Array.isArray(input.layers) ||
          input.layers.length < 1 ||
          input.layers.length > 50 ||
          !input.layers.every(isPositiveId) ||
          new Set(input.layers).size !== input.layers.length ||
          !textArg(input.name, 40) ||
          (input.category !== "entrance" &&
            input.category !== "exit" &&
            input.category !== "emphasis" &&
            input.category !== "loop") ||
          !textArg(input.summary, 60) ||
          !textArg(input.description, 300) ||
          (input.frames !== undefined &&
            (!Array.isArray(input.frames) ||
              input.frames.length !== 2 ||
              !input.frames.every((frame) => Number.isSafeInteger(frame) && frame >= 0)))
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "Pass layers (1-50 unique layer ids), name (1-40 chars), category (entrance|exit|emphasis|loop), summary (1-60) and description (1-300); compId and frames [first, last] optional."
          );
        return await saveTemplate(input);
      }
      if (name === "ae_undo_last") {
        args(raw, []);
        return undoLast();
      }
      if (name === "ae_inspect_comp" || name === "ae_explain_comp") {
        const input = args(raw, ["compId", "offset", "limit"]);
        const maximum = name === "ae_inspect_comp" ? LIMITS.inspectLayers : LIMITS.explainPage;
        if (
          (input.compId !== undefined && !isPositiveId(input.compId)) ||
          (input.offset !== undefined &&
            (!Number.isSafeInteger(input.offset) ||
              (input.offset as number) < 0 ||
              (input.offset as number) > LIMITS.inspectLayers)) ||
          (input.limit !== undefined &&
            (!isPositiveId(input.limit) || (input.limit as number) > maximum))
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "compId must be a positive integer; offset 0-1000; limit 1-" + maximum + "."
          );
        const offset = (input.offset as number | undefined) ?? 0;
        const limit = input.limit as number | undefined;
        return name === "ae_inspect_comp"
          ? await inspectComp(input.compId, offset, limit)
          : await explain(input.compId, offset, limit);
      }
      if (name === "ae_inspect_layers") {
        const input = args(raw, ["compId", "layerIds", "measureFrame", "fields"]);
        if (
          (input.compId !== undefined && !isPositiveId(input.compId)) ||
          (input.layerIds !== undefined &&
            (!Array.isArray(input.layerIds) ||
              input.layerIds.length === 0 ||
              input.layerIds.length > LIMITS.inspectLayers ||
              !input.layerIds.every(isPositiveId) ||
              new Set(input.layerIds).size !== input.layerIds.length)) ||
          (input.measureFrame !== undefined &&
            (!Number.isSafeInteger(input.measureFrame) || (input.measureFrame as number) < 0)) ||
          (input.fields !== undefined &&
            (!Array.isArray(input.fields) ||
              input.fields.length === 0 ||
              new Set(input.fields).size !== input.fields.length ||
              !input.fields.every((field) =>
                (LAYER_DETAIL_SECTIONS as readonly unknown[]).includes(field)
              )))
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "compId must be a positive integer; layerIds a nonempty list of unique layer ids; measureFrame a non-negative integer; fields a nonempty list of unique sections from " +
              LAYER_DETAIL_SECTIONS.join(", ") +
              "."
          );
        return await inspectLayers(
          input.compId,
          input.layerIds,
          input.measureFrame,
          input.fields as string[] | undefined
        );
      }
      if (name === "ae_list_comps") {
        const input = args(raw, ["query", "limit"]);
        if (
          (input.query !== undefined &&
            (typeof input.query !== "string" ||
              input.query.length === 0 ||
              input.query.length > 100)) ||
          (input.limit !== undefined &&
            (!isPositiveId(input.limit) || (input.limit as number) > LIMITS.compPage))
        )
          throw new McpError(ErrorCode.InvalidParams, "Invalid comp query or limit.");
        return await comps(input.query, input.limit);
      }
      if (name === "ae_list_items") {
        const input = args(raw, ["query", "type", "folderId", "offset", "limit"]);
        const validTypes = BATCH_CONTRACT.projectHousekeeping.itemTypes as readonly string[];
        if (
          (input.query !== undefined &&
            (typeof input.query !== "string" ||
              input.query.length === 0 ||
              input.query.length > 100)) ||
          (input.type !== undefined &&
            (typeof input.type !== "string" || !validTypes.includes(input.type))) ||
          (input.folderId !== undefined &&
            (typeof input.folderId !== "number" ||
              !Number.isSafeInteger(input.folderId) ||
              input.folderId < 0)) ||
          (input.offset !== undefined &&
            (typeof input.offset !== "number" ||
              !Number.isSafeInteger(input.offset) ||
              input.offset < 0)) ||
          (input.limit !== undefined &&
            (!isPositiveId(input.limit) || (input.limit as number) > LIMITS.itemPage))
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "Invalid list_items parameters (query 1-100 chars, type comp|footage|folder|solid, folderId >= 0, offset >= 0, limit 1-" +
              LIMITS.itemPage +
              ")."
          );
        return await listProjectItems(
          input.query,
          input.type,
          input.folderId,
          input.offset,
          input.limit
        );
      }
      if (name === "ae_render_frame") {
        const input = args(raw, [
          "compId",
          "compIds",
          "frames",
          "fromLastPlan",
          "maxSize",
          "timeoutMs",
          "overrides",
          "image",
          "sheet",
          "force"
        ]);
        const compIds = input.compIds as unknown[] | undefined;
        const frames = input.frames as unknown[] | undefined;
        const refuse = (message: string): never => {
          throw new McpError(ErrorCode.InvalidParams, message);
        };
        if (
          (input.compId !== undefined && !isPositiveId(input.compId)) ||
          (compIds !== undefined &&
            (!Array.isArray(compIds) ||
              compIds.length === 0 ||
              compIds.length > LIMITS.renderComps ||
              !compIds.every(isPositiveId) ||
              new Set(compIds).size !== compIds.length)) ||
          (frames !== undefined &&
            (!Array.isArray(frames) ||
              frames.length === 0 ||
              frames.length > LIMITS.renderFrames ||
              !frames.every((frame) => Number.isSafeInteger(frame) && (frame as number) >= 0) ||
              new Set(frames).size !== frames.length)) ||
          (input.fromLastPlan !== undefined && typeof input.fromLastPlan !== "boolean") ||
          (input.image !== undefined && typeof input.image !== "boolean") ||
          (input.force !== undefined && typeof input.force !== "boolean") ||
          (frames !== undefined && input.fromLastPlan === true) ||
          (input.maxSize !== undefined &&
            (!Number.isSafeInteger(input.maxSize) ||
              (input.maxSize as number) < 256 ||
              (input.maxSize as number) > 2048)) ||
          (input.timeoutMs !== undefined &&
            (!Number.isSafeInteger(input.timeoutMs) ||
              (input.timeoutMs as number) < 1000 ||
              (input.timeoutMs as number) > LIMITS.renderBudgetMaxMs))
        )
          refuse(
            "Pass up to " +
              LIMITS.renderFrames +
              " unique frames or fromLastPlan (not both), compIds up to " +
              LIMITS.renderComps +
              " (not with compId), maxSize 256-2048 and timeoutMs 1000-" +
              LIMITS.renderBudgetMaxMs +
              "."
          );
        if (compIds !== undefined && input.compId !== undefined)
          refuse("Pass compId or compIds, not both.");
        if (compIds !== undefined && (frames?.length ?? 1) * compIds.length > LIMITS.renderFrames)
          refuse("Frames x comps may not exceed " + LIMITS.renderFrames + " images per call.");
        if (compIds !== undefined && input.fromLastPlan === true)
          refuse("fromLastPlan renders one comp; use compId.");
        if (input.overrides !== undefined) {
          if (compIds !== undefined) refuse("overrides apply to one comp; use compId.");
          const problem = previewOverridesProblem(input.overrides);
          if (problem !== undefined) refuse(problem);
        }
        const sheet = input.sheet;
        if (sheet !== undefined) {
          const spec = isRecord(sheet)
            ? sheet
            : refuse("sheet takes fromFrame, toFrame and optional count only.");
          if (Object.keys(spec).some((key) => !["fromFrame", "toFrame", "count"].includes(key)))
            refuse("sheet takes fromFrame, toFrame and optional count only.");
          const fromFrame = spec.fromFrame,
            toFrame = spec.toFrame,
            count = spec.count ?? 9;
          if (
            !Number.isSafeInteger(fromFrame) ||
            (fromFrame as number) < 0 ||
            !Number.isSafeInteger(toFrame) ||
            (toFrame as number) <= (fromFrame as number) ||
            !Number.isSafeInteger(count) ||
            (count as number) < 2 ||
            (count as number) > LIMITS.sheetFrames
          )
            refuse(
              "sheet needs integers 0 <= fromFrame < toFrame and count 2-" +
                LIMITS.sheetFrames +
                " (default 9)."
            );
          if (
            frames !== undefined ||
            input.fromLastPlan === true ||
            compIds !== undefined ||
            input.overrides !== undefined
          )
            refuse("sheet cannot be combined with frames, fromLastPlan, compIds or overrides.");
          return await renderSheet(
            {
              ...(input.compId === undefined ? {} : { compId: input.compId as number }),
              fromLastPlan: false,
              image: input.image !== false,
              maxSize: (input.maxSize as number | undefined) ?? 1024,
              timeoutMs: (input.timeoutMs as number | undefined) ?? LIMITS.renderBudgetMs,
              force: input.force === true,
              sheet: {
                fromFrame: fromFrame as number,
                toFrame: toFrame as number,
                count: count as number
              }
            },
            signal
          );
        }
        return await render(
          {
            ...(input.compId === undefined ? {} : { compId: input.compId as number }),
            ...(compIds === undefined ? {} : { compIds: compIds as number[] }),
            ...(frames === undefined ? {} : { frames: frames as number[] }),
            fromLastPlan: input.fromLastPlan === true,
            image: input.image !== false,
            maxSize: (input.maxSize as number | undefined) ?? 768,
            timeoutMs: (input.timeoutMs as number | undefined) ?? LIMITS.renderBudgetMs,
            force: input.force === true,
            ...(input.overrides === undefined
              ? {}
              : { overrides: input.overrides as PreviewOverride[] })
          },
          signal
        );
      }
      if (name === "ae_compare_frames") {
        const input = args(raw, ["reference", "compId", "frame", "maxSize", "image", "force"]);
        if (
          typeof input.reference !== "string" ||
          (input.compId !== undefined && !isPositiveId(input.compId)) ||
          (input.frame !== undefined &&
            (!Number.isSafeInteger(input.frame) || (input.frame as number) < 0)) ||
          (input.maxSize !== undefined &&
            (!Number.isSafeInteger(input.maxSize) ||
              (input.maxSize as number) < 256 ||
              (input.maxSize as number) > 1024)) ||
          (input.image !== undefined && typeof input.image !== "boolean") ||
          (input.force !== undefined && typeof input.force !== "boolean")
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "Expected a reference path, optional compId, frame and maxSize 256-1024."
          );
        return await compare(
          input.reference,
          input.compId,
          input.frame as number | undefined,
          (input.maxSize as number | undefined) ?? 512,
          input.image !== false,
          input.force === true
        );
      }
      if (name === "ae_motion_graph") {
        const input = args(raw, [
          "compId",
          "layerId",
          "properties",
          "effect",
          "fromFrame",
          "toFrame",
          "image"
        ]);
        const frame = (value: unknown): boolean =>
          value === undefined || (Number.isSafeInteger(value) && (value as number) >= 0);
        if (
          (input.compId !== undefined && !isPositiveId(input.compId)) ||
          !isPositiveId(input.layerId) ||
          !Array.isArray(input.properties) ||
          input.properties.length === 0 ||
          input.properties.length > LIMITS.graphProperties ||
          new Set(input.properties).size !== input.properties.length ||
          !input.properties.every(
            (entry) => typeof entry === "string" && /^[^\u0000]{1,120}$/.test(entry)
          ) ||
          (input.effect !== undefined && !isPositiveId(input.effect)) ||
          !frame(input.fromFrame) ||
          !frame(input.toFrame) ||
          (input.fromFrame !== undefined &&
            input.toFrame !== undefined &&
            (input.toFrame as number) <= (input.fromFrame as number)) ||
          (input.image !== undefined && typeof input.image !== "boolean")
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "Pass layerId and 1-" +
              LIMITS.graphProperties +
              " property names; optional compId, effect (index), fromFrame < toFrame and image."
          );
        const effect = input.effect as number | undefined;
        const names = input.properties as string[];
        const unknown = effect === undefined && names.find((entry) => !graphPath(entry));
        if (unknown)
          throw new McpError(
            ErrorCode.InvalidParams,
            JSON.stringify(unknown) +
              " is not a transform property (" +
              GRAPH_PROPERTIES.join(", ") +
              "); for an effect parameter pass effect."
          );
        return await motionGraphs({
          ...(input.compId === undefined ? {} : { compId: input.compId as number }),
          layerId: input.layerId as number,
          names,
          ...(effect === undefined ? {} : { effect }),
          ...(input.fromFrame === undefined ? {} : { fromFrame: input.fromFrame as number }),
          ...(input.toFrame === undefined ? {} : { toFrame: input.toFrame as number }),
          image: input.image !== false
        });
      }
      if (name === "ae_analyze_motion") {
        const input = args(raw, ["compIds", "save"]);
        const compIds = input.compIds;
        if (
          (compIds !== undefined &&
            (!Array.isArray(compIds) ||
              compIds.length === 0 ||
              compIds.length > LIMITS.motionComps ||
              !compIds.every(isPositiveId) ||
              new Set(compIds).size !== compIds.length)) ||
          (input.save !== undefined && typeof input.save !== "boolean")
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "compIds takes 1-" + LIMITS.motionComps + " unique comp ids; save is a boolean."
          );
        return await analyzeMotion(compIds as number[] | undefined, input.save === true);
      }
      if (name === "ae_build_scene") {
        const input = args(raw, ["scene", "dryRun"]);
        if (
          !("scene" in input) ||
          (input.dryRun !== undefined && typeof input.dryRun !== "boolean")
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "Expected scene and optional boolean dryRun."
          );
        return await scene(input.scene, input.dryRun === true, cancellable(host, signal));
      }
      if (name === "ae_list_fonts") {
        const input = args(raw, ["query", "limit"]);
        if (
          (input.query !== undefined &&
            (typeof input.query !== "string" ||
              input.query.length === 0 ||
              input.query.length > 100)) ||
          (input.limit !== undefined &&
            (!Number.isSafeInteger(input.limit) ||
              (input.limit as number) < 1 ||
              (input.limit as number) > 200))
        )
          throw new McpError(ErrorCode.InvalidParams, "Invalid font query or limit.");
        return await fonts(input.query, input.limit);
      }
      if (name === "ae_list_effects") {
        const input = args(raw, ["query", "category", "limit"]);
        const textArg = (value: unknown) =>
          value === undefined ||
          (typeof value === "string" && value.length >= 1 && value.length <= 100);
        if (
          !textArg(input.query) ||
          !textArg(input.category) ||
          (input.limit !== undefined &&
            (!Number.isSafeInteger(input.limit) ||
              (input.limit as number) < 1 ||
              (input.limit as number) > LIST_EFFECTS_SCHEMA.properties.limit.maximum))
        )
          throw new McpError(ErrorCode.InvalidParams, "Invalid effect query, category or limit.");
        return await listEffects(
          input.query as string | undefined,
          input.category as string | undefined,
          (input.limit as number | undefined) ?? 100
        );
      }
      if (name === "ae_describe_effect") {
        const input = args(raw, ["effect"]);
        if (
          typeof input.effect !== "string" ||
          input.effect.length < 1 ||
          input.effect.length > DESCRIBE_EFFECT_SCHEMA.properties.effect.maxLength
        )
          throw new McpError(ErrorCode.InvalidParams, "Expected an effect matchName or name.");
        return await describeEffect(input.effect);
      }
      if (name === "ae_apply_plan") {
        const input = args(raw, ["plan", "dryRun", "proofFrame"]);
        if (!("plan" in input) || (input.dryRun !== undefined && typeof input.dryRun !== "boolean"))
          throw new McpError(ErrorCode.InvalidParams, "Expected plan and optional boolean dryRun.");
        if (
          input.proofFrame !== undefined &&
          (!Number.isSafeInteger(input.proofFrame) || (input.proofFrame as number) < 0)
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "proofFrame must be a non-negative integer frame number."
          );
        return await apply(
          input.plan,
          input.dryRun,
          input.proofFrame as number | undefined,
          cancellable(host, signal)
        );
      }
      if (name === CHECK_PROJECT_TOOL) {
        const input = args(raw, ["limit", "timeoutMs"]);
        const within = (value: unknown, min: number, max: number): boolean =>
          value === undefined ||
          (Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max);
        if (
          !within(input.limit, 1, LIMITS.checkProjectListMax) ||
          !within(input.timeoutMs, 1000, LIMITS.renderBudgetMaxMs)
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "limit must be 1-" +
              LIMITS.checkProjectListMax +
              " and timeoutMs 1000-" +
              LIMITS.renderBudgetMaxMs +
              "."
          );
        return await checkProject(
          input.limit as number | undefined,
          input.timeoutMs as number | undefined,
          signal
        );
      }
      if (name === CHECKPOINT_TOOL) {
        const input = args(raw, ["action", "label", "lastSaved"]);
        const action = input.action === undefined ? "save" : input.action;
        if (action !== "save" && action !== "list")
          throw new McpError(ErrorCode.InvalidParams, "action must be save or list.");
        if (
          (input.label !== undefined &&
            (typeof input.label !== "string" ||
              input.label.length < 1 ||
              input.label.length > CHECKPOINT_LABEL_MAX)) ||
          (input.lastSaved !== undefined && typeof input.lastSaved !== "boolean") ||
          (action === "list" && (input.label !== undefined || input.lastSaved !== undefined))
        )
          throw new McpError(
            ErrorCode.InvalidParams,
            "save takes label (1-" +
              CHECKPOINT_LABEL_MAX +
              " characters) and lastSaved; list takes nothing."
          );
        return await checkpoint(
          action,
          input.label as string | undefined,
          input.lastSaved === true
        );
      }
      if (name === EXPORT_VIDEO_TOOL) {
        const input = args(raw, [
          "action",
          "compId",
          "quality",
          "fromFrame",
          "toFrame",
          "path",
          "waitSeconds"
        ]);
        const action = input.action === undefined ? "start" : input.action;
        if (action !== "start" && action !== "status" && action !== "cancel")
          throw new McpError(ErrorCode.InvalidParams, "action must be start, status or cancel.");
        // Fields that do not belong to the action are InvalidParams.
        const startOnly =
          input.compId !== undefined ||
          input.quality !== undefined ||
          input.fromFrame !== undefined ||
          input.toFrame !== undefined ||
          input.path !== undefined;
        const frame = (value: unknown): boolean =>
          value === undefined || (Number.isSafeInteger(value) && (value as number) >= 0);
        if (action === "start") {
          if (
            (input.compId !== undefined && !isPositiveId(input.compId)) ||
            (input.quality !== undefined &&
              !EXPORT_QUALITIES.includes(input.quality as ExportQuality)) ||
            !frame(input.fromFrame) ||
            !frame(input.toFrame) ||
            (input.path !== undefined &&
              (typeof input.path !== "string" ||
                input.path.length < 1 ||
                input.path.length > 500)) ||
            input.waitSeconds !== undefined
          )
            throw new McpError(
              ErrorCode.InvalidParams,
              "start takes compId, quality (small|standard|high), fromFrame, toFrame and path (a .mp4 file or a folder); waitSeconds belongs to status."
            );
          return await exportStart(input);
        }
        if (action === "status") {
          if (
            startOnly ||
            (input.waitSeconds !== undefined &&
              (!Number.isSafeInteger(input.waitSeconds) ||
                (input.waitSeconds as number) < 1 ||
                (input.waitSeconds as number) > 50))
          )
            throw new McpError(ErrorCode.InvalidParams, "status takes waitSeconds (1-50) only.");
          return await exportStatus(input.waitSeconds as number | undefined, signal);
        }
        if (startOnly || input.waitSeconds !== undefined)
          throw new McpError(ErrorCode.InvalidParams, "cancel takes no fields.");
        return await exporterAnswer(() => getExporter().cancel());
      }
      throw new McpError(ErrorCode.InvalidParams, "Unknown tool: " + name);
    } catch (error) {
      if (error instanceof McpError) throw error;
      if (error instanceof MotionAgentError)
        return refusal(await explainDialog(error.detail, options.scanDialogs ?? scanAeDialogs));
      return refusal(
        agentError("HOST_EXCEPTION", "Unexpected server failure; inspect AE before retrying.")
      );
    }
  }
  return server;
}
function isPositiveId(value: unknown): boolean {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}
