import type { On, SessionMessage } from 'claude-code';
import { expect, mock, test } from 'claude-code/testing';
import type { Engine } from 'claude-code/testing';

const ON = { options: { ledger: true } };
const HEAD = 'This session is being continued from a previous conversation that ran out of context.';
const user = (text: string): SessionMessage => ({ role: 'user', text, toolUses: [] });
const reply = (text: string): SessionMessage => ({ role: 'assistant', text, toolUses: [] });
const summary = (...items: string[]) => user([HEAD, 'Summary:', '1. Primary Request and Intent: x', '10. Ledger:', ...items].join('\n'));

type World = {
  root?: string;
  /** Size of the conversation at the last response, in a window of 1M tokens. */
  tokens?: number;
  /** The same including tool results since then, counted locally. */
  current?: number;
  cannotRead?: boolean;
  cannotWrite?: boolean;
};

// Stands in for the engine. It records what the summarizer is given and answers with the summaries in order, each followed by the last reply.
function world(
  on: On,
  summaries: SessionMessage[],
  { root = '/repo', tokens = 400_000, current = tokens, cannotRead, cannotWrite }: World = {},
) {
  const seen = {
    inputs: [] as { messages: readonly SessionMessage[]; instructions?: string }[],
    files: [] as { path: string; text: string }[],
    ignored: [] as string[],
    prompts: [] as string[],
    conversation: [] as readonly SessionMessage[],
    // How the model that sorts items into topics behaves.
    sorting: 'normal' as 'normal' | 'fails' | 'topic per item' | 'without descriptions',
  };
  mock.env(on, {});
  // The plugin reads only `totalTokens` of the breakdown.
  on('session.usage', (_, e) => ({
    value: {
      startedAt: 0,
      context: { window: 1_000_000, tokens, ...(e.breakdown === undefined ? {} : { breakdown: { totalTokens: current } as never }) },
      rateLimits: [],
    },
  }));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  on('turn.complete', (_, e) => ({ text: e.answer }));
  // A call with `denied` in its path is refused, as by a permission rule.
  on('tool.call', (_, e) =>
    JSON.stringify(e).includes('denied')
      ? { deny: 'not allowed' }
      : { result: { type: 'create', filePath: '/repo/a.ts', content: '', structuredPatch: [], originalFile: null } },
  );
  on('session.root', () => ({ value: root }));
  on('session.id', () => ({ value: '01234567-89ab-4cde-8f01-23456789abcd' }));
  on('fs.write', (_, e) => {
    if (cannotWrite) throw new Error('EACCES');
    if (e.path.endsWith('/.gitignore')) seen.ignored.push(`${e.path}: ${e.text}`);
    else seen.files.push({ path: e.path, text: e.text });

    return { value: undefined };
  });
  on('fs.read', (_, e) => {
    const file = seen.files.findLast((f) => f.path === e.path);
    if (file === undefined || cannotRead) throw new Error('ENOENT');

    return { value: file.text };
  });
  // Puts items that contain "approach" under #approaches and the rest under #other.
  on('model.complete', (_, e) => {
    const prompt = String(e.prompt);
    seen.prompts.push(prompt);
    if (seen.sorting === 'fails') throw new Error('overloaded');
    const isScattered = seen.sorting === 'topic per item';
    const items = [...prompt.matchAll(/^(\d+)\. (.*)$/gm)].map(([, n, text]) => ({
      n: Number(n),
      topic: isScattered ? `single-${n}` : text?.includes('approach') ? 'approaches' : 'other',
    }));
    const topics = isScattered
      ? items.map(({ topic }) => ({ name: topic, about: `about ${topic}` }))
      : [
          { name: 'approaches', about: 'read when choosing an approach' },
          { name: 'other', about: 'everything else' },
        ];

    return {
      value: {
        isAnswered: true as const,
        text: JSON.stringify({ items, topics: seen.sorting === 'without descriptions' ? [] : topics }),
        usage: {} as never,
      },
    };
  });
  on('session.messages', () => ({ value: [...seen.conversation] }));
  on('prompt.submit', (_, e) => ({ text: e.text, context: e.context }));
  on('session.compact', (_, e) => {
    seen.inputs.push({ messages: e.messages, instructions: e.instructions });

    return { messages: [summaries[seen.inputs.length - 1] ?? summary(), reply('last reply')] };
  });

  return seen;
}
type Seen = ReturnType<typeof world>;

const compact = (
  $: Engine,
  messages: readonly SessionMessage[] = [user('work')],
  more: { trigger?: 'manual' | 'auto' | 'precompute'; instructions?: string; agentId?: string } = {},
) => $.session.compact({ trigger: 'auto', messages, ...more });
/** Compacts the conversation that a compaction left behind, after some more work. */
const again = ($: Engine, last: { messages?: readonly SessionMessage[] }) => compact($, [...(last.messages ?? []), user('more work')]);
/** Compacts twice, so that the items of the first summary become the ledger. */
const compactTwice = async ($: Engine) => again($, await compact($));

const texts = (messages: readonly SessionMessage[] = []) => messages.map((m) => m.text);
const ledgerOf = (result: { messages?: readonly SessionMessage[] }) => result.messages?.[1]?.text ?? '';
const itemLines = (text: string) => text.split('\n').filter((line) => /^- \[(dead end|reference)/.test(line));
const topicLines = (text: string) => text.split('\n').filter((line) => line.startsWith('- #'));
// Ledger files in the order they were written. The first compaction has nothing earlier to write.
const ledgerFile = (seen: Seen, at: number) => seen.files.filter((f) => f.path.includes('/ledger-'))[at];
const approaches = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => `- [dead end] approach${from + i}: reason${from + i}`);

test('asks the summarizer for a ledger section, after the instructions given to /compact', ON, async ($, on) => {
  const seen = world(on, []);

  await compact($, undefined, { trigger: 'manual', instructions: 'Focus on test results' });
  await compact($);
  expect(seen.inputs[0]?.instructions?.startsWith('Focus on test results')).toBe(true);
  expect(seen.inputs[0]?.instructions).toContain('"10. Ledger:"');
  expect(seen.inputs[1]?.instructions).toContain('- [dead end] ');
});

test('hides earlier items from the summarizer and puts them back after the summary, oldest first', ON, async ($, on) => {
  const seen = world(on, [
    summary('- [dead end] Redis cache: production has no Redis', '- [reference] ticket RATE-7781'),
    summary('- [dead end] refilling with setInterval: the timer is never cleared'),
    summary('- [reference]  ticket   RATE-7781', '- [Reference] docs/spec-v3.md section 4.2: burst 20'),
  ]);

  const first = await compact($);
  expect(first.messages).toHaveLength(2);

  const second = await again($, first);
  const input = texts(seen.inputs[1]?.messages).join('\n');
  expect(input).not.toContain('Redis');
  expect(input).not.toContain('10. Ledger:');
  expect(input).toContain('1. Primary Request and Intent');
  expect(texts(second.messages)[0]).toContain('setInterval');
  expect(ledgerOf(second).startsWith('[gyu-kit ledger]')).toBe(true);
  expect(ledgerOf(second)).toContain('Redis');
  expect(texts(second.messages)[2]).toBe('last reply');

  // The ledger message is hidden as well. An item the new summary lists again, spacing aside, leaves the ledger.
  const third = await again($, second);
  expect(texts(seen.inputs[2]?.messages).join('\n')).not.toContain('gyu-kit ledger');
  expect(itemLines(ledgerOf(third))).toEqual([
    '- [dead end] Redis cache: production has no Redis',
    '- [dead end] refilling with setInterval: the timer is never cleared',
  ]);
  expect(texts(third.messages).filter((t) => t.startsWith('[gyu-kit ledger]'))).toHaveLength(1);
  // The path is there even with nothing left out, so that the next compaction finds the topics.
  expect(ledgerOf(third)).toContain('\nLedger file: /repo/.claude/gyu-kit/ledger-');
});

test('writes one file with every item and one with what the conversation starts with, and keeps both out of git', ON, async ($, on) => {
  const seen = world(on, [summary('- [reference] ticket RATE-7781'), summary()]);

  const second = await compactTwice($);
  expect(seen.files.map((f) => f.path.replace(/-[^/]*$/, ''))).toEqual([
    '/repo/.claude/gyu-kit/compact',
    '/repo/.claude/gyu-kit/ledger',
    '/repo/.claude/gyu-kit/compact',
  ]);
  expect(seen.files[1]?.text).toContain('RATE-7781');
  // The session id keeps sessions in the same folder apart, and the two files share a name.
  expect(seen.files[1]?.path).toMatch(/\/ledger-[\dTZ-]+-01234567\.md$/);
  expect(seen.files[2]?.path).toBe(seen.files[1]?.path.replace('/ledger-', '/compact-'));
  expect(seen.files[2]?.text).toBe(texts(second.messages).slice(0, 2).join('\n\n---\n\n'));
  expect(seen.ignored[0]).toBe('/repo/.claude/gyu-kit/.gitignore: *\n');
});

test('keeps the latest 20 items in full, lists older ones by topic, and restores them from the file', ON, async ($, on) => {
  const seen = world(on, [summary(...approaches(0, 25)), summary(...approaches(25, 3)), summary()]);

  const second = await compactTwice($);
  expect(topicLines(ledgerOf(second))).toEqual(['- #approaches (5 dead ends, 0 references): read when choosing an approach']);
  expect(itemLines(ledgerOf(second))).toEqual(approaches(5, 20));
  expect(ledgerOf(second)).toContain(`\nLedger file: ${ledgerFile(seen, 0)?.path}\n`);
  expect(ledgerFile(seen, 0)?.text).toContain('- [dead end #approaches] approach0: reason0');
  expect(ledgerFile(seen, 0)?.text).toContain('- [topic #approaches] read when choosing an approach');
  // Topics are asked for apart from the summary, and only for items that leave the conversation.
  expect(seen.prompts).toHaveLength(1);
  expect(seen.prompts[0]).toContain('1. - [dead end] approach0: reason0');
  expect(seen.prompts[0]).not.toContain('approach5:');
  expect(seen.inputs[1]?.instructions).not.toContain('approach0');

  // The third compaction reads items and topics from the file, and asks only about the three that leave now.
  const third = await again($, second);
  expect(topicLines(ledgerOf(third))).toEqual(['- #approaches (8 dead ends, 0 references): read when choosing an approach']);
  expect(itemLines(ledgerOf(third))).toEqual(approaches(8, 20));
  expect(seen.prompts[1]).toContain('- #approaches: read when choosing an approach');
  expect(seen.prompts[1]?.match(/^\d+\. /gm)).toHaveLength(3);
  expect(itemLines(ledgerFile(seen, 1)?.text ?? '')).toHaveLength(28);
  expect(ledgerFile(seen, 1)?.text).toContain('- [dead end #approaches] approach7: reason7');
});

test('if sorting fails, items stay unsorted and are asked about again next time', ON, async ($, on) => {
  const seen = world(on, [summary(...approaches(0, 25)), summary(...approaches(25, 3)), summary()]);
  seen.sorting = 'fails';

  const second = await compactTwice($);
  expect(topicLines(ledgerOf(second))[0]).toContain('- #unsorted (5 dead ends, 0 references)');
  expect(ledgerFile(seen, 0)?.text).toContain('- [dead end] approach0: reason0');

  seen.sorting = 'normal';
  const third = await again($, second);
  expect(seen.prompts[1]?.match(/^\d+\. /gm)).toHaveLength(8);
  expect(topicLines(ledgerOf(third))).toEqual(['- #approaches (8 dead ends, 0 references): read when choosing an approach']);
});

test('if the file cannot be read, carries on with the items still in the conversation', ON, async ($, on) => {
  const seen = world(on, [summary(...approaches(0, 25))], { cannotRead: true });

  await again($, await compactTwice($));
  expect(itemLines(ledgerFile(seen, 1)?.text ?? '')).toEqual(approaches(5, 20));
});

test('if the file cannot be written, keeps every item and topic in the conversation', ON, async ($, on) => {
  world(on, [summary(...approaches(0, 25)), summary()], { cannotWrite: true });

  const second = await compactTwice($);
  expect(itemLines(ledgerOf(second))).toHaveLength(25);
  expect(itemLines(ledgerOf(second))[0]).toBe('- [dead end #approaches] approach0: reason0');
  expect(ledgerOf(second)).not.toContain('Ledger file');
  expect(ledgerOf(second)).toContain('- [topic #approaches] read when choosing an approach');
});

test('with too many topics, sorts every older item afresh and drops topics that are no longer used', ON, async ($, on) => {
  const seen = world(on, [summary(...approaches(0, 36))]);
  seen.sorting = 'topic per item';
  const second = await compactTwice($);
  const scattered = topicLines(ledgerOf(second));
  expect(scattered).toHaveLength(16);

  // A failed or incomplete answer keeps the topics as they were, and the next compaction tries again.
  seen.sorting = 'fails';
  const third = await again($, second);
  expect(topicLines(ledgerOf(third))).toEqual(scattered);
  seen.sorting = 'without descriptions';
  const fourth = await again($, third);
  expect(topicLines(ledgerOf(fourth))).toEqual(scattered);

  seen.sorting = 'normal';
  const fifth = await again($, fourth);
  expect(seen.prompts.at(-1)?.match(/^\d+\. - \[dead end\] approach/gm)).toHaveLength(16);
  expect(seen.prompts.at(-1)).not.toContain('single-');
  expect(topicLines(ledgerOf(fifth))).toEqual(['- #approaches (16 dead ends, 0 references): read when choosing an approach']);
  expect(ledgerFile(seen, 3)?.text).not.toContain('single-');
  expect(itemLines(ledgerFile(seen, 3)?.text ?? '')).toHaveLength(36);
});

test('an item that starts with # is not mistaken for one with a topic', ON, async ($, on) => {
  const seen = world(on, [summary('- [reference] #dev-alerts channel: no approach found', ...approaches(0, 24))]);

  await again($, await compactTwice($));
  expect(ledgerFile(seen, 1)?.text).toContain('- [reference #approaches] #dev-alerts channel: no approach found');
});

test('a topic without a sentence counts as none, so the item is sorted later', ON, async ($, on) => {
  const seen = world(on, [summary('- [dead end #ghost] approach: made up by the summarizer', ...approaches(0, 24)), summary()]);

  const second = await compactTwice($);
  expect(topicLines(ledgerOf(second))).toEqual(['- #approaches (5 dead ends, 0 references): read when choosing an approach']);
  expect(ledgerFile(seen, 0)?.text).not.toContain('ghost');
});

test('reads a ledger file that was saved with Windows line endings', ON, async ($, on) => {
  const seen = world(on, [summary(...approaches(0, 25)), summary(), summary()]);
  const second = await compactTwice($);
  const file = ledgerFile(seen, 0);
  if (file !== undefined) file.text = file.text.replaceAll('\n', '\r\n');

  await again($, second);
  expect(itemLines(ledgerFile(seen, 1)?.text ?? '')).toHaveLength(25);
  expect(ledgerFile(seen, 1)?.text).toContain('- [topic #approaches] read when choosing an approach');
});

const scripts = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => `- [dead end] approach${from + i}: ran \`tool-${from + i}.sh\` and dropped it`);
const read = ($: Engine, file: string, agentId?: string) =>
  $.tool.call({ tool: 'Read', file_path: file, ...(agentId === undefined ? {} : { agentId }) });
const write = ($: Engine, file: string, agentId?: string) =>
  $.tool.call({ tool: 'Write', file_path: file, content: '', ...(agentId === undefined ? {} : { agentId }) });

test('adds a hidden item to the result of a tool whose input matches it, once per agent', ON, async ($, on) => {
  const seen = world(on, [summary(...scripts(0, 25)), summary()]);
  await compactTwice($);

  const note = (await read($, '/repo/scripts/tool-3.sh')).context?.at(-1);
  expect(note).toContain('[gyu-kit past items]');
  expect(note).toContain('- [dead end #approaches] approach3: ran `tool-3.sh` and dropped it');
  expect((await read($, '/repo/scripts/tool-3.sh')).context).toBeUndefined();
  expect((await read($, '/repo/scripts/tool-3.sh', 'a1')).context?.at(-1)).toContain('approach3');
  // Not for items still quoted in the conversation, nor while the agent reads the ledger itself.
  expect((await read($, '/repo/scripts/tool-24.sh')).context).toBeUndefined();
  expect((await read($, `${ledgerFile(seen, 0)?.path}#tool-2.sh`)).context).toBeUndefined();
  // Only whole words match.
  expect((await read($, '/repo/my-tool-1.sh')).context).toBeUndefined();
});

test('does not stop a tool that matches a dead end', ON, async ($, on) => {
  world(on, [summary(...scripts(0, 25)), summary()]);
  await compactTwice($);

  const done = await write($, '/repo/tool-1.sh');
  expect(done.deny).toBeUndefined();
  expect(done.context?.at(-1)).toContain('approach1: ran `tool-1.sh` and dropped it');
});

test('shows an item again if the call was denied, and only once for calls that run side by side', ON, async ($, on) => {
  world(on, [summary(...scripts(0, 25)), summary()]);
  await compactTwice($);

  expect((await read($, '/repo/denied/tool-3.sh')).deny).toBe('not allowed');
  expect((await read($, '/repo/tool-3.sh')).context?.at(-1)).toContain('approach3');

  const both = await Promise.all([read($, '/repo/tool-2.sh'), read($, '/repo/b/tool-2.sh')]);
  expect(both.filter((r) => r.context?.at(-1)?.includes('approach2'))).toHaveLength(1);
});

test('matches what the user types too, with options written without dashes', ON, async ($, on) => {
  world(on, [
    summary(
      '- [dead end] `gh pr merge --rebase`: this repository forbids rebase merges, used squash',
      '- [dead end] cutting off with `--limit`: stops in the middle of a sheet',
      ...approaches(0, 24),
    ),
    summary(),
  ]);
  await compactTwice($);

  const sent = await $.prompt.submit({ text: 'Merge the PR with rebase, and add a limit.', wait: true, origin: { kind: 'composer' } });
  expect(sent.drop).toBeUndefined();
  expect(sent.context?.at(-1)).toContain('match this message');
  expect(sent.context?.at(-1)).toContain('gh pr merge --rebase');
  // Option names under six letters are too common to match without their dashes.
  expect(sent.context?.at(-1)).not.toContain('--limit');
  // Not repeated when the command is then used.
  expect((await $.tool.call({ tool: 'Bash', command: 'gh pr merge 212 --rebase' })).context).toBeUndefined();
});

test('words from the path of the project itself bring nothing back', ON, async ($, on) => {
  const items = ['- [dead end] `acme/web-store` as a git-subdir source: only works over SSH', '- [dead end] `tool-x.sh`: too slow'];
  world(on, [summary(...items, ...approaches(0, 24)), summary()], { root: '/work/web-store' });
  await compactTwice($);

  expect((await read($, '/x/acme/web-store/a.json')).context).toBeUndefined();
  expect((await read($, '/x/tool-x.sh')).context?.at(-1)).toContain('tool-x.sh');
});

test('after a restart, reads the hidden items from the file named in the conversation', ON, async ($, on) => {
  const seen = world(on, []);
  const path = '/repo/.claude/gyu-kit/ledger-old.md';
  seen.files.push({ path, text: ['[gyu-kit ledger file]', ...scripts(0, 21)].join('\n') });
  seen.conversation = [summary(), user(['[gyu-kit ledger]', `Ledger file: ${path}`, 'Latest items:', ...scripts(1, 20)].join('\n'))];

  expect((await read($, '/repo/tool-0.sh')).context?.at(-1)).toContain('approach0');
  expect((await read($, '/repo/tool-1.sh')).context).toBeUndefined();
});

test('recognizes a summary behind the marker for artifacts written by others', ON, async ($, on) => {
  const marked = (...items: string[]) => user(`<artifact-content-authored-by-others/>\nA notice\n${summary(...items).text}`);
  const seen = world(on, [marked('- [reference] ticket RATE-7781'), marked('- [reference] docs/spec-v3.md section 4.2')]);

  const second = await compactTwice($);
  expect(texts(seen.inputs[1]?.messages).join('\n')).not.toContain('RATE-7781');
  expect(ledgerOf(second)).toContain('RATE-7781');
});

test('does not prepare a summary in advance, since the engine would not use it', ON, async ($, on) => {
  const seen = world(on, []);

  expect((await compact($, undefined, { trigger: 'precompute' })).skip).toBeDefined();
  expect(seen.inputs).toEqual([]);
  expect(seen.files).toEqual([]);
});

test('leaves the compaction of a subagent alone', ON, async ($, on) => {
  const seen = world(on, []);

  await compact($, [summary('- [reference] ticket RATE-7781')], { agentId: 'a1' });
  expect(texts(seen.inputs[0]?.messages)[0]).toContain('RATE-7781');
  expect(seen.inputs[0]?.instructions).toBeUndefined();
  expect(seen.files).toEqual([]);
});

test('does nothing until the feature is on', async ($, on) => {
  const seen = world(on, []);

  await $.turn.start({ text: 'work', turnId: 't' });
  await write($, '/repo/a.ts');
  expect((await compact($, [summary('- [reference] ticket RATE-7781')])).skip).toBeUndefined();
  expect(texts(seen.inputs[0]?.messages)[0]).toContain('RATE-7781');
  expect(seen.inputs[0]?.instructions).toBeUndefined();
  expect(seen.files).toEqual([]);
});

const startTurn = ($: Engine) => $.turn.start({ text: 'work', turnId: 't' });
const endTurn = ($: Engine) => $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' });

test('an automatic compaction in the middle of a turn waits until the turn ends', ON, async ($, on) => {
  const seen = world(on, []);

  await startTurn($);
  await write($, '/repo/a.ts');
  expect((await compact($)).skip).toBeDefined();
  expect(seen.inputs).toEqual([]);

  await endTurn($);
  expect((await compact($)).skip).toBeUndefined();
  expect(seen.inputs).toHaveLength(1);
});

test('does not hold up /compact, nor a compaction before the first tool call', ON, async ($, on) => {
  world(on, []);

  await startTurn($);
  expect((await compact($)).skip).toBeUndefined();
  await write($, '/repo/a.ts');
  expect((await compact($, undefined, { trigger: 'manual' })).skip).toBeUndefined();
});

test('tool calls by a subagent or between turns do not count as work in the turn', ON, async ($, on) => {
  world(on, []);

  await write($, '/repo/a.ts');
  await startTurn($);
  await write($, '/repo/a.ts', 'a1');
  expect((await compact($)).skip).toBeUndefined();
});

test('compacts at once when 100k tokens or less are left in the window', ON, async ($, on) => {
  world(on, [], { tokens: 920_000 });

  await startTurn($);
  await write($, '/repo/a.ts');
  expect((await compact($)).skip).toBeUndefined();
});

test('counts tool results that came in after the last response', ON, async ($, on) => {
  world(on, [], { tokens: 400_000, current: 950_000 });

  await startTurn($);
  await write($, '/repo/a.ts');
  expect((await compact($)).skip).toBeUndefined();
});

test('waits at most 15 times in one turn', ON, async ($, on) => {
  world(on, []);

  await startTurn($);
  await write($, '/repo/a.ts');
  for (let i = 0; i < 15; i++) expect((await compact($)).skip).toBeDefined();
  expect((await compact($)).skip).toBeUndefined();

  await endTurn($);
  await startTurn($);
  await write($, '/repo/a.ts');
  expect((await compact($)).skip).toBeDefined();
});
