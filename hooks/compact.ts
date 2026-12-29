import type { CommandSpec, EngineInterface, On, PluginOptions } from 'claude-code';

import { isOn } from './features';

// The agent decides when to call the tool from this text alone, or when `atRest` asks it to. It goes by the work, not by token counts.
const DESCRIPTION = `Compact this conversation, then carry on. The turn ends, the conversation is replaced by a summary, and \`next\` comes back to you as the next prompt.

Call it as the first step of a new task when both hold:
- The earlier work in this conversation is finished: committed or handed over, documents updated, nothing running in the background.
- The new task is a different piece of work that does not need the details of the earlier one.

Call it also at the end of a turn when a message from the gyu-kit plugin asks you to. Then background work may still be running, and \`next\` may be empty.

Do not call it when the new request asks about, checks, fixes or extends the earlier work, between steps of one task, when little has happened in this conversation yet, or when the new request came with an image or attachment (only text is carried over).`;
const NEXT = `The whole next task, self-contained: the user's request in their own words, decisions and constraints already settled, the files or documents to read first, and any tasks that remain after it. An empty string if there is nothing to start now, because everything is done or you are waiting for the user or for background work: nothing is sent then.`;

export const TOOL = 'mcp__gyu-kit__compact_before_next';
// The agent does not know how large its conversation is, and a tool that has been there from the start is easy to forget: without this
// line it compacted for 1 of 5 unrelated requests.
const reminder = (tokens: number) =>
  `(From the gyu-kit plugin) This conversation holds about ${Math.round(tokens / 1000)}k tokens. If this message starts work that is unrelated to the earlier, finished work, call ${TOOL} before anything else. If not, ignore this line.`;

// How much a conversation grows before the agent is asked again after it chose not to compact.
const ASK_AGAIN = 50_000;
const atRest = (tokens: number, running: number) =>
  [
    `(From the gyu-kit plugin) This conversation holds about ${Math.round(tokens / 1000)}k tokens and your turn is about to end. The user wants a conversation this large compacted now, while nobody is waiting, and not after their next message. They have already seen your answer, so do not repeat it.`,
    ...(running === 0
      ? []
      : [
          `Background work still running: ${running}. It keeps running through a compaction and reports back afterwards, so it is no reason to wait.`,
        ]),
    `1. Save what only this conversation knows: unfinished work, decisions, questions the user has yet to answer with their options, and what to do when each piece of background work reports back. Write it where this project keeps such notes. If it has no such place, create no files; the summary carries it. Do not commit or push only for this.`,
    `2. Call ${TOOL}. Pass an empty \`next\` unless there is work you can start right now without the user.`,
    `Hold off only if the user is in the middle of going through something with you and a summary would lose the details. Waiting for an answer is not such a case. If you hold off, say why in one short line, in the language of the conversation.`,
  ].join('\n\n');

const COMMAND = 'gyu-compact';
export const compactCommand: CommandSpec = {
  name: COMMAND,
  description: 'Show or change how large a conversation must be before the agent compacts it',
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
// With nothing to start, the summary is all that the next message or report from the background meets.
const PAUSE = 'Keep the questions the user has yet to answer, and what to do when each piece of background work reports back.';

/** The size of the conversation in tokens. `tokens` is as of the last response, and missing in a session that was just resumed. */
async function sizeOf($: EngineInterface) {
  const { tokens, breakdown } = (await $.session.usage({ breakdown: 'summary' })).context;

  return tokens ?? breakdown?.totalTokens;
}

/** The part of the context that a compaction leaves as it is: the system prompt, tools, memory files and the like. */
async function fixedPart($: EngineInterface) {
  const rows = (await $.session.usage({ breakdown: 'summary' })).context.breakdown?.categories ?? [];

  return rows.reduce((sum, { id, kind, tokens }) => (kind === 'used' && id !== 'messages' ? sum + tokens : sum), 0);
}

/** Compacts, then sends the task, if there is one, even if compaction was blocked or failed. Sends nothing if the user pressed Esc. */
async function compactThen($: EngineInterface, task: string) {
  // Compaction only runs between turns, and the hook that calls this is still inside one.
  await $.clock.sleep(200);
  // Not `$.session.compact`: a plugin's own hooks do not hear its own call, so the ledger would be left out.
  const args = task === '' ? PAUSE : `${HINT} ${task.replace(/\s+/g, ' ').slice(0, 200)}`;
  await $.command.run({ command: 'compact', args }).catch(() => undefined);
  // After Esc the engine still reports success, but puts the stopped command back into the prompt box.
  // Left there, it would be joined with whatever the user types next.
  await $.clock.sleep(300);
  const box = await $.prompt.read().catch(() => undefined);
  if (box?.text.startsWith(`/compact ${task === '' ? PAUSE : HINT}`)) {
    await $.prompt.fill({ text: '' }).catch(() => undefined);
    $.ui.toast(`Compaction stopped.${task === '' ? '' : ' Send "continue" to start the next task.'}`);

    return;
  }
  if (task === '') return;
  await $.prompt.submit({ text: `The earlier work is finished. This is the next task; skip any part that is already done.\n\n${task}` });
}

/**
 * Lets the agent compact when its turn ends and when it moves on to unrelated work. The agent judges whether the details are
 * still needed; the size of the conversation decides whether compacting is worth its cost.
 */
export const compact = (on: On, options: PluginOptions) => {
  const minTokens = Number(options.compactMinTokens);
  let upcoming: string | undefined;
  // The size from which the agent is asked at the end of a turn. It also keeps the question from holding a turn open twice.
  let askAt = minTokens;
  let askedIn: string | undefined;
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

  // Asked here, before the user's next message, or a finished conversation would stay large until they come back. Waiting for
  // background agents ends a turn too. The matcher is always true: `ysk` already listens to this event without one.
  on('classic.Stop', { hook_event_name: 'Stop' }, async ($, e, next) => {
    const done = await next(e);
    if (!hasTool || upcoming !== undefined || e.agent_id !== undefined) return done;
    if (done.block !== undefined || done.preventContinuation || !(await isOn($, 'compact', options))) return done;
    const tokens = await sizeOf($);
    if (tokens === undefined) return done;
    // Cleared, resumed or cut down to a small size since the last question: this is another conversation.
    const session = await $.session.id().catch(() => undefined);
    if (tokens < minTokens || session !== askedIn) askAt = minTokens;
    askedIn = session;
    if (tokens < askAt) return done;
    askAt = tokens + ASK_AGAIN;

    return { ...done, block: atRest(tokens, e.background_tasks?.length ?? 0) };
  });

  // Whoever compacted, the next question counts from the new size. Where that is already above the limit, asking at once would
  // compact after every turn.
  on('session.compact', { trigger: ['manual', 'auto', 'plugin'] }, async ($, e, next) => {
    const done = await next(e);
    if (e.agentId !== undefined || done.skip !== undefined) return done;
    // `tokensAfter` counts the messages alone.
    const after = (done.tokensAfter ?? 0) + (await fixedPart($).catch(() => 0));
    askAt = Math.max(minTokens, after + ASK_AGAIN);

    return done;
  });

  on('command.run', { command: COMMAND }, async ($, e) => {
    const say = (text: string) => ({ text, isTextDisplayOnly: true as const });
    const arg = e.args.trim();
    if (arg === '') {
      return say(
        [
          `Compacting by the agent is ${(await isOn($, 'compact', options)) ? 'on' : 'off'} here, for ${sizeText(minTokens)}.`,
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

    return say(`Compacting by the agent now works for ${sizeText(tokens)}, in every project where it is on.`);
  }).catch(($, e, next) => ({ text: `/${COMMAND} failed: ${next.error.message ?? next.error.kind}`, isTextDisplayOnly: true }));

  on('tool.run', { tool: TOOL }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: 'Only the main conversation can be compacted. Carry on with your task.' };
    // The tool stays listed in sessions that were open when the feature was turned off.
    if (!(await isOn($, 'compact', options))) return { deny: 'The user turned this off. Carry on without compacting.' };
    // Missing is a mistake that would lose the task; empty says that there is none.
    if (typeof e.next !== 'string')
      return { deny: '`next` is missing. Pass the whole next task, or an empty string if there is nothing to start now.' };
    const task = e.next.trim();
    const tokens = await sizeOf($);
    // With the size unknown, the agent's judgement stands.
    if (tokens !== undefined && tokens < minTokens) {
      return {
        result: `Not compacted: this conversation is still small (${Math.round(tokens / 1000)}k tokens), so compacting would cost more than it saves. ${task === '' ? 'End your turn.' : 'Start the new task now, in this turn.'}`,
      };
    }
    upcoming = task;

    const after = task === '' ? 'it waits for the next message.' : 'the next task follows as a prompt.';

    return { result: `This turn ends here. The conversation is compacted and ${after}`, isEnd: true };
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
