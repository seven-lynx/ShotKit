// Agent-conveniences step 02: the shipped agent skill stays in step with the
// CLI and manifest contract it tells an agent to use.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('agent skill: skills/shotkit/SKILL.md has frontmatter and covers the stable contract', () => {
  const text = readFileSync(path.join(REPO, 'skills', 'shotkit', 'SKILL.md'), 'utf8');
  assert.match(text, /^---\r?\n/, 'skill opens with frontmatter');
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  assert.ok(front, 'frontmatter closes');
  assert.match(front[1], /^name:\s*shotkit\s*$/m);
  assert.match(front[1], /^description:\s*.+$/m);
  for (const needle of [
    'shotkit run',
    'shotkit recipe',
    'manifest.json',
    '--json',
    'shotkit_run',
    'shotkit_recipe',
    'shotkit_manifest',
    'storageState',
    'target_unreachable',
    'no_device',
    'tool_failed',
  ]) {
    assert.ok(text.includes(needle), `skill mentions ${needle}`);
  }
});
