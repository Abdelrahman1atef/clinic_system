// 026 (US6, R24): shared paths/constants for global-setup.ts, global-teardown.ts and the specs — kept in one
// place so a spec never hard-codes a compose path or project name.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const repoRoot = path.resolve(here, '..');
export const deployDir = path.join(repoRoot, 'deploy');
export const envE2ePath = path.join(deployDir, '.env.e2e');
export const authStatePath = path.join(here, '.auth', 'state.json');
export const bootstrapInfoPath = path.join(here, '.auth', 'bootstrap.json');

/** Isolates the e2e stack's containers/volumes/network from any dev stack the owner may have running. */
export const COMPOSE_PROJECT_NAME = 'clinic-e2e';

export const COMPOSE_ARGS = [
  '--env-file', path.join('deploy', '.env.e2e'),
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
