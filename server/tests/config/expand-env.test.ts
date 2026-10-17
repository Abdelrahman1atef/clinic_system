import { expandEnvVars, expandReferences } from '../../src/config/expand-env';

describe('expandReferences', () => {
  it('fills ${NAME} references from the source', () => {
    const source = { DB_USER: 'u', DB_PORT: '5433' };
    expect(expandReferences('postgresql://${DB_USER}@h:${DB_PORT}/d', source)).toBe('postgresql://u@h:5433/d');
  });

  it('leaves an unknown name as written', () => {
    expect(expandReferences('a-${MISSING}-b', {})).toBe('a-${MISSING}-b');
  });
});

describe('expandEnvVars', () => {
  it('expands the listed names in place and ignores unset ones', () => {
    const source: NodeJS.ProcessEnv = {
      DB_BYPASS_PASSWORD: 'secret',
      DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:${DB_BYPASS_PASSWORD}@localhost:5433/clinic_system',
    };
    expandEnvVars(['DATABASE_BYPASS_URL', 'DATABASE_URL'], source);
    expect(source.DATABASE_BYPASS_URL).toBe('postgresql://clinic_bypass:secret@localhost:5433/clinic_system');
    expect(source.DATABASE_URL).toBeUndefined();
  });
});
