import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PurchasingWorkspace from '../../../components/procurement/PurchasingWorkspace';
import * as procurementApi from '../../../api/procurement';
import * as accountingApi from '../../../api/accounting';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/procurement');
vi.mock('../../../api/accounting');

/**
 * 079 WP-18: the purchasing workspace.
 *
 * What these cases are for. The screen's whole reason to exist is that the lifecycle had no reader (#856), so the first case is
 * that it reads: a request the API returns appears with the status the lifecycle wrote. The second is the grant split the
 * routes declare - `procurement:read` opens the screen and `procurement:prepare` is what puts a button on it, so an accountant
 * gets the list and no form. The third is the one that would have caught a plausible-but-wrong screen: a quantity typed as
 * "5" has to reach the API as 5000 thousandths, because that is the unit the stock tables count in and a screen that sends 5
 * would order a thousandth of a box.
 */
const withGrants = (...pairs: string[]) => ({ ...adminUser, permissions: [...adminUser.permissions, ...pairs] });

const request = (over: Partial<procurementApi.RequestRow> = {}): procurementApi.RequestRow => ({
  id: 'req-1', reference: 'PR-0001', status: 'submitted', currency: 'SAR', needed_by: null, note: null,
  submitted_at: '2026-12-26T09:00:00.000Z', awarded_quote_id: null, created_at: '2026-12-26T09:00:00.000Z', ...over,
});

const detail = (over: Partial<procurementApi.RequestDetail> = {}): procurementApi.RequestDetail => ({
  ...request(),
  lines: [{ id: 'line-1', line_number: 1, catalog_item_id: null, description: 'Nitrile gloves', quantity_milli: '5000', unit: 'box' }],
  quotes: [],
  ...over,
});

beforeEach(async () => {
  await switchLanguage('en');
  vi.mocked(procurementApi.listRequests).mockReset().mockResolvedValue([]);
  vi.mocked(procurementApi.getRequest).mockReset().mockResolvedValue(detail());
  vi.mocked(procurementApi.compareQuotes).mockReset().mockResolvedValue([]);
  vi.mocked(procurementApi.listOrders).mockReset().mockResolvedValue([]);
  vi.mocked(procurementApi.createRequest).mockReset().mockResolvedValue(request({ id: 'req-9', reference: 'PR-0009', status: 'draft' }));
  vi.mocked(accountingApi.getBook).mockReset().mockResolvedValue(null);
  vi.mocked(accountingApi.listAccountingSuppliers).mockReset().mockResolvedValue([]);
});

describe('the purchasing workspace', () => {
  it('lists the requests the API returns, with the status the lifecycle wrote', async () => {
    vi.mocked(procurementApi.listRequests).mockResolvedValue([request()]);
    renderPage(<PurchasingWorkspace />, { user: withGrants('procurement:read') });

    const row = (await screen.findByText('PR-0001')).closest('tr');
    expect(row).not.toBeNull();
    // Scoped to the row: 'Sent' is also an option in the status filter above it, and an unscoped query finds both.
    expect(within(row as HTMLElement).getByText('Sent')).toBeInTheDocument();
  });

  it('gives a reader without procurement:prepare the list and no form', async () => {
    vi.mocked(procurementApi.listRequests).mockResolvedValue([request()]);
    renderPage(<PurchasingWorkspace />, { user: withGrants('procurement:read') });

    expect(await screen.findByText('PR-0001')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'New request' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save request' })).toBeNull();
    // A request that could still be cancelled carries no cancel control for a reader.
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('raises a request with the clinic currency and the quantity in thousandths', async () => {
    renderPage(<PurchasingWorkspace />, { user: withGrants('procurement:read', 'procurement:prepare') });
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Item'), 'Nitrile gloves');
    await user.type(screen.getByLabelText('Quantity'), '5');
    await user.type(screen.getByLabelText('Unit'), 'Box');
    await user.click(screen.getByRole('button', { name: 'Save request' }));

    expect(procurementApi.createRequest).toHaveBeenCalledWith({
      currency: 'SAR',
      needed_by: null,
      note: null,
      lines: [{ description: 'Nitrile gloves', unit: 'Box', quantity_milli: '5000' }],
    });
  });
});
