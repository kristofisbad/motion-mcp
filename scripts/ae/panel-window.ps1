param(
 [Parameter(Mandatory=$true)][string]$RequestId,
 [Parameter(Mandatory=$true)][string]$Workspace,
 [Parameter(Mandatory=$true)][string]$Label,
 [ValidateSet('Inspect','Capture','Close')][string]$Action='Inspect',
 [string]$OutDir
)
$ErrorActionPreference='Stop'
$lease=Join-Path $env:TEMP 'figma-to-ae-auto-session.lock\owner.json'
if(-not (Test-Path -LiteralPath $lease -PathType Leaf)){throw 'Exact active Motion MCP lease owner required; no window action was performed.'}
$owner=Get-Content -LiteralPath $lease -Raw | ConvertFrom-Json
if($owner.requestId -cne $RequestId -or $owner.workspace -cne $Workspace -or $owner.label -cne $Label -or -not $Label.StartsWith('motion-mcp-')){
 throw 'Exact active Motion MCP lease owner required; no window action was performed.'
}
if($Action -eq 'Capture'){
 if(-not $OutDir){throw 'Capture requires an ignored output directory.'}
 $local=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\.local'))
 $OutDir=[IO.Path]::GetFullPath($OutDir)
 if(-not $OutDir.StartsWith($local+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Capture output must be inside this repository .local directory.'}
}
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class MotionPanelWindow {
 [StructLayout(LayoutKind.Sequential)] public struct RECT {public int Left,Top,Right,Bottom;}
 [StructLayout(LayoutKind.Sequential)] public struct POINT {public int X,Y;}
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h,uint flag);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,StringBuilder text,int count);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h,StringBuilder text,int count);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h,ref POINT p);
 [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int cmd);
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h,IntPtr hdc,uint flags);
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr h,uint message,IntPtr w,IntPtr l,uint flags,uint timeout,out IntPtr result);
}
"@
function WindowClass([IntPtr]$h){$s=New-Object System.Text.StringBuilder 512;[void][MotionPanelWindow]::GetClassName($h,$s,512);return $s.ToString()}
function WindowTitle([IntPtr]$h){$s=New-Object System.Text.StringBuilder 512;[void][MotionPanelWindow]::GetWindowText($h,$s,512);return $s.ToString()}
function WindowPid([IntPtr]$h){$id=[uint32]0;[void][MotionPanelWindow]::GetWindowThreadProcessId($h,[ref]$id);return $id}
$listeners=@(Get-NetTCPConnection -LocalPort 38422 -State Listen -ErrorAction Stop)
if($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1'){throw 'Expected one loopback bridge only.'}
$engine=Get-CimInstance Win32_Process -Filter "ProcessId=$($listeners[0].OwningProcess)"
if($engine.Name -ne 'CEPHtmlEngine.exe' -or $engine.CommandLine -notmatch '--params_extensionid=local\.ae-motion-agent\.panel(?:\s|$)' -or $engine.CommandLine -notmatch '--type=renderer(?:\s|$)'){throw 'Bridge process is not our exact CEP renderer.'}
if($engine.CommandLine -notmatch '--params_windowid=(\d+)'){throw 'Missing exact CEP window ID.'}
$h=[IntPtr][long]$Matches[1]
if($engine.CommandLine -notmatch '--params_extensionuuid=([a-f0-9-]+)'){throw 'Missing exact CEP instance UUID.'}
$uuid=$Matches[1]
if($engine.CommandLine -notmatch '--params_serverid=(\d+)'){throw 'Missing host PID.'}
$hostPid=[uint32]$Matches[1]
$ae=@(Get-CimInstance Win32_Process | Where-Object {$_.Name -eq 'AfterFX.exe'})
if($ae.Count -ne 1 -or $ae[0].ProcessId -ne $hostPid -or $ae[0].ExecutablePath -notmatch '\\Adobe After Effects (2026|2027)\\Support Files\\AfterFX\.exe$'){throw 'Expected exactly one AE 2026 or 2027 host.'}
$parent=[MotionPanelWindow]::GetParent($h)
$root=[MotionPanelWindow]::GetAncestor($h,2)
$main=[MotionPanelWindow]::GetParent($root)
if(-not [MotionPanelWindow]::IsWindow($h) -or (WindowClass $h) -ne $uuid -or (WindowPid $h) -ne $hostPid -or (WindowClass $parent) -ne 'WC_PLUGPLUG_HTMLEXTENSION_CLASS_NAME' -or (WindowTitle $parent) -ne 'Motion MCP' -or (WindowPid $parent) -ne $hostPid){throw 'Exact panel HWND ownership failed.'}
if($root -eq $main -or (WindowClass $root) -ne 'DroverLord - Window Class' -or (WindowClass $main) -notmatch '^AE_CApplication_(26|27)\.' -or (WindowPid $root) -ne $hostPid -or (WindowPid $main) -ne $hostPid){throw 'Expected our floating outer panel, not a docked/unknown window.'}
[void][MotionPanelWindow]::SetProcessDPIAware()
$r=New-Object MotionPanelWindow+RECT
if(-not [MotionPanelWindow]::GetWindowRect($h,[ref]$r)){throw 'Panel geometry unavailable.'}
$report=@{completed=$true;action=$Action;hostPid=$hostPid;rendererPid=$engine.ProcessId;child=$h.ToInt64();outer=$root.ToInt64();dpi=[MotionPanelWindow]::GetDpiForWindow($h);width=$r.Right-$r.Left;height=$r.Bottom-$r.Top;minimized=[MotionPanelWindow]::IsIconic($main)}
if($Action -eq 'Close'){
 # Only the managed OUTER panel closes AE's extension-manager lifecycle.
 $result=[IntPtr]::Zero
 $ack=[MotionPanelWindow]::SendMessageTimeout($root,16,[IntPtr]::Zero,[IntPtr]::Zero,2,5000,[ref]$result)
 if($ack -eq [IntPtr]::Zero){throw 'Managed panel close acknowledgement unknown; preserve the lease.'}
 $report.outerStillExists=[MotionPanelWindow]::IsWindow($root)
}elseif($Action -eq 'Capture'){
 Add-Type -AssemblyName System.Drawing
 $point=New-Object MotionPanelWindow+POINT
 $point.X=$r.Left;$point.Y=$r.Top
 if(-not [MotionPanelWindow]::ScreenToClient($parent,[ref]$point)){throw 'Relative panel position unavailable.'}
 $width=$report.width;$height=$report.height;$wasIconic=$report.minimized
 $rootVisible=[MotionPanelWindow]::IsWindowVisible($root)
 $dpi=$report.dpi
 if($dpi -lt 96 -or $dpi -gt 384){throw 'Unexpected panel DPI.'}
 $shots=New-Object 'System.Collections.Generic.List[object]'
 New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
 try{
  if($wasIconic){[void][MotionPanelWindow]::ShowWindow($main,4)}
  [void][MotionPanelWindow]::ShowWindow($root,8)
  Start-Sleep -Milliseconds 1000
  foreach($size in @(@{name='minimum';w=180;h=60},@{name='default';w=280;h=90},@{name='wide';w=600;h=120})){
   if((WindowClass $h) -ne $uuid -or (WindowPid $h) -ne $hostPid){throw 'Panel HWND identity changed.'}
   $w=[int][Math]::Round($size.w*$dpi/96);$v=[int][Math]::Round($size.h*$dpi/96)
   if(-not [MotionPanelWindow]::SetWindowPos($h,[IntPtr]::Zero,$point.X,$point.Y,$w,$v,20)){throw 'Owned child resize failed.'}
   Start-Sleep -Milliseconds 1000
   $client=New-Object MotionPanelWindow+RECT
   if(-not [MotionPanelWindow]::GetClientRect($h,[ref]$client) -or $client.Right -ne $w -or $client.Bottom -ne $v){throw 'Panel dimensions did not match.'}
   $bitmap=New-Object System.Drawing.Bitmap $w,$v
   try{
    $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
    try{
     $hdc=$graphics.GetHdc()
     try{if(-not [MotionPanelWindow]::PrintWindow($h,$hdc,3)){throw 'Owned child capture failed.'}}
     finally{$graphics.ReleaseHdc($hdc)}
    }finally{$graphics.Dispose()}
    $path=Join-Path $OutDir ($size.name+'.png')
    $bitmap.Save($path,[System.Drawing.Imaging.ImageFormat]::Png)
   }finally{$bitmap.Dispose()}
   $shots.Add(@{name=$size.name;cssWidth=$size.w;cssHeight=$size.h;pixelWidth=$w;pixelHeight=$v;path=$path})
  }
 }finally{
  $restoreFailure=$null
  if([MotionPanelWindow]::IsWindow($h) -and (WindowClass $h) -eq $uuid -and (WindowPid $h) -eq $hostPid){
   if(-not [MotionPanelWindow]::SetWindowPos($h,[IntPtr]::Zero,$point.X,$point.Y,$width,$height,20)){$restoreFailure='Original geometry restore failed; preserve the lease.'}
  }else{$restoreFailure='Original panel disappeared before restore; preserve the lease.'}
  if(-not $rootVisible -and [MotionPanelWindow]::IsWindow($root) -and (WindowPid $root) -eq $hostPid){[void][MotionPanelWindow]::ShowWindow($root,0)}
  if($wasIconic -and [MotionPanelWindow]::IsWindow($main) -and (WindowPid $main) -eq $hostPid){[void][MotionPanelWindow]::ShowWindow($main,7)}
  if($restoreFailure){throw $restoreFailure}
 }
 $restored=New-Object MotionPanelWindow+RECT
 [void][MotionPanelWindow]::GetWindowRect($h,[ref]$restored)
 if($restored.Left -ne $r.Left -or $restored.Top -ne $r.Top -or $restored.Right -ne $r.Right -or $restored.Bottom -ne $r.Bottom -or [MotionPanelWindow]::IsIconic($main) -ne $wasIconic){throw 'Panel geometry/minimization restoration mismatch; preserve the lease.'}
 $report.restored=$true;$report.shots=@($shots.ToArray())
}
ConvertTo-Json $report -Depth 5
