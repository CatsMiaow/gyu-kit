import type { SessionMessage } from 'claude-code';

/**
 * One line of the ledger. A `dead end` is an approach that was dropped, with the reason; a `reference` is a conclusion
 * drawn from a source, with where to find it. Claude Code's summary asks for neither, so repeated compaction loses them first.
 */
export type Item = { kind: 'dead end' | 'reference'; text: string; topic?: string };

const ITEM = /^\s*- \[(dead end|reference)(?: #([^\s\]]+))?\]\s+(\S.*)$/is;

function parseItem(line: string): Item | undefined {
  const [, kind, topic, text] = ITEM.exec(line) ?? [];
  if (kind === undefined || text === undefined) return undefined;

  return { kind: kind.toLowerCase() as Item['kind'], text: text.trim().replace(/\s+/g, ' '), ...(topic === undefined ? {} : { topic }) };
}

export const itemsIn = (text: string) => text.split(/\r?\n/).flatMap((line) => parseItem(line) ?? []);
export const lineOf = ({ kind, topic, text }: Item) => `- [${kind}${topic === undefined ? '' : ` #${topic}`}] ${text}`;
/** Identifies an item whatever its topic: it has none when a summary first lists it. */
export const idOf = ({ kind, text }: Item) => `${kind}: ${text}`;

// The sentence Claude Code puts at the start of a summary message. If the conversation read an artifact written by someone else,
// a marker line and a notice come before it (checked on 2.1.337).
const SUMMARY = /^(?:<artifact-content-authored-by-others\/>\n.*\n)?This session is being continued from a previous conversation/;
export const isSummary = (message: SessionMessage) => message.role === 'user' && SUMMARY.test(message.text);

export const SECTION = '10. Ledger:';
/** A summary without the ledger's part, for the summarizer to read. */
export const withoutLedger = (summary: string) =>
  summary
    .split('\n')
    .filter((line) => !ITEM.test(line) && !/^\s*10\. Ledger:?\s*$/.test(line))
    .join('\n');
