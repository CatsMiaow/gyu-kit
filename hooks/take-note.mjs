#!/usr/bin/env node
// node take-note.mjs <session id>: takes the card that the built-in You should know plugin shows in that session, closes it,
// and prints { tag, title, note } as JSON, or nothing if there is no card. `ysk.ts` runs it, because a mod cannot take the plugin's lock.
//
// shortcut: relies on that plugin's private storage: its fields (sessions[].view, unusedInARow), its lock (a <file>.lock folder)
// and how it closes a card in progress. After a Claude Code update, check these first if a warning appears or a card stays on screen.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const STORE = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'plugins', 'store');
// The plugin's own lock (proper-lockfile) treats a lock as abandoned after the same time.
const STALE_MS = 10_000;

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const unlock = (lock) => rmSync(lock, { recursive: true, force: true });
const isStale = (lock) => {
  const { mtimeMs } = statSync(lock, { throwIfNoEntry: false }) ?? {};
  return mtimeMs !== undefined && Date.now() - mtimeMs > STALE_MS;
};

// Takes the plugin's own lock, so as not to overwrite the file while the plugin is writing it.
function locked(lock, fn) {
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST' || i >= 40) throw new Error(`could not lock ${lock}: ${e.code}`);
      // A lock left behind by a process that was killed must not block for good.
      if (isStale(lock)) unlock(lock);
      else sleep(50);
    }
  }
  try {
    return fn();
  } finally {
    unlock(lock);
  }
}

function pending(store, sessionId) {
  const entry = store.sessions?.find((s) => s.id === sessionId);
  const isCard = entry?.view?.kind === 'offer' || entry?.view?.kind === 'explained';
  return { entry, isCard, hasWork: isCard || Boolean(store.typedPastInARow || store.looksToSkip || store.unusedInARow) };
}

function takeCard(sessionId, file) {
  const store = JSON.parse(readFileSync(file, 'utf8'));
  const { entry, isCard, hasWork } = pending(store, sessionId);
  if (!hasWork) return;
  const view = entry?.view;
  // The plugin counts cards that were left unanswered and shows cards less and less often. The agent reads these, so clear the count.
  // The field is unusedInARow today; older versions of Claude Code used the other two names.
  store.typedPastInARow = 0;
  store.looksToSkip = 0;
  store.unusedInARow = 0;
  // Deleting the card would leave it on screen, because the plugin would not draw again. A card marked as in progress that nobody
  // is working on is closed, with a redraw, at the plugin's next step (turn.step).
  if (isCard) entry.view = { ...view, kind: 'explaining' };
  writeFileSync(`${file}.tmp`, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  if (!isCard) return;

  const body = view.kind === 'explained' ? view.text : view.explanation;
  // Like the plugin, take the title from the first bold line or # heading of the explanation, or else the one-line summary.
  const heading = (body ?? '')
    .split('\n')
    .map((line) => /^(?:\*\*([^*]+)\*\*|#+\s*(.+))$/.exec(line.trim()))
    .find(Boolean);
  const tag = entry.tag ?? 'You should know';
  return {
    tag,
    title: (heading?.[1] ?? heading?.[2] ?? view.line).trim(),
    note: [`${tag}: ${view.line}`, body].filter(Boolean).join('\n\n'),
  };
}

const sessionId = process.argv[2];
let names = [];
try {
  names = readdirSync(STORE);
} catch {}
// Without the file the plugin is not in use.
const name = names.find((f) => /^cc-plugin-you-should-know_builtin-.*\.json$/.test(f));
if (name !== undefined) {
  const file = join(STORE, name);
  // This runs after every tool call, so take the lock only when there is something to do. A read that fails (the plugin is writing) is repeated under the lock.
  let store;
  try {
    store = JSON.parse(readFileSync(file, 'utf8'));
  } catch {}
  if (store === undefined || pending(store, sessionId).hasWork) {
    const card = locked(`${file}.lock`, () => takeCard(sessionId, file));
    if (card !== undefined) console.log(JSON.stringify(card));
  }
}
