import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser } from '../../mocks/api';

/**
 * 021 US14 (clinical_exchange) T133 — "import preview selection/mismatch confirmation" (FR-091). After
 * `POST /patients/:id/clinical-imports` previews a file, the dialog lets the user pick which mappable items to
 * apply, shows unmappable items with their reason (unselectable), and — when the preview flagged
 * `patient_mismatch` — requires an explicit confirmation before *Apply* is enabled. Planned
 * `client/src/components/exchange/ImportPreviewDialog.tsx` (T136).
 *
 * The component and `client/src/api/exchange.ts` do not exist yet — this suite is written first and is expected
 * to fail to resolve/run until then.
 */
vi.mock('../../../api/exchange', () => ({
  applyImport: vi.fn().mockResolvedValue({ id: 'imp-1', status: 'applied', items: [] }),
  discardImport: vi.fn().mockResolvedValue({ id: 'imp-1', status: 'discarded', items: [] }),
}));

const previewOf = (over: Partial<{ patient_mismatch: boolean }> = {}) => ({
  id: 'imp-1',
  status: 'previewed' as const,
  patient_mismatch: false,
  items: [
    { id: 'item-1', kind: 'condition', summary: 'Caries on tooth 14', mappable: true },
    { id: 'item-2', kind: 'procedure', summary: 'Filling on tooth 24', mappable: true },
    { id: 'item-3', kind: 'condition', summary: 'Unknown code ZZZ', mappable: false, reason: 'Unrecognised code system' },
  ],
  ...over,
});

describe('<ImportPreviewDialog> (FR-091: selection + mismatch confirmation)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    const exchangeApi = await import('../../../api/exchange');
    vi.mocked(exchangeApi.applyImport).mockClear();
  });

  it('lists mappable items as selectable and unmappable items with their reason, unselectable', async () => {
    const { ImportPreviewDialog } = await import('../../../components/exchange/ImportPreviewDialog');
    renderPage(<ImportPreviewDialog preview={previewOf()} patientId="p1" onClose={() => {}} onApplied={() => {}} />, { user: adminUser });

    expect(await screen.findByText(/Caries on tooth 14/)).toBeInTheDocument();
    const unmappableRow = screen.getByText(/Unknown code ZZZ/).closest('li') ?? screen.getByText(/Unknown code ZZZ/).closest('tr');
    expect(unmappableRow).toBeTruthy();
    if (unmappableRow) {
      expect(within(unmappableRow as HTMLElement).getByText(/Unrecognised code system/)).toBeInTheDocument();
      expect(within(unmappableRow as HTMLElement).queryByRole('checkbox')).not.toBeInTheDocument();
    }
  });

  it('submits only the checked mappable item ids on Apply', async () => {
    const user = userEvent.setup();
    const { ImportPreviewDialog } = await import('../../../components/exchange/ImportPreviewDialog');
    const exchangeApi = await import('../../../api/exchange');
    renderPage(<ImportPreviewDialog preview={previewOf()} patientId="p1" onClose={() => {}} onApplied={() => {}} />, { user: adminUser });

    const checkboxes = await screen.findAllByRole('checkbox');
    await user.click(checkboxes[0]); // select only the first mappable item
    await user.click(screen.getByRole('button', { name: /apply/i }));

    await waitFor(() => expect(exchangeApi.applyImport).toHaveBeenCalled());
    const [, body] = vi.mocked(exchangeApi.applyImport).mock.calls[0];
    expect((body as { item_ids: string[] }).item_ids).toEqual(['item-1']);
  });

  it('disables Apply until the mismatch is explicitly confirmed, when the preview flagged a mismatch', async () => {
    const user = userEvent.setup();
    const { ImportPreviewDialog } = await import('../../../components/exchange/ImportPreviewDialog');
    renderPage(<ImportPreviewDialog preview={previewOf({ patient_mismatch: true })} patientId="p1" onClose={() => {}} onApplied={() => {}} />, { user: adminUser });

    expect(await screen.findByText(/does not match|mismatch/i)).toBeInTheDocument();
    const applyButton = screen.getByRole('button', { name: /apply/i });
    expect(applyButton).toBeDisabled();

    const confirmCheckbox = screen.getByRole('checkbox', { name: /confirm/i });
    await user.click(confirmCheckbox);
    expect(applyButton).not.toBeDisabled();
  });

  it('calls discardImport when Discard is chosen', async () => {
    const user = userEvent.setup();
    const { ImportPreviewDialog } = await import('../../../components/exchange/ImportPreviewDialog');
    const exchangeApi = await import('../../../api/exchange');
    renderPage(<ImportPreviewDialog preview={previewOf()} patientId="p1" onClose={() => {}} onApplied={() => {}} />, { user: adminUser });

    await user.click(screen.getByRole('button', { name: /discard/i }));
    await waitFor(() => expect(exchangeApi.discardImport).toHaveBeenCalledWith('imp-1'));
  });
});
