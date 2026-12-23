import type { RequestHandler } from 'express';
import { requiredString } from '../../shared/validation';

/**
 * T071-02 (079 WP-05): `GET /backups/status` takes no input - no path parameter, no query, no body - so there is nothing to validate. The file
 * exists because every module in this codebase carries the same five layers (`tests/architecture/layering.test.ts`), and an empty list is the
 * honest answer: a made-up check here would be a rule the route does not need and a rejection a client could trip over.
 */
export const validateStatus: RequestHandler[] = [];

/**
 * T092: the destination is a string the service validates. It is checked here for shape only - present, and short enough to be a path rather than a
 * document - because whether it is absolute, exists and is a different disk is the service's question, asked with the same guard a backup run uses and
 * answered in words the operator can act on.
 */
export const validateDestination = [requiredString('target', 260)];

/** A request to run a backup carries nothing: the service decides what a run is. */
export const validateRun: RequestHandler[] = [];
