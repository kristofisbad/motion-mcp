export function windowsToolPath(
  relative: string,
  options?: {
    platform?: string;
    env?: Record<string, string | undefined>;
    exists?: (path: string) => boolean;
    wslpath?: (windowsPath: string) => string;
  }
): string;
export function powershellPath(options?: {
  platform?: string;
  env?: Record<string, string | undefined>;
  exists?: (path: string) => boolean;
  wslpath?: (windowsPath: string) => string;
}): string;
export function cmdPath(options?: {
  platform?: string;
  env?: Record<string, string | undefined>;
  exists?: (path: string) => boolean;
  wslpath?: (windowsPath: string) => string;
}): string;
