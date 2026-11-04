import fs from 'fs';
import path from 'path';

/**
 * 028 US1 (research R1, constitution 1.4.0): the bypass client (`config/db-bypass`, `shared/bypass`) skips row-level
 * security, so only an allow-list of callers may import it — platform realm, usage, provisioning and sign-in look-ups,
 * webhook routing, job fan-out, the queues' owner look-ups, and scripts / CLIs. A new importer fails here and must be
 * reviewed. A second rule forbids the array form of `$transaction` (its statements could not carry the organisation).
 */
const srcDir = path.resolve(__dirname, '../../src');

const ALLOWED: RegExp[] = [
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
  /^modules\/[^/]+\/[^/]+\.queue\.ts$/,
  /^shared\/(jobs|bypass)\.ts$/,
  /^config\//,
  /^cli\//,
  /^server\.ts$/,
];

const sourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(full) : entry.name.endsWith('.ts') ? [full] : [];
  });

const relative = (file: string): string => path.relative(srcDir, file).split(path.sep).join('/');

describe('bypass client usage (constitution 1.4.0)', () => {
  it('is imported only from the allow-list', () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => /from\s+['"][^'"]*(config\/db-bypass|shared\/bypass)['"]/.test(fs.readFileSync(file, 'utf8')))
      .map(relative)
      .filter((file) => !ALLOWED.some((rule) => rule.test(file)));
    expect(offenders).toEqual([]);
  });

  it('never uses the array form of $transaction in src/', () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => /\$transaction\(\s*(\[|[\w.]+\.map\()/.test(fs.readFileSync(file, 'utf8')))
      .map(relative)
      // config/db.ts runs Prisma's own [set_config, query] batch inside the extension — the one sanctioned use.
      .filter((file) => file !== 'config/db.ts');
    expect(offenders).toEqual([]);
  });
});
