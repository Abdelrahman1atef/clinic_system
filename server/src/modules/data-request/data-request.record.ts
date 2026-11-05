import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import type { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { TarWriter } from '../../shared/tar';
import { keyBelongsTo, storage } from '../../shared/storage';
import { recordPlan } from '../../shared/patient-record';
import { exportedColumns, tableOf } from '../../shared/tenant-tables';
import * as repo from './data-request.repository';

/**
 * Audit CLN-11 (PDPL access request): the whole record of one patient as a `.tar.gz` - one JSON file per table (`data/<table>.json`, only that patient's rows), the files
 * the record holds (documents, the photo) under `files/`, a manifest and a README. The tables are found by `shared/patient-record.ts` from the schema; the rows are read
 * through the application client under the clinic's row-level security, so another clinic's rows can never be in it.
 */
const jsonValue = (_key: string, value: unknown) => (typeof value === 'bigint' ? value.toString() : value);
const CHUNK = 5000;

const README = (generatedAt: string) =>
  [
    'Patient record export / تصدير السجل الكامل للمريض',
    `Generated: ${generatedAt}`,
    '',
    'data/<table>.json — every row of that table that belongs to the patient (visits, notes, findings, charts, periodontal exams, intake, documents, billing, messages, prescriptions, skin records).',
    'files/            — the uploaded files the record refers to (documents, photo).',
    'manifest.json     — the number of rows per table and the files, and any file missing from storage.',
    'Passwords, authentication secrets, tokens and channel credentials are never part of it.',
    '',
    'data/<table>.json — كل صف من الجدول يخص المريض.   files/ — الملفات المرفوعة التي يشير إليها السجل.   manifest.json — عدد الصفوف والملفات.',
    '',
  ].join('\n');

export interface RecordArchive {
  stream: Readable;
  size: number;
  fileName: string;
}

/** The ids of a table's rows, for the tables that point at it. */
const idsOf = (rows: Record<string, unknown>[]): string[] => rows.map((r) => r.id).filter((id): id is string => typeof id === 'string');

const FOLDER_PREFIX = 'clinic-patient-record-';
const STALE_AFTER_MS = 60 * 60 * 1000;

/**
 * A crash (or a kill) between the build and the end of the download can leave an unencrypted copy of a patient's record in the OS temp folder: this removes every
 * `clinic-patient-record-*` folder older than an hour. It runs before each build and as a daily lifecycle step (CLN-11 review). Returns how many it removed.
 */
export const sweepRecordFolders = async (now: Date = new Date(), olderThanMs: number = STALE_AFTER_MS, dir: string = os.tmpdir()): Promise<number> => {
  let removed = 0;
  let names: string[] = [];
  try {
    names = await fs.promises.readdir(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (!name.startsWith(FOLDER_PREFIX)) continue;
    const folder = path.join(dir, name);
    try {
      const stat = await fs.promises.stat(folder);
      if (!stat.isDirectory() || now.getTime() - stat.mtimeMs < olderThanMs) continue;
      await fs.promises.rm(folder, { recursive: true, force: true });
      removed += 1;
    } catch {
      // gone already, or not ours to remove: the next sweep tries again
    }
  }
  return removed;
};

export const buildPatientRecord = async (organization_id: string, patient_id: string, fileLabel: string): Promise<RecordArchive> => {
  await sweepRecordFolders();
  const plan = recordPlan();
  const generatedAt = new Date().toISOString();
  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), FOLDER_PREFIX));
  const archivePath = path.join(workDir, 'record.tar.gz');
  const cleanup = () => fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  try {
    const gzip = zlib.createGzip({ level: 6 });
    const fileDone = pipeline(gzip, fs.createWriteStream(archivePath));
    fileDone.catch(() => undefined);
    const tar = new TarWriter(gzip);
    await tar.addBuffer('README.txt', Buffer.from(README(generatedAt), 'utf8'));

    const rowsOf = new Map<string, Record<string, unknown>[]>();
    const patient = await repo.patientRecordRows('Patient', 'id', [patient_id], exportedColumns('Patient'));
    rowsOf.set('Patient', patient);
    for (const model of plan.models.slice(1)) {
      const seen = new Map<string, Record<string, unknown>>();
      for (const link of plan.links.filter((l) => l.model === model)) {
        const parentIds = idsOf(rowsOf.get(link.parent) ?? []);
        for (let i = 0; i < parentIds.length; i += CHUNK) {
          for (const row of await repo.patientRecordRows(model, link.column, parentIds.slice(i, i + CHUNK), exportedColumns(model))) {
            seen.set(typeof row.id === 'string' ? row.id : JSON.stringify(row, jsonValue), row);
          }
        }
      }
      rowsOf.set(model, [...seen.values()]);
    }

    const tables: Record<string, number> = {};
    for (const model of plan.models) {
      const rows = rowsOf.get(model) ?? [];
      tables[tableOf(model)] = rows.length;
      await tar.addBuffer(`data/${tableOf(model)}.json`, Buffer.from(`${JSON.stringify(rows, jsonValue, 2)}\n`, 'utf8'));
    }

    // The files the record holds: documents' stored files and the patient's photo - only keys under this clinic's own prefix.
    const keys = new Set<string>();
    for (const row of rowsOf.get('Document') ?? []) if (typeof row.file_path === 'string') keys.add(row.file_path);
    for (const row of patient) if (typeof row.photo_key === 'string') keys.add(row.photo_key);
    const missing: string[] = [];
    let fileBytes = 0;
    for (const key of keys) {
      if (!keyBelongsTo(key, organization_id)) {
        missing.push(key); // a key outside the clinic's own prefixes is no file of this record
        continue;
      }
      const opened = await storage().open(key, { organizationId: organization_id });
      if (!opened) {
        missing.push(key);
        continue;
      }
      await tar.addStream(`files/${key}`, opened.size, opened.stream);
      fileBytes += opened.size;
    }

    const manifest = { format_version: 1, generated_at: generatedAt, tables, files: keys.size - missing.length, file_bytes: fileBytes, missing_files: missing };
    await tar.addBuffer('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));
    await tar.finish();
    await fileDone;

    const { size } = await fs.promises.stat(archivePath);
    const stream = fs.createReadStream(archivePath);
    stream.on('close', () => void cleanup());
    return { stream, size, fileName: `patient-record-${fileLabel.replace(/[^A-Za-z0-9._-]/g, '_')}.tar.gz` };
  } catch (err) {
    await cleanup();
    throw err;
  }
};
