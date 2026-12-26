import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { withRequestOrganization } from '../../config/db';
import { createdResponse, successResponse } from '../../utils/response';
import { forbidden } from '../../shared/errors';
import { locationBody, warehouseBody, warehouseUpdateBody } from './warehouse.validator';
import * as service from './warehouse.service';

// A support session sees a clinic's screens but does not rearrange its stores: the same rule the stock writes follow.
const rejectSupport = (req: AuthRequest) => { if (req.supportSession) throw forbidden(); };

const meta = (req: AuthRequest) => ({ ip_address: req.ip ?? null, user_agent: req.get('user-agent') ?? null });

export async function list(req: AuthRequest, res: Response) {
  const { organization_id: organizationId } = currentUser(req);
  const branch = typeof req.query.branch_id === 'string' ? req.query.branch_id : undefined;
  return successResponse(res, await withRequestOrganization(organizationId, () => service.list({ id: currentUser(req).id, organization_id: organizationId }, branch)));
}

export async function create(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = warehouseBody(req);
  const row = await withRequestOrganization(organizationId, () => service.create(
    { branch_id: body.branch_id, code: body.code, name: body.name, name_ar: body.name_ar ?? null, is_default: body.is_default },
    { id: actorId, organization_id: organizationId },
    meta(req)
  ));
  return createdResponse(res, row);
}

export async function update(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const row = await withRequestOrganization(organizationId, () => service.update(
    String(req.params.id), warehouseUpdateBody(req), { id: actorId, organization_id: organizationId }, meta(req)
  ));
  return successResponse(res, row);
}

export async function makeDefault(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const row = await withRequestOrganization(organizationId, () => service.setDefault(String(req.params.id), { id: actorId, organization_id: organizationId }, meta(req)));
  return successResponse(res, row);
}

export async function listLocations(req: AuthRequest, res: Response) {
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, await withRequestOrganization(organizationId, () => service.listLocationsIn(String(req.params.id), { id: currentUser(req).id, organization_id: organizationId })));
}

export async function createLocation(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = locationBody(req);
  const row = await withRequestOrganization(organizationId, () => service.createLocation(
    { warehouse_id: String(req.params.id), code: body.code, name: body.name, name_ar: body.name_ar ?? null, is_default: body.is_default },
    { id: actorId, organization_id: organizationId },
    meta(req)
  ));
  return createdResponse(res, row);
}

export async function makeLocationDefault(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const row = await withRequestOrganization(organizationId, () => service.setDefaultLocation(String(req.params.id), { id: actorId, organization_id: organizationId }, meta(req)));
  return successResponse(res, row);
}
