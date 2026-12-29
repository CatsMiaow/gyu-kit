import type { CommandSpec, EngineInterface, On, PluginOptions } from 'claude-code';

import { isOn } from './features';

// The agent decides when to call the tool from this text alone. It goes by the boundary between tasks, not by token counts.
const DESCRIPTION = `Compact this conversation at the boundary between two tasks, then carry on with the next one. The turn ends, the conversation is replaced by a summary, and \`next\` comes back to you as the next prompt.

Call it as the first step of a new task when both hold:
- The earlier work in this conversation is finished: committed or handed over, documents updated, nothing running in the background.
- The new task is a different piece of work that does not need the details of the earlier one.

Do not call it when the new request asks about, checks, fixes or extends the earlier work, between steps of one task, when nothing is left to do, when little has happened in this conversation yet, or when the request came with an image or attachment (only text is carried over).`;
const NEXT = `The whole next task, self-contained: the user's request in their own words, decisions and constraints already settled, the files or documents to read first, and any tasks that remain after it.`;

const TOOL = 'mcp__gyu-kit__compact_before_next';
// The agent does not know how large its conversation is, and a tool that has been there from the start is easy to forget: without this
// line it compacted for 1 of 5 unrelated requests.
const reminder = (tokens: number) =>
  `(From the gyu-kit plugin) This conversation holds about ${Math.round(tokens / 1000)}k tokens. If this message starts work that is unrelated to the earlier, finished work, call ${TOOL} before anything else. If not, ignore this line.`;

const COMMAND = 'gyu-compact';
export const compactCommand: CommandSpec = {
  name: COMMAND,
  description: 'Show or change how large a conversation must be before the agent compacts it between tasks',
  argumentHint: '[300k]',
  immediate: true,
};

const UNITS: Record<string, number> = { k: 1_000, m: 1_000_000 };
/** Reads `300k`, `1m` or `300000`. */
function parseTokens(text: string) {
  const [, amount, unit = ''] = /^(\d+(?:\.\d+)?)([km]?)$/i.exec(text) ?? [];

  return amount === undefined ? undefined : Math.round(Number(amount) * (UNITS[unit.toLowerCase()] ?? 1));
}
const sizeText = (tokens: number) =>
  tokens === 0 ? 'conversations of any size' : `conversations of ${tokens % 1_000 === 0 ? `${tokens / 1_000}k` : tokens} tokens or more`;

const HINT = 'A different task follows as the next prompt:';

/** The size of the conversation in tokens. `tokens` is as of the last response, and missing in a session that was just resumed. */
async function sizeOf($: EngineInterface) {
  const { tokens, breakdown } = (await $.session.usage({ breakdown: 'summary' })).context;

  return tokens ?? breakdown?.totalTokens;
}

/** Compacts, then sends the task even if compaction was blocked or failed. Sends nothing if the user pressed Esc. */
async function compactThen($: EngineInterface, task: string) {
  // Compaction only runs between turns, and the hook that calls this is still inside one.
  await $.clock.sleep(200);
  // Not `$.session.compact`: a plugin's own hooks do not hear its own call, so the ledger would be left out.
  await $.command.run({ command: 'compact', args: `${HINT} ${task.replace(/\s+/g, ' ').slice(0, 200)}` }).catch(() => undefined);
  // After Esc the engine still reports success, but puts the stopped command back into the prompt box.
  // Left there, it would be joined with whatever the user types next.
  await $.clock.sleep(300);
  const box = await $.prompt.read().catch(() => undefined);
  if (box?.text.startsWith(`/compact ${HINT}`)) {
    await $.prompt.fill({ text: '' }).catch(() => undefined);
    $.ui.toast('Compaction stopped. Send "continue" to start the next task.');

    return;
  }
  await $.prompt.submit({ text: `The earlier work is finished. This is the next task; skip any part that is already done.\n\n${task}` });
}

/**
 * Lets the agent compact when it moves on to unrelated work. The agent judges the boundary between tasks; the size of
 * the conversation decides whether compacting is worth its cost.
 */
export const compact = (on: On, options: PluginOptions) => {
  const minTokens = Number(options.compactMinTokens);
  let upcoming: string | undefined;
  // Turned on for a project in the middle of a session, the feature is on before the tool is there.
  let hasTool = false;

  // Interactive sessions only: a headless one refuses to compact between turns and closes when its turn ends, which would lose the task.
  on('session.start', { isInteractive: true }, async ($, e, next) => {
    if (await isOn($, 'compact', options)) {
      await $.tool.register({
        name: 'compact_before_next',
        description: DESCRIPTION,
        inputSchema: { type: 'object', properties: { next: { type: 'string', description: NEXT } }, required: ['next'] },
        isDeferred: false,
      });
      hasTool = true;
    }

    return next(e);
  });

  // Only what the user typed, here or through Remote Control: the task this plugin sends after compacting needs no reminder. An
  // attachment would not survive the compaction.
  on('prompt.submit', { origin: [{ kind: 'composer' }, { kind: 'bridge' }] }, async ($, e, next) => {
    if (!hasTool || e.command !== undefined || (e.attachments?.length ?? 0) > 0 || !(await isOn($, 'compact', options))) return next(e);
    const tokens = await sizeOf($);
    if (tokens === undefined || tokens < minTokens) return next(e);

    return next({ ...e, context: [...(e.context ?? []), reminder(tokens)] });
  });

  on('command.run', { command: COMMAND }, async ($, e) => {
    const say = (text: string) => ({ text, isTextDisplayOnly: true as const });
    const arg = e.args.trim();
    if (arg === '') {
      return say(
        [
          `Compacting between tasks is ${(await isOn($, 'compact', options)) ? 'on' : 'off'} here, for ${sizeText(minTokens)}.`,
          `Change the size: /${COMMAND} 300k. Turn it on or off: /gyu-kit compact on|off global|project|local`,
        ].join('\n'),
      );
    }
    const tokens = parseTokens(arg);
    // Catches a forgotten unit: `300` is not meant as 300 tokens. 0 turns the size check off.
    if (tokens === undefined || (tokens !== 0 && tokens < 10_000)) {
      return say(`Give a size of at least 10k, such as 300k, 1m or 300000, or 0 to compact at any size (got: ${arg}).`);
    }
    const { deny } = await $.config.set({ key: `${$.plugin.name}.compactMinTokens`, value: tokens });
    if (deny !== undefined) return say(`Not changed: ${deny}`);

    return say(`Compacting between tasks now works for ${sizeText(tokens)}, in every project where it is on.`);
  }).catch(($, e, next) => ({ text: `/${COMMAND} failed: ${next.error.message ?? next.error.kind}`, isTextDisplayOnly: true }));

  on('tool.run', { tool: TOOL }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: 'Only the main conversation can be compacted. Carry on with your task.' };
    // The tool stays listed in sessions that were open when the feature was turned off.
    if (!(await isOn($, 'compact', options))) return { deny: 'The user turned this off. Carry on without compacting.' };
    const task = typeof e.next === 'string' ? e.next.trim() : '';
    if (task === '') return { deny: '`next` is empty. Pass the whole next task, or carry on without compacting.' };
    const tokens = await sizeOf($);
    // With the size unknown, the agent's judgement stands.
    if (tokens !== undefined && tokens < minTokens) {
      return {
        result: `Not compacted: this conversation is still small (${Math.round(tokens / 1000)}k tokens), so compacting would cost more than it saves. Start the new task now, in this turn.`,
      };
    }
    upcoming = task;

    return { result: 'This turn ends here. The conversation is compacted and the next task follows as a prompt.', isEnd: true };
  });

  on('turn.complete', { reason: ['answer', 'aborted', 'refusal', 'error'] }, async ($, e, next) => {
    const result = await next(e);
    if (e.agentId !== undefined || upcoming === undefined) return result;
    const task = upcoming;
    upcoming = undefined;
    // A turn the user stopped does not start the next task either.
    if (e.reason !== 'aborted') void compactThen($, task);

    return result;
  });
};
