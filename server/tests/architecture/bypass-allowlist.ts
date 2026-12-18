import fs from 'fs';
import path from 'path';

/**
 * 028 US1 (research R1, constitution 1.4.0) + C1-09: the one list of files that may import the bypass client (`config/db-bypass`,
 * `shared/bypass`), shared by `bypass-usage.test.ts` (who imports it) and `bypass-transitive.test.ts` (who reaches it through those files).
 */
export const srcDir = path.resolve(__dirname, '../../src');

export const ALLOWED: RegExp[] = [
  /^modules\/platform-[^/]+\//,
  /^modules\/usage\//,
  /^modules\/lead\//,
  /^modules\/specialty\//,
  /^modules\/plan\//,
  /^modules\/announcement\//,
  /^modules\/feature-flag\//,
  /^modules\/entitlement\//,
  /^modules\/trial\//,
  /^modules\/support-session\//,
  /^modules\/limit\//,
  /^modules\/auth\/auth\.repository\.ts$/,
  // 079: the local profile keeps sessions in the database, and a session is resolved before any clinic is known - the same reason the sign-in look-ups are here.
  // Scoped to statements, not to the file: `session-store-sql.test.ts` fails if any statement in it is narrowed by anything other than the primary key or
  // `user_id`, so a future query on this connection cannot quietly read across clinics.
  /^modules\/auth\/session-store\.pg\.ts$/,
  // 035 (research R3/R13): a person's sign-in spans clinics and is read before any clinic is known.
  /^modules\/identity\/identity\.repository\.ts$/,
  // The development-only quick sign-in looks accounts up before any clinic is known, as the typed sign-in does.
  /^modules\/dev\/dev\.repository\.ts$/,
  /^modules\/channel\/channel\.repository\.ts$/,
  // 063: master-key rotation reads and re-wraps every clinic's sealed e-invoicing boxes (cli/rewrap-secrets.ts, the start-up key check).
  /^modules\/clinic-einvoice\/clinic-einvoice\.repository\.ts$/,
  // 063 hardening: the clinic's own deletion removes signed e-invoice documents, which the application role may not delete.
  /^modules\/tenant-deletion\/tenant-deletion\.repository\.ts$/,
  // B4 (audit SEC-07): the permission catalogue is global; its boot sync is the only writer and runs as the bypass role, so the
  // application role can be limited to reading it.
  /^modules\/permission\/permission\.repository\.ts$/,
  // 032: a gateway callback finds its payment's clinic before it can act as that clinic.
  /^modules\/billing-webhook\/billing-webhook\.repository\.ts$/,
  /^modules\/[^/]+\/[^/]+\.queue\.ts$/,
  /^shared\/(jobs|bypass)\.ts$/,
  /^config\//,
  /^cli\//,
  /^server\.ts$/,
];

export const isAllowed = (file: string): boolean => ALLOWED.some((rule) => rule.test(file));

export const sourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(full) : entry.name.endsWith('.ts') ? [full] : [];
  });

export const relative = (file: string): string => path.relative(srcDir, file).split(path.sep).join('/');

/** The module specifiers a file imports, exports from, `import()`s or `require()`s - the ways a file can reach another. */
export const specifiersOf = (text: string): { specifier: string; kind: 'static' | 'dynamic' | 'require'; clause: string }[] => {
  const found: { specifier: string; kind: 'static' | 'dynamic' | 'require'; clause: string }[] = [];
  const pattern =
    /(?:import|export)\s+(?:type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/gs;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match[2]) found.push({ specifier: match[2], kind: 'static', clause: match[1].replace(/\s+/g, ' ').trim() });
    else if (match[3]) found.push({ specifier: match[3], kind: 'dynamic', clause: '' });
    else if (match[4]) found.push({ specifier: match[4], kind: 'require', clause: '' });
    else if (match[5]) found.push({ specifier: match[5], kind: 'static', clause: '' });
  }
  return found;
};
