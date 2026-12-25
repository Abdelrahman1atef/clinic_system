import type { RequestHandler } from 'express';
import { optionalString, requiredString } from '../../shared/validation';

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

/**
 * T092: the artifact is one of the two directories the backup writes and a dump name. The shape is checked here so a path cannot reach the service; the
 * service checks it again, because a request file is input too.
 */
export const validateRestorePreview = [requiredString('artifact', 80)];

/**
 * Starting a restore carries the artifact, the token the preview minted and the typed phrase. `reason` is optional: the service writes one that names the
 * backup and its point in time when the person does not give their own.
 */
export const validateRestoreStart = [requiredString('artifact', 80), requiredString('token', 200), requiredString('phrase', 40), optionalString('reason', 400)];

/** A request to run a backup carries nothing: the service decides what a run is. */
export const validateRun: RequestHandler[] = [];
