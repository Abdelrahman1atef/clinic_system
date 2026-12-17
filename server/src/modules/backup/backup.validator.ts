import type { RequestHandler } from 'express';

/**
 * T071-02 (079 WP-05): `GET /backups/status` takes no input - no path parameter, no query, no body - so there is nothing to validate. The file
 * exists because every module in this codebase carries the same five layers (`tests/architecture/layering.test.ts`), and an empty list is the
 * honest answer: a made-up check here would be a rule the route does not need and a rejection a client could trip over.
 */
export const validateStatus: RequestHandler[] = [];
