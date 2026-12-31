// Segment 13: the user guide's environment lists name every variable the tree reads,
// and no other. Prose drifts, so the comparison runs against the source rather than
// against a copy of the answer: a name a file reads and the guide omits fails here,
// and a name the guide prints that no file reads fails here too.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(REPO, rel), 'utf8');

/** Every .js and .mjs file under the trees a reader clones, repository-relative. */
function sourceFiles() {
  const files = [];
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(path.join(REPO, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (/\.(?:js|mjs)$/.test(entry.name)) files.push(child);
    }
  };
  for (const tree of ['src', 'scripts', 'test']) walk(tree);
  return files;
}

/**
 * The variable names the tree reads for a reason of its own.
 *
 * A name is picked up from the dotted `process.env` read, from the bracketed read, and
 * from the destructured shape a helper takes as a defaulted parameter, which is how the
 * suite's switch reaches `deviceSkipReason`. The names the operating system owns -
 * `PATH`, `SystemRoot`, `USERPROFILE` - are read only to
 * hand a child process the environment it needs, and a guide that listed them would
 * be listing Windows rather than ShotKit, so they are held in one list here instead
 * of being spelled out twice.
 */
export const OS_OWNED = new Set([
  'COMSPEC',
  'HOMEDRIVE',
  'HOMEPATH',
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'SystemRoot',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'WINDIR',
  'windir',
]);

export function readsFromSource(files) {
  const names = new Set();
  for (const rel of files) {
    const text = read(rel);
    for (const match of text.matchAll(/process\.env\.([A-Za-z][A-Za-z0-9_]*)/g)) names.add(match[1]);
    for (const match of text.matchAll(/process\.env\[['"]([A-Z][A-Z0-9_]*)['"]\]/g)) names.add(match[1]);
    for (const match of text.matchAll(/const\s*\{([^}]*)\}\s*=\s*env\b/g)) {
      for (const name of match[1].split(',')) names.add(name.trim());
    }
  }
  for (const name of OS_OWNED) names.delete(name);
  return names;
}

/** The names the guide's environment section prints as inline code. */
export function namesInGuide(text) {
  const start = text.indexOf('## 6. Configuration and environment');
  assert.ok(start >= 0, 'the guide has the configuration and environment section');
  const next = text.indexOf('\n## ', start + 1);
  const section = text.slice(start, next === -1 ? undefined : next);
  const names = new Set();
  for (const match of section.matchAll(/`([A-Z][A-Z0-9_]{2,})`/g)) names.add(match[1]);
  return names;
}

/** The difference in both directions, so a caller can say which name is wrong. */
export function compareNames(reads, printed) {
  return {
    unmentioned: [...reads].filter((name) => !printed.has(name)).sort(),
    invented: [...printed].filter((name) => !reads.has(name)).sort(),
  };
}

test('every variable a file in the tree reads is named in the guide', () => {
  const reads = readsFromSource(sourceFiles());
  const printed = namesInGuide(read('docs/user-guide.md'));
  const { unmentioned } = compareNames(reads, printed);
  assert.deepEqual(unmentioned, [], `docs/user-guide.md section 6 must name ${unmentioned.join(', ')}`);
});

test('every variable the guide prints is a variable a file in the tree reads', () => {
  const reads = readsFromSource(sourceFiles());
  const printed = namesInGuide(read('docs/user-guide.md'));
  const { invented } = compareNames(reads, printed);
  assert.deepEqual(invented, [], `docs/user-guide.md section 6 prints ${invented.join(', ')} that no file reads`);
});

// The two cases above are green today, which says nothing about whether they would
// notice the guide drifting. These run the same comparison over a copy of the guide
// with one name taken out and one name invented, so the page's red is measured.
test('the comparison fails when the guide drops a name the tree reads', () => {
  const text = read('docs/user-guide.md');
  const dropped = text.replace(/`SHOTKIT_SKIP_DEVICE_TESTS`/g, 'the suite switch');
  assert.notEqual(dropped, text, 'the copy differs from the guide, so the case tests something');
  const { unmentioned } = compareNames(readsFromSource(sourceFiles()), namesInGuide(dropped));
  assert.deepEqual(unmentioned, ['SHOTKIT_SKIP_DEVICE_TESTS']);
});

test('the comparison fails when the guide prints a name no file reads', () => {
  const text = read('docs/user-guide.md');
  const heading = '## 6. Configuration and environment';
  const lineEnding = text.includes(`${heading}\r\n`) ? '\r\n' : '\n';
  const planted = text.replace(
    `${heading}${lineEnding}`,
    `${heading}${lineEnding}${lineEnding}- \`SHOTKIT_NOT_A_VARIABLE\` is a name no file reads.${lineEnding}`,
  );
  assert.notEqual(planted, text, 'the copy differs from the guide, so the case tests something');
  const { invented } = compareNames(readsFromSource(sourceFiles()), namesInGuide(planted));
  assert.deepEqual(invented, ['SHOTKIT_NOT_A_VARIABLE']);
});
