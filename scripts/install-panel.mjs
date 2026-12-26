import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve, join } from "node:path";
import { localToken } from "./lib/pairing.mjs";
import { installPanel } from "./lib/install-artifacts.mjs";
import { buildPanelAgentConfig, codexConfigToml, panelAgentMessage } from "./lib/codex-config.mjs";
import { powershellPath } from "./lib/windows-tool-path.mjs";

const root = resolve(import.meta.dirname, "..");
const windows = JSON.parse(
  execFileSync(
    powershellPath(),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      '[ordered]@{appData=$env:APPDATA;commonFiles=${env:CommonProgramFiles(x86)};debug=(Get-ItemProperty -LiteralPath "HKCU:\\Software\\Adobe\\CSXS.12" -Name PlayerDebugMode -ErrorAction SilentlyContinue).PlayerDebugMode} | ConvertTo-Json -Compress'
    ],
    { encoding: "utf8", timeout: 15_000 }
  ).trim()
);
if (String(windows.debug) !== "1")
  throw new Error(
    "Enable PlayerDebugMode=1 in HKCU\\Software\\Adobe\\CSXS.12 to load unsigned development extensions. Installer does not change Adobe preferences."
  );
if (typeof windows.appData !== "string" || typeof windows.commonFiles !== "string")
  throw new Error("Windows CEP paths are unavailable.");
const local = (path) =>
  process.platform === "win32"
    ? path
    : execFileSync("wslpath", ["-u", path], { encoding: "utf8" }).trim();

// Finds a CLI in WSL, honouring its AEMOTIONAGENT_* override; absolute paths
// only, so the panel can spawn it without a shell.
function findInPath(name, override) {
  let found = typeof override === "string" ? override.trim() : "";
  if (!found)
    try {
      found = execFileSync("bash", ["-lc", "command -v " + name], { encoding: "utf8" }).trim();
    } catch {
      return null;
    }
  return found.startsWith("/") ? found : null;
}

// Panel chat (Stage 6, D7; Stage 2): the user's own Claude Code and/or Codex
// in WSL with only this project's MCP server, run from an empty working
// directory. The two are independent: either alone gives a configuration.
function agentConfig() {
  if (process.platform === "win32") return null;
  const claude = findInPath("claude", process.env.AEMOTIONAGENT_CLAUDE);
  const codex = findInPath("codex", process.env.AEMOTIONAGENT_CODEX);
  if (claude === null && codex === null) return null;
  const workdir = join(homedir(), ".cache/ae-motion-agent/agent");
  mkdirSync(workdir, { recursive: true });
  const mcpServer = { command: process.execPath, args: [join(root, "scripts/mcp-server.mjs")] };
  let mcpConfig = null;
  if (claude !== null) {
    mcpConfig = join(workdir, "mcp.json");
    writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { "motion-mcp": mcpServer } }) + "\n");
    // The panel session loads "project" settings, and Claude Code also reads
    // .claude/CLAUDE.md in every parent folder, including the user's home: that
    // leaked ~4k tokens of unrelated instructions into every request. Exclude
    // every CLAUDE.md so the panel prompt is the whole system context.
    mkdirSync(join(workdir, ".claude"), { recursive: true });
    writeFileSync(
      join(workdir, ".claude/settings.json"),
      JSON.stringify({
        claudeMdExcludes: ["**/CLAUDE.md", "**/.claude/CLAUDE.md", "**/CLAUDE.local.md"]
      }) + "\n"
    );
  }
  let codexHome = null;
  if (codex !== null) {
    // The panel's own CODEX_HOME in WSL, so the user's ~/.codex stays
    // untouched. Never delete anything in this folder: it holds the sign-in.
    codexHome = join(homedir(), ".config", "ae-motion-agent", "codex");
    mkdirSync(codexHome, { recursive: true, mode: 0o700 });
    writeFileSync(join(codexHome, "config.toml"), codexConfigToml(mcpServer));
  }
  return buildPanelAgentConfig({ claude, mcpConfig, codex, codexHome, workdir });
}
const agent = agentConfig();
const destination = await installPanel({
  source: join(root, "dist/ae-panel"),
  userCepRoot: join(local(windows.appData), "Adobe/CEP/extensions"),
  otherCepRoots: [join(local(windows.commonFiles), "Adobe/CEP/extensions")],
  token: await localToken(join(root, ".ae-motion-agent-token")),
  agent
});
process.stdout.write(
  panelAgentMessage(agent) +
    "Installed Motion MCP: " +
    destination +
    "\nReopen the panel (or restart AE if it is not listed) via Window > Extensions > Motion MCP.\n"
);
