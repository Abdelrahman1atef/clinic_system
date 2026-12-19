/**
 * T021 (079 WP-27): the one rule for leaving the shell's window, written once and testable without a window.
 *
 * A shell whose window can be sent to another origin is a browser with no address bar, and a link in a message is enough to send it there.
 * Refusing the click outright would read as broken - a clinic clicks a lab's portal or a supplier's site - so a link that is not the clinic's
 * address opens in the system browser, where the address is visible, and the shell stays where it was built to stay.
 *
 * Only http and https are handed over: the operating system's opener performs no scope check of its own, so `file://`, `smb://` and custom
 * schemes stop here rather than opening whatever they name.
 */

const KEEP = 'keep';
const BROWSER = 'browser';
const DROP = 'drop';

/**
 * The same origin as the address this build was made for, compared by parsed parts.
 *
 * A string prefix is not the same question and answers wrongly in both directions: `https://clinic.local.evil.com/`,
 * `https://clinic.local@evil.com/` and `https://clinic.locale/` all start with the address and are other origins, while `https://CLINIC.local/`
 * is the clinic's own address in another case. `URL` normalizes the case of scheme and host, and drops a default port, so comparing the parts
 * gets all four right.
 */
function sameOrigin(address, candidate) {
  let left;
  let right;
  try {
    left = new URL(address);
    right = new URL(candidate);
  } catch {
    return false;
  }
  return left.protocol === right.protocol && left.hostname === right.hostname && left.port === right.port;
}

/** What to do with a URL the page wants to load or open: keep it here, hand it to the system browser, or drop it. */
function decide(address, candidate) {
  if (sameOrigin(address, candidate)) return KEEP;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return DROP;
  }
  return url.protocol === 'http:' || url.protocol === 'https:' ? BROWSER : DROP;
}

module.exports = { BROWSER, DROP, KEEP, decide, sameOrigin };
