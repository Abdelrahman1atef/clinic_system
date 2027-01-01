import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { badRequest, forbidden } from '../../shared/errors';
import { successResponse } from '../../utils/response';
import { TOGGLEABLE_MODULE_KEYS } from '../../config/modules';
import { moduleStates, setModuleEnabled, setSpecialtyEnabled, specialtyStates } from './entitlement.service';
import { storeFor } from '../plan/store.service';

/**
 * 028: the entitlement resolver has no HTTP surface of its own - a session carries what the clinic can do. T139 adds the one thing a resolver cannot
 * answer: the Owner's own switches, which are written here and read back here.
 */

/** A support session may read, but a switch changes what the clinic can do and is the Owner's own act. */
const rejectSupport = (req: AuthRequest) => {
  if (req.supportSession) throw forbidden();
};

/**
 * 079 WP-24 T140-01: the clinic's own store - every module with the state the resolver gives it, the prerequisite that is missing, and the reason a purchase
 * would not fix it. Read-only: the store has no write path to entitlements, and a purchase is the platform's assisted sale (T141-01) writing a grant.
 */
export async function getStore(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, { modules: await storeFor(organizationId) });
}

/** T139: every module the Owner can switch, and every specialty the clinic holds, in one list with its state, who set it and when. */
export async function getModules(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  const [modules, specialties] = await Promise.all([moduleStates(organizationId), specialtyStates(organizationId)]);
  return successResponse(res, { modules, specialties });
}

/**
 * T139: one switch, on or off. The key is refused unless it names a module the Owner may switch - the essential ones are what a clinic is, and the
 * route is where that rule is enforced rather than only in the screen that offers the switch.
 */
export async function postModule(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const key = String(req.params.key ?? '');
  if (!TOGGLEABLE_MODULE_KEYS.includes(key)) throw badRequest('errors.module_not_toggleable');
  const body = req.body as { enabled?: unknown } | undefined;
  if (!body || typeof body.enabled !== 'boolean') throw badRequest('errors.module_switch_needs_enabled');
  await setModuleEnabled({ organizationId, key, enabled: body.enabled, actorId });
  // The answer is the new state of every switch, so the screen does not have to guess what changed or re-read to find out.
  const [modules, specialties] = await Promise.all([moduleStates(organizationId), specialtyStates(organizationId)]);
  return successResponse(res, { modules, specialties });
}

/**
 * T139: switch a specialty off, or back on. Off stops new work in it and keeps the records the clinic already holds; the primary specialty is refused
 * in the service, because a clinic with no specialty has no catalogue to work from.
 */
export async function postSpecialty(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const slug = String(req.params.slug ?? '');
  const body = req.body as { enabled?: unknown } | undefined;
  if (!body || typeof body.enabled !== 'boolean') throw badRequest('errors.module_switch_needs_enabled');
  await setSpecialtyEnabled({ organizationId, slug, enabled: body.enabled, actorId });
  const [modules, specialties] = await Promise.all([moduleStates(organizationId), specialtyStates(organizationId)]);
  return successResponse(res, { modules, specialties });
}
