// The skip decisions for the device-backed and live-desktop cases. Each one
// must skip on the matching missing resource and must never skip when the
// resource is present, or a real regression would go unreported.
import assert from 'node:assert/strict';
import test from 'node:test';

import { desktopSkipReason } from './helpers/desktop.js';
import { deviceSkipReason } from './helpers/device.js';

test('device precondition skips without a phone and runs with one', () => {
  const none = deviceSkipReason(undefined, {});
  assert.match(none, /no Android device attached/);
  assert.equal(deviceSkipReason('R5CT1234ABC', {}), undefined, 'a serial means the test must assert');
  assert.equal(deviceSkipReason(undefined, { SHOTKIT_SKIP_DEVICE_TESTS: '1' }), 'SHOTKIT_SKIP_DEVICE_TESTS=1');
  assert.equal(
    deviceSkipReason('R5CT1234ABC', { SHOTKIT_SKIP_DEVICE_TESTS: '1' }),
    'SHOTKIT_SKIP_DEVICE_TESTS=1',
    'the CI switch wins even on a host with a device',
  );
});

test('desktop precondition skips only a session that cannot capture', () => {
  const live = { cx: 600, cy: 1292, count: 1, shell: true, winsta: 'WinSta0', input: 2376 };
  assert.equal(desktopSkipReason(live), undefined, 'a live desktop runs the assertions');
  assert.match(desktopSkipReason(live, 'linux'), /needs a Windows host/);
  assert.match(desktopSkipReason(undefined), /probe failed/);

  const service = { ...live, shell: false };
  assert.match(desktopSkipReason(service), /no shell window/);

  const foreignStation = { ...live, winsta: 'Service-0x0-3e7$' };
  assert.match(desktopSkipReason(foreignStation), /window station is Service-0x0-3e7\$/);

  const disconnected = { ...live, input: 0 };
  assert.match(desktopSkipReason(disconnected), /OpenInputDesktop failed/);
});
