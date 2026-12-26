export const WSL_SETTINGS_FILE: string;
export function resolveSettingsFile(options?: {
  platform?: string;
  env?: Record<string, string | undefined>;
  home?: string;
  appData?: string;
  readAppData?: () => string;
  toLocalPath?: (windowsPath: string) => string;
}): string;
export type SettingsRead =
  { kind: "missing" } | { kind: "ok"; settings: Record<string, unknown> } | { kind: "damaged" };
export function readSettingsFile(file?: string): SettingsRead;
export function damagedSettingsMessage(file: string): string;
export function writeSettingsFile(settings: Record<string, unknown>, file: string): string;
export function migrateSettingsFile(targetFile: string, oldFile?: string): boolean;
export function expressionsOn(env?: Record<string, string | undefined>, file?: string): boolean;
