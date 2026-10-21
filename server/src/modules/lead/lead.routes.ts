import { Router } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import * as controller from './lead.controller';
import {
  validateCreateLead, validateDemoRequest, validateDemoUpdate, validateErase, validateEvent, validateLeadId, validateListLeads, validateMatch, validateMerge,
  validateSpecialtyRequest, validateUpdateLead, validateDemand, validateFunnel, validateMapRequest,
} from './lead.validator';
import { requireStepUp } from '../../middleware/step-up.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { authenticatePlatform, type PlatformRequest } from '../../middleware/platform-auth.middleware';
import { requirePlatformPermission } from '../../middleware/platform-role.middleware';
import { platformCan } from '../../config/platform-permissions';
import { errorResponse } from '../../utils/response';
import { uuidParam } from '../../shared/validation';

/**
 * 028 US12 (contracts/platform-api.md *Registry, leads*, MVP v1.23 §26 G5–G13): the lead book. Reads need `leads:read`, writes
 * `leads:write` (platform owners and support), erasure `leads:erase` plus a fresh code, the CSV form `leads:export` plus a fresh
 * code. Validation answers 422 as the contract names. `/leads/match` and `/leads/due-for-anonymisation` come before `/leads/:id`.
 */
const router = Router({ caseSensitive: true });
const invalid = validateRequestWith(422);

/** The CSV form of the list needs `leads:export` on top of `leads:read`, and a fresh code. */
const csvOnly = (guard: RequestHandler): RequestHandler => (req: Request, res: Response, next: NextFunction) => (req.query.format === 'csv' ? guard(req, res, next) : next());
const csvPermission: RequestHandler = (req, res, next) => {
  const admin = (req as PlatformRequest).platformAdmin;
  if (!admin || !platformCan(admin.role, 'leads:export')) return errorResponse(res, 403, 'errors.platform_forbidden');
  return next();
};

const read = [authenticatePlatform, requirePlatformPermission('leads:read')];
const write = [authenticatePlatform, requirePlatformPermission('leads:write')];

router.get('/leads', ...read, csvOnly(csvPermission), csvOnly(requireStepUp), validateListLeads, invalid, controller.list);
router.get('/leads/match', ...write, validateMatch, invalid, controller.match);
router.get('/leads/due-for-anonymisation', ...read, controller.due);
router.post('/leads', ...write, validateCreateLead, invalid, controller.create);
router.get('/leads/:id', ...read, validateLeadId, invalid, controller.get);
router.patch('/leads/:id', ...write, validateUpdateLead, invalid, controller.update);
router.post('/leads/:id/events', ...write, validateEvent, invalid, controller.addEvent);
router.post('/leads/:id/specialty-requests', ...write, validateSpecialtyRequest, invalid, controller.addRequest);
router.post('/leads/:id/demo-requests', ...write, validateDemoRequest, invalid, controller.addDemo);
router.patch('/demo-requests/:id', ...write, validateDemoUpdate, invalid, controller.updateDemo);
router.post('/leads/:id/merge', ...write, validateMerge, invalid, controller.merge);
router.post('/leads/:id/erase', authenticatePlatform, requirePlatformPermission('leads:erase'), requireStepUp, validateErase, invalid, controller.erase);

const demandRead = [authenticatePlatform, requirePlatformPermission('demand:read')];
router.get('/specialty-demand', ...demandRead, validateDemand, invalid, controller.demand);
router.get('/funnel', ...demandRead, validateFunnel, invalid, controller.funnel);
router.post('/specialty-requests/:id/map', ...write, validateMapRequest, invalid, controller.mapRequest);

// Progress notices for a specialty that reached beta or available (FR-048, G3): registry writers only.
router.post('/specialties/:id/notify-requesters', authenticatePlatform, requirePlatformPermission('registry:write'), uuidParam('id'), invalid, controller.notifyRequesters);

export default router;
