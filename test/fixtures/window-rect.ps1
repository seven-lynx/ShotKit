# Test fixture: topmost visible window whose title contains a substring, from
# a live EnumWindows + GetWindowRect walk independent of ShotKit's own script,
# so tests can compare captured geometry against what Windows reports.
param([Parameter(Mandatory = $true)][string]$TitleMatch)
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Fw {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int left, top, right, bottom; }
  public delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  private static readonly EnumWindowsProc Cb = Collect;
  private static readonly List<IntPtr> Hits = new List<IntPtr>();
  private static readonly List<string> Titles = new List<string>();
  private static string Needle = "";
  private static bool Collect(IntPtr h, IntPtr l) {
    if (IsWindowVisible(h)) {
      StringBuilder sb = new StringBuilder(512);
      GetWindowTextW(h, sb, sb.Capacity);
      if (sb.ToString().ToLowerInvariant().Contains(Needle)) { Hits.Add(h); Titles.Add(sb.ToString()); }
    }
    return true;
  }
  public static string Rect(string needle) {
    Needle = needle.ToLowerInvariant();
    Hits.Clear(); Titles.Clear();
    EnumWindows(Cb, IntPtr.Zero);
    if (Hits.Count == 0) return "{\"found\":false}";
    R r;
    bool ok = GetWindowRect(Hits[0], out r);
    string t = Titles[0].Replace("\\", "\\\\").Replace("\"", "\\\"");
    return "{\"found\":" + (ok ? "true" : "false") + ",\"title\":\"" + t + "\",\"width\":" +
      (r.right - r.left) + ",\"height\":" + (r.bottom - r.top) + "}";
  }
}
"@
try { [Fw]::SetProcessDPIAware() | Out-Null } catch { }
[Fw]::Rect($TitleMatch)
