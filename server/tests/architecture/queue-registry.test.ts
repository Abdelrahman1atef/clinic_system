import fs from 'fs';
import path from 'path';
import { REGISTERED_QUEUES } from '../../src/shared/queue';

/** Finish plan D2 (audit C7-30): every queue the code creates is registered, so a failed job is visible in the console and the heartbeat. */
const srcDir = path.resolve(__dirname, '../../src');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));

describe('queue registry', () => {
  it('lists every base name passed to queueName()', () => {
    const used = new Set<string>();
    for (const file of files(srcDir)) {
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/queueName\(\s*'([a-z][a-z-]*)'\s*\)/g)) used.add(m[1]);
    }
    const missing = [...used].filter((name) => !(REGISTERED_QUEUES as readonly string[]).includes(name));
    expect({ missing }).toEqual({ missing: [] });
    expect(used.size).toBeGreaterThan(8);
  });
});
