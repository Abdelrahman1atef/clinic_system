import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { badRequest, forbidden } from '../../shared/errors';
import { successResponse } from '../../utils/response';
import { TOGGLEABLE_MODULE_KEYS } from '../../config/modules';
import { moduleStates, setModuleEnabled } from './entitlement.service';

/**
 * 028: the entitlement resolver has no HTTP surface of its own - a session carries what the clinic can do. T139 adds the one thing a resolver cannot
 * answer: the Owner's own switches, which are written here and read back here.
 */

/** A support session may read, but a switch changes what the clinic can do and is the Owner's own act. */
const rejectSupport = (req: AuthRequest) => {
  if (req.supportSession) throw forbidden();
};

/** T139: every module the Owner can switch, with its state, who set it and when. */
export async function getModules(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  const modules = await moduleStates(organizationId);
  return successResponse(res, { modules });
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
  const modules = await moduleStates(organizationId);
  return successResponse(res, { modules });
}
