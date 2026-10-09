import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { currentUser } from '../../middleware/auth.middleware';
import { noContentResponse } from '../../utils/response';
import * as clientErrorService from './client-error.service';

export const reportClientError = async (req: Request, res: Response) => {
  const input = matchedData(req, { locations: ['body'] }) as clientErrorService.ClientErrorInput;
  const user = currentUser(req);
  clientErrorService.recordClientError(input, { id: user.id, organization_id: user.organization_id });
  return noContentResponse(res);
};
