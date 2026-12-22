import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const planUrl = new URL('../docs/plan.md', import.meta.url);

test('the local plan doc is well-formed when present', (t) => {
  if (!existsSync(planUrl)) {
    t.skip('docs/plan.md is local-only and is not published in a fresh checkout');
    return;
  }
  const text = readFileSync(planUrl, 'utf8');
  assert.match(text, /^# \S/m, "the plan doc opens with a title");
  // rundown's plan doc names segments with "## Segment NN: ..." and may also
  // use "###" sub-headings; either form proves the doc carries structure.
  assert.ok(text.split(/\r?\n/).some((line) => /^#{2,3} /.test(line)), "the plan doc names phases");
});
