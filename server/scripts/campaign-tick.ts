/**
 * 026 (R21): the logic moved into `src/cli/campaign-tick.ts` (compiled into the API image as
 * `dist/cli/campaign-tick.js`); this thin wrapper stays so `npx tsx scripts/campaign-tick.ts` keeps working for
 * local use.
 */
import '../src/cli/campaign-tick';
