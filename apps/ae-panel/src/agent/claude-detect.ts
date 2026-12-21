// Native Claude Code detection and file preparation (Stage 19): finds a native
// Windows or macOS Claude Code binary by absolute path only (AE gives the panel
// a near-empty PATH, and .cmd/.bat shims would need a shell), honouring an
// optional claudePath override in the per-user settings.json. Also prepares
// claude-workdir/.claude/settings.json and the loopback HTTP mcp.json.
import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { MCP_HTTP_PORT } from "@motion-mcp/contracts";
import { userDataDir, userPaths } from "@motion-mcp/core";
import { PANEL_CHAT_HEADER, PANEL_CHAT_HEADER_VALUE } from "./approval";

export const CLAUDE_MD_EXCLUDES = [
  "**/CLAUDE.md",
  "**/.claude/CLAUDE.md",
  "**/CLAUDE.local.md"
] as const;

export interface DetectFs {
  isFile(filePath: string): boolean;
  readFile(filePath: string): string | null;
}

export interface DetectOptions {
  platform?: string;
  env?: Record<string, string | undefined>;
  home?: string;
  settingsFile?: string;
  fs?: DetectFs;
}

export interface NativePrepFs {
  mkdirSync(path: string, options: { recursive: boolean; mode?: number }): void;
  writeFileSync(
    path: string,
    data: string,
    options?: { mode?: number; encoding?: BufferEncoding }
  ): void;
  chmodSync(path: string, mode: number): void;
  renameSync(oldPath: string, newPath: string): void;
}

const DEFAULT_DETECT_FS: DetectFs = {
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

const DEFAULT_PREP_FS: NativePrepFs = {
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

/** Validates an absolute path with the expected Claude Code executable name for the OS. */
export function isValidNativeClaudePath(value: unknown, platform: string): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  if (/[\0\r\n]/.test(value) || /[\\/]$/.test(value)) return false;
  if (platform === "win32") {
    if (!/^[A-Za-z]:[\\/]/.test(value)) return false;
    return win32.basename(value).toLowerCase() === "claude.exe";
  }
  if (platform === "darwin") {
    if (!value.startsWith("/")) return false;
    return posix.basename(value) === "claude";
  }
  return false;
}

function readOverride(settingsPath: string, fs: DetectFs): { present: boolean; value: unknown } {
  const raw = fs.readFile(settingsPath);
  if (raw === null) return { present: false, value: undefined };
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, "")) as unknown;
    if (typeof parsed !== "object" || parsed === null) return { present: false, value: undefined };
    const value = (parsed as { claudePath?: unknown }).claudePath;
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
    if (profile) list.push(win32.join(profile, ".local", "bin", "claude.exe"));
    if (localAppData) list.push(win32.join(localAppData, "Programs", "claude", "claude.exe"));
    return list;
  }
  if (platform === "darwin") {
    const homeDir = env.HOME || home;
    const list: string[] = [];
    if (homeDir) list.push(posix.join(homeDir, ".local", "bin", "claude"));
    list.push("/opt/homebrew/bin/claude", "/usr/local/bin/claude");
    return list;
  }
  return [];
}

/**
 * Detects a native Claude Code binary on Windows or macOS without invoking a shell.
 * When `claudePath` is set in settings.json, it overrides standard detection and
 * must be an absolute path to an existing file with the right executable name.
 */
export function detectNativeClaude(options: DetectOptions = {}): string | null {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32" && platform !== "darwin") return null;
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const fs = options.fs ?? DEFAULT_DETECT_FS;
  const settingsPath =
    options.settingsFile ?? userPaths(userDataDir(platform, env, home)).settingsFile;

  const override = readOverride(settingsPath, fs);
  if (override.present) {
    return isValidNativeClaudePath(override.value, platform) && fs.isFile(override.value)
      ? override.value
      : null;
  }

  for (const candidate of candidatePaths(platform, env, home)) {
    if (isValidNativeClaudePath(candidate, platform) && fs.isFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

/** Builds the MCP HTTP config JSON pointing at the panel's loopback endpoint. */
export function buildNativeMcpConfig(token: string, port: number = MCP_HTTP_PORT): string {
  return (
    JSON.stringify({
      mcpServers: {
        "motion-mcp": {
          type: "http",
          url: `http://127.0.0.1:${port}/mcp`,
          headers: {
            Authorization: `Bearer ${token}`,
            // Marks this as the panel's own chat, the only session that may
            // ask the owner before applying (option 2B).
            [PANEL_CHAT_HEADER]: PANEL_CHAT_HEADER_VALUE
          }
        }
      }
    }) + "\n"
  );
}

/**
 * Prepares the per-user workdir (`.claude/settings.json` with `claudeMdExcludes`)
 * and atomically writes `mcp.json` with owner-only (0600) permissions.
 */
export function prepareNativeClaudeFiles(options: {
  userDataDir?: string;
  token: string;
  port?: number;
  fs?: NativePrepFs;
}): { workdir: string; mcpConfig: string } {
  const fs = options.fs ?? DEFAULT_PREP_FS;
  const paths = userPaths(options.userDataDir);
  const pathMod = /^[A-Za-z]:[\\/]/.test(paths.dir) ? win32 : posix;
  const workdir = paths.claudeWorkdir;
  const claudeDir = pathMod.join(workdir, ".claude");
  const claudeSettings = pathMod.join(claudeDir, "settings.json");
  const mcpConfig = pathMod.join(paths.dir, "mcp.json");

  fs.mkdirSync(paths.dir, { recursive: true, mode: 0o700 });

  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(
    claudeSettings,
    JSON.stringify({ claudeMdExcludes: [...CLAUDE_MD_EXCLUDES] }) + "\n",
    { encoding: "utf8" }
  );

  const tmpFile = mcpConfig + ".tmp";
  const content = buildNativeMcpConfig(options.token, options.port ?? MCP_HTTP_PORT);
  fs.writeFileSync(tmpFile, content, { mode: 0o600, encoding: "utf8" });
  try {
    fs.chmodSync(tmpFile, 0o600);
  } catch {
    // Windows / drvfs ACLs.
  }
  fs.renameSync(tmpFile, mcpConfig);
  try {
    fs.chmodSync(mcpConfig, 0o600);
  } catch {
    // Windows / drvfs ACLs.
  }

  return { workdir, mcpConfig };
}
