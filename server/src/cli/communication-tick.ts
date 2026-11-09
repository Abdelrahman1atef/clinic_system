import dotenv from 'dotenv';

dotenv.config();

// Imported after dotenv so the shared Prisma client, Redis and env validation see the .env values.
import { tickTime } from './tick-time';
import prisma from '../config/db';
import redis from '../config/redis';
import { closeMessages } from '../modules/message/message.queue';
import { runTick } from '../modules/communication/communication.triggers';

/**
 * 023 quickstart (research R5), moved into src/cli (026 R21 — compiled into the API image as `dist/cli/
 * communication-tick.js`; `scripts/communication-tick.ts` stays as a thin wrapper for local `tsx` use): runs one
 * communication tick at a given moment — the automatic messages that would be created then (confirmations,
 * reminders, payment and follow-up messages) are created and handed to the send queue, which the running server's
 * worker sends. Running it twice at the same moment creates nothing more (SC-002).
 *
 *   npx tsx src/cli/communication-tick.ts --at "2026-10-09T10:00:00+03:00"
 *   npx tsx src/cli/communication-tick.ts            (now)
 *   node dist/cli/communication-tick.js --at "2026-10-09T10:00:00+03:00"   (production image)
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
