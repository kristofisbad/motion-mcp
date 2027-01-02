export interface ToolPathOptions {
  env?: Record<string, string | undefined>;
}
export function windowsToolPath(relative: string, options?: ToolPathOptions): string;
export function powershellPath(options?: ToolPathOptions): string;
export function cmdPath(options?: ToolPathOptions): string;
