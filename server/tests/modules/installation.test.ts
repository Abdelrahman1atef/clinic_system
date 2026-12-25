import fs from 'fs';
import path from 'path';
import { capabilitiesOf } from '../../src/config/env';
import { installationFacts } from '../../src/modules/auth/auth.controller';

/**
 * 079 (#358): the sign-in screen offers *start a free trial* only where the installation has one.
 *
 * The offer lives on the screen that is shown before anybody has signed in, so the answer has to come from the installation
 * itself rather than from a session. It is derived from `capabilitiesOf` - the same function the route guards read - so the
 * screen and the routes cannot disagree about what this installation is: a machine that refuses `/api/public/signup` must not
 * offer a link to it.
 */
describe('what the sign-in screen is told about this installation', () => {
  it('a hosted installation has a trial and a self-service sign-up', () => {
    const caps = capabilitiesOf({ DEPLOYMENT_PROFILE: 'hosted', LOCAL_CONSOLE_ENABLED: false });
    // #754: `google_sign_in` is false here because the test environment has no OAuth client; the button is offered only when the
    // profile has the capability *and* a client is configured.
    expect(installationFacts('hosted', caps)).toEqual({ profile: 'hosted', trial: true, signup: true, google_sign_in: false });
    expect(installationFacts('hosted', caps, true)).toEqual({ profile: 'hosted', trial: true, signup: true, google_sign_in: true });
  });

  it("a clinic's own machine has neither", () => {
    const caps = capabilitiesOf({ DEPLOYMENT_PROFILE: 'local', LOCAL_CONSOLE_ENABLED: false });
    // #754: and never with Google, whatever the client says - a clinic's machine has to open with no internet, so its route
    // refuses Google and its screen must not offer it either.
    expect(installationFacts('local', caps)).toEqual({ profile: 'local', trial: false, signup: false, google_sign_in: false });
    expect(installationFacts('local', caps, true)).toEqual({ profile: 'local', trial: false, signup: false, google_sign_in: false });
  });

  it('is mounted where the screen asks for it, without a session', () => {
    const routes = fs.readFileSync(path.resolve(__dirname, '../../src/modules/auth/auth.routes.ts'), 'utf8');
    // The line, not a comment about the line: the route is public - no `authenticate` in it - because the screen that asks runs
    // before there is a session, and the answer says nothing about any clinic.
    expect(routes).toMatch(/^router\.get\('\/installation', installation\);$/m);
  });
});
