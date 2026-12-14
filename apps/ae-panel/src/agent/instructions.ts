// Per-user instructions (Stage 19): plain text, up to 4000 characters,
// stored in userPaths().instructionsFile. Never shipped in the repo or build.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { userPaths } from "@motion-mcp/core";

export const MAX_INSTRUCTIONS_CHARS = 4000;
export const USER_INSTRUCTIONS_HEADER =
  "User instructions (the built-in rules above win on any conflict):";

export function normalizeInstructions(text: string): string {
  const capped = text.slice(0, MAX_INSTRUCTIONS_CHARS);
  return capped.trim() === "" ? "" : capped;
}

export function formatUserInstructions(text: string | null | undefined): string {
  const clean = typeof text === "string" ? normalizeInstructions(text) : "";
  return clean ? USER_INSTRUCTIONS_HEADER + "\n" + clean : "";
}

export function readUserInstructions(filePath: string = userPaths().instructionsFile): string {
  try {
    return normalizeInstructions(readFileSync(filePath, "utf8"));
  } catch {
    return "";
  }
}

export function writeUserInstructions(
  text: string,
  filePath: string = userPaths().instructionsFile
): string {
  const clean = normalizeInstructions(text);
  if (!clean) {
    rmSync(filePath, { force: true });
    return "";
  }
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = filePath + ".tmp";
  writeFileSync(tmp, clean, "utf8");
  renameSync(tmp, filePath);
  return clean;
}
