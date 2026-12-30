// Desktop coordination adapted from verified figma-to-ae 1e6e178.
// Keep the legacy shared lease filename for cross-repository exclusion.
// Never expire/adopt a lease or kill AE.
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, open, rm, lstat, writeFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { cmdPath, powershellPath } from "../lib/windows-tool-path.mjs";

// Supported and tested: AE 2026 (primary, the owner's working version) and AE
// 2027 (installed next to it, unused). The shared runner also defaults to 2026,
// and requireRunningAe() pins it to the one AE that is actually running.
export const SUPPORTED_AE = ["2026", "2027"];
// AfterFX.com of one install, as this Node sees it: Windows Node or WSL.
function afterFxPath(year) {
  const programs =
    process.platform === "win32"
      ? (process.env.ProgramFiles ?? "C:\\Program Files")
      : "/mnt/c/Program Files";
  return programs + "/Adobe/Adobe After Effects " + year + "/Support Files/AfterFX.com";
}
process.env.AE_AFTERFX ??= afterFxPath("2026");

// Exactly one running AfterFX.exe from a supported install; returns its year
// and process ID and points the runner at that install's AfterFX.com. Never
// launches or kills AE and has no project-state gate.
export function requireRunningAe() {
  const check = spawnSync(
    powershellPath(),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      'ConvertTo-Json -InputObject @(Get-CimInstance Win32_Process | Where-Object {$_.Name -eq "AfterFX.exe"} | ForEach-Object {@{pid=$_.ProcessId; path=$_.ExecutablePath}})'
    ],
    { encoding: "utf8", timeout: 15_000 }
  );
  const found = check.error || check.status !== 0 ? [] : JSON.parse(check.stdout || "[]");
  const year = /\\Adobe After Effects (\d{4})\\Support Files\\AfterFX\.exe$/i.exec(
    String(found[0]?.path ?? "")
  )?.[1];
  if (found.length !== 1 || year === undefined || !SUPPORTED_AE.includes(year))
    throw new Error(
      "Exactly one already-running AE " +
        SUPPORTED_AE.join(" or ") +
        " session is required; no project-state gate."
    );
  process.env.AE_AFTERFX = afterFxPath(year);
  return { year, pid: found[0].pid };
}

export function windowsTemp(useOverride = true) {
  function command(name, args) {
    const result = spawnSync(name, args, { encoding: "utf8", timeout: 30000, maxBuffer: 65536 });
    if (result.error || result.status !== 0 || typeof result.stdout !== "string")
      throw new Error("Cannot determine the Windows temp folder for After Effects");
    return result.stdout.trim();
  }
  const canonical = command(cmdPath(), ["/c", "echo %TEMP%"]);
  if (!/^[A-Za-z]:[\\/]/.test(canonical) || /[\x00-\x1f]/.test(canonical))
    throw new Error("Cannot determine the Windows temp folder for After Effects");
  const leaseRoot =
    process.platform === "win32" ? canonical : command("wslpath", ["-u", canonical]);
  const legacyRoot = process.env.AE_WIN_TEMP;
  if (legacyRoot !== undefined && (!isAbsolute(legacyRoot) || /[\x00-\x1f]/.test(legacyRoot)))
    throw new Error("AE_WIN_TEMP must be an absolute Windows-writable path");
  const override = useOverride ? legacyRoot : undefined;
  const raw = !override
    ? canonical
    : process.platform === "win32"
      ? override
      : command("wslpath", ["-w", override]);
  const wsl = override ?? leaseRoot;
  if (
    !/^[A-Za-z]:[\\/]/.test(raw) ||
    !isAbsolute(wsl) ||
    !isAbsolute(leaseRoot) ||
    /[\x00-\x1f]/.test(raw + wsl + leaseRoot)
  )
    throw new Error("Invalid Windows temp mapping");
  // Staging overrides must never create a second coordination root for the same AE.
  return {
    wsl: resolve(wsl),
    windows: raw.replace(/\\/g, "/"),
    leaseRoot: resolve(leaseRoot),
    legacyRoot: resolve(legacyRoot ?? leaseRoot)
  };
}

export async function acquireAeLease(temp, owner, legacyRoot = temp) {
  // Refuse a retained pre-coordinator lease in an older staging override too.
  if (resolve(legacyRoot) !== resolve(temp)) {
    try {
      await lstat(resolve(legacyRoot, "figma-to-ae-auto-session.lock"));
      return undefined;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const lease = resolve(temp, "figma-to-ae-auto-session.lock"); // Preserve existing retained leases.
  try {
    await mkdir(lease);
  } catch (error) {
    if (error.code === "EEXIST") return undefined;
    throw error;
  }
  // A failed owner write is uncertain; keep the directory rather than adopting it.
  await writeFile(resolve(lease, "owner.json"), JSON.stringify(owner) + "\n");
  return async () => {
    const file = await open(resolve(lease, "owner.json"), "r");
    let recorded;
    try {
      const info = await file.stat(),
        size = info.size;
      if (!info.isFile() || !Number.isSafeInteger(size) || size < 1 || size > 16384)
        throw new Error("AE session lease ownership changed; it was preserved");
      const bytes = Buffer.alloc(size + 1);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== size)
        throw new Error("AE session lease ownership changed; it was preserved");
      recorded = JSON.parse(bytes.subarray(0, size).toString("utf8"));
    } finally {
      await file.close();
    }
    if (
      recorded === null ||
      typeof recorded !== "object" ||
      Array.isArray(recorded) ||
      recorded.requestId !== owner.requestId ||
      recorded.workspace !== owner.workspace ||
      recorded.label !== owner.label
    )
      throw new Error("AE session lease ownership changed; it was preserved");
    await rm(lease, { recursive: true });
  };
}

// Legacy probes are wrapped before their preparation/launch. Only a caller that
// has verified completion, cleanup and any asynchronous outputs may mark safe.
export async function withAeSession(label, run, temp = windowsTemp(false)) {
  await mkdir(temp.wsl, { recursive: true });
  const owner = Object.freeze({ requestId: randomUUID(), workspace: resolve(temp.wsl), label });
  const release = await acquireAeLease(
    temp.leaseRoot ?? temp.wsl,
    owner,
    temp.legacyRoot ?? temp.wsl
  );
  if (release === undefined)
    throw new Error(
      "AE_SESSION_BUSY: Another or uncertain run holds the AE session lease; do not remove it while a harness may still run"
    );
  let launched = false,
    complete = false;
  const session = {
    temp,
    get owner() {
      return owner;
    },
    markLaunched() {
      launched = true;
    },
    confirmComplete() {
      if (!launched) throw new Error("Cannot confirm an unlaunched AE request");
      complete = true;
    },
    get canClean() {
      return !launched || complete;
    }
  };
  const retained = () =>
    process.stderr.write(
      "AE completion is uncertain; session lease and staging were retained. Stop further desktop tests.\n"
    );
  let result;
  try {
    result = await run(session);
  } catch (error) {
    if (session.canClean) {
      try {
        await release();
      } catch (releaseError) {
        process.stderr.write(
          "Lease release failed: " +
            (releaseError instanceof Error ? releaseError.message : String(releaseError)) +
            "\n"
        );
      }
    } else retained();
    throw error;
  }
  if (session.canClean) await release();
  else retained();
  return result;
}
