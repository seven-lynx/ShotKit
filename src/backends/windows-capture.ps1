# shotkit windows capture: real Win32 APIs, no third-party binaries.
# Screenshot: EnumWindows + PrintWindow(PW_RENDERFULLCONTENT) with a screen
# BitBlt fallback for the window path, EnumDisplayMonitors + screen BitBlt for
# the display path. Per-Monitor V2 DPI awareness is declared before any
# measurement, so rectangles and captured pixels are physical pixels; DXGI
# Desktop Duplication's rotation/mixed-DPI constraints are detected so the
# backend stays on the GDI BitBlt fallback where those constraints apply.
# Record: the same target selection captures JPEG frames (screen BitBlt, or
# PrintWindow with the same BitBlt fallback for a window) and pipes them into
# the bundled ffmpeg, which encodes VP9 WebM.
# Prints exactly one JSON object on stdout: geometry on success, {"error": ...}
# plus exit 1 on failure.
param(
  [Parameter(Mandatory = $true)][string]$Mode,
  [string]$Window = '',
  [int]$Display = 1,
  [Parameter(Mandatory = $true)][string]$OutFile,
  [int]$DurationMs = 0,
  [int]$Fps = 8,
  [string]$Ffmpeg = ''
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
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public ushort dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
    public uint dmFields;
    public int dmPositionX, dmPositionY;
    public uint dmDisplayOrientation, dmDisplayFixedOutput;
    public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public ushort dmLogPixels;
    public uint dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency,
      dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2,
      dmPanningWidth, dmPanningHeight;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct MONITORINFOEX {
    public uint cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szDevice;
  }

  public struct MonitorEntry {
    public RECT rect;
    public string device;
    public bool primary;
    public IntPtr handle;
    public int dpi;
    public int rotation;
  }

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
  [DllImport("user32.dll", SetLastError = true)] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern IntPtr GetThreadDpiAwarenessContext();
  [DllImport("user32.dll")] public static extern bool AreDpiAwarenessContextsEqual(IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetDpiForSystem();
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool EnumDisplaySettingsW(string deviceName, int modeNum, ref DEVMODE devMode);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);

  // Held as static fields so the delegates survive the native call.
  private static readonly EnumWindowsProc WindowsCb = CollectWindow;
  private static readonly MonitorEnumProc MonitorCb = CollectMonitor;
  private static readonly EnumWindowsProc FindMonitorCb = FindMonitorWindow;
  private static readonly List<KeyValuePair<IntPtr, string>> Windows = new List<KeyValuePair<IntPtr, string>>();
  private static readonly List<MonitorEntry> Monitors = new List<MonitorEntry>();
  private static IntPtr wantMonitor = IntPtr.Zero;
  private static IntPtr foundHwnd = IntPtr.Zero;

  // Declare Per-Monitor V2 before anything queries a metric or captures:
  // without it Windows virtualizes geometry to 96-DPI units and stretches
  // output on mixed-DPI desktops. Returns the awareness now in force.
  public static string DeclareDpiAwareness() {
    try {
      if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return CurrentDpiAwareness();
    } catch { }
    string now = CurrentDpiAwareness();
    if (now != "unaware" && now != "unknown") return now;
    try {
      if (SetProcessDPIAware()) return CurrentDpiAwareness();
    } catch { }
    return CurrentDpiAwareness();
  }

  public static string CurrentDpiAwareness() {
    try {
      IntPtr ctx = GetThreadDpiAwarenessContext();
      if (AreDpiAwarenessContextsEqual(ctx, new IntPtr(-4))) return "per-monitor-v2";
      if (AreDpiAwarenessContextsEqual(ctx, new IntPtr(-3))) return "per-monitor-v1";
      if (AreDpiAwarenessContextsEqual(ctx, new IntPtr(-2))) return "system";
      if (AreDpiAwarenessContextsEqual(ctx, new IntPtr(-1))) return "unaware";
      return "unknown";
    } catch { return "unknown"; }
  }

  private static bool FindMonitorWindow(IntPtr hWnd, IntPtr lParam) {
    if (IsWindowVisible(hWnd)) {
      if (MonitorFromWindow(hWnd, 2) == wantMonitor) { foundHwnd = hWnd; return false; }
    }
    return true;
  }

  // GetDpiForWindow is the per-monitor-DPI-aware read (GetDpiForMonitor is
  // documented as not DPI aware); the first visible window on the monitor
  // supplies its monitor's DPI. A windowless non-primary monitor defaults 96.
  private static uint DpiForMonitor(IntPtr hMonitor, bool primary) {
    wantMonitor = hMonitor;
    foundHwnd = IntPtr.Zero;
    try {
      EnumWindows(FindMonitorCb, IntPtr.Zero);
      if (foundHwnd != IntPtr.Zero) return GetDpiForWindow(foundHwnd);
      if (primary) return GetDpiForSystem();
    } catch { }
    return 96;
  }

  public static int RotationForDevice(string device) {
    if (string.IsNullOrEmpty(device)) return 0;
    try {
      DEVMODE dm = new DEVMODE();
      dm.dmSize = (ushort)Marshal.SizeOf(typeof(DEVMODE));
      if (EnumDisplaySettingsW(device, -1, ref dm)) return (int)dm.dmDisplayOrientation * 90;
    } catch { }
    return 0;
  }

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
    e.handle = hMonitor;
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
      e.dpi = (int)DpiForMonitor(e.handle, e.primary);
      e.rotation = RotationForDevice(e.device);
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

function Fail($code, $message) {
  Write-Json ([pscustomobject]@{ error = $code; message = $message })
  exit 1
}

function New-FrameBitmap {
  param([string]$Kind, [IntPtr]$Hwnd, $Rect, [int]$W, [int]$H)
  $bmp = New-Object System.Drawing.Bitmap($W, $H)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $fallback = $false
  try {
    if ($Kind -eq 'window') {
      $hdc = $g.GetHdc()
      $printed = $false
      try { $printed = [Native]::PrintWindow($Hwnd, $hdc, 2) } finally { $g.ReleaseHdc($hdc) }
      if (-not $printed) {
        $g.CopyFromScreen($Rect.left, $Rect.top, 0, 0, (New-Object System.Drawing.Size($W, $H)))
        $fallback = $true
      }
    } else {
      $g.CopyFromScreen($Rect.left, $Rect.top, 0, 0, (New-Object System.Drawing.Size($W, $H)))
    }
  } finally {
    $g.Dispose()
  }
  return [pscustomobject]@{ Bitmap = $bmp; Fallback = $fallback }
}

$dpiAwareness = 'unknown'
try { $dpiAwareness = [Native]::DeclareDpiAwareness() } catch { }

try {
  if ($Mode -ne 'screenshot' -and $Mode -ne 'record') {
    Fail 'bad_mode' "unsupported mode $Mode"
  }

  $warnings = @()
  if ($dpiAwareness -ne 'per-monitor-v2') {
    $warnings += "DPI awareness is $dpiAwareness, not per-monitor-v2; screen metrics may be virtualized"
  }
  $kind = ''
  $targetHwnd = [IntPtr]::Zero
  $title = ''
  $displayIndex = $null
  $hwndOut = $null

  # Enumerated once for both paths: the window path reports the monitor table
  # too, and the display path indexes it 1-based in the sorted order.
  $monitors = [Native]::ListMonitors()
  $monitorList = @()
  for ($mi = 0; $mi -lt $monitors.Length; $mi += 1) {
    $mo = $monitors[$mi]
    $monitorList += [pscustomobject]@{
      display  = $mi + 1
      x        = $mo.rect.left
      y        = $mo.rect.top
      width    = $mo.rect.right - $mo.rect.left
      height   = $mo.rect.bottom - $mo.rect.top
      dpi      = $mo.dpi
      rotation = $mo.rotation
      primary  = [bool]$mo.primary
      device   = $mo.device
    }
  }

  if ($Window -ne '') {
    # Window path: topmost visible window whose title contains the match.
    $needle = $Window.ToLowerInvariant()
    $hit = $null
    foreach ($pair in [Native]::ListWindows()) {
      if ($pair.Value.ToLowerInvariant().Contains($needle)) { $hit = $pair; break }
    }
    if ($null -eq $hit) {
      Fail 'window_not_found' "no visible window title matches ""$Window"""
    }
    $rect = New-Object Native+RECT
    [Native]::GetWindowRect($hit.Key, [ref]$rect) | Out-Null
    $w = $rect.right - $rect.left
    $h = $rect.bottom - $rect.top
    if ($w -lt 1 -or $h -lt 1 -or $rect.left -le -32000) {
      Fail 'window_offscreen' "window ""$($hit.Value)"" is minimized or off-screen"
    }
    $kind = 'window'
    $targetHwnd = $hit.Key
    $title = $hit.Value
    $hwndOut = [int64]$hit.Key
  } else {
    # Display path: 1-based monitor index, BitBlt of that monitor's area.
    if ($Display -lt 1 -or $Display -gt $monitors.Length) {
      Fail 'display_not_found' "display $Display does not exist ($($monitors.Length) monitor(s) attached)"
    }
    $mon = $monitors[$Display - 1]
    $rect = $mon.rect
    $w = $rect.right - $rect.left
    $h = $rect.bottom - $rect.top
    if ($w -lt 1 -or $h -lt 1) {
      Fail 'display_not_found' "display $Display has no area"
    }
    $kind = 'display'
    $title = $mon.device
    $displayIndex = $Display
  }

  if ($Mode -eq 'screenshot') {
    $frame = New-FrameBitmap -Kind $kind -Hwnd $targetHwnd -Rect $rect -W $w -H $h
    if ($frame.Fallback) {
      $warnings += 'PrintWindow failed; captured the window area from the screen instead'
    }
    $dir = Split-Path -Parent $OutFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    if (Test-Path -LiteralPath $OutFile) { Remove-Item -LiteralPath $OutFile -Force }
    $frame.Bitmap.Save($OutFile, [System.Drawing.Imaging.ImageFormat]::Png)
    $frame.Bitmap.Dispose()
    $info = [ordered]@{
      kind    = $kind
      title   = $title
      hwnd    = $hwndOut
      x       = $rect.left
      y       = $rect.top
      width   = $w
      height  = $h
      display = $displayIndex
      dpiAwareness = $dpiAwareness
      monitors = $monitorList
    }
  } else {
    if ($DurationMs -lt 1) { Fail 'bad_duration' 'record duration must be positive' }
    if ($Fps -lt 1) { Fail 'bad_fps' 'record fps must be positive' }
    if ($Ffmpeg -eq '' -or -not (Test-Path -LiteralPath $Ffmpeg)) {
      Fail 'ffmpeg_missing' 'bundled ffmpeg not found'
    }
    $frameCount = [Math]::Max(1, [int][Math]::Round(($DurationMs * $Fps) / 1000.0))
    $jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
      Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
    if ($null -eq $jpeg) { Fail 'capture_failed' 'no JPEG encoder available' }

    $dir = Split-Path -Parent $OutFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    if (Test-Path -LiteralPath $OutFile) { Remove-Item -LiteralPath $OutFile -Force }

    $ffArgs = @(
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', "$Fps", '-i', 'pipe:0',
      '-an', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
      '-b:v', '0', '-crf', '38', '-f', 'webm', $OutFile
    )
    $quoted = foreach ($a in $ffArgs) {
      if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a }
    }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Ffmpeg
    $psi.Arguments = ($quoted -join ' ')
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    $errTask = $proc.StandardError.ReadToEndAsync()
    $stdin = $proc.StandardInput.BaseStream
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $fallbackSeen = $false
    try {
      for ($i = 0; $i -lt $frameCount; $i += 1) {
        $frame = New-FrameBitmap -Kind $kind -Hwnd $targetHwnd -Rect $rect -W $w -H $h
        if ($frame.Fallback) { $fallbackSeen = $true }
        $ms = New-Object System.IO.MemoryStream
        try {
          $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
          $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter(
            [System.Drawing.Imaging.Encoder]::Quality, [long]70)
          $frame.Bitmap.Save($ms, $jpeg, $encParams)
          $bytes = $ms.ToArray()
        } finally {
          $frame.Bitmap.Dispose()
          $ms.Dispose()
        }
        $stdin.Write($bytes, 0, $bytes.Length)
        $stdin.Flush()
        $due = [int](($i + 1) * 1000.0 / $Fps)
        $wait = $due - [int]$sw.ElapsedMilliseconds
        if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
      }
      $stdin.Close()
    } catch {
      try { $stdin.Close() } catch { }
      try { if (-not $proc.HasExited) { $proc.Kill() } } catch { }
      throw
    }
    if (-not $proc.WaitForExit(35000)) {
      try { $proc.Kill() } catch { }
      Fail 'ffmpeg_failed' 'ffmpeg did not finish encoding within 35s'
    }
    $errText = $errTask.GetAwaiter().GetResult()
    if ($proc.ExitCode -ne 0) {
      Fail 'ffmpeg_failed' ("ffmpeg exited " + $proc.ExitCode + ": " + $errText.Trim())
    }
    if (-not (Test-Path -LiteralPath $OutFile)) {
      Fail 'output_missing' 'ffmpeg wrote no output file'
    }
    if ($fallbackSeen) {
      $warnings += 'PrintWindow failed; captured the window area from the screen instead'
    }
    $info = [ordered]@{
      kind    = $kind
      title   = $title
      hwnd    = $hwndOut
      x       = $rect.left
      y       = $rect.top
      width   = $w
      height  = $h
      display = $displayIndex
      frames  = $frameCount
      fps     = $Fps
      dpiAwareness = $dpiAwareness
      monitors = $monitorList
    }
  }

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
