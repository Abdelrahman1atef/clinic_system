import { PLATFORM_AUDIT_REGISTRY } from '../../src/modules/platform-audit/platform-audit.registry';
import { ACTION_FAMILIES_028 } from './routes.fixture';

/** 028 T017: every action the platform registry records belongs to a known action family (a typo cannot slip in). */
const FAMILIES_027 = ['overview', 'admin', 'channel', 'support', 'health', 'queue', 'audit'];

describe('platform audit action families', () => {
  it('every registered action starts with a known family', () => {
    const known = new Set<string>([...FAMILIES_027, ...ACTION_FAMILIES_028]);
    const unknown = Object.values(PLATFORM_AUDIT_REGISTRY)
      .map((rule) => rule.action)
      .filter((action) => !known.has(action.split('.')[0]));
    expect(unknown).toEqual([]);
  });
});
