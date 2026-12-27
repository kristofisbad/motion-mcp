// Checkpoints (plan 0.10 feature 2): dated copies of the saved project file in
// a "Checkpoints" folder beside it, taken before risky work. File copies only:
// the project is never saved, closed or reopened; going back is the user's own
// File > Open Project.
//
// The file name carries everything: "<project> <date time> <label> [<hash>].aep".
// The hash is the start of the content's SHA-256, so clean-up can prove that a
// copy is still exactly the one made here; a copy the user worked on since is
// never deleted, and the folder needs no index file that could go stale.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import { posix, win32 } from "node:path";
import { agentError } from "@motion-mcp/contracts";
import { MotionAgentError } from "./errors";

export const CHECKPOINT_FOLDER = "Checkpoints";
/** Copies kept per project; older untouched ones are removed. */
export const CHECKPOINTS_KEPT = 10;
export const CHECKPOINT_LABEL_MAX = 40;
// Classic Windows path limit, which After Effects still has.
const MAX_WINDOWS_PATH = 259;

export interface Checkpoint {
  path: string;
  /** Local time, "2026-12-26 15:40:12". */
  takenAt: string;
  label?: string;
  sizeBytes: number;
}
export interface CheckpointSaved extends Checkpoint {
  /** False: the saved file is identical to this newest copy, so none was made. */
  created: boolean;
  /** Old copies removed to stay within the limit. */
  removed: string[];
}
export interface CheckpointList {
  folder: string;
  /** The project the copies belong to (not the open file when that is a copy). */
  project: string;
  openIsCheckpoint: boolean;
  checkpoints: Checkpoint[];
}

// The project group is greedy: a project whose own name carries a date-time
// (a Save-As copy that kept the offered checkpoint name) still parses, because
// the stamp is the last date-time before the optional label and hash.
const NAME = /^(.+) (\d{4}-\d\d-\d\d) (\d\d)-(\d\d)-(\d\d)(?: (.+))? \[([0-9a-f]{8})\]$/;

function refuse(message: string, hint?: string): never {
  throw new MotionAgentError(
    agentError("INVALID_VALUE", message, hint === undefined ? {} : { hint })
  );
}

function pathFor(path: string): typeof win32 | typeof posix {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\") ? win32 : posix;
}

interface ParsedName {
  project: string;
  takenAt: string;
  label?: string;
  hash: string;
}
/** A checkpoint's file name without its extension, or null for any other file. */
export function parseCheckpointName(stem: string): ParsedName | null {
  const match = NAME.exec(stem);
  if (match === null) return null;
  return {
    project: match[1]!,
    takenAt: `${match[2]} ${match[3]}:${match[4]}:${match[5]}`,
    ...(match[6] === undefined ? {} : { label: match[6] }),
    hash: match[7]!
  };
}

/** The label as a legal part of a Windows file name; "" when nothing is left. */
export function checkpointLabel(label: string): string {
  return label
    .replace(/[<>:"/\\|?*[\]\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, CHECKPOINT_LABEL_MAX)
    .trim();
}

function stamp(date: Date): string {
  const two = (value: number): string => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ` +
    `${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}`
  );
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

interface ProjectPlace {
  folder: string;
  stem: string;
  extension: string;
  openIsCheckpoint: boolean;
}
// When the open file is itself a checkpoint, its copies are the ones beside it.
function placeOf(projectPath: string): ProjectPlace {
  const path = pathFor(projectPath);
  const { dir, name, ext } = path.parse(projectPath);
  const parsed = path.basename(dir) === CHECKPOINT_FOLDER ? parseCheckpointName(name) : null;
  if (parsed !== null)
    return { folder: dir, stem: parsed.project, extension: ext, openIsCheckpoint: true };
  return {
    folder: path.join(dir, CHECKPOINT_FOLDER),
    stem: name,
    extension: ext,
    openIsCheckpoint: false
  };
}

/** Whether this project file is itself a checkpoint copy. */
export function isCheckpointFile(projectPath: string): boolean {
  return placeOf(projectPath).openIsCheckpoint;
}

type Found = Checkpoint & { hash: string };
/** This project's checkpoints, newest first; none when the folder is missing. */
async function find(place: ProjectPlace): Promise<Found[]> {
  const path = pathFor(place.folder);
  let names: string[];
  try {
    names = await fs.readdir(place.folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const found: Found[] = [];
  for (const name of names) {
    const { name: stem, ext } = path.parse(name);
    const parsed = parseCheckpointName(stem);
    if (
      parsed === null ||
      ext.toLowerCase() !== place.extension.toLowerCase() ||
      parsed.project.toLowerCase() !== place.stem.toLowerCase()
    )
      continue;
    const file = path.join(place.folder, name);
    const info = await fs.stat(file).catch(() => null);
    if (info === null || !info.isFile()) continue;
    found.push({
      path: file,
      takenAt: parsed.takenAt,
      ...(parsed.label === undefined ? {} : { label: parsed.label }),
      sizeBytes: info.size,
      hash: parsed.hash
    });
  }
  return found.sort((a, b) => (a.takenAt < b.takenAt ? 1 : a.takenAt > b.takenAt ? -1 : 0));
}

function visible({ path, takenAt, label, sizeBytes }: Found): Checkpoint {
  return { path, takenAt, ...(label === undefined ? {} : { label }), sizeBytes };
}

// What the user can do about the usual file problems.
function fileRefusal(error: unknown, projectPath: string): never {
  if (error instanceof MotionAgentError) throw error;
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT")
    refuse(
      "The project file is no longer at " + projectPath + ".",
      "Ask the user to save the project again (Ctrl+S or Save As), then take the checkpoint."
    );
  if (code === "ENOSPC") refuse("The drive is full, so no checkpoint was made.");
  if (code === "EACCES" || code === "EPERM" || code === "EROFS" || code === "EBUSY")
    refuse(
      "The project file or its Checkpoints folder cannot be read or written (" + code + ").",
      "Another program may be using the file, or the folder is read-only."
    );
  refuse("The checkpoint failed: " + (error instanceof Error ? error.message : String(error)));
}

export async function listCheckpoints(projectPath: string): Promise<CheckpointList> {
  const place = placeOf(projectPath);
  try {
    return {
      folder: place.folder,
      project: place.stem + place.extension,
      openIsCheckpoint: place.openIsCheckpoint,
      checkpoints: (await find(place)).map(visible)
    };
  } catch (error) {
    fileRefusal(error, projectPath);
  }
}

export async function saveCheckpoint(
  projectPath: string,
  label = "",
  now: Date = new Date()
): Promise<CheckpointSaved> {
  const path = pathFor(projectPath);
  const place = placeOf(projectPath);
  if (place.openIsCheckpoint)
    refuse(
      "The open project is itself a checkpoint copy, so working in it would change the checkpoint.",
      "Ask the user to choose File > Save As and save it outside the Checkpoints folder first."
    );
  const temp = path.join(place.folder, ".motion-mcp-" + randomUUID() + ".tmp");
  try {
    let hash = await hashFile(projectPath);
    const newest = (await find(place))[0];
    if (newest?.hash === hash.slice(0, 8) && (await hashFile(newest.path)) === hash)
      return { ...visible(newest), created: false, removed: [] };

    const text = checkpointLabel(label);
    const nameFor = (part: string): string =>
      path.join(
        place.folder,
        `${place.stem} ${stamp(now)}${part === "" ? "" : " " + part} ` +
          `[${hash.slice(0, 8)}]${place.extension}`
      );
    const room = path === win32 ? MAX_WINDOWS_PATH - nameFor("").length - 1 : Infinity;
    if (room < -1)
      refuse(
        "The project's folder and name are too long for a dated copy beside it.",
        "Ask the user to move the project to a shorter path."
      );
    const fitting = text.slice(0, Math.max(0, room)).trim();

    await fs.mkdir(place.folder, { recursive: true });
    // After Effects may save while the file is read: only a copy whose content
    // matches the original's hash counts, tried twice.
    for (let attempt = 1; ; attempt += 1) {
      await fs.copyFile(projectPath, temp);
      if ((await hashFile(temp)) === hash) break;
      if (attempt === 2)
        refuse("The project file kept changing while it was copied; try again in a moment.");
      hash = await hashFile(projectPath);
    }
    const target = nameFor(fitting);
    await fs.rename(temp, target);

    const all = await find(place);
    const removed: string[] = [];
    for (const old of all.slice(CHECKPOINTS_KEPT)) {
      // Clean-up must never fail a checkpoint that was made.
      const same = await hashFile(old.path).then(
        (content) => content.startsWith(old.hash),
        () => false
      );
      if (!same) continue;
      await fs.unlink(old.path).then(
        () => removed.push(old.path),
        () => undefined
      );
    }
    const made = all.find((item) => item.path === target);
    return {
      path: target,
      takenAt: made?.takenAt ?? "",
      ...(fitting === "" ? {} : { label: fitting }),
      sizeBytes: made?.sizeBytes ?? 0,
      created: true,
      removed
    };
  } catch (error) {
    await fs.unlink(temp).catch(() => undefined);
    fileRefusal(error, projectPath);
  }
}
