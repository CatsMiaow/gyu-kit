import { expect, mock, test } from 'claude-code/testing';

// Word for word what Claude Code 2.1.354 says.
const VARIABLE = `Dangerous rm operation detected in \`rm -f $S/*.rc\`. The target '$S/*.rc' is a shell variable expansion: when $S is unset or empty it becomes \`/\`, \`/*\` or a top-level path. This requires explicit approval and cannot be auto-allowed by permission rules.\n\nThis check does not fire on a target that cannot expand to the filesystem root: rewrite it as \`"\${S:?}"/*.rc\`, which makes the shell stop with an error instead of running rm when $S is unset or empty, or use a literal absolute path.`;
const CRITICAL = `Dangerous rm operation detected: '/usr'\n\nThis command would remove a critical system directory. This requires explicit approval and cannot be auto-allowed by permission rules.`;
const UNREADABLE = `Claude Code can't be sure it read this command the way the shell will, so it can't rule out a dangerous removal. This requires explicit approval. A command that deletes nothing can be sent again in plain syntax that bash and zsh both read, and that is not a workaround. A command that deletes anything, by rm or any other means, needs the user: do not send that part again.`;
const NESTED =
  'This command could not be fully checked for dangerous rm operations: not all of its nested commands or function substitutions could be analyzed. This requires explicit approval.';

const ON = { options: { bash: true } };
const command = (text: string) => ({ tool: 'Bash', input: { command: text } });

test('sends an rm warning that says how to rewrite the command back to the agent, with that advice', ON, async ($, on) => {
  mock.env(on, {});
  on('tool.check', () => ({ decision: 'ask', reason: VARIABLE }));

  const { decision, reason } = await $.tool.check(command('rm -f $S/*.rc'));
  expect(decision).toBe('deny');
  expect(reason).toContain('rewrite it as `"${S:?}"/*.rc`');
  expect(reason).toContain('without asking the user');
  expect(reason?.includes('requires explicit approval')).toBe(false);
});

test('sends a command that could not be read back only if no word in it may delete', ON, async ($, on) => {
  mock.env(on, {});
  let reason = UNREADABLE;
  on('tool.check', () => ({ decision: 'ask', reason }));

  for (reason of [UNREADABLE, NESTED]) {
    expect((await $.tool.check(command('F=(${(f)"$(git status --short)"}); echo ${#F}'))).decision).toBe('deny');
    expect(await $.tool.check(command('F=(${(f)"$(ls)"})\nrm $F'))).toMatchObject({ decision: 'ask', reason });
    expect(await $.tool.check(command('F=(${(f)"$(ls)"}); python3 -c "shutil.rmtree(p)"'))).toMatchObject({ decision: 'ask', reason });
  }
});

test('leaves critical folders and every other confirmation to the user', ON, async ($, on) => {
  mock.env(on, {});
  let reason = CRITICAL;
  on('tool.check', () => ({ decision: 'ask', reason }));

  // In the second one, the command quotes the text of an unreadable-command warning.
  for (reason of [
    CRITICAL,
    `This Bash command contains multiple operations. The following parts require approval: git commit -m "${UNREADABLE}", git push`,
  ])
    expect(await $.tool.check(command('x'))).toMatchObject({ decision: 'ask', reason });
});

test('does not touch a command that is already allowed or denied', ON, async ($, on) => {
  mock.env(on, {});
  let decision: 'allow' | 'deny' = 'allow';
  on('tool.check', () => ({ decision, reason: VARIABLE }));

  for (decision of ['allow', 'deny'] as const) expect(await $.tool.check(command('ls'))).toMatchObject({ decision, reason: VARIABLE });
});

test('asks the user as usual until the feature is on', async ($, on) => {
  mock.env(on, {});
  on('tool.check', () => ({ decision: 'ask', reason: VARIABLE }));

  expect((await $.tool.check(command('rm -f $S/*.rc'))).decision).toBe('ask');
});
