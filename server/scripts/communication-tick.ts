import dotenv from 'dotenv';

dotenv.config();

// Imported after dotenv so the shared Prisma client, Redis and env validation see the .env values.
import prisma from '../src/config/db';
import redis from '../src/config/redis';
import { closeMessages } from '../src/modules/message/message.queue';
import { runTick } from '../src/modules/communication/communication.triggers';

/**
 * 023 quickstart (research R5): runs one communication tick at a given moment — the automatic messages that would be
 * created then (confirmations, reminders, payment and follow-up messages) are created and handed to the send queue,
 * which the running server's worker sends. Running it twice at the same moment creates nothing more (SC-002).
 *
 *   npx tsx scripts/communication-tick.ts --at "2026-10-09T10:00:00+03:00"
 *   npx tsx scripts/communication-tick.ts            (now)
 */
const argument = (name: string): string | undefined => {
  const inline = process.argv.find((a) => a.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

async function main() {
  const at = argument('--at');
  const now = at ? new Date(at) : new Date();
  if (Number.isNaN(now.getTime())) {
    console.error(`--at must be an ISO date and time, e.g. 2026-10-09T10:00:00+03:00 (got "${at}")`);
    process.exitCode = 1;
    return;
  }
  const result = await runTick(now);
  console.log(JSON.stringify({ at: now.toISOString(), ...result }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeMessages();
    await prisma.$disconnect();
    redis.disconnect();
  });
