/**
 * D2 (audit 012: no orphaned-file sweep): a stored file that no record points to - an upload whose row was never written, a replaced
 * photo whose old key was not removed, an interrupted write - is found here. Pure: the storage listing and the set of referenced keys
 * are passed in. A file younger than the grace period is never reported (a write that is still being recorded).
 */
export interface StoredFile {
  key: string;
  size: number;
  modified: Date;
}

export interface OrphanReport {
  scanned: number;
  referenced: number;
  orphans: StoredFile[];
  orphanBytes: number;
}

export const findOrphans = async (
  files: AsyncIterable<StoredFile>,
  referenced: ReadonlySet<string>,
  options: { now: Date; olderThanDays: number },
): Promise<OrphanReport> => {
  const cutoff = options.now.getTime() - options.olderThanDays * 24 * 60 * 60 * 1000;
  let scanned = 0;
  let kept = 0;
  const orphans: StoredFile[] = [];
  for await (const file of files) {
    scanned += 1;
    if (referenced.has(file.key)) kept += 1;
    else if (file.modified.getTime() < cutoff) orphans.push(file);
  }
  return { scanned, referenced: kept, orphans, orphanBytes: orphans.reduce((sum, f) => sum + f.size, 0) };
};
