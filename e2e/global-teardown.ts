// 026 (US6, R24): tears down the throwaway stack `global-setup.ts` brought up. Set `E2E_KEEP_STACK=true` to leave
// it running after a local debugging run (`docker compose -p clinic-e2e logs -f`, then tear it down by hand).
import { execFileSync } from 'node:child_process';
import { COMPOSE_ARGS, repoRoot } from './env';

export default async function globalTeardown() {
  if (process.env.E2E_KEEP_STACK === 'true') {
    console.log('E2E_KEEP_STACK=true — leaving the clinic-e2e stack running.');
    return;
  }
  try {
    execFileSync('docker', ['compose', ...COMPOSE_ARGS, 'down', '-v', '--remove-orphans'], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
  } catch (err) {
    console.warn(`teardown: docker compose down failed (ignored): ${(err as Error).message}`);
  }
}
