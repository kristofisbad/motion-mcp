// Colorama Output Cycle (D16). The Output Cycle parameter is an ARB value that
// ExtendScript can neither read nor write, so the server bakes it into a copy of
// AE's own template preset (Presets/Synthetics/CD Back.ffx of the running install)
// and the host applies that copy with layer.applyPreset. Adobe's file is read
// at run time and never stored in this repository.
//
// FFX files are RIFX (big-endian) chunk trees: 4-byte id, u32 size, data, one
// pad byte after odd sizes; LIST chunks start their data with a 4-byte type.
// The cycle lives in `aRbp` (520 bytes) inside the `aRbs` LIST that follows the
// `tdbs` LIST that follows the `tdmn` named "APC Colorama-0012": 64 entries of
// 8 bytes (u32 position 0..65535, then A R G B), a u32 stop count and 4 zero bytes.
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import {
  agentError,
  normalizeOutputCycle,
  outputCycleHash,
  type OutputCycleStop
} from "@motion-mcp/contracts";
import { MotionAgentError } from "./errors";

export const CYCLE_PARAM = "APC Colorama-0012";
export const CYCLE_CHUNK_SIZE = 520;
const ENTRIES = 64;
const MAX_TEMPLATE_BYTES = 20 * 1024 * 1024;

interface Chunk {
  id: string;
  type: string | null;
  dataStart: number;
  dataEnd: number;
  children: Chunk[];
}
function refuse(message: string): never {
  throw new MotionAgentError(
    agentError("UNSUPPORTED", "Output cycle: " + message, {
      hint: "The Colorama template preset has an unexpected layout; set the Colorama parameters without outputCycle."
    })
  );
}
function parseChunks(bytes: Buffer, start: number, end: number, depth: number): Chunk[] {
  if (depth > 16) refuse("preset nesting is too deep.");
  const chunks: Chunk[] = [];
  let offset = start;
  while (offset < end) {
    if (offset + 8 > end) refuse("truncated chunk header.");
    const id = bytes.toString("latin1", offset, offset + 4);
    const size = bytes.readUInt32BE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > end) refuse("chunk " + JSON.stringify(id) + " overruns its parent.");
    const container = id === "LIST";
    if (container && size < 4) refuse("LIST chunk without a type.");
    chunks.push({
      id,
      type: container ? bytes.toString("latin1", dataStart, dataStart + 4) : null,
      dataStart,
      dataEnd,
      children: container ? parseChunks(bytes, dataStart + 4, dataEnd, depth + 1) : []
    });
    offset = dataEnd + (size & 1);
  }
  return chunks;
}
function parseRoot(bytes: Buffer): Chunk[] {
  if (bytes.length < 12 || bytes.toString("latin1", 0, 4) !== "RIFX")
    refuse("not a RIFX preset file.");
  const size = bytes.readUInt32BE(4);
  if (size + 8 > bytes.length || bytes.toString("latin1", 8, 12) !== "FaFX")
    refuse("not an After Effects preset (FaFX).");
  return parseChunks(bytes, 12, 8 + size, 0);
}
function name(bytes: Buffer, chunk: Chunk): string {
  return bytes.toString("latin1", chunk.dataStart, chunk.dataEnd).replace(/\0+$/, "");
}
/** Every aRbp chunk that is the Output Cycle value (exactly one in a valid template). */
function findCycleChunks(bytes: Buffer, chunks: Chunk[], found: Chunk[]): void {
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i]!;
    if (chunk.id === "tdmn" && name(bytes, chunk) === CYCLE_PARAM) {
      const tdbs = chunks[i + 1];
      const arb = chunks[i + 2];
      if (tdbs?.type === "tdbs" && arb?.type === "aRbs") {
        const values = arb.children.filter((child) => child.id === "aRbp");
        if (values.length === 1) found.push(values[0]!);
      }
    }
    if (chunk.children.length > 0) findCycleChunks(bytes, chunk.children, found);
  }
}
function locateCycle(bytes: Buffer): Chunk {
  const found: Chunk[] = [];
  findCycleChunks(bytes, parseRoot(bytes), found);
  if (found.length !== 1)
    refuse("expected exactly one Output Cycle value, found " + found.length + ".");
  const chunk = found[0]!;
  if (chunk.dataEnd - chunk.dataStart !== CYCLE_CHUNK_SIZE)
    refuse("the Output Cycle value is not " + CYCLE_CHUNK_SIZE + " bytes.");
  return chunk;
}
/** A copy of the template with the Output Cycle replaced; sizes and every other byte are unchanged. */
export function patchColoramaPreset(
  template: Uint8Array,
  cycle: readonly OutputCycleStop[]
): Buffer {
  const bytes = Buffer.from(template);
  const chunk = locateCycle(bytes);
  const stops = normalizeOutputCycle(cycle);
  if (stops.length < 2 || stops.length > ENTRIES) refuse("2-64 stops are required.");
  bytes.fill(0, chunk.dataStart, chunk.dataEnd);
  stops.forEach((stop, index) => {
    const at = chunk.dataStart + index * 8;
    bytes.writeUInt32BE(stop.position, at);
    bytes[at + 4] = stop.alpha;
    bytes[at + 5] = stop.red;
    bytes[at + 6] = stop.green;
    bytes[at + 7] = stop.blue;
  });
  bytes.writeUInt32BE(stops.length, chunk.dataStart + ENTRIES * 8);
  return bytes;
}
/** The stops stored in a preset (tests and diagnostics). */
export function readColoramaCycle(preset: Uint8Array): ReturnType<typeof normalizeOutputCycle> {
  const bytes = Buffer.from(preset);
  const chunk = locateCycle(bytes);
  const count = bytes.readUInt32BE(chunk.dataStart + ENTRIES * 8);
  if (count < 1 || count > ENTRIES) refuse("the stored stop count is out of range.");
  const stops = [];
  for (let index = 0; index < count; index += 1) {
    const at = chunk.dataStart + index * 8;
    stops.push({
      position: bytes.readUInt32BE(at),
      alpha: bytes[at + 4]!,
      red: bytes[at + 5]!,
      green: bytes[at + 6]!,
      blue: bytes[at + 7]!
    });
  }
  return stops;
}

export interface PresetIo {
  /** The running AE's Colorama template; installPath is the host's Support Files folder. */
  readTemplate(installPath: string): Promise<Uint8Array>;
  /** Writes (replacing) the generated preset named by the cycle hash. */
  writePreset(hash: string, bytes: Uint8Array): Promise<void>;
}
export function generatedPresetFolder(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
  home: string = homedir()
): string {
  if (platform === "win32") {
    const base = env.LOCALAPPDATA;
    if (!base)
      throw new MotionAgentError(
        agentError(
          "UNSUPPORTED",
          "Output cycle: LOCALAPPDATA is not set; the server must run on Windows."
        )
      );
    return win32.join(base, "ae-motion-agent", "presets");
  }
  const baseHome = env.HOME || home;
  if (platform === "darwin")
    return posix.join(baseHome, "Library", "Application Support", "ae-motion-agent", "presets");
  if (env.LOCALAPPDATA) return join(env.LOCALAPPDATA, "ae-motion-agent", "presets");
  return posix.join(
    env.XDG_CACHE_HOME || posix.join(baseHome, ".cache"),
    "ae-motion-agent",
    "presets"
  );
}
export const nodePresetIo: PresetIo = {
  async readTemplate(installPath) {
    // On macOS, Folder.appPackage is the .app bundle; Presets sits beside it.
    const root = /\.app$/i.test(installPath) ? dirname(installPath) : installPath;
    const file = join(root, "Presets", "Synthetics", "CD Back.ffx");
    let size: number;
    try {
      size = (await stat(file)).size;
    } catch {
      return refuse("the Colorama template preset was not found in this After Effects install.");
    }
    if (size > MAX_TEMPLATE_BYTES) refuse("the Colorama template preset is unexpectedly large.");
    return readFile(file);
  },
  async writePreset(hash, bytes) {
    const folder = generatedPresetFolder();
    await mkdir(folder, { recursive: true });
    const file = join(folder, "colorama-" + hash + ".ffx");
    const temporary = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(temporary, bytes);
    try {
      await rename(temporary, file);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      try {
        const existing = await readFile(file);
        if (Buffer.compare(existing, bytes) === 0) return;
      } catch {
        // Fall through and rethrow the original rename error.
      }
      throw error;
    }
  }
};
/** Writes one generated preset per distinct cycle; throws UNSUPPORTED on any structural surprise. */
export async function writeGeneratedPresets(
  installPath: string | null,
  cycles: readonly { hash: string; cycle: readonly OutputCycleStop[] }[],
  io: PresetIo = nodePresetIo
): Promise<void> {
  if (cycles.length === 0) return;
  if (!installPath)
    throw new MotionAgentError(
      agentError(
        "UNSUPPORTED",
        "Output cycle: the host did not report the After Effects install folder.",
        {
          hint: "Reload the Motion MCP panel (it may be an older build) and retry."
        }
      )
    );
  const template = await io.readTemplate(installPath);
  for (const { hash, cycle } of cycles) {
    if (outputCycleHash(cycle) !== hash) refuse("internal hash mismatch.");
    await io.writePreset(hash, patchColoramaPreset(template, cycle));
  }
}
