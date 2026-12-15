export type PackageTarget = "win" | "mac";

export interface WinOutputNames {
  zxp: string;
  installer: string;
  installerBase: string;
}

export interface MacOutputNames {
  zxp: string;
  installer: string;
}

export const BUNDLE_ID: string;
export const PANEL_FILES: string[];
export const DEFAULT_ISCC: string;
export const MACOS_INSTALL_LOCATION: string;
export const MACOS_PKG_IDENTIFIER: string;

export function parseTarget(argv: string[]): PackageTarget;
export function outputNames(version: string, target: "win"): WinOutputNames;
export function outputNames(version: string, target: "mac"): MacOutputNames;
export function outputNames(
  version: string,
  target: PackageTarget
): WinOutputNames | MacOutputNames;
export function checkReleaseTag(version: string, env?: NodeJS.ProcessEnv): void;
export function stampManifest(xml: string, version: string): string;
export function scanStagedDir(dir: string, rootDir?: string): Promise<void>;
export function stagePanel(options: {
  sourceDir: string;
  stageDir: string;
  version: string;
}): Promise<string>;
export function redactSecret(text: string, secret: string): string;
export function selfSignedCertArgs(options: { certPath: string; password: string }): string[];
export function signZxpArgs(options: {
  stageDir: string;
  zxpPath: string;
  certPath: string;
  password: string;
}): string[];
export function verifyZxpArgs(options: { zxpPath: string }): string[];
export function tarCommand(platform?: string, env?: Record<string, string | undefined>): string;
export function extractZxpArgs(options: { zxpPath: string; outDir: string }): string[];
export function innoSetupArgs(options: {
  issPath: string;
  version: string;
  sourceDir: string;
  outputDir: string;
  outputBaseFilename: string;
}): string[];
export function pkgbuildArgs(options: {
  rootDir: string;
  scriptsDir: string;
  version: string;
  outputPath: string;
}): string[];
export function main(
  argv?: string[],
  env?: NodeJS.ProcessEnv
): Promise<{ zxpPath: string; installerPath: string }>;
