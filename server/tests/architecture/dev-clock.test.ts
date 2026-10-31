import fs from 'fs';
import path from 'path';

const root = path.resolve(__dirname, '../..');
const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe('dev clock — architecture', () => {
  it('installDevClock is imported only by server.ts and the dev module', () => {
    const offenders = walk(path.join(root, 'src'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith(path.join('shared', 'dev-clock.ts')))
      .filter((f) => /installDevClock/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f).replace(/\\/g, '/'))
      .filter((f) => f !== 'src/server.ts' && !f.startsWith('src/modules/dev/'));
    expect(offenders).toEqual([]);
  });

  it('env.ts defaults the flag to false', () => {
    expect(fs.readFileSync(path.join(root, 'src/config/env.ts'), 'utf8')).toMatch(/DEV_TIME_TRAVEL:\s*flag\('DEV_TIME_TRAVEL',\s*false\)/);
  });

  it.each(['.env.example', '../deploy/env.production.example'])('%s lists DEV_TIME_TRAVEL=false', (file) => {
    expect(fs.readFileSync(path.join(root, file), 'utf8')).toMatch(/^DEV_TIME_TRAVEL=false$/m);
  });
});
