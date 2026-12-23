import { Router } from 'express';
import { param } from 'express-validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';
import { currentUser } from '../../middleware/auth.middleware';
import * as controller from './care-episode.controller';
import { assignmentReason, assignmentTargetsQuery, takeoverBody } from './care-episode.validator';

const router = Router({ caseSensitive: true });
router.use(authenticate);
const takeoverLimit = rateLimit({ bucket: 'care-episode-takeover', limit: 5, windowSeconds: 300, key: (req) => currentUser(req).id, failOpen: false });
router.get('/policy', controller.policyStatus);
router.get('/takeover-candidates', requirePermissions(['care_episodes', 'read_context'], ['care_episodes', 'takeover']), controller.discoverTakeovers);
router.get('/encounters/:parentId/assignment-context', requirePermission('care_episodes', 'read_context'), param('parentId').isUUID(), validateRequest, controller.encounterAssignmentContext);
router.get('/appointments/:parentId/assignment-context', requirePermission('care_episodes', 'read_context'), param('parentId').isUUID(), validateRequest, controller.appointmentAssignmentContext);
router.get('/assignment-targets', requireAnyPermission(['care_episodes', 'transfer'], ['care_episodes', 'handover_desk'], ['care_episodes', 'resolve_assignment'], ['care_episodes', 'reassign_provider']),
  ...assignmentTargetsQuery, validateRequest, controller.assignmentTargets);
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
  ...takeoverBody,
  validateRequest,
  controller.takeover,
);
router.post('/encounters/:encounterId/provider-transfers', requirePermission('care_episodes', 'transfer'), param('encounterId').isUUID(), ...assignmentReason, validateRequest, controller.providerTransferOffer);
// 2026-12-23 manager reassignment: immediate, so it is its own route with its own capability rather than an offer that waits
// for a doctor who has gone home. It is addressed by the episode, not by the appointment or encounter, so the audit
// middleware records the change itself against the episode (a parent-based path is one the generic audit parser cannot
// resolve, and this write is a real update of that row). The doctor-to-doctor offer above is unchanged.
router.post('/:episodeId/provider-reassignments', requirePermission('care_episodes', 'reassign_provider'), param('episodeId').isUUID(), ...assignmentReason, validateRequest, controller.providerReassignment);
router.post('/encounters/:encounterId/desk-handovers', requirePermission('care_episodes', 'handover_desk'), param('encounterId').isUUID(), ...assignmentReason, validateRequest, controller.deskHandoverOffer);
router.post('/encounters/:encounterId/resolve-assignment', requirePermission('care_episodes', 'resolve_assignment'), param('encounterId').isUUID(), ...assignmentReason, validateRequest, controller.resolveMissingAssignment);
router.post('/appointments/:appointmentId/provider-transfers', requirePermission('care_episodes', 'transfer'), param('appointmentId').isUUID(), ...assignmentReason, validateRequest, controller.providerTransferOffer);
router.post('/appointments/:appointmentId/desk-handovers', requirePermission('care_episodes', 'handover_desk'), param('appointmentId').isUUID(), ...assignmentReason, validateRequest, controller.deskHandoverOffer);
router.post('/appointments/:appointmentId/resolve-assignment', requirePermission('care_episodes', 'resolve_assignment'), param('appointmentId').isUUID(), ...assignmentReason, validateRequest, controller.resolveMissingAssignment);
router.post('/transfers/:offerId/accept', requirePermission('care_episodes', 'accept_transfer'), param('offerId').isUUID(), validateRequest, controller.acceptTransfer);
router.post('/transfers/:offerId/reject', requirePermission('care_episodes', 'accept_transfer'), param('offerId').isUUID(), validateRequest, controller.rejectTransfer);
router.post('/transfers/:offerId/withdraw', requireAnyPermission(['care_episodes', 'transfer'], ['care_episodes', 'handover_desk'], ['care_episodes', 'resolve_assignment']), param('offerId').isUUID(), validateRequest, controller.withdrawTransfer);

export default router;
