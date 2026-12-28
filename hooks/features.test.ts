import type { On } from 'claude-code';
import { expect, test } from 'claude-code/testing';
import type { Engine } from 'claude-code/testing';

type Env = Record<string, string>;
const PROJECT = '/repo/.claude/settings.json';
const LOCAL = '/repo/.claude/settings.local.json';

// Stands in for settings files on disk, the environment Claude Code builds from them, and the plugin options.
function world(on: On, files: Record<string, string> = {}, session: Env = {}, links: Record<string, string> = {}) {
  const saved: unknown[] = [];
  const envOf = (path: string): Env => (JSON.parse(files[path] ?? '{}') as { env?: Env }).env ?? {};
  const settings: Record<string, () => Env> = { project: () => envOf(PROJECT), local: () => envOf(LOCAL) };
  on('settings.read', (_, e) => ({ value: { env: settings[e.source ?? '']?.() ?? {} } }));
  on('env.get', (_, e) => ({ value: { ...envOf(PROJECT), ...envOf(LOCAL), ...session }[e.name] }));
  on('session.root', () => ({ value: '/repo' }));
  on('fs.stat', (_, e) => {
    const realPath = links[e.path] ?? e.path;
    if (files[realPath] === undefined) throw new Error('ENOENT');

    return { value: { version: 7, realPath } as never };
  });
  on('fs.read', (_, e) => ({ value: files[e.path] ?? '' }));
  on('fs.write', (_, e) => {
    files[e.path] = e.text;

    return { value: { isSet: true, version: 8 } as never };
  });
  on('config.set', (_, e) => {
    saved.push([e.key, e.value]);

    return { value: e.value };
  });

  return { files, saved };
}

const run = async ($: Engine, args = '') =>
  (await $.command.run({ command: 'gyu-kit', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } }))
    .text ?? '';
const rowOf = (text: string, feature: string) => text.split('\n').find((line) => line.startsWith(feature)) ?? '';

test('everything is off after installing', async ($, on) => {
  world(on);
  const text = await run($);
  for (const feature of ['ysk', 'ledger', 'compact']) expect(rowOf(text, feature)).toMatch(/ off .*\(default\)$/);
});

test(
  'shows where each value comes from; the project wins over global, and this session over both',
  { options: { ledger: true, compact: true } },
  async ($, on) => {
    const { files } = world(on, { [PROJECT]: '{"env":{"GYU_KIT_COMPACT":"off"}}' }, { GYU_KIT_YSK: 'on' });
    const text = await run($);
    expect(rowOf(text, 'ledger')).toMatch(/ on .*\(global\)$/);
    expect(rowOf(text, 'compact')).toMatch(/ off .*\(\.claude\/settings\.json\)$/);
    expect(rowOf(text, 'ysk')).toMatch(/ on .*\(GYU_KIT_YSK in the environment\)$/);
    files[LOCAL] = '{"env":{"GYU_KIT_COMPACT":"on"}}';
    expect(rowOf(await run($), 'compact')).toMatch(/ on .*\(\.claude\/settings\.local\.json\)$/);
  },
);

test('global is saved as a plugin option, and it says so when this project overrides it', async ($, on) => {
  const { files, saved } = world(on, { [PROJECT]: '{"env":{"GYU_KIT_COMPACT":"off"}}' });
  expect(await run($, 'ledger on global')).toBe('ledger is now on for every project.');
  expect(await run($, 'compact on global')).toContain('In this project it stays off: .claude/settings.json sets GYU_KIT_COMPACT');
  expect(saved).toEqual([
    ['gyu-kit.ledger', true],
    ['gyu-kit.compact', true],
  ]);
  expect(files).toEqual({ [PROJECT]: '{"env":{"GYU_KIT_COMPACT":"off"}}' });
});

test('project and local change one variable in the settings file and keep the rest, indentation included', async ($, on) => {
  const before = { permissions: { allow: ['Bash(ls)'] }, env: { OTHER: '1' }, hooks: {} };
  const { files, saved } = world(on, { [PROJECT]: `${JSON.stringify(before, null, 4)}\n` });
  expect(await run($, 'ledger on project')).toContain('for this project (.claude/settings.json)');
  expect(files[PROJECT]).toBe(`${JSON.stringify({ ...before, env: { OTHER: '1', GYU_KIT_LEDGER: 'on' } }, null, 4)}\n`);

  // Creates the file if there is none.
  expect(await run($, 'ledger off local')).toContain('Make sure git ignores it');
  expect(files[LOCAL]).toBe('{\n  "env": {\n    "GYU_KIT_LEDGER": "off"\n  }\n}\n');
  expect(await run($, 'ledger on project')).toContain('In this project it stays off: .claude/settings.local.json');
  expect(saved).toEqual([]);
});

for (const text of ['{ // comment\n}', '[]', '{"env":"x"}'])
  test(`leaves a settings file it cannot understand as it is: ${text}`, async ($, on) => {
    const { files } = world(on, { [PROJECT]: text });
    expect(await run($, 'ledger on project')).toContain('Not changed');
    expect(files[PROJECT]).toBe(text);
  });

test('changes the file a linked settings file points to', async ($, on) => {
  const { files } = world(on, { '/shared/settings.json': '{}' }, {}, { [PROJECT]: '/shared/settings.json' });
  expect(await run($, 'ledger on project')).toContain('a link to /shared/settings.json');
  expect(files).toEqual({ '/shared/settings.json': '{\n  "env": {\n    "GYU_KIT_LEDGER": "on"\n  }\n}\n' });
});

test('says so when /gyu-ysk still decides for this session', async ($, on) => {
  world(on);
  await $.command.run({
    command: 'gyu-ysk',
    args: 'off',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  });
  expect(await run($, 'ysk on global')).toContain('In this session it stays off, as chosen with /gyu-ysk');
  expect(rowOf(await run($), 'ysk')).toMatch(/ off .*\(this session\)$/);
});

test('turning on ysk says what keeps You should know from writing notes', async ($, on) => {
  type Plugins = { name: string; scope: string; state: 'enabled' | 'disabled' | 'failed' }[] | undefined;
  const listed = (state: 'enabled' | 'disabled' | 'failed'): Plugins => [{ name: 'cc-plugin-you-should-know', scope: 'builtin', state }];
  let plugins: Plugins;
  world(on);
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({ value: { value: plugins, version: 1 } }));

  const done = 'ysk is now on for every project.';
  expect(await run($, 'ysk on global')).toBe(done);
  plugins = listed('enabled');
  expect(await run($, 'ysk on global')).toBe(done);
  plugins = listed('failed');
  expect(await run($, 'ysk on global')).toContain('failed to load');
  // Sessions that cannot use the built-in plugin do not list it, and the enable command does not work there.
  plugins = [];
  expect(await run($, 'ysk on global')).toContain('not available in this session');
  plugins = listed('disabled');
  expect(await run($, 'ysk on global')).toContain('/plugin enable cc-plugin-you-should-know@builtin');
  expect(await run($, 'ysk off global')).toBe('ysk is now off for every project.');
  expect(await run($, 'ledger on global')).toBe('ledger is now on for every project.');
});

test('says so when the session was started with the variable', async ($, on) => {
  world(on, {}, { GYU_KIT_LEDGER: 'off' });
  expect(await run($, 'ledger on global')).toContain('started with GYU_KIT_LEDGER=off');
});

test('ignores values other than on and off', async ($, on) => {
  world(on, { [PROJECT]: '{"env":{"GYU_KIT_LEDGER":"true"}}' });
  expect(await run($, 'ledger off global')).toBe('ledger is now off for every project.');
  expect(rowOf(await run($), 'ledger')).toMatch(/ off .*\(default\)$/);
});

test('asks for all three words instead of guessing where to save', async ($, on) => {
  const { files, saved } = world(on);
  for (const args of ['ledger', 'ledger on', 'ledger on here', 'ledger maybe global', 'toString on global', 'ledger on global now'])
    expect(await run($, args)).toContain('Usage: /gyu-kit');
  expect(files).toEqual({});
  expect(saved).toEqual([]);
});
