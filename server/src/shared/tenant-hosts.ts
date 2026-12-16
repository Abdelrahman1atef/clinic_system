import { env } from '../config/env';
import { hostKey, remember } from './cache';
import * as directory from '../modules/platform-lifecycle/platform-lifecycle.hosts.repository';
import type { HostOwner } from '../modules/platform-lifecycle/platform-lifecycle.hosts.repository';

/**
 * 034 (MVP v1.30 §25 L12–L16, research R7–R9): clinic addresses. A host is a clinic's when it is
 * `<slug>.<APP_BASE_DOMAIN>` (current or former slug, with `TENANT_SUBDOMAINS` on) or one of its active custom domains.
 * The answer is cached 60 seconds and cleared on every address or domain change. The host never grants access — it
 * only names the clinic whose sign-in page is shown and where a signed-in person belongs.
 */
const HOST_TTL_SECONDS = 60;

export type HostKind = 'subdomain' | 'former' | 'custom';

export interface ResolvedHost extends HostOwner {
  host: string;
  kind: HostKind;
}

/** The lower-case host name of an origin, URL or Host header (no port), or null. */
export const hostnameOf = (value: string | undefined | null): string | null => {
  if (!value) return null;
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname.toLowerCase();
  } catch {
    return null;
  }
};

/** The slug label of `<slug>.<APP_BASE_DOMAIN>`, when subdomains are on and the host is exactly one level below. */
export const subdomainLabel = (hostname: string): string | null => {
  const base = env.APP_BASE_DOMAIN;
  if (!env.TENANT_SUBDOMAINS || !base || !hostname.endsWith(`.${base}`)) return null;
  const label = hostname.slice(0, -(base.length + 1));
  return /^[a-z0-9-]+$/.test(label) ? label : null;
};

/**
 * The names of the loopback interface: `localhost` is the name, `127.0.0.1` and `[::1]` are the same server reached by
 * address. `hostnameOf` keeps the brackets an IPv6 host is written with, so `[::1]` is the form that arrives here.
 */
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * The configured main hosts (`CLIENT_URL`, `CORS_ORIGINS`) — never a clinic's address.
 *
 * #95: in development `CLIENT_URL` is `http://localhost:5173`, so the same dev server opened as `http://127.0.0.1:5173` -
 * the address form, a tool that resolves `localhost` to IPv4, or a phone on the LAN - was answered `unknown_address` and
 * rendered the full-page "Address not in use" notice, while the error's own `main_url` said which address was meant. A
 * main host that is itself a loopback name makes every loopback name a main address. A deployment whose main address is a
 * real hostname gains nothing from the aliases and is unchanged.
 */
export const mainHostnames = (): string[] => {
  const hosts = [env.CLIENT_URL, ...env.CORS_ORIGINS.split(',')].map((value) => hostnameOf(value.trim())).filter((h): h is string => !!h);
  return hosts.some((host) => LOOPBACK_HOSTS.includes(host)) ? [...new Set([...hosts, ...LOOPBACK_HOSTS])] : hosts;
};

/** The service's own hosts (the main address, the console, the public site): never a clinic's, whatever its slug. */
const serviceHostnames = (): string[] =>
  [...mainHostnames(), hostnameOf(env.ADMIN_URL), hostnameOf(env.PUBLIC_SITE_URL)].filter((h): h is string => !!h);

const lookup = async (hostname: string): Promise<ResolvedHost | null> => {
  // First: with the main address at `app.<base>`, a clinic named "app" would otherwise take it over.
  if (serviceHostnames().includes(hostname)) return null;
  const label = subdomainLabel(hostname);
  if (label) {
    const current = await directory.findBySlug(label);
    if (current) return { ...current, host: hostname, kind: 'subdomain' };
    const former = await directory.findByFormerSlug(label);
    return former ? { ...former, host: hostname, kind: 'former' } : null;
  }
  const custom = await directory.findByActiveDomain(hostname);
  return custom ? { ...custom, host: hostname, kind: 'custom' } : null;
};

/** The exact origin a clinic host is served on: custom domains over https, clinic addresses like `CLIENT_URL`. */
const servedOrigin = (resolved: ResolvedHost): string => {
  if (resolved.kind === 'custom') return `https://${resolved.host}`;
  const main = new URL(env.CLIENT_URL);
  return `${main.protocol}//${resolved.host}${main.port ? `:${main.port}` : ''}`;
};

/** The clinic a host belongs to (cached 60 s), or null for the main address and unknown hosts. */
export const resolveHost = async (value: string | undefined | null): Promise<ResolvedHost | null> => {
  const hostname = hostnameOf(value);
  if (!hostname) return null;
  // `remember` stores JSON — null is kept as a "not a clinic host" answer too.
  return remember<ResolvedHost | null>(hostKey(hostname), HOST_TTL_SECONDS, () => lookup(hostname));
};

/** True when `origin` is a live clinic address (a deleted clinic's addresses are not). */
export const isTenantOrigin = async (origin: string): Promise<boolean> => {
  const resolved = await resolveHost(origin);
  if (!resolved || resolved.status === 'deleted') return false;
  // Scheme and port too: `http://<clinic>` (or another port) is another origin a network attacker could serve.
  try {
    return new URL(origin).origin === servedOrigin(resolved);
  } catch {
    return false;
  }
};

/** C2-09: true when `origin` is a live clinic's own custom domain (DNS the clinic controls) - such an origin gets no credentialed CORS; its app is same-origin. */
export const isCustomDomainOrigin = async (origin: string): Promise<boolean> => {
  const resolved = await resolveHost(origin);
  return !!resolved && resolved.kind === 'custom' && (await isTenantOrigin(origin));
};

/**
 * The address a clinic is reached at: its active custom domain, else its subdomain (when on), else null (the main
 * address). Scheme and port follow `CLIENT_URL` for subdomains (development runs on `<slug>.localhost:5173`).
 */
export const originForOrganization = async (organizationId: string): Promise<string | null> => {
  const facts = await directory.addressFacts(organizationId);
  if (!facts || facts.status === 'deleted') return null;
  if (facts.domain) return `https://${facts.domain}`;
  if (env.TENANT_SUBDOMAINS && env.APP_BASE_DOMAIN) {
    const main = new URL(env.CLIENT_URL);
    return `${main.protocol}//${facts.slug}.${env.APP_BASE_DOMAIN}${main.port ? `:${main.port}` : ''}`;
  }
  return null;
};
