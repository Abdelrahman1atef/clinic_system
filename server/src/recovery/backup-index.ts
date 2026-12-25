/**
 * T092 (079 WP-05, issue #600): the backups this installation can restore from, as the product is allowed to see them.
 *
 * The service is the only thing that may look at the backup disk, and the product needs three facts about a backup before a person can be asked to
 * trade their clinic for it: when it was taken, what it covered, and whether this machine can open it at all. The first comes from the file's name
 * (the run's own UTC stamp), the second from the sidecar `backup.sh` writes beside the archive, and the third from the key media and the owner
 * connection being present.
 *
 * The sidecar exists because the manifest cannot be read without the key. It carries no patient data - a count, a byte total, an attempt id, the
 * scope the run decided - and it is written on a best-effort basis: a backup that worked is never failed because its index did not. A backup without
 * one reads as `unknown`, which is the honest answer and never promoted to `database_and_documents`.
 */

import fs from 'fs';
import path from 'path';

import type { AttemptScope } from './state';

export const BACKUP_INDEX_VERSION = 1;

/** How many artifacts the product is shown. Two days of hourly copies plus the dailies is well inside this; the rest are on disk and not listed. */
export const LIST_LIMIT = 40;

export interface BackupArtifact {
  /** `hourly/20261223T100000Z.dump.age`, the reference a restore names. */
  artifact: string;
  kind: 'hourly' | 'daily';
  taken_at: string;
  bytes: number;
  /** Whether the manifest that `restore.sh` verifies against is beside it. An artifact without one cannot be proved, so it cannot be restored. */
  manifest: boolean;
  attempt_id: string | null;
  scope: AttemptScope;
  documents: number | null;
  tables: number | null;
}

export interface RestoreBlockers {
  /** Empty when a restore could start now. */
  blockers: string[];
}

export interface BackupIndex {
  version: number;
  written_at: string;
  target: string | null;
  artifacts: BackupArtifact[];
  truncated: boolean;
  /** What would stop a restore right now, in the same codes the restore itself refuses with. */
  restore: RestoreBlockers;
}

const STAMP = /^(\d{8}T\d{6})Z\.dump\.age$/;

const dateOf = (stamp: string): Date =>
  new Date(
    Date.UTC(
      Number(stamp.slice(0, 4)),
      Number(stamp.slice(4, 6)) - 1,
      Number(stamp.slice(6, 8)),
      Number(stamp.slice(9, 11)),
      Number(stamp.slice(11, 13)),
      Number(stamp.slice(13, 15)),
    ),
  );

interface Sidecar {
  attempt_id: string | null;
  scope: AttemptScope;
  documents: number | null;
  tables: number | null;
}

const EMPTY_SIDECAR: Sidecar = { attempt_id: null, scope: 'unknown', documents: null, tables: null };

/**
 * The summary `manifest.mjs` prints, written beside the archive by `backup.sh`. A file that does not parse is not a reason to hide the backup: the
 * artifact is still restorable, it just cannot say what it covered.
 */
export const readSidecar = (file: string): Sidecar => {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return EMPTY_SIDECAR;
  }
  try {
    const parsed = JSON.parse(raw) as { attempt_id?: unknown; scope?: unknown; documents?: unknown; tables?: unknown };
    return {
      attempt_id: typeof parsed.attempt_id === 'string' && parsed.attempt_id !== '' ? parsed.attempt_id : null,
      scope: parsed.scope === 'database_only' || parsed.scope === 'database_and_documents' ? parsed.scope : 'unknown',
      documents: typeof parsed.documents === 'number' && Number.isFinite(parsed.documents) ? parsed.documents : null,
      tables: typeof parsed.tables === 'number' && Number.isFinite(parsed.tables) ? parsed.tables : null,
    };
  } catch {
    return EMPTY_SIDECAR;
  }
};

/**
 * Every dump on the target, newest first. A local directory only: on a hosted installation there is no local recovery service, and the product says
 * so rather than showing an empty list that reads like "no backups".
 */
export const listArtifacts = (targetWindowsPath: string | null, limit = LIST_LIMIT): { artifacts: BackupArtifact[]; truncated: boolean } => {
  if (!targetWindowsPath) return { artifacts: [], truncated: false };
  const found: BackupArtifact[] = [];
  for (const kind of ['hourly', 'daily'] as const) {
    const directory = path.join(targetWindowsPath, kind);
    let names: string[];
    try {
      names = fs.readdirSync(directory);
    } catch {
      continue;
    }
    for (const name of names) {
      const match = STAMP.exec(name);
      if (!match) continue;
      const file = path.join(directory, name);
      let bytes = 0;
      try {
        bytes = fs.statSync(file).size;
      } catch {
        continue;
      }
      const artifact = `${kind}/${name}`;
      const sidecar = readSidecar(path.join(directory, `${match[1]}Z.index.json`));
      found.push({
        artifact,
        kind,
        taken_at: dateOf(match[1]).toISOString(),
        bytes,
        manifest: fs.existsSync(path.join(directory, `${match[1]}Z.manifest.json.age`)),
        ...sidecar,
      });
    }
  }
  // Newest first, and the hourly copy of a stamp wins over the daily copy of the same stamp: they are the same recovery point, and a person choosing
  // between two identical rows is being asked a question with no content.
  const byStamp = new Map<string, BackupArtifact>();
  for (const artifact of found.sort((a, b) => b.taken_at.localeCompare(a.taken_at) || (a.kind === b.kind ? 0 : a.kind === 'hourly' ? -1 : 1))) {
    if (!byStamp.has(artifact.taken_at)) byStamp.set(artifact.taken_at, artifact);
  }
  const artifacts = [...byStamp.values()].sort((a, b) => b.taken_at.localeCompare(a.taken_at));
  return { artifacts: artifacts.slice(0, limit), truncated: artifacts.length > limit };
};

/**
 * What would stop a restore from starting, asked of the same facts the restore asks before it touches anything. The product shows these before a
 * person is offered the button, so "plug the key in" arrives before the decision rather than as a refusal afterwards.
 */
export const restoreBlockers = (input: { targetWindowsPath: string | null; keyFile: string | null; ownerUrl: string; artifacts: BackupArtifact[] }): RestoreBlockers => {
  const blockers: string[] = [];
  if (!input.targetWindowsPath) blockers.push('no-target');
  if (!input.keyFile || !fileExists(input.keyFile)) blockers.push('key-absent');
  if (input.ownerUrl.trim() === '') blockers.push('no-owner-url');
  if (input.targetWindowsPath && input.artifacts.length === 0) blockers.push('no-backups');
  if (input.artifacts.length > 0 && !input.artifacts.some((artifact) => artifact.manifest)) blockers.push('no-verifiable-backup');
  return { blockers };
};

const fileExists = (file: string): boolean => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

export const buildBackupIndex = (input: {
  targetWindowsPath: string | null;
  keyFile: string | null;
  ownerUrl: string;
  now: Date;
}): BackupIndex => {
  const { artifacts, truncated } = listArtifacts(input.targetWindowsPath);
  return {
    version: BACKUP_INDEX_VERSION,
    written_at: input.now.toISOString(),
    target: input.targetWindowsPath,
    artifacts,
    truncated,
    restore: restoreBlockers({ targetWindowsPath: input.targetWindowsPath, keyFile: input.keyFile, ownerUrl: input.ownerUrl, artifacts }),
  };
};

export interface BackupIndexRead {
  index: BackupIndex | null;
  readable: boolean;
  missing: boolean;
  error: string | null;
}

export const backupIndexPath = (recoveryDir: string): string => path.join(recoveryDir, 'published', 'backups.json');

export const writeBackupIndex = (file: string, index: BackupIndex): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, file);
};

export const readBackupIndex = (file: string): BackupIndexRead => {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { index: null, readable: false, missing: true, error: `${file} does not exist yet` };
    return { index: null, readable: false, missing: false, error: `${file} could not be read: ${(error as Error).message}` };
  }
  try {
    const parsed = JSON.parse(raw) as BackupIndex;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== BACKUP_INDEX_VERSION) {
      return { index: null, readable: false, missing: false, error: `${file} is not a version ${BACKUP_INDEX_VERSION} backup index` };
    }
    return { index: parsed, readable: true, missing: false, error: null };
  } catch (error) {
    return { index: null, readable: false, missing: false, error: `${file} could not be parsed: ${(error as Error).message}` };
  }
};
