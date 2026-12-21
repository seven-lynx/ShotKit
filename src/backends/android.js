// Android capture backend. The walking-skeleton slice fills this in with
// bundled adb; until then it reports itself honestly as a tool failure.
import { CaptureError } from '../errors.js';

export async function captureAndroid() {
  throw new CaptureError('tool_failed', 'android capture backend is not bundled yet', 'android');
}
