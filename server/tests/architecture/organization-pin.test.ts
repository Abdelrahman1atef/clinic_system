import fs from 'fs';
import path from 'path';

/**
 * 079 WP-13 T082-02: the row-level security pin, which is what actually isolates one clinic from another.
 *
 * The isolation cases in `tests/reports/isolation.test.ts` assert that no report answer crosses clinics - and they stay green when the
 * organisation filter is deleted from a query, because `patients` is row-level-secured with `FORCE` and the database refuses another
 * clinic's rows. So the boundary is not the query: it is `app.organization_id` being pinned on every request transaction
 * (`config/db.ts`), with the value taken from the request context rather than from a parameter a caller could set.
 *
 * That is the thing that can regress, and it regresses quietly: a module that constructs its own `PrismaClient` runs outside the pin
 * and reads the whole table, and no isolation case would notice. This case is the one that notices. It reds when:
 *
 *  - a second client is constructed anywhere in the application source (the CLIs are exempt by path: they are operator tools that
 *    run outside a request, and several deliberately connect with their own URL);
 *  - the pin stops taking its value from `currentOrganizationId()`, which is what makes the organisation the request's rather than
 *    the caller's to choose.
 *
 * What it does not prove: that the pin is reached at runtime for every route - it proves there is one place that could set it and
 * that it is the request context's value. The isolation cases cover the behaviour.
 */
const SRC = path.resolve(__dirname, '../../src');

/** Every `.ts` file under `src`, minus the operator CLIs and the generated Prisma client. */
const sources = (dir = SRC): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'cli' ? [] : sources(full);
    return entry.isFile() && entry.name.endsWith('.ts') ? [full] : [];
  });

const relative = (file: string) => path.relative(SRC, file).replace(/\\/g, '/');

describe('the organisation pin (WP-13 T082-02)', () => {
  it('constructs no Prisma client outside the three config files, one of which is the audited bypass', () => {
    const clients = sources().filter((file) => /new PrismaClient\(/.test(fs.readFileSync(file, 'utf8'))).map(relative).sort();

    // Three, and each for a stated reason: the application client that pins the organisation, the audited bypass that deliberately
    // does not, and the session store, which is on its own URL and holds no tenant data. A fourth - anywhere under modules, shared or
    // middleware - runs outside the transaction that pins the organisation, so its queries are not filtered by the row-level policies
    // and no report case would see it. That is the mistake this line exists to catch.
    expect(clients).toEqual(['config/db-bypass.ts', 'config/db.ts', 'config/session-store-db.ts']);
  });

  it('pins the organisation from the request context, inside the transaction, before the caller\'s queries', () => {
    const source = fs.readFileSync(path.join(SRC, 'config/db.ts'), 'utf8');

    // The `$transaction` branch on its own, not the file. The file holds a second `set_config` - `SET_ORGANIZATION`, which runs one
    // statement outside a transaction - and matching that one made this case pass while the in-transaction pin was deleted: a guard
    // that is green for a reason other than the one it claims. Scoped to the branch, deleting the pin reds it.
    const start = source.indexOf("if (property === '$transaction') {");
    const end = source.indexOf('const value = Reflect.get(target, property, receiver);');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const branch = source.slice(start, end);

    // The value comes from the request's own context...
    expect(branch).toContain('const organizationId = currentOrganizationId();');
    // ...and is set inside the transaction, before the caller's queries run.
    const pinned = branch.indexOf("set_config('app.organization_id', ${organizationId}");
    const ran = branch.indexOf('(input as (client: Prisma.TransactionClient) => Promise<unknown>)(tx)');
    expect(pinned).toBeGreaterThan(-1);
    expect(ran).toBeGreaterThan(pinned);
  });
});
