// 028: thin wrapper so `npm run db:roles` works from source; the compiled twin is dist/cli/db-roles.js (deploy `migrate`).
import { runCli } from '../src/cli/db-roles';

runCli();
