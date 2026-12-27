import { Request, Response } from 'express';
import { Readable } from 'stream';
import * as clinicalExchangeService from './clinical-exchange.service';
import { currentUser } from '../../middleware/auth.middleware';
import { noContentResponse, successResponse, createdResponse, fileResponse } from '../../utils/response';
import type { ExportFormat, ExportPart } from './clinical-exchange.constants';

export const createReportEvent = async (req: Request, res: Response) => {
  await clinicalExchangeService.recordReportEvent(currentUser(req), req.body);
  return noContentResponse(res);
};

/** `<stem>-<parts>-<YYYY-MM-DD>.csv`: the file number or the stem says whose, the parts say what, the clinic's day says when. A stored file number is made safe for a file name. */
const exportFileName = async (req: Request, stem: string, parts: readonly string[]): Promise<string> => {
  const safe = (text: string) => text.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '');
  return `${safe(stem)}-${parts.map(safe).join('+')}-${await clinicalExchangeService.exportDay(currentUser(req).organization_id)}.csv`;
};

const partsOf = (raw: unknown): ExportPart[] => {
  const str = typeof raw === 'string' ? raw : 'chart';
  return str.split(',').map((s) => s.trim()).filter(Boolean) as ExportPart[];
};

export const exportPatient = async (req: Request, res: Response) => {
  const query = {
    format: (req.query.format as ExportFormat) ?? 'json',
    parts: partsOf(req.query.parts),
    anonymise: req.query.anonymise !== 'false',
  };
  const result = await clinicalExchangeService.exportPatient(currentUser(req), req.params.id as string, query);
  if (result.format === 'csv') {
    const buf = result.payload as Buffer;
    return fileResponse(res, {
      stream: Readable.from(buf),
      size: buf.length,
      // v1.63.16 (062 FR-040): a CSV is served as one (Excel and other tools open it by its type), under a name that says which file it is.
      mimeType: 'text/csv; charset=utf-8',
      // A pseudonymised file must not carry the patient's id anywhere, the download name included - and it is the service that says whether the file was anonymised (a role may be held to it) (C4-20 review).
      // An identified file is named by the file number (never the patient's UUID), the parts and the day.
      fileName: await exportFileName(req, result.anonymised ? 'clinical-export-anonymised' : `clinical-export-${result.patient_number}`, query.parts),
      inline: false,
    });
  }
  return successResponse(res, result.payload);
};

export const exportPerioQr = async (req: Request, res: Response) => {
  const result = await clinicalExchangeService.exportPerioQr(currentUser(req), req.params.id as string);
  return successResponse(res, result);
};

export const exportCohort = async (req: Request, res: Response) => {
  const result = await clinicalExchangeService.exportCohort(currentUser(req), req.body);
  if (result.format === 'csv') {
    const buf = result.payload as Buffer;
    return fileResponse(res, {
      stream: Readable.from(buf),
      size: buf.length,
      mimeType: 'text/csv; charset=utf-8',
      fileName: await exportFileName(req, 'cohort-export', [req.body.kind ?? 'chart']),
      inline: false,
    });
  }
  return successResponse(res, result.payload);
};

export const previewImport = async (req: Request, res: Response) => {
  const result = await clinicalExchangeService.previewImport(
    currentUser(req),
    req.params.id as string,
    req.file as unknown as { buffer: Buffer; originalname: string }
  );
  return createdResponse(res, result);
};

export const applyImport = async (req: Request, res: Response) => {
  const result = await clinicalExchangeService.applyImport(currentUser(req), req.params.id as string, req.body);
  return successResponse(res, result);
};

export const discardImport = async (req: Request, res: Response) => {
  const result = await clinicalExchangeService.discardImport(currentUser(req), req.params.id as string);
  return successResponse(res, result);
};
