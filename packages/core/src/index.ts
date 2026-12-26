export { AeBridgeClient, type ClientOptions } from "./bridge-client";
export { startBridge, type BridgeHandle, type BridgeOptions } from "./bridge-server";
export { AE_NOT_CONNECTED_HINT, MISMATCH_HINT, MotionAgentError } from "./errors";
export { cancellable } from "./cancel";
export { parseDialogScan, scanAeDialogs, wslExe, type AeDialog } from "./ae-dialogs";
export {
  DIALOG_DETAIL_PREFIX,
  isDialogError,
  withDialogWatch,
  type DialogWatchOptions
} from "./dialog-watch";
export { USER_DATA_FOLDER, userDataDir, userPaths, type UserPaths } from "./user-paths";
export {
  CHECKPOINTS_KEPT,
  CHECKPOINT_FOLDER,
  CHECKPOINT_LABEL_MAX,
  checkpointLabel,
  isCheckpointFile,
  listCheckpoints,
  parseCheckpointName,
  saveCheckpoint,
  type Checkpoint,
  type CheckpointList,
  type CheckpointSaved
} from "./checkpoints";
export {
  DEFAULT_EXPORT_QUALITY,
  EXPORT_QUALITIES,
  EXPORT_TEMPLATES,
  aerenderArguments,
  createVideoExporter,
  defaultVideoExportDeps,
  exportFileName,
  numberedPath,
  parseRenderLog,
  sharedVideoExporter,
  validateDestination,
  type AerenderRequest,
  type ExportDestination,
  type ExportFs,
  type ExportJobState,
  type ExportProcessInfo,
  type ExportQuality,
  type ExportSpawn,
  type ExportStartRequest,
  type ExportStartResult,
  type ExportStatus,
  type RenderLogInfo,
  type VideoExporter,
  type VideoExportDeps
} from "./video-export";
export { callHost, hostScript, type CepHost } from "./host-call";
export { validatePlan } from "./plan-validator";
export { resolvedPlanProblem } from "./plan-effects";
export {
  SETTINGS_ENV,
  applyExpressionsArg,
  askBeforeApplying,
  damagedSettingsMessage,
  expressionsEnabled,
  readClaudePathSetting,
  readSettingsFile,
  setAskBeforeApplyingOverride,
  setExpressionsOverride,
  settingsFile,
  writeAskSetting,
  writeExpressionsSetting,
  type SettingsRead
} from "./settings";
export {
  EXAMPLE_SKILL_FILE,
  SKILL_LIMITS,
  enabledSkills,
  ensureSkillsFolder,
  listSkills,
  readSkill,
  setSkillOn,
  saveStyleSkill,
  type SkillPaths,
  type UserSkill
} from "./skills";
export {
  CYCLE_PARAM,
  generatedPresetFolder,
  nodePresetIo,
  patchColoramaPreset,
  readColoramaCycle,
  writeGeneratedPresets,
  type PresetIo
} from "./colorama-preset";
export { compilePlan, type CompiledPlan } from "./plan-compiler";
export { expandPlan, type PlanExpansion } from "./plan-expander";
export {
  expandTemplates,
  templateNeeds,
  type TemplateExpansion,
  type TemplateMeasure,
  type TemplateMeasures,
  type TemplateNeed
} from "./template-expander";
export {
  LIBRARY_LIMITS,
  TemplateLibraryError,
  approveTemplate,
  deleteTemplate,
  exportTemplate,
  importTemplate,
  listLibraryTemplates,
  readLibraryTemplate,
  saveDraftTemplate,
  templateIdFrom,
  usableTemplates,
  type LibraryTemplate,
  type TemplatePaths
} from "./template-library";
export {
  measureTemplate,
  type MeasureCategory,
  type MeasureComp,
  type MeasureInput,
  type MeasureKey,
  type MeasureLayer,
  type MeasureProperty
} from "./template-measure";
export { explainComp } from "./explain";
export {
  projectReport,
  readProjectFacts,
  type CheckedComp,
  type CheckedExpression,
  type CheckedItem,
  type MissingFont,
  type ProjectCheckPage,
  type ProjectFacts
} from "./project-check";
export {
  buildScene,
  fitText,
  installedFonts,
  prepareScene,
  sceneSummary,
  type PreparedScene,
  type SceneBuild
} from "./build-scene";
export {
  compileScene,
  estimateTextBox,
  safeArea,
  STYLES,
  DEFAULT_SAFE_MARGIN,
  type CompiledScene,
  type SceneTextFit,
  type SafeArea,
  type StyleDefinition
} from "./scene";
export {
  checkFrames,
  checkTargets,
  keyFrames,
  opacityKeys,
  placementTargets,
  sampleFrames,
  structuralWarnings
} from "./checks";
export {
  motionWarnings,
  type MotionLayerReport,
  type MotionReply,
  type MotionSample
} from "./motion-checks";
export {
  IDENTITY_AFFINE,
  LAYOUT_EPSILON,
  alignDeltas,
  applyAffine,
  centerAnchorDelta,
  chainMatrix2D,
  distributeDeltas,
  invertAffine,
  localMatrix2D,
  measureWorld2D,
  multiplyAffine,
  type Affine2D,
  type AlignSpec,
  type LayoutBox,
  type Rect2D,
  type Transform2D,
  type WorldMeasure
} from "./geometry";
export {
  collectRenders,
  planFrames,
  readReference,
  renderFolder,
  sweepStaleRenders,
  RENDER_FOLDER,
  type RenderedFrame
} from "./render";
export { ShownState, type CompRead, type ShownVerdict } from "./shown-state";
export {
  capturePlanContext,
  chunks,
  captureProjectContext,
  applyPlan,
  type PlanHost,
  type ApplyPlanOptions
} from "./plan-executor";
export {
  AUDIT_RETENTION,
  createAuditLog,
  pruneAuditLogs,
  type AuditEntry,
  type AuditLog,
  type AuditRetention,
  type AuditSink
} from "./audit-log";
export {
  groupFonts,
  searchFonts,
  type FontFamily,
  type FontSearch,
  type InstalledFont
} from "./fonts";
export { readTokenFile } from "./token-file";
export {
  STYLE_SKILL_FILE,
  styleSkill,
  summarizeMotion,
  type MotionKeys,
  type RawComp,
  type RawKey,
  type RawProp
} from "./motion-style";
