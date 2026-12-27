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
  // 079 WP-04 T132-01 (multi-device): a pairing code is looked up by its hash before any clinic is known - the code is what says which clinic the
  // machine is joining - so the exchange cannot run as that clinic yet. Every other read and write in the module uses the ordinary client inside
  // the clinic's own context, and the lookup returns only the row's own fields.
  /^modules\/device\/device\.repository\.ts$/,

  /^modules\/[^/]+\/[^/]+\.queue\.ts$/,
  /^shared\/(jobs|bypass)\.ts$/,
  // 079 (#269): the database queue driver reads `pgboss.job` - the counts a health screen shows, and the dead-letter set - through the bypass client, because one
  // worker drains every clinic's jobs and there is no tenant to scope the queue to. The module header states that connection and the guard that keeps it inside
  // the `pgboss` schema; #279 is the end state that makes this entry unnecessary, a dedicated `app_queue` role with DML on `pgboss.*` and nothing else.
  // **The whole of that justification is `schema: 'pgboss'` in the driver's `PgBoss` construction** - pg-boss's own statements stay inside that schema only
  // because of that line, and the guard in `queue-statement-source.test.ts` reads the driver, not pg-boss. If the line is removed, or made configurable so a
  // deployment can point the queue at another schema, this entry stops being a narrow permission and becomes a blank cheque: reopen it with that change.
  /^shared\/queue\.pg\.ts$/,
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
