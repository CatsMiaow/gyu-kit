import { expect, mock, test } from 'claude-code/testing';
import type { Engine } from 'claude-code/testing';
import type { On } from 'claude-code';

const TOOL = 'mcp__gyu-kit__compact_before_next';
const ON = { options: { compact: true } };
const end = ($: Engine, reason: 'answer' | 'aborted' = 'answer', agentId?: string) =>
  $.turn.complete({
    answer: 'done',
    durationMs: 1,
    isAborted: reason === 'aborted',
    turnId: 't',
    reason,
    ...(agentId === undefined ? {} : { agentId }),
  });

// Stands in for the engine: records compactions and sent prompts in order.
function engine(on: On, compact: (args: string) => void | Promise<void> = () => undefined, tokens = 300_000) {
  const size = { tokens, fixed: 0, session: 's1' };
  // Another plugin that is slow at the end of a turn.
  const slow = { until: Promise.resolve() };
  on('session.usage', () => {
    const categories = [
      { id: 'system_prompt', kind: 'used', tokens: size.fixed },
      { id: 'messages', kind: 'used', tokens: size.tokens - size.fixed },
      { id: 'free_space', kind: 'free', tokens: 1_000_000 - size.tokens },
    ];

    return { value: { startedAt: 0, context: { window: 1_000_000, tokens: size.tokens, breakdown: { categories } } } } as never;
  });
  on('session.id', () => ({ value: size.session }));
  const box = { text: '' };
  const seen: string[] = [];
  const prompts: (readonly string[])[] = [];
  const clock = mock.clock(on);
  mock.env(on, {});
  on('turn.complete', async (_, e) => {
    await slow.until;

    return { text: e.answer };
  });
  on('command.run', { command: 'compact' }, async (_, e) => {
    seen.push(`compact ${e.args}`);
    await compact(e.args);

    return { text: '' };
  });
  on('prompt.read', () => ({ value: { text: box.text, cursor: 0 } }));
  on('prompt.fill', (_, e) => {
    box.text = e.text;

    return { isFilled: true, text: e.text, cursor: 0 };
  });
  on('ui.toast', () => ({ value: undefined }));
  on('prompt.submit', (_, e) => {
    seen.push(`sent ${e.text}`);
    prompts.push(e.context ?? []);

    return { text: e.text };
  });

  return {
    seen,
    size,
    slow,
    box,
    prompts,
    later: async () => {
      await clock.advance(250);
      await clock.advance(350);
    },
  };
}

test('compacts once the turn has ended, then sends the next task', ON, async ($, on) => {
  const { seen, later } = engine(on);
  expect(await $.tool.call({ tool: TOOL, next: 'Fix the docs' })).toMatchObject({ isEnd: true });
  expect(seen).toHaveLength(0);
  await end($);
  await later();
  expect(seen).toHaveLength(2);
  expect(seen[0]).toContain('compact A different task follows as the next prompt: Fix the docs');
  expect(seen[1]).toContain('Fix the docs');

  // A task that was sent is not sent again after the next turn.
  await end($);
  await later();
  expect(seen).toHaveLength(2);
});

test('sends the next task even if compaction fails', ON, async ($, on) => {
  const { seen, later } = engine(on, () => {
    throw new Error('test');
  });
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($);
  await later();
  expect(seen.at(-1)).toContain('sent');
});

test('neither compacts nor sends the task when the user stopped the turn', ON, async ($, on) => {
  const { seen, later } = engine(on);
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($, 'aborted');
  await end($);
  await later();
  expect(seen).toHaveLength(0);
});

test('does not compact when a turn of a subagent ends', ON, async ($, on) => {
  const { seen, later } = engine(on);
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($, 'answer', 'a1');
  await later();
  expect(seen).toHaveLength(0);
  await end($);
  await later();
  expect(seen).toHaveLength(2);
});

test('with an empty task, compacts and sends nothing', ON, async ($, on) => {
  const { seen, later } = engine(on);
  expect(await $.tool.call({ tool: TOOL, next: ' ' })).toMatchObject({ isEnd: true });
  await end($);
  await later();
  expect(seen).toHaveLength(1);
  expect(seen[0]).toContain('compact Keep the questions');
});

test('refuses a missing task and calls from a subagent', ON, async ($, on) => {
  engine(on);
  expect((await $.tool.call({ tool: TOOL } as never)).text).toContain('`next` is missing');
  expect((await $.tool.call({ tool: TOOL, next: 'x', agentId: 'a1' })).text).toContain('main conversation');
});

test('adds the tool only where the feature is on, and only in interactive sessions', async ($, on) => {
  const env: Record<string, string> = {};
  const tools: string[] = [];
  on('env.get', (_, e) => ({ value: env[e.name] }));
  on('session.start', (_, e) => ({ cwd: e.cwd }));
  on('command.register', (_, e) => ({ value: { command: e.name } }));
  on('tool.register', (_, e) => {
    tools.push(e.name);

    return { value: { tool: e.name } as never };
  });
  const start = (isInteractive: boolean) => $.session.start({ cwd: '/x', surface: isInteractive ? 'terminal' : null, isInteractive });
  await start(true);
  expect(tools).toHaveLength(0);
  env.GYU_KIT_COMPACT = 'on';
  await start(false);
  expect(tools).toHaveLength(0);
  await start(true);
  expect(tools).toEqual(['compact_before_next']);
});

test('after Esc, clears the command that came back to the prompt box and does not send the task', ON, async ($, on) => {
  const { seen, box, later } = engine(on, () => {
    box.text = '/compact A different task follows as the next prompt: Fix the docs';
  });
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($);
  await later();
  expect(seen).toHaveLength(1);
  expect(box.text).toBe('');
});

test('after Esc, clears the command that came back when there was no task either', ON, async ($, on) => {
  const { box, later } = engine(on, () => {
    box.text = '/compact Keep the questions the user has yet to answer, and what to do when each piece of background work reports back.';
  });
  await $.tool.call({ tool: TOOL, next: '' });
  await end($);
  await later();
  expect(box.text).toBe('');
});

test('keeps what the user typed while compacting', ON, async ($, on) => {
  const { seen, box, later } = engine(on, () => {
    box.text = 'By the way';
  });
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($);
  await later();
  expect(seen).toHaveLength(2);
  expect(box.text).toBe('By the way');
});

test('below the default size (300k tokens), lets the agent start the task in the same turn', ON, async ($, on) => {
  const { seen, later } = engine(on, undefined, 299_999);
  const done = await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  expect(done.isEnd).toBe(undefined);
  expect(done.result).toContain('Start the new task now');
  await end($);
  await later();
  expect(seen).toHaveLength(0);
});

test('takes the size from the plugin options', { options: { compact: true, compactMinTokens: 100_000 } }, async ($, on) => {
  engine(on, undefined, 100_000);
  expect((await $.tool.call({ tool: TOOL, next: 'Fix the docs' })).isEnd).toBe(true);
});

test('/gyu-compact shows and changes the size', async ($, on) => {
  const saved: unknown[] = [];
  on('env.get', () => ({ value: 'on' }));
  on('config.set', (_, e) => {
    saved.push([e.key, e.value]);

    return { value: e.value };
  });
  const run = async (args: string) =>
    (
      await $.command.run({
        command: 'gyu-compact',
        args,
        origin: { kind: 'composer' },
        presentation: { isFullscreen: false, columns: 80 },
      })
    ).text;

  expect(await run('')).toContain('300k tokens or more');
  expect(saved).toHaveLength(0);
  for (const arg of ['400k', '1M', '250000', '0']) await run(arg);
  expect(saved).toEqual([400_000, 1_000_000, 250_000, 0].map((value) => ['gyu-kit.compactMinTokens', value]));
  // A missing unit or anything unreadable is not saved.
  for (const arg of ['300', 'off', '-5k', 'lots']) expect(await run(arg)).toContain('300k');
  expect(saved).toHaveLength(4);
});

test('a session that still lists the tool cannot use it once the feature is off', { options: { compact: true } }, async ($, on) => {
  on('env.get', (_, e) => ({ value: e.name === 'GYU_KIT_COMPACT' ? 'off' : undefined }));
  expect((await $.tool.call({ tool: TOOL, next: 'Fix the docs' })).text).toContain('turned this off');
});

const submit = ($: Engine, more: Partial<Parameters<Engine['prompt']['submit']>[0]> = {}) =>
  $.prompt.submit({ text: 'Fix the docs', wait: true, origin: { kind: 'composer' }, ...more });

/** Starts a session, which adds the tool where the feature is on. */
function begin($: Engine, on: On) {
  on('session.start', (_, e) => ({ cwd: e.cwd }));
  on('command.register', (_, e) => ({ value: { command: e.name } }));
  on('tool.register', (_, e) => ({ value: { tool: e.name } as never }));

  return () => $.session.start({ cwd: '/x', surface: 'terminal', isInteractive: true });
}

test('reminds the agent of the tool, with the size, only in a large conversation', ON, async ($, on) => {
  const { prompts } = engine(on, undefined, 300_000);
  await begin($, on)();
  await submit($);
  expect(prompts.at(-1)?.at(-1)).toContain('about 300k tokens');
});

test('reminds the agent for messages from Remote Control too, but not for reports from the background', ON, async ($, on) => {
  const { prompts } = engine(on);
  await begin($, on)();
  await submit($, { origin: { kind: 'bridge' } });
  expect(prompts.at(-1)).toHaveLength(1);
  await submit($, { origin: { kind: 'task-notification' } });
  expect(prompts.at(-1)).toHaveLength(0);
});

test('adds no reminder below the size', ON, async ($, on) => {
  const { prompts } = engine(on, undefined, 299_999);
  await begin($, on)();
  await submit($);
  expect(prompts).toEqual([[]]);
});

test('adds no reminder for a command or an attachment, which would not survive the compaction', ON, async ($, on) => {
  const { prompts } = engine(on);
  await begin($, on)();
  await submit($, { command: { name: 'review' } as never });
  await submit($, { attachments: [{} as never] });
  expect(prompts).toEqual([[], []]);
});

test('adds no reminder while the feature is off, or while the session does not have the tool yet', ON, async ($, on) => {
  const { prompts } = engine(on);
  await submit($);
  expect(prompts).toEqual([[]]);
});

const stop = ($: Engine, more: Partial<Parameters<Engine['classic']['Stop']>[0]> = {}) =>
  $.classic.Stop({ stop_hook_active: false, ...more });

test('at the end of a turn, asks once to compact, and again only after the conversation has grown', ON, async ($, on) => {
  const { size } = engine(on);
  on('classic.Stop', () => ({}));
  await begin($, on)();
  expect((await stop($)).block).toContain('about 300k tokens');
  // The agent held off, and the turn ends again.
  expect((await stop($, { stop_hook_active: true })).block).toBeUndefined();
  size.tokens = 349_999;
  expect((await stop($)).block).toBeUndefined();
  size.tokens = 350_000;
  expect((await stop($)).block).toContain('about 350k tokens');
  // Compacted, then grown again.
  size.tokens = 30_000;
  expect((await stop($)).block).toBeUndefined();
  size.tokens = 300_000;
  expect((await stop($)).block).toContain('about 300k tokens');
});

const ANY_SIZE = { options: { compact: true, compactMinTokens: 0 } };
test('asks again by the new size after a compaction, even if no turn ended in between', ANY_SIZE, async ($, on) => {
  const { size } = engine(on, undefined, 200_000);
  const messages = [{ role: 'user' as const, text: 'Summary', toolUses: [] }];
  let done: object = { messages, tokensAfter: 30_000 };
  on('classic.Stop', () => ({}));
  on('session.compact', () => done as never);
  const compacted = () => $.session.compact({ trigger: 'manual', messages });
  await begin($, on)();
  expect((await stop($)).block).toContain('about 200k tokens');
  // The size after a compaction leaves out the system prompt, tools and memory files.
  size.fixed = 70_000;
  await compacted();
  size.tokens = 100_000;
  expect((await stop($)).block).toBeUndefined();
  size.tokens = 149_999;
  expect((await stop($)).block).toBeUndefined();
  size.tokens = 190_000;
  expect((await stop($)).block).toContain('about 190k tokens');
  // A compaction that did not happen changes nothing.
  done = { skip: 'not now' };
  await compacted();
  size.tokens = 200_000;
  expect((await stop($)).block).toBeUndefined();
});

test('asks anew in another conversation, such as a resumed one', ON, async ($, on) => {
  const { size } = engine(on, undefined, 500_000);
  on('classic.Stop', () => ({}));
  await begin($, on)();
  expect((await stop($)).block).toContain('about 500k tokens');
  size.tokens = 400_000;
  expect((await stop($)).block).toBeUndefined();
  size.session = 's2';
  expect((await stop($)).block).toContain('about 400k tokens');
});

test('says that background work is no reason to wait, only when there is some', ON, async ($, on) => {
  const { size } = engine(on);
  on('classic.Stop', () => ({}));
  await begin($, on)();
  expect((await stop($, { background_tasks: [{}, {}] as never })).block).toContain('still running: 2');
  size.tokens = 400_000;
  expect((await stop($)).block).not.toContain('still running');
});

test('does not ask at the end of a turn in a small conversation, for a subagent, or once the tool was called', ON, async ($, on) => {
  const { size } = engine(on, undefined, 299_999);
  on('classic.Stop', () => ({}));
  const start = begin($, on);
  // The session does not have the tool yet.
  size.tokens = 300_000;
  expect((await stop($)).block).toBeUndefined();
  await start();
  size.tokens = 299_999;
  expect((await stop($)).block).toBeUndefined();
  size.tokens = 300_000;
  expect((await stop($, { agent_id: 'a1' })).block).toBeUndefined();
  await $.tool.call({ tool: TOOL, next: '' });
  expect((await stop($)).block).toBeUndefined();
});

test('leaves a turn alone that another Stop hook keeps going, and asks when it ends', ON, async ($, on) => {
  engine(on);
  let block: string | undefined = 'Run the tests first';
  on('classic.Stop', () => (block === undefined ? {} : { block }));
  await begin($, on)();
  expect((await stop($)).block).toBe('Run the tests first');
  block = undefined;
  expect((await stop($, { stop_hook_active: true })).block).toContain('about 300k tokens');
});

test('does not ask at the end of a turn while the feature is off', async ($, on) => {
  engine(on);
  on('classic.Stop', () => ({}));
  await begin($, on)();
  expect((await stop($)).block).toBeUndefined();
});

const start = ($: Engine, agentId?: string) =>
  $.turn.start({ text: 'A message', turnId: 't2', ...(agentId === undefined ? {} : { agentId }) });

test('a message that comes in first is answered before anything is compacted, then asks again', ON, async ($, on) => {
  const { seen, size, later } = engine(on);
  on('classic.Stop', () => ({}));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  await begin($, on)();
  expect((await stop($)).block).toContain('about 300k tokens');
  await $.tool.call({ tool: TOOL, next: '' });
  await end($);
  await start($);
  await later();
  expect(seen).toHaveLength(0);
  // The turn of the message ends. The conversation has hardly grown, but the last answer was to compact.
  size.tokens = 301_000;
  const { block } = await stop($);
  expect(block).toContain('about 301k tokens');
  expect(block).toContain('came in first');
  expect(block).not.toContain('task you passed on');
  await $.tool.call({ tool: TOOL, next: '' });
  await end($);
  await later();
  expect(seen).toHaveLength(1);
});

test('a next task that a message got ahead of goes back to the agent once, whatever the size is by then', ON, async ($, on) => {
  const { seen, size, later } = engine(on);
  on('classic.Stop', () => ({}));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  await begin($, on)();
  const interrupted = async () => {
    await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
    await end($);
    await start($);
    await later();
  };
  await interrupted();
  const { block } = await stop($);
  expect(block).toContain('about 300k tokens');
  expect(block).toContain('came in first');
  expect(block).toContain('Fix the docs');
  expect((await stop($)).block).toBeUndefined();

  await interrupted();
  // An automatic compaction ran in the meantime.
  size.tokens = 60_000;
  const small = (await stop($)).block;
  expect(small).toContain('do it now');
  expect(small).toContain('Fix the docs');
  expect((await stop($)).block).toBeUndefined();

  // It also survives a turn that the user stopped, which ends without the question, but not a change of conversation.
  size.tokens = 300_000;
  await interrupted();
  await end($, 'aborted');
  expect((await stop($)).block).toContain('Fix the docs');
  await interrupted();
  size.session = 's2';
  expect((await stop($)).block).not.toContain('Fix the docs');
  expect(seen).toHaveLength(0);
});

test('hands the task back too if a compaction in the meantime left the conversation above the limit', ANY_SIZE, async ($, on) => {
  const { size, later } = engine(on, undefined, 200_000);
  const messages = [{ role: 'user' as const, text: 'Summary', toolUses: [] }];
  on('classic.Stop', () => ({}));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  on('session.compact', () => ({ messages, tokensAfter: 30_000 }));
  await begin($, on)();
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($);
  await start($);
  await later();
  await $.session.compact({ trigger: 'auto', messages });
  size.tokens = 40_000;
  const { block } = await stop($);
  expect(block).toContain('Fix the docs');
  expect(block).not.toContain('your turn is about to end');
});

test('a second call is told once about the task of the first, which was not sent', ON, async ($, on) => {
  const { seen, size, later } = engine(on);
  on('classic.Stop', () => ({}));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  await begin($, on)();
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($);
  await start($);
  await later();
  expect((await $.tool.call({ tool: TOOL, next: 'Fix the tests' })).text).toContain('Fix the docs');
  expect(await $.tool.call({ tool: TOOL, next: 'Fix the docs, then the tests' })).toMatchObject({ isEnd: true });
  expect((await stop($)).block).toBeUndefined();
  await end($);
  await later();
  expect(seen).toHaveLength(2);
  expect(seen[1]).toContain('Fix the docs, then the tests');
  size.tokens = 60_000;
  expect((await stop($)).block).toBeUndefined();
});

test('does not carry a task over to another conversation', ON, async ($, on) => {
  const { size, later } = engine(on);
  on('classic.Stop', () => ({}));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  await begin($, on)();
  await stop($);
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($);
  await start($);
  await later();
  await end($, 'aborted');
  size.session = 's2';
  expect(await $.tool.call({ tool: TOOL, next: 'Fix the tests' })).toMatchObject({ isEnd: true });
});

test('says that a message came in first only until the next call', ON, async ($, on) => {
  const { size, later } = engine(on);
  on('classic.Stop', () => ({}));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  await begin($, on)();
  await $.tool.call({ tool: TOOL, next: '' });
  await end($);
  await start($);
  await later();
  await $.tool.call({ tool: TOOL, next: '' });
  await end($);
  await later();
  size.tokens = 400_000;
  const { block } = await stop($);
  expect(block).toContain('about 400k tokens');
  expect(block).not.toContain('came in first');
});

test('notices the message even while another plugin is still busy with the end of the turn', ON, async ($, on) => {
  const { seen, slow, later } = engine(on);
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  let finish = () => {};
  slow.until = new Promise((resolve) => (finish = resolve));
  await $.tool.call({ tool: TOOL, next: '' });
  const ended = end($);
  await start($);
  finish();
  await ended;
  await later();
  expect(seen).toHaveLength(0);
});

test('does not hand back a task that was sent although the compaction failed', ON, async ($, on) => {
  const { seen, size, later } = engine(on, () => {
    throw new Error('test');
  });
  on('classic.Stop', () => ({}));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  await begin($, on)();
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($);
  await later();
  expect(seen).toHaveLength(2);
  await start($);
  size.tokens = 60_000;
  expect((await stop($)).block).toBeUndefined();
});

test('a turn of a subagent does not get ahead of the compaction', ON, async ($, on) => {
  const { seen, later } = engine(on);
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($);
  await start($, 'a1');
  await later();
  expect(seen).toHaveLength(2);
});

test('skips a /compact that the engine held back during another turn, and runs only the one asked for after it', ON, async ($, on) => {
  // The engine runs a command only once no turn is running.
  const commands: { args: string; finish: () => void }[] = [];
  const { seen, later } = engine(on, (args) => new Promise((finish) => commands.push({ args, finish })));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  const messages = [{ role: 'user' as const, text: 'Summary', toolUses: [] }];
  on('session.compact', () => ({ messages, tokensAfter: 10_000 }));
  const run = async (at: number) => {
    const done = await $.session.compact({ trigger: 'manual', messages, instructions: commands[at]!.args });
    commands[at]!.finish();
    await later();

    return done.skip;
  };

  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($);
  await later();
  expect(commands).toHaveLength(1);
  await start($);
  // The first call is refused, to hand back the other task.
  for (let i = 0; i < 2; i++) await $.tool.call({ tool: TOOL, next: 'Fix the tests' });
  await end($);
  await later();
  // What the user types is never skipped.
  expect((await $.session.compact({ trigger: 'manual', messages, instructions: 'Keep the names' })).skip).toBeUndefined();
  expect(await run(0)).toContain('came in before');
  expect(await run(1)).toBeUndefined();
  expect(seen).toHaveLength(3);
  expect(seen[2]).toContain('sent');
  expect(seen[2]).toContain('Fix the tests');
});

test('skips only the older of two /compact commands that read the same', ON, async ($, on) => {
  const commands: string[] = [];
  const { later } = engine(on, (args) => {
    commands.push(args);

    return new Promise(() => undefined);
  });
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  const messages = [{ role: 'user' as const, text: 'Summary', toolUses: [] }];
  on('session.compact', () => ({ messages, tokensAfter: 10_000 }));
  await $.tool.call({ tool: TOOL, next: '' });
  await end($);
  await later();
  await start($);
  await $.tool.call({ tool: TOOL, next: '' });
  await end($);
  await later();
  expect(commands).toHaveLength(2);
  // The second starts before the engine has reported the first as done.
  const run = async (instructions: string) => (await $.session.compact({ trigger: 'manual', messages, instructions })).skip;
  expect(await run(commands[0]!)).toContain('came in before');
  expect(await run(commands[1]!)).toBeUndefined();
});

test('a message that comes in while it compacts does not keep the next task from being sent', ON, async ($, on) => {
  const messages = [{ role: 'user' as const, text: 'Summary', toolUses: [] }];
  let instructions = '';
  let finish = () => {};
  const { seen, later } = engine(on, (args) => {
    instructions = args;

    return new Promise((resolve) => (finish = resolve));
  });
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  on('session.compact', () => ({ messages, tokensAfter: 10_000 }));
  await $.tool.call({ tool: TOOL, next: 'Fix the docs' });
  await end($);
  await later();
  await $.session.compact({ trigger: 'manual', messages, instructions });
  await start($);
  finish();
  await later();
  expect(seen).toHaveLength(2);
  expect(seen[1]).toContain('Fix the docs');
});
