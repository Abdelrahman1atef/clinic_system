import dotenv from 'dotenv';

dotenv.config();

// Imported after dotenv so the shared Prisma client, Redis and env validation see the .env values.
import { tickTime } from './tick-time';
import prisma from '../config/db';
import { bypassDb } from '../config/db-bypass';
import redis from '../config/redis';
import { closeAudit } from '../modules/audit/audit.queue';
import { runLifecycle } from '../modules/lifecycle/lifecycle.service';
import '../modules/lifecycle/lifecycle.steps';

/**
 * 034 (MVP v1.30 §25 part 4): runs the daily lifecycle job once at a given moment — due deletions and their reminders,
 * export archive expiry and removal, data-request reminders and overdue flags, custom-domain re-checks. Safe to rerun at
 * the same moment. Compiled into the API image as `dist/cli/lifecycle-tick.js`; `scripts/lifecycle-tick.ts` wraps it for tsx.
 *
 *   npx tsx src/cli/lifecycle-tick.ts --at "2026-12-01T01:40:00Z"
 */
const argument = (name: string): string | undefined => {
  const inline = process.argv.find((a) => a.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

async function main() {
  const at = argument('--at');
  const parsed = tickTime(at, '2026-12-01T01:40:00Z');
  if ('error' in parsed) {
    console.error(parsed.error);
    process.exitCode = 1;
    return;
  }
  const { now } = parsed;
  console.log(JSON.stringify({ at: now.toISOString(), steps: await runLifecycle(now) }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    // A run writes audit entries (a domain turned off, a deletion's run) through the audit queue: close it too, and
    // the bypass client of the cross-clinic reads, or the process never exits.
    await closeAudit();
    await Promise.allSettled([prisma.$disconnect(), bypassDb.$disconnect()]);
    redis.disconnect();
  });
