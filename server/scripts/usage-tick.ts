/**
 * 027: runs the daily usage computation by hand — `npx tsx scripts/usage-tick.ts --date 2026-10-11` computes that UTC
 * day for every organisation (default: yesterday), then exits. Safe to rerun (one row per organisation per day).
 */
import prisma from '../src/config/db';
import redis from '../src/config/redis';
import { computeDay, isoDay, parseDay, utcDay } from '../src/modules/usage/usage.service';

const main = async () => {
  const index = process.argv.indexOf('--date');
  const requested = index >= 0 ? process.argv[index + 1] : undefined;
  const date = requested ? parseDay(requested) : new Date(utcDay(new Date()).getTime() - 24 * 60 * 60 * 1000);
  if (!date) throw new Error('--date must be YYYY-MM-DD');
  const result = await computeDay(date);
  console.log(`usage ${isoDay(date)}: ${result.computed} computed, ${result.failed} failed`);
};

void main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
