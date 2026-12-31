/**
 * The Windows installation's layout, in one place, checked against the plan rather than remembered.
 *
 * `master-plan-r3.md` §7.5 prints the tree, the component table and the required behaviours this must match, and `server/tests/deploy/windows-layout.test.ts` reads
 * all three out of the plan and compares them to this module in both directions - so an addition to the plan is as visible as a deletion. A
 * layout that drifts from the plan silently is how an installer ends up writing a clinic's database somewhere nobody backs up - so the plan is the source and
 * this is the copy that gets asserted, not the other way round.
 *
 * Two roots, because Windows separates what is installed from what a clinic owns: `Program Files` is replaced wholesale on an upgrade and must hold nothing the
 * clinic would lose, and `ProgramData` is where the data lives and must survive one.
 */
export const INSTALL_ROOT = String.raw`C:\Program Files\Kelancare`;
export const DATA_ROOT = String.raw`C:\ProgramData\Kelancare`;

/**
 * Each entry says what it is for and who may write it, because the permission set is the part of an install that is wrong by default: a service that can write
 * `Secrets` can rewrite its own keys, and a directory a clinic's staff can write is not a place to keep a database.
 */
export interface WindowsDir {
  name: string;
  purpose: string;
  writableBy: string;
}

export const INSTALL_DIRS: readonly WindowsDir[] = [
  { name: 'Host', purpose: 'the supervisor: service definitions, health, restart policy, port checks', writableBy: 'installer' },
  { name: 'Desktop', purpose: 'the Electron shell and its certificate page', writableBy: 'installer' },
  { name: 'Versions', purpose: 'each installed version side by side, so an upgrade can roll back', writableBy: 'installer' },
];

export const DATA_DIRS: readonly WindowsDir[] = [
  // No Redis directory: the queue, the session store and the rate-limit window are rows in this database (#269, #271, #272), so a clinic
  // installation has no second data store to keep, back up or grant. The plan's §7.5 was amended with this file.
  { name: 'Database', purpose: 'PostgreSQL data directory, the queue and the session store included', writableBy: 'database-service' },
  { name: 'Uploads', purpose: 'patient documents and images', writableBy: 'api-service' },
  { name: 'Configuration', purpose: 'the .env the services read', writableBy: 'installer' },
  { name: 'Secrets', purpose: 'JWT keys, the local CA key, backup encryption key material', writableBy: 'installer' },
  { name: 'Backups', purpose: 'the encrypted local backup target', writableBy: 'backup-service' },
  { name: 'Logs', purpose: 'service logs', writableBy: 'all-services' },
  { name: 'Recovery', purpose: 'restore workspace and the recovery coordinator\'s state', writableBy: 'recovery-service' },
  // #1138: the installation's private key, with the clinic's data rather than with the program - an update replaces the program and must not mint a
  // second identity, and an uninstall that keeps the data keeps the key. Admins and SYSTEM write it, the api service reads it.
  { name: 'keys', purpose: "the installation's identity private key", writableBy: 'installer' },
  { name: 'Updates', purpose: 'downloaded installers waiting to be applied', writableBy: 'installer' },
];

/** The services the plan names in §7.5, and what each one is. */
export const SERVICES: ReadonlyArray<{ name: string; purpose: string }> = [
  { name: 'clinic-api', purpose: 'Express application' },
  { name: 'clinic-worker', purpose: 'background processing' },
  { name: 'clinic-gateway', purpose: 'trusted frontend and API access (HTTPS)' },
  { name: 'clinic-recovery', purpose: 'backup, updates, health and maintenance' },
];

/** The behaviours §7.5 requires of the installation. Named here so a test can assert each one is either implemented or listed as not yet. */
export const REQUIRED_BEHAVIOURS: readonly string[] = [
  'Automatic startup after reboot',
  'Bounded restart attempts',
  'Graceful shutdown',
  'Port conflict detection',
  'Independent client closure',
  'Restricted firewall exposure',
  'Certificate enrollment and renewal',
  'Per-service filesystem permissions',
  'Signed installation and updates',
  'Backup before migration',
  'Data-preserving uninstall',
  'Repair and replacement-host recovery',
];

/** The plan's tree, as a value: `master-plan-r3.md` §7.5 is asserted against this, not the reverse. */
export const LAYOUT = {
  installRoot: INSTALL_ROOT,
  dataRoot: DATA_ROOT,
  install: INSTALL_DIRS.map((d) => d.name),
  data: DATA_DIRS.map((d) => d.name),
};
