import { setSpecialtyTarget, BootstrapRefusal } from '../../src/cli/bootstrap';

/**
 * 079 (specialty at setup, recovery): `--set-specialty <slug>` is read from the same argv as the rest of the command, and it takes one thing. These
 * cases touch no database: they are about what the line says, which is where a flag that is silently ignored does its damage.
 */
describe('bootstrap --set-specialty: the flag on its own line', () => {
  it('answers the slug when the flag is the only thing on the line', () => {
    expect(setSpecialtyTarget(['--set-specialty', 'dermatology'])).toBe('dermatology');
  });

  it('answers null when the flag is not there, so a bootstrap is still a bootstrap', () => {
    expect(setSpecialtyTarget(['--org-name', 'Clinic', '--specialty', 'dentistry'])).toBeNull();
  });

  it('does not mistake --specialty for --set-specialty', () => {
    expect(setSpecialtyTarget(['--specialty', 'dermatology'])).toBeNull();
  });

  it('refuses the flag with nothing after it', () => {
    expect(() => setSpecialtyTarget(['--set-specialty'])).toThrow(BootstrapRefusal);
    expect(() => setSpecialtyTarget(['--set-specialty'])).toThrow(/needs the registry slug/);
  });

  it('refuses the flag followed by another flag', () => {
    expect(() => setSpecialtyTarget(['--set-specialty', '--org-name', 'Clinic'])).toThrow(/needs the registry slug/);
  });

  it('refuses a second thing on the line rather than quietly ignoring it', () => {
    expect(() => setSpecialtyTarget(['--set-specialty', 'dermatology', '--org-name', 'Clinic'])).toThrow(/takes one thing/);
  });
});
