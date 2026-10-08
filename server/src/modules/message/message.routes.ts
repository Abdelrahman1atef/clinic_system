import { Router } from 'express';
import { patientMessages, preview, send } from './message.controller';
import { validateComposeMessage, validatePatientMessages } from './message.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/**
 * 023 (MVP v1.18 §13 rules 11–20, §20 *Messages*). 422 for field errors, as the other 023 routes.
 * Mounted at /api/v1/messages: preview and manual send (Messages Send). A send is audited by the message service
 * (`message` create, without the text); `messages` is not a registry resource, so the middleware records nothing.
 */
const validate422 = validateRequestWith(422);

const router = Router();
router.use(authenticate);
router.post('/preview', requirePermission('messages', 'send'), validateComposeMessage, validate422, preview);
router.post('/send', requirePermission('messages', 'send'), validateComposeMessage, validate422, send);

export default router;

/**
 * Mounted at /api/v1/patients/:id/messages before the patients router: the patient's history (Messages Read — the
 * doctor's summary scope: own patients, payment texts withheld; research R10).
 */
export const patientMessageRoutes = Router({ mergeParams: true });
patientMessageRoutes.use(authenticate);
patientMessageRoutes.get('/', requirePermission('messages', 'read'), validatePatientMessages, validate422, patientMessages);
