import type { EngineInterface } from 'claude-code';

// Tokens that must be left in the model's window. The engine refuses requests somewhat below the full window, and the usage it
// reports is as of the last response, so tool results that came in since are not counted yet.
const HEADROOM = 100_000;
// Each time, one more request goes out with a conversation that is over the threshold, so a turn may only do this so often.
const MAX_PER_TURN = 15;

/** Whether the conversation can keep growing for the rest of the turn. */
export async function hasRoom($: Pick<EngineInterface, 'session'>) {
  // The compaction for a prompt that no longer fits is also `auto`, and must not be held up. `tokens` misses it when the tool
  // results since the last response filled the window, so take the larger of it and a local count. Unknown usage means no room.
  const { tokens, window, breakdown } = (await $.session.usage({ breakdown: 'summary' })).context;

  return window - Math.max(tokens ?? Infinity, breakdown?.totalTokens ?? 0) > HEADROOM;
}

/** Follows the main conversation's turns, to tell whether an automatic compaction comes in the middle of one. */
export function turnTracker() {
  let isInTurn = false;
  let isWorking = false;
  let waits = 0;

  return {
    onStart: () => {
      isInTurn = true;
    },
    // A compaction before the first tool call has no reason to wait. Tools that another plugin calls between turns do not count:
    // they would hold up the compaction at the start of the next turn.
    onTool: () => {
      if (isInTurn) isWorking = true;
    },
    onWait: () => {
      waits++;
    },
    // Reset here and not at the start: the first compaction of a turn can come before its `turn.start`. Stopped turns end here too.
    onEnd: () => {
      isInTurn = false;
      isWorking = false;
      waits = 0;
    },
    canWait: () => isWorking && waits < MAX_PER_TURN,
  };
}
