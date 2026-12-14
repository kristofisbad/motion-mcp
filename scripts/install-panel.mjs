import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve, join } from "node:path";
import { localToken } from "./pairing.mjs";
import { installPanel } from "./install-artifacts.mjs";

const root = resolve(import.meta.dirname, "..");
const windows = JSON.parse(
  execFileSync(
    "powershell.exe",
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
// Panel chat (Stage 6, D7): headless Claude Code in WSL with only this
// project's MCP server, run from an empty working directory.
function agentConfig() {
  if (process.platform === "win32") return null;
  let claude = process.env.AEMOTIONAGENT_CLAUDE ?? "";
  if (!claude)
    try {
      claude = execFileSync("bash", ["-lc", "command -v claude"], { encoding: "utf8" }).trim();
    } catch {
      return null;
    }
  if (!claude.startsWith("/")) return null;
  const workdir = join(homedir(), ".cache/ae-motion-agent/agent");
  mkdirSync(workdir, { recursive: true });
  const mcpConfig = join(workdir, "mcp.json");
  writeFileSync(
    mcpConfig,
    JSON.stringify({
      mcpServers: {
        "motion-mcp": {
          command: process.execPath,
          args: [join(root, "scripts/mcp-server.mjs")]
        }
      }
    }) + "\n"
  );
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
  return {
    claude,
    mcpConfig,
    workdir
  };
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
  (agent
    ? ""
    : "Claude Code was not found in WSL; the panel will use the API-key backend only.\n") +
    "Installed Motion MCP: " +
    destination +
    "\nReopen the panel (or restart AE if it is not listed) via Window > Extensions > Motion MCP.\n"
);
