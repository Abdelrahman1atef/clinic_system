import { Router } from 'express';
import type { RequestHandler } from 'express';
import { authenticate, currentUser } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';
import { inSupportSession } from '../../shared/request-context';
import { forbidden } from '../../shared/errors';
import * as c from './staff-chat.controller';
import * as v from './staff-chat.validator';

const memberSession: RequestHandler = (_req, _res, next) => {
  if (inSupportSession()) return next(forbidden());
  return next();
};
const manage = requirePermission('staff_chat', 'manage');
const read = requirePermission('staff_chat', 'read');
const send = requirePermission('staff_chat', 'send');
const sendLimit = rateLimit({ bucket: 'staff-chat-send', limit: 60, windowSeconds: 60, key: (req) => currentUser(req).id, failOpen: false });

/** 065 (MVP §6, §13, §20): opt-in and active clinic members only; every conversation is private to its two participants. */
const router = Router({ caseSensitive: true });
router.use(authenticate, memberSession);
router.get('/settings', manage, c.settings);
router.put('/settings', manage, v.clinicSetting, validateRequest, c.setClinic);
router.put('/members/:id', manage, v.memberSetting, validateRequest, c.setMember);
router.get('/contacts', read, c.contacts);
router.get('/conversations', read, v.list, validateRequest, c.conversations);
router.post('/conversations', send, v.open, validateRequest, c.open);
router.get('/conversations/:id/messages', read, v.messages, validateRequest, c.messages);
router.post('/conversations/:id/messages', send, sendLimit, v.send, validateRequest, c.send);
router.put('/conversations/:id/read', read, v.read, validateRequest, c.read);

export default router;
