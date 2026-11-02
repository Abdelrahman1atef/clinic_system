import fs from 'fs';
import os from 'os';
import path from 'path';
// e2e/ is outside the server's tsconfig rootDir, so it is loaded at run time (a type import fails `npm run typecheck` with TS6059).
const { E2E_MARKER, assertSafeToWrite, isE2eEnvFile } = require('../../../e2e/guard') as {
  E2E_MARKER: string;
  assertSafeToWrite: (deployDir: string, env?: NodeJS.ProcessEnv) => void;
  isE2eEnvFile: (content: string) => boolean;
};

/** Finish plan D1 (audit OPS-07, C7-17): the e2e suite never overwrites a real deployment's deploy/.env or platform master key. */
describe('e2e overwrite guard', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-guard-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const writeEnv = (content: string) => fs.writeFileSync(path.join(dir, '.env'), content);
  const writeKey = () => {
    fs.mkdirSync(path.join(dir, 'secrets'));
    fs.writeFileSync(path.join(dir, 'secrets', 'platform-master-key.json'), '{}');
  };

  it('allows a checkout with nothing there and one holding the throwaway e2e files', () => {
    expect(() => assertSafeToWrite(dir, {})).not.toThrow();
    writeEnv(`${E2E_MARKER}\nIMAGE_TAG=e2e\n`);
    writeKey();
    expect(() => assertSafeToWrite(dir, {})).not.toThrow();
    expect(isE2eEnvFile(`${E2E_MARKER}\r\nA=1`)).toBe(true);
  });

  it('refuses a deploy/.env that is not from an e2e run', () => {
    writeEnv('IMAGE_TAG=abc123\nPOSTGRES_PASSWORD=real\n');
    expect(() => assertSafeToWrite(dir, {})).toThrow(/refuses to run here/);
  });

  it('refuses a platform master key with no e2e .env beside it', () => {
    writeKey();
    expect(() => assertSafeToWrite(dir, {})).toThrow(/master key/);
  });

  it('can be overridden on purpose', () => {
    writeEnv('IMAGE_TAG=abc123\n');
    expect(() => assertSafeToWrite(dir, { E2E_OVERWRITE_DEPLOY_ENV: '1' })).not.toThrow();
  });

  it('is called first by the e2e global setup, and the setup writes the marker', () => {
    const setup = fs.readFileSync(path.resolve(__dirname, '../../../e2e/global-setup.ts'), 'utf8');
    expect(setup.indexOf('assertSafeToWrite(deployDir)')).toBeGreaterThan(-1);
    expect(setup.indexOf('assertSafeToWrite(deployDir)')).toBeLessThan(setup.indexOf('writeMasterKeyFile();', setup.indexOf('export default async function globalSetup')));
    expect(setup).toContain('[E2E_MARKER, ...Object.entries(vars)');
  });
});
