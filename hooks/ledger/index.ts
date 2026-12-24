import type { EngineInterface, On, PluginOptions, SessionMessage } from 'claude-code';

import { isOn } from '../features';
import { idOf, isSummary, itemsIn, SECTION, withoutLedger, type Item } from './items';
import { hiddenItems, isLedger, ledgerFileText, ledgerMessage, readLedgerFile } from './message';
import { hasRoom, turnTracker } from './postpone';
import { noteOf, PAST, recallOf, takeMatches, type Recall } from './recall';
import { CROWDED, sortIntoTopics, topicsIn, type Topics } from './topics';

const FOLDER = '.claude/gyu-kit';
// How many items stay in the conversation word for word. Without a limit, the ledger of a long session outgrows the summary itself.
const LATEST = 20;

const INSTRUCTIONS = `(From the gyu-kit plugin) End the summary with a section titled "${SECTION}". It holds only what sections 1 to 9 do not ask for and repeated compaction therefore loses first, one item per line:
- [dead end] <approach>: <why it was rejected>. Approaches that were tried or considered and then dropped, including designs that were turned down without any error.
- [reference] <what the conclusion is about>: <the conclusion this conversation drew from the source> (source: <where it is>). Sources are documents, ticket keys, URLs, chat threads and logs that were analysed. Before the colon, name the subject of the conclusion, not the place of the source (for example "how a skill with disable-model-invocation is called"). Leave out files that this conversation created or edited, since section 3 lists them, and passing states such as "not read yet".
Start every line with "- [dead end] " or "- [reference] " and finish it on that line. Keep those two labels and the section title in English, and write the rest in the language of the conversation. Put commands, options, file paths, setting keys and identifiers in backticks: older items leave the conversation, and the plugin uses these words to bring an item back when that command or file comes up again. The plugin already has the items from the earlier summary at the top of the conversation and from blocks that start with "${PAST}", so list only what is new after them. With nothing to list, write only the title.`;

/** Everything recorded before this compaction: the ledger, then what the last summary added. */
async function pastOf($: EngineInterface, messages: readonly SessionMessage[]) {
  // A file that cannot be read leaves the items the ledger message still quotes.
  const ledgers = await Promise.all(messages.filter(isLedger).map(async (message) => (await readLedgerFile($, message)) ?? message.text));
  const topics: Topics = new Map(ledgers.flatMap((text) => [...topicsIn(text)]));
  const items = new Map<string, Item>();
  for (const { topic, ...item } of [...ledgers, ...messages.filter(isSummary).map(({ text }) => text)].flatMap(itemsIn)) {
    // A summarizer may copy or invent a topic. Without its sentence the item counts as unsorted, so that it is sorted later.
    const isKnown = topic !== undefined && topics.has(topic);
    // An item keeps the place where it first appeared.
    if (!items.has(idOf(item)) || isKnown) items.set(idOf(item), isKnown ? { ...item, topic } : item);
  }

  return { items: [...items.values()], topics };
}

/** Prepares the older items that the conversation's ledger message leaves out. */
async function recallFrom($: EngineInterface) {
  const messages = await $.session.messages().catch(() => []);
  const last = messages.findLast(isLedger);
  if (last === undefined) return recallOf([]);

  return recallOf(await hiddenItems($, last), await $.session.root().catch(() => ''));
}

/** Gives a topic to the items that are about to leave the conversation and have none. With too many topics, all are sorted afresh. */
async function sortLeaving($: EngineInterface, items: readonly Item[], topics: Topics) {
  const leaving = items.slice(0, Math.max(0, items.length - LATEST));
  const isCrowded = new Set(leaving.flatMap(({ topic }) => topic ?? [])).size > CROWDED;
  const existing: Topics = isCrowded ? new Map() : topics;
  const { byItem, added } = await sortIntoTopics($, isCrowded ? leaving : leaving.filter(({ topic }) => topic === undefined), existing);

  // Topics already in use keep their sentence, unless they were just sorted afresh.
  return { byItem, topics: new Map(isCrowded ? [...topics, ...added] : [...added, ...topics]) };
}

/**
 * Writes the ledger file and a copy of what the conversation now starts with, and returns the file's path if it could be written.
 * Every compaction writes new files, so a conversation that is rewound still points to the ledger of its own time.
 */
async function save($: EngineInterface, root: string, ledger: string | undefined, start: (path: string | undefined) => string) {
  const session = await $.session.id().catch(() => '');
  // The session id keeps two sessions in one folder from overwriting each other within the same millisecond.
  const stamp = [new Date().toISOString().replace(/[:.]/g, '-'), session.slice(0, 8)].filter(Boolean).join('-');
  const write = (path: string, text: string) =>
    $.fs.write(path, text).then(
      () => true,
      () => false,
    );
  // The files quote the conversation, so keep them out of the project's git history.
  await $.fs.write(`${root}/${FOLDER}/.gitignore`, '*\n', { ifVersion: 0 }).catch(() => undefined);
  const path = `${root}/${FOLDER}/ledger-${stamp}.md`;
  const saved = ledger !== undefined && (await write(path, ledger)) ? path : undefined;
  const copy = start(saved);
  if (copy !== '') await write(`${root}/${FOLDER}/compact-${stamp}.md`, copy);

  return saved;
}

/**
 * Keeps dead ends and references through any number of compactions.
 *
 * The summarizer adds the new ones to its summary; the plugin carries the earlier ones over word for word, without passing them
 * through the summarizer, which would wear them down or reword them. The latest stay in the conversation, older ones move to a
 * file and come back when a message or a tool's input mentions the same command or file.
 */
export const ledger = (on: On, options: PluginOptions) => {
  const turn = turnTracker();
  // Read from the conversation's ledger message on first use, and again whenever the conversation is replaced.
  let recall: Promise<Recall> | undefined;

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) turn.onStart();

    return next(e);
  });

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) turn.onEnd();

    return next(e);
  });

  // Resuming, clearing or rewinding replaces the conversation.
  on('session.load', async ($, e, next) => {
    const loaded = await next(e);
    recall = undefined;

    return loaded;
  });

  // Shows older items next to the result of a tool that touches the same command or file. It does not stop the tool:
  // a shared word says that the same thing is being handled, not that the dead end is being repeated.
  on('tool.call', async ($, e, next) => {
    if (e.agentId === undefined) turn.onTool();
    // What is added to a call made by another plugin would not reach the model.
    if (next.origin.plugin !== 'engine' || !(await isOn($, 'ledger', options))) return next(e);
    const input = JSON.stringify(e);
    // The agent is reading the ledger itself.
    if (input.includes(`${FOLDER}/`)) return next(e);
    recall ??= recallFrom($);
    const { matches, undo } = takeMatches(await recall, e.agentId ?? '', input);
    const done = await next(e);
    if (matches.length === 0) return done;
    if (done.deny !== undefined) {
      undo();

      return done;
    }

    return { ...done, context: [...(done.context ?? []), noteOf('tool input', matches)] };
  });

  // The same for what the user types. Asked outright to do something, the agent tends to do it without looking for a dead end.
  on('prompt.submit', async ($, e, next) => {
    if (e.command !== undefined || e.isMeta || !(await isOn($, 'ledger', options))) return next(e);
    recall ??= recallFrom($);
    const { matches, undo } = takeMatches(await recall, '', e.text, true);
    if (matches.length === 0) return next(e);
    const sent = await next({ ...e, context: [...(e.context ?? []), noteOf('message', matches)] });
    if (sent.drop !== undefined) undo();

    return sent;
  });

  on('session.compact', async ($, e, next) => {
    if (e.agentId !== undefined || !(await isOn($, 'ledger', options))) return next(e);
    // The engine does not use a summary prepared in advance once a plugin changes the instructions, so preparing one only costs money.
    if (e.trigger === 'precompute') return { skip: 'gyu-kit: the summary is written when the conversation is compacted' };
    if (e.trigger === 'auto' && turn.canWait() && (await hasRoom($))) {
      turn.onWait();

      return { skip: 'gyu-kit: automatic compaction waits for the end of this turn' };
    }

    const past = await pastOf($, e.messages);
    const sorting = sortLeaving($, past.items, past.topics);
    const done = await next({
      ...e,
      messages: e.messages
        .filter((message) => !isLedger(message))
        .map((message): SessionMessage =>
          isSummary(message) ? { role: 'user', text: withoutLedger(message.text), toolUses: [] } : message,
        ),
      instructions: [e.instructions, INSTRUCTIONS].filter(Boolean).join('\n\n'),
    });
    if (done.skip !== undefined) return done;
    const { byItem, topics } = await sorting;

    const messages = done.messages.filter((message) => !isLedger(message));
    const at = messages.findIndex(isSummary);
    // The summarizer sometimes lists an earlier item again; the summary already shows it then.
    const repeated = new Set(itemsIn(messages[at]?.text ?? '').map(idOf));
    const items = past.items
      .filter((item) => !repeated.has(idOf(item)))
      .map((item) => ({ ...item, topic: byItem.get(idOf(item)) ?? item.topic }));
    const used = new Set(items.map(({ topic }) => topic));
    for (const name of [...topics.keys()]) if (!used.has(name)) topics.delete(name);

    const hidden = Math.max(0, items.length - LATEST);
    const withLedger = (path: string | undefined) =>
      items.length === 0
        ? messages
        : messages.toSpliced(at + 1, 0, ledgerMessage(items, topics, path === undefined ? undefined : { path, hidden }));
    const root = await $.session.root().catch(() => undefined);
    const path =
      root === undefined
        ? undefined
        : await save($, root, items.length === 0 ? undefined : ledgerFileText(items, topics), (saved) =>
            withLedger(saved)
              .filter((message) => isSummary(message) || isLedger(message))
              .map(({ text }) => text)
              .join('\n\n---\n\n'),
          );
    recall = Promise.resolve(recallOf(path === undefined ? [] : items.slice(0, hidden), root));

    return { ...done, messages: withLedger(path) };
  });
};
