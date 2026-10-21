import { Router } from 'express';

/** 028: trials run as a daily job and are managed through the platform-tenant routes (extend, activate); this module only runs the job. */
const router = Router({ caseSensitive: true });

export default router;
