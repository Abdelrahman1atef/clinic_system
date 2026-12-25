import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { useEntitlements } from '../../hooks/useEntitlements';
import { NotInPlanNotice } from '../../components/plan/NotInPlanNotice';
import InventoryPurchasing from '../../components/accounting/InventoryPurchasing';
import * as accounting from '../../api/accounting';

vi.mock('../../api/accounting');

/**
 * 079 WP-15 T098-05 (G56 FR-057, constitution 1.4.0): the clinic app reads each of the four effective-access states the way spec §3 describes them.
 *
 * The server decides; this proves the app's reading of the session it is handed. What matters at the boundary is that state `00` and state `01` are not the
 * same thing on the screen as far as inventory is concerned, and that a withheld capability keeps its records readable rather than hiding them.
 */
const sessionIn = (state: '00' | '01' | '10' | '11') => ({
  ...adminUser,
  modules: [...(state[0] === '1' ? ['core.inventory'] : []), ...(state[1] === '1' ? ['core.accounting'] : [])],
  read_only_modules: state[0] === '1' ? [] : ['core.inventory'],
});

const Probe = () => {
  const entitlements = useEntitlements();
  return (
    <ul>
      <li>inventory:{String(entitlements.hasModule('core.inventory'))}</li>
      <li>accounting:{String(entitlements.hasModule('core.accounting'))}</li>
      <li>inventory-readonly:{String(entitlements.isReadOnly('core.inventory'))}</li>
    </ul>
  );
};

describe('the clinic app reads the four access states (T098-05)', () => {
  const expected = [
    { state: '00', inventory: false, accounting: false, readOnly: true },
    { state: '01', inventory: false, accounting: true, readOnly: true },
    { state: '10', inventory: true, accounting: false, readOnly: false },
    { state: '11', inventory: true, accounting: true, readOnly: false },
  ] as const;

  for (const row of expected) {
    it(`reads state ${row.state} as inventory ${row.inventory ? 'on' : 'off'} and accounting ${row.accounting ? 'on' : 'off'}`, () => {
      renderPage(<Probe />, { user: sessionIn(row.state) });
      expect(document.body.textContent).toContain(`inventory:${row.inventory}`);
      expect(document.body.textContent).toContain(`accounting:${row.accounting}`);
      expect(document.body.textContent).toContain(`inventory-readonly:${row.readOnly}`);
    });
  }

  for (const state of ['00', '01'] as const) {
    it(`tells a clinic in state ${state} why inventory has no actions, rather than hiding its records`, () => {
      renderPage(<NotInPlanNotice module="core.inventory" />, { user: sessionIn(state) });
      expect(screen.getByText(/Included in a higher plan/)).toBeInTheDocument();
      expect(screen.getByText(/Inventory is not part of your clinic plan/)).toBeInTheDocument();
    });
  }

  for (const state of ['10', '11'] as const) {
    it(`shows no withheld-capability notice to a clinic in state ${state}, which has inventory`, () => {
      renderPage(<NotInPlanNotice module="core.inventory" />, { user: sessionIn(state) });
      expect(screen.queryByText(/Included in a higher plan/)).not.toBeInTheDocument();
    });
  }
});

describe('the inventory page keeps a clinic its records when the capability is withheld (#714)', () => {
  it('shows the on-hand records with the notice above them, rather than in place of them', async () => {
    // The notice alone was proven in isolation on #713; this proves where it sits. A change wrapping the tables in `!isReadOnly(...)` would hide a
    // clinic's own stock behind a licence state, and every other case in this file would still pass.
    vi.mocked(accounting.listAccountingStockBalances).mockResolvedValue([]);
    vi.mocked(accounting.listAccountingStockMovements).mockResolvedValue([]);
    vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([]);
    vi.mocked(accounting.listAccountingSupplierBills).mockResolvedValue([]);
    renderPage(<InventoryPurchasing />, { user: sessionIn('00') });
    expect(await screen.findByText('On hand')).toBeInTheDocument();
    expect(screen.getByText(/Included in a higher plan/)).toBeInTheDocument();
  });
});
