import type { OrganizationStatus } from '@prisma/client';
// 034: cross-organisation by design — a host is resolved before anyone is signed in (the audited bypass client,
// tests/architecture/bypass-usage.test.ts allows modules/platform-*/).
import prisma from '../../config/db-bypass';

/**
 * 034 (MVP v1.30 §25 L12–L18): the host directory — which organisation an address belongs to. Reads names, slugs and
 * domain states only; never clinic data.
 */
export interface HostOwner {
  organization_id: string;
  slug: string;
  status: OrganizationStatus;
  name: string;
  name_ar: string | null;
  logo: string | null;
}

const OWNER_SELECT = { id: true, slug: true, status: true, name: true, name_ar: true, logo: true } as const;

const toOwner = (o: { id: string; slug: string; status: OrganizationStatus; name: string; name_ar: string | null; logo: string | null }): HostOwner => ({
  organization_id: o.id, slug: o.slug, status: o.status, name: o.name, name_ar: o.name_ar, logo: o.logo,
});

export const findBySlug = async (slug: string): Promise<HostOwner | null> => {
  const org = await prisma.organization.findUnique({ where: { slug }, select: OWNER_SELECT });
  return org ? toOwner(org) : null;
};

/** A former address name and the organisation that held it (it redirects to the current one). */
export const findByFormerSlug = async (slug: string): Promise<HostOwner | null> => {
  const row = await prisma.organizationSlugHistory.findUnique({ where: { slug }, select: { organization: { select: OWNER_SELECT } } });
  return row ? toOwner(row.organization) : null;
};

/** An active custom domain and its organisation. */
export const findByActiveDomain = async (host: string): Promise<HostOwner | null> => {
  const row = await prisma.tenantDomain.findFirst({ where: { host, status: 'active' }, select: { organization: { select: OWNER_SELECT } } });
  return row ? toOwner(row.organization) : null;
};

/** What an organisation's address is built from: its slug and its active custom domain, if any. */
export const addressFacts = async (organization_id: string): Promise<{ slug: string; status: OrganizationStatus; domain: string | null } | null> => {
  const org = await prisma.organization.findUnique({
    where: { id: organization_id },
    select: { slug: true, status: true, tenant_domains: { where: { status: 'active' }, select: { host: true }, orderBy: { verified_at: 'asc' }, take: 1 } },
  });
  return org ? { slug: org.slug, status: org.status, domain: org.tenant_domains[0]?.host ?? null } : null;
};
