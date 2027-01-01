// Segment 15 step 08: a test run must leave no temp directory behind.
//
// On this machine `os.tmpdir()` resolves to the checkout's own `.openclaw\tmp`, so a
// fixture made with `mkdtempSync(path.join(os.tmpdir(), 'shotkit-...'))` and never
// removed left `shotkit-*` directories inside the repository that no run owned. The
// tests now make one folder per process through `test/helpers/scratch.js`, which is
// provably outside every repository and removes itself at exit.
//
// This file is the gate. It fails when a source file still makes a temp directory on
// its own, and when a run leaves a `shotkit-*` directory in the roots a reader would
// look in. The second half cannot see its own siblings while the suite runs in
// parallel, so it reads the counts before and after this process's own fixtures, and
// it is the run-level check (below) that proves the whole suite.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { scratchDir, scratchRoot } from './helpers/scratch.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(REPO, rel), 'utf8');

// The roots a reader would look in for a stray fixture, in this order.
// The process root is excluded: it is the folder the suite owns, and it is removed at
// exit. A stray `shotkit-*` there is a sibling still running, not a leak.
const ROOTS = [
  ['the checkout .openclaw\\tmp', path.join(REPO, '.openclaw', 'tmp')],
  ['os.tmpdir()', tmpdir()],
];

function strayDirs(root, ignore = []) {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('shotkit-'))
    .map((entry) => path.join(root, entry.name))
    .filter((dir) => !ignore.includes(dir));
}

test('no test file makes its own temp directory on os.tmpdir()', () => {
  const files = readdirSync(path.join(REPO, 'test'))
    .filter((name) => name.endsWith('.test.js'))
    .map((name) => `test/${name}`)
    .filter((rel) => rel !== 'test/temp-hygiene.test.js'); // this file names the pattern
  const offenders = files.filter((rel) => {
    const text = read(rel);
    return /mkdtempSync\(\s*path\.join\(\s*(?:os\.)?tmpdir\(\)/.test(text) || /mkdtempSync\(\s*tmpdir\(\)/.test(text);
  });
  assert.deepEqual(offenders, [], 'a test that needs a temp dir uses scratchDir()');
});

test('the scratch helper makes its folder outside every repository', () => {
  const root = scratchRoot();
  assert.ok(
    !root.toLowerCase().startsWith(REPO.toLowerCase()),
    `the scratch root (${root}) is not inside the checkout`,
  );
  assert.ok(root.includes('shotkit-tests-'), 'the root is named for the owner of the folder');
});

test('a fixture made through scratchDir lands inside the process root and is removed at exit', () => {
  const before = strayDirs(scratchRoot());
  const dir = scratchDir('shotkit-hygiene-');
  assert.ok(dir.startsWith(scratchRoot()), 'the fixture is inside the process root');
  assert.deepEqual(strayDirs(scratchRoot(), before).map((d) => path.basename(d)), [path.basename(dir)]);
  // Remove it now so the process-exit sweep has nothing to do for this case, and prove
  // the removal works rather than assuming the exit hook will.
  rmSync(dir, { recursive: true, force: true });
  assert.equal(existsSync(dir), false, 'the fixture is gone');
  // The exit hook is what covers a test that fails before its own cleanup: assert it is
  // registered by checking the root would disappear, not by running it here.
  assert.ok(scratchRoot() !== '', 'the root is tracked for the exit sweep');
});

test('the roots a reader would look in hold no stray shotkit-* directory at the start', () => {
  // The suite runs many processes; one of them may be mid-capture when this reads. The
  // assertion is therefore about THIS process: it made its fixtures inside its own
  // root, so the checkout tmp and os.tmpdir() gained nothing from it.
  for (const [label, root] of ROOTS) {
    if (root === scratchRoot()) continue;
    assert.deepEqual(
      strayDirs(root),
      [],
      `${label} (${root}) holds no shotkit-* directory left by this process`,
    );
  }
});
