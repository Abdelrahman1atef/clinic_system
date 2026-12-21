import { capabilitiesOf } from '../../src/config/env';
import { BootstrapRefusal, refuseSecondOrganization } from '../../src/cli/bootstrap';

/**
 * #130: one clinic per installation is the product's shape, not an accident of what happens to be reachable.
 *
 * The question the issue asked was whether an owner-facing route that creates an organisation is missing. It is not: a clinic installs this on its own Windows
 * machine for its own clinic. What was true only by accident is that nothing stopped a second one - the console that provisions tenants is not served on that
 * profile, but the bootstrap command can be run twice, and it created whatever it was asked for.
 *
 * Two halves, both here: the capability says which installations are single-tenant, and the rule says what a second organisation gets.
 */
describe('a single-tenant installation (#130)', () => {
  const profile = (DEPLOYMENT_PROFILE: 'hosted' | 'local', LOCAL_CONSOLE_ENABLED = false) => capabilitiesOf({ DEPLOYMENT_PROFILE, LOCAL_CONSOLE_ENABLED });

  it('is the local profile', () => {
    expect(profile('local').singleTenant).toBe(true);
    expect(profile('hosted').singleTenant).toBe(false);
  });

  it('stays single-tenant when the console is forced on for it', () => {
    // `LOCAL_CONSOLE_ENABLED` is for a local installation that wants the console; it does not make the installation a platform holding many clinics.
    expect(profile('local', true).singleTenant).toBe(true);
  });

  it('refuses a second organisation, and allows the first', () => {
    expect(() => refuseSecondOrganization(0)).not.toThrow();
    expect(() => refuseSecondOrganization(1)).toThrow(BootstrapRefusal);
    // The refusal says what the installation is and why, so the person reading the installer's log does not go looking for a flag to turn off.
    expect(() => refuseSecondOrganization(2)).toThrow(/single-tenant/);
  });
});
