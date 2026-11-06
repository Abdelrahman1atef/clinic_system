import { pointsAtTarget, setAddressResolver } from '../../src/modules/tenant-domain/tenant-domain.dns';

/** Finish plan B3 (audit C3-20): an active custom domain must still resolve to the platform's address. */
describe('pointsAtTarget', () => {
  afterEach(() => setAddressResolver(null));

  const table: Record<string, string[]> = {
    'edge.example.com': ['203.0.113.10', '2001:db8::10'],
    'clinic.acme.health': ['203.0.113.10'],
    'moved.acme.health': ['198.51.100.7'],
    'both.acme.health': ['198.51.100.7', '2001:db8::10'],
  };
  const resolver = async (name: string) => {
    if (!table[name]) throw new Error('ENOTFOUND');
    return table[name];
  };

  it('is true when the host shares an address with the target, false when it was re-pointed, unresolvable or the target is gone', async () => {
    setAddressResolver(resolver);
    expect(await pointsAtTarget('clinic.acme.health', 'edge.example.com')).toBe(true);
    expect(await pointsAtTarget('both.acme.health', 'edge.example.com')).toBe(true); // one shared address is enough (A and AAAA)
    expect(await pointsAtTarget('moved.acme.health', 'edge.example.com')).toBe(false);
    expect(await pointsAtTarget('gone.acme.health', 'edge.example.com')).toBe(false);
    expect(await pointsAtTarget('clinic.acme.health', 'unknown-target.example.com')).toBe(false);
  });

  it('is not checked when no target is configured', async () => {
    setAddressResolver(async () => {
      throw new Error('must not be called');
    });
    expect(await pointsAtTarget('anything.example.com', '')).toBe(true);
  });
});
