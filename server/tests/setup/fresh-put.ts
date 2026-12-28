import request from 'supertest';
import type { Express } from 'express';
import { bearer } from './auth';

/**
 * 079 (stale writes): a PUT that names the version it read.
 *
 * Every guarded write answers 428 when the body does not say which version it was made at, so a test that PUTs a record has to read it first - the
 * version is the record's own `updated_at`, and a case has no way to know it otherwise. This is that read, in one place, so the conversion of the
 * suite is one line per call site instead of a hand-written GET before each.
 *
 * `versionPath` is for the routes whose read path is not their write path - a dental chart is written at `/dental-charts/:id` and read through
 * `/patients/:patientId/dental-chart`, and a case should not have to remember that at every call site.
 */
/** The version a route's own GET returns - for a hand-written PUT that has to name the version it read (079). */
export const currentVersion = async (app: Express, token: string, readPath: string): Promise<string> => {
  const read = await request(app).get(readPath).set(bearer(token));
  const data = (read.body as { data?: Record<string, unknown> } | undefined)?.data ?? {};
  const version = (data.updated_at ?? data.last_updated_at) as string | undefined;
  if (!version) throw new Error(`currentVersion: ${readPath} returned no version to send back (status ${read.status})`);
  return version;
};

/** The version a route's own GET returns, or null when the read cannot return one - for a case whose refusal is its own (a bad id, another tenant). */
export const currentVersionOrNull = async (app: Express, token: string, readPath: string): Promise<string | null> => {
  try {
    return await currentVersion(app, token, readPath);
  } catch {
    return null;
  }
};

export const putFresh = async (
  app: Express,
  path: string,
  token: string,
  body: Record<string, unknown> = {},
  versionPath?: string,
  headers: Record<string, string> = {},
) => {
  const read = await request(app).get(versionPath ?? path).set(bearer(token));
  const data = (read.body as { data?: Record<string, unknown> } | undefined)?.data ?? {};
  // `updated_at` is the row's version on most surfaces; the dental chart's version column is `last_updated_at`.
  const version = (data.updated_at ?? data.last_updated_at) as string | undefined;
  if (!version) throw new Error(`putFresh: ${versionPath ?? path} returned no version to send back (status ${read.status})`);
  return request(app).put(path).set(bearer(token)).set(headers).send({ ...body, expected_updated_at: version });
};
