# Test fixture: desktop geometry straight from user32, so the capture tests
# can compare ShotKit's manifest against the same Win32 calls made again.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Gm {
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
}
"@
try { [Gm]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null } catch { try { [Gm]::SetProcessDPIAware() | Out-Null } catch { } }
$cx = [Gm]::GetSystemMetrics(0)
$cy = [Gm]::GetSystemMetrics(1)
$count = [Gm]::GetSystemMetrics(80)
$shell = [Gm]::GetShellWindow() -ne [IntPtr]::Zero
Write-Output ("{""cx"":$cx,""cy"":$cy,""count"":$count,""shell"":$($shell.ToString().ToLower())}")
