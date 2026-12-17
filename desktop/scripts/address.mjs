/**
 * T021 (079 WP-27): the one address a customer's shell opens, and the rules it must satisfy before a build starts.
 *
 * The address is baked into the binary at build time (`src-tauri/build.rs` reads it from the environment), so it is checked here, at the moment a
 * build is configured, rather than at run time on a machine nobody is watching. A wrong address in a shipped build is a clinic whose product does
 * not open, and it is not something the customer can fix.
 *
 * The rules are the ones the product already lives by, not new ones:
 * - `https`, because the API's guards refuse a non-https client address and `COOKIE_SECURE=false` - T029-01's trusted local certificate exists
 *   precisely so a local installation can satisfy that;
 * - no trailing slash and no path, because the shell opens the app root and a path would silently become the app's base;
 * - a host the clinic can reach, which is either its own local name or the hosted address - the shell does not get a second connection path.
 */
export const checkAddress = (raw) => {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, problem: 'missing' };
  const value = raw.trim();
  if (value.endsWith('/')) return { ok: false, problem: 'trailing-slash' };
  let url;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, problem: 'not-a-url' };
  }
  if (url.protocol !== 'https:') return { ok: false, problem: 'not-https' };
  if (url.pathname !== '/' || url.search || url.hash) return { ok: false, problem: 'has-path' };
  if (url.username || url.password) return { ok: false, problem: 'has-credentials' };
  return { ok: true, address: `${url.protocol}//${url.host}` };
};
