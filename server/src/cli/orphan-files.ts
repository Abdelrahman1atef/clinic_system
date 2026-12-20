/**
 * D2: the orphaned-file sweep (spec 012). Lists the files in the configured storage that no record references and, with `--delete`,
 * removes them. Dry run by default; files younger than `--older-than-days` (default 7) are never touched.
 *
 *   node dist/cli/orphan-files.js [--delete] [--older-than-days <n>] [--json]
 */
import { bypassDb } from '../config/db-bypass';
import { storage } from '../shared/storage';
import { assertNotProduction } from '../shared/deployment';
import { findOrphans } from '../shared/orphan-files';

/** Every storage key a record points to, across organisations (the audited bypass client - this tool spans clinics by nature). */
export const referencedKeys = async (): Promise<Set<string>> => {
  const keys = new Set<string>();
  const add = (values: (string | null)[]) => values.forEach((v) => v && keys.add(v));
  add((await bypassDb.document.findMany({ select: { file_path: true } })).map((r) => r.file_path));
  add((await bypassDb.patient.findMany({ where: { photo_key: { not: null } }, select: { photo_key: true } })).map((r) => r.photo_key));
  add((await bypassDb.user.findMany({ where: { avatar: { not: null } }, select: { avatar: true } })).map((r) => r.avatar));
  add((await bypassDb.organization.findMany({ where: { logo: { not: null } }, select: { logo: true } })).map((r) => r.logo));
  add((await bypassDb.tenantExport.findMany({ where: { storage_key: { not: null } }, select: { storage_key: true } })).map((r) => r.storage_key));
  return keys;
};

export const main = async () => {
  const args = process.argv.slice(2);
  const olderIdx = args.indexOf('--older-than-days');
  const olderThanDays = olderIdx >= 0 ? Number(args[olderIdx + 1]) : 7;
  if (!Number.isFinite(olderThanDays) || olderThanDays < 1) throw new Error('--older-than-days must be a number of at least 1');
  const store = storage();
  if (!store.list) throw new Error('this storage driver cannot list its files');
  const report = await findOrphans(store.list(), await referencedKeys(), { now: new Date(), olderThanDays });
  const remove = args.includes('--delete');
  // #218: deleting storage objects had no environment check at all - a dry run by default, and then `--delete` removed files wherever it was pointed.
  // The permanent-table list does not apply to files (an orphan is by definition unreferenced, so no permanent row names it), but the host does: a
  // production deployment is refused, and the message says which command refused.
  // It holds inside the image without anyone remembering to set anything: `config/env.ts` derives APP_ENV from NODE_ENV and defaults it to production
  // when NODE_ENV=production, which is how the deployed container runs - so the refusal is in force there even though the deployment never names APP_ENV.
  if (remove) assertNotProduction('orphan-files --delete');
  if (remove) for (const file of report.orphans) await store.remove(file.key);
  if (args.includes('--json')) console.log(JSON.stringify({ ...report, orphans: report.orphans.map((f) => f.key), deleted: remove }));
  else {
    for (const file of report.orphans) console.log(`${remove ? 'deleted' : 'orphan '} ${file.key} (${file.size} bytes, ${file.modified.toISOString()})`);
    console.log(`orphan-files: ${report.scanned} files, ${report.referenced} referenced, ${report.orphans.length} orphaned (${report.orphanBytes} bytes)${remove ? ' - deleted' : ' - dry run, nothing deleted'}`);
  }
};

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(String(err));
      process.exit(1);
    });
}
