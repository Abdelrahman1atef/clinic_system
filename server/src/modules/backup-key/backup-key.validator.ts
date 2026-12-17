import type { RequestHandler } from 'express';

/**
 * T038-02 (079 WP-05): `GET /backup-key/custody` takes no input, and there is no write route to validate. The file exists because every module in
 * this codebase carries the same five layers (`tests/architecture/layering.test.ts`), and an empty list is the honest answer.
 */
export const validateCustody: RequestHandler[] = [];
