import { isProductionDeployment, assertNotProduction } from '../../src/shared/deployment';

/** 026 (R10, FR-009): every development-only command refuses to run in a production deployment. */
describe('production guard (R10, FR-009)', () => {
  // A production APP_ENV also triggers config/env.ts's secret-safety checks (T004) — satisfied here so this
  // suite tests only the deployment guard, not those refusals (covered by tests/config/env-production.test.ts).
  const SAFE_PRODUCTION = {
    JWT_SECRET: 'a'.repeat(40),
    CLIENT_URL: 'https://clinic.acme.health',
    COOKIE_SECURE: 'true',
    REDIS_PASSWORD: 'a-strong-redis-password',
    CORS_ORIGINS: 'https://clinic.acme.health',
    PLATFORM_JWT_SECRET: 'p'.repeat(40),
    ADMIN_URL: 'https://admin.clinic.acme.health',
    PLATFORM_ALLOWED_IPS: '203.0.113.7',
    PLATFORM_MASTER_KEY_FILE: '/run/secrets/platform-master-key',
    DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:pass@localhost:5432/clinic',
    // 031: the public bot check's signing secret.
    PUBLIC_CHALLENGE_SECRET: 'c'.repeat(40),
    // 043: the backup heartbeat production now requires.
    BACKUP_HEARTBEAT_URL: 'https://hc.example.com/ping/0f1e2d3c',
    // 044: the sandbox e-invoicing acknowledgement production now requires.
    ALLOW_SANDBOX_EINVOICING: 'true',
    // #177: seller identity is checked in production whether or not that acknowledgement is set, so a production configuration carries it.
    SELLER_NAME: 'Al Noor Dental Clinic',
    SELLER_NAME_AR: 'عيادة النور لطب الأسنان',
    SELLER_VAT_NUMBER: '310123456789003',
    SELLER_CR_NUMBER: '1010123456',
    SELLER_ADDRESS: 'King Fahd Road, Al Olaya',
    // Audit C7-25: the certificate check's token is required in production.
    TLS_ASK_TOKEN: 't'.repeat(40),
    // Audit MSG-04 / C7-26: a `log` channel provider (the test default) is refused in production.
    WHATSAPP_PROVIDER: 'none',
    SMS_PROVIDER: 'none',
    EMAIL_PROVIDER: 'none',
  };
  const NAMES = ['APP_ENV', ...Object.keys(SAFE_PRODUCTION)];

  const load = (appEnv: string | undefined) => {
    const saved: Record<string, string | undefined> = {};
    for (const name of NAMES) saved[name] = process.env[name];
    if (appEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = appEnv;
    if (appEnv === 'production') Object.assign(process.env, SAFE_PRODUCTION);
    let loaded: typeof import('../../src/shared/deployment');
    let loggerModule: typeof import('../../src/config/logger');
    jest.isolateModules(() => {
      jest.doMock('dotenv', () => ({ config: () => ({}) }));
      loaded = require('../../src/shared/deployment');
      loggerModule = require('../../src/config/logger');
    });
    for (const name of NAMES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    return { ...loaded!, logger: loggerModule!.logger };
  };

  it('isProductionDeployment is true only when APP_ENV=production', () => {
    expect(load('production').isProductionDeployment()).toBe(true);
    expect(load('staging').isProductionDeployment()).toBe(false);
    expect(load('development').isProductionDeployment()).toBe(false);
  });

  it('assertNotProduction exits the process and logs the command name when APP_ENV=production', () => {
    // 029 (FR-016): the refusal goes through the logger, not console.error, like every other application line.
    const { assertNotProduction: guard, logger } = load('production');
    const exit = jest.spyOn(process, 'exit').mockImplementation(((() => undefined) as unknown) as typeof process.exit);
    const error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    guard('demo-clinic');
    expect(exit).toHaveBeenCalledWith(1);
    expect(error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ command: 'demo-clinic' }));
    exit.mockRestore();
    error.mockRestore();
  });

  it('assertNotProduction is a no-op outside production', () => {
    const { assertNotProduction: guard } = load('development');
    const exit = jest.spyOn(process, 'exit').mockImplementation(((() => undefined) as unknown) as typeof process.exit);
    guard('demo-clinic');
    expect(exit).not.toHaveBeenCalled();
    exit.mockRestore();
  });

  it('exported directly, assertNotProduction behaves the same in this process (development under test)', () => {
    const exit = jest.spyOn(process, 'exit').mockImplementation(((() => undefined) as unknown) as typeof process.exit);
    assertNotProduction('seed');
    expect(exit).not.toHaveBeenCalled();
    expect(isProductionDeployment()).toBe(false);
    exit.mockRestore();
  });
});
