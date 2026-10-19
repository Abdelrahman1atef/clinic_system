import { Router } from 'express';
import { listMessages, patientMessages, preview, resend, send } from './message.controller';
import { validateComposeMessage, validateListMessages, validatePatientMessages, validateResend } from './message.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/**
 * 023 (MVP v1.18 §13 rules 11–20, §20 *Messages*). 422 for field errors, as the other 023 routes.
 * Mounted at /api/v1/messages: the branch's message log (full Messages Read — the doctor's summary scope is refused by
 * the service, research R10), preview, manual send and resend (Messages Send). A send or a resend is audited by the
 * message service (`message` create, without the text); `messages` is not a registry resource, so the middleware
 * records nothing.
 */
const validate422 = validateRequestWith(422);

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', requirePermission('messages', 'read'), validateListMessages, validate422, listMessages);
router.post('/preview', requirePermission('messages', 'send'), validateComposeMessage, validate422, preview);
router.post('/send', requirePermission('messages', 'send'), validateComposeMessage, validate422, send);
router.post('/:id/resend', requirePermission('messages', 'send'), validateResend, validate422, resend);

export default router;

/**
 * Mounted at /api/v1/patients/:id/messages before the patients router: the patient's history (Messages Read — the
 * doctor's summary scope: own patients, payment texts withheld; research R10).
 */
export const patientMessageRoutes = Router({ mergeParams: true, caseSensitive: true });
patientMessageRoutes.use(authenticate);
patientMessageRoutes.get('/', requirePermission('messages', 'read'), validatePatientMessages, validate422, patientMessages);
