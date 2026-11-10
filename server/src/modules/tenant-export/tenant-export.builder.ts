import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { once } from 'events';
import { pipeline } from 'stream/promises';
import { TarWriter } from '../../shared/tar';
import { csvNumber, toCsv } from '../../shared/csv';
import { storage, exportKey, putFileInto } from '../../shared/storage';
import { exportedColumns, exportedModels, tableOf } from '../../shared/tenant-tables';
import * as repo from './tenant-export.repository';

/**
 * 034 (MVP v1.30 §25 L1; research R1–R2): builds one whole-clinic archive — `README.txt` (both languages), every
 * exported table as `data/<table>.json` and `csv/<table>.csv`, every stored file under `files/<storage key>`, and
 * `manifest.json` last (counts, files, missing files). Tables are read page by page and staged in temporary files, so
 * memory stays bounded whatever the clinic's size; the archive is written to a temporary file and then stored.
 */
/** Rows read per query (read at call time; tests lower it to cross page boundaries). */
export const EXPORT_LIMITS = { page: 1000 };
export const FORMAT_VERSION = 1;
const CRLF = Buffer.from('\r\n');

export interface BuildResult {
  storage_key: string;
  size_bytes: number;
  counts: { tables: Record<string, number>; files: number; file_bytes: number; missing_files: string[]; einvoice_xml_files: number };
}

/** JSON-safe values: big integers as strings (Decimals and dates serialise themselves). */
const jsonValue = (_key: string, value: unknown) => (typeof value === 'bigint' ? value.toString() : value);

/** A Prisma Decimal (money, rates, quantities), recognised without importing Prisma outside a repository. */
const isDecimal = (value: unknown): value is { toFixed(): string } => typeof value === 'object' && value !== null && (value as { constructor?: { name?: string } }).constructor?.name === 'Decimal';

// 062 FR-042: a decimal is written as a number (never taken for a formula when it is negative), in plain notation
const csvRow = (row: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      value === null || value === undefined
        ? ''
        : typeof value === 'bigint'
          ? value.toString()
          : value instanceof Date
            ? value.toISOString()
            : isDecimal(value)
              ? csvNumber(value.toFixed())
            : typeof value === 'object'
              ? JSON.stringify(value, jsonValue)
              : value,
    ])
  );

const README = (clinic: { name: string; name_ar: string | null; slug: string }, generatedAt: string) =>
  [
    `Clinic data export — ${clinic.name} (${clinic.slug})`,
    `Generated: ${generatedAt}`,
    '',
    'data/<table>.json — every record of each table, as JSON (one array per file).',
    'csv/<table>.csv   — the same records as CSV (UTF-8 with BOM; open in Excel or Google Sheets).',
    'files/<path>      — every stored file (documents, X-rays, photos, the logo), by its storage path.',
    'einvoice/<file>   — every signed e-invoice document (XML), one file each; keep them for the statutory period.',
    'manifest.json     — counts per table, files, and any file that was missing from storage.',
    'Passwords, second-factor secrets, tokens and channel credentials are never exported.',
    '',
    `تصدير بيانات العيادة — ${clinic.name_ar ?? clinic.name} (${clinic.slug})`,
    `تاريخ الإنشاء: ${generatedAt}`,
    '',
    'data/<table>.json — جميع سجلات كل جدول بصيغة JSON (مصفوفة واحدة لكل ملف).',
    'csv/<table>.csv   — السجلات نفسها بصيغة CSV (UTF-8 مع BOM؛ تُفتح في Excel أو Google Sheets).',
    'files/<path>      — جميع الملفات المخزنة (المستندات والأشعة والصور والشعار) حسب مسار تخزينها.',
    'einvoice/<file>   — جميع مستندات الفوترة الإلكترونية الموقعة (XML) في ملف لكل مستند؛ احتفظ بها للمدة النظامية.',
    'manifest.json     — عدد السجلات لكل جدول والملفات وأي ملف لم يكن موجودًا في التخزين.',
    'لا تُصدَّر كلمات المرور ولا أسرار التحقق الثنائي ولا الرموز ولا بيانات اعتماد القنوات أبدًا.',
    '',
  ].join('\n');

/** Writes one table to two staged files (JSON array and CSV) and returns its row count. */
const stageTable = async (model: string, organizationId: string, dir: string): Promise<{ json: string; csv: string; rows: number }> => {
  const columns = exportedColumns(model);
  const json = path.join(dir, `${tableOf(model)}.json`);
  const csv = path.join(dir, `${tableOf(model)}.csv`);
  const jsonOut = fs.createWriteStream(json);
  const csvOut = fs.createWriteStream(csv);
  // A write error (a full disk) fails the export — it must never reach the process as an unhandled 'error' event.
  let failure: Error | null = null;
  const onError = (err: Error) => {
    failure ??= err;
  };
  jsonOut.on('error', onError);
  csvOut.on('error', onError);
  const write = async (stream: fs.WriteStream, chunk: string | Buffer) => {
    if (failure) throw failure;
    if (!stream.write(chunk)) await once(stream, 'drain');
  };
  try {
    let rows = 0;
    const page = EXPORT_LIMITS.page;
    await write(jsonOut, '[');
    for (let skip = 0; ; skip += page) {
      const found = await repo.pageOf(model, organizationId, columns, skip, page);
      for (let i = 0; i < found.length; i += 1) await write(jsonOut, `${rows + i === 0 ? '' : ','}\n${JSON.stringify(found[i], jsonValue)}`);
      const headers = Object.fromEntries(columns.map((c) => [c, c]));
      const chunk = toCsv(found.map(csvRow), { headers, guardFormulas: true });
      // The first page keeps the BOM and the header line; later pages add a line break and their rows only (toCsv
      // ends without one), and an empty last page adds nothing.
      if (skip === 0) await write(csvOut, chunk);
      else if (found.length > 0) await write(csvOut, Buffer.concat([CRLF, chunk.subarray(chunk.indexOf('\r\n') + 2)]));
      rows += found.length;
      if (found.length < page) break;
    }
    await write(jsonOut, '\n]\n');
    jsonOut.end();
    csvOut.end();
    await Promise.all([once(jsonOut, 'finish'), once(csvOut, 'finish')]);
    return { json, csv, rows };
  } catch (err) {
    jsonOut.destroy();
    csvOut.destroy();
    throw failure ?? err;
  }
};

export const buildArchive = async (
  exportId: string,
  organizationId: string,
  onProgress: (percent: number) => Promise<void> = async () => undefined
): Promise<BuildResult> => {
  const clinic = await repo.organizationBrief(organizationId);
  if (!clinic) throw new Error('tenant-export: organisation not found');
  const generatedAt = new Date().toISOString();
  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), `clinic-export-${exportId}-`));
  const archivePath = path.join(workDir, 'archive.tar.gz');
  try {
    const gzip = zlib.createGzip({ level: 6 });
    const file = fs.createWriteStream(archivePath);
    // pipeline() destroys both streams on a write error, so a tar write waiting for 'drain' rejects instead of hanging.
    const fileDone = pipeline(gzip, file);
    fileDone.catch(() => undefined); // observed below; never an unhandled rejection meanwhile
    const tar = new TarWriter(gzip);
    await tar.addBuffer('README.txt', Buffer.from(README(clinic, generatedAt), 'utf8'));

    const models = exportedModels();
    const keys = [...new Set(await repo.storageKeys(organizationId))];
    const steps = models.length + keys.length;
    let done = 0;
    const tick = async () => {
      done += 1;
      if (done % 5 === 0 || done === steps) await onProgress(Math.min(99, Math.floor((done / Math.max(1, steps)) * 100)));
    };

    const tables: Record<string, number> = {};
    for (const model of models) {
      const staged = await stageTable(model, organizationId, workDir);
      tables[tableOf(model)] = staged.rows;
      for (const [entry, local] of [[`data/${tableOf(model)}.json`, staged.json], [`csv/${tableOf(model)}.csv`, staged.csv]] as const) {
        const { size } = await fs.promises.stat(local);
        await tar.addStream(entry, size, fs.createReadStream(local));
        await fs.promises.unlink(local);
      }
      await tick();
    }

    // 063 (T057): the clinic, as the taxpayer, must keep its tax documents - every signed XML (the cleared copy where ZATCA returned one) is a file of the archive.
    let einvoiceFiles = 0;
    for (let after: string | null = null; ; ) {
      const page = await repo.einvoiceXmlPage(organizationId, after, 200);
      for (const d of page) {
        await tar.addBuffer(`einvoice/${String(d.icv).padStart(8, '0')}-${d.kind === 'credit_note' ? 'credit-note' : 'invoice'}-${d.id.slice(0, 8)}.xml`, Buffer.from(d.cleared_xml ?? d.xml, 'utf8'));
        einvoiceFiles += 1;
      }
      if (page.length < 200) break;
      after = page[page.length - 1].id;
    }

    const missing: string[] = [];
    let fileBytes = 0;
    for (const key of keys) {
      // C1-11: the key is re-checked against this clinic's own prefixes - a row pointing at another clinic's file is reported missing, never archived.
      const opened = await storage().open(key, { organizationId });
      if (!opened) {
        missing.push(key);
      } else {
        await tar.addStream(`files/${key}`, opened.size, opened.stream);
        fileBytes += opened.size;
      }
      await tick();
    }

    const counts = { tables, files: keys.length - missing.length, file_bytes: fileBytes, missing_files: missing, einvoice_xml_files: einvoiceFiles };
    const manifest = { format_version: FORMAT_VERSION, generated_at: generatedAt, clinic: { name: clinic.name, name_ar: clinic.name_ar, slug: clinic.slug }, ...counts };
    await tar.addBuffer('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));
    await tar.finish();
    await fileDone;

    const key = exportKey(organizationId, exportId);
    const { size } = await fs.promises.stat(archivePath);
    await putFileInto(storage(), key, archivePath, 'application/gzip');
    return { storage_key: key, size_bytes: size, counts };
  } finally {
    await fs.promises.rm(workDir, { recursive: true, force: true });
  }
};
