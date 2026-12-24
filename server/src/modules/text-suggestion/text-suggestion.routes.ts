import { readClinicContent } from '../../middleware/role.middleware';
import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import * as c from './text-suggestion.controller';
import { validateCreate, validateList, validateManage, validateSeedKey, validateTextSuggestionId, validateUpdate } from './text-suggestion.validator';

/**
 * Mounted at /api/v1/text-suggestions (040, MVP v1.36 §3 *Text Suggestions Amendment*, §20 *Text Suggestions*): every
 * reader lists suggestions and keeps their own; the service asks for Text Suggestions Write on clinic-wide rows and for
 * the owner on personal ones (S6–S7). `/manage` is registered before `/:id`. Writes are audited by the middleware
 * (registry `text-suggestions`, soft delete).
 */
const readers = requirePermission('text_suggestions', 'read');

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/', readers, validateList, validateRequest, c.list);
router.get('/manage', readClinicContent, validateManage, validateRequest, c.manage);
// #604: the sentences where the product and the clinic both changed the shipped wording. Registered before `/:id`.
// #604: the owner's decision, so the same permission that guards a clinic-wide edit guards it - `readClinicContent`
// only asks for a session, and every reader may list a suggestion without being allowed to replace the clinic's wording.
const writers = requirePermission('text_suggestions', 'write');
router.get('/content-updates', writers, c.listContentUpdates);
router.post('/content-updates/:seed_key/apply', writers, validateSeedKey, validateRequest, c.applyContentUpdate);
router.post('/content-updates/:seed_key/keep', writers, validateSeedKey, validateRequest, c.keepContentUpdate);
router.post('/', readers, validateCreate, validateRequest, c.create);
router.put('/:id', readers, validateUpdate, validateRequest, c.update);
router.delete('/:id', readers, validateTextSuggestionId, validateRequest, c.remove);

export default router;
