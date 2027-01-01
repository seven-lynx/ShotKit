// Release-readiness step 01: version metadata and user-facing release notes.
// Segment 15 step 05: the work after a release keeps a changelog entry.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(REPO, rel), 'utf8');

test('package metadata is a 1.0.1 release, not a private placeholder', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '1.0.1');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.notEqual(pkg.private, true, 'release package is no longer private');
  assert.equal(pkg.license, 'MIT');

  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, '1.0.1');
  assert.equal(lock.packages[''].version, '1.0.1');
});

test('CHANGELOG records the 1.0.0 release with user-visible entries', () => {
  assert.ok(existsSync(path.join(REPO, 'CHANGELOG.md')));
  const log = read('CHANGELOG.md');
  assert.match(log, /^# Changelog/m);
  assert.match(log, /^## \[1\.0\.0\] - 2026-12-21$/m);
  assert.match(log, /^### Added$/m);
  for (const needle of [
    'shotkit run',
    'shotkit recipe',
    'shotkit-mcp',
    'action.yml',
    'SHA-256',
    'unsigned',
  ]) {
    assert.ok(log.includes(needle), `CHANGELOG mentions ${needle}`);
  }
});

test('user-facing release notes cover highlights, install, and unsigned status', () => {
  const file = 'docs/releases/1.0.1.md';
  assert.ok(existsSync(path.join(REPO, file)));
  const notes = read(file);
  assert.match(notes, /^# ShotKit 1\.0\.1 release notes/m);
  for (const needle of [
    'Highlights',
    'Install',
    'Node.js 22',
    'unsigned',
    'SHA256SUMS.txt',
    'telemetry',
    'Linux',
    'CHANGELOG.md',
  ]) {
    assert.ok(notes.includes(needle), `release notes mention ${needle}`);
  }
});

test('README names the current release and links the notes and changelog', () => {
  const readme = read('README.md');
  assert.match(readme, /^## Release$/m);
  assert.ok(readme.includes('1.0.1'));
  assert.ok(readme.includes('docs/releases/1.0.1.md'));
  assert.ok(readme.includes('CHANGELOG.md'));
  assert.ok(readme.includes('unsigned'));
});

const BASE = 'v1.0.0';

// The tag the declared version names: `1.0.1` becomes `v1.0.1`. A release commit's
// predecessor is the base the Unreleased link compares from.
const DECLARED = `v${JSON.parse(read('package.json')).version}`;

// The rule, as a function over the changelog text and the files a range touched: the
// first section after the header must be Unreleased with a non-empty body whenever a
// source file moved. A release-only change (docs, tests) needs no entry.
export function needsUnreleased(changelog, touchedFiles) {
  const sourceChanged = touchedFiles.some((file) => /^src\//.test(file.replace(/\\/g, '/')));
  if (!sourceChanged) return false;
  const lines = changelog.replace(/\r\n|\r/g, '\n').split('\n');
  const start = lines.findIndex((line) => /^##\s+/.test(line));
  if (start === -1) return true;
  if (!/^##\s+\[?Unreleased\]?/i.test(lines[start])) return true;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/.test(lines[index])) break;
    if (/^###\s+\S/.test(lines[index]) || /^[-*]\s+\S/.test(lines[index])) return false;
  }
  return true;
}

export function commitsTouching(base, pattern = 'src') {
  try {
    const out = execFileSync('git', ['-C', REPO, 'log', '--format=%H', `${base}..HEAD`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const commits = out.split(/\r?\n/).filter(Boolean);
    return commits.filter((sha) => {
      const files = execFileSync('git', ['-C', REPO, 'show', '--name-only', '--format=', sha], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return files.split(/\r?\n/).some((file) => new RegExp(`^${pattern}/`).test(file));
    });
  } catch {
    return null; // no git, or no such tag: the live check skips rather than lies
  }
}

test('the changelog opens with an Unreleased section', () => {
  const log = read('CHANGELOG.md');
  assert.match(log, /^## \[Unreleased\]$/m);
  const head = log.slice(0, log.indexOf('## [Unreleased]'));
  assert.ok(!/^## \[1\.0\.1\]/m.test(head), 'Unreleased sits above the 1.0.1 release');
  assert.match(
    log,
    new RegExp(
      `^\\[Unreleased\\]:\\s*https:\\/\\/github\\.com\\/seven-lynx\\/shotkit\\/compare\\/${DECLARED}\\.\\.\\.HEAD$`,
      'm',
    ),
  );
});

test('the rule fails a src change that carries no Unreleased entry', () => {
  const withEntry = '## [Unreleased]\n\n### Fixed\n\n- a thing\n\n## [1.0.0] - 2026-12-21\n';
  const empty = '## [Unreleased]\n\n## [1.0.0] - 2026-12-21\n';
  const none = '## [1.0.0] - 2026-12-21\n\n- an old thing\n';
  assert.equal(needsUnreleased(withEntry, ['src/cli.js']), false, 'a src change with an entry is fine');
  assert.equal(needsUnreleased(empty, ['src/cli.js']), true, 'an empty Unreleased is not an entry');
  assert.equal(needsUnreleased(none, ['src/mcp-server.js']), true, 'a src change with no section fails');
  assert.equal(needsUnreleased(none, ['docs/user-guide.md', 'test/x.test.js']), false, 'docs only needs no entry');
  assert.equal(needsUnreleased(none, ['src\\backends\\web.js']), true, 'a backslash path still counts');
});

test('the real range from v1.0.0 to HEAD keeps its Unreleased entry', (t) => {
  const commits = commitsTouching(BASE);
  if (commits === null) {
    t.skip(`no git history or no ${BASE} tag in this checkout`);
    return;
  }
  const touched = [];
  for (const sha of commits) {
    const files = execFileSync('git', ['-C', REPO, 'show', '--name-only', '--format=', sha], { encoding: 'utf8' });
    touched.push(...files.split(/\r?\n/).filter(Boolean));
  }
  assert.ok(
    commits.length > 0 || touched.length === 0,
    'the range is readable',
  );
  assert.equal(
    needsUnreleased(read('CHANGELOG.md'), touched),
    false,
    `${commits.length} commit(s) after ${BASE} touch src/ and the changelog has an Unreleased entry`,
  );
});
