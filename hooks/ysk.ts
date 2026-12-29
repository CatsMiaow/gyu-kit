import type { CommandSpec, EngineInterface, On, PluginOptions } from 'claude-code';

import { TOOL as COMPACT_TOOL } from './compact';
import { isOn, youShouldKnow } from './features';

const COMMAND = 'gyu-ysk';

export const yskCommand: CommandSpec = {
  name: COMMAND,
  description: 'Show whether You should know notes go to the agent, or change it for this session',
  argumentHint: '[on|off]',
  immediate: true,
};

/** Takes the card that is on screen in this session, if any, and words it for the agent. */
async function takeNote($: EngineInterface, sessionId: string) {
  const { exitCode, stdout, stderr } = await $.process.run(['node', `${$.plugin.root}/hooks/take-note.mjs`, sessionId], {
    // The session's own folder may be gone, such as a worktree that was removed. Nothing can be started from there.
    cwd: $.plugin.root,
    timeoutMs: 10_000,
  });
  // Node prints the failing source line first; the message is on the line that starts with the error's name.
  if (exitCode !== 0) throw new Error(/^\w*Error\b.*/m.exec(stderr)?.[0] ?? `exit code ${exitCode}`);
  if (stdout === '') return undefined;
  const { tag, title, note } = JSON.parse(stdout) as { tag: string; title: string; note: string };
  // The agent sometimes leaves out the line it is asked for below, so show the user which note was passed on as well.
  $.ui.log(`${tag} note handed to the agent: ${title}`);

  return [
    `Here is a note offered by a side agent:\n\n${note.replace(/^/gm, '> ').replace(/^> $/gm, '>')}`,
    `The gyu-kit plugin added this note because the user turned on its "ysk" (You should know) feature. With it on, the user expects the first line of your next reply to say, in the language of the conversation, that you received the ${tag} note "${title}", and to read next how it affects the current work, if it does.`,
  ].join('\n\n');
}

/**
 * Hands the cards of You should know to the main agent, in place of sending them by hand: with a message, after a tool
 * call, and when a turn is about to end. `/gyu-ysk` shows or changes this for one session.
 */
export const ysk = (on: On, options: PluginOptions) => {
  // The compact tool ends the turn, so the agent would never answer a note given with it. The card waits for what comes next.
  let isCompacting = false;

  on('classic.UserPromptSubmit', async ($, e, next) => {
    const done = await next(e);
    if (done.block !== undefined || done.preventContinuation || !(await isOn($, 'ysk', options))) return done;
    try {
      const note = await takeNote($, e.session_id);

      return note === undefined ? done : { ...done, additionalContext: [...(done.additionalContext ?? []), note] };
    } catch (error) {
      // Do not let the user believe the note arrived. Said only with a message: after every tool call it would flood the screen.
      $.ui.log(
        `gyu-kit could not hand over You should know notes (${error instanceof Error ? error.message : String(error)}). To send the card yourself, choose Learn more and then Chat in main session.`,
      );

      return done;
    }
  });

  on('classic.PostToolUse', async ($, e, next) => {
    const done = await next(e);
    // Subagents call tools in the same session. The note is for the main agent, which has no agent_id.
    if (e.agent_id !== undefined) return done;
    isCompacting = e.tool_name === COMPACT_TOOL;
    if (isCompacting || done.preventContinuation || !(await isOn($, 'ysk', options))) return done;
    const note = await takeNote($, e.session_id).catch(() => undefined);

    return note === undefined ? done : { ...done, additionalContext: [...(done.additionalContext ?? []), note] };
  });

  on('classic.Stop', async ($, e, next) => {
    const done = await next(e);
    if (isCompacting) {
      isCompacting = false;

      return done;
    }
    // If a Stop hook already keeps the turn going, let it end now. The card is handed over with the next message.
    if (done.block !== undefined || done.preventContinuation || e.stop_hook_active || !(await isOn($, 'ysk', options))) return done;
    const note = await takeNote($, e.session_id).catch(() => undefined);

    // Nothing follows the end of a turn that a note could be added to. Blocking the stop passes it on, and the agent replies once more.
    return note === undefined ? done : { ...done, block: note };
  });

  on('command.run', { command: COMMAND }, async ($, e) => {
    const say = (text: string) => ({ text, isTextDisplayOnly: true as const });
    const arg = e.args.trim();
    if (arg !== '' && arg !== 'on' && arg !== 'off') return say(`Use on or off, or nothing to see the current state (got: ${arg}).`);

    if (arg !== '') await $.state.set({ plugin: 'gyu-kit', key: 'ysk' }, arg);
    const isHandedOver = await isOn($, 'ysk', options);
    const state = `You should know notes go to the agent in this session: ${isHandedOver ? 'on' : 'off'}`;
    if (arg === 'off') return say(state);
    const source = await youShouldKnow($);
    const other = isHandedOver ? 'off' : 'on';

    return say(
      [
        state,
        // An unreadable plugin list does not mean the plugin is off.
        `You should know, the built-in plugin that writes them: ${source?.text ?? 'could not check'}`,
        ...(arg === ''
          ? [`To turn ysk ${other} for this session: /${COMMAND} ${other}. For every project: /gyu-kit ysk ${other} global`]
          : []),
      ].join('\n'),
    );
  }).catch(($, e, next) => ({ text: `/${COMMAND} failed: ${next.error.message ?? next.error.kind}`, isTextDisplayOnly: true }));
};
