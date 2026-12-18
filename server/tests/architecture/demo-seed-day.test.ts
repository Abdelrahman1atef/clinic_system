import fs from 'node:fs';
import path from 'node:path';

/**
 * The seed's day is only right if the call site uses it. `storyDays` returning a correct pair proves nothing on its own:
 * put the UTC computation back in `demo-clinic.ts` and the unit test stays green, because the seed would no longer call
 * `storyDays` at all. These two assertions are what make a revert fail, which is what the route-sweep failure needs:
 * the seed took its day from UTC for months and nothing said so.
 */
const source = fs.readFileSync(path.resolve(__dirname, '../../src/cli/demo-clinic.ts'), 'utf8');

describe('the demo seed takes its day from the clinic, not from UTC', () => {
  it('derives its day through storyDays with the organisation timezone', () => {
    // `now()` is the seed's own clock (the command's `new Date()`, a test's pinned instant); the day still comes from
    // `storyDays` with the organisation's zone, which is what this guards. A revert to the UTC computation fails it.
    expect(source).toMatch(/storyDays\(\s*(?:new Date\(\)|now\(\))\s*,\s*timezone\s*\)/);
    expect(source).toMatch(/select:\s*\{\s*timezone:\s*true\s*\}/);
  });

  it('never computes a day by slicing a UTC timestamp', () => {
    expect(source).not.toMatch(/toISOString\(\)\s*\.slice\(0,\s*10\)/);
  });
});
