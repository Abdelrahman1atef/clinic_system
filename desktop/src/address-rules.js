/**
 * T021 (079 WP-27): the rules an address has to satisfy, in one place, shipped with the shell.
 *
 * They were in `desktop/scripts/address.mjs` - the build step - which was the right place while only a build ever checked an address. A joining
 * machine reads one at run time (`src/address.js`), and the build step and the shell have to apply the same rules or a recorded address could be a
 * shape a build would have refused. `scripts/address.mjs` imports this file rather than keeping its own copy.
 *
 * CommonJS and under `src/`, for two reasons that are both about the shell rather than about taste: `build.files` ships `src/**` and not
 * `scripts/**`, so a `require` of the build step throws inside the packaged app before a window exists; and this is required from CommonJS, so it
 * cannot be an ES module.
 *
 * The rules are the ones the product already lives by, not new ones:
 * - `https`, because the API's guards refuse a non-https client address and `COOKIE_SECURE=false` - T029-01's trusted local certificate exists
 *   precisely so a local installation can satisfy that;
 * - no trailing slash and no path, because the shell opens the app root and a path would silently become the app's base;
 * - a host the clinic can reach, which is either its own local name or the hosted address - the shell does not get a second connection path.
 */
const checkAddress = (raw) => {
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

module.exports = { checkAddress };
