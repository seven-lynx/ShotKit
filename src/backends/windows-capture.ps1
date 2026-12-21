# shotkit windows capture: real Win32 APIs, no third-party binaries.
# Screenshot: EnumWindows + PrintWindow(PW_RENDERFULLCONTENT) with a screen
# BitBlt fallback for the window path, EnumDisplayMonitors + screen BitBlt for
# the display path. DPI-aware so geometry is physical pixels. Prints exactly
# one JSON object on stdout: geometry on success, {"error": ...} plus exit 1
# on failure.
param(
  [Parameter(Mandatory = $true)][string]$Mode,
  [string]$Window = '',
  [int]$Display = 1,
  [Parameter(Mandatory = $true)][string]$OutFile
)
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class Native {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct MONITORINFOEX {
    public uint cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szDevice;
  }

  public struct MonitorEntry { public RECT rect; public string device; public bool primary; }

  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  public delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdc, IntPtr lprcMonitor, IntPtr data);

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern int GetWindowTextLengthW(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint flags);
  [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorEnumProc cb, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFOEX mi);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);

  // Held as static fields so the delegates survive the native call.
  private static readonly EnumWindowsProc WindowsCb = CollectWindow;
  private static readonly MonitorEnumProc MonitorCb = CollectMonitor;
  private static readonly List<KeyValuePair<IntPtr, string>> Windows = new List<KeyValuePair<IntPtr, string>>();
  private static readonly List<MonitorEntry> Monitors = new List<MonitorEntry>();

  private static bool CollectWindow(IntPtr hWnd, IntPtr lParam) {
    if (IsWindowVisible(hWnd)) {
      int len = GetWindowTextLengthW(hWnd);
      if (len > 0) {
        StringBuilder sb = new StringBuilder(len + 1);
        GetWindowTextW(hWnd, sb, sb.Capacity);
        Windows.Add(new KeyValuePair<IntPtr, string>(hWnd, sb.ToString()));
      }
    }
    return true;
  }

  private static bool CollectMonitor(IntPtr hMonitor, IntPtr hdc, IntPtr lprcMonitor, IntPtr data) {
    // The callback's rect is authoritative; GetMonitorInfo marshalling is not
    // reliable in every hosted PowerShell, so its device name and flags are
    // decoration here and the primary flag falls back to origin + metrics.
    MonitorEntry e = new MonitorEntry();
    e.rect = (RECT)Marshal.PtrToStructure(lprcMonitor, typeof(RECT));
    e.device = "";
    e.primary = false;
    MONITORINFOEX mi = new MONITORINFOEX();
    mi.cbSize = (uint)Marshal.SizeOf(typeof(MONITORINFOEX));
    if (GetMonitorInfo(hMonitor, ref mi)) {
      e.device = mi.szDevice ?? "";
      e.primary = (mi.dwFlags & 1) != 0;
    }
    Monitors.Add(e);
    return true;
  }

  // Z order: EnumWindows walks top-down, so the first title match is the topmost.
  public static KeyValuePair<IntPtr, string>[] ListWindows() {
    Windows.Clear();
    EnumWindows(WindowsCb, IntPtr.Zero);
    return Windows.ToArray();
  }

  // Primary first (the monitor holding the origin with the primary metrics),
  // then left-to-right, top-to-bottom: a stable display index.
  public static MonitorEntry[] ListMonitors() {
    Monitors.Clear();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, MonitorCb, IntPtr.Zero);
    if (Monitors.Count == 0) return new MonitorEntry[0];
    int cx = GetSystemMetrics(0), cy = GetSystemMetrics(1);
    List<MonitorEntry> ordered = new List<MonitorEntry>();
    foreach (MonitorEntry raw in Monitors) {
      MonitorEntry e = raw;
      if (!e.primary && e.rect.left == 0 && e.rect.top == 0 &&
          e.rect.right - e.rect.left == cx && e.rect.bottom - e.rect.top == cy) {
        e.primary = true;
      }
      ordered.Add(e);
    }
    ordered.Sort((a, b) => {
      if (a.primary != b.primary) return a.primary ? -1 : 1;
      if (a.rect.left != b.rect.left) return a.rect.left.CompareTo(b.rect.left);
      return a.rect.top.CompareTo(b.rect.top);
    });
    return ordered.ToArray();
  }
}
"@

function Write-Json($obj) {
  ConvertTo-Json -InputObject $obj -Compress -Depth 4
}

try { [Native]::SetProcessDPIAware() | Out-Null } catch { }

try {
  if ($Mode -ne 'screenshot') {
    Write-Json ([pscustomobject]@{ error = 'bad_mode'; message = "unsupported mode $Mode" })
    exit 1
  }

  $warnings = @()
  $bmp = $null

  if ($Window -ne '') {
    # Window path: topmost visible window whose title contains the match.
    $needle = $Window.ToLowerInvariant()
    $hit = $null
    foreach ($pair in [Native]::ListWindows()) {
      if ($pair.Value.ToLowerInvariant().Contains($needle)) { $hit = $pair; break }
    }
    if ($null -eq $hit) {
      Write-Json ([pscustomobject]@{ error = 'window_not_found'; message = "no visible window title matches ""$Window""" })
      exit 1
    }
    $rect = New-Object Native+RECT
    [Native]::GetWindowRect($hit.Key, [ref]$rect) | Out-Null
    $w = $rect.right - $rect.left
    $h = $rect.bottom - $rect.top
    if ($w -lt 1 -or $h -lt 1 -or $rect.left -le -32000) {
      Write-Json ([pscustomobject]@{ error = 'window_offscreen'; message = "window ""$($hit.Value)"" is minimized or off-screen" })
      exit 1
    }
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $hdc = $g.GetHdc()
    $printed = [Native]::PrintWindow($hit.Key, $hdc, 2) # PW_RENDERFULLCONTENT
    $g.ReleaseHdc($hdc)
    if (-not $printed) {
      $warnings += 'PrintWindow failed; captured the window area from the screen instead'
      $g.CopyFromScreen($rect.left, $rect.top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
    }
    $g.Dispose()
    $info = [ordered]@{
      kind    = 'window'
      title   = $hit.Value
      hwnd    = [int64]$hit.Key
      x       = $rect.left
      y       = $rect.top
      width   = $w
      height  = $h
      display = $null
    }
  } else {
    # Display path: 1-based monitor index, BitBlt of that monitor's area.
    $monitors = [Native]::ListMonitors()
    if ($Display -lt 1 -or $Display -gt $monitors.Length) {
      Write-Json ([pscustomobject]@{ error = 'display_not_found'; message = "display $Display does not exist ($($monitors.Length) monitor(s) attached)" })
      exit 1
    }
    $mon = $monitors[$Display - 1]
    $rect = $mon.rect
    $w = $rect.right - $rect.left
    $h = $rect.bottom - $rect.top
    if ($w -lt 1 -or $h -lt 1) {
      Write-Json ([pscustomobject]@{ error = 'display_not_found'; message = "display $Display has no area" })
      exit 1
    }
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($rect.left, $rect.top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
    $g.Dispose()
    $info = [ordered]@{
      kind    = 'display'
      title   = $mon.device
      hwnd    = $null
      x       = $rect.left
      y       = $rect.top
      width   = $w
      height  = $h
      display = $Display
    }
  }

  $dir = Split-Path -Parent $OutFile
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  if (Test-Path $OutFile) { Remove-Item $OutFile -Force }
  $bmp.Save($OutFile, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()

  $osBuild = [Environment]::OSVersion.Version.ToString()
  try {
    $cv = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction Stop
    if ($cv.CurrentBuildNumber) {
      $v = [Environment]::OSVersion.Version
      $osBuild = "$($v.Major).$($v.Minor).$($cv.CurrentBuildNumber)"
      if ($null -ne $cv.UBR) { $osBuild = "$osBuild.$($cv.UBR)" }
    }
  } catch { }
  $info.osBuild = $osBuild
  $info.warnings = @($warnings)
  Write-Json ([pscustomobject]$info)
  exit 0
} catch {
  Write-Json ([pscustomobject]@{ error = 'capture_failed'; message = "$_" })
  exit 1
}
