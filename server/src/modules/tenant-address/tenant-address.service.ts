import { env } from '../../config/env';
import { AppError, notFound, validationError } from '../../shared/errors';
import { runAsOrganization } from '../../shared/request-context';
import { invalidateHosts } from '../../shared/cache';
import { originForOrganization } from '../../shared/tenant-hosts';
import * as auditService from '../audit/audit.service';
import * as directory from '../platform-lifecycle/platform-lifecycle.hosts.repository';
import * as repo from './tenant-address.repository';

/**
 * 034 (MVP v1.30 §25 L12–L13, research R7): the clinic's address name — lower-case letters, digits and hyphens, 3–40
 * characters, no hyphen at either end, not reserved, never used before, changed at most once a day by the Owner. The
 * former name redirects to the new one and is never given to another clinic.
 */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const CHANGE_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Names that stay with the service: its own hosts and words a visitor could mistake for it. */
export const RESERVED_SLUGS = new Set([
  'www', 'app', 'api', 'admin', 'console', 'portal', 'dashboard', 'mail', 'email', 'smtp', 'imap', 'pop', 'webmail', 'mx', 'ns1', 'ns2',
  'static', 'assets', 'cdn', 'media', 'files', 'img', 'images', 'help', 'support', 'status', 'docs', 'blog', 'news', 'about',
  'auth', 'login', 'signin', 'signup', 'register', 'account', 'accounts', 'billing', 'pay', 'payments', 'invoice', 'invoices',
  'dev', 'staging', 'stage', 'test', 'qa', 'demo', 'sandbox', 'preview', 'internal', 'landing', 'public', 'root', 'system', 'platform',
]);

/** Reserved, or shaped like an internationalised (punycode `xn--`) label, which could pose as another name. */
export const isReservedSlug = (slug: string): boolean => RESERVED_SLUGS.has(slug) || /^[a-z0-9]{2}--/.test(slug);

export interface Actor {
  id: string;
  organization_id: string;
}

const canChangeAt = (changedAt: Date | null): Date | null => (changedAt ? new Date(changedAt.getTime() + CHANGE_INTERVAL_MS) : null);

export const get = (actor: Actor, now = new Date()) =>
  runAsOrganization(actor.organization_id, async () => {
    const org = await repo.current(actor.organization_id);
    if (!org) throw notFound('errors.organization_not_found');
    const next = canChangeAt(org.slug_changed_at);
    return {
      slug: org.slug,
      host: await originForOrganization(actor.organization_id),
      former: (await repo.formerNames(actor.organization_id)).map((f) => ({ slug: f.slug, replaced_at: f.replaced_at })),
      can_change_at: next && next > now ? next : null,
      subdomains_enabled: env.TENANT_SUBDOMAINS && !!env.APP_BASE_DOMAIN,
      base_domain: env.APP_BASE_DOMAIN || null,
    };
  });

export const change = (actor: Actor, slug: string, meta: { ip_address: string | null; user_agent: string | null }, now = new Date()) =>
  runAsOrganization(actor.organization_id, async () => {
    const next = slug.trim().toLowerCase();
    if (!SLUG_PATTERN.test(next)) throw validationError([{ field: 'slug', key: 'errors.address_invalid' }]);
    if (isReservedSlug(next)) throw validationError([{ field: 'slug', key: 'errors.address_reserved' }]);
    const org = await repo.current(actor.organization_id);
    if (!org) throw notFound('errors.organization_not_found');
    if (org.slug === next) return get(actor, now);
    const allowedAt = canChangeAt(org.slug_changed_at);
    if (allowedAt && allowedAt > now) throw new AppError(429, 'errors.address_too_soon', { code: 'address_too_soon', retry_at: allowedAt.toISOString() });
    if (await directory.slugInUse(next)) throw validationError([{ field: 'slug', key: 'errors.address_taken' }]);
    if (!(await repo.change(actor.organization_id, org.slug, next, now))) throw validationError([{ field: 'slug', key: 'errors.address_taken' }]);
    await invalidateHosts();
    void auditService.record({
      organization_id: actor.organization_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'organization_address',
      entity_id: actor.organization_id,
      description: `update organization_address ${actor.organization_id}`,
      changes: { slug: { before: org.slug, after: next } },
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
    });
    return get(actor, now);
  });
