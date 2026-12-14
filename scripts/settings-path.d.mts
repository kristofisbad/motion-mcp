export const WSL_SETTINGS_FILE: string;
export function resolveSettingsFile(options?: {
  platform?: string;
  env?: Record<string, string | undefined>;
  home?: string;
  appData?: string;
  readAppData?: () => string;
  toLocalPath?: (windowsPath: string) => string;
}): string;
export function readSettings(file?: string): Record<string, unknown>;
export function writeSettingsFile(settings: Record<string, unknown>, file: string): string;
export function migrateSettingsFile(targetFile: string, oldFile?: string): boolean;
export function expressionsOn(env?: Record<string, string | undefined>, file?: string): boolean;
