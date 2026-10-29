import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { createdResponse, successResponse } from '../../utils/response';
import * as permissionService from '../permission/permission.service';
import * as service from './drug-catalog.service';
import type { CatalogStatus } from './drug-catalog.constants';

/** 053 (MVP v1.51 §28 RX13): thin handlers — every rule lives in `drug-catalog.service.ts`. */

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id } = currentUser(req);
  return { id, organization_id };
};

/** Whether the caller keeps the list (a status other than active is theirs only). */
const canManage = async (req: Request): Promise<boolean> =>
  ((await permissionService.effectivePermissions(currentUser(req).id)) ?? []).some((p) => p.resource === 'drug_catalog' && p.action === 'write');

export const search = async (req: Request, res: Response) => {
  const q = matchedData(req, { locations: ['query'] }) as { q?: string; all?: string; status?: CatalogStatus; page?: number; limit?: number };
  const result = await service.search(currentUser(req).organization_id, { ...q, all: q.all === 'true' }, await canManage(req));
  return successResponse(res, result);
};

export const create = async (req: Request, res: Response) => createdResponse(res, await service.createItem(req.body, actorOf(req)), 'messages.drug_saved');

export const update = async (req: Request, res: Response) =>
  successResponse(res, await service.updateItem(req.params.id as string, req.body, currentUser(req).organization_id), 'messages.drug_saved');

export const activate = async (req: Request, res: Response) =>
  successResponse(res, await service.setActive(req.params.id as string, true, currentUser(req).organization_id), 'messages.drug_activated');

export const deactivate = async (req: Request, res: Response) =>
  successResponse(res, await service.setActive(req.params.id as string, false, currentUser(req).organization_id), 'messages.drug_deactivated');
