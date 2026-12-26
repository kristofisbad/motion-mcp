// The ChatGPT backend (Stage 2): starts the user's own Codex CLI, natively or
// in WSL, for the chat and for the Account page. Codex always runs with the
// panel's own CODEX_HOME, so the user's ~/.codex rules, skills, MCP servers and
// sign-in stay out of the panel and the panel's sign-in stays out of theirs.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { wslExe } from "@motion-mcp/core";
import {
  listCodexModels,
  logoutCodex,
  readCodexAccount,
  startCodexLogin,
  type CodexAccount,
  type CodexLogin,
  type CodexModelList
} from "./codex-account";
import { CODEX_TOKEN_ENV, prepareNativeCodexFiles } from "./codex-detect";
import type { NativePrepFs } from "./claude-detect";
import type { AgentConfig, Spawn } from "./runner";

export type { CodexAccount, CodexLogin, CodexModelList };
export const CODEX_CLIENT_VERSION = "1";

export type CodexMode = "native" | "wsl" | null;
export function codexMode(config: AgentConfig): CodexMode {
  if (typeof config.nativeCodex === "string" && config.nativeCodex.length > 0) return "native";
  if (
    typeof config.codex === "string" &&
    typeof config.codexHome === "string" &&
    typeof config.workdir === "string"
  )
    return "wsl";
  return null;
}

export interface CodexServerOptions {
  /** The pairing token, for a native chat only: the account page needs none. */
  token?: string;
  userDataDir?: string;
  fs?: NativePrepFs;
}
export interface CodexServer {
  spawnServer: () => ChildProcessWithoutNullStreams;
  /** The folder a chat runs in; WSL already starts there. */
  workdir: string;
}
/** How to start `codex app-server` for this configuration. */
export function codexServer(
  config: AgentConfig,
  spawn: Spawn,
  options: CodexServerOptions = {}
): CodexServer {
  const mode = codexMode(config);
  if (mode === null) throw new Error("Codex was not found.");
  if (mode === "wsl") {
    const workdir = config.workdir!;
    return {
      workdir,
      spawnServer: () =>
        spawn(
          wslExe(),
          [
            "--cd",
            workdir,
            "-e",
            "env",
            "CODEX_HOME=" + config.codexHome!,
            config.codex!,
            "app-server"
          ],
          { windowsHide: true }
        )
    };
  }
  const { codexHome, workdir } = prepareNativeCodexFiles({
    ...(options.userDataDir ? { userDataDir: options.userDataDir } : {}),
    ...(options.fs ? { fs: options.fs } : {})
  });
  // An API key in the environment would be billed instead of the plan.
  const env: Record<string, string | undefined> = { ...process.env, CODEX_HOME: codexHome };
  delete env.OPENAI_API_KEY;
  delete env.CODEX_API_KEY;
  if (options.token !== undefined) env[CODEX_TOKEN_ENV] = options.token;
  return {
    workdir,
    spawnServer: () =>
      spawn(config.nativeCodex!, ["app-server"], { cwd: workdir, windowsHide: true, env })
  };
}

// Two Codex processes creating a new CODEX_HOME at once make one of them exit
// ("Codex stopped."), so the short account calls run one after the other.
let lastCall: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = lastCall.then(run);
  lastCall = next.catch(() => undefined);
  return next;
}

export function codexAccount(config: AgentConfig, spawn: Spawn): Promise<CodexAccount> {
  return inTurn(() =>
    readCodexAccount(codexServer(config, spawn).spawnServer, CODEX_CLIENT_VERSION)
  );
}
export function codexModels(config: AgentConfig, spawn: Spawn): Promise<CodexModelList> {
  return inTurn(() =>
    listCodexModels(codexServer(config, spawn).spawnServer, CODEX_CLIENT_VERSION)
  );
}
export function codexLogin(
  config: AgentConfig,
  openUrl: (url: string) => void,
  spawn: Spawn
): CodexLogin {
  return startCodexLogin(codexServer(config, spawn).spawnServer, CODEX_CLIENT_VERSION, openUrl);
}
export function codexLogout(
  config: AgentConfig,
  spawn: Spawn
): Promise<{ ok: boolean; error?: string }> {
  return inTurn(() => logoutCodex(codexServer(config, spawn).spawnServer, CODEX_CLIENT_VERSION));
}
