// Device preconditions shared by the Android-backed tests. A phone that is not
// attached is a skip, not a failed assertion: the suite must stay green on a
// host without a device, while a host with one still runs and asserts.
import { spawnSync } from 'node:child_process';

export function adbSerial(adbPath) {
  let res;
  try {
    res = spawnSync(adbPath, ['devices'], { encoding: 'utf8', timeout: 15000 });
  } catch {
    return undefined;
  }
  if (res.status !== 0 || !res.stdout) return undefined;
  for (const line of res.stdout.split(/\r?\n/).slice(1)) {
    const [serial, state] = line.trim().split(/\s+/);
    if (state === 'device') return serial;
  }
  return undefined;
}

export function deviceSkipReason(serial, env = process.env) {
  if (env.SHOTKIT_SKIP_DEVICE_TESTS === '1') return 'SHOTKIT_SKIP_DEVICE_TESTS=1';
  if (!serial) return 'no Android device attached (adb devices lists no serial in state "device")';
  return undefined;
}
