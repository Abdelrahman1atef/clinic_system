import { env } from '../config/env';
import { logger } from '../config/logger';
import { originForOrganization } from './tenant-hosts';

/**
 * 034 (MVP v1.30 §25 L16): the base of links in a clinic's e-mails — its active custom domain, else its subdomain, else
 * `CLIENT_URL`. A lookup failure falls back to `CLIENT_URL` (a mail with a working main-address link beats no mail).
 */
export const appUrlFor = async (organizationId: string | null | undefined): Promise<string> => {
  const fallback = env.CLIENT_URL.replace(/\/$/, '');
  if (!organizationId) return fallback;
  try {
    return (await originForOrganization(organizationId)) ?? fallback;
  } catch (err) {
    logger.warn('app-url: clinic address lookup failed', { organizationId, error: (err as Error).message });
    return fallback;
  }
};
