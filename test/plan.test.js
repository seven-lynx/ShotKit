// The plan is the contract every other doc points at, so a red plan must fail the
// suite. This file used to skip when the plan was absent and otherwise assert only
// that the doc had a title, which is why `docs/plan.md` could be red on
// plan-check.mjs while `npm test` stayed green. It now runs the same contract
// check on the plan this tree carries: `PLAN.md` at the root when present, else
// the local `docs/plan.md`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const local = path.join(REPO, 'docs', 'plan.md');

// The one page the brief lives on. When neither file is here there is nothing to
// check, and that is a skip: a clone carries PLAN.md, so the skip is for a tree cut
// before the file existed.
const carried = [path.join(REPO, 'PLAN.md'), local].find((file) => existsSync(file));

// The contract from docs/app-planning-workflow.md "PLAN.md contract", in its order,
// plus the two shapes it promises: a `Label:` line for the prose sections, and a
// body for every list section.
const SECTIONS = [
  { heading: 'Non-goals', bullets: true },
  { heading: 'Data' },
  { heading: 'Interfaces' },
  { heading: 'Risks', rows: true },
  { heading: 'Done' },
  { heading: 'Verification', rows: true },
  { heading: 'First slice' },
];
const LABELS = ['User', 'Problem', 'Appetite'];

function section(text, name) {
  const lines = text.replace(/\r\n|\r/g, '\n').split('\n');
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${name}\\s*$`, 'i').test(line));
  if (start === -1) return null;
  const body = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/.test(lines[index])) break;
    body.push(lines[index]);
  }
  return body;
}

// Returns one message per finding, so a red plan names every missing piece at once
// rather than stopping at the first.
function contractFindings(text) {
  const findings = [];
  if (/[^\x00-\x7F]/.test(text)) findings.push('the plan is ASCII only');
  for (const label of LABELS) {
    if (!text.split(/\r?\n/).some((line) => new RegExp(`^${label}:\\s*\\S`, 'i').test(line))) {
      findings.push(`missing the ${label}: line`);
    }
  }
  for (const { heading, bullets, rows } of SECTIONS) {
    const body = section(text, heading);
    if (body === null) {
      findings.push(`missing the ## ${heading} section`);
      continue;
    }
    const content = body.filter((line) => line.trim() !== '');
    if (content.length === 0) findings.push(`## ${heading} is empty`);
    if (bullets && !body.some((line) => /^[-*]\s+\S/.test(line))) {
      findings.push(`## ${heading} needs a bullet`);
    }
    if (rows && !body.some((line) => line.split('|').length >= 6)) {
      findings.push(`## ${heading} needs a table row`);
    }
  }
  const interfaces = section(text, 'Interfaces') ?? [];
  const ids = [];
  for (const block of interfaces.join('\n').split(/\n(?=- req-\d+:)/i)) {
    const id = /^\s*-\s*(req-\d+):/i.exec(block);
    if (id !== null && /\bMUST\b/.test(block)) ids.push(id[1].toLowerCase());
  }
  const verification = section(text, 'Verification') ?? [];
  const rows = new Set(
    verification
      .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
      .filter((cells) => cells.length > 0 && /^req-\d+$/i.test(cells[0]))
      .map((cells) => cells[0].toLowerCase()),
  );
  for (const id of new Set(ids)) {
    if (!rows.has(id)) findings.push(`${id} has a MUST but no Verification row`);
  }
  return findings;
}

test('the tree carries a plan', (t) => {
  if (!carried) {
    t.skip('no PLAN.md at the root and no docs/plan.md: a tree cut before the brief existed');
    return;
  }
  assert.match(readFileSync(carried, 'utf8'), /^# \S/m, 'the plan opens with a title');
});

test('the plan this tree carries meets the contract', (t) => {
  if (!carried) {
    t.skip('no plan to check');
    return;
  }
  const findings = contractFindings(readFileSync(carried, 'utf8'));
  assert.deepEqual(findings, [], `contract findings in ${path.relative(REPO, carried)}`);
});

// The check must go red when a section goes missing. Deleting one heading from the
// text in memory, rather than from the file, keeps the proof inside the test.
test('the contract check fails when a section is deleted', (t) => {
  if (!carried) {
    t.skip('no plan to check');
    return;
  }
  const text = readFileSync(carried, 'utf8');
  assert.deepEqual(contractFindings(text), [], 'the plan starts green');
  for (const heading of ['Non-goals', 'Data', 'Interfaces', 'Risks', 'Done', 'Verification', 'First slice']) {
    const dropped = text.replace(new RegExp(`^##\\s+${heading}\\s*$`, 'im'), '');
    assert.notDeepEqual(
      contractFindings(dropped),
      [],
      `dropping "## ${heading}" must be a finding`,
    );
  }
  const noUser = text.replace(/^User:.*$/mi, '');
  assert.notDeepEqual(contractFindings(noUser), [], 'dropping the User: line must be a finding');
});

// Segment 15 step 04: the local execution index named the MCP version item as open
// after Segment 08 closed it, and the item's text was the only place the literal
// `0.0.0` survived on the page. `findstr /C:"0.0.0" docs\plan.md` answering "no
// match" is the shape the step wanted; this is the same check as a command that
// exits 0, so the step can be recorded green.
test('docs/plan.md carries no stale open item and no 0.0.0 literal', (t) => {
  if (!existsSync(local)) {
    t.skip('docs/plan.md is local-only');
    return;
  }
  const text = readFileSync(local, 'utf8');
  assert.ok(!text.includes('0.0.0'), 'docs/plan.md carries no 0.0.0 literal');
  assert.ok(!/<!--\s*open-items\s*-->/.test(text), 'docs/plan.md has no open-items block to carve');
});
