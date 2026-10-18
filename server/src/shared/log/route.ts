import type { Request } from 'express';
import { stripQuery } from '../redact';

/** A uuid or a plain number in a path: an identifier, written as `:id` so a route's lines group together. */
const ID_SEGMENT = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+)$/i;

const normalise = (path: string): string =>
  path
    .split('/')
    .map((segment) => (ID_SEGMENT.test(segment) ? ':id' : segment))
    .join('/');

/**
 * 029 (R11): the route a request matched, as a pattern (`/api/v1/patients/:id`) — low-variety, so a dashboard can
 * group by it; the reference still finds the request. Built from the path (query stripped) with every captured
 * route parameter's *value* swapped back for its name, which stays correct even once Express has unwound
 * `req.baseUrl` while propagating an error up to the top-level handler (`req.params` is never unwound). Any
 * remaining uuid or plain-number segment — an id outside a matched route, or no route matched at all (a 404) — is
 * normalised the same way.
 */
export const routeOf = (req: Request): string => {
  const path = stripQuery(req.originalUrl ?? req.url ?? '');
  const params = (req.params ?? {}) as Record<string, string>;
  let out = path;
  for (const [name, value] of Object.entries(params)) {
    if (!value) continue;
    out = out.split(`/${value}`).join(`/:${name}`);
  }
  return normalise(out);
};
