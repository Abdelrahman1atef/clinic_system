import fs from 'node:fs';
import path from 'node:path';

/**
 * Finish plan D1 (audit OPS-07, C7-17): the e2e suite writes `deploy/.env` and `deploy/secrets/platform-master-key.json` fresh on
 * every run - on a real deployment's checkout that replaces the production secrets and the platform master key (and every sealed
 * secret and second-factor seed with them). The files it writes carry this marker; a `deploy/.env` that does not carry it belongs to
 * someone, and the run stops before it touches anything.
 */
export const E2E_MARKER = '# clinic-e2e-throwaway-stack (written by e2e/global-setup.ts - safe to overwrite)';

export const isE2eEnvFile = (content: string): boolean => content.split(/\r?\n/, 1)[0] === E2E_MARKER;

/** Throws when `deploy/.env` (or the master key) exists and is not a throwaway e2e file; `E2E_OVERWRITE_DEPLOY_ENV=1` overrides it. */
export const assertSafeToWrite = (deployDir: string, env: NodeJS.ProcessEnv = process.env): void => {
  if (env.E2E_OVERWRITE_DEPLOY_ENV === '1') return;
  const envFile = path.join(deployDir, '.env');
  const keyFile = path.join(deployDir, 'secrets', 'platform-master-key.json');
  const envIsReal = fs.existsSync(envFile) && !isE2eEnvFile(fs.readFileSync(envFile, 'utf8'));
  // A master key with no .env at all is still somebody's key; with an e2e .env it is the throwaway one.
  const keyIsReal = fs.existsSync(keyFile) && !(fs.existsSync(envFile) && isE2eEnvFile(fs.readFileSync(envFile, 'utf8')));
  if (envIsReal || keyIsReal) {
    throw new Error(
      `The e2e suite refuses to run here: ${deployDir} holds a deploy/.env or a platform master key that is not from a previous e2e run. ` +
        'Running it would overwrite those secrets (and the key that opens every sealed secret). Run the suite on a machine that is not a deployment, ' +
        'or move deploy/.env and deploy/secrets away first. To override on purpose, set E2E_OVERWRITE_DEPLOY_ENV=1.',
    );
  }
};
