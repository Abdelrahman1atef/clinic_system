import { Router } from 'express';

/**
 * 034: the lifecycle module has no routes of its own — it runs the daily steps and the export job; the clinic reaches
 * them through tenant-export / tenant-deletion / data-request / tenant-domain, the console through platform-lifecycle.
 */
const router = Router({ caseSensitive: true });

export default router;
