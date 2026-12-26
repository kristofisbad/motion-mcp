// Native Codex detection and private-folder preparation (Stage 2): finds the
// user's own installed, unmodified Codex CLI by absolute path only (AE gives
// the panel a near-empty PATH, and .cmd/.bat shims would need a shell),
// honouring an optional codexPath override in the per-user settings.json. Also
// prepares the panel's private CODEX_HOME (config.toml pointing at the
// loopback MCP endpoint) and codex workdir, so the user's ~/.codex settings,
// AGENTS.md, MCP servers and sign-in stay untouched.
import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { MCP_HTTP_PORT } from "@motion-mcp/contracts";
import { userDataDir, userPaths } from "@motion-mcp/core";
import { codexConfigToml } from "../../../../scripts/lib/codex-config.mjs";
import { PANEL_CHAT_HEADER, PANEL_CHAT_HEADER_VALUE } from "./approval";

/**
 * Name of the environment variable the panel sets to the pairing token when it
 * spawns Codex. Only the name is written to config.toml, never the token.
 */
export const CODEX_TOKEN_ENV = "MOTION_MCP_TOKEN";

export interface CodexDetectFs {
  isFile(filePath: string): boolean;
  readFile(filePath: string): string | null;
}

export interface CodexDetectOptions {
  platform?: string;
  env?: Record<string, string | undefined>;
  home?: string;
  settingsFile?: string;
  fs?: CodexDetectFs;
}

export interface CodexPrepFs {
  mkdirSync(path: string, options: { recursive: boolean; mode?: number }): void;
  writeFileSync(
    path: string,
    data: string,
    options?: { mode?: number; encoding?: BufferEncoding }
  ): void;
  chmodSync(path: string, mode: number): void;
  renameSync(oldPath: string, newPath: string): void;
}

const DEFAULT_DETECT_FS: CodexDetectFs = {
  isFile(filePath: string): boolean {
    try {
      return statSync(filePath).isFile();
    } catch {
      return false;
    }
  },
  readFile(filePath: string): string | null {
    try {
      return readFileSync(filePath, "utf8");
    } catch {
      return null;
    }
  }
};

const DEFAULT_PREP_FS: CodexPrepFs = {
  mkdirSync: (path, options) => {
    mkdirSync(path, options);
  },
  writeFileSync: (path, data, options) => {
    writeFileSync(path, data, options);
  },
  chmodSync: (path, mode) => {
    chmodSync(path, mode);
  },
  renameSync: (oldPath, newPath) => {
    renameSync(oldPath, newPath);
  }
};

/** Validates an absolute path with the expected Codex executable name for the OS. */
export function isValidNativeCodexPath(value: unknown, platform: string): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  if (/[\0\r\n]/.test(value) || /[\\/]$/.test(value)) return false;
  if (platform === "win32") {
    if (!/^[A-Za-z]:[\\/]/.test(value)) return false;
    return win32.basename(value).toLowerCase() === "codex.exe";
  }
  if (platform === "darwin") {
    if (!value.startsWith("/")) return false;
    return posix.basename(value) === "codex";
  }
  return false;
}

function readOverride(
  settingsPath: string,
  fs: CodexDetectFs
): { present: boolean; value: unknown } {
  const raw = fs.readFile(settingsPath);
  if (raw === null) return { present: false, value: undefined };
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, "")) as unknown;
    if (typeof parsed !== "object" || parsed === null) return { present: false, value: undefined };
    const value = (parsed as { codexPath?: unknown }).codexPath;
    if (value === undefined || value === null || value === "")
      return { present: false, value: undefined };
    return { present: true, value };
  } catch {
    return { present: false, value: undefined };
  }
}

function candidatePaths(
  platform: string,
  env: Record<string, string | undefined>,
  home: string
): string[] {
  if (platform === "win32") {
    const profile = env.USERPROFILE || home;
    const localAppData =
      env.LOCALAPPDATA || (profile ? win32.join(profile, "AppData", "Local") : "");
    const list: string[] = [];
    // The OpenAI installer's own location wins over the older .local bin.
    if (localAppData)
      list.push(win32.join(localAppData, "Programs", "OpenAI", "Codex", "bin", "codex.exe"));
    if (profile) list.push(win32.join(profile, ".local", "bin", "codex.exe"));
    return list;
  }
  if (platform === "darwin") {
    const homeDir = env.HOME || home;
    const list: string[] = [];
    if (homeDir) list.push(posix.join(homeDir, ".local", "bin", "codex"));
    list.push("/opt/homebrew/bin/codex", "/usr/local/bin/codex");
    return list;
  }
  return [];
}

/**
 * Detects a native Codex binary on Windows or macOS without invoking a shell.
 * When `codexPath` is set in settings.json, it overrides standard detection and
 * must be an absolute path to an existing file with the right executable name.
 */
export function detectNativeCodex(options: CodexDetectOptions = {}): string | null {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32" && platform !== "darwin") return null;
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const fs = options.fs ?? DEFAULT_DETECT_FS;
  const settingsPath =
    options.settingsFile ?? userPaths(userDataDir(platform, env, home)).settingsFile;

  const override = readOverride(settingsPath, fs);
  if (override.present) {
    return isValidNativeCodexPath(override.value, platform) && fs.isFile(override.value)
      ? override.value
      : null;
  }

  for (const candidate of candidatePaths(platform, env, home)) {
    if (isValidNativeCodexPath(candidate, platform) && fs.isFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Creates the panel's private codexHome (0700) and codexWorkdir and atomically
 * writes config.toml (0600) pointing Codex at the panel's loopback MCP
 * endpoint. The pairing token itself is never written: config.toml names the
 * CODEX_TOKEN_ENV variable, which the panel sets when it spawns Codex.
 */
export function prepareNativeCodexFiles(options: {
  userDataDir?: string;
  port?: number;
  fs?: CodexPrepFs;
}): { codexHome: string; workdir: string } {
  const fs = options.fs ?? DEFAULT_PREP_FS;
  const paths = userPaths(options.userDataDir);
  const pathMod = /^[A-Za-z]:[\\/]/.test(paths.dir) ? win32 : posix;
  const codexHome = paths.codexHome;
  const workdir = paths.codexWorkdir;
  const configFile = pathMod.join(codexHome, "config.toml");

  fs.mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(codexHome, { recursive: true, mode: 0o700 });
  fs.mkdirSync(workdir, { recursive: true });

  const content = codexConfigToml({
    url: `http://127.0.0.1:${options.port ?? MCP_HTTP_PORT}/mcp`,
    tokenEnvVar: CODEX_TOKEN_ENV,
    headers: { [PANEL_CHAT_HEADER]: PANEL_CHAT_HEADER_VALUE }
  });
  const tmpFile = configFile + ".tmp";
  fs.writeFileSync(tmpFile, content, { mode: 0o600, encoding: "utf8" });
  try {
    fs.chmodSync(tmpFile, 0o600);
  } catch {
    // Windows / drvfs ACLs.
  }
  fs.renameSync(tmpFile, configFile);
  try {
    fs.chmodSync(configFile, 0o600);
  } catch {
    // Windows / drvfs ACLs.
  }

  return { codexHome, workdir };
}
