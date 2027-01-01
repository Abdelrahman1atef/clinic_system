import { Request, Response } from 'express';
import { matchedData } from 'express-validator';

import { currentUser } from '../../middleware/auth.middleware';
import { errorResponse, successResponse } from '../../utils/response';
import * as service from '../../shared/licence/licence.service';

/**
 * The Owner's two answers about this installation's licence: what state it is in, and the import of a renewed one.
 *
 * Both are settings-level (`organization:write` at the route), because a licence is the clinic's, not a person's, and the import is the one action that
 * changes what the whole clinic may do. Nothing here is a kill switch: the state is reported, and the three gates are read by the things that use
 * them - clinical use and local backup are not this route's to close.
 */

/** The current state, with the two values the Owner needs to order or renew and the sentence for the screen. */
export const state = async (_req: Request, res: Response) => successResponse(res, await service.status());

/**
 * Importing a renewed licence.
 *
 * A refusal is a 422 with the sentence the file earned: the screen shows it as it is, because "the signature does not match its contents" is what
 * tells a clinic to ask us for the file again, and a generic failure would send them to reinstall a product that is working.
 */
export const importFile = async (req: Request, res: Response) => {
  const { text } = matchedData(req, { locations: ['body'] }) as { text: string };
  const result = await service.importLicence({ text, user: currentUser(req) });
  if (!result.ok) {
    return errorResponse(res, 422, 'errors.licence_refused', { code: 'licence_refused', refusal: result.refusal });
  }
  return successResponse(res, result.status);
};
