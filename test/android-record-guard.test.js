// Release-readiness step 09: a record artifact needs a readable duration, and
// a duration far from the request becomes a warning, not a silent manifest.
import assert from 'node:assert/strict';
import test from 'node:test';

import { recordDurationError, recordDurationWarning } from '../src/backends/android.js';

test('a record artifact with no readable duration is an error', () => {
  assert.match(recordDurationError({ path: 'clip.mp4' }), /no readable duration/);
  assert.match(recordDurationError({ durationMs: 0 }), /no readable duration/);
  assert.match(recordDurationError({ durationMs: Number.NaN }), /no readable duration/);
  assert.equal(recordDurationError({ durationMs: 2355 }), '');
});

test('a readable duration within 2s has no warning and a far one warns', () => {
  assert.equal(recordDurationWarning({ durationMs: 2355 }, 3000), '');
  assert.equal(recordDurationWarning({ durationMs: 2000 }, 3000), '');
  const warning = recordDurationWarning({ durationMs: 500 }, 3000);
  assert.match(warning, /recorded 500ms against a requested 3000ms/);
  assert.equal(recordDurationWarning({ path: 'clip.mp4' }, 3000), '');
});

// req-4 accepts a short clip when this exact warning is in the manifest, so the
// pairing is pinned here rather than on a phone that may or may not be quiet.
test('a 213ms clip against a 3s request warns with the text req-4 accepts', () => {
  const artifact = { durationMs: 213 };
  assert.equal(recordDurationError(artifact), '', 'a readable positive duration is not an error');
  assert.equal(
    recordDurationWarning(artifact, 3000),
    'device recorded 213ms against a requested 3000ms; the screen barely changed during the job',
  );
  assert.match(recordDurationWarning(artifact, 3000), /screen barely changed/);
});
