import app from '../../src/app';
import { env } from '../../src/config/env';

/**
 * 079 (#888): the app's own settings, asserted where they are set.
 *
 * This case exists because a fix deleted one: adding the JSON replacer replaced `app.set('trust proxy', ...)`, and **nothing in the suite could see it** - the
 * tests run `TRUST_PROXY=0`, which an absent setting satisfies just as well (`req.ip` becomes the socket address, `X-Forwarded-For` is ignored, and IP-keyed
 * rate limits bucket every clinic into one). A green run said nothing about what the change removed.
 *
 * So: the settings the rest of the product reads are asserted here by name. If a change to this block drops one, this reds instead of the audit trail quietly
 * recording the proxy's address.
 */
describe('the app settings the product depends on', () => {
  it('keeps the reverse-proxy hop count it was configured with', () => {
    // An absent setting answers `false`, and `false` is not `'0'` - which is exactly why the tests could not tell the difference.
    expect(app.get('trust proxy')).toBe(env.TRUST_PROXY);
  });

  it('still matches routes case-sensitively, so an audit path is the path that was planned', () => {
    expect(app.get('case sensitive routing')).toBe(true);
  });

  it('carries the JSON replacer that keeps a BigInt from turning a response into a 500', () => {
    expect(typeof app.get('json replacer')).toBe('function');
    expect(app.get('json replacer')('', 7n)).toBe('7');
  });
});
