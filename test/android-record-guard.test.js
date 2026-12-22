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
