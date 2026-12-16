import type { NextFunction, Request, Response } from 'express';
import { capabilities, env, type DeploymentCapabilities } from '../config/env';
import type { OutboundTarget } from './log/outbound';

/**
 * WP-02 T017-01: what a local installation does with the surface that exists for a hosted one.
 *
 * Two questions, answered in one place so the routes and the configuration cannot drift:
 *
 * 1. **Each outbound target gets one decision per profile.** `local` keeps the capability through a local substitute,
 *    `none` turns the provider off so the feature fails visibly, `excluded` means the installation does not have that
 *    capability at all. The nine targets are the members of `OutboundTarget`, and the record is keyed by that type, so a
 *    tenth target is a compile error here rather than a silent gap.
 * 2. **Each route that only exists for a hosted installation is refused by capability**, not by a comment. The refusal
 *    names the profile and the reason, because a bare 404 sends a clinic looking for a bug.
 */

/** What a local profile does with one outbound target. */
export type TargetDecision = 'local' | 'none' | 'excluded';

/** The nine targets, in the order the matrix lists them (`availability-matrix.md` §4.4). */
export const OUTBOUND_TARGETS: readonly OutboundTarget[] = [
  's3',
  'smtp',
  'sms_gateway',
  'whatsapp',
  'meta_graph',
  'dns',
  'payment_gateway',
  'einvoicing',
  'error_tracking',
];

/**
 * The decision for each target in a local installation, with the setting that carries it. `hosted` keeps every target as
 * it is today; this table is what changes when the profile is `local`.
 */
export const LOCAL_OUTBOUND: Record<OutboundTarget, { decision: TargetDecision; setting: string; why: string }> = {
  s3: {
    decision: 'local',
    setting: 'STORAGE_DRIVER=local on UPLOAD_DIR',
    why: 'the clinic keeps documents on its own disk; the local driver already exists',
  },
  smtp: { decision: 'none', setting: 'EMAIL_PROVIDER=none', why: 'no mail relay is reachable, and a logged success would be a lie' },
  sms_gateway: { decision: 'none', setting: 'SMS_PROVIDER=none', why: 'same as mail: the channel fails visibly instead of reporting a delivery' },
  whatsapp: { decision: 'none', setting: 'WHATSAPP_PROVIDER=none', why: 'the Meta Cloud API is an internet service' },
  meta_graph: {
    decision: 'excluded',
    setting: 'WHATSAPP_PROVIDER=none',
    why: 'the channel surface is mounted at /api/v1/communication/channels (app.ts:335 in the tree this ships in), and the Meta driver exists only when WHATSAPP_PROVIDER is not `none` (channel.service.ts:22), so the connect route refuses before any Graph call',
  },
  dns: {
    decision: 'excluded',
    setting: 'no org.custom_domains entitlement',
    why: 'the route is mounted at /api/v1/domains (app.ts:334 in the tree this ships in) and every write is gated by the org.custom_domains entitlement (tenant-domain.service.ts:19-23), so a clinic without it is refused before any DNS call, and a disconnected installation has no domain to verify',
  },
  payment_gateway: { decision: 'none', setting: 'PAYMENT_GATEWAY=none', why: 'card payments need a provider; the clinic takes payment in the clinic' },
  einvoicing: {
    decision: 'excluded',
    setting: 'EINVOICE_PROVIDER=sandbox, whose gateway never leaves the machine',
    why: 'the reporting scheduler does run locally (`einvoice:tick` every five minutes, clinic-einvoice.queue.ts:8-12) and sends through gatewayFor() (clinic-einvoice.onboarding.ts:38), which returns the sandbox gateway for a sandbox environment (shared/einvoicing/sandbox.ts:142); that gateway makes no network call, so nothing reaches ZATCA, and only the production gateway calls out (zatca-gateway.ts:53-54)',
  },
  error_tracking: { decision: 'none', setting: 'ERROR_TRACKING_DSN unset', why: 'nothing leaves the installation, which is the point of the profile' },
};

/** The capabilities a route can depend on. `heartbeat` is configuration, not a route, so it is not here. */
export type RouteCapability = 'console' | 'publicSite';

/** A route prefix that only exists for a hosted installation. */
export type CloudOnlyPrefix = { prefix: string; capability: RouteCapability; why: string };

/**
 * The three prefixes that stop being reachable in a local profile. Payment and e-invoicing need no prefix: their
 * providers are `none` and their submission path is not called, and the billing routes themselves are the clinic's own
 * invoices, which stay mounted.
 */
export const CLOUD_ONLY_PREFIXES: readonly CloudOnlyPrefix[] = [
  {
    prefix: '/api/v1/platform',
    capability: 'console',
    why: 'the operator console administers many tenants, and a clinic runs one',
  },
  {
    prefix: '/api/public',
    capability: 'publicSite',
    why: 'signup, leads and the public bot check exist to acquire customers',
  },
  {
    prefix: '/api/v1/webhooks',
    capability: 'publicSite',
    why: 'provider callbacks arrive from the internet, which a disconnected installation does not have',
  },
];

/** The refusal for a path in this profile, or null when the path is part of it. */
export const refusalFor = (
  path: string,
  caps: Pick<DeploymentCapabilities, RouteCapability> = capabilities,
): CloudOnlyPrefix | null =>
  CLOUD_ONLY_PREFIXES.find(
    (entry) => !caps[entry.capability] && (path === entry.prefix || path.startsWith(`${entry.prefix}/`)),
  ) ?? null;

/** Writes the refusal. `app.ts` passes one that goes through the shared envelope, so the message is translated. */
export type RefusalWriter = (res: Response, refusal: CloudOnlyPrefix) => void;

const plainRefusal: RefusalWriter = (res, refusal) => {
  res.status(404).json({
    status: 'error',
    message: 'errors.not_in_this_profile',
    error: { route: refusal.prefix, profile: env.DEPLOYMENT_PROFILE, reason: refusal.why },
  });
};

/**
 * The middleware `app.ts` mounts ahead of the hosted-only routers. A factory with an injectable writer so the refusal can
 * be exercised without a database, a Redis or a running server: importing `utils/response` opens a Redis client, which
 * would leave a handle open in every test that only wants to check the routing.
 */
export const profileRouteGuard =
  (options: { caps?: Pick<DeploymentCapabilities, RouteCapability>; refuse?: RefusalWriter } = {}) =>
  (req: Request, res: Response, next: NextFunction): void => {
    const refused = refusalFor(req.originalUrl.split('?')[0], options.caps ?? capabilities);
    if (!refused) return next();
    (options.refuse ?? plainRefusal)(res, refused);
  };
