import { devClockOffset, installDevClock, setDevClockOffset, uninstallDevClock } from '../../src/shared/dev-clock';

const RealDate = globalThis.Date;
const DAY = 86_400_000;

describe('dev clock — Date proxy', () => {
  afterEach(() => uninstallDevClock());

  it('shifts new Date() and Date.now() by the offset', () => {
    installDevClock(DAY);
    const before = RealDate.now();
    expect(Date.now() - before).toBeGreaterThanOrEqual(DAY);
    expect(Date.now() - before).toBeLessThan(DAY + 5_000);
    expect(new Date().getTime() - before).toBeGreaterThanOrEqual(DAY);
  });

  it('leaves every constructor form with arguments as the real one', () => {
    installDevClock(DAY);
    expect(new Date(0).getTime()).toBe(0);
    expect(new Date('2026-01-02T03:04:05Z').toISOString()).toBe('2026-01-02T03:04:05.000Z');
    expect(new Date(2026, 0, 2).getFullYear()).toBe(2026);
    expect(Date.UTC(2026, 0, 1)).toBe(RealDate.UTC(2026, 0, 1));
    expect(Date.parse('2026-01-01T00:00:00Z')).toBe(RealDate.parse('2026-01-01T00:00:00Z'));
  });

  it('keeps instanceof and subclassing working', () => {
    installDevClock(DAY);
    expect(new Date() instanceof Date).toBe(true);
    expect(new RealDate() instanceof Date).toBe(true);
    class Sub extends Date {}
    const sub = new Sub(0);
    expect(sub instanceof Sub).toBe(true);
    expect(sub.getTime()).toBe(0);
  });

  it('Date() called as a function returns the shifted string', () => {
    installDevClock(-DAY);
    const text = (Date as unknown as () => string)();
    expect(typeof text).toBe('string');
    const expected = new RealDate(RealDate.now() - DAY).getTime();
    expect(Math.abs(RealDate.parse(text) - expected)).toBeLessThan(5_000);
  });

  it('setDevClockOffset moves it and devClockOffset reads it', () => {
    installDevClock(0);
    setDevClockOffset(2 * DAY);
    expect(devClockOffset()).toBe(2 * DAY);
    // The real clock is read first, then the shifted one: the proxy answers real time plus the offset, so the difference can only be
    // the offset or more. Read the other way round, the real clock is a millisecond later than the shifted answer was computed from and
    // the difference comes out 172799999 against a 172800000 expectation - which is the race this assertion had, not a fault in the proxy
    // (it was red on master at 06:31 UTC on exactly that one millisecond).
    const realBefore = RealDate.now();
    expect(Date.now() - realBefore).toBeGreaterThanOrEqual(2 * DAY);
  });

  it('uninstall restores the real constructor', () => {
    installDevClock(DAY);
    expect(globalThis.Date).not.toBe(RealDate);
    uninstallDevClock();
    expect(globalThis.Date).toBe(RealDate);
    expect(devClockOffset()).toBe(0);
  });

  it('installing twice does not stack proxies', () => {
    installDevClock(DAY);
    installDevClock(DAY);
    expect(Date.now() - RealDate.now()).toBeLessThan(DAY + 5_000);
  });
});
