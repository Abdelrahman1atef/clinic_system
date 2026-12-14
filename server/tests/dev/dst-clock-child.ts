/**
 * Fixture for the daylight-saving case in dev-clock.test.ts, run as a child process with TZ in its environment.
 *
 * Why a child: the Jest node environment hands each test file a copied `process.env`, so a test that assigns
 * `process.env.TZ` never reaches the runtime's zone and the case silently measures whatever zone the machine happens to
 * be in. A child process started with TZ in its environment is the only way a Jest test can choose the zone the runtime
 * honours. It calls the real `setClockDate`, so nothing here re-implements the arithmetic.
 *
 * Prints one JSON line: the offset, and where the pinned instant lands in the child's zone.
 */
import { setClockDate } from '../../src/modules/dev/dev.clock';

/** 2026-11-09 23:30 America/New_York, standard time. */
const REAL_NOW = new Date(Date.parse('2026-11-10T04:30:00Z'));

const localDay = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const main = async () => {
  const state = await setClockDate('2030-05-17', REAL_NOW);
  const shifted = new Date(REAL_NOW.getTime() + state.offset_ms);
  process.stdout.write(`${JSON.stringify({
    offset_ms: state.offset_ms,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    shifted_day: localDay(shifted),
    shifted_hours: shifted.getHours(),
    shifted_minutes: shifted.getMinutes(),
  })}\n`);
  process.exit(0);
};

main().catch((err: unknown) => {
  process.stderr.write(`${(err as Error).message}\n`);
  process.exit(1);
});
