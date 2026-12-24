# gyu-kit

A Claude Code plugin that takes over the small jobs you do by hand in long sessions. [한국어](README.ko.md)

| Feature | What you do by hand now | What happens automatically |
| --- | --- | --- |
| [`ysk`](#ysk-send-you-should-know-notes-to-claude-automatically) | Watch for You should know cards and send them to Claude | Claude gets the notes while it works |
| [`ledger`](#ledger-keep-rejected-approaches-through-compaction) | Explain again what you already ruled out, after each compaction | Rejected approaches and sources are carried over |
| [`compact`](#compact-let-claude-compact-between-tasks) | Check the context after each task and type `/compact` | Claude compacts by itself before it starts unrelated work |
| [`bash`](#bash-let-claude-fix-a-risky-rm) | Answer `rm` confirmations, even in bypass mode | Claude rewrites the command and goes on |

All four stay off until you turn them on.

## Install

In a Claude Code session:

```text
/plugin install gyu-kit --marketplace CatsMiaow/gyu-kit
```

Or in a shell:

```bash
claude plugin install gyu-kit --marketplace CatsMiaow/gyu-kit
```

Developed on macOS with Claude Code 2.1.357. It needs a version that supports mods (hooks modules).

## Turn on a feature

Name the feature, `on` or `off`, and where it should apply:

```text
/gyu-kit ledger on global
```

| Scope | Applies to | Saved in |
| --- | --- | --- |
| `global` | all your projects | `~/.claude/settings.json` |
| `project` | this project, for everyone who has gyu-kit | `.claude/settings.json` |
| `local` | this project, only for you | `.claude/settings.local.json` |

`local` wins over `project`, and `project` wins over `global`. That way you can turn a feature on everywhere and off in one project.

`/gyu-kit` without anything else shows what is on and which setting decided it:

```text
ysk     on   hand You should know notes to the agent (.claude/settings.json)
ledger  on   keep dead ends and references through compactions (global)
compact off  let the agent compact between two tasks (default)
bash    off  send fixable rm confirmations back to the agent (default)
```

## `ysk`: send You should know notes to Claude automatically

You should know is a plugin built into Claude Code. It watches the session and shows cards such as "Heads up" when it finds something you might have missed.

❌ **Without `ysk`**

- Claude does not see a card unless you choose **Learn more**, then **Chat in main session**, and send it.
- If you see the card late, Claude may have finished the work in the wrong direction. Fixing it after a review costs time and tokens again.

✅ **With `ysk`**

- gyu-kit passes the note to Claude while it is still working, and closes the card.
- A line on the screen tells you which note was passed on. Claude is asked to mention it at the start of its next reply.
- A note that arrives at the end of a turn makes Claude reply once more.

👍 **What you gain**

- You do not have to watch for cards or pass them on.
- Claude can think again and change course before the work is finished.
- Less work has to be done twice.

This is an example session with a note written for the demo. The note arrives while Claude is working, and Claude adds the missing limit before it finishes:

![Terminal session: gyu-kit hands the note "The wait has no upper limit" to Claude, and Claude caps the wait at 30 seconds in the code it just wrote](assets/ysk.png)

**Turn on both**

You should know is off by default, so turn it on together with `ysk`:

```text
/plugin enable cc-plugin-you-should-know@builtin
/gyu-kit ysk on global
```

The first command opens the `/plugin` menu. Close it with Esc to apply the change. If the command says that the plugin isn't installed, your session cannot use it. The [Claude Code docs](https://code.claude.com/docs/en/interactive-mode#you-should-know-suggestions) list the requirements.

**Keep in mind**

- `/gyu-ysk` shows whether both are on. `/gyu-ysk off` stops passing notes in this session only.
- You should know shows fewer cards when they go unanswered. gyu-kit resets that count, so they keep coming. Each note uses some tokens.
- `ysk` needs `node` on your `PATH`.
- It works through the storage file of You should know in `~/.claude/plugins/store/`. If notes stop arriving after a Claude Code update, please open an issue.

## `ledger`: keep rejected approaches through compaction

❌ **Without `ledger`**

- When a conversation gets too long, Claude Code replaces it with a summary. The next compaction summarizes that summary.
- The reason you rejected an approach can get lost on the way, and Claude suggests it again.

✅ **With `ledger`**

- Every compaction also records rejected approaches, and conclusions with their source. Later compactions copy these lines word for word.
- Recent items stay in the conversation. Older ones move to a file, sorted by topic, and Claude keeps a short index of it.
- When a message or a tool call mentions the same option, path or identifier as an older item, Claude is shown that item again.
- An automatic compaction that would start in the middle of a turn waits until the turn ends, as long as more than 100k tokens are free.

👍 **What you gain**

- You do not have to explain again what you ruled out and why.
- Claude still knows where a conclusion came from after many compactions.
- The record stays small, even in a long session.

A record looks like this. The labels are always in English, the text is in the language of your conversation.

```text
- [dead end] refill with `setInterval`: the timers kept the process alive, so shutdown hung
- [reference] burst for partner keys: 200, only on `/export` (source: ticket EDGE-4417)
```

**Keep in mind**

- It writes files to `.claude/gyu-kit/` in your project. They quote your conversation, so a `.gitignore` inside keeps the folder out of git. Keep the folder for as long as you may resume the session.
- Compaction takes longer, and it uses extra model calls: one to an Opus model to sort older items, and some when Claude looks them up.
- The record belongs to one conversation. `/clear` and new sessions start empty.
- It reminds Claude but does not block anything. For something that must never happen, use a permission rule or a hook.

## `compact`: let Claude compact between tasks

❌ **Without `compact`**

- Claude Code sends the whole conversation with every request, including tasks you finished long ago.
- After each task, you have to check how full the context is and type `/compact` yourself.
- Automatic compaction goes by size alone, so it can start in the middle of a task.

✅ **With `compact`**

- When you send a request, gyu-kit first looks at the size of the conversation. Below the set size it does nothing.
- Only above that size does Claude judge two things: whether the earlier work is wrapped up, with commits and documents done, and whether the request is unrelated to it.
- If both are true, Claude compacts by itself and goes on with the new request.
- If you ask about the earlier work or want it changed, Claude carries on without compacting. If the conversation keeps growing, Claude Code's automatic compaction takes over.
- If `ledger` is on too, its record is carried over.

👍 **What you gain**

- You do not have to watch the context or type `/compact`.
- Claude compacts when the earlier work is done, not halfway through it.
- The next task starts with a small conversation, so each step uses fewer tokens.

**Set the size**

This starts at 300k tokens, because a small conversation gains little from compacting. A 200k context window never gets there, so set a lower size:

```text
/gyu-compact 120k
```

The size applies to all your projects. The minimum is `10k`, and `0` means any size.

**Keep in mind**

- It does not compact as soon as a task ends, because your next question may need the details.
- To stop a compaction, press Esc. Send "continue" to do the new task without compacting.
- It works in interactive sessions, not with `claude -p` or in subagents.
- Checking the size uses no tokens. Above the set size, gyu-kit adds a line to each message you type, to ask Claude for its judgement. Messages with an attachment or from Remote Control do not get that line.
- If automatic compaction is set to a smaller size than this one (see `/autocompact`), that always runs first and this feature does nothing.

## `bash`: let Claude fix a risky `rm`

❌ **Without `bash`**

- Even in bypass mode, Claude Code asks you before a command like `rm -rf $DIR/*`, because an empty variable would make it delete the wrong files.
- The work stops until you answer, even if Claude only has to write the command differently.

✅ **With `bash`**

- Claude gets the question back, together with the reason and a safer way to write the command.
- Claude is told to look at the files first, and to delete only what this task created or what you asked it to delete. It should keep files that were edited by hand or whose origin it does not know, and tell you about them.
- Claude rewrites the command and goes on.
- Every other question still comes to you, and gyu-kit never approves a command itself.

👍 **What you gain**

- The work goes on while you are away from the keyboard.
- You see only the questions that Claude cannot settle by rewriting the command.

> [!WARNING]
> What gets deleted is up to Claude. The points above are instructions to Claude, and **gyu-kit does not enforce where it can delete**. In bypass mode, the rewritten command runs without asking you once it passes Claude Code's own check. That check makes sure that a variable is not empty, but not which folder it holds, so `DIR=$HOME; rm -rf "${DIR:?}"/*` passes. Leave this feature off if you have no backup. To limit what Claude can reach, run Claude Code in a [container or virtual machine](https://code.claude.com/docs/en/sandbox-environments).

| Claude Code asks about | With `bash` on |
| --- | --- |
| An `rm` or `rmdir` it knows how to rewrite: a variable that may be empty, a command substitution, a relative path after `cd` | 🤖 goes back to Claude |
| A command it cannot parse, without a word like `rm`, `delete` or `unlink` | 🤖 goes back to Claude |
| A command it cannot parse, with such a word | 🙋 asks you |
| Your home folder, `/usr` and other critical folders | 🙋 asks you |
| Anything else | 🙋 asks you |

gyu-kit recognizes the questions by their English wording. If an update changes the wording, you are asked as before.

## Settings in detail

| Command | What it does |
| --- | --- |
| `/gyu-kit` | Shows the features, or turns one on or off |
| `/gyu-ysk` | Shows the state of `ysk`, or changes it for this session |
| `/gyu-compact` | Shows or changes the size from which `compact` works |

The `global` settings are also in the `/config` menu.

For `project` and `local`, `/gyu-kit` writes variables to the `env` of the settings file. You can write them yourself. Only `on` and `off` count:

```json
{ "env": { "GYU_KIT_YSK": "on", "GYU_KIT_LEDGER": "on", "GYU_KIT_COMPACT": "off", "GYU_KIT_BASH": "off" } }
```

- The same variables in `~/.claude/settings.json` apply to all projects and win over `/gyu-kit ... global`.
- A repository you trust can turn features on for you this way, including `bash`. `/gyu-kit` shows which file did it, and `/gyu-kit bash off local` overrides it.
- Open sessions pick up a change by themselves, with two exceptions. After turning on `compact` for a project, run `/reload-plugins` in them. A session where you used `/gyu-ysk on` or `off` keeps that choice.

## Privacy

gyu-kit does not send anything to a service of its own. The extra model call of `ledger` goes through your Claude Code session, like any other request.

## Uninstall

```bash
claude plugin uninstall gyu-kit@catsmiaow
claude plugin marketplace remove catsmiaow
```

The `GYU_KIT_*` variables in your settings files and the `.claude/gyu-kit/` folders stay. Delete them by hand.

## License

[MIT](LICENSE)
