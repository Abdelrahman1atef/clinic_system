/**
 * 031 (MVP v1.26 §26 G24, FR-012): addresses and contacts from build-time configuration — placeholders until decision
 * D12 names the brand and the domain.
 */
import { SAME_ORIGIN } from '../islands/base';

const trimSlash = (url: string) => url.replace(/\/$/, '');

export const appUrl = () => trimSlash(import.meta.env.PUBLIC_APP_URL || 'http://localhost:5173');
export const apiUrl = () => trimSlash(import.meta.env.PUBLIC_API_URL || 'http://localhost:5000');
/**
 * D3 P5: what the browser calls for `/api/public/*`. The shipped image sets PUBLIC_API_SAME_ORIGIN=true - the public site's own host
 * proxies that path, so no API address is baked into the page and the CSP stays `connect-src 'self'`. Otherwise the API address.
 */
export const apiBase = () => (import.meta.env.PUBLIC_API_SAME_ORIGIN === 'true' ? SAME_ORIGIN : apiUrl());
export const siteUrl = () => trimSlash(import.meta.env.PUBLIC_SITE_URL || 'http://localhost:4321');
export const signupEnabled = () => (import.meta.env.PUBLIC_SIGNUP_ENABLED ?? 'true') !== 'false';

export const support = () => ({
  phone: import.meta.env.PUBLIC_SUPPORT_PHONE || '',
  whatsapp: import.meta.env.PUBLIC_SUPPORT_WHATSAPP || '',
  email: import.meta.env.PUBLIC_SUPPORT_EMAIL || '',
});

/** WhatsApp click-to-chat, digits only (empty when no number is configured). */
export const whatsappLink = () => {
  const digits = support().whatsapp.replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}` : '';
};

export const signupUrl = (lang: 'ar' | 'en', specialty?: string) => {
  const query = new URLSearchParams({ lang, ...(specialty ? { s: specialty } : {}) });
  return `${appUrl()}/signup?${query.toString()}`;
};
