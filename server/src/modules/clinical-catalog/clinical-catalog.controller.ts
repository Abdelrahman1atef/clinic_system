import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as catalogService from './clinical-catalog.service';
import * as permissionService from '../permission/permission.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import * as auditService from '../audit/audit.service';

const orgOf = (req: Request) => currentUser(req).organization_id;

export const searchCatalog = async (req: Request, res: Response) => {
  const query = matchedData(req, { locations: ['query'] }) as catalogService.SearchQuery;
  // Inactive entries are for the admin page: only `clinical_catalog:write` holders may ask for them.
  const held = (await permissionService.effectivePermissions(currentUser(req).id)) ?? [];
  const canManage = held.some((p) => p.resource === 'clinical_catalog' && p.action === 'write');
  return successResponse(res, await catalogService.search(orgOf(req), query, canManage));
};

export const listPatientOptions = async (req: Request, res: Response) => {
  const query = matchedData(req, { locations: ['query'] }) as Pick<catalogService.SearchQuery, 'kind' | 'page' | 'limit'>;
  const options = await catalogService.search(orgOf(req), { kind: 'chronic_condition', ...query, all: true }, false);
  return successResponse(res, options);
};

export const createCatalogItem = async (req: Request, res: Response) =>
  createdResponse(res, await catalogService.createItem(req.body, orgOf(req)), 'messages.catalog_item_added');

export const updateCatalogItem = async (req: Request, res: Response) =>
  successResponse(res, await catalogService.updateItem(req.params.id as string, req.body, orgOf(req)), 'messages.catalog_item_updated');

export const deactivateCatalogItem = async (req: Request, res: Response) =>
  successResponse(res, await catalogService.setActive(req.params.id as string, false, orgOf(req)), 'messages.catalog_item_updated');

export const activateCatalogItem = async (req: Request, res: Response) =>
  successResponse(res, await catalogService.setActive(req.params.id as string, true, orgOf(req)), 'messages.catalog_item_updated');

export const listContentUpdates = async (req: Request, res: Response) =>
  successResponse(res, { items: await catalogService.contentUpdates(orgOf(req)) });

/**
 * #604: the middleware audits by `:id`, and these routes carry a seed key instead - so the decision is recorded here,
 * against the row it changed, with the same fields the middleware would have written.
 */
const recordDecision = (req: Request, result: { seed_key: string; id: string }, decision: string) => {
  const user = currentUser(req);
  void auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id ?? null,
    user_id: user.id,
    action: 'update',
    entity_type: 'clinical_catalog_item',
    entity_id: result.id,
    description: `shipped content ${decision} (${result.seed_key})`,
    changes: null,
    ip_address: clientIp(req),
    user_agent: userAgent(req),
  });
};

export const applyContentUpdate = async (req: Request, res: Response) => {
  const result = await catalogService.applyContentUpdate(req.params.seed_key as string, orgOf(req));
  recordDecision(req, result, 'applied');
  return successResponse(res, result);
};

export const keepContentUpdate = async (req: Request, res: Response) => {
  const result = await catalogService.keepContentUpdate(req.params.seed_key as string, orgOf(req));
  recordDecision(req, result, 'kept');
  return successResponse(res, result);
};
