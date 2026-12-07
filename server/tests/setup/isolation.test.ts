import { assertTestDatabase, assertTestDbRolePassword } from './env';

/** FR-024: the harness must never touch the development database. */
describe('test database isolation guard', () => {
  it('accepts a *_test database', () => {
    expect(assertTestDatabase('postgresql://u:p@localhost:5434/clinic_078_accounting_wt_test?schema=public')).toContain('_test');
  });

  it('refuses the development database', () => {
    expect(() => assertTestDatabase('postgresql://u:p@localhost:5434/clinic_system?schema=public')).toThrow(/clinic_078_accounting_/);
  });

  it('refuses a missing URL', () => {
    expect(() => assertTestDatabase(undefined)).toThrow(/TEST_DATABASE_URL is required/);
  });

  it('refuses development and production ports even for a test-named database', () => {
    expect(() => assertTestDatabase('postgresql://u:p@localhost:5433/clinic_078_accounting_wt_test')).toThrow(/port 5434/);
    expect(() => assertTestDatabase('postgresql://u:p@example.com:5434/clinic_078_accounting_wt_test')).toThrow(/loopback/);
  });

  it('requires explicit test role credentials instead of using a fallback', () => {
    expect(() => assertTestDbRolePassword(undefined)).toThrow(/required/);
    expect(assertTestDbRolePassword('one-run-test-password')).toBe('one-run-test-password');
  });
});
