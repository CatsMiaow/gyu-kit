import { idOf, lineOf, type Item } from './items';

/** Older items that left the conversation, each with the words that bring it back, and which agent has already seen which. */
export type Recall = { items: { item: Item; keys: Key[] }[]; shown: Set<string> };
/** `loose` also matches an option written without its dashes, as people do ("merge with rebase"). */
type Key = { strict: RegExp; loose?: RegExp };

// How many items to attach at once, and in how many items a word may occur before it is too common to be a key.
const AT_ONCE = 5;
const COMMON = 8;

// Only words that look like code can be keys: an option, a path or dotted name, camelCase, a commit hash, a ticket key.
const CODE_WORDS = [/^--[A-Za-z]/, /^.+[-./_]/, /[a-z][A-Z]/, /^[0-9a-f]{7,40}$/, /^[A-Z][A-Z0-9]+-\d+$/];
const wordsOf = (text: string) => [
  ...new Set(
    (text.match(/[\w@./:#~+-]+/g) ?? [])
      .map((word) => word.replace(/[.:,]+$/, ''))
      .filter((word) => word.length >= 5 && /[A-Za-z0-9]/.test(word) && CODE_WORDS.some((pattern) => pattern.test(word))),
  ),
];
// Whole words only, so that `--force` does not match `--force-with-lease`, nor `tool-1.sh` match `my-tool-1.sh`.
const wholeWord = (word: string) => new RegExp(`(?<![\\w-])${word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\w-])`);

/** Prepares the hidden items. Words that are part of the project's own path would match almost any input, so they are left out. */
export function recallOf(hidden: readonly Item[], root = ''): Recall {
  const folder = root.split('/').filter(Boolean).at(-1) ?? '';
  const words = hidden.map((item) =>
    wordsOf(item.text).filter((word) => !root.includes(word) && word !== folder && !word.endsWith(`/${folder}`)),
  );
  const count = new Map<string, number>();
  for (const word of words.flat()) count.set(word, (count.get(word) ?? 0) + 1);
  const items = hidden.map((item, i) => ({
    item,
    keys: (words[i] ?? [])
      .filter((word) => (count.get(word) ?? 0) <= COMMON)
      .map((word): Key => ({
        strict: wholeWord(word),
        ...(/^--[A-Za-z][\w-]{5,}$/.test(word) ? { loose: wholeWord(word.slice(2)) } : {}),
      })),
  }));

  return { items: items.filter(({ keys }) => keys.length > 0), shown: new Set() };
}

/**
 * Takes the items whose keys occur in the input, best match first, and marks them as shown to this agent at once, so that
 * tool calls running side by side do not repeat them. `undo` is for when the note did not reach the model after all.
 */
export function takeMatches(recall: Recall, agent: string, input: string, isLoose = false) {
  const markOf = (item: Item) => `${agent}\n${idOf(item)}`;
  const matches = recall.items
    .filter(({ item }) => !recall.shown.has(markOf(item)))
    .map(({ item, keys }) => ({
      item,
      score: keys.filter((key) => key.strict.test(input) || (isLoose && key.loose?.test(input) === true)).length,
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, AT_ONCE)
    .map(({ item }) => item);
  for (const item of matches) recall.shown.add(markOf(item));

  return {
    matches,
    undo: () => {
      for (const item of matches) recall.shown.delete(markOf(item));
    },
  };
}

export const PAST = '[gyu-kit past items]';
export const noteOf = (match: 'tool input' | 'message', items: readonly Item[]) =>
  [
    `${PAST} Older ledger items that match this ${match}; not a new request from the user. For a dead end, look at why it was rejected before using that approach again. For a reference, go by its conclusion.`,
    ...items.map(lineOf),
  ].join('\n');
