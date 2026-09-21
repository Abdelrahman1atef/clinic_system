import { assertTestDatabase } from './env';

/** FR-024: the harness must never touch the development database. */
describe('test database isolation guard', () => {
  it('accepts a *_test database', () => {
    expect(assertTestDatabase('postgresql://u:p@localhost:5432/clinic_system_test?schema=public')).toContain('_test');
  });

  it('refuses the development database', () => {
    expect(() => assertTestDatabase('postgresql://u:p@localhost:5432/clinic_system?schema=public')).toThrow(/\*_test database/);
  });

  it('refuses a missing URL', () => {
    expect(() => assertTestDatabase(undefined)).toThrow(/DATABASE_URL is not set/);
  });
});
