import fs from 'fs';
import path from 'path';

const srcDir = path.resolve(__dirname, '../../src');
const modulesDir = path.join(srcDir, 'modules');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
  });

const rel = (file: string) => path.relative(srcDir, file).replace(/\\/g, '/');

/** Files allowed to touch Prisma directly (constitution VI, FR-012/FR-013). */
const PRISMA_ALLOWED = [
  /^config\/db(-bypass)?\.ts$/, // 028: the application client and the audited bypass client
  /^config\/session-store-db\.ts$/, // 079: the session and rate-limit stores' own connection - a second, narrower client (the `app_session_store` role), never the application one
  /^server\.ts$/, // bootstrap: $connect()
  /^modules\/[^/]+\/[^/]+\.repository\.ts$/,
  /^modules\/auth\/session-store\.pg\.ts$/, // 079: the local session store's SQL layer - tagged templates on the store's own connection (`config/session-store-db.ts`), the shape a repository has, and the one file allowed to speak to that table
  /^modules\/platform-auth\/session-store\.pg\.ts$/, // 079 (#267): the platform realm's equivalent - the same store, the same connection, the same shape
  /^modules\/[^/]+\/[^/]+\.constants\.ts$/, // enum value arrays
  /^middleware\/error\.middleware\.ts$/, // Prisma error classes
  /^shared\/sequence\.ts$/, // shared numbering helper (spec §7/§9) — a thin repository-shaped wrapper
  /^shared\/rate-limit\.pg\.ts$/, // 079: the limiter's SQL layer - tagged templates on the store's own connection (`config/session-store-db.ts`), the one file allowed to speak to that table
  /^shared\/tenant-tx\.ts$/, // 027 (FR-044): the transaction-local organisation setting for 028's row-level security — one $transaction wrapper
  /^shared\/health\.ts$/, // 026 (FR-017): calls config/db.ts's `pingDatabase()` only — never a Prisma value itself
  /^shared\/tenant-tables\.ts$/, // 034 (R2): reads the schema's own metadata (`Prisma.dmmf`) to classify tables — no query
  /^shared\/external-operations\.ts$/, // T041 (079 WP-21): the one shared owner of the external-operation record - a repository-shaped state machine over `external_operation` and its event log, which runs inside a caller's transaction when it has one and opens its own (`db.$transaction`) when it does not
  /^shared\/installation-state\/[^/]+\.repository\.ts$/, // T039-01 (079 WP-05): the installation's recovery state and session epoch, one row read by the auth middleware
  /^shared\/installation-identity\/[^/]+\.repository\.ts$/, // T031-02 (079 WP-04): the installation's identity row - one row, read and written by the mint and by the registration that follows it
  /^cli\/recovery-(arm|activate)\.ts$/, // T039-01: standalone CLI entry points, $disconnect() on exit, same as server.ts
  /^cli\/custody-record\.ts$/, // T038-02 (079 WP-05): standalone CLI entry point - the only writer of the custody record, $disconnect() on exit
  /^cli\/installation-mint\.ts$/, // T031-02 (079 WP-04): standalone CLI entry point - mints the installation's identity once, $disconnect() on exit, same as bootstrap.ts
  /^cli\/(communication|campaign|trials|billing|lifecycle|einvoice)-tick\.ts$/, // 026 (R21), 032, 034: standalone CLI entry points — $disconnect() on exit, same as server.ts
  /^cli\/(platform-(bootstrap|reset-factor)|rewrap-secrets)\.ts$/, // 027 (R5): standalone CLI entry points — $disconnect() on exit, same as bootstrap.ts
  /^cli\/(db-roles|rls-check|identity-check)\.ts$/, // 035 (R8): identity-check reads counts the same way; 028 (R1): creates the application roles through the owner connection (its own PrismaClient) — a standalone CLI entry point
  /^cli\/bootstrap\.ts$/, // 026 (R10): standalone CLI entry point — $disconnect() on exit, same as server.ts
  /^cli\/appoint-owner\.ts$/, // #920/#743: standalone CLI entry point — it reads the clinic through `withBypass` and writes through the user and role repositories, and takes the client for one reason: `$disconnect()` on exit, the same as bootstrap.ts
  /^cli\/licence-status\.ts$/, // 079 (licence): standalone CLI entry point the update gate calls. Its reads go through config/db like everything else; it holds a client of its own only to close one, because config/db exports no way to disconnect the pool and a CLI that leaves it open never exits
  /^cli\/verify-restore\.ts$/, // 026 (R20): the restore-drill CLI reads table counts and storage keys through config/db.ts's repository-free helpers
  /^cli\/cutover-run\.ts$/, // 079 (T122-05): standalone CLI entry point - the cutover runner's only caller in the tree, argument parsing and an exit code around one service call
  /^cli\/cutover-drill-fixture\.ts$/, // 079 (T122-05): standalone CLI entry point for the rollback drill - it seeds one organisation through the real services so the drill has a book to cut over; nothing in the application calls it
  /^cli\/(backfill-invoice-attribution|invoice-attribution-check|backfill-care-episodes|care-episode-backfill-check|backfill-stock-allocations)\.ts$/, // 079: operator-invoked, resumable data backfill and read-only parity verifier, not request-path business logic; #870 adds the one-off placement of stock that predates T101-01 on the branch's default shelf
  /^cli\/db-snapshot\.ts$/, // 068 (MVP v1.67 P58): standalone owner-only dev database copy, no application client or services
  /^cli\/demo-clinic\.ts$/, // 026 (R30): standalone CLI entry point — builds through the real services, but `--reset`'s cross-module cascade
  // delete and the calendar-day backdate of an already-created story (bookings cannot be made in the past, spec §8 rule 1) are generic
  // enough that no one module's repository owns them; $disconnect() on exit, same as bootstrap.ts.
];

describe('layering (constitution VI)', () => {
  it('imports Prisma values only from approved layers; request-scoped transaction helpers may be imported by controllers', () => {
    const offenders: string[] = [];
    for (const file of walk(srcDir)) {
      const relative = rel(file);
      if (PRISMA_ALLOWED.some((re) => re.test(relative))) continue;
      // `import type … from '@prisma/client'` is erased at compile time — no runtime access.
      const content = fs.readFileSync(file, 'utf8').replace(/import type [^;]+;/g, '');
      const dbImports = [...content.matchAll(/import\s+([^'";]+?)\s+from\s+['"](?:\.\.\/)+config\/db['"]/g)]
        .map((match) => match[1].replace(/\s/g, ''));
      const unauthorizedDbImport = dbImports.some((bindings) => bindings !== '{withRequestOrganization}');
      if (unauthorizedDbImport || /from ['"]@prisma\/client['"]/.test(content)) {
        offenders.push(relative);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('gives every module the five mandated layers', () => {
    const missing: string[] = [];
    for (const module of fs.readdirSync(modulesDir)) {
      for (const layer of ['routes', 'controller', 'service', 'repository', 'validator']) {
        if (!fs.existsSync(path.join(modulesDir, module, `${module}.${layer}.ts`))) missing.push(`${module}.${layer}.ts`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('keeps business logic out of controllers (no Prisma, no bcrypt, no jwt)', () => {
    // By the name the file binds, not by the name the client usually has (#908). `import { bypassDb as owner }` then `owner.user.findMany` walked
    // past the two-name list this used to be - and aliasing became the natural way to write it once the bypass module lost its default export.
    const sanctioned = new Set(['withRequestOrganization']);
    const clientNames = (content: string): string[] => {
      const names: string[] = [];
      for (const match of content.matchAll(/import\s+([^;]+?)\s+from\s*['"][^'"]*config\/(?:db|db-bypass)['"]/g)) {
        const clause = match[1].trim();
        if (!clause.startsWith('{')) {
          const def = /^([A-Za-z_$][\w$]*)/.exec(clause);
          if (def) names.push(def[1]);
        }
        const braces = /\{([^}]*)\}/.exec(clause);
        if (braces) {
          for (const part of braces[1].split(',').map((piece) => piece.trim()).filter(Boolean)) {
            names.push(part.includes(' as ') ? part.split(' as ')[1].trim() : part);
          }
        }
      }
      return names.filter((name) => !sanctioned.has(name));
    };
    const offenders: string[] = [];
    for (const file of walk(modulesDir).filter((f) => f.endsWith('.controller.ts'))) {
      const content = fs.readFileSync(file, 'utf8');
      const reaches = clientNames(content).some((name) => new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}\\.`).test(content));
      if (reaches || /bcrypt|jsonwebtoken|(?:bypass)?[Pp]risma\./.test(content)) offenders.push(rel(file));
    }
    expect(offenders).toEqual([]);
  });
});
