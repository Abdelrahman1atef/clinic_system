/**
 * 029 (FR-027): the logic lives in `src/cli/log-drill.ts` (compiled into the API image as `dist/cli/log-drill.js`);
 * this thin wrapper stays so `npx tsx scripts/log-drill.ts` keeps working for local use.
 */
import '../src/cli/log-drill';
