// `claude plugin test` has no Node modules, so this script is tested with `node --test`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const SCRIPT = join(import.meta.dirname, 'take-note.mjs');

// Runs the script once against a storage file in a temporary home, and returns what it printed and the file afterwards.
function run(store, { session = 's1', folder = '.claude', staleLock = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ysk-'));
  try {
    const dir = join(home, folder, 'plugins', 'store');
    const file = join(dir, 'cc-plugin-you-should-know_builtin-test.json');
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify(store));
    if (staleLock) {
      mkdirSync(`${file}.lock`);
      utimesSync(`${file}.lock`, 0, 0);
    }
    const { stdout, stderr } = spawnSync(process.execPath, [SCRIPT, session], {
      encoding: 'utf8',
      env: { HOME: home, ...(folder === '.claude' ? {} : { CLAUDE_CONFIG_DIR: join(home, folder) }) },
    });
    assert.equal(stderr, '');
    assert.equal(existsSync(`${file}.lock`), false);
    return { card: stdout === '' ? undefined : JSON.parse(stdout), store: JSON.parse(readFileSync(file, 'utf8')) };
  } finally {
    rmSync(home, { recursive: true });
  }
}

const offer = { id: 's1', tag: 'Heads up', view: { kind: 'offer', line: 'One line', explanation: '**Title**\n\nDetails' } };

test('prints the card, closes it and clears the count of unanswered cards', () => {
  const { card, store } = run({ sessions: [offer], unusedInARow: 6 });
  assert.deepEqual(card, { tag: 'Heads up', title: 'Title', note: 'Heads up: One line\n\n**Title**\n\nDetails' });
  assert.equal(store.sessions[0].view.kind, 'explaining');
  assert.equal(store.unusedInARow, 0);
});

test('without an explanation, uses the one-line summary as the title', () => {
  assert.deepEqual(run({ sessions: [{ id: 's1', view: { kind: 'offer', line: 'One line' } }] }).card, {
    tag: 'You should know',
    title: 'One line',
    note: 'You should know: One line',
  });
});

test('clears a count that went up after the card was closed', () => {
  const { card, store } = run({ sessions: [{ id: 's1' }], unusedInARow: 1 });
  assert.equal(card, undefined);
  assert.equal(store.unusedInARow, 0);
});

test('leaves the card of another session alone', () => {
  const before = { sessions: [offer] };
  assert.deepEqual(run(before, { session: 's2' }), { card: undefined, store: before });
});

test('gets past a lock that a killed process left behind', () => {
  assert.notEqual(run({ sessions: [offer] }, { staleLock: true }).card, undefined);
});

test('finds the storage under CLAUDE_CONFIG_DIR', () => {
  assert.notEqual(run({ sessions: [offer] }, { folder: 'config' }).card, undefined);
});
