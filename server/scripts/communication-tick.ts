/**
 * 026 (R21): the logic moved into `src/cli/communication-tick.ts` (compiled into the API image as
 * `dist/cli/communication-tick.js`); this thin wrapper stays so `npx tsx scripts/communication-tick.ts` keeps
 * working for local use.
 */
import '../src/cli/communication-tick';
