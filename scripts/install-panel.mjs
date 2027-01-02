import { execFileSync } from "node:child_process";
import { resolve, join } from "node:path";
import { localToken } from "./lib/pairing.mjs";
import { installPanel } from "./lib/install-artifacts.mjs";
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
const destination = await installPanel({
  source: join(root, "dist/ae-panel"),
  userCepRoot: join(windows.appData, "Adobe/CEP/extensions"),
  otherCepRoots: [join(windows.commonFiles, "Adobe/CEP/extensions")],
  token: await localToken(join(root, ".ae-motion-agent-token"))
});
process.stdout.write(
  "Installed Motion MCP: " +
    destination +
    "\nReopen the panel (or restart AE if it is not listed) via Window > Extensions > Motion MCP.\n"
);
