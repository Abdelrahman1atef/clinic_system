import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import * as c from './campaign.controller';
import {
  validateCampaignId, validateCampaignInput, validateCancel, validateListCampaigns, validateListRecipients, validateSegmentParam,
} from './campaign.validator';

/**
 * Mounted at /api/v1/segments/:id/send-message, before the segment router (024, MVP v1.19 §14 rule 12, §20 notes):
 * the campaign dry run (`/preview`) and its creation — Segmentation Write **and** Messages Send (Owner, Admin; a
 * receptionist sends one-patient messages but no campaign). Refusals in the contract's order: 422 for a malformed id,
 * 404 for the segment, 422 for the body's shapes, then the service's. The creation is recorded by the service (`campaign`
 * create — `send-message` is `selfAudited` on the `segments` registry entry); the dry run is not recorded.
 */
const validate422 = validateRequestWith(422);
const senders = requirePermissions(['segmentation', 'write'], ['messages', 'send']);
const readers = requirePermission('segmentation', 'read');

export const segmentCampaignRoutes = Router({ mergeParams: true, caseSensitive: true });
segmentCampaignRoutes.use(authenticate);
segmentCampaignRoutes.post('/preview', senders, validateSegmentParam, validate422, c.requireSegment, validateCampaignInput, validate422, c.preview);
segmentCampaignRoutes.post('/', senders, validateSegmentParam, validate422, c.requireSegment, validateCampaignInput, validate422, c.create);

/**
 * Mounted at /api/v1/campaigns (024 US5, MVP v1.19 §14 rules 15–18, §20 notes; FR-019, FR-020): Segmentation Read (Owner,
 * Admin) lists the campaigns, opens one and pages its recipients; Segmentation Write **and** Messages Send cancel a
 * scheduled or sending one (no body — 422 `validation.no_body`). Another organisation's campaign answers 404. The cancel is
 * recorded by the audit middleware (registry `campaigns`: a POST on a sub-path of a record = an update with the diff).
 */
export const campaignRoutes = Router({ caseSensitive: true });
campaignRoutes.use(authenticate);
campaignRoutes.get('/', readers, validateListCampaigns, validate422, c.list);
campaignRoutes.get('/:id', readers, validateCampaignId, validate422, c.get);
campaignRoutes.get('/:id/recipients', readers, validateListRecipients, validate422, c.recipients);
campaignRoutes.post('/:id/cancel', senders, validateCancel, validate422, c.cancel);
