// Desktop precondition for the live Windows capture tests. The probe is the
// JSON printed by test/fixtures/desktop-geometry.ps1. A session that can
// capture reports a shell window, the WinSta0 window station and a handle from
// OpenInputDesktop; a service session or a disconnected desktop misses at
// least one, and the live cases skip there instead of failing.
export function desktopSkipReason(probe, platform = process.platform) {
  if (platform !== 'win32') return 'windows capture needs a Windows host';
  if (!probe || typeof probe !== 'object') {
    return 'no interactive desktop: the desktop geometry probe failed';
  }
  if (probe.shell !== true) return 'no interactive desktop: no shell window on this desktop';
  if (!/^winsta0$/i.test(String(probe.winsta ?? ''))) {
    return `no interactive desktop: window station is ${probe.winsta ?? 'unknown'}, not WinSta0`;
  }
  if (!Number(probe.input)) {
    return 'no interactive desktop: OpenInputDesktop failed (service session or disconnected desktop)';
  }
  return undefined;
}
