import { AsyncLocalStorage } from 'async_hooks';
import crypto from 'crypto';

/**
 * 026 (R13, FR-018): every request (and every background job) runs inside an `AsyncLocalStorage` context carrying
 * a short reference the caller can read back to support, plus the organisation/user once known. `config/logger.ts`
 * and `utils/response.ts` read it so every log line and every error envelope carries the same reference.
 */
export interface RequestContext {
  requestId: string;
  organizationId?: string;
  userId?: string;
  /** 028 (P52): the request runs inside a support session - it never counts towards a plan limit. */
  supportSession?: boolean;
  /** 029 (R5): the platform operator of a console request (set by `authenticatePlatform`) — `operator_id` on its lines. */
  operatorId?: string;
  /** 029 (R6): in a job run, the reference of the request that queued the job — `origin_reference` on its lines. */
  originReference?: string;
  /**
   * 047 (MVP v1.45 §6 rule 35): the signed-in member's branches — the active one (the `X-Branch-Id` header, else their
   * default) and the ones they may work in (`all` with `branches:access_all`). Absent in jobs and command-line tools.
   */
  branchAccess?: BranchAccess;
  /** 045 (MVP v1.43 §12 rule 36): the minor digits of the organisation's currency, loaded once with the organisation. */
  currencyDigits?: number;
}

/** 047 (MVP v1.45 §6 rule 35). */
export interface BranchAccess {
  active: string;
  allowed: 'all' | readonly string[];
}

/**
 * 045: what the context learns once its organisation is known (the currency's minor digits) — set by
 * `shared/currency-context.ts` on import, so a module that formats clinic money always has it loaded. A seam, because the
 * database client itself reads this file.
 */
type OrganizationLoader = (ctx: RequestContext) => Promise<void>;
let organizationLoader: OrganizationLoader | null = null;
export const setOrganizationLoader = (loader: OrganizationLoader): void => {
  organizationLoader = loader;
};

/** Loads what belongs to the current context's organisation (after `setContextActor`). */
export const loadOrganizationContext = async (): Promise<void> => {
  const ctx = storage.getStore();
  if (ctx?.organizationId && organizationLoader) await organizationLoader(ctx);
};

const storage = new AsyncLocalStorage<RequestContext>();

/** Crockford base32 (no I/L/O/U — never ambiguous when read aloud or typed back). */
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 8 characters from 5 random bytes (40 bits / 5 bits per character — an exact fit, no padding). */
export const newReference = (): string => {
  const bytes = crypto.randomBytes(5);
  let bits = 0n;
  for (const byte of bytes) bits = (bits << 8n) | BigInt(byte);
  let out = '';
  for (let i = 0; i < 8; i++) {
    const shift = BigInt((7 - i) * 5);
    const index = Number((bits >> shift) & 0x1fn);
    out += CROCKFORD_ALPHABET[index];
  }
  return out;
};

/** Runs `fn` inside a fresh context (the request-context middleware; BullMQ job processors). */
export const runWithContext = <T>(context: RequestContext, fn: () => T): T => storage.run(context, fn);

/** The current context, or `undefined` outside any (a script, a test that never set one up). */
export const currentContext = (): RequestContext | undefined => storage.getStore();

/** 047 (MVP v1.45 §6 rule 35): the request's branch access, set by `authenticate`. */
export const setContextBranchAccess = (access: BranchAccess): void => {
  const ctx = storage.getStore();
  if (ctx) ctx.branchAccess = access;
};

/** 047: the signed-in member's branch access — `undefined` outside a staff request (jobs, tools: no branch limit). */
export const currentBranchAccess = (): BranchAccess | undefined => storage.getStore()?.branchAccess;

/** Fills in the organisation/user once `authenticate` resolves them (never overwrites with `undefined`). */
export const setContextActor = (organizationId?: string, userId?: string): void => {
  const ctx = storage.getStore();
  if (!ctx) return;
  if (organizationId && organizationId !== ctx.organizationId) delete ctx.currencyDigits; // 045: another clinic's currency
  if (organizationId) ctx.organizationId = organizationId;
  if (userId) ctx.userId = userId;
};

/**
 * 028 (research R1): runs `fn` as one organisation — a new context (or a nested override of the current one, which
 * keeps its `requestId` and `userId`) whose organisation is `organizationId`. The database client reads it to set the
 * transaction-local `app.organization_id` that row-level security matches. Jobs, workers and tests call it for each
 * organisation's unit of work; a request gets it from `authenticate` through `setContextActor`.
 */
export const runAsOrganization = <T>(organizationId: string, fn: () => T | PromiseLike<T>): Promise<T> => {
  const current = storage.getStore();
  // `await` inside the scope matters: a Prisma query is a lazy thenable that only runs when awaited, so returning it
  // from `fn` would execute it after the scope has ended — without the organisation.
  // 045: the currency digits travel only with their own organisation; the loader fills them for a new one.
  const ctx: RequestContext = { ...current, requestId: current?.requestId ?? newReference(), organizationId };
  if (current?.organizationId !== organizationId) delete ctx.currencyDigits;
  return storage.run(ctx, async () => {
    if (organizationLoader) await organizationLoader(ctx);
    return await fn();
  });
};

/** 029 (R5): binds the platform operator once `authenticatePlatform` has verified the token. */
export const setContextOperator = (operatorId: string): void => {
  const ctx = storage.getStore();
  if (ctx) ctx.operatorId = operatorId;
};

/** 028: marks the current request as made inside a support session (set by `authenticate`). */
export const setContextSupportSession = (): void => {
  const ctx = storage.getStore();
  if (ctx) ctx.supportSession = true;
};

/** 028 (P52): whether the current unit of work is a support-session request. */
export const inSupportSession = (): boolean => storage.getStore()?.supportSession === true;

/** The organisation the current unit of work runs as, if any. */
export const currentOrganizationId = (): string | undefined => storage.getStore()?.organizationId;
