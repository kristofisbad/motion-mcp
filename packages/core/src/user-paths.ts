// Per-user data folder for the standalone panel (Stage 19, D38): the API key
// file, chat sessions and the audit log of in-panel agents and the loopback
// MCP endpoint. Stage 2 adds the panel's private Codex home and workdir, so
// the user's own ~/.codex stays untouched. Never inside the repository or the
// extension folder, so a panel update or uninstall keeps them. The folder name
// is the stored identifier kept by the rename (D36).
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

export const USER_DATA_FOLDER = "ae-motion-agent";

export interface UserPaths {
  dir: string;
  keyFile: string;
  settingsFile: string;
  pairingFile: string;
  instructionsFile: string;
  modelCapsFile: string;
  skillsDir: string;
  templatesDir: string;
  claudeWorkdir: string;
  codexHome: string;
  codexWorkdir: string;
  sessionsDir: string;
  auditDir: string;
  /** Background video export state (job file, locks); one job per computer. */
  exportsDir: string;
}

export function userDataDir(
  platform: string = process.platform,
  env: Record<string, string | undefined> = process.env,
  home: string = homedir()
): string {
  if (platform === "win32")
    return win32.join(env.APPDATA || win32.join(home, "AppData", "Roaming"), USER_DATA_FOLDER);
  if (platform === "darwin")
    return posix.join(home, "Library", "Application Support", USER_DATA_FOLDER);
  return posix.join(env.XDG_CONFIG_HOME || posix.join(home, ".config"), USER_DATA_FOLDER);
}

export function userPaths(dir: string = userDataDir()): UserPaths {
  const path = /^[A-Za-z]:[\\/]/.test(dir) ? win32 : posix;
  return {
    dir,
    keyFile: path.join(dir, "api-key.json"),
    settingsFile: path.join(dir, "settings.json"),
    pairingFile: path.join(dir, "pairing.json"),
    instructionsFile: path.join(dir, "instructions.txt"),
    modelCapsFile: path.join(dir, "model-caps.json"),
    skillsDir: path.join(dir, "skills"),
    templatesDir: path.join(dir, "templates"),
    claudeWorkdir: path.join(dir, "claude-workdir"),
    codexHome: path.join(dir, "codex"),
    codexWorkdir: path.join(dir, "codex-workdir"),
    sessionsDir: path.join(dir, "api-sessions"),
    auditDir: path.join(dir, "logs", "audit"),
    exportsDir: path.join(dir, "exports")
  };
}
