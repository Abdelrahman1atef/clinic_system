import { Router } from 'express';
import { createTemplate, getTemplate, listTemplates, updateTemplate } from './message-template.controller';
import { validateCreateTemplate, validateListTemplates, validateTemplateId, validateUpdateTemplate } from './message-template.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';

/**
 * Mounted at /api/v1/message-templates (023, MVP v1.18 §13 rule 10, §20 *Message Templates*): Messages Send holders pick
 * active templates when sending; Message Templates Write (Owner, Admin) keeps them. The contract names 422 for field errors.
 */
const validate422 = validateRequestWith(422);
const readers = requireAnyPermission(['messages', 'send'], ['message_templates', 'write']);
const writers = requirePermission('message_templates', 'write');

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', readers, validateListTemplates, validate422, listTemplates);
router.get('/:id', readers, validateTemplateId, validate422, getTemplate);
router.post('/', writers, validateCreateTemplate, validate422, createTemplate);
router.put('/:id', writers, validateUpdateTemplate, validate422, updateTemplate);

export default router;
