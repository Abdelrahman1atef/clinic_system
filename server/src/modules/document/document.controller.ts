import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { createdResponse, successResponse, fileResponse } from '../../utils/response';
import { pick } from '../../shared/validation';
import * as service from './document.service';

const UPLOAD_FIELDS = ['patient_id', 'category', 'title', 'description', 'encounter_id', 'is_private', 'tooth_numbers'] as const;
const UPDATE_FIELDS = ['category', 'title', 'description', 'tooth_numbers', 'is_private', 'encounter_id'] as const;

export const upload = async (req: Request, res: Response) => {
  const viewer = await service.viewerOf(currentUser(req));
  const body = pick(req.body as Record<string, unknown>, UPLOAD_FIELDS) as unknown as service.UploadInput;
  const dto = await service.upload(body, req.file as unknown as { buffer: Buffer; originalname: string }, viewer);
  return createdResponse(res, dto, 'messages.document_uploaded');
};

export const list = async (req: Request, res: Response) => {
  const viewer = await service.viewerOf(currentUser(req));
  const query = matchedData(req, { locations: ['query'] }) as service.ListQuery;
  const result = await service.listForPatient(req.params.patientId as string, query, viewer);
  return successResponse(res, result);
};

export const toothCounts = async (req: Request, res: Response) => {
  const viewer = await service.viewerOf(currentUser(req));
  return successResponse(res, await service.toothCounts(req.params.patientId as string, viewer));
};

export const getOne = async (req: Request, res: Response) => {
  const viewer = await service.viewerOf(currentUser(req));
  const dto = await service.getOne(req.params.id as string, viewer);
  return successResponse(res, dto);
};

export const download = async (req: Request, res: Response) => {
  const viewer = await service.viewerOf(currentUser(req));
  const query = matchedData(req, { locations: ['query'] }) as { inline?: boolean };
  const file = await service.openFile(req.params.id as string, viewer);
  return fileResponse(res, { ...file, inline: query.inline === true });
};

export const update = async (req: Request, res: Response) => {
  const viewer = await service.viewerOf(currentUser(req));
  const body = pick(req.body as Record<string, unknown>, UPDATE_FIELDS) as unknown as service.UpdateInput;
  const dto = await service.update(req.params.id as string, body, viewer);
  return successResponse(res, dto, 'messages.document_updated');
};

export const archive = async (req: Request, res: Response) => {
  const viewer = await service.viewerOf(currentUser(req));
  const dto = await service.archive(req.params.id as string, viewer);
  return successResponse(res, dto, 'messages.document_archived');
};

export const restore = async (req: Request, res: Response) => {
  const viewer = await service.viewerOf(currentUser(req));
  const dto = await service.restore(req.params.id as string, viewer);
  return successResponse(res, dto, 'messages.document_restored');
};
