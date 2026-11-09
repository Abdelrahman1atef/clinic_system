import fs from 'fs';
import path from 'path';
import { FUTURE_TOLERANCE_MS, isProductionRun, tickTime } from '../../src/cli/tick-time';

/**
 * Audit T3 / todo-later 666: a tick CLI's `--at` may replay the past anywhere, but production refuses a time ahead of the clock (a future run would renew
 * subscriptions, delete clinics or send reminders early). Every tick CLI takes its clock from `tickTime`, so the rule has one home.
 */
const NOW = new Date('2026-11-06T12:00:00Z');
const E = '2026-11-01T10:05:00Z';

describe('tickTime', () => {
  it('is the current time without --at', () => {
    expect(tickTime(undefined, E, NOW, true)).toEqual({ now: NOW });
    expect(tickTime(undefined, E, NOW, false)).toEqual({ now: NOW });
  });

  it('refuses text that is not a date, naming the example', () => {
    const out = tickTime('tomorrow', E, NOW, false);
    expect(out).toEqual({ error: `--at must be an ISO date and time, e.g. ${E} (got "tomorrow")` });
  });

  it('replays a past time in production and outside it', () => {
    for (const production of [true, false]) {
      const out = tickTime('2026-11-01T10:05:00Z', E, NOW, production);
      expect(out).toEqual({ now: new Date('2026-11-01T10:05:00Z') });
    }
  });

  it('refuses a future time in production, with the reason', () => {
    const out = tickTime('2026-11-07T12:00:00Z', E, NOW, true);
    expect(out).toHaveProperty('error');
    expect((out as { error: string }).error).toMatch(/in the future/);
    expect((out as { error: string }).error).toContain('2026-11-07T12:00:00.000Z');
  });

  it('allows a future time outside production (the rehearsals and tests move the clock)', () => {
    expect(tickTime('2026-12-01T01:40:00Z', E, NOW, false)).toEqual({ now: new Date('2026-12-01T01:40:00Z') });
  });

  it('tolerates a minute of clock skew in production, and not a second more', () => {
    const edge = new Date(NOW.getTime() + FUTURE_TOLERANCE_MS).toISOString();
    const over = new Date(NOW.getTime() + FUTURE_TOLERANCE_MS + 1000).toISOString();
    expect(tickTime(edge, E, NOW, true)).toHaveProperty('now');
    expect(tickTime(over, E, NOW, true)).toHaveProperty('error');
  });
});

describe('isProductionRun', () => {
  it('is production only for APP_ENV=production', () => {
    expect(isProductionRun({ APP_ENV: 'production', NODE_ENV: 'production' })).toBe(true);
    expect(isProductionRun({ APP_ENV: 'production', NODE_ENV: 'development' })).toBe(true);
    expect(isProductionRun({ APP_ENV: 'development', NODE_ENV: 'development' })).toBe(false);
  });

  it('is not production on the e2e / staging stack: APP_ENV=staging with NODE_ENV=production', () => {
    const vars = { APP_ENV: 'staging', NODE_ENV: 'production' } as const;
    expect(isProductionRun(vars)).toBe(false);
    // so that stack's tick CLIs accept the future --at its specs move the clock with, while production still refuses it
    expect(tickTime('2026-11-07T12:00:00Z', E, NOW, isProductionRun(vars))).toEqual({ now: new Date('2026-11-07T12:00:00Z') });
    expect(tickTime('2026-11-07T12:00:00Z', E, NOW, isProductionRun({ APP_ENV: 'production', NODE_ENV: 'production' }))).toHaveProperty('error');
  });
});

describe('every tick CLI takes its clock from tickTime', () => {
  const dir = path.resolve(__dirname, '../../src/cli');
  const files = fs.readdirSync(dir).filter((f) => /-tick\.ts$/.test(f));

  it('finds the six tick CLIs', () => {
    expect(files.sort()).toEqual(['billing-tick.ts', 'campaign-tick.ts', 'communication-tick.ts', 'einvoice-tick.ts', 'lifecycle-tick.ts', 'trials-tick.ts']);
  });

  it.each(files)('%s parses --at only through tickTime (no `new Date(at)` of its own) and imports it after dotenv', (file) => {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    expect(source).toMatch(/tickTime\(at, '/);
    expect(source).not.toMatch(/new Date\(at\)/);
    expect(source.indexOf('dotenv.config()')).toBeGreaterThan(-1);
    expect(source.indexOf("from './tick-time'")).toBeGreaterThan(source.indexOf('dotenv.config()'));
  });
});
