export function resolveSettingsFile(options?: {
  platform?: string;
  env?: Record<string, string | undefined>;
  home?: string;
}): string;
export type SettingsRead =
  { kind: "missing" } | { kind: "ok"; settings: Record<string, unknown> } | { kind: "damaged" };
export function readSettingsFile(file?: string): SettingsRead;
export function damagedSettingsMessage(file: string): string;
export function writeSettingsFile(settings: Record<string, unknown>, file: string): string;
export function expressionsOn(env?: Record<string, string | undefined>, file?: string): boolean;
