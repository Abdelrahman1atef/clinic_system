import { moduleOf } from '../../src/config/modules';
import { PERMISSION_MATRIX, SYSTEM_ROLE_SLUGS, roleMayHold } from '../../src/config/permissions';

describe('accounting grants', () => {
  it('defaults accounting grants to the Owner and gates them through the accounting module', () => {
    const accountingGrants = PERMISSION_MATRIX.filter(({ resource }) =>
      resource === 'accounting' || resource === 'accounting_payroll',
    );
    expect(accountingGrants).toHaveLength(11);
    for (const { resource, action, cells } of accountingGrants) {
      expect(SYSTEM_ROLE_SLUGS.filter((slug) => cells[slug])).toEqual(['owner']);
      expect(moduleOf(resource, action)).toBe('core.accounting');
    }
  });

  it('reserves setup and reopen for the Owner and permits explicit finance delegation', () => {
    for (const action of ['setup', 'reopen']) {
      expect(roleMayHold('owner', 'accounting', action)).toBe(true);
      expect(roleMayHold('admin', 'accounting', action)).toBe(false);
      expect(roleMayHold('finance', 'accounting', action)).toBe(false);
    }
    expect(roleMayHold('finance', 'accounting', 'prepare')).toBe(true);
    expect(roleMayHold('payroll', 'accounting_payroll', 'read')).toBe(true);
  });
});
