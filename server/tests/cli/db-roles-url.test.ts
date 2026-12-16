import { ownerConnectionUrl } from '../../src/cli/db-roles';

/**
 * The shipped `server/.env.example` writes the database URLs as templates over the `DB_*` parts, and `config/env.ts` expands
 * them for the server. `npm run db:roles` read the same variable raw, so a fresh clone got
 * "Error parsing connection string: invalid port number in database URL" before the API could start. This is the case that
 * would have caught it: the template, expanded, with the port no longer literal.
 */
const TEMPLATE = {
  DB_HOST: 'localhost',
  DB_PORT: '5433',
  DB_NAME: 'clinic_system',
  DB_USER: 'postgres',
  DB_PASSWORD: 'owner-secret',
  DB_APP_PASSWORD: 'clinic_app',
  DB_BYPASS_PASSWORD: 'clinic_bypass',
  DATABASE_URL: 'postgresql://clinic_app:${DB_APP_PASSWORD}@${DB_HOST}:${DB_PORT}/${DB_NAME}?schema=public',
  DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:${DB_BYPASS_PASSWORD}@${DB_HOST}:${DB_PORT}/${DB_NAME}?schema=public',
  DATABASE_MIGRATION_URL: 'postgresql://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/${DB_NAME}?schema=public',
} as unknown as NodeJS.ProcessEnv;

describe('db:roles resolves the owner connection the way the server does', () => {
  it('expands the shipped template before Prisma sees it', () => {
    const url = ownerConnectionUrl([], { ...TEMPLATE });
    expect(url).toBe('postgresql://postgres:owner-secret@localhost:5433/clinic_system?schema=public');
    expect(url).not.toContain('${');
    // The port is the part the raw value broke on: `${DB_PORT}` reached Prisma and it answered "invalid port number".
    expect(url).toContain(':5433/');
  });

  it('expands a --url value too, and prefers it to the environment', () => {
    const url = ownerConnectionUrl(['node', 'db-roles', '--url', 'postgresql://${DB_USER}@${DB_HOST}:${DB_PORT}/${DB_NAME}'], { ...TEMPLATE });
    expect(url).toBe('postgresql://postgres@localhost:5433/clinic_system');
  });

  it('still refuses when there is no connection to make', () => {
    expect(() => ownerConnectionUrl([], {} as NodeJS.ProcessEnv)).toThrow(/DATABASE_MIGRATION_URL \(or --url\) is required/);
  });

  it('leaves an unknown reference visible rather than emptying it', () => {
    // A typo stays in the error instead of becoming an empty password nobody notices. The typo sits in the template itself:
    // an unknown name inside a value that is already substituted is never examined (one pass), so that shape would assert
    // nothing about how an unknown name is handled.
    const url = ownerConnectionUrl([], {
      ...TEMPLATE,
      DATABASE_MIGRATION_URL: 'postgresql://${DB_USER}:${DB_PASSWORDD}@${DB_HOST}:${DB_PORT}/${DB_NAME}',
    } as unknown as NodeJS.ProcessEnv);
    expect(url).toBe('postgresql://postgres:${DB_PASSWORDD}@localhost:5433/clinic_system');
    expect(url).toContain('${DB_PASSWORDD}');
  });
});
