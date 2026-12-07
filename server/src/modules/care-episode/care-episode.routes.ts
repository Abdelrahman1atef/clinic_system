import { Router } from 'express';
import { body, param, query } from 'express-validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';
import { currentUser } from '../../middleware/auth.middleware';
import * as controller from './care-episode.controller';

const router = Router({ caseSensitive: true });
router.use(authenticate);
const takeoverLimit = rateLimit({ bucket: 'care-episode-takeover', limit: 5, windowSeconds: 300, key: (req) => currentUser(req).id, failOpen: false });
const assignmentReason = [
  body('expected_revision').isInt({ min: 1 }).toInt(),
  body('target_user_id').isUUID(),
  body('idempotency_key').isString().trim().isLength({ min: 8, max: 128 }),
  body('reason_category').isString().trim().isLength({ min: 1, max: 48 }),
  body('reason').isString().trim().isLength({ min: 10, max: 500 }),
  body('evidence_reference').optional().isString().trim().isLength({ max: 255 }),
];

router.get('/encounters/:parentId/assignment-context', requirePermission('care_episodes', 'read_context'), param('parentId').isUUID(), validateRequest, controller.encounterAssignmentContext);
router.get('/appointments/:parentId/assignment-context', requirePermission('care_episodes', 'read_context'), param('parentId').isUUID(), validateRequest, controller.appointmentAssignmentContext);
router.get('/assignment-targets', requireAnyPermission(['care_episodes', 'transfer'], ['care_episodes', 'handover_desk'], ['care_episodes', 'resolve_assignment']),
  query('parent_type').isIn(['appointment', 'encounter']), query('parent_id').isUUID(), query('kind').isIn(['provider', 'receptionist']), validateRequest, controller.assignmentTargets);
router.get('/transfers/mine', requireAnyPermission(['care_episodes', 'accept_transfer'], ['care_episodes', 'transfer'], ['care_episodes', 'handover_desk'], ['care_episodes', 'resolve_assignment']), controller.myTransferOffers);

router.get(
  '/encounters/:encounterId/takeover-context',
  requirePermission('care_episodes', 'read_context'),
  param('encounterId').isUUID(),
  validateRequest,
  controller.takeoverContext,
);
router.post(
  '/encounters/:encounterId/takeover',
  requirePermission('care_episodes', 'takeover'),
  takeoverLimit,
  param('encounterId').isUUID(),
  body('expected_revision').isInt({ min: 1 }).toInt(),
  body('idempotency_key').isString().trim().isLength({ min: 8, max: 128 }),
  body('reason').isString().trim().isLength({ min: 10, max: 500 }),
  body('confirm').isBoolean().toBoolean(),
  validateRequest,
  controller.takeover,
);
router.post('/encounters/:encounterId/provider-transfers', requirePermission('care_episodes', 'transfer'), param('encounterId').isUUID(), ...assignmentReason, validateRequest, controller.providerTransferOffer);
router.post('/encounters/:encounterId/desk-handovers', requirePermission('care_episodes', 'handover_desk'), param('encounterId').isUUID(), ...assignmentReason, validateRequest, controller.deskHandoverOffer);
router.post('/encounters/:encounterId/resolve-assignment', requirePermission('care_episodes', 'resolve_assignment'), param('encounterId').isUUID(), ...assignmentReason, validateRequest, controller.resolveMissingAssignment);
router.post('/appointments/:appointmentId/provider-transfers', requirePermission('care_episodes', 'transfer'), param('appointmentId').isUUID(), ...assignmentReason, validateRequest, controller.providerTransferOffer);
router.post('/appointments/:appointmentId/desk-handovers', requirePermission('care_episodes', 'handover_desk'), param('appointmentId').isUUID(), ...assignmentReason, validateRequest, controller.deskHandoverOffer);
router.post('/appointments/:appointmentId/resolve-assignment', requirePermission('care_episodes', 'resolve_assignment'), param('appointmentId').isUUID(), ...assignmentReason, validateRequest, controller.resolveMissingAssignment);
router.post('/transfers/:offerId/accept', requirePermission('care_episodes', 'accept_transfer'), param('offerId').isUUID(), validateRequest, controller.acceptTransfer);
router.post('/transfers/:offerId/reject', requirePermission('care_episodes', 'accept_transfer'), param('offerId').isUUID(), validateRequest, controller.rejectTransfer);
router.post('/transfers/:offerId/withdraw', requireAnyPermission(['care_episodes', 'transfer'], ['care_episodes', 'handover_desk'], ['care_episodes', 'resolve_assignment']), param('offerId').isUUID(), validateRequest, controller.withdrawTransfer);

export default router;
