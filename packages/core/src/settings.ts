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
// One reader for every settings function. A leading BOM (Notepad, PowerShell 5)
// is stripped, and the file is classified so a damaged file is never mistaken
// for an empty one: treating damage as "no settings" lost every other key on
// the next write and silently turned the ask-first switch off.
export type SettingsRead =
  | { kind: "missing" } // No file, or an empty/whitespace-only one: no settings.
  | { kind: "ok"; settings: Record<string, unknown> }
  | { kind: "damaged" }; // Bad JSON, an array or a non-object, or another read error.
export function readSettingsFile(file: string = settingsFile()): SettingsRead {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { kind: "missing" }
      : { kind: "damaged" };
  }
  const stripped = text.replace(/^\uFEFF/, "");
  if (stripped.trim() === "") return { kind: "missing" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return { kind: "damaged" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return { kind: "damaged" };
  return { kind: "ok", settings: parsed as Record<string, unknown> };
}
/** The one message a damaged settings file produces; nothing may overwrite it. */
export function damagedSettingsMessage(file: string): string {
  return (
    "Settings file " +
    file +
    " is damaged (not a JSON object); nothing was changed. Fix or delete the file, then try again."
  );
}
/** Optional native Claude Code binary override from settings.json, or null when unset or unreadable. */
export function readClaudePathSetting(file: string = settingsFile()): string | null {
  const read = readSettingsFile(file);
  if (read.kind !== "ok") return null;
  const value = read.settings.claudePath;
  return typeof value === "string" && value.length > 0 ? value : null;
}
let override: boolean | undefined;
/** Test and launcher hook: force the setting; undefined restores env/file lookup. */
export function setExpressionsOverride(value: boolean | undefined): void {
  override = value;
}
let askOverride: boolean | undefined;
/** Test hook: force "Ask before applying"; undefined restores settings-file lookup. */
export function setAskBeforeApplyingOverride(value: boolean | undefined): void {
  askOverride = value;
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
  const read = readSettingsFile(file);
  return read.kind === "ok" && read.settings.expressions === true;
}
/** Merges keys into the settings file, keeping every other key. A damaged file is never overwritten: it throws instead. */
export function updateSettings(
  patch: Record<string, unknown>,
  file: string = settingsFile()
): void {
  const read = readSettingsFile(file);
  if (read.kind === "damaged") throw new Error(damagedSettingsMessage(file));
  const settings = read.kind === "ok" ? read.settings : {};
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
 * so flipping the switch counts at once. False when the file is missing or the
 * key is absent; a damaged file asks (true), the safe side, so damage can never
 * silently turn the switch off.
 */
export function askBeforeApplying(file: string = settingsFile()): boolean {
  if (askOverride !== undefined) return askOverride;
  const read = readSettingsFile(file);
  if (read.kind === "damaged") return true;
  return read.kind === "ok" && read.settings.askBeforeApplying === true;
}
/** Writes {"askBeforeApplying": on}, keeping every other settings key. */
export function writeAskSetting(on: boolean, file: string = settingsFile()): void {
  updateSettings({ askBeforeApplying: on }, file);
}
