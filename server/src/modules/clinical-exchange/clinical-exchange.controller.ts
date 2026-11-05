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
      mimeType: 'application/octet-stream',
      // A pseudonymised file must not carry the patient's id anywhere, the download name included - and it is the service that says whether the file was anonymised (a role may be held to it) (C4-20 review).
      fileName: result.anonymised ? 'clinical-export-anonymised.csv' : `clinical-export-${req.params.id}.csv`,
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
      mimeType: 'application/octet-stream',
      fileName: `cohort-export.csv`,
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
