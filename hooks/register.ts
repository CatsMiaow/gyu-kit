import type { Register } from 'claude-code';

import { compact, compactCommand } from './compact';
import { features, featuresCommand } from './features';
import { ledger } from './ledger';
import { ysk, yskCommand } from './ysk';

// One feature per file; this one only wires them up. Every feature is off until the user turns it on.
export const register: Register = (on, options) => {
  // A plugin can listen to an event only once without a matcher, so the commands are registered together.
  on('session.start', async ($, e, next) => {
    for (const command of [featuresCommand, yskCommand, compactCommand]) await $.command.register(command);

    return next(e);
  });

  features(on, options);
  ysk(on, options);
  // Before `ledger`, which would otherwise prepare for a compaction that `compact` skips.
  compact(on, options);
  ledger(on, options);
};
