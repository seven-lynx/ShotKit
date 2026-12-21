# Test fixture: close every process that owns a visible top-level window whose
# title contains a substring. Win11 notepad.exe is a stub: killing the spawned
# pid can leave the real window host running, so tests reap by window here.
param([Parameter(Mandatory = $true)][string]$TitleMatch)
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Killer {
  public delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool GetWindowThreadProcessId(IntPtr h, out uint pid);
  private static readonly EnumWindowsProc Cb = Collect;
  private static readonly List<uint> Pids = new List<uint>();
  private static string Needle = "";
  private static bool Collect(IntPtr h, IntPtr l) {
    if (IsWindowVisible(h)) {
      StringBuilder sb = new StringBuilder(512);
      GetWindowTextW(h, sb, sb.Capacity);
      if (sb.ToString().ToLowerInvariant().Contains(Needle)) {
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        if (pid != 0 && !Pids.Contains(pid)) Pids.Add(pid);
      }
    }
    return true;
  }
  public static List<uint> Owners(string needle) {
    Needle = needle.ToLowerInvariant();
    Pids.Clear();
    EnumWindows(Cb, IntPtr.Zero);
    return Pids;
  }
}
"@
foreach ($procId in [Killer]::Owners($TitleMatch)) {
  Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  Write-Output ("closed " + $procId)
}
