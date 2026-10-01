import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';

/** Spec §9 rule 19 (v1.15) — `GET /follow-ups`, mounted at `/api/v1/follow-ups`. Read-only. */
const followUpRoutes = Router();
followUpRoutes.use(authenticate);

export default followUpRoutes;
