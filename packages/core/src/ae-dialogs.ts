// Modal dialogs After Effects is showing, seen from outside the process.
//
// A modal dialog can stop every host call (seen with an alert raised through the
// panel's script channel): from the bridge that looks exactly like a hung AE,
// and the dialog is often hidden behind the main window. When a call times out
// or AE stays busy, this scan tells the agent what the dialog says, so it can
// ask the owner to close it instead of guessing. It only reads: it never
// presses a button, since what to answer is the owner's choice.
//
// Adapted from kumoproductions/mcp-aftereffects src/transport/dialogs.ts
// (MIT, commit b7a8afc9483e54384ba9cf10c2c6f32f64968ab3): every AE alert on
// Windows is a visible top-level "#32770" window owned by AfterFX.exe whose
// message sits in child Edit/Static controls; splash and Home windows are
// "#32770" too but carry no text. The scan shells out to PowerShell with a
// small C# helper (about 0.6 s), so it runs only when a failure needs
// explaining, never on the happy path.

import { execFile } from "node:child_process";
import { win32 } from "node:path";

export interface AeDialog {
  /** AfterFX.exe process that owns the dialog. */
  pid: number;
  /** The dialog's message, whitespace-trimmed. */
  text: string;
  /** Main-window title of the owning process (names its open project). */
  window: string | null;
}

/** Runs a PowerShell script and resolves with its stdout. Injectable for tests. */
export type PowerShellRunner = (script: string) => Promise<string>;

const SCAN_TIMEOUT_MS = 8_000;
const MAX_TEXT = 500;

// Everything goes through SendMessageTimeout so a hung window cannot hang the scan.
export const DIALOG_SCAN_SCRIPT = String.raw`
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class MotionMcpWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, StringBuilder l, uint f, uint t, out IntPtr r);
  public static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  static string Txt(IntPtr h) { var s = new StringBuilder(8192); IntPtr r; SendMessageTimeout(h, 0x000D, (IntPtr)8192, s, 2, 500, out r); return s.ToString(); }
  public static List<IntPtr> Tops() { var l = new List<IntPtr>(); EnumWindows((h, p) => { l.Add(h); return true; }, IntPtr.Zero); return l; }
  public static string Message(IntPtr w) {
    var parts = new List<string>();
    EnumChildWindows(w, (h, p) => {
      var c = Cls(h);
      if (c == "Edit" || c == "Static") { var t = Txt(h).Trim(); if (t.Length > 0) parts.Add(t); }
      return true;
    }, IntPtr.Zero);
    return String.Join("\n", parts);
  }
}
"@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ae = @{}
Get-Process AfterFX -ErrorAction SilentlyContinue | ForEach-Object { $ae[[int]$_.Id] = $_.MainWindowTitle }
$found = @()
foreach ($h in [MotionMcpWin]::Tops()) {
  $p = [uint32]0; [void][MotionMcpWin]::GetWindowThreadProcessId($h, [ref]$p)
  if (-not $ae.ContainsKey([int]$p)) { continue }
  if (-not [MotionMcpWin]::IsWindowVisible($h)) { continue }
  if ([MotionMcpWin]::Cls($h) -ne "#32770") { continue }
  $text = [MotionMcpWin]::Message($h)
  if ($text.Length -eq 0) { continue }
  $found += [pscustomobject]@{ pid = [int]$p; text = $text; window = $ae[[int]$p] }
}
ConvertTo-Json -Compress -Depth 3 -InputObject @($found)
`;

// The full path, never a bare name: another program on PATH must not run
// instead, and the scan only ever runs on Windows, where %SystemRoot% exists.
export function powershellExe(env: Record<string, string | undefined> = process.env): string {
  return win32.join(
    env.SystemRoot || env.windir || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe"
  );
}

// After Effects passes on the PATH it was started with, which may lack System32;
// a bare "wsl.exe" then fails with ENOENT and the chat cannot start (seen live).
export function wslExe(env: Record<string, string | undefined> = process.env): string {
  return win32.join(env.SystemRoot || env.windir || "C:\\Windows", "System32", "wsl.exe");
}

function runPowerShell(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      powershellExe(),
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { timeout: SCAN_TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    );
  });
}

/** Parses the scan's JSON. Anything unexpected reads as "no dialog". */
export function parseDialogScan(stdout: string): AeDialog[] {
  let value: unknown;
  try {
    value = JSON.parse(stdout.trim() || "[]");
  } catch {
    return [];
  }
  const items = Array.isArray(value) ? value : [value];
  const dialogs: AeDialog[] = [];
  for (const item of items) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.text !== "string" || record.text.trim() === "") continue;
    dialogs.push({
      pid: typeof record.pid === "number" ? record.pid : 0,
      text: record.text.trim().replace(/\s+/g, " ").slice(0, MAX_TEXT),
      window: typeof record.window === "string" && record.window !== "" ? record.window : null
    });
  }
  return dialogs;
}

/**
 * Lists the modal dialogs After Effects is showing. Windows only; elsewhere,
 * or when the scan fails, it answers an empty list.
 */
export async function scanAeDialogs(
  run: PowerShellRunner = runPowerShell,
  platform: NodeJS.Platform = process.platform
): Promise<AeDialog[]> {
  if (platform !== "win32") return [];
  try {
    return parseDialogScan(await run(DIALOG_SCAN_SCRIPT));
  } catch {
    return [];
  }
}
