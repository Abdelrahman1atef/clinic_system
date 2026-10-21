import { Router } from 'express';

/** 028: entitlements are read through the session payload, `GET /plan` (US3) and the platform-tenant routes; this module only resolves them. */
const router = Router({ caseSensitive: true });

export default router;
