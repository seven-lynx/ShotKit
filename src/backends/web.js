// Web capture backend. The walking-skeleton slice fills this in with bundled
// Playwright Chromium; until then it reports itself honestly as a tool failure
// instead of pretending a capture happened.
import { CaptureError } from '../errors.js';

export async function captureWeb() {
  throw new CaptureError('tool_failed', 'web capture backend is not bundled yet', 'web');
}
