import dotenv from 'dotenv';

dotenv.config();

// Imported after dotenv so the shared Prisma client, Redis and env validation see the .env values.
import { tickTime } from './tick-time';
import prisma from '../config/db';
import redis from '../config/redis';
import { runDaily } from '../modules/trial/trial.service';

/**
 * 028 (US6): runs the daily trial job once at a given moment - notices, trialing -> past due, past due -> suspended.
 * Safe to rerun at the same moment (nothing more happens). Compiled into the API image as `dist/cli/trials-tick.js`;
 * `scripts/trials-tick.ts` is a thin wrapper for local `tsx` use.
 *
 *   npx tsx src/cli/trials-tick.ts --at "2026-10-30T01:20:00Z"
 *   npx tsx src/cli/trials-tick.ts            (now)
 */
const argument = (name: string): string | undefined => {
  const inline = process.argv.find((a) => a.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

async function main() {
  const at = argument('--at');
  const parsed = tickTime(at, '2026-10-30T01:20:00Z');
  if ('error' in parsed) {
    console.error(parsed.error);
    process.exitCode = 1;
    return;
  }
  const { now } = parsed;
  console.log(JSON.stringify({ at: now.toISOString(), ...(await runDaily(now)) }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
