import { env } from '../config/env';

/** True only when this process is a production deployment (R10, D6, D18, D20). */
export const isProductionDeployment = (): boolean => env.APP_ENV === 'production';

/**
 * 026 (R10, FR-009): the first call of every development-only command (the seed script, the report-demo seed, the
 * performance-data generator, the demo-clinic CLI). Refuses — printing an operator-facing message and exiting the
 * process — when this is a production deployment; a no-op otherwise. `commandName` names the command in the
 * refusal so the operator knows what was blocked.
 */
export const assertNotProduction = (commandName: string): void => {
  if (!isProductionDeployment()) return;
  // eslint-disable-next-line no-console
  console.error(`${commandName} refused: APP_ENV=production. This command never runs against a production deployment.`);
  process.exit(1);
};
