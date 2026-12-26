import { existsSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentError,
  BATCH_CONTRACT,
  imageFile,
  LIMITS,
  type EditPlan,
  type JsonValue
} from "@motion-mcp/contracts";
import { decodeImage, prepareFrame, type PngImage } from "@motion-mcp/visual";
import { MotionAgentError } from "./errors";
import { sampleFrames } from "./checks";

export const RENDER_FOLDER = "ae-motion-agent-renders";
const STALE_MS = 60 * 60 * 1000;
export interface RenderedFrame {
  frame: number;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  png: Uint8Array;
}
export function renderFolder(): string {
  return join(tmpdir(), RENDER_FOLDER);
}
function samePath(a: string, b: string): boolean {
  const left = realpathSync.native(a),
    right = realpathSync.native(b);
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}
function fail(message: string): never {
  throw new MotionAgentError(agentError("RENDER_FAILED", message));
}
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const PNG_IEND = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
function hasCompletePng(bytes: Uint8Array): boolean {
  return (
    bytes.length >= PNG_SIGNATURE.length + PNG_IEND.length &&
    PNG_SIGNATURE.every((value, index) => bytes[index] === value) &&
    PNG_IEND.every((value, index) => bytes[bytes.length - PNG_IEND.length + index] === value)
  );
}
function isPermanentPngError(message: string): boolean {
  return (
    message.includes("exceeds the visual comparison limit") ||
    message.includes("exceed the visual comparison limit") ||
    message.includes("are supported") ||
    message.includes("not supported") ||
    message.includes("Unsupported PNG")
  );
}
// Distinct key/timing frames a plan wrote, evenly sampled to the render limit.
export function planFrames(plan: EditPlan): number[] {
  const frames = new Set<number>();
  for (const op of plan.operations) {
    if (op.op === "setKeyframes") for (const key of op.keys) frames.add(key.frame);
    if (op.op === "setTiming")
      for (const frame of [op.timing.startFrame, op.timing.inFrame])
        if (frame !== undefined && frame >= 0) frames.add(frame);
  }
  return sampleFrames(frames);
}
// Reads the PNGs a renderFrame reply names. Only files under the render folder
// named <requestId>-<index>.png are accepted; they are deleted afterwards.
export async function collectRenders(
  data: JsonValue,
  requestId: string,
  maxSize: number,
  timeoutMs: number = LIMITS.renderTimeoutMs
): Promise<{ background: number[]; frames: RenderedFrame[] }> {
  const reply = data as { background?: unknown; files?: { frame: number; path: string }[] };
  if (
    !Array.isArray(reply.files) ||
    !Array.isArray(reply.background) ||
    reply.files.length === 0 ||
    reply.files.length > LIMITS.renderFrames
  )
    throw new MotionAgentError(agentError("PROTOCOL_MISMATCH", "Invalid render reply."));
  const background = reply.background.map(Number);
  const expected = reply.files.map((_, index) =>
    join(renderFolder(), requestId + "-" + index + ".png")
  );
  const frames: RenderedFrame[] = [];
  const deadline = Date.now() + timeoutMs;
  try {
    for (const [index, file] of reply.files.entries()) {
      const path = expected[index]!;
      let prepared: ReturnType<typeof prepareFrame> | undefined;
      while (prepared === undefined) {
        if (existsSync(path)) {
          if (typeof file.path !== "string" || !existsSync(file.path) || !samePath(file.path, path))
            fail("The host named a render file outside the render folder.");
          let bytes: Uint8Array | undefined;
          try {
            bytes = readFileSync(path);
            prepared = prepareFrame(bytes, maxSize);
            break;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (bytes !== undefined && (hasCompletePng(bytes) || isPermanentPngError(message)))
              fail("Frame " + file.frame + " could not be decoded: " + message);
            // Still being written: AE returns before the PNG is complete (D4).
          }
        }
        if (Date.now() > deadline)
          fail("Frame " + file.frame + " did not finish rendering in time; inspect AE.");
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      frames.push({ frame: file.frame, ...prepared });
    }
    return { background, frames };
  } finally {
    for (const path of expected)
      try {
        if (existsSync(path)) unlinkSync(path);
      } catch {
        // A locked file is swept by a later call.
      }
    sweepStaleRenders();
  }
}
export function sweepStaleRenders(now = Date.now()): void {
  const folder = renderFolder();
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}-\d+\.png$/.test(name)) continue;
    const path = join(folder, name);
    try {
      if (now - statSync(path).mtimeMs > STALE_MS) unlinkSync(path);
    } catch {
      // Ignore files AE still holds.
    }
  }
}
// A reference image the user gave: the same local PNG/JPEG path rule as
// createImage, read only to compare against a render. The Windows server can
// also read the WSL filesystems through exactly these two UNC hosts; every
// other UNC host stays refused (a remote host would leak credentials), and so
// do device paths (\\?\, \\.\), which match neither host. createImage and
// importFile keep the local-path rule.
function wslReferenceFile(value: unknown): value is string {
  if (typeof value !== "string" || value.length > BATCH_CONTRACT.imageFile.maxLength) return false;
  const match = /^\\\\(?:wsl\.localhost|wsl\$)\\(.+)$/i.exec(value);
  if (!match || match[1]!.includes("/")) return false;
  const segments = match[1]!.split("\\");
  // A distro share plus at least one file segment, PNG/JPEG only, and no "."
  // or ".." segments.
  if (segments.length < 2) return false;
  if (segments.some((part) => part === "" || part === "." || part === "..")) return false;
  return /\.(?:png|jpe?g)$/i.test(segments[segments.length - 1]!);
}
export function readReference(
  path: unknown,
  read: (path: string) => Uint8Array = readFileSync,
  size: (path: string) => number = (file) => statSync(file).size
): PngImage {
  const refuse = (message: string): never => {
    throw new MotionAgentError(agentError("INVALID_VALUE", message));
  };
  if (!imageFile(path) && !wslReferenceFile(path))
    return refuse(
      "reference must be an absolute local path to a PNG or JPEG file, such as C:\\Users\\you\\frame.png, /Users/you/frame.png or a WSL UNC path like \\\\wsl.localhost\\distro\\home\\you\\frame.png (\\\\wsl$\\distro\\... also works)."
    );
  let bytesOnDisk = 0;
  try {
    bytesOnDisk = size(path);
  } catch {
    // An unreadable path is reported by the read below.
  }
  if (bytesOnDisk > BATCH_CONTRACT.imageFile.maxBytes)
    return refuse("The reference image is larger than 50 MB.");
  let bytes: Uint8Array;
  try {
    bytes = read(path);
  } catch {
    return refuse("Cannot read the reference image " + path + ".");
  }
  if (bytes.byteLength > BATCH_CONTRACT.imageFile.maxBytes)
    return refuse("The reference image is larger than 50 MB.");
  try {
    return decodeImage(bytes);
  } catch (error) {
    return refuse("Cannot decode the reference image: " + (error as Error).message);
  }
}
