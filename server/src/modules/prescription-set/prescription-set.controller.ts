import { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { createdResponse, successResponse } from '../../utils/response';
import * as permissionService from '../permission/permission.service';
import * as service from './prescription-set.service';

/** 053 phase 1b (MVP v1.51 §28 RX18): thin handlers — every rule lives in `prescription-set.service.ts`. */

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id, sid } = currentUser(req);
  return { id, organization_id, branch_id, sid };
};

/** Prescriptions Write keeps personal sets; Drug Catalog Write keeps the clinic's. */
const grantsOf = async (req: Request): Promise<service.Grants> => {
  const held = (await permissionService.effectivePermissions(currentUser(req).id)) ?? [];
  const has = (resource: string, action: string) => held.some((p) => p.resource === resource && p.action === action);
  return { write: has('prescriptions', 'write'), catalog: has('drug_catalog', 'write') };
};

const bodyOf = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

export const list = async (req: Request, res: Response) =>
  successResponse(res, await service.listForVisit(actorOf(req), typeof req.query.encounter_id === 'string' && req.query.encounter_id ? req.query.encounter_id : undefined));

export const manage = async (req: Request, res: Response) => successResponse(res, await service.manage(actorOf(req)));

export const create = async (req: Request, res: Response) =>
  createdResponse(res, await service.create(bodyOf(req), actorOf(req), await grantsOf(req)), 'messages.prescription_set_saved');

export const update = async (req: Request, res: Response) =>
  successResponse(res, await service.update(req.params.id as string, bodyOf(req), actorOf(req), await grantsOf(req)), 'messages.prescription_set_saved');

export const remove = async (req: Request, res: Response) =>
  successResponse(res, await service.remove(req.params.id as string, actorOf(req), await grantsOf(req)), 'messages.prescription_set_deleted');
