// Segment 15 step 03: the user guide sends a reader to statements PLAN.md holds.
// The guide cited `docs/plan.md:5-11` for the non-goals, `docs/plan.md:18-20` for the
// data, `docs/plan.md "Done"` and a "docs/plan.md interfaces section" - and three of
// those lines held a segment heading, so a reader could not check the sentence. The
// citations now name the statement, and this page proves the name exists: drop it
// from the plan text and the citation stops resolving.
//
// A name resolves as the shape the contract gives it. `Data`, `Non-goals`,
// `Interfaces` and `Done` are `##` sections with a body; `User` is a `Label:` line
// with a body on the same line. Either shape counts, and a rename or a deletion fails.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(REPO, rel), 'utf8');

const PLAN = read('PLAN.md');
const GUIDE = read('docs/user-guide.md');

// A cite is `(PLAN.md "<Name>")`, one per parenthesis. Section names are hyphenated
// words; the label form uses the same parentheses.
const CITE = /\(PLAN\.md\s+"([A-Za-z-]+)"[);,]/gi;
const citedNames = (guide) => [...guide.matchAll(CITE)].map((match) => match[1]);

// A `## <Name>` resolves when the plan carries the heading and the section has a body.
function sectionResolves(plan, name) {
  const lines = plan.replace(/\r\n|\r/g, '\n').split('\n');
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${name}\\s*$`, 'i').test(line));
  if (start === -1) return false;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/.test(lines[index])) break;
    if (lines[index].trim() !== '') return true;
  }
  return false;
}

// A `<Label>:` line resolves when the plan carries it with a body on the same line.
function labelResolves(plan, label) {
  return plan.split(/\r?\n/).some((line) => new RegExp(`^${label}:\\s*\\S`, 'i').test(line));
}

const resolves = (plan, name) => sectionResolves(plan, name) || labelResolves(plan, name);

test('the guide still cites plan statements', () => {
  const names = citedNames(GUIDE);
  assert.ok(names.length >= 5, `the guide cites PLAN.md (found ${names.length})`);
  assert.ok(names.includes('User'), 'the guide cites the User statement');
});

test('every name the guide cites resolves in PLAN.md', () => {
  const names = [...new Set(citedNames(GUIDE))];
  assert.deepEqual(names.sort(), ['Data', 'Done', 'Interfaces', 'Non-goals', 'User']);
  for (const name of names) {
    assert.ok(resolves(PLAN, name), `PLAN.md states "${name}" where the guide cites it`);
  }
});

test('the citations name the statements the review found missing', () => {
  // Pin the line-to-statement mapping the review named, so a rename in the plan shows
  // up as a guide failure rather than a silent drift.
  const lines = GUIDE.split(/\r?\n/);
  const expects = [
    [31, 'User'],
    [40, 'Non-goals'],
    [154, 'Data'],
    [421, 'Done'],
    [424, 'Data'],
    [445, 'Interfaces'],
  ];
  for (const [line, name] of expects) {
    assert.ok(
      new RegExp(`PLAN\\.md\\s+"${name}"`, 'i').test(lines[line - 1]),
      `docs/user-guide.md:${line} cites PLAN.md "${name}"`,
    );
  }
});

test('a dropped section makes a guide citation fail', () => {
  for (const name of new Set(citedNames(GUIDE))) {
    if (!sectionResolves(PLAN, name)) continue;
    const dropped = PLAN.replace(new RegExp(`^##\\s+${name}\\s*$`, 'im'), '');
    assert.notEqual(dropped, PLAN, `"${name}" is a heading the plan carries`);
    assert.equal(
      resolves(dropped, name),
      false,
      `with "## ${name}" deleted the guide's citation must not resolve`,
    );
  }
});

test('a dropped label makes a guide citation fail', () => {
  for (const name of new Set(citedNames(GUIDE))) {
    if (!labelResolves(PLAN, name)) continue;
    const dropped = PLAN.replace(new RegExp(`^${name}:.*$`, 'im'), '');
    assert.notEqual(dropped, PLAN, `"${name}:" is a line the plan carries`);
    assert.equal(
      resolves(dropped, name),
      false,
      `with "${name}:" deleted the guide's citation must not resolve`,
    );
  }
});

test('the guide no longer cites a line range into a plan a clone does not carry', () => {
  assert.doesNotMatch(GUIDE, /docs\/plan\.md:\d+/, 'no line-range cite into docs/plan.md');
  assert.doesNotMatch(GUIDE, /docs\/plan\.md\s+"/, 'no statement named from docs/plan.md');
});
