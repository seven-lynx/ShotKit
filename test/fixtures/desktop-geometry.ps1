# Test fixture: desktop geometry straight from user32, so the capture tests
# can compare ShotKit's manifest against the same Win32 calls made again.
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Gm {
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern IntPtr GetProcessWindowStation();
  [DllImport("user32.dll", SetLastError = true)] public static extern bool GetUserObjectInformation(IntPtr h, int index, StringBuilder buffer, int length, out int needed);
  [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
}
"@
try { [Gm]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null } catch { try { [Gm]::SetProcessDPIAware() | Out-Null } catch { } }
$cx = [Gm]::GetSystemMetrics(0)
$cy = [Gm]::GetSystemMetrics(1)
$count = [Gm]::GetSystemMetrics(80)
$shell = [Gm]::GetShellWindow() -ne [IntPtr]::Zero
# A live desktop is WinSta0 with an input desktop open; a service session or a
# disconnected RDP desktop fails one of these even when a shell handle exists.
$winsta = ''
try {
  $sb = New-Object System.Text.StringBuilder 256
  $needed = 0
  if ([Gm]::GetUserObjectInformation([Gm]::GetProcessWindowStation(), 2, $sb, 512, [ref]$needed)) {
    $winsta = $sb.ToString()
  }
} catch { }
$input = 0
$inputHandle = [Gm]::OpenInputDesktop(0, $false, 0x0001)
if ($inputHandle -ne [IntPtr]::Zero) { $input = $inputHandle.ToInt64() }
Write-Output ("{""cx"":$cx,""cy"":$cy,""count"":$count,""shell"":$($shell.ToString().ToLower()),""winsta"":""$winsta"",""input"":$input}")
