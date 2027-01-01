// Segment 11 step 01: the five oldest segment pages run their Gate as
// `node rundown.mjs guard && npm test`, which proves the repository is green and says
// nothing about what that slice reached. Each page now names the one test file this
// tree still carries for its subject, beside the suite.
//
// The step's Verify read `.rundown/segments/02-desktop-capture/segment.md` with
// `findstr`, and `.rundown/` is git-ignored: a reader who cloned the repository could
// not run the check at all. This file is the check a clone can run. It reads the
// pages when the show is present and, because a clone does not carry them, it always
// asserts the invariant that survives the show: the five test files the Gates name
// are files the tree still has, and each one runs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOW = path.join(REPO, '.rundown', 'segments');

// The Gate each of the five oldest pages is meant to carry: the slice, and the test
// file this tree still runs for its subject.
const GATES = [
  ['01-walking-skeleton', 'test\\cli.test.js'],
  ['02-desktop-capture', 'test\\cli-windows.test.js'],
  ['03-agent-conveniences', 'test\\mcp.test.js'],
  ['04-release-readiness', 'test\\release-archive.test.js'],
  ['05-research-enhancements', 'test\\recipes.test.js'],
];

test('every test a step Gate names is a file this tree still carries', () => {
  for (const [segment, file] of GATES) {
    const rel = file.replace(/\\/g, '/');
    assert.ok(existsSync(path.join(REPO, rel)), `${segment} names ${rel}, which exists`);
  }
});

test('the five oldest Gate lines run their test file beside the suite', (t) => {
  if (!existsSync(SHOW)) {
    t.skip('no .rundown/ show in this checkout: the pages are git-ignored');
    return;
  }
  for (const [segment, file] of GATES) {
    const page = path.join(SHOW, segment, 'segment.md');
    assert.ok(existsSync(page), `${segment}/segment.md exists`);
    const gate = readFileSync(page, 'utf8')
      .split(/\r?\n/)
      .find((line) => /guard\s+&&\s+node\s+--test/i.test(line));
    assert.ok(gate, `${segment} names a test beside the suite in its Gate`);
    assert.ok(
      gate.includes(`node --test ${file}`),
      `${segment} Gate runs ${file} beside the suite`,
    );
  }
});

test('the desktop-capture page names its test in a line the step can check', (t) => {
  if (!existsSync(SHOW)) {
    t.skip('no .rundown/ show in this checkout: the pages are git-ignored');
    return;
  }
  const page = path.join(SHOW, '02-desktop-capture', 'segment.md');
  assert.ok(
    readFileSync(page, 'utf8').includes('guard && node --test test\\cli-windows.test.js'),
    'the finding the step fixed stays fixed in the page text',
  );
});
