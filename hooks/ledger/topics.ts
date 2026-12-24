import type { EngineInterface } from 'claude-code';

import { idOf, lineOf, type Item } from './items';

/** Topic names, each with a sentence on when to read its items. */
export type Topics = Map<string, string>;

const TOPIC = /^- \[topic #([^\s\]]+)\] (.+)$/;
export const topicsIn = (text: string): Topics =>
  new Map(
    text.split(/\r?\n/).flatMap((line) => {
      const [, name, about] = TOPIC.exec(line.trim()) ?? [];

      return name === undefined || about === undefined ? [] : [[name, about] as const];
    }),
  );
export const topicLines = (topics: Topics) => [...topics].map(([name, about]) => `- [topic #${name}] ${about}`);

// How many topics the model may use, and above how many everything is sorted afresh. Each compaction can add topics, so without a
// limit the index keeps growing. The second number is higher so that overshooting by one or two does not start over every time.
const MAX_TOPICS = 12;
export const CROWDED = 15;

const INSTRUCTIONS = `Below are items a coding agent recorded each time its long conversation was compacted. Older items leave the conversation, and only a one-line topic index stays. The agent looks an item up only when the task at hand touches that topic's line.
So group items by the task in which they will be needed again (what is being built or changed), not by their cause (tool, syntax, kind of error).
Give each item one topic. Use an existing topic's exact name when one fits, and make a new one otherwise. Keep to at most ${MAX_TOPICS} topics, existing ones included. Do not make a narrow topic for one or two items; put them in the nearest one. A name is a few words joined with - and no spaces. For each new topic, write one sentence saying what its items are about and during which task to read them. Write names and sentences in the language the items are written in.
Answer with JSON only: {"items":[{"n":<item number>,"topic":"<topic name>"}],"topics":[{"name":"<new topic name>","about":"<sentence>"}]}`;
const listOf = (properties: Record<string, { type: string }>) => ({
  type: 'array',
  items: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties },
});
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'topics'],
  properties: {
    items: listOf({ n: { type: 'integer' }, topic: { type: 'string' } }),
    topics: listOf({ name: { type: 'string' }, about: { type: 'string' } }),
  },
};

const toName = (value: unknown) =>
  typeof value === 'string'
    ? value
        .trim()
        .replace(/^#+/, '')
        .replace(/[\s#[\]:]+/g, '-')
        .slice(0, 40)
    : '';
const toRecords = (value: unknown) =>
  Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null) : [];
function parseJson(text: string): { items?: unknown; topics?: unknown } {
  try {
    return (JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')) ?? {}) as { items?: unknown; topics?: unknown };
  } catch {
    return {};
  }
}

/**
 * Asks a model for a topic per item: `byItem` maps an item's id to its topic, `added` holds the new topics.
 * Items it leaves out, or all of them if the call fails, are simply missing from `byItem`.
 *
 * This is separate from the summarizer on purpose: shown earlier items, the summarizer rewords them and lists them as new.
 */
export async function sortIntoTopics($: Pick<EngineInterface, 'model'>, items: readonly Item[], existing: Topics) {
  const byItem = new Map<string, string>();
  if (items.length === 0) return { byItem, added: new Map() as Topics };

  const prompt = [
    INSTRUCTIONS,
    '',
    'Existing topics:',
    ...[...existing].map(([name, about]) => `- #${name}: ${about}`),
    '',
    'Items:',
    ...items.map((item, i) => `${i + 1}. ${lineOf({ ...item, topic: undefined })}`),
  ].join('\n');
  const reply = await $.model
    .complete({ model: 'opus', prompt, schema: SCHEMA, maxTokens: Math.min(64_000, 2_000 + items.length * 40), timeoutMs: 300_000 })
    .catch(() => undefined);
  const answer = reply?.isAnswered ? parseJson(reply.text) : {};

  const added: Topics = new Map(
    toRecords(answer.topics).flatMap(({ name, about }) =>
      toName(name) !== '' && typeof about === 'string' ? [[toName(name), about.replace(/\s+/g, ' ').trim()] as const] : [],
    ),
  );
  for (const { n, topic } of toRecords(answer.items)) {
    const item = typeof n === 'number' ? items[n - 1] : undefined;
    // A topic without a sentence would not tell the agent when to read it, so its items stay unsorted and are asked about again.
    if (item !== undefined && (existing.has(toName(topic)) || added.has(toName(topic)))) byItem.set(idOf(item), toName(topic));
  }

  return { byItem, added };
}
