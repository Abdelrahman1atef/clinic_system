import { env } from '../../config/env';
import { AppError, notFound } from '../../shared/errors';
import { readImage } from '../../shared/images';
import { hostnameOf, mainHostnames, originForOrganization, resolveHost } from '../../shared/tenant-hosts';
import * as directory from '../platform-lifecycle/platform-lifecycle.hosts.repository';

/**
 * 034 (MVP v1.30 §25 L13, research R7): what a clinic address's sign-in page shows before anyone signs in — the
 * clinic's names and whether it has a logo, and, for a former address name, where it lives now. Public data only;
 * unknown and deleted addresses answer 404 (the page then links to the main sign-in).
 */
export const describe = async (host: string) => {
  const name = hostnameOf(host);
  // The main address belongs to no clinic: its sign-in page stays as it is.
  if (name && mainHostnames().includes(name)) return { main: true as const };
  const resolved = await resolveHost(host);
  if (!resolved || resolved.status === 'deleted') throw new AppError(404, 'errors.not_found', { code: 'unknown_address', main_url: new URL(env.CLIENT_URL).origin });
  const redirect = resolved.kind === 'former' ? await originForOrganization(resolved.organization_id) : null;
  return {
    slug: resolved.slug,
    name: resolved.name,
    name_ar: resolved.name_ar,
    has_logo: !!resolved.logo,
    ...(redirect ? { redirect_to: redirect } : {}),
  };
};

/** The clinic's logo by its current address name (public, like the name). */
export const logo = async (slug: string) => {
  const owner = await directory.findBySlug(slug);
  if (!owner || owner.status === 'deleted') throw notFound('errors.not_found');
  const image = await readImage(owner.logo, owner.organization_id);
  if (!image) throw notFound('organization.logo_missing');
  return image;
};
