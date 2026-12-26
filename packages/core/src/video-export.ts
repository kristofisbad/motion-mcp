// Background MP4 export through Adobe's own renderer (aerender.exe), plan 0.10
// feature 1. The render runs detached beside the open After Effects, which
// stays usable; this module starts it, watches its log, delivers the file and
// cancels it. Everything that touches the computer is injected (fs, spawn,
// process list, clock, timers), so tests run on any platform with fakes.
//
// Facts probed on real AE 26.5.4 (2026-12-26), do not contradict them:
// - aerender starts its own hidden engine (AfterFX.com) next to the open AE.
// - Exit code 0 also on failure: trust only "Finished composition" plus the
//   output file, never the exit code.
// - Without -s and -e only the work area renders; both are always passed.
// - -s/-e count from the comp's display start frame.
// - Two renders at once leave one engine hanging: one job per computer.
// - A comp name with an apostrophe or quote hangs the render (refused upstream).
// - A project path with an apostrophe must go as an AE URI (/c/..., % and '
//   encoded, accents raw).
// - Every render writes a "<project>.aep Logs" folder beside the project.
// - Missing fonts and footage appear only as WARNING lines in the output.
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, constants as fsConstants, openSync, promises as fsPromises } from "node:fs";
import { tmpdir } from "node:os";
import { posix, win32 } from "node:path";
import { agentError } from "@motion-mcp/contracts";
import { powershellExe } from "./ae-dialogs";
import { MotionAgentError } from "./errors";
import { userPaths } from "./user-paths";

// ---------------------------------------------------------------------------
// Pure parts (unit tested without any injected dep)
// ---------------------------------------------------------------------------

export interface RenderLogInfo {
  /** A "Starting composition" line appeared. */
  started: boolean;
  /** A "Finished composition" line appeared. */
  finished: boolean;
  /** Highest frame number of any PROGRESS timecode line. */
  framesDone: number;
  /** Text after "aerender ERROR:"/"aerender Error:" (case-insensitive). */
  errors: string[];
  /** "WARNING:After Effects warning:" texts, deduplicated, without the two
   *  render-log-folder warnings and the display-start one. */
  warnings: string[];
  quality?: string;
  resolution?: string;
  /** From the Duration timecode at the comp's frame rate, when both lines exist. */
  durationFrames?: number;
}

const PROGRESS_FRAME = /^\s*PROGRESS:\s+\d+:\d+:\d+:\d+ \((\d+)\):/;
const AERENDER_ERROR = /^aerender error:\s*(.+?)\s*$/i;
const AE_WARNING = /^WARNING:After Effects warning:\s*(.+?)\s*$/;
// Noise for the user: the two warnings about the render log folder, and the
// one aerender prints for every comp whose timeline does not start at 0, before
// it applies -s (checked on AE 26.5.4: the video is right).
const NOISE_WARNING =
  /could not be created|the rendering log will not be written|^timeSpanStart of /i;

/**
 * Parses an aerender log. Tolerates a cut last line (partial lines simply match
 * nothing) and broken bytes (already replaced when the file was read).
 */
export function parseRenderLog(text: string): RenderLogInfo {
  const info: RenderLogInfo = {
    started: false,
    finished: false,
    framesDone: 0,
    errors: [],
    warnings: []
  };
  let frameRate: number | undefined;
  let duration: RegExpMatchArray | null = null;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const progress = PROGRESS_FRAME.exec(line);
    if (progress !== null) {
      const frame = Number(progress[1]);
      if (frame > info.framesDone) info.framesDone = frame;
      continue;
    }
    if (line.includes("Starting composition")) info.started = true;
    if (line.includes("Finished composition")) info.finished = true;
    const error = AERENDER_ERROR.exec(line);
    if (error !== null) {
      info.errors.push(error[1]!);
      continue;
    }
    const warning = AE_WARNING.exec(line);
    if (warning !== null) {
      const text2 = warning[1]!;
      if (!NOISE_WARNING.test(text2) && !info.warnings.includes(text2)) info.warnings.push(text2);
      continue;
    }
    const quality = /^\s*PROGRESS:\s+Quality:\s*(.+?)\s*$/.exec(line);
    if (quality !== null && quality[1] !== undefined) info.quality = quality[1];
    const resolution = /^\s*PROGRESS:\s+Resolution:\s*(.+?)\s*$/.exec(line);
    if (resolution !== null && resolution[1] !== undefined) info.resolution = resolution[1];
    const rate = /^\s*PROGRESS:\s+Frame Rate:\s*([0-9.]+)/.exec(line);
    if (rate !== null) frameRate = Number(rate[1]);
    const span = /^\s*PROGRESS:\s+Duration:\s*(\d+):(\d+):(\d+):(\d+)/.exec(line);
    if (span !== null) duration = span;
  }
  if (duration !== null && frameRate !== undefined && frameRate > 0) {
    const seconds = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
    info.durationFrames = Math.round(seconds * frameRate) + Number(duration[4]);
  }
  return info;
}

// Windows forbids these in file names; control characters too.
const FORBIDDEN_NAME_CHARS = /[<>:"/\\|?*\x00-\x1f\x7f]/g;
// Non-global twin for .test() (a global regex is stateful across calls).
const FORBIDDEN_NAME_CHAR = /[<>:"/\\|?*\x00-\x1f\x7f]/;
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * A comp name as a safe MP4 base name: forbidden characters become "-",
 * trailing dots/spaces are trimmed, Windows device names gain "_", 120
 * characters at most, empty becomes "Comp".
 */
export function exportFileName(compName: string): string {
  let name = compName.replace(FORBIDDEN_NAME_CHARS, "-").replace(/[.\s]+$/, "");
  if (name === "") name = "Comp";
  // Device names are refused even with an extension ("con.txt"), so the
  // underscore goes right after the part before the first dot.
  const dot = name.indexOf(".");
  const base = dot < 0 ? name : name.slice(0, dot);
  if (WINDOWS_DEVICE_NAME.test(base)) name = base + "_" + (dot < 0 ? "" : name.slice(dot));
  return name.length > 120 ? name.slice(0, 120) : name;
}

/** The path module a folder's own shape implies (tests run off Windows). */
function pathFor(folder: string): typeof win32 | typeof posix {
  return /^[A-Za-z]:[\\/]/.test(folder) || folder.startsWith("\\\\") ? win32 : posix;
}

/** base.mp4, base 2.mp4, base 3.mp4 ... — a taken name is never overwritten. */
export function numberedPath(folder: string, base: string, n: number): string {
  const file = n <= 1 ? base + ".mp4" : base + " " + n + ".mp4";
  return pathFor(folder).join(folder, file);
}

export type ExportDestination =
  { kind: "file"; folder: string; base: string } | { kind: "folder"; folder: string };

function refuseDestination(message: string): never {
  throw new MotionAgentError(agentError("INVALID_VALUE", message));
}

/**
 * A caller-named destination: a win32 absolute local drive path only (no UNC,
 * no \\?\, no "."/".." segments, no control characters). Ending in .mp4 means
 * that file name in that folder; no extension means a folder; any other
 * extension is refused — only .mp4 is made. isFolder: the path is known to be
 * an existing folder, whose name may contain a dot ("Project v1.2").
 */
export function validateDestination(path: string, isFolder = false): ExportDestination {
  if (typeof path !== "string" || path === "")
    refuseDestination("The export path must be a non-empty Windows path.");
  if (/[\x00-\x1f\x7f]/.test(path))
    refuseDestination("The export path must not contain control characters.");
  if (!/^[A-Za-z]:[\\/]/.test(path))
    refuseDestination(
      "The export path must be an absolute local drive path like C:\\exports\\video.mp4 (no UNC or \\\\?\\ paths)."
    );
  const segments = path.split(/[\\/]+/).filter((segment) => segment !== "");
  if (segments.some((segment) => segment === "." || segment === ".."))
    refuseDestination("The export path must not contain . or .. segments.");
  const last = segments[segments.length - 1]!;
  const dot = last.lastIndexOf(".");
  if (dot < 0 || isFolder) return { kind: "folder", folder: path };
  const extension = last.slice(dot + 1).toLowerCase();
  if (extension !== "mp4")
    refuseDestination(
      'Only .mp4 files are made; "' +
        last +
        '" has a different extension. Pass a .mp4 file name or a folder.'
    );
  const base = last.slice(0, dot);
  if (base === "") refuseDestination("The .mp4 file name must not be empty.");
  // A caller-named file must already be a legal Windows name: replacing its
  // characters here would silently change the name the user asked for, and
  // the copy would fail only after the whole render.
  if (FORBIDDEN_NAME_CHAR.test(base) || /[.\s]$/.test(base) || WINDOWS_DEVICE_NAME.test(base))
    refuseDestination(
      'The file name "' +
        base +
        '" is not a legal Windows name; choose another .mp4 name or pass a folder.'
    );
  return { kind: "file", folder: win32.dirname(path), base };
}

// Adobe's three built-in H.264 templates (probed 26.5.4). The 5 Mbps name has
// TWO spaces before "5"; that is the exact template name aerender expects.
export const EXPORT_TEMPLATES = {
  small: "H.264 - Match Render Settings -  5 Mbps",
  standard: "H.264 - Match Render Settings - 15 Mbps",
  high: "H.264 - Match Render Settings - 40 Mbps"
} as const;
export type ExportQuality = keyof typeof EXPORT_TEMPLATES;
export const EXPORT_QUALITIES: readonly ExportQuality[] = ["small", "standard", "high"];
export const DEFAULT_EXPORT_QUALITY: ExportQuality = "standard";

export interface AerenderRequest {
  projectPath: string;
  compName: string;
  quality: ExportQuality;
  /** Comp frame of the display start (frame 0 of the timeline). */
  displayStartFrame: number;
  /** First frame to render, relative to the display start, inclusive. */
  fromFrame: number;
  /** Last frame to render, relative to the display start, inclusive. */
  toFrame: number;
  output: string;
}

// An apostrophe in a path (project, or the user's temp folder) breaks aerender's argument parsing; AE
// accepts the path as a URI then: /c/Users/... with only % and ' encoded
// (accents stay raw, probed 26.5.4).
function aeUri(windowsPath: string): string {
  const slashes = windowsPath
    .replace(/\\/g, "/")
    .replace(/^([A-Za-z]):/, (_m, drive: string) => "/" + drive.toLowerCase());
  return slashes.replace(/%/g, "%25").replace(/'/g, "%27");
}

/**
 * The aerender argument array. -s and -e are ALWAYS both passed (otherwise
 * only the work area renders) and count from the comp's display start frame.
 * No -RStemplate: the render settings stay the comp's own.
 */
export function aerenderArguments(request: AerenderRequest): string[] {
  const project = request.projectPath.includes("'")
    ? aeUri(request.projectPath)
    : request.projectPath;
  return [
    "-project",
    project,
    "-comp",
    request.compName,
    "-OMtemplate",
    EXPORT_TEMPLATES[request.quality],
    "-s",
    String(request.displayStartFrame + request.fromFrame),
    "-e",
    String(request.displayStartFrame + request.toFrame),
    "-output",
    request.output.includes("'") ? aeUri(request.output) : request.output
  ];
}

// ---------------------------------------------------------------------------
// The exporter: one computer-wide job, state in a file so several server
// processes (panel HTTP, one stdio server per client) share it.
// ---------------------------------------------------------------------------

export type ExportJobStateName = "running" | "done" | "failed" | "cancelled";

export interface ExportJobState {
  id: string;
  state: ExportJobStateName;
  compName: string;
  projectPath: string;
  /** Final delivered path; set when done. */
  output?: string;
  wantedFolder: string;
  wantedBase: string;
  tempFolder: string;
  /** The aerender.exe pid; 0 once nothing is left to watch. */
  pid: number;
  startedAt: number;
  finishedAt?: number;
  totalFrames: number;
  message?: string;
  warnings: string[];
  /** Whether "<project> Logs" existed before the job (cleanup removes it only
   *  when it did not). */
  logsFolderExisted: boolean;
  /** When the first rendered frame was seen (remaining-time estimate). */
  firstFrameAt?: number;
  /** When the log first said "Finished composition"; delivery waits for
   *  aerender to exit, so nothing still writes to or locks the video. */
  renderedAt?: number;
}

export interface ExportProcessInfo {
  pid: number;
  name: string;
  commandLine: string;
}

/** The fs subset the exporter needs; the real one is nodeExportFs below. */
export interface ExportFs {
  readText(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
  /** Creates the file only when absent; false on EEXIST (lock files). */
  writeExclusive(path: string, text: string): Promise<boolean>;
  rename(from: string, to: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  /** Recursive force delete; only ever called on the job's own temp folder. */
  removeTree(path: string): Promise<void>;
  removeFile(path: string): Promise<void>;
  /** Removes an empty directory; fails when it is not empty. */
  removeDir(path: string): Promise<void>;
  list(path: string): Promise<string[]>;
  stat(path: string): Promise<{ size: number; mtimeMs: number; directory: boolean }>;
  openWrite(path: string): Promise<number>;
  close(fd: number): Promise<void>;
  /** copyFile with COPYFILE_EXCL: never overwrites. */
  copyExclusive(from: string, to: string): Promise<void>;
}

export type ExportSpawn = (
  file: string,
  args: string[],
  options: { detached: boolean; stdio: ["ignore", number, number]; windowsHide: boolean }
) => { pid: number; unref(): void };

export interface VideoExportDeps {
  platform: string;
  /** This process's pid, written into lock files. */
  pid: number;
  /** <userPaths().dir>/exports — the state file and the lock files live here. */
  stateDir: string;
  /** The OS temp dir; job folders go to <tempDir>/motion-mcp-exports/<id>/. */
  tempDir: string;
  fs: ExportFs;
  spawn: ExportSpawn;
  /** The running aerender.exe and AfterFX.com processes with their command
   *  lines (PowerShell, about 1 s of CPU: never on every poll). */
  processes(): Promise<ExportProcessInfo[]>;
  /** taskkill /PID <pid> /T /F — by pid only, never by image name. */
  killTree(pid: number): Promise<void>;
  /** Cheap check that some process has this pid (it may be a reused one). */
  pidExists(pid: number): boolean;
  sleep(ms: number): Promise<void>;
  now(): number;
  /** An unref'd repeating timer; returns a stop function. */
  every(ms: number, fn: () => void): () => void;
  newId(): string;
}

export interface ExportStartRequest {
  compName: string;
  projectPath: string;
  /** status().installPath: the Support Files folder or the install folder. */
  installPath: string | null;
  quality: ExportQuality;
  /** Frame range relative to the comp's display start frame, both inclusive. */
  fromFrame: number;
  toFrame: number;
  displayStartFrame: number;
  /** Raw caller path; validated here. Omit for the default Exports folder. */
  destination?: string;
}

export interface ExportStartResult {
  id: string;
  state: "running";
  comp: string;
  totalFrames: number;
  folder: string;
}

export interface ExportStatus {
  state: "none" | ExportJobStateName;
  comp?: string;
  framesDone: number;
  totalFrames: number;
  percent: number;
  elapsedSeconds: number;
  remainingSeconds?: number;
  output?: string;
  sizeBytes?: number;
  message?: string;
  warnings: string[];
}

export interface VideoExporter {
  start(request: ExportStartRequest): Promise<ExportStartResult>;
  status(): Promise<ExportStatus>;
  cancel(): Promise<ExportStatus>;
  settle(): Promise<void>;
  /** After a restart: settle an old job and restart the watch timer. */
  resume(): Promise<void>;
}

const JOB_FILE = "job.json";
const START_LOCK = "start.lock";
const SETTLE_LOCK = "settle.lock";
// A lock older than this is from a dead process and is ignored.
const LOCK_STALE_MS = 30_000;
const SETTLE_INTERVAL_MS = 2_000;
// Alive but no log output beyond the version line for this long: not started.
const NO_OUTPUT_TIMEOUT_MS = 120_000;
// aerender normally exits about a second after its last log line; one that still
// lives this long after finishing is stopped, then the video is delivered.
const FINISHED_LINGER_MS = 20_000;
// The full process scan confirms at most this often that the pid is still
// aerender.exe; in between the cheap pid check is enough.
const SCAN_INTERVAL_MS = 15_000;
// A held lock is renewed this often: copying a long video can take longer than
// LOCK_STALE_MS, and a second process must not deliver it again meanwhile.
const LOCK_RENEW_MS = 10_000;
const CANCEL_TRIES = 20;
const CANCEL_RETRY_MS = 250;
const EXPORTS_ROOT = "motion-mcp-exports";
const TEMP_VIDEO = "video.mp4";
const RENDER_LOG = "render.log";
const MAX_NAME_NUMBER = 10_000;

function refuseExport(
  code: "UNSUPPORTED" | "AE_BUSY" | "INVALID_VALUE" | "RENDER_FAILED",
  message: string
): never {
  throw new MotionAgentError(
    agentError(
      code,
      message,
      code === "AE_BUSY"
        ? { retryable: true, hint: "See how far it is with ae_export_video action status." }
        : {}
    )
  );
}

function isJobState(value: unknown): value is ExportJobState {
  if (typeof value !== "object" || value === null) return false;
  const job = value as Record<string, unknown>;
  return (
    typeof job.id === "string" &&
    job.id !== "" &&
    (job.state === "running" ||
      job.state === "done" ||
      job.state === "failed" ||
      job.state === "cancelled") &&
    typeof job.compName === "string" &&
    typeof job.projectPath === "string" &&
    typeof job.wantedFolder === "string" &&
    typeof job.wantedBase === "string" &&
    typeof job.tempFolder === "string" &&
    typeof job.pid === "number" &&
    Number.isFinite(job.pid) &&
    typeof job.startedAt === "number" &&
    Number.isFinite(job.startedAt) &&
    typeof job.totalFrames === "number" &&
    Number.isFinite(job.totalFrames) &&
    typeof job.logsFolderExisted === "boolean" &&
    Array.isArray(job.warnings) &&
    job.warnings.every((warning) => typeof warning === "string")
  );
}

/** The warning when the render did not use Best quality / Full resolution. */
function renderSettingsWarning(info: RenderLogInfo): string | null {
  const qualityOff = info.quality !== undefined && info.quality !== "Best";
  const resolutionOff = info.resolution !== undefined && info.resolution !== "Full";
  if (!qualityOff && !resolutionOff) return null;
  return (
    "your default render settings are Quality " +
    (info.quality ?? "?") +
    ", Resolution " +
    (info.resolution ?? "?") +
    "; the export used them instead of Best/Full"
  );
}

export function createVideoExporter(deps: VideoExportDeps): VideoExporter {
  const path = pathFor(deps.stateDir);
  const stateFile = path.join(deps.stateDir, JOB_FILE);
  const exportsRoot = pathFor(deps.tempDir).join(deps.tempDir, EXPORTS_ROOT);
  let stopTimer: (() => void) | undefined;
  let lastScan = Number.NEGATIVE_INFINITY;

  const now = () => deps.now();

  async function readTextSafe(file: string): Promise<string> {
    try {
      return await deps.fs.readText(file);
    } catch {
      return "";
    }
  }
  async function statSafe(
    file: string
  ): Promise<{ size: number; mtimeMs: number; directory: boolean } | null> {
    try {
      return await deps.fs.stat(file);
    } catch {
      return null;
    }
  }
  async function tryProcesses(): Promise<ExportProcessInfo[] | null> {
    try {
      return await deps.processes();
    } catch {
      return null;
    }
  }

  async function readJob(): Promise<ExportJobState | null> {
    let raw: unknown;
    try {
      raw = JSON.parse(await deps.fs.readText(stateFile));
    } catch {
      return null; // Missing or damaged: counts as no job.
    }
    return isJobState(raw) ? raw : null;
  }

  async function writeJob(job: ExportJobState): Promise<void> {
    // Atomic: a damaged half-written state must never be read as a job.
    const temporary = stateFile + "." + deps.pid + ".tmp";
    await deps.fs.writeText(temporary, JSON.stringify(job));
    await deps.fs.rename(temporary, stateFile);
  }

  /** Exclusive lock file holding pid/time; ignored when older than 30 s. */
  async function claimLock(name: string): Promise<boolean> {
    await deps.fs.mkdir(deps.stateDir);
    const lockFile = path.join(deps.stateDir, name);
    const content = JSON.stringify({ pid: deps.pid, at: now() });
    if (await deps.fs.writeExclusive(lockFile, content)) return true;
    let stale = true;
    try {
      const held = JSON.parse(await deps.fs.readText(lockFile)) as { at?: unknown };
      stale = typeof held.at !== "number" || now() - held.at > LOCK_STALE_MS;
    } catch {
      stale = true;
    }
    if (!stale) return false;
    await deps.fs.removeFile(lockFile).catch(() => undefined);
    return await deps.fs.writeExclusive(lockFile, content);
  }
  async function releaseLock(name: string): Promise<void> {
    await deps.fs.removeFile(path.join(deps.stateDir, name)).catch(() => undefined);
  }

  function logPath(job: ExportJobState): string {
    return pathFor(job.tempFolder).join(job.tempFolder, RENDER_LOG);
  }
  function tempVideoPath(job: ExportJobState): string {
    return pathFor(job.tempFolder).join(job.tempFolder, TEMP_VIDEO);
  }

  /** True when the log holds anything beyond the aerender version line. */
  function logHasOutput(text: string): boolean {
    return text
      .split(/\r\n|\r|\n/)
      .slice(1)
      .some((line) => line.trim() !== "");
  }

  /** taskkill only when the pid exists AND is still aerender.exe. */
  async function stopAerender(pid: number, procs: ExportProcessInfo[] | null): Promise<void> {
    const list = procs ?? (await tryProcesses());
    if (list === null) return;
    const mine = list.find((proc) => proc.pid === pid);
    // A reused pid now belongs to another program: never kill it.
    if (mine === undefined || !/^aerender\.exe$/i.test(mine.name)) return;
    await deps.killTree(pid).catch(() => undefined);
  }

  async function resolveAerender(installPath: string | null): Promise<string> {
    if (installPath === null || installPath === "")
      refuseExport(
        "UNSUPPORTED",
        "The After Effects install folder is unknown; reconnect the panel and try again."
      );
    // status() reports the Support Files folder; accept the install folder too.
    const candidates = [
      win32.join(installPath, "aerender.exe"),
      win32.join(installPath, "Support Files", "aerender.exe")
    ];
    for (const candidate of candidates) {
      const found = await statSafe(candidate);
      if (found !== null && !found.directory) return candidate;
    }
    refuseExport(
      "UNSUPPORTED",
      "aerender.exe was not found in the After Effects install (" +
        installPath +
        "). Check the installation and reconnect the panel."
    );
  }

  async function resolveDestination(
    request: ExportStartRequest
  ): Promise<{ folder: string; base: string }> {
    if (request.destination !== undefined) {
      const named = /^[A-Za-z]:[\\/]/.test(request.destination)
        ? await statSafe(request.destination)
        : null;
      const destination = validateDestination(request.destination, named?.directory === true);
      const folder = destination.folder;
      const found = await statSafe(folder);
      if (found === null || !found.directory)
        refuseExport(
          "INVALID_VALUE",
          "The folder " +
            folder +
            " does not exist. Create it first, or omit path to use the default Exports folder beside the project."
        );
      return {
        folder,
        base: destination.kind === "file" ? destination.base : exportFileName(request.compName)
      };
    }
    // Default: an Exports folder beside the .aep, created when missing.
    const folder = win32.join(win32.dirname(request.projectPath), "Exports");
    await deps.fs.mkdir(folder);
    return { folder, base: exportFileName(request.compName) };
  }

  /** Copy the finished video to the first free numbered name, then done. */
  async function deliver(job: ExportJobState, info: RenderLogInfo): Promise<void> {
    const settingsWarning = renderSettingsWarning(info);
    const warnings = [...info.warnings];
    if (settingsWarning !== null) warnings.push(settingsWarning);
    for (let n = 1; n <= MAX_NAME_NUMBER; n += 1) {
      const target = numberedPath(job.wantedFolder, job.wantedBase, n);
      try {
        await deps.fs.copyExclusive(tempVideoPath(job), target);
        job.state = "done";
        job.output = target;
        job.finishedAt = now();
        job.warnings = warnings;
        job.pid = 0;
        await writeJob(job);
        await cleanup(job);
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
        // Disk full, no permission: the finished file stays in the temp folder.
        job.state = "failed";
        job.finishedAt = now();
        job.warnings = warnings;
        job.message =
          "The video was rendered but could not be copied to " +
          job.wantedFolder +
          " (" +
          (error instanceof Error ? error.message : String(error)) +
          "). The finished file is still in " +
          job.tempFolder +
          ".";
        await writeJob(job);
        await cleanup(job, { keepTempFolder: true });
        return;
      }
    }
    job.state = "failed";
    job.finishedAt = now();
    job.message = "Every numbered file name in " + job.wantedFolder + " is taken.";
    await writeJob(job);
    await cleanup(job, { keepTempFolder: true });
  }

  /**
   * Cleanup after done/failed/cancelled: only this job's own leftovers — its
   * AfterFX.com engines (command line contains the job id), its temp folder
   * (a direct child of the exports root) and aerender's log lines beside the
   * project. Never anything else.
   */
  async function cleanup(
    job: ExportJobState,
    options: { keepTempFolder?: boolean } = {}
  ): Promise<void> {
    const procs = await tryProcesses();
    if (procs !== null) {
      for (const proc of procs) {
        if (/^AfterFX\.com$/i.test(proc.name) && proc.commandLine.includes(job.id))
          await deps.killTree(proc.pid).catch(() => undefined);
      }
    }
    if (options.keepTempFolder !== true) {
      const jobPath = pathFor(job.tempFolder);
      if (jobPath.dirname(job.tempFolder) === exportsRoot && job.tempFolder !== exportsRoot)
        await deps.fs.removeTree(job.tempFolder).catch(() => undefined);
    }
    const logsFolder = job.projectPath + " Logs";
    let names: string[] | null = null;
    try {
      names = await deps.fs.list(logsFolder);
    } catch {
      names = null;
    }
    if (names === null) return;
    const logsPath = pathFor(logsFolder);
    for (const name of names) {
      if (!/^AE .*\.txt$/.test(name)) continue;
      const file = logsPath.join(logsFolder, name);
      const found = await statSafe(file);
      if (found === null || found.directory || found.mtimeMs <= job.startedAt) continue;
      const text = await readTextSafe(file);
      if (!text.includes(job.id)) continue;
      await deps.fs.removeFile(file).catch(() => undefined);
    }
    if (!job.logsFolderExisted) {
      let rest: string[] | null = null;
      try {
        rest = await deps.fs.list(logsFolder);
      } catch {
        rest = null;
      }
      if (rest !== null && rest.length === 0)
        await deps.fs.removeDir(logsFolder).catch(() => undefined);
    }
  }

  /** Whether the job's aerender still runs; null when that cannot be told. */
  async function aerenderAlive(job: ExportJobState): Promise<boolean | null> {
    if (!deps.pidExists(job.pid)) return false;
    if (now() - lastScan < SCAN_INTERVAL_MS) return true;
    const procs = await tryProcesses();
    if (procs === null) return null;
    lastScan = now();
    return procs.some((proc) => proc.pid === job.pid && /^aerender\.exe$/i.test(proc.name));
  }

  /**
   * A running job: deliver, fail, or stop a hang. Delivery waits until aerender
   * exited (or lingered too long); finishNow skips that wait for a cancel.
   */
  async function settleRunning(job: ExportJobState, finishNow = false): Promise<void> {
    const text = await readTextSafe(logPath(job));
    const info = parseRenderLog(text);
    const firstFrame = info.framesDone > 0 && job.firstFrameAt === undefined;
    const rendered = info.finished && job.renderedAt === undefined;
    if (firstFrame) job.firstFrameAt = now();
    if (rendered) job.renderedAt = now();
    if (firstFrame || rendered) await writeJob(job);
    const alive = await aerenderAlive(job);
    const overdue =
      job.renderedAt !== undefined && (finishNow || now() - job.renderedAt >= FINISHED_LINGER_MS);
    if (alive === false || overdue) {
      if (alive !== false) await stopAerender(job.pid, null);
      // Read the log ONCE more: the last lines may have arrived with the exit.
      const last = parseRenderLog(await readTextSafe(logPath(job)));
      const video = await statSafe(tempVideoPath(job));
      if (last.finished && video !== null && !video.directory && video.size > 0) {
        await deliver(job, last);
        return;
      }
      // Exit codes are worthless (0 also on failure): the log's error lines.
      await fail(
        job,
        last.errors.length > 0
          ? last.errors.join("; ")
          : last.finished
            ? "The renderer reported finishing but no video file was written."
            : "The renderer stopped before finishing the composition.",
        last.warnings
      );
      return;
    }
    if (alive && !logHasOutput(text) && now() - job.startedAt >= NO_OUTPUT_TIMEOUT_MS) {
      await stopAerender(job.pid, null);
      await fail(
        job,
        "The renderer did not start: no log output beyond the version line for 120 s. It was stopped.",
        info.warnings
      );
    }
  }

  async function fail(job: ExportJobState, message: string, warnings: string[]): Promise<void> {
    job.state = "failed";
    job.finishedAt = now();
    job.message = message;
    job.warnings = warnings;
    job.pid = 0;
    await writeJob(job);
    await cleanup(job);
  }

  async function settleLocked(finishNow = false): Promise<void> {
    const job = await readJob();
    if (job !== null && job.state === "running") await settleRunning(job, finishNow);
  }

  async function withSettleLock(run: () => Promise<void>): Promise<boolean> {
    if (!(await claimLock(SETTLE_LOCK))) return false;
    const stopRenewing = deps.every(LOCK_RENEW_MS, () => {
      void deps.fs
        .writeText(
          path.join(deps.stateDir, SETTLE_LOCK),
          JSON.stringify({ pid: deps.pid, at: now() })
        )
        .catch(() => undefined);
    });
    try {
      await run();
      return true;
    } finally {
      stopRenewing();
      await releaseLock(SETTLE_LOCK);
    }
  }

  async function settle(): Promise<void> {
    // Nothing running: no lock and no process check, so idle polls cost a read.
    if ((await readJob())?.state !== "running") return;
    await withSettleLock(settleLocked);
  }

  function ensureTimer(): void {
    if (stopTimer !== undefined) return;
    stopTimer = deps.every(SETTLE_INTERVAL_MS, () => {
      void (async () => {
        await settle();
        if ((await readJob())?.state === "running") return;
        stopTimer?.();
        stopTimer = undefined;
        // A locked state file or a failed copy step is retried on the next tick;
        // an unhandled rejection would end the whole server.
      })().catch(() => undefined);
    });
  }

  async function status(): Promise<ExportStatus> {
    await settle();
    const job = await readJob();
    if (job === null)
      return {
        state: "none",
        framesDone: 0,
        totalFrames: 0,
        percent: 0,
        elapsedSeconds: 0,
        warnings: []
      };
    if (job.state === "running") {
      const info = parseRenderLog(await readTextSafe(logPath(job)));
      const framesDone = Math.min(info.framesDone, job.totalFrames);
      const percent =
        job.totalFrames > 0 ? Math.min(100, Math.round((framesDone / job.totalFrames) * 100)) : 0;
      let remainingSeconds: number | undefined;
      // Only after 5 frames, from the time since the first frame was seen.
      if (framesDone >= 5 && job.firstFrameAt !== undefined) {
        const span = (now() - job.firstFrameAt) / 1000;
        if (span > 0) {
          const rate = framesDone / span;
          if (rate > 0)
            remainingSeconds = Math.max(0, Math.round((job.totalFrames - framesDone) / rate));
        }
      }
      return {
        state: "running",
        comp: job.compName,
        framesDone,
        totalFrames: job.totalFrames,
        percent,
        elapsedSeconds: Math.round((now() - job.startedAt) / 1000),
        ...(remainingSeconds === undefined ? {} : { remainingSeconds }),
        warnings: info.warnings
      };
    }
    const info = parseRenderLog(await readTextSafe(logPath(job)));
    const framesDone =
      job.state === "done" ? job.totalFrames : Math.min(info.framesDone, job.totalFrames);
    let sizeBytes: number | undefined;
    if (job.output !== undefined) {
      const delivered = await statSafe(job.output);
      if (delivered !== null && !delivered.directory) sizeBytes = delivered.size;
    }
    return {
      state: job.state,
      comp: job.compName,
      framesDone,
      totalFrames: job.totalFrames,
      percent:
        job.totalFrames > 0 ? Math.min(100, Math.round((framesDone / job.totalFrames) * 100)) : 0,
      elapsedSeconds: Math.round(((job.finishedAt ?? now()) - job.startedAt) / 1000),
      ...(job.output === undefined ? {} : { output: job.output }),
      ...(sizeBytes === undefined ? {} : { sizeBytes }),
      ...(job.message === undefined ? {} : { message: job.message }),
      warnings: job.warnings
    };
  }

  async function start(request: ExportStartRequest): Promise<ExportStartResult> {
    if (deps.platform !== "win32")
      refuseExport("UNSUPPORTED", "Video export runs on Windows only (aerender.exe).");
    if (
      !Number.isSafeInteger(request.fromFrame) ||
      !Number.isSafeInteger(request.toFrame) ||
      request.fromFrame < 0 ||
      request.toFrame < request.fromFrame
    )
      refuseExport("INVALID_VALUE", "The frame range must be 0 <= fromFrame <= toFrame.");
    if (!(await claimLock(START_LOCK)))
      refuseExport(
        "AE_BUSY",
        "Another export is starting on this computer; try again in a few seconds."
      );
    try {
      // Settle an old job first: a finished one may still be deliverable.
      await settle();
      const old = await readJob();
      if (old !== null && old.state === "running") {
        const info = parseRenderLog(await readTextSafe(logPath(old)));
        refuseExport(
          "AE_BUSY",
          'An export of "' +
            old.compName +
            '" is already running (' +
            info.framesDone +
            "/" +
            old.totalFrames +
            " frames). Wait for it to finish or cancel it."
        );
      }
      // One render at a time for the whole computer: two at once hang.
      const procs = await deps.processes();
      const foreign = procs.find((proc) => /^(aerender\.exe|AfterFX\.com)$/i.test(proc.name));
      if (foreign !== undefined)
        refuseExport(
          "AE_BUSY",
          "Another After Effects render is already running (" +
            foreign.name +
            ", pid " +
            foreign.pid +
            "); two renders at once hang. Wait for it to finish, then export again."
        );
      const aerender = await resolveAerender(request.installPath);
      const destination = await resolveDestination(request);
      const id = deps.newId();
      const tempFolder = pathFor(deps.tempDir).join(deps.tempDir, EXPORTS_ROOT, id);
      await deps.fs.mkdir(tempFolder);
      const totalFrames = request.toFrame - request.fromFrame + 1;
      const logsFolderExisted = (await statSafe(request.projectPath + " Logs")) !== null;
      const fd = await deps.fs.openWrite(pathFor(tempFolder).join(tempFolder, RENDER_LOG));
      let child: { pid: number; unref(): void } | undefined;
      try {
        child = deps.spawn(
          aerender,
          aerenderArguments({
            projectPath: request.projectPath,
            compName: request.compName,
            quality: request.quality,
            displayStartFrame: request.displayStartFrame,
            fromFrame: request.fromFrame,
            toFrame: request.toFrame,
            output: pathFor(tempFolder).join(tempFolder, TEMP_VIDEO)
          }),
          { detached: true, stdio: ["ignore", fd, fd], windowsHide: true }
        );
      } catch (error) {
        refuseExport(
          "RENDER_FAILED",
          "aerender.exe could not be started (" +
            (error instanceof Error ? error.message : String(error)) +
            ")."
        );
      } finally {
        await deps.fs.close(fd).catch(() => undefined);
        if (child === undefined) await deps.fs.removeTree(tempFolder).catch(() => undefined);
      }
      child.unref();
      lastScan = Number.NEGATIVE_INFINITY;
      const job: ExportJobState = {
        id,
        state: "running",
        compName: request.compName,
        projectPath: request.projectPath,
        wantedFolder: destination.folder,
        wantedBase: destination.base,
        tempFolder,
        pid: child.pid,
        startedAt: now(),
        totalFrames,
        warnings: [],
        logsFolderExisted
      };
      await writeJob(job);
      ensureTimer();
      return {
        id,
        state: "running",
        comp: request.compName,
        totalFrames,
        folder: destination.folder
      };
    } finally {
      await releaseLock(START_LOCK);
    }
  }

  async function cancel(): Promise<ExportStatus> {
    const stop = async (): Promise<void> => {
      // A job that finished meanwhile is delivered, not cancelled.
      await settleLocked(true);
      const job = await readJob();
      if (job === null || job.state !== "running") return;
      const procs = await tryProcesses();
      if (procs === null)
        refuseExport("RENDER_FAILED", "The render could not be stopped; cancel again.");
      await stopAerender(job.pid, procs);
      job.state = "cancelled";
      job.finishedAt = now();
      job.message = "Cancelled; the partial render was deleted.";
      job.pid = 0;
      await writeJob(job);
      await cleanup(job);
    };
    // Another process may hold the lock for a moment; a cancel must not be lost.
    for (let attempt = 1; !(await withSettleLock(stop)); attempt += 1) {
      if (attempt >= CANCEL_TRIES)
        refuseExport("AE_BUSY", "The export is just being finished; check its status.");
      await deps.sleep(CANCEL_RETRY_MS);
    }
    return await status();
  }

  async function resume(): Promise<void> {
    if ((await readJob())?.state !== "running") return;
    ensureTimer();
    await settle();
  }

  return { start, status, cancel, settle, resume };
}

// ---------------------------------------------------------------------------
// Real Windows defaults (injected in tests)
// ---------------------------------------------------------------------------

const nodeExportFs: ExportFs = {
  readText: (file) => fsPromises.readFile(file, "utf8"),
  writeText: (file, text) => fsPromises.writeFile(file, text, "utf8"),
  writeExclusive: async (file, text) => {
    try {
      await fsPromises.writeFile(file, text, { flag: "wx" });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    }
  },
  // Windows refuses the swap while another process reads the old file.
  rename: async (from, to) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await fsPromises.rename(from, to);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt >= 10 || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY"))
          throw error;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  },
  mkdir: async (folder) => {
    await fsPromises.mkdir(folder, { recursive: true });
  },
  removeTree: (folder) =>
    // A stopped engine holds its files for a moment.
    fsPromises.rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }),
  removeFile: (file) => fsPromises.unlink(file),
  removeDir: (folder) => fsPromises.rmdir(folder),
  list: (folder) => fsPromises.readdir(folder),
  stat: async (file) => {
    const found = await fsPromises.stat(file);
    return { size: found.size, mtimeMs: found.mtimeMs, directory: found.isDirectory() };
  },
  openWrite: async (file) => openSync(file, "w"),
  close: async (fd) => closeSync(fd),
  copyExclusive: (from, to) => fsPromises.copyFile(from, to, fsConstants.COPYFILE_EXCL)
};

const realSpawn: ExportSpawn = (file, args, options) => {
  const child = spawn(file, args, {
    detached: options.detached,
    stdio: options.stdio,
    windowsHide: options.windowsHide
  });
  // Without a listener a failed start would end the whole server.
  child.on("error", () => undefined);
  if (child.pid === undefined) throw new Error("no process was created");
  return { pid: child.pid, unref: () => child.unref() };
};

// Full paths, never bare names: another program on PATH must not run instead.
function taskkillExe(env: Record<string, string | undefined> = process.env): string {
  return win32.join(env.SystemRoot || env.windir || "C:\\Windows", "System32", "taskkill.exe");
}

const PROCESS_LIST_SCRIPT =
  "Get-CimInstance Win32_Process -Filter \"Name='aerender.exe' OR Name='AfterFX.com'\" | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress";

function runTool(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { timeout: 15_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    );
  });
}

async function realProcesses(): Promise<ExportProcessInfo[]> {
  const stdout = await runTool(powershellExe(), [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    PROCESS_LIST_SCRIPT
  ]);
  // No match prints nothing. Unreadable output throws: it must never look like
  // "no renderer is running".
  const value: unknown = JSON.parse(stdout.trim() || "[]");
  const items = Array.isArray(value) ? value : [value];
  const processes: ExportProcessInfo[] = [];
  for (const item of items) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const pid = Number(record.ProcessId);
    const name = typeof record.Name === "string" ? record.Name : "";
    if (!Number.isInteger(pid) || pid <= 0 || name === "") continue;
    processes.push({
      pid,
      name,
      commandLine: typeof record.CommandLine === "string" ? record.CommandLine : ""
    });
  }
  return processes;
}

async function realKillTree(pid: number): Promise<void> {
  await runTool(taskkillExe(), ["/PID", String(pid), "/T", "/F"]);
}

export function defaultVideoExportDeps(): VideoExportDeps {
  return {
    platform: process.platform,
    pid: process.pid,
    stateDir: userPaths().exportsDir,
    tempDir: tmpdir(),
    fs: nodeExportFs,
    spawn: realSpawn,
    processes: realProcesses,
    killTree: realKillTree,
    pidExists: (pid) => {
      try {
        process.kill(pid, 0); // Signal 0 only asks whether the process exists.
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
      }
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    every: (ms, fn) => {
      const timer = setInterval(fn, ms);
      (timer as { unref?: () => void }).unref?.();
      return () => clearInterval(timer);
    },
    newId: () => randomUUID()
  };
}

// The real exporter is shared per process: every server (panel HTTP, stdio)
// in this process watches the same computer-wide job through the state file.
let shared: VideoExporter | undefined;
export function sharedVideoExporter(): VideoExporter {
  if (shared === undefined) shared = createVideoExporter(defaultVideoExportDeps());
  return shared;
}
