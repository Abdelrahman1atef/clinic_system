import dotenv from 'dotenv';

dotenv.config();

// Imported after dotenv so the shared Prisma client, Redis and env validation see the .env values.
import { tickTime } from './tick-time';
import prisma from '../config/db';
import { bypassDb } from '../config/db-bypass';
import redis from '../config/redis';
import { runBillingTick } from '../modules/platform-billing/platform-billing.run';

/**
 * 032 (research R9): runs the hourly subscription billing run once at a given moment — renewals, retries, grace,
 * overdue bank invoices, card reminders, pending e-invoices. Safe to rerun at the same moment (nothing more happens).
 * Compiled into the API image as `dist/cli/billing-tick.js`; `scripts/billing-tick.ts` is a thin wrapper for `tsx`.
 *
 *   npx tsx src/cli/billing-tick.ts --at "2026-11-01T10:05:00Z"
 *   npx tsx src/cli/billing-tick.ts            (now)
 */
const argument = (name: string): string | undefined => {
  const inline = process.argv.find((a) => a.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

async function main() {
  const at = argument('--at');
  const parsed = tickTime(at, '2026-11-01T10:05:00Z');
  if ('error' in parsed) {
    console.error(parsed.error);
    process.exitCode = 1;
    return;
  }
  const { now } = parsed;
  console.log(JSON.stringify({ at: now.toISOString(), ...(await runBillingTick(now)) }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.allSettled([prisma.$disconnect(), bypassDb.$disconnect()]);
    redis.disconnect();
  });
