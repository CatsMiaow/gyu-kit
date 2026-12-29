import type { On } from 'claude-code';
import { expect, test } from 'claude-code/testing';
import type { Engine } from 'claude-code/testing';

const world = (on: On, env: Record<string, string> = {}) => on('env.get', (_, e) => ({ value: env[e.name] }));

const run = ($: Engine, args: string) =>
  $.command.run({ command: 'gyu-ysk', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } });

test('without an argument it shows the state', async ($, on) => {
  const env: Record<string, string> = {};
  world(on, env);

  expect((await run($, '')).text).toContain('in this session: off');
  env.GYU_KIT_YSK = 'on';
  const { text } = await run($, '');
  expect(text).toContain('in this session: on');
  expect(text).toContain('/gyu-ysk off');
});

test('shows whether the built-in plugin that writes the notes is on', async ($, on) => {
  let plugins: { name: string; scope: string; state: 'enabled' | 'disabled' | 'failed' }[] | undefined;
  world(on, { GYU_KIT_YSK: 'on' });
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({ value: { value: plugins, version: 1 } }));
  const secondLine = async (args = '') => (await run($, args)).text?.split('\n')[1];

  expect(await secondLine()).toContain('could not check');
  plugins = [{ name: 'cc-plugin-you-should-know', scope: 'builtin', state: 'enabled' }];
  expect(await secondLine()).toContain('writes them: on');
  plugins = [{ name: 'cc-plugin-you-should-know', scope: 'builtin', state: 'disabled' }];
  expect(await secondLine()).toContain('/plugin enable cc-plugin-you-should-know@builtin');
  expect(await secondLine('on')).toContain('writes them: off');
  expect(await secondLine('off')).toBe(undefined);
  plugins = [];
  expect(await secondLine('on')).toContain('writes them: not available in this session');
});

test(
  'changes this session alone, over every setting, even when settings files are read again',
  { options: { ysk: true } },
  async ($, on) => {
    const env: Record<string, string> = {};
    world(on, env);

    expect((await run($, '')).text).toContain('in this session: on');
    expect((await run($, 'off')).text).toContain('in this session: off');
    env.GYU_KIT_YSK = 'on';
    expect((await run($, '')).text).toContain('in this session: off');
    expect((await run($, 'on')).text).toContain('in this session: on');
  },
);

test('refuses any other argument', async ($, on) => {
  world(on);

  expect((await run($, 'toggle')).text).toContain('on or off');
  expect((await run($, '')).text).toContain('in this session: off');
});

const CARD = JSON.stringify({ tag: 'Heads up', title: 'Title', note: 'Heads up: One line\n\n**Title**' });
/** Stands in for the script that takes the card, and records each time it runs. */
function script(on: On, answer: { exitCode: number; stdout: string; stderr: string }) {
  const seen = { runs: [] as (readonly string[])[], folders: [] as (string | undefined)[], shown: [] as string[] };
  on('process.run', (_, e) => {
    seen.runs.push(e.argv);
    seen.folders.push(e.init?.cwd);

    return { value: answer as never };
  });
  on('ui.log', (_, e) => {
    seen.shown.push(String(e.text));

    return { value: undefined };
  });
  on('classic.UserPromptSubmit', () => ({}));
  on('classic.PostToolUse', () => ({}));
  on('classic.Stop', () => ({}));

  return seen;
}
const ON = { options: { ysk: true } };
const tool = { tool_name: 'Read', tool_input: {}, tool_response: {}, tool_use_id: 't1' };

test('adds the note to a message and to the result of a tool, and shows the user which one', ON, async ($, on) => {
  world(on);
  const seen = script(on, { exitCode: 0, stdout: CARD, stderr: '' });

  const sent = await $.classic.UserPromptSubmit({ prompt: 'hi', session_id: 's1' });
  expect(sent.additionalContext?.[0]).toContain('> Heads up: One line\n>\n> **Title**');
  expect((await $.classic.PostToolUse({ ...tool, session_id: 's1' })).additionalContext).toHaveLength(1);
  expect(seen.runs[0]?.at(-1)).toBe('s1');
  // Not in the session's folder, which may have been removed.
  expect(seen.runs[0]?.[1]).toBe(`${seen.folders[0]}/hooks/take-note.mjs`);
  expect(seen.shown[0]).toBe('Heads up note handed to the agent: Title');
});

test('at the end of a turn, passes the note by blocking the stop, but does not keep a turn going twice', ON, async ($, on) => {
  world(on);
  const seen = script(on, { exitCode: 0, stdout: CARD, stderr: '' });

  expect((await $.classic.Stop({ stop_hook_active: false })).block).toContain('Title');
  expect((await $.classic.Stop({ stop_hook_active: true })).block).toBeUndefined();
  expect(seen.runs).toHaveLength(1);
});

test('leaves the card for later when the agent compacts, which ends the turn', ON, async ($, on) => {
  world(on);
  const seen = script(on, { exitCode: 0, stdout: CARD, stderr: '' });

  const compacting = { ...tool, tool_name: 'mcp__gyu-kit__compact_before_next' };
  expect((await $.classic.PostToolUse(compacting)).additionalContext).toBeUndefined();
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined();
  expect(seen.runs).toHaveLength(0);
  expect((await $.classic.UserPromptSubmit({ prompt: 'hi' })).additionalContext).toHaveLength(1);
  // The conversation was too small, so the turn went on.
  await $.classic.PostToolUse(compacting);
  await $.classic.PostToolUse(tool);
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toContain('Title');
});

test('takes nothing for a subagent', ON, async ($, on) => {
  world(on);
  const seen = script(on, { exitCode: 0, stdout: CARD, stderr: '' });

  expect((await $.classic.PostToolUse({ ...tool, agent_id: 'a1' })).additionalContext).toBeUndefined();
  expect(seen.runs).toHaveLength(0);
});

test('says with the next message if the script fails, and stays quiet after tool calls', ON, async ($, on) => {
  world(on);
  const seen = script(on, {
    exitCode: 1,
    stdout: '',
    stderr: 'file:///x.mjs:36\n      throw new Error(`could not lock ${lock}`);\n\nError: could not lock x: EEXIST\n    at y',
  });

  await $.classic.PostToolUse(tool);
  expect(seen.shown).toEqual([]);
  expect((await $.classic.UserPromptSubmit({ prompt: 'hi' })).additionalContext).toBeUndefined();
  expect(seen.shown[0]).toContain('(Error: could not lock x: EEXIST)');
});

test('starts no process until the feature is on', async ($, on) => {
  world(on);
  const seen = script(on, { exitCode: 0, stdout: CARD, stderr: '' });

  await $.classic.UserPromptSubmit({ prompt: 'hi' });
  await $.classic.PostToolUse(tool);
  await $.classic.Stop({ stop_hook_active: false });
  expect(seen.runs).toHaveLength(0);
});
