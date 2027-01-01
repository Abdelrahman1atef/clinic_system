/**
 * Audit G13 (MVP §2: Swagger / OpenAPI 3.0): builds an OpenAPI 3.0.3 document from the routes the server really registers - never from a hand-kept list, so it
 * cannot drift (tests/architecture/openapi.test.ts compares it with the committed docs/api/openapi.json and fails on any difference).
 *
 * What it states, per route: the method and path, the realm (clinic app, operator console, public site, webhooks, health), whether a session is
 * required, the permission gates the request passes (`x-required-permissions`, read from the gates' own metadata), the path parameters, and the
 * query and body fields the route's validators declare (name, required or optional, a type hint from the validator rules). What it does NOT state:
 * response bodies per route (every answer is the common envelope - see components.schemas) and the exact value rules of a field (they live in the
 * module's validator). Both are the next step; the document is honest about it in `info.description`.
 */
import { ACCESS_RULE, type AccessRule } from '../../src/middleware/role.middleware';
import { PLATFORM_PERMISSION } from '../../src/middleware/platform-role.middleware';
import { authenticate } from '../../src/middleware/auth.middleware';
import { authenticatePlatform } from '../../src/middleware/platform-auth.middleware';
import type { RegisteredRoute } from '../../tests/setup/routes';

type Json = Record<string, unknown>;

// A validator chain (express-validator) is a middleware function carrying `builder`, whose `build()` reveals the fields it checks.
type Chain = { builder?: { build: () => { fields: string[]; locations: string[]; optional: unknown; stack: { validator?: { name?: string }; constructor?: { name?: string } }[] } } };

const realmOf = (path: string): 'platform' | 'public' | 'webhooks' | 'health' | 'internal' | 'clinic' => {
  if (path.startsWith('/api/v1/platform')) return 'platform';
  if (path.startsWith('/api/public')) return 'public';
  if (path.startsWith('/api/v1/webhooks')) return 'webhooks';
  if (path.startsWith('/health')) return 'health';
  if (path.startsWith('/internal')) return 'internal';
  return 'clinic';
};

const tagOf = (path: string): string => {
  const realm = realmOf(path);
  const segments = path.split('/').filter(Boolean);
  if (realm === 'platform') return `platform: ${segments[3] ?? 'root'}`;
  if (realm === 'clinic') return segments[2] ?? 'root';
  return realm;
};

const openApiPath = (path: string): string => path.replace(/:(\w+)/g, '{$1}');

const operationIdOf = (method: string, path: string): string =>
  `${method}_${path.replace(/^\/+/, '').replace(/:(\w+)/g, 'by_$1').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;

/** A type hint from the validator rules on a field; anything not recognised stays untyped (any value). */
const hintOf = (rules: string[]): Json => {
  const has = (...names: string[]) => names.some((n) => rules.includes(n));
  if (has('isUUID')) return { type: 'string', format: 'uuid' };
  if (has('isEmail')) return { type: 'string', format: 'email' };
  if (has('isISO8601', 'isDate')) return { type: 'string', format: 'date-time' };
  if (has('isBoolean')) return { type: 'boolean' };
  if (has('isInt')) return { type: 'integer' };
  if (has('isFloat', 'isNumeric', 'isDecimal')) return { type: 'number' };
  if (has('isArray')) return { type: 'array', items: {} };
  if (has('isObject')) return { type: 'object' };
  if (has('isString', 'isLength', 'isIn', 'matches', 'isMobilePhone', 'isURL')) return { type: 'string' };
  return {};
};

interface Field {
  location: 'query' | 'body';
  name: string;
  required: boolean;
  rules: string[];
}

/** The query and body fields the route's validator chains declare (a nested name like `a.b` or `items[].x` is reported as its top-level field). */
const fieldsOf = (handlers: Function[]): Field[] => {
  const found = new Map<string, Field>();
  for (const handler of handlers) {
    const chain = handler as unknown as Chain;
    if (typeof chain.builder?.build !== 'function') continue;
    const context = chain.builder.build();
    const rules = context.stack.map((s) => s.validator?.name ?? '').filter((n) => n !== '');
    for (const location of context.locations) {
      if (location !== 'query' && location !== 'body') continue;
      for (const raw of context.fields) {
        const name = raw.split(/[.[]/)[0];
        if (!name || name === '*') continue;
        const key = `${location}:${name}`;
        const nested = raw !== name;
        const optional = context.optional !== false || nested;
        const previous = found.get(key);
        found.set(key, {
          location,
          name,
          required: previous ? previous.required || !optional : !optional,
          rules: [...(previous?.rules ?? []), ...(nested ? [] : rules)],
        });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.location.localeCompare(b.location) || a.name.localeCompare(b.name));
};

const permissionsOf = (handlers: Function[]): Json[] => {
  const rules: Json[] = [];
  for (const handler of handlers) {
    const rule = (handler as unknown as Record<symbol, AccessRule | undefined>)[ACCESS_RULE];
    if (!rule) continue;
    if ('all' in rule) rules.push({ mode: 'all', permissions: rule.all.map(([r, a]) => `${r}:${a}`) });
    else if ('any' in rule) rules.push({ mode: 'any', permissions: rule.any.map(([r, a]) => `${r}:${a}`) });
    else rules.push({ mode: 'roles', roles: [...rule.roles] });
  }
  return rules;
};

const platformPermissionOf = (handlers: Function[]): string | undefined =>
  handlers.map((h) => (h as unknown as Record<symbol, string | undefined>)[PLATFORM_PERMISSION]).find((p) => p !== undefined);

/**
 * #825: `skip` still answers on `GET /notifications` so an installed client keeps working, but it is lossy over a list that reorders when a
 * notification is read - which is the defect the cursor replaces. The document says so where a client reads it, rather than leaving the
 * deprecation in a changelog nobody opens.
 */
/** A route whose contract is not visible from its name, its parameters and its gates. Keyed `METHOD path`, the same shape as `DEPRECATED_QUERY`. */
const OPERATION_NOTES: Record<string, string> = {
  'POST /api/v1/auth/recovery-code':
    'The offline way back in on a clinic\'s own machine: the installation\'s recovery code - printed in the install summary and written to Configuration\\recovery-code.txt, readable by administrators only - instead of the e-mailed reset link, which cannot arrive where the mail provider is `none`. The code is checked against the file on this machine (a hand-edited file is refused before the code is compared), the new password is written through the same path the Start-menu reset uses (rule 7, every session of the person ended, the clinic\'s own audit row), the code is rotated so the one used stops working, and every attempt is recorded on the platform trail. Five attempts an hour per address; the Start-menu shortcut is the same reset and is not limited, because the person running it is already an administrator at the machine. A hosted installation answers 404 `errors.not_in_this_profile`: there the reset link is the way back.',
  'POST /api/v1/accounting/stock-movements/:id/reversal':
    'Reverses one stock movement by writing the compensating movement that points at it (`reverses_movement_id`). The original is never edited or deleted, and a movement can be reversed once: the unique index refuses the second attempt as `accounting.stock_already_reversed`, so two writers racing cannot both succeed. A `return` is refused (`accounting.stock_return_not_reversible`), a reversal cannot itself be reversed, and a receipt cannot be reversed here at all - a receipt\'s cost lives in a layer only a receipt can create, and the way back is a supplier return or a loss correction. On the movement log this affects: its `movement_kind` filter excludes receipts, and since the query\'s kind list has no `receipt` member there is no filter that asks for receipts alone - a caller that wants them reads the unfiltered log.',
  'GET /api/v1/notifications':
    'The caller\'s own notifications, newest first by `(created_at, id)` and by nothing else. `unread` filters that order (`true` unread only, `false` read only); it does not sort it, and a client that wants unread first sorts the page it holds. Page with `cursor`: pass the `next_cursor` of the previous page back as `cursor`. A full page always carries a `next_cursor`, including the last full page - the request after it comes back empty, and that is how a client knows it reached the end. `skip` is still answered for installed clients and is deprecated: an offset over a list that reorders skips rows.',
};

/**
 * Refusals a route answers by name that its shape does not imply. The generator reads the routes, so it can see a validation failure, a missing session, a
 * permission gate and a path parameter's 404 - but not a refusal a service throws on purpose. Those are declared here, per route, by status, and land in the
 * document with the same envelope as the rest: the point is that a screen branching on a code can find that code in the contract without the document being
 * hand-written.
 */
const DECLARED_RESPONSES: Record<string, Record<string, string>> = {
  // 079 (#531): the offline way back in exists on a clinic's own machine and nowhere else. The route refuses a hosted installation by name, which is
  // a refusal a screen branches on rather than one the route's shape implies (no path parameter, no session), so it is declared here.
  'POST /api/v1/auth/recovery-code': {
    '404': 'Not in this installation: this route exists on a clinic\'s own machine, where there is no mail relay; the hosted build sends a reset link instead (`errors.not_in_this_profile`).',
  },
  'GET /api/v1/reports/overview/drill': {
    '422':
      'The figure is not one of the composed figures (`validation.invalid_value`), or the report behind it carries it as a single number with no breakdown or rows (`figure_has_no_depth`).',
    '404': 'The report answered nothing for this figure (`figure_not_on_answer`), so there is nothing to open - the composed answer leaves that figure out rather than sending a null.',
  },
};

/** A query parameter whose contract is not visible from its name and type. Same key shape as `DEPRECATED_QUERY`, for parameters that are still the
 * recommended way to call the route and therefore must not be marked deprecated. */
const QUERY_NOTES: Record<string, string> = {
  'GET /api/v1/notifications cursor':
    'Take `next_cursor` from the previous page and pass it back here. The list is ordered by `(created_at, id)` newest first and `unread` filters it rather than sorting it, so a page is a stable slice of one order. `next_cursor` is null when the page was not full - a full page always carries one, and the request after it comes back empty, which is how a client learns it reached the end.',
};

const DEPRECATED_QUERY: Record<string, string> = {
  'GET /api/v1/notifications skip': 'Deprecated, and lossy: paging by offset over a list that reorders when a notification is read can skip a row. Use `cursor` instead - take `next_cursor` from the previous page and pass it back as `cursor`.',
};

const envelope = (description: string, schema: string): Json => ({ description, content: { 'application/json': { schema: { $ref: `#/components/schemas/${schema}` } } } });

export const buildOpenApi = (routes: RegisteredRoute[]): Json => {
  const paths: Record<string, Record<string, Json>> = {};
  const used = new Set<string>();
  for (const route of routes) {
    const method = route.method.toLowerCase();
    if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
    const realm = realmOf(route.path);
    const handlers = route.handlers;
    const signedIn = handlers.includes(authenticate);
    const platformSession = handlers.includes(authenticatePlatform);
    const fields = fieldsOf(handlers);
    const permissions = permissionsOf(handlers);
    const platformPermission = platformPermissionOf(handlers);
    const pathParams = [...route.path.matchAll(/:(\w+)/g)].map((m) => m[1]);

    let operationId = operationIdOf(method, route.path);
    for (let n = 2; used.has(operationId); n += 1) operationId = `${operationIdOf(method, route.path)}_${n}`;
    used.add(operationId);

    const query = fields.filter((f) => f.location === 'query');
    // A query parameter this API still answers but no longer recommends. The validators cannot say "deprecated" - a rule is a validation, not a
    // contract annotation - so the one place that knows the parameter is the document names it here, per route and field.
    const deprecated = (field: string): { deprecated: true; description: string } | undefined => {
      const note = DEPRECATED_QUERY[`${method.toUpperCase()} ${route.path} ${field}`];
      return note ? { deprecated: true, description: note } : undefined;
    };
    const noted = (field: string): { description: string } | undefined => {
      const note = QUERY_NOTES[`${method.toUpperCase()} ${route.path} ${field}`];
      return note ? { description: note } : undefined;
    };
    const body = fields.filter((f) => f.location === 'body');
    // What the route's shape implies: a validation failure, a missing session, a permission gate, a path parameter's 404, the rate limit.
    const implied: Json = {
      '2XX': envelope('Success - the response envelope', 'SuccessEnvelope'),
      ...(fields.length ? { '400': envelope('A field failed validation', 'ErrorEnvelope') } : {}),
      ...(signedIn || platformSession ? { '401': envelope('No valid session', 'ErrorEnvelope') } : {}),
      ...(permissions.length || platformPermission ? { '403': envelope('The session lacks a required permission', 'ErrorEnvelope') } : {}),
      ...(pathParams.length ? { '404': envelope('The record does not exist (or belongs to another clinic)', 'ErrorEnvelope') } : {}),
      ...(realm === 'clinic' || realm === 'public' ? { '429': envelope('Rate limit reached', 'ErrorEnvelope') } : {}),
    };
    // Plus the refusals the route answers by name, declared where the generator reads them rather than typed into the document by hand. A declared status
    // the shape already implies keeps the shape's wording.
    const responses: Json = {
      ...implied,
      ...Object.fromEntries(
        Object.entries(DECLARED_RESPONSES[`${method.toUpperCase()} ${route.path}`] ?? {})
          .filter(([status]) => !(status in implied))
          .map(([status, description]) => [status, envelope(description, 'ErrorEnvelope')])
      ),
    };
    const operation: Json = {
      operationId,
      summary: `${method.toUpperCase()} ${route.path}`,
      ...(OPERATION_NOTES[`${method.toUpperCase()} ${route.path}`] ? { description: OPERATION_NOTES[`${method.toUpperCase()} ${route.path}`] } : {}),
      tags: [tagOf(route.path)],
      security: platformSession ? [{ platformBearer: [] }] : signedIn ? [{ bearerAuth: [] }] : [],
      ...(permissions.length ? { 'x-required-permissions': permissions } : {}),
      ...(platformPermission ? { 'x-required-permission': platformPermission } : {}),
      ...(pathParams.length || query.length
        ? {
            parameters: [
              ...pathParams.map((name) => ({ name, in: 'path', required: true, schema: /id$/i.test(name) ? { type: 'string', format: 'uuid' } : { type: 'string' } })),
              ...query.map((f) => ({ name: f.name, in: 'query', required: f.required, schema: hintOf(f.rules), ...deprecated(f.name), ...noted(f.name) })),
            ],
          }
        : {}),
      ...(body.length && method !== 'get'
        ? {
            requestBody: {
              required: body.some((f) => f.required),
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: Object.fromEntries(body.map((f) => [f.name, hintOf(f.rules)])),
                    ...(body.some((f) => f.required) ? { required: body.filter((f) => f.required).map((f) => f.name) } : {}),
                  },
                },
              },
            },
          }
        : {}),
      responses,
    };
    const key = openApiPath(route.path);
    (paths[key] ??= {})[method] = operation;
  }

  const sortedPaths = Object.fromEntries(
    Object.keys(paths)
      .sort()
      .map((p) => [p, Object.fromEntries(Object.keys(paths[p]).sort().map((m) => [m, paths[p][m]]))])
  );
  const tags = [...new Set(Object.values(sortedPaths).flatMap((ops) => Object.values(ops).flatMap((o) => o.tags as string[])))].sort().map((name) => ({ name }));

  return {
    openapi: '3.0.3',
    info: {
      title: 'Clinic Management System API',
      version: '1.0.0',
      description:
        'Generated from the routes the server registers (`npm run openapi`; tests/architecture/openapi.test.ts fails when this file differs from them). ' +
        'Each operation states its method, path, realm (tag), whether a session is needed, the permission gates it passes (`x-required-permissions`; ' +
        '`x-required-permission` for the operator console), path parameters, and the query and body fields its validators declare with a type hint. ' +
        'NOT stated yet: a response schema per route (every answer is the common envelope) and each field\'s exact value rules (see the module\'s validator). ' +
        'Dates are ISO-8601 calendar days (`YYYY-MM-DD`) unless a field says otherwise; money is a decimal with the clinic currency\'s digits.',
    },
    servers: [{ url: '/' }],
    tags,
    paths: sortedPaths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'The clinic session\'s access token (POST /api/v1/auth/login, refreshed from the HttpOnly cookie).' },
        platformBearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'The operator console session\'s access token (a separate secret and audience; allowed addresses only).' },
      },
      schemas: {
        SuccessEnvelope: {
          type: 'object',
          required: ['status', 'data'],
          properties: { status: { type: 'string', enum: ['success'] }, message: { type: 'string' }, data: {} },
        },
        ErrorEnvelope: {
          type: 'object',
          required: ['status', 'message'],
          properties: {
            status: { type: 'string', enum: ['error'] },
            message: { type: 'string', description: 'In the caller\'s language (Accept-Language).' },
            error: { description: 'Structured detail: field errors, or a `code` such as plan_limit_reached.' },
            reference: { type: 'string', description: 'Quote this to support for an unexpected (5xx) error; the same id is in the X-Request-Id header.' },
          },
        },
      },
    },
  };
};
