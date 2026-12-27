import type { AgentError } from "./index";
import effectNames from "./effect-names.json";
import { EXPRESSION_CONTRACT, expressionTextProblem } from "./expression";
import {
  OWNER_ACTIONS,
  findOwnerAction,
  ownerActionParamsProblem,
  type OwnerAction,
  type OwnerActionParamValue
} from "./owner-actions";

export const TEXT_JUSTIFICATIONS = ["left", "center", "right"] as const;
export type TextJustification = (typeof TEXT_JUSTIFICATIONS)[number];
// Stage 17 item 7 (D29): the shape path modifiers the plan and host support.
export const SHAPE_MODIFIER_TYPES = [
  "repeater",
  "offsetPaths",
  "mergePaths",
  "roundCorners",
  "wigglePaths",
  "zigZag",
  "puckerBloat",
  "twist"
] as const;
export type ShapeModifierType = (typeof SHAPE_MODIFIER_TYPES)[number];
// Shape geometry and shape-parameter coordinate bound: native paths store a
// vertex plus its relative handle within +/-32000, so 16000 keeps both in range.
const SHAPE_COORDINATE = 16000;
// Angles (rotation, phases) accept many turns; product bound only.
const SHAPE_ANGLE = 360000;
// A static value, or named-ease keys when the param is keyable.
export type ShapeModifierParamValue = number | number[] | string;
export interface ShapeModifierParamSpec {
  // Native property matchNames: an optional group level, then the property.
  prop: string[];
  kind: "number" | "integer" | "pair" | "enum";
  min?: number;
  max?: number;
  // Keys are accepted through the plan's named-ease vocabulary.
  keyable?: boolean;
  // Native numbers of an enum param, named by plans and batches.
  values?: Record<string, number>;
  // AE's own value on a freshly added filter; the native harness asserts it.
  default: ShapeModifierParamValue;
}
export interface ShapeModifierSpec {
  matchName: string;
  params: Record<string, ShapeModifierParamSpec>;
}
// Typed table that stays plain data for the ES3 host.
function shapeModifierTypes(
  types: Record<ShapeModifierType, ShapeModifierSpec>
): Record<ShapeModifierType, ShapeModifierSpec> {
  return types;
}
export const TEXT_DOCUMENT_PATH = ["ADBE Text Properties", "ADBE Text Document"] as const;
// Stage 17 item 12 (D34): the import extension whitelist, one list per class.
export const IMPORT_FILE_EXTENSIONS = {
  video: ["mp4", "mov", "m4v", "avi", "webm", "mxf"],
  audio: ["wav", "mp3", "aac", "m4a", "aif", "aiff"],
  image: ["png", "jpg", "jpeg", "tif", "tiff", "exr", "psd", "tga", "bmp", "gif"],
  vector: ["ai", "eps", "pdf", "svg"]
} as const;

// One alternation branch per whitelisted extension with every letter in a
// character class, so the pattern matches any case without a regex flag.
function caseInsensitiveExtension(ext: string): string {
  return ext
    .split("")
    .map((ch) => (ch >= "a" && ch <= "z" ? "[" + ch.toUpperCase() + ch + "]" : ch))
    .join("");
}
function importFilePathPattern(): string {
  const all = (Object.values(IMPORT_FILE_EXTENSIONS) as readonly (readonly string[])[])
    .flat()
    .sort((a, b) => b.length - a.length);
  return (
    '^(?:[A-Za-z]:\\\\(?:[^<>:"/\\\\|?*%\\u0000-\\u001f]+\\\\)*[^<>:"/\\\\|?*%\\u0000-\\u001f]+|\\/(?:[^\\/\\\\%\\u0000-\\u001f]+\\/)*[^\\/\\\\%\\u0000-\\u001f]+)\\.(?:' +
    all.map(caseInsensitiveExtension).join("|") +
    ")$"
  );
}

// The seven dash slots as [setExpression field, native matchName], in native
// order, derived from the pairs so the two tables cannot drift. Pair n
// activates dash n and gap n; the offset only when a set names it.
const STROKE_DASH_PAIRS = [
  ["ADBE Vector Stroke Dash 1", "ADBE Vector Stroke Gap 1"],
  ["ADBE Vector Stroke Dash 2", "ADBE Vector Stroke Gap 2"],
  ["ADBE Vector Stroke Dash 3", "ADBE Vector Stroke Gap 3"]
] as const;
const STROKE_DASH_GROUP = "ADBE Vector Stroke Dashes";
const STROKE_DASH_OFFSET = "ADBE Vector Stroke Offset";
const STROKE_DASH_SLOTS: readonly (readonly [string, string])[] = [
  ["dash1", STROKE_DASH_PAIRS[0][0]],
  ["gap1", STROKE_DASH_PAIRS[0][1]],
  ["dash2", STROKE_DASH_PAIRS[1][0]],
  ["gap2", STROKE_DASH_PAIRS[1][1]],
  ["dash3", STROKE_DASH_PAIRS[2][0]],
  ["gap3", STROKE_DASH_PAIRS[2][1]],
  ["dashOffset", STROKE_DASH_OFFSET]
];
// A shape group's transform values, under its Transform child (AE 2026 probe:
// all seven take expressions).
const SHAPE_GROUP_TRANSFORM = {
  group: "ADBE Vector Transform Group",
  fields: {
    anchorPoint: "ADBE Vector Anchor",
    position: "ADBE Vector Position",
    scale: "ADBE Vector Scale",
    skew: "ADBE Vector Skew",
    skewAxis: "ADBE Vector Skew Axis",
    rotation: "ADBE Vector Rotation",
    opacity: "ADBE Vector Group Opacity"
  }
} as const;

export const BATCH_CONTRACT = {
  textDocumentPath: TEXT_DOCUMENT_PATH,
  limits: {
    operations: 300,
    createdLayers: 100,
    keys: 60,
    textLength: 10000,
    sourceInventory: 10000,
    pathVertices: 256,
    polygonPoints: 128,
    // Inspected shape contents per layer (pre-order items) and nesting depth.
    // Larger layers inspect as incomplete; their vector paint edits refuse.
    vectorItems: 256,
    vectorDepth: 16,
    // Bounded recursion for comp-placement cycle checks (D18).
    compNestDepth: 16,
    compNestComps: 256,
    // Stage 9b effects: per layer after an add, per batch, per inspected layer.
    effectsPerLayer: 16,
    effectOperations: 64,
    inspectEffects: 32,
    // Path points one layer returns when asked for (ae_inspect_layers fields
    // paths); every key of a keyed path counts its own points.
    pathPoints: 512,
    effectParams: 128,
    // Stage 17 item 2 masks: max added per batch, max inspected per layer.
    masksAdded: 32,
    inspectMasks: 32,
    // Stage 17 item 7 (D29): max shape modifiers added per batch.
    shapeModifiersAdded: 32,
    // Stage 17 item 5 (D28) text animators: max added per batch, max inspected per layer.
    textAnimatorsAdded: 8,
    inspectTextAnimators: 16,
    // Stage 17 item 14 project housekeeping: max folders per plan, max items per moveItems.
    createdFolders: 50,
    moveItems: 200,
    // Stage 17 item 6 (D32): multi-contour path bounds.
    pathContoursMin: 2,
    pathContoursMax: 32,
    pathTotalVertices: 1024
  },
  // Stage 17 item 14: project housekeeping (folders, move, rename items).
  projectHousekeeping: {
    nameMax: 255,
    itemTypes: ["comp", "footage", "folder", "solid"]
  },
  // Stage 17 item 2: masks on any AV layer (probed AE 26.5, mask-facts.md).
  masks: {
    parade: "ADBE Mask Parade",
    atom: "ADBE Mask Atom",
    shape: "ADBE Mask Shape",
    feather: "ADBE Mask Feather",
    opacity: "ADBE Mask Opacity",
    expansion: "ADBE Mask Offset",
    // Native MaskMode enum numbers; the host reads these from contract.batch.
    modes: {
      none: 6812,
      add: 6813,
      subtract: 6814,
      intersect: 6815,
      lighten: 6816,
      darken: 6817,
      difference: 6818
    },
    ellipseKappa: 0.5523,
    featherMax: 1000,
    expansionBound: 16000,
    opacityMax: 100,
    nameMax: 64,
    minVertices: 3,
    maxVertices: 1000,
    keyProperties: ["path", "feather", "opacity", "expansion"]
  },
  // Stage 17 item 5 (D28): text animators on text layers. The parade hangs off
  // "ADBE Text Properties" (not the layer root). Native facts probed on AE 26.5.4
  // (see runtime.md D28): the animator properties group ALWAYS enumerates
  // 103 children (every possible animator property exists, hidden;
  // addProperty activates one, so never count children to detect an added
  // property — check the property itself, and re-fetch references after any
  // addProperty, which invalidates earlier ones). A new animator has 0
  // selectors. A range selector carries BOTH a Percent and an Index
  // Start/End/Offset family; which family is hidden depends on
  // "ADBE Text Range Units" (1 = Percentage, 2 = Index) — the hidden family
  // refuses setValue/setValueAtTime ("property or a parent property is
  // hidden"), so write units first, then the matching family. The plan's
  // start/end/offset are percentages, so the host pins Units = percentage (1)
  // before writing them. "Based On" is "ADBE Text Range Type2" (1-4), NOT
  // the units property.
  // An Expression selector is another kind of selector in the same group
  // (names and the 1-4 Based On values proven in AE 26.5.4, 2026-12-25). The
  // host looks each name up and refuses when AE does not have it.
  textAnimators: {
    textGroup: "ADBE Text Properties",
    parade: "ADBE Text Animators",
    atom: "ADBE Text Animator",
    selectors: "ADBE Text Selectors",
    selector: "ADBE Text Selector",
    expressionSelector: "ADBE Text Expressible Selector",
    // The Expression selector's Amount, the property its expression sits on.
    // Its Based On is the type property below, directly on the selector.
    expressionAmount: "ADBE Text Expressible Amount",
    propsGroup: "ADBE Text Animator Properties",
    // AE 26.5.4: the properties group always enumerates this many children.
    propsChildren: 103,
    props: {
      opacity: "ADBE Text Opacity",
      position: "ADBE Text Position 3D",
      scale: "ADBE Text Scale 3D",
      rotation: "ADBE Text Rotation",
      blur: "ADBE Text Blur",
      fillColor: "ADBE Text Fill Color",
      tracking: "ADBE Text Tracking Amount"
    },
    advanced: "ADBE Text Range Advanced",
    units: "ADBE Text Range Units",
    type: "ADBE Text Range Type2",
    shape: "ADBE Text Range Shape",
    // Selector Start/End/Offset are the percent family; the index family is
    // hidden while Units = percentage and refuses writes.
    start: "ADBE Text Percent Start",
    end: "ADBE Text Percent End",
    offset: "ADBE Text Percent Offset",
    indexStart: "ADBE Text Index Start",
    indexEnd: "ADBE Text Index End",
    indexOffset: "ADBE Text Index Offset",
    // Native enum numbers (probed AE 26.5.4): Units 1-2 (1 percentage, 2
    // index; the plan always uses percentage), Based On (Type2) 1-4, Shape 1-6.
    // Units, Based On, Shape and Randomize Order cannot vary over time.
    unitsByName: { percentage: 1, index: 2 },
    basedOnByName: { characters: 1, charactersExcludingSpaces: 2, words: 3, lines: 4 },
    shapesByName: { square: 1, rampUp: 2, rampDown: 3, triangle: 4, round: 5, smooth: 6 },
    // Value bounds: selector percentages, animator property bounds.
    percentBound: 10000,
    opacityMax: 100,
    positionBound: 16000,
    scaleMax: 10000,
    rotationBound: 360000,
    blurMax: 10000,
    trackingBound: 10000,
    nameMax: 64
  },
  // Stage 9b: the only effect matchNames the host ever adds, generated with the
  // catalog captured in real AE (effect-names.json, §6.12). Third-party plugins
  // and blocked entries are absent.
  effects: {
    parade: "ADBE Effect Parade",
    skippedGroups: ["ADBE Effect Built In Params", "ADBE Effect Mask Parade"],
    matchNames: effectNames as string[],
    valueBound: 1000000000
  },
  // Cameras and lights are not offered through layerTypes' AV creation ops;
  // these two create them (AE 26.5: addCamera/addLight need name and centre).
  layerTypes: {
    createText: "text",
    createShape: "shape",
    createNull: "null",
    createSolid: "footage",
    createImage: "footage",
    createAdjustment: "footage",
    placeComp: "precomp",
    placeItem: "footage",
    createCamera: "camera",
    createLight: "light"
  },
  // Plan light type name -> native LightType enum key (AE 26.5 numbers:
  // PARALLEL 4412, SPOT 4413, POINT 4414, AMBIENT 4415, ENVIRONMENT 4416;
  // environment lights are not offered).
  lightTypes: {
    parallel: "PARALLEL",
    spot: "SPOT",
    point: "POINT",
    ambient: "AMBIENT"
  },
  // Stage 9b-4: plan blend mode name -> native BlendingMode enum key (AE's own
  // spelling, including SILHOUETE_ALPHA). The host refuses a key AE lacks.
  blendModes: {
    normal: "NORMAL",
    dissolve: "DISSOLVE",
    dancingDissolve: "DANCING_DISSOLVE",
    darken: "DARKEN",
    multiply: "MULTIPLY",
    colorBurn: "COLOR_BURN",
    classicColorBurn: "CLASSIC_COLOR_BURN",
    linearBurn: "LINEAR_BURN",
    darkerColor: "DARKER_COLOR",
    add: "ADD",
    lighten: "LIGHTEN",
    screen: "SCREEN",
    colorDodge: "COLOR_DODGE",
    classicColorDodge: "CLASSIC_COLOR_DODGE",
    linearDodge: "LINEAR_DODGE",
    lighterColor: "LIGHTER_COLOR",
    overlay: "OVERLAY",
    softLight: "SOFT_LIGHT",
    hardLight: "HARD_LIGHT",
    linearLight: "LINEAR_LIGHT",
    vividLight: "VIVID_LIGHT",
    pinLight: "PIN_LIGHT",
    hardMix: "HARD_MIX",
    difference: "DIFFERENCE",
    classicDifference: "CLASSIC_DIFFERENCE",
    exclusion: "EXCLUSION",
    subtract: "SUBTRACT",
    divide: "DIVIDE",
    hue: "HUE",
    saturation: "SATURATION",
    color: "COLOR",
    luminosity: "LUMINOSITY",
    stencilAlpha: "STENCIL_ALPHA",
    stencilLuma: "STENCIL_LUMA",
    silhouetteAlpha: "SILHOUETE_ALPHA",
    silhouetteLuma: "SILHOUETTE_LUMA",
    alphaAdd: "ALPHA_ADD",
    luminescentPremul: "LUMINESCENT_PREMUL"
  },
  // Plan track matte type -> native TrackMatteType enum key (AE 23+ setTrackMatte).
  matteTypes: {
    alpha: "ALPHA",
    alphaInverted: "ALPHA_INVERTED",
    luma: "LUMA",
    lumaInverted: "LUMA_INVERTED"
  },
  // Stage 17 item 9: plan layer quality name -> native LayerQuality enum key.
  layerQualities: {
    best: "BEST",
    draft: "DRAFT",
    wireframe: "WIREFRAME"
  },
  // Layer switch patch fields; avOnly fields require an AVLayer (camera/light refuse UNSUPPORTED).
  layerSwitches: {
    fields: [
      "motionBlur",
      "shy",
      "locked",
      "solo",
      "collapseTransformation",
      "adjustmentLayer",
      "quality",
      "label",
      "threeD"
    ],
    avOnly: [
      "motionBlur",
      "collapseTransformation",
      "adjustmentLayer",
      "quality",
      "solo",
      "threeD"
    ],
    labelMax: 16
  },
  // Stage 17 item 3 (D24): setCompSettings patches the plan's target comp.
  // Product bounds mirror createComp (AE 26.5 itself accepts 4-30000 px,
  // PAR 0.01-100, 1-999 fps and up to 10800 s).
  compSettings: {
    fields: [
      "size",
      "pixelAspect",
      "frameRate",
      "durationFrames",
      "background",
      "workArea",
      "motionBlur",
      "shutterAngle",
      "shutterPhase"
    ],
    sizeMin: 4,
    sizeMax: 30000,
    pixelAspectMin: 0.01,
    pixelAspectMax: 100,
    frameRateMin: 1,
    frameRateMax: 999,
    // Native readback tolerances (AE reads fractional frame rates back rounded
    // and snaps the pixel aspect ratio to a rational, so an exact compare
    // reports false clamping; same tolerances as createBatchComp).
    frameRateTolerance: 0.001,
    pixelAspectTolerance: 0.0001,
    // At most 10800 seconds of frames at the comp's frame rate after the patch.
    durationSeconds: 10800,
    shutterAngleMin: 0,
    shutterAngleMax: 720,
    shutterPhaseMin: -360,
    shutterPhaseMax: 360
  },
  // createImage: an absolute local path the user gave (Windows drive or macOS
  // POSIX, no UNC/device paths, no "..", PNG/JPEG only); the host also checks
  // existence and size.
  imageFile: {
    pattern:
      '^(?:[A-Za-z]:\\\\(?:[^<>:"/\\\\|?*%\\u0000-\\u001f]+\\\\)*[^<>:"/\\\\|?*%\\u0000-\\u001f]+|\\/(?:[^\\/\\\\%\\u0000-\\u001f]+\\/)*[^\\/\\\\%\\u0000-\\u001f]+)\\.(?:png|jpe?g)$',
    maxLength: 260,
    maxBytes: 50 * 1024 * 1024
  },
  // Stage 17 item 12 (D34): general footage/comp import and footage replacement.
  // Same absolute local path rules as createImage (Windows drive or macOS POSIX,
  // no UNC, device paths, or "."/".." segments); extension whitelist covers video,
  // audio, still/sequence images and vectors. The extension alternation is
  // written with character classes so the JSON schema pattern itself accepts any
  // case (.MP4, .MOV): schema patterns carry no case-insensitive flag.
  importFile: {
    pattern: importFilePathPattern(),
    maxLength: 260,
    maxBytes: 4 * 1024 * 1024 * 1024,
    extensions: IMPORT_FILE_EXTENSIONS,
    layeredExtensions: ["psd", "ai"],
    asValues: ["footage", "comp", "compCroppedLayers"],
    frameRateMin: 1,
    frameRateMax: 120,
    maxImportsPerPlan: 50
  },
  // AI-written expressions (D15): off unless the owner enables them in the
  // server settings; the host enforces the text guards and engine regardless.
  expressions: EXPRESSION_CONTRACT,
  // Field report 2: a scripted rename does not rewrite layer("old name") in
  // expressions, so the host preflight scans expression texts once per batch
  // before any rename/renameItem and refuses (UNSUPPORTED) unless the op says
  // expressions: "keep". scanBudgetMs bounds the walk (own comp first, then
  // other comps); an ended budget warns instead of refusing for the unscanned
  // part. maxPlaces bounds the places named in the refusal/warning.
  renameGuard: {
    scanBudgetMs: 12000,
    maxPlaces: 5
  },
  // applyPreset (D16): .ffx files from allowed roots only. "generated:<hash>"
  // names a preset the server wrote into LOCALAPPDATA/ae-motion-agent/presets
  // (Windows) or ~/Library/Application Support/ae-motion-agent/presets (macOS).
  presets: {
    maxPath: 260,
    maxKeep: 8,
    extension: ".ffx",
    generated: "generated:",
    generatedPattern: "^generated:[0-9a-f]{26}$",
    generatedFolder: "ae-motion-agent/presets",
    // The generated file is a patched copy of AE's "CD Back" preset (a whole
    // stack); only its Colorama may stay.
    generatedKeep: "APC Colorama",
    // Support Files/<this> of the running AE, and Documents/Adobe/After Effects <year>/<this>.
    installFolder: "Presets",
    userFolder: "User Presets",
    // Output Cycle template (Colorama) inside the install's Presets folder.
    coloramaTemplate: "Synthetics/CD Back.ffx",
    coloramaEffect: "APC Colorama",
    coloramaStops: { min: 2, max: 64 }
  },
  // threeDDimensions: the value length on 3D layers, cameras and lights; core
  // and host match every value to the layer, so Z is never reset silently.
  properties: [
    {
      path: ["ADBE Transform Group", "ADBE Anchor Point"],
      dimensions: 2,
      threeDDimensions: 3,
      temporalDimensions: 1,
      min: -100000,
      max: 100000,
      spatial: true
    },
    {
      path: ["ADBE Transform Group", "ADBE Position"],
      dimensions: 2,
      threeDDimensions: 3,
      temporalDimensions: 1,
      min: -100000,
      max: 100000,
      spatial: true
    },
    // AE 26.5 requires three temporal-ease entries for Scale even on 2D layers.
    {
      path: ["ADBE Transform Group", "ADBE Scale"],
      dimensions: 2,
      threeDDimensions: 3,
      temporalDimensions: 3,
      min: -10000,
      max: 10000,
      spatial: false
    },
    {
      path: ["ADBE Transform Group", "ADBE Rotate Z"],
      dimensions: 1,
      temporalDimensions: 1,
      min: -360000,
      max: 360000,
      spatial: false
    },
    {
      path: ["ADBE Transform Group", "ADBE Opacity"],
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false
    }
  ],
  // Stage 17 item 4 (D27): Position's separated X/Y children. They are valid
  // batch paths only while the layer's Position is separated
  // (setSeparateDimensions); the host refuses them otherwise. Each is an
  // ordinary one-number property, not a motion path, so speeds may be negative
  // and spatial key fields are refused on them.
  separatedProperties: [
    {
      path: ["ADBE Transform Group", "ADBE Position_0"],
      dimensions: 1,
      temporalDimensions: 1,
      min: -100000,
      max: 100000,
      spatial: false
    },
    {
      path: ["ADBE Transform Group", "ADBE Position_1"],
      dimensions: 1,
      temporalDimensions: 1,
      min: -100000,
      max: 100000,
      spatial: false
    },
    {
      path: ["ADBE Transform Group", "ADBE Position_2"],
      dimensions: 1,
      temporalDimensions: 1,
      min: -100000,
      max: 100000,
      spatial: false
    }
  ],
  // Exist only on 3D layers, cameras and lights; AE hides them on 2D layers and
  // refuses writes. AE stores orientation wrapped to 0-360 degrees.
  threeDProperties: [
    {
      path: ["ADBE Transform Group", "ADBE Rotate X"],
      dimensions: 1,
      temporalDimensions: 1,
      min: -360000,
      max: 360000,
      spatial: false
    },
    {
      path: ["ADBE Transform Group", "ADBE Rotate Y"],
      dimensions: 1,
      temporalDimensions: 1,
      min: -360000,
      max: 360000,
      spatial: false
    },
    {
      path: ["ADBE Transform Group", "ADBE Orientation"],
      dimensions: 3,
      temporalDimensions: 1,
      min: -360,
      max: 360,
      spatial: false
    }
  ],
  // Camera lens, light and 3D material options (probed in AE 26.5).
  // on: which layer kind shows the option. flags: integer (whole numbers
  // only), hold (keys work but only HOLD interpolation is valid), static (no
  // keys, no expression; AE accepts nonsense values, so min/max bound them),
  // color (plan value "#RRGGBB", batch value [r, g, b] 0-1, native reads
  // 4 numbers), lights (the light types that show it; absent = every type),
  // needsFalloff (visible only while Falloff is not 1). default: the value
  // core assumes when inspection omits a material option. "ADBE Casts
  // Shadows" exists in two groups: always compare BOTH path parts.
  optionProperties: [
    // Camera, "ADBE Camera Options Group".
    {
      path: ["ADBE Camera Options Group", "ADBE Camera Zoom"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 1,
      max: 1000000,
      spatial: false
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Camera Depth of Field"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 1,
      spatial: false,
      integer: true,
      hold: true
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Camera Focus Distance"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 1000000,
      spatial: false
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Camera Aperture"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 1000000,
      spatial: false
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Camera Blur Level"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 10000,
      spatial: false
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Iris Shape"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 1,
      max: 10,
      spatial: false,
      integer: true,
      hold: true
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Iris Rotation"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: -360000,
      max: 360000,
      spatial: false
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Iris Roundness"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Iris Aspect Ratio"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0.01,
      max: 100,
      spatial: false
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Iris Diffraction Fringe"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 500,
      spatial: false
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Iris Highlight Gain"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false
    },
    {
      path: ["ADBE Camera Options Group", "ADBE Iris Highlight Threshold"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 1,
      spatial: false
    },
    {
      // AE's own spelling: "Hightlight".
      path: ["ADBE Camera Options Group", "ADBE Iris Hightlight Saturation"],
      on: "camera",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false
    },
    // Light, "ADBE Light Options Group".
    {
      path: ["ADBE Light Options Group", "ADBE Light Intensity"],
      on: "light",
      dimensions: 1,
      temporalDimensions: 1,
      min: -100000,
      max: 100000,
      spatial: false
    },
    {
      path: ["ADBE Light Options Group", "ADBE Light Color"],
      on: "light",
      dimensions: 3,
      temporalDimensions: 1,
      min: 0,
      max: 1,
      spatial: false,
      color: true
    },
    {
      path: ["ADBE Light Options Group", "ADBE Light Cone Angle"],
      on: "light",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 180,
      spatial: false,
      lights: ["spot"]
    },
    {
      path: ["ADBE Light Options Group", "ADBE Light Cone Feather 2"],
      on: "light",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false,
      lights: ["spot"]
    },
    {
      // 1 none, 2 smooth, 3 inverse square clamped; not ambient.
      path: ["ADBE Light Options Group", "ADBE Light Falloff Type"],
      on: "light",
      dimensions: 1,
      temporalDimensions: 1,
      min: 1,
      max: 3,
      spatial: false,
      integer: true,
      hold: true,
      lights: ["parallel", "spot", "point"]
    },
    {
      path: ["ADBE Light Options Group", "ADBE Light Falloff Start"],
      on: "light",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 1000000,
      spatial: false,
      lights: ["parallel", "spot", "point"],
      needsFalloff: true
    },
    {
      path: ["ADBE Light Options Group", "ADBE Light Falloff Distance"],
      on: "light",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 1000000,
      spatial: false,
      lights: ["parallel", "spot", "point"],
      needsFalloff: true
    },
    {
      path: ["ADBE Light Options Group", "ADBE Casts Shadows"],
      on: "light",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 1,
      spatial: false,
      integer: true,
      static: true,
      lights: ["parallel", "spot", "point"]
    },
    {
      path: ["ADBE Light Options Group", "ADBE Light Shadow Darkness"],
      on: "light",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 10000,
      spatial: false,
      lights: ["parallel", "spot", "point"]
    },
    {
      path: ["ADBE Light Options Group", "ADBE Light Shadow Diffusion"],
      on: "light",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 1000000,
      spatial: false,
      lights: ["spot", "point"]
    },
    // Material, "ADBE Material Options Group" (3D AV layers; hidden on 2D,
    // and a value survives switching 3D off and on).
    {
      path: ["ADBE Material Options Group", "ADBE Casts Shadows"],
      on: "material",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 2,
      spatial: false,
      integer: true,
      static: true,
      default: 0
    },
    {
      path: ["ADBE Material Options Group", "ADBE Accepts Shadows"],
      on: "material",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 2,
      spatial: false,
      integer: true,
      static: true,
      default: 1
    },
    {
      path: ["ADBE Material Options Group", "ADBE Accepts Lights"],
      on: "material",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 1,
      spatial: false,
      integer: true,
      static: true,
      default: 1
    },
    {
      path: ["ADBE Material Options Group", "ADBE Light Transmission"],
      on: "material",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false,
      default: 0
    },
    {
      path: ["ADBE Material Options Group", "ADBE Ambient Coefficient"],
      on: "material",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false,
      default: 100
    },
    {
      path: ["ADBE Material Options Group", "ADBE Diffuse Coefficient"],
      on: "material",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false,
      default: 50
    },
    {
      path: ["ADBE Material Options Group", "ADBE Specular Coefficient"],
      on: "material",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false,
      default: 50
    },
    {
      path: ["ADBE Material Options Group", "ADBE Shininess Coefficient"],
      on: "material",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false,
      default: 5
    },
    {
      path: ["ADBE Material Options Group", "ADBE Metal Coefficient"],
      on: "material",
      dimensions: 1,
      temporalDimensions: 1,
      min: 0,
      max: 100,
      spatial: false,
      default: 100
    }
  ],
  // Transform properties AE hides (and refuses to write) by light type, and on
  // one-node cameras. An ambient light has no usable transform.
  hiddenTransforms: {
    oneNode: ["ADBE Anchor Point"],
    parallel: ["ADBE Rotate X", "ADBE Rotate Y", "ADBE Rotate Z", "ADBE Orientation"],
    point: [
      "ADBE Anchor Point",
      "ADBE Rotate X",
      "ADBE Rotate Y",
      "ADBE Rotate Z",
      "ADBE Orientation"
    ],
    ambient: [
      "ADBE Anchor Point",
      "ADBE Position",
      "ADBE Position_0",
      "ADBE Position_1",
      "ADBE Position_2",
      "ADBE Rotate X",
      "ADBE Rotate Y",
      "ADBE Rotate Z",
      "ADBE Orientation"
    ]
  },
  // Options a renderer other than the default hides, by layer kind or light
  // type (AE 26.5). Inspection does not carry the renderer: host check only.
  rendererHidden: {
    "ADBE Calder": {
      camera: [
        "ADBE Camera Blur Level",
        "ADBE Iris Shape",
        "ADBE Iris Rotation",
        "ADBE Iris Roundness",
        "ADBE Iris Aspect Ratio",
        "ADBE Iris Diffraction Fringe",
        "ADBE Iris Highlight Gain",
        "ADBE Iris Highlight Threshold",
        "ADBE Iris Hightlight Saturation"
      ],
      parallel: [
        "ADBE Light Falloff Type",
        "ADBE Light Falloff Start",
        "ADBE Light Falloff Distance"
      ],
      point: ["ADBE Casts Shadows", "ADBE Light Shadow Darkness", "ADBE Light Shadow Diffusion"],
      material: ["ADBE Light Transmission"]
    },
    "ADBE Ernst": {
      camera: [
        "ADBE Camera Depth of Field",
        "ADBE Camera Focus Distance",
        "ADBE Camera Aperture",
        "ADBE Camera Blur Level",
        "ADBE Iris Shape",
        "ADBE Iris Rotation",
        "ADBE Iris Roundness",
        "ADBE Iris Aspect Ratio",
        "ADBE Iris Diffraction Fringe",
        "ADBE Iris Highlight Gain",
        "ADBE Iris Highlight Threshold",
        "ADBE Iris Hightlight Saturation"
      ],
      parallel: [
        "ADBE Light Falloff Type",
        "ADBE Light Falloff Start",
        "ADBE Light Falloff Distance"
      ],
      material: ["ADBE Light Transmission"]
    }
  },
  // A new camera's aperture as a fraction of the comp width (AE's own default).
  cameraAperture: 0.0131819460067,
  // Edits allowed on existing cameras and lights (besides markers and the
  // non-AV switches). Scale and Opacity exist there only as hidden properties.
  cameraLight: {
    operations: [
      "rename",
      "setLayerEnabled",
      "setTiming",
      "setOrder",
      "setParent",
      "duplicate",
      "delete",
      "offsetKeys",
      "scaleKeyTiming",
      "setSeparateDimensions"
    ],
    propertyOperations: [
      "setProperty",
      "setKeyframes",
      "removeKeyframes",
      "setKeyEase",
      "setExpression"
    ],
    hiddenProperties: ["ADBE Scale", "ADBE Opacity"]
  },
  // Per-key spatial interpolation modes for setKeyframes keys (D27).
  spatialModes: ["linear", "bezier", "auto", "continuous"],
  // setAutoOrient modes mapped to AE's AutoOrientType enum keys (D27; AE 26.5
  // numbers: NO_AUTO_ORIENT 4212, ALONG_PATH 4213).
  // towardCamera needs a 3D layer: on a 2D one AE opens a modal warning.
  autoOrient: {
    off: "NO_AUTO_ORIENT",
    alongPath: "ALONG_PATH",
    towardCamera: "CAMERA_OR_POINT_OF_INTEREST"
  },
  // MatchNames verified by Stage 0 source harnesses and the guarded AE 26.5
  // geometry probe (including the native spelling of Outer Roundess).
  shapes: {
    group: "ADBE Vector Group",
    contents: "ADBE Vectors Group",
    root: "ADBE Root Vectors Group",
    rect: "ADBE Vector Shape - Rect",
    ellipse: "ADBE Vector Shape - Ellipse",
    rectSize: "ADBE Vector Rect Size",
    rectPosition: "ADBE Vector Rect Position",
    rectRoundness: "ADBE Vector Rect Roundness",
    ellipseSize: "ADBE Vector Ellipse Size",
    ellipsePosition: "ADBE Vector Ellipse Position",
    trimPaths: "ADBE Vector Filter - Trim",
    trimPathsStart: "ADBE Vector Trim Start",
    trimPathsEnd: "ADBE Vector Trim End",
    trimPathsOffset: "ADBE Vector Trim Offset",
    fill: "ADBE Vector Graphic - Fill",
    fillColor: "ADBE Vector Fill Color",
    pathGroup: "ADBE Vector Shape - Group",
    pathValue: "ADBE Vector Shape",
    polygon: "ADBE Vector Shape - Star",
    polygonType: "ADBE Vector Star Type",
    polygonPoints: "ADBE Vector Star Points",
    polygonRadius: "ADBE Vector Star Outer Radius",
    polygonPosition: "ADBE Vector Star Position",
    polygonRotation: "ADBE Vector Star Rotation",
    polygonRoundness: "ADBE Vector Star Outer Roundess",
    // Stage 17 item 6 (D32): star inner radius/roundness (AE misspells "Roundess")
    // and fill rule (1 = non-zero, 2 = even-odd).
    starInnerRadius: "ADBE Vector Star Inner Radius",
    starInnerRoundness: "ADBE Vector Star Inner Roundess",
    fillRule: "ADBE Vector Fill Rule",
    // Paint matchNames verified by guarded AE 26.5 scratch probes. Gradients are
    // recognized only to refuse them; they are never added.
    fillOpacity: "ADBE Vector Fill Opacity",
    stroke: "ADBE Vector Graphic - Stroke",
    strokeColor: "ADBE Vector Stroke Color",
    strokeOpacity: "ADBE Vector Stroke Opacity",
    strokeWidth: "ADBE Vector Stroke Width",
    // Stage 17 stroke details. Caps/joins are native enum properties; the dashes
    // group holds Dash n/Gap n pairs in native order plus an optional Offset.
    strokeLineCap: "ADBE Vector Stroke Line Cap",
    strokeLineJoin: "ADBE Vector Stroke Line Join",
    strokeMiterLimit: "ADBE Vector Stroke Miter Limit",
    gradientFill: "ADBE Vector Graphic - G-Fill",
    gradientStroke: "ADBE Vector Graphic - G-Stroke",
    // Stage 17 item 8 (D33): gradient fill/stroke child matchNames (asserted in Gradients-SelfTest).
    gradientType: "ADBE Vector Grad Type",
    gradientStart: "ADBE Vector Grad Start Pt",
    gradientEnd: "ADBE Vector Grad End Pt",
    gradientHighlightLength: "ADBE Vector Grad HiLite Length",
    gradientHighlightAngle: "ADBE Vector Grad HiLite Angle",
    gradientColors: "ADBE Vector Grad Colors"
  },
  // Shape values setShapeExpression drives, by item matchName; shape modifiers
  // add their non-enum params. AE 2026 probe: enums (caps, joins, types) take no
  // expression, star-only and radial-only values only while AE shows them.
  // An entry is a matchName string or a matchName path (group transforms and
  // stroke dashes live under a child group).
  shapeExpressions: {
    "ADBE Vector Shape - Rect": {
      size: "ADBE Vector Rect Size",
      position: "ADBE Vector Rect Position",
      roundness: "ADBE Vector Rect Roundness"
    },
    "ADBE Vector Shape - Ellipse": {
      size: "ADBE Vector Ellipse Size",
      position: "ADBE Vector Ellipse Position"
    },
    "ADBE Vector Shape - Star": {
      points: "ADBE Vector Star Points",
      position: "ADBE Vector Star Position",
      rotation: "ADBE Vector Star Rotation",
      outerRadius: "ADBE Vector Star Outer Radius",
      innerRadius: "ADBE Vector Star Inner Radius",
      outerRoundness: "ADBE Vector Star Outer Roundess",
      innerRoundness: "ADBE Vector Star Inner Roundess"
    },
    "ADBE Vector Shape - Group": { path: "ADBE Vector Shape" },
    "ADBE Vector Group": Object.fromEntries(
      Object.entries(SHAPE_GROUP_TRANSFORM.fields).map(([name, prop]) => [
        name,
        [SHAPE_GROUP_TRANSFORM.group, prop]
      ])
    ),
    "ADBE Vector Filter - Trim": {
      start: "ADBE Vector Trim Start",
      end: "ADBE Vector Trim End",
      offset: "ADBE Vector Trim Offset"
    },
    "ADBE Vector Graphic - Fill": {
      color: "ADBE Vector Fill Color",
      opacity: "ADBE Vector Fill Opacity"
    },
    "ADBE Vector Graphic - Stroke": {
      color: "ADBE Vector Stroke Color",
      opacity: "ADBE Vector Stroke Opacity",
      width: "ADBE Vector Stroke Width",
      // Dash slots take expressions only while active (AE 2026); an inactive
      // slot refuses with a hint to add the dashes with setStroke first.
      ...Object.fromEntries(
        STROKE_DASH_SLOTS.map(([name, prop]) => [name, [STROKE_DASH_GROUP, prop]])
      )
    },
    "ADBE Vector Graphic - G-Fill": {
      start: "ADBE Vector Grad Start Pt",
      end: "ADBE Vector Grad End Pt",
      highlightLength: "ADBE Vector Grad HiLite Length",
      highlightAngle: "ADBE Vector Grad HiLite Angle",
      opacity: "ADBE Vector Fill Opacity"
    },
    "ADBE Vector Graphic - G-Stroke": {
      start: "ADBE Vector Grad Start Pt",
      end: "ADBE Vector Grad End Pt",
      highlightLength: "ADBE Vector Grad HiLite Length",
      highlightAngle: "ADBE Vector Grad HiLite Angle",
      opacity: "ADBE Vector Stroke Opacity",
      width: "ADBE Vector Stroke Width"
    }
  },
  // Stage 17 item 8 (D33): native gradient type enum numbers (1 = linear, 2 = radial).
  gradientTypes: { linear: 1, radial: 2 },
  gradient: {
    highlightLengthMin: -100,
    highlightLengthMax: 100,
    highlightAngleBound: 360000,
    fillFields: ["type", "start", "end", "highlightLength", "highlightAngle", "opacity"] as const,
    strokeFields: [
      "type",
      "start",
      "end",
      "highlightLength",
      "highlightAngle",
      "opacity",
      "width",
      "lineCap",
      "lineJoin",
      "miterLimit"
    ] as const,
    strokeOnlyFields: ["width", "lineCap", "lineJoin", "miterLimit"] as const,
    keyableFields: [
      "start",
      "end",
      "highlightLength",
      "highlightAngle",
      "opacity",
      "width"
    ] as const,
    pairFields: ["start", "end"] as const
  },
  // Dashes are a replaceable set: the group is emptied, then pairs are added in
  // order (Dash 1, Gap 1, Dash 2, ...) and Offset last when requested.
  strokeDashes: {
    group: STROKE_DASH_GROUP,
    pairs: STROKE_DASH_PAIRS,
    offsetProperty: STROKE_DASH_OFFSET,
    offsetBound: 16000,
    // The seven slots as [setExpression field, native matchName] in native
    // order; a slot takes an expression only while active (canSetExpression).
    slots: STROKE_DASH_SLOTS
  },
  // A shape group's transform values under their child group (setExpression
  // fields and native matchNames; all seven take expressions, AE 2026).
  shapeGroupTransform: SHAPE_GROUP_TRANSFORM,
  // Native enum values: AE accepts only these; the plan and batch name them.
  strokeLineCaps: { butt: 1, round: 2, projecting: 3 },
  strokeLineJoins: { miter: 1, round: 2, bevel: 3 },
  strokeMiterLimit: 100,
  // Stage 17 item 6 (D32): native polystar type and fill rule enum numbers.
  starTypes: { star: 1, polygon: 2 },
  fillRules: { nonZero: 1, evenOdd: 2 },
  shapeGeometry: {
    roundnessPercentMax: 100,
    fields: {
      rect: ["size", "position", "roundness"],
      ellipse: ["size", "position"],
      polygon: ["points", "position", "rotation", "outerRadius", "outerRoundness"],
      star: [
        "points",
        "position",
        "rotation",
        "outerRadius",
        "innerRadius",
        "outerRoundness",
        "innerRoundness"
      ],
      path: ["path"]
    },
    allFields: [
      "size",
      "position",
      "roundness",
      "points",
      "rotation",
      "outerRadius",
      "innerRadius",
      "outerRoundness",
      "innerRoundness",
      "path"
    ]
  },
  // Native paths have bounded storage; vertex + relative handle stays within
  // +/-32000. AE 26.5 silently overflows coordinates such as +/-100000.
  geometryCoordinate: SHAPE_COORDINATE,
  // Angle bound for shape rotation/phase/angle parameters (D29).
  shapeAngle: SHAPE_ANGLE,
  // AE 26.5 enforces a 0 minimum and no maximum; bound it like geometry.
  strokeWidth: 16000,
  textTracking: { min: -1000, max: 10000 },
  // Stage 17 item 5 (D28) TextDocument style bounds (points; leading 0 = auto).
  textStyleBounds: { leadingMax: 10000, baselineShiftBound: 10000, strokeWidthMax: 1000 },
  trimOffset: 360000,
  timingSeconds: 10800,
  // Units per second either way: AE reports a falling value's speed as negative.
  easeSpeed: 1000000,
  // Stage 17 item 10 (D30): Time Remapping is one PROPERTY directly on the AV
  // layer whose source it remaps (AE 26.5: `propertyType` PROPERTY, the same
  // property `layer.timeRemap` returns); it is not a group and has no `ADBE Time
  // Remap` child. AE offers it only on a source with duration (a comp layer or
  // timed footage): solids, stills and adjustment layers cannot set it. The
  // property stays hidden while the switch is off and a wrapper resolved then
  // refuses `setValueAtTime`, so every write path resolves it again after
  // switching remapping on. Keys hold a source time in seconds against a comp
  // frame. A stretch of 0% is AE's "hold on a frame", which freezeFrame covers,
  // so 0 is refused rather than written. Keys are linear or hold only. Native
  // stretch multiplies the visible interval by |new| / |old| percent around the
  // in-point (50% halves the bar), and a remapped layer takes its duration from
  // its keys, so it cannot be stretched.
  timeOps: {
    remapProperty: "ADBE Time Remapping",
    interpolations: ["linear", "hold"] as readonly string[],
    stretchMin: 0.1,
    stretchMax: 10000,
    sequenceOverlapBound: 1000000
  },
  // Stage 17 item 15 (D35): convertToShapes runs exactly one whitelisted menu
  // command, chosen by layer kind; the ids are looked up natively with
  // app.findMenuCommandId(<English name>) because a localized AE returns 0.
  // Only vector footage (AI/EPS/PDF/SVG sources) takes the vector command.
  convertToShapes: {
    commands: {
      text: "Create Shapes from Text",
      vector: "Create Shapes from Vector Layer"
    },
    vectorExtensions: ["ai", "eps", "pdf", "svg"] as readonly string[]
  },
  // Product bound for created comps (PLAN limits); AE 26.5 itself accepts
  // 4-30000 px, PAR 0.01-100, 1-999 fps and up to 10800 s.
  createdCompSeconds: 120,
  shapeFields: {
    rect: { size: "size" },
    ellipse: { size: "size" },
    polygon: { points: "polygonPoints", radius: "radius" },
    star: { points: "polygonPoints", outerRadius: "radius", innerRadius: "radius" },
    path: {}
  },
  // Stage 17 item 7 (D29): shape path modifiers. `matchName` is the native
  // filter; every param names the native property path it writes (one optional
  // group level, then the property), its value form and its product bounds.
  // `default` is AE's own value on a freshly added filter: the native harness
  // asserts it, and the simulations (core, fake AE, host stub) start from it.
  shapeModifiers: {
    types: shapeModifierTypes({
      repeater: {
        matchName: "ADBE Vector Filter - Repeater",
        params: {
          copies: {
            prop: ["ADBE Vector Repeater Copies"],
            kind: "integer",
            min: 0,
            max: 1000,
            keyable: true,
            default: 1
          },
          offset: {
            prop: ["ADBE Vector Repeater Offset"],
            kind: "number",
            min: -1000,
            max: 1000,
            keyable: true,
            default: 0
          },
          composite: {
            prop: ["ADBE Vector Repeater Order"],
            kind: "enum",
            values: { above: 1, below: 2 },
            default: "above"
          },
          anchor: {
            prop: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Anchor"],
            kind: "pair",
            min: -SHAPE_COORDINATE,
            max: SHAPE_COORDINATE,
            default: [0, 0]
          },
          position: {
            prop: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Position"],
            kind: "pair",
            min: -SHAPE_COORDINATE,
            max: SHAPE_COORDINATE,
            default: [0, 0]
          },
          scale: {
            prop: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Scale"],
            kind: "pair",
            min: -1000,
            max: 1000,
            default: [100, 100]
          },
          rotation: {
            prop: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Rotation"],
            kind: "number",
            min: -SHAPE_ANGLE,
            max: SHAPE_ANGLE,
            keyable: true,
            default: 0
          },
          startOpacity: {
            prop: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Opacity 1"],
            kind: "number",
            min: 0,
            max: 100,
            keyable: true,
            default: 100
          },
          endOpacity: {
            prop: ["ADBE Vector Repeater Transform", "ADBE Vector Repeater Opacity 2"],
            kind: "number",
            min: 0,
            max: 100,
            keyable: true,
            default: 100
          }
        }
      },
      offsetPaths: {
        matchName: "ADBE Vector Filter - Offset",
        params: {
          amount: {
            prop: ["ADBE Vector Offset Amount"],
            kind: "number",
            min: -SHAPE_COORDINATE,
            max: SHAPE_COORDINATE,
            keyable: true,
            default: 10
          },
          lineJoin: {
            prop: ["ADBE Vector Offset Line Join"],
            kind: "enum",
            values: { miter: 1, round: 2, bevel: 3 },
            default: "miter"
          },
          miterLimit: {
            prop: ["ADBE Vector Offset Miter Limit"],
            kind: "number",
            min: 1,
            max: 100,
            default: 4
          },
          copies: {
            prop: ["ADBE Vector Offset Copies"],
            kind: "integer",
            min: 0,
            max: 1000,
            keyable: true,
            default: 1
          },
          copyOffset: {
            prop: ["ADBE Vector Offset Copy Offset"],
            kind: "number",
            min: -SHAPE_COORDINATE,
            max: SHAPE_COORDINATE,
            keyable: true,
            default: 1
          }
        }
      },
      mergePaths: {
        matchName: "ADBE Vector Filter - Merge",
        params: {
          mode: {
            prop: ["ADBE Vector Merge Type"],
            kind: "enum",
            values: {
              merge: 1,
              add: 2,
              subtract: 3,
              intersect: 4,
              excludeIntersections: 5
            },
            default: "merge"
          }
        }
      },
      roundCorners: {
        matchName: "ADBE Vector Filter - RC",
        params: {
          radius: {
            prop: ["ADBE Vector RoundCorner Radius"],
            kind: "number",
            min: 0,
            max: SHAPE_COORDINATE,
            keyable: true,
            default: 10
          }
        }
      },
      wigglePaths: {
        matchName: "ADBE Vector Filter - Roughen",
        params: {
          size: {
            prop: ["ADBE Vector Roughen Size"],
            kind: "number",
            min: 0,
            max: SHAPE_COORDINATE,
            keyable: true,
            default: 10
          },
          detail: {
            prop: ["ADBE Vector Roughen Detail"],
            kind: "number",
            min: 0,
            max: 100,
            keyable: true,
            default: 10
          },
          points: {
            prop: ["ADBE Vector Roughen Points"],
            kind: "enum",
            values: { corner: 1, smooth: 2 },
            default: "corner"
          },
          wigglesPerSecond: {
            prop: ["ADBE Vector Temporal Freq"],
            kind: "number",
            min: 0,
            max: 100,
            keyable: true,
            default: 2
          },
          correlation: {
            prop: ["ADBE Vector Correlation"],
            kind: "number",
            min: 0,
            max: 100,
            keyable: true,
            default: 50
          },
          temporalPhase: {
            prop: ["ADBE Vector Temporal Phase"],
            kind: "number",
            min: -SHAPE_ANGLE,
            max: SHAPE_ANGLE,
            keyable: true,
            default: 0
          },
          spatialPhase: {
            prop: ["ADBE Vector Spatial Phase"],
            kind: "number",
            min: -SHAPE_ANGLE,
            max: SHAPE_ANGLE,
            keyable: true,
            default: 0
          },
          randomSeed: {
            prop: ["ADBE Vector Random Seed"],
            kind: "integer",
            min: 0,
            max: 10000,
            default: 0
          }
        }
      },
      zigZag: {
        matchName: "ADBE Vector Filter - Zigzag",
        params: {
          size: {
            prop: ["ADBE Vector Zigzag Size"],
            kind: "number",
            min: 0,
            max: SHAPE_COORDINATE,
            keyable: true,
            default: 5
          },
          ridgesPerSegment: {
            prop: ["ADBE Vector Zigzag Detail"],
            kind: "integer",
            min: 0,
            max: 100,
            keyable: true,
            default: 10
          },
          points: {
            prop: ["ADBE Vector Zigzag Points"],
            kind: "enum",
            values: { corner: 1, smooth: 2 },
            default: "corner"
          }
        }
      },
      puckerBloat: {
        matchName: "ADBE Vector Filter - PB",
        params: {
          amount: {
            prop: ["ADBE Vector PuckerBloat Amount"],
            kind: "number",
            min: -100,
            max: 100,
            keyable: true,
            default: 10
          }
        }
      },
      twist: {
        matchName: "ADBE Vector Filter - Twist",
        params: {
          angle: {
            prop: ["ADBE Vector Twist Angle"],
            kind: "number",
            min: -SHAPE_ANGLE,
            max: SHAPE_ANGLE,
            keyable: true,
            default: 10
          },
          center: {
            prop: ["ADBE Vector Twist Center"],
            kind: "pair",
            min: -SHAPE_COORDINATE,
            max: SHAPE_COORDINATE,
            default: [0, 0]
          }
        }
      }
    })
  },
  operations: {
    createText: {
      ref: "ref",
      name: "name",
      text: "text",
      style: "style",
      position: "pair",
      box: "optionalBox"
    },
    createShape: {
      ref: "ref",
      name: "name",
      shape: "shape",
      fill: "rgb",
      position: "pair"
    },
    createNull: { ref: "ref", name: "name", position: "pair" },
    createSolid: { ref: "ref", name: "name", size: "solidSize", fill: "rgb", position: "pair" },
    // fit [0, 0] keeps the natural size; otherwise scale uniformly into the box.
    // like copies transform, parent, timing, blend mode and track matte; position is optional with like.
    createImage: {
      ref: "ref",
      name: "name",
      file: "imageFile",
      position: "optionalPair",
      fit: "fitSize",
      like: "optionalCopyLayer"
    },
    // A comp-size white solid with Adjustment Layer on, centered and spanning the comp.
    createAdjustment: { ref: "ref", name: "name" },
    // Camera and light creation (AE 26.5: addCamera/addLight need name and
    // centre; the host writes zoom/position/point of interest explicitly).
    createCamera: {
      ref: "ref",
      name: "optionalName",
      position: "optionalVector3",
      pointOfInterest: "optionalVector3",
      zoom: "optionalCameraZoom",
      oneNode: "optionalBoolean"
    },
    createLight: {
      ref: "ref",
      name: "optionalName",
      type: "lightType",
      position: "optionalVector3",
      pointOfInterest: "optionalVector3",
      intensity: "optionalIntensity",
      color: "optionalRgb"
    },
    // Place an existing project CompItem as a layer in the target comp (D18).
    placeComp: {
      ref: "ref",
      comp: "index",
      name: "optionalName",
      position: "optionalPair",
      startFrame: "frame",
      above: "optionalLayer"
    },
    setProperty: { layer: "layer", path: "path", value: "value" },
    // setKeyframes may also carry replace: boolean (D27), validated below.
    setKeyframes: { layer: "layer", path: "path", keys: "keys" },
    removeKeyframes: { layer: "layer", path: "path", frames: "frames" },
    setParent: { layer: "layer", parent: "parent", keep: "parentKeep" },
    centerAnchor: { layer: "layer", frame: "frame" },
    delete: { layer: "layer" },
    setText: { layer: "layer", text: "replacementText" },
    setTextStyle: { layer: "layer", style: "stylePatch" },
    rename: { layer: "layer", name: "name", expressions: "optionalExpressionsKeep" },
    setOrder: { layer: "layer", index: "index" },
    setTiming: { layer: "layer", timing: "timingPatch" },
    duplicate: { layer: "layer", ref: "ref", name: "name" },
    // Static paint patches address one inspected item; additions name the
    // containing group and the item's final one-based index in it.
    setFill: { layer: "layer", vector: "vectorPath", fill: "fillPatch" },
    addFill: { layer: "layer", group: "groupPath", index: "index", fill: "fillStyle" },
    setStroke: { layer: "layer", vector: "vectorPath", stroke: "strokePatch" },
    addStroke: { layer: "layer", group: "groupPath", index: "index", stroke: "strokeStyle" },
    setRoundness: { layer: "layer", vector: "vectorPath", roundness: "roundness" },
    setTrimPaths: { layer: "layer", vector: "vectorPath", trim: "trimPatch" },
    addTrimPaths: { layer: "layer", group: "groupPath", index: "index", trim: "trimPatch" },
    // Stage 17 item 7 (D29): shape modifiers append at the end of the group.
    addShapeModifier: {
      layer: "layer",
      group: "groupPath",
      type: "shapeModifierType",
      params: "shapeModifierParams"
    },
    setShapeModifier: {
      layer: "layer",
      vector: "vectorPath",
      type: "shapeModifierType",
      params: "shapeModifierParams"
    },
    removeShapeModifier: { layer: "layer", vector: "vectorPath" },
    // Project-scoped batches (compId null) contain only createComp.
    createComp: {
      ref: "ref",
      name: "name",
      size: "compSize",
      frameRate: "frameRate",
      durationFrames: "index",
      pixelAspect: "pixelAspect",
      background: "rgb"
    },
    // Stage 17 item 3 (D24): patch the batch's target comp settings.
    setCompSettings: { patch: "compPatch" },
    // Moves attributes, or leaves them on the single layer (moveAttributes false);
    // ref names the replacing precomp layer and the new comp.
    precompose: { layers: "layers", ref: "ref", name: "name" },
    // Retime every keyed property of one inspected layer in place (Stage 4).
    offsetKeys: { layer: "layer", frames: "frameOffset" },
    scaleKeyTiming: { layer: "layer", factor: "timeFactor", anchorFrame: "signedFrame" },
    // Stage 9b effects. Targets are an effect ref from an earlier addEffect on
    // the same layer, or {index, matchName} of the layer's inspected effects
    // (identity at plan start; later adds/removes/moves do not renumber it).
    addEffect: {
      layer: "layer",
      effect: "effectMatchName",
      effectRef: "effectRef",
      name: "effectName",
      params: "effectParams"
    },
    setEffectParams: { layer: "layer", effect: "effectTarget", params: "effectParamPatch" },
    setEffectKeys: {
      layer: "layer",
      effect: "effectTarget",
      param: "paramMatchName",
      keys: "effectKeys"
    },
    removeEffect: { layer: "layer", effect: "effectTarget" },
    setEffectEnabled: { layer: "layer", effect: "effectTarget", enabled: "boolean" },
    setEffectOrder: { layer: "layer", effect: "effectTarget", index: "index" },
    // D16: layer.applyPreset(file). keep non-null removes every other effect the
    // preset added; expressions true keeps the ones the preset brought.
    applyPreset: {
      layer: "layer",
      file: "presetFile",
      keep: "presetKeep",
      expressions: "boolean",
      effectRef: "effectRef",
      name: "effectName",
      params: "effectParams"
    },
    // D15: effect null addresses a transform property by path; otherwise the
    // property is a parameter matchName/name of that effect. expression null removes.
    setExpression: {
      layer: "layer",
      effect: "expressionEffect",
      property: "expressionProperty",
      expression: "expressionText"
    },
    // The same on one shape value (setExpression with vector): property is a
    // field of the addressed item (shapeExpressions, or a modifier param).
    setShapeExpression: {
      layer: "layer",
      vector: "vectorPath",
      property: "shapeField",
      expression: "expressionText"
    },
    // The same on one mask value (setExpression with mask).
    setMaskExpression: {
      layer: "layer",
      mask: "maskTarget",
      property: "maskKeyProperty",
      expression: "expressionText"
    },
    // Stage 9b-4 layer switches. matte null removes the link (type null with it).
    setBlendMode: { layer: "layer", mode: "blendMode" },
    setLayerEnabled: { layer: "layer", enabled: "boolean" },
    setGuideLayer: { layer: "layer", guide: "boolean" },
    setLayerSwitches: { layer: "layer", switches: "layerSwitches" },
    setTrackMatte: { layer: "layer", matte: "parent", type: "matteType" },
    setLayerStyle: { layer: "layer", style: "layerStyleName", params: "layerStyleParams" },
    // Markers on the comp ({comp: true}) or one layer ({layer}); replaceOwned
    // first removes the target's owned markers (and nothing else).
    addMarkers: { target: "markerTarget", markers: "markers", replaceOwned: "boolean" },
    removeOwnedMarkers: { target: "markerTarget" },
    // Stage 12 owner actions: reviewed core bundled at build, called with params only.
    ownerAction: {
      action: "actionId",
      targets: "layers",
      ref: "optionalRef",
      name: "optionalName",
      params: "ownerActionParams"
    },
    // Cross-comp or single-comp animation and effect copying (D11).
    copyAnimation: {
      from: "copyLayer",
      to: "copyTargets",
      properties: "copyProperties",
      timing: "boolean",
      expressions: "boolean"
    },
    copyEffects: {
      from: "copyLayer",
      to: "copyTargets",
      effects: "copyEffectSelectors",
      keys: "boolean",
      replace: "boolean"
    },
    recolor: {
      map: "recolorMap",
      comps: "optionalCompIds",
      skipComps: "optionalCompIds",
      layers: "optionalRecolorLayers"
    },
    fitFont: {
      layers: "fitFontLayers",
      font: "name",
      keep: "fitFontKeep",
      respace: "boolean",
      frame: "frame"
    },
    // Stage 17 item 2: masks on any AV layer.
    addMask: { layer: "layer", ref: "optionalRef", mask: "maskSpec" },
    setMask: { layer: "layer", mask: "maskTarget", patch: "maskPatch" },
    setMaskKeys: {
      layer: "layer",
      mask: "maskTarget",
      property: "maskKeyProperty",
      keys: "maskKeys"
    },
    removeMask: { layer: "layer", mask: "maskTarget" },
    // Stage 17 item 13: align and distribute world boxes (D26). x/y are null when unused.
    align: { layers: "layoutLayers", to: "alignTarget", x: "alignX", y: "alignY", frame: "frame" },
    distribute: { layers: "layoutLayers", axis: "layoutAxis", by: "distributeBy", frame: "frame" },
    // Stage 17 item 14: project housekeeping (project-target plans only).
    createFolder: { ref: "ref", name: "itemName", parent: "folderTarget" },
    moveItems: { items: "projectItems", to: "folderTarget" },
    renameItem: { item: "projectItem", name: "itemName", expressions: "optionalExpressionsKeep" },
    // Stage 17 item 4 (D27): transform control. setKeyEase re-eases existing
    // keys in place (frames null = every key); setSeparateDimensions toggles
    // Position's separated X/Y dimensions; setAutoOrient sets auto-orientation.
    setKeyEase: { layer: "layer", path: "path", frames: "keyEaseFrames", ease: "batchEase" },
    setSeparateDimensions: { layer: "layer", separate: "boolean" },
    setAutoOrient: { layer: "layer", mode: "autoOrientMode" },
    // Stage 17 item 5 (D28): text animators on text layers (appended last).
    addTextAnimator: {
      layer: "layer",
      ref: "optionalRef",
      name: "optionalName",
      properties: "textAnimatorProperties",
      selector: "optionalTextSelector"
    },
    removeTextAnimator: { layer: "layer", animator: "animatorTarget" },
    setTextAnimatorSelector: {
      layer: "layer",
      animator: "animatorTarget",
      selector: "index",
      patch: "textSelectorPatch"
    },
    setTextKeys: { layer: "layer", keys: "textKeys" },
    setTextRangeStyle: { layer: "layer", start: "index", length: "index", style: "stylePatch" },
    // Stage 17 item 10 (D30): time remapping, freeze frame and stretch.
    setTimeRemap: { layer: "layer", enabled: "boolean", keys: "timeRemapKeys" },
    freezeFrame: { layer: "layer", frame: "frame" },
    setTimeStretch: { layer: "layer", percent: "timeStretch" },
    // Stage 17 item 12 (D34): import and assets.
    importFile: {
      ref: "ref",
      file: "importFile",
      as: "importAs",
      sequence: "boolean",
      frameRate: "importFrameRate",
      folder: "optionalFolderTarget"
    },
    placeItem: {
      ref: "ref",
      item: "projectItem",
      comp: "optionalProjectItem",
      name: "optionalName",
      position: "optionalPosition",
      startFrame: "frame",
      above: "optionalLayer"
    },
    // Field report 2: whole layers into another comp (project plans only).
    copyLayers: { layers: "sourceLayers", comp: "projectItem" },
    // Plan 0.10 feature 3: a comp with (nested) or without its inner comps.
    duplicateComp: { ref: "ref", comp: "projectItemId", name: "optionalName", nested: "boolean" },
    replaceSource: { layer: "layer", item: "projectItemId" },
    replaceFootage: { item: "projectItem", file: "importFile", sequence: "boolean" },
    // Stage 17 item 15 (D35): turn one text or vector footage layer into an
    // editable shape layer with exactly one whitelisted menu command. ref
    // (optional) names the created shape layer for later operations.
    convertToShapes: { layer: "layer", ref: "optionalRef" },
    // Stage 17 item 6 (D32): patch/key rect, ellipse, polystar or path geometry.
    setShapeGeometry: { layer: "layer", vector: "vectorPath", geometry: "shapeGeometryPatch" },
    // Stage 17 item 8 (D33): patch or add shape gradient fills and strokes.
    setGradient: { layer: "layer", vector: "vectorPath", gradient: "gradientPatch" },
    addGradientFill: {
      layer: "layer",
      group: "groupPath",
      index: "index",
      gradient: "gradientPatch"
    },
    addGradientStroke: {
      layer: "layer",
      group: "groupPath",
      index: "index",
      gradient: "gradientPatch"
    }
  },
  projectOperations: [
    "createComp",
    "createFolder",
    "moveItems",
    "renameItem",
    "copyAnimation",
    "copyEffects",
    "recolor",
    "createImage",
    "importFile",
    "placeItem",
    "replaceFootage",
    "copyLayers",
    "duplicateComp"
  ],
  // One duplicateComp: comps copied and layers in them.
  duplicateComp: { maxComps: 100, maxLayers: 3000 },
  recolorLimits: {
    maxPairs: 32,
    maxWrites: 5000,
    maxComps: 500,
    maxLayers: 1000,
    maxSkipped: 200
  },
  fitFontLimits: {
    maxLayers: 100,
    minSize: 1,
    maxSize: 1296
  },
  // align/distribute (D26): the horizontal/vertical edge or centre to line up on,
  // what to align to, the distribution axis and spacing rule.
  layout: {
    maxLayers: 100,
    minDistribute: 3,
    minSelection: 2,
    alignTargets: ["comp", "selection"],
    alignX: ["left", "center", "right"],
    alignY: ["top", "center", "bottom"],
    axes: ["x", "y"],
    distributeBy: ["centers", "gaps"]
  },
  copyLimits: {
    maxTargets: 50,
    maxComps: 20,
    maxWildcards: 8,
    maxProperties: 32,
    maxPathSegments: 16,
    frameTolerance: 0.01,
    roots: ["ADBE Transform Group", "ADBE Effect Parade", "ADBE Root Vectors Group"]
  },
  effectOperations: [
    "addEffect",
    "setEffectParams",
    "setEffectKeys",
    "removeEffect",
    "setEffectEnabled",
    "setEffectOrder",
    "applyPreset"
  ],
  maskOperations: ["addMask", "setMask", "setMaskKeys", "removeMask", "setMaskExpression"],
  // Stage 17 item 7 (D29): shape modifier operations, dispatched together.
  shapeModifierOperations: ["addShapeModifier", "setShapeModifier", "removeShapeModifier"],
  // Stage 17 item 5 (D28): text animator operations on text layers.
  textAnimatorOperations: ["addTextAnimator", "removeTextAnimator", "setTextAnimatorSelector"],
  // A retimed layer is exclusive to its key operation within one batch (trim-only
  // setTiming excepted), so neither preflight models key/timing interactions.
  keyRetimeOperations: ["offsetKeys", "scaleKeyTiming"],
  keyRetimeConflicts: [
    "setProperty",
    "setKeyframes",
    "removeKeyframes",
    "setKeyEase",
    "setSeparateDimensions",
    "setTiming",
    "duplicate",
    "delete",
    "precompose",
    "offsetKeys",
    "scaleKeyTiming",
    // Static effect values replace keys; effect keys are replaced wholesale.
    "setEffectParams",
    "setEffectKeys",
    "setFill",
    "setStroke",
    // A stroke addition with keyed dash slots writes keys (D20).
    "addStroke",
    "setTrimPaths",
    "addTrimPaths",
    // A keyed shape modifier param replaces keys, like keyed paint or trim.
    "setShapeModifier",
    "addShapeModifier",
    "setMaskKeys",
    "removeMask",
    // Stage 17 item 5 (D28): Source Text keys and animator selector keys are
    // retimed by offsetKeys/scaleKeyTiming like every other layer key.
    "setTextKeys",
    "setTextAnimatorSelector",
    "addTextAnimator",
    "copyAnimation",
    "copyEffects",
    "fitFont",
    "align",
    "distribute",
    // Time Remapping keys are keys too (D30); enabling or disabling is not.
    "setTimeRemap",
    "freezeFrame",
    // Stage 17 item 15 (D35): converting reads the layer's current state, so a
    // layer retimed earlier in the same batch cannot be converted.
    "convertToShapes",
    // Keyed shape geometry replaces keys, like keyed paint or trim (D32).
    "setShapeGeometry",
    // Keyed gradient properties replace keys, like keyed paint or trim (D33).
    "setGradient",
    "addGradientFill",
    "addGradientStroke"
  ],
  // copyAnimation preflights the native layers as they are before the batch, so
  // these earlier operations on one of its layers, which change what exists
  // under a copied path, send the copy to a later plan. setStroke counts only
  // with dashes and setGradient only with a type: both show or hide properties.
  copyStructure: {
    vectorOperations: [
      "addFill",
      "addStroke",
      "setStroke",
      "addGradientFill",
      "addGradientStroke",
      "setGradient",
      "addTrimPaths",
      "addShapeModifier",
      "removeShapeModifier"
    ],
    effectOperations: ["addEffect", "removeEffect", "setEffectOrder", "applyPreset", "copyEffects"]
  },
  timeFactor: { min: 0.01, max: 100 },
  // Marker operations: markers per operation, comment length, AE label colours
  // (0 none, 1-16), the ownership parameter every created marker carries
  // (MarkerValue.setParameters) and the most markers one preflight models.
  markers: {
    perOperation: 1000,
    commentLength: 255,
    labels: 16,
    ownerKey: "AEMotionAgent:v1",
    ownerValue: "1",
    preflightMarkers: 10000
  },
  // Layer styles under "ADBE Layer Styles". Styles are added with
  // app.executeCommand(command) on the comp in the active viewer: the Layer >
  // Layer Styles IDs 9000-9008 are locale-independent, while
  // findMenuCommandId("Stroke"/"Drop Shadow") returns the same-named effects
  // (native-verified on AE 26.5, 2026-11-24; the 9001-9005/9007 IDs were
  // confirmed on AE 26.5 in the D31 real-AE run). Every style group ALWAYS
  // exists as a child of the group; adding a style only makes it active
  // (canSetEnabled / enabled) — native-verified on AE 26.5 (D31). Each
  // writable spec carries its own `bounds` (native ranges probed on AE 26.5,
  // D31): satin's group is chromeFX/, not satin/, with distance 1-250 (vs
  // 0-30000 for the shadows); bevelEmboss depth is 1-1000 and softness 0-16;
  // gradientFill scale is 10-150 and its reverse flag is a OneD 0/1 number.
  layerStyles: {
    group: "ADBE Layer Styles",
    strokePositions: { outside: 1, inside: 2, center: 3 },
    // Plan fields accepted by the schema but refused with UNSUPPORTED per
    // style (D31): gradient colour stops are a custom value scripts cannot
    // set, so gradientOverlay refuses "colors" instead of faking them.
    refusedFields: { gradientOverlay: ["colors"] },
    writable: {
      stroke: {
        matchName: "frameFX/enabled",
        command: 9008,
        fields: ["enabled", "size", "color", "position", "opacity"],
        bounds: { size: [0, 250], opacity: [0, 100] }
      },
      colorOverlay: {
        matchName: "solidFill/enabled",
        command: 9006,
        fields: ["enabled", "color", "opacity"],
        bounds: { opacity: [0, 100] }
      },
      dropShadow: {
        matchName: "dropShadow/enabled",
        command: 9000,
        fields: ["enabled", "color", "opacity", "angle", "distance", "size"],
        bounds: { opacity: [0, 100], angle: [-360, 360], distance: [0, 30000], size: [0, 250] }
      },
      innerShadow: {
        matchName: "innerShadow/enabled",
        command: 9001,
        fields: ["enabled", "color", "opacity", "angle", "distance", "size", "choke"],
        bounds: {
          opacity: [0, 100],
          angle: [-360, 360],
          distance: [0, 30000],
          size: [0, 250],
          choke: [0, 100]
        }
      },
      outerGlow: {
        matchName: "outerGlow/enabled",
        command: 9002,
        fields: ["enabled", "color", "opacity", "size", "spread", "noise"],
        bounds: { opacity: [0, 100], size: [0, 250], spread: [0, 100], noise: [0, 100] }
      },
      innerGlow: {
        matchName: "innerGlow/enabled",
        command: 9003,
        fields: ["enabled", "color", "opacity", "size", "choke"],
        bounds: { opacity: [0, 100], size: [0, 250], choke: [0, 100] }
      },
      bevelEmboss: {
        matchName: "bevelEmboss/enabled",
        command: 9004,
        fields: ["enabled", "size", "depth", "softness", "highlightOpacity", "shadowOpacity"],
        bounds: {
          size: [0, 250],
          depth: [1, 1000],
          softness: [0, 16],
          highlightOpacity: [0, 100],
          shadowOpacity: [0, 100]
        }
      },
      satin: {
        matchName: "chromeFX/enabled",
        command: 9005,
        fields: ["enabled", "color", "opacity", "angle", "distance", "size"],
        bounds: { opacity: [0, 100], angle: [-360, 360], distance: [1, 250], size: [0, 250] }
      },
      gradientOverlay: {
        matchName: "gradientFill/enabled",
        command: 9007,
        fields: ["enabled", "opacity", "angle", "scale", "reverse"],
        bounds: { opacity: [0, 100], angle: [-360, 360], scale: [10, 150] }
      }
    },
    inspect: {
      stroke: {
        matchName: "frameFX/enabled",
        props: {
          size: { matchName: "frameFX/size", type: "number" },
          color: { matchName: "frameFX/color", type: "color" },
          position: { matchName: "frameFX/style", type: "strokePosition" },
          opacity: { matchName: "frameFX/opacity", type: "number" }
        }
      },
      dropShadow: {
        matchName: "dropShadow/enabled",
        props: {
          color: { matchName: "dropShadow/color", type: "color" },
          opacity: { matchName: "dropShadow/opacity", type: "number" },
          angle: { matchName: "dropShadow/localLightingAngle", type: "number" },
          distance: { matchName: "dropShadow/distance", type: "number" },
          size: { matchName: "dropShadow/blur", type: "number" }
        }
      },
      outerGlow: {
        matchName: "outerGlow/enabled",
        props: {
          color: { matchName: "outerGlow/color", type: "color" },
          opacity: { matchName: "outerGlow/opacity", type: "number" },
          size: { matchName: "outerGlow/blur", type: "number" },
          spread: { matchName: "outerGlow/chokeMatte", type: "number" },
          noise: { matchName: "outerGlow/noise", type: "number" }
        }
      },
      innerShadow: {
        matchName: "innerShadow/enabled",
        props: {
          color: { matchName: "innerShadow/color", type: "color" },
          opacity: { matchName: "innerShadow/opacity", type: "number" },
          angle: { matchName: "innerShadow/localLightingAngle", type: "number" },
          distance: { matchName: "innerShadow/distance", type: "number" },
          size: { matchName: "innerShadow/blur", type: "number" },
          choke: { matchName: "innerShadow/chokeMatte", type: "number" }
        }
      },
      innerGlow: {
        matchName: "innerGlow/enabled",
        props: {
          color: { matchName: "innerGlow/color", type: "color" },
          opacity: { matchName: "innerGlow/opacity", type: "number" },
          size: { matchName: "innerGlow/blur", type: "number" },
          choke: { matchName: "innerGlow/chokeMatte", type: "number" }
        }
      },
      bevelEmboss: {
        matchName: "bevelEmboss/enabled",
        props: {
          size: { matchName: "bevelEmboss/blur", type: "number" },
          depth: { matchName: "bevelEmboss/strengthRatio", type: "number" },
          softness: { matchName: "bevelEmboss/softness", type: "number" },
          highlightOpacity: { matchName: "bevelEmboss/highlightOpacity", type: "number" },
          shadowOpacity: { matchName: "bevelEmboss/shadowOpacity", type: "number" }
        }
      },
      colorOverlay: {
        matchName: "solidFill/enabled",
        props: {
          color: { matchName: "solidFill/color", type: "color" },
          opacity: { matchName: "solidFill/opacity", type: "number" }
        }
      },
      gradientOverlay: {
        matchName: "gradientFill/enabled",
        props: {
          opacity: { matchName: "gradientFill/opacity", type: "number" },
          angle: { matchName: "gradientFill/angle", type: "number" },
          scale: { matchName: "gradientFill/scale", type: "number" },
          // Native OneD 0/1 flag (D31): the host writes 1/0 and inspects it
          // back as a boolean.
          reverse: { matchName: "gradientFill/reverse", type: "boolean" }
        }
      },
      satin: {
        matchName: "chromeFX/enabled",
        props: {
          color: { matchName: "chromeFX/color", type: "color" },
          opacity: { matchName: "chromeFX/opacity", type: "number" },
          angle: { matchName: "chromeFX/localLightingAngle", type: "number" },
          distance: { matchName: "chromeFX/distance", type: "number" },
          size: { matchName: "chromeFX/blur", type: "number" }
        }
      }
    }
  }
} as const;
// Widest per-field numeric bounds across all writable layer styles (D31 native
// ranges). One plan schema covers every style, so the schema validates
// against these; each style's own native bounds in its writable spec's
// `bounds` are enforced per style by layerStyleParamsValid and the ES3 host.
export const LAYER_STYLE_FIELD_BOUNDS: Record<string, { min: number; max: number }> = (() => {
  const out: Record<string, { min: number; max: number }> = {};
  for (const spec of Object.values(BATCH_CONTRACT.layerStyles.writable))
    for (const key of Object.keys(spec.bounds)) {
      const bound = (spec.bounds as Record<string, readonly [number, number]>)[key]!;
      const current = out[key];
      out[key] = current
        ? { min: Math.min(current.min, bound[0]), max: Math.max(current.max, bound[1]) }
        : { min: bound[0], max: bound[1] };
    }
  return out;
})();
export type Pair = [number, number];
export type Rgb = [number, number, number];
export type LayerTarget = { id: number } | { ref: string };
export type CopyLayerTarget = LayerTarget | { compId: number; id: number };
export interface CopyPatternTargets {
  comps: number[];
  match: string;
}
export type CopyDestinations = CopyLayerTarget[] | CopyPatternTargets;
export interface RecolorEntry {
  from: string;
  to: string;
  rgb: Rgb;
}
export type FitFontKeepMode = "width" | "size";
export type ParentKeepMode = "world" | "values";
export type MarkerTarget = { comp: true } | { layer: LayerTarget };
// frame: comp frame; duration: frames; label: AE label colour 0-16.
export interface BatchMarker {
  frame: number;
  comment: string;
  duration: number;
  label: number;
}
export type PropertyPath =
  | (typeof BATCH_CONTRACT.properties)[number]["path"]
  | (typeof BATCH_CONTRACT.threeDProperties)[number]["path"]
  | (typeof BATCH_CONTRACT.separatedProperties)[number]["path"]
  | (typeof BATCH_CONTRACT.optionProperties)[number]["path"];
// The triple is Position on a 3D layer.
export type PropertyValue = number | Pair | [number, number, number];
export type FillRule = keyof typeof BATCH_CONTRACT.fillRules;
export type StarType = keyof typeof BATCH_CONTRACT.starTypes;
export interface BezierGeometry {
  vertices: Pair[];
  inTangents: Pair[];
  outTangents: Pair[];
  closed: boolean;
}
export type ShapeGeometry =
  | { shape: "rect"; size: Pair; roundness?: number }
  | { shape: "ellipse"; size: Pair }
  | { shape: "polygon"; points: number; radius: number }
  | {
      shape: "star";
      points: number;
      outerRadius: number;
      innerRadius: number;
      outerRoundness?: number;
      innerRoundness?: number;
      rotation?: number;
    }
  | { shape: "path"; geometry: BezierGeometry; fillRule?: FillRule }
  | { shape: "path"; contours: BezierGeometry[]; fillRule?: FillRule };
export interface BatchShapeGeometryKey<T> {
  frame: number;
  value: T;
  ease: NamedEase;
}
export type ShapeGeometryField<T> = T | BatchShapeGeometryKey<T>[];
export interface ShapeGeometryPatch {
  size?: ShapeGeometryField<Pair>;
  position?: ShapeGeometryField<Pair>;
  roundness?: ShapeGeometryField<number>;
  points?: ShapeGeometryField<number>;
  rotation?: ShapeGeometryField<number>;
  outerRadius?: ShapeGeometryField<number>;
  innerRadius?: ShapeGeometryField<number>;
  outerRoundness?: ShapeGeometryField<number>;
  innerRoundness?: ShapeGeometryField<number>;
  path?: ShapeGeometryField<BezierGeometry>;
}
// One-based native indices from the root vector group, descending through the
// Contents of each intermediate vector group. Paths are fenced by the revision.
export type VectorPath = number[];
export type EffectTarget = { ref: string } | { index: number; matchName: string };
// Self-describing values: number (slider, angle, 1-based dropdown index),
// boolean (checkbox), "#RRGGBB" (color), [x, y] / [x, y, z] (points) and a
// same-comp layer or null (layer parameters). The host checks the native type.
export type EffectValue =
  number | boolean | string | number[] | LayerTarget | { self: true } | null;
export interface EffectParamValue {
  param: string;
  value: EffectValue;
}
export type NamedEase = "linear" | "hold" | "ease" | "easeIn" | "easeOut";
// The full ease vocabulary of plan keys and setKeyEase (D27): a named class, or
// custom with explicit per-side {speed, influence} descriptors.
export type EaseSpec =
  { ease: NamedEase } | { ease: "custom"; incoming: TemporalEase[]; outgoing: TemporalEase[] };
export type EffectKey = { frame: number; value: EffectValue } & EaseSpec;
// Stage 17 item 4 (D27): per-key spatial interpolation on setKeyframes keys.
export type SpatialMode = (typeof BATCH_CONTRACT.spatialModes)[number];
export interface BatchKeySpatial {
  spatial?: SpatialMode;
  inTangent?: Pair | [number, number, number];
  outTangent?: Pair | [number, number, number];
}
export interface BatchColorKey {
  frame: number;
  value: Rgb;
  ease: NamedEase;
}
export interface FillPatch {
  color?: Rgb;
  colorKeys?: BatchColorKey[];
  opacity?: number;
}
export interface StrokePatch extends FillPatch {
  width?: number;
  lineCap?: StrokeLineCap;
  lineJoin?: StrokeLineJoin;
  miterLimit?: number;
  // null removes every dash/gap/offset property; a pattern replaces the whole set.
  dashes?: StrokeDashes | null;
}
// AE stores dashes as up to three pairs plus one offset; only the whole set is
// writable. A slot is a static pixel value or named-ease keys, the same format
// (and 1-60 per-slot budget) as a trim property (D20).
export interface StrokeDashes {
  pattern: StrokeDashPair[];
  offset?: StrokeDashSlot;
}
export interface BatchTrimKey {
  frame: number;
  value: number;
  ease: NamedEase;
}
export type StrokeDashSlot = number | BatchTrimKey[];
// One Dash n/Gap n pair; both values are pixels, bounded like the stroke width.
export interface StrokeDashPair {
  dash: StrokeDashSlot;
  gap: StrokeDashSlot;
}
export interface TrimPatch {
  start?: number | BatchTrimKey[];
  end?: number | BatchTrimKey[];
  offset?: number | BatchTrimKey[];
}
// Stage 17 item 7 (D29): the shape modifier patch. Values are static numbers,
// [x, y] points, enum names, or named-ease keys on a keyable numeric param.
export interface ShapeModifierKey {
  frame: number;
  value: number;
  ease: NamedEase;
}
export interface ShapeModifierParams {
  [param: string]: number | number[] | string | ShapeModifierKey[];
}
// Stage 17 item 5 (D28): TextDocument style fields beyond font/size/fill/
// tracking/justify. leading 0 is AE's "auto"; stroke fields only show when
// applyStroke is true (setting a stroke field implies applyStroke true unless
// it is explicitly false in the same patch).
export interface TextStylePatch {
  font?: string;
  size?: number;
  fill?: Rgb;
  tracking?: number;
  justify?: TextJustification;
  leading?: number;
  allCaps?: boolean;
  smallCaps?: boolean;
  baselineShift?: number;
  applyStroke?: boolean;
  strokeColor?: Rgb;
  strokeWidth?: number;
  strokeOverFill?: boolean;
}
// Stage 17 item 5 (D28): one animator property patch; the host maps each key to
// its matchName in "ADBE Text Animator Properties".
export interface TextAnimatorProperties {
  opacity?: number;
  position?: Pair;
  scale?: Pair;
  rotation?: number;
  blur?: Pair;
  fillColor?: Rgb;
  tracking?: number;
}
export type TextAnimatorPropertyName = keyof TextAnimatorProperties;
export type TextSelectorBasedOn = keyof typeof BATCH_CONTRACT.textAnimators.basedOnByName;
export type TextSelectorUnits = keyof typeof BATCH_CONTRACT.textAnimators.unitsByName;
export type TextSelectorShape = keyof typeof BATCH_CONTRACT.textAnimators.shapesByName;
export interface TextSelectorKey {
  frame: number;
  value: number;
  ease: NamedEase;
}
// A selector value is a static percent or a full replacement key set.
export type TextSelectorValue = number | TextSelectorKey[];
// Selector spec on addTextAnimator and patch on setTextAnimatorSelector share
// this shape; start/end/offset are mutually exclusive per field (number or keys).
export interface TextSelectorPatch {
  basedOn?: TextSelectorBasedOn;
  shape?: TextSelectorShape;
  start?: TextSelectorValue;
  end?: TextSelectorValue;
  offset?: TextSelectorValue;
}
// addTextAnimator's other selector form: an Expression selector whose Amount
// carries the expression, evaluated per unit of basedOn.
export interface TextExpressionSelector {
  expression: string;
  basedOn: TextSelectorBasedOn;
}
export type AnimatorTarget = { index: number } | { ref: string };
export interface BatchTextKey {
  frame: number;
  text: string;
}
// Comp-relative integer frames. Moving start shifts native keys and trim points;
// explicitly supplied trim endpoints then override the shifted interval.
export interface TimingPatch {
  inFrame?: number;
  outFrame?: number;
  startFrame?: number;
}
// Stage 17 item 10 (D30): one Time Remapping key. frame is the comp-relative
// frame of the key; sourceFrame is the source time it shows, in comp frames
// (the host converts with frameDuration). Time Remapping keys are linear or hold.
export interface BatchTimeRemapKey {
  frame: number;
  sourceFrame: number;
  interpolation: (typeof BATCH_CONTRACT.timeOps.interpolations)[number];
}
export interface TemporalEase {
  speed: number;
  influence: number;
}
export type BatchKey = {
  frame: number;
  value: PropertyValue;
} & (
  | { interpolation: "linear" | "hold" }
  | {
      interpolation: "bezier";
      inInterpolation: "linear" | "bezier";
      outInterpolation: "linear" | "bezier";
      incoming: TemporalEase[];
      outgoing: TemporalEase[];
    }
) &
  BatchKeySpatial;
// A key's ease without its frame/value: the setKeyEase payload (D27).
export type BatchEase =
  | { interpolation: "linear" | "hold" }
  | {
      interpolation: "bezier";
      inInterpolation: "linear" | "bezier";
      outInterpolation: "linear" | "bezier";
      incoming: TemporalEase[];
      outgoing: TemporalEase[];
    };
// createText.style: required font/size/fill plus the optional D28 extensions.
export type BatchTextStyle = Required<Pick<TextStylePatch, "font" | "size" | "fill">> &
  Omit<TextStylePatch, "font" | "size" | "fill">;
export type BatchOperation =
  | {
      op: "createText";
      ref: string;
      name: string;
      text: string;
      style: BatchTextStyle;
      position: Pair;
      // Stage 17 item 5 (D28): box (paragraph) text via layers.addBoxText.
      box?: { width: number; height: number } | null;
    }
  | ({ op: "createShape"; ref: string; name: string; fill: Rgb; position: Pair } & ShapeGeometry)
  | { op: "createNull"; ref: string; name: string; position: Pair }
  | {
      op: "createImage";
      ref: string;
      name: string;
      file: string;
      position: Pair | null;
      fit: Pair;
      like: CopyLayerTarget | null;
    }
  | { op: "createSolid"; ref: string; name: string; size: Pair; fill: Rgb; position: Pair }
  | { op: "createAdjustment"; ref: string; name: string }
  | {
      op: "createCamera";
      ref: string;
      name: string | null;
      position: [number, number, number] | null;
      pointOfInterest: [number, number, number] | null;
      zoom: number | null;
      oneNode: boolean | null;
    }
  | {
      op: "createLight";
      ref: string;
      name: string | null;
      type: keyof typeof BATCH_CONTRACT.lightTypes;
      position: [number, number, number] | null;
      pointOfInterest: [number, number, number] | null;
      intensity: number | null;
      color: Rgb | null;
    }
  | {
      op: "placeComp";
      ref: string;
      comp: number;
      name: string | null;
      position: Pair | null;
      startFrame: number;
      above: LayerTarget | null;
    }
  | { op: "setProperty"; layer: LayerTarget; path: PropertyPath; value: PropertyValue }
  | {
      op: "setKeyframes";
      layer: LayerTarget;
      path: PropertyPath;
      keys: BatchKey[];
      // replace true removes every existing key of the property first (D27);
      // planOperations always carries it, older handwritten batches may omit it.
      replace?: boolean;
    }
  | { op: "removeKeyframes"; layer: LayerTarget; path: PropertyPath; frames: number[] }
  // Re-ease existing keys in place (D27); frames null targets every key.
  | {
      op: "setKeyEase";
      layer: LayerTarget;
      path: PropertyPath;
      frames: number[] | null;
      ease: BatchEase;
    }
  // Separate/join the layer's Position dimensions (D27).
  | { op: "setSeparateDimensions"; layer: LayerTarget; separate: boolean }
  | { op: "setAutoOrient"; layer: LayerTarget; mode: AutoOrientMode }
  // setParent: "world" (default, layer.parent = parent) keeps on-screen position
  // and lets AE rewrite transforms/keys; "values" (setParentWithJump) keeps local
  // values and may move the layer on screen.
  | { op: "setParent"; layer: LayerTarget; parent: LayerTarget | null; keep: ParentKeepMode }
  // Moves Anchor Point to the centre of sourceRectAtTime(frame) and compensates
  // static or keyed (including separated X/Y) Position so the layer stays put.
  | { op: "centerAnchor"; layer: LayerTarget; frame: number }
  | { op: "delete"; layer: LayerTarget }
  | { op: "setText"; layer: LayerTarget; text: string }
  | { op: "setTextStyle"; layer: LayerTarget; style: TextStylePatch }
  // Field report 2: a scripted rename does not rewrite layer("old name") in
  // expressions; expressions: "keep" renames anyway and the result warns.
  | { op: "rename"; layer: LayerTarget; name: string; expressions?: "keep" }
  // Final one-based stack index in the current comp, evaluated in operation order.
  | { op: "setOrder"; layer: LayerTarget; index: number }
  | { op: "setTiming"; layer: LayerTarget; timing: TimingPatch }
  // One native layer, immediately above its source. Backing items/children are not copied.
  | { op: "duplicate"; layer: LayerTarget; ref: string; name: string }
  | { op: "setFill"; layer: LayerTarget; vector: VectorPath; fill: FillPatch }
  | {
      op: "addFill";
      layer: LayerTarget;
      group: VectorPath;
      index: number;
      fill: { color: Rgb; opacity: number };
    }
  | { op: "setStroke"; layer: LayerTarget; vector: VectorPath; stroke: StrokePatch }
  | {
      op: "addStroke";
      layer: LayerTarget;
      group: VectorPath;
      index: number;
      stroke: {
        color: Rgb;
        opacity: number;
        width: number;
        lineCap?: StrokeLineCap;
        lineJoin?: StrokeLineJoin;
        miterLimit?: number;
        dashes?: StrokeDashes | null;
      };
    }
  | { op: "setRoundness"; layer: LayerTarget; vector: VectorPath; roundness: number }
  | { op: "setShapeGeometry"; layer: LayerTarget; vector: VectorPath; geometry: ShapeGeometryPatch }
  | { op: "setGradient"; layer: LayerTarget; vector: VectorPath; gradient: GradientPatch }
  | {
      op: "addGradientFill";
      layer: LayerTarget;
      group: VectorPath;
      index: number;
      gradient: GradientPatch;
    }
  | {
      op: "addGradientStroke";
      layer: LayerTarget;
      group: VectorPath;
      index: number;
      gradient: GradientPatch;
    }
  | { op: "setTrimPaths"; layer: LayerTarget; vector: VectorPath; trim: TrimPatch }
  | { op: "addTrimPaths"; layer: LayerTarget; group: VectorPath; index: number; trim: TrimPatch }
  // Stage 17 item 7 (D29): one shape path modifier, appended at the end of the
  // group's contents (AE applies a modifier to the paths above it).
  | {
      op: "addShapeModifier";
      layer: LayerTarget;
      group: VectorPath;
      type: ShapeModifierType;
      params: ShapeModifierParams;
    }
  | {
      op: "setShapeModifier";
      layer: LayerTarget;
      vector: VectorPath;
      type: ShapeModifierType;
      params: ShapeModifierParams;
    }
  | { op: "removeShapeModifier"; layer: LayerTarget; vector: VectorPath }
  | {
      op: "createComp";
      ref: string;
      name: string;
      size: Pair;
      frameRate: number;
      durationFrames: number;
      pixelAspect: number;
      background: Rgb;
    }
  // Stage 17 item 3 (D24): nonempty comp settings patch on the batch's comp.
  | { op: "setCompSettings"; patch: BatchCompPatch }
  | { op: "precompose"; layers: LayerTarget[]; ref: string; name: string; moveAttributes: boolean }
  | { op: "setTimeRemap"; layer: LayerTarget; enabled: boolean; keys: BatchTimeRemapKey[] | null }
  | { op: "freezeFrame"; layer: LayerTarget; frame: number }
  | { op: "setTimeStretch"; layer: LayerTarget; percent: number }
  // Stage 17 item 15 (D35): ref names the created shape layer (null = no ref).
  | { op: "convertToShapes"; layer: LayerTarget; ref: string | null }
  | { op: "offsetKeys"; layer: { id: number }; frames: number }
  | { op: "scaleKeyTiming"; layer: { id: number }; factor: number; anchorFrame: number }
  | {
      op: "addEffect";
      layer: LayerTarget;
      effect: string;
      effectRef: string | null;
      name: string | null;
      params: EffectParamValue[];
    }
  | { op: "setEffectParams"; layer: LayerTarget; effect: EffectTarget; params: EffectParamValue[] }
  // Replaces every key of the parameter with exactly these keys.
  | {
      op: "setEffectKeys";
      layer: LayerTarget;
      effect: EffectTarget;
      param: string;
      keys: EffectKey[];
    }
  | { op: "removeEffect"; layer: LayerTarget; effect: EffectTarget }
  | { op: "setEffectEnabled"; layer: LayerTarget; effect: EffectTarget; enabled: boolean }
  // Final one-based index among the layer's effects at that operation.
  | { op: "setEffectOrder"; layer: LayerTarget; effect: EffectTarget; index: number }
  | {
      op: "applyPreset";
      layer: LayerTarget;
      file: string;
      keep: string[] | null;
      expressions: boolean;
      effectRef: string | null;
      name: string | null;
      params: EffectParamValue[];
    }
  | {
      op: "setExpression";
      layer: LayerTarget;
      effect: EffectTarget | null;
      property: PropertyPath | string;
      expression: string | null;
    }
  | {
      op: "setShapeExpression";
      layer: LayerTarget;
      vector: VectorPath;
      property: string;
      expression: string | null;
    }
  | {
      op: "setMaskExpression";
      layer: LayerTarget;
      mask: MaskTarget;
      property: MaskKeyProperty;
      expression: string | null;
    }
  | { op: "setBlendMode"; layer: LayerTarget; mode: BlendMode }
  // The video switch; hidden layers still serve as mattes and effect layer inputs.
  | { op: "setLayerEnabled"; layer: LayerTarget; enabled: boolean }
  // Guide layer switch; guide layers never render in parent comps or the render queue.
  | { op: "setGuideLayer"; layer: LayerTarget; guide: boolean }
  // Stage 17 item 9: nonempty layer switches patch (unlock-first / lock-last).
  | { op: "setLayerSwitches"; layer: LayerTarget; switches: LayerSwitchesPatch }
  | { op: "setTrackMatte"; layer: LayerTarget; matte: LayerTarget; type: MatteType }
  | { op: "setTrackMatte"; layer: LayerTarget; matte: null; type: null }
  | { op: "setLayerStyle"; layer: LayerTarget; style: LayerStyleName; params: LayerStyleParams }
  | { op: "addMarkers"; target: MarkerTarget; markers: BatchMarker[]; replaceOwned: boolean }
  | { op: "removeOwnedMarkers"; target: MarkerTarget }
  | {
      op: "ownerAction";
      action: string;
      targets: LayerTarget[];
      ref: string | null;
      name: string | null;
      params: Record<string, OwnerActionParamValue>;
    }
  | {
      op: "copyAnimation";
      from: CopyLayerTarget;
      to: CopyDestinations;
      properties: string[];
      timing: boolean;
      expressions: boolean;
    }
  | {
      op: "copyEffects";
      from: CopyLayerTarget;
      to: CopyDestinations;
      effects: (number | string)[] | null;
      keys: boolean;
      replace: boolean;
    }
  | {
      op: "recolor";
      map: RecolorEntry[];
      comps: number[] | null;
      skipComps: number[] | null;
      layers: CopyLayerTarget[] | null;
    }
  | {
      op: "fitFont";
      layers: LayerTarget[];
      font: string;
      keep: FitFontKeepMode;
      respace: boolean;
      frame: number;
    }
  | { op: "addMask"; layer: LayerTarget; ref: string | null; mask: MaskSpec }
  | { op: "setMask"; layer: LayerTarget; mask: MaskTarget; patch: MaskPatch }
  | {
      op: "setMaskKeys";
      layer: LayerTarget;
      mask: MaskTarget;
      property: MaskKeyProperty;
      keys: BatchMaskKey[];
    }
  | { op: "removeMask"; layer: LayerTarget; mask: MaskTarget }
  // Stage 17 item 5 (D28): text animators, Source Text keys, per-range styles.
  | {
      op: "addTextAnimator";
      layer: LayerTarget;
      ref: string | null;
      name: string | null;
      properties: TextAnimatorProperties;
      selector: TextSelectorPatch | TextExpressionSelector | null;
    }
  | { op: "removeTextAnimator"; layer: LayerTarget; animator: AnimatorTarget }
  | {
      op: "setTextAnimatorSelector";
      layer: LayerTarget;
      animator: AnimatorTarget;
      selector: number;
      patch: TextSelectorPatch;
    }
  | { op: "setTextKeys"; layer: LayerTarget; keys: BatchTextKey[] }
  | {
      op: "setTextRangeStyle";
      layer: LayerTarget;
      start: number;
      length: number;
      style: TextStylePatch;
    }
  | {
      op: "align";
      layers: LayerTarget[];
      to: AlignTarget;
      x: AlignX | null;
      y: AlignY | null;
      frame: number;
    }
  | {
      op: "distribute";
      layers: LayerTarget[];
      axis: LayoutAxis;
      by: DistributeBy;
      frame: number;
    }
  | { op: "createFolder"; ref: string; name: string; parent: FolderTarget }
  | { op: "moveItems"; items: ProjectItemTarget[]; to: FolderTarget }
  | { op: "renameItem"; item: ProjectItemTarget; name: string; expressions?: "keep" }
  | {
      op: "importFile";
      ref: string;
      file: string;
      as: ImportAs;
      sequence: boolean;
      frameRate: number | null;
      folder: FolderTarget | null;
    }
  | {
      op: "placeItem";
      ref: string;
      item: ProjectItemTarget;
      comp: ProjectItemTarget | null;
      name: string | null;
      position: Pair | null;
      startFrame: number;
      above: LayerTarget | null;
    }
  | { op: "copyLayers"; layers: { compId: number; id: number }[]; comp: ProjectItemTarget }
  | { op: "duplicateComp"; ref: string; comp: { id: number }; name: string | null; nested: boolean }
  | { op: "replaceSource"; layer: LayerTarget; item: { id: number } }
  | { op: "replaceFootage"; item: ProjectItemTarget; file: string; sequence: boolean };
export type ImportAs = (typeof BATCH_CONTRACT.importFile.asValues)[number];
export type FootageKind =
  "video" | "audio" | "still" | "sequence" | "vector" | "missing" | "placeholder";
export type AlignTarget = (typeof BATCH_CONTRACT.layout.alignTargets)[number];
export type AlignX = (typeof BATCH_CONTRACT.layout.alignX)[number];
export type AlignY = (typeof BATCH_CONTRACT.layout.alignY)[number];
export type LayoutAxis = (typeof BATCH_CONTRACT.layout.axes)[number];
export type DistributeBy = (typeof BATCH_CONTRACT.layout.distributeBy)[number];
export type ProjectItemType = (typeof BATCH_CONTRACT.projectHousekeeping.itemTypes)[number];
export type ProjectItemTarget = { id: number } | { ref: string };
export type FolderTarget = ProjectItemTarget | { root: true };
export type MaskMode = keyof typeof BATCH_CONTRACT.masks.modes;
export type MaskKeyProperty = "path" | "feather" | "opacity" | "expansion";
export type MaskTarget = { index: number } | { ref: string };
export interface MaskBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface MaskPath {
  vertices: Pair[];
  inTangents?: Pair[];
  outTangents?: Pair[];
  closed: boolean;
}
export type MaskShape = { rect: MaskBox } | { ellipse: MaskBox } | { path: MaskPath };
export interface MaskSpec {
  shape: MaskShape;
  mode?: MaskMode;
  inverted?: boolean;
  feather?: Pair;
  expansion?: number;
  opacity?: number;
  name?: string;
}
export type MaskPatch = Partial<MaskSpec>;
export type MaskKeyValue = MaskShape | Pair | number;
export interface BatchMaskKey {
  frame: number;
  value: MaskKeyValue;
  ease: NamedEase;
}
export type AutoOrientMode = keyof typeof BATCH_CONTRACT.autoOrient;
export type BlendMode = keyof typeof BATCH_CONTRACT.blendModes;
export type MatteType = keyof typeof BATCH_CONTRACT.matteTypes;
// Stage 17 item 3 (D24): comp work area in comp frames at the post-patch fps.
export interface CompWorkArea {
  startFrame: number;
  endFrame: number;
}
export interface BatchCompPatch {
  size?: Pair;
  pixelAspect?: number;
  frameRate?: number;
  durationFrames?: number;
  background?: Rgb;
  workArea?: CompWorkArea;
  motionBlur?: boolean;
  shutterAngle?: number;
  shutterPhase?: number;
}
export type LayerQuality = keyof typeof BATCH_CONTRACT.layerQualities;
export interface LayerSwitchesPatch {
  motionBlur?: boolean;
  shy?: boolean;
  locked?: boolean;
  solo?: boolean;
  collapseTransformation?: boolean;
  threeD?: boolean;
  adjustmentLayer?: boolean;
  quality?: LayerQuality;
  label?: number;
}
export type StrokeLineCap = keyof typeof BATCH_CONTRACT.strokeLineCaps;
export type StrokeLineJoin = keyof typeof BATCH_CONTRACT.strokeLineJoins;
export type GradientType = keyof typeof BATCH_CONTRACT.gradientTypes;
export type GradientKind = "fill" | "stroke";
export type GradientKeyEase = "linear" | "hold" | "ease" | "easeIn" | "easeOut";
export interface GradientNumberKey {
  frame: number;
  value: number;
  ease: GradientKeyEase;
}
export interface GradientPairKey {
  frame: number;
  value: Pair;
  ease: GradientKeyEase;
}
export interface GradientPatch {
  type?: GradientType;
  start?: Pair | GradientPairKey[];
  end?: Pair | GradientPairKey[];
  highlightLength?: number | GradientNumberKey[];
  highlightAngle?: number | GradientNumberKey[];
  opacity?: number | GradientNumberKey[];
  width?: number | GradientNumberKey[];
  lineCap?: StrokeLineCap;
  lineJoin?: StrokeLineJoin;
  miterLimit?: number;
}
export type LayerStyleName = keyof typeof BATCH_CONTRACT.layerStyles.writable;
export type LayerStyleStrokePosition = keyof typeof BATCH_CONTRACT.layerStyles.strokePositions;
export interface LayerStyleParams {
  enabled?: boolean;
  size?: number;
  color?: Rgb;
  position?: LayerStyleStrokePosition;
  opacity?: number;
  angle?: number;
  distance?: number;
  choke?: number;
  spread?: number;
  noise?: number;
  depth?: number;
  softness?: number;
  highlightOpacity?: number;
  shadowOpacity?: number;
  scale?: number;
  reverse?: boolean;
}
export interface HostBatch {
  schemaVersion: 1;
  taskId: string;
  summary: string;
  // null scopes the batch to the project: only createComp, fenced by inspectProject.
  compId: number | null;
  expectRevision: string;
  operations: BatchOperation[];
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
function number(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}
function integer(value: unknown, min: number): value is number {
  return number(value, min, Number.MAX_SAFE_INTEGER) && Number.isInteger(value);
}
function vector(value: unknown, dimensions: number, min: number, max: number): boolean {
  return (
    Array.isArray(value) &&
    value.length === dimensions &&
    Array.from(value).every((item) => number(item, min, max))
  );
}
// Spatial tangents: [x, y], or [x, y, z] on 3D layers.
function tangent(value: unknown, min: number, max: number): boolean {
  return vector(value, 2, min, max) || vector(value, 3, min, max);
}
function text(value: unknown, max: number): value is string {
  return (
    typeof value === "string" && value.length >= 1 && value.length <= max && !/[\x00]/.test(value)
  );
}
export function itemNameValid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= BATCH_CONTRACT.projectHousekeeping.nameMax &&
    !/[\x00-\x1f\x7f]/.test(value)
  );
}
function ref(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value) &&
    !["constructor", "prototype", "__proto__"].includes(value)
  );
}
export type PropertySpec =
  | (typeof BATCH_CONTRACT.properties)[number]
  | (typeof BATCH_CONTRACT.separatedProperties)[number]
  | (typeof BATCH_CONTRACT.threeDProperties)[number]
  | (typeof BATCH_CONTRACT.optionProperties)[number];
export function propertySpec(path: unknown): PropertySpec | undefined {
  if (!Array.isArray(path) || path.length !== 2) return undefined;
  return (
    BATCH_CONTRACT.properties.find(
      (spec) => spec.path[0] === path[0] && spec.path[1] === path[1]
    ) ??
    BATCH_CONTRACT.separatedProperties.find(
      (spec) => spec.path[0] === path[0] && spec.path[1] === path[1]
    ) ??
    BATCH_CONTRACT.threeDProperties.find(
      (spec) => spec.path[0] === path[0] && spec.path[1] === path[1]
    ) ??
    BATCH_CONTRACT.optionProperties.find(
      (spec) => spec.path[0] === path[0] && spec.path[1] === path[1]
    )
  );
}
// The option table entry for a matchName path, when it is one. Both path
// parts compare: "ADBE Casts Shadows" exists in the light and material groups.
export function optionSpec(
  path: unknown
): (typeof BATCH_CONTRACT.optionProperties)[number] | undefined {
  const spec = propertySpec(path);
  return spec !== undefined && "on" in spec ? spec : undefined;
}
function valueMatches(value: unknown, spec: PropertySpec): boolean {
  return spec.dimensions === 1
    ? number(value, spec.min, spec.max)
    : vector(value, spec.dimensions, spec.min, spec.max) ||
        ("threeDDimensions" in spec && vector(value, spec.threeDDimensions, spec.min, spec.max));
}
// Whether an operation may edit a camera or light. path: the matchName path of
// a transform property operation, undefined for every other operation. Option
// paths pass only when the option belongs to cameras or lights (material
// options refuse here); the camera-vs-light kind check runs where the layer
// kind is known (core validator, host preflight).
export function cameraLightEditAllowed(op: string, path?: readonly string[]): boolean {
  const { operations, propertyOperations, hiddenProperties } = BATCH_CONTRACT.cameraLight;
  if ((operations as readonly string[]).includes(op)) return true;
  if (path === undefined || !(propertyOperations as readonly string[]).includes(op)) return false;
  if ((hiddenProperties as readonly string[]).includes(path[1]!)) return false;
  const spec = propertySpec(path);
  if (spec === undefined) return false;
  return !("on" in spec) || spec.on === "camera" || spec.on === "light";
}
// Whether AE hides a transform property on this camera or light.
export function transformHidden(
  layer: { lightType: string | null; oneNode: boolean | null },
  path: readonly string[]
): boolean {
  const hidden: Record<string, readonly string[]> = BATCH_CONTRACT.hiddenTransforms;
  const list = hidden[layer.oneNode === true ? "oneNode" : (layer.lightType ?? "")];
  return path[0] === "ADBE Transform Group" && list !== undefined && list.includes(path[1]!);
}
// Transform properties AE only offers on 3D layers, cameras and lights.
export function threeDOnly(path: readonly string[]): boolean {
  return (
    path[1] === "ADBE Position_2" ||
    BATCH_CONTRACT.threeDProperties.some((spec) => spec.path[1] === path[1])
  );
}
// Refusal text when transform values or spatial tangents do not have the
// layer's own length, or undefined.
export function valueLengthProblem(
  path: readonly string[],
  values: readonly unknown[],
  tangents: readonly unknown[],
  threeD: boolean
): string | undefined {
  const spec = propertySpec(path);
  if (!spec || !("threeDDimensions" in spec)) return undefined;
  const length = threeD ? spec.threeDDimensions : spec.dimensions;
  const name = path[1]!.replace("ADBE ", "").toLowerCase();
  if (values.some((value) => !Array.isArray(value) || value.length !== length))
    return threeD
      ? `The layer is 3D: its ${name} values are [x, y, z] (ae_inspect_layers shows the current ones).`
      : `The layer is 2D: its ${name} values are [x, y].`;
  if (!threeD && tangents.some((tangent) => Array.isArray(tangent) && tangent.length !== 2))
    return "The layer is 2D: its key tangents are [x, y].";
  return undefined;
}
export function presetFile(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) return false;
  const { presets } = BATCH_CONTRACT;
  if (value.startsWith(presets.generated)) return new RegExp(presets.generatedPattern).test(value);
  if (value.length > presets.maxPath || !value.toLowerCase().endsWith(presets.extension))
    return false;
  if (/^[A-Za-z]:[\\/]/.test(value)) {
    const rest = value.slice(2);
    return (
      !/[<>"|?*%\u0000-\u001f]/.test(rest) &&
      !rest.includes(":") &&
      !rest.split(/[\\/]/).some((part) => part === ".." || part === ".")
    );
  }
  if (value.startsWith("/")) {
    return (
      !value.includes("//") &&
      !/[\\%\u0000-\u001f]/.test(value) &&
      !value.split("/").some((part) => part === ".." || part === ".")
    );
  }
  return false;
}
// The panel keeps pasted reference pictures here (in the temp folder) for a day.
// AE links to a file instead of copying it, so a project must not use one.
export const PASTED_IMAGE_FOLDER = "ae-motion-agent-refs";
export function pastedImagePath(value: unknown): boolean {
  return (
    typeof value === "string" && value.toLowerCase().split(/[\\/]/).includes(PASTED_IMAGE_FOLDER)
  );
}
export function imageFile(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= BATCH_CONTRACT.imageFile.maxLength &&
    new RegExp(BATCH_CONTRACT.imageFile.pattern, "i").test(value) &&
    !value.split(/[\\/]/).some((part) => part === ".." || part === ".")
  );
}
export function importFilePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= BATCH_CONTRACT.importFile.maxLength &&
    new RegExp(BATCH_CONTRACT.importFile.pattern, "i").test(value) &&
    !value.split(/[\\/]/).some((part) => part === ".." || part === ".")
  );
}
export function importFileExtension(filePath: string): string {
  const dot = filePath.lastIndexOf(".");
  return dot >= 0 ? filePath.slice(dot + 1).toLowerCase() : "";
}
// The whitelist class of an extension ("" when not whitelisted).
export function importExtensionClass(ext: string): "video" | "audio" | "image" | "vector" | "" {
  const lower = ext.toLowerCase();
  for (const klass of ["video", "audio", "image", "vector"] as const)
    if ((IMPORT_FILE_EXTENSIONS[klass] as readonly string[]).includes(lower)) return klass;
  return "";
}
// D34 review: replaceFootage refuses a kind change — a video item may not be
// replaced by an audio-only file or vice versa, and a still/sequence image may
// not be replaced by a video.
export function footageKindChangeRefused(currentExt: string, newExt: string): boolean {
  const before = importExtensionClass(currentExt);
  const after = importExtensionClass(newExt);
  if (before === "video" && after === "audio") return true;
  if (before === "audio" && after === "video") return true;
  if (before === "image" && after === "video") return true;
  return false;
}
// Field report 2: the createShape path geometry refusal states the expected
// form and, when easy to tell, the part that failed. null when the geometry is
// valid. The ES3 host (batch.jsx shapeGeometryProblemText) mirrors this text
// exactly; both read the same contract bounds.
export function shapeGeometryProblem(value: unknown): string | null {
  const bound = BATCH_CONTRACT.geometryCoordinate,
    max = BATCH_CONTRACT.limits.pathVertices,
    prefix = "Invalid geometry for createShape. ",
    expected =
      "Expected {vertices, inTangents, outTangents, closed} with 2-" +
      max +
      " numeric [x, y] points (at least 3 when closed), inTangents and outTangents " +
      "arrays as long as vertices, and coordinates within +/-" +
      bound;
  if (!record(value) || !exact(value, ["vertices", "inTangents", "outTangents", "closed"]))
    return prefix + expected + "; the value is not an object with exactly those four fields";
  if (typeof value.closed !== "boolean") return prefix + expected + "; closed is not true or false";
  const vertices = value.vertices,
    min = value.closed ? 3 : 2;
  if (!Array.isArray(vertices)) return prefix + expected + "; vertices is not an array";
  if (vertices.length < min)
    return (
      prefix +
      expected +
      "; vertices has " +
      vertices.length +
      " points, at least " +
      min +
      " required"
    );
  if (vertices.length > max)
    return (
      prefix +
      expected +
      "; vertices has " +
      vertices.length +
      " points, at most " +
      max +
      " allowed"
    );
  for (const key of ["inTangents", "outTangents"] as const) {
    const points = value[key];
    if (!Array.isArray(points) || points.length !== vertices.length)
      return (
        prefix +
        expected +
        "; " +
        key +
        " has " +
        (Array.isArray(points) ? points.length : "no") +
        " points but vertices has " +
        vertices.length
      );
  }
  for (const key of ["vertices", "inTangents", "outTangents"] as const) {
    const points = value[key] as unknown[];
    for (let i = 0; i < points.length; i += 1)
      if (!vector(points[i], 2, -bound, bound))
        return (
          prefix + expected + "; " + key + "[" + i + "] is not a numeric [x, y] within +/-" + bound
        );
  }
  return null;
}
function field(value: unknown, kind: string): boolean {
  switch (kind) {
    case "ref":
      return ref(value);
    case "name":
      return text(value, 256);
    case "itemName":
      return itemNameValid(value);
    case "optionalName":
      return value === null || text(value, 256);
    case "optionalExpressionsKeep":
      // rename/renameItem expressions: absent, or the only allowed value "keep".
      return value === undefined || value === "keep";
    case "text":
      return text(value, BATCH_CONTRACT.limits.textLength);
    case "replacementText":
      return (
        typeof value === "string" &&
        value.length <= BATCH_CONTRACT.limits.textLength &&
        !value.includes("\0")
      );
    case "index":
      return integer(value, 1);
    case "pair":
      return vector(value, 2, -100000, 100000);
    case "optionalPair":
      return value === null || vector(value, 2, -100000, 100000);
    case "optionalVector3":
      return value === null || vector(value, 3, -100000, 100000);
    case "optionalCameraZoom":
      return value === null || number(value, 1, 1000000);
    case "optionalBoolean":
      return value === null || typeof value === "boolean";
    case "lightType":
      return typeof value === "string" && own(BATCH_CONTRACT.lightTypes, value);
    case "optionalIntensity":
      return value === null || number(value, -100000, 100000);
    case "optionalRgb":
      return value === null || vector(value, 3, 0, 1);
    case "optionalCopyLayer":
      return value === null || copyLayerField(value);
    case "size":
      return vector(value, 2, 1, 32000);
    case "solidSize":
      return vector(value, 2, 4, 30000) && (value as number[]).every(Number.isInteger);
    case "rgb":
      return vector(value, 3, 0, 1);
    case "shape":
      return typeof value === "string" && own(BATCH_CONTRACT.shapeFields, value);
    case "polygonPoints":
      return integer(value, 3) && value <= BATCH_CONTRACT.limits.polygonPoints;
    case "radius":
      return number(value, 1, BATCH_CONTRACT.geometryCoordinate);
    case "starRoundness":
      return number(value, 0, BATCH_CONTRACT.shapeGeometry.roundnessPercentMax);
    case "shapeAngle":
      return number(value, -BATCH_CONTRACT.shapeAngle, BATCH_CONTRACT.shapeAngle);
    case "fillRule":
      return typeof value === "string" && own(BATCH_CONTRACT.fillRules, value);
    case "shapeGeometryPatch":
      return record(value) && Object.keys(value).length > 0;
    case "gradientPatch":
      return record(value) && Object.keys(value).length > 0;
    case "geometry":
      return shapeGeometryProblem(value) === null;
    case "style":
      return record(value) && textStyleFieldsValid(value, true);
    case "timingPatch":
      return (
        record(value) &&
        Object.keys(value).length > 0 &&
        Object.keys(value).every(
          (key) =>
            ["inFrame", "outFrame", "startFrame"].includes(key) &&
            integer(value[key], -Number.MAX_SAFE_INTEGER)
        )
      );
    case "vectorPath":
    case "groupPath":
      return (
        Array.isArray(value) &&
        value.length >= (kind === "vectorPath" ? 1 : 0) &&
        value.length <= BATCH_CONTRACT.limits.vectorDepth - (kind === "vectorPath" ? 0 : 1) &&
        Array.from(value).every(
          (index) => integer(index, 1) && index <= BATCH_CONTRACT.limits.vectorItems
        )
      );
    case "compSize":
      return vector(value, 2, 4, 30000) && (value as number[]).every(Number.isInteger);
    case "compPatch":
      return compPatchValid(value);
    case "frameRate":
      return number(value, 1, 999);
    case "pixelAspect":
      return number(value, 0.01, 100);
    case "layers":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.limits.createdLayers * 10 &&
        Array.from(value).every((target) => field(target, "layer")) &&
        new Set(
          Array.from(value).map((target) =>
            "id" in target ? "id:" + target.id : "ref:" + target.ref
          )
        ).size === value.length
      );
    case "fillPatch":
    case "strokePatch":
    case "fillStyle":
    case "strokeStyle":
      return paint(value, kind);
    case "roundness":
      return number(value, 0, BATCH_CONTRACT.geometryCoordinate);
    case "trimPatch":
      return trimPatch(value);
    case "shapeModifierType":
      return typeof value === "string" && own(BATCH_CONTRACT.shapeModifiers.types, value);
    case "shapeModifierParams":
      return shapeModifierParamsShallow(value);
    case "stylePatch":
      return record(value) && textStyleFieldsValid(value, false);
    case "layer":
    case "projectItem":
      return (
        record(value) &&
        ((exact(value, ["id"]) && integer(value.id, 1)) ||
          (exact(value, ["ref"]) && ref(value.ref)))
      );
    case "folderTarget":
      return (
        field(value, "projectItem") ||
        (record(value) && exact(value, ["root"]) && value.root === true)
      );
    case "projectItems":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.limits.moveItems &&
        Array.from(value).every((item) => field(item, "projectItem"))
      );
    case "parent":
    case "optionalLayer":
      return value === null || field(value, "layer");
    case "markerTarget":
      return (
        record(value) &&
        ((exact(value, ["comp"]) && value.comp === true) ||
          (exact(value, ["layer"]) && field(value.layer, "layer")))
      );
    case "markers":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.markers.perOperation &&
        Array.from(value).every(
          (marker) =>
            record(marker) &&
            exact(marker, ["frame", "comment", "duration", "label"]) &&
            integer(marker.frame, 0) &&
            typeof marker.comment === "string" &&
            marker.comment.length <= BATCH_CONTRACT.markers.commentLength &&
            !marker.comment.includes("\0") &&
            integer(marker.duration, 0) &&
            number(marker.label, 0, BATCH_CONTRACT.markers.labels) &&
            Number.isInteger(marker.label)
        )
      );
    case "blendMode":
      return typeof value === "string" && own(BATCH_CONTRACT.blendModes, value);
    case "matteType":
      return value === null || (typeof value === "string" && own(BATCH_CONTRACT.matteTypes, value));
    case "layerSwitches":
      return (
        record(value) &&
        Object.keys(value).length > 0 &&
        Object.keys(value).every((key) =>
          (BATCH_CONTRACT.layerSwitches.fields as readonly string[]).includes(key)
        ) &&
        (!own(value, "motionBlur") || typeof value.motionBlur === "boolean") &&
        (!own(value, "shy") || typeof value.shy === "boolean") &&
        (!own(value, "locked") || typeof value.locked === "boolean") &&
        (!own(value, "solo") || typeof value.solo === "boolean") &&
        (!own(value, "collapseTransformation") ||
          typeof value.collapseTransformation === "boolean") &&
        (!own(value, "adjustmentLayer") || typeof value.adjustmentLayer === "boolean") &&
        (!own(value, "threeD") || typeof value.threeD === "boolean") &&
        (!own(value, "quality") ||
          (typeof value.quality === "string" &&
            own(BATCH_CONTRACT.layerQualities, value.quality))) &&
        (!own(value, "label") ||
          (integer(value.label, 0) && value.label <= BATCH_CONTRACT.layerSwitches.labelMax))
      );
    case "path":
      return propertySpec(value) !== undefined;
    case "value":
      return (
        number(value, -1000000, 1000000) ||
        vector(value, 2, -1000000, 1000000) ||
        vector(value, 3, -1000000, 1000000)
      );
    case "keys":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.limits.keys &&
        Array.from(value).every(
          (key, i) =>
            record(key) &&
            exact(
              key,
              key.interpolation === "bezier"
                ? [
                    "frame",
                    "value",
                    "interpolation",
                    "inInterpolation",
                    "outInterpolation",
                    "incoming",
                    "outgoing"
                  ]
                : ["frame", "value", "interpolation"],
              // D27: optional per-key spatial interpolation fields.
              ["spatial", "inTangent", "outTangent"]
            ) &&
            integer(key.frame, 0) &&
            field(key.value, "value") &&
            (key.interpolation === "linear" ||
              key.interpolation === "hold" ||
              (key.interpolation === "bezier" &&
                (key.inInterpolation === "linear" || key.inInterpolation === "bezier") &&
                (key.outInterpolation === "linear" || key.outInterpolation === "bezier") &&
                temporalArray(key.incoming) &&
                temporalArray(key.outgoing))) &&
            (!own(key, "spatial") ||
              (BATCH_CONTRACT.spatialModes as readonly string[]).includes(key.spatial as string)) &&
            (!own(key, "inTangent") || tangent(key.inTangent, -100000, 100000)) &&
            (!own(key, "outTangent") || tangent(key.outTangent, -100000, 100000)) &&
            (i === 0 || key.frame > value[i - 1].frame)
        )
      );
    // D27: one key's ease without frame/value (the setKeyEase payload).
    case "batchEase": {
      if (!record(value)) return false;
      if (value.interpolation === "linear" || value.interpolation === "hold")
        return exact(value, ["interpolation"]);
      return (
        value.interpolation === "bezier" &&
        exact(value, [
          "interpolation",
          "inInterpolation",
          "outInterpolation",
          "incoming",
          "outgoing"
        ]) &&
        (value.inInterpolation === "linear" || value.inInterpolation === "bezier") &&
        (value.outInterpolation === "linear" || value.outInterpolation === "bezier") &&
        temporalArray(value.incoming) &&
        temporalArray(value.outgoing)
      );
    }
    // D27: setKeyEase frames — null (every key) or a strictly ascending list.
    case "keyEaseFrames":
      return value === null || field(value, "frames");
    case "autoOrientMode":
      return typeof value === "string" && own(BATCH_CONTRACT.autoOrient, value);
    case "imageFile":
      return imageFile(value);
    case "importFile":
      return importFilePath(value);
    case "importAs":
      return (
        typeof value === "string" &&
        (BATCH_CONTRACT.importFile.asValues as readonly string[]).includes(value)
      );
    case "importFrameRate":
      return (
        value === null ||
        number(
          value,
          BATCH_CONTRACT.importFile.frameRateMin,
          BATCH_CONTRACT.importFile.frameRateMax
        )
      );
    case "optionalFolderTarget":
      return value === null || field(value, "folderTarget");
    case "optionalProjectItem":
      return value === null || field(value, "projectItem");
    case "optionalPosition":
      return value === null || field(value, "pair");
    case "projectItemId":
      return record(value) && exact(value, ["id"]) && integer(value.id, 1);
    case "fitSize":
      return (
        vector(value, 2, 0, 32000) &&
        ((value as number[])[0] === 0) === ((value as number[])[1] === 0)
      );
    case "frameOffset":
      return integer(value, -Number.MAX_SAFE_INTEGER) && value !== 0;
    case "frame":
      return integer(value, 0);
    case "parentKeep":
      return value === "world" || value === "values";
    case "signedFrame":
      return integer(value, -Number.MAX_SAFE_INTEGER);
    case "timeFactor":
      return (
        number(value, BATCH_CONTRACT.timeFactor.min, BATCH_CONTRACT.timeFactor.max) && value !== 1
      );
    case "timeStretch":
      return (
        number(value, BATCH_CONTRACT.timeOps.stretchMin, BATCH_CONTRACT.timeOps.stretchMax) ||
        number(value, -BATCH_CONTRACT.timeOps.stretchMax, -BATCH_CONTRACT.timeOps.stretchMin)
      );
    case "timeRemapKeys":
      return (
        value === null ||
        (Array.isArray(value) &&
          value.length >= 1 &&
          value.length <= BATCH_CONTRACT.limits.keys &&
          Array.from(value).every(
            (key, i) =>
              record(key) &&
              exact(key, ["frame", "sourceFrame", "interpolation"]) &&
              integer(key.frame, 0) &&
              integer(key.sourceFrame, 0) &&
              typeof key.interpolation === "string" &&
              (BATCH_CONTRACT.timeOps.interpolations as readonly string[]).includes(
                key.interpolation
              ) &&
              (i === 0 || key.frame > (value[i - 1] as { frame: number }).frame)
          ))
      );
    case "boolean":
      return typeof value === "boolean";
    case "effectMatchName":
      return typeof value === "string" && BATCH_CONTRACT.effects.matchNames.includes(value);
    case "effectRef":
      return value === null || ref(value);
    case "effectName":
      return value === null || text(value, 256);
    case "paramMatchName":
      return text(value, 256);
    case "effectTarget":
      return (
        record(value) &&
        ((exact(value, ["ref"]) && ref(value.ref)) ||
          (exact(value, ["index", "matchName"]) &&
            integer(value.index, 1) &&
            value.index <= BATCH_CONTRACT.limits.inspectEffects &&
            text(value.matchName, 256)))
      );
    case "effectParams":
    case "effectParamPatch":
      return (
        Array.isArray(value) &&
        value.length >= (kind === "effectParams" ? 0 : 1) &&
        value.length <= BATCH_CONTRACT.limits.effectParams &&
        Array.from(value).every(
          (entry) =>
            record(entry) &&
            exact(entry, ["param", "value"]) &&
            text(entry.param, 256) &&
            effectValue(entry.value)
        ) &&
        new Set(Array.from(value).map((entry) => entry.param)).size === value.length
      );
    case "effectKeys":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.limits.keys &&
        Array.from(value).every(
          (key, i) =>
            record(key) &&
            exact(
              key,
              key.ease === "custom"
                ? ["frame", "value", "ease", "incoming", "outgoing"]
                : ["frame", "value", "ease"]
            ) &&
            integer(key.frame, 0) &&
            effectValue(key.value) &&
            key.value !== null &&
            !(record(key.value) && !Array.isArray(key.value)) &&
            (key.ease === "custom"
              ? // D27: custom eases on effect keys carry one descriptor per
                // side; the host replicates it across AE's per-key ease length.
                temporalArray(key.incoming) &&
                temporalArray(key.outgoing) &&
                key.incoming.length === 1 &&
                key.outgoing.length === 1 &&
                (i > 0 || key.incoming.every((ease) => ease.speed === 0)) &&
                (i < value.length - 1 || key.outgoing.every((ease) => ease.speed === 0))
              : ["linear", "hold", "ease", "easeIn", "easeOut"].includes(key.ease as string)) &&
            (i === 0 || key.frame > value[i - 1].frame)
        )
      );
    case "frames":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.limits.keys &&
        Array.from(value).every(
          (frame, i) => integer(frame, 0) && (i === 0 || frame > value[i - 1])
        )
      );
    case "actionId":
      return typeof value === "string" && /^[a-z][a-z0-9_.-]{0,63}$/.test(value);
    case "optionalRef":
      return value === null || ref(value);
    case "ownerActionParams":
      return (
        record(value) &&
        Object.keys(value).length <= 32 &&
        Object.values(value).every(
          (entry) =>
            (typeof entry === "number" && Number.isFinite(entry)) ||
            typeof entry === "boolean" ||
            (typeof entry === "string" && !entry.includes("\0") && entry.length <= 256)
        )
      );
    case "layerStyleName":
      return typeof value === "string" && own(BATCH_CONTRACT.layerStyles.writable, value);
    case "layerStyleParams":
      return record(value) && Object.keys(value).length > 0;
    case "copyLayer":
      return copyLayerField(value);
    case "copyTargets":
      return copyTargetsField(value);
    case "copyProperties":
      return copyPropertiesField(value);
    case "presetFile":
      return presetFile(value);
    case "presetKeep":
      return (
        value === null ||
        (Array.isArray(value) &&
          value.length >= 1 &&
          value.length <= BATCH_CONTRACT.presets.maxKeep &&
          new Set(value).size === value.length &&
          value.every(
            (entry) =>
              typeof entry === "string" && BATCH_CONTRACT.effects.matchNames.includes(entry)
          ))
      );
    case "expressionEffect":
      return value === null || field(value, "effectTarget");
    case "sourceLayers":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.copyLimits.maxTargets &&
        value.every((item) => copyLayerField(item) && "compId" in item) &&
        new Set(value.map((item) => item.id)).size === value.length
      );
    case "shapeField":
      return typeof value === "string" && value.length > 0 && value.length <= 64;
    case "expressionProperty":
      return text(value, 256) || propertySpec(value) !== undefined;
    case "expressionText":
      return (
        value === null ||
        (typeof value === "string" &&
          value.length >= 1 &&
          value.length <= BATCH_CONTRACT.expressions.maxLength)
      );
    case "copyEffectSelectors":
      return copyEffectSelectorsField(value);
    case "recolorMap":
      return recolorMapField(value);
    case "optionalCompIds":
      return optionalCompIdsField(value);
    case "optionalRecolorLayers":
      return optionalRecolorLayersField(value);
    case "fitFontLayers":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.fitFontLimits.maxLayers &&
        Array.from(value).every((target) => field(target, "layer")) &&
        new Set(
          Array.from(value).map((target) =>
            "id" in target ? "id:" + target.id : "ref:" + target.ref
          )
        ).size === value.length
      );
    case "fitFontKeep":
      return value === "width" || value === "size";
    case "layoutLayers":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.layout.maxLayers &&
        Array.from(value).every((target) => field(target, "layer")) &&
        new Set(
          Array.from(value).map((target) =>
            "id" in target ? "id:" + target.id : "ref:" + target.ref
          )
        ).size === value.length
      );
    case "alignTarget":
      return (BATCH_CONTRACT.layout.alignTargets as readonly unknown[]).includes(value);
    case "alignX":
      return value === null || (BATCH_CONTRACT.layout.alignX as readonly unknown[]).includes(value);
    case "alignY":
      return value === null || (BATCH_CONTRACT.layout.alignY as readonly unknown[]).includes(value);
    case "layoutAxis":
      return (BATCH_CONTRACT.layout.axes as readonly unknown[]).includes(value);
    case "distributeBy":
      return (BATCH_CONTRACT.layout.distributeBy as readonly unknown[]).includes(value);
    case "maskTarget":
      return (
        record(value) &&
        ((exact(value, ["ref"]) && ref(value.ref)) ||
          (exact(value, ["index"]) &&
            integer(value.index, 1) &&
            value.index <= BATCH_CONTRACT.limits.inspectMasks))
      );
    case "maskSpec":
      return maskFieldsValid(value, true);
    case "maskPatch":
      return maskFieldsValid(value, false);
    case "maskKeyProperty":
      return (
        typeof value === "string" &&
        (BATCH_CONTRACT.masks.keyProperties as readonly string[]).includes(value)
      );
    case "maskKeys":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.limits.keys &&
        Array.from(value).every(
          (key, i) =>
            record(key) &&
            exact(key, ["frame", "value", "ease"]) &&
            integer(key.frame, 0) &&
            ["linear", "hold", "ease", "easeIn", "easeOut"].includes(key.ease as string) &&
            (i === 0 || key.frame > value[i - 1].frame)
        )
      );
    // Stage 17 item 5 (D28) text animator fields.
    case "optionalBox":
      return (
        value === null ||
        value === undefined ||
        (record(value) &&
          exact(value, ["width", "height"]) &&
          number(value.width, 1, 30000) &&
          number(value.height, 1, 30000))
      );
    case "textAnimatorProperties":
      return textAnimatorPropertiesValid(value);
    case "optionalTextSelector":
      return (
        value === null || textExpressionSelectorValid(value) || textSelectorPatchValid(value, false)
      );
    case "textSelectorPatch":
      return textSelectorPatchValid(value, true);
    case "animatorTarget":
      return (
        record(value) &&
        ((exact(value, ["ref"]) && ref(value.ref)) ||
          (exact(value, ["index"]) &&
            integer(value.index, 1) &&
            value.index <= BATCH_CONTRACT.limits.inspectTextAnimators))
      );
    case "textKeys":
      return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= BATCH_CONTRACT.limits.keys &&
        Array.from(value).every(
          (key, i) =>
            record(key) &&
            exact(key, ["frame", "text"]) &&
            integer(key.frame, 0) &&
            typeof key.text === "string" &&
            key.text.length <= BATCH_CONTRACT.limits.textLength &&
            !key.text.includes("\0") &&
            (i === 0 || key.frame > value[i - 1].frame)
        )
      );
    default:
      return false;
  }
}
// D28: shared TextDocument style field validation for createText.style (core
// font/size/fill required) and setTextStyle/setTextRangeStyle patches.
function textStyleFieldsValid(value: Record<string, unknown>, requireCore: boolean): boolean {
  const bounds = BATCH_CONTRACT.textStyleBounds;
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
  const keys = Object.keys(value);
  if (keys.length === 0) return false;
  if (!keys.every((key) => allowed.includes(key))) return false;
  if (requireCore && !(own(value, "font") && own(value, "size") && own(value, "fill")))
    return false;
  return (
    (!own(value, "font") || text(value.font, 256)) &&
    (!own(value, "size") || number(value.size, 1, 1296)) &&
    (!own(value, "fill") || vector(value.fill, 3, 0, 1)) &&
    (!own(value, "tracking") ||
      number(value.tracking, BATCH_CONTRACT.textTracking.min, BATCH_CONTRACT.textTracking.max)) &&
    (!own(value, "justify") ||
      (typeof value.justify === "string" &&
        (TEXT_JUSTIFICATIONS as readonly string[]).includes(value.justify))) &&
    (!own(value, "leading") || number(value.leading, 0, bounds.leadingMax)) &&
    (!own(value, "allCaps") || typeof value.allCaps === "boolean") &&
    (!own(value, "smallCaps") || typeof value.smallCaps === "boolean") &&
    (!own(value, "baselineShift") ||
      number(value.baselineShift, -bounds.baselineShiftBound, bounds.baselineShiftBound)) &&
    (!own(value, "applyStroke") || typeof value.applyStroke === "boolean") &&
    (!own(value, "strokeColor") || vector(value.strokeColor, 3, 0, 1)) &&
    (!own(value, "strokeWidth") || number(value.strokeWidth, 0, bounds.strokeWidthMax)) &&
    (!own(value, "strokeOverFill") || typeof value.strokeOverFill === "boolean")
  );
}
// D28: animator property patch, one entry per writable animator property.
function textAnimatorPropertiesValid(value: unknown): boolean {
  const A = BATCH_CONTRACT.textAnimators;
  if (!record(value)) return false;
  const keys = Object.keys(value);
  if (keys.length === 0 || keys.length > Object.keys(A.props).length) return false;
  if (!keys.every((key) => own(A.props, key))) return false;
  return (
    (!own(value, "opacity") || number(value.opacity, 0, A.opacityMax)) &&
    (!own(value, "position") || vector(value.position, 2, -A.positionBound, A.positionBound)) &&
    (!own(value, "scale") || vector(value.scale, 2, -A.scaleMax, A.scaleMax)) &&
    (!own(value, "rotation") || number(value.rotation, -A.rotationBound, A.rotationBound)) &&
    (!own(value, "blur") || vector(value.blur, 2, 0, A.blurMax)) &&
    (!own(value, "fillColor") || vector(value.fillColor, 3, 0, 1)) &&
    (!own(value, "tracking") || number(value.tracking, -A.trackingBound, A.trackingBound))
  );
}
function textSelectorValueValid(value: unknown): boolean {
  const A = BATCH_CONTRACT.textAnimators;
  if (number(value, -A.percentBound, A.percentBound)) return true;
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= BATCH_CONTRACT.limits.keys &&
    Array.from(value).every(
      (key, i) =>
        record(key) &&
        exact(key, ["frame", "value", "ease"]) &&
        integer(key.frame, 0) &&
        number(key.value, -A.percentBound, A.percentBound) &&
        ["linear", "hold", "ease", "easeIn", "easeOut"].includes(key.ease as string) &&
        (i === 0 || key.frame > value[i - 1].frame)
    )
  );
}
// The Expression selector form of addTextAnimator, exclusive with the range fields.
function textExpressionSelectorValid(value: unknown): boolean {
  return (
    record(value) &&
    exact(value, ["expression", "basedOn"]) &&
    typeof value.expression === "string" &&
    value.expression.length >= 1 &&
    value.expression.length <= BATCH_CONTRACT.expressions.maxLength &&
    typeof value.basedOn === "string" &&
    own(BATCH_CONTRACT.textAnimators.basedOnByName, value.basedOn)
  );
}
// D28: selector spec/patch: basedOn/shape names plus static-or-keyed
// start/end/offset percentages.
function textSelectorPatchValid(value: unknown, requireNonEmpty: boolean): boolean {
  const A = BATCH_CONTRACT.textAnimators;
  if (!record(value)) return false;
  const keys = Object.keys(value);
  if (keys.length === 0 && requireNonEmpty) return false;
  if (!keys.every((key) => ["basedOn", "shape", "start", "end", "offset"].includes(key)))
    return false;
  return (
    (!own(value, "basedOn") ||
      (typeof value.basedOn === "string" && own(A.basedOnByName, value.basedOn))) &&
    (!own(value, "shape") ||
      (typeof value.shape === "string" && own(A.shapesByName, value.shape))) &&
    (!own(value, "start") || textSelectorValueValid(value.start)) &&
    (!own(value, "end") || textSelectorValueValid(value.end)) &&
    (!own(value, "offset") || textSelectorValueValid(value.offset))
  );
}
function printableText(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= max &&
    !/[\x00-\x1f\x7f-\x9f]/.test(value)
  );
}
function maskBox(value: unknown): boolean {
  const G = BATCH_CONTRACT.geometryCoordinate;
  return (
    record(value) &&
    exact(value, ["x", "y", "width", "height"]) &&
    number(value.x, -G, G) &&
    number(value.y, -G, G) &&
    typeof value.width === "number" &&
    Number.isFinite(value.width) &&
    value.width > 0 &&
    value.width <= G * 2 &&
    (value.x as number) + value.width <= G &&
    typeof value.height === "number" &&
    Number.isFinite(value.height) &&
    value.height > 0 &&
    value.height <= G * 2 &&
    (value.y as number) + value.height <= G
  );
}
function maskPath(value: unknown): boolean {
  const G = BATCH_CONTRACT.geometryCoordinate;
  const { minVertices, maxVertices } = BATCH_CONTRACT.masks;
  if (
    !record(value) ||
    !exact(value, ["vertices", "closed"], ["inTangents", "outTangents"]) ||
    typeof value.closed !== "boolean" ||
    !Array.isArray(value.vertices) ||
    value.vertices.length < minVertices ||
    value.vertices.length > maxVertices ||
    !Array.from(value.vertices).every((point) => vector(point, 2, -G, G))
  )
    return false;
  const count = value.vertices.length;
  if (
    own(value, "inTangents") &&
    (!Array.isArray(value.inTangents) ||
      value.inTangents.length !== count ||
      !Array.from(value.inTangents).every((point) => vector(point, 2, -G, G)))
  )
    return false;
  if (
    own(value, "outTangents") &&
    (!Array.isArray(value.outTangents) ||
      value.outTangents.length !== count ||
      !Array.from(value.outTangents).every((point) => vector(point, 2, -G, G)))
  )
    return false;
  return true;
}
export function maskShapeValid(value: unknown): value is MaskShape {
  if (!record(value) || Object.keys(value).length !== 1) return false;
  if (own(value, "rect")) return maskBox(value.rect);
  if (own(value, "ellipse")) return maskBox(value.ellipse);
  if (own(value, "path")) return maskPath(value.path);
  return false;
}
export function maskShapeVertexCount(shape: MaskShape): number {
  return "path" in shape ? shape.path.vertices.length : 4;
}
export function maskShapeClosed(shape: MaskShape): boolean {
  return "path" in shape ? shape.path.closed : true;
}
export function maskKeyValueValid(property: string, value: unknown): boolean {
  const masks = BATCH_CONTRACT.masks;
  if (property === "path") return maskShapeValid(value);
  if (property === "feather") return vector(value, 2, 0, masks.featherMax);
  if (property === "opacity") return number(value, 0, masks.opacityMax);
  if (property === "expansion") return number(value, -masks.expansionBound, masks.expansionBound);
  return false;
}
export function maskFieldsValid(value: unknown, requireShape: boolean): boolean {
  const masks = BATCH_CONTRACT.masks;
  const fields = ["shape", "mode", "inverted", "feather", "expansion", "opacity", "name"];
  if (!record(value)) return false;
  const keys = Object.keys(value);
  if (requireShape ? !own(value, "shape") : keys.length === 0) return false;
  if (!keys.every((key) => fields.includes(key))) return false;
  if (own(value, "shape") && !maskShapeValid(value.shape)) return false;
  if (own(value, "mode") && !(typeof value.mode === "string" && own(masks.modes, value.mode)))
    return false;
  if (own(value, "inverted") && typeof value.inverted !== "boolean") return false;
  if (own(value, "feather") && !vector(value.feather, 2, 0, masks.featherMax)) return false;
  if (
    own(value, "expansion") &&
    !number(value.expansion, -masks.expansionBound, masks.expansionBound)
  )
    return false;
  if (own(value, "opacity") && !number(value.opacity, 0, masks.opacityMax)) return false;
  if (own(value, "name") && !printableText(value.name, masks.nameMax)) return false;
  return true;
}
// Linear-time wildcard matcher (* matches 0+ chars; all other chars are literal).
export function wildcardMatches(pattern: string, name: string): boolean {
  let p = 0,
    n = 0,
    starIdx = -1,
    matchIdx = 0;
  while (n < name.length) {
    if (p < pattern.length && pattern.charAt(p) === name.charAt(n)) {
      p += 1;
      n += 1;
    } else if (p < pattern.length && pattern.charAt(p) === "*") {
      starIdx = p;
      matchIdx = n;
      p += 1;
    } else if (starIdx !== -1) {
      p = starIdx + 1;
      matchIdx += 1;
      n = matchIdx;
    } else return false;
  }
  while (p < pattern.length && pattern.charAt(p) === "*") p += 1;
  return p === pattern.length;
}
export function wildcardCount(pattern: string): number {
  let count = 0;
  for (let i = 0; i < pattern.length; i += 1) if (pattern.charAt(i) === "*") count += 1;
  return count;
}
function copyLayerKey(target: CopyLayerTarget): string {
  if ("compId" in target) return "comp:" + target.compId + ":id:" + target.id;
  return "id" in target ? "id:" + target.id : "ref:" + target.ref;
}
function copyLayerField(value: unknown): value is CopyLayerTarget {
  return (
    record(value) &&
    ((exact(value, ["id"]) && integer(value.id, 1)) ||
      (exact(value, ["ref"]) && ref(value.ref)) ||
      (exact(value, ["compId", "id"]) && integer(value.compId, 1) && integer(value.id, 1)))
  );
}
function copyTargetsField(value: unknown): value is CopyDestinations {
  if (Array.isArray(value)) {
    if (value.length < 1) return false;
    const keys: string[] = [];
    for (const item of value) {
      if (!copyLayerField(item)) return false;
      keys.push(copyLayerKey(item));
    }
    return new Set(keys).size === keys.length;
  }
  return (
    record(value) &&
    exact(value, ["comps", "match"]) &&
    Array.isArray(value.comps) &&
    value.comps.length >= 1 &&
    Array.from(value.comps).every((c) => integer(c, 1)) &&
    new Set(value.comps).size === value.comps.length &&
    text(value.match, 256)
  );
}
export function validCopyPropertyPath(value: unknown): value is string {
  if (!text(value, 512)) return false;
  const parts = value.split("/");
  if (parts.length < 1 || parts.length > BATCH_CONTRACT.copyLimits.maxPathSegments) return false;
  return parts.every(
    (part) =>
      part.length >= 1 &&
      part.length <= 256 &&
      !["__proto__", "constructor", "prototype"].includes(part)
  );
}
function copyPropertiesField(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    Array.from(value).every(validCopyPropertyPath) &&
    new Set(value).size === value.length
  );
}
function copyEffectSelectorsField(value: unknown): value is (number | string)[] | null {
  if (value === null) return true;
  if (!Array.isArray(value) || value.length < 1) return false;
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item === "number") {
      if (!integer(item, 1) || item > BATCH_CONTRACT.limits.inspectEffects) return false;
      const key = "i:" + item;
      if (seen.has(key)) return false;
      seen.add(key);
    } else if (typeof item === "string") {
      if (!text(item, 256)) return false;
      const key = "m:" + item;
      if (seen.has(key)) return false;
      seen.add(key);
    } else return false;
  }
  return true;
}
function recolorMapField(value: unknown): value is RecolorEntry[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > BATCH_CONTRACT.recolorLimits.maxPairs
  )
    return false;
  const seen = new Set<string>();
  for (const entry of value) {
    if (
      !record(entry) ||
      !exact(entry, ["from", "to", "rgb"]) ||
      typeof entry.from !== "string" ||
      !/^#[0-9A-F]{6}$/.test(entry.from) ||
      typeof entry.to !== "string" ||
      !/^#[0-9A-F]{6}$/.test(entry.to) ||
      !vector(entry.rgb, 3, 0, 1) ||
      seen.has(entry.from)
    )
      return false;
    seen.add(entry.from);
  }
  return true;
}
function optionalCompIdsField(value: unknown): value is number[] | null {
  if (value === null) return true;
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > BATCH_CONTRACT.recolorLimits.maxComps
  )
    return false;
  return Array.from(value).every((c) => integer(c, 1)) && new Set(value).size === value.length;
}
function optionalRecolorLayersField(value: unknown): value is CopyLayerTarget[] | null {
  if (value === null) return true;
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > BATCH_CONTRACT.recolorLimits.maxLayers
  )
    return false;
  const seen = new Set<string>();
  for (const item of value) {
    if (!copyLayerField(item)) return false;
    const key = copyLayerKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}
function layerStyleParamsValid(style: LayerStyleName, params: Record<string, unknown>): boolean {
  const ls = BATCH_CONTRACT.layerStyles;
  const spec = ls.writable[style];
  const allowed = spec.fields as readonly string[];
  // Each style validates against its own native bounds (D31, probed on
  // AE 26.5), e.g. satin distance 1-250 vs dropShadow 0-30000.
  const bounds = spec.bounds as Record<string, readonly [number, number]>;
  const keys = Object.keys(params);
  if (keys.length === 0 || !keys.every((key) => allowed.includes(key))) return false;
  if (own(params, "enabled") && typeof params.enabled !== "boolean") return false;
  if (own(params, "color") && !vector(params.color, 3, 0, 1)) return false;
  if (
    own(params, "position") &&
    (typeof params.position !== "string" || !own(ls.strokePositions, params.position))
  )
    return false;
  if (own(params, "reverse") && typeof params.reverse !== "boolean") return false;
  for (const key of keys) {
    const bound = bounds[key];
    if (bound && !number(params[key], bound[0], bound[1])) return false;
  }
  return true;
}
export function effectValue(value: unknown): value is EffectValue {
  const bound = BATCH_CONTRACT.effects.valueBound;
  return (
    value === null ||
    typeof value === "boolean" ||
    number(value, -bound, bound) ||
    (typeof value === "string" && /^#[0-9A-Fa-f]{6}$/.test(value)) ||
    (Array.isArray(value) &&
      (value.length === 2 || value.length === 3) &&
      vector(value, value.length, -bound, bound)) ||
    (record(value) && exact(value, ["self"]) && value.self === true) ||
    field(value, "layer")
  );
}
function namedKeys(value: unknown, checkValue: (v: unknown) => boolean): boolean {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= BATCH_CONTRACT.limits.keys &&
    Array.from(value).every(
      (key, i) =>
        record(key) &&
        exact(key, ["frame", "value", "ease"]) &&
        integer(key.frame, 0) &&
        checkValue(key.value) &&
        ["linear", "hold", "ease", "easeIn", "easeOut"].includes(key.ease as string) &&
        (i === 0 || key.frame > value[i - 1].frame)
    )
  );
}
function trimField(value: unknown, min: number, max: number): boolean {
  return number(value, min, max) || namedKeys(value, (v) => number(v, min, max));
}
function trimPatch(value: unknown): boolean {
  return (
    record(value) &&
    Object.keys(value).length > 0 &&
    Object.keys(value).every((key) => ["start", "end", "offset"].includes(key)) &&
    (!own(value, "start") || trimField(value.start, 0, 100)) &&
    (!own(value, "end") || trimField(value.end, 0, 100)) &&
    (!own(value, "offset") ||
      trimField(value.offset, -BATCH_CONTRACT.trimOffset, BATCH_CONTRACT.trimOffset))
  );
}
// Stage 17 item 7 (D29): the structural gate for a modifier patch. Param names,
// kinds and bounds depend on the modifier type, so shapeModifierOperationProblem
// checks them per operation.
function shapeModifierParamsShallow(value: unknown): boolean {
  if (!record(value)) return false;
  return Object.keys(value).every((key) => {
    const entry = (value as Record<string, unknown>)[key];
    return (
      number(entry, -BATCH_CONTRACT.shapeAngle, BATCH_CONTRACT.shapeAngle) ||
      vector(entry, 2, -BATCH_CONTRACT.geometryCoordinate, BATCH_CONTRACT.geometryCoordinate) ||
      (typeof entry === "string" && entry.length >= 1 && entry.length <= 64) ||
      (Array.isArray(entry) &&
        namedKeys(entry, (v) => number(v, -BATCH_CONTRACT.shapeAngle, BATCH_CONTRACT.shapeAngle)))
    );
  });
}
// A dash, gap or offset slot: a static value or 1-60 named-ease keys (D20).
function dashSlot(value: unknown, min: number, max: number): boolean {
  return number(value, min, max) || namedKeys(value, (v) => number(v, min, max));
}
function strokeDashesValue(value: unknown): boolean {
  const dashes = BATCH_CONTRACT.strokeDashes;
  if (value === null) return true;
  if (!record(value) || !exact(value, ["pattern"], ["offset"])) return false;
  if (
    !Array.isArray(value.pattern) ||
    value.pattern.length < 1 ||
    value.pattern.length > dashes.pairs.length
  )
    return false;
  return (
    Array.from(value.pattern).every(
      (pair) =>
        record(pair) &&
        exact(pair, ["dash", "gap"]) &&
        dashSlot(pair.dash, 0, BATCH_CONTRACT.strokeWidth) &&
        dashSlot(pair.gap, 0, BATCH_CONTRACT.strokeWidth)
    ) &&
    (!own(value, "offset") || dashSlot(value.offset, -dashes.offsetBound, dashes.offsetBound))
  );
}
// A keyed dash slot is keyed paint: it counts as a key write for key retiming.
export function keyedDashes(dashes: StrokeDashes | null | undefined): boolean {
  if (dashes === null || dashes === undefined) return false;
  if (Array.isArray(dashes.offset)) return true;
  return dashes.pattern.some((pair) => Array.isArray(pair.dash) || Array.isArray(pair.gap));
}
// Shared stroke cap/join/miter validator reused by setStroke and setGradient (D20, D33).
export function strokeCapJoinMiterProblem(
  value: Record<string, unknown>,
  opName: string,
  index?: number
): AgentError | undefined {
  if (
    own(value, "lineCap") &&
    !(typeof value.lineCap === "string" && own(BATCH_CONTRACT.strokeLineCaps, value.lineCap))
  )
    return problem(
      "INVALID_VALUE",
      opName + ' lineCap must be "butt", "round" or "projecting".',
      index
    );
  if (
    own(value, "lineJoin") &&
    !(typeof value.lineJoin === "string" && own(BATCH_CONTRACT.strokeLineJoins, value.lineJoin))
  )
    return problem(
      "INVALID_VALUE",
      opName + ' lineJoin must be "miter", "round" or "bevel".',
      index
    );
  if (own(value, "miterLimit") && !number(value.miterLimit, 1, BATCH_CONTRACT.strokeMiterLimit))
    return problem(
      "INVALID_VALUE",
      opName + " miterLimit must be a number 1-" + BATCH_CONTRACT.strokeMiterLimit + ".",
      index
    );
  // AE hides and resets Miter Limit under non-miter joins, so pairing them is invalid.
  if (own(value, "miterLimit") && own(value, "lineJoin") && value.lineJoin !== "miter")
    return problem("INVALID_VALUE", opName + " miterLimit needs lineJoin miter.", index);
  return undefined;
}
function paint(value: unknown, kind: string): boolean {
  const stroke = kind === "strokePatch" || kind === "strokeStyle";
  const isPatch = kind === "fillPatch" || kind === "strokePatch";
  const names = stroke
    ? isPatch
      ? ["color", "colorKeys", "opacity", "width", "lineCap", "lineJoin", "miterLimit", "dashes"]
      : ["color", "opacity", "width", "lineCap", "lineJoin", "miterLimit", "dashes"]
    : isPatch
      ? ["color", "colorKeys", "opacity"]
      : ["color", "opacity"];
  const required = stroke ? ["color", "opacity", "width"] : ["color", "opacity"];
  if (!record(value)) return false;
  if (
    kind.endsWith("Style")
      ? !exact(
          value,
          required,
          names.filter((name) => !required.includes(name))
        )
      : Object.keys(value).length === 0
  )
    return false;
  if (isPatch && own(value, "color") && own(value, "colorKeys")) return false;
  if (stroke && strokeCapJoinMiterProblem(value, "setStroke") !== undefined) return false;
  return (
    Object.keys(value).every((key) => names.includes(key)) &&
    (!own(value, "color") || vector(value.color, 3, 0, 1)) &&
    (!own(value, "colorKeys") || namedKeys(value.colorKeys, (v) => vector(v, 3, 0, 1))) &&
    (!own(value, "opacity") || number(value.opacity, 0, 100)) &&
    (!own(value, "width") || number(value.width, 0, BATCH_CONTRACT.strokeWidth)) &&
    (!own(value, "dashes") || strokeDashesValue(value.dashes))
  );
}
// Speed along a path has no direction, so it is never negative.
const FALLING_PATH = "Position and anchorPoint speeds run along the path and cannot be negative.";
function fallingPath(
  ease: { incoming: TemporalEase[]; outgoing: TemporalEase[] },
  spec: object
): boolean {
  return (
    "spatial" in spec &&
    spec.spatial === true &&
    [...ease.incoming, ...ease.outgoing].some((side) => side.speed < 0)
  );
}
export function temporalArray(value: unknown): value is TemporalEase[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 3 &&
    Array.from(value).every(
      (ease) =>
        record(ease) &&
        exact(ease, ["speed", "influence"]) &&
        number(ease.speed, -BATCH_CONTRACT.easeSpeed, BATCH_CONTRACT.easeSpeed) &&
        number(ease.influence, 0.1, 100)
    )
  );
}
// Stage 17 item 3 (D24): a nonempty subset of the comp settings fields. The
// workArea <= durationFrames cross-check runs here when the patch carries its
// own durationFrames, and in the plan validator / native preflight otherwise.
export function compPatchValid(value: unknown): boolean {
  const cs = BATCH_CONTRACT.compSettings;
  if (!record(value) || Object.keys(value).length === 0) return false;
  if (!Object.keys(value).every((key) => (cs.fields as readonly string[]).includes(key)))
    return false;
  if (
    own(value, "size") &&
    !(
      vector(value.size, 2, cs.sizeMin, cs.sizeMax) &&
      (value.size as number[]).every(Number.isInteger)
    )
  )
    return false;
  if (own(value, "pixelAspect") && !number(value.pixelAspect, cs.pixelAspectMin, cs.pixelAspectMax))
    return false;
  if (own(value, "frameRate") && !number(value.frameRate, cs.frameRateMin, cs.frameRateMax))
    return false;
  if (own(value, "durationFrames") && !integer(value.durationFrames, 1)) return false;
  if (own(value, "background") && !vector(value.background, 3, 0, 1)) return false;
  if (own(value, "workArea")) {
    const area = value.workArea;
    if (
      !record(area) ||
      !exact(area, ["startFrame", "endFrame"]) ||
      !integer(area.startFrame, 0) ||
      !integer(area.endFrame, 0) ||
      area.endFrame <= area.startFrame ||
      (own(value, "durationFrames") && area.endFrame > (value.durationFrames as number))
    )
      return false;
  }
  if (own(value, "motionBlur") && typeof value.motionBlur !== "boolean") return false;
  if (
    own(value, "shutterAngle") &&
    !number(value.shutterAngle, cs.shutterAngleMin, cs.shutterAngleMax)
  )
    return false;
  if (
    own(value, "shutterPhase") &&
    !number(value.shutterPhase, cs.shutterPhaseMin, cs.shutterPhaseMax)
  )
    return false;
  return true;
}
function problem(code: AgentError["code"], message: string, operationIndex?: number): AgentError {
  return {
    code,
    message,
    retryable: false,
    partialChanges: false,
    hint: "Inspect the target and correct the batch before applying.",
    ...(operationIndex === undefined ? {} : { operationIndex })
  };
}
// Structural/value preflight; native existence/locks/font/state are checked in AE.
export function batchProblem(
  batch: unknown,
  ownerActions: readonly OwnerAction[] = OWNER_ACTIONS
): AgentError | undefined {
  if (
    !record(batch) ||
    !exact(batch, [
      "schemaVersion",
      "taskId",
      "summary",
      "compId",
      "expectRevision",
      "operations"
    ]) ||
    batch.schemaVersion !== 1 ||
    !ref(batch.taskId) ||
    !text(batch.summary, 200) ||
    !(batch.compId === null || integer(batch.compId, 1)) ||
    typeof batch.expectRevision !== "string" ||
    !/^r1-[A-Za-z0-9_-]{1,240}$/.test(batch.expectRevision) ||
    !Array.isArray(batch.operations) ||
    batch.operations.length === 0
  )
    return problem("VALIDATION_FAILED", "Invalid batch header or empty operations.");
  if (batch.operations.length > BATCH_CONTRACT.limits.operations)
    return problem("LIMIT_EXCEEDED", "Too many batch operations.");
  const refs = new Set<string>();
  const budgets = new Map<string, number>();
  // Effect ref -> owning layer identity; effect refs have their own namespace.
  const effectRefs = new Map<string, string>();
  // Mask ref -> owning layer identity; mask refs have their own namespace.
  const maskRefs = new Map<string, string>();
  // Project item refs created in this batch (comps and folders) and simulated parent keys.
  const itemRefKinds = new Map<string, "comp" | "folder" | "footage">();
  const folderParents = new Map<string, string>();
  const projectItemKey = (target: ProjectItemTarget): string =>
    "id" in target ? "id:" + target.id : "ref:" + target.ref;
  const folderTargetKey = (target: FolderTarget): string =>
    "root" in target ? "root" : projectItemKey(target);
  // D34 review: simulated contains-edges (contained comp key -> container comp
  // key) for comp placements made inside this batch, so a cycle created by the
  // plan itself is refused here instead of failing mid-execution in AE.
  const compContains = new Map<string, string>();
  const importRefExt = new Map<string, string>();
  const wouldCycle = (containerKey: string, containedKey: string): boolean => {
    let cursor: string | undefined = containerKey;
    let depth = 0;
    while (cursor !== undefined && depth < 256) {
      if (cursor === containedKey) return true;
      cursor = compContains.get(cursor);
      depth += 1;
    }
    return false;
  };
  // Record containerKey contains containedKey, refusing a same-plan cycle.
  const addContainsEdge = (
    containerKey: string,
    containedKey: string,
    index: number
  ): AgentError | undefined => {
    if (wouldCycle(containerKey, containedKey))
      return problem(
        "INVALID_VALUE",
        "Placing this item would create a composition cycle within this plan.",
        index
      );
    compContains.set(containedKey, containerKey);
    return undefined;
  };
  // Animator ref -> owning layer identity; animator refs have their own namespace.
  const animatorRefs = new Map<string, string>();
  let created = 0,
    createdFolders = 0,
    importsAdded = 0,
    effectOperations = 0,
    masksAdded = 0,
    textAnimatorsAdded = 0,
    compSettingsSeen = false,
    shapeModifiersAdded = 0;
  for (const [index, op] of batch.operations.entries()) {
    if (!record(op) || typeof op.op !== "string" || !own(BATCH_CONTRACT.operations, op.op))
      return problem("VALIDATION_FAILED", "Unwhitelisted batch operation.", index);
    let fields = BATCH_CONTRACT.operations[
      op.op as keyof typeof BATCH_CONTRACT.operations
    ] as Record<string, string>;
    if (
      op.op === "createShape" &&
      typeof op.shape === "string" &&
      own(BATCH_CONTRACT.shapeFields, op.shape)
    )
      fields = {
        ...fields,
        ...BATCH_CONTRACT.shapeFields[op.shape as keyof typeof BATCH_CONTRACT.shapeFields]
      };
    if (op.op === "createComp" && batch.compId !== null)
      return problem("VALIDATION_FAILED", "Comp batches cannot create comps.", index);
    if (
      (op.op === "createFolder" ||
        op.op === "moveItems" ||
        op.op === "renameItem" ||
        op.op === "importFile" ||
        op.op === "replaceFootage" ||
        op.op === "duplicateComp") &&
      batch.compId !== null
    )
      return problem(
        "VALIDATION_FAILED",
        op.op === "importFile" || op.op === "replaceFootage" || op.op === "duplicateComp"
          ? op.op + " requires a project-targeted plan ({project: true, expectRevision})."
          : "Project housekeeping operations require a project-targeted plan ({project: true, expectRevision}).",
        index
      );
    if (
      batch.compId === null &&
      !(BATCH_CONTRACT.projectOperations as readonly string[]).includes(op.op)
    )
      return problem(
        "VALIDATION_FAILED",
        "Project-scoped batches contain only createComp, createFolder, moveItems, renameItem, importFile, placeItem, replaceFootage, copyLayers, duplicateComp, copyAnimation, copyEffects, recolor or createImage (with like).",
        index
      );
    const optionalFields =
      op.op === "createShape" && op.shape === "rect"
        ? ["roundness"]
        : op.op === "createShape" && op.shape === "star"
          ? ["outerRoundness", "innerRoundness", "rotation"]
          : op.op === "createShape" && op.shape === "path"
            ? ["geometry", "contours", "fillRule"]
            : op.op === "setKeyframes"
              ? ["replace"]
              : op.op === "createText"
                ? ["box"]
                : [];
    // An omitted moveAttributes means AE's default: move all attributes, so it is
    // optional everywhere and validated below when present. D35: convertToShapes
    // takes an optional ref naming the created shape layer.
    const optionalForOp =
      op.op === "precompose"
        ? [...optionalFields, "moveAttributes"]
        : op.op === "convertToShapes"
          ? [...optionalFields, "ref"]
          : op.op === "rename" || op.op === "renameItem"
            ? [...optionalFields, "expressions"]
            : optionalFields;
    // createText box is optional (point text when absent), like the ES3 host;
    // rename/renameItem expressions is optional ("keep" when present).
    const required = Object.keys(fields).filter(
      (key) =>
        !(op.op === "createText" && key === "box") &&
        !((op.op === "rename" || op.op === "renameItem") && key === "expressions")
    );
    if (!exact(op, ["op", ...required], optionalForOp))
      return problem("VALIDATION_FAILED", "Missing or unexpected operation field.", index);
    if (op.op === "setKeyframes" && own(op, "replace") && typeof op.replace !== "boolean")
      return problem("INVALID_VALUE", "setKeyframes replace must be a boolean.", index);
    if (
      (op.op === "rename" || op.op === "renameItem") &&
      own(op, "expressions") &&
      op.expressions !== "keep"
    )
      return problem(
        "INVALID_VALUE",
        "Invalid expressions for " + op.op + ': the only allowed value is "keep".',
        index
      );
    for (const [key, kind] of Object.entries(fields)) {
      const badParam =
        (kind === "effectParams" || kind === "effectParamPatch") && Array.isArray(op[key])
          ? Array.from(op[key] as unknown[]).find(
              (entry) => record(entry) && text(entry.param, 256) && !effectValue(entry.value)
            )
          : undefined;
      if (record(badParam))
        return problem(
          "INVALID_VALUE",
          "Invalid value for effect parameter " +
            String(badParam.param) +
            " in " +
            op.op +
            ": use a number, true/false, #RRGGBB, a 2D/3D point, a layer or null (ae_describe_effect lists its type, range and dropdown items).",
          index
        );
      if (!field(op[key], kind))
        return problem(
          kind === "path"
            ? "PROPERTY_NOT_FOUND"
            : kind === "layerStyleName" && typeof op[key] === "string"
              ? "UNSUPPORTED"
              : "INVALID_VALUE",
          kind === "ref"
            ? "Invalid " +
                key +
                " for " +
                op.op +
                ': a ref is a short id that starts with a letter and uses only letters, digits, _ or - (no spaces), e.g. "titleText".'
            : "Invalid " + key + " for " + op.op + ".",
          index
        );
    }
    if (
      (op.op === "setShapeExpression" || op.op === "setMaskExpression") &&
      typeof op.expression === "string"
    ) {
      const textProblem = expressionTextProblem(op.expression);
      if (textProblem) return problem("UNSUPPORTED", "setExpression: " + textProblem, index);
    }
    if (op.op === "addTextAnimator" && record(op.selector) && own(op.selector, "expression")) {
      const textProblem = expressionTextProblem(op.selector.expression as string);
      if (textProblem) return problem("UNSUPPORTED", "addTextAnimator: " + textProblem, index);
    }
    if (op.op === "setExpression") {
      if ((op.effect === null) !== Array.isArray(op.property))
        return problem(
          "INVALID_VALUE",
          "setExpression takes a transform property path, or an effect with a parameter name.",
          index
        );
      const textProblem =
        typeof op.expression === "string" ? expressionTextProblem(op.expression) : undefined;
      if (textProblem) return problem("UNSUPPORTED", "setExpression: " + textProblem, index);
    }
    if (op.op === "applyPreset") {
      if (
        (op.effectRef !== null || op.name !== null || (op.params as unknown[]).length > 0) &&
        (op.keep as string[] | null)?.length !== 1
      )
        return problem(
          "INVALID_VALUE",
          "applyPreset names, refs or sets params of one kept effect: keep must list exactly one matchName.",
          index
        );
      if (op.keep === null && op.effectRef !== null)
        return problem("INVALID_VALUE", "applyPreset effectRef needs keep.", index);
      if (
        typeof op.file === "string" &&
        op.file.startsWith(BATCH_CONTRACT.presets.generated) &&
        ((op.keep as string[] | null)?.length !== 1 ||
          (op.keep as string[])[0] !== BATCH_CONTRACT.presets.generatedKeep)
      )
        return problem(
          "UNSUPPORTED",
          'A generated preset holds a whole effect stack: apply it only with keep ["APC Colorama"].',
          index
        );
    }
    if (
      op.op === "addShapeModifier" ||
      op.op === "setShapeModifier" ||
      op.op === "removeShapeModifier"
    ) {
      const issue = shapeModifierOperationProblem(op as Record<string, unknown>, index);
      if (issue) return issue;
      if (
        op.op === "addShapeModifier" &&
        ++shapeModifiersAdded > BATCH_CONTRACT.limits.shapeModifiersAdded
      )
        return problem("LIMIT_EXCEEDED", "Too many shape modifiers added in one batch.", index);
    }
    if (
      op.op === "setLayerStyle" &&
      !layerStyleParamsValid(op.style as LayerStyleName, op.params as Record<string, unknown>)
    )
      return problem(
        "INVALID_VALUE",
        "Invalid layer style parameters for " + op.style + ".",
        index
      );
    if (
      op.op === "createShape" &&
      op.shape === "rect" &&
      own(op, "roundness") &&
      !field(op.roundness, "roundness")
    )
      return problem("INVALID_VALUE", "Invalid roundness for createShape.", index);
    if (op.op === "createShape" && op.shape === "star") {
      if ((op.innerRadius as number) > (op.outerRadius as number))
        return problem(
          "INVALID_VALUE",
          "createShape star innerRadius cannot exceed outerRadius.",
          index
        );
      if (own(op, "outerRoundness") && !field(op.outerRoundness, "starRoundness"))
        return problem("INVALID_VALUE", "Invalid outerRoundness for createShape.", index);
      if (own(op, "innerRoundness") && !field(op.innerRoundness, "starRoundness"))
        return problem("INVALID_VALUE", "Invalid innerRoundness for createShape.", index);
      if (own(op, "rotation") && !field(op.rotation, "shapeAngle"))
        return problem("INVALID_VALUE", "Invalid rotation for createShape.", index);
    }
    if (op.op === "createShape" && op.shape === "path") {
      const hasGeom = own(op, "geometry");
      const hasContours = own(op, "contours");
      if (hasGeom === hasContours)
        return problem(
          "INVALID_VALUE",
          "createShape path requires exactly one of geometry or contours.",
          index
        );
      if (hasGeom) {
        const geometryIssue = shapeGeometryProblem(op.geometry);
        if (geometryIssue) return problem("INVALID_VALUE", geometryIssue, index);
      }
      if (hasContours) {
        const contourIssue = contoursProblem(op.contours, index);
        if (contourIssue) return contourIssue;
      }
      if (own(op, "fillRule") && !field(op.fillRule, "fillRule"))
        return problem("INVALID_VALUE", "Invalid fillRule for createShape.", index);
    }
    if (op.op === "setShapeGeometry") {
      const geomIssue = shapeGeometryPatchProblem(op.geometry, index);
      if (geomIssue) return geomIssue;
    }
    if (op.op === "setGradient" || op.op === "addGradientFill" || op.op === "addGradientStroke") {
      const gradIssue = gradientPatchProblem(
        op.gradient,
        op.op === "addGradientFill" ? "fill" : op.op === "addGradientStroke" ? "stroke" : undefined,
        index
      );
      if (gradIssue) return gradIssue;
    }
    if (op.op === "precompose" && own(op, "moveAttributes") && !field(op.moveAttributes, "boolean"))
      return problem("INVALID_VALUE", "Invalid moveAttributes for precompose.", index);
    if (
      op.op === "createComp" &&
      (op.durationFrames as number) / (op.frameRate as number) > BATCH_CONTRACT.createdCompSeconds
    )
      return problem("LIMIT_EXCEEDED", "Created comps are limited to 120 seconds.", index);
    if (op.op === "precompose") {
      for (const target of op.layers as LayerTarget[])
        if ("ref" in target && !refs.has(target.ref))
          return problem("VALIDATION_FAILED", "Layer reference must be created before use.", index);
      // AE leaves the attributes in the containing comp for exactly one layer.
      if (op.moveAttributes === false && (op.layers as LayerTarget[]).length !== 1)
        return problem(
          "INVALID_VALUE",
          "precompose moveAttributes: false accepts exactly one layer.",
          index
        );
    }
    if (op.op === "setTimeRemap" && op.keys !== null && op.enabled !== true)
      return problem(
        "INVALID_VALUE",
        "setTimeRemap keys need enabled: true; leave the layer's remapping switched off otherwise.",
        index
      );
    if (op.op === "ownerAction") {
      for (const target of op.targets as LayerTarget[])
        if ("ref" in target && !refs.has(target.ref))
          return problem("VALIDATION_FAILED", "Layer reference must be created before use.", index);
      const targetKeys = (op.targets as LayerTarget[]).map((target) =>
        "id" in target ? `id:${target.id}` : `ref:${target.ref}`
      );
      if (new Set(targetKeys).size !== targetKeys.length)
        return problem("INVALID_VALUE", "Duplicate target layer in ownerAction.", index);
      if (op.ref !== null) {
        if (refs.has(op.ref as string))
          return problem("VALIDATION_FAILED", "Duplicate created-layer reference.", index);
        refs.add(op.ref as string);
      }
      if (++created > BATCH_CONTRACT.limits.createdLayers)
        return problem("LIMIT_EXCEEDED", "Too many layers or comps created by one batch.", index);
      const action = findOwnerAction(op.action as string, ownerActions);
      if (!action || !action.covered)
        return problem(
          "UNSUPPORTED",
          `Owner action "${String(op.action)}" is not available.`,
          index
        );
      if (
        (op.targets as LayerTarget[]).length < action.minTargets ||
        (op.targets as LayerTarget[]).length > action.maxTargets
      )
        return problem(
          "INVALID_VALUE",
          `Owner action ${action.id} requires ${action.minTargets}..${action.maxTargets} target layers.`,
          index
        );
      const paramIssue = ownerActionParamsProblem(
        action,
        op.params,
        index,
        (op.targets as LayerTarget[]).length
      );
      if (paramIssue) return paramIssue;
      continue;
    }
    if (
      own(BATCH_CONTRACT.layerTypes, op.op) ||
      ["duplicate", "createComp", "precompose"].includes(op.op)
    ) {
      // Resolve a copy's source before defining its new ref: no forward/self refs.
      if (op.op === "duplicate") {
        const source = op.layer as LayerTarget;
        if ("ref" in source && !refs.has(source.ref))
          return problem("VALIDATION_FAILED", "Layer reference must be created before use.", index);
      }
      if (op.op === "createCamera") {
        // A one-node camera has no point of interest (AE hides it).
        if (op.oneNode === true && op.pointOfInterest !== null)
          return problem(
            "INVALID_VALUE",
            "A one-node camera has no point of interest; omit pointOfInterest or oneNode.",
            index
          );
      }
      if (op.op === "createLight") {
        // AE hides Position and the point of interest on ambient lights, and
        // the point of interest on point lights; writing them throws.
        if (op.type === "ambient" && (op.position !== null || op.pointOfInterest !== null))
          return problem(
            "INVALID_VALUE",
            "An ambient light has no position or point of interest; omit both.",
            index
          );
        if (op.type === "point" && op.pointOfInterest !== null)
          return problem(
            "INVALID_VALUE",
            "A point light has no point of interest; omit pointOfInterest.",
            index
          );
      }
      if (op.op === "placeComp") {
        const above = op.above as LayerTarget | null;
        if (above !== null && "ref" in above && !refs.has(above.ref))
          return problem("VALIDATION_FAILED", "Layer reference must be created before use.", index);
        if (batch.compId !== null && (op.comp as number) !== batch.compId) {
          const edgeProblem = addContainsEdge(
            "id:" + batch.compId,
            "id:" + (op.comp as number),
            index
          );
          if (edgeProblem) return edgeProblem;
        }
      }
      if (op.op === "placeItem") {
        const item = op.item as ProjectItemTarget;
        const targetComp = op.comp as ProjectItemTarget | null;
        const above = op.above as LayerTarget | null;
        if (batch.compId === null) {
          if (targetComp === null)
            return problem(
              "VALIDATION_FAILED",
              "Project-targeted placeItem requires comp as {id} or {ref}.",
              index
            );
          if (above !== null)
            return problem(
              "VALIDATION_FAILED",
              "Project-targeted placeItem does not support above.",
              index
            );
          if ("ref" in targetComp) {
            if (!itemRefKinds.has(targetComp.ref))
              return problem(
                "VALIDATION_FAILED",
                "Comp reference must be created before use.",
                index
              );
            if (itemRefKinds.get(targetComp.ref) !== "comp")
              return problem("INVALID_VALUE", "placeItem comp must be a composition.", index);
          }
          if ("ref" in item) {
            if (!itemRefKinds.has(item.ref))
              return problem(
                "VALIDATION_FAILED",
                "Item reference must be created before use.",
                index
              );
            if (itemRefKinds.get(item.ref) === "folder")
              return problem(
                "INVALID_VALUE",
                "placeItem item must be footage or a composition, not a folder.",
                index
              );
          }
          if (
            ("id" in item && "id" in targetComp && item.id === targetComp.id) ||
            ("ref" in item && "ref" in targetComp && item.ref === targetComp.ref)
          )
            return problem("UNSUPPORTED", "Cannot place a composition inside itself.", index);
          // D34 review: refuse a cycle the plan itself creates (placeItem A
          // into B, then B into A) before any mutation.
          if (!("ref" in item) || itemRefKinds.get(item.ref) !== "footage") {
            const edgeProblem = addContainsEdge(
              projectItemKey(targetComp),
              projectItemKey(item),
              index
            );
            if (edgeProblem) return edgeProblem;
          }
        } else {
          if (targetComp !== null) {
            if ("ref" in targetComp || targetComp.id !== batch.compId)
              return problem(
                "VALIDATION_FAILED",
                "Cross-comp placeItem requires a project-targeted plan ({project: true, expectRevision}).",
                index
              );
          }
          if ("ref" in item)
            return problem(
              "VALIDATION_FAILED",
              "Item reference must be created before use.",
              index
            );
          if (above !== null && "ref" in above && !refs.has(above.ref))
            return problem(
              "VALIDATION_FAILED",
              "Layer reference must be created before use.",
              index
            );
          if (batch.compId !== null && item.id !== batch.compId) {
            const edgeProblem = addContainsEdge("id:" + batch.compId, "id:" + item.id, index);
            if (edgeProblem) return edgeProblem;
          }
        }
      }
      if (op.op === "createImage") {
        const like = op.like as CopyLayerTarget | null;
        if (op.position === null && like === null)
          return problem(
            "VALIDATION_FAILED",
            "createImage requires position unless like is given.",
            index
          );
        if (batch.compId === null) {
          if (like === null || !("compId" in like))
            return problem(
              "VALIDATION_FAILED",
              "Project-targeted createImage requires like as {compId, id}.",
              index
            );
        } else if (like !== null) {
          if ("compId" in like && like.compId !== batch.compId)
            return problem(
              "VALIDATION_FAILED",
              "Cross-comp createImage requires a project-targeted plan ({project: true, expectRevision}).",
              index
            );
          if ("ref" in like && !refs.has(like.ref))
            return problem(
              "VALIDATION_FAILED",
              "Layer reference must be created before use.",
              index
            );
        }
      }
      if (refs.has(op.ref as string))
        return problem("VALIDATION_FAILED", "Duplicate created-layer reference.", index);
      refs.add(op.ref as string);
      if (op.op === "createComp") itemRefKinds.set(op.ref as string, "comp");
      if (++created > BATCH_CONTRACT.limits.createdLayers)
        return problem("LIMIT_EXCEEDED", "Too many layers or comps created by one batch.", index);
    } else {
      if (op.op === "createFolder") {
        const parent = op.parent as FolderTarget;
        if ("ref" in parent) {
          if (!itemRefKinds.has(parent.ref))
            return problem(
              "VALIDATION_FAILED",
              "Folder reference must be created before use.",
              index
            );
          if (itemRefKinds.get(parent.ref) !== "folder")
            return problem("INVALID_VALUE", "Parent folder must be a folder, not a comp.", index);
        }
        if (refs.has(op.ref as string))
          return problem("VALIDATION_FAILED", "Duplicate created-item reference.", index);
        if (++createdFolders > BATCH_CONTRACT.limits.createdFolders)
          return problem(
            "LIMIT_EXCEEDED",
            "At most " + BATCH_CONTRACT.limits.createdFolders + " folders may be created per plan.",
            index
          );
        refs.add(op.ref as string);
        itemRefKinds.set(op.ref as string, "folder");
        folderParents.set("ref:" + (op.ref as string), folderTargetKey(parent));
        continue;
      }
      if (op.op === "moveItems") {
        const to = op.to as FolderTarget;
        if ("ref" in to) {
          if (!itemRefKinds.has(to.ref))
            return problem(
              "VALIDATION_FAILED",
              "Destination folder reference must be created before use.",
              index
            );
          if (itemRefKinds.get(to.ref) !== "folder")
            return problem("INVALID_VALUE", "Destination must be a folder, not a comp.", index);
        }
        const destKey = folderTargetKey(to);
        const seen = new Set<string>();
        for (const entry of op.items as ProjectItemTarget[]) {
          if ("ref" in entry && !itemRefKinds.has(entry.ref))
            return problem(
              "VALIDATION_FAILED",
              "Item reference must be created before use.",
              index
            );
          const key = projectItemKey(entry);
          if (seen.has(key)) return problem("INVALID_VALUE", "Duplicate item in moveItems.", index);
          seen.add(key);
          if (key === destKey)
            return problem("INVALID_VALUE", "Cannot move a folder into itself.", index);
          let cursor: string | undefined = destKey;
          let depth = 0;
          while (cursor !== undefined && cursor !== "root" && depth < 256) {
            if (cursor === key)
              return problem(
                "INVALID_VALUE",
                "Cannot move a folder into one of its descendants.",
                index
              );
            cursor = folderParents.get(cursor);
            depth += 1;
          }
        }
        for (const key of seen) folderParents.set(key, destKey);
        continue;
      }
      if (op.op === "renameItem") {
        const target = op.item as ProjectItemTarget;
        if ("ref" in target && !itemRefKinds.has(target.ref))
          return problem("VALIDATION_FAILED", "Item reference must be created before use.", index);
        continue;
      }
      if (op.op === "importFile") {
        const ext = importFileExtension(op.file as string);
        const asMode = op.as as ImportAs;
        const seq = op.sequence as boolean;
        const fps = op.frameRate as number | null;
        const folder = op.folder as FolderTarget | null;
        if (
          asMode !== "footage" &&
          !(BATCH_CONTRACT.importFile.layeredExtensions as readonly string[]).includes(ext)
        )
          return problem(
            "INVALID_VALUE",
            "importFile as '" + asMode + "' is only supported for PSD and AI files.",
            index
          );
        if (seq) {
          if (asMode !== "footage")
            return problem(
              "INVALID_VALUE",
              "importFile sequence cannot be combined with as '" + asMode + "'.",
              index
            );
          if (!(BATCH_CONTRACT.importFile.extensions.image as readonly string[]).includes(ext))
            return problem(
              "INVALID_VALUE",
              "importFile sequence is only supported for image extensions.",
              index
            );
        }
        if (fps !== null && !seq)
          return problem(
            "INVALID_VALUE",
            "importFile frameRate is only allowed when sequence is true.",
            index
          );
        if (folder !== null && "ref" in folder) {
          if (!itemRefKinds.has(folder.ref))
            return problem(
              "VALIDATION_FAILED",
              "Folder reference must be created before use.",
              index
            );
          if (itemRefKinds.get(folder.ref) !== "folder")
            return problem("INVALID_VALUE", "importFile folder must be a folder.", index);
        }
        if (refs.has(op.ref as string))
          return problem("VALIDATION_FAILED", "Duplicate created-item reference.", index);
        if (++importsAdded > BATCH_CONTRACT.importFile.maxImportsPerPlan)
          return problem(
            "LIMIT_EXCEEDED",
            "At most " +
              BATCH_CONTRACT.importFile.maxImportsPerPlan +
              " files may be imported per plan.",
            index
          );
        refs.add(op.ref as string);
        itemRefKinds.set(op.ref as string, asMode === "footage" ? "footage" : "comp");
        if (asMode === "footage") importRefExt.set(op.ref as string, ext);
        if (folder !== null)
          folderParents.set("ref:" + (op.ref as string), folderTargetKey(folder));
        continue;
      }
      if (op.op === "replaceSource" && batch.compId !== null) {
        // D34 review: a same-plan placement may already make the item contain
        // the batch comp; refuse the cycle before any mutation.
        const itemId = (op.item as { id: number }).id;
        if (itemId !== batch.compId) {
          const edgeProblem = addContainsEdge("id:" + batch.compId, "id:" + itemId, index);
          if (edgeProblem) return edgeProblem;
        }
      }
      if (op.op === "replaceFootage") {
        const target = op.item as ProjectItemTarget;
        const ext = importFileExtension(op.file as string);
        if ("ref" in target) {
          if (!itemRefKinds.has(target.ref))
            return problem(
              "VALIDATION_FAILED",
              "Item reference must be created before use.",
              index
            );
          if (itemRefKinds.get(target.ref) !== "footage")
            return problem(
              "UNSUPPORTED",
              "replaceFootage requires a footage item, not a comp or folder.",
              index
            );
          // D34 review: refuse a kind change against the same-plan import's
          // extension class (video <-> audio, still -> video).
          const importedExt = importRefExt.get(target.ref);
          if (importedExt !== undefined && footageKindChangeRefused(importedExt, ext))
            return problem(
              "INVALID_VALUE",
              "replaceFootage cannot change the footage kind (video, audio or still) of the item.",
              index
            );
        }
        if (
          op.sequence === true &&
          !(BATCH_CONTRACT.importFile.extensions.image as readonly string[]).includes(ext)
        )
          return problem(
            "INVALID_VALUE",
            "replaceFootage sequence is only supported for image extensions.",
            index
          );
        continue;
      }
      if (op.op === "addMarkers" || op.op === "removeOwnedMarkers") {
        const target = op.target as { layer?: LayerTarget };
        if (target.layer !== undefined && "ref" in target.layer && !refs.has(target.layer.ref))
          return problem("VALIDATION_FAILED", "Layer reference must be created before use.", index);
        const frames = op.op === "addMarkers" ? (op.markers as BatchMarker[]) : [];
        if (new Set(frames.map((marker) => marker.frame)).size !== frames.length)
          return problem("INVALID_VALUE", "Two markers in one operation share a frame.", index);
        continue;
      }
      if (op.op === "duplicateComp") {
        if (refs.has(op.ref as string))
          return problem("VALIDATION_FAILED", "Duplicate created-item reference.", index);
        refs.add(op.ref as string);
        itemRefKinds.set(op.ref as string, "comp");
        if (++created > BATCH_CONTRACT.limits.createdLayers)
          return problem("LIMIT_EXCEEDED", "Too many layers or comps created by one batch.", index);
        continue;
      }
      if (op.op === "copyLayers") {
        const target = op.comp as ProjectItemTarget;
        if (batch.compId !== null)
          return problem(
            "VALIDATION_FAILED",
            "copyLayers requires a project-targeted plan ({project: true, expectRevision}); use duplicate inside one comp.",
            index
          );
        if ("ref" in target) {
          if (!itemRefKinds.has(target.ref))
            return problem(
              "VALIDATION_FAILED",
              "Comp reference must be created before use.",
              index
            );
          if (itemRefKinds.get(target.ref) !== "comp")
            return problem("INVALID_VALUE", "copyLayers comp must be a composition.", index);
        } else if ((op.layers as { compId: number }[]).some((layer) => layer.compId === target.id))
          return problem(
            "INVALID_VALUE",
            "copyLayers needs another comp; use duplicate inside one comp.",
            index
          );
        continue;
      }
      if (op.op === "copyAnimation" || op.op === "copyEffects") {
        const copyIssue = copyOperationProblem(op, batch.compId as number | null, refs, index);
        if (copyIssue) return copyIssue;
        continue;
      }
      if (op.op === "recolor") {
        const recolorIssue = recolorOperationProblem(
          op,
          batch.compId as number | null,
          refs,
          index
        );
        if (recolorIssue) return recolorIssue;
        continue;
      }
      if (op.op === "fitFont") {
        const layers = op.layers as LayerTarget[];
        for (const target of layers)
          if ("ref" in target && !refs.has(target.ref))
            return problem(
              "VALIDATION_FAILED",
              "Layer reference must be created before use.",
              index
            );
        if (op.respace === true && layers.length < 2)
          return problem(
            "INVALID_VALUE",
            "fitFont with respace: true requires at least 2 layers.",
            index
          );
        continue;
      }
      if (op.op === "align" || op.op === "distribute") {
        const layers = op.layers as LayerTarget[];
        for (const target of layers)
          if ("ref" in target && !refs.has(target.ref))
            return problem(
              "VALIDATION_FAILED",
              "Layer reference must be created before use.",
              index
            );
        if (op.op === "align" && op.x === null && op.y === null)
          return problem("INVALID_VALUE", "align needs x, y or both.", index);
        if (op.op === "align" && op.to === "selection" && layers.length < 2)
          return problem("INVALID_VALUE", "align to selection requires at least 2 layers.", index);
        if (op.op === "distribute" && layers.length < BATCH_CONTRACT.layout.minDistribute)
          return problem("INVALID_VALUE", "distribute requires at least 3 layers.", index);
        continue;
      }
      if (op.op === "setCompSettings") {
        // Comp-target batches only: project batches refuse it above. At most
        // one per batch, and a frameRate/durationFrames change must be alone.
        if (compSettingsSeen)
          return problem("VALIDATION_FAILED", "At most one setCompSettings per batch.", index);
        compSettingsSeen = true;
        const patch = op.patch as BatchCompPatch;
        if (
          (patch.frameRate !== undefined || patch.durationFrames !== undefined) &&
          batch.operations.length > 1
        ) {
          const alone = problem(
            "VALIDATION_FAILED",
            "setCompSettings that changes frameRate or durationFrames must be the only operation in the batch.",
            index
          );
          alone.hint = "Change frame rate or duration in its own plan, then inspect again.";
          return alone;
        }
        continue;
      }
      const layer = op.layer as LayerTarget;
      if ("ref" in layer && !refs.has(layer.ref))
        return problem("VALIDATION_FAILED", "Layer reference must be created before use.", index);
      if (op.op === "convertToShapes") {
        // D35: every conversion creates one shape layer, ref or not; an
        // optional ref names it for later operations.
        const convertRef = (op as { ref: string | null }).ref;
        if (convertRef !== null) {
          if (refs.has(convertRef))
            return problem("VALIDATION_FAILED", "Duplicate created-layer reference.", index);
          refs.add(convertRef);
        }
        if (++created > BATCH_CONTRACT.limits.createdLayers)
          return problem("LIMIT_EXCEEDED", "Too many layers or comps created by one batch.", index);
        continue;
      }
      if (op.op === "setParent") {
        const parent = op.parent as LayerTarget | null;
        if (parent !== null && "ref" in parent && !refs.has(parent.ref))
          return problem(
            "VALIDATION_FAILED",
            "Parent reference must be created before use.",
            index
          );
        continue;
      }
      if (op.op === "setTrackMatte") {
        const matte = op.matte as LayerTarget | null;
        if ((matte === null) !== (op.type === null))
          return problem(
            "INVALID_VALUE",
            "A track matte needs a type; removing one (matte null) takes none.",
            index
          );
        if (matte !== null && "ref" in matte && !refs.has(matte.ref))
          return problem("VALIDATION_FAILED", "Matte reference must be created before use.", index);
        continue;
      }
      if (op.op === "setExpression") {
        if (op.effect === null) {
          // Static options take no expression (AE reports canSetExpression
          // false for them even when visible, so the flag decides).
          const option = optionSpec(op.property);
          if (option !== undefined && "static" in option && option.static === true)
            return problem(
              "UNSUPPORTED",
              "This option takes no expression; set it as a static value.",
              index
            );
        }
        const issue =
          op.effect === null ? undefined : effectProblem(op, layer, refs, effectRefs, index);
        if (issue) return issue;
        continue;
      }
      if ((BATCH_CONTRACT.effectOperations as readonly string[]).includes(op.op)) {
        const issue = effectProblem(op, layer, refs, effectRefs, index);
        if (issue) return issue;
        if (++effectOperations > BATCH_CONTRACT.limits.effectOperations)
          return problem("LIMIT_EXCEEDED", "Too many effect operations in one batch.", index);
        continue;
      }
      if ((BATCH_CONTRACT.maskOperations as readonly string[]).includes(op.op)) {
        const issue = maskOperationProblem(op, layer, maskRefs, index);
        if (issue) return issue;
        if (op.op === "addMask" && ++masksAdded > BATCH_CONTRACT.limits.masksAdded)
          return problem("LIMIT_EXCEEDED", "Too many masks added in one batch.", index);
        continue;
      }
      if ((BATCH_CONTRACT.textAnimatorOperations as readonly string[]).includes(op.op)) {
        const issue = textAnimatorOperationProblem(op, layer, animatorRefs, index);
        if (issue) return issue;
        if (
          op.op === "addTextAnimator" &&
          ++textAnimatorsAdded > BATCH_CONTRACT.limits.textAnimatorsAdded
        )
          return problem("LIMIT_EXCEEDED", "Too many text animators added in one batch.", index);
        continue;
      }
      if ((BATCH_CONTRACT.keyRetimeOperations as readonly string[]).includes(op.op)) {
        if (!("id" in layer))
          return problem("VALIDATION_FAILED", "Key retiming targets an inspected layer ID.", index);
        continue;
      }
      if (
        [
          "delete",
          "setText",
          "setTextStyle",
          "setTextKeys",
          "setTextRangeStyle",
          "rename",
          "setOrder",
          "setTiming",
          "setFill",
          "addFill",
          "setStroke",
          "addStroke",
          "setRoundness",
          "setShapeGeometry",
          "setShapeExpression",
          "setTrimPaths",
          "addTrimPaths",
          "addShapeModifier",
          "setShapeModifier",
          "removeShapeModifier",
          "setBlendMode",
          "setLayerEnabled",
          "setGuideLayer",
          "setLayerSwitches",
          "setLayerStyle",
          "centerAnchor",
          // D27: layer-level transform control; the layer ref check ran above.
          "setSeparateDimensions",
          "setAutoOrient",
          "setTimeRemap",
          "freezeFrame",
          "setTimeStretch",
          "setGradient",
          "addGradientFill",
          "addGradientStroke"
        ].includes(op.op)
      )
        continue;
      const spec = propertySpec(op.path)!;
      const option = optionSpec(op.path);
      if (option !== undefined) {
        // Static options take no keys or key ease (UNSUPPORTED); AE refuses
        // keyframe operations on them natively.
        if (
          "static" in option &&
          option.static === true &&
          (op.op === "setKeyframes" || op.op === "removeKeyframes" || op.op === "setKeyEase")
        )
          return problem(
            "UNSUPPORTED",
            "This option cannot be keyframed; set it as a static value.",
            index
          );
        // Hold-only options accept only HOLD interpolation (AE 26.5).
        if ("hold" in option && option.hold === true) {
          if (
            op.op === "setKeyframes" &&
            (op.keys as BatchKey[]).some((key) => key.interpolation !== "hold")
          )
            return problem(
              "INVALID_VALUE",
              'This option keeps only hold keys; omit the ease or use "hold".',
              index
            );
          if (op.op === "setKeyEase" && (op.ease as BatchEase).interpolation !== "hold")
            return problem(
              "INVALID_VALUE",
              'This option keeps only hold keys; use ease "hold".',
              index
            );
        }
        // Integer options refuse fractional values (AE truncates silently).
        if ("integer" in option && option.integer === true) {
          const values =
            op.op === "setProperty"
              ? [op.value]
              : op.op === "setKeyframes"
                ? (op.keys as BatchKey[]).map((key) => key.value)
                : [];
          if (values.some((value) => typeof value !== "number" || !Number.isInteger(value)))
            return problem("INVALID_VALUE", "This option takes whole numbers only.", index);
        }
      }
      if (op.op === "setProperty" && !valueMatches(op.value, spec))
        return problem(
          "INVALID_VALUE",
          "Value does not match the property dimensions or range.",
          index
        );
      if (op.op === "setKeyframes" || op.op === "setKeyEase") {
        // D27: spatial fields are allowed only on spatial properties, and
        // tangents only with spatial "bezier" (auto/continuous derive them).
        const checkSpatial = (key: BatchKey) => {
          if (!own(key, "spatial") && !own(key, "inTangent") && !own(key, "outTangent"))
            return undefined;
          if (!spec.spatial)
            return "Spatial key fields need a spatial property (position or anchorPoint).";
          if (own(key, "inTangent") || own(key, "outTangent")) {
            if (key.spatial !== "bezier")
              return 'Key tangents need spatial: "bezier" (linear zeroes them, auto/continuous derive them).';
            if (!tangent(key.inTangent ?? [0, 0], spec.min, spec.max))
              return "inTangent must be [x, y] (3D layers also [x, y, z]) within the property range.";
            if (!tangent(key.outTangent ?? [0, 0], spec.min, spec.max))
              return "outTangent must be [x, y] (3D layers also [x, y, z]) within the property range.";
          }
          return undefined;
        };
        const keys = op.op === "setKeyframes" ? (op.keys as BatchKey[]) : [];
        const spatialIssue = keys.map(checkSpatial).find((issue) => issue !== undefined);
        if (spatialIssue) return problem("INVALID_VALUE", spatialIssue, index);
        if (op.op === "setKeyframes") {
          if (keys.some((key) => !valueMatches(key.value, spec)))
            return problem(
              "INVALID_VALUE",
              "Key value does not match the property dimensions or range.",
              index
            );
          const easeDimensions = spec.temporalDimensions;
          if (
            keys.some(
              (key) =>
                key.interpolation === "bezier" &&
                (key.incoming.length !== easeDimensions || key.outgoing.length !== easeDimensions)
            )
          )
            return problem(
              "INVALID_VALUE",
              "Temporal ease dimensions do not match the property: custom keys need " +
                easeDimensions +
                " {speed, influence} " +
                (easeDimensions === 1 ? "entry" : "entries") +
                " in incoming and outgoing (scale 3, other properties 1).",
              index
            );
          if (keys.some((key) => key.interpolation === "bezier" && fallingPath(key, spec)))
            return problem("INVALID_VALUE", FALLING_PATH, index);
          const identity =
            ("id" in layer ? "id:" + layer.id : "ref:" + layer.ref) + "/" + spec.path.join("/");
          // replace true removes every existing key first, so the budget restarts.
          const count = (op.replace === true ? 0 : (budgets.get(identity) ?? 0)) + keys.length;
          budgets.set(identity, count);
          if (count > BATCH_CONTRACT.limits.keys)
            return problem(
              "LIMIT_EXCEEDED",
              "Too many keys for one property in this batch.",
              index
            );
        } else {
          // setKeyEase: the ease carries the property's temporal dimensions.
          const ease = op.ease as BatchEase;
          if (
            ease.interpolation === "bezier" &&
            (ease.incoming.length !== spec.temporalDimensions ||
              ease.outgoing.length !== spec.temporalDimensions)
          )
            return problem(
              "INVALID_VALUE",
              "Temporal ease dimensions do not match the property: custom eases need " +
                spec.temporalDimensions +
                " {speed, influence} " +
                (spec.temporalDimensions === 1 ? "entry" : "entries") +
                " in incoming and outgoing (scale 3, other properties 1).",
              index
            );
          if (ease.interpolation === "bezier" && fallingPath(ease, spec))
            return problem("INVALID_VALUE", FALLING_PATH, index);
        }
      }
    }
  }
  return (
    keyRetimeConflict(batch.operations as BatchOperation[]) ??
    copyStateConflict(batch.operations as BatchOperation[])
  );
}
function effectProblem(
  op: Record<string, unknown>,
  layer: LayerTarget,
  refs: Set<string>,
  effectRefs: Map<string, string>,
  index: number
): AgentError | undefined {
  const identity = "id" in layer ? "id:" + layer.id : "ref:" + layer.ref;
  const values =
    op.op === "setEffectKeys"
      ? (op.keys as EffectKey[]).map((key) => key.value)
      : op.op === "addEffect" || op.op === "setEffectParams" || op.op === "applyPreset"
        ? (op.params as EffectParamValue[]).map((entry) => entry.value)
        : [];
  for (const value of values)
    if (record(value) && "ref" in value && !refs.has(value.ref as string))
      return problem("VALIDATION_FAILED", "Layer reference must be created before use.", index);
  if (op.op === "addEffect" || op.op === "applyPreset") {
    if (op.effectRef === null) return undefined;
    if (effectRefs.has(op.effectRef as string))
      return problem(
        "VALIDATION_FAILED",
        'Duplicate effect reference "' +
          (op.effectRef as string) +
          '": every effectRef must be unique in the whole plan, also across layers.',
        index
      );
    effectRefs.set(op.effectRef as string, identity);
    return undefined;
  }
  const target = op.effect as EffectTarget;
  if ("ref" in target) {
    if (effectRefs.get(target.ref) !== identity)
      return problem(
        "VALIDATION_FAILED",
        "Effect references must name an earlier addEffect on the same layer.",
        index
      );
  } else if (!("id" in layer))
    return problem(
      "VALIDATION_FAILED",
      "Inspected effect indices address inspected layer IDs; use effect refs on created layers.",
      index
    );
  return undefined;
}
function maskOperationProblem(
  op: Record<string, unknown>,
  layer: LayerTarget,
  maskRefs: Map<string, string>,
  index: number
): AgentError | undefined {
  const identity = "id" in layer ? "id:" + layer.id : "ref:" + layer.ref;
  if (op.op === "addMask") {
    if (op.ref === null) return undefined;
    if (maskRefs.has(op.ref as string))
      return problem("VALIDATION_FAILED", "Duplicate mask reference.", index);
    maskRefs.set(op.ref as string, identity);
    return undefined;
  }
  const target = op.mask as MaskTarget;
  if ("ref" in target) {
    if (maskRefs.get(target.ref) !== identity)
      return problem(
        "VALIDATION_FAILED",
        "Mask references must name an earlier addMask on the same layer.",
        index
      );
  } else if (!("id" in layer))
    return problem(
      "VALIDATION_FAILED",
      "Inspected mask indices address inspected layer IDs; use mask refs on created layers.",
      index
    );
  if (op.op === "setMaskKeys") {
    const property = op.property as MaskKeyProperty;
    const keys = op.keys as BatchMaskKey[];
    let expectedVertices = -1;
    let expectedClosed: boolean | undefined;
    for (const key of keys) {
      if (!maskKeyValueValid(property, key.value))
        return problem(
          "INVALID_VALUE",
          "Invalid " + property + " key value for setMaskKeys.",
          index
        );
      if (property === "path") {
        const shape = key.value as MaskShape;
        const count = maskShapeVertexCount(shape);
        const closed = maskShapeClosed(shape);
        if (expectedVertices < 0) {
          expectedVertices = count;
          expectedClosed = closed;
        } else if (count !== expectedVertices || closed !== expectedClosed)
          return problem(
            "INVALID_VALUE",
            "All path keys in one setMaskKeys call must have the same vertex count and closed flag.",
            index
          );
      }
    }
  }
  return undefined;
}
// D28: animator refs are plan-wide but bound to their layer, like mask refs;
// inspected {index} targets require an inspected {id} layer.
function textAnimatorOperationProblem(
  op: Record<string, unknown>,
  layer: LayerTarget,
  animatorRefs: Map<string, string>,
  index: number
): AgentError | undefined {
  const identity = "id" in layer ? "id:" + layer.id : "ref:" + layer.ref;
  if (op.op === "addTextAnimator") {
    if (op.ref === null) return undefined;
    if (animatorRefs.has(op.ref as string))
      return problem("VALIDATION_FAILED", "Duplicate text animator reference.", index);
    animatorRefs.set(op.ref as string, identity);
    return undefined;
  }
  const target = op.animator as AnimatorTarget;
  if ("ref" in target) {
    if (animatorRefs.get(target.ref) !== identity)
      return problem(
        "VALIDATION_FAILED",
        "Text animator references must name an earlier addTextAnimator on the same layer.",
        index
      );
  } else if (!("id" in layer))
    return problem(
      "VALIDATION_FAILED",
      "Inspected animator indices address inspected layer IDs; use animator refs on created layers.",
      index
    );
  if (op.op === "setTextAnimatorSelector") {
    const selector = op.selector as number;
    if (!integer(selector, 1))
      return problem("INVALID_VALUE", "The selector index must be a positive integer.", index);
  }
  return undefined;
}
function copyOperationProblem(
  op: Record<string, unknown>,
  compId: number | null,
  refs: Set<string>,
  index: number
): AgentError | undefined {
  const limits = BATCH_CONTRACT.copyLimits;
  const from = op.from as CopyLayerTarget;
  const checkTargetScope = (target: CopyLayerTarget): AgentError | undefined => {
    if (compId === null) {
      if (!("compId" in target))
        return problem(
          "VALIDATION_FAILED",
          "Project-targeted copy operations must address layers as {compId, id}.",
          index
        );
      return undefined;
    }
    if ("compId" in target && target.compId !== compId)
      return problem(
        "VALIDATION_FAILED",
        "Cross-comp copy requires a project-targeted plan ({project: true, expectRevision}).",
        index
      );
    if ("ref" in target && !refs.has(target.ref))
      return problem("VALIDATION_FAILED", "Layer reference must be created before use.", index);
    return undefined;
  };
  const fromIssue = checkTargetScope(from);
  if (fromIssue) return fromIssue;
  const normalizeId = (target: CopyLayerTarget): string => {
    const resolvedComp = "compId" in target ? target.compId : compId;
    if ("ref" in target) return "ref:" + target.ref;
    return resolvedComp === null ? "id:" + target.id : "comp:" + resolvedComp + ":id:" + target.id;
  };
  const fromKey = normalizeId(from);
  const to = op.to as CopyDestinations;
  if (Array.isArray(to)) {
    if (to.length > limits.maxTargets)
      return problem(
        "LIMIT_EXCEEDED",
        "Copy operations accept at most " + limits.maxTargets + " target layers.",
        index
      );
    const seen = new Set<string>();
    const comps = new Set<number>();
    for (const target of to) {
      const targetIssue = checkTargetScope(target);
      if (targetIssue) return targetIssue;
      const key = normalizeId(target);
      if (key === fromKey)
        return problem("INVALID_VALUE", "Target layer cannot be the source layer itself.", index);
      if (seen.has(key))
        return problem("INVALID_VALUE", "Duplicate target layer in copy operation.", index);
      seen.add(key);
      if ("compId" in target) comps.add(target.compId);
      else if (compId !== null) comps.add(compId);
    }
    if (comps.size > limits.maxComps)
      return problem(
        "LIMIT_EXCEEDED",
        "Copy operations accept at most " + limits.maxComps + " target comps.",
        index
      );
  } else {
    if (to.comps.length > limits.maxComps)
      return problem(
        "LIMIT_EXCEEDED",
        "Copy operations accept at most " + limits.maxComps + " target comps.",
        index
      );
    if (wildcardCount(to.match) > limits.maxWildcards)
      return problem(
        "LIMIT_EXCEEDED",
        "Wildcard pattern accepts at most " + limits.maxWildcards + " * wildcards.",
        index
      );
    if (compId !== null && to.comps.some((c) => c !== compId))
      return problem(
        "VALIDATION_FAILED",
        "Cross-comp copy requires a project-targeted plan ({project: true, expectRevision}).",
        index
      );
  }
  if (op.op === "copyAnimation") {
    const props = op.properties as string[];
    if (props.length > limits.maxProperties)
      return problem(
        "LIMIT_EXCEEDED",
        "copyAnimation accepts at most " + limits.maxProperties + " property paths.",
        index
      );
    for (const path of props) {
      // Lens, light and material options are not copyable (UNSUPPORTED).
      if (optionSpec(path.split("/")) !== undefined)
        return problem(
          "UNSUPPORTED",
          "copyAnimation refuses camera, light and material options; set them on the target directly.",
          index
        );
      if (!(limits.roots as readonly string[]).includes(path.split("/")[0]!))
        return problem(
          "INVALID_VALUE",
          "copyAnimation property paths start at " + limits.roots.join(", ") + ".",
          index
        );
    }
  } else if (op.effects !== null) {
    const selectors = op.effects as (number | string)[];
    if (selectors.length > BATCH_CONTRACT.limits.inspectEffects)
      return problem("LIMIT_EXCEEDED", "Too many effect selectors in copyEffects.", index);
    for (const sel of selectors)
      if (typeof sel === "string" && !BATCH_CONTRACT.effects.matchNames.includes(sel))
        return problem(
          "UNSUPPORTED",
          'Effect "' + sel + '" is not a supported catalog effect.',
          index
        );
  }
  return undefined;
}
function recolorOperationProblem(
  op: Record<string, unknown>,
  compId: number | null,
  refs: Set<string>,
  index: number
): AgentError | undefined {
  const comps = op.comps as number[] | null;
  const skipComps = op.skipComps as number[] | null;
  const layers = op.layers as CopyLayerTarget[] | null;
  if (compId !== null) {
    if (comps !== null && comps.some((c) => c !== compId))
      return problem(
        "VALIDATION_FAILED",
        "Cross-comp recolor requires a project-targeted plan ({project: true, expectRevision}).",
        index
      );
    if (skipComps !== null && skipComps.includes(compId))
      return problem("INVALID_VALUE", "skipComps cannot exclude the plan's target comp.", index);
  }
  if (comps !== null && skipComps !== null) {
    const skipSet = new Set(skipComps);
    if (comps.every((c) => skipSet.has(c)))
      return problem("INVALID_VALUE", "No comps left to recolor after skipComps.", index);
  }
  if (layers !== null) {
    const seen = new Set<string>();
    const skipSet = new Set(skipComps ?? []);
    const compSet = comps !== null ? new Set(comps) : null;
    for (const target of layers) {
      if (compId === null) {
        if (!("compId" in target))
          return problem(
            "VALIDATION_FAILED",
            "Project-targeted recolor layers must be addressed as {compId, id}.",
            index
          );
      } else {
        if ("compId" in target && target.compId !== compId)
          return problem(
            "VALIDATION_FAILED",
            "Cross-comp recolor requires a project-targeted plan ({project: true, expectRevision}).",
            index
          );
        if ("ref" in target && !refs.has(target.ref))
          return problem("VALIDATION_FAILED", "Layer reference must be created before use.", index);
      }
      const targetComp = "compId" in target ? target.compId : compId;
      if (targetComp !== null) {
        if (skipSet.has(targetComp))
          return problem(
            "INVALID_VALUE",
            "recolor layer belongs to a comp listed in skipComps.",
            index
          );
        if (compSet !== null && !compSet.has(targetComp))
          return problem("INVALID_VALUE", "recolor layer belongs to a comp outside comps.", index);
      }
      const key = "ref" in target ? "ref:" + target.ref : "comp:" + targetComp + ":id:" + target.id;
      if (seen.has(key)) return problem("INVALID_VALUE", "Duplicate layer in recolor.", index);
      seen.add(key);
    }
  }
  return undefined;
}
// Stage 17 item 7 (D29): per-type parameter names, kinds, bounds and the Miter
// Limit rule (AE hides a miter limit under a Round or Bevel line join). Shared
// by the plan validator, the batch gate and the native preflight.
export function shapeModifierParamsProblem(
  type: unknown,
  params: unknown,
  required: boolean
): AgentError | undefined {
  const types = BATCH_CONTRACT.shapeModifiers.types;
  if (typeof type !== "string" || !own(types, type))
    return problem("UNSUPPORTED", "Unsupported shape modifier type.");
  const spec = types[type as ShapeModifierType];
  if (!record(params)) return problem("INVALID_VALUE", "Shape modifier params must be an object.");
  const names = Object.keys(params);
  if (required && names.length === 0)
    return problem("INVALID_VALUE", "setShapeModifier needs at least one parameter.");
  for (const name of names) {
    const param = own(spec.params, name) ? spec.params[name] : undefined;
    if (!param)
      return problem(
        "UNSUPPORTED",
        "Unknown " +
          type +
          " parameter " +
          name +
          "; it takes " +
          Object.keys(spec.params).join(", ") +
          "."
      );
    const value = params[name],
      keyed = Array.isArray(value) && value.length > 0 && record(value[0]);
    if (param.kind === "enum") {
      if (typeof value !== "string" || !own(param.values!, value))
        return problem(
          "INVALID_VALUE",
          name + " takes one of " + Object.keys(param.values!).join(", ") + " for " + type + "."
        );
      continue;
    }
    if (param.kind === "pair") {
      if (
        !Array.isArray(value) ||
        value.length !== 2 ||
        !Array.from(value).every((part) => number(part, param.min!, param.max!))
      )
        return problem(
          "INVALID_VALUE",
          name + " takes a static [x, y] point within " + param.min + ".." + param.max + "."
        );
      continue;
    }
    if (keyed) {
      if (param.keyable !== true) return problem("INVALID_VALUE", name + " takes a static number.");
      if (
        !(value as Record<string, unknown>[]).every(
          (key) =>
            record(key) &&
            number(key.value, param.min!, param.max!) &&
            (param.kind !== "integer" || Number.isInteger(key.value))
        )
      )
        return problem(
          "INVALID_VALUE",
          name + " keys must be numbers within " + param.min + ".." + param.max + "."
        );
      continue;
    }
    if (!number(value, param.min!, param.max!))
      return problem(
        "INVALID_VALUE",
        name + " takes a number within " + param.min + ".." + param.max + "."
      );
    if (param.kind === "integer" && !Number.isSafeInteger(value))
      return problem("INVALID_VALUE", name + " takes a whole number.");
  }
  if (own(params, "miterLimit") && own(params, "lineJoin") && params.lineJoin !== "miter")
    return problem("INVALID_VALUE", "miterLimit needs lineJoin miter.");
  return undefined;
}
function shapeModifierOperationProblem(
  op: Record<string, unknown>,
  index: number
): AgentError | undefined {
  if (op.op === "removeShapeModifier") return undefined;
  const issue = shapeModifierParamsProblem(op.type, op.params, op.op === "setShapeModifier");
  return issue === undefined ? undefined : { ...issue, operationIndex: index };
}
function keyRetimeConflict(operations: BatchOperation[]): AgentError | undefined {
  const retimed = new Set<number>();
  for (const op of operations)
    if (op.op === "offsetKeys" || op.op === "scaleKeyTiming") retimed.add(op.layer.id);
  if (retimed.size === 0) return undefined;
  const seen = new Set<number>();
  for (const [index, op] of operations.entries()) {
    if (!(BATCH_CONTRACT.keyRetimeConflicts as readonly string[]).includes(op.op)) continue;
    // Trim-only timing never moves keys, so it may accompany a retime.
    if (op.op === "setTiming" && op.timing.startFrame === undefined) continue;
    if (op.op === "setFill" && op.fill.colorKeys === undefined) continue;
    if (
      op.op === "setStroke" &&
      op.stroke.colorKeys === undefined &&
      !keyedDashes(op.stroke.dashes)
    )
      continue;
    if (op.op === "addStroke" && !keyedDashes(op.stroke.dashes)) continue;
    // Enabling or disabling remapping writes no keys; its keys are keys.
    if (op.op === "setTimeRemap" && op.keys === null) continue;
    if (
      (op.op === "setTrimPaths" || op.op === "addTrimPaths") &&
      !Array.isArray(op.trim.start) &&
      !Array.isArray(op.trim.end) &&
      !Array.isArray(op.trim.offset)
    )
      continue;
    if (
      (op.op === "setShapeModifier" || op.op === "addShapeModifier") &&
      // A static [x, y] pair is an array too; keyed params are arrays of keys.
      !Object.values(op.params).some(
        (value) => Array.isArray(value) && typeof value[0] === "object" && value[0] !== null
      )
    )
      continue;
    if (
      op.op === "addTextAnimator" &&
      (op.selector === null ||
        "expression" in op.selector ||
        ![op.selector.start, op.selector.end, op.selector.offset].some(Array.isArray))
    )
      continue;
    if (op.op === "setShapeGeometry" && !isShapeGeometryKeyed(op.geometry)) continue;
    if (
      (op.op === "setGradient" || op.op === "addGradientFill" || op.op === "addGradientStroke") &&
      !isGradientPatchKeyed(op.gradient)
    )
      continue;
    if ((op.op === "copyAnimation" || op.op === "copyEffects") && !Array.isArray(op.to))
      return problem(
        "VALIDATION_FAILED",
        "Wildcard copy operations cannot share a batch with key retiming.",
        index
      );
    const targets: (LayerTarget | CopyLayerTarget)[] =
      op.op === "precompose" || op.op === "fitFont" || op.op === "align" || op.op === "distribute"
        ? op.layers
        : op.op === "copyAnimation" || op.op === "copyEffects"
          ? (op.to as CopyLayerTarget[])
          : "layer" in op
            ? [op.layer]
            : [];
    for (const target of targets) {
      if (!("id" in target) || !retimed.has(target.id)) continue;
      const retiming = op.op === "offsetKeys" || op.op === "scaleKeyTiming";
      if (!retiming || seen.has(target.id))
        return problem(
          "VALIDATION_FAILED",
          "A retimed layer cannot be keyed, re-timed, duplicated, deleted, precomposed or retimed again in the same batch.",
          index
        );
      seen.add(target.id);
    }
  }
  return undefined;
}
// A copy is preflighted against the native layers, which do not show the earlier
// operations of the same batch. Refuse where those operations change what the
// copy finds, instead of failing halfway or copying something else.
function copyStateConflict(operations: BatchOperation[]): AgentError | undefined {
  type CopyAnimation = Extract<BatchOperation, { op: "copyAnimation" }>;
  const kept = new Map<string, string>(),
    created = new Set<string>(),
    clones = new Map<string, { origin: string; index: number }>();
  const identity = (target: LayerTarget | CopyLayerTarget): string => {
    if ("id" in target) return "id:" + target.id;
    return kept.get("ref:" + target.ref) ?? "ref:" + target.ref;
  };
  // Whether an operation edits the layer; a clone also carries what its origin
  // was given before the duplicate. null (a name pattern) means any layer.
  const edits = (op: BatchOperation, at: number, layer: string | null): boolean => {
    const targets = "layer" in op ? [op.layer] : op.op === "copyEffects" ? op.to : [];
    if (layer === null || !Array.isArray(targets)) return true;
    const names = targets.map(identity);
    let name = layer,
      before = operations.length;
    for (;;) {
      if (at < before && names.includes(name)) return true;
      const clone = clones.get(name);
      if (!clone) return false;
      before = Math.min(before, clone.index);
      name = clone.origin;
    }
  };
  const under = (copy: CopyAnimation, root: string) =>
    copy.properties.some((path) => path === root || path.startsWith(root + "/"));
  const changes = (copy: CopyAnimation, op: BatchOperation, isTarget: boolean): boolean => {
    const structure = BATCH_CONTRACT.copyStructure,
      vectors = under(copy, BATCH_CONTRACT.shapes.root),
      effects = under(copy, BATCH_CONTRACT.effects.parade);
    if (op.op === "setSeparateDimensions")
      return copy.properties.some(
        (path) =>
          path === "ADBE Transform Group" || path.startsWith("ADBE Transform Group/ADBE Position")
      );
    // An expression locks the target property; on the source it is read as is.
    if (op.op === "setShapeExpression") return isTarget && op.expression !== null && vectors;
    if (op.op === "setExpression") {
      if (!isTarget || op.expression === null) return false;
      if (!Array.isArray(op.property)) return effects;
      const driven = op.property.join("/");
      return under(copy, driven) || copy.properties.some((path) => driven.startsWith(path + "/"));
    }
    if (op.op === "applyPreset" && isTarget) return true;
    if (op.op === "setStroke" && op.stroke.dashes === undefined) return false;
    if (op.op === "setGradient" && op.gradient.type === undefined) return false;
    return (
      (vectors && (structure.vectorOperations as readonly string[]).includes(op.op)) ||
      (effects && (structure.effectOperations as readonly string[]).includes(op.op))
    );
  };
  for (const [index, op] of operations.entries()) {
    if (op.op === "precompose" && op.moveAttributes === false)
      kept.set("ref:" + op.ref, identity(op.layers[0]!));
    else if (op.op === "duplicate")
      clones.set("ref:" + op.ref, { origin: identity(op.layer), index });
    else if ("ref" in op && op.op !== "addMask" && op.op !== "addTextAnimator")
      created.add("ref:" + op.ref);
    if (op.op !== "copyAnimation" && op.op !== "copyEffects") continue;
    const earlier = operations.slice(0, index);
    if (!Array.isArray(op.to)) {
      const pattern = op.to;
      if (earlier.some((entry) => changesPatternMatches(entry, pattern)))
        return problem(
          "VALIDATION_FAILED",
          "An earlier operation of this plan renames or creates layers this name pattern can match; list the target layers, or copy in a later plan.",
          index
        );
    }
    if (op.op !== "copyAnimation") continue;
    const layers = [
      { name: identity(op.from) as string | null, isTarget: false },
      ...(Array.isArray(op.to)
        ? op.to.map((target) => ({ name: identity(target) as string | null, isTarget: true }))
        : [{ name: null, isTarget: true }])
    ];
    for (const { name, isTarget } of layers) {
      if (
        name !== null &&
        created.has(name) &&
        (under(op, BATCH_CONTRACT.shapes.root) || under(op, BATCH_CONTRACT.effects.parade))
      )
        return problem(
          "VALIDATION_FAILED",
          "copyAnimation cannot check the shape contents or effects of a layer created in the same plan; copy in a later plan.",
          index
        );
      if (earlier.some((entry, at) => changes(op, entry, isTarget) && edits(entry, at, name)))
        return problem(
          "VALIDATION_FAILED",
          "An earlier operation of this plan changes the structure, separation or expressions of a copied property; copy in a later plan.",
          index
        );
    }
  }
  return undefined;
}
// Names a name pattern would see differently than the preflight does.
function changesPatternMatches(
  op: BatchOperation,
  pattern: { comps: number[]; match: string }
): boolean {
  if (op.op === "rename" || op.op === "convertToShapes" || op.op === "ownerAction") return true;
  if (op.op === "copyLayers") return "ref" in op.comp || pattern.comps.includes(op.comp.id);
  if (!("ref" in op) || !("name" in op) || op.op === "addTextAnimator") return false;
  if (op.op === "createComp" || op.op === "createFolder" || op.op === "duplicateComp") return false;
  if (op.op === "placeItem" && op.comp && "id" in op.comp && !pattern.comps.includes(op.comp.id))
    return false;
  return typeof op.name !== "string" || wildcardMatches(pattern.match, op.name);
}
// Stage 17 item 6 (D32): shape geometry helpers shared across contracts, core and checks.
const SHAPE_GEOMETRY_EASES = ["linear", "hold", "ease", "easeIn", "easeOut"];
export function isShapeGeometryKeyed(geometry: ShapeGeometryPatch): boolean {
  for (const value of Object.values(geometry))
    if (
      Array.isArray(value) &&
      value.length > 0 &&
      typeof value[0] === "object" &&
      value[0] !== null
    )
      return true;
  return false;
}
export function contoursProblem(value: unknown, index?: number): AgentError | undefined {
  const limits = BATCH_CONTRACT.limits;
  if (
    !Array.isArray(value) ||
    value.length < limits.pathContoursMin ||
    value.length > limits.pathContoursMax
  )
    return problem(
      "INVALID_VALUE",
      "createShape path contours must contain " +
        limits.pathContoursMin +
        "-" +
        limits.pathContoursMax +
        " path geometries.",
      index
    );
  let totalVertices = 0;
  for (const contour of value) {
    if (!field(contour, "geometry"))
      return problem("INVALID_VALUE", "Invalid contour geometry for createShape.", index);
    totalVertices += (contour as BezierGeometry).vertices.length;
    if (totalVertices > limits.pathTotalVertices)
      return problem(
        "LIMIT_EXCEEDED",
        "createShape path contours exceed " + limits.pathTotalVertices + " total vertices.",
        index
      );
  }
  return undefined;
}
function shapeGeometryValueValid(name: string, value: unknown): boolean {
  switch (name) {
    case "size":
      return field(value, "size");
    case "position":
      return vector(
        value,
        2,
        -BATCH_CONTRACT.geometryCoordinate,
        BATCH_CONTRACT.geometryCoordinate
      );
    case "roundness":
      return field(value, "roundness");
    case "points":
      return field(value, "polygonPoints");
    case "rotation":
      return field(value, "shapeAngle");
    case "outerRadius":
    case "innerRadius":
      return field(value, "radius");
    case "outerRoundness":
    case "innerRoundness":
      return field(value, "starRoundness");
    case "path":
      return field(value, "geometry");
    default:
      return false;
  }
}
export function shapeGeometryPatchProblem(value: unknown, index?: number): AgentError | undefined {
  const allowed = BATCH_CONTRACT.shapeGeometry.allFields as readonly string[];
  if (!record(value) || Object.keys(value).length === 0)
    return problem("INVALID_VALUE", "setShapeGeometry geometry must be a nonempty patch.", index);
  for (const [key, raw] of Object.entries(value)) {
    if (!allowed.includes(key))
      return problem("INVALID_VALUE", "Unknown setShapeGeometry field '" + key + "'.", index);
    const isPairField = key === "size" || key === "position";
    const isKeysArray =
      Array.isArray(raw) && (!isPairField || raw.length === 0 || typeof raw[0] !== "number");
    if (!isKeysArray) {
      if (!shapeGeometryValueValid(key, raw))
        return problem("INVALID_VALUE", "Invalid " + key + " for setShapeGeometry.", index);
      continue;
    }
    if (raw.length < 1 || raw.length > BATCH_CONTRACT.limits.keys)
      return problem(
        "INVALID_VALUE",
        "setShapeGeometry " + key + " keys must contain 1-" + BATCH_CONTRACT.limits.keys + " keys.",
        index
      );
    let prevFrame = -1;
    let firstVertices = -1;
    let firstClosed = false;
    for (let i = 0; i < raw.length; i += 1) {
      const entry = raw[i];
      if (
        !record(entry) ||
        !exact(entry, ["frame", "value", "ease"]) ||
        !integer(entry.frame, 0) ||
        entry.frame <= prevFrame ||
        typeof entry.ease !== "string" ||
        !SHAPE_GEOMETRY_EASES.includes(entry.ease) ||
        !shapeGeometryValueValid(key, entry.value)
      )
        return problem(
          "INVALID_VALUE",
          "Invalid key " + i + " for setShapeGeometry " + key + ".",
          index
        );
      prevFrame = entry.frame;
      if (key === "path") {
        const geom = entry.value as BezierGeometry;
        if (i === 0) {
          firstVertices = geom.vertices.length;
          firstClosed = geom.closed;
        } else if (geom.vertices.length !== firstVertices || geom.closed !== firstClosed) {
          return problem(
            "INVALID_VALUE",
            "Path morph keys must all have the same vertex count and closed flag.",
            index
          );
        }
      }
    }
  }
  if (
    typeof value.innerRadius === "number" &&
    typeof value.outerRadius === "number" &&
    value.innerRadius > value.outerRadius
  )
    return problem(
      "INVALID_VALUE",
      "setShapeGeometry star innerRadius cannot exceed outerRadius.",
      index
    );
  return undefined;
}
// Stage 17 item 8 (D33): gradient fill/stroke patch validation (reuses strokeCapJoinMiterProblem).
export function isGradientPatchKeyed(patch: GradientPatch): boolean {
  for (const [key, value] of Object.entries(patch)) {
    if (!Array.isArray(value)) continue;
    if (key === "start" || key === "end") {
      if (value.length > 0 && typeof value[0] === "object" && value[0] !== null) return true;
    } else return true;
  }
  return false;
}
function gradientValueValid(key: string, value: unknown): boolean {
  const G = BATCH_CONTRACT.gradient;
  switch (key) {
    case "start":
    case "end":
      return vector(
        value,
        2,
        -BATCH_CONTRACT.geometryCoordinate,
        BATCH_CONTRACT.geometryCoordinate
      );
    case "highlightLength":
      return number(value, G.highlightLengthMin, G.highlightLengthMax);
    case "highlightAngle":
      return number(value, -G.highlightAngleBound, G.highlightAngleBound);
    case "opacity":
      return number(value, 0, 100);
    case "width":
      return number(value, 0, BATCH_CONTRACT.strokeWidth);
    default:
      return false;
  }
}
export const GRADIENT_COLORS_UNSUPPORTED_HINT =
  "Use a Gradient Ramp effect (ADBE Ramp) for two-colour gradients, or let the user set the gradient colours in After Effects.";
export function gradientPatchProblem(
  value: unknown,
  kind?: GradientKind,
  index?: number
): AgentError | undefined {
  const G = BATCH_CONTRACT.gradient;
  if (record(value) && own(value, "colors"))
    return {
      ...problem(
        "UNSUPPORTED",
        "Shape gradient colour stops (colors) are a custom gradient value that scripts cannot set.",
        index
      ),
      hint: GRADIENT_COLORS_UNSUPPORTED_HINT
    };
  if (!record(value) || Object.keys(value).length === 0)
    return problem("INVALID_VALUE", "setGradient gradient must be a nonempty patch.", index);
  const allowed = (kind === "fill" ? G.fillFields : G.strokeFields) as readonly string[];
  for (const [key, raw] of Object.entries(value)) {
    if (!allowed.includes(key)) {
      if (kind === "fill" && (G.strokeOnlyFields as readonly string[]).includes(key))
        return problem(
          "INVALID_VALUE",
          "Stroke field '" + key + "' does not apply to a gradient fill.",
          index
        );
      return problem("INVALID_VALUE", "Unknown setGradient field '" + key + "'.", index);
    }
    if (key === "lineCap" || key === "lineJoin" || key === "miterLimit") continue;
    if (key === "type") {
      if (!(typeof raw === "string" && own(BATCH_CONTRACT.gradientTypes, raw)))
        return problem("INVALID_VALUE", 'setGradient type must be "linear" or "radial".', index);
      continue;
    }
    const isPairField = (G.pairFields as readonly string[]).includes(key);
    const isKeysArray =
      Array.isArray(raw) && (!isPairField || raw.length === 0 || typeof raw[0] !== "number");
    if (!isKeysArray) {
      if (!gradientValueValid(key, raw))
        return problem("INVALID_VALUE", "Invalid " + key + " for setGradient.", index);
      continue;
    }
    if (raw.length < 1 || raw.length > BATCH_CONTRACT.limits.keys)
      return problem(
        "INVALID_VALUE",
        "setGradient " + key + " keys must contain 1-" + BATCH_CONTRACT.limits.keys + " keys.",
        index
      );
    let prevFrame = -1;
    for (let i = 0; i < raw.length; i += 1) {
      const entry = raw[i];
      if (
        !record(entry) ||
        !exact(entry, ["frame", "value", "ease"]) ||
        !integer(entry.frame, 0) ||
        entry.frame <= prevFrame ||
        typeof entry.ease !== "string" ||
        !SHAPE_GEOMETRY_EASES.includes(entry.ease) ||
        !gradientValueValid(key, entry.value)
      )
        return problem(
          "INVALID_VALUE",
          "Invalid key " + i + " for setGradient " + key + ".",
          index
        );
      prevFrame = entry.frame;
    }
  }
  const strokeIssue = strokeCapJoinMiterProblem(value, "setGradient", index);
  if (strokeIssue) return strokeIssue;
  return undefined;
}

/** The values setExpression can drive on a shape item, as native matchName paths by field. */
export function shapeExpressionFields(matchName: string): Record<string, readonly string[]> {
  const fields: Record<string, readonly string[]> = {};
  const own = (
    BATCH_CONTRACT.shapeExpressions as Record<string, Record<string, string | readonly string[]>>
  )[matchName];
  for (const [name, prop] of Object.entries(own ?? {}))
    fields[name] = typeof prop === "string" ? [prop] : prop;
  for (const type of Object.values(BATCH_CONTRACT.shapeModifiers.types))
    if (type.matchName === matchName)
      for (const [name, param] of Object.entries(
        type.params as Record<string, { kind: string; prop: readonly string[] }>
      ))
        if (param.kind !== "enum") fields[name] = param.prop;
  return fields;
}
