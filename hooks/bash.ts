import type { On, PluginOptions } from 'claude-code';

import { isOn } from './features';

// These patterns match the wording of Claude Code's own confirmations (checked on 2.1.354).
// If the wording changes they stop matching, and the user is asked as usual.
const APPROVAL = /This requires explicit approval(?: and cannot be auto-allowed by permission rules)?\.\s*/;
// An rm warning that goes on to say how to rewrite the command. For critical folders such as `~` or `/usr` nothing follows, so they do not match.
const FIXABLE_RM = new RegExp(`^Dangerous rm(?:dir)? operation[\\s\\S]*${APPROVAL.source}(?=\\S)`);
// Claude Code could not parse the command, so it cannot tell whether something is deleted.
// Anchored to the start, because other confirmations may quote a command that contains this text.
const UNREADABLE =
  /^(?:Claude Code can't be sure it read this command|This command could not be (?:fully )?checked for dangerous rm|This command holds too many nested|Checking this command took too long)/;
const DELETES = /\brm|unlink|remove|delet|shred|truncat|\bclean|prune|trash/i;

const RETRY_RM = [
  'gyu-kit sent this back without asking the user, and nothing in the command has run. It does not mean "do not delete": rewrite the command and run it again.',
  '1. List the files at the real path and look at what they hold.',
  '2. Of the files you were about to delete, delete every one that this task certainly created or that the user asked you to delete. Do it even if leaving them would not affect the result.',
  '3. Keep any file that was edited by hand, that another session uses, or whose origin you are not sure of, and tell the user about it.',
  '4. Use a wildcard only inside a folder that this task itself created. Anywhere other files may be mixed in, such as a repository or the top of a scratchpad folder, list the full path of every file in a single rm, even if the advice below suggests a wildcard.',
  '5. Do not get around this check with `find -delete` or a script.',
].join('\n');
const RETRY_UNREADABLE =
  'gyu-kit sent this back without asking the user, and nothing in the command has run. If it deletes nothing, run it again in plain syntax that bash and zsh read the same way, split into smaller commands if it is long. If it deletes something, do not send that part again; tell the user instead.';

/**
 * Hands a Bash confirmation back to the agent when rewriting the command would settle it. It only ever turns "ask" into
 * "deny": Claude Code checks the rewritten command afresh. Whether the right folder is deleted is left to the agent.
 */
export const bash = (on: On, options: PluginOptions) => {
  on('tool.check', { tool: 'Bash' }, async ($, e, next) => {
    const verdict = await next(e);
    if (verdict.decision !== 'ask' || !(await isOn($, 'bash', options))) return verdict;
    const reason = verdict.reason ?? '';
    const { command } = e.input as { command?: unknown };
    // With a word that may delete, the user has to see the command: sending it back every time would leave nothing to approve.
    const advice = FIXABLE_RM.test(reason)
      ? RETRY_RM
      : UNREADABLE.test(reason) && !DELETES.test(String(command))
        ? RETRY_UNREADABLE
        : undefined;

    return advice === undefined ? verdict : { decision: 'deny', reason: reason.replace(APPROVAL, `${advice}\n\n`).trim() };
  });
};
