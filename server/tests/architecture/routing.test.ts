import fs from 'fs';
import path from 'path';

/**
 * Audit 2026-10-19 (AUD-01/02/03): every route matches only as declared. Express matches paths case-insensitively by
 * default, and the audit planner, the platform audit and the support-session deny list read the path as written — a
 * mixed-case path once reached its handler unaudited and past the deny list. So the app enables case-sensitive
 * routing before its first `app.use`, and every router is created with `caseSensitive: true`.
 */
const srcDir = path.resolve(__dirname, '../../src');

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : entry.name.endsWith('.ts') ? [full] : [];
  });

describe('case-sensitive routing', () => {
  it('creates every router with caseSensitive: true', () => {
    const offenders: string[] = [];
    for (const file of files(srcDir)) {
      const text = fs.readFileSync(file, 'utf8');
      // `Router(` not preceded by an identifier character (so `buildRouter()` is not a router creation).
      for (const match of text.matchAll(/(?<![\w$])Router\(([^)]*)\)/g)) {
        if (!/caseSensitive:\s*true/.test(match[1])) offenders.push(`${path.relative(srcDir, file)}: ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('enables case-sensitive routing on the app before its first app.use', () => {
    const text = fs.readFileSync(path.join(srcDir, 'app.ts'), 'utf8');
    const setting = text.indexOf("app.set('case sensitive routing', true)");
    const firstUse = text.indexOf('app.use(');
    expect(setting).toBeGreaterThan(-1);
    expect(setting).toBeLessThan(firstUse);
  });
});
