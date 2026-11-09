import dotenv from 'dotenv';

dotenv.config();

// Imported after dotenv so the shared Prisma client, Redis and env validation see the .env values.
import { tickTime } from './tick-time';
import prisma from '../config/db';
import redis from '../config/redis';
import { closeMessages } from '../modules/message/message.queue';
import { closeAudit } from '../modules/audit/audit.queue';
import { runCampaignTick } from '../modules/campaign/campaign.runner';

/**
 * 024 quickstart (research R9), moved into src/cli (026 R21 — compiled into the API image as `dist/cli/
 * campaign-tick.js`; `scripts/campaign-tick.ts` stays as a thin wrapper for local `tsx` use): runs one campaign
 * tick at a given moment — the campaigns due then start (inside the organisation's marketing window), up to
 * CAMPAIGN_RATE_PER_MINUTE recipients per organisation are released as messages handed to the send queue (which
 * the running server's worker sends), and campaigns with nothing pending complete. Running it twice at the same
 * moment writes no message twice (SC-003).
 *
 *   npx tsx src/cli/campaign-tick.ts --at "2026-10-09T10:00:00+03:00"
 *   npx tsx src/cli/campaign-tick.ts --at "2026-10-09T10:00:00+03:00" --rate 5
 *   npx tsx src/cli/campaign-tick.ts            (now)
 *   node dist/cli/campaign-tick.js --at "2026-10-09T10:00:00+03:00"   (production image)
 */
const argument = (name: string): string | undefined => {
  const inline = process.argv.find((a) => a.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

async function main() {
  const at = argument('--at');
  const parsed = tickTime(at, '2026-10-09T10:00:00+03:00');
  if ('error' in parsed) {
    console.error(parsed.error);
    process.exitCode = 1;
    return;
  }
  const { now } = parsed;
  const rateArg = argument('--rate');
  const rate = rateArg === undefined ? undefined : Number(rateArg);
  if (rate !== undefined && (!Number.isInteger(rate) || rate < 0)) {
    console.error(`--rate must be a whole number (got "${rateArg}")`);
    process.exitCode = 1;
    return;
  }
  const result = await runCampaignTick(now, rate === undefined ? {} : { rate });
  console.log(JSON.stringify({ at: now.toISOString(), ...result }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeMessages();
    await closeAudit();
    await prisma.$disconnect();
    redis.disconnect();
  });
