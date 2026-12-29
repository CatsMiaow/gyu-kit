# gyu-kit

A Claude Code plugin that takes over the small jobs you do by hand in long sessions. [한국어](README.ko.md)

| Feature | What you do by hand now | What happens automatically |
| --- | --- | --- |
| [`ysk`](#ysk-send-you-should-know-notes-to-claude-automatically) | Watch for You should know cards and send them to Claude | Claude gets the notes while it works |
| [`ledger`](#ledger-keep-rejected-approaches-through-compaction) | Explain again what you already ruled out, after each compaction | Rejected approaches and sources are carried over |
| [`compact`](#compact-let-claude-compact-when-its-work-is-done) | Check the context after each task and type `/compact` | Claude saves what is open and compacts by itself when it stops working |

All three stay off until you turn them on.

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
compact off  let the agent compact when its work is done (default)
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
- If autocompact is about to start in the middle of a turn, it waits until the turn ends, as long as more than 100k tokens are free.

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

## `compact`: let Claude compact when its work is done

❌ **Without `compact`**

- Claude Code sends the whole conversation with every request, including tasks you finished long ago.
- After each task, you have to check how full the context is and type `/compact` yourself.
- Autocompact goes by size alone. It can start in the middle of a task, or wait until you send your next message.

✅ **With `compact`**

- When Claude finishes a turn, gyu-kit looks at the size of the conversation. Below the set size it does nothing.
- Above that size, Claude writes down what is still open, such as decisions and questions for you, and compacts right away. You do not have to send a message first.
- It does the same when it ends a turn to wait for your answer or for background agents. The agents keep running and report back afterwards.
- If you are going through something with Claude step by step, it does not compact. gyu-kit asks again once the conversation has grown by 50k tokens.
- If you send an unrelated request before that, Claude compacts first and then goes on with the request.
- If `ledger` is on too, its record is carried over.

👍 **What you gain**

- You do not have to watch the context or type `/compact`.
- Claude compacts when it stops working, not halfway through a task.
- When you come back after a break, the conversation is already small.
- The next task starts with a small conversation, so each step uses fewer tokens.

**Why not just use autocompact?**

Autocompact is there to keep a conversation from filling up. `gyu-compact` picks a good moment, and saves what is still open first.

| | `autocompact` | `gyu-compact` |
| --- | --- | --- |
| When it starts | Before the next request once the size is reached: in the middle of a task, or after you send your next message | As soon as Claude finishes a turn |
| Before compacting | Goes straight to the summary | Claude writes down decisions and questions still waiting for you |
| While you go through something step by step | Compacts anyway | Claude can hold off |
| When you step away | Idle compaction can run after about an hour | Already compacted |

Keep autocompact on. A very long turn can fill the context before `gyu-compact` gets its chance.

**Set the size**

This starts at 300k tokens. A smaller conversation gains little from compacting, and on current models with a 1M context window autocompact starts near 400k by default, so `gyu-compact` has room to go first. A 200k context window never gets to 300k, so set a lower size:

```text
/gyu-compact 120k
```

The size applies to all your projects. The minimum is `10k`, and `0` means any size.

**Keep in mind**

- After Claude compacts, it answers from the summary. If you ask for a detail that is not in it, Claude has to look at the files again.
- To stop a compaction, press Esc. Send "continue" to do the new task without compacting.
- It works in interactive sessions, not with `claude -p` or in subagents.
- Checking the size uses no tokens. Above the set size, gyu-kit asks Claude at the end of a turn, which takes one more reply, and adds a line to each message you type, here or through Remote Control. Messages with an attachment do not get that line.
- If autocompact is set to a smaller size than this one (see `/autocompact`), that usually runs first and leaves this feature little to do.

## Settings in detail

| Command | What it does |
| --- | --- |
| `/gyu-kit` | Shows the features, or turns one on or off |
| `/gyu-ysk` | Shows the state of `ysk`, or changes it for this session |
| `/gyu-compact` | Shows or changes the size from which `compact` works |

The `global` settings are also in the `/config` menu.

For `project` and `local`, `/gyu-kit` writes variables to the `env` of the settings file. You can write them yourself. Only `on` and `off` count:

```json
{ "env": { "GYU_KIT_YSK": "on", "GYU_KIT_LEDGER": "on", "GYU_KIT_COMPACT": "off" } }
```

- The same variables in `~/.claude/settings.json` apply to all projects and win over `/gyu-kit ... global`.
- A repository you trust can turn features on for you this way. `/gyu-kit` shows which file did it, and `/gyu-kit ledger off local` overrides it.
- Open sessions pick up a change by themselves, with two exceptions. After turning on `compact` for a project, run `/reload-plugins` in them. A session where you used `/gyu-ysk on` or `off` keeps that choice.

## Privacy

gyu-kit does not send anything to a service of its own. The extra model call of `ledger` goes through your Claude Code session, like any other request.

## Uninstall

```bash
claude plugin uninstall gyu-kit@catsmiaow
claude plugin marketplace remove catsmiaow
```

The `GYU_KIT_*` variables in your settings files and the `.claude/gyu-kit/` folders stay. Delete them by hand.
