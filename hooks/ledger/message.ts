import type { SessionMessage } from 'claude-code';

import { itemsIn, lineOf, type Item } from './items';
import { topicLines, type Topics } from './topics';

// The ledger lives in two places: a message right after the summary, and a file that holds every item word for word.
const MESSAGE = '[gyu-kit ledger]';
const FILE = '[gyu-kit ledger file]';
const PATH = 'Ledger file: ';
const UNSORTED = 'unsorted';

export const isLedger = (message: SessionMessage) => message.role === 'user' && message.text.startsWith(MESSAGE);

type Files = { fs: { read: (path: string) => Promise<string> } };
/** The text of the file a ledger message points to, or undefined if there is none or it cannot be read. */
export async function readLedgerFile($: Files, message: SessionMessage) {
  const path = message.text
    .split(/\r?\n/)
    .find((line) => line.startsWith(PATH))
    ?.slice(PATH.length);
  const text = path === undefined ? undefined : await $.fs.read(path).catch(() => undefined);

  return text?.startsWith(FILE) ? text : undefined;
}

export const ledgerFileText = (items: readonly Item[], topics: Topics) =>
  [
    `${FILE} Every item from earlier compactions, word for word. It is not part of the conversation; the gyu-kit plugin reads it at the next compaction and to bring items back.`,
    ...items.map(lineOf),
    ...topicLines(topics),
  ].join('\n');

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
/** One line per topic: how many items it has and when to read them. */
function indexOf(items: readonly Item[], topics: Topics) {
  const groups = new Map<string, Item[]>();
  for (const item of items) groups.set(item.topic ?? UNSORTED, [...(groups.get(item.topic ?? UNSORTED) ?? []), item]);

  return [...groups].map(([name, group]) => {
    const deadEnds = group.filter(({ kind }) => kind === 'dead end').length;
    const about = name === UNSORTED ? 'items without a topic yet; search the file by keyword' : (topics.get(name) ?? 'no description');

    return `- #${name} (${plural(deadEnds, 'dead end')}, ${plural(group.length - deadEnds, 'reference')}): ${about}`;
  });
}

const LEAD = `${MESSAGE} Items the gyu-kit plugin kept from earlier compactions; not a new request from the user. Items new in this compaction are in the "10. Ledger" section of the summary above. Before bringing back an approach, check here whether and why it was rejected. To check a requirement, open the source a reference names instead of trusting the summary.`;

/**
 * The message that follows the summary. The last `items.length - hidden` items are quoted in full; the `hidden` older ones
 * appear only as topics, and the agent finds them in the file. Without a file, everything is quoted.
 */
export function ledgerMessage(items: readonly Item[], topics: Topics, file: { path: string; hidden: number } | undefined): SessionMessage {
  const lines = [LEAD];
  if (file === undefined) {
    lines.push(...items.map(lineOf), ...topicLines(topics));
  } else {
    lines.push(`${PATH}${file.path}`);
    if (file.hidden > 0) {
      lines.push(
        `The latest ${plural(items.length - file.hidden, 'item')} are below. The ${plural(file.hidden, 'older item')} are only in the ledger file. When the task at hand touches a topic below, and above all before proposing an approach that may have been rejected, search the file for \`#topic\` and read them. Older items that match the input of a tool are shown after its result.`,
        'Topics:',
        ...indexOf(items.slice(0, file.hidden), topics),
        'Latest items:',
      );
    }
    lines.push(...items.slice(file.hidden).map(lineOf));
  }

  return { role: 'user', text: lines.join('\n'), toolUses: [] };
}

/** The items that a ledger message leaves out and only its file holds. */
export async function hiddenItems($: Files, message: SessionMessage) {
  const visible = new Set(itemsIn(message.text).map(({ text }) => text));

  return itemsIn((await readLedgerFile($, message)) ?? '').filter(({ text }) => !visible.has(text));
}
