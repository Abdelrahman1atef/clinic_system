import crypto from 'crypto';
import { Router } from 'express';
import { env, isProduction } from './config/env';
import { textResponse } from './utils/response';
import { rateLimit } from './middleware/rate-limit.middleware';
import { hostnameOf, subdomainLabel } from './shared/tenant-hosts';
import * as directory from './modules/platform-lifecycle/platform-lifecycle.hosts.repository';

/**
 * 034 (MVP v1.30 §25 L18, research R10): `/internal` — reached by the reverse proxy on the private network only (the
 * public sites answer 404 for `/internal/*`, deploy/Caddyfile). `GET /internal/tls-ask?domain=` is Caddy's on-demand TLS
 * `ask`: 200 lets it obtain a certificate, anything else refuses. Allowed: an active custom domain of a clinic that is not
 * deleted, or `<slug>.<APP_BASE_DOMAIN>` for a current or former address name of such a clinic (a former name loads and
 * then moves to the current one). No envelope — Caddy reads the status.
 */
const router = Router({ caseSensitive: true });

const tokenMatches = (given: unknown): boolean => {
  // Audit C7-25: no token configured = nobody may ask in a production-mode process (production refuses to start without one;
  // development and tests keep the open door).
  if (!env.TLS_ASK_TOKEN) return !isProduction;
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(env.TLS_ASK_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const mayIssueCertificate = async (domain: string): Promise<boolean> => {
  const host = hostnameOf(domain);
  if (!host) return false;
  const label = subdomainLabel(host);
  // A former address name still needs its certificate: the page loads over HTTPS and then moves to the current name.
  const owner = label ? ((await directory.findBySlug(label)) ?? (await directory.findByFormerSlug(label))) : await directory.findByActiveDomain(host);
  return !!owner && owner.status !== 'deleted';
};

/**
 * Audit T2-2 (finish plan B1): the proxy is the only caller, so one shared window — 300 questions a minute is far above what
 * certificate issuance needs and stops anything else on the private network from hammering the directory look-ups. A Redis
 * outage keeps answering (the proxy must not lose its certificates because a counter is down).
 */
export const tlsAskLimit = rateLimit({ bucket: 'tls-ask', limit: 300, windowSeconds: 60, key: () => 'proxy', failOpen: true });

router.get('/tls-ask', tlsAskLimit, async (req, res) => {
  if (!tokenMatches(req.query.token)) return textResponse(res, 'forbidden', 403);
  const allowed = typeof req.query.domain === 'string' && (await mayIssueCertificate(req.query.domain));
  return allowed ? textResponse(res, 'ok', 200) : textResponse(res, 'unknown', 404);
});

export default router;
