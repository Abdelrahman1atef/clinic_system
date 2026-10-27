// 026 (US6, R24): shared paths/constants for global-setup.ts, global-teardown.ts and the specs — kept in one
// place so a spec never hard-codes a compose path or project name.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const repoRoot = path.resolve(here, '..');
export const deployDir = path.join(repoRoot, 'deploy');
// Written fresh on every run (see global-setup.ts) — overwrites a developer's own deploy/.env, if any. This is
// deliberate, not an accident: Docker Compose (at least through v2.40) still looks for a plain `deploy/.env`
// during config resolution even when `--env-file` names a different file (confirmed by reproducing "env file
// …/.env not found" with `docker compose config` and no profiles/services at all — it is not specific to any
// one service's `env_file:` key), so pointing `--env-file` elsewhere does not avoid needing this file to exist.
// A real deployment never runs this script, and nothing here is reused outside the throwaway e2e stack.
export const envE2ePath = path.join(deployDir, '.env');
export const authStatePath = path.join(here, '.auth', 'state.json');
export const bootstrapInfoPath = path.join(here, '.auth', 'bootstrap.json');
/** 044: authenticator secrets and recovery codes by e-mail — kept across spec files (a worker restart loses module state). */
export const factorStatePath = path.join(here, '.auth', 'factors.json');
/** 044: the e2e operator — made once per stack; its authenticator secret and last used code step. */
export const operatorStatePath = path.join(here, '.auth', 'operator.json');

/** Isolates the e2e stack's containers/volumes/network from any dev stack the owner may have running. */
export const COMPOSE_PROJECT_NAME = 'clinic-e2e';

export const COMPOSE_ARGS = [
  '-f', path.join('deploy', 'compose.yaml'),
  '-f', path.join('deploy', 'compose.e2e.yaml'),
  '-p', COMPOSE_PROJECT_NAME,
  '--profile', 'local-services',
  '--profile', 'local-s3',
];

export interface BootstrapInfo {
  orgName: string;
  ownerEmail: string;
  ownerPassword: string;
}
