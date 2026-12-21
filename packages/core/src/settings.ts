// Owner settings that live in the per-user data folder next to api-key.json
// (D15, Stage 19): AI-written expressions are off unless the owner turns them
// on, and an optional `claudePath` overrides native Claude Code detection. The
// in-panel agent, HTTP endpoint and stdio MCP server all read the same
// settings.json; `AE_MOTION_EXPRESSIONS` and `--expressions` flags still override.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { userPaths } from "./user-paths";

export const SETTINGS_ENV = "AE_MOTION_EXPRESSIONS";
export function settingsFile(dir?: string): string {
  return userPaths(dir).settingsFile;
}
/** Optional native Claude Code binary override from settings.json, or null when unset. */
export function readClaudePathSetting(file: string = settingsFile()): string | null {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null) return null;
    const value = (parsed as { claudePath?: unknown }).claudePath;
    return typeof value === "string" && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}
let override: boolean | undefined;
/** Test and launcher hook: force the setting; undefined restores env/file lookup. */
export function setExpressionsOverride(value: boolean | undefined): void {
  override = value;
}
/** Launcher CLI hook (D15): --expressions=off forces false; --expressions forces true. */
export function applyExpressionsArg(args: readonly string[]): void {
  if (args.includes("--expressions=off")) setExpressionsOverride(false);
  else if (args.includes("--expressions")) setExpressionsOverride(true);
}
/** Order: override, AE_MOTION_EXPRESSIONS=1|0, then {"expressions": true} in the settings file. */
export function expressionsEnabled(
  env: Record<string, string | undefined> = process.env,
  file: string = settingsFile()
): boolean {
  if (override !== undefined) return override;
  if (env[SETTINGS_ENV] === "1") return true;
  if (env[SETTINGS_ENV] === "0") return false;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { expressions?: unknown }).expressions === true
    );
  } catch {
    return false;
  }
}
/** Merges keys into the settings file, keeping every other key; an unreadable file starts empty. */
export function updateSettings(
  patch: Record<string, unknown>,
  file: string = settingsFile()
): void {
  let settings: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed))
      settings = parsed as Record<string, unknown>;
  } catch {
    settings = {};
  }
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify({ ...settings, ...patch }, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, file);
}
/**
 * The panel's Expressions page (D15): writes {"expressions": on}. Returns the
 * effective state afterwards (the env and launcher flags still win).
 */
export function writeExpressionsSetting(on: boolean, file: string = settingsFile()): boolean {
  updateSettings({ expressions: on }, file);
  return expressionsEnabled(process.env, file);
}
/**
 * "Ask before applying" (Stage 1, owner-approved option 2B): the panel's own
 * chat waits for the owner before applying a plan or scene. Read at each plan,
 * so flipping the switch counts at once; false when the file is unreadable.
 */
export function askBeforeApplying(file: string = settingsFile()): boolean {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { askBeforeApplying?: unknown }).askBeforeApplying === true
    );
  } catch {
    return false;
  }
}
/** Writes {"askBeforeApplying": on}, keeping every other settings key. */
export function writeAskSetting(on: boolean, file: string = settingsFile()): void {
  updateSettings({ askBeforeApplying: on }, file);
}
