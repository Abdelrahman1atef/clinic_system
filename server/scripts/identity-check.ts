// 035: thin wrapper so `npx tsx scripts/identity-check.ts` works from source; the compiled twin is dist/cli/identity-check.js.
import { runCli } from '../src/cli/identity-check';

runCli();
