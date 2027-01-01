// The one temp directory a test process makes, outside any git checkout, removed when
// the process exits.
//
// On this machine `os.tmpdir()` resolves to the checkout's own `.openclaw\tmp`, so a
// fixture made with `mkdtempSync(path.join(os.tmpdir(), 'shotkit-...'))` and never
// removed leaves the repository littered with `shotkit-*` directories that no run
// owns. A capture also never sees them because they sit inside the tree.
//
// The base is the first candidate whose `git rev-parse --show-toplevel` fails, so it is
// provably outside every repository. Under it this module makes ONE `shotkit-tests-*`
// folder per process, and every fixture goes inside that folder. The process removes
// the folder at exit, so a run that finishes - green or red - leaves nothing behind.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// A base is outside a repo when git cannot name a work tree from it.
function outsideRepoBase() {
  // No new environment variable: the guide lists every one a file reads, and a helper
  // that read its own would add a name the user never sets. The first outside-repo
  // candidate wins, and os.tmpdir() is only reached on a host whose tmp is clean.
  const candidates = [
    'C:\\Users\\Seito\\.openclaw\\scratch',
    tmpdir(),
    'C:\\Windows\\Temp',
    path.parse(process.cwd()).root,
  ];
  for (const base of candidates) {
    try {
      mkdirSync(base, { recursive: true });
    } catch {
      continue;
    }
    try {
      execFileSync('git', ['-C', base, 'rev-parse', '--show-toplevel'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      continue; // inside a repo: the next candidate
    } catch {
      return base;
    }
  }
  // Nothing answered, so fall back to the platform dir and accept it.
  return tmpdir();
}

let root = '';
export function scratchRoot() {
  if (!root) {
    root = mkdtempSync(path.join(outsideRepoBase(), 'shotkit-tests-'));
    process.on('exit', () => {
      try {
        rmSync(root, { recursive: true, force: true });
      } catch {
        /* already gone */
      }
    });
  }
  return root;
}

// A fresh directory inside the process root, named with the caller's prefix.
export function scratchDir(prefix) {
  return mkdtempSync(path.join(scratchRoot(), prefix));
}
